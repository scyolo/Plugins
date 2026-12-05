// Renewal / keep-alive contracts — the core behaviour v2 fixes.
//
// The regression these tests exist for: v1's keeper treated an already-expired access credential
// as "the user must sign in again" and never attempted the refresh, even though the rotating
// refresh chain still had weeks left. Sleeping the machine overnight was enough to lose a working
// account. v2 renews while a refresh token exists and the chain has not run out — *including*
// after expiry — turns an upstream rejection into `needsLoginAt`, and turns a transient failure
// into a backoff retry, never deleting a record or blanking a credential.
//
// How the refresh is injected: `lib/renew.js` calls `refreshAccount()` from `lib/upstream.js`,
// which talks to the STS token endpoint through global `fetch`. These tests replace global
// `fetch` for the duration of one case, so no request leaves the machine. Data that is *not*
// covered here: the real STS exchange itself (its wire format is upstream's business) and the
// detached keeper process (`lib/keeper-main.js`), which needs a real child process.
import assert from 'node:assert/strict'
import {
  RENEW_BACKOFF_MS,
  needsRenewal,
  renewBackoffMs,
  renewOne,
  renewPass,
  skipReason,
} from '../lib/renew.js'
import { accountLifecycle, isExpired, normalizeAccount } from '../lib/store.js'

let passed = 0
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}`)
    throw error
  }
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = Date.parse('2026-11-17T12:00:00.000Z')
const at = offsetMs => new Date(NOW + offsetMs).toISOString()
/** Wall-clock relative instant, for the gate helpers exercised without an explicit `now`. */
const rel = offsetMs => new Date(Date.now() + offsetMs).toISOString()


// --- fetch stub seam -------------------------------------------------------
const nativeFetch = globalThis.fetch
let fetchCalls = 0
const okBody = payload => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
const errBody = (status, payload) => ({ ok: false, status, text: async () => JSON.stringify(payload) })

function withFetch(handler) {
  fetchCalls = 0
  globalThis.fetch = async (...args) => {
    fetchCalls += 1
    return handler(...args)
  }
}
function restoreFetch() {
  globalThis.fetch = nativeFetch
}

/** A token document shaped like the STS one (`normalizeToken` reads exactly these fields). */
function tokenPayload({ refreshToken = 'refresh-2', expiration = at(2 * HOUR) } = {}) {
  return {
    user_id: 'u1',
    user_name: 'alice',
    domain_id: 'd1',
    refresh_token: refreshToken,
    credentials: {
      access_key_id: 'AK2',
      secret_access_key: 'SK2',
      security_token: 'sts-2',
      expiration,
    },
  }
}

/** A stored account with v2 defaults applied. */
function account(overrides = {}) {
  return normalizeAccount({
    key: 'u1',
    label: '主号',
    userName: 'alice',
    storedAt: at(-40 * DAY),
    refreshIssuedAt: at(-5 * DAY),
    refreshToken: 'refresh-1',
    securityToken: 'sts-1',
    accessKeyId: 'AK1',
    secretAccessKey: 'SK1',
    expiration: at(2 * HOUR),
    ...overrides,
  })
}

const hasCredentials = (record, { securityToken, refreshToken, accessKeyId, expiration }) =>
  record.securityToken === securityToken
  && record.token === securityToken
  && record.refreshToken === refreshToken
  && record.accessKeyId === accessKeyId
  && record.secretAccessKey !== ''
  && record.expiration === expiration

// ---------------------------------------------------------------------------
// The retry ladder
// ---------------------------------------------------------------------------
await test('renewBackoffMs walks 1m → 5m → 15m → 1h → 6h and then stays at 6h', () => {
  assert.deepEqual(RENEW_BACKOFF_MS, [60_000, 5 * MINUTE, 15 * MINUTE, HOUR, 6 * HOUR])
  assert.equal(renewBackoffMs(1), 60_000)
  assert.equal(renewBackoffMs(2), 5 * MINUTE)
  assert.equal(renewBackoffMs(3), 15 * MINUTE)
  assert.equal(renewBackoffMs(4), HOUR)
  assert.equal(renewBackoffMs(5), 6 * HOUR)
  // The ladder is capped: an account failing for a week is retried every six hours, never slower.
  for (const attempts of [6, 7, 42, 999]) assert.equal(renewBackoffMs(attempts), 6 * HOUR)
})

await test('renewBackoffMs is total: zero, negative and garbage get the shortest delay', () => {
  assert.equal(renewBackoffMs(0), 60_000)
  assert.equal(renewBackoffMs(-3), 60_000)
  assert.equal(renewBackoffMs(undefined), 60_000)
  assert.equal(renewBackoffMs('3'), 15 * MINUTE)
  // Never decreasing: a later failure may not retry sooner than an earlier one.
  for (let attempts = 1; attempts < 8; attempts += 1) {
    assert.ok(renewBackoffMs(attempts) >= renewBackoffMs(attempts - 1))
  }
})

// ---------------------------------------------------------------------------
// needsRenewal — the v1 bug and the skip gates
// ---------------------------------------------------------------------------
await test('renews an already-expired credential instead of demanding a sign-in (the v1 overnight-shutdown bug)', () => {
  const expiredOvernight = account({ expiration: rel(-10 * HOUR) })
  // This is the exact condition v1 used as "needs login" and then skipped forever…
  assert.equal(isExpired(expiredOvernight), true)
  // …while the rotating refresh chain is still valid for weeks.
  // Two clocks are in play in this fixture and each assertion names the one it means:
  // `refreshIssuedAt` is anchored to the frozen NOW (so the chain is measured against NOW), while
  // `expiration` above is wall-relative (so the credential state is measured against the wall
  // clock). Mixing them is what made this case start failing purely because the date advanced.
  const chain = accountLifecycle(expiredOvernight, { now: NOW }).refreshChain
  assert.equal(chain.estimated, true)
  assert.ok(chain.msLeft > 20 * DAY)
  // v2 must still try, with no needsLoginAt marker anywhere in sight.
  assert.equal(expiredOvernight.needsLoginAt, null)
  assert.equal(needsRenewal(expiredOvernight), true)
  // And it is a *renewing* account, not a dead one.
  assert.equal(accountLifecycle(expiredOvernight).state, 'expired-renewable')
})

await test('renews inside the 30-minute pre-expiry window and leaves a healthy account alone', () => {
  assert.equal(needsRenewal(account({ expiration: rel(10 * MINUTE) })), true)
  assert.equal(needsRenewal(account({ expiration: rel(29 * MINUTE) })), true)
  assert.equal(needsRenewal(account({ expiration: rel(2 * HOUR) })), false)
})

await test('the skew is configurable so a caller can widen or tighten the window', () => {
  const in45 = account({ expiration: rel(45 * MINUTE) })
  assert.equal(needsRenewal(in45, { skewMs: 30 * MINUTE }), false)
  assert.equal(needsRenewal(in45, { skewMs: 60 * MINUTE }), true)
  // A zero skew means "only once it has actually expired", not "always".
  assert.equal(needsRenewal(account({ expiration: rel(5 * MINUTE) }), { skewMs: 0 }), false)
  assert.equal(needsRenewal(account({ expiration: rel(-MINUTE) }), { skewMs: 0 }), true)
})

await test('respects autoRenew for background work but not for an on-demand request', () => {
  const off = account({ expiration: rel(-HOUR), autoRenew: false })
  assert.equal(needsRenewal(off), false)
  // The switch governs the keeper only: a user waiting on a request still gets a refresh.
  assert.equal(needsRenewal(off, { respectAutoRenew: false }), true)
})

await test('an account already marked needs-login is not retried on its own', () => {
  const marked = account({ expiration: rel(-HOUR), needsLoginAt: rel(-2 * HOUR) })
  assert.equal(needsRenewal(marked), false)
  assert.equal(needsRenewal(marked, { respectAutoRenew: false }), false)
})

await test('a missing refresh token means no renewal instead of a pointless request', () => {
  assert.equal(needsRenewal(account({ refreshToken: '' })), false)
  assert.equal(needsRenewal(account({ refreshToken: '', expiration: rel(-HOUR) })), false)
})

await test('nextRenewAt gates the retry until the backoff has elapsed', () => {
  const nextAt = NOW + 5 * MINUTE
  // Both instants are anchored to the frozen NOW here: this case is about the gate, so the
  // credential must sit inside the renewal window *as measured from the same clock*.
  const waiting = account({ expiration: at(10 * MINUTE), nextRenewAt: new Date(nextAt).toISOString() })
  assert.equal(needsRenewal(waiting, { now: nextAt - 1 }), false)
  assert.equal(needsRenewal(waiting, { now: nextAt }), true)
  assert.equal(needsRenewal(waiting, { now: nextAt + 1 }), true)
  // A past nextRenewAt is not a gate at all.
  assert.equal(needsRenewal(account({ expiration: at(10 * MINUTE), nextRenewAt: rel(-HOUR) })), true)
})

// ---------------------------------------------------------------------------
// skipReason — the human sentence behind every skip
// ---------------------------------------------------------------------------
await test('skipReason explains each skip and stays silent when there is nothing to explain', () => {
  assert.equal(skipReason(null), '账号不存在')
  assert.equal(skipReason(account()), null)
  assert.equal(skipReason(account({ autoRenew: false })), '自动续期已关闭')
  assert.equal(skipReason(account({ needsLoginAt: rel(-HOUR) })), '需要重新登录')
  assert.equal(skipReason(account({ refreshToken: '' })), '没有刷新令牌')
  assert.match(skipReason(account({ nextRenewAt: rel(HOUR) })), /^等待重试/)
  assert.equal(skipReason(account({ nextRenewAt: rel(-HOUR) })), null)
})

// ---------------------------------------------------------------------------
// renewOne — success
// ---------------------------------------------------------------------------
await test('renewOne stores the rotated credential and resets the failure state', async () => {
  withFetch(async () => okBody(tokenPayload()))
  try {
    const before = account({
      renewAttempts: 4,
      nextRenewAt: rel(6 * HOUR),
      lastRenewError: 'token endpoint 503: down',
      needsLoginAt: rel(-HOUR),
      lastRenewAt: at(-2 * DAY),
      lastRenewBy: 'keeper',
    })
    const outcome = await renewOne(before, { by: 'keeper', now: NOW })

    assert.equal(outcome.ok, true)
    assert.equal(outcome.error, undefined)
    const after = outcome.account
    // New credential, and the refresh token itself rotated (single-use).
    assert.equal(after.expiration, at(2 * HOUR))
    assert.equal(after.securityToken, 'sts-2')
    assert.equal(after.token, 'sts-2')
    assert.equal(after.accessKeyId, 'AK2')
    assert.equal(after.secretAccessKey, 'SK2')
    assert.equal(after.refreshToken, 'refresh-2')
    // Contract §4.3: success clears every failure marker and re-anchors both clocks.
    assert.equal(after.renewAttempts, 0)
    assert.equal(after.nextRenewAt, null)
    assert.equal(after.lastRenewError, '')
    assert.equal(after.needsLoginAt, null)
    assert.equal(after.lastRenewAt, at(0))
    assert.equal(after.lastRenewBy, 'keeper')
    assert.equal(after.refreshIssuedAt, at(0))
    // Exactly one serial request, carrying the stored refresh token.
    assert.equal(fetchCalls, 1)
    // A renewed account is usable again.
    assert.equal(accountLifecycle(after, { now: NOW }).state, 'active')
  } finally {
    restoreFetch()
  }
})

await test('a successful renewal carries the operator metadata across untouched', async () => {
  withFetch(async () => okBody(tokenPayload()))
  try {
    const before = account({
      label: '主号',
      group: '自用',
      note: '夜间保活',
      weight: 7,
      enabled: false,
      tasksEnabled: true,
      autoRenew: true,
      disabledModels: ['glm-5.2'],
    })
    const after = (await renewOne(before, { by: 'plugin', now: NOW })).account
    assert.equal(after.label, '主号')
    assert.equal(after.group, '自用')
    assert.equal(after.note, '夜间保活')
    assert.equal(after.weight, 7)
    assert.equal(after.enabled, false)
    assert.equal(after.tasksEnabled, true)
    assert.equal(after.autoRenew, true)
    assert.deepEqual(after.disabledModels, ['glm-5.2'])
  } finally {
    restoreFetch()
  }
})

// ---------------------------------------------------------------------------
// renewOne — auth rejection
// ---------------------------------------------------------------------------
await test('an auth rejection sets needsLoginAt, keeps the record and never blanks a credential', async () => {
  withFetch(async () => errBody(400, { error: 'invalid_grant', error_description: 'refresh token expired' }))
  try {
    const before = account({ expiration: rel(-3 * HOUR), renewAttempts: 2 })
    const outcome = await renewOne(before, { by: 'keeper', now: NOW })

    // A rejection is reported, never thrown: the caller always has a record to persist.
    assert.equal(outcome.ok, false)
    assert.equal(outcome.auth, true)
    assert.match(outcome.error, /refresh token expired/)

    const after = outcome.account
    assert.equal(after.needsLoginAt, at(0))
    // Retrying a dead chain cannot help, so the backoff is cleared rather than counted up.
    assert.equal(after.renewAttempts, 0)
    assert.equal(after.nextRenewAt, null)
    assert.match(after.lastRenewError, /refresh token expired/)

    // Contract §4.4: the account record is NEVER deleted and its credentials are NEVER blanked.
    assert.equal(after.key, before.key)
    assert.equal(hasCredentials(after, {
      securityToken: 'sts-1',
      refreshToken: 'refresh-1',
      accessKeyId: 'AK1',
      expiration: before.expiration,
    }), true)

    // The row shows the one action that can fix it.
    const view = accountLifecycle(after, { now: NOW })
    assert.equal(view.state, 'needs-login')
    assert.equal(view.needsLoginSince, at(0))
  } finally {
    restoreFetch()
  }
})

await test('a missing refresh token is an auth verdict without any upstream request', async () => {
  withFetch(async () => okBody(tokenPayload()))
  try {
    const before = account({ refreshToken: '', expiration: rel(-HOUR) })
    const outcome = await renewOne(before, { now: NOW })
    assert.equal(outcome.ok, false)
    assert.equal(outcome.auth, true)
    assert.equal(fetchCalls, 0)
    assert.equal(outcome.account.needsLoginAt, at(0))
    // Nothing was blanked: the stale credential is still there for a later re-login to replace.
    assert.equal(outcome.account.expiration, before.expiration)
    assert.equal(outcome.account.securityToken, 'sts-1')
  } finally {
    restoreFetch()
  }
})

// ---------------------------------------------------------------------------
// renewOne — transient failure
// ---------------------------------------------------------------------------
await test('a transient failure increments renewAttempts and schedules the backoff, credentials intact', async () => {
  withFetch(async () => errBody(503, { error: 'service_unavailable' }))
  try {
    const before = account({ expiration: rel(20 * MINUTE) })
    const first = await renewOne(before, { now: NOW })
    assert.equal(first.ok, false)
    assert.equal(first.auth, false)
    assert.match(first.error, /503/)
    assert.equal(first.account.renewAttempts, 1)
    assert.equal(first.account.nextRenewAt, at(1 * MINUTE))
    assert.equal(first.account.needsLoginAt, null)
    assert.match(first.account.lastRenewError, /503/)
    // Contract §4.5: no record deletion, no credential wipe — a recovered upstream can still
    // rescue this account on the next pass.
    assert.equal(hasCredentials(first.account, {
      securityToken: 'sts-1',
      refreshToken: 'refresh-1',
      accessKeyId: 'AK1',
      expiration: before.expiration,
    }), true)
    // The row says "will retry", not "sign in again" (checked against the fixture clock, because
    // this record's backoff instant was computed from NOW, not from the wall clock).
    assert.equal(accountLifecycle(first.account, { now: NOW }).state, 'renew-failing')

    // Second failure moves to 5 minutes, counted from that attempt's own clock.
    const second = await renewOne(first.account, { now: NOW + 5 * MINUTE })
    assert.equal(second.account.renewAttempts, 2)
    assert.equal(second.account.nextRenewAt, at(10 * MINUTE))

    // A long-running failure is capped at six hours, not backed off forever.
    const fifth = await renewOne({ ...first.account, renewAttempts: 4 }, { now: NOW })
    assert.equal(fifth.account.renewAttempts, 5)
    assert.equal(fifth.account.nextRenewAt, at(6 * HOUR))
  } finally {
    restoreFetch()
  }
})

await test('a transport error is transient too: the chain is not declared dead', async () => {
  withFetch(async () => { throw new TypeError('fetch failed') })
  try {
    const outcome = await renewOne(account({ expiration: rel(-HOUR) }), { now: NOW })
    assert.equal(outcome.ok, false)
    assert.equal(outcome.auth, false)
    assert.equal(outcome.account.needsLoginAt, null)
    assert.equal(outcome.account.renewAttempts, 1)
    assert.equal(outcome.account.nextRenewAt, at(1 * MINUTE))
    assert.equal(outcome.account.refreshToken, 'refresh-1')
  } finally {
    restoreFetch()
  }
})

// ---------------------------------------------------------------------------
// renewPass — one serial pass over the whole store
// ---------------------------------------------------------------------------
await test('a pass renews the expired-but-renewable account and only reports the rest', async () => {
  withFetch(async () => okBody(tokenPayload()))
  try {
    const accounts = [
      account({ key: 'a', label: '可续期', expiration: at(-2 * HOUR) }),
      account({ key: 'b', label: '健康', expiration: at(2 * HOUR) }),
      account({ key: 'c', label: '无令牌', expiration: at(-2 * HOUR), refreshToken: '' }),
      account({ key: 'd', label: '要重登', expiration: at(-2 * HOUR), needsLoginAt: at(-HOUR) }),
      account({ key: 'e', label: '关了续期', expiration: at(-2 * HOUR), autoRenew: false }),
      account({ key: 'f', label: '退避中', expiration: at(-2 * HOUR), nextRenewAt: at(10 * MINUTE) }),
    ]
    const outcome = await renewPass(accounts, { by: 'keeper', now: NOW })

    assert.equal(outcome.checked, 6)
    assert.equal(outcome.renewed, 1)
    assert.equal(outcome.skipped, 5)
    // Only the two accounts that genuinely need a human are called out every pass.
    assert.deepEqual(outcome.needsLogin.slice().sort(), ['无令牌', '要重登'].sort())
    assert.equal(outcome.retrying.length, 0)
    assert.deepEqual(
      Object.fromEntries(outcome.results.map(item => [item.key, item.state])),
      { a: 'renewed', b: 'idle', c: 'skipped', d: 'skipped', e: 'skipped', f: 'skipped' },
    )
    // Exactly one upstream refresh for six accounts.
    assert.equal(fetchCalls, 1)
    assert.equal(outcome.updated.length, 1)
    assert.equal(outcome.updated[0].key, 'a')
    assert.equal(outcome.updated[0].securityToken, 'sts-2')
  } finally {
    restoreFetch()
  }
})

await test('an auth rejection inside a pass lands in needsLogin with its record intact', async () => {
  withFetch(async () => errBody(401, { error: 'invalid_grant' }))
  try {
    const before = account({ expiration: at(-HOUR) })
    const outcome = await renewPass([before], { by: 'keeper', now: NOW })
    assert.deepEqual(outcome.needsLogin, ['主号'])
    assert.equal(outcome.retrying.length, 0)
    assert.equal(outcome.results[0].state, 'needs-login')
    // The failed record is returned so the caller persists it — never a deletion.
    assert.equal(outcome.updated.length, 1)
    assert.equal(outcome.updated[0].key, 'u1')
    assert.ok(outcome.updated[0].needsLoginAt)
    assert.equal(outcome.updated[0].securityToken, 'sts-1')
    assert.equal(outcome.updated[0].refreshToken, 'refresh-1')
  } finally {
    restoreFetch()
  }
})

await test('a transient failure inside a pass lands in retrying, not in needsLogin', async () => {
  withFetch(async () => errBody(500, { error: 'server_error' }))
  try {
    const outcome = await renewPass([account({ expiration: at(-HOUR) })], { by: 'keeper', now: NOW })
    assert.deepEqual(outcome.needsLogin, [])
    assert.equal(outcome.retrying.length, 1)
    assert.equal(outcome.retrying[0].attempts, 1)
    assert.ok(outcome.retrying[0].nextAt)
    assert.match(outcome.retrying[0].error, /500/)
    assert.equal(outcome.results[0].state, 'retrying')
    assert.equal(outcome.updated.length, 1)
    assert.equal(outcome.updated[0].needsLoginAt, null)
  } finally {
    restoreFetch()
  }
})

await test('a pass is strictly serial: refresh tokens are single-use', async () => {
  let inFlight = 0
  let maxConcurrent = 0
  const order = []
  withFetch(async () => {
    inFlight += 1
    maxConcurrent = Math.max(maxConcurrent, inFlight)
    order.push('start')
    await new Promise(resolve => setTimeout(resolve, 5))
    order.push('end')
    inFlight -= 1
    return okBody(tokenPayload())
  })
  try {
    const outcome = await renewPass([
      account({ key: 'a', label: 'A', expiration: at(-HOUR) }),
      account({ key: 'b', label: 'B', expiration: at(-HOUR) }),
    ], { by: 'plugin', now: NOW })
    assert.equal(outcome.renewed, 2)
    assert.equal(maxConcurrent, 1)
    assert.deepEqual(order, ['start', 'end', 'start', 'end'])
  } finally {
    restoreFetch()
  }
})

await test('a pass returns records to persist and does not mutate the store it was given', async () => {
  withFetch(async () => okBody(tokenPayload()))
  try {
    const before = account({ expiration: at(-HOUR) })
    const snapshot = JSON.stringify(before)
    await renewPass([before], { by: 'keeper', now: NOW })
    assert.equal(JSON.stringify(before), snapshot)
    assert.equal(before.securityToken, 'sts-1')
  } finally {
    restoreFetch()
  }
})

await test('a pass with nothing due makes no upstream call at all', async () => {
  withFetch(async () => okBody(tokenPayload()))
  try {
    const outcome = await renewPass([
      account({ key: 'a', expiration: at(2 * HOUR) }),
      account({ key: 'b', expiration: at(3 * HOUR) }),
    ], { now: NOW })
    assert.equal(outcome.renewed, 0)
    assert.equal(outcome.skipped, 2)
    assert.equal(outcome.updated.length, 0)
    assert.equal(fetchCalls, 0)
  } finally {
    restoreFetch()
  }
})

restoreFetch()
console.log(`\nALL PASS (${passed})`)
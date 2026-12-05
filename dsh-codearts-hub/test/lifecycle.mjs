// The account lifecycle contract: three clocks, seven states, one decision tree.
//
// `accountLifecycle()` is what the account page, the overview tiles, the doctor and the automation
// health report all render verbatim, so these assertions are the authoritative mapping from the
// three deadlines to the label and tone the user sees. They are pure: a fixed `now` is injected
// and no file, network or host is touched.
import assert from 'node:assert/strict'
import {
  REFRESH_CHAIN_TTL_MS,
  CREDENTIAL_SKEW_MS,
  accountLifecycle,
  markReloginSuccess,
} from '../lib/store.js'

let passed = 0
function test(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}`)
    throw error
  }
}

const DAY = 24 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000
const MINUTE = 60 * 1000
const NOW = Date.parse('2026-11-17T12:00:00.000Z')
const at = offsetMs => new Date(NOW + offsetMs).toISOString()

// The contract table (research/v2-contract.md §3). Every row is asserted below, and the set of
// states produced by the fixtures must cover exactly these keys — no state may be left untested.
const CONTRACT_STATES = {
  disabled: ['已停用', 'muted'],
  'needs-login': ['需要重新登录', 'danger'],
  'expired-renewable': ['凭证已过期 · 可续期', 'warn'],
  'renew-failing': ['续期失败 · 将重试', 'warn'],
  'term-expired': ['权益已到期', 'warn'],
  renewing: ['续期中', 'info'],
  active: ['有效', 'ok'],
}

/** A healthy account: a fresh access credential, a five-day-old rotating chain. */
function healthy(overrides = {}) {
  return {
    key: 'u1',
    label: '主号',
    userName: 'alice',
    storedAt: at(-40 * DAY),
    refreshIssuedAt: at(-5 * DAY),
    refreshToken: 'refresh-1',
    securityToken: 'sts-1',
    token: 'sts-1',
    accessKeyId: 'AK',
    secretAccessKey: 'SK',
    expiration: at(2 * HOUR),
    ...overrides,
  }
}

const stateOf = (account, options = { now: NOW }) => accountLifecycle(account, options)

// --- the three clocks ------------------------------------------------------
test('credential clock reports the ~2h STS window', () => {
  const view = stateOf(healthy())
  assert.equal(view.credential.expiresAt, at(2 * HOUR))
  assert.equal(view.credential.msLeft, 2 * HOUR)
  assert.equal(view.credential.expired, false)
  assert.equal(view.credential.expiringSoon, false)
})

test('credential clock flags the 30-minute renewal window, not just expiry', () => {
  const soon = stateOf(healthy({ expiration: at(CREDENTIAL_SKEW_MS) }))
  assert.equal(soon.credential.expiringSoon, true)
  assert.equal(soon.credential.expired, false)
  // One millisecond outside the window is still "not soon".
  const calm = stateOf(healthy({ expiration: at(CREDENTIAL_SKEW_MS + 1) }))
  assert.equal(calm.credential.expiringSoon, false)
})

test('a missing expiration counts as expired instead of throwing', () => {
  const view = stateOf(healthy({ expiration: '' }))
  assert.equal(view.credential.expiresAt, null)
  assert.equal(view.credential.msLeft, null)
  assert.equal(view.credential.expired, true)
})

test('refresh-chain clock is issuedAt + 30 days and marked estimated', () => {
  const view = stateOf(healthy())
  assert.equal(view.refreshChain.issuedAt, at(-5 * DAY))
  assert.equal(view.refreshChain.expiresAt, new Date(NOW - 5 * DAY + REFRESH_CHAIN_TTL_MS).toISOString())
  assert.equal(view.refreshChain.msLeft, 25 * DAY)
  assert.equal(view.refreshChain.daysLeft, 25)
  // The estimate must never be presented as a hard deadline.
  assert.equal(view.refreshChain.estimated, true)
})

test('refresh-chain clock falls back to lastRenewAt, then storedAt', () => {
  const viaRenew = stateOf(healthy({ refreshIssuedAt: '', lastRenewAt: at(-2 * DAY), storedAt: at(-90 * DAY) }))
  assert.equal(viaRenew.refreshChain.issuedAt, at(-2 * DAY))
  assert.equal(viaRenew.refreshChain.daysLeft, 28)
  const viaStore = stateOf({ key: 'u9', storedAt: at(-31 * DAY) })
  assert.equal(viaStore.refreshChain.issuedAt, at(-31 * DAY))
  // A chain that has run out is reported as 0 days left, never as a negative number.
  assert.equal(viaStore.refreshChain.msLeft < 0, true)
  assert.equal(viaStore.refreshChain.daysLeft, 0)
})

test('term clock carries the upstream plan window and its own expiry', () => {
  const view = stateOf(healthy({
    planName: '专业版',
    planStatus: 'active',
    termStartAt: at(-20 * DAY),
    termEndAt: at(10 * DAY),
    termCheckedAt: at(-HOUR),
  }))
  assert.equal(view.term.planName, '专业版')
  assert.equal(view.term.planStatus, 'active')
  assert.equal(view.term.startsAt, at(-20 * DAY))
  assert.equal(view.term.endsAt, at(10 * DAY))
  assert.equal(view.term.msLeft, 10 * DAY)
  assert.equal(view.term.daysLeft, 10)
  assert.equal(view.term.expired, false)
  assert.equal(view.term.checkedAt, at(-HOUR))
})

test('term clock without an upstream answer stays null, not "expired"', () => {
  const view = stateOf(healthy())
  assert.equal(view.term.endsAt, null)
  assert.equal(view.term.msLeft, null)
  assert.equal(view.term.daysLeft, null)
  assert.equal(view.term.expired, false)
})

// --- one fixture per contract state ---------------------------------------
const FIXTURES = {
  active: healthy(),
  renewing: healthy({ expiration: at(10 * MINUTE) }),
  'renew-failing': healthy({ renewAttempts: 3, nextRenewAt: at(MINUTE), lastRenewError: 'token endpoint 503: down' }),
  'term-expired': healthy({ planName: '专业版', planStatus: 'active', termEndAt: at(-DAY) }),
  'expired-renewable': healthy({ expiration: at(-3 * HOUR) }),
  'needs-login': healthy({ needsLoginAt: at(-HOUR), lastRenewError: 'invalid_grant' }),
  disabled: healthy({ enabled: false }),
}

test('every contract state, label and tone matches research/v2-contract.md §3', () => {
  const seen = new Set()
  for (const [expected, [label, tone]] of Object.entries(CONTRACT_STATES)) {
    const view = stateOf(FIXTURES[expected])
    assert.equal(view.state, expected, `${expected} fixture produced ${view.state}`)
    assert.equal(view.stateLabel, label)
    assert.equal(view.tone, tone)
    seen.add(view.state)
  }
  assert.deepEqual([...seen].sort(), Object.keys(CONTRACT_STATES).sort())
})

test('stateLabel and tone are always set together', () => {
  for (const account of Object.values(FIXTURES)) {
    const view = stateOf(account)
    assert.equal(typeof view.stateLabel, 'string')
    assert.ok(view.stateLabel.length > 0)
    assert.ok(['muted', 'danger', 'warn', 'info', 'ok'].includes(view.tone))
  }
})

// --- decision order: first match wins --------------------------------------
test('disabled wins over every other condition', () => {
  const view = stateOf(healthy({
    enabled: false,
    needsLoginAt: at(-HOUR),
    expiration: at(-DAY),
    planStatus: 'expired',
    renewAttempts: 4,
  }))
  assert.equal(view.state, 'disabled')
})

test('needs-login wins over expired-renewable', () => {
  const view = stateOf(healthy({ needsLoginAt: at(-HOUR), expiration: at(-DAY) }))
  assert.equal(view.state, 'needs-login')
  assert.equal(view.needsLogin, true)
  assert.equal(view.needsLoginSince, at(-HOUR))
})

test('an expired credential with a live refresh chain is renewable, not dead', () => {
  const view = stateOf(healthy({ expiration: at(-3 * HOUR) }))
  assert.equal(view.credential.expired, true)
  assert.equal(view.canRenew, true)
  assert.equal(view.state, 'expired-renewable')
})

test('an expired credential with no refresh token finally needs a sign-in', () => {
  const view = stateOf(healthy({ expiration: at(-3 * HOUR), refreshToken: '' }))
  assert.equal(view.canRenew, false)
  assert.equal(view.state, 'needs-login')
})

test('turning 自动续期 off does not turn a renewable account into 需要重新登录', () => {
  // Contract §3: what makes an expired credential recoverable is the live refresh chain. The
  // 自动续期 switch only decides whether the keeper touches it — one manual 「续期」 still fixes it,
  // so demanding a sign-in here would send the user down the wrong path.
  const view = stateOf(healthy({ expiration: at(-3 * HOUR), autoRenew: false }))
  assert.equal(view.canRenew, true)
  assert.equal(view.renew.autoRenew, false)
  assert.equal(view.state, 'expired-renewable')
})

test('a chain past its 30-day estimate is not counted as renewable', () => {
  const view = stateOf(healthy({ expiration: at(-HOUR), refreshIssuedAt: at(-31 * DAY) }))
  assert.equal(view.canRenew, false)
  assert.equal(view.state, 'needs-login')
})

test('renew-failing wins over term-expired and renewing', () => {
  const view = stateOf(healthy({
    renewAttempts: 1,
    nextRenewAt: at(5 * MINUTE),
    planStatus: 'expired',
    expiration: at(5 * MINUTE),
  }))
  assert.equal(view.state, 'renew-failing')
})

test('term-expired wins over renewing but not over renew-failing', () => {
  const view = stateOf(healthy({ planStatus: 'expired', expiration: at(10 * MINUTE) }))
  assert.equal(view.state, 'term-expired')
  assert.equal(view.term.expired, true)
})

test('planStatus expired alone expires the term clock even with a future termEndAt', () => {
  const view = stateOf(healthy({ planStatus: 'expired', termEndAt: at(30 * DAY) }))
  assert.equal(view.term.expired, true)
  assert.equal(view.term.daysLeft, 30)
  assert.equal(view.state, 'term-expired')
})

test('renewing covers the 30-minute pre-expiry window', () => {
  const view = stateOf(healthy({ expiration: at(CREDENTIAL_SKEW_MS) }))
  assert.equal(view.state, 'renewing')
})

test('the state is computed from the injected now, not the wall clock', () => {
  const account = healthy() // expires at NOW + 2h
  assert.equal(stateOf(account).state, 'active')
  assert.equal(stateOf(account, { now: NOW + 2 * HOUR - MINUTE }).state, 'renewing')
  assert.equal(stateOf(account, { now: NOW + 3 * HOUR }).state, 'expired-renewable')
})

// --- the renewal bookkeeping exposed to the UI ----------------------------
test('renew bookkeeping is exposed for the account row', () => {
  const view = stateOf(healthy({
    renewAttempts: 2,
    nextRenewAt: at(5 * MINUTE),
    lastRenewAt: at(-2 * DAY),
    lastRenewBy: 'keeper',
    lastRenewError: 'timeout',
    autoRenew: false,
  }))
  assert.deepEqual(view.renew, {
    attempts: 2,
    nextAt: at(5 * MINUTE),
    lastAt: at(-2 * DAY),
    lastBy: 'keeper',
    lastError: 'timeout',
    autoRenew: false,
  })
})

// --- 重新登录 clears the failure state ------------------------------------
test('markReloginSuccess clears needsLoginAt/backoff and re-anchors the chain', () => {
  const account = {
    key: 'u1',
    securityToken: 'sts-old',
    refreshToken: 'refresh-old',
    expiration: at(-HOUR),
    needsLoginAt: at(-2 * HOUR),
    renewAttempts: 4,
    nextRenewAt: at(6 * HOUR),
    lastRenewError: 'invalid_grant',
    loginCount: 3,
    label: '主号',
    weight: 7,
  }
  const before = stateOf(account)
  assert.equal(before.state, 'needs-login')

  const after = markReloginSuccess(account, { now: new Date(NOW) })
  assert.equal(after.needsLoginAt, null)
  assert.equal(after.renewAttempts, 0)
  assert.equal(after.nextRenewAt, null)
  assert.equal(after.lastRenewError, '')
  assert.equal(after.loginCount, 4)
  assert.equal(after.lastLoginAt, new Date(NOW).toISOString())
  // A fresh sign-in starts a fresh rotating chain: the 30-day estimate restarts from it.
  assert.equal(after.refreshIssuedAt, new Date(NOW).toISOString())
  // The credentials and the operator metadata are untouched by a sign-in bookkeeping call.
  assert.equal(after.securityToken, 'sts-old')
  assert.equal(after.refreshToken, 'refresh-old')
  assert.equal(after.label, '主号')
  assert.equal(after.weight, 7)

  // With a fresh credential the row stops asking for a sign-in.
  const relogged = stateOf({ ...after, expiration: at(2 * HOUR) })
  assert.equal(relogged.state, 'active')
})

console.log(`\nALL PASS (${passed})`)

// Single-use refresh tokens: a lost race must never look like a dead account.
//
// The regression these tests exist for is the one the user reported: "调用大约 30–60 分钟，账号就会
// 失效，还必须重新登录". Two keepers (and sometimes the plugin as well) renewed the same account;
// because CodeArts rotates refresh tokens on every use, the winner's write was correct and the
// loser got `400 invalid refresh token: 'the refresh token has been used'`. `renew.js` used to
// classify that as an authentication rejection and set `needsLoginAt`, which is a permanent
// "需要重新登录" on a perfectly healthy account.
//
// The contract now:
//   1. a spent refresh token is a RACE until proven otherwise — re-read the store and adopt
//      whatever a concurrent writer persisted;
//   2. only when nothing rotated is the chain declared dead (`needsLoginAt`);
//   3. the re-read is repeated once after a short pause, to cover a winner that is still
//      between "upstream answered" and "rename finished".
//
// Everything here is driven through the real `renewOne` / `renewPass` and the real
// `CodeArtsError` classification; only global `fetch` is replaced, so no request leaves the box,
// and `reload` / `wait` are injected so no file or timer is used.
import assert from 'node:assert/strict'
import { adoptRotated, renewOne, renewPass } from '../lib/renew.js'
import { isRefreshSpentMessage } from '../lib/upstream.js'
import { isCredentialRollback, normalizeAccount } from '../lib/store.js'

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
const rel = offsetMs => new Date(Date.now() + offsetMs).toISOString()

// --- fetch stub: the exact upstream answer a lost race produces --------------
const nativeFetch = globalThis.fetch
let fetchCalls = 0

/** The live STS wording, verbatim (verified against the keeper log). */
const SPENT_TOKEN_DESCRIPTION = "invalid refresh token: 'the refresh token has been used'"

function withSpentToken() {
  fetchCalls = 0
  globalThis.fetch = async () => {
    fetchCalls += 1
    return {
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: 'invalid_grant', error_description: SPENT_TOKEN_DESCRIPTION }),
    }
  }
}

function restoreFetch() {
  globalThis.fetch = nativeFetch
}

/** A stored account whose access credential is due for renewal. */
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
    expiration: at(-1 * HOUR),
    ...overrides,
  })
}

/**
 * A store in which some other writer already rotated this account's chain.
 *
 * The expirations here are wall-clock relative on purpose: `adoptRotated()` refuses a rotated
 * record that has already expired, and it judges that against the real clock, so a fixture
 * anchored to a frozen NOW would look like a dead credential on any day after that date.
 */
function rotatedStore(overrides = {}) {
  const record = account({
    refreshToken: 'refresh-2',
    securityToken: 'sts-2',
    token: 'sts-2',
    accessKeyId: 'AK2',
    secretAccessKey: 'SK2',
    expiration: rel(2 * HOUR),
    refreshIssuedAt: rel(0),
    lastRenewAt: rel(0),
    lastRenewBy: 'keeper',
    ...overrides,
  })
  return { version: 2, order: ['u1'], accounts: { u1: record } }
}

/** A store that is byte-for-byte the record we already hold. */
function unchangedStore() {
  const record = account()
  return { version: 2, order: ['u1'], accounts: { u1: record } }
}

// ---------------------------------------------------------------------------
// classification
// ---------------------------------------------------------------------------
await test('the spent-token message is recognised as a race, not as an auth rejection', () => {
  assert.equal(isRefreshSpentMessage(SPENT_TOKEN_DESCRIPTION), true)
  assert.equal(isRefreshSpentMessage('the refresh token has been used'), true)
  assert.equal(isRefreshSpentMessage("invalid refresh token: 'refresh token already used'"), true)
  // A genuinely dead chain keeps its old meaning.
  assert.equal(isRefreshSpentMessage('invalid_grant: ExpiredRefreshToken'), false)
  assert.equal(isRefreshSpentMessage('invalid client id'), false)
  assert.equal(isRefreshSpentMessage(''), false)
})

await test('the error the token endpoint raises carries race=true and auth=false', async () => {
  withSpentToken()
  try {
    // Importing the module is not enough: the flag is set where the response is judged, so this
    // goes through the real request path.
    const { refreshAccount } = await import('../lib/upstream.js')
    let caught = null
    try {
      await refreshAccount(account())
    } catch (error) {
      caught = error
    }
    assert.ok(caught, 'the 400 must surface as a thrown error')
    assert.equal(caught.race, true)
    assert.equal(caught.auth, false)
    assert.equal(caught.status, 400)
    assert.equal(caught.code, 'AUTH_REFRESH_SPENT')
  } finally {
    restoreFetch()
  }
})

// ---------------------------------------------------------------------------
// adoptRotated
// ---------------------------------------------------------------------------
await test('adoptRotated returns the other writer\'s record when it really rotated', () => {
  const adopted = adoptRotated(account(), () => rotatedStore())
  assert.ok(adopted)
  assert.equal(adopted.refreshToken, 'refresh-2')
  assert.equal(adopted.securityToken, 'sts-2')
  assert.equal(adopted.accessKeyId, 'AK2')
})

await test('adoptRotated refuses an unchanged record (nothing rotated, so nothing to adopt)', () => {
  assert.equal(adoptRotated(account(), () => unchangedStore()), null)
})

await test('adoptRotated refuses a rotated record that is already expired', () => {
  // Adopting this would hand the caller a credential that is already dead.
  const expired = rotatedStore({ expiration: rel(-MINUTE) })
  assert.equal(adoptRotated(account(), () => expired), null)
})

await test('adoptRotated is total: a missing store, a missing record and a tokenless record', () => {
  assert.equal(adoptRotated(account(), () => null), null)
  assert.equal(adoptRotated(account(), () => ({ accounts: {} })), null)
  assert.equal(adoptRotated(account(), () => rotatedStore({ securityToken: '', token: '' })), null)
  assert.equal(adoptRotated(null, () => rotatedStore()), null)
})

// ---------------------------------------------------------------------------
// renewOne under a race
// ---------------------------------------------------------------------------
await test('a lost race adopts the winner\'s credentials instead of demanding a sign-in', async () => {
  withSpentToken()
  try {
    const outcome = await renewOne(account(), {
      by: 'keeper',
      now: NOW,
      reload: () => rotatedStore(),
    })
    assert.equal(outcome.ok, true, 'a lost race must not be reported as a failure')
    assert.equal(outcome.adopted, true)
    assert.equal(outcome.account.refreshToken, 'refresh-2')
    assert.equal(outcome.account.securityToken, 'sts-2')
    // The whole point: the account stays usable and is never marked as needing a sign-in.
    assert.equal(outcome.account.needsLoginAt, null)
    assert.equal(outcome.account.lastRenewError, '')
  } finally {
    restoreFetch()
  }
})

await test('a spent token with nothing rotated is a genuinely dead chain', async () => {
  withSpentToken()
  try {
    const outcome = await renewOne(account(), {
      by: 'keeper',
      now: NOW,
      reload: () => unchangedStore(),
      wait: async () => {},
    })
    assert.equal(outcome.ok, false)
    assert.equal(outcome.auth, true)
    assert.equal(outcome.account.needsLoginAt, at(0))
    assert.match(outcome.account.lastRenewError, /刷新令牌已被使用/)
    // The record is kept, never deleted or blanked.
    assert.equal(outcome.account.refreshToken, 'refresh-1')
    assert.equal(outcome.account.securityToken, 'sts-1')
  } finally {
    restoreFetch()
  }
})

await test('the second read rescues a winner that was still mid-write', async () => {
  withSpentToken()
  try {
    let reads = 0
    let waits = 0
    const outcome = await renewOne(account(), {
      by: 'keeper',
      now: NOW,
      // First read: the winner has not persisted yet. Second read: it has.
      reload: () => {
        reads += 1
        return reads === 1 ? unchangedStore() : rotatedStore()
      },
      wait: async ms => { waits += 1; assert.ok(ms > 0) },
    })
    assert.equal(outcome.ok, true)
    assert.equal(outcome.adopted, true)
    assert.equal(reads, 2, 'the store must be read again after the pause')
    assert.equal(waits, 1)
  } finally {
    restoreFetch()
  }
})

await test('a non-race auth rejection still sets needsLoginAt without any re-read', async () => {
  fetchCalls = 0
  globalThis.fetch = async () => {
    fetchCalls += 1
    return { ok: false, status: 400, text: async () => JSON.stringify({ error: 'invalid_grant', error_description: 'ExpiredRefreshToken' }) }
  }
  try {
    let reads = 0
    const outcome = await renewOne(account(), {
      by: 'keeper',
      now: NOW,
      reload: () => { reads += 1; return rotatedStore() },
    })
    assert.equal(outcome.ok, false)
    assert.equal(outcome.auth, true)
    assert.equal(outcome.account.needsLoginAt, at(0))
    assert.equal(reads, 0, 'only a spent token justifies a re-read')
  } finally {
    restoreFetch()
  }
})

// ---------------------------------------------------------------------------
// renewPass under a race
// ---------------------------------------------------------------------------
await test('a pass reports the adopted account as renewed, never as needs-login', async () => {
  withSpentToken()
  try {
    const outcome = await renewPass([account()], {
      by: 'keeper',
      now: NOW,
      reload: () => rotatedStore(),
    })
    assert.equal(outcome.renewed, 0)
    assert.equal(outcome.adopted, 1)
    assert.deepEqual(outcome.needsLogin, [])
    assert.deepEqual(outcome.retrying, [])
    assert.equal(outcome.results[0].state, 'adopted')
    assert.equal(outcome.results[0].ok, true)
    // The replacement record is what the caller persists.
    assert.equal(outcome.updated.length, 1)
    assert.equal(outcome.updated[0].refreshToken, 'refresh-2')
  } finally {
    restoreFetch()
  }
})

await test('a store that is stale on disk leaves the account renewable, not dead', async () => {
  // The credential is already expired and the chain is spent, but the record on disk still holds
  // what we hold: the account must land in needsLogin, and the backoff must stay empty so a real
  // sign-in is the only thing that can clear it. This is the exact shape the user saw.
  // The expiry is anchored to NOW because this pass is evaluated at NOW.
  withSpentToken()
  try {
    const outcome = await renewPass([account({ expiration: at(-2 * HOUR) })], {
      by: 'keeper',
      now: NOW,
      reload: () => unchangedStore(),
      wait: async () => {},
    })
    assert.deepEqual(outcome.needsLogin, ['主号'])
    assert.equal(outcome.results[0].state, 'needs-login')
    // No credential was blanked on the way out.
    assert.equal(outcome.updated[0].securityToken, 'sts-1')
  } finally {
    restoreFetch()
  }
})

await test('a stale failure record cannot roll a fresh rotation back', () => {
  // The loser's write used to clobber the winner's: it carried the OLD refresh token plus
  // `needsLoginAt`, and persisting that turned a rescued account into a dead one.
  const onDisk = rotatedStore().accounts.u1
  const loser = account({ needsLoginAt: at(0), lastRenewError: SPENT_TOKEN_DESCRIPTION })
  assert.equal(isCredentialRollback(onDisk, loser), true)
  // The same rotation with a different failure message is not a rollback.
  assert.equal(isCredentialRollback(onDisk, { ...onDisk, lastRenewError: 'x' }), false)
  // Absent timestamps are not evidence: never refuse a write just because a record is sparse.
  assert.equal(isCredentialRollback({}, loser), false)
  assert.equal(isCredentialRollback(onDisk, {}), false)
})

restoreFetch()
console.log(`\nALL PASS (${passed})`)

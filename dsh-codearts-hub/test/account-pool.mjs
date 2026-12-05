// Account metadata, pool selection and the renewal ownership rules.
//
// The pool's choice is a pure function of the store plus the slot map, so these run without a
// network or a host: `pick()` is the same code the adapter calls before a request, and every
// renewal path here is exercised only in its "do not touch the network" branches.
import assert from 'node:assert/strict'
import { AccountPool, SLOT_LIMIT } from '../lib/pool.js'
import {
  accountList,
  normalizeAccount,
  preserveAccountMeta,
  updateAccountMeta,
  withAccountDefaults,
} from '../lib/store.js'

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

const HOUR = 60 * 60 * 1000
const rel = offsetMs => new Date(Date.now() + offsetMs).toISOString()

function makeState(rows) {
  const accounts = {}
  const order = []
  for (const row of rows) {
    accounts[row.key] = row
    order.push(row.key)
  }
  return { version: 2, order, accounts }
}

function makePool(state, { keeperAlive = false, saved = [], renewViaKeeper, reloadAccounts } = {}) {
  return new AccountPool({
    getAccounts: () => state,
    saveAccounts: next => { saved.push(next); state.order = next.order; state.accounts = next.accounts },
    getUsage: () => ({ version: 2, days: {} }),
    saveUsage: () => {},
    log: () => {},
    keeperAlive: () => keeperAlive,
    reloadAccounts: reloadAccounts ?? (() => {}),
    renewViaKeeper,
  })
}

/**
 * A keeper stand-in: writes a rotated record the way the real keeper does, then reports it.
 *
 * The rotation is what the plugin adopts, so the test exercises the real comparison
 * (adoptRotated / isCredentialRollback) rather than a mocked return value.
 */
function fakeKeeper(state, { answer = true } = {}) {
  const calls = []
  const renewViaKeeper = async (account, options) => {
    calls.push({ key: account.key, timeoutMs: options?.timeoutMs })
    if (!answer) return null
    const rotated = normalizeAccount({
      ...account,
      securityToken: account.securityToken + '-refreshed',
      token: account.securityToken + '-refreshed',
      refreshToken: account.refreshToken + '-refreshed',
      expiration: rel(2 * HOUR),
      lastRenewAt: new Date().toISOString(),
      lastRenewBy: 'keeper',
    })
    state.accounts[account.key] = rotated
    return { ok: true, account: rotated, adopted: true }
  }
  return { renewViaKeeper, calls }
}

/** A stored account that needs no renewal, so nothing below reaches the network. */
const fresh = (overrides = {}) => normalizeAccount({
  key: 'u1',
  label: '主号',
  refreshToken: 'rt',
  securityToken: 'sts',
  expiration: rel(2 * HOUR),
  ...overrides,
})

// --- operator metadata -----------------------------------------------------
await test('normalizeAccount fills operator defaults without touching credentials', () => {
  const account = normalizeAccount({ key: 'u1', token: 'tok', expiration: '2030-01-01T00:00:00Z' })
  assert.equal(account.enabled, true)
  assert.equal(account.tasksEnabled, true)
  assert.equal(account.autoRenew, true)
  assert.equal(account.weight, 1)
  assert.equal(account.group, '')
  assert.equal(account.note, '')
  assert.deepEqual(account.disabledModels, [])
  assert.equal(account.token, 'tok')
  assert.equal(account.securityToken, 'tok')
})

await test('autoRenew off is preserved, and defaulted only when absent', () => {
  assert.equal(normalizeAccount({ key: 'u1' }).autoRenew, true)
  assert.equal(normalizeAccount({ key: 'u1', autoRenew: false }).autoRenew, false)
  // Anything that is not an explicit `false` means "on": a missing field is not an opt-out.
  assert.equal(normalizeAccount({ key: 'u1', autoRenew: 0 }).autoRenew, true)
  assert.equal(withAccountDefaults({ key: 'u1', autoRenew: false }).autoRenew, false)
})

await test('withAccountDefaults keeps an explicit tasks switch when traffic is off', () => {
  const account = withAccountDefaults({ key: 'u1', enabled: false, tasksEnabled: true })
  assert.equal(account.enabled, false)
  assert.equal(account.tasksEnabled, true)
})

await test('updateAccountMeta clamps weight and normalizes the deny list', () => {
  const account = normalizeAccount({ key: 'u1' })
  updateAccountMeta(account, { weight: 999, group: '  自用  ', note: 'n', disabledModels: ['GLM-5.2', ' glm-5.2 ', 'qwen3'] })
  assert.equal(account.weight, 100)
  assert.equal(account.group, '自用')
  assert.deepEqual(account.disabledModels, ['glm-5.2', 'qwen3'])
})

await test('updateAccountMeta flips 自动续期 and 参与签到 independently of 启用', () => {
  const account = normalizeAccount({ key: 'u1' })
  updateAccountMeta(account, { autoRenew: false, tasksEnabled: false, enabled: false })
  assert.equal(account.autoRenew, false)
  assert.equal(account.tasksEnabled, false)
  assert.equal(account.enabled, false)
  updateAccountMeta(account, { autoRenew: true })
  assert.equal(account.autoRenew, true)
  assert.equal(account.enabled, false)
})

await test('preserveAccountMeta survives a credential refresh', () => {
  const source = {
    label: '主号',
    group: 'g',
    note: 'n',
    weight: 7,
    enabled: false,
    tasksEnabled: true,
    autoRenew: false,
    disabledModels: ['x'],
  }
  const refreshed = preserveAccountMeta(source, { key: 'u1', token: 'new' })
  assert.equal(refreshed.label, '主号')
  assert.equal(refreshed.weight, 7)
  assert.equal(refreshed.enabled, false)
  assert.equal(refreshed.tasksEnabled, true)
  assert.equal(refreshed.autoRenew, false)
  assert.deepEqual(refreshed.disabledModels, ['x'])
})

await test('accountList returns defaults for legacy records', () => {
  const list = accountList(makeState([{ key: 'old', token: 't' }]))
  assert.equal(list[0].enabled, true)
  assert.equal(list[0].autoRenew, true)
  assert.equal(list[0].weight, 1)
  assert.deepEqual(list[0].disabledModels, [])
})

// --- selection: free slots × weight ---------------------------------------
await test('pick honours enabled and weight', () => {
  const state = makeState([
    { key: 'a', enabled: true, weight: 1 },
    { key: 'b', enabled: true, weight: 5 },
    { key: 'c', enabled: false, weight: 100 },
  ])
  const pool = makePool(state)
  assert.equal(pool.pick().key, 'b')
  state.accounts.b.enabled = false
  assert.equal(pool.pick().key, 'a')
  state.accounts.a.enabled = false
  assert.equal(pool.pick(), null)
})

await test('pick scores free slots × weight, so a busy heavy account yields to an idle one', () => {
  const state = makeState([
    { key: 'heavy', enabled: true, weight: 2 },
    { key: 'light', enabled: true, weight: 1 },
  ])
  const pool = makePool(state)
  // heavy: 3 free × 2 = 6 beats light: 3 free × 1 = 3.
  assert.equal(pool.pick().key, 'heavy')
  // Two in-flight requests leave heavy 1 free × 2 = 2 < light 3 free × 1 = 3.
  const first = pool.markStart(state.accounts.heavy)
  const second = pool.markStart(state.accounts.heavy)
  assert.equal(pool.pick().key, 'light')
  pool.release(first)
  pool.release(second)
  assert.equal(pool.pick().key, 'heavy')
})

await test('pick never returns an account whose slots are all busy', () => {
  const state = makeState([{ key: 'only', enabled: true, weight: 100 }])
  const pool = makePool(state)
  const holds = []
  for (let index = 0; index < SLOT_LIMIT; index += 1) holds.push(pool.markStart(state.accounts.only))
  assert.equal(pool.pick(), null)
  pool.release(holds[0])
  assert.equal(pool.pick().key, 'only')
})

await test('pick skips an account that bans the requested model', () => {
  const state = makeState([
    { key: 'a', enabled: true, weight: 10, disabledModels: ['glm-5.2'] },
    { key: 'b', enabled: true, weight: 1, disabledModels: [] },
  ])
  const pool = makePool(state)
  assert.equal(pool.pick(new Set(), 'GLM-5.2').key, 'b')
  assert.equal(pool.pick(new Set(), 'other-model').key, 'a')
})

await test('slotState reports held/limit/free for the card', () => {
  const state = makeState([{ key: 'a', enabled: true }])
  const pool = makePool(state)
  const idle = pool.slotState(state.accounts.a)
  assert.deepEqual(idle, { held: 0, limit: SLOT_LIMIT, free: SLOT_LIMIT, coolingUntil: null })
  pool.markStart(state.accounts.a)
  assert.equal(pool.slotState(state.accounts.a).free, SLOT_LIMIT - 1)
})

// --- renewal ownership: the keeper owns refresh tokens while it runs ------
await test('ensureFresh returns a comfortably valid account without touching the network', async () => {
  const nativeFetch = globalThis.fetch
  let fetched = 0
  globalThis.fetch = async () => { fetched += 1; throw new Error('network must not be used') }
  try {
    const account = fresh()
    const pool = makePool(makeState([account]))
    const live = await pool.ensureFresh(account)
    assert.equal(live, account)
    assert.equal(fetched, 0)
  } finally {
    globalThis.fetch = nativeFetch
  }
})

await test('ensureFresh refuses an expired account with no refresh token, without a request', async () => {
  const nativeFetch = globalThis.fetch
  let fetched = 0
  globalThis.fetch = async () => { fetched += 1; throw new Error('network must not be used') }
  try {
    const pool = makePool(makeState([]))
    await assert.rejects(
      () => pool.ensureFresh(fresh({ expiration: rel(-HOUR), refreshToken: '' })),
      error => error.code === 'CODEARTS_NO_REFRESH_TOKEN' && /重新登录/.test(error.message),
    )
    assert.equal(fetched, 0)
  } finally {
    globalThis.fetch = nativeFetch
  }
})

await test('ensureFresh adopts the rotation the keeper makes on request', async () => {
  const nativeFetch = globalThis.fetch
  let fetched = 0
  globalThis.fetch = async () => { fetched += 1; throw new Error('network must not be used') }
  try {
    const account = fresh({ expiration: rel(-HOUR) })
    const state = makeState([account])
    const keeper = fakeKeeper(state)
    const pool = makePool(state, { keeperAlive: true, renewViaKeeper: keeper.renewViaKeeper })
    const live = await pool.ensureFresh(account)
    // The whole point: an expired credential no longer fails the turn with
    // 「正在由保活进程续期」 — the keeper is asked and its rotation is adopted.
    assert.equal(live.securityToken, 'sts-refreshed')
    assert.equal(keeper.calls.length, 1)
    assert.equal(keeper.calls[0].key, 'u1')
    // The single-use refresh token was spent by the keeper alone.
    assert.equal(fetched, 0)
  } finally {
    globalThis.fetch = nativeFetch
  }
})

await test('ensureFresh explains an unfixable credential when no keeper answers', async () => {
  const nativeFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('network must not be used') }
  try {
    const account = fresh({ expiration: rel(-HOUR), refreshToken: '' })
    const state = makeState([account])
    const keeper = fakeKeeper(state, { answer: false })
    const pool = makePool(state, { keeperAlive: true, renewViaKeeper: keeper.renewViaKeeper })
    await assert.rejects(
      () => pool.ensureFresh(account),
      error => error.code === 'CODEARTS_NO_REFRESH_TOKEN' && /重新登录/.test(error.message),
    )
  } finally {
    globalThis.fetch = nativeFetch
  }
})

await test('renewNow hands the work to the keeper instead of refusing', async () => {
  const account = fresh({ expiration: rel(-HOUR) })
  const state = makeState([account])
  const keeper = fakeKeeper(state)
  const pool = makePool(state, { keeperAlive: true, renewViaKeeper: keeper.renewViaKeeper })
  const live = await pool.renewNow(account)
  assert.equal(live.securityToken, 'sts-refreshed')
  assert.equal(live.lastRenewBy, 'keeper')
  assert.equal(keeper.calls.length, 1)
})

await test('renewNow prefers the in-process path for an account the keeper cannot fix', async () => {
  const account = fresh({ refreshToken: '' })
  const pool = makePool(makeState([account]), { keeperAlive: true })
  await assert.rejects(
    () => pool.renewNow(account),
    error => error.code === 'CODEARTS_NO_REFRESH_TOKEN',
  )
})

await test('an account the keeper would skip is renewed here instead of waiting', async () => {
  // 自动续期 off, a pending backoff, or no refresh token: every keeper pass skips these, so a
  // handoff would burn the whole wait window to learn nothing.
  const account = fresh({ expiration: rel(-HOUR), autoRenew: false })
  const state = makeState([account])
  let keeperAsked = 0
  const pool = makePool(state, { keeperAlive: true, renewViaKeeper: async () => { keeperAsked += 1; return null } })
  const handed = await pool.renewViaKeeperOnce(account)
  assert.equal(handed, null)
  assert.equal(keeperAsked, 0, 'the keeper asked nothing because its own rules would skip it')
})

await test('ensureFresh adopts a healthier record the keeper already wrote', async () => {
  // The pool's in-memory copy lags the store by a pass: the keeper rotated the chain, the chat step
  // still holds the pre-rotation record. Renewing with that record would spend an already-spent
  // refresh token and wait out a keeper handoff that has nothing to do.
  const nativeFetch = globalThis.fetch
  let fetched = 0
  globalThis.fetch = async () => { fetched += 1; throw new Error('network must not be used') }
  try {
    const stale = fresh({ expiration: rel(-HOUR), securityToken: 'sts-old', refreshToken: 'rt-old' })
    const rotated = fresh({ expiration: rel(2 * HOUR), securityToken: 'sts-new', refreshToken: 'rt-new' })
    const state = makeState([stale])
    let keeperAsked = 0
    const pool = makePool(state, {
      keeperAlive: true,
      renewViaKeeper: async () => { keeperAsked += 1; return null },
      reloadAccounts: () => { state.accounts[stale.key] = rotated },
    })
    const live = await pool.ensureFresh(stale)
    assert.equal(live.securityToken, 'sts-new')
    assert.equal(keeperAsked, 0, 'a record that is already fresh must not wake the keeper')
    assert.equal(fetched, 0)
  } finally {
    globalThis.fetch = nativeFetch
  }
})

await test('renewNow on a still-healthy credential renews here instead of waiting on the keeper', async () => {
  // The keeper only renews what is due, so handing it a healthy account would end in a timeout.
  const account = fresh()
  const state = makeState([account])
  let keeperAsked = 0
  let attempted = 0
  const pool = makePool(state, { keeperAlive: true, renewViaKeeper: async () => { keeperAsked += 1; return null } })
  const original = pool.ensureFresh.bind(pool)
  pool.ensureFresh = async (record, options) => { attempted += 1; return original(record, options) }
  const nativeFetch = globalThis.fetch
  globalThis.fetch = async () => {
    throw new Error('stop before the token endpoint: the routing decision is what this test pins')
  }
  try {
    await assert.rejects(() => pool.renewNow(account))
    assert.equal(keeperAsked, 0, 'an account that is not due must not be handed to the keeper')
    assert.equal(attempted, 1, 'the click must still try to renew, in this process')
  } finally {
    globalThis.fetch = nativeFetch
  }
})

await test('renewNow explains a missing refresh token instead of asking upstream', async () => {
  const account = fresh({ refreshToken: '' })
  const pool = makePool(makeState([account]))
  await assert.rejects(
    () => pool.renewNow(account),
    error => error.code === 'CODEARTS_NO_REFRESH_TOKEN',
  )
})

await test('renewAll reports that the keeper owns renewal instead of racing it', async () => {
  const state = makeState([fresh({ key: 'a' }), fresh({ key: 'b' })])
  const pool = makePool(state, { keeperAlive: true })
  const outcome = await pool.renewAll()
  assert.equal(outcome.skipped, 'keeper-owns-renewal')
  assert.equal(outcome.checked, 0)
  assert.equal(outcome.renewed, 0)
  assert.deepEqual(outcome.results, [])
})

await test('an in-process pass with nothing due writes nothing', async () => {
  const state = makeState([fresh({ key: 'a' }), fresh({ key: 'b', expiration: rel(3 * HOUR) })])
  const saved = []
  const pool = makePool(state, { saved })
  const outcome = await pool.renewAll({ now: Date.now() })
  assert.equal(outcome.checked, 2)
  assert.equal(outcome.renewed, 0)
  assert.equal(outcome.skipped, 2)
  assert.deepEqual(outcome.updated, [])
  assert.equal(saved.length, 0)
})

console.log(`\nALL PASS (${passed})`)

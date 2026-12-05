// Catalog durability: why 推理强度 disappeared, and what keeps it there.
//
// The regression: DSH usually starts while every credential is expired (the keeper renews them a
// minute later). Discovery has nothing to discover with in that window, so it fell back to the
// built-in seed list — which carries no thinking strengths — and the model selector then offered
// no effort levels at all, for an hour, until the next scheduled discovery. Two fixes are pinned
// here: the catalog (and the strengths it learned) is persisted and restored before the first
// discovery, and a discovery that cannot run never replaces what is already known.
import assert from 'node:assert/strict'
import { AccountPool, CATALOG_RETRY_MS, KEEPER_WAIT_COOLDOWN_MS } from '../lib/pool.js'
import { CodeArtsAdapter } from '../lib/adapter.js'
import { normalizeAccount } from '../lib/store.js'

let passed = 0
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    console.error('FAIL  ' + name)
    throw error
  }
}

const HOUR = 60 * 60 * 1000
const rel = offsetMs => new Date(Date.now() + offsetMs).toISOString()

const CACHED_MODELS = [
  { id: 'glm-5.3', name: 'GLM-5.3', contextWindow: 1048576, maxTokens: 65536, supportsImages: false, sources: ['builtin'], strengths: ['low', 'high', 'max'], defaultStrength: 'high' },
  { id: 'openpangu-2.1-pro', name: 'OpenPangu-2.1-Pro', contextWindow: 524288, maxTokens: 65536, supportsImages: true, sources: ['builtin'], strengths: [], defaultStrength: '' },
]

/** A pool with no accounts, an empty store and the two seams the catalog cache needs. */
function makePool({ accounts = [], cached = null, persisted = [] } = {}) {
  const state = { version: 2, order: accounts.map(a => a.key), accounts: Object.fromEntries(accounts.map(a => [a.key, a])) }
  const pool = new AccountPool({
    getAccounts: () => state,
    saveAccounts: next => { state.order = next.order; state.accounts = next.accounts },
    getUsage: () => ({ version: 2, days: {} }),
    saveUsage: () => {},
    log: () => {},
    keeperAlive: () => false,
    reloadAccounts: () => {},
    loadCachedCatalog: () => cached,
    persistCatalog: document => persisted.push(document),
  })
  return { pool, state, persisted }
}

const account = (overrides = {}) => normalizeAccount({
  key: 'u1',
  label: '主号',
  accessKeyId: 'AKID',
  secretAccessKey: 'SECRET',
  securityToken: 'sts',
  refreshToken: 'rt',
  expiration: rel(2 * HOUR),
  ...overrides,
})

await test('the seed catalog offers no thinking strengths at all', () => {
  const { pool } = makePool()
  pool.useSeedCatalog()
  assert.equal(pool.usedFallback, true)
  assert.equal(pool.catalogSource, 'seed')
  for (const model of pool.models()) assert.deepEqual(model.strengths, [])
  // No strengths means the adapter publishes no reasoning metadata, which is exactly what hides
  // the 推理强度 control in the composer.
  const adapter = new CodeArtsAdapter({ pool, ctx: {}, getEnabledModels: () => [], log: () => {} })
  return adapter.resolveModel('codeart', 'glm-5.3').then(info => assert.equal(info.reasoning, undefined))
})

await test('a cached catalog is restored with its thinking strengths, before any discovery', () => {
  const { pool } = makePool({ cached: { at: rel(-HOUR), models: CACHED_MODELS, variants: { 'glm-5.3': { strengths: ['low', 'high', 'max'], defaultStrength: 'high' } } } })
  const restored = pool.restoreCachedCatalog()
  assert.ok(restored, 'the cached catalog must load')
  assert.equal(pool.catalogSource, 'cache')
  assert.deepEqual(pool.model('glm-5.3').strengths, ['low', 'high', 'max'])
  // Still counted as fallback: a cached catalog is refreshed as soon as credentials allow.
  assert.equal(pool.catalogNeedsRetry(Date.now() + CATALOG_RETRY_MS + 1000), true)
})

await test('a discovery that cannot run never replaces a known catalog', async () => {
  const { pool } = makePool({ cached: { at: rel(-HOUR), models: CACHED_MODELS, variants: {} } })
  pool.restoreCachedCatalog()
  // No enabled, unexpired account: exactly the "DSH started with expired credentials" state.
  await pool.refreshCatalog({ force: true, minIntervalMs: 0 })
  assert.deepEqual(pool.model('glm-5.3').strengths, ['low', 'high', 'max'], 'the strengths must survive a skipped discovery')
  assert.equal(pool.catalogNeedsRetry(Date.now()), false, 'a retry must already be scheduled')
  assert.equal(pool.catalogNeedsRetry(Date.now() + CATALOG_RETRY_MS + 1000), true)
})

await test('strengths learned earlier still drive the selector when the catalog is the seed list', async () => {
  const { pool } = makePool({ cached: { at: rel(-HOUR), models: CACHED_MODELS, variants: { 'glm-5.3': { strengths: ['low', 'high', 'max'], defaultStrength: 'high' } } } })
  // Restore, then throw the catalog away to simulate the seed state of an older build.
  pool.restoreCachedCatalog()
  pool.catalog = null
  pool.useSeedCatalog()
  const adapter = new CodeArtsAdapter({ pool, ctx: {}, getEnabledModels: () => [], log: () => {} })
  const info = await adapter.resolveModel('codeart', 'glm-5.3')
  assert.deepEqual(info.reasoning.efforts.map(effort => effort.id), ['low', 'high', 'max'])
  assert.equal(info.reasoning.defaultEffort, 'high')
  // The labels are the user-facing ones, not raw upstream ids.
  assert.deepEqual(info.reasoning.efforts.map(effort => effort.name), ['低', '高', '最高'])
})

await test('a model upstream offers no effort levels for stays without the selector', async () => {
  const { pool } = makePool({ cached: { at: rel(-HOUR), models: CACHED_MODELS, variants: {} } })
  pool.restoreCachedCatalog()
  const adapter = new CodeArtsAdapter({ pool, ctx: {}, getEnabledModels: () => [], log: () => {} })
  const info = await adapter.resolveModel('codeart', 'openpangu-2.1-pro')
  assert.equal(info.reasoning, undefined)
})

await test('the effort table survives one unusable account', async () => {
  const { pool } = makePool()
  const accounts = [account({ key: 'a' }), account({ key: 'b' })]
  const nativeFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    if (calls === 1) throw new Error('token rejected for this endpoint')
    return { ok: true, status: 200, json: async () => ({ variants: { 'glm-5.3': { strengths: ['low', 'high'], default_strength: 'high' } } }) }
  }
  try {
    const variants = await pool.loadThinkingVariants(accounts, ['glm-5.3'])
    assert.equal(calls, 2, 'the second account must be tried')
    assert.deepEqual(variants.get('glm-5.3').strengths, ['low', 'high'])
  } finally {
    globalThis.fetch = nativeFetch
  }
})

await test('every account failing leaves the previous effort table untouched', async () => {
  const { pool } = makePool()
  pool.reasoningVariants.set('glm-5.3', { strengths: ['low', 'high'], defaultStrength: 'high' })
  const nativeFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('network down') }
  try {
    const variants = await pool.loadThinkingVariants([account({ key: 'a' })], ['glm-5.3'])
    assert.equal(variants, null)
    assert.deepEqual(pool.strengthsFor('glm-5.3').strengths, ['low', 'high'])
    assert.ok(pool.discoveryErrors.some(item => item.name === 'thinking-variants'))
  } finally {
    globalThis.fetch = nativeFetch
  }
})

await test('a 200 without a variants table is a failure, not an empty answer', async () => {
  const { pool } = makePool()
  pool.reasoningVariants.set('glm-5.3', { strengths: ['low', 'high', 'max'], defaultStrength: 'high' })
  const nativeFetch = globalThis.fetch
  // A shape upstream never documented: 200 with no variants object. Treating it as "no model has
  // effort levels" would delete the learned table and persist the deletion.
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ code: 0 }) })
  try {
    const variants = await pool.loadThinkingVariants([account({ key: 'a' })], ['glm-5.3'])
    assert.equal(variants, null)
    assert.deepEqual(pool.strengthsFor('glm-5.3').strengths, ['low', 'high', 'max'])
    assert.ok(pool.discoveryErrors.some(item => item.name === 'thinking-variants'))
  } finally {
    globalThis.fetch = nativeFetch
  }
})

await test('an explicit empty variants table is an answer, not an error', async () => {
  const { pool } = makePool()
  const nativeFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ variants: {} }) })
  try {
    const variants = await pool.loadThinkingVariants([account({ key: 'a' })], ['glm-5.3'])
    assert.equal(variants instanceof Map, true)
    assert.equal(variants.size, 0, 'upstream saying "no levels" is authoritative')
  } finally {
    globalThis.fetch = nativeFetch
  }
})

await test('the catalog is persisted in a shape the next run can restore', async () => {
  const persisted = []
  const { pool } = makePool({ persisted })
  pool.setCatalog(CACHED_MODELS, { fallback: false })
  assert.equal(persisted.length, 1)
  const document = persisted[0]
  assert.equal(document.source, 'live')
  assert.equal(document.models.length, 2)
  assert.deepEqual(document.variants['glm-5.3'].strengths, ['low', 'high', 'max'])
  // Round trip: a fresh pool restores exactly what was written.
  const next = makePool({ cached: document })
  next.pool.restoreCachedCatalog()
  assert.deepEqual(next.pool.model('glm-5.3').strengths, ['low', 'high', 'max'])
  assert.equal(next.pool.model('openpangu-2.1-pro').name, 'OpenPangu-2.1-Pro')
})

await test('a keeper wait is not repeated for the same account inside the cooldown', async () => {
  let asked = 0
  const state = { version: 2, order: ['u1'], accounts: { u1: account({ expiration: rel(-HOUR) }) } }
  const pool = new AccountPool({
    getAccounts: () => state,
    saveAccounts: next => { state.order = next.order; state.accounts = next.accounts },
    getUsage: () => ({ version: 2, days: {} }),
    saveUsage: () => {},
    log: () => {},
    keeperAlive: () => true,
    reloadAccounts: () => {},
    renewViaKeeper: async () => { asked += 1; return null },
  })
  const first = await pool.renewViaKeeperOnce(state.accounts.u1)
  assert.equal(first, null)
  assert.equal(asked, 1)
  const second = await pool.renewViaKeeperOnce(state.accounts.u1)
  assert.equal(second, null)
  assert.equal(asked, 1, 'a stuck keeper must not stall every request')
  assert.ok(KEEPER_WAIT_COOLDOWN_MS > 0)
})

console.log(`\nALL PASS (${passed})`)

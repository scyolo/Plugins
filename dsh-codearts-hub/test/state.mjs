// Durable-state contracts: the renamed files, the one-time copy-forward from v1, and the usage
// ledger's retention and rolling windows.
//
// Every test here points DSH_HOME at a throwaway directory *before* the first store call, so the
// real profile in the user's home directory is never read or written. `dshHome()` resolves the
// environment variable on each call, which is what makes this possible without a host.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// --- redirect all state to a temp home (must happen before any store call) --
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-codearts-hub-state-'))
process.env.DSH_HOME = HOME

const store = await import('../lib/store.js')
const { localDay } = await import('../lib/util.js')
const { KEEPER_LOG_FILE, KEEPER_STATE_FILE } = await import('../lib/keeper.js')
const { UPDATE_STATE_FILE } = await import('../lib/updates.js')

const {
  ACCOUNTS_FILE,
  DEFAULT_USAGE_RETENTION_DAYS,
  RUNTIME_FILE,
  USAGE_FILE,
  accountLifecycle,
  accountList,
  accountsPath,
  ensureMigrated,
  loadAccounts,
  loadUsage,
  recordUsage,
  saveAccounts,
  saveUsage,
  usageView,
  usagePath,
} = store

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
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)

// ---------------------------------------------------------------------------
// v1 files, planted before ANY store call: the migration runs once per process, so the fixtures
// must exist before the first `accountsPath()`/`ensureMigrated()`.
// ---------------------------------------------------------------------------
// A v1 account store, a v1 usage ledger whose *new* file already exists (so it must not be
// overwritten), and no v1 runtime file at all.
const V1_ACCOUNTS = {
  version: 1,
  order: ['u-old'],
  accounts: {
    'u-old': {
      key: 'u-old',
      userId: 'u-old',
      userName: 'hw-old',
      label: '旧账号',
      securityToken: 'sts-old',
      accessKeyId: 'AKOLD',
      secretAccessKey: 'SKOLD',
      // v1 marked accounts imported from the old plugin; that concept is gone in v2.
      borrowed: true,
      expiration: new Date(Date.now() - 60_000).toISOString(),
      weight: 4,
      group: '历史',
    },
  },
}
const V1_USAGE = { version: 1, days: { '2026-01-01': { requests: 99, inputTokens: 1, outputTokens: 1, cachedTokens: 0, models: {}, accounts: {}, hours: {} } } }
const NEW_USAGE = { version: 2, days: { '2026-02-02': { requests: 1, inputTokens: 1, outputTokens: 1, cachedTokens: 0, models: {}, accounts: {}, hours: {} } } }
writeJson(path.join(HOME, 'codeart-accounts.json'), V1_ACCOUNTS)
writeJson(path.join(HOME, 'codeart-usage.json'), V1_USAGE)
writeJson(path.join(HOME, USAGE_FILE), NEW_USAGE)

// ---------------------------------------------------------------------------
// v1 → v2 file names
// ---------------------------------------------------------------------------
test('every state file carries the codearts-hub- prefix (no codeart- leftovers)', () => {
  const names = [ACCOUNTS_FILE, USAGE_FILE, RUNTIME_FILE, KEEPER_STATE_FILE, KEEPER_LOG_FILE, UPDATE_STATE_FILE]
  assert.deepEqual(names, [
    'codearts-hub-accounts.json',
    'codearts-hub-usage.json',
    'codearts-hub-runtime.json',
    'codearts-hub-keeper.json',
    'codearts-hub-keeper.log',
    'codearts-hub-update-state.json',
  ])
  for (const name of names) assert.match(name, /^codearts-hub-/)
})

test('paths resolve inside DSH_HOME, not the user profile', () => {
  assert.equal(accountsPath(), path.join(HOME, ACCOUNTS_FILE))
  assert.equal(usagePath(), path.join(HOME, USAGE_FILE))
  assert.equal(path.dirname(accountsPath()), HOME)
})

// ---------------------------------------------------------------------------
// one-time copy-forward from the v1 (`dsh-wb-hub`) state files
// ---------------------------------------------------------------------------
test('a missing v2 file is copied forward from its v1 name', () => {
  const result = ensureMigrated()
  assert.deepEqual(result.errors, [])
  assert.ok(result.copied.includes(`codeart-accounts.json → ${ACCOUNTS_FILE}`), JSON.stringify(result.copied))
  const copied = readJson(path.join(HOME, ACCOUNTS_FILE))
  assert.deepEqual(copied, V1_ACCOUNTS)
  // The v1 file is left where it was, as its own backup.
  assert.deepEqual(readJson(path.join(HOME, 'codeart-accounts.json')), V1_ACCOUNTS)
  // No v1 runtime file existed, so nothing was invented for it.
  assert.equal(result.copied.some(entry => entry.includes(RUNTIME_FILE)), false)
})

test('an existing v2 file is never overwritten by the migration', () => {
  const result = ensureMigrated()
  assert.equal(result.copied.some(entry => entry.includes(USAGE_FILE)), false)
  assert.deepEqual(readJson(path.join(HOME, USAGE_FILE)), NEW_USAGE)
  // The v1 usage ledger is still on disk, untouched.
  assert.deepEqual(readJson(path.join(HOME, 'codeart-usage.json')), V1_USAGE)
})

test('migration is idempotent and ran exactly once', () => {
  const first = ensureMigrated()
  const second = ensureMigrated()
  assert.equal(first, second)
})

test('the migrated v1 account loads with v2 defaults and lands as "needs a sign-in"', () => {
  const state = loadAccounts()
  assert.equal(state.version, 2)
  assert.deepEqual(state.order, ['u-old'])
  const account = state.accounts['u-old']
  // Operator fields survive a rename.
  assert.equal(account.label, '旧账号')
  assert.equal(account.weight, 4)
  assert.equal(account.group, '历史')
  // v2 defaults are applied on read.
  assert.equal(account.autoRenew, true)
  assert.equal(account.enabled, true)
  assert.equal(account.tasksEnabled, true)
  assert.equal(account.renewAttempts, 0)
  // A v1 record has no backoff scheduled; the read path leaves the field absent (which every
  // consumer treats as "no gate"), the lifecycle view renders it as null.
  assert.equal(account.nextRenewAt ?? null, null)
  // It has no refresh token and its credential is stale: the one state that asks for a human.
  assert.equal(account.refreshToken ?? '', '')
  assert.equal(accountLifecycle(account).state, 'needs-login')
  // …and the record was not dropped, which is the whole point of migrating instead of starting over.
  assert.deepEqual(accountList(state).map(item => item.key), ['u-old'])
})

test('saveAccounts writes the v2 document shape', () => {
  const state = loadAccounts()
  state.accounts['u-new'] = { ...state.accounts['u-old'], key: 'u-new', label: '新账号', refreshToken: 'rt' }
  state.order.push('u-new')
  saveAccounts(state)
  const raw = readJson(path.join(HOME, ACCOUNTS_FILE))
  assert.equal(raw.version, 2)
  assert.deepEqual(raw.order, ['u-old', 'u-new'])
  assert.equal(raw.accounts['u-new'].label, '新账号')
  assert.equal(raw.accounts['u-new'].securityToken, 'sts-old')
  // Round-trips.
  assert.equal(loadAccounts().accounts['u-new'].label, '新账号')
})

// ---------------------------------------------------------------------------
// usage ledger: retention and rolling windows
// ---------------------------------------------------------------------------
function daysAgo(count) {
  return new Date(Date.now() - count * DAY)
}

test('saveUsage reports how many day buckets the retention window dropped', () => {
  const state = { version: 2, days: {} }
  for (let index = 0; index < 70; index += 1) {
    const day = localDay(daysAgo(69 - index))
    state.days[day] = { requests: 1, inputTokens: 1, outputTokens: 0, cachedTokens: 0, models: {}, accounts: {}, hours: {} }
  }
  const dropped = saveUsage(state, { retentionDays: 60 })
  assert.equal(dropped, 10)
  assert.equal(Object.keys(state.days).length, 60)
  // The newest days are the ones kept.
  const keys = Object.keys(state.days).sort()
  assert.equal(keys[keys.length - 1], localDay())
  const saved = readJson(path.join(HOME, USAGE_FILE))
  assert.equal(Object.keys(saved.days).length, 60)
  assert.equal(saved.version, 2)
  // Saving again drops nothing.
  assert.equal(saveUsage(loadUsage(), { retentionDays: 60 }), 0)
})

test('saveUsage clamps retention to 1..3650 days and defaults to 60', () => {
  assert.equal(DEFAULT_USAGE_RETENTION_DAYS, 60)
  const make = () => {
    const state = { version: 2, days: {} }
    for (const day of ['2026-03-01', '2026-03-02', '2026-03-03']) {
      state.days[day] = { requests: 1, inputTokens: 0, outputTokens: 0, cachedTokens: 0, models: {}, accounts: {}, hours: {} }
    }
    return state
  }
  const tiny = make()
  assert.equal(saveUsage(tiny, { retentionDays: 0 }), 2) // clamped to 1 day, not "keep nothing"
  assert.deepEqual(Object.keys(tiny.days), ['2026-03-03'])
  const garbage = make()
  assert.equal(saveUsage(garbage, { retentionDays: undefined }), 0) // default 60 keeps all
  assert.equal(Object.keys(garbage.days).length, 3)
})

test('loadUsage tolerates a missing or corrupt ledger', () => {
  const backup = path.join(HOME, 'usage-backup.json')
  fs.copyFileSync(path.join(HOME, USAGE_FILE), backup)
  fs.writeFileSync(path.join(HOME, USAGE_FILE), '{not json')
  assert.deepEqual(loadUsage(), { version: 2, days: {} })
  fs.writeFileSync(path.join(HOME, USAGE_FILE), '')
  assert.deepEqual(loadUsage(), { version: 2, days: {} })
  fs.copyFileSync(backup, path.join(HOME, USAGE_FILE))
})

test('usageView exposes today, lifetime, a 30-day window and the retention setting', () => {
  const state = { version: 2, days: {} }
  recordUsage(state, { model: 'deepseek-v4.1-flash-1017', accountKey: 'u-new', usage: { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 40 } }, at: new Date() })
  recordUsage(state, { model: 'deepseek-v4.1-flash-1017', accountKey: 'u-new', usage: { prompt_tokens: 50, completion_tokens: 10 }, at: new Date() })
  recordUsage(state, { model: 'qwen3.5-397b', accountKey: 'u-old', usage: { prompt_tokens: 10, completion_tokens: 5 }, at: daysAgo(5) })
  recordUsage(state, { model: 'qwen3.5-397b', accountKey: 'u-old', usage: { prompt_tokens: 10, completion_tokens: 5 }, at: daysAgo(40) })

  const view = usageView(state, { days: 7, retentionDays: 30 })
  assert.equal(view.retentionDays, 30)
  assert.equal(view.today.requests, 2)
  assert.equal(view.today.inputTokens, 150)
  assert.equal(view.today.cacheHitRate, 40 / 150)
  assert.equal(view.total.requests, 4)
  assert.equal(view.total.activeDays, 3)
  // The 40-day-old bucket is inside the lifetime total but outside the rolling window.
  assert.equal(view.window30.requests, 3)
  assert.equal(view.window30.days, 30)
  assert.equal(view.daySeries.length, 7)
  assert.equal(view.hourly.length, 24)
  assert.equal(view.hourly.reduce((sum, bucket) => sum + bucket.requests, 0), 2)
  // Per-model / per-account breakdowns are sorted by request count (descending).
  const byModel = Object.fromEntries(view.byModel.map(item => [item.model, item.requests]))
  assert.deepEqual(byModel, { 'deepseek-v4.1-flash-1017': 2, 'qwen3.5-397b': 2 })
  for (let index = 1; index < view.byModel.length; index += 1) {
    assert.ok(view.byModel[index - 1].requests >= view.byModel[index].requests)
  }
  assert.deepEqual(view.byAccount.map(item => item.account).sort(), ['u-new', 'u-old'])
  assert.equal(view.byAccount.find(item => item.account === 'u-new').requests, 2)
})

test('usageView echoes the default retention when none is given', () => {
  const view = usageView({ version: 2, days: {} }, { days: 7 })
  assert.equal(view.retentionDays, DEFAULT_USAGE_RETENTION_DAYS)
  assert.equal(view.total.requests, 0)
  assert.equal(view.total.activeDays, 0)
  assert.equal(view.today.cacheHitRate, null)
  assert.equal(view.window30.requests, 0)
})

fs.rmSync(HOME, { recursive: true, force: true })
console.log(`\nALL PASS (${passed})`)

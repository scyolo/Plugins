// Automation registry contracts: six jobs, real next-run clocks, working switches, honest results.
//
// The registry takes its pool / keeper / updater as injected collaborators, so these tests run
// without a network, a host or a real keeper process. `usage-cleanup` really writes, so DSH_HOME
// points at a throwaway directory.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-codearts-hub-automation-'))
process.env.DSH_HOME = HOME

const {
  Automation,
  CLEANUP_INTERVAL_MS,
  CLEANUP_KICKOFF_MS,
  HEALTH_INTERVAL_MS,
  HEALTH_KICKOFF_MS,
} = await import('../lib/automation.js')
const { KEEPER_TICK_MS } = await import('../lib/keeper.js')
const { localDay } = await import('../lib/util.js')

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
const DAY = 24 * HOUR
const rel = offsetMs => new Date(Date.now() + offsetMs).toISOString()
const near = (actual, expectedMs, toleranceMs = 10_000) =>
  Math.abs(Date.parse(actual) - expectedMs) <= toleranceMs

/** The six jobs the contract names, in registry order, with their switch flags. */
const EXPECTED_JOBS = [
  ['renew', '凭证续期保活', true],
  ['daily-claim', '每日签到', true],
  ['catalog', '模型目录刷新', false],
  ['account-health', '账号巡检', false],
  ['usage-cleanup', '用量账本清理', false],
  ['update-check', '更新检查', true],
]

/** The fields the automation page renders for every row (contract §5). */
const JOB_FIELDS = [
  'id', 'label', 'description', 'schedule', 'toggle', 'enabled', 'running',
  'lastRunAt', 'lastMessage', 'lastError', 'nextRunAt', 'lastDurationMs', 'consecutiveFailures',
]

function healthyAccount(overrides = {}) {
  return {
    key: 'u1',
    label: '主号',
    enabled: true,
    tasksEnabled: true,
    autoRenew: true,
    refreshToken: 'rt',
    // The 续期链 estimate is anchored on these two; without them a chain is unknown, not alive.
    storedAt: rel(-10 * DAY),
    refreshIssuedAt: rel(-10 * DAY),
    expiration: rel(2 * HOUR),
    ...overrides,
  }
}

function makeAutomation(overrides = {}) {
  let runtime = { ...(overrides.runtime ?? {}) }
  const runtimeApi = { get: () => runtime, save: patch => { runtime = { ...runtime, ...patch } } }
  const calls = { claimAll: 0, refreshCatalog: 0, renewAll: 0, keeperStart: 0, keeperStop: 0, updateCheck: 0, setPreferences: [] }
  const accounts = overrides.accounts ?? [healthyAccount()]
  const catalogUpdatedAt = overrides.catalogUpdatedAt ?? '2026-11-16T10:00:00.000Z'

  const pool = {
    catalogUpdatedAt,
    accounts: () => accounts,
    claimAll: async () => {
      calls.claimAll += 1
      return overrides.claim ?? [{ key: 'u1', label: '主号', state: 'claimed', amount: 12 }]
    },
    refreshCatalog: async () => {
      calls.refreshCatalog += 1
      if (overrides.catalogError) throw new Error(overrides.catalogError)
      return [{ id: 'm1' }, { id: 'm2' }]
    },
    renewAll: async () => {
      calls.renewAll += 1
      return overrides.renewOutcome ?? { checked: 1, renewed: 0, skipped: 1, needsLogin: [], retrying: [], results: [], updated: [] }
    },
    ...overrides.pool,
  }

  const updateState = {
    background: false,
    lastAttempt: null,
    lastError: '',
    latestVersion: null,
    updateAvailable: false,
    source: { configured: false },
    ...overrides.update,
  }
  const updates = {
    status: () => ({ ...updateState }),
    check: async () => {
      calls.updateCheck += 1
      return { ...updateState, ...overrides.updateCheckResult }
    },
    setPreferences: patch => {
      calls.setPreferences.push(patch)
      if (patch?.background !== undefined) updateState.background = patch.background
    },
  }

  const keeperState = {
    enabled: true,
    alive: false,
    reason: 'not started',
    pid: null,
    lastPass: null,
    ...overrides.keeper,
  }
  const keeper = {
    view: () => ({ ...keeperState }),
    start: () => {
      calls.keeperStart += 1
      keeperState.enabled = true
      keeperState.alive = true
      keeperState.pid = 4242
      return { ok: true, pid: 4242 }
    },
    stop: () => {
      calls.keeperStop += 1
      keeperState.enabled = false
      keeperState.alive = false
      return { ok: true, pid: 4242 }
    },
  }

  const automation = new Automation({
    pool,
    updates,
    keeper,
    saveRuntime: runtimeApi.save,
    runtimeState: runtimeApi.get,
    log: () => {},
    discoveryIntervalMs: overrides.discoveryIntervalMs ?? HOUR,
    autoClaimDefault: overrides.autoClaimDefault ?? false,
    retentionDays: overrides.retentionDays ?? 60,
  })
  return { automation, runtime: runtimeApi, calls, keeperState, updateState, accounts, catalogUpdatedAt }
}

const job = (automation, id) => automation.status().jobs.find(item => item.id === id)

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------
await test('the six v2 jobs are registered, in order, with the contract labels', () => {
  const { automation } = makeAutomation()
  const jobs = automation.status().jobs
  assert.deepEqual(jobs.map(item => item.id), EXPECTED_JOBS.map(item => item[0]))
  assert.deepEqual(jobs.map(item => item.label), EXPECTED_JOBS.map(item => item[1]))
  assert.deepEqual(jobs.map(item => [item.id, item.toggle]), EXPECTED_JOBS.map(item => [item[0], item[2]]))
})

await test('the removed v1 jobs and the whole agents concept are gone', () => {
  const { automation } = makeAutomation()
  const status = automation.status()
  const ids = status.jobs.map(item => item.id)
  for (const dead of ['catalog-refresh', 'keeper', 'agents', 'borrowed-sync']) {
    assert.equal(ids.includes(dead), false, `dead job ${dead} is still registered`)
  }
  // No agent roster anywhere in the automation payload.
  assert.equal(JSON.stringify(status).includes('agents'), false)
  // …and the roster module itself no longer exists.
  assert.equal(fs.existsSync(new URL('../lib/agents.js', import.meta.url)), false)
})

await test('every job row carries the fields the page renders', () => {
  const { automation } = makeAutomation()
  for (const item of automation.status().jobs) {
    for (const field of JOB_FIELDS) {
      assert.ok(Object.hasOwn(item, field), `${item.id} is missing ${field}`)
    }
    assert.equal(typeof item.id, 'string')
    assert.equal(typeof item.label, 'string')
    assert.ok(item.label.length > 0)
    assert.equal(typeof item.description, 'string')
    assert.equal(typeof item.schedule, 'string')
    assert.ok(item.schedule.length > 0)
    assert.equal(typeof item.toggle, 'boolean')
    assert.equal(typeof item.enabled, 'boolean')
    assert.equal(typeof item.running, 'boolean')
    assert.equal(typeof item.lastMessage, 'string')
    assert.equal(typeof item.lastError, 'string')
    assert.equal(typeof item.consecutiveFailures, 'number')
    assert.ok(item.lastRunAt === null || typeof item.lastRunAt === 'string')
    assert.ok(item.nextRunAt === null || typeof item.nextRunAt === 'string')
    assert.ok(item.lastDurationMs === null || typeof item.lastDurationMs === 'number')
  }
})

// ---------------------------------------------------------------------------
// nextRunAt comes from each engine's own clock
// ---------------------------------------------------------------------------
await test('catalog reports the end of its discovery interval', () => {
  // A catalog discovered 30 minutes ago is still inside its 2-hour interval: the next run is a
  // real future instant, exactly interval-many milliseconds after the discovery.
  const discoveredAt = Date.now() - 30 * 60_000
  const { automation, catalogUpdatedAt } = makeAutomation({
    discoveryIntervalMs: 2 * HOUR,
    catalogUpdatedAt: new Date(discoveredAt).toISOString(),
  })
  const status = automation.status()
  assert.equal(status.discoveryIntervalHours, 2)
  const catalog = status.jobs.find(item => item.id === 'catalog')
  assert.equal(catalog.nextRunAt, new Date(Date.parse(catalogUpdatedAt) + 2 * HOUR).toISOString())
  assert.equal(catalog.schedule, '每 2 小时')
  assert.equal(catalog.enabled, true)
})

await test('a next run whose clock has already passed is reported as due now, never as a past plan', () => {
  // A v1 migration carries yesterday's timestamps; showing "下次执行 = 昨天" would be a fake plan.
  const stale = new Date(Date.now() - 30 * 24 * HOUR).toISOString()
  const { automation } = makeAutomation({
    discoveryIntervalMs: HOUR,
    catalogUpdatedAt: stale,
    runtime: { automation: { runs: { 'account-health': { at: stale, ok: true, message: '', error: '', durationMs: 3, failures: 0 } } } },
  })
  const now = Date.now()
  const catalog = job(automation, 'catalog')
  const health = job(automation, 'account-health')
  assert.equal(near(catalog.nextRunAt, now), true, catalog.nextRunAt)
  assert.equal(near(health.nextRunAt, now), true, health.nextRunAt)
  assert.ok(Date.parse(catalog.nextRunAt) >= now - 60_000)
})

await test('the two housekeeping jobs advertise their kickoff time before the first run', () => {
  const { automation } = makeAutomation()
  const status = automation.status()
  const now = Date.now()
  const health = status.jobs.find(item => item.id === 'account-health')
  const cleanup = status.jobs.find(item => item.id === 'usage-cleanup')
  assert.equal(near(health.nextRunAt, now + HEALTH_KICKOFF_MS), true, health.nextRunAt)
  assert.equal(near(cleanup.nextRunAt, now + CLEANUP_KICKOFF_MS), true, cleanup.nextRunAt)
  assert.equal(cleanup.schedule, '每天 1 次')
  assert.equal(health.schedule, '每 6 小时')
})

await test('a housekeeping job moves its next run to lastRun + interval after running', async () => {
  const { automation, runtime } = makeAutomation()
  await automation.run('account-health')
  const at = Date.parse(runtime.get().automation.runs['account-health'].at)
  const status = automation.status()
  assert.equal(status.jobs.find(item => item.id === 'account-health').nextRunAt, new Date(at + HEALTH_INTERVAL_MS).toISOString())
  await automation.run('usage-cleanup')
  const cleanupAt = Date.parse(runtime.get().automation.runs['usage-cleanup'].at)
  assert.equal(
    automation.status().jobs.find(item => item.id === 'usage-cleanup').nextRunAt,
    new Date(cleanupAt + CLEANUP_INTERVAL_MS).toISOString(),
  )
})

await test('renew follows the keeper: last pass + 20 minutes while it runs, nothing while it does not', () => {
  const lastPassAt = Date.now() - 5 * 60_000
  // `keeper.view()` already converts the keeper's numeric stamp into an ISO instant.
  const running = makeAutomation({ keeper: { enabled: true, alive: true, pid: 77, lastPass: { at: new Date(lastPassAt).toISOString(), renewed: 1, skipped: 2, needsLogin: [] } } })
  const renew = job(running.automation, 'renew')
  assert.equal(renew.enabled, true)
  assert.equal(renew.nextRunAt, new Date(lastPassAt + KEEPER_TICK_MS).toISOString())
  assert.match(renew.lastMessage, /保活进程运行中（pid 77）/)

  // Enabled but not running: nothing is scheduled until the supervisor brings it back.
  const stopped = makeAutomation({ keeper: { enabled: true, alive: false, reason: 'pid is gone' } })
  const idle = job(stopped.automation, 'renew')
  assert.equal(idle.enabled, true)
  assert.equal(idle.nextRunAt, null)
  assert.match(idle.lastMessage, /未运行/)

  // Switched off entirely.
  const off = makeAutomation({ keeper: { enabled: false, alive: false } })
  assert.equal(job(off.automation, 'renew').enabled, false)
  assert.equal(job(off.automation, 'renew').nextRunAt, null)
})

await test('daily-claim is due now until it has run, then next local midnight', () => {
  const pending = makeAutomation({ autoClaimDefault: true })
  const due = job(pending.automation, 'daily-claim')
  assert.equal(due.enabled, true)
  assert.equal(near(due.nextRunAt, Date.now()), true, due.nextRunAt)

  const claimed = makeAutomation({ autoClaimDefault: true, runtime: { lastAutoClaimDay: localDay() } })
  const next = job(claimed.automation, 'daily-claim').nextRunAt
  const parsed = new Date(next)
  assert.equal(parsed.getHours(), 0)
  assert.equal(parsed.getMinutes(), 0)
  assert.ok(parsed.getTime() > Date.now())

  const off = makeAutomation({ autoClaimDefault: false })
  assert.equal(job(off.automation, 'daily-claim').enabled, false)
  assert.equal(job(off.automation, 'daily-claim').nextRunAt, null)
})

await test('update-check only schedules while it is on and has attempted once', () => {
  const lastAttempt = Date.now() - HOUR
  const on = makeAutomation({ update: { background: true, lastAttempt: new Date(lastAttempt).toISOString() } })
  const item = job(on.automation, 'update-check')
  assert.equal(item.enabled, true)
  assert.equal(item.nextRunAt, new Date(lastAttempt + DAY).toISOString())

  const never = makeAutomation({ update: { background: true, lastAttempt: null } })
  assert.equal(job(never.automation, 'update-check').nextRunAt, null)

  const off = makeAutomation({ update: { background: false, lastAttempt: new Date(lastAttempt).toISOString() } })
  assert.equal(job(off.automation, 'update-check').enabled, false)
  assert.equal(job(off.automation, 'update-check').nextRunAt, null)
})

// ---------------------------------------------------------------------------
// Switches
// ---------------------------------------------------------------------------
await test('the daily-claim switch persists a runtime override and moves nextRunAt', async () => {
  const { automation, runtime } = makeAutomation({ autoClaimDefault: false })
  automation.setEnabled('daily-claim', true)
  assert.equal(runtime.get().autoClaim, true)
  assert.equal(job(automation, 'daily-claim').enabled, true)
  assert.ok(job(automation, 'daily-claim').nextRunAt)
  automation.setEnabled('daily-claim', false)
  assert.equal(runtime.get().autoClaim, false)
  assert.equal(job(automation, 'daily-claim').nextRunAt, null)
})

await test('the renew switch starts and stops the keeper', () => {
  const { automation, calls } = makeAutomation({ keeper: { enabled: false, alive: false } })
  automation.setEnabled('renew', true)
  assert.equal(calls.keeperStart, 1)
  assert.equal(job(automation, 'renew').enabled, true)
  automation.setEnabled('renew', false)
  assert.equal(calls.keeperStop, 1)
  assert.equal(job(automation, 'renew').enabled, false)
})

await test('the update-check switch writes the background preference', () => {
  const { automation, calls } = makeAutomation()
  automation.setEnabled('update-check', true)
  assert.deepEqual(calls.setPreferences[calls.setPreferences.length - 1], { background: true })
  assert.equal(job(automation, 'update-check').enabled, true)
  automation.setEnabled('update-check', false)
  assert.deepEqual(calls.setPreferences[calls.setPreferences.length - 1], { background: false })
  assert.equal(job(automation, 'update-check').enabled, false)
})

await test('a job without a switch refuses to be toggled', () => {
  const { automation } = makeAutomation()
  for (const id of ['catalog', 'account-health', 'usage-cleanup']) {
    assert.throws(() => automation.setEnabled(id, true), /has no switch/)
  }
})

// ---------------------------------------------------------------------------
// Running a job
// ---------------------------------------------------------------------------
await test('running the catalog job records its result and duration', async () => {
  const { automation, runtime, catalogUpdatedAt } = makeAutomation()
  const outcome = await automation.run('catalog')
  assert.equal(outcome.ok, true)
  assert.match(outcome.message, /2 个模型/)
  const run = runtime.get().automation.runs.catalog
  assert.ok(run.at)
  assert.equal(typeof run.durationMs, 'number')
  const item = job(automation, 'catalog')
  assert.equal(item.lastRunAt, new Date(catalogUpdatedAt).toISOString())
  assert.equal(item.consecutiveFailures, 0)
})

await test('running the daily claim records claimed credits', async () => {
  const { automation, runtime } = makeAutomation()
  const outcome = await automation.run('daily-claim')
  assert.equal(outcome.ok, true)
  assert.match(outcome.message, /12 积分/)
  assert.ok(runtime.get().lastClaimAt)
})

await test('the renew job does not race a live keeper, and says so', async () => {
  const { automation, calls } = makeAutomation({
    keeper: { enabled: true, alive: true, pid: 99, lastPass: { at: new Date().toISOString(), renewed: 3, skipped: 1, needsLogin: ['主号'] } },
    renewOutcome: { skipped: 'keeper-owns-renewal', checked: 0, renewed: 0, needsLogin: [], retrying: [], results: [] },
  })
  const outcome = await automation.run('renew')
  assert.equal(outcome.ok, true)
  assert.match(outcome.message, /保活进程正在负责续期（pid 99）/)
  assert.match(outcome.message, /本轮续期 3 个/)
  // The keeper's per-account outcome is surfaced as the failure count, not invented job state.
  assert.equal(job(automation, 'renew').consecutiveFailures, 1)
  assert.equal(calls.claimAll, 0)
})

await test('the renew job reports what an in-process pass actually did', async () => {
  const { automation } = makeAutomation({
    keeper: { enabled: false, alive: false },
    renewOutcome: {
      checked: 3,
      renewed: 1,
      skipped: 2,
      needsLogin: ['要重登'],
      retrying: [{ label: '退避中', attempts: 2, nextAt: rel(HOUR), error: 'timeout' }],
      results: [],
      updated: [],
    },
  })
  const outcome = await automation.run('renew')
  assert.equal(outcome.ok, false) // somebody has to sign in
  assert.match(outcome.message, /续期 1 个账号，跳过 2 个/)
  assert.match(outcome.message, /需要重新登录：要重登/)
  assert.match(outcome.message, /将重试 1 个/)
})

await test('the account-health job groups accounts by lifecycle state', async () => {
  const { automation } = makeAutomation({
    accounts: [
      healthyAccount({ key: 'u1', label: '有效号' }),
      healthyAccount({ key: 'u2', label: '要重登', needsLoginAt: rel(-HOUR), refreshToken: 'rt' }),
      healthyAccount({ key: 'u3', label: '可续期', expiration: rel(-2 * HOUR) }),
    ],
  })
  const outcome = await automation.run('account-health')
  assert.equal(outcome.ok, false)
  assert.match(outcome.message, /1 个需要重新登录：要重登/)
  assert.match(outcome.message, /1 个凭证已过期但可自动续期：可续期/)
  const report = automation.healthReport()
  assert.deepEqual(report.buckets['needs-login'], ['要重登'])
  assert.deepEqual(report.buckets['expired-renewable'], ['可续期'])
  assert.deepEqual(report.buckets.active, ['有效号'])
  assert.match(job(automation, 'account-health').lastMessage, /需要重新登录/)
})

await test('healthReport explains an empty store and a clean store', () => {
  const empty = makeAutomation({ accounts: [] }).automation.healthReport()
  assert.equal(empty.ok, true)
  assert.match(empty.message, /还没有账号/)

  const clean = makeAutomation().automation.healthReport()
  assert.equal(clean.ok, true)
  assert.match(clean.message, /都在有效期内/)
})

await test('usage-cleanup trims the ledger to the configured retention', async () => {
  const bucket = { requests: 1, inputTokens: 1, outputTokens: 0, cachedTokens: 0, models: {}, accounts: {}, hours: {} }
  fs.writeFileSync(path.join(HOME, 'codearts-hub-usage.json'), JSON.stringify({
    version: 2,
    days: { '2026-03-01': bucket, '2026-03-02': bucket, '2026-03-03': bucket },
  }))
  const { automation } = makeAutomation({ retentionDays: 2 })
  const outcome = await automation.run('usage-cleanup')
  assert.equal(outcome.ok, true)
  assert.match(outcome.message, /保留 2 天（原有 3 天，保留期 2 天）/)
  const saved = JSON.parse(fs.readFileSync(path.join(HOME, 'codearts-hub-usage.json'), 'utf8'))
  assert.deepEqual(Object.keys(saved.days), ['2026-03-02', '2026-03-03'])
  assert.equal(automation.status().retentionDays, 2)
})

await test('the update job reports the checker answer', async () => {
  const { automation, calls } = makeAutomation({
    update: { source: { configured: true } },
    updateCheckResult: { lastError: '', updateAvailable: false, latestVersion: null },
  })
  const outcome = await automation.run('update-check')
  assert.equal(outcome.ok, true)
  assert.match(outcome.message, /已是最新版本/)
  assert.equal(calls.updateCheck, 1)
})

await test('an unknown job is refused instead of silently doing nothing', async () => {
  const { automation } = makeAutomation()
  await assert.rejects(() => automation.run('nope'), /unknown automation job/)
})

await test('a failing job is recorded as an error and counts consecutive failures', async () => {
  const { automation, runtime } = makeAutomation({ catalogError: 'upstream down' })
  const first = await automation.run('catalog')
  assert.equal(first.ok, false)
  assert.match(first.error, /upstream down/)
  const afterFirst = job(automation, 'catalog')
  assert.match(afterFirst.lastError, /upstream down/)
  assert.equal(afterFirst.consecutiveFailures, 1)
  assert.equal(typeof runtime.get().automation.runs.catalog.durationMs, 'number')

  await automation.run('catalog')
  assert.equal(job(automation, 'catalog').consecutiveFailures, 2)

  // A success clears the streak.
  const healed = makeAutomation()
  await healed.automation.run('catalog')
  assert.equal(job(healed.automation, 'catalog').consecutiveFailures, 0)
})

await test('a job never runs twice at once', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const { automation } = makeAutomation({
    pool: { claimAll: async () => { await gate; return [{ key: 'u1', label: '主号', state: 'claimed', amount: 5 }] } },
  })
  const first = automation.run('daily-claim')
  const second = await automation.run('daily-claim')
  assert.equal(second.ok, false)
  assert.equal(second.skipped, 'already running')
  assert.equal(job(automation, 'daily-claim').running, true)
  release()
  const outcome = await first
  assert.equal(outcome.ok, true)
  assert.equal(job(automation, 'daily-claim').running, false)
})

fs.rmSync(HOME, { recursive: true, force: true })
console.log(`\nALL PASS (${passed})`)

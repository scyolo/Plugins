// dsh-codearts-hub Host half: registers the `codeart` LLM route, keeps the model catalog fresh,
// owns the sign-in flow, and serves the card/hub JSON API.
//
// Coexistence is a hard requirement: this plugin inserts only its own Loader row, claims only
// the `codeart` provider id, and writes only its own DSH_HOME files.
//
// The account model here is deliberately lifecycle-first. Each account carries three clocks —
// the ~2 hour STS access credential, the ~30 day rotating refresh chain, and the upstream plan
// window — and `accountLifecycle()` folds them into one state the UI renders verbatim. Renewal
// never deletes an account and never blanks a credential: an expired access token is renewed as
// long as the chain lives, and only an upstream rejection turns an account into 需要重新登录.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AccountPool, CATALOG_RETRY_MS } from './lib/pool.js'
import { CodeArtsAdapter } from './lib/adapter.js'
import { LoginManager, LOGIN_MODES } from './lib/login.js'
import { fetchIdentity, fetchCredits } from './lib/upstream.js'
import {
  DEFAULT_USAGE_RETENTION_DAYS,
  accountLifecycle,
  accountList,
  accountsPath,
  ensureMigrated,
  isExpired,
  loadAccounts,
  loadUsage,
  markReloginSuccess,
  normalizeAccount,
  preserveAccountMeta,
  removeAccount,
  runtimePath,
  saveAccounts,
  saveUsage,
  updateAccountMeta,
  upsertAccount,
  usagePath,
  usageView,
} from './lib/store.js'
import { readJson, writeJsonAtomic, dshHome, localDay, shorten } from './lib/util.js'
import { keeperLogPath, keeperStats, keeperSupportsRequests, requestKeeperRenewal, spawnKeeper, stopKeeper } from './lib/keeper.js'
import { UpdateChecker, normalizeSource, updateStatePath } from './lib/updates.js'
import { Automation, CLEANUP_INTERVAL_MS, CLEANUP_KICKOFF_MS, HEALTH_INTERVAL_MS, HEALTH_KICKOFF_MS } from './lib/automation.js'

export const name = 'dsh-codearts-hub'

/** The version Plugin Manager installed; the update check compares against it. */
const PLUGIN_VERSION = (() => {
  try {
    return String(JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0.0.0')
  } catch {
    return '0.0.0'
  }
})()

/** The LLM service is a hard dependency: without it this plugin has nothing to register on. */
export const inject = ['llm']

const PROVIDER_ID = 'codeart'
const PROVIDER_NAME = 'CodeArts'
const OFFICIAL_USAGE_URL = 'https://codearts.huaweicloud.com/portal/settings/personal-usage'
const DEFAULT_DISCOVERY_INTERVAL_MS = 60 * 60 * 1000
/**
 * How often to look at a catalog that is not from live discovery.
 *
 * The catalog is what tells the model selector which thinking strengths a model offers, so a
 * placeholder catalog is not a cosmetic problem: it hides 推理强度. A minute-sized poll after a
 * failed or skipped discovery is cheap next to waiting for the next hourly pass.
 */
const CATALOG_RETRY_POLL_MS = Math.min(30_000, CATALOG_RETRY_MS)
const API_PREFIX = '/api/codearts-hub'
/**
 * A string only the 0.3.2 sign-in flow prints in `client.js`.
 *
 * The self-check uses it to answer "did the fix actually reach the browser?", which is otherwise
 * invisible: a stale bundle makes a repaired relogin look broken, because the old UI has no
 * 「改用目标账号登录」 button and silently accepts the wrong account.
 */
const CLIENT_LOGIN_SWITCH_MARKER = '改用目标账号登录'

const ROUTES = {
  status: `${API_PREFIX}/status`,
  login: `${API_PREFIX}/login`,
  loginStatus: `${API_PREFIX}/login/status`,
  token: `${API_PREFIX}/token`,
  accounts: `${API_PREFIX}/accounts`,
  accountAction: `${API_PREFIX}/accounts/action`,
  enabledModels: `${API_PREFIX}/enabled-models`,
  refreshModels: `${API_PREFIX}/refresh-models`,
  testModel: `${API_PREFIX}/test-model`,
  doctor: `${API_PREFIX}/doctor`,
  logout: `${API_PREFIX}/logout`,
  claim: `${API_PREFIX}/claim`,
  credits: `${API_PREFIX}/credits`,
  keeper: `${API_PREFIX}/keeper`,
  update: `${API_PREFIX}/update`,
  updateCheck: `${API_PREFIX}/update/check`,
  updatePreferences: `${API_PREFIX}/update/preferences`,
  automation: `${API_PREFIX}/automation`,
  automationRun: `${API_PREFIX}/automation/run`,
  automationToggle: `${API_PREFIX}/automation/toggle`,
}

/** 127.0.0.1/::1 only: the card calls this from the GUI, nothing else should reach it. */
function loopbackRequest(req) {
  const address = req.socket?.remoteAddress ?? ''
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) return false
  const host = String(req.headers?.host ?? '')
  const hostname = host.replace(/:\d+$/, '')
  return hostname === '' || hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

async function readBody(req, limit = 1_000_000) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text.trim()) return {}
  return JSON.parse(text)
}

function runtimeState() {
  const raw = readJson(runtimePath(), null)
  return raw && typeof raw === 'object' ? raw : {}
}

function labelOf(account) {
  return account?.label || account?.userName || String(account?.key ?? '').slice(0, 8)
}

export function apply(ctx, config = {}) {
  const log = message => {
    try {
      console.log(`[dsh-codearts-hub] ${message}`)
    } catch { /* logging is best effort */ }
  }

  // v1 wrote codeart-*.json; copy those forward once so a rename can never lose an account.
  const migration = ensureMigrated()
  if (migration.copied.length > 0) log(`migrated v1 state: ${migration.copied.join(', ')}`)
  for (const problem of migration.errors) log(`state migration warning: ${problem}`)

  let accountState = loadAccounts()
  const usageState = loadUsage()
  const runtime = runtimeState()

  const configuredEnabled = Array.isArray(config.enabledModels) ? config.enabledModels.map(String) : []
  let enabledModels = Array.isArray(runtime.enabledModels) ? runtime.enabledModels.map(String) : configuredEnabled
  const retentionDays = Number(config.usageRetentionDays) > 0
    ? Number(config.usageRetentionDays)
    : (Number(runtime.usageRetentionDays) > 0 ? Number(runtime.usageRetentionDays) : DEFAULT_USAGE_RETENTION_DAYS)
  /** Daily check-in: profile config default, overridable from the automation page. */
  const autoClaimEnabled = () => {
    const current = runtimeState()
    if (typeof current.autoClaim === 'boolean') return current.autoClaim
    return config.autoClaim === true
  }
  /** The composer dock shares host chrome, so it stays switchable from the profile config. */
  const showDock = config.showDock !== false
  /**
   * Credential keeper. Default on: the upstream access token lives only two hours, and keeping
   * the rotating refresh chain alive is what stops the user from having to sign in again.
   * A runtime override (card / `keeper stop`) wins over the profile config.
   */
  const keepAliveEnabled = () => {
    const current = runtimeState()
    if (typeof current.keepAlive === 'boolean') return current.keepAlive
    return config.keepAlive !== false
  }

  const saveRuntime = patch => {
    const next = { ...runtimeState(), ...patch }
    writeJsonAtomic(runtimePath(), next)
  }

  const usageStore = {
    get: () => usageState,
    save: state => saveUsage(state, { retentionDays }),
  }

  // ---------------------------------------------------------------------
  // Update discovery
  // ---------------------------------------------------------------------
  // Preferences live in the plugin's runtime file next to `keepAlive`, so changing the update
  // source does not rewrite the user's profile patch. The checker itself persists only its
  // bookkeeping (last attempt / last success / latest version) in its own file.
  const updatePreferences = () => {
    const raw = runtimeState().update
    return raw && typeof raw === 'object' ? raw : {}
  }
  const updates = new UpdateChecker({
    currentVersion: PLUGIN_VERSION,
    statePath: updateStatePath(),
    getPreferences: updatePreferences,
    savePreferences: preferences => saveRuntime({ update: preferences }),
    log,
  })
  ctx.effect(() => updates.start(), 'dsh-codearts-hub: update discovery')

  /**
   * The catalog cache: models plus the thinking strengths learned from upstream.
   *
   * It lives in the plugin's own runtime file because it must survive a restart. A cold start with
   * expired credentials cannot discover anything, and without this cache it would show the seed
   * list — which carries no strengths — until the first successful discovery, which used to be as
   * late as the hourly timer. That is the whole "推理强度不见了" regression.
   */
  const loadCachedCatalog = () => {
    const raw = runtimeState().catalog
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.models)) return null
    return raw
  }
  const persistCatalog = catalog => saveRuntime({ catalog })

  const pool = new AccountPool({
    getAccounts: () => accountState,
    saveAccounts: state => {
      accountState = state
      saveAccounts(state)
    },
    getUsage: usageStore.get,
    saveUsage: usageStore.save,
    log,
    // "Owns renewals" is stricter than "the process exists": a keeper whose heartbeat has gone
    // stale is not making progress, and letting it block the in-process renewal is how a request
    // ends up refused with 「正在由保活进程续期」 while nothing is actually renewing.
    keeperAlive: () => {
      const stats = keeperStats()
      return stats.alive === true && stats.stale !== true
    },
    reloadAccounts: () => { accountState = loadAccounts() },
    onFailure: (record, failures) => {
      saveRuntime({ lastFailure: record, failures })
    },
    onCatalogChanged: () => {
      try {
        ctx.emit?.('llm/models-updated', PROVIDER_ID)
      } catch (error) {
        log(`models-updated emit failed: ${error?.message}`)
      }
    },
    loadCachedCatalog,
    persistCatalog,
    /**
     * Hand one renewal to the keeper when it owns renewals.
     *
     * Refresh tokens are single-use, so the keeper stays the single writer: the plugin writes a
     * request note, the keeper wakes within a second and runs a pass, and the plugin adopts the
     * rotation from the account store. A keeper started by an older build does not watch for
     * requests at all, so there is nothing to ask — answer null and let the caller renew in-process
     * (losing that race is harmless: the loser adopts the winner's write).
     */
    renewViaKeeper: async (account, { timeoutMs } = {}) => {
      try {
        const stats = keeperStats()
        if (stats.alive !== true || stats.stale === true) return null
        if (!keeperSupportsRequests(stats.state)) return null
        return await requestKeeperRenewal(account, { home: dshHome(), timeoutMs })
      } catch (error) {
        log(`keeper handoff failed: ${error?.message}`)
        return null
      }
    },
  })

  // Publish what earlier runs learned before the first discovery attempt, so the model selector
  // has real models and thinking strengths the moment DSH finishes loading the plugin.
  pool.restoreCachedCatalog()

  const adapter = new CodeArtsAdapter({
    pool,
    ctx,
    log,
    getEnabledModels: () => enabledModels,
  })

  // Keep the failure history across reloads so the diagnostics page survives a restart.
  try {
    const persisted = runtimeState().failures
    if (Array.isArray(persisted)) pool.failures = persisted.slice(0, 8)
  } catch (error) {
    log(`failure history load failed: ${error?.message}`)
  }

  // ---------------------------------------------------------------------
  // Provider registration
  // ---------------------------------------------------------------------
  const disposeAdapter = ctx.llm.registerAdapter([PROVIDER_ID], adapter)
  ctx.effect(() => () => disposeAdapter(), 'dsh-codearts-hub: provider adapter')

  selfCheck({ log }).catch(error => log(`startup self-check failed: ${error?.message}`))

  // ---------------------------------------------------------------------
  // Session-slot snapshot for the CLI
  // ---------------------------------------------------------------------
  // Slots are live in-process state, so the CLI (a separate process) can only see what is
  // persisted. A short interval keeps that copy fresh enough to explain a wait.
  ctx.effect(() => {
    let previous = ''
    const publish = () => {
      try {
        const slots = pool.slots()
        const signature = JSON.stringify(slots)
        // Only touch the disk when occupancy actually changed: a 10 s write of an unchanged
        // snapshot for every idle minute is churn the user never asked for.
        if (signature === previous) return
        previous = signature
        saveRuntime({ slots, slotsAt: new Date().toISOString() })
      } catch (error) {
        log(`slot snapshot failed: ${error?.message}`)
      }
    }
    publish()
    const timer = setInterval(publish, 10_000)
    timer.unref?.()
    return () => clearInterval(timer)
  }, 'dsh-codearts-hub: session slot snapshot')

  // ---------------------------------------------------------------------
  // Catalog: once at startup, then hourly
  // ---------------------------------------------------------------------
  const discoveryIntervalMs = Number(config.discoveryIntervalMs) > 0
    ? Number(config.discoveryIntervalMs)
    : DEFAULT_DISCOVERY_INTERVAL_MS

  ctx.effect(() => {
    let cancelled = false
    let running = false
    const run = async () => {
      if (cancelled || running) return
      running = true
      try {
        await pool.refreshCatalog({ force: true })
      } catch (error) {
        log(`model discovery failed: ${error?.message}`)
      } finally {
        running = false
      }
    }
    const kickoff = setTimeout(run, 500)
    kickoff.unref?.()
    const timer = setInterval(run, discoveryIntervalMs)
    timer.unref?.()
    // The catalog decides whether the model selector offers 推理强度 at all. A catalog that is a
    // seed placeholder or a cached copy is retried soon instead of at the next hourly pass, which
    // is the difference between "the effort selector came back by itself" and "it was missing for
    // the first hour of every session".
    const retry = setInterval(() => {
      if (cancelled || running) return
      if (!pool.catalogNeedsRetry()) return
      void run()
    }, CATALOG_RETRY_POLL_MS)
    retry.unref?.()
    return () => {
      cancelled = true
      clearTimeout(kickoff)
      clearInterval(timer)
      clearInterval(retry)
    }
  }, 'dsh-codearts-hub: hourly model discovery')

  // ---------------------------------------------------------------------
  // Daily check-in (opt-in through `autoClaim`)
  // ---------------------------------------------------------------------
  // The switch can be turned on after boot from the automation page, so the timer is always
  // installed and re-reads the switch on every tick. One run per local day: the runtime file
  // remembers the day, so a restart cannot claim twice.
  ctx.effect(() => {
    let running = false
    const tick = async () => {
      if (running || !autoClaimEnabled()) return
      try {
        const today = localDay()
        const state = runtimeState()
        if (state.lastAutoClaimDay === today) return
        running = true
        const results = await pool.claimAll()
        saveRuntime({
          lastAutoClaimDay: today,
          lastAutoClaimAt: new Date().toISOString(),
          lastAutoClaimResults: results,
        })
        log(`auto check-in: ${results.map(item => `${item.label}:${item.state}`).join(', ') || 'no accounts'}`)
      } catch (error) {
        log(`auto check-in failed: ${error?.message}`)
      } finally {
        running = false
      }
    }
    const kickoff = setTimeout(tick, 30_000)
    kickoff.unref?.()
    const timer = setInterval(tick, 60 * 60 * 1000)
    timer.unref?.()
    return () => {
      clearTimeout(kickoff)
      clearInterval(timer)
    }
  }, 'dsh-codearts-hub: daily auto check-in')

  // ---------------------------------------------------------------------
  // Periodic housekeeping: the two jobs that have no other engine
  // ---------------------------------------------------------------------
  // The automation page promises 账号巡检 every 6 hours and 账本清理 daily, so something has to
  // actually do it — a schedule shown as prose but never run is worse than no schedule at all.
  // Both go through `automation.run`, which records the result and refuses to run twice at once.
  ctx.effect(() => {
    const fire = id => {
      automation.run(id).catch(error => log(`housekeeping ${id} failed: ${error?.message}`))
    }
    const timers = [
      setTimeout(() => fire('account-health'), HEALTH_KICKOFF_MS),
      setInterval(() => fire('account-health'), HEALTH_INTERVAL_MS),
      setTimeout(() => fire('usage-cleanup'), CLEANUP_KICKOFF_MS),
      setInterval(() => fire('usage-cleanup'), CLEANUP_INTERVAL_MS),
    ]
    for (const timer of timers) timer.unref?.()
    return () => {
      clearTimeout(timers[0])
      clearInterval(timers[1])
      clearTimeout(timers[2])
      clearInterval(timers[3])
    }
  }, 'dsh-codearts-hub: periodic housekeeping')

  // ---------------------------------------------------------------------
  // Credential keeper: keep the rotating refresh chain alive while DSH is closed
  // ---------------------------------------------------------------------
  const keeperView = () => {
    const stats = keeperStats()
    const raw = stats.state?.lastPass
    const lastPass = raw && typeof raw === 'object'
      ? {
          at: Number(raw.at) ? new Date(Number(raw.at)).toISOString() : null,
          checked: Number(raw.checked) || 0,
          renewed: Number(raw.renewed) || 0,
          adopted: Number(raw.adopted) || 0,
          skipped: Number(raw.skipped) || 0,
          needsLogin: Array.isArray(raw.needsLogin) ? raw.needsLogin : [],
          retrying: Array.isArray(raw.retrying) ? raw.retrying : [],
          note: raw.note ?? null,
          error: raw.error ?? null,
        }
      : null
    return {
      enabled: keepAliveEnabled(),
      alive: stats.alive,
      // Ownership is the lock's answer; `stale`/`wedged` describe progress and are what the
      // diagnostics page uses to tell "working" from "holding the lock and doing nothing".
      stale: stats.stale === true,
      wedged: stats.wedged === true,
      reason: stats.reason,
      pid: stats.pid ?? stats.state?.pid ?? null,
      heartbeatAgeMs: stats.heartbeatAgeMs ?? null,
      version: stats.state?.version ?? null,
      // Whether this keeper can be asked for an immediate pass; false means 手动续期 has to renew
      // in-process, and the diagnostics page can say so instead of wondering why.
      protocol: Number(stats.state?.protocol) || 0,
      canRenewOnRequest: keeperSupportsRequests(stats.state),
      lastRequest: stats.state?.lastRequest ?? null,
      startedAt: Number(stats.state?.startedAt) ? new Date(Number(stats.state.startedAt)).toISOString() : null,
      heartbeatAt: Number(stats.state?.heartbeatAt) ? new Date(Number(stats.state.heartbeatAt)).toISOString() : null,
      lastPass,
      logPath: keeperLogPath(),
    }
  }

  /** Only an account this plugin can renew itself is worth the keeper's time. */
  const refreshableAccounts = state => accountList(state ?? loadAccounts()).filter(account => account.autoRenew !== false && account.refreshToken)

  /**
   * Start the keeper when it is wanted and there is something for it to keep alive.
   * Called on a timer and right after a sign-in, so a fresh login gets protection immediately
   * instead of waiting for the next minute tick.
   */
  let keeperSpawnAt = 0
  const ensureKeeper = () => {
    try {
      if (!keepAliveEnabled()) return { ok: false, reason: 'keeper is switched off' }
      if (refreshableAccounts().length === 0) return { ok: false, reason: 'no account with automatic renewal enabled' }
      const stats = keeperStats()
      if (stats.alive && !stats.wedged) return { ok: true, adopted: true, pid: stats.pid, reason: stats.reason }
      if (Date.now() - keeperSpawnAt < 60_000) return { ok: false, reason: 'retry throttle' }
      keeperSpawnAt = Date.now()
      // `force` only matters for the wedged case: a keeper that took the lock and then stopped
      // writing heartbeats is not "busy", it is stuck, and waiting for it forever is how 保活
      // silently stops renewing. The watchdog replaces it once, and the new one owns the lock.
      const outcome = spawnKeeper({ home: dshHome(), pluginVersion: PLUGIN_VERSION, force: stats.wedged === true })
      const action = outcome.adopted ? 'already running' : (stats.wedged ? 'restarted (previous keeper was wedged)' : 'started')
      log(outcome.ok
        ? `credential keeper ${action} (pid ${outcome.pid ?? '?'})`
        : `credential keeper failed to start: ${outcome.reason}`)
      return outcome
    } catch (error) {
      log(`credential keeper check failed: ${error?.message}`)
      return { ok: false, reason: String(error?.message ?? error) }
    }
  }

  /**
   * Replace a keeper left over from an older build of this plugin.
   *
   * A keeper process outlives plugin reloads and DSH restarts, so after an update the *old* code is
   * still what runs in the background — and that code has no handoff watcher, which is precisely
   * why 手动续期 could only answer 「保活进程正在负责续期」. Restarting it once is cheaper than
   * carrying two protocols forever, and the keeper holds no state that a restart loses.
   */
  const upgradeKeeperIfNeeded = () => {
    try {
      if (!keepAliveEnabled()) return null
      const stats = keeperStats()
      if (stats.alive !== true || stats.wedged === true) return null
      if (keeperSupportsRequests(stats.state)) return null
      log(`credential keeper pid ${stats.pid ?? stats.state?.pid ?? '?'} predates the renewal handoff (protocol ${Number(stats.state?.protocol) || 1}); restarting it`)
      stopKeeper()
      // Shares the spawn throttle with ensureKeeper, so the two timers cannot each start a keeper
      // while the replacement is still taking its lock.
      keeperSpawnAt = Date.now()
      return spawnKeeper({ home: dshHome(), pluginVersion: PLUGIN_VERSION })
    } catch (error) {
      log(`credential keeper upgrade failed: ${error?.message}`)
      return null
    }
  }

  ctx.effect(() => {
    // Upgrade first, then make sure a keeper exists: the second call adopts whatever the first
    // started, and its own throttle covers the case where the replacement has not locked yet.
    const upgrade = setTimeout(upgradeKeeperIfNeeded, 1200)
    const kickoff = setTimeout(ensureKeeper, 2500)
    upgrade.unref?.()
    kickoff.unref?.()
    const timer = setInterval(ensureKeeper, 60_000)
    timer.unref?.()
    return () => {
      clearTimeout(upgrade)
      clearTimeout(kickoff)
      clearInterval(timer)
    }
  }, 'dsh-codearts-hub: credential keeper')

  // ---------------------------------------------------------------------
  // Automation
  // ---------------------------------------------------------------------
  const automation = new Automation({
    pool,
    updates,
    keeper: {
      view: keeperView,
      start: () => {
        saveRuntime({ keepAlive: true })
        return spawnKeeper({ home: dshHome(), pluginVersion: PLUGIN_VERSION })
      },
      stop: () => {
        const outcome = stopKeeper()
        saveRuntime({ keepAlive: false })
        return outcome
      },
    },
    saveRuntime,
    runtimeState,
    log,
    discoveryIntervalMs,
    autoClaimDefault: config.autoClaim === true,
    retentionDays,
  })

  // ---------------------------------------------------------------------
  // Sign-in
  // ---------------------------------------------------------------------
  const login = new LoginManager({
    log,
    onAccount: async (account, { mode, targetKey }) => {
      accountState = loadAccounts()
      const existing = accountState.accounts?.[account.key]
      const target = targetKey ? accountState.accounts?.[targetKey] : null
      const targetLabel = target ? labelOf(target) : ''
      // Re-authorizing a specific account can come back as somebody else: the browser still has a
      // session, or the user picked another identity.
      const mismatch = mode === 'relogin' && Boolean(targetKey) && account.key !== targetKey

      // A mismatch writes NOTHING. Persisting the account the browser happened to be signed into
      // is what made "重新登录 B" silently rewrite A (and, when A was new, litter the list with a
      // duplicate). The target account is left exactly as it was, and `lib/login.js` immediately
      // offers a logout-first retry that can actually reach it.
      if (mismatch) {
        log(`sign-in mode=${mode} landed on ${labelOf(account)}, not the target ${targetLabel || targetKey.slice(0, 8)}; nothing written`)
        return { created: false, refreshed: false, mismatch: true, targetLabel }
      }

      let created = false
      let refreshed = false
      if (existing) {
        // Keep the operator's label/group/weight/switches: v1 replaced the whole record here,
        // so a routine re-login silently reset everything the user had configured.
        const merged = normalizeAccount(preserveAccountMeta(existing, { ...account, key: existing.key }))
        accountState.accounts[existing.key] = markReloginSuccess(merged)
        refreshed = true
      } else {
        const record = markReloginSuccess(normalizeAccount(account))
        if (!accountState.accounts[record.key]) accountState.order.push(record.key)
        accountState.accounts[record.key] = record
        created = true
      }
      saveAccounts(accountState)
      // A fresh account is exactly what the keeper exists for: start it now rather than waiting.
      ensureKeeper()
      try {
        await pool.refreshCatalog({ force: true, minIntervalMs: 0 })
      } catch (error) {
        log(`post-login discovery failed: ${error?.message}`)
      }
      log(`sign-in mode=${mode}${created ? ' created' : ' refreshed'} ${labelOf(account)}`)
      return { created, refreshed, mismatch, targetLabel }
    },
  })
  ctx.effect(() => () => { login.closeAll().catch(() => {}) }, 'dsh-codearts-hub: login sockets')

  const snapshot = async ({ forceCredits = false } = {}) => {
    const accounts = accountList(accountState)
    const slots = new Map(pool.slots().map(item => [item.key, item]))
    const models = pool.models()
    const wants = new Set(enabledModels.map(id => id.toLowerCase()))
    const creditEntries = await pool.creditsSummary({ force: forceCredits })
    const creditByKey = new Map(creditEntries.map(entry => [entry.key, entry]))
    const runtimeNow = runtimeState()

    const accountRows = accounts.map(account => {
      const lifecycle = accountLifecycle(account)
      return {
        key: account.key,
        label: labelOf(account),
        userName: account.userName,
        userId: account.userId,
        // The UI renders this object verbatim: the state decision tree lives in exactly one place.
        lifecycle,
        expiration: account.expiration,
        expired: isExpired(account),
        // Operator metadata: the hub page edits these and the pool obeys them.
        enabled: account.enabled !== false,
        tasksEnabled: account.tasksEnabled !== false,
        autoRenew: account.autoRenew !== false,
        weight: Number(account.weight) || 1,
        group: account.group || '',
        note: account.note || '',
        disabledModels: Array.isArray(account.disabledModels) ? account.disabledModels : [],
        lastLoginAt: account.lastLoginAt ?? null,
        loginCount: Number(account.loginCount) || 0,
        credits: creditByKey.get(account.key) ?? null,
        slots: slots.get(account.key) ?? { held: 0, limit: 3, free: 3, coolingUntil: null },
      }
    })

    const countState = state => accountRows.filter(row => row.lifecycle.state === state).length
    const enabledRows = accountRows.filter(row => row.enabled)

    return {
      ok: true,
      plugin: { id: 'dsh-codearts-hub', name: 'CodeArts 中枢', version: PLUGIN_VERSION },
      provider: { id: PROVIDER_ID, name: PROVIDER_NAME },
      accounts: accountRows,
      summary: {
        accounts: accountRows.length,
        enabled: enabledRows.length,
        disabled: accountRows.filter(row => !row.enabled).length,
        active: countState('active'),
        renewing: countState('renewing'),
        renewFailing: countState('renew-failing'),
        expiredRenewable: countState('expired-renewable'),
        needsLogin: countState('needs-login'),
        termExpired: countState('term-expired'),
        expiringCredential: accountRows.filter(row => row.lifecycle.credential.expiringSoon).length,
        autoRenewOff: accountRows.filter(row => !row.autoRenew).length,
        freeSlots: enabledRows.reduce((sum, row) => sum + (Number(row.slots?.free) || 0), 0),
        totalSlots: enabledRows.length * 3,
      },
      credits: creditEntries,
      claim: {
        at: runtimeNow.lastClaimAt ?? null,
        results: runtimeNow.lastClaimResults ?? null,
        autoClaim: autoClaimEnabled(),
        autoClaimedAt: runtimeNow.lastAutoClaimAt ?? null,
      },
      keeper: keeperView(),
      update: updates.status(),
      automation: automation.status(),
      // The newest request failures, so a turn that died mid-run can be explained after the
      // fact: the harness rebuilds the failure it shows, so this copy holds the upstream reason.
      failures: (Array.isArray(pool.failures) ? pool.failures : []).map(item => ({ ...item })),
      lastFailure: pool.failures?.[0] ?? runtimeNow.lastFailure ?? null,
      models: models.map(model => ({
        id: model.id,
        name: model.name || model.id,
        desc: model.desc || '',
        contextWindow: model.contextWindow,
        maxTokens: model.maxTokens,
        supportsImages: model.supportsImages === true,
        benefit: model.benefit === true,
        category: model.category || '',
        credits: model.credits || '',
        sources: model.sources ?? [],
        strengths: Array.isArray(model.strengths) ? model.strengths : [],
        enabled: wants.size === 0 || wants.has(model.id.toLowerCase()),
      })),
      enabledModels,
      catalog: {
        updatedAt: pool.catalogUpdatedAt,
        usedFallback: pool.usedFallback === true,
        // 'live' | 'cache' | 'seed' — a seed catalog is the one state where no model can offer
        // 推理强度, so it is worth telling the user which one they are looking at.
        source: pool.catalogSource,
        retryAt: Number(pool.catalogRetryAt) ? new Date(Number(pool.catalogRetryAt)).toISOString() : null,
        errors: pool.discoveryErrors ?? [],
      },
      usage: usageView(usageState, { retentionDays }),
      links: { officialUsage: OFFICIAL_USAGE_URL },
      dirs: { accounts: accountsPath(), usage: usagePath(), updateState: updateStatePath() },
      features: { dock: showDock },
    }
  }

  const doctor = async () => {
    const checks = []
    const accounts = accountList(accountState)
    const writable = (() => {
      try {
        fs.mkdirSync(dshHome(), { recursive: true })
        fs.accessSync(dshHome(), fs.constants.W_OK)
        return true
      } catch {
        return false
      }
    })()
    checks.push({ name: 'DSH 主目录可写', status: writable ? 'ok' : 'fail', detail: dshHome() })
    checks.push({
      name: '已保存的账号',
      status: accounts.length > 0 ? 'ok' : 'warn',
      detail: accounts.length > 0 ? `${accounts.length} 个账号` : '尚未登录任何华为云账号',
    })

    // Group by the same lifecycle the account page shows, so a diagnostic run and the UI can
    // never disagree about what is wrong.
    const lifecycles = accounts.map(account => ({ account, lifecycle: accountLifecycle(account) }))
    const needsLogin = lifecycles.filter(item => item.lifecycle.state === 'needs-login')
    const renewable = lifecycles.filter(item => item.lifecycle.state === 'expired-renewable')
    const renewFailing = lifecycles.filter(item => item.lifecycle.state === 'renew-failing')
    const termSoon = lifecycles.filter(item => item.lifecycle.term.daysLeft !== null && item.lifecycle.term.daysLeft >= 0 && item.lifecycle.term.daysLeft <= 7)
    const actionNeeded = needsLogin.length + renewable.length + renewFailing.length
    // Always reported, even when everything is fine: a diagnostic that silently omits the
    // lifetime section is indistinguishable from one that never checked it.
    checks.push({
      name: '使用期限',
      status: accounts.length === 0 ? 'warn' : (actionNeeded === 0 ? 'ok' : 'warn'),
      detail: accounts.length === 0
        ? '尚无账号'
        : actionNeeded === 0
          ? `${lifecycles.filter(item => item.lifecycle.state === 'active').length} 个账号有效 · 续期链正常`
          : [
              `需要重新登录 ${needsLogin.length}`,
              `凭证可自动续期 ${renewable.length}`,
              `续期失败将重试 ${renewFailing.length}`,
              `权益 7 天内到期 ${termSoon.length}`,
            ].join(' · '),
    })
    if (needsLogin.length > 0) {
      checks.push({
        name: '需要重新登录',
        status: 'warn',
        detail: `${needsLogin.length} 个账号：${needsLogin.map(item => labelOf(item.account)).join('、')}（账号已保留，登录后自动恢复保活）`,
      })
    }
    if (renewable.length > 0) {
      checks.push({
        name: '凭证已过期但可续期',
        status: 'warn',
        detail: `${renewable.length} 个账号：${renewable.map(item => labelOf(item.account)).join('、')}（保活进程会继续尝试）`,
      })
    }
    if (renewFailing.length > 0) {
      checks.push({
        name: '续期失败将重试',
        status: 'warn',
        detail: renewFailing.map(item => `${labelOf(item.account)}：${item.lifecycle.renew.lastError || '未知原因'}`).join(' · '),
      })
    }
    if (termSoon.length > 0) {
      checks.push({
        name: '权益即将到期',
        status: 'warn',
        detail: termSoon.map(item => `${labelOf(item.account)} ${item.lifecycle.term.daysLeft} 天`).join('、'),
      })
    }

    let providers = []
    try {
      providers = ctx.llm.listProviders().map(item => item.id)
    } catch { /* registry read failed */ }
    checks.push({
      name: 'Provider 注册',
      status: providers.includes(PROVIDER_ID) ? 'ok' : 'fail',
      detail: providers.includes(PROVIDER_ID) ? `已注册 ${PROVIDER_ID}` : `未找到 ${PROVIDER_ID}`,
    })
    checks.push({
      name: '全部已注册 provider',
      status: 'ok',
      detail: providers.length > 0 ? providers.join(', ') : '（空）',
    })
    const catalogSourceLabel = pool.catalogSource === 'live'
      ? '实时发现'
      : (pool.catalogSource === 'cache' ? '缓存目录' : '内置种子清单')
    checks.push({
      name: '模型清单',
      status: pool.catalogSource === 'live' ? 'ok' : 'warn',
      detail: `${pool.models().length} 个模型（${catalogSourceLabel}），更新于 ${pool.catalogUpdatedAt ?? '尚未发现'}`
        + `，带思考档位的模型 ${pool.models().filter(model => Array.isArray(model.strengths) && model.strengths.length > 0).length} 个`
        + (pool.usedFallback && pool.catalogRetryAt
          ? `；下一次刷新尝试 ${new Date(Number(pool.catalogRetryAt)).toLocaleString('zh-CN')}`
          : ''),
    })
    if ((pool.discoveryErrors ?? []).length > 0) {
      checks.push({
        name: '发现告警',
        status: 'warn',
        detail: pool.discoveryErrors.map(item => `${item.name}: ${shorten(item.message, 120)}`).join(' · '),
      })
    }
    checks.push({ name: '用量账本', status: 'ok', detail: `${usagePath()}（保留 ${retentionDays} 天）` })

    // Surfacing the last stream failure is what turns "本轮运行失败" from a riddle into a fact:
    // the harness rebuilds the failure it displays, so the upstream reason only lives here.
    const lastFailure = pool.failures?.[0] ?? runtimeState().lastFailure ?? null
    if (lastFailure) {
      checks.push({
        name: '最近一次请求失败',
        status: 'warn',
        detail: `${lastFailure.at} · ${lastFailure.model || '未知模型'} · [${lastFailure.code}]${lastFailure.status ? ' ' + lastFailure.status : ''} ${shorten(lastFailure.message, 200)}`,
      })
    } else {
      checks.push({ name: '最近一次请求失败', status: 'ok', detail: '本次运行还没有失败的请求' })
    }
    checks.push(clientBundleCheck())
    checks.push(await servedBundleCheck(ctx))

    const keeper = keeperView()
    const refreshableCount = refreshableAccounts(accountState).length
    checks.push({
      name: '凭证保活进程',
      // A wedged keeper is the one case where "alive" is not good news: it holds the lock, so
      // nobody else may renew, and it is not making progress. Say so instead of reporting green.
      status: !keeper.enabled ? 'ok' : (keeper.wedged ? 'warn' : (keeper.alive ? 'ok' : 'warn')),
      detail: !keeper.enabled
        ? '未开启（配置 keepAlive: false）'
        : keeper.wedged
          ? `pid ${keeper.pid} 拿着锁但心跳已 ${Math.round((keeper.heartbeatAgeMs ?? 0) / 1000)} 秒没更新：看门狗会替换它，也可在「自动化 → 凭证续期保活」关掉再打开`
          : keeper.alive
            ? `运行中 pid ${keeper.pid} · 本轮续期 ${keeper.lastPass?.renewed ?? 0} 个`
              + `${keeper.lastPass?.adopted ? ` · 采纳并发续期 ${keeper.lastPass.adopted} 个` : ''}`
              + ` · 最近一轮 ${keeper.lastPass?.at ?? '尚未执行'}`
              // A keeper that cannot take a handoff request is still a working keeper — the
              // difference is only that 手动续期 renews in-process, which is worth saying out loud.
              + ` · 手动续期${keeper.canRenewOnRequest ? '由保活进程执行' : '由插件自己执行（保活进程需重启以支持转交）'}`
            : refreshableCount === 0
              ? '未运行（没有开启自动续期的账号可续期）'
              : `未运行：${keeper.reason}`,
    })

    const update = updates.status()
    checks.push({
      name: '更新检查',
      status: update.lastError ? 'warn' : 'ok',
      detail: !update.source.configured
        ? `当前版本 ${update.currentVersion} · 未配置更新源（在左侧栏「CodeArts 中枢 → 更新」里配置）`
        : `当前版本 ${update.currentVersion} · 最新 ${update.latestVersion ?? '未知'}`
          + ` · ${update.background ? '每日自动检查' : '仅手动检查'}`
          + (update.lastAttempt ? ` · 上次检查 ${update.lastAttempt}` : ' · 尚未检查')
          + (update.lastError ? ` · 上次失败：${update.lastError}` : ''),
    })

    // Resolve a few models through the LLM service itself: this is the same call path the
    // model selector uses, so it proves the adapter is wired rather than merely registered.
    const resolved = []
    try {
      // Sample models that actually advertise thinking strengths first, so the check shows them.
      const sampleModels = [...pool.models()].sort((a, b) => (b.strengths?.length ?? 0) - (a.strengths?.length ?? 0)).slice(0, 3)
      for (const model of sampleModels) {
        try {
          const info = await ctx.llm.resolveModelInfo(PROVIDER_ID, model.id, AbortSignal.timeout(5000))
          resolved.push({
            id: model.id,
            contextWindow: info?.context?.contextWindow ?? null,
            efforts: Array.isArray(info?.reasoning?.efforts) ? info.reasoning.efforts.map(item => item.id) : [],
            defaultEffort: info?.reasoning?.defaultEffort ?? null,
          })
        } catch (error) {
          resolved.push({ id: model.id, error: shorten(String(error?.message ?? error), 160) })
        }
      }
    } catch (error) {
      resolved.push({ error: shorten(String(error?.message ?? error), 160) })
    }
    const resolveFailures = resolved.filter(item => item.error)
    checks.push({
      name: '模型解析（经 llm 服务）',
      status: resolved.length > 0 && resolveFailures.length === 0 ? 'ok' : 'warn',
      detail: resolveFailures.length === 0
        ? resolved.map(item => `${item.id}: 上下文 ${item.contextWindow}${item.efforts.length > 0 ? ` · 思考档位 ${item.efforts.join('/')}` : ''}`).join(' · ')
        : resolveFailures.map(item => `${item.id ?? '?'}: ${item.error}`).join(' · '),
    })

    return {
      ok: true,
      checks,
      modelsResolved: resolved,
      paths: { home: dshHome(), accounts: accountsPath(), usage: usagePath() },
      versions: { plugin: PLUGIN_VERSION, provider: PROVIDER_ID, node: process.versions.node },
    }
  }

  // ---------------------------------------------------------------------
  // HTTP API for the card and the hub page
  // ---------------------------------------------------------------------
  ctx.inject(['webServer'], webCtx => {
    const disposers = []
    const route = (path, handler) => {
      disposers.push(webCtx.webServer.register({ kind: 'exact', path, handler }))
    }
    const guard = handler => async (req, res) => {
      if (!loopbackRequest(req)) {
        sendJson(res, 403, { ok: false, error: 'request-not-trusted' })
        return
      }
      try {
        await handler(req, res)
      } catch (error) {
        log(`route failed: ${error?.message}`)
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        else res.end()
      }
    }

    route(ROUTES.status, guard(async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      sendJson(res, 200, await snapshot({ forceCredits: url.searchParams.get('credits') === 'force' }))
    }))

    route(ROUTES.credits, guard(async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      sendJson(res, 200, { ok: true, credits: await pool.creditsSummary({ force: true }) })
    }))

    route(ROUTES.claim, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const keys = Array.isArray(body.keys) ? body.keys.map(String) : undefined
      const results = await pool.claimAll({ keys })
      const claimed = results.filter(item => item.state === 'claimed')
      const outcome = {
        ok: claimed.length > 0 || results.every(item => item.state === 'already'),
        results,
        claimed,
        amount: claimed.reduce((sum, item) => sum + (Number(item.amount) || 0), 0),
      }
      saveRuntime({
        lastClaimAt: new Date().toISOString(),
        lastClaimResults: results,
        lastClaimAmount: outcome.amount,
      })
      sendJson(res, 200, { ...outcome, credits: await pool.creditsSummary({ force: true }) })
    }))

    route(ROUTES.login, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req).catch(() => ({}))
      // `mode` decides which of the three flows runs; `switchAccount` stays accepted so an older
      // client build still behaves like "add another account".
      const mode = LOGIN_MODES.includes(String(body?.mode ?? ''))
        ? String(body.mode)
        : (body?.switchAccount === true ? 'add' : 'current')
      const key = String(body?.key ?? '')
      if (mode === 'relogin' && key) {
        const target = accountList(loadAccounts()).find(account => account.key === key)
        if (!target) return sendJson(res, 404, { ok: false, error: '要重新登录的账号不存在' })
      }
      const label = mode === 'relogin' && key
        ? labelOf(accountList(loadAccounts()).find(account => account.key === key))
        : ''
      const started = await login.start({ mode, key, label })
      sendJson(res, 200, { ok: true, ...started })
    }))

    route(ROUTES.loginStatus, guard(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const state = url.searchParams.get('state') ?? ''
      sendJson(res, 200, { ok: true, ...login.status(state) })
    }))

    route(ROUTES.token, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const token = String(body.token ?? '').trim()
      if (!token) return sendJson(res, 400, { ok: false, error: '令牌为空' })
      try {
        const candidate = normalizeAccount({
          key: `token-${Date.now().toString(36)}`,
          securityToken: token,
          token,
          accessKeyId: String(body.accessKeyId ?? ''),
          secretAccessKey: String(body.secretAccessKey ?? ''),
          expiration: String(body.expiration ?? ''),
        })
        if (!candidate.accessKeyId || !candidate.secretAccessKey) {
          return sendJson(res, 400, {
            ok: false,
            error: '只有安全令牌还不够：CodeArts 的请求还需要临时 AK/SK。请在「高级」里填入 accessKeyId / secretAccessKey，或直接用浏览器登录。',
          })
        }
        const identity = await fetchIdentity(candidate)
        candidate.key = identity.userId || candidate.key
        candidate.userId = identity.userId
        candidate.userName = identity.userName
        candidate.domainId = identity.domainId
        candidate.label = identity.userName || candidate.key.slice(0, 8)
        accountState = loadAccounts()
        const existing = accountState.accounts[candidate.key]
        const record = existing
          ? normalizeAccount(preserveAccountMeta(existing, candidate))
          : normalizeAccount(candidate)
        upsertAccount(accountState, record)
        saveAccounts(accountState)
        await pool.refreshCatalog({ force: true, minIntervalMs: 0 })
        sendJson(res, 200, { ok: true, account: candidate.key })
      } catch (error) {
        sendJson(res, 400, { ok: false, error: shorten(String(error?.message ?? error), 240) })
      }
    }))

    route(ROUTES.accounts, guard(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const id = url.searchParams.get('id') ?? ''
      if (req.method === 'DELETE') {
        accountState = loadAccounts()
        const removed = removeAccount(accountState, id)
        if (removed) saveAccounts(accountState)
        return sendJson(res, removed ? 200 : 404, { ok: removed, error: removed ? undefined : '账号不存在' })
      }
      if (req.method === 'PATCH') {
        const body = await readBody(req)
        accountState = loadAccounts()
        const account = accountState.accounts[id]
        if (!account) return sendJson(res, 404, { ok: false, error: '账号不存在' })
        updateAccountMeta(account, body)
        saveAccounts(accountState)
        return sendJson(res, 200, { ok: true, account: accountList(accountState).find(item => item.key === id) ?? null })
      }
      return sendJson(res, 405, { ok: false, error: 'method not allowed' })
    }))

    route(ROUTES.accountAction, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const action = String(body.action ?? '')
      const keys = Array.isArray(body.keys) ? body.keys.map(String).filter(Boolean) : []
      accountState = loadAccounts()
      // Deliberately the *stored* records, not `accountList()` views: that helper returns copies,
      // so mutating them wrote nothing back — which silently broke 启用/停用 (and now 自动续期)
      // while still answering `ok: true`. `loadAccounts()` already applied the defaults in place.
      const targets = (keys.length === 0 ? accountState.order.slice() : keys)
        .map(key => accountState.accounts[key])
        .filter(Boolean)
      if (targets.length === 0) return sendJson(res, 400, { ok: false, error: '没有匹配的账号' })
      const results = []

      if (action === 'enable' || action === 'disable') {
        for (const account of targets) {
          updateAccountMeta(account, { enabled: action === 'enable' })
          results.push({ key: account.key, label: labelOf(account), ok: true })
        }
        saveAccounts(accountState)
        return sendJson(res, 200, { ok: true, action, results })
      }

      if (action === 'set-auto-renew') {
        const enabled = body.enabled === true
        for (const account of targets) {
          updateAccountMeta(account, { autoRenew: enabled })
          results.push({ key: account.key, label: labelOf(account), ok: true, autoRenew: enabled })
        }
        saveAccounts(accountState)
        // Turning the last switch on is exactly when the keeper should exist; turning every switch
        // off is when it has nothing left to do.
        if (enabled) ensureKeeper()
        else if (refreshableAccounts(accountState).length === 0) stopKeeper()
        return sendJson(res, 200, { ok: true, action, results, keeper: keeperView() })
      }

      if (action === 'test') {
        for (const account of targets) {
          try {
            const live = await pool.ensureFresh(account)
            const credits = await fetchCredits(live)
            pool.rememberTerm(live, credits?.credits)
            results.push({
              key: account.key,
              label: labelOf(account),
              ok: true,
              credits: credits?.credits?.total?.remain ?? null,
              plan: credits?.credits?.planName ?? '',
              termEndAt: credits?.credits?.periodEnd ?? null,
            })
          } catch (error) {
            results.push({ key: account.key, label: labelOf(account), ok: false, error: shorten(String(error?.message ?? error), 200) })
          }
        }
        accountState = loadAccounts()
        return sendJson(res, 200, { ok: results.every(item => item.ok), action, results })
      }

      // `renew` is the v2 name; `refresh` is the v1 spelling kept as an alias.
      if (action === 'renew' || action === 'refresh') {
        for (const account of targets) {
          try {
            const live = await pool.renewNow(account)
            results.push({
              key: account.key,
              label: labelOf(account),
              ok: true,
              expiration: live.expiration,
              // 'keeper' or 'plugin': whoever actually spent the refresh token, so the toast can say
              // it instead of the old blanket refusal.
              by: live.lastRenewBy || '',
              lifecycle: accountLifecycle(live),
            })
          } catch (error) {
            results.push({ key: account.key, label: labelOf(account), ok: false, error: shorten(String(error?.message ?? error), 200), code: error?.code ?? null })
          }
        }
        accountState = loadAccounts()
        return sendJson(res, 200, { ok: results.every(item => item.ok), action, results })
      }

      if (action === 'relogin') {
        const account = targets[0]
        if (targets.length > 1) return sendJson(res, 400, { ok: false, error: '重新登录一次只能针对一个账号' })
        const started = await login.start({ mode: 'relogin', key: account.key, label: labelOf(account) })
        return sendJson(res, 200, { ok: true, action, key: account.key, ...started })
      }

      if (action === 'claim') {
        const claimResults = await pool.claimAll({ keys: targets.map(account => account.key) })
        const claimed = claimResults.filter(item => item.state === 'claimed')
        const amount = claimed.reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
        saveRuntime({ lastClaimAt: new Date().toISOString(), lastClaimResults: claimResults, lastClaimAmount: amount })
        return sendJson(res, 200, {
          ok: true,
          action,
          amount,
          results: claimResults.map(item => ({ key: item.key, ok: item.state !== 'failed', state: item.state, amount: item.amount, message: item.message })),
        })
      }

      return sendJson(res, 400, { ok: false, error: '未知操作' })
    }))

    route(ROUTES.update, guard(async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      sendJson(res, 200, { ok: true, update: updates.status() })
    }))

    route(ROUTES.updateCheck, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      sendJson(res, 200, { ok: true, update: await updates.check({ manual: true }) })
    }))

    route(ROUTES.updatePreferences, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      if (body.background !== undefined && typeof body.background !== 'boolean') {
        return sendJson(res, 400, { ok: false, error: 'background 必须是布尔值' })
      }
      if (body.source !== undefined) {
        const type = String(body.source?.type ?? '')
        if (!['none', 'github', 'manifest', 'npm', 'file'].includes(type)) {
          return sendJson(res, 400, { ok: false, error: '更新源类型无效' })
        }
        if (type !== 'none') {
          const normalized = normalizeSource(body.source)
          if (normalized.invalid || !normalized.value) {
            return sendJson(res, 400, {
              ok: false,
              error: '更新源地址格式不正确：GitHub 用 owner/repo，清单用 https://…json，npm 用包名，本地用 .json 文件路径',
            })
          }
        }
      }
      updates.setPreferences({ background: body.background, source: body.source })
      sendJson(res, 200, { ok: true, update: updates.status() })
    }))

    route(ROUTES.automation, guard(async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      sendJson(res, 200, { ok: true, automation: automation.status() })
    }))

    route(ROUTES.automationRun, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const id = String(body.id ?? '')
      if (!id) return sendJson(res, 400, { ok: false, error: '缺少任务 id' })
      const outcome = await automation.run(id)
      sendJson(res, outcome.ok ? 200 : 500, { ...outcome })
    }))

    route(ROUTES.automationToggle, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const id = String(body.id ?? '')
      if (!id) return sendJson(res, 400, { ok: false, error: '缺少任务 id' })
      try {
        const status = automation.setEnabled(id, body.enabled === true)
        sendJson(res, 200, { ok: true, automation: status })
      } catch (error) {
        sendJson(res, 400, { ok: false, error: shorten(String(error?.message ?? error), 240) })
      }
    }))

    route(ROUTES.enabledModels, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const list = Array.isArray(body.enabledModels) ? body.enabledModels.map(String) : []
      const known = new Set(pool.models().map(model => model.id))
      enabledModels = list.filter(id => known.has(id))
      saveRuntime({ enabledModels })
      try {
        ctx.emit?.('llm/models-updated', PROVIDER_ID)
      } catch { /* emit is advisory */ }
      sendJson(res, 200, { ok: true, enabledModels })
    }))

    route(ROUTES.refreshModels, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      try {
        const models = await pool.refreshCatalog({ force: true, minIntervalMs: 0 })
        sendJson(res, 200, { ok: true, count: models.length })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: shorten(String(error?.message ?? error), 240) })
      }
    }))

    route(ROUTES.keeper, guard(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (req.method === 'GET') return sendJson(res, 200, { ok: true, keeper: keeperView() })
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const action = String(body.action ?? '')
      if (action === 'stop') {
        const result = stopKeeper()
        saveRuntime({ keepAlive: false })
        log(`credential keeper stopped by request (pid ${result.pid ?? '?'})`)
        return sendJson(res, 200, { ok: true, action, ...result, keeper: keeperView() })
      }
      if (action === 'start') {
        saveRuntime({ keepAlive: true })
        if (refreshableAccounts().length === 0) {
          return sendJson(res, 200, {
            ok: false,
            action,
            error: '没有可续期的账号：请先登录一个华为云账号，或在「账号」页打开它的「自动续期」',
            keeper: keeperView(),
          })
        }
        const outcome = spawnKeeper({ home: dshHome(), pluginVersion: PLUGIN_VERSION })
        return sendJson(res, 200, { ok: outcome.ok, action, ...outcome, keeper: keeperView() })
      }
      // Accept the query-string form too, so a browser or curl can drive it without a body.
      const fromQuery = url.searchParams.get('action')
      if (fromQuery === 'stop' || fromQuery === 'start') {
        return sendJson(res, 400, { ok: false, error: `action "${fromQuery}" needs POST` })
      }
      return sendJson(res, 400, { ok: false, error: 'expected {"action":"start"|"stop"}' })
    }))

    route(ROUTES.testModel, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const model = String(body.model ?? '')
      if (!pool.model(model)) return sendJson(res, 400, { ok: false, error: `模型 ${model} 不在清单中` })
      try {
        let text = ''
        let finish = ''
        for await (const event of pool.runChat({
          model,
          buildBody: () => ({
            model,
            messages: [{ role: 'user', content: '回复四个字：连接正常' }],
            stream: true,
            tool_stream: true,
            max_tokens: 256,
            chat_id: `probe-${Date.now().toString(36)}`,
          }),
          maxWaitMs: 30_000,
        })) {
          if (event.kind === 'text') text += event.text
          if (event.kind === 'finish') finish = event.reason
        }
        sendJson(res, 200, { ok: true, text: shorten(text, 400), finish })
      } catch (error) {
        sendJson(res, 502, { ok: false, error: shorten(String(error?.message ?? error), 240) })
      }
    }))

    route(ROUTES.doctor, guard(async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      sendJson(res, 200, await doctor())
    }))

    route(ROUTES.logout, guard(async (req, res) => {
      if (req.method !== 'DELETE') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      accountState = { version: 2, order: [], accounts: {} }
      saveAccounts(accountState)
      stopKeeper()
      sendJson(res, 200, { ok: true })
    }))

    ctx.effect(() => () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* already disposed */ }
      }
    }, 'dsh-codearts-hub: settings API routes')
  })

  log(`registered provider ${PROVIDER_ID} (${PROVIDER_NAME}); ${accountList(loadAccounts()).length} stored account(s)`)
}

/**
 * Report which client bundle the host is actually handing the browser.
 *
 * `dsh-client-modules` caches each entry's bundle bytes and only re-reads them when HMR sees the
 * file's mtime/ctime/size change, so a code edit that the running page has not picked up is a
 * real and otherwise invisible failure mode. Comparing the served bundle's size and mtime with
 * the file on disk, plus checking for a marker only the current version prints, turns "did my
 * change reach the browser?" into a checkable fact.
 */
function clientBundleCheck() {
  try {
    const clientPath = fileURLToPath(new URL('./client.js', import.meta.url))
    const stat = fs.statSync(clientPath)
    const source = fs.readFileSync(clientPath, 'utf8')
    const hasApi = source.includes(`${API_PREFIX}`)
    const hasLegacy = source.includes('/api/wbhub') || source.includes('WB 中枢') || source.includes('WorkBuddy')
    const hasAccountUi = source.includes('lifecycle')
    const hasAutoRenew = source.includes('set-auto-renew')
    // A marker only the 0.3.2 login flow prints: a stale client makes a fixed relogin look broken,
    // because the old bundle has no 「改用目标账号登录」 button to press.
    const hasLoginSwitch = source.includes(CLIENT_LOGIN_SWITCH_MARKER)
    return {
      name: '客户端产物',
      status: hasApi && !hasLegacy && hasAccountUi && hasAutoRenew && hasLoginSwitch ? 'ok' : 'warn',
      detail: `${clientPath} · ${(stat.size / 1024).toFixed(1)} KB · 修改于 ${stat.mtime.toISOString()}`
        + ` · 新 API 前缀=${hasApi ? '有' : '无'} · 旧品牌残留=${hasLegacy ? '有' : '无'}`
        + ` · 使用期限=${hasAccountUi ? '有' : '无'} · 自动续期开关=${hasAutoRenew ? '有' : '无'}`
        + ` · 换号重登=${hasLoginSwitch ? '有' : '无'}`,
    }
  } catch (error) {
    return { name: '客户端产物', status: 'fail', detail: String(error?.message ?? error) }
  }
}

/**
 * Read the bundle bytes the host is currently serving to browsers for this plugin.
 *
 * `dsh-client-modules` composes one bundle per entry and keeps its bytes; HMR replaces them
 * only after the file's mtime/ctime/size change. Asking the registry for the same response a
 * browser request would receive is therefore the only way to answer "did my edit actually reach
 * the page?" without browser control.
 */
async function servedBundleCheck(ctx) {
  const registry = typeof ctx.get === 'function' ? ctx.get('clientModules') : undefined
  if (!registry || typeof registry.graph !== 'function') {
    return { name: '浏览器实际加载的客户端', status: 'warn', detail: 'clientModules 服务不可用，无法比对' }
  }
  const graph = registry.graph()
  const entry = (graph?.entries ?? []).find(row => row.id === 'dsh-codearts-hub')
  if (!entry) return { name: '浏览器实际加载的客户端', status: 'warn', detail: '客户端图里没有 dsh-codearts-hub 条目' }
  if (typeof registry.bundleResource !== 'function') {
    return { name: '浏览器实际加载的客户端', status: 'warn', detail: `条目 ${entry.url}（rev ${entry.rev}），但无法读取其字节` }
  }
  const resource = await registry.bundleResource('GET', entry.url)
  if (resource?.status !== 200 || !resource.body) {
    return { name: '浏览器实际加载的客户端', status: 'warn', detail: `读取 ${entry.url} 返回 ${resource?.status ?? '?'}` }
  }
  const text = Buffer.isBuffer(resource.body) ? resource.body.toString('utf8') : String(resource.body)
  const hasApi = text.includes(API_PREFIX)
  const hasLegacy = text.includes('/api/wbhub') || text.includes('WB 中枢')
  const hasLifecycle = text.includes('lifecycle')
  const hasLoginSwitch = text.includes(CLIENT_LOGIN_SWITCH_MARKER)
  const styleShips = (text.match(/COMPOSER_CSS/g) ?? []).length
  const selfStyled = styleShips >= 3
  const fresh = hasApi && !hasLegacy && hasLifecycle && selfStyled && hasLoginSwitch
  return {
    name: '浏览器实际加载的客户端',
    status: fresh ? 'ok' : 'warn',
    detail: `rev ${entry.rev} · ${(text.length / 1024).toFixed(1)} KB`
      + ` · 新 API 前缀=${hasApi ? '有' : '无（旧字节）'}`
      + ` · 旧品牌残留=${hasLegacy ? '有' : '无'}`
      + ` · 使用期限=${hasLifecycle ? '有' : '无（旧字节）'}`
      + ` · 换号重登=${hasLoginSwitch ? '有' : '无（旧字节）'}`
      + ` · 格子自带样式=${selfStyled ? `是(${styleShips})` : `否(${styleShips})`}`
      + (fresh ? '' : ' · 宿主仍在发旧 bundle：刷新页面，或禁用再启用本插件'),
  }
}

async function selfCheck({ log }) {
  try {
    const file = runtimePath()
    const current = readJson(file, null) ?? {}
    writeJsonAtomic(file, {
      ...current,
      plugin: 'dsh-codearts-hub',
      provider: PROVIDER_ID,
      activatedAt: new Date().toISOString(),
      node: process.versions.node,
      home: dshHome(),
    })
  } catch (error) {
    log(`self-check write failed: ${error?.message}`)
  }
}

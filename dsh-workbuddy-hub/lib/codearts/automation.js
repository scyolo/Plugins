// Automation registry for the built-in CodeArts provider.
//
// Every job here is real: it calls the same pool, keeper and update checker the rest of the
// plugin uses, records one short result, and never runs twice at once. The registry does not
// own a second scheduler — the plugin's existing timers stay the engines; this module gives
// them names, switches, last-run facts, a real next-run time and a manual trigger.
//
// `nextRunAt` is computed from each engine's own clock rather than restated as prose, so
// "下次执行" is a fact the page can show and not an adjective it has to trust.
import { accountLifecycle, loadUsage, saveUsage, DEFAULT_USAGE_RETENTION_DAYS } from './store.js'
import { KEEPER_TICK_MS } from './keeper.js'
import { localDay } from './util.js'

export const HEALTH_INTERVAL_MS = 6 * 60 * 60 * 1000
export const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000
const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000
/**
 * First-run delays for the two housekeeping jobs. They are exported so the plugin's timers and
 * the `nextRunAt` shown on the page can never disagree about when the first sweep happens.
 */
export const HEALTH_KICKOFF_MS = 60 * 1000
export const CLEANUP_KICKOFF_MS = 120 * 1000

/** Jobs the hub page can show, run and (where it makes sense) switch off. */
const JOB_DEFS = [
  {
    id: 'renew',
    label: '凭证续期保活',
    description: '常驻进程在凭证到期前续期；已经过期的账号也会继续尝试，失败按退避重试，账号不会被删除。单实例由锁保证，撞上并发续期时采纳对方写入的新凭据而不是判定账号失效。',
    schedule: '每 20 分钟',
    toggle: true,
  },
  {
    id: 'daily-claim',
    label: '每日签到',
    description: '逐个账号领取每日福利积分；启动 30 秒后执行一次，按本地日期去重。',
    schedule: '每天 1 次',
    toggle: true,
  },
  {
    id: 'catalog',
    label: '模型目录刷新',
    description: '向所有可用账号发现真实模型与思考档位，失败保留上一份目录。',
    schedule: '按目录刷新间隔',
    toggle: false,
  },
  {
    id: 'account-health',
    label: '账号巡检',
    description: '按使用期限给账号分组：需要重新登录、可自动续期、权益到期、即将过期。',
    schedule: '每 6 小时',
    toggle: false,
  },
  {
    id: 'usage-cleanup',
    label: '用量账本清理',
    description: '把超过保留期的用量分桶从账本里移除，只保留最近数据。',
    schedule: '每天 1 次',
    toggle: false,
  },
  {
    id: 'update-check',
    label: '更新检查',
    description: '按配置的发布源检查新版本；后台检查默认关闭，手动检查不受节流限制。',
    schedule: '每 24 小时（可关闭）',
    toggle: true,
  },
]

function iso(value) {
  const at = Date.parse(String(value ?? ''))
  return Number.isFinite(at) ? new Date(at).toISOString() : null
}

function plusMs(value, ms) {
  const at = Date.parse(String(value ?? ''))
  return Number.isFinite(at) ? new Date(at + ms).toISOString() : null
}

/**
 * A recurring job whose computed next run is already in the past is *due now*, not "scheduled
 * yesterday". Migration from v1 carries old run timestamps, and a DSH that sat closed across a
 * window would otherwise show a date in the past as if it were a plan.
 */
function notInPast(iso, now) {
  if (!iso) return null
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  return at > now ? iso : new Date(now).toISOString()
}

/** Next local midnight, as an ISO instant. */
function nextLocalMidnight(now = new Date()) {
  const next = new Date(now.getTime())
  next.setHours(24, 0, 0, 0)
  return next.toISOString()
}

export class Automation {
  constructor({
    pool, updates, keeper, saveRuntime, runtimeState, log,
    discoveryIntervalMs, autoClaimDefault, retentionDays,
  }) {
    this.pool = pool
    this.updates = updates
    this.keeper = keeper
    this.saveRuntime = saveRuntime
    this.runtimeState = runtimeState
    this.log = typeof log === 'function' ? log : () => {}
    this.discoveryIntervalMs = Number(discoveryIntervalMs) > 0 ? Number(discoveryIntervalMs) : 60 * 60 * 1000
    this.autoClaimDefault = autoClaimDefault === true
    this.retentionDays = Number(retentionDays) > 0 ? Number(retentionDays) : DEFAULT_USAGE_RETENTION_DAYS
    this.running = new Set()
    this.runs = this.readRuns()
  }

  readRuns() {
    const raw = this.runtimeState().automation
    return raw && typeof raw === 'object' && raw.runs && typeof raw.runs === 'object' ? raw.runs : {}
  }

  record(id, { ok, message, error, durationMs }) {
    const previous = this.runs[id] ?? null
    const failures = ok === false ? (Number(previous?.failures) || 0) + 1 : 0
    this.runs = {
      ...this.readRuns(),
      [id]: {
        at: new Date().toISOString(),
        ok: ok !== false,
        message: String(message ?? '').slice(0, 300),
        error: String(error ?? '').slice(0, 200),
        durationMs: Number.isFinite(Number(durationMs)) ? Math.max(0, Math.round(Number(durationMs))) : null,
        failures,
      },
    }
    this.saveRuntime({ automation: { ...(this.runtimeState().automation ?? {}), runs: this.runs } })
  }

  /** A runtime override wins over the profile config for the three switchable jobs. */
  enabled(id) {
    if (id === 'daily-claim') {
      const runtime = this.runtimeState()
      if (typeof runtime.autoClaim === 'boolean') return runtime.autoClaim
      return this.autoClaimDefault
    }
    if (id === 'renew') return this.keeper.view().enabled === true
    if (id === 'update-check') return this.updates.status().background === true
    return true
  }

  /** When each job is next expected to run, from that engine's own clock. */
  nextRun(id, { keeper, update, catalogUpdatedAt, now = Date.now() }) {
    if (this.running.has(id)) return null
    if (!this.enabled(id)) return null
    if (id === 'renew') {
      if (!keeper.alive) return null
      return plusMs(keeper.lastPass?.at, KEEPER_TICK_MS) ?? new Date(now + KEEPER_TICK_MS).toISOString()
    }
    if (id === 'daily-claim') {
      const today = localDay()
      const claimedToday = this.runtimeState().lastAutoClaimDay === today
      // Already claimed today -> tomorrow's midnight; otherwise it is due on the next hourly tick.
      return claimedToday ? nextLocalMidnight(new Date(now)) : new Date(now).toISOString()
    }
    if (id === 'catalog') return notInPast(plusMs(catalogUpdatedAt, this.discoveryIntervalMs), now)
    if (id === 'account-health') {
      return notInPast(plusMs(this.runs['account-health']?.at, HEALTH_INTERVAL_MS), now) ?? new Date(now + HEALTH_KICKOFF_MS).toISOString()
    }
    if (id === 'usage-cleanup') {
      return notInPast(plusMs(this.runs['usage-cleanup']?.at, CLEANUP_INTERVAL_MS), now) ?? new Date(now + CLEANUP_KICKOFF_MS).toISOString()
    }
    if (id === 'update-check') return notInPast(update.lastAttempt ? plusMs(update.lastAttempt, UPDATE_INTERVAL_MS) : null, now)
    return null
  }

  status() {
    const runtime = this.runtimeState()
    const update = this.updates.status()
    const keeper = this.keeper.view()
    const catalogUpdatedAt = this.pool.catalogUpdatedAt
    const now = Date.now()
    const jobs = JOB_DEFS.map(def => {
      const run = this.runs[def.id] ?? null
      const enabled = this.enabled(def.id)
      let lastRunAt = run?.at ?? null
      let lastMessage = run?.message ?? ''
      let lastError = run?.error ?? ''
      let lastDurationMs = run?.durationMs ?? null
      let consecutiveFailures = Number(run?.failures) || 0

      if (def.id === 'daily-claim') {
        const autoAt = iso(runtime.lastAutoClaimAt)
        if (autoAt) {
          lastRunAt = autoAt
          lastMessage = `最近一次自动签到：${autoAt}`
          lastError = ''
        } else if (!run) {
          lastMessage = '尚未自动执行'
        }
      } else if (def.id === 'catalog') {
        const at = iso(catalogUpdatedAt)
        lastRunAt = at ?? lastRunAt
        lastMessage = at ? `目录更新于 ${at}` : '尚未成功发现目录'
      } else if (def.id === 'renew') {
        lastRunAt = iso(keeper.lastPass?.at) ?? lastRunAt
        const pass = keeper.lastPass
        lastMessage = keeper.alive
          ? `保活进程运行中（pid ${keeper.pid ?? '?'}）${pass ? ` · 本轮续期 ${pass.renewed ?? 0} 个，跳过 ${pass.skipped ?? 0} 个` : ''}`
          : (keeper.enabled ? `未运行：${keeper.reason ?? '未知'}` : '已关闭')
        lastError = keeper.enabled && !keeper.alive ? String(keeper.reason ?? '') : ''
        // The keeper reports per-account outcomes, not job-level pass/fail: surface the count.
        if (pass && Array.isArray(pass.needsLogin) && pass.needsLogin.length > 0) {
          consecutiveFailures = pass.needsLogin.length
        }
      } else if (def.id === 'update-check') {
        lastRunAt = iso(update.lastAttempt) ?? run?.at ?? null
        lastMessage = update.lastAttempt
          ? (update.lastError ? `上次失败：${update.lastError}` : `上次检查 ${iso(update.lastAttempt)}`)
          : (run?.message ?? '尚未检查')
        lastError = update.lastError ?? ''
      }

      return {
        id: def.id,
        label: def.label,
        description: def.description,
        schedule: def.id === 'catalog'
          ? `每 ${Math.round(this.discoveryIntervalMs / 3_600_000 * 10) / 10} 小时`
          : def.schedule,
        toggle: def.toggle,
        enabled,
        running: this.running.has(def.id),
        lastRunAt,
        lastMessage,
        lastError,
        // Named `last*` to match its sibling fields (lastRunAt / lastMessage / lastError): the
        // page reads `lastDurationMs`, and a plain `durationMs` here silently rendered nothing.
        lastDurationMs,
        consecutiveFailures,
        nextRunAt: this.nextRun(def.id, { keeper, update, catalogUpdatedAt, now }),
      }
    })
    return {
      jobs,
      running: [...this.running],
      updatedAt: new Date().toISOString(),
      discoveryIntervalHours: Math.round(this.discoveryIntervalMs / 3_600_000 * 10) / 10,
      retentionDays: this.retentionDays,
    }
  }

  /** Group every account by the lifecycle state the account page shows. */
  healthReport() {
    const accounts = this.pool.accounts()
    const buckets = new Map()
    for (const account of accounts) {
      const lifecycle = accountLifecycle(account)
      const list = buckets.get(lifecycle.state) ?? []
      list.push(account.label || account.userName || account.key.slice(0, 8))
      buckets.set(lifecycle.state, list)
    }
    const needsLogin = buckets.get('needs-login') ?? []
    const renewable = buckets.get('expired-renewable') ?? []
    const expiring = accounts
      .filter(account => {
        const lifecycle = accountLifecycle(account)
        return lifecycle.term.daysLeft !== null && lifecycle.term.daysLeft >= 0 && lifecycle.term.daysLeft <= 7
      })
      .map(account => account.label || account.userName || account.key.slice(0, 8))
    const parts = []
    if (accounts.length === 0) parts.push('还没有账号')
    if (needsLogin.length > 0) parts.push(`${needsLogin.length} 个需要重新登录：${needsLogin.join('、')}`)
    if (renewable.length > 0) parts.push(`${renewable.length} 个凭证已过期但可自动续期：${renewable.join('、')}`)
    if (expiring.length > 0) parts.push(`${expiring.length} 个权益 7 天内到期：${expiring.join('、')}`)
    if (parts.length === 0 && accounts.length > 0) parts.push(`${accounts.length} 个账号都在有效期内`)
    return {
      message: parts.join('；'),
      ok: needsLogin.length === 0,
      buckets: Object.fromEntries([...buckets].map(([state, labels]) => [state, labels])),
    }
  }

  async run(id) {
    const def = JOB_DEFS.find(item => item.id === id)
    if (!def) throw new Error(`unknown automation job: ${id}`)
    if (this.running.has(id)) return { ok: false, skipped: 'already running', automation: this.status() }
    this.running.add(id)
    const startedAt = Date.now()
    try {
      let message = ''
      let ok = true
      if (id === 'daily-claim') {
        const results = await this.pool.claimAll()
        const claimed = results.filter(item => item.state === 'claimed')
        const amount = claimed.reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
        message = results.length === 0 ? '没有参与签到的账号' : `签到 ${results.length} 个账号，领取 ${amount} 积分`
        this.saveRuntime({ lastClaimAt: new Date().toISOString(), lastClaimResults: results, lastClaimAmount: amount })
      } else if (id === 'catalog') {
        const models = await this.pool.refreshCatalog({ force: true, minIntervalMs: 0 })
        ok = !this.pool.catalogRetryAt
        message = ok ? `发现 ${models.length} 个模型` : `无法获取新目录，保留现有的 ${models.length} 个模型。`
      } else if (id === 'usage-cleanup') {
        const before = loadUsage()
        const total = Object.keys(before.days).length
        const dropped = saveUsage(before, { retentionDays: this.retentionDays })
        message = `保留 ${total - dropped} 天（原有 ${total} 天，保留期 ${this.retentionDays} 天）`
      } else if (id === 'account-health') {
        const report = this.healthReport()
        message = report.message
        ok = report.ok
      } else if (id === 'renew') {
        const outcome = await this.pool.renewAll()
        if (outcome.skipped === 'keeper-owns-renewal') {
          const keeper = this.keeper.view()
          const pass = keeper.lastPass
          message = `保活进程正在负责续期（pid ${keeper.pid ?? '?'}）${
            pass ? ` · 本轮续期 ${pass.renewed ?? 0} 个，跳过 ${pass.skipped ?? 0} 个，需要重新登录 ${(pass.needsLogin ?? []).length} 个` : ''
          }`
        } else {
          message = `续期 ${outcome.renewed} 个账号，跳过 ${outcome.skipped} 个`
            + (outcome.needsLogin.length > 0 ? `，需要重新登录：${outcome.needsLogin.join('、')}` : '')
            + (outcome.retrying.length > 0 ? `，将重试 ${outcome.retrying.length} 个` : '')
          ok = outcome.needsLogin.length === 0
        }
      } else if (id === 'update-check') {
        const status = await this.updates.check({ manual: true })
        message = status.lastError
          ? `检查失败：${status.lastError}`
          : (status.updateAvailable ? `发现新版本 ${status.latestVersion}` : (status.source.configured ? '已是最新版本' : '尚未配置更新源'))
      }
      this.record(id, { ok, message, durationMs: Date.now() - startedAt })
      return { ok, message, automation: this.status() }
    } catch (error) {
      const message = String(error?.message ?? error)
      this.record(id, { ok: false, message: '', error: message, durationMs: Date.now() - startedAt })
      this.log(`automation ${id} failed: ${message}`)
      return { ok: false, error: message, automation: this.status() }
    } finally {
      this.running.delete(id)
    }
  }

  setEnabled(id, enabled) {
    if (id === 'daily-claim') {
      this.saveRuntime({ autoClaim: enabled === true })
      return this.status()
    }
    if (id === 'renew') {
      const view = this.keeper.view()
      if (enabled && !view.alive) {
        const started = this.keeper.start()
        if (!started.ok) throw new Error(started.reason ?? started.error ?? '保活启动失败')
      } else if (!enabled && view.alive) {
        this.keeper.stop()
      } else if (enabled !== view.enabled) {
        // The preference and process state can differ while waiting for an eligible account.
        this.saveRuntime({ keepAlive: enabled })
      }
      return this.status()
    }
    if (id === 'update-check') {
      this.updates.setPreferences({ background: enabled === true })
      return this.status()
    }
    throw new Error(`automation job ${id} has no switch`)
  }
}

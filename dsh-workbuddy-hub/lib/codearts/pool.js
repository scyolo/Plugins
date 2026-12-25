// The account pool: rotation across stored accounts, per-account session-slot accounting,
// serialized token renewal, and the discovered model catalog shared by every account.
//
// CodeArts gives each account three concurrent session slots. A slot is occupied only while a
// request is streaming, so this pool counts the requests it has in flight and releases each one
// when its stream ends; a request the user stopped early keeps the account cooling for
// SLOT_WINDOW_MS because upstream holds that slot for about a minute after the client goes away.
// "并发会话数已达上限" from an account is remembered the same way, and the pool prefers an account
// with a free slot instead of waiting on the one that just refused.
import { chatStream, discoverModels, fetchCredits, fetchThinkingVariants, claimDailyWelfare, CodeArtsError, SEED_MODELS, MEASURED_MAX_TOKENS } from './upstream.js'
import { applyTermCache, isCredentialRollback, isExpired, isExpiring, normalizeAccount, preserveAccountMeta, recordUsage } from './store.js'
import { needsRenewal, renewOne, renewPass, skipReason } from './renew.js'

export const SLOT_LIMIT = 3
/** Upstream keeps a slot ~1 minute; stay slightly conservative. */
export const SLOT_WINDOW_MS = 65_000
/** Credits and the daily check-in state change slowly; one call per two minutes is plenty. */
const CREDITS_TTL_MS = 120_000
/**
 * How long a request waits for the keeper to renew a credential before giving up on it.
 *
 * The keeper wakes on a request in about a second and renews one account in a few, so this is a
 * generous ceiling rather than an expected wait. Waiting at all is a change of policy: the plugin
 * used to fail the turn immediately with 「凭证正在由保活进程续期」, which is a true sentence and
 * a useless answer — the caller only wanted a credential that the keeper was about to produce.
 */
export const KEEPER_WAIT_MS = 8_000
/**
 * One keeper wait per account per window.
 *
 * Without this a keeper that is alive but not progressing (wedged endpoint, dead upstream) turns
 * every chat step into a ten second stall; one wait per minute is enough to notice it recovered.
 */
export const KEEPER_WAIT_COOLDOWN_MS = 30_000
/**
 * How soon to retry a catalog discovery that could not run (no usable account yet, upstream error).
 *
 * Starting DSH with every credential expired is the normal case, not an edge case: the keeper
 * renews them within a minute, and until then discovery has nothing to discover with. Waiting for
 * the hourly timer would leave the model selector without thinking strengths for an hour.
 */
export const CATALOG_RETRY_MS = 90_000

function nowIso() {
  return new Date().toISOString()
}

function labelOf(account) {
  return account.label || account.userName || String(account.key ?? '').slice(0, 8)
}

export class AccountPool {
  constructor({
    getAccounts, saveAccounts, getUsage, saveUsage, onCatalogChanged, log, keeperAlive, reloadAccounts, onFailure,
    renewViaKeeper, loadCachedCatalog, persistCatalog,
  }) {
    this.getAccounts = getAccounts
    this.saveAccounts = saveAccounts
    this.getUsage = getUsage
    this.saveUsage = saveUsage
    this.onCatalogChanged = onCatalogChanged
    this.log = log ?? (() => {})
    /** Persists the newest stream failure so the diagnostics page can name the real cause. */
    this.onFailure = onFailure
    /** True while the detached keeper owns renewals. */
    this.keeperAlive = keeperAlive
    /** Re-read the account store so keeper-written rotations are visible here. */
    this.reloadAccounts = reloadAccounts
    /**
     * Ask the keeper for an immediate renewal pass and adopt what it writes, or null when there is
     * no keeper to ask. Injected because the handoff protocol lives in keeper.js, not here.
     */
    this.renewViaKeeper = renewViaKeeper
    /** Load the catalog a previous run persisted, so a cold start keeps its thinking strengths. */
    this.loadCachedCatalog = loadCachedCatalog
    /** Persist the catalog after every successful build. */
    this.persistCatalog = persistCatalog
    this.slotHolds = new Map()
    this.cooling = new Map()
    this.refreshing = new Map()
    this.catalog = null
    this.catalogUpdatedAt = null
    this.discoveryErrors = []
    this.usedFallback = true
    /** Where the current catalog came from: live discovery, a persisted cache, or the seed list. */
    this.catalogSource = 'seed'
    /** When the next discovery attempt is due, for a catalog that is not from live discovery. */
    this.catalogRetryAt = 0
    this.reasoningVariants = new Map()
    this.creditCache = new Map()
    /** Last keeper handoff per account, so a stuck keeper cannot stall every request. */
    this.keeperWaitAt = new Map()
    /** Newest first, small enough to show in the card and cheap to persist. */
    this.failures = []
  }

  /**
   * Keep the newest few request failures.
   *
   * This exists because the failure a user sees is rebuilt by the harness, so without a copy of
   * the upstream reason here a turn that dies mid-run leaves nothing to investigate.
   */
  noteFailure(entry) {
    const record = {
      at: nowIso(),
      model: String(entry?.model ?? ''),
      code: String(entry?.code ?? 'UNKNOWN'),
      status: Number.isInteger(entry?.status) ? entry.status : null,
      message: String(entry?.message ?? '').slice(0, 400),
    }
    this.failures = [record, ...this.failures].slice(0, 8)
    this.log(`request failed [${record.code}]${record.status ? ' ' + record.status : ''}: ${record.message}`)
    try {
      this.onFailure?.(record, this.failures)
    } catch (error) {
      this.log(`failure record not persisted: ${error?.message}`)
    }
    return record
  }

  accounts() {
    const state = this.getAccounts()
    return state.order.map(key => state.accounts[key]).filter(Boolean)
  }

  find(key) {
    return this.accounts().find(account => account.key === key) ?? null
  }

  /** Persist one account record, re-reading first so a keeper write is not clobbered. */
  storeAccount(record) {
    // Re-read from disk, not from the cached snapshot: while the keeper owns renewals it may have
    // rotated this very account between our last read and this write, and saving the older state
    // would undo a good rotation with a spent refresh token.
    this.reloadAccounts?.()
    const state = this.getAccounts()
    const current = state.accounts[record.key]
    if (!current) return record
    // A rotation this process lost holds older credentials than what is already on disk; saving it
    // back would undo the winner's good write. The newer record stays.
    if (isCredentialRollback(current, record)) {
      this.log(`kept newer credentials for ${labelOf(record)} (refusing to roll a rotation back)`)
      return current
    }
    // A credit lookup or renewal may have started before an operator edited this account.
    state.accounts[record.key] = preserveAccountMeta(current, record)
    this.saveAccounts(state)
    return record
  }

  /**
   * Credits / token balance / today's check-in state for one account, cached briefly.
   *
   * The upstream statistics payload also carries the plan name, its status and the benefit
   * window, so a successful read refreshes the account's term cache. That cache is what lets the
   * card say "权益至 …" while offline instead of showing nothing when upstream is unreachable.
   */
  async credits(account, { force = false } = {}) {
    const cached = this.creditCache.get(account.key)
    if (!force && cached && Date.now() - cached.at < CREDITS_TTL_MS) return cached.value
    const live = this.find(account.key) ?? account
    let value
    try {
      value = { ...(await fetchCredits(live)), fetchedAt: new Date().toISOString() }
      this.rememberTerm(live, value.credits)
    } catch (error) {
      value = { error: String(error?.message ?? error), fetchedAt: new Date().toISOString() }
    }
    this.creditCache.set(account.key, { at: Date.now(), value })
    return value
  }

  /**
   * Fold the upstream term into the stored record, writing only when it actually changed.
   *
   * Re-reads disk first whenever the keeper owns renewals: the in-memory copy can be a rotation
   * older than what the keeper already wrote, and saving it back would undo that rotation. This
   * runs on a two-minute credit refresh, i.e. often enough to matter.
   */
  rememberTerm(account, credits) {
    if (!credits || typeof credits !== 'object') return
    try {
      let live = account
      if (this.keeperAlive?.()) {
        this.reloadAccounts?.()
        live = this.find(account.key) ?? account
      }
      const snapshot = value => [value.planName, value.planStatus, value.termEndAt, value.creditsRemain, value.creditsTotal].join('|')
      const before = snapshot(live)
      const updated = applyTermCache({ ...live }, credits)
      if (before === snapshot(updated)) return
      this.storeAccount(normalizeAccount(preserveAccountMeta(live, updated)))
    } catch (error) {
      this.log(`term cache not persisted: ${error?.message}`)
    }
  }

  /** Credits for every stored account, computed concurrently and never throwing. */
  async creditsSummary({ force = false } = {}) {
    const accounts = this.accounts()
    const values = await Promise.all(accounts.map(account => this.credits(account, { force })))
    return accounts.map((account, index) => ({
      key: account.key,
      label: labelOf(account),
      enabled: account.enabled !== false,
      tasksEnabled: account.tasksEnabled !== false,
      group: account.group || '',
      expiration: account.expiration,
      planName: account.planName || '',
      termEndAt: account.termEndAt ?? null,
      ...values[index],
    }))
  }

  /** Claim the daily check-in credits for every participating account (or just the given keys). */
  async claimAll({ keys } = {}) {
    const wanted = Array.isArray(keys) && keys.length > 0 ? new Set(keys) : null
    // Task participation is its own switch: an account disabled for traffic can still check in.
    const accounts = this.accounts().filter(account => account.tasksEnabled !== false)
      .filter(account => !wanted || wanted.has(account.key))
    const results = []
    for (const account of accounts) {
      let live = account
      try {
        live = await this.ensureFresh(account)
      } catch (error) {
        results.push({ key: account.key, label: labelOf(account), state: 'failed', amount: 0, message: String(error?.message ?? error) })
        continue
      }
      const outcome = await claimDailyWelfare(live)
      if (outcome.state === 'claimed') this.creditCache.delete(account.key)
      results.push({ key: account.key, label: labelOf(account), ...outcome })
    }
    return results
  }

  /**
   * Record one request occupying a slot on this account.
   *
   * The hold is *live*: it counts only while its request is in flight, and the caller releases
   * it the moment the stream ends. Holding a finished request for the full window made 3+ quick
   * steps inside one minute look like a full account and pushed a perfectly healthy run into
   * "every slot is busy", then into a failed turn.
   */
  markStart(account) {
    const hold = { key: account.key, at: Date.now(), live: true }
    const holds = this.slotHolds.get(account.key) ?? []
    holds.push(hold)
    this.slotHolds.set(account.key, holds)
    return hold
  }

  /**
   * Free one hold. `cooling` keeps the account out of rotation for a full window, which is what
   * an early abort needs: upstream keeps the session slot about a minute after the client stops.
   */
  release(hold, { cooling = false } = {}) {
    if (!hold || hold.live === false) return
    hold.live = false
    hold.releasedAt = Date.now()
    if (cooling) this.cooling.set(hold.key, Date.now() + SLOT_WINDOW_MS)
    const now = Date.now()
    const holds = (this.slotHolds.get(hold.key) ?? []).filter(entry => entry.live || now - entry.at < 5000)
    this.slotHolds.set(hold.key, holds)
  }

  slotState(account, at = Date.now()) {
    // Live holds are in-flight requests. A request that never released (a bug, or a process that
    // died mid-stream) is dropped after a generous timeout so the account cannot wedge forever.
    const holds = (this.slotHolds.get(account.key) ?? []).filter(entry => entry.live && at - entry.at < 15 * 60_000)
    this.slotHolds.set(account.key, holds)
    const coolUntil = this.cooling.get(account.key) ?? 0
    const cooling = coolUntil > at
    const held = holds.length
    return {
      held,
      limit: SLOT_LIMIT,
      free: coolUntil > at ? 0 : Math.max(0, SLOT_LIMIT - held),
      coolingUntil: cooling ? new Date(coolUntil).toISOString() : null,
    }
  }

  /** Snapshot for the settings card: which accounts have room right now. */
  slots() {
    const at = Date.now()
    return this.accounts().map(account => ({ key: account.key, enabled: account.enabled !== false, ...this.slotState(account, at) }))
  }

  noteSlotBusy(account) {
    this.cooling.set(account.key, Date.now() + SLOT_WINDOW_MS)
  }

  noteSuccess(account) {
    this.cooling.delete(account.key)
  }

  /**
   * Choose the best account for one request.
   *
   * Only accounts the operator left enabled are candidates, and an account that bans the
   * requested model is skipped for that model only. Among the rest, the score is
   * `free slots × weight`, so a weight of 2 doubles an account's share when both are idle
   * while a nearly full account still yields to an empty one. Ties keep store order.
   */
  pick(exclude = new Set(), model = '') {
    const wanted = String(model ?? '').toLowerCase()
    const usable = this.accounts().filter(account => {
      if (exclude.has(account.key)) return false
      if (account.enabled === false) return false
      if (wanted && Array.isArray(account.disabledModels) && account.disabledModels.includes(wanted)) return false
      return true
    })
    let best = null
    let bestScore = 0
    for (const account of usable) {
      const state = this.slotState(account)
      if (state.free <= 0) continue
      const weight = Math.max(1, Math.min(100, Number(account.weight) || 1))
      const score = state.free * weight
      if (!best || score > bestScore) {
        best = account
        bestScore = score
      }
    }
    return best
  }

  /** Mark one account's credit cache stale so the next read goes upstream. */
  invalidateCredits(key) {
    if (key) this.creditCache.delete(key)
    else this.creditCache.clear()
  }

  /**
   * Make one account ready to be used right now.
   *
   * Nothing to do when its access credential is comfortably valid. Otherwise renew it — including
   * when it has already expired, as long as the refresh chain lives.
   *
   * While the keeper owns renewals the plugin must not spend a refresh token on its own, but
   * refusing is not an answer either: the caller is waiting on a chat turn and the keeper renews
   * in about a second once asked. So ask it, wait for the rotation, adopt it — and only when that
   * produced nothing renew in-process (the race rules in renew.js make a concurrent redemption
   * safe: the loser re-reads the store and adopts the winner's write).
   */
  async ensureFresh(account, { handoff = true, adoptStore = true } = {}) {
    const expiredAlready = isExpired(account)
    if (!needsRenewal(account, { respectAutoRenew: false })) {
      if (expiredAlready) throw credentialError(account, this.keeperAlive?.() === true)
      return account
    }
    // A renewal is needed, so first make sure this is not a record another writer already replaced.
    // The in-memory copy can lag the store by a whole pass: the keeper rotates in the background, a
    // chat step then holds the pre-rotation record (spent refresh token, expired access token),
    // and renewing with it costs a round trip that only the race rules rescue — plus a full keeper
    // wait, because the keeper sees nothing to do for an account it has just renewed.
    // Only done when a renewal is already due, so a healthy credential never touches the disk.
    if (adoptStore) {
      this.reloadAccounts?.()
      const current = this.find(account.key)
      if (current && current.securityToken && current.securityToken !== account.securityToken) {
        if (!isExpired(current) && !needsRenewal(current, { respectAutoRenew: false })) return current
        account = current
      }
    }
    if (handoff && this.keeperAlive?.()) {
      const handed = await this.renewViaKeeperOnce(account)
      if (handed?.record) return handed.record
      if (handed?.failure) throw handed.failure
      // Nothing came back: fall through and renew in this process rather than failing the turn.
      const reason = skipReason(this.find(account.key) ?? account) ?? '凭证需要更新'
      this.log(`keeper did not renew ${labelOf(account)} in time (${reason}); renewing in this process`)
    }
    if (!account.refreshToken) throw credentialError(account, false)

    const pending = this.refreshing.get(account.key)
    if (pending) return pending
    const task = (async () => {
      this.log(`renewing credentials for ${labelOf(account)}`)
      // `reload` is what lets a lost race be a non-event: if this renewal finds the refresh token
      // already spent, it re-reads the store and adopts whatever the keeper (or the other DSH
      // window) has just written instead of reporting a dead account.
      const outcome = await renewOne(account, { by: 'plugin', log: this.log, reload: () => this.reloadAccounts?.() ?? this.getAccounts() })
      if (!outcome.ok) {
        // Persist the failure either way: `needsLoginAt` or the backoff plan is the record the
        // account page and the keeper both read.
        this.storeAccount(outcome.account)
        throw new CodeArtsError(
          outcome.auth
            ? `账号 ${labelOf(account)} 的续期链已被上游拒绝：请在「账号」页点「重新登录」`
            : `账号 ${labelOf(account)} 续期失败（${outcome.error}），将按退避时间自动重试`,
          { code: outcome.auth ? 'CODEARTS_AUTH' : 'CODEARTS_RENEW_FAILED', auth: outcome.auth === true, missingCredential: outcome.auth === true },
        )
      }
      return this.storeAccount(outcome.account)
    })()
    this.refreshing.set(account.key, task)
    try {
      return await task
    } finally {
      this.refreshing.delete(account.key)
    }
  }

  /**
   * Force one renewal now (the card's 「续期」 action).
   *
   * This used to answer 「保活进程正在负责续期」 on every single click, because the keeper owns
   * renewals whenever 保活 is on — which is always. That sentence explained the architecture
   * instead of doing the work. Now the keeper is *asked* to renew (it is the one writer that may
   * spend the single-use refresh token), and the plugin renews by itself only when there is no
   * keeper to ask or it did not answer — a case where losing the race is harmless, because the
   * loser re-reads the store and adopts the winner's rotation.
   */
  async renewNow(account) {
    if (!account) throw new CodeArtsError('account not found', { code: 'CODEARTS_NO_ACCOUNT' })
    this.reloadAccounts?.()
    const live = this.find(account.key) ?? account
    if (!live.refreshToken) {
      throw new CodeArtsError('这个账号没有刷新令牌，请重新登录', { code: 'CODEARTS_NO_REFRESH_TOKEN', missingCredential: true })
    }
    this.invalidateCredits(live.key)
    // The keeper renews what is *due*; asking it about a credential that is still good would just
    // time out. An explicit click on a good credential still gets a fresh one, but in this process.
    const due = needsRenewal(live, { respectAutoRenew: false }) || isExpired(live)
    if (this.keeperAlive?.() && due) {
      const handed = await this.renewViaKeeperOnce(live, { force: true })
      if (handed?.record) return handed.record
      if (handed?.failure) throw handed.failure
      this.log(`keeper did not renew ${labelOf(live)} on request; renewing in this process`)
    } else if (!due) {
      this.log(`credential for ${labelOf(live)} is still healthy; renewing it here because the button asked`)
    }
    return this.ensureFresh({ ...live, expiration: '', nextRenewAt: null }, { handoff: false, adoptStore: false })
  }

  /**
   * Hand one renewal to the keeper and adopt the rotation it writes.
   *
   * Returns null rather than throwing when there is nothing to adopt (no keeper wired, an older
   * keeper build, or no answer within the window): the caller still has the in-process path, and a
   * chat turn should not die because a background process was slow.
   *
   * @returns { record } on success, { failure } when the keeper settled on a verdict, or null.
   */
  async renewViaKeeperOnce(account, { timeoutMs = KEEPER_WAIT_MS, force = false } = {}) {
    if (typeof this.renewViaKeeper !== 'function') return null
    this.reloadAccounts?.()
    const live = this.find(account.key) ?? account
    // A chain upstream has already rejected is not worth waking anyone for.
    if (live.needsLoginAt) return { failure: credentialError(live, true) }
    // The keeper renews exactly what its own skip rules allow: an account with 自动续期 off, one
    // waiting out a backoff, or one without a refresh token is skipped by every pass. Asking anyway
    // would spend the whole wait window to learn nothing, so those go straight to the in-process
    // path (which the caller already falls back to).
    if (skipReason(live)) return null
    if (!force) {
      const waitedAt = Number(this.keeperWaitAt.get(live.key)) || 0
      if (Date.now() - waitedAt < KEEPER_WAIT_COOLDOWN_MS) return null
    }
    this.keeperWaitAt.set(live.key, Date.now())
    let outcome
    try {
      outcome = await this.renewViaKeeper(live, { timeoutMs })
    } catch (error) {
      this.log(`keeper handoff failed for ${labelOf(live)}: ${error?.message}`)
      return null
    }
    if (outcome?.ok === true && outcome.account) {
      this.invalidateCredits(live.key)
      this.log(`keeper renewed ${labelOf(live)} on request`)
      return { record: this.storeAccount(outcome.account) }
    }
    if (outcome?.settled) return { failure: credentialError(outcome.settled, true) }
    return null
  }

  /**
   * One in-process renewal pass. Used by the automation job when the keeper is not running, so
   * "立即执行" does something real instead of only reporting the keeper's schedule.
   */
  async renewAll(options = {}) {
    if (this.keeperAlive?.()) {
      return { skipped: 'keeper-owns-renewal', checked: 0, renewed: 0, adopted: 0, needsLogin: [], retrying: [], results: [] }
    }
    const outcome = await renewPass(this.accounts(), {
      by: 'plugin',
      log: this.log,
      reload: () => this.reloadAccounts?.() ?? this.getAccounts(),
      ...options,
    })
    for (const record of outcome.updated) this.storeAccount(record)
    if (outcome.renewed > 0 || (outcome.adopted ?? 0) > 0) this.invalidateCredits(null)
    return outcome
  }

  /**
   * Discover the account's real models and publish them.
   *
   * A failure keeps the previous catalog; with no previous catalog the seed list is used. Two
   * rules matter more than they look:
   *  1. a discovery that cannot run (every credential expired, no account yet) must never replace
   *     a catalog that already knows the real models — the seed list carries no thinking strengths,
   *     so replacing would silently delete the 推理强度 selector until the next successful pass;
   *  2. when it cannot run, a retry is scheduled soon (CATALOG_RETRY_MS) instead of waiting for the
   *     hourly timer. Starting DSH with expired credentials is the common case, and the keeper
   *     renews them within a minute.
   */
  async refreshCatalog({ force = false, minIntervalMs = 60_000 } = {}) {
    if (this.catalogUpdatedAt && !force) {
      const age = Date.now() - Date.parse(this.catalogUpdatedAt)
      if (Number.isFinite(age) && age < minIntervalMs) return this.catalog ?? SEED_MODELS
    }
    // Pick up any credentials renewed by the detached keeper since the last attempt.
    this.reloadAccounts?.()
    const accounts = this.accounts().filter(account => account.enabled !== false && !isExpiring(account, 0))
    if (accounts.length === 0) {
      this.scheduleCatalogRetry()
      if (!this.catalog) this.useSeedCatalog()
      return this.catalog
    }
    const merged = new Map()
    const errors = []
    for (const account of accounts) {
      try {
        const result = await discoverModels(account)
        for (const model of result.models) {
          const key = model.id.toLowerCase()
          const current = merged.get(key)
          if (!current) {
            merged.set(key, { ...model })
            continue
          }
          if (!current.contextWindow && model.contextWindow) current.contextWindow = model.contextWindow
          if (model.supportsImages === true) current.supportsImages = true
          current.sources = [...new Set([...(current.sources ?? []), ...(model.sources ?? [])])]
          if (model.benefit) current.benefit = true
        }
        errors.push(...result.errors)
      } catch (error) {
        errors.push({ name: `account ${labelOf(account)}`, message: String(error?.message ?? error) })
      }
    }
    this.discoveryErrors = errors
    if (merged.size === 0) {
      this.scheduleCatalogRetry()
      if (!this.catalog) this.useSeedCatalog()
      return this.catalog
    }
    const models = [...merged.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
    // Thinking strengths are an optional enhancement: a failure just means no effort selector.
    // Every account is tried, not just the first: one account's token can be refused for this
    // endpoint while another works, and losing the selector for every model because of one bad
    // account is exactly the regression the user experiences as 「推理强度不见了」.
    const variants = await this.loadThinkingVariants(accounts, models.map(model => model.id))
    if (variants) {
      this.reasoningVariants = variants
      for (const model of models) {
        const variant = variants.get(model.id.toLowerCase())
        if (variant) {
          model.strengths = variant.strengths
          model.defaultStrength = variant.defaultStrength
        }
      }
    }
    this.catalogRetryAt = 0
    this.setCatalog(models, { fallback: false })
    return models
  }

  setCatalog(models, { fallback, at, source }) {
    const normalized = models.map(model => ({
      ...model,
      maxTokens: Math.min(Number(model.maxTokens) || MEASURED_MAX_TOKENS, MEASURED_MAX_TOKENS),
      contextWindow: Number(model.contextWindow) || 131072,
      supportsImages: model.supportsImages === true,
      sources: model.sources ?? ['seed'],
      strengths: Array.isArray(model.strengths) ? model.strengths : [],
    }))
    this.catalog = normalized
    this.usedFallback = fallback
    this.catalogSource = source ?? (fallback ? 'seed' : 'live')
    this.catalogUpdatedAt = at || nowIso()
    // Whatever this catalog knows about thinking strengths is remembered separately, so a later
    // seed-only start can still offer the effort selector for the models it has seen before.
    for (const model of normalized) {
      if (!Array.isArray(model.strengths) || model.strengths.length === 0) continue
      this.reasoningVariants.set(String(model.id).toLowerCase(), {
        strengths: [...model.strengths],
        defaultStrength: model.defaultStrength || model.strengths[0],
      })
    }
    // Restore cached entries in memory. Only a successful discovery can replace the saved catalog.
    if (this.catalogSource === 'live') {
      try {
        this.persistCatalog?.({ at: this.catalogUpdatedAt, source: this.catalogSource, models: normalized, variants: this.variantsDocument() })
      } catch (error) {
        this.log(`catalog persistence failed: ${error?.message}`)
      }
    }
    try { this.onCatalogChanged?.(normalized) } catch (error) { this.log(`catalog listener failed: ${error?.message}`) }
    return normalized
  }

  /**
   * Fetch the thinking-strength table, trying each account until one answers.
   *
   * @returns the variant map, or null when no account could be asked (an empty map is a valid
   * answer: it means upstream offers no effort levels for any of these models).
   */
  async loadThinkingVariants(accounts, modelIds) {
    const failures = []
    for (const account of accounts) {
      try {
        return await fetchThinkingVariants(account, modelIds)
      } catch (error) {
        failures.push(String(error?.message ?? error))
      }
    }
    if (failures.length > 0) {
      this.discoveryErrors.push({ name: 'thinking-variants', message: failures.join(' / ').slice(0, 300) })
    }
    return null
  }

  /** Remember when discovery should be retried after an attempt that could not run. */
  scheduleCatalogRetry(now = Date.now()) {
    this.catalogRetryAt = now + CATALOG_RETRY_MS
    return this.catalogRetryAt
  }

  /** True when the catalog is not from a live discovery and a retry is due. */
  catalogNeedsRetry(now = Date.now()) {
    if (!this.catalog) return true
    if (this.usedFallback !== true) return false
    return now >= (Number(this.catalogRetryAt) || 0)
  }

  /** Publish the built-in seed list: a placeholder that carries no thinking strengths. */
  useSeedCatalog() {
    this.catalogSource = 'seed'
    return this.setCatalog(SEED_MODELS.map(model => ({ ...model, sources: ['seed'] })), { fallback: true })
  }

  /**
   * Adopt the catalog a previous run persisted, before any discovery can run.
   *
   * The point is the thinking strengths: they are learned from upstream, they do not change
   * between runs, and a cold start with expired credentials would otherwise show the seed list
   * (no effort selector at all) until discovery succeeds. A cached catalog still counts as
   * fallback, so the retry loop refreshes it as soon as credentials allow.
   */
  restoreCachedCatalog() {
    if (this.catalog) return this.catalog
    let cached
    try {
      cached = this.loadCachedCatalog?.()
    } catch (error) {
      this.log(`catalog cache read failed: ${error?.message}`)
      cached = null
    }
    const models = Array.isArray(cached?.models)
      ? cached.models.filter(model => model && typeof model.id === 'string' && model.id !== '')
      : []
    if (models.length === 0) return null
    const variants = cached?.variants && typeof cached.variants === 'object' ? cached.variants : {}
    for (const [id, variant] of Object.entries(variants)) {
      const strengths = Array.isArray(variant?.strengths) ? variant.strengths.map(String).filter(Boolean) : []
      if (strengths.length === 0) continue
      this.reasoningVariants.set(String(id).toLowerCase(), {
        strengths,
        defaultStrength: String(variant?.defaultStrength || strengths[0]),
      })
    }
    this.catalogSource = 'cache'
    this.scheduleCatalogRetry()
    return this.setCatalog(models, { fallback: true, at: cached.at, source: 'cache' })
  }

  /**
   * Thinking strengths for one model id, from the live catalog or from what earlier runs learned.
   *
   * The second source is what keeps the 推理强度 selector alive while the catalog is a seed
   * placeholder: the model is known, its effort levels were learned from upstream last time, and
   * hiding them because discovery has not re-run yet would be a regression with no upside.
   */
  strengthsFor(id) {
    const wanted = String(id ?? '').toLowerCase()
    if (!wanted) return null
    const model = this.model(wanted)
    if (model && Array.isArray(model.strengths) && model.strengths.length > 0) {
      return { strengths: [...model.strengths], defaultStrength: model.defaultStrength || model.strengths[0] }
    }
    return this.reasoningVariants.get(wanted) ?? null
  }

  /** The variant table as plain JSON, for the persisted copy. */
  variantsDocument() {
    const out = {}
    for (const [id, variant] of this.reasoningVariants) {
      out[id] = { strengths: [...variant.strengths], defaultStrength: variant.defaultStrength }
    }
    return out
  }

  models() {
    return this.catalog ?? SEED_MODELS.map(model => ({ ...model, sources: ['seed'], supportsImages: model.supportsImages === true }))
  }

  model(id) {
    const wanted = String(id ?? '').toLowerCase()
    return this.models().find(model => model.id.toLowerCase() === wanted) ?? null
  }

  /**
   * Run one chat request with automatic rotation: a busy slot rotates to another account,
   * an expired token renews and retries, and a fully busy pool waits for a slot to free.
   * Yields the same events as `chatStream`, and records usage when the stream reports it.
   */
  async *runChat({ buildBody, model, signal, maxWaitMs = 150_000 }) {
    const startedAt = Date.now()
    const tried = new Set()
    let lastError = null

    for (;;) {
      if (signal?.aborted) throw new Error('aborted')
      const account = this.pick(tried, model)
      if (!account) {
        const all = this.accounts()
        if (all.length === 0) {
          throw new CodeArtsError('尚未登录任何华为云账号：请在左侧栏「CodeArts 中枢 → 账号」里点「使用华为云账号登录」', {
            code: 'CODEARTS_NO_ACCOUNT',
            missingCredential: true,
          })
        }
        if (!all.some(item => item.enabled !== false)) {
          throw new CodeArtsError('所有账号都已停用：请在左侧栏「CodeArts 中枢 → 账号」里启用至少一个账号', {
            code: 'CODEARTS_NO_ACCOUNT',
            missingCredential: true,
          })
        }
        if (Date.now() - startedAt > maxWaitMs) {
          // Every slot stays busy for longer than we are willing to block one step. Reported as
          // a rate limit so the host's retry policy waits and starts a fresh attempt instead of
          // failing the turn outright.
          const reason = lastError ? `（最后一次上游反馈：${String(lastError.message ?? lastError)}）` : ''
          throw new CodeArtsError(
            `所有账号的会话槽位都被占用（每账号 ${SLOT_LIMIT} 个并发），已等待 ${Math.round((Date.now() - startedAt) / 1000)} 秒仍未释放${reason}`,
            { code: 'TM.00001041', slotBusy: true, status: 429 },
          )
        }
        // Wait for an upstream slot to be released, then consider the whole pool again.
        tried.clear()
        await new Promise(resolve => setTimeout(resolve, 1500))
        continue
      }

      let live = account
      try {
        live = await this.ensureFresh(account)
      } catch (error) {
        // A credential the account cannot fix by itself (no refresh chain, or upstream rejected
        // it) ends the rotation instead of waiting: only the user can unblock it.
        if (error?.missingCredential) throw error
        tried.add(account.key)
        lastError = error
        continue
      }

      const hold = this.markStart(live)
      let aborted = false
      let usage = null
      try {
        for await (const event of chatStream({ account: live, body: buildBody(), model, benefit: this.model(model)?.benefit === true, signal })) {
          if (event.kind === 'usage') {
            usage = event.usage
            yield event
            continue
          }
          if (event.kind === 'finish') {
            yield event
            continue
          }
          yield event
        }
        this.noteSuccess(live)
        if (usage) this.recordUsage({ model, accountKey: live.key, usage })
        return
      } catch (error) {
        aborted = signal?.aborted === true || error?.name === 'AbortError'
        if (error?.slotBusy) {
          this.noteSlotBusy(live)
          tried.add(live.key)
          lastError = error
          this.log(`account ${labelOf(live)} has no free session slot; rotating`)
          continue
        }
        if (error?.auth) {
          tried.add(live.key)
          lastError = error
          continue
        }
        throw error
      } finally {
        // The account is free the moment the stream ends; only an early abort keeps the slot
        // warm upstream, and only that case needs the full cooldown window.
        this.release(hold, { cooling: aborted })
      }
    }
  }

  recordUsage({ model, accountKey, usage }) {
    try {
      const state = this.getUsage()
      recordUsage(state, { model, accountKey, usage })
      this.saveUsage(state)
    } catch (error) {
      this.log(`usage record failed: ${error?.message}`)
    }
  }
}

/** One clear sentence for "this account cannot be used until you act". */
function credentialError(account, keeperOwnsIt) {
  const label = labelOf(account)
  if (!account.refreshToken) {
    return new CodeArtsError(
      `账号 ${label} 没有刷新令牌，凭证已过期：请在「账号」页点「重新登录」`,
      { code: 'CODEARTS_NO_REFRESH_TOKEN', missingCredential: true },
    )
  }
  if (account.needsLoginAt) {
    return new CodeArtsError(
      `账号 ${label} 需要重新登录（${account.lastRenewError || '上游拒绝了续期'}）：请在「账号」页点「重新登录」`,
      { code: 'CODEARTS_AUTH', auth: true, missingCredential: true },
    )
  }
  const next = Date.parse(String(account.nextRenewAt ?? ''))
  if (Number.isFinite(next) && next > Date.now()) {
    return new CodeArtsError(
      `账号 ${label} 续期失败，下一次重试在 ${new Date(next).toLocaleString('zh-CN')}；也可以点「重新登录」立刻恢复`,
      { code: 'CODEARTS_RENEW_BACKOFF', missingCredential: true },
    )
  }
  return new CodeArtsError(
    keeperOwnsIt
      ? `账号 ${label} 的凭证已过期，正在由保活进程续期，请稍后重试`
      : `账号 ${label} 的凭证已过期，请稍后重试或点「重新登录」`,
    { code: 'CODEARTS_CREDENTIAL_EXPIRED', missingCredential: true },
  )
}

// Durable state for dsh-codearts-hub: the account store and the local usage ledger.
//
// Both files live in DSH_HOME and are written atomically with 0600 permissions, because the
// account file holds temporary Huawei Cloud credentials.
//
// Three clocks live on every account and must not be confused:
//   * `expiration`      — the STS access credential, issued for ~2 hours, cannot be extended;
//   * `refreshIssuedAt` — when the rotating refresh chain was last renewed (~30 days each time),
//                         which is the real answer to "when would I have to sign in again";
//   * `termEndAt`       — the plan/benefit window reported by the upstream statistics endpoint.
// `accountLifecycle()` is the single place that turns those three into the state the UI shows.
import fs from 'node:fs'
import path from 'node:path'
import { dshHome, homeFile, readJson, writeJsonAtomic, localDay, localHour, recentDays } from './util.js'

export const ACCOUNTS_FILE = 'codearts-hub-accounts.json'
export const USAGE_FILE = 'codearts-hub-usage.json'
export const RUNTIME_FILE = 'codearts-hub-runtime.json'

/**
 * v1 (`dsh-wb-hub`) file names. Copied forward once on first use and then left untouched, so a
 * rename can never lose an account: the old file stays on disk as its own backup.
 */
const LEGACY_FILES = {
  'codeart-accounts.json': ACCOUNTS_FILE,
  'codeart-usage.json': USAGE_FILE,
  'codeart-runtime.json': RUNTIME_FILE,
}

export const DEFAULT_USAGE_RETENTION_DAYS = 60
/** The refresh chain is not given an expiry by upstream; ~30 days per rotation is the estimate. */
export const REFRESH_CHAIN_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** Refresh once the access credential is inside this window. */
export const CREDENTIAL_SKEW_MS = 30 * 60 * 1000

let migration = null
function runMigrationOnce() {
  if (migration) return migration
  const result = { copied: [], errors: [] }
  const home = dshHome()
  for (const [from, to] of Object.entries(LEGACY_FILES)) {
    const source = path.join(home, from)
    const target = path.join(home, to)
    try {
      if (!fs.existsSync(source)) continue
      if (fs.existsSync(target)) continue
      fs.copyFileSync(source, target)
      try { fs.chmodSync(target, 0o600) } catch { /* chmod is best effort on Windows */ }
      result.copied.push(`${from} → ${to}`)
    } catch (error) {
      result.errors.push(`${from}: ${String(error?.message ?? error)}`)
    }
  }
  migration = result
  return result
}

/** Copy v1 state files forward. Idempotent; safe to call from any process. */
export function ensureMigrated() {
  return runMigrationOnce()
}

export function accountsPath() { runMigrationOnce(); return homeFile(ACCOUNTS_FILE) }
export function usagePath() { runMigrationOnce(); return homeFile(USAGE_FILE) }
export function runtimePath() { runMigrationOnce(); return homeFile(RUNTIME_FILE) }

function emptyAccounts() {
  return { version: 2, order: [], accounts: {} }
}

export function loadAccounts() {
  const raw = readJson(accountsPath(), null)
  if (!raw || typeof raw !== 'object' || typeof raw.accounts !== 'object' || raw.accounts === null) {
    return emptyAccounts()
  }
  const accounts = {}
  for (const [key, value] of Object.entries(raw.accounts)) {
    if (value && typeof value === 'object') accounts[key] = withAccountDefaults({ ...value, key })
  }
  const order = Array.isArray(raw.order) ? raw.order.filter(key => accounts[key]) : []
  for (const key of Object.keys(accounts)) if (!order.includes(key)) order.push(key)
  return { version: 2, order, accounts }
}

export function saveAccounts(state) {
  writeJsonAtomic(accountsPath(), {
    version: 2,
    order: state.order,
    accounts: state.accounts,
  })
}

function clampInt(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

function clipText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function isoOrNull(value) {
  const at = Date.parse(String(value ?? ''))
  return Number.isFinite(at) ? new Date(at).toISOString() : null
}

function numberOrNull(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function normalizeModelList(value) {
  const list = Array.isArray(value) ? value : []
  const out = []
  for (const item of list) {
    const id = typeof item === 'string' ? item.trim().toLowerCase() : ''
    if (id && !out.includes(id)) out.push(id.slice(0, 120))
    if (out.length >= 100) break
  }
  return out
}

/** Normalize one incoming account record; `token` is the STS security token. */
export function normalizeAccount(raw) {
  const securityToken = String(raw.securityToken || raw.token || '')
  const enabled = raw.enabled !== false
  const storedAt = isoOrNull(raw.storedAt) || new Date().toISOString()
  // The refresh chain started when it was last issued; a record carried over from v1 only knows
  // when it was stored, which is a strictly earlier (and therefore safe) starting point.
  const refreshIssuedAt = isoOrNull(raw.refreshIssuedAt) || isoOrNull(raw.lastRenewAt) || storedAt
  return {
    key: String(raw.key || ''),
    userId: String(raw.userId || ''),
    userName: String(raw.userName || ''),
    domainId: String(raw.domainId || ''),
    label: String(raw.label || ''),
    storedAt,
    securityToken,
    token: securityToken,
    accessKeyId: String(raw.accessKeyId || ''),
    secretAccessKey: String(raw.secretAccessKey || ''),
    expiration: String(raw.expiration || ''),
    refreshToken: String(raw.refreshToken || ''),
    dpopPrivateKey: raw.dpopPrivateKey && typeof raw.dpopPrivateKey === 'object' ? raw.dpopPrivateKey : null,
    clientId: String(raw.clientId || ''),
    codeVerifier: String(raw.codeVerifier || ''),
    // --- operator metadata -------------------------------------------------
    // The user's explicit decisions, so they persist with the credential and are never inferred
    // from runtime health. A missing field means "default", not "reset".
    enabled,
    // Task participation is independent of API dispatch: an account can be out of rotation
    // for traffic and still check in for daily credits.
    tasksEnabled: raw.tasksEnabled === undefined ? enabled : raw.tasksEnabled === true,
    // Renewal is independent of dispatch in the same way: a paused account still keeps its
    // refresh chain alive unless the operator says otherwise.
    autoRenew: raw.autoRenew !== false,
    weight: clampInt(raw.weight, 1, 100, 1),
    group: clipText(raw.group, 64),
    note: clipText(raw.note, 200),
    // Per-account model deny list. Lowercase, exact match, bounded: a ban must never become
    // a prefix rule that silently takes out a neighbouring model id.
    disabledModels: normalizeModelList(raw.disabledModels),
    // --- renewal lifecycle -------------------------------------------------
    renewAttempts: clampInt(raw.renewAttempts, 0, 999, 0),
    nextRenewAt: isoOrNull(raw.nextRenewAt),
    lastRenewAt: isoOrNull(raw.lastRenewAt),
    lastRenewBy: clipText(raw.lastRenewBy, 24),
    lastRenewError: clipText(raw.lastRenewError, 200),
    refreshIssuedAt,
    needsLoginAt: isoOrNull(raw.needsLoginAt),
    lastLoginAt: isoOrNull(raw.lastLoginAt),
    loginCount: clampInt(raw.loginCount, 0, 1_000_000, 0),
    // --- upstream term cache ----------------------------------------------
    planName: clipText(raw.planName, 120),
    planStatus: ['active', 'expired', 'frozen', 'unknown'].includes(raw.planStatus) ? raw.planStatus : '',
    termStartAt: isoOrNull(raw.termStartAt),
    termEndAt: isoOrNull(raw.termEndAt),
    creditsRemain: numberOrNull(raw.creditsRemain),
    creditsTotal: numberOrNull(raw.creditsTotal),
    termCheckedAt: isoOrNull(raw.termCheckedAt),
  }
}

/**
 * Carry the operator metadata from `source` onto a refreshed credential record.
 *
 * Every path that replaces stored credentials goes through here, otherwise a routine renewal —
 * or a re-login — silently resets the label, group, weight, task switch, renewal switch and deny
 * list the user set by hand.
 */
export const OPERATOR_FIELDS = ['label', 'group', 'note', 'weight', 'enabled', 'tasksEnabled', 'autoRenew', 'disabledModels']

export function preserveAccountMeta(source, target) {
  if (!source || typeof source !== 'object') return target
  for (const field of OPERATOR_FIELDS) {
    if (source[field] !== undefined) target[field] = source[field]
  }
  return target
}

/**
 * Would writing `incoming` over `current` roll a fresh rotation back?
 *
 * Refresh tokens are single-use, so the loser of a concurrent renewal holds *older* credentials
 * than the winner already persisted. Writing that record back — even just to record "this one
 * failed" — destroys the winner's good rotation and leaves the account genuinely dead. Both
 * timestamps are compared because `refreshIssuedAt` is the rotation clock and `expiration` is the
 * credential clock, and a record can carry either one forward.
 */
export function isCredentialRollback(current, incoming) {
  if (!current || !incoming) return false
  const issued = value => {
    const at = Date.parse(value?.refreshIssuedAt ?? '')
    return Number.isFinite(at) ? at : 0
  }
  const currentIssued = issued(current)
  const incomingIssued = issued(incoming)
  if (currentIssued > 0 && incomingIssued > 0 && incomingIssued < currentIssued) return true
  const expires = value => {
    const at = Date.parse(value?.expiration ?? '')
    return Number.isFinite(at) ? at : 0
  }
  const currentExpires = expires(current)
  const incomingExpires = expires(incoming)
  if (currentExpires > 0 && incomingExpires > 0 && incomingExpires < currentExpires) return true
  return false
}

/** Fill in the operator-metadata defaults for an account loaded from disk. */
export function withAccountDefaults(account) {
  if (!account || typeof account !== 'object') return account
  const enabled = account.enabled !== false
  // v1 kept `borrowed` / `adoptedFrom` / `syncedAt` for accounts mirrored out of another plugin.
  // That whole mechanism is gone, so the flags are dropped on read rather than carried forever.
  const { borrowed, adoptedFrom, syncedAt, ...rest } = account
  void borrowed
  void adoptedFrom
  void syncedAt
  return {
    ...rest,
    enabled,
    tasksEnabled: account.tasksEnabled === undefined ? enabled : account.tasksEnabled === true,
    autoRenew: account.autoRenew !== false,
    weight: clampInt(account.weight, 1, 100, 1),
    group: clipText(account.group, 64),
    note: clipText(account.note, 200),
    disabledModels: normalizeModelList(account.disabledModels),
    renewAttempts: clampInt(account.renewAttempts, 0, 999, 0),
    lastRenewError: clipText(account.lastRenewError, 200),
  }
}

/** Apply one operator edit to a stored account; unknown fields are ignored. */
export function updateAccountMeta(account, patch) {
  const input = patch && typeof patch === 'object' ? patch : {}
  if (input.label !== undefined) account.label = clipText(input.label, 80)
  if (input.group !== undefined) account.group = clipText(input.group, 64)
  if (input.note !== undefined) account.note = clipText(input.note, 200)
  if (input.weight !== undefined) account.weight = clampInt(input.weight, 1, 100, account.weight ?? 1)
  if (input.enabled !== undefined) account.enabled = input.enabled === true
  if (input.tasksEnabled !== undefined) account.tasksEnabled = input.tasksEnabled === true
  if (input.autoRenew !== undefined) account.autoRenew = input.autoRenew === true
  if (input.disabledModels !== undefined) account.disabledModels = normalizeModelList(input.disabledModels)
  return account
}

export function upsertAccount(state, account) {
  const normalized = normalizeAccount(account)
  const key = normalized.key
  if (!key) throw new Error('account key is required')
  if (!state.accounts[key]) state.order.push(key)
  state.accounts[key] = normalized
  return normalized
}

export function removeAccount(state, key) {
  if (!state.accounts[key]) return false
  delete state.accounts[key]
  state.order = state.order.filter(item => item !== key)
  return true
}

export function accountList(state) {
  return state.order.map(key => state.accounts[key]).filter(Boolean).map(withAccountDefaults)
}

/** True when the STS credentials are expired or about to expire. */
export function isExpiring(account, skewMs = CREDENTIAL_SKEW_MS, now = Date.now()) {
  const expiresAt = Date.parse(account?.expiration ?? '')
  if (!Number.isFinite(expiresAt)) return true
  return expiresAt - now <= skewMs
}

export function isExpired(account, now = Date.now()) {
  const expiresAt = Date.parse(account?.expiration ?? '')
  if (!Number.isFinite(expiresAt)) return true
  return expiresAt <= now
}

/**
 * The single source of truth for "what state is this account in, and how long has it got".
 *
 * The UI renders this object verbatim: every label and tone below is also quoted in the contract
 * and the README, and duplicating the decision tree in the browser is how the two drift apart.
 */
export function accountLifecycle(account, { now = Date.now() } = {}) {
  const meta = withAccountDefaults(account ?? {})

  const expiresAt = Date.parse(meta.expiration ?? '')
  const hasCredential = Number.isFinite(expiresAt)
  const credentialMsLeft = hasCredential ? expiresAt - now : null
  const credentialExpired = !hasCredential || credentialMsLeft <= 0
  const credentialExpiringSoon = hasCredential && credentialMsLeft > 0 && credentialMsLeft <= CREDENTIAL_SKEW_MS

  const issuedAt = Date.parse(meta.refreshIssuedAt || meta.lastRenewAt || meta.storedAt || '')
  const chainExpiresAt = Number.isFinite(issuedAt) ? issuedAt + REFRESH_CHAIN_TTL_MS : null
  const chainMsLeft = chainExpiresAt === null ? null : chainExpiresAt - now

  const termEndsAt = Date.parse(meta.termEndAt || '')
  const termEnded = Number.isFinite(termEndsAt) ? termEndsAt <= now : false
  const termMsLeft = Number.isFinite(termEndsAt) ? termEndsAt - now : null
  const planStatus = meta.planStatus || ''
  const termExpired = planStatus === 'expired' || termEnded

  const needsLogin = Boolean(meta.needsLoginAt)
  const attempts = Number(meta.renewAttempts) || 0
  // A refresh token plus a chain that has not run out is exactly what makes an expired access
  // credential recoverable without the user: this is the flag the keeper acts on.
  const canRenew = Boolean(meta.refreshToken) && chainMsLeft !== null && chainMsLeft > 0

  let state
  let stateLabel
  let tone
  if (meta.enabled === false) {
    state = 'disabled'; stateLabel = '已停用'; tone = 'muted'
  } else if (needsLogin) {
    state = 'needs-login'; stateLabel = '需要重新登录'; tone = 'danger'
  } else if (credentialExpired && canRenew) {
    // Renewable regardless of the `autoRenew` switch: turning background renewal off does not
    // make the refresh chain dead, and telling the user to sign in again would be wrong — the
    // page shows a separate「自动续期已关闭」chip and they can renew by hand or switch it back on.
    state = 'expired-renewable'; stateLabel = '凭证已过期 · 可续期'; tone = 'warn'
  } else if (credentialExpired) {
    state = 'needs-login'; stateLabel = '需要重新登录'; tone = 'danger'
  } else if (attempts > 0) {
    state = 'renew-failing'; stateLabel = '续期失败 · 将重试'; tone = 'warn'
  } else if (termExpired) {
    state = 'term-expired'; stateLabel = '权益已到期'; tone = 'warn'
  } else if (credentialExpiringSoon) {
    state = 'renewing'; stateLabel = '续期中'; tone = 'info'
  } else {
    state = 'active'; stateLabel = '有效'; tone = 'ok'
  }

  return {
    state,
    stateLabel,
    tone,
    credential: {
      expiresAt: hasCredential ? new Date(expiresAt).toISOString() : null,
      msLeft: credentialMsLeft,
      expired: credentialExpired,
      expiringSoon: credentialExpiringSoon,
    },
    // Estimated on purpose: upstream hands out a fresh ~30-day refresh chain on every rotation
    // but never states the deadline, so this is a floor, not a promise.
    refreshChain: {
      issuedAt: Number.isFinite(issuedAt) ? new Date(issuedAt).toISOString() : null,
      expiresAt: chainExpiresAt === null ? null : new Date(chainExpiresAt).toISOString(),
      msLeft: chainMsLeft,
      daysLeft: chainMsLeft === null ? null : Math.max(0, Math.ceil(chainMsLeft / 86_400_000)),
      estimated: true,
    },
    term: {
      planName: meta.planName || '',
      planStatus,
      startsAt: meta.termStartAt ?? null,
      endsAt: Number.isFinite(termEndsAt) ? new Date(termEndsAt).toISOString() : null,
      msLeft: termMsLeft,
      daysLeft: termMsLeft === null ? null : Math.ceil(termMsLeft / 86_400_000),
      expired: termExpired,
      checkedAt: meta.termCheckedAt ?? null,
    },
    canRenew,
    needsLogin,
    needsLoginSince: meta.needsLoginAt ?? null,
    renew: {
      attempts,
      nextAt: meta.nextRenewAt ?? null,
      lastAt: meta.lastRenewAt ?? null,
      lastBy: meta.lastRenewBy || '',
      lastError: meta.lastRenewError || '',
      autoRenew: meta.autoRenew !== false,
    },
  }
}

/** Fold an upstream statistics payload into the account's term cache. */
export function applyTermCache(account, credits, now = new Date()) {
  if (!account || !credits || typeof credits !== 'object') return account
  const at = now.toISOString()
  if (credits.planName) account.planName = clipText(credits.planName, 120)
  if (credits.planStatus) account.planStatus = credits.planStatus
  const start = isoOrNull(credits.periodStart)
  const end = isoOrNull(credits.periodEnd)
  if (start) account.termStartAt = start
  if (end) account.termEndAt = end
  if (credits.total && typeof credits.total === 'object') {
    account.creditsTotal = numberOrNull(credits.total.total)
    account.creditsRemain = numberOrNull(credits.total.remain)
  }
  account.termCheckedAt = at
  return account
}

/**
 * Clear everything a failed renewal left behind, after a successful sign-in.
 *
 * This is the other half of "重新登录": without it the account would keep its `needsLoginAt`
 * marker (and so stay out of rotation and out of the keeper's work) even though the user just
 * proved the credentials are good.
 */
export function markReloginSuccess(account, { now = new Date() } = {}) {
  const at = now.toISOString()
  account.needsLoginAt = null
  account.renewAttempts = 0
  account.nextRenewAt = null
  account.lastRenewError = ''
  account.lastLoginAt = at
  account.loginCount = (Number(account.loginCount) || 0) + 1
  // A fresh sign-in starts a fresh rotating chain, which is what the 续期链 estimate is based on.
  account.refreshIssuedAt = at
  return account
}

/** Merge duplicated entries that share the same upstream userId (the CLI's `identity --fix`). */
export function mergeDuplicateAccounts(state) {
  const byUser = new Map()
  let merged = 0
  for (const account of accountList(state)) {
    const id = String(account.userId || '')
    if (!id) continue
    const existing = byUser.get(id)
    if (!existing) {
      byUser.set(id, account)
      continue
    }
    // Keep the entry with the later credential window; the other is a stale duplicate.
    const existingExpiry = Date.parse(existing.expiration ?? '') || 0
    const candidateExpiry = Date.parse(account.expiration ?? '') || 0
    const loser = candidateExpiry > existingExpiry ? existing : account
    const winner = loser === existing ? account : existing
    removeAccount(state, loser.key)
    byUser.set(id, winner)
    merged += 1
  }
  return { merged }
}

// ---------------------------------------------------------------------------
// Usage ledger
// ---------------------------------------------------------------------------

function emptyBucket() {
  return { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, models: {}, accounts: {}, hours: {} }
}

function ensureDay(state, day) {
  if (!state.days[day]) state.days[day] = emptyBucket()
  return state.days[day]
}

function ensureCounter(map, key) {
  if (!map[key]) map[key] = { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 }
  return map[key]
}

function retentionDays(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return DEFAULT_USAGE_RETENTION_DAYS
  return Math.min(3650, Math.max(1, Math.round(number)))
}

export function loadUsage() {
  const raw = readJson(usagePath(), null)
  if (!raw || typeof raw !== 'object' || typeof raw.days !== 'object' || raw.days === null) {
    return { version: 2, days: {} }
  }
  return { version: 2, days: raw.days }
}

/** Trim the ledger to the retention window. Returns the number of day buckets dropped. */
export function saveUsage(state, { retentionDays: days } = {}) {
  const keepDays = retentionDays(days)
  const keys = Object.keys(state.days).sort()
  const keep = keys.slice(-keepDays)
  const trimmed = {}
  for (const day of keep) trimmed[day] = state.days[day]
  state.days = trimmed
  writeJsonAtomic(usagePath(), { version: 2, days: trimmed })
  return Math.max(0, keys.length - keep.length)
}

/**
 * Record one completed request.
 * `usage` is the upstream OpenAI-shaped usage object, so the cached-token detail survives.
 */
export function recordUsage(state, { model, accountKey, usage, at = new Date() }) {
  const day = localDay(at)
  const hour = localHour(at)
  const bucket = ensureDay(state, day)
  const input = Number(usage?.prompt_tokens ?? usage?.inputTokens ?? 0) || 0
  const output = Number(usage?.completion_tokens ?? usage?.outputTokens ?? 0) || 0
  const cached = Number(usage?.prompt_tokens_details?.cached_tokens ?? usage?.cachedTokens ?? 0) || 0

  bucket.requests += 1
  bucket.inputTokens += input
  bucket.outputTokens += output
  bucket.cachedTokens += cached

  const modelCounter = ensureCounter(bucket.models, model || 'unknown')
  modelCounter.requests += 1
  modelCounter.inputTokens += input
  modelCounter.outputTokens += output
  modelCounter.cachedTokens += cached

  if (accountKey) {
    const accountCounter = ensureCounter(bucket.accounts, accountKey)
    accountCounter.requests += 1
    accountCounter.inputTokens += input
    accountCounter.outputTokens += output
    accountCounter.cachedTokens += cached
  }

  if (!bucket.hours[hour]) bucket.hours[hour] = { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 }
  bucket.hours[hour].requests += 1
  bucket.hours[hour].inputTokens += input
  bucket.hours[hour].outputTokens += output
  bucket.hours[hour].cachedTokens += cached

  return bucket
}

function sumBuckets(buckets) {
  const total = emptyBucket()
  for (const bucket of buckets) {
    if (!bucket) continue
    total.requests += bucket.requests || 0
    total.inputTokens += bucket.inputTokens || 0
    total.outputTokens += bucket.outputTokens || 0
    total.cachedTokens += bucket.cachedTokens || 0
    for (const [model, counter] of Object.entries(bucket.models || {})) {
      const target = ensureCounter(total.models, model)
      target.requests += counter.requests || 0
      target.inputTokens += counter.inputTokens || 0
      target.outputTokens += counter.outputTokens || 0
      target.cachedTokens += counter.cachedTokens || 0
    }
    for (const [account, counter] of Object.entries(bucket.accounts || {})) {
      const target = ensureCounter(total.accounts, account)
      target.requests += counter.requests || 0
      target.inputTokens += counter.inputTokens || 0
      target.outputTokens += counter.outputTokens || 0
      target.cachedTokens += counter.cachedTokens || 0
    }
    for (const [hour, counter] of Object.entries(bucket.hours || {})) {
      if (!total.hours[hour]) total.hours[hour] = { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 }
      total.hours[hour].requests += counter.requests || 0
      total.hours[hour].inputTokens += counter.inputTokens || 0
      total.hours[hour].outputTokens += counter.outputTokens || 0
      total.hours[hour].cachedTokens += counter.cachedTokens || 0
    }
  }
  return total
}

function summarize(bucket) {
  const input = bucket?.inputTokens ?? 0
  const cached = bucket?.cachedTokens ?? 0
  return {
    requests: bucket?.requests ?? 0,
    inputTokens: input,
    outputTokens: bucket?.outputTokens ?? 0,
    cachedTokens: cached,
    cacheHitRate: input > 0 ? cached / input : null,
  }
}

/**
 * Build the view the settings card and `dsh-codearts-hub usage` render:
 * today, lifetime and rolling-window totals, per-model and per-account breakdowns, the last
 * seven days of cache-hit ratios, and today's 24 hourly buckets.
 */
export function usageView(state, { days = 7, retentionDays: retained = DEFAULT_USAGE_RETENTION_DAYS } = {}) {
  const today = localDay()
  const allDays = Object.keys(state.days).sort()
  const total = sumBuckets(allDays.map(day => state.days[day]))
  const todayBucket = state.days[today] ?? emptyBucket()
  const windowDays = recentDays(30)
  const window30 = sumBuckets(windowDays.map(day => state.days[day]))

  const daySeries = recentDays(days).map(day => ({ day, ...summarize(state.days[day] ?? null) }))

  const hourly = []
  for (let hour = 0; hour < 24; hour += 1) {
    const key = String(hour).padStart(2, '0')
    const bucket = todayBucket.hours?.[key]
    hourly.push({
      hour: key,
      requests: bucket?.requests ?? 0,
      inputTokens: bucket?.inputTokens ?? 0,
      outputTokens: bucket?.outputTokens ?? 0,
    })
  }

  return {
    today: summarize(todayBucket),
    total: { ...summarize(total), activeDays: allDays.length },
    window30: { ...summarize(window30), days: 30 },
    byModel: Object.entries(total.models)
      .map(([model, counter]) => ({ model, ...counter }))
      .sort((a, b) => b.requests - a.requests),
    byAccount: Object.entries(total.accounts)
      .map(([account, counter]) => ({ account, ...counter }))
      .sort((a, b) => b.requests - a.requests),
    daySeries,
    hourly,
    retentionDays: retentionDays(retained),
  }
}

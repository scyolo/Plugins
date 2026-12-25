// GENERATED FILE — edit src/client/*.js and run `node scripts/build-client.mjs`.
// dsh-confluence-hub — Web (browser) half.
//
// Registers one left-sidebar rail entry whose id also addresses the central
// panel, and renders the panel as ordinary React inside the `main` slot: it
// inherits the host theme tokens, locale and layout, and never touches
// document.body or another plugin's DOM.
window.__ModuleLoader__.load({
  id: 'dsh-confluence-hub',
  factory(require) {
    'use strict'
    const React = require('react')
    const h = React.createElement
    const useState = React.useState
    const useEffect = React.useEffect
    const useMemo = React.useMemo
    const useCallback = React.useCallback
    const useRef = React.useRef

    // ===== src/client/01-base.js =====
// ---------------------------------------------------------------------------
// safe readers — every gateway field is optional; a missing value must render
// as "—" rather than throw inside a slot entry (a throwing component blanks it).
// ---------------------------------------------------------------------------
function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v) }
function obj(v) { return isObj(v) ? v : {} }
function arr(v) { return Array.isArray(v) ? v : [] }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
function str(v) { return v === null || v === undefined ? '' : String(v) }
function bool(v) { return v === true }
function safeHubLink(value) {
  try {
    const url = new URL(value)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch { /* Malformed links stay out of the page. */ }
  return ''
}
function cx() {
  let out = ''
  for (let i = 0; i < arguments.length; i += 1) {
    const piece = arguments[i]
    if (piece) out = out ? `${out} ${piece}` : piece
  }
  return out
}

function errText(error) {
  if (!error) return '未知错误'
  if (typeof error === 'string') return error
  if (typeof error === 'object') {
    // The gateway reports failures as `{ message, type, code }`; a bare
    // String(object) would render "[object Object]" in the notice.
    for (const key of ['message', 'msg', 'detail', 'error']) {
      const found = error[key]
      if (typeof found === 'string' && found) return found
    }
    try {
      const text = JSON.stringify(error)
      if (text && text !== '{}') return text.slice(0, 320)
    } catch {
      /* fall through */
    }
    return '请求失败'
  }
  const message = str(error.message) || String(error)
  if (!message) return '请求失败'
  if (/failed to fetch|networkerror|load failed/i.test(message)) return '无法连接到本机 DSH 服务（fetch 失败）'
  return message
}

// ---------------------------------------------------------------------------
// formatting
// ---------------------------------------------------------------------------
const LOCALE = 'zh-CN'

function fmtInt(v) { return num(v).toLocaleString(LOCALE) }

function fmtCompact(v) {
  const n = num(v)
  const abs = Math.abs(n)
  if (abs >= 1e9) return `${(n / 1e9).toLocaleString(LOCALE, { maximumFractionDigits: 2 })}B`
  if (abs >= 1e6) return `${(n / 1e6).toLocaleString(LOCALE, { maximumFractionDigits: 2 })}M`
  if (abs >= 1e4) return `${(n / 1e3).toLocaleString(LOCALE, { maximumFractionDigits: 1 })}K`
  return n.toLocaleString(LOCALE)
}

function fmtCredits(v) {
  if (v === null || v === undefined || v === '') return '—'
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString(LOCALE, { maximumFractionDigits: 2 })
}

function fmtPct(v) {
  if (v === null || v === undefined || v === '') return '—'
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  // The gateway emits both 0..1 ratios and 0..100 percents; normalise by magnitude.
  const pct = Math.abs(n) <= 1 ? n * 100 : n
  return `${pct.toLocaleString(LOCALE, { maximumFractionDigits: 1 })}%`
}

/** Epoch seconds (the gateway's unit) or an ISO string, rendered in local time. */
function fmtTime(v, { seconds = true } = {}) {
  if (v === null || v === undefined || v === '') return '—'
  let ms
  if (typeof v === 'number' || /^\d+(\.\d+)?$/.test(str(v))) {
    const n = Number(v)
    if (!Number.isFinite(n) || n <= 0) return '—'
    ms = seconds ? n * 1000 : n
  } else {
    const parsed = Date.parse(str(v))
    if (!Number.isFinite(parsed)) return str(v)
    ms = parsed
  }
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return str(v)
  try {
    return d.toLocaleString(LOCALE, {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    })
  } catch { return str(v) }
}

function fmtClock(v) {
  if (v === null || v === undefined || v === '') return '—'
  const d = new Date(num(v) * 1000)
  if (Number.isNaN(d.getTime())) return '—'
  try {
    return d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  } catch { return '—' }
}

/**
 * An ISO-8601 timestamp rendered in local time, or '—'.
 *
 * The update routes report ISO strings (they are JSON, not the gateway's epoch
 * seconds), and printing one verbatim would put `2026-11-30T09:54:56Z` next to
 * local-time values on every other page.
 */
function fmtIso(v) {
  const text = str(v)
  if (!text) return '—'
  return fmtTime(text)
}

/** "3 分钟前" style relative text from epoch seconds. */
function fmtAgo(v) {
  if (v === null || v === undefined || v === '') return '—'
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return '—'
  const seconds = Math.max(0, Math.round(Date.now() / 1000 - n))
  if (seconds < 60) return `${seconds} 秒前`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`
  return `${Math.floor(seconds / 86400)} 天前`
}

/** A remaining-seconds count rendered as a duration. */
function fmtDuration(seconds) {
  const n = num(seconds)
  if (n <= 0) return '—'
  if (n < 60) return `${Math.round(n)} 秒`
  if (n < 3600) return `${Math.round(n / 60)} 分钟`
  if (n < 86400) return `${(n / 3600).toFixed(1)} 小时`
  return `${(n / 86400).toFixed(1)} 天`
}

// ---------------------------------------------------------------------------
// request outcomes
//
// The gateway records a successful request as `completed`, not `ok`. Treating
// only `ok` as success marks every real request as a failure, so the accepted
// set lives in one place and every module reads it from here.
// ---------------------------------------------------------------------------
const SUCCESS_OUTCOMES = ['completed', 'ok', 'success', 'done']

const OUTCOME_LABELS = {
  completed: '成功',
  ok: '成功',
  success: '成功',
  done: '成功',
  failed: '失败',
  upstream_aborted: '上游中断',
  client_aborted: '客户端取消',
}

function isSuccessOutcome(value) {
  const text = str(value).toLowerCase()
  if (!text) return true // an absent outcome on an older row means it finished
  return SUCCESS_OUTCOMES.includes(text)
}

function outcomeTone(value) {
  const text = str(value).toLowerCase()
  if (isSuccessOutcome(text)) return 'ok'
  if (text === 'client_aborted') return 'idle'
  return 'bad'
}

function outcomeLabel(value) {
  const text = str(value).toLowerCase()
  return OUTCOME_LABELS[text] || str(value) || '—'
}

/** First non-empty value among `keys`, for fields the gateway renames over time. */
function pick(source, ...keys) {
  const target = obj(source)
  for (const key of keys) {
    const value = target[key]
    if (value !== undefined && value !== null && value !== '') return value
  }
  return undefined
}

/**
 * How soon this account's soonest credit package expires, in hours.
 *
 * The balance snapshot carries `earliest_expiring.days_left`, which the upstream
 * rounds to 0.1 day; v2.3.5 added `expiringSeconds`, computed from `expire_time`
 * at the moment the account was selected. Prefer the exact figure and fall back
 * to the rounded one so an older gateway still gets a badge.
 */
function expiringHours(account) {
  const a = obj(account)
  const exact = Number(a.expiringSeconds)
  if (Number.isFinite(exact) && exact > 0) return exact / 3600
  const days = Number(obj(obj(a.credits).earliest_expiring).days_left)
  if (Number.isFinite(days) && days > 0) return days * 24
  return 0
}

/** The window the gateway counts as "soon", in days, when it reports one. */
function expiringWindowDays(account) {
  const days = Number(obj(account).expiringWindowDays)
  return Number.isFinite(days) && days > 0 ? days : 7
}

// ---------------------------------------------------------------------------
// account health
// ---------------------------------------------------------------------------

/**
 * Fold an account's several independent clocks into one state.
 *
 * The precedence mirrors the gateway's own dashboard exactly
 * (`dashboard.html` status cell): banned → disabled → credential → quota guards
 * → breaker/degrade → cooldown → expired → available.
 *
 * `lastError` is deliberately NOT part of this. A transient network failure such
 * as `connection: URLError: [SSL: …]` is a diagnostic the gateway itself still
 * renders next to a green "可用" badge; treating it as "abnormal" told the user
 * their healthy account was broken.
 */
function accountState(account) {
  const a = obj(account)
  const expiresIn = str(a.expiresIn)
  const isTokenBad = a.tokenExpired === true || expiresIn === 'expired'
  // `nonRenewable` / `refreshRevoked` arrived with the gateway's invalid_grant
  // diagnosis (v2.3.3): the refresh token was rotated away by another machine,
  // so re-reading credentials cannot help — only a fresh sign-in can. Leaving it
  // out of the precedence would paint such an account green until its access
  // token happened to expire.
  const isNonRenewable = a.nonRenewable === true || a.refreshRevoked === true
  const left = seconds => fmtDuration(seconds)

  if (a.accountBanned === true) return { tone: 'bad', label: '账号封禁', rank: 9, title: '上游已封禁该账号（403 / code 11140），已停止派发与自动任务。官方申诉解封后请在面板手动启用。' }
  if (a.enabled !== true) {
    return a.tasksEnabled === true
      ? { tone: 'idle', label: '已停用 · 任务中', rank: 7, title: '不接 API 流量，但仍参与签到 / 任务' }
      : { tone: 'idle', label: '已停用', rank: 7 }
  }
  if (isTokenBad) return { tone: 'bad', label: '凭证失效', rank: 8, title: '登录凭证已失效（上游返回 401 或已过期），请重新登录' }
  if (isNonRenewable) return {
    tone: 'bad',
    label: '不可续期',
    rank: 8,
    title: 'refresh token 已被上游吊销（常见原因：同一账号在多台机器或与官方客户端同时续期）。重新扫码登录才会恢复；自动刷新不会成功。',
  }
  if (a.reserveBlocked === true) return { tone: 'warn', label: '保留积分', rank: 4 }
  if (a.dailyLimitBlocked === true) return { tone: 'warn', label: '日限额', rank: 4, title: `今日已用 ${fmtCompact(a.dailyTokensToday)} / ${fmtCompact(a.dailyTokenLimit)} token，暂停接单（本地 0 点恢复）` }
  if (a.creditLimitReached === true) return { tone: 'warn', label: '积分限额', rank: 4, title: `今日已消费 ${fmtCredits(a.dailyCreditsToday)} / ${fmtCredits(a.dailyCreditLimit)} 积分，仅免费模型可用` }
  if (num(a.breakerFor) > 0) return { tone: 'bad', label: `熔断 ${left(a.breakerFor)}`, rank: 6, title: '上游连续失败触发熔断，本窗口内不接单；账号与凭证本身没问题，到点自动恢复' }
  if (num(a.degradeFor) > 0) return { tone: 'warn', label: `降权 ${left(a.degradeFor)}`, rank: 5, title: '连续未知失败进入降权窗口，到点恢复' }
  if (a.inCooldown === true) return { tone: 'warn', label: `冷却 ${left(a.cooldownFor)}`, rank: 3 }
  return { tone: 'ok', label: '可用', rank: 0 }
}

/** True only when the account can serve traffic right now (matches the gateway). */
function accountReady(account) {
  return accountState(account).tone === 'ok'
}

/**
 * The one-line diagnostic the gateway shows under an account name.
 *
 * Kept separate from the status badge on purpose: a connection error does not
 * make an account unusable, and the gateway's own page proves it by painting the
 * badge green while showing this line in orange.
 */
function accountErrorLine(account) {
  const a = obj(account)
  const text = str(a.lastError)
  if (!text) return null
  return {
    text,
    detail: str(a.lastErrorDetail) || text,
    // Upstream 4xx/5xx codes read better as a short tag; connection failures keep
    // their original wording so the cause stays searchable.
    short: /^HTTP\s+\d+/i.test(text) ? text : text,
  }
}

// ---------------------------------------------------------------------------
// HTTP — every panel request goes through one Host route
// ---------------------------------------------------------------------------
const API_BASE = '/api/workbuddy-hub'

async function hostFetch(path, init) {
  let response
  try {
    response = await fetch(API_BASE + path, init)
  } catch {
    throw new Error('无法连接到本机 DSH 服务（fetch 失败）')
  }
  let data = null
  try { data = await response.json() } catch { data = null }
  if (!isObj(data)) throw new Error(`响应不是 JSON（HTTP ${response.status}）`)
  return { data, status: response.status, response }
}

/** Connection status: reachability, auth state and plugin config in one call. */
async function fetchStatus() {
  const { data } = await hostFetch('/status', { headers: { Accept: 'application/json' } })
  if (data.ok !== true) throw new Error(str(data.error) || '状态读取失败')
  return data
}

async function postJson(path, body) {
  return hostFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body || {}),
  })
}

/**
 * Call one gateway endpoint through the Host proxy.
 *
 * Returns `{ ok, data, error, needsLogin }` instead of throwing, so a panel can
 * show an inline error per card while the rest of the page keeps working.
 */
async function gw(path, options = {}) {
  const method = str(options.method || 'GET').toUpperCase()
  const payload = { path, method }
  if (options.query) payload.query = options.query
  if (options.body !== undefined) payload.body = options.body
  let result
  try {
    result = await postJson('/call', payload)
  } catch (error) {
    return { ok: false, data: null, error: errText(error), unreachable: true }
  }
  const envelope = obj(result.data)
  return {
    ok: envelope.ok === true,
    data: envelope.data,
    error: envelope.ok === true ? undefined : (errText(envelope.error) || `HTTP ${result.status}`),
    needsLogin: envelope.needsLogin === true,
    unreachable: envelope.unreachable === true,
    status: result.status,
  }
}

/** Convenience: `gwData` unwraps the payload, falling back to `{}`. */
async function gwData(path, options) {
  const result = await gw(path, options)
  return { ...result, payload: obj(result.data) }
}

// ---------------------------------------------------------------------------
// update discovery — the plugin's own routes, not the gateway's
//
// The panel asks its Host half whether a newer gateway release exists, because
// the gateway's own check answers with the repository baked into its build (older
// portable packages point at one that no longer exists and report HTTP 404). These
// three calls are what the 更新 page drives; the *install* step still belongs to
// the gateway, and is issued through the ordinary `/call` passthrough.
// ---------------------------------------------------------------------------

/** Current answer + the gateway build it was compared against. */
async function fetchUpdate() {
  const { data } = await hostFetch('/update', { headers: { Accept: 'application/json' } })
  if (data.ok !== true) throw new Error(str(data.error) || '更新状态读取失败')
  return data
}

/** Run one discovery now; ignores both windows because a click asked for it. */
async function checkUpdate() {
  const { data } = await postJson('/update/check', {})
  if (data.ok !== true) throw new Error(str(data.error) || '检查更新失败')
  return obj(data.update)
}

/**
 * Read the free-first routing plan (Host computes it from upstream prices).
 */
async function fetchModelRouting() {
  const { data } = await hostFetch('/model-routing', { headers: { Accept: 'application/json' } })
  if (data.ok !== true) throw new Error(str(data.error) || '模型路由读取失败')
  return data
}

/**
 * Apply a candidate order to the gateway's daily-activity setting.
 *
 * `models: []` clears the key and hands choice back to the gateway's automatic
 * mode. The order is used verbatim by the gateway (`daily_chat_models`), which is
 * the only way to guarantee "free first, paid only as fallback".
 */
async function applyModelRouting(models, realm) {
  const { data } = await postJson('/model-routing', { models: models || [], realm: realm || 'intl', apply: true })
  if (data.ok !== true) throw new Error(str(data.error) || '应用失败')
  return data
}

/** Persist the background switch and/or the update source. */
async function saveUpdatePreferences(patch) {
  const { data } = await postJson('/update/preferences', patch || {})
  if (data.ok !== true) throw new Error(str(data.error) || '保存失败')
  return obj(data.update)
}

/**
 * Read the stored model-multiplier snapshot (no network on the gateway side).
 *
 * `/models` is a **Host** route — the Host keeps the per-exit snapshots and their
 * diff history — so this must go through `hostFetch`, not the gateway `/call`
 * passthrough. Reading it through the passthrough is how the panel once showed
 * "尚未读取" with two full catalogues sitting in the snapshot.
 */
async function fetchModels() {
  const { data } = await hostFetch('/models', { headers: { Accept: 'application/json' } })
  if (data.ok !== true) throw new Error(str(data.error) || '模型倍率读取失败')
  return data
}

/**
 * Take a fresh reading of one or both exits.
 *
 * `refresh: true` also asks the gateway to re-pull its catalogue from upstream
 * (rate limited by the gateway to once per 30s per exit). Returns the same shape
 * as `fetchModels()` plus a `readings` array describing this pass.
 */
async function readModels(options) {
  const opts = options || {}
  const { data } = await postJson('/models', { realm: opts.realm || 'both', refresh: opts.refresh === true })
  if (data.ok !== true) throw new Error(str(data.error) || '模型倍率读取失败')
  return data
}

/**
 * Ask the Host to fetch one of the gateway's file routes and hand it to the browser.
 *
 * `/api/workbuddy-hub/download` streams the gateway's own response (a ZIP backup or
 * a log export) with the Host's panel session attached, so a route whose answer is
 * not JSON is still reachable from a button. Only two routes are admitted there.
 */
function downloadFromGateway(pathname, query) {
  const body = JSON.stringify({ path: pathname, query: query || {} })
  return fetch(`${API_BASE}/download`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  }).then(async response => {
    if (!response.ok) {
      let reason = `HTTP ${response.status}`
      try {
        const data = await response.json()
        reason = str(data.error) || reason
      } catch { /* not JSON: keep the status */ }
      throw new Error(reason)
    }
    const disposition = response.headers.get('Content-Disposition') || ''
    const match = /filename="?([^";]+)"?/i.exec(disposition)
    const fallback = pathname.split('/').filter(Boolean).pop() || 'download'
    const name = match ? match[1] : `${fallback}.bin`
    return response.blob().then(blob => {
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = name
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
      return { name, bytes: blob.size }
    })
  })
}

/**
 * POST one panel action and interpret the gateway's reply convention.
 *
 * Several write routes answer HTTP 200 while refusing the request in the body
 * (`{ ok: false, msg: "价估算已关闭…" }`, `{ ok: false, msg: "未找到参与任务的国内版账号" }`).
 * Trusting the HTTP status alone would report success for an action that did
 * nothing, so the body's `ok` wins whenever it is present.
 */
async function gwAction(path, body) {
  const result = await gw(path, { method: 'POST', body: body || {} })
  if (!result.ok) return { ok: false, message: result.error || '请求失败', payload: null }
  const payload = obj(result.data)
  const message = str(payload.msg) || str(payload.message)
  if (payload.ok === false) {
    return { ok: false, message: message || '网关拒绝了这个操作', payload }
  }
  return { ok: true, message, payload }
}

/** Compose the notice text for a finished action. */
function actionNotice(label, outcome) {
  if (!outcome.ok) return { tone: 'bad', text: `${label}失败：${outcome.message}` }
  return { tone: 'ok', text: outcome.message ? `${label}：${outcome.message}` : `${label}已完成` }
}

/**
 * The "served by a fallback model" marker, when the gateway reports one.
 *
 * `fallback_from` arrived with the model-6004 ladder (v2.3.3): the request asked
 * for one model and was answered by another. Without the marker the request list
 * credits the cheaper model that actually ran, and the reader has no way to see
 * the substitution — which is exactly the fact a debugging reader is looking for.
 */
function fallbackNote(row) {
  const item = obj(row)
  const from = str(item.fallback_from)
  if (!from) return null
  return { from, to: str(item.model) || '—', label: `降级自 ${from}` }
}

// ---------------------------------------------------------------------------
// credit freshness
//
// The gateway keeps every account's balance as a snapshot it took in memory, and
// re-reads it from upstream only on an explicit refresh. `GET /accounts` and
// `GET /accounts/credits/grants` both serve that snapshot; `POST
// /accounts/checkin` writes the sign-in but never refreshes the balance.
//
// That is why a sign-in looked like it changed nothing: the upstream credited the
// account, the panel kept showing the balance from *before* the sign-in, and the
// only route that would have moved it — `POST /accounts/credits` — was never
// called. A sign-in is therefore treated as a two-step action here: the action
// itself, then a balance refresh of the accounts it touched.
//
// Only the touched accounts are refreshed. `POST /accounts/credits` with a `uids`
// list refreshes exactly those; a bare call sweeps the whole pool at one paced
// upstream request per account, which is not something a click should trigger.
// ---------------------------------------------------------------------------

/** uid -> { remain, size, updatedIso } for the accounts a refresh can move. */
function creditSnapshot(rows) {
  const map = new Map()
  for (const row of arr(rows)) {
    const account = obj(row)
    const uid = str(account.uid)
    if (!uid) continue
    const credits = obj(account.credits)
    const remain = Number(credits.remain)
    if (!Number.isFinite(remain)) continue
    const size = Number(credits.size)
    map.set(uid, {
      remain,
      size: Number.isFinite(size) ? size : null,
      updatedIso: str(credits.updated_iso),
    })
  }
  return map
}

/** The newest `updated_iso` across a snapshot, or '' when none carries one. */
function creditSnapshotStamp(snapshot) {
  let newest = ''
  for (const entry of snapshot.values()) {
    if (entry.updatedIso && entry.updatedIso > newest) newest = entry.updatedIso
  }
  return newest
}

/**
 * Ask the gateway to re-read the balances of exactly `uids`.
 *
 * Resolves `{ ok, busy, accounts, message }`; never throws, so a caller can keep
 * its own result on screen and only add the balance line. `busy` is the gateway
 * declining a second concurrent sweep: that is "nothing was refreshed", and
 * reporting it as success would put a stale number behind a fresh-looking toast.
 */
async function refreshCredits(uids) {
  const wanted = []
  for (const value of arr(uids)) {
    const uid = str(value)
    if (uid && !wanted.includes(uid)) wanted.push(uid)
  }
  if (wanted.length === 0) return { ok: true, skipped: true, accounts: [], message: '' }
  let result
  try {
    result = await gw('/accounts/credits', { method: 'POST', body: { uids: wanted } })
  } catch (error) {
    return { ok: false, accounts: [], message: `积分刷新失败：${errText(error)}` }
  }
  if (!result.ok) {
    return { ok: false, accounts: [], message: `积分刷新失败：${result.error || '请求失败'}` }
  }
  const payload = obj(result.data)
  if (payload.ok === false) {
    return { ok: false, accounts: [], message: `积分刷新失败：${str(payload.msg) || str(payload.message) || '网关拒绝了这个操作'}` }
  }
  if (payload.busy === true) {
    return {
      ok: false,
      busy: true,
      accounts: [],
      message: '网关正在全池刷新积分，本次跳过；稍后再点一次即可',
    }
  }
  return { ok: true, accounts: arr(payload.accounts), results: arr(payload.results), message: '' }
}

/**
 * The change in remaining credits for `uids`, from `before` to `after`.
 *
 * An account missing on either side is skipped rather than counted as a zero
 * change: a refresh that failed for one account must not read as "no movement".
 */
function creditMovement(before, afterRows, uids) {
  const previous = before instanceof Map ? before : creditSnapshot([])
  const next = creditSnapshot(afterRows)
  const changed = []
  let total = 0
  let compared = 0
  for (const value of arr(uids)) {
    const uid = str(value)
    const from = previous.get(uid)
    const to = next.get(uid)
    if (!from || !to) continue
    compared += 1
    const delta = Math.round((to.remain - from.remain) * 100) / 100
    if (delta === 0) continue
    total = Math.round((total + delta) * 100) / 100
    changed.push({ uid, from: from.remain, to: to.remain, delta })
  }
  return { total, changed, compared, after: next }
}

/** `+100 积分` / `-12.5 积分` / '' when nothing moved. */
function creditDeltaLabel(movement) {
  const total = num(obj(movement).total)
  if (total === 0) return ''
  return `${total > 0 ? '+' : ''}${fmtCredits(total)} 积分`
}

/**
 * Credits an upstream sign-in receipt actually reported.
 *
 * Mirrors the gateway's own reader: only numbers the upstream returned count, and
 * an absent figure stays absent instead of being assumed to be the daily 100.
 */
function checkinCreditOf(receipt) {
  const data = obj(obj(receipt).data)
  for (const key of ['credit', 'today_credit', 'todayCredit', 'addCredit', 'reward']) {
    const value = Number(data[key])
    if (Number.isFinite(value) && value > 0) return value
  }
  return null
}

/**
 * One sign-in receipt as a sentence.
 *
 * `state: 'already'` means the upstream answered "今天已签到，请明天再来" — no
 * credit was granted at all, so calling it a success with a reward would read as
 * "this can be collected twice".
 */
function checkinReceiptText(receipt) {
  const item = obj(receipt)
  const who = str(item.nickname) || shortId(item.uid) || '账号'
  if (item.ok !== true) return `${who}: ${str(item.error) || str(item.msg) || '签到失败'}`
  if (str(item.state) === 'already') return `${who}: 今天已签到，无需重复`
  const credit = checkinCreditOf(item)
  return `${who}: 签到成功${credit ? ` (+${fmtInt(credit)} 积分)` : ''}`
}

/** True when a sign-in receipt represents a first, credit-granting sign-in. */
function checkinWasFresh(receipt) {
  const item = obj(receipt)
  return item.ok === true && str(item.state) !== 'already'
}

/**
 * The accounts an action touched.
 *
 * Read from the response's own `results` first: when a request omits the uid the
 * gateway decides the target set itself (every CN task account, every intl
 * account), so the request body is only a fallback for the routes that answer
 * without a per-account list.
 */
function touchedUids(payload, fallbackUids) {
  const uids = []
  for (const row of arr(obj(payload).results)) {
    const uid = str(obj(row).uid)
    if (uid && !uids.includes(uid)) uids.push(uid)
  }
  if (uids.length > 0) return uids
  for (const value of arr(fallbackUids)) {
    const uid = str(value)
    if (uid && !uids.includes(uid)) uids.push(uid)
  }
  return uids
}

/**
 * Re-read balances for the accounts an action touched, then reload the panel.
 *
 * `before` is the credit snapshot taken *before* the action ran, so the result can
 * report how much actually moved. Reloads happen after the refresh, which is what
 * makes the refreshed numbers — not the pre-action snapshot — the ones on screen.
 *
 * Resolves `{ moved, changed, message, ok }`; `message` is ready to append to an
 * action notice.
 */
async function settleCredits(options) {
  const opts = options || {}
  const uids = arr(opts.uids)
  const reloads = arr(opts.reloads)
  if (uids.length === 0) {
    // Nothing to settle: reload only, and never claim a refresh happened.
    if (reloads.length > 0) await Promise.all(reloads.map(fn => Promise.resolve().then(fn).catch(() => {})))
    return { ok: true, skipped: true, moved: 0, changed: [], message: '' }
  }
  const outcome = await refreshCredits(uids)

  if (!outcome.ok) {
    // The balance stays as it was; the caller still gets its action result. Say so
    // explicitly instead of leaving a stale number under a fresh success message.
    if (reloads.length > 0) await Promise.all(reloads.map(fn => Promise.resolve().then(fn).catch(() => {})))
    return { ok: false, moved: null, changed: [], message: outcome.message }
  }

  let afterRows = arr(outcome.accounts)
  if (afterRows.length === 0 && reloads.length > 0) {
    await Promise.all(reloads.map(fn => Promise.resolve().then(fn).catch(() => {})))
    const reread = await gw('/accounts', { query: { realm: 'all' } })
    afterRows = arr(obj(obj(reread).data).accounts)
  } else if (reloads.length > 0) {
    await Promise.all(reloads.map(fn => Promise.resolve().then(fn).catch(() => {})))
  }

  const movement = creditMovement(opts.before, afterRows, uids)
  const label = creditDeltaLabel(movement)
  return {
    ok: true,
    moved: movement.total,
    changed: movement.changed,
    compared: movement.compared,
    message: label ? `积分已到账 ${label}` : '积分已刷新（余额无变化）',
  }
}

    // ===== src/client/02-css.js =====
// ---------------------------------------------------------------------------
// Stylesheet.
//
// Palette: the user-supplied 色彩配置, applied to THIS plugin's surface only —
// it never overrides the host's `--dsw-alias-*` tokens, so the rest of the GUI
// keeps its own theme. Contrast ratios below are the measured ones from that
// palette (WCAG AA for body text):
//
//   强调色 #4f46e5 5.81  成功色 #0d814b 4.55  警告色 #a56006 4.54
//   错误色 #ce3a30 4.54  主按钮字 #ffffff 6.29  主文字 #101828 16.39
//   次文字 #667085 4.59  边框 #e3e7ee 1.24
//
// The variables are declared on `.wbx-page`, which is the element HubPanel
// actually renders, and the dark variant keys off `data-wbx-theme` on that same
// element. A variable declared on a class no component applies would leave every
// `var(--wbx-*)` undefined, so the root selector and the components must agree.
// ---------------------------------------------------------------------------
const CSS = `
.wbx-page,.wbx-root{
  --wbx-accent:#4f46e5;--wbx-accent-2:#6366f1;
  --wbx-ok:#0d814b;--wbx-warn:#a56006;--wbx-bad:#ce3a30;--wbx-idle:#98a2b3;
  --wbx-on-accent:#ffffff;
  /* Filled surfaces (primary buttons, selected segments) always carry white text.
     They get their own fill so white stays legible in both themes instead of
     flipping to a dark label on the lighter dark-theme accent. */
  --wbx-accent-fill:#4f46e5;--wbx-on-fill:#ffffff;
  --wbx-surface-page:#f4f6f9;--wbx-surface-card:#ffffff;--wbx-surface-inset:#f7f9fc;
  --wbx-text:#101828;--wbx-text-2:#667085;
  --wbx-border:#e3e7ee;--wbx-border-strong:#c3ccdb;
}
.wbx-page[data-wbx-theme="dark"],.wbx-root[data-wbx-theme="dark"]{
  --wbx-accent:#8b93f8;--wbx-accent-2:#a5adfb;
  --wbx-ok:#3ddc97;--wbx-warn:#f0b357;--wbx-bad:#f0736a;--wbx-idle:#6b7688;
  --wbx-on-accent:#0d111a;
  --wbx-accent-fill:#4a4fd8;--wbx-on-fill:#ffffff;
  --wbx-surface-page:#0d111a;--wbx-surface-card:#151b26;--wbx-surface-inset:#1b2230;
  --wbx-text:#eef2f8;--wbx-text-2:#98a2b3;
  --wbx-border:#262e3d;--wbx-border-strong:#33405a;
}
.wbx-page *,.wbx-root *{box-sizing:border-box}
/* Form-control reset. :where() keeps this at zero extra specificity so a
   component rule such as .wbx-btn--primary can still set its own colour — a plain
   element-scoped reset selector outranked the single-class button rules and
   silently washed their white labels back to the inherited text colour. */
.wbx-page :where(button,input,select,textarea),
.wbx-root :where(button,input,select,textarea){font-family:inherit;color:inherit}

/* ---- page shell ---- */
.wbx-page{box-sizing:border-box;height:100%;display:flex;flex-direction:column;overflow:hidden;background:var(--wbx-surface-page);color:var(--wbx-text);font-size:13px;line-height:1.55;-webkit-font-smoothing:antialiased;min-width:0}
.wbx-head{flex:0 0 auto;display:flex;align-items:center;gap:10px 24px;flex-wrap:wrap;padding:14px 20px 10px;background:var(--wbx-surface-card)}
.wbx-brand{display:flex;align-items:center;gap:10px}
.wbx-head-mark{flex:0 0 auto;width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));border:1px solid color-mix(in srgb,var(--wbx-accent) 28%,var(--wbx-border));color:var(--wbx-accent)}
.wbx-head-title{margin:0;font-size:16px;font-weight:650;letter-spacing:0;color:var(--wbx-text)}
.wbx-picker{position:relative;display:flex;align-items:stretch;gap:4px;min-width:0;max-width:calc(100% - 160px);padding:3px;border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset)}
.wbx-sources{display:flex;flex-wrap:wrap;align-items:stretch;gap:2px;min-width:0}
.wbx-source,.wbx-more{flex:1 0 auto;min-height:28px;padding:4px 12px;border:0;border-radius:7px;background:transparent;color:var(--wbx-text-2);font-size:12px;line-height:1.4;font-weight:600;white-space:nowrap;cursor:pointer}
.wbx-more{display:flex;align-items:center;justify-content:center;gap:8px;flex:0 0 auto;font-weight:500}
.wbx-more span{width:6px;height:6px;transform:translateY(-2px) rotate(45deg);border:solid currentColor;border-width:0 1.5px 1.5px 0}
.wbx-more[aria-expanded="true"] span{transform:translateY(1px) rotate(225deg)}
.wbx-more:hover,.wbx-more[aria-expanded="true"],.wbx-channel-option:hover{background:var(--wbx-surface-card);color:var(--wbx-accent)}
.wbx-channel-options{position:absolute;top:calc(100% + 6px);left:-1px;z-index:10;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;padding:7px;width:min(426px,calc(100cqw - 208px));max-height:min(60vh,390px);overflow:auto;border-radius:12px;background:var(--wbx-surface-card);border:1px solid var(--wbx-border);box-shadow:0 10px 26px #10182820}
.wbx-channel-option{display:flex;align-items:center;justify-content:space-between;gap:5px;min-height:36px;text-align:left;padding:7px 11px;border:none;border-radius:7px;font-size:12.5px;background:none;cursor:pointer;overflow-wrap:anywhere}
.wbx-channel-option:hover{background:var(--wbx-surface-inset)}
.wbx-picker button:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:-2px}
.wbx-source:hover{color:var(--wbx-text);background:var(--wbx-surface-card)}
.wbx-source[aria-pressed="true"]{background:var(--wbx-accent-fill);color:var(--wbx-on-fill)}
.wbx-head-side{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-left:auto;min-width:0}
.wbx-tabs{flex:0 0 auto;display:flex;gap:2px;padding:0 20px;border-bottom:1px solid var(--wbx-border);background:var(--wbx-surface-card);overflow-x:auto;scrollbar-width:none}
.wbx-tabs::-webkit-scrollbar{display:none}
.wbx-tab{height:36px;padding:0 12px;border:none;background:none;color:var(--wbx-text-2);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.wbx-tab:hover{color:var(--wbx-text)}
.wbx-tab:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:-2px}
.wbx-tab[data-active="true"]{color:var(--wbx-accent);border-bottom-color:var(--wbx-accent);font-weight:600}
.wbx-tab:disabled{opacity:.45;cursor:not-allowed}
.wbx-tab-count{font-size:10.5px;font-variant-numeric:tabular-nums;padding:0 5px;border-radius:999px;background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-body{flex:1 1 auto;overflow:auto;min-height:0;padding:14px 20px 26px}
.wbx-page{container-type:inline-size}
@container (max-width: 760px){
  .wbx-head{gap:8px;padding:10px 12px 6px}
  .wbx-head-side{gap:4px}
  .wbx-picker{width:100%;max-width:100%;order:1}
  .wbx-sources{flex:1}
  .wbx-channel-options{width:100%}
  .wbx-source,.wbx-more{padding:5px 8px}
  .wbx-tabs{padding:0 6px}
  .wbx-tab{padding:0 10px}
  .wbx-body{padding:12px}
  .wbx-body .wbx-grid,.wbx-body .wbx-grid-wide{grid-template-columns:minmax(0,1fr)}
}
.wbx-stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.wbx-account-summary{display:flex;flex-direction:column;gap:8px;min-width:0;overflow-wrap:anywhere}
.wbx-account-summary+.wbx-account-summary{padding-top:12px;border-top:1px solid var(--wbx-border)}
.wbx-account-summary-line{overflow-wrap:anywhere;padding:5px 0}
.wbx-account-summary-line+.wbx-account-summary-line{border-top:1px solid var(--wbx-border);padding-top:12px}
.wbx-stats.wbx-trio{grid-template-columns:repeat(3,minmax(0,1fr))}
.wbx-channel-account{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px}
.wbx-channel-account>.wbx-row:last-child{grid-column:1/-1}
.wbx-deadlines{display:grid;gap:8px 14px;grid-template-columns:repeat(3,minmax(0,1fr))}
@container (max-width: 780px){
  .wbx-deadlines{grid-template-columns:minmax(0,1fr);gap:2px}
}
@container (max-width: 540px){
  .wbx-picker{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px}
  .wbx-sources{display:contents}
  .wbx-source,.wbx-more{white-space:normal;padding:5px 2px;overflow-wrap:anywhere}
  .wbx-picker:has(.wbx-source:nth-child(3):last-child){grid-template-columns:repeat(2,minmax(0,1fr))}
  .wbx-picker:has(.wbx-source:nth-child(4):last-child) .wbx-more{grid-column:span 2}
}
.wbx-page textarea.wbx-input{min-height:54px;padding:7px 9px;resize:vertical}

/* ---- cards ---- */
.wbx-card{border:1px solid var(--wbx-border);border-radius:13px;background:var(--wbx-surface-card);padding:12px 14px;display:flex;flex-direction:column;gap:10px;min-width:0}
.wbx-card-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}
.wbx-card-title{margin:0;font-size:13px;font-weight:600;color:var(--wbx-text)}
.wbx-card-side{margin-left:auto;display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.wbx-muted{margin:0;font-size:11.5px;color:var(--wbx-text-2);line-height:1.6}
.wbx-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
.wbx-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:0}
.wbx-row-end{margin-left:auto}
.wbx-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;min-width:0}
.wbx-grid-wide{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:12px;min-width:0}

/* ---- stats ---- */
.wbx-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:9px;min-width:0}
.wbx-stat{position:relative;overflow:hidden;border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-inset);padding:8px 11px 8px 13px;min-width:0}
.wbx-stat::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--wbx-idle);border-radius:0 3px 3px 0}
.wbx-stat[data-tone="ok"]::before{background:var(--wbx-ok)}
.wbx-stat[data-tone="warn"]::before{background:var(--wbx-warn)}
.wbx-stat[data-tone="bad"]::before{background:var(--wbx-bad)}
.wbx-stat[data-tone="idle"]::before{background:var(--wbx-idle)}
.wbx-stat-k{margin:0 0 2px;font-size:11px;color:var(--wbx-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wbx-stat-v{font-size:18px;font-weight:700;letter-spacing:-.015em;font-variant-numeric:tabular-nums;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--wbx-text)}
.wbx-stat-s{margin:2px 0 0;font-size:10.5px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

/* ---- controls ---- */
/* Controls carry the inset fill, not the card fill: a white button on a white
   card would be separated only by a 1.24 border and would read as flat. */
.wbx-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 11px;border-radius:8px;border:1px solid var(--wbx-border-strong);background:var(--wbx-surface-inset);color:var(--wbx-text);font-size:12.5px;line-height:1;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease,color .15s ease}
.wbx-btn:hover:not(:disabled){background:var(--wbx-surface-card);border-color:var(--wbx-accent)}
.wbx-btn:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-btn:disabled{opacity:.5;cursor:not-allowed}
.wbx-btn--primary{background:var(--wbx-accent-fill);border-color:var(--wbx-accent-fill);color:var(--wbx-on-fill);font-weight:600}
.wbx-btn--primary:hover:not(:disabled){background:color-mix(in srgb,var(--wbx-accent-fill) 88%,var(--wbx-text));border-color:var(--wbx-accent-fill)}
.wbx-btn--danger{color:var(--wbx-bad);border-color:color-mix(in srgb,var(--wbx-bad) 45%,var(--wbx-border))}
.wbx-btn--danger:hover:not(:disabled){background:color-mix(in srgb,var(--wbx-bad) 8%,var(--wbx-surface-card));border-color:var(--wbx-bad)}
.wbx-btn--quiet{background:transparent;border-color:transparent;color:var(--wbx-text-2)}
.wbx-btn--quiet:hover:not(:disabled){background:var(--wbx-surface-inset);color:var(--wbx-text);border-color:var(--wbx-border)}
.wbx-btn--mini{height:25px;padding:0 8px;font-size:11.5px;border-radius:7px}
/* A chosen option reads as selected, not as a disabled primary button: the
   active exit realm used to render as washed-out indigo at 50% opacity. */
.wbx-btn[data-selected="true"]{background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));border-color:var(--wbx-accent);color:var(--wbx-accent);font-weight:600;cursor:default}
.wbx-btn[data-selected="true"]:hover:not(:disabled){background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));border-color:var(--wbx-accent)}
.wbx-input,.wbx-select{height:30px;padding:0 9px;border-radius:8px;border:1px solid var(--wbx-border-strong);background:var(--wbx-surface-inset);color:var(--wbx-text);font-size:12.5px;min-width:0}
.wbx-input{width:100%}
.wbx-input::placeholder{color:var(--wbx-text-2);opacity:.9}
.wbx-input:focus,.wbx-select:focus{outline:2px solid var(--wbx-accent);outline-offset:1px;border-color:var(--wbx-accent)}
.wbx-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.wbx-field-label{font-size:11.5px;color:var(--wbx-text-2)}
.wbx-field-hint{font-size:10.5px;color:var(--wbx-text-2);line-height:1.45}
.wbx-search{max-width:240px}
.wbx-switch{position:relative;flex:0 0 auto;width:30px;height:17px;border-radius:999px;background:var(--wbx-border-strong);border:1px solid transparent;cursor:pointer;transition:background .16s ease;padding:0}
.wbx-switch::after{content:'';position:absolute;top:2px;left:2px;width:11px;height:11px;border-radius:50%;background:#fff;transition:transform .16s ease}
.wbx-switch[aria-checked="true"]{background:var(--wbx-accent)}
.wbx-switch[aria-checked="true"]::after{transform:translateX(13px)}
.wbx-switch:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-switchline{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;cursor:pointer;user-select:none;color:var(--wbx-text)}

/* ---- pills & chips ---- */
.wbx-pill{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;border:1px solid color-mix(in srgb,var(--wbx-ok) 35%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-ok) 9%,var(--wbx-surface-card));color:var(--wbx-text);white-space:nowrap}
.wbx-pill-dot{width:6px;height:6px;border-radius:50%;background:var(--wbx-ok);flex:0 0 auto}
.wbx-pill[data-tone="warn"]{border-color:color-mix(in srgb,var(--wbx-warn) 35%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 9%,var(--wbx-surface-card))}
.wbx-pill[data-tone="warn"] .wbx-pill-dot{background:var(--wbx-warn)}
.wbx-pill[data-tone="bad"]{border-color:color-mix(in srgb,var(--wbx-bad) 38%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-bad) 9%,var(--wbx-surface-card))}
.wbx-pill[data-tone="bad"] .wbx-pill-dot{background:var(--wbx-bad)}
.wbx-pill[data-tone="idle"]{border-color:var(--wbx-border);background:var(--wbx-surface-inset)}
.wbx-pill[data-tone="idle"] .wbx-pill-dot{background:var(--wbx-idle)}
/* "In progress" needs its own tone: without it an unmatched data-tone falls through
   to the base rule, which is the green success pill — a running install would read
   as a finished one. */
.wbx-pill[data-tone="accent"]{border-color:color-mix(in srgb,var(--wbx-accent) 38%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-accent) 9%,var(--wbx-surface-card))}
.wbx-pill[data-tone="accent"] .wbx-pill-dot{background:var(--wbx-accent)}
.wbx-chip{display:inline-flex;align-items:center;gap:4px;height:19px;padding:0 6px;border-radius:6px;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2);font-size:10.5px;font-weight:500;white-space:nowrap;font-variant-numeric:tabular-nums;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.wbx-chip[data-tone="ok"]{border-color:color-mix(in srgb,var(--wbx-ok) 32%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-ok) 8%,var(--wbx-surface-card));color:var(--wbx-ok)}
.wbx-chip[data-tone="warn"]{border-color:color-mix(in srgb,var(--wbx-warn) 32%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 8%,var(--wbx-surface-card));color:var(--wbx-warn)}
.wbx-chip[data-tone="bad"]{border-color:color-mix(in srgb,var(--wbx-bad) 32%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-bad) 8%,var(--wbx-surface-card));color:var(--wbx-bad)}
.wbx-chip[data-tone="accent"]{border-color:color-mix(in srgb,var(--wbx-accent) 32%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-accent) 8%,var(--wbx-surface-card));color:var(--wbx-accent)}

/* ---- notices ---- */
.wbx-notice{display:flex;gap:8px;align-items:flex-start;padding:8px 11px;border-radius:10px;border:1px solid color-mix(in srgb,var(--wbx-bad) 28%,var(--wbx-border));border-left:3px solid var(--wbx-bad);background:color-mix(in srgb,var(--wbx-bad) 6%,var(--wbx-surface-card));color:var(--wbx-text);font-size:12px;overflow-wrap:anywhere}
.wbx-notice[data-tone="ok"]{border-left-color:var(--wbx-ok);border-color:color-mix(in srgb,var(--wbx-ok) 28%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-ok) 6%,var(--wbx-surface-card))}
.wbx-notice[data-tone="warn"]{border-left-color:var(--wbx-warn);border-color:color-mix(in srgb,var(--wbx-warn) 28%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 7%,var(--wbx-surface-card))}
.wbx-notice[data-tone="info"]{border-left-color:var(--wbx-accent);border-color:color-mix(in srgb,var(--wbx-accent) 26%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-accent) 5%,var(--wbx-surface-card))}
.wbx-notice-text{flex:1;min-width:0}
.wbx-notice-x{flex:0 0 auto;width:20px;height:20px;border:0;border-radius:6px;background:transparent;color:var(--wbx-text-2);cursor:pointer;line-height:1;font-size:13px}
.wbx-notice-x:hover{background:var(--wbx-surface-inset);color:var(--wbx-text)}

/* ---- empty & loading ---- */
.wbx-empty{display:flex;align-items:center;justify-content:center;padding:20px 12px;border:1px dashed var(--wbx-border-strong);border-radius:11px;color:var(--wbx-text-2);font-size:12px;text-align:center;background:var(--wbx-surface-inset)}
.wbx-skel{height:13px;border-radius:6px;background:linear-gradient(90deg,var(--wbx-surface-inset) 0%,color-mix(in srgb,var(--wbx-accent) 7%,var(--wbx-surface-inset)) 50%,var(--wbx-surface-inset) 100%);background-size:400px 100%;animation:wbx-shimmer 1.4s linear infinite}
@keyframes wbx-shimmer{from{background-position:-200px 0}to{background-position:200px 0}}

/* ---- tables ---- */
.wbx-table-wrap{overflow-x:auto;border:1px solid var(--wbx-border);border-radius:11px;min-width:0;background:var(--wbx-surface-card)}
.wbx-table{width:100%;border-collapse:collapse;font-size:12px;min-width:520px}
.wbx-table th{padding:7px 10px;text-align:left;font-size:11px;font-weight:600;color:var(--wbx-text-2);background:var(--wbx-surface-inset);white-space:nowrap;position:sticky;top:0;z-index:1;border-bottom:1px solid var(--wbx-border)}
.wbx-table td{padding:6px 10px;border-top:1px solid var(--wbx-border);color:var(--wbx-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:230px}
.wbx-table tbody tr:hover{background:color-mix(in srgb,var(--wbx-accent) 4%,var(--wbx-surface-card))}
/* 模型调用 Key 的表格：密钥列用等宽字体并允许省略，操作列不换行、不撑宽。 */
.wbx-table--keys{min-width:840px}
.wbx-table--keys td:nth-child(3){font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
.wbx-table--keys td:last-child{width:1%;white-space:nowrap}
.wbx-table--keys td:last-child .wbx-row{flex-wrap:nowrap}
.wbx-num{text-align:right;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}

/* ---- account cards ---- */
.wbx-acct-list{display:flex;flex-direction:column;gap:7px}
.wbx-acct{display:flex;gap:11px;align-items:flex-start;padding:9px 11px;border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-card);min-width:0;transition:border-color .15s ease,background .15s ease}
.wbx-acct:hover{border-color:var(--wbx-border-strong);background:color-mix(in srgb,var(--wbx-accent) 3%,var(--wbx-surface-card))}
.wbx-acct[data-off="true"]{opacity:.62}
.wbx-acct-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.wbx-acct-title{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.wbx-acct-name{font-size:12.5px;font-weight:600;overflow-wrap:anywhere;color:var(--wbx-text)}
.wbx-acct-meta{margin:0;font-size:11.5px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.wbx-acct-chips{display:flex;gap:5px;flex-wrap:wrap}
.wbx-acct-side{display:flex;flex-direction:column;align-items:flex-end;gap:5px;flex:0 0 auto;max-width:44%}
.wbx-acct-actions{display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end}

/* ---- charts ---- */
.wbx-chart-wrap{min-width:0}
.wbx-chart{display:block;width:100%;height:auto;overflow:visible}
.wbx-gridline{stroke:var(--wbx-border);stroke-width:1}
.wbx-axis{fill:var(--wbx-text-2);font-size:10px;font-variant-numeric:tabular-nums}
.wbx-area{fill:color-mix(in srgb,var(--wbx-accent) 18%,transparent)}
.wbx-line{fill:none;stroke:var(--wbx-accent);stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round}
.wbx-line--alt{stroke:var(--wbx-accent-2);stroke-dasharray:4 3}
.wbx-bar{fill:var(--wbx-accent)}
.wbx-bar[data-tone="warn"]{fill:var(--wbx-warn)}
.wbx-bar[data-tone="bad"]{fill:var(--wbx-bad)}
.wbx-legend{display:flex;gap:10px;flex-wrap:wrap;font-size:10.5px;color:var(--wbx-text-2)}
.wbx-legend-i{display:inline-flex;align-items:center;gap:4px}
.wbx-swatch{width:9px;height:9px;border-radius:2px;display:inline-block;background:var(--wbx-accent)}
.wbx-swatch--alt{background:var(--wbx-accent-2)}

/* ---- log console ---- */
.wbx-logs{display:flex;flex-direction:column;gap:0;border:1px solid var(--wbx-border);border-radius:11px;overflow:hidden;background:var(--wbx-surface-inset);max-height:min(62vh,660px);overflow-y:auto}
.wbx-log{display:grid;grid-template-columns:118px 52px 88px 1fr;gap:8px;padding:3px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;border-top:1px solid var(--wbx-border);min-width:0}
.wbx-log:first-child{border-top:0}
.wbx-log-time{color:var(--wbx-text-2);font-variant-numeric:tabular-nums}
.wbx-log-level{font-weight:600;font-size:10.5px;color:var(--wbx-text-2)}
.wbx-log-level[data-level="ERROR"]{color:var(--wbx-bad)}
.wbx-log-level[data-level="WARN"]{color:var(--wbx-warn)}
.wbx-log-level[data-level="INFO"]{color:var(--wbx-ok)}
.wbx-log-tag{color:var(--wbx-text-2);overflow:hidden;text-overflow:ellipsis}
.wbx-log-msg{overflow-wrap:anywhere;white-space:pre-wrap;min-width:0;color:var(--wbx-text)}

/* ---- settings blocks ---- */
.wbx-kv{display:flex;gap:9px;align-items:baseline;flex-wrap:wrap;padding:5px 0;border-top:1px solid var(--wbx-border);font-size:12px;min-width:0}
.wbx-kv:first-child{border-top:0}
.wbx-kv-k{flex:0 0 auto;min-width:96px;font-size:11.5px;color:var(--wbx-text-2)}
.wbx-kv-v{flex:1 1 auto;min-width:0;color:var(--wbx-text);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.wbx-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;min-width:0}
.wbx-form-wide{grid-column:1/-1}

/* ---- sidebar icon ---- */
.wbx-icon{display:inline-flex;align-items:center;justify-content:center;width:100%;height:100%;color:currentColor}

/* ---- 总览：积分快照条 ---- */
/* Balances are a gateway snapshot, so the page states that up front and offers the
   one action that moves them, instead of leaving a stale number unexplained. */
.wbx-overview-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 13px;border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset);font-size:11.5px;color:var(--wbx-text-2);min-width:0}
.wbx-overview-bar-text{flex:1 1 320px;min-width:0;line-height:1.55}
.wbx-overview-bar-stamp{flex:0 0 auto;font-variant-numeric:tabular-nums;white-space:nowrap}
.wbx-overview-bar-stamp b{color:var(--wbx-text);font-weight:600}

/* ---- 总览：realm 卡片 ---- */
.wbx-realm-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;min-width:0}
.wbx-realm-card{display:flex;flex-direction:column;gap:14px;text-align:left;padding:14px 16px;border:1px solid var(--wbx-border);border-radius:13px;background:var(--wbx-surface-card);color:var(--wbx-text);font:inherit;cursor:pointer;min-width:0;transition:border-color .15s ease,box-shadow .15s ease,background .15s ease}
.wbx-realm-card:hover{border-color:var(--wbx-border-strong);box-shadow:0 1px 3px color-mix(in srgb,var(--wbx-text) 7%,transparent)}
.wbx-realm-card:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-realm-card[data-selected="true"]{border-color:var(--wbx-accent);box-shadow:0 0 0 1px var(--wbx-accent) inset}
.wbx-realm-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.wbx-realm-name{display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:7px;font-size:12px;font-weight:600;white-space:nowrap;border:1px solid transparent}
.wbx-realm-name[data-realm="intl"]{color:var(--wbx-accent);background:color-mix(in srgb,var(--wbx-accent) 9%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-accent) 30%,var(--wbx-border))}
.wbx-realm-name[data-realm="cn"]{color:var(--wbx-warn);background:color-mix(in srgb,var(--wbx-warn) 10%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-warn) 32%,var(--wbx-border))}
.wbx-realm-domain{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;color:var(--wbx-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.wbx-flag{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:6px;font-size:10.5px;font-weight:500;white-space:nowrap;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-flag[data-tone="ok"]{color:var(--wbx-ok);background:color-mix(in srgb,var(--wbx-ok) 8%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-ok) 30%,var(--wbx-border))}
.wbx-flag[data-tone="accent"]{color:var(--wbx-accent);background:color-mix(in srgb,var(--wbx-accent) 8%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-accent) 30%,var(--wbx-border))}
.wbx-realm-foot{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;min-width:0}
.wbx-realm-k{font-size:12px;color:var(--wbx-text-2)}
.wbx-realm-v{font-size:26px;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--wbx-ok);line-height:1}
.wbx-realm-of{font-size:12px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums}
.wbx-realm-sep{color:var(--wbx-border-strong)}
.wbx-realm-accts{font-size:12px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums}
.wbx-realm-accts b{color:var(--wbx-text);font-weight:600}
.wbx-realm-card--exit{cursor:default;gap:11px}
.wbx-realm-card--exit:hover{border-color:var(--wbx-border);box-shadow:none}
.wbx-realm-exit-k{font-size:12px;color:var(--wbx-text-2);margin-right:auto}
.wbx-exit-current{display:flex;align-items:center;gap:9px;font-size:22px;font-weight:700;letter-spacing:-.02em;color:var(--wbx-accent);line-height:1.2;overflow-wrap:anywhere}
.wbx-exit-dot{flex:0 0 auto;width:9px;height:9px;border-radius:50%;background:var(--wbx-accent)}
.wbx-exit-dot[data-realm="cn"]{background:var(--wbx-warn)}
.wbx-exit-btn{width:100%;height:34px;font-size:12.5px}

/* ---- 总览：指标行 ---- */
.wbx-metric-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:0;border:1px solid var(--wbx-border);border-radius:13px;background:var(--wbx-surface-card);overflow:hidden}
.wbx-metric-cell{padding:16px 20px;min-width:0;border-left:1px solid var(--wbx-border)}
.wbx-metric-cell:first-child{border-left:0}
.wbx-metric-k{margin:0 0 10px;font-size:12px;color:var(--wbx-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wbx-metric-v{font-size:30px;font-weight:700;letter-spacing:-.025em;font-variant-numeric:tabular-nums;line-height:1.1;color:var(--wbx-text);display:flex;align-items:baseline;gap:5px}
.wbx-metric-v[data-tone="ok"]{color:var(--wbx-ok)}
.wbx-metric-v[data-tone="warn"]{color:var(--wbx-warn)}
.wbx-metric-unit{font-size:13px;font-weight:500;color:var(--wbx-text-2);letter-spacing:0}
.wbx-metric-s{margin:6px 0 0;font-size:11.5px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums}

/* ---- 总览：分段控件与筛选条 ---- */
.wbx-segmented{display:inline-flex;padding:2px;gap:2px;border:1px solid var(--wbx-border);border-radius:8px;background:var(--wbx-surface-inset)}
.wbx-seg{min-width:34px;height:24px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--wbx-text-2);font:inherit;font-size:11.5px;font-variant-numeric:tabular-nums;cursor:pointer}
.wbx-seg:hover{color:var(--wbx-text)}
.wbx-seg:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:1px}
.wbx-seg[data-selected="true"]{background:var(--wbx-accent-fill);color:var(--wbx-on-fill);font-weight:600}
.wbx-filter-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-inset);min-width:0}
.wbx-filter-search{flex:1 1 220px;max-width:340px}
.wbx-req-total{color:var(--wbx-text);font-variant-numeric:tabular-nums}
.wbx-table--req{min-width:900px}

/* ---- 账号页：子标签 / 版本切换 ---- */
.wbx-subtabs{display:flex;align-items:center;gap:4px;padding-bottom:8px;border-bottom:1px solid var(--wbx-border);overflow-x:auto;scrollbar-width:none;min-width:0}
.wbx-subtabs::-webkit-scrollbar{display:none}
.wbx-subtab{height:28px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:var(--wbx-text-2);font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap}
.wbx-subtab:hover{background:var(--wbx-surface-inset);color:var(--wbx-text)}
.wbx-subtab:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:1px}
.wbx-subtab[data-active="true"]{background:color-mix(in srgb,var(--wbx-accent) 9%,var(--wbx-surface-card));color:var(--wbx-accent);font-weight:600}
.wbx-realm-switch{display:inline-flex;gap:6px;align-self:flex-start}
.wbx-realm-btn{height:30px;padding:0 14px;border-radius:8px;border:1px solid var(--wbx-border);background:var(--wbx-surface-card);color:var(--wbx-text-2);font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap}
.wbx-realm-btn:hover{border-color:var(--wbx-border-strong);color:var(--wbx-text)}
.wbx-realm-btn:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-realm-btn[data-selected="true"]{border-color:var(--wbx-warn);color:var(--wbx-warn);background:color-mix(in srgb,var(--wbx-warn) 7%,var(--wbx-surface-card));font-weight:600}

/* ---- 账号页：两行操作栏 ---- */
.wbx-action-rows{display:flex;flex-direction:column;gap:7px;padding:9px 11px;border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-inset);min-width:0}
.wbx-action-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.wbx-action-sep{width:1px;height:20px;background:var(--wbx-border-strong);margin:0 3px;flex:0 0 auto}
.wbx-group-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;padding:4px 2px 0;min-width:0}
.wbx-group-title{font-size:14px;font-weight:700;color:var(--wbx-text);display:inline-flex;align-items:baseline;gap:6px;flex-wrap:wrap}
.wbx-group-title .wbx-muted{font-weight:400}

/* ---- 账号页：表格 ----
   Auto layout, not fixed widths: a fixed layout assigned every column a pixel
   width, which left the account column only a few dozen pixels on a normal
   window, so its content wrapped into a tall cramped stack. Letting the browser
   size columns from content keeps each row as compact as the reference page, and
   the account column absorbs whatever space is left. */
.wbx-table--acct{table-layout:auto;min-width:960px}
.wbx-table--acct th,.wbx-table--acct td{padding:7px 9px;vertical-align:middle}
.wbx-table--acct td{white-space:nowrap;overflow:visible;max-width:none}
.wbx-td-check{width:34px;padding-left:11px !important;padding-right:0 !important}
.wbx-td-ver{width:1%;white-space:nowrap}
.wbx-td-account{min-width:230px;max-width:340px}
.wbx-td-state,.wbx-td-chips,.wbx-td-proxy,.wbx-td-weight,.wbx-td-credit,.wbx-td-num{width:1%;white-space:nowrap}
/* The operations column holds five buttons on its first line and the outbound
   identity plus Delete on its second. A percentage width shrank it to the
   narrowest cell, which stacked every button on its own line, so it gets an
   explicit floor wide enough for that first line. */
.wbx-td-ops{width:1%;min-width:304px;white-space:nowrap}
.wbx-acct-tr[data-off="true"]{opacity:.66}
.wbx-acct-tags{display:flex;flex-direction:column;gap:2px;align-items:flex-start}
.wbx-tag{display:inline-flex;align-items:center;height:17px;padding:0 5px;border-radius:4px;font-size:10px;font-weight:500;white-space:nowrap;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-tag[data-realm="cn"]{color:var(--wbx-warn);background:color-mix(in srgb,var(--wbx-warn) 9%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-warn) 30%,var(--wbx-border))}
.wbx-tag[data-realm="intl"]{color:var(--wbx-accent);background:color-mix(in srgb,var(--wbx-accent) 9%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-accent) 30%,var(--wbx-border))}
.wbx-acct-exp{margin:3px 0 0;font-size:10px;color:var(--wbx-text-2);white-space:nowrap}
.wbx-acct-body{display:flex;flex-direction:column;gap:2px;min-width:0;white-space:normal}
.wbx-acct-name-row{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;min-width:0}
.wbx-chip-soft{display:inline-flex;align-items:center;height:17px;padding:0 5px;border-radius:4px;font-size:10px;background:var(--wbx-surface-inset);border:1px solid var(--wbx-border);color:var(--wbx-text-2);white-space:nowrap;flex:0 0 auto}
.wbx-acct-name{font-size:12.5px;font-weight:600;color:var(--wbx-text);overflow-wrap:anywhere;min-width:0}
.wbx-acct-links{display:flex;gap:3px;align-items:center;flex-wrap:wrap}
.wbx-link-btn{border:1px solid var(--wbx-border);background:transparent;padding:0 5px;height:17px;color:var(--wbx-text-2);font:inherit;font-size:10px;line-height:1;cursor:pointer;border-radius:4px;white-space:nowrap;display:inline-flex;align-items:center}
.wbx-link-btn:hover{color:var(--wbx-accent);border-color:color-mix(in srgb,var(--wbx-accent) 40%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-accent) 6%,transparent)}
.wbx-link-btn:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:1px}
.wbx-acct-note{font-size:10px;color:var(--wbx-text-2);max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wbx-acct-meta{margin:0;font-size:10.5px;color:var(--wbx-text-2);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.wbx-acct-err{margin:0;font-size:10.5px;color:var(--wbx-warn);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;cursor:help}
.wbx-activity{display:inline-flex;align-items:center;height:21px;padding:0 8px;border-radius:5px;font-size:11px;font-weight:600;white-space:nowrap;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-activity[data-tone="ok"]{color:var(--wbx-ok);background:color-mix(in srgb,var(--wbx-ok) 8%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-ok) 28%,var(--wbx-border))}
.wbx-activity[data-tone="warn"]{color:var(--wbx-warn);background:color-mix(in srgb,var(--wbx-warn) 8%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-warn) 28%,var(--wbx-border))}
.wbx-activity[data-tone="bad"]{color:var(--wbx-bad);background:color-mix(in srgb,var(--wbx-bad) 8%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-bad) 28%,var(--wbx-border))}
.wbx-act-chips{display:flex;flex-direction:column;gap:2px;align-items:flex-start}
.wbx-mini-chip{display:inline-flex;align-items:center;height:17px;padding:0 6px;border-radius:4px;font-size:10px;white-space:nowrap;border:1px solid var(--wbx-border);background:var(--wbx-surface-card);color:var(--wbx-text-2)}
.wbx-mini-chip[data-tone="ok"]{color:var(--wbx-ok);border-color:color-mix(in srgb,var(--wbx-ok) 26%,var(--wbx-border))}
.wbx-mini-chip[data-tone="warn"]{color:var(--wbx-warn);border-color:color-mix(in srgb,var(--wbx-warn) 30%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 7%,var(--wbx-surface-card))}
.wbx-select--mini{height:26px;font-size:11px;padding:0 4px;border-radius:5px;width:auto;max-width:96px}
.wbx-input--mini{height:26px;font-size:11px;padding:0 4px;border-radius:5px;width:auto}
.wbx-weight{width:46px;text-align:center;font-variant-numeric:tabular-nums}
.wbx-credit-cell{display:flex;flex-direction:column;gap:2px;align-items:flex-start}
.wbx-credit-num{font-size:11.5px;font-variant-numeric:tabular-nums;white-space:nowrap}
.wbx-credit-num b{color:var(--wbx-ok);font-weight:600}
.wbx-credit-size{color:var(--wbx-text-2);font-size:10.5px}
.wbx-credit-sub{display:flex;align-items:center;gap:4px;flex-wrap:nowrap}

/* Operation buttons wrap into two rows inside one narrow column, so the row stays
   compact instead of growing a vertical stack of six buttons. */
/* Exactly two lines: five actions on the first, outbound identity + Delete on the
   second. nowrap is the point — wrapping produced one button per line. */
.wbx-acct-ops{display:flex;flex-wrap:nowrap;gap:4px;align-items:center}
.wbx-acct-ops--row2{margin-top:5px}
.wbx-acct-ops--row2 .wbx-muted{flex:0 0 auto;white-space:nowrap}
.wbx-identity{display:inline-flex;align-items:center;height:16px;padding:0 4px;border-radius:3px;font-size:9.5px;font-weight:600;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-identity[data-on="true"]{background:var(--wbx-accent-fill);border-color:var(--wbx-accent-fill);color:var(--wbx-on-fill)}
.wbx-cell-wrap{white-space:normal !important;max-width:420px !important;overflow-wrap:anywhere}

/* ---- 模态框 ---- */
.wbx-modal-backdrop{position:fixed;inset:0;background:color-mix(in srgb,var(--wbx-text) 34%,transparent);display:flex;align-items:center;justify-content:center;padding:24px;z-index:60}
.wbx-modal{width:min(560px,100%);max-height:82vh;overflow:auto;background:var(--wbx-surface-card);border:1px solid var(--wbx-border);border-radius:14px;padding:16px 18px;display:flex;flex-direction:column;gap:12px;box-shadow:0 12px 40px color-mix(in srgb,var(--wbx-text) 22%,transparent)}
.wbx-modal-title{margin:0;font-size:14px;font-weight:600;color:var(--wbx-text)}
.wbx-modal--wide{width:min(760px,100%)}
/* 模型调用 Key 的编辑弹窗：固定头尾、中间滚动的三段式。
   以前整个弹窗只有一个滚动容器：46 个模型 + 6 个账号把「保存」推到一屏之外，
   用户看不到按钮，以为保存不了。头尾固定后，按钮始终留在视口里。 */
.wbx-modal--keys{width:min(820px,100%);max-height:min(88vh,840px);padding:0;gap:0;overflow:hidden}
.wbx-keys-head{flex:0 0 auto;display:flex;align-items:flex-start;gap:10px;padding:14px 20px 11px;border-bottom:1px solid var(--wbx-border)}
.wbx-keys-head-text{flex:1 1 auto;min-width:0}
.wbx-keys-sub{margin:3px 0 0;font-size:11.5px;color:var(--wbx-text-2);line-height:1.55}
.wbx-keys-x{flex:0 0 auto;width:26px;height:26px;border:0;border-radius:7px;background:transparent;color:var(--wbx-text-2);font-size:16px;line-height:1;cursor:pointer}
.wbx-keys-x:hover{background:var(--wbx-surface-inset);color:var(--wbx-text)}
.wbx-keys-body{flex:1 1 auto;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:12px;padding:14px 20px 16px}
.wbx-keys-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px 14px;min-width:0}
.wbx-keys-row--3{grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(150px,auto);align-items:end}
.wbx-keys-toggle{display:flex;flex-direction:column;gap:4px;min-width:0}
.wbx-keys-toggle-body{display:flex;align-items:center;height:30px}
.wbx-keys-section{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;padding-top:2px}
.wbx-keys-section-title{font-size:12px;font-weight:600;color:var(--wbx-text)}
.wbx-keys-foot{flex:0 0 auto;display:flex;flex-direction:column;gap:8px;padding:11px 20px 12px;border-top:1px solid var(--wbx-border);background:var(--wbx-surface-inset)}
.wbx-keys-foot-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.wbx-keys-foot-hint{flex:1 1 220px;min-width:0}
@media (max-width:640px){
  .wbx-keys-row,.wbx-keys-row--3{grid-template-columns:minmax(0,1fr)}
}
/* 白名单选择器：标题 + 已选计数 + 右侧工具，下面一块限高的可滚动清单。 */
.wbx-pick{display:flex;flex-direction:column;gap:6px;min-width:0}
.wbx-pick-head{display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0}
.wbx-pick-title{font-size:12px;font-weight:600;color:var(--wbx-text)}
.wbx-pick-tools{margin-left:auto;display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}
.wbx-pick-tools .wbx-input{width:190px;height:26px;font-size:11.5px;padding:0 8px}
.wbx-whitelist{max-height:168px;overflow:auto;display:flex;flex-direction:column;gap:8px;padding:8px 10px;border:1px solid var(--wbx-border);border-radius:8px;background:var(--wbx-surface-inset)}
.wbx-whitelist-group{display:flex;flex-direction:column;gap:4px}
.wbx-whitelist-head{display:flex;align-items:center;gap:6px;font-size:11px}
.wbx-whitelist-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:4px 10px}
.wbx-whitelist-item{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--wbx-text);cursor:pointer;user-select:none;min-width:0}
.wbx-whitelist-item span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wbx-textarea{width:100%;height:auto;min-height:130px;padding:9px 10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.5;resize:vertical;border-radius:8px;border:1px solid var(--wbx-border-strong);background:var(--wbx-surface-inset);color:var(--wbx-text)}

/* ---- 网关模型页：页头 ---- */
.wbx-page-head{display:flex;align-items:flex-start;gap:16px;flex-wrap:wrap;justify-content:space-between;min-width:0}
.wbx-page-head-text{flex:1 1 320px;min-width:0}
.wbx-page-title{margin:0;font-size:20px;font-weight:700;letter-spacing:-.02em;color:var(--wbx-text);line-height:1.25}
.wbx-page-sub{margin:6px 0 0;font-size:12.5px;color:var(--wbx-text-2);line-height:1.6}
.wbx-page-hint{flex:0 0 auto;align-self:center;font-size:12px;color:var(--wbx-text-2);padding:5px 10px;border-radius:7px;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);white-space:nowrap}

/* ---- 网关模型清单 ---- */
.wbx-catalog-title{display:inline-flex;align-items:baseline;gap:5px;flex-wrap:wrap}
.wbx-catalog-realm{font-weight:600;color:var(--wbx-text)}
.wbx-catalog-count{font-weight:600;color:var(--wbx-text)}
.wbx-catalog-selected{font-weight:600;color:var(--wbx-accent)}
.wbx-catalog-lede{font-weight:400;max-width:56ch;line-height:1.5}
.wbx-filter-bar--plain{border:0;background:transparent;padding:0}
.wbx-catalog-note{margin:0;font-size:12px;color:var(--wbx-text-2);line-height:1.65}
.wbx-catalog-banner{display:flex;align-items:center;gap:8px;padding:9px 13px;border-radius:9px;border:1px solid color-mix(in srgb,var(--wbx-ok) 30%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-ok) 7%,var(--wbx-surface-card));color:var(--wbx-ok);font-size:12px;font-weight:600;min-width:0}
.wbx-catalog-banner-text{overflow-wrap:anywhere;font-weight:600}
.wbx-catalog-wrap{max-height:min(58vh,640px);overflow-y:auto}
.wbx-table--models{min-width:1080px}
.wbx-table--models tbody tr[data-off="true"] td:not(:first-child){opacity:.55}
.wbx-model-id{display:inline-flex;align-items:center;gap:8px;cursor:pointer;min-width:0}
.wbx-model-id input{cursor:pointer;flex:0 0 auto}
.wbx-model-id .wbx-mono{font-size:12px;font-weight:600;color:var(--wbx-text)}
.wbx-badge-soft{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:600;white-space:nowrap;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-badge-soft[data-tone="ok"]{color:var(--wbx-ok);background:color-mix(in srgb,var(--wbx-ok) 10%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-ok) 32%,var(--wbx-border))}
.wbx-badge-soft[data-tone="warn"]{color:var(--wbx-warn);background:color-mix(in srgb,var(--wbx-warn) 10%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-warn) 32%,var(--wbx-border))}
.wbx-badge-soft[data-tone="accent"]{color:var(--wbx-accent);background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));border-color:color-mix(in srgb,var(--wbx-accent) 32%,var(--wbx-border))}
.wbx-badge-soft[data-tone="idle"]{color:var(--wbx-text-2);background:var(--wbx-surface-inset)}
.wbx-cap-row{display:flex;gap:4px;flex-wrap:wrap;align-items:center}
.wbx-think{display:flex;flex-direction:column;gap:3px;min-width:0}
.wbx-think-note{font-size:10.5px;color:var(--wbx-text-2);white-space:nowrap}
.wbx-sample{display:flex;flex-direction:column;gap:3px;align-items:flex-start}
.wbx-sample-chip{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:6px;font-size:11px;font-variant-numeric:tabular-nums;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text);white-space:nowrap}
.wbx-exit-current--inline{font-size:13px;font-weight:600}

/* ---- 自动化页 ---- */
.wbx-auto-grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:11px;min-width:0}
.wbx-auto-grid-3{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:11px;min-width:0}
.wbx-auto-grid-3--tight{grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:9px}
.wbx-auto-grid-5{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:11px;min-width:0}
.wbx-auto-tile{border:1px solid var(--wbx-border);border-radius:12px;background:var(--wbx-surface-card);padding:13px 15px;display:flex;flex-direction:column;gap:6px;min-width:0;position:relative;overflow:hidden}
/* A tone-marked tile carries a 3px edge in its state colour, so 猫猫旅行状态 and
   the other status tiles read at a glance instead of only by the number's hue. */
.wbx-auto-tile[data-tone]::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--wbx-idle);border-radius:0 3px 3px 0}
.wbx-auto-tile[data-tone="ok"]::before{background:var(--wbx-ok)}
.wbx-auto-tile[data-tone="warn"]::before{background:var(--wbx-warn)}
.wbx-auto-tile[data-tone="accent"]::before{background:var(--wbx-accent)}
.wbx-auto-tile[data-tone] { padding-left: 17px }
.wbx-auto-tile-k{margin:0;font-size:11.5px;color:var(--wbx-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wbx-auto-tile-v{font-size:22px;font-weight:700;letter-spacing:-.02em;line-height:1.2;color:var(--wbx-text);overflow-wrap:anywhere}
.wbx-auto-tile-v[data-tone="ok"]{color:var(--wbx-ok)}
.wbx-auto-tile-v[data-tone="warn"]{color:var(--wbx-warn)}
.wbx-auto-tile-v[data-tone="accent"]{color:var(--wbx-accent)}
.wbx-auto-tile-s{margin:0;font-size:11px;color:var(--wbx-text-2);line-height:1.5}
.wbx-auto-slotline{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:11px 14px;border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset);font-size:12px;color:var(--wbx-text-2);min-width:0}
.wbx-auto-slotline b{color:var(--wbx-text);font-variant-numeric:tabular-nums}
.wbx-auto-done{color:var(--wbx-ok);font-weight:600;margin-left:auto;white-space:nowrap}
.wbx-auto-mini{display:flex;flex-direction:column;gap:3px;padding:9px 12px;border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset);min-width:0}
.wbx-auto-mini-k{font-size:11px;color:var(--wbx-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wbx-auto-mini-v{font-size:17px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--wbx-text)}
.wbx-auto-mini-v[data-tone="accent"]{color:var(--wbx-accent)}
.wbx-auto-mini-v[data-tone="warn"]{color:var(--wbx-warn)}
.wbx-table--tasks{min-width:860px}
.wbx-task-name{display:flex;flex-direction:column;gap:2px}
.wbx-task-name b{font-size:12.5px;color:var(--wbx-text);font-weight:600}
.wbx-task-name .wbx-mono{font-size:11px;color:var(--wbx-text-2)}
.wbx-reward{font-size:11.5px;font-weight:600;color:var(--wbx-accent);white-space:nowrap}
.wbx-auto-log-head{display:flex;align-items:center;gap:8px;margin-top:2px}
.wbx-auto-log-title{font-size:12px;font-weight:600;color:var(--wbx-text-2)}
.wbx-auto-log{border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset);padding:10px 12px;max-height:260px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.65;color:var(--wbx-text);white-space:pre-wrap;overflow-wrap:anywhere}
.wbx-auto-log--empty{color:var(--wbx-text-2);font-family:inherit;font-size:12px;white-space:normal}
.wbx-auto-log-line{padding:1px 0}

/* 每日任务 内的「国际版每日签到」子区块 */
.wbx-auto-sub{border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-inset);padding:13px 15px;display:flex;flex-direction:column;gap:11px;min-width:0}
.wbx-auto-sub-head{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap;justify-content:space-between;min-width:0}
.wbx-auto-sub-text{flex:1 1 320px;min-width:0}
.wbx-auto-sub-title{margin:0;font-size:13.5px;font-weight:600;color:var(--wbx-text)}
.wbx-auto-sub-sub{margin:4px 0 0;font-size:11.5px;color:var(--wbx-text-2);line-height:1.55}
.wbx-auto-sub-note{margin:0;font-size:11.5px;color:var(--wbx-text-2);line-height:1.6}
.wbx-auto-check{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:9px 11px;border:1px solid var(--wbx-border);border-radius:9px;background:var(--wbx-surface-card);cursor:pointer;user-select:none}
.wbx-auto-check input{cursor:pointer;flex:0 0 auto;width:15px;height:15px;accent-color:var(--wbx-accent-fill)}
.wbx-auto-check-title{font-size:12.5px;font-weight:600;color:var(--wbx-text)}
.wbx-auto-check-state{font-style:normal;font-size:11.5px;color:var(--wbx-text-2)}
.wbx-auto-check-state[data-on="true"]{color:var(--wbx-ok)}

/* ---- 更新页 ---- */
/* The version card is the one place a "have / want" pair is a sentence, not a
   table row: the two numbers are the whole message, so they get their own
   scale and an arrow between them. */
.wbx-update-pair{display:flex;align-items:center;gap:12px;flex-wrap:wrap;min-width:0;padding:11px 13px;border:1px solid var(--wbx-border);border-radius:11px;background:var(--wbx-surface-inset)}
.wbx-update-version{display:flex;flex-direction:column;gap:2px;min-width:0}
.wbx-update-version-k{font-size:10.5px;color:var(--wbx-text-2);letter-spacing:.02em}
.wbx-update-version-v{font-size:20px;font-weight:700;line-height:1.15;font-variant-numeric:tabular-nums;color:var(--wbx-text);overflow-wrap:anywhere}
.wbx-update-version-v[data-tone="accent"]{color:var(--wbx-accent)}
.wbx-update-version-v[data-tone="warn"]{color:var(--wbx-warn)}
.wbx-update-version-v[data-tone="idle"]{color:var(--wbx-text-2)}
.wbx-update-arrow{font-size:16px;color:var(--wbx-text-2);flex:0 0 auto}
.wbx-update-headline{margin:0;font-size:12px;color:var(--wbx-text-2);line-height:1.6}
/* Release notes are plain text (white-space:pre-wrap): the gateway's changelog
   is markdown and rendering it would need a parser this bundle does not ship. */
.wbx-update-notes{margin:0;padding:10px 12px;border:1px solid var(--wbx-border);border-radius:10px;background:var(--wbx-surface-inset);max-height:260px;overflow:auto;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;line-height:1.7;color:var(--wbx-text);white-space:pre-wrap;overflow-wrap:anywhere}
.wbx-update-link{font-size:12px;color:var(--wbx-accent);text-decoration:none;border-bottom:1px dashed color-mix(in srgb,var(--wbx-accent) 45%,transparent);overflow-wrap:anywhere}
.wbx-update-link:hover{border-bottom-style:solid}
.wbx-update-link:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-update-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px;min-width:0}
.wbx-update-row[data-current="true"]{background:color-mix(in srgb,var(--wbx-accent) 7%,var(--wbx-surface-card))}
.wbx-steps{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:5px;font-size:12px;color:var(--wbx-text-2);line-height:1.65}
.wbx-steps b{color:var(--wbx-text);font-weight:600}
.wbx-steps code,.wbx-mono-strong{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;color:var(--wbx-text)}
/* A header chip that is also a jump link: it must look like the chips beside it
   and still read as clickable, so it keeps the chip frame and only gains a
   pointer + hover outline. */
.wbx-chip-btn{cursor:pointer;font:inherit;font-size:11px;line-height:1.5;border:1px solid color-mix(in srgb,var(--wbx-warn) 42%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 8%,var(--wbx-surface-card));color:var(--wbx-warn);padding:1px 7px;border-radius:999px;white-space:nowrap}
.wbx-chip-btn:hover{background:color-mix(in srgb,var(--wbx-warn) 16%,var(--wbx-surface-card))}
.wbx-chip-btn:focus-visible{outline:2px solid var(--wbx-warn);outline-offset:2px}
/* The single global plugin-update entry in the header. Neutral at rest so it is
   always discoverable, tinted only to report an available update or a failure. */
.wbx-plugin-entry{display:inline-flex;align-items:center;gap:5px;cursor:pointer;font:inherit;font-size:11.5px;line-height:1.5;border:1px solid var(--wbx-border);background:var(--wbx-surface-inset);color:var(--wbx-text-2);padding:2px 9px;border-radius:999px;white-space:nowrap}
.wbx-plugin-entry:hover{background:var(--wbx-surface-card);border-color:var(--wbx-border-strong);color:var(--wbx-text)}
.wbx-plugin-entry:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:2px}
.wbx-plugin-entry[data-state="available"],.wbx-plugin-entry[data-state="active"]{border-color:color-mix(in srgb,var(--wbx-warn) 42%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-warn) 8%,var(--wbx-surface-card));color:var(--wbx-warn);font-weight:600}
.wbx-plugin-entry[data-state="available"]:hover,.wbx-plugin-entry[data-state="active"]:hover{background:color-mix(in srgb,var(--wbx-warn) 16%,var(--wbx-surface-card))}
.wbx-plugin-entry[data-state="current"]{border-color:color-mix(in srgb,var(--wbx-ok) 32%,var(--wbx-border));color:var(--wbx-ok)}
.wbx-plugin-entry[data-state="error"]{border-color:color-mix(in srgb,var(--wbx-bad) 38%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-bad) 7%,var(--wbx-surface-card));color:var(--wbx-bad)}
.wbx-plugin-entry[data-active="true"]{border-color:color-mix(in srgb,var(--wbx-accent) 55%,var(--wbx-border));background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));color:var(--wbx-accent)}
.wbx-channel{min-width:0}
.wbx-channel-model{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0;padding:2px 0;white-space:normal;overflow-wrap:anywhere}
.wbx-channel-compact .wbx-table{min-width:0}
.wbx-channel-compact td:first-child{white-space:normal;overflow-wrap:anywhere}
.wbx-table.wbx-channel-accounts{min-width:920px}
.wbx-channel-accounts td[data-col="账号"]{white-space:normal;overflow-wrap:anywhere}
.wbx-channel-accounts td[data-col="操作"]{min-width:155px;max-width:280px}
@container (max-width: 960px){
  .wbx-table.wbx-channel-accounts,.wbx-channel-accounts tbody{display:block;min-width:0}
  .wbx-channel-accounts thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .wbx-channel-accounts tbody tr{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;padding:13px}
  .wbx-channel-accounts tr+tr{border-top:1px solid var(--wbx-border)}
  .wbx-channel-accounts td[data-col]{display:flex;flex-direction:column;gap:3px;min-width:0;max-width:none;padding:0;border:0;white-space:normal;overflow-wrap:anywhere}
  .wbx-channel-accounts td::before{content:attr(data-col);color:var(--wbx-text-2);font-size:11px}
  .wbx-channel-accounts td[data-col="账号"]{order:-2;grid-column:span 2;font-size:13px}
  .wbx-channel-accounts td[data-col="状态"]{order:-1}
  .wbx-channel-accounts td[data-col="有效期"]{grid-column:span 2}
  .wbx-channel-accounts td[data-col="操作"]{grid-column:1/-1;flex-direction:row;align-items:center;gap:8px}
}
@container (max-width: 540px){
  .wbx-channel-accounts tbody tr{grid-template-columns:repeat(2,minmax(0,1fr));padding:11px;gap:9px}
  .wbx-channel-accounts td[data-col="账号"]{grid-column:1}
  .wbx-channel-accounts td[data-col="有效期"]{grid-column:span 1}
  .wbx-channel-accounts td[data-col="操作"]{padding-top:9px;border-top:1px solid var(--wbx-border)}
  .wbx-channel-accounts td[data-col="操作"]::before{display:none}
  .wbx-channel-compact .wbx-table :is(th,td){padding:6px 5px}
}
`

    // ===== src/client/03-ui.js =====
// ---------------------------------------------------------------------------
// Shared presentational components.
//
// Nothing here reads another plugin's DOM or stylesheet, and no component
// renders into document.body: everything is a normal React subtree.
// ---------------------------------------------------------------------------
function Style() {
  return h('style', null, CSS)
}

function Card(props) {
  const p = props || {}
  const head = p.title || p.side
    ? h('div', { className: 'wbx-card-head' },
        p.title ? h('h3', { className: 'wbx-card-title' }, p.title) : null,
        p.sub ? h('span', { className: 'wbx-muted' }, p.sub) : null,
        p.side ? h('div', { className: 'wbx-card-side' }, p.side) : null)
    : null
  return h('div', { className: cx('wbx-card', p.className) }, head, p.children)
}

function Stat(props) {
  const p = props || {}
  return h('div', { className: 'wbx-stat', 'data-tone': p.tone || undefined, title: p.title || undefined },
    h('p', { className: 'wbx-stat-k' }, p.label || ''),
    h('div', { className: 'wbx-stat-v' }, p.value === undefined || p.value === null ? '—' : p.value),
    p.sub ? h('p', { className: 'wbx-stat-s' }, p.sub) : null)
}

function Pill(props) {
  const p = props || {}
  return h('span', { className: 'wbx-pill', 'data-tone': p.tone || undefined, title: p.title || undefined },
    h('span', { className: 'wbx-pill-dot' }), p.children ?? p.text ?? '')
}

function Chip(props) {
  const p = props || {}
  return h('span', { className: 'wbx-chip', 'data-tone': p.tone || undefined, title: p.title || undefined },
    p.children ?? p.text ?? '')
}

function Empty(props) {
  return h('div', { className: 'wbx-empty' }, (props && props.children) || '暂无数据')
}

function Notice(props) {
  const p = props || {}
  if (!p.children) return null
  return h('div', { className: 'wbx-notice', 'data-tone': p.tone || undefined },
    h('div', { className: 'wbx-notice-text' }, p.children),
    p.onClose ? h('button', { className: 'wbx-notice-x', type: 'button', onClick: p.onClose, 'aria-label': '关闭' }, '×') : null)
}

function Btn(props) {
  const p = props || {}
  const variant = p.variant ? `wbx-btn--${p.variant}` : ''
  const size = p.mini ? 'wbx-btn--mini' : ''
  return h('button', {
    type: 'button',
    className: cx('wbx-btn', variant, size, p.className),
    disabled: p.disabled === true || p.busy === true,
    title: p.title || undefined,
    'data-selected': p.selected === true ? 'true' : undefined,
    'aria-pressed': p.selected === undefined ? undefined : (p.selected ? 'true' : 'false'),
    onClick: p.onClick,
    // A busy button says '…' by default. Where the work takes tens of seconds and has
    // named stages (installing a release), the caller passes `busyLabel` instead so
    // the button keeps telling the user what is happening rather than going blank.
  }, p.busy ? (p.busyLabel || '…') : p.children)
}

function Switch(props) {
  const p = props || {}
  return h('button', {
    type: 'button',
    role: 'switch',
    className: 'wbx-switch',
    'aria-checked': p.checked === true ? 'true' : 'false',
    'aria-label': p.label || undefined,
    disabled: p.disabled === true,
    onClick: p.onChange ? () => p.onChange(p.checked !== true) : undefined,
  })
}

function SwitchLine(props) {
  const p = props || {}
  return h('label', { className: 'wbx-switchline' },
    h(Switch, { checked: p.checked, onChange: p.onChange, disabled: p.disabled, label: p.children }),
    h('span', null, p.children))
}

function Field(props) {
  const p = props || {}
  return h('label', { className: cx('wbx-field', p.className) },
    h('span', { className: 'wbx-field-label' }, p.label || ''),
    h('input', {
      className: 'wbx-input',
      type: p.type || 'text',
      value: p.value === undefined || p.value === null ? '' : String(p.value),
      placeholder: p.placeholder || '',
      disabled: p.disabled === true,
      autoComplete: 'off',
      ref: p.inputRef || undefined,
      onChange: event => p.onChange && p.onChange(event.target.value),
    }),
    p.hint ? h('span', { className: 'wbx-field-hint' }, p.hint) : null)
}

function SelectField(props) {
  const p = props || {}
  const options = arr(p.options)
  return h('label', { className: cx('wbx-field', p.className) },
    h('span', { className: 'wbx-field-label' }, p.label || ''),
    h('select', {
      className: 'wbx-select',
      value: p.value === undefined || p.value === null ? '' : String(p.value),
      disabled: p.disabled === true,
      onChange: event => p.onChange && p.onChange(event.target.value),
    }, options.map(option => h('option', { key: str(option.value), value: str(option.value) }, str(option.label)))),
    p.hint ? h('span', { className: 'wbx-field-hint' }, p.hint) : null)
}

function KV(props) {
  const p = props || {}
  return h('div', { className: 'wbx-kv' },
    h('span', { className: 'wbx-kv-k' }, p.k || ''),
    h('span', { className: 'wbx-kv-v' }, p.v === undefined || p.v === null ? '—' : p.v))
}

function Skeleton(props) {
  const rows = num(props && props.rows) || 3
  const items = []
  for (let i = 0; i < rows; i += 1) {
    items.push(h('div', { key: i, className: 'wbx-skel', style: { width: `${92 - i * 14}%` } }))
  }
  return h('div', { className: 'wbx-stack' }, items)
}

// ---------------------------------------------------------------------------
// Charts — inline SVG, no dependency
// ---------------------------------------------------------------------------

/**
 * Area/line chart over a numeric series.
 *
 * `series` is `[{ key, label, className, values: number[] }]`; `labels` supplies
 * the x captions. Values are scaled to the maxima across all series so two
 * series stay comparable.
 */
function LineChart(props) {
  const p = props || {}
  const series = arr(p.series).filter(item => arr(item.values).length > 0)
  if (series.length === 0) return h(Empty, null, p.emptyText || '该区间没有数据')

  const width = 640
  const height = num(p.height) || 150
  const padL = 44
  const padR = 10
  const padT = 8
  const padB = 20
  const plotW = width - padL - padR
  const plotH = height - padT - padB

  const count = series.reduce((max, item) => Math.max(max, arr(item.values).length), 0)
  const maxValue = series.reduce(
    (max, item) => Math.max(max, ...arr(item.values).map(num), 0),
    0,
  )
  const scale = maxValue > 0 ? maxValue : 1

  const xOf = index => (count <= 1 ? padL : padL + (index / (count - 1)) * plotW)
  const yOf = value => padT + plotH - (num(value) / scale) * plotH

  const children = []
  // horizontal gridlines + y labels
  for (let i = 0; i <= 3; i += 1) {
    const y = padT + (i / 3) * plotH
    children.push(h('line', { key: `g${i}`, className: 'wbx-gridline', x1: padL, y1: y, x2: width - padR, y2: y }))
    children.push(h('text', {
      key: `t${i}`, className: 'wbx-axis', x: padL - 6, y: y + 3, textAnchor: 'end',
    }, fmtCompact((1 - i / 3) * scale)))
  }

  // series paths
  series.forEach((item, seriesIndex) => {
    const values = arr(item.values)
    const points = values.map((value, index) => `${xOf(index).toFixed(1)},${yOf(value).toFixed(1)}`).join(' ')
    if (seriesIndex === 0) {
      const area = `M${padL.toFixed(1)},${(padT + plotH).toFixed(1)} L${points.replace(/ /g, ' L')} L${(padL + plotW).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      children.push(h('path', { key: 'area', className: 'wbx-area', d: area }))
    }
    children.push(h('polyline', {
      key: `p${seriesIndex}`,
      className: cx('wbx-line', item.className),
      points,
    }))
  })

  // x captions: first, middle, last
  const labels = arr(p.labels)
  if (labels.length > 0) {
    const positions = count <= 1 ? [0] : [0, Math.floor((count - 1) / 2), count - 1]
    positions.forEach(index => {
      const label = str(labels[index])
      if (!label) return
      children.push(h('text', {
        key: `x${index}`,
        className: 'wbx-axis',
        x: xOf(index),
        y: height - 5,
        textAnchor: index === 0 ? 'start' : (index === count - 1 ? 'end' : 'middle'),
      }, label))
    })
  }

  const legend = series.length > 1 || p.legend
    ? h('div', { className: 'wbx-legend' }, series.map((item, index) =>
        h('span', { key: index, className: 'wbx-legend-i' },
          h('span', { className: cx('wbx-swatch', item.className === 'wbx-line--alt' ? 'wbx-swatch--alt' : '') }),
          str(item.label))))
    : null

  return h('div', { className: 'wbx-chart-wrap' },
    h('svg', { className: 'wbx-chart', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': p.ariaLabel || '趋势图' }, children),
    legend)
}

/** Vertical bars, one per value; used for hourly buckets and distribution. */
function BarChart(props) {
  const p = props || {}
  const values = arr(p.values).map(num)
  if (values.length === 0) return h(Empty, null, p.emptyText || '该区间没有数据')

  const width = 640
  const height = num(p.height) || 120
  const padT = 6
  const padB = 18
  const plotH = height - padT - padB
  const maxValue = Math.max(...values, 0) || 1
  const slot = width / values.length
  const barW = Math.max(1, Math.min(18, slot - 2))

  const children = []
  values.forEach((value, index) => {
    const barH = (value / maxValue) * plotH
    const tone = p.toneOf ? p.toneOf(value, index) : undefined
    children.push(h('rect', {
      key: index,
      className: 'wbx-bar',
      'data-tone': tone,
      x: (index * slot + (slot - barW) / 2).toFixed(2),
      y: (padT + plotH - barH).toFixed(2),
      width: barW.toFixed(2),
      height: Math.max(barH, value > 0 ? 1 : 0).toFixed(2),
      rx: 1.5,
    }))
  })

  const labels = arr(p.labels)
  if (labels.length > 0) {
    const positions = [0, Math.floor((values.length - 1) / 2), values.length - 1]
    positions.forEach(index => {
      const label = str(labels[index])
      if (!label) return
      children.push(h('text', {
        key: `l${index}`,
        className: 'wbx-axis',
        x: index * slot + slot / 2,
        y: height - 4,
        textAnchor: index === 0 ? 'start' : (index === values.length - 1 ? 'end' : 'middle'),
      }, label))
    })
  }

  return h('svg', { className: 'wbx-chart', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': p.ariaLabel || '分布图' }, children)
}

/** Horizontal proportion bar, for "N of M" rows. */
function RatioBar(props) {
  const p = props || {}
  const ratio = Math.max(0, Math.min(1, num(p.ratio)))
  return h('div', {
    style: {
      height: '6px', borderRadius: '999px', background: 'var(--wbx-surface-inset)',
      overflow: 'hidden', minWidth: '40px', flex: '1 1 auto',
    },
  }, h('div', {
    style: {
      height: '100%', width: `${(ratio * 100).toFixed(1)}%`,
      background: p.tone === 'bad' ? 'var(--wbx-bad)' : (p.tone === 'warn' ? 'var(--wbx-warn)' : 'var(--wbx-accent)'),
      borderRadius: '999px',
    },
  }))
}

// ---------------------------------------------------------------------------
// async data hook
// ---------------------------------------------------------------------------

/**
 * Poll one loader, keeping the previous value visible while a refresh runs.
 *
 * `intervalMs = 0` loads once. The timer is owned by the effect, so unmounting
 * the card stops it; a generation counter drops results from a stale run so a
 * slow first response cannot overwrite a fresh one.
 */
function useLoader(loader, deps, intervalMs, enabled = true) {
  const [state, setState] = React.useState({ data: null, error: '', loading: true })
  const generation = React.useRef(0)

  const run = React.useCallback(async () => {
    generation.current += 1
    const mine = generation.current
    setState(prev => ({ ...prev, loading: true }))
    try {
      const value = await loader()
      if (mine !== generation.current) return
      setState({ data: value, error: '', loading: false })
    } catch (error) {
      if (mine !== generation.current) return
      setState(prev => ({ data: prev.data, error: errText(error), loading: false }))
    }
  }, deps || [])

  React.useEffect(() => {
    if (!enabled) return
    void run()
    const id = intervalMs ? setInterval(run, intervalMs) : null
    return () => {
      generation.current += 1
      if (id !== null) clearInterval(id)
    }
  }, [run, intervalMs, enabled])

  return { ...state, reload: run }
}

    // ===== src/client/04-gateway.js =====
// 网关模块：网关模型清单（目录 / 能力 / 思考档位 / 在售倍率 / 勾选）、
// 出站 TLS 指纹、定价服务、模型别名、代理出口槽。
//
// 本页不展示也不修改网关的默认出口：在视图里的版本由「总览」的版本卡片决定
// （shared realmView），这里只继承。模型目录来自 `GET /v1/models?realm=…`——
// 网关的 `_key_ok()` 认面板会话，所以面板不需要持有 API Key；目录是只读元数据，
// Host 的 allow-list 只对这一个 `/v1/…` 路径开口，聊天/图像/视频仍被拒绝。

const GATEWAY_REALMS = [
  { id: 'intl', label: '国际版' },
  { id: 'cn', label: '国内版' },
]

/** Human label for a realm id, used where only a name is needed. */
function realmName(realm) {
  const found = GATEWAY_REALMS.find(item => item.id === str(realm))
  return found ? found.label : (str(realm) || '未知版本')
}

/** Cap the number of models the catalog can show, so a runaway list cannot lock the page. */
const CATALOG_MAX_ROWS = 400

/** `1000000` → `1M`, `192000` → `192K`, `64000` → `64K`. */
function fmtWindow(value) {
  const n = num(value)
  if (!n) return '—'
  const k = Math.round(n / 1000)
  return k >= 1000 ? `${(k / 1000).toLocaleString(LOCALE, { maximumFractionDigits: 1 })}M` : `${k}K`
}

/**
 * Parse a catalogue `credits` string into a number, or null.
 *
 * The upstream writes this field loosely. Alongside the expected `x0.11` it also
 * ships `x0.34 credits` and `x1.33 credits` — the trailing word is part of the
 * value, not decoration. Treating the whole string as a number made
 * `Number('1.33 credits')` NaN, and the old badge then printed that raw string:
 * the multiplier silently disappeared for exactly the models whose entry was
 * wordier, which is the one thing this column exists to show.
 *
 * Returns null when there is no usable number, so the caller shows '—' instead of
 * inventing a price.
 */
function parseCredits(value) {
  const raw = str(value).trim()
  if (!raw) return null
  // First number in the string: covers `x0.11`, `x0.34 credits`, `0.11`, `×1.33`.
  const match = raw.match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const parsed = Number(match[0])
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * Turn the catalog's `credits` field into a badge.
 *
 * `value` is carried alongside the text so callers can compare multipliers across
 * realms and across refreshes without re-parsing the display string.
 */
function creditsBadge(credits) {
  const raw = str(credits).trim()
  if (!raw) return { kind: 'none', text: '—', value: null }
  const value = parseCredits(raw)
  if (value === null) {
    return { kind: 'unknown', text: raw, value: null, title: `上游返回的倍率不是数字：${raw}` }
  }
  if (value === 0) return { kind: 'free', text: '限时免费 0.00x', value: 0 }
  return { kind: 'ratio', text: `${value.toFixed(2)}x`, value }
}

/** Capability badges derived from the several spellings the catalog uses. */
function modelCaps(model) {
  const m = obj(model)
  const caps = obj(m.capabilities)
  const abilities = obj(m.abilities)
  const modalities = arr(m.input_modalities).map(str)

  const vision = m.supports_vision === true
    || m.vision === true
    || m.multimodal === true
    || caps.vision === true
    || abilities.vision === true
    || modalities.includes('image')
  const tools = m.supports_tool_calls === true
    || caps.tool_calls === true
    || abilities.functionCall === true
    || abilities.function_call === true
  const reasoning = m.supports_reasoning === true
    || caps.reasoning === true
    || abilities.reasoning === true
    || arr(m.reasoning_efforts).length > 0
    || Boolean(str(m.reasoning_fixed_effort))

  const out = []
  if (vision) out.push({ key: 'vision', label: '视觉', tone: 'ok' })
  else if (str(m.vision_note)) out.push({ key: 'visionNote', label: '文本 (实测无视觉)', tone: 'warn', title: str(m.vision_note) })
  else out.push({ key: 'text', label: '文本', tone: 'idle' })
  if (tools) out.push({ key: 'tools', label: '工具', tone: 'ok' })
  if (reasoning) out.push({ key: 'reasoning', label: '推理', tone: 'accent' })
  return out
}

/** Reasoning-level summary: the levels offered and whether thinking can be turned off. */
function modelReasoning(model) {
  const m = obj(model)
  const efforts = arr(m.reasoning_efforts).map(str).filter(Boolean)
  if (efforts.length === 0 && !str(m.reasoning_fixed_effort)) {
    return { efforts: [], note: '', canDisable: true, isReasoning: false }
  }
  const isReasoning = true
  const canDisable = m.reasoning_can_disable !== false && m.always_reasoning !== true
  const fallback = str(m.reasoning_fixed_effort) || str(m.reasoning_default_effort)
  const note = canDisable
    ? (fallback ? `默认 ${fallback}` : '可关闭思考')
    : `默认 ${fallback || (efforts[0] || '—')} · 不可关闭思考`
  return { efforts, note, canDisable, isReasoning }
}

function modelSamples(model) {
  const m = obj(model)
  const out = []
  if (m.temperature !== null && m.temperature !== undefined) out.push(`温度 ${str(m.temperature)}`)
  if (m.top_p !== null && m.top_p !== undefined) out.push(`top_p ${str(m.top_p)}`)
  return out
}

/** The green banner that says where the catalog came from. */
function catalogSourceText(catalog) {
  const meta = obj(catalog)
  if (!meta.source) return '数据来源：未知（网关未提供来源信息）'
  const at = num(meta.fetched_at) ? fmtTime(meta.fetched_at) : '—'
  if (meta.source === 'remote' || meta.source === 'endpoint') {
    return `✓ 当前为通过 API 获取的最新数据 · 刷新时间 ${at} · 来源 上游 API`
  }
  if (meta.source === 'codearts') return `✓ 当前为 CodeArts 模型目录 · 刷新时间 ${at}`
  if (meta.source === 'cache' || meta.source === 'file') return `当前为桌面客户端缓存文件 · 文件时间 ${at}`
  return `当前为内置快照 · 重新检查时间 ${at}`
}

function GatewayModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000

  const [query, setQuery] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [selection, setSelection] = React.useState(null)
  const [savingSelection, setSavingSelection] = React.useState(false)
  const saveTimer = React.useRef(null)

  const status = useLoader(fetchStatus, [], pollMs * 2)
  const realmInfo = useLoader(async () => (await gwData('/realm')).payload, [], pollMs * 4)
  const settings = useLoader(async () => (await gwData('/settings')).payload, [], pollMs * 4)
  const slots = useLoader(async () => (await gwData('/proxy/slots')).payload, [], pollMs * 4)
  const pricing = useLoader(async () => (await gwData('/pricing')).payload, [], pollMs * 6)
  const selectionState = useLoader(async () => (await gwData('/agents/model-selection')).payload, [], 0)

  const defaultRealm = str(realmInfo.data && realmInfo.data.current)
    || str(obj(obj(obj(status.data).gateway).health).realm)
    || 'intl'
  // The realm follows 总览: whichever realm card is active there decides the
  // catalog shown here. Falling back to the gateway's default exit only covers the
  // moment before that selection has been made.
  const realm = str(p.realmView) || defaultRealm

  const catalog = useLoader(async () => {
    const result = await gwData('/v1/models', { query: { realm } })
    if (!result.ok) throw new Error(result.error || '模型清单读取失败')
    return {
      models: arr(result.payload.data).slice(0, CATALOG_MAX_ROWS),
      meta: obj(result.payload.catalog),
    }
  }, [realm], 0)

  // Selection is global (not per realm) and three-state: the gateway stores
  // `None` (never saved → everything counts as selected), `[]` (explicitly none)
  // or a list. Seed the local draft from that once.
  React.useEffect(() => {
    if (selection !== null) return
    if (!selectionState.data) return
    const configured = selectionState.data.configured === true
    setSelection(configured ? new Set(arr(selectionState.data.selected_models).map(str)) : null)
  }, [selectionState.data, selection])

  const models = arr(catalog.data && catalog.data.models)
  const meta = obj(catalog.data && catalog.data.meta)
  const health = obj(obj(obj(status.data).gateway).health)
  const outbound = obj(health.outbound_tls)
  const aliases = obj(settings.data && settings.data.model_aliases)
  const aliasEntries = Object.keys(aliases).map(key => ({ from: key, to: str(aliases[key]) }))
  const slotRows = arr(slots.data && slots.data.slots)

  /** `null` draft means "never configured" → every model counts as selected. */
  const isSelected = React.useCallback(
    id => (selection === null ? true : selection.has(id)),
    [selection],
  )

  const selectedCount = selection === null ? models.length : models.filter(m => selection.has(str(m.id))).length

  const visible = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return models
    return models.filter(model => {
      const m = obj(model)
      const caps = modelCaps(m).map(item => item.label).join(' ')
      const hay = [str(m.id), str(m.name), str(m.description), str(m.vendor), caps].join(' ').toLowerCase()
      return hay.includes(needle)
    })
  }, [models, query])

  async function persistSelection(nextSet) {
    setSelection(nextSet)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    // Coalesce a burst of clicks into one write; the gateway stores a plain list.
    saveTimer.current = setTimeout(async () => {
      setSavingSelection(true)
      try {
        const list = [...nextSet].sort()
        const result = await gwAction('/agents/model-selection', { models: list })
        if (!result.ok) throw new Error(result.message)
        setNotice({ tone: 'ok', text: `已保存模型勾选：${list.length} 个` })
      } catch (error) {
        setNotice({ tone: 'bad', text: `保存模型勾选失败：${errText(error)}` })
        void selectionState.reload()
      } finally {
        setSavingSelection(false)
      }
    }, 350)
  }

  React.useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
  }, [])

  function toggleModel(id) {
    const base = selection === null ? new Set(models.map(m => str(m.id))) : new Set(selection)
    if (base.has(id)) base.delete(id)
    else base.add(id)
    void persistSelection(base)
  }

  function bulkSelection(kind) {
    if (kind === 'all') return persistSelection(new Set(models.map(m => str(m.id))))
    if (kind === 'none') return persistSelection(new Set())
    if (kind === 'invert') {
      const base = selection === null ? new Set(models.map(m => str(m.id))) : new Set(selection)
      const next = new Set()
      for (const m of models) {
        const id = str(m.id)
        if (!base.has(id)) next.add(id)
      }
      return persistSelection(next)
    }
    return undefined
  }

  async function refreshCatalog() {
    setBusy('refresh-catalog')
    setNotice(null)
    try {
      const result = await gwAction('/catalog/refresh', { realm })
      setNotice(actionNotice('刷新模型清单', result))
      await catalog.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `刷新模型清单失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function run(label, path, body, reloads) {
    setBusy(label)
    setNotice(null)
    try {
      const result = await gwAction(path, body)
      setNotice(actionNotice(label, result))
      if (result.ok) await Promise.all((reloads || []).map(fn => fn()))
    } catch (error) {
      setNotice({ tone: 'bad', text: `${label}失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  return h('div', { className: 'wbx-stack' },
    // ---- page header ----
    // This page does not report or switch the gateway's exit region: the realm in
    // view is chosen on 总览 and inherited here, so the catalog below always
    // matches the realm card selected there.
    h('div', { className: 'wbx-page-head' },
      h('div', { className: 'wbx-page-head-text' },
        h('h2', { className: 'wbx-page-title' }, '网关模型'),
        h('p', { className: 'wbx-page-sub' }, '当前出口的模型目录、能力、思考档位与在售倍率。')),
      h('span', { className: 'wbx-page-hint' },
        `当前跟随「总览」的版本选择：${realmName(realm)}`),
    ),

    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    catalog.error ? h(Notice, { tone: 'bad' }, catalog.error) : null,

    // ---- the catalog card ----
    h(Card, {
      title: h('span', { className: 'wbx-catalog-title' },
        '网关模型清单',
        h('span', { className: 'wbx-catalog-realm' }, `（${realmName(realm)}）`),
        h('span', { className: 'wbx-catalog-count' }, `（共 ${fmtInt(models.length)} 个）`),
        h('span', { className: 'wbx-catalog-selected' }, `· 已选 ${fmtInt(selectedCount)}`)),
      side: h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, onClick: () => bulkSelection('all'), disabled: savingSelection }, '全选'),
        h(Btn, { mini: true, onClick: () => bulkSelection('none'), disabled: savingSelection }, '全不选'),
        h(Btn, { mini: true, onClick: () => bulkSelection('invert'), disabled: savingSelection }, '反选'),
        h('span', { className: 'wbx-muted wbx-catalog-lede' },
          '展示当前视图下官方对话大模型、上下文容量、推理/视觉能力、思考控制、默认采样参数及在售倍率'),
        h(Btn, { mini: true, busy: busy === 'refresh-catalog', onClick: refreshCatalog }, '刷新模型清单')),
    },
      h('div', { className: 'wbx-filter-bar wbx-filter-bar--plain' },
        h('input', {
          className: 'wbx-input wbx-filter-search',
          placeholder: '搜索模型 ID、名称或能力',
          value: query,
          onChange: event => setQuery(event.target.value),
        }),
        query ? h(Btn, { mini: true, onClick: () => setQuery('') }, '清除筛选') : null,
        h('span', { className: 'wbx-row-end' }),
        query ? h('span', { className: 'wbx-muted' }, `显示 ${fmtInt(visible.length)} / ${fmtInt(models.length)} 个模型`) : null,
      ),

      h('p', { className: 'wbx-catalog-note' },
        '只有勾选的模型才会写入 DSH 等客户端（一键配置）；默认全部勾选，可用表头「全选 / 全不选 / 反选」批量调整，改完请重新一键配置并重启客户端。'),

      h('div', { className: 'wbx-catalog-banner' },
        h('span', { className: 'wbx-catalog-banner-text' }, catalogSourceText(meta))),

      catalog.loading && models.length === 0 ? h(Skeleton, { rows: 5 }) : null,
      !catalog.loading && models.length === 0
        ? h(Empty, null, '暂无可用模型；点「刷新模型清单」向上游重新获取')
        : null,
      models.length > 0 && visible.length === 0
        ? h(Empty, null, '没有符合当前条件的模型')
        : null,

      visible.length > 0
        ? h('div', { className: 'wbx-table-wrap wbx-catalog-wrap' },
            h('table', { className: 'wbx-table wbx-table--models' },
              h('thead', null, h('tr', null,
                h('th', null, '模型 ID'),
                h('th', null, '名称'),
                h('th', null, '消费倍率 / 优惠'),
                h('th', null, '模型能力'),
                h('th', { className: 'wbx-num' }, '上下文窗口'),
                h('th', { className: 'wbx-num' }, '最大输出'),
                h('th', null, '思考档位'),
                h('th', null, '默认采样参数'))),
              h('tbody', null, visible.map((model, index) => {
                const m = obj(model)
                const id = str(m.id) || `model-${index}`
                const checked = isSelected(id)
                const badge = creditsBadge(m.credits)
                const caps = modelCaps(m)
                const reasoning = modelReasoning(m)
                const samples = modelSamples(m)
                return h('tr', { key: id, 'data-off': checked ? 'false' : 'true' },
                  h('td', null,
                    h('label', { className: 'wbx-model-id' },
                      h('input', {
                        type: 'checkbox',
                        checked,
                        'aria-label': `勾选 ${id}`,
                        onChange: () => toggleModel(id),
                      }),
                      h('span', { className: 'wbx-mono' }, id))),
                  h('td', { title: str(m.description) },
                    str(m.name) || '—',
                    m.is_default === true ? h('span', { className: 'wbx-mini-chip', 'data-tone': 'ok' }, '默认') : null),
                  h('td', null,
                    badge.kind === 'free'
                      ? h('span', { className: 'wbx-badge-soft', 'data-tone': 'ok' }, badge.text)
                      : badge.kind === 'ratio'
                        ? h('span', { className: 'wbx-badge-soft' }, badge.text)
                        : h('span', { className: 'wbx-muted' }, badge.text)),
                  h('td', null,
                    h('div', { className: 'wbx-cap-row' }, caps.map(cap =>
                      h('span', {
                        key: cap.key,
                        className: 'wbx-badge-soft',
                        'data-tone': cap.tone,
                        title: cap.title || undefined,
                      }, cap.label)))),
                  h('td', { className: 'wbx-num' },
                    h('b', null, fmtWindow(m.context_length || (arr(m.context_windows)[0])))),
                  h('td', { className: 'wbx-num' },
                    m.max_output_tokens ? h('b', null, fmtWindow(m.max_output_tokens)) : '—'),
                  h('td', null,
                    reasoning.isReasoning
                      ? h('div', { className: 'wbx-think' },
                          h('div', { className: 'wbx-cap-row' },
                            reasoning.efforts.slice(0, 5).map(level =>
                              h('span', {
                                key: level,
                                className: 'wbx-badge-soft',
                                'data-tone': 'accent',
                                title: `思考档位 ${level}`,
                              }, level))),
                          h('span', { className: 'wbx-think-note' }, reasoning.note))
                      : h('span', { className: 'wbx-muted' }, '—')),
                  h('td', null,
                    samples.length > 0
                      ? h('div', { className: 'wbx-sample' }, samples.map(item =>
                          h('span', { key: item, className: 'wbx-sample-chip' }, item)))
                      : h('span', { className: 'wbx-muted' }, '—')))
              }))))
        : null,
    ),

    // ---- secondary gateway surfaces ----
    h('div', { className: 'wbx-grid' },
      h(Card, { title: '出站 TLS 指纹' },
        h(KV, { k: '请求模式', v: str(outbound.requested_mode) || '—' }),
        h(KV, { k: '实际路线', v: str(outbound.last_route) || '—' }),
        h(KV, { k: '桥状态', v: str(outbound.bridge_state) || '—' }),
        h(KV, { k: '回退原因', v: str(outbound.last_fallback_reason) || '无' }),
        h('p', { className: 'wbx-muted' }, '要走 Go/uTLS 桥需在网关环境变量设 WB_TLS_FINGERPRINT=node；auto 会在桥不可用时回退 Python/OpenSSL。'),
      ),

      h(Card, { title: '定价服务' },
        pricing.error ? h(Notice, { tone: 'bad' }, pricing.error) : null,
        h(KV, { k: '总开关', v: pricing.data && pricing.data.master_enabled ? '已启用' : '未启用' }),
        h(KV, { k: '运行中', v: pricing.data && pricing.data.running ? '是' : '否' }),
        h(KV, { k: '策略数', v: fmtInt(pricing.data && pricing.data.policies) }),
        h(KV, { k: '模型数', v: fmtInt(pricing.data && pricing.data.models) }),
        h('div', { className: 'wbx-row' },
          h(Btn, { mini: true, busy: busy === '刷新定价', onClick: () => run('刷新定价', '/pricing/refresh', {}, [pricing.reload]) }, '刷新定价')),
      ),

      h(Card, { title: '模型别名', sub: settings.data && settings.data.model_aliases_enabled ? '开关已开启' : '开关关闭：别名不生效' },
        h('div', { className: 'wbx-row' },
          h(SwitchLine, {
            checked: settings.data ? settings.data.model_aliases_enabled === true : false,
            disabled: busy === '切换别名开关' || !settings.data,
            onChange: value => run('切换别名开关', '/settings/save', { model_aliases_enabled: value }, [settings.reload]),
          }, '启用模型别名')),
        aliasEntries.length === 0
          ? h(Empty, null, '尚未配置任何别名')
          : h('div', { className: 'wbx-table-wrap' },
              h('table', { className: 'wbx-table' },
                h('thead', null, h('tr', null, h('th', null, '别名（对外）'), h('th', null, '实际模型 ID'))),
                h('tbody', null, aliasEntries.map(entry =>
                  h('tr', { key: entry.from },
                    h('td', { className: 'wbx-mono' }, entry.from),
                    h('td', { className: 'wbx-mono' }, entry.to || '—')))))),
      ),
    ),

    h(Card, { title: '代理出口槽', sub: '账号可绑定独立出口' },
      slots.error ? h(Notice, { tone: 'bad' }, slots.error) : null,
      !slots.loading && slotRows.length === 0
        ? h(Empty, null, '尚未配置代理槽')
        : slotRows.length === 0
          ? h(Skeleton, { rows: 2 })
          : h('div', { className: 'wbx-table-wrap' },
              h('table', { className: 'wbx-table' },
                h('thead', null, h('tr', null,
                  h('th', null, '名称'), h('th', null, '地址'), h('th', null, '账号'), h('th', { className: 'wbx-num' }, '绑定数'))),
                h('tbody', null, slotRows.map((row, index) => {
                  const item = obj(row)
                  const label = str(item.label) || str(item.name) || str(item.id) || `槽 ${index + 1}`
                  return h('tr', { key: label },
                    h('td', null, label),
                    h('td', { className: 'wbx-mono', title: str(item.url) || str(item.proxy) }, str(item.url) || str(item.proxy) || '—'),
                    h('td', null, str(item.username) || (item.password ? '有认证' : '无认证')),
                    h('td', { className: 'wbx-num' }, fmtInt(item.bound)))
                })))),
    ),
  )
}

    // ===== src/client/04-overview.js =====
// ---------------------------------------------------------------------------
// 总览
//
// One screen for the two upstream realms. Clicking either realm card switches
// the view: the three metric cells and the request list below then describe that
// realm only.
//
// Per-realm numbers come from `/usage/analytics?realm=…`.summary.all_time — the
// same source the gateway's own dashboard reads: `requests` is the call count,
// `errors` counts non-success rows, `credit` is what was burned and `cost_cny`
// its estimated value. `/usage/recent?realm=…` is likewise realm-scoped and
// reports an exact `total`, so the list resets to page 1 when the realm changes.
// ---------------------------------------------------------------------------

const REALM_META = {
  intl: { label: '国际版', suffix: 'Global' },
  cn: { label: '国内版', suffix: 'China' },
}

function realmLabel(realm) {
  const meta = REALM_META[str(realm)]
  return meta ? `${meta.label} (${meta.suffix})` : (str(realm) || '未知版本')
}

function realmShort(realm) {
  const meta = REALM_META[str(realm)]
  return meta ? meta.label : (str(realm) || '未知版本')
}

/** Fold one realm's accounts and keys into the numbers its card shows. */
function realmSummary(realm, accounts, apiKeys) {
  const rows = arr(accounts).filter(row => str(obj(row).realm) === realm)
  let remainReady = 0
  let remainAll = 0
  let ready = 0
  let total = 0
  let domain = ''
  for (const row of rows) {
    const account = obj(row)
    total += 1
    if (!domain && str(account.domain)) domain = str(account.domain)
    const remain = Number(obj(account.credits).remain)
    if (!Number.isFinite(remain)) continue
    remainAll += remain
    if (accountState(account).tone === 'ok') {
      remainReady += remain
      ready += 1
    }
  }
  // A key with no realm restriction serves every realm.
  const keys = arr(apiKeys)
    .filter(entry => obj(entry).enabled !== false)
    .filter(entry => {
      const keyRealm = str(obj(entry).realm)
      return keyRealm === realm || keyRealm === '' || keyRealm === 'all'
    })
  return {
    realm,
    total,
    ready,
    remainReady,
    remainAll,
    domain: domain || '—',
    keys: keys.length,
  }
}

function OverviewModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000

  /** '' means "follow the gateway's default exit"; shared with 网关, which reads the
   *  same value to decide which model catalog to show. */
  const view = str(p.realmView)
  const setView = p.setRealmView || (() => {})
  const [page, setPage] = React.useState(1)
  /** The request list opens at 10 rows; the segmented control offers more. */
  const [limit, setLimit] = React.useState(10)
  const [outcome, setOutcome] = React.useState('')
  const [accountFilter, setAccountFilter] = React.useState('')
  const [modelFilter, setModelFilter] = React.useState('')
  const [keyFilter, setKeyFilter] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')

  const status = useLoader(fetchStatus, [], pollMs * 2)
  const realmInfo = useLoader(async () => (await gwData('/realm')).payload, [], pollMs * 4)
  const accounts = useLoader(async () => (await gwData('/accounts', { query: { realm: 'all' } })).payload, [], pollMs * 3)
  const settings = useLoader(async () => (await gwData('/settings')).payload, [], pollMs * 6)
  const analytics = useLoader(async () => {
    const [intl, cn] = await Promise.all([
      gwData('/usage/analytics', { query: { realm: 'intl' } }),
      gwData('/usage/analytics', { query: { realm: 'cn' } }),
    ])
    return { intl: intl.payload, cn: cn.payload }
  }, [], pollMs * 3)

  const defaultRealm = str(realmInfo.data && realmInfo.data.current)
    || str(obj(obj(status.data).gateway).health).realm
    || 'intl'
  const activeRealm = view || defaultRealm
  /** The exit the button offers: the opposite of the *default*, not of the view. */
  const exitTarget = defaultRealm === 'cn' ? 'intl' : 'cn'

  const recent = useLoader(async () => {
    const query = { realm: activeRealm, limit, page }
    if (outcome) query.outcome = outcome
    if (accountFilter) query.account = accountFilter
    if (modelFilter) query.model = modelFilter
    if (keyFilter) query.key = keyFilter
    return (await gwData('/usage/recent', { query })).payload
  }, [activeRealm, limit, page, outcome, accountFilter, modelFilter, keyFilter], 0)

  // Page N of one realm means nothing to the other, so switching resets the list.
  React.useEffect(() => {
    setPage(1)
    setAccountFilter('')
    setModelFilter('')
    setKeyFilter('')
  }, [activeRealm])

  const apiKeys = arr(settings.data && settings.data.api_keys)
  const accountRows = arr(accounts.data && accounts.data.accounts)
  const summaries = {
    intl: realmSummary('intl', accountRows, apiKeys),
    cn: realmSummary('cn', accountRows, apiKeys),
  }

  const nicknameOf = React.useMemo(() => {
    const map = new Map()
    for (const row of accountRows) {
      const account = obj(row)
      if (str(account.uid)) map.set(str(account.uid), str(account.nickname) || str(account.uid).slice(0, 8))
    }
    return map
  }, [accountRows])

  const activeAnalytics = obj(analytics.data && analytics.data[activeRealm])
  const summary = obj(obj(activeAnalytics.summary).all_time)
  const rate = num(activeAnalytics.usd_cny) > 0 ? num(activeAnalytics.usd_cny) : 7.1
  const requests = num(summary.requests)
  const errors = num(summary.errors)
  const successRate = requests > 0 ? Math.max(0, (requests - errors) / requests) : null
  const costCny = num(summary.cost_cny)
  const costUsd = rate > 0 ? costCny / rate : null

  const pageRows = arr(recent.data && recent.data.rows)
  const totalRows = num(recent.data && recent.data.total)
  const totalPages = num(recent.data && recent.data.total_pages) || 1
  const totalExact = recent.data ? recent.data.total_exact !== false : true
  const scanned = recent.data ? recent.data.scanned : null

  // The gateway's account/model filters run server-side, but a free-text search
  // has no server counterpart, so it narrows the page in the browser.
  const visibleRows = React.useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (!needle) return pageRows
    return pageRows.filter(row => {
      const item = obj(row)
      const name = nicknameOf.get(str(item.account)) || ''
      const hay = [str(item.model), str(item.account), name, str(item.key_name), str(item.key)].join(' ').toLowerCase()
      return hay.includes(needle)
    })
  }, [pageRows, search, nicknameOf])

  const accountOptions = React.useMemo(
    () => summaries[activeRealm] ? accountRows
      .filter(row => str(obj(row).realm) === activeRealm)
      .map(row => ({ uid: str(obj(row).uid), name: str(obj(row).nickname) || str(obj(row).uid).slice(0, 8) }))
      .filter(item => item.uid) : [],
    [accountRows, activeRealm, summaries],
  )

  const modelOptions = React.useMemo(() => {
    const models = new Set()
    for (const row of pageRows) if (str(obj(row).model)) models.add(str(obj(row).model))
    return [...models].sort()
  }, [pageRows])

  // `/usage/recent?key=` matches the row's `key` field, which is the masked key
  // id — not `key_name`. The dropdown must therefore submit the id and may only
  // *display* the readable name.
  const keyOptions = React.useMemo(() => {
    const seen = new Map()
    for (const row of pageRows) {
      const item = obj(row)
      const id = str(item.key)
      if (!id || seen.has(id)) continue
      seen.set(id, str(item.key_name) || id)
    }
    return [...seen.entries()].map(([id, label]) => ({ id, label }))
  }, [pageRows])

  async function act(label, path, body) {
    setBusy(label)
    setNotice(null)
    try {
      const result = await gwAction(path, body)
      setNotice(actionNotice(label, result))
      if (result.ok) await Promise.all([realmInfo.reload(), status.reload()])
    } catch (error) {
      setNotice({ tone: 'bad', text: `${label}失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /**
   * Re-read every account's balance.
   *
   * The realm cards below sum `credits.remain` out of `/accounts`, which serves the
   * snapshot the gateway last took. Nothing on this page writes a balance, so a
   * number here only moves when something asks for a refresh — this button is that
   * ask, and it reports what actually changed.
   */
  async function refreshAllCredits() {
    const uids = accountRows.map(row => str(obj(row).uid)).filter(Boolean)
    if (uids.length === 0) {
      setNotice({ tone: 'warn', text: '网关没有返回任何账号' })
      return
    }
    setBusy('刷新积分')
    setNotice(null)
    try {
      const before = creditSnapshot(accountRows)
      const outcome = await refreshCredits(uids)
      if (!outcome.ok) {
        setNotice({ tone: outcome.busy ? 'warn' : 'bad', text: outcome.message })
        return
      }
      const movement = creditMovement(before, outcome.accounts, uids)
      const label = creditDeltaLabel(movement)
      await Promise.all([accounts.reload(), status.reload()])
      setNotice({
        tone: 'ok',
        text: label
          ? `已刷新 ${uids.length} 个账号的积分：${label}`
          : `已刷新 ${uids.length} 个账号的积分（余额无变化）`,
      })
    } catch (error) {
      setNotice({ tone: 'bad', text: `刷新积分失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /**
   * Choose a realm: switch the gateway's default exit AND the view.
   *
   * The exit is server-side state, so the local view only moves once the gateway
   * accepted the switch; otherwise the two would disagree and the 网关默认出口
   * panel would contradict the highlighted card.
   */
  async function selectRealm(realm) {
    if (realm === defaultRealm) {
      setView(realm)
      return
    }
    setBusy(`切换出口 ${realm}`)
    setNotice(null)
    try {
      const result = await gwAction('/realm', { realm })
      if (!result.ok) {
        setNotice({ tone: 'bad', text: `切换默认出口失败：${result.message}` })
        return
      }
      setView(realm)
      setNotice({ tone: 'ok', text: `默认出口已切换到${realmShort(realm)}` })
      await Promise.all([realmInfo.reload(), status.reload(), analytics.reload()])
    } catch (error) {
      setNotice({ tone: 'bad', text: `切换默认出口失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  function clearFilters() {
    setOutcome('')
    setAccountFilter('')
    setModelFilter('')
    setKeyFilter('')
    setSearch('')
    setPage(1)
  }

  const filtersActive = Boolean(outcome || accountFilter || modelFilter || keyFilter || search)
  const gateway = obj(obj(status.data).gateway)
  const activeInfo = summaries[activeRealm]

  /** One clickable realm card. Choosing a realm is what switches the gateway's
   *  default exit — the card is the exit selector, not just a view filter — so the
   *  "网关默认出口" panel below always agrees with the card that is highlighted. */
  function realmCard(realm) {
    const info = summaries[realm]
    const selected = realm === activeRealm
    const isDefault = realm === defaultRealm
    return h('button', {
      key: realm,
      type: 'button',
      className: 'wbx-realm-card',
      'data-selected': selected ? 'true' : 'false',
      'aria-pressed': selected ? 'true' : 'false',
      title: selected ? '当前视图与默认出口' : `切换默认出口到${realmShort(realm)}并查看其请求`,
      'aria-busy': busy === `切换出口 ${realm}`,
      onClick: () => selectRealm(realm),
    },
      h('div', { className: 'wbx-realm-head' },
        h('span', { className: 'wbx-realm-name', 'data-realm': realm }, realmLabel(realm)),
        h('span', { className: 'wbx-realm-domain' }, info.domain),
        isDefault ? h('span', { className: 'wbx-flag', 'data-tone': 'ok' }, '默认出口') : null,
        selected ? h('span', { className: 'wbx-flag', 'data-tone': 'accent' }, '当前视图') : null,
      ),
      h('div', { className: 'wbx-realm-foot' },
        h('span', { className: 'wbx-realm-k' }, '可用'),
        h('span', { className: 'wbx-realm-v' }, fmtCredits(info.remainReady)),
        h('span', { className: 'wbx-realm-of' }, `/ ${fmtCredits(info.remainAll)} 总积分`),
        h('span', { className: 'wbx-realm-sep' }, '·'),
        h('span', { className: 'wbx-realm-accts' },
          h('b', null, `${fmtInt(info.ready)}/${fmtInt(info.total)}`), ' 账号'),
        h('span', { className: 'wbx-flag', 'data-tone': 'accent' }, `${fmtInt(info.keys)} 个 Key`),
      ),
    )
  }

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    gateway.reachable === false
      ? h(Notice, { tone: 'bad' },
          `网关离线：${str(gateway.error) || '端口未监听。'}请在「设置 → 网关进程」启动，或检查网关地址。`)
      : null,

    h('div', { className: 'wbx-overview-bar' },
      h('span', { className: 'wbx-overview-bar-text' },
        '账号积分是网关快照，签到 / 任务只会改动上游余额，本页不会自己变；',
        '每次签到或任务动作都会自动刷新所涉账号，也可在这里手动刷新全部。'),
      h('span', { className: 'wbx-overview-bar-stamp' },
        '快照于 ', h('b', null, creditSnapshotStamp(creditSnapshot(accountRows)) || '—')),
      h(Btn, {
        mini: true,
        busy: busy === '刷新积分',
        title: '向网关为全部账号重新读取一次积分余额',
        onClick: refreshAllCredits,
      }, '刷新积分')),

    h('div', { className: 'wbx-realm-cards' },
      realmCard('intl'),
      realmCard('cn'),

      h('div', { className: 'wbx-realm-card wbx-realm-card--exit' },
        h('div', { className: 'wbx-realm-head' },
          h('span', { className: 'wbx-realm-exit-k' }, '网关默认出口'),
          h('span', { className: 'wbx-flag', 'data-tone': 'ok' }, `${fmtInt(activeInfo ? activeInfo.keys : 0)} 个 Key 生效`),
        ),
        h('div', { className: 'wbx-exit-current' },
          h('span', { className: 'wbx-exit-dot', 'data-realm': defaultRealm }),
          realmLabel(defaultRealm)),
        h(Btn, {
          mini: true,
          className: 'wbx-exit-btn',
          busy: busy === `切换出口 ${exitTarget}`,
          onClick: () => selectRealm(exitTarget),
        }, `切换默认出口为【${realmShort(exitTarget)}】`),
        h('p', { className: 'wbx-muted' }, '切换只影响后续调度；已在飞行中的请求不受影响。'),
      ),
    ),

    h('div', { className: 'wbx-metric-row' },
      h('div', { className: 'wbx-metric-cell' },
        h('p', { className: 'wbx-metric-k' }, `网关调用量（${realmShort(activeRealm)}）`),
        h('div', { className: 'wbx-metric-v' }, fmtInt(requests), h('span', { className: 'wbx-metric-unit' }, '次')),
      ),
      h('div', { className: 'wbx-metric-cell' },
        h('p', { className: 'wbx-metric-k' }, `积分消耗（${realmShort(activeRealm)}）`),
        h('div', { className: 'wbx-metric-v' }, fmtCredits(summary.credit), h('span', { className: 'wbx-metric-unit' }, '积分')),
        costCny > 0
          ? h('p', { className: 'wbx-metric-s' },
              `估算价值：¥${costCny.toLocaleString(LOCALE, { maximumFractionDigits: 2 })} / $${num(costUsd).toLocaleString(LOCALE, { maximumFractionDigits: 2 })}`)
          : null,
      ),
      h('div', { className: 'wbx-metric-cell' },
        h('p', { className: 'wbx-metric-k' }, `请求成功率（${realmShort(activeRealm)}）`),
        h('div', {
          className: 'wbx-metric-v',
          'data-tone': successRate === null ? undefined : (successRate < 0.9 ? 'warn' : 'ok'),
        }, successRate === null ? '—' : fmtPct(successRate)),
        errors > 0 ? h('p', { className: 'wbx-metric-s' }, `${fmtInt(errors)} 次未成功`) : null,
      ),
    ),

    h(Card, {
      title: '请求列表',
      sub: h('span', null,
        `（${realmShort(activeRealm)}）`,
        h('b', { className: 'wbx-req-total' },
          totalExact ? `第 ${fmtInt(page)} 页 / 共 ${fmtInt(totalRows)} 条` : `已扫描 ${fmtInt(scanned)} 行 · 命中 ${fmtInt(totalRows)} 条`)),
      side: h('div', { className: 'wbx-row' },
        h('span', { className: 'wbx-muted' }, '显示条数：'),
        h('div', { className: 'wbx-segmented' },
          [10, 20, 50, 100].map(size => h('button', {
            key: size,
            type: 'button',
            className: 'wbx-seg',
            'data-selected': limit === size ? 'true' : 'false',
            'aria-pressed': limit === size ? 'true' : 'false',
            onClick: () => { setLimit(size); setPage(1) },
          }, String(size)))),
        h(Btn, { mini: true, busy: recent.loading, onClick: () => recent.reload() }, '刷新')),
    },
      h('div', { className: 'wbx-filter-bar' },
        h('input', {
          className: 'wbx-input wbx-filter-search',
          placeholder: '搜索模型、账号或 API Key',
          value: search,
          onChange: event => setSearch(event.target.value),
        }),
        h('select', {
          className: 'wbx-select',
          value: outcome,
          onChange: event => { setOutcome(event.target.value); setPage(1) },
        },
          h('option', { value: '' }, '全部结果'),
          h('option', { value: 'completed' }, '成功'),
          h('option', { value: 'failed' }, '失败'),
          h('option', { value: 'upstream_aborted' }, '上游中断'),
          h('option', { value: 'client_aborted' }, '客户端取消')),
        h('select', {
          className: 'wbx-select',
          value: accountFilter,
          onChange: event => { setAccountFilter(event.target.value); setPage(1) },
        },
          h('option', { value: '' }, '全部账号'),
          accountOptions.map(item => h('option', { key: item.uid, value: item.uid }, item.name))),
        h('select', {
          className: 'wbx-select',
          value: modelFilter,
          onChange: event => { setModelFilter(event.target.value); setPage(1) },
        },
          h('option', { value: '' }, '全部模型'),
          modelOptions.map(value => h('option', { key: value, value }, value))),
        h('select', {
          className: 'wbx-select',
          value: keyFilter,
          onChange: event => { setKeyFilter(event.target.value); setPage(1) },
        },
          h('option', { value: '' }, '全部 Key'),
          keyOptions.map(item => h('option', { key: item.id, value: item.id }, item.label))),
        h('span', { className: 'wbx-muted' }, `当前页 ${visibleRows.length} 条`),
        filtersActive
          ? h(Btn, { mini: true, variant: 'quiet', onClick: clearFilters }, '清除筛选')
          : null,
      ),

      recent.error ? h(Notice, { tone: 'bad' }, recent.error) : null,
      recent.loading && pageRows.length === 0 ? h(Skeleton, { rows: 5 }) : null,
      !recent.loading && totalRows === 0
        ? h(Empty, null, `${realmShort(activeRealm)}还没有请求记录`)
        : pageRows.length > 0 && visibleRows.length === 0
          ? h(Empty, null, '本页没有匹配的请求；试试清除筛选或翻页')
          : null,

      visibleRows.length > 0
        ? h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table wbx-table--req' },
              h('thead', null, h('tr', null,
                h('th', null, '时间'), h('th', null, '模型'), h('th', null, '账号'),
                h('th', null, 'Key'), h('th', null, '出口'), h('th', { className: 'wbx-num' }, '入/出'),
                h('th', { className: 'wbx-num' }, '缓存'), h('th', { className: 'wbx-num' }, '积分'),
                h('th', { className: 'wbx-num' }, '耗时'), h('th', null, '结果'))),
              h('tbody', null, visibleRows.map((row, index) => {
                const item = obj(row)
                const accountName = nicknameOf.get(str(item.account)) || str(item.account).slice(0, 8)
                const fallback = fallbackNote(item)
                return h('tr', { key: `${str(item.at)}-${index}` },
                  h('td', { className: 'wbx-mono', title: fmtTime(item.at) }, fmtTime(item.at)),
                  h('td', { title: str(item.model) },
                    str(item.model) || '—',
                    fallback
                      ? h('span', {
                          className: 'wbx-mini-chip',
                          'data-tone': 'warn',
                          title: `原请求模型 ${fallback.from}，本次由 ${fallback.to} 服务`,
                          style: { marginLeft: '5px' },
                        }, '降级')
                      : null),
                  h('td', { title: str(item.account) }, accountName || '—'),
                  h('td', { title: str(item.key_name) || str(item.key) }, str(item.key_name) || str(item.key) || '—'),
                  h('td', { title: str(item.proxy_exit) }, str(item.proxy_exit) || '—'),
                  h('td', { className: 'wbx-num' },
                    `${fmtCompact(item.prompt_tokens)} / ${fmtCompact(item.completion_tokens)}`),
                  h('td', { className: 'wbx-num' },
                    num(item.cached_tokens) > 0 ? fmtCompact(item.cached_tokens) : '—'),
                  h('td', { className: 'wbx-num' },
                    num(item.credit) > 0 ? fmtCredits(item.credit) : '—'),
                  h('td', { className: 'wbx-num' },
                    item.elapsed_ms ? fmtInt(item.elapsed_ms) : '—'),
                  h('td', null, h(Chip, { tone: outcomeTone(item.outcome) }, outcomeLabel(item.outcome))))
              }))))
        : null,

      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, disabled: page <= 1, onClick: () => setPage(1) }, '首页'),
        h(Btn, { mini: true, disabled: page <= 1, onClick: () => setPage(Math.max(1, page - 1)) }, '上一页'),
        h('span', { className: 'wbx-muted' }, `第 ${fmtInt(page)} / ${fmtInt(totalPages)} 页`),
        h(Btn, { mini: true, disabled: page >= totalPages, onClick: () => setPage(page + 1) }, '下一页'),
        h(Btn, { mini: true, disabled: page >= totalPages, onClick: () => setPage(totalPages) }, '末页'),
      ),
    ),
  )
}

    // ===== src/client/05-accounts.js =====
// ---------------------------------------------------------------------------
// 账号
//
// Layout follows the gateway's own account page: a realm switch on top, a filter
// strip, two rows of actions, one grouped table (账号列表 / 当前禁用), and the
// check-in & activity log beneath.
//
// Bulk actions share one scope rule, matching the gateway's own: the ticked
// accounts when anything is ticked, otherwise the whole current filter result —
// so a button never quietly means "this page" or "the entire pool".
// ---------------------------------------------------------------------------

// The table below switches between the two views the reference page groups; 签到与活跃记录
// is a stacked section rather than a tab, so it is not listed here. 模型倍率 is a view
// over the two exits' catalogues, not a list of accounts, but it belongs beside the
// account controls the user reads it with.
const ACCOUNT_TABS = [
  { id: 'list', label: '账号列表' },
  { id: 'disabled', label: '当前禁用' },
  { id: 'models', label: '模型倍率' },
]

/** Shorten a uuid to the 8-character form the gateway's panel shows. */
function shortId(value) {
  const text = str(value)
  return text ? text.slice(0, 8) : ''
}

/**
 * Whether a realm runs the Buddy 加油站 sign-in program.
 *
 * This mirrors the gateway's own `has_checkin` realm constant (`wb_accounts`
 * REALMS): 国内版 True, 国际版 False. 加油站 is a CN-only program — the intl exit
 * has no such endpoint, so an intl account can never check in no matter what the
 * panel shows. The gateway exposes no route carrying `has_checkin`, so the panel
 * keeps its own copy; if a future build adds check-in to another exit, this moves
 * with it.
 */
function realmHasCheckin(realm) {
  return str(realm) === 'cn'
}

/**
 * The timestamp proving this account's 成长计划 counted for the day, or ''.
 *
 * The two exits advance the same growth system through different mechanisms, and
 * reading only one of them made half the table look like it had no record:
 *
 *   国内版  `lastActivityReport` — the daily 对话活跃上报 that lights up 连登
 *   国际版  `lastDailyChat`      — the daily 活跃对话 on the web channel
 *
 * `lastDailyChat` is intl-only by construction (`can_daily_chat()` returns False
 * for every other realm), so a CN account can never carry it — which is exactly
 * why every CN row read 「无本地记录」 while the evidence sat in the other field.
 */
function growthEvidence(account) {
  const a = obj(account)
  return str(a.realm) === 'cn'
    ? (str(a.lastActivityReport) || str(a.lastDailyChat))
    : (str(a.lastDailyChat) || str(a.lastActivityReport))
}

/** 'MM-DD' from a gateway timestamp, or '' when it is not a readable date. */
function shortDay(value) {
  const text = str(value)
  if (!text) return ''
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? `${match[2]}-${match[3]}` : ''
}

function accountRealmLabel(realm) {
  const value = str(realm)
  if (value === 'intl') return '国际版'
  if (value === 'cn') return '国内版'
  // The gateway gained a third exit (CodeArts, in-process Huawei Cloud) in
  // v2.3.0; an account from it reports realm 'codearts' and must not read as
  // "未知" in a table that already shows the other two in Chinese.
  if (value === 'codearts') return 'CodeArts'
  return value || '未知'
}

function accountPoolLabel(pool) {
  const value = str(pool)
  if (value === 'media') return '媒体号池'
  if (value === 'text') return '文本号池'
  return '全部号池'
}

function accountActivityLabel(account) {
  // One implementation, shared with 总览: the badge must never disagree with the
  // gateway's own page about whether an account is usable.
  const state = accountState(account)
  return { tone: state.tone, text: state.label, title: state.title }
}

/** Routes whose reply is a per-account benefit receipt, not a generic message. */
function isBenefitRoute(path) {
  return str(path) === '/accounts/checkin' || str(path) === '/accounts/daily-chat'
}

/**
 * The accounts a write route can move the balance of, when its reply has no
 * per-account `results` to read the target set from.
 *
 * Only the credit-bearing routes are named here. A route such as `/accounts/set`
 * or `/accounts/test` cannot change a balance, so it must not trigger a refresh —
 * on a large pool a refresh is one paced upstream call per account.
 */
function settleTargets(path, body, receipts) {
  const target = str(path)
  if (!isBenefitRoute(target) && target !== '/tasks/claim') return []
  // Already have the exact set from the reply: `touchedUids` reads it first.
  if (arr(receipts).length > 0) return []
  const b = obj(body)
  const explicit = str(b.uid)
  if (explicit && explicit !== 'all') return [explicit]
  return arr(b.uids).map(str).filter(Boolean)
}

/**
 * The tail of a disabled reason, keyed by the shared state label.
 *
 * Derived from `accountState()` so this list can never contradict the badge in
 * the table beside it.
 */
const DISABLED_REASONS = {
  账号封禁: '需官方申诉',
  已停用: '需手动启用',
  '已停用 · 任务中': '不接流量但仍做任务',
  凭证失效: '需重新登录',
  不可续期: 'refresh token 已被吊销 · 需重新扫码登录',
  保留积分: '保留额度未达门槛',
  日限额: '次日 0 点恢复',
  积分限额: '仅免费模型可用',
}

/** Why an account is currently not serving, for the 当前禁用 group. */
function disabledReason(account) {
  const a = obj(account)
  const state = accountState(a)
  const tail = DISABLED_REASONS[state.label]
  if (tail) return `${state.label} · ${tail}`
  return `${state.label}${state.title ? ` · ${state.title}` : ''}`
}

function AccountTableRow(props) {
  const p = props || {}
  const a = obj(p.account)
  const selected = p.selected === true
  const credits = obj(a.credits)
  const tier = obj(a.tier)
  const activity = accountActivityLabel(a)
  // Exact remaining time when the gateway reports `expiringSeconds`; the rounded
  // `days_left` is only the fallback for an older build.
  const expiringLeft = expiringHours(a)
  const expiringWin = expiringWindowDays(a)
  const [confirming, setConfirming] = React.useState('')
  const busyKey = p.busy || ''

  function ask(kind, run) {
    if (confirming !== kind) {
      setConfirming(kind)
      return
    }
    setConfirming('')
    run()
  }

  const remain = credits.remain
  const size = credits.size
  const hasCredits = remain !== undefined && remain !== null
  const errorLine = accountErrorLine(a)

  return h('tr', { className: 'wbx-acct-tr', 'data-off': a.enabled === true ? 'false' : 'true' },
    h('td', { className: 'wbx-td-check' },
      h('input', {
        type: 'checkbox',
        checked: selected,
        'aria-label': `选择 ${str(a.nickname) || str(a.uid)}`,
        onChange: () => p.onToggle(str(a.uid)),
      })),
    h('td', { className: 'wbx-td-ver' },
      h('div', { className: 'wbx-acct-tags' },
        h('span', { className: 'wbx-tag', 'data-realm': str(a.realm) }, accountRealmLabel(a.realm)),
        h('span', { className: 'wbx-tag' }, str(tier.package) || '未知档位')),
      str(a.expiresIn)
        ? h('p', { className: 'wbx-acct-exp' }, `到期: ${str(a.expiresIn)}`)
        : null),
    h('td', { className: 'wbx-td-account' },
      h('div', { className: 'wbx-acct-body' },
        h('div', { className: 'wbx-acct-name-row' },
          h('span', { className: 'wbx-chip-soft' }, accountPoolLabel(a.poolScope)),
          h('span', { className: 'wbx-acct-name' }, str(a.nickname) || shortId(a.uid) || '未命名')),
        h('div', { className: 'wbx-acct-links' },
          p.onTasksToggle
            ? h('button', {
                type: 'button',
                className: 'wbx-link-btn',
                title: a.tasksEnabled === true ? '停用任务参与' : '启用任务参与',
                onClick: () => p.onTasksToggle(a),
              }, `任务${a.tasksEnabled === true ? '开' : '关'}`)
            : null,
          h('button', {
            type: 'button',
            className: 'wbx-link-btn',
            title: '编辑备注',
            onClick: () => p.onEdit(a, 'note'),
          }, `+ 备注`),
          h('button', {
            type: 'button',
            className: 'wbx-link-btn',
            title: '编辑分组',
            onClick: () => p.onEdit(a, 'group'),
          }, `+ 分组`),
          // 保留积分覆盖 only exists on gateway 2.4.2+; an older build rejects the
          // field with "nothing to update", so the link is hidden rather than shown
          // broken.
          p.supportsReserveOverride !== false
            ? h('button', {
                type: 'button',
                className: 'wbx-link-btn',
                title: '编辑保留积分覆盖（留空继承全局）',
                onClick: () => p.onEdit(a, 'reserve'),
              }, `保留 ${num(a.reserveCreditsOverride) >= 0 && str(a.reserveCreditsOverride) !== '' ? fmtInt(a.reserveCreditsOverride) : '继承'}`)
            : null,
          str(a.note) ? h('span', { className: 'wbx-acct-note', title: str(a.note) }, str(a.note)) : null,
          str(a.group) ? h('span', { className: 'wbx-acct-note', title: str(a.group) }, str(a.group)) : null,
        ),
        h('p', { className: 'wbx-acct-meta' },
          `oauth: ${shortId(a.uid)} · 设备码: ${shortId(a.machineId)}`),
        arr(a.disabledModels).length > 0
          ? h('p', { className: 'wbx-acct-meta' }, `+ 禁用模型 ${fmtInt(arr(a.disabledModels).length)} 个`)
          : null,
        errorLine
          ? h('p', { className: 'wbx-acct-err', title: errorLine.detail }, errorLine.text)
          : null,
      )),
    h('td', { className: 'wbx-td-state' },
      h('span', { className: 'wbx-activity', 'data-tone': activity.tone, title: activity.title || undefined },
        activity.text)),
    h('td', { className: 'wbx-td-chips' },
      h('div', { className: 'wbx-act-chips' },
        // 加油站 is a CN-only program. On the intl exit there is nothing to claim,
        // so saying 「未签」 would be telling the user to do something impossible —
        // state the absence instead.
        realmHasCheckin(a.realm)
          ? (str(a.lastCheckin)
              ? h('span', {
                  className: 'wbx-mini-chip',
                  'data-tone': 'ok',
                  title: `上次 Buddy 加油站签到：${str(a.lastCheckin)}`,
                }, `Buddy 加油站·已领 ${shortDay(a.lastCheckin)}`.trim())
              : h('span', {
                  className: 'wbx-mini-chip',
                  title: '该账号今天还没签到；点上方「Buddy 加油站签到」批量领取',
                }, 'Buddy 加油站·未签'))
          : h('span', {
              className: 'wbx-mini-chip',
              'data-tone': 'idle',
              title: 'Buddy 加油站是国内版专属项目，国际版没有这个签到入口（网关 has_checkin=False）。'
                + '国际版的每日活跃由「成长计划」承担。',
            }, '加油站·国内版专属'),
        (() => {
          const evidence = growthEvidence(a)
          // 成长计划 advances through a different field per exit; show which one and
          // when, so 「有记录」 is checkable instead of a bare claim.
          return evidence
            ? h('span', {
                className: 'wbx-mini-chip',
                'data-tone': 'ok',
                title: `${str(a.realm) === 'cn' ? '对话活跃上报' : '每日活跃对话'}：${evidence}`,
              }, `成长计划·有记录 ${shortDay(evidence)}`.trim())
            : h('span', {
                className: 'wbx-mini-chip',
                title: str(a.realm) === 'cn'
                  ? '还没有对话活跃上报记录（lastActivityReport 为空）。跑一次「成长活跃上报」即可。'
                  : '还没有每日活跃对话记录（lastDailyChat 为空）。跑一次「每日活跃」即可。',
              }, '成长计划·无记录')
        })())),
    h('td', { className: 'wbx-td-proxy' },
      h('select', {
        className: 'wbx-select wbx-select--mini',
        value: str(a.proxySlot) || '',
        title: '分配代理出口',
        onChange: event => p.onSetProxy(a, event.target.value),
      },
        h('option', { value: '' }, '直连'),
        arr(p.proxySlots).map(slot => {
          const item = obj(slot)
          const id = str(item.id)
          return h('option', { key: id, value: id }, str(item.label) || id)
        }))),
    h('td', { className: 'wbx-td-weight' },
      h('input', {
        className: 'wbx-input wbx-input--mini wbx-weight',
        type: 'number',
        min: '1',
        max: '100',
        value: str(num(a.weight) || 1),
        title: '调度权重 1-100',
        onChange: event => p.onWeight(a, event.target.value),
      })),
    h('td', { className: 'wbx-td-credit' },
      h('div', { className: 'wbx-credit-cell' },
        hasCredits
          ? h('span', { className: 'wbx-credit-num' },
              h('b', null, fmtCredits(remain)),
              h('span', { className: 'wbx-credit-size' }, ` / ${fmtCredits(size)}`))
          : h('span', { className: 'wbx-muted' }, '—'),
        h('div', { className: 'wbx-credit-sub' },
          expiringLeft > 0 && expiringLeft <= expiringWin * 24
            ? h('span', {
                className: 'wbx-mini-chip',
                'data-tone': 'warn',
                title: `最早一笔积分包约 ${fmtDuration(expiringLeft * 3600)} 后到期；网关按临期优先派单`,
              }, expiringLeft < 48 ? `${fmtDuration(expiringLeft * 3600)}内到期` : `${Math.round(expiringLeft / 24)}天内到期`)
            : null,
          h('button', {
            type: 'button',
            className: 'wbx-link-btn',
            title: '查看积分明细',
            onClick: () => p.onCredits(a),
          }, '明细')))),
    h('td', { className: 'wbx-num wbx-td-num' }, fmtInt(p.requestCount)),
    h('td', { className: 'wbx-num wbx-td-num' }, fmtCompact(p.tokenCount)),
    h('td', { className: 'wbx-num wbx-td-num' }, fmtCompact(p.cachedCount)),
    h('td', { className: 'wbx-td-ops' },
      h('div', { className: 'wbx-acct-ops' },
        h(Btn, { mini: true, busy: busyKey === `${a.uid}:toggle`, onClick: () => p.onAction('toggle', a) },
          a.enabled === true ? '停用' : '启用'),
        h(Btn, { mini: true, busy: busyKey === `${a.uid}:test`, onClick: () => p.onAction('test', a) }, '测试'),
        h(Btn, { mini: true, busy: busyKey === `${a.uid}:refresh`, onClick: () => p.onAction('refresh', a) }, '刷新凭证'),
        h(Btn, { mini: true, busy: busyKey === `${a.uid}:sync`, onClick: () => p.onAction('sync', a) }, '同步昵称'),
        h(Btn, { mini: true, busy: busyKey === `${a.uid}:export`, onClick: () => p.onAction('export', a) }, '导出')),
      h('div', { className: 'wbx-acct-ops wbx-acct-ops--row2' },
        h('span', { className: 'wbx-muted' }, '出站身份:'),
        h('span', { className: 'wbx-identity', 'data-on': 'true' }, 'WB'),
        h('span', { className: 'wbx-identity' }, 'VSC'),
        h('span', { className: 'wbx-identity' }, 'CLI'),
        h(Btn, {
          mini: true,
          variant: confirming === 'delete' ? 'danger' : 'quiet',
          busy: busyKey === `${a.uid}:delete`,
          title: confirming === 'delete' ? '再点一次确认删除' : '删除账号',
          onClick: () => ask('delete', () => p.onAction('delete', a)),
        }, confirming === 'delete' ? '确认删除？' : '删除'))),
  )
}

/** The 签到与活跃记录 list. */
function ActivityPanel(props) {
  const p = props || {}
  const [range, setRange] = React.useState('7d')
  const [task, setTask] = React.useState('')
  const [result, setResult] = React.useState('')
  const [uid, setUid] = React.useState('')
  /** The activity log opens at 10 rows; more are one click away. */
  const [limit, setLimit] = React.useState(10)
  /**
   * Which tasks this realm actually runs.
   *
   * The log is global, so an intl view legitimately contains no `checkin` rows —
   * and without saying why, that reads as "my 加油站 rewards are missing". Naming
   * the realm's own tasks turns an empty filter result into an answer.
   */
  const realmNote = str(p.realm) === 'cn'
    ? '国内版任务：Buddy 加油站签到（每日积分）+ 成长活跃上报（点亮成长连登）。'
    : '国际版任务：每日活跃对话（成长连登来源）。Buddy 加油站是国内版专属，国际版没有这个签到入口。'

  const history = useLoader(async () => {
    const query = { range, limit }
    if (task) query.task = task
    if (result) query.result = result
    if (uid) query.uid = uid
    return (await gwData('/activity/history', { query })).payload
  }, [range, task, result, uid, limit], 0)

  const rows = arr(history.data && history.data.rows)
  const total = num(history.data && history.data.total)

  const taskOptions = React.useMemo(() => {
    const set = new Set()
    for (const row of rows) if (str(obj(row).task)) set.add(str(obj(row).task))
    return [...set].sort()
  }, [rows])

  return h(Card, {
    title: '签到与活跃记录',
    sub: `共 ${fmtInt(total)} 条 · ${realmNote}`,
    side: h('div', { className: 'wbx-row' },
      h('select', { className: 'wbx-select', value: range, onChange: event => setRange(event.target.value) },
        h('option', { value: '1d' }, '近 1 天'),
        h('option', { value: '7d' }, '近 7 天'),
        h('option', { value: '30d' }, '近 30 天'),
        h('option', { value: 'all' }, '全部')),
      h('select', { className: 'wbx-select', value: task, onChange: event => setTask(event.target.value) },
        h('option', { value: '' }, '全部任务'),
        taskOptions.map(value => h('option', { key: value, value }, value))),
      h('select', { className: 'wbx-select', value: result, onChange: event => setResult(event.target.value) },
        h('option', { value: '' }, '全部结果'),
        h('option', { value: 'ok' }, '成功'),
        h('option', { value: 'failed' }, '失败')),
      h('select', { className: 'wbx-select', value: uid, onChange: event => setUid(event.target.value) },
        h('option', { value: '' }, '全部账号'),
        arr(p.accountOptions).map(item => h('option', { key: item.uid, value: item.uid }, item.name))),
      h('select', { className: 'wbx-select', value: String(limit), onChange: event => setLimit(Number(event.target.value)) },
        h('option', { value: '10' }, '10 条'),
        h('option', { value: '20' }, '20 条'),
        h('option', { value: '50' }, '50 条'),
        h('option', { value: '100' }, '100 条'),
        h('option', { value: '200' }, '200 条')),
      h(Btn, { mini: true, busy: history.loading, onClick: () => history.reload() }, '刷新')),
  },
    history.error ? h(Notice, { tone: 'bad' }, history.error) : null,
    history.loading && rows.length === 0 ? h(Skeleton, { rows: 4 }) : null,
    !history.loading && rows.length === 0 ? h(Empty, null, '该区间没有签到或活跃记录') : null,
    rows.length > 0
      ? h('div', { className: 'wbx-table-wrap' },
          h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null,
              h('th', null, '时间'), h('th', null, '账号'), h('th', null, '任务'),
              h('th', null, '触发'), h('th', null, '结果'), h('th', null, '说明'))),
            h('tbody', null, rows.map((row, index) => {
              const item = obj(row)
              const ok = item.ok === true
              return h('tr', { key: `${str(item.ts)}-${index}` },
                h('td', { className: 'wbx-mono' }, str(item.ts).replace('T', ' ').slice(0, 19)),
                h('td', { title: str(item.uid) }, str(item.nickname) || shortId(item.uid) || '—'),
                h('td', null, str(item.task) || '—'),
                h('td', null, str(item.trigger) || '—'),
                h('td', null, h(Chip, { tone: ok ? 'ok' : 'bad' }, ok ? '成功' : '失败')),
                h('td', { title: str(item.message), className: 'wbx-cell-wrap' }, str(item.message) || '—'))
            }))))
      : null,
  )
}

/** Ask the gateway for one account's export document and save it as a file. */
async function exportAccount(uid) {
  const result = await gw('/accounts/export', { query: { uid, download: true } })
  if (!result.ok) throw new Error(result.error || '导出失败')
  const doc = result.data
  if (!doc) throw new Error('导出内容为空')
  const text = typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2)
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `workbuddy-accounts-${uid.slice(0, 8)}.json`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function AccountsModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000
  const [tab, setTab] = React.useState('list')
  const [realm, setRealm] = React.useState('cn')
  const [query, setQuery] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState('')
  const [groupFilter, setGroupFilter] = React.useState('')
  const [errorFilter, setErrorFilter] = React.useState('')
  const [pool, setPool] = React.useState('all')
  const [selected, setSelected] = React.useState([])
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [editing, setEditing] = React.useState(null)
  /** Outbound identity the bulk switch applies; the gateway accepts workbuddy / vscode / cli. */
  const [productChoice, setProductChoice] = React.useState('workbuddy')

  const accounts = useLoader(async () => (await gwData('/accounts', { query: { realm: 'all' } })).payload, [], pollMs)
  const proxySlots = useLoader(async () => (await gwData('/proxy/slots')).payload, [], pollMs * 6)
  const realmInfo = useLoader(async () => (await gwData('/realm')).payload, [], pollMs * 6)
  const usageByAccount = useLoader(async () => (await gwData('/usage/by-account')).payload, [], pollMs * 4)
  // Key whitelists decide whether an account can be dispatched at all, so the
  // dispatch diagnosis needs them alongside the pool.
  const keySettings = useLoader(async () => (await gwData('/settings')).payload, [], pollMs * 4)

  const allRows = arr(accounts.data && accounts.data.accounts)
  const slotRows = arr(proxySlots.data && proxySlots.data.slots)

  // `reserveCreditsOverride` was added in gateway v2.4.2. The panel is a client for
  // whichever build is running, so a feature that needs a newer route must check the
  // version rather than assume it. Comparing numerically keeps 2.10 > 2.9 correct.
  const gatewayVersion = str(obj(props).gatewayVersion)
  const gatewaySupportsReserveOverride = (() => {
    const parse = text => str(text).replace(/^v/i, '').split('.').map(part => num(part) || 0)
    const [aMajor, aMinor] = parse(gatewayVersion)
    if (!aMajor) return true // unknown build: let the call decide, a 400 is harmless
    return aMajor > 2 || (aMajor === 2 && aMinor >= 4)
  })()

  const usageMap = React.useMemo(() => {
    const map = new Map()
    for (const row of arr(usageByAccount.data && usageByAccount.data.accounts)) {
      const item = obj(row)
      if (str(item.account)) map.set(str(item.account), item)
    }
    return map
  }, [usageByAccount.data])

  const realmRows = React.useMemo(
    () => allRows.filter(row => str(obj(row).realm) === realm),
    [allRows, realm],
  )

  const groupOptions = React.useMemo(() => {
    const set = new Set()
    for (const row of realmRows) if (str(obj(row).group)) set.add(str(obj(row).group))
    return [...set].sort()
  }, [realmRows])

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase()
    return realmRows.filter(row => {
      const a = obj(row)
      if (groupFilter && str(a.group) !== groupFilter) return false
      if (errorFilter && str(a.lastError) !== errorFilter) return false
      if (pool !== 'all' && str(a.poolScope) !== pool) return false
      if (statusFilter) {
        if (statusFilter === 'enabled' && a.enabled !== true) return false
        if (statusFilter === 'disabled' && a.enabled === true) return false
        if (statusFilter === 'banned' && a.accountBanned !== true) return false
        if (statusFilter === 'cooldown' && a.inCooldown !== true) return false
        if (statusFilter === 'expired' && a.tokenExpired !== true && a.needRelogin !== true) return false
        // A revoked refresh token is its own state: the account still serves until
        // the access token runs out, so it would never match `expired`.
        if (statusFilter === 'nonrenewable' && a.nonRenewable !== true && a.refreshRevoked !== true) return false
      }
      if (needle) {
        const hay = [str(a.nickname), str(a.uid), str(a.note), str(a.group), str(a.lastError)].join(' ').toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [realmRows, query, statusFilter, groupFilter, errorFilter, pool])

  // Group the visible rows the way the reference page does: healthy first, then
  // everything that cannot serve right now.
  const groups = React.useMemo(() => {
    const able = []
    const unable = []
    for (const row of filtered) {
      if (accountActivityLabel(row).tone === 'ok') able.push(row)
      else unable.push(row)
    }
    return { able, unable }
  }, [filtered])

  const selectedSet = React.useMemo(() => new Set(selected), [selected])
  const groupRows = tab === 'disabled' ? groups.unable : groups.able

  // Bulk scope: ticked accounts, otherwise the current filter result.
  const scopeUids = React.useMemo(() => {
    const ticked = filtered.map(row => str(obj(row).uid)).filter(uid => selectedSet.has(uid))
    if (ticked.length > 0) return ticked
    return groupRows.map(row => str(obj(row).uid)).filter(Boolean)
  }, [filtered, selectedSet, groupRows])

  const enabledCount = groups.able.length
  const accountOptions = React.useMemo(
    () => realmRows.map(row => {
      const a = obj(row)
      return { uid: str(a.uid), name: str(a.nickname) || shortId(a.uid) }
    }).filter(item => item.uid),
    [realmRows],
  )
  const errorCodes = React.useMemo(() => {
    const set = new Set()
    for (const row of realmRows) if (str(obj(row).lastError)) set.add(str(obj(row).lastError))
    return [...set].sort()
  }, [realmRows])

  async function act(label, path, body, key) {
    setBusy(key || label)
    setNotice(null)
    try {
      // Balances are a snapshot the gateway re-reads only on request, and the
      // benefit routes here do not refresh it themselves — so the balance is
      // refreshed after the action, for the accounts that action touched.
      const before = creditSnapshot(allRows)
      const outcome = await gwAction(path, body)
      const receipts = arr(obj(outcome.payload).results)
      const settleUids = touchedUids(outcome.payload, settleTargets(path, body, receipts))
      // Re-reads only the accounts this route could have moved, then repaints. An
      // empty target list still reloads, and reports no refresh rather than a fake one.
      const settle = outcome.ok
        ? await settleCredits({ uids: settleUids, before, reloads: [accounts.reload] })
        : null
      if (!outcome.ok) await accounts.reload()

      const lines = []
      if (receipts.length > 0 && isBenefitRoute(path)) {
        lines.push(receipts.map(checkinReceiptText).join('；'))
      } else if (outcome.message) {
        lines.push(outcome.message)
      }
      if (settle && settle.message) lines.push(settle.message)

      if (!outcome.ok) {
        setNotice(actionNotice(label, outcome))
        return
      }
      // A sign-in whose every receipt was "今天已签到" granted nothing. Empty results
      // mean the gateway found no eligible account — also nothing collected. Neither
      // is a green success: both are the honest "today there was nothing to take".
      const benefit = isBenefitRoute(path)
      const nothingGranted = benefit
        && (receipts.length === 0 || !receipts.some(checkinWasFresh))
      const emptyBenefit = benefit && receipts.length === 0
      setNotice({
        tone: nothingGranted ? 'warn' : 'ok',
        text: emptyBenefit
          ? `${label}：网关没有返回可参与该福利的账号`
          : (lines.length > 0 ? `${label}：${lines.join(' · ')}` : `${label}已完成`),
      })
    } catch (error) {
      setNotice({ tone: 'bad', text: `${label}失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  function onAction(kind, account) {
    const a = obj(account)
    const uid = str(a.uid)
    const name = str(a.nickname) || shortId(uid)
    if (kind === 'toggle') {
      return act(`${a.enabled === true ? '停用' : '启用'} ${name}`, '/accounts/set',
        { uid, enabled: a.enabled !== true }, `${uid}:toggle`)
    }
    if (kind === 'test') return act(`测试 ${name}`, '/accounts/test', { uids: [uid] }, `${uid}:test`)
    if (kind === 'refresh') return act(`刷新凭证 ${name}`, '/accounts/refresh', { uid }, `${uid}:refresh`)
    if (kind === 'sync') return act(`同步昵称 ${name}`, '/accounts/sync-profile', { uid }, `${uid}:sync`)
    if (kind === 'export') {
      // `/accounts/export` is registered on GET only, and its job is to hand the
      // browser a file — so open the Host passthrough as a download instead of
      // POSTing an action that would 404.
      setBusy(`${uid}:export`)
      setNotice(null)
      exportAccount(uid)
        .then(() => setNotice({ tone: 'ok', text: `已导出 ${name} 的账号文件` }))
        .catch(error => setNotice({ tone: 'bad', text: `导出失败：${errText(error)}` }))
        .finally(() => setBusy(''))
      return undefined
    }
    if (kind === 'delete') return act(`删除 ${name}`, '/accounts/delete', { uid }, `${uid}:delete`)
  }

  /**
   * Refresh the balances of exactly `uids`, and say what moved.
   *
   * Routed through the same refresh the post-action settle uses, so "刷新积分"
   * refreshes the accounts the operator is looking at rather than sweeping the whole
   * pool, and reports the change instead of only claiming a refresh happened.
   */
  async function refreshScopeCredits(uids, label) {
    if (uids.length === 0) {
      setNotice({ tone: 'warn', text: '当前没有可刷新的账号' })
      return
    }
    setBusy('bulk-credits')
    setNotice(null)
    try {
      const before = creditSnapshot(allRows)
      const outcome = await refreshCredits(uids)
      if (!outcome.ok) {
        setNotice({ tone: outcome.busy ? 'warn' : 'bad', text: outcome.message })
        return
      }
      const movement = creditMovement(before, outcome.accounts, uids)
      const label2 = creditDeltaLabel(movement)
      await accounts.reload()
      setNotice({
        tone: 'ok',
        text: label2
          ? `${label} ${uids.length} 个账号：积分已变化 ${label2}`
          : `${label} ${uids.length} 个账号：积分已刷新（余额无变化）`,
      })
    } catch (error) {
      setNotice({ tone: 'bad', text: `刷新积分失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  function bulk(kind) {
    const uids = scopeUids
    if (kind === 'credits') return refreshScopeCredits(uids, '刷新积分')
    if (uids.length === 0) {
      setNotice({ tone: 'warn', text: '先勾选账号，或让当前列表非空' })
      return
    }
    const n = uids.length
    if (kind === 'enable') return act(`批量启用 ${n} 个`, '/accounts/set-all', { uids, enabled: true }, 'bulk-enable')
    if (kind === 'disable') return act(`批量停用 ${n} 个`, '/accounts/set-all', { uids, enabled: false }, 'bulk-disable')
    if (kind === 'test') return act(`批量测试 ${n} 个`, '/accounts/test', { uids }, 'bulk-test')
    if (kind === 'refresh') return act(`批量刷新凭证 ${n} 个`, '/accounts/refresh', { uids }, 'bulk-refresh')
    if (kind === 'sync') return act(`批量同步昵称 ${n} 个`, '/accounts/sync-profile', { uid: '' }, 'bulk-sync')
    if (kind === 'checkin') return act('Buddy 加油站签到', '/accounts/checkin', {}, 'bulk-checkin')
    if (kind === 'daily-chat') return act('每日活跃打卡', '/accounts/daily-chat', {}, 'bulk-daily-chat')
    if (kind === 'pool-text') return act(`移入文本池 ${n} 个`, '/accounts/set-all', { uids, poolScope: 'text' }, 'bulk-pool-text')
    if (kind === 'pool-media') return act(`移入媒体池 ${n} 个`, '/accounts/set-all', { uids, poolScope: 'media' }, 'bulk-pool-media')
    if (kind === 'delete') return act(`批量删除 ${n} 个`, '/accounts/delete', { uids }, 'bulk-delete')
    if (kind === 'product') {
      return act(`切换出站身份 ${n} 个`, '/accounts/product', { uids, product: productChoice }, 'bulk-product')
    }
    if (kind === 'export') {
      // One document per ticked account, so the operator gets the same files the
      // gateway's own per-row 导出 button produces.
      setBusy('bulk-export')
      setNotice(null)
      Promise.all(uids.map(uid => exportAccount(uid)))
        .then(() => setNotice({ tone: 'ok', text: `已导出 ${uids.length} 个账号文件` }))
        .catch(error => setNotice({ tone: 'bad', text: `导出失败：${errText(error)}` }))
        .finally(() => setBusy(''))
      return undefined
    }
  }

  const allTicked = groupRows.length > 0 && groupRows.every(row => selectedSet.has(str(obj(row).uid)))

  return h('div', { className: 'wbx-stack' },
    // sub-tabs
    h('div', { className: 'wbx-subtabs' },
      ACCOUNT_TABS.map(item => h('button', {
        key: item.id,
        type: 'button',
        className: 'wbx-subtab',
        'data-active': tab === item.id ? 'true' : 'false',
        'aria-selected': tab === item.id ? 'true' : 'false',
        role: 'tab',
        onClick: () => setTab(item.id),
      }, item.label)),
      h('span', { className: 'wbx-row-end' }),
      h(Btn, { mini: true, variant: 'quiet', onClick: () => { window.scrollTo({ top: 0, behavior: 'smooth' }) } }, '回到顶部'),
    ),

    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    accounts.error ? h(Notice, { tone: 'bad' }, accounts.error) : null,

    // 模型倍率 is about the two exits, not one realm, so neither the realm switch nor
    // the account filters above apply to it.
    tab === 'models' ? h(ModelsModule, { pollSeconds: p.pollSeconds }) : h('div', { className: 'wbx-stack' },
    // realm switch
    h('div', { className: 'wbx-realm-switch' },
      ['intl', 'cn'].map(value => h('button', {
        key: value,
        type: 'button',
        className: 'wbx-realm-btn',
        'data-selected': realm === value ? 'true' : 'false',
        'aria-pressed': realm === value ? 'true' : 'false',
        onClick: () => { setRealm(value); setSelected([]) },
      }, accountRealmLabel(value)))),

    h('div', { className: 'wbx-stack' },
          h('div', { className: 'wbx-filter-bar' },
            h('input', {
              className: 'wbx-input wbx-filter-search',
              placeholder: '搜索昵称、备注或 UID',
              value: query,
              onChange: event => setQuery(event.target.value),
            }),
            h('select', { className: 'wbx-select', value: statusFilter, onChange: event => setStatusFilter(event.target.value) },
              h('option', { value: '' }, '全部状态'),
              h('option', { value: 'enabled' }, '已启用'),
              h('option', { value: 'disabled' }, '已停用'),
              h('option', { value: 'cooldown' }, '冷却中'),
              h('option', { value: 'expired' }, '凭证过期'),
              h('option', { value: 'nonrenewable' }, '不可续期'),
              h('option', { value: 'banned' }, '已封禁')),
            h('select', { className: 'wbx-select', value: groupFilter, onChange: event => setGroupFilter(event.target.value) },
              h('option', { value: '' }, '全部分组'),
              groupOptions.map(value => h('option', { key: value, value }, value))),
            h('select', { className: 'wbx-select', value: errorFilter, onChange: event => setErrorFilter(event.target.value) },
              h('option', { value: '' }, '全部错误码'),
              errorCodes.map(value => h('option', { key: value, value }, value))),
            h('span', { className: 'wbx-muted' }, `显示 ${fmtInt(groupRows.length)} / ${fmtInt(realmRows.length)} 个账号`),
            (query || statusFilter || groupFilter || errorFilter || pool !== 'all')
              ? h(Btn, {
                  mini: true, variant: 'quiet',
                  onClick: () => { setQuery(''); setStatusFilter(''); setGroupFilter(''); setErrorFilter(''); setPool('all') },
                }, '清除筛选')
              : null,
          ),

          // row 1: create + acquire + refresh
          h('div', { className: 'wbx-action-rows' },
            h('div', { className: 'wbx-action-row' },
              h(Btn, { mini: true, variant: 'primary', busy: busy === '添加', onClick: () => setEditing({ kind: 'add' }) }, '添加'),
              h(Btn, { mini: true, busy: busy === 'API Key', onClick: () => setEditing({ kind: 'apikey' }) }, '+ API Key'),
              h(Btn, { mini: true, busy: busy === 'bulk-checkin', onClick: () => bulk('checkin') }, 'Buddy 加油站签到'),
              h(Btn, { mini: true, busy: busy === 'bulk-daily-chat', onClick: () => bulk('daily-chat') }, '扫描桌面客户端'),
              h(Btn, { mini: true, onClick: () => document.getElementById('wbx-activity-anchor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, '签到记录'),
              h(Btn, { mini: true, busy: busy === '导入', onClick: () => setEditing({ kind: 'import' }) }, '导入'),
              h(Btn, { mini: true, busy: busy === 'bulk-export', onClick: () => bulk('export') }, '导出'),
              h('span', { className: 'wbx-action-sep' }),
              h(Btn, { mini: true, busy: busy === 'bulk-credits', onClick: () => bulk('credits') }, '刷新积分'),
              h(Btn, { mini: true, busy: busy === 'bulk-refresh', onClick: () => bulk('refresh') }, '刷新凭证'),
              h(Btn, { mini: true, busy: busy === 'bulk-test', onClick: () => bulk('test') }, '测试'),
              h('select', {
                className: 'wbx-select',
                value: pool,
                title: '按号池筛选',
                onChange: event => setPool(event.target.value),
              },
                h('option', { value: 'all' }, '全部号池'),
                h('option', { value: 'text' }, '文本号池'),
                h('option', { value: 'media' }, '媒体号池')),
              h(Btn, { mini: true, busy: busy === 'bulk-pool-media', onClick: () => bulk('pool-media') }, '移入媒体池'),
              h(Btn, { mini: true, busy: busy === 'bulk-pool-text', onClick: () => bulk('pool-text') }, '移入文本池'),
            ),
            // row 2: identity + state
            h('div', { className: 'wbx-action-row' },
              h(Btn, { mini: true, busy: busy === '分配代理', onClick: () => setEditing({ kind: 'proxy' }) }, '分配代理'),
              h(Btn, { mini: true, busy: busy === 'bulk-product', onClick: () => bulk('product') },
                `切换所有出站身份: ${productChoice === 'vscode' ? 'VSC' : (productChoice === 'cli' ? 'CLI' : 'WB')}`),
              h('select', {
                className: 'wbx-select',
                value: productChoice,
                title: '选择要切换到的出站身份',
                onChange: event => setProductChoice(event.target.value),
              },
                h('option', { value: 'workbuddy' }, '桌面端 WB'),
                h('option', { value: 'vscode' }, 'VS Code'),
                h('option', { value: 'cli' }, 'CLI')),
              h(Btn, { mini: true, busy: busy === 'bulk-enable', onClick: () => bulk('enable') }, '启用'),
              h(Btn, { mini: true, busy: busy === 'bulk-disable', onClick: () => bulk('disable') }, '停用'),
              h(Btn, { mini: true, variant: 'quiet', busy: busy === 'bulk-delete', onClick: () => bulk('delete') }, '删除'),
              h(Btn, { mini: true, busy: busy === 'group-enable', onClick: () => bulk('enable') }, '当前分组启用'),
              h(Btn, { mini: true, busy: busy === 'group-disable', onClick: () => bulk('disable') }, '当前分组停用'),
              groupFilter
                ? h(Btn, { mini: true, variant: 'quiet', onClick: () => setGroupFilter('') }, `退出分组「${groupFilter}」`)
                : h('span', { className: 'wbx-muted' }, '选一个分组后可批量操作该组'),
            ),
          ),

          h('p', { className: 'wbx-muted' },
            `批量操作作用于勾选的账号（${fmtInt(scopeUids.length)} 个）；未勾选时作用于当前列表结果。`),

          h('div', { className: 'wbx-group-head' },
            h('span', { className: 'wbx-group-title' },
              tab === 'disabled' ? '当前禁用' : '账号列表',
              h('span', { className: 'wbx-muted' },
                `（${accountRealmLabel(realm)}共 ${fmtInt(realmRows.length)} 个，启用 ${fmtInt(enabledCount)} 个）`))),

          accounts.loading && allRows.length === 0 ? h(Skeleton, { rows: 5 }) : null,
          allRows.length === 0 ? h(Empty, null, '网关没有返回任何账号；请先用「添加」导入') : null,
          allRows.length > 0 && groupRows.length === 0
            ? h(Empty, null, tab === 'disabled' ? '当前没有禁用的账号或模型' : '当前筛选条件下没有可用账号')
            : null,

          groupRows.length > 0
            ? h('div', { className: 'wbx-table-wrap' },
                h('table', { className: 'wbx-table wbx-table--acct' },
                  h('thead', null, h('tr', null,
                    h('th', { className: 'wbx-td-check' },
                      h('input', {
                        type: 'checkbox',
                        checked: allTicked,
                        'aria-label': '全选当前列表',
                        onChange: () => setSelected(allTicked ? [] : groupRows.map(row => str(obj(row).uid))),
                      })),
                    h('th', null, '版本 / 档位'),
                    h('th', null, '账号'),
                    h('th', null, '状态'),
                    h('th', null, '活动'),
                    h('th', null, '出口'),
                    h('th', { className: 'wbx-num' }, '权重'),
                    h('th', null, '积分'),
                    h('th', { className: 'wbx-num' }, '请求'),
                    h('th', { className: 'wbx-num' }, 'TOKEN'),
                    h('th', { className: 'wbx-num' }, '缓存'),
                    h('th', null, '操作'))),
                  h('tbody', null, groupRows.map(row => {
                    const a = obj(row)
                    const uid = str(a.uid)
                    const usage = obj(usageMap.get(uid))
                    return h(AccountTableRow, {
                      key: uid,
                      account: a,
                      busy,
                      selected: selectedSet.has(uid),
                      proxySlots: slotRows,
                      requestCount: num(usage.requests),
                      tokenCount: num(usage.total_tokens),
                      cachedCount: num(usage.cached_tokens),
                      onToggle: id => setSelected(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id])),
                      onAction,
                      onSetProxy: (account, slotId) => act(
                        `设置出口 ${str(obj(account).nickname)}`,
                        '/accounts/set',
                        { uid: str(obj(account).uid), proxySlot: slotId },
                        `${str(obj(account).uid)}:proxy`,
                      ),
                      onWeight: (account, weight) => act(
                        `设置权重 ${str(obj(account).nickname)}`,
                        '/accounts/set',
                        { uid: str(obj(account).uid), weight: Number(weight) },
                        `${str(obj(account).uid)}:weight`,
                      ),
                      onTasksToggle: account => act(
                        `任务参与 ${str(obj(account).nickname)}`,
                        '/accounts/set',
                        { uid: str(obj(account).uid), tasksEnabled: obj(account).tasksEnabled !== true },
                        `${str(obj(account).uid)}:tasks`,
                      ),
                      onEdit: (account, field) => setEditing({
                        // 保留积分 goes through its own kind so the dialog can treat an
                        // empty box as "inherit" rather than as the string "null".
                        kind: field === 'reserve' ? 'reserve' : 'field',
                        field,
                        account,
                      }),
                      onCredits: account => setEditing({ kind: 'credits', account }),
                      // `reserveCreditsOverride` arrived in gateway v2.4.2; an older
                      // build answers /accounts/set with "nothing to update", so the
                      // link is hidden instead of failing when clicked.
                      supportsReserveOverride: gatewaySupportsReserveOverride,
                    })
                  }))))
            : null,

          // ---- 当前禁用（与参照图一致：表格下方的独立区块） ----
          h(Card, {
            title: `当前禁用（${accountRealmLabel(realm)}）`,
            sub: h('span', { className: 'wbx-muted' },
              '「账号封禁」需官方申诉；「上游限流」到点自动恢复；「本地停用」需手动启用；「日限额」次日零点恢复。'),
          },
            groups.unable.length === 0
              ? h(Empty, null, '当前没有禁用的账号或模型。')
              : h('div', { className: 'wbx-table-wrap' },
                  h('table', { className: 'wbx-table' },
                    h('thead', null, h('tr', null,
                      h('th', null, '账号'), h('th', null, '原因'), h('th', null, '错误码'))),
                    h('tbody', null, groups.unable.map(row => {
                      const a = obj(row)
                      return h('tr', { key: str(a.uid) },
                        h('td', { title: str(a.uid) }, str(a.nickname) || shortId(a.uid) || '—'),
                        h('td', null, disabledReason(a)),
                        h('td', { className: 'wbx-mono' }, str(a.lastError) || '—'))
                    })))),
          ),

          // ---- 派发健康 ----
          // Above the activity log on purpose: the log shows what ran, this shows the
          // account that never ran at all — which is the case the log cannot explain.
          h(DispatchCard, { accounts: allRows, apiKeys: arr(obj(keySettings.data).api_keys), realm }),

          // ---- 签到与活跃记录 ----
          h('div', { id: 'wbx-activity-anchor' }, h(ActivityPanel, { accountOptions, realm })),
        )),

    editing ? h('div', { className: 'wbx-modal-backdrop', onClick: () => setEditing(null) },
      h('div', { className: 'wbx-modal', onClick: event => event.stopPropagation() },
        h('h3', { className: 'wbx-modal-title' }, editingTitle(editing)),
        editing.kind === 'add'
          // 添加账号 is a flow, not a form: start → user authorises in a browser →
          // poll → the account lands in the pool. It needs its own component because
          // it holds a poll timer, and a form that closed itself after "start" would
          // leave the login half-finished with no way to see the result.
          ? h(AddAccountDialog, {
              realm,
              proxySlots: slotRows,
              onClose: () => setEditing(null),
              onAdded: async () => {
                await Promise.all([accounts.reload(), realmInfo.reload()])
              },
            })
          : h(EditForm, {
              editing,
              onClose: () => setEditing(null),
              act,
              busy,
              // The API-key dialog persists through the gateway itself, so it needs
              // a way to repaint the pool afterwards.
              onAdded: async () => {
                await Promise.all([accounts.reload(), realmInfo.reload()])
              },
            }))) : null,
  )
}

function editingTitle(editing) {
  const e = obj(editing)
  if (e.kind === 'add') return '添加账号'
  if (e.kind === 'apikey') return '添加 API Key'
  if (e.kind === 'import') return '导入账号'
  if (e.kind === 'proxy') return '分配代理出口'
  if (e.kind === 'identity') return '切换所有出站身份'
  if (e.kind === 'credits') return `积分明细 · ${str(obj(e.account).nickname) || shortId(obj(e.account).uid)}`
  if (e.kind === 'field') {
    const label = e.field === 'note' ? '备注' : '分组'
    return `编辑${label} · ${str(obj(e.account).nickname) || shortId(obj(e.account).uid)}`
  }
  if (e.kind === 'reserve') {
    return `保留积分覆盖 · ${str(obj(e.account).nickname) || shortId(obj(e.account).uid)}`
  }
  return '操作'
}

/**
 * One account's credit detail — read live, not from the row that was clicked.
 *
 * The row's `credits` is whatever the last list poll saw, which can be hours old.
 * Opening the dialog therefore asks the gateway for `POST /accounts/credits/detail`
 * with `refresh: true`, which re-reads the balance and the package list upstream.
 * The row's snapshot is only the placeholder while that first read is in flight.
 */
function CreditsDetail(props) {
  const p = props || {}
  const account = obj(p.account)
  const uid = str(account.uid)
  const fallback = obj(account.credits)

  const detail = useLoader(async () => {
    if (!uid) throw new Error('这条账号没有 uid，无法读取积分明细')
    const result = await gw('/accounts/credits/detail', { method: 'POST', body: { uid, refresh: true } })
    if (!result.ok) throw new Error(result.error || '读取积分明细失败')
    const payload = obj(result.data)
    if (payload.ok === false) throw new Error(str(payload.error) || '读取积分明细失败')
    return payload
  }, [uid], 0)

  const credits = detail.data ? obj(detail.data.credits) : fallback
  const packages = arr(credits.packages)
  const stamp = str(credits.updated_iso)

  return h('div', { className: 'wbx-stack' },
    detail.error ? h(Notice, { tone: 'bad' }, detail.error) : null,
    detail.loading && !detail.data ? h(Skeleton, { rows: 3 }) : null,
    h(KV, { k: '可用积分', v: `${fmtCredits(credits.remain)} / ${fmtCredits(credits.size)}` }),
    h(KV, { k: '已用', v: fmtCredits(credits.used) }),
    h(KV, {
      k: '更新时间',
      v: stamp
        ? `${stamp}${detail.data ? '（本次已向上游重读）' : '（列表轮询快照）'}`
        : '—',
    }),
    packages.length === 0
      ? h(Empty, null, detail.loading ? '正在读取积分包明细…' : '上游没有返回任何积分包')
      : h('div', { className: 'wbx-table-wrap', style: { maxHeight: '46vh' } },
          h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null,
              h('th', null, '来源'), h('th', { className: 'wbx-num' }, '剩余'),
              h('th', { className: 'wbx-num' }, '总额'), h('th', null, '到期'))),
            h('tbody', null, packages.slice(0, 200).map((row, index) => {
              const item = obj(row)
              const reason = str(item.grant_reason) || str(item.name) || '—'
              return h('tr', { key: index },
                h('td', { title: `${str(item.name)} · ${str(item.grant_reason)}` }, reason),
                h('td', { className: 'wbx-num' }, fmtCredits(item.remain)),
                h('td', { className: 'wbx-num' }, fmtCredits(item.size)),
                h('td', null, str(item.expire_time) || str(item.cycle_end_time) || '—'))
            })))),
    h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, busy: detail.loading, onClick: () => detail.reload() }, '重新读取'),
      h('span', { className: 'wbx-row-end' }),
      h(Btn, { mini: true, onClick: p.onClose }, '关闭')),
  )
}

function EditForm(props) {
  const p = props || {}
  const e = obj(p.editing)
  const account = obj(e.account)
  const [value, setValue] = React.useState(
    e.kind === 'field'
      ? str(e.field === 'note' ? account.note : account.group)
      // The override is null when inheriting; show it as an empty box rather than
      // the string "null" so clearing and inheriting look identical to the user.
      : (e.kind === 'reserve'
          ? (account.reserveCreditsOverride === null || account.reserveCreditsOverride === undefined
              ? ''
              : String(account.reserveCreditsOverride))
          : (e.kind === 'identity' ? 'WB' : '')),
  )
  const credits = obj(account.credits)
  const packages = arr(credits.packages)

  if (e.kind === 'credits') return h(CreditsDetail, { account, onClose: p.onClose })

  // A static API key account is a different animal from the generic text forms
  // below: the gateway probes the key against the billing endpoint before saving,
  // rejects anything without the CodeBuddy `ck_`/`pt_` prefix, and files the
  // account under 国内版 only. A single free-text field cannot say any of that.
  if (e.kind === 'apikey') return h(AddApiKeyAccountDialog, { onClose: p.onClose, onAdded: p.onAdded })

  const copy = {
    // 保留积分覆盖 (gateway v2.4.2+): `null` inherits the global/分版本 保留量,
    // `0` lets the balance run to zero, a positive number keeps that much back.
    // Sent as a number or null — the gateway validates it on /accounts/set.
    reserve: { label: '保留积分覆盖', hint: '留空 = 继承全局设置；0 = 不保留；正整数 = 自定义留底', path: '', body: v => ({}) },
    import: { label: '账号 JSON', hint: '粘贴导出的账号 JSON（数组或对象）', path: '/accounts/import', body: v => { try { return { data: JSON.parse(v) } } catch { return { data: v } } } },
    proxy: { label: '代理地址', hint: '例如 http://user:pass@127.0.0.1:7890，留空为直连', path: '', body: v => ({}) },
    identity: { label: '出站身份', hint: 'WB / VSC / CLI', path: '', body: v => ({}) },
  }[e.kind] || { label: '值', hint: '', path: '', body: v => ({}) }

  if (e.kind === 'proxy') {
    return h('div', { className: 'wbx-stack' },
      h('p', { className: 'wbx-muted' }, '代理出口槽在「网关 → 代理出口槽」里维护；这里把当前筛选的账号批量指到一个槽。'),
      h(Field, { label: '代理槽', value, placeholder: '槽 id 或留空改直连', onChange: setValue }),
      h('div', { className: 'wbx-row' },
        h('span', { className: 'wbx-row-end' }),
        h(Btn, { mini: true, onClick: p.onClose }, '取消')),
    )
  }

  if (e.kind === 'identity') {
    return h('div', { className: 'wbx-stack' },
      h('p', { className: 'wbx-muted' },
        '官方有两套出站身份、两条配额线；某条满了可以切到另一条继续用。切换会立刻落盘。'),
      h('div', { className: 'wbx-row' },
        [['workbuddy', '桌面端 WB'], ['vscode', 'VS Code'], ['cli', 'CLI']].map(([value, label]) =>
          h('button', {
            key: value,
            type: 'button',
            className: 'wbx-realm-btn',
            'data-selected': value === 'workbuddy' ? 'true' : 'false',
            onClick: () => setValue(value),
          }, label))),
      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, onClick: p.onClose }, '取消'),
        h(Btn, {
          mini: true,
          variant: 'primary',
          busy: p.busy === 'modal',
          onClick: async () => {
            await p.act('切换出站身份', '/accounts/product', { product: value || 'workbuddy' }, 'modal')
            p.onClose()
          },
        }, '应用到当前列表')),
    )
  }

  return h('div', { className: 'wbx-stack' },
    h('p', { className: 'wbx-muted' }, copy.hint),
    e.kind === 'import'
      ? h('textarea', {
          className: 'wbx-input wbx-textarea',
          rows: 8,
          value,
          onChange: event => setValue(event.target.value),
        })
      : e.kind === 'reserve'
        ? h(Field, { label: copy.label, value, placeholder: '留空继承全局；0 表示不保留', onChange: setValue })
        : h(Field, { label: copy.label, value, onChange: setValue }),
    h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, onClick: p.onClose }, '取消'),
      h(Btn, {
        mini: true,
        variant: 'primary',
        busy: p.busy === 'modal',
        onClick: async () => {
          if (e.kind === 'field') {
            const key = e.field === 'note' ? 'note' : 'group'
            await p.act(`设置${key}`, '/accounts/set', { uid: str(account.uid), [key]: value }, 'modal')
          } else if (e.kind === 'reserve') {
            // Blank clears the override (inherit); otherwise it must be a whole
            // number of credits. `null` is what the gateway reads as "inherit".
            const text = str(value).trim()
            const override = text === '' ? null : Number(text)
            if (override !== null && (!Number.isFinite(override) || override < 0)) {
              setValue(text)
              return
            }
            await p.act('设置保留积分', '/accounts/set', { uid: str(account.uid), reserveCreditsOverride: override }, 'modal')
          } else {
            await p.act(copy.label, copy.path, copy.body(value), 'modal')
          }
          p.onClose()
        },
      }, '保存'),
    ),
  )
}






// ---------------------------------------------------------------------------
// 添加账号 — the OAuth login flow
//
// The gateway exposes the login as three calls, and the panel must drive all three
// or the account never arrives:
//
//   POST /accounts/login/start   → { state, authUrl } — a URL the user opens
//   GET  /accounts/login/poll?state=…  → { status: pending|ok|error|expired, … }
//   POST /accounts/login/cancel  → abandon a state
//
// Before this existed the 添加 button called only `start` and showed its JSON as a
// notice, so clicking it did nothing a user could act on: no link to open, no
// polling, no confirmation. This dialog is the missing second and third steps.
//
// It polls at 2s while open (the gateway's own poll is a cheap GET), gives up with
// an explanation rather than spinning forever, and always offers the auth URL as a
// real link in case the browser blocked the automatic open.
// ---------------------------------------------------------------------------
const ADD_ACCOUNT_POLL_MS = 2000
/** The gateway expires a login state after this long; stop polling before that. */
const ADD_ACCOUNT_TIMEOUT_MS = 5 * 60 * 1000

function AddAccountDialog(props) {
  const p = props || {}
  /** '' | 'starting' | 'waiting' | 'done' | 'failed' */
  const [phase, setPhase] = React.useState('')
  const [error, setError] = React.useState('')
  const [session, setSession] = React.useState(null)
  const [status, setStatus] = React.useState('')
  const [pollCount, setPollCount] = React.useState(0)
  const [realmChoice, setRealmChoice] = React.useState(str(p.realm) === 'intl' ? 'intl' : 'cn')
  const [platform, setPlatform] = React.useState('CLI')
  const [slot, setSlot] = React.useState('')
  const timerRef = React.useRef(null)
  const startedAtRef = React.useRef(0)

  const slots = arr(p.proxySlots)
  const waiting = phase === 'waiting'

  function stopPolling() {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  // Always stop the timer when the dialog goes away — a poll that outlives its
  // dialog would keep hitting the gateway from a component nobody can see.
  React.useEffect(() => () => stopPolling(), [])

  async function poll(state) {
    try {
      const result = await gwData('/accounts/login/poll', { query: { state } })
      const payload = obj(result.payload)
      const next = str(payload.status)
      setStatus(str(payload.message) || next)
      if (next === 'ok' || payload.ok === true) {
        stopPolling()
        setPhase('done')
        if (typeof p.onAdded === 'function') await p.onAdded()
        return
      }
      if (next === 'error' || next === 'expired' || next === 'unknown') {
        stopPolling()
        setPhase('failed')
        setError(str(payload.message) || '登录未完成，请重新开始')
        return
      }
      if (Date.now() - startedAtRef.current > ADD_ACCOUNT_TIMEOUT_MS) {
        stopPolling()
        setPhase('failed')
        setError('等待超时（5 分钟）——请关闭后重新点「添加」，用新的链接再试。')
        return
      }
      setPollCount(count => count + 1)
      timerRef.current = setTimeout(() => { void poll(state) }, ADD_ACCOUNT_POLL_MS)
    } catch (caught) {
      // A transient poll failure must not kill the flow: the user may still be in
      // the browser. Keep waiting and show the reason.
      setStatus(`轮询出错，继续等待：${errText(caught)}`)
      if (Date.now() - startedAtRef.current > ADD_ACCOUNT_TIMEOUT_MS) {
        stopPolling()
        setPhase('failed')
        setError('等待超时（5 分钟）。')
        return
      }
      timerRef.current = setTimeout(() => { void poll(state) }, ADD_ACCOUNT_POLL_MS * 2)
    }
  }

  async function begin() {
    stopPolling()
    setPhase('starting')
    setError('')
    setStatus('')
    setSession(null)
    setPollCount(0)
    try {
      const body = { realm: realmChoice, platform }
      if (slot) body.proxySlot = slot
      const result = await gwAction('/accounts/login/start', body)
      if (!result.ok) throw new Error(result.message)
      const started = obj(result.payload)
      if (!str(started.authUrl) || !str(started.state)) {
        throw new Error('网关没有返回授权链接（authUrl/state）')
      }
      setSession(started)
      setPhase('waiting')
      startedAtRef.current = Date.now()
      // Opening a tab is a convenience, not the mechanism: `window.open` is blocked
      // in plenty of contexts, so the URL stays on screen as a link either way.
      try { window.open(str(started.authUrl), '_blank', 'noopener') } catch { /* link remains */ }
      timerRef.current = setTimeout(() => { void poll(str(started.state)) }, ADD_ACCOUNT_POLL_MS)
    } catch (caught) {
      setPhase('failed')
      setError(errText(caught))
    }
  }

  async function cancel() {
    stopPolling()
    const state = session && str(session.state)
    if (state) {
      // Best effort: a failed cancel is not worth blocking the dialog close on.
      try { await gwAction('/accounts/login/cancel', { state }) } catch { /* ignore */ }
    }
    setPhase('')
    setSession(null)
    setStatus('')
  }

  const authUrl = session ? str(session.authUrl) : ''

  return h('div', { className: 'wbx-stack' },
    // ---- explanation ----
    h('p', { className: 'wbx-muted' },
      '用浏览器完成一次 WorkBuddy 登录，登录成功后账号会自动加入号池。整个过程不需要手动复制 token。'),

    phase === 'done'
      ? h(Notice, { tone: 'ok' }, '账号已添加，列表马上刷新。')
      : null,
    error ? h(Notice, { tone: 'bad' }, error) : null,

    // ---- choices (only before starting) ----
    !phase || phase === 'failed'
      ? h('div', { className: 'wbx-update-grid' },
          h(SelectField, {
            label: '版本',
            value: realmChoice,
            options: [
              { value: 'cn', label: '国内版' },
              { value: 'intl', label: '国际版' },
            ],
            onChange: setRealmChoice,
          }),
          h(SelectField, {
            label: '客户端标识',
            value: platform,
            options: [
              { value: 'CLI', label: 'CLI（默认）' },
              { value: 'workbuddy', label: 'WorkBuddy 桌面版' },
              { value: 'vscode', label: 'VS Code 插件' },
            ],
            onChange: setPlatform,
          }),
          slots.length > 0
            ? h(SelectField, {
                label: '代理出口（可选）',
                value: slot,
                options: [{ value: '', label: '直连（不绑定）' }].concat(
                  slots.map(row => {
                    const item = obj(row)
                    return { value: str(item.id), label: str(item.label) || str(item.id) }
                  }),
                ),
                onChange: setSlot,
              })
            : null)
      : null,

    // ---- the link to open ----
    authUrl
      ? h('div', { className: 'wbx-stack' },
          h('p', { className: 'wbx-field-label' }, '在浏览器打开这个地址并完成登录：'),
          h('div', { className: 'wbx-row' },
            h('a', {
              className: 'wbx-update-link',
              href: authUrl,
              target: '_blank',
              rel: 'noreferrer',
            }, '打开授权页面 ↗'),
            h(Btn, { mini: true, variant: 'quiet', onClick: () => { void copyText(authUrl) } }, '复制链接')),
          h('p', { className: 'wbx-muted wbx-mono', style: { wordBreak: 'break-all' } }, authUrl))
      : null,

    // ---- live status ----
    waiting
      ? h('div', { className: 'wbx-row' },
          h(Pill, { tone: 'warn' }, '等待授权'),
          h('span', { className: 'wbx-muted' }, status || '已发起登录，等待浏览器完成…'),
          pollCount > 0 ? h('span', { className: 'wbx-muted' }, `· 已检查 ${fmtInt(pollCount)} 次`) : null)
      : null,

    phase === 'done'
      ? h('div', { className: 'wbx-row' },
          h(Pill, { tone: 'ok' }, '已添加'),
          h(Btn, { mini: true, variant: 'primary', onClick: p.onClose }, '完成'))
      : h('div', { className: 'wbx-row' },
          !waiting
            ? h(Btn, {
                mini: true,
                variant: 'primary',
                busy: phase === 'starting',
                onClick: begin,
              }, phase === 'failed' ? '重新开始' : '开始登录')
            : null,
          waiting ? h(Btn, { mini: true, variant: 'quiet', onClick: cancel }, '取消登录') : null,
          waiting ? null : h(Btn, { mini: true, variant: 'quiet', onClick: p.onClose }, '关闭')),
  )
}

/**
 * Copy text to the clipboard.
 *
 * `navigator.clipboard` needs a secure context and permission, so the fallback is
 * the old selection trick — the auth URL is long and hand-copying it is the one
 * thing that would make this flow painful.
 */
async function copyText(text) {
  const value = str(text)
  if (!value) return
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(value)
      return
    }
  } catch { /* fall through */ }
  try {
    const area = document.createElement('textarea')
    area.value = value
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  } catch { /* nothing else to try */ }
}

// ---------------------------------------------------------------------------
// 添加 API Key 账号 — 静态密钥（CodeBuddy 签发）
//
// The gateway's `/accounts/add-api-key` is deliberately strict, and the panel has
// to surface all three rules or the user just sees a 400 with no path forward:
//
//   * the field is `key` (not `apiKey` — that mismatch made the old button fail
//     every time with "key is required");
//   * the value must carry the CodeBuddy `ck_` / `pt_` prefix, because these keys
//     cannot go through the device flow at all;
//   * the account is filed under 国内版 — the gateway hard-codes `realm: "cn"`.
//     国际版 has no static-key path; that exit only accepts an OAuth sign-in.
//
// Saving is "probe first, then persist": the gateway tests the key against the
// billing endpoint and refuses to write an account whose probe fails, so a bad key
// can never reach the pool and start failing requests one by one.
// ---------------------------------------------------------------------------
function AddApiKeyAccountDialog(props) {
  const p = props || {}
  const [key, setKey] = React.useState('')
  const [nickname, setNickname] = React.useState('')
  const [uid, setUid] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [done, setDone] = React.useState(false)

  const trimmed = str(key).trim()
  // Mirror the gateway's own prefix test so the user learns the rule before the
  // round trip, not from a 400.
  const looksStatic = /^(ck_|pt_)/.test(trimmed)

  async function save() {
    if (!trimmed) {
      setNotice({ tone: 'bad', text: '请粘贴 API Key' })
      return
    }
    if (!looksStatic) {
      setNotice({ tone: 'bad', text: '这不是静态 API Key：应以 ck_ 或 pt_ 开头（CodeBuddy API 控制台签发）' })
      return
    }
    setBusy('save')
    setNotice(null)
    try {
      // Called directly rather than through `act`: the gateway's rejection here is
      // the *probe* result ("the key did not pass the balance probe: …"), and that
      // sentence is the only thing that tells the user whether the key is wrong or
      // the account is out of credit. `act` collapses it into a generic notice.
      const outcome = await gwAction('/accounts/add-api-key', {
        key: trimmed,
        ...(str(nickname).trim() ? { nickname: str(nickname).trim() } : {}),
        ...(str(uid).trim() ? { uid: str(uid).trim() } : {}),
      })
      if (!outcome.ok) {
        setNotice({ tone: 'bad', text: `添加失败：${str(outcome.message) || '网关拒绝了这把 Key'}` })
        return
      }
      setDone(true)
      if (typeof p.onAdded === 'function') await p.onAdded()
    } catch (error) {
      setNotice({ tone: 'bad', text: `添加失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  return h('div', { className: 'wbx-stack' },
    h('p', { className: 'wbx-muted' },
      '粘贴 CodeBuddy API 控制台签发的静态 Key（ck_ / pt_ 开头）。保存前网关会拿它打一次额度端点校验，'
      + '校验不过不会落盘。'),
    h(Notice, { tone: 'info' },
      '静态 Key 只能归到「国内版」。国际版没有静态 Key 通道，请用「添加」走浏览器登录。'),
    notice ? h(Notice, { tone: notice.tone }, notice.text) : null,
    done ? h(Notice, { tone: 'ok' }, '已添加；账号列表刷新后可见。') : null,
    h(Field, {
      label: 'API Key',
      type: 'password',
      value: key,
      placeholder: 'ck_... 或 pt_...',
      onChange: setKey,
    }),
    h('div', { className: 'wbx-row' },
      h(Field, {
        label: '备注名（可选）',
        value: nickname,
        placeholder: '留空则由网关生成',
        onChange: setNickname,
      }),
      h(Field, {
        label: 'UID（可选，Key 无法解析时填写）',
        value: uid,
        placeholder: '留空则从 Key 推导',
        onChange: setUid,
      })),
    h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, onClick: p.onClose }, done ? '完成' : '取消'),
      done ? null : h(Btn, { mini: true, variant: 'primary', busy: busy === 'save', onClick: save }, '校验并添加')),
  )
}

    // ===== src/client/05b-models.js =====
// ---------------------------------------------------------------------------
// 模型倍率 — what each exit charges, and what just changed
//
// The upstream moves multipliers whenever it likes, and the same model id can cost
// different things on 国内版 and 国际版. Two questions follow, and this panel answers
// both side by side instead of making the reader toggle between exits:
//
//   1. 现在多少钱  — every model's multiplier, per exit, with the two exits paired
//                    by id so a discrepancy is one row rather than a memory test;
//   2. 刚刚变了什么 — a refresh re-reads both exits, diffs against the last reading
//                    (kept by the Host, so it survives a page reload) and lists
//                    added / removed / re-priced models.
//
// It never writes a price. `/v1/models` is a read; the only mutating call is
// `/catalog/refresh`, which asks the gateway to re-pull its own catalogue from
// upstream — the same button the 网关 page already has.
// ---------------------------------------------------------------------------

/** Format a parsed multiplier the way the badge does, or '—'. */
function multiplierText(value) {
  if (value === null || value === undefined) return '—'
  const number = num(value)
  if (!Number.isFinite(number)) return '—'
  return number === 0 ? '免费' : `${number.toFixed(2)}x`
}

/** How a comparison row should read at a glance. */
function multiplierVerdict(row) {
  const r = obj(row)
  switch (str(r.verdict)) {
    case 'differs': return { tone: 'warn', label: '两版不同' }
    case 'cn-only': return { tone: 'idle', label: '仅国内版' }
    case 'intl-only': return { tone: 'idle', label: '仅国际版' }
    case 'unknown': return { tone: 'bad', label: '倍率未解析' }
    default: return { tone: 'ok', label: '一致' }
  }
}

/** The small "N 分钟前" line under a snapshot stamp. */
function snapshotAge(fetchedAt) {
  const stamp = str(fetchedAt)
  if (!stamp) return '尚未读取'
  return fmtIso(stamp)
}

/** Keep realm-specific backend descriptions instead of merging their releases. */
function releaseDescription(row) {
  const descriptions = obj(row.descriptions)
  const cn = str(descriptions.cn)
  const intl = str(descriptions.intl)
  if (cn && intl && cn !== intl) return `国内版：${cn}；国际版：${intl}`
  return cn || intl
}

/** A dated backend release is not a new WorkBuddy request id. */
function modelReleaseBadge(release) {
  const version = str(release)
  if (!version) return null
  return h('div', { className: 'wbx-muted' },
    version === '1214'
      ? '目录标注后端 1214'
      : `目录文案写 ${version}（非指纹证明）`)
}

function ModelsModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [filter, setFilter] = React.useState('')
  const [onlyDiff, setOnlyDiff] = React.useState(false)

  // GET reads the snapshot the Host already has (no network). The first mount does
  // one POST so a fresh install is not blank; after that the page only re-reads
  // when asked, because each POST may hit the gateway's 30s catalogue cooldown.
  // Poll the Host snapshot. This is a *local* read (`GET /models`), so it costs the
  // gateway nothing and never touches upstream; it exists so that when another tab,
  // another person, or the Host's own background check re-reads the catalogue, this
  // page picks the change up without the user pressing anything.
  const state = useLoader(fetchModels, [], pollMs * 4)
  const [readings, setReadings] = React.useState([])

  const data = obj(state.data)
  const cn = obj(data.cn)
  const intl = obj(data.intl)
  const compare = obj(data.compare)
  const rows = arr(compare.rows)
  const totals = obj(compare.totals)
  const history = arr(data.changes)
  const watcher = obj(data.watcher)
  /** Raw upstream truth: real price after promotions, and the promotions themselves. */
  const upstream = obj(data.upstream)
  const upRealms = obj(upstream.realms)
  const upIntl = obj(upRealms.intl)
  const upCn = obj(upRealms.cn)
  const promotions = arr(upstream.promotions)
  const tierPairs = arr(upstream.pairs)

  /**
   * A lookup from model id → upstream truth row.
   *
   * `upstream.realms.<realm>.models` already carries both numbers (the gateway's
   * published value and the upstream's real one) plus whether they disagree, so
   * the table below can show the truth without re-deriving it.
   */
  const upstreamById = React.useMemo(() => {
    const map = new Map()
    for (const realm of ['intl', 'cn']) {
      const block = obj(upRealms[realm])
      for (const row of arr(block.models)) {
        const item = obj(row)
        if (!map.has(str(item.id))) map.set(str(item.id), { ...item, realm })
      }
    }
    return map
  }, [upRealms])

  const upstreamByRealmId = React.useMemo(() => {
    const map = new Map()
    for (const realm of ['intl', 'cn']) {
      for (const row of arr(obj(upRealms[realm]).models)) {
        const item = obj(row)
        map.set(`${realm}:${str(item.id)}`, item)
      }
    }
    return map
  }, [upRealms])

  const flashEvidence = React.useMemo(() => {
    const result = { cn: null, intl: null }
    for (const realm of ['cn', 'intl']) {
      const row = rows.find(item => str(item.id) === 'deepseek-v4.1-flash')
      const model = obj(upRealms[realm]).models?.find(item => str(obj(item).id) === 'deepseek-v4.1-flash')
      const release = str(obj(model).backendRelease)
      const credits = realm === 'cn' ? row?.cnCredits : row?.intlCredits
      if (model || credits) result[realm] = { release, credits: str(credits), model: obj(model) }
    }
    return result
  }, [rows, upRealms])

  /** Only active promotions belong in the "running" table. */
  const activePromotions = React.useMemo(
    () => promotions.filter(item => obj(item).active === true),
    [promotions],
  )

  const hasSnapshot = str(cn.fetchedAt) || str(intl.fetchedAt)

  // The snapshot is empty on a fresh install, so seed it once with a real read.
  // `POST` (not the gateway's refresh) is deliberate: it only reads the catalogue
  // the gateway already has, so opening the tab never touches upstream.
  React.useEffect(() => {
    if (hasSnapshot || busy) return
    void takeReading(false, true)
  }, [hasSnapshot])

  /**
   * Read both exits.
   *
   * `refresh` also asks the gateway to re-pull from upstream. That call is rate
   * limited (30s per exit), and the gateway answers ok:false with a reason when it
   * declines — surfaced as a note, not an error, because the reading still
   * succeeds either way.
   */
  async function takeReading(refresh, silent) {
    setBusy(refresh ? 'refresh' : 'read')
    if (!silent) setNotice(null)
    try {
      const payload = await readModels({ realm: 'both', refresh: refresh === true })
      setReadings(arr(payload.readings))
      await state.reload()
      if (silent) return
      const notes = []
      for (const item of arr(payload.readings)) {
        const reading = obj(item)
        const name = reading.realm === 'intl' ? '国际版' : '国内版'
        if (!reading.ok) {
          notes.push(`${name}读取失败：${str(reading.error) || '未知错误'}`)
          continue
        }
        if (reading.first === true) {
          notes.push(`${name}首次读取 ${fmtInt(reading.count)} 个模型`)
        } else {
          const moved = num(reading.changed) + num(reading.added) + num(reading.removed)
          notes.push(moved > 0
            ? `${name}：变价 ${fmtInt(reading.changed)} · 新增 ${fmtInt(reading.added)} · 下线 ${fmtInt(reading.removed)}`
            : `${name}：倍率无变化`)
        }
        if (str(reading.refreshNote)) notes.push(`${name} ${str(reading.refreshNote)}`)
      }
      setNotice({
        tone: arr(payload.readings).every(item => obj(item).ok === true) ? 'ok' : 'warn',
        text: notes.join('；') || '已读取',
      })
    } catch (error) {
      if (!silent) setNotice({ tone: 'bad', text: `读取模型倍率失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  const visibleRows = React.useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return rows.filter(row => {
      const item = obj(row)
      if (onlyDiff && str(item.verdict) === 'same') return false
      if (!needle) return true
      return str(item.id).toLowerCase().includes(needle) || str(item.name).toLowerCase().includes(needle)
    })
  }, [rows, filter, onlyDiff])

  const changedRows = React.useMemo(() => {
    // Flatten the per-reading diffs: the panel wants "this refresh changed these",
    // not a per-realm structure the reader has to reassemble.
    const out = []
    for (const item of readings) {
      const reading = obj(item)
      if (!reading.ok) continue
      for (const row of arr(reading.changedDetail)) {
        const detail = obj(row)
        out.push({ realm: str(reading.realm), id: str(detail.id), from: detail.from, to: detail.to })
      }
    }
    return out
  }, [readings])

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    state.error ? h(Notice, { tone: 'bad' }, state.error) : null,

    // ---- 概览 ----
    h(Card, {
      title: '模型倍率',
      sub: '国内版与国际版分开读取；上游调整后点「重新读取」即可拿到最新倍率',
      side: h('div', { className: 'wbx-row' },
        h(Chip, { tone: 'idle' }, `国内版 ${fmtInt(totals.cn)}`),
        h(Chip, { tone: 'idle' }, `国际版 ${fmtInt(totals.intl)}`),
        num(totals.differs) > 0 ? h(Chip, { tone: 'warn' }, `${fmtInt(totals.differs)} 个两版不同`) : null,
        h(Btn, { mini: true, busy: busy === 'read', onClick: () => takeReading(false, false) }, '重新读取'),
        h(Btn, { mini: true, variant: 'primary', busy: busy === 'refresh', onClick: () => takeReading(true, false) }, '向上游刷新')),
    },
      h('div', { className: 'wbx-update-grid' },
        h(KV, { k: '国内版读取于', v: snapshotAge(cn.fetchedAt) }),
        h(KV, { k: '国际版读取于', v: snapshotAge(intl.fetchedAt) }),
        h(KV, { k: '两版差异', v: num(totals.differs) > 0 ? `${fmtInt(totals.differs)} 个模型倍率不同` : '无差异' }),
        h(KV, { k: '单边模型', v: `${fmtInt(totals.only)} 个` }),
        num(totals.unknown) > 0
          ? h(KV, { k: '倍率未解析', v: h('span', { style: { color: 'var(--wbx-bad)' } }, `${fmtInt(totals.unknown)} 个（上游字段异常）`) })
          : null,
        h(KV, {
          k: '后台巡检',
          // The watcher re-reads only the gateway's cached catalogue, so this says
          // what it is and is not allowed to touch.
          v: watcher.enabled === true
            ? `每 ${fmtInt(watcher.intervalMinutes)} 分钟（只读网关缓存）`
            : '已关闭',
        }),
        watcher.enabled === true && str(watcher.nextRunAt)
          ? h(KV, { k: '下次巡检', v: fmtIso(watcher.nextRunAt) })
          : null,
        watcher.lastError
          ? h(KV, { k: '巡检上次错误', v: h('span', { style: { color: 'var(--wbx-bad)' } }, str(watcher.lastError)) })
          : null),
      h('p', { className: 'wbx-muted' },
        '「重新读取」只读网关已有的目录（不发上游请求）；「向上游刷新」会让网关重新拉一次上游目录，'
        + '同一版本 30 秒内只能拉一次，被限流时网关会说明还有多久可再试。'),
      h(Notice, { tone: 'info' },
        'DeepSeek 官方 1214 是后端升级，不是 WorkBuddy 新 ID。2026-12-15 10:24 +08:00 最小流式请求实测国际版 credit=0；'
        + 'WorkBuddy 响应未提供 system_fingerprint / model_version，故不据旧目录文案或 384K 上限断言版本。'),
    ),

    ['intl', 'cn'].map(realm => {
      const evidence = flashEvidence[realm]
      if (!evidence) return null
      const isIntl = realm === 'intl'
      const promo = promotions.find(item => obj(item).id === 'deepseek-v4.1-flash-free-now' && obj(item).realm === realm)
      const hyFree = promotions.find(item => arr(obj(item).modelIds).includes('hy4flash-free')
        && obj(item).realm === realm && obj(item).active === true)
      const hint = isIntl
        ? `2026-12-15 10:24 +08:00 实测 credit=0；目录倍率 ${evidence.credits || '未知'}。`
        : `当前目录倍率 ${evidence.credits || '未知'}，未见与国际版相同的零积分依据。`
      return h(Card, {
        key: realm,
        title: `${isIntl ? '国际版' : '国内版'} DeepSeek Flash · 版本与费用状态`,
        sub: '版本与费用分开取证，不把活动期限或输出上限当作模型指纹',
      },
        h('div', { className: 'wbx-update-grid' },
          h(KV, { k: '调用 ID', v: 'deepseek-v4.1-flash' }),
          h(KV, { k: '当前费用', v: hint }),
          h(KV, { k: '后端版本指纹', v: '响应未提供 · 无法证实 1214' }),
          h(KV, { k: '目录文案', v: evidence.release ? `写 ${evidence.release}，仅作参考` : '未标日期版本' }),
          isIntl
            ? h(KV, { k: 'DeepSeek Free now 截止', v: obj(promo).validUntil ? fmtIso(obj(promo).validUntil) : '未见活动字段' })
            : h(KV, { k: '当前计费依据', v: '目录倍率非 0；其他赠送与抵扣另计' })),
        isIntl
          ? h('p', { className: 'wbx-muted' },
              '您补充的「DeepSeek 免费至 12 月底」在当前活动字段中未获证实：DeepSeek Free now 截止见上。'
              + `hy4flash-free 是另一个模型的活动（截止 ${obj(hyFree).validUntil ? fmtIso(obj(hyFree).validUntil) : '见活动表'}），不能用来解释 DeepSeek。`
              + '本次实测零积分不代表无限额或持续免费，仍受账号与每日配额限制。')
          : null,
      )
    }),

    // ---- 本次刷新改了什么 ----
    changedRows.length > 0
      ? h(Card, {
          title: '本次刷新检出的变价',
          sub: '与上一次读取相比',
          side: h(Btn, { mini: true, variant: 'quiet', onClick: () => { setReadings([]) } }, '清除'),
        },
        h('div', { className: 'wbx-table-wrap' },
          h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null,
              h('th', null, '版本'), h('th', null, '模型'), h('th', { className: 'wbx-num' }, '原倍率'),
              h('th', { className: 'wbx-num' }, '现倍率'), h('th', null, '方向'))),
            h('tbody', null, changedRows.map((row, index) => {
              const before = num(row.from)
              const after = num(row.to)
              const up = Number.isFinite(before) && Number.isFinite(after) ? after > before : null
              return h('tr', { key: `${row.realm}-${row.id}-${index}` },
                h('td', null, row.realm === 'intl' ? '国际版' : '国内版'),
                h('td', { className: 'wbx-mono' }, row.id),
                h('td', { className: 'wbx-num' }, multiplierText(row.from)),
                h('td', { className: 'wbx-num' }, multiplierText(row.to)),
                h('td', null, up === null
                  ? h(Chip, { tone: 'idle' }, '无法比较')
                  : h(Chip, { tone: up ? 'bad' : 'ok' }, up ? '涨价' : '降价')))
            })))),
      )
      : null,

    // ---- 正在进行的优惠活动 ----
    //
    // The upstream expresses a time-limited price cut as a `modelPromotions`
    // entry with a date window, and the gateway does not parse that field at all.
    // Showing it here is the only way the window (and its deadline) is visible.
    activePromotions.length > 0
      ? h(Card, {
          title: '正在进行的优惠活动',
          sub: '来自上游 /v3/config 的 modelPromotions；网关自身不解析这个字段',
          side: h(Chip, { tone: 'ok' }, `${fmtInt(activePromotions.length)} 个进行中`),
        },
        h('div', { className: 'wbx-table-wrap' },
          h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null,
                h('th', null, '活动'), h('th', null, '渠道'), h('th', null, '适用模型'),
              h('th', { className: 'wbx-num' }, '折后价'), h('th', null, '截止'))),
            h('tbody', null, activePromotions.map((row, index) => {
              const item = obj(row)
              const factor = item.factor === null || item.factor === undefined ? null : num(item.factor)
              return h('tr', { key: `${str(item.realm)}-${str(item.id)}-${index}` },
                h('td', null,
                  h(Chip, { tone: 'ok' }, str(item.label) || '优惠'),
                  h('div', { className: 'wbx-mono' }, str(item.id)),
                  str(item.hoverText) ? h('div', { className: 'wbx-muted' }, str(item.hoverText)) : null),
                h('td', null, str(item.realm) === 'intl' ? '国际版' : '国内版'),
                h('td', { className: 'wbx-mono' }, arr(item.modelIds).map(str).join('、')),
                h('td', { className: 'wbx-num' },
                  factor === 0 ? h('b', null, '免费') : multiplierText(factor)),
                h('td', { className: 'wbx-mono' },
                  str(item.validUntil) ? fmtIso(item.validUntil) : '长期'))
            })))),
      )
      : null,

    // ---- 免费优先路由 ----
    //
    // The Host mirrors the live catalogue and the gateway's adaptive alias.
    // Free candidates come first, paid ones are only a fallback.
    h(RoutingCard, { onNotice: setNotice }),

    // ---- 双版对照 ----
    h(Card, {
      title: '双版倍率对照',
      sub: '「国际版上游价」按上游活动折算；与「网关价」不同时标红。版本说明按两版目录原文保留',
      side: h('div', { className: 'wbx-row' },
        h(Field, {
          className: 'wbx-input--mini',
          value: filter,
          placeholder: '筛选模型',
          onChange: value => setFilter(value),
        }),
        h(SwitchLine, { checked: onlyDiff, onChange: setOnlyDiff }, '只看差异')),
    },
      !hasSnapshot
        ? (busy ? h(Skeleton, { rows: 5 }) : h(Empty, null, '还没有读取过模型倍率；点「向上游刷新」拉一次。'))
        : visibleRows.length === 0
          ? h(Empty, null, onlyDiff ? '两个版本的倍率完全一致' : '没有符合筛选的模型')
          : h('div', { className: 'wbx-table-wrap' },
              h('table', { className: 'wbx-table' },
                h('thead', null, h('tr', null,
                  h('th', null, '模型 ID'),
                  h('th', null, '名称'),
                  h('th', { className: 'wbx-num' }, '国内版'),
                  h('th', { className: 'wbx-num' }, '国际版'),
                  h('th', { className: 'wbx-num' }, '上游价'),
                  h('th', null, '对照'))),
                h('tbody', null, visibleRows.map(row => {
                  const item = obj(row)
                  const verdict = multiplierVerdict(item)
                  const truth = upstreamById.get(str(item.id)) || {}
                  // The published cell shows what the gateway says; the upstream cell
                  // shows what is actually charged. A mismatch is the whole reason
                  // this column exists, so it is called out rather than averaged.
                  const realValue = truth.value
                  const mismatch = truth.mismatch === true
                  return h('tr', { key: str(item.id) },
                    h('td', { className: 'wbx-mono', title: str(item.id) }, str(item.id)),
                    h('td', { title: releaseDescription(item) || str(item.name) },
                      h('div', null, str(item.name) || '—'),
                      str(item.id) === 'deepseek-v4.1-flash'
                        ? h('div', { className: 'wbx-muted' }, '后端版本未由指纹确认')
                        : modelReleaseBadge(obj(upstreamByRealmId.get(`intl:${str(item.id)}`)).backendRelease
                          || obj(upstreamByRealmId.get(`cn:${str(item.id)}`)).backendRelease)),
                    h('td', { className: 'wbx-num' },
                      str(item.cnCredits)
                        ? h('span', { title: `上游原文 ${str(item.cnCredits)}` }, multiplierText(item.cn))
                        : h('span', { className: 'wbx-muted' }, '未上架')),
                    h('td', { className: 'wbx-num' },
                      str(item.intlCredits)
                        ? h('span', { title: `上游原文 ${str(item.intlCredits)}` }, multiplierText(item.intl))
                        : h('span', { className: 'wbx-muted' }, '未上架')),
                    h('td', { className: 'wbx-num' },
                      truth.value === undefined || truth.value === null
                        ? h('span', { className: 'wbx-muted' }, '—')
                        : mismatch
                          ? h('b', { style: { color: 'var(--wbx-bad)' }, title: '网关显示与上游真实报价不一致' },
                              `${multiplierText(realValue)} ≠`)
                          : h('span', null, multiplierText(realValue)),
                      str(truth.promotionLabel)
                        ? h('span', { className: 'wbx-mini-chip', 'data-tone': 'ok' }, str(truth.promotionLabel))
                        : null),
                    h('td', null, h(Chip, { tone: verdict.tone }, verdict.label)))
                })))),
    ),

    // ---- 变价历史（Host 保留的最近若干次） ----
    history.length > 0
      ? h(Card, { title: '变价历史', sub: `最近 ${fmtInt(history.length)} 次有变化的读取` },
          h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '时间'), h('th', null, '版本'),
                h('th', { className: 'wbx-num' }, '变价'), h('th', { className: 'wbx-num' }, '新增'),
                h('th', { className: 'wbx-num' }, '下线'), h('th', null, '明细'))),
              h('tbody', null, history.map((row, index) => {
                const item = obj(row)
                const detail = arr(item.detail)
                return h('tr', { key: index },
                  h('td', { className: 'wbx-mono' }, fmtIso(item.at)),
                  h('td', null, str(item.realm) === 'intl' ? '国际版' : '国内版'),
                  h('td', { className: 'wbx-num' }, fmtInt(item.changed)),
                  h('td', { className: 'wbx-num' }, fmtInt(item.added)),
                  h('td', { className: 'wbx-num' }, fmtInt(item.removed)),
                  h('td', { className: 'wbx-muted', title: detail.map(d => `${str(obj(d).id)} ${multiplierText(obj(d).from)}→${multiplierText(obj(d).to)}`).join('\n') },
                    detail.length > 0
                      ? detail.slice(0, 3).map(d => `${str(obj(d).id)} ${multiplierText(obj(d).from)}→${multiplierText(obj(d).to)}`).join('；')
                      : '—'))
              })))),
        )
      : null,
  )
}
/**
 * 免费优先路由 — put free models first, keep paid only as a fallback.
 * The Host mirrors the gateway's adaptive alias and current catalogue prices,
 * so an advertised free base id stays first and a paid `-sg` fallback is demoted.
 */
function RoutingCard(props) {
  const p = props || {}
  const [plan, setPlan] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [realm, setRealm] = React.useState('intl')

  React.useEffect(() => { void load() }, [realm])

  async function load() {
    try {
      const data = await fetchModelRouting()
      setPlan(obj(obj(data).plan)[realm] || null)
    } catch {
      setPlan(null)
    }
  }

  async function apply(order) {
    setBusy('apply')
    try {
      const result = await applyModelRouting(order, realm)
      if (typeof p.onNotice === 'function') {
        p.onNotice({ tone: 'ok', text: str(result.message) || '已应用' })
      }
      await load()
    } catch (error) {
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'bad', text: `应用失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  const order = arr(plan && plan.order)
  const free = arr(plan && plan.free)
  const paid = arr(plan && plan.paid)
  const demoted = plan && plan.leadDemoted === true

  return h(Card, {
    title: '免费优先路由',
    sub: '每日活跃按「先免费、无免费可用才用付费」的顺序尝试',
    side: h('div', { className: 'wbx-row' },
      h(SelectField, {
        label: '',
        value: realm,
        options: [
          { value: 'intl', label: '国际版' },
          { value: 'cn', label: '国内版' },
        ],
        onChange: setRealm,
      }),
      h(Btn, { mini: true, busy: busy === 'apply', onClick: () => apply(order) }, '按此顺序应用'),
      h(Btn, { mini: true, variant: 'quiet', busy: busy === 'apply', onClick: () => apply([]) }, '恢复自动')),
  },
    demoted
      ? h(Notice, { tone: 'warn' },
          `网关自动顺序首位「${str(arr(plan && plan.automatic)[0])}」是付费模型`
          + (plan.demotionReason === 'alias' ? '（其出站别名指向收费通道）' : '')
          + '，已排到免费模型之后。')
      : null,
    !plan
      ? h(Empty, null, '还没读到上游报价；先在上面点「向上游刷新」。')
      : h('div', { className: 'wbx-stack' },
          h('p', { className: 'wbx-field-label' }, '应用后的尝试顺序：'),
          h('div', { className: 'wbx-row' },
            order.length === 0
              ? h('span', { className: 'wbx-muted' }, '（无候选）')
              : order.map((id, index) => h(Chip, {
                  key: `${id}-${index}`,
                  tone: index < free.length ? 'ok' : 'warn',
                }, `${index + 1}. ${id}`))),
          h('p', { className: 'wbx-muted' },
            `免费 ${fmtInt(free.length)} 个、付费 ${fmtInt(paid.length)} 个；`
            + (paid.length > 0
                ? '只有全部免费候选失败时才会用到付费模型。'
                : '当前没有付费回退项。')),
          arr(plan && plan.stored).length > 0
            ? h('p', { className: 'wbx-muted' }, `网关当前固定顺序：${arr(plan && plan.stored).join(' → ')}`)
            : h('p', { className: 'wbx-muted' }, '网关当前为自动模式（未固定候选列表）。')),
  )
}

    // ===== src/client/06-automation.js =====
// ---------------------------------------------------------------------------
// 自动化
//
// Two halves, matching the gateway's own automation page:
//   国际版每日签到 — per-day lightweight conversation / web-channel check-in that
//                    triggers the official daily-activity Bonus Pack (+30/+50)
//   国内版每日福利  — Buddy 加油站签到、猫猫旅行、连登管家与抽奖、夜猫子任务
// plus 一次性 / 活动福利 below them.
//
// Every number is read from the gateway. The two "累计/已获取" totals are computed
// with the exact rules the gateway's own page uses:
//   cn    → `/accounts/credits/grants` rows of realm cn whose grant_reason mentions
//           签到/成长/活动/裂变, or whose package name mentions 裂变; sum of `size`
//   intl  → rows of realm intl that are a Bonus Pack or an activity grant
// A value the gateway does not report is shown as "—" rather than invented.
//
// Balances are a snapshot the gateway only re-reads on an explicit refresh, and the
// daily-benefit routes do not refresh it (unlike `/tasks/run`, which refreshes each
// account itself). Every action here therefore ends with a balance refresh of the
// accounts it touched — see `settleCredits` in 01-base.js. Without that step a
// sign-in left the panel showing the balance from before the sign-in, which reads
// as "签到成功但积分没变".
// ---------------------------------------------------------------------------

const TASK_STATUS_LABELS = {
  claimed: '已领取',
  not_accepted: '未接收',
  locked: '未解锁',
  available: '可完成',
  done: '已完成',
  pending: '进行中',
}

function taskStatusLabel(status) {
  const text = str(status).toLowerCase()
  return TASK_STATUS_LABELS[text] || text || '—'
}

/** `600` seconds → `10m00s`, the way the gateway's own status line writes it. */
function fmtBudget(seconds) {
  const total = Math.max(0, Math.round(num(seconds)))
  if (!total) return '—'
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${minutes}m${String(rest).padStart(2, '0')}s`
}

/** Local calendar day as `YYYY-MM-DD`, for comparing a stored timestamp. */
function localDay(value) {
  const text = str(value)
  if (!text) return ''
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? match[0] : ''
}

function todayKey() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/**
 * 已获取福利总积分 — the gateway's own filter, applied to /accounts/credits/grants.
 *
 * The CN rule reads `grant_reason`, which the upstream fills in. The intl payload
 * carries no such field — an intl Bonus Pack comes back as `name: 'Bonus Pack'`
 * with `grant_reason: 'Campaign gift'` — so only the package name identifies the
 * daily-activity reward there. Matching on an inference field the payload never
 * contains made the intl total permanently zero.
 */
function welfareTotal(rows, realm) {
  const wanted = arr(rows).map(obj).filter(row => str(row.realm) === realm)
  if (realm === 'intl') {
    return wanted
      .filter(row => str(row.name) === 'Bonus Pack' || str(row.grant_reason).includes('活跃'))
      .reduce((sum, row) => sum + num(row.size), 0)
  }
  return wanted
    .filter(row => {
      const reason = str(row.grant_reason)
      const name = str(row.name)
      return ['签到', '成长', '活动', '裂变'].some(token => reason.includes(token)) || name.includes('裂变')
    })
    .reduce((sum, row) => sum + num(row.size), 0)
}

/**
 * How many more days the growth streak needs for its next tier, or null.
 *
 * `summary` carries `tiers` (7d/14d/28d) but not the upstream
 * `next_tier_remaining`; deriving it from the tier list keeps the tile honest
 * without guessing at the gateway's internal field names.
 */
function firstTierRemaining(summary, days) {
  if (days === null || days === undefined) return null
  const tiers = arr(obj(summary).tiers)
    .map(row => num(obj(row).days))
    .filter(value => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b)
  const next = tiers.find(value => value > days)
  return next === undefined ? null : next - days
}

/**
 * The label of the next unredeemed tier ("7d" / "14d" / "28d"), or '首档'.
 *
 * Tiers come from `summary.tiers` as `{tier, days, ...}`; sorting by `days` and
 * taking the first one above the current streak gives the tier the sub-line is
 * counting towards, so it names the real tier instead of a hard-coded guess.
 */
function firstTierLabel(summary, days) {
  if (days === null || days === undefined) return '首档'
  const next = arr(obj(summary).tiers)
    .map(row => ({ label: str(obj(row).tier), days: num(obj(row).days) }))
    .filter(item => Number.isFinite(item.days) && item.days > days)
    .sort((a, b) => a.days - b.days)[0]
  return next && next.label ? `${next.label}` : '首档'
}

/** A big labelled tile, used across all sections. */
function AutoTile(props) {
  const p = props || {}
  return h('div', { className: 'wbx-auto-tile', 'data-tone': p.tone || undefined, title: p.title || undefined },
    h('p', { className: 'wbx-auto-tile-k' }, p.label || ''),
    h('div', { className: 'wbx-auto-tile-v', 'data-tone': p.tone || undefined }, p.value),
    p.sub ? h('p', { className: 'wbx-auto-tile-s' }, p.sub) : null)
}

/**
 * Cat travel state, with the gateway page's precedence and a bit more detail.
 *
 * Order matters: a cat that is out travelling or has arrived keeps that label even
 * once today's quota is spent — checking the daily cap first would report a
 * travelling cat as "today done" and hide the reward waiting to be collected.
 *
 * `arrive_at` / `server_now` are epoch seconds, so the remaining time is measured
 * against the gateway's clock, not the browser's.
 */
function catTravelState(travel) {
  const t = obj(travel)
  const state = str(t.state)
  const reward = num(t.reward_credit)
  const now = num(t.server_now)
  const arrive = num(t.arrive_at)
  const remaining = arrive > 0 && now > 0 ? Math.max(0, arrive - now) : 0
  const clockOf = epochSeconds => {
    const date = new Date(epochSeconds * 1000)
    if (Number.isNaN(date.getTime())) return ''
    try {
      return date.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false })
    } catch {
      return ''
    }
  }

  if (state === 'arrived') {
    return {
      label: '待领奖',
      tone: 'warn',
      detail: reward > 0 ? `奖励 +${fmtInt(reward)} 积分，点「猫猫旅行」领取` : '奖励待领取',
      buttonHint: '领取旅行奖励',
    }
  }
  if (state === 'traveling') {
    const parts = []
    if (remaining > 0) {
      const at = clockOf(arrive)
      parts.push(at ? `预计 ${at} 归来 · 剩余 ${fmtDuration(remaining)}` : `剩余 ${fmtDuration(remaining)}`)
    } else {
      parts.push('预计稍后归来')
    }
    // `location` is an object ({id, code, name, duration_hours}) on the current
    // gateway, not a string — `str(object)` stringifies it to "[object Object]".
    const place = str(obj(t.location).name) || str(t.location)
    if (place && place !== '[object Object]') parts.push(`目的地 ${place}`)
    return { label: '旅行中', tone: 'accent', detail: parts.join(' · '), buttonHint: '查看到达并结算' }
  }
  if (t.daily_limit_reached === true) {
    return { label: '今日已完成', tone: 'ok', detail: '今日旅行额度已用完 · 次日 00:00 刷新', buttonHint: '今日额度已用完' }
  }
  const hours = num(t.duration_hours)
  return {
    label: '在家待命',
    tone: 'accent',
    detail: hours > 0 ? `随时可出发 · 行程约 ${hours} 小时` : '随时可出发旅行',
    buttonHint: '出发旅行',
  }
}

/** One row of the one-time / campaign task table. */
function TaskRow(props) {
  const p = props || {}
  const item = obj(p.task)
  const status = str(item.status)
  const claimed = status === 'claimed'
  const code = str(item.task_code)
  const needsReal = item.unforgeable === true && num(item.current) < num(item.target)

  const rewards = []
  if (num(item.reward_credit) > 0) rewards.push(`+${fmtInt(item.reward_credit)} 积分`)
  if (num(item.reward_energy) > 0) rewards.push(`+${fmtInt(item.reward_energy)} 能量`)

  const claimHint = needsReal
    ? '必须真实完成（如关注公众号满 24 小时），插件不会模拟'
    : (p.canClaim ? '领取该任务奖励' : '领取需要先选择一个具体账号')

  return h('tr', null,
    h('td', null,
      h('div', { className: 'wbx-task-name' },
        h('b', null, str(item.name) || code || '—'),
        h('span', { className: 'wbx-mono' }, code))),
    h('td', { className: 'wbx-cell-wrap' }, str(item.description) || '—'),
    h('td', { className: 'wbx-num' },
      h('b', null, `${fmtInt(item.current)} / ${fmtInt(item.target)}`)),
    h('td', { className: 'wbx-num' },
      h('span', { className: 'wbx-reward' }, rewards.join(' ') || '—')),
    h('td', null,
      h('span', {
        className: 'wbx-badge-soft',
        'data-tone': claimed ? 'ok' : (status === 'locked' ? 'idle' : 'warn'),
        title: str(item.reason) || undefined,
      }, taskStatusLabel(status))),
    h('td', null,
      claimed
        ? h('span', { className: 'wbx-muted' }, '—')
        : h(Btn, {
            mini: true,
            busy: p.busy === `领取 ${code}`,
            disabled: needsReal || !code || p.canClaim !== true,
            title: claimHint,
            onClick: () => p.onClaim && p.onClaim(str(item.uid), code),
          }, '领取')))
}

/** One daily-activity receipt as a sentence (`/accounts/daily-chat`). */
function dailyChatReceiptText(receipt) {
  const item = obj(receipt)
  const who = str(item.nickname) || shortId(item.uid) || '账号'
  if (item.ok === true) return `${who}: ${str(item.msg) || '打卡成功'}`
  return `${who}: ${str(item.error) || str(item.msg) || '打卡失败'}`
}

function AutomationModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [taskAccount, setTaskAccount] = React.useState('all')
  const [autoClaim, setAutoClaim] = React.useState(true)
  const [runLog, setRunLog] = React.useState([])

  const scheduler = useLoader(async () => (await gwData('/scheduler')).payload, [], pollMs * 2)
  const tasks = useLoader(async () => {
    const query = taskAccount === 'all' ? {} : { uid: taskAccount }
    return (await gwData('/tasks', { query })).payload
  }, [taskAccount], pollMs * 3)
  const accounts = useLoader(async () => (await gwData('/accounts', { query: { realm: 'all' } })).payload, [], pollMs * 3)
  const grants = useLoader(async () => (await gwData('/accounts/credits/grants')).payload, [], pollMs * 10)
  const settings = useLoader(async () => (await gwData('/settings')).payload, [], pollMs * 10)

  const schedulerData = obj(scheduler.data)
  const dailyChat = obj(schedulerData.daily_chat)
  const taskRows = arr(tasks.data && tasks.data.tasks)
  const summary = obj(tasks.data && tasks.data.summary)
  const taskAccounts = arr(tasks.data && tasks.data.accounts)
  const travel = obj(summary.travel)
  const catState = catTravelState(travel)
  const tierStatuses = obj(summary.tier_statuses)
  const allAccounts = arr(accounts.data && accounts.data.accounts)
  const grantRows = arr(grants.data && grants.data.rows)
  const settingsData = obj(settings.data)

  // --- 国际版：活跃签到 -----------------------------------------------------
  const intlAccounts = allAccounts.filter(row => str(obj(row).realm) === 'intl' && obj(row).canDailyChat !== false)
  const today = todayKey()
  const intlDone = intlAccounts.filter(row => localDay(obj(row).lastDailyChat) === today)
  const intlPending = intlAccounts.filter(row => localDay(obj(row).lastDailyChat) !== today)
  const slots = arr(dailyChat.times)
  const slotsDone = arr(dailyChat.done_slots).length
  const slotsTotal = slots.length
  const slotsComplete = slotsTotal > 0 && slotsDone >= slotsTotal
  const preferFlash = settingsData.daily_chat_prefer_flash === true

  // --- 国内版：每日福利 -----------------------------------------------------
  const checkedIn = taskAccounts.filter(row => obj(row).checkin_today === true).length
  const checkinTotal = taskAccounts.length
  const checkinCredit = taskAccounts.reduce((sum, row) => sum + num(obj(row).checkin_credit), 0)

  const cnWelfare = welfareTotal(grantRows, 'cn')
  const intlWelfare = welfareTotal(grantRows, 'intl')

  const claimedCount = taskRows.filter(row => str(obj(row).status) === 'claimed').length
  const claimableCredit = taskRows
    .filter(row => str(obj(row).status) !== 'claimed')
    .reduce((sum, row) => sum + num(obj(row).reward_credit), 0)
  const unforgeableCount = taskRows
    .filter(row => obj(row).unforgeable === true && str(obj(row).status) !== 'claimed')
    .length

  // --- 连续登录天数：两套不同的口径，必须分开显示 -----------------------------
  //
  // These are two independent programs, and conflating them is how this number went
  // wrong in both directions:
  //
  //   成长计划连登  `/tasks.summary.streak_days` — the growth system's own streak. It
  //                is what the 7d/14d/28d 连登档位 is redeemed against, so the tier
  //                status and this number must come from the same snapshot. 0 really
  //                does mean "no growth streak"; it is not a failure placeholder
  //                (verified: the gateway logs no `growth/streak query failed`, and
  //                the per-account energy in the same payload differs — 0/8/3/8 — so
  //                the growth endpoints answered).
  //   加油站签到连签 `credits.checkin.streak_days` on `GET /accounts` — the Buddy
  //                加油站 sign-in streak, a different reward program. It is the
  //                number a user recognises from "连续 43 天", and it never belongs in
  //                the 连登档位 tile.
  //
  // So both are shown, each labelled for what it measures. Neither is ever hidden: an
  // account without a check-in snapshot yields null and simply drops out of the
  // per-account breakdown.
  const checkinStreakRows = allAccounts
    // This card is 国内版每日福利 — the growth rewards are CN-only, and an intl account
    // that happens to carry a streak must not inflate the number shown here.
    .filter(row => str(obj(row).realm) === 'cn')
    .map(row => {
      const account = obj(row)
      const checkin = obj(obj(account.credits).checkin)
      const days = Number(checkin.streak_days)
      return {
        uid: str(account.uid),
        name: str(account.nickname) || shortId(account.uid) || '账号',
        days: Number.isFinite(days) && days >= 0 ? days : null,
      }
    })
    .filter(item => item.days !== null)
    .sort((a, b) => b.days - a.days)

  /** The account the task scope points at, when it is a single account. */
  const scoped = taskAccount !== 'all'
  const checkinScope = scoped
    ? checkinStreakRows.find(item => item.uid === taskAccount) || null
    : null
  const checkinMax = checkinStreakRows.length > 0 ? checkinStreakRows[0].days : null
  const checkinStreakValue = scoped
    // A scoped account with no snapshot must read as unknown — falling back to the
    // pool maximum here would attribute another account's streak to this one.
    ? (checkinScope ? `${fmtInt(checkinScope.days)} 天` : '—')
    : (checkinMax === null ? '—' : `最长 ${fmtInt(checkinMax)} 天`)
  const checkinStreakSub = scoped
    ? (checkinScope ? '该账号的 Buddy 加油站签到连签' : '该账号还没有签到快照（刷新积分后出现）')
    : (checkinStreakRows.length > 0
        ? `账号间：${checkinStreakRows.map(item => fmtInt(item.days)).join(' / ')}`
        : '账号还没有签到快照（刷新积分后出现）')
  const checkinStreakTitle = checkinStreakRows.length > 0
    ? checkinStreakRows.map(item => `${item.name}: ${fmtInt(item.days)} 天`).join('\n')
    : undefined

  /**
   * 成长计划连登 — the growth system's own streak, from `/tasks.summary`.
   *
   * It resets with the calendar month (the upstream payload carries
   * `month_total_days` and `remaining_days`, and on 2026-12-01 it read
   * `days: 1, month_total_days: 1` while the 热度图 still held 24 straight days of
   * activity). So a small number here is expected on the 1st of a month — it is not
   * lost data, and the tile says so instead of leaving the user to guess.
   *
   * A 23-day streak the user remembers is the OTHER program:
   * `加油站签到连签` (credits.checkin.streak_days), shown beside it.
   */
  const growthStreak = summary.streak_days === undefined || summary.streak_days === null
    ? null
    : num(summary.streak_days)
  const growthTierRemaining = firstTierRemaining(summary, growthStreak)
  const nextTierLabel = firstTierLabel(summary, growthStreak)
  const monthStart = new Date()
  const isEarlyMonth = monthStart.getDate() <= 3
  const growthStreakSub = growthStreak === null
    ? '网关未报告'
    : (growthTierRemaining !== null && growthTierRemaining > 0
        ? `再连登 ${fmtInt(growthTierRemaining)} 天解锁 ${nextTierLabel} 连登奖励`
        : '已解锁连登档位，可在「连登管家与抽奖」兑换')
  /** Only shown in the first days of a month, where a reset is the likely reading. */
  const growthStreakTitle = isEarlyMonth
    ? '成长计划连登按自然月重新计数：每月 1 日起从 0 开始，上月的天数不会延续到这里。\n跨月不清零的连续签到天数见旁边的「加油站签到连签」。'
    : 'WorkBuddy 成长计划连续登录活跃天数；达到 7/14/28 天可兑换连登奖励。'

  const accountScope = taskAccount === 'all' ? {} : { uid: taskAccount }
  const reloadAll = [tasks.reload, scheduler.reload, accounts.reload, grants.reload]

  /**
   * Run one gateway action, then make the balance agree with it.
   *
   * `options.settle` names the accounts whose balance this action can move. When it
   * is a function it is called with the action's payload, so a route that decided
   * its own target set (`/accounts/checkin` with no uid, `/accounts/daily-chat` with
   * no uids) is settled for exactly the accounts it actually touched.
   *
   * The receipt is reported per account: a sign-in the upstream answered with
   * "今天已签到" granted nothing, and saying "签到成功" there would imply a reward
   * that never arrived.
   */
  async function act(label, path, body, reloads, options) {
    const opts = options || {}
    setBusy(label)
    setNotice(null)
    try {
      // Snapshot the balance before the action, so the refresh below can say how
      // much actually moved rather than only that a refresh happened.
      const before = creditSnapshot(allAccounts)
      const result = await gwAction(path, body)
      const logs = arr(obj(result.payload).logs)
      if (logs.length > 0) setRunLog(prev => [...prev, ...logs.map(str)].slice(-400))
      else if (!result.ok) setRunLog(prev => [...prev, `[${label}] ${result.message}`].slice(-400))

      if (!result.ok) {
        setNotice(actionNotice(label, result))
        return
      }

      const receipts = arr(obj(result.payload).results)
      const settleUids = typeof opts.settle === 'function'
        ? arr(opts.settle(result.payload))
        : arr(opts.settle)
      // Only the accounts the action could have moved; `settleCredits` reloads the
      // loaders either way, and returns an empty message when there was nothing to
      // refresh — so a route that cannot change a balance still repaints once.
      const settle = await settleCredits({ uids: settleUids, before, reloads: reloads || reloadAll })

      const lines = []
      const summaryLine = receipts.length > 0 && opts.receiptOf
        ? receipts.map(opts.receiptOf).join('；')
        : result.message
      if (summaryLine) lines.push(summaryLine)
      if (settle.message) lines.push(settle.message)

      // A benefit that granted nothing (already signed in, nothing to claim) is not
      // a success worth a green banner; it is the honest "nothing to do today". An
      // empty receipt list on a route that reports per account is the same thing:
      // the gateway found no eligible account, so nothing landed either.
      const grantsReceipts = typeof opts.receiptOf === 'function'
      const nothingGranted = grantsReceipts
        ? (receipts.length === 0 || !receipts.some(opts.receiptCounts || (() => true)))
        : false
      const emptyBenefit = grantsReceipts && receipts.length === 0
      setNotice({
        tone: nothingGranted ? 'warn' : 'ok',
        text: emptyBenefit
          ? `${label}：网关没有返回可参与该福利的账号`
          : (lines.length > 0 ? `${label}：${lines.join(' · ')}` : `${label}已完成`),
      })
    } catch (error) {
      const message = errText(error)
      setNotice({ tone: 'bad', text: `${label}失败：${message}` })
      setRunLog(prev => [...prev, `[${label}] ${message}`].slice(-400))
    } finally {
      setBusy('')
    }
  }

  /** Persist the "prefer Flash, fall back to free models" switch. */
  async function setPreferFlash(next) {
    setBusy('prefer-flash')
    setNotice(null)
    try {
      const outcome = await gwAction('/settings/save', { daily_chat_prefer_flash: next === true })
      setNotice(actionNotice('切换免费模型策略', outcome))
      await settings.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `切换失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  function accountPicker() {
    return h('select', {
      className: 'wbx-select',
      value: taskAccount,
      title: '选择要执行任务的账号范围',
      onChange: event => setTaskAccount(event.target.value),
    },
      h('option', { value: 'all' }, '全部国内账号（批量）'),
      taskAccounts.map(row => {
        const item = obj(row)
        const uid = str(item.uid)
        return h('option', { key: uid, value: uid }, str(item.nickname) || uid.slice(0, 8))
      }))
  }

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    tasks.error ? h(Notice, { tone: 'bad' }, tasks.error) : null,

    // ================= 每日任务 · 国际版每日签到 =================
    h(Card, {
      title: '每日任务',
      sub: '国际版每日签到与国内版每日福利；按天刷新，可单项执行，也可一键跑完。',
      side: h('div', { className: 'wbx-row' },
        accountPicker(),
        h(Btn, {
          variant: 'primary',
          mini: true,
          busy: busy === '一键执行每日任务',
          onClick: () => act('一键执行每日任务', '/tasks/run', { ...accountScope, claim: autoClaim }, reloadAll, {
            // `/tasks/run` refreshes each account's balance itself, but only for the
            // accounts it picked — re-read those, so the panel shows the same numbers
            // the gateway just read rather than the ones from before the run.
            settle: payload => touchedUids(payload, taskAccount === 'all' ? [] : [taskAccount]),
          }),
        }, '一键执行每日任务')),
    },
      // ---- 国际版每日签到 ----
      h('div', { className: 'wbx-auto-sub' },
        h('div', { className: 'wbx-auto-sub-head' },
          h('div', { className: 'wbx-auto-sub-text' },
            h('h3', { className: 'wbx-auto-sub-title' }, '国际版每日签到'),
            h('p', { className: 'wbx-auto-sub-sub' },
              '每日轻量会话与网页通道打卡，触发官方发放每日活跃 Bonus Pack（+30/+50 积分）')),
          h('div', { className: 'wbx-row' },
            h(Btn, {
              variant: 'primary',
              busy: busy === '一键国际版签到',
              disabled: intlAccounts.length === 0,
              title: intlAccounts.length === 0 ? '没有可参与的国际版账号' : '对全部国际版账号执行每日活跃打卡',
              onClick: () => act('一键国际版签到', '/accounts/daily-chat',
                { uids: intlAccounts.map(row => str(obj(row).uid)) }, reloadAll, {
                  settle: payload => touchedUids(payload, intlAccounts.map(row => str(obj(row).uid))),
                  receiptOf: dailyChatReceiptText,
                }),
            }, '一键国际版签到'),
            h(Btn, {
              variant: 'primary',
              busy: busy === '未活跃打卡',
              disabled: intlPending.length === 0,
              title: intlPending.length === 0 ? '今天所有国际版账号都已打卡' : '只对今天还没打卡的账号执行',
              onClick: () => act('未活跃打卡', '/accounts/daily-chat',
                { uids: intlPending.map(row => str(obj(row).uid)) }, reloadAll, {
                  settle: payload => touchedUids(payload, intlPending.map(row => str(obj(row).uid))),
                  receiptOf: dailyChatReceiptText,
                }),
            }, '未活跃打卡一键打卡'))),

        h('label', { className: 'wbx-auto-check' },
          h('input', {
            type: 'checkbox',
            checked: preferFlash,
            disabled: busy === 'prefer-flash' || !settings.data,
            onChange: event => setPreferFlash(event.target.checked),
          }),
          h('span', { className: 'wbx-auto-check-title' }, '优先 DeepSeek Flash，失败切免费模型'),
          h('em', {
            className: 'wbx-auto-check-state',
            'data-on': preferFlash ? 'true' : 'false',
          }, preferFlash ? '(已启用 · 先 Flash 后免费)' : '(关闭 · 直接使用免费模型)')),

        h('p', { className: 'wbx-auto-sub-note' },
          '开启时先试 deepseek-v4.1-flash（WorkBuddy 调用 ID；后端版本以模型指纹为准），失败后按当前渠道目录顺序切换免费模型；关闭时直接使用免费模型。免费性以当前目录价、实际出站别名和计费结果为准，活动截止与配额另计；手工候选序列不受此开关影响。'),

        h('div', { className: 'wbx-auto-grid-2' },
          h(AutoTile, {
            label: '今日活跃打卡状态',
            tone: intlDone.length >= intlAccounts.length && intlAccounts.length > 0 ? 'ok' : (intlDone.length > 0 ? 'warn' : undefined),
            value: intlAccounts.length > 0
              ? `今日已打卡 (${fmtInt(intlDone.length)}/${fmtInt(intlAccounts.length)})`
              : '没有国际版账号',
            sub: str(dailyChat.next_slot) ? `下一个时段 ${str(dailyChat.next_slot)}` : null,
          }),
          h(AutoTile, {
            label: '累计活跃奖励积分',
            tone: 'warn',
            value: grants.data ? `+${fmtInt(intlWelfare)} 积分` : '—',
            // The grants table is a snapshot, not a live figure: show when it was read.
            sub: str(grants.data && grants.data.fetched_iso) ? `快照于 ${str(grants.data.fetched_iso)}` : null,
          })),

        h('div', { className: 'wbx-auto-slotline' },
          h('span', null,
            '今日时段 ',
            h('b', null, slots.length > 0 ? slots.join(' / ') : '—'),
            dailyChat.random === true ? '（每天随机，间隔 12 小时）' : '',
            str(dailyChat.next_slot) ? h('span', null, ' · 下次 ', h('b', null, str(dailyChat.next_slot))) : null,
            ' · 完成 ',
            h('b', null, `${fmtInt(slotsDone)}/${fmtInt(slotsTotal)}`),
            ' · 单账号预算 ',
            h('b', null, fmtBudget(dailyChat.budget_s))),
          slotsComplete
            ? h('span', { className: 'wbx-auto-done' }, '今天全部完成')
            : null)),
    ),

    // ================= 国内版每日福利 =================
    h(Card, {
      title: '国内版每日福利',
      sub: 'Buddy 加油站签到、猫猫旅行、连登管家与抽奖、夜猫子任务；各项每日额度互不占用。',
      side: h('div', { className: 'wbx-row' },
        h(Btn, {
          variant: 'primary', busy: busy === '一键国内版签到',
          // The sign-in route writes the sign-in but never re-reads the balance, so
          // the panel used to keep showing the pre-sign-in total. Settle the accounts
          // it actually signed in, and report "already signed in" as exactly that.
          onClick: () => act('一键国内版签到', '/accounts/checkin', {}, reloadAll, {
            settle: payload => touchedUids(payload, taskAccounts.map(row => str(obj(row).uid))),
            receiptOf: checkinReceiptText,
            receiptCounts: checkinWasFresh,
          }),
        }, '一键国内版签到'),
        h(Btn, {
          variant: 'primary', busy: busy === '猫猫旅行',
          title: catState.buttonHint,
          disabled: catState.label === '今日已完成',
          onClick: () => act('猫猫旅行', '/tasks/travel', accountScope, reloadAll, {
            // Only a claimed reward moves a balance; the gateway refreshes it there.
            settle: payload => touchedUids(payload, taskAccount === 'all' ? [] : [taskAccount]),
            receiptOf: receipt => {
              const item = obj(receipt)
              const who = str(item.nickname) || shortId(item.uid) || '账号'
              return `${who}: ${str(item.msg) || '已处理'}`
            },
          }),
        }, '猫猫旅行'),
        h(Btn, {
          variant: 'primary', busy: busy === '连登管家与抽奖',
          // Tier exchanges and lottery draws both grant credits, and this route does
          // not refresh the balance — without the settle step they land invisibly.
          onClick: () => act('连登管家与抽奖', '/tasks/streak-bonus', accountScope, reloadAll, {
            settle: taskAccount === 'all' ? taskAccounts.map(row => str(obj(row).uid)) : [taskAccount],
          }),
        }, '连登管家与抽奖'),
        h(Btn, {
          variant: 'primary', busy: busy === '夜猫子任务',
          onClick: () => act('夜猫子任务', '/tasks/night', accountScope, reloadAll, {
            settle: payload => touchedUids(payload, taskAccount === 'all' ? [] : [taskAccount]),
            receiptOf: receipt => {
              const item = obj(receipt)
              return `${str(item.nickname) || shortId(item.uid) || '账号'}: ${arr(item.logs).length > 0 ? str(arr(item.logs)[arr(item.logs).length - 1]) : (item.ok === true ? '完成' : '未完成')}`
            },
          }),
        }, '夜猫子任务')),
    },
      h('div', { className: 'wbx-auto-grid-5' },
        h(AutoTile, {
          label: '本期 Buddy 加油站活动',
          tone: checkinTotal > 0 && checkedIn >= checkinTotal ? 'ok' : (checkedIn > 0 ? 'warn' : undefined),
          value: checkinTotal > 0 ? `今日已领 (${fmtInt(checkedIn)}/${fmtInt(checkinTotal)})` : '—',
        }),
        h(AutoTile, {
          label: '已获取福利总积分',
          tone: 'accent',
          value: grants.data ? `+${fmtInt(cnWelfare)} 积分` : '—',
          sub: checkinCredit > 0
            ? `今日签到 +${fmtInt(checkinCredit)}`
            : (str(grants.data && grants.data.fetched_iso) ? `快照于 ${str(grants.data.fetched_iso)}` : null),
        }),
        h(AutoTile, {
          label: '成长计划连登天数',
          tone: growthStreak !== null && growthStreak > 0 ? 'accent' : undefined,
          // The growth system's own streak: the number the 连登档位 below is redeemed
          // against. It resets with the calendar month, so a small value on the 1st
          // is normal — the title explains that rather than leaving it unexplained.
          value: growthStreak === null ? '—' : `${fmtInt(growthStreak)} 天`,
          sub: growthStreakSub,
          title: growthStreakTitle,
        }),
        h(AutoTile, {
          label: '加油站签到连签',
          tone: checkinMax === null ? undefined : 'accent',
          value: checkinStreakValue,
          sub: checkinStreakSub,
          // The full per-account list is one hover away: "最长 53 天" alone would
          // hide the account that is about to lose its streak.
          title: checkinStreakTitle,
        }),
        h(AutoTile, {
          label: '补签卡余额',
          value: summary.makeup_cards !== undefined ? `${fmtInt(summary.makeup_cards)} 张` : '—',
        }),
        h(AutoTile, {
          label: '成长抽奖次数',
          tone: num(summary.lottery_chances) > 0 ? 'warn' : undefined,
          value: summary.lottery_chances !== undefined ? `${fmtInt(summary.lottery_chances)} 次` : '—',
        })),
      h('div', { className: 'wbx-auto-grid-3' },
        h(AutoTile, {
          label: '猫猫旅行状态',
          tone: catState.tone,
          value: catState.label,
          sub: catState.detail,
        }),
        h(AutoTile, {
          label: '成长能量余额',
          value: summary.energy !== undefined ? fmtInt(summary.energy) : '—',
        }),
        h(AutoTile, {
          label: '连登档位',
          // Statuses come straight from the same growth snapshot as 成长计划连登天数
          // above, so "locked" is a fact about that program rather than a rendering
          // fallback.
          value: arr(summary.tiers).length > 0
            ? arr(summary.tiers).map(row => {
                const item = obj(row)
                return `${str(item.tier)} ${taskStatusLabel(tierStatuses[str(item.tier)])}`
              }).join(' · ')
            : '—',
        })),

      // The gateway keeps balances as a snapshot it only re-reads on request, and the
      // daily-benefit routes above no longer refresh it on their own. Say plainly how
      // old the number on screen is, and offer the same refresh the accounts page has.
      h('div', { className: 'wbx-auto-slotline' },
        h('span', null,
          '积分余额快照于 ',
          h('b', null, creditSnapshotStamp(creditSnapshot(allAccounts)) || '—'),
          ' · 每次签到 / 任务动作都会自动刷新所涉账号'),
        h('span', { className: 'wbx-row-end' }),
        h(Btn, {
          mini: true,
          variant: 'quiet',
          busy: busy === '刷新全部积分',
          title: '向网关为全部账号重新读取一次积分余额',
          onClick: () => {
            const before = creditSnapshot(allAccounts)
            setBusy('刷新全部积分')
            setNotice(null)
            refreshCredits(allAccounts.map(row => str(obj(row).uid)))
              .then(outcome => {
                if (!outcome.ok) {
                  setNotice({ tone: outcome.busy ? 'warn' : 'bad', text: outcome.message })
                  return undefined
                }
                const movement = creditMovement(before, outcome.accounts, allAccounts.map(row => str(obj(row).uid)))
                const label = creditDeltaLabel(movement)
                setNotice({
                  tone: 'ok',
                  text: label ? `积分已刷新：${label}` : '积分已刷新（余额无变化）',
                })
                return Promise.all(reloadAll.map(fn => Promise.resolve().then(fn).catch(() => {})))
              })
              .catch(error => setNotice({ tone: 'bad', text: `刷新积分失败：${errText(error)}` }))
              .finally(() => setBusy(''))
          },
        }, '刷新全部积分')),
    ),

    // ================= 一次性 / 活动福利 =================
    h(Card, {
      title: '一次性 / 活动福利',
      sub: '批量接收、事件上报并领取成长任务、活动任务与小程序任务奖励；不包含任何每日福利。',
      side: h('div', { className: 'wbx-row' },
        accountPicker(),
        h(SwitchLine, { checked: autoClaim, onChange: setAutoClaim }, '自动领取'),
        h(Btn, {
          variant: 'primary',
          busy: busy === '一键完成一次性任务',
          onClick: () => act('一键完成一次性任务', '/tasks/run', { ...accountScope, claim: autoClaim }, reloadAll, {
          settle: payload => touchedUids(payload, taskAccount === 'all' ? [] : [taskAccount]),
        }),
        }, '一键完成一次性任务')),
    },
      h('div', { className: 'wbx-auto-grid-3 wbx-auto-grid-3--tight' },
        h('div', { className: 'wbx-auto-mini' },
          h('span', { className: 'wbx-auto-mini-k' }, '任务完成度'),
          h('span', { className: 'wbx-auto-mini-v' }, `${fmtInt(claimedCount)} / ${fmtInt(taskRows.length)}`)),
        h('div', { className: 'wbx-auto-mini' },
          h('span', { className: 'wbx-auto-mini-k' }, '可领取积分'),
          h('span', { className: 'wbx-auto-mini-v', 'data-tone': 'accent' }, `+${fmtInt(claimableCredit)}`)),
        h('div', { className: 'wbx-auto-mini' },
          h('span', { className: 'wbx-auto-mini-k' }, '需真实完成'),
          h('span', { className: 'wbx-auto-mini-v', 'data-tone': 'warn' }, `${fmtInt(unforgeableCount)} 项`))),

      tasks.loading && taskRows.length === 0 ? h(Skeleton, { rows: 4 }) : null,
      !tasks.loading && taskRows.length === 0
        ? h(Empty, null, str(tasks.data && tasks.data.msg) || '没有可参与的一次性任务')
        : null,

      taskRows.length === 0
        ? null
        : h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table wbx-table--tasks' },
              h('thead', null, h('tr', null,
                h('th', null, '任务名称 / 代码'),
                h('th', null, '任务说明'),
                h('th', { className: 'wbx-num' }, '进度'),
                h('th', { className: 'wbx-num' }, '奖励'),
                h('th', null, '状态'),
                h('th', null, '操作'))),
              h('tbody', null, taskRows.map((row, index) => h(TaskRow, {
                key: str(obj(row).task_code) || String(index),
                task: row,
                busy,
                canClaim: taskAccount !== 'all',
                onClaim: (uid, code) => act('领取', '/tasks/claim', { uid, code }, reloadAll, {
                  // `/tasks/claim` answers with the granted amount but never re-reads
                  // the balance; settle that one account so the credit row moves.
                  settle: [uid],
                }),
              }))))),

      h('div', { className: 'wbx-auto-log-head' },
        h('span', { className: 'wbx-auto-log-title' }, '执行日志'),
        h('span', { className: 'wbx-row-end' }),
        runLog.length > 0
          ? h(Btn, { mini: true, variant: 'quiet', onClick: () => setRunLog([]) }, '清空')
          : null),
      runLog.length === 0
        ? h('div', { className: 'wbx-auto-log wbx-auto-log--empty' },
            '执行「一键完成一次性任务」后，这里显示网关返回的逐条记录。')
        : h('div', { className: 'wbx-auto-log' }, runLog.map((line, index) =>
            h('div', { key: index, className: 'wbx-auto-log-line' }, line))),
    ),

    // ================= 版本与更新 =================
    // One pointer, not a second version card. This page used to read the gateway's
    // own `/updates`, which on an older portable build answers `HTTP 404` for a
    // repository that no longer exists — showing that answer here would contradict
    // the 网关更新 page, which asks GitHub directly and knows better. The 网关更新 tab
    // owns the gateway version state; this card only says where to look.
    h(Card, { title: '版本与更新' },
      h('p', { className: 'wbx-muted' },
        '网关版本、发布说明、检查 / 安装 / 回退与数据备份都在「网关更新」页统一处理。'),
      h('div', { className: 'wbx-row' },
        h(Btn, {
          mini: true,
          variant: 'quiet',
          onClick: () => p.onOpenTab && p.onOpenTab('update'),
        }, '打开「网关更新」页'))),
  )
}

    // ===== src/client/06-usage.js =====
// ---------------------------------------------------------------------------
// 用量 — requests, tokens, credits. Totals are folded from the recent-request
// rows (whose per-row shape is stable) so every number here is derived from
// data that was actually returned, never estimated.
// ---------------------------------------------------------------------------

// Outcome classification lives in 01-base.js: the gateway spells a success
// `completed`, and every module must agree on that.

/** Fold any row list into totals, for the KPI strip. */
function foldRows(rows) {
  const totals = {
    requests: 0, failed: 0, tokens: 0, prompt: 0, completion: 0, reasoning: 0,
    cached: 0, credit: 0, elapsed: 0, ttft: 0,
  }
  for (const row of arr(rows)) {
    const item = obj(row)
    totals.requests += 1
    if (!isSuccessOutcome(item.outcome)) totals.failed += 1
    totals.tokens += num(item.total_tokens)
    totals.prompt += num(item.prompt_tokens)
    totals.completion += num(item.completion_tokens)
    totals.reasoning += num(item.reasoning_tokens)
    totals.cached += num(item.cached_tokens)
    totals.credit += num(item.credit)
    totals.elapsed += num(item.elapsed_ms)
    totals.ttft += num(item.ttft_ms)
  }
  totals.cacheRate = totals.prompt > 0 ? totals.cached / totals.prompt : null
  totals.avgMs = totals.requests > 0 ? totals.elapsed / totals.requests : null
  totals.avgTtft = totals.requests > 0 ? totals.ttft / totals.requests : null
  totals.successRate = totals.requests > 0 ? 1 - totals.failed / totals.requests : null
  return totals
}

/** Bucket rows into the last 24 hourly slots by epoch-seconds `at`. */
function hourlyBuckets(rows) {
  const buckets = new Array(24).fill(0)
  const counts = new Array(24).fill(0)
  const now = Date.now()
  const hourMs = 3600 * 1000
  const startOfHour = Math.floor(now / hourMs) * hourMs
  for (const row of arr(rows)) {
    const at = num(obj(row).at) * 1000
    if (!at) continue
    const offset = Math.floor((startOfHour - at) / hourMs)
    if (offset < 0 || offset > 23) continue
    const index = 23 - offset
    buckets[index] += num(obj(row).total_tokens)
    counts[index] += 1
  }
  const labels = buckets.map((_, index) => {
    const d = new Date(startOfHour - (23 - index) * hourMs)
    return `${String(d.getHours()).padStart(2, '0')}时`
  })
  return { buckets, counts, labels }
}

/**
 * One percentile row of `/usage/perf`, as label/value pairs.
 *
 * The gateway computes this server-side from the tail of its usage log, so the
 * numbers cover more rows than a single page of `/usage/recent` and are the same
 * ones its own dashboard shows. Every field is optional: a build that predates
 * the route answers 404 and the whole card is simply not rendered.
 */
function perfRows(perf) {
  const data = obj(perf)
  const rows = []
  const push = (label, block, unit, note) => {
    const item = obj(block)
    if (num(item.samples) === 0 && num(item.avg) === 0) return
    rows.push({
      label,
      unit: unit || '',
      note: note || '',
      p50: num(item.p50),
      p90: num(item.p90),
      p99: num(item.p99),
      max: num(item.max),
      avg: num(item.avg),
    })
  }
  push('首字延迟 TTFT', data.ttft_ms, 'ms')
  push('生成耗时', data.generation_ms, 'ms')
  push('总耗时', data.wall_ms, 'ms')
  push('输出速度', data.tokens_per_sec, 'tok/s')
  if (obj(data.cache_hit_pct).samples !== undefined) push('缓存命中', data.cache_hit_pct, '%')
  return {
    rows,
    sampled: num(data.sampled),
    sampleFrom: num(data.sample_from),
    sampleCapped: data.sample_capped === true,
    successRate: data.success_rate_pct === null || data.success_rate_pct === undefined
      ? null
      : num(data.success_rate_pct),
    success: num(data.success),
    errors: num(data.errors),
  }
}

/** One latency/count value with the unit the gateway reported for it. */
function fmtMetric(value, unit) {
  const n = num(value)
  if (!Number.isFinite(n) || n === 0) return '—'
  if (unit === '%') return fmtPct(n)
  if (unit === 'tok/s') return n.toLocaleString(LOCALE, { maximumFractionDigits: 1 })
  return `${Math.round(n).toLocaleString(LOCALE)} ${unit}`.trim()
}

function UsageModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000
  const [realmScope, setRealmScope] = React.useState('')
  const [page, setPage] = React.useState(1)
  /** The usage request list opens at 10 rows, matching 总览. */
  const [limit, setLimit] = React.useState(10)
  const [outcome, setOutcome] = React.useState('')
  const [account, setAccount] = React.useState('')
  const [model, setModel] = React.useState('')
  const [keyFilter, setKeyFilter] = React.useState('')

  const scopeQuery = realmScope ? { realm: realmScope } : {}
  const sample = useLoader(
    async () => (await gwData('/usage/recent', { query: { ...scopeQuery, limit: 1000, page: 1 } })).payload,
    [realmScope],
    pollMs * 2,
  )
  const recent = useLoader(async () => {
    const query = { ...scopeQuery, limit, page }
    if (outcome) query.outcome = outcome
    if (account) query.account = account
    if (model) query.model = model
    if (keyFilter) query.key = keyFilter
    return (await gwData('/usage/recent', { query })).payload
  }, [realmScope, limit, page, outcome, account, model, keyFilter], 0)
  const byAccount = useLoader(async () => (await gwData('/usage/by-account')).payload, [], pollMs * 4)
  const remaining = useLoader(async () => (await gwData('/usage/remaining')).payload, [], pollMs * 4)
  // Both of these are newer gateway routes. They are loaded through a probe that
  // answers `null` on 404 so a v2.1.x gateway simply renders fewer cards instead
  // of showing a permanent red "读取失败" banner for a feature it never had.
  const perf = useLoader(async () => {
    const result = await gwData('/usage/perf', { query: { sample: 2000 } })
    if (!result.ok) return null
    return obj(result.payload)
  }, [], pollMs * 6)
  const creditTrend = useLoader(async () => {
    const result = await gwData('/usage/model-credit-trend', { query: { days: 14 } })
    if (!result.ok) return null
    return obj(result.payload)
  }, [], pollMs * 10)

  // A realm switch invalidates every filter chosen against the previous one.
  React.useEffect(() => {
    setPage(1)
    setAccount('')
    setModel('')
    setKeyFilter('')
  }, [realmScope])

  const sampleRows = arr(sample.data && sample.data.rows)
  const totals = React.useMemo(() => foldRows(sampleRows), [sampleRows])
  const hourly = React.useMemo(() => hourlyBuckets(sampleRows), [sampleRows])

  // filter option sources, derived from the loaded sample so the dropdowns match reality
  const options = React.useMemo(() => {
    const accounts = new Set()
    const models = new Set()
    // `/usage/recent?key=` compares against the row's `key` (the masked key id),
    // never against `key_name`, so keep id and label separate.
    const keys = new Map()
    for (const row of sampleRows) {
      const item = obj(row)
      if (str(item.account)) accounts.add(str(item.account))
      if (str(item.model)) models.add(str(item.model))
      const id = str(item.key)
      if (id && !keys.has(id)) keys.set(id, str(item.key_name) || id)
    }
    return {
      accounts: [...accounts].sort(),
      models: [...models].sort(),
      keys: [...keys.entries()].map(([id, label]) => ({ id, label })),
    }
  }, [sampleRows])

  const pageRows = arr(recent.data && recent.data.rows)
  const totalRows = num(recent.data && recent.data.total)
  const totalPages = num(recent.data && recent.data.total_pages) || 1
  const scanned = recent.data && recent.data.scanned
  const totalExact = recent.data ? recent.data.total_exact !== false : true

  const perAccount = React.useMemo(() => {
    const map = new Map()
    for (const row of sampleRows) {
      const item = obj(row)
      const name = str(item.account) || '（未知）'
      const entry = map.get(name) || { account: name, requests: 0, tokens: 0, credit: 0, failed: 0, cached: 0, prompt: 0 }
      entry.requests += 1
      entry.tokens += num(item.total_tokens)
      entry.credit += num(item.credit)
      entry.cached += num(item.cached_tokens)
      entry.prompt += num(item.prompt_tokens)
      if (!isSuccessOutcome(item.outcome)) entry.failed += 1
      map.set(name, entry)
    }
    return [...map.values()].sort((a, b) => b.tokens - a.tokens)
  }, [sampleRows])

  const serverByAccount = arr(byAccount.data && (byAccount.data.accounts || byAccount.data))

  // ---- 性能分位（/usage/perf，v2.2+） --------------------------------------
  const perfData = perf.data ? perfRows(perf.data) : null
  // ---- 积分换算趋势（/usage/model-credit-trend，v2.3.0） -------------------
  const trendDates = arr(obj(creditTrend.data).dates)
  const trendModels = arr(obj(creditTrend.data).models)
  const trendTop = React.useMemo(() => {
    // The gateway orders models by total tokens already; five keep the card
    // readable while still covering the models that actually ran.
    return trendModels.slice(0, 5).map(row => {
      const item = obj(row)
      const points = arr(item.points)
      const byDate = new Map()
      for (const point of points) {
        const entry = obj(point)
        if (str(entry.date)) byDate.set(str(entry.date), entry)
      }
      const values = trendDates.map(date => {
        const entry = byDate.get(str(date))
        return entry ? num(entry.credits_per_100m_tokens) : 0
      })
      return {
        model: str(item.model),
        values,
        totalTokens: points.reduce((sum, point) => sum + num(obj(point).tokens), 0),
        totalCredits: points.reduce((sum, point) => sum + num(obj(point).credits), 0),
        samples: points.reduce((sum, point) => sum + num(obj(point).samples), 0),
      }
    })
  }, [trendModels, trendDates])
  const trendLabels = trendDates.map(date => str(date).slice(5))

  return h('div', { className: 'wbx-stack' },
    sample.error ? h(Notice, { tone: 'bad' }, `用量读取失败：${sample.error}`) : null,

    h(Card, {
      title: '用量概览',
      sub: sampleRows.length > 0 ? `基于最近 ${fmtInt(sampleRows.length)} 条记录` : '',
      side: h(Btn, { mini: true, busy: sample.loading, onClick: () => { void sample.reload(); void byAccount.reload(); void remaining.reload() } }, '刷新'),
    },
      sample.loading && sampleRows.length === 0 ? h(Skeleton, { rows: 2 }) : null,
      h('div', { className: 'wbx-stats' },
        h(Stat, { label: '请求数', value: fmtInt(totals.requests), sub: totals.failed > 0 ? `${fmtInt(totals.failed)} 次未成功` : '全部成功' }),
        h(Stat, { label: '成功率', tone: totals.successRate !== null && totals.successRate < 0.9 ? 'warn' : 'ok', value: totals.successRate === null ? '—' : fmtPct(totals.successRate) }),
        h(Stat, { label: '总 Token', value: fmtCompact(totals.tokens) }),
        h(Stat, { label: '输入 / 输出', value: `${fmtCompact(totals.prompt)} / ${fmtCompact(totals.completion)}` }),
        h(Stat, { label: '缓存命中', tone: 'ok', value: totals.cacheRate === null ? '—' : fmtPct(totals.cacheRate) }),
        h(Stat, { label: '积分消耗', value: fmtCredits(totals.credit) }),
        h(Stat, { label: '平均耗时', value: totals.avgMs === null ? '—' : `${fmtInt(Math.round(totals.avgMs))} ms` }),
        h(Stat, { label: '平均首字', value: totals.avgTtft === null ? '—' : `${fmtInt(Math.round(totals.avgTtft))} ms` }),
      ),
    ),

    h('div', { className: 'wbx-grid' },
      h(Card, { title: '近 24 小时 Token 分布' },
        sampleRows.length === 0
          ? h(Empty, null, '暂无数据')
          : h(BarChart, {
              values: hourly.buckets,
              labels: hourly.labels,
              ariaLabel: '近 24 小时每小时 Token 用量',
              height: 130,
            })),
      h(Card, { title: '近 24 小时请求数' },
        sampleRows.length === 0
          ? h(Empty, null, '暂无数据')
          : h(BarChart, {
              values: hourly.counts,
              labels: hourly.labels,
              ariaLabel: '近 24 小时每小时请求数',
              height: 130,
            })),
    ),

    h(Card, { title: '按账号汇总', sub: '按 Token 倒序' },
      perAccount.length === 0
        ? h(Empty, null, '暂无可汇总的记录')
        : h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '账号'), h('th', { className: 'wbx-num' }, '请求'),
                h('th', { className: 'wbx-num' }, 'Token'), h('th', { className: 'wbx-num' }, '缓存命中'),
                h('th', { className: 'wbx-num' }, '积分'), h('th', { className: 'wbx-num' }, '未成功'))),
              h('tbody', null, perAccount.map(entry =>
                h('tr', { key: entry.account },
                  h('td', { title: entry.account }, entry.account),
                  h('td', { className: 'wbx-num' }, fmtInt(entry.requests)),
                  h('td', { className: 'wbx-num' }, fmtCompact(entry.tokens)),
                  h('td', { className: 'wbx-num' }, entry.prompt > 0 ? fmtPct(entry.cached / entry.prompt) : '—'),
                  h('td', { className: 'wbx-num' }, fmtCredits(entry.credit)),
                  h('td', { className: 'wbx-num' }, entry.failed > 0 ? fmtInt(entry.failed) : '—')))))),
    ),

    h(Card, { title: '请求明细', sub: totalExact ? `共 ${fmtInt(totalRows)} 条` : `已扫描 ${fmtInt(scanned)} 行 · 命中 ${fmtInt(totalRows)} 条` },
      h('div', { className: 'wbx-row' },
        h('select', { className: 'wbx-select', value: realmScope, onChange: event => setRealmScope(event.target.value) },
          h('option', { value: '' }, '全部版本'),
          h('option', { value: 'intl' }, '国际版'),
          h('option', { value: 'cn' }, '国内版')),
        h('select', { className: 'wbx-select', value: outcome, onChange: event => { setOutcome(event.target.value); setPage(1) } },
          h('option', { value: '' }, '全部结果'),
          h('option', { value: 'completed' }, '成功'),
          h('option', { value: 'failed' }, '失败'),
          h('option', { value: 'upstream_aborted' }, '上游中断'),
          h('option', { value: 'client_aborted' }, '客户端取消')),
        h('select', { className: 'wbx-select', value: account, onChange: event => { setAccount(event.target.value); setPage(1) } },
          h('option', { value: '' }, '全部账号'),
          options.accounts.map(value => h('option', { key: value, value }, value))),
        h('select', { className: 'wbx-select', value: model, onChange: event => { setModel(event.target.value); setPage(1) } },
          h('option', { value: '' }, '全部模型'),
          options.models.map(value => h('option', { key: value, value }, value))),
        h('select', { className: 'wbx-select', value: keyFilter, onChange: event => { setKeyFilter(event.target.value); setPage(1) } },
          h('option', { value: '' }, '全部 Key'),
          options.keys.map(item => h('option', { key: item.id, value: item.id }, item.label))),
        h('select', { className: 'wbx-select', value: String(limit), onChange: event => { setLimit(Number(event.target.value)); setPage(1) } },
          h('option', { value: '10' }, '10 条/页'),
          h('option', { value: '20' }, '20 条/页'),
          h('option', { value: '50' }, '50 条/页'),
          h('option', { value: '100' }, '100 条/页'),
          h('option', { value: '200' }, '200 条/页')),
        h('span', { className: 'wbx-row-end' }),
        h(Btn, { mini: true, busy: recent.loading, onClick: () => recent.reload() }, '查询'),
      ),
      recent.error ? h(Notice, { tone: 'bad' }, recent.error) : null,
      pageRows.length === 0
        ? (recent.loading ? h(Skeleton, { rows: 4 }) : h(Empty, null, '没有匹配的请求'))
        : h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '时间'), h('th', null, '模型'), h('th', null, '账号'),
                h('th', null, 'Key'), h('th', { className: 'wbx-num' }, '入/出'),
                h('th', { className: 'wbx-num' }, '缓存'), h('th', { className: 'wbx-num' }, '积分'),
                h('th', { className: 'wbx-num' }, '耗时'), h('th', null, '结果'))),
              h('tbody', null, pageRows.map((row, index) => {
                const item = obj(row)
                const fallback = fallbackNote(item)
                return h('tr', { key: `${str(item.at)}-${index}` },
                  h('td', { className: 'wbx-mono', title: fmtTime(item.at) }, fmtTime(item.at)),
                  h('td', { title: str(item.model) },
                    str(item.model) || '—',
                    fallback
                      ? h('span', {
                          className: 'wbx-mini-chip',
                          'data-tone': 'warn',
                          title: `原请求模型 ${fallback.from}，本次由 ${fallback.to} 服务`,
                          style: { marginLeft: '5px' },
                        }, '降级')
                      : null),
                  h('td', { title: str(item.account) }, str(item.account) || '—'),
                  h('td', { title: str(item.key_name) || str(item.key) }, str(item.key_name) || str(item.key) || '—'),
                  h('td', { className: 'wbx-num' }, `${fmtCompact(item.prompt_tokens)} / ${fmtCompact(item.completion_tokens)}`),
                  h('td', { className: 'wbx-num' }, num(item.cached_tokens) > 0 ? fmtCompact(item.cached_tokens) : '—'),
                  h('td', { className: 'wbx-num' }, num(item.credit) > 0 ? fmtCredits(item.credit) : '—'),
                  h('td', { className: 'wbx-num' }, item.elapsed_ms ? `${fmtInt(item.elapsed_ms)}` : '—'),
                  h('td', null, h(Chip, { tone: outcomeTone(item.outcome) }, outcomeLabel(item.outcome))))
              })))),
      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, disabled: page <= 1, onClick: () => setPage(Math.max(1, page - 1)) }, '上一页'),
        h('span', { className: 'wbx-muted' }, `第 ${fmtInt(page)} / ${fmtInt(totalPages)} 页`),
        h(Btn, { mini: true, disabled: page >= totalPages, onClick: () => setPage(page + 1) }, '下一页'),
      ),
    ),

    // ================= 性能分位（网关侧计算，覆盖比一页明细更多的行） =====
    perfData && perfData.rows.length > 0
      ? h(Card, {
          title: '性能分位',
          sub: `网关侧统计 · 采样 ${fmtInt(perfData.sampled)} 行${perfData.sampleCapped ? '（只覆盖最新的这些请求）' : ''}`,
          side: h('div', { className: 'wbx-row' },
            perfData.successRate !== null
              ? h(Chip, { tone: perfData.successRate >= 99 ? 'ok' : 'warn' }, `成功率 ${fmtPct(perfData.successRate)}`)
              : null,
            h(Btn, { mini: true, busy: perf.loading, onClick: () => perf.reload() }, '刷新')),
        },
          h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '指标'), h('th', { className: 'wbx-num' }, '平均'),
                h('th', { className: 'wbx-num' }, 'P50'), h('th', { className: 'wbx-num' }, 'P90'),
                h('th', { className: 'wbx-num' }, 'P99'), h('th', { className: 'wbx-num' }, '最大'))),
              h('tbody', null, perfData.rows.map(row => h('tr', { key: row.label },
                h('td', null, row.label, h('span', { className: 'wbx-muted' }, ` · ${row.unit}`)),
                h('td', { className: 'wbx-num' }, fmtMetric(row.avg, row.unit)),
                h('td', { className: 'wbx-num' }, fmtMetric(row.p50, row.unit)),
                h('td', { className: 'wbx-num' }, fmtMetric(row.p90, row.unit)),
                h('td', { className: 'wbx-num' }, fmtMetric(row.p99, row.unit)),
                h('td', { className: 'wbx-num' }, fmtMetric(row.max, row.unit))))))),
          h('p', { className: 'wbx-muted' },
            '网关从用量日志尾部采样后计算，与它自己的看板同源；成功率只看这批采样行。'),
        )
      : (perf.error ? h(Notice, { tone: 'warn' }, `性能分位不可用：${perf.error}`) : null),

    // ================= 积分换算（每 100M Token 消耗） =====================
    trendTop.length > 0 && trendDates.length > 0
      ? h(Card, {
          title: '积分换算趋势',
          sub: `每 100M Token 实际扣分 · 近 ${fmtInt(trendDates.length)} 天 · 仅统计成功且有扣分的文本对话`,
          side: h(Btn, { mini: true, busy: creditTrend.loading, onClick: () => creditTrend.reload() }, '刷新'),
        },
          h(LineChart, {
            series: trendTop.slice(0, 3).map((row, index) => ({
              key: row.model,
              label: row.model,
              className: index === 1 ? 'wbx-line--alt' : undefined,
              values: row.values,
            })),
            labels: trendLabels,
            height: 170,
            legend: true,
            ariaLabel: '各模型每 100M Token 的积分消耗趋势',
            emptyText: '该区间没有同时记录 Token 与扣分的成功对话',
          }),
          h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '模型'), h('th', { className: 'wbx-num' }, '样本'),
                h('th', { className: 'wbx-num' }, 'Token'), h('th', { className: 'wbx-num' }, '积分'),
                h('th', { className: 'wbx-num' }, '每 100M Token'))),
              h('tbody', null, trendTop.map(row => {
                const rate = row.totalTokens > 0 ? (row.totalCredits / row.totalTokens) * 100000000 : 0
                return h('tr', { key: row.model },
                  h('td', { className: 'wbx-mono', title: row.model }, row.model || '—'),
                  h('td', { className: 'wbx-num' }, fmtInt(row.samples)),
                  h('td', { className: 'wbx-num' }, fmtCompact(row.totalTokens)),
                  h('td', { className: 'wbx-num' }, fmtCredits(row.totalCredits)),
                  h('td', { className: 'wbx-num' }, rate > 0 ? fmtCredits(rate) : '—'))
              })))),
        )
      : null,

    h('div', { className: 'wbx-grid' },
      h(Card, { title: '剩余额度', sub: '来自 /usage/remaining · 按账号与模型' },
        remaining.error ? h(Notice, { tone: 'bad' }, remaining.error) : null,
        !remaining.data
          ? h(Skeleton, { rows: 3 })
          : (() => {
              const data = obj(remaining.data)
              const budgetRows = arr(data.rows)
              const modelRows = arr(data.models)
              if (budgetRows.length === 0 && modelRows.length === 0) {
                // No per-account budget yet; still report the window the gateway is measuring.
                const scalars = Object.entries(data).filter(([, value]) => value === null || typeof value !== 'object')
                if (scalars.length === 0) return h(Empty, null, '网关未返回剩余额度数据')
                return h('div', null,
                  h(KV, { k: '统计窗口', v: `${fmtDuration(data.window_seconds)}` }),
                  h(KV, { k: '生成于', v: str(data.generated_iso) || '—' }),
                  h('p', { className: 'wbx-muted' }, '暂无按账号的额度快照；在网关看板刷新积分或触发额度扫描后会出现。'))
              }
              return h('div', { className: 'wbx-stack' },
                h('div', { className: 'wbx-row' },
                  h(Chip, null, `窗口 ${fmtDuration(data.window_seconds)}`),
                  h(Chip, null, `生成于 ${str(data.generated_iso) || '—'}`),
                  h(Chip, null, `${fmtInt(budgetRows.length)} 个账号×模型组合`),
                ),
                budgetRows.length === 0
                  ? h(Empty, null, '暂无按账号的额度快照')
                  : h('div', { className: 'wbx-table-wrap' },
                      h('table', { className: 'wbx-table' },
                        h('thead', null, h('tr', null,
                          h('th', null, '账号'), h('th', null, '区域'), h('th', null, '模型'),
                          h('th', { className: 'wbx-num' }, '已用'), h('th', { className: 'wbx-num' }, '预算'),
                          h('th', { className: 'wbx-num' }, '剩余'), h('th', null, '重置'))),
                        h('tbody', null, budgetRows.map((row, index) => {
                          const item = obj(row)
                          const cooling = item.cooling === true
                          return h('tr', { key: `${str(item.uid)}-${str(item.model)}-${index}` },
                            h('td', { title: str(item.uid) }, str(item.nickname) || str(item.uid).slice(0, 8) || '—'),
                            h('td', null, accountRealmLabel(item.realm)),
                            h('td', { className: 'wbx-mono', title: str(item.model) }, str(item.model) || '—'),
                            h('td', { className: 'wbx-num' }, fmtCompact(item.used)),
                            h('td', { className: 'wbx-num' }, item.budget === null || item.budget === undefined ? (item.estimated ? '估算' : '—') : fmtCompact(item.budget)),
                            h('td', { className: 'wbx-num' }, item.remaining === null || item.remaining === undefined ? '—' : fmtCompact(item.remaining)),
                            h('td', null, cooling
                              ? h(Chip, { tone: 'warn' }, '冷却中')
                              : h('span', { className: 'wbx-muted' }, str(item.reset_iso) || '—')))
                        })))),
                modelRows.length > 0
                  ? h('div', { className: 'wbx-table-wrap' },
                      h('table', { className: 'wbx-table' },
                        h('thead', null, h('tr', null,
                          h('th', null, '模型'), h('th', null, '区域'), h('th', { className: 'wbx-num' }, '可用'),
                          h('th', { className: 'wbx-num' }, '冷却'), h('th', { className: 'wbx-num' }, '未知'))),
                        h('tbody', null, modelRows.map((row, index) => {
                          const item = obj(row)
                          return h('tr', { key: `${str(item.model)}-${index}` },
                            h('td', { className: 'wbx-mono' }, str(item.model) || '—'),
                            h('td', null, accountRealmLabel(item.realm)),
                            h('td', { className: 'wbx-num' }, fmtInt(item.available)),
                            h('td', { className: 'wbx-num' }, fmtInt(item.cooling)),
                            h('td', { className: 'wbx-num' }, fmtInt(item.unknown)))
                        }))))
                  : null,
              )
            })(),
      ),

      h(Card, { title: '服务端账号聚合', sub: '来自 /usage/by-account' },
        byAccount.error ? h(Notice, { tone: 'bad' }, byAccount.error) : null,
        serverByAccount.length === 0
          ? (byAccount.loading ? h(Skeleton, { rows: 3 }) : h(Empty, null, '暂无数据'))
          : h('div', { className: 'wbx-table-wrap' },
              h('table', { className: 'wbx-table' },
                h('thead', null, h('tr', null,
                  h('th', null, '账号'), h('th', { className: 'wbx-num' }, '请求'), h('th', { className: 'wbx-num' }, 'Token'))),
                h('tbody', null, serverByAccount.map((row, index) => {
                  const item = obj(row)
                  return h('tr', { key: index },
                    h('td', null, str(item.account) || str(item.uid) || str(item.name) || '—'),
                    h('td', { className: 'wbx-num' }, fmtInt(item.requests || item.count)),
                    h('td', { className: 'wbx-num' }, fmtCompact(item.total_tokens || item.tokens)))
                })))),
      ),
    ),
  )
}

    // ===== src/client/07-settings-logs.js =====
// ---------------------------------------------------------------------------
// 设置 — two halves that must stay separate in the reader's mind:
//   * 插件连接: how this plugin reaches and authenticates to the gateway.
//   * 网关设置: the gateway's own persisted settings (read-mostly here).
// ---------------------------------------------------------------------------

function SettingsModule(props) {
  const p = props || {}
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [draft, setDraft] = React.useState(null)
  const [password, setPassword] = React.useState('')

  const status = useLoader(fetchStatus, [], 0)
  const gatewaySettings = useLoader(async () => (await gwData('/settings')).payload, [], 0)
  const process = useLoader(async () => {
    const { data } = await hostFetch('/process', { headers: { Accept: 'application/json' } })
    return data
  }, [], 4000)

  // Seed the editable draft once, then let the user own it until they save.
  React.useEffect(() => {
    if (draft !== null) return
    const config = obj(status.data && status.data.config)
    if (Object.keys(config).length === 0) return
    setDraft({
      baseUrl: str(config.baseUrl),
      gatewayDir: str(config.gatewayDir),
      launcher: str(config.launcher),
      pollSeconds: num(config.pollSeconds) || 15,
      autoLogin: config.autoLogin !== false,
      updateRepo: str(config.updateRepo),
      modelWatchMinutes: num(config.modelWatchMinutes) === 0 ? 0 : (num(config.modelWatchMinutes) || 15),
      intlModelAlias: config.intlModelAlias !== false,
    })
  }, [status.data, draft])

  const config = obj(status.data && status.data.config)
  const gateway = obj(status.data && status.data.gateway)
  const connected = gateway.reachable === true
  const authenticated = gateway.authenticated === true

  async function saveConfig() {
    if (!draft) return
    setBusy('save')
    setNotice(null)
    try {
      const body = { ...draft }
      if (password) body.panelPassword = password
      const { data } = await postJson('/settings', body)
      if (data.ok !== true) throw new Error(str(data.error) || '保存失败')
      setPassword('')
      const login = obj(data.login)
      setNotice(login.ok === true
        ? { tone: 'ok', text: '已保存，并已用该密码登录网关' }
        : { tone: 'warn', text: `已保存；网关登录未成功：${str(login.error) || '未知原因'}` })
      await status.reload()
      void p.onConfigChange && p.onConfigChange()
    } catch (error) {
      setNotice({ tone: 'bad', text: `保存失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function loginNow() {
    setBusy('login')
    setNotice(null)
    try {
      const { data } = await postJson('/login', password ? { password } : {})
      if (data.ok === true) {
        setPassword('')
        setNotice({ tone: 'ok', text: '登录成功' })
        await status.reload()
      } else {
        setNotice({ tone: 'bad', text: `登录失败：${str(data.error) || '密码不正确'}` })
      }
    } catch (error) {
      setNotice({ tone: 'bad', text: `登录失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function logoutNow() {
    setBusy('logout')
    try {
      await postJson('/logout', {})
      setNotice({ tone: 'info', text: '已注销面板会话' })
      await status.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `注销失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function processAction(action) {
    setBusy(`proc-${action}`)
    setNotice(null)
    try {
      const { data } = await postJson('/process', { action })
      if (data.ok !== true) throw new Error(str(data.error) || '操作失败')
      if (action === 'start') {
        // A spawned process is not a working gateway: report what the Host found.
        setNotice(data.alreadyRunning === true
          ? { tone: 'ok', text: '网关已在运行，已重新验证并自动登录' }
          : (data.ready === true
              ? { tone: 'ok', text: '网关已启动并响应 /health' }
              : { tone: 'warn', text: '进程已拉起，但网关暂未响应 /health；见下方输出' }))
      } else if (action === 'stop') {
        setNotice({ tone: 'info', text: str(data.stoppedRecordedPid) ? `已停止网关进程（PID ${str(data.stoppedRecordedPid)}）` : '已停止由本插件启动的网关进程' })
      } else if (action === 'detect') {
        const found = str(obj(data.config).gatewayDir)
        setNotice(found
          ? { tone: 'ok', text: `已找到网关目录：${found}` }
          : { tone: 'warn', text: '没有找到包含 wb_proxy.py 的目录，请手动填写' })
      } else {
        setNotice({ tone: 'ok', text: obj(data.gateway).reachable === true ? '网关可达' : '网关不可达' })
      }
      await Promise.all([process.reload(), status.reload()])
    } catch (error) {
      setNotice({ tone: 'bad', text: `操作失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function saveGatewayFlag(key, value) {
    setBusy(key)
    setNotice(null)
    try {
      const outcome = await gwAction('/settings/save', { [key]: value })
      if (!outcome.ok) throw new Error(outcome.message)
      setNotice({ tone: 'ok', text: outcome.message ? `已保存 ${key}：${outcome.message}` : `已保存 ${key}` })
      await gatewaySettings.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `保存失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  const gs = obj(gatewaySettings.data)
  const apiKeys = arr(gs.api_keys)
  const processView = obj(obj(process.data).process)

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,

    h(Card, { title: '插件连接', sub: '本插件如何访问网关（保存在本机，密码不进入页面脚本）' },
      h('div', { className: 'wbx-row' },
        h(Pill, { tone: connected ? 'ok' : 'bad' }, connected ? '网关在线' : '网关离线'),
        h(Pill, { tone: authenticated ? 'ok' : 'warn' }, authenticated ? '面板已登录' : '面板未登录'),
        str(gateway.error) ? h(Chip, { tone: 'bad' }, str(gateway.error)) : null,
      ),
      draft
        ? h('div', { className: 'wbx-form' },
            h(Field, {
              label: '网关地址',
              value: draft.baseUrl,
              placeholder: 'http://127.0.0.1:8788',
              onChange: value => setDraft({ ...draft, baseUrl: value }),
            }),
            h(Field, {
              label: '面板密码',
              type: 'password',
              value: password,
              placeholder: config.panelPasswordConfigured ? '已保存，留空则不修改' : '首次使用请填写',
              onChange: setPassword,
            }),
            h(Field, {
              label: '轮询间隔（秒）',
              value: draft.pollSeconds,
              onChange: value => setDraft({ ...draft, pollSeconds: value }),
            }),
            h('div', { className: 'wbx-field' },
              h('span', { className: 'wbx-field-label' }, '自动登录'),
              h('div', { className: 'wbx-row', style: { height: '30px' } },
                h(Switch, {
                  checked: draft.autoLogin === true,
                  label: '自动登录',
                  onChange: value => setDraft({ ...draft, autoLogin: value }),
                }),
                h('span', { className: 'wbx-muted' }, draft.autoLogin ? '保存后自动登录' : '手动登录'),
              )),
            h(Field, {
              className: 'wbx-form-wide',
              label: '网关目录（留空则自动探测）',
              value: draft.gatewayDir,
              placeholder: 'D:\\...\\workbuddy2api-hub\\wb-proxy',
              onChange: value => setDraft({ ...draft, gatewayDir: value }),
            }),
            h(Field, {
              className: 'wbx-form-wide',
              label: '启动脚本（留空则用目录内自带的 Python）',
              value: draft.launcher,
              placeholder: '留空即可；如 start-wb-proxy.bat',
              onChange: value => setDraft({ ...draft, launcher: value }),
            }),
            h(Field, {
              className: 'wbx-form-wide',
              label: '更新仓库（owner/repo，网关自身的更新链使用）',
              value: draft.updateRepo,
              placeholder: str(config.updateRepoDefault) || 'niyouqianma/workbuddy2api-hub',
              onChange: value => setDraft({ ...draft, updateRepo: value }),
            }),
            h(Field, {
              className: 'wbx-form-wide',
              label: '模型倍率巡检间隔（分钟，0 = 关闭）',
              value: draft.modelWatchMinutes,
              placeholder: '15',
              onChange: value => setDraft({ ...draft, modelWatchMinutes: value }),
            }),
            h(SwitchLine, {
              checked: draft.intlModelAlias !== false,
              onChange: value => setDraft({ ...draft, intlModelAlias: value }),
            }, '国际版 Flash 缺少基础 ID 时改用付费 -sg（新版网关在目录提供 deepseek-v4.1-flash 时自动直达；免费性以目录价与实际计费结果为准，活动/配额另计，版本需指纹证明；修改后需重启网关）'),
          )
        : h(Skeleton, { rows: 2 }),
      h('div', { className: 'wbx-row' },
        h(Btn, { variant: 'primary', mini: true, busy: busy === 'save', onClick: saveConfig }, '保存'),
        h(Btn, { mini: true, busy: busy === 'login', onClick: loginNow }, '立即登录'),
        h(Btn, { mini: true, variant: 'quiet', busy: busy === 'logout', onClick: logoutNow }, '注销会话'),
        h('span', { className: 'wbx-row-end' }),
        h('span', { className: 'wbx-muted wbx-mono' }, str(config.configPath)),
      ),
      h('p', { className: 'wbx-muted' },
        '面板密码只送到本机 Host（DSH 进程）用于换取网关会话令牌，浏览器脚本拿不到它；令牌保存在内存，网关重启后本插件会自动重新登录一次。'),
      // The repository only reaches the gateway as a start-time environment
      // variable, so a running process keeps the previous value. Saying so here is
      // what stops "I changed it and nothing happened".
      str(config.updateRepo) && str(config.updateRepoApplied) && str(config.updateRepo) !== str(config.updateRepoApplied)
        ? h(Notice, { tone: 'warn' },
            `更新仓库已改为 ${str(config.updateRepo)}，但当前运行的网关仍以 ${str(config.updateRepoApplied)} 启动；在「网关进程」里重启一次后生效。`)
        : (str(config.updateRepo) && !str(config.updateRepoApplied)
            ? h('p', { className: 'wbx-muted' },
                '当前网关不是由本插件启动的，无法确认它使用哪个仓库检查更新；用「网关进程 → 启动网关」接管后即可确认。')
            : null),
    ),

    h(Card, { title: '网关进程', sub: '可直接从这里启动/停止网关，不需要另外运行启动脚本' },
      h('div', { className: 'wbx-row' },
        h(Pill, { tone: processView.running || processView.adopted ? (gateway.reachable ? 'ok' : 'idle') : (gateway.reachable ? 'idle' : 'bad') },
          processView.running
            ? `本插件已启动 · PID ${str(processView.pid)}`
            : (processView.adopted
                ? `本插件早前启动 · PID ${str(obj(processView.adopted).pid)}`
                : (gateway.reachable ? '网关在运行（外部启动）' : '网关未运行'))),
        h('span', { className: 'wbx-row-end' }),
        h(Btn, {
          variant: 'primary', mini: true,
          busy: busy === 'proc-start',
          disabled: gateway.reachable === true,
          onClick: () => processAction('start'),
        }, '启动网关'),
        h(Btn, { mini: true, busy: busy === 'proc-probe', onClick: () => processAction('probe') }, '探测'),
        h(Btn, {
          mini: true, variant: 'danger',
          busy: busy === 'proc-stop',
          disabled: !processView.running && !processView.adopted && gateway.reachable !== true,
          title: '停止网关进程（插件重启后仍可通过记录的 PID 或端口停止）',
          onClick: () => processAction('stop'),
        }, '停止'),
        h(Btn, { mini: true, variant: 'quiet', busy: busy === 'proc-detect', onClick: () => processAction('detect') }, '重新探测目录'),
      ),
      h('p', { className: 'wbx-muted' },
        '启动使用网关目录下自带的 Python 运行时（python/python.exe -m wb_proxy），以隐藏窗口方式拉起，不会弹出额外控制台；也可在下方指定启动脚本覆盖。'),
      str(config.gatewayDir)
        ? h('p', { className: 'wbx-muted wbx-mono' },
            `网关目录：${str(config.gatewayDir)}`,
            config.gatewayDirDetected ? '（自动探测）' : '（手动指定）')
        : h(Notice, { tone: 'warn' }, '尚未找到网关目录：把网关解压到任意位置后点「重新探测目录」，或在下方手动填写。'),
      arr(processView.tail).length > 0
        ? h('div', {
            className: 'wbx-mono',
            style: {
              maxHeight: '180px', overflow: 'auto', fontSize: '11.5px', padding: '8px 10px',
              border: '1px solid var(--wbx-border)', borderRadius: '9px',
              background: 'var(--wbx-surface-inset)', color: 'var(--wbx-text)',
              whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
            },
          }, arr(processView.tail).slice(-60).join('\n'))
        : null,
      processView.lastExit
        ? h('p', { className: 'wbx-muted' }, `上次退出：code=${str(obj(processView.lastExit).code)} at ${str(obj(processView.lastExit).at)}`)
        : null,
    ),

    h(Card, { title: '网关设置', sub: gatewaySettings.error ? '' : '读取自网关 /settings' },
      gatewaySettings.error ? h(Notice, { tone: 'bad' }, gatewaySettings.error) : null,
      !gatewaySettings.data
        ? h(Skeleton, { rows: 3 })
        : h('div', null,
            h('div', { className: 'wbx-row' },
              h(SwitchLine, {
                checked: gs.stats_tz_beijing === true,
                disabled: busy === 'stats_tz_beijing',
                onChange: value => saveGatewayFlag('stats_tz_beijing', value),
              }, '统计时区按北京时间（固定 UTC+8）'),
            ),
            h('div', { className: 'wbx-row' },
              h(SwitchLine, {
                checked: gs.model_aliases_enabled === true,
                disabled: busy === 'model_aliases_enabled',
                onChange: value => saveGatewayFlag('model_aliases_enabled', value),
              }, '启用模型别名'),
            ),
            h(KV, { k: '面板默认密码', v: gs.panel_password_is_default ? h(Chip, { tone: 'bad' }, '仍是默认密码，请尽快修改') : '已修改' }),
            h(KV, { k: '鉴权', v: gs.auth_required ? '需要 API Key' : '不需要' }),
            h(KV, { k: '主 API Key', v: h('span', { className: 'wbx-mono' }, str(gs.api_key_masked) || '未设置') }),
            h(KV, { k: 'UI 语言', v: str(gs.ui_language) || '—' }),
          ),
    ),

    // 模型调用 Key 的增删改（含国际版 / 国内版绑定）在 07b-keys.js 里，
    // 因为它的保存契约是 upsert，需要独立成组件才能保证「不误删」。
    h(ApiKeysCard, {
      apiKeys,
      onNotice: setNotice,
      onChanged: () => gatewaySettings.reload(),
    }),
  )
}

// ---------------------------------------------------------------------------
// 日志 — the gateway's own log feed.
// ---------------------------------------------------------------------------
function LogsModule(props) {
  const p = props || {}
  const [level, setLevel] = React.useState('')
  const [search, setSearch] = React.useState('')
  const [applied, setApplied] = React.useState('')
  const [limit, setLimit] = React.useState(200)
  const [busy, setBusy] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [follow, setFollow] = React.useState(true)

  const logs = useLoader(async () => {
    const query = { limit }
    if (level) query.level = level
    if (applied) query.search = applied
    return (await gwData('/logs', { query })).payload
  }, [level, applied, limit], follow ? Math.max(5, num(p.pollSeconds) || 15) * 1000 : 0)

  const items = arr(logs.data && logs.data.logs)
  const counts = React.useMemo(() => {
    const acc = { ERROR: 0, WARN: 0, INFO: 0 }
    for (const row of items) {
      const value = str(obj(row).level).toUpperCase()
      if (acc[value] !== undefined) acc[value] += 1
    }
    return acc
  }, [items])

  async function clearLogs() {
    setBusy('clear')
    setNotice(null)
    try {
      const outcome = await gwAction('/logs/clear', {})
      if (!outcome.ok) throw new Error(outcome.message)
      setNotice({ tone: 'ok', text: '日志已清空' })
      await logs.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `清空失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /**
   * Download the gateway's own log file.
   *
   * `/logs/export` answers with `text/plain` + an attachment filename, not JSON,
   * so it goes through the Host's `/download` route rather than the JSON
   * passthrough. The gateway applies its own masking to those lines.
   */
  async function exportLogs() {
    setBusy('export')
    setNotice(null)
    try {
      const saved = await downloadFromGateway('/logs/export')
      setNotice({
        tone: 'ok',
        text: `已导出 ${str(saved.name)}（${fmtCompact(saved.bytes)} 字节）`,
      })
    } catch (error) {
      setNotice({ tone: 'bad', text: `导出失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  const mode = str(logs.data && logs.data.mode) || 'memory'
  const total = num(logs.data && logs.data.total)

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    logs.error ? h(Notice, { tone: 'bad' }, logs.error) : null,

    h(Card, {
      title: '日志',
      sub: `${mode === 'db' ? '数据库模式' : '内存缓冲'} · 返回 ${fmtInt(items.length)} / 共 ${fmtInt(total)} 条`,
      side: h('div', { className: 'wbx-row' },
        h(SwitchLine, { checked: follow, onChange: setFollow }, '自动刷新'),
        h(Btn, { mini: true, busy: logs.loading, onClick: () => logs.reload() }, '刷新')),
    },
      h('div', { className: 'wbx-row' },
        h('select', { className: 'wbx-select', value: level, onChange: event => setLevel(event.target.value) },
          h('option', { value: '' }, '全部级别'),
          h('option', { value: 'ERROR' }, 'ERROR'),
          h('option', { value: 'WARN' }, 'WARN'),
          h('option', { value: 'INFO' }, 'INFO')),
        h('select', { className: 'wbx-select', value: String(limit), onChange: event => setLimit(Number(event.target.value)) },
          h('option', { value: '100' }, '100 条'),
          h('option', { value: '200' }, '200 条'),
          h('option', { value: '500' }, '500 条'),
          h('option', { value: '1000' }, '1000 条')),
        h('input', {
          className: 'wbx-input wbx-search',
          placeholder: '搜索内容 / 标签',
          value: search,
          onChange: event => setSearch(event.target.value),
          onKeyDown: event => { if (event.key === 'Enter') setApplied(search.trim()) },
        }),
        h(Btn, { mini: true, onClick: () => setApplied(search.trim()) }, '搜索'),
        applied ? h(Btn, { mini: true, variant: 'quiet', onClick: () => { setSearch(''); setApplied('') } }, '清除') : null,
        h('span', { className: 'wbx-row-end' }),
        h(Chip, { tone: counts.ERROR > 0 ? 'bad' : undefined }, `错误 ${fmtInt(counts.ERROR)}`),
        h(Chip, { tone: counts.WARN > 0 ? 'warn' : undefined }, `警告 ${fmtInt(counts.WARN)}`),
        h(Chip, null, `信息 ${fmtInt(counts.INFO)}`),
      ),

      // A wall of ERROR rows reads as an outage. Most 429s are the pool being busy
      // or an upstream window resetting, and neither is a fault — so say which is
      // which before the user starts hunting a bug that is not there.
      (() => {
        const summary = summarizeGatewayErrors(items.filter(row => str(obj(row).level).toUpperCase() === 'ERROR'))
        const busy = summary.poolBusy
        const limited = summary.rateLimit
        if (busy === 0 && limited === 0) return null
        return h('div', { className: 'wbx-row' },
          busy > 0 ? h(Chip, { tone: 'warn' }, `${fmtInt(busy)} 条并发已满（正常，稍后重试）`) : null,
          limited > 0 ? h(Chip, { tone: 'idle' }, `${fmtInt(limited)} 条上游限流（等到重置时刻）`) : null,
          h('span', { className: 'wbx-muted' }, '这两类都不是故障。'))
      })(),

      items.length === 0
        ? (logs.loading ? h(Skeleton, { rows: 4 }) : h(Empty, null, '没有匹配的日志'))
        : h('div', { className: 'wbx-logs' }, items.slice().reverse().map((row, index) => {
            const item = obj(row)
            const lvl = str(item.level).toUpperCase() || 'INFO'
            return h('div', { className: 'wbx-log', key: str(item.id) || index },
              h('span', { className: 'wbx-log-time' }, str(item.ts) || '—'),
              h('span', { className: 'wbx-log-level', 'data-level': lvl }, lvl),
              h('span', { className: 'wbx-log-tag', title: str(item.tag) }, str(item.tag) || '—'),
              h('span', { className: 'wbx-log-msg' }, str(item.msg)))
          })),

      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, busy: busy === 'clear', variant: 'danger', onClick: clearLogs }, '清空日志'),
        h(Btn, { mini: true, busy: busy === 'export', onClick: exportLogs, title: '把网关日志下载为文本文件' }, '导出日志'),
        h('span', { className: 'wbx-row-end' }),
        str(logs.data && logs.data.stored) && mode === 'db'
          ? h('span', { className: 'wbx-muted' }, `库内 ${fmtInt(logs.data.stored)} 条 · ${fmtCompact(logs.data.db_bytes)} B`)
          : null,
      ),
    ),
  )
}

    // ===== src/client/07a-updates.js =====
// ---------------------------------------------------------------------------
// WorkBuddy 网关更新
//
// One question: is the gateway this panel talks to older than the newest stable
// release? Two different processes answer the two halves of that:
//
//   * discovery — this plugin's Host half asks GitHub (routes `/update`,
//     `/update/check`, `/update/preferences`). It answers even when the gateway's
//     own updater is stale, which is exactly the case on an installation made from
//     the v2.0.1/v2.1.x portable package: its bundled `wb_updates.py` still points
//     at a repository that no longer exists, so its 检查更新 answers `HTTP 404`.
//   * installation — the gateway's own updater owns it (`POST /updates/install`),
//     because a running process is the only thing that knows its port, its package
//     layout and its retained backups. The panel queues that request and shows the
//     progress the gateway reports.
//
// The panel never downloads an archive itself, and never claims a version changed
// until the gateway comes back *reporting* that version.
// This page owns ONLY the Python gateway runtime. The plugin package itself is
// updated from the shell's single global 「插件更新」 view (PluginUpdateCenter).
// ---------------------------------------------------------------------------

/** How the gateway's own update chain advertises itself on `/updates`. */
function updateChainState(status, config) {
  const s = obj(status)
  const gateway = obj(s.gateway)
  if (gateway.reachable !== true) {
    return {
      tone: 'idle',
      label: '网关离线',
      detail: '网关未运行，无法安装或回退；发现更新仍然可用。',
      installable: false,
    }
  }
  const repo = str(obj(config).updateRepo)
  const applied = str(obj(config).updateRepoApplied)
  if (repo && applied && repo !== applied) {
    // The repository change only reaches the gateway as a start-time environment
    // variable, so a running process still holds the previous value.
    return {
      tone: 'warn',
      label: '需重启网关',
      detail: `安装源为 ${applied}（当前运行的网关以它启动）；改成 ${repo} 需要先「停止」再「启动」网关才会生效。`,
      installable: false,
    }
  }
  if (repo && !applied) {
    return {
      tone: 'warn',
      label: '更新源未生效',
      detail: '网关不是由本插件启动的，无法确认它使用哪个仓库检查更新；在「设置 → 网关进程」点「停止」再「启动」即可接管。',
      installable: false,
    }
  }
  return {
    tone: 'ok',
    label: '可安装',
    detail: `安装源 ${repo || '网关内置默认仓库'}：网关将自行下载、校验并替换程序文件。`,
    installable: true,
  }
}

/** The gateway's own answer from `/updates`, normalized for display. */
function gatewayUpdateState(payload) {
  const data = obj(payload)
  const install = obj(data.installation)
  return {
    reported: Object.keys(data).length > 0,
    currentVersion: str(data.current_version),
    latestVersion: str(data.latest_version),
    updateAvailable: data.update_available === true,
    enabled: data.enabled === true,
    checking: data.checking === true,
    lastAttempt: str(data.last_attempt),
    lastSuccess: str(data.last_success),
    lastError: str(data.last_error),
    releaseUrl: str(data.release_url),
    installEnabled: data.install_enabled === true,
    rollbackEnabled: data.rollback_enabled === true,
    state: str(install.state) || 'idle',
    stateVersion: str(install.version),
    stateMessage: str(install.message),
    stateUpdatedAt: str(install.updated_at),
  }
}

/** The states an install/rollback task passes through, in the gateway's own words. */
const INSTALL_STATE_LABELS = {
  idle: '空闲',
  queued: '已排队',
  downloading: '下载中',
  verifying: '校验中',
  backing_up: '备份中',
  stopping: '停止网关',
  applying: '安装文件',
  restoring: '恢复文件',
  restarting: '重启网关',
  checking: '健康检查',
  succeeded: '已完成',
  restored: '已回退',
  rolling_back: '正在回退',
  rolled_back: '已回退',
  failed: '失败',
  unavailable: '不可用',
}

/** True while the gateway says a task is still running. */
const INSTALL_ACTIVE_STATES = new Set([
  'queued', 'downloading', 'verifying', 'backing_up', 'stopping',
  'applying', 'restoring', 'restarting', 'checking', 'rolling_back',
])

function installStateLabel(state) {
  const text = str(state) || 'idle'
  return INSTALL_STATE_LABELS[text] || text
}

function installStateTone(state) {
  const text = str(state)
  if (text === 'succeeded' || text === 'restored' || text === 'rolled_back') return 'ok'
  if (text === 'failed') return 'bad'
  if (INSTALL_ACTIVE_STATES.has(text)) return 'accent'
  return 'idle'
}

/**
 * Classify a release note into what this plugin can actually act on.
 *
 * 发布说明 covers the WorkBuddy gateway. Its built-in CodeArts exit has a
 * separate release cycle from the DSH CodeArts service used by this panel.
 *
 * Verdicts:
 *   skip  — outside the panel's coverage (CodeArts, TTS/ASR, images, MCP, agents…)
 *   using — something this panel already shows today
 *   adopt — a gateway improvement this panel can surface a little better
 */
const NOTE_SCOPES = [
  // --- outside this panel's coverage ---------------------------------------
  { verdict: 'skip', re: /CodeArts|codearts/i, scope: 'CodeArts' },
  { verdict: 'skip', re: /语音|TTS|ASR|audio\//i, scope: '语音' },
  { verdict: 'skip', re: /去水印|strip-watermark|生图|改图|生视频|文本嵌入|embeddings|\/mcp\b|MCP 服务|MCP 媒体/i, scope: '媒体 / MCP' },
  { verdict: 'skip', re: /^MCP/i, scope: '媒体 / MCP' },
  { verdict: 'skip', re: /智能体/i, scope: '智能体' },
  // --- already surfaced by this panel -------------------------------------
  { verdict: 'using', re: /临期|expiring/i, scope: '账号' },
  { verdict: 'using', re: /不可续期|invalid_grant|凭证/i, scope: '账号' },
  { verdict: 'using', re: /降级链|fallback_from|6004/i, scope: '用量 / 降级' },
  { verdict: 'using', re: /全量备份|数据备份|备份与恢复/i, scope: '更新 / 备份' },
  { verdict: 'using', re: /积分换算|性能分位|用量与请求列表|请求列表|用量明细/i, scope: '用量' },
  { verdict: 'using', re: /账号表 11 列|账号表列宽|账号表/i, scope: '账号' },
  // --- gateway improvements this panel can surface better ----------------
  { verdict: 'adopt', re: /日志/i, scope: '日志' },
  { verdict: 'adopt', re: /用量|请求列表|加载|提速|gzip/i, scope: '用量' },
  { verdict: 'adopt', re: /更新源|更新包|便携|仓库/i, scope: '更新' },
  { verdict: 'adopt', re: /签到|活跃|连登|猫猫|旅行|任务|福利|排程/i, scope: '自动化' },
  { verdict: 'adopt', re: /黑名单/i, scope: '设置' },
  { verdict: 'adopt', re: /默认出口|出口感知|统一模型/i, scope: '网关' },
]

/** Trim one changelog bullet down to a readable line for the 采纳建议 table. */
function noteHeadline(text) {
  return str(text)
    .replace(/\*\*/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110)
}

/**
 * Split one release's body into classified notes.
 *
 * Only `- **…**` bullets are considered: those carry the actual change, while the
 * 「全量测试」 line and the `## vX` headings are noise for a decision table. A note
 * that matches nothing stays `adopt` with scope 网关 rather than being dropped —
 * better to over-report a gateway change than to silently hide one.
 */
function classifyNotes(body) {
  const out = []
  for (const raw of str(body).split(/\r?\n/)) {
    const line = raw.trim()
    if (!/^[-*]\s/.test(line) || !/\*\*/.test(line)) continue
    const text = noteHeadline(line.replace(/^[-*]\s+/, ''))
    if (!text || /^全量测试/.test(text)) continue
    const hit = NOTE_SCOPES.find(entry => entry.re.test(text))
    out.push({
      text,
      verdict: hit ? hit.verdict : 'adopt',
      scope: hit ? hit.scope : '网关',
    })
    if (out.length >= 60) break
  }
  return out
}

/**
 * Classify every release the user would actually install.
 *
 * The question 「点更新时会采纳什么」 is about the whole jump (here v2.1.3 →
 * v2.3.5), not only the newest tag — a CodeArts note from v2.3.2 is just as
 * skipped as one from v2.3.5. So this walks every release Newer than the running
 * gateway and tags each row with its version. Identical bullets (the same change
 * repeated across patch releases) are collapsed to their newest occurrence.
 */
function classifyUpgrade(releases, currentVersion) {
  const rows = []
  const seen = new Set()
  for (const entry of arr(releases)) {
    const release = obj(entry)
    const version = str(release.version)
    if (!version) continue
    if (release.newer !== true && !isVersionNewer(version, currentVersion)) continue
    for (const note of classifyNotes(release.notes)) {
      if (seen.has(note.text)) continue
      seen.add(note.text)
      rows.push({ ...note, version })
    }
  }
  return rows.slice(0, 60)
}

/** Local copy of the compare used by the Host, so the view never drifts from it. */
function isVersionNewer(candidate, current) {
  const a = String(candidate || '').split('.').map(part => Number(part) || 0)
  const b = String(current || '').split('.').map(part => Number(part) || 0)
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = a[i] || 0
    const right = b[i] || 0
    if (left !== right) return left > right
  }
  return false
}

/** One "have → want" pair. */
function VersionPair(props) {
  const p = props || {}
  return h('div', { className: 'wbx-update-pair' },
    h('div', { className: 'wbx-update-version' },
      h('span', { className: 'wbx-update-version-k' }, p.currentLabel || '当前'),
      h('span', {
        className: 'wbx-update-version-v',
        'data-tone': p.currentTone || 'idle',
        title: p.currentTitle || undefined,
      }, str(p.current) || '未知')),
    p.next
      ? h('span', { className: 'wbx-update-arrow', 'aria-hidden': true }, '→')
      : null,
    p.next
      ? h('div', { className: 'wbx-update-version' },
          h('span', { className: 'wbx-update-version-k' }, p.nextLabel || '最新'),
          h('span', {
            className: 'wbx-update-version-v',
            'data-tone': p.nextTone || 'accent',
            title: p.nextTitle || undefined,
          }, str(p.next)))
      : null)
}

/** One-line summary of the gateway's data-backup state (v2.2.7+). */
function dataBackupSummary(payload) {
  const data = obj(payload)
  const phase = str(data.phase) || 'idle'
  return {
    phase,
    id: str(data.id),
    files: num(data.files),
    bytes: num(data.bytes),
    groups: arr(data.groups),
    active: phase !== 'idle' && phase !== '',
  }
}

/** Queue an export of the gateway's own data archive (accounts, settings, usage). */
async function exportDataBackup() {
  return downloadFromGateway('/settings/data-backup/export')
}

function UpdatesModule(props) {
  const p = props || {}
  const pollMs = Math.max(5, num(p.pollSeconds) || 15) * 1000
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [background, setBackground] = React.useState(null)
  const [sourceType, setSourceType] = React.useState('')
  const [sourceValue, setSourceValue] = React.useState('')
  const [confirmInstall, setConfirmInstall] = React.useState(false)
  const [confirmRollback, setConfirmRollback] = React.useState('')

  // Two independent reads: what this plugin discovered, and what the gateway's own
  // update chain reports. They answer different questions and either can be down.
  const status = useLoader(fetchStatus, [], pollMs * 2)
  const update = useLoader(fetchUpdate, [], pollMs * 2)
  const gatewayUpdates = useLoader(async () => (await gwData('/updates')).payload, [], pollMs * 2)
  const backups = useLoader(async () => (await gwData('/updates/backups')).payload, [], pollMs * 6)
  // Data backup arrived in v2.2.7 (`/settings/data-backup`). A build without it
  // answers 404, and the card is then not rendered at all rather than showing a
  // permanent failure for a feature that version never had.
  const dataBackup = useLoader(async () => {
    const result = await gwData('/settings/data-backup')
    return { ok: result.ok, error: result.error, payload: result.payload }
  }, [], pollMs * 10)

  const updateData = obj(update.data && update.data.update)
  const config = obj(status.data && status.data.config)
  const source = obj(updateData.source)
  const gateway = gatewayUpdateState(gatewayUpdates.data)
  const chain = updateChainState(obj(update.data), config)
  const active = INSTALL_ACTIVE_STATES.has(gateway.state)
  /** The gateway dashboard, for the manual steps and the OAuth note. */
  const dashboardUrl = str(config.baseUrl) || 'http://127.0.0.1:8788/'

  // Seed the editable source from the saved preference, and re-seed when a check
  // result changes it. Keyed on the value itself, so typing is never clobbered by
  // the 15-second poll returning an identical answer.
  const seedKey = `${str(source.type)}|${str(source.value)}|${updateData.background === true ? 1 : 0}`
  React.useEffect(() => {
    if (background !== null && sourceType) return
    setSourceType(str(source.type) || 'none')
    setSourceValue(str(source.value))
    setBackground(updateData.background === true)
  }, [seedKey, background, sourceType, source])

  /** While a task runs, poll faster: the gateway reports each step. */
  const installPollMs = active ? 2000 : 0
  const installStatus = useLoader(
    async () => active ? (await gwData('/updates')).payload : gatewayUpdates.data,
    [active],
    installPollMs,
  )

  // A finished install changes the running build; the header and the discovery
  // card must both be told, or the panel would keep showing the old version.
  const finishedState = str(obj(installStatus.data).installation
    ? obj(obj(installStatus.data).installation).state
    : gateway.state)
  React.useEffect(() => {
    if (finishedState === 'succeeded' || finishedState === 'restored' || finishedState === 'rolled_back') {
      void status.reload()
      void update.reload()
    }
  }, [finishedState])

  async function runCheck() {
    setBusy('check')
    setNotice(null)
    try {
      const next = await checkUpdate()
      const latest = str(next.latestVersion)
      const skipped = str(next.skipped)
      if (str(next.lastError)) {
        setNotice({ tone: 'warn', text: `检查失败：${str(next.lastError)}（${str(next.source && next.source.label)}）` })
      } else if (next.configured === false || next.source && next.source.configured === false) {
        // Nothing was asked: with 来源类型 = 不检查 there is no repository to read.
        // Saying "已是最新版本" here would be an answer to a question nobody asked.
        setNotice({ tone: 'warn', text: '当前没有可用的更新源：先选择来源并保存，再检查。' })
      } else if (skipped === 'already running') {
        setNotice({ tone: 'info', text: '上一次检查还在进行，稍后再试。' })
      } else if (next.unknownCurrent === true) {
        setNotice({ tone: 'warn', text: `已读到最新稳定版 ${latest || '—'}，但还没读到网关自身版本；确认网关在线后再检查一次。` })
      } else if (next.updateAvailable === true) {
        setNotice({ tone: 'ok', text: `发现新版本 ${latest}（当前 ${str(next.currentVersion)}）` })
      } else if (skipped) {
        setNotice({ tone: 'info', text: `本次检查未执行（${skipped}）；没有发出任何请求。` })
      } else {
        setNotice({
          tone: 'ok',
          text: latest
            ? `已是最新版本 ${str(next.currentVersion)}（仓库最新 ${latest}）`
            : `已是最新版本 ${str(next.currentVersion)}`,
        })
      }
      await Promise.all([update.reload(), status.reload()])
    } catch (error) {
      setNotice({ tone: 'bad', text: `检查更新失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function savePreferences(patch, label) {
    setBusy('save-prefs')
    setNotice(null)
    try {
      const next = await saveUpdatePreferences(patch)
      setNotice({
        tone: 'ok',
        text: `${label}已保存${obj(next.source).configured ? '' : '（尚无可用更新源）'}`,
      })
      await Promise.all([update.reload(), status.reload()])
    } catch (error) {
      setNotice({ tone: 'bad', text: `保存失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /** Queue the gateway's own install for the release discovery just found. */
  async function installLatest() {
    if (!confirmInstall) {
      setConfirmInstall(true)
      setNotice({
        tone: 'warn',
        text: '安装会先停止网关、替换程序文件再重启；确认请再点一次「确认安装」。数据目录（账号 / 用量）不会被替换。',
      })
      return
    }
    setConfirmInstall(false)
    setBusy('install')
    setNotice(null)
    try {
      // The gateway refuses unless its own check last succeeded, and its check
      // answers `HTTP 404` on builds that still point at the retired repository.
      // So ask it to check first with the repository it was started with, then
      // queue the install it just validated.
      const checked = await gwAction('/updates/check', {})
      if (!checked.ok) throw new Error(checked.message)
      const payload = obj(checked.payload)
      if (payload.update_available !== true) {
        const reason = str(payload.last_error) || str(payload.msg) || '网关检查后认为没有可安装的新版本'
        setNotice({
          tone: 'warn',
          text: `网关未确认可安装：${reason}。若网关报 HTTP 404，说明它仍在检查已停用的旧仓库——在「设置 → 网关进程」重启一次网关，让它带上 WB_UPDATE_REPO 后再试。`,
        })
        return
      }
      const queued = await gwAction('/updates/install', {})
      if (!queued.ok) throw new Error(queued.message)
      setNotice({
        tone: 'ok',
        text: `安装任务已排队（${str(obj(queued.payload).version) || str(payload.latest_version)}）；网关会自行重启，进度见下方。`,
      })
      await gatewayUpdates.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `安装失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /** Download the gateway's full data archive (accounts + settings + usage). */
  async function downloadBackup() {
    setBusy('export-backup')
    setNotice(null)
    try {
      const saved = await exportDataBackup()
      setNotice({ tone: 'ok', text: `已导出 ${str(saved.name)}（${fmtCompact(saved.bytes)} 字节）` })
      await dataBackup.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `导出备份失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /**
   * Queue a restore of one retained backup.
   *
   * Two steps, like the install button: a rollback stops and restarts the gateway,
   * and a mis-click on the wrong row would otherwise downgrade a running service.
   */
  async function rollbackTo(version) {
    const target = str(version)
    if (!target) return
    if (confirmRollback !== target) {
      setConfirmRollback(target)
      setNotice({
        tone: 'warn',
        text: `回退到 ${target} 会停止网关并恢复该备份的程序文件（accounts / usage 不动）；确认请再点一次该行的「确认回退」。`,
      })
      return
    }
    setConfirmRollback('')
    setBusy(`rollback:${target}`)
    setNotice(null)
    try {
      const result = await gwAction('/updates/rollback', { version: target })
      if (!result.ok) throw new Error(result.message)
      setNotice({ tone: 'ok', text: `回退任务已排队：将恢复到 ${target}；进度见下方。` })
      await gatewayUpdates.reload()
    } catch (error) {
      setNotice({ tone: 'bad', text: `回退失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  const releases = arr(updateData.releases)
  const backupRows = arr(backups.data && backups.data.backups)
  const notes = str(updateData.notes)
  /** Every note between the running gateway and the newest release, classified. */
  const adoptableNotes = classifyUpgrade(releases, str(updateData.currentVersion))
  const currentVersion = str(updateData.currentVersion) || '未知'
  const latestVersion = str(updateData.latestVersion)
  const available = updateData.updateAvailable === true
  const gatewayVersion = str(obj(obj(update.data).gateway).version)
  const sourceHint = sourceType === 'github'
    ? 'owner/repo，默认 niyouqianma/workbuddy2api-hub'
    : sourceType === 'manifest'
      ? 'https://…/update.json，返回 { tag | version, url, notes } 或 { latest: { … } }'
      : sourceType === 'file'
        ? '本机清单文件路径，例如 D:\\builds\\update.json'
        : sourceType === 'npm'
          ? '包名，例如 workbuddy2api-hub'
          : '选择一种更新源后保存'

  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-page-head' },
      h('div', { className: 'wbx-page-head-text' },
        h('h2', { className: 'wbx-page-title' }, 'WorkBuddy 网关更新'),
        h('p', { className: 'wbx-page-sub' }, '这里只管理 WorkBuddy 网关运行时（Python 网关）的版本、发布说明、安装与回退。汇流中枢插件本体的更新请在顶部「插件更新」中统一处理。')),
      h('span', { className: 'wbx-page-hint' }, '仅作用于 WorkBuddy 网关')),
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    update.error ? h(Notice, { tone: 'bad' }, `更新状态读取失败：${update.error}`) : null,

    // ================= 版本对照 =================
    h(Card, {
      title: '网关版本',
      sub: source.configured ? str(source.label) : '未配置更新源',
      side: h('div', { className: 'wbx-row' },
        // One status line only: the notice below already explains a failure, so the
        // pill does not repeat it as a second "上次检查失败".
        h(Pill, {
          tone: updateData.lastError ? 'warn' : (available ? 'warn' : (latestVersion ? 'ok' : 'idle')),
        }, available
          ? `有新版本 ${latestVersion}`
          : (latestVersion ? '已是最新' : '尚未检查')),
        h(Btn, { mini: true, busy: busy === 'check' || updateData.checking === true, onClick: runCheck }, '立即检查')),
    },
      update.loading && !update.data
        ? h(Skeleton, { rows: 2 })
        : h('div', { className: 'wbx-stack' },
            h(VersionPair, {
              currentLabel: '网关当前版本',
              current: currentVersion,
              currentTone: updateData.unknownCurrent === true ? 'idle' : 'idle',
              currentTitle: gatewayVersion && gatewayVersion !== currentVersion
                ? `网关心跳报告 ${gatewayVersion}`
                : undefined,
              next: latestVersion || '',
              nextLabel: '仓库最新稳定版',
              nextTone: available ? 'warn' : 'accent',
              nextTitle: str(updateData.publishedAt) ? `发布 ${fmtIso(updateData.publishedAt)}` : undefined,
            }),
            h('p', { className: 'wbx-update-headline' },
              updateData.unknownCurrent === true
                ? '还没读到网关自身的版本号：网关离线时无法回答「是否需要更新」。'
                : available
                  ? `网关落后 ${str(updateData.latestVersion)}：${notes ? '下方是发布说明，安装入口在「安装与回退」。' : '安装入口在「安装与回退」。'}`
                  : latestVersion
                    ? '当前网关已是最新的稳定版。'
                    : '尚未检查过；背景检查默认关闭，点「立即检查」只发生一次请求。'),
            updateData.lastError
              ? h(Notice, { tone: 'warn' }, `上次检查失败：${str(updateData.lastError)}`)
              : null,
            h('div', { className: 'wbx-update-grid' },
              h(KV, { k: '上次检查', v: fmtIso(updateData.lastAttempt) }),
              h(KV, { k: '上次成功', v: fmtIso(updateData.lastSuccess) }),
              h(KV, {
                k: '自动检查',
                v: updateData.background
                  ? `每 ${fmtInt(num(obj(updateData.policy).intervalHours) || 24)} 小时一次`
                  : '关闭',
              }),
              h(KV, {
                k: '下次检查',
                v: updateData.background ? fmtIso(updateData.nextDueAt) : '—',
              }),
              h(KV, { k: '本插件版本', v: str(obj(status.data && status.data.plugin).version) || '—' }),
              h(KV, { k: '网关心跳版本', v: gatewayVersion || '—' })),
            str(updateData.releaseUrl)
              ? h('div', { className: 'wbx-row' },
                  h('a', {
                    className: 'wbx-update-link',
                    href: str(updateData.releaseUrl),
                    target: '_blank',
                    rel: 'noreferrer',
                  }, '打开发布页 ↗'),
                  str(updateData.portableZip)
                    ? h('span', { className: 'wbx-muted' },
                        `便携包 ${str(updateData.portableZip)}`,
                        updateData.hasChecksums === true ? ' · 附 SHA256SUMS' : '')
                    : null)
              : null,
          ),
    ),

    // ================= 发布说明 =================
    notes
      ? h(Card, {
          title: '发布说明',
          sub: `${str(updateData.latestTag) || latestVersion}${str(updateData.publishedAt) ? ` · 发布于 ${fmtIso(updateData.publishedAt)}` : ''}`,
        },
          h('pre', { className: 'wbx-update-notes' }, notes))
      : null,

    // ================= 采纳建议（按本插件是否接管来分类） =================
    //
    // 网关内置的 CodeArts 出口与 DSH 的独立 CodeArts 服务各自更新。
    adoptableNotes.length > 0
      ? h(Card, {
          title: '采纳建议',
          sub: `按本插件的覆盖范围分类 · ${fmtInt(adoptableNotes.length)} 条`,
          side: h('div', { className: 'wbx-row' },
            h(Chip, { tone: 'ok' }, `采纳 ${fmtInt(adoptableNotes.filter(item => item.verdict !== 'skip').length)}`),
            h(Chip, { tone: 'idle' }, `跳过 ${fmtInt(adoptableNotes.filter(item => item.verdict === 'skip').length)}`)),
        },
          h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '结论'), h('th', null, '版本'), h('th', null, '范围'), h('th', null, '改动'))),
              h('tbody', null, adoptableNotes.map((item, index) => h('tr', { key: index },
                h('td', null, h(Chip, {
                  tone: item.verdict === 'skip' ? 'idle' : (item.verdict === 'using' ? 'ok' : 'warn'),
                }, item.verdict === 'skip' ? '跳过' : (item.verdict === 'using' ? '已在用' : '可采纳'))),
                h('td', { className: 'wbx-mono' }, item.version || '—'),
                h('td', null, item.scope),
                h('td', null, item.text)))))),
          // The one-line reason belongs under the table, not repeated in every row.
          h('p', { className: 'wbx-muted' },
            '此处仅评估 WorkBuddy 网关的更新。DSH 的 CodeArts 服务请在「CodeArts → 更新」中查看。'),
        )
      : null,

    // ================= 安装与回退 =================
    h(Card, {
      title: '安装与回退',
      sub: '由网关自己的更新链执行：下载 → 校验 SHA-256 → 备份 → 停网关 → 替换 → 重启 → 健康检查',
      side: h('div', { className: 'wbx-row' },
        h(Chip, { tone: chain.tone }, chain.label),
        h(Btn, { mini: true, busy: gatewayUpdates.loading, onClick: () => gatewayUpdates.reload() }, '刷新')),
    },
      gatewayUpdates.error ? h(Notice, { tone: 'bad' }, gatewayUpdates.error) : null,
      // Always state which repository the *gateway* will install from. Discovery can
      // be pointed at a fork while the gateway still installs from its own start-time
      // value, and a user who only sees "有新版本" would never know the difference.
      h(Notice, { tone: chain.tone === 'ok' ? 'info' : 'warn' }, chain.detail),

      h('div', { className: 'wbx-update-grid' },
        h(KV, { k: '安装源仓库', v: h('span', { className: 'wbx-mono' }, str(config.updateRepo) || '网关内置默认') }),
        h(KV, { k: '网关更新检查', v: gateway.reported ? (gateway.enabled ? '每日自动' : '仅手动') : '网关未报告' }),
        h(KV, { k: '网关侧最新', v: gateway.latestVersion || '—' }),
        h(KV, { k: '可安装', v: gateway.installEnabled ? '已启用' : '未启用' }),
        h(KV, { k: '可回退', v: gateway.rollbackEnabled ? '已启用' : '未启用' }),
        h(KV, { k: '网关上次检查', v: fmtIso(gateway.lastSuccess) !== '—' ? fmtIso(gateway.lastSuccess) : fmtIso(gateway.lastAttempt) }),
        gateway.lastError
          ? h(KV, { k: '网关上次错误', v: h('span', { style: { color: 'var(--wbx-bad)' } }, gateway.lastError) })
          : null),

      h('div', { className: 'wbx-row' },
        h(Btn, {
          variant: 'primary',
          busy: busy === 'install' || active,
          disabled: available !== true || chain.installable !== true || active,
          // An install has named stages and takes a while: the label keeps saying so.
          busyLabel: active ? `正在安装（${installStateLabel(gateway.state)}）…` : '提交安装请求…',
          title: available !== true
            ? '没有可安装的新版本'
            : (chain.installable !== true ? chain.detail : '让网关下载、校验并安装最新稳定版'),
          onClick: installLatest,
        }, confirmInstall ? '确认安装（重启网关）' : '安装最新版本'),
        confirmInstall
          ? h(Btn, { mini: true, variant: 'quiet', onClick: () => { setConfirmInstall(false); setNotice(null) } }, '取消')
          : null,
        h('span', { className: 'wbx-row-end' }),
        h('span', { className: 'wbx-muted' },
          '数据目录（accounts / usage）不在更新包内，安装不会动账号与用量。')),

      // ---- task progress ----
      gateway.state !== 'idle' || gateway.stateMessage
        ? h('div', { className: 'wbx-stack' },
            h('div', { className: 'wbx-row' },
              h(Pill, { tone: installStateTone(gateway.state) }, installStateLabel(gateway.state)),
              gateway.stateVersion ? h(Chip, null, `目标 ${gateway.stateVersion}`) : null,
              gateway.stateUpdatedAt ? h('span', { className: 'wbx-muted' }, fmtIso(gateway.stateUpdatedAt)) : null),
            gateway.stateMessage
              ? h('p', { className: 'wbx-muted' }, gateway.stateMessage)
              : null,
            installationResult(finishedState, gatewayVersion, currentVersion))
        : null,

      // ---- rollback targets ----
      // "No backups" is a claim that needs a successful read behind it: a gateway
      // that is offline (or a read that failed) must not be described as having
      // retained nothing.
      !backups.data
        ? (backups.error
            ? h(Notice, { tone: 'warn' }, `备份列表读取失败：${backups.error}`)
            : (backups.loading ? h(Skeleton, { rows: 2 }) : null))
        : backupRows.length === 0
          ? h('p', { className: 'wbx-muted' },
              '网关没有保留可回退的备份。保留数量由网关设置 keep_backups 决定（安装成功后才会写入一份备份）。')
          : h('div', { className: 'wbx-stack' },
            h('p', { className: 'wbx-muted' }, `网关保留了 ${fmtInt(backupRows.length)} 份可回退的备份：`),
            h('div', { className: 'wbx-table-wrap' },
              h('table', { className: 'wbx-table' },
                h('thead', null, h('tr', null,
                  h('th', null, '版本'), h('th', null, '时间'), h('th', null, '状态'), h('th', null, '操作'))),
                h('tbody', null, backupRows.map((row, index) => {
                  const item = obj(row)
                  const version = str(item.version) || str(item.name)
                  const complete = item.complete !== false
                  const confirmingRollback = confirmRollback === version && Boolean(version)
                  return h('tr', { key: version || index },
                    h('td', { className: 'wbx-mono' }, version || '—'),
                    h('td', null, fmtIso(item.created_at) !== '—' ? fmtIso(item.created_at) : fmtIso(item.at)),
                    h('td', null,
                      complete
                        ? h(Chip, { tone: 'ok' }, '完整')
                        : h(Chip, { tone: 'warn' }, str(item.reason) || '不完整')),
                    h('td', null,
                      h(Btn, {
                        mini: true,
                        variant: confirmingRollback ? 'danger' : 'quiet',
                        busy: busy === `rollback:${version}`,
                        disabled: !complete || !version || active,
                        title: complete
                          ? (confirmingRollback ? '再点一次确认回退' : `恢复到 ${version}`)
                          : '备份不完整，无法回退',
                        onClick: () => rollbackTo(version),
                      }, confirmingRollback ? '确认回退？' : '回退')))
                })))),
          ),
    ),

    // ================= 更新源 =================
    h(Card, {
      title: '更新源与检查策略',
      sub: '只读取公开的发布信息；失败不会影响对话与账号',
    },
      h('div', { className: 'wbx-update-grid' },
        h(SelectField, {
          label: '来源类型',
          value: sourceType,
          options: [
            { value: 'github', label: 'GitHub 仓库' },
            { value: 'manifest', label: 'JSON 清单 URL' },
            { value: 'file', label: '本地清单文件' },
            { value: 'npm', label: 'npm 包' },
            { value: 'none', label: '不检查' },
          ],
          onChange: setSourceType,
        }),
        h(Field, {
          label: '地址',
          value: sourceValue,
          placeholder: sourceHint,
          disabled: sourceType === 'none',
          onChange: setSourceValue,
        })),
      // The hint is the field's placeholder; a second copy under it would just repeat
      // the same sentence on every visit.
      source.invalid ? h(Notice, { tone: 'warn' }, '更新源地址格式不正确：按上面的示例填写后重新保存。') : null,
      source.isDefault ? h('p', { className: 'wbx-muted' },
        '当前使用维护中的官方仓库。网关自带的 wb_updates.py 在老便携包里仍指向已停用的旧仓库（检查必报 HTTP 404）；本插件启动网关时会用 WB_UPDATE_REPO 指向这里。') : null,

      h(SwitchLine, {
        checked: background === true,
        disabled: busy === 'save-prefs' || background === null,
        onChange: value => {
          setBackground(value)
          void savePreferences({ background: value, source: { type: sourceType, value: sourceValue } }, '自动检查')
        },
      }, '开启每日自动检查（默认关闭；开启后启动补查一次，之后每 24 小时一次）'),

      h('div', { className: 'wbx-row' },
        h(Btn, {
          variant: 'primary',
          mini: true,
          busy: busy === 'save-prefs',
          onClick: () => savePreferences({ background: background === true, source: { type: sourceType, value: sourceValue } }, '更新源'),
        }, '保存更新源'),
        // 立即检查 lives on the version card above; repeating it here would be a second
        // button for one action.
        h('span', { className: 'wbx-row-end' }),
        h('span', { className: 'wbx-muted' },
          `策略：${fmtInt(num(obj(updateData.policy).intervalHours) || 24)} 小时节流 · `
          + `启动预算 ${fmtInt(num(obj(updateData.policy).startupBudget) || 6)} 次/小时 · `
          + `超时 ${fmtInt(num(obj(updateData.policy).timeoutSeconds) || 10)} 秒`)),
    ),

    // ================= 历史 =================
    releases.length > 1
      ? h(Card, { title: '版本历史', sub: `仓库最近 ${fmtInt(releases.length)} 个稳定版` },
          h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '版本'), h('th', null, '发布'), h('th', null, '相对当前'), h('th', null, '说明'))),
              h('tbody', null, releases.map(row => {
                const item = obj(row)
                const version = str(item.version)
                const isCurrent = item.isCurrent === true
                const newer = item.newer === true
                return h('tr', { key: version, className: 'wbx-update-row', 'data-current': isCurrent ? 'true' : 'false' },
                  h('td', { className: 'wbx-mono' }, version),
                  // One marker per row: the relative-state chip below already says
                  // 运行中 for this row, so a second "当前" flag would just repeat it.
                  h('td', null, fmtIso(item.publishedAt)),
                  h('td', null,
                    isCurrent
                      ? h(Chip, { tone: 'ok' }, '运行中')
                      : (newer ? h(Chip, { tone: 'warn' }, '较新') : h(Chip, { tone: 'idle' }, '较早'))),
                  h('td', null,
                    str(item.url)
                      ? h('a', { className: 'wbx-update-link', href: str(item.url), target: '_blank', rel: 'noreferrer' }, '发布页 ↗')
                      : h('span', { className: 'wbx-muted' }, '—')))
              })))),
        )
      : null,

    // ================= 数据备份（v2.2.7+） =================
    dataBackup.data && dataBackup.data.ok === true
      ? (() => {
          const info = dataBackupSummary(dataBackup.data.payload)
          return h(Card, {
            title: '数据备份',
            sub: '账号、网关设置、API Key、用量流水与订阅桥数据的全量 ZIP',
            side: h('div', { className: 'wbx-row' },
              h(Chip, { tone: info.active ? 'accent' : 'ok' }, info.active ? '任务进行中' : '就绪'),
              h(Btn, { mini: true, busy: busy === 'export-backup', onClick: downloadBackup }, '下载导出')),
          },
            h('div', { className: 'wbx-update-grid' },
              h(KV, { k: '阶段', v: str(info.phase) || 'idle' }),
              h(KV, { k: '文件数', v: info.files > 0 ? fmtInt(info.files) : '—' }),
              h(KV, { k: '大小', v: info.bytes > 0 ? `${fmtCompact(info.bytes)} B` : '—' }),
              info.groups.length > 0 ? h(KV, { k: '包含', v: info.groups.join(' · ') }) : null,
              info.id ? h(KV, { k: '备份 ID', v: h('span', { className: 'wbx-mono' }, info.id) }) : null),
            h('p', { className: 'wbx-muted' },
              '备份包里的账号凭证与 API Key 应私下保管；恢复需要在网关原看板的「设置 → 系统与维护」里导入，本面板只负责导出。'),
          )
        })()
      : null,

    // ================= 手动更新说明 =================
    h(Card, { title: '手动更新（网关更新链不可用时）' },
      h('ol', { className: 'wbx-steps' },
        h('li', null, '在发布页下载 ', h('code', null, str(updateData.portableZip) || 'workbuddy2api-hub-vX.Y.Z.zip'), ' 与 ', h('code', null, 'SHA256SUMS'), '。'),
        h('li', null, '先在校验文件里核对压缩包的 SHA-256，不匹配就不要解压。'),
        h('li', null, '在「设置 → 网关进程」里点「停止网关」，再解压覆盖网关目录（保留 ', h('code', null, 'accounts/'), ' 与 ', h('code', null, 'usage/'), ' 不变）。'),
        h('li', null, '回到本页点「启动网关」；版本对不上就点「立即检查」重读一次。')),
      h('p', { className: 'wbx-muted' },
        '本插件不下载、不解压、不覆盖任何文件：安装与回退都由网关自己的 updater 完成，这一步只是网关确实不可用时的兜底。')),
  )
}

/** A one-line verdict once the gateway reports a finished task. */
function installationResult(state, gatewayVersion, discoveredVersion) {
  const text = str(state)
  if (text === 'succeeded') {
    if (gatewayVersion && discoveredVersion && gatewayVersion === discoveredVersion) {
      return h('p', { className: 'wbx-muted' }, `网关心跳已报告 ${gatewayVersion}，更新完成。`)
    }
    return h('p', { className: 'wbx-muted' }, '网关报告安装完成；等心跳刷新后本页会显示新版本。')
  }
  if (text === 'restored' || text === 'rolled_back') return h('p', { className: 'wbx-muted' }, '已恢复到保留的备份版本。')
  if (text === 'failed') return h('p', { className: 'wbx-muted' }, '任务失败：网关会保留原文件或自动回退，详见任务消息与日志页。')
  return null
}

    // ===== src/client/07b-keys.js =====
// ---------------------------------------------------------------------------
// API Key 管理 — 模型调用 Key 的增删改
//
// These are the keys a *client* presents to the gateway (`Authorization: Bearer`),
// not the upstream account credentials. Each one carries its own exit binding, so
// the panel has to make the intl/cn choice explicit: a key bound to `cn` cannot
// reach the international pool and vice versa.
//
// The gateway's save contract is an **upsert**, and getting it wrong destroys keys:
//
//   POST /settings/save { api_keys: [...], deleted_api_key_ids: [...] }
//
//   * a row with an empty `id` is new (the gateway mints the id on write);
//   * a row with an existing `id` and a blank `key` keeps the stored secret —
//     the panel only ever receives the masked form, so it cannot echo it back;
//   * `deleted_api_key_ids` names the rows to retire. Supplying it switches the
//     save into upsert mode, where a stored key the submission does not mention is
//     left alone. Without it the gateway treats the list as authoritative and
//     retires anything missing — which is how a stale second tab wipes keys.
//
// So this module always sends every row it knows about plus an explicit delete
// list, and never relies on omission to delete anything.
// ---------------------------------------------------------------------------

/** Exit binding options. Empty means "no restriction". */
const KEY_REALM_OPTIONS = [
  { value: '', label: '通用（不限版本）' },
  { value: 'intl', label: '国际版' },
  { value: 'cn', label: '国内版' },
]

function keyRealmLabel(realm) {
  const value = str(realm)
  if (value === 'intl') return '国际版'
  if (value === 'cn') return '国内版'
  if (value === 'codearts') return 'CodeArts'
  return '通用'
}

function keyRealmTone(realm) {
  const value = str(realm)
  if (value === 'intl') return 'accent'
  if (value === 'cn') return 'ok'
  return 'idle'
}

/** A blank draft for a new key. */
function newKeyDraft() {
  return {
    id: '',
    name: '',
    realm: '',
    key: '',
    models: [],
    accounts: [],
    concurrency_limit: 0,
    daily_token_limit: 0,
    enabled: true,
    /** True while the row is being created (changes the dialog wording). */
    isNew: true,
  }
}

/** Turn one gateway row into an editable draft. */
function keyDraftFrom(item) {
  const row = obj(item)
  return {
    id: str(row.id),
    name: str(row.name),
    realm: str(row.realm),
    // Never pre-fill the secret: the panel only has the masked form, and an empty
    // value is what tells the gateway to keep the stored one.
    key: '',
    models: arr(row.models).map(str),
    accounts: arr(row.accounts).map(str),
    concurrency_limit: num(row.concurrency_limit) || 0,
    daily_token_limit: num(row.daily_token_limit) || 0,
    enabled: row.enabled !== false,
    isNew: false,
    masked: str(row.masked),
  }
}

/**
 * Build the `api_keys` payload from the current rows plus one edited draft.
 *
 * Every existing row is echoed with its stored fields so the gateway has no reason
 * to fall back on a default; only the edited row takes the draft's values.
 */
function keysPayload(rows, draft) {
  const out = []
  for (const item of arr(rows)) {
    const row = obj(item)
    const id = str(row.id)
    if (!id) continue
    const edited = draft && str(draft.id) === id
    out.push({
      id,
      name: edited ? str(draft.name) : str(row.name),
      // Blank keeps the stored secret for an existing id (see the module header).
      key: '',
      realm: edited ? str(draft.realm) : str(row.realm),
      models: edited ? arr(draft.models).map(str) : arr(row.models).map(str),
      accounts: edited ? arr(draft.accounts).map(str) : arr(row.accounts).map(str),
      concurrency_limit: edited ? num(draft.concurrency_limit) || 0 : num(row.concurrency_limit) || 0,
      daily_token_limit: edited ? num(draft.daily_token_limit) || 0 : num(row.daily_token_limit) || 0,
      enabled: edited ? draft.enabled !== false : row.enabled !== false,
    })
  }
  if (draft && draft.isNew) {
    out.push({
      id: '',
      name: str(draft.name),
      key: str(draft.key),
      realm: str(draft.realm),
      models: arr(draft.models).map(str),
      accounts: arr(draft.accounts).map(str),
      concurrency_limit: num(draft.concurrency_limit) || 0,
      daily_token_limit: num(draft.daily_token_limit) || 0,
      enabled: draft.enabled !== false,
    })
  }
  return out
}

/**
 * Whitelist option kinds, in display order.
 *
 * A key's allow-list covers more than chat models: image / video models live on
 * `/v1/media/models` and are addressed by the same list. Offering only `/v1/models`
 * would make it impossible to grant a key media access — and equally easy to grant
 * it by accident — so the picker groups them and labels the expensive ones.
 */
const WHITELIST_KINDS = [
  { kind: 'chat', label: '对话模型', tone: 'idle' },
  { kind: 'image', label: '生图模型', tone: 'warn' },
  { kind: 'video', label: '生视频模型', tone: 'bad' },
  { kind: 'audio', label: '语音模型', tone: 'warn' },
  { kind: 'embed', label: '嵌入模型', tone: 'idle' },
]

/** Classify one `/v1/media/models` entry by its tags. */
function mediaKind(tags) {
  const list = arr(tags).map(str)
  if (list.some(tag => tag.includes('video'))) return 'video'
  if (list.some(tag => tag.includes('image'))) return 'image'
  if (list.some(tag => tag.includes('embed'))) return 'embed'
  // Audio models (text-to-speech, speech-to-text) are not image models. Falling back
  // to 'image' silently filed them under 生图 — wrong label, wrong warning tone, and
  // they are billed differently again.
  if (list.some(tag => /audio|speech|tts|voice|music/i.test(tag))) return 'audio'
  return 'other'
}

/** A scrollable checkbox grid used for the model / account whitelists. */
function WhitelistPicker(props) {
  const p = props || {}
  const options = arr(p.options)
  const selected = new Set(arr(p.value).map(str))
  const [filter, setFilter] = React.useState('')

  const visible = React.useMemo(() => {
    const needle = filter.trim().toLowerCase()
    if (!needle) return options
    return options.filter(item => str(obj(item).value).toLowerCase().includes(needle)
      || str(obj(item).label).toLowerCase().includes(needle))
  }, [options, filter])

  const toggle = value => {
    const next = new Set(selected)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    p.onChange([...next])
  }

  // Fixed group order so the list reads the same every time; empty groups are
  // dropped rather than left as headers with nothing under them.
  const groups = WHITELIST_KINDS
    .map(entry => ({ ...entry, items: visible.filter(item => str(obj(item).kind) === entry.kind) }))
    .filter(entry => entry.items.length > 0)
  const ungrouped = visible.filter(item => !WHITELIST_KINDS.some(entry => entry.kind === str(obj(item).kind)))
  if (ungrouped.length > 0) groups.push({ kind: 'other', label: '其他', tone: 'idle', items: ungrouped })

  return h('section', { className: 'wbx-pick' },
    h('div', { className: 'wbx-pick-head' },
      h('span', { className: 'wbx-pick-title' }, p.label || ''),
      h(Chip, { tone: selected.size > 0 ? 'accent' : 'idle' },
        selected.size > 0 ? `已选 ${fmtInt(selected.size)} 项` : '不限'),
      options.length > 0
        ? h('div', { className: 'wbx-pick-tools' },
            h('input', {
              className: 'wbx-input',
              placeholder: '筛选',
              value: filter,
              onChange: event => setFilter(event.target.value),
            }),
            // 全选当前 = 把“当前筛选结果”并入已有选择，而不是替换掉筛选外的勾选。
            // 替换语义会让用户先勾几个、再筛选全选时把前面的选择悄悄清掉。
            h(Btn, {
              mini: true,
              variant: 'quiet',
              title: '将当前筛选结果加入已选，不清除其它已选项',
              onClick: () => {
                const next = new Set(selected)
                for (const item of visible) next.add(str(obj(item).value))
                p.onChange([...next])
              },
            }, '全选当前'),
            h(Btn, { mini: true, variant: 'quiet', onClick: () => p.onChange([]) }, '清空全部'))
        : null),
    options.length === 0
      ? h('p', { className: 'wbx-muted' }, p.emptyHint || '暂无可选项')
      : visible.length === 0
        ? h('p', { className: 'wbx-muted' }, '没有匹配的选项')
        : h('div', { className: 'wbx-whitelist' }, groups.map(group =>
            h('div', { key: group.kind, className: 'wbx-whitelist-group' },
              h('div', { className: 'wbx-whitelist-head' },
                h(Chip, { tone: group.tone }, group.label),
                h('span', { className: 'wbx-muted' }, `${fmtInt(group.items.length)} 个`)),
              h('div', { className: 'wbx-whitelist-grid' }, group.items.map(item => {
                const option = obj(item)
                const value = str(option.value)
                return h('label', { key: value, className: 'wbx-whitelist-item', title: str(option.hint) || value },
                  h('input', {
                    type: 'checkbox',
                    checked: selected.has(value),
                    onChange: () => toggle(value),
                  }),
                  h('span', { className: 'wbx-mono' }, str(option.label) || value))
              }))))),
  )
}

/**
 * The 模型调用 Key card.
 *
 * `apiKeys` is the live list from `/settings`; every mutation re-reads it through
 * `onChanged` so the table can never drift from what the gateway stored.
 */
function ApiKeysCard(props) {
  const p = props || {}
  const rows = arr(p.apiKeys)
  const [draft, setDraft] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [deleting, setDeleting] = React.useState('')
  const [revealed, setRevealed] = React.useState({})
  // Validation / save errors belong INSIDE the dialog. `onNotice` renders at the
  // top of the settings page, which the modal backdrop covers — a message sent
  // there is invisible exactly when the user needs it.
  const [formError, setFormError] = React.useState('')

  // Only one Escape handler belongs to the dialog: the one on its root below.
  // A window-level handler would fire together with the root handler.
  const dialogOpen = draft !== null && draft !== undefined
  React.useEffect(() => {
    if (!dialogOpen) return undefined
    const onKey = event => { if (event.key === 'Escape') setDraft(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dialogOpen])

  // A stale error must not stick to the next edit: clear it as soon as the draft
  // changes (typing, toggling a whitelist item, switching realm).
  React.useEffect(() => { setFormError('') }, [draft])

  // Model options for the whitelist, per realm. Loaded once on first edit and
  // cached; a realm switch re-reads only that realm.
  const modelsByRealm = React.useRef({})
  const [modelOptions, setModelOptions] = React.useState([])
  const [accountOptions, setAccountOptions] = React.useState([])
  const [optionsLoading, setOptionsLoading] = React.useState(false)
  const [optionsError, setOptionsError] = React.useState('')
  // Only the newest catalogue read may update an open dialog. A slow request
  // for 通用 must not overwrite the model list after the user switches to intl;
  // closing the dialog also invalidates its in-flight reads.
  const optionsGeneration = React.useRef(0)
  const accountOptionsRef = React.useRef([])
  const dialogRef = React.useRef(null)
  const nameInputRef = React.useRef(null)
  const returnFocusRef = React.useRef(null)

  React.useEffect(() => {
    if (!dialogOpen) {
      optionsGeneration.current += 1
      return undefined
    }
    if (nameInputRef.current) nameInputRef.current.focus({ preventScroll: true })
    return () => {
      const target = returnFocusRef.current
      returnFocusRef.current = null
      if (target && target.isConnected) target.focus({ preventScroll: true })
    }
  }, [dialogOpen])

  function handleDialogKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault()
      setDraft(null)
      return
    }
    if (event.key !== 'Tab' || !dialogRef.current) return
    const focusable = Array.from(dialogRef.current.querySelectorAll(
      'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
    )).filter(element => element.getClientRects().length > 0)
    if (focusable.length === 0) {
      event.preventDefault()
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    const active = document.activeElement
    if (event.shiftKey && (active === first || !dialogRef.current.contains(active))) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && (active === last || !dialogRef.current.contains(active))) {
      event.preventDefault()
      first.focus()
    }
  }

  async function loadOptions(realm, refreshAccounts) {
    const generation = ++optionsGeneration.current
    setOptionsLoading(true)
    setOptionsError('')
    // Do not leave the previous realm's choices on screen while this one loads.
    setModelOptions([])
    // A pending request may not finish after the dialog was closed (or its
    // component remounted). Commit from a generation, never from the old realm.
    const failures = []
    try {
      const realms = realm ? [realm] : ['intl', 'cn']
      const collected = []
      for (const name of realms) {
        if (!modelsByRealm.current[name]) {
          // Chat models and media models live on two different routes but share one
          // allow-list, so both are loaded here. `/v1/media/models` is optional: a
          // gateway that does not expose it (or a text-only pool) must not break the
          // dialog, so a failure just leaves the chat models.
          try {
            const chat = await gwData('/v1/models', { query: { realm: name } })
            if (generation !== optionsGeneration.current) return
            const options = arr(chat.payload.data).map(item => {
              const model = obj(item)
              return {
                value: str(model.id),
                label: str(model.id),
                kind: 'chat',
                hint: `${keyRealmLabel(name)} · 对话 · ${str(model.credits) || '倍率未知'}`,
              }
            })
            try {
              const media = await gwData('/v1/media/models', { query: { realm: name } })
              if (generation !== optionsGeneration.current) return
              for (const entry of arr(media.payload.models)) {
                const model = obj(entry)
                const id = str(model.id)
                if (!id) continue
                options.push({
                  value: id,
                  label: id,
                  kind: mediaKind(model.tags),
                  hint: `${keyRealmLabel(name)} · ${arr(model.tags).map(str).join(', ') || '媒体'}`,
                })
              }
            } catch {
              /* media catalogue unavailable: chat models alone are still useful */
            }
            modelsByRealm.current[name] = options
          } catch {
            failures.push(`${keyRealmLabel(name)}模型目录`)
          }
        }
        collected.push(...modelsByRealm.current[name])
      }
      let nextAccounts = accountOptionsRef.current
      if (refreshAccounts || nextAccounts.length === 0) {
        try {
          const accounts = await gwData('/accounts', { query: { realm: 'all' } })
          if (generation !== optionsGeneration.current) return
          nextAccounts = arr(accounts.payload.accounts).map(item => {
            const account = obj(item)
            const name = str(account.nickname) || shortId(account.uid)
            return { value: str(account.uid), label: `${name} · ${keyRealmLabel(account.realm)}`, kind: 'account' }
          })
          accountOptionsRef.current = nextAccounts
        } catch {
          failures.push('账号列表')
        }
      }
      if (generation !== optionsGeneration.current) return
      // Dedupe: the same id can exist on both exits.
      const seen = new Set()
      setModelOptions(collected.filter(item => (seen.has(item.value) ? false : seen.add(item.value))))
      setAccountOptions(nextAccounts)
      if (failures.length > 0) {
        setOptionsError(`${failures.join('、')}未读取成功；已选限制会保留，未勾选仍表示不限。`)
      }
    } catch (error) {
      if (generation === optionsGeneration.current) {
        setOptionsError(`目录读取失败：${errText(error)}；已选限制会保留。`)
      }
    } finally {
      if (generation === optionsGeneration.current) setOptionsLoading(false)
    }
  }

  function openNew(event) {
    returnFocusRef.current = event && event.currentTarget
    const next = newKeyDraft()
    setFormError('')
    setDraft(next)
    void loadOptions(next.realm, true)
  }

  function openEdit(event, item) {
    returnFocusRef.current = event && event.currentTarget
    const next = keyDraftFrom(item)
    setFormError('')
    setDraft(next)
    void loadOptions(next.realm, true)
  }

  async function save() {
    const current = draft
    if (!current) return
    if (current.isNew && !str(current.key).trim()) {
      setFormError('新 Key 必须填写密钥内容')
      return
    }
    for (const field of [
      { label: '日 Token 限额', value: current.daily_token_limit, integer: false },
      { label: '并发上限', value: current.concurrency_limit, integer: true },
    ]) {
      const raw = str(field.value).trim()
      const value = raw === '' ? 0 : Number(raw)
      if (!Number.isFinite(value) || value < 0 || (field.integer && !Number.isInteger(value))) {
        setFormError(`${field.label}必须是${field.integer ? '非负整数' : '不小于 0 的数字'}，留空或填 0 表示不限`)
        return
      }
    }
    setFormError('')
    setBusy('save')
    let saved = false
    try {
      const payload = { api_keys: keysPayload(rows, current) }
      const outcome = await gwAction('/settings/save', payload)
      if (!outcome.ok) throw new Error(outcome.message)
      saved = true
    } catch (error) {
      const text = `保存失败：${errText(error)}`
      setFormError(text)
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'bad', text })
    }
    if (!saved) {
      setBusy('')
      return
    }
    try {
      setDraft(null)
      if (typeof p.onNotice === 'function') {
        p.onNotice({ tone: 'ok', text: current.isNew ? '已新增 API Key，立即生效' : '已保存 API Key' })
      }
      if (typeof p.onChanged === 'function') await p.onChanged()
    } catch (error) {
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'warn', text: `已保存，但列表刷新失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function reload() {
    if (typeof p.onChanged !== 'function') return
    setBusy('reload')
    try {
      await p.onChanged()
    } catch (error) {
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'bad', text: `刷新失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  async function remove(item) {
    const id = str(obj(item).id)
    if (!id) return
    setBusy('delete')
    try {
      // Upsert mode with an explicit delete list: only this id is retired, every
      // other key is echoed back untouched.
      const payload = {
        api_keys: keysPayload(rows, null).filter(row => str(row.id) !== id),
        deleted_api_key_ids: [id],
      }
      const outcome = await gwAction('/settings/save', payload)
      if (!outcome.ok) throw new Error(outcome.message)
      setDeleting('')
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'ok', text: `已删除「${str(obj(item).name) || id}」` })
      if (typeof p.onChanged === 'function') await p.onChanged()
    } catch (error) {
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'bad', text: `删除失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  /** Fetch the plaintext secret for copying. Panel session only, per key. */
  async function reveal(item) {
    const id = str(obj(item).id)
    if (!id) return
    setBusy(`reveal:${id}`)
    try {
      const result = await gwData('/settings/reveal', { query: { id } })
      const key = str(obj(result.payload).key)
      if (!key) throw new Error('网关没有返回明文（可能已删除）')
      setRevealed(prev => ({ ...prev, [id]: key }))
      await copyText(key)
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'ok', text: '明文已显示并复制到剪贴板' })
    } catch (error) {
      if (typeof p.onNotice === 'function') p.onNotice({ tone: 'bad', text: `读取失败：${errText(error)}` })
    } finally {
      setBusy('')
    }
  }

  return h(Card, {
    title: '模型调用 Key',
    sub: '客户端调用网关时用的密钥；每个 Key 绑定一个版本，国际版与国内版的号池互不相通',
    side: h('div', { className: 'wbx-row' },
      h(Chip, { tone: 'idle' }, `${fmtInt(rows.length)} 个`),
      h(Btn, { mini: true, variant: 'primary', onClick: openNew }, '+ 新增 Key'),
      h(Btn, { mini: true, busy: busy === 'reload', onClick: reload }, '刷新')),
  },
    rows.length === 0
      ? h(Empty, null, '还没有模型调用 Key；点「+ 新增 Key」创建一个。')
      : h('div', { className: 'wbx-table-wrap' },
          h('table', { className: 'wbx-table wbx-table--keys' },
            h('thead', null, h('tr', null,
              h('th', null, '名称'),
              h('th', null, '版本'),
              h('th', null, '密钥'),
              h('th', null, '模型限制'),
              h('th', null, '账号限制'),
              h('th', { className: 'wbx-num' }, '日限额'),
              h('th', { className: 'wbx-num' }, '并发'),
              h('th', null, '状态'),
              h('th', null, '操作'))),
            h('tbody', null, rows.map((row, index) => {
              const item = obj(row)
              const id = str(item.id) || `key-${index}`
              const models = arr(item.models)
              const accounts = arr(item.accounts)
              const daily = num(item.daily_token_limit)
              const plain = revealed[str(item.id)]
              return h('tr', { key: id },
                h('td', null, str(item.name) || '未命名'),
                h('td', null, h(Chip, { tone: keyRealmTone(item.realm) }, keyRealmLabel(item.realm))),
                h('td', { className: 'wbx-mono', title: plain || undefined },
                  plain ? h('span', null, plain) : (str(item.masked) || '—')),
                h('td', { title: models.join(', ') }, models.length > 0 ? `${fmtInt(models.length)} 个` : '不限'),
                h('td', { title: accounts.join(', ') }, accounts.length > 0 ? `${fmtInt(accounts.length)} 个` : '不限'),
                h('td', { className: 'wbx-num' }, daily > 0 ? `${fmtInt(daily)} M` : '—'),
                h('td', { className: 'wbx-num' }, num(item.concurrency_limit) > 0 ? fmtInt(item.concurrency_limit) : '—'),
                h('td', null, h(Chip, { tone: item.enabled === false ? 'idle' : 'ok' }, item.enabled === false ? '已停用' : '启用')),
                h('td', null, h('div', { className: 'wbx-row' },
                  h(Btn, { mini: true, variant: 'quiet', onClick: event => openEdit(event, item) }, '编辑'),
                  h(Btn, {
                    mini: true,
                    variant: 'quiet',
                    busy: busy === `reveal:${str(item.id)}`,
                    title: '读取明文并复制到剪贴板',
                    onClick: () => reveal(item),
                  }, plain ? '复制' : '显示'),
                  deleting === str(item.id)
                    ? h(Btn, { mini: true, variant: 'danger', busy: busy === 'delete', onClick: () => remove(item) }, '确认删除？')
                    : h(Btn, { mini: true, variant: 'quiet', onClick: () => setDeleting(str(item.id)) }, '删除'))))
            })))),
    h('p', { className: 'wbx-muted' },
      '「通用」不限制版本；绑定版本后，用这个 Key 的请求只会派给该版本的账号。'
      + '删除会把密钥从网关抹掉（用量历史仍按 Key ID 保留）。'),

    draft
      ? h('div', { className: 'wbx-modal-backdrop', onClick: () => setDraft(null) },
          h('div', {
            className: 'wbx-modal wbx-modal--keys',
            ref: dialogRef,
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': draft.isNew ? '新增模型调用 Key' : '编辑模型调用 Key',
            onKeyDown: handleDialogKey,
            onClick: event => event.stopPropagation(),
          },
            h('div', { className: 'wbx-keys-head' },
              h('div', { className: 'wbx-keys-head-text' },
                h('h3', { className: 'wbx-modal-title' },
                  draft.isNew ? '新增模型调用 Key' : `编辑 Key · ${str(draft.name) || str(draft.masked)}`),
                h('p', { className: 'wbx-keys-sub' },
                  draft.isNew
                    ? '填好密钥和版本后保存，这个 Key 会立即出现在列表里并可用于调用网关。'
                    : '「密钥内容」留空会保留已保存的密钥，其它字段按这里填的覆盖。')),
              h('button', {
                type: 'button',
                className: 'wbx-keys-x',
                'aria-label': '关闭',
                onClick: () => setDraft(null),
              }, '×')),
            h('div', { className: 'wbx-keys-body' },
              h('div', { className: 'wbx-keys-row' },
                h(Field, {
                  label: '名称',
                  inputRef: nameInputRef,
                  value: draft.name,
                  placeholder: '例如 DSH-国际版',
                  onChange: value => setDraft({ ...draft, name: value }),
                }),
                h(SelectField, {
                  label: '版本',
                  hint: '决定这个 Key 的请求能派给哪个号池',
                  value: draft.realm,
                  options: KEY_REALM_OPTIONS,
                  onChange: value => {
                    setDraft({ ...draft, realm: value })
                    void loadOptions(value)
                  },
                })),
              h(Field, {
                label: draft.isNew ? '密钥内容' : '密钥内容（留空保持不变）',
                hint: draft.isNew ? '客户端调用网关时带上的 Bearer 密钥' : undefined,
                type: 'password',
                value: draft.key,
                placeholder: draft.isNew ? '粘贴要签发的 Key，例如 sk-...' : `当前 ${str(draft.masked) || '已保存'}，留空则不修改`,
                onChange: value => setDraft({ ...draft, key: value }),
              }),
              h('div', { className: 'wbx-keys-row wbx-keys-row--3' },
                h(Field, {
                  label: '日 Token 限额（M）',
                  hint: '0 = 不限',
                  value: draft.daily_token_limit,
                  onChange: value => setDraft({ ...draft, daily_token_limit: value }),
                }),
                h(Field, {
                  label: '并发上限',
                  hint: '0 = 不限',
                  value: draft.concurrency_limit,
                  onChange: value => setDraft({ ...draft, concurrency_limit: value }),
                }),
                h('div', { className: 'wbx-keys-toggle' },
                  h('span', { className: 'wbx-field-label' }, '状态'),
                  h('div', { className: 'wbx-keys-toggle-body' },
                    h(SwitchLine, {
                      checked: draft.enabled !== false,
                      onChange: value => setDraft({ ...draft, enabled: value }),
                    }, '启用这个 Key')))),
              h('div', { className: 'wbx-keys-section' },
                h('span', { className: 'wbx-keys-section-title' }, '白名单'),
                h('span', { className: 'wbx-muted' }, '留空表示不限；勾选后只放行选中的模型与账号')),
              optionsLoading
                ? h('p', { className: 'wbx-muted' }, '正在读取该版本的模型目录…')
                : null,
              optionsError ? h(Notice, { tone: 'warn' }, optionsError) : null,
              h(WhitelistPicker, {
                label: '模型白名单',
                value: draft.models,
                options: modelOptions,
                emptyHint: optionsLoading ? '正在读取模型目录…' : '当前没有可显示的模型；已选限制仍会保留',
                onChange: value => setDraft({ ...draft, models: value }),
              }),
              h(WhitelistPicker, {
                label: '账号白名单',
                value: draft.accounts,
                options: accountOptions,
                emptyHint: optionsLoading ? '正在读取账号列表…' : '当前没有可显示的账号；已选限制仍会保留',
                onChange: value => setDraft({ ...draft, accounts: value }),
              })),
            h('div', { className: 'wbx-keys-foot' },
              formError ? h(Notice, { tone: 'bad' }, formError) : null,
              h('div', { className: 'wbx-keys-foot-row' },
                h('span', { className: 'wbx-muted wbx-keys-foot-hint' },
                  draft.isNew ? '保存后立即生效，无需重启网关。' : '不改密钥内容就只更新其它字段。'),
                h(Btn, { onClick: () => setDraft(null) }, '取消'),
                h(Btn, { variant: 'primary', busy: busy === 'save', onClick: save }, '保存')))),
          )
      : null,
  )
}

    // ===== src/client/07c-dispatch.js =====
// ---------------------------------------------------------------------------
// 账号派发诊断 — 为什么某个账号一直没接到请求
//
// An idle account is almost never "broken"; it is excluded, and the reason is
// spread across four different places:
//
//   * the **key whitelist** — an account missing from every key's `accounts` list
//     can never be picked for that key, no matter how healthy it is. This is the
//     one that actually bit us: 国际版 had two accounts and a key that named only
//     one, so the second had 0 requests in its entire history while looking
//     perfectly fine in the table.
//   * a **model cap** — the upstream said this (account, model) is out of quota
//     until a wall-clock reset (`modelCaps`), typically the next day.
//   * a **model cooldown** — a 429 that is not a quota verdict, parked for minutes.
//   * static switches — `enabled`, `tasksEnabled`, `breakerFor`, and the key's own
//     `realm` binding.
//
// Each of these is computed from data the panel already has, so the diagnosis can
// be exact instead of a guess: the point is to name the one blocking gate, not to
// say "no traffic".
// ---------------------------------------------------------------------------

/** Human duration for a remaining-milliseconds value, e.g. "23 小时". */
function fmtRemain(ms) {
  const total = Math.max(0, Math.round(num(ms) / 1000))
  if (total <= 0) return '已过期'
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (hours >= 24) return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分`
  if (minutes > 0) return `${minutes} 分`
  return `${total} 秒`
}

/** Epoch seconds → 'MM-DD HH:mm', or '' when not a usable timestamp. */
function fmtEpoch(value) {
  const seconds = num(value)
  if (!seconds) return ''
  const date = new Date(seconds * 1000)
  if (Number.isNaN(date.getTime())) return ''
  const pad = n => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Which keys can reach this account.
 *
 * A key with an empty `accounts` list means "no restriction", so it reaches every
 * account of its realm. A key with a list reaches only those uids.
 */
function keysReaching(account, apiKeys) {
  const a = obj(account)
  const uid = str(a.uid)
  const realm = str(a.realm)
  return arr(apiKeys).filter(item => {
    const key = obj(item)
    if (key.enabled === false) return false
    const keyRealm = str(key.realm)
    // An empty key realm is 通用 and covers every pool.
    if (keyRealm && keyRealm !== realm) return false
    const allowed = arr(key.accounts).map(str)
    return allowed.length === 0 || allowed.includes(uid)
  })
}

/**
 * The single reason this account is not getting requests, or null when nothing
 * blocks it.
 *
 * Ordered by how hard the gate is: a static switch outranks a quota cap (there is
 * no point waiting out a cap on an account that is disabled), and the whitelist
 * outranks everything transient (waiting will not help if no key names it).
 */
function dispatchBlocker(account, context) {
  const a = obj(account)
  const ctx = obj(context)
  const now = num(ctx.now) || Date.now()

  if (a.enabled !== true) return { gate: 'disabled', text: '账号已停用' }
  if (a.accountBanned === true) return { gate: 'banned', text: '上游已封禁该账号' }
  if (a.tokenExpired === true || str(a.expiresIn) === 'expired') {
    return { gate: 'credential', text: '登录凭证已失效，需要重新登录' }
  }
  if (num(a.breakerFor) > 0) {
    return { gate: 'breaker', text: `熔断中，${fmtRemain(num(a.breakerFor) * 1000)}后恢复` }
  }

  // No key can reach it: this is the one that hides best, because the account
  // looks completely healthy everywhere else on the page.
  const keys = keysReaching(a, ctx.apiKeys)
  if (arr(ctx.apiKeys).length > 0 && keys.length === 0) {
    return {
      gate: 'whitelist',
      text: '没有任何 API Key 的账号白名单包含它，永远不会被派发',
      detail: '把该账号加进对应版本 Key 的白名单，或把该 Key 的白名单留空（不限）。',
    }
  }

  // Per-model quota / cooldown. The gateway sends `modelCooldowns` as a list of
  // `{ model, expiresAt, startedAt, cappedAt }`:
  //
  //   * `cappedAt` present → the upstream answered code 6004, i.e. this (account,
  //     model) is out of quota until `expiresAt` (usually the next day). That is a
  //     quota verdict, not a transient throttle;
  //   * no `cappedAt` → an ordinary 429 parked for minutes.
  //
  // Both live in the same list, so the presence of `cappedAt` is what separates
  // "wait a few minutes" from "wait until tomorrow".
  const cooldowns = (Array.isArray(a.modelCooldowns) ? a.modelCooldowns : []).map(entry => obj(entry))
  for (const entry of cooldowns) {
    const until = num(entry.expiresAt)
    if (until <= now) continue
    const model = str(entry.model) || '该模型'
    const isCap = num(entry.cappedAt) > 0
    return {
      gate: isCap ? 'quota' : 'cooldown',
      text: isCap
        ? `${model} 配额用尽，${fmtRemain((until - now) * 1000)}后重置（${fmtEpoch(until)}）`
        : `${model} 冷却中，${fmtRemain((until - now) * 1000)}后恢复`,
      detail: isCap
        ? '上游返回 6004（额度用尽），不是故障；到点自动恢复。同版本的其他账号可以顶上。'
        : undefined,
      model,
      until,
      capped: isCap,
    }
  }

  // A legacy shape some builds used: `modelCaps` as an object of {reset}. Kept so a
  // gateway that returns it is still diagnosed correctly.
  const caps = obj(a.modelCaps)
  for (const model of Object.keys(caps)) {
    const reset = num(obj(caps[model]).reset)
    if (reset > now) {
      return {
        gate: 'quota',
        text: `${model} 配额用尽，${fmtRemain((reset - now) * 1000)}后重置（${fmtEpoch(reset)}）`,
        detail: '这是上游的额度判定，不是故障；到点会自动恢复。同版本的其他账号可以顶上。',
        model,
        until: reset,
        capped: true,
      }
    }
  }

  if (a.dailyLimitBlocked === true) {
    return { gate: 'dailyLimit', text: '触发本地日 token 限额，0 点恢复' }
  }
  if (a.creditLimitReached === true) {
    return { gate: 'creditLimit', text: '触发本地日积分限额，仅免费模型可用' }
  }
  if (a.reserveBlocked === true) {
    return { gate: 'reserve', text: '余额触及保留积分下限，停止接单' }
  }
  if (a.inCooldown === true) {
    return { gate: 'cooldown', text: `冷却中，${fmtRemain(num(a.cooldownFor) * 1000)}后恢复` }
  }
  return null
}

/**
 * Diagnose one realm: which accounts are reachable, which are blocked and why.
 *
 * `catalogue` maps model id → whether it is free, so the hint can tell the user
 * whether another account could serve the same request.
 */
function realmDispatchReport(accounts, apiKeys, context) {
  const ctx = { ...(context || {}), apiKeys }
  const rows = arr(accounts).map(item => {
    const a = obj(item)
    const blocker = dispatchBlocker(a, ctx)
    return {
      uid: str(a.uid),
      nickname: str(a.nickname) || shortId(a.uid),
      realm: str(a.realm),
      keys: keysReaching(a, apiKeys).map(k => str(obj(k).name) || str(obj(k).id)),
      blocker,
      ready: blocker === null,
    }
  })
  return {
    rows,
    ready: rows.filter(row => row.ready),
    blocked: rows.filter(row => !row.ready),
    /** True when at least one account can serve — the realm is not wedged. */
    serviceable: rows.some(row => row.ready),
  }
}

// ---------------------------------------------------------------------------
// 派发健康 card — 放在账号页，直接回答「哪个账号没在接单、为什么」
// ---------------------------------------------------------------------------
function DispatchCard(props) {
  const p = props || {}
  const accounts = arr(p.accounts)
  const apiKeys = arr(p.apiKeys)
  const realm = str(p.realm)

  const scoped = React.useMemo(
    () => accounts.filter(item => !realm || str(obj(item).realm) === realm),
    [accounts, realm],
  )

  // `modelCaps` / `modelCooldowns` come from the gateway's own account payload when
  // present; a build that does not expose them simply yields no quota verdict.
  const report = React.useMemo(
    () => realmDispatchReport(scoped, apiKeys, { now: Date.now() }),
    [scoped, apiKeys],
  )

  if (scoped.length === 0) return null

  const blocked = report.blocked

  // Built as named pieces rather than one nested expression: this much nesting is
  // where bracket-counting mistakes come from, and they surface as a syntax error
  // in the bundled client rather than at the line that caused them.
  const statusCell = row => {
    if (!row.blocker) return h(Chip, { tone: 'ok' }, '可接单')
    return h('div', { className: 'wbx-stack' },
      h(Chip, { tone: 'warn' }, row.blocker.text),
      row.blocker.detail ? h('span', { className: 'wbx-muted' }, row.blocker.detail) : null)
  }

  const bodyRows = report.rows.map(row => h('tr', { key: row.uid },
    h('td', null, row.nickname),
    h('td', null, h(Chip, { tone: keyRealmTone(row.realm) }, keyRealmLabel(row.realm))),
    h('td', null, row.keys.length > 0
      ? row.keys.join('、')
      : h('span', { className: 'wbx-muted' }, '无（任何 Key 都派不到它）')),
    h('td', null, statusCell(row))))

  const table = h('div', { className: 'wbx-table-wrap' },
    h('table', { className: 'wbx-table' },
      h('thead', null, h('tr', null,
        h('th', null, '账号'),
        h('th', null, '版本'),
        h('th', null, '可达 Key'),
        h('th', null, '状态'))),
      h('tbody', null, bodyRows)))

  const whitelistWarning = blocked.some(row => row.blocker && row.blocker.gate === 'whitelist')
    ? h(Notice, { tone: 'warn' },
        '有账号因为不在任何 Key 的白名单里而永远接不到请求。这类账号在别处看起来完全正常，'
        + '不会报错也不会冷却——只是从来没有被选中过。')
    : null

  return h(Card, {
    title: '派发健康',
    sub: `${fmtInt(report.ready.length)} 个在接单${blocked.length > 0 ? ` · ${fmtInt(blocked.length)} 个被挡` : ''}`,
    side: h(Chip, { tone: report.serviceable ? 'ok' : 'bad' },
      report.serviceable ? '有可用账号' : '无可用账号'),
  }, table, whitelistWarning)
}

    // ===== src/client/07d-errors.js =====
// ---------------------------------------------------------------------------
// 网关错误归类 — 把 429 拆成「等一等」和「坏了」
//
// A 429 from the gateway is three different things, and treating them alike is
// what makes a busy pool look like a broken service:
//
//   * `pool_busy`            — every account is already serving its concurrency
//                              limit. Nothing is wrong; retry in seconds. The
//                              gateway added this distinct `error.code` in v2.4.1
//                              precisely so clients would stop backing off like a
//                              503.
//   * `rate_limit_error`     — a real upstream window (6004 / model throttle).
//                              Retrying immediately cannot help; wait for `reset_at`.
//   * anything else          — a genuine failure.
//
// The panel shows gateway errors in several places (test results, action notices,
// log rows), so the classification is centralised here rather than repeated.
// ---------------------------------------------------------------------------

/**
 * Classify one gateway error body.
 *
 * Returns `{ kind, label, retryable, waitSeconds, text }`:
 *   kind      'pool_busy' | 'rate_limit' | 'auth' | 'not_found' | 'error'
 *   retryable whether an immediate retry (after `waitSeconds`) is reasonable
 */
function classifyGatewayError(error) {
  const e = obj(error)
  const body = obj(e.body) || {}
  const inner = obj(body.error) || obj(e.error) || {}
  const code = str(inner.code) || str(body.code) || str(e.code)
  const message = str(inner.message) || str(body.message) || str(e.message) || ''
  const status = num(e.status) || num(body.status)
  const retryAfter = num(inner.retry_after) || num(body.retry_after) || num(e.retryAfter)
  // The gateway's 429 carries the reset instant, which is the only usable answer
  // for a rate-limited model — "+60s" may still be inside the same window.
  const resetAt = num(inner.reset_at) || num(body.reset_at)
  const now = Math.floor(Date.now() / 1000)

  if (code === 'pool_busy' || /pool_busy/i.test(message)) {
    const wait = retryAfter || 5
    return {
      kind: 'pool_busy',
      label: '并发已满',
      retryable: true,
      waitSeconds: wait,
      text: `所有账号都在满负荷接单（并发上限），${wait} 秒后重试即可；这不是故障，服务本身正常。`,
    }
  }

  if (status === 429 || code === 'rate_limit_error' || /rate_limit/i.test(code)) {
    const wait = resetAt > now ? resetAt - now : (retryAfter || 60)
    return {
      kind: 'rate_limit',
      label: '上游限流',
      retryable: false,
      waitSeconds: wait,
      resetAt: resetAt > 0 ? resetAt : 0,
      text: resetAt > now
        ? `上游额度窗口用满，需等到 ${fmtEpoch(resetAt)} 才恢复（约 ${fmtRemain((resetAt - now) * 1000)}）。立刻重试无效。`
        : `上游限流，建议等待约 ${fmtRemain(wait * 1000)} 后重试。`,
    }
  }

  if (status === 401 || status === 403) {
    return {
      kind: 'auth',
      label: '鉴权失败',
      retryable: false,
      waitSeconds: 0,
      text: '面板会话已失效或权限不足；重新登录面板即可。',
    }
  }
  if (status === 404) {
    return { kind: 'not_found', label: '不存在', retryable: false, waitSeconds: 0, text: message || '目标不存在。' }
  }
  return { kind: 'error', label: '失败', retryable: false, waitSeconds: 0, text: message || '网关返回了未分类的错误。' }
}

/**
 * Split a list of gateway error rows into "wait" vs "broken".
 *
 * Used by the log view: a wall of red rows where most are `pool_busy` reads as an
 * outage, when in fact the pool was healthy and merely busy.
 */
function summarizeGatewayErrors(rows) {
  const out = { poolBusy: 0, rateLimit: 0, auth: 0, other: 0, rows: [] }
  for (const row of arr(rows)) {
    const item = obj(row)
    // Log rows use `msg`; error payloads use `message`. Read both, or the summary
    // silently counts every real log row as "other" — which is exactly what happened
    // the first time this ran against the live feed.
    const text = [item.message, item.msg, item.detail, item.error, item.text]
      .map(str).filter(Boolean).join(' ')
    // Log rows carry prose rather than a structured body, so match on the markers
    // the gateway writes.
    let kind = 'other'
    if (/pool_busy|并发已满|pool is busy|already serving/i.test(text)) kind = 'poolBusy'
    else if (/6004|rate.?limit|429|usage exceeds frequency|额度窗口/i.test(text)) kind = 'rateLimit'
    else if (/401|403|unauthor|forbidden|鉴权/i.test(text)) kind = 'auth'
    if (kind === 'poolBusy') out.poolBusy += 1
    else if (kind === 'rateLimit') out.rateLimit += 1
    else if (kind === 'auth') out.auth += 1
    else out.other += 1
    out.rows.push({ kind, row: item })
  }
  return out
}

    // ===== src/client/07e-codearts.js =====
// ---------------------------------------------------------------------------
// CodeArts account-pool console.
//
// The built-in CodeArts service owns the adapter and account lifecycle.
// Reading the status snapshot is the only automatic request. Login,
// renewal, claims, model discovery, tests and preference changes are explicit
// user actions.
// ---------------------------------------------------------------------------

const CODEARTS_API = '/api/workbuddy-hub/codearts'
const CODEARTS_UPDATE_TYPES = [
  { value: 'none', label: '不检查' },
  { value: 'github', label: 'GitHub 仓库' },
  { value: 'manifest', label: 'JSON 清单 URL' },
  { value: 'npm', label: 'npm 包' },
  { value: 'file', label: '本地 JSON 清单' },
]

function codeartsName(account) {
  const row = obj(account)
  return str(row.label) || str(row.userName) || str(row.key).slice(0, 10) || '账号'
}

function codeartsFormatDate(value) {
  const raw = str(value)
  if (!raw) return '—'
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const numeric = /^\d{10,13}$/.test(raw) ? Number(raw) * (raw.length === 10 ? 1000 : 1) : NaN
  const date = new Date(Number.isFinite(numeric) ? numeric : raw)
  if (Number.isNaN(date.getTime())) return raw
  try {
    return date.toLocaleString('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    })
  } catch {
    return raw
  }
}

function codeartsDuration(milliseconds) {
  if (milliseconds === null || milliseconds === undefined) return '未提供'
  const value = Number(milliseconds)
  if (!Number.isFinite(value)) return '未提供'
  if (value <= 0) return '已到期'
  const minutes = Math.ceil(value / 60000)
  if (minutes < 60) return minutes + ' 分钟'
  const hours = Math.ceil(minutes / 60)
  if (hours < 48) return hours + ' 小时'
  return Math.ceil(hours / 24) + ' 天'
}

function codeartsLifecycleTone(value) {
  const tone = str(value)
  if (tone === 'ok' || tone === 'success') return 'ok'
  if (tone === 'warn') return 'warn'
  if (tone === 'danger' || tone === 'bad') return 'bad'
  if (tone === 'info') return 'accent'
  return 'idle'
}

function codeartsDeadline(label, value, hint) {
  return h('div', { className: 'wbx-kv', key: label },
    h('span', { className: 'wbx-kv-k' }, label),
    h('span', { className: 'wbx-kv-v', title: hint || undefined }, value || '—'))
}

async function codeartsRequest(path, { method = 'GET', body } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), method === 'GET' ? 45000 : 180000)
  try {
    const response = await fetch(CODEARTS_API + path, {
      method, credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal: controller.signal,
      headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    // The legacy PATCH reply can contain a full account. We only need the
    // status code and will reload the public snapshot after a successful edit.
    if (method === 'PATCH' && response.ok) {
      await response.body?.cancel()
      return { ok: true }
    }
    const data = await response.json()
    // A batch can include both successful and failed accounts. Show each outcome.
    const batch = path === '/accounts/action' && Array.isArray(data?.results)
    if (!response.ok || !isObj(data) || (data.ok === false && !batch)) {
      if (path === '/token') throw new Error('导入失败，请核对临时凭证和到期时间。')
      const reason = typeof data?.error === 'string' ? data.error : data?.message
      throw new Error(reason || '请求失败（HTTP ' + response.status + '）')
    }
    return data
  } catch (error) {
    if (controller.signal.aborted) throw new Error('CodeArts 响应超时，请刷新后检查结果。')
    if (error instanceof SyntaxError || error instanceof TypeError) throw new Error('汇流中枢的 CodeArts 服务暂时不可达。')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function codeartsBalances(accounts) {
  return arr(accounts).map(row => row?.credits?.credits?.total?.remain)
    .filter(value => value != null && value !== '' && Number.isFinite(Number(value))).map(Number)
}

// Both composer slots share one poll while a conversation uses CodeArts.
function registerCodeArtsComposer(ctx) {
  const readers = new Set()
  let timer = null
  let reading = false
  const style = {
    color: 'var(--dsw-alias-label-tertiary, currentColor)', fontSize: '12px',
    fontVariantNumeric: 'tabular-nums', padding: '1px 8px', whiteSpace: 'nowrap',
    overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0,
  }

  async function refresh() {
    if (reading || document.visibilityState === 'hidden') return
    reading = true
    let view = null
    try {
      const data = await codeartsRequest('/status')
      if (data.provider?.id === 'codeart' && data.features?.dock !== false) {
        const balances = codeartsBalances(data.accounts)
        view = {
          count: balances.length,
          total: balances.reduce((sum, amount) => sum + amount, 0),
          models: arr(data.models),
        }
      }
    } catch { /* The host may still be handing over the provider. */ }
    finally { reading = false }
    for (const reader of readers) reader(view)
  }

  function useReading(active) {
    const [view, setView] = useState(null)
    useEffect(() => {
      if (!active) {
        setView(null)
        return
      }
      readers.add(setView)
      if (timer === null) {
        timer = setInterval(refresh, 30000)
        document.addEventListener('visibilitychange', refresh)
      }
      void refresh()
      return () => {
        readers.delete(setView)
        if (readers.size === 0) {
          clearInterval(timer)
          timer = null
          document.removeEventListener('visibilitychange', refresh)
        }
      }
    }, [active])
    return active ? view : null
  }

  function composerEntry(credits) {
    return function CodeArtsReading({ useProjection }) {
      let selection
      try {
        const models = useProjection?.('modelSelection')
        selection = models?.next ?? models?.lastUsed
      } catch { /* Projection is optional on older hosts. */ }
      const view = useReading(selection?.provider === 'codeart')
      if (!view) return null
      if (credits) {
        if (!view.count) return null
        return h('span', { style, title: 'CodeArts · 已读取 ' + view.count + ' 个账号的积分' }, '积分 ' + fmtCredits(view.total))
      }
      const id = str(selection.model)
      if (!id) return null
      const row = view.models.find(item => str(item?.id).toLowerCase() === id.toLowerCase())
      const label = [str(row?.name) || id, str(row?.credits)].filter(Boolean).join(' · ')
      return h('span', { style, title: 'CodeArts · ' + label }, label)
    }
  }

  for (const [name, id, credits] of [
    ['conversation.input.left', 'workbuddy-codearts-credits', true],
    ['conversation.composer.dock', 'workbuddy-codearts-model', false],
  ]) {
    ctx.slots.inject(name, () => ctx.slots.register({ name, id, order: 20 }, composerEntry(credits)))
  }
}

function CodeArtsModule(props) {
  const p = props || {}
  const tab = str(p.tab) || 'overview'
  const onOpenTab = typeof p.onOpenTab === 'function' ? p.onOpenTab : () => {}
  const [snapshot, setSnapshot] = React.useState(null)
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState('')
  const [notice, setNotice] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [login, setLogin] = React.useState({ phase: 'idle', message: '', url: '', switchUrl: '', mode: 'current', targetKey: '', mismatch: false })
  const [doctor, setDoctor] = React.useState(null)
  const [diagnosticError, setDiagnosticError] = React.useState('')
  const mounted = React.useRef(true)
  const loadGeneration = useRef(0)
  const reading = useRef(false)
  const loginClock = React.useRef({ generation: 0, timer: null, deadline: null })

  const load = React.useCallback(async function (forceCredits) {
    if (!mounted.current) return
    const generation = ++loadGeneration.current
    const current = () => mounted.current && generation === loadGeneration.current
    reading.current = true
    setLoading(true)
    try {
      const data = await codeartsRequest('/status' + (forceCredits ? '?credits=force' : ''))
      if (!current()) return data
      setSnapshot(data)
      setLoadError('')
      return data
    } catch (error) {
      if (current()) setLoadError(errText(error))
      return null
    } finally {
      if (current()) {
        reading.current = false
        setLoading(false)
      }
    }
  }, [])

  React.useEffect(() => {
    mounted.current = true
    void load(false)
    const poll = () => {
      if (reading.current) return
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void load(false)
    }
    const timer = setInterval(poll, 20000)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', poll)
    return () => {
      mounted.current = false
      clearInterval(timer)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', poll)
      if (loginClock.current.timer) clearTimeout(loginClock.current.timer)
      if (loginClock.current.deadline) clearTimeout(loginClock.current.deadline)
      loginClock.current.generation += 1
    }
  }, [load])

  function tell(tone, text) {
    setNotice(text ? { tone: tone || 'info', text } : null)
  }

  function stopLoginTimers() {
    if (loginClock.current.timer) clearTimeout(loginClock.current.timer)
    if (loginClock.current.deadline) clearTimeout(loginClock.current.deadline)
    loginClock.current.timer = null
    loginClock.current.deadline = null
  }

  function cancelLogin() {
    loginClock.current.generation += 1
    stopLoginTimers()
    setLogin({ phase: 'idle', message: '', url: '', switchUrl: '', mode: 'current', targetKey: '', mismatch: false })
    tell('info', '已停止本页的登录状态轮询。尚未完成的授权可在浏览器中关闭。')
  }

  function refreshLogin() {
    const state = str(login.state)
    if (!state) return
    if (loginClock.current.timer) clearTimeout(loginClock.current.timer)
    void pollLogin(state, loginClock.current.generation)
  }

  async function pollLogin(state, generation) {
    if (generation !== loginClock.current.generation || !mounted.current) return
    if (loginClock.current.polling === generation) return
    loginClock.current.polling = generation
    try {
      const data = await codeartsRequest('/login/status?state=' + encodeURIComponent(state))
      if (generation !== loginClock.current.generation || !mounted.current) return
      const phase = str(data.status) || 'pending'
      if (phase === 'pending') {
        const mismatch = data.mismatch === true
        const switchUrl = safeHubLink(data.switchUrl)
        setLogin(previous => Object.assign({}, previous, {
          phase: 'pending',
          message: str(data.message) || (mismatch ? '当前浏览器登录的账号与目标账号不匹配。' : '等待浏览器完成授权。'),
          mismatch,
          switchUrl,
          url: switchUrl || previous.url,
        }))
        loginClock.current.timer = setTimeout(() => { void pollLogin(state, generation) }, 1500)
        return
      }
      stopLoginTimers()
      const outcome = {
        phase: ['done', 'expired'].includes(phase) ? phase : 'failed',
        message: str(data.message) || (phase === 'done' ? '授权完成。' : phase === 'expired' ? '授权已过期，请重新开始。' : '授权失败。'),
        url: safeHubLink(data.authorizeUrl) || '',
        switchUrl: safeHubLink(data.switchUrl) || '',
        mode: str(data.mode) || login.mode,
        targetKey: str(data.targetKey) || login.targetKey,
        mismatch: data.mismatch === true,
      }
      setLogin(outcome)
      if (phase === 'done') {
        tell(data.mismatch === true ? 'warn' : 'ok', outcome.message)
        await load(true)
      }
    } catch (error) {
      if (generation !== loginClock.current.generation || !mounted.current) return
      setLogin(previous => ({ ...previous, message: '正在重试授权状态查询…' }))
      loginClock.current.timer = setTimeout(() => { void pollLogin(state, generation) }, 3000)
    } finally {
      if (loginClock.current.polling === generation) loginClock.current.polling = null
    }
  }

  async function startLogin(mode, targetKey) {
    const selectedMode = mode === 'add' ? 'add' : mode === 'relogin' ? 'relogin' : 'current'
    const target = str(targetKey)
    loginClock.current.generation += 1
    const generation = loginClock.current.generation
    stopLoginTimers()
    setLogin({ phase: 'opening', message: selectedMode === 'add' ? '正在准备另一个华为云账号的授权…' : selectedMode === 'relogin' ? '正在准备目标账号的重新登录…' : '正在准备华为云授权…', url: '', switchUrl: '', mode: selectedMode, targetKey: target, mismatch: false })
    try {
      const body = { mode: selectedMode }
      if (target) body.key = target
      const data = await codeartsRequest('/login', { method: 'POST', body })
      if (generation !== loginClock.current.generation || !mounted.current) return
      const authorizeUrl = safeHubLink(data.authorizeUrl) || safeHubLink(data.url)
      const openUrl = selectedMode === 'add' && data.switchAccount !== true && authorizeUrl
        ? 'https://auth.huaweicloud.com/authui/logout?service=' + encodeURIComponent(authorizeUrl)
        : safeHubLink(data.url) || authorizeUrl
      const state = str(data.state)
      if (!openUrl) throw new Error('无法获取华为云授权链接。')
      try { window.open(openUrl, '_blank', 'noopener,noreferrer') } catch { /* manual link below */ }
      setLogin({
        phase: 'pending', message: selectedMode === 'add' ? '请在新开的授权页使用另一个华为云账号登录。' : selectedMode === 'relogin' ? '请在授权页登录目标账号。' : '请在浏览器中完成华为云授权。',
        url: openUrl, authorizeUrl, switchUrl: '', mode: selectedMode, targetKey: str(data.targetKey) || target,
        mismatch: false, state,
      })
      if (state) {
        loginClock.current.timer = setTimeout(() => { void pollLogin(state, generation) }, 1500)
        loginClock.current.deadline = setTimeout(() => {
          if (generation !== loginClock.current.generation || !mounted.current) return
          loginClock.current.generation += 1
          stopLoginTimers()
          setLogin(previous => Object.assign({}, previous, { phase: 'expired', message: '授权等待超过 10 分钟，请重新发起登录。' }))
        }, 10 * 60 * 1000)
      } else {
        setLogin(previous => Object.assign({}, previous, { message: '授权链接已打开。当前 Host 未提供轮询状态，请完成授权后刷新页面。' }))
      }
    } catch (error) {
      if (generation !== loginClock.current.generation || !mounted.current) return
      setLogin({ phase: 'failed', message: errText(error), url: '', switchUrl: '', mode: selectedMode, targetKey: target, mismatch: false })
    }
  }

  async function perform(label, path, options, refreshCredits) {
    setBusy(label)
    setNotice(null)
    try {
      const data = await codeartsRequest(path, options)
      if (refreshCredits !== false) await load(refreshCredits === true)
      return data
    } catch (error) {
      tell('bad', label + '失败：' + errText(error))
      return null
    } finally {
      setBusy('')
    }
  }

  async function accountAction(action, key, enabled) {
    if (!key && action !== 'claim') return
    const keys = key ? [key] : undefined
    const body = { action }
    if (keys) body.keys = keys
    if (action === 'set-auto-renew') body.enabled = enabled === true
    const label = action === 'renew' ? '续期' : action === 'test' ? '测试账号' : action === 'claim' ? '签到'
      : action === 'set-auto-renew' ? '设置自动续期' : action === 'enable' ? '启用账号'
        : action === 'disable' ? '停用账号' : action
    const data = await perform(label, '/accounts/action', { method: 'POST', body }, true)
    if (data) {
      const results = arr(data.results)
      const failed = results.filter(row => row && row.ok === false)
      const firstError = str(failed[0]?.error || failed[0]?.message)
      if (action === 'claim' && !failed.length) {
        const claimed = results.filter(item => item.state === 'claimed').length
        tell('ok', '本次签到 ' + claimed + ' 个，获得 ' + fmtCredits(data.amount) + ' 积分。')
        return data
      }
      const done = results.length - failed.length
      const message = action === 'set-auto-renew'
        ? (enabled === true ? '已开启所选账号的自动续期。' : '已关闭所选账号的自动续期。')
        : failed.length > 0
        ? label + '完成 ' + done + ' 个，失败 ' + failed.length + ' 个' + (firstError ? '：' + firstError : '')
        : label + '完成' + (results.length ? '，共 ' + results.length + ' 个账号' : '')
      tell(failed.length > 0 ? 'warn' : 'ok', message)
    }
    return data
  }

  async function toggleModel(modelId, enable) {
    const active = codeartsEnabledModels(snapshot)
    const next = enable
      ? (active.includes(modelId) ? active : active.concat([modelId]))
      : active.filter(id => id !== modelId)
    if (next.length === 0) {
      tell('info', '模型推荐至少保留一个。空列表在 CodeArts 中代表全部模型。')
      return
    }
    await saveSelection(next)
  }

  async function saveSelection(enabledModels) {
    const data = await perform('保存模型推荐', '/enabled-models', { method: 'POST', body: { enabledModels } }, false)
    if (data) {
      loadGeneration.current += 1
      reading.current = false
      setLoading(false)
      setSnapshot(previous => ({ ...previous, enabledModels: arr(data.enabledModels) }))
      tell('ok', enabledModels.length ? '模型推荐已更新' : '已恢复推荐全部模型，包含今后新增的模型。')
    }
  }

  async function refreshModels() {
    const data = await perform('重新发现模型', '/refresh-models', { method: 'POST', body: {} }, false)
    if (data) {
      if (data.refreshed === false) tell('warn', '暂时无法获取新目录，继续使用现有的 ' + num(data.count) + ' 个模型。')
      else tell('ok', '模型目录已更新，共发现 ' + num(data.count) + ' 个模型。')
      await load(false)
    }
  }

  async function testModel(modelId) {
    const data = await perform('模型探活', '/test-model', { method: 'POST', body: { model: modelId } }, false)
    if (data) tell('ok', '模型探活完成：' + (str(data.text) || '上游已响应'))
    return data
  }

  async function keeperAction(action) {
    const data = await perform(action === 'start' ? '启动保活' : '停止保活', '/keeper', { method: 'POST', body: { action } }, false)
    if (data) {
      tell(data.ok === true ? 'ok' : 'warn', data.error || (action === 'start' ? '保活启动请求已发送' : '保活已停止'))
      await load(false)
    }
  }

  async function automationRun(id) {
    const data = await perform('执行自动化任务', '/automation/run', { method: 'POST', body: { id } }, false)
    if (data) {
      tell(data.ok === false ? 'warn' : 'ok', str(data.message) || '任务已执行')
      await load(false)
    }
  }

  async function automationToggle(id, enabled) {
    const data = await perform('保存自动化设置', '/automation/toggle', { method: 'POST', body: { id, enabled } }, false)
    if (data) {
      tell('ok', enabled ? '已开启任务' : '已关闭任务')
      await load(false)
    }
  }

  async function saveUpdatePreferences(background, source) {
    const data = await perform('保存更新检查设置', '/update/preferences', {
      method: 'POST', body: { background, source },
    }, false)
    if (data) await load(false)
    return data
  }

  async function runUpdateCheck() {
    const data = await perform('检查更新', '/update/check', { method: 'POST', body: {} }, false)
    if (data) await load(false)
    return data
  }

  async function runDoctor() {
    setBusy('doctor')
    setDiagnosticError('')
    try {
      const data = await codeartsRequest('/doctor')
      setDoctor(data)
      return data
    } catch (error) {
      setDiagnosticError(errText(error))
      return null
    } finally {
      setBusy('')
    }
  }

  const pageProps = {
    snapshot,
    loading,
    busy,
    notice,
    tell,
    load,
    onOpenTab,
    login,
    startLogin,
    cancelLogin,
    refreshLogin,
    accountAction,
    toggleModel,
    keeperAction,
    automationRun,
    automationToggle,
    saveUpdatePreferences,
    runUpdateCheck,
    loadCatalog: refreshModels,
    saveSelection,
    testModel,
    runDoctor,
    doctor,
    diagnosticError,
  }

  let page
  if (tab === 'accounts') page = h(CodeArtsAccountsPage, pageProps)
  else if (tab === 'models') page = h(CodeArtsModelsPage, pageProps)
  else if (tab === 'usage') page = h(CodeArtsUsagePage, pageProps)
  else if (tab === 'automation') page = h(CodeArtsAutomationPage, pageProps)
  else if (tab === 'update') page = h(CodeArtsUpdatePage, pageProps)
  else if (tab === 'diagnostics') page = h(CodeArtsDiagnosticsPage, pageProps)
  else if (tab === 'about') page = h(CodeArtsAboutPage, pageProps)
  else page = h(CodeArtsOverviewPage, pageProps)

  return h('div', { className: 'wbx-stack' },
    notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
    loadError ? h(Notice, { tone: 'bad' },
      '读取 CodeArts 状态失败：' + loadError,
      h(Btn, { mini: true, onClick: () => load(false) }, '重试')) : null,
    !snapshot && loading ? h(Skeleton, { rows: 4 }) : null,
    !snapshot && !loading && !loadError ? h(Empty, null, 'CodeArts 状态暂不可用。') : null,
    snapshot ? page : null)
}

function CodeArtsLoginPanel(props) {
  const p = props || {}
  const login = obj(p.login)
  const phase = str(login.phase) || 'idle'
  const pending = phase === 'pending' || phase === 'opening'
  const link = str(login.switchUrl) || str(login.url)
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(login.authorizeUrl || link)
      p.tell('ok', '授权链接已复制，可在独立浏览器窗口中打开。')
    } catch {
      p.tell('warn', '请右键复制授权链接。')
    }
  }
  return h(Card, {
    title: '华为云登录',
    side: h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, variant: 'primary', disabled: pending, onClick: () => p.startLogin('current', '') }, '登录当前账号'),
      h(Btn, { mini: true, disabled: pending, onClick: () => p.startLogin('add', '') }, '添加另一个账号')),
  },
    phase !== 'idle' ? h(Notice, { tone: login.mismatch ? 'warn' : phase === 'failed' || phase === 'expired' ? 'bad' : phase === 'done' ? 'ok' : 'info' },
      login.message || '授权状态等待中。') : null,
    login.mismatch ? h(Notice, { tone: 'warn' },
      '浏览器当前账号与目标账号不一致，目标账号没有被覆盖。请通过下方退出后切换的授权入口使用正确账号。') : null,
    pending && !login.switchUrl && link ? h('p', { className: 'wbx-row' },
      h('a', { className: 'wbx-update-link', href: link, target: '_blank', rel: 'noopener noreferrer' }, '打开授权页')) : null,
    pending && login.switchUrl ? h('div', { className: 'wbx-row' },
      h('a', { className: 'wbx-update-link', href: login.switchUrl, target: '_blank', rel: 'noopener noreferrer' }, '改用目标账号登录'),
      h('span', { className: 'wbx-muted' }, '这会先退出当前华为云会话，再回到同一授权流程。')) : null,
    pending ? h('div', { className: 'wbx-row' },
      link && !login.mismatch ? h(Btn, { mini: true, onClick: copyLink }, '复制链接') : null,
      login.state ? h(Btn, { mini: true, onClick: p.refreshLogin }, '检查授权状态') : null,
      h(Btn, { mini: true, variant: 'quiet', onClick: p.cancelLogin }, '停止轮询')) : null,
    phase === 'failed' || phase === 'expired' ? h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, onClick: () => p.startLogin(login.mode || 'current', login.targetKey || '') }, '重新发起')) : null,
    h(CodeArtsTokenForm, { load: p.load, tell: p.tell }),
  )
}

function CodeArtsTokenForm(props) {
  const p = props || {}
  const [open, setOpen] = React.useState(false)
  const [token, setToken] = React.useState('')
  const [accessKeyId, setAccessKeyId] = React.useState('')
  const [secretAccessKey, setSecretAccessKey] = React.useState('')
  const [expiration, setExpiration] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')

  async function submit() {
    setBusy(true)
    setError('')
    try {
      await codeartsRequest('/token', { method: 'POST', body: {
        token, accessKeyId, secretAccessKey, expiration,
      } })
      setToken('')
      setAccessKeyId('')
      setSecretAccessKey('')
      setExpiration('')
      setOpen(false)
      p.tell('ok', '令牌已导入，账号信息已刷新。')
      await p.load(true)
    } catch (requestError) {
      setError(errText(requestError))
    } finally {
      setBusy(false)
    }
  }

  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-row' },
      h(Btn, { mini: true, variant: 'quiet', selected: open, disabled: busy, onClick: () => {
        setToken('')
        setAccessKeyId('')
        setSecretAccessKey('')
        setExpiration('')
        setError('')
        setOpen(!open)
      } }, open ? '收起令牌导入' : '使用临时令牌导入')),
    open ? h('div', { className: 'wbx-grid' },
      h(Field, { label: '安全令牌', type: 'password', value: token, onChange: setToken, hint: '令牌只在提交时发送给本机 DSH Host。' }),
      h(Field, { label: '临时 accessKeyId', type: 'password', value: accessKeyId, onChange: setAccessKeyId }),
      h(Field, { label: '临时 secretAccessKey', type: 'password', value: secretAccessKey, onChange: setSecretAccessKey }),
      h(Field, { label: '凭证到期时间（可选）', value: expiration, onChange: setExpiration, placeholder: 'ISO 日期时间' }),
      error ? h(Notice, { tone: 'bad' }, error) : null,
      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, variant: 'primary', busy, disabled: !token || !accessKeyId || !secretAccessKey, onClick: submit }, '导入并验证'),
        h('span', { className: 'wbx-muted' }, '令牌导入不包含 refresh token，过期后需要重新登录。')))
      : null)
}

function CodeArtsOverviewPage(props) {
  const p = props || {}
  const status = obj(p.snapshot)
  const summary = obj(status.summary)
  const keeper = obj(status.keeper)
  const usage = obj(status.usage)
  const update = obj(status.update)
  const accounts = arr(status.accounts)
  const hourly = arr(usage.hourly)
  const totals = hourly.map(row => num(obj(row).inputTokens) + num(obj(row).outputTokens))
  const hours = hourly.map(row => str(obj(row).hour))
  const accountPreview = accounts.slice(0, 5)
  const balances = codeartsBalances(accounts)
  const actions = [
    ['accounts', '账号'], ['models', '模型目录'], ['usage', '用量'], ['automation', '自动化'],
  ]
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-stats' },
      h(Stat, { label: '账号', value: num(summary.accounts), sub: '启用 ' + num(summary.enabled) + ' 个' }),
      h(Stat, { label: '积分余额', value: balances.length ? fmtCredits(balances.reduce((sum, value) => sum + value, 0)) : '—', sub: '已读取 ' + balances.length + ' 个账号' }),
      h(Stat, { label: '有效', value: num(summary.active), tone: 'ok', sub: '凭证处于有效状态' }),
      h(Stat, { label: '需要登录', value: num(summary.needsLogin), tone: num(summary.needsLogin) ? 'bad' : 'ok', sub: '凭证或续期链失效' }),
      h(Stat, { label: '可用槽位', value: num(summary.freeSlots) + ' / ' + num(summary.totalSlots), sub: '仅统计启用账号' }),
      h(Stat, { label: '今日请求', value: num(obj(usage.today).requests), sub: '本机 CodeArts 请求' }),
      h(Stat, { label: '今日 Token', value: fmtCompact(num(obj(usage.today).inputTokens) + num(obj(usage.today).outputTokens)) }),
    ),
    h(Card, {
      title: '账号池状态',
      side: h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, busy: p.loading, onClick: () => p.load(true) }, '刷新积分'),
        h(Pill, { tone: keeper.alive ? 'ok' : keeper.enabled ? 'warn' : 'idle' }, keeper.alive ? '保活运行中' : keeper.enabled ? '保活未运行' : '保活已关闭'),
        h(Btn, { mini: true, onClick: () => p.onOpenTab('accounts') }, '管理账号')),
    },
      accounts.length === 0 ? h(Empty, null, '还没有 CodeArts 账号。打开账号页开始登录。')
        : h('div', { className: 'wbx-stack' }, accountPreview.map(account => {
            const row = obj(account)
            const lifecycle = obj(row.lifecycle)
            const credential = obj(lifecycle.credential)
            const chain = obj(lifecycle.refreshChain)
            const term = obj(lifecycle.term)
            return h('div', { className: 'wbx-account-summary', key: str(row.key) },
              h('div', { className: 'wbx-row' },
                h('strong', null, codeartsName(row)),
                h(Pill, { tone: codeartsLifecycleTone(lifecycle.tone) }, lifecycle.stateLabel || '状态未知'),
                h('span', { className: 'wbx-row-end' }),
                h(Chip, null, row.enabled === false ? '已停用' : '启用')),
              h('div', { className: 'wbx-deadlines' },
                codeartsDeadline('访问凭证', credential.expired ? '已过期' : codeartsDuration(credential.msLeft), codeartsFormatDate(credential.expiresAt)),
                codeartsDeadline('续期链（估算）', chain.msLeft === null ? '未签发' : codeartsDuration(chain.msLeft), codeartsFormatDate(chain.expiresAt)),
                codeartsDeadline('权益期限', term.endsAt ? codeartsFormatDate(term.endsAt) : '未提供', term.planName || '上游暂未报告套餐期限')))
          })),
      accounts.length > accountPreview.length ? h('p', { className: 'wbx-muted' }, '另有 ' + (accounts.length - accountPreview.length) + ' 个账号。') : null),
    h(Card, { title: '今日 Token 分布', sub: '按本地小时统计的输入与输出 token 合计' },
      h(BarChart, { values: totals, labels: hours, height: 130, ariaLabel: 'CodeArts 今日每小时 token' })),
    h(Card, { title: '运行状态' },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: '模型目录', v: (str(obj(status.catalog).source) || '未知') + ' · ' + codeartsFormatDate(obj(status.catalog).updatedAt) }),
        h(KV, { k: '最后签到', v: codeartsFormatDate(obj(status.claim).at) }),
        h(KV, { k: '更新检查', v: update.source && obj(update.source).configured ? (update.updateAvailable ? '发现 ' + str(update.latestVersion) : '暂无更新') : '未配置更新源' }),
        h(KV, { k: '最近续期', v: codeartsFormatDate(obj(keeper.lastPass).at) })),
      h('div', { className: 'wbx-row' }, actions.map(item => h(Btn, { key: item[0], mini: true, onClick: () => p.onOpenTab(item[0]) }, '打开' + item[1])))),
  )
}

function CodeArtsAccountsPage(props) {
  const p = props || {}
  const status = obj(p.snapshot)
  const accounts = arr(status.accounts)
  const [search, setSearch] = React.useState('')
  const [group, setGroup] = useState('')
  const [state, setState] = useState('')
  const groups = [...new Set(accounts.map(row => row.group).filter(Boolean))]
  const states = new Map(accounts.filter(row => row.lifecycle?.state).map(row => [row.lifecycle.state, row.lifecycle.stateLabel]))
  const query = search.trim().toLowerCase()
  const visible = accounts.filter(account => {
    const row = obj(account)
    if (group && row.group !== group) return false
    if (state && row.lifecycle?.state !== state) return false
    return !query || [row.label, row.userName, row.userId, row.group, row.note, row.key].some(value => str(value).toLowerCase().includes(query))
  })
  return h('div', { className: 'wbx-stack' },
    h(CodeArtsLoginPanel, {
      login: p.login, startLogin: p.startLogin, cancelLogin: p.cancelLogin, refreshLogin: p.refreshLogin,
      load: p.load, tell: p.tell, busy: p.busy,
    }),
    h(Card, {
      title: '账号池',
      sub: accounts.length + ' 个账号 · 停用账号仍可单独测试、签到与续期',
      side: h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, busy: p.busy === '签到', disabled: !!p.busy || !accounts.some(row => row.tasksEnabled !== false), onClick: () => p.accountAction('claim', '') }, '全部签到'),
        h(Btn, { mini: true, busy: p.loading, onClick: () => p.load(true) }, '刷新积分')),
    },
      h('div', { className: 'wbx-row' },
        h('input', { className: 'wbx-input wbx-search', value: search, placeholder: '搜索账号、分组或备注', 'aria-label': '搜索账号', onChange: event => setSearch(event.target.value) }),
        h('select', { className: 'wbx-select', 'aria-label': '按状态筛选', value: state, onChange: event => setState(event.target.value) },
          h('option', { value: '' }, '全部状态'),
          Array.from(states, ([value, label]) => h('option', { key: value, value }, label || value))),
        h('select', { className: 'wbx-select', 'aria-label': '按分组筛选', value: group, onChange: event => setGroup(event.target.value) },
          h('option', { value: '' }, '全部分组'),
          groups.map(value => h('option', { key: value, value }, value))),
        h('span', { className: 'wbx-row-end' }),
        h(Chip, null, '自动续期关闭 ' + num(obj(status.summary).autoRenewOff))),
      visible.length === 0 ? h(Empty, null, accounts.length ? '没有匹配的账号。' : '登录后，账号会显示在这里。')
        : h('div', { className: 'wbx-stack' }, visible.map(account => h(CodeArtsAccountRow, {
            key: str(obj(account).key),
            account,
            keeper: status.keeper,
            busy: p.busy || ['opening', 'pending'].includes(p.login.phase),
            accountAction: p.accountAction,
            startLogin: p.startLogin,
            load: p.load,
            tell: p.tell,
          })))),
  )
}

function CodeArtsAccountRow(props) {
  const p = props || {}
  const account = obj(p.account)
  const key = str(account.key)
  const lifecycle = obj(account.lifecycle)
  const credential = obj(lifecycle.credential)
  const chain = obj(lifecycle.refreshChain)
  const term = obj(lifecycle.term)
  const renewal = obj(lifecycle.renew)
  const credits = obj(account.credits)
  const creditSummary = obj(credits.credits)
  const total = obj(creditSummary.total)
  const welfare = obj(credits.welfare)
  const [editing, setEditing] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const [draft, setDraft] = React.useState({})
  const initialFields = useRef({})
  const fields = {
    label: str(account.label), group: str(account.group), note: str(account.note),
    weight: String(num(account.weight) || 1), tasksEnabled: account.tasksEnabled !== false,
    disabledModels: arr(account.disabledModels).join(', '),
  }

  function updateDraft(name, value) {
    setDraft(previous => Object.assign({}, previous, { [name]: value }))
  }

  async function saveMeta() {
    setSaving(true)
    try {
      const body = Object.fromEntries(Object.entries(draft).filter(([field, value]) => value !== initialFields.current[field]))
      if (body.weight !== undefined) {
        body.weight = Number(body.weight)
        if (!Number.isInteger(body.weight) || body.weight < 1 || body.weight > 100) throw new Error('权重需填写 1 到 100 之间的整数。')
      }
      if (body.disabledModels !== undefined) body.disabledModels = body.disabledModels.split(/[\s,，;；]+/).filter(Boolean)
      if (Object.keys(body).length) {
        await codeartsRequest('/accounts?id=' + encodeURIComponent(key), { method: 'PATCH', body })
        p.tell('ok', '账号设置已保存。')
      }
      setEditing(false)
      await p.load(false)
    } catch (error) {
      p.tell('bad', '保存账号信息失败：' + errText(error))
    } finally {
      setSaving(false)
    }
  }

  async function deleteAccount() {
    if (!deleting) {
      setDeleting(true)
      return
    }
    setSaving(true)
    try {
      await codeartsRequest('/accounts?id=' + encodeURIComponent(key), { method: 'DELETE' })
      p.tell('ok', '账号记录已删除。')
      await p.load(false)
    } catch (error) {
      p.tell('bad', '删除账号失败：' + errText(error))
    } finally {
      setSaving(false)
      setDeleting(false)
    }
  }

  const buttonsDisabled = Boolean(p.busy) || saving
  return h(Card, {
    title: codeartsName(account),
    sub: str(account.userName) + (account.userId ? ' · ' + str(account.userId) : ''),
    side: h('div', { className: 'wbx-row' },
      h(Pill, { tone: codeartsLifecycleTone(lifecycle.tone) }, lifecycle.stateLabel || '未知状态'),
      h(Chip, { tone: account.enabled === false ? 'warn' : 'ok' }, account.enabled === false ? '已停用' : '参与调度')),
  },
    h('div', { className: 'wbx-deadlines' },
      codeartsDeadline('访问凭证', credential.expired ? '已过期' : codeartsDuration(credential.msLeft), codeartsFormatDate(credential.expiresAt)),
      codeartsDeadline('续期链（估算）', chain.msLeft === null ? '未签发' : codeartsDuration(chain.msLeft), codeartsFormatDate(chain.expiresAt)),
      codeartsDeadline('权益期限', term.endsAt ? codeartsFormatDate(term.endsAt) : '上游未提供', term.planName || '套餐期限独立于访问凭证'),
      codeartsDeadline('最近续期', renewal.lastAt ? codeartsFormatDate(renewal.lastAt) + (renewal.lastBy === 'keeper' ? ' · 保活' : '') : '尚未续期', renewal.lastError || ''),
      codeartsDeadline('积分余额', total.remain === undefined ? '—' : fmtCredits(total.remain) + ' / ' + fmtCredits(total.total), str(creditSummary.planName)),
      codeartsDeadline('槽位', num(obj(account.slots).free) + ' / ' + num(obj(account.slots).limit) + ' 空闲', obj(account.slots).coolingUntil ? '冷却至 ' + codeartsFormatDate(obj(account.slots).coolingUntil) : ''),
    ),
    renewal.attempts ? h(Notice, { tone: 'warn' }, '连续续期失败 ' + renewal.attempts + ' 次。' + (renewal.nextAt ? '下次重试 ' + codeartsFormatDate(renewal.nextAt) + '。' : '') + (renewal.lastError ? '最近错误：' + renewal.lastError : '')) : null,
    welfare.claimedToday ? h(Chip, { tone: 'ok' }, '今日已签到') : welfare.claimable ? h(Chip, { tone: 'warn' }, '今日可签到 · ' + fmtCredits(welfare.amount) + ' 积分') : null,
    account.note ? h('p', { className: 'wbx-muted' }, account.note) : null,
    editing ? h('div', { className: 'wbx-grid' },
      h(Field, { label: '显示名称', value: draft.label, onChange: value => updateDraft('label', value) }),
      h(Field, { label: '分组', value: draft.group, onChange: value => updateDraft('group', value) }),
      h(Field, { label: '调度权重（1–100）', value: draft.weight, onChange: value => updateDraft('weight', value), type: 'number' }),
      h('label', { className: 'wbx-field' },
        h('span', { className: 'wbx-field-label' }, '禁用模型 ID（逗号或空格分隔）'),
        h('textarea', { className: 'wbx-input', rows: 2, value: draft.disabledModels, onChange: event => updateDraft('disabledModels', event.target.value) })),
      h('label', { className: 'wbx-field' },
        h('span', { className: 'wbx-field-label' }, '备注'),
        h('textarea', { className: 'wbx-input', rows: 2, value: draft.note, onChange: event => updateDraft('note', event.target.value) })),
      h(SwitchLine, { checked: draft.tasksEnabled, onChange: value => updateDraft('tasksEnabled', value) }, '参与每日签到任务'),
      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, variant: 'primary', busy: saving, onClick: saveMeta }, '保存账号设置'),
        h(Btn, { mini: true, variant: 'quiet', disabled: saving, onClick: () => setEditing(false) }, '取消')))
      : null,
    h('div', { className: 'wbx-row' },
      h(SwitchLine, { checked: account.autoRenew !== false, disabled: buttonsDisabled, onChange: value => p.accountAction('set-auto-renew', key, value) }, '自动续期'),
      h(Btn, { mini: true, disabled: buttonsDisabled, onClick: () => p.accountAction(account.enabled === false ? 'enable' : 'disable', key) }, account.enabled === false ? '启用' : '停用'),
      h(Btn, { mini: true, disabled: buttonsDisabled, onClick: () => p.accountAction('test', key) }, '测试'),
      h(Btn, { mini: true, disabled: buttonsDisabled || lifecycle.canRenew === false, title: lifecycle.canRenew === false ? '续期链不可用，请重新登录' : '使用 refresh token 换取新凭证', onClick: () => p.accountAction('renew', key) }, '续期'),
      h(Btn, { mini: true, disabled: buttonsDisabled, onClick: () => p.startLogin('relogin', key) }, '重新登录'),
      h(Btn, { mini: true, disabled: buttonsDisabled || account.tasksEnabled === false, onClick: () => p.accountAction('claim', key) }, '签到'),
      h(Btn, { mini: true, variant: deleting ? 'danger' : 'quiet', busy: saving && deleting, disabled: buttonsDisabled && !deleting, onClick: deleteAccount }, deleting ? '再次点击确认删除' : '删除'),
      h('span', { className: 'wbx-row-end' }),
      h(Btn, { mini: true, variant: 'quiet', disabled: buttonsDisabled, onClick: () => {
        initialFields.current = fields
        setDraft(fields)
        setDeleting(false)
        setEditing(!editing)
      } }, editing ? '收起编辑' : '编辑账号')),
  )
}

function codeartsEnabledModels(status) {
  const enabled = new Set(arr(status.enabledModels).map(id => str(id).toLowerCase()))
  return arr(status.models).map(row => str(row.id)).filter(id => id && (!enabled.size || enabled.has(id.toLowerCase())))
}

function CodeArtsModelsPage(props) {
  const p = props || {}
  const status = obj(p.snapshot)
  const models = arr(status.models)
  const selected = codeartsEnabledModels(status)
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const visible = models.filter(row => [row.name, row.id].some(value => str(value).toLowerCase().includes(query)))
  const enabledCount = models.filter(model => selected.includes(str(obj(model).id))).length
  return h('div', { className: 'wbx-stack' },
    h(Card, {
      title: '模型目录',
      sub: str(obj(status.catalog).source) + ' · ' + models.length + ' 个模型 · 当前推荐 ' + enabledCount + ' 个',
      side: h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, disabled: !!p.busy, busy: p.busy === '重新发现模型', onClick: p.loadCatalog }, '重新发现目录'),
        h(Btn, { mini: true, disabled: !!p.busy || !models.length, onClick: () => p.saveSelection(models.map(row => row.id)) }, '全选当前目录'),
        h(Btn, { mini: true, variant: 'quiet', disabled: !!p.busy, onClick: () => p.saveSelection([]) }, '恢复全部模型')),
    },
      arr(obj(status.catalog).errors).length > 0 ? h(Notice, { tone: 'warn' }, '目录发现有部分失败，现有目录仍可使用。') : null,
      h('input', { type: 'search', className: 'wbx-input wbx-search', value: search, 'aria-label': '查找模型', placeholder: '搜索模型名称或 ID', onChange: event => setSearch(event.target.value) }),
      visible.length === 0 ? h(Empty, null, '当前没有可显示的模型。')
        : h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '推荐'), h('th', null, '模型'), h('th', null, '上下文 / 输出'), h('th', null, '能力'), h('th', null, '来源'), h('th', null, '探活'))),
              h('tbody', null, visible.map(model => {
                const row = obj(model)
                const id = str(row.id)
                const enabled = selected.includes(id)
                const strengths = arr(row.strengths).map(value => typeof value === 'string' ? value : str(obj(value).id)).filter(Boolean)
                const source = arr(row.sources).map(value => typeof value === 'string' ? value : str(obj(value).name) || str(obj(value).id)).filter(Boolean).join(' · ')
                return h('tr', { key: id },
                  h('td', null, h('input', { type: 'checkbox', checked: enabled, disabled: Boolean(p.busy), 'aria-label': '推荐模型 ' + id, onChange: event => p.toggleModel(id, event.target.checked) })),
                  h('td', null,
                    h('strong', null, str(row.name) || id),
                    row.desc ? h('div', { className: 'wbx-muted', style: { whiteSpace: 'normal', maxWidth: '300px' } }, row.desc) : null,
                    h('div', { className: 'wbx-mono' }, id)),
                  h('td', null, num(row.contextWindow).toLocaleString('zh-CN') + ' / ' + num(row.maxTokens).toLocaleString('zh-CN')),
                  h('td', null,
                    row.supportsImages ? h(Chip, { tone: 'accent' }, '图片') : h(Chip, null, '文本'),
                    strengths.length ? h('div', { className: 'wbx-muted' }, '推理：' + strengths.join(' / ')) : null,
                    row.credits ? h('div', { className: 'wbx-muted' }, '倍率：' + str(row.credits)) : null),
                  h('td', null, source || '—'),
                  h('td', null, h(Btn, { mini: true, disabled: Boolean(p.busy), onClick: () => p.testModel(id) }, '测试')))
              }))))),
    h(Card, { title: '目录状态' },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: '来源', v: str(obj(status.catalog).source) || '未知' }),
        h(KV, { k: '更新时间', v: codeartsFormatDate(obj(status.catalog).updatedAt) }),
        h(KV, { k: '下次重试', v: codeartsFormatDate(obj(status.catalog).retryAt) }),
        h(KV, { k: '目录错误', v: arr(obj(status.catalog).errors).length }))),
  )
}

function CodeArtsUsagePage(props) {
  const status = obj(props && props.snapshot)
  const usage = obj(status.usage)
  const today = obj(usage.today)
  const total = obj(usage.total)
  const window30 = obj(usage.window30)
  const hourly = arr(usage.hourly)
  const tokenBars = hourly.map(row => num(obj(row).inputTokens) + num(obj(row).outputTokens))
  const hourLabels = hourly.map(row => str(obj(row).hour))
  const daySeries = arr(usage.daySeries)
  const modelRows = arr(usage.byModel)
  const accountRows = arr(usage.byAccount)
  const accountNames = new Map(arr(status.accounts).map(account => [account.key, codeartsName(account)]))
  const official = safeHubLink(status.links?.officialUsage)
  function usageTable(title, rows, labelKey) {
    return h(Card, { title }, rows.length === 0 ? h(Empty, null, '暂无请求记录。')
      : h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table' },
          h('thead', null, h('tr', null, h('th', null, '名称'), h('th', null, '请求'), h('th', null, '输入'), h('th', null, '输出'), h('th', null, '缓存'))),
          h('tbody', null, rows.map((row, index) => {
            const item = obj(row)
            const id = str(item[labelKey])
            const label = labelKey === 'account' ? accountNames.get(id) || id : id
            return h('tr', { key: id || index },
              h('td', { title: id }, label || '—'),
              h('td', null, fmtInt(item.requests)), h('td', null, fmtCompact(item.inputTokens)),
              h('td', null, fmtCompact(item.outputTokens)), h('td', null, fmtCompact(item.cachedTokens)))
          })))))
  }
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-stats' },
      h(Stat, { label: '今日请求', value: fmtInt(today.requests), tone: 'accent' }),
      h(Stat, { label: '今日输入 token', value: fmtCompact(today.inputTokens) }),
      h(Stat, { label: '今日输出 token', value: fmtCompact(today.outputTokens) }),
      h(Stat, { label: '今日缓存命中率', value: today.cacheHitRate === null ? '—' : fmtPct(today.cacheHitRate) }),
      h(Stat, { label: '累计请求', value: fmtInt(total.requests), sub: '活跃 ' + fmtInt(total.activeDays) + ' 天' }),
      h(Stat, { label: '近 30 天 token', value: fmtCompact(num(window30.inputTokens) + num(window30.outputTokens)) }),
    ),
    h(Card, { title: '今日小时分布', sub: '输入和输出 token 合计' }, h(BarChart, { values: tokenBars, labels: hourLabels, height: 140, ariaLabel: 'CodeArts 今日每小时 token' })),
    h(Card, { title: '近 7 天缓存命中率' },
      daySeries.length === 0 ? h(Empty, null, '暂无每日数据。')
        : h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null, h('th', null, '日期'), h('th', null, '请求'), h('th', null, '输入 token'), h('th', null, '缓存命中率'))),
            h('tbody', null, daySeries.map(row => {
              const item = obj(row)
              return h('tr', { key: str(item.day) }, h('td', null, str(item.day)), h('td', null, fmtInt(item.requests)), h('td', null, fmtCompact(item.inputTokens)), h('td', null, item.cacheHitRate === null ? '—' : fmtPct(item.cacheHitRate)))
            }))))),
    h('div', { className: 'wbx-grid' }, usageTable('按模型', modelRows, 'model'), usageTable('按账号', accountRows, 'account')),
    official ? h('a', { className: 'wbx-update-link', href: official, target: '_blank', rel: 'noopener noreferrer' }, '华为云官方用量页') : null,
    h('p', { className: 'wbx-muted' }, '本机 CodeArts 请求记录保留 ' + fmtInt(usage.retentionDays) + ' 天。'),
  )
}

function CodeArtsAutomationPage(props) {
  const p = props || {}
  const status = obj(p.snapshot)
  const automation = obj(status.automation)
  const jobs = arr(automation.jobs)
  const keeper = obj(status.keeper)
  const lastPass = obj(keeper.lastPass)
  return h('div', { className: 'wbx-stack' },
    h(Card, {
      title: '凭证续期保活',
      sub: '独立进程轮换短期凭证；停止保活不会删除账号。',
      side: h('div', { className: 'wbx-row' },
        h(Pill, { tone: keeper.alive ? 'ok' : keeper.enabled ? 'warn' : 'idle' }, keeper.alive ? '运行中' : keeper.enabled ? '未运行' : '已关闭'),
        h(Btn, { mini: true, variant: keeper.enabled ? 'danger' : 'primary', busy: p.busy === (keeper.enabled ? '停止保活' : '启动保活'), onClick: () => p.keeperAction(keeper.enabled ? 'stop' : 'start') }, keeper.enabled ? '停止保活' : '启动保活')),
    },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: 'PID', v: keeper.pid || '—' }),
        h(KV, { k: '最近心跳', v: codeartsFormatDate(keeper.heartbeatAt) }),
        h(KV, { k: '最近一轮', v: codeartsFormatDate(lastPass.at) }),
        h(KV, { k: '检查 / 续期 / 跳过', v: fmtInt(lastPass.checked) + ' / ' + fmtInt(lastPass.renewed) + ' / ' + fmtInt(lastPass.skipped) })),
      keeper.reason ? h(Notice, { tone: 'warn' }, str(keeper.reason)) : null),
    h(Card, { title: '定时作业', sub: jobs.length + ' 个作业 · 操作由按钮明确触发' },
      jobs.length === 0 ? h(Empty, null, '当前 Host 未返回自动化任务。')
        : h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null, h('th', null, '任务'), h('th', null, '周期'), h('th', null, '状态'), h('th', null, '上次执行'), h('th', null, '下次执行'), h('th', null, '操作'))),
            h('tbody', null, jobs.map(job => {
              const row = obj(job)
              return h('tr', { key: str(row.id) },
                h('td', null, h('strong', null, str(row.label)), h('div', { className: 'wbx-muted', style: { whiteSpace: 'normal', maxWidth: '300px' } }, str(row.description))),
                h('td', null, str(row.schedule) || '—'),
                h('td', null, h(Chip, { tone: row.running ? 'accent' : row.enabled ? 'ok' : 'warn' }, row.running ? '执行中' : row.enabled ? '已开启' : '已关闭')),
                h('td', null, codeartsFormatDate(row.lastRunAt), row.lastMessage ? h('div', { className: 'wbx-muted' }, row.lastMessage) : null),
                h('td', null, codeartsFormatDate(row.nextRunAt)),
                h('td', null, h('div', { className: 'wbx-row' },
                  row.toggle ? h(SwitchLine, { checked: row.enabled === true, disabled: Boolean(p.busy), onChange: value => p.automationToggle(row.id, value) }, '启用') : null,
                  h(Btn, { mini: true, disabled: Boolean(p.busy) || row.running === true, onClick: () => p.automationRun(row.id) }, '立即执行'))))
            }))))),
    h(Card, { title: '最近一次签到' },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: '时间', v: codeartsFormatDate(obj(status.claim).at) }),
        h(KV, { k: '自动签到', v: obj(status.claim).autoClaim ? '已开启' : '已关闭' }),
        h(KV, { k: '最近结果', v: arr(obj(status.claim).results).length + ' 条' }))),
  )
}

function CodeArtsUpdatePage(props) {
  const p = props || {}
  const update = obj(obj(p.snapshot).update)
  const source = obj(update.source)
  const [draft, setDraft] = React.useState(null)
  React.useEffect(() => {
    if (draft !== null) return
    setDraft({ type: str(source.type) || 'none', value: str(source.value), background: update.background === true })
  }, [source.type, source.value, update.background, draft])
  const value = draft || { type: 'none', value: '', background: false }
  async function checkNow() {
    const data = await p.runUpdateCheck()
    if (data) p.tell(data.update && data.update.lastError ? 'warn' : 'ok', data.update && data.update.lastError ? '检查失败：' + data.update.lastError : '更新检查完成。')
  }
  async function save() {
    const result = await p.saveUpdatePreferences(value.background, { type: value.type, value: value.value })
    if (result) setDraft(null)
  }
  const url = safeHubLink(update.releaseUrl)
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-page-head' },
      h('div', { className: 'wbx-page-head-text' },
        h('h2', { className: 'wbx-page-title' }, 'CodeArts 更新'),
        h('p', { className: 'wbx-page-sub' }, '这里只检查 CodeArts 运行时的版本与更新策略，不会替换汇流中枢插件文件。插件本体的更新请在顶部「插件更新」中统一处理。')),
      h('span', { className: 'wbx-page-hint' }, '仅作用于 CodeArts 运行时')),
    h(Card, {
      title: '版本检查',
      sub: source.configured ? str(source.label) || (source.type + ' · ' + source.value) : '未配置更新源',
      side: h(Btn, { mini: true, variant: 'primary', busy: p.busy === '检查更新', disabled: !source.configured, onClick: checkNow }, '立即检查'),
    },
      h('div', { className: 'wbx-grid' },
        h(Stat, { label: '当前版本', value: str(update.currentVersion) || '—' }),
        h(Stat, { label: '最新版本', value: str(update.latestVersion) || '—', tone: update.updateAvailable ? 'warn' : 'ok' }),
        h(KV, { k: '上次检查', v: codeartsFormatDate(update.lastAttempt) }),
        h(KV, { k: '上次成功', v: codeartsFormatDate(update.lastSuccess) }),
        h(KV, { k: '下次检查', v: codeartsFormatDate(update.nextDueAt) })),
      update.lastError ? h(Notice, { tone: 'warn' }, str(update.lastError)) : null,
      update.updateAvailable ? h(Notice, { tone: 'info' }, '发现新版本 ' + str(update.latestVersion)) : null,
      update.notes ? h('pre', { className: 'wbx-update-notes' }, str(update.notes)) : null,
      url ? h('a', { className: 'wbx-update-link', href: url, target: '_blank', rel: 'noreferrer' }, '打开发布页 ↗') : null),
    h(Card, { title: '更新源与后台策略', sub: '仅检查公开发布信息，不会自动安装或替换插件文件。' },
      h('div', { className: 'wbx-grid' },
        h(SelectField, { label: '来源类型', value: value.type, options: CODEARTS_UPDATE_TYPES, onChange: type => setDraft(Object.assign({}, value, { type })) }),
        h(Field, { label: '来源地址', value: value.value, disabled: value.type === 'none', placeholder: value.type === 'github' ? 'owner/repo' : value.type === 'npm' ? 'npm 包名' : value.type === 'file' ? '本地 .json 路径' : 'https://…json', onChange: text => setDraft(Object.assign({}, value, { value: text })) })),
      h(SwitchLine, { checked: value.background, onChange: background => setDraft(Object.assign({}, value, { background })) }, '开启每日后台检查'),
      h('div', { className: 'wbx-row' }, h(Btn, { mini: true, variant: 'primary', busy: p.busy === '保存更新检查设置', onClick: save }, '保存设置'), h('span', { className: 'wbx-muted' }, '保存来源或后台检查开关时才会写入配置。'))),
    h(Card, { title: '检查策略' }, h('div', { className: 'wbx-grid' },
      h(KV, { k: '周期', v: num(obj(update.policy).intervalHours) + ' 小时' }),
      h(KV, { k: '启动预算', v: num(obj(update.policy).startupBudget) + ' 次 / 小时' }),
      h(KV, { k: '超时', v: num(obj(update.policy).timeoutSeconds) + ' 秒' }))),
  )
}

function CodeArtsDiagnosticsPage(props) {
  const p = props || {}
  const status = obj(p.snapshot)
  const failures = arr(status.failures)
  const doctor = obj(p.doctor)
  const checks = arr(doctor.checks)
  const models = arr(status.models)
  const [modelId, setModelId] = React.useState('')
  const selectedModel = modelId || str(obj(models[0]).id)
  return h('div', { className: 'wbx-stack' },
    h(Card, {
      title: '本机诊断',
      sub: '诊断会主动检查本机目录与已注册 provider。',
      side: h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, variant: 'primary', busy: p.busy === 'doctor', onClick: () => p.runDoctor() }, '运行诊断'),
        h(Btn, { mini: true, onClick: () => p.load(false) }, '刷新状态')),
    },
      p.diagnosticError ? h(Notice, { tone: 'bad' }, p.diagnosticError) : null,
      checks.length === 0 ? h(Empty, null, '点击「运行诊断」读取检查结果。')
        : h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null, h('th', null, '检查项'), h('th', null, '状态'), h('th', null, '详情'))),
            h('tbody', null, checks.map((check, index) => {
              const row = obj(check)
              const tone = row.status === 'ok' ? 'ok' : row.status === 'fail' ? 'bad' : 'warn'
              return h('tr', { key: str(row.name) || index }, h('td', null, str(row.name)), h('td', null, h(Chip, { tone }, str(row.status))), h('td', null, str(row.detail)))
            }))))),
    h(Card, { title: '当前模型探活', sub: '仅在点击后发送最小测试请求。' },
      h('div', { className: 'wbx-row' },
        h('select', { className: 'wbx-select', value: selectedModel, onChange: event => setModelId(event.target.value) }, models.map(row => h('option', { key: str(obj(row).id), value: str(obj(row).id) }, str(obj(row).name) || str(obj(row).id)))),
        h(Btn, { mini: true, disabled: !selectedModel, onClick: () => p.testModel(selectedModel) }, '测试模型'))),
    h(Card, { title: '最近请求失败', sub: '保留最近 8 条上游失败原因' },
      failures.length === 0 ? h(Empty, null, '本次运行还没有记录到失败请求。')
        : h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table' },
            h('thead', null, h('tr', null, h('th', null, '时间'), h('th', null, '模型'), h('th', null, '代码'), h('th', null, 'HTTP'), h('th', null, '原因'))),
            h('tbody', null, failures.map((failure, index) => {
              const row = obj(failure)
              return h('tr', { key: index }, h('td', null, codeartsFormatDate(row.at)), h('td', null, str(row.model)), h('td', null, str(row.code)), h('td', null, row.status || '—'), h('td', null, str(row.message)))
            }))))),
    h(Card, { title: '保活进程状态' },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: '状态', v: obj(status.keeper).alive ? '运行中' : obj(status.keeper).enabled ? '未运行' : '已关闭' }),
        h(KV, { k: 'PID', v: obj(status.keeper).pid || '—' }),
        h(KV, { k: '日志', v: str(obj(status.keeper).logPath) || '—' }),
        h(KV, { k: '心跳', v: codeartsFormatDate(obj(status.keeper).heartbeatAt) }))),
  )
}

function CodeArtsAboutPage(props) {
  const status = obj(props && props.snapshot)
  const plugin = obj(status.plugin)
  const dirs = obj(status.dirs)
  return h('div', { className: 'wbx-stack' },
    h(Card, { title: 'CodeArts 账号中枢', sub: '华为云 CodeArts 账号池、模型路由与本机用量。' },
      h('div', { className: 'wbx-grid' },
        h(KV, { k: 'Provider ID', v: str(obj(status.provider).id) || 'codeart' }),
        h(KV, { k: '插件 ID', v: str(plugin.id) || 'dsh-confluence-hub' }),
        h(KV, { k: '版本', v: str(plugin.version) || '—' }),
        h(KV, { k: 'API 前缀', v: CODEARTS_API }),
        h(KV, { k: '账号文件', v: str(dirs.accounts) || '—' }),
        h(KV, { k: '用量账本', v: str(dirs.usage) || '—' }),
        h(KV, { k: '更新记录', v: str(dirs.updateState) || '—' }))),
    h(Card, { title: '功能范围' },
      h('p', { className: 'wbx-muted' }, '支持浏览器 OAuth、指定账号重新登录、多账号轮转、凭证续期、模型发现、推理档位、图片与工具调用、账号签到、用量账本、自动化任务和诊断。'),
      h('p', { className: 'wbx-muted' }, '凭证保存在本机 DSH 主目录。访问凭证、refresh token 链和套餐权益有各自的期限。refresh token 的寿命来自上游估算，过期或撤销后需要重新登录。')),
  )
}

    // ===== src/client/07f-catalog.js =====
function ChannelCatalog({ channel, directory, names }) {
  const { rpc, reload } = directory
  const provider = channel.id
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [price, setPrice] = useState('')
  const catalog = useLoader(async () => {
    const data = await rpc('model.list', { provider })
    if (!Array.isArray(data?.models)) throw new Error('模型目录读取失败。')
    return data
  }, [rpc, provider], 0)
  const context = useLoader(async () => {
    const data = await rpc('model.getMaxContext', { provider })
    if (typeof data?.on !== 'boolean') throw new Error('暂时无法读取上下文设置。')
    return data
  }, [rpc, provider], 0, provider === 'trae')
  const provenance = obj(catalog.data?.catalog)
  const models = arr(catalog.data?.models).filter(item => item?.id)
  const current = models.filter(row => !row.historical)
  const free = current.filter(row => row.isFree === true)
  const enabled = current.filter(row => !row.disabled && !row.dead)
  const needle = query.trim().toLowerCase()
  const visible = models.filter(row => {
    if (filter === 'active' && (row.disabled || row.dead || row.historical)) return false
    if (filter === 'disabled' && !row.disabled) return false
    if (filter === 'dead' && !row.dead) return false
    if (filter === 'history' && !row.historical) return false
    if (price === 'free' && row.isFree !== true) return false
    if (price === 'paid' && row.isFree !== false) return false
    if (price === 'unknown' && typeof row.isFree === 'boolean') return false
    return !needle || [row.name, row.id].some(value => str(value).toLowerCase().includes(needle))
  })
  const locked = !!busy || !!catalog.error || catalog.loading
  const checked = provenance.refreshedAt ? fmtTime(provenance.refreshedAt, { seconds: false }) : ''
  const source = provenance.snapshotDate ? '快照 ' + provenance.snapshotDate
    : provenance.source === 'live' && checked ? (provenance.cached ? '缓存于 ' : '更新于 ') + checked : ''

  async function change(method, params) {
    if (busy) return
    setBusy(method)
    setError('')
    try {
      const response = await rpc(method, { provider, ...params }, 90000)
      if (method === 'model.refresh' && !response?.refreshed) throw new Error('未获取到新目录，请稍后重试。')
      if (method === 'model.setMaxContext') await context.reload()
      await Promise.all([catalog.reload(), reload()])
    } catch (err) { setError(errText(err)) } finally { setBusy('') }
  }

  function bulk(disabled) {
    const modelIds = visible.filter(row => !row.historical && !row.dead && !!row.disabled !== disabled).map(row => row.id)
    if (!modelIds.length) return
    const label = disabled ? '停用' : '启用'
    if (window.confirm('确认' + label + ' ' + channel.name + ' 中筛选出的 ' + modelIds.length + ' 个模型？')) {
      void change('model.setDisabledMany', { disabled, modelIds })
    }
  }

  function modelRow(row) {
    const priceLabel = row.isFree === true ? '免费' : row.isFree === false ? '计费' : '—'
    return h('tr', { key: row.id },
      h('td', null, h('div', { className: 'wbx-channel-model', title: str(row.name || row.id) },
        h('strong', null, row.name || row.id),
        row.name && row.name !== row.id ? h('div', { className: 'wbx-mono wbx-muted' }, row.id) : null)),
      h('td', null, h(Chip, { tone: row.isFree ? 'ok' : undefined }, priceLabel)),
      h('td', null, h('div', { className: 'wbx-row' },
        row.historical ? h(Chip, null, '历史模型') : null,
        row.dead ? h(Chip, { tone: 'bad' }, '不可用') : h(Chip, { tone: row.disabled ? 'idle' : 'ok' }, row.disabled ? '已停用' : '已启用'))),
      h('td', null, row.dead ? h(Btn, { mini: true, disabled: locked, onClick: () => change('model.clearDead', { modelId: row.id }) }, '恢复模型')
        : row.historical ? h(Btn, { mini: true, disabled: locked, onClick: () => change('model.setDisabled', { modelId: row.id, disabled: false }) }, '移除停用记录')
        : h(Switch, { checked: !row.disabled, disabled: locked, label: '启用 ' + row.id,
            onChange: on => change('model.setDisabled', { modelId: row.id, disabled: !on }) })))
  }

  const selected = visible.filter(row => !row.historical && !row.dead)
  const statuses = [['active', '可用'], ['disabled', '已停用'], ['dead', '不可用'], ['history', '历史模型']]
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-stats' },
      h(Stat, { label: '当前目录', value: catalog.data ? current.length : '—' }),
      h(Stat, { label: '可用模型', value: catalog.data ? enabled.length : '—', tone: 'ok' }),
      h(Stat, { label: '标记免费', value: catalog.data ? free.length : '—' }),
      h(Stat, { label: '已停用', value: catalog.data ? current.filter(row => row.disabled).length : '—' })),
    h(Card, { title: channel.name + ' 模型目录', sub: source,
      side: h(React.Fragment, null,
        h(Btn, { mini: true, disabled: !!busy, busy: catalog.loading, onClick: catalog.reload }, '重新读取'),
        catalog.data?.canRefresh ? h(Btn, { mini: true, variant: 'primary', disabled: locked,
          busy: busy === 'model.refresh', onClick: () => change('model.refresh') }, '刷新目录') : null) },
      error ? h(Notice, { tone: 'warn' }, error) : null,
      catalog.error ? h(ChannelReadError, { result: catalog }) : null,
      provider === 'trae' && context.error ? h(ChannelReadError, { result: context }) : null,
      provider === 'trae' && context.data ? h('div', { className: 'wbx-row' },
        h(SwitchLine, { checked: context.data.on, disabled: locked || !!context.data.overriddenByEnv || context.loading,
          onChange: on => change('model.setMaxContext', { on }) }, '最大上下文'),
        context.data.overriddenByEnv ? h(Chip, null, '由环境变量指定') : null,
        arr(catalog.data?.traeAccounts).map((item, index) => h(Chip, { key: item.accountId },
          (names.get(item.accountId) || '账号 ' + (index + 1)) + ' · ' + (item.count ?? '—') + ' 个模型' + (item.retained ? '（缓存）' : '')))) : null,
      models.length ? h('div', { className: 'wbx-filter-bar' },
        h('input', { type: 'search', className: 'wbx-input wbx-filter-search', 'aria-label': '搜索模型',
          value: query, placeholder: '搜索模型名称或 ID', onChange: event => setQuery(event.target.value) }),
        h(ChannelSelect, { label: '全部状态', choices: statuses, value: filter, onChange: setFilter }),
        h(ChannelSelect, { label: '全部计费方式', choices: [['free', '免费'], ['paid', '计费'], ['unknown', '未标明']], value: price, onChange: setPrice }),
        h('span', { className: 'wbx-muted' }, visible.length + ' / ' + models.length + ' 个模型'),
        h(Btn, { className: 'wbx-row-end', mini: true, disabled: locked || !selected.some(row => row.disabled), onClick: () => bulk(false) }, '启用筛选项'),
        h(Btn, { mini: true, disabled: locked || !selected.some(row => !row.disabled), onClick: () => bulk(true) }, '停用筛选项')) : null,
      catalog.loading && !catalog.data ? h(Skeleton, null) : null,
      catalog.data && !visible.length ? h(Empty, null, models.length ? '没有匹配的模型。' : '暂无可用模型。') : null,
      visible.length ? h('div', { className: 'wbx-table-wrap wbx-channel-compact' },
        h('table', { className: 'wbx-table' },
          h('thead', null, h('tr', null, ['模型', '计费标记', '状态', '启用'].map(label => h('th', { key: label }, label)))),
          h('tbody', null, visible.map(modelRow)))) : null))
}

function channelBalanceText(balance, channel) {
  if (channel.unit === '%') {
    const packages = arr(balance?.packages).filter(item => Number.isFinite(item.remaining))
    return packages.length ? packages.map(item => str(item.name) + ' ' + fmtCredits(item.remaining) + '%').join(' · ') : '—'
  }
  if (!Number.isFinite(balance?.total)) return '—'
  const value = balance.total.toLocaleString('zh-CN', { maximumFractionDigits: 6 })
  return value + ' ' + (channel.unit || '积分')
}

function ChannelBalancePackage({ item, unit, balanceOnly }) {
  // Loomy and Raccoon put the current balance in both fields. They do not report a cap.
  const total = balanceOnly ? null : item.total
  const remaining = item.remaining
  const fraction = total > 0 && Number.isFinite(remaining) ? remaining / total : null
  const expiry = item.deductionEndTime || item.expiredTime || item.cycleEndTime
  const expired = item.deductionEndTime > 0 && item.deductionEndTime <= Date.now()
  return h('div', { className: 'wbx-account-summary' },
    h('div', { className: 'wbx-row' },
      h('span', null, item.name || '额度包'),
      expired || item.active === false ? h(Chip, { tone: 'warn' }, expired ? '已到期' : '当前不可用') : null,
      h('strong', { className: 'wbx-row-end' }, !Number.isFinite(remaining) ? '—'
        : unit === '%' ? fmtCredits(remaining) + '%' : fmtCredits(remaining) + (total > 0 ? ' / ' + fmtCredits(total) : '') + ' ' + unit)),
    fraction !== null ? h(RatioBar, { ratio: fraction, tone: fraction < 0.1 ? 'warn' : 'ok' }) : null,
    expiry ? h('span', { className: 'wbx-muted' }, (item.deductionEndTime || item.expiredTime ? '到期 ' : '周期结束 ') + fmtTime(expiry, { seconds: false })) : null)
}

function LoomyCreditLock({ rpc }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const state = useLoader(async () => {
    const result = await rpc('credits.permanentLock', { provider: 'loomy' })
    if (typeof result?.locked !== 'boolean') throw new Error('无法读取永久积分设置。')
    return result
  }, [rpc], 0)
  async function toggle(locked) {
    if (!window.confirm(locked ? '确认所有 Loomy 账号只使用临时积分？只剩永久积分的账号将暂停参与调用。' : '确认允许 Loomy 使用永久积分？')) return
    setError('')
    setSaving(true)
    try {
      await rpc('credits.permanentLock', { provider: 'loomy', locked })
    } catch (err) { setError(errText(err)) } finally {
      await state.reload()
      setSaving(false)
    }
  }
  return h(Card, { title: 'Loomy 扣费设置', sub: '锁定后，所有 Loomy 账号只使用临时积分。',
    side: state.data ? h(SwitchLine, { checked: state.data.locked, disabled: saving || state.loading || !!state.error, onChange: toggle }, '锁定永久积分') : null },
    state.loading && !state.data ? h(Skeleton, { rows: 1 }) : null,
    state.error ? h(ChannelReadError, { result: state }) : null,
    error ? h(Notice, { tone: 'warn' }, error) : null)
}

function ClineQuota({ rpc, rows }) {
  const quota = useLoader(async () => {
    const data = await rpc('cline.quota', { provider: 'cline' }, 90000)
    if (!Array.isArray(data?.accounts)) throw new Error('无法读取 Cline 订阅额度。')
    return new Map(data.accounts.map(item => [item.accountId, item]))
  }, [rpc], 0)
  const labels = { five_hour: '5 小时', seven_day: '每周', weekly: '每周', monthly: '每月', daily: '每日' }
  return h(Card, { title: 'Cline 订阅额度',
    side: h(Btn, { mini: true, busy: quota.loading, onClick: quota.reload }, '刷新订阅额度') },
    quota.error ? h(ChannelReadError, { result: quota }) : null,
    quota.loading && !quota.data ? h(Skeleton, null) : null,
    quota.data ? h('div', { className: 'wbx-grid' }, rows.map(row => {
      const account = quota.data.get(row.id)
      return h('div', { className: 'wbx-auto-sub', key: row.id },
        h('strong', null, row.nickname),
        !account?.ok ? h(Notice, { tone: 'warn' }, '订阅额度暂不可用。')
          : !arr(account.windows).length ? h('span', { className: 'wbx-muted' }, '暂无订阅窗口。')
          : account.windows.map((item, index) => {
            const used = item.percentUsed
            const reset = item.resetsAt
            return h('div', { key: index, className: 'wbx-account-summary' },
              h('div', { className: 'wbx-row' },
                h('span', null, labels[item.type] || item.type),
                h('strong', { className: 'wbx-row-end' }, Number.isFinite(used) ? '已用 ' + fmtCredits(used) + '%' : '—')),
              Number.isFinite(used) ? h(RatioBar, { ratio: used / 100, tone: used >= 90 ? 'warn' : 'ok' }) : null,
              reset ? h('span', { className: 'wbx-muted' }, fmtTime(reset, { seconds: /^\d{10}$/.test(reset) }) + ' 重置') : null)
          }))
    })) : null)
}

function channelBalanceError(error) {
  if (/凭据|授权|401|403/.test(str(error))) return '授权暂不可用，请在账号页检查登录状态。'
  if (/429|限流/.test(str(error))) return '查询过于频繁，请稍后刷新。'
  return '暂未获取到额度。'
}

function ChannelBalances({ channel, accounts, balances, rows, balanceMap, balanceRows, directory, onOpenTab }) {
  const [filter, setFilter] = useState('')
  const [details, setDetails] = useState(false)
  const unit = channel.unit || '积分'
  const selected = rows.some(row => row.id === filter) ? filter : ''
  const list = rows.filter(row => !selected || row.id === selected)
  const byId = new Map(balanceRows.map(row => [row.accountId, row]))
  const known = list.filter(row => channelBalanceText(balanceMap.get(row.id), channel) !== '—')
  const total = known.reduce((sum, row) => sum + num(balanceMap.get(row.id)?.total), 0)
  const balanceOnly = ['loomy', 'raccoon'].includes(channel.id)
  const stamp = balances.data ? fmtTime(balances.data.at, { seconds: false }) : ''
  const pending = accounts.loading && !accounts.data || balances.loading && rows.length > 0
  const ready = !!balances.data && !!rows.length
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-overview-bar' },
      h('strong', null, channel.name + ' 额度'),
      stamp ? h('span', { className: 'wbx-overview-bar-stamp' }, '更新于 ' + stamp) : null,
      h('span', { className: 'wbx-row-end' }),
      rows.length > 1 ? h(ChannelSelect, { label: '全部账号', choices: rows.map(row => [row.id, row.nickname]), value: selected, onChange: setFilter }) : null,
      channel.claim ? h(Btn, { mini: true, onClick: () => onOpenTab('automation') }, '查看签到') : null,
      channel.id === 'loomy' ? h(Btn, { mini: true, selected: details, onClick: () => setDetails(!details) }, details ? '收起扣费设置' : '查看扣费设置') : null,
      channel.id === 'cline' && rows.length ? h(Btn, { mini: true, selected: details, onClick: () => setDetails(!details) }, details ? '收起订阅额度' : '查询订阅额度') : null,
      h(Btn, { mini: true, variant: 'primary', busy: pending, disabled: !rows.length, onClick: balances.refresh }, '刷新额度')),
    details && channel.id === 'loomy' ? h(LoomyCreditLock, { rpc: directory.rpc }) : null,
    details && channel.id === 'cline' && list.length ? h(ClineQuota, { rpc: directory.rpc, rows: list }) : null,
    balances.error ? h(ChannelReadError, { result: balances }) : null,
    pending && !ready ? h(Skeleton, null) : null,
    accounts.data && !rows.length ? h(Empty, null, '请先在账号页登录。') : null,
    ready ? h('div', { className: 'wbx-stats' },
      unit !== '%' ? h(Stat, { label: '剩余' + unit, value: known.length ? total.toLocaleString('zh-CN', { maximumFractionDigits: 6 }) : '—', tone: 'ok' }) : null,
      h(Stat, { label: '已读取账号', value: known.length + ' / ' + list.length }),
      h(Stat, { label: '暂未取到额度', value: list.length - known.length, tone: list.length !== known.length ? 'warn' : 'idle' })) : null,
    ready ? h('div', { className: 'wbx-grid' }, list.map(row => {
      const balance = balanceMap.get(row.id)
      const record = byId.get(row.id)
      const tier = record?.extra?.accountTier
      const value = channelBalanceText(balance, channel)
      return h(Card, { key: row.id, title: row.nickname,
        sub: tier?.label ? h(Chip, { title: str(tier.title) }, str(tier.label)) : null,
        side: h(Pill, { tone: row.enabled ? 'ok' : 'idle' }, row.enabled ? '已启用' : '已停用') },
        value === '—' ? h(Notice, { tone: 'warn' }, channelBalanceError(record?.error)) : null,
        value !== '—' && unit !== '%' ? h('div', { className: 'wbx-realm-foot' },
          h('span', { className: 'wbx-realm-k' }, '剩余'), h('strong', { className: 'wbx-realm-v' }, value)) : null,
        channel.id === 'cline' ? null : arr(balance?.packages).map((item, i) => h(ChannelBalancePackage, { key: i, item, unit, balanceOnly })))
    })) : null)
}

    // ===== src/client/07f-channels.js =====
// Each account provider has an independent panel and a dedicated login attempt.
const CHANNEL_ACCOUNT_PROVIDERS = [
  { id: 'lobsterai', name: 'LobsterAI', org: '有道', claim: true },
  { id: 'qoder', name: 'Qoder', org: '国际版', claim: true, checkin: true },
  { id: 'qodercn', name: 'Qoder 中国版', org: '阿里云', claim: true, checkin: true },
  { id: 'trae', name: 'TRAE', org: '字节跳动', claim: true, checkin: true },
  { id: 'cline', name: 'Cline', unit: '美元' },
  { id: 'loomy', name: 'Loomy', org: '科大讯飞', claim: true },
  { id: 'raccoon', name: 'Raccoon', org: '商汤' },
  { id: 'minimax', name: 'MiniMax Code', org: 'minimax.cn', claim: true, checkin: true },
  { id: 'minimaxintl', name: 'MiniMax Code 国际版', org: 'minimax.io', claim: true, checkin: true },
  { id: 'zcode', name: 'ZCode', org: '智谱', claim: true, unit: 'Token' },
  { id: 'gemini', name: 'Gemini', org: 'Google Code Assist', unit: '%' },
]

function channelTabs(channel) {
  const tabs = [
    { id: 'overview', label: '总览' },
    { id: 'accounts', label: '账号' },
    { id: 'models', label: '模型' },
    { id: 'usage', label: '用量' },
    { id: 'balances', label: '额度' },
  ]
  if (channel.claim) tabs.push({ id: 'automation', label: '自动化' })
  if (channel.id === 'gemini') tabs.push({ id: 'clients', label: '本机客户端' })
  return tabs
}

function getChannelRpc(ctx) {
  let connection
  try { connection = ctx?.connection } catch { /* optional DSH service */ }
  try { connection ??= ctx?.get?.('connection') } catch { /* not connected yet */ }
  return typeof connection?.rpc?.call === 'function' ? connection.rpc : null
}

// Only the directory reads counts across providers. Account, model, quota and
// login requests belong to the selected provider and are mounted on demand.
function useChannelDirectory(ctx) {
  const [transport, setTransport] = useState(() => getChannelRpc(ctx))
  useEffect(() => {
    const timer = setInterval(() => setTransport(getChannelRpc(ctx)), 2000)
    return () => clearInterval(timer)
  }, [ctx])
  const rpc = useCallback(async (method, payload, timeout = 60000) => {
    if (!transport || getChannelRpc(ctx) !== transport) throw new Error('渠道连接已断开，请重新连接。')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      const result = await transport.call('/api', 'workbuddy-channels', { method, payload }, controller.signal)
      if (getChannelRpc(ctx) !== transport) throw new Error()
      if (result?.ok === false) throw new Error()
      return result?.ok === true ? result.value : result
    } catch {
      throw new Error(controller.signal.aborted ? '渠道请求超时，请刷新后检查结果。' : '请求失败，请检查 DSH 渠道服务。')
    } finally {
      clearTimeout(timer)
    }
  }, [transport, ctx])
  const directory = useLoader(async () => {
    if (!transport) return {}
    const providers = CHANNEL_ACCOUNT_PROVIDERS.map(item => item.id)
    const result = await rpc('provider.status', { providers })
    if (!isObj(result?.statuses)) throw new Error('无法读取渠道状态。')
    return result.statuses
  }, [rpc], 0)
  return { ...directory, rpc, transport }
}

function ChannelAccountsModule({ channel, directory, attempts, accounts, rows, status, usage, balanceMap, onOpenTab }) {
  const provider = channel.id
  const { rpc, transport } = directory
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [zcodeProvider, setZcodeProvider] = useState('bigmodel')
  const [manualUrl, setManualUrl] = useState('')
  const [editing, setEditing] = useState(null)
  const [login, setLogin] = useState(() => {
    const saved = attempts.current.get(provider)
    return saved?.transport === transport ? saved : null
  })
  const mounted = useRef(true)
  const popup = useRef(null)
  const pending = useRef(false)
  const today = usage.data?.days?.[0]
  const byAccount = useMemo(() => new Map(channelUsageGroups(today ? [today] : [], false).map(item => [item.id, item])), [today])
  const canCancel = ['minimax', 'minimaxintl', 'trae'].includes(provider)
  const probeOnly = provider === 'loomy' || provider === 'zcode'
  const disabled = !!busy || !!login || !!accounts.error || !!editing
  const needle = query.trim().toLowerCase()
  const now = Date.now()
  const visible = rows.map((row, index) => ({
    ...row, index,
    expired: row.expiresAt > 0 && row.expiresAt <= now,
    limited: Object.entries(obj(row.modelRateLimits)).filter(([, until]) => until > now),
  })).filter(row => {
    if (filter === 'enabled' && !row.enabled) return false
    if (filter === 'disabled' && row.enabled) return false
    if (filter === 'refreshable' && !row.refreshable) return false
    if (filter === 'expired' && !row.expired) return false
    if (filter === 'limited' && !row.limited.length) return false
    return !needle || [row.id, row.nickname].some(value => value.toLowerCase().includes(needle))
  })
  const refreshTargets = visible.filter(row => probeOnly || row.refreshable)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      try { popup.current?.close() } catch { /* window already closed */ }
    }
  }, [])

  function refresh() {
    return Promise.all([directory.reload(), accounts.reload(), usage.reload()])
  }

  function finishLogin(tone, text) {
    if (attempts.current.get(provider) !== login) return
    attempts.current.delete(provider)
    if (!mounted.current) return
    setLogin(null)
    setManualUrl('')
    setMessage({ tone, text })
    void refresh()
  }

  useEffect(() => {
    if (!login || busy) return
    if (login.transport !== transport) {
      if (attempts.current.get(provider) === login) attempts.current.delete(provider)
      setLogin(null)
      setManualUrl('')
      setMessage({ tone: 'warn', text: '渠道连接已切换，请检查账号列表。' })
      return
    }
    let alive = true
    // The user may revisit this tab while the browser authorization page is starting.
    if (login.starting) {
      login.starting.then(next => {
        if (alive) setLogin(next)
      }, () => {
        if (!alive) return
        setLogin(null)
        setMessage({ tone: 'bad', text: '无法启动渠道登录，请重试。' })
      })
      return () => { alive = false }
    }
    let timer
    async function poll() {
      if (!alive || pending.current || attempts.current.get(provider) !== login) return
      if (Date.now() - login.startedAt >= 600000) {
        finishLogin('warn', '登录等待超时，请重新登录。')
        return
      }
      try {
        const result = await rpc('login.poll', { provider, accountId: login.accountId }, 30000)
        if (!alive || pending.current) return
        if (result?.done || result?.error) {
          if (result.success === true && !result.error) finishLogin('ok', '登录成功。')
          else finishLogin('bad', '登录未完成，请重新登录。')
          return
        }
      } catch {
        if (!alive || pending.current) return
        setMessage({ tone: 'warn', text: '暂时无法确认登录状态，正在重试。' })
      }
      timer = setTimeout(poll, 2500)
    }
    timer = setTimeout(poll, 2500)
    return () => { alive = false; clearTimeout(timer) }
  }, [login, busy, rpc, provider, transport])

  async function run(action, operation) {
    if (pending.current) return
    pending.current = true
    setBusy(action)
    setMessage(null)
    try {
      await operation()
    } catch (error) {
      if (mounted.current) setMessage({ tone: 'bad', text: errText(error) })
    } finally {
      pending.current = false
      if (mounted.current) setBusy('')
    }
  }

  async function startLogin() {
    const extra = provider === 'zcode' ? { zcodeProvider } : {}
    try {
      try {
        popup.current = window.open('about:blank', '_blank')
        if (popup.current) popup.current.opener = null
      } catch { popup.current = null }
      const attempt = { transport }
      attempt.starting = rpc('account.create', { provider, ...extra }, 90000).then(result => {
        if (typeof result?.accountId !== 'string' || !result.accountId) throw new Error('无法启动渠道登录。')
        const url = safeHubLink(result.loginUrl)
        if (result.loginUrl && !url) throw new Error('授权地址无效。')
        const next = { accountId: result.accountId, url, startedAt: Date.now(), transport }
        if (attempts.current.get(provider) === attempt) attempts.current.set(provider, next)
        return next
      })
      attempts.current.set(provider, attempt)
      let next
      try {
        next = await attempt.starting
      } catch (error) {
        if (attempts.current.get(provider) === attempt) attempts.current.delete(provider)
        throw error
      }
      if (!mounted.current) return
      setLogin(next)
      if (next.url && popup.current && !popup.current.closed) {
        try {
          popup.current.location.replace(next.url)
          popup.current = null
        } catch { /* the link remains available on the card */ }
      }
    } finally {
      try { popup.current?.close() } catch { /* best effort */ }
      popup.current = null
    }
  }

  async function cancelLogin() {
    if (canCancel) await rpc('login.cancel', { provider, accountId: login.accountId }, 30000)
    finishLogin('info', canCancel ? '已取消本次登录。' : '已停止等待，请关闭浏览器中的授权页。')
  }

  async function submitCallback() {
    await rpc('account.completeLogin', { accountId: login.accountId, url: manualUrl.trim() }, 30000)
    setManualUrl('')
    setMessage({ tone: 'info', text: '回调已提交，正在确认授权。' })
  }

  async function saveNickname() {
    const nickname = editing.nickname.trim()
    if (!nickname) return
    await rpc('account.update', { accountId: editing.id, patch: { nickname } })
    if (!mounted.current) return
    setEditing(null)
    await accounts.reload()
  }

  async function refreshVisible() {
    let failed = 0
    for (const row of refreshTargets) {
      if (!mounted.current) return
      try { await rpc('account.refresh', { accountId: row.id }, 90000) } catch { failed += 1 }
    }
    if (!mounted.current) return
    setMessage({ tone: failed ? 'warn' : 'ok', text: (probeOnly ? '检查' : '刷新') + '成功 ' + (refreshTargets.length - failed) + ' 个，失败 ' + failed + ' 个。' })
    await refresh()
  }

  function accountRow(account) {
    const { id, index, enabled, nickname } = account
    const expires = account.expiresAt ? fmtTime(account.expiresAt, { seconds: false }) : '—'
    const counter = byAccount.get(id)
    const balance = balanceMap.get(id)
    const limits = account.limited.map(([model, until]) => model + ' · ' + fmtTime(until, { seconds: false }) + ' 恢复')
    function change(method, payload) {
      void run(method + id, async () => {
        const result = await rpc(method, payload, 90000)
        if (!mounted.current) return
        if (method === 'account.test') {
          const latency = result?.ms ?? result?.latencyMs
          const model = result?.modelId ? ' · ' + result.modelId : ''
          const suffix = Number.isFinite(latency) ? ' · ' + Math.round(latency) + ' ms' : ''
          const reset = result?.resetTimeMs > Date.now() ? ' · 预计恢复于 ' + fmtTime(result.resetTimeMs, { seconds: false }) : ''
          const passed = result?.ok === true
          setMessage({ tone: passed ? 'ok' : 'bad', text: nickname + (passed ? ' 测试通过' : ' 测试未通过') + model + suffix + reset })
        } else {
          if (method === 'account.refresh') setMessage({ tone: 'ok', text: nickname + (probeOnly ? ' 凭据已检查。' : ' 凭据已刷新。') })
          await refresh()
        }
      })
    }
    function move(offset) {
      const orderedIds = rows.map(row => row.id)
      orderedIds.splice(index, 1)
      orderedIds.splice(index + offset, 0, id)
      change('account.reorder', { provider, orderedIds })
    }
    return h('tr', { key: id },
      h('td', { 'data-col': '优先级' }, h('div', { className: 'wbx-row' },
        h('strong', null, index + 1),
        rows.length > 1 ? h(Btn, { mini: true, disabled: disabled || !index, title: '上移 ' + nickname, onClick: () => move(-1) }, '上移') : null,
        rows.length > 1 ? h(Btn, { mini: true, disabled: disabled || index === rows.length - 1, title: '下移 ' + nickname, onClick: () => move(1) }, '下移') : null)),
      h('td', { 'data-col': '账号', title: nickname }, h('div', null,
        h('strong', null, nickname),
        account.refreshable ? h('div', { className: 'wbx-muted' }, '可刷新凭据') : null)),
      h('td', { 'data-col': '状态' }, h('div', { className: 'wbx-row' },
        h(Switch, { label: '启用 ' + nickname, checked: enabled, disabled,
          onChange: value => change('account.update', { accountId: id, patch: { enabled: value } }) }),
        h(Chip, { tone: enabled ? 'ok' : 'idle' }, enabled ? '已启用' : '已停用'),
        limits.length ? h(Chip, { tone: 'warn', title: limits.join('\n') }, limits.length + ' 个模型限额中') : null)),
      h('td', { 'data-col': '有效期' }, expires,
        account.expired ? h('div', null, h(Chip, { tone: 'warn' }, account.refreshable ? '已到期，可刷新' : '需重新登录')) : null),
      h('td', { 'data-col': '今日请求' }, today ? fmtInt(counter?.requests) : '—'),
      h('td', { 'data-col': '今日 Token' }, today ? channelTokenCount(counter || {}) : '—'),
      h('td', { 'data-col': '剩余额度' }, balance ? channelBalanceText(balance, channel) : '—'),
      h('td', { 'data-col': '操作' }, h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, disabled, busy: busy === 'account.test' + id, onClick: () => change('account.test', { accountId: id }) }, '测试'),
        probeOnly || account.refreshable ? h(Btn, { mini: true, disabled, busy: busy === 'account.refresh' + id,
          onClick: () => change('account.refresh', { accountId: id }) }, probeOnly ? '检查凭据' : '刷新凭据') : null,
        h(Btn, { mini: true, disabled, title: '修改 ' + nickname + ' 的备注', onClick: () => setEditing({ id, nickname }) }, '改名'),
        h(Btn, { mini: true, variant: 'danger', disabled, onClick: () => {
          if (window.confirm('确认删除「' + nickname + '」及其登录凭据？')) change('account.delete', { accountId: id })
        } }, '删除'))))
  }

  const columns = ['优先级', '账号', '状态', '有效期', '今日请求', '今日 Token', '剩余额度', '操作']
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-stats' },
      h(Stat, { label: '账号总数', value: accounts.data ? rows.length : '—' }),
      h(Stat, { label: '就绪账号', value: status.accounts?.enabled ?? '—', tone: 'ok' }),
      h(Stat, { label: '已停用', value: accounts.data ? rows.filter(row => !row.enabled).length : '—' }),
      h(Stat, { label: '可刷新凭据', value: accounts.data ? rows.filter(row => row.refreshable).length : '—' })),
    h(Card, { title: channel.name + ' 账号池', sub: channel.org,
      side: h(React.Fragment, null,
        status.closed ? h(Chip, { tone: 'warn' }, '渠道已停用') : null,
        h(Btn, { mini: true, busy: accounts.loading, disabled: !!busy, onClick: refresh }, '刷新'),
        h(Btn, { mini: true, disabled: !rows.length, onClick: () => onOpenTab('balances') }, '查看额度'),
        provider === 'zcode' ? h(ChannelSelect, { label: '选择登录站点', value: zcodeProvider,
          choices: [['bigmodel', 'BigModel'], ['zai', 'Z.ai']], onChange: value => setZcodeProvider(value || 'bigmodel') }) : null,
        h(Btn, { mini: true, variant: 'primary', busy: busy === 'login' || !!login?.starting, disabled,
          onClick: () => run('login', startLogin) }, '添加账号')) },
      message ? h(Notice, { tone: message.tone, onClose: () => setMessage(null) }, message.text) : null,
      editing ? h('form', { className: 'wbx-auto-sub', onSubmit: event => {
        event.preventDefault()
        if (!busy && !accounts.error) void run('rename', saveNickname)
      } },
        h(Field, { label: '账号备注', disabled: !!busy, value: editing.nickname,
          onChange: value => setEditing({ ...editing, nickname: value.slice(0, 120) }) }),
        h('div', { className: 'wbx-row' },
          h('button', { type: 'submit', className: 'wbx-btn wbx-btn--primary', disabled: !!busy || !!accounts.error || !editing.nickname.trim() }, '保存备注'),
          h(Btn, { disabled: !!busy, onClick: () => setEditing(null) }, '取消'))) : null,
      login?.accountId ? h('div', { className: 'wbx-auto-sub' },
        h('div', { className: 'wbx-row' },
          h('strong', { role: 'status' }, '等待授权…'),
          login.url ? h('a', { className: 'wbx-update-link', href: login.url, target: '_blank', rel: 'noopener noreferrer' }, '打开授权页') : null,
          h(Btn, { mini: true, busy: busy === 'cancel', disabled: !!busy, onClick: () => run('cancel', cancelLogin) }, '取消登录')),
        provider === 'gemini' ? h('div', { className: 'wbx-row' },
          h(Field, { type: 'password', value: manualUrl, label: '浏览器无法访问 localhost 时，可在此提交完整回调链接', onChange: setManualUrl }),
          h(Btn, { mini: true, disabled: !manualUrl.trim() || !!busy, onClick: () => run('callback', submitCallback) }, '提交回调')) : null) : null,
      rows.length ? h('div', { className: 'wbx-filter-bar' },
        h('input', { className: 'wbx-input wbx-filter-search', type: 'search', value: query, 'aria-label': '搜索账号',
          placeholder: '搜索账号名称或 ID', onChange: event => setQuery(event.target.value) }),
        h(ChannelSelect, { label: '全部状态', value: filter, choices: [['enabled', '已启用'], ['disabled', '已停用'], ['refreshable', '可刷新凭据'], ['expired', '已到期'], ['limited', '模型限额中']], onChange: setFilter }),
        h('span', { className: 'wbx-muted' }, visible.length + ' / ' + rows.length + ' 个账号'),
        h(Btn, { className: 'wbx-row-end', mini: true, disabled: disabled || !refreshTargets.length, busy: busy === 'refreshVisible',
          onClick: () => run('refreshVisible', refreshVisible) }, probeOnly ? '检查筛选内凭据' : '刷新筛选内凭据')) : null,
      accounts.loading && !accounts.data ? h(Skeleton, null) : null,
      visible.length ? h('div', { className: 'wbx-table-wrap' }, h('table', { className: 'wbx-table wbx-channel-accounts' },
        h('thead', null, h('tr', null, columns.map(label => h('th', { key: label }, label)))),
        h('tbody', null, visible.map(accountRow)))) : null,
      rows.length && !visible.length ? h(Empty, null, '没有匹配的账号。') : null,
      !login && accounts.data && !rows.length ? h(Empty, null, '尚未添加 ' + channel.name + ' 账号。') : null))
}

    // ===== src/client/07f-self-update.js =====
// ---------------------------------------------------------------------------
// Plugin self-update — updating the dsh-confluence-hub plugin package itself
// (distinct from the Python gateway update in 07a-updates.js).
//
// One shared browser store polls Host GET /plugin-update (purely local status,
// no GitHub requests from polling). It backs every surface:
//   - PluginUpdateCenter          the single shell-owned 插件更新 page for every service
//   - PluginSelfUpdateCard        inside PluginUpdateCenter and official detail section
//   - SelfUpdateOfficialBadge     plugins.detail.badge
//   - SelfUpdateOfficialAction    plugins.detail.actions
//   - SelfUpdateOfficialSection   plugins.detail.section
//   - Sidebar dot & header entry  in 08-shell.js
// ---------------------------------------------------------------------------

const SELF_UPDATE_PKG_NAME = 'dsh-confluence-hub'

const selfUpdateClientState = {
  status: null,
  error: '',
  loading: false,
  checking: false,
  acting: false,
}

const selfUpdateBus = {
  listeners: new Set(),
  timer: null,
  inflight: null,
  subscribers: 0,
  prevActive: false,
  onVisibility: null,
}

const selfUpdateReloadedJobs = new Set()

function selfUpdateEmit() {
  for (const fn of selfUpdateBus.listeners) {
    try { fn(selfUpdateClientState) } catch { /* listener unmounted */ }
  }
}

function selfUpdateMergeStatus(nextStatus) {
  if (nextStatus && typeof nextStatus === 'object') {
    selfUpdateClientState.status = nextStatus
  }
  selfUpdateEmit()
}

function selfUpdateIsJobActive(status) {
  const st = obj(status)
  if (st.jobActive === true) return true
  return Boolean(st.job && st.job.active === true)
}

/** Stable summary for the one global header entry, independent of the active channel. */
function selfUpdateEntryState(status) {
  const st = obj(status)
  const lc = obj(st.lastCheck)
  const latest = str(st.latestVersion || lc.latestVersion)
  const current = str(st.currentVersion)
  if (selfUpdateIsJobActive(st)) {
    return { state: 'active', text: '插件更新中…', tone: 'var(--wbx-warn)', title: '汇流中枢插件正在更新中，点击查看进度' }
  }
  if (st.updateAvailable === true) {
    return {
      state: 'available',
      text: '插件可更新' + (latest ? ' v' + latest : '') + ' →',
      tone: 'var(--wbx-warn)',
      title: '汇流中枢插件有新版本' + (latest ? ' ' + latest : '') + '，点击打开插件更新页',
    }
  }
  if (lc.ok === true) {
    return {
      state: 'current',
      text: '插件更新 · 已是最新',
      tone: 'var(--wbx-ok)',
      title: '汇流中枢插件已是最新版本' + (current ? ' v' + current : '') + '，点击查看插件更新',
    }
  }
  if (lc.ok === false) {
    return {
      state: 'error',
      text: '插件更新 · 检查失败',
      tone: 'var(--wbx-bad)',
      title: '上次检查插件更新失败' + (str(lc.error) ? '：' + str(lc.error) : '') + '，点击打开插件更新页重试',
    }
  }
  return { state: 'idle', text: '插件更新', tone: 'var(--wbx-idle)', title: '打开汇流中枢插件更新页：检查并更新插件本体' }
}

function selfUpdateClearTimer() {
  if (selfUpdateBus.timer) {
    clearTimeout(selfUpdateBus.timer)
    selfUpdateBus.timer = null
  }
}

function selfUpdateSchedule() {
  selfUpdateClearTimer()
  if (selfUpdateBus.subscribers <= 0) return
  const st = selfUpdateClientState.status
  let delay = 45000
  if (selfUpdateIsJobActive(st) || selfUpdateClientState.checking || (st && st.checking)) delay = 1500
  else if (st && st.updateAvailable) delay = 60000
  selfUpdateBus.timer = setTimeout(() => {
    selfUpdateBus.timer = null
    void selfUpdateFetchStatus().catch(() => {})
  }, delay)
}

async function selfUpdateFetchStatus() {
  if (selfUpdateBus.inflight) return selfUpdateBus.inflight
  selfUpdateClientState.loading = true
  selfUpdateEmit()
  selfUpdateBus.inflight = (async () => {
    try {
      const res = await hostFetch('/plugin-update', { headers: { Accept: 'application/json' } })
      const data = obj(res.data)
      const st = data.selfUpdate
      if (data.ok !== false && st && typeof st === 'object') {
        const wasActive = selfUpdateBus.prevActive
        const nowActive = selfUpdateIsJobActive(st)
        selfUpdateBus.prevActive = nowActive
        selfUpdateClientState.status = st
        selfUpdateClientState.error = ''
        // When a watched update finishes cleanly and just completed, load the
        // freshly served client bundle once so the UI matches the new host code.
        const job = obj(st.job)
        if (wasActive && !nowActive && job.stage === 'done' && job.id
            && job.finishedAt && Date.now() - Number(job.finishedAt) < 120000
            && !selfUpdateReloadedJobs.has(job.id)) {
          selfUpdateReloadedJobs.add(job.id)
          setTimeout(() => {
            try { window.location.reload() } catch { /* ignore */ }
          }, 2200)
        }
      } else {
        selfUpdateClientState.error = str(data.error) || '读取插件更新状态失败'
      }
    } catch (error) {
      selfUpdateClientState.error = errText(error)
    } finally {
      selfUpdateClientState.loading = false
      selfUpdateBus.inflight = null
      selfUpdateEmit()
      selfUpdateSchedule()
    }
  })()
  return selfUpdateBus.inflight
}

function selfUpdateAttachSubscriber() {
  selfUpdateBus.subscribers += 1
  if (selfUpdateBus.subscribers === 1) {
    void selfUpdateFetchStatus().catch(() => {})
    if (typeof document !== 'undefined' && !selfUpdateBus.onVisibility) {
      selfUpdateBus.onVisibility = () => {
        if (document.visibilityState === 'visible') void selfUpdateFetchStatus().catch(() => {})
      }
      document.addEventListener('visibilitychange', selfUpdateBus.onVisibility)
    }
  } else {
    selfUpdateSchedule()
  }
  return () => {
    selfUpdateBus.subscribers = Math.max(0, selfUpdateBus.subscribers - 1)
    if (selfUpdateBus.subscribers === 0) {
      selfUpdateClearTimer()
      if (selfUpdateBus.onVisibility && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', selfUpdateBus.onVisibility)
        selfUpdateBus.onVisibility = null
      }
    }
  }
}

function useSelfUpdate() {
  const [snap, setSnap] = useState(selfUpdateClientState)
  useEffect(() => {
    const listener = next => setSnap(Object.assign({}, next))
    selfUpdateBus.listeners.add(listener)
    setSnap(Object.assign({}, selfUpdateClientState))
    const detach = selfUpdateAttachSubscriber()
    return () => {
      selfUpdateBus.listeners.delete(listener)
      detach()
    }
  }, [])
  return {
    status: snap.status,
    error: snap.error,
    loading: snap.loading,
    checking: snap.checking || Boolean(snap.status && snap.status.checking),
    acting: snap.acting,
    reload: selfUpdateFetchStatus,
    checkNow: selfUpdateRunCheck,
    install: selfUpdateRunInstall,
    saveAutoCheck: selfUpdateSaveAutoCheck,
    subscribeMarket: selfUpdateSubscribeMarket,
  }
}

async function selfUpdateRunCheck() {
  if (selfUpdateClientState.checking) return { ok: false, error: '正在检查中' }
  selfUpdateClientState.checking = true
  selfUpdateEmit()
  try {
    const res = await postJson('/plugin-update/check', { force: true })
    const data = obj(res.data)
    selfUpdateMergeStatus(data.selfUpdate)
    const check = obj(data.check)
    return {
      ok: data.ok !== false && check.ok !== false,
      error: str(check.error || data.error || ''),
      check,
      selfUpdate: obj(data.selfUpdate),
    }
  } catch (error) {
    return { ok: false, error: errText(error) }
  } finally {
    selfUpdateClientState.checking = false
    selfUpdateEmit()
    selfUpdateSchedule()
  }
}

async function selfUpdateRunInstall(method, allowSameVersion) {
  if (selfUpdateClientState.acting) return { ok: false, error: '操作正在提交，请稍候' }
  selfUpdateClientState.acting = true
  selfUpdateEmit()
  try {
    const res = await postJson('/plugin-update/install', {
      method: str(method) || 'auto',
      allowSameVersion: allowSameVersion === true,
    })
    const data = obj(res.data)
    selfUpdateMergeStatus(data.selfUpdate)
    const started = data.ok === true && data.started === true
    if (started) selfUpdateBus.prevActive = true
    return {
      ok: started,
      error: str(data.error || ''),
      code: str(data.code || ''),
    }
  } catch (error) {
    return { ok: false, error: errText(error) }
  } finally {
    selfUpdateClientState.acting = false
    selfUpdateEmit()
    selfUpdateSchedule()
  }
}

async function selfUpdateSaveAutoCheck(autoCheck) {
  const res = await postJson('/plugin-update/preferences', { autoCheck: autoCheck === true })
  const data = obj(res.data)
  selfUpdateMergeStatus(data.selfUpdate)
  return data
}

async function selfUpdateSubscribeMarket() {
  const res = await postJson('/plugin-update/market', {})
  const data = obj(res.data)
  selfUpdateMergeStatus(data.selfUpdate)
  const market = obj(data.market)
  return {
    ok: market.ok === true,
    error: str(market.error || data.error || ''),
    added: market.added === true,
    already: market.already === true,
  }
}

function selfUpdateSafeUrl(value) {
  const text = str(value).trim()
  if (/^https:\/\/([a-z0-9-]+\.)*(github\.com|githubusercontent\.com)(\/|$)/i.test(text)) return text
  return ''
}

function selfUpdateTheme() {
  try {
    const bodyBg = window.getComputedStyle(document.body).backgroundColor || ''
    const m = bodyBg.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i)
    if (m) {
      const lum = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])
      return lum < 128 ? 'dark' : 'light'
    }
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark'
  } catch { /* fallback light */ }
  return 'light'
}

function selfUpdateStageLabel(stage) {
  const map = {
    queued: '排队中',
    removing: '正在卸载旧版本插件',
    installing: '正在安装新版本插件',
    restoring: '安装未成功，正在自动回滚',
    done: '插件更新完成',
    failed: '插件更新失败',
  }
  return map[str(stage)] || str(stage) || '处理中'
}

function selfUpdateStepLabel(step) {
  const map = {
    preparing: '准备安装包与依赖信息',
    'remove-old': '移除旧版本插件包（不影响账号与配置）',
    'install-new': '安装新版本插件包',
    'install-replace': '替换插件包文件',
    'native-update': '通过官方插件管理器更新 Git 源',
    'restore-old': '恢复原版本插件包',
    'recover-interrupted': '恢复上次中断的安装',
    'final-rescue': '恢复插件依赖记录',
  }
  return map[str(step)] || str(step)
}

function selfUpdateAttemptStatusText(status) {
  const map = { active: '进行中', pending: '待尝试', ok: '成功', failed: '未成功', skipped: '已跳过' }
  return map[str(status)] || str(status) || ''
}

function selfUpdateFmtTime(value) {
  const raw = str(value)
  if (!raw) return ''
  try {
    const d = new Date(raw)
    if (Number.isNaN(d.getTime())) return raw
    return d.toLocaleString()
  } catch {
    return raw
  }
}

function selfUpdateIsSubjectPlugin(props) {
  const subject = obj(props && props.subject)
  const pkg = obj(subject.pkg)
  const row = obj(subject.row)
  return pkg.name === SELF_UPDATE_PKG_NAME || row.moduleName === SELF_UPDATE_PKG_NAME
}

function selfUpdateOfficialButtonStyle(primary) {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 30,
    padding: '0 12px',
    borderRadius: 'var(--dsw-radius-md, 6px)',
    fontSize: 12.5,
    fontWeight: 500,
    lineHeight: 1.4,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    border: primary ? '0.5px solid transparent' : '0.5px solid var(--dsw-alias-border-l4, #d0d5dd)',
    background: primary ? 'var(--dsw-alias-button-primary-fill, #4f46e5)' : 'var(--dsw-alias-bg-layer-2, #ffffff)',
    color: primary ? 'var(--dsw-alias-label-primary-foreground, #ffffff)' : 'var(--dsw-alias-label-primary, #111111)',
  }
}

// ---------------------------------------------------------------------------
// Full self-update card (used in PluginUpdateCenter and official plugins.detail.section)
// ---------------------------------------------------------------------------
function PluginSelfUpdateCard(props) {
  const p = props || {}
  const su = useSelfUpdate()
  const st = obj(su.status)
  const lc = obj(st.lastCheck)
  const job = obj(st.job)
  const market = obj(st.market)
  const [notice, setNotice] = useState(null)
  const [confirmKind, setConfirmKind] = useState('')
  const [method, setMethod] = useState('auto')
  const [marketBusy, setMarketBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const currentVersion = str(st.currentVersion)
  const latestVersion = str(lc.latestVersion || st.latestVersion)
  const jobActive = selfUpdateIsJobActive(st)
  const updateAvailable = st.updateAvailable === true
  const targetVersion = latestVersion || currentVersion
  const hasJobDone = job.stage === 'done'
  const hasJobFailed = job.stage === 'failed'
  const theme = selfUpdateTheme()
  const releaseHref = selfUpdateSafeUrl(lc.releaseUrl || st.releaseUrlBase)
  const attempts = arr(job.attempts)

  useEffect(() => {
    if (!jobActive && confirmKind === 'install' && updateAvailable === false && currentVersion === str(job.toVersion)) {
      setConfirmKind('')
    }
  }, [jobActive, updateAvailable, currentVersion, job.toVersion, confirmKind])

  async function doCheck() {
    setNotice(null)
    const r = await su.checkNow()
    if (!r.ok) {
      setNotice({ tone: 'warn', text: r.error || '检查插件更新失败，请稍后重试。' })
      return
    }
    const stNext = obj(r.selfUpdate)
    const remoteV = str(stNext.latestVersion || obj(stNext.lastCheck).latestVersion)
    if (stNext.updateAvailable) {
      setNotice({ tone: 'ok', text: '发现新版本' + (remoteV ? ' v' + remoteV : '') + '，点击下方「一键更新」即可升级。' })
    } else {
      setNotice({ tone: 'ok', text: '检查完成：当前已是最新版本' + (currentVersion ? ' v' + currentVersion : '') + '。' })
    }
  }

  async function doInstall(kind, allowSame) {
    setNotice(null)
    setConfirmKind('')
    const r = await su.install(kind || method, allowSame)
    if (!r.ok) {
      setNotice({ tone: 'bad', text: '无法启动插件更新：' + (r.error || r.code || '未知原因') })
    } else {
      setNotice({ tone: 'info', text: '已开始更新插件，进度见下方任务状态；更新过程中插件会自动重载。' })
    }
  }

  async function doAutoCheck(checked) {
    setNotice(null)
    try {
      await su.saveAutoCheck(checked)
    } catch (error) {
      setNotice({ tone: 'bad', text: '保存自动检查设置失败：' + errText(error) })
    }
  }

  async function doSubscribeMarket() {
    setMarketBusy(true)
    setNotice(null)
    try {
      const r = await su.subscribeMarket()
      if (!r.ok) setNotice({ tone: 'warn', text: r.error || '订阅官方索引未成功' })
      else setNotice({ tone: 'ok', text: r.already ? '已在官方「发现」页索引列表中。' : '已加入官方「发现」页插件索引，可在「设置 → 插件 → 发现」中查看。' })
    } catch (error) {
      setNotice({ tone: 'bad', text: '加入官方索引失败：' + errText(error) })
    } finally {
      setMarketBusy(false)
    }
  }

  async function copyIndexUrl() {
    const url = str(st.indexUrl)
    if (!url) return
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(url)
      else throw new Error('clipboard unavailable')
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setNotice({ tone: 'info', text: '索引地址：' + url })
    }
  }

  const pillTone = jobActive ? 'accent' : updateAvailable ? 'warn' : (lc.ok === true ? 'ok' : (lc.ok === false ? 'warn' : 'idle'))
  const pillText = jobActive ? '更新进行中' : updateAvailable ? ('可更新 v' + (latestVersion || targetVersion)) : (lc.ok === true ? '已是最新' : (lc.ok === false ? '检查失败' : '尚未检查'))
  const notesText = str(lc.notes)
  const publishedText = selfUpdateFmtTime(lc.publishedAt)

  const migrateConfirmLabel = '确认切换并安装 v' + (latestVersion || currentVersion || '最新')
  const migrateIdleLabel = '切换为 GitHub 在线托管源'
  const migrateHintConfirm = '将从 GitHub 下载最新安装包覆盖当前在线源（本地源码目录保留不删）。确认后插件会自动重载，之后可在「设置 → 插件」或本卡片一键更新后续版本。'
  const migrateHintIdle = '点上方按钮即可立即拉取 GitHub 最新版本。当前是本地目录链接（link）安装：如果你在本机开发调试源码，可保留 link 模式只点「立即检查」；点「切换为 GitHub 在线托管源」则会切换成与普通用户一致的在线安装（本地源码目录不会被删除）。'
  const migrateBox = (!jobActive && !updateAvailable && st.canMigrateSource && st.removable !== false)
    ? h('div', { style: { padding: '10px 12px', borderRadius: 8, border: '1px solid var(--wbx-border)' } },
        h('div', { className: 'wbx-stack', style: { gap: 8 } },
          h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
            confirmKind === 'migrate'
              ? h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 8 } },
                  h(Btn, { variant: 'primary', busy: su.acting, onClick: () => doInstall('auto', true) }, migrateConfirmLabel),
                  h(Btn, { variant: 'quiet', disabled: su.acting, onClick: () => setConfirmKind('') }, '取消'))
              : h(Btn, { variant: 'primary', disabled: jobActive, onClick: () => { setNotice(null); setConfirmKind('migrate') } }, migrateIdleLabel),
            h(Btn, { variant: 'quiet', busy: su.checking, disabled: jobActive, onClick: doCheck }, '立即检查 GitHub 更新')),
          h('p', { className: 'wbx-muted', style: { margin: 0, fontSize: 12 } }, confirmKind === 'migrate' ? migrateHintConfirm : migrateHintIdle)))
    : null

  return h('div', {
    className: 'wbx-root',
    'data-wbx-theme': theme,
    'data-self-update-card': '1',
    style: { color: 'var(--wbx-text)', background: 'transparent', fontSize: 13, lineHeight: 1.55 },
  },
    h(Style, null),
    h(Card, {
      title: '汇流中枢插件本体更新',
      sub: 'GitHub · ' + str(st.repo || 'scyolo/Plugins'),
      side: h('div', { className: 'wbx-row' },
        h(Pill, { tone: pillTone }, pillText),
        h(Btn, { mini: true, variant: 'quiet', busy: su.checking, disabled: jobActive, onClick: doCheck }, '检查更新')),
    },
      h('div', { className: 'wbx-stack', style: { gap: 10 } },
        notice ? h(Notice, { tone: notice.tone, onClose: () => setNotice(null) }, notice.text) : null,
        su.error ? h(Notice, { tone: 'warn' }, '状态连接提示：' + su.error + '（正在自动重连）') : null,

        h(VersionPair, {
          currentLabel: '当前插件版本',
          current: currentVersion || '—',
          currentTone: 'idle',
          next: latestVersion || '',
          nextLabel: 'GitHub 最新版本',
          nextTone: updateAvailable ? 'warn' : 'accent',
          nextTitle: publishedText ? ('发布于 ' + publishedText) : undefined,
        }),

        h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 8 } },
          h('span', { className: 'wbx-muted' }, '安装方式：' + str(st.installLabel || st.installKind || '未知')),
          st.canMigrateSource ? h(Chip, { tone: 'info' }, '本地链接模式') : null,
          lc.shortCommit ? h('span', { className: 'wbx-muted' }, '远端提交 ' + str(lc.shortCommit)) : null),

        migrateBox,

        jobActive
          ? h('div', { className: 'wbx-stack' },
              h(Notice, { tone: 'info' },
                selfUpdateStageLabel(job.stage) + ' · v' + str(job.fromVersion) + ' → v' + str(job.toVersion)
                + (selfUpdateStepLabel(job.step) ? ('（' + selfUpdateStepLabel(job.step) + '）') : '')),
              h('p', { className: 'wbx-muted', style: { margin: 0 } },
                '正在替换插件并重新加载界面，面板短暂断开或按钮暂时无响应属于正常现象，请勿关闭或重复点击。若新版本安装失败会自动回滚到原版本。'),
              attempts.length > 0
                ? h('div', { className: 'wbx-muted', style: { fontSize: 12 } },
                    attempts.map((a, i) => h('div', { key: String(obj(a).index === undefined ? i : a.index) },
                      '方式 ' + (num(obj(a).index) + 1) + '：' + (a.specKind === 'tarball' ? 'Release 安装包 (.tgz)' : 'Git 固定提交') + ' — ' + selfUpdateAttemptStatusText(a.status))))
                : null)
          : null,

        !jobActive && hasJobDone
          ? h(Notice, { tone: 'ok' },
              h('div', { className: 'wbx-stack' },
                h('div', null, str(job.message) || ('插件已更新到 v' + str(job.toVersion || currentVersion) + '。')),
                h('div', { className: 'wbx-row' },
                  h(Btn, { mini: true, variant: 'primary', onClick: () => { try { window.location.reload() } catch {} } }, '刷新页面加载新版界面'),
                  h('span', { className: 'wbx-muted' }, '账号、令牌与配置保存在数据目录，不受插件更新影响。'))))
          : null,

        !jobActive && hasJobFailed
          ? h('div', { className: 'wbx-stack' },
              h(Notice, { tone: 'bad' },
                (job.message ? (str(job.message) + ' ') : '') + (job.error ? str(job.error) : '插件更新未完成')
                + (job.restored === true ? '（已自动回滚到原版本，当前仍可正常使用。）' : '')),
              job.diagnostic
                ? h('details', null,
                    h('summary', { className: 'wbx-muted', style: { cursor: 'pointer', fontSize: 12 } }, '查看失败诊断详情'),
                    h('pre', { className: 'wbx-update-notes', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 200, overflow: 'auto' } }, str(job.diagnostic)))
                : null)
          : null,

        lc.ok === false && lc.error
          ? h(Notice, { tone: 'warn' },
              h('div', { className: 'wbx-stack', style: { gap: 6 } },
                h('div', null, '上次检查更新未获取到远端版本：' + str(lc.error)),
                h('div', { className: 'wbx-row', style: { gap: 8 } },
                  h(Btn, { mini: true, variant: 'quiet', busy: su.checking, onClick: doCheck }, '重新检查更新'))))
          : null,

        !jobActive && updateAvailable
          ? h('div', { className: 'wbx-stack' },
              h('p', { className: 'wbx-update-headline', style: { margin: 0 } },
                st.commitNewer
                  ? ('同一版本号下有新的提交 ' + str(lc.shortCommit) + '，可点击更新同步到最新代码。')
                  : ('发现新版本 v' + latestVersion + '（当前 v' + (currentVersion || '?') + '），点击下方按钮即可直接更新。')),
              notesText
                ? h('pre', { className: 'wbx-update-notes', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 220, overflow: 'auto' } }, notesText.slice(0, 3000))
                : null,
              h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 10 } },
                releaseHref ? h('a', { className: 'wbx-update-link', href: releaseHref, target: '_blank', rel: 'noreferrer' }, '查看 GitHub 发布页 ↗') : null,
                publishedText ? h('span', { className: 'wbx-muted' }, '发布于 ' + publishedText) : null),
              confirmKind === 'install'
                ? h(Notice, { tone: 'info' },
                    h('div', { className: 'wbx-stack' },
                      h('div', null, '确认将汇流中枢插件从 v' + currentVersion + ' 更新到 v' + targetVersion + ' 吗？更新会自动下载并替换插件、保留全部账号与配置；失败自动回滚。'),
                      h('div', { className: 'wbx-row' },
                        h(Btn, { mini: true, variant: 'primary', busy: su.acting, onClick: () => doInstall(method, st.commitNewer === true) }, st.commitNewer && !st.versionNewer ? '确认更新到最新提交' : '确认更新到 v' + targetVersion),
                        h(Btn, { mini: true, variant: 'quiet', disabled: su.acting, onClick: () => setConfirmKind('') }, '取消'))))
                : h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 8 } },
                    h(Btn, {
                      variant: 'primary',
                      disabled: jobActive || st.removable === false,
                      onClick: () => { setNotice(null); setConfirmKind('install') },
                    }, st.commitNewer && !st.versionNewer ? '更新到最新提交' : ('一键更新到 v' + targetVersion)),
                    h('select', {
                      className: 'wbx-select wbx-select--mini',
                      value: method,
                      'aria-label': '更新安装源方式',
                      onChange: e => setMethod(e.target.value),
                    },
                      h('option', { value: 'auto' }, '自动（优先 Release 包）'),
                      h('option', { value: 'tarball' }, 'Release 安装包 (.tgz)'),
                      h('option', { value: 'git' }, 'Git 固定提交源')),
                    st.nativeUpdatable ? h(Chip, { tone: 'ok' }, '支持官方源更新') : null),
              st.removable === false
                ? h(Notice, { tone: 'warn' }, '当前安装方式被插件管理器标记为不可移除，请在官方插件管理页面手动更新。')
                : null)
          : null,

        !jobActive && !updateAvailable
          ? h('p', { className: 'wbx-muted', style: { margin: 0 } },
              lc.ok === true
                ? '当前已是最新版本 v' + currentVersion + (st.canMigrateSource ? '（本地 link 模式）' : '') + '。' + (lc.checkedAt ? (' 上次检查：' + selfUpdateFmtTime(lc.checkedAt)) : '')
                : '点击「立即检查 GitHub 更新」可重新查询最新版本；查询成功后如有新版本会自动显示「一键更新」按钮。')
          : null,

        h('div', { style: { borderTop: '1px solid var(--wbx-border)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 8 } },
          h(SwitchLine, { checked: st.autoCheck !== false, onChange: doAutoCheck }, '自动检查插件更新（启动后及每 6 小时检查一次 GitHub，只提示不自动安装）'),
          market.available
            ? h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 8 } },
                market.officialSubscribed
                  ? h(Chip, { tone: 'ok' }, '已加入官方「发现」页索引')
                  : h(Btn, { mini: true, variant: 'quiet', busy: marketBusy, onClick: doSubscribeMarket }, '加入官方「发现」页索引'),
                h('span', { className: 'wbx-muted', style: { fontSize: 12 } }, '也可在 DSH「设置 → 插件 → 发现」中浏览与更新本插件'))
            : null,
          !p.compact
            ? h('div', { className: 'wbx-row', style: { flexWrap: 'wrap', gap: 6 } },
                h('span', { className: 'wbx-muted', style: { fontSize: 11.5 } }, '更新索引：' + str(st.indexUrl || '')),
                st.indexUrl ? h('button', {
                  type: 'button',
                  className: 'wbx-link-btn',
                  style: { fontSize: 11.5, background: 'none', border: 'none', padding: 0, cursor: 'pointer' },
                  onClick: copyIndexUrl,
                }, copied ? '已复制' : '复制') : null)
            : null),
      )),
  )
}

// ---------------------------------------------------------------------------
// The one shell-owned plugin update page. It is shared by every channel, because
// all of them run the same dsh-confluence-hub package. Channel update tabs only
// cover their own runtime (WorkBuddy gateway / CodeArts runtime).
// ---------------------------------------------------------------------------
function PluginUpdateCenter(props) {
  const p = props || {}
  return h('div', { className: 'wbx-stack', 'data-plugin-update-center': '1' },
    h('div', { className: 'wbx-page-head' },
      h('div', { className: 'wbx-page-head-text' },
        h('h2', { className: 'wbx-page-title' }, '插件更新'),
        h('p', { className: 'wbx-page-sub' }, '汇流中枢插件本体在所有渠道中共用同一份安装：在这里检查并更新一次，WorkBuddy、CodeArts 与各模型渠道都会一起生效。')),
      h('div', { className: 'wbx-row' },
        h(Btn, { mini: true, variant: 'quiet', onClick: () => { if (typeof p.onBack === 'function') p.onBack() } }, '← 返回'))),
    h(PluginSelfUpdateCard, null),
  )
}

// ---------------------------------------------------------------------------
// Official DSH Plugin Manager detail slots (subject filter).
// ---------------------------------------------------------------------------
function SelfUpdateOfficialBadge(props) {
  const su = useSelfUpdate()
  if (!selfUpdateIsSubjectPlugin(props)) return null
  const st = obj(su.status)
  const jobActive = selfUpdateIsJobActive(st)
  if (!jobActive && !st.updateAvailable) return null
  const latest = str(st.latestVersion || obj(st.lastCheck).latestVersion)
  return h('span', {
    title: jobActive ? '汇流中枢插件正在更新中' : (st.commitNewer && !st.versionNewer ? '有新代码提交，可一键同步更新' : ('发现新版本 ' + latest + '，可在右侧按钮或下方区块一键更新')),
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 4,
      padding: '1px 8px',
      borderRadius: 999,
      fontSize: 11.5,
      fontWeight: 600,
      lineHeight: '18px',
      verticalAlign: 'middle',
      background: jobActive ? 'color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent)' : 'var(--dsw-alias-state-warn-tertiary)',
      color: jobActive ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary))',
    },
  }, jobActive ? '插件更新中…' : (st.commitNewer && !st.versionNewer ? '插件代码有更新' : ('插件可更新 v' + (latest || ''))))
}

function SelfUpdateOfficialAction(props) {
  const su = useSelfUpdate()
  const [confirm, setConfirm] = useState(false)
  const [localErr, setLocalErr] = useState('')
  if (!selfUpdateIsSubjectPlugin(props)) return null
  const st = obj(su.status)
  const jobActive = selfUpdateIsJobActive(st)
  const updateAvailable = st.updateAvailable === true
  const latest = str(st.latestVersion || obj(st.lastCheck).latestVersion)

  async function doInstallNow() {
    setLocalErr('')
    setConfirm(false)
    const r = await su.install('auto', st.commitNewer === true)
    if (!r.ok) setLocalErr(r.error || '启动更新失败')
  }

  async function doCheckNow() {
    setLocalErr('')
    const r = await su.checkNow()
    if (!r.ok) setLocalErr(r.error || '检查失败')
  }

  const wrapStyle = { display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }
  const errStyle = { fontSize: 12, color: 'var(--dsw-alias-state-error-primary, #d92d20)', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

  if (jobActive) {
    return h('div', { style: wrapStyle },
      h('button', { type: 'button', disabled: true, style: Object.assign({}, selfUpdateOfficialButtonStyle(false), { opacity: 0.6, cursor: 'default' }) }, '插件更新中…'))
  }
  if (confirm && updateAvailable) {
    return h('div', { style: wrapStyle },
      h('button', { type: 'button', disabled: su.acting, style: selfUpdateOfficialButtonStyle(true), onClick: doInstallNow }, st.commitNewer && !st.versionNewer ? '确认同步最新代码' : '确认更新到 v' + latest),
      h('button', { type: 'button', disabled: su.acting, style: selfUpdateOfficialButtonStyle(false), onClick: () => setConfirm(false) }, '取消'))
  }
  return h('div', { style: wrapStyle },
    updateAvailable
      ? h('button', {
          type: 'button',
          disabled: st.removable === false,
          style: Object.assign({}, selfUpdateOfficialButtonStyle(true), st.removable === false ? { opacity: 0.5, cursor: 'not-allowed' } : {}),
          title: '将汇流中枢插件从 v' + str(st.currentVersion) + ' 更新到 v' + latest,
          onClick: () => { setLocalErr(''); setConfirm(true) },
        }, st.commitNewer && !st.versionNewer ? '更新插件到最新代码' : ('更新插件到 v' + latest))
      : h('button', {
          type: 'button',
          disabled: su.checking,
          style: Object.assign({}, selfUpdateOfficialButtonStyle(false), su.checking ? { opacity: 0.6 } : {}),
          title: '检查汇流中枢插件是否有新版本',
          onClick: doCheckNow,
        }, su.checking ? '检查中…' : (st.currentVersion ? ('插件 v' + str(st.currentVersion) + ' · 检查更新') : '检查插件更新')),
    updateAvailable
      ? h('button', {
          type: 'button',
          disabled: su.checking,
          style: selfUpdateOfficialButtonStyle(false),
          onClick: doCheckNow,
        }, '重新检查')
      : null,
    localErr ? h('span', { style: errStyle, title: localErr }, localErr) : null)
}

function SelfUpdateOfficialSection(props) {
  if (!selfUpdateIsSubjectPlugin(props)) return null
  return h('div', { style: { marginTop: 12, marginBottom: 4 } }, h(PluginSelfUpdateCard, { compact: false }))
}

function registerSelfUpdateSlots(ctx) {
  const items = [
    { name: 'plugins.detail.badge', id: 'confluence-hub.self-update-badge', order: 20, component: SelfUpdateOfficialBadge },
    { name: 'plugins.detail.actions', id: 'confluence-hub.self-update-action', order: 20, component: SelfUpdateOfficialAction },
    { name: 'plugins.detail.section', id: 'confluence-hub.self-update-section', order: 20, component: SelfUpdateOfficialSection },
  ]
  for (const item of items) {
    try {
      ctx.slots.inject(item.name, () => ctx.slots.register(
        { name: item.name, id: item.id, order: item.order },
        item.component,
      ))
    } catch { /* older host without this detail slot */ }
  }
}

    // ===== src/client/07f-usage.js =====
// The request ring holds at most 500 entries across all channels. Only the
// persisted UTC+8 day buckets can answer per-provider totals over time.
const CHANNEL_COUNTERS = ['requests', 'reportedRequests', 'errors', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']

function channelDay(ms) {
  return new Date(ms + 8 * 3600000).toISOString().slice(0, 10)
}

function sumChannelCounters(rows) {
  const totals = {}
  for (const field of CHANNEL_COUNTERS) {
    totals[field] = rows.reduce((sum, row) => sum + num(row[field]), 0)
  }
  return totals
}

function channelUsageDays(history, provider, now) {
  const days = new Map(history.map(item => [item.day, item]))
  return Array.from({ length: 30 }, (_, offset) => {
    const day = channelDay(now - offset * 86400000)
    const providers = arr(days.get(day)?.channels).flatMap(group => arr(group.providers).filter(item => item.provider === provider))
    const accounts = providers.flatMap(item => arr(item.accounts))
    return { day, accounts, totals: sumChannelCounters(providers.map(item => obj(item.totals))) }
  })
}

function useChannelUsage(rpc, provider, tab) {
  const enabled = ['overview', 'accounts', 'usage'].includes(tab)
  return useLoader(async () => {
    const [history, current] = await Promise.allSettled([
      rpc('usage.tokenLedgerHistory', { sinceDays: 30 }),
      rpc('usage.tokenLedger', { limit: 500 }),
    ])
    const dayRows = history.value?.history
    const entries = current.value?.snapshot?.entries
    if (!Array.isArray(dayRows) && !Array.isArray(entries)) throw new Error('渠道用量读取失败。')
    return {
      days: Array.isArray(dayRows) ? channelUsageDays(dayRows, provider, Date.now()) : null,
      entries: Array.isArray(entries) ? entries.filter(item => item?.provider === provider) : null,
    }
  }, [rpc, provider], 30000, enabled)
}

function channelUsageGroups(days, byModel) {
  const groups = new Map()
  function add(id, totals) {
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(totals)
  }
  for (const day of days) {
    for (const account of day.accounts) {
      if (byModel) {
        for (const model of arr(account.models)) add(model.model, model)
      } else add(account.accountId, obj(account.totals))
    }
  }
  return Array.from(groups, ([id, counters]) => ({ id, ...sumChannelCounters(counters) }))
    .sort((a, b) => b.inputTokens + b.outputTokens - a.inputTokens - a.outputTokens)
}

function channelTokenCount(row) {
  if (row.usageReported === false || (row.reportedRequests === 0 && row.requests > 0)) return '—'
  return fmtCompact(num(row.inputTokens) + num(row.outputTokens))
}

function ChannelUsage({ usage, names, channel, directory }) {
  const [range, setRange] = useState(7)
  const [upstream, setUpstream] = useState(false)
  const [selected, setSelected] = useState('')
  const accountId = names.has(selected) ? selected : names.keys().next().value
  const days = arr(usage.data?.days).slice(0, range)
  const totals = sumChannelCounters(days.map(day => day.totals))
  const cacheBase = totals.inputTokens + totals.cacheReadTokens
  const hasUsage = !totals.requests || totals.reportedRequests > 0
  const chronological = days.slice().reverse()
  const labels = chronological.map(day => day.day.slice(5))
  const counts = field => chronological.map(day => day.totals[field])
  const chart = range > 1 && totals.requests > 0
  const unreported = totals.requests - totals.reportedRequests
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-row' },
      h('strong', null, channel.name + ' 用量'),
      h('span', { className: 'wbx-muted' }, '按北京时间统计'),
      h('span', { className: 'wbx-row-end' }),
      h(ChannelSegments, { label: '用量区间', values: [[1, '今日'], [7, '近 7 天'], [30, '近 30 天']], selected: range, onSelect: setRange })),
    usage.error ? h(ChannelReadError, { result: usage }) : null,
    usage.loading && !usage.data ? h(Skeleton, null) : null,
    usage.data && !days.length ? h(Notice, { tone: 'warn' }, '日汇总暂不可用。') : null,
    days.length ? h('div', { className: 'wbx-stats' },
      h(Stat, { label: '请求次数', value: fmtInt(totals.requests), sub: fmtInt(totals.errors) + ' 次失败' }),
      h(Stat, { label: '成功率', value: totals.requests ? fmtPct(1 - totals.errors / totals.requests) : '—', tone: totals.errors ? 'warn' : 'ok' }),
      h(Stat, { label: 'Token 合计', value: channelTokenCount(totals), sub: unreported ? unreported + ' 次未报告用量' : '' }),
      h(Stat, { label: '输入 / 输出', value: hasUsage ? fmtCompact(totals.inputTokens) + ' / ' + fmtCompact(totals.outputTokens) : '—' }),
      h(Stat, { label: '推理 Token', value: hasUsage ? fmtCompact(totals.reasoningTokens) : '—' }),
      h(Stat, { label: '缓存命中率', value: cacheBase ? fmtPct(totals.cacheReadTokens / cacheBase) : '—',
        sub: hasUsage ? '读取 ' + fmtCompact(totals.cacheReadTokens) + ' · 写入 ' + fmtCompact(totals.cacheWriteTokens) : '' })) : null,
    chart ? h('div', { className: 'wbx-grid' },
      hasUsage ? h(Card, { title: '每日 Token' }, h(LineChart, { labels, ariaLabel: '输入输出 Token 趋势',
        series: [{ label: '输入', values: counts('inputTokens') }, { label: '输出', className: 'wbx-line--alt', values: counts('outputTokens') }] })) : null,
      h(Card, { title: '每日请求' }, h(BarChart, { labels, values: counts('requests'), height: 140, ariaLabel: '每日请求次数' }))) : null,
    days.length ? h('div', { className: 'wbx-grid' },
      h(ChannelUsageTable, { title: '按账号', rows: channelUsageGroups(days, false), names }),
      h(ChannelUsageTable, { title: '按模型', rows: channelUsageGroups(days, true) })) : null,
    channel.id === 'cline' && accountId ? h('div', { className: 'wbx-row' },
      h(ChannelSegments, { label: '请求记录来源', values: [[false, '渠道记录'], [true, '上游记录']], selected: upstream, onSelect: setUpstream }),
      upstream ? h('select', { className: 'wbx-select', 'aria-label': '上游记录账号', value: accountId, onChange: event => setSelected(event.target.value) },
        Array.from(names, ([id, nickname]) => h('option', { key: id, value: id }, nickname))) : null) : null,
    upstream && accountId ? h(ClineRecent, { key: accountId, rpc: directory.rpc, names, accountId }) : h(ChannelRecent, { usage, names }))
}

function ClineRecent({ rpc, names, accountId }) {
  const usage = useLoader(async () => {
    const result = await rpc('cline.requestLog', { provider: 'cline', accountId, limit: 100 })
    if (!Array.isArray(result?.rows)) throw new Error('暂时无法读取 Cline 请求记录。')
    const entries = result.rows.map(row => {
      // Compare output text against the generation time after the first text chunk.
      const output = num(row.outputTokens) - num(row.reasoningTokens)
      const elapsed = row.totalMs - row.ttfcMs
      const tps = row.usageReported && row.ttfcMs > 0 && elapsed > 0 && output > 0 ? output * 1000 / elapsed : null
      return { ...row, accountId, durationMs: row.totalMs, tps }
    })
    return { entries }
  }, [rpc, accountId], 0)
  return h('div', { className: 'wbx-stack' },
    usage.error ? h(ChannelReadError, { result: usage }) : null,
    h(ChannelRecent, { usage, names, cline: true }))
}

function ChannelUsageTable({ title, rows, names }) {
  return h(Card, { title, sub: fmtInt(rows.length) + ' 项' },
    !rows.length ? h(Empty, null, '此区间暂无请求。') : h('div', { className: 'wbx-table-wrap wbx-channel-compact' },
      h('table', { className: 'wbx-table' },
        h('thead', null, h('tr', null, ['名称', '请求', 'Token', '失败', '成功率'].map(label => h('th', { key: label }, label)))),
        h('tbody', null, rows.map(row => {
          const name = names?.get(row.id) || (row.id === '-' ? '未记录' : row.id)
          return h('tr', { key: row.id },
            h('td', { title: name }, name), h('td', null, fmtInt(row.requests)), h('td', null, channelTokenCount(row)),
            h('td', null, fmtInt(row.errors)), h('td', null, row.requests ? fmtPct(1 - row.errors / row.requests) : '—'))
        })))))
}

function ChannelRecent({ usage, names, cline = false }) {
  const [limit, setLimit] = useState(10)
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState({})
  function setFilter(key, value) {
    setFilters(previous => ({ ...previous, [key]: value }))
    setPage(1)
  }
  const entries = arr(usage.data?.entries)
  const query = str(filters.query).trim().toLowerCase()
  const accountNames = new Map()
  const models = new Set()
  const filtered = entries.filter(entry => {
    const name = names.get(entry.accountId) || entry.accountId || '—'
    if (entry.accountId) accountNames.set(entry.accountId, name)
    if (entry.model) models.add(entry.model)
    if (filters.outcome && filters.outcome !== (entry.error ? 'error' : 'ok')) return false
    if (filters.account && entry.accountId !== filters.account) return false
    if (filters.model && entry.model !== filters.model) return false
    return !query || [entry.accountId, name, entry.model].some(value => str(value).toLowerCase().includes(query))
  })
  const pages = Math.max(1, Math.ceil(filtered.length / limit))
  const current = Math.min(page, pages)
  const visible = filtered.slice((current - 1) * limit, current * limit)
  const headers = ['时间', '模型', '账号', cline ? '上游' : '来源', '结果', '耗时', '首字', 'Token/s', '输入', '输出', '缓存命中', 'Token 合计']
  if (cline) headers.push('推理强度', '推理 Token')
  const detail = h('div', { className: 'wbx-table-wrap' },
    h('table', { className: 'wbx-table wbx-table--req' },
      h('thead', null, h('tr', null, headers.map(label => h('th', { key: label }, label)))),
      h('tbody', null, visible.map((row, index) => {
        const name = accountNames.get(row.accountId) || '—'
        return h('tr', { key: str(row.ts) + '-' + index },
          h('td', null, fmtTime(row.ts, { seconds: false })),
          h('td', { title: row.model }, row.model), h('td', { title: name }, name),
          h('td', null, cline ? row.upstream || '—' : row.channel === 'gateway' ? '网关' : '直连'),
          h('td', null, h(Chip, { tone: row.error ? 'bad' : 'ok' }, row.error ? '失败' : '成功')),
          h('td', null, row.durationMs ? fmtInt(row.durationMs) + ' ms' : '—'),
          h('td', null, row.ttftMs ? fmtInt(row.ttftMs) + ' ms' : '—'),
          h('td', null, fmtCredits(row.tps)),
          h('td', null, row.usageReported === false ? '—' : fmtInt(row.inputTokens)),
          h('td', null, row.usageReported === false ? '—' : fmtInt(row.outputTokens)),
          h('td', null, row.cacheReadTokens ? fmtInt(row.cacheReadTokens) : '—'),
          h('td', null, channelTokenCount(row)),
          cline ? h('td', null, row.effort || '—') : null,
          cline ? h('td', null, row.reasoningTokens ? fmtInt(row.reasoningTokens) : '—') : null)
      }))))
  return h(Card, {
    title: cline ? 'Cline 上游记录' : '最近请求', sub: fmtInt(filtered.length) + ' 条',
    side: h(React.Fragment, null,
      h(ChannelSegments, { label: '每页条数', values: [[10, '10'], [20, '20'], [50, '50'], [100, '100']], selected: limit,
        onSelect: value => { setLimit(value); setPage(1) } }),
      h(Btn, { mini: true, busy: usage.loading, onClick: usage.reload }, '刷新')),
  },
    h('div', { className: 'wbx-filter-bar' },
      h('input', { className: 'wbx-input wbx-filter-search', type: 'search', value: filters.query || '', 'aria-label': '搜索账号或模型',
        placeholder: '搜索模型或账号', onChange: event => setFilter('query', event.target.value) }),
      h(ChannelSelect, { label: '全部结果', choices: [['ok', '成功'], ['error', '失败']], value: filters.outcome || '', onChange: value => setFilter('outcome', value) }),
      cline ? null : h(ChannelSelect, { label: '全部账号', choices: Array.from(accountNames), value: filters.account || '', onChange: value => setFilter('account', value) }),
      h(ChannelSelect, { label: '全部模型', choices: Array.from(models, model => [model, model]), value: filters.model || '', onChange: value => setFilter('model', value) }),
      Object.values(filters).some(Boolean) ? h(Btn, { mini: true, onClick: () => { setFilters({}); setPage(1) } }, '清除筛选') : null),
    usage.loading && !usage.data ? h(Skeleton, null) : !usage.data?.entries ? h(Empty, null, '暂时无法读取请求明细。')
      : visible.length ? detail : h(Empty, null, entries.length ? '没有匹配的请求。' : '此渠道暂无近期请求。'),
    pages > 1 ? h('div', { className: 'wbx-row' },
      h('span', { className: 'wbx-row-end wbx-muted' }, '第 ' + current + ' / ' + pages + ' 页'),
      h(Btn, { mini: true, disabled: current === 1, onClick: () => setPage(current - 1) }, '上一页'),
      h(Btn, { mini: true, disabled: current === pages, onClick: () => setPage(current + 1) }, '下一页')) : null)
}

    // ===== src/client/07f-workspace.js =====
// One workspace is mounted per selected provider. Replacing the transport
// remounts it to prevent showing the previous DSH connection's account data.
function ChannelWorkspace({ channel, tab, directory, attempts, onOpenTab }) {
  const provider = channel.id
  const { rpc } = directory
  const accounts = useLoader(async () => {
    const result = await rpc('account.list', { provider })
    if (!Array.isArray(result?.accounts)) throw new Error('账号列表读取失败。')
    return result.accounts.filter(row => typeof row?.id === 'string' && row.id && (!row.provider || row.provider === provider)).map((row, index) => ({
      id: row.id,
      nickname: str(row.nickname) || '账号 ' + (index + 1),
      enabled: row.enabled !== false,
      expiresAt: row.expiresAt,
      refreshable: row.refreshable === true,
      modelRateLimits: obj(row.modelRateLimits),
    }))
  }, [provider, rpc], 45000)
  const rows = arr(accounts.data)
  const names = useMemo(() => new Map(rows.map(row => [row.id, row.nickname])), [accounts.data])
  const usage = useChannelUsage(rpc, provider, tab)
  const forceBalance = useRef(false)
  const balanceLoader = useLoader(async () => {
    const payload = forceBalance.current ? { provider, force: true } : { provider }
    forceBalance.current = false
    const data = await rpc('credits.balances', payload, 90000)
    if (!Array.isArray(data?.accounts)) throw new Error('额度读取失败。')
    return { rows: data.accounts.filter(row => row?.accountId), at: Date.now() }
  }, [rpc, provider], 0, tab === 'balances' && rows.length > 0)
  const balances = {
    ...balanceLoader,
    refresh() {
      forceBalance.current = provider === 'gemini'
      return balanceLoader.reload()
    },
  }
  const balanceRows = arr(balances.data?.rows).filter(row => names.has(row.accountId))
  const balanceMap = new Map(balanceRows.map(row => [row.accountId, row.balance]))
  const status = obj(directory.data?.[provider])
  const shared = { channel, directory, accounts, rows, names, balances, balanceRows, balanceMap, usage, status, onOpenTab }

  let page
  if (tab === 'accounts') page = h(ChannelAccountsModule, { ...shared, attempts })
  else if (tab === 'models') page = h(ChannelCatalog, shared)
  else if (tab === 'usage') page = h(ChannelUsage, shared)
  else if (tab === 'balances') page = h(ChannelBalances, shared)
  else if (tab === 'automation' && channel.claim) page = h(ChannelAutomation, shared)
  else page = h(ChannelOverview, shared)

  return h('div', { className: 'wbx-stack wbx-channel' },
    directory.error ? h(ChannelReadError, { result: directory }) : null,
    accounts.error ? h(ChannelReadError, { result: accounts }) : null,
    page)
}

function ChannelReadError({ result }) {
  return h(Notice, { tone: 'warn' }, h('div', { className: 'wbx-row', role: 'alert' },
    result.error,
    h(Btn, { mini: true, busy: result.loading, onClick: result.reload }, '重试')))
}

function ChannelSelect({ label, value, choices, onChange }) {
  return h('select', { className: 'wbx-select', value, 'aria-label': label, onChange: event => onChange(event.target.value) },
    h('option', { value: '' }, label),
    choices.map(([id, text]) => h('option', { key: id, value: id }, text)))
}

function ChannelSegments({ values, selected, onSelect, label }) {
  return h('div', { className: 'wbx-segmented', role: 'group', 'aria-label': label }, values.map(([value, text]) =>
    h('button', {
      type: 'button', key: value, className: 'wbx-seg', 'aria-pressed': value === selected,
      'data-selected': value === selected ? 'true' : 'false', onClick: () => onSelect(value),
    }, text)))
}

function ChannelOverview({ channel, status, directory, rows, accounts, usage, names, balances, balanceRows, onOpenTab }) {
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState('')
  const enabled = status.accounts?.enabled ?? rows.filter(account => account.enabled).length
  const total = accounts.data ? rows.length : status.accounts?.total
  const knownModels = Number.isFinite(status.models?.total)
  const available = knownModels ? Math.max(0, status.models.total - num(status.models.disabled)) : null
  const hasAccounts = total > 0
  const closed = status.closed === true
  const ready = !!enabled && !closed && available > 0
  const totals = usage.data?.days?.[0]?.totals
  const unit = channel.unit || '积分'
  const values = balanceRows.map(row => row.balance?.total).filter(Number.isFinite)
  const byQuota = unit === '%'
  const amount = byQuota ? values.length : fmtCredits(values.reduce((sum, value) => sum + value, 0))

  async function toggleProvider() {
    const details = closed ? '启用全部账号并清空该渠道的禁用模型列表' : '停用全部账号并禁用该渠道的全部模型'
    if (!window.confirm('确认在 ' + channel.name + ' ' + details + '？')) return
    setChanging(true)
    setError('')
    try {
      await directory.rpc('provider.setEnabled', { provider: channel.id, enabled: closed }, 90000)
    } catch (err) {
      setError(errText(err))
    } finally {
      await Promise.all([directory.reload(), accounts.reload()])
      setChanging(false)
    }
  }

  function jump(tab, label, value, suffix, tone) {
    return h('button', { type: 'button', className: 'wbx-realm-card', onClick: () => onOpenTab(tab) },
      h('span', { className: 'wbx-realm-head' },
        h('strong', null, label), h('span', { className: 'wbx-row-end wbx-muted' }, '查看详情 ›')),
      h('span', { className: 'wbx-realm-foot' },
        h('span', { className: 'wbx-realm-v', 'data-tone': tone }, value ?? '—'),
        h('span', { className: 'wbx-realm-of' }, suffix)))
  }

  const balanceTime = balances.data ? '更新于 ' + fmtTime(balances.data.at, { seconds: false }) : ''
  const balanceLabel = byQuota ? '已读取额度的账号' : '剩余' + unit
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-overview-bar' },
      h('strong', null, channel.name), channel.org ? h('span', null, channel.org) : null,
      h(Pill, { tone: ready ? 'ok' : hasAccounts ? 'warn' : 'idle' },
        directory.error ? '状态未知' : closed ? '渠道已停用' : !hasAccounts ? '待登录' : !enabled ? '暂无就绪账号' : !available ? '等待模型目录' : '已接入'),
      h('span', { className: 'wbx-row-end' }),
      hasAccounts && knownModels ? h(Btn, { mini: true, busy: changing, disabled: !!directory.error || !!accounts.error,
        variant: closed ? 'primary' : 'quiet', onClick: toggleProvider }, closed ? '启用渠道' : '停用渠道') : null,
      h(Btn, { mini: true, variant: 'primary', onClick: () => onOpenTab('accounts') }, hasAccounts ? '管理账号' : '添加账号')),
    error ? h(Notice, { tone: 'bad' }, error) : null,
    h('div', { className: 'wbx-realm-cards' },
      jump('accounts', '就绪账号', total == null ? null : fmtInt(enabled), '/ ' + (total ?? '—') + ' 个账号', enabled ? 'ok' : 'idle'),
      jump('models', '启用模型', available, knownModels ? '/ ' + status.models.total + ' 个模型' : '目录待同步', 'accent'),
      jump('balances', balanceLabel, values.length ? amount : null, values.length ? balanceTime : hasAccounts ? '进入额度页查询' : '待登录', 'default')),
    balances.error ? h(ChannelReadError, { result: balances }) : null,
    usage.error ? h(ChannelReadError, { result: usage }) : null,
    h('div', { className: 'wbx-metric-row' },
      h(ChannelMetric, { label: '今日请求', value: totals && fmtInt(totals.requests), unit: '次' }),
      h(ChannelMetric, { label: '今日 Token', value: totals && fmtCompact(totals.inputTokens + totals.outputTokens), unit: 'Token' }),
      h(ChannelMetric, { label: '请求成功率', value: totals?.requests ? fmtPct(1 - totals.errors / totals.requests) : '—',
        tone: totals?.requests ? totals.errors ? 'warn' : 'ok' : undefined })),
    h(ChannelRecent, { usage, names }))
}

function ChannelMetric({ label, value, unit, tone }) {
  return h('div', { className: 'wbx-metric-cell' },
    h('p', { className: 'wbx-metric-k' }, label),
    h('div', { className: 'wbx-metric-v', 'data-tone': tone }, value ?? '—',
      unit && value != null ? h('span', { className: 'wbx-metric-unit' }, unit) : null))
}

const CHANNEL_CLAIM_STATES = {
  claimed: ['领取成功', 'ok'],
  'already-claimed': ['已领取', 'idle'],
  inactive: ['活动未开启', 'idle'],
  unconfirmed: ['未确认到账', 'warn'],
  failed: ['领取失败', 'bad'],
}

function ChannelClaimResults({ results, names }) {
  const pending = results.some(item => item.outcome.kind === 'unconfirmed')
  const needsActivation = results.some(item => item.outcome.actionRequired)
  const failed = results.filter(item => item.outcome.kind === 'failed').length
  return h('div', { className: 'wbx-stack' },
    failed ? h(Notice, { tone: 'bad' }, failed + ' 项领取失败，请检查账号登录状态。') : null,
    pending ? h(Notice, { tone: 'warn' }, '部分奖励尚未确认到账，请稍后刷新额度。') : null,
    needsActivation ? h(Notice, { tone: 'warn' }, '请先用待开通的账号登录官方客户端，再回来签到。') : null,
    h('div', { className: 'wbx-table-wrap wbx-channel-compact' },
      h('table', { className: 'wbx-table', style: { minWidth: '100%' }, 'aria-label': '本次手动签到结果' },
        h('thead', null, h('tr', null, ['账号', '本次签到', '获得奖励'].map(label => h('th', { key: label }, label)))),
        h('tbody', null, results.map(({ accountId, outcome }, index) => {
          // ZCode can return multiple grants in different units for one account.
          const [label, tone] = outcome.actionRequired ? ['待开通', 'warn'] : CHANNEL_CLAIM_STATES[outcome.kind]
          const name = names.get(accountId) || '已移除账号'
          const previous = outcome.coversToday === false && ['already-claimed', 'claimed'].includes(outcome.kind)
          const amount = outcome.kind === 'claimed' && outcome.credit > 0
            ? '+' + fmtCredits(outcome.credit) + (outcome.unit === 'token' ? ' Token' : ' 积分') : '—'
          return h('tr', { key: accountId + '-' + index },
            h('td', { title: name }, name),
            h('td', null, h(Pill, { tone }, label), previous ? ' 非今日轮次' : null),
            h('td', null, amount))
        })))))
}

function ChannelAutomation({ channel, directory, accounts, rows, names, balances, onOpenTab }) {
  const { rpc } = directory
  const provider = channel.id
  const manualOnly = provider === 'zcode'
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [results, setResults] = useState(null)
  const auto = useLoader(async () => {
    const data = await rpc('usage.autoCheckin', {})
    if (typeof data?.autoCheckin?.enabled !== 'boolean') throw new Error('自动签到状态读取失败。')
    return data.autoCheckin
  }, [rpc], 0, !manualOnly)
  const daily = useLoader(async () => {
    const data = await rpc('checkin.status', { provider }, 90000)
    const counts = data?.accounts
    if (data?.provider !== provider || !counts ||
      ![counts.confirmed, counts.notCheckedIn, counts.unknown].every(Number.isSafeInteger) ||
      counts.confirmed + counts.notCheckedIn + counts.unknown !== counts.total) {
      throw new Error('今日签到状态读取失败。')
    }
    return data
  }, [rpc, provider, rows.length], 0, channel.checkin === true && rows.length > 0)
  const automatic = auto.error ? null : auto.data
  const running = automatic?.running === true
  const recent = arr(automatic?.channels).find(item => item?.provider === provider)
  const counts = daily.error ? null : daily.data?.accounts
  const disabled = rows.filter(row => !row.enabled).length
  const locked = !!busy || running || (!manualOnly && auto.loading)

  // A global run can finish between two polls, including immediately after enabling it.
  const lastRun = useRef(null)
  useEffect(() => {
    if (!automatic) return
    const previous = lastRun.current
    lastRun.current = automatic.lastAt || 0
    if (previous === null || previous === lastRun.current || !rows.length) return
    if (channel.checkin) void daily.reload()
    if (balances.data) void balances.reload()
  }, [automatic, rows.length, channel.checkin, daily.reload, balances.data, balances.reload])

  // Only poll the local scheduler while a run is in progress.
  useEffect(() => {
    if (!running || auto.loading) return
    const timer = setTimeout(auto.reload, 3000)
    return () => clearTimeout(timer)
  }, [running, auto.loading, auto.reload])

  async function toggle(enabled) {
    const message = enabled ? '开启全部支持自动签到的渠道？今天尚未完成的渠道会立即尝试签到。'
      : '关闭全部支持自动签到的渠道的每日自动签到？'
    if (locked || !window.confirm(message)) return
    setBusy('toggle')
    setError('')
    try {
      const data = await rpc('usage.autoCheckin', { enabled })
      if (data?.autoCheckin?.enabled !== enabled) throw new Error('自动签到设置未生效。')
    } catch (err) {
      setError(errText(err))
    } finally {
      await auto.reload()
      setBusy('')
    }
  }

  async function claim() {
    if (locked || !rows.length || accounts.error) return
    if (disabled && !window.confirm('为 ' + channel.name + ' 全部账号签到？其中包含 ' + disabled + ' 个已停用账号。')) return
    setBusy('claim')
    setError('')
    setResults(null)
    try {
      const data = await rpc('credits.claimAll', { provider }, 180000)
      if (!Array.isArray(data?.results) || !data.results.length || data.results.some(item =>
        !names.has(item?.accountId) || !Object.hasOwn(CHANNEL_CLAIM_STATES, item?.outcome?.kind))) {
        throw new Error('未取得完整签到结果，请检查额度后再试。')
      }
      setResults(data.results)
      if (channel.checkin) void daily.reload()
      if (balances.data) void balances.reload()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy('')
    }
  }

  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-overview-bar' },
      h('strong', null, channel.name + ' 每日签到'),
      manualOnly ? h(Chip, null, '仅手动签到') : null,
      h('span', { className: 'wbx-row-end' }),
      h(Btn, { mini: true, onClick: () => onOpenTab('accounts') }, rows.length ? '管理账号' : '添加账号'),
      h(Btn, { mini: true, onClick: () => onOpenTab('balances') }, '查看额度')),
    error ? h(Notice, { tone: 'bad' }, error) : null,
    h(Card, { title: channel.name + ' 账号', sub: accounts.data ? rows.length + ' 个账号' + (disabled ? '，含 ' + disabled + ' 个已停用账号' : '') : '',
      side: h(React.Fragment, null,
        channel.checkin && rows.length ? h(Btn, { mini: true, busy: daily.loading, disabled: locked, onClick: daily.reload }, '刷新状态') : null,
        h(Btn, { variant: 'primary', busy: busy === 'claim', busyLabel: '正在签到',
          disabled: locked || !!accounts.error || !rows.length, onClick: claim }, '签到全部账号')) },
      accounts.loading && !accounts.data ? h(Skeleton, null) : null,
      accounts.data && !rows.length ? h(Empty, null, '请先添加 ' + channel.name + ' 账号。') : null,
      daily.error ? h(ChannelReadError, { result: daily }) : null,
      channel.checkin && rows.length ? h('div', { className: 'wbx-auto-grid-3' },
        h(AutoTile, { label: '今日已签', value: counts?.confirmed ?? '—', tone: counts?.confirmed ? 'ok' : undefined,
          sub: daily.data?.checkedAt ? '查询于 ' + fmtIso(daily.data.checkedAt) : null }),
        h(AutoTile, { label: '今日未签', value: counts?.notCheckedIn ?? '—', tone: counts?.notCheckedIn ? 'accent' : undefined }),
        h(AutoTile, { label: '状态未知', value: counts?.unknown ?? '—', tone: counts?.unknown ? 'warn' : undefined })) : null,
      results ? h(ChannelClaimResults, { results, names }) : null),
    manualOnly ? null : h(Card, { title: '全局自动签到', sub: '影响所有支持自动签到的渠道，ZCode 需手动签到。',
      side: h(React.Fragment, null,
        h(Btn, { mini: true, busy: auto.loading, disabled: !!busy, onClick: auto.reload }, '刷新'),
        automatic ? h(SwitchLine, { checked: automatic.enabled, disabled: locked, onChange: toggle }, '每日自动签到') : null) },
      auto.error ? h(ChannelReadError, { result: auto }) : null,
      auto.loading && !auto.data ? h(Skeleton, null) : null,
      automatic ? h('div', { className: 'wbx-row' },
        h(Pill, { tone: automatic.enabled ? 'ok' : 'idle' }, running ? '执行中' : automatic.enabled ? '已开启' : '已关闭'),
        recent ? h('span', null, channel.name + ' · ' + recent.text) : null,
        h('span', { className: 'wbx-muted' }, automatic.lastAt ? '上次执行 ' + fmtTime(automatic.lastAt, { seconds: false }) : '暂无执行记录')) : null))
}

    // ===== src/client/07g-clients.js =====
// Native discovery takes a provider ID. Only custom APIs take an endpoint and key.
const LOCAL_CLIENTS = { codex: 'Codex / ChatGPT', claude: 'Claude', gemini: 'Gemini', api: 'API 账号' }
const CLIENT_API_FORMATS = [
  { value: 'openai-chat', label: 'OpenAI Chat Completions', path: '/chat/completions' },
  { value: 'openai-responses', label: 'OpenAI Responses', path: '/responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages', path: '/messages' },
]
const CLIENT_QUOTA_WINDOWS = {
  five_hour: '5 小时', weekly: '每周',
  seven_day_fable: 'Fable 每周', seven_day_opus: 'Opus 每周', seven_day_sonnet: 'Sonnet 每周',
  seven_day_oauth_apps: 'OAuth 应用每周', primary_window: '主配额', secondary_window: '次配额',
}

async function clientAccountRequest(path, body, timeout = 20000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const response = await fetch(API_BASE + '/clients' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error', cache: 'no-store', signal: controller.signal,
    })
    const result = await response.json()
    if (!response.ok || !isObj(result) || result.error || result.ok === false) {
      throw Object.assign(new Error(), { code: result?.code })
    }
    return result
  } catch (error) {
    // Never echo server responses, URLs or input from an authorization flow.
    const message = error.name === 'AbortError' ? '账号服务响应超时，请刷新后重试。'
      : '无法完成请求，请检查 DSH 账号服务。'
    throw Object.assign(new Error(message), { code: error.code })
  } finally {
    clearTimeout(timer)
  }
}

function ClientQuota({ quota }) {
  const windows = new Map()
  if (isObj(quota.fiveHour)) windows.set('five_hour', quota.fiveHour)
  if (isObj(quota.weekly)) windows.set('weekly', quota.weekly)
  for (const item of arr(quota.windows)) {
    const id = str(item.id || item.name || item.model || item.kind)
    if (id) windows.set(id === 'seven_day' ? 'weekly' : id, item)
  }
  const balance = obj(quota.balance)
  const extra = obj(quota.extraUsage)
  const credit = balance.unlimited ? '不限量' : Number.isFinite(balance.amount)
    ? fmtCredits(balance.amount) + (balance.unit === 'credits' ? ' 积分' : str(balance.unit)) : ''
  return h(React.Fragment, null,
    h('div', { className: 'wbx-row wbx-muted' },
      quota.plan ? h('span', null, str(quota.plan)) : null,
      credit ? h('span', null, '余额 ' + credit) : null,
      quota.checkedAt ? h('span', null, '更新于 ' + fmtIso(quota.checkedAt)) : '尚未查询配额'),
    quota.status === 'error' ? h(Notice, { tone: 'warn' }, obj(quota.error).code === 'AUTH_REQUIRED'
      ? '授权已过期，请重新接入客户端。' : '配额查询失败，请稍后重试。') : null,
    extra.enabled && extra.unit === 'cents' && Number.isFinite(extra.used) ? h('div', { className: 'wbx-row' },
      h('span', null, '本月额外用量'),
      h('span', null, '已用 ' + fmtCredits(extra.used) + ' 美分'),
      Number.isFinite(extra.limit) ? h('span', { className: 'wbx-muted' }, '上限 ' + fmtCredits(extra.limit) + ' 美分') : null) : null,
    Array.from(windows, ([id, item]) => {
      const name = Object.hasOwn(CLIENT_QUOTA_WINDOWS, id) ? CLIENT_QUOTA_WINDOWS[id] : str(item.model || item.name || id)
      const left = Number.isFinite(item.remainingPercent) ? item.remainingPercent
        : Number.isFinite(item.usedPercent) ? 100 - item.usedPercent : null
      const amount = Number.isFinite(item.remainingAmount)
        ? fmtCredits(item.remainingAmount) + (item.unit ? ' ' + item.unit : '') : ''
      return h('div', { key: id, className: 'wbx-row' },
        h('span', null, name),
        left === null ? h('span', { className: 'wbx-muted' }, amount ? '剩余 ' + amount : '暂无额度数据')
          : h(React.Fragment, null,
              h(RatioBar, { ratio: left / 100, tone: left < 10 ? 'warn' : 'ok' }),
              h('span', null, '剩余 ' + fmtCredits(left) + '%' + (amount ? ' · ' + amount : ''))),
        item.resetsAt ? h('span', { className: 'wbx-muted' }, fmtIso(item.resetsAt) + ' 重置') : null)
    }))
}

function LocalClientForm({ provider, onImport, onClose, busy }) {
  const isApi = provider === 'api'
  const [baseUrl, setBaseUrl] = useState('')
  const [format, setFormat] = useState('openai-chat')
  const [apiKey, setApiKey] = useState('')
  const [label, setLabel] = useState('')
  const [modelText, setModelText] = useState('')
  const [error, setError] = useState('')
  const name = LOCAL_CLIENTS[provider]
  const protocol = CLIENT_API_FORMATS.find(option => option.value === format)
  function submit() {
    const input = { provider }
    if (isApi) {
      const url = baseUrl.trim()
      let parsed
      try { parsed = new URL(url) } catch { /* show the same validation error below */ }
      if (!parsed || !['http:', 'https:'].includes(parsed.protocol) || url.length > 2048 ||
        parsed.username || parsed.password || /[?#\x00-\x1f\x7f]/.test(url)) {
        setError('请填写 HTTP 或 HTTPS 基础地址，去掉用户名、密码、查询参数和片段。')
        return
      }
      if (!apiKey.trim() || apiKey.trim().length > 32768 || /[\x00-\x1f\x7f]/.test(apiKey.trim())) {
        setError('请填写有效的 API 密钥。')
        return
      }
      input.baseUrl = url
      input.format = format
      input.credentials = { apiKey: apiKey.trim() }
    }
    const models = [...new Set(modelText.split(/[\s,，]+/).filter(Boolean))]
    if (!models.length || models.length > 200 || models.some(id =>
      id.length > 240 || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(id) || id.startsWith('subscription:'))) {
      setError('请填写 1 至 200 个有效的上游模型 ID。')
      return
    }
    setError('')
    if (label.trim()) input.label = label.trim()
    onImport({ ...input, models })
  }
  return h(Card, { title: '接入 ' + name, sub: isApi ? '密钥将保存在本机。' : '确认后将在本机保存登录凭据副本。' },
    h('div', { className: 'wbx-grid' },
      isApi ? h(Field, { label: 'API 基础地址', type: 'url', placeholder: 'https://api.example.com/v1',
        value: baseUrl, disabled: busy, onChange: setBaseUrl, hint: '请求时自动追加 ' + protocol.path }) : null,
      isApi ? h(SelectField, { label: '接口协议', value: format, options: CLIENT_API_FORMATS,
        disabled: busy, onChange: setFormat }) : null,
      isApi ? h(Field, { label: 'API 密钥', type: 'password', value: apiKey, disabled: busy, onChange: setApiKey }) : null,
      h(Field, { label: '账号备注（可选）', value: label, disabled: busy, onChange: value => setLabel(value.slice(0, 120)) }),
      h(Field, { label: '上游模型 ID', className: isApi ? 'wbx-form-wide' : '', placeholder: '多个 ID 以逗号或空格分隔',
        value: modelText, disabled: busy, onChange: setModelText })),
    error ? h(Notice, { tone: 'bad' }, h('span', { role: 'alert' }, error)) : null,
    h('div', { className: 'wbx-row' },
      h(Btn, { variant: 'primary', onClick: submit, busy, busyLabel: '正在接入' }, '确认接入'),
      h(Btn, { disabled: busy, onClick: onClose }, '取消')))
}

function SubscriptionClients({ provider, title }) {
  const isApi = provider === 'api'
  const [accounts, setAccounts] = useState(null)
  const [candidates, setCandidates] = useState(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const disabled = !!busy || editing
  const enabled = arr(accounts).filter(account => account.enabled !== false)

  async function request(action, body) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(body?.id ? action + ':' + body.id : action || 'list')
    setError('')
    setCandidates(null)
    try {
      const path = '/subscriptions' + (action ? '/' + action : '') + (action === 'discover' ? '?provider=' + encodeURIComponent(provider) : '')
      const result = await clientAccountRequest(path, body, action === 'quota' ? 120000 : 15000)
      const rows = result.accounts ?? result.candidates
      if (!Array.isArray(rows)) throw new Error('无法读取客户端账号。')
      if (action === 'discover') {
        const found = rows.some(row => row?.provider === provider)
        setCandidates(found)
        setEditing(found)
      } else {
        setAccounts(rows.filter(row => row?.id && row.provider === provider))
        if (action === 'import-local' || action === 'import') setEditing(false)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
      inFlight.current = false
    }
  }

  useEffect(() => { void request('') }, [])
  return h('div', { className: 'wbx-stack' },
    h('div', { className: 'wbx-overview-bar' },
      h('strong', null, title),
      h(Btn, { className: 'wbx-row-end', mini: true, onClick: () => request(''), disabled, busy: busy === 'list' }, '刷新'),
      isApi ? h(Btn, { mini: true, variant: 'primary', disabled: !accounts || disabled, onClick: () => {
        setError('')
        setEditing(true)
      } }, '添加 API 账号')
        : h(Btn, { mini: true, variant: 'primary', onClick: () => request('discover'), disabled: !accounts || disabled,
          busy: busy === 'discover', busyLabel: '正在检测' }, '检测本机登录')),
    accounts?.length ? h('div', { className: 'wbx-stats wbx-trio' },
      h(Stat, { label: '账号总数', value: accounts.length }),
      h(Stat, { label: '已启用', value: enabled.length, tone: enabled.length ? 'ok' : 'idle' }),
      h(Stat, { label: '启用模型', value: enabled.reduce((sum, row) => sum + arr(row.models).length, 0) })) : null,
    error ? h(Notice, { tone: 'bad' }, h('span', { role: 'alert' }, error)) : null,
    editing ? h(LocalClientForm, { provider, busy: !!busy, onClose: () => {
      setEditing(false)
      setError('')
      setCandidates(null)
    }, onImport: body => request(isApi ? 'import' : 'import-local', body) }) : null,
    candidates === false ? h(Empty, null, '请先登录本机 ' + title + ' 客户端，再重新检测。') : null,
    accounts === null && !error ? h(Skeleton, null) : null,
    accounts?.length === 0 && candidates === null && !editing ? h(Empty, null,
      isApi ? '暂无已接入的 API 账号。' : '暂无已接入的 ' + title + ' 账号。') : null,
    arr(accounts).map(account => {
      const name = account.label && account.label !== provider ? str(account.label) : title
      const protocol = CLIENT_API_FORMATS.find(item => item.value === account.format)
      const active = account.enabled !== false
      const models = arr(account.models).map(model => typeof model === 'string' ? model : model?.id).filter(Boolean)
      return h(Card, {
        key: account.id, title: h('span', { className: 'wbx-acct-name' }, name),
        sub: 'ID · ' + account.id.slice(-6),
        side: h(React.Fragment, null,
          h(Chip, { tone: active ? 'ok' : 'idle' }, active ? '已启用' : '已停用'),
          h(Switch, { label: '启用 ' + name, checked: active, disabled,
            onChange: enabled => request('enabled', { id: account.id, enabled }) }),
          !isApi ? h(Btn, { mini: true, disabled, busy: busy === 'quota:' + account.id, busyLabel: '查询中',
            onClick: () => request('quota', { id: account.id }) }, '刷新配额') : null,
          h(Btn, { mini: true, variant: 'danger', disabled, busy: busy === 'remove:' + account.id, onClick: () => {
            const target = name + ' · ' + account.id.slice(-6)
            const copy = isApi ? '本机保存的 API 密钥' : '中枢保存的登录凭据副本'
            if (window.confirm('确认移除「' + target + '」及' + copy + '？')) request('remove', { id: account.id })
          } }, '移除')),
      },
        isApi ? h('div', { className: 'wbx-row' },
          h(Chip, { tone: 'accent' }, protocol?.label || str(account.format)),
          h('span', { className: 'wbx-muted wbx-account-summary-line' }, str(account.baseUrl)))
          : h(ClientQuota, { quota: obj(account.quota) }),
        models.length ? h('div', { className: 'wbx-row' },
          models.map(id => h(Chip, { key: id, title: id }, id))) : h('p', { className: 'wbx-muted' }, '暂无模型'))
    }))
}

    // ===== src/client/07h-github.js =====
// Only translate known server codes. Transport messages can contain account data.
const GITHUB_ISSUES = {
  EAC_LANE_UNAVAILABLE: '当前 DSH 环境未提供 GitHub 授权通道。',
  EAC_BINDING_UNCONFIRMED: '网关未确认授权请求，请稍后重新登录。',
  EAC_EGRESS_INACTIVE: '订阅代理中继未运行，无法通过当前出口连接授权网关。',
  EAC_EGRESS_INVALID: '无法读取代理设置，请检查代理地址。',
  EAC_EGRESS_AUTH_REQUIRED: '代理需要登录，请检查代理授权。',
  EAC_EGRESS_UNRESPONSIVE: '代理暂无响应，请检查代理连接。',
  EAC_GATEWAY_UNREACHABLE: '无法连接授权网关，请检查网络连接。',
  EAC_GATEWAY_TIMEOUT: '授权网关响应超时，请稍后重试。',
  EAC_GATEWAY_INVALID_RESPONSE: '授权网关返回的数据无效，请稍后重试。',
  EAC_AUTH_PERSIST_FAILED: '无法在本机保存授权，请检查 DSH 数据目录的写入权限。',
}

function githubIssue(code) {
  return Object.hasOwn(GITHUB_ISSUES, code) ? GITHUB_ISSUES[code] : ''
}

// The login attempt lives only in the open hub. Leaving the tab pauses polling,
// and returning resumes the same attempt until the ten-minute deadline.
function GitHubAccess({ attempt }) {
  const status = useLoader(async () => {
    const data = await clientAccountRequest('/eac/status')
    if (typeof data.authorized !== 'boolean') throw new Error('无法读取 GitHub 授权状态。')
    return data
  }, [], 0)
  const [pending, setPending] = useState(attempt.current)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [diagnostics, setDiagnostics] = useState(null)
  const changing = useRef(false)
  const data = obj(status.data)
  const authorized = data.authorized === true && !data.unverified
  const canStart = data.available !== false && data.configured !== false
  const label = !canStart ? '通道未配置' : data.unverified ? '待复查' : authorized ? '已授权' : '待授权'
  const issue = notice || (!pending && !status.error && !status.loading && githubIssue(
    diagnostics ? diagnostics.code : data.network?.code))
  const gateway = { reachable: '可连接', unreachable: '无法连接', unconfigured: '未配置' }[diagnostics?.gateway]
  const egress = diagnostics?.egress
  const outlet = diagnostics?.gateway === 'unconfigured' ? '未检测' : egress?.mode === 'subscription' ? '订阅代理'
    : ({ custom: '客户端代理', system: '系统代理', environment: '环境变量代理', direct: '直连' })[egress?.source]

  function refresh() {
    setDiagnostics(null)
    setNotice('')
    void status.reload()
  }

  function remember(next) {
    attempt.current = next
    setDiagnostics(null)
    setPending(next)
  }

  useEffect(() => {
    if (!pending || busy) return
    let active = true
    let timer
    async function poll() {
      if (!active || changing.current) return
      if (Date.now() - pending.startedAt >= 600000) {
        remember(null)
        setNotice('授权已过期，请重新登录。')
        return
      }
      try {
        const result = await clientAccountRequest('/eac/login/poll?link=' + encodeURIComponent(pending.link), undefined, 22000)
        if (!active || changing.current) return
        if (result.status === 'ok' || result.status === 'expired') {
          remember(null)
          setNotice(result.status === 'expired' ? '授权已过期，请重新登录。' : '')
          void status.reload()
          return
        }
        setNotice(result.status === 'unstarred' ? '仓库尚未标星，请在授权页完成后重新检查。' : '')
      } catch (err) {
        if (!active || changing.current) return
        if (['EAC_AUTH_EXPIRED', 'EAC_BAD_LINK', 'EAC_AUTH_REQUIRED', 'EAC_LOGIN_CANCELLED'].includes(err.code)) {
          remember(null)
          setNotice('本次授权已结束，请重新登录。')
          return
        }
        setNotice((githubIssue(err.code) || '暂时无法确认授权。') + '正在重试。')
      }
      timer = setTimeout(poll, 2500)
    }
    timer = setTimeout(poll, 2500)
    return () => { active = false; clearTimeout(timer) }
  }, [pending, busy])

  async function run(action) {
    if (changing.current) return
    if (action === 'logout' && !window.confirm('确认退出此设备上的 GitHub 授权？')) return
    changing.current = true
    setBusy(action)
    setNotice('')
    setDiagnostics(null)
    try {
      if (action === 'start') {
        const result = await clientAccountRequest('/eac/login/start', {}, 30000)
        const url = safeHubLink(result.url)
        if (!url || !/^[\w-]{16,64}$/.test(result.link)) {
          throw new Error('无效的授权链接。')
        }
        remember({ link: result.link, url, startedAt: Date.now() })
      } else if (action === 'cancel') {
        const result = await clientAccountRequest('/eac/login/cancel?link=' + encodeURIComponent(pending.link), {})
        if (result.ok !== true && result.status !== 'ok') throw new Error()
        remember(null)
        void status.reload()
      } else if (action === 'diagnostics') {
        setDiagnostics(await clientAccountRequest('/eac/diagnostics', undefined, 22000))
      } else if (action === 'logout') {
        const result = await clientAccountRequest('/eac/logout', {})
        if (result.ok !== true) throw new Error()
        void status.reload()
      }
    } catch (error) {
      setNotice(githubIssue(error.code) || (action === 'cancel'
        ? '取消未确认，将继续检查授权状态。' : '操作失败，请检查账号服务和网络连接。'))
    } finally {
      changing.current = false
      setBusy('')
    }
  }

  return h('div', { className: 'wbx-stack' },
    h(Card, {
      title: 'GitHub · EAC',
      side: h(Btn, { mini: true, busy: status.loading, disabled: !!busy || !!pending, onClick: refresh }, '刷新'),
    },
      status.error ? h(Notice, { tone: 'warn' }, status.error) : null,
      !status.data && status.loading ? h(Skeleton, null) : null,
      status.data && !status.error ? h('div', { className: 'wbx-row' },
        h(Pill, { tone: authorized ? 'ok' : 'warn' }, label),
        data.login ? h('strong', null, '@' + str(data.login)) : null,
        data.repo ? h('span', { className: 'wbx-muted' }, str(data.repo)) : null,
        data.local && typeof data.starred === 'boolean' ? h(Chip, null, data.starred ? '已标星' : '未标星') : null,
        data.checkedAt ? h('span', { className: 'wbx-muted' }, '检查于 ' + fmtTime(data.checkedAt, { seconds: false })) : null) : null,
      issue ? h(Notice, { tone: 'warn' }, issue) : null,
      pending ? h('div', { className: 'wbx-row' },
        h('span', { role: 'status' }, '等待 GitHub 授权'),
        h('a', { className: 'wbx-update-link', href: pending.url, target: '_blank', rel: 'noopener noreferrer' }, '打开授权页'),
        h(Btn, { onClick: () => run('cancel'), busy: !!busy }, '取消登录'))
        : status.data && !status.error && h('div', { className: 'wbx-row' },
          canStart && !authorized ? h(Btn, { variant: 'primary', disabled: !!busy || status.loading, busy: busy === 'start', onClick: () => run('start') }, '使用 GitHub 登录') : null,
          h(Btn, { disabled: !!busy || status.loading, busy: busy === 'diagnostics', onClick: () => run('diagnostics') }, '网络诊断'),
          data.local ? h(Btn, { variant: 'quiet', disabled: !!busy || status.loading, onClick: () => run('logout') }, '退出授权') : null)),
    diagnostics ? h(Card, { title: '网络诊断' },
      h(KV, { k: '网关', v: gateway || '未知' }),
      h(KV, { k: '网络出口', v: outlet || '未知' }),
      diagnostics.checkedAt ? h(KV, { k: '诊断时间', v: fmtTime(diagnostics.checkedAt, { seconds: true }) }) : null) : null)
}

    // ===== src/client/08-shell.js =====
// ---------------------------------------------------------------------------
// Panel shell — header, tab strip, and the connect gate that stands in for the
// modules until the gateway answers with a panel session.
// ---------------------------------------------------------------------------

const HUB_TITLE = '汇流中枢'
const WORKBUDDY_TABS = [
  { id: 'overview', label: '总览' },
  { id: 'gateway', label: '网关' },
  { id: 'accounts', label: '账号' },
  { id: 'usage', label: '用量' },
  { id: 'automation', label: '自动化' },
  { id: 'settings', label: '设置' },
  { id: 'logs', label: '日志' },
  { id: 'update', label: '网关更新' },
]

const HUB_SERVICES = {
  workbuddy: { label: 'WorkBuddy', tabs: WORKBUDDY_TABS },
  codearts: {
    label: 'CodeArts',
    tabs: [
      { id: 'overview', label: '总览' },
      { id: 'accounts', label: '账号' },
      { id: 'models', label: '模型' },
      { id: 'usage', label: '用量' },
      { id: 'automation', label: '自动化' },
      { id: 'update', label: 'CodeArts 更新' },
      { id: 'diagnostics', label: '诊断' },
      { id: 'about', label: '关于' },
    ],
  },
  codex: { label: 'Codex / ChatGPT', tabs: [{ id: 'clients', label: '本机客户端' }] },
  claude: { label: 'Claude', tabs: [{ id: 'clients', label: '本机客户端' }] },
  api: { label: 'API 账号', tabs: [{ id: 'clients', label: '账号' }] },
  github: { label: 'GitHub · EAC', tabs: [{ id: 'github', label: 'GitHub 授权' }] },
}

for (const channel of CHANNEL_ACCOUNT_PROVIDERS) {
  HUB_SERVICES[channel.id] = { label: channel.name, channel, tabs: channelTabs(channel) }
}

function ChannelPicker({ source, onSelect, directory }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const toggle = useRef(null)
  const current = useRef(null)
  const counts = id => num(directory.data?.[id]?.accounts?.total)
  const connected = CHANNEL_ACCOUNT_PROVIDERS.map(channel => channel.id).filter(id => counts(id) > 0)
  const shortcuts = ['workbuddy', 'codearts', ...connected.slice(0, 3)]
  if (!shortcuts.includes(source)) {
    if (shortcuts.length === 5) shortcuts.pop()
    shortcuts.push(source)
  }
  const others = Object.keys(HUB_SERVICES).filter(id => !shortcuts.includes(id))
  others.sort((a, b) => counts(b) - counts(a))

  useEffect(() => {
    current.current?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [source])
  useEffect(() => {
    if (!open) return
    const dismiss = event => {
      if (!box.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('focusin', dismiss)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('focusin', dismiss)
    }
  }, [open])
  function pick(id) {
    if (open) toggle.current?.focus()
    setOpen(false)
    onSelect(id)
  }
  function option(id, shortcut) {
    const service = HUB_SERVICES[id]
    return h('button', {
      key: id, type: 'button', className: shortcut ? 'wbx-source' : 'wbx-channel-option',
      ref: source === id ? current : null, 'data-source': id, 'aria-pressed': source === id,
      onClick: () => pick(id),
    }, service.label, !shortcut && counts(id) ? h(Chip, { tone: 'ok' }, counts(id) + ' 个账号') : null)
  }
  return h('div', { className: 'wbx-picker', ref: box, role: 'group', 'aria-label': '切换渠道',
    onKeyDown: event => {
      if (event.key === 'Escape' && open) { setOpen(false); toggle.current?.focus() }
    } },
    h('div', { className: 'wbx-sources' }, shortcuts.map(id => option(id, true))),
    h('button', { type: 'button', ref: toggle, className: 'wbx-more', 'aria-expanded': open,
      onClick: () => {
        if (!open) void directory.reload()
        setOpen(!open)
      } }, '更多渠道', h('span', { 'aria-hidden': true })),
    open ? h('div', { className: 'wbx-channel-options', role: 'group', 'aria-label': '更多渠道' },
      others.map(id => option(id, false))) : null)
}

function navigateHubTabs(event) {
  const { key, currentTarget } = event
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return
  const tabs = Array.from(currentTarget.querySelectorAll('[role="tab"]:enabled'))
  const current = tabs.indexOf(event.target)
  if (current === -1) return
  event.preventDefault()
  let next = (current + (key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length
  if (key === 'Home') next = 0
  if (key === 'End') next = tabs.length - 1
  tabs[next].focus()
  tabs[next].click()
}

/** Shown while the gateway is unreachable or the panel password is wrong. */
function ConnectGate(props) {
  const p = props || {}
  const [password, setPassword] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')

  const status = obj(p.status)
  const gateway = obj(status.gateway)
  const config = obj(status.config)

  async function submit() {
    setBusy(true)
    setError('')
    try {
      const { data } = await postJson('/login', password ? { password } : {})
      if (data.ok !== true) throw new Error(str(data.error) || '登录失败')
      setPassword('')
      if (p.onConnected) await p.onConnected()
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  return h('div', { className: 'wbx-stack', style: { maxWidth: '620px' } },
    h(Card, { title: gateway.reachable ? '需要登录网关面板' : '网关未连接' },
      h(Notice, { tone: 'info' },
        gateway.reachable
          ? `已连上 ${str(config.baseUrl) || '网关'}，但还需要面板密码才能读取账号、用量和设置。`
          : `无法连接 ${str(config.baseUrl) || '网关'}。请先启动 workbuddy2api-hub 网关进程，或修改下面的地址。`),
      str(gateway.error) ? h(Notice, { tone: 'bad' }, str(gateway.error)) : null,
      error ? h(Notice, { tone: 'bad' }, error) : null,
      gateway.reachable
        ? h('div', { className: 'wbx-row' },
            h('input', {
              className: 'wbx-input',
              type: 'password',
              placeholder: '面板密码',
              value: password,
              style: { maxWidth: '260px' },
              onChange: event => setPassword(event.target.value),
              onKeyDown: event => { if (event.key === 'Enter' && !busy) void submit() },
            }),
            h(Btn, { variant: 'primary', mini: true, busy, onClick: submit }, '登录'),
          )
        : null,
      h('p', { className: 'wbx-muted' },
        '密码只发给本机 DSH Host 用于换取网关会话令牌，不会保存在页面里。你也可以在「设置 → 插件连接」里预先保存地址与密码。'),
    ),
  )
}

/** Resolve the host's active surface colour to 'light' or 'dark'. */
function detectTheme() {
  try {
    const computed = window.getComputedStyle(document.documentElement)
    const raw = String(computed.getPropertyValue('--dsw-alias-bg-base') || '').trim()
    let rgb = null
    const fn = raw.match(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i)
    if (fn) rgb = [Number(fn[1]), Number(fn[2]), Number(fn[3])]
    if (!rgb) {
      const hex = raw.replace('#', '')
      if (/^[0-9a-f]{6}$/i.test(hex)) {
        rgb = [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]
      }
    }
    if (rgb) {
      const luminance = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255
      return luminance < 0.42 ? 'dark' : 'light'
    }
  } catch {
    /* fall through to the media query */
  }
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function HubPanel({ ctx }) {
  const [source, setSource] = React.useState('workbuddy')
  const githubAttempt = useRef(null)
  const channelAttempts = useRef(new Map())
  const directory = useChannelDirectory(ctx)
  const [selectedTabs, setSelectedTabs] = React.useState({})
  const [pluginView, setPluginView] = React.useState(false)
  const service = HUB_SERVICES[source]
  const tab = selectedTabs[source] || service.tabs[0].id
  const setTab = id => setSelectedTabs(previous => ({ ...previous, [source]: id }))
  const isWorkBuddy = source === 'workbuddy'
  const pluginSu = useSelfUpdate()
  const pluginSuStatus = obj(pluginSu.status)
  const pluginEntry = selfUpdateEntryState(pluginSuStatus)
  const [theme, setTheme] = React.useState(() => detectTheme())
  const [configVersion, setConfigVersion] = React.useState(0)
  /** '' means "follow the gateway's default exit". Shared with 网关. */
  const [realmView, setRealmView] = React.useState('')

  const status = useLoader(fetchStatus, [configVersion], 20000, isWorkBuddy)
  const bodyRef = React.useRef(null)
  React.useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [source, tab, pluginView])

  // Follow the host theme: a token change (theme switch) or an OS scheme change
  // must re-resolve, otherwise a dark GUI would keep the light palette.
  React.useEffect(() => {
    const sync = () => setTheme(detectTheme())
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'] })
    const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
    if (media && media.addEventListener) media.addEventListener('change', sync)
    return () => {
      observer.disconnect()
      if (media && media.removeEventListener) media.removeEventListener('change', sync)
    }
  }, [])

  const statusData = obj(status.data)
  const gateway = obj(statusData.gateway)
  const health = obj(gateway.health)
  const config = obj(statusData.config)
  const pollSeconds = num(config.pollSeconds) || 15
  /** Discovery is the plugin's own route, so it rides along in `/status`. */
  const update = obj(statusData.update)
  const updatePending = update.updateAvailable === true
    ? str(update.latestVersion)
    : ''

  const ready = gateway.reachable === true && gateway.authenticated === true

  const shared = {
    pollSeconds,
    onConfigChange: () => setConfigVersion(v => v + 1),
    // Cross-tab jumps (e.g. 自动化 → 更新) go through the shell that owns the tab
    // state, instead of a module guessing at another module's URL or scroll anchor.
    onOpenTab: id => setTab(id),
    // The realm currently in view is ONE value shared by 总览 and 网关: choosing a
    // realm card on the overview is what decides which catalog the gateway page
    // shows, so the two can never disagree.
    realmView,
    setRealmView,
    // Modules that use a route added in a newer gateway need the running version to
    // decide whether to offer the feature at all, rather than failing on click.
    gatewayVersion: str(gateway.version),
  }

  let body
  // 设置 stays reachable while the gateway is offline or logged out: it owns the
  // gateway URL, the launch directory and the password, which are exactly the
  // things a user needs in order to fix an unreachable gateway.
  if (pluginView) {
    body = h(PluginUpdateCenter, { onBack: () => setPluginView(false) })
  } else if (source === 'codearts') {
    body = h(CodeArtsModule, { tab, onOpenTab: setTab })
  } else if (tab === 'clients') {
    body = h(SubscriptionClients, { key: source, provider: source, title: service.label })
  } else if (source === 'github') {
    body = h(GitHubAccess, { attempt: githubAttempt })
  } else if (service.channel) {
    if (!directory.transport) body = h(Empty, null, '等待 DSH 渠道服务连接…')
    else body = h(ChannelWorkspace, {
      key: source, channel: service.channel, tab, directory,
      attempts: channelAttempts, onOpenTab: setTab,
    })
  } else if (tab === 'settings') {
    body = h(SettingsModule, shared)
  } else if (tab === 'update') {
    // 更新 also stays reachable without a panel session: release discovery is the
    // plugin's own route, and "the gateway is down, is there a newer build that
    // fixes it?" is a question the user asks precisely then.
    body = h(UpdatesModule, shared)
  } else if (status.loading && !status.data) {
    body = h(Skeleton, null)
  } else if (!ready) {
    body = h(ConnectGate, { status: statusData, onConnected: status.reload })
  } else if (tab === 'overview') {
    body = h(OverviewModule, { ...shared, config })
  } else if (tab === 'gateway') {
    body = h(GatewayModule, shared)
  } else if (tab === 'accounts') {
    body = h(AccountsModule, shared)
  } else if (tab === 'usage') {
    body = h(UsageModule, shared)
  } else if (tab === 'automation') {
    body = h(AutomationModule, shared)
  } else {
    body = h(LogsModule, shared)
  }

  const realmText = str(health.realm) ? `出口 ${str(health.realm)}` : ''
  const accountText = health.accounts !== undefined ? `${fmtInt(health.accounts_ready)}/${fmtInt(health.accounts)} 账号就绪` : ''

  return h('div', { className: 'wbx-page', 'data-wbx-theme': theme },
    h(Style, null),
    h('div', { className: 'wbx-head' },
      h('div', { className: 'wbx-brand' },
        h('div', { className: 'wbx-head-mark' }, h(HubMark, { size: 24 })),
        h('h1', { className: 'wbx-head-title' }, HUB_TITLE)),
      h(ChannelPicker, { source, onSelect: id => { setSource(id); setPluginView(false) }, directory }),
      isWorkBuddy ? h('div', { className: 'wbx-head-side' },
        status.loading && !status.data
          ? h(Pill, { tone: 'idle' }, '连接中')
          : h(Pill, { tone: gateway.reachable ? (gateway.authenticated ? 'ok' : 'warn') : 'bad' },
              gateway.reachable ? (gateway.authenticated ? '在线' : '未登录') : '离线'),
        realmText ? h(Chip, null, realmText) : null,
        accountText ? h(Chip, null, accountText) : null,
        // A gateway release the user may want is worth one chip in the header; the
        // 网关更新 tab carries the detail. It never refers to the plugin package.
        updatePending
          ? h('button', {
              type: 'button',
              className: 'wbx-chip-btn',
              title: `有新版本 ${updatePending}：打开「网关更新」页查看发布说明并安装`,
              // A trailing arrow + the word 查看 make it read as a jump, not as a
              // status the user is supposed to interpret.
              onClick: () => setTab('update'),
            }, `网关可更新 ${updatePending} →`)
          : null,
        h(Btn, { mini: true, variant: 'quiet', busy: status.loading, onClick: () => status.reload() }, '刷新'),
      ) : null,
      // One always-visible entry for the plugin package itself, independent of the
      // active service. It opens a shell-owned page instead of a channel update tab.
      h('button', {
        type: 'button',
        className: 'wbx-plugin-entry',
        'data-plugin-update-entry': '1',
        'data-state': pluginEntry.state,
        'data-active': pluginView ? 'true' : 'false',
        'aria-pressed': pluginView ? 'true' : 'false',
        title: pluginEntry.title,
        style: { marginLeft: isWorkBuddy ? 0 : 'auto' },
        onClick: () => setPluginView(true),
      },
        h('span', { 'aria-hidden': true, style: { width: 6, height: 6, borderRadius: '50%', background: pluginEntry.tone, flex: '0 0 auto' } }),
        pluginEntry.text),
    ),
    pluginView ? null : h('div', { key: source, className: 'wbx-tabs', role: 'tablist', 'aria-label': service.label, onKeyDown: navigateHubTabs },
      service.tabs.map(item => h('button', {
        key: item.id,
        type: 'button',
        role: 'tab',
        tabIndex: tab === item.id ? 0 : -1,
        className: 'wbx-tab',
        'data-active': tab === item.id ? 'true' : 'false',
        'aria-selected': tab === item.id ? 'true' : 'false',
        disabled: isWorkBuddy && !ready && item.id !== tab && item.id !== 'settings' && item.id !== 'overview' && item.id !== 'update',
        onClick: () => setTab(item.id),
      },
        item.label))),
    h('div', { className: 'wbx-body', ref: bodyRef, role: 'tabpanel', 'aria-label': pluginView ? '插件更新' : service.tabs.find(item => item.id === tab)?.label }, body),
  )
}

// ---------------------------------------------------------------------------
// Sidebar entry icon — drawn with currentColor so it follows the host theme.
// Three streams converge around the open centre of the mark.
// ---------------------------------------------------------------------------
function HubMark(props) {
  const size = num(props && props.size) || 18
  return h('svg', {
    className: 'wbx-icon',
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    'aria-hidden': true,
    focusable: false,
  },
    [0, 120, 240].map((angle, index) => h('path', {
      key: angle,
      transform: 'rotate(' + angle + ' 12 12)',
      d: 'M16.4 2.6C10.7 2.2 6.8 5.6 7.9 11.4C8.1 8.8 10.5 7 13.6 7C16.4 7 18.1 5.1 17.7 3.8Q17.5 2.8 16.4 2.6Z',
      fill: 'currentColor', opacity: [1, 0.85, 0.7][index],
    })),
    h('circle', { cx: 12, cy: 12, r: 2.15, fill: 'currentColor' }),
  )
}

/** The rail button. `props.label` is supplied by the sidebar; we keep the glyph. */
function SidebarEntry(props) {
  const p = props || {}
  const su = useSelfUpdate()
  const st = obj(su.status)
  const hasUpdate = st.updateAvailable === true || selfUpdateIsJobActive(st)
  return h('span', {
    title: hasUpdate ? (HUB_TITLE + ' · 插件有新版本可更新') : (p.label || HUB_TITLE),
    style: { position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' },
  },
    h(HubMark, { size: num(p.size) || 18 }),
    hasUpdate ? h('span', {
      'aria-hidden': true,
      style: {
        position: 'absolute',
        top: 1,
        right: 2,
        width: 7,
        height: 7,
        borderRadius: '50%',
        background: st.updateAvailable === true ? 'var(--dsw-alias-state-warn-primary, #d97706)' : 'var(--dsw-alias-state-business-primary, #4f46e5)',
        boxShadow: '0 0 0 2px var(--dsw-alias-bg-base, #ffffff)',
      },
    }) : null)
}

// ---------------------------------------------------------------------------
// registration
// ---------------------------------------------------------------------------
const PLUGIN_ID = 'dsh-confluence-hub'

return {
  name: PLUGIN_ID,
  inject: ['slots'],
  apply(ctx) {
    // One rail icon whose id also addresses the central panel below.
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
      { name: 'sidebar.panellist', id: PLUGIN_ID, order: 28, label: HUB_TITLE },
      SidebarEntry,
    ))
    ctx.slots.inject('main', () => ctx.slots.register(
      { name: 'main', key: PLUGIN_ID },
      () => h(HubPanel, { ctx }),
    ))
    registerCodeArtsComposer(ctx)
    registerSelfUpdateSlots(ctx)
  },
}

  },
})

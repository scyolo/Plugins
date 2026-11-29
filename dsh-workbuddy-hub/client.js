// GENERATED FILE — edit src/client/*.js and run `node scripts/build-client.mjs`.
// dsh-workbuddy-hub — Web (browser) half.
//
// Registers one left-sidebar rail entry whose id also addresses the central
// panel, and renders the panel as ordinary React inside the `main` slot: it
// inherits the host theme tokens, locale and layout, and never touches
// document.body or another plugin's DOM.
window.__ModuleLoader__.load({
  id: 'dsh-workbuddy-hub',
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
  const left = seconds => fmtDuration(seconds)

  if (a.accountBanned === true) return { tone: 'bad', label: '账号封禁', rank: 9, title: '上游已封禁该账号（403 / code 11140），已停止派发与自动任务。官方申诉解封后请在面板手动启用。' }
  if (a.enabled !== true) {
    return a.tasksEnabled === true
      ? { tone: 'idle', label: '已停用 · 任务中', rank: 7, title: '不接 API 流量，但仍参与签到 / 任务' }
      : { tone: 'idle', label: '已停用', rank: 7 }
  }
  if (isTokenBad) return { tone: 'bad', label: '凭证失效', rank: 8, title: '登录凭证已失效（上游返回 401 或已过期），请重新登录' }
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
.wbx-head{flex:0 0 auto;display:flex;align-items:flex-start;gap:13px;flex-wrap:wrap;padding:15px 20px 12px;border-bottom:1px solid var(--wbx-border);background:var(--wbx-surface-card)}
.wbx-head-mark{flex:0 0 auto;width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--wbx-accent) 10%,var(--wbx-surface-card));border:1px solid color-mix(in srgb,var(--wbx-accent) 28%,var(--wbx-border));color:var(--wbx-accent)}
.wbx-head-text{flex:1 1 260px;min-width:0}
.wbx-head-title{margin:0;font-size:15px;font-weight:600;letter-spacing:-.01em;color:var(--wbx-text)}
.wbx-head-sub{margin:3px 0 0;font-size:12px;color:var(--wbx-text-2);max-width:88ch}
.wbx-head-side{flex:0 0 auto;display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.wbx-tabs{flex:0 0 auto;display:flex;gap:2px;padding:0 20px;border-bottom:1px solid var(--wbx-border);background:var(--wbx-surface-card);overflow-x:auto;scrollbar-width:none}
.wbx-tabs::-webkit-scrollbar{display:none}
.wbx-tab{height:36px;padding:0 12px;border:none;background:none;color:var(--wbx-text-2);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.wbx-tab:hover{color:var(--wbx-text)}
.wbx-tab:focus-visible{outline:2px solid var(--wbx-accent);outline-offset:-2px}
.wbx-tab[data-active="true"]{color:var(--wbx-accent);border-bottom-color:var(--wbx-accent);font-weight:600}
.wbx-tab:disabled{opacity:.45;cursor:not-allowed}
.wbx-tab-count{font-size:10.5px;font-variant-numeric:tabular-nums;padding:0 5px;border-radius:999px;background:var(--wbx-surface-inset);color:var(--wbx-text-2)}
.wbx-body{flex:1 1 auto;overflow:auto;min-height:0;padding:14px 20px 26px}
.wbx-stack{display:flex;flex-direction:column;gap:12px;min-width:0}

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
  }, p.busy ? '…' : p.children)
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
      onChange: event => p.onChange && p.onChange(event.target.value),
    }))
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
    }, options.map(option => h('option', { key: str(option.value), value: str(option.value) }, str(option.label)))))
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
function useLoader(loader, deps, intervalMs) {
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
    let alive = true
    void run()
    if (!intervalMs) return () => { alive = false }
    const id = setInterval(() => { if (alive) void run() }, intervalMs)
    return () => { alive = false; clearInterval(id) }
  }, [run, intervalMs])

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
 * Turn the catalog's `credits` field into a badge.
 *
 * The gateway emits `x0.00` for a free model, `x0.11` for a multiplier, and on
 * some upstream entries the literal string `credits` (no number at all). Only a
 * parsed number earns a ratio badge; anything else is shown as-is so the panel
 * never invents a price.
 */
function creditsBadge(credits) {
  const raw = str(credits).trim()
  if (!raw) return { kind: 'none', text: '—' }
  const numeric = raw.replace(/^x/i, '').trim()
  const value = Number(numeric)
  if (!Number.isFinite(value)) {
    return { kind: 'unknown', text: raw }
  }
  if (value === 0) return { kind: 'free', text: '限时免费 0.00x' }
  return { kind: 'ratio', text: `${value}x` }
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
      busy: busy === `切换出口 ${realm}`,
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
                return h('tr', { key: `${str(item.at)}-${index}` },
                  h('td', { className: 'wbx-mono', title: fmtTime(item.at) }, fmtTime(item.at)),
                  h('td', { title: str(item.model) }, str(item.model) || '—'),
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

// The table below switches between the two views the reference page groups;
// 签到与活跃记录 is a stacked section rather than a tab, so it is not listed here.
const ACCOUNT_TABS = [
  { id: 'list', label: '账号列表' },
  { id: 'disabled', label: '当前禁用' },
]

/** Shorten a uuid to the 8-character form the gateway's panel shows. */
function shortId(value) {
  const text = str(value)
  return text ? text.slice(0, 8) : ''
}

function accountRealmLabel(realm) {
  const value = str(realm)
  if (value === 'intl') return '国际版'
  if (value === 'cn') return '国内版'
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

/** Why an account is currently not serving, for the 当前禁用 group. */
function disabledReason(account) {
  const a = obj(account)
  const state = accountState(a)
  // Derive from the shared state so this list can never call an account banned
  // while the table next to it paints the same account green.
  const tail = {
    账号封禁: ' · 需官方申诉',
    已停用: ' · 需手动启用',
    '已停用 · 任务中': ' · 不接流量但仍做任务',
    凭证失效: ' · 需重新登录',
    保留积分: ' · 保留额度未达门槛',
    日限额: ' · 次日 0 点恢复',
    积分限额: ' · 仅免费模型可用',
  }[state.label]
  return `${state.label}${tail || (state.title ? ` · ${state.title}` : '')}`
}

function AccountTableRow(props) {
  const p = props || {}
  const a = obj(p.account)
  const selected = p.selected === true
  const credits = obj(a.credits)
  const tier = obj(a.tier)
  const expiring = obj(credits.earliest_expiring)
  const activity = accountActivityLabel(a)
  const daysLeft = num(expiring.days_left)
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
        str(a.lastCheckin)
          ? h('span', { className: 'wbx-mini-chip', 'data-tone': 'ok' }, `Buddy 加油站·已领`)
          : h('span', { className: 'wbx-mini-chip' }, 'Buddy 加油站·未签'),
        str(a.lastDailyChat)
          ? h('span', { className: 'wbx-mini-chip' }, '成长计划·有记录')
          : h('span', { className: 'wbx-mini-chip' }, '成长计划·无本地记录'))),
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
          daysLeft > 0 && daysLeft <= 7
            ? h('span', { className: 'wbx-mini-chip', 'data-tone': 'warn' }, `${Math.round(daysLeft)}天内到期`)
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
    sub: `共 ${fmtInt(total)} 条`,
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

  const allRows = arr(accounts.data && accounts.data.accounts)
  const slotRows = arr(proxySlots.data && proxySlots.data.slots)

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
              h(Btn, { mini: true, variant: 'primary', busy: busy === '添加', onClick: () => act('添加', '/accounts/login/start', {}) }, '添加'),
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
                      onEdit: (account, field) => setEditing({ kind: 'field', field, account }),
                      onCredits: account => setEditing({ kind: 'credits', account }),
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

          // ---- 签到与活跃记录 ----
          h('div', { id: 'wbx-activity-anchor' }, h(ActivityPanel, { accountOptions })),
        ),

    editing ? h('div', { className: 'wbx-modal-backdrop', onClick: () => setEditing(null) },
      h('div', { className: 'wbx-modal', onClick: event => event.stopPropagation() },
        h('h3', { className: 'wbx-modal-title' }, editingTitle(editing)),
        h(EditForm, {
          editing,
          onClose: () => setEditing(null),
          act,
          busy,
        }))) : null,
  )
}

function editingTitle(editing) {
  const e = obj(editing)
  if (e.kind === 'apikey') return '添加 API Key'
  if (e.kind === 'import') return '导入账号'
  if (e.kind === 'proxy') return '分配代理出口'
  if (e.kind === 'identity') return '切换所有出站身份'
  if (e.kind === 'credits') return `积分明细 · ${str(obj(e.account).nickname) || shortId(obj(e.account).uid)}`
  if (e.kind === 'field') {
    const label = e.field === 'note' ? '备注' : '分组'
    return `编辑${label} · ${str(obj(e.account).nickname) || shortId(obj(e.account).uid)}`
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
      : (e.kind === 'identity' ? 'WB' : ''),
  )
  const credits = obj(account.credits)
  const packages = arr(credits.packages)

  if (e.kind === 'credits') return h(CreditsDetail, { account, onClose: p.onClose })

  const copy = {
    apikey: { label: 'API Key', hint: '粘贴静态 API Key 后保存', path: '/accounts/add-api-key', body: v => ({ apiKey: v }) },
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
          } else {
            await p.act(copy.label, copy.path, copy.body(value), 'modal')
          }
          p.onClose()
        },
      }, '保存'),
    ),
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

/** A big labelled tile, used across all sections. */
function AutoTile(props) {
  const p = props || {}
  return h('div', { className: 'wbx-auto-tile', 'data-tone': p.tone || undefined },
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
    if (str(t.location)) parts.push(`目的地 ${str(t.location)}`)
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
  const updates = useLoader(async () => (await gwData('/updates')).payload, [], pollMs * 12)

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
          '开启时先试 deepseek-v4.1-flash，失败后按当前渠道目录顺序切换免费模型；关闭时直接使用免费模型。手工指定的候选序列不受此开关影响。'),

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
          label: '当前连续登录天数',
          value: summary.streak_days !== undefined ? `${fmtInt(summary.streak_days)} 天` : '—',
          sub: 'WorkBuddy 成长计划',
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
    h(Card, { title: '版本与更新' },
      updates.error ? h(Notice, { tone: 'bad' }, updates.error) : null,
      updates.data
        ? h('div', null,
            h(KV, { k: '当前版本', v: str(updates.data.current_version) || '—' }),
            h(KV, { k: '最新版本', v: str(updates.data.latest_version) || '—' }),
            h(KV, {
              k: '可更新',
              v: updates.data.update_available
                ? h(Pill, { tone: 'warn' }, '有新版本')
                : h(Pill, { tone: 'ok' }, '已是最新'),
            }),
            h(KV, { k: '上次检查', v: str(updates.data.last_success) || str(updates.data.last_attempt) || '—' }),
            str(updates.data.last_error)
              ? h(KV, { k: '上次错误', v: h('span', { style: { color: 'var(--wbx-bad)' } }, str(updates.data.last_error)) })
              : null,
            h('div', { className: 'wbx-row' },
              h(Btn, {
                mini: true,
                busy: busy === '检查更新',
                onClick: () => act('检查更新', '/updates/check', {}, [updates.reload]),
              }, '立即检查'),
              str(updates.data.release_url)
                ? h('a', {
                    className: 'wbx-btn wbx-btn--quiet wbx-btn--mini',
                    href: str(updates.data.release_url),
                    target: '_blank',
                    rel: 'noreferrer',
                  }, '发布页 ↗')
                : null))
        : (updates.loading ? h(Skeleton, { rows: 3 }) : h(Empty, null, '网关未报告版本信息')),
    ),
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
                return h('tr', { key: `${str(item.at)}-${index}` },
                  h('td', { className: 'wbx-mono', title: fmtTime(item.at) }, fmtTime(item.at)),
                  h('td', { title: str(item.model) }, str(item.model) || '—'),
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

    h(Card, { title: 'API Key', sub: apiKeys.length > 0 ? `${fmtInt(apiKeys.length)} 个` : '' },
      apiKeys.length === 0
        ? (gatewaySettings.data ? h(Empty, null, '网关未返回 API Key 列表（可能未登录或未启用多 Key）') : h(Skeleton, { rows: 2 }))
        : h('div', { className: 'wbx-table-wrap' },
            h('table', { className: 'wbx-table' },
              h('thead', null, h('tr', null,
                h('th', null, '名称'), h('th', null, '出口'), h('th', null, '密钥'),
                h('th', null, '模型限制'), h('th', { className: 'wbx-num' }, '并发'), h('th', null, '状态'))),
              h('tbody', null, apiKeys.map((row, index) => {
                const item = obj(row)
                const models = arr(item.models)
                return h('tr', { key: str(item.id) || index },
                  h('td', null, str(item.name) || '—'),
                  h('td', null, str(item.realm) || '通用'),
                  h('td', { className: 'wbx-mono' }, str(item.masked) || '—'),
                  h('td', { title: models.join(', ') }, models.length > 0 ? models.join(', ') : '不限'),
                  h('td', { className: 'wbx-num' }, num(item.concurrency_limit) > 0 ? fmtInt(item.concurrency_limit) : '—'),
                  h('td', null, h(Chip, { tone: item.enabled === false ? 'idle' : 'ok' }, item.enabled === false ? '已停用' : '启用')))
              })))),
      h('p', { className: 'wbx-muted' }, 'API Key 的增删改在网关原看板「设置」页完成；这里只读展示，避免两处并发写入互相覆盖。'),
    ),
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
        h('span', { className: 'wbx-row-end' }),
        str(logs.data && logs.data.stored) && mode === 'db'
          ? h('span', { className: 'wbx-muted' }, `库内 ${fmtInt(logs.data.stored)} 条 · ${fmtCompact(logs.data.db_bytes)} B`)
          : null,
      ),
    ),
  )
}

    // ===== src/client/08-shell.js =====
// ---------------------------------------------------------------------------
// Panel shell — header, tab strip, and the connect gate that stands in for the
// modules until the gateway answers with a panel session.
// ---------------------------------------------------------------------------

const TABS = [
  { id: 'overview', label: '总览' },
  { id: 'gateway', label: '网关' },
  { id: 'accounts', label: '账号' },
  { id: 'usage', label: '用量' },
  { id: 'automation', label: '自动化' },
  { id: 'settings', label: '设置' },
  { id: 'logs', label: '日志' },
]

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

function HubPanel(props) {
  const p = props || {}
  const [tab, setTab] = React.useState('overview')
  const [theme, setTheme] = React.useState(() => detectTheme())
  const [configVersion, setConfigVersion] = React.useState(0)
  /** '' means "follow the gateway's default exit". Shared with 网关. */
  const [realmView, setRealmView] = React.useState('')

  const status = useLoader(fetchStatus, [configVersion], 20000)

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

  const ready = gateway.reachable === true && gateway.authenticated === true

  const shared = {
    pollSeconds,
    onConfigChange: () => setConfigVersion(v => v + 1),
    // The realm currently in view is ONE value shared by 总览 and 网关: choosing a
    // realm card on the overview is what decides which catalog the gateway page
    // shows, so the two can never disagree.
    realmView,
    setRealmView,
  }

  let body
  // 设置 stays reachable while the gateway is offline or logged out: it owns the
  // gateway URL, the launch directory and the password, which are exactly the
  // things a user needs in order to fix an unreachable gateway.
  if (tab === 'settings') {
    body = h(SettingsModule, shared)
  } else if (!ready) {
    body = h(ConnectGate, { status: statusData, onConnected: () => { void status.reload(); setConfigVersion(v => v + 1) } })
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
      h('div', { className: 'wbx-head-mark' }, h(HubMark, { size: 20 })),
      h('div', { className: 'wbx-head-text' },
        h('h1', { className: 'wbx-head-title' }, 'WorkBuddy 中枢'),
        h('p', { className: 'wbx-head-sub' },
          '本机 workbuddy2api-hub 网关的控制台：总览、网关、账号、用量、自动化、设置与日志。'),
      ),
      h('div', { className: 'wbx-head-side' },
        h(Pill, { tone: gateway.reachable ? (gateway.authenticated ? 'ok' : 'warn') : 'bad' },
          gateway.reachable ? (gateway.authenticated ? '在线' : '未登录') : '离线'),
        realmText ? h(Chip, null, realmText) : null,
        accountText ? h(Chip, null, accountText) : null,
        h(Btn, { mini: true, variant: 'quiet', busy: status.loading, onClick: () => status.reload() }, '刷新'),
      ),
    ),
    h('div', { className: 'wbx-tabs', role: 'tablist' },
      TABS.map(item => h('button', {
        key: item.id,
        type: 'button',
        role: 'tab',
        className: 'wbx-tab',
        'data-active': tab === item.id ? 'true' : 'false',
        'aria-selected': tab === item.id ? 'true' : 'false',
        disabled: !ready && item.id !== 'settings' && item.id !== 'overview',
        onClick: () => setTab(item.id),
      }, item.label))),
    h('div', { className: 'wbx-body' }, body),
  )
}

// ---------------------------------------------------------------------------
// Sidebar entry icon — drawn with currentColor so it follows the host theme.
// A hub: one node feeding three downstream lanes.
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
    h('circle', { cx: 5.5, cy: 12, r: 2.4, fill: 'currentColor', opacity: 0.95 }),
    h('path', { d: 'M7.9 12h3.4M11.3 12l4.4-4.6M11.3 12l4.4 4.6M11.3 12h4.6', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
    h('circle', { cx: 18.2, cy: 6.4, r: 1.9, fill: 'currentColor', opacity: 0.8 }),
    h('circle', { cx: 18.2, cy: 12, r: 1.9, fill: 'currentColor', opacity: 0.95 }),
    h('circle', { cx: 18.2, cy: 17.6, r: 1.9, fill: 'currentColor', opacity: 0.8 }),
  )
}

/** The rail button. `props.label` is supplied by the sidebar; we keep the glyph. */
function SidebarEntry(props) {
  const p = props || {}
  return h('span', {
    title: p.label || 'WorkBuddy 中枢',
    style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' },
  }, h(HubMark, { size: num(p.size) || 18 }))
}

// ---------------------------------------------------------------------------
// registration
// ---------------------------------------------------------------------------
const PLUGIN_ID = 'dsh-workbuddy-hub'

return {
  name: PLUGIN_ID,
  inject: ['slots'],
  apply(ctx) {
    // One rail icon whose id also addresses the central panel below.
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
      { name: 'sidebar.panellist', id: PLUGIN_ID, order: 28, label: 'WorkBuddy 中枢' },
      SidebarEntry,
    ))
    ctx.slots.inject('main', () => ctx.slots.register(
      { name: 'main', key: PLUGIN_ID },
      HubPanel,
    ))
  },
}

  },
})

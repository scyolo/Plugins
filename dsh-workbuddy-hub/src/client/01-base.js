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

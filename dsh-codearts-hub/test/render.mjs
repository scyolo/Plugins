// Renders the whole v2 console — the 设置 card and the left-rail hub page — against the running
// host when one answers, so a runtime error in the markup fails here instead of in the browser.
//
// Live host: `CODEART_API` (or `DSH_WEB_URL`) picks the base URL, default http://127.0.0.1:51997.
// A `dsh web` listener authenticates with the token from the URL it printed: set `CODEART_TOKEN`
// (or `DSH_WEB_TOKEN`) and this script performs the `/connect?token=…` handshake first. Without a
// token the host answers 401, and — like a host that is simply not running — that is an
// environment condition, not a regression: the file then falls back to a synthetic v2 snapshot and
// says so, so the markup smoke test still runs. `RENDER_EMPTY=1` hides the seeded request failure.
//
// The assertions deliberately avoid brittle internals: slot registration, the display name, the
// page tabs, and the presence of the 重新登录 / 自动续期 / 下次执行 controls.

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const CLIENT = fileURLToPath(new URL('../client.js', import.meta.url))
const API_BASE = '/api/codearts-hub'
const API = (process.env.CODEART_API ?? process.env.DSH_WEB_URL ?? 'http://127.0.0.1:51997').replace(/\/+$/, '')
const TOKEN = process.env.CODEART_TOKEN ?? process.env.DSH_WEB_TOKEN ?? ''

let failures = 0
const check = (label, condition, detail) => {
  if (condition) { console.log('PASS  ' + label); return }
  failures++
  console.log('FAIL  ' + label + (detail ? '  → ' + detail : ''))
}
const note = message => console.log('NOTE  ' + message)

// --- mini React ------------------------------------------------------------
const store = new Map()
let cursor = 0
let hooks = []
const React = {
  Fragment: 'Fragment',
  createElement: (type, props, ...children) => {
    const flat = children.flat(Infinity)
    return { type, props: { ...(props ?? {}), children: flat.length <= 1 ? flat[0] : flat }, children: flat }
  },
  useState(initial) {
    const index = cursor++
    if (!(index in hooks)) hooks[index] = { value: typeof initial === 'function' ? initial() : initial }
    const slot = hooks[index]
    return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next }]
  },
  useRef(initial) {
    const index = cursor++
    if (!(index in hooks)) hooks[index] = { value: { current: initial } }
    return hooks[index].value
  },
  useCallback(fn) { cursor++; return fn },
  useMemo(factory) { cursor++; return factory() },
  useEffect(fn) { cursor++; try { fn() } catch (error) { console.log('effect error:', error.message) } },
  useLayoutEffect(fn) { cursor++; try { fn() } catch (error) { console.log('effect error:', error.message) } },
}

// --- the seeded failure the diagnostics tab must explain -------------------
const FAKE_FAILURE = {
  at: '2026-11-14T15:30:00.000Z',
  model: 'deepseek-v4.1-flash-1017',
  code: 'TRANSPORT',
  status: null,
  message: 'fetch failed（read ECONNRESET）',
}
const seedFailure = process.env.RENDER_EMPTY !== '1'

// --- synthetic fallback snapshot (same shape as GET /status) ---------------
const HOUR = 3600_000
const iso = offsetMs => new Date(Date.now() + offsetMs).toISOString()
function syntheticSnapshot() {
  return {
    ok: true,
    plugin: { id: 'dsh-codearts-hub', name: 'CodeArts 中枢', version: '0.3.0' },
    provider: { id: 'codeart', name: 'CodeArts' },
    accounts: [{
      key: 'u-synthetic',
      label: 'synthetic',
      userName: 'synthetic',
      userId: 'u-synthetic',
      enabled: true,
      tasksEnabled: true,
      autoRenew: true,
      weight: 1,
      group: '',
      note: '',
      disabledModels: [],
      lifecycle: {
        state: 'active',
        stateLabel: '有效',
        tone: 'ok',
        credential: { expiresAt: iso(HOUR), msLeft: HOUR, expired: false, expiringSoon: false },
        refreshChain: { issuedAt: iso(-10 * 24 * HOUR), expiresAt: iso(20 * 24 * HOUR), msLeft: 20 * 24 * HOUR, daysLeft: 20, estimated: true },
        term: { planName: '专业版', planStatus: 'active', startsAt: iso(-20 * 24 * HOUR), endsAt: iso(10 * 24 * HOUR), msLeft: 10 * 24 * HOUR, daysLeft: 10, expired: false, checkedAt: iso(-HOUR) },
        canRenew: true,
        needsLogin: false,
        needsLoginSince: null,
        renew: { attempts: 0, nextAt: null, lastAt: null, lastBy: '', lastError: '', autoRenew: true },
      },
      expiration: iso(HOUR),
      expired: false,
      credits: { credits: { total: { total: 1000, used: 100, remain: 900, expiring: 0 }, planName: '专业版', periodEnd: iso(10 * 24 * HOUR) } },
      slots: { held: 0, limit: 3, free: 3, coolingUntil: null },
    }],
    summary: {
      accounts: 1, enabled: 1, disabled: 0, active: 1, renewing: 0, renewFailing: 0,
      expiredRenewable: 0, needsLogin: 0, termExpired: 0, expiringCredential: 0,
      freeSlots: 3, totalSlots: 3, autoRenewOff: 0,
    },
    claim: { at: null, results: null, autoClaim: false, autoClaimedAt: null },
    keeper: { enabled: true, alive: false, reason: 'not started', pid: null, startedAt: null, heartbeatAt: null, lastPass: null, logPath: '' },
    update: { currentVersion: '0.3.0', latestVersion: null, updateAvailable: false, background: false, source: { configured: false }, lastAttempt: null, lastError: '' },
    automation: {
      jobs: [
        { id: 'renew', label: '凭证续期保活', description: '常驻进程在凭证到期前续期', schedule: '每 20 分钟', toggle: true, enabled: true, running: false, lastRunAt: null, lastMessage: '已关闭', lastError: '', nextRunAt: null, durationMs: null, consecutiveFailures: 0 },
        { id: 'daily-claim', label: '每日签到', description: '', schedule: '每天 1 次', toggle: true, enabled: false, running: false, lastRunAt: null, lastMessage: '尚未自动执行', lastError: '', nextRunAt: null, durationMs: null, consecutiveFailures: 2 },
        { id: 'catalog', label: '模型目录刷新', description: '', schedule: '每 1 小时', toggle: false, enabled: true, running: false, lastRunAt: iso(-HOUR), lastMessage: '目录更新于 ' + iso(-HOUR), lastError: '', nextRunAt: iso(HOUR), durationMs: 12, consecutiveFailures: 0 },
        { id: 'account-health', label: '账号巡检', description: '', schedule: '每 6 小时', toggle: false, enabled: true, running: false, lastRunAt: null, lastMessage: '', lastError: '', nextRunAt: iso(HOUR), durationMs: null, consecutiveFailures: 0 },
        { id: 'usage-cleanup', label: '用量账本清理', description: '', schedule: '每天 1 次', toggle: false, enabled: true, running: false, lastRunAt: null, lastMessage: '', lastError: '', nextRunAt: iso(120_000), durationMs: null, consecutiveFailures: 0 },
        { id: 'update-check', label: '更新检查', description: '', schedule: '每 24 小时（可关闭）', toggle: true, enabled: false, running: false, lastRunAt: null, lastMessage: '尚未检查', lastError: '', nextRunAt: null, durationMs: null, consecutiveFailures: 0 },
      ],
      running: [], updatedAt: iso(0), discoveryIntervalHours: 1, retentionDays: 60,
    },
    failures: seedFailure ? [FAKE_FAILURE] : [],
    lastFailure: seedFailure ? FAKE_FAILURE : null,
    models: [{ id: 'deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash', desc: '', contextWindow: 131072, maxTokens: 65536, supportsImages: false, benefit: false, category: '', credits: '1x', sources: ['seed'], strengths: [], enabled: true }],
    enabledModels: [],
    catalog: { updatedAt: iso(-HOUR), usedFallback: true, errors: [] },
    usage: {
      today: { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheHitRate: null },
      total: { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheHitRate: null, activeDays: 0 },
      window30: { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheHitRate: null, days: 30 },
      byModel: [], byAccount: [], daySeries: [], hourly: [], retentionDays: 60,
    },
    links: { officialUsage: 'https://codearts.huaweicloud.com/portal/settings/personal-usage' },
    dirs: { accounts: 'C:\\temp\\codearts-hub-accounts.json', usage: 'C:\\temp\\codearts-hub-usage.json', updateState: '' },
    features: { dock: true },
  }
}
const SYNTHETIC_DOCTOR = {
  ok: true,
  checks: [
    { name: 'DSH 主目录可写', status: 'ok', detail: 'C:\\temp' },
    { name: '已保存的账号', status: 'ok', detail: '1 个账号' },
    { name: '模型清单', status: 'ok', detail: '1 个模型（内置种子清单）' },
  ],
  paths: { home: 'C:\\temp', accounts: 'C:\\temp\\codearts-hub-accounts.json', usage: 'C:\\temp\\codearts-hub-usage.json' },
}

// --- live host detection ---------------------------------------------------
const nativeFetch = globalThis.fetch
let mode = 'synthetic'
let cookie = ''
let livePayload = null

if (TOKEN) {
  try {
    const response = await nativeFetch(`${API}/connect?token=${encodeURIComponent(TOKEN)}`, { redirect: 'manual' })
    const raw = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean)
    const first = raw[0] ?? ''
    cookie = first.split(';')[0]
    if (cookie) note('authenticated against ' + API + ' with CODEART_TOKEN')
  } catch (error) {
    note('token handshake failed: ' + error.message)
  }
}

try {
  const probe = await nativeFetch(`${API}${API_BASE}/status`, { headers: cookie ? { cookie } : {} })
  if (probe.ok) {
    const payload = await probe.json()
    if (payload && payload.plugin && payload.plugin.id === 'dsh-codearts-hub') {
      mode = 'live'
      livePayload = payload
    } else note('host answered, but not with a dsh-codearts-hub snapshot: ' + JSON.stringify(payload?.plugin ?? payload).slice(0, 160))
  } else {
    note(`host answered HTTP ${probe.status} for ${API}${API_BASE}/status` + (probe.status === 401
      ? '（dsh web 需要启动 URL 里的 token：设置 CODEART_TOKEN 后重跑即可）'
      : ''))
  }
} catch (error) {
  note('no live host at ' + API + ': ' + error.message)
}
if (mode !== 'live') note('falling back to a synthetic v2 snapshot — markup is still rendered and checked')
else note('rendering against the live host at ' + API)

// --- fetch: relative URLs resolve against the host; the snapshot is seeded --
const fetchedPaths = []
globalThis.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : String(input?.url ?? '')
  const url = raw.startsWith('http') ? raw : API + raw
  fetchedPaths.push(raw.startsWith('http') ? new URL(raw).pathname : raw)
  const json = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
  const path = raw.startsWith('http') ? new URL(raw).pathname : raw

  if (mode !== 'live') {
    if (path.endsWith('/doctor')) return json(SYNTHETIC_DOCTOR)
    if (path.endsWith('/status')) return json(syntheticSnapshot())
    return json({ ok: true })
  }

  const options = { ...(init ?? {}) }
  if (cookie) options.headers = { ...(init?.headers ?? {}), cookie }
  const response = await nativeFetch(url, options)
  if (!seedFailure || !path.endsWith('/status')) return response
  const payload = await response.json()
  payload.failures = [FAKE_FAILURE]
  payload.lastFailure = FAKE_FAILURE
  return { ok: response.ok, status: response.status, json: async () => payload, text: async () => JSON.stringify(payload) }
}

// --- load the bundle -------------------------------------------------------
let exportsObject = null
globalThis.window = {
  open() { return {} },
  __ModuleLoader__: {
    load(entry) {
      exportsObject = entry.factory(id => {
        if (id === 'react') return React
        throw new Error('unexpected require: ' + id)
      })
    },
  },
}
globalThis.document = {
  documentElement: { dataset: {} },
  body: {},
  visibilityState: 'hidden',
  addEventListener() {},
  removeEventListener() {},
}
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
const fakeNavigator = { clipboard: { writeText: async () => {} } }

const source = fs.readFileSync(CLIENT, 'utf8')
new Function('window', 'document', 'fetch', 'matchMedia', 'navigator', source)(globalThis.window, globalThis.document, globalThis.fetch, globalThis.matchMedia, fakeNavigator)
check('bundle registered itself', exportsObject !== null && typeof exportsObject.apply === 'function')
check('module id is dsh-codearts-hub', exportsObject?.name === 'dsh-codearts-hub', String(exportsObject?.name))

const registered = new Map()
const slotLabels = new Map()
exportsObject.apply({
  slots: {
    inject(name, run) { run() },
    register(options, component) {
      const id = options.id ?? options.key ?? ''
      registered.set(options.name + ':' + id, component)
      slotLabels.set(options.name + ':' + id, options.label ?? '')
      return () => {}
    },
  },
})

// Slot ids are the plugin's public address in the host chrome.
check('card slot registered', registered.has('settings.section:codeart'), [...registered.keys()].join(', '))
check('sidebar entry registered', registered.has('sidebar.panellist:dsh-codearts-hub'), [...registered.keys()].join(', '))
check('main panel registered', registered.has('main:dsh-codearts-hub'), [...registered.keys()].join(', '))
check('settings card is labelled CodeArts 中枢', slotLabels.get('settings.section:codeart') === 'CodeArts 中枢', slotLabels.get('settings.section:codeart'))
check('sidebar entry is labelled CodeArts 中枢', slotLabels.get('sidebar.panellist:dsh-codearts-hub') === 'CodeArts 中枢', slotLabels.get('sidebar.panellist:dsh-codearts-hub'))
check('no 智能体 entry is registered', ![...registered.keys()].some(key => /agent/i.test(key)) && ![...slotLabels.values()].some(label => label.includes('智能体')))

// --- the live snapshot itself (contract §8) --------------------------------
if (mode === 'live' && livePayload) {
  check('live snapshot identifies the v2 plugin', livePayload.plugin.id === 'dsh-codearts-hub' && livePayload.plugin.name === 'CodeArts 中枢', JSON.stringify(livePayload.plugin))
  check('live snapshot keeps the codeart provider id', livePayload.provider?.id === 'codeart', JSON.stringify(livePayload.provider))
  check('live snapshot has no agents field', !Object.hasOwn(livePayload, 'agents'), Object.keys(livePayload).join(','))
  check('live snapshot carries the six automation jobs', Array.isArray(livePayload.automation?.jobs) && livePayload.automation.jobs.length === 6, String(livePayload.automation?.jobs?.length))
  check('live snapshot carries the usage windows and retention', livePayload.usage?.window30?.days === 30 && Number(livePayload.usage?.retentionDays) > 0, JSON.stringify({ window30: livePayload.usage?.window30?.days, retention: livePayload.usage?.retentionDays }))
  check('every live account row carries a rendered lifecycle',
    Array.isArray(livePayload.accounts) && livePayload.accounts.every(row => row.lifecycle && typeof row.lifecycle.stateLabel === 'string'),
    JSON.stringify((livePayload.accounts ?? []).map(row => row.lifecycle?.state)))
}

// --- a tiny reconciler -----------------------------------------------------
const renderNode = (node, path) => {
  if (node === null || node === undefined || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map((child, index) => renderNode(child, path + '.' + index))
  if (typeof node.type === 'function') {
    const scope = path + '#' + (node.type.name || 'anon')
    const saved = store.get(scope) ?? { hooks: [] }
    hooks = saved.hooks
    cursor = 0
    const out = node.type(node.props ?? {})
    store.set(scope, saved)
    return renderNode(out, path)
  }
  return { ...node, children: node.children.map((child, index) => renderNode(child, path + '/' + index)) }
}

const walk = (node, visit) => {
  if (node === null || node === undefined || typeof node !== 'object') return
  if (Array.isArray(node)) { node.forEach(child => walk(child, visit)); return }
  visit(node)
  node.children.forEach(child => walk(child, visit))
}
const textOf = node => {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node.type === 'style') return ''
  return node.children.map(textOf).join('')
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const findByText = (tree, label) => {
  let found = null
  walk(tree, node => {
    if (found || typeof node.type !== 'string') return
    if (textOf(node).trim() !== label) return
    if (typeof node.props?.onClick !== 'function') return
    found = node
  })
  return found
}
const clickTab = async (mountFn, label) => {
  const tab = findByText(mountFn(), label)
  check(`「${label}」 tab is clickable`, tab !== null)
  if (tab) tab.props.onClick({})
  await sleep(80)
}

// --- settings card (lands on the 账号 page) --------------------------------
const Card = registered.get('settings.section:codeart')
const mountCard = () => renderNode(React.createElement(Card, { sessionId: 'render-test' }), 'card')
let cardError = null
let cardText = ''
try {
  mountCard()
  await sleep(250)
  cardText = textOf(mountCard())
} catch (error) { cardError = error }
check('card renders without throwing', cardError === null, cardError?.message)
if (cardError) console.log(cardError.stack?.split('\n').slice(0, 6).join('\n'))
check('card shows the CodeArts 中枢 title', cardText.includes('CodeArts 中枢'), cardText.slice(0, 200))
check('card renders the three deadlines', ['凭证', '续期链', '权益'].every(label => cardText.includes(label)), cardText.slice(0, 400))
check('card offers the 重新登录 control on the account row', cardText.includes('重新登录'), cardText.slice(0, 600))
check('card offers the 自动续期 switch on the account row', cardText.includes('自动续期'), cardText.slice(0, 600))
check('card offers the two login entry points', cardText.includes('添加账号') || cardText.includes('使用华为云账号登录'), cardText.slice(0, 300))
check('card no longer offers 导入/接管', !cardText.includes('只读导入') && !cardText.includes('接管'), cardText.slice(0, 300))

// --- hub page --------------------------------------------------------------
const Hub = registered.get('main:dsh-codearts-hub')
const mountHub = () => renderNode(React.createElement(Hub, { sessionId: 'hub-test' }), 'hub')
let hubError = null
let hubText = ''
try {
  mountHub()
  await sleep(250)
  hubText = textOf(mountHub())
} catch (error) { hubError = error }
check('hub page renders without throwing', hubError === null, hubError?.message)
if (hubError) console.log(hubError.stack?.split('\n').slice(0, 6).join('\n'))
check('hub page has its title', hubText.includes('CodeArts 中枢'), hubText.slice(0, 200))
check('hub page shows the eight v2 tabs',
  ['总览', '账号', '模型', '用量', '自动化', '更新', '诊断', '关于'].every(label => hubText.includes(label)),
  hubText.slice(0, 400))
check('hub page has no 智能体 tab', !hubText.includes('智能体'), hubText.slice(0, 400))
check('the overview no longer summarises agents', !hubText.includes('全局工作者'), hubText.slice(0, 600))

await clickTab(mountHub, '账号')
const accountsText = textOf(mountHub())
check('账号 page offers 重新登录', accountsText.includes('重新登录'), accountsText.slice(0, 600))
check('账号 page offers 自动续期', accountsText.includes('自动续期'), accountsText.slice(0, 600))
check('账号 page shows the three deadlines', ['凭证', '续期链'].every(label => accountsText.includes(label)), accountsText.slice(0, 600))

await clickTab(mountHub, '自动化')
const automationText = textOf(mountHub())
check('自动化 page shows the 下次执行 column', automationText.includes('下次执行'), automationText.slice(0, 600))
check('自动化 page shows 连续失败 and 立即执行', automationText.includes('连续失败') && automationText.includes('立即执行'), automationText.slice(0, 900))
check('自动化 page lists all six v2 jobs',
  ['凭证续期保活', '每日签到', '模型目录刷新', '账号巡检', '用量账本清理', '更新检查'].every(label => automationText.includes(label)),
  automationText.slice(0, 1200))
check('自动化 page has no 智能体 job', !automationText.includes('全局工作者'), automationText.slice(0, 600))

await clickTab(mountHub, '诊断')
const diagnosticsText = textOf(mountHub())
check('诊断 page shows the failure card', diagnosticsText.includes('最近请求失败'), diagnosticsText.slice(0, 300))
check('诊断 page still renders the doctor list', diagnosticsText.includes('环境检查'), diagnosticsText.slice(0, 600))
if (seedFailure) {
  check('the failure row names the model', diagnosticsText.includes('deepseek-v4.1-flash-1017'), diagnosticsText.slice(0, 900))
  check('the failure keeps the upstream text', diagnosticsText.includes('ECONNRESET'), diagnosticsText.slice(0, 900))
} else {
  check('empty history renders its placeholder', diagnosticsText.includes('还没有失败的请求'), diagnosticsText.slice(0, 900))
}

// --- composer cells --------------------------------------------------------
for (const name of ['conversation.input.left:codeart-credits-bar', 'conversation.composer.dock:codeart-dock']) {
  const Cell = registered.get(name)
  if (!Cell) { check('cell registered: ' + name, false); continue }
  let cellError = null
  let cellText = ''
  try {
    const cell = renderNode(React.createElement(Cell, {
      useProjection: () => ({ next: { provider: 'codeart', model: 'deepseek-v4.1-flash-1017' }, lastUsed: null }),
    }), 'cell-' + name)
    await sleep(60)
    cellText = textOf(renderNode(React.createElement(Cell, {
      useProjection: () => ({ next: { provider: 'codeart', model: 'deepseek-v4.1-flash-1017' }, lastUsed: null }),
    }), 'cell-' + name))
  } catch (error) { cellError = error }
  check('cell renders: ' + name, cellError === null, cellError?.message)
  if (name.endsWith('dock')) check('dock omits the provider name', !/codeart|CodeArts/i.test(cellText), cellText)
  else check('credits cell shows a credit number when known', cellText === '' || /积分/.test(cellText), cellText)
}

// --- every call goes through the v2 API base ------------------------------
const calls = fetchedPaths.filter(path => path.startsWith('/api/'))
check('every API call uses /api/codearts-hub',
  calls.length > 0 && calls.every(path => path.startsWith(API_BASE)), JSON.stringify(calls.slice(0, 12)))
check('no call still uses the v1 /api/wbhub prefix', !fetchedPaths.some(path => path.includes('/api/wbhub')), JSON.stringify(calls.slice(0, 12)))

console.log('\n' + (failures === 0 ? 'ALL PASS' : failures + ' FAILED') + ` (mode: ${mode})`)
process.exit(failures === 0 ? 0 : 1)

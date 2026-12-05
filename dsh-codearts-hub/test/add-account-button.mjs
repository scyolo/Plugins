// The v2 account controls, driven end to end inside the bundle itself (offline).
//
// What must hold no matter which host build answers:
//   1. 「添加账号」 is a *different* account: it posts `{ mode: 'add' }` and the browser is sent
//      through  auth.huaweicloud.com/authui/logout?service=<authorize url>, otherwise the portal
//      silently re-approves whoever is already signed in (the "clicked login, got the old
//      account" bug). A host that forgets to wrap the URL is wrapped client-side;
//   2. 「用当前浏览器账号登录」 posts `{ mode: 'current' }` and keeps the session;
//   3. each row's 「重新登录」 posts `{ action: 'relogin', keys: [key] }` and opens the returned
//      authorize page for that one account;
//   4. each row's 「自动续期」 switch posts `{ action: 'set-auto-renew', keys: [key], enabled }`;
//   5. 「复制链接」 hands out a *plain* authorize URL (no logout step) so an incognito window can
//      use it, minting a fresh attempt when none is pending.
//
// Runs offline: `fetch`, `window.open`, the clipboard and React are stand-ins.

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const CLIENT = fileURLToPath(new URL('../client.js', import.meta.url))
const API_PREFIX = '/api/codearts-hub'

let failures = 0
const check = (label, condition, detail) => {
  if (condition) { console.log('PASS  ' + label); return }
  failures++
  console.log('FAIL  ' + label + (detail ? '  → ' + detail : ''))
}

// --- mini React ------------------------------------------------------------
const store = new Map()
let cursor = 0
let hooks = []
const React = {
  Fragment: 'Fragment',
  // React puts children on `props.children`; the bundle's small components read it (Btn does),
  // so the stand-in must do the same or every button renders empty.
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

// --- a v2 snapshot ---------------------------------------------------------
const AUTHORIZE = 'https://codearts.huaweicloud.com/portal/authorize?theme=2&client_id=codearts-agent&port=51234&ticket_id=s1'
const LOGOUT_PREFIX = 'https://auth.huaweicloud.com/authui/logout?service='
const RELOGIN_AUTHORIZE = 'https://codearts.huaweicloud.com/portal/authorize?theme=2&client_id=codearts-agent&port=51235&ticket_id=s2'
const HOUR = 3600_000
const iso = offsetMs => new Date(Date.now() + offsetMs).toISOString()

function activeLifecycle() {
  return {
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
  }
}

function snapshot() {
  return {
    ok: true,
    plugin: { id: 'dsh-codearts-hub', name: 'CodeArts 中枢', version: '0.3.0' },
    provider: { id: 'codeart', name: 'CodeArts' },
    accounts: [{
      key: 'u-existing',
      label: 'hw-old',
      userName: 'hw-old',
      userId: 'u-existing',
      enabled: true,
      tasksEnabled: true,
      autoRenew: true,
      weight: 1,
      group: '',
      note: '',
      disabledModels: [],
      lifecycle: activeLifecycle(),
      expiration: iso(HOUR),
      expired: false,
      credits: {
        credits: { total: { total: 1000, used: 100, remain: 900, expiring: 0 }, planName: '专业版', periodEnd: iso(10 * 24 * HOUR) },
        welfare: { claimedToday: false, claimable: true, amount: 10 },
      },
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
        { id: 'renew', label: '凭证续期保活', description: '', schedule: '每 20 分钟', toggle: true, enabled: true, running: false, lastRunAt: null, lastMessage: '', lastError: '', nextRunAt: null, durationMs: null, consecutiveFailures: 0 },
        { id: 'daily-claim', label: '每日签到', description: '', schedule: '每天 1 次', toggle: true, enabled: false, running: false, lastRunAt: null, lastMessage: '尚未自动执行', lastError: '', nextRunAt: null, durationMs: null, consecutiveFailures: 0 },
        { id: 'catalog', label: '模型目录刷新', description: '', schedule: '每 1 小时', toggle: false, enabled: true, running: false, lastRunAt: iso(-HOUR), lastMessage: '目录更新于 ' + iso(-HOUR), lastError: '', nextRunAt: iso(HOUR), durationMs: 12, consecutiveFailures: 0 },
        { id: 'account-health', label: '账号巡检', description: '', schedule: '每 6 小时', toggle: false, enabled: true, running: false, lastRunAt: null, lastMessage: '', lastError: '', nextRunAt: iso(HOUR), durationMs: null, consecutiveFailures: 0 },
        { id: 'usage-cleanup', label: '用量账本清理', description: '', schedule: '每天 1 次', toggle: false, enabled: true, running: false, lastRunAt: null, lastMessage: '', lastError: '', nextRunAt: iso(2 * 60_000), durationMs: null, consecutiveFailures: 0 },
        { id: 'update-check', label: '更新检查', description: '', schedule: '每 24 小时（可关闭）', toggle: true, enabled: false, running: false, lastRunAt: null, lastMessage: '尚未检查', lastError: '', nextRunAt: null, durationMs: null, consecutiveFailures: 0 },
      ],
      running: [],
      updatedAt: iso(0),
      discoveryIntervalHours: 1,
      retentionDays: 60,
    },
    failures: [],
    lastFailure: null,
    models: [{ id: 'deepseek-v4.1-flash-1017', name: 'DeepSeek V4.1 Flash', desc: '', contextWindow: 131072, maxTokens: 65536, supportsImages: false, benefit: false, category: '', credits: '', sources: ['seed'], strengths: [], enabled: true }],
    enabledModels: [],
    catalog: { updatedAt: iso(-HOUR), usedFallback: true, errors: [] },
    usage: {
      today: { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheHitRate: null },
      total: { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheHitRate: null, activeDays: 0 },
      window30: { requests: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheHitRate: null, days: 30 },
      byModel: [], byAccount: [],
      daySeries: [], hourly: [],
      retentionDays: 60,
    },
    links: { officialUsage: 'https://codearts.huaweicloud.com/portal/settings/personal-usage' },
    dirs: { accounts: '', usage: '', updateState: '' },
    features: { dock: true },
  }
}

// --- host stub -------------------------------------------------------------
const opened = []
let requests = []
/** `legacyHost: true` answers without `switchAccount`, like a host from before the v2 wrapper. */
let legacyHost = false

const json = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })

globalThis.fetch = async (input, init) => {
  const path = String(input)
  const body = init && init.body ? JSON.parse(init.body) : null
  requests.push({ path, body, method: (init && init.method) || 'GET' })
  if (path.endsWith('/status')) return json(snapshot())
  if (path.endsWith('/login')) {
    const mode = body && body.mode === 'add' ? 'add' : body && body.mode === 'relogin' ? 'relogin' : 'current'
    if (mode === 'add' && legacyHost) return json({ ok: true, state: 's1', url: AUTHORIZE })
    if (mode === 'add') {
      return json({ ok: true, state: 's1', url: LOGOUT_PREFIX + encodeURIComponent(AUTHORIZE), authorizeUrl: AUTHORIZE, switchAccount: true, mode: 'add', targetKey: '' })
    }
    return json({ ok: true, state: 's1', url: AUTHORIZE, authorizeUrl: AUTHORIZE, switchAccount: false, mode, targetKey: '' })
  }
  if (path.includes('/login/status')) return json({ ok: true, status: 'pending', message: '等待浏览器完成授权…' })
  if (path.endsWith('/accounts/action')) {
    const action = body && body.action
    if (action === 'relogin') {
      return json({ ok: true, action, key: 'u-existing', state: 's2', url: RELOGIN_AUTHORIZE, authorizeUrl: RELOGIN_AUTHORIZE, mode: 'relogin', switchAccount: false, targetKey: 'u-existing' })
    }
    return json({ ok: true, action, results: [{ key: 'u-existing', label: 'hw-old', ok: true, autoRenew: body && body.enabled }] })
  }
  return json({ ok: true })
}
const windowOpenCalls = []

// --- load the bundle -------------------------------------------------------
let exportsObject = null
globalThis.window = {
  open(url, target) { opened.push(url); windowOpenCalls.push(target); return {} },
  __ModuleLoader__: {
    load(entry) { exportsObject = entry.factory(id => { if (id === 'react') return React; throw new Error('unexpected require: ' + id) }) },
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
// Node exposes `navigator` as a getter on globalThis, so it is passed in as a parameter
// (shadowing the real one inside the bundle) instead of being assigned.
const fakeNavigator = { clipboard: { writeText: async text => { globalThis.__copied = text } } }

const source = fs.readFileSync(CLIENT, 'utf8')
new Function('window', 'document', 'fetch', 'matchMedia', 'navigator', source)(globalThis.window, globalThis.document, globalThis.fetch, globalThis.matchMedia, fakeNavigator)

const registered = new Map()
exportsObject.apply({
  slots: { inject(name, run) { run() }, register(options, component) { registered.set(options.name + ':' + (options.id ?? options.key ?? ''), component); return () => {} } },
})
check('the bundle registered its module id', exportsObject.name === 'dsh-codearts-hub', String(exportsObject.name))

// The settings card is the console embedded on the 账号 page.
const CARD = 'settings.section:codeart'
check('the settings card slot is registered', registered.has(CARD), [...registered.keys()].join(', '))

// --- tiny reconciler -------------------------------------------------------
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
const mount = props => renderNode(React.createElement(registered.get(CARD), props), 'root')
const mountFresh = props => renderNode(React.createElement(registered.get(CARD), props), 'fresh')

const walk = (node, visit) => {
  if (node === null || node === undefined || typeof node !== 'object') return
  if (Array.isArray(node)) { node.forEach(child => walk(child, visit)); return }
  visit(node)
  node.children.forEach(child => walk(child, visit))
}
const textOf = node => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node.type === 'style') return ''
  return node.children.map(textOf).join('')
}
const findByText = (tree, label) => {
  let found = null
  walk(tree, node => {
    if (found) return
    if (typeof node.type !== 'string') return
    if (textOf(node).trim() !== label) return
    if (typeof node.props?.onClick !== 'function') return
    found = node
  })
  return found
}
/** Find the `<input type=checkbox>` inside the label whose visible text is `label`. */
const findCheckbox = (tree, label) => {
  let found = null
  walk(tree, node => {
    if (found || node.type !== 'label') return
    const input = node.children.find(child => child && typeof child === 'object' && child.type === 'input')
    if (!input) return
    const text = node.children.filter(child => child !== input).map(textOf).join('').trim()
    if (text === label) found = input
  })
  return found
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const lastBody = path => {
  const hits = requests.filter(item => item.path.endsWith(path))
  return hits.length ? hits[hits.length - 1].body : null
}
const countRequests = path => requests.filter(item => item.path.endsWith(path)).length

// --- 1. the card renders the account with its three deadlines --------------
let tree = mount({ sessionId: 'add-account-test' })
await sleep(30)
tree = mount({ sessionId: 'add-account-test' })
let text = textOf(tree)
check('an existing account renders', text.includes('hw-old'), text.slice(0, 240))
check('the credential deadline renders', text.includes('凭证') && text.includes('后到期'), text.slice(0, 600))
check('the estimated refresh chain renders with its 估算 marker', text.includes('续期链') && text.includes('（估算）'), text.slice(0, 600))
check('the term deadline renders', text.includes('权益') && text.includes('天'), text.slice(0, 600))
check('「添加账号」 is offered once an account exists', text.includes('添加账号'))
check('the per-row 「重新登录」 action is offered', text.includes('重新登录'))
check('the per-row 「自动续期」 switch is offered', text.includes('自动续期'))

// --- 2. 添加账号 asks for the switching variant ---------------------------
{
  requests = []
  opened.length = 0
  const button = findByText(tree, '添加账号')
  check('the add button is clickable', button !== null)
  if (button) button.props.onClick({})
  await sleep(40)
  check('add-account asked the host for mode "add"',
    countRequests('/login') === 1 && lastBody('/login')?.mode === 'add', JSON.stringify(lastBody('/login')))
  check('the browser was opened at the SSO logout endpoint',
    opened.length === 1 && opened[0].startsWith(LOGOUT_PREFIX), JSON.stringify(opened))
  const service = opened.length ? decodeURIComponent(opened[0].slice(LOGOUT_PREFIX.length)) : ''
  check('the logout endpoint returns to the authorize page', service === AUTHORIZE, service)
  check('the popup opens in a new tab', windowOpenCalls[0] === '_blank')

  tree = mount({ sessionId: 'add-account-test' })
  check('a pending attempt replaces the label instead of stacking buttons',
    textOf(tree).includes('添加中…') && findByText(tree, '添加账号') === null, textOf(tree).slice(0, 300))
  check('the pending attempt says which account to sign in with',
    textOf(tree).includes('另一个华为云账号'), textOf(tree).slice(0, 400))
  const cancel = findByText(tree, '取消')
  check('a pending attempt can be cancelled', cancel !== null)
  if (cancel) { cancel.props.onClick({}); await sleep(20) }
  tree = mount({ sessionId: 'add-account-test' })
  check('the add button comes back after cancelling', findByText(tree, '添加账号') !== null)
}

// --- 3. a host that forgets the logout wrap is wrapped client-side --------
{
  legacyHost = true
  requests = []
  opened.length = 0
  const button = findByText(tree, '添加账号')
  if (button) button.props.onClick({})
  await sleep(40)
  check('a legacy host is still asked for mode "add"', lastBody('/login')?.mode === 'add', JSON.stringify(lastBody('/login')))
  check('with a legacy host the URL is wrapped once, here',
    opened.length === 1 && opened[0] === LOGOUT_PREFIX + encodeURIComponent(AUTHORIZE), JSON.stringify(opened))
  legacyHost = false
  const cancel = findByText(mount({ sessionId: 'add-account-test' }), '取消')
  if (cancel) { cancel.props.onClick({}); await sleep(20) }
  tree = mount({ sessionId: 'add-account-test' })
}

// --- 4. 用当前浏览器账号登录 keeps the session ----------------------------
{
  requests = []
  opened.length = 0
  const button = findByText(tree, '用当前浏览器账号登录')
  check('the re-login-as-current path is reachable', button !== null)
  if (button) button.props.onClick({})
  await sleep(40)
  check('current mode is posted as mode "current"', lastBody('/login')?.mode === 'current', JSON.stringify(lastBody('/login')))
  check('current mode opens the plain authorize page, not the logout endpoint',
    opened.length === 1 && opened[0] === AUTHORIZE, JSON.stringify(opened))
  const cancel = findByText(mount({ sessionId: 'add-account-test' }), '取消')
  if (cancel) { cancel.props.onClick({}); await sleep(20) }
  tree = mount({ sessionId: 'add-account-test' })
}

// --- 5. per-row 重新登录 targets one account ------------------------------
{
  requests = []
  opened.length = 0
  const button = findByText(tree, '重新登录')
  check('the relogin button is clickable', button !== null)
  if (button) button.props.onClick({})
  await sleep(40)
  check('relogin goes through the account action route with the row key',
    countRequests('/accounts/action') === 1
    && lastBody('/accounts/action')?.action === 'relogin'
    && JSON.stringify(lastBody('/accounts/action')?.keys) === JSON.stringify(['u-existing']),
    JSON.stringify(lastBody('/accounts/action')))
  check('relogin never posts a whole /login attempt in this mode',
    countRequests('/login') === 0, JSON.stringify(requests.map(item => item.path)))
  check('relogin opens the authorize page the host returned',
    opened.length === 1 && opened[0] === RELOGIN_AUTHORIZE, JSON.stringify(opened))
  const cancel = findByText(mount({ sessionId: 'add-account-test' }), '取消')
  if (cancel) { cancel.props.onClick({}); await sleep(20) }
  tree = mount({ sessionId: 'add-account-test' })
}

// --- 6. the 自动续期 switch posts a per-account flag ----------------------
{
  requests = []
  const box = findCheckbox(tree, '自动续期')
  check('the 自动续期 switch is a real checkbox', box !== null && box.props.type === 'checkbox')
  check('the switch starts on', box?.props.checked === true)
  if (box) box.props.onChange({ target: { checked: false } })
  await sleep(40)
  check('turning it off posts set-auto-renew for that account',
    countRequests('/accounts/action') === 1
    && lastBody('/accounts/action')?.action === 'set-auto-renew'
    && lastBody('/accounts/action')?.enabled === false
    && JSON.stringify(lastBody('/accounts/action')?.keys) === JSON.stringify(['u-existing']),
    JSON.stringify(lastBody('/accounts/action')))
}

// --- 7. 复制链接 hands out a *plain* authorize URL ------------------------
{
  // An idle card has no live loopback listener, so the button must mint a fresh attempt first.
  requests = []
  globalThis.__copied = ''
  let freshTree = mountFresh({ sessionId: 'add-account-test' })
  await sleep(30)
  freshTree = mountFresh({ sessionId: 'add-account-test' })
  const copy = findByText(freshTree, '复制链接')
  check('a copy button is offered', copy !== null)
  if (copy) copy.props.onClick({})
  await sleep(60)
  check('an idle card asks the host for a fresh attempt first',
    countRequests('/login') === 1 && lastBody('/login')?.mode === 'add', JSON.stringify(requests.map(item => item.path)))
  check('the copied link is the plain authorize URL', globalThis.__copied === AUTHORIZE, String(globalThis.__copied))
}

check('every request went through the v2 API base', requests.every(item => item.path.startsWith(API_PREFIX)), JSON.stringify(requests.map(item => item.path)))

console.log('\n' + (failures === 0 ? 'ALL PASS' : failures + ' FAILED'))
process.exit(failures === 0 ? 0 : 1)

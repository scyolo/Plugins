// Structural check for the account row's operation cell.
//
// The requirement is explicit: two lines — five action buttons on the first, the
// outbound identity plus Delete on the second. Wrapping (or a column too narrow)
// silently turns that into one button per line, which is hard to notice without
// looking, so assert it against a real render.
//
// Run: node scripts/account-layout-check.mjs
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const sourceDir = path.resolve(here, '..', 'src', 'client')

// ---- hook shim ------------------------------------------------------------
const frames = new Map()
let currentKey = ''
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
  Fragment: 'Fragment',
  useState(initial) {
    const frame = frames.get(currentKey) || []
    frames.set(currentKey, frame)
    const i = frame.index === undefined ? 0 : frame.index
    if (!(i in frame)) frame[i] = typeof initial === 'function' ? initial() : initial
    frame.index = i + 1
    return [frame[i], value => { frame[i] = typeof value === 'function' ? value(frame[i]) : value }]
  },
  useEffect(fn) {
    const frame = frames.get(currentKey) || []
    frames.set(currentKey, frame)
    const i = frame.index === undefined ? 0 : frame.index
    frame.index = i + 1
    frame.effects = frame.effects || []
    frame.effects.push(fn)
  },
  useMemo(fn) { const f = frames.get(currentKey) || []; frames.set(currentKey, f); f.index = (f.index ?? 0) + 1; return fn() },
  useCallback(fn) { const f = frames.get(currentKey) || []; frames.set(currentKey, f); f.index = (f.index ?? 0) + 1; return fn },
  useRef(value) {
    const frame = frames.get(currentKey) || []
    frames.set(currentKey, frame)
    const i = frame.index === undefined ? 0 : frame.index
    frame.index = i + 1
    if (!(i in frame)) frame[i] = { current: value }
    return frame[i]
  },
}

globalThis.window = {
  getComputedStyle: () => ({ getPropertyValue: () => '#f4f6f9' }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  scrollTo() {},
}
globalThis.document = {
  documentElement: {},
  getElementById: () => null,
  createElement: () => ({ click() {}, remove() {} }),
  body: { appendChild() {} },
}
globalThis.MutationObserver = class { observe() {} disconnect() {} }

// ---- load modules ---------------------------------------------------------
const parts = fs.readdirSync(sourceDir).filter(n => n.endsWith('.js') && n !== '08-shell.js').sort()
const body = parts.map(n => fs.readFileSync(path.join(sourceDir, n), 'utf8')).join('\n')
// eslint-disable-next-line no-new-func
const modules = new Function('React', 'h', body + '\n;return { AccountsModule, AccountTableRow };')(
  React, React.createElement,
)

// ---- live data ------------------------------------------------------------
function resolvePort() {
  const fromEnv = process.env.DSH_WEB_URL || process.env.DSH_WEB_GUI_URL
  if (fromEnv) {
    try {
      const port = Number(new URL(fromEnv).port)
      if (port) return [port]
    } catch { /* fall through */ }
  }
  return [51997, 64010, 8788]
}

function request(port, pathname, payload, method = 'POST') {
  return new Promise((resolve, reject) => {
    const text = payload === undefined ? undefined : JSON.stringify(payload)
    const headers = text === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers, timeout: 8000 }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    if (text !== undefined) req.write(text)
    req.end()
  })
}

let livePort = null
for (const port of resolvePort()) {
  try {
    const probe = await request(port, '/api/workbuddy-hub/status', undefined, 'GET')
    if (probe.status === 200) { livePort = port; break }
  } catch { /* next */ }
}
if (livePort === null) {
  console.error('no DSH host answered; skipping layout check')
  process.exit(1)
}

function gw(pathname, query) {
  return new Promise((resolve, reject) => {
    const text = JSON.stringify({ path: pathname, method: 'GET', query: query || {} })
    const req = http.request({
      host: '127.0.0.1', port: livePort, path: '/api/workbuddy-hub/call', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }, timeout: 30000,
    }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (e) { reject(e) } })
    })
    req.on('error', reject)
    req.write(text)
    req.end()
  })
}

const accountsPayload = await gw('/accounts', { realm: 'all' })
const accounts = (accountsPayload.data && accountsPayload.data.accounts) || []
if (accounts.length === 0) {
  console.error('no accounts returned; cannot check layout')
  process.exit(1)
}

// ---- render one row in isolation -----------------------------------------
const problems = []

function renderNode(node, depth = 0) {
  if (depth > 40 || node === null || node === undefined || node === false) return null
  if (typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map(child => renderNode(child, depth + 1))
  const { type, props, children } = node
  if (typeof type === 'function') {
    frames.clear()
    currentKey = 'row'
    let out
    try {
      out = type({ ...props, children: children && children.length ? children : props.children })
    } catch (error) {
      problems.push(`row render threw: ${error.message}`)
      return null
    }
    return renderNode(out, depth + 1)
  }
  return { type, props, children: (children || []).map(child => renderNode(child, depth + 1)) }
}

function find(node, predicate, out = []) {
  if (!node) return out
  if (Array.isArray(node)) { for (const child of node) find(child, predicate, out); return out }
  if (typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  for (const child of node.children || []) find(child, predicate, out)
  return out
}

const sample = accounts[0]
const tree = renderNode({
  type: modules.AccountTableRow,
  props: {
    account: sample,
    busy: '',
    selected: false,
    proxySlots: [],
    requestCount: 0,
    tokenCount: 0,
    cachedCount: 0,
    onToggle() {}, onAction() {}, onSetProxy() {}, onWeight() {}, onTasksToggle() {}, onEdit() {}, onCredits() {},
  },
  children: [],
})

const opsCell = find(tree, node => node.type === 'td' && node.props && node.props.className === 'wbx-td-ops')[0]
if (!opsCell) {
  problems.push('no td.wbx-td-ops found in the row')
} else {
  const rows = (opsCell.children || []).filter(child => child && typeof child === 'object' && String(child.props && child.props.className || '').includes('wbx-acct-ops'))
  if (rows.length !== 2) {
    problems.push(`expected 2 operation rows, found ${rows.length}`)
  } else {
    const [first, second] = rows
    // Btn is a function component, so it is already resolved to a native
    // `button` element in this tree.
    const firstButtons = (first.children || []).filter(child => child && child.type === 'button')
    if (firstButtons.length !== 5) {
      problems.push(`expected 5 buttons on the first line, found ${firstButtons.length}`)
    }
    const labels = firstButtons.map(btn => {
      const text = (btn.children || []).filter(c => typeof c === 'string').join('')
      return text
    })
    const expected = ['停用', '测试', '刷新凭证', '同步昵称', '导出']
    const sorted = [...labels].sort().join('|')
    if (sorted !== [...expected].sort().join('|')) {
      problems.push(`first-line buttons are ${JSON.stringify(labels)}, expected ${JSON.stringify(expected)}`)
    }
    const identitySpans = find(second, node => node.type === 'span' && node.props && node.props.className === 'wbx-identity').length
    if (identitySpans !== 3) {
      problems.push(`expected 3 identity chips (WB/VSC/CLI) on the second line, found ${identitySpans}`)
    }
    const secondButtons = (second.children || []).filter(child => child && child.type === 'button')
    if (secondButtons.length !== 1) {
      problems.push(`expected exactly the Delete button on the second line, found ${secondButtons.length}`)
    }
  }
}

// CSS assertions: nowrap on the rows and an explicit floor on the column.
const cssText = fs.readFileSync(path.join(sourceDir, '02-css.js'), 'utf8')
if (!/\.wbx-acct-ops\{[^}]*flex-wrap:nowrap/.test(cssText)) {
  problems.push('.wbx-acct-ops must set flex-wrap:nowrap, otherwise each button takes its own line')
}
if (!/\.wbx-td-ops\{[^}]*min-width:\s*\d{3}px/.test(cssText)) {
  problems.push('.wbx-td-ops must set a min-width wide enough for five buttons')
}

if (problems.length === 0) {
  console.log('  操作列：上行 5 个操作按钮，下行 出站身份 + WB/VSC/CLI + 删除  ✓')
  console.log(`  (样本账号：${sample.nickname})`)
  console.log('\nRESULT: 操作列严格两行')
  process.exit(0)
}
console.log('RESULT: FAILED')
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)

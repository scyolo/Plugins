// Default page-size check.
//
// The request list on 总览 and the check-in log on 账号 both open at 10 rows.
// A default is easy to lose in a refactor and hard to notice by eye, so this
// drives each module and asserts the `limit` it actually requests.
//
// Run: node scripts/default-limit-check.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const sourceDir = path.resolve(here, '..', 'src', 'client')
const EXPECTED = 10

// ---- hook shim with per-component frames ----------------------------------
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
  useMemo(fn) {
    const frame = frames.get(currentKey) || []
    frames.set(currentKey, frame)
    frame.index = (frame.index === undefined ? 0 : frame.index) + 1
    return fn()
  },
  useCallback(fn) {
    const frame = frames.get(currentKey) || []
    frames.set(currentKey, frame)
    frame.index = (frame.index === undefined ? 0 : frame.index) + 1
    return fn
  },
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

// ---- load the modules (the shell file ends in a top-level return) -----------
const parts = fs.readdirSync(sourceDir).filter(n => n.endsWith('.js') && n !== '08-shell.js').sort()
const body = parts.map(n => fs.readFileSync(path.join(sourceDir, n), 'utf8')).join('\n')
// eslint-disable-next-line no-new-func
const modules = new Function('React', 'h', body + '\n;return { OverviewModule, AccountsModule, UsageModule };')(
  React, React.createElement,
)

// ---- record the requests each module makes on first render ------------------
const requested = []
globalThis.fetch = async (url, init) => {
  const target = String(url).replace('/api/workbuddy-hub', '')
  if (target === '/call') {
    const parsed = JSON.parse(init.body)
    requested.push({ path: parsed.path, query: parsed.query || {} })
    if (parsed.path === '/usage/recent') {
      return { status: 200, json: async () => ({ ok: true, data: { rows: [], total: 0, page: 1, limit: EXPECTED, total_pages: 1, total_exact: true } }) }
    }
    if (parsed.path === '/activity/history') {
      return { status: 200, json: async () => ({ ok: true, data: { rows: [], total: 0 } }) }
    }
    return { status: 200, json: async () => ({ ok: true, data: {} }) }
  }
  if (target === '/status') {
    return {
      status: 200,
      json: async () => ({
        ok: true,
        plugin: {},
        config: { pollSeconds: 15 },
        gateway: { reachable: true, authenticated: true, health: { realm: 'intl' } },
        process: {},
      }),
    }
  }
  return { status: 200, json: async () => ({ ok: true, data: {} }) }
}

// ---- renderer --------------------------------------------------------------
const pending = []
function render(node, route = 'root', depth = 0) {
  if (depth > 50 || node === null || node === undefined || node === false) return
  if (typeof node === 'string' || typeof node === 'number') return
  if (Array.isArray(node)) { node.forEach((c, i) => render(c, `${route}[${i}]`, depth + 1)); return }
  if (typeof node !== 'object') return
  const { type, props, children } = node
  if (typeof type === 'function') {
    const key = `${route}|${type.name}`
    const frame = frames.get(key) || []
    frame.index = 0
    frames.set(key, frame)
    const previous = currentKey
    currentKey = key
    let out
    try { out = type({ ...props, children: children && children.length ? children : props.children }) } catch { currentKey = previous; return }
    render(out, key, depth + 1)
    for (const fn of frame.effects || []) pending.push(fn)
    frame.effects = []
    currentKey = previous
    return
  }
  ;(children || []).forEach((c, i) => render(c, `${route}[${i}]`, depth + 1))
}

/** Render one module once and return the requests it issued. */
async function firstRequests(component, props) {
  frames.clear()
  pending.length = 0
  requested.length = 0
  render({ type: component, props, children: [] })
  for (const fn of pending.splice(0)) { try { fn() } catch { /* the loader reports its own error */ } }
  await new Promise(resolve => setTimeout(resolve, 300))
  return requested.slice()
}

const problems = []

const overviewCalls = await firstRequests(modules.OverviewModule, {
  pollSeconds: 15,
  realmView: 'cn',
  setRealmView() {},
  config: {},
})
const overviewList = overviewCalls.filter(call => call.path === '/usage/recent')
if (overviewList.length === 0) {
  problems.push('总览 did not request /usage/recent')
} else {
  for (const call of overviewList) {
    const limit = Number(call.query.limit)
    const ok = limit === EXPECTED
    console.log(`  总览 请求列表 → limit=${call.query.limit}  ${ok ? 'OK' : `WRONG (expected ${EXPECTED})`}`)
    if (!ok) problems.push(`总览 request list default limit is ${call.query.limit}`)
  }
}

const accountsCalls = await firstRequests(modules.AccountsModule, { pollSeconds: 15 })
const activityList = accountsCalls.filter(call => call.path === '/activity/history')
if (activityList.length === 0) {
  problems.push('账号 did not request /activity/history')
} else {
  for (const call of activityList) {
    const limit = Number(call.query.limit)
    const ok = limit === EXPECTED
    console.log(`  账号 签到与活跃记录 → limit=${call.query.limit}  ${ok ? 'OK' : `WRONG (expected ${EXPECTED})`}`)
    if (!ok) problems.push(`账号 activity log default limit is ${call.query.limit}`)
  }
}

// 用量 opens its request list at the same page size as 总览.
const usageCalls = await firstRequests(modules.UsageModule, { pollSeconds: 15 })
const usageList = usageCalls.filter(call => call.path === '/usage/recent')
if (usageList.length === 0) {
  problems.push('用量 did not request /usage/recent')
} else {
  for (const call of usageList) {
    const limit = Number(call.query.limit)
    // The module also loads a 1000-row sample for its charts; only the paged
    // request list carries the page size that must default to ten.
    if (limit >= 500) continue
    const ok = limit === EXPECTED
    console.log(`  用量 请求明细 → limit=${call.query.limit}  ${ok ? 'OK' : `WRONG (expected ${EXPECTED})`}`)
    if (!ok) problems.push(`用量 request list default limit is ${call.query.limit}`)
  }
}

if (problems.length === 0) {
  console.log('\nRESULT: 三处列表默认均为 10 条')
  process.exit(0)
}
console.log(`\nRESULT: FAILED — ${problems.join('; ')}`)
process.exit(1)

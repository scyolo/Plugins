// Behaviour check: the realm chosen on 总览 must decide the catalog on 网关.
//
// Both modules read ONE shared `realmView` prop, so this drives the gateway module
// with different values of that prop and asserts the catalog request that follows.
//
// Run: node scripts/realm-sharing-check.mjs
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const sourceDir = path.join(root, 'src', 'client')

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

globalThis.window = { getComputedStyle: () => ({ getPropertyValue: () => '#f4f6f9' }), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), scrollTo() {} }
globalThis.document = { documentElement: {}, getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } }
globalThis.MutationObserver = class { observe() {} disconnect() {} }

// ---- load modules (without the shell file, which ends in a top-level return) --
const parts = fs.readdirSync(sourceDir).filter(n => n.endsWith('.js') && n !== '08-shell.js').sort()
const body = parts.map(n => fs.readFileSync(path.join(sourceDir, n), 'utf8')).join('\n')
// eslint-disable-next-line no-new-func
const modules = new Function('React', 'h', body + '\n;return { OverviewModule, GatewayModule };')(
  React, React.createElement,
)

// ---- record every gateway path the modules request ------------------------
const requested = []
globalThis.fetch = async (url, init) => {
  const target = String(url).replace('/api/workbuddy-hub', '')
  if (target === '/call') {
    const parsed = JSON.parse(init.body)
    requested.push({ path: parsed.path, query: parsed.query || {} })
    // Minimal shapes: enough for the module to render without throwing.
    if (parsed.path === '/v1/models') {
      const realm = String((parsed.query || {}).realm || '')
      return { status: 200, json: async () => ({
        ok: true,
        data: { data: [{ id: `model-${realm}-a`, name: 'A', credits: 'x0.1' }], catalog: { source: 'remote', fetched_at: 1 } },
      }) }
    }
    if (parsed.path === '/agents/model-selection') {
      return { status: 200, json: async () => ({ ok: true, data: { configured: false, selected_models: [] } }) }
    }
    if (parsed.path === '/realm') {
      return { status: 200, json: async () => ({ ok: true, data: { current: 'intl', options: ['intl', 'cn'] } }) }
    }
    return { status: 200, json: async () => ({ ok: true, data: {} }) }
  }
  if (target === '/status') {
    return { status: 200, json: async () => ({ ok: true, plugin: {}, config: { pollSeconds: 15 }, gateway: { reachable: true, authenticated: true, health: { realm: 'intl' } }, process: {} }) }
  }
  return { status: 200, json: async () => ({ ok: true }) }
}

// ---- renderer -------------------------------------------------------------
const pending = []
function render(node, path_, depth = 0) {
  if (depth > 60 || node === null || node === undefined || node === false) return
  if (typeof node === 'string' || typeof node === 'number') return
  if (Array.isArray(node)) { node.forEach((c, i) => render(c, `${path_}[${i}]`, depth + 1)); return }
  if (typeof node !== 'object') return
  const { type, props, children } = node
  if (typeof type === 'function') {
    const key = `${path_}|${type.name}`
    const frame = frames.get(key) || []
    frame.index = 0
    frames.set(key, frame)
    const prev = currentKey
    currentKey = key
    let out
    try { out = type({ ...props, children: children && children.length ? children : props.children }) } catch { currentKey = prev; return }
    render(out, key, depth + 1)
    for (const fn of frame.effects || []) pending.push(fn)
    frame.effects = []
    currentKey = prev
    return
  }
  ;(children || []).forEach((c, i) => render(c, `${path_}[${i}]`, depth + 1))
}

async function catalogRealmFor(realmView) {
  frames.clear()
  pending.length = 0
  requested.length = 0
  const props = { pollSeconds: 15, realmView, setRealmView() {}, config: {} }
  render({ type: modules.GatewayModule, props, children: [] })
  for (const fn of pending.splice(0)) { try { fn() } catch { /* ignore */ } }
  await new Promise(r => setTimeout(r, 250))
  const modelCalls = requested.filter(call => call.path === '/v1/models')
  return modelCalls.map(call => String(call.query.realm || '(none)'))
}

const problems = []
for (const [realmView, expected] of [['cn', 'cn'], ['intl', 'intl']]) {
  const realms = await catalogRealmFor(realmView)
  const ok = realms.length > 0 && realms.every(value => value === expected)
  console.log(`  总览选择=${realmView || '(默认)'} → 网关请求 /v1/models 的 realm=${JSON.stringify(realms)}  ${ok ? 'OK' : 'WRONG'}`)
  if (!ok) problems.push(`realmView=${realmView} produced ${JSON.stringify(realms)}`)
}

// The page must not touch the exit at all beyond reading /realm for a fallback.
const writes = requested.filter(call => call.path === '/realm')
console.log(`  网关页对 /realm 的调用：${writes.length}（只读兜底，不应写）`)

if (problems.length === 0) {
  console.log('\nRESULT: 网关模型目录跟随总览的版本选择')
  process.exit(0)
}
console.log(`\nRESULT: FAILED — ${problems.join('; ')}`)
process.exit(1)

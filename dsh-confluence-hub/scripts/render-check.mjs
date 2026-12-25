// Render smoke test with FULL module coverage.
//
// The Web GUI blanks an entire slot when a component throws, and the most common
// cause is a helper that was deleted or renamed: it parses fine and only throws
// when that render path runs. Rendering just the default tab misses that, so this
// harness loads the *source* parts (which export nothing) and renders every
// module against live gateway payloads.
//
// Run: node scripts/render-check.mjs
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const sourceDir = path.join(root, 'src', 'client')

// ---- minimal React ---------------------------------------------------------
// Hooks are stored per component PATH, the way React stores them per fiber: a
// single shared index would let a child component reset the parent's cursor
// mid-render and fabricate type errors that the real renderer never produces.
const frames = new Map()
let currentKey = ''

const hooks = {
  keyFor: path => path,
  useState(initial) {
    const key = currentKey
    const frame = frames.get(key) || []
    frames.set(key, frame)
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
    const i = frame.index === undefined ? 0 : frame.index
    frame.index = i + 1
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

const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
  Fragment: 'Fragment',
  useState: hooks.useState,
  useEffect: hooks.useEffect,
  useMemo: hooks.useMemo,
  useCallback: hooks.useCallback,
  useRef: hooks.useRef,
}

// ---- browser globals the modules touch -------------------------------------
globalThis.window = {
  getComputedStyle: () => ({ getPropertyValue: () => '#f4f6f9' }),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  scrollTo() {},
}
globalThis.document = {
  documentElement: {},
  getElementById: () => null,
  createElement: () => ({ click() {}, remove() {}, style: {} }),
  body: { appendChild() {} },
}
globalThis.MutationObserver = class { observe() {} disconnect() {} }
globalThis.URL.createObjectURL = () => 'blob:x'
globalThis.URL.revokeObjectURL = () => {}
globalThis.Blob = class { constructor() {} }

// ---- load the source parts into one closure --------------------------------
// Each part is plain source with no import/export, exactly as the build wraps it.
// 08-shell.js ends with the module's own top-level `return`, so anything appended
// after it is unreachable: capture the components by rendering into a fake slot
// registry instead of exporting them.
const parts = fs.readdirSync(sourceDir).filter(n => n.endsWith('.js')).sort()
const body = parts.map(n => fs.readFileSync(path.join(sourceDir, n), 'utf8')).join('\n')
let plugin
try {
  // eslint-disable-next-line no-new-func
  plugin = new Function(
    'React', 'h', 'useState', 'useEffect', 'useMemo', 'useCallback', 'useRef',
    body,
  )(
    React, React.createElement, hooks.useState, hooks.useEffect,
    hooks.useMemo, hooks.useCallback, hooks.useRef,
  )
} catch (error) {
  console.error(`LOAD FAILED: ${error.message}`)
  process.exit(1)
}

// The plugin's apply() registers (options, component) pairs; record them.
const registry = {}
if (!plugin || typeof plugin.apply !== 'function') {
  console.error('LOAD FAILED: module did not return { apply }')
  process.exit(1)
}
plugin.apply({
  slots: {
    inject(key, callback) { callback() },
    register(options, component) { registry[options.id || options.key || options.name] = component },
  },
})
console.log(`registered slots: ${Object.keys(registry).join(', ')}`)

// Modules not reachable through apply() are read out of the closure by name.
// 08-shell.js's top-level return ends the body, so instead of exporting we reach
// the module functions through a probe that renders them: apply() covers HubPanel
// and SidebarEntry, and the rest are pulled via a second compile that stops
// before the shell file.
const moduleParts = parts.filter(n => n !== '08-shell.js')
const moduleBody = moduleParts.map(n => fs.readFileSync(path.join(sourceDir, n), 'utf8')).join('\n')
const names = ['OverviewModule', 'GatewayModule', 'AccountsModule', 'UsageModule', 'AutomationModule', 'SettingsModule', 'LogsModule', 'UpdatesModule', 'ModelsModule', 'PluginUpdateCenter']
// eslint-disable-next-line no-new-func
const modules = new Function(
  'React', 'h', 'useState', 'useEffect', 'useMemo', 'useCallback', 'useRef',
  `${moduleBody}\n;return { ${names.join(', ')} };`,
)(
  React, React.createElement, hooks.useState, hooks.useEffect,
  hooks.useMemo, hooks.useCallback, hooks.useRef,
)

const api = {
  ...modules,
  HubPanel: registry['dsh-confluence-hub'],
  SidebarEntry: registry['dsh-confluence-hub:icon'] || registry['dsh-confluence-hub'],
}

// ---- tiny renderer ---------------------------------------------------------
// `path` identifies one component instance across re-renders, so its hook frame
// survives the second pass. Sibling lists use the child index to stay distinct.
const pendingEffects = []

function render(node, errors, path = 'root', depth = 0) {
  if (depth > 80) return
  if (node === null || node === undefined || node === false) return
  if (typeof node === 'string' || typeof node === 'number') return
  if (Array.isArray(node)) {
    node.forEach((child, i) => render(child, errors, `${path}[${i}]`, depth + 1))
    return
  }
  if (typeof node !== 'object') return
  const { type, props, children } = node
  if (typeof type === 'function') {
    const key = `${path}|${type.name || 'anon'}`
    const frame = frames.get(key) || []
    frame.index = 0
    frames.set(key, frame)
    const previous = currentKey
    currentKey = key
    let out
    try {
      out = type({ ...props, children: children && children.length ? children : props.children })
    } catch (error) {
      errors.push({ name: type.name || 'anonymous', message: error.message, stack: error.stack })
      currentKey = previous
      return
    }
    render(out, errors, key, depth + 1)
    for (const fn of frame.effects || []) pendingEffects.push({ key, fn, name: type.name })
    frame.effects = []
    currentKey = previous
    return
  }
  ;(children || []).forEach((child, i) => render(child, errors, `${path}[${i}]`, depth + 1))
}

// ---- live gateway through the Host passthrough -----------------------------
// The Web GUI port is not stable across restarts, so discover it instead of
// hard-coding one: honour DSH_WEB_URL, else probe the common ports.
function resolveHostPort() {
  const fromEnv = process.env.DSH_WEB_URL || process.env.DSH_WEB_GUI_URL
  if (fromEnv) {
    try {
      const port = Number(new URL(fromEnv).port)
      if (port) return [port]
    } catch { /* fall through to the probe list */ }
  }
  return [51997, 64010, 8788]
}

const CANDIDATE_PORTS = resolveHostPort()

function requestOn(port, pathname, payload, method = 'POST') {
  return new Promise((resolve, reject) => {
    const body = payload === undefined ? undefined : JSON.stringify(payload)
    const headers = body === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    const req = http.request({
      host: '127.0.0.1', port, path: pathname, method, headers,
      timeout: 8000,
    }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    if (body !== undefined) req.write(body)
    req.end()
  })
}

let livePort = null
for (const port of CANDIDATE_PORTS) {
  try {
    // `/status` is GET-only; probing it with POST would 405 and look like
    // "no host here" on a perfectly healthy DSH.
    const probe = await requestOn(port, '/api/workbuddy-hub/status', undefined, 'GET')
    if (probe.status === 200) { livePort = port; break }
  } catch { /* try the next one */ }
}
if (livePort === null) {
  console.error(`no DSH Web host answered on ports ${CANDIDATE_PORTS.join(', ')}`)
  process.exit(1)
}
console.log(`live host port: ${livePort}`)

function call(pathname, query) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ path: pathname, method: 'GET', query: query || {} })
    const req = http.request({
      host: '127.0.0.1', port: livePort, path: '/api/workbuddy-hub/call', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout: 40000,
    }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (e) { reject(e) }
      })
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.write(body)
    req.end()
  })
}

let health = null
globalThis.fetch = async (url, init) => {
  const target = String(url).replace('/api/workbuddy-hub', '')
  if (target === '/status') {
    health = health || await call('/health')
    return {
      status: 200,
      json: async () => ({
        ok: true,
        plugin: { version: '0.1.0', name: 'dsh-confluence-hub' },
        config: { baseUrl: 'http://127.0.0.1:8788', gatewayDir: '', launcher: '', autoLogin: true, pollSeconds: 15, panelPasswordConfigured: true, configPath: 'x' },
        gateway: { reachable: true, status: 200, health: health.data, authenticated: true },
        process: { running: false, pid: null, startedAt: null, lastExit: null, tail: [] },
      }),
    }
  }
  if (target === '/process') {
    return { status: 200, json: async () => ({ ok: true, process: { running: false, pid: null, tail: [] }, gateway: { reachable: true, status: 200 } }) }
  }
  if (target === '/call') {
    const parsed = JSON.parse(init.body)
    const result = await call(parsed.path, parsed.query)
    return { status: 200, json: async () => result }
  }
  if (target === '/login' || target === '/logout') {
    return { status: 200, json: async () => ({ ok: true }) }
  }
  if (target === '/settings') {
    return { status: 200, json: async () => ({ ok: true, config: { baseUrl: 'http://127.0.0.1:8788', pollSeconds: 15 } }) }
  }
  throw new Error(`unexpected fetch: ${target}`)
}

// ---- render every module ---------------------------------------------------
const MODULES = [
  'SidebarEntry', 'OverviewModule', 'GatewayModule', 'AccountsModule',
  'UsageModule', 'AutomationModule', 'SettingsModule',
  'LogsModule', 'UpdatesModule', 'ModelsModule', 'HubPanel',
  'PluginUpdateCenter',
]

const shared = { pollSeconds: 15, onConfigChange() {}, config: {} }
const errors = []
let failures = 0

for (const name of MODULES) {
  const component = api[name]
  if (typeof component !== 'function') {
    console.log(`  MISSING  ${name} is not a function`)
    failures++
    continue
  }
    const before = errors.length
    frames.clear()
    pendingEffects.length = 0
    render({ type: component, props: shared, children: [] }, errors, `${name}`)
    // run the effects that started loaders, let the live fetches settle, then
    // re-render so the fetched data actually reaches the tree
    for (const item of pendingEffects.splice(0)) {
      try { item.fn() } catch (error) {
        errors.push({ name: `${item.name}.effect`, message: error.message, stack: error.stack })
      }
    }
    await new Promise(r => setTimeout(r, 1500))
    render({ type: component, props: shared, children: [] }, errors, `${name}`)
    for (const item of pendingEffects.splice(0)) {
      try { item.fn() } catch (error) {
        errors.push({ name: `${item.name}.effect`, message: error.message, stack: error.stack })
      }
    }
  const added = errors.length - before
  if (added === 0) console.log(`  OK       ${name}`)
  else { console.log(`  FAILED   ${name} (${added} error(s))`); failures++ }
}

if (errors.length > 0) {
  console.log(`\n${errors.length} render error(s):`)
  const seen = new Set()
  for (const error of errors) {
    const key = `${error.name}:${error.message}`
    if (seen.has(key)) continue
    seen.add(key)
    console.log(`\n  [${error.name}] ${error.message}`)
    console.log(String(error.stack || '').split('\n').slice(1, 4).join('\n'))
  }
}

console.log(failures === 0 ? '\nRESULT: all modules render with live data' : `\nRESULT: ${failures} module(s) failed`)
process.exit(failures === 0 ? 0 : 1)

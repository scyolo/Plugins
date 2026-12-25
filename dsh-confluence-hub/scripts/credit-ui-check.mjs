// Render the two modules that were fixed and dump the text a user actually sees.
//
// `render-check.mjs` proves the components do not throw. This one checks *content*:
// the credit-snapshot line, the manual refresh control, and the per-account receipt
// wording must be present in the tree — a component that renders fine but lost the
// new elements would pass a smoke test and still leave the user without the fix.
//
// Run: node scripts/credit-ui-check.mjs
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const sourceDir = path.join(root, 'src', 'client')

// ---- minimal React, same shape as render-check ------------------------------
const frames = new Map()
let currentKey = ''

const hooks = {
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

const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
  Fragment: 'Fragment',
  useState: hooks.useState,
  useEffect: hooks.useEffect,
  useMemo: hooks.useMemo,
  useCallback: hooks.useCallback,
  useRef: hooks.useRef,
}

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

// ---- load the module parts -------------------------------------------------
const parts = fs.readdirSync(sourceDir).filter(n => n.endsWith('.js') && n !== '08-shell.js').sort()
const body = parts.map(n => fs.readFileSync(path.join(sourceDir, n), 'utf8')).join('\n')
const names = ['OverviewModule', 'AccountsModule', 'AutomationModule']
// eslint-disable-next-line no-new-func
const modules = new Function(
  'React', 'h', 'useState', 'useEffect', 'useMemo', 'useCallback', 'useRef',
  `${body}\n;return { ${names.join(', ')} };`,
)(React, React.createElement, hooks.useState, hooks.useEffect, hooks.useMemo, hooks.useCallback, hooks.useRef)

// ---- live gateway ----------------------------------------------------------
function resolveHostPort() {
  const fromEnv = process.env.DSH_WEB_URL || process.env.DSH_WEB_GUI_URL
  if (fromEnv) {
    try {
      const port = Number(new URL(fromEnv).port)
      if (port) return port
    } catch { /* fall through */ }
  }
  return 0
}
const envPort = resolveHostPort()
const CANDIDATE_PORTS = envPort ? [envPort] : [51997, 64010, 52831]

function requestOn(port, pathname, payload, method = 'POST') {
  return new Promise((resolve, reject) => {
    const text = payload === undefined ? undefined : JSON.stringify(payload)
    const headers = text === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers, timeout: 120000 }, res => {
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
for (const port of CANDIDATE_PORTS) {
  try {
    const probe = await requestOn(port, '/api/workbuddy-hub/status', undefined, 'GET')
    if (probe.status === 200) { livePort = port; break }
  } catch { /* next */ }
}
if (livePort === null) {
  console.error(`no DSH Web host on ports ${CANDIDATE_PORTS.join(', ')}`)
  process.exit(1)
}
console.log(`live host port: ${livePort}`)

async function call(pathname, query) {
  const res = await requestOn(livePort, '/api/workbuddy-hub/call', { path: pathname, method: 'GET', query: query || {} })
  return JSON.parse(res.text)
}

let health = null
globalThis.fetch = async (url) => {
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
        process: { running: true, pid: 1, startedAt: null, lastExit: null, tail: [] },
      }),
    }
  }
  if (target === '/process') {
    return { status: 200, json: async () => ({ ok: true, process: { running: true, pid: 1, tail: [] }, gateway: { reachable: true, status: 200 } }) }
  }
  if (target === '/call') {
    const parsed = JSON.parse(arguments[1].body)
    const result = await call2(parsed.path, parsed.query)
    return { status: 200, json: async () => result }
  }
  throw new Error(`unexpected fetch: ${target}`)
}

async function call2(pathname, query) {
  const res = await requestOn(livePort, '/api/workbuddy-hub/call', { path: pathname, method: 'GET', query: query || {} })
  return JSON.parse(res.text)
}

// ---- render and collect text -----------------------------------------------
const pendingEffects = []
const texts = []

function render(node, pathName = 'root', depth = 0) {
  if (depth > 80 || node === null || node === undefined || node === false) return
  if (typeof node === 'string' || typeof node === 'number') { texts.push(String(node)); return }
  if (Array.isArray(node)) { node.forEach((c, i) => render(c, `${pathName}[${i}]`, depth + 1)); return }
  if (typeof node !== 'object') return
  const { type, props, children } = node
  if (typeof type === 'function') {
    const key = `${pathName}|${type.name || 'anon'}`
    const frame = frames.get(key) || []
    frame.index = 0
    frames.set(key, frame)
    const previous = currentKey
    currentKey = key
    let out
    try {
      out = type({ ...props, children: children && children.length ? children : props.children })
    } catch { currentKey = previous; return }
    render(out, key, depth + 1)
    for (const fn of frame.effects || []) pendingEffects.push(fn)
    frame.effects = []
    currentKey = previous
    return
  }
  ;(children || []).forEach((c, i) => render(c, `${pathName}[${i}]`, depth + 1))
}

const problems = []
const check = (ok, message) => {
  console.log(`  ${ok ? 'OK  ' : 'FAIL'}  ${message}`)
  if (!ok) problems.push(message)
}

const shared = { pollSeconds: 15, onConfigChange() {}, config: {}, realmView: '', setRealmView() {} }

for (const name of names) {
  const component = modules[name]
  frames.clear()
  pendingEffects.length = 0
  texts.length = 0
  render({ type: component, props: shared, children: [] }, name)
  for (const fn of pendingEffects.splice(0)) { try { fn() } catch { /* effect errors are render-check's job */ } }
  await new Promise(r => setTimeout(r, 2500))
  render({ type: component, props: shared, children: [] }, name)
  const all = texts.join(' | ')
  console.log(`\n[${name}] ${texts.length} text node(s)`)
  globalThis[`text_${name}`] = all
}

const overviewText = globalThis.text_OverviewModule || ''
const accountsText = globalThis.text_AccountsModule || ''
const autoText = globalThis.text_AutomationModule || ''

console.log('\n--- assertions ---')
check(/刷新积分/.test(overviewText), '总览 offers 刷新积分')
check(/快照于/.test(overviewText), '总览 states the snapshot time')
check(/签到 \/ 任务只会改动上游余额/.test(overviewText), '总览 explains that a snapshot does not self-update')

check(/刷新积分/.test(accountsText), '账号 offers 刷新积分')
check(/Buddy 加油站签到/.test(accountsText), '账号 still offers Buddy 加油站签到')

check(/刷新全部积分/.test(autoText), '自动化 offers 刷新全部积分')
check(/积分余额快照于/.test(autoText), '自动化 states the snapshot time')
check(/每次签到 \/ 任务动作都会自动刷新所涉账号/.test(autoText), '自动化 explains the auto-refresh')
check(/累计活跃奖励积分/.test(autoText), '自动化 keeps the intl welfare tile')

if (problems.length === 0) {
  console.log('\nCREDIT UI OK — the snapshot line, the manual refresh and the receipts are all on screen')
  process.exit(0)
}
console.log(`\nCREDIT UI FAILED — ${problems.length} problem(s)`)
process.exit(1)
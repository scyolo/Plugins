// Guard for the 国内版每日福利 tiles, and specifically for the two streak numbers.
//
// History, because both directions of this bug were shipped once:
//
//   * The tile said "当前连续登录天数 0 天" while the accounts were on 43 / 24 / 53 /
//     40. That 0 was the *growth system's* streak (`/tasks.summary.streak_days`), and
//     it is a genuine 0 — the gateway logs no `growth/streak query failed`, and the
//     per-account energy in the same payload differs (0/8/3/8), so the growth
//     endpoints answered. The 43/24/53/40 comes from a *different* program,
//     `credits.checkin.streak_days` on `/accounts` (the Buddy 加油站 sign-in streak).
//   * The first fix then displayed only the check-in streak and replaced the tiles
//     that depend on the growth snapshot (补签卡 / 抽奖 / 能量 / 连登档位) with "—" and
//     "网关未返回". That made real data disappear from the page.
//
// The contract this enforces now:
//   1. both streaks are shown, each labelled for what it measures;
//   2. neither is ever dropped, and the growth-derived tiles always render the
//      gateway's own values (never a placeholder);
//   3. the check-in streak matches the accounts' own snapshots.
//
// Run: node scripts/streak-check.mjs   (needs the gateway; the render half also needs
// a DSH Web host, and skips itself when there is none)
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const sourceDir = path.join(root, 'src', 'client')
const automationSource = fs.readFileSync(path.join(sourceDir, '06-automation.js'), 'utf8')

const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }

// ---- 1. static: both numbers exist, and nothing is blanked out -------------
check(/label: '成长计划连登天数'/.test(automationSource),
  '06-automation.js: the 成长计划连登天数 tile is missing (the growth streak the 连登档位 belongs to)')
check(/label: '加油站签到连签'/.test(automationSource),
  '06-automation.js: the 加油站签到连签 tile is missing (the Buddy sign-in streak users recognise)')
check(/summary\.streak_days/.test(automationSource),
  '06-automation.js: 成长计划连登天数 must read summary.streak_days — the same snapshot the tier status comes from')
check(/checkin\.streak_days/.test(automationSource),
  '06-automation.js: 加油站签到连签 must read the account snapshot (credits.checkin.streak_days)')
// Regressions: placeholders that hid live data, and a heuristic that cannot tell a
// real 0 from a failure.
check(!/growthSnapshotMissing/.test(automationSource),
  '06-automation.js: the growthSnapshotMissing heuristic must not come back — it blanked real values')
check(!/网关未返回成长快照/.test(automationSource),
  '06-automation.js: the growth-derived tiles must never be replaced by a "not returned" placeholder')

// Frame-based hooks: the loaders are asynchronous, so state written when a fetch
// resolves has to survive into the second render.
const frames = new Map()
let currentKey = ''
const React = {
  createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat() }),
  Fragment: 'Fragment',
  useState(initial) {
    const frame = frames.get(currentKey) || []
    frames.set(currentKey, frame)
    const index = frame.index === undefined ? 0 : frame.index
    if (!(index in frame)) frame[index] = typeof initial === 'function' ? initial() : initial
    frame.index = index + 1
    return [frame[index], value => { frame[index] = typeof value === 'function' ? value(frame[index]) : value }]
  },
  useEffect(fn) {
    const frame = frames.get(currentKey) || []
    frames.set(currentKey, frame)
    const index = frame.index === undefined ? 0 : frame.index
    frame.index = index + 1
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
    const index = frame.index === undefined ? 0 : frame.index
    frame.index = index + 1
    if (!(index in frame)) frame[index] = { current: value }
    return frame[index]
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

const parts = fs.readdirSync(sourceDir).filter(name => name.endsWith('.js') && name !== '08-shell.js').sort()
const body = parts.map(name => fs.readFileSync(path.join(sourceDir, name), 'utf8')).join('\n')
// eslint-disable-next-line no-new-func
const helpers = new Function('React', 'h', `${body}\n;return { obj, arr, num, str, fmtInt, shortId, AutomationModule };`)(
  React, React.createElement,
)

// ---- 2. gateway access (the same two hops the panel uses) ----------------
const dshHome = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
let config = {}
try {
  config = JSON.parse(fs.readFileSync(path.join(dshHome, 'workbuddy-hub', 'config.json'), 'utf8'))
} catch { /* reported below */ }
if (!config.panelPassword) {
  console.log('SKIP: no saved gateway panel password; this check needs it')
  process.exit(problems.length === 0 ? 0 : 1)
}

const base = new URL(config.baseUrl || 'http://127.0.0.1:8788')

function request(method, pathname, body, token) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body)
    const headers = { Accept: 'application/json' }
    if (token) headers['X-Panel-Token'] = token
    if (text !== undefined) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = Buffer.byteLength(text)
    }
    const req = http.request({
      host: base.hostname, port: base.port || 80, path: pathname, method, headers, timeout: 25000,
    }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        let json = null
        try { json = JSON.parse(raw) } catch { json = null }
        resolve({ status: res.statusCode, json })
      })
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    if (text !== undefined) req.write(text)
    req.end()
  })
}

let login
try {
  login = await request('POST', '/panel/login', { password: config.panelPassword })
} catch (error) {
  console.log(`SKIP: gateway unreachable (${error.message})`)
  process.exit(problems.length === 0 ? 0 : 1)
}
if (!login.json || !login.json.token) {
  console.log('SKIP: gateway rejected the saved panel password')
  process.exit(problems.length === 0 ? 0 : 1)
}
const token = login.json.token

const accountsPayload = await request('GET', '/accounts?realm=all', undefined, token)
const tasksPayload = await request('GET', '/tasks', undefined, token)
const accounts = helpers.arr(accountsPayload.json && accountsPayload.json.accounts)
const summary = helpers.obj(tasksPayload.json && tasksPayload.json.summary)

if (accounts.length === 0) {
  console.log('SKIP: the gateway returned no accounts')
  process.exit(problems.length === 0 ? 0 : 1)
}

// ---- 3. the check-in streak must match the accounts' own snapshots -------
const checkinTruth = accounts
  .map(row => {
    const account = helpers.obj(row)
    return {
      realm: helpers.str(account.realm),
      name: helpers.str(account.nickname),
      days: Number(helpers.obj(helpers.obj(account.credits).checkin).streak_days),
    }
  })
  .filter(item => item.realm === 'cn' && Number.isFinite(item.days))
  .sort((a, b) => b.days - a.days)

if (checkinTruth.length === 0) {
  console.log('SKIP: no CN account carries a check-in snapshot yet (refresh credits once)')
  process.exit(problems.length === 0 ? 0 : 1)
}
const checkinMax = checkinTruth[0].days
const expectedCheckin = `最长 ${helpers.fmtInt(checkinMax)} 天`
const growthStreak = helpers.num(summary.streak_days)
const expectedGrowth = `${helpers.fmtInt(growthStreak)} 天`

console.log(`  加油站签到连签（账号快照）: ${checkinTruth.map(item => `${item.name}=${item.days}`).join(', ')}`)
console.log(`  成长计划连登（/tasks.summary）: ${growthStreak} 天 · 能量 ${helpers.num(summary.energy)} · 补签卡 ${helpers.num(summary.makeup_cards)} · 抽奖 ${helpers.num(summary.lottery_chances)}`)

// ---- 4. rendered: what a user actually sees ------------------------------
const pendingEffects = []
const texts = []
const errors = []

function render(node, pathName = 'root', depth = 0) {
  if (depth > 90 || node === null || node === undefined || node === false) return
  if (typeof node === 'string' || typeof node === 'number') { texts.push(String(node)); return }
  if (Array.isArray(node)) { node.forEach((child, i) => render(child, `${pathName}[${i}]`, depth + 1)); return }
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
    } catch (error) {
      errors.push(`${type.name || 'anonymous'}: ${error.message}`)
      currentKey = previous
      return
    }
    render(out, key, depth + 1)
    for (const fn of frame.effects || []) pendingEffects.push(fn)
    frame.effects = []
    currentKey = previous
    return
  }
  ;(children || []).forEach((child, i) => render(child, `${pathName}[${i}]`, depth + 1))
}

const hostPort = (() => {
  try {
    const raw = process.env.DSH_WEB_URL || process.env.DSH_WEB_GUI_URL
    if (raw) return Number(new URL(raw).port) || 0
  } catch { /* fall through */ }
  return 0
})()
const HOST_PORTS = hostPort ? [hostPort] : [51997, 64010, 52831]

function hostRequest(port, pathname, payload, method = 'POST') {
  return new Promise((resolve, reject) => {
    const text = payload === undefined ? undefined : JSON.stringify(payload)
    const headers = text === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) }
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, headers, timeout: 60000 }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    if (text !== undefined) req.write(text)
    req.end()
  })
}

let livePort = null
for (const candidate of HOST_PORTS) {
  try {
    const probe = await hostRequest(candidate, '/api/workbuddy-hub/status', undefined, 'GET')
    if (probe.status === 200) { livePort = candidate; break }
  } catch { /* next */ }
}

if (livePort === null) {
  console.log('  SKIP  render: no DSH Web host answered, so the tile text was not rendered')
} else {
  const call = async (pathname, query) => {
    const res = await hostRequest(livePort, '/api/workbuddy-hub/call', { path: pathname, method: 'GET', query: query || {} })
    return JSON.parse(res.text)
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
          plugin: { version: '0.2.2', name: 'dsh-confluence-hub' },
          config: { baseUrl: config.baseUrl, pollSeconds: 15 },
          gateway: { reachable: true, status: 200, health: health.data, authenticated: true },
          process: { running: true, pid: 1, tail: [] },
        }),
      }
    }
    if (target === '/process') {
      return { status: 200, json: async () => ({ ok: true, process: { running: true, pid: 1, tail: [] }, gateway: { reachable: true, status: 200 } }) }
    }
    if (target === '/call') {
      const parsed = JSON.parse(init.body)
      const result = await call(parsed.path, parsed.query)
      return { status: 200, json: async () => result }
    }
    throw new Error(`unexpected fetch: ${target}`)
  }

  render({ type: helpers.AutomationModule, props: { pollSeconds: 15 }, children: [] })
  for (const fn of pendingEffects.splice(0)) { try { fn() } catch { /* loaders report their own errors */ } }
  await new Promise(resolve => setTimeout(resolve, 3000))
  render({ type: helpers.AutomationModule, props: { pollSeconds: 15 }, children: [] })
  for (const fn of pendingEffects.splice(0)) { try { fn() } catch { /* as above */ } }

  const joined = texts.join(' | ')
  check(errors.length === 0, `the module threw while rendering: ${errors.join('; ')}`)

  // Both streaks, each with its own label.
  check(joined.includes('成长计划连登天数'), 'the 成长计划连登天数 tile did not render')
  check(joined.includes('加油站签到连签'), 'the 加油站签到连签 tile did not render')
  check(joined.includes(expectedGrowth),
    `成长计划连登天数 did not render "${expectedGrowth}" (gateway summary says ${growthStreak})`)
  check(joined.includes(expectedCheckin),
    `加油站签到连签 did not render "${expectedCheckin}"`)
  // The growth streak must explain itself rather than look like lost data: either
  // "再连登 N 天解锁 7d 连登奖励" (before the first tier) or the redeem line.
  const explainsGrowth = /再连登 \d+ 天解锁 \S+ 连登奖励|可在「连登管家与抽奖」兑换/.test(joined)
  check(explainsGrowth,
    '成长计划连登天数 must explain what the number means (再连登 N 天解锁 7d 连登奖励)')
  // `location` is an object on the current gateway; a regression here shows as
  // "[object Object]" in the 猫猫旅行 detail line.
  check(!joined.includes('[object Object]'), 'a tile rendered "[object Object]" — an object field was stringified directly')

  // Nothing blanked out: the growth-derived tiles carry the gateway's numbers.
  check(!joined.includes('网关未返回'), 'a tile was replaced by a "网关未返回" placeholder')
  check(joined.includes(`${helpers.fmtInt(helpers.num(summary.makeup_cards))} 张`),
    '补签卡余额 is not rendering the gateway value')
  check(joined.includes(`${helpers.fmtInt(helpers.num(summary.lottery_chances))} 次`),
    '成长抽奖次数 is not rendering the gateway value')
  check(arrOfTiers(summary).every(row => joined.includes(`${helpers.str(helpers.obj(row).tier)} `)),
    '连登档位 is not rendering every tier the gateway reports')
  check(joined.includes('连登管家与抽奖'), 'the 连登管家与抽奖 action is missing from the card')

  console.log(`  渲染结果：成长 ${joined.includes(expectedGrowth) ? '✓' : '✗'} ${expectedGrowth} · 签到连签 ${joined.includes(expectedCheckin) ? '✓' : '✗'} ${expectedCheckin} · 占位符 ${joined.includes('网关未返回') ? '✗ 出现' : '✓ 无'}`)
}

function arrOfTiers(value) {
  return helpers.arr(helpers.obj(value).tiers)
}

if (problems.length === 0) {
  console.log('\nSTREAK OK — 成长连登与加油站连签分开显示，成长类数据不再被替换成占位符')
  process.exit(0)
}
console.log(`\nSTREAK CHECK FAILED — ${problems.length} problem(s):`)
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)
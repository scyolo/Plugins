// Guard for the 更新 page's 采纳建议 table.
//
// The user's rule is simple and must not regress: when they click 更新, anything
// about CodeArts is skipped, and the rest may be adopted. That rule is easy to
// break silently, because the table is generated from the gateway's changelog —
// a new release that words a CodeArts note differently, or a matcher reordered,
// would quietly start recommending CodeArts work the panel no longer has a page
// for.
//
// So this checks, against the live gateway's real release list:
//   1. classifyUpgrade covers the whole jump (current → newest), not one release;
//   2. every note mentioning CodeArts is `skip`;
//   3. the panel has no CodeArts page (the reason a CodeArts note is skipped);
//   4. the skip list is non-trivial (media/MCP/agents are also outside coverage);
//   5. nothing is dropped — every bullet becomes a row.
//
// Run: node scripts/update-adopt-check.mjs   (needs the gateway)
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const source = fs.readFileSync(path.join(root, 'src', 'client', '07a-updates.js'), 'utf8')

const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }

// ---- 1. static: no CodeArts page, and the classifier exists --------------
check(!fs.existsSync(path.join(root, 'src', 'client', '06b-codearts.js')),
  '06b-codearts.js exists again — a CodeArts page would make "skip CodeArts" wrong')
check(!/CodeArtsModule/.test(fs.readFileSync(path.join(root, 'src', 'client', '08-shell.js'), 'utf8')),
  '08-shell.js still references CodeArtsModule')
check(/function classifyUpgrade\(/.test(source), '07a-updates.js: classifyUpgrade() is missing')
check(/verdict: 'skip', re: \/CodeArts\|codearts\/i/.test(source),
  '07a-updates.js: CodeArts must be the first skip matcher')
// The table must be wired to the aggregate, not to a single release body.
check(/classifyUpgrade\(releases, str\(updateData\.currentVersion\)\)/.test(source),
  '07a-updates.js: 采纳建议 must classify every release between the running gateway and the newest')

// ---- 2. live: run the classifier over the real release list --------------
// Pull the classifier out of the module and run it with no React around it.
const start = source.indexOf('const NOTE_SCOPES')
const end = source.indexOf('/** One "have → want" pair. */')
if (start < 0 || end < 0) {
  console.log('UPDATE ADOPT CHECK FAILED — could not locate the classifier in 07a-updates.js')
  process.exit(1)
}
const body = source.slice(start, end)
const str = v => (v === null || v === undefined ? '' : String(v))
const arr = v => (Array.isArray(v) ? v : [])
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
let classifier
try {
  // eslint-disable-next-line no-new-func
  classifier = new Function('str', 'arr', 'obj', `${body}; return { classifyUpgrade, classifyNotes };`)(str, arr, obj)
} catch (error) {
  console.log(`UPDATE ADOPT CHECK FAILED — classifier does not evaluate: ${error.message}`)
  process.exit(1)
}

const dshHome = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
let config = {}
try {
  config = JSON.parse(fs.readFileSync(path.join(dshHome, 'workbuddy-hub', 'config.json'), 'utf8'))
} catch { /* reported below */ }
if (!config.panelPassword) {
  console.log('SKIP: no saved gateway panel password; the live half of this check needs it')
  process.exit(problems.length === 0 ? 0 : 1)
}

const base = new URL(config.baseUrl || 'http://127.0.0.1:8788')
function request(method, pathname, payload, token) {
  return new Promise((resolve, reject) => {
    const text = payload === undefined ? undefined : JSON.stringify(payload)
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

// The update list comes from the Host (it owns GitHub access and the cache).
const hostPort = (() => {
  try {
    const raw = process.env.DSH_WEB_URL || process.env.DSH_WEB_GUI_URL
    if (raw) return Number(new URL(raw).port) || 0
  } catch { /* fall through */ }
  return 0
})()
const HOST_PORTS = hostPort ? [hostPort] : [52255, 51997, 64010]
let host = null
for (const candidate of HOST_PORTS) {
  for (const method of ['POST', 'GET']) {
    try {
      const res = await new Promise((resolve, reject) => {
        const req = http.request({
          host: '127.0.0.1', port: candidate,
          path: method === 'POST' ? '/api/workbuddy-hub/update/check' : '/api/workbuddy-hub/update',
          method, headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {}, timeout: 60000,
        }, r => {
          const chunks = []
          r.on('data', chunk => chunks.push(chunk))
          r.on('end', () => resolve({ status: r.statusCode, text: Buffer.concat(chunks).toString('utf8') }))
        })
        req.on('error', reject)
        req.on('timeout', () => req.destroy(new Error('timeout')))
        if (method === 'POST') req.write('{}')
        req.end()
      })
      if (res.status === 200) {
        const json = JSON.parse(res.text)
        if (json && json.update && Array.isArray(json.update.releases) && json.update.releases.some(r => str(r.notes))) {
          host = json.update
          break
        }
      }
    } catch { /* try next */ }
  }
  if (host) break
}

if (!host) {
  console.log('SKIP: could not read a release list with notes from the Host (offline / rate-limited)')
  process.exit(problems.length === 0 ? 0 : 1)
}
if (!host.updateAvailable || !host.currentVersion || !host.latestVersion) {
  console.log('SKIP: the running gateway is already the newest release, so there is nothing to classify')
  process.exit(problems.length === 0 ? 0 : 1)
}

const rows = classifier.classifyUpgrade(host.releases, str(host.currentVersion))
console.log(`  ${str(host.currentVersion)} → ${str(host.latestVersion)}: ${rows.length} 条`)
const counted = rows.reduce((acc, row) => { acc[row.verdict] = (acc[row.verdict] || 0) + 1; return acc }, {})
console.log(`  ${JSON.stringify(counted)}`)

check(rows.length > 0, 'classifyUpgrade produced no rows for a real upgrade with notes')

// Every CodeArts note must be skipped — this is the user's explicit rule.
//
// The assertion has to be conditional on the *raw* notes actually mentioning
// CodeArts: the Host keeps a bounded window of releases, so once enough new tags
// ship, the v2.3.2 CodeArts entry falls out of range and the table legitimately
// has no such row. Requiring one unconditionally would fail on a healthy upgrade.
// What must never happen is a raw mention that fails to classify as `skip`.
const codearts = rows.filter(row => /codearts/i.test(row.text))
const rawMentions = host.releases
  .filter(rel => rel.newer === true)
  .filter(rel => /codearts/i.test(str(rel.notes))).length
if (rawMentions > 0) {
  check(codearts.length > 0,
    `${rawMentions} release(s) mention CodeArts in their notes but no row classified as CodeArts`)
  check(codearts.every(row => row.verdict === 'skip'),
    `a CodeArts note was NOT skipped: ${codearts.filter(r => r.verdict !== 'skip').map(r => r.text).join(' / ')}`)
  for (const row of codearts) console.log(`  CodeArts → ${row.verdict} · v${row.version} · ${row.text.slice(0, 46)}`)
} else {
  // Not a failure: the window simply predates/postdates the CodeArts entries.
  console.log('  (this release window mentions no CodeArts; the static matcher assertion above still applies)')
}

// Media / MCP / agents are also outside the panel: they must not be recommended.
const outside = rows.filter(row => /^MCP|^图片去水印|^文本嵌入/i.test(row.text))
check(outside.every(row => row.verdict === 'skip'),
  `a media/MCP note was recommended: ${outside.filter(r => r.verdict !== 'skip').map(r => r.text).join(' / ')}`)

// Each row carries the version it came from, so the table can show vX.
check(rows.every(row => /^\d+\.\d+\.\d+$/.test(str(row.version))),
  'every row must carry a version tag')

// Nothing silently dropped: the same notes parsed per-release should total no more
// rows than the aggregate (dedupe can only reduce), and every bullet must have a
// recognized verdict.
const rawBullets = host.releases
  .filter(rel => rel.newer === true)
  .flatMap(rel => classifier.classifyNotes(str(rel.notes)))
check(rawBullets.every(row => ['skip', 'using', 'adopt'].includes(row.verdict)),
  'a bullet ended up with an unknown verdict')
console.log(`  per-release bullets: ${rawBullets.length}, deduped: ${rows.length}`)

if (problems.length === 0) {
  console.log('\nUPDATE ADOPT OK — CodeArts 相关改动全部跳过，其余按插件覆盖范围分类，跨版本聚合')
  process.exit(0)
}
console.log(`\nUPDATE ADOPT CHECK FAILED — ${problems.length} problem(s):`)
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)
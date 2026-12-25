// Guard for the 活动 column on the accounts page.
//
// Two bugs lived here, and both made real data look missing:
//
//   1. 成长计划 read only `lastDailyChat`. That field is intl-only by
//      construction (`can_daily_chat()` returns False for every other realm), so
//      every 国内版 row said 「无本地记录」 while its evidence sat in
//      `lastActivityReport`. A CN account showing "no record" was the panel
//      reading the wrong field, not the gateway lacking data.
//
//   2. The 加油站 chip rendered for every realm, including 国际版 — where
//      `has_checkin` is False and there is no such program. 「未签」 told the user
//      to claim something that does not exist there.
//
// This check pins the corrected behaviour: the right evidence field per realm, and
// no 加油站 chip claiming a CN-only program exists on the intl exit.
//
// Run: node scripts/account-activity-check.mjs   (needs the gateway)
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const source = fs.readFileSync(path.join(root, 'src', 'client', '05-accounts.js'), 'utf8')

const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }

// ---- 1. static: the two helpers exist and are used ------------------------
check(/function realmHasCheckin\(/.test(source),
  '05-accounts.js: realmHasCheckin() is missing — the 加油站 chip needs a realm gate')
check(/function growthEvidence\(/.test(source),
  '05-accounts.js: growthEvidence() is missing — 成长计划 must read the per-realm field')
check(/realmHasCheckin\(a\.realm\)/.test(source),
  '05-accounts.js: the 加油站 chip must be gated on realmHasCheckin(a.realm)')
check(/growthEvidence\(a\)/.test(source),
  '05-accounts.js: the 成长计划 chip must use growthEvidence(a)')
// The old single-field read must not come back.
check(!/str\(a\.lastDailyChat\)\s*\n?\s*\? h\('span', \{ className: 'wbx-mini-chip' \}, '成长计划·有记录'\)/.test(source),
  "05-accounts.js: 成长计划 is reading lastDailyChat alone again — CN accounts would show 无记录")
check(!/成长计划·无本地记录/.test(source),
  '05-accounts.js: 「无本地记录」 is a wrong claim for a realm whose evidence is in another field')

// ---- 2. unit: the per-realm field mapping --------------------------------
// Pull the two helpers out and exercise them without React.
//
// The anchors must not depend on line endings: a Windows checkout turns the file
// into CRLF, so searching for a literal "/**\n" fails on exactly the machine the
// plugin is developed on. Find the phrase, then back up to the comment opener.
const findBlockStart = (text, phrase) => {
  const at = text.indexOf(phrase)
  if (at < 0) return -1
  const opener = text.lastIndexOf('/**', at)
  return opener < 0 ? at : opener
}
const start = findBlockStart(source, 'Whether a realm runs the Buddy')
const end = findBlockStart(source, 'The 签到与活跃记录 list.')
if (start < 0 || end < 0 || end <= start) {
  console.log('ACCOUNT ACTIVITY CHECK FAILED — could not locate the helpers in 05-accounts.js')
  process.exit(1)
}
const helperSource = source.slice(start, end)
const str = v => (v === null || v === undefined ? '' : String(v))
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
let helpers
try {
  // eslint-disable-next-line no-new-func
  helpers = new Function('str', 'obj', `${helperSource}; return { realmHasCheckin, growthEvidence, shortDay };`)(str, obj)
} catch (error) {
  console.log(`ACCOUNT ACTIVITY CHECK FAILED — helpers do not evaluate: ${error.message}`)
  process.exit(1)
}

check(helpers.realmHasCheckin('cn') === true, 'realmHasCheckin(cn) must be true')
check(helpers.realmHasCheckin('intl') === false, 'realmHasCheckin(intl) must be false (加油站 is CN-only)')
check(helpers.realmHasCheckin('') === false, 'an unknown realm must not claim check-in support')

// A CN account carries lastActivityReport and never lastDailyChat.
check(helpers.growthEvidence({ realm: 'cn', lastActivityReport: '2026-12-02 21:00:10', lastDailyChat: '' })
  === '2026-12-02 21:00:10',
  'a CN account must evidence 成长计划 through lastActivityReport')
// An intl account carries lastDailyChat.
check(helpers.growthEvidence({ realm: 'intl', lastDailyChat: '2026-12-02 00:22:51', lastActivityReport: '' })
  === '2026-12-02 00:22:51',
  'an intl account must evidence 成长计划 through lastDailyChat')
// The fallback keeps the chip honest when only the other field is present.
check(helpers.growthEvidence({ realm: 'cn', lastActivityReport: '', lastDailyChat: '2026-12-01 09:00:00' })
  === '2026-12-01 09:00:00',
  'a CN account with only lastDailyChat must still report evidence rather than 无记录')
check(helpers.growthEvidence({ realm: 'intl' }) === '', 'no timestamps at all must yield empty evidence')
check(helpers.shortDay('2026-12-02 21:00:10') === '12-02', 'shortDay must render MM-DD')
check(helpers.shortDay('') === '', 'shortDay of an empty value must be empty')

// ---- 3. live: every account that ran today can prove it ------------------
const dshHome = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
let config = {}
try {
  config = JSON.parse(fs.readFileSync(path.join(dshHome, 'workbuddy-hub', 'config.json'), 'utf8'))
} catch { /* reported below */ }
if (!config.panelPassword) {
  console.log('SKIP: no saved gateway panel password; the live half needs it')
  console.log(problems.length === 0 ? '\nACCOUNT ACTIVITY OK (static + unit only)' : '')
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
    const req = http.request({ host: base.hostname, port: base.port || 80, path: pathname, method, headers, timeout: 25000 }, res => {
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

const accounts = await request('GET', '/accounts?realm=all', undefined, login.json.token)
const rows = (accounts.json && Array.isArray(accounts.json.accounts)) ? accounts.json.accounts : []
check(rows.length > 0, 'the gateway returned no accounts to inspect')

const today = new Date().toISOString().slice(0, 10)
// The gateway's timestamps are local (Asia/Shanghai) without a zone marker; compare
// on the date prefix of "now" in that zone instead of UTC.
const localToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())

let evidenceCount = 0
for (const account of rows) {
  const realm = str(account.realm)
  const evidence = helpers.growthEvidence(account)
  if (evidence) evidenceCount += 1
  // A CN account must never be the one carrying lastDailyChat as its only proof
  // in a way that hides lastActivityReport — the mapping has to prefer its own field.
  if (realm === 'cn' && str(account.lastActivityReport) && evidence !== str(account.lastActivityReport)) {
    problems.push(`${account.nickname || account.uid}: CN evidence did not prefer lastActivityReport`)
  }
  if (realm === 'intl' && str(account.lastDailyChat) && evidence !== str(account.lastDailyChat)) {
    problems.push(`${account.nickname || account.uid}: intl evidence did not prefer lastDailyChat`)
  }
  // Realm capability must agree with what the account actually has.
  if (!helpers.realmHasCheckin(realm) && str(account.lastCheckin)) {
    problems.push(`${account.nickname || account.uid}: realm ${realm} is not a check-in realm yet carries lastCheckin`)
  }
}

const cnRows = rows.filter(row => str(row.realm) === 'cn')
const cnWithReport = cnRows.filter(row => str(row.lastActivityReport))
console.log(`  accounts: ${rows.length} (cn ${cnRows.length}) · with 成长计划 evidence: ${evidenceCount}`)
console.log(`  cn with lastActivityReport: ${cnWithReport.length}/${cnRows.length}`)
if (cnRows.length > 0) {
  console.log(`  cn lastDailyChat (must be empty by construction): ${cnRows.filter(row => str(row.lastDailyChat)).length}`)
  // If a CN account ran today, the panel must be able to prove it. This is the
  // assertion that would have caught the original bug.
  const ranToday = cnRows.filter(row => str(row.lastActivityReport).startsWith(localToday))
  if (ranToday.length > 0) {
    const provable = ranToday.filter(row => helpers.growthEvidence(row) !== '')
    check(provable.length === ranToday.length,
      `${ranToday.length - provable.length} CN account(s) ran today but have no visible 成长计划 evidence`)
    console.log(`  cn ran today: ${ranToday.length} · provable: ${provable.length}`)
  }
}

if (problems.length === 0) {
  console.log('\nACCOUNT ACTIVITY OK — 成长计划 按版本读对字段，加油站只在支持签到的版本显示')
  process.exit(0)
}
console.log(`\nACCOUNT ACTIVITY CHECK FAILED — ${problems.length} problem(s):`)
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)
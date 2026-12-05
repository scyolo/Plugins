// Guard for the 派发健康 diagnosis.
//
// The bug this exists for: 国际版 had two healthy accounts, but the only API key
// named one of them in its `accounts` whitelist. The second account therefore had
// zero requests in its entire history while every visible field said "enabled".
// Nothing errored, nothing cooled down — it simply was never a candidate.
//
// So the assertions are about *naming the right gate*, in the right precedence:
// a static switch outranks a quota cap, and the whitelist outranks anything
// transient (waiting out a quota does not help an account no key can reach).
//
// Run: node scripts/dispatch-check.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const source = fs.readFileSync(path.join(root, 'src', 'client', '07c-dispatch.js'), 'utf8')
const accountsSource = fs.readFileSync(path.join(root, 'src', 'client', '05-accounts.js'), 'utf8')

const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }

// ---- 1. static wiring ----------------------------------------------------
check(/function dispatchBlocker\(/.test(source), '07c-dispatch.js: dispatchBlocker is missing')
check(/function realmDispatchReport\(/.test(source), '07c-dispatch.js: realmDispatchReport is missing')
check(/function DispatchCard\(/.test(source), '07c-dispatch.js: DispatchCard is missing')
check(/h\(DispatchCard,/.test(accountsSource), '05-accounts.js: the accounts page must render DispatchCard')
// It has to be fed the key list, or it cannot diagnose the whitelist gate at all.
check(/apiKeys: arr\(obj\(keySettings\.data\)\.api_keys\)/.test(accountsSource),
  '05-accounts.js: DispatchCard must receive the API key list')

// ---- 2. unit: gate precedence and whitelist semantics -------------------
const helpers = (() => {
  const str = v => (v === null || v === undefined ? '' : String(v))
  const arr = v => (Array.isArray(v) ? v : [])
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
  const shortId = v => str(v).slice(0, 8)
  const fmtInt = v => String(num(v))
  // eslint-disable-next-line no-new-func
  return new Function('str', 'arr', 'obj', 'num', 'shortId', 'fmtInt',
    `${source}; return { dispatchBlocker, keysReaching, realmDispatchReport, fmtRemain, fmtEpoch };`)(str, arr, obj, num, shortId, fmtInt)
})()

const NOW = 1796436846 // 2026-12-05 ~10:14 local, matches the incident
const HOUR = 3600
const account = (over) => ({ uid: 'u1', nickname: 'a', realm: 'intl', enabled: true, ...over })
const key = (over) => ({ id: 'k1', name: 'K', realm: 'intl', enabled: true, accounts: [], ...over })

// A healthy account with an unrestricted key is dispatchable.
check(helpers.dispatchBlocker(account({}), { apiKeys: [key({})], now: NOW }) === null,
  'a healthy account behind an unrestricted key must have no blocker')

// THE bug: the key names someone else, so this account can never be picked.
{
  const blocker = helpers.dispatchBlocker(account({ uid: 'u2' }), {
    apiKeys: [key({ accounts: ['someone-else'] })], now: NOW,
  })
  check(blocker && blocker.gate === 'whitelist',
    'an account absent from every key whitelist must report the whitelist gate')
}
// An empty whitelist means "no restriction", not "nobody".
check(helpers.dispatchBlocker(account({ uid: 'u2' }), { apiKeys: [key({ accounts: [] })], now: NOW }) === null,
  'an empty key whitelist must mean unrestricted, not blocked')
// A key bound to the other realm cannot dispatch this account.
{
  const blocker = helpers.dispatchBlocker(account({ uid: 'u2' }), {
    apiKeys: [key({ realm: 'cn', accounts: [] })], now: NOW,
  })
  check(blocker && blocker.gate === 'whitelist',
    'a key bound to the other realm must not count as able to dispatch')
}
// A disabled key cannot dispatch.
{
  const blocker = helpers.dispatchBlocker(account({ uid: 'u2' }), {
    apiKeys: [key({ enabled: false, accounts: [] })], now: NOW,
  })
  check(blocker && blocker.gate === 'whitelist',
    'a disabled key must not count as able to dispatch')
}
// A 通用 key (no realm) reaches any realm.
check(helpers.dispatchBlocker(account({ uid: 'u2' }), { apiKeys: [key({ realm: '', accounts: [] })], now: NOW }) === null,
  'a realm-less (通用) key must reach every pool')

// A live quota cap is a quota verdict, and it names the reset time.
// The gateway's real shape is a LIST of {model, expiresAt, startedAt, cappedAt};
// `cappedAt` present is what makes it a 6004 quota verdict rather than a throttle.
{
  const blocker = helpers.dispatchBlocker(account({
    modelCooldowns: [{ model: 'deepseek-v4.1-flash', expiresAt: NOW + 23 * HOUR, startedAt: NOW, cappedAt: NOW }],
  }), { apiKeys: [key({})], now: NOW })
  check(blocker && blocker.gate === 'quota', 'a live model cap must report the quota gate')
  check(/deepseek-v4\.1-flash/.test(blocker.text), 'the quota blocker must name the capped model')
  check(/23/.test(blocker.text), 'the quota blocker must show the remaining time')
}
// The same list entry WITHOUT cappedAt is an ordinary throttle, not a quota verdict.
{
  const blocker = helpers.dispatchBlocker(account({
    modelCooldowns: [{ model: 'deepseek-v4.1-flash', expiresAt: NOW + 5 * 60, startedAt: NOW }],
  }), { apiKeys: [key({})], now: NOW })
  check(blocker && blocker.gate === 'cooldown',
    'a model cooldown without cappedAt must report the cooldown gate, not quota')
}
// An expired cap is not a blocker.
check(helpers.dispatchBlocker(account({
  modelCooldowns: [{ model: 'm', expiresAt: NOW - 60, cappedAt: NOW - 7200 }],
}), { apiKeys: [key({})], now: NOW }) === null,
  'an expired model cap must not block')
// The legacy object shape still diagnoses correctly.
check(helpers.dispatchBlocker(account({ modelCaps: { 'm': { reset: NOW + HOUR } } }), { apiKeys: [key({})], now: NOW }).gate === 'quota',
  'the legacy modelCaps object shape must still report quota')

// Static switches outrank transient state: a disabled account with a quota cap is
// reported as disabled, because waiting out the cap would change nothing.
{
  const blocker = helpers.dispatchBlocker(account({
    enabled: false, modelCaps: { m: { reset: NOW + 999 * HOUR } },
  }), { apiKeys: [key({})], now: NOW })
  check(blocker && blocker.gate === 'disabled', 'a disabled account must report disabled, not the quota cap')
}

// ---- 3. the report distinguishes serviceable from wedged ----------------
{
  const report = helpers.realmDispatchReport(
    [account({ uid: 'a', nickname: 'ok' }), account({ uid: 'b', nickname: 'blocked' })],
    [key({ accounts: ['a'] })],
    { now: NOW },
  )
  check(report.rows.length === 2, 'the report must cover every account')
  check(report.ready.length === 1 && report.blocked.length === 1,
    'the report must split ready from blocked accounts')
  check(report.serviceable === true, 'a realm with one reachable account is still serviceable')
}
{
  // Every account blocked by the whitelist → the realm cannot serve at all.
  const report = helpers.realmDispatchReport(
    [account({ uid: 'a', nickname: 'ok' })],
    [key({ accounts: ['nobody'] })],
    { now: NOW },
  )
  check(report.serviceable === false, 'a realm where no account is reachable must report unserviceable')
  check(report.blocked[0].blocker.gate === 'whitelist', 'the blocking gate must be reported')
}

// ---- 4. duration formatting is readable ---------------------------------
check(helpers.fmtRemain(23 * HOUR * 1000).includes('23'), 'fmtRemain must show whole hours')
check(helpers.fmtRemain(30 * 1000) === '30 秒', 'fmtRemain must handle sub-minute values')
check(helpers.fmtRemain(-1000) === '已过期', 'fmtRemain must report an elapsed window')

if (problems.length === 0) {
  console.log('\nDISPATCH OK — 白名单缺口能被诊断出来，且静态开关优先于临时状态')
  process.exit(0)
}
console.log(`\nDISPATCH CHECK FAILED — ${problems.length} problem(s):`)
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)
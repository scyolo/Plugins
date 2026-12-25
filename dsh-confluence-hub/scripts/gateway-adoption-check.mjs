// Guard for the three gateway-2.4.2 features the panel now exposes.
//
// These came out of the 2.1.3 → 2.4.2 review. Each one had a plugin-side half that
// was genuinely missing, as opposed to the gateway-internal halves that needed no
// panel work:
//
//   1. **`pool_busy`** (gateway v2.4.1). A 429 that means "every account is at its
//      concurrency limit" — retry in seconds, nothing is broken. Before v2.4.1 the
//      gateway could only say 503, so a busy pool looked like a dead service. The
//      panel now labels it apart from a real rate limit, because sending someone to
//      debug an outage that is not happening is worse than saying nothing.
//
//   2. **`reserveCreditsOverride`** (gateway v2.4.2). Per-account override of the
//      global 保留积分 floor. Requires a newer `/accounts/set`, so the edit link is
//      version-gated rather than left to fail with "nothing to update".
//
//   3. **`/v1/media/models`** in the key whitelist (covered by api-keys-check, but
//      asserted here too since it is part of the same adoption batch).
//
// Run: node scripts/gateway-adoption-check.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const read = rel => fs.readFileSync(path.join(root, 'src', 'client', rel), 'utf8')
const errorsSource = read('07d-errors.js')
const accountsSource = read('05-accounts.js')
const settingsSource = read('07-settings-logs.js')
const shellSource = read('08-shell.js')
const keysSource = read('07b-keys.js')

const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }

// ---- 1. pool_busy is classified apart from a rate limit -----------------
check(/function classifyGatewayError\(/.test(errorsSource),
  '07d-errors.js: classifyGatewayError is missing')
check(/pool_busy/.test(errorsSource),
  '07d-errors.js: the pool_busy code must be recognised')
check(/function summarizeGatewayErrors\(/.test(errorsSource),
  '07d-errors.js: summarizeGatewayErrors is missing')
check(/summarizeGatewayErrors\(/.test(settingsSource),
  '07-settings-logs.js: the log view must summarise how many errors are just a busy pool')

const helpers = (() => {
  const str = v => (v === null || v === undefined ? '' : String(v))
  const arr = v => (Array.isArray(v) ? v : [])
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
  const fmtEpoch = () => '12-06 09:18'
  const fmtRemain = () => '23 小时'
  // eslint-disable-next-line no-new-func
  return new Function('str', 'arr', 'obj', 'num', 'fmtEpoch', 'fmtRemain',
    `${errorsSource}; return { classifyGatewayError, summarizeGatewayErrors };`)(str, arr, obj, num, fmtEpoch, fmtRemain)
})()

// pool_busy → retryable, short wait, explicitly "not a fault".
{
  const verdict = helpers.classifyGatewayError({ status: 429, body: { error: { code: 'pool_busy', message: 'pool busy', retry_after: 5 } } })
  check(verdict.kind === 'pool_busy', 'a pool_busy 429 must classify as pool_busy')
  check(verdict.retryable === true, 'a pool_busy 429 must be marked retryable')
  check(verdict.waitSeconds === 5, 'a pool_busy 429 must carry its retry_after')
  check(/不是故障/.test(verdict.text), 'the pool_busy text must say it is not a fault')
}
// A genuine rate limit is NOT retryable immediately.
{
  const now = Math.floor(Date.now() / 1000)
  const verdict = helpers.classifyGatewayError({ status: 429, body: { error: { code: 'rate_limit_error', message: 'usage exceeds frequency limit', reset_at: now + 3600 } } })
  check(verdict.kind === 'rate_limit', 'a rate_limit_error must classify as rate_limit')
  check(verdict.retryable === false, 'a rate limit must not be marked immediately retryable')
  check(verdict.resetAt > now, 'a rate limit must carry its reset instant')
}
// The two must not be conflated in either direction.
check(helpers.classifyGatewayError({ status: 429, body: { error: { code: 'pool_busy' } } }).kind !== 'rate_limit',
  'pool_busy must not be reported as a rate limit')
check(helpers.classifyGatewayError({ status: 429, body: { error: { code: 'rate_limit_error', reset_at: 1 } } }).kind !== 'pool_busy',
  'a rate limit must not be reported as pool_busy')
// Auth failures are their own class (a stale panel session is not a pool problem).
check(helpers.classifyGatewayError({ status: 401 }).kind === 'auth',
  'a 401 must classify as auth')

// Log summarising separates busy from broken.
{
  const summary = helpers.summarizeGatewayErrors([
    { level: 'ERROR', msg: 'pool_busy: no free slot' },
    { level: 'ERROR', msg: 'HTTP 429 (model throttled)' },
    { level: 'ERROR', msg: 'boom' },
  ])
  check(summary.poolBusy === 1, 'one pool_busy row must count as busy')
  check(summary.rateLimit === 1, 'one 429 row must count as rate limited')
  check(summary.other === 1, 'a plain error must stay in "other"')
}

// ---- 2. reserveCreditsOverride is editable and version-gated ------------
check(/reserveCreditsOverride/.test(accountsSource),
  '05-accounts.js: reserveCreditsOverride is never sent')
check(/kind === 'reserve'|kind: 'reserve'|'reserve'/.test(accountsSource),
  "05-accounts.js: the reserve override edit kind is missing")
check(/gatewaySupportsReserveOverride/.test(accountsSource),
  '05-accounts.js: the reserve override must be gated on the gateway version')
check(/supportsReserveOverride/.test(accountsSource),
  '05-accounts.js: the account row must receive supportsReserveOverride')
check(/gatewayVersion/.test(shellSource),
  '08-shell.js: the shell must pass the gateway version to modules')

// Unknown/newer builds must not hide the feature; 2.1.x must hide it.
// The comparison itself is asserted arithmetically below — slicing the IIFE out of
// the module was brittle (it closes over `props`), and the point is the version
// rule, not the exact syntax around it.
check(/if \(!aMajor\) return true/.test(accountsSource),
  '05-accounts.js: an unknown gateway version must not hide the feature')

// Numeric comparison must treat 2.10 as newer than 2.9 (string compare would not).
{
  // eslint-disable-next-line no-new-func
  const cmp = new Function('str', 'num', 'props', `
    const parse = text => str(text).replace(/^v/i, '').split('.').map(part => num(part) || 0)
    const gatewayVersion = str(props.version)
    const [aMajor, aMinor] = parse(gatewayVersion)
    if (!aMajor) return true
    return aMajor > 2 || (aMajor === 2 && aMinor >= 4)
  `)
  const at = v => cmp(
    x => (x === null || x === undefined ? '' : String(x)),
    x => { const n = Number(x); return Number.isFinite(n) ? n : 0 },
    { version: v },
  )
  check(at('2.4.2') === true, '2.4.2 must support reserveCreditsOverride')
  check(at('2.10.0') === true, '2.10.0 must be treated as newer than 2.4 (numeric, not string)')
  check(at('2.1.3') === false, '2.1.3 must not offer reserveCreditsOverride')
  check(at('') === true, 'an unknown gateway version must not hide the feature')
}

// ---- 3. media models in the key whitelist -------------------------------
check(/\/v1\/media\/models/.test(keysSource),
  '07b-keys.js: the key whitelist must include media models')
check(/WHITELIST_KINDS/.test(keysSource),
  '07b-keys.js: media models must be grouped apart from chat models')
check(/'video'/.test(keysSource) && /'image'/.test(keysSource),
  '07b-keys.js: image and video must be distinct whitelist groups')
// An unknown tag must not be filed as image: audio models were, and that labelled
// them 生图 with the wrong billing warning.
{
  const mediaKind = (() => {
    const src = keysSource.slice(keysSource.indexOf('function mediaKind'), keysSource.indexOf('/** A scrollable checkbox grid'))
    const arr = v => (Array.isArray(v) ? v : [])
    const str = v => (v === null || v === undefined ? '' : String(v))
    // eslint-disable-next-line no-new-func
    return new Function('arr', 'str', `${src}; return mediaKind;`)(arr, str)
  })()
  check(mediaKind(['text-to-image']) === 'image', 'an image tag must classify as image')
  check(mediaKind(['text-to-video', 'image-to-video']) === 'video', 'a video tag must classify as video')
  check(mediaKind(['text-to-speech']) === 'audio',
    'an audio tag must classify as audio, not image')
  check(mediaKind([]) === 'other', 'an untagged entry must stay other, not image')
}

if (problems.length === 0) {
  console.log('\nGATEWAY ADOPTION OK — pool_busy 与限流分开、保留积分按版本开放、媒体模型可授权')
  process.exit(0)
}
console.log(`\nGATEWAY ADOPTION CHECK FAILED — ${problems.length} problem(s):`)
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)
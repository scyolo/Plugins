// Regression guard for "签到成功但积分没变".
//
// The failure was a missing step, not a wrong number: the gateway's daily-benefit
// routes write the sign-in but never re-read the balance, and every panel read
// (`/accounts`, `/accounts/credits/grants`) serves the cached snapshot. A click that
// reloaded only those reads therefore showed the balance from *before* the sign-in.
//
// What must hold now, checked statically because none of it needs a network:
//   1. every automation / accounts action that can grant credit passes a `settle`
//      target, so the balance is re-read after it;
//   2. `settleCredits` reloads *after* the refresh, never before;
//   3. a `busy: true` reply from the gateway is treated as "nothing refreshed",
//      not as success;
//   4. no panel read is used as if it refreshed on its own.
//
// Run: node scripts/credit-settle-check.mjs   (exits non-zero on a problem)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const sourceDir = path.join(root, 'src', 'client')

const read = name => fs.readFileSync(path.join(sourceDir, name), 'utf8')
const base = read('01-base.js')
const accounts = read('05-accounts.js')
const automation = read('06-automation.js')
const overview = read('04-overview.js')

const problems = []
const check = (ok, message) => { if (!ok) problems.push(message) }

// ---- 1. the refresh primitive exists and is the documented route ----------
check(/async function refreshCredits\(/.test(base),
  '01-base.js: refreshCredits() is missing')
check(/gw\('\/accounts\/credits', \{ method: 'POST'/.test(base),
  "01-base.js: refreshCredits() must POST /accounts/credits (the only route that re-reads a balance)")

// The whole-pool sweep is one paced upstream call per account, so a click must
// always name its targets instead of sending a bare body.
check(/body: \{ uids: wanted \}/.test(base),
  '01-base.js: refreshCredits() must send an explicit uids list')

// ---- 2. busy means nothing was refreshed ---------------------------------
check(/payload\.busy === true/.test(base) && /ok: false,\s*\n\s*busy: true/.test(base),
  '01-base.js: a busy reply must resolve ok:false so the caller cannot report a stale number as fresh')

// ---- 3. reload happens after the refresh ---------------------------------
// Two branches legitimately reload *without* refreshing first: "nothing to settle"
// and "the refresh failed". Both end the function before the value the callers use
// is computed. The invariant is therefore: the reload that produces the numbers the
// caller reports comes after `refreshCredits`.
{
  const start = base.indexOf('async function settleCredits(')
  check(start >= 0, '01-base.js: settleCredits() is missing')
  const settle = start >= 0 ? base.slice(start) : ''
  const refreshAt = settle.indexOf('const outcome = await refreshCredits(uids)')
  check(refreshAt >= 0, '01-base.js: settleCredits() does not call refreshCredits()')
  if (refreshAt >= 0) {
    const afterRefresh = settle.slice(refreshAt)
    check(/await Promise\.all\(reloads\.map/.test(afterRefresh),
      '01-base.js: settleCredits() does not reload the panel loaders after the refresh')
    // Both non-refreshing reloads must sit inside a branch that returns early.
    const beforeRefresh = settle.slice(0, refreshAt)
    check(/if \(uids\.length === 0\)[\s\S]*?return \{/.test(beforeRefresh),
      '01-base.js: the empty-target reload must return before reaching the refresh')
    // The reported movement is read from the post-reload rows, never the pre-action
    // snapshot — otherwise the toast would describe the wrong side of the change.
    const movementAt = afterRefresh.indexOf('creditMovement(opts.before, afterRows')
    check(movementAt >= 0,
      '01-base.js: settleCredits() must compute the movement from the post-refresh rows')
  }
}

// ---- 4. the sign-in receipt is read honestly -----------------------------
check(/str\(item\.state\) === 'already'/.test(base),
  "01-base.js: checkinReceiptText() must special-case state 'already' (no credit granted)")
check(/function checkinWasFresh\(/.test(base),
  '01-base.js: checkinWasFresh() is missing')

// ---- 5. every credit-granting action settles its accounts ----------------
// The routes below all grant credit upstream; each call site must name a settle
// target, otherwise the click leaves the panel on the pre-action balance.
const settleCalls = [
  ['06-automation.js', automation, "'一键国内版签到', '/accounts/checkin'"],
  ['06-automation.js', automation, "'一键国际版签到', '/accounts/daily-chat'"],
  ['06-automation.js', automation, "'未活跃打卡', '/accounts/daily-chat'"],
  ['06-automation.js', automation, "'猫猫旅行', '/tasks/travel'"],
  ['06-automation.js', automation, "'连登管家与抽奖', '/tasks/streak-bonus'"],
  ['06-automation.js', automation, "'夜猫子任务', '/tasks/night'"],
  ['06-automation.js', automation, "'一键执行每日任务', '/tasks/run'"],
  ['06-automation.js', automation, "'一键完成一次性任务', '/tasks/run'"],
]
for (const [name, text, needle] of settleCalls) {
  const at = text.indexOf(needle)
  check(at >= 0, `${name}: call site ${needle} not found`)
  if (at < 0) continue
  // The call spans to the closing of `act(...)`: look at the next ~420 chars.
  const window = text.slice(at, at + 420)
  check(/settle:/.test(window), `${name}: ${needle} does not pass a settle target`)
}

// The single claim path takes its uid from the row, not from a constant.
check(/settle: \[uid\]/.test(automation),
  '06-automation.js: /tasks/claim must settle the claimed account')

// ---- 6. the accounts page settles too ------------------------------------
check(/await settleCredits\(\{ uids: settleUids/.test(accounts),
  '05-accounts.js: act() must settle the accounts a benefit action touched')
check(/function settleTargets\(/.test(accounts),
  '05-accounts.js: settleTargets() is missing')
check(/function isBenefitRoute\(/.test(accounts),
  '05-accounts.js: isBenefitRoute() is missing')

// Non-credit routes must not trigger a refresh: on a real pool that is one paced
// upstream call per account, for a balance that cannot have moved.
{
  const fn = accounts.slice(accounts.indexOf('function settleTargets('))
  // End of the function, line-ending agnostic: a CRLF checkout makes a literal
  // "\n}" search miss and the slice then runs to the end of the file, silently
  // weakening every assertion below it.
  const endMatch = fn.match(/\r?\n\}/)
  const body = endMatch ? fn.slice(0, endMatch.index + endMatch[0].length) : fn
  for (const route of ['/accounts/set', '/accounts/test', '/accounts/delete', '/accounts/refresh']) {
    check(!body.includes(`'${route}'`), `05-accounts.js: settleTargets() must not refresh for ${route}`)
  }
}

// The credit dialog must read live rather than trust the clicked row.
check(/function CreditsDetail\(/.test(accounts),
  '05-accounts.js: CreditsDetail() is missing')
check(/body: \{ uid, refresh: true \}/.test(accounts),
  '05-accounts.js: the credit dialog must re-read with refresh: true')

// ---- 7. the overview offers the manual refresh ---------------------------
check(/async function refreshAllCredits\(/.test(overview),
  '04-overview.js: refreshAllCredits() is missing')
check(/onClick: refreshAllCredits/.test(overview),
  '04-overview.js: the 刷新积分 button is not wired to refreshAllCredits')

// ---- 8. the intl welfare total reads a field the payload has ------------
// `source_inferred` is not in the grants payload; matching on it made the intl
// total permanently zero.
check(!/source_inferred/.test(automation),
  '06-automation.js: welfareTotal() still matches on source_inferred, which the payload never contains')

if (problems.length === 0) {
  console.log('CREDIT SETTLE OK — every credit-granting action refreshes the accounts it touched')
  process.exit(0)
}
console.log(`CREDIT SETTLE FAILED — ${problems.length} problem(s):`)
for (const problem of problems) console.log(`  - ${problem}`)
process.exit(1)
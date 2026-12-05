// The renewal engine, shared by the in-process plugin and the detached keeper.
//
// Why one module: the keeper and the plugin must agree, to the letter, on *when* an account is
// worth renewing and *what* a failure means. In v1 they did not — the keeper treated an already
// expired access credential as "the user must sign in again" and stopped trying, even though the
// rotating refresh chain still had weeks left. Sleeping the machine overnight was enough to lose
// a working account. This module is the fix, and both callers now go through it.
//
// Hard rules it enforces:
//  1. expire is not death: an expired access credential is renewed as long as a refresh token
//     exists and its rotating chain has not run out;
//  2. a failure never deletes or blanks an account — an authentication rejection sets
//     `needsLoginAt` (the user must act), anything else schedules a retry with backoff and leaves
//     the credentials alone so a recovered upstream can still rescue it;
//  3. refresh tokens are single-use, so callers must never run two renewals for one account at
//     the same time (the pool serialises per account, the keeper holds a single-instance lock);
//  4. **a spent refresh token is a race until proven otherwise.** Upstream answers a second
//     redemption of the same token with `400 … the refresh token has been used`. That message
//     does not mean the account is dead — it means somebody else already rotated the chain, and
//     their new credentials are usually already on disk. So the *last* thing this module does
//     before declaring a dead chain is re-read the store and adopt whatever a concurrent writer
//     persisted. Only when nothing rotated is `needsLoginAt` set.
import { refreshAccount } from './upstream.js'
import { CREDENTIAL_SKEW_MS, isExpired, isExpiring, loadAccounts, normalizeAccount, preserveAccountMeta } from './store.js'

/** Retry ladder after a non-authentication failure: 1m, 5m, 15m, 1h, then every 6h. */
export const RENEW_BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000]

/** Delay before the next attempt, given how many consecutive attempts have failed. */
export function renewBackoffMs(attempts) {
  const index = Math.min(RENEW_BACKOFF_MS.length - 1, Math.max(0, (Number(attempts) || 0) - 1))
  return RENEW_BACKOFF_MS[index]
}

/**
 * How long to wait before the second read of the account store when a refresh token comes back
 * "already used". It covers the in-flight window: the writer that won the race may be between
 * "upstream answered" and "rename finished", and declaring the chain dead in that gap is exactly
 * the bug this module exists to prevent.
 */
export const RACE_RECHECK_MS = 1500

/** Read the account store, tolerating a reader that is mid-rename. */
function defaultReload() {
  try {
    return loadAccounts()
  } catch {
    return null
  }
}

const defaultWait = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Credentials another writer persisted for this account, if they are newer and usable.
 *
 * "Rotated" is judged on the three values a redemption changes together — the refresh token, the
 * STS token and its expiry — so a store that merely echoes the record we already hold is not
 * mistaken for a rescue. An expired result is refused: adopting it would hand the caller a
 * credential that is already dead.
 */
export function adoptRotated(account, reload = defaultReload) {
  if (!account?.key) return null
  const state = reload?.()
  const current = state?.accounts?.[account.key]
  if (!current) return null
  const tokenNow = String(current.securityToken || current.token || '')
  if (!tokenNow) return null
  const rotated =
    String(current.refreshToken || '') !== String(account.refreshToken || '')
    || tokenNow !== String(account.securityToken || account.token || '')
    || String(current.expiration || '') !== String(account.expiration || '')
  if (!rotated) return null
  if (isExpired(current)) return null
  return normalizeAccount(current)
}

/**
 * Renew one account and return the record that should be persisted.
 *
 * Never throws for an expected upstream failure: the caller gets `{ ok:false, account, error,
 * auth }` so it can store the outcome either way. `account` is always a complete, normalized
 * record — on success it carries the new credentials, on failure the old ones plus the retry plan.
 *
 * `reload` and `wait` exist so the race branch can be driven without touching the real store or
 * sleeping for real; production passes neither and gets `loadAccounts()` plus a plain timer.
 */
export async function renewOne(account, { by = 'plugin', now = Date.now(), log, reload = defaultReload, wait = defaultWait } = {}) {
  const at = nowIso(now)
  const label = account.label || account.userName || String(account.key ?? '').slice(0, 8)
  try {
    const fresh = await refreshAccount(account)
    const merged = normalizeAccount(preserveAccountMeta(account, {
      ...fresh,
      key: account.key,
      storedAt: account.storedAt || at,
    }))
    merged.lastRenewAt = at
    merged.lastRenewBy = by
    merged.refreshIssuedAt = at
    merged.renewAttempts = 0
    merged.nextRenewAt = null
    merged.lastRenewError = ''
    merged.needsLoginAt = null
    log?.(`renewed ${label} (valid to ${merged.expiration || '?'})`)
    return { ok: true, account: merged }
  } catch (error) {
    const message = String(error?.message ?? error)

    // --- rule 4: a spent token is a race until proven otherwise -------------- //
    if (error?.race === true) {
      let adopted = adoptRotated(account, reload)
      if (!adopted) {
        await wait(RACE_RECHECK_MS)
        adopted = adoptRotated(account, reload)
      }
      if (adopted) {
        log?.(`adopted a completion another writer made for ${label} (refresh token was already spent)`)
        return { ok: true, account: adopted, adopted: true }
      }
      // Nothing rotated: the chain really has been consumed and no usable credential exists.
      const dead = normalizeAccount({
        ...account,
        needsLoginAt: at,
        renewAttempts: 0,
        nextRenewAt: null,
        lastRenewError: `刷新令牌已被使用且没有新凭证落盘，需要重新登录：${message}`.slice(0, 200),
      })
      log?.(`refresh chain for ${label} is spent with no replacement on disk: sign-in required`)
      return { ok: false, account: dead, error: message, auth: true, race: true }
    }

    // An authentication rejection means the refresh token itself is dead: retrying cannot help,
    // and pretending otherwise would hide a "sign in again" prompt for days.
    const auth = error?.auth === true
    const base = { ...account, lastRenewError: message.slice(0, 200) }
    if (auth) {
      base.needsLoginAt = at
      base.renewAttempts = 0
      base.nextRenewAt = null
    } else {
      const attempts = (Number(account.renewAttempts) || 0) + 1
      base.renewAttempts = attempts
      base.nextRenewAt = nowIso(now + renewBackoffMs(attempts))
    }
    log?.(`renew failed for ${label}${auth ? ' (needs sign-in)' : ''}: ${message.slice(0, 200)}`)
    return { ok: false, account: normalizeAccount(base), error: message, auth }
  }
}

/**
 * One renewal pass over a list of accounts, strictly serial.
 *
 * Serial on purpose: refresh tokens rotate on use, so two concurrent renewals for the same
 * account — or a pass that races the keeper — would invalidate each other's chain.
 */
export async function renewPass(accounts, { by = 'plugin', now = Date.now(), skewMs = CREDENTIAL_SKEW_MS, log, reload = defaultReload, wait = defaultWait } = {}) {
  const results = []
  const needsLogin = []
  const retrying = []
  let renewed = 0
  let adopted = 0
  let skipped = 0

  for (const account of accounts) {
    const key = String(account?.key ?? '')
    const label = account?.label || account?.userName || key.slice(0, 8)
    if (!account) continue

    const reason = skipReason(account, { now })
    if (reason) {
      skipped += 1
      // "needs sign-in" is not a skip the operator should have to discover: report it every pass.
      if (account.needsLoginAt || !account.refreshToken) needsLogin.push(label)
      results.push({ key, label, state: 'skipped', ok: true, reason })
      continue
    }
    if (!needsRenewal(account, { now, skewMs })) {
      skipped += 1
      results.push({ key, label, state: 'idle', ok: true, reason: '' })
      continue
    }

    const outcome = await renewOne(account, { by, now: Date.now(), log, reload, wait })
    // `account` is the record the caller must persist: every branch below returns a complete one.
    if (outcome.ok) {
      if (outcome.adopted) adopted += 1
      else renewed += 1
      results.push({
        key, label, state: outcome.adopted ? 'adopted' : 'renewed', ok: true,
        expiration: outcome.account.expiration, reason: '', account: outcome.account,
      })
      continue
    }
    if (outcome.auth) {
      needsLogin.push(label)
      results.push({ key, label, state: 'needs-login', ok: false, reason: outcome.error, account: outcome.account })
      continue
    }
    retrying.push({ label, attempts: outcome.account.renewAttempts, nextAt: outcome.account.nextRenewAt, error: outcome.error })
    results.push({ key, label, state: 'retrying', ok: false, reason: outcome.error, account: outcome.account })
  }

  const updated = results.filter(item => item.account).map(item => item.account)
  return { checked: accounts.length, renewed, adopted, skipped, needsLogin, retrying, results, updated }
}


/**
 * Should this account be renewed now?
 *
 * Renewal is due both *before* the access credential lapses (the normal case) and *after* it has
 * (the case v1 got wrong). `nextRenewAt` is the backoff gate, so a failing account is retried on
 * a schedule instead of on every pass.
 *
 * Two caller profiles share this test:
 *  * the keeper (background): respects `autoRenew` and the backoff gate;
 *  * an on-demand request (the user is waiting): still needs the backoff gate — hammering a dead
 *    endpoint helps nobody — but must not honour `autoRenew`, because that switch only governs
 *    background work. A user who turned保活 off still expects their request to refresh a token.
 */
export function needsRenewal(account, { now = Date.now(), skewMs = CREDENTIAL_SKEW_MS, respectAutoRenew = true } = {}) {
  if (!account) return false
  if (respectAutoRenew && account.autoRenew === false) return false
  if (!account.refreshToken) return false
  if (account.needsLoginAt) return false
  const nextAt = Date.parse(account.nextRenewAt ?? '')
  if (Number.isFinite(nextAt) && nextAt > now) return false
  // Both halves honour the injected `now`, so the answer is a pure function of it. Reading the
  // wall clock here (as an earlier draft did) made the "expired is still renewable" rule
  // untestable and quietly time-dependent.
  return isExpiring(account, skewMs, now) || isExpired(account, now)
}

/**
 * A short, user-facing reason for skipping an account. `null` means "nothing to explain".
 *
 * Takes `now` like `needsRenewal` does, so one pass evaluates every account against a single
 * instant instead of half against the caller's clock and half against the wall clock.
 */
export function skipReason(account, { now = Date.now() } = {}) {
  if (!account) return '账号不存在'
  if (account.autoRenew === false) return '自动续期已关闭'
  if (account.needsLoginAt) return '需要重新登录'
  if (!account.refreshToken) return '没有刷新令牌'
  const nextAt = Date.parse(account.nextRenewAt ?? '')
  if (Number.isFinite(nextAt) && nextAt > now) return `等待重试（${new Date(nextAt).toLocaleString('zh-CN')}）`
  return null
}

function nowIso(at) {
  return new Date(at).toISOString()
}

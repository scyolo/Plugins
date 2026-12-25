// Standalone entry point for the credential keeper. Launched detached by the plugin with an
// external Node runtime when one is available; the Electron fallback sets ELECTRON_RUN_AS_NODE=1.
// Never imported by the plugin itself (importing it would start work).
//
//   node keeper-main.js --home <DSH_HOME>
//
// One job: keep every account's refresh chain alive, at most once every twenty minutes. The
// decision of what counts as "worth renewing" lives in `lib/renew.js`, which the in-process
// plugin uses too — an access credential that has already lapsed is still renewed here, because
// the refresh chain behind it is good for weeks. Only an upstream authentication rejection turns
// an account into "needs sign-in", and even then the record is kept, never deleted.
//
// The very first thing this process does is take the keeper lock. Refresh tokens are single-use,
// so "two keepers" is not redundancy — it is data loss: the winner rotates the chain and the loser
// presents the consumed token, gets `400 … has been used`, and used to mark a healthy account as
// 需要重新登录. A process that cannot take the lock therefore exits before it reads a credential.
import fs from 'node:fs'
import {
  KEEPER_HEARTBEAT_MS,
  KEEPER_PROTOCOL,
  KEEPER_REFRESH_SKEW_MS,
  KEEPER_TICK_MS,
  KEEPER_WAKE_MS,
  KEEPER_WEDGED_MS,
  acquireKeeperLock,
  clearKeeperState,
  clearKeeperRequest,
  keeperLockHolder,
  keeperLockPath,
  keeperLogPath,
  readKeeperRequest,
  releaseKeeperLock,
  writeKeeperState,
} from './keeper.js'
import { accountList, accountsPath, ensureMigrated, isCredentialRollback, loadAccounts, normalizeAccount, preserveAccountMeta, saveAccounts } from './store.js'
import { renewPass } from './renew.js'
import { dshHome } from './util.js'

const argv = process.argv.slice(2)
const homeArg = argv.indexOf('--home')
const home = homeArg >= 0 && argv[homeArg + 1] ? argv[homeArg + 1] : dshHome()
// --home must govern the *account store* too, not only the keeper's own lock and state files.
// Without this, a keeper started for another home still reads and rewrites this machine's real
// accounts while holding a lock nobody else can see — two writers, one store, which is the one
// thing the lock exists to prevent (and how a single-use refresh token gets spent twice).
process.env.DSH_HOME = home
const pluginVersion = process.env.DSH_CODEARTS_HUB_VERSION ?? '0.4.0'
const logPath = keeperLogPath(home)

/** One human-readable line per event; never a token, refresh token, or key. */
function log(message) {
  try {
    fs.appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`, { mode: 0o600 })
  } catch { /* logging must never break the keeper */ }
}

// ---------------------------------------------------------------------------
// Single instance
// ---------------------------------------------------------------------------
// Taken before `ensureMigrated()` and before any credential is read. Losing this race is a normal
// outcome (a second DSH window, a plugin reload, the watchdog), not an error.
const lock = acquireKeeperLock(home)
if (!lock.ok) {
  log(`keeper not started: ${lock.reason} (pid ${process.pid} exits without touching credentials)`)
  process.exit(0)
}

ensureMigrated()

const state = {
  plugin: 'dsh-confluence-hub',
  pid: process.pid,
  startedAt: Date.now(),
  heartbeatAt: Date.now(),
  home,
  version: pluginVersion,
  execPath: process.execPath,
  // The plugin reads this to decide whether a manual renewal can be handed over instead of
  // refused with 「保活进程正在负责续期」.
  protocol: KEEPER_PROTOCOL,
  lock: keeperLockPath(home),
  lastPass: null,
  lastRequest: null,
}

writeKeeperState(state, home)
log(`keeper started (pid ${process.pid}, home ${home}, node ${process.version}, exec ${process.execPath}); lock acquired`)


const heartbeat = setInterval(() => {
  // A heartbeat that cannot be written is a fact worth recording, but it is not a reason to
  // stop: the lock — not this file — is what proves the keeper is the keeper.
  state.heartbeatAt = Date.now()
  try { writeKeeperState(JSON.parse(JSON.stringify(state)), home) } catch (error) { log(`heartbeat write failed: ${error?.message}`) }
}, KEEPER_HEARTBEAT_MS)
// Deliberately refed: the heartbeat timer is what keeps this process alive between passes.
// Unref'ing both timers would let Node exit right after the first pass.

let idlePasses = 0
let stopping = false
let tickTimer
let wakeTimer

function shutdown(reason) {
  if (stopping) return
  stopping = true
  log(`keeper stopping: ${reason}`)
  clearInterval(heartbeat)
  clearInterval(wakeTimer)
  clearTimeout(tickTimer)
  // Only the owner may erase the shared files: after a takeover they belong to the new keeper,
  // and deleting its state file would make the plugin believe 保活 had stopped.
  if (ownsLock()) {
    releaseKeeperLock(home)
    clearKeeperState(home)
  }
  process.exit(0)
}

/**
 * The lock changed hands: the watchdog killed us, or a newer keeper took over.
 *
 * Continuing would mean two processes renewing the same single-use refresh tokens, so this exits
 * *without* touching the lock or the state file the new owner is already writing.
 */
function ownsLock() {
  return keeperLockHolder(home) === process.pid
}

if (!ownsLock()) shutdown('lock is not ours after startup')


/** True when at least one account could still be renewed by this process. */
function hasWork(accounts) {
  return accounts.some(account => account.autoRenew !== false && Boolean(account.refreshToken))
}

/**
 * Persist the records a pass produced, re-reading the store first.
 *
 * Re-reading matters: DSH may have added, edited or deleted an account while this process slept,
 * and writing back a snapshot captured before the pass would silently undo that. Only the keys
 * this pass touched are merged, only into entries that still exist, and the operator fields come
 * from the *current* store rather than the pass's older copy — renaming or re-weighting an account
 * must not be rolled back by the next renewal.
 */
function persist(updated) {
  if (!Array.isArray(updated) || updated.length === 0) return 0
  let applied = 0
  let rolledBack = 0
  const fresh = loadAccounts()
  for (const record of updated) {
    if (!record || !record.key) continue
    const current = fresh.accounts[record.key]
    if (!current) continue
    // The loser of a concurrent renewal holds older credentials than the winner already wrote.
    // Writing its record back — even only to record "this one failed" — would destroy the good
    // rotation and leave the account genuinely dead, so the newer record always wins.
    if (isCredentialRollback(current, record)) {
      rolledBack += 1
      continue
    }
    fresh.accounts[record.key] = normalizeAccount(preserveAccountMeta(current, { ...record }))
    applied += 1
  }
  if (rolledBack > 0) {
    log(`store merge: kept newer credentials for ${rolledBack} account(s) (refused to roll a rotation back)`)
  }
  if (applied > 0 && Object.keys(fresh.accounts).length > 0) saveAccounts(fresh)
  return applied
}

async function pass() {
  // Ownership is re-checked at the top of every pass, not just at startup: a keeper that lost
  // the lock (watchdog hand-off, a manual takeover) must stop before it spends a refresh token.
  if (!ownsLock()) {
    shutdown('lock was taken over by another keeper')
    return
  }

  const accountsFile = accountsPath()
  if (!fs.existsSync(accountsFile)) {
    idlePasses += 1
    state.lastPass = { at: Date.now(), checked: 0, renewed: 0, skipped: 0, needsLogin: [], retrying: [], note: 'no account file' }
    log('pass: no account file yet')
    return
  }

  let store
  try {
    store = loadAccounts()
  } catch (error) {
    state.lastPass = { at: Date.now(), checked: 0, renewed: 0, skipped: 0, needsLogin: [], retrying: [], error: String(error?.message ?? error) }
    log(`pass failed to read store: ${error?.message}`)
    return
  }

  const accounts = accountList(store)
  if (accounts.length === 0) {
    idlePasses += 1
    state.lastPass = { at: Date.now(), checked: 0, renewed: 0, skipped: 0, needsLogin: [], retrying: [], note: 'no accounts' }
    if (idlePasses >= 3) shutdown('no accounts for three passes')
    return
  }
  if (!hasWork(accounts)) {
    idlePasses += 1
    state.lastPass = {
      at: Date.now(), checked: accounts.length, renewed: 0, skipped: accounts.length, needsLogin: [], retrying: [],
      note: 'no account has automatic renewal enabled',
    }
    if (idlePasses >= 3) shutdown('nothing to renew for three passes')
    return
  }
  idlePasses = 0

  const outcome = await renewPass(accounts, {
    by: 'keeper',
    skewMs: KEEPER_REFRESH_SKEW_MS,
    log,
    // The keeper is the only writer while it holds the lock, so a "refresh token already used"
    // here can only be the plugin (or a leftover process) finishing a rotation first: adopting
    // its result is the whole point of the race check in `renew.js`.
    reload: loadAccounts,
  })

  const applied = persist(outcome.updated)
  if (applied !== outcome.updated.length) {
    log(`store merge: applied ${applied} of ${outcome.updated.length} updated record(s)`)
  }

  state.lastPass = {
    at: Date.now(),
    checked: outcome.checked,
    renewed: outcome.renewed,
    adopted: outcome.adopted ?? 0,
    skipped: outcome.skipped,
    needsLogin: outcome.needsLogin,
    retrying: outcome.retrying,
    // A retry that is waiting out its backoff is not a failure of this pass, but it must be
    // visible: it is the difference between "will fix itself" and "needs the user".
    note: outcome.retrying.length > 0 ? `${outcome.retrying.length} 个账号将在退避后重试` : null,
  }
}

let running = false
let wakePending = false

/**
 * One pass, then the next tick.
 *
 * Re-entrancy is refused rather than queued into the current pass: two concurrent passes would
 * spend the same single-use refresh token twice, which is the one failure mode this whole module
 * exists to prevent. A request that arrives mid-pass sets `wakePending` and runs immediately
 * after, so a click during a pass still gets an answer.
 */
async function loop() {
  if (running) {
    wakePending = true
    return
  }
  running = true
  try {
    await pass()
  } catch (error) {
    log(`pass crashed: ${error?.message}`)
    state.lastPass = {
      at: Date.now(), checked: 0, renewed: 0, skipped: 0, needsLogin: [], retrying: [],
      error: String(error?.message ?? error),
    }
  } finally {
    running = false
  }
  // Persist after every pass, including the early-return branches, so the plugin's status view
  // reflects the latest pass without waiting for the next heartbeat. Stamping the handoff request
  // here is how the plugin can tell "the keeper ran and it did not rotate" from "nobody ran".
  if (state.lastRequest && !state.lastRequest.handledAt) state.lastRequest.handledAt = Date.now()
  try { writeKeeperState(JSON.parse(JSON.stringify(state)), home) } catch { /* best effort */ }
  if (stopping) return
  if (wakePending) {
    wakePending = false
    tickTimer = setTimeout(loop, 0)
    return
  }
  tickTimer = setTimeout(loop, KEEPER_TICK_MS)
}

/**
 * Run a pass now instead of at the next twenty-minute tick.
 *
 * The plugin writes a request file when the user clicks「续期」or when a chat request needs a
 * younger credential than the one on disk. Clearing the pending tick first is what keeps one
 * timer chain: two chains would double every later pass.
 */
function wake(reason) {
  if (stopping) return
  clearTimeout(tickTimer)
  tickTimer = setTimeout(loop, 0)
  if (reason) log(`woken early: ${reason}`)
}

/**
 * Watch for a handoff request.
 *
 * One second is the price of a responsive「续期」button; the read is a tiny JSON file that usually
 * does not exist, and the whole check is skipped while a pass is already in flight.
 */
let lastRequestId = ''
function checkRequest() {
  if (stopping) return
  let request
  try {
    request = readKeeperRequest(home)
  } catch {
    return
  }
  if (!request || request.id === lastRequestId) return
  lastRequestId = request.id
  state.lastRequest = { id: request.id, at: request.at, keys: request.keys, handledAt: null }
  clearKeeperRequest(home)
  const what = request.keys.length > 0 ? request.keys.length + ' account(s)' : 'all due'
  // Mid-pass: queue one more pass right after this one instead of dropping the request for
  // twenty minutes. loop() refuses re-entry on its own, so this cannot become two passes.
  if (running) {
    wakePending = true
    log(`renewal requested by the plugin while a pass was running (${what}); queued`)
    return
  }
  wake(`renewal requested by the plugin (${what})`)
}


process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('uncaughtException', error => log(`uncaught: ${error?.message}`))
// A keeper that dies any other way (SIGHUP on Windows console detach, an unhandled rejection
// taking the loop down) must still hand the lock back, or the next start would be refused by a
// pid that no longer exists.
process.on('exit', () => {
  if (keeperLockHolder(home) === process.pid) releaseKeeperLock(home)
})

// First pass shortly after start (the plugin spawns us exactly when a renewal is due), then
// settle into the twenty-minute rhythm.
tickTimer = setTimeout(loop, 1000)
// The handoff watcher keeps the twenty-minute rhythm and the「续期」button from being two
// different worlds. Refed on purpose: it is part of what keeps this process alive.
wakeTimer = setInterval(checkRequest, KEEPER_WAKE_MS)

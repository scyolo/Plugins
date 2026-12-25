// The credential keeper: a detached background process that keeps the OAuth refresh chain
// alive while DSH is closed.
//
// Why it exists: the upstream access credential lives two hours and cannot be extended, but the
// refresh chain lives about thirty days and rotates on every use. Refreshing only while DSH runs
// means a closed DSH for longer than the access window leaves a stale access token (the next
// request refreshes it — fine) or, after thirty idle days, a dead chain (re-login). Ticking every
// twenty minutes keeps the chain unbroken, so the practical lifetime approaches the rotating
// window instead of two hours.
//
// Three rules this module enforces:
//  1. **exactly one keeper at a time.** Refresh tokens are single-use, so two keepers running the
//     same pass do not "both renew" — one consumes the token and the other gets
//     `400 invalid refresh token: 'the refresh token has been used'`. The loser used to mark the
//     account as 需要重新登录, which is the real reason a healthy account died after half an hour.
//     A lock file (`KEEPER_LOCK_FILE`) now carries that ownership, and it is authoritative: the
//     heartbeat file is only evidence *about* the holder, never the right to start another one;
//  2. refresh tokens are single-use, so the keeper and the in-process adapter must never refresh
//     concurrently — while the keeper holds the lock and its heartbeat is fresh, it owns renewals
//     and the plugin only reads its results back from disk;
//  3. the keeper never deletes an account and never blanks its credentials. A rejection sets
//     `needsLoginAt`; a transient failure schedules a backoff retry. See `lib/renew.js`.
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dshHome, readJson, readTextQuiet, randomHex, sleep, writeJsonAtomic, writeTextAtomic } from './util.js'
import { CREDENTIAL_SKEW_MS, isExpired, loadAccounts, normalizeAccount } from './store.js'
import { adoptRotated } from './renew.js'

/** One renewal pass every 20 minutes. */
export const KEEPER_TICK_MS = 20 * 60 * 1000
/** Heartbeat written every 30 seconds. */
export const KEEPER_HEARTBEAT_MS = 30 * 1000
/** A heartbeat older than this means the keeper is gone. */
export const KEEPER_STALE_MS = 90 * 1000
/**
 * A lock holder whose heartbeat has been stale for this long is wedged, not busy: the hard
 * watchdog is what stops one stuck process from making "保活" permanently do nothing.
 */
export const KEEPER_WEDGED_MS = 10 * 60 * 1000
/** Renew anything whose access credential expires within this window (and anything already expired). */
export const KEEPER_REFRESH_SKEW_MS = CREDENTIAL_SKEW_MS

export const KEEPER_STATE_FILE = 'codearts-hub-keeper.json'
export const KEEPER_LOG_FILE = 'codearts-hub-keeper.log'
export const KEEPER_LOCK_FILE = 'codearts-hub-keeper.lock'
/**
 * The plugin's "renew this now" note to a running keeper.
 *
 * Refresh tokens are single-use, so a manual renewal must not race the keeper: the two writers
 * would spend the same token and one of them would report the account as dead. The keeper is the
 * single writer while it holds the lock, so a manual renewal is a *request* to it, not a second
 * renewal: the plugin drops this file, the keeper wakes immediately and runs a pass, and the
 * plugin adopts whatever rotation lands in the account store.
 */
export const KEEPER_REQUEST_FILE = 'codearts-hub-keeper-request.json'
/**
 * Handoff protocol version, written into the keeper's state file.
 *
 * A keeper started by an older build does not watch the request file at all — it would ignore a
 * request forever. Callers use {@link keeperSupportsRequests} to tell the two apart instead of
 * waiting out a timeout that can never succeed.
 */
export const KEEPER_PROTOCOL = 2
/** How often the keeper looks for a request while it waits out its twenty-minute tick. */
export const KEEPER_WAKE_MS = 1000

export function keeperStatePath(home = dshHome()) {
  return path.join(home, KEEPER_STATE_FILE)
}

export function keeperLogPath(home = dshHome()) {
  return path.join(home, KEEPER_LOG_FILE)
}

export function keeperLockPath(home = dshHome()) {
  return path.join(home, KEEPER_LOCK_FILE)
}

export function keeperRequestPath(home = dshHome()) {
  return path.join(home, KEEPER_REQUEST_FILE)
}

export function keeperScriptPath() {
  return fileURLToPath(new URL('./keeper-main.js', import.meta.url))
}

export function readKeeperState(home = dshHome()) {
  const raw = readJson(keeperStatePath(home), null)
  return raw && typeof raw === 'object' ? raw : undefined
}

export function writeKeeperState(state, home = dshHome()) {
  writeJsonAtomic(keeperStatePath(home), state)
}

export function clearKeeperState(home = dshHome()) {
  try { fs.rmSync(keeperStatePath(home), { force: true }) } catch { /* best effort */ }
}

/** Is that pid alive? EPERM means it exists but belongs to another user. */
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/** The pid recorded in the lock file, whoever it belongs to. */
function lockOwnerPid(home) {
  const pid = Number(readTextQuiet(keeperLockPath(home)).trim())
  return Number.isInteger(pid) && pid > 0 ? pid : 0
}

/**
 * The keeper that currently owns renewals, or null.
 *
 * This is the ownership question, so it is answered from the lock and nothing else: a lock held
 * by a live pid means that process is the keeper, even when the heartbeat file could not be
 * written (Windows rename contention used to hide a perfectly healthy keeper behind EPERM).
 */
export function keeperLockHolder(home = dshHome()) {
  const pid = lockOwnerPid(home)
  return pidAlive(pid) ? pid : null
}

/**
 * Become the one keeper for this home.
 *
 * `wx` is the whole mutual exclusion: only one process can create the file, so two plugins
 * racing to spawn a keeper still leave exactly one running. A lock left behind by a crashed
 * keeper is reclaimed by checking whether its pid still answers — and only then, because
 * deleting a live keeper's lock is how a second keeper is born.
 */
export function acquireKeeperLock(home = dshHome()) {
  const file = keeperLockPath(home)
  try { fs.mkdirSync(home, { recursive: true }) } catch { /* the write below reports it */ }
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const fd = fs.openSync(file, 'wx')
      try { fs.writeSync(fd, String(process.pid)) } finally { fs.closeSync(fd) }
      return { ok: true, pid: process.pid }
    } catch (error) {
      if (error?.code !== 'EEXIST') {
        return { ok: false, reason: `cannot create ${file}: ${String(error?.message ?? error)}` }
      }
      const holder = lockOwnerPid(home)
      if (holder === process.pid) return { ok: true, pid: process.pid, reentered: true }
      if (pidAlive(holder)) return { ok: false, holder, reason: `lock is held by pid ${holder}` }
      // Stale lock: the owner is gone. Take it over.
      try { fs.rmSync(file, { force: true }) } catch { /* another starter may have won */ }
    }
  }
  return { ok: false, reason: 'could not acquire the keeper lock' }
}

/** Drop the lock, but only if this process is the one that owns it. */
export function releaseKeeperLock(home = dshHome()) {
  if (lockOwnerPid(home) !== process.pid) return false
  try {
    fs.rmSync(keeperLockPath(home), { force: true })
    return true
  } catch {
    return false
  }
}

/** Overwrite the lock's content with this pid (used by the watchdog hand-off). */
export function forceKeeperLock(home = dshHome()) {
  try {
    writeTextAtomic(keeperLockPath(home), String(process.pid))
    return true
  } catch {
    return false
  }
}

/**
 * Everything the plugin needs to know about the keeper.
 *
 * `alive` answers "does a keeper own renewals right now". The lock decides that; the heartbeat
 * only tells us whether it is making progress, which is a different (and non-blocking) question.
 */
export function keeperStats(home = dshHome()) {
  const state = readKeeperState(home)
  const lockPid = keeperLockHolder(home)
  const heartbeatAt = Number(state?.heartbeatAt) || Number(state?.startedAt) || 0
  // `null` (no evidence) is not the same as "very old evidence": a keeper that has just taken the
  // lock has not written its first state file yet, and calling that wedged would let the watchdog
  // kill a process that is milliseconds old.
  const heartbeatAge = heartbeatAt > 0 ? Date.now() - heartbeatAt : null
  if (lockPid) {
    return {
      alive: true,
      state,
      pid: lockPid,
      heartbeatAt: heartbeatAt > 0 ? heartbeatAt : null,
      heartbeatAgeMs: heartbeatAge,
      stale: heartbeatAge !== null && heartbeatAge > KEEPER_STALE_MS,
      wedged: heartbeatAge !== null && heartbeatAge > KEEPER_WEDGED_MS,
      reason: 'lock held',
    }
  }
  if (!state) return { alive: false, state: undefined, pid: null, reason: 'not started' }
  const pid = Number(state.pid)
  if (heartbeatAge !== null && heartbeatAge > KEEPER_STALE_MS) {
    return {
      alive: false,
      state,
      pid: Number.isInteger(pid) ? pid : null,
      heartbeatAt: heartbeatAt > 0 ? heartbeatAt : null,
      heartbeatAgeMs: heartbeatAge,
      stale: true,
      wedged: heartbeatAge > KEEPER_WEDGED_MS,
      reason: `heartbeat is ${Math.round(heartbeatAge / 1000)}s old and no lock is held`,
    }
  }
  if (!pidAlive(pid)) {
    return {
      alive: false,
      state,
      pid: Number.isInteger(pid) ? pid : null,
      heartbeatAt,
      heartbeatAgeMs: heartbeatAge,
      stale: false,
      wedged: false,
      reason: 'pid is gone',
    }
  }
  // A keeper from before the lock existed: it is alive and working, so honour it.
  return {
    alive: true,
    state,
    pid,
    heartbeatAt,
    heartbeatAgeMs: heartbeatAge,
    stale: false,
    wedged: false,
    reason: 'running without a lock (legacy keeper)',
  }
}

function pathApi(platform) {
  return platform === 'win32' ? path.win32 : path.posix
}

function isStandaloneNodeBinary(filePath, platform) {
  if (!filePath || typeof filePath !== 'string') return false
  const base = pathApi(platform).basename(filePath).toLowerCase()
  return platform === 'win32' ? base === 'node.exe' : base === 'node'
}

function isInsideDirectory(candidate, directory, platform) {
  if (!candidate || !directory) return false
  const api = pathApi(platform)
  const normalizedCandidate = api.resolve(candidate)
  const normalizedDir = api.resolve(directory)
  const lhs = platform === 'win32' ? normalizedCandidate.toLowerCase() : normalizedCandidate
  const rhs = platform === 'win32' ? normalizedDir.toLowerCase() : normalizedDir
  const prefix = rhs.endsWith(api.sep) ? rhs : `${rhs}${api.sep}`
  return lhs === rhs || lhs.startsWith(prefix)
}

function stripElectronRunAsNode(env) {
  const cleanEnv = { ...env }
  delete cleanEnv.ELECTRON_RUN_AS_NODE
  return cleanEnv
}

function electronInstallDirs(execPath, desktopExecutable, platform) {
  const api = pathApi(platform)
  const dirs = []
  for (const binary of [execPath, desktopExecutable]) {
    if (binary && !isStandaloneNodeBinary(binary, platform)) {
      dirs.push(api.dirname(api.resolve(binary)))
    }
  }
  return dirs
}

function findExternalNodeExecutable({ home, env, execPath, platform, existsSync, avoidDirs }) {
  const api = pathApi(platform)
  const nodeName = platform === 'win32' ? 'node.exe' : 'node'
  const delimiter = platform === 'win32' ? ';' : ':'
  const seen = new Set()
  const candidates = []

  const addCandidate = (candidatePath) => {
    if (!candidatePath || typeof candidatePath !== 'string') return
    const trimmed = candidatePath.trim()
    if (!trimmed) return
    const key = platform === 'win32' ? trimmed.toLowerCase() : trimmed
    if (seen.has(key)) return
    seen.add(key)
    candidates.push(trimmed)
  }

  if (isStandaloneNodeBinary(execPath, platform)) {
    addCandidate(execPath)
  }

  const pathVar = env.PATH ?? env.Path ?? ''
  for (const dir of String(pathVar).split(delimiter)) {
    if (dir && dir.trim()) addCandidate(api.join(dir.trim(), nodeName))
  }

  if (platform === 'win32') {
    const programFiles = env.ProgramFiles ?? env.PROGRAMFILES
    const localAppData = env.LOCALAPPDATA ?? env.LocalAppData
    if (programFiles) addCandidate(api.join(programFiles, 'nodejs', nodeName))
    if (localAppData) addCandidate(api.join(localAppData, 'Programs', 'nodejs', nodeName))
    addCandidate(api.join('C:\\Program Files\\nodejs', nodeName))
    addCandidate(api.join('D:\\Program Files\\nodejs', nodeName))
  } else {
    addCandidate('/usr/local/bin/node')
    addCandidate('/opt/homebrew/bin/node')
    addCandidate('/usr/bin/node')
  }

  if (home) {
    addCandidate(api.join(home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'node', 'bin', nodeName))
    addCandidate(api.join(home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'node', nodeName))
  }

  const desktop = env.DSH_DESKTOP_NODE_EXECUTABLE
  if (desktop && isStandaloneNodeBinary(desktop, platform)) {
    addCandidate(desktop)
  }

  for (const candidate of candidates) {
    if (!isStandaloneNodeBinary(candidate, platform)) continue
    if (avoidDirs.some((dir) => isInsideDirectory(candidate, dir, platform))) continue
    if (existsSync(candidate)) return candidate
  }
  return null
}

/**
 * The executable to launch as Node.
 *
 * Prefers a standalone `node` binary outside the Electron install directory so a detached keeper
 * never locks `DeepSeek Harness.exe` (or its install folder) during Windows NSIS updates. Falls
 * back to Electron with `ELECTRON_RUN_AS_NODE=1` only when no standalone Node runtime is available.
 */
export function nodeLauncher({
  home = dshHome(),
  env = process.env,
  execPath = process.execPath,
  platform = process.platform,
  existsSync = fs.existsSync,
} = {}) {
  const override = typeof env.DSH_CODEARTS_HUB_NODE === 'string' ? env.DSH_CODEARTS_HUB_NODE.trim() : ''
  if (override && existsSync(override)) {
    if (isStandaloneNodeBinary(override, platform)) {
      return { command: override, env: stripElectronRunAsNode(env) }
    }
    return { command: override, env: { ...env, ELECTRON_RUN_AS_NODE: '1' } }
  }

  const desktop = typeof env.DSH_DESKTOP_NODE_EXECUTABLE === 'string' ? env.DSH_DESKTOP_NODE_EXECUTABLE.trim() : ''
  const avoidDirs = electronInstallDirs(execPath, desktop, platform)
  const externalNode = findExternalNodeExecutable({ home, env, execPath, platform, existsSync, avoidDirs })
  if (externalNode) {
    return { command: externalNode, env: stripElectronRunAsNode(env) }
  }

  if (desktop && existsSync(desktop)) {
    return { command: desktop, env: { ...env, ELECTRON_RUN_AS_NODE: '1' } }
  }
  return { command: execPath, env: { ...env, ELECTRON_RUN_AS_NODE: '1' } }
}

/**
 * Start the keeper, or report the one already running.
 * detached + unref + stdio:'ignore' are all required: without detached the child dies with
 * DSH on Windows, without unref it keeps the parent's event loop alive, and without an ignored
 * stdio the child gets EPIPE on its first write after the parent exits.
 *
 * `force` is the watchdog path: it is used only after `keeperStats()` reports a holder whose
 * heartbeat has been stale for KEEPER_WEDGED_MS, i.e. a keeper that took the lock and then
 * stopped making progress. The stale lock is cleared first, so the replacement can take it.
 */
export function spawnKeeper({ home = dshHome(), scriptPath = keeperScriptPath(), pluginVersion = '0.4.0', force = false } = {}) {
  if (!fs.existsSync(scriptPath)) return { ok: false, reason: `keeper script missing: ${scriptPath}` }
  const running = keeperStats(home)
  if (running.alive) {
    if (!force || !running.wedged) {
      return { ok: true, pid: running.pid ?? Number(running.state?.pid), adopted: true, reason: running.reason }
    }
    // Wedged holder: end it before its lock is replaced, so it cannot resume mid-pass later.
    if (pidAlive(Number(running.pid))) {
      try { process.kill(Number(running.pid)) } catch { /* already gone */ }
    }
    try { fs.rmSync(keeperLockPath(home), { force: true }) } catch { /* best effort */ }
    clearKeeperState(home)
  }

  const { command, env } = nodeLauncher({ home })
  let child
  try {
    child = spawn(command, [scriptPath, '--home', home], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...env, DSH_CODEARTS_HUB_VERSION: pluginVersion },
    })
  } catch (error) {
    return { ok: false, reason: String(error?.message ?? error) }
  }
  child.unref()
  if (child.pid === undefined) return { ok: false, reason: 'spawn produced no pid' }
  return { ok: true, pid: child.pid, force: force === true }
}

/** Stop the keeper and forget its state file. */
export function stopKeeper(home = dshHome()) {
  const state = readKeeperState(home)
  const lockPid = lockOwnerPid(home)
  const pid = lockPid > 0 ? lockPid : Number(state?.pid)
  let stopped = false
  if (pidAlive(pid)) {
    try {
      process.kill(pid)
      stopped = true
    } catch { /* it may have just exited */ }
  }
  try { fs.rmSync(keeperLockPath(home), { force: true }) } catch { /* best effort */ }
  clearKeeperState(home)
  return { stopped, pid: Number.isInteger(pid) && pid > 0 ? pid : undefined }
}

// ---------------------------------------------------------------------------
// Renewal handoff (plugin → keeper)
// ---------------------------------------------------------------------------
// "保活进程正在负责续期" used to be the end of the story: a manual renewal was refused outright
// while the keeper was alive, so the「续期」button answered with an error on every single click —
// and a chat request that needed a younger credential failed instead of waiting the second it
// takes the keeper to renew. Refusing was *safe* but useless. The fix keeps the safety (exactly
// one writer spends a single-use refresh token) and drops the uselessness: the plugin asks the
// keeper to renew, then adopts the rotation the keeper writes.

/**
 * Can this keeper be asked for an immediate pass, or is it an older build?
 *
 * @param state the keeper's state document (see readKeeperState).
 * @returns true when the running process understands the handoff request.
 */
export function keeperSupportsRequests(state) {
  return Number(state?.protocol) >= KEEPER_PROTOCOL
}

/** Drop the handoff note. Missing is fine: the keeper also clears it after handling it. */
export function clearKeeperRequest(home = dshHome()) {
  try { fs.rmSync(keeperRequestPath(home), { force: true }) } catch { /* best effort */ }
}

/** The pending handoff note, if any. */
export function readKeeperRequest(home = dshHome()) {
  const raw = readJson(keeperRequestPath(home), null)
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || raw.id === '') return undefined
  return {
    protocol: Number(raw.protocol) || 0,
    id: raw.id,
    at: Number(raw.at) || 0,
    keys: Array.isArray(raw.keys) ? raw.keys.map(String).filter(Boolean) : [],
  }
}

/**
 * Ask the keeper to run a renewal pass now.
 *
 * A fresh id every time is what makes two clicks two requests instead of one request the keeper
 * already handled. Only the account keys are named; the keeper still decides what is worth
 * renewing, because it owns the skew policy.
 */
export function writeKeeperRequest({ home = dshHome(), keys = [] } = {}) {
  const request = {
    protocol: KEEPER_PROTOCOL,
    id: randomHex(8),
    at: Date.now(),
    keys: (Array.isArray(keys) ? keys : []).map(String).filter(Boolean).slice(0, 50),
  }
  writeJsonAtomic(keeperRequestPath(home), request)
  return request
}

/**
 * Ask a live keeper to renew one account, then adopt the rotation it writes.
 *
 * Waits on the *store*, not on the keeper's own claim of success: the record on disk is the only
 * evidence that matters, and it is the same record the chat path will use.
 *
 * Three outcomes, and only two of them are errors:
 *  * { ok: true, account }    — the keeper rotated the chain and the new credential is usable;
 *  * { ok: false, settled }   — the keeper ran and recorded a verdict (auth rejection, backoff
 *                              plan): report that, not a timeout;
 *  * { ok: false, reason }    — nothing observable happened; the caller may renew in-process
 *                              (the race rules in renew.js make that safe) or explain the wait.
 *
 * @param account the record the caller holds, used as the "before" side of the comparison.
 * @returns the adopted record, the keeper's verdict, or a timeout.
 */
export async function requestKeeperRenewal(account, {
  home = dshHome(),
  timeoutMs = 20_000,
  pollMs = 350,
  wait = sleep,
  reload = loadAccounts,
} = {}) {
  if (!account?.key) return { ok: false, reason: 'no-account' }
  let request
  try {
    request = writeKeeperRequest({ home, keys: [account.key] })
  } catch (error) {
    return { ok: false, reason: 'request-write-failed', error: String(error?.message ?? error) }
  }
  const deadline = Date.now() + Math.max(1_000, timeoutMs)
  for (;;) {
    const adopted = adoptRotated(account, reload)
    if (adopted) return { ok: true, account: adopted, adopted: true, request }
    // A pass that decided *not* to rotate is a verdict, not silence: the account may have been
    // rejected (needsLoginAt) or put on a backoff plan. Returning the record lets the caller
    // show the real upstream reason instead of a twenty-second stare at a spinner.
    const settled = settledVerdict(account, reload)
    if (settled) return { ok: false, settled, reason: 'verdict', request }
    if (Date.now() >= deadline) return { ok: false, reason: 'timeout', request }
    await wait(pollMs)
  }
}

/**
 * Did another writer leave a *decision* about this account since we asked?
 *
 * Only values a renewal pass sets count (the retry plan, the sign-in flag, the recorded error),
 * never the operator metadata the user may be editing in the same second.
 */
function settledVerdict(account, reload) {
  let state
  try {
    state = reload?.()
  } catch {
    return null
  }
  const current = state?.accounts?.[account.key]
  if (!current) return null
  const changed = String(current.lastRenewError ?? '') !== String(account.lastRenewError ?? '')
    || String(current.needsLoginAt ?? '') !== String(account.needsLoginAt ?? '')
    || String(current.nextRenewAt ?? '') !== String(account.nextRenewAt ?? '')
  if (!changed) return null
  const normalized = normalizeAccount(current)
  // A usable record is a rotation, which adoptRotated already returned above.
  if (!normalized.needsLoginAt && !normalized.nextRenewAt && !isExpired(normalized)) return null
  return normalized
}


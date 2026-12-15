// One keeper, and only one — the invariant that stops a healthy account from dying.
//
// Background: CodeArts rotates the OAuth refresh token on every use, so the value is single-use.
// Two keepers running the same pass therefore do not "both renew": the winner rotates the chain
// and the loser presents the consumed token, gets `400 … has been used`, and used to mark the
// account 需要重新登录. The user saw exactly that about half an hour after a successful sign-in.
//
// These tests pin the ownership rules that make a second keeper impossible:
//   * the lock file, not the heartbeat, decides who owns renewals;
//   * a live lock holder is honoured even when its heartbeat file is missing or unreadable (the
//     Windows EPERM case), because "cannot write a heartbeat" used to mean "start another keeper";
//   * a lock left by a dead process is reclaimed, so a crash cannot disable 保活 forever;
//   * only the owner may release the lock or erase the shared state.
//
// Every case runs against a throwaway HOME passed explicitly, so the real profile is never read,
// and the "foreign live pid" is a real child process, not a simulated one.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import {
  KEEPER_LOCK_FILE,
  KEEPER_STALE_MS,
  KEEPER_STATE_FILE,
  KEEPER_WEDGED_MS,
  acquireKeeperLock,
  keeperLockHolder,
  keeperLockPath,
  keeperStatePath,
  keeperStats,
  nodeLauncher,
  pidAlive,
  releaseKeeperLock,
  spawnKeeper,
  stopKeeper,
  writeKeeperState,
} from '../lib/keeper.js'

let passed = 0
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}`)
    throw error
  }
}

const children = []
/** A real, live, unrelated process: exactly what a second keeper would look like. */
function liveForeignPid() {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore',
    windowsHide: true,
  })
  children.push(child)
  return child.pid
}

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-codearts-keeper-'))
}

function plantLock(home, pid) {
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(keeperLockPath(home), String(pid), { mode: 0o600 })
}

function plantState(home, state) {
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(keeperStatePath(home), JSON.stringify(state, null, 2), { mode: 0o600 })
}

const homes = []
function home() {
  const dir = tempHome()
  homes.push(dir)
  return dir
}

// ---------------------------------------------------------------------------
// acquiring
// ---------------------------------------------------------------------------
await test('the lock file name sits beside the state file it guards', () => {
  assert.equal(KEEPER_LOCK_FILE, 'codearts-hub-keeper.lock')
  assert.equal(KEEPER_STATE_FILE, 'codearts-hub-keeper.json')
  const dir = home()
  assert.equal(keeperLockPath(dir), path.join(dir, KEEPER_LOCK_FILE))
  assert.equal(keeperStatePath(dir), path.join(dir, KEEPER_STATE_FILE))
})

await test('a clean home yields the lock, recorded as this pid', () => {
  const dir = home()
  const first = acquireKeeperLock(dir)
  assert.equal(first.ok, true)
  assert.equal(first.pid, process.pid)
  assert.equal(fs.readFileSync(keeperLockPath(dir), 'utf8'), String(process.pid))
  assert.equal(keeperLockHolder(dir), process.pid)
})

await test('re-acquiring our own lock is re-entrant, not a self-deadlock', () => {
  const dir = home()
  assert.equal(acquireKeeperLock(dir).ok, true)
  const again = acquireKeeperLock(dir)
  assert.equal(again.ok, true)
  assert.equal(again.reentered, true)
})

await test('a live foreign holder blocks acquisition', () => {
  const dir = home()
  const pid = liveForeignPid()
  plantLock(dir, pid)
  const attempt = acquireKeeperLock(dir)
  assert.equal(attempt.ok, false)
  assert.equal(attempt.holder, pid)
  assert.match(attempt.reason, new RegExp(`pid ${pid}`))
  // The refusal must not have damaged the holder's lock.
  assert.equal(fs.readFileSync(keeperLockPath(dir), 'utf8'), String(pid))
})

await test('a lock whose owner is gone is reclaimed instead of blocking forever', () => {
  const dir = home()
  // A pid that is certainly not running: this process's own pid plus an offset is not enough,
  // so use a pid the OS rejects as non-existent by construction.
  const deadPid = 0x7ffffffe
  assert.equal(pidAlive(deadPid), false)
  plantLock(dir, deadPid)
  const attempt = acquireKeeperLock(dir)
  assert.equal(attempt.ok, true)
  assert.equal(keeperLockHolder(dir), process.pid)
})

// ---------------------------------------------------------------------------
// who owns renewals
// ---------------------------------------------------------------------------
await test('a live lock holder counts as alive even with NO heartbeat file (the EPERM case)', () => {
  // This is the exact failure the log showed: `heartbeat write failed: EPERM … rename`. The old
  // `keeperStats()` read that missing heartbeat as "keeper is gone", the plugin spawned another
  // one, and the two consumed each other's refresh tokens.
  const dir = home()
  const pid = liveForeignPid()
  plantLock(dir, pid)
  const stats = keeperStats(dir)
  assert.equal(stats.alive, true)
  assert.equal(stats.pid, pid)
  assert.equal(stats.reason, 'lock held')
  // No heartbeat is *no evidence*, not proof of a wedge: the watchdog must not kill a keeper that
  // has just started and has not written its first state file yet.
  assert.equal(stats.stale, false)
  assert.equal(stats.wedged, false)
  assert.equal(stats.heartbeatAgeMs, null)
})

await test('a live lock holder with a stale heartbeat stays alive but is reported as wedged', () => {
  const dir = home()
  const pid = liveForeignPid()
  plantLock(dir, pid)
  plantState(dir, { pid, startedAt: Date.now() - KEEPER_WEDGED_MS - 60_000, heartbeatAt: Date.now() - KEEPER_WEDGED_MS - 60_000 })
  const stats = keeperStats(dir)
  assert.equal(stats.alive, true, 'the lock still owns renewals')
  assert.equal(stats.stale, true)
  assert.equal(stats.wedged, true, 'this is what lets the watchdog replace it')
})

await test('a heartbeat just inside the window is stale but not wedged', () => {
  const dir = home()
  const pid = liveForeignPid()
  plantLock(dir, pid)
  plantState(dir, { pid, heartbeatAt: Date.now() - KEEPER_STALE_MS - 1_000 })
  const stats = keeperStats(dir)
  assert.equal(stats.alive, true)
  assert.equal(stats.stale, true)
  assert.equal(stats.wedged, false)
})

await test('with no lock and no state file nothing is alive', () => {
  const dir = home()
  const stats = keeperStats(dir)
  assert.equal(stats.alive, false)
  assert.equal(stats.pid, null)
  assert.equal(stats.reason, 'not started')
})

await test('a lock owned by a dead pid does not make the keeper alive', () => {
  const dir = home()
  plantLock(dir, 0x7ffffffe)
  const stats = keeperStats(dir)
  assert.equal(stats.alive, false)
})

await test('a legacy keeper (fresh heartbeat, live pid, no lock) is still honoured', () => {
  // Upgrading the plugin must not spawn a duplicate alongside the keeper already running.
  const dir = home()
  const pid = liveForeignPid()
  plantState(dir, { pid, heartbeatAt: Date.now() - 1_000 })
  const stats = keeperStats(dir)
  assert.equal(stats.alive, true)
  assert.equal(stats.reason, 'running without a lock (legacy keeper)')
})

await test('a state file with a dead pid and an old heartbeat is not alive', () => {
  const dir = home()
  plantState(dir, { pid: 0x7ffffffe, heartbeatAt: Date.now() - KEEPER_STALE_MS - 60_000 })
  const stats = keeperStats(dir)
  assert.equal(stats.alive, false)
  assert.equal(stats.stale, true)
})

// ---------------------------------------------------------------------------
// releasing
// ---------------------------------------------------------------------------
await test('releasing someone else\'s lock is refused', () => {
  const dir = home()
  const pid = liveForeignPid()
  plantLock(dir, pid)
  assert.equal(releaseKeeperLock(dir), false)
  assert.equal(fs.readFileSync(keeperLockPath(dir), 'utf8'), String(pid), 'a foreign lock must survive')
})

await test('releasing our own lock removes it', () => {
  const dir = home()
  assert.equal(acquireKeeperLock(dir).ok, true)
  assert.equal(releaseKeeperLock(dir), true)
  assert.equal(fs.existsSync(keeperLockPath(dir)), false)
})

await test('releasing a lock that is already gone is a no-op', () => {
  const dir = home()
  assert.equal(releaseKeeperLock(dir), false)
})

// ---------------------------------------------------------------------------
// spawning
// ---------------------------------------------------------------------------
await test('spawnKeeper adopts a live lock holder instead of starting a second keeper', () => {
  const dir = home()
  const pid = liveForeignPid()
  plantLock(dir, pid)
  const outcome = spawnKeeper({ home: dir })
  assert.equal(outcome.ok, true)
  assert.equal(outcome.adopted, true)
  assert.equal(outcome.pid, pid)
  // Nothing was launched: the lock is untouched and still names the original holder.
  assert.equal(fs.readFileSync(keeperLockPath(dir), 'utf8'), String(pid))
})

await test('stopKeeper clears both the lock and the state file', () => {
  const dir = home()
  const pid = liveForeignPid()
  plantLock(dir, pid)
  plantState(dir, { pid, heartbeatAt: Date.now() })
  const outcome = stopKeeper(dir)
  assert.equal(outcome.pid, pid)
  assert.equal(fs.existsSync(keeperLockPath(dir)), false)
  assert.equal(fs.existsSync(keeperStatePath(dir)), false)
})

await test('the keeper state writer leaves a readable document', () => {
  const dir = home()
  writeKeeperState({ pid: process.pid, heartbeatAt: Date.now(), lastPass: { checked: 3 } }, dir)
  const raw = JSON.parse(fs.readFileSync(keeperStatePath(dir), 'utf8'))
  assert.equal(raw.pid, process.pid)
  assert.equal(raw.lastPass.checked, 3)
})

// ---------------------------------------------------------------------------
// launcher selection (avoid locking the Electron install directory on Windows)
// ---------------------------------------------------------------------------
await test('nodeLauncher prefers external system node over Electron host binary', () => {
  const existing = new Set([
    'D:\\Develop\\DeepSeek\\DeepSeek Harness.exe',
    'D:\\Develop\\DeepSeek\\resources\\runtime\\node.exe',
    'D:\\Program Files\\nodejs\\node.exe',
  ])
  const launched = nodeLauncher({
    home: 'C:\\Users\\L\\.dsh',
    platform: 'win32',
    execPath: 'D:\\Develop\\DeepSeek\\DeepSeek Harness.exe',
    env: {
      PATH: 'D:\\Develop\\DeepSeek\\resources\\runtime;D:\\Program Files\\nodejs',
      ELECTRON_RUN_AS_NODE: '1',
    },
    existsSync: (candidate) => existing.has(candidate),
  })
  assert.equal(launched.command, 'D:\\Program Files\\nodejs\\node.exe')
  assert.equal(launched.env.ELECTRON_RUN_AS_NODE, undefined)
})

await test('nodeLauncher falls back to user-home dsh-runtimes node when system node is absent', () => {
  const runtimeNode = 'C:\\Users\\L\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\node\\bin\\node.exe'
  const existing = new Set([
    'D:\\Develop\\DeepSeek\\DeepSeek Harness.exe',
    runtimeNode,
  ])
  const launched = nodeLauncher({
    home: 'C:\\Users\\L\\.dsh',
    platform: 'win32',
    execPath: 'D:\\Develop\\DeepSeek\\DeepSeek Harness.exe',
    env: { PATH: 'C:\\Windows\\System32' },
    existsSync: (candidate) => existing.has(candidate),
  })
  assert.equal(launched.command, runtimeNode)
  assert.equal(launched.env.ELECTRON_RUN_AS_NODE, undefined)
})

await test('nodeLauncher falls back to Electron with ELECTRON_RUN_AS_NODE only when no standalone node exists', () => {
  const launched = nodeLauncher({
    home: 'C:\\Users\\L\\.dsh',
    platform: 'win32',
    execPath: 'D:\\Develop\\DeepSeek\\DeepSeek Harness.exe',
    env: { PATH: 'C:\\Windows\\System32' },
    existsSync: (candidate) => candidate === 'D:\\Develop\\DeepSeek\\DeepSeek Harness.exe',
  })
  assert.equal(launched.command, 'D:\\Develop\\DeepSeek\\DeepSeek Harness.exe')
  assert.equal(launched.env.ELECTRON_RUN_AS_NODE, '1')
})

// ---------------------------------------------------------------------------
// cleanup
// ---------------------------------------------------------------------------
for (const child of children) {
  try { child.kill() } catch { /* already gone */ }
}
for (const dir of homes) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* best effort */ }
}

console.log(`\nALL PASS (${passed})`)

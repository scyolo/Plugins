// Small shared helpers for dsh-codearts-hub: paths, JSON files, redaction, time buckets.
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'

/** DSH_HOME resolution: env first (the host may not export it), then ~/.dsh. */
export function dshHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return path.resolve(fromEnv.trim())
  return path.join(os.homedir(), '.dsh')
}

export function homeFile(name) {
  return path.join(dshHome(), name)
}

/**
 * Windows rename contention.
 *
 * `rename` onto an existing path is not atomic-with-retry on Windows: a reader that merely has the
 * target open (Defender, the search indexer, a sibling plugin polling the same file) makes it fail
 * with EPERM/EACCES/EBUSY for a few milliseconds. That failure is transient and the correct answer
 * is to try again, not to lose the write. This matters more than it looks: the keeper's heartbeat
 * uses this function, and a heartbeat that cannot be written makes a *live* keeper look dead —
 * which is exactly how a second keeper gets spawned and how a single-use refresh token starts
 * being consumed twice.
 */
const RENAME_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'EEXIST'])
/** Same retry budget as a typical lock: ~1 s total, which outlives any scanner's open handle. */
const RENAME_RETRY_DELAYS_MS = [5, 15, 35, 75, 150, 300, 420]

/** Synchronous sleep, for the sync file helpers. Atomics.wait never busy-spins. */
const SLEEP_SLOT = typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null
function sleepSync(ms) {
  if (!SLEEP_SLOT) return
  try { Atomics.wait(SLEEP_SLOT, 0, 0, ms) } catch { /* not available: skip the pause */ }
}

/** Atomic JSON write: temp file in the same directory, then rename, retrying transient locks. */
export function writeJsonAtomic(file, value) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(tmp, file)
      return
    } catch (error) {
      const retryable = RENAME_RETRY_CODES.has(error?.code) && attempt < RENAME_RETRY_DELAYS_MS.length
      if (!retryable) {
        try { fs.unlinkSync(tmp) } catch { /* best effort */ }
        throw error
      }
      sleepSync(RENAME_RETRY_DELAYS_MS[attempt])
    }
  }
}

/** Read a small text file, or '' when it is missing or unreadable. */
export function readTextQuiet(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** Write a small text file atomically, with the same Windows retry budget as the JSON writer. */
export function writeTextAtomic(file, text, { mode = 0o600 } = {}) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
  fs.writeFileSync(tmp, String(text), { mode })
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(tmp, file)
      return
    } catch (error) {
      const retryable = RENAME_RETRY_CODES.has(error?.code) && attempt < RENAME_RETRY_DELAYS_MS.length
      if (!retryable) {
        try { fs.unlinkSync(tmp) } catch { /* best effort */ }
        throw error
      }
      sleepSync(RENAME_RETRY_DELAYS_MS[attempt])
    }
  }
}

export function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8')
    if (!raw.trim()) return fallback
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

/** True when the process can create or replace the file. */
export function isWritable(file) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.accessSync(path.dirname(file), fs.constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** Local calendar day (Asia/Shanghai falls out of the host clock). */
export function localDay(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function localHour(date = new Date()) {
  return String(date.getHours()).padStart(2, '0')
}

/** Last `count` local day keys, oldest first. */
export function recentDays(count, from = new Date()) {
  const out = []
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(from.getTime())
    d.setDate(d.getDate() - i)
    out.push(localDay(d))
  }
  return out
}

export function shorten(value, max = 160) {
  const text = String(value ?? '')
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** Never let a token reach a log line or an HTTP payload. */
export function redact(value) {
  if (value == null) return value
  const text = String(value)
  if (text.length <= 8) return '***'
  return `${text.slice(0, 4)}…${text.slice(-4)}`
}

export function nowMs() {
  return Date.now()
}

export function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex')
}

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export { crypto }
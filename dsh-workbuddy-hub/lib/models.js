// ---------------------------------------------------------------------------
// Model multiplier snapshots (both exits)
//
// The upstream changes model multipliers whenever it likes, and the same model id
// can carry a different multiplier on the 国内版 and 国际版 exits. The panel's job is
// the *last known* truth: what each exit charges right now, what changed since the
// last look, and when it was last read.
//
// Why this lives in the Host rather than the browser:
//   * the reading has to survive a page reload (a refresh that only exists in one
//     browser tab would forget what it was comparing against);
//   * the upstream occasionally answers with a wordy value (`x1.33 credits`) and
//     the comparison needs one parser, not one per render;
//   * the gateway rate-limits /catalog/refresh (30s per realm), so "who saw what
//     when" belongs next to the process that does the fetching.
//
// Nothing here changes a model or a price. It reads `/v1/models` (a panel route)
// and keeps a bounded snapshot per realm in `<$DSH_HOME>/workbuddy-hub/models.json`.
// ---------------------------------------------------------------------------
import fs from 'node:fs'
import path from 'node:path'

export const MODEL_STATE_FILE = 'models.json'
/** Keep this many models per realm; the upstream ships ~30, 400 is a runaway cap. */
const MAX_MODELS = 400
/** Do not rewrite the state file for an unchanged reading. */
const MAX_CHANGES_KEPT = 60

export function modelStatePath(dir) {
  return path.join(dir, MODEL_STATE_FILE)
}

/**
 * Parse a catalogue `credits` string into a number, or null.
 *
 * Mirrors the client-side parser on purpose: the Host compares values to decide
 * whether to record a change, and if the two disagreed a refresh would report a
 * diff the page then could not display (or vice versa).
 */
export function parseCredits(value) {
  const raw = typeof value === 'string' ? value.trim() : String(value ?? '').trim()
  if (!raw) return null
  const match = raw.match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const parsed = Number(match[0])
  return Number.isFinite(parsed) ? parsed : null
}

/** A stable, display-ready row from one `/v1/models` entry. */
export function normalizeModel(entry) {
  if (!entry || typeof entry !== 'object') return null
  const id = String(entry.id ?? '').trim()
  if (!id || id.length > 160) return null
  const credits = String(entry.credits ?? '').trim()
  return {
    id,
    name: String(entry.name ?? '').trim().slice(0, 120),
    description: String(entry.descriptionZh ?? entry.descriptionEn ?? '').trim().slice(0, 1000),
    maxOutputTokens: Number(entry.max_output_tokens ?? 0) || 0,
    credits,
    multiplier: parseCredits(credits),
    context: Number(entry.context_length ?? 0) || 0,
  }
}

/** Every model in a `/v1/models` payload, deduped by id, bounded. */
export function modelsFromPayload(payload) {
  const data = Array.isArray(payload?.data) ? payload.data : []
  const out = []
  const seen = new Set()
  for (const entry of data) {
    const model = normalizeModel(entry)
    if (!model || seen.has(model.id)) continue
    seen.add(model.id)
    out.push(model)
    if (out.length >= MAX_MODELS) break
  }
  return out
}

/**
 * Compare two readings of one realm.
 *
 * `added`    — the model now exists and did not before
 * `removed`  — it existed and is gone
 * `changed`  — same id, a different multiplier (the number the user cares about)
 *
 * A model whose credits string became unparsable counts as `changed` with
 * `to: null`, not as "no change": the multiplier did change, the new one just
 * cannot be trusted, and hiding that would be worse than showing it.
 */
export function diffModels(before, after) {
  const previous = new Map()
  for (const model of Array.isArray(before) ? before : []) previous.set(model.id, model)
  const current = new Map()
  for (const model of Array.isArray(after) ? after : []) current.set(model.id, model)

  const added = []
  const removed = []
  const changed = []
  for (const [id, model] of current) {
    const old = previous.get(id)
    if (!old) {
      added.push({ id, to: model.multiplier, credits: model.credits })
      continue
    }
    if (old.multiplier !== model.multiplier) {
      changed.push({ id, from: old.multiplier, to: model.multiplier, credits: model.credits })
    }
  }
  for (const id of previous.keys()) {
    if (!current.has(id)) removed.push({ id })
  }
  return { added, removed, changed }
}

function emptyState() {
  return { version: 1, realms: {}, changes: [] }
}

export function loadModelState(statePath) {
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'))
    if (!raw || typeof raw !== 'object') return emptyState()
    return {
      version: 1,
      realms: raw.realms && typeof raw.realms === 'object' ? raw.realms : {},
      changes: Array.isArray(raw.changes) ? raw.changes.slice(-MAX_CHANGES_KEPT) : [],
    }
  } catch {
    return emptyState()
  }
}

export function saveModelState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true })
  const trimmed = {
    version: 1,
    realms: state.realms,
    changes: state.changes.slice(-MAX_CHANGES_KEPT),
  }
  const temp = `${statePath}.tmp`
  fs.writeFileSync(temp, JSON.stringify(trimmed, null, 2), 'utf8')
  fs.renameSync(temp, statePath)
}

/** One realm's snapshot, or a stable empty shape. */
export function realmSnapshot(state, realm) {
  const entry = state?.realms?.[realm]
  if (!entry || typeof entry !== 'object') {
    return { realm, fetchedAt: '', models: [], counts: {}, detail: [] }
  }
  return {
    realm,
    fetchedAt: String(entry.fetchedAt ?? ''),
    models: Array.isArray(entry.models) ? entry.models : [],
    counts: entry.counts && typeof entry.counts === 'object' ? entry.counts : {},
    detail: Array.isArray(entry.detail) ? entry.detail : [],
  }
}

/**
 * Record a fresh reading for one realm and return what moved.
 *
 * The first reading for a realm is not a "change" — there is nothing to compare
 * against, and reporting 30 additions would be noise on a fresh install.
 */
export function recordReading(state, realm, models, now = new Date()) {
  const before = realmSnapshot(state, realm)
  const stamp = now.toISOString()
  const isFirst = !before.fetchedAt
  const diff = diffModels(before.models, models)
  const changes = isFirst ? { added: [], removed: [], changed: [] } : diff
  const counts = {
    added: changes.added.length,
    removed: changes.removed.length,
    changed: changes.changed.length,
  }
  const entry = {
    fetchedAt: stamp,
    models,
    counts,
    detail: changes.changed.slice(0, 20),
  }
  const next = {
    version: 1,
    realms: { ...state.realms, [realm]: entry },
    changes: state.changes.slice(),
  }
  if (!isFirst && (counts.added || counts.removed || counts.changed)) {
    next.changes = [...state.changes, { at: stamp, realm, ...counts, detail: changes.changed.slice(0, 20) }].slice(-MAX_CHANGES_KEPT)
  }
  return { state: next, diff: changes, first: isFirst, fetchedAt: stamp }
}

/**
 * How often the Host may re-read the catalogues on its own, in milliseconds.
 *
 * The gateway itself caches its catalogue for 300s and rate-limits a manual pull
 * to once per 30s per exit; polling faster than the cache would only burn our own
 * process time. 15 minutes is a deliberate compromise: fast enough that a price
 * change surfaces while the user is still working, slow enough that the panel is
 * not a meaningful share of the gateway's upstream traffic. `0` disables it.
 */
export const DEFAULT_WATCH_MS = 15 * 60 * 1000

/** Never let a failing watcher spin: back off after an error. */
const WATCH_ERROR_BACKOFF_MS = 5 * 60 * 1000

/**
 * A small background watcher that keeps the two snapshots warm.
 *
 * It calls `readRealm(realm)` (the Host's own catalogue read) and records the
 * result through `recordReading`. Failures are logged once and retried on the next
 * tick — a watcher must never turn a transient upstream error into a busy loop.
 */
export class ModelWatcher {
  constructor({ readRealm, statePath, getState, setState, log, intervalMs = DEFAULT_WATCH_MS, now = () => new Date() }) {
    this.readRealm = readRealm
    this.statePath = statePath
    this.getState = getState
    this.setState = setState
    this.log = log || (() => {})
    this.intervalMs = intervalMs
    this.now = now
    this.timer = null
    this.running = false
    this.lastError = ''
    this.lastRunAt = ''
    this.nextRunAt = ''
  }

  /** One pass over both exits; returns what it observed (or an error string). */
  async tick() {
    if (this.running) return { skipped: 'already running' }
    if (!(this.intervalMs > 0)) return { skipped: 'disabled' }
    this.running = true
    const results = []
    try {
      let state = this.getState()
      for (const realm of ['cn', 'intl']) {
        const read = await this.readRealm(realm)
        if (!read.ok) {
          results.push({ realm, ok: false, error: read.error })
          continue
        }
        const recorded = recordReading(state, realm, read.models, this.now())
        state = recorded.state
        results.push({
          realm,
          ok: true,
          count: read.models.length,
          changed: recorded.diff.changed.length,
          added: recorded.diff.added.length,
          removed: recorded.diff.removed.length,
        })
      }
      this.setState(state)
      try {
        saveModelState(this.statePath, state)
      } catch (error) {
        this.log(`models watcher: could not save snapshot (${error.message})`)
      }
      this.lastError = ''
      this.lastRunAt = this.now().toISOString()
      return { results }
    } catch (error) {
      // The whole pass failed (gateway gone, file locked). Keep the old snapshot and
      // report it once; the caller's timer will try again after the backoff.
      this.lastError = String(error?.message || error).slice(0, 160)
      this.log(`models watcher: ${this.lastError}`)
      return { error: this.lastError }
    } finally {
      this.running = false
    }
  }

  /** Schedule the next tick; a no-op when disabled. */
  schedule(delay = this.intervalMs) {
    if (!(this.intervalMs > 0)) return
    if (this.timer) clearTimeout(this.timer)
    this.nextRunAt = new Date(this.now().getTime() + delay).toISOString()
    this.timer = setTimeout(async () => {
      const outcome = await this.tick()
      if (outcome && outcome.error) this.schedule(Math.max(this.intervalMs, WATCH_ERROR_BACKOFF_MS))
      else this.schedule()
    }, delay)
    // Do not hold the process open just to watch prices.
    if (typeof this.timer.unref === 'function') this.timer.unref()
  }

  start() {
    if (!(this.intervalMs > 0)) return
    // First pass soon after activation, not immediately: DSH may be starting while
    // the gateway is still coming up.
    this.schedule(Math.min(60_000, this.intervalMs))
    return () => this.stop()
  }

  stop() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.nextRunAt = ''
  }

  status() {
    return {
      enabled: this.intervalMs > 0,
      intervalMinutes: Math.round(this.intervalMs / 60000),
      running: this.running,
      lastRunAt: this.lastRunAt,
      nextRunAt: this.nextRunAt,
      lastError: this.lastError,
    }
  }
}
/**
 * A compact "what differs between the two exits" view.
 *
 * The user's question is usually not "what is the multiplier" but "why is this
 * model cheaper on the other exit" — so this pairs the two readings by id and
 * highlights the gap. A model present on only one exit is marked `only`.
 */
export function compareRealms(cnModels, intlModels) {
  const cn = new Map()
  for (const model of Array.isArray(cnModels) ? cnModels : []) cn.set(model.id, model)
  const intl = new Map()
  for (const model of Array.isArray(intlModels) ? intlModels : []) intl.set(model.id, model)
  const ids = Array.from(new Set([...cn.keys(), ...intl.keys()])).sort()
  const rows = []
  for (const id of ids) {
    const left = cn.get(id)
    const right = intl.get(id)
    const cnValue = left ? left.multiplier : null
    const intlValue = right ? right.multiplier : null
    let verdict = 'same'
    if (!left) verdict = 'intl-only'
    else if (!right) verdict = 'cn-only'
    else if (cnValue === null || intlValue === null) verdict = 'unknown'
    else if (cnValue !== intlValue) verdict = 'differs'
    rows.push({
      id,
      name: (left?.name || right?.name || ''),
      descriptions: {
        cn: left?.description || '',
        intl: right?.description || '',
      },
      maxOutputTokens: {
        cn: left?.maxOutputTokens || 0,
        intl: right?.maxOutputTokens || 0,
      },
      cn: cnValue,
      intl: intlValue,
      cnCredits: left?.credits ?? '',
      intlCredits: right?.credits ?? '',
      verdict,
    })
  }
  // Differences first: that is the reason to open this view at all.
  const rank = { differs: 0, unknown: 1, 'cn-only': 2, 'intl-only': 3, same: 4 }
  rows.sort((a, b) => (rank[a.verdict] - rank[b.verdict]) || a.id.localeCompare(b.id))
  return {
    rows,
    totals: {
      cn: cn.size,
      intl: intl.size,
      differs: rows.filter(row => row.verdict === 'differs').length,
      only: rows.filter(row => row.verdict === 'cn-only' || row.verdict === 'intl-only').length,
      unknown: rows.filter(row => row.verdict === 'unknown').length,
    },
  }
}

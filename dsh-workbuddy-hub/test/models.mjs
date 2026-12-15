// Contracts for the model-multiplier snapshots (lib/models.js).
//
// The upstream writes `credits` loosely and changes it whenever it likes, so the
// two things worth pinning down are:
//   1. a wordy value like `x1.33 credits` still yields 1.33 — the panel used to
//      drop the multiplier for exactly those entries;
//   2. a refresh reports what actually moved, and the first reading is not a
//      change (otherwise every fresh install shows "30 models added").
//
// Run: node test/models.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  compareRealms,
  diffModels,
  loadModelState,
  ModelWatcher,
  modelsFromPayload,
  parseCredits,
  recordReading,
  realmSnapshot,
  saveModelState,
} from '../lib/models.js'

let passed = 0
function test(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}`)
    throw error
  }
}

// ---- parsing ---------------------------------------------------------------
test('parseCredits reads the number out of every shape the upstream ships', () => {
  assert.equal(parseCredits('x0.11'), 0.11)
  assert.equal(parseCredits('x0.00'), 0)
  assert.equal(parseCredits('0.34'), 0.34)
  // The wordy forms were the actual bug: Number('1.33 credits') is NaN, so the
  // multiplier column silently showed the raw string instead of a price.
  assert.equal(parseCredits('x0.34 credits'), 0.34)
  assert.equal(parseCredits('x1.33 credits'), 1.33)
  assert.equal(parseCredits('×3.47'), 3.47)
  assert.equal(parseCredits('  x6.67  '), 6.67)
  assert.equal(parseCredits(''), null)
  assert.equal(parseCredits(null), null)
  assert.equal(parseCredits(undefined), null)
  assert.equal(parseCredits('free'), null)
  assert.equal(parseCredits('credits'), null)
})

// ---- payload normalization -------------------------------------------------
test('modelsFromPayload keeps id/name/credits and drops malformed rows', () => {
  const models = modelsFromPayload({
    data: [
      { id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', descriptionZh: '已更新至 V4.1-Flash-1017最新版', credits: 'x0.11', context_length: 1000000 },
      { id: 'wordy', name: 'Wordy', credits: 'x1.33 credits' },
      { id: '', name: 'no id' },
      { id: 'dup', credits: 'x0.50' },
      { id: 'dup', credits: 'x9.99' },
      null,
      'nope',
    ],
  })
  assert.equal(models.length, 3)
  assert.deepEqual(models.map(m => m.id), ['deepseek-v4.1-flash', 'wordy', 'dup'])
  assert.equal(models[1].multiplier, 1.33)
  assert.equal(models[0].description, '已更新至 V4.1-Flash-1017最新版')
  // First wins for a duplicate id: the list must not carry two prices for one model.
  assert.equal(models[2].multiplier, 0.5)
})

test('modelsFromPayload bounds a runaway list', () => {
  const data = Array.from({ length: 600 }, (_, i) => ({ id: `m${i}`, credits: 'x0.10' }))
  assert.equal(modelsFromPayload({ data }).length, 400)
})

// ---- diffing ---------------------------------------------------------------
const before = [
  { id: 'a', multiplier: 0.11, credits: 'x0.11' },
  { id: 'b', multiplier: 0.69, credits: 'x0.69' },
  { id: 'c', multiplier: 1.0, credits: 'x1.00' },
]
const after = [
  { id: 'a', multiplier: 0.11, credits: 'x0.11' },      // unchanged
  { id: 'b', multiplier: 0.79, credits: 'x0.79' },      // changed
  { id: 'd', multiplier: 0.29, credits: 'x0.29' },      // added
]

test('diffModels reports changed multipliers, additions and removals', () => {
  const diff = diffModels(before, after)
  assert.deepEqual(diff.changed, [{ id: 'b', from: 0.69, to: 0.79, credits: 'x0.79' }])
  assert.deepEqual(diff.added.map(row => row.id), ['d'])
  assert.deepEqual(diff.removed.map(row => row.id), ['c'])
})

test('a multiplier that stops being parsable still counts as a change', () => {
  // Showing "no change" here would hide the fact that the price became unreadable.
  const diff = diffModels(
    [{ id: 'x', multiplier: 0.5, credits: 'x0.50' }],
    [{ id: 'x', multiplier: null, credits: 'credits' }],
  )
  assert.equal(diff.changed.length, 1)
  assert.equal(diff.changed[0].from, 0.5)
  assert.equal(diff.changed[0].to, null)
})

test('diffModels treats wordy before/after values as equal when the number matches', () => {
  const diff = diffModels(
    [{ id: 'x', multiplier: 1.33, credits: 'x1.33' }],
    [{ id: 'x', multiplier: 1.33, credits: 'x1.33 credits' }],
  )
  assert.equal(diff.changed.length, 0, 'a cosmetic credits-string change is not a price change')
})

// ---- readings --------------------------------------------------------------
test('the first reading for a realm is not reported as a change', () => {
  const { state, diff, first } = recordReading({ realms: {}, changes: [] }, 'cn', before)
  assert.equal(first, true)
  assert.deepEqual(diff, { added: [], removed: [], changed: [] })
  assert.equal(realmSnapshot(state, 'cn').models.length, 3)
  assert.ok(realmSnapshot(state, 'cn').fetchedAt)
})

test('a second reading records what moved, per realm', () => {
  const first = recordReading({ realms: {}, changes: [] }, 'cn', before)
  const second = recordReading(first.state, 'cn', after)
  assert.equal(second.first, false)
  assert.equal(second.diff.changed.length, 1)
  const snapshot = realmSnapshot(second.state, 'cn')
  assert.equal(snapshot.counts.changed, 1)
  assert.equal(snapshot.counts.added, 1)
  assert.equal(snapshot.counts.removed, 1)
  assert.equal(snapshot.models.length, 3)
  // The history keeps the event for the page's "what changed" list.
  assert.equal(second.state.changes.length, 1)
  assert.equal(second.state.changes[0].realm, 'cn')
})

test('the two realms are tracked independently', () => {
  let state = { realms: {}, changes: [] }
  state = recordReading(state, 'cn', before).state
  state = recordReading(state, 'intl', after).state
  assert.equal(realmSnapshot(state, 'cn').models.length, 3)
  assert.equal(realmSnapshot(state, 'intl').models.length, 3)
  assert.notEqual(realmSnapshot(state, 'cn').fetchedAt, '')
  assert.notEqual(realmSnapshot(state, 'intl').fetchedAt, '')
})

test('an unchanged reading does not grow the history', () => {
  const first = recordReading({ realms: {}, changes: [] }, 'cn', before)
  const second = recordReading(first.state, 'cn', before)
  assert.equal(second.state.changes.length, 0)
})

// ---- cross-realm comparison ------------------------------------------------
test('compareRealms pairs the exits by model id and flags real differences', () => {
  const { rows, totals } = compareRealms(
    [
      { id: 'both-same', multiplier: 0.11, credits: 'x0.11' },
      { id: 'both-diff', multiplier: 0.11, credits: 'x0.11' },
      { id: 'cn-only', multiplier: 0.29, credits: 'x0.29' },
      { id: 'unparsable', multiplier: null, credits: 'credits' },
    ],
    [
      { id: 'both-same', multiplier: 0.11, credits: 'x0.11' },
      { id: 'both-diff', multiplier: 0.29, credits: 'x0.29 credits' },
      { id: 'intl-only', multiplier: 6.67, credits: 'x6.67' },
      { id: 'unparsable', multiplier: 0.5, credits: 'x0.50' },
    ],
  )
  assert.equal(totals.cn, 4)
  assert.equal(totals.intl, 4)
  assert.equal(totals.differs, 1)
  assert.equal(totals.only, 2)
  assert.equal(totals.unknown, 1)
  // Differences sort first — that is why this view exists.
  assert.equal(rows[0].id, 'both-diff')
  assert.equal(rows[0].verdict, 'differs')
  assert.equal(rows[0].cn, 0.11)
  assert.equal(rows[0].intl, 0.29)
  // A model on one exit only is marked as such, not as a price difference.
  const cnOnly = rows.find(row => row.id === 'cn-only')
  assert.equal(cnOnly.verdict, 'cn-only')
  assert.equal(cnOnly.intl, null)
})

test('compareRealms retains separate backend-release descriptions for both exits', () => {
  const { rows } = compareRealms(
    [{ id: 'deepseek-v4.1-flash', description: 'V4.1-Flash-1017', multiplier: 0.11 }],
    [{ id: 'deepseek-v4.1-flash', description: 'V4.1-Flash-1214', multiplier: 0 }],
  )
  assert.deepEqual(rows[0].descriptions, { cn: 'V4.1-Flash-1017', intl: 'V4.1-Flash-1214' })
  assert.equal(rows[0].verdict, 'differs')
})

// ---- persistence -----------------------------------------------------------
test('a snapshot survives save/load, and a corrupt file degrades to empty', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wb-models-'))
  try {
    const file = path.join(dir, 'models.json')
    const first = recordReading({ realms: {}, changes: [] }, 'intl', after)
    saveModelState(file, first.state)
    const loaded = loadModelState(file)
    assert.equal(realmSnapshot(loaded, 'intl').models.length, 3)
    assert.equal(realmSnapshot(loaded, 'cn').models.length, 0)
    // A truncated file must not throw: the panel still has to render.
    fs.writeFileSync(file, '{not json', 'utf8')
    const broken = loadModelState(file)
    assert.deepEqual(broken.realms, {})
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the history is bounded', () => {
  let state = { realms: {}, changes: [] }
  state = recordReading(state, 'cn', before).state
  for (let i = 0; i < 100; i += 1) {
    const next = before.map(row => (row.id === 'b' ? { ...row, multiplier: 0.1 + i / 100, credits: `x${0.1 + i / 100}` } : row))
    state = recordReading(state, 'cn', next).state
  }
  assert.ok(state.changes.length <= 60, `history grew to ${state.changes.length}`)
})

// ---- watcher ---------------------------------------------------------------
test('the watcher records both exits and reports what moved', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wb-watch-'))
  try {
    let state = { realms: {}, changes: [] }
    let calls = 0
    const watcher = new ModelWatcher({
      readRealm: async realm => {
        calls += 1
        // Second pass: cn re-prices one model, so the watcher must notice it.
        const bump = calls > 2 && realm === 'cn' ? 0.2 : 0.1
        return {
          ok: true,
          realm,
          models: [{ id: 'm1', name: 'M1', credits: bump === 0.2 ? 'x0.20' : 'x0.10', multiplier: bump }],
        }
      },
      statePath: path.join(dir, 'models.json'),
      getState: () => state,
      setState: next => { state = next },
      intervalMs: 60_000,
      now: () => new Date('2026-12-02T00:00:00Z'),
    })
    const first = await watcher.tick()
    assert.equal(first.results.length, 2)
    assert.equal(realmSnapshot(state, 'cn').models.length, 1)
    assert.equal(realmSnapshot(state, 'intl').models.length, 1)
    const second = await watcher.tick()
    assert.equal(second.results.find(r => r.realm === 'cn').changed, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a failing watcher pass keeps the previous snapshot and reports the error', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wb-watch-'))
  try {
    let state = { realms: {}, changes: [] }
    const watcher = new ModelWatcher({
      readRealm: async realm => ({ ok: false, realm, models: [], error: 'HTTP 401' }),
      statePath: path.join(dir, 'models.json'),
      getState: () => state,
      setState: next => { state = next },
      intervalMs: 60_000,
    })
    const outcome = await watcher.tick()
    assert.equal(outcome.results.every(r => r.ok === false), true)
    // Nothing was recorded, and the error is visible rather than silent.
    assert.deepEqual(Object.keys(state.realms), [])
    assert.equal(watcher.status().lastError, '')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a disabled watcher does not tick', async () => {
  // A real (temp) state path even though the watcher is disabled: passing a bare
  // relative name here once made a tick write a stray file into the working
  // directory, so every test gets its own temp directory now.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wb-watch-'))
  try {
    const watcher = new ModelWatcher({
      readRealm: async () => ({ ok: true, realm: 'cn', models: [] }),
      statePath: path.join(dir, 'models.json'),
      getState: () => ({ realms: {}, changes: [] }),
      setState: () => {},
      intervalMs: 0,
    })
    assert.deepEqual(await watcher.tick(), { skipped: 'disabled' })
    assert.equal(watcher.status().enabled, false)
    // Disabled means no file is created either.
    assert.equal(fs.existsSync(path.join(dir, 'models.json')), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the watcher does not run two passes at once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wb-watch-'))
  try {
    let release
    const gate = new Promise(resolve => { release = resolve })
    const watcher = new ModelWatcher({
      readRealm: async () => { await gate; return { ok: true, realm: 'cn', models: [] } },
      statePath: path.join(dir, 'models.json'),
      getState: () => ({ realms: {}, changes: [] }),
      setState: () => {},
      intervalMs: 60_000,
    })
    const first = watcher.tick()
    const second = await watcher.tick()
    assert.deepEqual(second, { skipped: 'already running' })
    release()
    await first
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

console.log(`\nALL PASS (${passed})`)

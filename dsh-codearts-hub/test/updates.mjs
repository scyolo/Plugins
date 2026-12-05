// Update-discovery contracts: version ordering, source validation, throttling, failure shape.
//
// These run without network access: the checker takes an injected fetcher, and the state file
// lives in a throwaway directory. Run it with the DSH runtime:
//   $env:ELECTRON_RUN_AS_NODE=1; & "<install>\DeepSeek Harness.exe" test\updates.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  UPDATE_STATE_FILE,
  UpdateChecker,
  describeFailure,
  describeSource,
  isNewer,
  normalizeRelease,
  normalizeSource,
  parseVersion,
  pickLatestRelease,
  updateStatePath,
} from '../lib/updates.js'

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
async function testAsync(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}`)
    throw error
  }
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-codearts-hub-updates-'))
const statePath = path.join(temp, 'state.json')
// The default state path is derived from DSH_HOME; point it at the throwaway directory so a
// careless call can never touch the real profile.
process.env.DSH_HOME = temp

test('the update state file carries the v2 name inside DSH_HOME', () => {
  assert.equal(UPDATE_STATE_FILE, 'codearts-hub-update-state.json')
  assert.equal(updateStatePath(), path.join(temp, UPDATE_STATE_FILE))
})

test('parseVersion accepts vX.Y.Z and X.Y.Z only', () => {
  assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3])
  assert.deepEqual(parseVersion(' 2.0.10 '), [2, 0, 10])
  assert.equal(parseVersion('1.2'), null)
  assert.equal(parseVersion('v1.2.3-rc.1'), null)
  assert.equal(parseVersion('release-2026-01-01'), null)
})

test('isNewer compares numerically, not lexically', () => {
  assert.equal(isNewer('1.2.10', '1.2.9'), true)
  assert.equal(isNewer('1.2.3', '1.2.3'), false)
  assert.equal(isNewer('1.1.9', '1.2.0'), false)
  assert.equal(isNewer('garbage', '1.2.0'), false)
})

test('pickLatestRelease skips drafts, prereleases and unorderable tags', () => {
  const picked = pickLatestRelease([
    { tag_name: 'v9.0.0', draft: true },
    { tag_name: 'v8.5.0', prerelease: true },
    { tag_name: 'nightly', html_url: 'https://github.com/a/b/releases/tag/nightly' },
    { tag_name: 'v1.4.0', html_url: 'https://github.com/a/b/releases/tag/v1.4.0', body: 'notes' },
    { tag_name: 'v1.10.0', html_url: 'https://github.com/a/b/releases/tag/v1.10.0' },
  ], '1.0.0')
  assert.equal(picked.version, '1.10.0')
  assert.equal(picked.newer, true)
  assert.equal(picked.url, 'https://github.com/a/b/releases/tag/v1.10.0')
})

test('normalizeRelease refuses non-https links and keeps notes bounded', () => {
  const release = normalizeRelease({
    version: '2.0.0',
    url: 'http://insecure.example/release',
    notes: 'x'.repeat(9000),
  }, '1.0.0')
  assert.equal(release.url, '')
  assert.equal(release.notes.length, 4000)
  assert.equal(release.newer, true)
})

test('normalizeSource shape-checks every source type', () => {
  assert.deepEqual(normalizeSource({ type: 'github', value: 'acme/dsh-codearts-hub' }), { type: 'github', value: 'acme/dsh-codearts-hub' })
  assert.equal(normalizeSource({ type: 'github', value: 'not a repo' }).invalid, true)
  assert.equal(normalizeSource({ type: 'manifest', value: 'http://example.com/x.json' }).invalid, true)
  assert.equal(normalizeSource({ type: 'manifest', value: 'https://example.com/x.json' }).configured, undefined)
  assert.equal(normalizeSource({ type: 'npm', value: '@acme/dsh-codearts-hub' }).value, '@acme/dsh-codearts-hub')
  assert.equal(normalizeSource({ type: 'file', value: 'C:\\builds\\update.json' }).value, 'C:\\builds\\update.json')
  assert.equal(describeSource({ type: 'none' }).configured, false)
  assert.equal(describeSource({ type: 'github', value: 'acme/x' }).configured, true)
})

test('describeFailure keeps a short, safe reason', () => {
  const http = new Error('boom')
  http.status = 503
  assert.equal(describeFailure(http), 'HTTP 503')
  assert.equal(describeFailure(new Error('invalid JSON at line 1')), 'invalid JSON')
  assert.equal(describeFailure(new Error('The operation was aborted')), 'timeout')
})

function makeChecker(overrides = {}) {
  let prefs = overrides.preferences ?? { background: false, source: { type: 'none', value: '' } }
  const checker = new UpdateChecker({
    currentVersion: '1.0.0',
    statePath,
    getPreferences: () => prefs,
    savePreferences: next => { prefs = next },
    fetcher: overrides.fetcher,
    now: overrides.now,
    log: () => {},
  })
  return { checker, prefs: () => prefs }
}

await testAsync('no source means no request and a clear status', async () => {
  const { checker } = makeChecker()
  const status = await checker.check({ manual: true })
  assert.equal(status.source.configured, false)
  assert.equal(status.skipped, 'no update source configured')
  assert.equal(status.configured, false)
  assert.equal(status.lastAttempt, null)
})

await testAsync('a manifest check records the latest release', async () => {
  const { checker } = makeChecker({
    preferences: { background: false, source: { type: 'manifest', value: 'https://example.com/update.json' } },
    fetcher: async () => ({ version: '9.9.9', url: 'https://github.com/acme/dsh-codearts-hub/releases/tag/v9.9.9', notes: 'big release' }),
  })
  const status = await checker.check({ manual: true })
  assert.equal(status.latestVersion, '9.9.9')
  assert.equal(status.updateAvailable, true)
  assert.equal(status.lastError, '')
  assert.ok(status.lastAttempt)
  const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'))
  assert.equal(saved.latest.version, '9.9.9')
  assert.equal(saved.lastSuccess > 0, true)
})

await testAsync('a failed check is non-fatal and keeps the previous answer', async () => {
  const { checker } = makeChecker({
    preferences: { background: false, source: { type: 'manifest', value: 'https://example.com/update.json' } },
    fetcher: async () => { const error = new Error('boom'); error.status = 502; throw error },
  })
  const status = await checker.check({ manual: true })
  assert.equal(status.lastError, 'HTTP 502')
  assert.equal(status.latestVersion, '9.9.9')
  assert.equal(status.updateAvailable, true)
})

await testAsync('background checks stay off unless enabled', async () => {
  const { checker } = makeChecker({
    preferences: { background: false, source: { type: 'manifest', value: 'https://example.com/update.json' } },
    fetcher: async () => ({ version: '2.0.0' }),
  })
  const status = await checker.check({ manual: false })
  assert.equal(status.skipped, 'background checks are off')
})

await testAsync('the startup budget stops a restart loop', async () => {
  const fixedNow = Date.now()
  const { checker } = makeChecker({
    preferences: { background: true, source: { type: 'manifest', value: 'https://example.com/update.json' } },
    fetcher: async () => ({ version: '1.0.1' }),
    now: () => fixedNow,
  })
  for (let index = 0; index < 6; index += 1) {
    const status = await checker.check({ startup: true })
    assert.notEqual(status.skipped, 'startup budget spent')
  }
  const seventh = await checker.check({ startup: true })
  assert.equal(seventh.skipped, 'startup budget spent')
})

await testAsync('manual checks bypass the daily window', async () => {
  const fixedNow = Date.now()
  const { checker } = makeChecker({
    preferences: { background: true, source: { type: 'manifest', value: 'https://example.com/update.json' } },
    fetcher: async () => ({ version: '1.0.2' }),
    now: () => fixedNow,
  })
  await checker.check({ manual: true })
  const manualAgain = await checker.check({ manual: true })
  assert.notEqual(manualAgain.skipped, 'not due yet')
  const background = await checker.check({ manual: false })
  assert.equal(background.skipped, 'not due yet')
})

await testAsync('preferences round-trip through the injected writer', async () => {
  const { checker, prefs } = makeChecker()
  checker.setPreferences({ background: true, source: { type: 'github', value: 'acme/dsh-codearts-hub' } })
  assert.equal(prefs().background, true)
  assert.equal(prefs().source.value, 'acme/dsh-codearts-hub')
  assert.equal(checker.status().source.label, 'GitHub · acme/dsh-codearts-hub')
})

fs.rmSync(temp, { recursive: true, force: true })
console.log(`\nALL PASS (${passed})`)

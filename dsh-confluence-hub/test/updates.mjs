// Contracts for release discovery (lib/updates.js) — no network, no profile.
//
//   node test/updates.mjs
//
// The checker takes an injected fetcher and a throwaway state file, so every
// branch is exercised without touching GitHub and without writing under DSH_HOME.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  GATEWAY_REPO_DEFAULT,
  UPDATE_STATE_FILE,
  UpdateChecker,
  describeFailure,
  describeSource,
  isNewer,
  normalizeRelease,
  normalizeSource,
  parseVersion,
  pickAssets,
  pickLatestRelease,
  safeNotes,
  sourceRepository,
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

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-confluence-hub-updates-'))
const statePath = path.join(temp, UPDATE_STATE_FILE)

// ---------------------------------------------------------------------------
// versions and releases
// ---------------------------------------------------------------------------

test('the maintained repository is the default', () => {
  assert.equal(GATEWAY_REPO_DEFAULT, 'niyouqianma/workbuddy2api-hub')
})

test('parseVersion accepts vX.Y.Z and X.Y.Z only', () => {
  assert.deepEqual(parseVersion('v2.3.5'), [2, 3, 5])
  assert.deepEqual(parseVersion(' 1.0.10 '), [1, 0, 10])
  assert.equal(parseVersion('2.3'), null)
  assert.equal(parseVersion('v2.3.5-rc1'), null)
  assert.equal(parseVersion('release-2026-01-01'), null)
})

test('isNewer compares numerically, not lexically', () => {
  assert.equal(isNewer('2.3.10', '2.3.9'), true)
  assert.equal(isNewer('2.3.5', '2.3.5'), false)
  assert.equal(isNewer('2.1.3', '2.3.5'), false)
  assert.equal(isNewer('garbage', '2.3.5'), false)
  assert.equal(isNewer('2.3.5', ''), false)
})

test('pickLatestRelease skips drafts, prereleases and unorderable tags', () => {
  const picked = pickLatestRelease([
    { tag_name: 'v9.0.0', draft: true },
    { tag_name: 'v8.5.0', prerelease: true },
    { tag_name: 'nightly', html_url: 'https://github.com/a/b/releases/tag/nightly' },
    { tag_name: 'v2.3.4', html_url: 'https://github.com/a/b/releases/tag/v2.3.4', body: 'notes' },
    { tag_name: 'v2.3.5', html_url: 'https://github.com/a/b/releases/tag/v2.3.5' },
  ], '2.1.3')
  assert.equal(picked.version, '2.3.5')
  assert.equal(picked.newer, true)
  assert.equal(picked.url, 'https://github.com/a/b/releases/tag/v2.3.5')
})

test('normalizeRelease refuses non-https links and keeps notes bounded', () => {
  const release = normalizeRelease({
    version: '2.3.5',
    url: 'http://insecure.example/release',
    notes: 'x'.repeat(9000),
  }, '2.1.3')
  assert.equal(release.url, '')
  assert.equal(release.notes.length, 6000)
  assert.equal(release.newer, true)
})

test('safeNotes drops the generated download block', () => {
  const text = '## v2.3.5\n\n- fixed things\n\n<!-- release-download-block -->\n## 下载说明\n- zip\n'
  assert.equal(safeNotes(text), '## v2.3.5\n\n- fixed things')
  assert.equal(safeNotes(undefined), '')
})

test('pickAssets recognises the portable zip and its checksum list', () => {
  const picked = pickAssets([
    { name: 'SHA256SUMS', size: 284, browser_download_url: 'https://github.com/x/y/releases/download/v1/SHA256SUMS' },
    { name: 'workbuddy2api-hub-v2.3.5.zip', size: 23416951, browser_download_url: 'https://github.com/x/y/releases/download/v1/workbuddy2api-hub-v2.3.5.zip' },
    { name: 'workbuddy2api-2.3.5-r1.apk', size: 1, browser_download_url: 'https://github.com/x/y/releases/download/v1/a.apk' },
  ])
  assert.equal(picked.portableZip, 'workbuddy2api-hub-v2.3.5.zip')
  assert.equal(picked.hasChecksums, true)
  assert.equal(picked.assets.length, 3)
  // An http asset link never reaches the UI as clickable.
  const insecure = pickAssets([{ name: 'a.zip', browser_download_url: 'http://x/y.zip' }])
  assert.equal(insecure.assets[0].url, '')
})

// ---------------------------------------------------------------------------
// sources
// ---------------------------------------------------------------------------

test('normalizeSource shape-checks every source type', () => {
  assert.deepEqual(normalizeSource({ type: 'github', value: 'acme/gw' }), { type: 'github', value: 'acme/gw' })
  assert.equal(normalizeSource({ type: 'github', value: 'not a repo' }).invalid, true)
  // An empty value is invalid too: the default repository is applied where the
  // *absence* of a preference is known, so a mistyped value cannot pass as one.
  assert.equal(normalizeSource({ type: 'github', value: '' }).invalid, true)
  assert.equal(normalizeSource({ type: 'manifest', value: 'http://example.com/x.json' }).invalid, true)
  assert.equal(normalizeSource({ type: 'manifest', value: 'https://example.com/x.json' }).value, 'https://example.com/x.json')
  assert.equal(normalizeSource({ type: 'file', value: 'C:\\builds\\notes.txt' }).invalid, true)
  assert.equal(normalizeSource({ type: 'file', value: 'C:\\builds\\update.json' }).value, 'C:\\builds\\update.json')
  assert.deepEqual(normalizeSource(undefined), { type: 'none', value: '' })
  assert.equal(describeSource({ type: 'github', value: 'acme/gw' }).configured, true)
  assert.equal(describeSource({ type: 'github', value: GATEWAY_REPO_DEFAULT }).isDefault, true)
  assert.equal(describeSource({ type: 'none' }).configured, false)
  // A refused github source must read as unconfigured *and* invalid — never as
  // "configured, using the default".
  const refused = describeSource(normalizeSource({ type: 'github', value: 'bad value' }))
  assert.equal(refused.configured, false)
  assert.equal(refused.invalid, true)
})

test('sourceRepository is the owner/repo the gateway should be started with', () => {
  assert.equal(sourceRepository({ type: 'github', value: 'acme/gw' }), 'acme/gw')
  assert.equal(sourceRepository({ type: 'file', value: 'C:\\x\\update.json' }), '')
  // An unusable value must not silently become the default repository on the
  // start path either: '' means "leave the gateway's own default alone".
  assert.equal(sourceRepository({ type: 'github', value: '' }), GATEWAY_REPO_DEFAULT)
  assert.equal(sourceRepository({ type: 'github', value: 'not a repo' }), GATEWAY_REPO_DEFAULT)
})

test('describeFailure keeps a short, safe reason', () => {
  const http = new Error('boom')
  http.status = 404
  assert.equal(describeFailure(http), 'HTTP 404')
  assert.equal(describeFailure(new Error('invalid JSON at line 1')), 'invalid JSON')
  assert.equal(describeFailure(new Error('The operation was aborted')), 'timeout')
  assert.equal(describeFailure(new Error('fetch failed')), 'network error')
})

// ---------------------------------------------------------------------------
// the checker
// ---------------------------------------------------------------------------

function makeChecker(overrides = {}) {
  let prefs = overrides.preferences ?? { background: false, source: { type: 'github', value: 'acme/gw' } }
  let version = overrides.currentVersion ?? '2.1.3'
  const checker = new UpdateChecker({
    getCurrentVersion: () => version,
    statePath,
    getPreferences: () => prefs,
    savePreferences: next => { prefs = next },
    fetcher: overrides.fetcher,
    now: overrides.now,
    log: () => {},
  })
  return {
    checker,
    prefs: () => prefs,
    setVersion: next => { version = next },
  }
}

test('an unconfigured preference falls back to the maintained repository', () => {
  const { checker } = makeChecker({ preferences: { background: false } })
  const status = checker.status()
  assert.equal(status.source.configured, true)
  assert.equal(status.source.value, GATEWAY_REPO_DEFAULT)
  assert.equal(status.source.isDefault, true)
})

test('an explicit "no checking" choice is not silently re-enabled', () => {
  const { checker } = makeChecker({ preferences: { background: false, source: { type: 'none', value: '' } } })
  const status = checker.status()
  assert.equal(status.source.configured, false)
  assert.equal(status.source.type, 'none')
})

test('an unknown gateway build reports unknownCurrent instead of a false "up to date"', () => {
  const { checker } = makeChecker({ currentVersion: '' })
  const status = checker.status()
  assert.equal(status.currentVersion, null)
  assert.equal(status.unknownCurrent, true)
  assert.equal(status.updateAvailable, false)
})

await testAsync('a manual check records the release, its notes and its assets', async () => {
  fs.rmSync(statePath, { force: true })
  const { checker } = makeChecker({
    fetcher: async () => ({
      tag: 'v2.3.5',
      url: 'https://github.com/acme/gw/releases/tag/v2.3.5',
      notes: '## v2.3.5\n\n- 临期积分优先加固',
      assets: [
        { name: 'SHA256SUMS', browser_download_url: 'https://github.com/acme/gw/releases/download/v2.3.5/SHA256SUMS' },
        { name: 'workbuddy2api-hub-v2.3.5.zip', size: 23416951, browser_download_url: 'https://github.com/acme/gw/releases/download/v2.3.5/workbuddy2api-hub-v2.3.5.zip' },
      ],
    }),
  })
  const status = await checker.check({ manual: true })
  assert.equal(status.latestVersion, '2.3.5')
  assert.equal(status.updateAvailable, true)
  assert.equal(status.lastError, '')
  assert.ok(status.lastAttempt)
  assert.equal(status.portableZip, 'workbuddy2api-hub-v2.3.5.zip')
  assert.equal(status.hasChecksums, true)
  assert.equal(status.releases.length, 1)
  assert.equal(status.releases[0].newer, true)
  const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'))
  assert.equal(saved.latest.version, '2.3.5')
  assert.ok(saved.lastSuccess > 0)
  // Nothing but the safe fields is persisted.
  assert.equal('assets' in saved.latest, true)
  assert.equal(JSON.stringify(saved).includes('token'), false)
})

await testAsync('the current version is read at check time, not construction time', async () => {
  const { checker, setVersion } = makeChecker({
    fetcher: async () => ({ version: '2.3.5' }),
  })
  setVersion('2.1.3')
  assert.equal((await checker.check({ manual: true })).updateAvailable, true)
  // The gateway was upgraded underneath the panel: the same release is now current.
  setVersion('2.3.5')
  const after = checker.status()
  assert.equal(after.updateAvailable, false)
  assert.equal(after.releases[0].isCurrent, true)
})

await testAsync('a failed check is non-fatal and keeps the previous answer', async () => {
  const { checker } = makeChecker({
    fetcher: async () => { const error = new Error('boom'); error.status = 404; throw error },
  })
  const status = await checker.check({ manual: true })
  assert.equal(status.lastError, 'HTTP 404')
  assert.equal(status.latestVersion, '2.3.5')
  assert.equal(status.updateAvailable, true)
})

await testAsync('background checks stay off unless enabled', async () => {
  const { checker } = makeChecker({
    preferences: { background: false, source: { type: 'github', value: 'acme/gw' } },
    fetcher: async () => ({ version: '9.9.9' }),
  })
  const status = await checker.check({ manual: false })
  assert.equal(status.skipped, 'background checks are off')
})

await testAsync('the startup budget stops a restart loop', async () => {
  const fixedNow = Date.now()
  const { checker } = makeChecker({
    preferences: { background: true, source: { type: 'github', value: 'acme/gw' } },
    fetcher: async () => ({ version: '2.3.6' }),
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
    preferences: { background: true, source: { type: 'github', value: 'acme/gw' } },
    fetcher: async () => ({ version: '2.3.6' }),
    now: () => fixedNow,
  })
  await checker.check({ manual: true })
  const manualAgain = await checker.check({ manual: true })
  assert.notEqual(manualAgain.skipped, 'not due yet')
  const background = await checker.check({ manual: false })
  assert.equal(background.skipped, 'not due yet')
})

await testAsync('changing the source clears the answer from the previous one', async () => {
  const { checker } = makeChecker({
    fetcher: async () => ({ version: '2.3.5', url: 'https://github.com/acme/gw/releases/tag/v2.3.5' }),
  })
  await checker.check({ manual: true })
  assert.equal(checker.status().latestVersion, '2.3.5')
  checker.setPreferences({ source: { type: 'github', value: 'other/fork' } })
  const status = checker.status()
  assert.equal(status.latestVersion, null)
  assert.equal(status.updateAvailable, false)
  assert.equal(status.releases.length, 0)
})

await testAsync('preferences round-trip through the injected writer', async () => {
  const { checker, prefs } = makeChecker()
  checker.setPreferences({ background: true, source: { type: 'github', value: 'acme/gw' } })
  assert.equal(prefs().background, true)
  assert.equal(prefs().source.value, 'acme/gw')
  assert.equal(checker.status().source.label, 'GitHub · acme/gw')
})

await testAsync('a started loop is stoppable and idle when background is off', async () => {
  const { checker } = makeChecker({ preferences: { background: false, source: { type: 'github', value: 'acme/gw' } } })
  const dispose = checker.start()
  dispose()
  assert.equal(checker.stopped, true)
  assert.equal(checker.timer, null)
})

fs.rmSync(temp, { recursive: true, force: true })
console.log(`\nALL PASS (${passed})`)
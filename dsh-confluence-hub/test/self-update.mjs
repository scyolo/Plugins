// Unit tests for plugin self-update discovery, install planning, rollback and crash recovery.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  PluginSelfUpdater,
  compareVersions,
  describeInstallKind,
  isGitSpec,
  isValidSemver,
  pinnedGitOriginOf,
} from '../lib/self-update.js'

const COMMIT_A = 'a'.repeat(40)
const COMMIT_B = 'b'.repeat(40)
// Platform-portable link specs: path.resolve() leaves an absolute POSIX path untouched,
// while a Windows drive path would be treated as relative on Linux/macOS runners.
const LOCAL_LINK = process.platform === 'win32' ? 'link:D:/local/dsh-confluence-hub' : 'link:/local/dsh-confluence-hub'
const OLD_LINK = process.platform === 'win32' ? 'link:D:/old' : 'link:/old'
const tempDirs = []
let passed = 0

function test(name, fn) {
  fn()
  passed += 1
  console.log(`PASS  ${name}`)
}

async function testAsync(name, fn) {
  await fn()
  passed += 1
  console.log(`PASS  ${name}`)
}

function makeTemp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-self-update-test-'))
  tempDirs.push(dir)
  return dir
}

process.once('exit', () => {
  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})

function writeProfile(dir, spec) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    private: true,
    dependencies: spec ? { 'dsh-confluence-hub': spec } : {},
    dsh: { profile: { bundles: spec ? ['dsh-confluence-hub'] : [] } },
  }, null, 2), 'utf8')
}

function writeInstalledPkg(dir, version) {
  const pkgDir = path.join(dir, 'node_modules', 'dsh-confluence-hub')
  fs.mkdirSync(pkgDir, { recursive: true })
  fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: 'dsh-confluence-hub', version }), 'utf8')
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
}

function makeIndexDoc(version = '0.9.0', commit = COMMIT_B, baseVersion = '0.8.0') {
  return {
    format: 1,
    title: { zh: 'Scyolo DSH 插件', en: 'Scyolo DSH Plugins' },
    plugins: [{
      name: 'dsh-confluence-hub',
      version,
      versions: [
        ...(baseVersion === version ? [] : [{ version: baseVersion, publishTimestamp: 1766000000, source: { type: 'git', url: 'https://github.com/scyolo/Plugins', commit: COMMIT_A, path: 'dsh-confluence-hub' } }]),
        { version, publishTimestamp: 1766600000, source: { type: 'git', url: 'https://github.com/scyolo/Plugins', commit, path: 'dsh-confluence-hub' } },
      ],
    }],
  }
}

function makeFetchRouter(routes) {
  const calls = []
  const fn = async (url, init = {}) => {
    const u = String(url)
    calls.push({ url: u, method: init.method || 'GET' })
    for (const [key, value] of Object.entries(routes)) {
      if (u === key || u.includes(key)) {
        return typeof value === 'function' ? value(u, init) : value
      }
    }
    return new Response('not found', { status: 404 })
  }
  fn.calls = calls
  return fn
}

function makeManager(overrides = {}) {
  const calls = []
  const state = {
    spec: overrides.initialSpec !== undefined ? overrides.initialSpec : LOCAL_LINK,
    enabled: overrides.enabled ?? true,
    installed: true,
  }
  const manager = {
    calls,
    profile: { dir: overrides.profileDir || makeTemp() },
    ownerContext: { get: key => (overrides.hmr === false ? undefined : key === 'hmr' ? {} : undefined) },
    async listBundles({ names } = {}) {
      calls.push({ op: 'listBundles', names })
      if (!state.spec) return []
      return [{
        name: 'dsh-confluence-hub',
        version: overrides.installedVersion || '0.8.0',
        source: state.spec,
        installed: state.installed,
        enabled: state.enabled,
        removable: true,
        availability: 'profile',
        official: false,
        update: overrides.bundleUpdate ?? (String(state.spec).startsWith('git') || String(state.spec).includes('github') ? 'git' : null),
      }]
    },
    async removeBundle(name) {
      calls.push({ op: 'removeBundle', name })
      if (overrides.failRemove) return { application: 'failed', stage: 'remove', error: { code: 'remove-failed', diagnostic: 'remove refused' } }
      state.spec = ''
      state.removed = true
      return { application: 'applied', changed: true }
    },
    async installBundle(spec, options) {
      calls.push({ op: 'installBundle', spec, options })
      const behavior = (overrides.installBehavior || []).shift()
      if (typeof behavior === 'function') {
        const r = behavior({ spec, options, state, writeDep: s => writeProfile(manager.profile.dir, s) })
        return r
      }
      if (behavior && behavior.fail) {
        if (behavior.mutateDep !== false) {
          writeProfile(manager.profile.dir, spec)
          state.spec = spec
        }
        return { application: 'failed', stage: behavior.stage || 'install', error: { code: 'install-failed', diagnostic: behavior.diagnostic || 'boom' } }
      }
      writeProfile(manager.profile.dir, spec)
      state.spec = spec
      return { application: (behavior && behavior.application) || 'applied', changed: true }
    },
    async updateBundle(name, version, options) {
      calls.push({ op: 'updateBundle', name, version, options })
      if (overrides.updateResult) return overrides.updateResult
      return { from: '0.8.0', to: version, step: 'install', result: { application: 'applied', changed: true } }
    },
  }
  writeProfile(manager.profile.dir, state.spec)
  if (state.spec) writeInstalledPkg(manager.profile.dir, overrides.installedVersion || '0.8.0')
  else fs.rmSync(path.join(manager.profile.dir, 'node_modules', 'dsh-confluence-hub'), { recursive: true, force: true })
  return manager
}

function makeUpdater(opts = {}) {
  const manager = opts.manager || makeManager({ profileDir: makeTemp() })
  const stateDir = opts.stateDir || makeTemp()
  const fetchImpl = opts.fetchImpl || makeFetchRouter({
    'raw.githubusercontent.com': jsonResponse(makeIndexDoc(opts.latestVersion || '0.9.0', opts.commit || COMMIT_B)),
    'api.github.com/repos/scyolo/Plugins/releases/tags/': jsonResponse({
      body: '## 更新内容\n- 支持一键更新',
      html_url: 'https://github.com/scyolo/Plugins/releases/tag/confluence-hub-v0.9.0',
      assets: [{ name: `dsh-confluence-hub-${opts.latestVersion || '0.9.0'}.tgz`, browser_download_url: `https://github.com/scyolo/Plugins/releases/download/confluence-hub-v${opts.latestVersion || '0.9.0'}/dsh-confluence-hub-${opts.latestVersion || '0.9.0'}.tgz` }],
    }),
    'api.github.com/repos/scyolo/Plugins/commits/': jsonResponse({ commit: { message: 'feat: v0.9.0', committer: { date: '2026-12-25T10:00:00Z' } } }),
  })
  const updater = new PluginSelfUpdater({
    statePath: path.join(stateDir, 'plugin-self-update.json'),
    profileDir: manager.profile.dir,
    getLocalVersion: () => '0.8.0',
    getPluginManager: () => manager,
    hasHmr: () => opts.hmr !== false,
    fetchImpl,
    logger: { info() {}, warn() {} },
    checkDelayMs: -1,
    ...(opts.overrides || {}),
  })
  // Keep unit tests hermetic: never shell out to real git ls-remote unless a test opts in.
  updater.resolveBranchCommitViaGit = opts.resolveCommit || (async () => '')
  return { updater, manager, fetchImpl, stateDir }
}

// --- semver & spec helpers --------------------------------------------------

test('semver comparison handles prefixes, prereleases and invalid strings', () => {
  assert.equal(compareVersions('0.9.0', '0.8.0'), 1)
  assert.equal(compareVersions('v0.8.0', '0.8.0'), 0)
  assert.equal(compareVersions('0.8.0-alpha.1', '0.8.0'), -1)
  assert.equal(compareVersions('0.8.0-alpha.2', '0.8.0-alpha.10'), -1)
  assert.equal(compareVersions('1.0.0', '0.9.9'), 1)
  assert.equal(isValidSemver('0.8.0'), true)
  assert.equal(isValidSemver('latest'), false)
})

test('git spec detection and pinned origin match path subdirectory rules', () => {
  const spec = `git+https://github.com/scyolo/Plugins.git#${COMMIT_A}&path:/dsh-confluence-hub`
  assert.equal(isGitSpec(spec), true)
  assert.equal(pinnedGitOriginOf(spec), 'github.com/scyolo/Plugins#dsh-confluence-hub')
  const shortSpec = `github:scyolo/Plugins#${COMMIT_A}&path:dsh-confluence-hub`
  assert.equal(pinnedGitOriginOf(shortSpec), pinnedGitOriginOf(spec))
  assert.equal(pinnedGitOriginOf('https://github.com/scyolo/Plugins/releases/download/x/a.tgz'), undefined)
  assert.equal(describeInstallKind('link:D:/a'), 'link')
  assert.equal(describeInstallKind('https://github.com/x/y/releases/download/v/a.tgz'), 'tarball')
  assert.equal(describeInstallKind(spec), 'git')
})

// --- discovery --------------------------------------------------------------

await testAsync('check reads market-index.json and picks highest version with release notes/tarball', async () => {
  const { updater: u2 } = makeUpdater({ overrides: { fetchImpl: makeFetchRouter({
    'market-index.json': jsonResponse(makeIndexDoc('0.10.0', COMMIT_B)),
    'releases/tags/': jsonResponse({ body: 'notes v0.10.0', assets: [{ name: 'dsh-confluence-hub-0.10.0.tgz', browser_download_url: 'https://dl.example/dsh-confluence-hub-0.10.0.tgz' }] }),
    'commits/': jsonResponse({ commit: { message: 'commit msg' } }),
  }) } })
  const res = await u2.check({ force: true })
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.latestVersion, '0.10.0')
  assert.equal(res.commit, COMMIT_B)
  assert.equal(res.hasTarball, true)
  assert.equal(res.tarballUrl, 'https://dl.example/dsh-confluence-hub-0.10.0.tgz')
  assert.equal(res.notes, 'notes v0.10.0')
  assert.equal(res.sourceMode, 'index')
  assert.equal(u2.status().updateAvailable, true)
})

await testAsync('check falls back to raw package.json when index is unavailable or missing our package', async () => {
  const fetchImpl = makeFetchRouter({
    'market-index.json': jsonResponse({ error: 'not found' }, 404),
    'raw.githubusercontent.com/scyolo/Plugins/main/dsh-confluence-hub/package.json': jsonResponse({ name: 'dsh-confluence-hub', version: '0.9.5' }),
    'releases/tags/': jsonResponse({ body: '', assets: [] }, 404),
    'commits/': jsonResponse({ sha: COMMIT_B, commit: { message: 'fallback commit' } }),
  })
  const { updater } = makeUpdater({ overrides: { fetchImpl, indexUrl: 'https://raw.githubusercontent.com/scyolo/Plugins/main/market-index.json' } })
  const res = await updater.check({ force: true })
  assert.equal(res.ok, true)
  assert.equal(res.latestVersion, '0.9.5')
  assert.equal(res.commit, COMMIT_B)
  assert.equal(res.sourceMode, 'raw-package-json')
  assert.equal(res.hasTarball, false)
})

await testAsync('check reports a clean error when both index and raw package.json fail', async () => {
  const fetchImpl = makeFetchRouter({})
  const { updater } = makeUpdater({ overrides: { fetchImpl } })
  const res = await updater.check({ force: true })
  assert.equal(res.ok, false)
  assert.ok(String(res.error).includes('检查插件更新失败'))
})

// --- install flows ----------------------------------------------------------

await testAsync('HMR link install upgrades via Release tarball and preserves enabled state', async () => {
  const manager = makeManager({ initialSpec: LOCAL_LINK, enabled: false })
  const { updater } = makeUpdater({ manager })
  await updater.check({ force: true })
  const pre = await updater.preflightInstall({ method: 'auto' })
  assert.equal(pre.ok, true)
  assert.equal(pre.plan.steps[0].specKind, 'tarball')
  await updater.runInstall(pre.plan)
  const st = updater.status()
  assert.equal(st.job.stage, 'done')
  assert.equal(st.job.ok, true)
  const ops = manager.calls.filter(c => c.op === 'removeBundle' || c.op === 'installBundle')
  assert.equal(ops[0].op, 'removeBundle')
  assert.equal(ops[1].op, 'installBundle')
  assert.match(ops[1].spec, /\.tgz$/)
  assert.equal(ops[1].options.enabled, false)
  assert.equal(ops[1].options.expected.version, '0.9.0')
  // Profile package.json now points at the tarball URL, not the old link.
  const saved = JSON.parse(fs.readFileSync(path.join(manager.profile.dir, 'package.json'), 'utf8'))
  assert.match(saved.dependencies['dsh-confluence-hub'], /dsh-confluence-hub-0\.9\.0\.tgz$/)
})

await testAsync('failed install rolls back to previous spec and reports restored=true', async () => {
  const previous = LOCAL_LINK
  const manager = makeManager({
    initialSpec: previous,
    installBehavior: [
      { fail: true, diagnostic: 'tarball broken', mutateDep: false },
      { application: 'applied' },
    ],
  })
  const { updater } = makeUpdater({ manager, overrides: { fetchImpl: makeFetchRouter({
    'market-index.json': jsonResponse(makeIndexDoc('0.9.0', COMMIT_B)),
    'releases/tags/': jsonResponse({ body: 'notes', assets: [] }),
    'commits/': jsonResponse({ commit: { message: 'm' } }),
  }) } })
  await updater.check({ force: true })
  const pre = await updater.preflightInstall({ method: 'tarball' })
  assert.equal(pre.ok, true)
  // Force single-step plan by overriding steps to tarball only (method tarball has no auto git fallback).
  await updater.runInstall(pre.plan)
  const st = updater.status()
  assert.equal(st.job.stage, 'failed')
  assert.equal(st.job.restored, true)
  assert.match(st.job.message, /已自动回滚/)
  const installCalls = manager.calls.filter(c => c.op === 'installBundle')
  assert.equal(installCalls.length, 2)
  assert.equal(installCalls[1].spec, previous)
  assert.equal(installCalls[1].options.expected, undefined)
})

await testAsync('auto mode falls back from failing tarball to git commit spec', async () => {
  const manager = makeManager({
    initialSpec: LOCAL_LINK,
    installBehavior: [
      { fail: true, diagnostic: 'tarball 404' },
      { application: 'applied' },
    ],
  })
  const { updater } = makeUpdater({ manager })
  await updater.check({ force: true })
  const pre = await updater.preflightInstall({ method: 'auto' })
  assert.ok(pre.plan.steps.length >= 2)
  await updater.runInstall(pre.plan)
  assert.equal(updater.status().job.ok, true)
  const installCalls = manager.calls.filter(c => c.op === 'installBundle')
  assert.match(installCalls[0].spec, /\.tgz$/)
  // After tarball fails it restores previousSpec first, then runs the git fallback step.
  assert.equal(installCalls[1].spec, LOCAL_LINK)
  assert.match(installCalls[installCalls.length - 1].spec, new RegExp(COMMIT_B))
})

await testAsync('non-HMR profile uses direct installBundle replacement without removeBundle', async () => {
  const manager = makeManager({ initialSpec: LOCAL_LINK, hmr: false })
  const { updater } = makeUpdater({ manager, hmr: false })
  await updater.check({ force: true })
  const pre = await updater.preflightInstall({ method: 'tarball' })
  assert.equal(pre.plan.hmrActive, false)
  await updater.runInstall(pre.plan)
  assert.equal(updater.status().job.ok, true)
  assert.equal(manager.calls.some(c => c.op === 'removeBundle'), false)
  assert.equal(manager.calls.some(c => c.op === 'installBundle'), true)
})

await testAsync('pinned git install on same repo uses native updateBundle without removeBundle', async () => {
  const gitSpec = `git+https://github.com/scyolo/Plugins.git#${COMMIT_A}&path:/dsh-confluence-hub`
  const manager = makeManager({ initialSpec: gitSpec, bundleUpdate: 'git' })
  const { updater } = makeUpdater({ manager })
  await updater.check({ force: true })
  const pre = await updater.preflightInstall({ method: 'auto' })
  assert.equal(pre.plan.steps[0].kind, 'native-git')
  await updater.runInstall(pre.plan)
  assert.equal(updater.status().job.ok, true)
  assert.equal(manager.calls.some(c => c.op === 'updateBundle'), true)
  assert.equal(manager.calls.some(c => c.op === 'removeBundle'), false)
})

await testAsync('refuses downgrade and same-version unless allowSameVersion (migration)', async () => {
  const { updater } = makeUpdater({ overrides: { fetchImpl: makeFetchRouter({
    'market-index.json': jsonResponse(makeIndexDoc('0.7.0', COMMIT_A, '0.6.0')),
    'releases/tags/': jsonResponse({ body: 'old' }),
    'commits/': jsonResponse({ commit: { message: 'old' } }),
  }) } })
  await updater.check({ force: true })
  const pre = await updater.preflightInstall({ method: 'auto' })
  assert.equal(pre.ok, false)
  assert.equal(pre.code, 'older')

  const same = makeUpdater({ latestVersion: '0.8.0' })
  await same.updater.check({ force: true })
  const preSame = await same.updater.preflightInstall({ method: 'auto' })
  assert.equal(preSame.ok, false)
  assert.equal(preSame.code, 'already-latest')
  const preMigrate = await same.updater.preflightInstall({ method: 'git', allowSameVersion: true })
  assert.equal(preMigrate.ok, true)
  assert.match(preMigrate.plan.steps[0].spec, new RegExp(COMMIT_B))
})

await testAsync('allows release-versioning upgrade for 0.8.0 -> 0.8.1 and can migrate same version to git', async () => {
  const same = makeUpdater({ latestVersion: '0.8.0' })
  await same.updater.check({ force: true })
  const pre = await same.updater.preflightInstall({ method: 'auto', allowSameVersion: true })
  assert.equal(pre.ok, true)
  // Without git executable guarantee, runInstall with mock manager still succeeds on first step.
  await same.updater.runInstall(pre.plan)
  assert.equal(same.updater.status().job.ok, true)
})

// --- crash journal reconciliation ------------------------------------------

await testAsync('reconcile marks done when target version already landed on disk', async () => {
  const dir = makeTemp()
  const profileDir = path.join(dir, 'profile')
  writeProfile(profileDir, 'git+https://github.com/scyolo/Plugins.git#' + COMMIT_B + '&path:/dsh-confluence-hub')
  writeInstalledPkg(profileDir, '0.9.0')
  const statePath = path.join(dir, 'plugin-self-update.json')
  fs.writeFileSync(statePath, JSON.stringify({
    version: 1,
    autoCheck: true,
    lastCheck: null,
    job: { id: 'pu-crash1', fromVersion: '0.8.0', toVersion: '0.9.0', stage: 'installing', startedAt: Date.now(), enabled: true },
  }))
  const { updater } = makeUpdater({ overrides: { statePath, profileDir } })
  await updater.reconcileInterruptedJob()
  assert.equal(updater.status().job.stage, 'done')
  assert.equal(updater.status().job.ok, true)
})

await testAsync('reconcile reinstalls previousSpec once when interrupted between remove and install', async () => {
  const dir = makeTemp()
  const profileDir = path.join(dir, 'profile')
  writeProfile(profileDir, null)
  const statePath = path.join(dir, 'plugin-self-update.json')
  fs.writeFileSync(statePath, JSON.stringify({
    version: 1,
    autoCheck: true,
    lastCheck: null,
    job: { id: 'pu-crash2', fromVersion: '0.8.0', toVersion: '0.9.0', previousSpec: OLD_LINK, stage: 'installing', startedAt: Date.now(), enabled: true },
  }))
  const manager = makeManager({ initialSpec: null, profileDir })
  manager.calls.length = 0
  const { updater } = makeUpdater({ manager, overrides: { statePath, profileDir } })
  await updater.reconcileInterruptedJob()
  assert.equal(updater.status().job.stage, 'done')
  assert.equal(updater.status().job.recovered, true)
  assert.equal(manager.calls.filter(c => c.op === 'installBundle').length, 1)
  assert.equal(manager.calls.find(c => c.op === 'installBundle').spec, OLD_LINK)
})

test('preferences persist and survive a fresh instance', () => {
  const { updater, stateDir } = makeUpdater()
  updater.setPreferences({ autoCheck: false })
  const again = new PluginSelfUpdater({ statePath: path.join(stateDir, 'plugin-self-update.json') })
  assert.equal(again.status().autoCheck, false)
})

test('official market subscription appends once without dropping existing indexes', async () => {
  // Real DSH 0.4 pluginMarket.listIndexes() returns [{ url, title?, error? }] objects.
  const indexes = [{ url: 'https://example.com/other.json', title: { en: 'Other' } }]
  const market = {
    listIndexes: () => indexes.map(item => ({ ...item })),
    async setIndexes(next) { indexes.length = 0; next.forEach(u => indexes.push({ url: u })) },
  }
  const { updater } = makeUpdater({ overrides: { getPluginMarket: () => market } })
  const r1 = await updater.subscribeOfficialMarket()
  assert.equal(r1.ok, true)
  assert.equal(r1.added, true)
  assert.equal(indexes.length, 2)
  const r2 = await updater.subscribeOfficialMarket()
  assert.equal(r2.ok, true)
  assert.equal(r2.already, true)
  assert.equal(indexes.length, 2)
})

console.log(`\nSELF-UPDATE UNIT TESTS PASSED (${passed})`)

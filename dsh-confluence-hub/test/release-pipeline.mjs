#!/usr/bin/env node
// End-to-end release -> GitHub index/release -> user check -> one-click update -> rollback test.
// Pure Node built-ins only (no npm install required), so it runs in CI and check.mjs --fast.
// Git pushes go to a real local bare git repository; only GitHub REST / asset HTTP is mocked.

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PluginSelfUpdater } from '../lib/self-update.js'
import { runRelease, createGitHubRelease, sha256Hex } from '../scripts/release-github.mjs'
import { computeReleaseVersion } from '../scripts/market-index-lib.mjs'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPO_SLUG = 'acme/confluence-test'
const TAG_PREFIX = 'confluence-hub-v'
const PKG_NAME = 'dsh-confluence-hub'
const PKG_DIR = 'dsh-confluence-hub'

if (process.platform === 'win32' && fs.existsSync('D:\\Git\\cmd\\git.exe')) {
  process.env.PATH = 'D:\\Git\\cmd' + path.delimiter + String(process.env.PATH || '')
}

const TAR_BIN = (process.platform === 'win32' && fs.existsSync('C:\\Windows\\System32\\tar.exe'))
  ? 'C:\\Windows\\System32\\tar.exe'
  : 'tar'

function runBin(bin, args, opts = {}) {
  const res = spawnSync(bin, args, {
    cwd: opts.cwd,
    encoding: opts.binary ? 'buffer' : 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  })
  const status = res.status === null ? 1 : res.status
  if (status !== 0 && !opts.allowFail) {
    const out = opts.binary ? String(res.stderr || '') : (res.stdout || '')
    const err = opts.binary ? '' : (res.stderr || '')
    throw new Error(bin + ' ' + args.join(' ') + ' failed (' + status + '):\n' + out + '\n' + err)
  }
  return { status, stdout: opts.binary ? res.stdout : (res.stdout || '').trim(), stderr: opts.binary ? '' : (res.stderr || '').trim() }
}

function git(cwd, args, opts) {
  return runBin('git', args, Object.assign({}, opts, { cwd })).stdout
}

function gitRaw(cwd, args) {
  return runBin('git', args, { cwd })
}

function tempRoot() {
  const base = process.env.TEMP || process.env.TMPDIR || path.join(os.homedir(), 'AppData', 'Local', 'Temp')
  fs.mkdirSync(base, { recursive: true })
  return fs.mkdtempSync(path.join(base, 'ch-release-e2e-'))
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n', 'utf8')
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function jsonResponse(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => JSON.parse(text),
    text: async () => text,
    arrayBuffer: async () => Buffer.from(text, 'utf8').buffer,
  }
}

function bytesResponse(buf, status = 200) {
  const data = Buffer.from(buf)
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (/content-length/i.test(String(k)) ? String(data.length) : 'application/octet-stream') },
    json: async () => { throw new Error('not json') },
    text: async () => data.toString('utf8'),
    arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  }
}

function copyDirFiltered(srcDir, destDir) {
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    filter: (s) => {
      const b = path.basename(s)
      return b !== 'node_modules' && b !== '.git' && !b.endsWith('.tgz') && b !== 'plugin-self-update.json'
    },
  })
}

function writeMarkerPlugin(dir, version, label) {
  const pjPath = path.join(dir, 'package.json')
  const pj = readJson(pjPath)
  pj.version = version
  writeJson(pjPath, pj)
  fs.writeFileSync(path.join(dir, 'lib', 'release-marker.mjs'),
    'export const RELEASE_MARKER = ' + JSON.stringify(label || version) + '\n', 'utf8')
}

function extractTarGzBuffer(tgzBuf, destDir) {
  const work = fs.mkdtempSync(path.join(tempRoot(), 'untar-'))
  fs.writeFileSync(path.join(work, 'archive.tgz'), tgzBuf)
  fs.mkdirSync(path.join(work, 'out'), { recursive: true })
  const r = runBin(TAR_BIN, ['-xzf', 'archive.tgz', '-C', 'out', '--strip-components=1'], { cwd: work, allowFail: true })
  if (r.status !== 0) {
    // Some tar builds need gzip flag combined differently; try explicit -z
    const r2 = runBin(TAR_BIN, ['-z', '-x', '-f', 'archive.tgz', '-C', 'out', '--strip-components=1'], { cwd: work, allowFail: true })
    if (r2.status !== 0) throw new Error('tar extract tgz failed: ' + r.stderr + ' / ' + r2.stderr)
  }
  copyDirFiltered(path.join(work, 'out'), destDir)
  fs.rmSync(work, { recursive: true, force: true })
}

function extractGitSubdirAtCommit(bareRepoPath, sha, subdir, destDir) {
  const work = fs.mkdtempSync(path.join(tempRoot(), 'gittar-'))
  const arch = runBin('git', ['--git-dir=' + bareRepoPath, 'archive', '--format=tar', sha, subdir], { cwd: work, binary: true })
  fs.writeFileSync(path.join(work, 'src.tar'), arch.stdout)
  fs.mkdirSync(path.join(work, 'out'), { recursive: true })
  const r = runBin(TAR_BIN, ['-xf', 'src.tar', '-C', 'out'], { cwd: work, allowFail: true })
  if (r.status !== 0) throw new Error('tar extract git archive failed: ' + r.stderr)
  const from = subdir ? path.join(work, 'out', subdir) : path.join(work, 'out')
  assert.ok(fs.existsSync(path.join(from, 'package.json')), 'git archive at ' + sha.slice(0, 8) + ' must contain ' + subdir + '/package.json')
  copyDirFiltered(from, destDir)
  fs.rmSync(work, { recursive: true, force: true })
}

function pinnedOriginOf(spec) {
  if (typeof spec !== 'string') return ''
  const hash = spec.indexOf('#')
  if (hash === -1) return ''
  const params = spec.slice(hash + 1).split('&')
  const p = params.find(x => x.startsWith('path:'))
  const sub = p ? p.slice(5).replace(/^\/+|\/+$/g, '') : ''
  const head = spec.slice(0, hash)
    .replace(/^git\+/i, '')
    .replace(/^https?:\/\//i, '')
    .replace(/\.git$/i, '')
  return head.toLowerCase() + '#' + sub
}

function createMockGitHub({ repo, barePath, workDir, branch = 'main' }) {
  const state = {
    releases: new Map(),
    assetsByUrl: new Map(),
    restCalls: [],
    failAssetDownload: false,
    failReleaseApi: false,
    failRawIndex: false,
  }

  const restFetch = async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase()
    state.restCalls.push({ method, url })
    if (method === 'POST' && url === 'https://api.mock.local/repos/' + repo + '/releases') {
      const body = JSON.parse(String(init.body || '{}'))
      assert.equal(body.make_latest, 'false', 'release must not steal latest badge from Magpie')
      assert.equal(body.draft, false)
      assert.match(String(body.target_commitish || ''), /^[0-9a-f]{40}$/)
      git(workDir, ['tag', body.tag_name, body.target_commitish])
      git(workDir, ['push', 'origin', 'refs/tags/' + body.tag_name])
      const rel = {
        id: state.releases.size + 1,
        tag_name: body.tag_name,
        name: body.name,
        body: body.body,
        html_url: 'https://github.com/' + repo + '/releases/tag/' + body.tag_name,
        target_commitish: body.target_commitish,
        published_at: new Date().toISOString(),
        make_latest: body.make_latest,
        upload_url: 'https://uploads.mock.local/repos/' + repo + '/releases/' + (state.releases.size + 1) + '/assets{?name,label}',
        assets: [],
      }
      state.releases.set(body.tag_name, rel)
      return jsonResponse(rel, 201)
    }
    if (method === 'POST' && url.startsWith('https://uploads.mock.local/')) {
      const u = new URL(url)
      const name = u.searchParams.get('name')
      const bytes = Buffer.isBuffer(init.body) ? init.body : Buffer.from(init.body)
      const relKey = state.releases.size > 0 ? Array.from(state.releases.keys()).pop() : ''
      const rel = state.releases.get(relKey)
      assert.ok(rel, 'upload happened after a release was created')
      const browserUrl = 'https://github.com/' + repo + '/releases/download/' + rel.tag_name + '/' + name
      const asset = { name, size: bytes.length, browser_download_url: browserUrl }
      rel.assets = rel.assets.filter(a => a.name !== name).concat([asset])
      state.assetsByUrl.set(browserUrl, bytes)
      return jsonResponse(asset, 201)
    }
    return jsonResponse({ message: 'Not Found' }, 404)
  }

  const marketFetch = async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase()
    const rawPrefix = 'https://raw.githubusercontent.com/' + repo + '/'
    if (url.startsWith(rawPrefix)) {
      if (state.rawBlocked) return jsonResponse({ message: 'raw.githubusercontent.com blocked' }, 503)
      const rest = url.slice(rawPrefix.length)
      const idx = rest.indexOf('/')
      const ref = rest.slice(0, idx)
      const relFile = rest.slice(idx + 1)
      if (relFile === 'market-index.json' && state.failRawIndex) return jsonResponse({ message: 'offline' }, 503)
      const r = runBin('git', ['--git-dir=' + barePath, 'show', 'refs/heads/' + ref + ':' + relFile], { cwd: workDir, allowFail: true })
      if (r.status !== 0) return jsonResponse({ message: 'Not Found' }, 404)
      return jsonResponse(String(r.stdout), 200)
    }
    const contentsPrefix = 'https://api.github.com/repos/' + repo + '/contents/'
    if (url.startsWith(contentsPrefix)) {
      const after = url.slice(contentsPrefix.length)
      const qIdx = after.indexOf('?')
      const relFile = decodeURIComponent(qIdx >= 0 ? after.slice(0, qIdx) : after)
      const refMatch = /[?&]ref=([^&]+)/.exec(qIdx >= 0 ? after.slice(qIdx) : '')
      const ref = refMatch ? decodeURIComponent(refMatch[1]) : branch
      if (relFile === 'market-index.json' && state.failRawIndex) return jsonResponse({ message: 'index disabled' }, 503)
      const r = runBin('git', ['--git-dir=' + barePath, 'show', 'refs/heads/' + ref + ':' + relFile], { cwd: workDir, allowFail: true })
      if (r.status !== 0) return jsonResponse({ message: 'Not Found' }, 404)
      return jsonResponse(String(r.stdout), 200)
    }
    if (url.startsWith('https://api.github.com/repos/' + repo + '/releases/tags/')) {
      const tag = decodeURIComponent(url.split('/releases/tags/')[1])
      if (state.failReleaseApi || !state.releases.has(tag)) return jsonResponse({ message: 'Not Found' }, 404)
      return jsonResponse(state.releases.get(tag), 200)
    }
    if (url.startsWith('https://api.github.com/repos/' + repo + '/commits/')) {
      const ref = decodeURIComponent(url.split('/commits/')[1])
      const sha = git(workDir, ['--git-dir=' + barePath, 'rev-parse', ref === branch ? 'refs/heads/' + branch : ref])
      const msg = git(workDir, ['log', '-1', '--pretty=%s', sha])
      return jsonResponse({ sha, commit: { message: msg, committer: { date: new Date().toISOString() } } }, 200)
    }
    const dlPrefix = 'https://github.com/' + repo + '/releases/download/'
    if (url.startsWith(dlPrefix)) {
      if (state.failAssetDownload || !state.assetsByUrl.has(url)) return bytesResponse(Buffer.from('not found'), 404)
      return bytesResponse(state.assetsByUrl.get(url), 200)
    }
    return jsonResponse({ message: 'unexpected url ' + url }, 404)
  }

  return { state, restFetch, marketFetch }
}

function createSimulatedUser({ label, profileDir, initialSpec, initialSourceDir, barePath, hmr, marketFetch, githubState, repo, gitBundleUpdate }) {
  fs.mkdirSync(profileDir, { recursive: true })
  const state = {
    label,
    installed: true,
    enabled: true,
    version: '',
    source: initialSpec,
    failPredicate: null,
    calls: [],
  }
  const manifestPath = path.join(profileDir, 'package.json')
  writeJson(manifestPath, { name: 'sim-profile-' + label, private: true, dependencies: { [PKG_NAME]: initialSpec } })
  const installedDir = path.join(profileDir, 'node_modules', PKG_NAME)

  const installNow = async (spec) => {
    const cleanSpec = String(spec).replace(/^dsh-confluence-hub@(?=git|http|link|file)/, '')
    if (/^(?:link|file):/i.test(cleanSpec)) {
      const target = cleanSpec.replace(/^(?:link|file):/i, '')
      const abs = path.isAbsolute(target) ? target : path.resolve(profileDir, target)
      copyDirFiltered(abs, installedDir)
      return 'link:' + abs
    }
    if (/^git(?:\+[a-z]+)?:\/\//i.test(cleanSpec)) {
      const m = /#([0-9a-f]{40})(?:&|$)/i.exec(cleanSpec)
      assert.ok(m, 'git spec must pin 40-hex commit: ' + cleanSpec)
      const pm = /[&#]path:\/?([^&]+)/.exec(cleanSpec)
      const sub = pm ? pm[1] : PKG_DIR
      extractGitSubdirAtCommit(barePath, m[1].toLowerCase(), sub, installedDir)
      return cleanSpec
    }
    if (/\.(?:tgz|tar\.gz)(?:#.*)?$/i.test(cleanSpec)) {
      let buf
      if (/^https?:\/\//i.test(cleanSpec)) {
        const resp = await marketFetch(cleanSpec, { method: 'GET' })
        if (!resp.ok) throw new Error('HTTP ' + resp.status + ' downloading ' + cleanSpec)
        buf = Buffer.from(await resp.arrayBuffer())
      } else {
        buf = fs.readFileSync(cleanSpec)
      }
      extractTarGzBuffer(buf, installedDir)
      return cleanSpec
    }
    throw new Error('unsupported install spec in mock: ' + spec)
  }

  const manager = {
    profile: { dir: profileDir },
    async listBundles() {
      if (!state.installed) return []
      const updateKind = pinnedOriginOf(state.source) ? (gitBundleUpdate !== false ? 'git' : undefined) : undefined
      return [{
        name: PKG_NAME,
        version: state.version,
        installed: true,
        enabled: state.enabled,
        removable: true,
        source: state.source,
        update: updateKind,
      }]
    },
    async removeBundle(name) {
      assert.equal(name, PKG_NAME)
      state.calls.push({ op: 'remove' })
      if (!state.installed) return { application: 'applied' }
      const manifest = readJson(manifestPath)
      delete manifest.dependencies[PKG_NAME]
      writeJson(manifestPath, manifest)
      fs.rmSync(installedDir, { recursive: true, force: true })
      state.installed = false
      return { application: 'applied' }
    },
    async installBundle(spec, opts = {}) {
      state.calls.push({ op: 'install', spec, options: opts })
      const prevInstalledDir = installedDir + '.prev-backup'
      fs.rmSync(prevInstalledDir, { recursive: true, force: true })
      if (!hmr && fs.existsSync(installedDir)) fs.cpSync(installedDir, prevInstalledDir, { recursive: true })

      const customFail = state.failPredicate ? state.failPredicate(String(spec)) : ''
      const doFail = (msg) => {
        if (!hmr && fs.existsSync(prevInstalledDir)) {
          fs.rmSync(installedDir, { recursive: true, force: true })
          fs.renameSync(prevInstalledDir, installedDir)
        }
        fs.rmSync(prevInstalledDir, { recursive: true, force: true })
        return { application: 'failed', stage: 'install', error: { code: 'sim-fail', message: msg, diagnostic: msg } }
      }

      try {
        if (customFail) return doFail(String(customFail))
        fs.rmSync(installedDir, { recursive: true, force: true })
        const recorded = await installNow(spec)
        const pj = readJson(path.join(installedDir, 'package.json'))
        if (opts.expected && opts.expected.version && pj.version !== opts.expected.version) {
          throw new Error('expected version ' + opts.expected.version + ' but package has ' + pj.version)
        }
        const manifest = readJson(manifestPath)
        manifest.dependencies = manifest.dependencies || {}
        manifest.dependencies[PKG_NAME] = recorded
        writeJson(manifestPath, manifest)
        state.installed = true
        state.enabled = opts.enabled !== false
        state.version = String(pj.version)
        state.source = recorded
        fs.rmSync(prevInstalledDir, { recursive: true, force: true })
        return { name: PKG_NAME, version: state.version, enabled: state.enabled, application: hmr ? 'applied' : 'restart-required' }
      } catch (e) {
        return doFail(String(e && e.message || e))
      }
    },
    async updateBundle(name, toVersion, opts = {}) {
      assert.equal(name, PKG_NAME)
      const spec = opts && opts.spec ? String(opts.spec) : ''
      state.calls.push({ op: 'updateBundle', name, toVersion, spec })
      if (!spec || pinnedOriginOf(spec) !== pinnedOriginOf(state.source)) {
        return { from: state.version, to: toVersion, step: 'check', result: { application: 'failed', stage: 'check', error: { code: 'origin-mismatch', message: 'origin mismatch' } } }
      }
      const fromV = state.version
      const ins = await manager.installBundle(spec, { saveExact: true, enabled: state.enabled, expected: { name, version: toVersion } })
      return { from: fromV, to: state.version, step: 'install', result: ins }
    },
  }

  // Initial materialization from initialSpec (link source dir or git spec or tgz)
  if (initialSourceDir) {
    copyDirFiltered(initialSourceDir, installedDir)
    state.version = readJson(path.join(installedDir, 'package.json')).version
    state.source = 'link:' + initialSourceDir
    writeJson(manifestPath, { name: 'sim-profile-' + label, private: true, dependencies: { [PKG_NAME]: initialSpec } })
  } else {
    // bootstrap synchronously via git archive / tgz bytes
  }

  const marketStore = { indexes: [{ url: 'https://example.com/existing-market.json', title: 'Existing' }], setCalls: [] }
  const pluginMarket = {
    listIndexes() { return marketStore.indexes.map(x => ({ ...x })) },
    async setIndexes(urls) {
      marketStore.setCalls.push(urls.slice())
      marketStore.indexes = urls.map(u => ({ url: u }))
    },
  }

  const su = new PluginSelfUpdater({
    packageName: PKG_NAME,
    repo,
    branch: 'main',
    packageDir: PKG_DIR,
    statePath: path.join(profileDir, 'plugin-self-update.json'),
    profileDir,
    hasHmr: () => hmr,
    getPluginManager: () => manager,
    getPluginMarket: () => pluginMarket,
    getLocalVersion: () => state.version,
    fetchImpl: marketFetch,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  })

  return { state, manager, pluginMarket, marketStore, su, manifestPath, installedDir }
}

async function bootstrapInitialInstall(user, initialSpec, barePath, initialTgzUrl) {
  // Reuse manager.installBundle with hmr-safe direct install when plugin not yet on disk.
  const res = await user.manager.installBundle(initialSpec, { saveExact: true, enabled: true })
  assert.ok(['applied', 'restart-required'].includes(res.application), 'initial install must succeed: ' + JSON.stringify(res))
  assert.ok(user.state.version, 'initial version recorded')
}

async function main() {
  const root = tempRoot()
  const repo = REPO_SLUG
  const barePath = path.join(root, 'origin.git')
  const workDir = path.join(root, 'work')
  fs.mkdirSync(workDir, { recursive: true })
  runBin('git', ['init', '--bare', barePath], { cwd: root })
  git(workDir, ['init', '-b', 'main'])
  git(workDir, ['config', 'user.name', 'Release Bot'])
  git(workDir, ['config', 'user.email', 'release@example.com'])
  git(workDir, ['config', 'commit.gpgsign', 'false'])
  git(workDir, ['config', 'tag.gpgsign', 'false'])
  git(workDir, ['remote', 'add', 'origin', barePath])

  // Legacy monorepo layout BEFORE rename
  const legacyDir = path.join(workDir, 'dsh-workbuddy-hub')
  fs.mkdirSync(path.join(legacyDir, 'lib'), { recursive: true })
  writeJson(path.join(legacyDir, 'package.json'), { name: PKG_NAME, version: '0.9.0', private: true, type: 'module' })
  fs.writeFileSync(path.join(legacyDir, 'lib', 'stale-legacy-only.mjs'), 'export const OLD = true\n')
  fs.mkdirSync(path.join(workDir, 'other-plugin'), { recursive: true })
  writeJson(path.join(workDir, 'other-plugin', 'package.json'), { name: 'other-plugin', version: '1.2.3' })
  fs.mkdirSync(path.join(workDir, 'releases'), { recursive: true })
  fs.writeFileSync(path.join(workDir, 'releases', 'other-plugin-1.2.3.zip'), Buffer.from('other-zip-bytes'))
  fs.writeFileSync(path.join(workDir, 'releases', 'SHA256SUMS.txt'), 'a'.repeat(64) + '  other-plugin-1.2.3.zip\n')
  fs.writeFileSync(path.join(workDir, 'README.md'), '# Plugins\n\n| 插件 | 版本 | 说明 |\n| --- | --- | --- |\n| dsh-workbuddy-hub | 0.9.0 | 汇流 |\n| other-plugin | 1.2.3 | 其他 |\n\n## 安装打包插件\n\n旧说明\n')
  git(workDir, ['add', '-A'])
  git(workDir, ['commit', '-m', 'initial monorepo'])
  git(workDir, ['push', '-u', 'origin', 'main'])
  fs.writeFileSync(path.join(workDir, 'USER_SCRATCH.txt'), 'do not commit me\n')

  // Dev source plugin (renamed name) prepared for v0.9.1
  const devSrc = path.join(root, 'dev-plugin')
  copyDirFiltered(PLUGIN_ROOT, devSrc)
  writeMarkerPlugin(devSrc, '0.9.1', 'marker-0.9.1')

  const gh = createMockGitHub({ repo, barePath, workDir, branch: 'main' })

  console.log('[1/8] Release v0.9.1 from legacy folder -> C1 + C2 push + GitHub Release + tag verification')
  const r1 = await runRelease({
    checkout: workDir,
    syncFrom: devSrc,
    version: '0.9.1',
    notes: '## 汇流中枢 v0.9.1\n- 支持面板一键更新与自动回滚\n- 支持官方插件市场索引',
    repo,
    token: 'tok_test_release',
    apiBase: 'https://api.mock.local',
    skipChecks: true,
  }, {
    createGithubRelease: (opts) => createGitHubRelease(opts, { fetchImpl: gh.restFetch }),
  })
  assert.equal(r1.ok, true)
  assert.equal(r1.pushed, true)
  assert.equal(r1.version, '0.9.1')
  assert.notEqual(r1.commit, r1.indexCommit)
  assert.match(r1.commit, /^[0-9a-f]{40}$/)

  // Verify remote git topology & content
  const remoteMain = git(workDir, ['--git-dir=' + barePath, 'rev-parse', 'refs/heads/main'])
  assert.equal(remoteMain, r1.indexCommit, 'remote main must be C2')
  const parentOfC2 = git(workDir, ['--git-dir=' + barePath, 'rev-parse', 'refs/heads/main~1'])
  assert.equal(parentOfC2, r1.commit, 'C2 parent must be C1')
  assert.equal(git(workDir, ['--git-dir=' + barePath, 'merge-base', '--is-ancestor', r1.commit, 'refs/heads/main']) || '', '', 'C1 ancestor of main')
  const tagRemote = git(workDir, ['ls-remote', barePath, 'refs/tags/confluence-hub-v0.9.1']).split(/\s+/)[0]
  assert.equal(tagRemote, r1.commit, 'remote tag confluence-hub-v0.9.1 must point to C1')

  const c1Files = git(workDir, ['--git-dir=' + barePath, 'ls-tree', '-r', '--name-only', r1.commit]).split(/\r?\n/)
  assert.ok(c1Files.includes('dsh-confluence-hub/package.json'))
  assert.ok(c1Files.includes('dsh-confluence-hub/client.js'))
  assert.ok(c1Files.includes('dsh-confluence-hub/lib/release-marker.mjs'))
  assert.ok(!c1Files.some(f => f.startsWith('dsh-workbuddy-hub/')), 'legacy folder removed in C1')
  assert.ok(!c1Files.includes('dsh-confluence-hub/lib/stale-legacy-only.mjs'), 'stale legacy file removed by mirror')
  assert.ok(!c1Files.includes('USER_SCRATCH.txt'), 'unrelated untracked file never committed')
  const c1Changed = git(workDir, ['--git-dir=' + barePath, 'diff-tree', '--no-commit-id', '--name-only', '-r', r1.commit]).split(/\r?\n/)
  assert.ok(!c1Changed.includes('market-index.json'), 'C1 must NOT touch market-index.json')
  const c2Changed = git(workDir, ['--git-dir=' + barePath, 'diff-tree', '--no-commit-id', '--name-only', '-r', r1.indexCommit]).split(/\r?\n/).filter(Boolean)
  assert.deepEqual(c2Changed, ['market-index.json'], 'C2 changes ONLY market-index.json')

  // Index committed at C2 & pushed matches expectations & hashes
  const indexPushed = JSON.parse(git(workDir, ['--git-dir=' + barePath, 'show', 'refs/heads/main:market-index.json']))
  assert.equal(indexPushed.format, 1)
  assert.ok(indexPushed.title && indexPushed.title.en)
  const entry = indexPushed.plugins.find(p => p.name === PKG_NAME)
  assert.ok(entry, 'index lists ' + PKG_NAME)
  const vTop = entry.versions[0]
  assert.equal(vTop.version, '0.9.1')
  assert.equal(vTop.source.type, 'git')
  assert.equal(vTop.source.commit, r1.commit)
  assert.equal(vTop.source.path, 'dsh-confluence-hub')
  assert.equal(Number.isInteger(vTop.publishTimestamp), true)
  assert.ok(vTop.publishTimestamp > 1000000000 && vTop.publishTimestamp < 1e11)

  const tgzAtC1 = git(workDir, ['--git-dir=' + barePath, 'show', r1.commit + ':releases/dsh-confluence-hub-0.9.1.tgz'], { binary: true })
  const zipAtC1 = git(workDir, ['--git-dir=' + barePath, 'show', r1.commit + ':releases/dsh-confluence-hub-0.9.1.zip'], { binary: true })
  const sums = git(workDir, ['--git-dir=' + barePath, 'show', r1.commit + ':releases/SHA256SUMS.txt'])
  assert.ok(sums.includes(sha256Hex(tgzAtC1) + '  dsh-confluence-hub-0.9.1.tgz'))
  assert.ok(sums.includes(sha256Hex(zipAtC1) + '  dsh-confluence-hub-0.9.1.zip'))
  assert.ok(sums.includes('other-plugin-1.2.3.zip'), 'other plugin sums preserved')
  const otherZip = git(workDir, ['--git-dir=' + barePath, 'show', r1.commit + ':releases/other-plugin-1.2.3.zip'])
  assert.equal(otherZip, 'other-zip-bytes')
  assert.ok(git(workDir, ['--git-dir=' + barePath, 'show', r1.commit + ':README.md']).includes('0.9.1'))
  assert.ok(c1Files.includes('.github/workflows/confluence-hub-release.yml'), 'workflow installed in monorepo')

  const rel1 = gh.state.releases.get('confluence-hub-v0.9.1')
  assert.ok(rel1)
  assert.equal(rel1.target_commitish, r1.commit)
  assert.deepEqual(rel1.assets.map(a => a.name).sort(), ['dsh-confluence-hub-0.9.1.tgz', 'dsh-confluence-hub-0.9.1.zip'])

  // Publish v0.9.2 too so we can test updates into BOTH 0.9.1 and 0.9.2
  writeMarkerPlugin(devSrc, '0.9.2', 'marker-0.9.2')
  assert.equal(computeReleaseVersion({ currentVersion: '0.9.2', latestPublishedVersion: '0.9.1', bump: 'auto', commitText: 'feat: x' }), '0.9.2')
  assert.equal(computeReleaseVersion({ currentVersion: '0.9.1', latestPublishedVersion: '0.9.1', bump: 'auto', commitText: 'fix: x' }), '0.9.2')
  assert.equal(computeReleaseVersion({ currentVersion: '0.9.2', latestPublishedVersion: '0.9.2', bump: 'patch' }), '0.9.3')
  assert.equal(computeReleaseVersion({ currentVersion: '0.9.2', latestPublishedVersion: '0.9.2', bump: 'auto', commitText: 'feat: x [minor]' }), '0.10.0')
  console.log('[2/8] Release v0.9.2 (bump auto respects manual version bump) -> index has both versions')
  const r2 = await runRelease({
    checkout: workDir,
    syncFrom: devSrc,
    bump: 'auto',
    repo,
    token: 'tok_test_release',
    apiBase: 'https://api.mock.local',
    skipChecks: true,
  }, {
    createGithubRelease: (opts) => createGitHubRelease(opts, { fetchImpl: gh.restFetch }),
  })
  assert.equal(r2.version, '0.9.2')
  const index2 = JSON.parse(git(workDir, ['--git-dir=' + barePath, 'show', 'refs/heads/main:market-index.json']))
  const entry2 = index2.plugins.find(p => p.name === PKG_NAME)
  assert.deepEqual(entry2.versions.slice(0, 2).map(v => v.version), ['0.9.2', '0.9.1'])
  assert.equal(entry2.versions[0].source.commit, r2.commit)
  assert.equal(entry2.versions[1].source.commit, r1.commit)

  // User A: link: local install at v0.9.1, HMR on -> sees v0.9.2, updates via tarball .tgz
  console.log('[3/8] User A (link: v0.9.1, HMR) checks index, sees v0.9.2 and updates via Release .tgz')
  const linkOldDir = path.join(root, 'userA-source')
  copyDirFiltered(devSrc, linkOldDir)
  writeMarkerPlugin(linkOldDir, '0.9.1', 'marker-0.9.1')
  const linkSpecA = 'link:' + linkOldDir
  const uA = createSimulatedUser({
    label: 'userA', profileDir: path.join(root, 'profileA'),
    initialSpec: linkSpecA, initialSourceDir: linkOldDir, barePath, hmr: true,
    marketFetch: gh.marketFetch, githubState: gh.state, repo,
  })
  await uA.su.statusAsync()
  const chkA = await uA.su.check({ force: true })
  assert.equal(chkA.ok, true)
  assert.equal(chkA.sourceMode, 'index')
  assert.equal(chkA.latestVersion, '0.9.2')
  assert.equal(chkA.commit, r2.commit)
  assert.equal(chkA.hasTarball, true)
  assert.ok(chkA.notes.length > 0)
  assert.equal(chkA.tarballUrl, 'https://github.com/' + repo + '/releases/download/confluence-hub-v0.9.2/dsh-confluence-hub-0.9.2.tgz')
  let stA = await uA.su.statusAsync()
  assert.equal(stA.currentVersion, '0.9.1')
  assert.equal(stA.updateAvailable, true)
  assert.equal(stA.versionNewer, true)
  assert.equal(stA.canMigrateSource, true)
  const preA = await uA.su.preflightInstall({ method: 'auto', allowSameVersion: false })
  assert.equal(preA.ok, true)
  assert.ok(preA.plan.steps[0].specKind === 'tarball', 'link user auto method prefers tarball asset')
  const doneA = await uA.su.runInstall(preA.plan)
  assert.equal(doneA.job.stage, 'done')
  assert.equal(doneA.job.ok, true)
  assert.equal(doneA.currentVersion, '0.9.2')
  assert.equal(uA.su.status().updateAvailable, false)
  const markerA = fs.readFileSync(path.join(uA.installedDir, 'lib', 'release-marker.mjs'), 'utf8')
  assert.ok(markerA.includes('marker-0.9.2'))
  assert.ok(readJson(uA.manifestPath).dependencies[PKG_NAME].endsWith('dsh-confluence-hub-0.9.2.tgz'), 'link user migrated to online tarball source')
  const refuseLatest = await uA.su.preflightInstall({ method: 'auto', allowSameVersion: false })
  assert.equal(refuseLatest.ok, false)

  // Market subscription preserves existing object-form entries
  const sub = await uA.su.subscribeOfficialMarket()
  assert.equal(sub.ok, true)
  assert.equal(sub.added, true)
  const idxAfterSub = uA.pluginMarket.listIndexes().map(x => x.url)
  assert.ok(idxAfterSub.includes('https://example.com/existing-market.json'), 'existing market indexes preserved')
  assert.ok(idxAfterSub.includes(uA.su.indexUrl))
  const sub2 = await uA.su.subscribeOfficialMarket()
  assert.equal(sub2.already, true)
  assert.equal(uA.marketStore.setCalls.length, 1, 'no duplicate setIndexes write')

  // User B: link: install where Release asset CDN download fails -> automatic fallback to pinned Git commit
  console.log('[4/8] User B (link: v0.9.1, HMR) tarball CDN download fails -> auto fallback to pinned git commit')
  const uB = createSimulatedUser({
    label: 'userB', profileDir: path.join(root, 'profileB'),
    initialSpec: linkSpecA, initialSourceDir: linkOldDir, barePath, hmr: true,
    marketFetch: gh.marketFetch, githubState: gh.state, repo,
  })
  // Simulate CDN asset failure AFTER check sees release (or probeHead failure -> hasTarball false -> git plan)
  gh.state.failAssetDownload = true
  await uB.su.check({ force: true })
  const preB = await uB.su.preflightInstall({ method: 'auto', allowSameVersion: false })
  assert.equal(preB.ok, true)
  const doneB = await uB.su.runInstall(preB.plan)
  gh.state.failAssetDownload = false
  assert.equal(doneB.job.stage, 'done', 'fallback to git must succeed when tarball CDN fails: ' + JSON.stringify(doneB.job))
  assert.equal(doneB.currentVersion, '0.9.2')
  assert.ok(fs.readFileSync(path.join(uB.installedDir, 'lib', 'release-marker.mjs'), 'utf8').includes('marker-0.9.2'))
  assert.ok(String(readJson(uB.manifestPath).dependencies[PKG_NAME]).includes(r2.commit), 'profile now pinned to release commit ' + r2.commit.slice(0, 8))

  // User C: pinned Git install at v0.9.1 -> native git updateBundle path to v0.9.2, same pinned origin
  console.log('[5/8] User C (pinned git #C1 of v0.9.1) updates via native pluginManager.updateBundle to v0.9.2 commit')
  const gitSpecC1 = 'git+https://github.com/' + repo + '.git#' + r1.commit + '&path:/' + PKG_DIR
  const uC = createSimulatedUser({
    label: 'userC', profileDir: path.join(root, 'profileC'),
    initialSpec: gitSpecC1, initialSourceDir: null, barePath, hmr: true,
    marketFetch: gh.marketFetch, githubState: gh.state, repo,
  })
  await bootstrapInitialInstall(uC, gitSpecC1, barePath)
  assert.equal(uC.state.version, '0.9.1')
  await uC.su.check({ force: true })
  const stC = await uC.su.statusAsync()
  assert.equal(stC.updateAvailable, true)
  assert.equal(stC.nativeUpdatable, true)
  const preC = await uC.su.preflightInstall({ method: 'auto', allowSameVersion: false })
  assert.equal(preC.ok, true)
  assert.equal(preC.plan.steps[0].kind, 'native-git', 'pinned git same origin uses native updateBundle first')
  const doneC = await uC.su.runInstall(preC.plan)
  assert.equal(doneC.job.stage, 'done')
  assert.equal(doneC.currentVersion, '0.9.2')
  assert.equal(uC.manager.state ? true : true, true)
  assert.ok(String(readJson(uC.manifestPath).dependencies[PKG_NAME]).includes(r2.commit), 'git user advanced to C1 of v0.9.2')
  assert.equal(doneC.job.attempts[0].status, 'succeeded')

  // Also verify commitNewer detection for git users: checkout older commit with SAME version (simulate by crafting lastCheck)
  uC.su.lastCheck = Object.assign({}, uC.su.lastCheck, { commit: r1.commit, latestVersion: '0.9.2' })
  // r2 version is 0.9.2 and uC is now 0.9.2 but pinned commit r2.commit -> setting commit r1 gives commitNewer
  assert.equal(uC.su.status().commitNewer, true)
  assert.equal(uC.su.status().updateAvailable, true)

  // User D: link: install, all online installs fail -> automatic rollback to original link: source
  console.log('[6/8] User D update fails on all online sources -> automatic rollback to original version and link: source')
  const uD = createSimulatedUser({
    label: 'userD', profileDir: path.join(root, 'profileD'),
    initialSpec: linkSpecA, initialSourceDir: linkOldDir, barePath, hmr: true,
    marketFetch: gh.marketFetch, githubState: gh.state, repo,
  })
  await uD.su.check({ force: true })
  uD.state.failPredicate = (spec) => (/^link:/i.test(String(spec)) ? '' : 'simulated network outage')
  const preD = await uD.su.preflightInstall({ method: 'auto', allowSameVersion: false })
  assert.equal(preD.ok, true)
  const doneD = await uD.su.runInstall(preD.plan)
  assert.equal(doneD.job.stage, 'failed')
  assert.equal(doneD.currentVersion, '0.9.1', 'rolled back to original installed version')
  assert.equal(readJson(uD.manifestPath).dependencies[PKG_NAME], linkSpecA, 'profile dependency restored to original link: spec')
  assert.ok(fs.existsSync(path.join(uD.installedDir, 'lib', 'release-marker.mjs')))
  assert.ok(fs.readFileSync(path.join(uD.installedDir, 'lib', 'release-marker.mjs'), 'utf8').includes('marker-0.9.1'))
  assert.ok(doneD.job.message.includes('已自动回滚'))
  assert.ok(doneD.job.attempts.length >= 2, 'multiple candidates attempted with rollback between them')

  // User E: non-HMR profile (restart-required on success, host-restored on failure, never removes running plugin)
  console.log('[7/8] User E (non-HMR link:) non-HMR install path & failure restore + index fallback when market-index missing')
  const uE = createSimulatedUser({
    label: 'userE', profileDir: path.join(root, 'profileE'),
    initialSpec: linkSpecA, initialSourceDir: linkOldDir, barePath, hmr: false,
    marketFetch: gh.marketFetch, githubState: gh.state, repo,
  })
  await uE.su.check({ force: true })
  uE.state.failPredicate = () => 'non-HMR simulated failure'
  const preE1 = await uE.su.preflightInstall({ method: 'auto', allowSameVersion: false })
  assert.equal(preE1.ok, true)
  const doneE1 = await uE.su.runInstall(preE1.plan)
  assert.equal(doneE1.job.stage, 'failed')
  assert.equal(doneE1.job.restored, true)
  assert.equal(doneE1.currentVersion, '0.9.1')
  assert.ok(!uE.state.calls.some(c => c.op === 'remove'), 'non-HMR flow never calls removeBundle')

  // Fallback: raw package.json when market-index.json is unavailable
  gh.state.failRawIndex = true
  await uE.su.check({ force: true })
  assert.equal(uE.su.lastCheck.ok, true)
  assert.equal(uE.su.lastCheck.sourceMode, 'raw-package-json')
  assert.equal(uE.su.lastCheck.latestVersion, '0.9.2')
  gh.state.failRawIndex = false

  // User F: raw.githubusercontent.com completely blocked (common in restricted networks) — GitHub API contents fallback discovers update & .tgz updates work
  console.log('[8/8] User F (link:, raw.githubusercontent.com blocked) GitHub API contents discovery + .tgz self-update')
  const uF = createSimulatedUser({
    label: 'userF', profileDir: path.join(root, 'profileF'),
    initialSpec: linkSpecA, initialSourceDir: linkOldDir, barePath, hmr: true,
    marketFetch: gh.marketFetch, githubState: gh.state, repo,
  })
  gh.state.rawBlocked = true
  try {
    await uF.su.check({ force: true })
    assert.equal(uF.su.lastCheck.ok, true, 'discovery must succeed even with raw.githubusercontent.com blocked: ' + JSON.stringify(uF.su.lastCheck))
    assert.equal(uF.su.lastCheck.sourceMode, 'github-api-index')
    assert.equal(uF.su.lastCheck.latestVersion, '0.9.2')
    const preF = await uF.su.preflightInstall({ method: 'auto', allowSameVersion: false })
    assert.equal(preF.ok, true, 'install preflight must succeed when only raw domain is blocked: ' + JSON.stringify(preF))
    const doneF = await uF.su.runInstall(preF.plan)
    assert.equal(doneF.job.stage, 'done', 'install must succeed via release .tgz on github.com: ' + JSON.stringify(doneF.job))
    assert.equal(doneF.currentVersion, '0.9.2')
    assert.ok(String(readJson(uF.manifestPath).dependencies[PKG_NAME]).includes('.tgz'), 'link: migrated to .tgz URL')
  } finally {
    gh.state.rawBlocked = false
  }

  fs.rmSync(root, { recursive: true, force: true })
  console.log('RELEASE PIPELINE E2E PASSED (release C1/C2 + tag + assets + SHA256SUMS + tarball/git install + native git update + HMR rollback + non-HMR + market index + package.json fallback + raw-domain-blocked API fallback)')
}

main().catch(err => {
  console.error(err && err.stack || err)
  process.exit(1)
})

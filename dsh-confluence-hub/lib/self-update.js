// dsh-confluence-hub — self-update discovery and installation for the plugin itself.
//
// Scope: this module updates ONLY the DSH plugin package (dsh-confluence-hub), never
// the Python workbuddy2api-hub gateway (that is lib/updates.js). It supports all
// three ways people install a DSH plugin from GitHub:
//   1. Discover-tab / commit-pinned git install -> native manager.updateBundle
//      (keeps the profile on a pinned git source that DSH knows how to update).
//   2. Local directory (link:) / ZIP / Release .tgz install -> transactional
//      removeBundle + installBundle with automatic rollback to the previous spec.
//   3. Non-HMR profiles -> direct installBundle replacement (mirrors DSH updateBundle
//      non-HMR flow) reporting restart-required.
//
// Account data, tokens and settings never live inside the package directory: they
// live under DSH_HOME (~/.dsh/workbuddy-hub, codearts-hub-*, channel-pack, ...), so
// replacing the package leaves every login and setting untouched.
//
// IMPORTANT: removing an enabled plugin under HMR disposes OUR OWN Cordis fiber.
// Everything needed after removeBundle starts must therefore be captured up front
// as plain values or bound methods on host-owned services (pluginManager belongs to
// a host plugin and survives our disposal). Never dereference ctx inside runInstall.

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const PLUGIN_UPDATE_DEFAULTS = Object.freeze({
  packageName: 'dsh-confluence-hub',
  repo: 'scyolo/Plugins',
  branch: 'main',
  packageDir: 'dsh-confluence-hub',
  indexPath: 'market-index.json',
  releaseTagPrefix: 'confluence-hub-v',
  checkIntervalMs: 6 * 60 * 60 * 1000,
  checkDelayMs: 25 * 1000,
})

export const SELF_UPDATE_STATE_FILE = 'plugin-self-update.json'

const ACTIVE_STAGES = new Set(['queued', 'removing', 'installing', 'restoring'])
const SUCCESS_APPLICATIONS = new Set(['applied', 'restart-required', 'overridden'])

// Git spec recognition and pinned-origin key mirror @deepseek-ai/dsh-plugin-manager
// install-spec.js so we decide whether native updateBundle applies without needing
// to resolve a package that lives in the host installation rather than the profile.
const GIT_SHORTHAND = /^(?:github|gitlab|bitbucket|gist):/i
const GIT_URL = /^git(?:\+[a-z]+)?:\/\/|^git@[^:]+:/i
const HOSTED_REPOSITORY_URL = /^https?:\/\/[^/]+\/[^/]+\/[^/#]+(?:\.git)?(?:#.*)?$/i
const TARBALL_SPEC = /\.(?:tgz|tar\.gz)(?:#.*)?$/i
// Mirrors NON_REGISTRY_VALUE in @deepseek-ai/dsh-plugin-manager.
const NON_REGISTRY_VALUE = /^(?!(?:npm|jsr|workspace|catalog):)[a-z][a-z0-9+.-]*:|^[^@/:\s]+@[^:/\s]+:/i
const FULL_COMMIT = /^[0-9a-f]{40}$/i
const GIT_SHORTHAND_HOSTS = {
  github: 'github.com',
  gitlab: 'gitlab.com',
  bitbucket: 'bitbucket.org',
  gist: 'gist.github.com',
}

export function isGitSpec(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return false
  const spec = raw.trim()
  if (TARBALL_SPEC.test(spec)) return false
  if (/^(?:file|link):/i.test(spec)) return false
  return GIT_SHORTHAND.test(spec) || GIT_URL.test(spec) || HOSTED_REPOSITORY_URL.test(spec)
}

export function pinnedGitOriginOf(raw) {
  if (!isGitSpec(raw)) return undefined
  const spec = raw.trim()
  const hash = spec.indexOf('#')
  if (hash === -1) return undefined
  const parameters = spec.slice(hash + 1).split('&')
  const paths = parameters.filter(part => part.startsWith('path:'))
  const others = parameters.filter(part => !part.startsWith('path:'))
  if (paths.length > 1 || others.length !== 1 || !FULL_COMMIT.test(others.join(''))) return undefined
  const subdir = (paths[0]?.slice(5) ?? '').replace(/^\/+|\/+$/g, '')
  const head = spec.slice(0, hash)
    .replace(/^(github|gitlab|bitbucket|gist):/i, (_p, s) => `${GIT_SHORTHAND_HOSTS[s.toLowerCase()]}/`)
    .replace(/^git\+/i, '')
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^[^@/]+@/, '')
    .replace(/^([^/:]+):(?!\d)/, '$1/')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/^[^/]+/, host => host.toLowerCase())
  return `${head}#${subdir}`
}

export function parseSemver(value) {
  if (typeof value !== 'string') return null
  const text = value.trim().replace(/^v/i, '')
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text)
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split('.') : null,
  }
}

export function isValidSemver(value) {
  return parseSemver(value) !== null
}

export function compareVersions(a, b) {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) {
    if (pa && !pb) return 1
    if (!pa && pb) return -1
    return String(a || '').localeCompare(String(b || ''))
  }
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1
  }
  if (pa.pre === null && pb.pre === null) return 0
  if (pa.pre === null) return 1
  if (pb.pre === null) return -1
  const len = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < len; i += 1) {
    if (i >= pa.pre.length) return -1
    if (i >= pb.pre.length) return 1
    const x = pa.pre[i]
    const y = pb.pre[i]
    if (x === y) continue
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny) return Number(x) > Number(y) ? 1 : -1
    if (nx !== ny) return nx ? -1 : 1
    return x > y ? 1 : -1
  }
  return 0
}

function stripCredentials(url) {
  return String(url || '').replace(/^((?:git\+)?https?:\/\/)[^/]*@/i, '$1')
}

function safeErrorText(error) {
  if (!error) return ''
  if (typeof error === 'string') return error
  return String(error.message || error.diagnostic || error.code || error)
}

function extractManagementDiagnostic(result) {
  if (!result || typeof result !== 'object') return ''
  const parts = []
  const err = result.error
  if (err && typeof err === 'object') {
    if (err.code) parts.push(`code: ${err.code}`)
    if (err.diagnostic) parts.push(String(err.diagnostic))
    else if (err.message) parts.push(String(err.message))
  } else if (err) {
    parts.push(String(err))
  }
  if (result.diagnostic) parts.push(String(result.diagnostic))
  if (result.output) parts.push(String(result.output))
  if (result.stderr) parts.push(String(result.stderr))
  return parts.filter(Boolean).join('\n').slice(0, 6000)
}

export function describeInstallKind(spec) {
  const value = String(spec || '').trim()
  if (!value) return 'unknown'
  if (/^(?:link|file):/i.test(value) || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/')) {
    if (/\.(?:tgz|tar\.gz)$/i.test(value)) return 'tarball'
    return 'link'
  }
  if (TARBALL_SPEC.test(value) && /^https?:\/\//i.test(value)) return 'tarball'
  if (isGitSpec(value)) return 'git'
  return 'registry'
}

export function classifySourceLabel(kind, source) {
  const value = String(source || '').trim()
  if (kind === 'link') return '本地目录链接（开发/ZIP 解压安装）'
  if (kind === 'git') return pinnedGitOriginOf(value) ? 'Git 固定提交安装（支持官方一键更新）' : 'Git 分支安装'
  if (kind === 'tarball') return /^https?:/i.test(value) ? 'GitHub 安装包（.tgz）' : '本地安装包（.tgz）'
  if (kind === 'registry') return 'npm 仓库源'
  return '未知安装方式'
}

function normalizeIndexUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '').toLowerCase()
}

export class PluginSelfUpdater {
  constructor(options = {}) {
    const d = PLUGIN_UPDATE_DEFAULTS
    this.packageName = options.packageName || d.packageName
    this.repo = options.repo || d.repo
    this.branch = options.branch || d.branch
    this.packageDir = options.packageDir || d.packageDir
    this.indexPath = options.indexPath || d.indexPath
    this.indexUrl = options.indexUrl || `https://raw.githubusercontent.com/${this.repo}/${this.branch}/${this.indexPath}`
    this.releaseTagPrefix = options.releaseTagPrefix || d.releaseTagPrefix
    this.checkIntervalMs = options.checkIntervalMs || d.checkIntervalMs
    this.checkDelayMs = options.checkDelayMs === undefined ? d.checkDelayMs : options.checkDelayMs
    this.statePath = options.statePath || ''
    this.getLocalVersion = typeof options.getLocalVersion === 'function' ? options.getLocalVersion : () => '0.0.0'
    this.getPluginManager = typeof options.getPluginManager === 'function' ? options.getPluginManager : () => undefined
    this.getPluginMarket = typeof options.getPluginMarket === 'function' ? options.getPluginMarket : () => undefined
    this.hasHmr = typeof options.hasHmr === 'function' ? options.hasHmr : () => false
    this.fetchImpl = options.fetchImpl || ((url, init) => globalThis.fetch(url, init))
    this.log = options.logger || {}
    this.profileDirOverride = options.profileDir || ''

    this.autoCheck = true
    this.lastCheck = null
    this.job = null
    this.checkPromise = null
    this.bundleCache = undefined
    this.marketSubscribedCache = undefined
    this.marketCheckedAt = 0
    this.timers = new Set()
    this.started = false
    this.gitPathCache = undefined

    this.loadState()
  }

  safeLog(level, message) {
    try {
      const fn = this.log && this.log[level]
      if (typeof fn === 'function') fn.call(this.log, message)
    } catch {
      // Logging must never abort an update, especially after our fiber unloads.
    }
  }

  loadState() {
    if (!this.statePath) return
    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, 'utf8'))
      if (raw && typeof raw === 'object') {
        this.autoCheck = raw.autoCheck !== false
        if (raw.lastCheck && typeof raw.lastCheck === 'object') this.lastCheck = raw.lastCheck
        if (raw.job && typeof raw.job === 'object') this.job = raw.job
      }
    } catch {
      // Missing or corrupt state file simply means defaults.
    }
  }

  saveState() {
    if (!this.statePath) return
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true })
      const payload = JSON.stringify({
        version: 1,
        autoCheck: this.autoCheck !== false,
        lastCheck: this.lastCheck || null,
        job: this.job || null,
      }, null, 2)
      const tmp = `${this.statePath}.tmp-${process.pid}`
      fs.writeFileSync(tmp, payload, 'utf8')
      fs.renameSync(tmp, this.statePath)
    } catch (error) {
      this.safeLog('warn', `plugin self-update: failed to persist state: ${safeErrorText(error)}`)
    }
  }

  touchJob(patch) {
    if (!this.job) return
    Object.assign(this.job, patch, { updatedAt: Date.now(), heartbeatAt: Date.now() })
    this.saveState()
  }

  jobActive() {
    return Boolean(this.job && ACTIVE_STAGES.has(this.job.stage))
  }

  rawBaseUrl() {
    return `https://raw.githubusercontent.com/${this.repo}/${this.branch}`
  }

  // GitHub API contents endpoint returning raw file bytes: useful where raw.githubusercontent.com
  // is unreachable (common on some networks) while api.github.com works.
  apiContentsRawUrl(relPath) {
    const clean = String(relPath || '').split('/').filter(Boolean).map(encodeURIComponent).join('/')
    return `https://api.github.com/repos/${this.repo}/contents/${clean}?ref=${encodeURIComponent(this.branch)}`
  }

  repoUrl() {
    return `https://github.com/${this.repo}`
  }

  releaseTag(version) {
    return `${this.releaseTagPrefix}${version}`
  }

  releaseUrl(version) {
    return `${this.repoUrl()}/releases/tag/${this.releaseTag(version)}`
  }

  tarballUrl(version) {
    return `${this.repoUrl()}/releases/download/${this.releaseTag(version)}/${this.packageName}-${version}.tgz`
  }

  gitSpecFor(commit) {
    if (!FULL_COMMIT.test(String(commit || ''))) return ''
    return `git+https://github.com/${this.repo}.git#${String(commit).toLowerCase()}&path:/${this.packageDir}`
  }

  resolveProfileDir() {
    if (this.profileDirOverride) return this.profileDirOverride
    try {
      const manager = this.getPluginManager()
      const dir = manager && manager.profile && manager.profile.dir
      if (typeof dir === 'string' && dir) return dir
    } catch { /* disposed or unavailable */ }
    return ''
  }

  readProfileDependency() {
    const dir = this.resolveProfileDir()
    if (!dir) return ''
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
      const value = manifest && manifest.dependencies && manifest.dependencies[this.packageName]
      return typeof value === 'string' ? value : ''
    } catch {
      return ''
    }
  }

  profileDependencyToSpec(recorded) {
    const dir = this.resolveProfileDir()
    const raw = String(recorded || '').trim()
    if (!raw) return ''
    // listBundles() error rows may wrap source as "<pkg>@<spec>"; unwrap non-registry specs.
    const ownPrefix = `${this.packageName}@`
    if (raw.startsWith(ownPrefix) && NON_REGISTRY_VALUE.test(raw.slice(ownPrefix.length))) {
      return this.profileDependencyToSpec(raw.slice(ownPrefix.length))
    }
    const linkMatch = /^(?:link|file):(.*)$/i.exec(raw)
    if (linkMatch) {
      const target = linkMatch[1]
      if (dir && !path.isAbsolute(target)) return `link:${path.resolve(dir, target)}`
      return raw
    }
    if (NON_REGISTRY_VALUE.test(raw)) return stripCredentials(raw)
    if (raw.startsWith(`${this.packageName}@`)) return raw
    return `${this.packageName}@${raw}`
  }

  previousSpecFromProfile(bundle) {
    const recorded = this.readProfileDependency()
    const fromRecorded = this.profileDependencyToSpec(recorded)
    if (fromRecorded) return fromRecorded
    if (bundle && typeof bundle.source === 'string' && bundle.source) return bundle.source
    return ''
  }

  readInstalledPackageJsonVersion() {
    const dir = this.resolveProfileDir()
    if (dir) {
      try {
        const manifestPath = path.join(dir, 'node_modules', this.packageName, 'package.json')
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
        if (manifest && typeof manifest.version === 'string' && manifest.version) return manifest.version
      } catch { /* fall through */ }
    }
    try {
      return String(this.getLocalVersion() || '').trim()
    } catch {
      return ''
    }
  }

  async readBundleInfo() {
    try {
      const manager = this.getPluginManager()
      if (!manager || typeof manager.listBundles !== 'function') return undefined
      const list = await manager.listBundles({ names: [this.packageName] })
      const bundle = Array.isArray(list) ? list.find(item => item && item.name === this.packageName) : undefined
      this.bundleCache = bundle || null
      return bundle
    } catch (error) {
      this.safeLog('warn', `plugin self-update: listBundles failed: ${safeErrorText(error)}`)
      return this.bundleCache
    }
  }

  localInstallSnapshot() {
    const recorded = this.readProfileDependency()
    const source = recorded ? this.profileDependencyToSpec(recorded) : String((this.bundleCache && this.bundleCache.source) || '')
    const kind = describeInstallKind(source || recorded)
    const bundle = this.bundleCache
    const currentVersion = this.readInstalledPackageJsonVersion()
    const shaMatch = /#([0-9a-f]{40})(?:&|$)/i.exec(source)
    return {
      currentVersion,
      recorded,
      source,
      kind,
      sourceLabel: classifySourceLabel(kind, source),
      commit: shaMatch ? shaMatch[1].toLowerCase() : '',
      bundleUpdate: bundle && bundle.update ? String(bundle.update) : null,
      installed: bundle ? Boolean(bundle.installed) : Boolean(recorded),
      enabled: bundle ? bundle.enabled !== false : true,
      removable: bundle ? bundle.removable !== false : true,
    }
  }

  status() {
    const local = this.localInstallSnapshot()
    const lc = this.lastCheck
    const versionNewer = lc && lc.ok && isValidSemver(lc.latestVersion) && isValidSemver(local.currentVersion)
      ? compareVersions(lc.latestVersion, local.currentVersion) > 0
      : false
    const commitNewer = Boolean(
      lc && lc.ok && !versionNewer && local.commit && FULL_COMMIT.test(lc.commit || '')
      && local.commit !== String(lc.commit).toLowerCase()
      && isValidSemver(lc.latestVersion) && isValidSemver(local.currentVersion)
      && compareVersions(lc.latestVersion, local.currentVersion) === 0
      && local.kind === 'git',
    )
    const market = this.marketSnapshot()
    const job = this.job ? { ...this.job, active: ACTIVE_STAGES.has(this.job.stage) } : null
    const updateAvailable = Boolean(versionNewer || commitNewer)
    return {
      ok: true,
      packageName: this.packageName,
      repo: this.repo,
      packageDir: this.packageDir,
      indexUrl: this.indexUrl,
      releaseUrlBase: `${this.repoUrl()}/releases`,
      currentVersion: local.currentVersion,
      installKind: local.kind,
      installLabel: local.sourceLabel,
      source: stripCredentials(local.source),
      sourceCommit: local.commit,
      bundleUpdate: local.bundleUpdate,
      nativeUpdatable: local.bundleUpdate === 'git' || local.bundleUpdate === 'registry'
        || Boolean(local.kind === 'git' && lc && lc.commit && pinnedGitOriginOf(local.source) === pinnedGitOriginOf(this.gitSpecFor(lc.commit))),
      installed: local.installed,
      removable: local.removable,
      autoCheck: this.autoCheck !== false,
      checking: Boolean(this.checkPromise),
      updateAvailable,
      versionNewer: Boolean(versionNewer),
      commitNewer,
      canMigrateSource: local.kind === 'link' && local.installed,
      latestVersion: lc && lc.ok ? lc.latestVersion : '',
      lastCheck: lc || null,
      job,
      jobActive: this.jobActive(),
      market,
    }
  }

  async statusAsync() {
    await this.readBundleInfo()
    if (this.marketSubscribedCache === undefined || Date.now() - (this.marketCheckedAt || 0) > 30000) {
      this.checkOfficialSubscribed()
    }
    return this.status()
  }

  marketSnapshot() {
    const market = (() => { try { return this.getPluginMarket() } catch { return undefined } })()
    const available = Boolean(market && typeof market.listIndexes === 'function' && typeof market.setIndexes === 'function')
    return {
      available,
      officialSubscribed: Boolean(this.marketSubscribedCache),
      indexUrl: this.indexUrl,
      installSpec: this.gitSpecFor(this.lastCheck && this.lastCheck.commit) || `${this.repoUrl()}/tree/${this.branch}/${this.packageDir}`,
    }
  }

  checkOfficialSubscribed() {
    try {
      const market = this.getPluginMarket()
      if (!market || typeof market.listIndexes !== 'function') {
        this.marketSubscribedCache = false
        this.marketCheckedAt = Date.now()
        return false
      }
      const indexes = market.listIndexes()
      const list = Array.isArray(indexes) ? indexes : []
      const wanted = normalizeIndexUrl(this.indexUrl)
      this.marketSubscribedCache = list.some((item) => {
        const url = typeof item === 'string' ? item : (item && typeof item.url === 'string' ? item.url : '')
        return url && normalizeIndexUrl(url) === wanted
      })
    } catch {
      this.marketSubscribedCache = false
    }
    this.marketCheckedAt = Date.now()
    return this.marketSubscribedCache
  }

  async subscribeOfficialMarket() {
    try {
      const market = this.getPluginMarket()
      if (!market || typeof market.listIndexes !== 'function' || typeof market.setIndexes !== 'function') {
        return { ok: false, error: '当前 DSH 未提供官方插件市场索引服务（pluginMarket），可直接使用本页的「一键更新」，效果相同。' }
      }
      // pluginMarket.listIndexes() returns [{ url, title?, error? }] objects on DSH 0.4+
      // (older mocks may return strings). Preserve every existing entry when appending ours.
      const current = market.listIndexes()
      const urls = Array.isArray(current)
        ? current
          .map(item => (typeof item === 'string' ? item : (item && typeof item.url === 'string' ? item.url : '')))
          .filter(item => typeof item === 'string' && item.trim())
        : []
      const wanted = normalizeIndexUrl(this.indexUrl)
      if (urls.some(item => normalizeIndexUrl(item) === wanted)) {
        this.marketSubscribedCache = true
        this.marketCheckedAt = Date.now()
        return { ok: true, already: true, added: false, indexes: urls }
      }
      await market.setIndexes([...urls, this.indexUrl])
      this.checkOfficialSubscribed()
      if (!this.marketSubscribedCache) {
        return { ok: false, error: '索引写入后未在列表中确认，请前往「设置 → 插件 → 发现」手动添加索引 URL。' }
      }
      return { ok: true, already: false, added: true, indexes: market.listIndexes() }
    } catch (error) {
      return { ok: false, error: safeErrorText(error) || '订阅官方索引失败' }
    }
  }

  setPreferences(patch = {}) {
    if (patch.autoCheck !== undefined) this.autoCheck = patch.autoCheck === true
    this.saveState()
    return this.status()
  }

  async fetchJson(url, timeoutMs = 12000, extraHeaders) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    if (timer.unref) timer.unref()
    try {
      const res = await this.fetchImpl(url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          accept: 'application/json, */*',
          'cache-control': 'no-cache',
          'user-agent': `${this.packageName}-self-update`,
          ...(extraHeaders || {}),
        },
      })
      if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'no-response'}`)
      return await res.json()
    } finally {
      clearTimeout(timer)
    }
  }

  async probeHead(url, timeoutMs = 9000) {
    if (!url) return false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    if (timer.unref) timer.unref()
    try {
      const res = await this.fetchImpl(url, {
        method: 'HEAD',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'user-agent': `${this.packageName}-self-update` },
      })
      return Boolean(res && (res.ok || (res.status >= 200 && res.status < 400)))
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  findGitExecutable() {
    if (this.gitPathCache !== undefined) return this.gitPathCache
    const exe = process.platform === 'win32' ? 'git.exe' : 'git'
    const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean)
    for (const dir of dirs) {
      const candidate = path.join(dir.replace(/^"|"$/g, ''), exe)
      try { if (fs.existsSync(candidate)) { this.gitPathCache = candidate; return candidate } } catch {}
    }
    if (process.platform === 'win32') {
      const extra = [
        process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Git', 'cmd', 'git.exe') : '',
        process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'Git', 'cmd', 'git.exe') : '',
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'cmd', 'git.exe') : '',
        'C:\\Program Files\\Git\\cmd\\git.exe',
        'D:\\Git\\cmd\\git.exe',
      ].filter(Boolean)
      for (const candidate of extra) {
        try { if (fs.existsSync(candidate)) { this.gitPathCache = candidate; return candidate } } catch {}
      }
    }
    this.gitPathCache = null
    return null
  }

  ensureGitOnPath() {
    const gitExe = this.findGitExecutable()
    if (!gitExe) return { found: false, gitPath: '', addedToPath: false }
    const gitDir = path.dirname(gitExe)
    const entries = String(process.env.PATH || '').split(path.delimiter).filter(Boolean)
    const norm = p => process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p)
    const present = entries.some(entry => {
      try { return norm(entry) === norm(gitDir) } catch { return false }
    })
    if (!present) {
      process.env.PATH = gitDir + path.delimiter + String(process.env.PATH || '')
    }
    return { found: true, gitPath: gitExe, addedToPath: !present }
  }

  async resolveBranchCommitViaGit() {
    const git = this.ensureGitOnPath()
    if (!git.found) return ''
    try {
      const { stdout } = await execFileAsync(
        git.gitPath,
        ['ls-remote', `${this.repoUrl()}.git`, `refs/heads/${this.branch}`],
        { timeout: 15000, windowsHide: true, maxBuffer: 1024 * 1024 },
      )
      const first = String(stdout || '').split(/\r?\n/)[0] || ''
      const sha = first.split(/\s+/)[0] || ''
      return FULL_COMMIT.test(sha) ? sha.toLowerCase() : ''
    } catch {
      return ''
    }
  }

  async check(options = {}) {
    const force = options.force === true
    if (this.checkPromise) return this.checkPromise
    if (!force && this.lastCheck && this.lastCheck.ok && Date.now() - Number(this.lastCheck.checkedAtMs || 0) < 60 * 1000) {
      return this.lastCheck
    }
    this.checkPromise = this.performCheck()
      .catch(error => ({ ok: false, error: safeErrorText(error) }))
      .finally(() => { this.checkPromise = null })
    return this.checkPromise
  }

  async performCheck() {
    const checkedAt = Date.now()
    const apiHeaders = { accept: 'application/vnd.github+json' }
    let latest = null
    let sourceMode = 'index'
    let indexError = ''

    const pickFromIndexDoc = (doc) => {
      const plugins = doc && Array.isArray(doc.plugins) ? doc.plugins : []
      const entry = plugins.find(item => item && item.name === this.packageName)
      const versions = entry && Array.isArray(entry.versions) ? entry.versions.slice() : []
      const valid = versions.filter(item => item && isValidSemver(item.version) && item.source && FULL_COMMIT.test(String(item.source.commit || '')))
      valid.sort((a, b) => compareVersions(b.version, a.version))
      if (valid.length > 0) {
        const top = valid[0]
        return {
          latest: {
            version: String(top.version),
            commit: String(top.source.commit).toLowerCase(),
            publishTimestamp: Number(top.publishTimestamp) > 0 ? Number(top.publishTimestamp) * 1000 : 0,
            sourceUrl: String(top.source.url || this.repoUrl()),
            path: String(top.source.path || this.packageDir),
          },
          error: '',
        }
      }
      return { latest: null, error: entry ? '索引中暂无有效版本记录' : `索引中尚未收录 ${this.packageName}` }
    }

    // 1. Primary: raw market-index.json on raw.githubusercontent.com.
    try {
      const picked = pickFromIndexDoc(await this.fetchJson(this.indexUrl, 12000, { accept: 'application/json, */*' }))
      latest = picked.latest
      indexError = picked.error
    } catch (error) {
      indexError = safeErrorText(error)
    }

    // 2. Fallback: GitHub API contents endpoint for market-index.json (works when raw domain is blocked).
    if (!latest) {
      try {
        const picked = pickFromIndexDoc(await this.fetchJson(this.apiContentsRawUrl(this.indexPath), 12000, Object.assign({}, apiHeaders, { accept: 'application/vnd.github.raw+json' })))
        if (picked.latest) {
          latest = picked.latest
          sourceMode = 'github-api-index'
        } else if (!indexError) {
          indexError = picked.error
        }
      } catch { /* optional fallback; keep primary indexError for diagnostics */ }
    }

    // 3. Last resort: package.json on branch (raw domain first, then API contents) + branch commit SHA.
    if (!latest) {
      const rawPkgUrl = `${this.rawBaseUrl()}/${this.packageDir}/package.json`
      const apiPkgUrl = this.apiContentsRawUrl(`${this.packageDir}/package.json`)
      let pkg = null
      let pkgViaApi = false
      let pkgError = ''
      try {
        pkg = await this.fetchJson(rawPkgUrl, 10000)
      } catch (error) {
        pkgError = safeErrorText(error)
      }
      if (!pkg) {
        try {
          pkg = await this.fetchJson(apiPkgUrl, 10000, Object.assign({}, apiHeaders, { accept: 'application/vnd.github.raw+json' }))
          pkgViaApi = Boolean(pkg)
        } catch (error) {
          pkgError = pkgError ? `${pkgError}；API ${safeErrorText(error)}` : safeErrorText(error)
        }
      }
      const version = pkg && typeof pkg.version === 'string' ? pkg.version.trim() : ''
      if (isValidSemver(version)) {
        sourceMode = pkgViaApi ? 'api-package-json' : 'raw-package-json'
        let commit = await this.resolveBranchCommitViaGit()
        if (!commit) {
          try {
            const c = await this.fetchJson(`https://api.github.com/repos/${this.repo}/commits/${encodeURIComponent(this.branch)}`, 10000, apiHeaders)
            if (c && FULL_COMMIT.test(String(c.sha || ''))) commit = String(c.sha).toLowerCase()
          } catch { /* optional */ }
        }
        latest = { version, commit, publishTimestamp: 0, sourceUrl: this.repoUrl(), path: this.packageDir }
      } else {
        const detail = pkgError || (pkg ? '远端 package.json 版本号无效' : '未知错误')
        const idxTrim = String(indexError || '').trim()
        const detTrim = String(detail || '').trim()
        let summaryText = ''
        if (idxTrim.includes('404') && detTrim.includes('404')) {
          summaryText = `GitHub 仓库 ${this.repo}（分支 ${this.branch}）中还没有 ${this.indexPath} 或 ${this.packageDir}/package.json（HTTP 404，通常表示远端尚未发布该插件索引）`
        } else {
          const pieces = []
          for (const piece of [idxTrim, detTrim]) {
            if (!piece) continue
            if (pieces.some(prev => prev === piece || prev.includes(piece))) continue
            pieces.push(piece)
          }
          summaryText = pieces.join('；') || '无法连接 GitHub，请检查网络后重试'
        }
        const record = {
          ok: false,
          checkedAtMs: checkedAt,
          checkedAt: new Date(checkedAt).toISOString(),
          error: `检查插件更新失败：${summaryText}`,
          indexUrl: this.indexUrl,
        }
        this.lastCheck = record
        this.saveState()
        return record
      }
    }

    const version = latest.version
    const tag = this.releaseTag(version)
    let tarballUrl = this.tarballUrl(version)
    let hasTarball = false
    let notes = ''
    let releaseUrl = this.releaseUrl(version)
    let publishedAt = latest.publishTimestamp ? new Date(latest.publishTimestamp).toISOString() : ''

    // Release API gives notes + authoritative asset URLs in one call when available.
    try {
      const rel = await this.fetchJson(`https://api.github.com/repos/${this.repo}/releases/tags/${encodeURIComponent(tag)}`, 9000, apiHeaders)
      if (rel && typeof rel === 'object') {
        if (typeof rel.body === 'string' && rel.body.trim()) notes = rel.body.trim().slice(0, 12000)
        if (rel.html_url) releaseUrl = String(rel.html_url)
        if (rel.published_at) publishedAt = String(rel.published_at)
        const assets = Array.isArray(rel.assets) ? rel.assets : []
        const exact = assets.find(a => a && a.name === `${this.packageName}-${version}.tgz`)
          || assets.find(a => a && /\.tgz$/i.test(String(a.name || '')))
        if (exact && exact.browser_download_url) {
          tarballUrl = String(exact.browser_download_url)
          hasTarball = true
        }
      }
    } catch {
      // Unauthenticated API may be rate-limited or release not created yet; fallback below.
    }

    if (!hasTarball) {
      hasTarball = await this.probeHead(tarballUrl, 9000)
    }

    if (!notes && latest.commit) {
      try {
        const c = await this.fetchJson(`https://api.github.com/repos/${this.repo}/commits/${latest.commit}`, 8000, apiHeaders)
        const msg = c && c.commit && typeof c.commit.message === 'string' ? c.commit.message.trim() : ''
        if (msg) notes = msg.slice(0, 8000)
        if (!publishedAt && c && c.commit && c.commit.committer && c.commit.committer.date) publishedAt = String(c.commit.committer.date)
      } catch { /* notes are optional */ }
    }
    if (!notes) notes = `汇流中枢 v${version}${latest.commit ? `（提交 ${latest.commit.slice(0, 8)}）` : ''}`

    const record = {
      ok: true,
      checkedAtMs: checkedAt,
      checkedAt: new Date(checkedAt).toISOString(),
      sourceMode,
      indexUrl: this.indexUrl,
      indexError: sourceMode !== 'index' ? indexError : undefined,
      latestVersion: version,
      commit: latest.commit || '',
      shortCommit: latest.commit ? latest.commit.slice(0, 8) : '',
      publishedAt,
      notes,
      releaseUrl,
      tarballUrl,
      hasTarball,
      gitSpec: this.gitSpecFor(latest.commit),
      sourceUrl: latest.sourceUrl,
      path: latest.path,
    }
    this.lastCheck = record
    await this.readBundleInfo()
    this.saveState()
    return record
  }

  /** Fast validation before launching the detached swap job. Never throws to route. */
  async preflightInstall(options = {}) {
    try {
      const method = ['auto', 'git', 'tarball'].includes(options.method) ? options.method : 'auto'
      const allowSameVersion = options.allowSameVersion === true
      if (this.jobActive()) {
        return { ok: false, started: false, code: 'job-running', error: '已有一个插件更新任务正在进行中，请稍候。', status: this.status() }
      }
      if (!this.lastCheck || !this.lastCheck.ok || Date.now() - Number(this.lastCheck.checkedAtMs || 0) > 5 * 60 * 1000) {
        await this.check({ force: true })
      }
      const lc = this.lastCheck
      if (!lc || !lc.ok || !isValidSemver(lc.latestVersion)) {
        return { ok: false, started: false, code: 'check-failed', error: (lc && lc.error) || '尚未获取到可安装的最新版本信息，请先点击「检查更新」。', status: this.status() }
      }
      const currentVersion = this.readInstalledPackageJsonVersion()
      const toVersion = lc.latestVersion
      const cmp = compareVersions(toVersion, currentVersion)
      if (cmp < 0) {
        return { ok: false, started: false, code: 'older', error: `远端版本 v${toVersion} 低于当前版本 v${currentVersion}（不会自动降级）。`, status: this.status() }
      }
      if (cmp === 0 && !allowSameVersion) {
        return { ok: false, started: false, code: 'already-latest', error: `当前已是最新版本 v${currentVersion}。如需把本地链接安装转为 GitHub 托管源，请点击「转为在线托管源」。`, status: this.status() }
      }

      const bundle = await this.readBundleInfo()
      const local = this.localInstallSnapshot()
      if (local.removable === false && local.installed) {
        return { ok: false, started: false, code: 'not-removable', error: '当前安装来源为只读（不可由插件管理器移除），请按官方文档手动更新。', status: this.status() }
      }

      const git = this.ensureGitOnPath()
      const tarballSpec = lc.hasTarball || method === 'tarball' ? lc.tarballUrl : (await this.probeHead(lc.tarballUrl, 7000) ? lc.tarballUrl : '')
      if (method === 'tarball' && !tarballSpec) {
        return { ok: false, started: false, code: 'no-tarball', error: `Release v${toVersion} 尚未提供 .tgz 安装包（GitHub Release 可能仍在构建中），请稍后重试或改用 Git 提交源更新。`, status: this.status() }
      }
      const gitSpec = lc.gitSpec || this.gitSpecFor(lc.commit)
      if (method === 'git' && !gitSpec) {
        return { ok: false, started: false, code: 'no-git-spec', error: '未能解析远端提交哈希，无法构造固定提交 Git 安装源。', status: this.status() }
      }

      const manager = (() => { try { return this.getPluginManager() } catch { return undefined } })()
      if (!manager || typeof manager.installBundle !== 'function') {
        return { ok: false, started: false, code: 'no-plugin-manager', error: '当前 DSH 未提供 pluginManager 服务，无法自动安装插件更新。', status: this.status() }
      }

      // Capture everything BEFORE removeBundle unloads our own Cordis fiber.
      const installBundle = manager.installBundle.bind(manager)
      const removeBundle = typeof manager.removeBundle === 'function' ? manager.removeBundle.bind(manager) : null
      const updateBundle = typeof manager.updateBundle === 'function' ? manager.updateBundle.bind(manager) : null
      const profileDir = this.resolveProfileDir()
      let hmrActive = false
      try { hmrActive = Boolean(this.hasHmr()) } catch { hmrActive = false }
      if (!hmrActive && manager.ownerContext && typeof manager.ownerContext.get === 'function') {
        try { hmrActive = manager.ownerContext.get('hmr') !== undefined } catch {}
      }

      const enabled = local.enabled !== false
      const previousSpec = this.previousSpecFromProfile(bundle)
      const installedCommit = local.commit
      const targetOrigin = pinnedGitOriginOf(gitSpec)
      const installedOrigin = pinnedGitOriginOf(local.source)
      const nativeGitSameOrigin = Boolean(
        (gitSpec && local.bundleUpdate === 'git' && targetOrigin && installedOrigin === targetOrigin)
        || (gitSpec && local.kind === 'git' && targetOrigin && installedOrigin === targetOrigin),
      )

      const steps = []
     if (nativeGitSameOrigin && !allowSameVersion && cmp > 0 && updateBundle) {
       steps.push({ kind: 'native-git', spec: gitSpec, specKind: 'git' })
       // If native git update refuses before touching files, a Release .tgz still works.
       if (tarballSpec && method === 'auto') steps.push({ kind: 'swap', spec: tarballSpec, specKind: 'tarball', onlyIfUntouched: true })
     } else if (method === 'git') {
       if (!git.found && hmrActive) {
         return { ok: false, started: false, code: 'git-missing', error: '未在本机找到 git 可执行文件，无法安装 Git 源；请改用「自动 / Release 安装包」方式更新。', status: this.status() }
       }
       steps.push({ kind: 'swap', spec: gitSpec, specKind: 'git' })
     } else if (tarballSpec && method !== 'git') {
       steps.push({ kind: 'swap', spec: tarballSpec, specKind: 'tarball' })
       if (gitSpec && git.found && method === 'auto') steps.push({ kind: 'swap', spec: gitSpec, specKind: 'git', onlyIfRestored: true })
     } else if (gitSpec) {
       steps.push({ kind: 'swap', spec: gitSpec, specKind: 'git' })
     }

      // Always keep a rescue fallback so a broken previousSpec never strands the profile.
      if (steps.length > 0 && tarballSpec && !steps.some(s => s.spec === tarballSpec)) {
        steps.push({ kind: 'swap', spec: tarballSpec, specKind: 'tarball' })
      }

      if (steps.length === 0 || (!tarballSpec && method !== 'git' && !gitSpec)) {
        return { ok: false, started: false, code: 'no-install-source', error: '当前版本既没有可用的 Release .tgz 安装包，也没有可用的 Git 安装源。', status: this.status() }
      }

      const now = Date.now()
      const first = steps[0]
      this.job = {
        id: 'pu-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 7),
        fromVersion: currentVersion,
        toVersion,
        method,
        allowSameVersion,
        previousSpec,
        lastSpec: first.spec,
        enabled,
        specKind: first.specKind,
        planKind: first.kind,
        stage: first.kind === 'native-git' ? 'installing' : (hmrActive && local.installed ? 'removing' : 'installing'),
        step: 'preparing',
        attempts: steps.map((s, idx) => ({ index: idx, kind: s.kind, specKind: s.specKind, status: idx === 0 ? 'active' : 'pending' })),
        startedAt: now,
        updatedAt: now,
        heartbeatAt: now,
        finishedAt: null,
        error: '',
        diagnostic: '',
      }
      this.saveState()

      const ctxBundle = {
        packageName: this.packageName,
        toVersion,
        currentVersion,
        steps,
        hmrActive,
        installed: local.installed,
        enabled,
        previousSpec,
        profileDir,
        installedCommit,
        installBundle,
        removeBundle,
        updateBundle,
      }
      return { ok: true, started: true, jobId: this.job.id, plan: ctxBundle }
    } catch (error) {
      return { ok: false, started: false, code: 'preflight-error', error: safeErrorText(error) || '启动更新前检查失败', status: this.status() }
    }
  }

  async runInstall(plan) {
    if (!plan || !this.job) return this.status()
    const hb = setInterval(() => {
      if (this.job && ACTIVE_STAGES.has(this.job.stage)) {
        this.job.heartbeatAt = Date.now()
        this.job.updatedAt = Date.now()
      }
    }, 4000)
    if (hb.unref) hb.unref()

    const settled = async fn => {
      try {
        const r = await fn()
        return r && typeof r === 'object' ? r : { application: 'failed', error: { diagnostic: '操作未返回结果' } }
      } catch (error) {
        return { application: 'failed', error: { code: 'exception', diagnostic: safeErrorText(error) } }
      }
    }

    const attemptSummary = (index, status, extra) => {
      if (!this.job || !Array.isArray(this.job.attempts)) return
      const item = this.job.attempts[index] || { index }
      this.job.attempts[index] = { ...item, status, ...(extra || {}), at: Date.now() }
    }

    try {
      let lastFailure = null
      for (let i = 0; i < plan.steps.length; i += 1) {
      const stepDef = plan.steps[i]
        if (stepDef.onlyIfRestored && lastFailure && lastFailure.restored === false) continue
        if (stepDef.onlyIfUntouched && lastFailure && lastFailure.touched === true) continue
        this.touchJob({
          stage: stepDef.kind === 'native-git' ? 'installing' : (plan.hmrActive && plan.installed ? 'removing' : 'installing'),
          step: stepDef.kind === 'native-git' ? 'native-update' : 'attempt-start',
          specKind: stepDef.specKind,
          planKind: stepDef.kind,
          lastSpec: stepDef.spec,
        })
        attemptSummary(i, 'running')

        const outcome = await this.executeOneStep(plan, stepDef, settled, i)
        lastFailure = outcome.ok ? null : outcome
        if (outcome.ok) {
          attemptSummary(i, 'succeeded', { application: outcome.application })
          const installedVersionAfter = this.readInstalledPackageJsonVersion()
          const finalVersion = installedVersionAfter || plan.toVersion
          const application = outcome.application
          const needRestart = application === 'restart-required'
          this.touchJob({
            stage: 'done',
            ok: true,
            application,
            needRestart,
            installedVersionAfter: finalVersion,
            finishedAt: Date.now(),
            error: '',
            diagnostic: '',
            message: needRestart
              ? `v${plan.toVersion} 文件已安装完成；当前配置未启用热重载，重启 DSH 后生效。`
              : `插件已更新到 v${plan.toVersion}，刷新页面即可加载新版界面。`,
          })
          if (this.lastCheck && this.lastCheck.ok) {
            this.lastCheck = {
              ...this.lastCheck,
              updateAvailable: compareVersions(this.lastCheck.latestVersion, plan.toVersion) > 0,
            }
          }
          this.saveState()
          this.safeLog('info', `plugin self-update: updated to v${plan.toVersion} (${application})`)
          return this.status()
        }

        attemptSummary(i, 'failed', { error: outcome.error, restored: outcome.restored })
        // Alternative sources are allowed to try when rollback failed too, as long as the
        // next step is not gated by onlyIfRestored / onlyIfUntouched (checked at loop head).
        const canContinue = i + 1 < plan.steps.length
        if (!canContinue) break
      }

      // Last-ditch recovery: if the profile lost its dependency during attempts, put the
      // previous version (or any known-good spec) back before reporting failure.
      const depNow = this.readProfileDependency()
      if (!depNow && plan.previousSpec) {
        this.touchJob({ stage: 'restoring', step: 'final-rescue' })
        const rescue = await settled(() => plan.installBundle(plan.previousSpec, { saveExact: false, enabled: plan.enabled }))
        if (lastFailure) lastFailure.restored = SUCCESS_APPLICATIONS.has(rescue.application)
      }

      const failure = lastFailure || { error: '更新未完成', diagnostic: '', restored: undefined, touched: false }
      this.touchJob({
        stage: 'failed',
        ok: false,
        finishedAt: Date.now(),
        error: failure.error || '插件更新失败',
        diagnostic: failure.diagnostic || '',
        restored: failure.restored,
        touched: failure.touched === true,
        message: failure.restored === true
          ? `更新失败，已自动回滚到原版本 v${plan.fromVersion}。`
          : '更新未完成，请查看下方错误详情或重试。',
      })
      this.safeLog('warn', `plugin self-update: update to v${plan.toVersion} failed: ${failure.error}`)
      return this.status()
    } catch (error) {
      this.touchJob({
        stage: 'failed',
        ok: false,
        finishedAt: Date.now(),
        error: '更新流程发生未预期异常：' + safeErrorText(error),
        diagnostic: safeErrorText(error),
      })
      return this.status()
    } finally {
      clearInterval(hb)
    }
  }

  async executeOneStep(plan, stepDef, settled, attemptIndex) {
    const installOptions = {
      saveExact: stepDef.specKind !== 'git',
      enabled: plan.enabled,
      expected: { name: plan.packageName, version: plan.toVersion },
    }

    if (stepDef.kind === 'native-git' && plan.updateBundle) {
      this.touchJob({ stage: 'installing', step: 'native-update' })
      const res = await settled(() => plan.updateBundle(plan.packageName, plan.toVersion, { spec: stepDef.spec }))
      const inner = res && res.result
      if (inner && SUCCESS_APPLICATIONS.has(inner.application)) {
        return { ok: true, application: inner.application }
      }
      const hasRestore = Boolean(res && res.restore)
      const restored = hasRestore ? SUCCESS_APPLICATIONS.has(res.restore.application) : undefined
      const untouched = Boolean(res && (res.step === 'check' || (inner && inner.stage === 'check')))
      const touched = !untouched
      const code = inner && inner.error && inner.error.code ? ` (${inner.error.code})` : ''
      const stepName = res && res.step ? String(res.step) : 'check'
      return {
        ok: false,
        error: `Git 一键更新未成功${code}（阶段：${stepName}）`,
        diagnostic: [extractManagementDiagnostic(inner), extractManagementDiagnostic(res && res.restore)].filter(Boolean).join('\n'),
        restored,
        touched,
      }
    }

    // Non-HMR profiles cannot remove a running bundle; installBundle replaces in place
    // and restores files itself on failure (identical to DSH updateBundle non-HMR flow).
    if (!plan.hmrActive) {
      this.touchJob({ stage: 'installing', step: 'install-replace' })
      const ins = await settled(() => plan.installBundle(stepDef.spec, installOptions))
      if (SUCCESS_APPLICATIONS.has(ins.application)) return { ok: true, application: ins.application }
      return {
        ok: false,
        error: '安装新版本失败（未开启热重载，文件已由插件管理器恢复原状）',
        diagnostic: extractManagementDiagnostic(ins),
        restored: true,
        touched: false,
      }
    }

    // HMR transactional remove + install with explicit rollback.
    if (plan.installed) {
      if (!plan.removeBundle) {
        return { ok: false, error: '插件管理器不支持 removeBundle，无法安全替换本地目录安装。', restored: true, touched: false }
      }
      this.touchJob({ stage: 'removing', step: 'remove-old' })
      const rem = await settled(() => plan.removeBundle(plan.packageName))
      if (!SUCCESS_APPLICATIONS.has(rem.application)) {
        return {
          ok: false,
          error: '移除旧版本失败，尚未执行新版本安装。',
          diagnostic: extractManagementDiagnostic(rem),
          restored: true,
          touched: false,
        }
      }
    }

    this.touchJob({ stage: 'installing', step: 'install-new', activeAttempt: attemptIndex })
    const ins = await settled(() => plan.installBundle(stepDef.spec, installOptions))
    if (SUCCESS_APPLICATIONS.has(ins.application)) {
      return { ok: true, application: ins.application }
    }

    this.touchJob({ stage: 'restoring', step: 'restore-old' })
    if (ins && ins.stage === 'enable' && plan.removeBundle) {
      await settled(() => plan.removeBundle(plan.packageName))
    }
    let restored = false
    let restoreDiag = ''
    if (plan.previousSpec) {
      const restoreOptions = { saveExact: false, enabled: plan.enabled }
      const res = await settled(() => plan.installBundle(plan.previousSpec, restoreOptions))
      restored = SUCCESS_APPLICATIONS.has(res.application)
      if (!restored) restoreDiag = extractManagementDiagnostic(res)
    }
    return {
      ok: false,
      error: `安装新版本 v${plan.toVersion} 失败`,
      diagnostic: [extractManagementDiagnostic(ins), restoreDiag ? `回滚诊断：\n${restoreDiag}` : ''].filter(Boolean).join('\n'),
      restored,
      touched: true,
    }
  }

  async reconcileInterruptedJob() {
    if (!this.job || !ACTIVE_STAGES.has(this.job.stage)) return
    const recorded = this.readProfileDependency()
    const installedVersion = this.readInstalledPackageJsonVersion()
    if (recorded && installedVersion && isValidSemver(installedVersion) && isValidSemver(this.job.toVersion)
      && compareVersions(installedVersion, this.job.toVersion) === 0) {
      this.touchJob({
        stage: 'done',
        ok: true,
        reconciled: true,
        finishedAt: Date.now(),
        installedVersionAfter: installedVersion,
        message: `插件已更新到 v${installedVersion}（更新完成后自动恢复确认）。`,
      })
      return
    }
    if (!recorded) {
      // Interrupted between removeBundle and installBundle. Recover once from journal.
      const manager = (() => { try { return this.getPluginManager() } catch { return undefined } })()
      const spec = this.job.previousSpec || ''
      if (!this.job.recoveryAttempted && manager && typeof manager.installBundle === 'function' && (spec || this.job.lastSpec)) {
        this.job.recoveryAttempted = true
        this.touchJob({ stage: 'installing', step: 'recover-interrupted' })
        try {
          const r = await manager.installBundle(spec || this.job.lastSpec, { saveExact: false, enabled: this.job.enabled !== false })
          const ok = r && SUCCESS_APPLICATIONS.has(r.application)
          this.touchJob({
            stage: ok ? 'done' : 'failed',
            ok: Boolean(ok),
            recovered: Boolean(ok),
            finishedAt: Date.now(),
            message: ok ? '已自动恢复上次中断的安装任务。' : '中断恢复安装未完成，请点击下方按钮重新安装。',
            ...(ok ? {} : { error: '上次更新中断后的自动恢复失败', diagnostic: extractManagementDiagnostic(r) }),
          })
          return
        } catch (error) {
          this.touchJob({
            stage: 'failed',
            ok: false,
            finishedAt: Date.now(),
            error: '上次更新中断后的自动恢复异常：' + safeErrorText(error),
          })
          return
        }
      }
      this.touchJob({
        stage: 'failed',
        ok: false,
        reconciled: true,
        finishedAt: Date.now(),
        error: '上次更新在替换过程中被中断，当前插件依赖未就绪，请点击「立即修复安装」重新安装。',
      })
      return
    }
    this.touchJob({
      stage: 'failed',
      ok: false,
      reconciled: true,
      finishedAt: Date.now(),
      error: this.job.error || '上次更新流程被中断（例如进程重启），当前仍运行原版本，可安全重试。',
    })
  }

  start() {
    if (this.started) return () => this.stop()
    this.started = true
    void this.reconcileInterruptedJob().catch(() => {})

    if (this.checkDelayMs >= 0) {
      const initial = setTimeout(() => {
        this.timers.delete(initial)
        if (!this.autoCheck || this.jobActive()) return
        const stale = !this.lastCheck || Date.now() - Number(this.lastCheck.checkedAtMs || 0) > 30 * 60 * 1000
        if (stale) void this.check({ force: false }).catch(() => {})
        void this.readBundleInfo()
      }, this.checkDelayMs)
      if (initial.unref) initial.unref()
      this.timers.add(initial)
    }

    const interval = setInterval(() => {
      if (!this.autoCheck || this.jobActive()) return
      const last = Number((this.lastCheck && this.lastCheck.checkedAtMs) || 0)
      if (Date.now() - last < this.checkIntervalMs - 60 * 1000) return
      void this.check({ force: true }).catch(() => {})
    }, Math.max(60 * 1000, Math.min(this.checkIntervalMs, 30 * 60 * 1000)))
    if (interval.unref) interval.unref()
    this.timers.add(interval)

    return () => this.stop()
  }

  stop() {
    for (const timer of this.timers) {
      clearTimeout(timer)
      clearInterval(timer)
    }
    this.timers.clear()
    this.started = false
  }
}

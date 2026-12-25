// Release discovery for the embedded CodeArts provider.
//
// One question, one answer: is there a stable release newer than the running plugin?
//
// The design follows the gateway hub this plugin is modelled on, with the same three hard
// rules:
//
// 1. **Background checks are opt-in.** The default is off: with no preference saved, the
//    plugin sends no request at all. Turning it on adds one check shortly after boot (the
//    in-memory release tag would otherwise be lost on every restart) and one per 24 hours
//    afterwards. A startup budget of six checks per hour keeps a crash-restart loop from
//    burning the anonymous API quota.
// 2. **A failed check is never fatal.** Timeouts, HTTP errors and malformed documents only
//    become one short reason in the status; chat and account handling are untouched.
// 3. **Only safe fields are persisted.** Last attempt, last success, the latest version and
//    its release page. No response bodies, no headers, no credentials.
//
// Sources are explicit rather than guessed: a GitHub repository, a JSON manifest URL, an npm
// package, or a local manifest file (useful for an air-gapped build). With no source
// configured the status says so instead of pretending to know.
import fs from 'node:fs'
import path from 'node:path'
import { homeFile, readJson, writeJsonAtomic } from './util.js'

export const UPDATE_STATE_FILE = 'codearts-hub-update-state.json'

/** A stable release is exactly `X.Y.Z`; prereleases and date tags are not orderable here. */
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)$/
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
const NPM_RE = /^(@[A-Za-z0-9_.-]{1,100}\/)?[A-Za-z0-9_.-]{1,100}$/

export const SCHEDULED_INTERVAL_MS = 24 * 60 * 60 * 1000
export const STARTUP_WINDOW_MS = 60 * 60 * 1000
export const STARTUP_BUDGET = 6
export const FIRST_DELAY_MS = 30 * 1000
export const POLL_MS = 5 * 60 * 1000
export const REQUEST_TIMEOUT_MS = 10 * 1000
const MAX_BODY = 1024 * 1024
const MAX_NOTES = 4000
const MAX_STARTUP_STAMPS = 24

export function updateStatePath() {
  return homeFile(UPDATE_STATE_FILE)
}

/** `vX.Y.Z` / `X.Y.Z` → [major, minor, patch]; anything else → null. */
export function parseVersion(text) {
  const match = VERSION_RE.exec(String(text ?? '').trim())
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function versionText(version) {
  return Array.isArray(version) ? version.join('.') : ''
}

/** True when `candidate` is strictly newer than `current`; unparseable sides are false. */
export function isNewer(candidate, current) {
  const left = parseVersion(candidate)
  const right = parseVersion(current)
  if (!left || !right) return false
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index]
  }
  return false
}

/** Only an https GitHub release page may reach the UI as a clickable link. */
export function safeReleaseUrl(value) {
  const text = String(value ?? '').trim()
  if (!text.startsWith('https://')) return ''
  return text.slice(0, 300)
}

/** Keep release notes plain text and bounded; the page renders them with `white-space: pre-wrap`. */
export function safeNotes(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/\r\n?/g, '\n').slice(0, MAX_NOTES)
}

/**
 * Normalize one release-shaped object.
 * `version` may come as `version` or `tag`; both `v1.2.3` and `1.2.3` are accepted.
 */
export function normalizeRelease(raw, currentVersion) {
  if (!raw || typeof raw !== 'object') return null
  const tag = String(raw.tag ?? raw.tag_name ?? raw.version ?? '').trim()
  const version = versionText(parseVersion(tag))
  if (!version) return null
  return {
    version,
    tag: String(raw.tag ?? raw.tag_name ?? '').trim().slice(0, 64) || `v${version}`,
    url: safeReleaseUrl(raw.url ?? raw.html_url ?? raw.releaseUrl),
    publishedAt: String(raw.publishedAt ?? raw.published_at ?? '').trim().slice(0, 32),
    notes: safeNotes(raw.notes ?? raw.body ?? ''),
    channel: String(raw.channel ?? 'stable').trim().slice(0, 24) || 'stable',
    newer: isNewer(version, currentVersion),
  }
}

/** Pick the highest stable version out of a releases list, ignoring drafts and prereleases. */
export function pickLatestRelease(releases, currentVersion) {
  let best = null
  for (const entry of Array.isArray(releases) ? releases : []) {
    if (!entry || typeof entry !== 'object') continue
    if (entry.draft === true || entry.prerelease === true) continue
    const release = normalizeRelease(entry, currentVersion)
    if (!release) continue
    if (!best || isNewer(release.version, best.version)) best = release
  }
  return best
}

/** One line that is safe to persist and show; never includes URLs or response bodies. */
export function describeFailure(error) {
  if (error?.code === 'ENOENT') return 'file not found'
  const status = Number(error?.status ?? error?.code)
  if (Number.isInteger(status) && status >= 400 && status < 600) return `HTTP ${status}`
  const message = String(error?.message ?? error ?? '')
  if (/invalid json|unexpected token/i.test(message)) return 'invalid JSON'
  if (/abort|timeout|timed out/i.test(message)) return 'timeout'
  if (/fetch failed|network|ENOTFOUND|ECONN|EAI_AGAIN|socket/i.test(message)) return 'network error'
  if (/invalid|missing|not a list|unsupported/i.test(message)) return message.slice(0, 120)
  return (message || 'unknown error').slice(0, 120)
}

/**
 * Read the update source preference.
 *
 * `source.type` is one of none / github / manifest / npm / file. The value is trimmed and
 * shape-checked here so a malformed preference cannot turn into an arbitrary fetch target.
 */
export function normalizeSource(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const type = String(input.type ?? 'none').trim().toLowerCase()
  const value = String(input.value ?? '').trim()
  if (type === 'github') {
    return REPO_RE.test(value) ? { type, value } : { type: 'github', value: '', invalid: true }
  }
  if (type === 'npm') {
    return NPM_RE.test(value) ? { type, value } : { type: 'npm', value: '', invalid: true }
  }
  if (type === 'manifest') {
    if (!/^https:\/\//i.test(value)) return { type, value: '', invalid: true }
    return { type, value: value.slice(0, 500) }
  }
  if (type === 'file') {
    if (!value || value.length > 500) return { type, value: '', invalid: true }
    // A manifest is JSON; refusing other extensions keeps a mistyped path from being read at all.
    if (path.extname(value).toLowerCase() !== '.json') return { type, value: '', invalid: true }
    return { type, value }
  }
  return { type: 'none', value: '' }
}

export function describeSource(source) {
  const normalized = normalizeSource(source)
  if (normalized.type === 'github' && normalized.value) {
    return { type: 'github', value: normalized.value, configured: true, label: `GitHub · ${normalized.value}` }
  }
  if (normalized.type === 'npm' && normalized.value) {
    return { type: 'npm', value: normalized.value, configured: true, label: `npm · ${normalized.value}` }
  }
  if (normalized.type === 'manifest' && normalized.value) {
    return { type: 'manifest', value: normalized.value, configured: true, label: 'JSON 清单 URL' }
  }
  if (normalized.type === 'file' && normalized.value) {
    return { type: 'file', value: normalized.value, configured: true, label: `本地清单 · ${path.basename(normalized.value)}` }
  }
  return { type: 'none', value: '', configured: false, label: '未配置更新源', invalid: normalized.invalid === true }
}

/** Fetch a small text document with a hard timeout and a hard size cap. */
async function fetchText(url, { timeoutMs = REQUEST_TIMEOUT_MS, headers = {} } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'dsh-confluence-hub-update-check', Accept: 'application/json', ...headers },
    })
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`)
      error.status = response.status
      throw error
    }
    const text = await response.text()
    if (text.length > MAX_BODY) throw new Error('response too large')
    return { text, url: response.url || url }
  } finally {
    clearTimeout(timer)
  }
}

/** GitHub Releases API, with the releases/latest redirect as the fallback path. */
async function readGithubSource(repo, currentVersion) {
  const api = `https://api.github.com/repos/${repo}/releases`
  try {
    const { text } = await fetchText(api, {
      headers: { Accept: 'application/vnd.github+json' },
    })
    const document = JSON.parse(text)
    if (!Array.isArray(document)) throw new Error('invalid release document')
    return pickLatestRelease(document, currentVersion)
  } catch (apiError) {
    // The anonymous API is 60 requests/hour per egress IP; shared proxies exhaust it. The
    // releases/latest endpoint redirects to the tag and is not subject to that quota.
    const latestUrl = `https://github.com/${repo}/releases/latest`
    try {
      const response = await fetch(latestUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { 'User-Agent': 'dsh-confluence-hub-update-check' },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const finalUrl = response.url || latestUrl
      const match = /\/releases\/tag\/([^/?#]+)/.exec(finalUrl)
      if (!match) throw new Error('no release tag in the redirect target')
      return normalizeRelease({ tag: decodeURIComponent(match[1]), url: finalUrl }, currentVersion)
    } catch {
      throw apiError
    }
  }
}

/** npm registry: the `latest` document names the version and the package page. */
async function readNpmSource(packageName, currentVersion) {
  const encoded = packageName.startsWith('@') ? packageName.replace('/', '%2f') : packageName
  const { text } = await fetchText(`https://registry.npmjs.org/${encoded}/latest`)
  const document = JSON.parse(text)
  const version = String(document?.version ?? '')
  return normalizeRelease({
    version,
    url: document?.homepage || `https://www.npmjs.com/package/${packageName}`,
    publishedAt: '',
    notes: '',
  }, currentVersion)
}

/** A JSON manifest, either a single release object or `{ latest: {...} }`. */
async function readManifestSource(value, currentVersion) {
  let text
  if (/^https:\/\//i.test(value)) {
    ({ text } = await fetchText(value))
  } else {
    // Local file: an air-gapped or self-hosted build can ship its own manifest.
    text = fs.readFileSync(path.resolve(value), 'utf8')
    if (text.length > MAX_BODY) throw new Error('manifest too large')
  }
  const document = JSON.parse(text)
  const candidate = document && typeof document === 'object' && document.latest && typeof document.latest === 'object'
    ? document.latest
    : document
  const release = normalizeRelease(candidate, currentVersion)
  if (!release) throw new Error('invalid manifest: no stable version')
  return release
}

async function readSource(source, currentVersion) {
  const normalized = normalizeSource(source)
  if (normalized.type === 'github' && normalized.value) return readGithubSource(normalized.value, currentVersion)
  if (normalized.type === 'npm' && normalized.value) return readNpmSource(normalized.value, currentVersion)
  if (normalized.type === 'manifest' && normalized.value) return readManifestSource(normalized.value, currentVersion)
  if (normalized.type === 'file' && normalized.value) return readManifestSource(normalized.value, currentVersion)
  return null
}

function stamp(value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return null
  return new Date(number).toISOString()
}

function trimmedState(raw) {
  const state = raw && typeof raw === 'object' ? raw : {}
  const latest = state.latest && typeof state.latest === 'object' ? state.latest : null
  return {
    lastAttempt: Number(state.lastAttempt) || 0,
    lastSuccess: Number(state.lastSuccess) || 0,
    latest: latest
      ? {
          version: String(latest.version ?? '').slice(0, 32),
          tag: String(latest.tag ?? '').slice(0, 64),
          url: safeReleaseUrl(latest.url),
          publishedAt: String(latest.publishedAt ?? '').slice(0, 32),
          notes: safeNotes(latest.notes),
          channel: String(latest.channel ?? 'stable').slice(0, 24),
        }
      : null,
    startupChecks: Array.isArray(state.startupChecks)
      ? state.startupChecks.map(Number).filter(value => Number.isFinite(value) && value > 0).slice(-MAX_STARTUP_STAMPS)
      : [],
  }
}

/**
 * Background + on-demand update discovery.
 *
 * The class owns its persisted bookkeeping, the in-flight lock and the timer. It never throws
 * out of `check()`: every failure becomes a short `lastError` in the returned status.
 */
export class UpdateChecker {
  constructor({ currentVersion, statePath = updateStatePath(), getPreferences, savePreferences, log, fetcher, now }) {
    this.currentVersion = String(currentVersion ?? '').trim()
    this.statePath = statePath
    this.getPreferences = typeof getPreferences === 'function' ? getPreferences : () => ({})
    this.savePreferences = typeof savePreferences === 'function' ? savePreferences : () => {}
    this.log = typeof log === 'function' ? log : () => {}
    /** Test seam: replaces the whole network read. */
    this.fetcher = typeof fetcher === 'function' ? fetcher : null
    this.now = typeof now === 'function' ? now : () => Date.now()
    this.state = trimmedState(readJson(statePath, null))
    this.checking = false
    this.lastError = ''
    this.timer = null
    this.kickoff = null
    this.stopped = true
  }

  preferences() {
    const raw = this.getPreferences() ?? {}
    const background = raw.background === true
    const source = normalizeSource(raw.source)
    return { background, source }
  }

  /** Persist one preference change; the caller validates the source first. */
  setPreferences(patch) {
    const current = this.preferences()
    const next = {
      background: patch && typeof patch.background === 'boolean' ? patch.background : current.background,
      source: patch && patch.source !== undefined ? normalizeSource(patch.source) : current.source,
    }
    // A different source means the previous answer belongs to a different question: keeping
    // "9.9.9 is available" after the user switched back to "no source" would be a lie.
    if (next.source.type !== current.source.type || next.source.value !== current.source.value) {
      this.state.latest = null
      this.state.lastSuccess = 0
      this.lastError = ''
      this.persist()
    }
    this.savePreferences(next)
    return this.preferences()
  }

  status() {
    const preferences = this.preferences()
    const source = describeSource(preferences.source)
    // Without a configured source there is no question to answer; never show a stale answer
    // left over from a source the user has since removed.
    const latest = source.configured ? this.state.latest : null
    const updateAvailable = Boolean(latest && isNewer(latest.version, this.currentVersion))
    const dueAt = this.state.lastAttempt ? this.state.lastAttempt + SCHEDULED_INTERVAL_MS : 0
    return {
      ok: true,
      currentVersion: this.currentVersion,
      latestVersion: latest?.version ?? null,
      latestTag: latest?.tag ?? '',
      updateAvailable,
      background: preferences.background,
      source,
      checking: this.checking,
      lastAttempt: stamp(this.state.lastAttempt),
      lastSuccess: stamp(this.state.lastSuccess),
      lastError: this.lastError,
      nextDueAt: preferences.background && dueAt ? new Date(dueAt).toISOString() : null,
      releaseUrl: latest?.url ?? '',
      publishedAt: latest?.publishedAt ?? '',
      notes: latest?.notes ?? '',
      policy: {
        intervalHours: SCHEDULED_INTERVAL_MS / 3_600_000,
        startupBudget: STARTUP_BUDGET,
        startupWindowMinutes: STARTUP_WINDOW_MS / 60_000,
        timeoutSeconds: REQUEST_TIMEOUT_MS / 1000,
      },
      install: {
        supported: false,
        reason: 'DSH 插件由 Plugin Manager 安装与替换；本插件只做发现，不下载、不覆盖自身文件。',
        steps: [
          '打开「插件」页，找到汇流中枢',
          '本地目录安装：替换目录内容后重启 DSH；市场安装：在插件详情里更新',
          '重启后回到本页确认「当前版本」已变化',
        ],
      },
    }
  }

  due(now = this.now()) {
    if (!this.state.lastAttempt) return true
    return now - this.state.lastAttempt >= SCHEDULED_INTERVAL_MS
  }

  startupDue(now = this.now()) {
    if (!this.preferences().background) return false
    if (!this.state.lastAttempt) return true
    const windowStart = now - STARTUP_WINDOW_MS
    const spent = this.state.startupChecks.filter(at => at > windowStart).length
    return spent < STARTUP_BUDGET
  }

  noteStartupCheck() {
    const at = this.now()
    this.state.startupChecks = [...this.state.startupChecks, at].slice(-MAX_STARTUP_STAMPS)
  }

  persist() {
    try {
      writeJsonAtomic(this.statePath, {
        version: 1,
        lastAttempt: this.state.lastAttempt,
        lastSuccess: this.state.lastSuccess,
        latest: this.state.latest,
        startupChecks: this.state.startupChecks,
      })
    } catch (error) {
      // Bookkeeping must never break a completed check; the in-memory answer still stands.
      this.log(`update state write failed: ${String(error?.message ?? error)}`)
    }
  }

  /**
   * Run one discovery.
   *
   * `manual` bypasses both windows (the user pressed the button), but never the in-flight
   * lock. `startup` bypasses the 24-hour window while staying inside the hourly budget.
   */
  async check({ manual = false, startup = false } = {}) {
    const preferences = this.preferences()
    if (!manual) {
      if (!preferences.background) {
        return { ...this.status(), skipped: 'background checks are off' }
      }
      if (startup) {
        if (!this.startupDue()) return { ...this.status(), skipped: 'startup budget spent' }
        this.noteStartupCheck()
      } else if (!this.due()) {
        return { ...this.status(), skipped: 'not due yet' }
      }
    }
    if (this.checking) return { ...this.status(), skipped: 'already running' }
    this.checking = true
    const source = describeSource(preferences.source)
    if (!source.configured) {
      this.checking = false
      this.lastError = ''
      return { ...this.status(), skipped: 'no update source configured', configured: false }
    }
    this.state.lastAttempt = this.now()
    this.lastError = ''
    try {
      const release = this.fetcher
        ? normalizeRelease(await this.fetcher(source, this.currentVersion), this.currentVersion)
        : await readSource(preferences.source, this.currentVersion)
      if (!release) throw new Error('invalid manifest: no stable version')
      this.state.latest = release
      this.state.lastSuccess = this.state.lastAttempt
      this.log(release.newer
        ? `update available: ${release.version} (current ${this.currentVersion})`
        : `already up to date: ${this.currentVersion}`)
    } catch (error) {
      this.lastError = describeFailure(error)
      this.log(`update check failed: ${this.lastError}`)
    } finally {
      this.checking = false
      this.persist()
    }
    return this.status()
  }

  /** Start the background loop; returns the disposer. No timer runs while background is off. */
  start() {
    this.stopped = false
    const tick = async startup => {
      if (this.stopped) return
      try {
        await this.check({ manual: false, startup })
      } catch (error) {
        this.log(`update loop error: ${describeFailure(error)}`)
      }
    }
    this.kickoff = setTimeout(() => tick(true), FIRST_DELAY_MS)
    this.kickoff.unref?.()
    this.timer = setInterval(() => tick(false), POLL_MS)
    this.timer.unref?.()
    return () => this.stop()
  }

  stop() {
    this.stopped = true
    if (this.kickoff) clearTimeout(this.kickoff)
    if (this.timer) clearInterval(this.timer)
    this.kickoff = null
    this.timer = null
  }
}

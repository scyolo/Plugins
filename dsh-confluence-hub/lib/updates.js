// Release discovery for dsh-confluence-hub.
//
// One question, one answer: is there a stable gateway release newer than the
// version this panel is talking to? The plugin itself does not download or
// replace anything — the gateway owns that (its `/updates/install` route drives
// a detached portable updater). This module only *discovers*, so the panel can
// say what the next version is, what changed, and whether the running build is
// even reachable through the gateway's own update chain.
//
// The design follows the gateway's own `wb_updates.py` deliberately, because the
// panel is a console for that gateway and two different update conventions in one
// screen would be worse than one:
//
// 1. **Background checks are opt-in.** With no preference saved, no request is
//    sent at all. Turning it on adds one check shortly after boot (the release
//    tag would otherwise be lost on every restart) and one per 24 hours after.
//    A startup budget of six checks per hour keeps a crash-restart loop from
//    burning the anonymous GitHub quota.
// 2. **A failed check is never fatal.** Timeouts, HTTP errors and malformed
//    documents become one short reason in the status; the gateway and the other
//    panel modules are untouched.
// 3. **Only safe fields are persisted.** Last attempt, last success, the latest
//    version and its release page. No response bodies, no headers, no tokens.
//
// The default source is the maintained repository, not the retired one the
// gateway's bundled `wb_updates.py` still points at — an installation made from
// the v2.0.1/v2.1.x portable package reports `HTTP 404` on every check because of
// that stale default. This check answers the question independently; the panel
// separately tells the gateway to use the same repository when it starts it
// (`WB_UPDATE_REPO`), which is what makes the gateway's own install button work.
import fs from 'node:fs'
import path from 'node:path'

/** The maintained gateway repository. */
export const GATEWAY_REPO_DEFAULT = 'niyouqianma/workbuddy2api-hub'

export const UPDATE_STATE_FILE = 'update-state.json'

/** The state file lives beside the plugin's own config, never inside the gateway. */
export function updateStatePath(dir) {
  return path.join(dir, UPDATE_STATE_FILE)
}

/** A stable release is exactly `X.Y.Z`; prereleases and date tags are not orderable here. */
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)$/
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
const NPM_RE = /^(@[A-Za-z0-9_.-]{1,100}\/)?[A-Za-z0-9_.-]{1,100}$/
/** The portable asset the gateway's own updater downloads, and its checksum list. */
const PORTABLE_ZIP_RE = /^workbuddy2api-hub-v\d+\.\d+\.\d+\.zip$/

export const SCHEDULED_INTERVAL_MS = 24 * 60 * 60 * 1000
export const STARTUP_WINDOW_MS = 60 * 60 * 1000
export const STARTUP_BUDGET = 6
export const FIRST_DELAY_MS = 45 * 1000
export const POLL_MS = 5 * 60 * 1000
export const REQUEST_TIMEOUT_MS = 10 * 1000
const MAX_BODY = 2 * 1024 * 1024
const MAX_NOTES = 6000
const MAX_RELEASES_KEPT = 8
const MAX_STARTUP_STAMPS = 24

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

/** Only an https GitHub page may reach the UI as a clickable link. */
export function safeReleaseUrl(value) {
  const text = String(value ?? '').trim()
  if (!text.startsWith('https://')) return ''
  return text.slice(0, 300)
}

/**
 * Keep release notes plain text and bounded.
 *
 * GitHub release bodies end with a generated download block. It is noise in a
 * panel that already lists the assets it needs, so everything from that marker
 * on is dropped rather than rendered.
 */
export function safeNotes(value) {
  if (typeof value !== 'string') return ''
  let text = value.replace(/\r\n?/g, '\n')
  const cut = text.search(/<!--\s*release-download-block\s*-->|^##\s*下载说明\s*$/m)
  if (cut >= 0) text = text.slice(0, cut)
  return text.trim().slice(0, MAX_NOTES)
}

/** The portable asset and checksum list, if the release carries them. */
export function pickAssets(rawAssets) {
  const out = []
  for (const asset of Array.isArray(rawAssets) ? rawAssets : []) {
    if (!asset || typeof asset !== 'object') continue
    const name = String(asset.name ?? '').trim()
    if (!name || name.length > 120) continue
    out.push({
      name,
      size: Number(asset.size) > 0 ? Number(asset.size) : 0,
      url: safeReleaseUrl(asset.browser_download_url ?? asset.url),
    })
    if (out.length >= 12) break
  }
  const zip = out.find(entry => PORTABLE_ZIP_RE.test(entry.name))
  return {
    assets: out,
    portableZip: zip ? zip.name : '',
    hasChecksums: out.some(entry => entry.name === 'SHA256SUMS'),
  }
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
  const assets = pickAssets(raw.assets)
  return {
    version,
    tag: String(raw.tag ?? raw.tag_name ?? '').trim().slice(0, 64) || `v${version}`,
    // `html_url` first: on a GitHub API document `url` is the api.github.com
    // resource, which is not a page a person can open.
    url: safeReleaseUrl(raw.html_url ?? raw.releaseUrl ?? raw.url),
    publishedAt: String(raw.publishedAt ?? raw.published_at ?? '').trim().slice(0, 32),
    notes: safeNotes(raw.notes ?? raw.body ?? ''),
    channel: String(raw.channel ?? 'stable').trim().slice(0, 24) || 'stable',
    prerelease: raw.prerelease === true,
    draft: raw.draft === true,
    portableZip: assets.portableZip,
    hasChecksums: assets.hasChecksums,
    assets: assets.assets,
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

/** Every stable release, newest first, capped — the panel shows a short history. */
export function listStableReleases(releases, currentVersion) {
  const rows = []
  for (const entry of Array.isArray(releases) ? releases : []) {
    if (!entry || typeof entry !== 'object') continue
    if (entry.draft === true || entry.prerelease === true) continue
    const release = normalizeRelease(entry, currentVersion)
    if (release) rows.push(release)
  }
  rows.sort((a, b) => (isNewer(a.version, b.version) ? -1 : (isNewer(b.version, a.version) ? 1 : 0)))
  return rows.slice(0, MAX_RELEASES_KEPT)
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
 * `source.type` is one of none / github / manifest / file. The value is trimmed and
 * shape-checked here so a malformed preference cannot turn into an arbitrary fetch
 * target: a fork still has to look like `owner/repo`.
 */
export function normalizeSource(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const type = String(input.type ?? '').trim().toLowerCase()
  const value = String(input.value ?? '').trim()
  if (!type || type === 'none') return { type: 'none', value: '' }
  if (type === 'github') {
    // An empty value is *invalid*, not "the default": the default is applied where
    // the absence of a preference is known (the preference layer), and conflating
    // the two would turn a mistyped repository into a silently accepted one.
    return REPO_RE.test(value) ? { type, value } : { type, value: '', invalid: true }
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
  if (type === 'npm') {
    return NPM_RE.test(value) ? { type, value } : { type, value: '', invalid: true }
  }
  return { type: 'none', value: '' }
}

/** The repository the gateway should be started with (`WB_UPDATE_REPO`). */
export function sourceRepository(source) {
  const normalized = normalizeSource(source)
  if (normalized.type === 'github') return normalized.value || GATEWAY_REPO_DEFAULT
  return ''
}

export function describeSource(source) {
  const normalized = normalizeSource(source)
  if (normalized.type === 'github' && normalized.value) {
    return {
      type: 'github',
      value: normalized.value,
      configured: true,
      isDefault: normalized.value === GATEWAY_REPO_DEFAULT,
      label: `GitHub · ${normalized.value}`,
    }
  }
  if (normalized.type === 'npm' && normalized.value) {
    return { type: 'npm', value: normalized.value, configured: true, label: `npm · ${normalized.value}` }
  }
  if (normalized.type === 'manifest' && normalized.value) {
    return { type: 'manifest', value: normalized.value, configured: true, label: 'JSON 清单 URL' }
  }
  if (normalized.type === 'file' && normalized.value) {
    return {
      type: 'file',
      value: normalized.value,
      configured: true,
      label: `本地清单 · ${path.basename(normalized.value)}`,
    }
  }
  return {
    type: 'none',
    value: '',
    configured: false,
    label: '未配置更新源',
    invalid: normalized.invalid === true,
  }
}

/** Fetch a small text document with a hard timeout and a hard size cap. */
async function fetchText(url, { timeoutMs = REQUEST_TIMEOUT_MS, headers = {} } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'dsh-confluence-hub-update-check',
        Accept: 'application/json',
        ...headers,
      },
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
  const api = `https://api.github.com/repos/${repo}/releases?per_page=20`
  try {
    const { text } = await fetchText(api, { headers: { Accept: 'application/vnd.github+json' } })
    const document = JSON.parse(text)
    if (!Array.isArray(document)) throw new Error('invalid release document')
    const latest = pickLatestRelease(document, currentVersion)
    if (!latest) throw new Error('invalid release document: no stable version')
    return { latest, releases: listStableReleases(document, currentVersion) }
  } catch (apiError) {
    // The anonymous API is 60 requests/hour per egress IP; shared proxies exhaust it.
    // The releases/latest endpoint redirects to the tag and is not subject to that quota.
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
      const latest = normalizeRelease(
        { tag: decodeURIComponent(match[1]), url: finalUrl },
        currentVersion,
      )
      return { latest, releases: latest ? [latest] : [] }
    } catch {
      throw apiError
    }
  }
}

/** A JSON manifest, either a single release object or `{ latest: {...}, releases: [...] }`. */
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
  const latest = normalizeRelease(candidate, currentVersion)
  if (!latest) throw new Error('invalid manifest: no stable version')
  const rows = Array.isArray(document?.releases) ? listStableReleases(document.releases, currentVersion) : []
  return { latest, releases: rows.length > 0 ? rows : [latest] }
}

async function readSource(source, currentVersion) {
  const normalized = normalizeSource(source)
  if (normalized.type === 'github' && normalized.value) return readGithubSource(normalized.value, currentVersion)
  if (normalized.type === 'npm' && normalized.value) {
    const encoded = normalized.value.startsWith('@')
      ? normalized.value.replace('/', '%2f')
      : normalized.value
    const { text } = await fetchText(`https://registry.npmjs.org/${encoded}/latest`)
    const document = JSON.parse(text)
    const latest = normalizeRelease({
      version: String(document?.version ?? ''),
      url: document?.homepage || `https://www.npmjs.com/package/${normalized.value}`,
      notes: '',
    }, currentVersion)
    if (!latest) throw new Error('invalid manifest: no stable version')
    return { latest, releases: [latest] }
  }
  if (normalized.type === 'manifest' && normalized.value) {
    return readManifestSource(normalized.value, currentVersion)
  }
  if (normalized.type === 'file' && normalized.value) {
    return readManifestSource(normalized.value, currentVersion)
  }
  return null
}

function stamp(value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return null
  return new Date(number).toISOString()
}

function trimmedRelease(raw) {
  if (!raw || typeof raw !== 'object') return null
  const assets = pickAssets(raw.assets)
  return {
    version: String(raw.version ?? '').slice(0, 32),
    tag: String(raw.tag ?? '').slice(0, 64),
    url: safeReleaseUrl(raw.url),
    publishedAt: String(raw.publishedAt ?? '').slice(0, 32),
    notes: safeNotes(raw.notes),
    channel: String(raw.channel ?? 'stable').slice(0, 24),
    portableZip: String(raw.portableZip ?? '').slice(0, 120),
    hasChecksums: raw.hasChecksums === true,
    assets: assets.assets,
  }
}

function trimmedState(raw) {
  const state = raw && typeof raw === 'object' ? raw : {}
  return {
    lastAttempt: Number(state.lastAttempt) || 0,
    lastSuccess: Number(state.lastSuccess) || 0,
    latest: trimmedRelease(state.latest),
    releases: Array.isArray(state.releases)
      ? state.releases.map(trimmedRelease).filter(Boolean).slice(0, MAX_RELEASES_KEPT)
      : [],
    startupChecks: Array.isArray(state.startupChecks)
      ? state.startupChecks.map(Number).filter(value => Number.isFinite(value) && value > 0).slice(-MAX_STARTUP_STAMPS)
      : [],
  }
}

/**
 * Background + on-demand release discovery.
 *
 * The class owns its persisted bookkeeping, the in-flight lock and the timer. It
 * never throws out of `check()`: every failure becomes a short `lastError`.
 *
 * `getCurrentVersion` is a function, not a value, because the version being
 * compared against belongs to the *gateway*, which can be upgraded (or restarted
 * into a different build) while this panel stays mounted.
 */
export class UpdateChecker {
  constructor({
    getCurrentVersion,
    statePath,
    getPreferences,
    savePreferences,
    log,
    fetcher,
    now,
  }) {
    this.getCurrentVersion = typeof getCurrentVersion === 'function'
      ? getCurrentVersion
      : () => String(getCurrentVersion ?? '').trim()
    this.statePath = statePath
    this.getPreferences = typeof getPreferences === 'function' ? getPreferences : () => ({})
    this.savePreferences = typeof savePreferences === 'function' ? savePreferences : () => {}
    this.log = typeof log === 'function' ? log : () => {}
    /** Test seam: replaces the whole network read. */
    this.fetcher = typeof fetcher === 'function' ? fetcher : null
    this.now = typeof now === 'function' ? now : () => Date.now()
    this.state = trimmedState(readJsonSafe(statePath))
    this.checking = false
    this.lastError = ''
    this.timer = null
    this.kickoff = null
    this.stopped = true
  }

  currentVersion() {
    return String(this.getCurrentVersion() ?? '').trim()
  }

  preferences() {
    const raw = this.getPreferences() ?? {}
    const background = raw.background === true
    // Only an *absent* preference means "the maintained repository" — which is
    // this plugin's own default. An explicit `none` is the user saying "do not
    // check", and must stay that way instead of being quietly re-enabled.
    const source = raw.source === undefined || raw.source === null
      ? normalizeSource({ type: 'github', value: GATEWAY_REPO_DEFAULT })
      : normalizeSource(raw.source)
    return { background, source }
  }

  /** Persist one preference change; the caller validates the source first. */
  setPreferences(patch) {
    const current = this.preferences()
    const next = {
      background: patch && typeof patch.background === 'boolean' ? patch.background : current.background,
      source: patch && patch.source !== undefined ? normalizeSource(patch.source) : current.source,
    }
    // A different source means the previous answer belongs to a different
    // question: keeping "9.9.9 is available" after the user switched source
    // would be a lie.
    if (next.source.type !== current.source.type || next.source.value !== current.source.value) {
      this.state.latest = null
      this.state.releases = []
      this.state.lastSuccess = 0
      this.lastError = ''
      this.persist()
    }
    this.savePreferences(next)
    return this.preferences()
  }

  status() {
    const version = this.currentVersion()
    const preferences = this.preferences()
    const source = describeSource(preferences.source)
    // Without a configured source there is no question to answer; never show a
    // stale answer left over from a source the user has since removed.
    const latest = source.configured ? this.state.latest : null
    const latestVersion = latest?.version ?? null
    const updateAvailable = Boolean(latestVersion && version && isNewer(latestVersion, version))
    const dueAt = this.state.lastAttempt ? this.state.lastAttempt + SCHEDULED_INTERVAL_MS : 0
    const releases = source.configured
      ? this.state.releases.map(row => ({ ...row, isCurrent: row.version === version, newer: isNewer(row.version, version) }))
      : []
    return {
      ok: true,
      currentVersion: version || null,
      latestVersion,
      latestTag: latest?.tag ?? '',
      updateAvailable,
      unknownCurrent: !version,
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
      portableZip: latest?.portableZip ?? '',
      hasChecksums: latest?.hasChecksums === true,
      assets: latest?.assets ?? [],
      releases,
      policy: {
        intervalHours: SCHEDULED_INTERVAL_MS / 3_600_000,
        startupBudget: STARTUP_BUDGET,
        startupWindowMinutes: STARTUP_WINDOW_MS / 60_000,
        timeoutSeconds: REQUEST_TIMEOUT_MS / 1000,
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
        releases: this.state.releases,
        startupChecks: this.state.startupChecks,
      })
    } catch (error) {
      // Bookkeeping must never break a completed check; the in-memory answer stands.
      this.log(`update state write failed: ${String(error?.message ?? error)}`)
    }
  }

  /**
   * Run one discovery.
   *
   * `manual` bypasses both windows (the user pressed the button), but never the
   * in-flight lock. `startup` bypasses the 24-hour window while staying inside
   * the hourly budget.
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
      const version = this.currentVersion()
      const read = this.fetcher
        ? { latest: normalizeRelease(await this.fetcher(source, version), version), releases: [] }
        : await readSource(preferences.source, version)
      if (!read || !read.latest) throw new Error('invalid manifest: no stable version')
      this.state.latest = trimmedRelease(read.latest)
      this.state.releases = (read.releases && read.releases.length > 0 ? read.releases : [read.latest])
        .map(trimmedRelease)
        .filter(Boolean)
        .slice(0, MAX_RELEASES_KEPT)
      this.state.lastSuccess = this.state.lastAttempt
      this.lastError = ''
      this.log(read.latest.newer
        ? `update available: ${read.latest.version} (running ${version || 'unknown'})`
        : `already up to date: ${version || 'unknown'}`)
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

// ---------------------------------------------------------------------------
// small local helpers (kept here so the Host half has one dependency)
// ---------------------------------------------------------------------------

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
}
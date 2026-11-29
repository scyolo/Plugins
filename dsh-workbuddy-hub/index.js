// dsh-workbuddy-hub — Host half.
//
// One job: be a trustworthy bridge between the DSH Web GUI and a local
// workbuddy2api-hub gateway (a separate Python project on the same machine).
//
// The gateway is a separate process on its own port (default 8788). Its panel API is guarded by
// a session token the browser never sees here: the panel password lives in this plugin's own
// store, and the Host logs in and keeps the bearer token in memory. That way the password is
// never exposed to page JavaScript, and a stale token is refreshed once automatically.
//
// Coexistence: this plugin inserts only its own Loader row, claims only the
// /api/workbuddy-hub/... route prefix, and writes only its own DSH_HOME files.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'

export const name = 'dsh-workbuddy-hub'

/** Version Plugin Manager installed; the panel shows it. */
const PLUGIN_VERSION = (() => {
  try {
    return String(JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0.0.0')
  } catch {
    return '0.0.0'
  }
})()

const API_PREFIX = '/api/workbuddy-hub'
const DEFAULT_BASE_URL = 'http://127.0.0.1:8788'
/** Endpoints the panel reads; grouped only for the health summary. */
const UPSTREAM_TIMEOUT_MS = 20_000

const ROUTES = {
  status: `${API_PREFIX}/status`,
  settings: `${API_PREFIX}/settings`,
  login: `${API_PREFIX}/login`,
  logout: `${API_PREFIX}/logout`,
  call: `${API_PREFIX}/call`,
  process: `${API_PREFIX}/process`,
}

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

function dshHome() {
  const fromEnv = process.env.DSH_HOME
  if (fromEnv) return fromEnv
  const home = process.env.USERPROFILE || process.env.HOME || process.cwd()
  return path.join(home, '.dsh')
}

function stateDir() {
  return path.join(dshHome(), 'workbuddy-hub')
}

function configPath() {
  return path.join(stateDir(), 'config.json')
}

/**
 * Where the gateway panel session token is cached.
 *
 * The gateway keeps panel logins in memory only, so its own restart invalidates
 * every token — and DSH restarting used to lose ours as well, which is why the
 * panel asked for the password again after every restart. Persisting the token
 * (never the password) here means the user types the password once.
 */
function tokenPath() {
  return path.join(stateDir(), 'panel-token.json')
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
}

function shorten(value, limit = 240) {
  const text = String(value ?? '')
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`
}

/** 127.0.0.1/::1 only: the panel calls this from the GUI, nothing else should reach it. */
function loopbackRequest(req) {
  const address = req.socket?.remoteAddress ?? ''
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) return false
  const host = String(req.headers?.host ?? '')
  const hostname = host.replace(/:\d+$/, '')
  return hostname === '' || hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readBody(req, limit = 2_000_000) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('请求体不是合法 JSON')
  }
}

// ---------------------------------------------------------------------------
// gateway client
// ---------------------------------------------------------------------------

/**
 * One gateway connection: base URL + the panel session.
 *
 * `token` lives in memory only. The gateway keeps panel tokens in its own memory too, so a
 * gateway restart invalidates ours; every call therefore retries exactly once after a 401 with
 * a fresh login, and reports `needsLogin` when the stored password no longer works.
 */
class GatewayClient {
  constructor() {
    this.baseUrl = DEFAULT_BASE_URL
    this.password = ''
    this.token = ''
    this.lastError = ''
    /** Where the session token is cached so a DSH restart keeps the login. */
    this.tokenFile = ''
  }

  configure({ baseUrl, password, tokenFile }) {
    const nextBase = normalizeBaseUrl(baseUrl)
    if (nextBase !== this.baseUrl) this.token = ''
    this.baseUrl = nextBase
    if (typeof password === 'string') {
      if (password !== this.password) this.token = ''
      this.password = password
    }
    if (typeof tokenFile === 'string' && tokenFile) {
      this.tokenFile = tokenFile
      // Only reuse a cached token if it was minted for this same gateway.
      if (!this.token) this.token = this.readCachedToken()
    }
  }

  /** Cached session token from disk, if it belongs to the configured gateway. */
  readCachedToken() {
    if (!this.tokenFile) return ''
    try {
      const raw = JSON.parse(fs.readFileSync(this.tokenFile, 'utf8'))
      if (!raw || typeof raw !== 'object') return ''
      if (normalizeBaseUrl(raw.baseUrl) !== this.baseUrl) return ''
      if (typeof raw.token !== 'string' || !raw.token) return ''
      return raw.token
    } catch {
      return ''
    }
  }

  writeCachedToken() {
    if (!this.tokenFile) return
    try {
      if (!this.token) {
        fs.rmSync(this.tokenFile, { force: true })
        return
      }
      fs.mkdirSync(path.dirname(this.tokenFile), { recursive: true })
      // Owner-only file: the token grants full panel access on this machine.
      fs.writeFileSync(this.tokenFile, JSON.stringify({
        baseUrl: this.baseUrl,
        token: this.token,
        savedAt: new Date().toISOString(),
      }), { encoding: 'utf8', mode: 0o600 })
    } catch {
      /* caching is best-effort; a failed write never blocks a login */
    }
  }

  forgetToken() {
    this.token = ''
    this.writeCachedToken()
  }

  get origin() {
    return this.baseUrl
  }

  /** Low-level JSON request against the gateway; `headers` may carry the panel token. */
  request(method, pathname, { body, headers = {}, timeout = UPSTREAM_TIMEOUT_MS } = {}) {
    const url = new URL(pathname, this.baseUrl)
    const transport = url.protocol === 'https:' ? https : http
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const requestHeaders = { Accept: 'application/json', ...headers }
    if (payload !== undefined) {
      requestHeaders['Content-Type'] = 'application/json'
      requestHeaders['Content-Length'] = Buffer.byteLength(payload)
    }
    return new Promise((resolve, reject) => {
      const req = transport.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port,
          path: `${url.pathname}${url.search}`,
          method,
          headers: requestHeaders,
          timeout,
        },
        res => {
          const chunks = []
          res.on('data', chunk => chunks.push(chunk))
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8')
            let data = null
            try {
              data = text ? JSON.parse(text) : null
            } catch {
              data = null
            }
            resolve({ status: res.statusCode ?? 0, data, text })
          })
        },
      )
      req.on('timeout', () => req.destroy(new Error(`网关 ${timeout} ms 未响应`)))
      req.on('error', error => reject(error))
      if (payload !== undefined) req.write(payload)
      req.end()
    })
  }

  /** Log in and keep the session token. Returns { ok, error? }. */
  async login(password = this.password) {
    if (!password) return { ok: false, error: '未配置面板密码' }
    let result
    try {
      result = await this.request('POST', '/panel/login', { body: { password } })
    } catch (error) {
      this.lastError = safeMessage(error)
      return { ok: false, error: this.lastError }
    }
    const token = result.data?.token
    if (result.status === 200 && token) {
      this.token = String(token)
      this.password = password
      this.lastError = ''
      this.writeCachedToken()
      return { ok: true, usingDefaultPassword: result.data?.using_default_password === true }
    }
    this.token = ''
    this.lastError = result.status === 401
      ? '面板密码不正确'
      : (errorText(result.data?.error) || `HTTP ${result.status}`)
    return { ok: false, error: this.lastError, status: result.status }
  }

  /**
   * Call a gateway endpoint as the panel.
   *
   * `body` is only sent when defined. A 401 triggers one re-login and one retry, because the
   * only common 401 here is a token the gateway forgot on restart.
   */
  async call(method, pathname, body) {
    const send = () =>
      this.request(method, pathname, {
        body,
        headers: this.token ? { 'X-Panel-Token': this.token } : {},
      })
    let result
    try {
      result = await send()
    } catch (error) {
      this.lastError = safeMessage(error)
      return { ok: false, status: 0, data: null, error: this.lastError, unreachable: true }
    }
    if (result.status === 401) {
      const relogin = await this.login()
      if (!relogin.ok) {
        return { ok: false, status: 401, data: result.data, error: relogin.error, needsLogin: true }
      }
      try {
        result = await send()
      } catch (error) {
        this.lastError = safeMessage(error)
        return { ok: false, status: 0, data: null, error: this.lastError, unreachable: true }
      }
    }
    const ok = result.status >= 200 && result.status < 300
    return {
      ok,
      status: result.status,
      data: result.data,
      error: ok ? undefined : (errorText(result.data?.error) || errorText(result.data?.message) || `HTTP ${result.status}`),
    }
  }

  /** Cheap reachability probe: /health is outside the panel gate. */
  async health() {
    try {
      const result = await this.request('GET', '/health', { timeout: 5000 })
      return { reachable: result.status >= 200 && result.status < 300, status: result.status, data: result.data }
    } catch (error) {
      return { reachable: false, status: 0, error: safeMessage(error) }
    }
  }
}

function safeMessage(error) {
  const text = String(error?.message ?? error ?? 'unknown error')
  if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH/i.test(text)) return '网关未运行或端口未监听'
  if (/ENOTFOUND|EAI_AGAIN/i.test(text)) return '网关地址无法解析'
  if (/ETIMEDOUT|timeout/i.test(text)) return '网关响应超时'
  return shorten(text, 200)
}

/**
 * Flatten a gateway error into displayable text.
 *
 * The gateway reports failures as `{"error": {"message": …, "type": …, "code": …}}`,
 * so passing the value through untouched would surface `[object Object]` in the
 * panel. Keep the useful part and fall back to compact JSON for anything shape
 * we do not recognise.
 */
function errorText(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'object') {
    for (const key of ['message', 'msg', 'detail', 'error', 'displayMsg']) {
      const found = value[key]
      if (typeof found === 'string' && found) return found
    }
    try {
      return shorten(JSON.stringify(value), 320)
    } catch {
      return ''
    }
  }
  return ''
}

function normalizeBaseUrl(input) {
  const raw = String(input ?? '').trim()
  if (!raw) return DEFAULT_BASE_URL
  let text = raw
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`
  try {
    const url = new URL(text)
    return `${url.protocol}//${url.host}`
  } catch {
    return DEFAULT_BASE_URL
  }
}

// ---------------------------------------------------------------------------
// gateway process control (start / stop the Python gateway)
// ---------------------------------------------------------------------------

/**
 * Optional convenience: launch a gateway checkout the user points us at.
 *
 * This never runs a shell string built from user input. It runs the recorded launcher
 * (default `start-wb-proxy-visible.bat`, or `python -m wb_proxy --port N`) with a fixed
 * argument list, in the recorded directory, and tracks only the child it started.
 */
class ProcessHost {
  constructor() {
    this.child = null
    this.lastStartAt = ''
    this.lastExit = null
    this.logTail = []
    /** Port and directory of the last gateway we managed, for re-adoption. */
    this.port = 0
    this.directory = ''
  }

  get running() {
    return this.child !== null && this.child.exitCode === null && this.child.signalCode === null
  }

  view() {
    const recorded = this.running ? null : this.readRecordedPid()
    return {
      running: this.running,
      pid: this.running ? this.child.pid : null,
      startedAt: this.lastStartAt || null,
      lastExit: this.lastExit,
      tail: this.logTail.slice(-120),
      // A gateway this plugin started in an earlier activation: it is alive but
      // our child handle is not, so it can still be stopped by recorded PID.
      adopted: recorded ? { pid: recorded.pid, startedAt: recorded.startedAt } : null,
    }
  }

  start(config, { port }) {
    if (this.running) return { ok: false, error: '已经由本插件启动了一个网关进程' }
    const directory = String(config.gatewayDir ?? '').trim()
    if (!directory) return { ok: false, error: '尚未配置网关目录（设置 → 连接）' }
    if (!fs.existsSync(directory)) return { ok: false, error: `网关目录不存在：${directory}` }

    const launcher = String(config.launcher ?? '').trim()
    let command
    let args
    if (launcher) {
      const scriptPath = path.isAbsolute(launcher) ? launcher : path.join(directory, launcher)
      if (!fs.existsSync(scriptPath)) return { ok: false, error: `启动脚本不存在：${scriptPath}` }
      command = /\.ps1$/i.test(scriptPath) ? 'powershell' : 'cmd'
      args = /\.ps1$/i.test(scriptPath)
        ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath]
        : ['/c', scriptPath]
    } else {
      // The portable build ships its own runtime under `python/`. Prefer it, so
      // the panel can start the gateway on a machine with no Python on PATH and
      // without opening a separate console window.
      const bundled = [
        path.join(directory, 'python', 'python.exe'),
        path.join(directory, 'python', 'bin', 'python3'),
        path.join(directory, 'python', 'python'),
      ].find(candidate => fs.existsSync(candidate))
      command = bundled || (process.platform === 'win32' ? 'python' : 'python3')
      args = ['-m', 'wb_proxy', '--port', String(port)]
    }

    const { spawn: spawnChild } = this.constructor.runtime
    this.logTail = []
    try {
      this.child = spawnChild(command, args, {
        cwd: directory,
        windowsHide: true,
        // Detached so the gateway survives DSH exiting or reloading the plugin:
        // it is a long-lived service the panel merely controls, not a job whose
        // life is tied to this process. `unref` then lets Node exit without it.
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      this.child.unref?.()
    } catch (error) {
      return { ok: false, error: safeMessage(error) }
    }
    this.lastStartAt = new Date().toISOString()
    this.lastExit = null
    this.port = Number(port) || 0
    this.directory = directory
    // Record the PID so a later activation of this plugin can still stop or
    // report the gateway even though the child handle is gone.
    this.recordPid(this.child.pid)
    const capture = chunk => {
      const text = chunk.toString('utf8')
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) this.logTail.push(line)
      }
      if (this.logTail.length > 400) this.logTail = this.logTail.slice(-200)
    }
    this.child.stdout?.on('data', capture)
    this.child.stderr?.on('data', capture)
    this.child.on('exit', (code, signal) => {
      this.lastExit = { code, signal, at: new Date().toISOString() }
      this.child = null
    })
    this.child.on('error', error => {
      this.logTail.push(`[spawn error] ${safeMessage(error)}`)
      this.lastExit = { code: null, signal: null, at: new Date().toISOString(), error: safeMessage(error) }
      this.child = null
    })
    return { ok: true, pid: this.child.pid, command, args, cwd: directory }
  }

  async stop(options) {
    // `port` / `directory` let a freshly activated plugin find a gateway that an
    // earlier activation started, when no child handle and no PID file exist.
    if (options && options.port) this.port = Number(options.port) || this.port
    if (options && options.directory) this.directory = String(options.directory)
    if (!this.running) {
      // The gateway may have been started by a previous activation of this plugin.
      // Its PID is recorded on disk so a reload can still stop it; otherwise the
      // user would be stuck with a gateway the panel refuses to shut down.
      const recorded = this.readRecordedPid()
      if (recorded) {
        const stopped = await this.stopPid(recorded.pid)
        if (stopped) {
          this.clearRecordedPid()
          return { ok: true, stoppedRecordedPid: recorded.pid }
        }
      }
      // Last resort: the gateway from a previous activation that predates PID
      // recording. Only a process whose executable lives in the configured
      // gateway directory is ever matched, so this cannot hit an unrelated program.
      const byPort = this.findGatewayByPort(this.port, this.directory)
      if (byPort) {
        const stopped = await this.stopPid(byPort.pid)
        if (stopped) {
          this.clearRecordedPid()
          return { ok: true, stoppedRecordedPid: byPort.pid }
        }
      }
      return { ok: false, error: '没有由本插件启动的网关进程' }
    }
    const child = this.child
    try {
      const ok = await this.stopPid(child.pid)
      // taskkill returning does not mean the child's `exit` event has fired yet;
      // without waiting, the caller would report a stopped gateway as still
      // running and the panel would keep showing a live PID.
      if (this.child === child) {
        await new Promise(resolve => {
          const done = () => resolve()
          child.once('exit', done)
          child.once('error', done)
          setTimeout(done, 3000)
        })
      }
      if (this.child === child) this.child = null
      this.clearRecordedPid()
      return { ok }
    } catch (error) {
      return { ok: false, error: safeMessage(error) }
    }
  }

  /** Kill a process tree by PID. Returns true when the kill command succeeded. */
  async stopPid(pid) {
    if (!pid) return false
    if (process.platform === 'win32') {
      const { spawn: spawnChild } = this.constructor.runtime
      return new Promise(resolve => {
        let settled = false
        const killer = spawnChild('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
        killer.on('exit', code => { if (!settled) { settled = true; resolve(code === 0) } })
        killer.on('error', () => { if (!settled) { settled = true; resolve(false) } })
        setTimeout(() => { if (!settled) { settled = true; resolve(false) } }, 8000)
      })
    }
    try {
      process.kill(pid, 'SIGTERM')
      return true
    } catch {
      return false
    }
  }

  /** PID recorded from a previous activation, if that process is still ours. */
  readRecordedPid() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.pidFile(), 'utf8'))
      const pid = Number(raw && raw.pid)
      if (!Number.isInteger(pid) || pid <= 0) return null
      // Confirm something with that PID is still listening before trusting it.
      try {
        process.kill(pid, 0)
      } catch {
        return null
      }
      return { pid, startedAt: raw.startedAt || null }
    } catch {
      return null
    }
  }

  /**
   * Find the process listening on `port`, but only accept it when it is the Python
   * gateway from the configured directory.
   *
   * Needed for a gateway started before PID recording existed (or by a build that
   * predates it): without this the panel would insist there is no process to stop
   * while the port is plainly occupied. Matching on the executable path keeps the
   * rule narrow — the panel never kills an unrelated program that happens to hold
   * the port.
   */
  findGatewayByPort(port, directory) {
    if (process.platform !== 'win32' || !port || !directory) return null
    const run = (file, args) => {
      const { execFileSync } = this.constructor.runtime
      return execFileSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 8000 })
    }
    try {
      const output = run('netstat', ['-ano', '-p', 'TCP'])
      const pattern = new RegExp(`:${port}\\s+\\S+\\s+LISTENING\\s+(\\d+)`, 'i')
      const match = output.match(pattern)
      if (!match) return null
      const pid = Number(match[1])
      if (!Number.isInteger(pid) || pid <= 0) return null

      // `tasklist` reports only the image name, so it cannot prove *which* python
      // holds the port. Ask for the real executable path instead, and accept the
      // process only when that path sits inside the gateway directory.
      let executable = ''
      try {
        const out = run('powershell', [
          '-NoProfile', '-NonInteractive', '-Command',
          `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").ExecutablePath`,
        ])
        executable = out.trim()
      } catch {
        executable = ''
      }
      if (!executable) return null

      const normalise = value => path.resolve(value).toLowerCase().replace(/[\\/]+$/, '')
      const owner = normalise(executable)
      const root = normalise(directory)
      const inside = owner === root || owner.startsWith(`${root}${path.sep}`)
      if (!inside) return null
      return { pid, executable }
    } catch {
      return null
    }
  }

  recordPid(pid) {
    try {
      fs.mkdirSync(path.dirname(this.pidFile()), { recursive: true })
      fs.writeFileSync(this.pidFile(), JSON.stringify({ pid, startedAt: new Date().toISOString() }), 'utf8')
    } catch {
      /* best effort */
    }
  }

  clearRecordedPid() {
    try {
      fs.rmSync(this.pidFile(), { force: true })
    } catch {
      /* best effort */
    }
  }

  pidFile() {
    return path.join(stateDir(), 'gateway.pid')
  }
}

/** Real spawn, injected so the class stays separable from the module's imports. */
ProcessHost.runtime = { spawn, execFileSync }

// ---------------------------------------------------------------------------
// config
// ---------------------------------------------------------------------------

/** The launcher an earlier build wrote by default; migrated to "unset" on load. */
const LEGACY_VISIBLE_LAUNCHER = 'start-wb-proxy-visible.bat'

const DEFAULT_CONFIG = {
  baseUrl: DEFAULT_BASE_URL,
  /** Stored so the Host can log in without the browser ever holding the password. */
  panelPassword: '',
  gatewayDir: '',
  /** Empty = run `python -m wb_proxy` from the gateway directory. */
  launcher: '',
  autoLogin: true,
  /** Panels that poll on a timer and how often (seconds); surfaced in 设置 → 刷新. */
  pollSeconds: 15,
}

/**
 * Locate a gateway checkout without asking the user to type a path.
 *
 * Checked in order: the explicit environment override, a directory inside the DSH
 * home, then any `wb-proxy` directory under the common WorkBuddy folders. Only
 * directories that actually contain `wb_proxy.py` are accepted, so a stale path
 * never becomes the launch target.
 */
function detectGatewayDir() {
  const candidates = []
  if (process.env.WB_GATEWAY_DIR) candidates.push(process.env.WB_GATEWAY_DIR)
  candidates.push(path.join(dshHome(), 'workbuddy-gateway'))

  const parents = [
    path.join(process.env.USERPROFILE || process.env.HOME || '', 'WorkBuddy'),
    path.join(process.env.USERPROFILE || process.env.HOME || '', 'Downloads'),
  ]
  for (const parent of parents) {
    try {
      if (!parent || !fs.existsSync(parent)) continue
      for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        candidates.push(path.join(parent, entry.name, 'wb-proxy'))
        candidates.push(path.join(parent, entry.name))
      }
    } catch {
      /* an unreadable parent simply yields no candidates */
    }
  }

  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(path.join(candidate, 'wb_proxy.py'))) return candidate
    } catch {
      /* keep looking */
    }
  }
  return ''
}

function loadConfig() {
  const raw = readJson(configPath(), {})
  const merged = { ...DEFAULT_CONFIG, ...(raw && typeof raw === 'object' ? raw : {}) }
  merged.baseUrl = normalizeBaseUrl(merged.baseUrl)
  merged.pollSeconds = clampNumber(merged.pollSeconds, 5, 300, DEFAULT_CONFIG.pollSeconds)
  // Fill an empty gateway directory by discovery, so the panel can start the
  // gateway on a fresh install without the user pasting a path first. An
  // explicit value from the user always wins and is never overwritten.
  // Fill an empty gateway directory by discovery, so the panel can start the
  // gateway on a fresh install without the user pasting a path first. An
  // explicit value from the user always wins and is never overwritten.
  //
  // `gatewayDirDetected` is persisted alongside the path: without it, a directory
  // that discovery found would look "user supplied" on the next load, and a moved
  // checkout would never be re-discovered.
  let explicit = String(merged.gatewayDir ?? '').trim()
  if (explicit && merged.gatewayDirDetected === true && !fs.existsSync(explicit)) {
    // A previously discovered directory has gone away: look again.
    explicit = ''
    merged.gatewayDir = ''
  }
  // A stored path that discovery would also find is treated as discovered, even
  // when an older build persisted `gatewayDirDetected: false` before this field
  // existed. Without this, a real discovery result keeps announcing itself as a
  // hand-typed path and never re-runs when the checkout moves.
  if (explicit && merged.gatewayDirDetected !== true) {
    const discovered = detectGatewayDir()
    if (discovered && path.resolve(discovered) === path.resolve(explicit)) {
      merged.gatewayDirDetected = true
    }
  }
  merged.gatewayDirDetected = merged.gatewayDirDetected === true || !explicit
  if (!explicit) merged.gatewayDir = detectGatewayDir()
  // Earlier builds defaulted to the `-visible` launcher, which opens a console
  // window. Treat that stored value as "unset" so upgrades stop popping windows
  // instead of keeping the old behaviour forever.
  if (String(merged.launcher ?? '').trim() === LEGACY_VISIBLE_LAUNCHER) merged.launcher = ''
  return merged
}

function saveConfig(next) {
  writeJson(configPath(), next || {})
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

/** What the panel is allowed to know about the stored config (never the password itself). */
function publicConfig(config) {
  return {
    baseUrl: config.baseUrl,
    gatewayDir: config.gatewayDir,
    launcher: config.launcher,
    autoLogin: config.autoLogin,
    pollSeconds: config.pollSeconds,
    panelPasswordConfigured: Boolean(config.panelPassword),
    configPath: configPath(),
    /** True when gatewayDir came from discovery rather than the user. */
    gatewayDirDetected: config.gatewayDirDetected === true,
  }
}

// ---------------------------------------------------------------------------
// plugin
// ---------------------------------------------------------------------------

export function apply(ctx, config = {}) {
  let current = loadConfig()
  if (config.baseUrl) current.baseUrl = normalizeBaseUrl(config.baseUrl)
  if (config.panelPassword) current.panelPassword = String(config.panelPassword)
  if (config.gatewayDir) current.gatewayDir = String(config.gatewayDir)
  if (config.launcher) current.launcher = String(config.launcher)

  const client = new GatewayClient()
  client.configure({ baseUrl: current.baseUrl, password: current.panelPassword, tokenFile: tokenPath() })
  const processes = new ProcessHost()

  // Log in once at activation so the panel does not open showing "未登录" while a
  // working password sits right there in the config. Failure is not fatal: every
  // call retries its own login, and the panel reports the reason.
  if (current.autoLogin && current.panelPassword) {
    void client.login().catch(() => {})
  }

  ctx.inject(['webServer'], webCtx => {
    const disposers = []
    const route = (pathname, handler) => {
      disposers.push(webCtx.webServer.register({ kind: 'exact', path: pathname, handler }))
    }
    const guard = handler => async (req, res) => {
      if (!loopbackRequest(req)) {
        sendJson(res, 403, { ok: false, error: 'request-not-trusted' })
        return
      }
      try {
        await handler(req, res)
      } catch (error) {
        ctx.logger?.warn?.(`workbuddy-hub route failed: ${shorten(error?.message ?? error)}`)
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: shorten(error?.message ?? error) })
        else res.end()
      }
    }

    // --- status: what the panel header needs, in one round trip -------------
    route(ROUTES.status, guard(async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const health = await client.health()
      const process = processes.view()
      sendJson(res, 200, {
        ok: true,
        plugin: { version: PLUGIN_VERSION, name },
        config: publicConfig(current),
        gateway: {
          reachable: health.reachable,
          status: health.status,
          error: health.error,
          health: health.data,
          authenticated: Boolean(client.token),
          lastError: client.lastError || undefined,
        },
        process,
      })
    }))

    // --- settings -----------------------------------------------------------
    route(ROUTES.settings, guard(async (req, res) => {
      if (req.method === 'GET') {
        return sendJson(res, 200, { ok: true, config: publicConfig(current) })
      }
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const next = { ...current }
      if (body.baseUrl !== undefined) next.baseUrl = normalizeBaseUrl(body.baseUrl)
      if (body.gatewayDir !== undefined) {
        const typed = String(body.gatewayDir ?? '').trim()
        // Saving an explicit path makes it user-owned; saving an empty one hands
        // the field back to discovery rather than pinning a stale directory.
        next.gatewayDirDetected = !typed
        next.gatewayDir = typed || detectGatewayDir()
      }
      if (body.launcher !== undefined) next.launcher = String(body.launcher ?? '').trim()
      if (body.autoLogin !== undefined) next.autoLogin = body.autoLogin === true
      if (body.pollSeconds !== undefined) next.pollSeconds = clampNumber(body.pollSeconds, 5, 300, current.pollSeconds)
      // An empty password field means "keep the stored one"; null clears it.
      if (body.panelPassword === null) next.panelPassword = ''
      else if (typeof body.panelPassword === 'string' && body.panelPassword !== '') next.panelPassword = body.panelPassword
      current = next
      saveConfig(current)
      client.configure({ baseUrl: current.baseUrl, password: current.panelPassword, tokenFile: tokenPath() })
      const login = current.autoLogin ? await client.login() : { ok: false }
      sendJson(res, 200, {
        ok: true,
        config: publicConfig(current),
        login: { ok: login.ok === true, error: login.error },
      })
    }))

    // --- explicit login / logout, used by the settings card -----------------
    route(ROUTES.login, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req).catch(() => ({}))
      const password = typeof body?.password === 'string' && body.password ? body.password : current.panelPassword
      const result = await client.login(password)
      if (result.ok) {
        // Remembering the password here is what makes the panel ask only once:
        // the next activation can log in without any prompt.
        current = { ...current, panelPassword: password, autoLogin: true }
        saveConfig(current)
      }
      sendJson(res, result.ok ? 200 : 401, {
        ok: result.ok === true,
        error: result.error,
        usingDefaultPassword: result.usingDefaultPassword === true,
        remembered: result.ok === true,
        config: publicConfig(current),
      })
    }))

    route(ROUTES.logout, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      if (client.token) await client.call('POST', '/panel/logout')
      // Drop the cached token too, or a sign-out would silently sign back in on
      // the next activation.
      client.forgetToken()
      sendJson(res, 200, { ok: true })
    }))

    // --- the generic passthrough the panel actually uses -------------------
    route(ROUTES.call, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const rawPath = String(body.path ?? '')
      // Normalise BEFORE the allow-list check. `new URL('/accounts/../v1/chat/completions', …)`
      // resolves to '/v1/chat/completions', so checking the raw string would let a
      // traversal reach the data plane while looking like a panel route.
      const pathname = normalizePanelPath(rawPath)
      if (!pathname) return sendJson(res, 400, { ok: false, error: `path 非法：${rawPath}` })
      // Only the gateway's own management/read surface; the OpenAI data plane stays out of the UI.
      if (!isAllowedPanelPath(pathname)) {
        return sendJson(res, 403, { ok: false, error: `该路径不由面板代理：${pathname}` })
      }
      const method = String(body.method ?? 'GET').toUpperCase()
      if (!['GET', 'POST', 'DELETE'].includes(method)) {
        return sendJson(res, 400, { ok: false, error: `不支持的方法：${method}` })
      }
      const query = body.query && typeof body.query === 'object' ? body.query : null
      const target = query ? `${pathname}${toQueryString(query)}` : pathname
      const payload = method === 'GET' ? undefined : (body.body ?? {})
      const result = await client.call(method, target, payload)
      sendJson(res, result.ok ? 200 : (result.status || 502), {
        ok: result.ok,
        status: result.status,
        data: result.data,
        error: result.error,
        needsLogin: result.needsLogin === true,
        unreachable: result.unreachable === true,
      })
    }))

    // --- gateway process control -------------------------------------------
    route(ROUTES.process, guard(async (req, res) => {
      if (req.method === 'GET') {
        const health = await client.health()
        return sendJson(res, 200, {
          ok: true,
          process: processes.view(),
          gateway: { reachable: health.reachable, status: health.status, error: health.error },
          config: { gatewayDir: current.gatewayDir, detected: publicConfig(current).gatewayDirDetected },
        })
      }
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const action = String(body.action ?? '')

      if (action === 'start') {
        // The gateway may already be running from a previous activation or started
        // by hand. Spawning a second copy would just fail to bind the port, so
        // report the existing one as already up and log in instead.
        const pre = await client.health()
        if (pre.reachable) {
          if (current.autoLogin) await client.login()
          return sendJson(res, 200, {
            ok: true,
            ready: true,
            alreadyRunning: true,
            process: processes.view(),
            gateway: { reachable: true, health: pre.data, error: undefined },
          })
        }
        // Re-detect when the stored directory has gone missing, so a moved
        // checkout does not require a settings round trip to fix.
        if (!current.gatewayDir || !fs.existsSync(current.gatewayDir)) {
          const found = detectGatewayDir()
          if (found) current = { ...current, gatewayDir: found }
        }
        const started = processes.start(current, { port: portOf(current.baseUrl) })
        if (!started.ok) {
          return sendJson(res, 400, { ok: false, error: started.error, process: processes.view() })
        }
        // "A process was spawned" is not "the gateway answers": poll /health for a
        // few seconds and report which of the two actually happened.
        let health = { reachable: false }
        for (let attempt = 0; attempt < 24; attempt += 1) {
          await new Promise(resolve => setTimeout(resolve, 500))
          health = await client.health()
          if (health.reachable) break
        }
        if (health.reachable) {
          if (current.autoLogin) await client.login()
        }
        return sendJson(res, health.reachable ? 200 : 202, {
          ok: true,
          ready: health.reachable,
          process: processes.view(),
          started,
          gateway: { reachable: health.reachable, health: health.data, error: health.error },
        })
      }

      if (action === 'stop') {
        const stopped = await processes.stop({ port: portOf(current.baseUrl), directory: current.gatewayDir })
        return sendJson(res, stopped.ok ? 200 : 400, { ok: stopped.ok, error: stopped.error, process: processes.view() })
      }

      if (action === 'probe') {
        const health = await client.health()
        return sendJson(res, 200, { ok: health.reachable, gateway: { reachable: health.reachable, status: health.status, error: health.error, health: health.data } })
      }

      if (action === 'detect') {
        const found = detectGatewayDir()
        if (!found) {
          return sendJson(res, 404, { ok: false, error: '没有找到包含 wb_proxy.py 的网关目录' })
        }
        current = { ...current, gatewayDir: found, gatewayDirDetected: true }
        saveConfig(current)
        return sendJson(res, 200, { ok: true, config: publicConfig(current) })
      }

      return sendJson(res, 400, { ok: false, error: '未知操作，可用 start / stop / probe / detect' })
    }))

    ctx.effect(() => () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          /* already gone */
        }
      }
      // Do NOT stop the gateway here. Disabling or reloading the plugin used to
      // kill the Python process it had started, so a plugin reload looked like
      // "the gateway died and now I am asked for the password again". The gateway
      // outlives the plugin; stop it explicitly from 设置 → 网关进程.
    })
  })
}

/** The gateway treats these prefixes as panel-only; anything else is the OpenAI data plane. */
const PANEL_PATH_PREFIXES = [
  '/accounts',
  '/usage',
  '/activity',
  '/tasks',
  '/scheduler',
  '/settings',
  '/updates',
  '/logs',
  '/console',
  '/pricing',
  '/agents',
  '/codearts',
  '/proxy',
  '/quota-scan',
  '/catalog',
  '/models',
]

/**
 * Data-plane paths that are nonetheless safe read-only metadata.
 *
 * `/v1/models` only lists the catalog, and the gateway's own `_key_ok()` accepts
 * an authenticated panel session for it — so the panel can render the model
 * catalog without ever holding an API key. Every other `/v1/…` path (chat,
 * responses, images, videos) stays blocked.
 */
const READ_ONLY_DATA_PLANE_PATHS = ['/v1/models']

function isAllowedPanelPath(pathname) {
  if (pathname === '/health' || pathname === '/realm' || pathname === '/panel/status') return true
  if (READ_ONLY_DATA_PLANE_PATHS.includes(pathname)) return true
  return PANEL_PATH_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

/**
 * Reduce a caller-supplied path to the exact pathname that will be requested.
 *
 * Returns `null` for anything that is not an unambiguous, already-canonical
 * absolute path: a query string belongs in `query`, and `..` segments are
 * rejected outright rather than silently resolved, so the allow-list can never
 * be evaluated against a different path than the one actually fetched.
 */
function normalizePanelPath(input) {
  const raw = String(input ?? '')
  if (!raw.startsWith('/') || raw.startsWith('//')) return null
  if (raw.includes('?') || raw.includes('#') || raw.includes('\\')) return null
  if (raw.split('/').some(segment => segment === '..' || segment === '.')) return null
  let pathname
  try {
    pathname = new URL(raw, 'http://gateway.invalid').pathname
  } catch {
    return null
  }
  // Belt and braces: if normalisation changed the string, something was hidden in it.
  if (pathname !== raw) return null
  return pathname
}

function toQueryString(query) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) if (item !== '' && item != null) params.append(key, String(item))
    } else {
      params.set(key, String(value))
    }
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

function portOf(baseUrl) {
  try {
    const url = new URL(baseUrl)
    if (url.port) return Number(url.port)
    return url.protocol === 'https:' ? 443 : 80
  } catch {
    return 8788
  }
}





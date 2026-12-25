// dsh-confluence-hub — Host half.
//
// One job: be a trustworthy bridge between the DSH Web GUI and a local
// workbuddy2api-hub gateway (a separate Python project checkout).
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
import { applyCodeArts } from './lib/codearts/index.js'
import { applyChannels } from './lib/channels/index.js'
import { applyClients } from './lib/clients/index.js'
import { applyGitHub } from './lib/github/index.js'
import {
  GATEWAY_REPO_DEFAULT,
  UpdateChecker,
  normalizeSource,
  sourceRepository,
} from './lib/updates.js'
import {
  DEFAULT_WATCH_MS,
  ModelWatcher,
  compareRealms,
  loadModelState,
  modelsFromPayload,
  modelStatePath,
  realmSnapshot,
  recordReading,
  saveModelState,
} from './lib/models.js'
import {
  freeFirstOrder,
  readUpstreamTruth,
} from './lib/upstream-pricing.js'
import {
  READ_TIMEOUT_MS,
  gatewayTimeout,
} from './lib/timeouts.js'
import { PluginSelfUpdater, SELF_UPDATE_STATE_FILE } from './lib/self-update.js'

export const name = 'dsh-confluence-hub'

/** Version Plugin Manager installed; the panel shows it. */
const PLUGIN_VERSION = (() => {
  try {
    return String(JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0.0.0')
  } catch {
    return '0.0.0'
  }
})()

// Per-call timeouts live in lib/timeouts.js: reads fail fast, account-pool
// actions get a long budget, and catalogue pulls their own. A single 20 s
// timeout used to turn a successful 22 s credit sweep into a false timeout.
const API_PREFIX = '/api/workbuddy-hub'
const DEFAULT_BASE_URL = 'http://127.0.0.1:8788'
/** Stable WorkBuddy request id; 1214 upgrades the backend behind this id. */
const DEEPSEEK_FLASH_MODEL = 'deepseek-v4.1-flash'

const ROUTES = {
  status: `${API_PREFIX}/status`,
  settings: `${API_PREFIX}/settings`,
  login: `${API_PREFIX}/login`,
  logout: `${API_PREFIX}/logout`,
  call: `${API_PREFIX}/call`,
  download: `${API_PREFIX}/download`,
  process: `${API_PREFIX}/process`,
  update: `${API_PREFIX}/update`,
  updateCheck: `${API_PREFIX}/update/check`,
  updatePreferences: `${API_PREFIX}/update/preferences`,
  pluginUpdate: `${API_PREFIX}/plugin-update`,
  pluginUpdateCheck: `${API_PREFIX}/plugin-update/check`,
  pluginUpdateInstall: `${API_PREFIX}/plugin-update/install`,
  pluginUpdatePreferences: `${API_PREFIX}/plugin-update/preferences`,
  pluginUpdateMarket: `${API_PREFIX}/plugin-update/market`,
  models: `${API_PREFIX}/models`,
  modelRouting: `${API_PREFIX}/model-routing`,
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

/** Where release discovery keeps its bookkeeping. Never holds a response body. */
function updateStatePath() {
  return path.join(stateDir(), 'update-state.json')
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
  request(method, pathname, { body, headers = {}, timeout = READ_TIMEOUT_MS } = {}) {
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
            // The `Server` header is the only place the gateway states its build
            // (`wb-proxy/2.3.5`) on a route that needs no panel session, so it is
            // kept: `/health` is what the panel polls, and a version read from
            // there survives a gateway restart into a different build.
            resolve({ status: res.statusCode ?? 0, data, text, headers: res.headers })
          })
        },
      )
      req.on('timeout', () => req.destroy(new Error(`网关 ${Math.round(timeout / 1000)} 秒未响应（${pathname}）`)))
      req.on('error', error => reject(error))
      if (payload !== undefined) req.write(payload)
      req.end()
    })
  }

  /**
   * Fetch one gateway file (a ZIP backup, a log export) as a raw byte stream.
   *
   * Separate from `request()` on purpose: that one parses JSON and would turn a
   * 20 MB archive into a string. This one streams the response as-is and hands the
   * headers back, so the Host can pass Content-Type / Content-Disposition through
   * to the browser instead of inventing a filename.
   */
  openFile(pathname, { timeout = 120_000 } = {}) {
    const url = new URL(pathname, this.baseUrl)
    const transport = url.protocol === 'https:' ? https : http
    const headers = { Accept: '*/*' }
    if (this.token) headers['X-Panel-Token'] = this.token
    return new Promise((resolve, reject) => {
      const req = transport.request({
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers,
        timeout,
      }, res => resolve({ status: res.statusCode ?? 0, headers: res.headers, stream: res }))
      req.on('timeout', () => req.destroy(new Error(`网关 ${Math.round(timeout / 1000)} 秒未响应（${pathname}）`)))
      req.on('error', reject)
      req.end()
    })
  }

  /** Log in and keep the session token. Returns { ok, error? }. */
  async login(password = this.password) {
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
   * only common 401 here is a token the gateway forgot on restart. `timeout` is chosen per
   * route by the caller (lib/timeouts.js): a credit sweep or a daily-task pass needs far
   * longer than a polled read.
   */
  async call(method, pathname, body, { timeout = READ_TIMEOUT_MS } = {}) {
    const send = () =>
      this.request(method, pathname, {
        body,
        headers: this.token ? { 'X-Panel-Token': this.token } : {},
        timeout,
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
      // The gateway names its build in the `Server` header and nowhere else on an
      // unauthenticated route. Reading it here means the 版本 card has a real
      // version even before anyone logs in — and keeps reading it after the
      // gateway is upgraded underneath the panel.
      const server = String(result.headers?.server ?? '')
      const match = /wb-proxy\/(\d+\.\d+\.\d+)/i.exec(server)
      return {
        reachable: result.status >= 200 && result.status < 300,
        status: result.status,
        data: result.data,
        version: match ? match[1] : '',
      }
    } catch (error) {
      return { reachable: false, status: 0, error: safeMessage(error), version: '' }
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

  start(config, { port, extraEnv }) {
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
    // `extraEnv` only ever carries values this plugin owns (currently the update
    // repository the gateway should check). Nothing from the browser reaches it.
    const env = { ...process.env, ...(extraEnv && typeof extraEnv === 'object' ? extraEnv : {}) }
    try {
      this.child = spawnChild(command, args, {
        cwd: directory,
        windowsHide: true,
        // Detached so the gateway survives DSH exiting or reloading the plugin:
        // it is a long-lived service the panel merely controls, not a job whose
        // life is tied to this process. `unref` then lets Node exit without it.
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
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
  /**
   * The repository the gateway's *own* update chain should use.
   *
   * An installation made from the v2.0.1/v2.1.x portable package still ships
   * `wb_updates.DEFAULT_REPOSITORY = ardeyouxipianyi/workbuddy2api-hub`, which no
   * longer exists: its check answers `HTTP 404`, and its install helper would
   * download the portable zip from the same dead repository. Starting the gateway
   * with `WB_UPDATE_REPO` pointed at the maintained repository is what makes the
   * gateway's own 检查更新 / 安装 buttons work, without editing files inside the
   * gateway checkout. Empty = leave the gateway's built-in default alone.
   */
  updateRepo: GATEWAY_REPO_DEFAULT,
  /**
   * Versions of the update-chain repository the gateway was started with, per
   * gateway directory. Only used to notice that a running gateway predates the
   * current setting, so the panel can say "restart to apply" instead of silently
   * pretending the setting took effect.
   */
  updateRepoApplied: '',
  /**
   * Release-discovery preferences (§ "Background checks are opt-in"): `background`
   * defaults to false, and `updateSource` defaults to the repository above.
   */
  updateBackground: false,
  /** Absent (not `none`) until the user picks: absent means the default repository. */
  updateSource: undefined,
  /**
   * How often the Host re-reads the two model catalogues on its own, in minutes.
   *
   * `0` disables it. The default (15) is a compromise between noticing a price
   * change during a working session and not polling the gateway's own 300s cache
   * for nothing. It never calls the gateway's upstream refresh — that stays a
   * deliberate button — it only re-reads `/v1/models`.
   */
  modelWatchMinutes: 15,
  /**
    * Whether the intl exit may rewrite `deepseek-v4.1-flash` to the paid
    * `deepseek-v4.1-flash-sg` build when that base id is absent from its live
    * catalogue. Current gateways keep an advertised free base id automatically.
   *
   * `true` (the gateway's own default) keeps the remap: Flash requests cost
   * credits. `false` starts the gateway with `WB_INTL_MODEL_ALIAS=0`, so the
    * request reaches the free build when the realm's live catalogue marks it
    * free. Free-ness is always read from that catalogue, never hard-coded here.
   */
  intlModelAlias: true,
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

  // Extra search roots. `WB_GATEWAY_PARENT` lets a user keep the gateway on another
  // drive without teaching the plugin their layout; the rest are the conventional
  // install locations under the user profile.
  const parents = []
  if (process.env.WB_GATEWAY_PARENT) parents.push(process.env.WB_GATEWAY_PARENT)
  parents.push(
    path.join(process.env.USERPROFILE || process.env.HOME || '', 'WorkBuddy'),
    path.join(process.env.USERPROFILE || process.env.HOME || '', 'Downloads'),
  )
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
  // A stored repository that no longer shape-checks falls back to the maintained
  // one rather than being persisted forever as an unusable string.
  const repo = normalizeSource({ type: 'github', value: String(merged.updateRepo ?? '').trim() || GATEWAY_REPO_DEFAULT })
  merged.updateRepo = repo.value || GATEWAY_REPO_DEFAULT
  merged.updateRepoApplied = String(merged.updateRepoApplied ?? '').trim()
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
    /** Repository the gateway is asked to use for its own update chain. */
    updateRepo: config.updateRepo,
    updateRepoDefault: GATEWAY_REPO_DEFAULT,
    /** The repo this running gateway was started with, '' when unknown/not ours. */
    updateRepoApplied: config.updateRepoApplied,
    /** Minutes between background model-multiplier re-reads; 0 = off. */
    modelWatchMinutes: config.modelWatchMinutes,
    /** False when the gateway was started with the intl free-model remap off. */
    intlModelAlias: config.intlModelAlias !== false,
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

  // The version being compared against belongs to the *gateway*, not to this
  // plugin: it is read from the same `/health` probe the header uses, so a
  // gateway upgraded underneath the panel is noticed on the next poll.
  let gatewayVersion = ''
  const updates = new UpdateChecker({
    getCurrentVersion: () => gatewayVersion,
    statePath: updateStatePath(),
    getPreferences: () => {
      // Until the user touches the update source, the answer comes from the
      // maintained repository — the one this panel was built for. `updateSource`
      // is absent on a fresh install and an explicit `{ type: 'none' }` after the
      // user turns checking off, and those two must not be conflated.
      const saved = current.updateSource
      return {
        background: current.updateBackground === true,
        source: saved === undefined || saved === null
          ? { type: 'github', value: current.updateRepo || GATEWAY_REPO_DEFAULT }
          : saved,
      }
    },
    savePreferences: preferences => {
      current = {
        ...current,
        updateBackground: preferences.background === true,
        updateSource: preferences.source,
      }
      saveConfig(current)
      // The gateway should check the same repository this panel checks, and
      // starting it with `WB_UPDATE_REPO` is what makes that true for its own
      // install chain. Recorded separately so a running gateway that predates the
      // change is reported as "restart to apply" instead of silently ignored.
      const repo = sourceRepository(preferences.source)
      if (repo && repo !== current.updateRepo) {
        current = { ...current, updateRepo: repo }
        saveConfig(current)
      }
    },
    log: message => ctx.logger?.info?.(`workbuddy-hub update: ${shorten(message, 200)}`),
  })

  // Self-update for THIS plugin package (distinct from the Python gateway updates above).
  // Services are looked up lazily via ctx.get so mock/test contexts without pluginManager
  // or pluginMarket never fail to mount, and disposal-safe wrappers never touch ctx after
  // our own fiber is unloaded by removeBundle.
  const getHostService = serviceName => {
    try {
      if (typeof ctx.get === 'function') return ctx.get(serviceName)
    } catch { /* service unavailable or context disposed */ }
    return undefined
  }
  const selfUpdater = new PluginSelfUpdater({
    packageName: name,
    statePath: path.join(stateDir(), SELF_UPDATE_STATE_FILE),
    ...((config.selfUpdate && typeof config.selfUpdate === 'object') ? config.selfUpdate : {}),
    packageName: name,
    getLocalVersion: () => {
      try {
        const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
        return String(pkg.version || PLUGIN_VERSION)
      } catch {
        return PLUGIN_VERSION
      }
    },
    getPluginManager: (config.selfUpdate && typeof config.selfUpdate.getPluginManager === 'function')
      ? config.selfUpdate.getPluginManager
      : () => getHostService('pluginManager'),
    getPluginMarket: (config.selfUpdate && typeof config.selfUpdate.getPluginMarket === 'function')
      ? config.selfUpdate.getPluginMarket
      : () => getHostService('pluginMarket'),
    hasHmr: (config.selfUpdate && typeof config.selfUpdate.hasHmr === 'function')
      ? config.selfUpdate.hasHmr
      : () => Boolean(getHostService('hmr')),
    logger: {
      info: message => { try { ctx.logger?.info?.(message) } catch { /* disposed */ } },
      warn: message => { try { ctx.logger?.warn?.(message) } catch { /* disposed */ } },
    },
  })

  /** Probe the gateway and remember the build it reports. */
  async function probeHealth() {
    const health = await client.health()
    if (health.version) gatewayVersion = health.version
    return health
  }

  if (current.autoLogin && current.panelPassword) {
    void client.login().catch(() => {})
  }
  void probeHealth().catch(() => {})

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
      const health = await probeHealth()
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
          version: gatewayVersion || undefined,
          authenticated: Boolean(client.token),
          lastError: client.lastError || undefined,
        },
        process,
        update: updates.status(),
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
      if (body.updateRepo !== undefined) {
        // Only an `owner/repo` shape is accepted; anything else silently keeps the
        // previous value rather than being handed to a child process as a target.
        const typed = String(body.updateRepo ?? '').trim()
        const normalized = normalizeSource({ type: 'github', value: typed || GATEWAY_REPO_DEFAULT })
        next.updateRepo = normalized.value || GATEWAY_REPO_DEFAULT
      }
      if (body.autoLogin !== undefined) next.autoLogin = body.autoLogin === true
      if (body.pollSeconds !== undefined) next.pollSeconds = clampNumber(body.pollSeconds, 5, 300, current.pollSeconds)
      if (body.modelWatchMinutes !== undefined) {
        // 0 disables the watcher; anything else is bounded so a typo cannot turn the
        // panel into a one-second poll of the gateway's own cache.
        next.modelWatchMinutes = clampNumber(body.modelWatchMinutes, 0, 1440, current.modelWatchMinutes)
      }
      if (body.intlModelAlias !== undefined) next.intlModelAlias = body.intlModelAlias !== false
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
      // One budget per route: a polled read should fail fast, while a credit
      // sweep / task pass walks the account pool serially and can take minutes.
      const result = await client.call(method, target, payload, { timeout: gatewayTimeout(method, pathname) })
      sendJson(res, result.ok ? 200 : (result.status || 502), {
        ok: result.ok,
        status: result.status,
        data: result.data,
        error: result.error,
        needsLogin: result.needsLogin === true,
        unreachable: result.unreachable === true,
      })
    }))

    // --- file passthrough: only the gateway's own export routes -------------
    // A couple of panel routes answer with a file rather than JSON: the data
    // backup (`/settings/data-backup/export`) and the log export (`/logs/export`).
    // The ZIP is the one that matters — without this the panel could offer the
    // backup button but never actually hand the archive to the browser.
    route(ROUTES.download, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const rawPath = String(body.path ?? '')
      const pathname = normalizePanelPath(rawPath)
      if (!pathname) return sendJson(res, 400, { ok: false, error: `path 非法：${rawPath}` })
      if (!DOWNLOADABLE_PANEL_PATHS.has(pathname)) {
        return sendJson(res, 403, { ok: false, error: `该路径不提供下载：${pathname}` })
      }
      const query = body.query && typeof body.query === 'object' ? body.query : null
      const target = query ? `${pathname}${toQueryString(query)}` : pathname
      let file
      try {
        file = await client.openFile(target)
      } catch (error) {
        const message = safeMessage(error)
        return sendJson(res, 502, { ok: false, error: message, unreachable: true })
      }
      if (file.status === 401) {
        const relogin = await client.login()
        if (relogin.ok) {
          try {
            file = await client.openFile(target)
          } catch (error) {
            return sendJson(res, 502, { ok: false, error: safeMessage(error), unreachable: true })
          }
        }
      }
      if (file.status < 200 || file.status >= 300) {
        // Drain so the socket is released before answering with JSON.
        file.stream.resume()
        return sendJson(res, file.status || 502, {
          ok: false,
          error: file.status === 401 ? '面板会话已失效，请重新登录网关' : `网关返回 HTTP ${file.status}`,
        })
      }
      // Pass the gateway's own type/disposition through: the filename and the
      // `attachment` semantic come from the process that produced the archive.
      const headers = {
        'Content-Type': String(file.headers['content-type'] ?? 'application/octet-stream'),
        'Cache-Control': 'no-store',
      }
      for (const key of ['content-disposition', 'content-length', 'last-modified']) {
        if (file.headers[key]) headers[key.replace(/(^|-)(\w)/g, (_, dash, ch) => dash + ch.toUpperCase())] = String(file.headers[key])
      }
      res.writeHead(200, headers)
      file.stream.pipe(res)
      file.stream.on('error', () => { try { res.destroy() } catch { /* already gone */ } })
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
            gateway: { reachable: true, health: pre.data, error: undefined, version: pre.version || gatewayVersion },
          })
        }
        // Re-detect when the stored directory has gone missing, so a moved
        // checkout does not require a settings round trip to fix.
        if (!current.gatewayDir || !fs.existsSync(current.gatewayDir)) {
          const found = detectGatewayDir()
          if (found) current = { ...current, gatewayDir: found }
        }
        // The gateway's bundled updater has its own repository default, and older
        // portable builds point it at a repository that no longer exists. Starting
        // it with `WB_UPDATE_REPO` is the only way to fix that without editing
        // files inside the gateway checkout, so the configured value is passed on
        // every start and recorded on the config as "applied".
        const launched = {}
        if (current.updateRepo) launched.WB_UPDATE_REPO = current.updateRepo
        // `intlModelAlias: false` starts the gateway with the outbound remap off, so
        // a request for `deepseek-v4.1-flash` really reaches the free build instead
        // of being rewritten to the paid `-sg` one. Only sent when explicitly off:
        // the gateway's default is on, and passing "1" would freeze that default.
        if (current.intlModelAlias === false) launched.WB_INTL_MODEL_ALIAS = '0'
        const extraEnv = Object.keys(launched).length > 0 ? launched : undefined
        const started = processes.start(current, { port: portOf(current.baseUrl), extraEnv })
        if (!started.ok) {
          return sendJson(res, 400, { ok: false, error: started.error, process: processes.view() })
        }
        if (current.updateRepo) {
          current = { ...current, updateRepoApplied: current.updateRepo }
          saveConfig(current)
        }
        // "A process was spawned" is not "the gateway answers": poll /health for a
        // few seconds and report which of the two actually happened.
        let health = { reachable: false }
        for (let attempt = 0; attempt < 24; attempt += 1) {
          await new Promise(resolve => setTimeout(resolve, 500))
          health = await probeHealth()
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
          env: extraEnv ? Object.keys(extraEnv) : [],
          gateway: { reachable: health.reachable, health: health.data, error: health.error, version: gatewayVersion || undefined },
        })
      }

      if (action === 'stop') {
        const stopped = await processes.stop({ port: portOf(current.baseUrl), directory: current.gatewayDir })
        return sendJson(res, stopped.ok ? 200 : 400, { ok: stopped.ok, error: stopped.error, process: processes.view() })
      }

      if (action === 'restart') {
        // Stop, wait for the port to actually free, then start with the current env.
        // The gateway takes a moment to release the socket after SIGTERM, and a
        // start that races it fails with "address in use" — which reads to the user
        // as "restart broke the gateway".
        const stopped = await processes.stop({ port: portOf(current.baseUrl), directory: current.gatewayDir })
        if (!stopped.ok) {
          return sendJson(res, 400, { ok: false, error: stopped.error || '停止失败', process: processes.view() })
        }
        for (let attempt = 0; attempt < 20; attempt += 1) {
          await new Promise(resolve => setTimeout(resolve, 250))
          const probe = await client.health()
          if (!probe.reachable) break
        }
        const launched = {}
        if (current.updateRepo) launched.WB_UPDATE_REPO = current.updateRepo
        if (current.intlModelAlias === false) launched.WB_INTL_MODEL_ALIAS = '0'
        const extraEnv = Object.keys(launched).length > 0 ? launched : undefined
        const started = processes.start(current, { port: portOf(current.baseUrl), extraEnv })
        if (!started.ok) {
          return sendJson(res, 400, { ok: false, error: started.error, process: processes.view() })
        }
        let health = { reachable: false }
        for (let attempt = 0; attempt < 40; attempt += 1) {
          await new Promise(resolve => setTimeout(resolve, 500))
          health = await probeHealth()
          if (health.reachable) break
        }
        if (health.reachable && current.autoLogin) await client.login()
        return sendJson(res, health.reachable ? 200 : 202, {
          ok: true,
          ready: health.reachable,
          process: processes.view(),
          env: extraEnv || {},
          gateway: { reachable: health.reachable, version: gatewayVersion || undefined, error: health.error },
        })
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

    // --- release discovery --------------------------------------------------
    // Three routes, mirroring the gateway's own update model: read the answer,
    // ask for a fresh one, change what is being asked. None of them download or
    // replace a file; the install step belongs to the gateway's own updater, and
    // the panel only says whether that chain is reachable with the version found.
    route(ROUTES.update, guard(async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      // Refresh the gateway build first: the comparison is against it, and a
      // gateway upgraded since the last poll must not keep comparing against the
      // version read at activation.
      const health = await probeHealth()
      sendJson(res, 200, {
        ok: true,
        update: updates.status(),
        gateway: {
          reachable: health.reachable,
          version: gatewayVersion || null,
          error: health.error,
        },
        config: publicConfig(current),
      })
    }))

    route(ROUTES.updateCheck, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      await probeHealth()
      const status = await updates.check({ manual: true })
      sendJson(res, 200, { ok: true, update: status, gateway: { version: gatewayVersion || null } })
    }))

    route(ROUTES.updatePreferences, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const patch = {}
      if (body.background !== undefined) patch.background = body.background === true
      if (body.source !== undefined) patch.source = normalizeSource(body.source)
      updates.setPreferences(patch)
      sendJson(res, 200, { ok: true, update: updates.status(), config: publicConfig(current) })
    }))

    // --- plugin self-update (GitHub Release / market-index.json) --------------
    route(ROUTES.pluginUpdate, guard(async (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      sendJson(res, 200, { ok: true, selfUpdate: await selfUpdater.statusAsync() })
    }))

    route(ROUTES.pluginUpdateCheck, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const result = await selfUpdater.check({ force: body.force !== false })
      sendJson(res, 200, { ok: result.ok !== false, selfUpdate: await selfUpdater.statusAsync(), check: result })
    }))

    route(ROUTES.pluginUpdateInstall, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const pre = await selfUpdater.preflightInstall({
        method: typeof body.method === 'string' ? body.method : 'auto',
        allowSameVersion: body.allowSameVersion === true,
      })
      if (pre.ok && pre.started && pre.plan) {
        // Detach: runInstall survives removal of this fiber because all host methods
        // and parameters were bound onto plain values during preflight.
        setImmediate(() => {
          void selfUpdater.runInstall(pre.plan).catch(error => {
            selfUpdater.safeLog('warn', `plugin self-update: unhandled job error: ${shorten(error?.message ?? error)}`)
          })
        })
      }
      sendJson(res, 200, {
        ok: Boolean(pre.ok && pre.started),
        started: Boolean(pre.started),
        code: pre.code,
        error: pre.error,
        jobId: pre.jobId,
        selfUpdate: selfUpdater.status(),
      })
    }))

    route(ROUTES.pluginUpdatePreferences, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const next = selfUpdater.setPreferences({ autoCheck: body.autoCheck === true })
      sendJson(res, 200, { ok: true, selfUpdate: next })
    }))

    route(ROUTES.pluginUpdateMarket, guard(async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const sub = await selfUpdater.subscribeOfficialMarket()
      sendJson(res, 200, { ok: Boolean(sub.ok), market: sub, selfUpdate: await selfUpdater.statusAsync() })
    }))

    // ---- model multipliers (both exits) ----------------------------------
    //
    // One reading per realm at a time; the last reading is kept on disk so a page
    // reload still knows what changed. `POST` takes a fresh reading (and, for
    // `refresh: true`, also asks the gateway to re-pull the catalogue first);
    // `GET` answers the stored snapshot without touching the network.
    const modelsStatePath = () => modelStatePath(path.dirname(configPath()))
    let modelsState = null
    const readModelsState = () => {
      if (!modelsState) modelsState = loadModelState(modelsStatePath())
      return modelsState
    }

    /** Read one realm's catalogue through the panel session. */
    async function readRealmCatalog(realm) {
      // The gateway serves this from a 300 s cache, but a cache miss walks the
      // upstream catalogue synchronously (two 10 s attempts, then a 30 s
      // endpoint fallback), so this one read gets a catalogue-sized budget.
      const result = await client.call(
        'GET',
        `/v1/models?realm=${encodeURIComponent(realm)}`,
        undefined,
        { timeout: gatewayTimeout('GET', '/v1/models') },
      )
      if (!result.ok) {
        return { ok: false, realm, models: [], error: result.error || `HTTP ${result.status}`, needsLogin: result.needsLogin === true }
      }
      const payload = result.data || {}
      return { ok: true, realm, models: modelsFromPayload(payload), catalog: payload.catalog || {} }
    }

    // The watcher only ever re-reads `/v1/models` — a panel route the gateway answers
    // from its own cache. It never asks the gateway to pull from upstream, so the
    // upstream WAF sees exactly the traffic it would see without this plugin.
    const modelsWatcher = new ModelWatcher({
      readRealm: readRealmCatalog,
      statePath: modelsStatePath(),
      getState: () => readModelsState(),
      setState: state => { modelsState = state },
      log: message => ctx.logger?.warn?.(message),
      intervalMs: Math.max(0, Number(current.modelWatchMinutes) || 0) * 60_000,
      now: () => new Date(),
    })

    route(ROUTES.models, guard(async (req, res) => {
      /** Upstream truth from the gateway's own `/v3/config` archive. */
      const upstream = () => {
        const state = readModelsState()
        return readUpstreamTruth(current.gatewayDir, {
          cn: realmSnapshot(state, 'cn').models,
          intl: realmSnapshot(state, 'intl').models,
        })
      }
      if (req.method === 'GET') {
        const state = readModelsState()
        sendJson(res, 200, {
          ok: true,
          cn: realmSnapshot(state, 'cn'),
          intl: realmSnapshot(state, 'intl'),
          compare: compareRealms(realmSnapshot(state, 'cn').models, realmSnapshot(state, 'intl').models),
          changes: Array.isArray(state.changes) ? state.changes.slice(-20).reverse() : [],
          watcher: modelsWatcher.status(),
          upstream: upstream(),
        })
        return
      }
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      // `realm: 'both'` is the default: the two exits are read together because the
      // whole point is comparing them.
      const wanted = body.realm === 'cn' || body.realm === 'intl' ? [body.realm] : ['cn', 'intl']
      const refreshFirst = body.refresh === true
      const readings = []
      for (const realm of wanted) {
        let refreshNote = ''
        if (refreshFirst) {
          // Ask the gateway to re-pull the catalogue from upstream. It rate-limits
          // this to 30s per realm and answers 200 + ok:false with a reason when it
          // declines, which is a normal outcome here, not a failure of the panel.
          const pulled = await client.call('POST', '/catalog/refresh', { realm }, {
            timeout: gatewayTimeout('POST', '/catalog/refresh'),
          })
          refreshNote = pulled.ok
            ? String(pulled.data?.msg || '已向上游重新拉取')
            : String(pulled.data?.msg || pulled.error || '网关未刷新目录')
        }
        const read = await readRealmCatalog(realm)
        readings.push({ ...read, refreshNote })
      }

      const ok = readings.some(item => item.ok)
      let diffFor = realm => ({ added: [], removed: [], changed: [] })
      if (ok) {
        let state = readModelsState()
        for (const reading of readings) {
          if (!reading.ok) continue
          const recorded = recordReading(state, reading.realm, reading.models)
          state = recorded.state
          reading.first = recorded.first
          reading.diff = recorded.diff
          reading.fetchedAt = recorded.fetchedAt
        }
        modelsState = state
        try {
          saveModelState(modelsStatePath(), state)
        } catch (error) {
          // Losing the snapshot is not worth failing the read over; the page still
          // gets the numbers, it just will not remember them next time.
          log(`models: could not save snapshot (${error.message})`)
        }
      }

      const state = readModelsState()
      sendJson(res, 200, {
        ok,
        cn: realmSnapshot(state, 'cn'),
        intl: realmSnapshot(state, 'intl'),
        compare: compareRealms(realmSnapshot(state, 'cn').models, realmSnapshot(state, 'intl').models),
        changes: Array.isArray(state.changes) ? state.changes.slice(-20).reverse() : [],
        readings: readings.map(item => ({
          realm: item.realm,
          ok: item.ok,
          error: item.error || '',
          refreshNote: item.refreshNote || '',
          count: item.models.length,
          first: item.first === true,
          fetchedAt: item.fetchedAt || '',
          added: item.diff ? item.diff.added.length : 0,
          removed: item.diff ? item.diff.removed.length : 0,
          changed: item.diff ? item.diff.changed.length : 0,
          changedDetail: item.diff ? item.diff.changed.slice(0, 20) : [],
        })),
        watcher: modelsWatcher.status(),
        upstream: upstream(),
      })
    }))

    // Background multiplier watch. It re-reads only the gateway's cached catalogue,
    // so it costs nothing upstream; `modelWatchMinutes: 0` turns it off.
    ctx.effect(() => modelsWatcher.start(), 'dsh-confluence-hub: model multiplier watch')

    // ---- free-first routing for the automatic daily activity --------------
    //
    // The gateway's automatic order is "preferred model, then free models".
    // Mirror its adaptive intl alias: a live free base id stays free, while the
    // fallback to the paid `-sg` build must be demoted behind free candidates.
    //
    // This route computes the order the user asked for — free first, paid only as a
    // fallback — from the upstream's real prices, and can persist it as the
    // gateway's explicit candidate list (`/settings/save` → `daily_chat_models`),
    // which the gateway then uses in exactly that order.
    route(ROUTES.modelRouting, guard(async (req, res) => {
      const state = readModelsState()
      const upstream = readUpstreamTruth(current.gatewayDir, {
        cn: realmSnapshot(state, 'cn').models,
        intl: realmSnapshot(state, 'intl').models,
      })
      const settings = await client.call('GET', '/settings')
      const storedRaw = settings.ok && settings.data && settings.data.daily_chat_models
      const stored = Array.isArray(storedRaw) ? storedRaw.map(item => String(item ?? '').trim()).filter(Boolean) : []
      const preferFlash = settings.ok && settings.data ? settings.data.daily_chat_prefer_flash !== false : true

      // What the gateway would try today, per realm: preferred model + free models.
      const plan = {}
      for (const realm of ['cn', 'intl']) {
        const realmModels = upstream.realms[realm] && upstream.realms[realm].available
          ? upstream.realms[realm].models
          : []
        const prices = {}
        const nameById = {}
        for (const row of realmModels) {
          prices[row.id] = { value: row.value, credits: row.credits, source: row.source }
          nameById[row.id] = row.name
        }
        // The automatic order the gateway builds: Flash first (when preferred),
        // then the free catalogue models in catalogue order.
        const automatic = []
        if (preferFlash && realm === 'intl') automatic.push(DEEPSEEK_FLASH_MODEL)
        for (const row of realmModels) {
          if (!automatic.includes(row.id) && row.value === 0) automatic.push(row.id)
        }
        const lead = DEEPSEEK_FLASH_MODEL
        // Free-ness follows the actual outbound id and this realm's live catalogue.
        const aliasOff = current.intlModelAlias === false
        const ranked = freeFirstOrder(automatic, prices, lead, realm,
          aliasOff ? { WB_INTL_MODEL_ALIAS: '0' } : process.env,
          upstream.realms[realm]?.available ? realmModels.map(row => row.id) : undefined)
        plan[realm] = {
          ...ranked,
          automatic,
          names: ranked.order.map(id => nameById[id] || id),
          effective: stored.length > 0 ? 'panel' : 'auto',
          stored: stored,
        }
      }

      if (req.method === 'GET') {
        sendJson(res, 200, { ok: true, plan, preferFlash, stored })
        return
      }
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const body = await readBody(req)
      const realm = body.realm === 'cn' || body.realm === 'intl' ? body.realm : 'intl'
      const requested = Array.isArray(body.models) ? body.models : []
      const order = requested.map(item => String(item ?? '').trim()).filter(Boolean).slice(0, 8)
      if (body.apply === true) {
        // `models: []` clears the key and returns the gateway to automatic mode.
        const saved = await client.call('POST', '/settings/save', { daily_chat_models: order }, {
          timeout: gatewayTimeout('POST', '/settings/save'),
        })
        if (!saved.ok) {
          sendJson(res, 200, { ok: false, error: saved.error || '保存失败', plan: plan[realm] })
          return
        }
        sendJson(res, 200, {
          ok: true,
          applied: order,
          message: order.length > 0
            ? `已把每日活跃候选固定为：${order.join(' → ')}`
            : '已清空候选列表，恢复网关自动选择',
        })
        return
      }
      sendJson(res, 200, { ok: true, plan: plan[realm] })
    }))

    ctx.effect(() => () => {
      try { selfUpdater.stop() } catch { /* already stopped */ }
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

    // The discovery loop runs only while background checks are enabled; turning
    // the preference off leaves the timer running but every tick exits at the
    // preference check, and disabling the plugin stops it outright.
    ctx.effect(() => updates.start(), 'dsh-confluence-hub: release discovery')
    ctx.effect(() => selfUpdater.start(), 'dsh-confluence-hub: plugin self-update')
  })

  // Provider management lives inside this plugin. The former CodeArts and OFM
  // hosts can be disabled without removing these provider routes.
  applyCodeArts(ctx, config.codearts)
  applyChannels(ctx)
  applyClients(ctx)
  applyGitHub(ctx)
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

/**
 * The only panel routes whose answer is a file rather than JSON.
 *
 * Deliberately a positive list: the download route streams whatever the gateway
 * sends without parsing it, so it must never be able to reach a data-plane or
 * management route by asking nicely.
 */
const DOWNLOADABLE_PANEL_PATHS = new Set([
  '/settings/data-backup/export',
  '/logs/export',
])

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

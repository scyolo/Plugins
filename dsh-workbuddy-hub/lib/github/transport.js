// EAC authorization transport adapted from the MIT-licensed client runtime.
import crypto from 'node:crypto'
import fs from 'node:fs'
import https from 'node:https'
import http from 'node:http'
import path from 'node:path'
import tls from 'node:tls'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Readable } from 'node:stream'
import { DATA_DIR_NAME, resolveDshHome } from '../clients/store.js'
import { CODE, UpstreamError } from '../clients/http.js'
import { openTunnel } from './tunnel.js'

// Keep the pinned root scoped to the gateway TLS handshake.
const EAC_ROOT_CA_PEM = `-----BEGIN CERTIFICATE-----
MIIBpDCCAUqgAwIBAgIRAJqZlwxvOJsdnT8seZoNg/IwCgYIKoZIzj0EAwIwMDEu
MCwGA1UEAxMlQ2FkZHkgTG9jYWwgQXV0aG9yaXR5IC0gMjAyNiBFQ0MgUm9vdDAe
Fw0yNjExMjUxMjE1MjVaFw0zNjEwMDMxMjE1MjVaMDAxLjAsBgNVBAMTJUNhZGR5
IExvY2FsIEF1dGhvcml0eSAtIDIwMjYgRUNDIFJvb3QwWTATBgcqhkjOPQIBBggq
hkjOPQMBBwNCAAR0vIplyzGyjBLXAWVjQk1CWI2iVLExQqAHa1+AsiEndtUhnJM8
mtJHTvaHdA23MJiSiY3WWsbp2tDLNRSux9hPo0UwQzAOBgNVHQ8BAf8EBAMCAQYw
EgYDVR0TAQH/BAgwBgEB/wIBATAdBgNVHQ4EFgQUUdX/Tfmu61OZYLo2WUKapbAQ
pdcwCgYIKoZIzj0EAwIDSAAwRQIgB1EAFZem1xf2xoFw5f19GJtap/agoZQsNC/L
3Pse5e4CIQDTx8T7LyzxgXuVoFpMeEWPzC+QnxpU/1VHXOwitGmMIQ==
-----END CERTIFICATE-----
`
const EAC_ROOT_CA_FINGERPRINT256 = '9B:68:F3:19:32:19:0F:93:29:27:6E:86:9D:52:9F:BB:18:08:AA:E4:E5:A7:A0:A7:FB:83:15:81:94:88:6D:28'
let eacRootCa

/**
 * Read and pin the shipped root CA. Missing, unreadable, non-CA or
 * fingerprint-mismatched material is a hard failure: the lane must not fall
 * back to the public trust store, and it must never trust a leaf certificate.
 *
 * Exported so the offline suite can exercise the failure paths without a
 * network or a real certificate rotation.
 */
export function loadEacRootCa(file) {
  let bytes
  if (file === undefined) {
    if (EAC_ROOT_CA_PEM.trim() === '') throw new UpstreamError('EAC trust store missing: the embedded root CA is empty; refusing to connect to the EAC gateway', CODE.transport)
    bytes = Buffer.from(EAC_ROOT_CA_PEM, 'utf8')
  } else {
    try { bytes = fs.readFileSync(file) } catch {
      throw new UpstreamError('EAC trust store missing: the supplied root CA is unreadable; refusing to connect to the EAC gateway', CODE.transport)
    }
  }
  let certificate
  try { certificate = new crypto.X509Certificate(bytes) } catch {
    throw new UpstreamError(`EAC trust store invalid: the ${file === undefined ? 'embedded' : 'supplied'} root CA is not a PEM certificate`, CODE.transport)
  }
  if (certificate.ca !== true) {
    throw new UpstreamError('EAC trust store invalid: the shipped certificate is a leaf, not a root CA', CODE.transport)
  }
  if (certificate.fingerprint256.toUpperCase() !== EAC_ROOT_CA_FINGERPRINT256) {
    throw new UpstreamError('EAC trust store rejected: the shipped root CA fingerprint does not match the pinned value', CODE.transport)
  }
  return bytes
}

function eacTrustCa() {
  eacRootCa ??= loadEacRootCa()
  return [...tls.rootCertificates, eacRootCa]
}

let windowsProxy
let windowsProxyAt = 0

// Preserve the existing outlet selection. A subscription requires a running
// relay, so it must never silently fall back to a direct connection.
function configuredEgress() {
  const file = path.join(resolveDshHome(), DATA_DIR_NAME, 'settings.json')
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))?.egress ?? {}
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw Object.assign(new Error('Cannot read EAC outlet settings'), { code: 'EAC_EGRESS_INVALID' })
  }
}

function clientOutlet(address) {
  const invalid = () => Object.assign(new Error('Invalid EAC outlet'), { code: 'EAC_EGRESS_INVALID' })
  if (typeof address !== 'string' || address.length > 2048) throw invalid()
  try {
    const url = new URL(address)
    if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(url.protocol) || !url.hostname
      || (url.pathname && url.pathname !== '/') || url.search || url.hash) throw invalid()
    decodeURIComponent(url.username)
    decodeURIComponent(url.password)
    return { kind: 'url', url }
  } catch { throw invalid() }
}

function proxyBypassed(target, patterns, windows = false) {
  const hostname = target.hostname.toLowerCase()
  const port = target.port || (target.protocol === 'https:' ? '443' : '80')
  return String(patterns ?? '').split(/[;,\s]+/).filter(Boolean).some(raw => {
    let pattern = raw.toLowerCase()
    if (pattern === '*') return true
    if (windows && pattern === '<local>') return !hostname.includes('.') && !hostname.includes(':')
    const withPort = /^(.*):(\d+)$/.exec(pattern)
    if (withPort) {
      if (withPort[2] !== port) return false
      pattern = withPort[1]
    }
    if (pattern.includes('*')) {
      const escaped = pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')
      return new RegExp(`^${escaped}$`, 'i').test(hostname)
    }
    const domain = pattern.replace(/^\./, '')
    return hostname === domain || (!windows && hostname.endsWith(`.${domain}`))
  })
}

function parseWindowsProxy(output) {
  const value = name => new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.+)$`, 'mi').exec(output)?.[1]?.trim() ?? ''
  if (Number(value('ProxyEnable')) !== 1 || value('ProxyServer') === '') return null
  return { server: value('ProxyServer'), bypass: value('ProxyOverride') }
}

async function readWindowsProxy() {
  const executable = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
  try {
    const { stdout } = await promisify(execFile)(executable, [
      'query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    ], { windowsHide: true, timeout: 2000, maxBuffer: 64 * 1024, encoding: 'utf8' })
    return parseWindowsProxy(stdout)
  } catch { return null }
}

function windowsProxyFor(target, config) {
  if (proxyBypassed(target, config.bypass, true)) return null
  if (!config.server.includes('=')) return config.server
  const entries = new Map(config.server.split(';').map(row => {
    const at = row.indexOf('=')
    return [row.slice(0, at).trim().toLowerCase(), row.slice(at + 1).trim()]
  }))
  return entries.get(target.protocol.slice(0, -1)) ?? null
}

function proxyOutlet(address) {
  if (!address) return null
  const text = String(address)
  return { kind: 'url', url: new URL(text.includes('://') ? text : `http://${text}`) }
}

function supportedProxy(address) {
  try {
    const outlet = proxyOutlet(address)
    return outlet?.url.protocol === 'http:' || outlet?.url.protocol === 'https:' ? outlet : null
  } catch { return null }
}

async function proxyFor(target) {
  const configured = configuredEgress()
  if (configured.enabled === true) {
    if (configured.mode === 'client') return { outlet: clientOutlet(configured.url), source: 'custom' }
    throw Object.assign(new Error('EAC subscription outlet is not running'), { code: 'EAC_EGRESS_INACTIVE' })
  }
  const env = process.env
  const address = (target.protocol === 'https:' ? env.HTTPS_PROXY ?? env.https_proxy : env.HTTP_PROXY ?? env.http_proxy)
    ?? env.ALL_PROXY ?? env.all_proxy
  if (address) {
    const selected = proxyBypassed(target, env.NO_PROXY ?? env.no_proxy ?? '') ? null : supportedProxy(address)
    return { outlet: selected, source: selected ? 'environment' : 'direct' }
  }
  if (process.platform !== 'win32') return { outlet: null, source: 'direct' }
  if (windowsProxy === undefined || Date.now() - windowsProxyAt >= 30_000) {
    windowsProxyAt = Date.now()
    windowsProxy = readWindowsProxy()
  }
  const config = await windowsProxy
  const selected = config === null ? null : supportedProxy(windowsProxyFor(target, config))
  return { outlet: selected, source: selected ? 'system' : 'direct' }
}

export async function eacProxyStatus(url) {
  try {
    const { source, outlet } = await proxyFor(new URL(url))
    return { source, active: outlet !== null }
  } catch (error) {
    return { source: 'custom', active: false, code: error?.code === 'EAC_EGRESS_INACTIVE' ? error.code : 'EAC_EGRESS_INVALID' }
  }
}

const EAC_CONNECTION_FAILURES = new Set([
  'ECONNREFUSED', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ENOTFOUND',
  'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT',
])

function eacConnectionFailed(error, depth = 0) {
  if (error === null || typeof error !== 'object' || depth === 4) return false
  if (EAC_CONNECTION_FAILURES.has(error.code) || error.name === 'TimeoutError') return true
  if (error instanceof AggregateError && error.errors.length > 0) {
    return error.errors.every(cause => eacConnectionFailed(cause, depth + 1))
  }
  return eacConnectionFailed(error.cause, depth + 1)
}

/** Safe diagnostics for a failed status probe. An HTTP response proves reachability. */
export function eacStatusFailure(error, { receivedResponse, timedOut, egress }) {
  const unreachable = !receivedResponse && (timedOut || eacConnectionFailed(error))
  const egressCode = /^EAC_EGRESS_[A-Z_]+$/.test(error?.code ?? '') ? error.code : ''
  const network = {
    gateway: receivedResponse ? 'reachable' : unreachable || error?.code === 'EAC_EGRESS_UNRESPONSIVE' ? 'unreachable' : 'unknown',
    code: egressCode || (unreachable ? 'EAC_GATEWAY_UNREACHABLE' : 'EAC_GATEWAY_INVALID_RESPONSE'),
  }
  if (egress !== undefined) network.egress = {
    ...egress,
    ...(egressCode ? { active: false, code: egressCode } : {}),
  }
  return {
    unverified: true,
    verificationFailure: unreachable ? 'gateway-unreachable' : 'temporary',
    regionUnavailable: false,
    network,
  }
}

export function eacNetworkDiagnostics(auth) {
  const selected = auth.network?.egress
  const active = selected?.active === true
  const enabled = selected?.source === 'custom'
  const mode = selected?.code === 'EAC_EGRESS_INACTIVE' ? 'subscription' : 'client'
  const gateway = auth.network?.gateway ?? (auth.available ? 'unknown' : 'unconfigured')
  const code = auth.network?.code ?? (gateway === 'unconfigured' ? 'EAC_LANE_UNAVAILABLE' : '')
  return {
    gateway, code, checkedAt: auth.checkedAt ?? 0,
    egress: {
      enabled, active, mode: enabled ? mode : 'system-or-direct',
      source: selected?.source ?? 'direct',
      code: selected?.code ?? (!enabled ? 'EAC_EGRESS_DISABLED' : !active ? 'EAC_EGRESS_INACTIVE' : ''),
      lastError: /^EAC_EGRESS_/.test(code) ? code : '',
    },
    actions: gateway === 'unreachable' || code === 'EAC_EGRESS_UNRESPONSIVE' ? ['configure-proxy', 'retry'] : ['retry'],
  }
}

// The browser opens the first hop separately. Challenges, verifiers and user
// tokens stay on the gateway HTTPS connection, including through a proxy.
export async function directFetch(url, { method = 'GET', headers = {}, signal } = {}) {
  signal?.throwIfAborted()
  const target = new URL(url)
  if (target.protocol !== 'https:' || target.username || target.password) throw new Error('Invalid EAC gateway')
  const { outlet } = await proxyFor(target)
  signal?.throwIfAborted()
  let agent
  if (outlet) {
    let socket
    const abortDial = () => socket?.destroy()
    signal?.addEventListener('abort', abortDial, { once: true })
    try {
      socket = await openTunnel(target, outlet, pending => {
        socket = pending
        if (signal?.aborted) abortDial()
      }, { ca: eacTrustCa() })
      if (signal?.aborted) {
        socket.destroy()
        throw new UpstreamError('request aborted', CODE.aborted)
      }
      agent = new http.Agent({ keepAlive: false })
      agent.createConnection = () => socket
    } catch (error) {
      if (signal?.aborted) {
        if (signal.reason?.name === 'TimeoutError') throw Object.assign(new Error('EAC egress timed out'), { code: 'EAC_EGRESS_UNRESPONSIVE' })
        throw new UpstreamError('request aborted', CODE.aborted)
      }
      throw Object.assign(new Error('EAC egress did not respond', { cause: error }), {
        code: error?.code === 'PROXY_AUTH_REQUIRED' ? 'EAC_EGRESS_AUTH_REQUIRED' : 'EAC_EGRESS_UNRESPONSIVE',
      })
    } finally {
      signal?.removeEventListener('abort', abortDial)
    }
  }
  return new Promise((resolve, reject) => {
    // The tunnel has already verified the gateway's TLS certificate.
    const transport = agent ? http : https
    const request = transport.request({
      hostname: target.hostname,
      port: target.port || 443,
      path: target.pathname + target.search,
      method,
      agent,
      ...(transport === https ? { ca: eacTrustCa(), rejectUnauthorized: true } : {}),
      headers: { ...headers, host: target.host },
    }, response => {
      const noBody = [204, 205, 304].includes(response.statusCode)
      if (noBody) response.resume()
      resolve(new Response(noBody ? null : Readable.toWeb(response), {
        status: response.statusCode, headers: response.headers,
      }))
    })
    request.on('error', error => reject(outlet && !signal?.aborted
      ? Object.assign(new Error('EAC egress did not respond', { cause: error }), { code: 'EAC_EGRESS_UNRESPONSIVE' }) : error))
    const abort = () => request.destroy(outlet && signal?.reason?.name === 'TimeoutError'
      ? Object.assign(new Error('EAC egress timed out'), { code: 'EAC_EGRESS_UNRESPONSIVE' }) : new UpstreamError('request aborted', CODE.aborted))
    signal?.addEventListener('abort', abort, { once: true })
    request.on('close', () => signal?.removeEventListener?.('abort', abort))
    request.end()
  })
}

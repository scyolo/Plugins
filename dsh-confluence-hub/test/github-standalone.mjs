// Exercise the host with no eligible profile, then test the authorization
// protocol independently against synthetic responses and a temporary store.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { applyGitHub } from '../lib/github/index.js'
import { createGitHubAuth } from '../lib/github/auth.js'
import { eacLoginFailure } from '../lib/github/eac-login.js'
import { clearEacUser, eacUserPath, readEacUser, writeEacUser } from '../lib/github/eac-user.js'
import { directFetch, eacProxyStatus, loadEacRootCa } from '../lib/github/transport.js'

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-github-'))
const previous = process.env.DSH_HOME
process.env.DSH_HOME = sandbox
const prefix = '/api/workbuddy-hub/clients/eac/'
const gateway = 'https://gateway.invalid/eac'
const sample = 'synthetic-user-value'

async function routesTest() {
  const routes = new Map()
  const effects = []
  const ctx = {
    get(key) { return this[key] },
    inject(names, apply) { if (names.every(name => this[name])) apply(this) },
    effect(fn) { effects.push(fn()) },
    webServer: {
      register({ path, kind, auth, handler }) {
        assert.equal(kind, 'exact')
        assert.equal(auth, 'required')
        assert.ok(!routes.has(path))
        routes.set(path, handler)
        return () => routes.delete(path)
      },
    },
  }
  applyGitHub(ctx)
  async function request(suffix, method = 'GET', expected = 200, options = {}) {
    const req = {
      url: prefix + suffix, method,
      headers: { host: 'localhost:9999', 'content-type': 'application/json', ...options.headers },
      socket: { remoteAddress: options.address ?? '127.0.0.1' },
    }
    const res = {
      writeHead(code, headers) { this.code = code; this.headers = headers },
      end(body) { this.data = JSON.parse(body) },
    }
    await routes.get(req.url.split('?')[0])(req, res, options.peer)
    assert.equal(res.code, expected, suffix)
    assert.equal(res.headers['Cache-Control'], 'no-store')
    return res.data
  }
  try {
    assert.equal(routes.size, 6)
    assert.deepEqual(await request('status'), { available: false, authorized: false, login: '', mode: null })
    assert.equal((await request('diagnostics')).gateway, 'unconfigured')
    assert.equal((await request('login/start', 'POST', 409)).code, 'EAC_LANE_UNAVAILABLE')
    assert.equal((await request('login/poll?link=bad', 'GET', 400)).code, 'EAC_BAD_LINK')
    assert.equal((await request('login/cancel?link=bad', 'POST', 400)).code, 'EAC_BAD_LINK')
    await request('logout', 'GET', 405)
    await request('logout', 'POST', 403, { address: '192.0.2.10' })
    for (const headers of [{ host: 'example.invalid' }, { origin: 'http://localhost:7777' },
      { referer: 'https://example.invalid' }, { 'sec-fetch-site': 'cross-site' }]) {
      await request('login/start', 'POST', 403, { headers })
    }
    await request('status', 'GET', 200, { headers: { referer: 'dsh-app://app/' } })
    ctx.connection = { admit: () => ({ rejection: 401 }) }
    await request('status', 'GET', 401)
    ctx.connection = { requestRejection: () => 403 }
    await request('diagnostics', 'GET', 403)
    ctx.connection = { admit() { throw new Error(sample) } }
    assert.ok(!JSON.stringify(await request('logout', 'POST', 503)).includes(sample))
    delete ctx.connection
    const controller = new AbortController()
    const peer = { principal: { kind: 'guest' }, signal: controller.signal }
    await request('status', 'GET', 403, { peer })
    peer.principal.kind = 'owner'
    await request('status', 'GET', 200, { peer })
    controller.abort()
    await request('status', 'GET', 403, { peer })
    assert.deepEqual(await request('logout', 'POST'), { ok: true })
    assert.deepEqual(fs.readdirSync(sandbox), [])
  } finally {
    while (effects.length) effects.pop()()
  }
  assert.equal(routes.size, 0)
}

async function protocolTest() {
  const binding = { 'x-ofm-login-binding': 's256' }
  const success = { status: 'ok', token: sample, login: 'test-user', ackRequired: true }
  let challenge, delivery, probe
  let bindingConfirmed = false
  let launched = 0
  let polls = 0
  let acknowledgements = 0
  let revoked = false
  const auth = createGitHubAuth({
    credentialOf: () => ({ mode: 'worker', base: gateway + '/v1' }),
    readUser: readEacUser, writeUser: writeEacUser, clearUser: clearEacUser,
    proxyStatus: async () => ({ source: 'direct', active: false }),
    async launch(url) {
      assert.equal(new URL(url).hostname, 'gateway.invalid')
      launched++
      return true
    },
    async fetch(url, { method, headers, redirect }) {
      assert.ok(url.startsWith(gateway + '/auth/'))
      assert.ok(!url.includes(sample))
      switch (new URL(url).pathname) {
        case '/eac/auth/github/start':
          assert.equal(redirect, 'manual')
          challenge = headers['x-ofm-login-challenge']
          return new Response(null, { status: 302, headers: bindingConfirmed ? binding : {} })
        case '/eac/auth/poll': {
          const proof = headers['x-ofm-login-verifier']
          assert.ok(createHash('sha256').update(proof).digest('base64url') === challenge)
          assert.ok(!url.includes(proof))
          polls++
          return delivery()
        }
        case '/eac/auth/ack':
          if (headers['x-ofm-user'] === sample && method === 'POST' && readEacUser()?.token === sample) acknowledgements++
          return new Response(null, { status: 204 })
        case '/eac/auth/status': return probe(headers)
        case '/eac/auth/logout':
          revoked = headers['x-ofm-user'] === sample && method === 'POST'
          throw new Error(sample)
        default: throw new Error('Unexpected gateway request')
      }
    },
  })
  try {
    assert.equal((await auth.start()).error, 'binding-unavailable')
    assert.equal(launched, 0)
    bindingConfirmed = true
    const started = await auth.start()
    assert.equal(started.opened, true)
    assert.match(started.link, /^s256_[A-Za-z0-9_-]{32}$/)
    assert.ok(!started.url.includes(challenge))
    delivery = () => Response.json({ status: 'pending' }, { headers: binding })
    assert.equal((await auth.poll(started.link)).status, 'pending')
    delivery = () => Response.json({ status: 'unstarred', login: 'test-user', repo: 'test/repo' }, { headers: binding })
    assert.equal((await auth.poll(started.link)).status, 'unstarred')
    assert.equal(readEacUser(), null)
    delivery = () => Response.json(success, { headers: binding })
    const results = await Promise.all([auth.poll(started.link), auth.poll(started.link)])
    assert.deepEqual(results[0], { status: 'ok', login: 'test-user' })
    assert.deepEqual(results[0], results[1])
    assert.deepEqual(await auth.poll(started.link), results[0])
    assert.deepEqual(auth.cancel(started.link), results[0])
    assert.equal(polls, 3)
    assert.equal(acknowledgements, 1)
    assert.ok(readEacUser()?.token === sample)
    if (process.platform !== 'win32') assert.equal(fs.statSync(eacUserPath()).mode & 0o777, 0o600)
    probe = headers => Response.json({ configured: true, authorized: headers['x-ofm-user'] === sample,
      starred: true, repo: 'test/repo', token: sample })
    const status = await auth.status()
    assert.ok(status.authorized && status.local && status.starred)
    assert.ok(!JSON.stringify(status).includes(sample))
    assert.equal((await auth.diagnostics()).gateway, 'reachable')
    probe = () => { throw Object.assign(new Error(sample), { code: 'ENOTFOUND' }) }
    assert.equal((await auth.status()).unverified, true)
    assert.equal((await auth.diagnostics()).gateway, 'unreachable')
    const late = Promise.withResolvers()
    probe = () => late.promise
    const stale = auth.status()
    assert.deepEqual(await auth.logout(), { ok: true })
    late.resolve(Response.json({ authorized: true }))
    assert.equal((await stale).authorized, false)
    assert.ok(revoked)
    assert.equal(readEacUser(), null)
    const expired = await auth.start()
    delivery = () => Response.json(success)
    assert.equal((await auth.poll(expired.link)).status, 'expired')
    assert.equal(readEacUser(), null)
    const cancelled = await auth.start()
    const pending = Promise.withResolvers()
    delivery = () => pending.promise
    const polling = auth.poll(cancelled.link)
    assert.deepEqual(auth.cancel(cancelled.link), { ok: true })
    pending.resolve(Response.json(success, { headers: binding }))
    assert.equal((await polling).error, 'cancelled')
    assert.equal((await auth.poll(cancelled.link)).error, 'cancelled')
    assert.equal(readEacUser(), null)
  } finally { auth.dispose() }
}

async function inactiveRelayTest() {
  const settings = path.join(path.dirname(eacUserPath()), 'settings.json')
  const saved = JSON.stringify({ egress: { enabled: true, mode: 'subscription' } })
  fs.writeFileSync(settings, saved)
  const auth = createGitHubAuth({
    credentialOf: () => ({ mode: 'worker', base: gateway + '/v1' }),
    readUser: () => null,
    proxyStatus: eacProxyStatus,
    async fetch() { throw Object.assign(new Error(sample), { code: 'EAC_EGRESS_INACTIVE' }) },
  })
  try {
    assert.equal((await eacProxyStatus(gateway)).code, 'EAC_EGRESS_INACTIVE')
    const status = await auth.status()
    const diagnostics = await auth.diagnostics()
    const start = eacLoginFailure(await auth.start())
    assert.equal(status.network.code, 'EAC_EGRESS_INACTIVE')
    assert.equal(diagnostics.code, 'EAC_EGRESS_INACTIVE')
    assert.equal(diagnostics.egress.mode, 'subscription')
    assert.equal(diagnostics.egress.active, false)
    assert.equal(start.body.code, 'EAC_EGRESS_INACTIVE')
    assert.ok(!JSON.stringify({ status, diagnostics, start }).includes(sample))
    assert.equal(fs.readFileSync(settings, 'utf8'), saved)
  } finally { auth.dispose() }
}

try {
  await routesTest()
  await protocolTest()
  await inactiveRelayTest()
  assert.ok(loadEacRootCa().length > 0)
  await assert.rejects(directFetch('http://gateway.invalid/'), /Invalid EAC gateway/)
  console.log('PASS: GitHub host admission, bound login, persistence, diagnostics, cancellation and logout')
} finally {
  if (previous === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previous
  fs.rmSync(sandbox, { recursive: true, force: true })
}

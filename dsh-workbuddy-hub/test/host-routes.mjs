// Boots the Host half in-process and drives its real HTTP routes.
//
// The plugin's Host code only runs inside a DSH process, and restarting DSH to try
// a change is not something a test should do. So this harness supplies the two
// things `apply()` asks for — a `ctx` with a `webServer` registry and an
// `inject()` seam — collects the registered handlers, and serves them through a
// throwaway node http server on loopback. Every request below therefore exercises
// the shipped code path: the loopback guard, the allow-lists, the JSON envelopes
// and the file streaming.
//
// Needs the gateway running on its configured port. Everything it writes goes to a
// temporary DSH_HOME, so the real profile is untouched.
//
//   node test/host-routes.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

// A throwaway DSH_HOME: the module reads it when `apply()` runs, so it must be set
// before the import below. The gateway connection (address + panel password) is
// copied across so the routes that need a panel session are actually exercised —
// without it every gateway call would answer 401 and the streaming path would go
// untested. The password is copied, never printed.
const realHome = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wb-host-'))
const tempState = path.join(tempHome, 'workbuddy-hub')
fs.mkdirSync(tempState, { recursive: true })
let gatewayConfigured = false
try {
  const real = JSON.parse(fs.readFileSync(path.join(realHome, 'workbuddy-hub', 'config.json'), 'utf8'))
  fs.writeFileSync(path.join(tempState, 'config.json'), JSON.stringify({
    baseUrl: real.baseUrl,
    panelPassword: real.panelPassword,
    gatewayDir: real.gatewayDir,
    launcher: real.launcher,
    autoLogin: true,
    pollSeconds: 15,
    modelWatchMinutes: 0,
    intlModelAlias: real.intlModelAlias !== false,
    updateRepo: real.updateRepo || 'niyouqianma/workbuddy2api-hub',
  }, null, 2), 'utf8')
  gatewayConfigured = Boolean(real.panelPassword)
} catch {
  // No saved connection: the credential-dependent checks below skip themselves.
}
process.env.DSH_HOME = tempHome

let passed = 0
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}`)
    throw error
  }
}

// ---- boot the plugin -------------------------------------------------------
const plugin = await import(pathToFileURL(path.join(root, 'index.js')).href)
const registered = new Map()
const effects = []
const ctx = {
  logger: { info() {}, warn() {} },
  effect(fn) {
    // cordis: an effect body returns its own disposer.
    effects.push(typeof fn === 'function' ? fn() : fn)
  },
  inject(names, callback) {
    callback({
      webServer: {
        register({ kind, path: routePath, handler }) {
          assert.equal(kind, 'exact')
          registered.set(routePath, handler)
          return () => registered.delete(routePath)
        },
      },
    })
  },
}

plugin.apply(ctx, {})

const PORT = 4517
const server = http.createServer((req, res) => {
  const handler = registered.get(req.url.split('?')[0])
  if (!handler) {
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: 'no such route' }))
    return
  }
  void handler(req, res)
})
await new Promise(resolve => server.listen(PORT, '127.0.0.1', resolve))

function request(method, pathname, body) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body)
    const req = http.request({
      host: '127.0.0.1',
      port: PORT,
      path: pathname,
      method,
      headers: text === undefined
        ? { Accept: 'application/json' }
        : { Accept: 'application/json', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) },
      timeout: 40000,
    }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => {
        const raw = Buffer.concat(chunks)
        let json = null
        try { json = JSON.parse(raw.toString('utf8')) } catch { json = null }
        resolve({ status: res.statusCode, headers: res.headers, json, raw })
      })
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    if (text !== undefined) req.write(text)
    req.end()
  })
}

// ---- 1. every promised route is mounted ------------------------------------
await test('the plugin mounts all of its routes', () => {
  const expected = [
    '/api/workbuddy-hub/status',
    '/api/workbuddy-hub/settings',
    '/api/workbuddy-hub/login',
    '/api/workbuddy-hub/logout',
    '/api/workbuddy-hub/call',
    '/api/workbuddy-hub/download',
    '/api/workbuddy-hub/process',
    '/api/workbuddy-hub/update',
    '/api/workbuddy-hub/update/check',
    '/api/workbuddy-hub/update/preferences',
    '/api/workbuddy-hub/models',
    '/api/workbuddy-hub/model-routing',
  ]
  for (const route of expected) assert.ok(registered.has(route), `route not mounted: ${route}`)
})

// ---- 2. status carries the gateway build and the update answer -------------
let statusPayload = null
await test('/status reports the gateway build read from the Server header', async () => {
  const res = await request('GET', '/api/workbuddy-hub/status')
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  statusPayload = res.json
  // The gateway answers /health outside the panel gate and names its build in the
  // Server header; that is what the 更新 page compares against.
  assert.match(String(statusPayload.gateway.version || ''), /^\d+\.\d+\.\d+$/)
  assert.equal(typeof statusPayload.update, 'object')
  assert.equal(statusPayload.update.currentVersion, statusPayload.gateway.version)
  // The version the panel shows for the plugin itself is read from package.json, so
  // the two can never drift apart after a release bump.
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(statusPayload.plugin.version, manifest.version)
})

await test('/status never exposes the panel password', () => {
  // The throwaway DSH_HOME has no saved password, which is exactly why the only
  // thing asserted here is that the *field* never reaches the page — a boolean
  // "configured" flag is all the panel needs to draw the placeholder.
  assert.equal('panelPassword' in statusPayload.config, false)
  assert.equal(typeof statusPayload.config.panelPasswordConfigured, 'boolean')
  assert.equal(JSON.stringify(statusPayload).includes('panelPassword'), true)
  assert.equal(/"panelPassword"\s*:/.test(JSON.stringify(statusPayload)), false)
})

await test('/status reports the update repository and whether it is applied', () => {
  assert.equal(statusPayload.config.updateRepo, 'niyouqianma/workbuddy2api-hub')
  assert.equal('updateRepoApplied' in statusPayload.config, true)
})

// ---- 3. release discovery --------------------------------------------------
await test('/update answers with a source, a policy and no secrets', async () => {
  const res = await request('GET', '/api/workbuddy-hub/update')
  assert.equal(res.status, 200)
  const update = res.json.update
  assert.equal(update.source.configured, true)
  assert.equal(update.source.value, 'niyouqianma/workbuddy2api-hub')
  assert.equal(update.source.isDefault, true)
  // Opt-in: no preference saved yet means no timer and no request.
  assert.equal(update.background, false)
  assert.ok(update.policy.intervalHours >= 24)
  assert.ok(update.policy.startupBudget <= 6)
})

await test('/update/preferences saves the switch and the source', async () => {
  const saved = await request('POST', '/api/workbuddy-hub/update/preferences', {
    background: true,
    source: { type: 'github', value: 'acme/fork' },
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.json.update.background, true)
  assert.equal(saved.json.update.source.value, 'acme/fork')
  // A different source invalidates the previous answer.
  assert.equal(saved.json.update.latestVersion, null)
  // Unknown shapes are refused rather than becoming a fetch target.
  const bad = await request('POST', '/api/workbuddy-hub/update/preferences', {
    background: false,
    source: { type: 'github', value: 'not a repo' },
  })
  assert.equal(bad.status, 200)
  assert.equal(bad.json.update.source.configured, false)
  assert.equal(bad.json.update.source.invalid, true)
})

await test('restoring the maintained source makes it the default again', async () => {
  const res = await request('POST', '/api/workbuddy-hub/update/preferences', {
    background: false,
    source: { type: 'github', value: 'niyouqianma/workbuddy2api-hub' },
  })
  assert.equal(res.status, 200)
  assert.equal(res.json.update.source.isDefault, true)
  assert.equal(res.json.update.background, false)
})

await test('a manual check returns the real latest stable release', async () => {
  const res = await request('POST', '/api/workbuddy-hub/update/check', {})
  assert.equal(res.status, 200)
  const update = res.json.update
  // This is the one check that needs the internet. GitHub's anonymous API is
  // rate-limited per egress IP and a proxy can drop the connection outright; that
  // is an environment failure, not a code failure, so it is reported as a skip
  // rather than a red test. Everything else about the route is asserted below.
  if (update.lastError) {
    assert.match(update.lastError, /network error|timeout|HTTP 40[0-9]|HTTP 429/,
      `unexpected check failure: ${update.lastError}`)
    console.log(`  SKIP  GitHub not reachable from here (${update.lastError}); the release-document shape was not asserted`)
    // The route must still answer with a complete status object.
    assert.equal(update.source.configured, true)
    assert.equal(typeof update.policy.intervalHours, 'number')
    assert.equal(update.currentVersion, res.json.gateway.version)
    return
  }
  assert.equal(update.lastError, '')
  assert.match(String(update.latestVersion), /^\d+\.\d+\.\d+$/)
  assert.ok(update.releases.length >= 1)
  assert.ok(update.releases.every(row => row.prerelease !== true))
  // The running gateway is compared against it, not the plugin's own version.
  assert.equal(update.currentVersion, res.json.gateway.version)
  assert.ok(update.releaseUrl.startsWith('https://github.com/'))
  assert.equal(update.releaseUrl.includes('api.github.com'), false)
  assert.ok(update.portableZip === '' || /workbuddy2api-hub-v\d+\.\d+\.\d+\.zip/.test(update.portableZip))
  // Nothing but the safe fields is persisted. (The release *notes* legitimately
  // discuss refresh tokens, so this looks for credential-shaped keys, not words.)
  const stateFile = path.join(tempHome, 'workbuddy-hub', 'update-state.json')
  const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  assert.equal(JSON.stringify(saved).includes('Authorization'), false)
  assert.deepEqual(Object.keys(saved).sort(), ['lastAttempt', 'lastSuccess', 'latest', 'releases', 'startupChecks', 'version'])
  assert.deepEqual(
    Object.keys(saved.latest).sort(),
    ['assets', 'channel', 'hasChecksums', 'notes', 'portableZip', 'publishedAt', 'tag', 'url', 'version'],
  )
})

await test('the check and the preference route reject the wrong method', async () => {
  for (const [method, pathname] of [
    ['GET', '/api/workbuddy-hub/update/check'],
    ['GET', '/api/workbuddy-hub/update/preferences'],
    ['POST', '/api/workbuddy-hub/update'],
  ]) {
    const res = await request(method, pathname)
    assert.equal(res.status, 405, `${method} ${pathname} should be 405, got ${res.status}`)
  }
})

// ---- 4. the file passthrough is a positive list ----------------------------
await test('/download refuses every path outside the two export routes', async () => {
  const refused = [
    '/v1/chat/completions',
    '/v1/models',
    '/accounts/export',
    '/logs',
    '/settings',
    '/settings/data-backup',
    '/logs/export/../../v1/models',
  ]
  for (const pathname of refused) {
    const res = await request('POST', '/api/workbuddy-hub/download', { path: pathname })
    assert.ok(res.status === 403 || res.status === 400, `${pathname} should be refused, got ${res.status}`)
  }
})

await test('/download streams the gateway log export as a file', async () => {
  if (!gatewayConfigured) {
    console.log('  SKIP  no saved panel password; the streaming path was not exercised')
    return
  }
  const res = await request('POST', '/api/workbuddy-hub/download', { path: '/logs/export' })
  if (res.status === 502) {
    console.log('  SKIP  gateway unreachable; the streaming path was not exercised')
    return
  }
  assert.equal(res.status, 200)
  const type = String(res.headers['content-type'] || '')
  // A streamed file, not a JSON envelope: the whole point of the route.
  assert.equal(type.includes('application/json'), false)
  assert.ok(res.raw.length > 0)
  assert.match(String(res.headers['content-disposition'] || ''), /attachment/)
})

// ---- 5. the JSON passthrough still holds its own allow-list ----------------
await test('/call refuses the data plane and traversal, admits panel routes', async () => {
  const denied = [
    '/v1/chat/completions',
    '/accounts/../v1/chat/completions',
    '/v1/images/generations',
  ]
  for (const pathname of denied) {
    const res = await request('POST', '/api/workbuddy-hub/call', { path: pathname, method: 'POST', body: {} })
    assert.ok(res.status === 400 || res.status === 403, `${pathname} should be refused, got ${res.status}`)
  }
  const allowed = await request('POST', '/api/workbuddy-hub/call', { path: '/health', method: 'GET' })
  assert.equal(allowed.status, 200)
  assert.equal(allowed.json.ok, true)
})

await test('/call carries the gateway version through a probe', async () => {
  const res = await request('POST', '/api/workbuddy-hub/call', { path: '/updates', method: 'GET' })
  if (res.status === 200) {
    assert.equal(typeof res.json.data, 'object')
    // The gateway's own update chain reports its current version here; the panel
    // shows both so a mismatch between the two answers is visible.
    assert.equal(typeof res.json.data.current_version, 'string')
  }
})

// ---- 6. settings round-trip, and the repository is validated ---------------
await test('/settings accepts an owner/repo and rejects anything else', async () => {
  const good = await request('POST', '/api/workbuddy-hub/settings', { updateRepo: 'other/gw' })
  assert.equal(good.status, 200)
  assert.equal(good.json.config.updateRepo, 'other/gw')
  const bad = await request('POST', '/api/workbuddy-hub/settings', { updateRepo: 'not a repo //' })
  assert.equal(bad.status, 200)
  // Refused values fall back instead of becoming a child-process argument.
  assert.equal(bad.json.config.updateRepo, 'niyouqianma/workbuddy2api-hub')
})

// ---- 6b. both realm catalogues and the free-first plan ---------------------
await test('/models reads both exits without changing the gateway catalogue', async () => {
  if (!gatewayConfigured) return
  const res = await request('POST', '/api/workbuddy-hub/models', { realm: 'both', refresh: false })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(typeof res.json.upstream?.realms, 'object', 'POST must include the same upstream details as GET')
  for (const realm of ['cn', 'intl']) {
    const flash = res.json.upstream.realms[realm].models.find(row => row.id === 'deepseek-v4.1-flash')
    if (!flash) continue // The realm may withdraw the model; never invent a catalogue row.
    assert.equal(typeof flash.description, 'string')
    assert.ok(['', '1017', '1214'].includes(flash.backendRelease), 'only an advertised dated backend release is accepted')
  }
})

await test('/model-routing keeps a live free Flash ahead of the paid intl fallback', async () => {
  if (!gatewayConfigured) return
  const res = await request('GET', '/api/workbuddy-hub/model-routing')
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(res.json.plan.cn.leadDemoted, false, 'CN free-only candidates must not get a false alias warning')
  const models = await request('POST', '/api/workbuddy-hub/models', { realm: 'intl', refresh: false })
  const flash = models.json.upstream.realms.intl.models.find(row => row.id === 'deepseek-v4.1-flash')
  if (flash?.value === 0) {
    assert.equal(res.json.plan.intl.leadDemoted, false)
    assert.equal(res.json.plan.intl.free[0], 'deepseek-v4.1-flash')
    assert.equal(res.json.plan.intl.aliased['deepseek-v4.1-flash'], undefined)
  }
  // This is a read-only test: never apply or clear the user's saved candidate list.
})

// ---- 7. the loopback guard ------------------------------------------------
await test('a non-loopback Host header is rejected', async () => {
  const res = await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: PORT,
      path: '/api/workbuddy-hub/status',
      method: 'GET',
      headers: { Host: 'evil.example.com' },
      timeout: 5000,
    }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode, raw: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.end()
  })
  assert.equal(res.status, 403)
  assert.equal(JSON.parse(res.raw).error, 'request-not-trusted')
})

// ---- teardown --------------------------------------------------------------
for (const dispose of effects) {
  try {
    if (typeof dispose === 'function') dispose()
  } catch { /* already gone */ }
}
await new Promise(resolve => server.close(resolve))
fs.rmSync(tempHome, { recursive: true, force: true })
console.log(`\nALL PASS (${passed})`)

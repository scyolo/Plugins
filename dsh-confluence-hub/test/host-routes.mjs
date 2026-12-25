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
// node test/host-routes.mjs runs a loopback gateway with synthetic accounts.
// Pass --live to use the configured gateway and GitHub for the full live check.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

const live = process.argv.includes('--live')
const originalHome = process.env.DSH_HOME
const originalAlias = process.env.WB_INTL_MODEL_ALIAS
const originalFetch = globalThis.fetch
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wb-host-'))
let gatewayConfigured = false

function liveConnection() {
  const home = originalHome || path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh')
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(home, 'workbuddy-hub', 'config.json'), 'utf8'))
    const { baseUrl, panelPassword, gatewayDir, launcher, intlModelAlias, updateRepo } = saved
    return { baseUrl, panelPassword, gatewayDir, launcher, intlModelAlias, updateRepo }
  } catch {
    return {}
  }
}

const fixturePassword = 'fixture-panel-password'
const fixtureToken = 'fixture-panel-token'
const models = [
  { id: 'deepseek-v4.1-flash', credits: 'x0.00', descriptionZh: 'V4.1-Flash-1214' },
  { id: 'deepseek-v4.1-flash-sg', credits: 'x0.11' },
]
const gateway = http.createServer(async (req, res) => {
  const json = (status, payload) => {
    res.writeHead(status, { 'Content-Type': 'application/json', Server: 'wb-proxy/2.3.5' })
    res.end(JSON.stringify(payload))
  }
  if (req.url === '/health') return json(200, { realm: 'cn' })
  if (req.url === '/panel/login' && req.method === 'POST') {
    let body = ''
    for await (const chunk of req) body += chunk
    if (JSON.parse(body).password !== fixturePassword) return json(401, {})
    return json(200, { token: fixtureToken })
  }
  if (req.headers['x-panel-token'] !== fixtureToken) return json(401, {})
  switch (req.url) {
    case '/updates': return json(200, { current_version: '2.3.5' })
    case '/settings': return json(200, { daily_chat_prefer_flash: true })
    case '/v1/models?realm=cn':
    case '/v1/models?realm=intl': return json(200, { data: models })
    case '/logs/export':
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Disposition': 'attachment; filename=log.txt' })
      return res.end('fixture log')
    default: return json(404, {})
  }
})

async function listen(target) {
  target.listen(0, '127.0.0.1')
  await once(target, 'listening')
}

async function syntheticConnection() {
  await listen(gateway)
  // Exercise adaptive routing even when the invoking shell forces a paid alias.
  delete process.env.WB_INTL_MODEL_ALIAS
  globalThis.fetch = async url => {
    assert.equal(url, 'https://api.github.com/repos/niyouqianma/workbuddy2api-hub/releases?per_page=20')
    return Response.json([
      { tag_name: 'v2.4.1', prerelease: true },
      { tag_name: 'v2.4.0', html_url: 'https://github.com/niyouqianma/workbuddy2api-hub/releases/tag/v2.4.0' },
    ])
  }
  const gatewayDir = path.join(tempHome, 'gateway')
  const catalog = path.join(gatewayDir, 'catalog')
  fs.mkdirSync(catalog, { recursive: true })
  for (const realm of ['cn', 'intl']) {
    fs.writeFileSync(path.join(catalog, 'product-config-' + realm + '.json'), JSON.stringify({ data: { models } }))
  }
  return {
    baseUrl: 'http://127.0.0.1:' + gateway.address().port,
    panelPassword: fixturePassword,
    gatewayDir,
    gatewayDirDetected: true,
  }
}


// In-memory pluginManager/pluginMarket doubles for /plugin-update/* route tests so
// HTTP tests never touch the real profile or globalThis.fetch.
const selfUpdateProfileDir = path.join(tempHome, 'self-update-profile')
const selfUpdateCalls = []
const selfUpdateProfilePkg = path.join(selfUpdateProfileDir, 'package.json')
const selfUpdateInstalledPkg = path.join(selfUpdateProfileDir, 'node_modules', 'dsh-confluence-hub', 'package.json')
fs.mkdirSync(path.dirname(selfUpdateInstalledPkg), { recursive: true })
fs.writeFileSync(selfUpdateProfilePkg, JSON.stringify({
  name: 'test-profile',
  dependencies: { 'dsh-confluence-hub': 'link:D:/local/dsh-confluence-hub' },
  dsh: { profile: { bundles: ['dsh-confluence-hub'] } },
}, null, 2))
fs.writeFileSync(selfUpdateInstalledPkg, JSON.stringify({ name: 'dsh-confluence-hub', version: '0.8.0' }))
const selfUpdateIndexes = ['https://market.example.com/other.json']
const selfUpdateConfig = {
  fetchImpl: async (url) => {
    const u = String(url)
    if (u.endsWith('/market-index.json')) {
      return new Response(JSON.stringify({
        format: 1,
        plugins: [{
          name: 'dsh-confluence-hub',
          version: '9.9.9',
          versions: [{
            version: '9.9.9',
            publishTimestamp: 1766600000,
            source: {
              type: 'git',
              url: 'https://github.com/scyolo/Plugins',
              commit: 'b'.repeat(40),
              path: 'dsh-confluence-hub',
            },
            engines: { dsh: '>=0.3.0' },
          }],
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (u.includes('/releases/tags/')) {
      return new Response(JSON.stringify({
        body: 'HTTP route release notes',
        html_url: 'https://github.com/scyolo/Plugins/releases/tag/confluence-hub-v9.9.9',
        assets: [{
          name: 'dsh-confluence-hub-9.9.9.tgz',
          browser_download_url: 'https://github.com/scyolo/Plugins/releases/download/confluence-hub-v9.9.9/dsh-confluence-hub-9.9.9.tgz',
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (u.includes('/commits/')) {
      return new Response(JSON.stringify({ commit: { message: 'release v9.9.9' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response('unexpected self-update url: ' + u, { status: 404 })
  },
  profileDir: selfUpdateProfileDir,
  statePath: path.join(tempHome, 'workbuddy-hub', 'plugin-self-update.json'),
  checkDelayMs: -1,
  hasHmr: () => false,
  getPluginManager: () => ({
    profile: { dir: selfUpdateProfileDir },
    ownerContext: { get: () => undefined },
    async listBundles() {
      const saved = JSON.parse(fs.readFileSync(selfUpdateProfilePkg, 'utf8'))
      return [{
        name: 'dsh-confluence-hub',
        version: JSON.parse(fs.readFileSync(selfUpdateInstalledPkg, 'utf8')).version,
        source: saved.dependencies['dsh-confluence-hub'],
        installed: true,
        enabled: saved.dsh.profile.bundles.includes('dsh-confluence-hub'),
        removable: true,
        availability: 'profile',
        official: false,
      }]
    },
    async removeBundle() {
      throw new Error('non-HMR test must not call removeBundle')
    },
    async installBundle(spec, options) {
      selfUpdateCalls.push({ spec, options })
      await new Promise(resolve => setTimeout(resolve, 25))
      const saved = JSON.parse(fs.readFileSync(selfUpdateProfilePkg, 'utf8'))
      saved.dependencies['dsh-confluence-hub'] = spec
      fs.writeFileSync(selfUpdateProfilePkg, JSON.stringify(saved, null, 2))
      fs.writeFileSync(selfUpdateInstalledPkg, JSON.stringify({ name: 'dsh-confluence-hub', version: options.expected.version }))
      return { application: 'applied', changed: true }
    },
  }),
  getPluginMarket: () => ({
    listIndexes: () => selfUpdateIndexes.slice(),
    async setIndexes(next) {
      selfUpdateIndexes.length = 0
      selfUpdateIndexes.push(...next)
    },
  }),
}

// ---- boot the plugin -------------------------------------------------------
const registered = new Map()
const effects = []
const ctx = {
  logger: { info() {}, warn() {} },
  effect(fn) {
    // cordis: an effect body returns its own disposer.
    effects.push(typeof fn === 'function' ? fn() : fn)
  },
  inject(names, callback) {
    if (names.every(name => this[name])) return callback(this)
  },
  webServer: {
    register({ kind, path: routePath, handler }) {
      assert.equal(kind, 'exact')
      assert.equal(registered.has(routePath), false, 'duplicate route: ' + routePath)
      registered.set(routePath, handler)
      return () => registered.delete(routePath)
    },
  },
}

const server = http.createServer((req, res) => {
  const handler = registered.get(req.url.split('?')[0])
  if (!handler) {
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: false, error: 'no such route' }))
    return
  }
  void handler(req, res)
})
before(async () => {
  const connection = live ? liveConnection() : await syntheticConnection()
  const tempState = path.join(tempHome, 'workbuddy-hub')
  fs.mkdirSync(tempState)
  fs.writeFileSync(path.join(tempState, 'config.json'), JSON.stringify({
    ...connection, autoLogin: true, pollSeconds: 15, modelWatchMinutes: 0,
  }), { mode: 0o600 })
  gatewayConfigured = Boolean(connection.panelPassword)
  process.env.DSH_HOME = tempHome
  const plugin = await import(pathToFileURL(path.join(root, 'index.js')).href)
  plugin.apply(ctx, { selfUpdate: selfUpdateConfig })
  await listen(server)
})

after(async () => {
  try {
    for (const dispose of effects.reverse()) {
      if (typeof dispose === 'function') await dispose()
    }
    assert.equal(registered.size, 0, 'all host routes must be released')
  } finally {
    for (const target of [server, gateway]) {
      if (target.listening) await new Promise(resolve => target.close(resolve))
    }
    globalThis.fetch = originalFetch
    if (originalHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = originalHome
    if (originalAlias !== undefined) process.env.WB_INTL_MODEL_ALIAS = originalAlias
    fs.rmSync(tempHome, { recursive: true, force: true })
  }
})

function request(method, pathname, body) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body)
    const req = http.request({
      host: '127.0.0.1',
      port: server.address().port,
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
test('the plugin mounts all of its routes', () => {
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
test('/status reports the gateway build read from the Server header', async () => {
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

test('/status never exposes the panel password', () => {
  if (!live) {
    assert.equal(statusPayload.gateway.version, '2.3.5')
    assert.equal(statusPayload.config.panelPasswordConfigured, true)
    assert.ok(!JSON.stringify(statusPayload).includes(fixturePassword))
    assert.ok(!JSON.stringify(statusPayload).includes(fixtureToken))
  }
  assert.equal('panelPassword' in statusPayload.config, false)
  assert.equal(typeof statusPayload.config.panelPasswordConfigured, 'boolean')
  assert.equal(JSON.stringify(statusPayload).includes('panelPassword'), true)
  assert.equal(/"panelPassword"\s*:/.test(JSON.stringify(statusPayload)), false)
})

test('/status reports the update repository and whether it is applied', () => {
  assert.equal(statusPayload.config.updateRepo, 'niyouqianma/workbuddy2api-hub')
  assert.equal('updateRepoApplied' in statusPayload.config, true)
})

// ---- 3. release discovery --------------------------------------------------
test('/update answers with a source, a policy and no secrets', async () => {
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

test('/update/preferences saves the switch and the source', async () => {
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

test('restoring the maintained source makes it the default again', async () => {
  const res = await request('POST', '/api/workbuddy-hub/update/preferences', {
    background: false,
    source: { type: 'github', value: 'niyouqianma/workbuddy2api-hub' },
  })
  assert.equal(res.status, 200)
  assert.equal(res.json.update.source.isDefault, true)
  assert.equal(res.json.update.background, false)
})

test('a manual check returns the latest stable release', async () => {
  const res = await request('POST', '/api/workbuddy-hub/update/check', {})
  assert.equal(res.status, 200)
  const update = res.json.update
  // This is the one check that needs the internet. GitHub's anonymous API is
  // rate-limited per egress IP and a proxy can drop the connection outright; that
  // is an environment failure, not a code failure, so it is reported as a skip
  // rather than a red test. Everything else about the route is asserted below.
  if (live && update.lastError) {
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
  if (!live) assert.equal(update.latestVersion, '2.4.0')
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

test('the check and the preference route reject the wrong method', async () => {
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
test('/download refuses every path outside the two export routes', async () => {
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

test('/download streams the gateway log export as a file', async () => {
  if (!gatewayConfigured) {
    console.log('  SKIP  no saved panel password; the streaming path was not exercised')
    return
  }
  const res = await request('POST', '/api/workbuddy-hub/download', { path: '/logs/export' })
  if (live && res.status === 502) {
    console.log('  SKIP  gateway unreachable; the streaming path was not exercised')
    return
  }
  assert.equal(res.status, 200)
  const type = String(res.headers['content-type'] || '')
  // A streamed file, not a JSON envelope: the whole point of the route.
  assert.equal(type.includes('application/json'), false)
  assert.ok(res.raw.length > 0)
  if (!live) assert.equal(res.raw.toString(), 'fixture log')
  assert.match(String(res.headers['content-disposition'] || ''), /attachment/)
})

// ---- 5. the JSON passthrough still holds its own allow-list ----------------
test('/call refuses the data plane and traversal, admits panel routes', async () => {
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

test('/call carries the gateway version through a probe', async () => {
  const res = await request('POST', '/api/workbuddy-hub/call', { path: '/updates', method: 'GET' })
  if (!live) {
    assert.equal(res.status, 200)
    assert.equal(res.json.data?.current_version, '2.3.5')
  }
  if (res.status === 200) {
    assert.equal(typeof res.json.data, 'object')
    // The gateway's own update chain reports its current version here; the panel
    // shows both so a mismatch between the two answers is visible.
    assert.equal(typeof res.json.data.current_version, 'string')
  }
})

// ---- 6. settings round-trip, and the repository is validated ---------------
test('/settings accepts an owner/repo and rejects anything else', async () => {
  const good = await request('POST', '/api/workbuddy-hub/settings', { updateRepo: 'other/gw' })
  assert.equal(good.status, 200)
  assert.equal(good.json.config.updateRepo, 'other/gw')
  const bad = await request('POST', '/api/workbuddy-hub/settings', { updateRepo: 'not a repo //' })
  assert.equal(bad.status, 200)
  // Refused values fall back instead of becoming a child-process argument.
  assert.equal(bad.json.config.updateRepo, 'niyouqianma/workbuddy2api-hub')
})

// ---- 6b. both realm catalogues and the free-first plan ---------------------
test('/models reads both exits without changing the gateway catalogue', async () => {
  if (!gatewayConfigured) return
  const res = await request('POST', '/api/workbuddy-hub/models', { realm: 'both', refresh: false })
  assert.equal(res.status, 200)
  assert.equal(res.json.ok, true)
  assert.equal(typeof res.json.upstream?.realms, 'object', 'POST must include the same upstream details as GET')
  for (const realm of ['cn', 'intl']) {
    const flash = res.json.upstream.realms[realm].models.find(row => row.id === 'deepseek-v4.1-flash')
    if (!live) assert.equal(flash?.value, 0, realm)
    if (!flash) continue // The realm may withdraw the model; never invent a catalogue row.
    assert.equal(typeof flash.description, 'string')
    assert.ok(['', '1017', '1214'].includes(flash.backendRelease), 'only an advertised dated backend release is accepted')
  }
})

test('/model-routing keeps a live free Flash ahead of the paid intl fallback', async () => {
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


// ---- 8. plugin self-update routes (in-memory doubles) -----------------------
test('/plugin-update routes check, report, install, persist preferences and subscribe market', async () => {
  for (const suffix of ['', '/check', '/install', '/preferences', '/market']) {
    assert.equal(registered.has('/api/workbuddy-hub/plugin-update' + suffix), true, 'missing route ' + suffix)
  }

  const pref = await request('POST', '/api/workbuddy-hub/plugin-update/preferences', { autoCheck: false })
  assert.equal(pref.status, 200)
  assert.equal(pref.json.ok, true)
  assert.equal(pref.json.selfUpdate.autoCheck, false)

  const initial = await request('GET', '/api/workbuddy-hub/plugin-update')
  assert.equal(initial.status, 200)
  assert.equal(initial.json.ok, true)
  assert.equal(initial.json.selfUpdate.currentVersion, '0.8.0')
  assert.equal(initial.json.selfUpdate.installKind, 'link')

  const check = await request('POST', '/api/workbuddy-hub/plugin-update/check', {})
  assert.equal(check.status, 200)
  assert.equal(check.json.ok, true)
  assert.equal(check.json.check.latestVersion, '9.9.9')
  assert.equal(check.json.selfUpdate.updateAvailable, true)
  assert.equal(check.json.selfUpdate.lastCheck.commit, 'b'.repeat(40))
  assert.match(check.json.selfUpdate.lastCheck.notes, /HTTP route release notes/)

  const start = await request('POST', '/api/workbuddy-hub/plugin-update/install', { method: 'tarball' })
  assert.equal(start.status, 200)
  assert.equal(start.json.ok, true)
  assert.equal(start.json.started, true)

  let job = null
  for (let i = 0; i < 80; i++) {
    await new Promise(resolve => setTimeout(resolve, 50))
    const st = await request('GET', '/api/workbuddy-hub/plugin-update')
    job = st.json.selfUpdate.job
    if (job && !job.active) break
  }
  assert.ok(job, 'job status present')
  assert.equal(job.stage, 'done')
  assert.equal(job.ok, true)
  assert.equal(selfUpdateCalls.length, 1)
  assert.match(selfUpdateCalls[0].spec, /dsh-confluence-hub-9\.9\.9\.tgz$/)
  assert.equal(selfUpdateCalls[0].options.expected.version, '9.9.9')

  const m1 = await request('POST', '/api/workbuddy-hub/plugin-update/market', {})
  assert.equal(m1.json.ok, true)
  assert.equal(m1.json.market.added, true)
  const m2 = await request('POST', '/api/workbuddy-hub/plugin-update/market', {})
  assert.equal(m2.json.ok, true)
  assert.equal(m2.json.market.already, true)
  assert.equal(selfUpdateIndexes.length, 2)
  assert.ok(selfUpdateIndexes[0].includes('other.json'), 'existing market indexes preserved')

  const nonLoopback = await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: server.address().port,
      path: '/api/workbuddy-hub/plugin-update/install',
      method: 'POST',
      headers: { Host: 'evil.example.com', 'Content-Type': 'application/json' },
      timeout: 5000,
    }, response => {
      response.resume()
      response.on('end', () => resolve(response.statusCode))
    })
    req.on('error', reject)
    req.end('{}')
  })
  assert.equal(nonLoopback, 403, 'self-update install requires loopback guard')
})

// ---- 7. the loopback guard ------------------------------------------------
test('a non-loopback Host header is rejected', async () => {
  const res = await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: server.address().port,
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

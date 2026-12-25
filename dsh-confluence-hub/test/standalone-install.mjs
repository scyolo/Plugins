// Run the shipped package offline outside the plugin workspace. For a standalone
// checkout, point DSH_TEST_NODE_MODULES at an installed DSH node_modules folder.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const packageName = 'dsh-confluence-hub'
const channels = ['lobsterai', 'qoder', 'qodercn', 'trae', 'cline', 'loomy', 'raccoon', 'minimax', 'minimaxintl', 'zcode', 'gemini']
const rpcPath = '/api/workbuddy-channels'
const prefix = '/api/workbuddy-hub'

function copyHostModules(destination) {
  const modules = process.env.DSH_TEST_NODE_MODULES
    ? path.resolve(process.env.DSH_TEST_NODE_MODULES)
    : createRequire(import.meta.url).resolve.paths('@deepseek-ai/cordis').find(dir =>
        fs.existsSync(path.join(dir, '@deepseek-ai/cordis/package.json')))
  assert.ok(modules, 'Set DSH_TEST_NODE_MODULES to the DSH node_modules directory for offline installation tests')
  const required = new Set(['@deepseek-ai/cordis', '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-credentials', '@deepseek-ai/schemastery'])
  for (const name of required) {
    const source = path.join(modules, name)
    const manifest = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'))
    assert.equal(manifest.name, name)
    for (const dep of Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })) {
      if (!manifest.peerDependenciesMeta?.[dep]?.optional) required.add(dep)
    }
    fs.cpSync(source, path.join(destination, name), {
      recursive: true, dereference: true,
      filter: file => path.basename(file) !== 'node_modules',
    })
  }
}

function testArchive() {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-install-'))
  const installation = path.join(sandbox, 'node_modules', packageName)
  const profile = path.join(sandbox, 'profile')
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    USERPROFILE: sandbox, HOME: sandbox, DSH_HOME: profile, TEMP: sandbox, TMP: sandbox, TMPDIR: sandbox }
  const run = (file, args, cwd = sandbox) => execFileSync(file, args, {
    cwd, env, windowsHide: true, encoding: 'utf8', timeout: 30000,
  })
  try {
    fs.mkdirSync(installation, { recursive: true })
    fs.mkdirSync(profile)
    copyHostModules(path.join(sandbox, 'node_modules'))
    const npm = process.env.npm_execpath || (process.platform === 'win32'
      ? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js') : 'npm')
    const args = ['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', sandbox,
      '--cache', path.join(sandbox, 'cache'), '--userconfig', path.join(sandbox, 'npmrc')]
    const output = npm === 'npm' ? run(npm, args, root) : run(process.execPath, [npm, ...args], root)
    const [archive] = JSON.parse(output)
    assert.equal(archive.name, packageName)
    for (const file of ['lib/channels/pack.js', 'lib/channels/qoder-auth-wasm.wasm',
      'lib/channels/NOTICE.md', 'lib/channels/LICENSE', 'icon.svg', 'client.js']) {
      assert.ok(archive.files.some(entry => entry.path === file && entry.size > 0), 'Missing file: ' + file)
    }
    run('tar', ['-xzf', archive.filename, '-C', installation, '--strip-components=1'])
    fs.copyFileSync(fileURLToPath(import.meta.url), path.join(sandbox, 'run.mjs'))
    // The child can access only the archive, copied runtime and synthetic profile.
    const result = run(process.execPath, ['--permission', '--allow-fs-read=' + sandbox,
      '--allow-fs-write=' + profile, 'run.mjs', '--installed'])
    process.stdout.write(result)
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 3 })
  }
}

async function testInstalled() {
  assert.ok(process.permission)
  assert.equal(process.env.DSH_HOME, path.resolve('profile'))
  const profile = process.env.DSH_HOME
  const config = path.join(profile, 'workbuddy-hub', 'config.json')
  const saved = JSON.stringify({ autoLogin: false, pollSeconds: 27, modelWatchMinutes: 0 })
  fs.mkdirSync(path.dirname(config))
  fs.writeFileSync(config, saved)
  const offline = () => { throw new Error('Offline test host') }
  globalThis.fetch = offline
  net.Socket.prototype.connect = offline
  net.Server.prototype.listen = offline

  const { Context, Service } = await import('@deepseek-ai/cordis')
  const { LlmAdapter, LlmRuntime } = await import('@deepseek-ai/dsh-llm')
  const ctx = new Context()
  const llm = new LlmRuntime(ctx)
  const routes = new Map()
  const endpoints = new Map()
  function register(map, key, value) {
    assert.ok(!map.has(key), 'Duplicate registration: ' + key)
    map.set(key, value)
    return () => map.delete(key)
  }
  // Cordis scopes a service's ctx to the calling plugin. Its fetch endpoints
  // should disappear when that plugin is disabled, with the host still alive.
  class Connection extends Service {
    admit(req) { return req.headers.host === 'localhost' ? undefined : { rejection: 403 } }
    get fetch() {
      return { register: entry => this.ctx.effect(() => register(endpoints, entry.path, entry.fetch)) }
    }
  }
  new Connection(ctx, 'connection')
  ctx.provide('connection.authentication', {})
  ctx.provide('profileContext', { home: profile })
  ctx.provide('webServer', {
    register(entry) {
      assert.equal(entry.kind, 'exact')
      assert.ok(entry.path.startsWith(prefix + '/'), entry.path)
      return register(routes, entry.path, entry.handler)
    },
  })

  async function get(suffix) {
    const url = prefix + suffix
    assert.ok(routes.has(url), 'Missing route: ' + url)
    const req = Object.assign(Readable.from([]), {
      method: 'GET', url, headers: { host: 'localhost' }, socket: { remoteAddress: '127.0.0.1' },
    })
    const res = Object.assign(new EventEmitter(), {
      writeHead(status) { this.status = status },
      end(body) { this.data = JSON.parse(body) },
    })
    await routes.get(url)(req, res)
    assert.equal(res.status, 200, url)
    return res.data
  }
  const plugin = await import('dsh-confluence-hub')
  assert.equal(plugin.name, packageName)
  const client = fs.readFileSync(new URL(import.meta.resolve('dsh-confluence-hub/client')), 'utf8')
  assert.doesNotMatch(client, /api\/(?:codearts-hub|our-free-model)|['"]channel-pack['"]/)
  assert.match(client, /workbuddy-channels/)
  assert.ok(client.includes('/api/workbuddy-hub/codearts'))
  const subscriptions = path.join(profile, 'our-free-model', 'subscriptions', 'credentials.json')
  const id = '11111111-2222-4333-8444-555555555555'
  const fixture = JSON.stringify({ version: 1, futureField: 'keep', accounts: [{
    id, provider: 'api', label: 'Offline test', enabled: true,
    baseUrl: 'https://example.invalid/v1', format: 'openai-chat', models: ['smoke-model'],
    credentials: { apiKey: 'offline-fixture-only' },
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  }] })

  const channelFile = path.join(profile, 'channel-pack', 'state.json')
  const checkinFile = path.join(profile, 'channel-pack', 'auto-checkin.json')
  const checkinFixture = JSON.stringify({ schema: 'channel-pack/auto-checkin/v1', enabled: false, lastDate: '2026-10-12' })
  const channelFixture = JSON.stringify({ accounts: [{
    id: 'qoder-test', provider: 'qoder', credentialRef: 'QODER_ACCOUNT_TEST', nickname: 'Offline channel',
    refreshable: false, enabled: false, createdAt: 1700000000000,
  }], disabledModels: { qoder: { 'offline-historical-model': true } }, futureField: 'keep' })

  async function rpc(method, payload) {
    const response = await endpoints.get(rpcPath)(new Request('http://localhost' + rpcPath, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'smoke', method: 'workbuddy-channels',
        payload: { method, payload } }),
    }))
    const { rpcId, result } = await response.json()
    assert.equal(rpcId, 'smoke')
    assert.equal(result.ok, true, method)
    return result.value
  }

  async function waitForChannels() {
    const deadline = Date.now() + 5000
    while (!endpoints.has(rpcPath) && Date.now() < deadline) await delay(25)
    assert.ok(endpoints.has(rpcPath), 'Missing channel RPC')
    assert.deepEqual(llm.listProviders().map(row => row.id).sort(), ['codeart', 'workbuddy-clients', ...channels].sort())
  }

  async function exercise(hasAccount) {
    await waitForChannels()
    const workbuddy = await get('/status')
    assert.equal(workbuddy.config.pollSeconds, 27)
    assert.equal(workbuddy.gateway.reachable, false)
    assert.equal((await get('/codearts/status')).provider.id, 'codeart')
    const accounts = (await get('/clients/subscriptions')).accounts
    const models = await llm.listModels('workbuddy-clients')
    assert.doesNotMatch(JSON.stringify([accounts, models]), /offline-fixture-only/)
    if (hasAccount) {
      assert.equal(accounts.length, 1)
      assert.equal(accounts[0].label, 'Offline test')
      assert.deepEqual(models.map(model => model.id), ['subscription:' + id + '/smoke-model'])
    } else {
      assert.deepEqual(accounts, [])
      assert.deepEqual(models, [])
    }
    assert.equal((await get('/clients/eac/status')).authorized, false)
    const { statuses } = await rpc('provider.status', { providers: channels })
    for (const provider of channels) {
      const expected = hasAccount && provider === 'qoder' ? 1 : 0
      assert.equal(statuses[provider]?.accounts.total, expected, provider)
      const listing = await rpc('account.list', { provider })
      assert.equal(listing.accounts.length, expected, provider)
      if (expected) assert.equal(listing.accounts[0].nickname, 'Offline channel')
      const catalog = await rpc('model.list', { provider })
      assert.ok(Array.isArray(catalog.models), provider)
      if (expected) assert.ok(catalog.models.some(model => model.id === 'offline-historical-model' && model.disabled))
    }
    const { autoCheckin } = await rpc('usage.autoCheckin', {})
    assert.equal(autoCheckin.enabled, false)
    assert.equal(autoCheckin.lastDate, hasAccount ? '2026-10-12' : '')
  }

  function checkCleanup(hasAccount) {
    assert.equal(routes.size, 0, 'HTTP route leak')
    assert.equal(endpoints.size, 0, 'Channel RPC leak')
    assert.deepEqual(llm.listProviders(), [], 'Model adapter leak')
    assert.equal(fs.readFileSync(config, 'utf8'), saved)
    if (hasAccount) {
      assert.equal(fs.readFileSync(checkinFile, 'utf8'), checkinFixture)
      assert.equal(fs.readFileSync(channelFile, 'utf8'), channelFixture)
      assert.equal(fs.readFileSync(subscriptions, 'utf8'), fixture)
    } else {
      assert.ok(!fs.existsSync(checkinFile) && !fs.existsSync(channelFile))
    }
  }

  for (const hasAccount of [false, true]) {
    if (hasAccount) {
      fs.mkdirSync(path.dirname(subscriptions), { recursive: true, mode: 0o700 })
      fs.writeFileSync(subscriptions, fixture, { mode: 0o600, flag: 'wx' })
      fs.mkdirSync(path.dirname(checkinFile), { recursive: true })
      fs.writeFileSync(checkinFile, checkinFixture, { flag: 'wx' })
      fs.writeFileSync(channelFile, channelFixture, { flag: 'wx' })
    }
    const fiber = ctx.plugin(plugin, {})
    try {
      await fiber
      if (!hasAccount) {
        // A cold DSH startup may publish credentials after the sidebar loads.
        // Both HTTP consoles must already work while the channel fiber waits.
        assert.equal((await get('/status')).config.pollSeconds, 27)
        assert.equal((await get('/codearts/status')).provider.id, 'codeart')
        assert.equal(endpoints.has(rpcPath), false)
        ctx.provide('credentials', { describe() {}, async resolve() {}, set: offline, unset: offline })
      }
      await exercise(hasAccount)
    } finally {
      await fiber.dispose()
    }
    checkCleanup(hasAccount)
  }

  // Simulate an owner still disposing during a hot reload. Other routes must
  // remain available, and the first release should activate the channel pool.
  const release = llm.registerAdapter(['qoder'], new LlmAdapter())
  const fiber = ctx.plugin(plugin, {})
  try {
    await fiber
    await delay(0)
    assert.equal((await get('/codearts/status')).provider.id, 'codeart')
    assert.equal((await get('/clients/subscriptions')).accounts.length, 1)
    assert.equal(endpoints.has(rpcPath), false)
    assert.deepEqual(llm.listProviders().map(row => row.id).sort(), ['codeart', 'qoder', 'workbuddy-clients'])
    release()
    await waitForChannels()
    assert.equal((await rpc('account.list', { provider: 'qoder' })).accounts[0].id, 'qoder-test')
  } finally {
    await fiber.dispose()
  }
  checkCleanup(true)
  console.log('PASS: isolated install, two standalone boots, 11 channels, saved models, CodeArts, owner handoff and cleanup')
}

if (process.argv[2] === '--installed') await testInstalled()
else testArchive()

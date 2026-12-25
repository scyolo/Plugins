// Boot the embedded service outside the plugin tree with a disposable profile.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workbuddy-codearts-'))
const profile = path.join(root, 'profile')
const prefix = '/api/workbuddy-hub/codearts'
const previousHome = process.env.DSH_HOME
const previousFetch = globalThis.fetch
const runtime = path.join(profile, 'codearts-hub-runtime.json')
const accountFile = path.join(profile, 'codearts-hub-accounts.json')
const routes = new Map()
const providers = new Map()
let conflict = false
const listeners = new Set()
const disposers = []
const ctx = {
  effect(fn) {
    const off = fn()
    if (typeof off === 'function') disposers.push(off)
  },
  inject(keys, fn) {
    assert.ok(keys.every(key => this[key]))
    fn(this)
  },
  on(event, fn) {
    assert.equal(event, 'llm/adapters-updated')
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  llm: {
    listProviders() { return Array.from(providers.keys(), id => ({ id })) },
    registerAdapter(ids, adapter) {
      assert.deepEqual(ids, ['codeart'])
      if (conflict) throw Object.assign(new Error('registration race'), { code: 'DUPLICATE_ADAPTER' })
      assert.equal(providers.has('codeart'), false)
      providers.set('codeart', adapter)
      return () => providers.delete('codeart')
    },
    resolveModelInfo(id, model) { return providers.get(id).resolveModel(id, model) },
  },
  webServer: {
    register({ kind, path: route, handler }) {
      assert.equal(kind, 'exact')
      assert.ok(route.startsWith(prefix + '/'))
      assert.equal(routes.has(route), false, route)
      routes.set(route, handler)
      return () => routes.delete(route)
    },
  },
}
function dispose() {
  while (disposers.length) disposers.pop()()
  assert.equal(routes.size, 0)
  assert.equal(listeners.size, 0)
}
async function request(url, { method = 'GET', body, status = 200, host = 'localhost' } = {}) {
  const handler = routes.get(prefix + url.split('?')[0])
  assert.equal(typeof handler, 'function', url)
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
    method, url: prefix + url, headers: { host }, socket: { remoteAddress: '127.0.0.1' },
  })
  let answer
  const res = {
    writeHead(code) { this.headersSent = true; this.code = code },
    end(text) { answer = JSON.parse(text) },
  }
  await handler(req, res)
  assert.equal(res.code, status, url)
  return answer
}

try {
  fs.mkdirSync(profile)
  fs.cpSync(new URL('../lib/codearts/', import.meta.url), path.join(root, 'lib/codearts'), { recursive: true })
  fs.copyFileSync(new URL('../package.json', import.meta.url), path.join(root, 'package.json'))
  fs.copyFileSync(new URL('../client.js', import.meta.url), path.join(root, 'client.js'))
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  process.env.DSH_HOME = profile
  globalThis.fetch = async () => { throw new Error('offline fixture') }
  const { applyCodeArts } = await import(pathToFileURL(path.join(root, 'lib/codearts/index.js')))

  const models = [{ id: 'primary', strengths: ['low', 'high'], supportsImages: true }, { id: 'other' }]
  const preferences = JSON.stringify({ keepAlive: false, autoClaim: false, enabledModels: ['primary'],
    catalog: { models }, custom: 'keep' })
  fs.writeFileSync(runtime, preferences)
  providers.set('codeart', {})
  applyCodeArts(ctx)
  assert.equal(routes.size, 1)
  await request('/status', { status: 503 })
  assert.deepEqual(fs.readdirSync(profile), ['codearts-hub-runtime.json'])
  assert.equal(fs.readFileSync(runtime, 'utf8'), preferences)
  providers.delete('codeart')
  // Another owner may take the route after listProviders but before registerAdapter.
  conflict = true
  for (const listener of listeners) listener()
  await new Promise(resolve => queueMicrotask(resolve))
  assert.equal(listeners.size, 1)
  assert.equal(routes.size, 1)
  await request('/status', { status: 503 })
  conflict = false
  for (const listener of listeners) listener()
  await new Promise(resolve => queueMicrotask(resolve))
  assert.equal(listeners.size, 0)
  assert.equal(providers.size, 1)
  assert.ok(routes.size >= 19)
  const status = await request('/status')
  assert.equal(status.plugin.id, manifest.name)
  assert.equal(status.plugin.version, manifest.version)
  assert.equal(status.provider.id, 'codeart')
  assert.equal(status.summary.accounts, 0)
  assert.equal(status.keeper.enabled, false)
  assert.equal(status.catalog.source, 'cache')
  assert.equal(status.features.dock, true)
  assert.deepEqual(status.enabledModels, ['primary'])
  const discovery = await request('/refresh-models', { method: 'POST' })
  assert.equal(discovery.refreshed, false)
  assert.equal(discovery.count, models.length)
  const noAccount = await request('/keeper', { method: 'POST', body: { action: 'start' } })
  assert.equal(noAccount.ok, false)
  assert.equal(noAccount.keeper.enabled, false)
  await request('/automation/toggle', { method: 'POST', body: { id: 'renew', enabled: true }, status: 400 })
  await request('/enabled-models', { method: 'POST', body: {}, status: 400 })
  await request('/enabled-models', { method: 'POST', body: { enabledModels: ['obsolete'] }, status: 409 })
  assert.equal(fs.readFileSync(runtime, 'utf8'), preferences)
  const adapter = providers.get('codeart')
  assert.deepEqual((await adapter.listModels()).map(model => model.id), ['primary'])
  const prepared = await adapter.prepareCall('codeart', 'primary')
  assert.deepEqual(prepared.model.inputModalities, ['text', 'image'])
  assert.equal(typeof prepared.stream, 'function')
  await request('/status', { host: 'remote.example', status: 403 })
  await request('/login', { status: 405 })
  assert.equal((await request('/login/status?state=missing')).status, 'expired')
  assert.ok((await request('/automation')).automation.jobs.length > 0)
  const doctor = await request('/doctor')
  assert.equal(doctor.checks.find(row => row.name === 'Provider 注册').status, 'ok')
  assert.equal(doctor.checks.find(row => row.name === '客户端产物').status, 'ok')
  dispose()
  assert.equal(providers.size, 0)

  const fixture = JSON.stringify({ version: 2, order: ['demo'], accounts: {
    demo: { key: 'demo', label: 'Sample', enabled: false, autoRenew: false, weight: 9,
      refreshToken: 'test-only-placeholder', secretAccessKey: 'fixture-secret',
      expiration: '2020-01-01T00:00:00.000Z' },
  } })
  fs.writeFileSync(accountFile, fixture)
  applyCodeArts(ctx, { showDock: false })
  assert.equal(providers.size, 1)
  const existing = await request('/status')
  assert.equal(existing.features.dock, false)
  assert.equal(existing.accounts[0].label, 'Sample')
  assert.equal(existing.accounts[0].autoRenew, false)
  assert.equal(existing.accounts[0].weight, 9)
  assert.equal(fs.readFileSync(accountFile, 'utf8'), fixture)
  const fresh = JSON.parse(fixture)
  fresh.accounts.demo.label = 'Renamed'
  fs.writeFileSync(accountFile, JSON.stringify(fresh))
  assert.equal((await request('/status')).accounts[0].label, 'Renamed')
  const saved = await request('/accounts?id=demo', { method: 'PATCH', body: { group: 'design' } })
  assert.deepEqual(saved, { ok: true, key: 'demo' })
  assert.doesNotMatch(JSON.stringify(existing), /test-only-placeholder|fixture-secret/)
  const updated = JSON.parse(fs.readFileSync(accountFile, 'utf8')).accounts.demo
  assert.equal(updated.group, 'design')
  assert.equal(updated.refreshToken, 'test-only-placeholder')
  assert.equal(updated.enabled, false)
  await request('/enabled-models', { method: 'POST', body: { enabledModels: ['other'] } })
  assert.deepEqual((await providers.get('codeart').listModels()).map(row => row.id), ['other'])
  assert.equal(JSON.parse(fs.readFileSync(runtime, 'utf8')).custom, 'keep')
  const enabled = { ...JSON.parse(preferences), keepAlive: true }
  fs.writeFileSync(runtime, JSON.stringify(enabled))
  const stopped = await request('/automation/toggle', { method: 'POST', body: { id: 'renew', enabled: false } })
  assert.equal(stopped.automation.jobs.find(job => job.id === 'renew').enabled, false)
  assert.equal(JSON.parse(fs.readFileSync(runtime, 'utf8')).keepAlive, false)
  dispose()
  assert.equal(providers.size, 0)
  console.log('Embedded CodeArts: isolated boot, handoff, provider, API, existing accounts and disposal passed')
} finally {
  dispose()
  globalThis.fetch = previousFetch
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('workbuddy-codearts-')) {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

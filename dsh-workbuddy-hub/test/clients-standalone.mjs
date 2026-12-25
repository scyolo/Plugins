// Exercise the hub's HTTP actions and DSH adapter together on a private test profile.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { applyClients } from '../lib/clients/index.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-clients-'))
const profile = path.join(root, 'profile')
const nativeHome = path.join(root, 'clients')
const storage = path.join(profile, 'our-free-model', 'subscriptions', 'credentials.json')
const previousHome = process.env.DSH_HOME
const provider = 'workbuddy-clients'
const prefix = '/api/workbuddy-hub/clients/subscriptions'
const routes = new Map()
const effects = []
const notifications = []
let adapter
const ctx = {
  inject(names, fn) { if (names.every(name => this[name])) fn(this) },
  effect(fn) { effects.push(fn()) },
  emit(...args) { notifications.push(args) },
  llm: {
    registerAdapter(ids, value) {
      assert.deepEqual(ids, [provider])
      assert.equal(value.providerInfo(provider).id, provider)
      assert.equal(value.providerRetryPolicy(provider), undefined)
      adapter = value
      return () => { adapter = undefined }
    },
  },
  webServer: {
    register({ kind, path, handler }) {
      assert.equal(kind, 'exact')
      assert.ok(!routes.has(path))
      routes.set(path, handler)
      return () => routes.delete(path)
    },
  },
}

function dispose() {
  while (effects.length) effects.pop()()
  assert.equal(routes.size, 0)
  assert.equal(adapter, undefined)
}

async function request(suffix, body, status = 200, origin = 'http://localhost') {
  const url = prefix + suffix
  const req = Object.assign(Readable.from(body ? [JSON.stringify(body)] : []), {
    method: body ? 'POST' : 'GET', url, socket: { remoteAddress: '127.0.0.1' },
    headers: { host: 'localhost', origin, 'content-type': 'application/json' },
  })
  const res = Object.assign(new EventEmitter(), {
    writeHead(code, headers) {
      assert.equal(headers['Cache-Control'], 'no-store')
      this.code = code
    },
    end(text) {
      assert.doesNotMatch(text, /fixture-secret|credentials|accessToken|apiKey/)
      this.data = JSON.parse(text)
    },
  })
  await routes.get(url.split('?')[0])(req, res)
  assert.equal(res.code, status, url)
  return res.data.accounts
}

function sse(...events) {
  return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''), {
    headers: { 'content-type': 'text/event-stream' },
  })
}

const calls = []
async function fetchImpl(url, options) {
  const endpoint = new URL(url).pathname
  calls.push({ endpoint, options })
  if (endpoint.endsWith('/usage')) return Response.json({
    rate_limit: { primary_window: { limit_window_seconds: 18000, used_percent: 32 } },
    seven_day: { utilization: 24 },
  })
  if (endpoint.endsWith(':loadCodeAssist')) return Response.json({ cloudaicompanionProject: 'demo' })
  if (endpoint.endsWith(':retrieveUserQuota')) return Response.json({ buckets: [{ remainingFraction: 0.75 }] })
  if (endpoint.endsWith(':streamGenerateContent')) return sse({
    response: { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] },
  })
  if (endpoint.endsWith('/responses')) return sse(
    { type: 'response.output_text.delta', output_index: 0, delta: 'ok' },
    { type: 'response.completed', response: { status: 'completed' } })
  if (endpoint.endsWith('/messages')) return sse(
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } },
    { type: 'message_stop' })
  if (endpoint.endsWith('/chat/completions')) return sse({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] })
  throw new Error('Unexpected endpoint')
}

try {
  process.env.DSH_HOME = profile
  const options = { home: nativeHome, fetchImpl }
  applyClients(ctx, options)
  assert.deepEqual(await request(''), [])
  assert.equal(fs.existsSync(profile), false)
  await request('', undefined, 403, 'https://outside.invalid')
  await request('/discover?provider=api', undefined, 400)
  await request('/import-local', { provider: 'api', models: ['demo'] }, 400)
  const fixtures = [
    ['codex', '.codex/auth.json', { tokens: { access_token: 'fixture-secret-codex' } }, '/responses'],
    ['claude', '.claude/.credentials.json', { claudeAiOauth: { accessToken: 'fixture-secret-claude' } }, '/messages'],
    ['gemini', '.gemini/oauth_creds.json', { access_token: 'fixture-secret-gemini' }, ':streamGenerateContent'],
  ]
  const expected = new Map()
  for (const [name, file, contents, endpoint] of fixtures) {
    const local = path.join(nativeHome, file)
    fs.mkdirSync(path.dirname(local), { recursive: true })
    fs.writeFileSync(local, JSON.stringify(contents))
    assert.deepEqual(await request('/discover?provider=' + name), [{ id: 'local:' + name, provider: name }])
    const rows = await request('/import-local', { provider: name, models: ['demo/' + name] })
    const { id } = rows.at(-1)
    expected.set(id, endpoint)
    const quota = (await request('/quota', { id })).at(-1).quota
    assert.equal(quota.status, 'ok')
    assert.equal(fs.readFileSync(local, 'utf8'), JSON.stringify(contents))
  }
  const api = { provider: 'api', baseUrl: 'https://example.invalid/v1/', credentials: { apiKey: 'fixture-secret-api' } }
  await request('/import', { ...api, models: [] }, 400)
  for (const [format, endpoint] of [['openai-chat', '/chat/completions'], ['openai-responses', '/responses'], ['anthropic-messages', '/messages']]) {
    const rows = await request('/import', { ...api, format, models: ['demo/' + format] })
    expected.set(rows.at(-1).id, endpoint)
  }
  assert.equal(notifications.length, 6)
  assert.ok(notifications.every(([event, id]) => event === 'llm/models-updated' && id === provider))
  dispose()

  // A newer client may add fields to the shared v1 document while the hub is stopped.
  const document = JSON.parse(fs.readFileSync(storage, 'utf8'))
  document.extra = 'retained'
  document.accounts[0].extra = 'untouched'
  fs.writeFileSync(storage, JSON.stringify(document))
  applyClients(ctx, options)
  const accounts = await request('')
  const models = await adapter.listModels(provider)
  assert.equal(models.length, 6)
  assert.equal(fs.readFileSync(storage, 'utf8'), JSON.stringify(document))
  const messages = [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }]
  const beforeAbort = calls.length
  const cancelled = await Array.fromAsync(adapter.stream({
    provider, model: models[0].id, messages, signal: AbortSignal.abort(),
  }))
  assert.equal(cancelled.length, 1)
  assert.equal(cancelled[0].reason.kind, 'aborted')
  assert.equal(cancelled[0].reason.failure.code, 'ABORTED')
  assert.equal(calls.length, beforeAbort)
  for (const { id, models: [upstream] } of accounts) {
    const model = 'subscription:' + id + '/' + upstream
    assert.ok(models.some(row => row.id === model && row.provider === provider))
    const call = await adapter.prepareCall(provider, model)
    assert.equal(call.model.id, model)
    const chunks = await Array.fromAsync(call.stream({ provider, model, messages }))
    assert.equal(chunks.at(-1).reason.kind, 'stop', upstream)
    assert.equal(chunks.find(chunk => chunk.type === 'text-delta').text, 'ok')
    const { endpoint, options } = calls.at(-1)
    assert.ok(endpoint.endsWith(expected.get(id)))
    assert.equal(options.redirect, 'error')
    assert.equal(JSON.parse(options.body).model, upstream)
    assert.doesNotMatch(options.body, /fixture-secret/)
  }
  const { id } = accounts[0]
  await request('/enabled', { id, enabled: false })
  assert.equal((await adapter.listModels(provider)).length, 5)
  const disabled = await Array.fromAsync(adapter.stream({ provider, model: models[0].id, messages }))
  assert.equal(disabled.at(-1).reason.failure.code, 'UNKNOWN_MODEL')
  const saved = JSON.parse(fs.readFileSync(storage, 'utf8'))
  assert.equal(saved.extra, 'retained')
  assert.equal(saved.accounts[0].extra, 'untouched')
  assert.deepEqual(saved.accounts[0].credentials, document.accounts[0].credentials)
  saved.accounts[0].enabled = true
  fs.writeFileSync(storage, JSON.stringify(saved))
  assert.equal((await adapter.listModels(provider)).length, 6)
  assert.equal((await request('/remove', { id })).length, 5)
  await request('/remove', { id }, 404)
  assert.equal((await adapter.listModels(provider)).length, 5)
  console.log('PASS: local clients and API accounts, isolated imports, quota, six streamed routes, reload and disposal')
} finally {
  dispose()
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}

import path from 'node:path'
import { DATA_DIR_NAME, resolveDshHome } from './store.js'
import { createSubscriptions } from './subscriptions.js'
import { createSubscriptionRuntime } from './subscription-completion.js'
import { subscriptionChunks } from './subscription-adapter.js'

const PROVIDER = 'workbuddy-clients'
const PREFIX = '/api/workbuddy-hub/clients/subscriptions'
const LABELS = { codex: 'Codex / ChatGPT', claude: 'Claude', gemini: 'Gemini', api: 'API' }
const MUTATIONS = ['import-local', 'import', 'quota', 'enabled', 'remove']

function loopback(req) {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)) return false
  const host = String(req.headers?.host ?? '').toLowerCase()
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) return false
  const origin = req.headers?.origin
  if (origin && origin !== 'http://' + host && origin !== 'https://' + host) return false
  return req.headers?.['sec-fetch-site'] !== 'cross-site'
}

function send(res, status, data) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

function invalid() {
  return Object.assign(new Error('Invalid subscription request'), { statusCode: 400 })
}

async function readBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) throw invalid()
  const chunks = []
  let size = 0
  // Preserve the socket for a JSON error response when a body is too large.
  for await (const chunk of req.iterator?.({ destroyOnReturn: false }) ?? req) {
    const bytes = Buffer.from(chunk)
    size += bytes.length
    if (size > 256 * 1024) {
      req.resume?.()
      throw invalid()
    }
    chunks.push(bytes)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!body || Array.isArray(body) || typeof body !== 'object') throw invalid()
    return body
  } catch { throw invalid() }
}

function publicFailure(error) {
  const [code, message] = ({
    AUTH_REQUIRED: ['AUTH', '本机授权已过期，请重新接入该账号。'],
    NOT_FOUND: ['UNKNOWN_MODEL', '账号或模型已从本机客户端列表中移除。'],
    DISABLED: ['INVALID_REQUEST', '本机客户端账号已停用。'],
    INVALID_INPUT: ['INVALID_REQUEST', '请求参数无效。'],
    RATE_LIMIT: ['RATE_LIMIT', '上游请求已限流。'],
    TIMEOUT: ['TIMEOUT', '上游请求超时。'],
    NETWORK_ERROR: ['TRANSPORT', '无法连接上游服务。'],
    TRUNCATED_STREAM: ['TRANSPORT', '模型响应中断。'],
    STORAGE_ERROR: ['SERVER', '无法读取本机客户端账号。'],
  })[error?.code] ?? ['SERVER', '客户端模型请求失败。']
  const failure = { code, message }
  if (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 600) {
    failure.status = error.statusCode
  }
  return failure
}

function makeAdapter(service) {
  function listModels() {
    const { runtime, subscriptions } = service()
    const names = new Map(subscriptions.list().map(row => [row.id, row.label]))
    return runtime.catalog().map(entry => ({
      id: entry.id, provider: PROVIDER, name: entry.name,
      description: LABELS[entry.subscriptionProvider] + ' · ' + names.get(entry.subscriptionId),
      inputModalities: ['text'],
    }))
  }

  async function* stream(options) {
    try {
      if (!Array.isArray(options.messages) || !options.messages.some(row => ['user', 'assistant', 'tool'].includes(row?.role))) {
        throw Object.assign(invalid(), { code: 'INVALID_INPUT' })
      }
      const messages = [...options.messages]
      if (typeof options.system === 'string' && options.system) {
        messages.unshift({ role: 'system', content: [{ type: 'text', text: options.system }] })
      }
      yield* subscriptionChunks(service().runtime, { ...options, messages })
    } catch (error) {
      const reason = options.signal?.aborted || error?.code === 'ABORTED'
        ? { kind: 'aborted', failure: { code: 'ABORTED', message: '请求已取消。' } }
        : { kind: 'error', failure: publicFailure(error) }
      yield { type: 'finish', reason }
    }
  }

  return {
    providerInfo(provider) { return { id: provider, name: '汇流 · 本机客户端' } },
    // Match the DSH LlmAdapter defaults when registered as a plain object.
    providerRetryPolicy() { return undefined },
    imageRequestPricing() { return undefined },
    imageRequestTarget(_provider, _model, image) {
      return { width: image.width, height: image.height, maxBytes: image.bytes, maxImageBytes: image.bytes, imageTargetBytes: image.bytes }
    },
    async listModels() {
      try { return listModels() } catch { return [] }
    },
    async resolveModel(provider, id) {
      const found = (await this.listModels()).find(model => model.id === id)
      if (!found) return { provider, id, name: id, inputModalities: ['text'] }
      return { ...found, context: { contextWindow: 131072 }, defaultMaxTokens: 8192 }
    },
    async prepareCall(provider, id) {
      const model = await this.resolveModel(provider, id)
      return { model, stream: options => stream({ ...options, model: id }) }
    },
    stream,
  }
}

// Read the existing data directory lazily and refresh the in-memory snapshot
// after an external change. Model lookups and HTTP requests share one store.
export function applyClients(ctx, { home, fetchImpl } = {}) {
  const dataDir = path.join(resolveDshHome(), DATA_DIR_NAME)
  let current
  function service() {
    if (!current?.subscriptions.isCurrent()) {
      const subscriptions = createSubscriptions({ dataDir, home, fetchImpl })
      current = { subscriptions, runtime: createSubscriptionRuntime({ subscriptions, fetchImpl }) }
    }
    return current
  }

  ctx.inject(['llm'], scoped => {
    if (typeof scoped.llm?.registerAdapter !== 'function') return
    scoped.effect(() => scoped.llm.registerAdapter([PROVIDER], makeAdapter(service)), 'workbuddy-clients: model provider')
  })

  ctx.inject(['webServer'], scoped => {
    function register(action, method) {
      const route = PREFIX + (action ? '/' + action : '')
      const handler = async (req, res) => {
        if (!loopback(req)) return send(res, 403, { error: 'request-not-trusted' })
        if (req.method !== method) return send(res, 405, { error: 'method-not-allowed' })
        const controller = new AbortController()
        const cancel = () => controller.abort()
        res.once?.('close', cancel)
        try {
          const body = method === 'POST' ? await readBody(req) : null
          const { subscriptions } = service()
          if (action === 'discover') {
            const selected = new URL(req.url, 'http://localhost').searchParams.get('provider')
            if (selected && !['codex', 'gemini', 'claude'].includes(selected)) throw invalid()
            return send(res, 200, { accounts: subscriptions.discover(selected) })
          }
          if (action === 'import' || action === 'import-local') {
            if (!Array.isArray(body.models) || !body.models.length) throw invalid()
            if (action === 'import') {
              if (body.provider !== 'api') throw invalid()
              subscriptions.import(body)
            } else subscriptions.importLocal(body)
          } else if (action === 'quota') {
            await subscriptions.refreshQuota({ id: body.id, signal: controller.signal })
          } else if (action === 'enabled') {
            subscriptions.setEnabled(body)
          } else if (action === 'remove') {
            subscriptions.remove(body)
          }
          if (method === 'POST' && action !== 'quota') {
            try { ctx.emit?.('llm/models-updated', PROVIDER) } catch { /* advisory */ }
          }
          send(res, 200, { accounts: service().subscriptions.list() })
        } catch (error) {
          // Neither malformed JSON nor transport failures may quote an import.
          const status = [400, 401, 404, 409].includes(error?.statusCode) ? error.statusCode : 500
          send(res, status, { error: status === 500 ? '账号服务暂不可用。' : '账号请求无效，请检查输入。' })
        } finally { res.removeListener?.('close', cancel) }
      }
      scoped.effect(() => scoped.webServer.register({ kind: 'exact', path: route, handler }), 'workbuddy-clients: ' + route)
    }
    register('', 'GET')
    register('discover', 'GET')
    for (const action of MUTATIONS) register(action, 'POST')
  })
}

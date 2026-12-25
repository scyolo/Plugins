// The LLM adapter for the `codeart` provider route.
//
// DSH talks in provider-neutral messages and StreamChunks; CodeArts speaks OpenAI-shaped
// chat-completions. This module owns that translation in both directions, so the account
// pool above it only deals with rotation and the store below it only with bytes.
import { randomHex } from './util.js'

const MODEL_CACHE_MS = 4000

// DSH rebuilds a terminal stream failure with `LlmError.fromFailure`, which forwards every
// field to `new LlmError(...)`; that constructor rejects a `status` outside 100..599 with
// "LlmError status must be an integer from 100 through 599". A failure that carried
// `status: 0` therefore replaced the real upstream reason with that message and the run
// banner only showed the harness's `UNKNOWN` placeholder. Only a real HTTP status travels.
function isHttpStatus(status) {
  return Number.isInteger(status) && status >= 100 && status <= 599
}

function failure(message, code, status) {
  const text = String(message ?? '').trim()
  const out = { message: text.length > 0 ? text : 'CodeArts 请求失败', code: String(code || 'UNKNOWN') }
  if (isHttpStatus(status)) out.status = status
  return out
}

// Transport wording produced by Node's fetch/undici when the socket dies, and by a stream
// that ended before the gateway sent its finish frame.
const TRANSPORT_PATTERN = /fetch failed|network|econnreset|econnrefused|econnaborted|epipe|etimedout|eai_again|enotfound|socket hang up|terminated|other side closed|premature close|und_err|stream (?:closed|ended)|aborted by the peer|upstream prematurely/i
const TIMEOUT_PATTERN = /\btimed?\s?out\b|\btimeout\b|etimeout/i
const QUOTA_PATTERN = /insufficient|quota|余额|额度|积分不足|资源不足|账户余额/i
const CONTEXT_PATTERN = /context\s*(?:length|window)|maximum context|上下文长度|prompt (?:is )?too long|too many tokens/i

/** One human sentence naming the upstream failure, keeping its business code and cause. */
function describe(error) {
  const raw = String(error?.message ?? error ?? '').trim()
  const base = raw.length > 0 ? raw : 'CodeArts 请求失败'
  const code = String(error?.code ?? '')
  const businessCode = code.length > 0 && code !== 'CODEARTS_ERROR' && !/^HTTP_\d+$/.test(code) ? code : ''
  const cause = error?.cause && error.cause !== error ? String(error.cause.message ?? error.cause).trim() : ''
  const suffix = cause.length > 0 && cause.length <= 200 && !base.includes(cause) ? `（${cause}）` : ''
  return businessCode && !base.includes(businessCode) ? `[${businessCode}] ${base}${suffix}` : `${base}${suffix}`
}

/**
 * Map any thrown value to a harness-neutral failure.
 *
 * Codes follow DSH's `LLM_FAILURE_CODES` so the host's retry policy recognises them: the
 * default policy retries `RATE_LIMIT`, `SERVER`, `TIMEOUT`, `TRANSPORT` and `EMPTY_RESPONSE`
 * with backoff, which is what turns a transient CodeArts hiccup into a finished run instead of
 * a failed turn.
 */
export function classifyFailure(error) {
  const status = isHttpStatus(Number(error?.status)) ? Number(error.status) : 0
  const detail = describe(error)
  const name = String(error?.name ?? '')

  if (error?.missingCredential) return failure(detail, 'MISSING_CREDENTIAL')
  if (error?.slotBusy) return failure(detail, 'RATE_LIMIT', status || 429)
  if (error?.auth) return failure(detail, 'AUTH', status || 401)
  if (status === 401 || status === 403) return failure(detail, 'AUTH', status)
  if (status === 429) return failure(detail, 'RATE_LIMIT', status)
  if (QUOTA_PATTERN.test(detail)) return failure(detail, 'QUOTA', status)
  if (CONTEXT_PATTERN.test(detail)) return failure(detail, 'CONTEXT_WINDOW_EXCEEDED', status)
  if (status >= 400 && status < 500) return failure(detail, 'INVALID_REQUEST', status)
  // A 5xx is retryable, so it wears the canonical `SERVER` code rather than `HTTP_500`: the
  // host's default policy lists codes, not ranges, and would otherwise never retry it.
  if (status >= 500) return failure(detail, 'SERVER', status)
  if (name === 'TimeoutError' || name === 'AbortError' || TIMEOUT_PATTERN.test(detail) || TIMEOUT_PATTERN.test(name)) {
    return failure(detail, name === 'AbortError' ? 'ABORTED' : 'TIMEOUT')
  }
  if (TRANSPORT_PATTERN.test(detail)) return failure(detail, 'TRANSPORT')
  return failure(detail, 'UNKNOWN')
}

function textOf(blocks) {
  return (blocks ?? [])
    .filter(block => block?.type === 'text')
    .map(block => String(block.text ?? ''))
    .join('')
}

/** Flatten one DSH message into an OpenAI-shaped message. */
async function toWireMessage(ctx, message, { supportsImages, imageTarget }) {
  if (message.role === 'system' || message.role === 'developer') {
    return { role: 'user', content: `<system-reminder>${textOf(message.content)}</system-reminder>` }
  }

  if (message.role === 'tool') {
    const content = message.content ?? []
    const text = content
      .map(block => {
        if (block?.type === 'text') return String(block.text ?? '')
        if (block?.type === 'image') return '[image]'
        return ''
      })
      .join('')
    return { role: 'tool', tool_call_id: String(message.toolCallId ?? ''), content: text }
  }

  if (message.role === 'assistant') {
    const blocks = message.content ?? []
    const toolCalls = blocks
      .filter(block => block?.type === 'tool-call')
      .map(block => ({
        id: String(block.id ?? ''),
        type: 'function',
        function: { name: String(block.name ?? ''), arguments: String(block.arguments ?? '{}') },
      }))
    const text = textOf(blocks)
    const out = { role: 'assistant' }
    if (text) out.content = text
    if (toolCalls.length > 0) out.tool_calls = toolCalls
    // An assistant turn with no text and no tool calls carries nothing the gateway can use;
    // forwarding it as `content: ''` is rejected by strict chat-completions validators.
    if (!out.content && toolCalls.length === 0) return null
    return out
  }

  // user
  const blocks = message.content ?? []
  const parts = []
  let plain = ''
  for (const block of blocks) {
    if (block?.type === 'text') {
      const text = String(block.text ?? '')
      plain += text
      parts.push({ type: 'text', text })
      continue
    }
    if (block?.type === 'image') {
      if (!supportsImages) {
        plain += '[image omitted: the selected model does not accept images]'
        continue
      }
      const url = await imageDataUrl(ctx, block.attachment, imageTarget)
      if (url) parts.push({ type: 'image_url', image_url: { url } })
      continue
    }
  }
  if (parts.some(part => part.type === 'image_url')) return { role: 'user', content: parts }
  return { role: 'user', content: plain }
}

/** Normalize whatever the attachment service returns into a data: URL. */
async function imageDataUrl(ctx, attachment, target) {
  if (!attachment) return null
  const mediaType = attachment.mediaType || 'image/png'
  const toBase64 = value => {
    if (!value) return null
    if (typeof value === 'string') return value
    if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value)).toString('base64')
    if (ArrayBuffer.isView(value)) return Buffer.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)).toString('base64')
    if (Array.isArray(value)) return Buffer.from(value).toString('base64')
    return null
  }
  try {
    const requested = await ctx.attachments.readImageRequest(attachment, target)
    const base64 = toBase64(requested?.base64 ?? requested?.data ?? requested?.bytes)
    if (base64) return `data:${requested?.mediaType || mediaType};base64,${base64}`
  } catch { /* fall through to the raw read */ }
  try {
    const stored = await ctx.attachments.readImage(attachment)
    const base64 = toBase64(stored?.base64 ?? stored?.data ?? stored?.bytes)
    if (base64) return `data:${stored?.mediaType || mediaType};base64,${base64}`
  } catch { /* give up */ }
  return null
}

function toolSchema(tool) {
  return {
    type: 'function',
    function: {
      name: String(tool.name ?? ''),
      description: String(tool.description ?? ''),
      parameters: tool.parameters && typeof tool.parameters === 'object' ? tool.parameters : { type: 'object', properties: {} },
    },
  }
}

/** Stable upstream chat id so prompt caching keeps hitting the same prefix. */
function chatIdFor(options) {
  const session = options.sessionId ? String(options.sessionId) : ''
  if (session) return `dsh-${session.replace(/[^a-zA-Z0-9]/g, '').slice(0, 40)}`
  return `dsh-${randomHex(12)}`
}

/** Human labels for the upstream thinking-strength ids. */
const EFFORT_LABELS = {
  none: '关闭',
  off: '关闭',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '很高',
  max: '最高',
  ultra: '极高',
}

/**
 * The selectable thinking strengths for one model, in upstream order (least → greatest).
 *
 * The pool is consulted first: it keeps the strengths it learned from upstream even while the
 * live catalog is a seed placeholder, and hiding the selector in that window is exactly the
 * regression users report as 「推理强度不见了」.
 */
function modelStrengths(pool, model) {
  const known = pool?.strengthsFor?.(model?.id) ?? null
  const strengths = (known?.strengths ?? model?.strengths ?? []).map(String).filter(Boolean)
  if (strengths.length === 0) return null
  const preferred = known?.defaultStrength || model?.defaultStrength
  const defaultStrength = preferred && strengths.includes(String(preferred)) ? String(preferred) : strengths[0]
  return { strengths, defaultStrength }
}

/** Map the upstream strength list into DSH's reasoning-effort vocabulary. */
function reasoningInfo(pool, model) {
  const known = modelStrengths(pool, model)
  if (!known) return undefined
  const efforts = known.strengths.map(id => ({
    id: String(id),
    name: EFFORT_LABELS[String(id).toLowerCase()] ?? String(id),
  }))
  return { efforts, defaultEffort: known.defaultStrength }
}

export class CodeArtsAdapter {
  constructor({ pool, ctx, getEnabledModels, log }) {
    this.pool = pool
    this.ctx = ctx
    this.getEnabledModels = getEnabledModels ?? (() => [])
    this.log = log ?? (() => {})
    this.lastCatalogAt = 0
  }

  providerInfo(provider) {
    return { id: provider, name: 'CodeArts' }
  }

  providerRetryPolicy() {
    return undefined
  }

  imageRequestPricing() {
    return undefined
  }

  imageRequestTarget() {
    return { width: 1600, height: 1600, maxBytes: 2 * 1024 * 1024, maxImageBytes: 2 * 1024 * 1024, imageTargetBytes: 2 * 1024 * 1024 }
  }

  async listModels() {
    const models = this.pool.models()
    const enabled = this.getEnabledModels()
    // An empty selection means "offer everything"; a non-empty one is a recommendation
    // filter only, never a restriction on models an existing session already selected.
    const wants = new Set((enabled ?? []).map(id => String(id).toLowerCase()))
    return models
      .filter(model => wants.size === 0 || wants.has(model.id.toLowerCase()))
      .map(model => {
        const info = {
          provider: 'codeart',
          id: model.id,
          name: model.name || model.id,
          inputModalities: model.supportsImages ? ['text', 'image'] : ['text'],
        }
        // Optional fields stay absent rather than present-and-undefined, so the value survives
        // a JSON round trip (the same rule the stream chunks follow).
        if (model.desc) info.description = model.desc
        if (model.benefit) info.badge = { text: { en: 'Limited-time', zh: '限时福利' }, tone: 'info' }
        return info
      })
  }

  async resolveModel(provider, modelId) {
    const model = this.pool.model(modelId)
    const base = {
      provider,
      id: String(modelId),
      name: model?.name || String(modelId),
      inputModalities: model?.supportsImages ? ['text', 'image'] : ['text'],
    }
    if (!model) return base
    const reasoning = reasoningInfo(this.pool, model)
    const resolved = {
      ...base,
      context: { contextWindow: model.contextWindow || 131072 },
    }
    if (model.desc) resolved.description = model.desc
    if (model.maxTokens) resolved.defaultMaxTokens = model.maxTokens
    if (reasoning) resolved.reasoning = reasoning
    return resolved
  }

  async prepareCall(provider, modelId) {
    const model = await this.resolveModel(provider, modelId)
    return {
      model,
      stream: options => this.stream(options),
    }
  }

  /** Remember why a request died, so the diagnostics page can name the real cause. */
  noteFailure(model, result) {
    try {
      this.pool.noteFailure?.({ model, code: result.code, status: result.status ?? null, message: result.message })
    } catch (error) {
      this.log(`failure record failed: ${error?.message}`)
    }
  }

  /** Build the terminal error chunk once, recording the reason as it goes. */
  failTurn(modelId, result) {
    this.noteFailure(modelId, result)
    return { type: 'finish', reason: { kind: 'error', failure: result } }
  }

  async *stream(options) {
    const modelId = String(options.model ?? '')
    const known = this.pool.model(modelId)
    if (!known) {
      yield this.failTurn(modelId, failure(`model ${modelId} is not in the CodeArts catalog`, 'UNKNOWN_MODEL'))
      return
    }

    const chatId = chatIdFor(options)
    const imageTarget = this.imageRequestTarget()
    const supportsImages = known.supportsImages === true

    let wireMessages = []
    try {
      if (options.system) wireMessages.push({ role: 'system', content: String(options.system) })
      for (const message of options.messages ?? []) {
        const wire = await toWireMessage(this.ctx, message, { supportsImages, imageTarget })
        if (wire) wireMessages.push(wire)
      }
    } catch (error) {
      yield this.failTurn(modelId, classifyFailure(error))
      return
    }

    if (!wireMessages.some(message => message.role !== 'system')) {
      yield this.failTurn(modelId, failure('the request has no user, assistant, or tool message to send', 'INVALID_REQUEST'))
      return
    }

    const buildBody = () => {
      const body = {
        model: modelId,
        messages: wireMessages,
        stream: true,
        tool_stream: true,
        chat_id: chatId,
        prompt_cache_key: chatId,
      }
      if (Number.isFinite(options.temperature)) body.temperature = options.temperature
      if (Number.isFinite(options.maxTokens)) body.max_tokens = Math.min(Number(options.maxTokens), known.maxTokens || 65536)
      if (Array.isArray(options.stop) && options.stop.length > 0) body.stop = options.stop.slice(0, 4)
      if (options.reasoningEffort) {
        const effort = String(options.reasoningEffort)
        // "off"/"none" means "do not send a level"; forced-thinking models keep their default.
        // The accepted set is the same one the selector offered, so an effort the user picked is
        // never silently dropped because the live catalog had not re-learned it yet.
        const supported = modelStrengths(this.pool, known)?.strengths ?? []
        if (effort !== 'off' && effort !== 'none' && supported.includes(effort)) {
          body.reasoning_effort = effort
        }
      }
      const tools = (options.tools ?? []).map(toolSchema).filter(tool => tool.function.name)
      if (tools.length > 0) {
        body.tools = tools
        body.tool_choice = 'auto'
      }
      return body
    }

    let blockIndex = -1
    let textIndex = -1
    let reasoningIndex = -1
    let textBuffer = ''
    let reasoningBuffer = ''
    const toolBlocks = new Map()

    const closeText = function* () {
      if (textIndex < 0) return
      yield { type: 'block-end', index: textIndex, block: { type: 'text', text: textBuffer } }
      textIndex = -1
    }
    const closeReasoning = function* () {
      if (reasoningIndex < 0) return
      yield { type: 'block-end', index: reasoningIndex, block: { type: 'reasoning', text: reasoningBuffer } }
      reasoningIndex = -1
    }

    let usage = null
    let finishKind = 'stop'
    try {
      for await (const event of this.pool.runChat({ buildBody, model: modelId, signal: options.signal })) {
        if (event.kind === 'text') {
          yield* closeReasoning()
          if (textIndex < 0) {
            blockIndex += 1
            textIndex = blockIndex
            textBuffer = ''
            yield { type: 'block-start', index: textIndex, blockType: 'text' }
          }
          textBuffer += event.text
          yield { type: 'text-delta', index: textIndex, text: event.text }
          continue
        }
        if (event.kind === 'reasoning') {
          if (reasoningIndex < 0) {
            blockIndex += 1
            reasoningIndex = blockIndex
            reasoningBuffer = ''
            yield { type: 'block-start', index: reasoningIndex, blockType: 'reasoning' }
          }
          reasoningBuffer += event.text
          yield { type: 'reasoning-delta', index: reasoningIndex, text: event.text }
          continue
        }
        if (event.kind === 'tool-calls') {
          yield* closeReasoning()
          yield* closeText()
          for (const call of event.calls) {
            let entry = toolBlocks.get(call.index)
            if (!entry) {
              blockIndex += 1
              entry = { index: blockIndex, id: call.id || `tool_${randomHex(8)}`, name: call.name || '', arguments: '' }
              toolBlocks.set(call.index, entry)
              yield { type: 'block-start', index: entry.index, blockType: 'tool-call' }
            }
            if (call.name && !entry.name) entry.name = call.name
            if (call.arguments) entry.arguments += call.arguments
            // Omit `name` entirely until it is known: a key whose value is `undefined`
            // disappears on JSON.stringify, so the chunk would not round-trip losslessly and
            // the harness rejects the stream with "must be losslessly JSON-serializable".
            const delta = {
              type: 'tool-call-delta',
              index: entry.index,
              id: entry.id,
              argumentsDelta: call.arguments || '',
            }
            if (entry.name) delta.name = entry.name
            yield delta
          }
          continue
        }
        if (event.kind === 'usage') {
          usage = event.usage
          continue
        }
        if (event.kind === 'finish') {
          finishKind = event.reason === 'length' ? 'max-tokens' : 'stop'
        }
      }
    } catch (error) {
      if (options.signal?.aborted || error?.name === 'AbortError' || error?.name === 'TimeoutError') {
        yield* closeReasoning()
        yield* closeText()
        for (const entry of toolBlocks.values()) {
          yield { type: 'block-end', index: entry.index, block: { type: 'tool-call', id: entry.id, name: entry.name, arguments: entry.arguments } }
        }
        const aborted = failure(String(error?.message ?? 'aborted'), 'ABORTED')
        yield { type: 'finish', reason: { kind: 'aborted', failure: aborted } }
        return
      }
      yield* closeReasoning()
      yield* closeText()
      for (const entry of toolBlocks.values()) {
        yield { type: 'block-end', index: entry.index, block: { type: 'tool-call', id: entry.id, name: entry.name, arguments: entry.arguments } }
      }
      yield this.failTurn(modelId, classifyFailure(error))
      return
    }

    // Protocol order: every block closed, then usage, then exactly one terminal finish.
    yield* closeReasoning()
    yield* closeText()
    for (const entry of [...toolBlocks.values()].sort((a, b) => a.index - b.index)) {
      yield { type: 'block-end', index: entry.index, block: { type: 'tool-call', id: entry.id, name: entry.name, arguments: entry.arguments } }
    }

    const mappedUsage = usage
    if (mappedUsage) {
      // Optional counts are copied only when the gateway reported them. A reported `0` is a real
      // fact and stays a number; a missing field is omitted rather than set to `undefined`,
      // because an `undefined` value disappears on JSON.stringify and the chunk then fails the
      // harness's "losslessly JSON-serializable" check.
      const tokenUsage = {
        inputTokens: Number(mappedUsage.prompt_tokens ?? 0) || 0,
        outputTokens: Number(mappedUsage.completion_tokens ?? 0) || 0,
      }
      const copyIfReported = (source, target) => {
        const raw = Number(source)
        if (Number.isFinite(raw)) tokenUsage[target] = raw
      }
      copyIfReported(mappedUsage.total_tokens, 'totalTokens')
      copyIfReported(mappedUsage.prompt_tokens_details?.cached_tokens, 'cacheReadTokens')
      copyIfReported(mappedUsage.completion_tokens_details?.reasoning_tokens, 'reasoningTokens')
      yield { type: 'usage', usage: tokenUsage }
    }

    const hasToolCalls = toolBlocks.size > 0
    yield {
      type: 'finish',
      reason: hasToolCalls ? { kind: 'tool-calls' } : { kind: finishKind === 'max-tokens' ? 'max-tokens' : 'stop' },
    }
  }
}

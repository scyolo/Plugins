// The CodeArts wire client: OAuth2 token exchange/refresh, Huawei-signed API calls,
// three-source model discovery, and the chat-completions SSE stream.
//
// Endpoints and header names follow the documented reverse-engineered protocol:
//   POST https://sts.cn-north-4.myhuaweicloud.com/v1/oauth2/tokens   (OAuth2 + DPoP)
//   POST https://snap-access.cn-north-4.myhuaweicloud.com/api/v2/chat/completions
//   GET  .../v1/model/builtin · .../v1/agent-center/agents/{useragents,detail}
//   GET  https://opengw.developer.huaweicloud.com/api/v1/gateway/config  (benefit models)
import { signHuaweiRequest, dpopProof, isUsableDpopKey, generateDpopKey } from './crypto.js'
import { randomHex, sleep } from './util.js'

export const SNAP_HOST = 'https://snap-access.cn-north-4.myhuaweicloud.com'
export const SNAP_MANAGER = `${SNAP_HOST}/snap-manager`
export const PORTAL_HOST = 'https://codearts.huaweicloud.com/portal'
export const STS_HOST = 'https://sts.cn-north-4.myhuaweicloud.com'
export const BENEFIT_HOST = 'https://opengw.developer.huaweicloud.com'
/** Huawei Cloud SSO (IAM) host: the login form and the logout endpoint live here. */
export const AUTH_HOST = 'https://auth.huaweicloud.com'

export const CLIENT_ID = 'codearts-agent'
export const PLUGIN_NAME = 'snap_AIIDE'
export const PLUGIN_VERSION = '5.2.0'
export const REDIRECT_PATH = '/api/codearts-hub/oauth/callback'

export const EP_CHAT = '/api/v2/chat/completions'
export const EP_TOKENS = '/v1/oauth2/tokens'
export const EP_MODEL_BUILTIN = '/v1/model/builtin'
export const EP_AGENT_LIST = '/v1/agent-center/agents/useragents'
export const EP_AGENT_DETAIL = '/v1/agent-center/agents/detail'
export const EP_BENEFIT_CONFIG = '/api/v1/gateway/config'
export const EP_CURRENT_USER = '/snap-manager/v1/current/user'
export const EP_STATISTICS_PLUGIN = '/snap-manager/v1/statistics/plugin'
export const EP_TOKEN_BALANCE = '/api/v1/user/tokens/balance'
export const EP_OPS_DELIVERY = '/v1/ops/delivery'
export const EP_OPS_CLAIM = '/v1/ops/claim'
export const EP_THINKING_VARIANTS = '/v1/model/thinking-variants'

/** The daily check-in campaign type; the id itself changes between seasons. */
export const WELFARE_DAILY_TYPE = 'USER_LOGIN'
const WELFARE_ALREADY_STATES = new Set(['CLAIMED', 'CONFIRMED', 'CONSUMED'])
/** Business code for "already claimed today"; the HTTP status stays 200. */
const WELFARE_CODE_ALREADY = 40001

/** Measured output ceiling the gateway enforces regardless of the advertised value. */
export const MEASURED_MAX_TOKENS = 65536

/** Seed catalog so the model selector is populated before the first discovery round. */
export const SEED_MODELS = [
  { id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', contextWindow: 1048576, maxTokens: MEASURED_MAX_TOKENS, supportsImages: true },
  { id: 'deepseek-v4.1-flash-1017', name: 'DeepSeek-V4.1-Flash-1017', contextWindow: 1048576, maxTokens: MEASURED_MAX_TOKENS, supportsImages: true },
  { id: 'GLM-5.2', name: 'GLM-5.2', contextWindow: 202752, maxTokens: MEASURED_MAX_TOKENS, supportsImages: true },
  { id: 'glm-5.3', name: 'GLM-5.3', contextWindow: 1048576, maxTokens: MEASURED_MAX_TOKENS },
  { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', contextWindow: 1048576, maxTokens: MEASURED_MAX_TOKENS, supportsImages: true },
  { id: 'kimi-k3', name: 'Kimi-K3', contextWindow: 1048576, maxTokens: MEASURED_MAX_TOKENS, supportsImages: true },
  { id: 'openpangu-2.0-pro', name: 'OpenPangu-2.0-Pro', contextWindow: 524288, maxTokens: MEASURED_MAX_TOKENS, supportsImages: true },
  { id: 'openpangu-2.0-flash', name: 'OpenPangu-2.0-Flash', contextWindow: 524288, maxTokens: MEASURED_MAX_TOKENS, supportsImages: true },
  { id: 'Qwen3-VL-235B', name: 'Qwen3-VL-235B', contextWindow: 262144, maxTokens: MEASURED_MAX_TOKENS, supportsImages: true },
  { id: 'qwen3.5-397b-a17b-vl', name: 'Qwen3.5-397B-A17B-VL', contextWindow: 262144, maxTokens: MEASURED_MAX_TOKENS, supportsImages: true },
]

export class CodeArtsError extends Error {
  constructor(message, { code = 'CODEARTS_ERROR', status = 0, slotBusy = false, auth = false, retryable = false, missingCredential = false, race = false } = {}) {
    super(message)
    this.name = 'CodeArtsError'
    this.code = code
    // `status` is only ever a real HTTP status. It stays 0 for transport and in-band gateway
    // errors, and the adapter omits it from the reported failure in that case: DSH's `LlmError`
    // rejects any status outside 100..599 and would replace the real reason with its own
    // validation message.
    this.status = status
    this.slotBusy = slotBusy
    this.auth = auth
    this.retryable = retryable
    this.missingCredential = missingCredential
    /**
     * A single-use refresh token that was already spent by *someone else*.
     *
     * This is a concurrency fact, not a verdict on the account: the chain may have just been
     * rotated by the keeper (or by the plugin) and the new credentials may already be on disk.
     * Callers must re-read the store and adopt them instead of marking the account 需要重新登录.
     */
    this.race = race
  }
}

const SLOT_BUSY_PATTERNS = [/并发会话/, /TM\.00001041/i, /concurrent session/i, /maximum number of active/i, /会话数/, /slot/i]
const AUTH_PATTERNS = [/invalid_grant/i, /expiredrefreshtoken/i, /token.*expired/i, /authentication/i, /unauthorized/i]
/**
 * "This refresh token has already been redeemed."
 *
 * CodeArts rotates refresh tokens on every use: the moment one is exchanged the previous value is
 * dead. When two processes renew the same account, the winner's write is correct and the loser
 * sees exactly this message. Verified wording from the live STS endpoint:
 *   `token endpoint 400: invalid refresh token: 'the refresh token has been used'`
 */
const REFRESH_SPENT_PATTERN = /has been used|already (?:been )?used|refresh token.*(?:consumed|redeemed)|invalid_grant.*used/i

/** True when an upstream message means "this account has no free session slot". */
export function isSlotBusyMessage(message) {
  const text = String(message ?? '')
  return SLOT_BUSY_PATTERNS.some(pattern => pattern.test(text))
}

function isAuthMessage(message) {
  const text = String(message ?? '')
  return AUTH_PATTERNS.some(pattern => pattern.test(text))
}

/** True when the token endpoint refused because this refresh token was already redeemed. */
export function isRefreshSpentMessage(message) {
  return REFRESH_SPENT_PATTERN.test(String(message ?? ''))
}

function normalizeToken(payload) {
  const credentials = payload?.credentials ?? {}
  const legacy = payload?.credential ?? {}
  const creds = credentials.security_token
    ? credentials
    : {
        access_key_id: legacy.access ?? '',
        secret_access_key: legacy.secret ?? '',
        security_token: legacy.securitytoken ?? '',
        expiration: legacy.expires_at ?? '',
      }
  return {
    userId: String(payload?.user_id ?? ''),
    userName: String(payload?.user_name ?? ''),
    domainId: String(payload?.domain_id ?? ''),
    refreshToken: String(payload?.refresh_token ?? ''),
    accessKeyId: String(creds.access_key_id ?? ''),
    secretAccessKey: String(creds.secret_access_key ?? ''),
    securityToken: String(creds.security_token ?? ''),
    expiration: String(creds.expiration ?? ''),
  }
}

/** POST the OAuth2 token endpoint with a DPoP proof bound to that URL. */
async function tokenRequest(form, dpopJwk, { timeoutMs = 30000 } = {}) {
  const url = `${STS_HOST}${EP_TOKENS}`
  const key = isUsableDpopKey(dpopJwk) ? dpopJwk : generateDpopKey()
  const body = new URLSearchParams(form).toString()
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      DPoP: dpopProof(key, url),
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await response.text()
  let payload = null
  try { payload = JSON.parse(text) } catch { /* keep raw text */ }
  if (!response.ok) {
    const message = payload?.error_description || payload?.error_msg || payload?.error || text.slice(0, 300)
    const spent = isRefreshSpentMessage(message)
    throw new CodeArtsError(`token endpoint ${response.status}: ${message}`, {
      code: spent ? 'AUTH_REFRESH_SPENT' : 'AUTH',
      status: response.status,
      // A spent refresh token is NOT an authentication rejection of the account: another writer
      // already rotated this chain. Marking it `auth` here is precisely what made a healthy
      // account die thirty minutes in, because the loser of the race declared the chain dead.
      auth: !spent && (isAuthMessage(message) || response.status === 400 || response.status === 401),
      race: spent,
    })
  }
  const token = normalizeToken(payload ?? {})
  token.dpopKey = key
  if (!token.securityToken) {
    throw new CodeArtsError(`token response carried no security_token: ${text.slice(0, 200)}`, { code: 'AUTH', auth: true })
  }
  return token
}

/** Exchange an authorization code for STS credentials. */
export async function exchangeCodeForAccount({ code, verifier, redirectUri, dpopJwk }) {
  return tokenRequest({
    client_id: CLIENT_ID,
    code,
    code_verifier: verifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  }, dpopJwk)
}

/** Refresh one stored account. Refresh tokens are single-use: callers must serialize. */
export async function refreshAccount(account, { timeoutMs = 30000 } = {}) {
  if (!account.refreshToken) throw new CodeArtsError('no refresh token stored; sign in again', { code: 'AUTH', auth: true })
  const token = await tokenRequest({
    client_id: account.clientId || CLIENT_ID,
    code_verifier: account.codeVerifier || '',
    grant_type: 'refresh_token',
    refresh_token: account.refreshToken,
  }, account.dpopPrivateKey, { timeoutMs })
  return {
    ...account,
    accessKeyId: token.accessKeyId,
    secretAccessKey: token.secretAccessKey,
    securityToken: token.securityToken,
    token: token.securityToken,
    refreshToken: token.refreshToken || account.refreshToken,
    expiration: token.expiration,
    dpopPrivateKey: token.dpopKey ?? account.dpopPrivateKey,
    userId: token.userId || account.userId,
    userName: token.userName || account.userName,
    domainId: token.domainId || account.domainId,
  }
}

/** Authorization URL the browser opens. */
export function authorizationUrl({ port, challenge, ticketId }) {
  const query = new URLSearchParams({
    theme: '2',
    locale: 'zh-cn',
    uri_scheme: CLIENT_ID,
    client_id: CLIENT_ID,
    port: String(port),
    code_challenge: challenge,
    code_challenge_method: 'SHA-256',
    ticket_id: ticketId,
    'plugin-name': PLUGIN_NAME,
    'plugin-version': PLUGIN_VERSION,
  })
  return `${PORTAL_HOST}/authorize?${query.toString()}`
}

/**
 * Two-step URL that forces a *fresh* sign-in instead of reusing the browser's SSO session.
 *
 * The portal `/authorize` page does not render its own login form: with no session it bounces to
 * `auth.huaweicloud.com/authui/login?service=…`, and **with** a session it silently approves the
 * account that is already signed in — which is exactly why clicking "log in" a second time kept
 * returning the first account. `authui/logout?service=…` answers 302 to `service` after clearing
 * the SSO cookies, so pointing it at the authorize URL means: drop the session, then log in again
 * (as the same account or a different one — the form is shown either way).
 *
 * The browser is the only participant here: no request of ours touches these cookies.
 */
export function switchAccountUrl(serviceUrl) {
  return `${AUTH_HOST}/authui/logout?service=${encodeURIComponent(serviceUrl)}`
}

export function newTicket() {
  return { ticketId: randomHex(16), secret: randomHex(16) }
}

/** One signed HTTP call against the CodeArts gateway. */
export async function signedFetch(account, { method = 'GET', url, headers = {}, body = '', timeoutMs = 30000, signal, agentType = '' }) {
  const securityToken = account.securityToken || account.token || ''
  const base = {
    'Content-Type': 'application/json',
    'X-Language': 'zh-cn',
    ...(agentType ? { 'Agent-Type': agentType } : {}),
    ...headers,
  }
  if (!account.accessKeyId || !account.secretAccessKey) {
    throw new CodeArtsError('account has no Huawei Cloud temporary AK/SK; sign in again', { code: 'AUTH', auth: true })
  }
  const signedHeaders = signHuaweiRequest({
    method,
    url,
    headers: base,
    body,
    accessKeyId: account.accessKeyId,
    secretAccessKey: account.secretAccessKey,
    securityToken,
  })
  const timeout = signal ?? AbortSignal.timeout(timeoutMs)
  return fetch(url, { method, headers: signedHeaders, body: method === 'GET' ? undefined : body, signal: timeout })
}

async function signedJson(account, options) {
  const response = await signedFetch(account, options)
  const text = await response.text()
  let payload = null
  try { payload = JSON.parse(text) } catch { /* keep raw */ }
  if (!response.ok) {
    const message = payload?.error_msg || payload?.message || text.slice(0, 300)
    throw new CodeArtsError(`${options.url} -> ${response.status}: ${message}`, {
      code: payload?.error_code ? String(payload.error_code) : `HTTP_${response.status}`,
      status: response.status,
      slotBusy: isSlotBusyMessage(message),
      auth: response.status === 401 || response.status === 403 || isAuthMessage(message),
    })
  }
  return payload
}

/** Stable upstream identity for the account (user_id wins over the DPoP-key fallback). */
export async function fetchIdentity(account) {
  const payload = await signedJson(account, { url: SNAP_HOST + EP_CURRENT_USER })
  return {
    userId: String(payload?.user_id ?? ''),
    userName: String(payload?.user_name ?? ''),
    domainId: String(payload?.domain_id ?? ''),
    domainName: String(payload?.domain_name ?? ''),
  }
}

function toInt(value) {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function creditLabel(rows) {
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.time_slot_id != null && row.time_slot_id !== '' && row.time_slot_id !== 'default') continue
    const text = String(row?.ratio_display ?? '').trim().toLowerCase()
    if (!text.endsWith('x')) continue
    if (!Number.isFinite(Number(text.slice(0, -1)))) continue
    return `x${text.slice(0, -1)}`
  }
  return ''
}

async function fetchBuiltinModels(account, timeoutMs) {
  const payload = await signedJson(account, {
    url: SNAP_HOST + EP_MODEL_BUILTIN,
    timeoutMs,
    agentType: 'PromptCenter',
  })
  const out = []
  for (const item of payload?.builtinModels ?? []) {
    const id = String(item?.model_id || item?.model_name || '')
    if (!id) continue
    out.push({
      id,
      name: String(item?.model_name || id),
      contextWindow: toInt(item?.context_window),
      maxTokens: toInt(item?.max_tokens),
      desc: String(item?.model_desc ?? ''),
      benefit: false,
      supportsImages: typeof item?.supports_images === 'boolean' ? item.supports_images : null,
      category: String(item?.model_category ?? ''),
      credits: creditLabel(item?.credit),
    })
  }
  return out
}

async function fetchAgentModels(account, timeoutMs) {
  const listUrl = `${SNAP_HOST}${EP_AGENT_LIST}?${new URLSearchParams({ offset: '0', limit: '100', is_primary_agent: 'true' })}`
  // The agent-center routes are served under their own header value: PromptCenter answers
  // `TM.00001001 未找到合法可路由api` for them.
  const listing = await signedJson(account, { url: listUrl, timeoutMs, agentType: 'AgentCenter' })
  const agents = Array.isArray(listing?.agents) ? listing.agents : []
  let agentId = ''
  for (const item of agents) {
    if (item?.agent_name === 'CodeAgent' && item?.alias?.alias_zh_cn === '智能体' && item?.show_in_ide) {
      agentId = String(item?.agent_id ?? '')
      break
    }
  }
  if (!agentId) {
    const primary = agents.find(item => item?.is_primary_agent) ?? agents[0]
    agentId = String(primary?.agent_id ?? '')
  }
  if (!agentId) return []
  const detailUrl = `${SNAP_HOST}${EP_AGENT_DETAIL}?${new URLSearchParams({ agent_id: agentId })}`
  const detail = await signedJson(account, { url: detailUrl, timeoutMs, agentType: 'AgentCenter' })
  const out = []
  for (const item of detail?.gpts?.models ?? []) {
    const params = item?.model_parameters ?? {}
    const id = String(params?.model_id || item?.model_id || item?.model_alias || item?.model_name || '')
    if (!id) continue
    const supports = typeof params?.supports_images === 'boolean' ? params.supports_images
      : (typeof item?.supports_images === 'boolean' ? item.supports_images : null)
    out.push({
      id,
      name: String(item?.model_name || item?.model_alias || id),
      contextWindow: toInt(params?.context_window),
      maxTokens: toInt(params?.max_tokens),
      desc: String(params?.model_desc ?? ''),
      benefit: false,
      supportsImages: supports,
      category: String(params?.model_category || item?.model_category || ''),
      credits: '',
    })
  }
  return out
}

async function fetchBenefitModels(account, timeoutMs) {
  const payload = await signedJson(account, { url: BENEFIT_HOST + EP_BENEFIT_CONFIG, timeoutMs })
  if (payload?.error_code && String(payload.error_code) !== '0') return []
  const out = []
  for (const item of payload?.result?.models ?? []) {
    const id = String(item?.model_id || item?.model_name || '')
    if (!id) continue
    out.push({
      id,
      name: String(item?.model_name || id),
      contextWindow: toInt(item?.context_window),
      maxTokens: toInt(item?.max_tokens),
      desc: String(item?.model_desc ?? ''),
      benefit: true,
      supportsImages: typeof item?.supports_images === 'boolean' ? item.supports_images : null,
      category: String(item?.model_category ?? ''),
      credits: '',
    })
  }
  return out
}

function mergeModels(sets) {
  const merged = new Map()
  for (const [source, items] of sets) {
    for (const item of items ?? []) {
      const key = item.id.toLowerCase()
      const current = merged.get(key)
      if (!current) {
        merged.set(key, { ...item, sources: [source] })
        continue
      }
      current.sources.push(source)
      if (!current.contextWindow && item.contextWindow) current.contextWindow = item.contextWindow
      if (!current.maxTokens && item.maxTokens) current.maxTokens = item.maxTokens
      if (!current.desc && item.desc) current.desc = item.desc
      if (!current.category && item.category) current.category = item.category
      if (!current.credits && item.credits) current.credits = item.credits
      if (item.supportsImages === true) current.supportsImages = true
      else if (item.supportsImages === false && current.supportsImages == null) current.supportsImages = false
    }
  }
  return [...merged.values()]
}

/**
 * Discover the account's real model list from the three upstream sources.
 * A failing source never removes the others' results; `errors` explains each failure.
 */
export async function discoverModels(account, { timeoutMs = 20000 } = {}) {
  const sources = [
    ['builtin', () => fetchBuiltinModels(account, timeoutMs)],
    ['agent', () => fetchAgentModels(account, timeoutMs)],
    ['benefit', () => fetchBenefitModels(account, timeoutMs)],
  ]
  const settled = await Promise.allSettled(sources.map(([, run]) => run()))
  const sets = []
  const errors = []
  settled.forEach((result, index) => {
    const name = sources[index][0]
    if (result.status === 'fulfilled') {
      if (result.value.length > 0) sets.push([name, result.value])
    } else {
      errors.push({ name, message: String(result.reason?.message ?? result.reason) })
    }
  })
  const merged = mergeModels(sets)
  if (merged.length === 0) return { models: [], errors, usedFallback: true }
  for (const model of merged) {
    model.maxTokens = Math.min(model.maxTokens || MEASURED_MAX_TOKENS, MEASURED_MAX_TOKENS)
    if (!model.contextWindow) model.contextWindow = 131072
  }
  return { models: merged, errors, usedFallback: false }
}

/**
 * Open the signed chat-completions stream and normalize CodeArts SSE events.
 * Yields {kind:'text'|'reasoning'|'tool-calls'|'usage'|'finish'} events.
 */
export async function* chatStream({ account, body, model, benefit = false, signal, timeoutMs = 600000, onOpen }) {
  const url = SNAP_HOST + EP_CHAT
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'x-auth-token': account.securityToken || account.token || '',
    'x-snap-traceid': randomHex(16),
    'X-Language': 'zh-cn',
    'app-id': 'CodeAgent3.0',
    'is_confidential': 'false',
    ...(benefit ? { maas_type: 'benefit' } : {}),
  }
  const raw = JSON.stringify(body)
  const signedHeaders = signHuaweiRequest({
    method: 'POST',
    url,
    headers,
    body: raw,
    accessKeyId: account.accessKeyId,
    secretAccessKey: account.secretAccessKey,
    securityToken: account.securityToken || account.token || '',
  })
  const timeoutSignal = signal ? signal : AbortSignal.timeout(timeoutMs)
  const response = await fetch(url, { method: 'POST', headers: signedHeaders, body: raw, signal: timeoutSignal })
  if (!response.ok) {
    const text = await response.text()
    let payload = null
    try { payload = JSON.parse(text) } catch { /* raw */ }
    const message = payload?.error_msg || payload?.message || text.slice(0, 300)
    throw new CodeArtsError(`chat ${response.status}: ${message}`, {
      status: response.status,
      code: payload?.error_code ? String(payload.error_code) : `HTTP_${response.status}`,
      slotBusy: response.status === 429 || isSlotBusyMessage(message),
      auth: response.status === 401 || response.status === 403 || isAuthMessage(message),
    })
  }
  onOpen?.()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let lastText = ''
  let lastReasoning = ''
  let sawFinish = false
  let usage = null
  const toolIndexById = new Map()

  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true })
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, '')
      buffer = buffer.slice(newline + 1)
      newline = buffer.indexOf('\n')
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (!data || data === '[DONE]') continue
      let payload = null
      try { payload = JSON.parse(data) } catch { continue }
      if (!payload || typeof payload !== 'object') continue

      const errorCode = payload.error_code ?? payload.code
      if (errorCode != null && errorCode !== '' && errorCode !== 0 && errorCode !== '0') {
        const message = String(payload.error_msg || payload.message || data).slice(0, 300)
        throw new CodeArtsError(message, {
          code: String(errorCode),
          slotBusy: isSlotBusyMessage(message),
          auth: isAuthMessage(message),
        })
      }

      if (payload.usage && typeof payload.usage === 'object') {
        usage = { ...(usage ?? {}), ...payload.usage }
      }

      const choice = Array.isArray(payload.choices) ? payload.choices[0] : undefined
      const delta = (choice && typeof choice.delta === 'object' && choice.delta)
        || (payload.delta && typeof payload.delta === 'object' ? payload.delta : null)
        || (choice?.message && typeof choice.message === 'object' ? choice.message : null)

      if (delta) {
        const reasoning = delta.reasoning_content ?? delta.reasoning
        if (typeof reasoning === 'string' && reasoning) {
          if (reasoning.length > lastReasoning.length && reasoning.startsWith(lastReasoning)) {
            yield { kind: 'reasoning', text: reasoning.slice(lastReasoning.length) }
            lastReasoning = reasoning
          } else if (reasoning !== lastReasoning) {
            yield { kind: 'reasoning', text: reasoning }
            lastReasoning = reasoning
          }
        }
        if (typeof delta.content === 'string' && delta.content) {
          yield { kind: 'text', text: delta.content }
        }
        if (Array.isArray(delta.tool_calls)) {
          const calls = delta.tool_calls.map((call, position) => {
            const index = typeof call.index === 'number' ? call.index : position
            const id = String(call.id ?? '')
            const name = String(call.function?.name ?? '')
            const args = call.function?.arguments
            const argumentsText = typeof args === 'string' ? args : (args == null ? '' : JSON.stringify(args))
            if (id) toolIndexById.set(index, id)
            return { index, id: id || toolIndexById.get(index) || '', name, arguments: argumentsText }
          })
          if (calls.length > 0) yield { kind: 'tool-calls', calls }
        }
        if (choice?.finish_reason) {
          sawFinish = true
          yield { kind: 'finish', reason: String(choice.finish_reason) }
        }
        continue
      }

      // Snapshot shapes: `text` carries the whole text so far; `output` is a final array.
      if (typeof payload.text === 'string') {
        const text = payload.text
        if (text.trim() === '[DONE]' || text.trim().toLowerCase() === 'done') break
        if (text !== lastText) {
          const piece = text.startsWith(lastText) ? text.slice(lastText.length) : text
          lastText = text
          if (piece) yield { kind: 'text', text: piece }
        }
        continue
      }
      if (Array.isArray(payload.output)) {
        const text = payload.output
          .filter(item => item && item.type === 'output_text')
          .map(item => String(item.text ?? ''))
          .join('')
        if (text !== lastText) {
          const piece = text.startsWith(lastText) ? text.slice(lastText.length) : text
          lastText = text
          if (piece) yield { kind: 'text', text: piece }
        }
      }
    }
  }

  if (usage) yield { kind: 'usage', usage }
  if (!sawFinish) yield { kind: 'finish', reason: 'stop' }
}

/** Small helper: one non-streaming probe request, used by the settings card's connection test. */
export async function testModel({ account, model, timeoutMs = 60000, signal }) {
  const body = {
    model,
    messages: [{ role: 'user', content: 'ping' }],
    stream: true,
    tool_stream: true,
    max_tokens: 32,
    chat_id: randomHex(8),
  }
  let text = ''
  let finish = ''
  for await (const event of chatStream({ account, body, model, signal, timeoutMs })) {
    if (event.kind === 'text') text += event.text
    if (event.kind === 'finish') finish = event.reason
  }
  return { text: text.slice(0, 200), finish }
}

// ---------------------------------------------------------------------------
// Credits, token balance, and the daily check-in
// ---------------------------------------------------------------------------

const nonNegative = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined)
const numberOrZero = value => nonNegative(value) ?? 0

function metricNamed(metrics, name) {
  for (const item of Array.isArray(metrics) ? metrics : []) {
    if (item && String(item.name ?? '') === name) return item
  }
  return undefined
}

function creditCategory(metric) {
  if (!metric) return undefined
  const total = nonNegative(metric.package_credit_amount)
  const used = nonNegative(metric.package_credit_used)
  const remain = nonNegative(metric.package_credit_remain)
  if (total === undefined && used === undefined && remain === undefined) return undefined
  return {
    total: numberOrZero(total),
    used: numberOrZero(used),
    remain: numberOrZero(remain),
    expiring: numberOrZero(metric.package_credit_expiring_amount),
  }
}

function planStatus(raw) {
  if (raw === 'normal') return 'active'
  if (raw === 'closed') return 'expired'
  if (raw === 'freeze') return 'frozen'
  return 'unknown'
}

/**
 * Parse `GET /snap-manager/v1/statistics/plugin`.
 * Returns undefined when the payload carries no credit metrics, so the caller can say
 * "credits unavailable" instead of rendering a row of zeros that looks real.
 */
export function parseCreditStatistics(raw) {
  const body = raw && typeof raw === 'object' ? raw : {}
  if (!Array.isArray(body.metrics)) return undefined
  const total = creditCategory(metricNamed(body.metrics, 'usageTotalPackageCredit'))
  if (total === undefined) return undefined
  const pkg = body.package && typeof body.package === 'object' ? body.package : {}
  const pick = (key, value) => (value === undefined ? {} : { [key]: value })
  return {
    planName: String(pkg.package_name_cn || pkg.package_name_en || ''),
    planStatus: planStatus(String(pkg.status || '')),
    isCreditPackage: pkg.is_credit_package === true,
    ...(pkg.package_url ? { packageUrl: String(pkg.package_url) } : {}),
    periodStart: String(body.start_date || ''),
    periodEnd: String(body.end_date || ''),
    total,
    ...pick('bonus', creditCategory(metricNamed(body.metrics, 'usageBonusPackageCredit'))),
    ...pick('basic', creditCategory(metricNamed(body.metrics, 'usageBasicPackageCredit'))),
    ...pick('onDemand', creditCategory(metricNamed(body.metrics, 'usageOnDemandPackageCredit'))),
    fetchedAt: Date.now(),
  }
}

export function parseTokenBalance(raw) {
  const result = raw && typeof raw === 'object' && raw.result && typeof raw.result === 'object' ? raw.result : {}
  const balance = nonNegative(result.total_balance)
  const quota = nonNegative(result.total_quota)
  if (balance === undefined && quota === undefined) return undefined
  return {
    dailyLimit: numberOrZero(result.daily_token_limit),
    dailyUsed: numberOrZero(result.daily_tokens_used),
    monthlyLimit: numberOrZero(result.monthly_token_limit),
    monthlyUsed: numberOrZero(result.monthly_tokens_used),
    balance: numberOrZero(balance),
    quota: numberOrZero(quota),
  }
}

async function readJsonQuiet(account, options) {
  try {
    const response = await signedFetch(account, options)
    const text = await response.text()
    if (!response.ok) return { ok: false, status: response.status, message: text.slice(0, 200) }
    try {
      return { ok: true, body: JSON.parse(text) }
    } catch {
      return { ok: false, status: response.status, message: 'non-JSON response' }
    }
  } catch (error) {
    return { ok: false, status: 0, message: String(error?.message ?? error) }
  }
}

/**
 * The welfare (activity credit) endpoints answer HTTP 200 even for business failures:
 * success is `code === 0` in the body, and "already claimed today" is code 40001.
 */
async function welfareRequest(account, { method = 'GET', url, body }) {
  try {
    const response = await signedFetch(account, {
      method,
      url,
      body: body === undefined ? '' : JSON.stringify(body),
      headers: {
        'X-Language': 'zh-cn',
        'x-snap-traceid': randomHex(16),
        'x-auth-token': account.securityToken || account.token || '',
        'Agent-Type': 'PromptCenter',
      },
    })
    const text = await response.text()
    if (!response.ok) return { ok: false, message: `HTTP ${response.status} ${text.slice(0, 200)}` }
    let parsed = null
    try { parsed = JSON.parse(text) } catch { return { ok: false, message: 'non-JSON response' } }
    const envelope = parsed && typeof parsed === 'object' ? parsed : {}
    return {
      ok: true,
      code: typeof envelope.code === 'number' ? envelope.code : -1,
      message: String(envelope.message ?? ''),
      data: envelope.data,
    }
  } catch (error) {
    return { ok: false, message: String(error?.message ?? error) }
  }
}

/** Activity list: `GET /v1/ops/delivery?channel=IDE`. */
export async function fetchWelfareCampaigns(account) {
  const result = await welfareRequest(account, { url: `${SNAP_HOST}${EP_OPS_DELIVERY}?channel=IDE` })
  if (!result.ok) throw new Error(`welfare delivery: ${result.message}`)
  const items = result.data && typeof result.data === 'object' && Array.isArray(result.data.items) ? result.data.items : []
  return items.flatMap(item => {
    const raw = item && typeof item === 'object' ? item : {}
    const campaignId = typeof raw.campaignId === 'number' ? raw.campaignId : NaN
    if (!Number.isFinite(campaignId)) return []
    return [{
      campaignId,
      title: String(raw.title ?? ''),
      type: String(raw.type ?? ''),
      amount: typeof raw.benefitAmount === 'number' ? raw.benefitAmount : 0,
      unit: String(raw.benefitUnit ?? ''),
      claimable: raw.claimable === true,
      status: String(raw.status ?? ''),
    }]
  })
}

export function isWelfareClaimedStatus(status) {
  return WELFARE_ALREADY_STATES.has(String(status ?? ''))
}

/** Pick the daily check-in campaign; prefer the currently claimable one. */
export function pickDailyWelfareCampaign(campaigns) {
  const daily = (campaigns ?? []).filter(item => item.type === WELFARE_DAILY_TYPE && item.unit === 'CREDIT')
  return daily.find(item => item.claimable) ?? daily[0]
}

/**
 * Claim today's check-in credits once. Never throws: a failure becomes a displayable state.
 */
export async function claimDailyWelfare(account) {
  if (!account.accessKeyId || !account.secretAccessKey) {
    return { state: 'failed', amount: 0, message: '没有 AK/SK，无法签名' }
  }
  let campaigns = []
  try {
    campaigns = await fetchWelfareCampaigns(account)
  } catch (error) {
    return { state: 'failed', amount: 0, message: String(error?.message ?? error) }
  }
  const target = pickDailyWelfareCampaign(campaigns)
  if (!target) return { state: 'unavailable', amount: 0, message: '上游没有签到活动' }
  if (!target.claimable) {
    return isWelfareClaimedStatus(target.status)
      ? { state: 'already', amount: 0, message: '今天已经签到过' }
      : { state: 'unavailable', amount: 0, message: `当前不可领取（${target.status || 'unknown'}）` }
  }
  const result = await welfareRequest(account, {
    method: 'POST',
    url: `${SNAP_HOST}${EP_OPS_CLAIM}`,
    body: { campaignId: target.campaignId, idempotentKey: randomHex(16), channel: 'IDE' },
  })
  if (!result.ok) return { state: 'failed', amount: 0, message: result.message }
  if (result.code === 0) {
    return { state: 'claimed', amount: target.amount, message: result.message || `已领取 ${target.amount} 积分` }
  }
  if (result.code === WELFARE_CODE_ALREADY) {
    return { state: 'already', amount: 0, message: result.message || '今天已经签到过' }
  }
  return { state: 'failed', amount: 0, message: result.message || `上游返回 code=${result.code}` }
}

/**
 * Thinking strengths per model: `POST /v1/model/thinking-variants` with `{ model_names }`.
 * Response `{ variants: { "<name>": { strengths: [...], default_strength } } }`; unsupported
 * models answer with an empty `strengths` list and are simply skipped.
 */
export async function fetchThinkingVariants(account, modelIds, { timeoutMs = 15000 } = {}) {
  const names = (modelIds ?? []).slice(0, 50)
  if (names.length === 0) return new Map()
  const response = await signedFetch(account, {
    method: 'POST',
    url: SNAP_HOST + EP_THINKING_VARIANTS,
    body: JSON.stringify({ model_names: names }),
    timeoutMs,
    headers: { 'x-auth-token': account.securityToken || account.token || '' },
    agentType: 'PromptCenter',
  })
  if (!response.ok) throw new CodeArtsError(`thinking-variants: HTTP ${response.status}`, { status: response.status })
  const payload = await response.json().catch(() => null)
  // A 200 without a variants table is a broken answer, not the sentence "no model has effort
  // levels". The difference matters: the empty table is authoritative and clears what we learned,
  // while a broken answer must leave the previous table alone — treating it as authoritative is how
  // one bad response would delete the 推理强度 selector until the next successful discovery.
  if (!payload || typeof payload !== 'object' || !payload.variants || typeof payload.variants !== 'object') {
    throw new CodeArtsError('thinking-variants: response carried no variants table', { code: 'THINKING_VARIANTS_SHAPE', status: 200 })
  }
  const variants = payload.variants
  const out = new Map()
  for (const [name, raw] of Object.entries(variants)) {
    const strengths = Array.isArray(raw?.strengths) ? raw.strengths.map(String).filter(Boolean) : []
    if (strengths.length === 0) continue
    out.set(String(name).trim().toLowerCase(), {
      strengths,
      defaultStrength: raw?.default_strength ? String(raw.default_strength) : strengths[0],
    })
  }
  return out
}

/**
 * One account's credits, token balance, and today's check-in state.
 * Credits are the primary number: a failure there fails the call, while the balance and the
 * check-in state are best-effort extras.
 */
export async function fetchCredits(account, { timeoutMs = 20000 } = {}) {
  const [statistics, balance, campaigns] = await Promise.all([
    readJsonQuiet(account, { url: SNAP_HOST + EP_STATISTICS_PLUGIN, timeoutMs }),
    readJsonQuiet(account, { url: BENEFIT_HOST + EP_TOKEN_BALANCE, timeoutMs }),
    fetchWelfareCampaigns(account).catch(() => undefined),
  ])
  if (!statistics.ok) throw new CodeArtsError(`statistics: ${statistics.message}`, { code: 'CREDITS', status: statistics.status })
  const credits = parseCreditStatistics(statistics.body)
  if (!credits) throw new Error('statistics response carries no credit metrics')
  let welfare
  if (campaigns) {
    const daily = pickDailyWelfareCampaign(campaigns)
    if (daily) {
      welfare = {
        claimable: daily.claimable,
        claimedToday: !daily.claimable && isWelfareClaimedStatus(daily.status),
        amount: daily.amount,
        status: daily.status,
        title: daily.title,
      }
    }
  }
  return {
    credits,
    ...(balance.ok && parseTokenBalance(balance.body) ? { tokens: parseTokenBalance(balance.body) } : {}),
    ...(welfare ? { welfare } : {}),
  }
}

export { sleep }
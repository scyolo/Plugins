import { createHash } from "node:crypto"
import { SITES } from "./sites.mjs"

// Credentials and account selection belong to Magpie. Only use the current
// account's key and the optional panel token submitted with this login.
function credentials(site, auth) {
  const savedSite = auth?.metadata?.site === "apikeyCasa" ? "apikey-casa" : auth?.metadata?.site
  if (savedSite && savedSite !== site.id) return {}
  const key = auth?.key ?? auth?.access
  const panel = auth?.metadata?.panelToken
  return {
    key: typeof key === "string" ? key.trim() : "",
    panel: typeof panel === "string" ? panel.trim() : "",
  }
}

function number(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

async function readJson(response, maxBytes = 2 * 1024 * 1024) {
  if (!response.body) return null
  const reader = response.body.getReader()
  const parts = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel()
        return null
      }
      parts.push(value)
    }
    return JSON.parse(Buffer.concat(parts, size).toString("utf8"))
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

// All callers use fixed URLs from sites.mjs. Keep status even for a non-JSON
// error page, and never pass raw vendor diagnostics back to a usage card.
async function requestJson(url, token, signal, method = "GET") {
  signal?.throwIfAborted()
  const timeout = AbortSignal.timeout(7_000)
  try {
    const response = await fetch(url, {
      method,
      headers: { accept: "application/json", authorization: `Bearer ${token}` },
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    const payload = await readJson(response)
    signal?.throwIfAborted()
    const code = payload?.code
    const data = object(payload) && Object.hasOwn(payload, "data") ? payload.data : payload
    const ok = response.ok && (code === undefined || code === 0 || code === "0") &&
      payload?.success !== false && !payload?.error && (object(data) || Array.isArray(data))
    return { ok, data, status: response.status, code, reason: payload?.reason, message: payload?.message ?? payload?.error }
  } catch {
    signal?.throwIfAborted()
    return { ok: false, status: 0 }
  }
}

function panelLogin(site) {
  return {
    type: "api",
    label: `${site.name} API key + 面板 API 令牌`,
    prompts: [
      { type: "password", key: "apiKey", message: `${site.name} API key` },
      { type: "password", key: "panelToken", message: `${site.name} 面板 API 访问令牌` },
    ],
    async authorize(inputs, { signal } = {}) {
      const key = typeof inputs?.apiKey === "string" ? inputs.apiKey.trim() : ""
      const panelToken = typeof inputs?.panelToken === "string" ? inputs.panelToken.trim() : ""
      if (!key || !panelToken || /\s/.test(key) || /\s/.test(panelToken)) {
        return { type: "failed", error: "请填写 API key 和站点签发的面板 API 访问令牌。" }
      }
      const result = await requestJson(`${site.panelSite}/api/v1/auth/me`, panelToken, signal)
      if (!result.ok || !object(result.data) || !(result.data.email || result.data.id || result.data.username)) {
        return { type: "failed", error: `${site.name} 面板身份验证失败，请检查令牌和网络。` }
      }
      const email = result.data.email
      const account = { type: "success", key, metadata: { panelToken, site: site.id } }
      if (typeof email === "string" && /^[^\s@]+@[^\s@]+$/.test(email)) account.accountId = email
      return account
    },
  }
}

function modelCatalog(site, data) {
  const models = Object.create(null)
  for (const row of data) {
    const id = typeof row?.id === "string" ? row.id.trim() : ""
    if (!id || id.startsWith("gpt-image") || row.disabled || row.type === "embedding") continue
    const endpoints = Array.isArray(row.native_endpoints) ? row.native_endpoints : []
    let npm = "@ai-sdk/openai"
    if (endpoints.includes("/v1/messages") || (!endpoints.length && id.startsWith("claude-"))) {
      npm = "@ai-sdk/anthropic"
    } else if (endpoints.includes("/v1/chat/completions") && !endpoints.includes("/v1/responses")) {
      npm = "@ai-sdk/openai-compatible"
    }
    const efforts = Array.isArray(row.reasoning_levels) ? row.reasoning_levels.filter(x => typeof x === "string") : []
    const name = [row.display_name, row.name, id].find(value => typeof value === "string" && value.trim())
    models[id] = {
      id, name,
      api: { id, npm, url: site.baseUrl },
      limit: { context: number(row.context_window) || 128_000, output: number(row.max_output_tokens) || 32_768 },
      capabilities: {
        temperature: true, reasoning: efforts.length > 0 || row.reasoning === true,
        toolcall: row.tool_call !== false, attachment: false, input: { text: true }, output: { text: true },
      },
      variants: Object.fromEntries(efforts.map(value => [value, {}])),
    }
  }
  return models
}

const KNOWN_ERRORS = new Set([
  "session_turn_limit_exceeded", "context_length_exceeded", "rate_limit_exceeded", "model_not_found",
  "invalid_request_error", "insufficient_quota", "client_not_allowed", "invalid_api_key", "server_error",
])

async function sendModelRequest(site, key, input, init = {}) {
  const request = input instanceof Request ? input : undefined
  const url = new URL(request?.url ?? input)
  if (url.origin !== new URL(site.baseUrl).origin || url.username || url.password || !url.pathname.startsWith("/v1/")) {
    throw new Error("供应商请求目标超出固定 HTTPS 来源。")
  }
  const signal = init.signal ?? request?.signal
  signal?.throwIfAborted()
  const headers = new Headers(init.headers ?? request?.headers)
  for (const name of ["authorization", "x-api-key", "x-goog-api-key", "cookie", "proxy-authorization"]) headers.delete(name)
  if (url.pathname === "/v1/messages") headers.set("x-api-key", key)
  else headers.set("authorization", `Bearer ${key}`)
  let response
  try {
    response = await fetch(input, { ...init, headers, redirect: "error", credentials: "omit" })
  } catch {
    signal?.throwIfAborted()
    throw new Error(`${site.name} 请求失败，请检查网络或站点状态。`)
  }
  if (response.ok) return response
  const payload = await readJson(response, 64 * 1024)
  signal?.throwIfAborted()
  const vendorCode = payload?.error?.code ?? payload?.error?.type ?? payload?.code
  const code = KNOWN_ERRORS.has(vendorCode) ? vendorCode : "upstream_error"
  const retry = response.headers.get("retry-after")
  const safeHeaders = {}
  if (retry && (/^\d+$/.test(retry) || new Date(retry).toUTCString() === retry)) safeHeaders["retry-after"] = retry
  const message = `${site.name} 请求失败（HTTP ${response.status}，${code}）`
  return Response.json({ error: { code, message } }, { status: response.status, headers: safeHeaders })
}

function checkinStatusUrl(site) {
  const path = `${site.panelSite}${site.checkin.statusPath}`
  if (site.checkin.style !== "redeem") return path
  const month = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7)
  return `${path}?month=${month}&page=1&page_size=1`
}

const CHECKED_FIELD = { panel: "claimed_today", custom: "checked_in", redeem: "checked_in", signin: "checked_in_today", claim: "claimed_today" }

function interpretStatus(site, result, posted = false) {
  const data = result.data
  const done = { outcome: "done", message: "今天已经签到。" }
  if (result.status === 401 || Number(result.code) === 401 || /请先登录|unauthorized/i.test(result.message)) {
    return { outcome: "failed", message: "站点面板访问令牌已过期，请重新登录。" }
  }
  if (result.status === 404 || data?.enabled === false) return { outcome: "inactive", message: "站点暂未开放签到。" }
  if (result.reason === "CAPTCHA_REQUIRED" || data?.captcha_required) return { outcome: "captcha", message: `请在 ${site.name} 面板完成验证。` }
  if (result.status === 409 || Number(result.code) === 409 || result.reason === "CHECKIN_ALREADY_CLAIMED" || data?.already_checked_in === true) return done
  if (result.status >= 200 && result.status < 500 && /已签到|已领取|already (?:claimed|checked in)/i.test(result.message)) return done
  if (!result.ok || !object(data)) return { outcome: "failed", message: "读取签到状态失败，请检查站点和面板令牌。" }
  if (posted) return null
  const mode = site.checkin.style
  const checked = data[CHECKED_FIELD[mode]]
  if (checked === true) return done
  if (checked !== false) return { outcome: "failed", message: "站点返回的签到状态无法识别。" }
  if (mode === "custom" && data.can_checkin !== true) return { outcome: "inactive", message: "当前不在站点可签到时段。" }
  if (mode === "claim" && !(number(data.available) >= 0.01)) return { outcome: "inactive", message: "当前没有可领取额度。" }
  return { outcome: "available", message: mode === "claim" ? "今日可领取" : "今日可签到" }
}

async function claimToday(site, token, signal) {
  const state = await requestJson(checkinStatusUrl(site), token, signal)
  const status = interpretStatus(site, state)
  if (status.outcome !== "available") return status
  const claim = await requestJson(`${site.panelSite}${site.checkin.claimPath}`, token, signal, "POST")
  const outcome = interpretStatus(site, claim, true)
  if (outcome) return outcome
  const data = claim.data
  const credit = number(data.amount ?? data.reward ?? data.reward_amount)
  if (credit === undefined && !data.checked_in && !data.claimed_today && !data.status?.claimed_today) {
    return { outcome: "failed", message: "站点未返回领取结果，请在面板核对。" }
  }
  if (credit === 0) return { outcome: "done", message: "今日已无可领取额度。" }
  const streak = number(data.streak ?? data.current_streak ?? data.consecutive_days)
  return {
    outcome: "claimed",
    ...(credit === undefined ? {} : { credit }),
    ...(streak === undefined ? {} : { streak }),
    message: credit === undefined ? "签到成功。" : `签到成功，获得 ${credit} 额度。`,
  }
}

function makeCheckin(site) {
  // A manual card action and Magpie's daily check can arrive together.
  const pending = new Map()
  return async function checkin(getAuth, _provider, { signal } = {}) {
    const { key, panel } = credentials(site, await getAuth())
    if (!key || !panel) return { outcome: "ineligible", message: "请使用 API key 和面板 API 令牌登录。" }
    signal?.throwIfAborted()
    const scope = createHash("sha256").update(panel).digest("hex")
    if (pending.has(scope)) return pending.get(scope)
    const task = claimToday(site, panel, signal).finally(() => pending.delete(scope))
    pending.set(scope, task)
    return task
  }
}

function usageCard(site, gateway, profile, dashboard) {
  const quota = gateway.quota ?? {}
  const unit = [gateway.unit, quota.unit, profile.unit, "USD"].find(value => typeof value === "string" && /^[A-Za-z¥$\u4e00-\u9fff]{1,12}$/.test(value))
  const balance = number(gateway.balance ?? gateway.remaining ?? quota.remaining) ?? number(profile.balance)
  const limit = number(quota.limit ?? gateway.limit)
  const used = number(quota.used ?? gateway.used)
  const windows = []
  if (balance !== undefined) windows.push({ name: "余额", balance, unit, display: `${balance.toFixed(2)} ${unit}` })
  if (limit > 0 && used !== undefined) {
    windows.push({ name: "额度", used: Math.max(0, Math.min(100, used / limit * 100)), amount: used, limit, unit, display: `${used.toFixed(2)} / ${limit.toFixed(2)} ${unit}` })
  }
  const dedicated = number(profile.dedicated_balance)
  if (dedicated !== undefined) windows.push({ name: "专属额度", display: `${dedicated.toFixed(2)} ${unit}`, aside: true })
  const pick = (api, panel) => site.preferDashboard ? number(panel) ?? number(api) : number(api) ?? number(panel)
  const today = gateway.usage?.today ?? {}
  const total = gateway.usage?.total ?? {}
  const spent = pick(total.actual_cost ?? total.cost, dashboard.total_actual_cost ?? dashboard.total_cost)
  const cost = pick(today.actual_cost ?? today.cost, dashboard.today_actual_cost ?? dashboard.today_cost)
  const requests = pick(today.requests ?? today.total_requests, dashboard.today_requests)
  const tokens = pick(today.total_tokens ?? today.tokens, dashboard.today_tokens)
  if (spent !== undefined) windows.push({ name: "累计消费", display: `${spent.toFixed(2)} ${unit}`, aside: true })
  const details = []
  if (cost !== undefined) details.push(`${cost.toFixed(2)} ${unit}`)
  if (requests !== undefined) details.push(`${requests} 次请求`)
  if (tokens !== undefined) details.push(`${tokens} tokens`)
  if (details.length) windows.push({ name: "今日消费", display: details.join(" · "), aside: true })
  const card = { windows }
  if (balance !== undefined) card.balance = `${balance.toFixed(2)} ${unit}`
  if (!windows.length) card.error = `${site.name} 未返回可用额度，请检查账号或补充面板 API 令牌。`
  return card
}

function createProvider(site, input) {
  const checkin = site.checkin && makeCheckin(site)
  const actions = checkin && input?.magpie?.cardActions
  const auth = {
    provider: site.id,
    methods: [{ type: "api", label: `${site.name} API key`, placeholder: "sk-…" }, panelLogin(site)],
    async loader(getAuth) {
      const { key } = credentials(site, await getAuth())
      if (!key) return {}
      return {
        baseURL: site.baseUrl,
        apiKey: key,
        fetch: (target, init) => sendModelRequest(site, key, target, init),
      }
    },
    async usage(getAuth, _provider, { signal } = {}) {
      const { key, panel } = credentials(site, await getAuth())
      if (!key) return { error: "请先登录。", windows: [] }
      const [gateway, profile, dashboard, status] = await Promise.all([
        requestJson(`${site.baseUrl}/usage`, key, signal),
        panel && requestJson(`${site.panelSite}/api/v1/user/profile`, panel, signal),
        panel && requestJson(`${site.panelSite}/api/v1/usage/dashboard/stats`, panel, signal),
        panel && checkin && requestJson(checkinStatusUrl(site), panel, signal),
      ])
      const card = usageCard(site, gateway.ok ? gateway.data : {}, profile?.ok ? profile.data : {}, dashboard?.ok ? dashboard.data : {})
      if (status) {
        const summary = interpretStatus(site, status)
        card.windows.push({ name: "每日签到", display: summary.message, aside: true })
        if (actions && summary.outcome === "available") {
          card.actions = [{ id: "checkin", label: site.id === "openminds" ? "领取今日额度" : "立即签到" }]
        }
      }
      return card
    },
  }
  if (checkin) auth.checkin = checkin
  if (actions) {
    auth.action = async (getAuth, provider, { id, signal }) => {
      if (id !== "checkin") throw new Error("未知的账号操作。")
      const result = await checkin(getAuth, provider, { signal })
      if (result.outcome === "failed") throw new Error(result.message)
      return { message: result.message }
    }
  }
  return {
    auth,
    async config(config) {
      config.provider ??= {}
      config.provider[site.id] ??= { name: site.name, npm: "@ai-sdk/openai", api: site.baseUrl, models: {} }
    },
    provider: {
      id: site.id,
      async models(provider, { auth, signal } = {}) {
        const { key } = credentials(site, auth)
        if (!key) return provider.models
        const result = await requestJson(`${site.baseUrl}/models`, key, signal)
        if (!result.ok || !Array.isArray(result.data)) return provider.models
        return modelCatalog(site, result.data)
      },
    },
  }
}

export const XingchiPlugin = input => createProvider(SITES.xingchi, input)
export const ChatflowsAIPlugin = input => createProvider(SITES.chatflowsai, input)
export const OmniAIPlugin = input => createProvider(SITES.omniai, input)
export const ApifuliPlugin = input => createProvider(SITES.apifuli, input)
export const ApikeyCasaPlugin = input => createProvider(SITES.apikeyCasa, input)
export const QingxiangPlugin = input => createProvider(SITES.qingxiang, input)
export const OpenMindsPlugin = input => createProvider(SITES.openminds, input)
export const AGIPlugin = input => createProvider(SITES.agi, input)
export const KeyRuoPlugin = input => createProvider(SITES.keyruo, input)

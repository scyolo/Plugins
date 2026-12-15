// Bun gateway hooks. The middleware runs in a separate JS runtime and receives
// the request snapshot via one private field. All I/O stays on the Bun side.
import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { onRequest as reserveAttempt } from "../turn-limit/session-turn-limit.hooks.mjs"
import { compactionRequest, turnMetadata } from "../turn-limit/session-turn-limit.middleware.mjs"
import { archiveIfNeeded } from "./archive.js"
import { activeRule, MARKER, matchProviderId, SIGNAL_TOKENS } from "./rules.mjs"
import { appendEvent, readRules, suiteDir } from "./store.mjs"

function compactPath(ctx) {
  return /\/responses\/compact\/?(?:\?|$)/.test(ctx?.path || "")
}

function publicProvider(model) {
  const parts = String(model || "").split("/")
  if (parts.length < 2) return ""
  return matchProviderId(parts[0].toLowerCase() === "magpie" && parts.length > 2 ? parts[1] : parts[0])
}

export async function onRequest(body, ctx) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return
  const clean = { ...body }
  delete clean[MARKER]
  const unchanged = Object.hasOwn(body, MARKER) ? clean : undefined
  if (ctx.protocol !== "responses" || ctx.options?.off === true || compactPath(ctx)) return unchanged
  const kind = turnMetadata(body).request_kind
  if (kind && kind !== "turn" && kind !== "compaction") return unchanged
  let dataDir, config
  try {
    dataDir = suiteDir()
    config = readRules(dataDir, ctx.options)
  } catch {
    ctx.report?.("invalid")
    return unchanged
  }
  // Local compaction on /v1/responses still carries the full transcript and can
  // hit provider turn caps if left unarchived. Keep archive rules active for it,
  // while keeping native mode counters and signals off compaction requests.
  const isCompaction = compactionRequest(body, ctx) || ctx.kind === "compact"
  const active = config.rules.filter(rule => rule.mode !== "off" && (!isCompaction || rule.mode === "archive"))
  if (!active.length) return unchanged
  const rule = activeRule({ rules: active }, publicProvider(body.model || ctx.model))
  const requestId = randomUUID()
  const started = Date.now()
  const marker = { version: 1, requestId, rules: active, ...(isCompaction ? { compaction: true } : {}) }
  // Provider selection (including fallback) takes place *after* this hook.
  // Every route can reach a native provider, but only a Codex window counts.
  let counterUnavailable = false
  const native = active.filter(rule => rule.mode === "native")
  if (native.length) {
    try {
      const result = await reserveAttempt(clean, {
        ...ctx,
        options: {
          stateDirectory: join(dataDir, "session", "counters"),
          turnLimit: Math.max(...native.map(rule => rule.turnLimit)),
        },
      })
      if (result) Object.assign(marker, result[MARKER])
    } catch {
      counterUnavailable = true
    }
  }
  if (ctx.signal?.aborted) return unchanged
  if (rule && ctx.state) {
    ctx.state.observer = {
      requestId, dataDir, started, rule, diagnostics: config.diagnostics,
      attempts: marker.attempts || 0, counterUnavailable,
    }
  }
  return { ...clean, [MARKER]: marker }
}

function nativeOutcome(observer, usage) {
  if (observer.counterUnavailable) return { kind: "skipped", code: "counter_unavailable" }
  if (!observer.attempts) return { kind: "diagnostic", code: "window_unknown" }
  if (usage.total_tokens === SIGNAL_TOKENS) return { kind: "native", code: "native_signal" }
  return { kind: "diagnostic", code: "below_threshold" }
}

function failureCode(response, hasError) {
  const error = response?.error
  const rawCode = typeof error === "object" && error !== null ? (error.code ?? error.type) : response?.code
  const message = typeof error === "string" ? error : (typeof error?.message === "string" ? error.message : "")
  if (rawCode === "session_turn_limit_exceeded" || /\bsession_turn_limit_exceeded\b/i.test(message)) {
    return "session_turn_limit_exceeded"
  }
  if (rawCode === "context_length_exceeded" || /\bcontext_length_exceeded\b/i.test(message)) {
    return "context_length_exceeded"
  }
  return hasError ? "upstream_error" : "request_incomplete"
}

export function onResponse(reply, ctx) {
  const observer = ctx.state?.observer
  if (!observer) return
  delete ctx.state.observer
  try {
    const { dataDir, rule, attempts } = observer
    const request = ctx.request
    if (request?.[MARKER]?.requestId !== observer.requestId) return
    const response = reply?.response ?? reply
    const usage = response?.usage || {}
    const hasError = Boolean(response?.error || response?.status === "failed")
    const failed = ctx.success === false || hasError
    // Magpie exposes the Bun request and the final reply here, without the
    // actual fallback provider. Reproduce the announced route's archive stats
    // after completion and explicitly mark the route projection as estimated.
    const outcome = rule.mode === "native" ? nativeOutcome(observer, usage) : archiveIfNeeded(request, rule)
    const code = failed ? failureCode(response, hasError) : outcome.code
    const limitError = failed && (code === "session_turn_limit_exceeded" || code === "context_length_exceeded")
    if (!observer.diagnostics && outcome.kind === "diagnostic") {
      const nativeCountedFailure = failed && rule.mode === "native" && observer.attempts > 0
      if (!limitError && !nativeCountedFailure) return
    }
    appendEvent(dataDir, {
      ...rule, ...outcome.stats, attempts, provider: rule.providerId, estimated: true,
      cacheKeyRotated: Boolean(outcome.body && request.prompt_cache_key &&
        request.prompt_cache_key !== outcome.body.prompt_cache_key),
      kind: failed ? "error" : outcome.kind, code, status: failed ? "failed" : "completed",
      durationMs: Math.max(0, Date.now() - observer.started),
      usage: {
        input: usage.input_tokens ?? usage.prompt_tokens,
        cached: usage.input_tokens_details?.cached_tokens,
        output: usage.output_tokens ?? usage.completion_tokens,
        reasoning: usage.output_tokens_details?.reasoning_tokens,
      },
    })
  } catch { /* A local observer failure cannot affect the client response. */ }
}

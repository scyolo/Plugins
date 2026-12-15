import * as native from "../turn-limit/session-turn-limit.middleware.mjs"
import { archiveIfNeeded } from "./archive.js"
import { activeRule, MARKER, SIGNAL_TOKENS } from "./rules.mjs"

export const events = native.events

function compactPath(ctx) {
  return /\/responses\/compact\/?(?:\?|$)/.test(ctx?.path || "")
}

export function onRequest(body, ctx) {
  // Always strip the private snapshot before Magpie sends anything upstream.
  const clean = native.onRequest(body, ctx)
  const marker = body?.[MARKER]
  ctx.state.suite = undefined
  if (!clean || marker?.version !== 1 || !Array.isArray(marker.rules) ||
      typeof marker.requestId !== "string" || ctx.protocol !== "responses" ||
      ctx.options?.off === true || compactPath(ctx)) return clean
  const compaction = marker.compaction === true || native.compactionRequest(clean, ctx)
  ctx.state.suite = { rules: marker.rules, compaction }
  return clean
}

export function onProvider(body, ctx) {
  // Select on each attempt, including fallback. Do not infer the target from
  // a group or model prefix in onRequest. Keep the original body immutable.
  const suite = ctx.state?.suite
  if (!suite || ctx.protocol !== "responses") return
  const rule = activeRule(suite, ctx.provider?.id)
  if (rule?.mode !== "archive") return
  return archiveIfNeeded(body, rule).body
}

function providerContext(ctx, { errorOnly = false } = {}) {
  const suite = ctx.state?.suite
  if (!suite || suite.compaction) return
  const rule = activeRule(suite, ctx.provider?.id)
  if (!rule) return
  if (rule.mode === "native") {
    return {
      ...ctx,
      options: {
        providers: [ctx.provider.id], origins: [], turnLimit: rule.turnLimit,
        modelItemLimit: rule.modelItemLimit, signalTokens: SIGNAL_TOKENS,
      },
    }
  }
  if (rule.mode === "archive" && errorOnly) {
    // Never alter successful replies in archive mode. Only normalize an
    // upstream turn-limit error so clients can auto-compact instead of looping.
    return {
      ...ctx,
      state: { ...ctx.state, sessionTurnLimitAttempts: 0 },
      options: {
        providers: [ctx.provider.id], origins: [], turnLimit: 1000,
        modelItemLimit: 0, signalTokens: SIGNAL_TOKENS,
      },
    }
  }
}

export function onEvent(event, ctx) {
  const selected = providerContext(ctx, { errorOnly: event?.type !== "response.completed" })
  if (selected) return native.onEvent(event, selected)
}

export function onResponse(body, ctx) {
  const isSuccess = ctx.status >= 200 && ctx.status < 300 && !body?.error && body?.type !== "response.failed"
  const selected = providerContext(ctx, { errorOnly: !isSuccess })
  if (selected) return native.onResponse(body, selected)
}

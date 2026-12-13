import * as native from "../turn-limit/session-turn-limit.middleware.mjs"
import { archiveIfNeeded } from "./archive.js"
import { activeRule, MARKER, SIGNAL_TOKENS } from "./rules.mjs"

export const events = native.events

export function onRequest(body, ctx) {
  // Always strip the private snapshot before Magpie sends anything upstream.
  const clean = native.onRequest(body, ctx)
  const marker = body?.[MARKER]
  ctx.state.suite = undefined
  if (!clean || marker?.version !== 1 || !Array.isArray(marker.rules) ||
      typeof marker.requestId !== "string" || ctx.protocol !== "responses" ||
      ctx.options?.off === true || native.compactionRequest(clean, ctx)) return clean
  ctx.state.suite = { rules: marker.rules }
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

function nativeContext(ctx) {
  const suite = ctx.state?.suite
  if (!suite) return
  const rule = activeRule(suite, ctx.provider?.id)
  if (rule?.mode !== "native") return
  return {
    ...ctx,
    options: {
      providers: [ctx.provider.id], origins: [], turnLimit: rule.turnLimit,
      modelItemLimit: rule.modelItemLimit, signalTokens: SIGNAL_TOKENS,
    },
  }
}

export function onEvent(event, ctx) {
  const selected = nativeContext(ctx)
  if (selected) return native.onEvent(event, selected)
}

export function onResponse(body, ctx) {
  const selected = nativeContext(ctx)
  if (selected) return native.onResponse(body, selected)
}

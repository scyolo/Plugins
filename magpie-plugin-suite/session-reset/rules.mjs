import { SITES } from "../providers/sites.mjs"

export const MARKER = "__magpie_turn_limit"
export const SIGNAL_TOKENS = 1_000_000_000
const MODES = ["archive", "native", "off"]
const BUNDLED = Object.values(SITES).map(site => site.id)

export function providerId(value) {
  if (typeof value !== "string") return ""
  const id = value.trim().toLowerCase().replace(/^magpie:/, "")
  return id !== "group" && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(id) ? id : ""
}

export function matchProviderId(value) {
  if (typeof value !== "string") return ""
  return providerId(value.trim().replace(/#[a-z0-9._-]+$/i, ""))
}

function integer(value, field, low, high) {
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new TypeError(`${field} 必须为 ${low} 至 ${high} 的整数`)
  }
  return value
}

function ruleFor(entry) {
  const id = providerId(entry?.providerId)
  if (!id) throw new TypeError("供应商 ID 无效")
  // Compatibility with magpie-session-reset 0.6 rules. An explicit mode wins.
  const { mode = entry.enabled === false ? "off" : "archive", maxModelTurns = 80,
    keepRecentModelTurns = 24, dropReasoning = true, turnLimit = 95, modelItemLimit = 95 } = entry
  if (!MODES.includes(mode)) throw new TypeError("未知会话模式")
  if (typeof dropReasoning !== "boolean") throw new TypeError("dropReasoning 必须为布尔值")
  return {
    providerId: id, mode,
    maxModelTurns: integer(maxModelTurns, "maxModelTurns", 2, 95),
    keepRecentModelTurns: integer(keepRecentModelTurns, "keepRecentModelTurns", 1, maxModelTurns - 1),
    dropReasoning,
    turnLimit: integer(turnLimit, "turnLimit", 1, 1000),
    modelItemLimit: integer(modelItemLimit, "modelItemLimit", 0, 1000),
  }
}

export function normalizeRules({ rules = [], diagnostics = false } = {}) {
  if (typeof diagnostics !== "boolean") throw new TypeError("diagnostics 必须为布尔值")
  if (!Array.isArray(rules) || rules.length > 256) throw new TypeError("会话规则须为最多 256 条的数组")
  const overrides = new Map()
  for (const entry of rules) {
    const rule = ruleFor(entry)
    if (overrides.has(rule.providerId)) throw new TypeError("每个供应商只能配置一条规则")
    overrides.set(rule.providerId, rule)
  }
  for (const id of BUNDLED) {
    if (!overrides.has(id)) overrides.set(id, ruleFor({ providerId: id }))
  }
  if (overrides.size > 256) throw new TypeError("含内置网关最多支持 256 条会话规则")
  return { rules: [...overrides.values()], diagnostics }
}

export function activeRule(config, provider) {
  const id = matchProviderId(provider)
  return config.rules.find(rule => rule.providerId === id && rule.mode !== "off")
}

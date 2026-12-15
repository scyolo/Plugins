import { randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { normalizeRules, providerId } from "./rules.mjs"

// Magpie loads the page and its request hooks into the same Bun module graph.
// Use its actual profile directory, including in portable installations.
let configuredDir
export function configureSuiteDir(directory) {
  configuredDir = process.env.MAGPIE_SUITE_DATA_DIR
    ? resolve(process.env.MAGPIE_SUITE_DATA_DIR)
    : resolve(directory, "magpie-suite")
  return configuredDir
}

export function suiteDir() {
  if (configuredDir) return configuredDir
  if (process.env.MAGPIE_SUITE_DATA_DIR) return resolve(process.env.MAGPIE_SUITE_DATA_DIR)
  throw new Error("Magpie data directory unavailable")
}

function atomicWrite(file, value) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx" })
    renameSync(temp, file)
  } finally {
    try { unlinkSync(temp) } catch { /* renamed or absent */ }
  }
}

export function readRules(dataDir, options = {}) {
  let source
  try {
    source = JSON.parse(readFileSync(join(dataDir, "session", "rules.json"), "utf8"))
  } catch (error) {
    if (error.code === "ENOENT") return normalizeRules(options)
    if (error instanceof SyntaxError) throw new TypeError("会话配置文件损坏，请重新保存规则")
    throw error
  }
  if (!Array.isArray(source?.rules)) throw new TypeError("会话配置缺少 rules")
  return normalizeRules(source)
}

export function writeRules(dataDir, config) {
  if (!Array.isArray(config?.rules)) throw new TypeError("请提供会话规则数组 rules")
  const next = normalizeRules(config)
  atomicWrite(join(dataDir, "session", "rules.json"), next)
  return next
}

const MAX_EVENTS = 1000
const EVENT_ID = /^\d{13}-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const KINDS = ["archive", "native", "skipped", "error", "diagnostic"]
const CODES = new Set([
  "archived", "cleaned", "below_threshold", "opaque_history", "history_reference_not_portable",
  "history_archive_nested", "history_not_portable", "history_boundary_unavailable", "archive_failed",
  "counter_unavailable", "window_unknown", "native_signal", "upstream_error", "request_incomplete",
  "context_length_exceeded", "session_turn_limit_exceeded",
])
const metrics = ["epoch", "modelTurnsBefore", "modelTurnsAfter", "userTurnsBefore", "userTurnsAfter",
  "archivedItems", "modelItemsSentBefore", "modelItemsSentAfter", "archiveMessagesAfter", "reasoningItems",
  "durationMs", "attempts", "turnLimit", "modelItemLimit", "maxModelTurns", "keepRecentModelTurns"]

const validCount = value => Number.isSafeInteger(value) && value >= 0
const count = value => validCount(value) ? value : 0

// Project an explicit schema on both writes and reads. Keep prompts, model names,
// URLs, identities, keys and raw upstream error text out of the event API.
function eventData(id, entry) {
  const provider = providerId(entry?.provider)
  if (!provider || !KINDS.includes(entry.kind) || !["archive", "native"].includes(entry.mode)) {
    throw new TypeError("会话事件无效")
  }
  const event = {
    id,
    time: new Date(Number(id.slice(0, 13))).toISOString(),
    kind: entry.kind,
    status: entry.status === "completed" ? "completed" : "failed",
    provider,
    mode: entry.mode,
    code: CODES.has(entry.code) ? entry.code : "",
    estimated: entry.estimated === true,
    cacheKeyRotated: entry.cacheKeyRotated === true,
    usage: {},
  }
  for (const name of metrics) event[name] = count(entry[name])
  // Older records only measured the request as sent, before expanding history.
  if (validCount(entry.modelItemsForThreshold)) event.modelItemsForThreshold = entry.modelItemsForThreshold
  for (const name of ["input", "cached", "output", "reasoning"]) event.usage[name] = count(entry.usage?.[name])
  return event
}

const eventsPath = dataDir => join(dataDir, "session", "events")

function eventFiles(dataDir) {
  try {
    return readdirSync(eventsPath(dataDir), { withFileTypes: true })
      .filter(file => file.isFile() && file.name.endsWith(".json") && EVENT_ID.test(file.name.slice(0, -5)))
      .map(file => file.name).sort().reverse()
  } catch (error) {
    if (error.code === "ENOENT") return []
    throw error
  }
}

function removeFile(file) {
  try {
    unlinkSync(file)
    return 1
  } catch (error) {
    if (error.code === "ENOENT") return 0
    throw error
  }
}

// Each response owns one immutable file. A writer and a filtered deletion never
// overwrite one another, even when Magpie has two Bun processes during reload.
export function appendEvent(dataDir, entry) {
  const id = `${Date.now()}-${randomUUID()}`
  const event = eventData(id, entry)
  const dir = eventsPath(dataDir)
  atomicWrite(join(dir, `${id}.json`), event)
  for (const file of eventFiles(dataDir).slice(MAX_EVENTS)) removeFile(join(dir, file))
  return event
}

function events(dataDir) {
  const list = []
  for (const file of eventFiles(dataDir)) {
    try {
      const entry = JSON.parse(readFileSync(join(eventsPath(dataDir), file), "utf8"))
      list.push(eventData(file.slice(0, -5), entry))
    } catch (error) {
      // Concurrent deletion or a malformed local record must not hide other entries.
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError || error instanceof TypeError)) throw error
    }
  }
  return list
}

function filterBy({ provider = "", kind = "all" } = {}) {
  const id = providerId(provider)
  if (provider !== "" && !id) throw new TypeError("供应商筛选条件无效")
  if (kind !== "all" && !KINDS.includes(kind)) throw new TypeError("事件类型无效")
  return event => (!id || event.provider === id) && (kind === "all" || event.kind === kind)
}

// Poll directory metadata while the log is visible. Only read detailed rows
// after a creation/deletion or an explicit refresh.
function eventRevision(dataDir) {
  try {
    return String(statSync(eventsPath(dataDir), { bigint: true }).mtimeNs)
  } catch (error) {
    if (error.code === "ENOENT") return "empty"
    throw error
  }
}

export function queryEvents(dataDir, query = {}) {
  const matches = filterBy(query)
  const revision = eventRevision(dataDir)
  if (query.since === revision) return { unchanged: true }
  const all = events(dataDir)
  const counts = { all: all.length, archive: 0, native: 0, skipped: 0, error: 0, diagnostic: 0 }
  const providers = new Set()
  for (const event of all) {
    counts[event.kind]++
    providers.add(event.provider)
  }
  const filtered = all.filter(matches)
  // The same history may be packed again on subsequent requests. Count
  // completed requests here and keep archived item counts on individual rows.
  const summary = { archivedRequests: 0, nativeSignals: 0, failedRequests: 0 }
  for (const event of filtered) {
    if (event.status === "failed") summary.failedRequests++
    else if (event.kind === "archive" && (event.code === "archived" || (!event.code && event.archivedItems > 0))) summary.archivedRequests++
    else if (event.kind === "native") summary.nativeSignals++
  }
  const pageSize = Math.min(100, Math.max(1, parseInt(query.pageSize, 10) || 15))
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const page = Math.max(1, Math.min(totalPages, parseInt(query.page, 10) || 1))
  const items = filtered.slice((page - 1) * pageSize, page * pageSize)
  return { items, total: filtered.length, page, pageSize, totalPages, providers: [...providers].sort(), counts, summary, revision }
}

export function deleteEvent(dataDir, id) {
  if (typeof id !== "string" || !EVENT_ID.test(id)) throw new TypeError("事件 ID 无效")
  return { deleted: removeFile(join(eventsPath(dataDir), `${id}.json`)) }
}

export function clearEvents(dataDir, query) {
  const matches = filterBy(query)
  let deleted = 0
  for (const event of events(dataDir)) {
    if (matches(event)) deleted += deleteEvent(dataDir, event.id).deleted
  }
  return { deleted }
}

import test from "node:test"
import assert from "node:assert/strict"
import { join, basename, dirname } from "node:path"
import { tmpdir } from "node:os"
import { mkdtempSync, realpathSync, rmSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import * as hooks from "../hooks.mjs"
import * as middleware from "../middleware.mjs"
import { MARKER, SIGNAL_TOKENS } from "../rules.mjs"
import {
  configureSuiteDir, readRules, writeRules, queryEvents, appendEvent, clearEvents, deleteEvent,
} from "../store.mjs"

function fixture(t) {
  const base = realpathSync(tmpdir())
  const root = mkdtempSync(join(base, "magpie-session-test-"))
  const old = process.env.MAGPIE_SUITE_DATA_DIR
  delete process.env.MAGPIE_SUITE_DATA_DIR
  t.after(() => {
    if (old === undefined) delete process.env.MAGPIE_SUITE_DATA_DIR
    else process.env.MAGPIE_SUITE_DATA_DIR = old
    const resolved = realpathSync(root)
    assert.equal(dirname(resolved), base)
    assert.ok(basename(resolved).startsWith("magpie-session-test-"))
    rmSync(resolved, { recursive: true, force: true })
  })
  return configureSuiteDir(root)
}

function request(turns, extra = {}) {
  const input = []
  for (let i = 0; i < turns; i++) {
    input.push({ role: "user", content: `private user ${i}` }, { role: "assistant", content: `private assistant ${i}` })
  }
  return { model: "xingchi/private-model", store: true, input, ...extra }
}

const reply = { status: "completed", usage: { input_tokens: 20, output_tokens: 3, total_tokens: 23, input_tokens_details: { cached_tokens: 2 } } }

async function start(body, options = {}) {
  const common = { path: "/v1/responses", protocol: "responses", options }
  const ctx = { ...common, state: {}, success: true }
  ctx.request = (await hooks.onRequest(body, ctx)) ?? body
  const middle = { ...common, state: {}, status: 200 }
  const clean = middleware.onRequest(structuredClone(ctx.request), middle) ?? ctx.request
  assert.equal(Object.hasOwn(clean, MARKER), false)
  function route(id) {
    middle.provider = { id }
    return middleware.onProvider(clean, middle) ?? clean
  }
  return { ctx, middle, route }
}

test("nine explicit defaults, legacy enabled field, user overrides and immediate rule reload", async t => {
  const dir = fixture(t)
  const defaults = readRules(dir)
  assert.equal(defaults.rules.length, 9)
  assert.ok(defaults.rules.every(rule => rule.mode === "archive" && rule.maxModelTurns === 80 && rule.keepRecentModelTurns === 24 && rule.dropReasoning))
  const body = request(81)
  const previous = await start(body)
  writeRules(dir, { rules: [{ providerId: "magpie:XINGCHI", enabled: false }, { providerId: "test", enabled: true }] })
  const current = await start(body)
  assert.deepEqual(current.route("xingchi"), body)
  assert.ok(previous.route("xingchi").input.length < body.input.length)
  assert.ok(current.route("test").input.length < body.input.length)
  assert.deepEqual(current.route("test.example"), body)
  assert.deepEqual(current.route("group"), body)
  assert.deepEqual(current.route("test"), current.route("test"))
})

test("validation is atomic and rejects ambiguous or out-of-range rules", t => {
  const dir = fixture(t)
  const saved = writeRules(dir, { rules: [{ providerId: "xingchi", mode: "off" }] })
  for (const patch of [{ providerId: "group" }, { providerId: "../relative" }, { mode: "active" },
    { maxModelTurns: 1 }, { maxModelTurns: 96 }, { keepRecentModelTurns: 80 }, { turnLimit: 0 },
    { dropReasoning: 1 }, { modelItemLimit: -1 }, { modelItemLimit: "123" }]) {
    assert.throws(() => writeRules(dir, { rules: [{ providerId: "xingchi", ...patch }] }), TypeError)
  }
  assert.throws(() => writeRules(dir, { rules: [{ providerId: "XINGCHI" }, { providerId: "xingchi" }] }), TypeError)
  assert.deepEqual(readRules(dir), saved)
  assert.deepEqual(readdirSync(join(dir, "session")), ["rules.json"])
})

test("archive at 80 retains the latest 24 exchanges, stable epoch and full tool output", async t => {
  const dir = fixture(t)
  const short = request(79, { include: ["reasoning.encrypted_content"] })
  assert.deepEqual((await start(short)).route("xingchi"), short)
  const body = request(80, { prompt_cache_key: "fixture" })
  const { ctx, route } = await start(body)
  const out = route("xingchi")
  assert.equal(out.store, false)
  assert.equal(out.prompt_cache_key, "fixture-e1")
  assert.deepEqual(out.input.slice(-48), body.input.slice(-48))
  const archive = JSON.parse(out.input[1].content[0].text.split("\n")[1])
  assert.equal(archive.format, "magpie-session-reset/history-v5")
  assert.deepEqual(archive.items, body.input.slice(0, 112))
  const next = (await start(request(99))).route("xingchi")
  assert.deepEqual(next.input[1], out.input[1])
  const tool = request(81)
  const longOutput = "private".repeat(10000)
  tool.input.splice(3, 0, { type: "function_call", call_id: "tool", arguments: "{}", name: "example" },
    { type: "function_call_output", call_id: "tool", output: longOutput })
  assert.ok((await start(tool)).route("xingchi").input[1].content[0].text.includes(longOutput))
  hooks.onResponse(reply, ctx)
  hooks.onResponse(reply, ctx)
  const events = queryEvents(dir)
  assert.equal(events.total, 1)
  assert.equal(events.items[0].archivedItems, 112)
  assert.equal(events.items[0].estimated, true)
  assert.deepEqual(events.items[0].usage, { input: 20, output: 3, cached: 2, reasoning: 0 })
  assert.doesNotMatch(JSON.stringify(events), /private|fixture/)
})

test("repacked history records expanded counts for both archive thresholds", async t => {
  const dir = fixture(t)
  const archived = (await start(request(80))).route("xingchi")
  const { ctx } = await start(archived)
  hooks.onResponse(reply, ctx)
  const [event] = queryEvents(dir).items
  assert.equal(event.modelItemsSentBefore, 25)
  assert.equal(event.modelItemsForThreshold, 80)
  assert.equal(event.userTurnsBefore, 80)
})

test("opaque history, unresolved references, compaction, prewarm and memory stay intact", async t => {
  fixture(t)
  for (const extra of [{ previous_response_id: "other" }, { conversation_id: "conv" },
    { conversation: { id: "conv" } }, { metadata: { request_kind: "memory" } },
    { client_metadata: { request_kind: "prewarm" } }, { metadata: { compaction: {} } }]) {
    const body = request(102, extra)
    assert.deepEqual((await start(body)).route("xingchi"), body)
  }
  const body = request(101)
  body.input.push({ type: "item_reference", id: "remote" })
  assert.deepEqual((await start(body)).route("xingchi"), body)
  body.input.pop()
  body.input.push({ role: "user", content: "You are performing a CONTEXT CHECKPOINT COMPACTION." })
  assert.deepEqual((await start(body)).route("xingchi"), body)
  assert.equal(await hooks.onRequest(request(81), { protocol: "responses", path: "/v1/responses/compact" }), undefined)
  assert.equal(await hooks.onRequest(request(81), { protocol: "chat" }), undefined)
})

test("mixed routing chooses the actual provider and native SSE preserves real input and output", async t => {
  const dir = fixture(t)
  writeRules(dir, { rules: [{ providerId: "native-site", mode: "native", turnLimit: 3 }] })
  const body = request(83, { model: "group/test", client_metadata: { thread_id: "thread", window_id: "window" } })
  const { middle, route } = await start(body)
  assert.ok(route("xingchi").input.length < body.input.length)
  assert.equal(middleware.onResponse(reply, middle), undefined)
  assert.deepEqual(route("native-site"), body)
  const modified = middleware.onResponse(reply, middle)
  assert.deepEqual(modified.usage, { ...reply.usage, total_tokens: SIGNAL_TOKENS })
  assert.deepEqual(middleware.onEvent({ type: "response.completed", response: reply }, middle).response, modified)
  const error = { error: { code: "session_turn_limit_exceeded" } }
  assert.equal(middleware.onResponse(error, middle).error.code, "context_length_exceeded")
  assert.equal(middleware.onResponse({ error: { code: "billing_error" } }, middle), undefined)
  assert.deepEqual(route("unlisted"), body)
  assert.equal(middleware.onResponse(error, middle), undefined)
})

test("native counters separate public models, reinitialize each request, log fixed error codes", async t => {
  const dir = fixture(t)
  writeRules(dir, { rules: [{ providerId: "xingchi", mode: "native", turnLimit: 2, modelItemLimit: 0 }] })
  const base = { client_metadata: { thread_id: "thread", window_id: "window" }, [MARKER]: { attempts: 90 } }
  const noWindow = await start(request(99, { client_metadata: { thread_id: "thread" } }))
  assert.equal(noWindow.ctx.request[MARKER].attempts, undefined)
  noWindow.route("xingchi")
  assert.equal(middleware.onResponse(reply, noWindow.middle), undefined)
  const aborted = { protocol: "responses", signal: AbortSignal.abort(), state: {} }
  assert.equal(await hooks.onRequest(request(0, { client_metadata: base.client_metadata }), aborted), undefined)
  const one = await start(request(0, base))
  const other = await start(request(0, { ...base, model: "xingchi/other" }))
  const two = await start(request(0, base))
  assert.equal(one.ctx.request[MARKER].attempts, 1)
  assert.equal(other.ctx.request[MARKER].attempts, 1)
  assert.equal(two.ctx.request[MARKER].attempts, 2)
  two.route("xingchi")
  hooks.onResponse(middleware.onResponse(reply, two.middle), two.ctx)
  hooks.onResponse({ error: { code: "private", message: "private" } }, one.ctx)
  const events = queryEvents(dir)
  assert.equal(events.counts.native, 1)
  assert.equal(events.counts.error, 1)
  assert.doesNotMatch(JSON.stringify(events), /private|thread|window/)
})

test("event pagination, strict IDs, filtered removal and key-free file schema", t => {
  const dir = fixture(t)
  const entry = { provider: "xingchi", mode: "archive", kind: "archive", status: "completed", key: "private" }
  const saved = appendEvent(dir, entry)
  appendEvent(dir, { ...entry, provider: "agi", kind: "skipped", code: "private" })
  appendEvent(dir, { ...entry, provider: "agi" })
  const folder = join(dir, "session", "events")
  for (const name of readdirSync(folder)) assert.doesNotMatch(readFileSync(join(folder, name), "utf8"), /private/)
  const results = queryEvents(dir, { pageSize: 1, provider: "AGI", page: 10 })
  assert.equal(results.totalPages, 2)
  assert.equal(results.page, 2)
  assert.equal(results.items.length, 1)
  assert.equal(results.counts.all, 3)
  assert.throws(() => deleteEvent(dir, "../rules"), TypeError)
  assert.throws(() => clearEvents(dir, { provider: "../" }), TypeError)
  assert.equal(clearEvents(dir, { provider: "agi", kind: "skipped" }).deleted, 1)
  assert.equal(deleteEvent(dir, saved.id).deleted, 1)
  assert.equal(deleteEvent(dir, saved.id).deleted, 0)
  assert.equal(queryEvents(dir).total, 1)
})

test("event retention is capped and ignores unrelated files", t => {
  const dir = fixture(t)
  const entry = { provider: "xingchi", mode: "archive", kind: "archive", status: "completed" }
  appendEvent(dir, entry)
  const folder = join(dir, "session", "events")
  writeFileSync(join(folder, "other.json"), "{}")
  for (let i = 0; i < 1000; i++) {
    writeFileSync(join(folder, `${1_600_000_000_000 + i}-${randomUUID()}.json`), JSON.stringify(entry))
  }
  appendEvent(dir, entry)
  const files = readdirSync(folder)
  assert.equal(files.length, 1001)
  assert.ok(files.includes("other.json"))
})

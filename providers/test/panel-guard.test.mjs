import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { ChatflowsAIPlugin, OmniAIPlugin, XingchiPlugin } from "../index.mjs"

const panelToken = "fixture-panel"
const legacy = async () => ({ type: "api", key: "fixture-model", metadata: { site: "xingchi", panelToken } })
const available = { claimed_today: false }
const now = Date.UTC(2026, 0, 10, 4)

function sandbox(t, respond) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), "magpie-panel-test-"))
  const previous = process.env.MAGPIE_SUITE_DATA_DIR
  process.env.MAGPIE_SUITE_DATA_DIR = directory
  t.after(() => {
    if (previous === undefined) delete process.env.MAGPIE_SUITE_DATA_DIR
    else process.env.MAGPIE_SUITE_DATA_DIR = previous
    assert.equal(realpathSync(directory), directory)
    rmSync(directory, { recursive: true })
  })
  const calls = []
  const clock = t.mock.method(Date, "now", () => now)
  t.mock.method(globalThis, "fetch", async (url, { method }) => {
    const { pathname, hostname } = new URL(url)
    calls.push(`${method} ${pathname}`)
    return respond(pathname, method, hostname)
  })
  return { input: { directory, magpie: { cardActions: true, checkinActionRequired: true } }, calls, clock }
}

// A fresh process shares only the isolated data directory, never the parent's in-memory guards.
function restart(input, account) {
  const script = `
    import { readFileSync } from "node:fs"
    const { input, account, now } = JSON.parse(readFileSync(0, "utf8"))
    Date.now = () => now
    let calls = 0
    globalThis.fetch = async () => {
      calls++
      return Response.json({ claimed_today: false })
    }
    const { XingchiPlugin } = await import(process.argv[1])
    const { auth } = XingchiPlugin(input)
    const result = await auth.checkin(async () => account)
    console.log(JSON.stringify({ calls, outcome: result.outcome, until: result.until }))
  `
  const args = ["--input-type=module", "--eval", script, new URL("../index.mjs", import.meta.url).href]
  return JSON.parse(execFileSync(process.execPath, args, {
    cwd: input.directory, windowsHide: true, timeout: 10_000,
    input: JSON.stringify({ input, account, now }),
    env: { MAGPIE_SUITE_DATA_DIR: input.directory, SystemRoot: process.env.SystemRoot },
  }))
}

for (const [name, payload] of [
  ["outer CAPTCHA", { code: 0, captcha_required: true, data: available }],
  ["outer manual action", { action_required: true, data: available }],
  ["nested error", { code: 0, data: { ...available, success: false } }],
  ["nested rate limit", { code: 0, data: { ...available, code: 429 } }],
]) {
  test(`${name} overrides an apparently available check-in`, async t => {
    const { input, calls } = sandbox(t, () => Response.json(payload))
    const result = await XingchiPlugin(input).auth.checkin(legacy)
    assert.deepEqual(calls, ["GET /api/v1/user/checkin"])
    assert.ok(["captcha", "action_required", "inactive", "failed"].includes(result.outcome))
  })
}

test("legacy and panel-only accounts using the same token submit once across hosts and restarts", async t => {
  const { input, calls } = sandbox(t, (path, method) => {
    if (path === "/api/v1/auth/me") return Response.json({ data: { id: 21 } })
    return Response.json(method === "POST" ? { amount: 5 } : available)
  })
  const { auth } = XingchiPlugin(input)
  const login = await auth.methods[2].authorize({ panelToken })
  assert.equal(login.type, "success")
  const panel = { type: "api", key: login.key, metadata: login.metadata }
  const results = await Promise.all([auth.checkin(legacy), XingchiPlugin(input).auth.checkin(async () => panel)])
  assert.equal(calls.filter(call => call.startsWith("POST")).length, 1)
  assert.ok(results.some(result => result.outcome === "claimed"))
  for (const account of [await legacy(), panel]) {
    const after = restart(input, account)
    assert.equal(after.calls, 0)
    assert.ok(["done", "action_required"].includes(after.outcome))
  }
})

test("a quota 429 pauses this site across card refreshes and restarts while other sites still work", async t => {
  const { input, calls } = sandbox(t, (path, method, hostname) => {
    if (hostname === "sub.omniai.cc") return Response.json({ checked_in: true })
    if (path === "/v1/usage") return new Response(null, { status: 429, headers: { "Retry-After": "3600" } })
    return Response.json(available)
  })
  const card = await XingchiPlugin(input).auth.usage(legacy)
  assert.ok(!card.actions?.some(action => action.id === "checkin"))
  await XingchiPlugin(input).auth.usage(legacy)
  assert.deepEqual(calls, ["GET /v1/usage"])
  const another = await legacy()
  another.metadata.panelToken = "fixture-other-panel"
  const after = restart(input, another)
  assert.equal(after.calls, 0)
  assert.ok(["inactive", "action_required"].includes(after.outcome))
  assert.ok(after.until >= now + 3_600_000)
  const other = async () => ({ type: "api", key: "fixture-model", metadata: { site: "omniai", panelToken } })
  assert.equal((await OmniAIPlugin(input).auth.checkin(other)).outcome, "done")
  assert.deepEqual(calls, ["GET /v1/usage", "GET /api/checkin/status"])
})

test("a verification challenge pauses the same panel across instances and a fresh process", async t => {
  const { input, calls } = sandbox(t, () => Response.json({ captcha_required: true }))
  assert.equal((await XingchiPlugin(input).auth.checkin(legacy)).outcome, "captcha")
  const second = await XingchiPlugin(input).auth.checkin(legacy)
  assert.deepEqual(calls, ["GET /api/v1/user/checkin"])
  assert.ok(["captcha", "action_required"].includes(second.outcome))
  const after = restart(input, await legacy())
  assert.equal(after.calls, 0)
  assert.ok(["captcha", "action_required"].includes(after.outcome))
})

test("a lost POST response blocks another claim after restart and panel token rotation", async t => {
  const { input, calls } = sandbox(t, (path, method) => {
    if (path.endsWith("/auth/me")) return Response.json({ id: 42 })
    if (method === "POST") throw new Error("fixture connection lost")
    return Response.json(available)
  })
  const { auth } = XingchiPlugin(input)
  const original = await auth.methods[2].authorize({ panelToken })
  const outcome = await auth.checkin(async () => original)
  assert.equal(outcome.outcome, "action_required")
  assert.match(outcome.message, /待确认/)
  const renewed = await auth.methods[2].authorize({ panelToken: "fixture-renewed" })
  const after = restart(input, renewed)
  assert.deepEqual(after, { calls: 0, outcome: "action_required" })
  assert.equal(calls.filter(call => call.startsWith("POST")).length, 1)
  const dir = join(input.directory, "checkins", "xingchi")
  for (const file of readdirSync(dir)) {
    assert.match(file, /^[a-f0-9]{64}-\d+$/)
    assert.equal(readFileSync(join(dir, file), "utf8"), "pending")
  }
})

test("ChatflowsAI rechecks after Beijing noon and discards a pre-reset status", async t => {
  const { input, calls, clock } = sandbox(t, (_, method) => {
    if (method === "POST") return Response.json({ amount: 4 })
    if (calls.length === 1) clock.mock.mockImplementation(() => now)
    return Response.json({ checked_in: false, can_checkin: true })
  })
  const account = async () => ({ key: "fixture-model", metadata: { site: "chatflowsai", panelToken } })
  const { auth } = ChatflowsAIPlugin(input)
  clock.mock.mockImplementation(() => now - 1)
  assert.equal((await auth.checkin(account)).outcome, "action_required")
  assert.deepEqual(calls, ["GET /api/checkin/status"])
  assert.equal((await auth.checkin(account)).outcome, "claimed")
  clock.mock.mockImplementation(() => now + 86_400_000 - 1)
  assert.equal((await auth.checkin(account)).outcome, "done")
  clock.mock.mockImplementation(() => now + 86_400_000)
  assert.equal((await auth.checkin(account)).outcome, "claimed")
  assert.equal(calls.filter(call => call.startsWith("POST")).length, 2)
})

test("an HTTP Retry-After date blocks quota and check-in until the stated time", async t => {
  const until = now + 3_600_000
  const { input, calls, clock } = sandbox(t, () => calls.length === 1
    ? new Response(null, { status: 429, headers: { "retry-after": new Date(until).toUTCString() } })
    : Response.json({ claimed_today: true }))
  const { auth } = XingchiPlugin(input)
  assert.equal((await auth.checkin(legacy)).until, until)
  clock.mock.mockImplementation(() => until - 1)
  await auth.usage(legacy)
  assert.equal(calls.length, 1)
  clock.mock.mockImplementation(() => until)
  assert.equal((await auth.checkin(legacy)).outcome, "done")
  assert.equal(calls.length, 2)
})

import test from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import {
  AGIPlugin,
  ApifuliPlugin,
  ApikeyCasaPlugin,
  ChatflowsAIPlugin,
  KeyRuoPlugin,
  OmniAIPlugin,
  OpenMindsPlugin,
  QingxiangPlugin,
  XingchiPlugin,
} from "../index.mjs"
import { SITES } from "../sites.mjs"

const pluginFactories = [
  [XingchiPlugin, "xingchi"],
  [ChatflowsAIPlugin, "chatflowsai"],
  [OmniAIPlugin, "omniai"],
  [ApifuliPlugin, "apifuli"],
  [ApikeyCasaPlugin, "apikey-casa"],
  [QingxiangPlugin, "qingxiang"],
  [OpenMindsPlugin, "openminds"],
  [AGIPlugin, "agi"],
  [KeyRuoPlugin, "keyruo"],
]

const json = (value, status = 200) => Response.json(value, { status })

async function withFetch(fake, run) {
  const original = globalThis.fetch
  globalThis.fetch = fake
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

test("each gateway exports its fixed provider and HTTPS model endpoint", async () => {
  for (const [factory, id] of pluginFactories) {
    const plugin = factory({}, {})
    const config = { provider: {} }
    await plugin.config(config)
    assert.equal(plugin.auth.provider, id)
    assert.equal(config.provider[id].api, Object.values(SITES).find(site => site.id === id).baseUrl)
    assert.equal(new URL(config.provider[id].api).protocol, "https:")
  }
})

test("AGI and KEY RUO have API-key login and quota but no check-in API", async () => {
  for (const [factory, id] of [[AGIPlugin, "agi"], [KeyRuoPlugin, "keyruo"]]) {
    const plugin = factory({}, {})
    assert.equal(plugin.auth.checkin, undefined)
    assert.equal(plugin.auth.methods.length, 2)
    const config = { provider: {} }
    await plugin.config(config)
    const key = "test-api-key"
    await withFetch(async (url, init) => {
      assert.equal(String(url), `${SITES[id].baseUrl}/usage`)
      assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${key}`)
      return json({ balance: 23, unit: "USD", usage: { today: { requests: 4, total_tokens: 900, actual_cost: 2 } } })
    }, async () => {
      const usage = await plugin.auth.usage(async () => ({ type: "api", key }))
      assert.equal(usage.balance, "23.00 USD")
      assert.equal(usage.windows.find((item) => item.name === "今日消费")?.display, "2.00 USD · 4 次请求 · 900 tokens")
    })
  }
})

test("AGI and KEY RUO read panel statistics and balance when gateway usage rejects", async () => {
  for (const [factory, id] of [[AGIPlugin, "agi"], [KeyRuoPlugin, "keyruo"]]) {
    const plugin = factory({}, {})
    let auth
    await withFetch(async (url) => {
      const target = new URL(url)
      assert.equal(target.origin, SITES[id].panelSite)
      if (target.pathname === "/api/v1/auth/me") return json({ code: 0, data: { id: 7 } })
      if (target.pathname === "/v1/usage") return json({ message: "usage unavailable" }, 403)
      if (target.pathname === "/api/v1/usage/dashboard/stats") return json({ total_actual_cost: 8, today_actual_cost: 3, today_requests: 6, today_tokens: 1200 })
      if (target.pathname === "/api/v1/user/profile") return json({ balance: 29.5 })
      throw new Error(`Unexpected ${target.pathname}`)
    }, async () => {
      auth = await plugin.auth.methods[1].authorize({ apiKey: "test-api-key", panelToken: "test-panel-token" })
      assert.equal(auth.type, "success")
      const usage = await plugin.auth.usage(async () => auth)
      assert.equal(usage.balance, "29.50 USD")
      assert.equal(usage.error, undefined)
      assert.equal(usage.windows.find((item) => item.name === "今日消费")?.display, "3.00 USD · 6 次请求 · 1200 tokens")
      assert.equal(usage.windows.find((item) => item.name === "累计消费")?.display, "8.00 USD")
    })
  }
})

test("panel token login is explicit and validates against the fixed vendor origin", async () => {
  const apiKey = randomUUID()
  const panelToken = randomUUID()
  const plugin = ChatflowsAIPlugin({}, {})
  const method = plugin.auth.methods[1]
  await withFetch(async (url, init) => {
    assert.equal(String(url), "https://ai.chatflowsai.com/api/v1/auth/me")
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${panelToken}`)
    return json({ email: "person@example.test" })
  }, async () => {
    const result = await method.authorize({ apiKey, panelToken })
    assert.equal(result.type, "success")
    assert.equal(result.key, apiKey)
    assert.equal(result.accountId, "person@example.test")
    assert.equal(result.metadata.panelToken, panelToken)
  })

  await withFetch(async () => json({ error: "unauthorized" }, 401), async () => {
    const result = await method.authorize({ apiKey, panelToken: "expired" })
    assert.equal(result.type, "failed")
  })
})

test("provider models use the fixed API endpoint and return current models", async () => {
  const plugin = AGIPlugin({}, {})
  const result = await withFetch(async (url, init) => {
    assert.equal(String(url), "https://api.duduplus.cv/v1/models")
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer api-key")
    return json({ data: [{ id: "custom-model", display_name: "Custom" }] })
  }, () => plugin.provider.models({ models: {} }, { auth: { key: "api-key" } }))
  assert.equal(result["custom-model"].name, "Custom")
  assert.equal(result["custom-model"].api.url, "https://api.duduplus.cv/v1")
})

test("provider fetch rejects another origin without leaking the saved key", async () => {
  const plugin = AGIPlugin({}, {})
  const loader = await plugin.auth.loader(async () => ({ key: "api-key" }))
  await assert.rejects(loader.fetch("https://other.invalid/v1/responses", {}), /固定 HTTPS 来源/)
})

test("check-in maps available, already claimed, expired and missing panel states", async () => {
  const plugin = OpenMindsPlugin({}, {})
  const auth = { key: randomUUID(), metadata: { panelToken: randomUUID() } }
  await withFetch(async (url, init) => {
    const target = new URL(url)
    if (target.pathname === "/claim/api/status") return json({ enabled: true, claimed_today: false, available: 8 })
    assert.equal(target.pathname, "/claim/api/daily")
    assert.equal(init.method, "POST")
    return json({ amount: 8 })
  }, async () => {
    const result = await plugin.auth.checkin(async () => auth)
    assert.equal(result.outcome, "claimed")
    assert.equal(result.credit, 8)
  })

  let posts = 0
  await withFetch(async (url, init) => {
    const target = new URL(url)
    if (target.pathname === "/claim/api/status") return json({ enabled: true, claimed_today: true, available: 0 })
    if (init.method === "POST") posts += 1
    throw new Error("claim should not be sent twice")
  }, async () => {
    assert.equal((await plugin.auth.checkin(async () => auth)).outcome, "done")
  })
  assert.equal(posts, 0)

  const expired = { key: randomUUID(), metadata: { panelToken: randomUUID() } }
  await withFetch(async () => json({ error: "请先登录" }, 401), async () => {
    const result = await plugin.auth.checkin(async () => expired)
    assert.equal(result.outcome, "failed")
    assert.match(result.message, /过期/)
    assert.notEqual(result.outcome, "done")
  })

  const noPanelToken = { key: "api-key", metadata: {} }
  await withFetch(async () => {
    throw new Error("must not send a request without a panel token")
  }, async () => {
    const result = await plugin.auth.checkin(async () => noPanelToken)
    assert.equal(result.outcome, "ineligible")
  })
})

test("upstream errors preserve throttling status and code without disclosing their bodies", async () => {
  const plugin = OmniAIPlugin({}, {})
  const loader = await plugin.auth.loader(async () => ({ key: "api-key" }))
  const error = Response.json({ error: { message: "rate limited: private-upstream-detail", code: "rate_limit_exceeded" } }, { status: 429, headers: { "retry-after": "12" } })
  await withFetch(async () => error, async () => {
    const response = await loader.fetch("https://sub.omniai.cc/v1/responses", { method: "POST", body: "{}" })
    assert.equal(response.status, 429)
    assert.equal(response.headers.get("retry-after"), "12")
    const payload = await response.json()
    assert.equal(payload.error.code, "rate_limit_exceeded")
    assert.doesNotMatch(payload.error.message, /private-upstream-detail/)
  })
})

const panelAccount = async () => ({ type: "api", key: "fixture-api-key", metadata: { panelToken: "fixture-panel" } })
const checkins = [
  [XingchiPlugin, "api.xingchiapi.com", "/api/v1/user/checkin", "/api/v1/user/checkin", { claimed_today: false }, { amount: 5 }],
  [ChatflowsAIPlugin, "ai.chatflowsai.com", "/api/checkin/status", "/api/checkin", { checked_in: false, can_checkin: true }, { amount: 5, streak: 2 }],
  [OmniAIPlugin, "sub.omniai.cc", "/api/checkin/status", "/api/checkin", { checked_in: false, can_checkin: true }, { amount: 5, streak: 2 }],
  [ApifuliPlugin, "apifuli.com", "/api/v1/redeem/checkin", "/api/v1/redeem/checkin", { checked_in: false }, { reward: 5, consecutive_days: 2 }],
  [ApikeyCasaPlugin, "apikey.casa", "/api/v1/redeem/checkin", "/api/v1/redeem/checkin", { checked_in: false }, { checked_in: true, reward: 5 }],
  [QingxiangPlugin, "gogo.aiqingxiang.xyz", "/api/v1/check-in/status", "/api/v1/check-in", { checked_in_today: false }, { reward_amount: 5, current_streak: 2 }],
  [OpenMindsPlugin, "openminds.one", "/claim/api/status", "/claim/api/daily", { claimed_today: false, available: 5 }, { amount: 5 }],
]

for (const [factory, domain, statusPath, claimPath, state, award] of checkins) {
  test(`${domain} reads status, then makes a single account-scoped claim`, async () => {
    const { auth } = factory({ magpie: { cardActions: true } })
    const calls = []
    await withFetch(async (url, init) => {
      const target = new URL(url)
      calls.push([init.method, target.origin, target.pathname, target.search, init.redirect, new Headers(init.headers).get("authorization")])
      const data = init.method === "POST" ? award : state
      return json(domain === "openminds.one" ? data : { code: 0, data })
    }, async () => {
      const [scheduled, manual] = await Promise.all([
        auth.checkin(panelAccount), auth.action(panelAccount, {}, { id: "checkin" }),
      ])
      assert.equal(scheduled.outcome, "claimed")
      assert.equal(scheduled.credit, 5)
      assert.equal(manual.message, scheduled.message)
      if (award.streak || award.consecutive_days || award.current_streak) assert.equal(scheduled.streak, 2)
    })
    const month = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 7)
    const query = statusPath.includes("redeem") ? `?month=${month}&page=1&page_size=1` : ""
    assert.deepEqual(calls, [
      ["GET", `https://${domain}`, statusPath, query, "error", "Bearer fixture-panel"],
      ["POST", `https://${domain}`, claimPath, "", "error", "Bearer fixture-panel"],
    ])
  })
}

test("quota reads only GETs, keeps real zeros, merges dashboard and API figures once, and offers manual check-in", async () => {
  const { auth } = ChatflowsAIPlugin({ magpie: { cardActions: true } }, { autoCheckin: true })
  const seen = []
  await withFetch(async (url, init) => {
    const { pathname } = new URL(url)
    seen.push([init.method, pathname, new Headers(init.headers).get("authorization")])
    if (pathname === "/v1/usage") return json({ quota: { remaining: 0, limit: 10, used: 10, unit: "CNY" }, usage: { today: { cost: 8 } } })
    if (pathname.endsWith("stats")) return json({ data: { today_actual_cost: 0, today_requests: 0, total_actual_cost: 100 } })
    if (pathname.endsWith("profile")) return json({ data: { balance: 50, dedicated_balance: 3 } })
    return json({ checked_in: false, can_checkin: true })
  }, async () => {
    const usage = await auth.usage(panelAccount)
    assert.equal(usage.balance, "0.00 CNY")
    assert.equal(usage.windows.filter(item => item.name === "今日消费").length, 1)
    assert.equal(usage.windows.find(item => item.name === "今日消费").display, "0.00 CNY · 0 次请求")
    assert.equal(usage.windows.find(item => item.name === "额度").used, 100)
    assert.equal(usage.actions[0].id, "checkin")
  })
  assert.equal(seen.length, 4)
  for (const [method, path, token] of seen) {
    assert.equal(method, "GET")
    assert.equal(token, path === "/v1/usage" ? "Bearer fixture-api-key" : "Bearer fixture-panel")
  }
})

test("check-in handles preconditions and recognizes 401 at POST and HTTP-200 business errors", async () => {
  const available = { claimed_today: false, available: 2 }
  for (const [state, response, expected] of [
    [{ claimed_today: false, available: 0 }, null, "inactive"],
    [{ enabled: false }, null, "inactive"],
    [{ captcha_required: true }, null, "captcha"],
    [{}, null, "failed"],
    [available, json({ error: "请先登录" }, 401), "failed"],
    [available, json({ code: 401, message: "请先登录" }), "failed"],
    [available, json({ code: 500, message: "fixture-panel" }), "failed"],
    [available, new Response("placeholder"), "failed"],
    [available, json({ reason: "CHECKIN_ALREADY_CLAIMED" }, 409), "done"],
    [available, json({ code: 0, data: { already_checked_in: true } }), "done"],
  ]) {
    // Each scenario starts before a claim or a verification challenge.
    const { auth } = OpenMindsPlugin()
    let posts = 0
    const value = await withFetch(async (_, init) => {
      if (init.method === "GET") return json(state)
      posts++
      return response
    }, () => auth.checkin(panelAccount))
    assert.equal(value.outcome, expected)
    assert.equal(posts, response ? 1 : 0)
    assert.doesNotMatch(JSON.stringify(value), /fixture-panel/)
  }
})

test("an aborted status lookup stops before the claim and releases the account scope", async () => {
  const { auth } = OmniAIPlugin()
  const controller = new AbortController()
  const calls = []
  await withFetch(async (_, init) => {
    calls.push(init.method)
    if (calls.length === 1) controller.abort()
    return init.method === "GET" ? json({ checked_in: false, can_checkin: true }) : json({ amount: 4 })
  }, async () => {
    await assert.rejects(auth.checkin(panelAccount, {}, { signal: controller.signal }), { name: "AbortError" })
    assert.equal((await auth.checkin(panelAccount)).outcome, "claimed")
  })
  assert.deepEqual(calls, ["GET", "GET", "POST"])
})

test("provider API retains original body, SSE and cancellation without any model retry", async () => {
  const { auth } = XingchiPlugin()
  const loader = await auth.loader(panelAccount)
  const stream = new Response("event: response.completed\ndata: {}\n\n", { headers: { "content-type": "text/event-stream" } })
  const payload = JSON.stringify({ input: Array(108).fill({ role: "assistant", content: "text" }) })
  const controller = new AbortController()
  let request
  let count = 0
  await withFetch(async (_, init) => {
    request = init
    count++
    return stream
  }, async () => {
    const options = { method: "POST", headers: { cookie: "drop", "x-api-key": "drop" }, body: payload, signal: controller.signal }
    const url = "https://api.xingchiapi.com/v1/responses"
    assert.equal(await loader.fetch(url, options), stream)
    controller.abort()
    await assert.rejects(loader.fetch(url, options), { name: "AbortError" })
  })
  assert.equal(request.signal, controller.signal)
  assert.equal(request.body, payload)
  assert.equal(request.redirect, "error")
  assert.equal(request.headers.get("authorization"), "Bearer fixture-api-key")
  assert.equal(request.headers.get("cookie"), null)
  assert.equal(request.headers.get("x-api-key"), null)
  assert.equal(count, 1)
})

test("a stored site mismatch cannot send the account to a different gateway", async () => {
  for (const factory of [ApikeyCasaPlugin, XingchiPlugin]) {
    const { auth } = factory()
    const otherSite = async () => ({ key: "fixture", metadata: { site: "agi", panelToken: "fixture-panel" } })
    assert.deepEqual(await auth.loader(otherSite), {})
    assert.equal((await auth.checkin(otherSite)).outcome, "ineligible")
  }
})

test("dynamic model protocols use the configured credential type through the package entry point", async () => {
  const suite = await import("../../index.mjs")
  const models = [
    ["responses-model", "/v1/responses", "@ai-sdk/openai"],
    ["chat-model", "/v1/chat/completions", "@ai-sdk/openai-compatible"],
    ["messages-model", "/v1/messages", "@ai-sdk/anthropic"],
  ]
  const plugin = suite.OmniAIPlugin({})
  const loader = await plugin.auth.loader(panelAccount)
  const requests = []
  await withFetch(async (url, init) => {
    if (new URL(url).pathname === "/v1/models") {
      return json({ data: models.map(([id, path]) => ({ id, native_endpoints: [path] })) })
    }
    requests.push([new URL(url).pathname, init.headers.get("authorization"), init.headers.get("x-api-key")])
    return json({ ok: true })
  }, async () => {
    const catalog = await plugin.provider.models({ models: {} }, { auth: await panelAccount() })
    for (const [id, path, npm] of models) {
      assert.equal(catalog[id].api.npm, npm)
      await loader.fetch(new URL(path, loader.baseURL), { method: "POST", body: "{}" })
    }
  })
  assert.deepEqual(requests, [
    ["/v1/responses", "Bearer fixture-api-key", null],
    ["/v1/chat/completions", "Bearer fixture-api-key", null],
    ["/v1/messages", null, "fixture-api-key"],
  ])
})

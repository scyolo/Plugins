import test from "node:test"
import assert from "node:assert/strict"
import * as plugins from "../index.mjs"
import { SITES } from "../sites.mjs"

const checkinSites = [
  [plugins.XingchiPlugin, SITES.xingchi],
  [plugins.ChatflowsAIPlugin, SITES.chatflowsai],
  [plugins.OmniAIPlugin, SITES.omniai],
  [plugins.ApifuliPlugin, SITES.apifuli],
  [plugins.ApikeyCasaPlugin, SITES.apikeyCasa],
  [plugins.QingxiangPlugin, SITES.qingxiang],
  [plugins.OpenMindsPlugin, SITES.openminds],
]
const host = { magpie: { cardActions: true } }
const modelAccount = { type: "api", key: "fixture-model" }

test("card actions leave AGI and KEY RUO with their two login methods", () => {
  assert.equal(plugins.AGIPlugin(host).auth.methods.length, 2)
  assert.equal(plugins.KeyRuoPlugin(host).auth.methods.length, 2)
})

test("panel login requires a successful identity response and a distinct panel credential", async t => {
  const { auth } = plugins.XingchiPlugin(host)
  const responses = [
    Response.json({ data: { id: 17 } }, { status: 500 }),
    Response.json({ success: false, data: { id: 17 } }),
    Response.json({ code: 0, data: { code: 400, id: 17 } }),
    Response.json({ data: {} }),
  ]
  const fetch = t.mock.method(globalThis, "fetch", async () => responses.shift())
  const panelToken = "fixture-panel"
  assert.equal((await auth.methods[1].authorize({ apiKey: panelToken, panelToken })).type, "failed")
  assert.equal((await auth.methods[2].authorize({ panelToken: "sk-example" })).type, "failed")
  assert.equal(fetch.mock.callCount(), 0)
  for (let i = 0; i < 4; i++) {
    const result = await auth.methods[2].authorize({ panelToken })
    assert.equal(result.type, "failed")
    assert.doesNotMatch(JSON.stringify(result), /fixture-panel/)
  }
  assert.equal(fetch.mock.callCount(), 4)
})

for (const [factory, site] of checkinSites) {
  test(`${site.id} accepts a panel token alone without exposing models`, async t => {
    const { auth, provider } = factory(host)
    const method = auth.methods[2]
    assert.equal(method.keyless, true)
    assert.deepEqual(method.prompts.map(({ type, key }) => [type, key]), [["password", "panelToken"]])

    const calls = []
    t.mock.method(globalThis, "fetch", async (url, init) => {
      calls.push([init.method, String(url), new Headers(init.headers).get("authorization")])
      return Response.json({ data: { id: 21 } })
    })
    const panelToken = "fixture-panel"
    const result = await method.authorize({ panelToken })
    const panelAccount = result.metadata?.panelAccount
    assert.match(panelAccount, /^[a-f0-9]{64}$/)
    assert.deepEqual(result, {
      type: "success", key: "",
      metadata: { site: site.id, panelOnly: true, panelToken, panelAccount },
    })
    const account = { type: "api", key: result.key, metadata: result.metadata }
    assert.deepEqual(await provider.models({ models: { stale: {} } }, { auth: account }), {})
    assert.equal((await auth.loader(async () => account)).apiKey, undefined)
    assert.deepEqual(calls, [["GET", `${site.panelSite}/api/v1/auth/me`, `Bearer ${panelToken}`]])
  })

  test(`${site.id} offers the website and skips check-in for a model key alone`, async t => {
    const { auth } = factory(host)
    const getAuth = async () => modelAccount
    const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ balance: 10 }))
    const card = await auth.usage(getAuth)
    assert.ok(card.actions.some(action => action.id === "panel"))
    assert.ok(!card.actions.some(action => action.id === "checkin"))
    assert.equal(fetch.mock.callCount(), 1)
    const result = await auth.action(getAuth, {}, { id: "panel" })
    assert.equal(result.url, site.website ?? `${site.panelSite}/`)
    assert.equal((await auth.checkin(getAuth)).outcome, "ineligible")
    assert.equal(fetch.mock.callCount(), 1)
  })
}

test("panel logins match by stable user ID across token changes", async t => {
  const { auth } = plugins.XingchiPlugin(host)
  let id = 21
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: { id } }))
  async function login(panelToken) {
    const result = await auth.methods[2].authorize({ panelToken })
    return { type: "api", key: result.key, metadata: result.metadata }
  }
  const original = await login("fixture-one")
  const renewed = await login("fixture-two")
  id = 42
  const other = await login("fixture-three")
  assert.equal(original.metadata.panelAccount, renewed.metadata.panelAccount)
  assert.notEqual(original.metadata.panelAccount, other.metadata.panelAccount)
  assert.equal(await auth.same(original, renewed), true)
  assert.equal(await auth.same(original, other), false)
  assert.equal(await auth.same(original, modelAccount), false)
  assert.equal(await auth.same(modelAccount, original), false)
  assert.equal(await auth.same(modelAccount, { type: "api", key: "another-model" }), undefined)
})

test("panel-only usage reads quota and offers a working check-in action", async t => {
  const { auth } = plugins.XingchiPlugin(host)
  const site = SITES.xingchi
  const calls = []
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([init.method, String(url), new Headers(init.headers).get("authorization")])
    if (init.method === "POST") return Response.json({ reward: 5 })
    if (String(url).endsWith("/profile")) return Response.json({ balance: 12 })
    return Response.json({ claimed_today: false })
  })
  const metadata = { site: site.id, panelOnly: true, panelToken: "fixture-panel", panelAccount: "a".repeat(64) }
  const getAuth = async () => ({ type: "api", key: "", metadata })
  const card = await auth.usage(getAuth)
  assert.equal(card.balance, undefined)
  const balance = card.windows.find(row => row.name === "面板余额")
  assert.equal(balance.display, "12.00 USD")
  assert.equal(balance.balance, undefined)
  assert.ok(card.actions.some(action => action.id === "checkin"))
  const paths = ["/api/v1/user/profile", "/api/v1/usage/dashboard/stats", site.checkin.statusPath]
  const request = (method, path) => [method, site.panelSite + path, "Bearer fixture-panel"]
  assert.deepEqual(calls.splice(0).sort(), paths.map(path => request("GET", path)).sort())
  await auth.action(getAuth, {}, { id: "checkin" })
  assert.deepEqual(calls, [request("GET", site.checkin.statusPath), request("POST", site.checkin.claimPath)])
})

import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  aggregateRounds, generateChallenges, judge, loadSdk, sampleOnce, sampleOutputs, sdkVersionOf,
} from "../fingerprint/lib/engine/index.mjs";
import { sampleProxy } from "../fingerprint/lib/engine/sample-transport.mjs";
import {
  createManualProvider, gatewayBase, maskKey, patchManualProvider, resolveApi, resolveTarget, syncProviders,
} from "../fingerprint/lib/providers.mjs";
import { repairState } from "../fingerprint/lib/store.mjs";

const { sdk, source } = await loadSdk();
const values = Array.from({ length: 100 }, (_, i) => i + 1);
const text = values.join(", ");
const challenge = { prompt: "Generate numbers", expected_count: values.length };
const target = { baseUrl: "http://127.0.0.1:3425/v1", model: "model-test" };

test("bundled SDK and local challenge generation", async () => {
  assert.equal(source, "vendor");
  assert.equal(sdkVersionOf(sdk), "0.2.1");
  const bytes = await readFile(new URL("../fingerprint/vendor/lmfpd-sdk/index.js", import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), "416accbcf80185129d7e5080e893def380a79fb4690ea418daaf860421cd1e83");
  const challenges = generateChallenges({ sdk, count: 3 });
  assert.equal(new Set(challenges.map(item => item.id)).size, 3);
  assert.ok(challenges.every(item => item.prompt && item.expected_count >= 80));
  assert.equal(repairState({}).settings.bankAutoUpdate, false);
});

test("gateway catalogs sync with a local key, preserve manual providers, and restore safely offline", async (t) => {
  const oldAddress = process.env.MAGPIE_ADDR;
  const oldKey = process.env.MAGPIE_SUITE_GATEWAY_KEY;
  t.after(() => {
    if (oldAddress === undefined) delete process.env.MAGPIE_ADDR;
    else process.env.MAGPIE_ADDR = oldAddress;
    if (oldKey === undefined) delete process.env.MAGPIE_SUITE_GATEWAY_KEY;
    else process.env.MAGPIE_SUITE_GATEWAY_KEY = oldKey;
  });
  process.env.MAGPIE_ADDR = "0.0.0.0:3425";
  process.env.MAGPIE_SUITE_GATEWAY_KEY = "local-gateway-fixture";
  const state = repairState({ providers: [{ id: "manual-test", source: "manual" }] });
  const catalog = [
    { id: "magpie/p/demo", native_endpoints: ["/v1/messages"], magpie_label: "model · Provider" },
    { id: "p/demo" }, { id: "p/off", disabled: true }, { id: "p/embedding", type: "embedding" },
    { id: "group/default" },
  ];
  const result = await syncProviders({ state, fetch: async (url, init) => {
    assert.equal(url, "http://127.0.0.1:3425/v1/models");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.authorization, "Bearer local-gateway-fixture");
    return Response.json({ data: catalog });
  } });
  assert.ok(result.reachable);
  assert.deepEqual(state.providers.map(provider => provider.id), ["p", "group", "manual-test"]);
  assert.doesNotMatch(JSON.stringify(state), /local-gateway-fixture/);
  const [provider, group] = state.providers;
  assert.equal(provider.models.length, 1);
  assert.equal(resolveApi(provider, "demo", "auto"), "messages");
  assert.equal(resolveTarget({ provider, model: "demo" }).model, "p/demo");
  assert.equal(resolveTarget({ provider: group, model: "default" }).model, "group/default");
  const restored = repairState(state);
  assert.equal(restored.providers[0].inGateway, false);
  assert.equal(restored.providers[0].models[0].id, "demo");
  process.env.MAGPIE_ADDR = "example.invalid:3425";
  let called = false;
  const offline = await syncProviders({ state: restored, fetch: async () => { called = true; } });
  assert.equal(called, false);
  assert.equal(offline.reachable, false);
  assert.throws(gatewayBase, /MAGPIE_ADDR/);
  assert.equal(sampleProxy(new URL(target.baseUrl), { HTTP_PROXY: "http://proxy.invalid" }), null);
});

test("manual provider URL validation and private settings", () => {
  let secrets = {};
  const store = { state: repairState({}), save() {}, readSecrets: () => secrets, writeSecrets: value => { secrets = value; } };
  for (const url of ["http://example.invalid", `https://user:${randomUUID()}@example.invalid`, "https://example.invalid/?key=value"]) {
    assert.throws(() => createManualProvider(store, { name: "example", endpoints: { responses: url } }), /HTTPS/);
  }
  const key = randomUUID();
  const headers = { "x-api-token": randomUUID(), "x-vendor": randomUUID() };
  const provider = createManualProvider(store, {
    name: "local", endpoints: { responses: target.baseUrl }, keys: [{ key }],
    headers, models: [target.model],
  });
  assert.equal(maskKey("ab"), "…");
  assert.equal(provider.keys[0].hint, `…${key.slice(-4)}`);
  assert.equal(provider.headers["x-vendor"], provider.headers["x-api-token"]);
  const restored = repairState({ providers: [{ ...provider, headers }] });
  assert.deepEqual(restored.providers[0].headers, provider.headers);
  patchManualProvider(store, provider.id, { headers: restored.providers[0].headers });
  const resolved = resolveTarget({ provider, api: "responses", model: target.model, store });
  assert.equal(resolved.apiKey, key);
  assert.deepEqual(resolved.extraHeaders, headers);
  for (const value of [key, ...Object.values(headers)]) {
    assert.ok(!JSON.stringify([store.state, restored]).includes(value));
    assert.ok(resolved.secrets.includes(value));
  }
});

const jsonReplies = {
  chat_completions: { choices: [{ index: 1, message: { content: "wrong" } }, { index: 0, message: { content: text }, finish_reason: "stop" }] },
  responses: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }] },
  messages: { content: [{ type: "text", text }], stop_reason: "end_turn" },
  gemini: { candidates: [{ index: 0, content: { parts: [{ thought: true, text: "100" }, { text }] }, finishReason: "STOP" }] },
};
const delta = { type: "response.output_text.delta", delta: text };
const streamReplies = {
  chat_completions: [
    { choices: [{ index: 1, delta: { content: "222," } }] },
    { choices: [{ index: 0, delta: { content: text }, finish_reason: "stop" }] }, "[DONE]",
  ],
  responses: [delta, { type: "response.completed", response: { status: "completed" } }],
  messages: [
    { type: "content_block_delta", delta: { type: "text_delta", text } },
    { type: "message_delta", delta: { stop_reason: "end_turn" } }, { type: "message_stop" },
  ],
  gemini: [jsonReplies.gemini],
};

function stream(events) {
  const frames = events.map(event => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\r\n\r\n`);
  return new Response(frames.join(""), { headers: { "content-type": "text/event-stream" } });
}

function sample(response, config = {}, options = {}) {
  return sampleOnce({ sdk, target, challenge, config, deps: { fetch: async () => response }, ...options });
}

for (const api of Object.keys(jsonReplies)) {
  test(`${api} uses standard headers and parses JSON and SSE`, async () => {
    for (const streaming of [false, true]) {
      const result = await sampleOnce({
        sdk, target, challenge, config: { api, stream: streaming, lenient: false },
        deps: { fetch: async (_url, init) => {
          assert.equal(init.redirect, "error");
          assert.doesNotMatch(JSON.stringify(init.headers), /fplab-no-key|user-agent|authorization|x-api-key|x-goog-api-key/i);
          return streaming ? stream(streamReplies[api]) : Response.json(jsonReplies[api]);
        } },
      });
      assert.equal(result.state, "done", result.error);
      assert.equal(result.request.client, "standard");
      assert.deepEqual(result.numbers, values);
    }
  });
}

test("incomplete streams, refusals and explicit failures after the cap are rejected", async () => {
  const failed = [
    [delta],
    [{ ...delta, delta: text + "," }, { type: "response.failed" }],
    [{ ...delta, delta: text + "," }, { type: "response.refusal.done" }],
    [delta, { type: "response.incomplete" }],
  ];
  for (const events of failed) {
    const result = await sample(stream(events));
    assert.equal(result.state, "rejected");
    assert.equal(sampleOutputs([result])[0].text, "");
  }
  const capped = await sample(stream([{ ...delta, delta: text + ", 101, " }, { type: "response.completed" }]));
  assert.equal(capped.state, "capped");
  assert.deepEqual(capped.numbers, values);
});

test("timeouts remain active after first byte and cancellation stops sampling", async () => {
  const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(": heartbeat\n\n")); } });
  const result = await sample(new Response(body, { headers: { "content-type": "text/event-stream" } }), { timeoutMs: 40 });
  assert.equal(result.state, "rejected");
  assert.match(result.error, /Timed out/);
  assert.ok(result.firstByteMs !== null);
  assert.equal((await sample(null, {}, { signal: AbortSignal.abort() })).state, "stopped");
});

test("oversized JSON and event streams are bounded", async () => {
  const data = "x".repeat(4 * 1024 * 1024 + 1);
  for (const type of ["application/json", "text/event-stream"]) {
    const result = await sample(new Response(data, { headers: { "content-type": type } }));
    assert.equal(result.state, "rejected");
    assert.match(result.error, /4 MiB/);
  }
});

test("auth echoes are redacted from errors, metadata, text and progress", async () => {
  // Keep the synthetic echo free of digits so it cannot skew the numeric challenge.
  const key = randomUUID().replace(/\d/g, "x");
  const progress = [];
  const options = { target: { ...target, apiKey: key }, onProgress: event => progress.push(event) };
  const error = await sample(Response.json({ error: { message: key } }, { status: 401 }), {}, options);
  const result = await sample(stream([{ ...delta, delta: `${key} ${text}`, model: key }, { type: "response.completed" }]), {}, options);
  assert.equal(result.state, "done");
  assert.equal(error.state, "rejected");
  assert.ok(!JSON.stringify([error, result, progress]).includes(key));
});

test("SDK rejects short input, partial matches are weak, and consensus uses majority", () => {
  const detector = new sdk.Detector({
    bank: { built_at: "fixture", models: [] },
    detector: { schema: "shared-detector-v2", bank_built_at: "fixture", model_ids: [], response_counts: [] },
  });
  const short = detector.analyze([{ text: "1, 2", expected_count: 120 }]);
  assert.equal(short.decision, "unscorable");
  const models = [{ model: "demo-1" }, { model: "demo-2" }];
  const check = analysis => judge({ claimed: "demo-1", models, analysis }).verdict;
  const good = { decision: "scored", results: [{ model: "demo-1", score: 0.9, probability: 0.85 }] };
  assert.equal(check(short), "failed");
  assert.equal(check(good), "match");
  assert.equal(check({ ...good, decision: "partial" }), "weak");
  const combined = aggregateRounds([good, good, { decision: "scored", results: [{ model: "demo-2", score: 0.95 }] }]);
  assert.equal(combined.prediction, "demo-1");
  assert.equal(combined.agreement, 2 / 3);
});

import assert from "node:assert/strict";
import test from "node:test";
import { createNotifier, publicNotify, qqWaitOpenid, repairNotify, saveNotify } from "../fingerprint/lib/notify.mjs";

const marker = "sample-private-value";

function fixture(type, fetchImpl) {
  const records = [];
  const run = {
    id: "r1", batchId: "b1", status: "done", createdAt: 1000, origin: "manual",
    target: { providerId: "example", model: "model", keyId: "private-id-1", keyHint: "private-hint" },
    verdict: { verdict: "failed" }, error: marker,
  };
  let secrets = {};
  const store = {
    state: { notify: repairNotify({}), settings: { lang: "en" }, schedules: [] },
    readSecrets: () => secrets,
    writeSecrets: (values) => { secrets = values; },
    save() {},
    rows: () => [run],
  };
  saveNotify(store, {
    enabled: true, sources: { manual: true },
    channels: [{ id: "n1", type, config: { url: `https://example.invalid/${marker}` }, events: { failed: true } }],
  });
  const record = (...args) => records.push(args);
  const notifier = createNotifier({
    store, fetchImpl, emit: record, log: record, now: () => 1000,
    runs: { getRun: () => run, onSettled: () => () => {} },
  });
  return { notifier, store, records, run };
}

test("notification status, logs and test sends omit request and response details", async () => {
  for (const [type, fetchImpl, message] of [
    ["webhook", async () => new Response(marker, { status: 401 }), "HTTP 401"],
    ["webhook", async () => { throw new Error(marker); }, "request failed"],
    ["wecom", async () => Response.json({ errcode: 1, errmsg: marker }), "notification rejected"],
  ]) {
    const { notifier, store, records } = fixture(type, fetchImpl);
    await notifier.deliver("b1");
    const view = publicNotify(store);
    assert.equal(view.channels[0].lastError.message, message);
    assert.equal(view.channels[0].saved.url, true);
    assert.ok(!JSON.stringify([store.state, records, view]).includes(marker));
    await assert.rejects(notifier.test(view.channels[0]), { message });
    notifier.close();
  }
});

test("legacy notification errors are sanitized on load", () => {
  const { channels } = repairNotify({ channels: [
    { type: "webhook", id: "n1", lastError: { at: 1, message: `HTTP 401 ${marker}` } },
    { type: "webhook", id: "n2", lastError: { at: 2, message: "HTTP 503" } },
  ] });
  assert.equal(channels[0].lastError.message, "notification failed");
  assert.equal(channels[1].lastError.message, "HTTP 503");
});

test("webhook content hides keys and run errors while deduplicating per account", async () => {
  const sent = [];
  const { notifier, run } = fixture("webhook", async (_url, options) => {
    sent.push(options);
    return new Response("ok");
  });
  await notifier.deliver(run.batchId);
  run.batchId = "b2";
  await notifier.deliver(run.batchId);
  assert.equal(sent.length, 1);
  run.batchId = "b3";
  run.target.keyId = "private-id-2";
  await notifier.deliver(run.batchId);
  assert.equal(sent.length, 2);
  for (const options of sent) {
    assert.equal(options.redirect, "error");
    assert.doesNotMatch(options.body, /private-/);
    const { items } = JSON.parse(options.body);
    assert.equal(items[0].key, null);
    assert.equal(items[0].error, "See run history");
  }
  notifier.close();
});

test("QQ gateway failures hide upstream messages", async () => {
  const replies = [Response.json({ access_token: marker }), Response.json({ message: marker })];
  await assert.rejects(qqWaitOpenid({
    appId: "test", appSecret: marker, fetchImpl: async () => replies.shift(), WebSocketImpl: class {},
  }), { message: "QQ gateway unavailable" });
});

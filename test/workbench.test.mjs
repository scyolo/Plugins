import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { dirname, basename, join } from "node:path";
import { tmpdir } from "node:os";
import { request } from "node:http";
import { startService, KEY_HEADER } from "../fingerprint/lib/server.mjs";
import { appendEvent, readRules } from "../session-reset/store.mjs";

// Check integration points which the separate engine and middleware tests cannot cover.
async function workbench(t) {
  const base = await realpath(tmpdir());
  const dataDir = await mkdtemp(join(base, "magpie-suite-api-"));
  const service = await startService({
    configDir: dataDir, dataDir, port: 0, startDelayMs: 60_000,
    fetch: async () => Response.json({ data: [{ id: "xingchi/example", object: "model" }] }),
  });
  t.after(async () => {
    await service.close();
    const target = await realpath(dataDir);
    assert.equal(dirname(target), base);
    assert.ok(basename(target).startsWith("magpie-suite-api-"));
    await rm(target, { recursive: true, force: true });
  });
  const call = (path, method = "GET", payload) => fetch(`${service.url}api/${path}`, {
    method, headers: { [KEY_HEADER]: service.key, "content-type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  return { service, call, dataDir };
}

test("the suite serves its page, provider catalog, and pinned detector from one local service", async t => {
  const { call, service } = await workbench(t);
  const page = await new Promise((resolve, reject) => {
    const navigation = request(service.url, {
      headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" },
    }, response => {
      response.resume();
      response.on("end", () => resolve(response));
    });
    navigation.on("error", reject);
    navigation.end();
  });
  assert.equal(page.statusCode, 200);
  const policies = page.headers["content-security-policy"];
  const ancestors = policies.split(";").map((directive) => directive.trim()).find((directive) => directive.startsWith("frame-ancestors "));
  assert.deepEqual(ancestors.split(/\s+/).slice(1), [
    "'self'", "http://wails.localhost", "wails://localhost",
    "http://127.0.0.1:*", "http://localhost:*", "https://127.0.0.1:*", "https://localhost:*",
  ]);
  const ping = await (await call("ping")).json();
  assert.equal(ping.service, "magpie-plugin-suite");
  const missing = await fetch(`${service.url}api/bootstrap`);
  assert.equal(missing.status, 401);
  const { sdk, settings } = await (await call("bootstrap")).json();
  assert.deepEqual(sdk, { current: "0.2.1", source: "vendor" });
  assert.equal(settings.bankAutoUpdate, false);
  const directory = await (await call("providers/sync", "POST")).json();
  assert.ok(directory.magpie.reachable);
  assert.equal(directory.providers[0].id, "xingchi");
  assert.equal(directory.providers[0].models[0].id, "example");
});

test("session rules are shared with hooks and an outdated second window cannot overwrite recent changes", async t => {
  const { call, dataDir } = await workbench(t);
  const load = async () => (await call("session/rules")).json();
  const draft = await load();
  assert.equal(draft.sites.filter(site => site.checkin).length, 7);
  assert.equal(draft.rules.length, 9);
  draft.rules[0].mode = "native";
  assert.equal((await call("session/rules", "PUT", draft)).status, 200);
  draft.rules[0].mode = "archive";
  assert.equal((await call("session/rules", "PUT", draft)).status, 409);
  assert.equal(readRules(dataDir).rules[0].mode, "native");
  const invalid = await load();
  invalid.rules[0].maxModelTurns = 96;
  assert.equal((await call("session/rules", "PUT", invalid)).status, 400);
  assert.equal((await load()).revision, invalid.revision);
});

test("the session event API requires an explicit filter for clearing and preserves unrelated rows", async t => {
  const { call, dataDir } = await workbench(t);
  const entry = { kind: "archive", mode: "archive", status: "completed" };
  appendEvent(dataDir, { ...entry, provider: "agi" });
  const saved = appendEvent(dataDir, { ...entry, provider: "xingchi" });
  assert.equal((await call("session/events/clear", "POST", {})).status, 400);
  const cleared = await call("session/events/clear", "POST", { confirm: true, provider: "agi", kind: "archive" });
  assert.deepEqual(await cleared.json(), { deleted: 1 });
  const events = await (await call("session/events")).json();
  assert.equal(events.total, 1);
  assert.equal(events.items[0].id, saved.id);
  assert.deepEqual(await (await call(`session/events/${saved.id}`, "DELETE")).json(), { deleted: 1 });
});

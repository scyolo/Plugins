// Magpie 的模型通过本机网关发现并调用。只有用户手动配置的独立供应商才会直连。
import { createHash } from "node:crypto";
import { APIS } from "./presets.mjs";
import { newId } from "./store.mjs";

export const DEFAULT_GATEWAY = "127.0.0.1:3425";
export const GROUP_PREFIX = "group/";
// auto 时的先后：Messages → Responses → Chat → Gemini。
export const API_ORDER = ["messages", "responses", "chat_completions", "gemini"];

const NATIVE = { "/v1/chat/completions": "chat_completions", "/v1/responses": "responses", "/v1/messages": "messages" };
const SUFFIX = { chat_completions: "/chat/completions", responses: "/responses", messages: "/messages" };
const HEADER_MASK = "••••••";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => new HttpError(status, message);

// 仅显示长密钥的尾号，短密钥完全隐藏。
export function maskKey(key) {
  const text = String(key ?? "");
  if (!text) return "";
  return text.length < 12 ? "…" : `…${text.slice(-4)}`;
}

// 密钥的稳定编号：值的 SHA-256 前 10 位。重新同步后编号不变，也不用存密钥。
export function keyId(key) {
  return createHash("sha256").update(String(key)).digest("hex").slice(0, 10);
}

const isHttpUrl = (value) => {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value.trim());
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return !url.username && !url.password && !url.search && !url.hash && (url.protocol === "https:" || (url.protocol === "http:" && local));
  } catch {
    return false;
  }
};

const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string" && item) : []);

// 仅接受可确认的回环地址。通配监听地址只用于确定本机端口。
function loopback(address) {
  const match = /^(?:http:\/\/)?(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]|\[::\]):([0-9]{1,5})\/?$/i.exec(String(address).trim());
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 65535) return null;
  const host = match[1].startsWith("[") ? "[::1]" : "127.0.0.1";
  return host + ":" + Number(match[2]);
}

export function gatewayAddr() {
  return loopback(process.env.MAGPIE_ADDR || DEFAULT_GATEWAY) || "";
}

export function gatewayBase() {
  const addr = gatewayAddr();
  if (!addr) throw fail(400, "请为 MAGPIE_ADDR 指定本机回环地址和端口。");
  return "http://" + addr + "/v1";
}

const gatewayKey = () => String(process.env.MAGPIE_SUITE_GATEWAY_KEY || "").trim();

// 自定义鉴权头的名称由供应商定义，所有非空值统一隐藏。
export function maskHeaders(headers) {
  const out = {};
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) return out;
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value !== "string" || !name) continue;
    out[name] = value ? HEADER_MASK : "";
  }
  return out;
}

const endpointApis = (provider) => APIS.filter((api) => provider.endpoints?.[api]);

function missingProtocol(provider, api) {
  return Object.assign(fail(400, `provider ${provider.name || provider.id} has no ${api} endpoint`), {
    protocolIssue: { stage: "configuration", api, available: endpointApis(provider) },
  });
}

// 模型目录同时提供供应商、支持的协议和路由组。分组使用原生 group/<id> 交由 Magpie 选路。
export async function fetchGatewayModels(addr, fetchImpl = fetch) {
  const host = loopback(addr);
  if (!host) return null;
  const key = gatewayKey();
  const headers = { accept: "application/json" };
  if (key) headers.authorization = "Bearer " + key;
  try {
    const response = await fetchImpl("http://" + host + "/v1/models", {
      headers, signal: AbortSignal.timeout(6000), redirect: "error",
    });
    if (!response.ok) return null;
    const body = await response.json();
    if (!Array.isArray(body?.data)) return null;
    const models = new Map();
    const names = new Map();
    const groupIds = new Set();
    const seen = new Set();
    for (const item of body.data) {
      if (typeof item?.id !== "string" || item.disabled || item.off || item.decides) continue;
      if (Array.isArray(item.modalities?.output) && !item.modalities.output.includes("text")) continue;
      if (["decision", "embedding", "image", "audio", "video", "rerank"].includes(item.type)) continue;
      const slug = item.id.replace(/^magpie\//, "");
      const slash = slug.indexOf("/");
      const owner = slash > 0 ? slug.slice(0, slash) : item.owned_by;
      const id = slash > 0 ? slug.slice(slash + 1) : slug;
      if (typeof owner !== "string" || !owner.trim() || !id || seen.has(owner + "/" + id)) continue;
      seen.add(owner + "/" + id);
      if (owner === "group") {
        groupIds.add(id);
        continue;
      }
      const label = typeof item.magpie_label === "string" ? item.magpie_label.split(" · ").slice(1).join(" · ").trim() : "";
      if (label && !names.has(owner)) names.set(owner, label);
      const model = {
        id,
        apis: [...new Set(strings(item.native_endpoints).map(path => NATIVE[path]).filter(Boolean))],
        efforts: strings(item.reasoning_levels),
        tiers: strings(item.service_tiers),
      };
      if (typeof item.display_name === "string" && item.display_name) model.name = item.display_name;
      if (!models.has(owner)) models.set(owner, []);
      models.get(owner).push(model);
    }
    return { models, names, groupIds };
  } catch {
    return null;
  }
}

function gatewayProvider(id, name, models, addr, now) {
  const base = "http://" + addr + "/v1";
  return {
    id,
    name,
    kind: "gateway",
    source: "magpie",
    catalogVersion: 1,
    magpieId: id,
    inGateway: true,
    endpoints: { chat_completions: base, responses: base, messages: base },
    defaultApi: "responses",
    models,
    keys: [],
    off: false,
    syncedAt: now,
  };
}

// 只从新版目录恢复显示信息，连接地址从本机环境重新构造，直到下一次同步才标记在线。
export function restoreGatewayProvider(provider) {
  const addr = gatewayAddr();
  if (!addr || provider.source !== "magpie" || provider.kind !== "gateway" || provider.catalogVersion !== 1) return null;
  const models = cleanModels(Array.isArray(provider.models) ? provider.models : [], []);
  const cached = gatewayProvider(provider.id, String(provider.name || provider.id), models, addr, Number(provider.syncedAt) || 0);
  cached.inGateway = false;
  return cached;
}

const comparable = (provider) => JSON.stringify({ ...provider, syncedAt: undefined });

// 同步时保留手动供应商。断线期间保留上次的模型目录并标明离线，避免重置选择。
export async function syncProviders({ state, fetch: fetchImpl = fetch, now = Date.now() }) {
  const addr = gatewayAddr();
  const listing = await fetchGatewayModels(addr, fetchImpl);
  const manual = state.providers.filter(provider => provider.source === "manual");
  const before = new Map(state.providers.filter(provider => provider.source === "magpie").map(provider => [provider.id, provider]));
  const fresh = [];
  let added = 0;
  let updated = 0;
  if (listing) {
    for (const [id, models] of listing.models) {
      if (manual.some(provider => provider.id === id)) continue;
      fresh.push(gatewayProvider(id, listing.names.get(id) || id, models, addr, now));
    }
    if (listing.groupIds.size && !manual.some(provider => provider.id === "group")) {
      const models = [...listing.groupIds].map(id => ({ id, apis: [], efforts: [], tiers: [] }));
      fresh.push(gatewayProvider("group", "Magpie · 路由组", models, addr, now));
    }
  } else {
    for (const provider of before.values()) fresh.push({ ...provider, inGateway: false });
  }
  for (const provider of fresh) {
    const old = before.get(provider.id);
    if (!old) added++;
    else if (comparable(old) !== comparable(provider)) updated++;
    before.delete(provider.id);
  }
  const removed = before.size;
  state.providers = [...fresh, ...manual];
  state.hiddenProviders = [];
  state.groups = [];
  return { providers: state.providers, groups: [], hiddenProviders: [], added, updated, removed,
    changed: added + updated + removed > 0, gateway: addr, reachable: Boolean(listing) };
}

export function orderProviders(providers, providerOrder) {
  if (!Array.isArray(providerOrder)) return providers;
  const rank = new Map(providerOrder.map((id, index) => [id, index]));
  return providers
    .map((provider, index) => ({ provider, index }))
    .sort((a, b) => (rank.get(a.provider.id) ?? Infinity) - (rank.get(b.provider.id) ?? Infinity) || a.index - b.index)
    .map((entry) => entry.provider);
}

// PUT /api/providers/order 的请求体 → 要存的值。null = 跟随 magpie；数组里不认识的 id 丢掉（顺带清掉已经不存在的）。
// 在 magpie 里停用（因而没列出）的供应商的 id 也留着：它重新启用时还在原来的位置。
export function cleanProviderOrder(body, providers, hiddenProviders = []) {
  if (!body || typeof body !== "object" || Array.isArray(body) || !("order" in body)) throw fail(400, "order is required: an array of provider ids, or null to follow magpie");
  const { order } = body;
  if (order === null) return null;
  if (!Array.isArray(order)) throw fail(400, "order must be an array of provider ids, or null");
  if (order.length > 1000) throw fail(400, "order has too many entries (max 1000)");
  const seen = new Set();
  for (const id of order) {
    if (typeof id !== "string" || !id) throw fail(400, "order must contain only non-empty strings");
    if (id.length > 200) throw fail(400, "an id in order is too long (max 200 characters)");
    if (seen.has(id)) throw fail(400, `order names ${id.slice(0, 60)} more than once`);
    seen.add(id);
  }
  const known = new Set([...providers, ...(hiddenProviders || [])].map((provider) => provider.id));
  return order.filter((id) => known.has(id));
}

// ---- 路由分组的检测：逐个成员 ----
// 检测一个分组 = 直接检测它的每个成员，一个成员一次检测，用成员指定的那把密钥。跑不了的成员不算错误，记下原因跳过。
export const PROVIDER_OFF_NOTE = "供应商已在 magpie 中停用";
export const SKIP_TEXT = {
  "off-in-group": "分组内已停用",
  "provider-off": PROVIDER_OFF_NOTE,
  "provider-unknown": "供应商不存在",
  "key-unknown": "指定的密钥已不存在",
  "no-model": "供应商没有这个模型",
  "model-delisted": "模型已下线（不在供应商的模型表里）",
  "group-unknown": "分组不存在",
};
export const describeSkipped = (skipped) => skipped
  .map((item) => `${item.ref ?? (item.providerId ? `${item.providerId}/${item.model ?? "*"}` : `group/${item.groupId}`)}（${SKIP_TEXT[item.reason] || item.reason}）`)
  .join("；");

export const isHiddenProvider = (state, id) => (state.hiddenProviders || []).some((entry) => entry.id === id);

// members：只测这些成员（按 ref）；不给 = 全部。分组内停用的成员默认跳过，includeOff 时照测。
// → { targets: [{ providerId, model, keyId?, group: { id, name, ref } }], skipped: [{ groupId, ref, reason }] }，顺序同分组里的成员。
export function expandGroup(state, group, { members, includeOff = false } = {}) {
  const wanted = Array.isArray(members) ? new Set(members) : null;
  const targets = [];
  const skipped = [];
  for (const member of group.members || []) {
    if (wanted && !wanted.has(member.ref)) continue;
    const skip = (reason) => skipped.push({ groupId: group.id, ref: member.ref, reason });
    if (member.off && !includeOff) {
      skip("off-in-group");
      continue;
    }
    const provider = state.providers.find((item) => item.id === member.providerId);
    if (!provider) {
      skip(isHiddenProvider(state, member.providerId) ? "provider-off" : "provider-unknown");
      continue;
    }
    if (!member.model || (provider.models?.length && !provider.models.some((item) => item.id === member.model))) {
      skip("no-model");
      continue;
    }
    // 直连的供应商：成员点名的密钥必须还在。经网关的供应商没法指定密钥（由网关挑），照测。
    let keyId;
    if (member.keyId && provider.kind === "key") {
      if (!provider.keys?.some((key) => key.id === member.keyId)) {
        skip("key-unknown");
        continue;
      }
      keyId = member.keyId;
    }
    targets.push({ providerId: provider.id, model: member.model, ...(keyId ? { keyId } : {}), group: { id: group.id, name: group.name, ref: member.ref } });
  }
  return { targets, skipped };
}

// ---- 手动供应商 ----

function cleanEndpoints(input) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const api of APIS) {
    const value = input[api];
    if (value === undefined || value === null || value === "") continue;
    if (!isHttpUrl(value)) throw fail(400, `endpoints.${api} must be HTTPS or loopback HTTP, with no credentials, query or fragment`);
    out[api] = String(value).trim();
  }
  return out;
}

function cleanModels(input, apis, existing = []) {
  if (!Array.isArray(input)) throw fail(400, "models must be an array");
  const old = new Map(existing.map((model) => [model.id, model]));
  const out = [];
  const seen = new Set();
  for (const item of input) {
    const id = typeof item === "string" ? item.trim() : typeof item?.id === "string" ? item.id.trim() : "";
    if (!id || id.length > 200 || seen.has(id)) continue;
    seen.add(id);
    const given = typeof item === "object" && item ? item : {};
    const before = old.get(id) || {};
    const pick = (name, fallback) => (Array.isArray(given[name]) ? strings(given[name]) : before[name] ?? fallback);
    const model = { id, apis: pick("apis", apis).filter((api) => APIS.includes(api)), efforts: pick("efforts", []), tiers: pick("tiers", []) };
    const name = typeof given.name === "string" && given.name ? given.name : before.name;
    if (name) model.name = name;
    out.push(model);
    if (out.length >= 2000) break;
  }
  return out;
}

function cleanHeaders(input) {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw fail(400, "headers must be an object");
  const out = {};
  for (const [name, value] of Object.entries(input)) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(name)) throw fail(400, `invalid header name: ${name.slice(0, 40)}`);
    if (typeof value !== "string" || /[\r\n]/.test(value) || value.length > 8000) throw fail(400, `invalid value for header ${name}`);
    out[name] = value;
  }
  return out;
}

const HEADER_SECRETS = "__headers";

// keys 数组就是新的完整列表：带 key 的是新增或替换（带 id 则保留该编号），只带 id 的沿用原密钥。
function applyKeys(input, existingSecret) {
  if (!Array.isArray(input)) throw fail(400, "keys must be an array");
  const old = new Map(existingSecret.map((entry) => [entry.id, entry]));
  const secret = [];
  const pub = [];
  const seen = new Set();
  input.forEach((item, index) => {
    if (!item || typeof item !== "object") return;
    const hasKey = typeof item.key === "string" && item.key.trim();
    const before = typeof item.id === "string" ? old.get(item.id) : undefined;
    if (!hasKey && !before) return;
    const key = hasKey ? item.key.trim() : before.key;
    if (key.length > 4000) throw fail(400, "key is too long");
    const id = before ? before.id : keyId(key);
    if (seen.has(id)) return;
    seen.add(id);
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 80) : before?.name || `密钥 ${index + 1}`;
    secret.push({ id, name, key });
    pub.push({ id, name, hint: maskKey(key), off: Boolean(item.off) });
  });
  return { secret, pub };
}

// 请求头：界面拿到的是掩码；它把掩码原样送回来时沿用原值。
function applyHeaders(input, existingSecret) {
  const clean = cleanHeaders(input);
  const secret = {};
  for (const [name, value] of Object.entries(clean)) {
    if (value === HEADER_MASK) {
      const before = existingSecret?.[name];
      if (typeof before !== "string") throw fail(400, `re-enter the value for header ${name}`);
      secret[name] = before;
    } else {
      secret[name] = value;
    }
  }
  return { secret, pub: maskHeaders(secret) };
}

function pickDefaultApi(wanted, endpoints) {
  const have = APIS.filter((api) => endpoints[api]);
  if (have.includes(wanted)) return wanted;
  return API_ORDER.find((api) => have.includes(api)) || "";
}

function writeProviderSecrets(store, id, keys, headers) {
  const secrets = store.readSecrets();
  if (keys) secrets[id] = keys;
  if (headers) {
    const all = secrets[HEADER_SECRETS] && typeof secrets[HEADER_SECRETS] === "object" ? secrets[HEADER_SECRETS] : {};
    if (Object.keys(headers).length) all[id] = headers;
    else delete all[id];
    if (Object.keys(all).length) secrets[HEADER_SECRETS] = all;
    else delete secrets[HEADER_SECRETS];
  }
  store.writeSecrets(secrets);
}

export function createManualProvider(store, body) {
  if (!body || typeof body !== "object") throw fail(400, "a JSON object is required");
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
  if (!name) throw fail(400, "name is required");
  const endpoints = cleanEndpoints(body.endpoints);
  const apis = APIS.filter((api) => endpoints[api]);
  if (!apis.length) throw fail(400, "at least one endpoint URL is required");
  const keys = applyKeys(body.keys ?? [], []);
  const headers = applyHeaders(body.headers, {});
  const provider = {
    id: newId("manual"),
    name,
    source: "manual",
    kind: "key",
    endpoints,
    defaultApi: pickDefaultApi(body.defaultApi, endpoints),
    keys: keys.pub,
    models: cleanModels(body.models ?? [], apis),
    off: Boolean(body.off),
  };
  if (Object.keys(headers.pub).length) provider.headers = headers.pub;
  writeProviderSecrets(store, provider.id, keys.secret, headers.secret);
  store.state.providers.push(provider);
  store.save();
  return provider;
}

export function patchManualProvider(store, id, body) {
  const provider = store.state.providers.find((item) => item.id === id);
  if (!provider) throw fail(404, "provider not found");
  if (provider.source !== "manual") throw fail(400, "providers synced from magpie are read-only here; change them in magpie and sync");
  if (!body || typeof body !== "object") throw fail(400, "a JSON object is required");
  const secrets = store.readSecrets();
  let keys = null;
  let headers = null;
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    if (!name) throw fail(400, "name must not be empty");
    provider.name = name;
  }
  if (body.endpoints !== undefined) {
    const endpoints = cleanEndpoints(body.endpoints);
    if (!Object.keys(endpoints).length) throw fail(400, "at least one endpoint URL is required");
    provider.endpoints = endpoints;
  }
  const apis = endpointApis(provider);
  if (body.defaultApi !== undefined || body.endpoints !== undefined) {
    provider.defaultApi = pickDefaultApi(body.defaultApi ?? provider.defaultApi, provider.endpoints);
  }
  if (body.keys !== undefined) {
    keys = applyKeys(body.keys, Array.isArray(secrets[id]) ? secrets[id] : []);
    provider.keys = keys.pub;
  }
  if (body.models !== undefined) provider.models = cleanModels(body.models, apis, provider.models);
  else if (body.endpoints !== undefined) {
    provider.models = provider.models.map((model) => {
      const kept = model.apis.filter((api) => apis.includes(api));
      return { ...model, apis: kept.length ? kept : apis };
    });
  }
  if (body.headers !== undefined) {
    headers = applyHeaders(body.headers, secrets[HEADER_SECRETS]?.[id]);
    if (Object.keys(headers.pub).length) provider.headers = headers.pub;
    else delete provider.headers;
  }
  if (body.off !== undefined) provider.off = Boolean(body.off);
  if (keys || headers) writeProviderSecrets(store, id, keys?.secret, headers?.secret);
  store.save();
  return provider;
}

export function deleteManualProvider(store, id) {
  const provider = store.state.providers.find((item) => item.id === id);
  if (!provider) throw fail(404, "provider not found");
  if (provider.source !== "manual") throw fail(400, "only manually added providers can be deleted");
  store.state.providers = store.state.providers.filter((item) => item.id !== id);
  const secrets = store.readSecrets();
  delete secrets[id];
  if (secrets[HEADER_SECRETS]) {
    delete secrets[HEADER_SECRETS][id];
    if (!Object.keys(secrets[HEADER_SECRETS]).length) delete secrets[HEADER_SECRETS];
  }
  store.writeSecrets(secrets);
  store.save();
}

// ---- 发请求时的解析 ----

// 自动选择支持的协议。重试时排除已被明确拒绝的协议。
export function resolveApi(provider, modelId, wanted = "auto", { avoid = [] } = {}) {
  const mine = endpointApis(provider);
  if (wanted && wanted !== "auto") {
    if (!APIS.includes(wanted)) throw fail(400, `unknown api: ${wanted}`);
    if (!mine.includes(wanted)) throw missingProtocol(provider, wanted);
    return wanted;
  }
  if (!mine.length) throw fail(400, `provider ${provider.name || provider.id} has no usable endpoint`);
  const model = provider.models?.find((item) => item.id === modelId);
  let supported = model?.apis?.length ? model.apis.filter((api) => mine.includes(api)) : mine;
  if (!supported.length) supported = mine;
  if (avoid.length) {
    supported = supported.filter((api) => !avoid.includes(api));
    if (!supported.length) return null;
  }
  if (supported.length === 1) return supported[0];
  if (provider.defaultApi && supported.includes(provider.defaultApi)) return provider.defaultApi;
  return API_ORDER.find((api) => supported.includes(api)) || supported[0];
}

function chooseKey(keys, wantedId, providerName) {
  if (wantedId) {
    const found = keys.find((key) => key.id === wantedId);
    if (!found || found.off) throw fail(400, `the selected key of ${providerName} no longer exists`);
    return found;
  }
  return keys.find((key) => !key.off) || null;
}

// 返回 { baseUrl, apiKey, model, extraHeaders?, route, keyId?, keyHint?, secrets }。
// secrets 是要从结果里抹掉的敏感串（密钥、敏感请求头的值）。只在发请求的那一刻调用。
export function resolveTarget({ provider, model, api, keyId: wantedKey, store }) {
  const name = provider.name || provider.id;
  if (provider.off) throw fail(400, PROVIDER_OFF_NOTE);
  if (provider.source === "magpie" || provider.kind === "gateway") {
    const baseUrl = gatewayBase();
    const apiKey = gatewayKey();
    return {
      baseUrl, apiKey, model: (provider.magpieId || provider.id) + "/" + model,
      route: "gateway", secrets: apiKey ? [apiKey] : [],
    };
  }
  if (provider.source !== "manual") throw fail(400, "unknown provider source");
  const baseUrl = provider.endpoints?.[api];
  if (!baseUrl) throw missingProtocol(provider, api);
  if (!isHttpUrl(baseUrl)) throw fail(400, "the endpoint must use HTTPS or loopback HTTP, with no credentials, query or fragment");
  const secrets = store.readSecrets();
  const keys = (Array.isArray(secrets[provider.id]) ? secrets[provider.id] : []).map(entry => ({
    ...entry,
    off: Boolean(provider.keys?.find(key => key.id === entry.id)?.off),
  }));
  const headers = secrets[HEADER_SECRETS]?.[provider.id];
  const key = chooseKey(keys, wantedKey, name);
  const extraHeaders = {};
  const sensitive = [];
  for (const [headerName, value] of Object.entries(headers || {})) {
    if (typeof value !== "string") continue;
    extraHeaders[headerName] = value;
    if (value) sensitive.push(value);
  }
  const target = { baseUrl, apiKey: key?.key || "", model, route: "direct", secrets: sensitive };
  if (Object.keys(extraHeaders).length) target.extraHeaders = extraHeaders;
  if (key) {
    target.keyId = key.id;
    target.keyHint = maskKey(key.key);
    target.secrets.push(key.key);
  }
  return target;
}

// 把对象里所有出现的敏感串换成掩码（上游的报错有时会把密钥原样回显）。
export function redactDeep(value, secrets) {
  const list = (secrets || []).filter((secret) => typeof secret === "string" && secret.length > 0);
  if (!list.length) return value;
  const scrub = (text) => {
    let out = text;
    for (const secret of list) if (out.includes(secret)) out = out.split(secret).join("[masked]");
    return out;
  };
  const walk = (item) => {
    if (typeof item === "string") return scrub(item);
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") {
      const out = {};
      for (const [name, inner] of Object.entries(item)) out[scrub(name)] = walk(inner);
      return out;
    }
    return item;
  };
  return walk(value);
}

// 端点地址 → 该协议的根（去掉协议后缀；没有路径时补 /v1），用来拼 /models。
// Gemini 的端点可以是 API 根（…/v1beta）、模型集合（…/v1beta/models）或完整的生成地址（…/models/x:streamGenerateContent），
// 都收成 API 根；没有路径时补 /v1beta。
function apiRoot(endpoint, api) {
  const url = new URL(endpoint);
  let path = url.pathname.replace(/\/+$/, "");
  if (api === "gemini") {
    path = path.replace(/\/models\/[^/]+:(?:stream)?generateContent$/i, "").replace(/\/models$/, "");
    if (!path) path = "/v1beta";
  } else if (path.endsWith(SUFFIX[api])) path = path.slice(0, -SUFFIX[api].length);
  if (!path) path = "/v1";
  url.pathname = path;
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/+$/, "");
}

// 从上游 /models 拉模型列表（直连的供应商）。返回模型 id 数组。
export async function fetchUpstreamModels({ provider, store, fetch: fetchImpl = fetch }) {
  const api = provider.defaultApi && provider.endpoints?.[provider.defaultApi] ? provider.defaultApi : endpointApis(provider)[0];
  if (!api) throw fail(400, "the provider has no endpoint");
  const target = resolveTarget({ provider, model: "", api, store });
  const headers = { accept: "application/json", ...(target.extraHeaders || {}) };
  if (target.apiKey) {
    if (api === "messages") {
      headers["x-api-key"] = target.apiKey;
      headers["anthropic-version"] = "2023-06-01";
    } else if (api === "gemini") {
      headers["x-goog-api-key"] = target.apiKey;
    } else {
      headers.authorization = `Bearer ${target.apiKey}`;
    }
  }
  let response;
  try {
    response = await fetchImpl(`${apiRoot(target.baseUrl, api)}/models`, { headers, signal: AbortSignal.timeout(15000), redirect: "error" });
  } catch (error) {
    throw fail(502, redactDeep(`the model list request failed: ${error?.message || error}`, target.secrets));
  }
  if (!response.ok) throw fail(502, `the model list request returned HTTP ${response.status}`);
  let body;
  try {
    body = await response.json();
  } catch {
    throw fail(502, "the model list response is not JSON");
  }
  const items = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : Array.isArray(body) ? body : null;
  if (!items) throw fail(502, "the model list response has no data array");
  const ids = [];
  for (const item of items) {
    let id = typeof item === "string" ? item : typeof item?.id === "string" ? item.id : typeof item?.name === "string" ? item.name : "";
    // Gemini 的模型列表是 { models: [{ name: "models/gemini-…" }] }。
    if (api === "gemini") id = id.replace(/^models\//, "");
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export function mergeModelIds(provider, ids) {
  const apis = endpointApis(provider);
  provider.models = cleanModels(ids, apis, provider.models);
  return provider.models;
}

// Host gateways, per-provider conversation settings and the redacted event log.
import { h, icon, mount as fill } from "../dom.js";
import { api, request } from "../api.js";
import { state, on } from "../store.js";
import { applyProviders, resolveLang } from "../actions.js";
import { t } from "../i18n.js";
import { button, confirmDialog, copyText, dialog, errorState, skeleton, toast } from "../components/ui.js";

const tr = (zh, en) => resolveLang() === "zh" ? zh : en;
export function navLabel(id) {
  const labels = {
    overview: tr("网关总览", "Gateways"), sessions: tr("会话规则", "Session rules"),
    activity: tr("处理记录", "Session events"), detect: tr("指纹检测", "Fingerprint"),
    board: tr("检测看板", "Results board"), history: tr("检测历史", "Run history"),
    schedules: tr("定时检测", "Schedules"),
  };
  return labels[id] || t(`nav.${id}`);
}
const modes = () => ({ archive: tr("滚动归档", "Archive"), native: tr("原生压缩", "Native"), off: tr("关闭", "Off") });
const kinds = () => ({ all: tr("全部类型", "All events"), archive: tr("归档", "Archive"), native: tr("压缩信号", "Compaction signal"),
  skipped: tr("跳过", "Skipped"), error: tr("异常", "Error"), diagnostic: tr("诊断", "Diagnostics") });
const link = (label, href, cls = "") => h("a", { class: `suite-link ${cls}`, href }, label, icon("arrow", 15));
const muted = (text) => h("p", { class: "suite-note", text });
const title = (text) => h("h2", { class: "suite-heading", text });
const ruleUrl = (id) => `#/sessions?provider=${encodeURIComponent(id)}`;
const ruleFor = (config, id) => config.rules.find((rule) => rule.providerId === id);
const rules = () => request("GET", "session/rules");
function select(label, choices, current, onChange) {
  const input = h("select", { class: "input suite-select", "aria-label": label },
    choices.map(([value, text]) => h("option", { value, text })));
  input.value = current;
  input.addEventListener("change", () => onChange(input.value));
  return input;
}

function loadConfig(root, render) {
  let disposed = false;
  let release;
  async function load() {
    fill(root, skeleton(5));
    try {
      const config = await rules();
      if (!disposed) release = render(config);
    } catch (error) {
      if (!disposed) fill(root, errorState(tr("规则读取失败", "Can't load rules"), error, load));
    }
  }
  load();
  return () => { disposed = true; release?.(); };
}

function checkinSettings(site) {
  if (!site.checkin) return h("span", { class: "site-check suite-note", text: tr("无签到接口", "Unavailable") });
  const label = tr("签到设置", "Check-in setup");
  const title = `${site.name} · ${label}`;
  return button(label, {
    cls: "site-check", variant: "link", sm: true, icon: "calendar", aria: title,
    onClick() {
      const action = site.id === "openminds" ? tr("领取今日额度", "Claim daily credits") : tr("立即签到", "Check in now");
      const url = URL.canParse(site.panelUrl) ? new URL(site.panelUrl) : null;
      const panel = url?.protocol === "https:" && !url.username && !url.password ? site.panelUrl : "";
      const embedded = state.params.embedded || window.self !== window.top;
      dialog({
        title, cls: "narrow checkin-dialog",
        body: [
          h("p", {}, tr(`在 Magpie「供应商」中选择 ${site.name}，登录时选「仅面板授权」，只需填写本站签发的面板 API 令牌。`,
            `In Magpie → Providers, select ${site.name}. Choose “Panel only” and enter the panel API token issued by this site.`)),
          h("p", {}, tr(`已授权的账号可在用量卡点击「${action}」。如需验证码，请到官网完成签到。`,
            `Already connected? Select “${action}” on the usage card. If a CAPTCHA appears, finish on the provider’s website.`)),
          panel && h("code", { class: "mono", text: panel }),
        ],
        footer: panel && [
          button(tr("复制面板链接", "Copy panel link"), { icon: "copy", variant: embedded ? "primary" : "", onClick: () => copyText(panel, { title }) }),
          !embedded && h("a", { class: "btn btn-primary", href: panel, target: "_blank", rel: "noopener noreferrer" }, tr("打开面板", "Open panel"), icon("arrow", 15)),
        ],
      });
    },
  });
}

export const overview = { mount(root) {
  root.classList.add("suite");
  return loadConfig(root, (config) => {
    const metrics = h("div", { class: "suite-metrics" });
    const rows = h("div", { class: "site-list" });
    const syncStatus = h("span", { class: "suite-note", role: "status" });
    const sync = button(tr("同步模型", "Sync models"), { icon: "refresh", onClick: async () => {
      const result = await api.syncProviders();
      applyProviders(result);
      if (result.magpie?.reachable) toast(tr("已同步本机网关", "Local gateway synced"), "ok");
      else toast(tr("请检查 Magpie 网关地址和本机授权", "Check the Magpie gateway address and authorization"), "error");
    } });
    const metric = (key, label, count, detail, href) => h("a", { class: "suite-metric", href },
      h("span", { class: "metric-label" }, icon(key, 17), label, icon("arrow", 15)),
      h("strong", {}, count), h("span", { class: "metric-detail", text: detail }));
    const paint = () => {
      const sites = config.sites;
      const online = state.magpie.reachable;
      const live = new Map(state.providers.filter((p) => p.source === "magpie" && p.inGateway && online).map((p) => [p.id, p]));
      const available = sites.filter((s) => live.get(s.id)?.models?.length);
      const enabled = config.rules.filter((r) => r.mode !== "off");
      const nModels = available.reduce((sum, s) => sum + live.get(s.id).models.length, 0);
      syncStatus.textContent = online ? tr("网关已连接", "Gateway connected") : tr("本机网关待连接", "Gateway not connected");
      syncStatus.dataset.online = String(online);
      fill(metrics,
        metric("overview", tr("可用网关", "Available gateways"), [online ? available.length : "—", h("small", { text: ` / ${sites.length}` })],
          online ? tr(`已列出 ${nModels} 个模型`, `${nModels} models listed`) : tr("同步后显示可用模型", "Sync to see available models"), "#/settings/providers"),
        metric("sessions", tr("已启用的规则", "Active rules"), enabled.length,
          tr(`${enabled.filter((r) => r.mode === "archive").length} 个滚动归档`, `${enabled.filter((r) => r.mode === "archive").length} archive rules`), "#/sessions"),
        metric("detect", tr("指纹参考模型", "Reference models"), state.bank?.models?.length ?? 0,
          state.bank?.models?.length ? tr("打开检测台", "Open fingerprint tool") : tr("首次检测前下载参考库", "Get the reference bank first"), state.bank?.models?.length ? "#/detect" : "#/settings/bank"));
      fill(rows, h("div", { class: "site-row site-head" }, [tr("供应商", "Provider"), tr("可用模型", "Models"), tr("每日签到", "Daily check-in"), tr("会话规则", "Session rule")].map((text) => h("span", { text }))),
        sites.map((site) => {
          const count = live.get(site.id)?.models?.length || 0;
          const mode = ruleFor(config, site.id)?.mode || "off";
          return h("div", { class: "site-row" },
            h("div", { class: "site-identity" }, h("i", { class: count ? "online" : "" }), h("div", {},
              h("b", { text: site.name }), h("span", { class: "suite-note mono", text: site.host }))),
            h("span", { class: `site-count ${count ? "" : "suite-note"}`, text: count ? tr(`${count} 个模型`, `${count} models`) : online ? tr("未列出", "Not listed") : tr("待同步", "Unsynced") }),
            checkinSettings(site),
            h("a", { class: "site-rule", href: ruleUrl(site.id), "aria-label": `${site.name} · ${modes()[mode]}` }, modes()[mode], icon("right", 14)));
        }));
    };
    fill(root, metrics,
      h("div", { class: "suite-toolbar" }, title(tr("编程网关", "Coding gateways")), syncStatus, sync),
      muted(tr("在 Magpie 的供应商页管理账号、查看额度和签到。", "Manage accounts, view quota and check in under Providers in Magpie.")), rows);
    paint();
    const off = [on("providers", paint), on("bank", paint)];
    return () => off.forEach((fn) => fn());
  });
} };

function ruleSources(config) {
  const names = new Map(config.sites.map((site) => [site.id, site.name]));
  for (const provider of state.providers) {
    if (provider.source !== "magpie" || provider.id === "group" || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(provider.id)) continue;
    const id = provider.id.toLowerCase();
    if (!names.has(id)) names.set(id, provider.name || id);
  }
  for (const { providerId } of config.rules) if (!names.has(providerId)) names.set(providerId, providerId);
  return names;
}
const newRule = (providerId) => ({ providerId, mode: "off", maxModelTurns: 80, keepRecentModelTurns: 24, dropReasoning: true, turnLimit: 95, modelItemLimit: 95 });

export const sessions = { mount(root, route) {
  root.classList.add("suite");
  return loadConfig(root, (config) => {
    const names = ruleSources(config);
    let current = route.query.get("provider");
    // A historical provider can outlive its rule and catalog entry. Only an edit creates a draft.
    const fromEvent = route.query.get("from") === "activity";
    if (fromEvent && current && current !== "group" && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(current) && !names.has(current)) {
      names.set(current, current);
    }
    if (!names.has(current)) current = names.keys().next().value;
    const drafts = new Map(config.rules.map((rule) => [rule.providerId, { ...rule }]));
    const details = h("div", { class: "rule-editor" });
    const listedOnly = h("input", { type: "checkbox" });
    const searchLabel = tr("搜索供应商名称或 ID", "Search providers by name or ID");
    const search = h("input", { type: "search", class: "input rule-search", placeholder: searchLabel, "aria-label": searchLabel });
    const listed = () => new Map(state.providers.filter((p) => p.source === "magpie" && p.inGateway && state.magpie.reachable).map((p) => [p.id.toLowerCase(), p]));
    const list = h("div", { class: "rule-list" });
    const diagnostics = h("input", { type: "checkbox", checked: config.diagnostics });
    const status = h("span", { class: "suite-note", role: "status" });
    let saving = false;
    const save = button(tr("保存规则", "Save rules"), { variant: "primary", icon: "check", disabled: true, onClick: async () => {
      for (const [id, rule] of drafts) {
        const { maxModelTurns: max, keepRecentModelTurns: keep, turnLimit, modelItemLimit } = rule;
        if (![max, keep, turnLimit, modelItemLimit].every(Number.isInteger) || max < 2 || max > 95 || keep < 1 || keep >= max ||
            turnLimit < 1 || turnLimit > 1000 || modelItemLimit < 0 || modelItemLimit > 1000) {
          current = id;
          listedOnly.checked = false;
          search.value = "";
          showListed();
          details.querySelector(":invalid")?.reportValidity();
          throw new Error(`${names.get(id)} · ${tr("请检查阈值和保留数量", "Check thresholds and retained items")}`);
        }
      }
      saving = true;
      panel.disabled = true;
      try {
        const saved = await request("PUT", "session/rules", { body: { revision: config.revision, diagnostics: diagnostics.checked, rules: [...drafts.values()] } });
        config = saved;
        drafts.clear();
        for (const rule of config.rules) drafts.set(rule.providerId, { ...rule });
        status.textContent = tr("已保存，下次请求生效", "Saved for the next request");
        save.disabled = true;
        draw();
      } catch (error) {
        if (error.status === 409) throw new Error(tr("其他窗口已更改规则，请刷新页面后再编辑", "Rules changed in another window. Refresh before editing."));
        throw error;
      } finally {
        saving = false;
        panel.disabled = false;
      }
    } });
    function markDirty() {
      save.disabled = false;
      status.textContent = tr("有未保存的更改", "Unsaved changes");
    }
    diagnostics.addEventListener("change", markDirty);
    function matchingSites() {
      const live = listed();
      const term = search.value.trim().toLowerCase();
      return [...names].filter(([id, name]) => (!listedOnly.checked || live.has(id)) &&
        (!term || id.includes(term) || name.toLowerCase().includes(term)));
    }
    function drawList(entries = matchingSites()) {
      if (!entries.length) {
        fill(list, muted(search.value.trim() ? tr("没有匹配的供应商", "No matching providers") :
          tr("网关尚未列出可用供应商", "The gateway has no listed providers")));
        return;
      }
      fill(list, entries.map(([id, name]) => {
        const mode = drafts.get(id)?.mode || "off";
        return h("button", { type: "button", class: "rule-site", "aria-pressed": String(current === id), onClick: () => {
          if (current === id || saving) return;
          current = id;
          draw();
        } }, h("b", { class: "ellipsis", text: name }), h("span", { text: modes()[mode] }));
      }));
    }
    function draw(entries = matchingSites()) {
      drawList(entries);
      details.hidden = !entries.length;
      if (details.hidden) return;
      const active = list.querySelector('[aria-pressed="true"]');
      if (active && list.scrollWidth > list.clientWidth) {
        list.scrollLeft = active.offsetLeft - 10;
      }
      const rule = drafts.get(current) || newRule(current);
      const update = (field, value) => {
        rule[field] = value;
        drafts.set(rule.providerId, rule);
        markDirty();
      };
      const numeric = (field, label, min, max, hint) => {
        const input = h("input", { class: "input mono", type: "number", value: rule[field], name: field, min, max, step: 1, required: true, "aria-label": label });
        input.addEventListener("input", () => {
          update(field, input.valueAsNumber);
          if (field === "maxModelTurns") details.querySelector('[name="keepRecentModelTurns"]').max = Math.max(1, rule.maxModelTurns - 1);
        });
        return h("label", { class: "rule-number" }, label, input, muted(hint));
      };
      const modeBar = h("div", { class: "rule-modes" }, Object.entries(modes()).map(([mode, label]) =>
        h("button", { type: "button", "aria-pressed": String(rule.mode === mode), onClick: () => {
          if (mode === rule.mode) return;
          const invalid = details.querySelector(":invalid");
          if (invalid) {
            invalid.reportValidity();
            return;
          }
          update("mode", mode);
          draw();
        } }, label)));
      let fields;
      if (rule.mode === "archive") fields = [
        muted(tr("把较早的对话和工具记录整理成历史消息，保留近期原生条目。归档按模型条目和用户消息分别计数，长文本仍会消耗上下文。", "Pack older text and tool records into history messages. Model items and user messages are counted separately. Long text still uses context.")),
        h("div", { class: "rule-fields" },
          numeric("maxModelTurns", tr("归档阈值", "Archive threshold"), 2, 95, tr("2 至 95，建议 80", "2–95, default 80")),
          numeric("keepRecentModelTurns", tr("保留近期条目", "Keep recent items"), 1, rule.maxModelTurns - 1, tr("至少 1，须小于归档阈值", "At least 1, below threshold"))),
        h("label", { class: "suite-check" }, h("input", { type: "checkbox", checked: rule.dropReasoning, onChange: (e) => update("dropReasoning", e.target.checked) }),
          tr("归档时去除历史推理条目", "Drop reasoning items when archiving")),
      ];
      else if (rule.mode === "native") fields = [
        muted(tr("适用于带线程和窗口标识的 Codex 请求。达到任一阈值后，将成功回复的 total_tokens 提高到 10 亿来触发压缩。客户端显示的总数会偏高。", "For Codex requests with thread and window IDs. At either threshold the successful reply’s total_tokens rises to 1 billion to prompt compaction. Client totals will be inflated.")),
        h("div", { class: "rule-fields" },
          numeric("turnLimit", tr("请求尝试次数", "Request attempts"), 1, 1000, tr("1 至 1000，含失败请求", "1–1000, includes failed attempts")),
          numeric("modelItemLimit", tr("模型条目上限", "Model items"), 0, 1000, tr("0 关闭条目计数触发", "0 disables this trigger"))),
      ];
      else fields = muted(tr("此供应商的请求和回复将直接通过。", "Pass through this provider’s requests and responses."));
      const live = listed().get(current);
      const count = live?.models.length ?? 0;
      const responses = live?.models.some((model) => model.apis?.includes("responses"));
      const label = count ? tr(`${count} 个模型`, `${count} models`) + (responses ? " · Responses" : "") : "";
      fill(details, h("div", { class: "rule-identity" }, title(names.get(current)), h("code", { class: "suite-note", text: current }),
        h("span", { class: "suite-note", text: label })), modeBar, fields);
    }
    const showListed = () => {
      const entries = matchingSites();
      if (entries.length && !entries.some(([id]) => id === current)) current = entries[0][0];
      draw(entries);
    };
    search.addEventListener("input", showListed);
    listedOnly.addEventListener("change", showListed);
    const panel = h("fieldset", { class: "rule-panel" },
      h("div", { class: "suite-toolbar rule-filter" },
        search,
        h("label", { class: "suite-check" }, listedOnly, tr("仅显示网关已列出的供应商", "Listed providers only")),
        button(tr("同步模型", "Sync models"), { icon: "refresh", sm: true, onClick: async () => applyProviders(await api.syncProviders()) })),
      h("div", { class: "rules-layout" }, list, details),
      h("div", { class: "suite-toolbar" }, h("label", { class: "suite-check" }, diagnostics, tr("记录常规请求的诊断计数", "Log routine request metrics")), status, save));
    fill(root, h("div", { class: "suite-toolbar" }, title(tr("按供应商设置", "Configure each provider")), link(navLabel("activity"), "#/activity")),
      muted(tr("规则仅用于 Responses。自动切换线路时，以实际处理请求的供应商为准。", "Rules apply to Responses requests at the provider selected for each attempt.")), panel);
    draw();
    if (fromEvent) list.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return on("providers", () => {
      for (const [id, name] of ruleSources(config)) names.set(id, name);
      if (details.contains(document.activeElement)) drawList();
      else showListed();
    });
  });
} };

const count = (n) => Number.isFinite(n) ? n.toLocaleString() : "—";

function eventSummary({ total, summary }) {
  const metrics = [
    [tr("筛选总数", "Matching events"), total],
    [tr("估算归档请求", "Estimated archived requests"), summary?.archivedRequests],
    [tr("原生压缩信号", "Compaction signals"), summary?.nativeSignals],
    [tr("请求失败", "Failed requests"), summary?.failedRequests],
  ];
  return h("dl", { class: "event-summary", "aria-label": tr("筛选结果汇总（所有页）", "All matching pages") },
    metrics.map(([label, value]) => h("div", {}, h("dt", { text: label }), h("dd", { text: count(value) }))));
}

function eventProgress(item) {
  const ratio = (value, limit) => `${count(value)} / ${count(limit || undefined)}`;
  if (item.mode === "native") {
    const attempts = ratio(item.attempts || undefined, item.turnLimit);
    const labels = [tr(`请求尝试 ${attempts}`, `Attempts ${attempts}`)];
    if (item.modelItemLimit) labels.push(tr(`模型条目上限 ${count(item.modelItemLimit)}`, `Model item limit ${count(item.modelItemLimit)}`));
    return labels.join(" · ");
  }
  const models = item.modelItemsForThreshold ?? (item.modelItemsSentBefore || item.modelTurnsBefore);
  const measured = item.modelItemsForThreshold != null || models || item.userTurnsBefore || item.code === "below_threshold";
  const modelProgress = ratio(measured ? models : undefined, item.maxModelTurns);
  const userProgress = ratio(measured ? item.userTurnsBefore : undefined, item.maxModelTurns);
  return tr(`模型条目 ${modelProgress} · 用户消息 ${userProgress}`, `Model items ${modelProgress} · User messages ${userProgress}`);
}

function eventDetail(item) {
  const pair = (before, after) => `${count(before)} → ${count(after)}`;
  const rows = item.mode === "archive" ? [
    [tr("模型条目", "Model items"), pair(item.modelTurnsBefore, item.modelTurnsAfter)],
    [tr("用户消息", "User messages"), pair(item.userTurnsBefore, item.userTurnsAfter)],
    [tr("本次归档条目", "Items in this archive"), count(item.archivedItems)],
    [tr("归档周期", "Epoch"), count(item.epoch)],
    [tr("发送的模型条目", "Model items sent"), pair(item.modelItemsSentBefore, item.modelItemsSentAfter)],
    [tr("缓存键轮换", "Cache key rotated"), item.cacheKeyRotated ? tr("是", "Yes") : tr("否", "No")],
  ] : [];
  rows.push(
    [tr("输入 / 输出", "Input / output"), `${count(item.usage?.input)} / ${count(item.usage?.output)}`],
    [tr("缓存 / 推理", "Cached / reasoning"), `${count(item.usage?.cached)} / ${count(item.usage?.reasoning)}`],
    [tr("缓存命中率", "Cache hit rate"), item.usage?.input ? `${(100 * item.usage.cached / item.usage.input).toFixed(1)}%` : "—"],
    [tr("耗时", "Duration"), `${count(item.durationMs)} ms`],
    [tr("事件代码", "Code"), item.code || "—"],
  );
  return h("dl", { class: "event-fields" }, rows.map(([label, value]) => h("div", {}, h("dt", { text: label }), h("dd", { class: "mono", text: value }))));
}

export const activity = { mount(root) {
  root.classList.add("suite");
  let provider = "";
  let kind = "all";
  let page = 1;
  let pageSize = 10;
  let serial = 0;
  let revision;
  let loading = false;
  let clearMatches;
  const main = h("section", { class: "event-main" }, skeleton(4));
  fill(root, h("div", { class: "suite-toolbar" }, title(tr("会话事件", "Session events")), link(navLabel("sessions"), "#/sessions")),
    muted(tr("每条记录显示当次请求的计数与阈值。归档按请求中的供应商估算，自动切换线路后可能不同。", "Each row shows the counts and thresholds for that request. Archive estimates use the requested provider. Fallbacks may differ.")), main);
  async function remove(item, total) {
    const filter = { provider, kind };
    const message = item ? `${item.provider} · ${item.time}` : `${provider || tr("所有供应商", "All providers")} · ${kinds()[kind]} · ${total}`;
    if (!await confirmDialog({ title: item ? tr("删除这条记录？", "Delete event?") : tr("删除所有符合筛选的记录？", "Delete matching events?"),
      message, confirm: tr("删除", "Delete"), danger: true })) return;
    if (item) await request("DELETE", `session/events/${encodeURIComponent(item.id)}`);
    else await request("POST", "session/events/clear", { body: { ...filter, confirm: true } });
    await load();
  }
  async function load(poll = false) {
    const token = ++serial;
    loading = true;
    if (poll !== true && clearMatches) clearMatches.disabled = true;
    try {
      const result = await request("GET", "session/events", { query: { provider, kind, page, pageSize, since: poll === true ? revision : undefined } });
      if (serial !== token || result.unchanged) return;
      revision = result.revision;
      const expanded = new Set([...main.querySelectorAll("details[open]")].map(el => el.dataset.id));
      page = result.page;
      const totalPages = Math.max(1, result.totalPages);
      if (page > totalPages) { page = totalPages; return load(); }
      const ids = [...new Set([provider, ...result.providers])].filter(Boolean);
      clearMatches = button(tr("清除筛选结果", "Delete matches"), { icon: "trash", variant: "ghost", disabled: !result.total, onClick: () => remove(null, result.total) });
      const tools = h("div", { class: "event-controls" },
        select(tr("供应商", "Provider"), [["", tr("所有供应商", "All providers")], ...ids.map((id) => [id, id])], provider, (v) => { provider = v; page = 1; load(); }),
        select(tr("类型", "Type"), Object.entries(kinds()), kind, (v) => { kind = v; page = 1; load(); }),
        button(tr("刷新", "Refresh"), { icon: "refresh", onClick: load }), clearMatches);
      const entries = result.items.map((item) => h("div", { class: "event-row" }, h("details", { dataset: { id: item.id }, open: expanded.has(item.id) },
        h("summary", {}, icon("right", 15),
          h("span", { class: "event-heading" }, h("b", { text: item.provider }),
            h("span", { text: item.code === "cleaned" ? tr("清理", "Cleanup") : kinds()[item.kind] || item.kind }),
            h("span", { class: "suite-note", text: item.status === "failed" ? tr("失败", "Failed") : item.estimated ? tr("估算", "Estimated") : tr("完成", "Completed") })),
          h("time", { class: "mono suite-note", text: new Date(item.time).toLocaleString(resolveLang() === "zh" ? "zh-CN" : "en-US") }),
          h("span", { class: "event-progress", text: eventProgress(item) })),
        eventDetail(item)), h("div", { class: "event-actions" },
          h("a", { href: `${ruleUrl(item.provider)}&from=activity`, "aria-label": `${item.provider} · ${navLabel("sessions")}` }, tr("规则", "Rules")),
          button("", { title: tr("删除记录", "Delete event"), icon: "trash", variant: "ghost", onClick: () => remove(item) }))));
      const pager = h("div", { class: "event-pager" },
        select(tr("每页条数", "Page size"), [10, 20, 50].map(n => [String(n), tr(`${n} 条 / 页`, `${n} per page`)]), String(pageSize), (v) => { pageSize = Number(v); page = 1; load(); }),
        button("", { title: tr("上一页", "Previous"), icon: "left", disabled: page <= 1, onClick: () => { page--; return load(); } }),
        h("span", { class: "mono", text: `${page} / ${totalPages}` }),
        button("", { title: tr("下一页", "Next"), icon: "right", disabled: page >= totalPages, onClick: () => { page++; return load(); } }));
      fill(main, tools, eventSummary(result), entries.length ? entries : h("div", { class: "suite-empty" }, icon("activity", 32), title(tr("暂无记录", "No events")),
        muted(tr("当前筛选下没有会话事件。可在会话规则中启用常规请求诊断。", "No events match these filters. Enable routine metrics in Session rules for more detail."))), pager);
    } catch (error) {
      if (serial === token) {
        revision = undefined;
        fill(main, errorState(tr("记录读取失败", "Can't load events"), error, load));
      }
    } finally {
      if (serial === token) loading = false;
    }
  }
  load();
  const poll = setInterval(() => {
    if (!document.hidden && !loading && !document.querySelector("dialog[open]")) load(true);
  }, 5000);
  return () => { serial++; clearInterval(poll); };
} };

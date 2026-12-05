# dsh-workbuddy-hub

A DeepSeek Harness plugin that puts the **local workbuddy2api-hub gateway** in the DSH
left sidebar: one rail icon, one central panel, eight modules.

The gateway itself is a separate Python process
([workbuddy2api-hub](https://github.com/niyouqianma/workbuddy2api-hub)). It exposes an
OpenAI-compatible data plane plus a password-guarded panel API. This plugin is a **console
for the panel API** — it does not replace the gateway, does not proxy chat traffic, and does
not touch the gateway's account or usage files.

Verified against gateway **v2.1.3** (the portable build this was developed on) and
**v2.3.5** (the current release). Every route added after v2.1.3 is optional at runtime: the
cards that need it simply do not render on an older gateway, so one plugin version serves
both.

## Modules

| Tab | What it shows | Gateway endpoints |
|---|---|---|
| 总览 Overview | Gateway reachability **and build**, panel session state, account readiness, credit balance, today's requests and tokens, the 8 most recent requests (with a 降级 marker when a fallback model served one), scheduler state, outbound TLS route, media pool | `/health`, `/v1/balance-summary`, `/usage/recent`, `/scheduler` |
| 网关 Gateway | Exit-realm switch, outbound TLS fingerprint, pricing service, model aliases (read + enable switch), proxy exit slots, ready-model distribution | `/realm`, `/settings`, `/proxy/slots`, `/pricing`, `/catalog/refresh`, `/pricing/refresh` |
| 账号 Accounts | The account pool with the state that decides whether an account can serve — including **不可续期** (a revoked refresh token) and **临期积分** — filters for realm, state, pool, error code and free text; per-account enable/disable, test, check-in and delete; bulk actions; and **模型倍率**, a side-by-side reading of both exits' multipliers with change detection | `/accounts`, `/accounts/set`, `/accounts/set-all`, `/accounts/test`, `/accounts/checkin`, `/accounts/credits`, `/accounts/delete` |
| 用量 Usage | Token/credit/request totals, success rate, cache hit rate, 24-hour token and request distribution, per-account aggregation, a pageable request list filterable by outcome, account, model and key, **latency percentiles** computed gateway-side, and the **credits-per-100M-tokens trend** | `/usage/recent`, `/usage/by-account`, `/usage/remaining`, `/usage/perf`, `/usage/model-credit-trend` |
| 自动化 Automation | Scheduler toggle and manual run, bulk check-in / night run / cat travel / streak bonus / claim, growth-task progress per account, **成长计划连登天数** (the streak the 连登档位 is redeemed against) beside **加油站签到连签** (the Buddy sign-in streak) | `/scheduler`, `/scheduler/toggle`, `/scheduler/trigger`, `/tasks`, `/tasks/run`, `/tasks/night`, `/tasks/travel`, `/tasks/streak-bonus`, `/tasks/claim`, `/accounts/checkin`, `/quota-scan/run` |
| 设置 Settings | Plugin connection (gateway URL, panel password, poll interval, auto-login, **update repository**), gateway process start/stop, the gateway's own settings (statistics timezone, model aliases), read-only API key list | Host `/api/workbuddy-hub/*`, `/settings`, `/settings/save` |
| 日志 Logs | Level and keyword search, auto-refresh, **export**, clear, log-store statistics | `/logs`, `/logs/export`, `/logs/clear` |
| 更新 Updates | Version comparison against the maintained repository, release notes, **an 采纳建议 table that classifies every note between the running build and the newest release (CodeArts always skipped)**, opt-in daily checks, install/rollback **through the gateway's own update chain**, task progress, data-backup export, version history, manual update steps | Host `/api/workbuddy-hub/update*`, `/updates`, `/updates/check`, `/updates/install`, `/updates/rollback`, `/updates/backups`, `/settings/data-backup*` |

## The 更新 module

The gateway ships its own updater (`wb_updates.py` + `wb_update_portable.py`), and this
plugin deliberately does **not** replace it. Two different processes answer the two halves
of "am I out of date, and how do I fix it":

**Discovery is this plugin's job.** `lib/updates.js` asks GitHub (or a JSON manifest, a
local manifest, or npm) for the newest stable release and compares it against **the gateway
build, read at check time** from the `Server: wb-proxy/X.Y.Z` header that `/health` returns.
Reading it at check time — not at plugin start — is what lets the panel notice a gateway that
was upgraded underneath it.

This split exists because of a concrete failure: an installation made from the **v2.0.1 /
v2.1.x portable package** ships `wb_updates.DEFAULT_REPOSITORY =
ardeyouxipianyi/workbuddy2api-hub`, a repository that no longer exists. Its 检查更新 answers
`HTTP 404`, so the panel would show "check failed" forever while a newer release is plainly
available. Discovery here points at
[niyouqianma/workbuddy2api-hub](https://github.com/niyouqianma/workbuddy2api-hub) instead.

**Installation stays the gateway's job**, because only the running process knows its port,
its package layout and its retained backups. `POST /updates/install` drives a detached
helper that downloads the release zip, verifies `SHA256SUMS`, backs up the managed files,
stops the gateway, swaps them, restarts and health-checks — rolling back if the new build
never answers. The panel queues that request and reports each step the gateway publishes
(`queued → downloading → verifying → backing_up → stopping → applying → restarting →
checking → succeeded`).

The panel never claims a version changed until the gateway comes back *reporting* it.

### Making the gateway's own updater work again

The stale repository is only fixable by starting the gateway with `WB_UPDATE_REPO` pointed at
the maintained one, so **设置 → 更新仓库** stores that value and the Host passes it as an
environment variable each time it starts the gateway. Nothing inside the gateway checkout is
edited.

A repository only reaches a *running* process at start, so the panel shows the mismatch
honestly: if the configured repository differs from the one the running gateway was started
with, the install button is disabled with **需重启网关** rather than silently pretending the
setting took effect.

Installing stops and restarts the gateway, so it takes two clicks. The data directories
(`accounts/`, `usage/`) are not part of the update package.

### Checking policy

Background checks are **off by default**: with no preference saved the plugin sends no
request at all. Turning them on adds one check shortly after boot and one per 24 hours
afterwards, with a startup budget of six checks per hour so a crash-restart loop cannot burn
the anonymous GitHub quota. A failed check is never fatal — it becomes one short reason in
the status and leaves the previous answer standing. Only safe fields are persisted: last
attempt, last success, the release version and its page. No response bodies, no headers, no
credentials.

### 采纳建议 — which notes this panel actually takes

The release body is the **gateway's** changelog, but this plugin is a console for the
gateway's management API, not the gateway. So the 更新 page classifies every note
between the running build and the newest release into three verdicts, each tagged
with its version:

| Verdict | Meaning | Examples |
|---|---|---|
| 跳过 | Outside this panel's coverage — the gateway gains the feature, the panel shows nothing for it | **CodeArts**（页面已移除）、语音 TTS/ASR、图片去水印 / 文本嵌入 / MCP、智能体 |
| 已在用 | The panel already surfaces this | 临期积分徽章、不可续期诊断、fallback_from 降级徽章、积分换算趋势、性能分位、数据备份 |
| 可采纳 | A gateway improvement the panel can surface a little better | 日志查询提速、用量列表加载、连登 / 签到排程、默认出口、IP 黑名单 |

**CodeArts is skipped unconditionally.** The panel's CodeArts page was removed
deliberately; those capabilities live only in the gateway's own dashboard, and
rebuilding that surface would mean maintaining a second UI for a feature this panel
does not operate. `update-adopt-check.mjs` enforces both halves of that rule: every
CodeArts note classifies as `skip`, and `06b-codearts.js` must not exist.

This table never changes what the gateway upgrade installs — installing v2.3.5+ still
gives the gateway all its features. It only tells the reader which of those features
this panel will show them.

## 模型倍率 (model multipliers)
The upstream reprices models whenever it likes, and the same model id can cost a different
multiplier on each exit. The 账号 → **模型倍率** tab answers both questions at once:

- **双版倍率对照** pairs 国内版 and 国际版 by model id, so a discrepancy is one row instead of a
  memory test. Differences sort first; a model on only one exit is labelled so, never shown as a
  price gap.
- **本次刷新检出的变价** lists what moved since the previous reading (added / removed / repriced).
- **变价历史** keeps the last 20 non-empty readings.

`向上游刷新` asks the gateway to re-pull its own catalogue (`/catalog/refresh`, rate limited by the
gateway to once per 30 s per exit); `重新读取` only re-reads what the gateway already has. Each
reading is stored by the Host in `<$DSH_HOME>/workbuddy-hub/models.json`, so the comparison
survives a page reload — a browser-only snapshot would forget what it was diffing against.

**A background watcher keeps the snapshots warm** every 15 minutes by default (设置 → 模型倍率巡检间隔,
`0` disables). It only re-reads `/v1/models`, which the gateway answers from its own 300-second
cache — it never triggers an upstream pull, so the upstream WAF sees exactly the traffic it would
see without this plugin. Disabling the plugin stops it.

`credits` is written loosely upstream: alongside `x0.11` it ships `x0.34 credits` and
`x1.33 credits`. Both parsers here (Host and client) take the leading number, so a wordy entry
keeps its multiplier instead of silently rendering as unparsable text.

## Where the password goes

The panel password never reaches page JavaScript. It is stored by the **Host half** at
`<$DSH_HOME>/workbuddy-hub/config.json`, exchanged there for a gateway session token, and that
token is held in memory. The browser calls one Host route, `/api/workbuddy-hub/call`, whose
allow-list admits the gateway's management prefixes only — the OpenAI data plane (`/v1/chat/completions`,
`/v1/responses`, `/v1/images/*`, `/v1/videos/*`) is deliberately not reachable through it.

When the gateway restarts it forgets panel tokens; the Host notices the `401`, logs in again once,
and retries, so a gateway restart does not require you to re-enter anything.

One route hands a *file* to the browser rather than JSON: `/api/workbuddy-hub/download`. It
streams the gateway's response and is restricted to a positive list of two paths — the data
backup archive and the log export — so it can never be asked to fetch a data-plane or
management route.

## Setup

The plugin can start the gateway for you — you do not need to run a launcher script first.

1. Open the **WorkBuddy 中枢** rail icon.
2. If the gateway is not running, open **设置 → 网关进程** and press **启动网关**.
   The Host locates the gateway checkout automatically (it looks for a directory
   containing `wb_proxy.py` under `%USERPROFILE%\WorkBuddy`, `%USERPROFILE%\Downloads`,
   `$DSH_HOME/workbuddy-gateway` and any root named by `WB_GATEWAY_PARENT`, or you can
   point at one with **网关目录** / the `WB_GATEWAY_DIR` environment variable).
3. Enter the panel password once when prompted, or save it under **设置 → 插件连接**.

### How the gateway is started

- **Gateway directory** — discovered on first load and re-discovered if the stored
  directory disappears. **重新探测目录** forces another search; saving an explicit
  path makes it user-owned instead.
- **Command** — `python/python.exe -m wb_proxy --port <gateway port>` using the
  Python runtime that ships inside the gateway directory, so no system Python and
  no extra console window is needed. Setting **启动脚本** overrides this with a
  `.bat` / `.ps1` launcher.
- **Start reports readiness** — the Host polls `/health` for up to 12 s and tells
  you whether the gateway actually answered, not just whether a process spawned.
- **Stop** — only a process this plugin started can be stopped from the panel.

## Credit balances and why they refresh after an action

The gateway keeps each account's balance as a **snapshot** it re-reads from upstream
only on request. `GET /accounts` and `GET /accounts/credits/grants` both serve that
snapshot, and the daily-benefit routes (`/accounts/checkin`, `/accounts/daily-chat`,
`/tasks/travel`, `/tasks/streak-bonus`, `/tasks/claim`) write the benefit without
re-reading it. So reloading those reads after a sign-in shows the balance from
*before* the sign-in — the credit landed upstream, but the panel number never moves.

Every credit-granting action here is therefore two steps: the action, then
`POST /accounts/credits` for exactly the accounts it touched, then the panel reload.
The notice reports the observed change (`积分已到账 +100 积分`) rather than only
claiming a refresh happened, and a sign-in the upstream answered with
"今天已签到" is reported as such instead of as a fresh award.

`POST /accounts/credits` with a `uids` list refreshes those accounts only. A bare
call sweeps the whole pool at one paced upstream request per account, so the panel
always names its targets; the explicit **刷新积分** buttons (总览, 账号, 自动化) are
how a full sweep is asked for. A `busy: true` reply means another sweep is running
and nothing was refreshed — that is reported as a failure to refresh, never as
success.

A balance that still disagrees with the upstream after a refresh is usually a stale
read outside this panel: the gateway also refreshes on its own schedule
(`credits_refresh_hours`, 12 h by default, one account per 30-min tick), and a
hand-run refresh is the way to bypass it.

## Limitations

- The gateway's model catalog (`/v1/models`) is API-key protected, so the Gateway tab reports
  ready-model counts from `/health` rather than the full catalog; the alias table comes from
  `/settings`.
- API keys are read-only here. Create and rotate them in the gateway's own dashboard
  (`http://127.0.0.1:8788/`), so two writers cannot race the same list.
- Tasks that must be completed for real in the phone app are surfaced but never simulated,
  matching the gateway's own policy.
- The request list totals come from the gateway's bounded back-scan; when it truncates, the panel
  says "已扫描 N 行 · 命中 M 条" instead of pretending to know the full total.
- **Two streaks, two programs — the panel shows both and never merges them.**
  `成长计划连登天数` comes from `/tasks.summary.streak_days` and is the streak the
  7d/14d/28d 连登档位 is redeemed against, so the number and the tier status always come
  from the same snapshot. `加油站签到连签` comes from each account's own sign-in record
  (`credits.checkin.streak_days` on `/accounts`) and measures the Buddy 加油站 sign-in
  program. They legitimately disagree — a 1-day growth streak beside a 43-day sign-in
  streak is a real state, not a bug — and neither is ever replaced by a placeholder, so
  no tile loses the gateway's own values.
- **成长计划连登 resets with the calendar month.** The upstream payload carries
  `month_total_days` and `remaining_days`; on 2026-12-01 it read `days: 1,
  month_total_days: 1` while the 热度图 still held 24 straight days of activity. So the
  tile is small on the 1st by design, and it says so (「再连登 N 天解锁…」 plus a
  month-reset note near the start of the month) instead of looking like lost data. The
  streak that does *not* reset monthly is the one beside it, `加油站签到连签`.
- Features that arrived after v2.1.3 — latency percentiles, the credit-per-token trend, data
  backup and the log export, plus `nonRenewable` and `fallback_from` — are read through probes
  that treat a `404` as "this gateway does not have it yet". The card is then absent rather than
  broken; the 更新 page is the way to get a gateway that has them.
- This plugin discovers releases but never installs them itself. A deployment whose gateway
  cannot run its own updater (no portable helper, no systemd unit, no external executor)
  gets release discovery plus the manual steps, not a one-click upgrade.

## Colours

The panel uses the supplied 色彩配置, scoped to this plugin's own surface — it does **not**
override the host's `--dsw-alias-*` tokens, so the rest of the DSH GUI keeps its theme.

| Role | Light | Dark |
|---|---|---|
| Accent | `#4f46e5` | `#8b93f8` |
| Success / warning / error | `#0d814b` / `#a56006` / `#ce3a30` | `#3ddc97` / `#f0b357` / `#f0736a` |
| Page / card / inset | `#f4f6f9` / `#ffffff` / `#f7f9fc` | `#0d111a` / `#151b26` / `#1b2230` |
| Text / secondary text | `#101828` / `#667085` | `#eef2f8` / `#98a2b3` |
| Border | `#e3e7ee` | `#262e3d` |
| On accent (button label) | `#ffffff` | `#0d111a` |

All text pairs measure at or above WCAG AA (≥ 4.5:1); the page/card/inset steps (1.08 / 1.05)
are deliberate surface hierarchy, not contrast targets. Controls carry the inset fill plus a
`#c3ccdb` outline so a button on a white card still reads as a control.

The variables live on `.wbx-page`, the element the panel actually renders, and the dark variant
keys off `data-wbx-theme` on that same element. Keep those two in agreement: a palette declared
on a class no component applies leaves every `var(--wbx-*)` undefined.

## Development

The browser half is generated:

```sh
node scripts/build-client.mjs   # src/client/*.js -> client.js
node scripts/check.mjs          # lint + build + syntax + the checks below
```

`scripts/check.mjs` runs, in order: the static client lint, the build, a syntax
check, then one script per invariant that has broken before —

| Check | Guards |
|---|---|
| `updates-check.mjs` | discovery compares against the *gateway* build, install asks the gateway to check first, every post-v2.1.3 route degrades on an older gateway, the download route keeps its positive list |
| `update-adopt-check.mjs` | the 采纳建议 table covers the whole jump (not one release), every CodeArts note is `skip`, and the panel still has no CodeArts page |
| `test/models.mjs` | multiplier parsing (`x1.33 credits`), per-exit diffing, first-reading-is-not-a-change, the background watcher, bounded history |
| `streak-check.mjs` | 成长计划连登 and 加油站签到连签 are shown as two labelled numbers, each from its own source, and no growth-derived tile is replaced by a placeholder |
| `test/updates.mjs` | the release-discovery contracts: version ordering, source validation, opt-in background checks, the startup budget, safe persistence |
| `test/host-routes.mjs` | boots the Host half in-process and drives its real routes (including the loopback guard, the `/call` traversal refusal and a real streamed file download) |
| `realm-sharing-check.mjs` | 总览 → 网关 share one realm value |
| `credit-settle-check.mjs` | every credit-granting action refreshes the accounts it touched, and the reload happens *after* the refresh |
| `default-limit-check.mjs` | all three lists open at 10 rows |
| `account-layout-check.mjs` | the account action column stays exactly two lines |
| `css-cascade-check.mjs` | filled buttons keep white labels |
| `auth-persistence-check.mjs` | the cached panel token survives a DSH restart |
| `credit-settle-live-check.mjs` | drives the real `settleCredits()` against the running gateway: sign in, refresh, and confirm the reported delta matches an independent re-read |
| `credit-ui-check.mjs` | the snapshot line, the manual refresh and the receipts are actually on screen |
| `render-check.mjs` | every module renders against live gateway payloads |

The two live checks and `render-check.mjs` need the gateway running and a DSH Web host
reachable (`DSH_WEB_URL`, else the common ports). `--fast` skips those;
`test/host-routes.mjs` needs only the gateway.

## License

MIT.

## 添加账号 (adding accounts)

账号 → **添加** opens a dialog that drives the gateway's whole OAuth flow:

1. `POST /accounts/login/start` returns `{ state, authUrl }`;
2. the dialog shows **authUrl** as a real link (a tab is opened too, but `window.open` is blocked in
   many contexts, so the link is the mechanism) and polls `GET /accounts/login/poll?state=…` every 2s;
3. on `status: ok` the account is in the pool and the list refreshes; on `error` / `expired` the
   dialog explains why and offers 重新开始.

The poll is bounded at 5 minutes and stops when the dialog closes. `取消登录` calls
`/accounts/login/cancel` so an abandoned state does not linger on the gateway.

Realm (国内版 / 国际版), client identity (CLI / desktop / VS Code) and an optional proxy exit are
chosen before starting. `+ API Key` and `导入` remain separate — they add credentials rather than
perform an interactive login.

### 真实报价：为什么要单独一列

`/v1/models` 是网关的**策展视图**，它和上游实际收费可能不一致，原因有两个：

1. `merge_catalog()` 有一个保护规则（issue #774）：live 目录返回的 `x0.00` 不允许覆盖内置表里「已知付费」的倍率。这条规则在国际版确实按 0.11x 计费时是对的，但上游后来又把 DeepSeek Flash 改回免费，规则就变成了隐瞒降价。
2. `modelPromotions[]`（「Free now」限时活动的来源）网关**完全不解析**，所以限时免费窗口在面板 API 里根本看不到。

两者都在原始 `/v3/config` 响应里，网关每次成功拉取都会把它存档到
`catalog/product-config-<realm>.json`。插件读这份存档，得出：

- **上游价** — 应用活动后的真实倍率，同时保留 `listCredits` 原价；
- **活动列表** — 名称、适用模型、折后价、截止时间（`active` / `upcoming` / `expired`）；
- **免费/付费配对** — 来自上游自己的 `productFeaturesConfig.ModelRateLimitCap.lines`，
  `freeId` / `paidId` 是权威声明，不靠猜名字后缀。

表格里「网关价 ≠ 上游价」会标红加 `≠`，因为那正是要看见的差异。

### 免费优先路由：先免费，没有免费才用付费

网关的自动候选顺序是「首选模型 → 免费模型」，而国际版的首选是 DeepSeek Flash，
网关自己的 `INTL_MODEL_ALIASES` 又把 `deepseek-v4.1-flash` 改写成付费的
`deepseek-v4.1-flash-sg`。结果：第一个候选永远花钱，后面的免费候选永远轮不到。

**判定「免费」必须看出站 ID，不能看请求 ID** —— `flash` 标价 0，出手却是 `-sg`（0.11x），
所以它算付费。`freeFirstOrder()` 就是这么算的，并把付费的首选降到免费块之后。

确认后可以把顺序写入网关的 `daily_chat_models`（网关会**严格按此顺序**尝试），
或点「恢复自动」清空回到自动模式。设置环境变量 `WB_INTL_MODEL_ALIAS=0` 并重启网关，
`flash` 才会真的走免费通道——但那是网关运行方式的改动，面板只做提示，不代劳。

### 国际版 DeepSeek Flash：关掉强制改名

网关 `INTL_MODEL_ALIASES` 会把 `deepseek-v4.1-flash` 硬改写成付费的
`deepseek-v4.1-flash-sg`。上游目前在 `deepseek-v4.1-flash` 上跑「Free now」活动
（`modelPromotions`，factor 0），但它被这个改写吃掉，请求实际走了 0.11x 的付费通道。

设置里关掉「国际版 DeepSeek Flash 出站改名到付费 -sg」，插件会用
`WB_INTL_MODEL_ALIAS=0` 重启网关（`/process` 的 `restart` 动作），此后
`deepseek-v4.1-flash` 的请求真的发往免费通道。

**实测确认**（重启后、运行中网关）：

```
请求 deepseek-v4.1-flash: 成功，回复 1.4s
账号积分: 820 → 820，变化 0
进程环境: WB_INTL_MODEL_ALIAS=0
```

免费优先路由随之变成：

```
deepseek-v4.1-flash → hy4flash-free → quick-answer
└── 首选 ──┘        └──── 免费兜底 ────┘
```

即 Flash 打头，其余免费模型只在它失败时顶上，全部免费，不产生积分。

**为什么之前看不出问题**：`usage.jsonl` 里 5464 条 `deepseek-v4.1-flash` 记录
（2754 积分）是网关加上强制改名之前的历史；改名之后的 97 条全是 `-sg`。两段数据
拼在一起才看得出「改名把免费模型变成了付费」。

### 活动列：两个项目，两套字段

账号表的「活动」列有两个 chip，它们对应的**不是同一件事**，而且两个版本用的字段也不同：

| | 国内版 | 国际版 |
|---|---|---|
| Buddy 加油站 | ✅ 有（`has_checkin=True`） | ❌ 没有（`has_checkin=False`） |
| 成长计划证据 | `lastActivityReport`（对话活跃上报） | `lastDailyChat`（每日活跃对话） |

**曾经的 bug**：成长计划只读 `lastDailyChat`。但 `can_daily_chat()` 对非 intl 直接返回
`False`，所以国内版账号**永远不可能**有 `lastDailyChat` —— 于是每一行都显示
「成长计划·无本地记录」，而证据其实就在 `lastActivityReport` 里。实测确认：

```
accounts: 6 (cn 4) · with 成长计划 evidence: 6
cn with lastActivityReport: 4/4
cn lastDailyChat (must be empty by construction): 0
cn ran today: 4 · provable: 4
```

现在国内版显示「成长计划·有记录 12-02」，鼠标悬停可看到完整时间戳与来源字段。

**加油站 chip** 也加了版本门：国际版显示「加油站·国内版专属」而不是「未签」——
后者是在让人去领一个根本不存在的奖励。网关 `can_checkin()` 对非 cn 直接返回
`False`，`checkin()` 更是直接报错，所以国际版没有可领的东西，不是漏领。
「签到与活跃记录」卡片也会按当前版本说明该版本有哪些任务。

# 汇流中枢 · Confluence Hub

Open **汇流中枢** in the DSH sidebar to manage WorkBuddy, CodeArts and individual model channels.
The header prioritizes channels with accounts. **更多渠道** opens the other providers and local clients.
CodeArts uses its existing DSH host for OAuth, account management, model routing, usage, automation,
updates and diagnostics. Each channel uses the registered DSH channel service. The local client and
GitHub sign-in views use the existing subscription and EAC services.

## 插件安装与自动更新

本插件通过 GitHub 仓库 [`scyolo/Plugins`](https://github.com/scyolo/Plugins) 发布更新，**不需要用户手动重新下载解压**：只要作者把新版本推送到 GitHub，装了旧版的人会在插件里看到更新提示，点一下「一键更新」就能升到最新版。

### 用户侧：三种安装方式，都能看到更新提示

无论当初用哪种方式安装，插件本体只有一个统一的更新入口，不会再出现在各渠道的更新页里：

- **汇流中枢面板**：左侧导航栏「汇流中枢」图标上的橙色圆点；面板顶部始终可见的「插件更新」入口（可更新时显示最新版本，更新中显示进度，已是最新也会显示状态）。点击入口进入唯一的 **插件更新** 页，其中的「汇流中枢插件更新」卡片显示当前版本 → 最新版本、更新说明、发布时间与「一键更新」按钮。WorkBuddy 的「网关更新」页与 CodeArts 的「CodeArts 更新」页只管理各自运行时，不包含插件本体更新。
- **DSH 官方插件详情页**：打开 插件管理 → 汇流中枢，详情页的版本徽标、操作按钮和详情区块中也会显示自更新入口。
- **DSH 官方「发现」页**（仅对通过「发现」页或固定提交 git 源安装的用户）：显示官方原生的「更新」按钮。

| 安装方式 | 更新来源 | 点击更新后的行为 |
|---|---|---|
| 通过官方「发现」页或固定提交 git 源 `git+https://github.com/scyolo/Plugins.git#<commit>&path:/dsh-confluence-hub` 安装 | `market-index.json`（默认每 6 小时自动检查一次，可手动「检查更新」或关闭自动检查） | 优先走 DSH 原生 git 更新链（`pluginManager.updateBundle`），同版本有新提交时也可同步最新代码 |
| 通过 GitHub Release 的 `.tgz` 安装 | 同上 | 下载新版 `.tgz` 通过宿主 `pluginManager` 在线安装；若该版本未上传 `.tgz`，自动回退到固定提交 git 源安装 |
| 通过 ZIP 解压目录或 `link:` 本地链接安装（例如从本仓库 clone 后直接链接） | 同上 | 第一次点击「更新到最新版本」（同版本迁移点「切换为在线托管源」）会自动把安装来源迁移为在线 `.tgz` / git 源，**以后每次更新都不再依赖本地文件夹** |

**安全与数据保障：**

- **永不降级**：版本号低于当前版本时拒绝更新；同版本只有在「最新提交更新」或「本地源切换为在线源」时才允许继续。
- **网络兜底**：检查更新优先读 `raw.githubusercontent.com` 上的 `market-index.json`，不可达时自动改用 `api.github.com` 读取索引（再不行读分支 `package.json` + git/API 解析提交号），下载更新走 `github.com` 的 Release 附件——即使 `raw.githubusercontent.com` 被网络屏蔽也能正常更新（端到端测试已覆盖该场景）。
- **失败自动回滚**：安装过程中任何一步失败，都会自动装回更新前的来源（本地源切换失败会装回原 `link:` 路径），并保留完整诊断日志供查看。
- **账号与配置零丢失**：插件更新只替换插件包本身。WorkBuddy 网关与密码、12 个渠道账号与 token、CodeArts 账号、客户端订阅、API Key 等全部存放在 `~/.dsh/`（如 `workbuddy-hub/`、`channel-pack/`、`codearts-hub-*.json`），不在插件目录内，更新不会触碰。
- **不影响同仓库其他插件**：本仓库同时发布 Magpie 等其他插件，汇流中枢的 Release 标签固定为 `confluence-hub-v<版本>` 且 `make_latest=false`，不会抢占仓库的 `releases/latest`。

想让 DSH 官方「发现」页也能搜到汇流中枢：从顶部「插件更新」入口进入插件更新页，点击插件更新卡片中的 **加入官方「发现」页索引**，会把索引地址 `https://raw.githubusercontent.com/scyolo/Plugins/main/market-index.json` 追加进官方插件市场索引（保留你已订阅的其他索引）。

### 作者侧：怎么推送更新，让用户看到更新

仓库已内置 GitHub Actions 工作流 `.github/workflows/confluence-hub-release.yml`（由 `dsh-confluence-hub/scripts/github-actions/confluence-hub-release.yml` 自动同步安装到 monorepo）。

**日常发布只需要两步：**

1. 修改 `dsh-confluence-hub/` 下的代码，把改动推送到 `main` 分支。版本号有两种写法：
   - **手动改版本号（推荐大版本/里程碑用）**：先把 `dsh-confluence-hub/package.json` 里的 `version` 改成更大的 SemVer（例如 `0.10.0`）再 push，流水线直接发布 `0.10.0`。
   - **不改版本号直接 push**：流水线默认自动递增补丁位（`patch`）；在 commit message 里写 `[minor]` 或 `[major]` 则自动递增次版本或主版本。
2. 剩下的全部由流水线自动完成：
   - 重新构建 `client.js` 并运行 `node scripts/check.mjs --fast`（含自更新单元测试、UI 交互测试、发布→更新→回滚端到端测试），测试不过绝不发版。
   - `npm pack` 生成 `dsh-confluence-hub-<版本>.tgz`，并生成顶层目录为 `dsh-confluence-hub/` 的 `dsh-confluence-hub-<版本>.zip`，更新到 `releases/` 与 `releases/SHA256SUMS.txt` 以及根 `README.md` 插件表。
   - **两次提交推送到 `main`**：先推 `C1`（代码、版本与产物，提交信息带 `[skip ci]`），再推 `C2`（只改根目录 `market-index.json`，把 `source.commit` 精确锁到 `C1` 的完整 SHA）。先代码后索引，保证索引永远不会指向不存在的提交。
   - 确认 `C1` 已在远端 `main` 历史中后，创建标签 `confluence-hub-v<版本>` 对应的 GitHub Release（`target_commitish = C1`、`make_latest = false`），上传 `.tgz` 和 `.zip` 两个附件。即使别人直接点 Release 页面下载也能拿到正确的包。
   - 其他设备与流水线之间用 `concurrency` 串行执行、`[skip ci]` + `GITHUB_TOKEN` 防止自触发死循环；若推送时远端 `main` 刚好有新提交，会自动 `rebase` 并用**新的 `C1` SHA** 重写 `C2` 的 `market-index.json`，绝不会把指向孤儿提交的索引推上去。

也可以在 GitHub 网页 **Actions → confluence-hub-release → Run workflow** 手动触发，选择 `bump` 为 `auto` / `patch` / `minor` / `major`。

**本地命令行发布 / 预演（可选）：**

```bash
# 预演：不碰工作区、不推送、不创建 Release，只在临时目录构建打包并打印结果
node dsh-confluence-hub/scripts/release-github.mjs --checkout <本地Plugins仓库路径> --dry-run

# 本地直接发布（把当前开发目录同步进 monorepo 后发布，使用已登录的 gh 或环境变量 GH_TOKEN / GITHUB_TOKEN）
node dsh-confluence-hub/scripts/release-github.mjs --checkout <本地Plugins仓库路径> --sync-from <插件开发目录> --bump patch --notes "更新说明..."
```

支持的参数：`--version X.Y.Z`（指定精确版本）、`--bump patch|minor|major|auto`、`--notes` / `--notes-file`（自定义 Release 说明，缺省自动生成自上次发布以来的提交记录）、`--no-push`（只在本地生成两个提交不推送）、`--dry-run`（只打包预演）。

## WorkBuddy

The gateway itself is a separate Python process
([workbuddy2api-hub](https://github.com/niyouqianma/workbuddy2api-hub)). It exposes an
OpenAI-compatible data plane plus a password-guarded panel API. This plugin is a **console
for the panel API** — it does not replace the gateway, does not proxy chat traffic, and does
not touch the gateway's account or usage files.

Verified against gateway **v2.1.3** (the portable build this was developed on) and
**v2.7.1** (the latest release verified on 2026-12-15). Every route added after v2.1.3 is optional at runtime: the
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
| 设置 Settings | Plugin connection (gateway URL, panel password, poll interval, auto-login, **update repository**), gateway process start/stop, the gateway's own settings (statistics timezone, model aliases), API key creation, editing, deletion, reveal and copy | Host `/api/workbuddy-hub/*`, `/settings`, `/settings/save` |
| 日志 Logs | Level and keyword search, auto-refresh, **export**, clear, log-store statistics | `/logs`, `/logs/export`, `/logs/clear` |
| 更新 Updates | Version comparison against the maintained repository, release notes, **an 采纳建议 table that classifies every note between the running build and the newest release (CodeArts always skipped)**, opt-in daily checks, install/rollback **through the gateway's own update chain**, task progress, data-backup export, version history, manual update steps | Host `/api/workbuddy-hub/update*`, `/updates`, `/updates/check`, `/updates/install`, `/updates/rollback`, `/updates/backups`, `/settings/data-backup*` |

## The 更新 module

This section is about the **Python gateway's** updater (`wb_updates.py` +
`wb_update_portable.py`), which this plugin deliberately does **not** replace. Updating
the **plugin itself** is a separate mechanism (`lib/self-update.js` + root
`market-index.json`) described in [插件安装与自动更新](#插件安装与自动更新). Two different processes answer the two halves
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
| 跳过 | Features outside the WorkBuddy console | 网关内置的 CodeArts 出口、语音 TTS/ASR、图片去水印 / 文本嵌入 / MCP、智能体 |
| 已在用 | The panel already surfaces this | 临期积分徽章、不可续期诊断、fallback_from 降级徽章、积分换算趋势、性能分位、数据备份 |
| 可采纳 | A gateway improvement the panel can surface a little better | 日志查询提速、用量列表加载、连登 / 签到排程、默认出口、IP 黑名单 |

The WorkBuddy release table skips notes for the gateway's built-in CodeArts exit.
**CodeArts → 更新** uses the dedicated DSH provider's release feed.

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

1. Open **汇流中枢** and select **WorkBuddy**.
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

## Request timeouts

The Host does not use one timeout for every gateway call; `lib/timeouts.js` owns the policy:

| Call | Budget | Why |
|---|---|---|
| reads (`GET`, e.g. `/accounts`, `/usage/recent`) | 20 s | a dead gateway should show up in the header quickly (`/health` keeps its own 5 s probe) |
| actions (`POST`/`DELETE`, e.g. `/accounts/credits`, `/accounts/checkin`, `/tasks/run`) | 180 s | the gateway walks the account pool serially with a 0.8–1.2 s "human-paced" gap per account |
| `/v1/models`, `/v1/media/models`, `/catalog/refresh` | 90 s | a cache miss walks the upstream catalogue synchronously: two 10 s remote attempts, then a 30 s endpoint fallback |

Why the split: on 2026-12-18 a manual 刷新积分 of six accounts took **22.2 s** in the gateway and returned
HTTP 200 — while the Host's old blanket 20 s timeout had already given up, so the panel reported
「网关 20000 ms 未响应」for a sweep that actually succeeded. A daily-chat / task pass is slower still.
Timeout errors now name the budget and route (`网关 20 秒未响应（/accounts/credits）`) instead of only a
raw millisecond count.

## Limitations

- The gateway's model catalog (`/v1/models`) is API-key protected, so the Gateway tab reports
  ready-model counts from `/health` rather than the full catalog; the alias table comes from
  `/settings`.
- API keys can be created, edited and deleted here. Existing secrets are never pre-filled;
  leaving the key blank preserves it. Reveal/copy requires the panel session. Save uses the
  gateway's upsert contract with the full rows and explicit `deleted_api_key_ids`, so omitting
  a row does not accidentally delete another key.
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
node scripts/check.mjs --fast   # same checks without live DSH Web / GUI probes
```

`scripts/check.mjs` runs, in order: the static client lint, the build, a syntax
check, then one script per invariant that has broken before —

| Check | Guards |
|---|---|
| `updates-check.mjs` | discovery compares against the *gateway* build, install asks the gateway to check first, every post-v2.1.3 route degrades on an older gateway, the download route keeps its positive list |
| `update-adopt-check.mjs` | 采纳建议 covers the full range of releases and skips the gateway's own CodeArts exit |
| `test/unified-panel.mjs` | DSH slot registration, independent channels, offline WorkBuddy and per-channel tab selection |
| `test/models.mjs` | multiplier parsing (`x1.33 credits`), per-exit diffing, first-reading-is-not-a-change, the background watcher, bounded history |
| `scripts/api-keys-check.mjs` | Key 增删改走 upsert（不靠省略删除）、版本绑定可编辑、账号入口用 `key` 而非 `apiKey` |
| `streak-check.mjs` | 成长计划连登 and 加油站签到连签 are shown as two labelled numbers, each from its own source, and no growth-derived tile is replaced by a placeholder |
| `test/updates.mjs` | the release-discovery contracts: version ordering, source validation, opt-in background checks, the startup budget, safe persistence |
| `test/timeouts.mjs` | the Host → gateway timeout policy: reads 20 s, account-pool actions 180 s (a six-account credit sweep measured 22.2 s), catalogue reads/pulls 90 s; query strings never hide the route |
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

The GUI checks need a reachable DSH Web host (`DSH_WEB_URL`, else the common ports).
`--fast` skips those, including `account-layout-check.mjs`; it does not make the
other gateway or GitHub checks offline. `test/host-routes.mjs` needs the gateway
and may contact GitHub for release discovery. The full (non-fast) command includes
a real check-in and credit refresh. The workflow tests use synthetic data or a
temporary DSH_HOME and do not print credentials.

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

#### 2026-12-15：DeepSeek 1214 与双版现状

DeepSeek 官方已发布 **V4.1-Flash-1214**，并明确 API 调用方式不变；它是后端模型版本，
不是 WorkBuddy 新增的 `-1214` 调用 ID。本插件继续使用 WorkBuddy 的
`deepseek-v4.1-flash`，不会擅自改写为 DeepSeek 官方 API 的 `deepseek-flash`，也不会把
目录文案尚未声明的 1214 当成已上线事实，也不反过来把目录旧文案当成未升级证明。

**模型指纹优先于目录文案**：WorkBuddy 的最小流式对话已实测返回 `HTTP 200`，
但响应与响应头只提供逻辑 ID `deepseek-v4.1-flash`，没有 `system_fingerprint` 或
`model_version`。因此两版后端是否为 1214 当前不能由该 API 证实；国际版的
`maxOutputTokens=393216`（384K）仅是间接规格线索，也不能充当版本指纹。
`lib/upstream-pricing.js` 的 `responseModelEvidence()` 只从实际响应的模型版本或
指纹字段确认版本，不会把 384K 硬映射到 1214。

价格必须按 WorkBuddy 自己的积分倍率读取，不能套用 DeepSeek 官方 API 的人民币价格：

| WorkBuddy 目录（2026-12-15 09:57 +08:00 实时拉取） | 倍率 | 含义 |
|---|---:|---|
| 国内版 `deepseek-v4.1-flash` | `x0.11`（较早读取） | 当时为付费；后续本地缓存已暂时缺席，插件按当前目录显示，不硬填价格 |
| 国际版 `deepseek-v4.1-flash` | `x0.00` | 目录价为 0；最小流式对话实测 `credit: 0`，仍受账号与配额限制 |
| 国际版 `deepseek-v4.1-flash-sg` | `x0.11` | 付费通道，不是 1214 版本 ID |

国际版旧的 `deepseek-v4.1-flash-free-now` 活动已于 **2026-12-15 00:00 +08:00** 到期。
目录本身的 `x0.00` 与活动是两条独立证据：活动到期不会把目录零价自动改成收费，
也不应再展示为「正在限免」。

**12 月底的活动不是 DeepSeek**：现有配置中 `hy4flash-free` 的免费活动截止
**2027-01-01 00:00 +08:00**（即 12 月 31 日结束）；这与 DeepSeek 的活动字段是两个
不同模型、不同期限。面板按模型 ID 分开列出，避免串用。当前零积分的实测只证明本次
请求，不构成永久或无限额承诺。

新版网关的国际版别名是**自适应**的：live 目录直接提供基础 Flash ID 时保持原 ID；
只有目录缺少它时才回退到付费 `-sg`。插件的免费优先排序同步这一规则，并按当前目录
判断价格；设置里的旧「一律强制改名」说明已改为这个实际行为。

下文保留早期网关强制改名问题的诊断记录，其中的价格与活动日期不再代表现状。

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

## API Key：两种，别混

面板里叫「Key」的东西有两种，来源和用途完全不同：

| | 模型调用 Key | API Key 账号 |
|---|---|---|
| 是什么 | 客户端调网关用的密钥 | 上游静态凭证（CodeBuddy 签发） |
| 位置 | 设置 → 模型调用 Key | 账号 → + API Key |
| 版本 | **可绑定国际版 / 国内版 / 通用** | **仅国内版**（网关硬编码） |
| 改动 | 增 / 删 / 改 / 显示明文 | 只能新增 |

### 模型调用 Key（设置 → 模型调用 Key）

完整增删改，每个 Key 独立绑定版本：绑 `cn` 的 Key 只会派给国内版号池，绑 `intl`
只派给国际版，选「通用」则不限制。还能设模型白名单、账号白名单、日 Token 限额、
并发上限和启停。点「显示」读取明文并复制（走 `/settings/reveal`，需要面板会话）。

保存走网关的 **upsert 契约**，这一点必须严格照做，否则会删掉别人的 Key：

```
POST /settings/save {
  api_keys: [ { id, name, key, realm, models, accounts, ... } ],
  deleted_api_key_ids: [ ... ]        ← 有它才是 upsert
}
```

- 新行 `id` 为空，网关在写入时生成；
- 已有行 `id` 原样带回，`key` 留空表示「保持原密钥」——面板只拿得到掩码，回显不了明文；
- 删除必须显式列在 `deleted_api_key_ids` 里。**不带这个字段时网关会把列表当成全量**，
  列表里缺的 Key 一律作废，所以「靠省略来删除」在第二个标签页或竞态保存时会误删。

面板每次都回传全部行 + 显式删除列表，不依赖省略。

#### 弹窗版式（0.7.3）

「新增 / 编辑 Key」是固定头尾、中间滚动的三段式：标题和「取消 / 保存」始终留在视口内，
只有表单主体滚动。之前整个弹窗是**一个**滚动容器，46 个模型加 6 个账号把「保存」顶到
一屏之外——按钮其实存在，但用户看不到，看起来就像「配置完根本无法保存」。同时，
「新 Key 必须填写密钥内容」这类校验提示原本发到设置页顶部的通知区，被模态遮罩挡住，
点保存后毫无反馈；现在校验与保存失败都显示在弹窗底部的操作区里。

表单本身也从「一个 auto-fit 网格塞满所有字段」改成两段：基本信息两列（名称 / 版本、
密钥、日 Token 限额 / 并发上限 / 状态），白名单单独一组，每个白名单是「标题 + 已选计数
+ 筛选 / 全选当前 / 清空全部 + 限高清单」，不再是三列阶梯里高低错落的空洞。

「全选当前」将筛选结果**并入**已有选择，不会把筛选之外已勾的项清掉；「清空全部」才会清空。
日 Token 限额允许非负数字，并发上限必须是非负整数，非法值会在保存前提示。

模型与账号目录支持异步加载，但只让最新一次请求更新弹窗，避免快速切换版本时旧目录覆盖
新结果；目录读取失败会显示警告，已保存的限制不会被悄悄丢弃。键盘打开弹窗后焦点进入名称，
Tab 在弹窗内循环，关闭后返回原来的新增 / 编辑按钮。保存成功后的列表刷新失败单独提示，
不再误报为保存失败。

### API Key 账号（账号 → + API Key）

这里加的是**上游静态凭证**，不是网关密钥。三条规则来自网关，面板会先说清楚：

1. 字段是 `key`（不是 `apiKey` —— 早期版本发错字段名，每次都是「key is required」）；
2. 值必须带 CodeBuddy 的 `ck_` / `pt_` 前缀，这类 Key 走不了设备流；
3. 账号只会归到**国内版**（网关 `_route_accounts_add_api_key` 硬编码 `realm: "cn"`）。

国际版没有静态 Key 通道，只能用「添加」走浏览器 OAuth 登录。

保存是「先验后落盘」：网关会拿这把 Key 打一次额度端点，探测失败直接 400 且不写任何
文件——坏 Key 进池之后会被反复选中、每次失败都冷却换号，表象是「网关时好时坏」。

## 派发健康：为什么某个账号一直没接到请求

账号表里「启用、积分正常、没有报错」的账号，也可能**一次请求都收不到**。原因是它在某个
更早的关口就被排除了，而这些关口分散在四个地方，页面上原本看不出来。

账号页新增「**派发健康**」卡片，直接回答这个问题：每个账号列出「可达 Key」和唯一的
阻断原因。

### 四个关口，按硬度排序

| 关口 | 含义 | 能等好吗 |
|---|---|---|
| 停用 / 封禁 / 凭证失效 | 静态开关 | 否，要人处理 |
| **不在任何 Key 的白名单里** | 该版本每个 Key 的账号白名单都没写它 | **否，永远不会被选中** |
| 配额用尽（6004） | 上游判定该 (账号, 模型) 当天额度满了 | 是，到重置时刻 |
| 模型冷却（429） | 临时限流，通常几分钟 | 是 |
| 日限额 / 保留积分 | 本地限额 | 到下个周期 |

顺序是有意的：静态开关优先于临时状态（停用的账号等配额没意义），白名单优先于一切
临时状态（等多久都不会被选中）。

### 真实案例

2026-12-05 国际版 API 完全不可用：账号 A 的 `deepseek-v4.1-flash` 配额在 10:04 撞满
（6004，次日 09:18 重置），而唯一能派发的 Key 白名单里**只有它**；另一个账号 B
完全正常却从未被派发过——历史 0 条请求，因为它不在任何 Key 的白名单里。

诊断现在能精确复现这一刻：

```
场景：白名单只含账号 A，账号 A 配额用尽
  可服务 = false
  账号 A:  被挡  [quota] deepseek-v4.1-flash 配额用尽，23 小时 3 分后重置（12-06 09:18）
  账号 B:  被挡  [whitelist] 没有任何 API Key 的账号白名单包含它，永远不会被派发
```

把账号 B 加进白名单后，账号 B 立刻转为「可接单」，国际版恢复。

### 说明：`modelCooldowns` 是数组

网关 `/accounts` 返回的 `modelCooldowns` 是列表，元素形如
`{model, expiresAt, startedAt, cappedAt}`：

- 有 `cappedAt` → 上游返回过 6004，这是**配额用尽**，到 `expiresAt` 才恢复；
- 没有 `cappedAt` → 普通 429 限流，通常几分钟。

两者在同一个列表里，`cappedAt` 的有无就是「等一天」和「等几分钟」的分界。

## 网关更新采纳记录（2.1.3 → 2.4.2）

插件按「不重复实现网关已有的能力」原则逐条分类了 2.3.6 ~ 2.4.2 的发布说明。

### 采纳（插件侧补齐）

- **`/v1/media/models`**（v2.3.8 新增 API，2.2.x 起网关已内置媒体模型）：模型调用 Key
  的白名单此前只能选对话模型，导致**无法给 Key 授予生图/生视频权限**。现在白名单按
  「对话 / 生图 / 生视频 / 嵌入」分组，生图和生视频用不同色调标出（它们是**按张/按秒
  计费**的，误开代价高）。

### 跳过（网关已实现，插件不重复）

- **流式 usage 帧兼容**（2.4.2）：纯网关侧，客户端无感知。
- **单账号保留积分覆盖 `reserveCreditsOverride`**（2.4.2）：需要网关 2.4.2，当前
  2.1.3 的 `/accounts/set` 直接返回 `nothing to update`。**待网关升级后再采纳**。
- **国际版出站身份 5.11.7 / `X-Client-*` 头**（2.4.1）：网关侧。
- **全池并发占满返回 429 `pool_busy`**（2.4.1）：网关侧，面板已能显示 429。
- **MCP 只读预检工具**（2.4.1）：`/mcp` 在 2.1.3 上返回 404；这是给 MCP 客户端用的，
  与面板无关。
- **品牌词清洗作用域收窄**（2.4.1）：网关侧。
- **CodeArts 全部改动**（2.4.0 等）：按既定规则一律跳过，该页面已删除。
- **前端日志流 CPU 修复**（2.3.6）：修的是网关自带 HTML 看板，本插件不走那套外壳。

### 结论

2.1.3 与 2.4.2 之间**没有会让插件功能失效的破坏性变更**；唯一值得补的是媒体模型白名单。
`/v1/media/models` 在 2.1.3 上已可用，所以这一项已经生效。其余等网关升级后再说。

### 网关升级记录：2.1.3 → 2.4.2（2026-12-05）

通过网关自带的便携升级链完成（`POST /updates/install`），不是手工覆盖文件。

**升级前安全检查**：

```
发布包 manifest: 108 个文件
含 accounts/ usage/ config.json 的条目: 0
→ 升级只写应用层，不动任何账号数据
```

**升级结果**：

```
current_version: 2.4.2    update_available: false
installation: state=succeeded  msg=已更新到 2.4.2
6 个账号全部就绪，积分/Api Key/用量流水完好
```

升级前完整备份留在网关目录旁的 `_backup-before-2.4.2-<时间戳>`（约 1200 文件 / 50 MB）。

**六项变更的实际处理**：

| 变更 | 网关侧 | 插件侧采纳 |
|---|---|---|
| **并发占满返回 `pool_busy`**（2.4.1） | 已实现 | ✅ 面板把 429 拆成「并发已满（可重试）」与「上游限流（等重置）」，日志页显示归类计数 |
| **`reserveCreditsOverride`**（2.4.2） | 已实现 | ✅ 账号行可编辑保留积分覆盖，按网关版本门控（2.4+ 才显示） |
| **`/v1/media/models`**（媒体模型） | 已实现 | ✅ Key 白名单分「对话/生图/生视频/语音/嵌入」 |
| 流式 usage 帧 | 已实现 | 无需（纯网关侧） |
| 出站身份 5.11.7 / `X-Client-*` | 已实现 | 无需（纯网关侧） |
| 品牌词清洗作用域 | 已实现 | 无需（纯网关侧） |
| MCP 只读预检工具 | 已实现 | 待评估：`/mcp` 已可用，含 `get_credit_balance` / `get_model_remaining` |
| 日志流 CPU 修复（2.3.6） | 已实现 | 无需（修的是网关自带 HTML 看板） |

### `pool_busy` 为什么要单独区分

升级前网关只能返回 503，客户端会把「号池并发满了」当成服务故障，退避重试。2.4.1 起返回
`429 + error.code = "pool_busy" + Retry-After: 5`，语义变成「正常，5 秒后重试」。

面板现在：

- 错误归类把 `pool_busy` 与真正的 `rate_limit_error` 分开（后者不可立即重试）；
- 日志页在错误计数旁显示「N 条并发已满（正常，稍后重试）」，避免一片红色被误读成故障。

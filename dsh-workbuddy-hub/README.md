# dsh-workbuddy-hub

A DeepSeek Harness plugin that puts the **local workbuddy2api-hub gateway** in the DSH
left sidebar: one rail icon, one central panel, seven modules.

The gateway itself is a separate Python process
([workbuddy2api-hub](https://github.com/ardeyouxipianyi/workbuddy2api-hub), studied here from
`workbuddy2api-hub-v2.0.1`). It exposes an OpenAI-compatible data plane plus a password-guarded
panel API. This plugin is a **console for the panel API** — it does not replace the gateway, does
not proxy chat traffic, and does not touch the gateway's account or usage files.

## Modules

| Tab | What it shows | Gateway endpoints |
|---|---|---|
| 总览 Overview | Gateway reachability, panel session state, account readiness, credit balance, today's requests and tokens, the 8 most recent requests, scheduler state, outbound TLS route, media pool | `/health`, `/v1/balance-summary`, `/usage/recent`, `/scheduler` |
| 网关 Gateway | Exit-realm switch, outbound TLS fingerprint, pricing service, model aliases (read + enable switch), proxy exit slots, ready-model distribution | `/realm`, `/settings`, `/proxy/slots`, `/pricing`, `/catalog/refresh`, `/pricing/refresh` |
| 账号 Accounts | The account pool with the state that decides whether an account can serve; filters for realm, state, pool and free text; per-account enable/disable, test, check-in and delete; bulk actions | `/accounts`, `/accounts/set`, `/accounts/set-all`, `/accounts/test`, `/accounts/checkin`, `/accounts/credits`, `/accounts/delete` |
| 用量 Usage | Token/credit/request totals, success rate, cache hit rate, 24-hour token and request distribution, per-account aggregation, and a pageable request list filterable by outcome, account, model and key | `/usage/recent`, `/usage/by-account`, `/usage/remaining` |
| 自动化 Automation | Scheduler toggle and manual run, bulk check-in / night run / cat travel / streak bonus / claim, growth-task progress per account, release update check | `/scheduler`, `/scheduler/toggle`, `/scheduler/trigger`, `/tasks`, `/tasks/run`, `/tasks/night`, `/tasks/travel`, `/tasks/streak-bonus`, `/tasks/claim`, `/accounts/checkin`, `/quota-scan/run`, `/updates`, `/updates/check` |
| 设置 Settings | Plugin connection (gateway URL, panel password, poll interval, auto-login), gateway process start/stop, the gateway's own settings (statistics timezone, model aliases), read-only API key list | Host `/api/workbuddy-hub/*`, `/settings`, `/settings/save` |
| 日志 Logs | Level and keyword search, auto-refresh, clear, log-store statistics | `/logs`, `/logs/clear` |

## Where the password goes

The panel password never reaches page JavaScript. It is stored by the **Host half** at
`<$DSH_HOME>/workbuddy-hub/config.json`, exchanged there for a gateway session token, and that
token is held in memory. The browser calls one Host route, `/api/workbuddy-hub/call`, whose
allow-list admits the gateway's management prefixes only — the OpenAI data plane (`/v1/chat/completions`,
`/v1/responses`, `/v1/images/*`, `/v1/videos/*`) is deliberately not reachable through it.

When the gateway restarts it forgets panel tokens; the Host notices the `401`, logs in again once,
and retries, so a gateway restart does not require you to re-enter anything.

## Setup

The plugin can start the gateway for you — you do not need to run a launcher script first.

1. Open the **WorkBuddy 中枢** rail icon.
2. If the gateway is not running, open **设置 → 网关进程** and press **启动网关**.
   The Host locates the gateway checkout automatically (it looks for a directory
   containing `wb_proxy.py` under `%USERPROFILE%\WorkBuddy`, `%USERPROFILE%\Downloads`
   and `$DSH_HOME/workbuddy-gateway`, or you can point at one with **网关目录** /
   the `WB_GATEWAY_DIR` environment variable).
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
| `realm-sharing-check.mjs` | 总览 → 网关 share one realm value |
| `credit-settle-check.mjs` | every credit-granting action refreshes the accounts it touched, and the reload happens *after* the refresh |
| `default-limit-check.mjs` | all three lists open at 10 rows |
| `account-layout-check.mjs` | the account action column stays exactly two lines |
| `css-cascade-check.mjs` | filled buttons keep white labels |
| `auth-persistence-check.mjs` | the cached panel token survives a DSH restart |
| `credit-settle-live-check.mjs` | drives the real `settleCredits()` against the running gateway: sign in, refresh, and confirm the reported delta matches an independent re-read |
| `render-check.mjs` | every module renders against live gateway payloads |

The two live checks need the gateway running and a DSH Web host reachable
(`DSH_WEB_URL`, else the common ports). `--fast` skips both.

## License

MIT.

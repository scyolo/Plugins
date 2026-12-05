# dsh-codearts-hub v2 — 契约（所有改动以此为准）

本文件是 v1 (`dsh-wb-hub`) → v2 (`dsh-codearts-hub`) 重做的唯一契约。
任何文件里的字符串、路由、字段名，若与本文件冲突，以本文件为准。

## 0. 身份

| 项 | v1 | v2 |
|---|---|---|
| 包名 / bundle 名 | `dsh-wb-hub` | `dsh-codearts-hub` |
| Loader 行 id | `llm-wb-hub` | `llm-codearts-hub` |
| 显示名（侧栏 / 设置页 / 页面标题） | `WB 中枢` | `CodeArts 中枢` |
| LLM provider id | `codeart` | `codeart`（**不变**，避免打断已有会话） |
| provider 显示名 | `CodeArts` | `CodeArts`（不变） |
| CLI | `dsh-wb-hub` | `dsh-codearts-hub` |
| HTTP API 前缀 | `/api/wbhub` | `/api/codearts-hub` |
| OAuth 回环路径 | `/api/wbhub/oauth/callback` | `/api/codearts-hub/oauth/callback` |
| 状态文件前缀 | `codeart-` | `codearts-hub-` |

状态文件改名（旧文件首次使用时会自动复制迁移，旧文件保留不动）：

| v1 | v2 |
|---|---|
| `codeart-accounts.json` | `codearts-hub-accounts.json` |
| `codeart-usage.json` | `codearts-hub-usage.json` |
| `codeart-runtime.json` | `codearts-hub-runtime.json` |
| `codeart-keeper.json` / `.log` | `codearts-hub-keeper.json` / `.log` |
| `codeart-update-state.json` | `codearts-hub-update-state.json` |

**禁止出现的字样**（全仓，除 `research/` 历史资料外）：`WB 中枢`、`WB中枢`、`WorkBuddy`、`workbuddy`、`wbhub`、`wb-hub`、`WB hub`。
图标 `aria-label` 用 `CodeArts 中枢账号池`。

## 1. 删除的功能

1. **智能体页**：`lib/agents.js` 整个删除；`ROUTES.agents`、`agentRoster()`、snapshot 的 `agents` 字段、自动化里的 `agents` 汇总全部删除。
2. **与旧 `dsh-codearts` 的导入/接管**：`store.js` 的 `FOREIGN_ACCOUNTS_FILE`、`importForeignAccounts`、`adoptForeignAccounts`、`syncBorrowedAccounts` 删除；`ROUTES.import` 删除；账号记录的 `borrowed` / `adoptedFrom` / `syncedAt` 概念删除；`pool.syncBorrowed()` 删除；keeper 里的 borrowed 跳过分支删除；CLI 与文档里的「只读导入」全部删除。
   - 迁移：读盘时若记录带 `borrowed: true`，**丢弃该标记**（当作普通账号）；它多半没有 refreshToken，会自然落到「需要重新登录」。

> `research/design.md` 等 WorkBuddy 看板设计资料**保留**（不属于发布内容）。

## 2. 账号记录（持久化字段）

保留 v1 全部字段的含义，新增生命周期字段。`normalizeAccount()` 负责默认值。

```
key userId userName domainId label storedAt
securityToken token accessKeyId secretAccessKey expiration   // STS 访问凭证（上游硬限制 2 小时）
refreshToken dpopPrivateKey clientId codeVerifier            // 续期链

enabled tasksEnabled autoRenew weight group note disabledModels   // 运营字段
renewAttempts   // 连续续期失败次数，成功后归零
nextRenewAt     // 下次最早可重试时间（ISO），退避用
lastRenewAt     // 最近一次成功续期时间（ISO）
lastRenewBy     // 'keeper' | 'plugin' | 'manual'
lastRenewError  // 最近一次续期失败原因（≤200 字）
refreshIssuedAt // 续期链签发时间：每次登录/续期成功都刷新
needsLoginAt    // 判定必须人工重新登录的时刻；登录成功后清空
lastLoginAt loginCount
planName planStatus termStartAt termEndAt creditsRemain creditsTotal termCheckedAt  // 上游权益缓存
```

新增运营字段：**`autoRenew`（默认 true）**——该账号是否参与自动续期保活。这是「账号的使用期限/保活」的逐账号开关。

旧字段 `lastRefreshedAt` / `lastRefreshBy` / `staleAt` 不再写入，读取时忽略。

## 3. 使用期限模型（三个时间，不要混为一谈）

```js
accountLifecycle(account, { now, keeperAlive }) -> {
  state, stateLabel, tone,
  credential: { expiresAt, msLeft, expired, expiringSoon },   // STS 访问凭证，约 2 小时
  refreshChain: { issuedAt, expiresAt, msLeft, daysLeft, estimated: true },  // 续期链，约 30 天（估算）
  term: { planName, planStatus, startsAt, endsAt, msLeft, daysLeft, expired },  // 套餐/权益，来自上游
  canRenew,                  // 还有 refreshToken 且续期链未判定失效
  needsLogin, needsLoginSince,
  renew: { attempts, nextAt, lastAt, lastBy, lastError },
}
```

`state` 取值与中文标签（**client 与 README 必须一致**）：

| state | label | tone | 含义 |
|---|---|---|---|
| `disabled` | 已停用 | muted | `enabled === false`，不参与调度 |
| `needs-login` | 需要重新登录 | danger | `needsLoginAt` 已置位：续期链失效或上游明确拒绝 |
| `expired-renewable` | 凭证已过期 · 可续期 | warn | STS 已过期，但仍有 refreshToken → 下一轮自动续期会救回来 |
| `term-expired` | 权益已到期 | warn | STS 有效但套餐 `planStatus==='expired'` 或 `termEndAt` 已过 |
| `renewing` | 续期中 | info | STS 在 30 分钟窗口内（`renewing` 也表示刚成功续过、等待生效） |
| `renew-failing` | 续期失败 · 将重试 | warn | `renewAttempts > 0` 且未到 `needsLoginAt` |
| `active` | 有效 | ok | 凭证有效 |

判定顺序（先到先得）：`disabled` → `needs-login` → `expired-renewable` → `renew-failing` → `term-expired` → `renewing` → `active`。

`refreshChain.expiresAt` = `(refreshIssuedAt || lastRenewAt || storedAt) + 30 天`，**必须标注 estimated**，
只用于「大致什么时候必须重新登录」的提示，不得当作精确到期。

## 4. 续期 / 保活（核心行为修正）

**v1 的 bug**：`keeper-main.js` 里 `if (isExpired(account)) { needsLogin.push(label); continue }`——
凭证一旦过期就**完全不再尝试续期**，直接判死。而 refresh token 还有约 30 天寿命，
所以「机器睡了一晚 / DSH 关了半天」这种最常见的场景会白白要求重新登录。

**v2 规则**（`lib/renew.js`，keeper 与进程内共用同一份实现）：

1. 需要续期的条件：`isExpiring(account, 30min)` **或** `isExpired(account)`（即过期后仍要尝试）。
2. 跳过条件（只跳过，不判死）：`autoRenew === false`；无 `refreshToken`（→ 置 `needsLoginAt`）；`nextRenewAt > now`（退避）。
3. 成功：写回新凭据，`renewAttempts=0`、`nextRenewAt=null`、`lastRenewError=''`、`needsLoginAt=null`、
   `lastRenewAt=now`、`refreshIssuedAt=now`、`lastRenewBy=来源`。**运营字段一律保留**（`preserveAccountMeta`）。
4. 失败且 `error.auth === true`（refresh token 被上游拒绝）：置 `needsLoginAt=now`，
   `renewAttempts` 归零（不再重试），记录 `lastRenewError`。**账号记录绝不删除。**
5. 失败但非鉴权错误（网络、5xx、超时）：`renewAttempts += 1`，
   `nextRenewAt = now + BACKOFF[attempts]`，`BACKOFF = [1m, 5m, 15m, 1h, 6h]`（封顶 6 小时），记录 `lastRenewError`。
   **账号记录绝不删除，也不清空凭据**——上游恢复后下一轮还能救回来。
6. 重新登录成功后：清空 `needsLoginAt`、`renewAttempts`、`nextRenewAt`、`lastRenewError`，`loginCount += 1`。

keeper 的 `lastPass` 结构：

```js
{ at, checked, renewed, skipped, needsLogin: [label], retrying: [{label, attempts, nextAt, error}], note, error }
```

`renew.js` 导出：
- `renewBackoffMs(attempts)`
- `needsRenewal(account, { now, skewMs })`
- `renewOne(account, { now, by, log })` → `{ ok, account, error, auth }`
- `renewPass(accounts, { now, by, skewMs, log })` → `{ renewed, skipped, needsLogin, retrying, results }`（串行；不改盘，只返回新记录）

## 5. 自动化（重做）

六个作业，全部带真实 `nextRunAt`。定义在 `lib/automation.js` 的 `JOB_DEFS`：

| id | label | schedule 文案 | 可开关 | nextRunAt 来源 |
|---|---|---|---|---|
| `renew` | 凭证续期保活 | 每 20 分钟 | 是（`keepAlive`） | `now + 20min`（或 keeper `lastPass.at + 20min`） |
| `daily-claim` | 每日签到 | 每天 1 次（启动 30 秒后首次） | 是（`autoClaim`） | 下一个本地 00:00（当天已跑则 +1 天） |
| `catalog` | 模型目录刷新 | 每 N 小时 | 否 | `catalogUpdatedAt + discoveryIntervalMs` |
| `account-health` | 账号巡检 | 每 6 小时 | 否 | `lastRun + 6h` |
| `usage-cleanup` | 用量账本清理 | 每天 1 次 | 否 | `lastRun + 24h` |
| `update-check` | 更新检查 | 每 24 小时（默认关） | 是（`update.background`） | `lastAttempt + 24h` |

每个作业 `status()` 必须包含：
`id, label, description, schedule, toggle, enabled, running, lastRunAt, lastMessage, lastError, nextRunAt, lastDurationMs, consecutiveFailures`。

- `renew` 手动执行：keeper 活着时**不**在进程内抢刷新（refresh token 一次性），
  返回 `ok:true` + 说明「保活进程运行中，最近一轮 …… 」；keeper 没活时调用 `renewPass` 立即跑一轮。
- `account-health` 立即执行：输出按生命周期分组的账号清单（需要重新登录 / 可续期 / 权益到期 / 即将过期）。
- `usage-cleanup`：按运行时可配置的 `usageRetentionDays`（默认 60）裁剪。

## 6. 添加账号 / 重新登录（重做）

`POST /api/codearts-hub/login`，body `{ mode, key? }`：

| mode | 行为 | 用途 |
|---|---|---|
| `add` | 先走 SSO 登出端点再授权（`switchAccountUrl`） | 加**另一个**华为云账号 |
| `current` | 直接授权页，沿用浏览器会话 | 刷新「浏览器当前那个」账号 |
| `relogin` | 直接授权页，`key` 指定要重新登录的账号 | 修一个 `needs-login` 的账号 |

`LoginManager.start({ mode, key })` 返回 `{ state, url, authorizeUrl, mode, switchAccount, targetKey }`。
`login/status` 返回 `{ status, message, mode, targetKey, created, refreshed, promoted, mismatch, account }`。

`onAccount(account, { mode, targetKey })` 必须：
1. **保留运营字段**：已存在的账号用 `preserveAccountMeta(existing, normalized)` 覆盖合并——
   v1 的 `upsertAccount` 会整条替换，导致重新登录把 `weight/group/note/tasksEnabled/disabledModels` 重置成默认值，这是 bug。
2. `relogin` 且 `targetKey` 存在且 `account.key !== targetKey` → `mismatch: true`，
   消息 `浏览器登录的是另一个账号 X，没有覆盖目标账号 Y`（X 仍作为一个新账号保存）。
3. `relogin` 命中目标 → 按 §4.6 清理续期状态，消息 `账号 X 已重新登录，保活已恢复`。
4. 已存在但不是 relogin → `refreshed: true`，消息 `账号 X 已在列表中，凭证已刷新`。
5. 新增 → `created: true`，消息 `已新增账号 X`。
6. 成功后 `ensureKeeper()`。

账号页动作（`POST /api/codearts-hub/accounts/action`）：`enable`、`disable`、`test`、`renew`（别名 `refresh`）、`claim`、
`set-auto-renew`（body `{ enabled }`，逐账号或批量）、`relogin`（返回 `{ url, state }` 供前端打开）。

## 7. HTTP 契约（`/api/codearts-hub`）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/status?credits=force` | 全量快照 |
| GET/POST | `/credits` | 强制刷新积分 |
| POST | `/claim` | `{ keys? }` |
| POST | `/login` | `{ mode, key? }` |
| GET | `/login/status?state=` | 登录轮询 |
| POST | `/token` | 令牌粘贴降级 |
| GET/PATCH/DELETE | `/accounts?id=` | 读/改运营字段/删 |
| POST | `/accounts/action` | 见 §6 |
| GET | `/update` · POST `/update/check` · POST `/update/preferences` | 更新检查 |
| GET | `/automation` · POST `/automation/run` · POST `/automation/toggle` | 自动化 |
| POST | `/enabled-models` · POST `/refresh-models` | 模型 |
| GET/POST | `/keeper` | 保活进程 start/stop |
| POST | `/test-model` | 探活 |
| GET | `/doctor` | 诊断 |
| DELETE | `/logout` | 清空账号 |

删除：`/agents`、`/import`。

## 8. `/status` 快照字段（client 依赖）

```js
{
  ok, plugin: { id:'dsh-codearts-hub', name:'CodeArts 中枢', version },
  provider: { id:'codeart', name:'CodeArts' },
  accounts: [{
    key, label, userName, userId,
    enabled, tasksEnabled, autoRenew, weight, group, note, disabledModels,
    lifecycle,               // §3 的完整对象（client 直接渲染，不要自己算状态）
    expiration, expired,
    credits: { ...上游 credits 摘要 } | { error },
    slots: { held, limit, free, coolingUntil },
  }],
  summary: { accounts, enabled, disabled, active, renewing, renewFailing, expiredRenewable,
             needsLogin, termExpired, expiringCredential, freeSlots, totalSlots, autoRenewOff },
  claim: { at, results, autoClaim, autoClaimedAt },
  keeper: { enabled, alive, reason, pid, startedAt, heartbeatAt, lastPass, logPath },
  update: { ... },
  automation: { jobs: [...], running: [...], updatedAt, discoveryIntervalHours },
  failures: [...], lastFailure,
  models: [{ id, name, desc, contextWindow, maxTokens, supportsImages, benefit, category, credits, sources, strengths, enabled }],
  enabledModels,
  catalog: { updatedAt, usedFallback, source, retryAt, errors },   // source: live | cache | seed（0.4.0）
  usage: { today, total, window30, byModel, byAccount, daySeries, hourly, retentionDays },
  links: { officialUsage },
  dirs: { accounts, usage, updateState },
  features: { dock: bool },
}
```

**不得再有 `agents` 字段。**

## 9. UI 信息架构（client.js）

左侧栏 `CodeArts 中枢`，八页（原九页去掉「智能体」）：

`总览 / 账号 / 模型 / 用量 / 自动化 / 更新 / 诊断 / 关于`

- **总览**：账号数、按生命周期分布（有效 / 续期中 / 可续期 / 需要重新登录 / 权益到期）、
  凭证与续期链最小剩余时间、积分合计、最近签到、保活状态、下次自动化执行时间。**去掉智能体汇总。**
- **账号**：每账号一行，必须展示三个期限 —— `凭证 h:mm:ss 后到期`、`续期链 约 N 天（估算）`、
  `权益 至 YYYY-MM-DD（N 天）`；以及生命周期 badge、权重、分组、备注、参与签到、**自动续期开关**。
  动作：启用/停用、测试、续期、**重新登录**（mode=relogin）、签到、编辑、删除。
  顶部按钮：`添加账号`（mode=add）、`用当前浏览器账号登录`（mode=current）、`复制授权链接`。
  空态与需要重新登录态必须有明确的一句话指引。
- **自动化**：六行，列显示 状态 / 周期 / 上次执行 / 上次结果 / **下次执行** / 连续失败次数 / 开关 / 立即执行。
- **诊断**：保留失败记录、bundle 自检、保活进程、路径；去掉「只读导入」相关行。
- **关于**：写「CodeArts 中枢」，不再提 WorkBuddy。

CSS 类前缀保留 `ca-`。设置卡片入口 label 同样改为 `CodeArts 中枢`。

## 10. 实现与本文档的已知偏差（以代码为准）

记录于集成时，供后来者核对：

1. **迁移只复制 3 个文件**（accounts / usage / runtime）。`codeart-keeper.json` 与
   `codeart-update-state.json` 不迁移：前者是进程心跳（重新生成即可），后者只是上次检查时间
   （重新检查一次代价极小）。
2. **没有 refresh token 的账号不会写 `needsLoginAt`**：`renewPass` 只在当轮结果里报告它，
   不改盘。理由是「缺少刷新令牌」是记录的静态属性，不是需要持久化的失败状态；生命周期照样按
   `needs-login` 显示。
3. **`expired-renewable` 不受 `autoRenew` 影响**：关掉自动续期不等于续期链已死，因此凭证过期
   但仍可续期时状态仍是 `expired-renewable`，页面另用「自动续期已关闭」标签区分。判定顺序因此
   多出一支：`凭证已过期 && !canRenew → needs-login`。
4. **作业耗时字段是 `durationMs`**（不是 `lastDurationMs`）。
5. **`login/status` 没有 `promoted` 字段**：导入/接管功能已删除，`borrowed` 概念不存在了。
6. **OAuth 回调不挂在宿主路由上**：登录仍用插件自己临时拉起的随机回环端口 + `/oauth/callback`
   （`lib/upstream.js` 的 `REDIRECT_PATH` 常量没有引用者，属历史残留）。
7. **`account-health` 与 `usage-cleanup` 现在有真引擎**：启动后 1 分钟 / 2 分钟首跑，之后每 6
   小时 / 每 24 小时，常量 `HEALTH_KICKOFF_MS` / `CLEANUP_KICKOFF_MS` 由 `lib/automation.js`
   导出，定时器与 `nextRunAt` 共用同一组数值。


## 11. 0.4.0 追加契约：续期转交与目录持久化

### 11.1 续期转交（plugin → keeper）

0.3.x 的规则是「保活进程持有锁时，手动续期一律拒绝」。这条规则**安全但没用**：保活默认开着，于是
「续期」按钮永远只回一条错误，对话请求需要年轻凭证时也同样失败。0.4.0 保留「只有一个写者」，把
拒绝换成转交：

```
$DSH_HOME/codearts-hub-keeper-request.json
  { protocol: 2, id: '<8 字节 hex>', at: <epoch ms>, keys: ['<accountKey>', …] }
```

- 保活进程状态文件新增 `protocol`（当前 `2`）与 `lastRequest: { id, at, keys, handledAt }`；
  `keeper.js` 的 `keeperSupportsRequests(state)` 判断能否转交（旧进程没有 `protocol`，等于 1）。
- 保活进程以 `KEEPER_WAKE_MS`（1 秒）轮询请求文件：命中新 id 就清掉文件、立即跑一轮（正在跑就
  排队一轮，绝不并发两轮），跑完把 `handledAt` 写进状态。
- 插件侧 `requestKeeperRenewal(account, { timeoutMs })` 只认**磁盘上的结果**：
  - 轮换落盘且未过期 → `{ ok: true, account }`（采纳）；
  - 出现 `needsLoginAt` / `nextRenewAt` / `lastRenewError` 变化 → `{ ok: false, settled }`（上游判定，
    立即返回，不等超时）；
  - 超时 → `{ ok: false, reason: 'timeout' }`，调用方可以自己续（输掉竞态的一方采纳赢家的写入）。
- `pool.renewNow()` 与 `pool.ensureFresh()` 都先走转交；`ensureFresh` 每个账号每
  `KEEPER_WAIT_COOLDOWN_MS`（30 秒）最多等一次，避免卡住的保活把每一步对话都拖住。
- 插件激活时若发现保活进程协议过期，会**重启它一次**（`upgradeKeeperIfNeeded`）。
- 保活进程的 `--home` 现在同时设置 `process.env.DSH_HOME`：否则它读写的仍是本机真实账号文件，
  却拿着另一个目录的锁——两个写者、一份数据，正是锁要防的事。

`accounts/action` 的 `renew` 结果多一个 `by` 字段（`keeper` | `plugin`），前端据此说明是谁刷的。

### 11.2 目录持久化与推理档位

运行态文件新增 `catalog` 段：

```
catalog: {
  at: '<ISO>',
  source: 'live' | 'cache' | 'seed',
  models: [{ id, name, contextWindow, maxTokens, supportsImages, sources, strengths, defaultStrength }],
  variants: { '<lowercase model id>': { strengths: [...], defaultStrength } },
}
```

- 发现成功 → 落盘；冷启动 → 先恢复再后台刷新（`pool.restoreCachedCatalog()`）。
- 发现跑不起来（没有可用账号）→ **不覆盖**已知目录，只安排 `CATALOG_RETRY_MS`（90 秒）后重试；
  快照里的 `catalog.source` / `catalog.retryAt` 让页面能说清当前看到的是什么。
- 档位表在多个账号之间依次尝试，一个账号被拒不等于整张表消失；`pool.strengthsFor(id)` 在目录是
  种子清单时仍返回历史学到的档位，`adapter.resolveModel()` 因此继续发布 `reasoning.efforts`。

宿主契约（`dsh-llm` `normalizeModelInfo`、`dsh-api-session-controller` `buildModelCatalog`）的两条
铁律，插件必须遵守：

1. 没有档位时**不返回** `reasoning` 字段（整个档位入口不渲染，这是合法的）；
2. 绝不返回 `reasoning.efforts: []`——宿主判为非法元数据，且校验在 provider 层，会让整个 `codeart`
   分组从模型选择器里消失。

### 11.3 档位表的两种空答案，不能混为一谈

`POST /v1/model/thinking-variants` 的 `200` 有两种含义完全不同的空：

- `{ variants: {} }`：**权威答案**——上游确实不给任何档位。此时清空已学到的表是正确的。
- `200` 但**没有 `variants` 字段**（或不是 JSON）：**坏答案**。`fetchThinkingVariants` 现在抛
  `THINKING_VARIANTS_SHAPE`，`pool.loadThinkingVariants` 会换下一个账号，全失败则保留旧表。

如果按「空表 = 没有档位」处理，一次坏响应就会把持久化的档位表覆盖成 `{}`，重启也回不来——这正是
问题 B 的现象（推理强度消失）。
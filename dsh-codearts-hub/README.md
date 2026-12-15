# CodeArts 中枢

把华为云 CodeArts 的账号池接进 DeepSeek Harness（DSH）：左侧栏一整页控制台，管账号、
管**账号还能用多久**、管自动续期、管模型路由、管本机用量、管定时作业；对话窗口里同时提供
CodeArts 的模型（DeepSeek、GLM、盘古、Qwen、Kimi 等）。

插件有两个入口，共用同一份账号、模型、用量与运行时状态：

- **左侧栏「CodeArts 中枢」**：整页控制台，八页 —— 总览 / 账号 / 模型 / 用量 / 自动化 /
  更新 / 诊断 / 关于；
- **设置 → CodeArts 中枢**：同一批能力的设置卡片（默认落在「账号」页，带关闭按钮），
  适合在设置里顺手改一下。

日常操作在左侧栏完成；不想开图形界面时，九个 CLI 子命令覆盖同样的检查工作。

| 项 | 值 |
|---|---|
| 包名 / bundle | `dsh-codearts-hub` |
| Loader 行 id | `llm-codearts-hub` |
| 显示名（侧栏 / 设置卡片 / 页面标题） | `CodeArts 中枢` |
| LLM provider id | `codeart`（**故意不变**，已有会话继续可用） |
| provider 显示名 | `CodeArts` |
| CLI | `dsh-codearts-hub` |
| HTTP API 前缀 | `/api/codearts-hub/*` |
| 状态文件前缀 | `codearts-hub-`（在 `$DSH_HOME` 下） |

## 账号设计

账号不是一张 token 表，而是一个可运营的池子。每条记录都同时带着**三段互不相干的期限**和
一组**人工设定**，全部随凭证文件持久化（`$DSH_HOME/codearts-hub-accounts.json`，原子写、
0600 权限——因为里面是临时凭证）。

### 三个期限，三种钟，别混为一谈

| 时钟 | 存在哪个字段 | 有多长 | 能不能续 |
|---|---|---|---|
| **访问凭证**（STS：`security_token` + 临时 AK/SK） | `expiration` | 约 **2 小时**，签发即定、不因使用顺延 | 不能延长，只能拿一张新的（= 续期） |
| **续期链**（refresh token，每次续期轮换一次） | `refreshIssuedAt`（每次登录/续期成功都刷新） | 约 **30 天**，上游不给确切到期时间 → 全部标注「估算」 | 只要在到期前续上一次，就能一直滚下去 |
| **权益窗口**（套餐 / 积分有效期） | `termEndAt`、`planStatus`（来自上游统计接口） | 由套餐决定 | 与凭证无关：权益过期不等于凭证失效，反之亦然 |

`accountLifecycle()` 是唯一把这些折成一个状态的地方，页面、CLI、诊断与巡检都渲染它算出来的
对象，不在别处重算一遍——两边各写一份判定树，就是状态标签开始互相矛盾的起点。

### 账号生命周期状态

| 状态 | 标签（页面原样显示） | 色调 | 什么时候出现 |
|---|---|---|---|
| `disabled` | 已停用 | 灰 | `enabled === false`，不参与调度 |
| `needs-login` | 需要重新登录 | 红 | `needsLoginAt` 已置位（上游拒绝了续期）；或凭证已过期**且**已无法续期（没有 refresh token / 续期链估算到期） |
| `expired-renewable` | 凭证已过期 · 可续期 | 黄 | 凭证过期，但仍有 refresh token 且续期链未到期 → 下一轮续期会救回来。**与「自动续期」开关无关**：关掉它只是不由后台去续（页面另有「自动续期已关闭」标签），手动点「续期」照样能救 |
| `renew-failing` | 续期失败 · 将重试 | 黄 | `renewAttempts > 0`，还没被判死 |
| `term-expired` | 权益已到期 | 黄 | 凭证仍然有效，但 `planStatus === 'expired'` 或 `termEndAt` 已过 |
| `renewing` | 续期中 | 蓝 | 凭证在 **30 分钟**窗口内，下一轮就会被换掉 |
| `active` | 有效 | 绿 | 凭证有效且没有别的毛病 |

判定顺序（先到先得，`lib/store.js` 的 `accountLifecycle`）：`disabled` → `needs-login` →
`expired-renewable` → `renew-failing` → `term-expired` → `renewing` → `active`。

账号页每行都必须同时给出这三行：

```
凭证 hh:mm 后到期 | 凭证 已过期
续期链 约 N 天（估算） | 续期链 已到期（估算）
权益 至 YYYY-MM-DD · N 天 | 权益 已于 YYYY-MM-DD 到期
```

「权益」那一行在上游从未报过期限时整行不显示——不编一个假日期出来。

### 记录里都有什么

凭证与期限字段：

| 字段 | 作用 |
|---|---|
| `expiration` | STS 访问凭证到期时刻。判断「还能不能发请求」只看它。 |
| `refreshToken` / `dpopPrivateKey` / `clientId` / `codeVerifier` | 续期链。refresh token 与 DPoP 私钥绑定，**一次性**：用一次就换一张。 |
| `refreshIssuedAt` | 续期链签发时刻。`+30 天` 就是「大概什么时候必须重新登录」的估算。 |
| `lastRenewAt` / `lastRenewBy` / `lastRenewError` | 最近一次成功续期的时间、来源（`keeper` / `plugin` / `manual`）、最近一次失败原因（≤200 字）。 |
| `renewAttempts` / `nextRenewAt` | 连续失败次数与「下次最早可重试时间」，退避用。 |
| `needsLoginAt` | 判定必须人工登录的时刻；登录成功后清空。 |
| `lastLoginAt` / `loginCount` | 最近一次登录成功时间与累计登录次数。 |
| `planName` / `planStatus` / `termStartAt` / `termEndAt` / `creditsRemain` / `creditsTotal` / `termCheckedAt` | 上游权益缓存。离线时也能显示上次读到的套餐与截止日。 |

人工设定的运营字段（这些**永远不会**被续期或重新登录重置）：

| 字段 | 作用 |
|---|---|
| `enabled` | 是否参与对话调度。停用的账号不会被选中，但仍可单独测试、签到、续期或删除。 |
| `autoRenew` | 该账号是否参与自动续期保活，默认开。关掉它只影响**后台**保活：你手动点「续期」、或一次请求需要刷新时，仍然会续。 |
| `weight` | 调度权重 1–100。选择时按「空闲槽位 × 权重」比较：权重 2 在同样空闲时被选中的份额翻倍，快满的账号仍会让位给空账号。 |
| `group` | 自由分组（≤64 字），只用于筛选与批量查看，不改变路由。 |
| `note` | 备注（≤200 字），只展示。 |
| `tasksEnabled` | 是否参与每日签到等任务，与接流量相互独立：可以停用接流量但继续签到。 |
| `disabledModels` | 该账号禁用的模型名单（小写、精确匹配、上限 100 条）。只影响「这一对账号 × 模型」。 |

`normalizeAccount()` 负责默认值：`enabled` 默认真、`tasksEnabled` 缺省随 `enabled`、
`autoRenew` 默认真、`weight` 默认 1。缺字段意味着「用默认值」，不是「被重置」。

## 凭证续期与保活（核心行为）

### 2 小时是上游的死限制，但「隔天就要登录」不是

OAuth 换来的临时凭证签发时刻 + 2.00 小时到期，没有延长接口——这是华为云上游的硬约束，
任何客户端都绕不过。但登录拿到的 refresh token 有约 30 天寿命，**每续期一次就轮换出一张新的
30 天**。所以「不用反复登录」靠的不是延长凭证，而是别让这条链断掉。

### 上一版真正的 bug

旧实现里，保活进程遇到凭证已经过期的账号时，直接把它记成「必须重新登录」然后 **`continue`
跳过，完全不再尝试续期**。可那时 refresh token 多半还有几周寿命——于是**机器睡一晚、DSH 关半天**
这种最常见的场景，就白白要求用户重新登录一次。用户看到的是「这插件隔两天就掉线」，真实原因
只是它把「凭证过期」误当成了「续期链已死」。

### 现在的规则（`lib/renew.js`，保活进程与进程内共用同一份实现）

1. **该续期的条件**：凭证进入 30 分钟窗口 **或** 已经过期。过期不再等于判死。
2. **只跳过、不判死的情况**：`autoRenew === false`；没有 refresh token（本轮报告为「需要重新
   登录」，不动记录）；`nextRenewAt` 还没到（退避中）；已经置了 `needsLoginAt`。
3. **成功**：写回新凭证，`renewAttempts = 0`、`nextRenewAt = null`、`lastRenewError = ''`、
   `needsLoginAt = null`、`lastRenewAt = now`、`refreshIssuedAt = now`、`lastRenewBy = 来源`。
   运营字段一律原样保留。
4. **失败且是鉴权错误**（上游明确拒绝 refresh token）：置 `needsLoginAt = now`、
   `renewAttempts` 归零（不再重试）、记下 `lastRenewError`。**账号记录绝不删除。**
5. **失败但不是鉴权错误**（网络、5xx、超时）：`renewAttempts += 1`，按退避表安排
   `nextRenewAt`，记下 `lastRenewError`。**记录不删、凭据不清空**——上游恢复后下一轮还能救回来。

### 0.3.1 修掉的 bug：「用着用着就要重新登录」的真正原因

用户报的现象是「调用这个上面的模型，大约 30–60 分钟账号就失效，还必须重新登录」。日志给出了
确切的因果链，而且与上游无关：

```
2026-11-29T09:18:41.580Z renewed hw015500032 (valid to 11:18:41)
2026-11-29T09:18:41.660Z renew failed for hw015500032 (needs sign-in):
                         token endpoint 400: invalid refresh token: 'the refresh token has been used'
```

同一个账号在 **80 毫秒**内既「续期成功」又「需要重新登录」——这是**两个保活进程**在抢同一张
一次性 refresh token：赢的那个把链轮换掉并写回磁盘（正确），输的那个拿着已经作废的旧 token 去
换，被上游回 `has been used`；旧代码把这个 400 一律当成「鉴权拒绝」，于是给账号打上
`needsLoginAt` —— 一个体检完全健康的账号就这样变成了「需要重新登录」。现场确实同时跑着三个
保活进程（其中两个是同一秒被拉起的）。

三个独立缺陷叠在一起：

1. **保活进程没有真正的单实例锁**。旧版用「心跳文件新鲜 + pid 存活」判断，这既不是互斥、也不
   可靠：心跳写失败就会误判为「已经死了」。现在改成 `codearts-hub-keeper.lock`（`openSync` 的
   `wx` 才是真原子），**锁持有者即续期负责人**；心跳只用来判断它是否还在推进。拿不到锁的进程
   在读到任何凭据之前就退出。
2. **心跳写失败（Windows `EPERM: rename`）被当成「进程已死」**，于是插件又拉起一个保活进程。
   `writeJsonAtomic()` 现在对 `EPERM/EACCES/EBUSY/EEXIST` 做递增退避重试（总计约 1 秒），
   而「文件不存在」与「文件很旧」也被区分开——刚启动的保活进程不会被当成卡死。
3. **「refresh token 已被使用」被误判为鉴权拒绝**。这类错误现在带 `race: true` 且
   **`auth: false`**；续期失败时会**重读账号库**，把并发写者已经落盘的新凭据**采纳**
   （`state: 'adopted'`），并在短暂停顿后再读一次，覆盖「另一个写者刚换完、还没 rename 完」
   的窗口。只有确实没有任何新凭据落盘时，才判定这条链真的死了。

另外加了看门狗：锁持有者心跳超过 **10 分钟**没更新（拿着锁却不干活）会被替换一次，替换前先
结束旧进程——避免「保活开着但什么都不续期」这种更难排查的状态。

退避阶梯（`renewBackoffMs`，超过 5 次一直是最后一档）：

| 连续失败次数 | 下次重试间隔 |
|---|---|
| 1 | 1 分钟 |
| 2 | 5 分钟 |
| 3 | 15 分钟 |
| 4 | 1 小时 |
| ≥5 | 6 小时 |

### 0.4.0 修掉的 bug：点「续期」总是弹错误

上一版把「保活进程持有锁」和「谁都不许再续期」当成了同一件事，于是保活活着（默认就活着）时，
点「续期」得到的永远是一条错误：*保活进程正在负责续期：手动续期会消耗同一个一次性刷新令牌*。
这句话本身没错，但它回答的是「为什么不让你点」，而用户点这个按钮想要的是「现在就续一次」。真正
的后果不止是按钮难看：一次需要年轻凭证的对话请求会拿到同一类错误并直接失败——失败记录里的
`[CODEARTS_CREDENTIAL_EXPIRED] 账号 … 的凭证正在由保活进程续期` 就是这么来的。

现在仍然只有一个写者，但请求可以**转交**：插件写一份请求（`codearts-hub-keeper-request.json`）
→ 保活进程 1 秒内醒来跑一轮 → 插件从磁盘采纳轮换结果（`requestKeeperRenewal`）。按钮、CLI 和
对话请求因此都能真的拿到新凭证；只有保活进程不回应时（旧版本、卡住、已退出）才退回进程内
续期——那一刻输掉竞态的一方采纳赢家的写入，而不是把账号判死。

### 保活进程 vs 进程内续期：谁在管，另一方才安全

refresh token 是**一次性**的：两个写者同时刷新，会把彼此的链互相作废。所以插件把「谁负责续期」
做成互斥的两态：

- **常驻保活进程**（`keepAlive`，默认开）：一个 detached 的 Node 进程，每 **20 分钟**过一遍账号，
  只续「30 分钟内要到期」和「已经过期」的那些，把新凭证写回同一份
  `codearts-hub-accounts.json`。心跳每 **30 秒**写一次，超过 **90 秒**没更新就算「没有进展」
  （但仍算活着——续期负责人由锁决定）。启动时优先选择 DSH 安装目录之外的独立 Node（系统 Node
  或 `$DSH_HOME/dsh-runtimes`），避免 Windows 升级时长期占用 DSH 主程序；找不到独立 Node 时才回退到
  宿主 Electron 的 `ELECTRON_RUN_AS_NODE`。单实例由 `codearts-hub-keeper.lock` 保证；日志在
  `$DSH_HOME/codearts-hub-keeper.log`。
- **进程内按需续期**：请求发现凭证该换了就先换再发。DSH 开着时这就是全部所需。保活进程持有锁
  时它**不去抢那颗一次性令牌**，而是把「现在续一次」写成请求文件，等保活跑完再从磁盘采纳（见上
  一条）；只有保活不回应时才自己续。万一还是撞上了（例如另一个 DSH 窗口同时写入），走的也是第 3
  条的「采纳」路径，而不是判死。
- **手动「续期」= 同一条握手**：保活进程活着时不再拒绝，而是把它当一次按需续期请求处理（CLI 的
  `renew` 也一样，并且会说明这次是保活刷的）。凭证其实还有效的账号，保活不会动它——CLI 因此直接
  报「凭证仍有效，无需续期」，不再白等一轮。
- **升级会顺手换掉旧保活进程**：保活进程比插件活得久，插件激活时发现它对不上握手协议就重启它一次，
  而不是长期同时维护两套行为；它的状态文件里写着 `protocol` 和实际 `execPath`，诊断页能直接看到。
  停止保活会发送终止信号并清理锁，但不等待进程退出。准备升级 DSH 时，可先关闭保活并在任务管理器
  确认保活 PID 已退出；使用 Electron 回退路径时尤其应这样做。保活脚本所在的插件目录也需保持可用。


保活进程只在「有账号开着自动续期且有 refresh token」时才有活干：连续三轮无事可做会自己退出，
DSH 之后需要时再把它拉起来。

**结论**：DSH 关一整夜、关几天，回来都不用重新登录；只要这条链别断超过约 30 天。

## 模型目录与推理强度

模型选择器里那个「思考档位 / 推理强度」子菜单，**不是**插件自己画的：宿主把它渲染成
「适配器的 `resolveModel()` 回包里有没有 `reasoning.efforts`」。宿主侧的契约（`dsh-llm` 的
`normalizeModelInfo` + 模型目录 RPC）有三条硬规则，插件的实现必须逐条对得上：

- 不返回 `reasoning` 字段 → 宿主既不做校验也不报错，但**整个档位入口不会渲染**（`ModelSelect`
  只在 `model.reasoning !== undefined` 时画那一行），子菜单因此根本没有入口；
- 返回 `reasoning.efforts: []`（空数组）→ 宿主判为**非法元数据**，而这个校验发生在 provider 层，
  于是**整个 `codeart` 分组会从选择器里消失**。所以插件宁可返回「没有档位」，也绝不返回空数组；
- 档位 id 没有固定词表（`low/high/max/xhigh/minimal/none` 都是上游自己的），约束只有：id 非空且
  唯一、name 非空、`defaultEffort` 必须属于 `efforts`。插件只把上游 `thinking-variants` 承认的档位
  报上去，绝不自己编。

### 0.4.0 修掉的 bug：推理强度（思考档位）消失

「思考档位」来自 `POST /v1/model/thinking-variants`，而这一步只在目录发现**成功**之后才跑。可是
DSH 经常是在**凭证已经过期**的时候启动的（保活进程要一分钟后才把这些凭证续上），那一刻没有任何
可用账号，发现直接跳过、退回内置种子清单——而种子清单里没有 `strengths`。于是模型菜单整小时没有
档位，直到下一次定时发现。诊断页上的现象是「模型解析（经 llm 服务）」那一行只有上下文、没有档位。

三处修掉：

1. **目录与档位一起持久化**：发现成功就把模型清单和档位表写进 `codearts-hub-runtime.json` 的
   `catalog` 段；下次冷启动先读它，再后台刷新。于是「凭证过期时启动」不再等于「档位消失」。
2. **跳过发现不再覆盖已知目录**：跑不了的发现只保留现状，不再用种子清单把它换掉。
3. **快速重试 + 多账号兜底**：非实时目录每 90 秒重试一次；问档位时依次换下一个账号，一个账号被
   拒不会让整张表归零。页面上会写明目录来源是「实时 / 缓存 / 内置」。

另外：档位表也参与「实际发出去的请求」——`stream()` 只发这个模型**确实支持**的档位，避免上游
用一次 400 回答一个不该出现的下拉选项。

## 添加账号 / 重新登录

### 为什么这件事需要三个按钮

`codearts.huaweicloud.com/portal/authorize` 这个授权页**没有自己的登录表单**：浏览器里已经
有华为云会话时，它直接把**当前登录的那个账号**再批准一次。所以上一版只有「点登录」一个动作时，
用户第二次点「登录」看到的永远是已经授权好的同一个账号——加不进第二个号，看起来就像插件坏了。

现在拆成三个模式（`POST /api/codearts-hub/login`，body `{ mode, key? }`）：

| mode | 行为 | 界面按钮 | 用在什么时候 |
|---|---|---|---|
| `add` | 先走华为云 SSO 登出端点，再回到同一张授权页 | **添加账号** | 加**另一个**华为云账号 |
| `current` | 直接打开授权页，沿用浏览器现有会话 | **用当前浏览器账号登录** | 刷新「浏览器当前那个」账号的凭证 |
| `relogin` | 直接打开授权页，`key` 指定要修的账号 | 账号行上的**重新登录** | 修一个「需要重新登录」的账号 |

账号列表为空时，主按钮写的是「使用华为云账号登录」，走的却是 `current`——还没有别的账号需要保护，
先登出反而是多余的一步。有了第一个账号之后，主按钮才变成「添加账号」（`add`）。

`add` 先访问的是：

```
https://auth.huaweicloud.com/authui/logout?service=<授权页 URL>
```

浏览器清掉华为云会话后，该端点 302 回授权页，这次才会显示登录表单。被「登出」的只是浏览器里
那一次网页登录，**已保存的账号、凭证与保活进程都不受影响**。

`relogin` 故意**不**先登出：它要做的是把同一个账号再批准一次，而最常见的情况（浏览器里登录的
就是要修的那个号）先登出会平白多要一次密码。所以它按「先试快的、撞墙再换路」走，界面会说实话。

### 0.3.2 修掉的 bug：「重新登录 B 却总是登录成 A」

用户报的现象：**重新登录完一个账号，再重新登录另一个账号时，自动登录的却是原来那个账号。**

根因还是同一件事——华为云一个浏览器会话同时只能登录一个账号，授权页会直接批准**当前登录的那个**。
旧实现只有一条路（直接打开授权页），于是在「浏览器是 A、要修的是 B」时：授权页回的是 A，
插件把 A 的凭证写了一遍，然后告诉用户「浏览器登录的是另一个账号，请再点一次」——而再点一次
**结果完全一样**，因为浏览器会话永远不会自己变成 B。如果 A 当时不在列表里，还会顺手多出一个
重复条目。

现在改成三件事：

1. **不匹配就一个字节都不写。** `onAccount` 发现交回的账号不是目标账号时，直接返回
   `mismatch`，账号库原封不动——不会把 A 刷新一遍，更不会凭空多出一个条目。目标账号 B 保持
   原样，等真正的授权回来。
2. **不把这次尝试判死，而是原地换路。** 回环服务器、重定向 URI、PKCE verifier、DPoP 密钥都还
   有效，只有门户 ticket 要换一张。所以插件给**同一次尝试**另发一条
   `authui/logout?service=<授权页>` 链接——先退出当前账号，再让登录页出现。点完它，回调落回
   **同一个** state，卡片继续轮询，B 一登进去就自动收尾。
3. **只升级一次，不循环。** 第二次还是错账号就结束这次尝试，并明说「自动切换已经用过一次，
   请手动退出华为云登录，或用无痕窗口」。绝不让用户在两页之间来回弹。

界面上的表现：卡片停在「浏览器当前登录的不是「B」」，旁边出现**改用目标账号登录**；浏览器那一页
也会解释清楚并给出同一个按钮。点下去——退出当前账号 → 用 B 登录 → 回到卡片显示「账号 B 已重新
登录，保活已恢复」。

「复制链接 / 无痕窗口」仍然是兜底方案，只是现在大多数情况下用不上了。

### 复制链接 / 无痕窗口（兜底方案）

浏览器仍然把原账号带回来时，页面会明说「还没有换成新账号」，并给两条出路：

1. 再点一次「添加账号」，并在登录页上选「使用其他账号登录」；
2. 点**复制链接**——复制的是一条**纯授权页**地址（不含登出步骤），粘到**无痕窗口**里打开。
   无痕窗口没有旧会话，一定是你手输的那个账号。回调仍然回到本机。

登录用的是华为云 OAuth2 授权码 + PKCE + DPoP，回调走插件自己临时拉起的**回环端口**
（`http://127.0.0.1:<随机端口>/oauth/callback`），授权结束即关；一次尝试的窗口是 10 分钟，
超时状态变成「授权超时，请重新点击登录」。

### 重新登录不会重置你配过的东西

每条写回凭证的路径都经过 `preserveAccountMeta()`：`label` / `group` / `note` / `weight` /
`enabled` / `tasksEnabled` / `autoRenew` / `disabledModels` 一律从旧记录带过来。上一版是整条
替换，于是一次例行重新登录会把你改过的权重、分组、备注、禁用模型悄悄打回默认值——那是个 bug。

### 令牌粘贴（降级路径）

`POST /api/codearts-hub/token` 可以粘一个安全令牌进来，适合脚本或排查场景。注意 CodeArts 的
请求需要**三项**同时具备：`security_token` + 临时 `accessKeyId` + `secretAccessKey`，只给令牌
无法完成签名，接口会直接这么告诉你。粘贴来的账号**没有 refresh token**，凭证一过期就只能重新
登录——它天生是个短命通道，别把它当主力。

## 自动化

自动化页把插件里的常驻定时器变成可见、可开关、可手动执行的作业。它**不新起一套调度**：原来的
定时器仍是引擎，这一层给它们名字、开关、上次结果、真实的**下次执行时间**和「立即执行」按钮。

| id | 作业 | 周期 | 可开关 | `nextRunAt` 从哪来 |
|---|---|---|---|---|
| `renew` | 凭证续期保活 | 每 20 分钟 | 是（`keepAlive`） | 保活最近一轮 + 20 分钟；保活没在跑时为空 |
| `daily-claim` | 每日签到 | 每天 1 次（启动 30 秒后首次） | 是（`autoClaim`） | 今天已签 → 下一个本地 00:00；否则就在本轮 |
| `catalog` | 模型目录刷新 | 每 N 小时（= `discoveryIntervalMs`，默认 1 小时） | 否 | 目录更新时间 + 间隔 |
| `account-health` | 账号巡检 | 每 6 小时（启动后 1 分钟首次） | 否 | 上次执行 + 6 小时；还没跑过时＝启动后 1 分钟 |
| `usage-cleanup` | 用量账本清理 | 每天 1 次（启动后 2 分钟首次） | 否 | 上次执行 + 24 小时；还没跑过时＝启动后 2 分钟 |
| `update-check` | 更新检查 | 每 24 小时 | 是（`update.background`，默认关） | 上次尝试 + 24 小时；从未检查过时为空 |

每行展示：状态 / 周期 / 上次执行 / 上次结果 / **下次执行** / 连续失败次数 / 开关 / 立即执行。

- **六个作业都有真引擎**：续期靠保活进程、签到靠每小时 tick、目录靠发现定时器、更新检查靠自己的
  24 小时循环，`account-health` 与 `usage-cleanup` 由插件自己的两个定时器驱动——写在页面上的周期
  必须有人在跑，否则还不如不写。
- **`nextRunAt` 是算出来的，不是写死的文案**：它来自对应引擎自己的时钟（保活的心跳、目录的
  更新时间、上次执行时间），所以页面上的「下次执行」是一个可以核对的事实。`null` 就显示「—」，
  不编一个时间。
- **`consecutiveFailures`**：连续失败次数，成功一次归零。`renew` 这一行特殊——保活报的是每个
  账号的结果，所以这里展示的是「本轮被判为需要重新登录的账号个数」。
- **每次经注册表执行都留一行记录**：耗时 + 一句结论（例如「发现 N 个模型」、
  「保留 N 天（原有 M 天，保留期 60 天）」），失败记一行短原因、不记堆栈。续期 / 签到 / 目录 /
  更新这四类作业的「上次执行、上次结果」直接取各自引擎的时钟与状态，所以显示的和真实发生的
  是同一件事。
- **同一个作业同时只跑一个实例**；手动「立即执行」也走同一把锁。
- 三个开关写进插件**运行时文件**，不改你的 profile patch。`renew` 的开关等于启停保活进程；
  `daily-claim` 的开关等于 `autoClaim`；`update-check` 的开关等于后台更新检查。
- **`renew` 的「立即执行」有分寸**：保活进程活着时它**不**在进程内抢刷新（refresh token
  一次性），只回报「保活进程运行中，本轮续期 N 个、跳过 M 个、需要重新登录 K 个」；保活没在跑
  时才真的跑一轮续期。`account-health` 立即执行会给出一句按生命周期分组的人话清单。

## 用量

用量页回答的是「这台机器上，本插件替你发了多少请求」，**不是账号额度**——CodeArts 没有额度
查询接口，官方明细在
[华为云官方用量页](https://codearts.huaweicloud.com/portal/settings/personal-usage)，页面和
CLI 里都给了这个链接。

- **口径**：只统计**经本插件发出并拿到上游 usage 的请求**，按本地日与本地小时分桶，记
  `requests` / 输入 token / 输出 token / 缓存命中 token。所以只会出现真正调用过的模型和账号。
- **保留期可配**：`usageRetentionDays`，默认 **60 天**（取值收敛在 1–3650）。写账本时按天裁剪，
  `usage-cleanup` 每天再按同一口径清一次；更早的分桶会被移除，不会无限长胖。
- **四个视图**：今日、累计（含活跃天数）、**近 30 天窗口**、近 7 天按天的缓存命中率；另有今日
  24 小时分桶、按模型、按账号三张表。缓存命中率 = 缓存命中 token ÷ 输入 token，掉了通常意味着
  系统提示词前缀变了或上下文变长。
- **积分 / 套餐 / 有效期来自上游**：`/credits` 读一次上游统计接口（含今日签到状态），结果在进程内
  缓存 **2 分钟**；成功读到就把套餐名、状态、起止时间、积分余额折进账号记录的权益缓存，离线时
  页面还能显示上次读到的截止日，而不是一片空白。
- **会话槽位**：每账号 3 个并发槽位，宿主每 10 秒把占用快照写到运行时文件，CLI `usage` 会带上
——这正是「刚才为什么要等半分钟」的答案。

## 更新检查

更新检查只做「发现」，不下载、不覆盖自身文件——DSH 插件由 Plugin Manager 安装与替换。三条硬约束：

1. **后台检查默认关闭**：不配置就一个请求都不发。打开后启动补查一次（内存里的发布信息重启就丢），
   之后每 24 小时一次；一小时内最多补查 6 次，避免崩溃重启循环刷穿配额。
2. **失败不致命**：超时、HTTP 错误、坏 JSON 只变成一行短原因，对话与账号照常工作。
3. **只落安全字段**：上次尝试 / 上次成功 / 最新版本与发布页，不落响应体、请求头或凭证。

更新源四选一：GitHub 仓库（Releases API，失败自动回退 `releases/latest` 重定向）、JSON 清单
URL、npm 包、本地清单文件（离线/自建构建）。手动「立即检查」不受每日节流限制。状态、错误与
更新说明都在「更新」页；清单文件的格式示例见 `docs/update-manifest.example.json`。

## 配置

插件行 `llm-codearts-hub` 接受六个可选项，写在 profile 的 `cordis.patch.yml` 里：

```yaml
- id: llm-codearts-hub
  name: dsh-codearts-hub
  config:
    enabledModels: [GLM-5.2, deepseek-v4.1-flash-1017]   # 只推荐这些；留空/省略 = 全部模型
    discoveryIntervalMs: 3600000                          # 模型目录刷新间隔，默认 1 小时
    autoClaim: true                                       # 每天自动签到一次，默认关闭
    showDock: false                                       # 关掉输入框下方的 CodeArts 读数
    keepAlive: false                                      # 关掉凭证保活进程（默认开启）
    usageRetentionDays: 60                                # 用量账本保留天数，默认 60
```

| 键 | 默认 | 说明 |
|---|---|---|
| `enabledModels` | 空 = 全部 | 模型选择器里的**推荐**集合。它只是推荐，不是限制：已选定被取消模型的会话仍然可以继续请求。 |
| `discoveryIntervalMs` | `3600000` | 模型目录刷新间隔，同时也是自动化里 `catalog` 作业的周期。 |
| `autoClaim` | `false` | 每天自动签到一次。定时器一直装着、每次触发都重读开关，所以启动之后再打开也立刻生效。 |
| `showDock` | `true` | 输入框附近两处读数（工具行「积分合计」+ 下方「Model · 倍率」）。只在当前会话选中 CodeArts 模型时出现，选别的 provider 时两处都不出现、也不轮询。 |
| `keepAlive` | `true` | 常驻保活进程。默认开是有理由的：凭证只活 2 小时，而链断 30 天才需要重登。 |
| `usageRetentionDays` | `60` | 用量账本保留天数（1–3650）。 |

图形界面上的开关是同一件事的运行时入口：模型勾选、自动化开关、保活启停都写进
`$DSH_HOME/codearts-hub-runtime.json` 并**立即生效**（不必重启）；运行时值优先于 profile 配置，
profile 配置是启动时的初始值。

## 安装

```sh
# 在 DSH 的 Plugins 页面「添加插件」里选择本地目录，或
dsh plugin --profile desktop add D:\AI-Projects\DeepSeek\Plugins\dsh-codearts-hub
```

本插件没有构建步骤、没有 npm 运行时依赖，就是一个普通 DSH bundle（`dsh.bundle.patch` +
`dsh.client`）。它在 Loader 里只插入自己的一行 `llm-codearts-hub`，不覆盖任何其它插件的行，也只
认领 `codeart` 这一个 provider id。

## 使用

1. 打开 DSH 左侧栏「CodeArts 中枢」（或 设置 → CodeArts 中枢）。
2. 点「使用华为云账号登录」，浏览器登录华为云账号，授权后自动跳回本机。
3. 新建对话，模型选择器里就会多出 `CodeArts` 服务商与它的可用模型。

### 八页各管什么

| 页面 | 内容 |
|---|---|
| 总览 | 账号数、按生命周期分布、凭证与续期链的最小剩余、积分合计、最近签到、保活状态、**下次自动化执行** |
| 账号 | 每账号三行期限 + 生命周期徽标 + 权重/分组/备注/参与签到/**自动续期开关**；动作：启用停用、测试、续期、**重新登录**、签到、编辑、删除 |
| 模型 | 勾选推荐模型、重新发现目录、看每个模型的上下文/输出上限/是否支持图片/积分倍率 |
| 用量 | 今日 / 累计 / 近 30 天 / 近 7 天缓存命中率 / 今日小时分布 / 按模型 / 按账号 |
| 自动化 | 六个作业的一行一条：状态、周期、上次执行与结果、下次执行、连续失败、开关、立即执行 |
| 更新 | 当前版本、更新源配置、手动检查、如何更新 |
| 诊断 | 失败记录、bundle 自检、保活进程、路径、测试当前模型 |
| 关于 | 插件身份、文件位置、只落本机的承诺 |

### 其它几条要点

- **多账号轮转**：某个账号的会话槽位被占时，请求自动换到下一个账号，不必干等——这是「停止生成
  后重新提问要等半分钟」的正解。一个账号禁用了某模型，只在那个模型上跳过它。
- **模型目录自动发现**：启动后与每 `discoveryIntervalMs` 各拉一次，从内置目录 / agent-center /
  限时福利三路合并；某一路失败不影响其余两路，全部失败时退回内置种子清单并在页面上列出告警。
  目录（连同下一条的档位表）会**落到运行态文件里**：冷启动时先读它，再在后台刷新。
- **推理档位**：每次刷新目录时向 `/v1/model/thinking-variants` 问一遍全部模型，把上游承认的档位
  写进宿主目录，于是对话的模型菜单里会出现思考强度子菜单（默认取上游的 `default_strength`）。
  没有档位的模型即使被传入档位也会被忽略，不会报错——这是上游的答案，不是插件的限制。档位表会
  随目录一起持久化，多个账号中一个被拒也不会让整张表消失（会依次换下一个账号去问）。
- **目录刷新失败会很快重试**：DSH 经常是「凭证已经过期」时启动的——那一刻发现不了任何模型，而
  只等每小时的定时任务会让模型菜单整整一小时没有思考档位。所以非实时目录（种子清单或缓存）会每
  `CATALOG_RETRY_MS`（90 秒）重试一次，直到真的发现成功；页面上的目录来源也会写明是「内置」「缓存」
  还是实时。
- **图片输入**：支持视觉的模型可以直接在对话里粘贴或拖入图片；不支持视觉的模型会收到一行
  `[image omitted …]` 占位，而不是一次莫名失败。
- **每日签到**：账号行上的「签到」（也可以整批），走福利中心的 `/v1/ops/delivery` +
  `/v1/ops/claim`，按本地日期去重；已签到会显示「今日已签到」。想开机自动签到就把 `autoClaim`
  打开。

## 命令行

九个子命令，输出**从不包含令牌内容**：

```sh
dsh plugin --profile desktop exec dsh-codearts-hub status [--json]           # 账号、三个期限、保活状态
dsh plugin --profile desktop exec dsh-codearts-hub models [--json]           # 向上游发现当前账号的真实模型
dsh plugin --profile desktop exec dsh-codearts-hub usage [--json]            # 本机用量 + 槽位 + 积分余额
dsh plugin --profile desktop exec dsh-codearts-hub identity [--json] [--fix] # 每个账号的稳定 user_id，查/合并重复条目
dsh plugin --profile desktop exec dsh-codearts-hub renew [--json] [--force]  # 立即续期一轮
dsh plugin --profile desktop exec dsh-codearts-hub recover [--dry-run] [--force]  # 重试「需要重新登录」的账号
dsh plugin --profile desktop exec dsh-codearts-hub doctor [--json]           # 环境诊断
dsh plugin --profile desktop exec dsh-codearts-hub logout                    # 清除本插件保存的凭证
dsh plugin --profile desktop exec dsh-codearts-hub checkin [--json]          # 立即执行一次每日签到
```

- `status` 给每个账号打三行：凭证有效至 / 续期链约 N 天后需重新登录（估算）/ 权益至。
- `renew` 在保活进程活着时**转交给它**执行（写请求、等一轮、读结果），不再拒绝；凭证仍有效的账号
  直接报「无需续期」。`--force` 的含义是「跳过转交、在这个进程里自己续」——保活进程是旧版本不认请求
  时用它，也可以用它强制换一张新凭证。
- `recover` 是给「需要重新登录」这个**粘性标记**准备的后悔药：清掉 `needsLoginAt` 后走一遍正常
  续期，如果磁盘上那张轮换后的令牌其实还能用，账号会直接回来、一次登录都不用；真的被上游消费了
  就重新打上标记，状态和跑之前一样，所以它不会让事情变坏。`--dry-run` 只列出候选账号；保活进程
  开着时默认拒绝（两个写者会抢同一张一次性令牌），加 `--force` 会临时停掉它、跑完再拉起来。
- `models` 是排查「模型选择器里怎么没有某个模型 / 没有推理强度」的第一手段：它打印上游真实返回
  的清单，而不是插件里那份种子清单，并且逐行标出思考档位——写「无思考档位」就表示上游的
  `thinking-variants` 对这个模型没有给档位，那个模型本来就不该有强度下拉；整批都没有则说明档位
  查询失败（命令会用 `warning:` 说明原因）。
- `identity --fix` 会合并同一个 `userId` 的重复条目；GUI 开着时不要同时跑会改写账号的命令
  （`logout` / `identity --fix` / `recover --force`）。
- `logout` 只清本插件保存的凭证，不影响华为云账号本身。

## HTTP API

一组精确路由，全部挂在 `/api/codearts-hub` 下。宿主不给插件路由加鉴权，所以每条路由自己做
**回环校验**：只接受 `127.0.0.1` / `::1` 的请求，其它一律 403。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/status?credits=force` | 全量快照（账号 + 生命周期 + 汇总 + 保活 + 自动化 + 用量 + 模型） |
| GET / POST | `/credits` | 强制刷新积分与签到状态 |
| POST | `/claim` | `{ keys? }`，为参与任务的账号领每日福利 |
| POST | `/login` | `{ mode, key? }`，三种模式见上文 |
| GET | `/login/status?state=` | 登录轮询 |
| POST | `/token` | 令牌粘贴降级（需 token + AK/SK） |
| GET / PATCH / DELETE | `/accounts?id=` | 读快照 / 改运营字段 / 删账号 |
| POST | `/accounts/action` | `enable`、`disable`、`test`、`renew`（别名 `refresh`）、`claim`、`set-auto-renew`（`{ enabled }`）、`relogin` |
| GET | `/update` · POST `/update/check` · POST `/update/preferences` | 更新检查 |
| GET | `/automation` · POST `/automation/run` · POST `/automation/toggle` | 自动化（`{ id }` / `{ id, enabled }`） |
| POST | `/enabled-models` · POST `/refresh-models` | 推荐模型 / 重新发现目录 |
| GET / POST | `/keeper` | 保活进程状态 / `{ action: "start"｜"stop" }` |
| POST | `/test-model` | 用指定模型发一次极小请求探活 |
| GET | `/doctor` | 诊断清单 |
| DELETE | `/logout` | 清空本插件保存的账号 |

## 从上一版迁移

- **状态文件改名，但内容照搬**：首次加载时把旧的 `codeart-accounts.json`、`codeart-usage.json`、
  `codeart-runtime.json` **复制**成 `codearts-hub-accounts.json`、`codearts-hub-usage.json`、
  `codearts-hub-runtime.json`；目标已存在就跳过，**旧文件原样留在磁盘上**作为备份，随时可以回滚。
  保活进程状态与更新检查记账是纯运行状态/缓存，不迁移，重新生成即可。
- **provider id 仍是 `codeart`**：已有会话里记的是 provider + model，所以**不需要重新选模型**，
  已有对话照常跑。改名只动了显示名、文件名、CLI 与 API 前缀。
- **运营配置全部沿用**：权重、分组、备注、启用状态、禁用模型、每日签到的参与开关都在账号记录里，
  复制文件时一起过来；新增的 `autoRenew` 对老记录默认开。
- 上一版记录里带「只读导入」标记的老条目会被当作普通账号处理——这一版已经没有这个概念，账号池、
  保活与诊断都不再读它。这类记录多半没有 refresh token，会自然落到「需要重新登录」，点一下
  「重新登录」就归位。
- **不再与已安装的 `dsh-codearts` 桥接**：这一版删掉了导入/接管那套路径。两个插件可以并存，但
  指向同一批账号时**只能有一个负责续期**（refresh token 一次性），别让两个进程抢同一张令牌。

## 已知限制

- 访问凭证约 2 小时、续期链约 30 天，都是上游的边界。保活进程连续 30 天以上没运行过、或链被
  上游作废，就只能重新登录一次；插件能做的是把这段窗口用到最长，而不是取消它。
- 「续期链约 N 天」是**估算**：上游从不说 refresh token 什么时候到期，这里按每次轮换约 30 天推算，
  只用于提示「大致什么时候必须重新登录」。
- 每账号 **3 个**并发会话槽位。占用只算**正在流式输出**的请求；只有**中途按停止**的请求会让账号
  冷却 **65 秒**（上游还会占着槽位约一分钟）。全部账号都满时会排队等待，最多 **150 秒**，等不到
  就以可重试的限流错误报给宿主，让宿主按自己的策略重试。
- 上游标称的输出上限不一定可用：聊天端点实测超过 **65536** 就报错，所以本插件按实测上限下发
  （`MEASURED_MAX_TOKENS`）；上下文长度用发现值，它只影响宿主的上下文计量。
- 权益期限来自上游统计接口的缓存：上游读不到时，页面显示的是上一次读到的值（并带检查时间），
  不会把旧值当成刚查到的。
- 用量账本只统计**本机经本插件发出**的请求，不等于账号总额度；换机器或清 `$DSH_HOME` 即丢失。
- 粘贴令牌的降级路径没有 refresh token，凭证过期后必须重新登录。
- 本插件与华为、DeepSeek 均无关联，名称仅用于描述兼容关系。

## 对话里出现「本轮运行失败」怎么查

宿主那条横幅只显示它自己重建后的错误，**上游真正的原因会被它丢掉**。所以本插件把每次失败都
留了一份：

- 「诊断」页的最近请求失败：时间 · 模型 · 错误码 · HTTP 状态 · 上游原文（保留最近 **8** 条）；
- CLI `doctor` 里的「最近一次请求失败」；
- 落盘位置：`$DSH_HOME/codearts-hub-runtime.json` 的 `lastFailure` / `failures`。

错误码用的是宿主的 `LLM_FAILURE_CODES`，含义与宿主的重试策略一致：

| 错误码 | 含义 | 宿主是否自动重试 |
| --- | --- | --- |
| `RATE_LIMIT` | 会话槽位占满 / 上游 429 | 是（退避重试 5 次） |
| `SERVER` | 上游 5xx | 是 |
| `TRANSPORT` | 网络中断、连接被重置、流被上游切断 | 是 |
| `TIMEOUT` | 请求超时 | 是 |
| `QUOTA` | 积分/额度不足、余额类业务错误 | 否（重试也没用） |
| `CONTEXT_WINDOW_EXCEEDED` | 上下文超出模型窗口 | 否 |
| `INVALID_REQUEST` | 请求本身不合法（其余 4xx：参数不对、该模型不接受图片等） | 否（改请求或换模型） |
| `ABORTED` | 用户自己按了停止 | 否 |
| `AUTH` | 续期链被上游拒绝 / 401、403 | 否（点「重新登录」） |
| `MISSING_CREDENTIAL` | 没有账号、全部停用、凭证已过期且暂时无法续期 | 否（登录或等续期） |
| `UNKNOWN_MODEL` | 会话里选的模型不在当前目录里（例如它已下架） | 否（换一个模型） |
| `UNKNOWN` | 上游给的原因无法归类，原文照样保留 | 否 |

`RATE_LIMIT` / `SERVER` / `TRANSPORT` / `TIMEOUT` 这四类由宿主的 `dsh-llm-retry` 自动退避重试，
也就是说一次网络抖动不该变成一次失败的回合。失败对象里的 `status` 只带真实 HTTP 状态（100–599），
不带 `0`——那正是上一版会让横幅显示成宿主自己的校验话术的原因。

## 回归测试

`test/` 下十七个脚本，用 DSH 自带的 Node 跑（Electron 的 `ELECTRON_RUN_AS_NODE`），不需要装依赖：

```powershell
$env:ELECTRON_RUN_AS_NODE=1
$exe = 'D:\Develop\DeepSeek\DeepSeek Harness.exe'      # 换成你的安装路径
& $exe dsh-codearts-hub\test\lifecycle.mjs              # 使用期限：三个期限 → 七个状态的中文标签与色调，重新登录后清空失败状态
& $exe dsh-codearts-hub\test\renew.mjs                  # 续期保活：过期仍续（上一版关机一晚就掉号的回归）、1m/5m/15m/1h/6h 退避、鉴权拒绝只置 needsLoginAt
& $exe dsh-codearts-hub\test\refresh-race.mjs           # 一次性 refresh token：被并发写者抢先用掉时「采纳」而非判死（0.3.1 掉号回归）
& $exe dsh-codearts-hub\test\keeper-lock.mjs            # 保活单实例：锁即负责人、心跳缺失不算死（EPERM 回归）、死锁可回收、只允许持有者释放
& $exe dsh-codearts-hub\test\atomic-write.mjs           # 状态文件原子写：多进程同时 rename 同一路径时不丢写
& $exe dsh-codearts-hub\test\state.mjs                  # 状态文件：codearts-hub-* 命名、旧 codeart-* 一次性复制迁移、账本保留期与 30 天窗口
& $exe dsh-codearts-hub\test\account-pool.mjs           # 运营字段默认值与保留、按「空闲槽位 × 权重」选号、逐账号禁用模型、保活接管时的保护
& $exe dsh-codearts-hub\test\keeper-handoff.mjs         # 续期转交：请求文件协议、采纳轮换、判定提前返回、超时、旧版本不认请求
& $exe dsh-codearts-hub\test\catalog-cache.mjs          # 目录持久化与档位：种子不覆盖已知目录、缓存恢复档位、多账号兜底、冷却
& $exe dsh-codearts-hub\test\automation.mjs             # 六个作业的字段、nextRunAt、开关、立即执行、连续失败计数与巡检报告
& $exe dsh-codearts-hub\test\updates.mjs                # 更新检查：版本比较、更新源校验、节流与失败形状
& $exe dsh-codearts-hub\test\slot-accounting.mjs        # 会话槽位记账：顺序执行不耗尽、早停冷却、陈旧占用回收
& $exe dsh-codearts-hub\test\switch-account.mjs         # 登录三种模式 add/current/relogin：登出→授权 URL、created/refreshed/mismatch 与提示文案
& $exe dsh-codearts-hub\test\add-account-button.mjs     # 卡片三个入口（添加账号→add、当前账号→current、重新登录→relogin）、自动续期开关、复制链接
& $exe dsh-codearts-hub\test\render.mjs                 # 真宿主 API + 迷你 React：槽位注册、八页渲染、输入框读数两格
& $exe dsh-codearts-hub\test\failure-shape.mjs          # 失败对象能被宿主 LlmError 重建，status 只在 100..599
& $exe dsh-codearts-hub\test\stream-failure.mjs         # 适配器 stream() 在断流/额度不足/槽位占满/停止时的终态
```

`keeper-lock.mjs` 会真的拉起一个子进程当「另一个保活进程」，`atomic-write.mjs` 会真的用六个子
进程抢同一个文件——这两项是在验证互斥本身，模拟不出来。

`failure-shape.mjs` / `stream-failure.mjs` 需要宿主的 `dsh-llm`，用
`DSH_LLM_LIB=file:///…/dsh-llm/lib/index.js` 指过去。`render.mjs` 是**有宿主更好、没有也能跑**的一项：
它默认连 `http://127.0.0.1:51997`（用 `CODEART_API` 或 `DSH_WEB_URL` 覆盖），有 `dsh web` 打印启动 URL
里的令牌时设 `CODEART_TOKEN`（或 `DSH_WEB_TOKEN`），它会先做一次 `/connect?token=…` 握手，然后对着真实
快照断言 v2 的形状；宿主没在跑、或返回 401，都属于环境问题而不是回归——这时它退回内置的 v2 快照，照样把
页面渲染、交互走一遍，并说明自己在哪个模式下跑的。

其余十一个完全离线，普通 `node` 也能跑：`lifecycle` / `renew` / `account-pool` 只调纯函数，`renew`
用桩掉的 `fetch` 注入续期结果；`state` / `automation` 把 `DSH_HOME` 指到临时目录，绝不碰你真正的
profile；`updates` 注入假 fetcher；`switch-account` 注入假 STS 交换并驱动真实回调；`slot-accounting`
只动内存里的槽位表；`add-account-button` 把 `fetch` / `window.open` / 剪贴板全部换成桩，直接驱动真实
`client.js` bundle，不需要宿主在跑。

## 架构

```
DSH 对话窗口
   │  宿主 LLM 服务（provider = codeart）
   ▼
dsh-codearts-hub 适配器  lib/adapter.js
   │  DSH 消息 → OpenAI chat/completions 形状；SSE → StreamChunk
   ▼
账号池  lib/pool.js         轮转 / 会话槽位记账 / 串行续期 / 句柄级等待
   │  x-auth-token + 华为云 AK/SK SDK-HMAC-SHA256 签名
   ▼
CodeArts /api/v2/chat/completions
```

- 签名与 DPoP/PKCE 原语在 `lib/crypto.js`（全部用 `node:crypto`，没有第三方依赖）。
- 登录在 `lib/login.js`：临时回环 http 服务收授权码，换 STS 临时 AK/SK 后立即关闭。
- 续期判定与执行在 `lib/renew.js`，保活进程（`lib/keeper-main.js`）与进程内走同一份实现——
  两边对「什么算该续期、什么算失败」必须逐字一致，否则就会出现上一版那种「一边判死一边等」。
- 模型发现、SSE 解析、错误分类在 `lib/upstream.js`；持久化、生命周期与账本在 `lib/store.js`；
  定时作业的注册表在 `lib/automation.js`。
- 宿主侧的 JSON API 在 `index.js`（`/api/codearts-hub/*`，仅回环地址可访问）。

## 交付说明

- 插件目录即交付物：`package.json` + `cordis.patch.yml` + `index.js` + `lib/` + `client.js` +
  `bin/` + `locale/` + `icon.svg` + `docs/` + `README.md`。没有构建步骤，没有运行时依赖。
- `research/` 是开发期资料（协议笔记、DSH 插件 API 摘录、契约文件），`test/` 是回归脚本，两者都
  不在 `package.json` 的 `files` 里，不属于发布内容。
- 凭证只保存在本机 DSH 主目录（0600），不上传；更新检查只读公开的发布信息，失败不影响对话。

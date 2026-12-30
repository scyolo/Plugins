# Plugins

本仓库用于存储本人开发、调试过程中使用的各类插件，涵盖开发辅助、自动化工具等类型，记录插件迭代与版本归档。

## 插件列表

| 插件 | 版本 | 说明 | 目录 |
|---|---|---|---|
| dsh-codearts-hub | 0.4.0 | DeepSeek Harness 左侧栏的 CodeArts 中枢控制台（总览 / 账号 / 模型 / 用量 / 自动化 / 设置 / 日志 / 更新），管理华为云 CodeArts 账号池：凭证 / 续期链 / 权益三个期限、自动续期保活、模型路由与推理档位、用量统计、定时作业 | [使用说明](dsh-codearts-hub/) · [下载 ZIP](releases/dsh-codearts-hub-0.4.0.zip) |
| dsh-confluence-hub | 0.9.2 | 汇流中枢（原 WorkBuddy 中枢）：统一管理 WorkBuddy 网关、CodeArts、多渠道模型账号与本机客户端，支持面板内一键自更新与 DSH 发现页更新 | [使用说明](dsh-confluence-hub/) · [下载 ZIP](releases/dsh-confluence-hub-0.9.2.zip) |
| magpie-plugin-suite | 1.1.1 | Magpie 工作台，支持九站接入、七站独立面板授权与签到、额度查询、Responses 滚动归档、Codex 原生压缩、会话统计和模型指纹检测 | [使用说明](magpie-plugin-suite/) · [下载 ZIP](https://github.com/scyolo/Plugins/releases/download/magpie-suite-v1.1.1/magpie-plugin-suite-1.1.1.zip) |
| dsh-pet | 0.4.14-prism.1 | 住在 DeepSeek Harness 里的桌面宠物：一百余个透明动画，可多开、能上桌面；集成 Obsidian Prism 像素伙伴（经典双宠 / 迷你蟹 / 四宠 / 单宠），支持点击 / 键盘互动、拖拽堆叠与会话状态联动 | [使用说明](dsh-pet/) · [下载 ZIP](releases/dsh-pet-0.4.14-prism.1.zip) |

## 安装打包插件

下载并解压对应 ZIP，得到以插件名命名的目录；在 DSH 的 **Plugins** 页面选择 **添加插件**，选中该目录即可。
ZIP 包含插件运行文件、源码与说明，不包含本机账号、密码、令牌、日志或插件运行状态。

本次 CodeArts 中枢发布还补充了保活运行时说明：优先使用 DSH 安装目录之外的独立 Node；
找不到时才回退到 Electron。停止保活只发送退出信号，升级 DSH 前可先关闭保活并确认其 PID 已退出。

### 汇流中枢安装与更新

- **面板一键自更新（推荐）**：已安装汇流中枢的用户打开面板顶部「插件更新」入口，点击「一键更新」即可升级到最新版（自动下载 Release 的 .tgz 安装包并自动回滚兜底）。也可在 DSH「设置 → 插件 → 插件详情」点击「一键更新」。
- **Git 在线源安装 / 官方发现页更新**：在「设置 → 插件」添加插件并填入：

    git+https://github.com/scyolo/Plugins.git#main&path:/dsh-confluence-hub

  使用上述 Git 源安装后，DSH 官方「发现」页也会显示原生更新提示。也可在「发现」页点击「添加索引」添加：https://raw.githubusercontent.com/scyolo/Plugins/main/market-index.json

- **ZIP 目录安装**：下载 [dsh-confluence-hub-0.9.2.zip](releases/dsh-confluence-hub-0.9.2.zip) 解压后，在 DSH「插件」页「添加插件」选中 dsh-confluence-hub 目录；之后在面板内即可一键自更新（首次自更新会自动切换为在线托管源）。
- **版本与数据安全**：每次发布包含固定提交安装源（不可变 SHA）、.tgz/.zip 安装包与 SHA256SUMS 校验；账号与渠道数据保存在 ~/.dsh/ 下，更新插件不会丢失账号。

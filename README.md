# Plugins

本仓库用于存储本人开发、调试过程中使用的各类插件，涵盖开发辅助、自动化工具等类型，记录插件迭代与版本归档。

## 插件列表

| 插件 | 版本 | 说明 | 目录 |
|---|---|---|---|
| dsh-codearts-hub | 0.4.0 | DeepSeek Harness 左侧栏的 CodeArts 中枢控制台（总览 / 账号 / 模型 / 用量 / 自动化 / 设置 / 日志 / 更新），管理华为云 CodeArts 账号池：凭证 / 续期链 / 权益三个期限、自动续期保活、模型路由与推理档位、用量统计、定时作业 | [使用说明](dsh-codearts-hub/) · [下载 ZIP](releases/dsh-codearts-hub-0.4.0.zip) |
| dsh-workbuddy-hub | 0.8.0 | 汇流中枢：DeepSeek Harness 左侧栏控制台，统一管理 WorkBuddy 网关、CodeArts、11 个模型渠道、本机客户端和 API 账号，含模型目录 / 用量 / 工作区面板、模型倍率与免费优先路由、API Key 管理、GitHub 登录与版本更新 | [使用说明](dsh-workbuddy-hub/) · [下载 ZIP](releases/dsh-workbuddy-hub-0.8.0.zip) |
| magpie-plugin-suite | 1.1.1 | Magpie 工作台，支持九站接入、七站独立面板授权与签到、额度查询、Responses 滚动归档、Codex 原生压缩、会话统计和模型指纹检测 | [使用说明](magpie-plugin-suite/) · [下载 ZIP](https://github.com/scyolo/Plugins/releases/download/magpie-suite-v1.1.1/magpie-plugin-suite-1.1.1.zip) |

## 安装打包插件

下载并解压对应 ZIP，得到以插件名命名的目录；在 DSH 的 **Plugins** 页面选择 **添加插件**，选中该目录即可。
ZIP 包含插件运行文件、源码与说明，不包含本机账号、密码、令牌、日志或插件运行状态。

本次 CodeArts 中枢发布还补充了保活运行时说明：优先使用 DSH 安装目录之外的独立 Node；
找不到时才回退到 Electron。停止保活只发送退出信号，升级 DSH 前可先关闭保活并确认其 PID 已退出。

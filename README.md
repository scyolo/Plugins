# Plugins

本仓库用于存储本人开发、调试过程中使用的各类插件，涵盖开发辅助、自动化工具等类型，记录插件迭代与版本归档。

## 插件列表

| 插件 | 版本 | 说明 | 目录 |
|---|---|---|---|
| dsh-codearts-hub | 0.4.0 | DeepSeek Harness 左侧栏的 CodeArts 中枢控制台（总览 / 账号 / 模型 / 用量 / 自动化 / 设置 / 日志 / 更新），管理华为云 CodeArts 账号池：凭证 / 续期链 / 权益三个期限、自动续期保活、模型路由与推理档位、用量统计、定时作业 | [`dsh-codearts-hub/`](dsh-codearts-hub/) |
| dsh-workbuddy-hub | 0.7.0 | DeepSeek Harness 左侧栏的 WorkBuddy 网关控制台（总览 / 网关 / 账号 / 用量 / 自动化 / 设置 / 日志 / 更新），含模型倍率与免费优先路由、API Key 管理、派发健康诊断、版本更新模块 | [`dsh-workbuddy-hub/`](dsh-workbuddy-hub/) |

## 关于仓库内容

仓库里只有插件源码与构建产物，不含任何凭据。运行期数据（网关面板密码、令牌、
账号文件、模型倍率快照）全部保存在使用者的 `$DSH_HOME/workbuddy-hub/` 下，不在本仓库中。

`dsh-codearts-hub` 同理：账号库、用量账本与运行时状态都在 `$DSH_HOME/codearts-hub-*.json`
（原子写、0600），仓库里只有代码与文档，没有任何账号、令牌或本机路径。

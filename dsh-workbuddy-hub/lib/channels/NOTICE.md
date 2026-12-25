# 汇流中枢内置账号渠道

本目录包含 Jet（iJetLi，https://gitee.com/iJetLi）发布的 MIT 渠道实现，
沿用上游 channel-pack 发行包及 Magpie 社区适配。上游提交为
`345f0a07b22713c0ae189ca7d8b97ec4f64626c6`（2026-10-06）。原许可证见 LICENSE 和下文。

汇流中枢在 lib/channels/index.js 中加载同目录的 pack.js。
包内含 undici 和 11 个渠道的登录、账号池、模型、用量与额度实现。
Qoder 运行时按模块相对路径读取 qoder-auth-wasm.wasm。
DSH 宿主提供 @deepseek-ai/dsh-llm、@deepseek-ai/dsh-credentials 和 @deepseek-ai/schemastery。

此发行版使用 workbuddy-channels 作为 DSH RPC 名称。为兼容已有数据，
账号索引、模型开关、用量和签到偏好沿用 channel-pack 目录及原有 schema。
自动签到仅在用户明确开启后执行。启动时会等候旧适配器释放，避免并行管理同一个账号池。

## Magpie community channel adaptations

Source: https://github.com/magpie-community/plugins
Adapted from packages/loomy/index.mjs, packages/raccoon/index.mjs,
packages/trae/index.mjs, packages/cline/index.mjs, packages/zcode/index.mjs
and packages/minimax/index.mjs at commit
`6390850771bcac7a8afc300cb2bca93d052ca516`.

MIT License

Copyright (c) 2026 magpie-community contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Additional Magpie reference

Source: https://github.com/BowlongRise/magpie-lobsterai-auth
Reference revision: a9d588f, lib/request.mjs (Kimi K3 request contract)

MIT License

Copyright (c) 2026 magpie-lobsterai-auth contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Additional Magpie reference

Source: https://github.com/yetone/magpie
Reference: internal/gateway/codeassist.go, codeAssistDecoder

MIT License

Copyright (c) 2026 yetone

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

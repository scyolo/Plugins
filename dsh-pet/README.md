# dsh-pet 🐾

一只住在 DeepSeek Harness 里的桌面宠物，一百余个透明动画，可多开、能上桌面。

安装与完整文档：**<https://github.com/PC2005-cloud/dsh-pet>**

许可：本集成版代码按 GPL-3.0-only 发布；原 dsh-pet 代码的 MIT 许可见 `third_party/dsh-pet-LICENSE`。原素材禁止商用；二创在公开渠道须署名（同上链接）。

## 本地像素伙伴集成（0.4.14-prism.1）

在「桌宠配置」页勾选「启用像素伙伴」，即可在对话输入框上方启用来自 Obsidian Prism 的像素桌宠。支持经典双宠、迷你蟹、四宠、单宠、点击/键盘互动、拖拽堆叠，以及输入和会话状态联动。默认关闭，不影响原鱼宠、桌面窗口或其他配置。

仅移植桌宠引擎及其适配层：不包含 Prism 的主题、壁纸、控制坞、CDP 或其他功能。Prism 可以不安装。配置存于 `dsh-pet:pixel-companions:v1`，与 Prism 设置隔离。

来源：Obsidian Prism / RMvdesi（dsh-prism 0.1.1），以及其声明的 0DNANCY、chimney 等上游。原许可与归属完整保留于 `third_party/prism/`。本次修改日期：2026-12-22。

`npm run check:prism` 构建并测试本次集成；`lib/client.upstream-0.4.14.js` 保留原 npm 包客户端基线，供差异审查。

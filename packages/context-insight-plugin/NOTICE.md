# dsh-context 四引擎上下文插件

本包的上下文构成拆解、最近 7 天趋势与多 Agent 协同追踪理念参考：

- 项目：`bowenliang123/dsh-context`
- 来源：<https://github.com/bowenliang123/dsh-context>
- 参考文档：`README.md` 的 Context Composition、7-day Usage 与 Agent Family / Collaboration 说明
- 许可：Apache License 2.0，<https://github.com/bowenliang123/dsh-context/blob/main/LICENSE>
- 上游版权声明：Copyright 2025 bowenliang123

实现为本项目自研，针对 Silly-Tavern、Agent-Tavern、Living-World 五岗位与工坊 Agent 适配，未复制上游程序代码。Token 输入总量与缓存命中由提供方真实 Usage 得到；分块、事件及模型窗口由调用方提供，未知窗口的配置估计显式标注。SQLite 使用 Node.js 24 内置 `node:sqlite`，无外部数据库依赖。

工坊快照字段参考本工程 `packages/dsh-harness/token-meter.mjs:snapshot()`（MIT），只对接统计数据，不依赖该模块的实现或界面。插件接线必须遵守 `README.md` 中的逐请求 Usage 与 HUD 聚合数据口径。

参考/复用自：`bowenliang123/dsh-context:README.md`（许可 Apache-2.0）；自写理由：现有参考未提供本项目所需的四引擎字段契约、五岗位真实开销归因与独立 SQLite 持久化组合，因此按本次契约自研适配。

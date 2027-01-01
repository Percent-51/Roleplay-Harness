# 来源与许可

本包新增实现沿用本项目 AGPL-3.0；只使用 Node.js 24 内置的 `node:sqlite`、`node:fs`、`node:path`，不引入第三方运行依赖。

SQLite 设置与事务写法复用本仓库 `packages/context-insight-plugin/store.mjs` 的既有惯例；合法硬账提交由本仓库 `packages/cooperative-rp-runtime/work-package/ledger-and-ui.mjs` 与 `team-engine/store.mjs` 承担。没有复制外部产品代码，既有工程第三方许可登记保持其原有适用范围。

参考/复用自：本工程 `packages/context-insight-plugin/store.mjs`、`packages/cooperative-rp-runtime/work-package/ledger-and-ui.mjs`（许可 AGPL-3.0）；自写理由：现有参考索引未提供 Living-World 数值修改审计、最近修改撤销与一次性命运干涉的组合服务，需要接入本工程硬账 owner。

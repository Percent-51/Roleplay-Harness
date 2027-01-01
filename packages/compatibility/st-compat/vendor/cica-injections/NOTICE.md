# CicaTavern 扫描源算法来源

- 原作者：Shikasar7；原 README 版权声明为「copyright Shikasar7」。
- 来源：https://github.com/Shikasar7/CicaTavern
- 固定版本：`de92bb029a1b0641ccbfb554c6a7715ae685d13c`。
- 原文件：`server/injections.mjs` 的 `injectPrompts`、`uninjectPrompts`。
- 许可：AGPL-3.0-only，全文见本目录 `LICENSE.upstream`。
- 采用位置：`packages/compatibility/st-shell-session.mjs` 的 `injectScanPrompts`／`removeScanPrompts`。
- 修改：保留同 id 替换与按 id 移除，改用本壳运行期 Map 与 API owner；仅接收本批实际数据型扫描源，不采用上游截断、默认值、静默清洗、消息插入或持久化。

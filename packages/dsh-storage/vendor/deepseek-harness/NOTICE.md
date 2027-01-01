# deepseek-harness 存储代码采用说明

来源：<https://github.com/deepseek-ai/deepseek-harness>，固定提交 `841f76d3c51966375ebed9b25512ebce4ac02079`。

Copyright (c) 2026 DeepSeek。许可 MIT，完整原文在同目录 `LICENSE`。

- `registry.mjs` 来自 `packages/storage/storage/src/registry.ts`；`error.mjs` 来自同目录 `error.ts`。移除 TypeScript 类型并适配本仓格式，逻辑保持。
- `atomic.mjs` 来自 `packages/storage/storage-json/src/atomic.ts`。异步 IO 可注入，另提供保持 AT 同步调用合同的 `writeAtomicSync`；发布协议仍为同目录临时文件、fsync、rename 和 POSIX 父目录 fsync。沿用原 LC 错误合同，临时文件清理失败不遮住原始保存错误。
- 本仓原格式 backend 位于 `../../original-format.mjs`，是项目接头，不复制上游 JSON envelope、SQLite schema、Cordis 或 domain 层。

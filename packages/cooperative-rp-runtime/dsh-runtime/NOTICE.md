# Living-World 的 deepseek-harness 接头

实际依赖为 deepseek-ai/deepseek-harness `0.2.3-alpha.3`，本地参考提交 `841f76d3c51966375ebed9b25512ebce4ac02079`，许可 MIT，Copyright (c) 2026 DeepSeek。

`foundation.mjs` 采用上游 `packages/core/agent-loop/tests/loop.spec.ts` 的插件装配与会话等待模式、`packages/llm/llm` 的模型流协议、`packages/core/tools` 的工具定义，以及真实 `packages/storage/storage` 的数据形式挂载。依赖源码未修改，完整安装闭包由 `package-lock.json` 固定；各依赖包自带其 LICENSE。

本项目接头把 Living-World 原输入与工具回执投影到 dsh Session；岗位分工、权限、硬账、事件采纳与保存 schema 仍由原模块执行。持久会话轨迹使用 dsh 的 JSONL persistence，原硬账 SQLite 作为 `livingWorld` data-form 挂载。

打包时供应本目录 LICENSE、NOTICE、锁文件和实际依赖包的原许可材料；当前安装目录不是桌面发行包。

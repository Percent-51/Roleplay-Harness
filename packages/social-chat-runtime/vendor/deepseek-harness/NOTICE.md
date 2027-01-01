# deepseek-harness 的 Live-Chat 底座供件

原作者：DeepSeek，`Copyright (c) 2026 DeepSeek`。
来源：<https://github.com/deepseek-ai/deepseek-harness>。
版本：`0.2.3-alpha.3`；固定提交：`841f76d3c51966375ebed9b25512ebce4ac02079`。
许可：MIT，完整原文在 `LICENSE.upstream`。

`source/` 保存该提交的原 TypeScript；`esm/` 是 Node.js 24 的 `stripTypeScriptTypes` 生成结果，产品直接导入 ESM，不读取外部参考仓库。执行 `node packages/social-chat-runtime/vendor/deepseek-harness/build.mjs` 可重建。

采用范围：`packages/core/session/src` 的 detached Session 与本地依赖；`packages/core/agent-loop/src/inbox.ts` 的 Inbox 和纯投影；`packages/util/brand/src/index.ts`、`packages/util/values/src` 和 `packages/llm/llm/src/call-config.ts` 的直接依赖。Storage 自定义 data-form 与原子写由项目共用的 `packages/dsh-storage/` 供给，LC 队列调用原 `store.saveSessionToFile(path,state,{dshStorage:'on'})`。

有界修改：生成时不导出或加载 Cordis SessionStore；移除未使用的 Cordis/scope 导入；inbox 不注册 Zod schema，只使用原 `init/apply`、队列和领取算法。原 TypeScript 保留完整，生成脚本明确记录这些修改。Session 的日志、快照、插件记录、Inbox reducer 与原子写算法保持原实现。LC 接线负责操作函数与 inbox 消息 ID 的对应、原 JSON 树检查点和文件路径，不借单一模型消息表取代房间权限。

这些 MIT 供件须随分发保留本通知与原许可；LC 接线属于本项目自有代码。

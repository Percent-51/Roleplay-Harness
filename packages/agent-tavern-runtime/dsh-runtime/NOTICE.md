# 第三方运行时

本目录通过 npm 依赖调用 deepseek-ai/deepseek-harness，版本固定为 `0.2.3-alpha.3`，参考源码提交为 `841f76d3c51966375ebed9b25512ebce4ac02079`。

上游采用 MIT，版权归 DeepSeek，完整原文保存在 `LICENSE.upstream`。采用已登记到 `docs/third-party-licenses.md` 的“Agent-Tavern P0”小节；发布安装包时须保留依赖包中的 LICENSE 与版权声明，实际分发闭包由合装负责人核对。

`adapter.mjs` 参考上游 `packages/core/agent-loop/tests/loop.spec.ts` 的公开插件装配方式；AT 模型边界、工具结果投影与开关是本项目接头代码。

ST 共用此底座，`generateStWithDsh()` 将一次原模型生成投影到真实 DSH 执行会话，再原样交回响应对象。共享接头的 AT 请求来源和会话前缀默认值不变；ST 的上下文组装／生成／后处理结构仅参考 STcontext `0.8.2`，未复制其实现。采用与改造说明见 `docs/dsh-st-p0-20261201.md` 和许可清单的 ST P0 条目。

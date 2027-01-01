# DeepSeek Harness 共享基础层采用说明

参考/复用自：`deepseek-ai/deepseek-harness`，参考上游仓库根目录，固定提交 `841f76d3c51966375ebed9b25512ebce4ac02079`（许可 MIT）；自写理由：移除 Cordis/TypeScript 装配依赖，保留纯 Node ESM 接口，补齐中文转码、章节目录、参考卡只读端口与工坊选区写入约束。

2026-12-12 增量：按 DeepSeek（Copyright (c) 2026 DeepSeek，MIT，见相邻 LICENSE）`dsh-v0.2.3-alpha.4` 和 `dsh-v0.3.0-alpha.1` 的 `packages/llm/llm-pi-ai/src/stream.ts`、`packages/llm/llm/src/{error,retry-policy}.ts`、`packages/subagent/subagent/src/activation.ts`、`packages/core/tool-registry-ptc/src/ptc.ts` 改造失败分类（含 `llm-failure.mjs` 的配额判据）、批次执行前的参数检查、向父模型投影诊断和取消传递。沿用 RPH 单请求预算与两套原始模型协议，不引入新的供应商 SDK。

Copyright (c) 2026 DeepSeek。原 MIT 许可全文在本目录 `LICENSE`，发行时随源码保留。

## 采用与适配

- 附件文件名清洗与内容寻址：`packages/attachment/attachment-local/src/file-store.ts` 的 `fileLeafName` / `saveFileVerbatim`；文件引用 vocabulary 来自 `packages/attachment/attachment/src/types.ts`，base64 准入来自同目录 `admission.ts`。文本摄入新增严格 UTF-8/GB18030 探测与 UTF-8 规范化；摘要对应存储字节，原编码、原大小单独记录。二进制保持原字节。
- 路径围栏：`packages/fs/fs-sandbox/src/containment.ts` 的包含判定，以及 `packages/fs/fs-local/src/fsio.ts` 的最近已有祖先真实化。本任务对读取也实施根围栏，不沿用上游仅限制 mutation 的范围。
- 行读取与搜索呈现：`packages/fs/tool-fs/src/read-render.ts` 的一基行号窗口、CRLF 处理，`packages/fs/tool-fs-search/src/{grep,search-core}.ts` 的命中行号和上下文结果分工；章节索引和按章节读取是本次扩展。
- 私有溢出：`packages/spill/spill-local/src/store.ts` 的单段安全编码、独占 0600 文件写入；`packages/spill/spill/src/types.ts` 的完整文本持久化与取回指引；`packages/spill/spill-policy/src/index.ts` 的完整存储后精简模型回执。新增 UTF-8 字节分页 `read_spill`，存储失败保留原错误，不采用上游回退超大内联正文的分支。
- 实际移植函数位于 `vendor/file-leaf-name.mjs`、`vendor/containment.mjs`、`vendor/spill-segment.mjs`；`vendor/immutable-file.mjs` 改造上游 `attachment-local/src/store.ts` 的 staged fsync / exclusive link 发布及本仓既有 `dsh-storage/vendor/deepseek-harness/atomic.mjs` 的同步和清理顺序，保留不覆盖的内容对象发布。
- 文档边界：只读参考 `packages/document/office-kit/src/{types,index,locate,poppler}.ts` 和 `packages/document/tool-document/src/{formats,content,index}.ts`；上游需要 LibreOffice Kit、引擎和 Poppler。本层只接收可注入文字提取器，不搬入这些运行依赖。

参考卡与工坊选区接头复用本仓既有卡片自省和草稿提案端口；上游未提供本仓八区、审批和公开引用身份契约，按 `CONTRACT.md` 实现这些接头。

## Phase B：目标、总账、子代理与上下文压缩

参考/复用自：`deepseek-ai/deepseek-harness:packages/{goal,todo,subagent,compaction}/`（许可 MIT，Copyright (c) 2026 DeepSeek）；来源沿用上述本机固定提交。

- `goal-store.mjs` 适配 `goal/src/{domain,fold,runtime}.ts`、`tool-goal/src/index.ts` 和 `goal-round-driver/src/{index,prompt}.ts` 的单会话目标、状态更新与 active 续行判据，落盘改用本仓纯 Node JSON 作用域。
- `todo-store.mjs` 适配 `tool-todo/src/index.ts` 的整表任务总账与状态语义，增加作用域持久化。
- `subagent-runner.mjs` 适配 `subagent/src/{manager,child-agent,activation,descriptor,structured,control}.ts`、`subagent-spawn-in-process/src/index.ts`、`tool-subagent/src/index.ts` 和 `tool-subagent-control/src/index.ts` 的干净子会话、父模型选择继承、只读权限固定、容量管理与结果持久化。移除 Cordis、代理工厂与事件日志依赖，模型工具循环通过宿主回调复用；并行批次、附件子集围栏与原错误记录接本仓已存在工具。
- `session-compactor.mjs` 适配 `compaction/src/`、`compaction-basic/src/` 与 `compaction-tool-result-pruner/src/` 的历史投影、旧工具结果修剪、早期摘要和近期轮次保留；追加目标、完整任务总账和蓝图保留约束。
- `vendor/scope-json-store.mjs` 抽取目标与总账共用的原子 JSON 作用域写入：单路径串行、独占临时文件、fsync 后 rename，失败保留原错误且不回退内存状态；上游持久化由 `dsh-session-persistence` 承担，本层改为纯 Node 文件作用域。

自写理由：上游没有本工程工作副本、作者审批与隔离试玩端口；世界书静态体检和 `createWorkshopTrialRunner` 复用本工程世界书自省、技术验证与真实隔离试玩宿主，不另建运行引擎。所有迁入模块均保留本目录 MIT LICENSE 与原署名，无 TypeScript 编译或新增运行依赖。

## Phase B+：轻量稳健与效率能力

参考/复用自：`deepseek-ai/deepseek-harness:packages/`（许可 MIT，Copyright (c) 2026 DeepSeek）；参考源码在 `deepseek-ai/deepseek-harness/packages/`，本目录 `LICENSE` 保留完整原许可。

- `tool-guard.mjs` 改造 `guard/repeat-tool-reminder/src/index.ts` 的深键排序签名、阈值提醒和用户轮次重置，以及 `guard/timeout-policy/src/index.ts`、`util/timeout/src/index.ts` 的派生截止信号与超时分类。移除插件事件依赖；按本任务加入默认 120 秒预算和截止等待，提醒另作模型上下文，不改写回执。
- `llm-retry.mjs` 改造 `llm/llm-retry/src/{index,types}.ts` 的单模型请求重试、指数退避、抖动、取消和 Retry-After 优先语义；用原错误字段分类和纯 Node 可注入 sleep，去除持久化事件投影与供应商插件服务。
- `subagent-runner.mjs` 的分叉扩展改造 `subagent/subagent-fork-in-process/src/index.ts` 的已完成父轮次前缀捕获；本层只有消息数组，按完成助手轮次与闭合工具链投影干净文本，保留既有只读工具与附件隔离。
- `image-offload.mjs` 和 `session-compactor.mjs` 改造 `compaction/compaction-image-offload/src/{image-offload,project-message,index}.ts` 的最早图片出现顺序与不可变投影；不搬事件服务，兼容三种图片块、保留最近图片并追加每块保守预算，原图随压缩原历史保存。
- `text-search.mjs` 改造 `util/text-search/src/index.ts` 的 Unicode 规范化、无空格文字词首、多键全词匹配和稳定分层排序；以本地词首子序列评分替代 `fuzzysort`，不承诺数值评分与第三方库相同。

自写理由：本工程需要零外部依赖的 Node ESM 与现有 transport/审批入口，以上参考存在现成机制，采用其最小算法与行为契约，移除 Cordis、Schemastery、Zod、fuzzysort 和事件装配依赖。

## Phase C1 & C2：交互、规划、计量、技能、纯 Node 文档提取、PTC 沙箱与多 Agent 协作

参考/复用自：`deepseek-ai/deepseek-harness:packages/{interaction,plan,llm/token-meter,skill,deliverables,fs/fs-patch,util/output-retention,ptc-runtime,core/tool-registry-ptc,team,experimental/tool-ralph,workflow/workflow,session-query,context,jobs}/`（许可 MIT，Copyright (c) 2026 DeepSeek）；来源沿用上述本机固定提交。

- `interaction-store.mjs`（`ask_user_question`）、`plan-store.mjs`（`enter_plan_mode`/`exit_plan_mode`）、`token-meter.mjs`（真实 usage 锚点增量估算 + KV 缓存命中与耗时统计）、`skill-registry.mjs`（目录 `SKILL.md` + `/技能名`）、`deliverables-and-patch.mjs`（`present_deliverables`、`applyTextPatch`、`retainHeadTailUtf8`）；
- `novel-extractors.mjs`：纯 Node 零重依赖的 DOCX / EPUB / PDF 文本提取器（自写，仅参考 `tool-document/src/formats.ts` 扩展名范围，不依赖 LibreOffice/Poppler），已作为 `createAgentHarness` 默认 `extractText`；
- `ptc-runner.mjs`（只读工具隔离 VM 脚本批处理 `run_code`）、`team-board.mjs`（DAG 任务板 + 乐观锁 + `writeScopes` 冲突警告）、`ralph-loop.mjs`（长程干净子代理交接循环 + `parallel`/`pipeline`/`phase` 流水线）、`session-query-store.mjs`（跨会话 CJK 2-gram 全文检索 + `@session` 围栏引用 + Markdown 导出 + 时间上下文）、`background-jobs.mjs`（会话隔离后台任务与防失控唤醒上限）；
- 统一导出入口：`packages/dsh-harness/index.mjs`，已接入 `agent-context.mjs` 与 `packages/desktop-product/default-agent-tool-transport.mjs`。

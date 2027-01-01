# ST 原生历史查询：固定工具与同玩家行动累计预算

本域实施采用主控 `CROSS-DOMAIN-DECISIONS-20261125.md` 的 02:23 决定。显式 `historyTool` 新用法缺省关闭，不更改原 function_calling、provider、swipe、普通去重与其他工具。工具固定为 `roleplay_history_lookup`，schema 恰为非空 `purpose/query`，禁止模型指定 scope、路径、来源、ref、预算或身份。

## 一次行动贯穿原 Generate，而每笔子请求只有一次派发

原已持久 accepted 的玩家行动由 constructor-private owner 捕获。stream/nonstream 结果必须来自同一 prepared 的实际 Response，并在原 ToolManager 获取实际 toolCall 的循环内建立私有调用上下文。每次递归原 Generate 重新分配 one-use prepared；不能复用旧 runToken、仅凭 callId 或从最新活页补身份。shouldRegister 在 packing/body 两次调用中只读冻结资格，零检索、零计费。工具非 stealth，保存仍为原 `extra.tool_invocations` 系统行与原 saveChatConditional，再原 Generate(depth + 1)。没有新 USER 或模型派发器。

## 预算约束获准追加的输入，不约束已发生账单

同一个已接受玩家行动累计最多 6 条完整输出来源、24 个实际候选、2048 estimated Tokens、8192 UTF-8 bytes、250ms 主动时间。多 query 不重置。完整目标 serializer 计算原完整 baseline 与加入本工具的完整 wire 信封的差量：description/schema/tool_choice、完整 arguments/id/signature/reasoning/result 的转义与 metadata 每字段只计一次。重复发送 schema 或旧结果每次重新计；不借驱逐旧 history 抵扣。不截关系组。

shouldRegister 之前先为最小 schema 和明确非空未返信封试算留余量。查询试算 admitResult 必须同步纯 boolean，不能扣账或改 candidate。最终短 source/control lease 内复核当前操作，原子占用一次 reservation；实际 wire 将该 reservation 转为已发送费用，不能再次 debit。实际 packing 另核完整已发布 tool bundle；预算通过不签 packing 通过。

模型实际参数/包装超过剩余预算时，保留已经发生的模型输出及原 SDK 成本，拒 lookup 和本新用法续调；不能宣称无法发出的 error wrapper 已发。SDK 等待与 stock 保存不计主动 250ms；source/index/选择/serializer/估计/final proof 计入主动时间。

## 当前来源与失败语义

直接使用④已准 `context-source-lookup-20261126/SOURCE-SUPPLY-R3.json` 的 lookup-only API；不拆 system packet、不新建索引库。返回 `memory-context-source-result@1`，完整 items/ref/provenance/matches 保 UTF-16 原区间，notReturned 为聚合条数与 refsListed:false。deadline 未 published 不签结果成功。

只有本工具使用可扩展 wrapper 供 stock ToolManager 写 cause；冻结原 Error 留 owner 私账，同对象可读。其他 stock catch 不改。beginRetire 同步关新，所有已接受操作/lookup/保存/回复先 allSettled 排空后抛原首 Error。失败不会自动二 invoke/save；显式再次退休可排空，不重新查询。

## 供应与验收

`source-recipe.mjs` 在构建期对准确输入正文作唯一锚差额；`source-supplier.mjs` 产出完整 target/body/before/inventory，不写 RC、vendor、lib 或用户盘。新初始化需要真实 constructor-owned 同 child client；JSON bootstrap 不能提供能力。默认调用原文不变。完整原 ToolManager/保存/Generate/packing 与权限、重复调用、取消、冻结 Error、累计预算必须有局部旅程证据。实际部署、自然检索收益与跨进程冷续分别验收；未连接实际可信 source/binding 的产物保持 sourceInstalled:false/capabilityEnabled:false。

### 历史 partial checkpoint

早期 23 锚对 R8-r4 的部分供件保留在 st-history-tool-complete/HANDOFF.md 与 SOURCE-CHECKPOINT.json。它们是 complete:false 的历史前像，不覆盖最终件。04:37 后原认证 prepare、RPC record、JSONL、真实 initializer、固定 generate proxy 已闭成完整源码候选；当前仍未经独立 Critique、未安装、未启能力。

最终lookup供应应融合 budget-candidate-frontier-20261126/TARGET-DELTA.json 的lookup9829与engine12829，保R3其余13及其它v2后继。原候选24完整窗口进入最终6条预算选择，不提前limit6丢后续可装原文。

## 04:37 可信运输实施合同

主控已采用现有 /__managed/unified-memory/prepare 的 strict historyTool 子信封：begin/qualify/prepare/lookup/saved/finish/drain 均复用该路径，普通信封保持原binding与方法。Node直接读原delivered RPC record及原JSONL accepted/run；每实际generate一个新once subtoken，原proxy读完整encodedbody并保原bytes，Node最后同步current/document/signal/body/once proof→原start。真实上游响应完整toolCalls由Node持有，再接受有限purpose/query；browser ACK/token只关联而非权限。新fixed-client只在constructor注入已有认证request与原document闭包后安装，缺省zero。Node每次lookup/finalstart复核原scope/源lease；不能把跨请求ACK当同步current。此段取代checkpoint待拍板文字，当前实现仍capfalse。

## 完整 fixed-source 用法与生命周期

固定树是单独显式构建的 historyTool 用法。manifest.historyTool 记录 `st-history-tool-fixed-source@1`；只有同版 Node `historyTool` constructor binding 与该固定树相配才可启用。缺省树/缺省 caller 保留原行为，没有新的 profile 必填项。binding 仅接可信 `dataRoot/workspaceId/lookupInputs/decodeOwnedResponse/estimate/assertNativeBody`；由原 index 闭包给同步 document/save lease，由原 active RPC 给 delivered record。浏览器配置不能制造这些能力。

固定 entry 将同对象传给原 host，原认证 memory handler 只承载 strict historyTool.prepare；原 default handler继续接受旧信封。close 的旧已接受保存/finish 使用原 `assertMemorySaveDocument`，不会给 closing 新 lookup/start 权。原 playCancel 同次关原 operation 的 controller，native stop 全 accepted 收尾后再退休 owner。新的 fixed dispatcher 没有 runtime projector，完整编码（含 gzip）仍原样发给原 upstream。

完整 source supplier 返回全部 target/body/before 与 manifest inventory；Node runtime 模块、固定 decoder、bootstrap、原 RPC/bridge/host/index/entry 的 build-only 差额属于同一功能件。固定 tree 已物化不等于 product 已安装或 historyTool 能力已启用。所有 shared caller 只在提供方 Map 中变更，不原位写当前运行源码。
## 最终源码候选位置

C artifact 的 `st-history-tool-complete/final/` 保存完整 SUPPLY.json、OWNED-SOURCE.json、INTERFACE.md、HANDOFF.md、SOURCE-EDGES.json 与真实分跑日志索引。共享 caller before 与 after 同件封存；sourceInstalled/capabilityEnabled 仍为 false。原运行实例与 0.1 RC 不读取本候选。

本候选在原 owned RPC record 上记同 run 的 playCancel，包含原 running ACK 已送达但 begin 仍待原 JSONL 读的窗口。非本 run 的取消输入不撤当前 operation。Node 最终 start 同栈复核 doc/权限、原 saved row/file witness、同 run/cancel/body/once，并检查前轮原 tool arguments/signature/result 精确入当前 wire。取消/HTTP断连结清原 terminal，不制造 completed 或重投。
## Provider 原响应身份与稳定退休屏障

本显式用法在 Node 原实际 response owner 中调用 stock provider decoder **一次**，保其原 Google 随机 ID、OpenRouter encrypted signature 与原 reasoning 提取规则。新增 strict `response` 子动作（operationId/subtoken）只返回该已完整 terminal 的原 calls/reasoning；浏览器把该结果送原 ToolManager 的已归一化数组分支，不重新生成 Google ID。它不授权限；后续 lookup/final wire 仍按原call精确核 ID/arguments/signature/result。普通未启用及 same-process 旧 caller 保原路径。

退休等待本 domain 的 accepted 操作与实际上游 terminal 的**共同稳定屏障**：等待 terminal 期间接受的旧 saved/finish 也须结清，最终同栈确认无两类 pending 后才置 retired。先全部 settled 再报原首 Error；失败保持 retiring，明确再次退休不重做已成功 lookup/save/start。不能为规避竞态禁止原旧保存尾。
原认证 handler 对非drain新信封在调用前同步登记reply尾，finally结清；共同屏障必须在saved本体和reply尾都完成后退休。drain自身不登记为待自己的reply，避免递归等待。

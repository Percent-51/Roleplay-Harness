# 原生引擎与作品 UI 运行时统一标准 v1

### 作品证据与跨世名单

面板要保留既有栏目又不能预告幕后进度时，投影到 `events.<事件 ID>.title`。只有本世已发生、对玩家公开且符合前置条件的事件才显示标题；其他情况不向面板投递该栏目。它展示公开后果，不表示当前进度。

工坊工程公开分享检查复用作品检查器：若玩家面板引用幕后时钟或私有账本字段，按 ui.projection 中的别名返回阻断项。私有备份仍可保留未完成的工程。

硬账的 `promptHint` 只给判官。普通证据通过已有的 `ledgerChanges` 按类型记账；布尔硬账可选 `actionOnly:true`，此时判官不能直接改值。主持按玩家意图提名作品动作，判官明确批准且结果成功或部分成功后，程序复核前置条件并应用动作效果。动作的 `keywords` 只作主持理解意图的例子，不是口令。

跨世保留的私有 JSON 硬账可声明 `rebirthRoster:{limit,events,requiredEvent}`。值为不重复的固定人物 ID 数组；events 将人物 ID 映射到私有、一次性、禁止判官直接触发的事件节点。可选的 requiredEvent 要求本世已有该事件的完成回执；通过作品动作锁定时，判官须在同笔裁决中明确批准并提交完整名单，不沿用上世名单。只有实际轮回才按已落账名单提交映射事件；未配置事件的人物不产生事件。旧档名单不合法时不授予记忆。个体记忆同时受事件前置和本人可见范围约束。

作品需要保存面板数据、执行按钮动作或借用宿主模型时，使用当前存档绑定的四种能力。Living-World 的实现入口是 `createLwPackageHostAdapter`；未来原生引擎可以实现相同的可观察行为，不必采用五人团队、内部状态结构或另一套运行循环。

## 四口及其最小接口

| 能力 | 接口 | 结果与权限 |
| --- | --- | --- |
| `storage` | `snapshot()`；`action({ actionId: 'lw:saveUiState', payload })` | 读取当前绑定存档的屏幕和历史；保存 UI 自有数据。宿主内部可提交受校验的 `ledgerChanges`；iframe 不获得任意硬账写权限。 |
| `tool` | `action({ actionId: 'lw:triggerAction', payload: { actionId, input? } })`；`executeImmediateAction({ actionId, input?, expectedUiRevision?, expectedRevision? })` 或 `lw:runImmediateAction` | 只调用作品已声明的动作。原 `lw:triggerAction` 始终进入剧情回合；即时入口只接受 `immediate: true` 动作，零模型原子结算。 |
| `llm` | `assistLlm({ messages, requestId?, timeoutMs?, maxTokens?, temperature?, signal? })`；`cancelAssistLlm({ requestId? })` | 当前绑定的辅助文本生成和独立取消；也可通过 `lw:llmAssist`、`lw:llmCancel` 调用。没有 UI 工具执行、团队岗位调度或凭据读取权限。 |
| `turn+ui` | `send({ text?, uiAction?, uiCommit?, onDelta?, onEvent?, signal?, runId? })`；`cancel({ runId? })`；`lw:commitTurn`；`lw:switchOpening`；`lw:rebirth`；`fork()`；`close()` | 沿用主剧情回合及屏幕投影；主回合取消与辅助调用取消相互独立。 |

`snapshot()` 保留 `runtimeId`、`protocol`、`workId`、`title`、`sessionId`、`branchId`、`revision`、`turnCount`、`opening`、`openings`、`messages`、`generation`、`lwUi`、`lwFrame`。`revision` 在桌面快照中仍为字符串；存储和引擎的预期版本参数使用数值。

## 存档只有一个结算所有者

存档按作品、会话、开局隔离，剧情分支保留自己的状态与历史。UI 业务数据放入同一 SQLite 存档的 `uiState`，不得另用 `localStorage` 作为业务事实来源。凭据由宿主管理，不进入 `uiState`、模型提示或存档导出。

`lw:saveUiState` 的 `payload` 支持 `patch`、`replace`、`pendingReport`、宿主受信的 `ledgerChanges: { delta?, set? }` 及 `expectedUiRevision`、`expectedRevision`。UI 保存只推进 `uiRevision`；版本不符分别拒绝为 `UI_REVISION_CONFLICT`、`REVISION_CONFLICT`。不传预期版本的既有宿主调用保持原有用法。

前景提交按相对启动快照的实际字段变化合并。并发 UI 写入的未冲突硬账字段与无关 UI 键保留；前景和并发 UI 修改同一个硬账字段时，保留已落盘值并抛出 `CONCURRENT_LEDGER_CONFLICT`，整次失效前景提交被拒绝，不自动重跑模型。

保存报告或硬账操作签发唯一 `receiptId`，必要的待消费回执保存为 `pendingUiReceipts`。回执记录实际变更、绑定和版本；已落账回执标为 `settled: true`，作为“已结清事实（禁止再次扣减）”进入判官及主笔的动态尾。引擎排除对已结清回执的重复结算。前景只消费启动时已见的回执 ID，所有已见报告进入本轮动态尾；期间新报告留到下一回合。原 `pendingUiReport` 字段继续供既有宿主读取。

受信保存调用可带 `receiptId`（或报告内的同名字段）：同一 ID 仍待消费且提交内容相同时返回原回执，不重复扣账或推进版本；异内容拒绝为 `UI_RECEIPT_CONFLICT`。回执消费后不保留永久去重日志，调用方不能拿已消费 ID 重发旧操作。判官对已结清变更的同笔金额或已设置值只作叙述；新的同金额业务操作应通过声明动作或明确的 UI 提交结算，不能依靠判官重新猜账。

即时动作复用同一 `evaluateWorkAction` 条件与效果求值，在一笔 SQLite 事务中校验最新状态、应用硬账、声明的事件和时间效果、保存已结清回执。余额不足或条件不符不写任何候选业务数据。重复领取应以同一事务内检查并写入的已领取字段声明，不能靠模型或 UI 自行防重。

```json
{
  "id": "claim_reward",
  "title": "领取奖励",
  "immediate": true,
  "requires": { "ledger": { "claimed": false } },
  "effects": {
    "ledgerDelta": { "coins": 5 },
    "ledgerSet": { "claimed": true }
  }
}
```

`immediate` 默认 `false`，显式值必须是布尔值。`opening.ledgerOverrides` 中的 `json` 字段保留对象或数组。编译 `htmlFile`、`cssFile`、`scriptFile` 时拒绝 `..`、绝对路径和真实路径落在作品根之外的符号链接；自动发现的模板也遵守该边界。

作品 UI 的即时入口拒绝 `world_only` 动作为 `ACTION_FORBIDDEN`；受信引擎内部仍可执行幕后动作。即时结果只返回可见硬账变更，含幕后字段的回执在桌面快照中使用安全完成文案。判官持有完整结清事实，主笔只接收可见字段和非幕后动作报告。

## 演员只接收自己的可感知事实

受信宿主可以提供 `actorSensoryNotices` 数组，成员为 `{ targetActorIds: string[] | 'present', text: string }`。明确人物 ID 只投递给这些人物；`present` 表示当前在场人物。既有字符串通知数组保持兼容，按在场通知处理。私密报告不是公开台词，主持摘要和判官原始裁决不得借 `hostHint` 或 `conflictAlignment.observableOutcome` 绕回演员。

iframe 的自由报告是输入数据，不能自行签发可信感官事实；宿主应在成功结算动作后生成并绑定通知，拒绝的动作不得产生感官回执。底座的受信内部调用保留原合同；社区入口的授权和通知生产由宿主边界负责，不能把任意 iframe 报告直接交作受信事实。通知只描述可感知现象，人物的心理、接受或服从由演员决定。

## 模型协议与辅助调用

团队后端内部使用工具名、`toolCalls`、`toolCallId`；`team-engine/tool-protocol.mjs` 统一转换 OpenAI JSON tools、`tool_calls`、`tool_call_id`。Magpie 和桌面适配器复用同一转换；桌面适配器向 `runModel` 透传 `toolChoice`、`responseFormat`，非法工具参数保留错误。模型岗位工具仍按角色授权，作品 UI 动作不借用这份工具权限。

辅助调用使用绑定宿主提供的 `backend`，每个适配器最多一个在途请求，否则返回 `ASSIST_LLM_BUSY`。默认超时 60 秒，向下游传入 `llmRetry: { maxRetries: 0 }`，一次请求只有一次调用；宿主不应继续继承 transport 的隐式重试。结果不写入主剧情消息历史。

取消、切开局、分叉、轮回及关闭中止旧辅助调用；即使上游忽略取消信号，旧绑定的结果也不得被接收。对外错误仅包含安全的 `{ code, status?, message }`，不包含密钥、Authorization、原始请求或上游响应体。

## 社区接入与 iframe 信任边界

作品只声明内容、状态、动作和 UI 资产。社区包不能自动加载任意 Node 代码；自定义动作处理器只能由受信宿主显式登记。静态资源读取不授予存档写入或模型调用权限。

宿主必须核验消息的 frame 来源、挂载身份、请求 ID、完整存档绑定及能力授权，再调用上述接口；保存、执行和取消均有成功或失败回执，UI 收到确认后才能显示已落盘。作品不能提供与宿主主密钥组合的任意 endpoint 或请求头。

社区 iframe 应使用 opaque sandbox（`allow-scripts`，不加 `allow-same-origin`），配套仅限作品 UI 资源的可撤销只读租约及嵌套 frame 消息桥。主窗口负责 sandbox、资源响应头、消息授权与结果投影；本底座不改变现有桌面挂载页面。完成这些接线前，桌面现有同源作品页面的隔离问题仍然存在。

## 原生标准的边界与验收

本标准面向 Living-World 及未来自研、社区原生引擎：硬账由代码结算。ST／Agent-Tavern 卡及其他既有平台卡继续遵从原件的保真行为，不套用原生引擎的硬账规则。与 DeepSeek Harness 对齐能力职责、工具消息和单一结算语义；不引入第二套 AgentLoop、Session 存储、重试循环或通用插件 registry。

保留静态 system 前缀、追加历史和动态尾的缓存布局。UI 数据、回执和感官变化只进入动态尾，辅助调用不污染团队历史。

底座验收使用 `lw-native-runtime-standard-v1.test.mjs` 七组判据与六份既有基线：原子并发及版本锁、回执与即时动作只结算一次、定向感官与私密隔离、Schema 与资产边界、OpenAI 工具往返、辅助模型生命周期、持久化隔离及缓存与旧入口兼容。证据是源码、SQLite 隔离引擎和协议 Mock；桌面合装、浏览器隔离与真实模型连续游玩由接线窗口另行验收。

## Setting Library v1.1 可选扩展（100% 向下兼容 `lw-work/v1`）

在不破坏既有 `lw-work/v1` 作品包与总字数不设限原则（整卡与世界书库存允许几十万字重卡，仅要求首轮常驻核心区精干、大设定冷热分层按需触发）的前提下，设定库支持以下可选字段：

- **多阶段人物 `characters.fixed[].stages[]`**：
  - `kind: "milestone"`（不可逆人生阶段，按 `order` 单调递增，至多激活 1 个；旧阶段特质/口癖彻底退场，仅留 `archivedSummary` 投进只读 `pastStages`）；
  - `kind: "state"`（可逆状态叠加层，如受伤/伪装/淋雨，按 `priority` 升序叠加 `0..N` 个）；
  - 纯函数 `resolveEffectiveCharacter(ch, runtimeState)` 按 `Base < Active Milestone < Active State Overlays` 折叠有效态，运行态直接存在 `runtimeState.actors[id].{activeStageId, activeOverlays, stageHistory}`，零新增表，天然随分支回退与轮回重置。
- **人物与底档增量字段**：`core.dailyLoop`（日常循环）、`core.secretAgenda`（私密盘算，严禁泄漏给 `host`/`narrator`）、`core.voiceTic`（说话小动作）、`core.hardNo`（语法糖，规范化时自动并入 `core.boundaryF` 与 `growth.hardLimits` 不重复造槽）、`tensions: Record<actorId, string>`（仅当对方同场或被提及时注入）、`dossier.{layer, revealMinStage}`。
- **防剧透降级与时钟预告**：`lore.entries[].{observableClue, rumorFallback}`（无权读取或 `world_only` 命中时可优雅降级为可见表象或江湖传闻，避免硬撞 `ACCESS_DENIED`）、`lore.clocks[].{softWarning, hardConsequence}`。
- **地点物理痕迹 `runtimeState.sceneTraces`**：按地点严格隔离，单地点最多保留 3 条，默认 10 轮自动衰减，轮回重置时清零。
- **地点与别名保留**：`characters.fixed[].aliases`、`lore.locations[].description` 与 `lore.locations[].routes[].label` 现均原样保留参与编译与检索。

参考/复用自：本仓 `team-engine/store.mjs`、`team-engine/magpie-backend.mjs`、`work-package/schema.mjs`、`work-package/ledger-and-ui.mjs`（沿用本仓许可）；自写理由：在现有提交与适配边界内补齐已证实缺陷，不新增运行框架。

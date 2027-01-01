# 扩展与能力合同（Extension & Capability Contract）

日期：2026-10-28

状态：设计草案；9A-1/9A-2a/9A-2b-1、9B、9C-1/2a/2b/3a 已通过；9C-3b 已通过（msg-000187）；实现状态以 roadmap/HANDOFF 为准。

范围：定义 World Package、Profile、Core 扩展、Client/Harness 适配器各自能声明什么、能拿到什么、绝对不能做什么。本文只写边界与合同，不写具体代码。

参考：ElecKoi Author SDK 的公开文档（作用域、显式身份、能力发现、候选事务、revision、取消、导入停用）。只吸收设计思想，不复制其代码、schema 或实现；ElecKoi 为 AGPL，本项目保持 clean-room。

---

## 0. 一句话

**扩展只能“声明需要什么能力、提交什么候选”，不能自带权限、不能直接写权威状态、不能注册任意模型工具、不能绕过修订与校验。**

---

## 1. 七条原则

1. **Core 拥有真相**：扩展只能提议 Action/Effect/PromptBlock/ContentPatch，裁决与提交在 Core。
2. **能力而非 ambient authority**：扩展在 manifest 里声明 `requires` / `permissions`，Host 只授予子集；未授予即拒绝，不静默降级。
3. **显式身份**：`{kind, id, ownerId, version}`；禁止按名称、数组顺序、第一个匹配来解析目标。
4. **候选 + 修订**：任何写入先进入候选，校验通过后一次提交；`expectedRevision` / `baseContentHash` 不匹配则拒绝。
5. **导入默认停用**：第三方包先隔离、校验、显式启用；未知 `apiVersion` 明确拒绝，不自动转换。
6. **失败隔离**：扩展初始化/运行失败不影响 Core 已有状态；不写半截，不反复重启同一失败源。
7. **可观察不可反写**：运行轨迹、上下文审计、模型输出都是只读投影；不能成为第二份状态。

---

## 2. 扩展种类

| kind | 例子 | 能做什么 | 不能做什么 |
|---|---|---|---|
| `world-package` | 新地图、NPC、物件、剧情 | 提供内容、声明所需能力、声明 Profile | 写 Core 代码、注册工具、读其他包的状态 |
| `profile` | exploration / intimate / hybrid | 动作词表、状态域、validator、context/narration/content policy | 直接改 Core、绕过披露、写存档 |
| `core-extension` | 新战斗、经济、感知机制 | 通过 Core 的扩展点增加类型化规则/动作 | fork Core、绕过提交语义、直接写 UI |
| `client-adapter` | DSH、薄客户端、移动端 | 读取 PlayerView/RunTrace、渲染、输入 | 拥有状态、反写、跨 run 复用旧绑定 |
| `harness-adapter` | 自写循环、其他 agent 宿主 | 提供会话/模型/工具循环 | 定义 RP 语义、改世界真相 |

规则：

- 只有 `core-extension` 能增加新的**类型化内核能力**，而且必须走 Core 的扩展点与测试；
- `world-package` / `profile` 永远不能注册模型工具或内核动作；
- `client-adapter` / `harness-adapter` 不能成为状态权威；
- 任何扩展都不能读取模型密钥、其他扩展的私有设置或其他 run 的状态。

---

## 3. Manifest

```json
{
  "kind": "profile",
  "id": "intimate.base",
  "version": "0.1.0",
  "apiVersion": 1,
  "ownerId": "world:parasite",
  "contentHash": "sha256:...",
  "requires": ["core.social", "core.time", "core.player-view"],
  "provides": ["profile.intimate"],
  "permissions": [
    "state.read",
    "state.propose",
    "context.read",
    "prompt.contribute"
  ],
  "trust": "trusted"
}
```

字段：

| 字段 | 说明 |
|---|---|
| `kind` | 上表五种之一 |
| `id` | 稳定标识；同一 kind 内唯一 |
| `version` | 扩展自身版本 |
| `apiVersion` | 合同版本；Host 不支持则拒绝 |
| `ownerId` | 归属：world / profile / client / host；全局扩展用固定空归属 |
| `contentHash` | 内容摘要；加载与迁移时校验 |
| `requires` | 需要的 Core 能力/其他扩展能力 |
| `provides` | 对外声明的能力，供发现与依赖解析 |
| `permissions` | 申请的权限；Host 授予子集 |
| `trust` | `trusted` / `untrusted`；untrusted 只能提供内容，不能带 core-extension |

禁止：

- 用 `permissions` 自我授予未实现的能力；
- 用 `provides` 冒充 Core 能力；
- 用同名/同 id 覆盖已加载扩展；
- 在 manifest 里写密钥、绝对路径、其他 run 的 id。

---

## 4. 能力矩阵

| 权限 | 含义 | 默认授予 |
|---|---|---|
| `state.read` | 读取调用者被允许的状态切片 | world/profile/client 按 surface |
| `state.propose` | 提交 Action/Effect 候选，由 Core 裁决 | profile；world-package 仅通过玩家动作 |
| `context.read` | 通过 Context Planner 读取候选/披露结果 | planner/narrator/npc surface |
| `prompt.contribute` | 提交带 provenance 的 PromptBlock | profile/narrator，受预算与披露门 |
| `ui.project` | 读取 PlayerView/RunTrace | client-adapter |
| `authoring.write` | 在创作模式提交 ContentPatch | 作者工具；游玩模式不授予 |
| `world.source.write` | 修改 World Package 源文件 | 仅创作模式 + 显式确认 |

明确不开放：

- `tools.register`：v1 不向任何扩展开放任意模型工具注册；新动作只能作为 Core 扩展的类型化能力加入。
- `state.write`：不存在直接写权威状态的权限。
- `secret.read`：不存在读取模型密钥/凭据的权限。
- `run.cross`：不存在跨 run 读取或写入的权限。

---

## 5. 上下文表面与绑定

### 5.1 Surface

| surface | 能拿到 | 拿不到 |
|---|---|---|
| `engine` | 完整权威状态、事件、观察/信念 | 模型提示词、UI 私有状态 |
| `planner` | 玩家意图、场景摘要、候选目标、可行动作 | 未披露秘密、其他 NPC 私有信念 |
| `narrator` | 已披露事实、风格/分级、PromptBlock | 权威数值写权限、未披露真相 |
| `npc:<id>` | 该 NPC 的观察/信念/关系视角 | 其他 NPC 私有信念、世界真相 |
| `ui.player` | PlayerView | 其他 NPC 信念、容器内容、裸社会分 |
| `authoring` | World Package/Profile 源、校验结果 | 运行中的私密状态、模型密钥 |

### 5.2 ContextEnvelope

每次调用携带：

```js
{
  surface: 'narrator',
  runId: 'run-...',
  turn: 12,
  actorId: 'npc_keeper',
  stateVersion: 34,
  epoch: 7,
  worldId: 'parasite',
  profileId: 'intimate.base'
}
```

规则：

- 绑定在调用开始时固定，调用期间不能改；
- 返回时 `runId/turn/actorId/stateVersion/epoch` 任一不匹配 → `binding_stale`，结果丢弃；
- 旧页面/旧会话不能转向新 run 或新角色；
- 取消信号触发后，迟到结果不得提交；
- 不允许用“当前选中的聊天/角色”替代显式绑定。
- 9C-1 参考实现：`reference/engine.mjs` 的 `contextEnvelopeOf` / `assertContextBinding`；`actorId` 本期只做存在性校验，Operation 级绑定留 9C-2；默认 `runId` 不是跨会话唯一身份，正式宿主须显式分配；切分支必须推进 `epoch`。
- 9C-2a 参考实现：`reference/engine.mjs` 的 `createCheckpoint` / `restoreCheckpoint`。`restoreCheckpoint` 必须产生**新分支**并推进 `epoch` 与 `version`（`max(当前, checkpoint)+1`），否则旧 envelope 不会被拒绝；checkpoint 是调用方持有的 in-memory 只读快照，**不进 `run`、不进存档**，由宿主/RPH 自行持久化。
- 9C-2b 参考实现：`reference/engine.mjs` 的 `beginOperation` / `startOperation` / `completeOperation` / `failOperation` / `cancelOperation` / `expireOperation` / `getOperation` / `listOperations`（`run.operations`）。Operation 是**运行时控制状态**，不是游戏事实：登记与推进都不涨 `version`、不追加 Event；完成/失败时先把调用方信封过 9C-1 `assertContextBinding`，再与 Operation 固定下来的 binding **逐字段**比较（不一致 → `binding_stale`，`detail: 'operation'`）；被替代/取消/过期/终结 → `result_superseded`。**完成不自动应用结果**，`result` 要由调用方走正常 commit 路径写世界。
- 9C-2b R1 补充：Operation 带**代际号** `seq`（计数在 `run.operationSeq`，随存档保留）——`complete`/`fail` 必须回传 `seq`，与记录不一致 → `result_superseded`（`detail: 'generation'`），防止同 id 旧任务被清理后复用、旧迟到结果写进新任务；`id` 拒绝 `__proto__`（`operation_invalid('id')`），`run.operations` 保持普通对象原型；`complete` 的 `result` 必须是**可写存档的纯 JSON**（拒绝 BigInt/Map/Date/RegExp/类实例/循环引用/`undefined`/function/symbol/`NaN`/`Infinity`、`__proto__` key 与 `FORBIDDEN_SAVE_KEYS`），否则 `operation_invalid('result')`。

### 5.3 生成事件不是提交

- 模型流式输出、生成状态、工具调用通知都只是 observation；
- 只有显式的 `state.propose` / `act.*` 候选经过 Core 裁决后，才能产生 Event/State 变化；
- 监听生成事件不会自动重跑规则，也不会自动写状态。

---

## 6. 创作事务

### 6.1 ContentCandidate

```js
{
  baseRevision: 12,
  baseContentHash: 'sha256:...',
  patch: [ ... ],          // 类型化 ContentPatch
  requestedBy: 'authoring',
  expectedCapabilities: ['authoring.write']
}
```

流程：

1. 读取当前内容与 revision；
2. 在候选副本上应用 patch；
3. 运行 schema/语义/引用/能力校验；
4. 生成预览与差异；
5. 作者确认后，一次提交；
6. 提交成功才发布新 revision。

规则：

- 批量修改整组成功或整组不保存；
- `baseRevision` / `baseContentHash` 不匹配 → `authoring_revision_conflict`；
- 冲突后必须重新读取，不自动覆盖；
- 运行时的模型覆盖、剧情差异、NPC 记忆不写回 World Package 原文；
- 创作模式与游玩模式使用不同工具集与权限。
- 9C-3b 参考实现：`src/authoring.mjs` 的 `contentHashOf` / `assertAuthoringBase` / `prepareAuthoringRevision`。**纯函数 CAS**：`contentHashOf` 把内容规范化成确定性 JSON（键升序、数组保序、无空白）再取 SHA-256，返回 `sha256:<64 hex>`；`assertAuthoringBase` 核对 `baseRevision` / `baseContentHash` 是否仍是当前记录（不一致 → `authoring_revision_conflict`，`current.data` 与声明摘要不一致 → `content_hash_mismatch`）；`prepareAuthoringRevision` 通过基线后返回 `revision + 1` 的**新记录**：对 `next` 只做一次 `canonicalJson(next)`（getter 只读一次、同时校验 JSON 形状），`data = JSON.parse(canonical)` 与 `contentHash = sha256(canonical)` 同源，附带 `basedOn`，不使用 `structuredClone`。不做 patch 应用/预览/差异/作者权限/内容校验器/文件 I/O/版本锁，也不 import 引擎、存档或 Profile loader；`__proto__` 作为普通自有键参与摘要，不污染原型。

### 6.2 导入与启用

- 第三方 World Package/Profile 导入后进入 `quarantined`，默认停用；
- 校验 manifest、`apiVersion`、`contentHash`、引用、能力；
- 用户显式启用后才进入 `enabled`；
- `untrusted` 包只能提供内容，不能携带 `core-extension`；
- 未知 `apiVersion` 明确拒绝，不自动转换；
- 导入失败不产生半启用状态。
- 9C-3a 参考实现：`src/save-upgrade.mjs` 的 `prepareSaveUpgrade` / `applySaveUpgrade`。**备份、冲突副本、版本锁都是宿主落盘前的内存计划**，不是文件锁：`backup` 始终是当前进度的深拷贝，`conflictCopy` 是冲突/失败时来件的深拷贝，`expectedRevision` 与当前 `run.version` 做乐观比较（不等 → `save_revision_conflict`，宿主保留当前进度 + 冲突副本让用户重选）。版本锁只在 `prepareSaveUpgrade` 生成计划时检查，`applySaveUpgrade` 不复查；旧计划可应用到已推进的新 state，宿主必须在确认时针对最新 `current` 重新生成并立即应用。`conflictCopy` 可能是不可 JSON 序列化的来件。不写文件、不做目录备份/锁文件/租约、不做自动合并/重试；底层复用 `prepareSaveImport` / `applyPreparedSave`，不改变通用存档格式。

---

## 7. 生命周期

固定顺序：

```text
Core
  → World Package（内容）
  → Profile（领域策略）
  → RPH（上下文/agents/tools）
  → Client/Harness adapter
```

启动：

1. 校验 manifest 与能力；
2. 解析依赖，缺能力则 `capability_unsupported`；
3. 按顺序初始化；任一失败则回滚该扩展，不影响已加载 Core；
4. 初始化完成后才接受调用。

停用：

1. 停止接受新调用；
2. 取消进行中的候选；
3. 逆序清理；
4. 清理失败记录错误，但不恢复已提交的 Core 状态。

失败隔离：

- 一个扩展启动失败不阻止其他扩展；
- 同一失败源不因普通刷新反复重启；
- 扩展错误有独立 code，不伪装成 Core 成功。

---

## 8. RunTrace（只读运行轨迹）

每次 run 记录：

- 玩家输入 / 解析后的 intent；
- ContextCandidate 列表与来源；
- DisclosureDecision（允许/拒绝/原因）；
- PromptBlock 的 hash、provenance、预算；
- 模型调用（provider/model、token、延迟）；
- 工具调用与结果；
- Core 的 Action/Effect/Event/receipt；
- 叙述输出；
- 错误/取消/重试。

规则：

- RunTrace 是投影，不是权威状态；
- 读取受 surface 限制；`ui.player` 只能看玩家可见部分；
- 默认脱敏：不记录密钥、系统提示全文、其他 NPC 私有信念；
- 可按 `runId + turn + epoch` 重建；
- 生成事件只是 observation，不因 trace 存在而变成提交。

---

## 9. 错误分类

| code | 含义 |
|---|---|
| `manifest_invalid` | manifest 结构/字段非法 |
| `api_version_unsupported` | Host 不支持该 apiVersion |
| `capability_unsupported` | `requires` 中的能力不存在 |
| `capability_denied` | 申请了未授予的权限 |
| `extension_disabled` | 扩展未启用/已停用 |
| `extension_failed` | 扩展初始化/运行失败 |
| `binding_stale` | run/turn/actor/stateVersion/epoch 不匹配 |
| `binding_invalid` | ContextEnvelope 结构/类型/actor 非法，或 `stateVersion` 不是规范正整数 |
| `checkpoint_invalid` | checkpoint 结构/字段/版本/内部一致性非法，或 `id`/`label` 非法 |
| `checkpoint_run_mismatch` | checkpoint 属于另一个 `runId` |
| `branch_invalid` | `branchId` 为空或等于当前分支（未产生新分支） |
| `operation_invalid` | Operation `id`（含 `__proto__`）/`kind`/`status`/`seq`/`key`/`ttl`/`result`（非可写存档 JSON）/`error`/`clock` 结构或类型非法 |
| `operation_exists` | 同 `id` 的 Operation 已存在 |
| `operation_unknown` | Operation id 不存在（`getOperation` 返回 `null`，不算错误） |
| `operation_limit` | 活跃 Operation 已达上限且无可清理终态 |
| `operation_not_expired` | `expireOperation` 时尚未到达 `expiresAtClock` |
| `result_superseded` | 结果已被更新调用取代（`detail`：`superseded` / `expired` / `generation` / 当前状态） |
| `authoring_revision_conflict` | 创作修订冲突：`baseRevision` / `baseContentHash` 与当前记录不一致（`detail`：`revision` / `contentHash`） |
| `authoring_state_invalid` | 作者侧记录不可用：`current` 结构、`revision`、`contentHash`、`data` 非法，或 `revision` 无法再 +1 |
| `authoring_content_invalid` | 待提交内容不是可规范化的 JSON（`detail`：`content`） |
| `authoring_request_invalid` | `baseRevision` / `baseContentHash` / `next` 缺失或类型非法 |
| `save_revision_conflict` | 升级计划的 `expectedRevision` 与当前 `run.version` 不一致（旧 UI/旧会话不能覆盖新进度） |
| `save_upgrade_options_invalid` | `current` / `expectedRevision` / `incoming` 结构不可用，或 `current.run.version` 非法 |
| `content_hash_mismatch` | 内容摘要不匹配（`detail`：`current`） |
| `context_disclosure_invalid` | 披露门输入不可用：`state` / `observer`（含 `options` 非对象）/ `beliefs` / `candidate` / `ratingLimit` / `candidates` / `permissions`（`detail` 为对应字段名） |
| `context_tool_invalid` | `ctx.*` 工具面输入不可用：`index`（条目结构/枚举/重复 id/未知字段）、`query`、`kinds`、`limit`、`id`、`observer`、`subject`（`detail` 为对应字段名） |
| `context_proposal_invalid` | `ctx.propose` 提案输入不可用：`input`（顶层未知字段/非对象）、`picks`（非数组；**空数组合法**）、`pick`（条目形状/重复 `candidateId`）、`candidate`（不在索引）、`slot`（非 L2–L5）、`surface`（非法或与信封不一致）、`template`、`budget`（`detail` 为对应字段名） |
| `context_state_invalid` | `ctx.state`/`ctx.history` 输入或状态不可用：`kind`、`id`、`observer`、`limit`、`sinceClock`、`state`（观察者位置缺失、`run.events` 非数组、窗口内事件形状非法等，`detail` 为对应字段名） |
| `context_epoch_invalid` | 幕级投影输入不可用：`state`（非对象/`run` 缺失/身份字段非法）、`events`（非数组或区间内事件形状非法）、`fromClock`、`toClock`（非负安全整数且 `fromClock <= toClock`）、`recap`（结构/`text`/`generatedBy`/未知键，`detail` 为对应字段名） |
| `context_cache_invalid` | 缓存视图输入不可用：`provider`、`model`、`mode`、`minPrefixTokens`、`ttlSeconds`、`price`（含未知键，`detail` 为对应字段名）、`profileHash`（与重算值不符或类型非法）、`plan`（缺 `blocks`/`prefix`/`template`、`prefix.blockIds` 重复、前缀 id 不在 `blocks`、`cacheClass` 未知、前缀 tokens 总和越界等） |
| `run_trace_invalid` | RunTrace 输入不可用：`envelope`（含未知字段如 `branchId`/形状/枚举/`stateVersion`）、`plan`（非 9D-1 `ContextPlan`）、`tools`（条目形状/未知字段/身份六项与聚合信封不一致）、`cache`（不可规范化为 JSON）、`model`（含凭据或未知字段）、`degraded`（非布尔）、`input`（顶层未知键），`detail` 为对应字段名 |
| `rph_host_invalid` | RPH 宿主配置不可用（**只在 `createRphHost` 抛给调用方**，`runRphTurn` 遇到版本不符的 host 也返回它而不抛）：`state`/`index`/`model`/`policy`/`template`/`budget` 缺失或形状非法、`policy.authorize` 非函数、上限非正安全整数、`actionAllowlist` 为空或含未接动作、`surface`/`actorId`/`ratingLimit`/`contextQuery` 非法、`host`（`schemaVersion` 不符） |
| `rph_input_invalid` | RPH 回合输入越界：`input`（空/非字符串/超 `maxInputChars`）、`actionParams`（`JSON.stringify(params).length` 超 `maxActionParamsChars`） |
| `rph_turn_failed` | RPH 回合技术失败（**提交前**，`committed:false`，`state` 未变）：`state_view`（信封或 `ctxState` 投影不可用）、`intent`、`picks`（模型返回形状非法）、`model`（模型/提案抛错或返回非法形状）、`engine`（`apply*` 抛错）、`output_budget`（**提交前** intent/picks/action 的累计 JSON 长度超 `maxOutputChars`） |
| `rph_plan_proof_invalid` | 动作未绑定本回合计划：`action.planHash` 缺失、非字符串、与当前回合 `planHash` 不等（含上一回合的旧 hash） |
| `rph_host_denied` | 宿主授权拒绝：`policy.authorize` 未严格返回 `true`（含自身抛错），**不调用引擎** |
| `rph_action_unsupported` | 动作不在 `policy.actionAllowlist` 内（`detail` 为 `actionType`），不调用引擎 |
| `rph_narration_failed` | 叙述阶段 `model.narrate` **抛错**（`detail`：`model`）。**提交后**故障：`committed:true`、`ok:false`，**绝不回滚、绝不重派发**，`state`/`version`/`clock`/`events`/`inventory`/`receipt` 全保留（README：「已提交片段保留；正文失败只重写正文」） |
| `rph_narration_invalid` | 叙述不可用（**提交后**，`committed:true`，`ok:false`，**绝不回滚**，`state`/`version`/`clock`/`events`/`inventory`/`receipt` 全保留）：`text`（模型返回非 `{ text }`、`text` 非字符串、空串或超 `maxNarrationChars`）、`budget`（叙述的 JSON 长度把 `maxOutputChars` 的累计**顶超**）。与 `rph_turn_failed('output_budget')` 是**两阶段不同码**：那个是提交前，这个是提交后 |
| `rph_trace_failed` | **不是 `error.code`，而是 `ok:true` 时的 `warning.code`**：`buildRunTrace` 构建失败（例如 `model.descriptor` 带未授权字段）。此时返回 `ok:true`、`trace:null`、`traceFailed:true`、`warning:{ code:'rph_trace_failed' }`；**`committed` 保持实际值**（引擎 `blockedResult`/`commit:'none'` → `false`，真正提交成功 → `true`），审计缺失不改变提交事实 |
| `rph_model_invalid` | RPH 模型适配器（`rph/model.mjs`）**配置或响应内容**不可用：`config`（`request` 非函数、`baseUrl`/`model`/`provider` 非非空字符串、`apiKey` 非非空字符串、`temperature` 越出 `[0,2]`、`maxOutputTokens` 非正安全整数、`jsonMode` 非 boolean，**在 `createOpenAiCompatibleModel` 同步抛出**）、`response`（HTTP 2xx 但 `json` 非对象、`choices` 非非空数组、`choices[0].message.content` 非字符串）、`json`（content 既不是纯 JSON 也不是 ```` ```json ```` 围栏，或 JSON 解析失败）、`shape`（JSON 合法但不符合该方法 schema：多余键/类型错/非数组 picks/空 text；**空 picks 数组是合法的**，不当形状错）。后三者以 rejected `Promise` 交付。`message` 与 `detail` 不含 apiKey/body/headers |
| `rph_model_failed` | RPH 模型适配器**传输**失败，以 rejected `Promise` 交付给调用方：`http`（`response.status` 非 2xx，`detail` 为状态码字符串，不回显 body/headers）、`request`（注入的 `request` 同步抛错或返回的 Promise reject，不回显原始异常文本）。与 `rph_model_invalid` 的分界是：**传输没成功** vs **传输成功但内容不可用**。注意：**参数不可 JSON 序列化（`BigInt`/循环引用）不走这个码**——那两个异常发生在 `Promise.resolve` 之前，会同步抛出（调用方编程错误） |
| `rph_binding_stale` | RPH 回合的**迟到模型结果**与当前世界不再绑定（RPH-0b1 R1/R2）：`await model.proposeAction` / `await model.narrate` 期间别的执行者推进了 `stateVersion`/`turn`/`epoch`/`runId`/`worldId`，宿主用 9C-1 `assertContextBinding` 复核后放弃这一轮。`detail` 为引擎给出的失配字段名（`stateVersion`/`turn`/`epoch`/`runId`/`worldId`/`actorId`/`envelope` 等）。**`committed` 一律取实际提交值，不按阶段硬编码**：动作阶段过期 → `committed:false`、state 保持别人提交后的状态、**绝不回滚别人的提交**；叙述阶段过期 → `ok:false`、`narration:null`、正文不交付，`committed` 视引擎实际结果而定——**真提交过 → `true`（动作保留、绝不回滚）**，**引擎 `blockedResult`（`commit:'none'`，如 `take 999` 缺货）→ `false`（版本/事件都没变，state 也不因失败被回滚）**。本阶段不改并发调度器，重试留给调用方 |
| `rph_npc_invalid` | NPC 演员（`rph/npc-actor.mjs`）**配置或入参**不可用，同步抛给调用方：`input`（非对象）、`model`（缺 `narrate`）、`index`（非数组）、`template`（缺 `id`/`hash`）、`budget`（`maxPromptTokens` 非正安全整数或 `overflow` 非法）、`ratingLimit`、`maxLineChars`/`maxBlocks`（非正安全整数）、`state`/`npcId`（state 缺 `run`、NPC 不存在）、`playerAction`/`question`（给了但非非空字符串）。另外**宿主侧**用它拒绝演员自报别的 `npcId`（防冒充，`npcFailures` 里可见） |
| `rph_npc_failed` | NPC 演员**运行期**失败（不影响已提交动作，宿主把该 NPC 记进 `npcFailures` 并跳过）：`model`（模型抛错/reject，**不回显原始异常文本**）、`text`（台词非对象、`text` 缺失/非字符串/空串/超 `maxLineChars`）。与 `rph_npc_invalid` 的分界是：**配置/入参错**（调用方编程错误）vs **模型输出错**（运行期可跳过） |
| `rph_host_invalid` 的 `permissionsProvider` | RPH-0b2 R1-1 扩展的 detail：`permissionsProvider` 不是函数（`null`/`undefined` 合法，归一化成 `() => []`）→ `createRphHost` 同步抛 `rph_host_invalid('permissionsProvider')` |
| `rph_turn_failed` 的 `permissions` | RPH-0b2 R1-1 扩展的 detail：宿主注入的 `permissionsProvider(state, actorId)` 在回合内**抛错**，或返回**非数组**/含**非字符串**元素。语义与其它 `rph_turn_failed` detail 一致：`committed:false`、state 不变、本回合在**提交前**就确定性失败（不重试、不回落成空数组——静默降级会掩盖 provider 的 bug） |
| `rph_host_invalid` 的 `npcActors` | RPH-0b2 扩展的 detail：`npcActors` 非对象、或某个值是对象但缺 `act` 函数、或 key 为空串 → `rph_host_invalid('npcActors')`（在 `createRphHost` 同步抛）。`null`/`undefined`/`{}` 都合法（不驱动 NPC） |
| `profile_invalid` | Profile 结构/语义非法 |

错误必须保留 `code` 与 `message`；不得捕获后返回空对象或把失败当成功。

---

## 10. 与 ElecKoi 的关系

吸收：

- 显式身份与作用域；
- 能力发现与权限字符串；
- 候选事务、revision CAS、整组提交；
- surface 与固定绑定；
- 取消/迟到结果；
- 生成事件不是规则；
- 导入默认停用；
- 只读运行轨迹。

不吸收：

- 其变量引擎、Zod/EJS/regex 提示词解析；
- 其 DSH Remote/SQLite/浏览器模块实现；
- 其产品级插件管理/前端工作台细节；
- 任何 AGPL 代码或 schema 复制。

---

## 11. 落地位置

| 阶段 | 要做的事 |
|---|---|
| 9A | 把 manifest/capability/permission 写进 Profile 规范；先做校验与拒绝，不做热插拔 |
| 9C | Operation/epoch/binding_stale/result_superseded；创作 revision CAS |
| 9D | ContextEnvelope、surface 能力矩阵、RunTrace 最小字段 |
| 8C | PlayerView 带 `surface: 'ui.player'` 与 `stateVersion`；固定绑定，不跟随切换 |
| RPH-0 | 只用最小 surface（engine/planner/narrator/npc/ui.player），不开放任意工具注册 |
| v0.4 | 第三方包隔离/启用、contentHash、迁移与审计生产化 |

---

## 12. 验收

- manifest 非法/版本不支持/能力缺失时明确拒绝，不产生半加载状态；
- Profile 无法获得 `tools.register` 或 `state.write`；
- 旧 `runId/turn/actorId/stateVersion/epoch` 的结果被拒绝；
- 创作冲突不覆盖新 revision；
- 导入包默认停用，显式启用后才可读；
- RunTrace 不含密钥、其他 NPC 私有信念或未披露真相；
- 缺省能力/缺省扩展时 Core 仍可独立运行。

---

## 13. 9A-1 最小实现切片（已通过 msg-000158）

目标：只做 **manifest 校验 + 内存 registry + quarantine/enable**，作为 9A-2 Profile 接口的前置。不做 Profile 动作表、不改 `reference/engine.mjs` / `src/save.mjs`、不做热插拔、不做持久化、不做 contentHash 内容校验（只校验格式）。

### 13.1 模块

新建 `src/extension-manifest.mjs`，导出：

```js
export const EXTENSION_API_VERSION = 1;
export const EXTENSION_KINDS;
export const EXTENSION_PERMISSIONS;

export function validateExtensionManifest(manifest); // -> normalized manifest / throw
export function createExtensionRegistry({
  apiVersion = 1,
  hostCapabilities = [],
  grantedPermissions = []
} = {});
```

Registry 方法：

| 方法 | 行为 |
|---|---|
| `register(manifest)` | 校验 manifest；重复 `${kind}:${id}` → `extension_conflict`；注册后 `status:'quarantined'`、`enabled:false` |
| `enable(kind, id)` | 精确身份；检查 `requires` ⊆ hostCapabilities、`permissions` ⊆ grantedPermissions；成功 `status:'enabled'`、`enabled:true` |
| `disable(kind, id)` | `status:'disabled'`、`enabled:false`；可再次 enable |
| `get(kind, id)` | 返回记录副本；未知返回 `null`；不按名称/顺序猜 |
| `list()` | 按 `kind`、`id` 排序的记录副本 |
| `assertEnabled(kind, id, permission?)` | 未启用 → `extension_disabled`；传 permission 时还要求 manifest 声明且 host 授予，否则 `capability_denied` |

### 13.2 Manifest 规则

必填字段：

`kind / id / version / apiVersion / ownerId / contentHash / requires / provides / permissions / trust`

- `kind` ∈ `world-package / profile / core-extension / client-adapter / harness-adapter`；
- `id`：`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`；
- `version`：非空字符串，≤32；
- `apiVersion`：整数；不等于 registry 的 `apiVersion` → `api_version_unsupported`；
- `ownerId`：字符串，≤120，不允许空白；空字符串表示全局归属；
- `contentHash`：`sha256:` + 64 位十六进制；本切片只校验格式；
- `requires` / `provides`：数组，≤64，元素是能力 ID，去重后必须等于原数组；
- `permissions`：数组，≤16，元素必须是 `EXTENSION_PERMISSIONS` 之一，去重；类型/重复/超量 → `manifest_invalid`；保留权限（`state.write` / `tools.register` / `secret.read` / `run.cross`）或未知权限 → `capability_denied`；
- `trust`：`trusted` / `untrusted`；
- 未知字段 → `manifest_invalid`；
- `trust:'untrusted'` + `kind:'core-extension'` → `manifest_invalid`；
- 保留权限 `state.write` / `tools.register` / `secret.read` / `run.cross` 永远拒绝 → `capability_denied`；
- `hostCapabilities` / `grantedPermissions` 必须是无重复的字符串数组；重复/非法 → `host_capabilities_invalid`；
- registry 的 `apiVersion` 必须是正整数，且 9A-1 只支持 `EXTENSION_API_VERSION=1`；非正整数 → `host_capabilities_invalid`，其它版本 → `api_version_unsupported`；
- `assertEnabled` 成功返回记录副本；失败只抛错，不改状态；
- 9A-1 不做 kind 级权限细分；kind 与权限的授予策略留给 9A-2/宿主。

### 13.3 错误码

| code | 触发 |
|---|---|
| `manifest_invalid` | 结构/字段/类型/重复项/未知键/不支持的 trust 组合 |
| `api_version_unsupported` | manifest apiVersion 与 registry 不一致 |
| `extension_conflict` | 同 kind+id 重复注册 |
| `extension_unknown` | enable/disable/assert 的目标不存在（`get` 未知返回 `null`，不抛错） |
| `extension_disabled` | 扩展未启用 |
| `capability_unsupported` | `requires` 中有 host 未提供的能力 |
| `capability_denied` | 保留权限、未知权限、或 host 未授予的权限 |
| `host_capabilities_invalid` | registry 初始化时 hostCapabilities/grantedPermissions 非法 |

错误必须带 `code` 与可读 `message`；不得把失败静默变成成功记录。

### 13.4 测试

新建 `tests/extension-manifest.test.mjs`，至少覆盖：

1. 五种 kind 的合法 manifest；注册后 `quarantined`、`enabled:false`；
2. 非法 kind/id/version/apiVersion/ownerId/contentHash/requires/provides/permissions/trust/未知键；
3. `untrusted + core-extension` 拒绝；
4. 保留权限 `state.write` / `tools.register` / `secret.read` / `run.cross` 拒绝；
5. 重复 `${kind}:${id}` → `extension_conflict`；
6. `assertEnabled` 对 quarantined → `extension_disabled`；
7. enable 缺 host capability → `capability_unsupported`，状态仍 quarantined；
8. enable 缺 host permission → `capability_denied`，状态仍 quarantined；
9. enable 成功 → enabled；disable → `extension_disabled`；可重新 enable；
10. `assertEnabled` 传未声明/未授予 permission → `capability_denied`；
11. `get` 未知返回 `null`；不按名称/顺序解析；
12. `get`/`list` 返回副本，修改不影响 registry；
13. `list` 按 kind/id 排序；
14. `register` 不修改输入 manifest；
15. registry 初始化时 hostCapabilities/grantedPermissions 非法 → `host_capabilities_invalid`；
16. apiVersion 不一致 → `api_version_unsupported`。

### 13.5 不在本切片

- Profile 接口、actions/stateSchema/validators/contextPolicy；
- 把 exploration 动作收进 Profile；
- 扩展热插拔/文件监听/持久化；
- contentHash 与实际内容比对；
- UI/客户端/宿主接线；
- 修改 `reference/engine.mjs`、`src/save.mjs`、`src/validate.mjs`。

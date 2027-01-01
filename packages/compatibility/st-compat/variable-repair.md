# ST Shell：只修最新助手楼的变量

## 同一回复里正文可读、变量块却损坏时

普通 ST 宽容模式下，模型已交付独立可见的正文，但内联 JSON 或经典 MVU 命令出现语法错误时，原助手楼与玩家输入一起保存。保留原始回复供核对；这次解析的所有操作均不生效，按原错误码记 `variableUpdate.status = 'failed'`、`changes = 0`。这不改变 JSONPatch 原本逐项报告已执行和跳过操作的规则。失败不自动重发，不把上一楼的回执当成本楼的结果。

下一轮主笔沿用已落盘状态，历史中不把失败的更新块当范例，并标明更新未生效；续写不能把此前未修的失败改报成功。玩家可以用下述入口只修本楼，修正、撤销、切换候选和重开均按对应版本读回。只含坏协议而无正文的回复、严格模式、声明式方言、工具或联合交付、完整 MVU 协议、权限和提交校验不走这条恢复路径。

## 只修本楼，不重写正文

正文满意但结算缺失、失败或数值有误时，宿主取得当前已提交快照，用最后一楼的 `id`、`swipe_id ?? 0` 和控件显示时的数值 `revision` 发起操作。不要调用重生成，不要把补丁拼回正文。开场、用户楼、未提交预览、隐藏楼和历史楼不能作为目标。

```js
const snapshot = session.readSnapshot();
const last = snapshot.messages.at(-1);
const operationId = crypto.randomUUID();
const target = { messageId: last.id, swipeId: last.swipe_id ?? 0, expectedRevision: snapshot.revision };
const result = await session.repairVariables({ ...target, operationId, patch: {
  kind: 'manual', edits: [{ path: ['bag', 'coins'], value: 8 }],
} });
// 仅在用户点击“撤销”时，仍用修复回执上的修订，不替换成最新的修订。
const undo = () => session.undoVariableRepair({ ...target, expectedRevision: result.revision, undoToken: result.undoToken });
```

`operationId` 是宿主为每次新意图签发的非空唯一字符串（最多 256 字符），重试须沿用原 ID 和原修订。`patch` 严格四选一：

- `{kind:'manual', edits:[{path:string[], value}]}`：确认后的绝对值，按当前状态只改现有同类型叶子（1–128 项，每条路径 1–64 段，点号是键名的一部分）；不接受增量、整表、任意作用域或重复路径。
- `{kind:'block', text}`：调用方取得的单个完整变量更新块（最多 65,536 字符），如 `<UpdateVariable>{"bag":{"coins":8}}</UpdateVariable>`。依原卡方言严格解析，不执行 EJS，不采用宽容模式下的部分成功。
- `{kind:'submit', version:1, tool_calls}`：一个新签发的工具调用，格式为 `[{id, type:"function", function:{name:"mvu_submit_update", arguments:JSON.stringify({operations})}}]`。不得复用已提交的调用 ID。
- `{kind:'submit', version:2, operations}`：已解包的变量操作数组，不接受正文或混合通道；`operationId` 同时是 v2 请求 ID。

模型补丁由宿主在独立请求中取得；本接口不调用模型。`block` 和 `submit` 是整楼的替代结算（含已续写部分），从 `settlementCheckpoint.state` 重算，不是对当前余额再加一次。无该基线的旧档每个候选只允许一次手动纠偏，不反推前态；撤销、续写或冷开都不重置次数。修复不重读初值。声明工具的卡要求该候选实际签发记录、当前启用的同版本声明与逐卡权限，缺签发记录的旧工具楼也拒绝操作，不能以手动输入或普通块绕过授权。完整 MVU 另须当前注册 schema 和 `mvu.protocol`。

普通 ST 经典核心的已编译二参订阅 `VARIABLE_UPDATE_ENDED(next, old)` 从 `old.stat_data` 读取该次修补所用的起值。原答把余额从 10 扣到 8，手动校成 6 时读到 8；改交整楼补丁扣 4 时读到 10。已获准的脚本替代结算同样从入楼前点算。切换历史开场不改变这两个起值，撤销恢复修补前的订阅结果，不另算一次。

成功返回 `{status:'applied', revision, messageId, swipeId, operationId, variableUpdate, undoToken}`；撤销返回同结构但无令牌，原来无回执时 `variableUpdate:null`。失败抛带 `code` 的错误，不发布候选。撤销只保留本会话实例最新一次修复的变量前像，绑定提交后实际修订、楼和候选；本会话任何后续成功提交（含切换候选、再次修复）都使旧令牌失效。其他会话、分支及冷开实例不接受原令牌；只创建分支不修改原会话。前像和令牌不写盘、不进提示，避免外来存档携带可用的回滚权限。修复结果、活动槽、检查点及去重收据随存档保存；撤销恢复原数据与更新回执，保留已消费操作标识。

## 主宿主与前端接线

1. 在 `rph-0.2-st-shell-host.mjs` 解析当前五维作用域，复用持有生成锁的同一 `session`。建议在 `rph-0.2-api.md` 登记两个受信任动作 `st.variables.repair` 和 `st.variables.undo`，去掉路由字段后分别转交示例中的两个方法。不要把方法暴露到卡内脚本桥。`messageId` 是消息字符串 ID，不是楼号；`swipeId` 从 0 开始；`expectedRevision` 是整数。若另发补丁生成请求，期间沿用宿主忙锁并保持原目标三元组，迟到的结果不得自动换新修订重提。
2. `assertAccess({scope, capability, expectedRevision, ...})` 仅显式 `true` 放行。修复与撤销分别需要 `variable.repair`、`variable.undo`；手动操作另按每条 `path` 检查 `state.edit`；工具卡另按 `version:1|2` 检查 `mvu.submit_update` 和当前本卡世界书声明，完整协议另检查 `mvu.protocol`。准备时和提交前都要通过。`worldbookFor()` 应返回当前 `{book}`，不能只给历史命中摘要。不要为修复启用禁用的 `[InitVar]`。
3. `commit({scope, expectedRevision, candidate, signal})` 必须以原修订原子比较并写入，成功返回 `{status:'applied',revision}`，新修订严格递增。原生存档若按字段映射，须双向保留消息私有 `variableSubmissions[swipeId] = {version,entryId}`、`variableRepairLog[] = {operationId,swipeId,version?,callId?}`，以及原有 `settlementCheckpoint`、`historyCheckpoint`、`variableEvidence`、`variableUpdate`、`data`、`variables`、`swipe_info[].extra` 和会话变量域。签发记录来自正式组包，不能从脚本可写的 `extra`、导入卡片或补丁恢复权限。旧档不补签。撤销保留去重收据，拒绝再次使用该操作 ID。
4. 只在最新有效助手楼显示操作，提交期间禁用。成功后用 `readPublicSnapshot()` 和既有消息投影刷新状态，展示 `variableUpdate = {status:'applied',changes,repair:{operationId,source,baseline}}`；`baseline` 为 `settlement`（整楼）、`current`（手动）或 `legacy`（旧档单次）。`changes` 沿用协议计数，并非金额或逐字段差值。令牌仅交当前操作的发起界面，切档或修订变化后清除。不要从私有快照直接构造玩家视图，也不要因修复重发消息事件。

## 失败处理

| `code` | 宿主动作 |
| --- | --- |
| `ST_VARIABLE_REPAIR_TARGET` / `PLAY_ACTION_STALE` | 目标不是可修的最新活动楼或修订已变；重新读取，不能自动改投另一楼。 |
| `ST_VARIABLE_REPAIR_INPUT` / `ST_VARIABLE_REPAIR_BASELINE` | 检查严格字段、单块格式；无入楼基线时仅首次手动纠偏可用。 |
| `ST_VARIABLE_REPAIR_REPLAY` / `ST_MVU_TOOL_REPLAY` | 操作或工具请求已消费；读回结果，不换 ID 自动重试。 |
| `ST_VARIABLE_UNDO_STALE` | 令牌已消费、实例或目标不匹配；移除撤销入口。 |
| `ST_SESSION_BUSY` / `ST_SESSION_RETIRED` / `ST_COMMIT_UNCONFIRMED` | 等待当前操作或重新打开并读回存档，不预先显示成功。 |
| `ST_CAPABILITY_DENIED` / `ST_MVU_DENIED` | 操作、路径、协议或逐版本签发条件不满足，禁止降级重投。 |
| `ST_STATE_EDIT_PATH` / `ST_STATE_EDIT_CONTAINER` / `ST_STATE_EDIT_TYPE` / `ST_STATE_EDIT_READONLY` | 只修改现有、可写、同类型叶值。 |
| `ST_VARIABLE_INCOMPLETE` / `ST_VARIABLE_PARSE` / `ST_VARIABLE_PATH` / `ST_VARIABLE_TEST` / `ST_MVU_TOOL_INVALID` / `ST_MVU_DELIVERY_INVALID` | 修正整个补丁后再确认；不提交部分结果。 |
| `ST_MVU_SCHEMA_REQUIRED` / `ST_MVU_SCHEMA_VERSION` / `ST_MVU_SCHEMA_VALIDATION` / `ST_MVU_EVENT_PAYLOAD` / `ST_MVU_MESSAGE_PAYLOAD` | 检查当前注册、字段约束与钩子；不得回退 schema 或改写正文。 |

其余原卡解析、作者模板、校验与存储错误保留原 `code`。修复回执丢失时，读盘可确认已提交状态，但不能重建撤销令牌。

在仓库根目录运行 `node --test tests/compatibility/st-variable-repair.test.mjs tests/compatibility/st-ejs-request.test.mjs tests/compatibility/st-edit-swipe-continue.test.mjs`。专项用真实文件保存会话候选并从独立 Node 进程读回；桌面宿主接线后另验原生存档字段往返和按钮状态。

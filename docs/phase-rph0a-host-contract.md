# RPH-0a 规格：宿主契约与确定性回合闭环

日期：2026-10-30
状态：closed（Codex 有界确认）；685/685 测试基线
定位：RPH-0 的第一小块。只做**宿主契约 + 确定性闭环**：不接真实模型、不做 UI、不做秘密屋完整内容。

---

## 1. 目标

把“自由输入 → 意图 → 上下文 → 计划 → 动作 → 内核裁决 → 叙述 → trace”串成一个可测试的宿主循环，并钉死四条安全边界：

1. **plan → action 证明**：动作必须绑定本回合的 plan；旧 plan / 缺 proof 一律拒绝。
2. **宿主授权**：`policy.authorize` 不通过时**不调用引擎**，不改变状态；不依赖 `apply*` 的 `authorized` 字段。
3. **输出预算**：模型输出、动作参数、叙述长度有上限；超限不提交。
4. **ephemeral 绑定**：每回合从当前 state 重建 envelope；动作提交后旧 envelope 失效，下一回合必须重建。

---

## 2. 范围

### 做

- `rph/host.mjs` 的最小宿主循环；
- 注入式模型接口（fake model 可测试）；
- 注入式授权策略；
- `ctxSearch` / `ctxRead` / `proposeContextPlan` 接线；
- 现有引擎动作（take/put/open/close/unlock/move/ask）的白名单派发；
- `buildRunTrace` 聚合；
- 失败/拒绝的确定性返回；
- 测试用 fake model 与现有 `createSeedState`，不新增世界包。

### 不做

- 真实模型/provider/网络；
- UI、流式输出、取消；
- 秘密屋完整世界包（RPH-0b）；
- 多 Agent 并行、NPC 演员独立调用；
- 持久化会话日志到磁盘；
- 插件市场、AgentPack/ToolPack 加载；
- 修改 `reference/engine.mjs` 的裁决语义。

---

## 3. 宿主不变量

1. **单一权威**：只有 `state` 是真相；plan、narration、trace 都是可丢弃投影。
2. **动作只能来自本回合**：`action.planHash` 必须等于宿主本回合计算的 `planHash`；缺失/不等 → `rph_plan_proof_invalid`。
3. **授权在宿主**：`policy.authorize(...) === true` 才允许调用动作处理器；否则返回 `rph_host_denied`，state、version、events、observations 不变。
4. **提交语义（R1 修订）**：`committed` 只表示引擎是否已接受提交，与 `ok` 是两件事。
   - **提交前失败**（input / stateView / intent / picks / proposal / proof / authorize / params / engine 抛错）→ `committed:false`，state 不变；
   - **提交后叙述失败**（`narrate` 抛错 → `rph_narration_failed`；形状非法/超长/预算 → `rph_narration_invalid`）→ `committed:true`、`ok:false`，**绝不回滚、绝不重派发**，`state`/`version`/`clock`/`events`/`inventory`/`receipt` 全部保留，调用方只需重写正文；
   - **trace 失败不改变提交事实（R1d）** → `ok:true`、`trace:null`、`warning:{ code:'rph_trace_failed' }`；`committed` **回落到实际值**——引擎 `blockedResult`（`commit:'none'`，如拿 999 个鸡蛋缺货）时是 `committed:false`、state 不变、`event`/`receipt` 为 `null`；真正提交成功时才是 `committed:true` 并保留 `state`/`version`/`clock`/`events`/`inventory`/`receipt`。绝不把「本来没提交」谎报成 `committed:true`。
   这与 README 的「已提交片段保留；正文失败只重写正文，不重执行行动」一致。
5. **预算（两阶段语义不同）**：`maxInputChars` / `maxOutputChars` / `maxActionParamsChars` / `maxNarrationChars` 全部在宿主侧检查。
   - **提交前**（intent / picks / action 的 `maxOutputChars` 累计、`maxActionParamsChars`、`maxInputChars`）超限 → `rph_turn_failed('output_budget')`（或 `rph_input_invalid`），`committed:false`，state 不变；
   - **提交后**叙述超限：`text` 超过 `maxNarrationChars`，或叙述的 JSON 长度把 `maxOutputChars` 顶超 → `rph_narration_invalid('text'|'budget')`，`committed:true`，**不回滚**。
   - 两阶段错误码不同是**有意**的：提交前的超限意味着整个回合没发生；提交后的只意味着这一句正文不能采纳，已提交的游戏事实仍然有效。
6. **上下文隔离**：叙述模型只拿 **白名单投影**——`event`（`{id,clock,actionType,placeId,actorId,objectId?,targetId?}`）、`observations`（仅 `observerId === actorId`）、`beliefs`（仅 `holderId === actorId`）、`toolResult`/`resolution` 安全拷贝、`receipt`（仅 `{segmentId,stateVersionBefore,stateVersionAfter,gameMinutes,costs?}`）、动作后重建的 `stateView`；**绝不传 `state`**，也不传 denied 候选正文、原始 world JSON、NPC 私密信念。
7. **状态变化后重建 envelope**：`runRphTurn` 开始和动作后都从 `state` 重新 `contextEnvelopeOf`。
8. **计划/意图/检索结果不可变（R1）**：宿主保留 `proposal.plan` / `accepted` / `rejected` 的**深拷贝快照**，`planHash` 从快照算；`model.proposeAction` / `narrate` / `policy.authorize` 只拿独立副本；`intent` / `search` / `stateView` 每次回调也给副本。模型篡改自己拿到的对象不会污染宿主快照、授权判定与返回值。
9. **检索视图只含 allowed 候选（R1c）**：`model.proposePicks` 拿到的 `search` 是 `modelSearchViewOf(search)` 的产物——`candidates` 只含 `denied !== true` 的条目、`decisions` 只含 `allowed !== false`、视图 `trace` 的 `resultCount` 等于视图候选数、`deniedCount` 恒为 0。**模型看不到被拒候选的 id/reason**（存在性、知识类别、评分都是侧信道）。宿主内部仍用完整 `search.trace` 做 RunTrace 的检索条目（真实 `resultCount`/`deniedCount` 保留）。

---

## 4. 回合管线

```text
input
→ 长度/空值校验
→ envelope = contextEnvelopeOf(state, { surface:'planner', actorId })
→ model.proposeIntent({ input, stateView })        // 语义理解，不裁决
→ model.proposePicks({ input, intent, search })    // 选候选/槽位/理由
→ ctxSearch →（ctxRead 可选，RPH-0a 由 propose 统一做披露/投影守卫）→ proposeContextPlan
→ planHash = contentHashOf({ template, plan.envelope, accepted, rejected, totalTokens, prefixHash })
→ model.proposeAction({ input, intent, plan, planHash, stateView })
→ 校验 action.planHash === planHash
→ policy.authorize({ action, intent, plan, state })
→ 动作白名单派发（take/put/open/close/unlock/move/ask）
→ 内核 apply*（唯一提交点）
→ 动作后重建 envelope
→ model.narrate({ input, intent, plan, result: 白名单投影, stateView: 动作后 })
→ 输出预算校验
→ buildRunTrace
→ 返回 { ok, committed, state, plan, planHash, action, result, narration, trace, envelope }
```

### 4.1 模型接口（最小）

```js
{
  proposeIntent({ input, stateView }) -> {
    kind,                 // 'act' | 'say' | 'ask' | 'wait'
    actionType?,          // 'take' | 'open' | ...
    query?,               // 检索词，缺省用 input
    reason?               // 可选，审计用
  },

  proposePicks({ input, intent, search, stateView }) -> [
    { candidateId, slot, reason }
  ],

  proposeAction({ input, intent, plan, planHash, stateView }) -> {
    actionType,           // 必须在白名单
    params,               // 传给 apply* 的参数（不含 authorized）
    planHash              // 必须回显本回合 planHash
  },

  narrate({ input, intent, plan, result, stateView }) -> {
    text                  // 非空字符串
  }
}
```

- 适配器可以把 `proposeIntent` + `proposePicks` 合并成一次调用；宿主只依赖接口，不依赖调用次数。
- `stateView` 由宿主构造，只含玩家可见投影（`ctxState` 的 `place` + `inventory`），不直接暴露 `state`。
- fake model 在测试里实现；真实模型适配器在 RPH-0b。
- **`proposeAction` / `narrate` 的 `plan` 是计划视图，不是完整 `ContextPlan`**（见 §4.1c）。

### 4.1b 叙述投影（R1 修订）

`model.narrate` **不拿完整 `result`**——引擎 `result.state` 是权威 state 的同引用，直接传等于把 world / NPC 私有状态与可写背包交给模型。宿主传的是白名单投影：

| 字段 | 内容 |
|---|---|
| `event` | 仅 `{ id, clock, actionType, placeId, actorId, objectId?, targetId? }`（不含 `effects`/`byproducts`/`witnessIds`/`source`） |
| `observations` | 仅 `observerId === actorId` 的条目，字段 `{ observerId, channel, fact, confidence, placeId, clock }`（不含 `id`/`sourceEventId`） |
| `beliefs` | 仅 `holderId === actorId` 的条目，字段 `{ holderId, subject, predicate, value, source, confidence, clock }`（不含 `basedOn`/`id`） |
| `toolResult` / `resolution` | 安全拷贝（给玩家看的裁决结论） |
| `receipt` | 仅 `{ segmentId, stateVersionBefore, stateVersionAfter, gameMinutes, costs? }`（**不给** `action`/`effects`/`events`/`observations`/`policyVersion`/`createdAt`） |
| `stateView` | **动作后**重建的 `place` + `inventory` 副本 |

**绝不传 `state`**。所有分支都是深拷贝，模型改投影不影响权威 state。

### 4.1c 计划视图（R1b 修订）

`model.proposeAction` / `model.narrate` 的 `plan` 参数**不是完整 `ContextPlan`**，而是 `modelPlanViewOf(plan)` 的产物：

```js
{
  surface, envelope, template,
  blocks, emptySlots, prefix,
  totalTokens, degraded
}          // ← 只有这八项
```

**不含 `audit`**。理由是 `audit` 带侧信道：

- `audit.denied`：被披露门拒掉的候选 `candidateId` + `reason`（如 `not_observed`）；
- `audit.dropped`：被预算丢掉的 `candidateId` + `reason`（如 `budget`）；
- `audit.considered`：每个被考虑候选的 `id`/`score`/`allowed`/`reason`。

正文确实没给，但“存在某个叫 X 的候选、它因为 `not_observed` 被拒”本身就泄露了**存在性、知识类别与评分**。模型只负责“用已注入的块写动作/写叙述”，不需要这些审计元数据。

**计划视图只影响模型回调**。以下四处仍用**完整宿主快照**：

| 用途 | 用什么 |
|---|---|
| `planHash` 计算 | 完整快照（含 `audit` 之外的 `accepted`/`rejected`/`totalTokens`/`prefixHash`） |
| `policy.authorize` 的 `plan` | 完整快照（授权策略需要看到拒绝情况） |
| 返回值里的 `plan` | 完整快照（含 `audit`） |
| `buildRunTrace` 的 `plan` | 完整快照 |

每次回调拿到的视图都是**独立深拷贝**：改视图（含 `blocks` 内的嵌套对象、`prefix.blockIds`、`envelope`）不会穿透到宿主快照，`planHash` 不会漂移。

### 4.1d 检索视图只含 allowed 候选（R1c 修订）

`model.proposePicks` 的 `search` 参数**不是** `ctxSearch` 的完整产物，而是 `modelSearchViewOf(search)`：

| 字段 | 完整 `ctxSearch` | 给模型 |
|---|---|---|
| `candidates` | 含 `denied:true` 的候选（带 `id`/`kind`/`score`/`tokens`/`knowledgeClass`/`rating`） | 只含 `denied !== true` 的条目 |
| `decisions` | 每个候选的 `allowed`/`precision`/`reason`（含 `not_observed` 等拒绝原因） | 只含 `allowed !== false` 的条目 |
| `trace.resultCount` | 命中候选总数 | 视图候选数 |
| `trace.deniedCount` | 披露门拒绝数 | 恒 `0` |
| `trace.argsHash` | 原样 | 原样（检索参数摘要，不含候选） |

**为什么**：把 `denied:true` 的候选交给模型，等于告诉它“有一个叫 X 的候选、它因为 `not_observed` 被拒”——正文没给，但**存在性、知识类别、评分**都泄露了。这和 §4.1c 剔除 `audit` 是同一条理由的两个面：`audit` 是“计划装配的结果”，`search` 是“计划装配的输入”，两边都能反推被拒内容。

**宿主内部仍用完整 `search`**：`search.trace` 是 RunTrace 检索条目的来源（`searchToolEntryOf`），必须保留真实的 `resultCount`/`deniedCount`。视图只影响模型回调。

附带效果（**已知且可接受**）：模型从没见过被拒候选，所以不会去选它；因此正常情况下 `plan.audit.denied` 会变成空数组——除非模型硬编码猜中一个 id。这不是审计丢失：真实拒绝数仍在 `RunTrace.tools[0].deniedCount` 里。

### 4.2 策略接口

```js
policy = {
  authorize({ action, intent, plan, state }) -> boolean,
  maxInputChars = 4000,
  maxOutputChars = 2000,
  maxActionParamsChars = 2000,
  maxNarrationChars = 4000,
  actionAllowlist = ['take','put','open','close','unlock','move','ask']
}
```

- `authorize` 必须显式提供；缺省拒绝（`rph_host_denied`）。
- `actionAllowlist` 之外的动作 → `rph_action_unsupported`。
- **本阶段不做超时**：所有模型方法同步，没有 `timeoutMs`、没有异步适配器（RPH-0b 再议）。

---

## 5. 动作派发

- 白名单：`take` / `put` / `open` / `close` / `unlock` / `move` / `ask`。
- 每个动作映射到现有 `reference/engine.mjs` 函数；参数形状由引擎校验。
- 宿主**不传** `authorized` 给引擎；授权已在宿主完成，`authorized` 不作为拦截依据。
- 引擎返回 `blockedResult` 时，仍是合法结果：state 不变，narration 用 blocked 原因（`committed:false`）。
- 未知动作/白名单外 → 不调用引擎，`rph_action_unsupported`。

---

## 6. 输出

```js
{
  ok: true,
  committed: boolean,     // 引擎是否已接受提交（blockedResult 时为 false）
  state,                  // 权威 state（同一引用）
  plan,                   // 9D-1 ContextPlan（宿主快照）
  planHash,
  action,
  result,                 // apply* 返回值（引擎结果，不是叙述投影）
  narration,
  trace,                  // buildRunTrace 输出；失败时为 null
  envelope                // 动作后重建的 envelope
}
```

失败：

```js
{ ok: false, committed, error: { code, detail }, state, trace, ...已产出物 }
```

- `committed:false` 时 state 未变（提交前失败，或引擎 `blockedResult`）；
- `committed:true` 时 state 已提交，**绝不回滚**（叙述阶段失败）；
- `trace` 在 plan 产生之前为 `null`，之后为 `buildRunTrace({ degraded:true })`；trace 自身失败时为 `null` + `warning:{ code:'rph_trace_failed' }`；
- `rph_turn_failed`：模型抛错/形状非法，或**提交前**输出预算超限（`detail:'output_budget'`）；
- `rph_narration_failed`：`narrate` 抛错（提交后）；
- `rph_narration_invalid`：`narrate` 形状非法/空/超长（`detail:'text'`）或**提交后**叙述把输出预算顶超（`detail:'budget'`）；
- `rph_plan_proof_invalid`：缺/错 planHash；
- `rph_host_denied`：policy 拒绝；
- `rph_action_unsupported`：白名单外；
- `rph_input_invalid`：空输入/超长 input，或超长 actionParams；
- `rph_trace_failed`：不是 `error.code`，而是 `ok:true` 时的 `warning.code`——trace 构建失败不否决回合、也不改变 `committed` 的实际值（引擎 blocked 时仍是 `committed:false`）。

---

## 7. 验收

1. fake model 连续 3 回合：每回合 planHash 不同、state.version 递增、旧 envelope 被重建；
2. `take` 成功：事件/观察写入，inventory 变化，narration 只含 accepted blocks 与已提交结果；
3. `policy.authorize` 返回 false：不调用动作处理器，state/version/events/observations 不变；
4. 缺 planHash / 旧 planHash：`rph_plan_proof_invalid`，state 不变；
5. 模型抛错/返回非法形状（提交前）：`rph_turn_failed`，state 不变，trace degraded；
6. 超长 input/action params/narration：拒绝；**narration 超长时 committed:true 且不回滚**；
7. 动作白名单外：`rph_action_unsupported`，state 不变；
8. trace 含 tools/plan/model/measured/unknown；不把 denied 正文/原始 world JSON 传给 narrate；**narrate 拿不到 `state`**；
9. **提交后叙述失败保留提交**：`committed:true`、`ok:false`，version/clock/events/inventory/receipt 全保留，绝不回滚、绝不重派发（对应 README「已提交片段保留；正文失败只重写正文」）；
10. **trace 失败不改变提交事实（R1d）**：`ok:true`、`trace:null`、`warning:{code:'rph_trace_failed'}`；`committed` 取**实际值**——已提交成功 → `committed:true` 且 state/version/events/inventory 全保留；引擎 `blockedResult`（如 `take 999` 缺货）→ `committed:false`、state 不变、`event`/`receipt` 为 `null`。两条回归各一条用例；
11. **计划/意图/检索不可变**：模型篡改 `plan`/`intent`/`search`/`stateView` 的副本不影响宿主快照、授权判定与返回值；
12. **计划视图无 audit（R1b）**：`proposeAction` / `narrate` 收到的 `plan` 只有八项、不含 `audit`，序列化后不含被拒/被丢候选的 `id`/`reason`；返回的 `plan` 仍有完整 `audit`；`planHash` 不变且可从返回的 `plan` 重算；改视图（含嵌套 `blocks`/`prefix.blockIds`/`envelope`）不影响宿主；
13. **检索视图只含 allowed（R1c）**：`proposePicks` 收到的 `search.candidates` 不含 `denied:true` 的条目、`decisions` 不含 `allowed:false`、视图 `trace.deniedCount` 为 0；宿主 RunTrace 的检索条目仍保留真实 `resultCount`/`deniedCount`；
14. **两阶段预算错误码不同（R1c）**：提交前 intent/picks/action 超 `maxOutputChars` → `rph_turn_failed('output_budget')` + `committed:false`；提交后叙述把预算顶超 → `rph_narration_invalid('budget')` + `committed:true`，state/version/clock/events/inventory/receipt 全保留；
15. 无网络/文件/真实模型；测试只依赖现有 engine + seed state；
16. 全量 `node --test tests/*.test.mjs` 无回归。

---

## 8. 与后续的关系

- RPH-0b：真实模型 adapter、秘密屋世界包、NPC 演员、薄客户端。
- RPH-1：DSH adapter spike。
- Phase 10：AgentPack/ToolPack/Skill/ModifierPack 的 manifest 与 create-game 脚手架。

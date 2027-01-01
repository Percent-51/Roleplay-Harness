# Adapter 接入指南

版本：v0.1.2  
状态：模板指南。  
适用范围：把一个真实旧引擎接入共同契约时的最小方式。

---

## 0. 一句话

Adapter 的职责只有一个：

> **调用旧引擎真实执行器，然后把真实前后差量映射成共同契约。**

它不重写旧引擎，不替旧引擎裁决，不凭空生成事实。

### 政策分层

本指南区分两类要求，不要混着引用：

- **通用协议要求**（必须）：轨道内版本连续、数量守恒可对账、Observation 来源可解析、被告知不等于相信、技术故障不新增游戏成本。
- **当前 adapter 轨道政策**（本代 adapter 的实现选择，可换但要内部一致并写进合规报告）：版本取 `run.turn`、take 观察用 `channel='touch'`、tell 要求与本次 `knowledge_share` 日志逐字段精确对齐。

新 adapter 可以选不同政策（例如用别的版本来源、别的观察通道、别的 share 对账方式），但同一轨道内必须一致。

---

## 1. 适配前检查

接入前先确认旧引擎有真实入口：

| 共同动作 | 旧引擎需要的真实能力 |
|---|---|
| `move` | 移动动作或移动执行器 |
| `take` | 从地点/容器/来源取得物品的执行器 |
| `tell` | 把信息写入目标 NPC knowledge 的执行器 |

如果没有真实入口，不要硬造 adapter。  
先报告“未找到”，等用户决定是否扩展旧引擎。

---

## 2. 最小结构

推荐三个文件：

```text
adapters/
  contract-bridge.mjs      # 共同映射层
  your-engine-adapter.mjs  # 你的引擎 wrapper
```

`contract-bridge.mjs` 已提供：

- `bridgeMove`
- `bridgeTake`
- `bridgeTell`
- `captureBefore`
- `resolveShareLog`

你的 adapter 只负责：

1. 创建旧引擎状态；
2. 调用旧引擎真实动作；
3. 计算前后差量；
4. 调用 bridge。

---

## 3. 状态捕获

每次调用旧引擎前，必须捕获：

```js
const before = captureBefore(state);
```

它会记录：

```js
{
  clock,
  location,
  version,   // adapter 轨道默认使用 run.turn
  vitals
}
```

规则：

- adapter 轨道的 `stateVersionBefore/After` 统一使用旧状态已有的 `run.turn`；
- 分钟数只放在 `gameMinutes` 和 `delta.minutes`；
- 不要混用回合数和分钟数。

---

## 4. move 映射

旧引擎调用示例：

```js
const before = captureBefore(state);
const step = tick(state, { type: 'your_move_action', to });
return bridgeMove({
  project: 'your-project',
  state,
  originalAction: { type: 'your_move_action', to },
  before,
  step
});
```

`bridgeMove` 会生成：

- `Action.type = 'move'`；
- `Effect.type = 'state.set'`，路径为玩家位置；
- `Event.actionType = 'move'`；
- `ToolResult.delta.location / minutes`；
- `CommitReceipt`。

注意：

- `worldId` 优先取旧项目的 `world.houseId || world.id`；
- 缺失时才回退到项目名；
- 移动完成但旧引擎返回死亡时，保留位置、成本、凭据，并输出 `partial/death/flags=['dead']`；
- blocked 不生成事件/凭据。

---

## 5. take 映射

旧引擎调用示例：

```js
const before = captureBefore(state);
const sourceBefore = sourceQuantity(state);
const inventoryBefore = inventoryQuantity(state, itemId);

const step = yourTakeExecutor(state);

const sourceAfter = sourceQuantity(state);
const inventoryAfter = inventoryQuantity(state, itemId);

// 守恒对账必须由 adapter 自己做：bridgeTake 不会自动核对随身差量
if (inventoryAfter - inventoryBefore !== sourceBefore - sourceAfter) {
  throw new Error('take_conservation_mismatch');
}

return bridgeTake({
  project: 'your-project',
  state,
  before,
  step,
  sourceId,
  itemId,
  itemName,
  sourceBefore,
  sourceAfter,
  inventoryBefore,
  inventoryAfter,
  facts
});
```

`bridgeTake` 的核心规则：

```text
acquiredQuantity = sourceBefore - sourceAfter
```

要求：

- 来源减少量必须等于随身增加量；
- 不能用总库存差值冒充取得量；
- 缺货/不可用时 blocked，不生成事件/凭据；
- 取得后死亡时保留物品、成本和终止信号。

`facts` 只传本次动作相关事实。  
不要把整份 `resolved.facts`、期间世界事实或死亡后见闻都挂到观察上。

### 守恒责任边界

- 通用契约要求守恒，但旧引擎不保证自己可对账；
- 现有 `bridgeTake` 只做一半：取得量以**来源差量**为准（`acquiredQuantity = sourceBefore - sourceAfter`）；它接收 `inventoryBefore/inventoryAfter` 两个参数，但**不会自动核对随身差量**；
- 所以对账分两层，缺一不可：
  1. adapter 调用方在调用 bridge 前自己核对“来源差量 === 随身差量”（见上方示例的显式检查）；
  2. conformance 测试独立断言守恒，不信任 adapter 自查；
- 两边对不上是 adapter 的映射 bug：修映射，不许改数字凑守恒，也不许拿总库存差值抵消其他物品变化。

---

## 6. Observation 政策（当前 adapter 政策）

当前 take adapter 只生成**玩家侧**观察：

```js
observerId = 'player'
channel = 'touch'      // 有明确取得事实时
sourceEventId = event.id
clock = fact.clock || event.clock
```

规则：

- 只使用本次动作相关 fact；
- 不默认把展示文本变成 `sight`；
- 没有 `sense`/`text`/明确动作依据时不生成；
- 不生成 NPC 目击；
- 不填 `witnessIds`；
- 空观察只表示“未映射观察者”，不表示没人看见。

---

## 7. tell / knowledge 映射

如果旧引擎有真实的 share/knowledge 入口，可以接入 `bridgeTell`。

调用前必须记录目标 NPC 既有 knowledge：

```js
const beforeKnowledge = new Set(
  (state.run.npcs?.[targetId]?.knowledge || []).map((item) => item.id)
);
```

调用后：

```js
const knowledgeEntry = (state.run.npcs?.[targetId]?.knowledge || [])
  .find((item) => !beforeKnowledge.has(item.id)) || null;
const logEntry = resolveShareLog(state, {
  targetId,
  sourceId,
  knowledgeEntry,
  beforeLocation: before.location
});
```

`bridgeTell` 只在满足以下条件时生成 NPC `telling` 观察：

1. 目标 NPC 本次实际新增 knowledge；
2. 存在本次 `knowledge_share` 日志；
3. 日志的 `npcId/sourceId/text/turn/clock/location` 与新增 knowledge 精确对齐。

（“逐字段精确对齐”是当前 adapter 政策；新 adapter 可选别的对账方式，但必须能证明观察来自本次真实 share。）

规则：

- `observerId = 目标 NPC`；
- `channel = 'telling'`；
- `fact` 保留真实转述文本；
- 被告知不等于相信，也不等于内容被证实；
- 不生成 `belief=true`；
- 不使用 `knowledge.reveal` 升级真相；
- 不扫描历史同文记录。

---

## 8. 失败语义

| 情况 | adapter 行为 |
|---|---|
| 技术故障，尚未执行 | 不新增游戏成本 |
| blocked/拒绝 | 不生成成功事件/凭据 |
| 部分执行后死亡 | 保留已提交部分、成本和 `partial/death` |
| 旧引擎抛配置错误 | 原样抛出，不吞成 blocked |
| 缺来源且规则存在 | 可映射为 `source_empty` |
| 规则丢失/来源格式错误 | 保留原始错误 |

注意 `source_empty` 的短路顺序：

- 只允许在**规则确认有效之后**判定缺货：先让旧引擎 planner/规则校验通过，再比较来源数量；
- 顺序反了，会把“配置错误”吞成“缺货”，掩盖真实故障；
- 规则丢失、来源格式错误必须保留原始错误（如 `resource_rule_unconfirmed` / `resource_source_invalid`），不得映射为 `source_empty`。

---

## 9. 明确禁止

Adapter 不要做：

- 修改旧项目文件；
- 绕过旧引擎直接改状态；
- 凭空生成物品；
- 凭空生成 NPC 目击；
- 把“在场”推断成“看见”；
- 把“被告知”升级成“相信”；
- 把“取得”升级成“合法所有”；
- 混用 turn 和 clock 当版本；
- 给 Event 增加未授权字段。

---

## 10. 最低测试

每个 adapter 至少要有：

1. 成功路径；
2. blocked 路径；
3. 数量守恒（来源差量与随身差量分别测量并核对相等）；
4. 版本连续；
5. Observation 来源解析；
6. 技术故障不新增游戏成本。

参考：

- `tests/adapters.test.mjs`

---

## 11. 例子

可参考：

- `adapters/parasite-adapter.mjs`
- `adapters/doomsday-adapter.mjs`

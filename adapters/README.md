# adapters：两个旧项目的非侵入最小 adapter

当前覆盖三个共同语义动作：**移动到相邻地点**、**从已有来源取得物品**、**把已知事实转述给 NPC**。

## 目的

证明《寄生虫》和《末日边缘》可以把各自真实存在的 `crawl` / `move` / `take` / `acquire` / `share` + `tick` 结果，映射成同一套契约：

```text
旧项目 tick
  → Action(move/take/talk)
  → Effect(state.set location / inventory.transfer / perception.observe)
  → Event
  → ToolResult
  → CommitReceipt
```

不是把两个旧项目合并，也不是修改它们的运行代码。

## 文件

- `contract-bridge.mjs`：共同映射层；
- `parasite-adapter.mjs`：寄生虫 `crawl` / `take` / `share`；
- `doomsday-adapter.mjs`：末日边缘 `move` / resource `acquire` / `share`。

## 用法

```js
import {
  createParasiteState, createParasiteTakeState, createParasiteTellState,
  runParasiteMove, runParasiteTake, runParasiteTell
} from './adapters/parasite-adapter.mjs';
import {
  createDoomsdayState, createDoomsdayTellState,
  runDoomsdayMove, runDoomsdayTake, runDoomsdayTell
} from './adapters/doomsday-adapter.mjs';

const parasite = createParasiteState();
const pMove = runParasiteMove(parasite, 'room_floor');

const parasiteTakeState = createParasiteTakeState();
const pTake = runParasiteTake(parasiteTakeState);

const parasiteTellState = createParasiteTellState();
const pTell = runParasiteTell(parasiteTellState);

const doomsday = createDoomsdayState();
const dMove = runDoomsdayMove(doomsday, 'room_b');
const dTake = runDoomsdayTake(doomsday);
const dTell = runDoomsdayTell(createDoomsdayTellState());
```

两边返回同一形状：

```js
{ state, resolution, toolResult, receipt, event, observations }
```

## 当前映射

| 旧项目 | 原始动作 | 契约动作 | 结果 |
|---|---|---|---|
| 寄生虫 | `crawl` | `move` | location / minutes / vitals delta / Event / ToolResult / CommitReceipt |
| 末日边缘 | `move` | `move` | 同上 |
| 寄生虫 | `take`（pantry） | `take` | 来源减少 / 随身增加 / minutes / vitals delta / Event / ToolResult / CommitReceipt |
| 末日边缘 | resource `acquire`（地点 loot） | `take` | 来源减少 / 随身增加 / minutes / vitals delta / Event / ToolResult / CommitReceipt |
| 寄生虫 | `share`（knowledge-sharing） | `talk` | 目标实际新增 knowledge / telling 观察 / Event / ToolResult / CommitReceipt |
| 末日边缘 | `share`（knowledge-sharing） | `talk` | 目标实际新增 knowledge / telling 观察 / Event / ToolResult / CommitReceipt |

- 取得物品只接“已有来源 → 随身库存”，不带付款。
- 来源减少量与随身增加量必须一致；映射保留来源关系（寄生虫 `pantry`、末日边缘 `room_a`），不靠给玩家增加物品伪装转移。
- tell 只认本次目标 NPC 实际新增的 knowledge，且必须和本次 `knowledge_share` 日志按 shareId、target、sourceId、turn、clock、文本、地点精确对齐；没有新增记录或日志错配就报错/不生成观察。`channel='telling'`、`fact` 用真实 knowledge 文本、`clock` 用分享日志时钟；`confidence=1` 只表示“确实收到了这句话”，不表示内容为真或 NPC 已相信；`Effect` 用 `perception.observe` 表达实际收到转述，不用 `knowledge.reveal` 升级真相。
- `stateVersionBefore/After` 统一用旧状态已有的 `run.turn`；分钟数只放在 `gameMinutes` 和 `delta.minutes`。
- 直接成本从真实前后状态差提取，例如寄生虫爬行的精元变化，不写死每次扣多少；不做一位小数四舍五入，0.05→0、0.15→0 的实际差值会保留。
- 移动/取得完成但本 tick 返回死亡时：保留位置或物品、成本和已提交凭据，`goal=partial`、`reason=death`、`delta.flags=['dead']`；不改判成未执行，也不回滚已发生行动。
- `noise/light` 的 0 是未映射占位，不是实测静音；不得用这些值驱动正式感知/噪声玩法。

## 明确限制

- 只 import 旧引擎，在内存里跑；不写旧项目文件、不接 UI、不改存档。
- 只覆盖 move、take、tell；put/check 尚未接两个旧项目。
- take adapter 生成 **玩家侧**观察（`observerId='player'`），只从本次动作结果 fact 中筛选与取得物品相关的内容；寄生虫/末日 take 的实拿文本进入 `touch` 渠道，并通过 `sourceEventId` 关联本次 Event，同时放进返回结果和 CommitReceipt。观察时间优先用 fact 自带时间，否则用动作完成时刻；不把期间同名旧物品过期等 worldFacts 混进来。move 的 engine fact 没有明确感知渠道，暂不生成观察；不把可展示文本默认成“亲眼看见”。
- tell adapter 生成 **目标 NPC 侧**的 `telling` 观察，只认本次实际新增 knowledge；不生成 NPC 目击、`witnessIds` 或“谁相信/谁证实”。`observations` 为空不等于没人看见或没人知道，只表示该动作尚未映射观察者。
- take 缺货只处理“规则存在、来源已确认为空/不足”的分支：目标物品不增、源不减、不生成取得事件/凭据；先让旧规划接口核规则/来源格式/前置条件，规则丢失、来源非数组、前置条件不满足、权限/付款配置错误继续抛原始错误，不吞成 `source_empty`。
- blocked 不生成移动/取得事件/凭据，也不新增所测移动分钟/资源成本；但旧 tick 可能仍推进 `turn`，adapter 不声称整个 state 深度不变。
- `worldId` 优先取旧项目的 `world.houseId` / `world.id`，缺失时才回退到项目名；寄生虫固定户当前为 `d01`。
- 路径默认指向本机两个项目目录，可用环境变量覆盖：
  - `PARASITE_GAME_ROOT`
  - `DOOMSDAY_GAME_ROOT`

## 测试

```bat
rem 在仓库根目录执行
node --test tests/adapters.test.mjs
```

当前 adapter 22 条测试；全量 **82/82** 通过。

## 下一步

- 继续只做引擎真实暴露的 NPC “被告知/知道”路径；不推断目击；
- 再评估 put/check 是否两边都有真实入口，不为了对称硬造动作；
- 再谈真实 UI/模型接入。

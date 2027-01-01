# {{name}}

由 `tools/create-game.mjs` 生成的**可跑**新游戏骨架（`template={{template}}`，`profile={{profile}}`，`mode={{mode}}`）。

- package id：`{{id}}`
- 协议版本：`{{protocolVersion}}`，包版本：`{{version}}`
- 内容分级：`{{contentRating}}`（ageGate={{ageGate}}，boundariesRequired={{boundariesRequired}}）
- conformance：`{{conformance}}`
- 运行时仓库：`{{runtimeRoot}}`

**改内容不改 Core。** 这个目录里所有文件都是**内容/配置**：改 JSON、改提示词、改 Profile 数据即可做出新游戏；引擎、契约、存档格式、PlayerView、披露门都在运行时仓库里，不需要也不应该复制一份。

{{modeWarning}}
---

## 1. 目录里有什么

```text
manifest.json      包清单：id/version/protocolVersion/profile/contentRating/mode/conformance/entry
world/
  places.json      地点表（3 个地点）        ← 改这里加地点
  connections.json 连接表（含 doorId）       ← 改这里连线
  objects.json     物件表（容器/门/可携带）  ← 改这里加东西
  items.json       道具表                    ← 改这里加道具
  load.mjs         把上面四片拼成世界包 → 给 createWorldState（一般不用改）
npcs/npcs.json     NPC 固定档案 + 生成配置（1 个 NPC）
lore/lore.json     结构化条目录入位（作者素材，空表起步）
rules/rules.json   动作别名、时段/天气参数、边界声明、演示链 demoChain
prompts/style.json 叙述风格、开场、内容边界
index/index.json   上下文索引（ContextCandidate 源）
profile/profile.json  Profile 骨架（{{profileSummary}}）
tests/smoke.test.mjs 冒烟测试：建 state → 走一步 → 存档 → 读档 → 版本一致
demo.mjs           一条命令跑完演示链并打印存读档结果（`node demo.mjs`）
```

**不包含**：UI/渲染/布局、具体剧情与露骨内容、模型供应商 key、数值平衡。

---

## 2. 改哪里（作者的日常）

| 想做的事 | 改这个文件 |
|---|---|
| 加/改地点 | `world/places.json` |
| 加连接、加锁门 | `world/connections.json` + `world/objects.json`（门的 `door.keyItemId`） |
| 加道具、加容器内容 | `world/items.json` + `world/objects.json` 的 `initialContents` |
| 加/改 NPC | `npcs/npcs.json`（`npcs` 是固定档案，`generation` 是生成配置） |
| 改「拿什么 / 放哪」的默认目标 | `rules/rules.json` 的 `intentAliases` |
| 改时段/天气 | `rules/rules.json` 的 `time` / `weather`（四键必须齐全、0–1440 且递增） |
| 改叙述风格、开场 | `prompts/style.json` |
| 加检索条目 | `index/index.json`（`id` 不能重复；`partialText` 不能等于 `text`） |
| 换 Profile 侧重 | `profile/profile.json`（也可以回仓库用 `--profile` 重新生成） |

改完内容后，**只用生成包里自带的检查**验证修改：

```bash
node --test tests/smoke.test.mjs   # 结构 / Profile / 索引 / 走一步 / 存读档
node demo.mjs                      # 跑一遍演示链；任一步没 committed 就非零退出
```

> ⚠ **`--force` 会覆盖生成出来的文件**（世界 JSON、规则、索引、README 都在内）——它**不能**用来检查你的修改。
> 它先写盘再校验，作者的改动会被模板内容盖掉；只有确实要**重新生成**骨架时才用 `--force`（同样会覆盖）。

---

## 3. 跑起来：一条演示链

`rules/rules.json` 的 `demoChain` 定义了一条「拿钥匙 → 开门 → 找东西」的链。直接跑：

```bash
node demo.mjs
```

它会用运行时仓库的真实引擎把整条链走一遍，每一步都应打印 `committed` 并让版本前进，最后打印存读档是否一致。

也可以自己写一段代码驱动（`demo.mjs` 就是模板）：

```bash
node --input-type=module -e "
import { createWorldState } from '{{runtimeRoot}}/reference/engine.mjs';
import { loadWorld, loadOpening } from './world/load.mjs';
const state = createWorldState(loadWorld(), { playerLocation: loadOpening().place });
console.log(state.run.player.location, state.run.version);
"
```

---

## 4. 存档与读档

存档是**跟游戏走**的：世界快照 + 运行身份/分支/版本 + 随机状态 + 内容引用都在存档里（D-0037）。换宿主只需要能跑兼容内核。

```js
import { saveSeedState } from '{{runtimeRoot}}/reference/engine.mjs';
import { prepareReferenceSaveImport, applyPreparedSave } from '{{runtimeRoot}}/reference/save-import.mjs';

const save = JSON.parse(JSON.stringify(saveSeedState(state))); // 真实写盘会经过 JSON
const prepared = prepareReferenceSaveImport(state, save);      // 只读当前 state，产出候选
if (!prepared.ok) throw prepared.error;                        // 失败保留当前状态
const restored = applyPreparedSave(state, prepared);           // 整体切换（新对象）
```

- 导入失败**保留当前状态**，不会半替换；
- 已提交的行动不会因为旁白失败而重做；
- 存档里不得出现密钥（格式校验会拒绝）。

---

## 5. 校验与发布

- 生成时自动跑：世界包结构校验 + Profile 校验 + 本目录冒烟测试；
- 冒烟测试覆盖：`createWorldState` → 走一步 → 存档 → 读档 → 版本一致；
- 发布前跑全量：`node --test tests/*.test.mjs`（仓库侧）+ `node src/audit.mjs`。

**已知边界**：模板只给骨架，不保证 20–30 分钟内容量；内容分级、边界、NPC 档案的语义是否真的成立，仍要作者自己写进 `lore/`、`prompts/`、`index/` 并用 conformance 证明。

# {{name}}

由 `tools/create-game.mjs` 生成的**最小**可跑骨架（`template={{template}}`，`profile={{profile}}`，`mode={{mode}}`）。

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
  places.json      地点表（1 个地点：room）
  connections.json 连接表（空）
  objects.json     物件表（空）
  items.json       道具表（空）
  load.mjs         把分片拼成世界包 → 给 createWorldState（一般不用改）
npcs/npcs.json     NPC 档案（空表 + 生成配置位）
lore/lore.json     结构化条目录入位（空表）
rules/rules.json   动作别名（空）、边界声明、演示链 demoChain（`search` 一步）
prompts/style.json 叙述风格、开场、内容边界
index/index.json   上下文索引（空表）
profile/profile.json  Profile 骨架（{{profileSummary}}）
tests/smoke.test.mjs 冒烟测试：建 state → 走一步 → 存档 → 读档 → 版本一致
demo.mjs           一条命令跑完演示链并打印存读档结果（`node demo.mjs`）
```

---

## 2. 从零开始的顺序

1. **加地点**：`world/places.json` 加一项；`world/connections.json` 把新地点连上（`minutes` 是正整数）。
2. **加物件/道具**：`world/objects.json` 与 `world/items.json`；容器的内容写在 `initialContents`。
3. **加 NPC**：`npcs/npcs.json` 的 `npcs`（固定档案）+ `generation`（生成配置）；`defaultNpcLocation` 指向一个真实地点。
4. **配「拿什么 / 放哪」**：`rules/rules.json` 的 `intentAliases`（`take`/`put` 的 `objectId` + `itemId` 必须真实存在）。
5. **改演示链**：`rules/rules.json` 的 `demoChain`，例如 `["move:hall","take:brass_key"]`；支持的动词是 `move/take/put/unlock/open/close/search`。
6. **加检索条目**：`index/index.json`（`id` 不能重复；`partialText` 不能等于 `text`）。
7. **改开场**：`prompts/style.json` 的 `opening.place` 必须是一个真实地点。

改完内容后，**只用生成包里自带的检查**验证修改：

```bash
node --test tests/smoke.test.mjs   # 结构 / Profile / 索引 / 走一步 / 存读档
node demo.mjs                      # 跑一遍演示链；任一步没 committed 就非零退出
```

> ⚠ **`--force` 会覆盖生成出来的文件**（世界 JSON、规则、索引、README 都在内）——它**不能**用来检查你的修改。
> 它先写盘再校验，作者的改动会被模板内容盖掉；只有确实要**重新生成**骨架时才用 `--force`（同样会覆盖）。

---

## 3. 存档与读档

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

## 4. 校验与发布

- 生成时自动跑：世界包结构校验 + Profile 校验 + 本目录冒烟测试；
- 冒烟测试覆盖：`createWorldState` → 走一步 → 存档 → 读档 → 版本一致；
- 发布前跑全量：`node --test tests/*.test.mjs`（仓库侧）+ `node src/audit.mjs`。

**已知边界**：这是最小骨架，没有内容、没有 NPC、没有物件；它只证明「结构能跑」。内容量、分级、边界与知识边界的成立与否，仍要作者自己写进 `lore/`、`prompts/`、`index/` 并用 conformance 证明。

# 旧版固定团队示例：运行一轮对话

这份示例供维护旧版作品的开发者使用。要在客户端游玩新版活世界，请看[开场与存档](user-guide-0.2/02-runtimes-overview.md)。

从一个场景、两个人、三件待办事开始。先读[值班室的作品文件](../packages/cooperative-rp-runtime/works/minimal-start/work.json)，看看许宁原本准备先做哪件事。第二步用固定示例观察她如何改计划，再校验你自己的作品。

## 第一步：只写最小集八组

保留字段名，按这八组填写；暂不加路线、日程、按钮或数值。

- `formatVersion/id/version/title`：作品的身份、版本与名字。
- `play.premise/playerEntityId`：玩家为什么来，能先做什么。
- `entities[].id/name/kind`：玩家、至少一位人物、开场地点。
- `characters[].id/profile/goals/initialState`：人物怎么做事、自己想做什么、眼下的 `locationId/condition`。
- `facts`：已经成立的事实及知情者，包括玩家私有记忆；暂时没有就写 `[]`。
- `principles`：什么算发生，什么仍须本人决定。
- `initial.time/locationId/present/summary`：何时、何地、谁在场，停在玩家能接话的局面。
- `narrative.style/viewpoint`：正文语气与视角；先用 `viewpoint: player`。

**边界：**八组是作者 JSON 的字段范围，不是模板的八块职责。`entities` 登记玩家与 NPC，`characters` 只写 NPC；玩家秘密写在 `visibility: restricted`、`knownBy: ["player"]` 的 `facts`，不塞进同场共享的 `initial.summary`。NPC 知道某条事实时，配套写 `knownFactIds`，与该事实 `knownBy` 对齐。**反例：**`movement` 路线、`schedule` 日程、UI 与数值机制不算最小集；模板示例含有的选配可以省略。

**写完先查：**每个引用都能在本作找到，私有事实只给知情者。下面的示例测试会逐项检查原始文件只有这八组字段。运行时补齐的空默认值不算作者新增声明。

## 第二步：看一次目标顺序的变化

用 Node.js 24 在源码根目录运行[值班室的离线测试](../packages/cooperative-rp-runtime/works/minimal-start/tests/minimal.test.mjs)：

```sh
node --test packages/cooperative-rp-runtime/works/minimal-start/tests/minimal.test.mjs
```

测试在内存里加载固定的 `minimal-start` 示例。玩家问“我们先核对登记，另外两件暂缓，可以吗？”，由确定性 Mock 返回许宁的答复。终端摘要中，`checkedGroups` 应为 8，`extraAuthorFields` 为空数组，`stateChange` 的首要目标从“先整理桌面”变为“先核对登记”。三件事仍未完成。可对照[开场、答复和提交后的目标](../packages/cooperative-rp-runtime/works/minimal-start/VERIFICATION.md)。

默认不写回放。要看完整记录，在运行测试前将环境变量 `MINIMAL_START_REPORT_ROOT` 指向一个已创建、可写的空目录。测试会在那里新建 `REPLAY.json` 和 `work.json`，不覆盖同名文件。前者的 `round.text` 是正文，`stateChange.before` 和 `stateChange.after` 是提交前后的目标。

**换成自己的作品。** 将骨架另存为源码根目录下的 `my-work.json`，改名字、目标和开场后，用[作品加载器](../packages/cooperative-rp-runtime/work.mjs)检查格式与引用：

```sh
node --input-type=module -e "import {loadWork} from './packages/cooperative-rp-runtime/work.mjs'; const work = await loadWork('./my-work.json'); console.log(work.id, work.title)"
```

这条命令只读文件，成功时打印作品 ID 和标题。它不要求你的作品只有八组字段，也不把许宁的回答用于新人物。要让新作品进入一轮对话，需由[宿主接入运行器](../packages/cooperative-rp-runtime/README.md#宿主接入接口)，提供适合该作的后端。

## 第三步：按题材加可选集

先问：去掉这项，玩家的哪个选择会无法成立？换场景才加路线，有本人计划才加日程，实际买物资才加交易，要查资料才加访问渠道。各项声明可对照[作品字段校验](../packages/cooperative-rp-runtime/work.mjs)。

**成功标准：**每项新增能力都能对应一个具体玩法，并在一回合中核对相应结果；人物说停能限制对应操作，买东西能核对扣款与库存。用不到的可选组保持省略；缺少声明时先记缺口，不自造字段。

**按玩法选例子：**[原生 JSON 模板](../packages/cooperative-rp-runtime/works/examples/work-template-v1.json)可以对照字段；[《深海维修站》](../packages/cooperative-rp-runtime/works/examples/program-starter/README.md)演示从中文稿到配方和按钮；[《榆街触觉地图工坊》](../packages/cooperative-rp-runtime/works/examples/author-consumption-0.3/README.md)演示如何让制作、拿起和放回指向同一件物品。后两例的交互需要宿主装配。

# 照《深海维修站》做一部带程序与UI的作品

玩家在面板选“保险组件”，程序扣两份零件、生成一份组件；许澄可以判断合用，也可以先不判断。正文显示实际过程，面板读回同一提交。玩家随后在正文里询问组件是否合适，也能更新这份组件的评价，不必再点一个“同步”按钮。

## 先改内容，再改确实需要程序处理的玩法

- [`content.md`](content.md)：已填好的四类中文稿。换作品名、人物、开场和规则，不用改运行核心。
- [`programs.mjs`](programs.mjs)：配方目录、初值、纯组装算法、本人具体评价与获准读面。只换组件和成本时改`catalog/initialParts`；换算法再改implementations。`observeReceipt`由接入方按本作实际视野确认见证人，不传时只让玩家知道，不自动解锁同伴回应。
- [`ui.mjs`](ui.mjs)：原UI动作SDK与中文显示字段。旧模板拿`variableState`，MVU风格读面拿`stat_data`；两者不写回账本。
- [`entry.mjs`](entry.mjs)：把以上接到原runtime。正式宿主提供backend、实例和UI资源挂载，不在作品中写凭据。

复刻的是这四件的职责和接法，不是深海题材。经营作品可以把配方换成排班规则，解谜作品可以换成机关状态；核心人物、现场合理演绎与原Team保持。规则若已由原`resources`、世界钟或移动机制管理，直接接原机制，不再在本程序建第二份。

## 1. 用现有中文工具导出内容

使用 Node.js 24，在源码根目录运行。`preview` 只打印预览；要写出 JSON 再运行 `export`，输出选一个不存在的文件：

```powershell
node packages/cooperative-rp-runtime/author-cards.mjs preview packages/cooperative-rp-runtime/works/examples/program-starter/content.md --id deepsea-repair --version 0.1.0
node packages/cooperative-rp-runtime/author-cards.mjs export packages/cooperative-rp-runtime/works/examples/program-starter/content.md ./deepsea-repair.json --id deepsea-repair --version 0.1.0
```

预览与导出只处理内容稿，不执行程序、安装UI或调用模型。`loadWork`仍读取导出的同一Work；程序在宿主静态准入后单独装配。

## 2. 宿主接同一运行器

```js
import { loadWork } from '../../../work.mjs';
import { createAssemblyWork } from './entry.mjs';
import { observeSharedOpening } from './opening-view.mjs';

const work = await loadWork(workFile);
const actorId = work.characters[0].id; // 本稿只有许澄；多人物作品明确选择观察者。
const game = createAssemblyWork({ work, backend, actorId, instanceId: 'deepsea-v1', dataRoot,
  observeReceipt: observeSharedOpening(work, actorId) });
```

`workFile/dataRoot`由宿主给绝对路径，`backend`沿现有准入连接或Mock。不要将普通`cli play --work`当作程序模块自动加载器；未提供workPrograms只运行内容。新规则使用新程序版本与实例，旧实例恢复时保原Work、能力及数据目录。

上面是**没有其他owner管理该实例**时的接法。已有fixed owner时，先用`createAssemblyPrograms`装配规则，把`work/workPrograms`放进它创建前的准确实例spec，由原owner创建唯一runtime；不要再调用`createAssemblyWork`另开一份。完整的两种互斥接法见[《榆街触觉地图工坊》0.3](../author-consumption-0.3/README.md#2-只选一种宿主装配方式)。

### 实见者也要有接法，不能写死“同伴看到了”

下面是**本示例已写清的开场共享制作台首行动**接法，使用配套的[`opening-view.mjs`](opening-view.mjs)。它只核尚未游玩且原共享开场/时点/两人位置与人物状态未改变的第一笔制作，后续轮次不沿用。不是所有作品“同地点就能看见”的规则：

```js
import { observeSharedOpening } from './opening-view.mjs';
```

换题材时也要写清当前动作的可观察范围，并改为该作品的实际实见判断。若未确定谁看见，就省略`observeReceipt`：组装仍能完成，程序只记玩家自己的结果，人物不会获待回应身份。后续真正观察或交流沿原场景/送达链处理；单纯知道同一地点ID、玩家没说“保密”，都不是实见依据。

纯程序结果不写固定工作台名，也不自动摆放、安装或收物。实际地点、物理移交和本人知情分别由作品现场及原行动链处理。后续实现新的实见判断要提升程序版本，不换旧档的投影规则。

## 3. 让按钮和正文用同一动作

```js
const before = await game.display.read(); // 0模型
const outcome = await game.client.act('assemble', { recipeId: 'fuse-kit' });
const turn = game.runtime.readConversation().find(row => row.requestId === outcome.requestId);
const after = await game.display.read();
// 原正文流显示turn.text；原模板显示after.variableState。
// outcome.version与after.version可关联当前提交；已有历史正文保原requestId，不改写过去。
```

按钮传recipeId，不传剩余零件或“已修好”。已提交正文从原对话取对应requestId，不拿最新一条猜关联，不另建操作日志让玩家复制到聊天。独立页面、正文内按钮都用该SDK；真实iframe transport沿原客户端认证和生命周期，不把宿主runtime对象暴露给HTML。

正文也接受自然输入：

```js
await game.runtime.submit({ text: '我用现有零件组装一份保险组件，先放在台上，请许澄自己看看是否合用。' });
```

主持按原意选择同一`assemble`。本人回应的`judgement`只在真实提案实际采用且正文验读通过后进入程序。她可以省略评价；后续交谈继续处理同一待回应，不重复扣料。不把`usable`当作已经收下、安装或批准运行。

UI丢ACK时用错误里的原requestId调用`game.client.recover(requestId)`，不重发。失败和取消后重新读已提交面板；界面不提前扣料。只展开或查看保持0模型。

### 需要制作后仍可放取的同一件组件时

给`createAssemblyWork`或`createAssemblyPrograms`显式传入`productIdentity:{id:'assembly-products',version:'1'}`，同时使用新的程序版本、Work版本和实例。模板会声明成功`assemble`的输出身份与`inventory`获准读面；实际现场仍须沿原裁决将产物接为同一普通object，制作回执不自动摆放、安装或赠予。

用`await game.client.read('inventory')`读取完整结果：`data`保原`parts/components/recipes`，选配的顶层`productRefs`给同件引用以及本人有权读取的物理观察。`current.sourceId/at`标明观察来源与时点，不保证世界最新。`game.display.read()`只把`data`投影到「剩余零件／已组装组件／配方」的`variableState/stat_data`，不会转发`productRefs`；要显示同件位置时用原raw read，不能假设旧显示正则已有该字段。

本例默认未选`productIdentity`，保原行为和`assemble`标题「组装维修组件」。[0.3入口](../author-consumption-0.3/README.md)示范显式选配，不覆盖旧作者0.1/0.2绑定。

## 4. 核对装配，再试玩与改版

先按第 1 节运行 `preview`，核对人物、开场和规则。导出的 JSON 只含作品内容。要核按钮，请在已有受信宿主里按第 2 节加载[入口](entry.mjs)，传入实际的 `workFile`、已准入的 `backend` 和独立可写的 `dataRoot`。示例代码的相对导入以本目录为基准。检查一次制作前后的库存、同轮正文和人物回应；关闭后用同一实例和原组合重开，再读一次库存。仅做内容预览无法验证这些结果。

原开发专测的范围是用 Mock 配合运行器、工具与 SQLite，检查按钮、正文回应和新进程恢复。公开源码不含该测试；真实模型、界面挂载和独立作者试用须分别验证。试用者应自行换题材、填写规则，操作一次按钮、输入一句自然语言，再改版并恢复旧版。

如果已有宿主要开放制作入口，可在原实例管理器启动时选择 `authorWorkshop:true`，参照[预览与发布](../../../../client/creator-panel/src/host/cooperative-author-workshop.mjs)接线。该入口默认关闭。带程序的作品要由宿主提供[同步程序解析与绑定核对](../../../../client/creator-panel/src/host/cooperative-author-programs.mjs)所需的 `resolveAuthorPrograms(work)`，不把程序或代码路径交给浏览器。作者确认预览后才发布；发布与冷启动都用原导出内容重建并核对同一绑定，缺程序或绑定漂移时须明确失败。纯内容作品可省解析器，固定实例沿用原配置，不另建实例管理器。

## 5. 只有完整条件都已确定的结算才选0模型

制作组件仍用上面的Team链，因为现场与本人判断不能由数字代替。另一种作品只有领取已解锁个人额度的按钮时，可照[`settlement.mjs`](settlement.mjs)改自己的纯程序附属件；它与制作组件样例是两种替换起点，不在同一实例偷偷装第二份程序状态。

```js
import { createRuntime } from '../../../runtime.mjs';
import { createWorkUiClient } from '../../../work-ui-client.mjs';
import { createQuotaPrograms } from './settlement.mjs';

const workPrograms = createQuotaPrograms({ programId: `${work.id}.quota`, playerId: work.play.playerEntityId });
const runtime = createRuntime({ work, workPrograms, backend, instanceId: 'quota-v1' });
const client = createWorkUiClient(runtime.createWorkSurface('quota-panel'));
const outcome = await client.act('quota.claim', {}); // 0模型，1原程序tool，1次提交
const turn = runtime.readConversation().find(row => row.requestId === outcome.requestId);
const frame = await client.read('quota'); // 0模型，与该提交同账
// 显示turn.text和frame.data；玩家无需复制日志。保存与recover沿原接口。
```

关键声明是`actions[].interaction:'program-only'`。程序核完整条件，`projectReceipt`只给玩家个人的实际增量或拒绝原因；不写NPC接受、不授NPC知情，不把未来任务写成完成。原UI SDK只发标题与参数，不允许夹自由行动或发话。改奖励数值和初值时提升版本；未加该声明仍走原Team，普通自然输入仍交主持。`agentCalls`可能包含`execution:'program'`，那是程序岗位执行，不是模型调用。

核对领取时，先读 `quota`，再执行一次 `quota.claim`，按返回的 `requestId` 对照正文和新额度。检查达到上限后是否拒绝，以及重查原请求会不会重复领取。这项核对只涉及程序结算，不证明真实人物的表现或页面已可用。

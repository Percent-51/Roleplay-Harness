# 《榆街触觉地图工坊》0.3｜把制作结果接成同一件物件

玩家拼一块「转角标记」，原程序从8份连接块扣3份，剩5份，并记录这一件节点。随后若玩家选择拿起、放到普通搁板或取回，现场裁决沿同一产物引用处理；不再扣料，也不按配方名另造一件。袁禾是否觉得合用、是否收下，仍由她本人及实际现场决定。

本入口是已有程序模板的显式同件产物选配。内容在[`work.json`](work.json)，配方和初值在[`catalog.json`](catalog.json)，静态装配在[`entry.mjs`](entry.mjs)；不复制runtime或模型连接。

## 1. 静态加载内容与程序

```js
import { loadTactileMapEntry } from './entry.mjs';

const { work, workPrograms } = loadTactileMapEntry();
```

`loadTactileMapEntry()`同步返回装配结果，不创建runtime、存储、UI或模型请求。它使用以下准确组合：

- Work：`yu-street-tactile-map@0.3.0`。
- program：`yu-street-tactile-map.assembly`，版本`yu-tactile-0.3.0`。
- 同件选配：`productIdentity:{id:'assembly-products',version:'1'}`。
- surface：`assembly-panel`；action：`assemble`；view：`inventory`。
- 初始连接块：8份；`corner-marker`「转角标记」成本3份，`crossing-marker`「路口标记」成本2份。

动作标题仍用模板默认的「组装维修组件」，不是另一个action。UI可按本作展示节点名称，但提交仍用准确的`recipeId`，不发送展示名或剩余量。

## 2. 只选一种宿主装配方式

**已有fixed owner就用A；没有其他owner管理该实例才用B。** 两种方式都需要受信宿主传入已准入`backend`、准确`instanceId`和绝对`dataRoot`。不扫描或接管用户存档，不在作品中写凭据。

### A. 在原fixed owner创建前加入实例spec

以下代码放在宿主原实例配置创建处；`instances`和模式沿该宿主既有配置：

```js
import { loadTactileMapEntry } from './entry.mjs';

const authorEntry = loadTactileMapEntry();
const authorSpec = {
  ...authorEntry,
  instanceId: approvedInstanceId,
  supportedModes: ['auto', 'low', 'medium', 'high'],
};
// 在原owner创建之前，将authorSpec加入该宿主准确的instances配置。
// 原createCooperativeInstanceOwner({dataRoot, backend, instances, ...原选项})
// 会创建唯一runtime，并从workPrograms.binding声明assembly-panel。
```

A 是已有 `createCooperativeInstanceOwner` 的宿主接法，公开源码不含这个实例管理器。将 `work` 和 `workPrograms` 作为同一组合交给原实例配置，保留原运行选项。UI 只接收该宿主交出的准确绑定并使用原客户端传输接口，不能拿到运行器对象。没有该管理器、也没有其他宿主管理此实例时，可按 B 使用[持久运行器](../../../runtime.mjs)。

owner已经创建时，不能用`openTactileMapWork()`或再建owner补程序。新能力按新版本、新实例接入，由宿主在下一次获准启动时加入配置；旧实例继续使用旧组合。

### B. 无现成owner时由受信宿主创建persistent runtime

```js
import { createPersistentRuntime } from '../../../runtime.mjs';
import { loadTactileMapEntry } from './entry.mjs';

const entry = loadTactileMapEntry();
const runtime = createPersistentRuntime({
  ...entry,
  backend,
  instanceId: approvedInstanceId,
  dataRoot,
});
// 生命周期归该宿主；退出时await runtime.close()。
// requestState/groundPlayerActions/requireGroundedSpeech按该宿主既有配置传入。
```

这条路径会建立原持久存储。只加载静态入口时不要运行它；实际试玩与写盘需宿主授权。配套`openTactileMapWork({backend,instanceId,dataRoot})`也会创建runtime，只适用于这类无现成owner的接入，不是给已有实例加面板的函数。

## 3. UI读原账，动作与正文走原请求

受信宿主可用原surface建立客户端；真实iframe则使用客户端已有的认证transport和资源挂载，不执行下面的宿主对象代码：

```js
import { createWorkUiClient } from '../../../work-ui-client.mjs';

const client = createWorkUiClient(runtime.createWorkSurface('assembly-panel'));
const before = await client.read('inventory'); // 0模型
// 显示before.data.parts/components/recipes。
// 需要同件及本人可读物理观察时，另外显示before.productRefs。
```

`read`返回原binding、snapshot版本和两个不同用途的面：

- `data:{parts,components,recipes}`：原程序库存和评价。空闲读取不改变数值。
- 可选顶层`productRefs`：每件的`ref/name/sourceId`，实际绑定物件后可有`entityId`及本人可读的`current:{locationId,condition,sourceId,at}`。`ref`包含`programId/programVersion/operationId/outputId`，同配方的两次制作仍是两件。

`current`是本人有权读取的观察快照，不保证世界最新。制造知情并不授权读取NPC后来私移的新位置；UI保留来源和时点，不用正文正则猜位置。传统`createWorkUiReadProjection`及模板`display.read()`只映射`data`，不会把顶层`productRefs`转成`variableState/stat_data`。

**获准试玩时**，按钮提交同一个原动作：

```js
const outcome = await client.act('assemble', { recipeId: 'corner-marker' });
const turn = runtime.readConversation().find(row => row.requestId === outcome.requestId);
const after = await client.read('inventory');
// 原正文流显示turn.text；面板显示after.data及获准的after.productRefs。
```

该制作动作仍走原Team，不是纯结算0模型按钮。成功提交后的连接块应为5份，组件目录新增一份「转角标记」。实际摆放、安装、赠予与本人评价分别核实，不由按钮成功代签。正文可继续说「先放在搁板上，袁禾你自己看看哪里容易摸混」，主持沿同一件物件处理；不要重发制作动作，也不让玩家复制操作日志。

UI丢ACK时保留错误中的原`requestId`，调用`client.recover(requestId)`查询原结果，不重发。失败或取消后重读已提交面板，UI不提前扣料。`observeReceipt`只覆盖本稿未变化的共享开场首笔制作；后续实见或告知按实际现场处理，不因两人地点ID相同自动授知。

## 4. 换题材与恢复旧版

可从[四类中文稿示例](../program-starter/content.md)起草，再按[预览与导出步骤](../program-starter/README.md)生成新 Work。换题材还要在新作品的程序装配里更换配方、初值和实见判断。复用的是职责与接口，不是榆街地名、袁禾的判断或云养数值。

改变内容或程序时明确提升对应版本，并为新组合开新实例。冷续保留同版Work、program、`instanceId`和`dataRoot`，原owner路径仍由原owner恢复；不把0.3接到作者0.1/0.2旧binding上，也不自动迁绑旧存档。原未选`productIdentity`的程序继续使用原合同。

要追踪一件物品的去向，可对照[程序产物的身份](../../../program-product-identity.mjs)、[场景中的有限物资](../../../scene-supplies.mjs)与[人物向玩家交付批次](../../../npc-batch-handoff.mjs)。物品身份、谁亲眼见过、实际交给谁是三个问题；能装配示例不能证明某次交付已经发生。

### 工坊发布由原owner接入，不替代静态入口

已有宿主可在原实例管理器启动时选择 `authorWorkshop:true`。参照[工坊预览与确认](../../../../client/creator-panel/src/host/cooperative-author-workshop.mjs)和[程序绑定检查](../../../../client/creator-panel/src/host/cooperative-author-programs.mjs)，为带程序的准确 Work 提供可信、同步的 `resolveAuthorPrograms(work)`。预览保存该稿独立的 `binding`，发布和冷启动时须从同一份完整的 `exportText` 重建并核对绑定。程序缺失时不能改用纯内容版。只含 Work 的作品可省略解析器；固定实例仍用原配置。

登记本例必须匹配准确0.3完整Work及其人物、共享开场和配方配置，不能只看到`work.id`或版本就返回`loadTactileMapEntry().workPrograms`。中文compiler按实际稿件编译，不会凭`yu-street-tactile-map`自动补回本目录`work.json`的全部内容；为新题材或新版本登记时，用实际导出的Work装配并核相应程序。不覆盖已作为固定作品保留的同名Work，也不把0.3程序绑到旧内容上。

工坊默认关闭，当前clean宿主尚未启用；独立作者实机旅程仍待验证。上述配置归可信宿主，不是浏览器字段，不据源码存在认定桌面作者流程已可用。

作者试用仍需由未参与模板实现的人换题材，实际制作、自然交谈、改一版，并恢复旧版。页面加载或维护者接法检查不能替代这段旅程。

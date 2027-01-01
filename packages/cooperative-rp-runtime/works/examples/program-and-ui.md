# 给作品加程序和UI：程序算准，人物自己判断

在一个营地作品里，玩家可以点面板“组装一份应急包”，也可以在正文里提出同一动作。程序按现有物料扣两份材料、添加一份应急包；人物判断是否接过、是否愿意同行，正文自然反馈。作者无需预写每一步生活细节。

## 一份能力声明，多种界面

下面定义纯程序动作和窄读面。`title`用于UI动作的玩家请求；`description`说明模型何时使用。Schema的类型/对象/数组与`enum`有实际校验，其他约束暂不支持，声明时会拒绝。

```js
import { createWorkPrograms } from '../../work-programs.mjs';
import { createCooperativeWorkPrograms } from '../../cooperative-work-programs.mjs';

const programs = createWorkPrograms({
  id: 'camp-crafting', version: '1',
  actions: [{
    id: 'assemble-kit', title: '组装一份应急包',
    description: '仅用当前材料组装应急包，不替人物接收，不改变位置或世界时间。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  }],
  views: [{ id: 'inventory' }],
  implementations: {
    actions: {
      'assemble-kit'(state) {
        if (state.parts < 2) return {
          status: 'rejected', code: 'PARTS_SHORT', result: { assembled: false },
        };
        return {
          status: 'candidate',
          state: { ...state, parts: state.parts - 2, kits: state.kits + 1 },
          result: { assembled: true, partsUsed: 2 },
        };
      },
    },
    views: { inventory: state => ({ parts: state.parts, kits: state.kits }) },
  },
});

const workPrograms = createCooperativeWorkPrograms({
  programs, initialState: { parts: 4, kits: 0 },
  surfaces: [{ id: 'supplies-panel', actions: ['assemble-kit'], views: ['inventory'] }],
  roleViews: { host: ['inventory'] },
  projectReceipt: (receipt, context) => [{
    text: receipt.status === 'rejected'
      ? '当前材料不足，应急包没有组装。'
      : '你用两份材料组装了一份应急包，还没有把它交给别人。',
    entityIds: [context.world.work.play.playerEntityId],
    knownBy: [context.world.work.play.playerEntityId], readerVisible: true,
  }],
});
```

`projectReceipt`是受信作者实现：它把实际结果投到原Materials，明确谁看到了什么。示例只让玩家知道，不能因为同处一个营地就把结果送给全体人物。人物的秘密仍在自己的获准读面；库存投影不等于人物自动看过玩家面板。

只投影这次程序实际执行的事。物品说明、配方用途和任务文案保留作素材，不直接拼入事件；例如应急包的说明写“可供同伴疗伤”，组装回执也不能写成同伴已经受伤、使用或获救。后续行为由玩家选择、人物回应和当前现场决定。

## 接原运行器，不自己保存

```js
import { createRuntime } from '../../runtime.mjs';
import { createWorkUiClient } from '../../work-ui-client.mjs';

const runtime = createRuntime({ work, backend, workPrograms });
const surface = runtime.createWorkSurface('supplies-panel');
const ui = createWorkUiClient(surface);

const before = await ui.read('inventory'); // 不调用模型
const outcome = await ui.act('assemble-kit', {});
const after = await ui.read('inventory');
```

`work`是原原生JSON作品，`backend`是既有模型连接或Mock。持久化时将同一 `workPrograms`交给 `createPersistentRuntime`，不另加世界数据库。宿主使用原program岗位调用工具，计算候选；结果、人物回应及正文经过原协作与独立验读后只有一次提交。失败/取消时数字和正文都不提交。

UI不先减材料，不传“我已成功”或新状态。收到 `WORK_UI_ACK_UNKNOWN`时用错误里的原requestId调用 `ui.recover(requestId)`，不要重发；查询为unknown仍保原操作。`surface`是受信宿主的本地transport，跨iframe传输需由原客户端认证、绑定和资源生命周期承接，不能直接把宿主对象交给任意HTML。

同一个runtime也接受自然输入：

```js
await runtime.submit({ text: '我用现有材料组装一份应急包，先不交给别人。' });
```

原主持按玩家原意选择同一 `assemble-kit`；程序只算精确部分，后续人物仍可拒绝接收，不把资源增减等同于关系变化。

需要让本人回应影响程序数据时，沿[程序回应示例](program-response.md)增加可选responses。程序只在本人提案实际采用后结算，不从整体stance猜具体礼物态度；UI选择、正文后续交谈和面板读回沿同一状态。

## 原来的UI Template或MVU风格前端也可以读同一份数

不必重写已有HTML/CSS。用只读映射保留显示字段名，让原模板拿`variableState`、MVU风格前端拿`stat_data`；两者来自同一次已提交读面：

```js
import { createWorkUiReadProjection } from '../../work-ui-read-projection.mjs';

const display = createWorkUiReadProjection({
  client: ui, viewId: 'inventory',
  project: data => ({ 材料: data.parts, 应急包: data.kits }),
});
const frame = await display.read(); // 0模型，保提交version和实例binding
// 原模板渲染器取frame.variableState；原前端变量读取适配器取frame.stat_data。
```

这不是完整`Mvu`运行时，不提供原MVU的任意消息历史或变量写方法。按钮仍用上面的`ui.act`，不要从正文状态块重算材料或直接写`stat_data`当世界结果。显示正则继续负责排版/插入面板；缺状态块不丢当前程序值。历史消息状态栏要绑定历史提交，不能用最新值改写过去。

## 当前能做什么，下一步接什么

本增量已在实际cooperative/SQLite中验证两种不同程序作品：UI礼物和自然语言机关，角色读面、唯一提交、失败/取消、重放、丢ACK及另进程冷续。新轮初始支持一个纯程序动作。真正推进世界时钟、移动、先取人物同意或探索现场的复合动作仍走原人物/裁决链。

作品有轮回时，在上面的`createCooperativeWorkPrograms`配置中显式加生命周期。例如背包每世重置，但作者允许已经解锁的配方跨世保留：

```js
lifecycle: {
  id: 'camp-cycle', version: '1',
  onRebirth({ state, initialState }) {
    return { ...initialState, unlockedRecipes: state.unlockedRecipes };
  },
},
```

这个例子要求程序初值本来就有`unlockedRecipes`。它是宿主准入的同步纯函数，入参只读；失败保原死档。原`/rebirth`仍一次提交开场与程序值，不调用模型。旧operationId继续去重，旧世人物的待回应不带到新世。作品自行决定保留项，不默认所有关系、财富或App数据都重置或都保留；改规则升生命周期版本、新开实例。未声明生命周期的程序/轮回组合仍明确拒绝。

界面可以是手机、背包、地图、经营表、机关面板或正文按钮，不需要复制运行器；翻页、缩放和展开留在UI。真实页面挂载、第三方作品程序准入与产品发布仍由相应宿主能力承接。专用工坊本阶段暂缓。

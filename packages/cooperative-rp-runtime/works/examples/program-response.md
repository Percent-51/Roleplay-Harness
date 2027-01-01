# UI提出行动，正文里的本人回应再回到程序

在营地作品中，玩家从库存面板组装应急包；阿岚实际看见后，判断配置是否合适。程序记录已经采用的评估次数和结果，面板读回；“配置合适”不表示她已拿走应急包或答应同行。

沿`program-and-ui.md`的组装动作，增加一个可选回应，不另写变量模型：

```js
const programs = createWorkPrograms({
  id: 'camp-crafting', version: '2',
  actions: [{
    id: 'assemble-kit', title: '组装一份应急包',
    description: '用当前材料组装，不替人物接收。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  }],
  responses: [{
    id: 'kit-assessment', actionIds: ['assemble-kit'],
    description: '只判断本人看见的应急包配置是否适用；未定可省略，不替身体取走。',
    inputSchema: {
      type: 'object', properties: { suitable: { type: 'boolean' } },
      required: ['suitable'], additionalProperties: false,
    },
  }],
  views: [{ id: 'inventory' }],
  implementations: {
    actions: {
      'assemble-kit': state => state.parts < 2
        ? { status: 'rejected', code: 'PARTS_SHORT', result: { assembled: false } }
        : { status: 'candidate', state: { ...state, parts: state.parts - 2, kits: state.kits + 1 },
            result: { assembled: true } },
    },
    responses: {
      'kit-assessment': (state, args) => ({
        status: 'candidate',
        state: { ...state, adoptedAssessments: state.adoptedAssessments + 1, lastAssessment: args.suitable },
        result: { suitable: args.suitable },
      }),
    },
    views: { inventory: state => ({ parts: state.parts, kits: state.kits,
      adoptedAssessments: state.adoptedAssessments, lastAssessment: state.lastAssessment }) },
  },
});
```

主持使用`assemble-kit`，回应`kit-assessment`只给声明的本人，不作为UI按钮开放。在受信宿主组合里加入：

```js
const workPrograms = createCooperativeWorkPrograms({
  programs,
  initialState: { parts: 4, kits: 0, adoptedAssessments: 0, lastAssessment: null },
  surfaces: [{ id: 'supplies-panel', actions: ['assemble-kit'], views: ['inventory'] }],
  actorResponses: { aran: ['kit-assessment'] },
  projectReceipt: (receipt, context) => [{
    text: receipt.status === 'rejected'
      ? '材料不足，未组装应急包。'
      : '你组装了一份应急包，阿岚看到了它，还没有取走。',
    entityIds: receipt.status === 'rejected' ? ['player'] : ['player', 'aran'],
    knownBy: receipt.status === 'rejected' ? ['player'] : ['player', 'aran'], readerVisible: true,
  }],
});
```

`aran`和`player`须是该作品的真实实体ID；应急包确实在本人可见现场时才这样投影。这里的组装和评估都不改变世界时间、位置或物品归属；这些真实动作沿原裁决和来源处理。

人物收到自己的待回应身份及操作来源，可在原proposal附`workProgramResponses`，不填评估次数。程序只在这份人物提案实际采用并通过正文验读后计数。省略回应会保待回应，可以下一轮正常交谈时继续；未发表、被取代、生成失败或取消不会加次数，同一回应不能重复结算。

UI仍按原`read/act/recover`接口使用。组装后的正文、后续本人判断和面板数据同源，不需要玩家把按钮结果复制到聊天里，或让AI再从正文提取一份计数。持久化时将同一新版`workPrograms`交给原`createPersistentRuntime`；版本2使用新实例，不静默改旧档。

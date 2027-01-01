# 作品声明关系，运行时只结算语义增量

玩家尊重或越过人物边界时，人物仍按自己的性格回应。需要可查的关系值，作品再声明 `relations`；没有声明的作品沿原演绎、调用、保存和界面行为运行，不自动生成好感度。

```json
{
  "relations": {
    "keys": [
      {"id":"chengwan-trust","label":"程晚对你的信任","actorId":"chengwan","targetId":"player","min":-100,"max":100,"initial":0}
    ],
    "rules": [
      {"target":"chengwan-trust","source":"respect","delta":8,"meaning":"玩家尊重她已经表达的边界，不替她作安排"},
      {"target":"chengwan-trust","source":"violation","delta":-12,"meaning":"玩家无视她已经表达的边界，强迫她接受代安排"}
    ]
  }
}
```

`actorId` 是关系的持有人，必须是作品 NPC；`targetId` 是关系指向的已声明人物。键、标签、有限值域、初值和规则含义由作者定义。声明不会改人物性格、投递权限、承诺或作品程序状态。关系数据是公开读面；不要用它存未公开的秘密。

## AI 提交事件，代码拥有最终数值

人物本人或裁决岗位可以在原 JSON 回复的顶层（或原 `outcome` 层）附上：

```json
{"relationEvents":[{"target":"chengwan-trust","source":"respect"}]}
```

人物只能提交自己持有的关系键；裁决可以提交本作已声明关系。主持、正文、终审和收口不能记账。原多任务协作只采用实际发表/采用任务的关系事件，废弃提案不记账；每个岗位任务的修复回复替换它自己的事件候选。同一 `target/source` 每轮至多结算一次，不因查询或完整重写重复加分。不同语义按事件顺序累加并夹取到值域，下一轮从已提交账本继续，不从历史态度文本全量重算。

声明了 `relations` 的作品，人物最终回复的完整 JSON 输出示例包含 `relationEvents` 数组。本轮玩家话语符合某条 `rules.meaning` 时必须填入对应 `target/source`；没有匹配事件时填 `[]`，不得省略。只判断本轮新发生的话语，不重记旧历史；接受、拒绝、好听或难听本身不是关系事件。原多任务人物回复示例：

```json
{"kind":"proposal","stance":"accept","intention":"玩家尊重已表达的自主安排边界","speech":[{"text":"好，我按自己的安排来。","recipients":["player"]}],"attempts":[],"goals":["先安静休息"],"relationEvents":[{"target":"chengwan-trust","source":"respect"}]}
```

原分档人物 `response` 同样使用 `{"kind":"response","text":"本人实际回答","relationEvents":[]}`。这只是 opt-in 人物提示的输出契约，不新增缺字段校验、补交调用或拒回合；未声明关系的作品不改变原 JSON 示例或自然文本回复方式。查询仍按原查询格式返回，不附关系事件。

`relationEvents[].target` 必须取已声明关系键的 `relations.keys[].id`，不是 `player`、人物 ID、关系键的 `targetId` 或无关对象；`source` 取相应规则的语义来源。人物提示中的具体 JSON 事件示例使用本人实际可提交的规则值，不硬编码作品名称或关系键。比如本次《四点以后》测试副本的键是 `trust`，两条独立示例为 `{"relationEvents":[{"target":"trust","source":"respect"}]}` 和 `{"relationEvents":[{"target":"trust","source":"violation"}]}`；按本轮 `meaning` 选择匹配事件，不把示例全选，也不把该事件片段代替完整人物回复。

模型不能提交 `delta`、`value`、`relations`、`relationValues` 或 `relationLedger`。关系值和收据由原提交入口保存；失败、取消不落账，原 `requestId` 重放不再结算。未声明的键或语义记录为 `unmodeled`，关系不变，剧情继续；没有事件也正常演绎，不要求补齐关系模型。

事件分类由模型按作者的 `meaning` 判断，代码负责规则、增量、值域和记账。Mock 可证明结算链正确，真实模型的分类质量需要真实游玩证据。

## 从原读面取值并订阅

`runtime.read().relations` 返回 `{keys, receipts}`：`keys` 包含声明与当前 `value`，`receipts` 包含逐次已提交的 `requestId/time/cycle/target/source/delta/before/after/appliedDelta`。冷开沿原 SQLite 保存面读取；`readPersistentPlayerHead()` 也返回该公开数据，不调用模型。

原 `readVisualUi({scope})` 的 `snapshot.values.relations` 和 `subscriptionFrame.state.relations` 使用同一已提交账本，作者模板可绑定 `{{relations.keys.0.value}}`。启用了 `turnResonance` 的作品，其正文 `promptContextDelta` 和界面 `surfacePatch` 同样携带该结算值；没有启用的作品不被迫启用它。

宿主沿原 `onEvent` 订阅 `cooperative.relations.committed`：事件携带 `instanceId/requestId/version/replayed/relations`。它在原提交完成后发出，UI 按 `version` 刷新；重放通知沿用原回执版本，不能把通知当成又一次增量。未声明作品不发关系事件。

```js
const runtime = createRuntime({ work, backend, onEvent(event) {
  if (event.type === 'cooperative.relations.committed') {
    updateRelations(event.version, event.relations);
  }
}});
updateRelations(null, runtime.read().relations); // 初次显示或冷开
```

修改已绑定作品的关系声明属于作品内容变化，须使用新版本/新实例；不把新声明静默灌进旧存档。作品显式 `rebuildHardState` 的转世操作重建关系初值，沿原世次边界处理。

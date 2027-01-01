# 零扣费定位：为什么这条设定没进首包

这是后端只读检查流程，不是已授予工坊模型的工具。宿主能调用 agent-tavern-runtime/dry-run-inspector.mjs 时，用同一存档的已解析参数执行：

```js
const preview = await inspectDryRun({
  pack: store.pack, session: store.read(id), input,
  contextWindow, writerMaxTokens,
  memorySnapshot: memory.snapshotSaved([id]), memoryContext
});
```

启用记忆时，memoryContext 须是宿主按本档视角解析的上下文。无记忆时同时省略两个记忆参数。正式链使用的预设、设定策略、历史折叠等选项必须保持一致。不要传活的模型、工具或引擎对象。

1. 在 worldbook.hits 按 id 查实际到达的条目，用 order、messageIndex、placement 回到 messages 核对原文。currentScore、sceneScore 可能为空，不代表零分。
2. worldbook.deferred 含推迟或未注入的项，结合 disposition、reason、estimatedTokens 和 budget 判断原因。选中后模板渲染为空等情况看 notDelivered。完全找不到时再查知情范围、关键词和历史。
3. 固定存档，只换两句试跑输入，比较首包和 staticPrefixBytes。后者是稳定前缀的字节切点，不是供应商命中率。干跑不执行后续工具、不生成正文，不能证明模型一定采用设定。

遇 SETTLEMENT_NOT_COMMITTED 先等结算，SETTLEMENT_ARCHIVE_PENDING 先补归档，AT_DRY_RUN_BINDING 先核对参数。没有宿主端口时只提供复现输入，不编造诊断。

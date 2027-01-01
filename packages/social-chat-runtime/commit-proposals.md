# 自由表述按作品声明落账

玩家可以直接说“给了一瓶水”或“花了 3 枚钱”。作品声明 `commitProposals` 后，引擎先保存玩家原话，再用一次可 Mock 的提取调用，把原话对应到作者选定的既有账本键；提交和回读完成后，人物才接话。输入无需使用命令或 JSON。

## 作品选定可落账的键

```js
commitProposals: {
  variables: [
    { key: 'water', category: 'item', description: '玩家持有的瓶装水数量；送出减少' },
    { key: 'coins', category: 'money', description: '玩家的钱币余额；花费减少' },
    { key: 'parcelStatus', category: 'message', description: '包裹消息状态' },
  ],
  relationships: [
    { characterId: 'friend', targetId: 'player', metrics: ['affinity', 'trust'] },
  ],
  messageStatus: ['recalled'],
}
```

`variables` 引用 `variableDefs` 中有初值的键；金钱、物品必须是 `number`，消息状态可用已有 `string/boolean/number`。倒计时仍由时钟负责，不可选入。关系项引用作者 `initialRelationships` 已建模的有向关系，只选 `affinity/trust`，不新建关系。`messageStatus` 仅支持撤回玩家自己在当前房间的既有消息，不修改他人的消息、禁言或踢人。

缺省或 `commitProposals: false` 不启用：不增调用、不增加状态或返回字段、不改人物提示词；原有作品的模型提议链继续按原契约运行。声明对象可为空，此时只记原话，不调用提取模型。

## 输入不是审核对象

提取模型返回 `proposals`，每项以原话中逐字存在的 `evidence` 定位依据：

```js
{ proposals: [
  { kind: 'variable', key: 'water', op: 'delta', value: -1, evidence: '给了一瓶水' },
  { kind: 'variable', key: 'coins', op: 'delta', value: -3, evidence: '花了 3 枚钱' },
], narrative: ['给朋友讲了个笑话'] }
```

关系用 `{kind:'relationship',characterId,targetId,metric,op:'delta'|'set',value,evidence}`；撤回用 `{kind:'message',messageId,field:'recalled',op:'set',value:true,evidence}`。增减按现有值计算，绝对数值用 `set`，变量范围与关系范围沿用 store 的实际钳制结果；关系每项单次增量限 ±20，使关系账本与既有有向立场同步。提取提示词区分已发生、打算、假设、否定和他人转述；代码只检查键、类型、来源和权限，不做语义审核，也不拦玩家原话。

未建模、错误形状、重复提议或无法落账的片段只登记为来源明确的 `story_diary`（“玩家表述：…”），不创建权威变量，不把转述认证成事实。有效键与未建模片段可以同轮共存。每句输入只轻登记一次逐字原话，因此即使模型漏报未建模片段，也保留经历；登记受当前房间和原消息可见范围限制，不公开私聊。

启用作品由这条输入提取链独占关系/变量提议提交；人物回复中的旧 `variableProposal/relationshipDelta` 不再重复落账，保留为本轮可核对的叙事诊断。人物仍自然接话，其他已存在的消息动作与记忆链不受这项声明控制。

## 四段证据与回读

每次玩家输入在返回值 `commitProposalReceipt` 和同一会话的 `eventLog`（`player_commit_proposals`）中记录：

1. `input`：原消息 ID、房间、玩家、逐字原话。
2. `decisions`：提取建议、目标键、提交或轻登记原因。
3. `commits`：实际写入键、`before/requested/after`，包括钳制后的结果。
4. `readback`：从提交后状态再读的实际值。

同一原消息最多提交一次。回执和轻登记沿用现有会话保存/冷读，不另建账本。人物提示词只补本房间、本人能看见来源的回执摘要，包含提交后的读值，不泄漏别人的私聊。

`deps.commitProposalClient` 可替换提取依赖，缺省使用现有 `modelClient`；`deps.modelClient` 仍负责自然回复。提取失败不回滚已发送原话、不拒回合，回执 `status:'extraction_failed'` 保留原始错误并轻登记原话，人物回复继续走原模型边界；自然回复模型自身的网络/取消错误仍按既有契约返回。

## 本次验收范围

`commit-proposals.test.mjs` 使用可回放 Mock，覆盖口语送水、花钱、关系/消息状态、未建模与混合输入、失败恢复、私聊隔离、冷读回执及缺省字节回归。真实模型需单独有界票，使用已授权供应商和次数；本次不调用真实供应商。

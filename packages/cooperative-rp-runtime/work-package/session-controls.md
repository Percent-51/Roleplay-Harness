# LW 会话控制：演员通道与隐藏楼层

这两项都是存档分支的选择，不写进公开作品。`createLwPackageHostAdapter` 的 `snapshot()` 提供当前 `branchId` 和 `revision`。操作时原样带回，等待场记结束后再提交；冲突时重新读取，不自动覆盖。

## 让一名演员用独立模型

创建宿主适配器时传 `actorModelChannels: [{ id, providerId, model, backend }]`。每个 `backend.call` 是已授权、固定供应商和模型的独立通道，可由 `createDesktopTeamBackendAdapter` 绑定专用 transport。默认演员继续用原团队 backend；混模时请让默认 backend 通过 `resolveModelSelection('actor', actorId)` 或 `modelSelection` 标明实际模型。解析器只查本地授权，返回 `{ provider, model }`；发送端使用同一绑定，不再按岗位重新选模。不得把密钥、连接对象或执行函数交给作品。

```js
const { branchId, revision } = host.snapshot();
await host.setActorModelOverrides({ branchId, expectedRevision: revision,
  actorModelOverrides: { ferry: 'local-actor' } });
```

`host.getActorModelOverrides()` 返回当前分支的角色到通道 ID 映射。写入为整表替换，`{}` 恢复默认。SQLite 固定保存通道 ID 与供应商、模型身份；冷开须重新提供注册表。重名、未登记或同 ID 换模型均拒绝，不回退。`callContext.actorId/model/providerId` 用于请求检查；独立通道另带 `channelId`。主笔、编排、裁判与场记仍使用团队 backend。

固定角色和本分支已建档的动态人物可选。回到动态人物出场之前的分叉不继承该人物的通道。宿主要在重开时自动进入上次激活的分叉，请沿用 `requireFullChronicler: true`。两种写操作均返回 `{ branchId, revision, changed }`，重复设置不递增。`TURN_BUSY` 等待当前回合完成或恢复，`REVISION_CONFLICT` / `LW_BRANCH_MISMATCH` 刷新后重新确认；`LW_ACTOR_UNKNOWN` / `LW_MODEL_INVALID` / `LW_MODEL_UNKNOWN` / `LW_MODEL_CONFLICT` 请核对当前人物与通道注册表。

## 仅从模型上下文隐藏整楼

```js
const { branchId, revision } = host.snapshot();
await host.setTurnHiddenFromContext({ branchId, expectedRevision: revision,
  turnNumber: 2, hiddenFromContext: true });
```

`false` 恢复。楼号从 1 起，可另传 `turnId` 校验身份。隐藏覆盖该楼输入及回复；不删除正文，不回滚时间、物品、角色认知或已成立约定。阅读消息保留 `hiddenFromContext: true`。模型历史、查楼、见闻、场记检索与滑窗摘要排除隐藏来源。旧长期印象没有逐句来源，存在隐藏楼时暂停提供和合并这类混合摘要，全部恢复后可重新使用。已落账约定的履约依据、后续可见楼中的转述仍然有效。重写或重跑隐藏楼场记返回 `LW_TURN_HIDDEN`，须先恢复。

成书时用 `host.readStoryMessages()` 取得完整分支而非界面近 200 楼；`exportStoryBook({ messages }, { format, skipHidden: true })` 在分章前跳过隐藏楼。默认 `false`，与阅读历史一致。已分章的成书须从消息重新生成才能改变筛选。

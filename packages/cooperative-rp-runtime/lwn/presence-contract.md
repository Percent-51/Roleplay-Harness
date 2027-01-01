# 固定人物在同一房间离开与返场

projectPresence({work, store, branch, inputText, text, sources}) 返回 {nextState, sources}。默认 p2b2r2 已接入这份当楼投影。branch 是本支提交前的真实快照，text 是当前已完成的正文，sources 为按实际表演顺序排列的本轮来源。生成方每完成一段可用原快照和累计来源重算，用 nextState.present 安排后续接戏；提交前仍从同一快照重算。输出的来源可再次重投，不把一次投影的 nextState 当成下次起点。

## 谁能改变在场

只有受信上游确认固定人物本人已实际完成移动后，才能在该人物自己的 story / performance 原段标 transition:'leave' 或 'return'。原段必须非空、公开，原授权必须覆盖本人和当时所有在场固定人物。人物仅说打算走、拒绝、未决、沉默时不标；本模块不从文字判断意图，也不能替上游证明是谁完成表演。玩家、公共叙述、临时人物、私语、局部可见、重复移动、已离场者冒充在场表演、无效出处都会拒绝整份候选。每人每楼最多一次移动，返场必须有此前已提交的离场依据。

离场者签收本人离场段，段尾从 present 移除，locationId 置为 null，移除 localPoint。其 actors[id].lwnDeparture 仅存 {turnNumber, sourceIndex, locationId, localPoint}，无局部点时以 null 表示。返场前按当前分支读取该楼来源和楼后快照，核作品修订、未隐藏、原文、本人、位置和离场记录。分叉沿用本支复制过来的楼号，不追读父支。原房间或局部点改变就不能借此返场。本人只从自己的返场段起重新签收，段尾加入 present、恢复位置并移除离场记录。

## 收件与落盘边界

角色收件只缩小到该段实际在场者，不新增未获准者；返场段必须已明确把本人列为收件人。按原段分别保留隐私标记、顺序和已有 guest: 临时人物授权，不把后来在场名单覆盖到此前的收件人。原始玩家输入沿用已完成的分段与授权，不重复分词或推断玩家移动。无关状态不改，投影不写库；只在返场时查对应的单楼证据。

接入方负责在送模前按每段实际受众投影，不把房内经历传给场外候选。提交沿用本仓 AGPL-3.0 的 lwn/experience.mjs、team-engine/store.mjs：校验提交版本、请求身份与幂等性，给输入来源补 original，将实际 sources 写入 trace.lwn.sources 并交 witnessRows。若有公开原段，另在 actorResponses 末尾附 public 检索投影，与 nextState 一起交给 commitForegroundTurn。public 不是实际人物收件人，不加入 present 或原段 receivers，也不参与人物决策。此片不处理并发后台合并、跨地点追踪、首遇授权、模型调用或长期自主行动。

# 本人决定离开与返场

## b16 · 私下离开与本人返场

contact-read 确认 left 后复用 leave 边：public 为 false，receivers 只有本人，destinationId 为 null，不带 leading、afterExit 或去向。本人保留私段与私答，移出 present，此后不签收原地消息。旁人、公共现场和索引不获私答。复核时只接受本支同楼同地、末段确实只交给本人、本人私答及签收、离场快照相符的来源；不得作为其他人的见证。跨越缺席期仍以本人真实离返场签收为准。

玩家静候复用 return-opportunity。本人只见离场截止时的亲历、原有材料与自己的外出私记，不见等候输入或屋内后话。只能公开 come_back 或 silence 留在外面，均可按原规则更新 experience。发包前后和落楼前复核分支、离场凭据及已用来源，取消或失效时整楼撤销。

默认 p2b2r2 已由 compose 接入。ctx = {work, store, branch, inputText, text, sources, actorId}。branch 为本支提交前的真实快照；text 与 sources 是本轮目前为止已经核定的完整正文及有序原段，不含本次待处理的表演。调用者负责绑定实际模型调用的身份，同一次调用前后不能替换人物、受众或前文。

## 当前表演中离开

固定人物只按累计原段投影后的在场名单签收，旧名单不能把刚离开的人重新加回。追加的临时受众必须已在本轮与表演者共同签收至少一段公开原文；仅有临时 ID、上轮见过、私段签收或调用方附加名单均不够。临时人物的首次授权或重逢仍由已有相遇入口核实。

stepOutTool({...ctx, audience}) 返回原生 step_out 声明或 null，供加入当前本人请求，沿用原请求预算，不另调模型。audience 是本次获准收件的真实受众。仅固定人物本人在场、有可接原段、没有收到私段且可以向全场表演时开放。applyStepOut({...ctx, audience}, result) 消费同一次 backend.call 的规范化结果。正常 stop 或 silence 返回 null，留给原链处理。其他既有工具如 yield_to_scene 仍由原链处理，不交本接口。普通计划、叙述和标记不推断位移。

## 一次返场选择

在场接话人可以在自己的公开表演后留一次机会，只能选自己确实签收过离场段的人。提供机会不等于通知对方，不向对方转送本轮任何内容。公开说话优先由在场者接戏，尚有听者时不让现场以返场取代交接；唯一听者主动退回现场时除外。范围和调用次数见同目录 contract.md。

仅受信调用者明确选定一个已离场的人并授权本次机会后，调用 await offerReturn({...ctx, backend, signal, contextWindow, maxTokens, countTokens?})。一次调用只给本人一次决定，不自动排队、轮询或重试。调用者管理机会去重和整轮超时。返场按同一房间及局部点核对本支离场原楼、楼后状态与本人签收。只向本人发送授权材料、身份、离场楼之前的可见历史和离场楼本人亲历 current，以及本人最新一则 outsideExperience（若有）。以离场楼为窗口上界，不将其后楼层装入历史，不传当前屋内内容、缺席时长、催返理由或角色表。预算不足、取消、过期版本、位置变化或无效出处都拒绝。阶段为 return-opportunity，沿用 trialBackend 的工具传输与计量。

本人可调用 come_back 公开演出返场，或空正文调用 silence 保持离场。step_out、come_back 的公开表演必须二选一：非空正文或空正文配 performance 非空字符串。仅 return-opportunity 的 come_back 和 silence 可另带 experience 非空字符串，私记本人实际经历、挂念或主观误会；更新时保留仍有影响的前情，省略则不变。不能借此给他人定案，不接受身份、目标或理由等其他字段。step_out 和通常的 silence 不接受 experience。协议只认原生工具，不据自然语言验证行为意图。

若有更新，候选另带 outside，随整楼原子写入 trace.lwn.outside = {actorId, departure, experience}。身份来自本次本人调用，departure 来自楼前 lwnDeparture。actors[id].lwnOutside 只存最新记录的楼号，原记录留在原楼；返场、再次离场均保留该指针。按当前支读取含继承的原楼，核作品、楼前真实离场凭据及本人签收、楼后本人指针，隐藏、改写或错属则拒绝。私记不生成原段、见闻、公开正文、回执或硬账。

## 交付与提交

移动候选为 {text, sources, nextState, transition:'leave'|'return'}，仅追加一次本人表演，原段投影和位置更新由同目录 presence.mjs 的 projectPresence 负责。返场沉默返回同形候选、transition:null，无新增原段。当前在场者以 nextState.present 为准，后续接戏须使用实际收件。提交仍由上游以原 branch 和累计原段复核后整楼落盘，沿用既有请求锁、回执及分支规则。本组件只读库，不选择机会、不写档、不生成候选以外的情节。

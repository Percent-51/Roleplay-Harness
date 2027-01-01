# 群聊扩展协议（开发参考）

本文面向维护 `social-chat-runtime` 的开发者。客户端的游玩入口见[引擎选择](user-guide-0.2/02-runtimes-overview.md)。

作品以群聊、私聊和动态频道推进，不借用叙事聊天的单会话状态；同一个系统可承载校园推理、职场吃瓜、狼人杀或异世界群。

## 分层与所有权

| 层 | 职责 |
| --- | --- |
| `pack` | 校验 `social-chat-pack/v1`，提供作品、人物、房间、初始变量与设定。 |
| `store` | 唯一持有消息序号、房间成员、已读水位、人物状态、关系、变量与知情记忆；负责原子提交和存档。 |
| `isolation` | 按人物身份投影房间、消息、设定和记忆；玩家和创作者调试视角分开。 |
| `prompt-builder` | 从已授权人物视角组织稳定前缀、历史消息和动态尾段；包装可替换的模型依赖。 |
| `scheduler` | 按作品声明的关注点重合度、潜水时长和提及选择有限发言意图；未声明关注点的旧人物沿用习性与概率调度。 |
| `relations` | 维护有来历的有向立场和分房间增量，投影公开/私下看法与本地主动行为动因。 |
| `engine` | 消费意图、调用模型、检查权限和提议、提交气泡及后续行动；不让模型直接修改存档。 |
| `ui` | 零构建依赖的原生 ESM + CSS；只显示玩家可见信息，将操作交给宿主。 |
| `examples` | 完整的校园推理、职场群聊与深夜电台作品，不在引擎中硬编码题材。 |

## 一个作品包就是一个完整社交世界

### 可回退的 dsh 底座

`createSocialChatRuntime` 的 `options.dshRuntime` 取 `on|off`，默认 `off`。开关属于宿主运行选项，不写进作品包或 `social-chat-state/v1`。关闭时仍使用现有会话、Promise 回合队列及存档入口。

本轮把底座与玩法分开：会话生命周期、待执行操作的串行领取与完成、JSON 文件的原子落盘属于底座；房间拓扑、成员资格、消息受众、已读水位、`attentionKeywords` 挑人、群聊预算、玩家打断自治及提议裁决属于 LC 语义，仍由原模块执行。`store` 的状态 reducer 和权限检查不迁出；`scheduler` 的挑人函数不替换。

开启后，dsh `0.2.3-alpha.3` 的 detached `Session` 保存 LC 状态检查点，`ReactLoopInbox` 及原 inbox reducer 领取一项 LC 操作，操作中仍运行原 LC 引擎和人物模型边界，完成后沿 `store.saveSessionToFile(path,state,{dshStorage:'on'})` 保存完整原 JSON 树。原格式存储由共用的 `packages/dsh-storage/` 负责，Storage 自定义 data-form 由该模块接入，不在 LC 另挂一份。它不把跨房间消息改成 dsh 的单一模型历史，也不接入工具调用或新增模型请求。待执行函数只在当前进程中存在；冷启动按现有 LC 文件恢复已提交状态，不自动重放未完成的玩家输入。

```js
const runtime = createSocialChatRuntime({
  pack, modelClient,
  state: await loadSessionFromFile(sessionPath), // 新会话时省略 state
  options: { dshRuntime: 'on', sessionFilePath: sessionPath },
});
await runtime.sendPlayerMessage({ roomId: 'room_main', text: '白菜涨价了吗？' });
```

`on` 需要明确的 `sessionFilePath`，不猜测用户数据目录。每项异步操作完成后自动保存；人物请求失败时先保存已经提交的 LC 消息，再抛回原模型错误。保存失败直接拒绝该操作，错误由宿主展示。`switchRoom` 保持同步返回，随后沿同一队列保存；`runtime.flush()` 可等待这些保存。已有 `saveSessionToFile(path)`、`loadSessionFromFile(path)` 仍读写原格式，回退只需以同一存档重建 `dshRuntime: 'off'` 的运行器。

`tests/social-chat-runtime/dsh-runtime.test.mjs` 使用 Mock 模型、实际 dsh Session/Inbox、实际临时文件及独立 Node 冷读，验证关注点挑人、回复、完整 JSON 树、on/off 逐值相等、原权限投影、并发串行、错误后继续及切房保存。当前原格式存储消费的是共用 backend 接头；共用 Storage data-form 合入后由存储负责人确认该路径，安装和真实模型游玩由产品集成验证。

参考/复用自：deepseek-harness `0.2.3-alpha.3`（`841f76d3c51966375ebed9b25512ebce4ac02079`）: `packages/core/session/src`、`packages/core/agent-loop/src/inbox.ts`，以及共用存储采用的 `packages/storage/storage-json/src/atomic.ts`（MIT）；自写理由：现成底座不理解 LC 的房间和状态树，适配只负责操作队列接线与原格式检查点。

顶层字段为 `schemaVersion`、`id`、`title`、`tagline`、`genre`、`language`、`worldSummary`、`groupRules[]`、`openingHook`、`player`、`characters[]`、`rooms[]`、`initialMessages[]`、`initialVariables`、`variableDefs[]`、`initialLore[]`。版本固定为 `social-chat-pack/v1`，中文作品的 `language` 为 `zh-CN`。

- 玩家：`{ id: 'player', name, avatar, persona, roleInWorld }`。
- 人物：`{ id, name, nickname, avatar, bio, persona, speechStyle, habits, tags[], attentionKeywords?[], initialRelationships }`。`attentionKeywords` 是人物关注点词集，详见下方调度契约。`habits` 包含 `verbosity`（`chatty|balanced|terse|lurker`）、`bubbleStyle`（`single|burst|mixed`）、`activeHours`（如 `20:00-04:00` 的时段字符串）、`emojiRate`（`none|low|medium|high`）、`recallRate`、`dmTendency`、`replySpeed`（`instant|normal|delayed`）。两项概率取 `[0,1]`；初始关系按人物 ID 映射到 `{ affinity, trust, note }`。
- 房间：`{ id, kind: 'group'|'dm'|'feed', name, topic, description, memberIds[], pinnedNotice?, mutedByDefault?, allowMoments?, customWidgets? }`。自定义组件声明为 `{ id, type, title, config }`。
- 初始消息：`{ id, roomId, senderId, text, timestamp, replyToId?, recalled?, kind?, widgetPayload? }`。`kind` 为 `text|system|moment|widget`；时间使用 ISO 8601 字符串。动态的 `widgetPayload` 可携带 `comments`、`reactions`；组件消息的载荷为 `{ id, type, config }`。
- 变量：初始值仅允许 `number|string|boolean`；定义包含 `key`、`label`、`kind`、可选 `min/max`、`visibleToPlayer`。数值变量可声明 `countdown: { deadline: ISO时间, unit: 'minutes'|'days' }`；分钟取剩余分钟向上取整，天数取完整剩余天向下取整，截止后归零，再按定义范围夹紧。模型只能提议普通变量，倒计时由虚拟时钟计算。
- 设定：`{ id, title, summary, content, visibleTo: 'all'|string[] }`。人物秘密写在限定可见的设定中，不放入公共简介。

### 小群的信息差必须真实存在

房间成员资格是第一道权限门；消息 `visibleTo` 是第二道门。顾沉不在天台小群、HRBP 不在茶水间小群，即使他们在另一个大群出现，也不能接收这些小群的消息、引用或摘要。私聊只归参与双方；自动创建私聊仍须检查人物身份和目标资格。动态频道不等于全局消息广播。

设定按 `visibleTo`、动态记忆按 `knownBy` 过滤。撤回条不显示原文、引用或载荷；曾读原文的知情供给由 `isolation` 独立裁决，界面始终显示撤回提示。隐藏变量不进入玩家仪表板。组件、动态评论与回应遵循同一可见性门。原始作品包属于创作者数据，不能作为玩家前端秘密隔离的安全边界；宿主应只向玩家交付公开作品元数据与玩家投影。

### 可选自治谈资：作品供话题，原调度挑人

`chatterTopics` 是通用能力，任何群聊作品都可声明；引擎不硬编码题材或人物。默认不声明，旧作品的归一化包、请求、调度与存档不增加任何字段或事件。玩家输入与 `triggerAutonomousTick` 的原行为不变，无关消息仍允许全场静默。

```js
chatterTopics: [
  { id: 'market-evening', roomId: 'room_mortal', text: '聊聊傍晚买菜，收摊前怎么买合算。', tags: ['买菜'] },
  { id: 'school-start', roomId: 'room_mortal', text: '聊聊开学前给作业本写姓名的小麻烦。', tags: ['姓名'] },
]
```

每条必须有唯一非空 `id`、存在的群聊 `roomId`、非空 `text`；可选 `tags` 为非空字符串数组。同群不得声明重复正文。它是作者授权给该群的**可讨论方向**，不是玩家发言、已发生的事件或确认事实。每次只把选中的一条放进该账号的动态提示尾段，不把整池、其他群种子或作者身份表给人物，也不伪造历史消息。

`runAutonomousChatter` 优先检查本群最后一条实际消息是否属于自治链，跨批次也保留这一机会。若仍有在线／暂离角色的 `attentionKeywords` 命中该条原文，沿原 `planRoomTurn` 优先安排接话，而不是立即选新种子；只考虑真正有权读到该消息且未在本链发言的人物。A→B→C最多两跳，C之后即使仍命中也换话题。玩家插话、消息撤回或新的非自治群消息结束旧链；无匹配或空答不死等，转向谈资池。

接话的动态尾段给出 `chatterReply={rootMessageId,sourceMessageId,hop}`，明确要求回应实际原文并填写现有 `replyToId`。模型正确指向源消息，才按实际气泡记 `chatter_reply_committed` 并推进链；不替模型伪造引用。漏填或引用别条时保留符合原权限的气泡，但不计作本链接话，下一次转向新话题。多气泡仍算同一内容调用的一跳，撤回不再作为待接源。链随原 `eventLog` 冷读，不增加旧作品默认字段。

没有可接旧话时，查本群尚未消费的种子，用正文与标签拼接文本沿原关注点匹配。只保留与在线／暂离成员至少有一个关注点重合的种子，优先命中数较多者；未消费种子分数相同按声明顺序。每批最多成功开启一个新种子，避免没有接话时两步连续烧掉两个话题；空种子可在剩余预算内换下一条。本批新种子接不上时结束该批，下一个正常观察机会再换题，没有无限等待。新谈资与接话都推进本群未发言者的潜水时长，不给不存在的种子消息标已读。没有匹配人物或谈资时静默，不恢复随机硬凑。

第一条合格群气泡与 `chatter_topic_consumed` 事件由 store **一次提交**，事件只记话题 ID 和实际消息 ID；接话只增加消息与链事件，不消耗新种子。空输出、被拒正文、仅私信／动态、调用失败或玩家打断前未提交均不消耗。继续受原每批最多两次内容调用、冷却和玩家优先约束；两跳可跨相邻批次完成，不放宽单批调用上限。失败源和种子在本批排除，预算用尽即停止，未消费种子以后可再尝试。

消费记录随原会话 `eventLog` 保存与冷读。本会话中成功用过的种子不再复用，池耗尽后合法静默；新会话才重新开放。这样不会把有限池循环包装为无限自然聊天。模型生成的后续话题、长期语域与句子去重仍需真实模型验收，Mock只证明受权供给、挑人、消费和续聊执行链。

## 缓存前缀稳定，调度有终点

### 代码拒绝的尝试，正文不能替它签成功

引擎把拒绝写进原 `eventLog` 的 `model_proposal_diagnostic`：`status:'rejected'` 配 `outcome:{status:'not_happened',action,reason,actorId,roomId,cycleId,turnSeq}`。这表示该次尝试未提交，不表示这个动作永久禁用。下一轮仅给同一人物、当前世次且有权进入源房间的视角供给 `rejectedActionFacts`，只取安全结果字段，不把原提案或别人的诊断公开。旧存档无此字段仍按原合同读取。

`no_qualified_partner` 也作为当前拒绝结果供给，而不是只留下诊断码。提示词明确：未执行的动作不得在气泡、私聊、动态、纠正或记忆中说成已发生；没有合格搭子时不得继续选人/接受拉人，可自然先两人聊、自己处理或暂不行动。历史拒绝不覆盖后来的真实成功回执，也不让后来的成功倒写早先尝试。

文本边界在提交前检查当前拒绝动作的明确宣称。选择**整条不提交**，保留其它合格原文，不补写模型没说过的反向台词；同样检查私聊及派生记事，防止拒绝内容进入记忆再回来。原回复仍留在拒绝诊断的原始证据中，明确标记原因。校验按动作类别与实际人物名/ID识别，而非作品题材或固定人物；这是有界文本判别，不是能识别所有自然语言等价表达的语义证明。

目前文本适配覆盖自动拉群/选搭子、私聊发送、撤回、发动态的明确断言；记忆/关系/变量提案的拒绝同样进入下一轮未提交事实，数值和自由文本的通用成果验证仍应由各动作执行器提供。跨运行系统复用应上移“结果DTO→受权上下文→提交前成果核验”的合同，而不是复制群聊关键词规则。这是跨系统复用建议；当前群聊的拒绝记录、按人投影和文本冲突检查见[动作结果处理](../packages/social-chat-runtime/action-outcomes.mjs)。

### 有向立场推动接话，私下看法不冒充公开立场

`relations.mjs` 提供 `applyStandpointDelta(state, input)`、`projectStandpoint(selfId, targetId, scope)` 和 `listStandpoints(selfId, scope)`。立场含 `trust/affinity/respect/wariness`（-100..100）、`tags`、`reason`、`sourceMessageId`；A对B与B对A独立。作者可在 `initialStandpoints` 按目标ID声明有来历的初始关系；未声明的关系只是中性值，不生成故事理由。原 `initialRelationships` 及原关系更新接口继续可用。

演化保存在当前世次、来源房间的有向记录中，增量每项最多±20、总值夹紧；必须引用本角色实际可见且已读（或自己发送）的原消息，并固定来源受众。私聊可改变自己对参与者或已知第三方的私下看法，不能替第三方更新，也不改另一人的立场。普通大群Prompt只供给该群的公开记录与作者基线，不将同角色在私聊中的看法拼到公开关系；私聊供给私下立场并保留来源。新档案 `standpoints` 随原会话保存，旧存档缺该字段仍可加载。

投影按该查看者真正有权读到的来源增量重算，避免同群定向消息的私下数值被后续公开更新夹带给未见者。原 `updateRelationship` 的硬账接口、无来源调用和旧世次来源使用仍按原契约工作；引擎传入 `pack` 与已见来源后同步新立场图，单次旧好感/信任增量超±20时只在新立场图限幅，不改旧硬账数值。直接使用 `applyStandpointDelta` 的新调用应同时传入 `pack`，以作品作者基线为起点。

```js
const changed = applyStandpointDelta(state, {
  pack, selfId: 'friend_1', targetId: 'friend_2', roomId: 'room_main',
  sourceMessageId: visibleMessage.id, deltas: { trust: -5, wariness: 10 },
  tags: ['rival'], reason: '公告来源仍未核对，先保留意见',
});
const view = projectStandpoint('friend_1', 'friend_2', {
  state: changed.state, pack, roomId: 'room_main', viewerId: 'friend_1',
});
```

`planSocialInitiative` 纯本地读取当前公开立场：对在场人物有明确警惕/敌对立场时，可给已入选发言者一个 `dm` 意图。`coalition` 必须同时满足两向条件：发起者对伙伴有带理由的 `ally` 且 trust≥20；伙伴对被排除目标有带理由的负面立场（`rival`、wariness≥30或trust≤-30）。伙伴立场只按发起者在当前房间有权知道的公开来源读取，不读取伙伴私聊或其未公开看法。不合格的同盟被跳过；没有合格伙伴时不提供三人密谋意图，保留原单人 `dm` 入口，并在意图 `diagnostics` 返回 `{action:'coalition',reason:'no_qualified_partner',actorId,targetId}`。调度不写状态、不调用模型，也不把该诊断当成玩家已收到的界面提示。

双向条件只依赖有向立场数据，不读取作品题材、人物名字或关键词。模型只撰写内容或提出建群，宿主核对计划与参与者，不从关键词猜关系。每个玩家回合或自治批次最多接受一次私聊或建群，两者共享预算；房间默认30秒冷却，遵守活跃时段，玩家在新回合发送时立即打断自治，并阻止旧回合晚到的主动行为。普通气泡已提交部分保留。

`groupProposal={memberIds,name,text}` 必须与本轮本地计划完全匹配玩家+发起者+唯一伙伴；只有收到该提案才通过 `ensureSocialGroup` 建立三人小群并写入发起者消息。被排除者既不在成员表，也收不到小群消息、关系或摘要。`dmFollowup` 沿用唯一玩家收件人；动态、私聊和建群均不递归开启额外模型请求。没有立场动因时，原习性私聊入口仍可用，但共享同一预算和冷却。

### 挑人不花模型，潜水有零调用证据

#### 作品声明关注点，通用调度按重合度挑人

想让买菜的话交给菜贩、神职账目的话交给城隍，在人物档案声明词集即可：

```js
// neighbor、keeper 是作品里已有的两份人物档案。
neighbor.attentionKeywords = ['买菜', '白菜', '涨价', '排班', '孩子'];
keeper.attentionKeywords = ['城隍庙', '神职账目', '因果', '规矩'];
```

**这是通用能力，任何群聊作品都可采用；作品只需声明关注点。** 引擎不读取题材、真身映射或专用角色ID，也不调用向量模型或额外SDK。新字段可选，必须是非空字符串组成的数组；空数组合法，表示该人物没有常规话题关注点。规范化和 `pack-io` 原样保存作者词集，不把它改写成人设或公开身份线索。

群聊中，声明 `attentionKeywords` 的人物以当前触发消息为唯一匹配来源：忽略词条前后空格和英文大小写，命中的不同关注点词数就是 `attentionMatchCount`。同一个词多次出现、大小写变体或重复声明只计一次。不从别群、历史题目或房间标题借词凑分；想识别“买菜”和“采购蔬菜”两种说法，作者分别声明这两个词。

- 普通接话只选在线或暂离、且命中关注点的人物，按命中数降序；同分时按完整 `lurkingStreak` 降序，仍同分才用作者声明顺序。声明模式不让话痨习性、立场、氛围或随机掷骰覆盖关注点排序。
- 姓名／昵称点名及 `@all` 保留原提及入口并优先；成员资格先于所有提及。私聊继续使用原 `dm_direct` 规则，不要求关注点命中。
- 没人相关时，空 `responders` 是正常结果，人物模型调用数为0。点名可以打破沉默；“静观群聊”的空触发不强行从这些人物中补一位，自治接话也遵守同一关注点门。
- 计划带 `reason:'attention_match'`、`attentionMatchCount`、`matchedAttentionKeywords`。无命中者带 `reason:'no_attention_match', mode:'lurk', modelCalls:0`；有命中但被人数预算裁掉的人仍标 `response_budget`。

兼容边界是**逐人物声明**：没有 `attentionKeywords` 的旧人物继续使用原tags/bio、发言习性、冷却、公开立场、氛围和概率调度，不要求迁移旧作品。混合群中旧人物仍可能随机插话；若作品需要“全群无关注点命中就静默”，给每位群成员声明词集（无关注点者用 `[]`）。`selectionMode` 区分 `attention_overlap`、`mixed_attention_legacy` 和 `legacy_probability`；原 `schedulingMode:'seeded_local'`／注入rng入口保持可用，rng在关注点模式只参与气泡风格、延迟及已允许的表演意图，不参与常规挑人。

`schedule.modelCalls=0` 表示调度本身的模型调用数；每名潜水者带 `mode:'lurk', modelCalls:0`，引擎只推进已读水位，不给潜水者追加人物请求。`tests/social-chat-runtime/attention-scheduling.test.mjs` 通过正式运行器的Mock验证圈层挑人、零相关静默、同分轮换、提及／私聊兼容及旧作品原行为。

每名人物的静态前缀由其固定档案、世界观、受权静态目录和**该人物自己的作者初始有向立场**独立构造，不包含其他人的立场图或未授权设定。互动后的立场、房间和时钟只进入动态尾段。人物基线在作品修订前逐字稳定；动态 `standpointDirectory` 保留当前房间真正可见的增量与来源，不能为缓存把全局关系硬账搬进前缀。

提示词按 `静态 system 前缀 → 逐条历史 → 可选动态置顶 system 指令 → 动态 user 尾段` 排列。世界摘要、群规、固定人物档案、受权设定目录和输出格式在前缀；玩家置顶规则及设定正文在独立动态指令块；时钟、在线状态、当前房间、普通命中设定、记忆与本轮意图在user尾段。默认历史是先按房间/受众过滤、再取最近30条的滑窗；旧历史出窗不代表静态前缀失效。

`promptSegments` 用 `kind/startIndex/endIndexExclusive/messageCount/contentBytes` 标出四段，消费者须保留消息顺序与role，不能把动态system块折入静态前缀。`cacheMeta` 分开记录 `historyBytes/priorityBytes/dynamicUserBytes/dynamicBytes/requestContentBytes/serializedMessagesBytes`。原 `dynamicTailBytes` 仍只统计动态指令块与user尾段；`dynamicBytes` 另包含历史。**`staticPrefixByteShare` 修正为静态字节除以全部消息content字节**，不再漏算历史。`serializedMessagesBytes` 是消息数组序列化的UTF-8大小，非Token数或缓存命中率。每次实际人物调用的分段与字节诊断随 `eventLog` 保存；供应商缓存命中只认实际返回usage，缺测保留null。

隔离投影提供 `scope={workspaceId,runtimeId,workId,sessionId,branchId,roomId,actorId,cycleId}`；模型边界接收可选 `requestContext` 与 `promptMeta={cacheMeta,promptSegments}`。这些是宿主诊断/路由信息，不授予新读权，不进入供应商JSON额外字段；模型实际内容仍只来自已授权视角。旧的自定义数组prompt与只接收messages的客户端可继续使用。

一次玩家发送或“静观群聊”只启动一个有预算的调度回合。发言数、模型调用数、时间与转场深度均受宿主预算约束；气泡拆分、撤回、私聊跟进和动态发布不能递归开启无限新回合。潜水与已读不回是有效结果。未声明关注点的旧人物由习性影响优先级和频率；声明者按关注点与潜水时长挑选，习性继续控制气泡表演，不保证每人每轮发言。`@` 也不能越过房间资格。统一出口 `createSocialChatRuntime` 在每轮调度前把 `clock.virtualTime` 映射到 `activeHours`；按 ISO 字符串记录的本地小时判断，区间起点包含、终点不包含，支持 `20:00-04:00` 跨午夜与 `24:00` 终点。时段外标为离线，回到活跃时段后恢复由时段生成的在线状态；显式人工离线、忙碌状态不在活跃时段被覆盖。直接使用原有 `createSocialChatEngine` 不自动绑定时段，保留原接口语义。失败保留原始错误，取消停止后续调用，宿主负责显示状态与重试。

### 一个入口建立完整运行器

群聊调度的 `softMaxBubbles` 默认按表演意图取值：`burst` 为4，`single`/`terse` 为1。提示词要求优先1–4条短气泡、首答也遵守本轮目标；这是软上限，宿主不截断已经生成的回复。`dmFollowup` 永远只投递给玩家一人，动态提示标明唯一收件人；已有1v1房间也明确只有玩家和当前角色，不使用“你俩”“大家”等多人称呼。

```js
import { createSocialChatRuntime, CAMPUS_MYSTERY_PACK } from '../packages/social-chat-runtime/index.mjs';

const runtime = createSocialChatRuntime({
  pack: CAMPUS_MYSTERY_PACK,
  modelClient, // complete({ messages, temperature, maxTokens, signal, requestContext?, promptMeta? })
  sessionOptions: { now: '2026-11-27T22:15:00+08:00' },
});
runtime.switchRoom('room_rooftop_squad');
const turn = await runtime.sendPlayerMessage({ roomId: 'room_rooftop_squad', text: '@苏墨 在吗？' });
await runtime.saveSessionToFile(savePath);
```

`index.mjs` 同时提供各模块的具名导出与 `pack/store/isolation/promptBuilder/scheduler/ui/examples` 命名空间。传入已有 `state` 可恢复会话，传入 `deps` 可替换存储、隔离、提示词、调度和模型边界；正常使用只需作品与模型客户端。动态指令只放在提示词尾段；私聊提议使用字符串或 `{ text }`，私聊目标由引擎确定，模型不能自行挑选房间。

### 简短提议可以落账，不能识别的提议可以追查

记忆对象可带 `confidence: 'rumor'|'confirmed'`：猜测、传闻和未核实转述用 `rumor`，并在正文保留“猜测：”或“传闻：”及来源；本人亲见或明确核实才用 `confirmed`。宿主保存该字段并原样供给、搜索和冷读，不把未标注的旧记忆自动升级为确认事实；简明字符串用正文前缀保留事实强度。字段表达人物的证据判断，不代表宿主独立核实内容。

`memoryNote` 接受 `{ kind?, title?, text, knownBy? }`、简明字符串，以及这些项的数组；`memoryNotes` 也可作为数组入口。新字符串记忆默认只归当前说话角色知情，避免把角色从私聊中得到的内容扩散给整群。对象沿用原有房间成员默认知情规则；显式 `knownBy` 仍与当前房间成员及来源可见性取交集。宿主固定写入说话角色、房间、五维会话 scope 与 `sourceMessageId`，不采用模型给出的跨房间来源。来源优先取本轮最后一条公开气泡或纠正气泡；若本轮没有气泡，取模型实际看到的最新房间消息。

关系提议推荐 `{ targetId, affinityDelta, trustDelta, note? }`；兼容 `target`/`with`、`affinity`/`trust`、`reason` 以及按人物 ID/姓名映射的对象。单个数值 `delta` 或映射数值表示好感增量，`delta` 对象可包含好感与信任增量。只更新说话角色对本房间另一成员的关系，不猜测无效数值，不把陌生目标当成玩家。

每轮返回 `actionDiagnostics` 与 `diagnosticCounts`，区分归一化和拒绝；拒绝项同时进入原有 `actionWarnings`。真实 store 将诊断及原提议保存在 `eventLog`，冷读可追查。外部存储或模型调用错误仍原样抛出。

### 未知物证依靠来源约束，解析不改正文

物证的时间戳、编号、页数、金额和位置，只能复述授权聊天或资料明确提供的值；未提供或标记为未知的字段保持“未知/无法确认”，不能补造具体数字、文件头、封口处或第几行等定位。聊天气泡、纠正、私信、动态、记忆正文与变量提议沿用同一规则。已知文件标记与未知录制时间是不同字段：明确供给的 `03:17` 仍可引用，不能由它推出标记位于文件头。

`parseActorModelReply(rawText, { fallbackRoomId, actorView? })` 处理可证明的响应格式：完整JSON围栏、约定对象字段、字符串气泡及空白；解析失败保留原自然文本。`cleanActorReplyText` 保留兼容出口，但不再根据某句、某个汉字、数字、替换字符或重复串改写正文。仅凭文本无法区分署名、引用、测试串与生成故障，也无法证明物证位置；未知物证仍由静态规则约束生成，解析器不替模型造一份“诚实回答”。

`cleanupDiagnostics` 与引擎的 `replyCleaned` 诊断端口继续保留，本版不发生内容裁剪，计数为0。P4-R2原失败响应及相同文字合法负控均保留；回放须如实呈现原末尾字符与原定位断言，不把运行时特例改写计成模型改善。原历史记录不变。

### 纠正气泡跟着被撤回的原消息

原有 `recallLast` 仍指本次回复的最后气泡。要纠正自己以前实际发错的一句，可返回 `actions: [{ type: 'typo_recall', messageId, correction }]`（`recall` 同义），或 `recall: { messageId, correction }`。宿主仅撤回当前房间、当前角色实际可见且自己发送的原消息；纠正气泡引用该原消息，紧跟本次撤回写入。没有指定 ID 的动作先选择本次最后气泡，再选择当前视角中最近的本人气泡。不能通过生成“我要撤回”之类占位话语代替真实错句，纠正内容必须指出实际改动。

### 时间戳和倒计时读同一只虚拟时钟

作品的倒计时声明在建立会话时绑定到 `clock.countdowns`。`advanceVirtualClock(state, { timestamp })` 是 store 的时钟更新入口；引擎在写玩家消息前调用它，之后的气泡、撤回、诊断与提示词均读取 `clock.virtualTime`。未传新时间时仍重算倒计时，不读取墙钟。提示词从同一声明和虚拟时间计算动态值；截止日期不进入动态变化的静态前缀。冷读保留已存值，下一回合再同步。未声明倒计时的旧作品及原有手动变量接口保持不变。

校园例子的熄灯截止为 `2026-11-27T22:30:00+08:00`，22:15 时剩15分钟；职场答疑截止为 `2026-11-27T16:00:00+08:00`，当天下午的完整剩余天数为0。人物是否亲见现场和消息是否已确认，由一行静态提示明确约束；源码回放验证供给和落账，真实模型遵守情况另行实玩观察。

## 界面可直接挂载，也可离线预览

### Phase 4：统一记忆、对话工坊与深夜电台

#### 玩家置顶规则单独进入每轮指令，屏蔽不篡改历史

玩家置顶的 `player_note` 规则与 `entity_registry` 设定、作者显式置顶的受权设定，从普通回忆中分离到动态system区段 `【玩家置顶规则（本轮回复必须优先遵守）】`，放在历史之后、本轮动态user尾段之前。该区段优先于普通聊天素材与模型先前说法，仍遵守人物知情边界和宿主固定权限/输出协议。普通置顶日记仍是回忆，不把任意历史文本自动提升为指令；规则不会占用普通回忆的8条/4096字节预算。静态前缀不随玩家编辑变化。

屏蔽按当前房间与世次投影：屏蔽原条目、同一非空 `sourceMessageId` 的记忆副本，以及由这些条目派生的后代，均不进入人物Prompt的回忆或置顶指令。引擎将本轮实际供给的记忆ID保存到新记忆的只读 `derivedFromMemoryIds` 来源链，关系印象也保留该链；按保守的输入依赖处理，不让模型自行指定父条目。该链随原会话及同库扩展元数据冷读保存。屏蔽只过滤供给，保留原聊天、原文、硬账本与archive编辑状态；恢复根条目后重新计算，不永久改写后代状态。没有来源链的旧条目仅能按其已有原消息ID关联，不凭相似文字猜测父条目；旧Phase 4实玩存档中的异源副本需消费当时保留的请求证据重建来历，不能无证据自动归并。

静态规则增加一句未供给物证约束：录音是否截头、信件有无邮戳等未在聊天/资料中出现的物证细节，不得编造为已见；如实说明未知或讨论已有线索。零模型回放验证新指令与来源链实际生效，原Phase 4模型响应仍按原样保存，不将回放当成模型已遵守的新证据。

`createSocialChatMemoryV2Bridge({path,db?,pack,state,canDebug})` 使用上游 `createMemoryArchive` 和真实SQLite连接，库键仍为 workspace/runtime/work/session/branch；条目保留真实房间、来源人物和正整数 `cycleId`。新会话默认cycleId=1，来源消息与记忆保存所属世次；宿主提供新的当前世次时，档案读口不把旧记忆升级为当前事实。`syncState(state)` 将成员记忆、已提交关系印象、动态正文及评论写入archive，人物读取由 `openView({roomId,actorId})` 固定身份，玩家编辑由 `openView({roomId})` 操作。`list/directory/readByIds/search` 全部沿用上游房间与世次权限，`debug + cycle:'all'` 只开放给宿主显式 `canDebug:true`。同一人物即使同时属于两群，已绑定房间的读口也不能切到另一群。

上游archive目前保留 `sourceId`，但不存 `confidence/sourceMessageId` 扩展字段；桥在**同一个SQLite连接与同一事务**里用 `social_chat_archive_meta` 按五维库键和archive条目ID保存这些字段，读取经archive授权后再合并，不修改上游表结构或源码。原消息ID同时原样作为archive的 `sourceId`；评论以父动态为原消息来源，另保存 `commentId`。模型关系提议的事件记录精确 `sourceMessageId` 与提交世次，不误绑随后主动私聊的最后全局消息。显式rumor正文自动保留或补上“猜测：”，即使只读原archive也保有事实强度；confirmed正文不改，旧未标注记忆仍保持未标注。动态与关系印象默认作为rumor供给，不由宿主凭一条发言判为已核实。

给运行器传 `memoryBridge` 后，初始化、人物发言与玩家发动态/评论时同步原状态；模型每次发言前读取当前房间的授权archive，先剔除屏蔽原条目及派生链，再分离置顶规则，普通回忆按置顶/近期顺序最多取8条、4096字节。玩家手改正文、置顶、屏蔽即时影响下一份提示词，原始消息和硬账本不被编辑覆盖。人物不能编辑档案，调试全世读取不进入普通人物提示。来源撤回仍由原已读水位决定知情资格；同世来源移除时清空普通读权，保留授权debug审计记录。缺来源、缺房间和空内容返回诊断，不猜补权限。SQLite同步失败同时回滚原条目与扩展元数据，读口保持上次成功状态。未传桥的现有纯会话运行器保持原用法；桥连接由宿主负责 `close()`，注入的连接仍由注入者关闭。

```js
const state = createSocialChatSession(CAMPUS_MYSTERY_PACK, {
  now: '2026-11-27T22:15:00+08:00', cycleId: 1,
});
const memoryBridge = createSocialChatMemoryV2Bridge({
  pack: CAMPUS_MYSTERY_PACK, state, path: archivePath,
});
const runtime = createSocialChatRuntime({ pack: CAMPUS_MYSTERY_PACK, state, modelClient, memoryBridge });
const playerArchive = memoryBridge.openView({ roomId: 'room_rooftop_squad' });
const { items } = playerArchive.list();
// 只编辑已有受权记录；修改会在下一次人物发言的记忆尾段生效。
if (items.length) playerArchive.update(items[0].id, { text: '猜测：照片时间仍待核对。', pinned: true });
// 宿主结束该会话的档案使用时调用 memoryBridge.close()。
```

`createWorkshopDraft({idea,characterCount=4,...})` 零模型生成可玩的v1草稿；人数允许3–5，包含大群、秘密小群、朋友圈、各异发言习性/作息/初始关系与开场。玩家原句保存在 `worldSummary` 与作者元数据中，轻量题材识别选择录音/照片/记录等开场线索；默认使用可修订的共同角色骨架。`validateWorkshopDraft` 返回 `{ok,pack,errors}`，检查分享入口的完整约束及3–5人、大群和非全员秘密小群。`reviseWorkshopDraft(draft,{patch,instruction})` 返回新草稿、不改旧稿：patch修改作者字段，instruction保存修订意图并加入群规。可选 `generateWorkshopDraft({idea,modelClient})` 只在明确注入客户端时请求模型，完整候选必须经同一校验，错误保留、不替换为伪成功。

```js
const draft = createWorkshopDraft({ idea: '夜班公交司机和电台听友核对一段错标时间的雨声' });
const revised = reviseWorkshopDraft(draft, { patch: { title: '末班车还没到' }, instruction: '悬念轻一点，保留彼此陪伴' });
const shareJson = exportSocialPackJson(revised.pack);
const runtime = createSocialChatRuntime({ pack: importSocialPackJson(shareJson), modelClient });
```

### 示例作品与作品库入口

Live-Chat 作品共用 [`social-chat-pack/v1` 结构与校验规则](../packages/social-chat-runtime/pack.mjs)。可从[示例注册表](../packages/social-chat-runtime/examples/registry.mjs)查找恋爱群、24 人水友群等作品。新建公会群也按同一结构填写，不另建题材模板；运行能力的缺口由引擎统一处理。

`examples/registry.mjs` 的 `listWorks()` 返回作品元数据数组；`index.mjs` 从该注册表 re-export，保留原三作与 `examples` 命名空间。作品库卡片列表按 `status` 区分可用作品和待接模块，不将占位条目当成可玩的包。注册表不驱动调度，宿主作品库接纳由宿主 owner 完成。

| id | 作品 | 状态 |
| --- | --- | --- |
| `campus-mystery` | 星海学院夜话 · 失踪校刊与天台秘密群 | `available` |
| `office-gossip` | 星澜科技茶水间 · 年终调薪风暴 | `available` |
| `midnight-radio` | 深夜电台听友群 | `available` |
| `love-triangle` | 恋爱修罗场 | `available` |
| `qq-water-group` | 星港拾荒 · QQ 水友群 | `available` |

`MIDNIGHT_RADIO_PACK` 围绕停播前的雨声录音、明信片、夜班司机与旧书店听友，主线是来源核实和保存陪伴；秘密仅在受限设定与小群里。

`QQ_WATER_GROUP_PACK`（`examples/qq-water-group-pack.mjs`）是虚构合作游戏《星港拾荒》的 QQ 水友群：24 名角色加玩家，5 名高活跃核心、19 名潜水群友。只给群名片、语言习惯、时段、熟人与分歧、话题兴趣，不预写对白。管理员可因群内争议转入与玩家的 1v1 私聊；本作未声明 `moderation`，禁言/踢人仍只表达待处理请求，不能将人物说法当成已执行状态。其他作品可按[房间管理声明与动作校验规则](../packages/social-chat-runtime/moderation.mjs)显式启用状态机。

本作的 `QQ_WATER_GROUP_METADATA` 已并入[示例注册表](../packages/social-chat-runtime/examples/registry.mjs)，上表记录当时的五部作品；本包 `listWorks()` 另列「微信通三界」，共六项 `available` 元数据。列表返回独立副本，修改其中的活跃分层不会改写作者数据。统一入口导出具名包与元数据，作品是否出现在宿主书架仍取决于宿主接入。人物分层和话题设置见[QQ 水友群作品源码](../packages/social-chat-runtime/examples/qq-water-group-pack.mjs)。历史验证使用确定性调度与 Mock：3 轮发言者去重不超过 8 人，至少一轮只有 0–1 人，每轮调用不超过 5 次；记录逐角色静态、动态字节与本地耗时，并对比 5、12、24 人的规模增长。字节比例不代表真实 Token 或缓存命中；动态全员目录、群管理能力、真实模型的自然度与响应时间仍须分别验证。

`LOVE_TRIANGLE_PACK` 为现代都市成人情感作品：五名核心人物与玩家组成六人大群，另有两个三人小群及五个私聊。仅设置人物、有向立场、知情边界与聚餐压力，不预写剧情对白或结局。三条玩家行动入口分别报告看见两人独处、引用一条可能说漏嘴的原消息、主动撮合；后续是否提议密谋仍由原调度计划与人物输出决定。

作品的 JSON `actionCatalog` 随 `exportSocialPackJson/importSocialPackJson` 无损往返。新作品模块的 `validateLoveTriangleAction(state,input)` 将选项校验为原 `sendPlayerMessage` 输入；`dispatchLoveTriangleAction(runtime,input)` 再执行它，未知选项、非本作状态、不可见/已撤回来源和不可用传闻不发送。转述仅复制玩家有权读到、当前世次未屏蔽的 `rumor`，保留来源与事实强度，不改原记忆受众。引擎和宿主当前不读取 `actionCatalog`，选择按钮须由宿主显式调用作品 helper。

本作验证重点是密谋房间和记忆是否在人物实际请求中隔离、有向立场与房间输入能否分叉，以及玩家主动转述后才公开。人物、房间及转述动作的写法见[恋爱修罗场作品源码](../packages/social-chat-runtime/examples/love-triangle-pack.mjs)。原系统没有传闻 TTL 或权重衰减；同一角色在公开和私下的措辞差异仍需用真实模型复验。

取消调用的 `usageSummary` 保留已发起 `calls`，未知的Token/延迟字段为 `null` 而非占位0；完整调用提供的数值正常累计，未提供用量也记未知。无需发起调用的空批次仍为0，`usageIncomplete` 标明有未完成观测。

### 刷动态、互动与安全分享作品

`postMoment({ roomId, text, visibility })` 在动态频道写入一条动态；`visibility` 为 `{ mode:'public' }`、`{ mode:'groups', roomIds:[...] }` 或 `{ mode:'friends', actorIds:[...] }`，默认公开。公开仍限动态频道成员；空成员feed沿用原有公开频道语义，允许作品内有效人物读写。指定群需发帖者属于该群，指定好友需是该频道的有效成员。指定受众发布时固定快照并包含作者，后来切群不扩大知情范围；`likeMoment({messageId})` 与 `commentOnMoment({messageId,text})` 只允许可见者互动。模型的 `momentPost` 受众由store进一步限定在本轮供给房间成员内，限制时返回明确警告，不把小群内容默认公开。消息、评论、点赞与受众一起存档，人物提示和玩家UI使用相同受众判断。原有动态及评论/回应接口继续可用。

界面对话区提供“聊天 / 朋友圈”轻页签；朋友圈汇总玩家可见频道中的动态，显示作者、时间、点赞与评论，发布入口明确频道及公开/当前群/指定好友。互动通过宿主回调提交，输入原文一律转义。

`runAutonomousChatter({roomId,maxAutonomousSteps=2,timestamp})` 每批最多2步、每步最多一个人物模型调用，不递归开启续聊。人物遵守作品活跃时段，房间默认冷却30秒（虚拟时钟），最近批次时间随房间存档；返回 `steps` 与 `stopReason`。`stopAutonomousChatter()` 可立即取消在途调用；玩家发送在排队前取消自治，已提交气泡保留，取消后返回的模型内容不再落账，随后玩家回合优先执行。旧的单次 `triggerAutonomousTick` 保持原语义。

`stopReason` 为 `step_budget|room_cooldown|no_active_responder|quiet|interrupted`。上限参数大于2仍夹到2，负值/非整数报错；每步是真实回合，推进 `turnSeq`，不伪造玩家消息。`usageSummary.calls` 统计已发起调用；在途取消时 `usageIncomplete=true`，没有返回的Token用量仍未知。模型客户端应遵守传入的 `signal` 中止实际请求，宿主同时停止等候并拒收晚到内容。没有自动后台循环或计时器，挂机宿主按自己的虚拟时间显式触发批次。

```js
const posted = await runtime.postMoment({
  roomId: 'room_campus_feed', text: '今晚先核对照片时间。',
  visibility: { mode: 'groups', roomIds: ['room_rooftop_squad'] },
});
await runtime.likeMoment({ messageId: posted.message.id });
await runtime.commentOnMoment({ messageId: posted.message.id, text: '保留原图。' });
const batch = await runtime.runAutonomousChatter({ roomId: 'room_main_group' });
// 玩家发送自动取消自治；也可调用 runtime.stopAutonomousChatter()。
const sharedJson = exportSocialPackJson(runtime.pack);
const importedPack = importSocialPackJson(sharedJson);
```

分享作品使用 `exportSocialPackJson(pack)` / `importSocialPackJson(rawJson)`，返回无损JSON或作者原始结构副本，不补写默认值或私聊房间。导入导出都验证原有v1结构、成员/回复/受众引用和JSON数据；新边界上限为10MiB总JSON、64KiB单字段、32层嵌套，并拦截违禁平台标识及原型污染键。旧的归一化导入导出接口保留原有使用契约。

```js
import { mountSocialChatShell } from '../packages/social-chat-runtime/ui/social-chat-shell.mjs';

const shell = mountSocialChatShell(container, {
  pack,
  getState: () => store.getState(),
  onSendMessage: ({ roomId, text }) => host.sendMessage({ roomId, text }),
  onSwitchRoom: roomId => host.selectRoom(roomId),
  onAutonomousTick: ({ roomId }) => host.tick({ roomId }),
  onStopAutonomous: () => host.stopChatter(),
  onPostMoment: post => host.postMoment(post),
  onLikeMoment: action => host.likeMoment(action),
  onCommentMoment: action => host.commentOnMoment(action),
  onWidgetAction: action => host.applyWidgetAction(action),
});
// 宿主提交新状态后调用 shell.update()；卸载时调用 shell.destroy()。
```

同时加载 `ui/social-chat-shell.css`。渲染入口 `renderSocialChatHtml({ pack, state, activeRoomId, widgetRegistry, options })` 接受 store 的房间映射和消息数组；省略 `state` 时显示作品开场。仅当 `options.debug === true` 才显示调试标识，仍不突破玩家信息边界。`options.sidebarCollapsed` 控制右侧抽屉初始状态。

`mountSocialChatShell` 委派事件、按变化重绘三个区域，保留各房间草稿、焦点与阅读位置。发送回调参数为 `{ roomId, text }`，组件动作为 `{ roomId, widgetId, type, action, optionId?, messageId? }`。回调可返回 Promise；等待期间防重复发送，错误原文显示在输入栏旁。组件动作只提出请求，不在 UI 中发放红包或修改票数。自定义渲染器是受信创作者代码，必须使用注册表提供的 `escapeHtml` 处理数据，不能把玩家输入作为 HTML 插入。

运行器 `mount()` 默认把“静观群聊”绑定到有界批次，进行中按钮变为“停止唠嗑”，发送按钮仍可用：先取消自治再提交玩家消息。朋友圈回调依次为 `{roomId,text,visibility}`、`{messageId}` 与 `{messageId,text}`；`options.view:'moments'` 可直接渲染朋友圈。聊天与朋友圈分别保存正文草稿。独立预览也可切换朋友圈；发布、点赞、评论需运行器连接。

`buildStandalonePreviewHtml({ pack, state, cssText })` 返回完整 HTML，可保存后直接双击打开；无需 CDN、模型、构建器或网络。预览可切换房间、折叠抽屉和插入提及，发送与调度提示需要接入运行器；不会伪造模型回应。生成页面只嵌入玩家可见的渲染片段，不序列化原始秘密设定或全局存档。

## 统一运行器插槽：不改客户端即可准备供给

宿主选择 `runtimeId: 'social-chat-runtime'` 后，提供 `{ container, pack, getState, sendMessage, selectRoom, tick, applyWidgetAction, subscribe }`。适配器在自己的运行器注册区挂载 shell，订阅提交事件调用 `update()`，卸载时退订并 `destroy()`；模型客户端、存储和记忆服务由宿主注入，UI 不导入客户端内部模块。

此包不修改 `packages/client/`，也不代表客户端插槽已安装。统一运行器接入是后续消费者的工作：注册 runtimeId、绑定原有模型/存档/记忆入口、验证真实多轮群聊和冷启动恢复。专属群聊工坊沿用本契约，提供房间拓扑编辑、人物习性、分角色秘密、初始聊天记录与组件配置；工坊产物直接导出同一种作品包，不另立补丁格式。

### 下一棒统一adapter的模型与状态端口

统一adapter在宿主侧创建 `createSocialChatRuntime({pack,state,modelClient,memoryBridge,options})`，不让前端直接import引擎。`pack` 是宿主保存的完整作品，`state` 是当前已核对工作区/作品/会话身份的存档；给UI的仍是玩家投影，不是上述原始对象。

- `modelClient.complete({messages,temperature,maxTokens,signal,requestContext?,promptMeta?})` 是唯一人物内容调用口。`messages` 为有序 `system/user/assistant` 文本数组，必须原样保留四段和动态system位置。`requestContext` 为已绑定的工作区、运行系统、作品、会话、分支、房间、人物、世次；`promptMeta` 是字节/分段诊断，不能作为追加设定或扩大读取权限的指令。
- 客户端返回 `{text,usage?,latencyMs?,model?,raw?}`；usage使用 `promptTokens/completionTokens/cachedTokens/totalTokens`，未知保持null，不填0。客户端遵守 `signal`，将网络/供应商/取消错误原样交还；adapter明确模型、采样、Token上限及重试政策，不为了挑人或潜水另发请求。包内兼容客户端只序列化 `model/messages/temperature/max_tokens`，不把上述诊断字段传入供应商请求。
- 玩家发送调用 `sendPlayerMessage({roomId,text,maxResponders,allowAutonomousFollowup,timestamp?})`。模型响应必须先获得宿主许可并供应模型端口；纯写入用 `maxResponders:0`。现有消费端发送 `respond:false`，只证明纯写入路径；下一棒负责在授权条件下接通响应，不能把未发请求误判为缓存问题。
- 引擎拥有当前实例的串行回合、已读水位、自治取消epoch及有界消息提交；宿主拥有跨请求会话、revision fence、原子存档事务及恢复。每个存档只设一个活动写入者，沿用宿主已有fence，不用视图中的旧状态覆盖较新存档。调用失败时 `getState()` 仍含已接受的玩家消息/已提交气泡；宿主按现有原子事务保存后抛原错误，不能自动重发造成重复消息。
- `memoryBridge` 是宿主按同一会话挂载的SQLite桥，权限与编辑沿用桥API；桥连接由宿主关闭。`getState()/saveSessionToFile()` 供受信宿主恢复使用，不是玩家读口。独立新Node恢复用 `loadSessionFromFile` 后重新供应相同作品/模型/记忆边界。
- `runAutonomousChatter({roomId,maxAutonomousSteps,timestamp?})`、`stopAutonomousChatter()` 是显式有界自治端口，没有后台循环。玩家发送立即让自治让位；私聊/小群提案仍共享每批一次预算。当前生产路由尚未开放这些操作，后续adapter单独接线，不由本棒跨域修改。

本棒零网络验证覆盖原引擎→真实兼容provider的JSON组装，以及产品 `nativeTextMessages` 的真实逐条消息转换函数（SDK构造器用替身）；没有启动transport或修改宿主/客户端/adapter。供应商实际缓存命中、NPC关系口吻及安装后的玩家连续实玩仍待对应消费者验证。

## 本地验收

2026-11-28 T3生产前缀与关系输入接线：**185/185 PASS，0失败，exit 0，1049.4213 ms**（原179项＋6项实际request组装检查）。新增 `production-wiring.test.mjs` 经原引擎、真实兼容provider客户端与fetch替身截获连续双人物四份JSON请求，验证独立静态前缀逐字稳定、30条历史滑窗更新、动态system置顶块位置、完整字节分母、每角色获准作者基线和互动有向立场输入、私聊/朋友圈/定向消息隔离、真实产品消息mapper保留顺序，以及独立新Node恢复后request与全部会话值一致。旧自定义数组prompt客户端仍可用。

原P4-R2的12项测试保留全部真实响应及合法负控，改为内容保真；不再抹去原末尾字符或物证错误。第一轮全量184/185暴露旧测试要求作者基线不进前缀，与本次明确要求冲突；保留原样本并改成“本人基线进前缀、他人基线不进”，最终185/185通过。诊断与端口交接证据见 `<RPH_STORAGE_ROOT>/test-runs/live-chat-wiring-20261128/REPORT.md`，请求正文在同目录 `production-request-evidence.json`。未调用产品模型、未启停服务或改客户端/宿主/统一adapter；实际缓存命中与关系口吻留给后续授权实玩。

2026-11-28 网状社交动力学与本地省流调度：**179/179 PASS，0失败，exit 0，1531.3797 ms**（原156项＋新增23项）。`relations-and-scheduling.test.mjs` 覆盖有向四维立场、作者基线、中性不造理由、来源/增量拒绝、世次与私聊隔离、原硬账兼容与公共Prompt去私下增量、同群定向来源防数值夹带、NPC-to-NPC模型替身增量、私信/三人建群闭环、非法成员拒绝、每批一次主动行为与房间冷却、玩家在在途/排队回合中的优先、确定性挑人和氛围评分、潜水0实际请求、每角色前缀逐字及字节稳定、诊断存档、独立新Node全值冷读和真实SQLite关系印象隔离。

本棒只使用模型替身；主动私聊和小群提案复用已入选人物的一次内容调用，调度没有模型请求。缓存诊断记录输入字节占比，真实供应商命中率及NPC口吻自然度留给后续有界实玩。本次未扩展红包/投票/匿名或跨系统插件，原有插槽保持原用法。

以下156项记录描述历史版本；其中按夹具改写正文的规则已由T3撤销，当前规范见“未知物证”与“下一棒统一adapter”小节，真实失败回放改为原文保留。

2026-11-28 P4-R2尾串与未知物证修复：**156/156 PASS，0失败，exit 0，1104.1683 ms**（原144项＋新增12项）。全量入口为 `node --test tests/social-chat-runtime/*.test.mjs`。新增 `p4-r2-cleanup-replay.test.mjs` 与 `fixtures/p4-r2-cleanup-real-samples.json` 保留P4-R2两份真实请求/原响应，验证原“文件头”错句经授权视角修复为无数字的未知回答、已知03:17仍可保留在其他合法字段、确认尾字山的窄修复、编码噪声及高阈值机械重复清洗、中文/表情/省略号/署名保真、纠正/私信/动态/记忆清洗诊断，以及原引擎落账、小群隔离、原历史不改与独立新Node全值冷读。

本次只执行零模型回放与回归；一般物证的未知字段规则已进入静态提示。P4-R2的物证定位和尾字修复有显式样本规则，诊断保留原文；不能把这两份修正后的回放输出统计为新的真实模型遵守证据。产品源码和测试在原路径维护，原E盘P4-R2报告与真实响应保留。

2026-11-28 Phase 4规则语义修复：**144/144 PASS，0失败，exit 0，797.6303 ms**（原132项＋12项）。`node --test tests/social-chat-runtime/*.test.mjs` 全量通过；新增 `phase4-rule-semantics.test.mjs` 使用 `fixtures/phase4-rules-real-samples.json` 中Phase 4保留的原模型文本、原记忆快照及真实手改操作，回放真实SQLite桥和原引擎。覆盖动态system置顶块跨三轮稳定供给、规则移出普通回忆、11条置顶规则不受普通8条预算截断、原设定正文只进入独立指令区、零跨房泄露、同源副本及无原消息ID根条目的消费链屏蔽、多跳与恢复、模型不能伪造父条目、关系印象来源链、原历史和硬关系不改、旧接口无桥使用，以及独立新Node的会话/SQLite/新Prompt全部值一致。

原样回放中的DS第四回复仍未复诵置顶句式，Hydrogen仍保留原“无邮戳”输出；测试检查新指令与来源链，不改写真实失败证据。未调用产品模型、未截图；新提示下的真实遵守由后续有界复验验证。静态前缀本次因正式规则更新变化一次，之后跨时钟、手改和置顶变化保持逐字稳定；`dynamicTailBytes` 现在包含动态system块，原历史稳定性测试相应分开核对历史前缀与动态区段，而不是把新指令当作历史。

Phase 4全量回归：**132/132 PASS，0失败，exit 0，826.2445 ms**（原107项＋新增25项）。执行入口为 `node --test tests/social-chat-runtime/*.test.mjs`；Windows运行时将进程 `TEMP/TMP` 指向 `tests/social-chat-runtime/.tmp/`，SQLite文件、冷读存档与修改前恢复点均在该授权测试目录，无C盘写入。

`memory-v2-bridge.test.mjs` 的15项使用真实 `node:sqlite` 与原 `createMemoryArchive`，覆盖跨房间list/点名读取/search拒绝、人物工具不可换身份、私密动态/评论受众、精确关系来源、rumor/confirmed保真、玩家手改/置顶/屏蔽即时入提示、撤回已读、来源移除撤权、逐维库键与世次隔离、授权debug全世、独立新Node冷读、元数据实际SQLite失败的原子回滚，以及8条/4096字节供给预算。没有改动上游记忆服务。

`workshop-and-radio.test.mjs` 的10项覆盖3/4/5人确定性草稿开玩、题材与玩家原句保真、修订不覆写旧稿、结构/恶意输入拒绝、可选模型插槽的受控替身及原错误、第三作品无损往返/人物隔离/SSR/独立冷读、跨午夜时段与停播倒计时，以及取消调用未知用量的null统计。全部使用模型替身；本棒没有产品模型调用和截图。第三作品的真实实玩与宿主记忆入口安装属于后续消费者验收。

Phase 3全量回归：107项通过、0失败（原91项＋16项）。新增验证动态三种受众、不可见者互动拒绝、人物提示与玩家UI隔离、原有空feed公开语义、模型动态源房间限制、独立新Node全值冷读、自治2步硬上限/冷却/活跃时段/玩家打断及晚到输出拒收，以及v1作品无损分享与恶意输入边界。真实Edge Chromium `158.0.4370.45` 双作品双视口72项DOM检查通过：包含前次40项交互及朋友圈切换、公开/群/好友发帖、点赞开关、评论转义和挂机中玩家发送。证据在 `<RPH_STORAGE_ROOT>/test-runs/social-chat-phase3-20261127/REPORT.md`，零产品模型、零截图。

`node --test tests/social-chat-runtime/*.test.mjs` 包括 R2 的8份真实模型原输出回放、字符串/数组记忆及关系别名落账、原提议诊断、历史错句撤回与纠正的界面呈现、五维 scope 与新 Node 冷读、截止时刻/跨日/时区等时钟边界；测试用模型替身，不调用产品模型。

2026-11-27 R3体验打磨后的全量回归为91项通过、0失败（原86项加5项自然度检查）。R2固定原输出在新会话回放后，校园5条、职场1条字符串记忆全部保存；3项校园和2项职场异形关系提议按原数值增量落账，两段新 Node 全值冷读一致。新增测试保留R3两份林小桃原输出：首答6气泡不被宿主截断，原“私发你俩”仍只投递玩家的1v1房间；新提示约束软上限及唯一收件人，并验证记忆事实强度的存储、搜索、隔离和独立新Node冷读。原输出不被改写成新的模型遵守证据。

同日以真实无头 Microsoft Edge Chromium `158.0.4370.45` 完成双作品、1280×800及390×844四组合DOM实测，40项检查通过。桌面三栏宽度为272/728/280px；手机房间导航390×85px、对话390×759px，打开的信息抽屉290×844px，页面宽度均未超出视口。实际点击切房间、发送、草稿恢复、产品引擎替身撤回与纠正、内置投票及转账/图片占位扩展回调均通过；注入的script与img-onerror逐字作为文本呈现，执行计数和恶意DOM节点均为0。转账和图片是受信注册表扩展夹具，证明渲染/交互/转义入口，不涉及支付或真实图片服务。脚手架、失败首轮原因及最终机器证据见 `<RPH_STORAGE_ROOT>/test-runs/social-chat-ui-dom-20261127/REPORT.md`；全程零模型、零截图，未修改UI源码。DOM证据覆盖盒模型与交互，像素级视觉验收仍归后续消费者。

`node --test tests/social-chat-runtime/examples-and-ui.test.mjs` 检查双作品契约、成员差集、秘密可见性、内置和扩展组件、HTML 转义、玩家界面、独立预览及控制器输入边界。本次Edge已覆盖发送、房间切换、组件回调、草稿保留、卸载与窄屏布局；错误恢复仍由宿主处理原始错误。界面截图需用户明确允许；新自然度提示的真实模型遵守情况、客户端安装和像素级视觉验收由相应消费者在各自授权范围验证。

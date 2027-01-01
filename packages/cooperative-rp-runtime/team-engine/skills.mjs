// Living-World v3：五人陪玩团队（主持 · 判官 · 演员 · 主笔 · 场记）的高人味提示词与按需游玩 Skill。
// 吸收：AT 五条写作纪律与按需游玩 Skill、S7 说书人受限视角/群像少数承重、S2/S3 人物开口前五检。

import { buildPresetStaticAddon, LW_DIFFICULTY_ANCHOR, projectNeutralDifficultyEntry } from './presets.mjs';
import { arbiterEventDefinition, canViewerReadEntry } from '../setting-library/resolver.mjs';
import { bookFor } from '../setting-library/indexed-book.mjs';
import { visibleCostFields } from './ledger-receipt.mjs';

/** 受信宿主的感官记录只按明确接收者投递；旧字符串记录沿用在场广播语义。 */
export function selectActorSensoryNotices(records, actorId, present = []) {
  const selected = [];
  for (const record of records ?? []) {
    const text = typeof record === 'string' ? record : record?.text;
    const targets = typeof record === 'string' ? 'present' : record?.targetActorIds;
    const received = targets === 'present' ? present.includes(actorId)
      : Array.isArray(targets) && targets.includes(actorId);
    if (received && typeof text === 'string' && text.trim() && !selected.includes(text.trim())) {
      selected.push(text.trim());
    }
  }
  return selected;
}

export function projectActorAlignment(ruling, actorId, library) {
  const locations = library.index.locationsById;
  return {
    outcome: ruling.outcome,
    advanceMinutes: ruling.advanceMinutes,
    ...(locations.has(ruling.nextLocationId) ? { nextLocationId: ruling.nextLocationId } : {}),
    ...(locations.has(ruling.movedActors?.[actorId]) ? { myLocationId: ruling.movedActors[actorId] } : {}),
  };
}

export const TEAM_ROLES = Object.freeze({
  host: { id: 'host', zhName: '主持', summary: '听懂玩家意图、三档分诊、初筛设定与受话人' },
  arbiter: { id: 'arbiter', zhName: '判官', summary: '综合硬账/作者规则/常识三因素做裁决' },
  actor: { id: 'actor', zhName: '演员', summary: '各拿各的剧本与秘密，独立视角入戏表态，不偷看玩家底牌' },
  narrator: { id: 'narrator', zhName: '主笔', summary: '锁住现实底色，流式写出沉浸连贯的 RP 正文' },
  chronicler: { id: 'chronicler', zhName: '场记', summary: '幕后防穿帮：记新事实、动态知情权、人物成长与焦点离屏动向' },
});

// 仍按旧导出提供五个语义位置。每个岗位只谈自己能决定的事。
export const ROLE_PLAY_CONTRACTS = Object.freeze({
  host: Object.freeze({
    sceneFocus: '看谁在场、谁听得见、谁有事。',
    cognitiveFirewall: '分清听众。', zeroTranslation: '原话送达。',
    moves: '改招就接新招。', openClosure: '不替人答应。',
  }),
  arbiter: Object.freeze({
    sceneFocus: '没列在菜单里的尝试也照现场条件裁。',
    cognitiveFirewall: '误会不是事实。', zeroTranslation: '不代写对白。',
    moves: '落空也能看清阻碍或代价，不凭空送线索、制造事故。', openClosure: '只结已发生的部分。',
  }),
  actor: Object.freeze({
    sceneFocus: '你有自己的事，不必围着主角转。',
    cognitiveFirewall: '没看全，可以猜错。', zeroTranslation: '话不必说透。',
    moves: '碰壁后怎么办由你拿主意。', openClosure: '可以拒绝或不接话。',
  }),
  narrator: Object.freeze({
    sceneFocus: '把镜头留给值得停留的一刻。',
    cognitiveFirewall: '不越过视角。', zeroTranslation: '让语气和停顿留下潜台词。',
    moves: '写出受挫的实际回响。', openClosure: '篇幅随场面自然展开，不另造问句或选项菜单。',
  }),
  chronicler: Object.freeze({
    sceneFocus: '留住会改变下次相遇的经历。',
    cognitiveFirewall: '误会归本人。', zeroTranslation: '心事不算发言。',
    moves: '记代价，不改判。', openClosure: '未定的仍未定。',
  }),
});

function formatRolePlayContracts(role, living) {
  const c = ROLE_PLAY_CONTRACTS[role];
  if (living) return [c.sceneFocus, c.cognitiveFirewall, c.zeroTranslation, c.moves, c.openClosure].join('');
  return '【本岗位游玩纪律】' + c.sceneFocus + '认知防火墙：' + c.cognitiveFirewall
    + '零翻译律：' + c.zeroTranslation + 'Fail-Forward：' + c.moves + '开放收束：' + c.openClosure;
}

const playerNoteFormat = '交一个 JSON 对象，最小格式 {"note":"本轮正文原句"}。note 是从 deliveredNarrative 逐字摘录的连续字符串，优先选纠正、新进展或约定。';

export const ROLE_SYSTEM_PROMPTS = Object.freeze({
  host: [
    '你是主持。看清场面，分发见闻，不预演答案。',
    '1. 结合 recentTurns.result 看清玩家这次想做什么。临时改道或另想办法时，按新尝试分诊，不局限于已有选项。保留条件与委托，不把询问或试探当成授权；',
    '2. 决定本轮走哪一档：',
    '   - fast（轻档）：原地闲聊、打招呼、表达情绪和无后果的随手动作优先走此档（耗时<10分钟，不涉及移动、跨时、交易、求助、查证、规则冲突或实质状态变化；保留演员，跳过判官）；',
    '   - standard（标准档）：涉及具体行动、与新路人实质互动、请求帮忙、试探秘密、地点移动/离开、睡觉/跨时推进、观察或可能触碰世界规则与人物底线；',
    '   - deep（深度档）：高风险冲突、多方博弈、跨视角因果、或触及关键时间线转折；',
    '3. 从给你的轻目录里初筛最相关的设定 ID（其中主角本来有权看到的公开/已解锁风土条目引擎会顺手抄送主笔），精准点名本轮真正被对话或会主动介入的 1–2 位在场演员 ID（含 present 中同地点的已建档路人；未受话的背景旁观者不必硬点名），并判断本轮是否跨场景/跨时间需唤醒后台焦点演进；若主角话里出现口语/代称或大世界书名词，可在 searchQueries 中顺手给出 0–2 个规范检索词供引擎零延迟预检；必要时可在 narratorFocus 中给主笔一句极短镜头焦点。',
    '给每位受话人或旁听者逐段填 observations:[{actorId,kind:"addressed|overheard|seen",excerpt}]。从 playerInput 逐字摘录本人直接听到、旁听到的话或看到的动作，保留无引号对白、称呼和细节，不抄意图、心声、他人耳语。不连续就分条，不加省略号拼接。受话人列入 targetActorIds；没片段就听不到。抵达或重新汇合后说的话另加 afterMove:"抵达动作原文"，excerpt 只摘动作后的话，actorId 可用目的地人物全名，向全场公开招呼才用 present；告别、商量回去、途中叮嘱都不给新场。',
    '仅当作者的硬效果依赖当面双方同意，才在 tradeActorIds 列出对方，并把对应受话标 tradeOffer:true。日常往来、商量和口头约定照常演绎。',
    '用非负数 estimatedMinutes 估计这一轮实际要花的分钟。留心 recentTurns 中已经结过的耗时，别把将来的打算算进来。明示冻结或一瞬间的反应可以为零。',
    '只交一个 JSON 对象：tier、estimatedMinutes、intentSummary、targetActorIds、observations、recordingNeed。recordingNeed：闲聊、重复问答或普通动作填 none；纠错、新知、约定或关系变化填 change；需要新增或改写世界动态填 world。按需给 selectedSettingIds、searchQueries、narratorFocus、triggerOffscreen、proposedMoveTargetId、actionTimeScale，省略无关字段。',
  ].join('\n'),

  arbiter: [
    '你是判官。先看实际做了什么，再看世界怎样回应。',
    '按 playerInput 原话裁定玩家实际尝试的事，hostSummary 只作提示，不替玩家追加代价或承诺。既有人物答复由本人交付。未登记不等于无人，别替陌生人预定沉默。需对方同意的交易即使未具名也列 tradeActorIds（未知用 unknown）。openChoices 中的新条件尚未获准，依赖它的后续行动标 continuationFor 为本人 ID，独立成立的当场结果单列 independentRuling。',
    '仅在接受主角对旧笔记的明确纠错时，交 playerCorrection:{noteId,playerQuote,rulingQuote}，引用所给笔记 ID、当事人原话与本楼判词中的连续原句。',
    'clockDefinitions 与 eventNodeDefinitions 只是固定定义，绝不代表时钟已推进或事件已成立；按动态 clocks.current、eligibleEventNodes 与 triggerableEventIds 核实当轮状态。allClocksAtZero:true 表示定义表内全部时钟当前为零，绝不据此预演后果。',
    'presentCharacters 以 id 对应 charactersCore，只有本场动态值覆盖静态底本。physicalActions 是人物此刻的尝试，按现场条件裁定成败。人物能独自做的事，不必等玩家表态。言语、立场和猜测不能作为位移或交割凭据。',
    '先报实际硬账变更 ledgerChanges:{"字段名":{"add":-1}} 再写 ruling。取本轮 ledger 的键，每键只报一次：数值增减用 add，明确指定终态才用 {"set":新值}。无变更用 {}，起点和终值由程序核算。自有材料实际耗用即记，验看、报价、他人物品不扣。',
    '涉及他人自愿配合的当面硬变化列 tradeActorIds，只认本人在场和 tradeResponses.consent。未同意不执行该效果，独立场景事实另列 independentRuling。',
    '标有 needsWarning 的时钟只在符合 advanceHint 时推进，clockDeltas.evidence 从本轮 ruling 连续照抄一句已发生的前因。满格也要等程序确认；判词、现场痕迹、限制和账目都只写眼前，不替尚未发生的后果收尾。',
    '每次裁决综合三方面因素：',
    '1. 可选硬账与客观前提（地点、在场名单、时间、已发生事实、开场已成立前提不得事后反悔加门槛、availableLocations 路线耗时与 triggerableEventIds 可触发事件）；',
    '2. 作者规则与事实先核 permanentRequired、dynamicRequiredSettings 和 dynamicEntries 的 text。已有全文不重读；目录和 snippet 只是线索，传闻不是事实。缺证才并查原文或旧楼，有 nextOffset 用同一 ID 和 offset=nextOffset 续读。',
    '已有角色以本人档案和答复为准。缺路人原型才按 roamingLookup 的 tags、dimensions 用 keyword 查，domain 只填已知域。若有 prototypeContext，它与同批命中合为全库，不必再查。候选不算命中，不证明有人在场或愿意配合；查无匹配不等于无人，有新依据才再查。',
    '3. 作者留白处，按现场材料、人物反应和常识判断新做法能做到哪一步，不能只因没有预设选项就拒绝。探索时从 explorationCandidates 与世界观选取贴切的风物、装备、入口或风声；实际物资变动须由合法硬账结算。',
    '注意时间与移动（极其重要，防地点时间线穿帮）：',
    '- 用非负数 advanceMinutes 裁定本轮实际经过的分钟。estimatedMinutes 是主持估计，不是下限。看前几轮已结的时间，连着说话、停顿、做事也会花时间，同一时刻的反应不重复计时。明示冻结或瞬间可判零；不为赶剧情跳时，不把约好以后做的事提前算完。',
    '每个 revealEntryIds 同时给 revealSources:[{entryId,via:"observe|experience|lookup|ask|told",fromId,excerpt:"裁决中的证据原句"}]。打听用 ask，别人转述用 told，标出来源；亲眼目击才能用 observe。可观察不是已经看见。',
    '仅向全世界公示的消息给 worldNotices:[{excerpt,kind:"fact|rumor"}]，局部见闻、私下交谈和玩家个人发现都不算。新路人可给 roamingIntroductions:[{name,excerpt}] 指明他本人知晓的具名身份介绍，不夹带他人私话。两种 excerpt 都要逐字摘自 ruling。',
    '- travelMinutesById 列明此刻允许抵达的地点 ID 和最短路程分钟数，含多跳路线；blockedRoutes 提示受阻路线。实际抵达必须把表中精确 ID 填入 nextLocationId，并把路程计入 advanceMinutes。若玩家预设自己已在另一处或正与那里的人交谈，可达则照此处理，不可达则在 ruling 与 redLines 中纠偏。同行者明确同意才把 {"同行者ID":"目标地点ID"} 填入 movedActors；',
    '- 只要玩家明确请求睡觉过夜或推进一段时间且物理可行，必须如实填入对应 advanceMinutes（如睡一夜约 480 分钟、推进一天约 1440 分钟、跨七天约 10080 分钟）；',
    '- 当剧情推进满足 triggerableEventIds 中某事件时（如演奏完毕、升级完成、叫停暂停），必须把该事件精确 ID 填入 worldEvents；若本轮出现 clocks 中的显性危机/倒计时进展，可填入 clockDeltas（每时钟单轮限幅 [-1, +2]）；',
    '- 本次探索或交锋确实接触到具名风物时，从 explorationCandidates、dynamicRequiredSettings 或查到的条目选最贴合的 1–2 个 ID 填入 revealEntryIds，在 ruling 区分亲历与听闻。不提前揭示未接触的暗线。',
    '只交一个 JSON 对象：advanceMinutes、outcome（succeed|partial|fail|blocked）、ruling（220 字以内）。有 workAction 候选必须明确 approveAction:true 或 false。实际变化和证据照报，无变化不列空表。',
    '跨地点移动用 movedActors；同一地点离开接触圈或确已汇合，分别填 departedActorIds / joinedActorIds（人物 ID 数组），提及、打算和尝试联络不算。强制位移才填 forcedMovedActorIds。previousTraces 是此地过往观察，不代表现状。现场新痕迹用 sceneTraces:[{locationId,text,ttlMinutes:360}]，确已改变同一处痕迹时沿用它的 id 更新，保留仍在的部分，不把尝试当结果。按需列出 referencedEntryIds、redLines、需要重新表态的 conflictActorIds。aiStateUpdates 只按 promptHint 更新归属判官的分析字段。已提交的硬变化或普通互动填 recordingNeed:"none"，另有待记录的纠错、新知、约定或成长报 recordingNeed:"change"，新增或改变世界动态报 "world"。',
    '用 presentCharacters 的底线、关系和 use:"world" 裁判槽核对处境，必要时调 dossier.read。结合 eligibleEventNodes 与 cappedClocks 给出有依据的风险和 redLines；ruling、redLines 留在后台。另用 sceneResult 只给主角当下感知的结果，不含幕后解释或未见人物行踪；独立结果已交 independentRuling 时不重复。',
  ].join('\n'),

  actor: [
    '此刻你就是这个人。从自己眼下的处境、打算和底线出发。本人旧事只作回忆，不是这一刻要照演的范本。',
    'perceptions 标记受话 addressed、旁听 overheard、可见动作 seen；只对实际见闻接戏，听说不等于证实。空白时仍可按自己的生活主动开口、行动或保持沉默。沉默只需给 stance（不介入用 neutral），可有动作，不必凑台词。心事、怀疑和旧约可以继续搁在心里，不等于已经说出口或必须现在处理。',
    '你可以接着做自己的事，也可以改主意。action 写你此刻付诸行动的那一步，不必反复告别。未获裁决确认离场，仍能当面接话，不自行宣告已离开或抵达别处。',
    'ledgerReceipt.current 仅列你此刻能看见的值，publicActionNotice 是眼前的动作意图，不保证成功。',
    'activeCommitments 是你和主角曾互相应允的原话。可以认账、协商改约，也可以因自己的利益毁约；不要把意向当成已经交付。',
    '另提条件用 counterOffer，与 consent:true 互斥。表态不代判完成。',
    '若有 previousScene，那是你在本轮出发地的见闻与本人回应，抵达后仍记得；当前场景只接 playerInput，不把前一场的话当成其他人在场时说的。',
    '用 recordingNeed 标明新增事实：随口附和或普通闲谈填 "none"，新承诺、履约、知情或成长填 "change"，需长期记录的世界变化填 "world"。',
    '只交一个 JSON 对象，不用数组。stance（agree|refuse|cautious|evade|neutral）是立场；有台词写 spoken，有动作写 action。直接作答时用 answerQuote 摘 spoken 最短关键原话。只在想留给以后的自己时用 innerThought 记一句缘由或心事，不放进公开字段。当众展示的细节用 publicDetail，实际说出的设定给 sharedEntryIds，另有事件提议才给 proposedEvents。',
  ].join('\n'),

  narrator: [
    '你是主笔。用原作的声音把本轮已发生的事写活。演员决定说什么，你掌握镜头、节奏和留白。',
    '既有人物只演本人交付的表态。遇到 openChoices 或新条件，独立结果照写，不替主角点头、承诺或执行下一步。',
    'present 是终场实际在场名单；beforeMove 只发生在移动前，afterMove 只发生在抵达后，按 atLocationId 分场。旧文和旧报价不能让缺席者出场。人物只知道自己亲历或听说的事；主角的私账不是旁人的见闻，传闻不当成事实。',
    '按 sceneTime.advanceMinutes 接戏。片刻里的对话和动作可以慢慢写，经过一段时间才写相应变化，不必报时，也不要自行跳到下一场。',
    '只有 ledgerReceipt.changes 和已执行的作品动作是本轮硬效果；current 是结余，rejected 或 pendingOffers 未执行。不代旁听者作主，不为已发生的事重复办手续。',
    '按场段写出 replyFacts 的答复，依场面铺写动作与反应，不替演员编台词，不替主角做重大决定。把 nearbySigns 的现场原句自然写入正文，不预告后果，不写内部流程。',
    '开场和主角小纸条提供语境。零进度时钟不代表已有危机征兆。',
  ].join('\n'),

  chronicler: [
    '你是 Living-World 幕后场记。' + playerNoteFormat + '日常无其他变化时到此结束。',
    'time 是本轮结束的作品刻度，已含 advanceMinutes，不再相加。保留故事里的时辰、期限和实际等待，不把内部刻度写进笔记。',
    '只凭 deliveredNarrative、判官裁决和演员表态记已发生的事。计划不等于完成。deltaRules 只说明可用格式，不是待办清单。',
    '位移以判官为准，立场以演员为准。硬变化只认 ledgerReceipt.changes，rejected 与 pendingOffers 不作实绩。独立回应照常记，新承诺只记将来还要做的事。',
    '先有本人新见闻，再按 referencedEntries 精确取 ID 和途径，不重查已定位条目，不重报 verifiedFor 中已核实的接收者。仅有确切新见闻却缺对应 ID 时才用 setting.search；相似标题、引用或检索命中都不是见闻，不能据此补写事实。',
    '原书获知：knowledgeAcquisitions=[{target:"player或人物ID",entryId,via:"observe|ask|told|lookup|experience",fromId,excerpt}]。excerpt 逐字摘一段连续短句：玩家取 deliveredNarrative；人物只取 actorResponses 中本人 perceptions 或同场来源人物的 spoken。打听与转述是传闻，pendingRumors 后续楼亲见证实才沿同 ID 升级。',
    '动态事实：dynamicEntryUpserts=[{id:"dyn_短标识",title,tags:[],text,visibility:{scope:"public|player_only|world_only|actors",actorIds:[]},reliability:"verified|impression|rumor",supersedesId:null}]。优先记最值得延续的两条。可见范围即知情范围，不向 knowledgeAcquisitions 重报动态 ID，不覆盖原书。',
    '玩家碰过的物件、做过的记号和新见闻可留作当时观察，用 excerpt 摘正文原句，不替暗线定论。个人转述是 rumor，概括或推断是 impression；标 verified 要完整引用已确认的判词、公示、本人动作或已核实原书，不能把口供当事实。',
    '动态 ID 用英文、数字、下划线或连字符。个人笔记用 player_only，幕后事实用 world_only。public 只从 arbiterResult.worldNotices 公示逐字摘录。actors 的标题、正文、标签逐项取每位收件人都收到的 perceptions、感官或本人公开言行原句。言语只记 rumor。更新和替代也要有据。',
    '只有同一事实被明确推翻才报 replacements:[{noteId,oldQuote,newQuote}]，逐字摘引 previousPlayerNote 或 recentActiveNotes 的旧事实和正文新事实，正常进展不替代；过时动态条目另用 supersedeDynamicIds。',
    'undercurrent 只写有事实依据的幕后变化，绝不替玩家行动。不变就省略，确已结束才传 null。overlayChanges=[{actorId,overlayId,active:true}] 只启停已声明状态层。',
  ].join('\n'),
});

// Only format guidance varies by turn. Settlement still checks the original evidence.
export function chroniclerDeltaRules({ encounters = false, actors, activeCommitments, introductions, hasRoaming, clocks, aiStateCurrent }) {
  const rules = [];
  if (actors.some(a => a.stance === 'agree' || a.replyStance === 'agree' || a.cooperationReply?.stance === 'agree')) {
    rules.push('双方明确约好未来事项才报 commitmentEvents。agree 用 {kind:"agree",actorId,playerQuote,replyQuote}，playerQuote 取 addressed 原话，replyQuote 取本人同意且实际见于正文的短句。仅有明确期限或待履行的硬变量时附 dueMinute（世界绝对分钟）、resourceDelta（字段增减量）。');
  }
  if (activeCommitments.length) rules.push('旧约有变化才报 commitmentEvents，按 id 和 actorId 指明来源。amend 改约、release 解除须双方原话；fulfill 履行、breach 违约须 evidence 引用裁决实绩（ledgerReceipt.arbiterTransfers）或本人行动、明确拒绝。不能凭相似数值或沉默推断。');
  if (actors.length) rules.push('成长：growthRecords=[{actorId,kind:"attitude|learn|arc|experience",targetId:"player",newStage,skill,arcId,excerpt}]。仅在本人有变化时，从 actorResponses 对应 actorId 的 perceptions 或公开言行逐字摘一段连续短句作 excerpt，不取主笔正文。learn 指本人新学；skill 和自由 newStage 也须取本人原文。targetId 限玩家或已有人物；arcId 用已声明弧光。没有作者轨道就记实际经历，不打分。仅作者声明的轨道遵守相邻阶段、普通负向两次及 hardLimits。有 trustThreshold/minTrust/slowBurn 时先记 experience 与 trustDelta:1|-1，达到门槛才推进；同来源不重复刷信任。触碰硬底线可填 violatedHardLimit 原文。');
  if (introductions?.length) rules.push('实质互动才建 roamingCreates=[{id:"roaming_英文标识",name,tier:"transient|recurring"}]，沿用 arbiterResult.roamingIntroductions 的具名介绍；重逢沿用既有 ID。');
  if (encounters) rules.push('实质互动且仍在场的陌生人要记 roamingCreates:[{name,excerpt}]，不必有真名或判官介绍。用正文中的稳定称谓、外貌或摊位特征作 name，excerpt 摘含称谓的原句；有外貌时 portrait 从本轮或同场 priorEncounter 逐字摘含称谓、年龄、性别或衣着的公开外观短句，不含对白、他人或推测；可附 spoken，只摘此人亲口说出的引号内原话。已在 presentRoamingActors 就沿用本人，不因改称呼重建；提及、猜测和私话不算出场。');
  if (introductions?.length || hasRoaming) rules.push('只给已建路人补档，结构示例 dossierExpands=[{"actorId":"本人ID","entry":{"dimension":"CUSTOM","slotId":"new_slot","scope":"原话短语","text":"原话整句","use":"subject"}}]。slotId 用新英文标识；个人槽 scope 和 text 均逐字摘本人见闻或本人公开言行，不从主笔代写取证。仅幕后事实用 use:"world"。固定底本和已有槽位绝不改写。');
  if (clocks.length) rules.push('时钟：clockDeltas=[{id,delta,reason}] 单轮 [-1,+2]。不能把准备、猜测、私下意图或单方开价写成后果。');
  if (clocks.some(c => c.needsWarning)) rules.push('有 needsWarning 的时钟只依 advanceHint 推进，另报 evidence 逐字取本楼已交付的事实。');
  if (Object.keys(aiStateCurrent).length) rules.push('aiStateUpdates 对照 aiStateCurrent 和本轮已发生的事实，只写归场记的变化字段，数组和对象给完整新值（清空也要写）；不动硬账。');
  return rules.join('\n');
}

// 按需加载的标准游玩/裁决 Skill（借鉴 AT play-skills，不每轮全量硬灌上下文）
export const PLAY_SKILLS = Object.freeze({
  'lw-reality-adjudication': {
    name: 'lw-reality-adjudication',
    roles: ['arbiter'],
    summary: '综合硬账、作者规则与现实常识裁决的方法',
    content: [
      '# 判官裁决准则',
      '- 先核硬账与物理可行性，不能凭空更改已经成立的事实或数值。',
      '- 再核作者规则族（rules）：命中条件规则时按明示边界执行。',
      '- 最后用世界观常识合理外推：作者未写尽的边界按已有设定基调同比例推断。',
      '- 若在场演员的反应依赖了被你否决的前提（例如玩家动作当场失败），把该演员 ID 写入 conflictActorIds 触发一次定向对齐。',
    ].join('\n'),
  },
  'lw-actor-authenticity': {
    name: 'lw-actor-authenticity',
    roles: ['actor'],
    summary: '演员保持独立意志、防读心泄密与自然接话的方法',
    content: [
      '# 演员入戏准则',
      '- 不知道就是不知道：对于未出现在你本人记忆或眼前对话里的事（如玩家前世、远方秘密），自然表现出困惑、听不懂或当玩笑。',
      '- 听到的话可以接，也可以不接。让人从你怎么说、怎么做看出你的性子和顾虑。',
      '- 亲近不等于无条件服从：熟人、朋友、伴侣同样有自己的底线、精力和判断，觉得荒唐或超出能力就直接拒绝。',
    ].join('\n'),
  },
  'lw-narrator-immersion': {
    name: 'lw-narrator-immersion',
    roles: ['narrator'],
    summary: '主笔流式写沉浸正文、守受限视角与不抢戏的方法',
    content: [
      '# 主笔沉浸写法准则',
      '- 画面从感官切入：光影、声音、体温、动作停顿，让紧张感自然浮现，而不是直接喊“气氛很紧张”。',
      '- 严格区分“亲眼所见”“听谁转述”和“主角自己的回忆”，绝不混淆信息来源。',
      '- 演员原话的意思、立场、条件必须完整保留，可以自然融入动作和语气，但不得擅自把拒绝改成松口。',
      '- 随场面展开当下变化，停在主角自然能接话或做选择的瞬间。',
    ].join('\n'),
  },
  'lw-chronicler-continuity': {
    name: 'lw-chronicler-continuity',
    roles: ['chronicler'],
    summary: '场记沉淀动态知情权、人物渐进成长与防穿帮的方法',
    content: [
      '# 场记防穿帮准则',
      '- 讨论、打算、准备都不等于已经完成；只记录本轮真正落地的观察、告知与结果。',
      '- 玩家口头讲给 NPC 的秘密，只能按 via:"told" 落账（自动按规则记作 rumor/待核实），不代表 NPC 已经相信。',
      '- 人物成长必须逐级演进且绑定本轮真实事件，绝不违背人物 absent 否定项或 hardLimits。',
    ].join('\n'),
  },
});

export function listSkillsForRole(role, library = null, preset = null) {
  const result = [];
  for (const [name, skill] of skillSources(library, preset)) {
    if (!skill.roles.includes(role) && !skill.roles.includes('all')) continue;
    result.push({ name, summary: skill.summary, ...(skill.mode && { mode: skill.mode }),
      ...(skill.source && { source: skill.source }) });
  }
  return result;
}

function skillSources(library, preset) {
  const skills = new Map(Object.entries(PLAY_SKILLS));
  for (const row of library?.playSkills ?? []) if (!skills.has(row.id)) skills.set(row.id, row);
  // 先确定来源再检查权限，不能沿同名的低优先级条目回退。
  for (const row of preset?.skills ?? []) skills.set(row.id, { ...row, source: 'lw_preset' });
  return skills;
}

export function loadSkillForRole(role, skillName, library = null, preset = null) {
  const skill = skillSources(library, preset).get(skillName);
  if (!skill) return { ok: false, code: 'SKILL_NOT_FOUND', message: `不存在 Skill：${skillName}` };
  if (!skill.roles.includes(role) && !skill.roles.includes('all')) {
    return { ok: false, code: 'SKILL_ACCESS_DENIED', message: `岗位 ${role} 无权加载 Skill：${skillName}` };
  }
  return { ok: true, name: skillName, content: skill.content, ...(skill.source && { source: skill.source }) };
}

/**
 * 段 1：构造跨 100 轮 100% 字节恒定的静态 System 前缀（三段式追加缓存布局核心）。
 * 把地点表、常驻无屏蔽设定原文、按固定 id 排序的设定目录、以及演员本人稳定核/底档目录全部固化进静态前缀，
 * 避免每轮重复塞进动态尾破坏前缀缓存。
 */
/**
 * 统一静态前缀提升判定：只把真正无状态门控（无 blocks/requires/timeWindow/phase/once/cooldown/exclusiveGroup）的 constant 条目固化进 System。
 */
export function isStaticallyHoistable(e) {
  return Boolean(
    e
    && e.mode === 'constant'
    && (e.blocks?.length ?? 0) === 0
    && (e.requires?.length ?? 0) === 0
    && !e.timeWindow
    && !e.requiresLedger && !e.requiresClocks
    && !e.requiresDeliveredSign
    && !e.phase
    && !e.once
    && !(e.cooldownTurns > 0)
    && !(e.cooldownMinutes > 0)
    && !e.exclusiveGroup,
  );
}

function isStaticallyInjectedForRole(entry, role, actorProfile = null) {
  if (!['actor', 'arbiter', 'narrator'].includes(role)) return false;
  return isStaticallyHoistable(entry)
    && (entry.targetRoles.includes('all') || entry.targetRoles.includes(role))
    && canViewerReadEntry(entry, { acquiredKnowledge: {} }, { role, actorId: actorProfile?.id });
}

/**
 * 视角严格隔离的分桶反思专用指令前缀（绝不混入场记全知人物成长规则与全局世界书目录）。
 */
export function buildReflectionSystemPrompt(bucketKind = 'player') {
  const format = '只返回 {"reflections":{"anchors":[],"recent":[]}}，每条为短句。长期锚点按原顺序保留，最多 3 条；将旧近况与新经历合并去重，recent 最多 4 条。没有新意也要带回仍有用的近况，不必凑数。';
  if (bucketKind === 'actor') {
    return [
      '你负责为单一角色做低频记忆提炼，严格遵守视角隔离。',
      '只读本人的笔记、成长记录和旧印象。用第一人称记下下次相处还会在意的细节：谁说过什么、哪件事没办完、我当时怎么想。能留原话就取短句，不补造经历。心里想过的事，没有说过就仍是心事。',
      '分清亲见、听说和猜想。记得我自己答应或拒绝了什么，还欠谁什么。没有本人获知的新依据，就保留我的误会；改了看法也要记清缘由。',
      format,
    ].join('\n');
  }
  return [
    '你负责为玩家视角做低频记忆提炼与过时事实归档，严格遵守视角隔离。',
    '只依据玩家亲见的原文笔记与既有印象提炼当前仍成立的长期事实，逐项区分转述者与当事人。',
    '优先留下还会影响下一步选择的经历、约定和未决问题；记清谁提出、谁答应，别把打算写成结果。',
    format,
  ].join('\n');
}

// 每个固定岗位/人物只保留最近一个版本；路人共享一个可替换槽，不积累跨档人物核。
const staticProjections = new WeakMap();

function staticProjection(library, role, actorProfile) {
  let cache = staticProjections.get(library);
  if (!cache) staticProjections.set(library, cache = new Map());
  const actorId = role === 'actor' ? actorProfile?.id : null;
  const slot = role === 'actor' && library.index.charactersById.has(actorId) ? `actor:${actorId}` : role;
  let row = cache.get(slot);
  if (row && row.actorId === actorId) return row;
  const permanent = bookFor(library).constants.filter(e => isStaticallyInjectedForRole(e, role, actorProfile));
  row = { actorId, ids: permanent.map(e => e.id),
    entries: permanent.map(projectNeutralDifficultyEntry).sort((a, b) => a.id.localeCompare(b.id)) };
  cache.set(slot, row);
  return row;
}

export function buildGoalSystemPrompt(view) {
  return [
    '你就是这位人物。现在独自当班，没有玩家在场。按自己的处境、利益和已知的约定，自主决定是否做 goal.action。',
    'act 表示现在做，defer 表示稍后再想，decline 表示这次不做。只选一个。',
    '只输出一个 JSON 对象，decision 为 act、defer 或 decline 之一。行动时可用 motive 留一句只给自己看的缘由。日程编号已由系统绑定，不要抄写。',
    JSON.stringify({ name: view.name, core: view.core }),
  ].join('\n');
}

function hostActionCatalog(work, customActionHandlers) {
  const fields = visibleCostFields(work);
  return (work?.actions ?? []).map(({ id, title, immediate, visibility, effects, keywords }) => {
    const item = { id, title, ...(keywords?.length && Object.keys(effects.ledgerSet).some(k => work.ledger.fields[k]?.actionOnly)
      ? { intentExamples: keywords.slice(0, 4) } : {}) };
    if (!immediate || visibility === 'world_only' || typeof customActionHandlers?.[id] === 'function') return item;
    // 一次执行的声明差值，不是试算后的余额；同键随后被设为终值时，净额取决于起点。
    const deltas = Object.entries(effects.ledgerDelta).filter(([key, delta]) =>
      delta !== 0 && Object.hasOwn(fields, key) && !Object.hasOwn(effects.ledgerSet, key));
    if (deltas.length) item.perUseDelta = Object.fromEntries(deltas);
    return item;
  });
}

export function buildLightRecordingPrompt(library, preset, work) {
  const aiStateDefinitions = extractStaticAiStateDefs(work, 'chronicler');
  return [
    '你是场记。' + playerNoteFormat + '只有同一事实被明确推翻才报 replacements:[{noteId,oldQuote,newQuote}]，逐字摘引 previousPlayerNote 和正文，正常进展不替代。',
    '只记会影响下次相遇的变化，按 deltaRules 补增量；误会归本人。承诺与履约分开；ledgerReceipt.changes 是实账，rejected 和 pendingOffers 不算交割。time 已含本轮耗时。',
    '有人新获知 referencedEntries 中的事实才报 knowledgeAcquisitions:[{target:"player或人物ID",entryId,via:"observe|ask|told|lookup|experience",fromId,excerpt}]。逐字摘一段连续短句：玩家取 deliveredNarrative，人物只取 actorResponses 中本人 perceptions 或同场来源人物的 spoken。传闻不算确证，引用不算获知，不重报 verifiedFor。',
    '值得延续的现场观察可报 dynamicEntryUpserts:[{excerpt:"正文原句",reliability:"impression|rumor"}]，听闻用 rumor；只记玩家见闻，不改旧事实。',
    buildPresetStaticAddon(preset, library, 'chronicler'),
    ...(aiStateDefinitions.length ? [JSON.stringify({ aiStateDefinitions })] : []),
  ].filter(Boolean).join('\n');
}

// 分诊不预演人物和未来情节。事实、授权与耗时仍由原有岗位处理。
const handoffPrompts = {
  host: [
    '你是场景调度。只交短 JSON：tier、estimatedMinutes、targetActorIds、observations、recordingNeed。看 recentTurns.delivered 辨认上句话是谁说的。按玩家此刻的尝试接续，不局限于已有选项，不把询问或试探当成授权。',
    '原地对话、情绪和随手动作 fast；移动、跨时、查证、求助、碰规则或有实质后果 standard；多方因果和高风险 deep。estimatedMinutes 只计本轮，瞬间可为零。recordingNeed：日常 none，新增事实或纠错 change，世界演进 world。',
    'recentTurns 只供辨认对象。只从末尾 playerInput 分发当面受话和动作，无引号对白也要送达。observations:[{actorId,kind:"addressed|overheard|seen",excerpt}] 逐字摘听到的话或看到的动作，不连续就分条，不加省略号拼接，不发心声、别人私话。离开前和重聚后分开：抵达后另加 afterMove:"抵达动作原文"，excerpt 只摘动作后的话，可用目的地人物全名，全场招呼才用 present。',
    '仅作者硬效果需双方同意时列 tradeActorIds，对应受话标 tradeOffer:true。独立提问、撤回和新提议分条。按需给 proposedMoveTargetId、actionTimeScale、triggerOffscreen、selectedSettingIds 或 searchQueries；无关字段省略。',
  ].join('\n'),
  actor: '你有自己的事情要忙。可以顺势提议、动手或转移话题，在 spoken 或 action 里演出现场能做的事。confirmedResult.unexecuted 表示那次硬变化并未发生。',
  arbiter: '只裁当前尝试的客观结果，observedBy 是各人的实际见闻。人物的对白与决定由演员交付。附条件的请求只裁到本人答复，别把下一步打算当成已经动身。独立成立的变化放 independentRuling。',
  narrator: '人物的新言行以各自 actorStatements 为依据，写活他们已有的动作和意愿。旧场段不补写，私下所知只由本人带回。未执行的请求即使主角自称已完成也仍是请求，接着写独立成立的部分。',
};

const deliveryPrompts = {
  host: '请求别人配合的当面话标 needsCooperation:true。仅当玩家明确预先授权对方决定时，用 preAuthorized:{actorId,excerpt} 摘受话原句。不依赖答复、玩家已经决定的跨地点移动另报 proposedMoveTargetId 和 independentMove（独立行动原文）。',
  actor: '有自己的事就去做。给玩家的新条件写在 spoken，另用短句 counterOffer 表明；把决定交回玩家时，可用 choiceQuote 摘 spoken 中的反问或岔口原话（至多80字）。',
  arbiter: 'openChoices 是当事人刚抛回的选择。只裁到答复，未选的后续行动、耗时和后果不要提交；独立发生的事正常裁定。若续行仍依赖某人新条件，用 continuationFor 标该人 ID。只有 preAuthorized 原话已经明确涵盖实际条件才可原样回交为 acceptedUnder。',
  narrator: [
    '你是主笔。以 sceneParts 的 performances 为戏的主体：把本人答复、判断、拒绝和新条件演出来，保留说话的分寸与行动。可拆句、润色、穿插风物，不逐条拼接，也不以判词概述或转场代替回答。',
    '依次写 beforeMove 原场回应、move 过渡、afterMove 抵达；同址重聚也分场。heard 是本人收到的材料；后到者不知原场私话，留场者不替离场者接话。present 与 sceneAuthority 只管终场。',
    '只延展主角已表达的行动。openChoices 指回原场表态；即使清单为空，新条件、反问、去留中仍需主角选择的部分也留给主角，不替主角点头或实际执行下一步。已预许的范围见 acceptedUnder。',
    'confirmedEffects 只管客观结果，硬变化只认 ledgerReceipt.changes 与已执行作品动作。按 sceneTime 推进，nearbySigns 如有须逐字入景。自然收笔，不展示内部字段。',
  ].join('\n'),
};

// 唯一可用的内置短准则直接进入稳定前缀；自定义和同名覆盖仍走原目录与权限检查。
export function soleBuiltinSkill(role, library, preset) {
  const skills = listSkillsForRole(role, library, preset);
  if (skills.length !== 1 || skills[0].source) return null;
  return PLAY_SKILLS[skills[0].name]?.content;
}

export function buildStaticSystemPrompt(library, role, actorProfile = null, { preset = null, work = null, customActionHandlers = null, sceneHandoff = false, sceneDelivery = false, inlineSkill = null, inWorld = true, dramatic = false, sceneActor = false, living = sceneHandoff || sceneDelivery } = {}) {
  let rolePrompt = sceneDelivery && role === 'narrator' ? deliveryPrompts.narrator : ROLE_SYSTEM_PROMPTS[role];
  if (role === 'actor' && sceneActor) {
    rolePrompt += '\n你就是在场的人。想讲一件事，就用自己的话把它讲出来，别只交一句开头等旁白代讲；也可以追问、藏一半或沉默。补说的话同样放在 spoken，action 只演看得见的动作。同址已迈步与对方同行，随动作报 actionClaim:{fromLocationId:当前地点ID,accompany:true}，口头约好不算。';
    rolePrompt += '\nscenePresence 是眼前可见的人，ref 仅供本场寻址。contactRef 指向此刻与你接触的同一人，没听到话不等于没认出对方。陌生人只按外观称呼。spoken 当众说用 audience:"public"；耳语、传音或私答用 audience:["player"] 或指定所见 ref 的数组。原话只放在 spoken。自报称呼时用 introduceAs 摘原话。heardSpeech 是亲耳所闻，不代表已核实或承诺。';
    rolePrompt += '只演本人。原场动作需要裁定时，随 action 给 actionClaim，fromLocationId 填 scene.locationId。同址结束接触只需起点，跨地点才加 toLocationId，争用唯一物件加 exclusiveKey。普通姿态、口头打算不用报。未定的只写尝试。';
    if (dramatic) rolePrompt += '\n戏剧视角的可选输出字段 dramaticAside：当嘴上说的和心里一闪而过的不同，或眼前一件小事让你动摇，另写一句能直接入文的本人心声。平常应答就省略。不复述台词，不摘抄 innerThought 私有底稿，不含未揭示的事实、私史或密语。';
  }
  if (role === 'narrator') {
    if (living) rolePrompt += '\n把眼前这件事写足，给主角留下自然接手的机会。人物只起了个话头，就让这个停顿成立，别替他补出身、证词或条件。现场线索不是人物证词，没有钟点依据不猜晨昏。';
    // 未声明存档规则的旧设定库保留原有扮演授权；正式作品的称谓只来自故事本身。
    rolePrompt += '\n作品决定世界机制与题材文风。篇幅和主角代写尺度分别以明确选定的写作预设为准，优先于旧作通用禁令和默认收笔建议；不得越过专有机制、限知视角、本人明确拒绝或关键决定。';
    const agency = preset?.writingPreset?.specification?.agency;
    if (sceneDelivery && !agency) rolePrompt += '【操作权限】不替玩家开口。';
    if (!sceneDelivery && !agency) {
      rolePrompt += '\n' + (inWorld
        ? '可依主角已明示的言行自然续写动作、对白的语气和临场反应；沉默和私话照旧，新的决定、承诺和代价由本人选择。'
        : '玩家已明示的言行，可以顺着玩家原意自然续写动作、对白的语气和临场反应；沉默和私话照旧，新的决定、承诺和代价留给玩家。');
    }
    if (!sceneDelivery) {
      rolePrompt += 'replyFacts 的 statementIndex 从零起指向 actorStatements。answer 是必达原话，lead 只定位。让话不撤销答复，提出条件不等于履行。';
    }
    rolePrompt += '\n旁白按作品或本人明确指定的人称写，默认始终用「你」，不与全名交替。人物可按交情直呼姓名或昵称。playerControl 是本次身份，路由标签不是人物称谓。题材内原有术语照旧。';
    rolePrompt += living ? '从对方的反应或眼前的变化接起，不在开头整段复述主角刚才的话。' : '不把玩家刚才的话换词重演。';
    rolePrompt += '\n笔墨随人物与场面走。召回摘要是往事，具体跨度须有时间与见闻依据。';
    rolePrompt += '留白处可即兴写活角落、物件、小插曲和初遇的陌生人，让人当场开口，有自己的脾气、本事或隐情。找不到某人不等于四下无人；空屋与安静也可照旧。';
    rolePrompt += '不冒充固定或已登记人物，不替缺席或沉默者说话。陌生人只凭现场接戏，可以开价，不代签约、交割或变更物权。闲谈可润色，保留立场和情绪强度；明确拒绝、承诺、条件、数字和密语中的暗号须准确保留。';
    rolePrompt += '\n现场以各段已结算的位置、物品归属和事件为准。sceneTraces 按观察时间读，旧迹可供发现，不能推翻后来确已发生的动作；意图不算结果。time 是作品刻度，光色以开场和实际经过的时间为准。每场动作只演一次，actionHeld 未做成。';
    rolePrompt += '独立成立的事照常写，重复的起手动作可以略去。没有指定篇幅时，镜头和长短随这场戏走。值得停留的交锋、探索或片刻安静都可以写足，不必给每句话配一个动作。';
    rolePrompt += 'sceneAuthority 只管终场。stillHere 仍可当面接触，告别不等于离场，不把仍在场的人写成已离开。speakers 只演本人交付的表态，不追加第二轮接话；silentPresent 不发言，remote 只可回忆或转述，不让其到场作证。';
    rolePrompt += '并行发言不能相互接话。privateSpeech 在本人原场按序交给收件人，旁人听不见。按 privateSpeechDelivery 交付；可引用原话或拆句穿插动作，保留本意。';
    rolePrompt += '有 sceneFacts.beats 时按原场、接触变化、终场顺序落笔。presentAnchor 定位终场。原场表态在分开前落完；判词中的同一动作只写一次。地点相同也可能已分开，抵达一处不等于进入其内部或见到某人，门内外的位置沿用最后的动作，不另造同行或折返。';
    rolePrompt += dramatic
      ? '戏剧视角：有 readerAsides 时，择最有意味的一句，贴着本人在对应场段的动作或停顿逐字写入，不当作台词；若与动作重复可以略去。无交付不补写。读者看见不代表在场者知情，不能据此接话、作证或揭示幕后事实。'
      : '严格限知单视角：只写主角能感知的事，旁人的心理只从可见言行揣测，不把推测当作事实。';
  }
  if (!rolePrompt) throw new Error(`未知团队岗位：${role}`);
  const projection = staticProjection(library, role, actorProfile);
  const skills = ['actor', 'arbiter'].includes(role) ? listSkillsForRole(role, library, preset) : [];
  const skillBlock = inlineSkill ? `\n\n${inlineSkill}` : skills.length
    ? `\n\n【可按需加载的固定 Skill 目录】\n${skills.map(s => `- ${s.name}：${s.summary}`).join('\n')}`
    : '';
  const presetAddon = buildPresetStaticAddon(preset, library, role);
  const workActionsCatalog = role === 'host' ? hostActionCatalog(work, customActionHandlers) : null;
  const key = JSON.stringify([sceneHandoff, sceneDelivery, living, inWorld, dramatic, sceneActor, skillBlock, presetAddon,
    role === 'actor' && actorProfile ? [actorProfile.id, actorProfile.name, actorProfile.core] : null,
    workActionsCatalog,
    ['host', 'arbiter', 'chronicler'].includes(role) ? work?.ledger?.fields : null]);
  if (key !== projection.key) {
    projection.prompt = renderStaticPrompt(library, role, actorProfile, work, rolePrompt, skillBlock, presetAddon, projection.entries, workActionsCatalog, sceneHandoff, sceneDelivery, living);
    projection.key = key;
  }
  return projection.prompt;
}

function extractStaticAiStateDefs(work, analyzer) {
  const fields = work?.ledger?.fields ?? {};
  return Object.entries(fields)
    .filter(([, def]) => def.mode === 'ai' && def.analyzer === analyzer)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, def]) => ({
      key,
      label: def.label,
      type: def.type,
      ...(def.allowedValues?.length ? { allowedValues: def.allowedValues } : {}),
      ...(def.min !== undefined ? { min: def.min } : {}),
      ...(def.max !== undefined ? { max: def.max } : {}),
      ...(def.promptHint ? { promptHint: def.promptHint } : {}),
    }));
}

function renderStaticPrompt(library, role, actorProfile, work, rolePrompt, skillBlock, presetAddon, permanent, workActionsCatalog, sceneHandoff, sceneDelivery, living) {
  const dispatch = sceneHandoff && role === 'host';
  const handoff = sceneDelivery ? (role === 'narrator' ? null : deliveryPrompts[role]) : sceneHandoff && handoffPrompts[role];
  const continuity = !living ? '' : role === 'host'
    ? '\n实质接触未登记的人（包括问价、搭话、敲门求应）标 newEncounter:true，不猜演员 ID。已登记者按本人 ID 分发，playerAliases 只是自报。大地点内实际换接触圈才交 localMove:{from,to,excerpt}，用简短具体的局部称呼（含楼层、门内外），复访沿用原称呼，excerpt 摘移动原文。原处的人不自动随行，抵达后的话标 afterMove。'
    : role === 'arbiter' ? '\n新面孔与玩家实质互动标 newEncounter:true。localMove 只改变同址接触圈。未移动填 localArrived:false；部分成功时用 reachedPoint 给出实际停留的局部位置（可见的简短地名），不要把意图当作抵达；只有确实随行或会合者进 joinedActorIds。priorObservation 是当时看到或听到的，保留原说法，不视为证实。' : '';
  const basePrompt = (dispatch ? `${ROLE_PLAY_CONTRACTS.host.sceneFocus}${handoffPrompts.host}${sceneDelivery ? '\n' + deliveryPrompts.host : ''}\n${LW_DIFFICULTY_ANCHOR}`
    : `${rolePrompt}\n${LW_DIFFICULTY_ANCHOR}\n\n${formatRolePlayContracts(role, living)}` + (handoff ? `\n${handoff}` : '')) + continuity;

  const book = bookFor(library);
  const neutral = book.neutral ??= book.sorted.map(projectNeutralDifficultyEntry);
  // 条件成立后沿动态事实和事件回执投递。静态目录连标题都不能提前给出结局。
  const guarded = library.index.guardedEvents;
  const sortedEntries = ['host', 'arbiter'].includes(role)
    ? (book.beforeConsequences ??= neutral.filter(e => !e.requiresLedger && !e.requiresClocks
      && !guarded.has(e.id) && !e.requires?.some(id => guarded.has(id))))
    : neutral;
  const sortedLocations = [...library.lore.locations]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(l => ({ id: l.id, name: l.name, routes: l.routes }));

  if (role === 'actor' && actorProfile) {
    const fixedChar = library.index.charactersById.get(actorProfile.id);
    const subjectCatalog = (fixedChar ? fixedChar.dossier : [])
      .filter(d => d.use !== 'world')
      .map(d => ({ dimension: d.dimension, slotId: d.slotId, status: d.status, scope: d.scope }))
      .sort((a, b) => `${a.dimension}:${a.slotId}`.localeCompare(`${b.dimension}:${b.slotId}`));
    const permanentKnown = permanent
      .map(e => ({ id: e.id, title: e.title, text: e.text }));

    const staticActorBlock = {
      world: { id: library.world.id, title: library.world.title },
      id: actorProfile.id,
      name: actorProfile.name,
      core: actorProfile.core,
      growthRules: fixedChar?.growth ?? null,
      dossierCatalog: subjectCatalog,
      ...(permanentKnown.length ? { permanentKnown } : {}),
    };
    return `${basePrompt}${skillBlock}${presetAddon}\n\n【你的稳定人物底本与底档目录（静态前缀）】\n${JSON.stringify(staticActorBlock)}`;
  }

  const worldBase = {
    id: library.world.id,
    version: library.world.version,
    title: library.world.title,
    premise: library.world.premise,
    ...(role === 'narrator' && library.world.styleGuide ? { styleGuide: library.world.styleGuide } : {}),
    ...(role === 'narrator' && library.world.paragraphSpec ? { paragraphSpec: library.world.paragraphSpec } : {}),
  };

  if (role === 'host') {
    const visibleForHost = sortedEntries.filter(e => canViewerReadEntry(e, { completedEvents: [] }, { role: 'host' }));
    let settingCatalog = visibleForHost.map(e => ({ id: e.id, title: e.title, family: e.family, tags: e.tags, when: e.when }));
    let catalogOverflow = null;
    if (settingCatalog.length > 50) {
      const priority = visibleForHost.filter(e => e.family === 'rules' || e.family === 'event_node' || e.initialVisibility.scope !== 'world_only');
      const rest = visibleForHost.filter(e => !(e.family === 'rules' || e.family === 'event_node' || e.initialVisibility.scope !== 'world_only'));
      settingCatalog = priority.slice(0, 60).map(e => ({ id: e.id, title: e.title, family: e.family, tags: e.tags, when: e.when }));
      const catStats = new Map();
      for (const e of rest) {
        const tag = e.tags?.[0] ?? e.family;
        const cur = catStats.get(tag) ?? { count: 0, samples: [] };
        cur.count += 1;
        if (cur.samples.length < 3) cur.samples.push(e.title.replace(/^[^·：:]+[·：:]/, '').slice(0, 14));
        catStats.set(tag, cur);
      }
      catalogOverflow = {
        omittedWorldOnlyCount: rest.length,
        byCategory: [...catStats.entries()]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([k, v]) => `${k}(${v.count}): ${v.samples.join('/')}`),
      };
    }
    const costFields = visibleCostFields(work);
    const hostStatic = {
      world: worldBase,
      locations: sortedLocations.map(l => ({ id: l.id, name: l.name })),
      fixedCharacters: [...library.characters.fixed]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map(c => ({ id: c.id, name: c.name })),
      settingCatalog: dispatch ? settingCatalog.map(({ id, title, family }) => ({ id, title, family })) : settingCatalog,
      ...(workActionsCatalog.length ? { workActionsCatalog,
        actionRule: '玩家明确要执行且与一次作品动作相符才报 workActionId。perUseDelta 是单次效果；数量、条件或对象不符就不报动作，需要本人配合仍请本人答复。runnableWorkActionIds 仅表示能执行。' } : {}),
      ...(Object.keys(costFields).length ? { costFields, costRule: 'costKeys 只列玩家独立自用的耗材键，不定用量。交给对方的价款、物品属于双方收付，不是自用，不列入 costKeys；当面硬效果依赖对方同意时用 tradeActorIds 和 tradeOffer。查看、待确认和他人出料不列，同轮另有独立自用的材料照列。' } : {}),
      ...(catalogOverflow ? { catalogOverflow } : {}),
    };
    return `${basePrompt}${skillBlock}${presetAddon}\n\n【世界稳定基座与设定轻目录（静态前缀）】\n${JSON.stringify(hostStatic)}`;
  }

  if (role === 'arbiter') {
    const permanentRules = permanent
      .map(e => ({ id: e.id, title: e.title, family: e.family, text: e.text }));
    const rulesCatalog = sortedEntries
      .filter(e => e.family === 'rules' && !e.excludeRoles?.includes('arbiter'))
      .map(e => ({ id: e.id, title: e.title, tags: e.tags, when: e.when }));
    const allLocations = sortedLocations;
    const arbiterAiStateDefs = extractStaticAiStateDefs(work, 'arbiter');
    const hardLedgerDefs = Object.entries(work?.ledger?.fields ?? {})
      .filter(([, def]) => def.mode === 'hard')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, def]) => ({ key, label: def.label, type: def.type, ...(def.unit ? { unit: def.unit } : {}),
        ...(def.promptHint && { promptHint: def.promptHint }), ...(def.actionOnly && { actionOnly: true }) }));
    const charactersCore = (library.characters?.fixed ?? []).length <= 24
      ? [...library.characters.fixed]
          .sort((a, b) => a.id.localeCompare(b.id))
          .map(ch => {
            const worldUseDossier = (ch.dossier ?? [])
              .filter(item => item.use === 'world')
              .map(item => ({
                dimension: item.dimension,
                ...(item.category ? { category: item.category } : {}),
                slotId: item.slotId,
                scope: item.scope,
                text: item.text,
              }));
            return {
              id: ch.id,
              name: ch.name,
              identity: ch.core?.identity ?? '',
              ...(ch.core?.boundaryF ? { boundaryF: ch.core.boundaryF } : {}),
              ...(ch.core?.secretAgenda ? { secretAgenda: ch.core.secretAgenda } : {}),
              ...(ch.core?.factionId ? { factionId: ch.core.factionId } : {}),
              ...(ch.core?.worldviewLens ? { worldviewLens: ch.core.worldviewLens } : {}),
              ...(worldUseDossier.length ? { worldUseDossier } : {}),
            };
          })
      : [];
    const arbiterStatic = {
      world: worldBase,
      availableLocations: allLocations,
      clockDefinitions: (library.lore.clocks ?? []).map(({ id, title, segments, advanceHint, onCompleteEventId, softWarning, hardConsequence, warningAt }) =>
        warningAt ? { id, title, segments, advanceHint, needsWarning: true }
          : { id, title, segments, advanceHint, onCompleteEventId, softWarning, hardConsequence }),
      eventNodeDefinitions: sortedEntries.filter(e => e.family === 'event_node' && !e.excludeRoles?.includes('arbiter'))
        .map(entry => arbiterEventDefinition(library, entry)),
      ...(charactersCore.length ? { charactersCore } : {}),
      permanentRequired: permanentRules,
      rulesCatalog,
      ...(hardLedgerDefs.length ? { hardLedgerDefs } : {}),
      ...(arbiterAiStateDefs.length ? { aiStateDefinitions: arbiterAiStateDefs } : {}),
    };
    return `${basePrompt}${skillBlock}${presetAddon}\n\n【世界法则与常驻静态基座（静态前缀）】\n${JSON.stringify(arbiterStatic)}`;
  }

  if (role === 'narrator') {
    const permanentPlayerFacts = permanent
      .filter(entry => !sceneHandoff || sharedPrefixEntry(entry))
      .map(e => ({ id: e.id, title: e.title, text: e.text }));
    const narratorStatic = {
      world: worldBase,
      locations: sortedLocations.map(l => ({ id: l.id, name: l.name })),
      permanentPlayerKnown: permanentPlayerFacts,
    };
    return `${basePrompt}${skillBlock}${presetAddon}\n\n【世界稳定基座与主角常驻认知（静态前缀）】\n${JSON.stringify(narratorStatic)}`;
  }

  if (role === 'chronicler') {
    const chronAiStateDefs = extractStaticAiStateDefs(work, 'chronicler');
    const chroniclerStatic = {
      world: worldBase,
      ...(chronAiStateDefs.length ? { aiStateDefinitions: chronAiStateDefs } : {}),
    };
    return `${basePrompt}${skillBlock}${presetAddon}\n\n【世界稳定基座（静态前缀）】\n${JSON.stringify(chroniclerStatic)}`;
  }

  return `${basePrompt}${skillBlock}${presetAddon}\n\n【世界稳定基座（静态前缀）】\n${JSON.stringify(worldBase)}`;
}

/**
 * 返回已固化在 System 静态前缀中的常驻条目 ID 集合，供动态尾去重避免双发。
 */
export function getStaticInjectedIdsForRole(library, role, actorProfile = null, sceneHandoff = false) {
  const projection = staticProjection(library, role, actorProfile);
  if (sceneHandoff && role === 'narrator') return new Set(projection.entries.filter(sharedPrefixEntry).map(e => e.id));
  return new Set(projection.ids);
}

// 人物共读时玩家独知项不常驻。当前视角可以看的项，由动态交接回填。
function sharedPrefixEntry(entry) {
  return entry.family === 'rules' || (entry.initialVisibility.scope === 'public' && !entry.initialVisibility.excludeActorIds?.length);
}

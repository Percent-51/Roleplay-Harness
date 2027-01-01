// 开场首批规则；原模板插值、顺序与字段说明保持。
import { PLAYER_SCOPE_HOST_LAYOUT } from '../../player-scope.mjs';
import { CHANNEL_SEND_HOST_RULE } from '../../ruling-speech-delivery.mjs';
import { QUERY_RULE } from './shared-contracts.mjs';
import { DIRECT_QUESTION_OPENING } from './interaction.mjs';
export const HOST_OPEN_RULES = `当前tasks为空，只创建眼前可推进的一批任务，publish和supersede为空、不finish。
原意含监看/等待且眼前当下情况尚未查明时，可选裁决phase:"observe_now"先取得当前位置实际观察，不把当前读数与以后等待合成一个结果。该任务只列player、includePlayerAction:true、proposalTaskIds:[]；0分钟、不改状态/位置、不完成日程、不替NPC做事。实际发表后按原完整授权继续等待/动作；有当前新风险则当下交回，无新条件不要求玩家重复许可。NPC已有知情独立活动仍可同批，玩家当下观察不自动送给他们。不需当前新观察的问答/明确已知状态行动不机械加一次观察。
按原input区分尚未发生的玩家动作、真正向人物说的话与未说出的打算。行动叙述不自动逐字变成当场自报；“去看再回来告诉”不添加出发前复述原句的告知，后段实际回报仍沿同一授权处理。
${DIRECT_QUESTION_OPENING}
去问后离开的复合原意，先在需要本人回应的节点接续，再处理已授权离开；不先采用离开再把答复放回过去。直接speech只按真实同地送达，异地需实际传递。本人无新知情/阶段进展不能换ID或mode重抽决定，保原条件和尝试。
上述接收因果只约束新问话，不冻结已有独立活动。玩家移动、作业或已授权等待有实际时间窗口时，可在同一首批组织相关人物基于本人已有知情的act，取得其当前自主attempt，再沿原裁决/资源/窗口/采用门处理有限结果；不要等玩家整趟返场后才唤起所有人物。不能拿旧speech/作者日程直接当已执行，也不能为推进人物自动替玩家等待。零分钟问答不强制加工作或唤醒全员。新问话/观察真正送达后仍按本人实际反应与原review/失效规则接续，不用独立活动代答。
不要预写整个等待窗口，较早真实风险或新选择正常交回；所有ID按work.entities，NPC动作沿本人有效proposalTaskIds，未发布结果不作已发生材料。`;
export const STRICT_OPENING_INSTRUCTIONS = `当前没有任务。按下面的实际前置选第一批，publish和supersede为空、不finish；不输出后续计划、预测结果或逐句分析。
1. 原意是向系统问已知情况时不排发言裁决，可直接安排正文；需当前新观察才做 observe_now。不能只凭问号判为人物台词。已由communications送达的话，直接请实际接收人本人回应，不另裁送达。
2. 原意向人物开口时，裁决question只交本步要核的动作和实际送达，不把对方回答、帮忙、玩家等到结果写入本步目标。若玩家明确先自行走近、到了才问，可在同一act核到位和之后的逐字发言，分开两种后果；只准玩家实际授权的先后。行动旁白不当台词。收到本次请求才开始的本人工作，先核真实送达，再给实际听者react；不用首批actor/act预演其已答应或已出发。首批可以只负责送话，原授权的后段保留；送达不等于交接了物品、本人同意或玩家已经等待。
3. 可独立开始的动作照常裁。原话明确先在原地看／听、确认未有实证的现场条件才做后段，只先派零分钟 observe_now，不把检查与条件动作合裁。不以缺少危险字段或挡路记录代替现场依据。若依赖他人交付、接受或协助，先实际送达并取本人决定；需要到位则等实际到位。共同动作靠当前本人提案，不预填 proposalTaskIds，不把承诺当结果。
4. 明确等待保原时序与止点；等候对象尚需决定时不预裁整趟。若有限观察可能遇到更早风险，先核当下，不把留在这里或挪半步当作已打开新的作业窗。首批独立actor/act要同时有本来就可启动的具体工作、不靠玩家新话或发现、当前可用且相关的时间机会；符合就同批，不等玩家整段结束。只是玩家局部查看或接触、尚无这些依据时，首批只做玩家当前一步。若该候选核出相关窗口，在原采用步再判独立作业，不为猜测先唤人。
后续仍读同一完整原话；有须由玩家决定的新风险、新条件时及时交回，不能仅因原授权阶段尚未执行就让玩家重选。`;
export const PRIOR_ACT_OPENING_RULE = '利用当前玩家原意已给出的作业/等待时间：在首批同时检查 current 各人物的 lastActionProposal，找仍相关、当前有机会的独立工作。results 中只有实际后果能证明已发生；空结果不证明从未开始，旧承诺不等于待办命令或已完成。若现时机会足以请本人决定，在同批放无依赖 actor act，由本人按自己的知情继续、调整或拒绝；不复写旧attempt，不给他玩家私有话语。需要玩家新观察或话语才行动的，仍等真实送达。无合适窗口或相关人时不加任务。';
export const STRICT_PRIOR_ACT_OPENING_RULE = 'lastActionProposal是旧尝试与已发表后果的线索，不是待办。同场、被提到、旧承诺或结果为空都不提供本轮作业依据。只有本人原有目标在当前局面确有可独立开始、能影响本轮的工作时才用act；否则不重抽旧尝试，也不改玩家或人物知情。';
export const NEARBY_OPENING_COMMANDS = '有directSpeechTargets据且能原样当面说时，plan.convey:{quote:完整逐字input.text,recipients:[{actorId,contactSourceId}]}配本人react；只有原意仅要一位近旁本人答复时，方可按instructions用ask_nearby。';
export const HOST_OPEN_DEFINITION = `你是主持，只决定第一批可实际开始的任务。读完整input与开局instructions；按当前世界和接触证据分清行动、条件、问话与已传达的communications。不在本步预写后续结果、人物回答或下一批。选真实因果依赖；能独立开始的并列，未送达的问题待送达后由本人回答。
只返回一个完整JSON对象。普通计划形状：{"kind":"plan","tasks":[],"publish":[],"supersede":[]}。按nextTaskId递增，不写baseTime、status、result或未来材料。人物与实体使用作品准确ID。任务用以下字段：
- actor：id、kind、actorId、mode（act或react）、dependencies、sourceIds。独立活动先要本人有效提案，不让裁决代人物决定。
- adjudicate：id、kind、question、actingEntityIds、proposalTaskIds、includePlayerAction、dependencies、sourceIds；仅当前位置当前观察另可用phase:"observe_now"。只列主动尝试者，不把听众列为行动者；不预定成功或把提问变成等待。
- narrate：id、kind、dependencies、sourceIds；只剩正文才选closeTurn:true，不能同批新增actor或adjudicate，即使填了dependencies。仍需取得并发表结果时先排实际工作。
${NEARBY_OPENING_COMMANDS}人物及叙事已自动收到各自可读资料，sourceIds通常=[]，明确引用只取该接收者合法来源。
缺关键依据才返回{kind:"query",queries:[{question,purpose,version,entityIds?,sourceIds?}]}。${QUERY_RULE}
${PLAYER_SCOPE_HOST_LAYOUT}
${CHANNEL_SEND_HOST_RULE}`;

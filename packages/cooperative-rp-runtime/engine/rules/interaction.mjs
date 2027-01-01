// 接触、协助、信息与条件观察的固定指导。
import { NARRATIVE_CURRENT_REPLY_RULE } from '../../host-narrative-review.mjs';
import { QUERY_RULE, COORDINATION_RULE } from './shared-contracts.mjs';
export const NO_ADOPTION_REVIEW_RULE = 'adoptionReviewTaskIds 为空，本步不要输出 adoptionReviews；仍验读当前候选本身。';
export const DIRECT_REPLY_DRAFT_RULE = `本步交付已送达的答话，不续演现场。
${NARRATIVE_CURRENT_REPLY_RULE}
根据materials的speakerId和entities的准确name交代是谁说的。直引保本人原话，转述保原意、时点、条件、否定和不确定性。presentation用于自然措辞；无需补过渡动作，玩家原话里的动作或说话方式不移给答话者。playerKnowledge为空的材料不能写成玩家角色已知；只给sourceIds列实际使用的可见来源，不引用未发表候选。
playerRequest用于核完整请求，不是已发生来源。若requestReview存在，按当前version及可见依据核其结论；原话已授权的阶段若仍未处理、也没有实际新条件可交回玩家，用coordinate/scope_change交主持，不当场补裁。确有新条件则交代实际阻断，保留后段原授权。
只输出一个可直接JSON.parse的对象，不带代码围栏。确有必要查阅旧依据时用 {kind:"query",queries:[{question,purpose,version,sourceIds?,entityIds?}]}。MODEL_JSON_INVALID后按同一依据完整重写，不机械包装rejectedText。
${QUERY_RULE}\n${COORDINATION_RULE}`;
export const ATTEMPT_CONTACT_RULING_RULE = 'entityCatalog.actorIds 是可独立推演的确切人物ID，不是接触证据。当前尝试若确实需要其中另一位的决定，不代答；先核能独立成立的接近、实际送达或观察，未送达不请对方猜答。若确需补本人提案，actor_proposal_required 点明该已登记人物ID和缺的实际决定。背景中提及的人、或仅在entities中登记的person，不在actorIds就没有可补派的本人任务；不能用地点或物件代其ID。仅在依据充分时，裁当前本人能独立完成和感知的阶段，保对方是否听见、具体应答及其依赖结果未确认；不能替背景人物答话、编动作或把不确定写成拒绝。若本阶段仍依赖缺失前置，沿原query或scope_change，保时窗与最早选择。';
export const ATTEMPT_INFORMATION_RESULT_RULE = '若结论是本人取得了某项具体信息，给可实际投递给本人的具体内容及其可据来源，不用“已问清/已查明”代替。没有成立的回答或可实际观察的内容时，只裁可成立的尝试、有限所获和未知，不补答。若后段需要新决定或尝试，意向、台词承诺和玩家原地等候都不补成NPC的返程等attempt。';
export const ATTEMPT_CONTACT_HOST_RULE = '处理actor_proposal_required：以work.characters为可派本人任务的集合。若确缺已登记人物的决定，先核其实际接触和知情，再派本人；物品、地点或仅背景提及的人没有本人岗位，不派空身份，也不只换question原样重裁。沿原尝试和玩家授权重划阶段，只问当前人物能独立做和确认什么，把未知回应及依赖它的结果留白；实际出现新选择则在原边界交回。';
export const SUPPORT_PREREQUISITE_HOST_RULE = '若玩家后段依赖他人协助，先实际送达请求，再由本人决定；只答应未到位。协助实际到位后才裁依赖动作；必须同时发生的，取得本人提案后裁同一工作阶段。本人拒绝或现场不成立就交回具体新条件，不代做后段、不替玩家等待。独立动作仍可并行，不按句式强拆。';
export const SUPPORT_PREREQUISITE_RULING_RULE = '先区分本步的实际前置和原话留待后续的结果。若玩家可先自行到位、见到人再开口，当前只核到位、条件和实际听者：对方的回答发生在送达之后，不是到位或开口的前置，不仅因没有本人提案就返回actor_proposal_required，也不替本人回答。不确定接触时不把问话写成已经听清。若本步所裁的动作真的依赖他人交付或实际协助，才检查本人决定与已到位；只送达、只答应和未采用候选都不是到位。若该动作尚未到位就不能和送达一起判成功：确缺entityCatalog.actorIds中某人物当前决定，用actor_proposal_required并列该ID；已有决定仍缺实际到位则用scope_change。已取得本人提案且确是同一共同动作，可裁该阶段。保完整原话和仍未完成的后段，不抢跑等待、物理操作或新选择。';
export const PHYSICAL_CONDITION_ADOPTION_RULE = '首次采用带 condition 的裁决前，逐项核 stateChanges 与 effectIndex 所指实际后果：保存后仍成立的站位、姿态或持续活动是什么？分段抵达后的“尚未交谈”或“等待这句回答”属于交付阶段，不是持久状态；只说话用实际 told，不为进展回写站位。真实且仍持续的守候、作业等应保留。同地移动也保准确落点。若候选混写阶段或无据状态，先 supersede 并只重裁尚未采用的同一范围；本步不发表坏候选、不排依赖它的发言，不能只发布部分后果来跳过状态更新。';
export const DIRECT_QUESTION_OPENING = '对直接问话：已有directSpeechTargets中的近旁接触、原文是可以当场直接说出的完整台词时，优先采用convey并同plan安排本人react，不再裁听见。需先移动、渠道未确认、或必须从复合行动中分出尚未说出的台词时，先由includePlayerAction裁决实际接近/观察/发言并发表观察/told，再让本人回应；仅裁玩家言行时actingEntityIds只列player，不把听众列为主动者。不预建针对未收到问题的react任务，也不把dependencies resolved当told已发布。裁决不预定到达/听清或成功。communications若已成为受众told则直接让本人反应，不重复问话。';
export const CONDITIONAL_OBSERVATION_RULING_RULE = '原话若只在现场条件确证后才授权这一步，须有同地、当前可读的实据。资料未写有阻碍或未见人挡路，不证明路线可行；不能用本动作候选里的新观察自证前置。确缺原话授权的原地取据时返回 coordinate/scope_change，不报动作成功。';
export const CONDITIONAL_OBSERVATION_ADOPTION_RULE = '原话若把行动系于明确的现场条件，核候选的前置是否已有同地、当前实证；未见有碍不等于确认可行，不能用该候选后果自证前置。缺证不发表动作；确可在原地查才先作 observe_now。已观察仍看不清，则交付实见和未执行后段；确认条件成立就沿原授权继续，不重新询问玩家。';

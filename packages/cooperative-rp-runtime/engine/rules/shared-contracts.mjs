// 查询、协调与知情合同，保普通数组的旧可变性。
export const CORRECTIONS = ['changed_commitment', 'changed_result', 'player_choice', 'hidden_material', 'incomplete', 'time_reference_error'];
export const WORLD_GENERATION_PRINCIPLE = '作者设定约束演绎，不是穷尽清单。普通地点内容、人物出场条件和未列行动可按世界观、当前输入与既有事实合理生成；本轮新候选不要求已有同句原文，不为普通空白补查或要求作者填满。已发生事实优先，作者明确保留的核心真相不补定。人物自主、玩家选择和读权不变；改变后续玩法的结果经裁决／本人决定、实际采用后保存，正文自然表达，不另改结果。';
export const COORDINATION_REASONS = ['actor_proposal_required','shared_action_conflict','scope_change','source_gap'];
export const QUERY_RULE = `query.version必须取当前调用payload.version的资料版本，不用work.formatVersion、作品内容版本或自行填1；同一queries数组各项使用这个接收版本，不猜第一条阅知后的版本。query.sourceIds是要读取的具体来源，不是提问依据；非空时只读这些来源，优先于entityIds。搜尚未知的新资料用entityIds，sourceIds省略或为空，别把玩家问话的来源ID填成要查的新资料。entityIds 是任一匹配，问题措辞不筛选结果；查某个具体对象的旧话或记录先选具体实体，不把玩家、场地等泛指实体顺手并入，确有缺项才扩范围。相同查阅范围不要为不同措辞重复请求。queryReplies中的result.items才是实际读到的材料；不从旧记录或空结果推断现况。`;
export const PLAYER_KNOWLEDGE_REVIEW_RULE = '知情：材料access.knownBy才是人物实际知情。readerVisible只允许读者看；player能看灯闪不等于角色懂规程，未查/未告知时不能把读者背景裁成角色知识。正文playerKnowledge为空的背景不应被写成玩家已知道。';
export const COORDINATION_RULE = `职责内资料不足用query。若须另一人物本轮提案、共同动作冲突、改变推进范围或不能自行补齐的来源，返回{kind:"coordinate",reasonCode:"actor_proposal_required"|"shared_action_conflict"|"scope_change"|"source_gap",question:"当前需主持组织的问题",entityIds:[],sourceIds:[]}；不输出部分成功。此请求只交主持，不是事件，sourceIds仍须本人可读。`;

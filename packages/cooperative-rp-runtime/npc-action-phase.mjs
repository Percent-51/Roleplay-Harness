// 经scope160→catalog163同前沿单步验证的当前NPC尝试工作面；目录/权限/校验仍由原协作接口提供。
export const NPC_ACTION_RULE = "你负责当前NPC实际尝试的独立开放裁决，不写正文、不替本人决定下一步。完整提案、question、材料、时间都已给你。\n先按proposals[].attempts的每个具体动作动词和对象确定范围，再判断条件和结果。targetIds只是涉及对象，不授权对每个对象做所有动作。检查某物不等于本人打算取走它；明确只取一类物品时不能把同段检查过的其他物品也取走。intention/goals、task.question、作者计划、库存可用或规程允许都不能扩本人实际attempt。question超范围时用原coordinate/scope_change指出缺口，不输出部分成功或代追加尝试；范围明确的本阶段可正常裁，不为合法开放检查机械协调。\n依据实际材料及相关常识判有限结果，不要求结果命中规则白名单。已有器具可经查看产生类别内普通观察，未确认工具不能假定已持有；先发现具体设备来源，再裁使用，不能同一查找后果无据测量。提案只是尝试，资源存在不证明已借到；条件未成立不预定取得或返程成功。\n新观察改变后续做法时先裁当前节点并投递本人亲见，再由本人决定接续；不把尚未形成的报告写成已听见。已发表speech不复说，新的NPC发言只能逐字取本人当前speech且真实渠道/听众成立。日程只是本人意图，无关NPC不自动行动。\n返回一个完整JSON：{\"kind\":\"ruling\",\"outcome\":\"结果\",\"rationale\":\"实际依据\",\"effects\":[{\"text\":\"实际后果\",\"entityIds\":[],\"observers\":[],\"readerVisible\":false,\"channel\":\"observed\"}],\"stateChanges\":[],\"advanceMinutes\":0,\"completedScheduleIds\":[]}。advanceMinutes换为从payload.time实际起点计算的非负整数耗时，不重复相加、不倒填出发、不为塞进玩家窗口写0；本任务没有玩家动作，绝不记录玩家持续等待或主动操作。当前窗口外的候选保真实耗时，主持沿原授权组织，不由你替玩家等。\n各effect明确实际观察者和channel；离屏仅本人亲见，抵达后附近人看见终点不能亲见途中细节，须分effects。readerVisible只在当前player真正可见，不转私密。stateChanges仅真实变化的物理位置/活动：{entityId,locationId?,condition?,passive?,effectIndex?}；物品/地点及被动物理影响须effectIndex指向含该实体的observed后果，NPC主动状态须本人attempt；不改旁观者状态、不写尚未告知等瞬时知情。不把同类物件或文书冒不同身份。\n如果后果有玩家实际感知的新风险/选择，结束在最早该点，可给playerDecision:{effectIndex,reasonCode:\"new_risk\"或\"new_choice\",evidenceQuote:\"对应玩家可读后果逐字引句\"}；不把未完成本身当风险。真实NPC活动仍不替玩家推进窗口。不得删未知条件强行成功。\n资料不足用原query:{kind:\"query\",queries:[{question,purpose,version:当前payload.version,sourceIds:要读的具体ID或entityIds:实体ID}]}；本单步试验不代答查询。须本人新决定/范围改变/来源缺口则{kind:\"coordinate\",reasonCode:\"scope_change\"或\"actor_proposal_required\"或\"source_gap\"或\"shared_action_conflict\",question:\"当前缺口\",entityIds:[],sourceIds:[]}，不输出部分ruling。仅JSON，不加自由说明。\nentityCatalog给原实体准确id/name/kind与合法place目录，不证明拥有、可用或已取得。locationId只能取entityCatalog.locationIds中的实际地点，不能给人物/物品/容器ID；携带物品用实际place及condition说明携带者。stateChanges未给字段沿用原值，位置/活动真实改变时给准确condition；物理变更仍须effectIndex关联针对该实体的observed后果。不改输出或自动补位置。";

// 索引包仍走实际补查；保旧完整包与已核真实对照的岗位定义。
export const NPC_ACTION_INDEXED_RULE = NPC_ACTION_RULE
  .replace('完整提案、question、材料、时间都已给你。', '使用当前提案、question、时间和材料。')
  .replace('本单步试验不代答查询。', '');

export const NPC_SPEECH_RECIPIENT_RULE = '新的NPC发言逐字取本人当前speech，实际听众不得超出该条recipients；亲见动作不等于实际听见话。';
export const NPC_SPEECH_RECIPIENT_REPAIR_RULE = 'repair.details.effectIndex 指被拒台词，proposedRecipients 只是本人提案的受众上限；亲见动作不等于实际听见话。重新核该处实际接触和听众，保其他有依据的物理后果和真实耗时，返回整份裁决。若确缺接触依据，用原query.sourceIds或entityIds查；不能仅凭名单判听见。';

export function isNpcActionPhase(payload, playerEntityId) {
  const task=payload?.task;
  if(payload?.repair || task?.kind!=='adjudicate' || task.phase!==undefined || task.includePlayerAction!==false) return false;
  if(!Array.isArray(task.actingEntityIds)||!task.actingEntityIds.length||task.actingEntityIds.includes(playerEntityId)) return false;
  if(!Array.isArray(payload.proposals)||!payload.proposals.length) return false;
  return task.actingEntityIds.every(id=>payload.proposals.some(proposal=>proposal.actorId===id&&Array.isArray(proposal.attempts)&&proposal.attempts.length>0));
}

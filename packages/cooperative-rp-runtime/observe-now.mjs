import {fail} from './protocol.mjs';

const observationFields = playerEntityId => ({phase:'observe_now',includePlayerAction:true,
  actingEntityIds:[playerEntityId],proposalTaskIds:[]});

export const OBSERVATION_TERMS_RULE='普通未定且未被作者核心保留或专项规则约束的虚构菜单、标价和营业告示，可按世界观、现场与既有事实合理生成本次实际可读的内容；不因影响下一步或含价格、日期就要求已有同句原文。主持采用并发表后保原来源，下轮及冷续沿用，不重抽方便答案。已定条文、已有记录、作者保留核心、现实机构正式事实、正式岗位准入或服务授权，以及 informationAccess、登记交易批次身份／价格／库存／效期／截止、实际取得、许可和本人决定，仍须各自准确原证，不用普通生成改写或冒充批准。物件可见不保证全部字样可读；生成牌面不证明库存、付款、人员在岗或本人承诺。不从缺证据断言牌上没写。只读眼前物件不代查别的目录、不替玩家问人、进入或成交；缺原证的受保护内容交回能核的范围和未知。';
export const OBSERVATION_TERMS_REVIEW_RULE='采用及独立终审先分清合理生成与受保护事项：普通未定虚构牌面可按世界观和当前事实生成，核本次可读范围后显式采用发表，保原来源供下轮及冷续使用。候选的新印字不能证明作者过去已定稿、既有事实已改写或专项许可已生效，也不拿旧目录冒这块牌。与已定事实、保留核心或专项条件冲突，或现实机构正式事实及岗位授权缺原证时，采用前取代候选、按原授权重裁；仅正文加写时走原修订。正文沿已发表内容，不另造条文，不附送库存、成交、在岗或本人决定。';

export function observationTaskRule(playerEntityId, dependencies=[]) {
  const example={id:'新任务ID',kind:'adjudicate',question:'核玩家当下能感知的具体现象',
    ...observationFields(playerEntityId),dependencies,sourceIds:[]};
  return `${JSON.stringify(example)}。用 nextTaskId，不带 playerScope；includePlayerAction 必为 true 表示保留原意，观察不实际走动。`;
}

export function validateObservationTask(task, playerEntityId) {
  if (task.phase === undefined) return;
  if (task.phase !== 'observe_now' || task.includePlayerAction !== true ||
    task.actingEntityIds.length !== 1 || task.actingEntityIds[0] !== playerEntityId || task.proposalTaskIds.length) {
    fail('TASK_INVALID', 'observe_now只允许玩家当前位置当下观察，不消费NPC提案或代做其他人物动作', {
      kind:'observe_now',taskId:task.id,
      expected:observationFields(playerEntityId),
    });
  }
}

export function validateObservationRuling(task, ruling, playerEntityId) {
  if (task.phase !== 'observe_now') return;
  if (ruling.advanceMinutes !== 0 || ruling.stateChanges.length || ruling.completedScheduleIds.length ||
    ruling.effects.some(effect => effect.channel !== 'observed' || effect.speakerId !== undefined ||
      !effect.readerVisible || !effect.observers.includes(playerEntityId))) {
    fail('RULING_INVALID', 'observe_now须0分钟、无状态变更/日程完成/发言，仅给玩家当下实际观察；后段沿原请求另行接续', {kind:'observe_now'});
  }
}

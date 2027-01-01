import { fail } from './protocol.mjs';
import { sceneDangerView } from './scene-danger.mjs';

export const REASONING_MODES=Object.freeze(['auto','fast','standard','deep','low','medium','high']);
export const TURN_TIERS=Object.freeze({
  fast:Object.freeze({historyItems:2,historyBytes:1024,contextBytes:1024,directoryItems:0,directoryBytes:0}),
  standard:Object.freeze({historyItems:6,historyBytes:4096,contextBytes:2048,directoryItems:20,directoryBytes:2048}),
  deep:Object.freeze({historyItems:12,historyBytes:8192,contextBytes:4096,directoryItems:40,directoryBytes:4096}),
});

export const LIVING_TIER_FLOW='living-three-tier@1';
export const FAST_CAPABILITY_NOTICE='轻快档不支持人物信息隔离与防媚主；需要独立人物回应请选标准或深度。';
export function tierCapabilities(mode='standard') {
  const tier={low:'fast',medium:'standard',high:'deep',auto:'standard'}[mode]??mode;
  validateReasoningMode(mode);
  return {tier,historyItems:TURN_TIERS[tier].historyItems,independentActors:tier!=='fast',
    actorIsolation:tier!=='fast',independentWill:tier!=='fast',archiveTools:tier!=='fast',review:false,
    notice:tier==='fast'?FAST_CAPABILITY_NOTICE:''};
}
// 分层主链按主笔给出的回合类型升到standard，绝不根据字面关键词进入deep。
export function selectTurnTier(mode='standard',{input={},turnType}={}) {
  validateReasoningMode(mode);
  const requested={low:'fast',medium:'standard',high:'deep',auto:'standard'}[mode]??mode;
  const types=['chat','stateful','multiple','private','lookup'];
  if(turnType!==undefined&&!types.includes(turnType))fail('TURN_TYPE_INVALID','本轮类型须为chat/stateful/multiple/private/lookup');
  const multiple=new Set((input.communications??[]).flatMap(row=>row.recipients??[])).size>1;
  const needsStandard=Boolean(input.operation)||multiple||turnType!==undefined&&turnType!=='chat';
  const tier=requested==='fast'&&needsStandard?'standard':requested;
  return Object.freeze({requested:mode,tier,reason:requested==='fast'&&needsStandard?'turn_type_standard':'user_tier',
    ...(turnType?{turnType}:{}),budget:TURN_TIERS[tier]});
}

// 专项完整因果调度保原选择器；不计入living-three-tier@1的通过口径。
export function selectAuthoredTurnTier(mode='auto',{input={},work={},state={}}={}) {
  validateReasoningMode(mode);
  const requested={low:'fast',medium:'standard',high:'deep'}[mode]??mode;
  const action=input.text??'';
  const danger=state.sceneDanger?.death||state.sceneDanger?.exposure||Boolean(work.sceneDanger&&sceneDangerView(work,state))||
    /生死|死亡|轮回|重生|杀|自杀|危机|爆炸|跨天|明天|几天|多线|分别|秘密|信息差/u.test(action);
  const specialized=Boolean(input.operation)||Boolean(work.informationAccess&&/发送|留言|消息|手机|读取|读信|看信|查看.*(信息|资料)|告知|设备/u.test(action))||
    Boolean(work.resourcePurchases?.consumption&&/吃|喝|饮|进食/u.test(action))||
    Boolean(work.resourcePurchases?.placement&&/放下|存放|取回|拿回/u.test(action))||
    Boolean((work.worldNodes||work.sceneDanger)&&/走|前往|到达|等|睡|休息|过夜|买|购|付款|支付|结账/u.test(action));
  const hard=Boolean(input.operation)||/买|购|付款|支付|结账|扫码|吃|喝|取回|放下|消息|留言|告知|读取|库存|余额|问|新人物|陌生|关系/u.test(action);
  const multi=(input.communications??[]).some(row=>row.recipients?.length>1);
  const tier=danger||multi||specialized?'deep':hard?'standard':requested==='auto'?'fast':requested;
  return Object.freeze({requested:mode,tier:requested==='deep'?'deep':tier,
    reason:danger?'critical_causality':specialized?'authored_mechanism':multi?'multiple_perspectives':hard?'hard_or_stateful_action':requested==='auto'?'ordinary_scene':'user_tier',
    budget:TURN_TIERS[requested==='deep'?'deep':tier]});
}
export const REASONING_STRATEGY='cooperative-task-routing@3';
const SEMANTIC_REPAIRS=new Set(['RULING_REVIEW_INVALID','PLAYER_TIME_WINDOW_EXCEEDED','REVISION_INVALID']);

export function validateReasoningMode(mode){
  if(!REASONING_MODES.includes(mode))fail('REASONING_MODE_INVALID','流程档须为auto、fast、standard、deep；原low/medium/high仍可用');
  return mode;
}

export function freezeReasoning(config){
  if(config.reasoningMode===undefined)return Object.freeze({});
  return Object.freeze({reasoningMode:validateReasoningMode(config.reasoningMode),strategyVersion:REASONING_STRATEGY});
}

// 档位同时决定流程，不以调用数硬拒单。省略模式保原入口；深度保独立主持终审。
export function reasoningFlow(mode, payload={}) {
  if(mode===undefined)return {mode:'legacy',compactHost:false,combinedNarrativeClose:false};
  validateReasoningMode(mode);
  const deep=mode==='high'||mode==='deep'||mode==='auto'&&Boolean(payload.repair||payload.sceneDanger?.source||
    payload.playerDecisionBoundary||payload.worldHandoff||payload.currentWork?.unadoptedRulingIds?.length>1);
  return {mode:deep?'high':mode==='auto'?'medium':mode,compactHost:true,combinedNarrativeClose:!deep};
}

// 只读取已在该岗位合法packet中的结构元数据；不读人物原文或补取资料。
export function routeReasoning(frozen,{role,payload={}}){
  if(frozen.reasoningMode===undefined)return undefined;
  const mode=validateReasoningMode(frozen.reasoningMode);
  if(frozen.strategyVersion!==REASONING_STRATEGY)fail('REASONING_STRATEGY_INVALID','本轮推理策略版本不匹配');
  const choice=(requested,routeReason)=>({...frozen,requested,routeReason});
  if(['fast','standard','deep'].includes(mode))return choice({fast:'low',standard:'medium',deep:'high'}[mode],'fixed_flow_tier');
  if(mode!=='auto')return choice(mode,'fixed_user_mode');
  const dependencies=new Set([...(payload.task?.dependencies??[]),...(payload.task?.proposalTaskIds??[])]).size;
  const actors=new Set(payload.task?.actingEntityIds??[]).size;
  const rulings=payload.currentWork?.unadoptedRulingIds?.length??0;
  if(SEMANTIC_REPAIRS.has(payload.repair?.code))return choice('high','semantic_repair');
  if(role==='adjudicate'&&actors>1&&dependencies>1)return choice('high','joint_multi_dependency');
  if(role==='adjudicate'&&(actors>1||dependencies>1))return choice('medium','causal_dependencies');
  if(role==='host'&&rulings>1)return choice('medium','multiple_adoptions');
  const current=payload.currentWork,handoff=payload.handoffState;
  const queue=payload.speechReviewQueue, tasks=payload.tasks;
  if(role==='host'&&!payload.repair&&Array.isArray(queue)&&queue.length>0&&queue.length<=2&&Array.isArray(tasks)&&
    current?.actorProposalTaskIds?.length===0&&current.unpublishedSpeechTaskIds?.length===0&&current.unadoptedRulingIds?.length===0&&current.narrativeTaskIds?.length===0&&
    handoff?.incompleteAdoptedRulings?.length===0&&handoff.conflictingActors?.length===0&&Array.isArray(handoff.unresolvedTaskIds)) {
    const pending=new Set(queue.map(row=>row.taskId));
    if(pending.size===queue.length&&queue.every(row=>row.pendingSpeechIds?.length>0&&tasks.some(task=>
      task.id===row.taskId&&task.kind==='actor'&&task.actorId===row.actorId&&task.status==='awaiting_review'))&&
      queue.every(row=>handoff.unresolvedTaskIds.includes(row.taskId))&&handoff.unresolvedTaskIds.every(id=>pending.has(id)||tasks.some(task=>
        task.id===id&&task.kind==='narrate'&&task.status==='waiting'&&task.dependencies?.length>0&&task.dependencies.every(id=>pending.has(id)))))
      return choice('low','bounded_speech_review');
  }
  if(role==='host'&&!payload.repair&&current?.actorProposalTaskIds?.length===1&&
    current.unpublishedSpeechTaskIds?.length===0&&rulings===0&&current.narrativeTaskIds?.length===0&&
    handoff?.unresolvedTaskIds?.length===0&&handoff.incompleteAdoptedRulings?.length===0&&handoff.conflictingActors?.length===0)
    return choice('low','single_proposal_continuation');
  if(payload.queryReplies?.length)return choice('low','query_evidence_available');
  if(role==='adjudicate')return choice('low','bounded_adjudication');
  if(role==='host'&&(rulings===1||payload.currentWork?.narrativeTaskIds?.length))return choice('low','single_result_review');
  return choice('medium','open_task');
}

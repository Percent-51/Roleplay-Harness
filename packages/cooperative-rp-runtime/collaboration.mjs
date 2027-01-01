// 公开入口与本轮账本：只绑定各职责所需的实时读面、写面和操作。
import { checkHandoffAdoption, applyHandoff } from './npc-batch-handoff.mjs';
import { fail, copy, checkAbort, parseMessage, keys, list, text, ids } from './protocol.mjs';
import { encounterWork } from './encounters.mjs';
import { journeysEnabled, activeJourney } from './actor-journeys.mjs';
import { lookupOnlyFactIds } from './information-access.mjs';
import { actorNonliving } from './world-nodes.mjs';
import { explicitWaitLimits } from './player-scope.mjs';
import { PLAYER_SPEECH_RULE, GROUNDED_PLAYER_SPEECH_RULE } from './player-speech.mjs';
import { Materials, HOST_PRIOR_ACTOR_SNAPSHOT_RULE } from './materials.mjs';
import { playerDecisionBoundary } from './player-decision.mjs';
import {
  checkPlacementAdoption, checkConsumptionAdoption, checkPurchaseAdoption, canPayElectronically,
  movePlacedBatch, debitConsumption, debitPurchase
} from './resource-purchases.mjs';
import { currentConversationReplies } from './host-narrative-review.mjs';
import {
  timedPlayerReplyView, orderedActionEvidence, currentObservationEvidence,
  timedArrivalObservationView, spokenReplyBeforeWaitView, npcActionSequence, hostBackgroundPacketView,
  hostSourcedWorkView
} from './host-material-view.mjs';
import { independentSpeech } from './independent-speech.mjs';
import { boundedWaitDeliveryView } from './bounded-wait-packet.mjs';
import {
  SCENE_HOST_RULE, sceneGenerationTask, SCENE_GENERATION_RULE, SCENE_WORK_RULE, sceneReturningView, sceneReturningLocationsView,
  SCENE_RETURNING_RULE
} from './scene-generation.mjs';
import { linkModelEntityConditions, OBSERVATION_BASIS_RULE } from './observation-basis.mjs';
import { dispatchMaterialQuery } from './material-query-tool.mjs';
import { slimContextPacket, sceneMemoryCheck } from './context-slimming.mjs';
import { createContextSupplyRecovery,fullContextSupply,recoveryError,locateDependencyFailure } from './context-supply-recovery.mjs';
import {
  validatePlanShape as validatePlanShapeOperation, taskDependencies as taskDependenciesOperation,
  validateProposal as validateProposalOperation, validateRuling as validateRulingOperation,
  validateCoordination as validateCoordinationOperation,
  validateSameLocationSpeechState as validateSameLocationSpeechStateOperation,
  preflightDangerScopeGaps as preflightDangerScopeGapsOperation,
  preflightTaskGraph as preflightTaskGraphOperation,
  preflightPublicationDependencies as preflightPublicationDependenciesOperation,
  preflightFinishMutation as preflightFinishMutationOperation,
  preflightSupersede as preflightSupersedeOperation, preflightReviews as preflightReviewsOperation,
  preflightPublicationReferences as preflightPublicationReferencesOperation,
  preflightRulingSpeechReservations as preflightRulingSpeechReservationsOperation,
  preflightNarrativeReferences as preflightNarrativeReferencesOperation,
  preflightUnknownReferences as preflightUnknownReferencesOperation,
  preflightAdoptionReviews as preflightAdoptionReviewsOperation,
  projectRulingClock as projectRulingClockOperation,
  offsiteRouteCrossing as offsiteRouteCrossingOperation,
  preflightPublicationTime as preflightPublicationTimeOperation,
  preflightNarrativeRevisions as preflightNarrativeRevisionsOperation
} from './collaboration-preflight.mjs';
import {
  activeTask as activeTaskOperation, isSoloPlayerAct as isSoloPlayerActOperation,
  matchesDangerScopeGap as matchesDangerScopeGapOperation,
  dangerBlockReview as dangerBlockReviewOperation, expandSources as expandSourcesOperation,
  awaitsOwnRulingObservations as awaitsOwnRulingObservationsOperation,
  affectedActorProposals as affectedActorProposalsOperation,
  publicationProposalImpact as publicationProposalImpactOperation,
  handoffState as handoffStateOperation, needsAdoptionReview as needsAdoptionReviewOperation
} from './collaboration-views.mjs';
import {
  stopFutureWorldTasks as stopFutureWorldTasksOperation, invalidateActor as invalidateActorOperation,
  sourceMarker as sourceMarkerOperation, rememberActorAdoption as rememberActorAdoptionOperation,
  publish as publishOperation, publishBatch as publishBatchOperation
} from './collaboration-publish.mjs';
import {
  settleCoordination as settleCoordinationOperation, execute as executeOperation,
  buildActorPayload as buildActorPayloadOperation,
  prepareRulingTiming as prepareRulingTimingOperation,
  buildRulingPayload as buildRulingPayloadOperation,
  buildNarrativePayload as buildNarrativePayloadOperation,
  acceptActorResult as acceptActorResultOperation, acceptRulingResult as acceptRulingResultOperation,
  acceptNarrativeResult as acceptNarrativeResultOperation,
  requestTaskModel as requestTaskModelOperation
} from './collaboration-execute.mjs';
import {
  CORRECTIONS, WORLD_GENERATION_PRINCIPLE, PHYSICAL_CONDITION_ADOPTION_RULE, DIRECT_QUESTION_OPENING,
  HOST_OPEN_RULES, STRICT_OPENING_INSTRUCTIONS, PRIOR_ACT_OPENING_RULE, STRICT_PRIOR_ACT_OPENING_RULE,
  NEARBY_OPENING_COMMANDS, HOST_OPEN_DEFINITION, ROLE_RULES
} from './collaboration-rules.mjs';
import {
  runCollaborationLoop, buildHostStepView as buildHostStepViewOperation,
  buildHostRequest as buildHostRequestOperation, requestHostModel as requestHostModelOperation,
  preflightHostDecision as preflightHostDecisionOperation,
  describeHostRepair as describeHostRepairOperation, applyHostPlan as applyHostPlanOperation,
  finishCollaboration as finishCollaborationOperation,
  dispatchReadyTasks as dispatchReadyTasksOperation
} from './collaboration-loop.mjs';

const validatePlanShape = (...args) => validatePlanShapeOperation(...args);
const taskDependencies = (...args) => taskDependenciesOperation(...args);
const validateProposal = (...args) => validateProposalOperation(...args);
const validateRuling = (...args) => validateRulingOperation(...args);

export async function runCollaboration({
  work, state, input, requestId, call, limits, signal, onEvent = () => {}, groundPlayerActions=false,
  allowMixedAdoption=groundPlayerActions, requireGroundedSpeech=false, retrievalProfile,
  hostCharacterCatalog=false, hostBackgroundCatalog=false, stableRolePrefix=false, workPrograms, bindNarrateMemoryCall,
  knowledgeContext, tier, settleTurn, contextSlimming=false, contextRecovery
}) {
  if(typeof hostBackgroundCatalog!=='boolean')fail('HOST_BACKGROUND_CATALOG_INVALID','主持背景目录开关须为布尔值');
  if(typeof stableRolePrefix!=='boolean')fail('STABLE_ROLE_PREFIX_INVALID','固定岗位前缀开关须为布尔值');
  const recovery=contextRecovery??createContextSupplyRecovery({enabled:contextSlimming,signal,
    onFallback:reason=>onEvent({type:'cooperative.context.fallback',requestId,...reason})});
  work=copy(encounterWork(work,state));
  const worldNodes = !!work.worldNodes;
  const journeys = journeysEnabled(work);
  const arrivalObservations=work.worldNodes?.some(node=>node.changes.some(change=>change.onArrival))===true;
  const worldSightEnabled=work.worldNodes?.some(node=>node.changes.some(change=>change.onArrival?.requiresSight===true))===true;
  const resourcePurchases = !!work.resourcePurchases;
  const consumption = !!work.resourcePurchases?.consumption;
  const placement = !!work.resourcePurchases?.placement;
  const lookupEnabled=!!work.informationAccess;
  let modelWork = worldNodes||resourcePurchases||work.sceneDanger||work.rebirth||work.encounters||lookupEnabled
    ? Object.fromEntries(Object.entries(work).filter(([key])=>!['worldNodes','resourcePurchases','sceneDanger','rebirth','encounters','informationAccess'].includes(key))) : work;
  if(Object.hasOwn(work.initial,'playerOpening')){
    const initial={...work.initial};delete initial.playerOpening;
    modelWork={...modelWork,initial};
  }
  if(lookupEnabled){
    const only=lookupOnlyFactIds(work);
    modelWork.facts=work.facts.filter(row=>!only.has(row.id));
  }
  if(work.sceneDanger&&state.sceneDanger.death)fail('LIFECYCLE_ENDED','本世已结束，不能再进行本世的普通行动');
  if(worldNodes&&input.communications.some(row=>row.recipients.some(id=>actorNonliving(state,id))))
    fail('RECIPIENT_INVALID','已退出活人状态的人物不能作为对话接收者');
  if(journeys&&input.communications.some(row=>row.recipients.some(id=>activeJourney(state,id))))
    fail('RECIPIENT_INVALID','在途人物不能接收当面话');
  const worldHandoffState = { current: undefined };
    const stopFutureWorldTasks = (...args) => stopFutureWorldTasksOperation({ tasks, applied }, ...args);
  const interruptedWorldTasks=new Set();
  const strictSpeech=groundPlayerActions&&requireGroundedSpeech;
  const waitLimits=strictSpeech?explicitWaitLimits(input.text):[];
  const hostRule = requireGroundedSpeech ? ROLE_RULES.host.replace(PLAYER_SPEECH_RULE, GROUNDED_PLAYER_SPEECH_RULE) : ROLE_RULES.host;
  let openingRule = requireGroundedSpeech ? HOST_OPEN_DEFINITION.replace(NEARBY_OPENING_COMMANDS, '') : HOST_OPEN_DEFINITION;
  if(lookupEnabled)openingRule=openingRule.replace('仅当前位置当前观察另可用phase:"observe_now"。',
    '按动作选 phase：当前观察用 "observe_now"；实际查阅 informationAccess.sources 中的资料用 "lookup"，不要走普通裁决。'+
    (work.encounters?.contacts?.length?'当前现场联络的登记用 "encounter"。':''));
  const openingInstructions = requireGroundedSpeech ? (strictSpeech ? STRICT_OPENING_INSTRUCTIONS :
    HOST_OPEN_RULES.replace(DIRECT_QUESTION_OPENING, GROUNDED_PLAYER_SPEECH_RULE)+
    '\n没有当前本人提案时，独立活动先选actor，不能填写尚未取得的proposalTaskIds。')+
    (groundPlayerActions&&Object.values(state.actors).some(actor=>actor.lastActionProposal?.attempts?.length)
      ? '\n'+(strictSpeech?STRICT_PRIOR_ACT_OPENING_RULE:PRIOR_ACT_OPENING_RULE) : '') : HOST_OPEN_RULES;
  const materials = new Materials(work, state, input, requestId, {retrievalProfile,observationBasis:strictSpeech,hostCharacterCatalog:contextSlimming||hostCharacterCatalog,contextSlimming});
  if(knowledgeContext) {
    const originalCall=call;
    call=(role,packet,ticket)=>{
      const receiver=role==='actor'?{role,actorId:packet.payload.actor.id}:{role};
      const supply=knowledgeContext.prepare(materials,receiver,tier.budget);
      return knowledgeContext.withCall({archive:supply.archive,signal,tier:tier.tier},()=>
        originalCall(role,{...packet,payload:{...packet.payload,knowledge:supply.payload}},ticket));
    };
  }
  const turnStartTime = state.time;
  const turnTiming = () => ({startTime:turnStartTime,currentTime:materials.state.time,elapsedMinutes:materials.state.time-turnStartTime});
  const tasks = new Map(), published = new Set(), applied = new Set();
  const turnReviewState = { required:false, speechBases:new Map(), adoption:new Map(), request:undefined };
  
  const requestReview = () => turnReviewState.request;
  const decisionBoundary = () => playerDecisionBoundary(tasks.values(), { applied, publications: trace.publications });
  const stateWrites = new Map();
  const actorAdoptions = new Map();
  const actorActionAdoptions = new Map();
  const actorResultOrder = new Map();
  const actorDecisionBases = new Map();
  const rulingDecisionBases = new Map();
  const rulingTimingOrigins = new Map();
  const dangerScopeGaps = new Map();
  const movementOrigins = new Map();
  const offsiteCrossings = new Set();
  const resourceOrders = new Map(), adoptedResourceScopes = [], encounterOrders=new Map(), lookupOrders=new Map();
  const journeyOrders = new Map();
  const sceneOrders = new Map();
  const lookupDelivery=()=>trace.publications.filter(({taskId,effectIndex})=>effectIndex===0&&lookupOrders.has(taskId))
    .map(({taskId,sourceId})=>({sourceId,status:lookupOrders.get(taskId).blocked?'unavailable':'acquired'}));
  const dossierCandidates=new Map();
    const checkResource=(order,resources,task,time,locationId,prior,view=materials.state)=>{
    if(order.kind==='npc-batch-handoff')return checkHandoffAdoption(order,{...view,resources},task,time,prior);
    if(order.operation)return checkPlacementAdoption(order,resources,task,time,locationId,prior,
      order.spot.sceneEntityId===undefined?undefined:view);
    if(order.rule)return checkConsumptionAdoption(order,resources,task,time,prior);
    const deviceId=work.resourcePurchases.paymentDeviceId;
    if(deviceId!==undefined&&stateWrites.get(`${deviceId}:deviceWrite`)?.version>task.baseVersion)
      fail('PLAN_INVALID','付款设备已有实际状态变化，须按当前条件核购买',{kind:'purchase_stale',taskId:task.id});
    return checkPurchaseAdoption(order,resources,task,time,locationId,prior,canPayElectronically(work,materials.state));
  };
  const applyResource=(resources,order)=>order.kind==='npc-batch-handoff'?applyHandoff(resources,order):order.operation?movePlacedBatch(resources,order):order.rule?debitConsumption(resources,order):debitPurchase(resources,order);
  const rejectedTexts = new WeakMap(), rejectedQueries = new WeakMap(), reviewErrors = new WeakMap();
  const callFailures = new Set();
  const currentReplies = (task, boundary, readable) => groundPlayerActions && requireGroundedSpeech
    ? currentConversationReplies({task, boundary, readable, turnTiming:turnTiming(), publications:trace.publications,
      tasks, applied, playerId:work.play.playerEntityId}) : undefined;
  const currentActionReply = (task, boundary, readable) => timedPlayerReplyView({task,boundary,readable,turnTiming:turnTiming(),
    publications:trace.publications,tasks,applied,playerId:work.play.playerEntityId});
  const currentOrderedAction = (task, boundary, readable) => orderedActionEvidence({task,boundary,readable,
    publications:trace.publications,tasks,applied,playerId:work.play.playerEntityId});
  const currentObservation = (task, boundary, readable) => currentObservationEvidence({task,boundary,readable,worldHandoff:worldHandoffState.current,
    elapsedMinutes:turnTiming().elapsedMinutes,hasCommunications:input.communications.length>0,
    publications:trace.publications,tasks,applied,playerId:work.play.playerEntityId});
  const timedObservationContext = (task,boundary,readable) => ({task,boundary,readable,turnTiming:turnTiming(),
    playerId:work.play.playerEntityId,tasks,applied,publications:trace.publications,worldHandoff:worldHandoffState.current,
    hasCommunications:input.communications.length>0});
  const arrivalObservation = context => timedArrivalObservationView(context,{from:state.locationId,to:materials.state.locationId});
  const currentSpokenReplyBeforeWait = context => spokenReplyBeforeWaitView({...context,
    hasCommunications:context.hasCommunications||Boolean(trace.playerCommunications?.length),
    speechReplyContinuations:trace.speechReplyContinuations});
  const currentNpcActionSequence = (task, boundary, readable) => npcActionSequence({task,boundary,readable,
    publications:trace.publications,tasks,applied,playerId:work.play.playerEntityId});
  const currentIndependentSpeech = (readable,afterSources) => independentSpeech({readable,afterSources,
    publications:trace.publications,tasks,records:materials.state.records,decisionBases:actorDecisionBases});
  
  
  const adoptedPlayerWaits=[];
  const currentBoundedWait = (task,boundary,readable) => boundedWaitDeliveryView({task,boundary,readable,worldHandoff:worldHandoffState.current,
    adoptedWaits:adoptedPlayerWaits,tasks,publications:trace.publications,playerId:work.play.playerEntityId});
  const playerSpeechDelivered=new Set();
  const nearbyReplyWaits=new Map();
  const observationReactionWaits=new Map();
  const speechCorrections=new Map(), observationReports=new Map();
  const interruptedReplies=new Map();
  const replyContext=()=>({playerId:work.play.playerEntityId,actors:materials.state.actors,records:materials.state.records,
    requestId,tasks,publications:trace.publications});
  const publicationBatch = { pending:null };
  const trace = {
  tasks: [], calls: [], publications: [], reviews: [], adoptionReviews: [], requestReviews: [],
  normalizations: [], actorAdoptions: [], consumed: materials.consumed, learned: materials.learned,
  hostSteps: 0
};
  let calls = 0;
  const callCount = () => calls;

  function event(type, data = {}) { onEvent({ type, ...data }); }
  if(recovery.active) {
    try{
      sceneMemoryCheck(materials);
      const recalled=await workPrograms?.prepareContextRecall?.(materials);
      if(recalled)trace.workPrograms=[recalled];
    }catch(error){if(!recovery.disable(error,{stage:'context_recall'}))throw error;}
  }
  async function ask(role, receiver, payload, rule = ROLE_RULES[role], {reviewReadableMaterials, reviewQueryCharacters, replies=[], selectPacketRule} = {}) {
    for (let round = 0; round <= limits.maxQueries; round++) {
      checkAbort(signal);
      if (++calls > limits.maxCalls) fail('CALL_BUDGET_EXHAUSTED', '本轮模型调用预算耗尽');
      const issuedVersion=materials.version;
      let packet = { role, rule, payload: { ...copy(payload), version: issuedVersion, queryReplies: copy(replies),
        creationPrinciple: WORLD_GENERATION_PRINCIPLE } };
      if(workPrograms){
                const viewContext={worldTime:materials.state.time};
        if (['host','adjudicate','actor'].includes(role)) {
          const products=workPrograms.productView?.(receiver,materials);
          if(products?.length) packet.payload.workProgramProducts=products;
        }
        if(role==='host'){
          packet.payload.workProgram=workPrograms.hostView(viewContext);
          packet.rule+='\n'+workPrograms.rule;
        }else{
          const views=workPrograms.projection(receiver,viewContext);
          if(Object.keys(views).length)packet.payload.workProgramViews=views;
        }
        if(role==='actor' && workPrograms.hasResponses){
          const pending=workPrograms.responseView(receiver.actorId,materials);
          if(pending.length){
            packet.payload.workProgramResponses=pending;
            packet.rule+='\nworkProgramResponses 是本人已实际看见的操作的待回应目录，不是人物必须答应。'
              +'有明确判断可在 proposal 附 workProgramResponses:[{id,responseId,args,sourceIds}]，逐项用目录身份、Schema和实际来源；'
              +'暂不判断可省略。只写自己对该操作的回应，不报数值、不代收物、执行动作或知道幕后；整体stance不能替代此具体判断。';
          }
        }
        if(role==='actor' && workPrograms.hasUpdates){
          const updates=workPrograms.updateView(receiver.actorId);
          if(updates.length){
            packet.payload.workProgramUpdates=updates;
            if (workPrograms.updateSourceView) {
              const adoptedStates = [...applied].flatMap(taskId => (tasks.get(taskId).createdStates ?? [])
                .filter(row => published.has(`${taskId}:${row.effectIndex}`)).map(row => row.sourceId));
              packet.payload.workProgramUpdateSources = workPrograms.updateSourceView(receiver.actorId, materials,
                [...trace.publications.map(row => row.sourceId), ...adoptedStates]);
            }
            packet.rule+='\nworkProgramUpdates 是本作品需要程序结算的本人变化目录，不是必须成长或完成。'
              +'真正形成变化可附 proposal.workProgramUpdates:[{id,args,sourceRefs:[{speechIndex:0}]}]，也可引用本轮已采用现场sourceId；'
              +'台词索引只指本提案实际发表的本人陈述，计划和自称不成为物理完成证据；需要实际成果时用已采用裁决来源。'
              +'按目录说明判断含义，不报收益、完整状态或编造已完成。未发生/未定/拒绝可省略；程序核规则与数值。';
            if (packet.payload.workProgramUpdateSources) packet.rule +=
              '\nworkProgramUpdateSources按更新ID列出当前已发表或已采用且后果已发表、本人可读的来源及类型。旧开场/旧历史虽可用于判断，不是本轮成果，不能引用为程序更新依据。sources为空时没有现成来源；仅允许told的更新可引用本提案真实陈述speechIndex，event/state更新须等实际成果。没有新变化就省略，不为生成目录安排额外行动或宣告完成。';
          }
        }
      }
      if(role==='host'&&reviewQueryCharacters&&replies.length)
        packet.payload.work={...packet.payload.work,characters:copy(reviewQueryCharacters)};
      if(role==='host'&&!payload.narrativeReview)packet.payload.sceneCreation=SCENE_HOST_RULE;
      if(role==='adjudicate'&&sceneGenerationTask(work,payload.task)&&
        (payload.task.playerScope?.kind!=='wait'||needsAdoptionReview(payload.task)))packet.payload.sceneCreation=SCENE_GENERATION_RULE+
                (payload.task.playerScope?.kind==='wait'?'\n'+SCENE_WORK_RULE:'')+
        (packet.payload.workProgramProducts?.length?'\n'+workPrograms.rule:'');
      if(packet.payload.sceneCreation){
        const returning=sceneReturningView(work,materials.state);
        const locations=sceneReturningLocationsView(work,materials.state);
        if(returning||locations)packet.payload.sceneReturning={identities:returning??[],
          ...(locations?{locations}:{}),instructions:SCENE_RETURNING_RULE};
      }
      if(role==='host'&&hostBackgroundCatalog){
        packet.payload=hostBackgroundPacketView(work,packet.payload,{allMaterials:materials.visible({role:'host'}),
          queriedSourceIds:materials.consumed.filter(row=>row.receiver.role==='host').flatMap(row=>row.sourceIds)});
        packet.rule+='\nmaterialIndex 中 backgroundCatalog:true 是作者私有长期背景的原来源索引，不是事实摘要。需要具体背景才能判断时，沿原 materials.query 的 sourceIds 或准确 entityIds 查原文；同一背景不在 work.facts 重复发送。当前引用和已查原文保留，本人直接取自己的完整资料。索引不证明人物已联系、已获知或取得装备与许可。';
      }else if(strictSpeech&&role==='host'&&Array.isArray(packet.payload.work?.facts)&&Array.isArray(packet.payload.materials)){
        packet.payload=hostSourcedWorkView(packet.payload);
      }
      if(role==='host'&&hostCharacterCatalog)packet.rule+='\nwork.characters 是作者人物目录：真实当前状态和目标仍在 current；完整侧写只在需要时用原 materials.query 的 sourceIds 精确读 profileSourceId。character_profile 是同版作者指令，不是本世事件或本人决定，不作为任务事实转给其他岗位；人物本人由宿主直接供档。';
      if(strictSpeech)materials.projectOpeningActorSnapshots(receiver,packet.payload);
      if(strictSpeech&&role==='host'&&materials.projectPriorActorSnapshots(packet.payload))
        packet.rule+='\n'+HOST_PRIOR_ACTOR_SNAPSHOT_RULE;
      if(strictSpeech&&role==='host'&&payload.tasks?.some(task=>task.kind==='adjudicate'&&task.status==='resolved'&&
        !applied.has(task.id)&&task.result?.stateChanges?.some(change=>change.condition!==undefined)))
        packet.rule+='\n'+PHYSICAL_CONDITION_ADOPTION_RULE;
      if(strictSpeech&&linkModelEntityConditions(packet.payload,reviewReadableMaterials))packet.rule+='\n'+OBSERVATION_BASIS_RULE;
      if(retrievalProfile&&role!=='narrate')
        packet.payload.historyLookup='已有调用若缺相关旧经历/设定，query可只给question、purpose、当前version，使用自然中文按可读历史检索；确知来源或实体时仍给sourceIds/entityIds。'+
          (role==='actor'?'确实要查阅公开文档但不知道来源ID时，另用scope:"public"与文档中的准确短语作为question，不混sourceIds/entityIds；这是本人实际查阅，不是历史检索。':'')+
          '当前位置、时间、持有物、适用规则按原工作面核，不搜旧状态来代替。';
      if (selectPacketRule) packet.rule = selectPacketRule(packet);
      const originalPacket=packet;
      if(recovery.active) {
        try{packet=slimContextPacket(packet,{work,materials,input,requestId,programRule:workPrograms?.rule});}
        catch(error){if(!recovery.disable(error,{stage:'packet_projection',role}))throw error;}
      }
      if(recovery.reason)packet=fullContextSupply(packet,{work,modelWork,materials});
      if(settleTurn&&role==='narrate'){
        const settled=settleTurn({state:materials.state,...(work.relations!==undefined?{
          relationTaskIds:[...tasks.values()].filter(task=>task.sourceMarker).map(task=>task.id)}:{})});
        materials.state=copy(settled.state);
        // 原 Materials.complete 仍负责最终计轮，ready 只预报同一轮号。
        materials.state.turns=state.turns;
        packet.payload.promptContextDelta=settled.outputs.promptContextDelta;
        packet.payload.finalOnly=true;
      }
      let response;
      const invoke=async()=>bindNarrateMemoryCall && role === 'narrate'
        ? await call(role, packet, bindNarrateMemoryCall({materials,requestId,signal,readAdoptedPlayerCommunications:()=>trace.playerCommunications??[]}))
        : await call(role, packet);
      try { response = contextSlimming?await recovery.withFullPacket(()=>fullContextSupply(originalPacket,{work,modelWork,materials}),invoke):await invoke(); }
      catch (error) { callFailures.add(error); throw error; }
      checkAbort(signal);
      trace.calls.push({ role, callId: response.callId, version: materials.version, taskId: payload.task?.id ?? null });
      let value;
      try { value = parseMessage(response.text); }
      catch (error) { if (error.code === 'MODEL_JSON_INVALID') rejectedTexts.set(error, response.text); throw error; }
      if(contextSlimming&&value?.kind==='context_supply_unavailable')
        fail(value.error.code,value.error.message,value.error.details);
      if (value?.kind !== 'query') return value;
      let batch;
      try {
        keys(value, ['kind','queries'], 'queryMessage');
        if (round === limits.maxQueries) fail('QUERY_BUDGET_EXHAUSTED', '本职责资料补查预算耗尽');
        const queries = list(value.queries, 'queries');
        if (!queries.length) fail('MESSAGE_INVALID', '空资料请求');
        batch=await dispatchMaterialQuery({materials,receiver,signal,queries,callId:response.callId,
          ...(role==='actor'?{issuedVersion}:{})});
      } catch(error) {
        if (error.code==='MESSAGE_INVALID') rejectedQueries.set(error,value);
        throw error;
      }
      replies.push(...batch.replies);
      event('cooperative.query', { role, taskId: payload.task?.id ?? null, results: replies.at(-1).result.items.length, toolId:batch.toolId });
    }
  }

    const activeTask = (...args) => activeTaskOperation({ tasks }, ...args);

    const validateCoordination = (...args) => validateCoordinationOperation({ materials, work }, ...args);

    const isSoloPlayerAct = (...args) => isSoloPlayerActOperation({ work }, ...args);

    const validateSameLocationSpeechState = (...args) => validateSameLocationSpeechStateOperation({ strictSpeech, isSoloPlayerAct, work, rulingDecisionBases }, ...args);

    const matchesDangerScopeGap = (...args) => matchesDangerScopeGapOperation(...args);

    const dangerBlockReview = (...args) => dangerBlockReviewOperation({ input, applied, isSoloPlayerAct, work, materials, matchesDangerScopeGap, dangerScopeGaps, tasks }, ...args);

    const preflightDangerScopeGaps = (...args) => preflightDangerScopeGapsOperation({ dangerScopeGaps, work, materials, isSoloPlayerAct, matchesDangerScopeGap }, ...args);

    const settleCoordination = (...args) => settleCoordinationOperation({ validateCoordination, materials, work, isSoloPlayerAct, dangerScopeGaps, event }, ...args);

    const expandSources = (...args) => expandSourcesOperation({ tasks, materials }, ...args);

    const awaitsOwnRulingObservations = (...args) => awaitsOwnRulingObservationsOperation({ observationReactionWaits, applied, tasks, published }, ...args);

    const preflightTaskGraph = (...args) => preflightTaskGraphOperation({ tasks, taskDependencies, work }, ...args);

    const affectedActorProposals = (...args) => affectedActorProposalsOperation({ tasks }, ...args);

    const publicationProposalImpact = (...args) => publicationProposalImpactOperation({ affectedActorProposals, applied, published }, ...args);

    const preflightPublicationDependencies = (...args) => preflightPublicationDependenciesOperation({ publicationProposalImpact, tasks, taskDependencies }, ...args);

    const handoffState = (...args) => handoffStateOperation({ tasks, applied, published, materials }, ...args);

    const preflightFinishMutation = (...args) => preflightFinishMutationOperation({ tasks, materials }, ...args);

    const preflightSupersede = (...args) => preflightSupersedeOperation({ tasks }, ...args);

    const preflightReviews = (...args) => preflightReviewsOperation({ tasks, materials }, ...args);

    const preflightPublicationReferences = (...args) => preflightPublicationReferencesOperation({ published, groundPlayerActions, tasks }, ...args);

    const preflightRulingSpeechReservations = (...args) => preflightRulingSpeechReservationsOperation({ tasks, applied, work, published }, ...args);

    const preflightNarrativeReferences = (...args) => preflightNarrativeReferencesOperation({ materials }, ...args);

    const preflightUnknownReferences = (...args) => preflightUnknownReferencesOperation({ materials, taskDependencies, tasks }, ...args);

    const needsAdoptionReview = (...args) => needsAdoptionReviewOperation({ tasks }, ...args);

    const preflightAdoptionReviews = (...args) => preflightAdoptionReviewsOperation({ applied, reviewErrors, tasks, needsAdoptionReview, materials, work, journeyOrders, resourceOrders }, ...args);

  function addTasks(rows) {
    for (const row of list(rows, 'plan.tasks')) {
      if (!row || !['actor','adjudicate','narrate'].includes(row.kind)) fail('TASK_INVALID', '任务类型无效');
      const fields = ['id','kind','dependencies','sourceIds'];
      if (row.kind === 'actor') fields.push('actorId','mode');
      if (row.kind === 'adjudicate') fields.push('question','actingEntityIds','proposalTaskIds','includePlayerAction','phase','playerScope','replyAfterDelivery');
      if (row.kind === 'narrate') fields.push('revisionOf','corrections','revisionChecks','closeTurn');
      keys(row, fields, 'task'); text(row.id, 'task.id'); ids(row.dependencies, 'task.dependencies'); ids(row.sourceIds, 'task.sourceIds');
      if (!/^t[1-9][0-9]*$/.test(row.id)) fail('TASK_ID_INVALID', '任务ID须为不承载人物材料的t加正整数');
      if (tasks.has(row.id)) fail('TASK_ID_DUPLICATE', '任务ID不得复用');
      if (row.kind === 'actor' && (!work.characters.some(actor => actor.id === row.actorId) || !['react','act'].includes(row.mode))) fail('ACTOR_INVALID', '人物任务身份或模式无效');
      if (row.kind === 'adjudicate') {
        text(row.question, 'task.question'); ids(row.proposalTaskIds, 'task.proposalTaskIds');
        ids(row.actingEntityIds, 'task.actingEntityIds');
        if (row.actingEntityIds.some(id => !work.entities.some(entity => entity.id === id && entity.kind === 'person'))) fail('ENTITY_INVALID','行动者必须是本作品人物');
        if (typeof row.includePlayerAction !== 'boolean') fail('TASK_INVALID', '裁决须明确是否消费原玩家行动');
        if (row.actingEntityIds.includes(work.play.playerEntityId) && !row.includePlayerAction) fail('PLAYER_ACTION_REQUIRED','玩家行动必须由显式原输入支持');
      }
      if (row.revisionOf !== undefined) {
        const prior = tasks.get(row.revisionOf);
        if (!prior || prior.kind !== 'narrate' || prior.status !== 'superseded') fail('REVISION_INVALID', '修订必须指向已取代的正文');
        ids(row.corrections, 'task.corrections');
        if (!row.corrections.length || row.corrections.some(code => !CORRECTIONS.includes(code))) fail('REVISION_INVALID', '未知修订原因');
      } else if (row.corrections !== undefined) fail('REVISION_INVALID', '修订原因缺少原正文');
      const receiver = { role: row.kind, ...(row.kind === 'actor' ? { actorId: row.actorId } : {}) };
      const dependencies=taskDependencies(row);
      const sourceIds = [...new Set(row.sourceIds.flatMap(reference=>dependencies.includes(reference)&&!tasks.get(reference)?.publishedIds?.length
        ? [reference] : expandSources(receiver,[reference])))];
      if(row.kind==='actor')for(const prior of tasks.values())if(prior.kind==='actor'&&prior.actorId===row.actorId&&prior.status==='awaiting_review'){
        // 新任务会获得本人全部已授权材料，实际接续替代旧台词影响检查，不再遗留僵死旧提案。
        prior.status='superseded';prior.supersededBy=row.id;
        event('cooperative.superseded',{taskId:prior.id,reason:'actor-continuation'});
      }
      tasks.set(row.id, { ...copy(row), dependencies, sourceIds, status: 'pending', version: materials.version, result: null, publishedIds: [] });
    }
  }

    const invalidateActor = (...args) => invalidateActorOperation({ publicationBatch, affectedActorProposals, event, groundPlayerActions, replyContext, actorDecisionBases, interruptedReplies }, ...args);

    const sourceMarker = (...args) => sourceMarkerOperation({ materials }, ...args);

    const rememberActorAdoption = (...args) => rememberActorAdoptionOperation({ actorResultOrder, actorAdoptions, actorActionAdoptions }, ...args);

    const publish = (...args) => publishOperation({
  interruptedWorldTasks, activeTask, published, rememberActorAdoption, sourceMarker, materials, work,
  dossierCandidates, invalidateActor, trace, encounterOrders, lookupOrders, journeyOrders, applied,
  resourceOrders, checkResource, adoptedResourceScopes, needsAdoptionReview, turnReviewState,
  worldNodes, journeys, requestId, stateWrites, tasks, stopFutureWorldTasks, worldHandoffState, event,
  input, adoptedPlayerWaits, sceneOrders, modelWork, applyResource, strictSpeech, groundPlayerActions,
  arrivalObservations, before: state
}, ...args);

    const projectRulingClock = (...args) => projectRulingClockOperation({ journeys, work, requestId }, ...args);

    const offsiteRouteCrossing = (...args) => offsiteRouteCrossingOperation({ work, strictSpeech }, ...args);

    const preflightPublicationTime = (...args) => preflightPublicationTimeOperation({
  tasks, published, applied, publications:trace.publications, materials, adoptedPlayerWaits, sceneOrders, work,
  resourcePurchases, adoptedResourceScopes, worldNodes, journeys, input, encounterOrders,
  lookupOrders, resourceOrders, checkResource, offsiteCrossings, offsiteRouteCrossing,
  projectRulingClock, journeyOrders, arrivalObservations, applyResource, movementOrigins, stateWrites,
  waitLimits, groundPlayerActions
}, ...args);

    const preflightNarrativeRevisions = (...args) => preflightNarrativeRevisionsOperation({ tasks, input, materials }, ...args);

    const buildActorPayload = step => buildActorPayloadOperation({
  strictSpeech, materials, actorDecisionBases, settleCoordination, work, tasks, requestId, applied,
  trace, input, turnStartTime, observationReports, state, ...step
});
  const prepareRulingTiming = step => prepareRulingTimingOperation({ activeTask, tasks, ...step });
  const buildRulingPayload = step => buildRulingPayloadOperation({
  work, strictSpeech, resourcePurchases, materials, worldSightEnabled, consumption, placement,
  requestId, movementOrigins, activeTask, published, input, lookupEnabled, groundPlayerActions,
  requireGroundedSpeech, tasks, applied, turnStartTime, adoptedPlayerWaits, worldNodes,
  rulingDecisionBases, rulingTimingOrigins, decisionBoundary, ...step
});
  const buildNarrativePayload = step => buildNarrativePayloadOperation({
  input, strictSpeech, worldHandoffState, work, materials, lookupDelivery, decisionBoundary,
  requestReview, turnTiming, requestId, currentReplies, tasks, groundPlayerActions,
  requireGroundedSpeech, currentBoundedWait, currentNpcActionSequence, currentActionReply, applied,
  trace, currentObservation, timedObservationContext, currentSpokenReplyBeforeWait,
  arrivalObservation, currentOrderedAction, currentIndependentSpeech, ...step
});
  const requestTaskModel = step => requestTaskModelOperation({ strictSpeech, groundPlayerActions, stableRolePrefix, ask, isSoloPlayerAct, resourcePurchases, consumption, placement, work, ...step });
  const acceptActorResult = step => acceptActorResultOperation({ validateProposal, work, workPrograms, materials, dossierCandidates, observationReports, ...step });
  const acceptRulingResult = step => acceptRulingResultOperation({
  offsiteCrossings, resourceOrders, encounterOrders, lookupOrders, journeyOrders, sceneOrders,
  needsAdoptionReview, work, materials, validateRuling, groundPlayerActions, strictSpeech,
  worldSightEnabled, movementOrigins, validateSameLocationSpeechState, tasks, settleCoordination,
  input, worldNodes, offsiteRouteCrossing, journeys, arrivalObservations, waitLimits, applied,
  requireGroundedSpeech, trace, event, ...step
});
  const acceptNarrativeResult = step => acceptNarrativeResultOperation({ materials, worldHandoffState, strictSpeech, event, ...step });
  const execute = (...args) => executeOperation({
  materials, worldNodes, journeys, buildRulingPayload, observationReactionWaits, applied, trace,
  expandSources, speechCorrections, tasks, buildActorPayload, work, strictSpeech,
  buildNarrativePayload, requestTaskModel, settleCoordination, event, callFailures, limits, callCount,
  rejectedTexts, rejectedQueries, actorResultOrder, actorDecisionBases, signal, prepareRulingTiming,
  acceptActorResult, acceptRulingResult, acceptNarrativeResult
}, ...args);

  const buildHostStepView = step => buildHostStepViewOperation({
  tasks, applied, published, materials, modelWork, input, turnTiming, worldHandoffState, work,
  encounterOrders, sceneOrders, lookupOrders, rulingTimingOrigins, groundPlayerActions,
  publicationProposalImpact, playerSpeechDelivered, requestId, handoffState, needsAdoptionReview,
  openingInstructions, consumption, placement, adoptedPlayerWaits, turnReviewState, decisionBoundary,
  requireGroundedSpeech, turnStartTime, allowMixedAdoption, strictSpeech, nearbyReplyWaits,
  interruptedReplies, replyContext, trace, currentReplies, currentActionReply, currentOrderedAction,
  currentSpokenReplyBeforeWait, timedObservationContext, currentBoundedWait, currentNpcActionSequence,
  currentObservation, arrivalObservation, currentIndependentSpeech, observationReports,
  isSoloPlayerAct, resourceOrders, ...step
});
  const buildHostRequest = step => buildHostRequestOperation({
  groundPlayerActions, requireGroundedSpeech, tasks, strictSpeech, hostRule, openingRule, requestId,
  openingInstructions, applied, trace, work, published, hostBackgroundCatalog, materials,
  turnStartTime, worldHandoffState, state, turnReviewState, input, resourceOrders, worldNodes,
  projectRulingClock, journeys, playerSpeechDelivered, matchesDangerScopeGap, dangerScopeGaps,
  resourcePurchases, rulingDecisionBases, lookupEnabled, lookupDelivery, isSoloPlayerAct,
  lookupOrders, encounterOrders, ...step
});
  const requestHostModel = step => requestHostModelOperation({
  ask, input, work, requestId, turnReviewState, strictSpeech, worldHandoffState, applied,
  resourcePurchases, consumption, journeys, placement, requireGroundedSpeech, materials, tasks,
  groundPlayerActions, ...step
});
  const preflightHostDecision = step => {
    // 新建/待完 publish 在任务注册、采用及投递前拒绝，完整恢复也保同一门。
    if(contextSlimming&&Array.isArray(step.hostDecision?.publish))for(const [index,row]of step.hostDecision.publish.entries()) {
      const target=tasks.get(row.taskId);
      const fresh=step.hostDecision.tasks?.find(task=>task.id===row.taskId);
      // 原合同允许新 actor/adjudicate 的未来发表意向；只拒错误的正文发表或旧任务抢跑。
      if(!target&&fresh&&fresh.kind!=='narrate')continue;
      if(!target||target.status!=='resolved')fail('DEPENDENCY_INVALID','任务结果未解决或已过期',
        {id:row.taskId,field:`publish[${index}].taskId`,dependencyId:row.taskId,
          actualStatus:target?.status??(step.hostDecision.tasks?.some(task=>task.id===row.taskId)?'new':'missing'),requiredStatus:'resolved'});
    }
    return preflightHostDecisionOperation({
  workPrograms, tasks, materials, trace, event, requestId, requireGroundedSpeech, published, applied,
  groundPlayerActions, validatePlanShape, work, lookupEnabled, preflightSupersede, input,
  preflightDangerScopeGaps, worldHandoffState, worldNodes, journeys, playerSpeechDelivered,
  dangerBlockReview, turnReviewState, preflightTaskGraph, preflightPublicationReferences,
  strictSpeech, preflightRulingSpeechReservations, preflightReviews, preflightNarrativeReferences,
  preflightUnknownReferences, preflightPublicationTime, preflightNarrativeRevisions,
  preflightFinishMutation, preflightAdoptionReviews, actorDecisionBases, limits,
  preflightPublicationDependencies, interruptedReplies, replyContext, ...step
    }).catch(error=>{throw contextSlimming?locateDependencyFailure(error,step.hostDecision):error;});
  };
  const describeHostRepair = step => describeHostRepairOperation({
  callFailures, strictSpeech, tasks, callCount, limits, reviewErrors, groundPlayerActions,
  turnReviewState, materials, rejectedTexts, rejectedQueries, event, ...step
});
  const publishBatch = action => publishBatchOperation({ publicationBatch, invalidateActor }, action);
  const applyHostPlan = step => applyHostPlanOperation({
  tasks, materials, trace, event, publishBatch, publish, turnReviewState, work, playerSpeechDelivered,
  invalidateActor, addTasks, observationReactionWaits, nearbyReplyWaits, speechCorrections, ...step
});
  const finishCollaboration = step => finishCollaborationOperation({
  workPrograms, activeTask, materials, tasks, applied, published, actorAdoptions, trace, event,
  requestId, actorActionAdoptions, groundPlayerActions, ...step
});
  const dispatchReadyTasks = step => dispatchReadyTasksOperation({
  signal, interruptedReplies, tasks, replyContext, nearbyReplyWaits, published,
  awaitsOwnRulingObservations, applied, execute, limits, event, trace, ...step
});
  const recoverHostStep=({error,hostPayload,hostDecision})=>{
    if(!recovery.disable(error,{stage:'host_decision',role:'host'}))return false;
    hostPayload.repair={...recoveryError(error),rejectedOutput:copy(hostDecision??null),remaining:1};
    hostPayload.instructions+='\n已切回完整供给；被拒计划全未生效，保已登记任务、scope 和已采用结果。只重交合法完整计划；即时 publish 只引用已完成结果，新 narrate 先执行、下次才验读，不提前发表。原合同合法的新 actor/adjudicate 未来发表意向仍可用，未产生结果不作为已发生事实。';
    return true;
  };
  const loop=()=>runCollaborationLoop({
  limits, signal, trace, buildHostStepView, buildHostRequest, requestHostModel, preflightHostDecision,
  describeHostRepair, applyHostPlan, finishCollaboration, dispatchReadyTasks,
  ...(contextSlimming?{recoverHostStep}:{})
});
  try {
    let result;
    try{result=await loop();}
    catch(error){
      if(!recovery.disable(error,{stage:'collaboration_execution'}))throw error;
      // 保已采用账和待办；只重试完整供给，不重演已完成程序或已发表后果。
      result=await loop();
    }
    if(recovery.reason)result.trace.contextFallback={...copy(recovery.reason),replyMode:'full_supply'};
    return result;
  }catch(error){
    if(!recovery.reason||!recovery.canRecover(error))throw error;
    // 完整链路仍失败：回到最后已提交场景，不提交半完成的动作/资源/人物变化。
    const safe=new Materials(work,state,{communications:[]},requestId),playerId=work.play.playerEntityId;
    const known=trace.workPrograms?.map(row=>row.receipt?.result).find(row=>row?.known&&typeof row.text==='string');
    const scene=safe.visible({role:'narrate'}).filter(row=>['event','told'].includes(row.kind)&&
      row.entityIds.includes(state.locationId)).at(-1);
    const body=[known?.text??scene?.text??'你仍在原来的位置，尚未确认新的变化。',
      '这一轮没有完成后续操作；未完成的事没有成为已经发生的结果。你可以从眼前的局面继续。'].join('\n\n');
    const source=safe.add({kind:'event',text:body,entityIds:[playerId,state.locationId],knownBy:[playerId],readerVisible:true,public:false,sourceIds:scene?[scene.id]:[]});
    return {text:body,state:safe.complete(),trace:{...copy(trace),tasks:[],publications:[],actorAdoptions:[],
      contextFallback:{...copy(recovery.reason),fullSupplyError:recoveryError(error),replyMode:'committed_scene',discardedDraft:true,sourceIds:[source.id]}}};
  }
}

export { ROLE_RULES, WORLD_GENERATION_PRINCIPLE };

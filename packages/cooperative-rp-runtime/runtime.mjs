import {registerNativeMemoryRuntime} from './engine/native-memory-descriptor.mjs';
import {captureStoreContext} from '../../harness-v1/store-context-owner.mjs';
import {createMemoryInstanceSource} from './engine/memory-instance-source.mjs';
import {createCooperativeMemoryPublication} from './engine/memory-publication.mjs';
import { SNAPSHOT_KIND, lastSnapshot, publicTurnWork, packageBinding } from './engine/committed-snapshot.mjs';
import { createCooperativeMemoryAuthority } from './engine/memory-authority.mjs';
import { createMemoryCommittedPrefixOwner } from './engine/memory-committed-prefix.mjs';
import { createMemoryCommittedReceipts } from './engine/memory-committed-receipts.mjs';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isDeepStrictEqual } from 'node:util';
import { openInstance } from '../../harness-v1/runtime.mjs';
import { createMemoryStore } from '../../harness-v1/memory-store.mjs';
import { createSqliteStore, assertInstanceId } from '../../harness-v1/sqlite-store.mjs';
import { assertManifest } from '../../harness-v1/contracts.mjs';
import { firstPlayerOpening, validateWork } from './work.mjs';
import { Materials } from './materials.mjs';
import { initialHardState as initialState } from './soft-hard-state.mjs';
import {hasDeterministicState,applyGaugeProposals,applyFlagGrantEvents,projectDeterministicState,readGaugeProposals,GAUGE_PROPOSAL_RULE} from './deterministic-gauges.mjs';
import {hasRelations,projectRelations,settleRelations,relationPacket,readRelationEvents} from './relations.mjs';
import {createGaugeToolTurn} from './gauge-tool-turn.mjs';
import {MESSAGE_REVISION_KIND,revisedConversation,revisionContext,remapRevision} from './message-revisions.mjs';
import { runCollaboration, ROLE_RULES } from './collaboration.mjs';
import { checkAbort, copy, fail, text, validateInput, validateLimits } from './protocol.mjs';
import { modelMessage } from './model-message.mjs';
import { validateReasoningMode, freezeReasoning, routeReasoning, selectTurnTier, selectAuthoredTurnTier, tierCapabilities } from './reasoning.mjs';
import { createCooperativeKnowledge } from './knowledge-context.mjs';
import { runTieredCollaboration, storyBoundary, narrateHardBoundary } from './tiered-collaboration.mjs';
import { createCachePrefix, measureCachePrefixStability } from './cache-prefix.mjs';
import { invokeWithContinuation, addTokenUsage } from './output-continuation.mjs';
import { createRevisionFencedArchive } from './archive-fence.mjs';
import { publicConversation } from './public-conversation.mjs';
import { createSqliteRequestJournal, publicRequests, publicRequestError } from './request-journal.mjs';
import { RETRIEVAL_PROFILE } from './material-retrieval.mjs';
import { isRebirthCommand, rebirthStatus, reincarnate } from './rebirth.mjs';
import { encounterWork } from './encounters.mjs';
import { survivalView, placementView } from './resource-purchases.mjs';
import { WORK_PROGRAM_ROLE, WORK_PROGRAM_RULE } from './cooperative-work-programs.mjs';
import { projectVisualUi } from './visual-ui-projection.mjs';
import {hasTurnResonance,createTurnResonanceOwner,resolveUiEvent,TURN_FACT_RULE} from './turn-resonance.mjs';
import {runResolvedUiTurn} from './resolved-ui-turn.mjs';
import {memoryV2ScopeKey} from '../memory-service/v2/scope.mjs';
import { PENDING_INPUT_KIND, BRANCH_ORIGIN_KIND, savedMessages, selectSavedAnchor, readKnowledgeSaveSurface } from './saved-operations.mjs';
import { validateMessageQuote } from '../compatibility/message-quote.mjs';
import { validateContextSlimming, sceneMemoryCheck } from './context-slimming.mjs';
import { createContextSupplyRecovery,recoveryError } from './context-supply-recovery.mjs';
import { guardLivingNarrative } from './publication.mjs';
import { promptCacheConfig, createPrefixDiagnostics } from '../prompt-cache/prefix.mjs';
import { dshRuntimeEnabled, createLivingWorldFoundation, livingWorldSessionRoot } from './dsh-runtime/foundation.mjs';

const freezePrivate=value=>{if(value&&typeof value==='object'){for(const part of Object.values(value))freezePrivate(part);Object.freeze(value);}return value;};
const trustedMemoryStores = new WeakSet();
const INITIAL_REQUEST = '__cooperative_initial__';
const REASONING_CONFIG_KIND = 'cooperative.reasoning-config@1';

function hostPackage(work, entry, workPrograms, perform, knowledge) {
  // 作者只传JSON作品，执行入口由本域宿主静态import，不执行作品代码。
  const roles = Object.keys(ROLE_RULES);
  const {packageId,packageDigest:digest}=packageBinding(work,workPrograms);
  const programAgent=workPrograms?[{id:WORK_PROGRAM_ROLE,definition:'roles/work-program.md',execution:'program',
    implementation:{file:'trusted-work-program.mjs',export:'run'},tools:[workPrograms.tool.id],skills:[],
    context:{scope:'auto-injection',autoInject:{history:'none',worldRecords:'none',cardKeys:[]}}}]:[];
  const manifest = assertManifest({ apiVersion:1,id:packageId,version:'1',
    template:{id:'cooperative-rp-runtime',version:'1'},entry:'host-entry.mjs',state:{mode:'records'},
      agents:roles.map(id=>({id,definition:`roles/${id}.md`,execution:'model',tools:(knowledge?.specs??[]).map(row=>row.id),skills:[],
      context:{scope:'auto-injection',autoInject:{history:'none',worldRecords:'none',cardKeys:[]}}})).concat(programAgent),
    tools:[...(workPrograms?[{...workPrograms.tool,implementation:'trusted-work-program-tool.mjs'}]:[]),
      ...(knowledge?.specs??[]).map(row=>({...row,implementation:'trusted-knowledge-tool.mjs'}))],card:{},steps:[] });
  return { manifest,digest,executionProfileDigest:digest,
    snapshot:{digest,files:new Map(roles.map(id=>[`roles/${id}.md`,{bytes:Buffer.from(ROLE_RULES[id])}])
      .concat(workPrograms?[['roles/work-program.md',{bytes:Buffer.from(WORK_PROGRAM_RULE)}]]:[]))},
    createExecutionContext:()=>({entry,
      toolImplementations:new Map([...(workPrograms?[[workPrograms.tool.id,perform]]:[]),...(knowledge?.implementations??[])]),
      programImplementations:new Map(workPrograms?[[WORK_PROGRAM_ROLE,async(packet,services)=>{
        const receipt=await services.tools.call(workPrograms.tool.id,JSON.parse(packet.messages[0].content));
        return {text:JSON.stringify(receipt)};
      }]]:[]),stepImplementations:new Map(),
      run:callback=>callback(),inspect:()=>({kind:'host-imported-fixed-cooperative-entry'}),close:()=>{}}) };
}

export function readPersistentPlayerHead({dataRoot,work:value,instanceId,workPrograms}){
  text(dataRoot,'dataRoot');
  const work=validateWork(value);
  const reader=createSqliteStore({dataRoot}).openInstanceReadOnly({instanceId,...packageBinding(work,workPrograms)});
  try{
    const completed=reader.findLatestCompleted();
    const saved=lastSnapshot(completed?completed.worldRecords:reader.readRecords());
    if(!saved)fail('INSTANCE_FORMAT_INVALID','实例没有已提交的协作保存面');
    if(!isDeepStrictEqual(saved.state.work,work))fail('WORK_BINDING_MISMATCH','实例绑定作品内容与当前作品不同');
    const {turns,time}=saved.state;
    let turnId=null, body;
    if(completed){
      const [latest]=publicConversation([completed.turn],id=>id===completed.requestId?completed:undefined,work,publicTurnWork(work),
        workPrograms?{validateOperation:workPrograms.validateOperation}:undefined);
      if(saved.requestId!==latest.requestId||!Number.isSafeInteger(turns)||turns<1)
        fail('PUBLIC_CONVERSATION_INVALID','最后提交与协作保存面不一致');
      ({turnId,text:body}=latest);
    }else{
      if(saved.requestId!==INITIAL_REQUEST||turns!==0)fail('PUBLIC_CONVERSATION_INVALID','零轮开场与协作保存面不一致');
      const scene=saved.state.records.find(row=>row.id==='scene:initial'&&row.readerVisible);
      body=scene&&firstPlayerOpening(work,scene.text);
    }
    text(body,'player body');
    const placement=placementView(work,saved.state);
    return {instanceId,workId:work.id,workVersion:work.version,title:work.title,turns,time,turnId,text:body,
      ...rebirthStatus(work,saved.state),...survivalView(work,saved.state),...(placement?{placement}:{}),
      ...(hasRelations(work)?{relations:projectRelations(work,saved.state.relations)}:{})};
  }finally{reader.close();}
}

/** backup owner的原保存读者：只读SQLite schema v3，不接模型或可见materials重建。 */
export function readPersistentSaveSurface({dataRoot,work:value,instanceId,workPrograms}){
  const work=validateWork(value),reader=createSqliteStore({dataRoot}).openInstanceReadOnly({instanceId,...packageBinding(work,workPrograms)});
  try{
    const surface=reader.readSaveSurface(),records=surface.tables.commits.flatMap(row=>JSON.parse(row.world_records_json??'[]'));
    const saved=lastSnapshot(records);
    if(!saved||!isDeepStrictEqual(saved.state.work,work))fail('WORK_BINDING_MISMATCH','完整保存面不属于当前原作品');
    return copy(surface);
  }finally{reader.close();}
}

function* initializeRuntime({ work:value, backend, store:providedStore, instanceId=`cooperative-${randomUUID()}`, limits:rawLimits={}, onEvent=()=>{}, requestJournal, groundPlayerActions=false, requireGroundedSpeech=false, retrievalProfile,hostCharacterCatalog=false,hostBackgroundCatalog=false,stableRolePrefix=false,workPrograms,memory,nativePreparation,architecture,knowledge,reasoningMode,contextSlimming=false,promptCache,onPromptCacheDiagnostic,dshRuntime='off',dshDataRoot }) {
  let store=providedStore===undefined?createMemoryStore():providedStore;
  if(providedStore===undefined)trustedMemoryStores.add(store);
  const work=validateWork(value),limits=validateLimits(rawLimits);
  validateContextSlimming(contextSlimming);
  if(architecture!==undefined&&architecture!=='soft-hard@2')fail('COOPERATIVE_ARCHITECTURE_INVALID','未知运行架构');
  if(reasoningMode!==undefined)validateReasoningMode(reasoningMode);
  const inputOptions=workPrograms?{validateOperation:workPrograms.validateOperation}:undefined;
  if(workPrograms)workPrograms.validateWork(work);
  if(typeof hostCharacterCatalog!=='boolean')fail('HOST_CHARACTER_CATALOG_INVALID','主持人物目录开关须为布尔值');
  if(typeof hostBackgroundCatalog!=='boolean')fail('HOST_BACKGROUND_CATALOG_INVALID','主持背景目录开关须为布尔值');
  if(typeof stableRolePrefix!=='boolean')fail('STABLE_ROLE_PREFIX_INVALID','固定岗位前缀开关须为布尔值');
  assertInstanceId(instanceId);
  if (retrievalProfile!==undefined&&retrievalProfile!==RETRIEVAL_PROFILE) fail('RETRIEVAL_PROFILE_INVALID','未识别的资料检索方案');
  if (!backend || typeof backend.invoke!=='function' || typeof backend.id!=='string') fail('BACKEND_INVALID','运行系统须注入模型/Mock后端');
  const useDsh=dshRuntimeEnabled(dshRuntime);
  if(useDsh&&architecture!=='soft-hard@2')fail('DSH_RUNTIME_SCOPE','dshRuntime 仅用于 Living-World');
  const foundation=useDsh?createLivingWorldFoundation({store,instanceId,
    sessionRoot:dshDataRoot===undefined?undefined:livingWorldSessionRoot(dshDataRoot,instanceId)}):undefined;
  if(foundation)store=foundation.store;
  let active=null,closed=false,closing=false,lastTrace=null,saving=false,saveInFlight=null;
  const knowledgeDiagnostics=[];
  const previousCachePackets=new Map();
  const inspectPromptPrefix=createPrefixDiagnostics({config:promptCacheConfig(work.promptCache,promptCache),onDiagnostic:onPromptCacheDiagnostic});
  let archiveQueue;
  const knowledgeContext=createCooperativeKnowledge({knowledge,work,instanceId,
    readRequest:()=>active,
    readValidSourceIds:state=>readValidSourceIds(state),
    assertActive(){if(!active||closed)fail('COOPERATIVE_KNOWLEDGE_REQUEST','档案请求不在本实例有效回合');checkAbort(active.controller.signal);}});
  let descriptor,contextCapability,publication={},nativeRegistered=false,nativeRetired=false,revisionReader,closeInFlight=null;
  const shortSegments=new Set(), acceptedOperations=new Set(), acceptedOperationScope=new AsyncLocalStorage(), nativeOwner=Object.freeze({});
  // 规则由受信协作调用选择，按单次异步调用隔离，不进入模型材料或共享全局槽。
  const callRuleScope = new AsyncLocalStorage();
  const messageRevisionScope = new AsyncLocalStorage();
  const memorySetupStartedAt=performance.now();
  let memoryAuthorityEnabled=memory?.enabled===true;
  let memoryPrefix;
  let memoryReceipts, jsonWitness, priorWitnessCostMs=0;
  const readJsonWitness=(memoryAuthorityEnabled||nativePreparation!==undefined)&&typeof store.getReadonlyJsonWitness==='function'&&(trustedMemoryStores.has(store)||nativePreparation!==undefined)
    ?value=>{
      const witness=jsonWitness??=store.getReadonlyJsonWitness(instanceId);
      const result=witness.read(value);
      // 这里在主动source/read proof计时内：登记成本已计elapsed，不留给后继request重扣。
      priorWitnessCostMs=witness.getPreparationCostMs();return result;
    }:undefined;
  const readMemoryHead=()=>{
    if(readJsonWitness===undefined)return readCommittedHead();
    const witness=jsonWitness??=store.getReadonlyJsonWitness(instanceId);
    // The same prepared request's final proof must also recheck old full history, not just latest head.
    if(typeof witness.assertCommittedPrefix==='function')witness.assertCommittedPrefix();
    const result=typeof witness.readHead==='function'?witness.readHead(SNAPSHOT_KIND):readJsonWitness(readCommittedHead());
    priorWitnessCostMs=witness.getPreparationCostMs();return result;
  };
  const readMemoryCompleted=id=>{
    if(readJsonWitness===undefined)return core.findCompleted(id);
    const witness=jsonWitness??=store.getReadonlyJsonWitness(instanceId);
    const result=typeof witness.findCompleted==='function'?witness.findCompleted(id):core.findCompleted(id);
    priorWitnessCostMs=witness.getPreparationCostMs();return result;
  };
  const assertMemoryCommittedPrefix=readJsonWitness===undefined?undefined:()=>{
    const witness=jsonWitness??=store.getReadonlyJsonWitness(instanceId);
    if(typeof witness.assertCommittedPrefix!=='function')return;
    witness.assertCommittedPrefix();priorWitnessCostMs=witness.getPreparationCostMs();
  };
  const prefixObserver=(memoryAuthorityEnabled&&trustedMemoryStores.has(store)||nativePreparation!==undefined)?{
    accept(args){
      if(!memoryAuthorityEnabled)return undefined;
      memoryPrefix??=createMemoryCommittedPrefixOwner({instanceId,work,workPrograms,
        getExecutionIdentity:()=>typeof store.executionIdentity==='function'?store.executionIdentity(instanceId):store,
        getHead:()=>readMemoryHead(),findCompleted:id=>readMemoryCompleted(id),
        ...(readJsonWitness===undefined?{}:{readJsonWitness,
          ...(typeof store.getReadonlyJsonWitness(instanceId).assertCommittedPrefix==='function'
            ?{assertCommittedPrefix:assertMemoryCommittedPrefix}:{}),
           ...(typeof store.getReadonlyJsonWitness(instanceId).readPrefix==='function'?{readPrefix:version=>{
             const witness=jsonWitness??=store.getReadonlyJsonWitness(instanceId),result=witness.readPrefix(version);
             priorWitnessCostMs=witness.getPreparationCostMs();return result;
           }}:{})})});
      return memoryPrefix.accept(args);
    },
    committed(args){memoryPrefix?.committed(args);}
  }:undefined;
  let runtimeMemorySetupCostMs=memoryAuthorityEnabled?performance.now()-memorySetupStartedAt:0;
  let memoryAuthority;
  function initializeMemoryAuthority(){memoryAuthority=createCooperativeMemoryAuthority({memory,work,workPrograms,instanceId,
    ...(memoryAuthorityEnabled?{
      readScope:memory.readScope,readActive:()=>active,readPlayerInput:()=>active?.validatedPlayerInput,
      getHead:()=>readMemoryHead(),
      ...(readJsonWitness===undefined?{}:{readJsonWitness}),
      getReceipts:()=>active.memoryReceipts.read(),
      getPreparationCostMs:()=>runtimeMemorySetupCostMs+(active.memoryReceipts.getPreparationCostMs?.()??0)
        +Math.max(0,(jsonWitness?.getPreparationCostMs()??0)-priorWitnessCostMs),
      withDispatchLease:memory.withDispatchLease,carrierSymbol:memory.carrierSymbol
    }:{})});}
  function assertOpen(){if(closed)fail('INSTANCE_CLOSED','本实例已关闭');}
  if(nativePreparation===undefined)initializeMemoryAuthority();

  const guardedBackend={id:backend.id,async invoke(packet){
    if(!active)fail('CALL_OUTSIDE_TURN','不允许在已绑定轮次外调用模型');
    const timeout=AbortSignal.timeout(limits.timeoutMs);
    const signal=AbortSignal.any([active.controller.signal,timeout]);
    checkAbort(signal);
    // signal不经过原JSON packet克隆；只由宿主实际backend边界注入。
    // 只有已配置模式才解析本域JSON；旧未配调用不新增packet要求。
    if(active.tier&&(++active.backendCalls>limits.maxCalls||++active.primaryBackendCalls>(active.tier.tier==='fast'?Math.min(2,limits.maxCalls):limits.maxCalls)))
      fail('CALL_LIMIT','本轮实际backend调用已达到当前档预算');
    if(active.gaugeTools&&!active.tier&&++active.backendCalls>limits.maxCalls)
      fail('CALL_LIMIT','工具回合达到本轮实际调用预算');
    const metadata=active.tier?{role:packet.agentId,payload:{}}:active.reasoning.reasoningMode===undefined?undefined:JSON.parse(packet.messages.at(-1).content);
    const reasoning=active.tier?{...active.reasoning,requested:{fast:'low',standard:'medium',deep:'high'}[active.tier.tier],
      routeReason:active.tier.reason,tier:active.tier.tier}:metadata?routeReasoning(active.reasoning,metadata):undefined;
    if(reasoning){
      const evidence={...reasoning,role:packet.agentId,sequence:active.routes.length+1};
      active.routes.push(evidence);
      onEvent({type:'cooperative.reasoning.routed',instanceId,requestId:active.requestId,...evidence});
    }
    const selectedRule=callRuleScope.getStore();
    if(selectedRule&&selectedRule.role!==packet.agentId)fail('CALL_ROLE_MISMATCH','当步岗位规则与实际调用身份不同');
    const outgoing={...packet,...(selectedRule?{definition:selectedRule.rule}:{}),signal,...(reasoning?{reasoning}:{}),
      ...(active.v2?{observeTokenUsage:true}:{}),
      ...(active.tier?.tier==='fast'?{tools:[]}:{} ),
      ...(active.gaugeTools?{tools:[...(active.tier?.tier==='fast'?[]:packet.tools??[]),...active.gaugeTools.tools]}:{})};
    let result, gaugeContinuationFailure;
    const continuationAllowed=active.v2&&(['narrate','actor'].includes(packet.agentId)||
      packet.agentId==='host'&&selectedRule?.flowVersion==='living-three-tier@1');
    const invokePacket=async next=>{
      checkAbort(signal);
      if(next.continuation&&++active.backendCalls>limits.maxCalls)fail('CALL_LIMIT','续写达到本轮实际调用预算');
      if(next.continuation&&reasoning){const evidence={...reasoning,role:packet.agentId,sequence:active.routes.length+1,continuation:next.continuation.attempt};
        active.routes.push(evidence);onEvent({type:'cooperative.reasoning.routed',instanceId,requestId:active.requestId,...evidence});}
      const dispatch=async value=>{
        let response;
        try{response=await backend.invoke(memoryAuthority.carry({...value,...(continuationAllowed?{controlledContinuation:true}:{})}));}
        catch(error){active.tokenUsage=addTokenUsage(active.tokenUsage,error.usage);throw error;}
        active.tokenUsage=addTokenUsage(active.tokenUsage,response.usage);
        return response;
      };
      return active.gaugeTools?active.gaugeTools.invoke({packet:next,dispatch,signal,countDispatch(){
        if(++active.backendCalls>limits.maxCalls)fail('CALL_LIMIT','工具回送达到本轮实际调用预算');
      }}):dispatch(next);
    };
    const invoke=async next=>{
      try{return await invokePacket(next);}
      catch(error){if(active.gaugeTools&&next.continuation)gaugeContinuationFailure=error;throw error;}
    };
    try{result=continuationAllowed?await invokeWithContinuation({packet:outgoing,invoke,role:packet.agentId,signal,
      onContinuation:evidence=>{
        active.outputContinuations.push(evidence);
        onEvent({type:'cooperative.output.continuation',instanceId,requestId:active.requestId,...evidence});
      }}):await invoke(outgoing);
      // Gauge transactions cannot adopt a synthetic continuation recovery after dispatch failed.
      if(gaugeContinuationFailure)throw gaugeContinuationFailure;
      if(active.gaugeTools&&result.outputContinuation?.status==='stopped')
        fail('GAUGE_TOOL_INCOMPLETE_OUTPUT','工具回合正文未完成，整轮不提交',result.outputContinuation);
    }
    catch(error){
      const recovery=active.contextRecovery;
      if(recovery?.canRecover(error)&&recovery.hasPrepared()) {
        if(recovery.disable(error,{stage:'model_dispatch',role:packet.agentId})) {
          try {
            const full=recovery.fullPrepared();
            if(++active.backendCalls>limits.maxCalls)fail('CALL_LIMIT','完整供给恢复仍受本轮调用预算限制');
            onEvent({type:'cooperative.context.full-request',instanceId,requestId:active.requestId,role:packet.agentId,
              supplyMode:'full',messageCount:full.messages.length});
            result=await invoke({...outgoing,definition:full.definition,messages:full.messages});
          }catch(fullError){
            if(!recovery.canRecover(fullError))throw fullError;
            onEvent({type:'cooperative.context.full-failed',instanceId,requestId:active.requestId,error:recoveryError(fullError)});
            result={text:JSON.stringify({kind:'context_supply_unavailable',error:recoveryError(fullError)})};
          }
        }else{
          onEvent({type:'cooperative.context.full-failed',instanceId,requestId:active.requestId,error:recoveryError(error)});
          result={text:JSON.stringify({kind:'context_supply_unavailable',error:recoveryError(error)})};
        }
      }else{active.backendFailed=true;throw error;}
    }
    checkAbort(signal);
    // harness只接受非空协作消息；空旁白仍用完整JSON携带原空文本到最终发布，
    // 此处不生成占位、不重试，唯一正文占位归guardLivingNarrative。
    if(active.v2&&packet.agentId==='narrate'&&typeof result.text==='string'&&!result.text.trim()&&
      !(result.toolRequests?.length))result={...result,text:JSON.stringify({kind:'scene_turn',text:result.text})};
    return result;
  }};
  const pkg=hostPackage(work,async api=>{
    const owner=active;
    owner.ownsEntry=true;
    const gaugeTools=createGaugeToolTurn(work,owner);
    if(gaugeTools)owner.gaugeTools=gaugeTools;
    const entryBaseVersion=Number(/^turn-([1-9]\d*)-/.exec(api.turn.turnId)[1])-1;
    if(memoryAuthorityEnabled)owner.baseVersion=entryBaseVersion;
    const acceptedRecords=api.readRecords();
    if(memoryAuthorityEnabled){
      if(prefixObserver)owner.memoryReceipts=memoryPrefix.bind(api.readCommittedPrefix());
      else{
        const startedAt=performance.now();
        memoryReceipts??=createMemoryCommittedReceipts({instanceId,work,workPrograms,
          getHead:()=>readCommittedHead(),findCompleted:id=>core.findCompleted(id)});
        const original=memoryReceipts.bindRequest({records:acceptedRecords,baseVersion:entryBaseVersion,requestId:api.turn.requestId});
        const cost=performance.now()-startedAt;
        owner.memoryReceipts={read:()=>original.read(),getPreparationCostMs:()=>cost};
      }
    }
    // New private complete prefix is admitted at the original entry, so its copy/proof cost
    // remains in this request preparation ledger before narrate dispatch begins.
    if(memoryAuthorityEnabled&&prefixObserver&&typeof store.getReadonlyJsonWitness?.(instanceId).readPrefix==='function')owner.memoryReceipts.read();
    const saved=owner.messageRevision?lastSnapshot(store.snapshotAt(instanceId,owner.messageRevision.beforeVersion).worldRecords):lastSnapshot(acceptedRecords);
    if(!saved || !isDeepStrictEqual(saved.state.work,work))fail('WORK_BINDING_MISMATCH','实例绑定作品内容与当前作品不同');
    const input=validateInput(JSON.parse(api.turn.input),encounterWork(work,saved.state),inputOptions);
    const rebuildingHardState=work.rebirth?.rebuildHardState===true&&isRebirthCommand(work,input);
    owner.resonance=createTurnResonanceOwner({work,instanceId,requestId:owner.requestId,baseRevision:entryBaseVersion,
      before:saved.state,reasoningMode:owner.reasoning.reasoningMode??'auto',onEvent,
      ...(rebuildingHardState?{rebuildHardState:true}:{})});
    const uiEvent=Object.hasOwn(input,'actionId')?resolveUiEvent(work,saved.state,input):undefined;
    if(uiEvent)owner.gaugeProposals=uiEvent.proposals;
    const relationEnabled=hasRelations(work);
    const relationCandidates=new Map();
    const prepareRelations=(role,packet)=>relationEnabled?relationPacket(work,
      owner.relationSettlement?.state??saved.state.relations,role,packet):packet;
    const acceptRelations=(role,packet,response)=>{
      if(!relationEnabled)return response;
      const parsed=readRelationEvents(response,{work,role,actorId:packet.payload.actor?.id,
        final:packet.payload.finalReview===true||packet.payload.finalOnly===true});
      if(parsed.terminal&&['actor','adjudicate'].includes(role)&&!packet.payload.finalReview&&!packet.payload.finalOnly){
        if(owner.relationSettlement&&parsed.events?.length)fail('TURN_ALREADY_SETTLED','正文开始后不能新增关系事件');
        const slot=JSON.stringify([role,packet.payload.actor?.id??null,packet.payload.task?.id??null]);
        if(!owner.relationSettlement)relationCandidates.set(slot,{taskId:packet.payload.task?.id,events:copy(parsed.events??[])});
      }
      return parsed.response;
    };
    const settleTurn=owner.resonance||relationEnabled?args=>{
      if(owner.resonanceSettlement){
        owner.resonance.assertState({...args.state,turns:saved.state.turns+1});
        return owner.resonanceSettlement;
      }
      if(relationEnabled){
        if(owner.relationSettlement){
          if(!isDeepStrictEqual(args.state.relations,owner.relationSettlement.state))
            fail('TURN_SETTLEMENT_CHANGED','正文之后关系账本发生变化，不能提交');
        }else owner.relationSettlement=settleRelations(work,rebuildingHardState?args.state.relations:saved.state.relations,
          [...relationCandidates.values()].filter(row=>row.taskId===undefined||args.relationTaskIds?.includes(row.taskId)).flatMap(row=>row.events),
          {requestId:owner.requestId,time:args.state.time,cycle:args.state.lifecycle?.cycle??1});
        args={...args,state:{...args.state,relations:copy(owner.relationSettlement.state)}};
      }
      if(owner.resonance){
        const settled=owner.resonance.settle({...args,proposals:owner.gaugeProposals??[],grantEvents:owner.deterministicEvents??[]});
        owner.resonanceSettlement=settled;return settled;
      }
      return {state:{...args.state,turns:saved.state.turns+1},outputs:{promptContextDelta:{
        relations:projectRelations(work,owner.relationSettlement.state)}}};
    }:undefined;
    if(owner.v2&&!owner.messageRevision)knowledgeContext.syncCommitted(saved.state);
    const contextRecovery=contextSlimming?createContextSupplyRecovery({enabled:true,signal:owner.controller.signal,
      onFallback:reason=>onEvent({type:'cooperative.context.fallback',instanceId,requestId:owner.requestId,...reason})}):undefined;
    if(contextRecovery)owner.contextRecovery=contextRecovery;
    const prefix=owner.v2?createCachePrefix({work,state:saved.state,contextSlimming,promptCache,
      ...(contextRecovery?{readContextSlimming:()=>contextRecovery.active}:{})}):undefined;
    const callTiered=(role,packet)=>{
      const originalRule=packet.rule;
      if(owner.quote!==undefined&&role!=='actor')packet={...packet,payload:{...packet.payload,quote:owner.quote}};
      if(acceptedRecords.some(row=>row.kind===MESSAGE_REVISION_KIND||row.messageRevisions?.length)||owner.messageRevision){
        const conversation=readConversation();
        const revised=owner.messageRevision?conversation.slice(0,-1):conversation;
        if(packet.payload.flowVersion!=='living-three-tier@1')
          packet={...packet,payload:{...packet.payload,conversation:revisionContext(revised)}};
        else if(role!=='actor')
          packet={...packet,payload:{...packet.payload,history:[],conversation:revisionContext(revised.slice(-owner.tier.budget.historyItems))}};
      }
      const deterministicEnabled=hasDeterministicState(work);
      if(deterministicEnabled){
        let ledger;
        if(owner.resonance)ledger=owner.resonanceSettlement?.state.deterministic??saved.state.deterministic;
        else{
          const proposed=applyGaugeProposals(work,saved.state.deterministic,owner.gaugeProposals??[]);
          ledger=applyFlagGrantEvents(work,proposed.state,owner.deterministicEvents??[],owner.requestId).state;
        }
        const projected=owner.resonanceSettlement?.outputs.promptContextDelta.deterministic??projectDeterministicState(work,ledger);
        if(role!=='actor')packet={...packet,rule:`${packet.rule}\n${GAUGE_PROPOSAL_RULE}`,
          payload:{...packet.payload,deterministic:{rules:copy(work.rules??[]),...projected}}};
      }
      if(owner.resonanceSettlement&&role!=='actor')packet={...packet,rule:`${packet.rule}\n${TURN_FACT_RULE}`,
        payload:{...packet.payload,promptContextDelta:owner.resonanceSettlement.outputs.promptContextDelta}};
      packet=prepareRelations(role,packet);
      if(contextRecovery)contextRecovery.bindPrepared(()=>{
        const full=contextRecovery.fullPacket();if(!full)return undefined;
        // 全量原正文/读权与本次已计算的账本、关系和查询元数据合并，不再截断。
        const payload={...packet.payload,...full.payload};
        for(const key of ['knowledge','deterministic','promptContextDelta','conversation','finalOnly','quote','relations'])
          if(packet.payload[key]!==undefined)payload[key]=packet.payload[key];
        const rule=full.rule+(packet.rule.startsWith(originalRule)?packet.rule.slice(originalRule.length):'');
        return prefix(role,payload,rule);
      });
      const prepared=prefix(role,packet.payload,packet.rule);
      const key=JSON.stringify([role,packet.payload.actor?.id??null,saved.state.lifecycle?.cycle??1]);
      const prior=previousCachePackets.get(key);
      if(prior){const evidence={role,actorId:packet.payload.actor?.id??null,...measureCachePrefixStability(prior,prepared)};
        owner.cachePrefixes.push(evidence);onEvent({type:'cooperative.cache.prefix',instanceId,requestId:owner.requestId,...evidence});}
      previousCachePackets.set(key,prepared);
      inspectPromptPrefix(JSON.stringify([work.id,instanceId,role,packet.payload.actor?.id??null,
        saved.state.lifecycle?.cycle??1,packet.payload.tier??null,packet.payload.finalReview===true?'final-review':
          packet.payload.repair?'repair':packet.payload.queryReplies?.length?'query-followup':'initial']),
      [{role:'system',content:prepared.definition},...prepared.messages]);
      const response=callRuleScope.run({role,rule:prepared.definition,flowVersion:packet.payload.flowVersion},()=>api.call(role,prepared.messages));
      if(!deterministicEnabled)return relationEnabled?response.then(raw=>acceptRelations(role,packet,raw)):response;
      return response.then(raw=>{
        raw=acceptRelations(role,packet,raw);
        const proposal=readGaugeProposals(raw,{allowed:role==='adjudicate'&&!packet.payload.finalReview||
          role==='narrate'&&owner.tier?.tier==='fast'&&!packet.payload.finalOnly});
        if(proposal.proposals.length){
          if(owner.resonanceSettlement)fail('TURN_ALREADY_SETTLED','正文开始后不能新增记账提议');
          const combined=[...(owner.gaugeProposals??[]),...proposal.proposals];
          if(!owner.resonance)applyGaugeProposals(work,saved.state.deterministic,combined);
          owner.gaugeProposals=combined;
        }
        return proposal.response;
      });
    };
    if(memoryAuthorityEnabled)owner.validatedPlayerInput=input;
    const programTurn=!uiEvent&&workPrograms?.begin({saved:saved.state.workProgram,requestId:api.turn.requestId,
      baseVersion:Number(/^turn-([1-9]\d*)-/.exec(api.turn.turnId)[1])-1,input,
      async execute(scope,operationId){
        owner.programScope=scope;
        try{await api.call(WORK_PROGRAM_ROLE,[{role:'user',content:JSON.stringify({operationId})}]);}
        finally{owner.programScope=null;}
      }});
    if(journal){
      const attempt=journal.begin(owner.requestId,input,owner.baseVersion);
      owner.journalAccepted=true;
      if(journal.scopedAttempts)owner.attempt=attempt;
      journalErrors.delete(owner.requestId);
      checkAbort(owner.controller.signal);
      onEvent({type:'cooperative.turn.started',instanceId,requestId:owner.requestId});
    }
    if (programTurn?.programOnly && !isRebirthCommand(work,input) && work.sceneDanger && saved.state.sceneDanger.death)
      fail('LIFECYCLE_ENDED','本世已结束，不能再进行本世的普通行动');
    if(owner.v2)owner.tier=selectAuthoredTurnTier(owner.reasoning.reasoningMode??'auto',{input,work,state:saved.state});
    const authoredCausality=owner.v2&&!uiEvent&&(workPrograms||isRebirthCommand(work,input)||saved.state.sceneDanger?.death||
      owner.tier.reason==='authored_mechanism'||work.sceneDanger&&owner.tier.reason==='critical_causality');
    const tiered=owner.v2&&!authoredCausality;
    if(contextSlimming&&!uiEvent&&!isRebirthCommand(work,input)&&!programTurn?.programOnly) {
      try{sceneMemoryCheck(new Materials(encounterWork(work,saved.state),saved.state,input,api.turn.requestId));}
      catch(error){if(!contextRecovery.disable(error,{stage:'scene_memory_check'}))throw error;}
    }
    if(tiered)owner.tier=selectTurnTier(owner.reasoning.reasoningMode??'standard',{input});
    const perform=async()=>uiEvent?await runResolvedUiTurn({work,state:saved.state,input,resolved:uiEvent,requestId:owner.requestId,
      mode:owner.reasoning.reasoningMode??'auto',knowledge:knowledgeContext,signal:owner.controller.signal,call:callTiered,settleTurn}):
      tiered?await runTieredCollaboration({work,state:saved.state,input,requestId:api.turn.requestId,
      mode:owner.reasoning.reasoningMode??'auto',knowledge:knowledgeContext,limits,signal:owner.controller.signal,onEvent,
      call:callTiered,onRoute:route=>{owner.tier=route;},...(settleTurn?{settleTurn}:{})}):
      isRebirthCommand(work,input)?reincarnate(work,saved.state,input,api.turn.requestId):programTurn?.programOnly?
      await programTurn.runProgramOnly(new Materials(encounterWork(work,saved.state),saved.state,input,api.turn.requestId)):
      await runCollaboration({work,state:saved.state,input,requestId:api.turn.requestId,limits,
      signal:active.controller.signal,onEvent,groundPlayerActions,requireGroundedSpeech,retrievalProfile,hostCharacterCatalog,hostBackgroundCatalog,stableRolePrefix,contextSlimming,contextRecovery,
      ...(owner.v2?{knowledgeContext,tier:owner.tier}:{}),
      ...(programTurn?{workPrograms:programTurn}:{}),
      ...(settleTurn?{settleTurn}:{}),
      // 原harness仍拥有调用/权限/提交；私有作用域只把本步选中rule送到实际backend。
      ...(memoryAuthorityEnabled?{bindNarrateMemoryCall:context=>{
        const ticket=memoryAuthority.bindNarrateCall({...context,baseVersion:entryBaseVersion,
          query:input.text,intent:memory.intent,baselineSupport:memory.baselineSupport});
        runtimeMemorySetupCostMs=0;priorWitnessCostMs=jsonWitness?.getPreparationCostMs()??priorWitnessCostMs;return ticket;
      }}:{}),
      call:(role,packet,ticket)=>memoryAuthority.withCall(ticket,()=>{
        if(owner.v2)return callTiered(role,packet);
        packet=prepareRelations(role,packet);
        const response=callRuleScope.run({role,rule:packet.rule},()=>
          api.call(role,[{role:'user',content:modelMessage(packet.role,owner.quote!==undefined&&role!=='actor'?{...packet.payload,quote:owner.quote}:packet.payload,
            {indexedHistoryFirst:groundPlayerActions,retrievalProfile})}]));
        return relationEnabled?response.then(raw=>acceptRelations(role,packet,raw)):response;
      })});
    let result;
    try{result=await perform();}
    catch(error){
      const boundary=storyBoundary(error);
      if(owner.resonance||!owner.v2||workPrograms||owner.backendFailed||!boundary)throw error;
      if(relationEnabled){relationCandidates.clear();owner.relationSettlement=undefined;}
      result=await narrateHardBoundary({work,state:saved.state,input,requestId:api.turn.requestId,knowledge:knowledgeContext,
        route:owner.tier,error:boundary,signal:owner.controller.signal,call:callTiered});
    }
    if (!uiEvent && workPrograms && isRebirthCommand(work,input)) {
      const next = workPrograms.reincarnate({ saved: saved.state.workProgram,
        fromCycle: saved.state.lifecycle.cycle, toCycle: result.state.lifecycle.cycle });
      result.state.workProgram = next.saved;result.trace.workProgramLifecycle = next.evidence;
    }
    checkAbort(active.controller.signal);
    if(owner.resonance){
      // 无模型的程序/世次操作，正文经原 emitText 发布前封存同一次结果。
      if(!owner.resonanceSettlement){const settled=settleTurn({state:result.state});result.state=copy(settled.state);}
      owner.resonance.assertState(result.state);
      if(owner.resonanceSettlement.deterministic)result.trace.deterministic=copy(owner.resonanceSettlement.deterministic);
    }else if(hasDeterministicState(work)){
      const proposed=applyGaugeProposals(work,rebuildingHardState?result.state.deterministic:saved.state.deterministic,owner.gaugeProposals??[]);
      const granted=applyFlagGrantEvents(work,proposed.state,owner.deterministicEvents??[],owner.requestId);
      result.state.deterministic=granted.state;
      result.trace.deterministic={gauges:proposed.receipts,flags:granted.receipts};
    }
    if(relationEnabled){
      if(!owner.relationSettlement){const settled=settleTurn({state:result.state});result.state=copy(settled.state);}
      if(!isDeepStrictEqual(result.state.relations,owner.relationSettlement.state))
        fail('TURN_SETTLEMENT_CHANGED','正文之后关系账本发生变化，不能提交');
      result.trace.relations={receipts:copy(owner.relationSettlement.receipts),ignored:copy(owner.relationSettlement.ignored)};
    }
    if(owner.v2)Object.assign(result.trace,{cachePrefixes:copy(owner.cachePrefixes),outputContinuations:copy(owner.outputContinuations),tokenUsage:copy(owner.tokenUsage)});
    if(owner.v2||work.publicationGuard||typeof result.text==='string'&&!result.text.trim()){
      const original=result.text,checked=guardLivingNarrative({work,state:result.state,before:saved.state,input,text:original});
      result.text=checked.text;
      if(checked.audit.length){(result.trace.publicationAudit??=[]).push(...checked.audit);
        (result.state.publicationAudit??=[]).push(...checked.audit);}
      if(original!==result.text)for(const row of result.state.records)if(row.kind==='event'&&row.text===original&&row.id.startsWith(owner.requestId+':'))row.text=result.text;
    }
    lastTrace=result.trace;
    api.propose({worldRecords:[...(owner.messageRevision?[{kind:MESSAGE_REVISION_KIND,requestId:owner.requestId,
      operation:'regenerate',targetTurnId:owner.messageRevision.targetTurnId,replacementTurnId:api.turn.turnId,
      beforeVersion:owner.messageRevision.beforeVersion,previousText:owner.messageRevision.previousText,
      ...(owner.messageRevision.operationToken?{operationToken:owner.messageRevision.operationToken}:{})}]:[]),{kind:SNAPSHOT_KIND,requestId:api.turn.requestId,state:result.state,
      evidence:{...(active.reasoning.reasoningMode===undefined?{}:{reasoning:{...active.reasoning,calls:copy(active.routes)}}),calls:result.trace.calls,publications:result.trace.publications,reviews:result.trace.reviews,adoptionReviews:result.trace.adoptionReviews,normalizations:result.trace.normalizations,actorAdoptions:result.trace.actorAdoptions,consumed:result.trace.consumed,
        learned:result.trace.learned,...(owner.v2?{cachePrefixes:copy(owner.cachePrefixes),outputContinuations:copy(owner.outputContinuations),tokenUsage:copy(owner.tokenUsage)}:{}),...(result.trace.route?{route:copy(result.trace.route),softHard:copy(result.trace.softHard)}:{}),...(result.trace.workPrograms?{workPrograms:copy(result.trace.workPrograms)}:{}),
        ...(result.trace.workProgramResponses?{workProgramResponses:copy(result.trace.workProgramResponses)}:{}),
        ...(result.trace.workProgramUpdates?{workProgramUpdates:copy(result.trace.workProgramUpdates)}:{}),
        ...(result.trace.workProgramLifecycle?{workProgramLifecycle:copy(result.trace.workProgramLifecycle)}:{}),
        ...(result.trace.publicationAudit?{publicationAudit:copy(result.trace.publicationAudit)}:{}),
        ...(result.trace.deterministic?{deterministic:copy(result.trace.deterministic)}:{}),
        ...(result.trace.relations?{relations:copy(result.trace.relations)}:{}),
        ...(owner.gaugeTools?.receipts.length?{gaugeTools:copy(owner.gaugeTools.receipts)}:{}),
        ...(owner.resonanceSettlement?{turnOutputs:copy(owner.resonanceSettlement.outputs)}:{}),
        ...(result.trace.playerCommunications?.length?{playerCommunications:copy(result.trace.playerCommunications)}:{}),...(result.trace.requestReviews?.length?{requestReviews:copy(result.trace.requestReviews)}:{}),tasks:result.trace.tasks.map(task=>({id:task.id,kind:task.kind,actorId:task.actorId??null,
          status:task.status,version:task.version,invalidatedBy:task.invalidatedBy??null}))}}]});
    api.emitText(result.text);
  },workPrograms,args=>{
    if(!active?.programScope)fail('WORK_PROGRAM_OUTSIDE_OPERATION','只能执行当前已接纳程序动作');
    checkAbort(active.controller.signal);
    return active.programScope.perform(args);
  },knowledgeContext);
  // entry 收敛后底座还会 await；在原同步 commit 边界查取消，不另造写入。
  // 保留同一实例的协调身份（SQLite 物理身份或原内存 store 对象）。
  const guardedStore={
    executionIdentity:id=>typeof store.executionIdentity==='function'?store.executionIdentity(id):store,
    commit(request){
      const owner=active;
      const ownedTurn=request.turn&&owner?.ownsEntry&&owner.requestId===request.requestId;
      if(ownedTurn)checkAbort(owner.controller.signal);
      const receipt=store.commit(request);
      if(ownedTurn){owner.committed=true;owner.resonance?.commit();}
      return receipt;
    }
  };
  for(const method of ['openInstance','snapshot','findCompleted','readConversation','readRecords','inspect','close'])
    if(typeof store[method]==='function')guardedStore[method]=store[method].bind(store);
  const core=openInstance({package:pkg,store:guardedStore,backend:guardedBackend,instanceId,
    ...(foundation?{modelCallLoop:call=>foundation.modelCall({...call,signal:active?.controller.signal})}:{}),
    ...(prefixObserver?{committedPrefixObserver:prefixObserver}:{})});
  if(knowledge)archiveQueue=createRevisionFencedArchive({readFence:()=>{
    const head=readCommittedHead();
    return {scope:copy(knowledge.scope),revision:head.version,requestId:head.record?.requestId??null,
      cycle:head.record?.state.lifecycle?.cycle??1,...(revisionReader?{playRevision:revisionReader()}:{}),
      ...(knowledge.readFence?{external:copy(knowledge.readFence())}:{})};
  },onEvent:event=>{knowledgeDiagnostics.push(copy(event));onEvent({type:'cooperative.knowledge.sync.'+event.status,instanceId,...event});}});
  let journal;
  let inheritedRequestIds=new Set();
  const journalErrors=new Map();
  try{
    if(nativePreparation!==undefined){
      if(nativePreparation?.contract!=='product-memory-native-preparation@1'||['prepareInstance','memoryForInstance','retireInstance'].some(name=>typeof nativePreparation[name]!=='function'))
        fail('NATIVE_PREPARATION_INVALID','新prepared usage须具备prepare/memory/retire原能力');
      contextCapability=captureStoreContext(store,instanceId);
      const descriptorWork=copy(work),descriptorPrograms=workPrograms===undefined?undefined:copy(workPrograms.binding);
      const assertContext=()=>{assertOpen();contextCapability.assertSameContext();if(!isDeepStrictEqual(work,descriptorWork)||!isDeepStrictEqual(workPrograms?.binding,descriptorPrograms))fail('WORK_BINDING_MISMATCH','原native完整Work/program已改变');};
      const source=createMemoryInstanceSource({work,workPrograms,instanceId,getHead:()=>readMemoryHead(),
        readRecords:()=>core.readRecords(),findCompleted:id=>readMemoryCompleted(id),assertCurrent:assertContext});
      descriptor=Object.freeze({owner:nativeOwner,ownerGeneration:contextCapability.ownerGeneration,
        workBinding:freezePrivate({work:copy(descriptorWork),programBinding:descriptorPrograms===undefined?null:copy(descriptorPrograms)}),
        runtimeId:'cooperative-rp-runtime',workId:work.id,sessionId:instanceId,branchBinding:Object.freeze({kind:'single-instance'}),
        assertCurrent:assertContext,readSnapshot:source.readSnapshot,
        readPlayRevision(){assertContext();if(revisionReader===undefined)fail('NATIVE_PLAY_REVISION_UNBOUND','原gateway尚未绑定play revision');return revisionReader();},
        withDispatchAdmission(callback){
          assertContext();if(typeof callback!=='function')throw new TypeError('native accepted operation callback required');
          const prior=acceptedOperationScope.getStore();
          if(prior?.owner===nativeOwner&&prior.live===true)return callback();
          if(closing||saving||nativeRetired)fail('INSTANCE_CLOSING','本实例正在保存或退场不接纳新operation');
          let resolve,reject;const operation=new Promise((a,b)=>{resolve=a;reject=b;});
          const admission={owner:nativeOwner,live:true,operation};acceptedOperations.add(operation);
          const settle=()=>{admission.live=false;acceptedOperations.delete(operation);};
          try{const result=acceptedOperationScope.run(admission,callback);Promise.resolve(result).then(value=>{settle();resolve(value);},error=>{settle();reject(error);});}
          catch(error){settle();reject(error);}
          return operation;
        },
        withDispatchLease(callback){
          assertContext();if(nativeRetired||(closing||saving)&&!(acceptedOperationScope.getStore()?.owner===nativeOwner&&acceptedOperationScope.getStore().live===true))fail('INSTANCE_CLOSING','本实例正在保存或退场不接纳新短lease');
          if(typeof callback!=='function')throw new TypeError('native dispatch callback required');
          const owner=active,head=readCommittedHead().version,controller=owner?.controller,baseVersion=owner?.baseVersion;
          const proof=()=>{assertContext();if(active!==owner||owner&&(owner.controller!==controller||owner.baseVersion!==baseVersion))fail('COOPERATIVE_MEMORY_OWNER','短lease的原request已改变');controller?.signal.throwIfAborted();if(readCommittedHead().version!==head)fail('COOPERATIVE_MEMORY_HEAD','短lease跨了原提交头');};
          proof();let operation;
          operation=Promise.resolve().then(()=>{proof();return callback();}).then(value=>{proof();return value;}).finally(()=>shortSegments.delete(operation));
          shortSegments.add(operation);return operation;
        }});
      nativeRegistered=true;
      yield nativePreparation.prepareInstance({work,instanceId,...(workPrograms?{workPrograms}:{}),descriptor});
      assertContext();publication=createCooperativeMemoryPublication({memoryForInstance:nativePreparation.memoryForInstance,work,instanceId,workPrograms});
      memory=publication.memory;memoryAuthorityEnabled=memory?.enabled===true;
    }
    if(nativePreparation!==undefined)initializeMemoryAuthority();
    const bound=lastSnapshot(core.readRecords());
    if(bound){if(!isDeepStrictEqual(bound.state.work,work))fail('WORK_BINDING_MISMATCH','作品已改动；请使用新实例或明确迁移，不静默更换旧存档');}
    else {
      if(core.readRecords().length)fail('INSTANCE_FORMAT_INVALID','已有实例不属于本域保存格式');
      core.commit({requestId:INITIAL_REQUEST,baseVersion:0,worldRecords:[{kind:SNAPSHOT_KIND,requestId:INITIAL_REQUEST,
        state:{...initialState(work),...(workPrograms?{workProgram:workPrograms.initial()}:{})}}]});
    }
    const branchOrigin=core.readRecords().findLast(row=>row?.kind===BRANCH_ORIGIN_KIND);
    inheritedRequestIds=new Set([...(store.readPrefixProvenance?.(instanceId)?.result?.requestMap.map(row=>row.sourceRequestId)??[]),
      ...(branchOrigin?.inheritedRequestIds??[])]);
    if(requestJournal){
      journal=requestJournal.open({instanceId,workId:work.id,workVersion:work.version});
      if(!journal||!['begin','settle','list','close'].every(key=>typeof journal[key]==='function'))
        fail('REQUEST_JOURNAL_INVALID','请求状态存储接口不完整');
    }
  }catch(error){
    if(nativeRegistered){try{yield nativePreparation.retireInstance({work,instanceId,...(workPrograms?{workPrograms}:{}),descriptor});nativeRetired=true;}
      catch(cleanup){throw Object.assign(new AggregateError([error,cleanup],'native preparation and retirement failed'),{retryCleanup:()=>close()});}}
    journal?.close?.();core.close();closed=true;throw error;
  }

  function getReasoningConfig(){
    assertOpen();
    const saved=[...core.readRecords()].reverse().find(row=>row?.kind===REASONING_CONFIG_KIND);
    return saved?{reasoningMode:validateReasoningMode(saved.reasoningMode)}:reasoningMode!==undefined?{reasoningMode}:architecture||knowledge?{reasoningMode:'standard'}:{};
  }
  function setReasoningMode(mode){
    assertOpen();validateReasoningMode(mode);
    if(closing||saving)fail('INSTANCE_CLOSING','正在保存关闭，不接纳配置变更');
    if(active)fail('INSTANCE_BUSY','本轮模式已冻结；请在轮次收敛后设置下一轮');
    if(getReasoningConfig().reasoningMode!==mode)core.commit({requestId:`reasoning-config-${randomUUID()}`,
      baseVersion:core.inspect().store.version,worldRecords:[{kind:REASONING_CONFIG_KIND,reasoningMode:mode}]});
    return getReasoningConfig();
  }

  function readCommittedHead(){
    if(typeof store.readRecordHead==='function')return store.readRecordHead(instanceId,SNAPSHOT_KIND);
    // Existing custom stores keep their original complete snapshot contract.
    const snapshot=core.inspect().store;
    return {version:snapshot.version,record:lastSnapshot(snapshot.worldRecords)??null};
  }
  function inspect(){assertOpen();return {instanceId,work:copy(work),state:copy(lastSnapshot(core.readRecords()).state),core:core.inspect(),lastTrace:copy(lastTrace),...(foundation?{dshRuntime:foundation.inspect()}: {})};}
  function readValidSourceIds(state){
    assertOpen();
    if(!active?.messageRevision&&!core.readRecords().some(row=>row.kind===MESSAGE_REVISION_KIND&&row.operation==='regenerate'))return undefined;
    return (state??lastSnapshot(core.readRecords()).state).records.map(row=>row.id);
  }
  function readVisualUi({scope}={}){
    assertOpen();
    if(scope?.sessionId!==instanceId||knowledge?.scope&&!isDeepStrictEqual(scope,knowledge.scope))
      fail('VISUAL_UI_SCOPE','界面快照须使用当前实例及原档案完整scope');
    const head=readCommittedHead(),snapshots=core.readRecords().filter(row=>row.kind===SNAPSHOT_KIND);
    return projectVisualUi({work:encounterWork(work,head.record.state),state:head.record.state,
      previousState:snapshots.at(-2)?.state,scope,revision:head.version,
      reasoningMode:getReasoningConfig().reasoningMode??'auto'});
  }
  function readTurnOutputs({scope,requestId}={}){
    assertOpen();text(requestId,'requestId');memoryV2ScopeKey(scope);
    if(scope.sessionId!==instanceId||scope.workId!==work.id||scope.runtimeId!=='cooperative-rp-runtime'||
      knowledge?.scope&&!isDeepStrictEqual(scope,knowledge.scope))fail('VISUAL_UI_SCOPE','补丁须绑定当前实例、作品和原档案 scope');
    if(!hasTurnResonance(work))return null;
    if(active?.requestId===requestId){const ready=active.resonance?.read();if(ready)return copy(ready);}
    const completed=core.findCompleted(requestId),snapshot=completed?.hasTurn&&lastSnapshot(completed.worldRecords);
    return snapshot?.requestId===requestId&&snapshot.evidence?.turnOutputs?{status:'committed',outputs:copy(snapshot.evidence.turnOutputs)}:null;
  }
  function read(options){
    assertOpen();
    const state=lastSnapshot(core.readRecords()).state;
    const materials=new Materials(encounterWork(work,state),state,{communications:[]},'read');
    const visible=materials.visible({role:'narrate'});
    // The existing gateway uses this row for its first history message, not for evidence.
    if(options?.sharedOpening!==true&&work.initial.playerOpening!==undefined){
      const scene=visible.find(row=>row.id==='scene:initial');
      if(scene)scene.text=firstPlayerOpening(work,scene.text);
    }
    const placement=placementView(work,state);
    return {instanceId,workId:work.id,workVersion:work.version,title:work.title,time:state.time,turns:state.turns,
      busy:active!==null,history:copy(readConversation().map(turn=>({turnId:turn.turnId,text:turn.text}))),
      materials:visible,...(architecture?{tierCapabilities:tierCapabilities(getReasoningConfig().reasoningMode??'standard')}:{}),
      ...rebirthStatus(work,state),...survivalView(work,state),...(placement?{placement}:{}),
      ...(hasRelations(work)?{relations:projectRelations(work,state.relations)}:{})};
  }
  function readConversation(){
    assertOpen();
    const conversation=publicConversation(core.readConversation(),requestId=>core.findCompleted(requestId),work,publicTurnWork(work),inputOptions);
    return core.readRecords().some(row=>row.kind===MESSAGE_REVISION_KIND||row.messageRevisions?.length)?revisedConversation(conversation,core.readRecords()):conversation;
  }
  function readPublicFrame(){
    assertOpen();
    const before=readCommittedHead(),conversation=readConversation(),after=readCommittedHead();
    if(before.version!==after.version)fail('WORK_UI_SNAPSHOT_CHANGED','正文读取跨了提交头，请沿原刷新再读取，不重发动作');
    return {version:before.version,openingText:firstPlayerOpening(work),conversation,
      ...(hasRelations(work)?{relations:projectRelations(work,before.record.state.relations)}:{})};
  }
  function readRequests(){
    assertOpen();
    if(!journal)fail('REQUEST_STATE_DISABLED','此实例未启用持久请求状态；会话缺席不能判断失败');
    return {...publicRequests({instanceId,workId:work.id,workVersion:work.version,journal,
      // Request receipts retain the originally accepted input; edits are a separate durable revision.
      conversation:publicConversation(core.readConversation(),requestId=>core.findCompleted(requestId),work,publicTurnWork(work),inputOptions),findCompleted:requestId=>core.findCompleted(requestId),
      activeRequestId:active?.journalAccepted?active.requestId:undefined,activeAttempt:active?.attempt}),
      persistenceErrors:[...journalErrors].map(([requestId,error])=>({requestId,...copy(error)}))};
  }
  function inputWork(requestId){
    const scoped=publicTurnWork(work);
    if(!scoped)return work;
    const completed=core.findCompleted(requestId);
    return completed?.hasTurn?scoped(completed):encounterWork(work,lastSnapshot(core.readRecords()).state);
  }
  async function submit(value,{requestId=`request-${randomUUID()}`,signal,mode,deterministicEvents,quote}={}){
    assertOpen();text(requestId,'requestId');
    if(mode!==undefined)validateReasoningMode(mode);
    if(closing||saving)fail('INSTANCE_CLOSING','正在保存关闭，不接纳新轮次');
    if(requestId===INITIAL_REQUEST)fail('REQUEST_ID_RESERVED','该requestId保留给实例初始化');
    if(inheritedRequestIds.has(requestId)&&!core.findCompleted(requestId))fail('REQUEST_ID_INHERITED','新分支须用新requestId，保原Materials来源ID不重复');
    const input=validateInput(value,inputWork(requestId),inputOptions);
    const quoted=quote===undefined?undefined:validateMessageQuote(quote,readSavedMessages().messages.map(message=>({messageId:message.messageId,
      text:message.role==='opening'?work.initial.playerOpening??work.initial.summary:message.role==='player'?message.input?.text??'':message.text??''})));
    if(active||shortSegments.size)fail('INSTANCE_BUSY','同一实例已有未收敛的轮次');
    const controller=new AbortController();
    if(signal?.aborted)controller.abort(signal.reason);
    const externalAbort=()=>controller.abort(signal.reason);
    signal?.addEventListener('abort',externalAbort,{once:true});
    const owner={controller,promise:null,requestId,reasoning:freezeReasoning(mode===undefined?getReasoningConfig():{reasoningMode:mode}),routes:[],backendCalls:0,primaryBackendCalls:0,
      cachePrefixes:[],outputContinuations:[],tokenUsage:{}};
    if(quoted!==undefined)owner.quote=quoted;
    const messageRevision=messageRevisionScope.getStore();if(messageRevision)owner.messageRevision=messageRevision;
    if(hasDeterministicState(work))owner.deterministicEvents=deterministicEvents??[];
    owner.v2=mode!==undefined||Boolean(architecture||knowledge)||['fast','standard','deep'].includes(owner.reasoning.reasoningMode)||hasDeterministicState(work)||hasTurnResonance(work);
    active=owner;lastTrace=null;
    const operation=Promise.resolve().then(async()=>{
      try{
        if(journal){
          owner.baseVersion=core.inspect().store.version;
          owner.coordinating=true;
        }else{
          checkAbort(controller.signal);
          onEvent({type:'cooperative.turn.started',instanceId,requestId});
        }
        const result=await core.runTurn({input:JSON.stringify(input),requestId});
        // 原runTurn已唯一提交；它的replay语义和回执原样返回。
        onEvent({type:'cooperative.turn.committed',instanceId,requestId,replayed:result.replayed===true});
        const saved=core.readRecords().find(row=>row?.kind===SNAPSHOT_KIND&&row.requestId===requestId);
        if(hasRelations(work)&&saved)onEvent({type:'cooperative.relations.committed',instanceId,requestId,
          version:result.receipt.version,replayed:result.replayed===true,relations:projectRelations(work,saved.state.relations)});
        let knowledgeSync;
        if(owner.v2&&knowledge&&saved) {
          const state=copy(saved.state);
          try{knowledgeSync=archiveQueue.enqueue({prepare:fence=>{
              const entries=knowledgeContext.projectCommitted(state);
              return knowledge.prepareArchive?knowledge.prepareArchive({state:copy(state),entries,fence:copy(fence)}):entries;
            },commit:(entries,ticket)=>knowledgeContext.writeCommitted(state,entries,{scope:ticket.fence.scope,assertAccess:ticket.assertCurrent})});}
          catch(error){knowledgeSync={status:'failed',code:error.code??error.name,message:error.message};knowledgeDiagnostics.push(copy(knowledgeSync));
            onEvent({type:'cooperative.knowledge.sync.failed',instanceId,requestId,...knowledgeSync,committed:true});}
        }
        return {...result,collaboration:lastTrace?copy(lastTrace):null,
          ...(knowledgeSync?{knowledgeSync}:{}),
          ...(saved?.evidence?.reasoning?{reasoning:copy(saved.evidence.reasoning)}:{})};
      }catch(error){
        if(!owner.committed)owner.resonance?.revoke();
        if(owner.journalAccepted&&!core.findCompleted(requestId)){
          try{journal.settle(requestId,controller.signal.aborted?'cancelled':'failed',error);}
          catch(stateError){
            const diagnosis={code:publicRequestError(stateError).code,message:'请求状态未能持久保存，请勿据此判断运行结果。'};
            journalErrors.set(requestId,diagnosis);
            onEvent({type:'cooperative.request-state.error',instanceId,requestId,...diagnosis});
          }
        }
        onEvent({type:'cooperative.turn.error',instanceId,requestId,code:error.code??error.name,message:error.message,
          cancelled:controller.signal.aborted&&(!journal||owner.ownsEntry)});
        throw error;
      }finally{
        if(owner.attempt!==undefined)journal.releaseAttempt?.(requestId,owner.attempt);
        signal?.removeEventListener('abort',externalAbort);
        if(active===owner)active=null;
      }
    });
    owner.promise=operation;
    return operation;
  }
  function cancel(){
    assertOpen();
    if(!active||active.committed||journal&&active.coordinating&&!active.ownsEntry)return false;
    active.controller.abort(new Error('玩家取消本轮'));return true;
  }
  function pendingInput(){
    const records=core.readRecords(),index=records.findLastIndex(record=>record?.kind===PENDING_INPUT_KIND||record?.kind===BRANCH_ORIGIN_KIND),row=records[index];
    if(!row?.pendingInput)return null;
    // 任一在末楼之后真正提交的新正文都消费草稿；继承prefix的生成ID不冒充新执行。
    if(records.slice(index+1).some(record=>record?.kind===SNAPSHOT_KIND))return null;
    const completed=core.findCompleted(row.generationRequestId);
    return completed?.hasTurn?null:copy(row.pendingInput);
  }
  function readSavedMessages(){
    assertOpen();
    const initial=core.readRecords().find(row=>row?.kind===SNAPSHOT_KIND&&row.state?.turns===0);
    const initialCompleted=initial&&core.findCompleted(initial.requestId);
    if(!initialCompleted)fail('INSTANCE_FORMAT_INVALID','开场缺原提交checkpoint');
    return savedMessages({version:readCommittedHead().version,initialVersion:initialCompleted.version,
      conversation:readConversation(),pendingInput:pendingInput()});
  }
  function readMessageRevision(requestId){assertOpen();return copy(core.findCompleted(requestId)?.worldRecords.find(row=>row.kind===MESSAGE_REVISION_KIND)??null);}
  async function editPlayerMessage({messageId,input,requestId,expectedVersion,operationToken}){
    text(requestId,'revision.requestId');
    return withSaveBarrier(()=>{
      const prior=core.findCompleted(requestId),revision=prior?.worldRecords.find(row=>row.kind===MESSAGE_REVISION_KIND);
      if(prior){
        const target=revision&&core.readConversation().find(turn=>turn.turnId===revision.targetTurnId);
        if(revision?.operation!=='edit'||revision.messageId!==messageId||revision.operationToken!==operationToken||
          !isDeepStrictEqual(revision.input,validateInput(input,inputWork(target?.requestId),inputOptions)))fail('REQUEST_ID_CONFLICT','修订请求不能改参数');
        return readSavedMessages();
      }
      const frame=readSavedMessages(),message=frame.messages.find(row=>row.messageId===messageId);
      if(frame.version!==expectedVersion)fail('SAVED_REVISION_CHANGED','请读取当前保存头再编辑');
      if(message?.role!=='player'||message.pending)fail('SAVED_MESSAGE_INVALID','只能修订已提交玩家原话');
      const validated=validateInput(input,inputWork(message.requestId),inputOptions);
      core.commit({requestId,baseVersion:frame.version,worldRecords:[{kind:MESSAGE_REVISION_KIND,operation:'edit',requestId,
        messageId,targetTurnId:message.turnId,input:validated,previousText:message.input.text,...(operationToken?{operationToken}:{})}]});
      return readSavedMessages();
    });
  }
  async function regenerateLatest({messageId,requestId,expectedVersion,mode,operationToken}){
    assertOpen();text(requestId,'revision.requestId');
    const prior=core.findCompleted(requestId),revision=prior?.worldRecords.find(row=>row.kind===MESSAGE_REVISION_KIND);
    if(prior){if(revision?.operation!=='regenerate'||`assistant:${revision.targetTurnId}`!==messageId||revision.operationToken!==operationToken)
      fail('REQUEST_ID_CONFLICT','重生成请求不能改目标或确认');return readSavedMessages();}
    if(saving||closing||active)fail('INSTANCE_BUSY','本页正在保存或输出');
    const frame=readSavedMessages(),message=frame.messages.at(-1);
    if(frame.version!==expectedVersion)fail('SAVED_REVISION_CHANGED','请读取当前保存头再重新生成');
    if(message?.role!=='assistant'||message.messageId!==messageId)fail('SAVED_MESSAGE_INVALID','只能重生成上一条助手消息');
    await messageRevisionScope.run({targetTurnId:message.turnId,beforeVersion:message.checkpoint.beforeVersion,previousText:message.text,
      ...(operationToken?{operationToken}:{})},()=>
      submit(message.input,{requestId,mode}));
    return readSavedMessages();
  }
  function withSaveBarrier(callback){
    assertOpen();if(closing)fail('INSTANCE_CLOSING','实例正在退场');
    if(saveInFlight)return saveInFlight.then(()=>withSaveBarrier(callback));
    saving=true;
    const currentAdmission=acceptedOperationScope.getStore()?.operation;
    saveInFlight=(async()=>{
      if(active)await Promise.allSettled([active.promise]);
      while([...acceptedOperations].some(row=>row!==currentAdmission)||shortSegments.size)
        await Promise.allSettled([...acceptedOperations].filter(row=>row!==currentAdmission).concat([...shortSegments]));
      await archiveQueue?.flush();
      return callback();
    })().finally(()=>{saving=false;saveInFlight=null;});
    return saveInFlight;
  }
  function save({knowledgePath}={}){
    return withSaveBarrier(()=>{
      if(typeof store.readSaveSurface!=='function')fail('SAVE_SOURCE_UNAVAILABLE','原store未提供完整保存面');
      const head=readCommittedHead(),origin=[...core.readRecords()].reverse().find(row=>row?.kind===BRANCH_ORIGIN_KIND);
      const scope=knowledge?.scope??publication.readMemoryScope?.()??{runtimeId:'cooperative-rp-runtime',workId:work.id,sessionId:instanceId,branchId:origin?.branchId??'main'};
      let knowledgeSnapshot=null;const dependencies=[];
      if(knowledgePath){if(!knowledge)fail('SAVE_KNOWLEDGE_SCOPE','知识快照需要绑定当前真实scope');knowledgeSnapshot=readKnowledgeSaveSurface({path:knowledgePath,scope});}
      else if(knowledge||memoryAuthorityEnabled)dependencies.push('knowledgeSnapshot');
      if(knowledgeSnapshot?.portableError)dependencies.push('portableMemorySnapshot');
      return copy({instanceId,version:head.version,scope,surface:{work,packageBinding:packageBinding(work,workPrograms),
        executionBinding:{backendId:backend.id,architecture:architecture??null,reasoning:getReasoningConfig(),limits},
        store:store.readSaveSurface(instanceId),records:core.readRecords(),conversation:core.readConversation(),
        requestJournal:journal?.list()??null,requestJournalDiagnostics:[...journalErrors].map(([requestId,error])=>({requestId,...error})),
        knowledge:knowledgeSnapshot},diagnostics:knowledgeDiagnostics,dependencies});
    });
  }
  function fork({requestId,targetInstanceId,expectedVersion,anchor,branchId=targetInstanceId,regenerate=false,input}={}){
    text(requestId,'fork.requestId');assertInstanceId(targetInstanceId);text(branchId,'fork.branchId');
    return withSaveBarrier(()=>{
      const frame=readSavedMessages();
      if(frame.version!==expectedVersion)fail('SAVED_REVISION_CHANGED','保存尾已推进，请读取准确head后确认分叉',{expectedVersion,actualVersion:frame.version});
      if(typeof store.copyCommittedPrefix!=='function')fail('SAVE_SOURCE_UNAVAILABLE','原store未提供prefix复制');
      const selected=selectSavedAnchor(frame,anchor,{regenerate});
      if(input!==undefined){if(!selected.pendingInput)fail('SAVED_MESSAGE_INVALID','替换输入须选择玩家/重生成楼');selected.pendingInput.input=validateInput(input,encounterWork(work,lastSnapshot(store.snapshotAt(instanceId,selected.version).worldRecords).state),inputOptions);}
      const copied=store.copyCommittedPrefix({sourceInstanceId:instanceId,targetInstanceId,version:selected.version,requestId,
        rewriteCommit(base,row){
          if(row.requestId===INITIAL_REQUEST)base.requestId=INITIAL_REQUEST;
          if(base.turn?.turnId)base.turn.turnId=`turn-${row.version}-${base.requestId}`;
          base.worldRecords=base.worldRecords.map(record=>record?.kind===SNAPSHOT_KIND?{...record,requestId:base.requestId}:remapRevision(record));return base;
        }});
      const generationRequestId=`generation:${targetInstanceId}:${requestId}`;
      const pending=selected.pendingInput?{...selected.pendingInput,messageId:`player:pending:${requestId}`}:null;
      const effectiveIds=new Set(readConversation().map(turn=>turn.turnId));
      const revisions=records=>records.flatMap(row=>row.kind===BRANCH_ORIGIN_KIND?row.messageRevisions??[]:[row]);
      const includedRevisions=revisions(store.snapshotAt(instanceId,selected.version).worldRecords);
      const lateEdits=revisions(core.readRecords()).filter(edit=>edit.kind===MESSAGE_REVISION_KIND&&edit.operation==='edit'&&
        effectiveIds.has(edit.targetTurnId)&&Number(/^turn-(\d+)-/.exec(edit.targetTurnId)[1])<=selected.version&&
        !includedRevisions.some(included=>isDeepStrictEqual(included,edit))).map(remapRevision);
      const record={kind:BRANCH_ORIGIN_KIND,sourceInstanceId:instanceId,sourceVersion:copied.version,requestId,generationRequestId,pendingInput:pending,branchId,
        ...(lateEdits.length?{messageRevisions:lateEdits}:{}),
        inheritedRequestIds:[...inheritedRequestIds],sourceScope:knowledge?.scope??publication.readMemoryScope?.()??null,requestJournal:(journal?.list()??[]).filter(row=>{
          const done=core.findCompleted(row.requestId);return done?done.version<=selected.version:row.baseVersion<selected.version;})};
      const prior=store.findCompleted(targetInstanceId,`branch:${requestId}`);
      if(prior){const saved=prior.worldRecords[0];if(!saved||!isDeepStrictEqual({...saved,requestJournal:[]},{...record,requestJournal:[]}))fail('REQUEST_ID_CONFLICT','同一分叉操作不能替换分支身份/输入');}
      else store.commit({instanceId:targetInstanceId,requestId:`branch:${requestId}`,baseVersion:copied.version,worldRecords:[record]});
      return copy({sourceInstanceId:instanceId,instanceId:targetInstanceId,branchId,sourceVersion:copied.version,
        version:store.snapshot(targetInstanceId).version,requestId,requestMap:copied.requestMap,
        pendingInput:pending,generationRequestId});
    });
  }
  async function openFork(dto,{branchMemory,branchKnowledge}={}){
    assertOpen();
    if(dto?.sourceInstanceId!==instanceId)fail('SAVED_BRANCH_BINDING','分支供件不属于当前原线');
    const prefix=store.readCopiedPrefix(instanceId,dto.instanceId);
    if(prefix?.identity.sourceInstanceId!==instanceId||prefix.identity.requestId!==dto.requestId||prefix.identity.version!==dto.sourceVersion)
      fail('SAVED_BRANCH_BINDING','分支供件与原store来源回执不同');
    const origin=prefix.worldRecords.findLast(row=>row?.kind===BRANCH_ORIGIN_KIND);
    if(origin?.sourceInstanceId!==instanceId||origin.requestId!==dto.requestId||origin.branchId!==dto.branchId||origin.generationRequestId!==dto.generationRequestId||
      !isDeepStrictEqual(origin.pendingInput,dto.pendingInput))fail('SAVED_BRANCH_BINDING','分支DTO与保存的scope/末楼绑定不同');
    if(memoryAuthorityEnabled&&nativePreparation===undefined&&!branchMemory)fail('SAVED_BRANCH_MEMORY_BINDING','新分支须由原memory owner重新绑定');
    const forkKnowledge=branchKnowledge??(knowledge?{service:knowledge.service,scope:{...knowledge.scope,sessionId:dto.instanceId,branchId:dto.branchId},
      ...(knowledge.coreRuleIds?{coreRuleIds:knowledge.coreRuleIds}:{})}:undefined);
    const options={work,backend,store,instanceId:dto.instanceId,limits,onEvent,requestJournal,groundPlayerActions,requireGroundedSpeech,
      retrievalProfile,hostCharacterCatalog,hostBackgroundCatalog,stableRolePrefix,workPrograms,architecture,reasoningMode,contextSlimming,promptCache,onPromptCacheDiagnostic,
      ...(forkKnowledge?{knowledge:forkKnowledge}:{}),...(nativePreparation?{nativePreparation}:branchMemory?{memory:branchMemory}:{})};
    const branch=nativePreparation?await createPreparedRuntime(options):createRuntime(options);
    if(branch.readMemoryScope){const published=branch.readMemoryScope();if(published.sessionId!==dto.instanceId||published.branchId!==dto.branchId){
      await branch.close();fail('SAVED_BRANCH_MEMORY_BINDING','原native owner发布scope与新分支DTO不同，请按真实scope接纳');}}
    return branch;
  }
  function readFork({requestId,targetInstanceId}){
    assertOpen();text(requestId,'fork.requestId');assertInstanceId(targetInstanceId);
    const prefix=store.readCopiedPrefix(instanceId,targetInstanceId);
    const origin=prefix?.worldRecords.findLast(row=>row?.kind===BRANCH_ORIGIN_KIND&&row.requestId===requestId);
    if(!origin||origin.sourceInstanceId!==instanceId)fail('SAVED_BRANCH_NOT_FOUND','该操作尚无原store分支完成回执');
    return copy({sourceInstanceId:instanceId,instanceId:targetInstanceId,branchId:origin.branchId,sourceVersion:origin.sourceVersion,
      version:prefix.headVersion,requestId,requestMap:prefix.result.requestMap,pendingInput:origin.pendingInput,generationRequestId:origin.generationRequestId});
  }
  async function regenerate(options){
    const dto=await fork({...options,regenerate:true});
    const requestId=options.generationRequestId??dto.generationRequestId;
    if(requestId!==dto.generationRequestId)fail('SAVED_GENERATION_ID','重生成使用分叉回执固定新requestId');
    const branch=await openFork(dto,options);
    try{const generated=await branch.submit(dto.pendingInput.input,{requestId,mode:options.mode});return {branch,dto,generated};}
    catch(error){error.branch=branch;error.fork=copy(dto);throw error;}
  }
  function close(){
    if(closed)return Promise.resolve();
    if(closeInFlight)return closeInFlight;
    if(saveInFlight)return saveInFlight.then(()=>close());
    closing=true;
    archiveQueue?.retire();previousCachePackets.clear();inspectPromptPrefix.clear();
    closeInFlight=(async()=>{
      if(active)await Promise.allSettled([active.promise]);
      while(acceptedOperations.size||shortSegments.size)await Promise.allSettled([...acceptedOperations,...shortSegments]);
      if(nativeRegistered&&!nativeRetired){await nativePreparation.retireInstance({work,instanceId,...(workPrograms?{workPrograms}:{}),descriptor});nativeRetired=true;}
      if(closed)return;
      core.close();journal?.close();await foundation?.close();closed=true;
    })().finally(()=>{closeInFlight=null;});
    return closeInFlight;
  }
  function createWorkSurface(surfaceId){
    assertOpen();
    if(!workPrograms)fail('WORK_PROGRAM_DISABLED','此作品未启用程序/UI能力');
    const selected=workPrograms.surface(surfaceId);
    const binding={workId:work.id,workVersion:work.version,instanceId,surfaceId};
    function checkBinding(value){
      assertOpen();
      if(!isDeepStrictEqual(value,binding))fail('WORK_UI_BINDING_MISMATCH','界面不属于当前作品实例和表面');
    }
    return {binding:copy(binding),actions:selected.actions,views:selected.views,transport:{
      async read({binding:requested,viewId}){
        checkBinding(requested);
        const head=readCommittedHead(),state=head.record.state;
        const refs=workPrograms.productRefs?.(state.workProgram,surfaceId,viewId,{world:state,playerId:work.play.playerEntityId});
        return {binding:copy(binding),viewId,version:head.version,
          data:workPrograms.read(state.workProgram,surfaceId,viewId,{worldTime:state.time}),
          ...(refs!==undefined?{productRefs:refs}:{})};
      },
      async submit({binding:requested,requestId,operation}){
        checkBinding(requested);
        // No state, numeric outcome or player speech is accepted from UI.
        const admitted=workPrograms.validateOperation({...operation,surfaceId});
        const action=workPrograms.binding.declaration.actions.find(row=>row.id===admitted.actionId);
        const result=await submit({text:action.title,communications:[],operation:admitted},{requestId});
        return {binding:copy(binding),requestId,status:'completed',version:result.receipt.version};
      },
      async readRequest({binding:requested,requestId}){
        checkBinding(requested);text(requestId,'requestId');
        const completed=core.findCompleted(requestId);
        const observed=completed?.hasTurn?'completed':journal?
          readRequests().requests.find(row=>row.requestId===requestId)?.status??'unknown':'unknown';
        const status=observed==='running'?'accepted':observed==='succeeded'?'completed':observed;
        return {binding:copy(binding),requestId,status};
      },
    }};
  }
  const result={submit,read,readConversation,readPublicFrame,readRequests,readVisualUi,readTurnOutputs,cancel,close,inspect,instanceId,getReasoningConfig,setReasoningMode,createWorkSurface,
    readSavedMessages,save,fork,readFork,openFork,regenerate,editPlayerMessage,regenerateLatest,readMessageRevision,readValidSourceIds,
    flushKnowledge:()=>archiveQueue?.flush()??Promise.resolve([]),
    ...(nativePreparation===undefined?{}:{bindMemoryPlayRevision(reader){assertOpen();if(revisionReader!==undefined||typeof reader!=='function')fail('NATIVE_PLAY_REVISION_REBIND','原gateway reader只能绑定一次');revisionReader=reader;},
      ...(publication.readMemoryScope?{readMemoryScope:publication.readMemoryScope}:{})})};
  return nativePreparation===undefined?result:registerNativeMemoryRuntime(result,descriptor);
}

export function createPersistentRuntime({dataRoot,requestState=false,...options}) {
  text(dataRoot,'dataRoot');
  if(typeof requestState!=='boolean')fail('REQUEST_JOURNAL_INVALID','requestState须为boolean');
  if(requestState&&options.requestJournal)fail('REQUEST_JOURNAL_INVALID','不可同时配置持久旁表和自定义请求状态存储');
  const store=createSqliteStore({dataRoot});
  trustedMemoryStores.add(store);
  return createRuntime({...options,store,dshDataRoot:dataRoot,
    ...(requestState?{requestJournal:createSqliteRequestJournal({dataRoot})}:{})});
}

// Old usage drives the same initializer synchronously and never enters preparation.
export function createRuntime(options){if(options?.nativePreparation!==undefined)throw new TypeError('nativePreparation requires createPreparedRuntime');const step=initializeRuntime(options).next();if(!step.done)throw new TypeError('nativePreparation requires createPreparedRuntime');return step.value;}
export function createCooperativeV2Runtime(options){return createRuntime({...options,architecture:'soft-hard@2'});}
// 显式产品入口；旧factory与旧存档身份继续使用原合同。
export const createLivingWorldRuntime=options=>createCooperativeV2Runtime(options);
export const createPersistentLivingWorldRuntime=options=>createPersistentRuntime({...options,architecture:'soft-hard@2'});
// 非模型保存读口不要求配主模型；重新生成仍须宿主明确供原backend。
export const createPersistentSavedRuntime=options=>createPersistentLivingWorldRuntime({...options,backend:options.backend??{
  id:'saved-read-only',invoke(){fail('MODEL_NOT_CONFIGURED','重新生成须由宿主供已授权主模型');}}});
export async function createPreparedRuntime(options){
  const iterator=initializeRuntime(options);let step=iterator.next();
  while(!step.done){try{step=iterator.next(await step.value);}catch(error){step=iterator.throw(error);}}
  return step.value;
}
export async function createPreparedPersistentRuntime({dataRoot,requestState=false,...options}){
  text(dataRoot,'dataRoot');if(typeof requestState!=='boolean')fail('REQUEST_JOURNAL_INVALID','requestState须为boolean');
  if(requestState&&options.requestJournal)fail('REQUEST_JOURNAL_INVALID','不可同时配置持久旁表和自定义请求状态存储');
  const store=createSqliteStore({dataRoot});trustedMemoryStores.add(store);
  try{return await createPreparedRuntime({...options,store,dshDataRoot:dataRoot,...(requestState?{requestJournal:createSqliteRequestJournal({dataRoot})}:{})});}
  catch(error){if(typeof error.retryCleanup!=='function')store.close();throw error;}
}


// 单回合的公开结算；投影与正文读取同一封存结果，不从文字推断状态。
import {isDeepStrictEqual} from 'node:util';
import {copy,fail,keys,object,text} from './protocol.mjs';
import {projectVisualUi} from './visual-ui-projection.mjs';
import {applyGaugeProposals,applyFlagGrantEvents,projectDeterministicState,hasDeterministicState} from './deterministic-gauges.mjs';
import {encounterWork} from './encounters.mjs';
import {hasTimedEvents,validateTimedEvents,settleTimedEvents} from './timed-events.mjs';

export const hasTurnResonance=work=>work.turnResonance!==undefined;
export const TURN_FACT_RULE='promptContextDelta 是本回合已经结算的事实。正文只演绎这些事实，不撤销、不重新裁决、不再次提议记账；事件不是玩家对白。';
const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const scalar=value=>value===null||['string','boolean'].includes(typeof value)||typeof value==='number'&&Number.isFinite(value);

export function validateTurnResonance(work){
  if(!hasTurnResonance(work))return;
  const invalid=(path,message)=>fail('WORK_INVALID',`${path}: ${message}`,{path});
  const shape=(value,allowed,path)=>{
    if(!object(value))invalid(path,'须为对象');
    for(const key of Object.keys(value))if(!allowed.includes(key))invalid(`${path}.${key}`,'未定义字段');
  };
  const label=(value,path)=>{if(typeof value!=='string'||!value.trim())invalid(path,'须为非空字符串');};
  const rows=(value,path)=>{if(!Array.isArray(value))invalid(path,'须为数组');return value;};
  const config=work.turnResonance,path='work.turnResonance';
  shape(config,['version','actions','cards','timedEvents'],path);
  if(config.version!==1)invalid(`${path}.version`,'只支持1');
  const condition=(row,at)=>{
    shape(row,['target','equals'],at);
    const gauge=work.gauges?.find(item=>item.id===row.target),flag=work.flags?.find(item=>item.id===row.target);
    if(!gauge&&!flag)invalid(`${at}.target`,'须引用已声明数值或标志');
    if(gauge&&(typeof row.equals!=='number'||!Number.isFinite(row.equals)||row.equals<gauge.min||row.equals>gauge.max)||
      flag&&typeof row.equals!=='boolean')invalid(`${at}.equals`,'须为目标类型与区间内的值');
  };
  const actionIds=new Set();
  for(const [i,row] of rows(config.actions??[],`${path}.actions`).entries()){
    const at=`${path}.actions[${i}]`;shape(row,['id','params','requires','proposals','fact'],at);label(row.id,`${at}.id`);
    if(actionIds.has(row.id))invalid(`${at}.id`,'动作ID重复');actionIds.add(row.id);
    label(row.fact,`${at}.fact`);shape(row.params,Object.keys(row.params??{}),`${at}.params`);
    for(const [name,schema] of Object.entries(row.params)){
      label(name,`${at}.params`);shape(schema,['enum'],`${at}.params.${name}`);
      const values=rows(schema.enum,`${at}.params.${name}.enum`);
      if(!values.length||values.some(value=>!scalar(value))||new Set(values.map(value=>JSON.stringify(value))).size!==values.length)
        invalid(`${at}.params.${name}.enum`,'须为非空、无重复JSON标量枚举');
    }
    rows(row.requires??[],`${at}.requires`).forEach((item,j)=>condition(item,`${at}.requires[${j}]`));
    for(const [j,proposal] of rows(row.proposals,`${at}.proposals`).entries()){
      const here=`${at}.proposals[${j}]`;shape(proposal,['target','source','delta'],here);
      if(!work.rules?.some(rule=>isDeepStrictEqual(rule,proposal)))invalid(here,'须逐项匹配作品 rules');
    }
  }
  const cardIds=new Set();
  for(const [i,row] of rows(config.cards??[],`${path}.cards`).entries()){
    const at=`${path}.cards[${i}]`;shape(row,['id','when'],at);label(row.id,`${at}.id`);
    if(cardIds.has(row.id))invalid(`${at}.id`,'卡片ID重复');cardIds.add(row.id);condition(row.when,`${at}.when`);
  }
  validateTimedEvents(work);
}

export function validateUiEventInput(input,work){
  keys(input,['actionId','params'],'uiEvent');text(input.actionId,'uiEvent.actionId');
  const action=work.turnResonance?.actions?.find(row=>row.id===input.actionId);
  if(!action)fail('UI_EVENT_ACTION_DENIED','作品未声明该事件');
  keys(input.params,Object.keys(action.params),'uiEvent.params');
  if(Object.keys(input.params).length!==Object.keys(action.params).length||Object.entries(action.params).some(([key,schema])=>
    !Object.hasOwn(input.params,key)||!schema.enum.some(value=>isDeepStrictEqual(value,input.params[key]))))
    fail('UI_EVENT_PARAMS_INVALID','事件参数须完整匹配作品枚举');
  return copy(input);
}
const satisfies=(state,condition)=>isDeepStrictEqual(Object.hasOwn(state.deterministic?.gauges??{},condition.target)
  ?state.deterministic.gauges[condition.target]:state.deterministic?.flags?.[condition.target],condition.equals);
export function resolveUiEvent(work,state,input){
  validateUiEventInput(input,work);
  const action=work.turnResonance.actions.find(row=>row.id===input.actionId);
  if(!(action.requires??[]).every(condition=>satisfies(state,condition)))fail('UI_EVENT_CONDITION_DENIED','事件前置条件不成立');
  return {event:{actionId:input.actionId,params:copy(input.params),fact:action.fact},proposals:copy(action.proposals)};
}

function differences(before,after,path=[],result=[]){
  if(isDeepStrictEqual(before,after))return result;
  if(Array.isArray(before)&&Array.isArray(after)&&before.length===after.length){
    before.forEach((value,index)=>differences(value,after[index],[...path,index],result));
  }else if(object(before)&&object(after)){
    for(const key of new Set([...Object.keys(before),...Object.keys(after)]))differences(before[key],after[key],[...path,key],result);
  }else result.push({path,op:after===undefined?'remove':'replace',...(before===undefined?{}:{before:copy(before)}),
    ...(after===undefined?{}:{value:copy(after)})});
  return result;
}
const known=(state,player)=>state.records.filter(row=>(row.cycle??state.lifecycle?.cycle??1)===(state.lifecycle?.cycle??1)&&
  row.readerVisible&&(row.public||row.knownBy.includes(player)||state.acquisitions.some(item=>item.sourceId===row.id&&item.actorId===player)));
const publicState=values=>Object.fromEntries(Object.entries(values).filter(([key])=>key!=='changes'&&!key.endsWith('Text')));

export function createTurnOutputs({work,before,state,requestId,baseRevision,instanceId,reasoningMode,events=[]}){
  if(!hasTurnResonance(work))return undefined;
  text(requestId,'requestId');text(instanceId,'instanceId');
  if(!Number.isSafeInteger(baseRevision)||baseRevision<0)fail('TURN_OUTPUT_REVISION','须使用原提交头 revision');
  const scope={workspaceId:'runtime-projection',runtimeId:'cooperative-rp-runtime',workId:work.id,sessionId:instanceId,branchId:'runtime-projection'};
  const revision=baseRevision+1,identity={settlementId:JSON.stringify([instanceId,requestId,revision]),requestId,baseRevision,revision,
    workId:work.id,workVersion:work.version,instanceId};
  const old=projectVisualUi({work:encounterWork(work,before),state:before,scope,revision:baseRevision,reasoningMode});
  const next=projectVisualUi({work:encounterWork(work,state),state,previousState:before,scope,revision,reasoningMode});
  const values=publicState(next.snapshot.values),stateChanges=freeze(differences(publicState(old.snapshot.values),values));
  const oldIds=new Set(known(before,work.play.playerEntityId).map(row=>row.id));
  const newKnowledge=known(state,work.play.playerEntityId).filter(row=>!oldIds.has(row.id)).map(row=>({sourceId:row.id,text:row.text}));
  const cards=(work.turnResonance.cards??[]).flatMap(row=>satisfies(before,row.when)===satisfies(state,row.when)?[]:
    [{id:row.id,op:satisfies(state,row.when)?'show':'hide'}]);
  const surfaceChanges=next.surfaces.filter(row=>!isDeepStrictEqual(old.surfaces.find(item=>item.id===row.id),row)).map(surface=>({op:'upsert',surface}));
  surfaceChanges.push(...old.surfaces.filter(row=>!next.surfaces.some(item=>item.id===row.id)).map(row=>({op:'remove',id:row.id})));
  const deterministic=state.deterministic?freeze(projectDeterministicState(work,state.deterministic)):undefined;
  const result=freeze({promptContextDelta:{...identity,stateChanges,publicState:values,cardChanges:cards,newKnowledge,events:copy(events),
    ...(deterministic?{deterministic}:{})},
    surfacePatch:{...identity,stateChanges,values:next.snapshot.values,surfaces:surfaceChanges,cards,...(deterministic?{deterministic}:{})}});
  assertTurnOutputsConsistent(result);return result;
}
export function assertTurnOutputsConsistent({promptContextDelta:context,surfacePatch:patch}){
  if(!context||!patch||!object(patch.values)||['settlementId','requestId','baseRevision','revision','workId','workVersion','instanceId'].some(key=>context[key]!==patch[key])||
    !isDeepStrictEqual(context.stateChanges,patch.stateChanges)||!isDeepStrictEqual(context.cardChanges,patch.cards)||
    !isDeepStrictEqual(context.publicState,publicState(patch.values))||!isDeepStrictEqual(context.deterministic,patch.deterministic))
    fail('TURN_OUTPUT_INCONSISTENT','正文上下文与界面补丁不属于同一状态结算');
  if(context.deterministic&&patch.values.deterministic){
    const left=context.deterministic,right=patch.values.deterministic;
    const amounts=rows=>rows.map(({id,value})=>({id,value}));
    if(!isDeepStrictEqual(amounts(left.gauges),amounts(right.gauges))||!isDeepStrictEqual(amounts(left.derived),amounts(right.derived))||
      !isDeepStrictEqual(amounts(left.flags.filter(row=>row.value)),right.flags.map(({id})=>({id,value:true}))))
      fail('TURN_OUTPUT_INCONSISTENT','正文确定性状态与界面补丁不一致');
  }
  return true;
}

// 原 runtime 在结算、dispatch、commit/catch 挂入本 owner；不包一层 submit 或另建提交。
export function createTurnResonanceOwner({work,instanceId,requestId,baseRevision,before,reasoningMode,onEvent=()=>{},rebuildHardState=false}){
  if(!hasTurnResonance(work))return undefined;
  validateTurnResonance(work);
  let settled,status='unsettled';
  const assertState=state=>{
    if(status!=='ready')fail('TURN_OUTPUT_NOT_READY','须先完成本回合结算');
    const actual=createTurnOutputs({work,before,state,instanceId,requestId,baseRevision,reasoningMode});
    if(!isDeepStrictEqual(actual.surfacePatch.values,settled.outputs.surfacePatch.values))
      fail('TURN_SETTLEMENT_CHANGED','正文之后公开结算发生变化，不能提交');
    if(hasTimedEvents(work)&&!isDeepStrictEqual(state.timedEvents,settled.state.timedEvents))
      fail('TURN_SETTLEMENT_CHANGED','正文之后定时事件回执发生变化，不能提交');
    return true;
  };
  return Object.freeze({
    settle({state,proposals=[],grantEvents=[],events=[]}){
      if(status!=='unsettled')fail('TURN_ALREADY_SETTLED','本回合只能结算一次');
      let next=copy(state);let deterministic,timed;
      if(hasDeterministicState(work)){
        // Only the accepted rebirth operation selects its freshly initialized ledger;
        // before remains the old head for surface diffs, source identity and timer rollover.
        const proposed=applyGaugeProposals(work,rebuildHardState?next.deterministic:before.deterministic,proposals);
        const granted=applyFlagGrantEvents(work,proposed.state,grantEvents,requestId);
        next.deterministic=granted.state;deterministic={gauges:proposed.receipts,flags:granted.receipts};
      }
      next.turns=before.turns+1;
      if(hasTimedEvents(work)){
        timed=settleTimedEvents({work,before,state:next,requestId});next=timed.state;
        if(deterministic)deterministic.gauges.push(...timed.receipts.flatMap(row=>row.gauges));
      }
      const outputs=createTurnOutputs({work,before,state:next,instanceId,requestId,baseRevision,reasoningMode,
        events:timed?[...events,...timed.events]:events});
      settled=freeze({state:next,outputs,...(deterministic?{deterministic}:{}),...(timed?{timedEvents:timed.receipts}:{})});status='ready';
      onEvent({type:'cooperative.turn.surface-ready',instanceId,requestId,baseRevision,revision:baseRevision+1});return settled;
    },
    read(){return settled&&status!=='revoked'?{status,outputs:settled.outputs}:null;},
    assertState,
    commit(state){
      if(status!=='ready')fail('TURN_OUTPUT_NOT_READY','须先完成本回合结算');
      if(state!==undefined)assertState(state);
      status='committed';return settled.outputs;
    },
    revoke(){if(status==='committed'||status==='revoked')return false;status='revoked';
      if(settled)onEvent({type:'cooperative.turn.surface-revoked',instanceId,requestId,revision:baseRevision+1});return true;},
  });
}

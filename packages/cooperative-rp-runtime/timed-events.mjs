// 复用回合提交时钟与既有动作规则；不启动后台计时器，也不替玩家推进时间。
import {isDeepStrictEqual} from 'node:util';
import {copy,fail,object} from './protocol.mjs';
import {applyGaugeProposals} from './deterministic-gauges.mjs';
import {Materials} from './materials.mjs';

export const hasTimedEvents=work=>Array.isArray(work.turnResonance?.timedEvents)&&work.turnResonance.timedEvents.length>0;

export function validateTimedEvents(work){
  const declarations=work.turnResonance?.timedEvents;
  if(declarations===undefined)return;
  const invalid=(path,message)=>fail('WORK_INVALID',`${path}: ${message}`,{path});
  const path='work.turnResonance.timedEvents';
  if(!Array.isArray(declarations))invalid(path,'须为数组');
  const ids=new Set();
  for(const [i,row] of declarations.entries()){
    const at=`${path}[${i}]`;
    if(!object(row))invalid(at,'须为对象');
    for(const key of Object.keys(row))if(!['id','afterMinutes','afterTurns','actionId','params'].includes(key))invalid(`${at}.${key}`,'未定义字段');
    if(typeof row.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(row.id))invalid(`${at}.id`,'须为稳定字母数字ID');
    if(ids.has(row.id))invalid(`${at}.id`,'定时事件ID重复');ids.add(row.id);
    const clocks=['afterMinutes','afterTurns'].filter(key=>Object.hasOwn(row,key));
    if(clocks.length!==1)invalid(at,'afterMinutes/afterTurns 须二选一');
    const key=clocks[0];
    if(!Number.isSafeInteger(row[key])||row[key]<0)invalid(`${at}.${key}`,'须为非负安全整数');
    if(key==='afterMinutes'&&!Number.isSafeInteger(work.initial.time+row[key]))invalid(`${at}.${key}`,'分钟阈值超出安全整数');
    const action=work.turnResonance.actions?.find(item=>item.id===row.actionId);
    if(!action)invalid(`${at}.actionId`,'须引用已声明的turnResonance动作');
    if(!object(row.params))invalid(`${at}.params`,'须提供完整参数对象');
    if(Object.keys(row.params).length!==Object.keys(action.params).length||Object.entries(row.params).some(([name,value])=>
      !action.params[name]?.enum.some(item=>isDeepStrictEqual(item,value))))invalid(`${at}.params`,'须完整匹配动作的参数枚举');
  }
}

const satisfies=(state,condition)=>isDeepStrictEqual(Object.hasOwn(state.deterministic?.gauges??{},condition.target)
  ?state.deterministic.gauges[condition.target]:state.deterministic?.flags?.[condition.target],condition.equals);

export function settleTimedEvents({work,before,state,requestId}){
  if(!hasTimedEvents(work))return {state,events:[],receipts:[]};
  const next=copy(state),cycle=next.lifecycle?.cycle??1,prior=before.timedEvents;
  if(prior!==undefined&&(!object(prior)||!Number.isSafeInteger(prior.cycle)||!Number.isSafeInteger(prior.originMinute)||
    !Number.isSafeInteger(prior.originTurn)||!Array.isArray(prior.fired)||
    prior.fired.some(row=>!object(row)||typeof row.id!=='string'||typeof row.sourceId!=='string')||
    new Set(prior.fired.map(row=>row.id)).size!==prior.fired.length))
    fail('TIMED_EVENT_LEDGER_INVALID','原存档定时事件回执无效，不能重新执行代替恢复');
  const newCycle=(before.lifecycle?.cycle??1)!==cycle;
  const ledger=prior?.cycle===cycle?copy(prior):{cycle,
    originMinute:newCycle?next.time:work.initial.time,originTurn:newCycle?next.turns:0,fired:[]};
  next.timedEvents=ledger;
  const events=[],receipts=[];
  for(const row of work.turnResonance.timedEvents){
    if(ledger.fired.some(fired=>fired.id===row.id))continue;
    const due=Object.hasOwn(row,'afterMinutes')?next.time-ledger.originMinute>=row.afterMinutes:
      next.turns-ledger.originTurn>=row.afterTurns;
    if(!due)continue;
    const action=work.turnResonance.actions.find(item=>item.id===row.actionId);
    if(!(action.requires??[]).every(condition=>satisfies(next,condition)))continue;
    let gauges=[];
    if(action.proposals.length){
      const applied=applyGaugeProposals(work,next.deterministic,action.proposals);
      next.deterministic=applied.state;gauges=applied.receipts;
    }
    const materials=new Materials(work,next,{communications:[]},`${requestId}:timed:${row.id}`);
    const source=materials.add({kind:'event',text:action.fact,entityIds:[work.play.playerEntityId],sourceIds:[],
      knownBy:[work.play.playerEntityId],public:false,readerVisible:true});
    // Materials只负责事实来源；同一个候选中的回执与硬账仍由原snapshot共同提交。
    next.records=materials.state.records;
    const event={kind:'timed',id:row.id,actionId:action.id,params:copy(row.params),fact:action.fact,sourceId:source.id,
      atMinute:next.time,atTurn:next.turns,cycle};
    const receipt={...event,requestId,gauges};
    ledger.fired.push(receipt);events.push(event);receipts.push(receipt);
  }
  return {state:next,events,receipts};
}

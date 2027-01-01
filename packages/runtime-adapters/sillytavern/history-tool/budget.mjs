export const TOOL_NAME = 'roleplay_history_lookup';
export const TOOL_SCHEMA = Object.freeze({type:'object',additionalProperties:false,properties:{purpose:{type:'string',minLength:1},query:{type:'string',minLength:1}},required:['purpose','query']});
export const TOOL_DEFINITION = Object.freeze({type:'function',function:{name:TOOL_NAME,description:'查询当前事项相关的获准已保存历史原文；选录不证明完整时间线或当前有效。',parameters:TOOL_SCHEMA}});
export const fail=(code,message)=>Object.assign(new Error(message),{code});
export const emptyResult=status=>({format:'memory-context-source-result@1',status,items:[],notReturned:{itemBudgetGroups:0,contentBudgetGroups:0,refsListed:false},retrieval:null,completeTimeline:false,cost:{toolEnvelopeMeasured:false,addedTokens:null,sdkTokens:null}});
export function parameters(value){
  if(!value||Array.isArray(value)||Object.keys(value).sort().join(',')!=='purpose,query'||['purpose','query'].some(key=>typeof value[key]!=='string'||!value[key].trim()))throw fail('ST_HISTORY_PARAMETERS','只接受非空purpose/query');
  return {purpose:value.purpose,query:value.query};
}
const bytes=value=>new TextEncoder().encode(value).length;
const sync=(value,label)=>{if(value?.then){void Promise.resolve(value).catch(()=>{});throw fail('ST_HISTORY_ASYNC_METER',label);}return value;};
/** Complete counterfactual SDK bodies. A reservation is replaced, not debited again, at wire admission. */
export function createHistoryBudget({serialize=JSON.stringify,estimate,clock=()=>performance.now()}={}){
  if(typeof serialize!=='function'||typeof estimate!=='function')throw fail('ST_HISTORY_BUDGET_BINDING','须完整目标serializer及同步estimated计量器');
  let tokens=0,utf8Bytes=0,sources=0,candidates=0,activeMs=0,reservation=null,activeDepth=0,activeStart=0;
  const timed=task=>{const start=clock();try{return task();}finally{if(!activeDepth)activeMs+=Math.max(0,clock()-start);}};
  const measure=(baseline,final)=>timed(()=>{
    const a=sync(serialize(baseline),'serializer须同步'),b=sync(serialize(final),'serializer须同步');
    if(typeof a!=='string'||typeof b!=='string')throw fail('ST_HISTORY_SERIALIZER','完整SDK body须序列化为字符串');
    const at=sync(estimate(a),'estimate须同步'),bt=sync(estimate(b),'estimate须同步');
    const delta={tokens:bt-at,bytes:bytes(b)-bytes(a)};
    if(!Number.isSafeInteger(at)||!Number.isSafeInteger(bt)||at<0||delta.tokens<0||delta.bytes<0)throw fail('ST_HISTORY_SERIALIZER','完整追加不得抵扣baseline');
    return delta;
  });
  const fits=(charge,count=0,checked=0)=>tokens+charge.tokens<=2048&&utf8Bytes+charge.bytes<=8192&&sources+count<=6&&candidates+checked<=24&&activeMs+(activeDepth?Math.max(0,clock()-activeStart):0)<250;
  const trial=(baseline,final,count=0)=>fits(measure(baseline,final),count);
  return Object.freeze({measure,trial,
    reserve(baseline,final,count=0){const charge=measure(baseline,final);if(!Number.isSafeInteger(count)||count<0||!fits(charge,count))throw fail('ST_HISTORY_BUDGET_EXHAUSTED','完整工具追加超本行动余量，不lookup/续调');sources+=count;reservation={charge};return Object.freeze({...charge,sources:count});},
    wire(baseline,final){const charge=measure(baseline,final);if(!fits(charge))throw fail('ST_HISTORY_BUDGET_EXHAUSTED','实际SDK追加超余量，保已生成输出而拒续调');tokens+=charge.tokens;utf8Bytes+=charge.bytes;reservation=null;return Object.freeze(charge);},
    inspectCandidates(count){if(!Number.isSafeInteger(count)||count<0||candidates+count>24)throw fail('ST_HISTORY_CANDIDATE_BUDGET','本行动候选累计超额');candidates+=count;},
    remaining(){return {maxItems:6-sources,maxCandidates:24-candidates,maxLatencyMs:250-activeMs-(activeDepth?Math.max(0,clock()-activeStart):0),maxResultBytes:Math.min(8192,8192-utf8Bytes)};},
    async active(task){const start=clock();if(!activeDepth)activeStart=start;activeDepth++;try{return await task();}finally{activeDepth--;activeMs+=Math.max(0,clock()-start);}},
    assertActive(){if(activeMs+(activeDepth?Math.max(0,clock()-activeStart):0)>=250)throw fail('ST_HISTORY_DEADLINE','本行动主动准备时限已用尽');},
    read(){return {tokens,bytes:utf8Bytes,sources,candidates,activeMs,reservation:reservation&&{...reservation.charge},tokenMeaning:'estimated authorized additional SDK input; generated arguments/reasoning/billed cost are separate'};}
  });
}
/** Remove only this operation's actual tool fields. Other tools and retained baseline stay intact. */
export function historyCounterfactual(body,ownedIds=new Set()){
  const baseline=JSON.parse(JSON.stringify(body));
  if(Array.isArray(baseline.tools)){
    baseline.tools=baseline.tools.filter(tool=>tool?.function?.name!==TOOL_NAME);
    if(!baseline.tools.length){delete baseline.tools;if(baseline.tool_choice==='auto')delete baseline.tool_choice;}
  }
  if(Array.isArray(baseline.messages))baseline.messages=baseline.messages.flatMap(message=>{
    if(message.role==='tool'&&ownedIds.has(message.tool_call_id))return [];
    if(message.role==='assistant'&&Array.isArray(message.tool_calls)){
      const calls=message.tool_calls.filter(call=>!ownedIds.has(call.id));
      if(calls.length===message.tool_calls.length)return [message];
      if(calls.length)return [{...message,tool_calls:calls}];
      if(message.content)return [{...message,tool_calls:undefined}];
      return [];
    }
    return [message];
  });
  return baseline;
}




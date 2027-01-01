// 作品定义含义；代码只执行声明的数值规则与可信授权事件。
const error=(code,message,details)=>Object.assign(new Error(message),{code,...(details?{details}:{})});
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const clone=value=>JSON.parse(JSON.stringify(value));
const declarationKeys=['gauges','rules','derived','flags'];
const hasDeterministicState=work=>declarationKeys.some(key=>Object.hasOwn(work,key));
const fail=(path,message)=>{throw error('WORK_INVALID',`${path}: ${message}`,{path});};
const shape=(value,keys,path)=>{
  if(!record(value))fail(path,'须为对象');
  for(const key of Object.keys(value))if(!keys.includes(key))fail(`${path}.${key}`,'未定义字段');
};
const text=(value,path)=>{if(typeof value!=='string'||!value.trim())fail(path,'须为非空字符串');};
const finite=(value,path)=>{if(typeof value!=='number'||!Number.isFinite(value))fail(path,'须为有限数值');};
const array=(value,path)=>{if(!Array.isArray(value))fail(path,'须为数组');return value;};

function validateDeterministicDeclarations(work){
  if(!hasDeterministicState(work))return;
  for(const key of declarationKeys)if(Object.hasOwn(work,key))array(work[key],`work.${key}`);
  const ids=new Set(),gauges=new Map();
  const identity=(row,path)=>{
    text(row.id,`${path}.id`);text(row.label,`${path}.label`);
    if(ids.has(row.id))fail(`${path}.id`,'状态量ID不得重复');ids.add(row.id);
  };
  for(const [i,row] of array(work.gauges??[], 'work.gauges').entries()){
    const path=`work.gauges[${i}]`;shape(row,['id','label','min','max','initial'],path);identity(row,path);
    for(const key of ['min','max','initial'])finite(row[key],`${path}.${key}`);
    if(row.min>=row.max||!Number.isFinite(row.max-row.min))fail(path,'须有有限的 min < max 区间');
    if(row.initial<row.min||row.initial>row.max)fail(`${path}.initial`,'须在 min/max 区间内');
    gauges.set(row.id,row);
  }
  const rules=new Set();
  for(const [i,row] of array(work.rules??[],'work.rules').entries()){
    const path=`work.rules[${i}]`;shape(row,['target','source','delta'],path);
    if(!gauges.has(row.target))fail(`${path}.target`,'须引用已声明的数值量');
    text(row.source,`${path}.source`);finite(row.delta,`${path}.delta`);
    if(row.delta===0)fail(`${path}.delta`,'须为非零增量');
    const key=JSON.stringify([row.target,row.source]);
    if(rules.has(key))fail(path,'target/source 规则不得重复');rules.add(key);
  }
  for(const [i,row] of array(work.derived??[],'work.derived').entries()){
    const path=`work.derived[${i}]`;shape(row,['id','label','from','thresholds'],path);identity(row,path);
    const gauge=gauges.get(row.from);if(!gauge)fail(`${path}.from`,'须引用已声明的数值量');
    const thresholds=array(row.thresholds,`${path}.thresholds`);
    if(!thresholds.length)fail(`${path}.thresholds`,'须有最终 else 标签');
    let below=-Infinity;
    for(const [j,threshold] of thresholds.entries()){
      const at=`${path}.thresholds[${j}]`;
      if(j===thresholds.length-1){shape(threshold,['else'],at);text(threshold.else,`${at}.else`);}
      else{
        shape(threshold,['below','label'],at);finite(threshold.below,`${at}.below`);text(threshold.label,`${at}.label`);
        if(threshold.below<=below||threshold.below<=gauge.min||threshold.below>gauge.max)
          fail(`${at}.below`,'须严格递增且位于 (min,max] 内');
        below=threshold.below;
      }
    }
  }
  for(const [i,row] of array(work.flags??[],'work.flags').entries()){
    const path=`work.flags[${i}]`;shape(row,['id','label','initial','grantActions'],path);identity(row,path);
    if(typeof row.initial!=='boolean')fail(`${path}.initial`,'须为 boolean');
    const actions=array(row.grantActions,`${path}.grantActions`);
    actions.forEach((action,j)=>text(action,`${path}.grantActions[${j}]`));
    if(!actions.length||new Set(actions).size!==actions.length)fail(`${path}.grantActions`,'须为非空且无重复的显式动作');
  }
}

function initialDeterministicState(work){
  if(!hasDeterministicState(work))return undefined;
  validateDeterministicDeclarations(work);
  return {gauges:Object.fromEntries((work.gauges??[]).map(row=>[row.id,row.initial])),
    flags:Object.fromEntries((work.flags??[]).map(row=>[row.id,row.initial]))};
}
function assertLedger(work,state){
  if(!record(state)||Object.keys(state).some(key=>!['gauges','flags'].includes(key)))
    throw error('DETERMINISTIC_STATE_INVALID','须使用已提交的确定性账本');
  for(const key of ['gauges','flags']){
    if(!record(state[key]))throw error('DETERMINISTIC_STATE_INVALID',`账本缺少 ${key}`);
    const declarations=work[key]??[];
    if(Object.keys(state[key]).length!==declarations.length||declarations.some(row=>!Object.hasOwn(state[key],row.id)||
      (key==='gauges'?typeof state[key][row.id]!=='number'||!Number.isFinite(state[key][row.id])||state[key][row.id]<row.min||state[key][row.id]>row.max:
        typeof state[key][row.id]!=='boolean')))
      throw error('DETERMINISTIC_STATE_INVALID',`${key} 与作品声明不一致`);
  }
}
function projectDeterministicState(work,state){
  assertLedger(work,state);
  return {gauges:(work.gauges??[]).map(row=>({...row,value:state.gauges[row.id]})),
    derived:(work.derived??[]).map(row=>({id:row.id,label:row.label,
      value:row.thresholds.find(threshold=>Object.hasOwn(threshold,'else')||state.gauges[row.from]<threshold.below).label??row.thresholds.at(-1).else})),
    flags:(work.flags??[]).map(row=>({id:row.id,label:row.label,value:state.flags[row.id]}))};
}
function applyGaugeProposals(work,state,proposals=[]){
  assertLedger(work,state);
  if(!Array.isArray(proposals))throw error('GAUGE_PROPOSAL_INVALID','gaugeProposals 须为数组');
  const next=clone(state),receipts=[];
  for(const proposal of proposals){
    if(!record(proposal)||Object.keys(proposal).some(key=>!['target','source','delta'].includes(key)))
      throw error('GAUGE_PROPOSAL_INVALID','提议只接受 target/source/delta');
    const gauge=(work.gauges??[]).find(row=>row.id===proposal.target);
    const rule=(work.rules??[]).find(row=>row.target===proposal.target&&row.source===proposal.source);
    if(!gauge||!rule)throw error('GAUGE_SOURCE_UNDECLARED','提议目标与来源须由作品显式声明',{target:proposal.target,source:proposal.source});
    if(proposal.delta!==rule.delta)throw error('GAUGE_DELTA_INVALID','提议增量与作品规则不一致',{target:proposal.target,source:proposal.source});
    const before=next.gauges[gauge.id],after=Math.max(gauge.min,Math.min(gauge.max,before+rule.delta));
    next.gauges[gauge.id]=after;
    receipts.push({target:gauge.id,source:rule.source,delta:rule.delta,before,after,appliedDelta:after-before});
  }
  return {state:next,receipts};
}

const grants=new WeakMap();
const binding=work=>JSON.stringify([work.id,work.version,...declarationKeys.map(key=>work[key]??[])]);
function createFlagGrantAuthority(work){
  validateDeterministicDeclarations(work);
  const bound=binding(work),flags=clone(work.flags??[]);
  return Object.freeze({issue({requestId,target,action}){
    if(typeof requestId!=='string'||!requestId.trim()||!flags.find(row=>row.id===target)?.grantActions.includes(action))
      throw error('FLAG_GRANT_INVALID','授权须有明确 requestId、已声明目标及动作');
    const event=Object.freeze({});grants.set(event,{binding:bound,requestId,target,action});return event;
  }});
}
function applyFlagGrantEvents(work,state,events,requestId){
  assertLedger(work,state);
  if(!Array.isArray(events))throw error('FLAG_GRANT_INVALID','授权事件须为数组');
  const next=clone(state),receipts=[];
  for(const event of events){
    const grant=record(event)&&grants.get(event);
    if(!grant||grant.binding!==binding(work)||grant.requestId!==requestId||
      !(work.flags??[]).find(row=>row.id===grant.target)?.grantActions.includes(grant.action))
      throw error('FLAG_GRANT_UNTRUSTED','仅接受本作品、本回合可信宿主的显式授权事件');
    const before=next.flags[grant.target];next.flags[grant.target]=true;
    receipts.push({target:grant.target,action:grant.action,before,after:true});
  }
  return {state:next,receipts};
}
const GAUGE_PROPOSAL_RULE='作品 deterministic 声明是只读硬账。仅初次轻演 narrate 或本轮 adjudicate 可输出 gaugeProposals:[{target,source,delta}]；target/source/delta 必须逐项匹配 rules。不得填写 gauges、derived、flags、deterministic 或 grantEvents；对白不授予标志。主持计划、actor、续演收口与终审不得提议记账。';
function readGaugeProposals(response,{allowed=false}={}){
  const raw=response.text?.trim(),fence=/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/iu.exec(raw??'');
  let value;try{value=JSON.parse(fence?fence[1].trim():raw);}catch{return {response,proposals:[]};}
  if(!record(value))return {response,proposals:[]};
  const layers=[value,...(record(value.outcome)?[value.outcome]:[])];
  if(layers.some(layer=>['gauges','derived','flags','deterministic','grantEvents','deterministicEvents'].some(key=>Object.hasOwn(layer,key))))
    throw error('DETERMINISTIC_MODEL_WRITE','模型不得直接填写账本、派生或授权');
  const proposing=layers.filter(layer=>Object.hasOwn(layer,'gaugeProposals'));
  if(!proposing.length)return {response,proposals:[]};
  if(proposing.length!==1)throw error('GAUGE_PROPOSAL_INVALID','同一候选只接受一处 gaugeProposals');
  if(!allowed)throw error('GAUGE_PROPOSAL_ROLE','此岗位或收口步骤不能提议记账');
  const {gaugeProposals,...rest}=proposing[0];
  if(!Array.isArray(gaugeProposals))throw error('GAUGE_PROPOSAL_INVALID','gaugeProposals 须为数组');
  return {response:{...response,text:JSON.stringify(proposing[0]===value?rest:{...value,outcome:rest})},proposals:gaugeProposals};
}

export {hasDeterministicState,validateDeterministicDeclarations,initialDeterministicState,projectDeterministicState,
  applyGaugeProposals,createFlagGrantAuthority,applyFlagGrantEvents,GAUGE_PROPOSAL_RULE,readGaugeProposals};

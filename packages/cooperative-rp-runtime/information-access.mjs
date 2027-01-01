import { fail, keys } from './protocol.mjs';

export const LOOKUP_PHASE='lookup';

export function lookupOnlyFactIds(work) {
  const declared=new Set(work.informationAccess?.sources.flatMap(row=>row.factIds));
  return new Set(work.facts.filter(fact=>declared.has(fact.id)&&!fact.readerVisible&&!fact.knownBy.length).map(fact=>fact.id));
}

export function validateInformationAccess(work,{fields,array,string,entity,invalid,facts}) {
  if(!Object.hasOwn(work,'informationAccess'))return;
  const policy=work.informationAccess,path='work.informationAccess';
  fields(policy,['devices','channels','sources'],path);
  const known={};
  for(const [group,allowed] of Object.entries({devices:['id','carried','usable'],channels:['id','deviceId','available'],
    sources:['id','name','channelId','factIds','minutes']})){
    known[group]=new Set();
    const rows=array(policy[group],`${path}.${group}`);
    if(!rows.length)invalid(`${path}.${group}`,'至少声明一项');
    for(const [i,row] of rows.entries()){
      const key=`${path}.${group}[${i}]`;
      fields(row,allowed,key);string(row.id,`${key}.id`);
      if(known[group].has(row.id))invalid(`${key}.id`,'编号不得重复');
      known[group].add(row.id);
      if(group==='devices'){
        entity(row.id,'object',`${key}.id`);
        for(const name of ['carried','usable'])if(typeof row[name]!=='boolean')invalid(`${key}.${name}`,'声明本世初始布尔状态');
      }else if(group==='channels'){
        if(!known.devices.has(row.deviceId))invalid(`${key}.deviceId`,'须引用已声明的媒介');
        if(typeof row.available!=='boolean')invalid(`${key}.available`,'声明本世初始布尔状态');
      }else{
        string(row.name,`${key}.name`);
        if(!known.channels.has(row.channelId))invalid(`${key}.channelId`,'须引用已声明的渠道');
        if(!Number.isSafeInteger(row.minutes)||row.minutes<=0)invalid(`${key}.minutes`,'须为正安全整数分钟');
        const factIds=array(row.factIds,`${key}.factIds`);
        if(!factIds.length||new Set(factIds).size!==factIds.length||factIds.some(id=>facts.get(id)?.visibility!=='public'))
          invalid(`${key}.factIds`,'须引用不重复的已声明公开事实');
      }
    }
  }
}

export function initialInformationAccess({devices,channels}) {
  return {devices:Object.fromEntries(devices.map(({id,carried,usable})=>[id,{carried,usable}])),
    channels:Object.fromEntries(channels.map(({id,available})=>[id,available])),receipts:[]};
}

export function carriedUsableDevice(state,deviceId) {
  const device=state.informationAccess.devices[deviceId], physical=state.entities[deviceId];
  // An adopted physical change takes precedence over this package's opening declaration.
  return device?.carried===true&&device.usable===true&&
    (!!device.confirmationSourceId||physical?.condition==='unknown'&&physical.locationId===undefined);
}

function lookupChannel(work,state,source) {
  const {deviceId}=work.informationAccess.channels.find(row=>row.id===source.channelId);
  if(!carriedUsableDevice(state,deviceId))
    return {deviceId,blocked:'还没有确认有随身且可用的查阅媒介'};
  if(state.informationAccess.channels[source.channelId]!==true)return {deviceId,blocked:'这次查阅所需的渠道目前不可用'};
  return {deviceId};
}

export function informationAccessView(work,state) {
  if(!work.informationAccess)return;
  return {sources:work.informationAccess.sources.map(source=>{
    const {id,name,minutes}=source,{deviceId,blocked}=lookupChannel(work,state,source);
    return {id,name,minutes,deviceId,...(blocked?{blocked}:{})};
  })};
}

export const LOOKUP_HOST_RULE='已声明来源走专用查阅：玩家实际选择在场读取 informationAccess.sources 中的资料时，先派 phase:"lookup" 的单人 adjudicate：includePlayerAction:true、proposalTaskIds:[]、playerScope:{kind:"act",quote:"逐字查阅片段"}。来源声明 ID 给裁决选择，不是材料 ID，不填 sourceIds，通常 sourceIds:[]。同义描述可以对应来源；只是问已知内容、讨论查阅、读别的资料时不要派这一阶段。移步、联系、说话另等实际结果。不要用普通 observed 或后台 query 代玩家取得目录。查阅候选在原时钟与危险门单独发表，实际成立才有回执，不产生联络人物或授权。';
export const LOOKUP_RULING_RULE='如果当前 playerScope.quote 选择在场查阅 informationAccess.sources 中的资料，哪怕主持漏填 phase，也必须返回结构化候选：{kind:"ruling",outcome:"查阅候选",rationale:"为何对应原话",lookup:{sourceId:"informationAccess.sources 中的来源ID"},effects:[],stateChanges:[],advanceMinutes:0,completedScheduleIds:[]}。不要用普通 observed 自编屏幕、成功或耗时。0 是输入占位，实际耗时和所见由宿主填。有本地危险且渠道允许，按原危险规则核实际用时行动。所给范围还含移动、联系等另外行动时，先用 coordinate/scope_change 请求拆开。普通 act 不涉及这些来源则照原规则裁；明确派了 lookup 却无真实查阅授权时交 coordinate，不编造授权。';
export const LOOKUP_REVIEW_RULE='查阅声明来源必须有 lookup 候选及实际采用来源。普通裁决里自己写的屏幕、后台资料、地点简介均不证明本轮玩家完成查阅；采用前纠正错派，验读时移除无实际查阅来源的成功陈述。不要删除实际读到的资料。';
export const LOOKUP_DELIVERY_RULE='依 lookupDelivery 的真实来源写这一项。目录描述是读到的资料，不证明此刻营业、人员在岗或已见联系人；不可增加未发生的设备操作、登记门槛、准入、资源或许可。区分眼前所见与目录内容。';
export const LOOKUP_DEVICE_RULING_RULE='只有本次单人 act 实际核清登记查阅媒介的随身、可用状态，才在它的实际 stateChanges 项的 condition、effectIndex 外另给 deviceAccess:{carried:布尔值,usable:布尔值,evidenceQuote:"同项只给玩家的实际观察中的逐字依据"}。两项都要有依据；如手电亮不证明屏幕或公开渠道可用，不能提早补确认。只读观察、旧库存、NPC 转述或普通物理说明都不新增确认。实际携带且可用只服务后续查阅，不写成已经查阅或付款。';
export const LOOKUP_DEVICE_ADOPTION_RULE='逐项核 deviceAccess 的随身、可用两项都有本次原话授权及对应的实际观察逐字依据；有一项不明就不采用该确认。采用须同 plan publish 该 effectIndex，不把设备状态当已查目录或可付款。';

export function validateLookupDeviceChange(change,entityId,work,task,result){
  if(!Object.hasOwn(change,'deviceAccess'))return;
  const {deviceAccess:confirmation}=change, playerId=work.play.playerEntityId;
  const effect=result.effects[change.effectIndex];
  const named=work.informationAccess?.devices.some(row=>row.id===entityId);
  const bad=()=>fail('RULING_INVALID','登记媒介的随身与可用确认须有单人动作和实际观察的逐字依据',
    {kind:'information_device',entityId});
  if(!named||task.phase!==undefined||!lookupTaskEligible(task,playerId)||change.condition===undefined||change.passive===true||
    result.stateChanges.filter(row=>(row.entityId??row.actorId)===entityId).length!==1||
    effect?.channel!=='observed'||!effect.readerVisible||effect.observers.length!==1||effect.observers[0]!==playerId||
    !effect.entityIds.includes(entityId))bad();
  keys(confirmation,['carried','usable','evidenceQuote'],'deviceAccess');
  if(typeof confirmation.carried!=='boolean'||typeof confirmation.usable!=='boolean'||
    typeof confirmation.evidenceQuote!=='string'||!confirmation.evidenceQuote.trim()||!effect.text.includes(confirmation.evidenceQuote))bad();
}

export function applyLookupDeviceChange(state,entityId,confirmation,sourceId){
  const devices=state.informationAccess?.devices;
  if(!devices||!Object.hasOwn(devices,entityId))return;
  const device=devices[entityId];
  if(confirmation){
    device.carried=confirmation.carried;
    device.usable=confirmation.usable;
    device.confirmationSourceId=sourceId;
  }else delete device.confirmationSourceId;
}

export function lookupTaskEligible(task,playerId) {
  return task.includePlayerAction===true&&task.actingEntityIds.length===1&&task.actingEntityIds[0]===playerId&&
    !task.proposalTaskIds.length&&task.playerScope?.kind==='act'&&task.replyAfterDelivery===undefined;
}

export function validateLookupTask(task,playerId) {
  if(!lookupTaskEligible(task,playerId))
    fail('TASK_INVALID','lookup 仅接玩家选择的单段现场查阅',{kind:'information_lookup',taskId:task.id});
}

export function prepareLookup(work,state,task,result,input) {
  if(task.phase!==LOOKUP_PHASE&&result.lookup===undefined)return;
  const invalid=()=>fail('RULING_INVALID','查阅须引用作品公开来源与原玩家选择，不能夹带移动、发言或自定耗时',
    {kind:'information_lookup',taskId:task.id});
  if(![undefined,LOOKUP_PHASE].includes(task.phase)||!lookupTaskEligible(task,work.play.playerEntityId)||
    !work.informationAccess||!result.lookup||task.baseTime!==state.time||
    typeof task.playerScope?.quote!=='string'||!task.playerScope.quote.trim()||!input.text.includes(task.playerScope.quote)||
    result.effects.length||result.stateChanges.length||result.advanceMinutes!==0||result.completedScheduleIds.length||
    ['purchase','consume','transfer','encounter','worldSight','playerDecision'].some(key=>Object.hasOwn(result,key)))invalid();
  keys(result.lookup,['sourceId'],'lookup');
  const source=work.informationAccess.sources.find(row=>row.id===result.lookup.sourceId);
  if(!source)invalid();
  const {deviceId,blocked}=lookupChannel(work,state,source), playerId=work.play.playerEntityId;
  if(blocked&&result.dangerAssessment!==undefined)invalid();
  const factIds=blocked?[]:source.factIds.map(id=>`fact:${id}`);
  result.advanceMinutes=blocked?0:source.minutes;
  result.outcome=blocked?'本次未能查阅':'本次查得公开资料';
  result.effects.push({text:blocked?`你没有查到「${source.name}」：${blocked}。`:
    `你查到「${source.name}」：\n${source.factIds.map(id=>work.facts.find(fact=>fact.id===id).text).join('\n')}`,
  entityIds:[...new Set([playerId,deviceId,state.locationId])],channel:'observed',readerVisible:true,observers:[playerId]});
  return {source,blocked,factIds,locationId:state.locationId};
}

export function checkLookupAdoption(work,state,task,order) {
  if(task.baseTime!==state.time||order.locationId!==state.locationId||lookupChannel(work,state,order.source).blocked!==order.blocked)
    fail('PLAN_INVALID','查阅基点或媒介已改变，不能发表旧候选',{kind:'information_lookup',taskId:task.id});
}

export function recordLookup(state,order,record) {
  if(!order.blocked)state.informationAccess.receipts.push({sourceId:order.source.id,recordId:record.id,time:record.time});
}

export function currentLookupReceipt(work,state,sourceId) {
  const source=work.informationAccess?.sources.find(row=>row.id===sourceId);
  if(!source)return;
  const player=work.play.playerEntityId;
  return state.informationAccess.receipts.findLast(row=>row.sourceId===sourceId&&row.time<=state.time&&
    state.records.some(record=>record.id===row.recordId&&record.time===row.time&&record.kind==='event'&&
      record.readerVisible&&record.knownBy.includes(player)&&source.factIds.every(id=>record.sourceIds.includes(`fact:${id}`))));
}

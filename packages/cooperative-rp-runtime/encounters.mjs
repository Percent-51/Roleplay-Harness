import { copy, fail, keys, object } from './protocol.mjs';
import { softWork } from './soft-hard-state.mjs';
import { currentLookupReceipt } from './information-access.mjs';
import { sceneWork, scenePersonCharacter } from './scene-generation.mjs';

const details=['text','boundary'];
const normalName = name => name.normalize('NFKC').toLowerCase();
const validName = name => typeof name==='string'&&name===name.trim()&&/^[\p{L}\p{M}· -]{1,40}$/u.test(name)&&/\p{L}/u.test(name);
const lookup = (rows,id) => rows.find(row=>row.id===id);
const contactActorId=id=>`contact-${id}`;

// 仅校验字段；来源引用不授知，也不启动选材或补档。
export function validateDossier(value,{path='dossier',fields=keys,string,
  invalid=(where,message)=>fail('MESSAGE_INVALID',`${where}: ${message}`),entity,authored=true}={}){
  string??=(value,where)=>{if(typeof value!=='string'||!value.trim())invalid(where,'须为非空字符串');};
  const rows=(value,where)=>{if(!Array.isArray(value))invalid(where,'须为数组');return value;};
  fields(value,['version','entries'],path);
  if(value.version!==1)invalid(`${path}.version`,'只支持1');
  if(!rows(value.entries,`${path}.entries`).length)invalid(`${path}.entries`,'空档案应省略 dossier');
  const slots=new Set();
  for(const [index,entry] of value.entries.entries()){
    const at=`${path}.entries[${index}]`;
    fields(entry,['dimension','slotId','status','tag','scope','text','use','sources','relatedActorId'],at);
    if(!['ID','A','B','C','D','E','F','H','K','R','V'].includes(entry.dimension))invalid(`${at}.dimension`,'未定义人物维度');
    string(entry.slotId,`${at}.slotId`);string(entry.scope,`${at}.scope`);
    const key=JSON.stringify([entry.dimension,entry.slotId]);
    if(slots.has(key))invalid(`${at}.slotId`,'同一维度的槽不得重复');slots.add(key);
    if(!['established','absent','pending'].includes(entry.status))invalid(`${at}.status`,'须为established/absent/pending');
    if(entry.status==='pending'){if(entry.text!=='')invalid(`${at}.text`,'明确留白的text须为空字符串');}
    else string(entry.text,`${at}.text`);
    if(!['[基线]','[初始]'].includes(entry.tag)||!authored&&entry.tag!=='[初始]')
      invalid(`${at}.tag`,authored?'底本只收[基线]/[初始]':'现场底本只收[初始]，不授世界基线');
    if(!['subject','world'].includes(entry.use))invalid(`${at}.use`,'须为subject/world');
    const sources=new Set();
    if(!rows(entry.sources,`${at}.sources`).length)invalid(`${at}.sources`,'须有制作来源引用');
    for(const [i,source] of entry.sources.entries()){
      const sourcePath=`${at}.sources[${i}]`;fields(source,['kind','ref'],sourcePath);
      if(!['work','element','material'].includes(source.kind))invalid(`${sourcePath}.kind`,'须为work/element/material');
      string(source.ref,`${sourcePath}.ref`);
      const key=JSON.stringify([source.kind,source.ref]);
      if(sources.has(key))invalid(sourcePath,'来源引用不得重复');sources.add(key);
    }
    if(entry.dimension==='R'&&entry.status==='established'&&entry.relatedActorId===undefined)
      invalid(`${at}.relatedActorId`,'已定关系须引用实际人物');
    if(entry.relatedActorId!==undefined){string(entry.relatedActorId,`${at}.relatedActorId`);entity?.(entry.relatedActorId,'person',`${at}.relatedActorId`);}
  }
  return value;
}

function dossierBase(work,state,actorId){
  const authored=(state.work??work).characters.find(row=>row.id===actorId);
  if(authored)return authored.dossier;
  const registered=lookup(state.encounterBook??[],actorId);
  if(registered)return registered.dossier;
  return lookup((state.softNarrative?.entities??[]).filter(row=>row.cycle===(state.lifecycle?.cycle??1)),actorId)?.dossier??
    lookup(state.scene?.people??[],actorId)?.dossier??lookup(work.characters,actorId)?.dossier;
}

// 唯一本人读面：不修改保存态、不带制作来源、不把world条目当本人知识。
export function encounterDossierView(work,state,actorId){
  const entries=dossierBase(work,state,actorId)?.entries??[];
  const legacy=lookup(state.encounterBook??[],actorId)?.dossierD;
  if(legacy&&entries.some(row=>row.dimension==='D'&&row.slotId===legacy.slotId))
    fail('DOSSIER_CONFLICT','同一处事槽不能同时由dossier与旧dossierD维护');
  const view=entries.filter(row=>row.use==='subject').map(({sources,use,...entry})=>copy(entry));
  const old=encounterDevelopmentView(work,state,actorId);
  if(old)view.push(entries.length?{...old,status:legacy.status,tag:'[初始]',scope:legacy.scope}:old);
  return view.length?view:undefined;
}

export function validateEncounters(work,{fields,array,string,entity,invalid}) {
  if(!Object.hasOwn(work,'encounters'))return;
  const p=work.encounters, path='work.encounters';
  fields(p,['minutes','locations','recognition','personality','developmentD','contacts'],path);
  if(!Number.isSafeInteger(p.minutes)||p.minutes<=0)invalid(`${path}.minutes`,'须为正整数分钟');
  const groups = ['locations','recognition','personality'];
  if(Object.hasOwn(p,'developmentD')){
    if(array(p.developmentD,`${path}.developmentD`).length>4)invalid(`${path}.developmentD`,'最多四项处事元素');
    groups.push('developmentD');
  }
  for(const group of groups){
    const seen=new Set();
    if(!array(p[group],`${path}.${group}`).length&&!(group==='locations'&&p.contacts?.length))invalid(`${path}.${group}`,'候选不能为空');
    for(const [i,row] of p[group].entries()){
      const key=`${path}.${group}[${i}]`;
      fields(row,group==='locations'?['id','identity']:['id',...details],key);
      string(row.id,`${key}.id`);
      if(seen.has(row.id))invalid(`${key}.id`,'候选ID不得重复');
      seen.add(row.id);
      if(group==='locations'){
        entity(row.id,'place',`${key}.id`);
        fields(row.identity,['id',...details],`${key}.identity`);
        string(row.identity.id,`${key}.identity.id`);
      }
      for(const field of details)string((row.identity??row)[field],`${key}.${field}`);
    }
  }
  if(Object.hasOwn(p,'contacts')){
    const seen=new Set();
    for(const [i,row] of array(p.contacts,`${path}.contacts`).entries()){
      const key=`${path}.contacts[${i}]`;
      fields(row,['id','name','sourceId','locationId','minutes','identity','roleContext'],key);
      for(const field of ['id','name','sourceId','roleContext'])string(row[field],`${key}.${field}`);
      if(seen.has(row.id)||work.entities.some(entity=>entity.id===contactActorId(row.id)))invalid(`${key}.id`,'岗位 ID 重复或占用既有实体');
      seen.add(row.id);
      if(!work.informationAccess?.sources.some(source=>source.id===row.sourceId))invalid(`${key}.sourceId`,'须引用已声明的可查来源');
      entity(row.locationId,'place',`${key}.locationId`);
      if(!Number.isSafeInteger(row.minutes)||row.minutes<=0)invalid(`${key}.minutes`,'须为正整数分钟');
      fields(row.identity,['id',...details],`${key}.identity`);
      for(const field of ['id',...details])string(row.identity[field],`${key}.identity.${field}`);
    }
  }
}

export const ENCOUNTER_DEVELOPMENT_RULE='只有 dossierDevelopment 存在且这次已收到的直接问答确实需要明确一个处事倾向时，才可在普通 proposal 加 dossierElementId，取 candidates 中一个 ID；不必补，闲聊可省略。此时只回复实际听到的话，不附 attempts，不在对白里念元素、标签和私密侧写，不增身份、技能、知情、资源或关系。';

export function encounterDevelopmentOptions(work,state,actorId,sourceId){
  const row=lookup(state.encounterBook??[],actorId);
  if(!work.encounters?.developmentD||!row||row.dossierD||
    dossierBase(work,state,actorId)?.entries.some(entry=>entry.dimension==='D'&&entry.slotId==='interaction-style'))return;
  return {sourceId,candidates:copy(work.encounters.developmentD)};
}

export function prepareEncounterDevelopment(options,elementId,proposal,playerId){
  const element=lookup(options?.candidates??[],elementId);
  if(!element||proposal.attempts.length||proposal.speech.length!==1||
    proposal.speech[0].recipients.length!==1||proposal.speech[0].recipients[0]!==playerId)
    fail('PROPOSAL_INVALID','补档只可取本次许可元素，并附在无动作尝试且只给玩家的实际答复中；否则省略 dossierElementId');
  return {element,questionSourceId:options.sourceId};
}

export function adoptEncounterDevelopment(state,actorId,{element,questionSourceId},answerSourceId){
  const row=lookup(state.encounterBook,actorId);
  if(row.dossierD)fail('PROPOSAL_INVALID','不能覆盖人物已定处事槽');
  if(row.dossier?.entries.some(entry=>entry.dimension==='D'&&entry.slotId==='interaction-style'))
    fail('PROPOSAL_INVALID','不能覆盖人物已定、否定或明确留白的处事槽');
  row.dossierD={slotId:'interaction-style',status:'established',timeScope:'baseline',scope:'适用情境中的处事倾向',
    text:element.text,use:'subject',sources:[{kind:'element',ref:element.id},
      {kind:'material',ref:questionSourceId},{kind:'material',ref:answerSourceId}]};
}

export function encounterDevelopmentView(work,state,actorId){
  const entry=lookup(state.encounterBook??[],actorId)?.dossierD;
  if(!entry)return;
  const element=lookup(work.encounters.developmentD,entry.sources[0].ref);
  return {dimension:'D',slotId:entry.slotId,text:entry.text,boundary:element.boundary};
}

export function encounterOptions(work,state) {
  const policy=work.encounters, location=lookup(policy?.locations??[],state.locationId);
  const contacts=encounterContactOptions(work,state);
  if(!location&&!contacts.length)return;
  return {locationId:state.locationId,...(location?{minutes:policy.minutes,identity:copy(location.identity),
    recognition:copy(policy.recognition),personality:copy(policy.personality),
    returning:state.encounterBook.filter(row=>!row.contactId&&!row.sceneProfile&&row.locationId===location.id&&row.availableAt<=state.time&&!Object.hasOwn(state.actors,row.id))
      .map(({id,name})=>({id,name}))}:{}),...(contacts.length?{contacts,...(!location?{
      recognition:copy(policy.recognition),personality:copy(policy.personality)}:{})}:{})};
}

export function encounterContactOptions(work,state){
  return (work.encounters?.contacts??[]).filter(row=>row.locationId===state.locationId).map(({id,name,sourceId,minutes})=>{
    const actorId=contactActorId(id), actor=state.actors[actorId], returning=lookup(state.encounterBook,actorId);
    return {id,name,sourceId,minutes,...(actor?{alreadyRegistered:true}:!currentLookupReceipt(work,state,sourceId)?
      {requiresLookup:true}:returning?{returning:{id:actorId,name:returning.name}}:{})};
  });
}

export function encounterContactReceipt(work,state,row){
  if(!row.contactId)return;
  const contact=lookup(work.encounters.contacts,row.contactId);
  return contact?.locationId===state.locationId?currentLookupReceipt(work,state,contact.sourceId):undefined;
}

export function encounterContactRoleContext(work,state,actorId){
  const row=lookup(state.encounterBook??[],actorId);
  if(row?.contactId)return lookup(work.encounters.contacts,row.contactId).roleContext;
}

export const ENCOUNTER_PHASE='encounter';
export const ENCOUNTER_RULING_RULE='仅玩家确实选择当场接触一位许可的普通新人物，才单独给 encounter:{id:"new",name,recognitionId,personalityId}；姓名只登记标签，不等于已经自报。给已登记且本世未出现的同地人物，只能用 returning 下的 encounter:{id}。无确实接触不要生成；已在场的既有人物走原推演。advanceMinutes 按 encounterOptions.minutes；effects/stateChanges/completedScheduleIds 必须空，宿主写接触记录。此步不代人物发言、行动、答应或给物资，也不披露人格元素。';
export const ENCOUNTER_PHASE_RULE='当前任务只做相遇决定，不重裁先前已采用的接近。若现场有明确的普通人目标、玩家确实要接触且接触条件成立，返回 encounter 候选；没有现成人物ID正是这里准备登记的原因，不是拒绝接触的理由，也不要只写“可接触”。若确实不能接触，给原地、零分钟、只含玩家亲见阻碍的 ruling，或用 coordinate 说明要补的前置。是否听到原话留给实际采用之后。';
export const CONTACT_RULING_RULE='要找 encounterOptions.contacts 指定的岗位，须用 phase:"encounter"，禁止用普通 new 绕过。从门口走到台前即使不换地点ID仍是移动，应由另一个普通 act 实际采用；若任务把尚未移动与接触合在一起，交 coordinate/scope_change，不写走过或只删状态沿用走过的文本。requiresLookup 表示本世未实际查到目录；alreadyRegistered 不得再生成，沿该人原有状态和可接触证据处理。未登记名单为空不能证明岗位此刻无人。具备当世回执、玩家已选到同地找人且本次确能当场接触，才给 encounter:{id:"new",contactId,name,recognitionId,personalityId,observation}；有 returning 只给 {id:其ID,contactId,observation}。用该岗位自己的 minutes；其余效果同原相遇留空。observation 只写玩家现场所见的接触依据，不声称已听到台词、获允或取用。仅同地、门外、目录有岗位、开局作息都不证明当前接触。不能接触时按原零分钟所见或 coordinate，不补造人物。';
const ENCOUNTER_HOST_RULE='玩家指明要接触尚无身份的背景人物（也包括坐在原处试着向其开口）：到双方可当场接触时，派一个 phase:"encounter" 的玩家接触裁决，playerScope.kind:"act"，quote 取原话中选择接触的片段；这一阶段要决定是否登记，不只问有没有物理接近条件。不先用 speech 或 replyAfterDelivery，不替玩家换座或找别人代答。确需先做其他玩家已授权的动作时先做那一段，已经实际到位但还没有对象ID时，下一步仍是 encounter，不能跳直接送话。任务的 encounterHandoff.status 为 candidate 时，若仍符合玩家选择，单独提交 publish 中的实际相遇，再安排后续。adopted 时用其中的实际 actorId；只剩发言时，同回合继续以原来实际说出的台词作 speech 裁决，发言本身零分钟。还有已授权的招手、指点等同时动作时，合在一个 act 分别裁动作与台词传递，不把动作说明塞进 speech。两种都先只排裁决，不预排本人回应或正文。核到实际听众后，可同一 plan 发表 told 并派对应本人 react；无法确认听见则只发表有据的观察和发声尝试，不靠换裁决格式再问同一句。接触不等于听到，不把旁白或内心发给本人，不要求玩家重说。已登记且实际在场的目标仍走通常送达与本人接续，不再建档。';

export function validateEncounterTask(task,playerId) {
  if(task.includePlayerAction!==true||task.actingEntityIds.length!==1||task.actingEntityIds[0]!==playerId||
    task.playerScope?.kind!=='act'||task.proposalTaskIds.length||task.replyAfterDelivery!==undefined)
    fail('TASK_INVALID','encounter 只派玩家当前选择的普通相遇，不同时裁发言或其他人物动作');
}

export function validateEncounterFailure(result,playerId) {
  if(result.advanceMinutes||result.stateChanges.length||result.completedScheduleIds.length||result.purchase||result.consume||result.transfer||result.dangerAssessment||
    !result.effects.length||result.effects.some(row=>row.channel!=='observed'||!row.readerVisible||row.observers.length!==1||row.observers[0]!==playerId))
    fail('RULING_INVALID','未接触的 encounter 只交零分钟的玩家当下所见阻碍，不改变世界状态或旁人知情');
}

export function encounterHostRule(work,locationId){
  const ordinary=work.encounters?.locations.some(row=>row.id===locationId);
  const contacts=work.encounters?.contacts?.some(row=>row.locationId===locationId);
  return ordinary||contacts?`\n${ordinary?`普通相遇的接触按作品占 ${work.encounters.minutes} 分钟；不要把接触的时钟成本当成发言时长而撤掉合法相遇。`:''}${contacts?
    '找 encounterContacts 中指定岗位用 phase:"encounter"，核真实同地接触和当世查阅，不用普通路人替岗位。门口到窗口即使地点ID相同也先派普通 act 实际修改站位并发表所见，再核现场相遇。按岗位分钟数，不把目录或到门外当已见。':''}${ENCOUNTER_HOST_RULE}`:'';
}

export function encounterHandoff(task,candidate,state,{applied,published}){
  if(!candidate||task.status!=='resolved')return;
  if(applied.has(task.id)){
    if(published.has(`${task.id}:0`)&&state.actors[candidate.id]?.locationId===candidate.locationId&&state.locationId===candidate.locationId)
      return {status:'adopted',actorId:candidate.id};
    return;
  }
  if(task.baseTime===state.time&&candidate.locationId===state.locationId&&!Object.hasOwn(state.actors,candidate.id))
    return {status:'candidate',locationId:candidate.locationId,minutes:task.result.advanceMinutes,publish:{taskId:task.id,effectIndex:0}};
}

export function prepareEncounter(work,state,task,result) {
  const p=work.encounters, options=encounterOptions(work,state), candidate=result.encounter, player=work.play.playerEntityId;
  const invalid=()=>fail('ENCOUNTER_INVALID','相遇须为玩家已授权、同地且在作品许可内的单独行动');
  if(!object(candidate)||!options||task.baseTime!==state.time||!task.includePlayerAction||task.playerScope?.kind!=='act'||
    task.actingEntityIds.length!==1||task.actingEntityIds[0]!==player||task.proposalTaskIds.length||
    result.effects.length||result.stateChanges.length||result.completedScheduleIds.length||
    result.playerDecision||result.purchase||result.consume||result.worldSight||result.transfer)invalid();
  const isNew=candidate?.id==='new';
  const contact=Object.hasOwn(candidate,'contactId')?lookup(options.contacts??[],candidate.contactId):undefined;
  const keysForCandidate=isNew?['id','name','recognitionId','personalityId']:['id'];
  if(Object.hasOwn(candidate,'contactId')){
    if(!contact||task.phase!==ENCOUNTER_PHASE||contact.alreadyRegistered||contact.requiresLookup||
      typeof candidate.observation!=='string'||!candidate.observation.trim())invalid();
    keysForCandidate.push('contactId','observation');
  }
  keys(candidate,keysForCandidate,'encounter');
  if(result.advanceMinutes!==(contact?.minutes??options.minutes)||!contact&&result.dangerAssessment)invalid();
  if(!isNew){
    if(contact?contact.returning?.id!==candidate.id:!lookup(options.returning??[],candidate.id))invalid();
    return copy(lookup(state.encounterBook,candidate.id));
  }
  if(contact?.returning||!validName(candidate.name)||work.entities.some(row=>normalName(row.name)===normalName(candidate.name))||
    state.encounterBook.some(row=>normalName(row.name)===normalName(candidate.name))||
    !lookup(p.recognition,candidate.recognitionId)||!lookup(p.personality,candidate.personalityId))invalid();
  let ordinal=state.encounterBook.length+1;
  while(lookup(work.entities,`encounter-${ordinal}`)||lookup(state.encounterBook,`encounter-${ordinal}`))ordinal++;
  return {id:contact?contactActorId(contact.id):`encounter-${ordinal}`,name:candidate.name,locationId:options.locationId,availableAt:state.time,
    recognitionId:candidate.recognitionId,personalityId:candidate.personalityId,...(contact?{contactId:contact.id}:{})};
}

function appendCharacter(work,row,current) {
  if(row.sceneProfile){
    work.entities.push({id:row.id,name:row.name,kind:'person'});
    work.characters.push(scenePersonCharacter(row,current??{locationId:row.locationId,
      condition:'刚在本世实际出现；没有本世旧对话、行动或承诺'}));
    return;
  }
  const policy=work.encounters, identity=row.contactId?lookup(policy.contacts,row.contactId).identity:lookup(policy.locations,row.locationId).identity,
    recognition=lookup(policy.recognition,row.recognitionId), personality=lookup(policy.personality,row.personalityId);
  work.entities.push({id:row.id,name:row.name,kind:'person'});
  work.characters.push({id:row.id,profile:[identity,recognition,personality].map(x=>`${x.text} ${x.boundary}`).join('\n'),
    goals:['照自己的安排活动，由本人决定是否接话和继续交往'],knownFactIds:[],
    initialState:{locationId:row.locationId,condition:'刚在本世实际出现；没有已记录的承诺或本世旧交谈'}});
}

export function encounterWork(work,state) {
  // 作者底本留在绑定的state.work；运行目录不把新私有条目交给其他岗位。
  if(work.characters.some(actor=>actor.dossier!==undefined))work={...work,characters:work.characters.map(actor=>{
    const {dossier,...character}=actor;return character;
  })};
  work=sceneWork(work,state);
  work=softWork(work,state);
  if(!state.encounterBook?.length)return work;
  const active={...work,entities:[...work.entities],characters:[...work.characters]};
  for(const row of state.encounterBook)if(Object.hasOwn(state.actors,row.id))appendCharacter(active,row,state.actors[row.id]);
  return active;
}

export function adoptEncounter(work,state,task,row) {
  if(task.baseTime!==state.time||row.locationId!==state.locationId||Object.hasOwn(state.actors,row.id)||
    row.contactId&&!encounterContactReceipt(work,state,row))
    fail('PLAN_INVALID','相遇基点或本世在场条件已改变');
  if(!lookup(state.encounterBook,row.id))state.encounterBook.push(copy(row));
  appendCharacter(work,row);
  const {initialState,goals}=work.characters.at(-1);
  state.actors[row.id]={...initialState,goals:[...goals]};
}

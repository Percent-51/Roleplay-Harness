import { readFile } from 'node:fs/promises';
import { CooperativeError, copy, object } from './protocol.mjs';
import { validateWorldNodes } from './world-nodes.mjs';
import { validatePurchases } from './resource-purchases.mjs';
import { validateSceneDanger } from './scene-danger.mjs';
import { validateRebirth } from './rebirth.mjs';
import { validateEncounters, validateDossier } from './encounters.mjs';
import { validateInformationAccess } from './information-access.mjs';
import { validateVisualUiOverrides } from './visual-ui-projection.mjs';
import { validateDeterministicDeclarations } from './deterministic-gauges.mjs';
import { validateRelations } from './relations.mjs';
import { validateTurnResonance } from './turn-resonance.mjs';
import { workRecallLexicon } from '../memory-service/v2/work-recall.mjs';

function invalid(path,message){throw new CooperativeError('WORK_INVALID',`${path}: ${message}`,{path});}
function fields(value,allowed,path){
  if(!object(value))invalid(path,'须为对象');
  for(const key of Object.keys(value))if(!allowed.includes(key))invalid(`${path}.${key}`,'未定义字段');
}
function string(value,path){if(typeof value!=='string'||!value.trim())invalid(path,'须为非空字符串');return value;}
function array(value,path){if(!Array.isArray(value))invalid(path,'须为数组');return value;}
function refs(value,path){
  array(value,path).forEach((id,index)=>string(id,`${path}[${index}]`));
  if(new Set(value).size!==value.length)invalid(path,'引用不得重复');return value;
}
function integer(value,path){if(!Number.isSafeInteger(value)||value<0)invalid(path,'须为非负安全整数分钟');}

export function validateWork(value){
  fields(value,['formatVersion','id','version','title','play','entities','characters','facts','principles','initial','schedule','narrative','movement','worldNodes','resourcePurchases','sceneDanger','rebirth','encounters','informationAccess','visualUiOverrides','gauges','rules','derived','flags','relations','turnResonance','memoryRecall','crossLife','publicationGuard','promptCache'],'work');
  if(value.formatVersion!==1)invalid('work.formatVersion','只支持1');
  for(const key of ['id','version','title'])string(value[key],`work.${key}`);
  workRecallLexicon(value.id,value.memoryRecall);
  if(value.crossLife!==undefined){
    fields(value.crossLife,['allow'],'work.crossLife');
    const allow=refs(value.crossLife.allow,'work.crossLife.allow');
    if(!allow.length)invalid('work.crossLife.allow','白名单须为非空字符串数组；不启用时省略crossLife');
    allow.forEach((id,index)=>{if(id.includes('*')||/^\/.*\/[a-z]*$/i.test(id))invalid(`work.crossLife.allow[${index}]`,'只接受记忆类别或准确条目ID，不允许通配符或正则');});
  }
  if(!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value.id))invalid('work.id','须为字母数字开头的稳定ID');
  validateDeterministicDeclarations(value);
  validateTurnResonance(value);
  validateRelations(value);
  const work=copy(value);
  fields(work.play,['premise','playerEntityId'],'work.play');
  string(work.play.premise,'work.play.premise');string(work.play.playerEntityId,'work.play.playerEntityId');
  const entities=new Map();
  array(work.entities,'work.entities').forEach((entity,index)=>{
    const path=`work.entities[${index}]`;fields(entity,['id','name','kind'],path);
    string(entity.id,`${path}.id`);string(entity.name,`${path}.name`);
    if(entities.has(entity.id))invalid(`${path}.id`,'重复实体ID');
    if(!['person','place','object'].includes(entity.kind))invalid(`${path}.kind`,'只支持person/place/object');
    entities.set(entity.id,entity);
  });
  const entity=(id,kind,path)=>{if(!entities.has(id)||kind&&entities.get(id).kind!==kind)invalid(path,`引用须为存在的${kind??'实体'}`);};
  entity(work.play.playerEntityId,'person','work.play.playerEntityId');
  const characters=new Map();
  array(work.characters,'work.characters').forEach((actor,index)=>{
    const path=`work.characters[${index}]`;fields(actor,['id','profile','goals','knownFactIds','initialState','initialBeliefs','dossier'],path);
    string(actor.id,`${path}.id`);entity(actor.id,'person',`${path}.id`);
    if(characters.has(actor.id)||actor.id===work.play.playerEntityId)invalid(`${path}.id`,'重复人物或NPC与player重叠');
    string(actor.profile,`${path}.profile`);
    if(Object.hasOwn(actor,'dossier'))validateDossier(actor.dossier,{path:`${path}.dossier`,fields,string,invalid,entity});
    refs(actor.goals,`${path}.goals`);if(!actor.goals.length)invalid(`${path}.goals`,'须有自主目标');
    actor.knownFactIds??=[];refs(actor.knownFactIds,`${path}.knownFactIds`);
    fields(actor.initialState,['locationId','condition'],`${path}.initialState`);
    if(actor.initialState.locationId!==null)entity(actor.initialState.locationId,'place',`${path}.initialState.locationId`);
    string(actor.initialState.condition,`${path}.initialState.condition`);
    characters.set(actor.id,actor);
  });
  if(!characters.size)invalid('work.characters','至少一位NPC');
  const facts=new Map();
  array(work.facts,'work.facts').forEach((fact,index)=>{
    const path=`work.facts[${index}]`;fields(fact,['id','text','entityIds','visibility','knownBy','readerVisible','temporalScope'],path);
    string(fact.id,`${path}.id`);string(fact.text,`${path}.text`);
    if(facts.has(fact.id))invalid(`${path}.id`,'重复事实ID');
    refs(fact.entityIds,`${path}.entityIds`).forEach(id=>entity(id,undefined,`${path}.entityIds`));
    if(!['public','restricted'].includes(fact.visibility))invalid(`${path}.visibility`,'须明确public/restricted');
    fact.knownBy??=[];refs(fact.knownBy,`${path}.knownBy`).forEach(id=>entity(id,'person',`${path}.knownBy`));
    fact.readerVisible??=false;if(typeof fact.readerVisible!=='boolean')invalid(`${path}.readerVisible`,'须为boolean');
    if(Object.hasOwn(fact,'temporalScope')&&fact.temporalScope!=='opening')invalid(`${path}.temporalScope`,'只支持 opening（只描述开场时点）');
    facts.set(fact.id,fact);
  });
  for(const actor of characters.values()){
    for(const id of actor.knownFactIds)if(!facts.has(id)||!facts.get(id).knownBy.includes(actor.id))invalid(`character:${actor.id}.knownFactIds`,'初始知情须与事实knownBy一致');
    for(const fact of facts.values())if(fact.knownBy.includes(actor.id)&&!actor.knownFactIds.includes(fact.id))invalid(`fact:${fact.id}.knownBy`,'NPC初始知情须列于本人knownFactIds');
    const beliefIds=new Set();
    array(actor.initialBeliefs??[],`character:${actor.id}.initialBeliefs`).forEach((belief,index)=>{
      const path=`character:${actor.id}.initialBeliefs[${index}]`;
      fields(belief,['id','text','entityIds','sourceFactIds','stance'],path);
      string(belief.id,`${path}.id`);string(belief.text,`${path}.text`);
      if(beliefIds.has(belief.id))invalid(`${path}.id`,'本人信念ID重复');beliefIds.add(belief.id);
      if(!['believe','doubt'].includes(belief.stance))invalid(`${path}.stance`,'须为believe/doubt');
      refs(belief.entityIds,`${path}.entityIds`).forEach(id=>entity(id,undefined,`${path}.entityIds`));
      refs(belief.sourceFactIds,`${path}.sourceFactIds`);
      if(!belief.sourceFactIds.length||belief.sourceFactIds.some(id=>!actor.knownFactIds.includes(id)))invalid(`${path}.sourceFactIds`,'信念须有本人初始已知事实依据');
    });
  }
  refs(work.principles,'work.principles');if(!work.principles.length)invalid('work.principles','须有开放裁决原则');
  fields(work.initial,['time','locationId','present','summary','visibleEntityIds','playerOpening'],'work.initial');
  integer(work.initial.time,'work.initial.time');entity(work.initial.locationId,'place','work.initial.locationId');
  refs(work.initial.present,'work.initial.present').forEach(id=>{if(!characters.has(id))invalid('work.initial.present','只列本作NPC');});
  if(work.initial.present.some(id=>characters.get(id).initialState.locationId===null))
    invalid('work.initial.present','初始位置未确定的人物不能列为在场');
  string(work.initial.summary,'work.initial.summary');
  if(Object.hasOwn(work.initial,'playerOpening'))string(work.initial.playerOpening,'work.initial.playerOpening');
  work.initial.visibleEntityIds??=[];
  refs(work.initial.visibleEntityIds,'work.initial.visibleEntityIds').forEach(id=>entity(id,undefined,'work.initial.visibleEntityIds'));
  validateWorldNodes(work,{fields,array,string,entity,invalid});
  validatePurchases(work,{fields,array,string,entity,invalid});
  validateSceneDanger(work,{fields,entity,invalid});
  validateRebirth(work,{fields,string,invalid});
  validateInformationAccess(work,{fields,array,string,entity,invalid,facts});
  validateEncounters(work,{fields,array,string,entity,invalid});
  if(Object.hasOwn(work,'movement')){
    const {movement}=work;
    fields(movement,['routes','playerResidence','offscreenJourneys'],'work.movement');
    if(Object.hasOwn(movement,'offscreenJourneys')&&movement.offscreenJourneys!==true)
      invalid('work.movement.offscreenJourneys','仅支持true；不启用时省略');
    if(Object.hasOwn(movement,'playerResidence'))entity(movement.playerResidence,'place','work.movement.playerResidence');
    const edges=new Set();
    for(const [index,route] of array(movement.routes,'work.movement.routes').entries()){
      const path=`work.movement.routes[${index}]`;
      fields(route,['from','to','minutes','access'],path);
      entity(route.from,'place',`${path}.from`);entity(route.to,'place',`${path}.to`);
      if(route.from===route.to)invalid(`${path}.to`,'起点和终点须不同');
      if(!Number.isSafeInteger(route.minutes)||route.minutes<=0)invalid(`${path}.minutes`,'须为正安全整数分钟');
      if(!['public','own_residence'].includes(route.access)||
        (route.access==='own_residence'&&route.to!==movement.playerResidence))invalid(`${path}.access`,'须为public或进入玩家明确自宅的own_residence');
      const edge=JSON.stringify([route.from,route.to]);
      if(edges.has(edge))invalid(path,'有向路线不得重复');edges.add(edge);
    }
  }
  work.schedule??=[];const scheduleIds=new Set();
  array(work.schedule,'work.schedule').forEach((entry,index)=>{
    const path=`work.schedule[${index}]`;fields(entry,['id','at','actorId','intentFactId'],path);
    string(entry.id,`${path}.id`);integer(entry.at,`${path}.at`);
    if(scheduleIds.has(entry.id))invalid(`${path}.id`,'重复日程ID');scheduleIds.add(entry.id);
    if(!characters.has(entry.actorId))invalid(`${path}.actorId`,'须为本作NPC');
    if(!facts.has(entry.intentFactId)||!facts.get(entry.intentFactId).knownBy.includes(entry.actorId))invalid(`${path}.intentFactId`,'日程意向须由本人初始知情事实支持');
  });
  fields(work.narrative,['style','viewpoint'],'work.narrative');string(work.narrative.style,'work.narrative.style');
  if(work.narrative.viewpoint!=='player')invalid('work.narrative.viewpoint','本批只支持player');
  if(work.visualUiOverrides!==undefined)try{validateVisualUiOverrides(work.visualUiOverrides,{deterministic:!!work.gauges?.length,relations:work.relations!==undefined});}catch(error){invalid('work.visualUiOverrides',error.message);}
  return work;
}

export function firstPlayerOpening(work,sceneText=work.initial.summary){
  return work.initial.playerOpening??sceneText;
}

export async function loadWork(path){
  const raw=await readFile(path,'utf8');
  let value;try{value=JSON.parse(raw);}catch(cause){throw new CooperativeError('WORK_JSON_INVALID','作品须为有效JSON',{path},cause);}
  return validateWork(value);
}

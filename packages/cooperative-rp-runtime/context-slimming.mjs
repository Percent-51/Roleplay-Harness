// 显式启用的报文工作集；不删原资料、不改变本人读权或任务调度。
import { copy, fail } from './protocol.mjs';
import { compactHostPacket } from './engine/host-compact-context.mjs';
import { isDeepStrictEqual } from 'node:util';

function singleSourceBodies(payload) {
  const p=copy(payload),replies=(p.queryReplies??[]).flatMap(reply=>reply.result?.items??[]);
  const replyById=new Map(replies.map(row=>[row.id,row]));
  if(p.materials)p.materials=p.materials.filter(row=>!isDeepStrictEqual(replyById.get(row.id),row));
  const full=new Map([...(p.materials??[]),...replies].map(row=>[row.id,row]));
  if(p.sources)p.sources=p.sources.map(row=>isDeepStrictEqual(full.get(row.id),row)?{id:row.id}:row);
  return p;
}

export function validateContextSlimming(value) {
  if(typeof value!=='boolean')fail('CONTEXT_SLIMMING_INVALID','contextSlimming 须为布尔值');
  return value;
}

export function relevantContextActorIds(work,state,input,tasks=[]) {
  const ids=new Set(Object.keys(state.actors).filter(id=>state.actors[id].locationId===state.locationId));
  for(const entity of work.entities)if(entity.kind==='person'&&
    (input.text.includes(entity.name)||input.text.includes(entity.id)))ids.add(entity.id);
  for(const row of input.communications??[])for(const id of row.recipients)ids.add(id);
  for(const task of tasks)if(task.status!=='superseded') {
    if(task.actorId)ids.add(task.actorId);
    for(const id of task.actingEntityIds??[])ids.add(id);
  }
  return ids;
}

export function sceneMemoryCheck(materials) {
  const playerId=materials.work.play.playerEntityId,locationId=materials.state.locationId;
  const rows=materials.state.records.filter(row=>['event','told'].includes(row.kind)&&
    row.entityIds.includes(locationId)&&materials.canRead({role:'narrate'},row)&&
    row.knownBy.includes(playerId));
  if(!rows.length)fail('CONTEXT_SCENE_MEMORY_EMPTY','当前场景相关可读记忆为 0，停止本轮模型发包',
    {locationId,sceneMemoryCount:0});
  return {locationId,sceneMemoryCount:rows.length};
}

export function slimContextPacket(packet,{work,materials,input,requestId,programRule=''}) {
  const check=sceneMemoryCheck(materials);
  if(packet.role!=='host')return {...packet,payload:singleSourceBodies({...packet.payload,contextSelfCheck:check})};
  const relevant=relevantContextActorIds(work,materials.state,input,packet.payload.tasks);
  const original=materials.visible({role:'host'});
  const catalog=new Map(materials.characterCatalog().map(row=>[row.id,row]));
  const p=copy(packet.payload);
  p.work.characters=work.characters.map(actor=>relevant.has(actor.id)
    ?{id:actor.id,profile:actor.profile,goals:copy(actor.goals)}
    :{id:actor.id,...(catalog.get(actor.id)?.profileSourceId?{profileSourceId:catalog.get(actor.id).profileSourceId}:{})});
  delete p.actorSourceIds;
  delete p.narrativeSourceIds;
  p.current=Object.fromEntries(Object.entries(p.current??{}).filter(([id])=>relevant.has(id)||id===work.play.playerEntityId));
  const result=compactHostPacket({...packet,payload:p},{allMaterials:original,requestId,mode:'deep'});
  // 程序声明很小；完整 schema、operation 与 handled 三态不能被短目录替代。
  if(p.workProgram)result.payload.workProgram=p.workProgram;
  result.payload.contextSelfCheck=check;
  result.payload.relevantActorIds=[...relevant].filter(id=>id!==work.play.playerEntityId);
  const profiles=new Map((p.queryReplies??[]).flatMap(reply=>reply.result?.items??[])
    .filter(row=>row.kind==='character_profile').map(row=>[row.entityIds[0],row]));
  result.payload.work.characters=result.payload.work.characters.map(actor=>profiles.has(actor.id)&&profiles.get(actor.id).text===actor.profile
    ?{id:actor.id,goals:actor.goals,profileSourceId:profiles.get(actor.id).id}:actor);
  result.payload=singleSourceBodies(result.payload);
  if(programRule)result.rule+='\n'+programRule;
  return result;
}

import { copy } from './protocol.mjs';

// 只省发送给主持的重复result，不改原任务、trace、材料或采用账本。
export function hostTaskView(task,{applied,published,time,playerEntityId,narrativeSourceIds,retainSupersededRulings=false}) {
  const row=copy(task);
  // 新私有底本只给本人，不随未采用场景候选全量送主持。
  for(const person of row.result?.scene?.people??[])delete person.dossier;
  if(narrativeSourceIds)row.narrativePublishedSourceIds=(task.publishedIds??[]).filter(id=>narrativeSourceIds.has(id));
  const complete=task.kind==='adjudicate'&&applied.has(task.id)&&
    task.result?.effects.every((_,index)=>published.has(`${task.id}:${index}`));
  const retain=retainSupersededRulings===true&&task.kind==='adjudicate'&&task.result?.kind==='ruling'&&!applied.has(task.id);
  if(task.status==='superseded'&&!retain||complete){
    delete row.result;
    delete row.adoptionReview;
    delete row.createdStates;
    row.resultOmittedReason=complete?'adopted_in_materials':'superseded_not_reusable';
  }
  if(task.kind==='adjudicate'&&task.result?.kind==='ruling'){
    row.endsAt=task.baseTime+task.result.advanceMinutes;
    row.advancesPlayerTime=task.includePlayerAction&&task.actingEntityIds.includes(playerEntityId);
    row.withinPlayerWindow=row.advancesPlayerTime||row.endsAt<=time;
  }
  return row;
}

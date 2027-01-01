import {openMemoryService,projectMaterialsToArchive} from '../memory-service/index.mjs';
import {memoryV2ScopeKey} from '../memory-service/v2/scope.mjs';
import {copy,fail} from './protocol.mjs';
import {workRecallLexicon} from '../memory-service/v2/work-recall.mjs';

// 与原档案投影共用稳定ID；关系印象只取本人已经发表的原话，不算模型猜测的好感。
export function projectCooperativeMemoryV2Entries({work,state,scope,relationshipResponses=false}){
  if(state?.work?.id!==work.id||state.work.version!==work.version||scope&&scope.workId!==work.id)
    fail('COOPERATIVE_KNOWLEDGE_BINDING','归档来源须属于当前作品版本');
  const entries=projectMaterialsToArchive({state}),cycle=state.lifecycle?.cycle??1;
  const sceneSource=state.records.filter(row=>row.readerVisible&&row.entityIds.includes(state.locationId)&&['event','state'].includes(row.kind)).at(-1);
  const sceneEntry=sceneSource&&entries.find(row=>row.sourceId===sceneSource.id);
  if(sceneEntry)Object.assign(sceneEntry,{contextRole:'location',entityId:state.locationId});
  const byId=new Map(state.records.map(row=>[row.id,row]));
  for(const row of state.softNarrative?.entities??[]){
    if(row.cycle!==cycle)continue;
    const source=byId.get(row.sourceId);if(!source)fail('COOPERATIVE_KNOWLEDGE_SOURCE','普通登记缺真实提交来源');
    entries.push({id:`soft:${row.cycle}:${row.id}`,kind:'entity_registry',title:row.name,text:row.detail,summary:row.detail,
      sourceId:source.id,originalText:source.text,time:source.time,cycle:row.cycle,knownBy:source.knownBy,revision:source.version,
      ...(['person','place'].includes(row.kind)?{contextRole:row.kind==='person'?'actor':'location',entityId:row.id}:{})});
  }
  if(relationshipResponses)for(const row of state.records.filter(row=>row.kind==='told'&&row.speakerId&&row.speakerId!==work.play.playerEntityId)){
    const name=work.entities.find(entity=>entity.id===row.speakerId)?.name??state.softNarrative?.entities.find(entity=>entity.id===row.speakerId&&entity.cycle===cycle)?.name??row.speakerId;
    const diary=entries.find(entry=>entry.sourceId===row.id);
    entries.push({...diary,id:`relationship:${cycle}:${row.id}`,kind:'relationship_impression',title:`${name}：本人回应`,actorId:row.speakerId});
  }
  return entries.map(row=>({...row,cycleId:row.cycleId??row.cycle,...(scope?{ref:{...copy(scope),sourceId:row.sourceId,revision:row.revision}}:{})}));
}

/** 宿主持有的真实SQLite桥；模型仍只消费原受权工具，不能打开数据库或选scope。 */
export function createCooperativeMemoryV2Bridge({path,scope,work,readState,canDebug=false,assertAccess=()=>{},readFence,prepareArchive,readValidSourceIds}={}){
  memoryV2ScopeKey(scope);
  if(scope.runtimeId!=='cooperative-rp-runtime'||scope.workId!==work?.id||typeof readState!=='function'||typeof assertAccess!=='function'||
    typeof canDebug!=='boolean'||readFence!==undefined&&typeof readFence!=='function'||prepareArchive!==undefined&&typeof prepareArchive!=='function'||
    readValidSourceIds!==undefined&&typeof readValidSourceIds!=='function')
    fail('COOPERATIVE_KNOWLEDGE_BINDING','桥须绑定原作品、完整scope、权威状态读口及宿主权限');
  const identity=Object.freeze(copy(scope)),definition=copy(work);
  const recallLexicon=workRecallLexicon(definition.id,definition.memoryRecall);
  const service=openMemoryService({path});let closed=false;
  const check=()=>{if(closed)fail('COOPERATIVE_KNOWLEDGE_CLOSED','统一记忆桥已关闭');assertAccess();};
  function current(){
    check();const state=readState();
    if(state?.work?.id!==definition.id||state.work.version!==definition.version)fail('COOPERATIVE_KNOWLEDGE_BINDING','读口已离开绑定作品');
    return state;
  }
  const knowledge=Object.freeze({service,scope:identity,
    projectCommitted:state=>{check();return projectCooperativeMemoryV2Entries({work:definition,state,scope:identity,relationshipResponses:true});},
    ...(readFence?{readFence}:{}),...(prepareArchive?{prepareArchive}:{})});
  return Object.freeze({scope:identity,knowledge,
    openArchive({actorId}={}){
      current();
      return service.openArchive({scope:identity,recallLexicon,assertAccess:check,
        ...(definition.crossLife===undefined?{}:{crossLife:definition.crossLife}),readContext:()=>{
        const state=current(),validSourceIds=readValidSourceIds?.();return {playerId:definition.play.playerEntityId,cycle:state.lifecycle?.cycle??1,canDebug,
          ...(validSourceIds===undefined?{}:{validSourceIds}),
          ...(recallLexicon?.entries.length?{recentMessages:state.records.filter(row=>['told','event'].includes(row.kind)
            &&(row.cycleId??row.cycle??state.lifecycle?.cycle??1)===(state.lifecycle?.cycle??1)
            &&(row.knownBy.includes(actorId??definition.play.playerEntityId)||state.acquisitions.some(a=>a.sourceId===row.id&&a.actorId===(actorId??definition.play.playerEntityId))))
            .slice(-6).map(row=>row.text)}:{}),
          ...(actorId?{actorId}:{}),actors:Object.keys(state.actors).map(id=>({id,name:definition.entities.find(row=>row.id===id)?.name??
            state.softNarrative?.entities.find(row=>row.id===id)?.name??id}))};
      }});
    },
    close(){if(closed)return;closed=true;service.close();},
  });
}

import { AsyncLocalStorage } from 'node:async_hooks';
import { createMemoryKnowledgeTools, assembleCurrentMemoryContext } from '../memory-service/index.mjs';
import { createPagedMemoryKnowledgeTools } from '../memory-service/v2/archive.mjs';
import { copy, fail } from './protocol.mjs';
import { projectCooperativeMemoryV2Entries } from './memory-v2-bridge.mjs';
import { workRecallLexicon } from '../memory-service/v2/work-recall.mjs';

// 受信 service 由宿主供入，模型只得到已绑定角色的工具，不得到 openArchive/scope。
export function createCooperativeKnowledge({knowledge,work,instanceId,assertActive,readRequest,readValidSourceIds}) {
  const calls=new AsyncLocalStorage();
  const recallLexicon=workRecallLexicon(work.id,work.memoryRecall);
  if(knowledge&&(knowledge.scope?.runtimeId!=='cooperative-rp-runtime'||knowledge.scope?.workId!==work.id||
    knowledge.scope?.sessionId!==instanceId||typeof knowledge.service?.openArchive!=='function'))
    fail('COOPERATIVE_KNOWLEDGE_BINDING','知识服务须绑定本作品、本实例与真实五维scope');
  const originalSpecs=knowledge?[
    {id:'memory.archive.directory',description:'查看本人当前世受权轻目录',inputSchema:{type:'object',additionalProperties:false,properties:{}}},
    {id:'memory.archive.read',description:'按受权目录ID读取原正文',inputSchema:{type:'object',additionalProperties:false,required:['ids'],properties:{ids:{type:'array',minItems:1,maxItems:24,uniqueItems:true,items:{type:'string'}}}}},
    {id:'memory.archive.search',description:'搜索本人当前世受权档案',inputSchema:{type:'object',additionalProperties:false,required:['query','purpose'],properties:{query:{type:'string'},purpose:{type:'string'}}}},
  ]:[];
  // 原三工具保持原合同；新增工具只读同一受权archive，不改runtime的调用入口。
  const pagedSpecs=knowledge?createPagedMemoryKnowledgeTools({}).map(({id,description,inputSchema})=>({id,description,inputSchema})):[];
  const specs=[...originalSpecs,...pagedSpecs];
  const current=()=>{const binding=calls.getStore();assertActive();if(!binding||binding.tier==='fast')fail('COOPERATIVE_KNOWLEDGE_CALL','档案只能在当前受权标准/深度岗位调用内读取');return binding;};
  const implementations=new Map(specs.map(spec=>[spec.id,async input=>{
    const binding=current();binding.signal?.throwIfAborted();
    const tool=[...createMemoryKnowledgeTools(binding.archive),...createPagedMemoryKnowledgeTools(binding.archive)].find(row=>row.id===spec.id);
    const result=await tool.execute(input,{signal:binding.signal});current();binding.signal?.throwIfAborted();return result;
  }]));
  function archive(materials,receiver,budget) {
    if(!knowledge)return undefined;
    const cycle=materials.state.lifecycle?.cycle??1,owner=readRequest?.();
    return knowledge.service.openArchive({scope:copy(knowledge.scope),recallLexicon,
      ...(work.crossLife===undefined?{}:{crossLife:work.crossLife}),assertAccess:()=>{assertActive();
      if(readRequest&&readRequest()!==owner)fail('COOPERATIVE_KNOWLEDGE_REQUEST','档案读取不属于当前原request');
      if((materials.state.lifecycle?.cycle??1)!==cycle)fail('COOPERATIVE_KNOWLEDGE_CYCLE','当前调用已经跨世');},
      readContext:()=>{const validSourceIds=readValidSourceIds?.(materials.state);return {playerId:work.play.playerEntityId,cycle,
        ...(validSourceIds===undefined?{}:{validSourceIds}),...(receiver.role==='actor'?{actorId:receiver.actorId}:{}),
        ...(recallLexicon?.entries.length?{recentMessages:materials.state.records.filter(row=>['told','event'].includes(row.kind)
          &&(row.cycleId??row.cycle??cycle)===cycle&&materials.canRead(receiver,row)).slice(-6).map(row=>row.text)}:{})};},
      knowledgeBudget:{maxContextBytes:budget.contextBytes,maxDirectoryEntries:Math.max(1,budget.directoryItems),
        maxDirectoryBytes:Math.max(256,budget.directoryBytes)}});
  }
  function projectCommitted(state) {
    return knowledge?.projectCommitted?knowledge.projectCommitted(state):projectCooperativeMemoryV2Entries({work,state});
  }
  function writeCommitted(state,entries,{scope=knowledge.scope,assertAccess:access=assertActive}={}) {
    const writer=knowledge.service.openArchive({scope:copy(scope),...(work.crossLife===undefined?{}:{crossLife:work.crossLife}),
      readContext:()=>({playerId:work.play.playerEntityId,cycle:state.lifecycle?.cycle??1}),assertAccess:access});
    access();return writer.sync(entries);
  }
  function syncCommitted(state) {
    if(!knowledge)return;
    return writeCommitted(state,projectCommitted(state));
  }
  function prepare(materials,receiver,budget) {
    const state=materials.state,actorId=receiver.role==='actor'?receiver.actorId:work.play.playerEntityId;
    const locationId=receiver.role==='actor'?state.actors[actorId]?.locationId??null:state.locationId;
    const canRead=row=>row.knownBy.includes(actorId)||materials.state.acquisitions.some(a=>a.sourceId===row.id&&a.actorId===actorId);
    const presentActorIds=Object.keys(state.actors).filter(id=>id!==work.play.playerEntityId&&state.actors[id].locationId===locationId&&
      (id===actorId||state.records.some(row=>row.entityIds.includes(id)&&canRead(row)))).slice(0,24);
    const bound=archive(materials,receiver,budget);
    const summary=entityId=>{
      const latest=materials.state.records.filter(row=>row.entityIds.includes(entityId)&&['state','setting','event'].includes(row.kind)&&
        (row.kind!=='state'||row.entityIds[0]===entityId)&&
        (!bound||row.id.startsWith(`${materials.prefix}:`))).at(-1);
      return latest&&canRead(latest)?latest:undefined;
    };
    const location=summary(locationId);
    const base=assembleCurrentMemoryContext({location:location?{id:location.id,title:materials.work.entities.find(row=>row.id===locationId)?.name??locationId,text:location.text}:undefined,
      actors:presentActorIds.flatMap(id=>{const row=summary(id);return row?[{id:row.id,title:materials.work.characters.find(actor=>actor.id===id)?.id??id,text:row.text}]:[]})},
      {maxBytes:budget.contextBytes,maxItems:8});
    const scene={locationId,presentActorIds};
    const supply=bound?.currentContext({...scene,coreRuleIds:knowledge?.coreRuleIds??[]});
    // 包含本轮真实已采用现场，既有档案仍使用上游最新/知情滤镜。
    const merged=[...base.items,...(supply?.items??[])].map(row=>({...row,summary:row.text}));
    const currentContext=supply?assembleCurrentMemoryContext({location:merged.find(row=>row.role==='location'),
      actors:merged.filter(row=>row.role==='actor'),coreRules:merged.filter(row=>row.role==='rule'),pinned:merged.filter(row=>row.role==='pinned')},
      {maxBytes:budget.contextBytes,maxItems:8}):base;
    const variableGroups=Object.fromEntries([...new Set([...presentActorIds,...(receiver.role==='actor'?[actorId]:[])])].map(id=>{
      if(receiver.role==='actor'&&id===actorId)return [id,copy(state.actors[id])];
      const row=summary(id);return [id,{locationId,...(row?{sourceId:row.id,text:row.text}:{})}];
    }));
    let directory,callArchive=bound;
    if(bound&&budget.directoryItems) {
      const visibleActorIds=[...new Set([...presentActorIds,actorId])];
      callArchive=Object.freeze({...bound,directoryPage:(input,options)=>bound.directoryPage(input,{...options,presentActorIds:visibleActorIds})});
      directory=callArchive.directoryPage({});
    }
    return {archive:callArchive,payload:{scene,currentContext,variableGroups,...(directory?{directory}:{}),
      ...(bound&&budget.directoryItems?{tools:specs.map(row=>row.id)}:{})}};
  }
  return {specs,implementations,syncCommitted,projectCommitted,writeCommitted,prepare,withCall:(binding,callback)=>calls.run(binding,callback)};
}

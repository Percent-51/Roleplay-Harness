import { modelMessage } from './model-message.mjs';
import { LIVING_TIER_FLOW } from './reasoning.mjs';
import { encounterDossierView } from './encounters.mjs';
import { livingPrefixLayout } from '../prompt-cache/living-layout.mjs';
import { recallSupply } from './recall-supply.mjs';

const serialize=rows=>rows.map(row=>JSON.stringify(row)+'\n').join('');
export function commonPrefixBytes(left,right) {
  let end=0;while(end<Math.min(left.length,right.length)&&left[end]===right[end])end++;
  const last=left.charCodeAt(end-1);
  if((end<left.length||end<right.length)&&last>=0xd800&&last<=0xdbff)end--;
  return Buffer.byteLength(left.slice(0,end),'utf8');
}
export function measureCachePrefixStability(previous,current) {
  const before=serialize([{role:'system',content:previous.definition},...previous.messages]);
  const after=serialize([{role:'system',content:current.definition},...current.messages]);
  const staticBefore=serialize([{role:'system',content:previous.definition},...previous.messages.slice(0,-1)]);
  const staticAfter=serialize([{role:'system',content:current.definition},...current.messages.slice(0,-1)]);
  const prefixBytes=commonPrefixBytes(staticBefore,staticAfter),staticBytes=Buffer.byteLength(staticBefore);
  const requestPrefixBytes=commonPrefixBytes(before,after),requestBytes=Buffer.byteLength(before);
  return {prefixBytes,staticBytes,staticRatio:staticBytes?prefixBytes/staticBytes:1,
    requestPrefixBytes,requestBytes,requestRatio:requestBytes?requestPrefixBytes/requestBytes:1};
}

// 输入是原已提交 state，不读取草稿或档案隐藏最新值。每个接收者有独立前缀。
export function createCachePrefix({work,state,contextSlimming=false,promptCache,readContextSlimming}) {
  const cycle=state.lifecycle?.cycle??1;
  return (role,payload,rule)=>{
    const bounded=payload.flowVersion===LIVING_TIER_FLOW;
    const actorId=role==='actor'?payload.actor?.id:work.play.playerEntityId;
    let history=state.records.filter(row=>(row.cycle??cycle)===cycle&&
      (role==='actor'?(row.knownBy.includes(actorId)||state.acquisitions.some(a=>a.sourceId===row.id&&a.actorId===actorId)):
        row.readerVisible===true));
    const base=role==='actor'?{actor:{id:actorId,profile:work.characters.find(row=>row.id===actorId)?.profile}}:
      {world:{id:work.id,version:work.version,title:work.title,premise:work.play.premise},
        principles:bounded?work.principles:work.principles.slice(0,3),presentation:work.narrative};
    if(role==='actor'&&!bounded){
      const dossier=encounterDossierView(work,state,actorId);
      // 已在动态本人包完整供给时不双发；新采用条目不能倒灌提交态前缀。
      if(dossier?.some(entry=>Object.hasOwn(entry,'status'))&&
        JSON.stringify(dossier)!==JSON.stringify(payload.actor?.dossier))base.actor.dossier=dossier;
    }
    if(bounded) {
      const recall=recallSupply({role,payload,records:history,entities:work.entities});
      if(recall)payload={...payload,recall};
    }
    if(readContextSlimming?readContextSlimming():contextSlimming) {
      const supplied=new Map([...(payload.materials??[]),...(payload.queryReplies??[]).flatMap(row=>row.result?.items??[])].map(row=>[row.id,row.text]));
      history=history.filter(row=>supplied.get(row.id)!==row.text);
      if(role==='actor'&&base.actor.profile===payload.actor?.profile)delete base.actor.profile;
    }
    const request={definition:rule+'\n静态世界基座：'+JSON.stringify(base),messages:[
      ...(bounded?[]:history.map(row=>({role:'user',content:JSON.stringify({committedRecord:{id:row.id,kind:row.kind,text:row.text,time:row.time}})}))),
      {role:'user',content:modelMessage(role,payload)}]};
    return livingPrefixLayout(request,{work,rule,base,promptCache});
  };
}

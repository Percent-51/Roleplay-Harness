import { searchHistory } from './material-retrieval.mjs';
import { TURN_TIERS } from './reasoning.mjs';

const NOTICE='按本轮问题找回的已提交原资料；以原时点、类型、说话者和knownBy为准，旧事件不是现态，玩家私记不等于NPC知情。';

// records 已由 prefix 按原读权/Cycle 过滤；本层不查询隐藏档案、不写知情。
export function recallSupply({role,payload,records,entities}) {
  const question=role==='actor'?(payload.received??[]).map(row=>row.text).join('\n'):payload.input?.text;
  if(!question?.trim())return undefined;
  const supplied=new Map([
    ...(payload.history??[]),...(payload.settings??[]),...(payload.materials??[]),
    ...(payload.actor?.materials??[]),...(payload.queryReplies??[]).flatMap(row=>row.result?.items??[]),
    ...(payload.knowledge?.currentContext?.items??[]),
  ].map(row=>[row.id,row.text]));
  const candidates=records.filter(row=>supplied.get(row.id)!==row.text);
  const byId=new Map(records.map(row=>[row.id,row]));
  const budget=TURN_TIERS[payload.tier??'standard'];
  const result=searchHistory({records:candidates,entities,question,topK:8,maxBytes:budget.contextBytes,
    project:row=>({id:row.id,kind:row.kind,text:row.text,time:row.time,entityIds:row.entityIds,
      sourceIds:row.sourceIds.filter(id=>byId.has(id)),
      knownBy:role==='actor'?[payload.actor.id]:row.knownBy,
      ...(row.temporalScope?{temporalScope:row.temporalScope}:{}),
      ...(row.activityWindow?{activityWindow:row.activityWindow}:{}),
      ...(row.speakerId?{speakerId:row.speakerId}:{})})});
  if(!result.candidateIds.length)return undefined;
  const omittedCount=result.candidateIds.length-result.items.length;
  return {items:result.items,bytes:Buffer.byteLength(JSON.stringify(result.items),'utf8'),
    maxBytes:budget.contextBytes,candidateCount:result.candidateIds.length,
    omittedCount,reason:result.reason??(omittedCount?(result.items.length===8?'item_limit':'byte_budget'):null),notice:NOTICE};
}

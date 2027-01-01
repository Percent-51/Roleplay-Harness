export const OBSERVATION_BASIS_RULE = 'observationBasis是状态入账所连的同一条实际观察，不是第二份独立证据；快照也可能保留未在这次查验的字段。conditionStateId只引用同值快照；若未随当前材料附上，沿原 query 按该 ID 查。先读观察原文、观察者和时点：从一个位置没看见或听不清，只支持该处所见/所闻，不证明物件故障、停止运行或需要维修。确切物理结论须另有直接查验或实际后果支持；没有则照实交付有限观察、不据此派维修。已有直接依据照常使用。';

// Only the actual model packet changes. Scheduling still uses the canonical current entity snapshot.
export function linkModelEntityConditions(packet, reviewReadableMaterials) {
  const direct=packet.materials??[];
  const other=[...(packet.sources??[]),...(packet.actor?.materials??[]),...(packet.queryReplies??[]).flatMap(reply=>reply.result?.items??[])];
  const latest=new Map();
  for(const row of reviewReadableMaterials??direct)if(row.kind==='state'&&row.entityIds.length===1)latest.set(row.entityIds[0],row);
  let linked=false;
  for(const [entityId, state] of Object.entries(packet.entityStates??{})) {
    const row=latest.get(entityId);
    if(!row?.observationBasis||state.condition===undefined||
      row.text!==`${entityId}：${JSON.stringify({locationId:state.locationId,condition:state.condition})}`)continue;
    const {condition,...location}=state;
    packet.entityStates[entityId]={...location,conditionStateId:row.id};
    linked=true;
  }
  return linked||[...direct,...other].some(row=>row.observationBasis!==undefined);
}

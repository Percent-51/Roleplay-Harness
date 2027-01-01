import { copy, fail, keys, text } from './protocol.mjs';

// 已成立的对话接触只是送达依据，不是其中话语的事实/行动证明。
export function directSpeechTargets(materials) {
  const {state,work}=materials,playerId=work.play.playerEntityId;
  return work.characters.flatMap(({id:actorId})=>{
    const location=state.actors[playerId]?.locationId;
    if(!location||state.actors[actorId]?.locationId!==location)return [];
    const source=state.records.findLast(row=>row.kind==='told'&&row.time===state.time&&
      [playerId,actorId].includes(row.speakerId)&&
      materials.canRead({role:'actor',actorId},row)&&materials.canRead({role:'actor',actorId:playerId},row)&&
      !state.records.some(later=>later.version>row.version&&['event','state'].includes(later.kind)&&
        [...later.entityIds,...later.knownBy].some(id=>id===playerId||id===actorId)));
    return source?[{actorId,contactSourceId:source.id}]:[];
  });
}

export function preflightPlayerSpeech(plan,{materials,input,delivered,tasks}) {
  if(plan.convey===undefined)return [];
  const bad=(message,details)=>fail('PLAYER_SPEECH_INVALID',message,details);
  try{
    keys(plan.convey,['quote','recipients'],'convey');text(plan.convey.quote,'convey.quote');
    if(plan.convey.quote!==input.text)bad('convey.quote须是完整逐字input.text，不生成或截取玩家新话');
    if(plan.finish!==undefined)bad('convey不能与finish同plan');
    const rows=plan.convey.recipients;
    if(!Array.isArray(rows)||!rows.length)bad('convey.recipients须列明确近旁收件人');
    const targets=directSpeechTargets(materials),seen=new Set(),playerId=materials.work.play.playerEntityId;
    for(const row of rows){
      keys(row,['actorId','contactSourceId'],'convey.recipient');text(row.actorId,'convey.actorId');text(row.contactSourceId,'convey.contactSourceId');
      if(seen.has(row.actorId)||delivered.has(row.actorId)||input.communications.some(speech=>speech.text===input.text&&speech.recipients.includes(row.actorId)))
        bad('本request不能向同一人物重复传递完整原话',{actorId:row.actorId});
      seen.add(row.actorId);
      if(!targets.some(target=>target.actorId===row.actorId&&target.contactSourceId===row.contactSourceId))
        bad('没有当前有效近旁对话来源，沿原裁决确认传递',{actorId:row.actorId});
      // 不在本plan先改变物理接触，再借旧来源传话；原publish顺序与时间门不变。
      for(const publication of plan.publish){
        const task=tasks.get(publication.taskId);
        if(task?.kind!=='adjudicate'||!task.result)continue;
        const effect=task.result.effects[publication.effectIndex];
        if(task.result.advanceMinutes>0||task.result.stateChanges.some(change=>[playerId,row.actorId].includes(change.entityId))||
          effect&&effect.channel!=='told'&&[...effect.entityIds,...effect.observers].some(id=>[playerId,row.actorId].includes(id)))
          bad('涉及接触双方的物理发表与convey须分步，不能借变化前来源送达',{actorId:row.actorId});
      }
    }
    return copy(rows);
  }catch(error){
    if(error.code==='PLAYER_SPEECH_INVALID')throw error;
    if(error.code==='MESSAGE_INVALID')bad(error.message,error.details);
    throw error;
  }
}

export function preflightGroundedSpeech(value) {
  if (value?.kind === 'ask_nearby' || value?.convey !== undefined) {
    fail('PLAYER_SPEECH_INVALID', '自然输入不能由主持直接送达；明确发言已送达，其他发言须有实际裁决',
      { kind: 'ungrounded_player_speech' });
  }
}

export const GROUNDED_PLAYER_SPEECH_RULE='明确communications已按接收者实际送达，直接让本人反应，不再裁听见。普通input.text不是已说台词：先区分向系统问当前方位、办法或已有知识，与玩家确实开口问人；问号和不指名都不能单独判定。仅需根据已知资料回答就安排正文及验读，不排发言裁决；需要当前观察仍按原行动核查，不猜未知事实。确有当场问话才用零分钟speech；动作和问话同句时各有实际结果，不能把动作整句当台词。只把实际送达的原话给听众，未送达不让人物反应。';

export const PLAYER_SPEECH_RULE='directSpeechTargets列有准确既有近旁对话来源的本人。原input.text含要对其说的话时，可用plan.convey:{quote:完整逐字input.text,recipients:[{actorId,contactSourceId}]}送达原话，并同plan建本人react；不再裁一次“听见了”。只送原文，零耗时、不完成原话动作或代本人答应。不是全部在场人都已听见，不自动给所有人。每request同本人只送一次，显式communications已送的同句不重复；不能与finish或改变双方接触的物理发表同plan。无有效来源、移动或陌生渠道仍沿原裁决。';

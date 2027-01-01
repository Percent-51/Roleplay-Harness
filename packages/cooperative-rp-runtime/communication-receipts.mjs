// Typed receipts stay in the original event ledger. They never grant recipient knowledge.
import { copy, fail, ids, keys, text } from './protocol.mjs';
const invalid = (reason, details={}) => fail('COMMUNICATION_INVALID', '通信回执须核同条原文、两端、已发表来源与真实行动', {kind:'communication',reason,...details});
export function validateCommunicationShape(effect) {
  if (effect.communication === undefined) return;
  const row=effect.communication;
  keys(row,['phase','speakerId','recipientId','text','sourceIds','previousSourceId'],'effect.communication');
  if(effect.channel!=='observed'||effect.speakerId!==undefined||!['sent','device-delivered'].includes(row.phase)) invalid('phase');
  for(const key of ['speakerId','recipientId','text'])text(row[key],'communication.'+key);
  if(row.speakerId===row.recipientId||!ids(row.sourceIds,'communication.sourceIds').length)invalid('endpoints_or_source');
  if(row.phase==='device-delivered')text(row.previousSourceId,'communication.previousSourceId');
  else if(row.previousSourceId!==undefined)invalid('sent_previous_source');
}
const sameRoute=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id));
function checkSourceCycles(ids,records) {
  const byId=new Map(records.map(row=>[row.id,row])),active=new Set(),done=new Set();
  const visit=id=>{if(active.has(id))invalid('source_cycle',{sourceId:id});if(done.has(id))return;
    active.add(id);for(const prior of byId.get(id)?.sourceIds??[])visit(prior);active.delete(id);done.add(id);};
  for(const id of ids)visit(id);
}
function requireRoute(row,effect,{work,materials,task,payload}) {
  checkSourceCycles(row.sourceIds,materials.state.records);
  const parties=[row.speakerId,row.recipientId];
  if(!parties.every(id=>work.entities.some(entity=>entity.id===id&&entity.kind==='person'))||
    !parties.every(id=>effect.entityIds.includes(id)))invalid('endpoints');
  const permitted=new Set([...(task.sourceIds??[]),...(payload.materials??[]).map(item=>item.id)]);
  const records=row.sourceIds.map(id=>{
    if(!permitted.has(id))invalid('task_source',{sourceId:id});
    const record=materials.state.records.find(item=>item.id===id);
    if(!record||!['setting','event','state'].includes(record.kind)||!materials.canRead({role:'actor',actorId:row.speakerId},record))invalid('source_unavailable',{sourceId:id});
    return record;
  });
  if(!records.some(record=>parties.every(id=>record.entityIds.includes(id))&&record.entityIds.some(id=>
    work.entities.some(entity=>entity.id===id&&entity.kind==='object')&&effect.entityIds.includes(id))))invalid('route');
}
function priorSent(id,{materials,task,payload}) {
  checkSourceCycles([id],materials.state.records);
  const record=materials.state.records.find(row=>row.id===id);
  const permitted=new Set([...(task.sourceIds??[]),...(payload.materials??[]).map(row=>row.id)]);
  if(!permitted.has(id)||record?.kind!=='event'||record.communication?.phase!=='sent'||
    record.sourceIds?.[0]===undefined||!materials.canRead({role:'adjudicate'},record))invalid('sent_unpublished',{sourceId:id});
  return record;
}
function quoted(textValue,quote){
  if(quote.includes(JSON.stringify(textValue)))return true;
  return [['「','」'],['『','』'],['“','”']].some(([left,right])=>quote.includes(left+textValue+right));
}
function checkSent(row,effect,ctx) {
  const {task,input,work,payload}=ctx,player=work.play.playerEntityId;
  if(!task.actingEntityIds.includes(row.speakerId)||!effect.observers.includes(row.speakerId))invalid('sender_not_acting');
  if(row.speakerId===player){
    const scope=task.playerScope,recipient=work.entities.find(entity=>entity.id===row.recipientId);
    if(!task.includePlayerAction||scope?.kind!=='act'||task.phase==='observe_now'||
      !input.text.includes(scope.quote)||!quoted(row.text,scope.quote)||
      ![recipient.id,recipient.name].some(value=>scope.quote.includes(value))||
      input.communications?.some(value=>value.text===row.text&&value.recipients.includes(row.recipientId)))invalid('player_scope');
    if(!effect.readerVisible)invalid('sender_visibility');
  }else{
    const proposal=payload.proposals.find(value=>value.actorId===row.speakerId);
    const routeObjects=effect.entityIds.filter(id=>work.entities.some(entity=>entity.id===id&&entity.kind==='object'));
    if(!proposal?.speech.some(speech=>speech.text===row.text&&speech.recipients.includes(row.recipientId))||
      !proposal.attempts?.some(attempt=>attempt.targetIds.some(id=>id===row.recipientId||routeObjects.includes(id))))
      fail('NPC_SPEECH_UNPROPOSED','通信metadata不能创造NPC自己的台词、受众或传递尝试');
    if(payload.publishedSpeechTaskIds?.some(id=>ctx.tasks.get(id)?.actorId===row.speakerId))invalid('speech_already_published');
  }
}
export function validateRulingCommunications(result,ctx) {
  for(const effect of result.effects){
    const row=effect.communication;
    if(row){
      validateCommunicationShape(effect);requireRoute(row,effect,ctx);
      if(row.phase==='sent')checkSent(row,effect,ctx);
      else{
        const sent=priorSent(row.previousSourceId,ctx),prior=sent.communication;
        if(!['speakerId','recipientId','text'].every(key=>row[key]===prior[key])||!sameRoute(row.sourceIds,prior.sourceIds))invalid('receipt_mismatch');
        if(!effect.observers.includes(row.speakerId)||!ctx.materials.canRead({role:'actor',actorId:row.speakerId},sent))invalid('receipt_observer');
      }
    }
    if(effect.delivery?.sentSourceId!==undefined){
      const sent=priorSent(effect.delivery.sentSourceId,ctx),prior=sent.communication;
      if(effect.channel!=='told'||effect.speakerId!==prior.speakerId||effect.text!==prior.text||
        !effect.observers.includes(prior.recipientId)||effect.observers.some(id=>id!==prior.recipientId&&id!==prior.speakerId)||
        !sameRoute(effect.delivery.sourceIds,prior.sourceIds))invalid('informed_mismatch');
      const delivered=result.effects[effect.delivery.effectIndex];
      if(delivered?.channel!=='observed'||![prior.speakerId,prior.recipientId].every(id=>
        delivered.entityIds.includes(id)&&delivered.observers.includes(id)))invalid('informed_observers');
    }
  }
}
export function communicationSourceView(task,payload,materials){
  const permitted=new Set([...(task.sourceIds??[]),...(payload.materials??[]).map(row=>row.id)]);
  return materials.state.records.filter(row=>permitted.has(row.id)&&row.communication&&materials.canRead({role:'adjudicate'},row))
    .map(row=>({sourceId:row.id,communication:copy(row.communication)}));
}
export function communicationPublication(effect){
  return { sourceIds:effect.communication?[...effect.communication.sourceIds,...(effect.communication.previousSourceId?[effect.communication.previousSourceId]:[])]:effect.delivery?.sentSourceId?[effect.delivery.sentSourceId]:[],
    fields:{...(effect.communication?{communication:copy(effect.communication)}:{}),
      ...(effect.delivery?.sentSourceId?{communicationSourceId:effect.delivery.sentSourceId}:{})} };
}
export const COMMUNICATION_THREE_STATE_RULE='通信三态分账：本人真发送用channel:observed的可选communication:{phase:"sent",speakerId,recipientId,text,sourceIds}，text逐字取本轮玩家合法act引语或NPC本人当前speech，sourceIds列本任务已供且发送者可读、涉及两端与通路物件的setting/event/state。entityIds含两端与通路物件，observers仅实际观察者，必须含发送者；玩家实际已发应readerVisible:true。不把recipient暗加observers，不为状态强置可见。设备确认另用phase:"device-delivered"并previousSourceId引用已发表sent，两端/原文/route与同sent完全一致；设备缓存不授收件人知情、不派回复。先发表sent，主持从原tasks结果、publishedIds和已可读event来源选择同条真实sourceId；后继裁决payload.communicationSources供该任务已准原回执metadata，不能把任务别名当已发表sent。本人真实获知才沿原双方observed+told.delivery链，delivery增加可选sentSourceId指已发表同sent，sourceIds仍准确原通路。三态在发送者界面合一泡；device/informed不是第二次发送。没有typed字段的旧观察/旧told保原义。unknown、失败、仅尝试或尚无原文证据不标sent；不能从正文补消息，不改NPC台词/意愿。';

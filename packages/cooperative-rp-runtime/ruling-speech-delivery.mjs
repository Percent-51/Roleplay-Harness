import { fail, ids, keys, text } from './protocol.mjs';
import { COMMUNICATION_THREE_STATE_RULE } from './communication-receipts.mjs';

export const CHANNEL_SEND_HOST_RULE=COMMUNICATION_THREE_STATE_RULE+'\n'+"通过手机、终端、信件或对讲等媒介发送是渠道行动，即使双方同地也不是当面说话。只按玩家实际指定的收件人、原文和可读的既有通路组织任务，sourceIds列准确联系方式或通路来源；缺实际依据先query，不从名字补联系方式。先裁发送与真实传递，不把收件人回复当发送的前置、不派未经实际送达的回应。玩家可读自己实际已发原文，合法玩家told应readerVisible:true；传递observed的readerVisible按玩家实际可见、observers按本人实际知情核，不为气泡补人。仅收件端缓存不等于收件人本人已感知；只有真实双方已感知传递和原文，才沿双端observed再told链交付，不把未读或尚未感知说成双方知情。未使用typed回执的旧候选只有玩家observed却称本人已知时，沿原supersede核真实双方传递与told链；使用typed sent/device时按三态分账，不要求收件人已读才承认真实发送。真实不可达或未送达就交付实际失败或待证实，不让正文把尝试改成功，也不代收件人阅读、回复、接受或承诺。";

export const RULING_SPEECH_DELIVERY_RULE=COMMUNICATION_THREE_STATE_RULE+'\n'+'同一裁决跨阶段说话时，双方移动的stateChanges.effectIndex须指实际所在阶段；先有到达再告知，离开后的回应不借刚才的接触。异地真正送达才给told.delivery:{effectIndex,sourceIds}：effectIndex指更早的observed实际传递后果，涉及说者和收者；sourceIds引用已有通路的设定/事件/状态。NPC须本人具体传递attempt；没通路不写已听见。通过手机、终端、信件或对讲等媒介发送，即使双方同地也须保媒介传递，不降为当面话或只有玩家observed。按当前任务sourceIds及实际可读通路核发送：确实送达才给更早的observed实际传递后果，entityIds含发送者、接收者和通路物件，observers只列本人实际已感知该传递的双方，不把设备缓存冒作本人观察；玩家实际看见的传递observed应readerVisible:true。再单列channel:told、speakerId为真实发送者、text逐字保发送原文、observers为实际已获知原文的接收者，玩家自己实际已发原文readerVisible:true，玩家天然知道本人发言，无须加入接收者observers。delivery:{effectIndex,sourceIds}指该更早后果及准确已有通路来源。本人实际发送已确认时可typed sent；同sent设备确认可typed device-delivered，本人尚未感知不伪填双方observers或told。主持先发表传递再told。只有玩家看到发出提示不能证明收件端收到；未送达只给真实尝试/失败/待证实，不创told。送达不等于本人已阅读、回复、同意或承诺，不新增其状态或台词。缺职责内资料用原query；确缺前置用原coordinate，不从正文补消息或通路。';
export const RULING_SPEAKER_RULE='每项 channel:"told" 必填 speakerId（实际说话的人物 ID）；observers 只列实际听众。NPC 发言若需要作为本次传递后果，text 逐字取本人当前未发表的 speech，不加「某某说」前缀；查看结果仍是 observed，不冒作已向别人报告。repair.details.kind 为 ruling_speaker 时只核所指 effectIndex 的说话人和原句，不重抽其余有据后果或耗时。无法证实来源、听众或送达就不写 told，不改标 observed 来发布同一段台词。';

export function validateSpeechDeliveryShape(effect) {
  if(effect.delivery===undefined)return;
  keys(effect.delivery,['effectIndex','sourceIds','sentSourceId'],'effect.delivery');
  if(effect.delivery.sentSourceId!==undefined)text(effect.delivery.sentSourceId,'effect.delivery.sentSourceId');
  if(effect.channel!=='told'||!Number.isSafeInteger(effect.delivery.effectIndex)||effect.delivery.effectIndex<0||
    !ids(effect.delivery.sourceIds,'effect.delivery.sourceIds').length)
    fail('RULING_INVALID','异地送达须标正式told、实际传递后果索引及已有通路依据');
}

function missingPublishedContact(parties,moves,seen) {
  return [...parties].flatMap(id=>{
    const move=moves.get(id);
    return move&&!seen.has(`${move.taskId}:${move.effectIndex}`)?[move]:[];
  });
}

// 起点在第一次实际采用时锁定。之后只按实际发表的观察更新接触，不能用世界终点倒算。
export function preflightRulingDeliveries(plan,{tasks,actors,applied,published,bases,findSource,playerId,reviewed=new Set()}) {
  const seen=new Set(published), projected=new Set(applied), origins=new Map(bases);
  const locations=new Map(Object.entries(actors).map(([id,state])=>[id,state.locationId]));
  const movesOf=task=>task.result.stateChanges.filter(change=>change.locationId!==undefined&&locations.has(change.entityId));
  const lastMove=new Map();
  const movesByPublication=new Map(), actualMoves=new Map();
  const trackMoves=(task,changes)=>{
    for(const {entityId,effectIndex,locationId} of changes){
      if(effectIndex===undefined)lastMove.delete(entityId);
      else{
        lastMove.set(entityId,{taskId:task.id,effectIndex});
        const key=`${task.id}:${effectIndex}`;
        if(!movesByPublication.has(key))movesByPublication.set(key,[]);
        movesByPublication.get(key).push({entityId,locationId,taskId:task.id,effectIndex});
      }
    }
  };
  let order=0;
  const observeMoves=key=>{
    const movements=movesByPublication.get(key);
    if(!movements)return;
    order++;
    for(const {entityId,...move} of movements)actualMoves.set(entityId,{...move,order});
  };
  for(const id of applied)trackMoves(tasks.get(id),movesOf(tasks.get(id)));
  for(const key of seen)observeMoves(key);
  for(const row of plan.publish){
    const task=tasks.get(row.taskId);
    if(task?.kind==='actor'&&(task.status==='resolved'||reviewed.has(task.id))){
      const recipients=new Set(task.result.speech.flatMap(speech=>speech.recipients).filter(id=>id!==task.actorId));
      if(recipients.size){
        const missingContact=missingPublishedContact([task.actorId,...recipients],lastMove,seen);
        if(missingContact.length)fail('SPEECH_DELIVERY_REQUIRED','人物直接发言须先发表实际抵达，终点坐标不证明已经到场',
          {kind:'direct_speech_contact_not_published',taskId:task.id,actorId:task.actorId,missingContact});
      }
      continue;
    }
    const effect=task?.kind==='adjudicate'&&task.status==='resolved'?task.result.effects[row.effectIndex]:undefined;
    if(!effect)continue; // 类型、状态和索引错误由原发表预检负责。
    const changes=movesOf(task);
    if(!projected.has(task.id)){
      projected.add(task.id);
      if(task.result.effects.some(item=>item.channel==='told'))
        origins.set(task.id,{locations:new Map(locations),lastMove:new Map(lastMove),openedAt:order});
      for(const change of changes)locations.set(change.entityId,change.locationId);
      trackMoves(task,changes);
    }
    if(effect.channel==='told'){
      const failDelivery=(kind,details)=>fail('SPEECH_DELIVERY_REQUIRED','告知须在实际接触阶段发表；异地须有真实传递依据',
        {kind,taskId:task.id,effectIndex:row.effectIndex,speakerId:effect.speakerId,...details});
      const parties=new Set([effect.speakerId,...effect.observers]);
      const origin=origins.get(task.id), stage=new Map(origin.locations);
      const missingContact=missingPublishedContact(parties,origin.lastMove,seen);
      if(missingContact.length)failDelivery('speech_contact_not_published',{missingContact});
      const moved=changes.filter(change=>parties.has(change.entityId));
      const unbound=moved.filter(change=>change.effectIndex===undefined);
      if(unbound.length)failDelivery('speech_location_unbound',{entityIds:unbound.map(change=>change.entityId)});
      const visited=index=>seen.has(`${task.id}:${index}`);
      const earlier=moved.filter(change=>change.effectIndex<row.effectIndex).sort((a,b)=>a.effectIndex-b.effectIndex);
      const missing=earlier.filter(change=>!visited(change.effectIndex)).map(change=>change.effectIndex);
      const tooLate=moved.filter(change=>change.effectIndex>row.effectIndex&&visited(change.effectIndex)).map(change=>change.effectIndex);
      if(missing.length||tooLate.length)failDelivery('speech_stage_order',{missingEffectIndices:[...new Set(missing)],lateEffectIndices:[...new Set(tooLate)]});
      for(const change of earlier)stage.set(change.entityId,change.locationId);
      for(const id of parties){
        const latest=actualMoves.get(id);
        if(latest&&latest.taskId!==task.id&&latest.order>origin.openedAt)stage.set(id,latest.locationId);
      }
      const sender=stage.get(effect.speakerId);
      const remote=effect.observers.filter(id=>id!==effect.speakerId&&(!sender||stage.get(id)!==sender));
      if(remote.length||effect.delivery){
        const delivery=effect.delivery, earlierEffect=task.result.effects[delivery?.effectIndex];
        const endpoints=remote.length?remote:effect.observers.filter(id=>id!==effect.speakerId);
        const routeIds=earlierEffect?.entityIds.filter(id=>!locations.has(id))??[];
        const senders=task.proposalTaskIds.map(id=>tasks.get(id)).filter(proposal=>proposal?.actorId===effect.speakerId);
        const attempt=task.actingEntityIds.includes(effect.speakerId)&&
          (effect.speakerId===playerId ? task.includePlayerAction :
            senders.some(proposal=>proposal.result?.attempts.some(attempt=>attempt.targetIds.some(id=>routeIds.includes(id)||endpoints.includes(id)))));
        if(!delivery||delivery.effectIndex>=row.effectIndex||!visited(delivery.effectIndex)||earlierEffect?.channel!=='observed'||
          ![effect.speakerId,...endpoints].every(id=>earlierEffect.entityIds.includes(id))||!attempt||
          !delivery.sourceIds.every(id=>{
            const record=findSource(id,effect.speakerId);
            return record&&['setting','event','state'].includes(record.kind)&&record.entityIds.some(id=>routeIds.includes(id));
          }))
          failDelivery('speech_route_unproven',{recipientIds:endpoints,deliveryEffectIndex:delivery?.effectIndex??null});
      }
    }
    const key=`${task.id}:${row.effectIndex}`;
    seen.add(key);
    observeMoves(key);
  }
  return origins;
}

import { isDeepStrictEqual } from 'node:util';
import { copy, fail, ids, keys, text } from './protocol.mjs';
import { validateWork } from './work.mjs';

const bindingKeys = ['workId', 'workVersion', 'instanceId', 'surfaceId'];
const samePair = (values, a, b) => Array.isArray(values) && values.length === 2 && new Set(values).size === 2 && values.includes(a) && values.includes(b);

// Host-only read projection. Never exposes raw state/trace or grants a new communication.
export function createWorkChannelMessageView({ binding, work: value, channels, readCommittedHead }) {
  keys(binding, bindingKeys, 'channelView.binding');
  if (Object.keys(binding).length !== bindingKeys.length || typeof readCommittedHead !== 'function')
    fail('WORK_CHANNEL_VIEW_INVALID', '须有固定作品表面和原已提交头读取');
  for (const key of bindingKeys) text(binding[key], `binding.${key}`);
  const fixed = copy(binding), work = validateWork(value), playerId = work.play.playerEntityId;
  if (fixed.workId !== work.id || fixed.workVersion !== work.version) fail('WORK_UI_BINDING_MISMATCH', '渠道读面须绑定同版作品');
  if (!Array.isArray(channels) || !channels.length) fail('WORK_CHANNEL_VIEW_INVALID', '须声明玩家获准双边渠道');
  const declared = copy(channels), channelIds = new Set(), rootIds = new Set();
  for (const channel of declared) {
    keys(channel, ['id', 'contactId', 'sourceIds'], 'channelView.channel');text(channel.id, 'channel.id');text(channel.contactId, 'channel.contactId');
    ids(channel.sourceIds, 'channel.sourceIds');
    if (channelIds.has(channel.id) || !channel.sourceIds.length || !work.characters.some(actor => actor.id === channel.contactId))
      fail('WORK_CHANNEL_VIEW_INVALID', '渠道须有独立身份、原人物与已有来源');
    channelIds.add(channel.id);
    channel.objectIds = new Set();
    for (const sourceId of channel.sourceIds) {
      const fact = work.facts.find(row => `fact:${row.id}` === sourceId);
      const objectIds = fact?.entityIds.filter(id => work.entities.find(row => row.id === id)?.kind === 'object') ?? [];
      if (rootIds.has(sourceId) || !fact?.readerVisible || ![playerId, channel.contactId].every(id => fact.knownBy.includes(id) && fact.entityIds.includes(id)) || !objectIds.length)
        fail('WORK_CHANNEL_SOURCE_DENIED', '只接受玩家已知可见、涉及两端和渠道物件的原事实，不重复注册同一来源');
      rootIds.add(sourceId);objectIds.forEach(id => channel.objectIds.add(id));
    }
  }
  function checkBinding(received) {
    if (!received || Object.keys(received).length !== bindingKeys.length || bindingKeys.some(key => received[key] !== fixed[key]))
      fail('WORK_UI_BINDING_MISMATCH', '原提交头不属于本作品实例和表面');
  }
  return { async read() {
    const head = await readCommittedHead();checkBinding(head?.binding);
    if (!Number.isSafeInteger(head.version) || head.version < 0 || head.record?.kind !== 'cooperative.snapshot@1' ||
        !isDeepStrictEqual(head.record.state?.work, work) || !Array.isArray(head.record.state?.records))
      fail('WORK_CHANNEL_HEAD_INVALID', '须读取同版作品的原已提交协作snapshot');
    const records = head.record.state.records, byId = new Map();
    for (const record of records) {
      if (typeof record?.id !== 'string' || byId.has(record.id)) fail('WORK_CHANNEL_HEAD_INVALID', '原保存面须有不重复来源身份');
      byId.set(record.id, record);
    }
    const reaches = (sourceIds, roots) => {
      const pending = [...sourceIds], seen = new Set();
      while (pending.length) {
        const id = pending.pop();if (roots.includes(id)) return true;
        if (seen.has(id)) continue;seen.add(id);
        const row = byId.get(id);if (row) pending.push(...(row.sourceIds ?? []));
      }
      return false;
    };
    const messages = [];
    const acyclic=sourceIds=>{
      const visiting=new Set(),done=new Set();
      const visit=id=>{if(visiting.has(id))return false;if(done.has(id))return true;visiting.add(id);
        if(!(byId.get(id)?.sourceIds??[]).every(visit))return false;visiting.delete(id);done.add(id);return true;};
      return sourceIds.every(visit);
    };
    const typedBySource = new Map();
    const routeMatches=(record,communication)=>declared.filter(channel=>
      [communication.speakerId,communication.recipientId].includes(playerId)&&
      [communication.speakerId,communication.recipientId].includes(channel.contactId)&&
      communication.speakerId!==communication.recipientId&&
      [communication.speakerId,communication.recipientId].every(id=>record.entityIds?.includes(id))&&
      [...channel.objectIds].some(id=>record.entityIds?.includes(id))&&
      Array.isArray(communication.sourceIds)&&communication.sourceIds.length&&
      communication.sourceIds.every(id=>record.sourceIds?.includes(id))&&reaches(communication.sourceIds,channel.sourceIds));
    const isReceipt=record=>record?.kind==='event'&&
      record.knownBy?.includes(record.communication?.speakerId)&&typeof record.communication?.text==='string'&&
      record.communication.text.trim()&&Array.isArray(record.sourceIds)&&record.sourceIds.length>1&&acyclic(record.sourceIds)&&
      byId.get(record.sourceIds[0])?.kind==='event'&&!byId.get(record.sourceIds[0])?.readerVisible&&
      byId.get(record.sourceIds[0])?.entityIds?.length===0&&byId.get(record.sourceIds[0])?.knownBy?.length===0&&
      byId.get(record.sourceIds[0])?.version<record.version;
    for(const record of records){
      const receipt=record.communication;
      if(receipt?.phase!=='sent'||receipt.previousSourceId!==undefined||!isReceipt(record))continue;
      const matched=routeMatches(record,receipt);if(matched.length!==1)continue;
      const [channel]=matched;
      const message={id:JSON.stringify(['channel-message',fixed.workId,fixed.workVersion,fixed.instanceId,channel.id,record.id]),
        channelId:channel.id,contactId:channel.contactId,sourceId:record.id,speakerId:receipt.speakerId,
        text:receipt.text,time:record.time,direction:receipt.speakerId===playerId?'outgoing':'incoming',
        status:'sent',receiptSourceId:record.id};
      const visible=receipt.speakerId===playerId&&record.readerVisible&&record.knownBy.includes(playerId);
      typedBySource.set(record.id,{record,message,channel,visible});if(visible)messages.push(message);
    }
    for(const record of records){
      const receipt=record.communication;if(receipt?.phase!=='device-delivered'||!isReceipt(record))continue;
      const prior=typedBySource.get(receipt.previousSourceId);if(!prior||record.version<=prior.record.version||
        !record.sourceIds.includes(prior.record.id)||!['speakerId','recipientId','text'].every(key=>receipt[key]===prior.record.communication[key])||
        receipt.sourceIds.length!==prior.record.communication.sourceIds.length||
        !receipt.sourceIds.every(id=>prior.record.communication.sourceIds.includes(id))||
        !routeMatches(record,receipt).some(channel=>channel.id===prior.channel.id))continue;
      if(prior.visible&&record.readerVisible&&record.knownBy.includes(playerId)){
        prior.message.status='device-delivered';prior.message.receiptSourceId=record.id;
      }
    }


    for (const record of records) {
      if (record.kind !== 'told' || !record.readerVisible || typeof record.text !== 'string' || !record.text.trim() ||
          !Array.isArray(record.sourceIds) || record.sourceIds.length < 3 || !record.knownBy?.includes(playerId)) continue;
      const [markerId, deliveryId, ...routeIds] = record.sourceIds, marker = byId.get(markerId), delivered = byId.get(deliveryId);
      // This ordered link is written only by adopted ruling delivery, not by prose or actor attempts.
      if (marker?.kind !== 'event' || marker.readerVisible || marker.entityIds.length || marker.knownBy.length ||
          delivered?.kind !== 'event' || !delivered.readerVisible || delivered.sourceIds?.[0] !== markerId ||
          !(marker.version < delivered.version && delivered.version < record.version)) continue;
      const matched = declared.filter(channel => samePair(record.knownBy, playerId, channel.contactId) &&
        [playerId, channel.contactId].includes(record.speakerId) &&
        [playerId, channel.contactId].every(id => delivered.knownBy.includes(id) && delivered.entityIds.includes(id)) &&
        [...channel.objectIds].some(id => delivered.entityIds.includes(id)) && reaches(routeIds, channel.sourceIds));
      if (matched.length !== 1) continue;
      const [channel] = matched;
      if(record.communicationSourceId!==undefined){
        const prior=typedBySource.get(record.communicationSourceId);
        if(!prior||prior.channel.id!==channel.id||prior.record.version>=delivered.version||
          !routeIds.includes(prior.record.id)||record.speakerId!==prior.message.speakerId||record.text!==prior.message.text)continue;
        prior.message.status='informed';prior.message.receiptSourceId=record.id;prior.message.deliverySourceId=delivered.id;
        if(!prior.visible){messages.push(prior.message);prior.visible=true;}
        continue;
      }
      messages.push({ id: JSON.stringify(['channel-message', fixed.workId, fixed.workVersion, fixed.instanceId, channel.id, record.id]),
        channelId: channel.id, contactId: channel.contactId, sourceId: record.id, deliverySourceId: delivered.id,
        speakerId: record.speakerId, text: record.text, time: record.time, direction: record.speakerId === playerId ? 'outgoing' : 'incoming' });
    }
    return { binding: copy(fixed), version: head.version, messages };
  } };
}

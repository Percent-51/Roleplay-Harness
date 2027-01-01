import { requireLwn } from './work.mjs';

export const flowInstruction = '只演玩家一侧。若全是私想或独处私事，按原设和 writingGuide 直接写感受与动作，不替玩家决定。否则用原生 reveal 按 segments 原序交出能感知的原文，跳过私想和未说的意图。'
  + '同句也可换对象，公开点名不等于私话。here 在场，previous 是离开上处时见过。上轮指向只作参考。挪步仍能接触不换场；邀请、打算、试门不算出发。'
  + '先追出再走完刚领的路分两段，抵达后才发生的话另列。attemptedMove 未共同抵达。选择只用原生工具，不写标签。';

export const playInstruction = '只演玩家一侧，不替玩家决定。仅当全是私想或独处私事才直接写。其余用原生 reveal 依 segments 顺序交出实际说出、做出的原文，跳过心声。'
  + '公开点名不是私送。here 在场，previous 是离开上处时见过。邀请、试门和挪步不算抵达。'
  + '连续行动分段交出：跟上谁、走到哪里、到了才说或做什么。每段用自己的原文，换场在该段填 go，同行才加 address。先行等候不等于共同抵达。';

export function flowTool(tool) {
  const batch = tool.parameters.properties;
  const { ref, kind, portion, to, address } = batch.parts.items.properties;
  tool.description = '交出原段，合计最多64段。默认当地公开，私话只填 to，听者不明不交。';
  batch.to.description = '整批 speech 仅给同一人，段内不再指定对象。';
  batch.reply = { anyOf: address.anyOf, description: '仅同地公开且未点名、未指认、未换场时可选：一位 here 人号或两个依次接话的人号，不算点名。环境、路人填 scene。' };
  address.description = '公开说话或动作对着谁，填当地人号；齐问可填两人。明确招呼旧相识可单段填 encounters 引用，不代表在场。换场时只填尝试同行的一位 here 人号，由本人决定。';
  const go = { anyOf: [{ type: 'string', minLength: 1 }, { type: 'object', additionalProperties: false,
    required: ['new'], properties: { new: { anyOf: [{ type: 'string', minLength: 1, maxLength: 80 }, { type: 'null' }] } } }],
    description: '仅 action 换场：places 中的地点 ref、back 回上一处、departed 人号追出，或 {new:原段地点短名}。独自去无名新处用 {new:null}。同行去旧址须有 together。' };
  batch.parts.items.properties = { ref, kind, portion, address, to, go };
  return tool;
}

// A turn grants a chance to answer, never a new receipt or a retroactive address.
export function replyOrder(selected, contact, reply) {
  const { locationId, present } = contact.nextState;
  const local = !contact.indication && !contact.crossing && selected.every(s => s.public && !s.address
    && !s.destinationId && s.locationId === locationId && s.receivers === present);
  if (reply === undefined) {
    if (local && present.length === 2 && selected.some(s => s.kind === 'speech')
      && !selected.some(s => s.kind === 'attempt')) return [...present];
    return;
  }
  requireLwn(local, 'LWN_TARGET');
  if (reply === 'scene') return [];
  const refs = Array.isArray(reply) ? reply : [reply];
  requireLwn(!Array.isArray(reply) || (refs.length === 2 && refs[0] !== refs[1]), 'LWN_TARGET');
  return refs.map(ref => contact.observe(ref));
}

export const correctSite = '选址纠正：前段已保留。仅用 reveal 交回该 action，go 填 places 的原址 ref，尝试同行才保留 address。未成行只填 ref 和 kind: attempt。';

export function correctedSite(item, selected, contact) {
  if (!item.go || typeof item.go.new !== 'string' || !Object.keys(item).every(k => ['ref', 'kind', 'address', 'go'].includes(k))) return;
  const move = travel(item, false);
  const go = contact.placeChoiceRef({ ref: item.ref, kind: item.kind, ...move }, selected);
  if (go) return { ref: item.ref, kind: 'action', go, ...(item.address && { address: item.address }) };
}

export function travel(item, departed) {
  const { go, address } = item;
  requireLwn(item.kind === 'action' && !Object.hasOwn(item, 'to')
    && (address === undefined || (typeof address === 'string' && address.length > 0)), 'LWN_MOVEMENT');
  if (departed) {
    requireLwn(address === undefined, 'LWN_MOVEMENT');
    return { follow: go };
  }
  const companion = address === undefined ? {} : { with: address };
  if (typeof go === 'string') return { back: go === 'back' ? true : go, ...companion };
  requireLwn(go && typeof go === 'object' && !Array.isArray(go) && Object.keys(go).length === 1
    && Object.hasOwn(go, 'new') && (typeof go.new === 'string' || (go.new === null && address === undefined)), 'LWN_MOVEMENT');
  return { moveTo: go.new ?? true, ...companion };
}

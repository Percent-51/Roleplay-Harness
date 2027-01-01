import { requireLwn } from './work.mjs';

export const playerActsInstruction = '只演玩家一侧，不替玩家决定。全是私想或独处私事才直接写。否则用原生 reveal 依 segments 原序交出别人能感知的原文，跳过心声。'
  + '抬手再问时间是 act 再 say。看字和念出字不同。公开点名不是私送，私话听者不明就不交。'
  + '跟上眼前人、朝某处走，仍能当面接触就用 act。邀请不算动身，追出不算抵达。只有真正换场才看 arrivalOptions，到了才说或做的另列。'
  + 'here 在场，previous 是上处见过，recent 是上次的客人，确能当面私送才单独用 to。';

export const correctArrival = '选址纠正：前段已保留。只交回该 arrive，保留原段 ref，at 填 arrivalOptions 的原址 ref，同行才保留 with。未成行只交 attempt 和原段号。';

// A local gesture has no field that can select a destination. Crossing a boundary
// is a separate choice, not a modifier on any visible action.
export function playerActsTool(tool) {
  const batch = tool.parameters.properties;
  const item = batch.parts.items;
  const { ref, portion, address, to, go } = item.properties;
  const id = { type: 'string' };
  tool.description = '按原序交原段，每项只选 act、say、attempt、arrive、follow 之一。默认公开，私下送达才填 to。';
  batch.to.description = '整批 say 只给同一人，段内不再指定对象。';
  delete item.required;
  item.properties = {
    act: { ...id, description: '看见的动作，填段号。包括在途中、尚未换场。' },
    say: { ...ref, description: '说出口的话或问话，填段号；同一指向的整段话可按原序填段号数组。' },
    attempt: { ...id, description: '尝试但结果未定，填段号。' },
    portion, address: { ...address, description: '公开说话或动作对着谁，填人号。齐问才填两人；招呼旧客可填 encounters 引用。' }, to,
    arrive: { type: 'object', additionalProperties: false, required: ['ref', 'at'],
      description: '独自已换场，或正与一人动身并交他决定。仅提到地点、朝向或约好不用。',
      properties: { ref: { ...id, description: '发生换场的段号。' },
        at: { ...go, description: 'arrivalOptions 地址号、back 回上处、或 {new:原段地点短名}。独自到无名处用 {new:null}。' },
        with: { ...id, description: '仅实际同行时选一位 here 人号；已有地址须有 together。' } } },
    follow: { type: 'object', additionalProperties: false, required: ['ref', 'after'],
      description: '已经追出：ref 填段号，after 只填已离场的 departed 人号。跟上领路人后走完路线另列 arrive。',
      properties: { ref: id, after: id } },
  };
}

const verbs = ['act', 'say', 'attempt', 'arrive', 'follow'];

// Return the same source selections used by the existing range, contact and
// witness checks. An entry cannot set any internal route or recipient directly.
export function readPlayerAct(item, contact) {
  requireLwn(item && typeof item === 'object' && !Array.isArray(item), 'LWN_ENTRY_PART');
  const verb = verbs.find(key => Object.hasOwn(item, key));
  const travel = verb === 'arrive' || verb === 'follow';
  requireLwn(verb && Object.keys(item).every(key => key === verb || key === 'portion'
    || (!travel && (key === 'address' || key === 'to'))), 'LWN_ENTRY_PART');
  const value = item[verb];
  if (!travel) {
    const { [verb]: ref, ...fields } = item;
    const kind = verb === 'say' ? 'speech' : verb === 'act' ? 'action' : 'attempt';
    return { ref, kind, ...fields };
  }
  requireLwn(value && typeof value === 'object' && !Array.isArray(value), 'LWN_MOVEMENT');
  const action = { ref: value.ref, kind: 'action', ...(Object.hasOwn(item, 'portion') && { portion: item.portion }) };
  if (verb === 'follow') {
    requireLwn(Object.keys(value).length === 2 && Object.hasOwn(value, 'after') && Object.hasOwn(value, 'ref'), 'LWN_MOVEMENT');
    contact.waitFor(value.after);
    return { ...action, go: value.after };
  }
  const { at } = value;
  requireLwn(Object.keys(value).every(key => ['ref', 'at', 'with'].includes(key)) && Object.hasOwn(value, 'at')
    && (typeof at !== 'string' || at === 'back' || contact.places?.some(place => place.ref === at)), 'LWN_MOVEMENT');
  return { ...action, go: at, ...(Object.hasOwn(value, 'with') && { address: value.with }) };
}

/** 拒绝事实只消费原提交诊断；正文核验不调用模型、不替作者补写结果。 */
const actionNames = { coalition: 'coalition', groupProposal: 'coalition', dmFollowup: 'direct_message',
  recallLast: 'recall', momentPost: 'moment_post', memoryNote: 'memory_note',
  relationshipDelta: 'relationship_update', variableProposal: 'variable_update' };

export function rejectedActionOutcome(state, { actorId, roomId, action, reason }) {
  return { status: 'not_happened', action: actionNames[action] ?? action, reason,
    actorId, roomId, cycleId: state.cycleId ?? 1, turnSeq: state.turnSeq ?? 0 };
}

export function projectRejectedActionFacts(state, actorId) {
  const latest = new Map();
  for (const event of state.eventLog ?? []) {
    const fact = event.type === 'model_proposal_diagnostic' && event.payload?.status === 'rejected'
      ? event.payload.outcome : null;
    if (!fact || fact.status !== 'not_happened' || fact.actorId !== actorId || fact.cycleId !== (state.cycleId ?? 1)
      || !state.rooms[fact.roomId]?.memberIds.includes(actorId)) continue;
    // 不供给raw或其它人物的诊断；同类同原因同房间只取最后一次失败尝试。
    const laterCommitted = (state.eventLog ?? []).some(row => row.seq > event.seq && row.actorId === actorId
      && (fact.action === 'coalition' && row.type === 'social_group_created' && row.payload.sourceRoomId === fact.roomId
        || row.roomId === fact.roomId && row.type === 'social_initiative_committed'
          && row.payload.type === (fact.action === 'coalition' ? 'coalition' : fact.action === 'direct_message' ? 'dm' : null)));
    latest.set(`${fact.roomId}|${fact.action}|${fact.reason}`, { ...fact, eventSeq: event.seq, laterCommitted });
  }
  return [...latest.values()].map(fact => structuredClone(fact));
}

const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clauses = text => String(text).split(/[。！？!?；;\n]/u).map(value => value.trim()).filter(Boolean);
const negated = text => /(?:不|没|未|别|暂不|还没|并未|尚未|不会|不能|不想|不打算|不愿|不要)(?:再|先|要|会|能|想|去|已|已经|有|这次|现在|另|开|找|把|拉){0,4}$/u.test(text);
const affirmative = (text, pattern) => {
  for (const match of text.matchAll(new RegExp(pattern, 'giu'))) {
    const before = text.slice(Math.max(0, match.index - 18), match.index);
    if (negated(before) || /(?:没有|还没|尚未|未曾|没能|未能)$/u.test(before)
      || /(?:not|never|haven't|hasn't|didn't|won't)\s+(?:yet\s+)?$/iu.test(before)) continue;
    return true;
  }
  return false;
};

/** 只拦当前拒绝的明确宣称；过去失败不使后来获准的尝试永久失效。 */
export function rejectedActionTextConflict(text, facts, { pack, actorId }) {
  if (typeof text !== 'string' || !text.trim() || !facts.length) return null;
  const people = pack.characters.filter(row => row.id !== actorId)
    .flatMap(row => [row.id, row.name, row.nickname].filter(Boolean)).map(escaped).join('|');
  for (const fact of facts) for (const clause of clauses(text)) {
    let conflict = false;
    if (fact.action === 'coalition') {
      conflict = affirmative(clause, '(?:另开|建起|建立|创建|拉起|新建|拉|开)(?:了|个|一个|好|完|成|过|新的|这|那|小|三人|秘密|私人|私下){0,6}群')
        || affirmative(clause, '(?:小群|三人群|新群).{0,10}(?:已建|已拉|建好了|拉好了|可以|人齐|成立)')
        || affirmative(clause, '(?:三个人|我们三个|咱们三个|我们仨).{0,10}(?:私下|先聊|商量|密谋|核对)')
        || affirmative(clause, '(?:create|formed|opened|start|made).{0,20}(?:private group|secret group|group chat)');
      if (people && fact.reason === 'no_qualified_partner') conflict ||= affirmative(clause,
        `(?:我(?:公开)?选(?:了)?|我(?:更)?(?:倾向|打算|准备|决定|想)(?:选|找|拉)|(?:小群|三人群)(?:就)?拉|选定|拉)(?:了|上)?(?:${people})(?:进群|入群|一起|可以)?`);
    } else if (fact.action === 'direct_message') {
      conflict = affirmative(clause, '(?:发|发送|私发|私信|私聊)(?:了|过|给|好|完|出).{0,12}(?:私信|私聊|消息|你)')
        || affirmative(clause, '(?:已经|刚刚|已)(?:私信|私聊|发私信|发消息)(?:你|给)')
        || affirmative(clause, '(?:私信|私聊).{0,8}(?:已发|发好了|发送了)')
        || affirmative(clause, '(?:sent|messaged).{0,15}(?:privately|direct message|DM)');
    } else if (fact.action === 'recall') {
      conflict = affirmative(clause, '(?:已经|刚刚|已|我)(?:把.{0,10})?撤回(?:了|掉|完|过)?')
        || affirmative(clause, '(?:消息|那条|这条).{0,5}(?:已撤回|撤回了)');
    } else if (fact.action === 'moment_post') {
      conflict = affirmative(clause, '(?:发|发布|更新)(?:了|好|完|过).{0,10}(?:朋友圈|动态)')
        || affirmative(clause, '(?:朋友圈|动态).{0,8}(?:已发|发好了|发布了)');
    }
    if (conflict) return { fact, clause };
  }
  return null;
}

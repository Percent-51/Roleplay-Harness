import { createPublicationGuard } from '../publication-guard/index.mjs';

const fields = ['bubbles', 'dmFollowup', 'groupProposal', 'momentPost', 'recallCorrection', 'recallAction',
  'mood', 'memoryNote', 'memoryNotes', 'relationshipDelta', 'variableProposal'];
function surfacesOf(reply, actorId) {
  const surfaces = [];
  const walk = (row, path) => {
    if (typeof row === 'string') surfaces.push({ id: JSON.stringify(path), actorId, text: row });
    else if (Array.isArray(row)) row.forEach((child, index) => walk(child, [...path, index]));
    else if (row && typeof row === 'object') for (const key of ['text', 'note', 'reason', 'correction'])
      if (row[key] !== undefined) walk(row[key], [...path, key]);
  };
  for (const field of fields) {
    if (field === 'variableProposal' && reply[field] && typeof reply[field] === 'object')
      Object.entries(reply[field]).forEach(([key, child]) => walk(child, [field, key]));
    else walk(reply[field], [field]);
  }
  return surfaces;
}

export function guardSocialReply({ pack, state, actor, actorView, roomId, reply, store, isolation, result, record }) {
  try {
    const patch = Object.fromEntries(Object.entries(reply.variableProposal ?? {}).filter(([key, value]) => {
      const def = (pack.variableDefs ?? []).find(row => row.key === key);
      return def && !def.countdown && typeof value === def.kind && (def.kind !== 'number' || Number.isFinite(value));
    }));
    const prepared = store.applyVariablePatch ? store.applyVariablePatch(state, patch, pack.variableDefs ?? []) : state;
    const preview = prepared.state ?? prepared;
    const visibleMessages = state.messages.filter(message => isolation.canActorSeeMessage(state, actor.id, message));
    const authority = { actorId: actor.id, playerId: pack.player.id, roomId, actorView,
      input: visibleMessages.findLast(message => message.senderId === pack.player.id)?.text ?? '', visibleMessages,
      visibleMemories: [...isolation.filterKnowledgeNotesForActor(state, actor.id), ...(actorView.subjectContext?.memories ?? [])],
      visibleLore: isolation.filterLoreForActor(pack, actor.id),
      hiddenMessages: state.messages.filter(message => !isolation.canActorSeeMessage(state, actor.id, message)),
      hiddenMemories: (state.knowledgeNotes ?? []).filter(row => !row.knownBy?.includes(actor.id)),
      hiddenLore: (pack.initialLore ?? []).filter(row => row.visibleTo !== 'all' && !row.visibleTo?.includes(actor.id)),
      ledger: { before: state.variables, after: preview.variables, receipt: patch } };
    const guard = createPublicationGuard({ pack, onRecord: record });
    const checked = guard.run({ authority, draft: { surfaces: surfacesOf(reply, actor.id) } });
    (result.publicationAudit ??= []).push(...checked.audit);
    const final = structuredClone(reply);
    for (const surface of checked.draft.surfaces) {
      const path = JSON.parse(surface.id); let target = final;
      for (const key of path.slice(0, -1)) target = target[key];
      target[path.at(-1)] = surface.text;
    }
    return final;
  } catch (error) {
    const audit = { type: 'publication_guard.failed_open', stage: 'social_projection', message: error.message };
    (result.publicationAudit ??= []).push(audit);
    try { record(audit); } catch { /* 把关失败不打断玩家。 */ }
    return reply;
  }
}

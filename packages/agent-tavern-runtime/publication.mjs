import { createPublicationGuard } from '../publication-guard/index.mjs';
import { currentNode } from './store.mjs';
import { writerMemory, isWorldbookEntryExcluded } from './writer-isolation.mjs';
import { buildSettingSources, settingEnabled } from '../publication-guard/setting.mjs';

export function guardAgentNarrative({ pack, session, input, text, memory, actorId, onRecord }) {
  const guard = createPublicationGuard({ pack, onRecord });
  if (!guard.enabled) return { text, audit: [] };
  try {
    const { beat } = currentNode(pack, session);
    const reader = actorId ?? 'player';
    const lore = [...pack.worldbook, ...(pack.stCompatibility?.worldbook.entries ?? [])];
    const visibleLore = lore.filter(row => row.knownBy?.includes(reader) && !isWorldbookEntryExcluded(row, reader));
    const hiddenLore = lore.filter(row => !row.knownBy?.includes(reader) || isWorldbookEntryExcluded(row, reader));
    const visibleMemories = writerMemory(pack, memory)?.recall(session.sessionId, { query: input })?.items ?? [];
    const last = session.turns.at(-1);
    const checked = guard.run({ draft: { surfaces: [{ id: 'narrative', actorId: reader, text }] }, authority: {
      actorId: reader, playerId: 'player', input, nodeId: beat.id, act: session.progress.chapter + 1,
      ...(settingEnabled(pack) ? { settingSources: buildSettingSources({ pack }) } : {}),
      playerHistory: session.turns.map(turn => ({ id: turn.id, input: turn.input })), visibleMemories,
      visibleMessages: session.turns.flatMap(turn => [{ id: 'user-' + turn.id, senderId: 'player', text: turn.input },
        { id: turn.id, senderId: 'writer', text: turn.text }]), visibleLore, hiddenLore,
      actMaterials: JSON.stringify({ beat, visibleLore }),
      ledger: { before: session.state, after: session.state, receipt: last?.stateDelta ?? null },
    } });
    return { text: checked.draft.surfaces[0].text, audit: checked.audit };
  } catch (error) {
    const audit = { type: 'publication_guard.failed_open', stage: 'agent_projection', message: error.message };
    try { onRecord?.(audit); } catch { /* 失败开放，不打断玩家。 */ }
    return { text, audit: [audit] };
  }
}

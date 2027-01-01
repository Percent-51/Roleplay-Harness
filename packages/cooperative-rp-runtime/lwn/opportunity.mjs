import { checkSource, historyFor, projectSources } from './experience.mjs';
import { outsideExperience } from './outside.mjs';
import { lwnMode, personalContextMode, phrases } from './work.mjs';
import { matchesExperience } from './retrieval.mjs';

function* boundedKeys(rows, limit) {
  for (const row of rows) {
    if (limit <= 0) break;
    yield* phrases(row.excerpt.slice(0, limit));
    limit -= row.excerpt.length;
  }
}

function priorMatch(history, keys, used, current, repeated, addressed) {
  let remaining = 8192;
  for (let i = history.length - 1; i >= 0 && remaining > 0; i--) {
    const { turnNumber, perceptions } = history[i];
    if (used.has(turnNumber)) continue;
    for (const row of perceptions) {
      if (row.private || row.unshared || row.kind === 'offstage' || (row.relation !== 'own' && row.kind !== 'action')) continue;
      if (row.author === 'player' && row.kind === 'action' && repeated?.has(row.excerpt)) continue;
      const excerpt = row.excerpt.slice(0, remaining);
      if (current && !addressed && matchesExperience(current, excerpt)) return { sourceTurn: turnNumber };
      if (!current || addressed) for (const key of phrases(excerpt)) {
        if (keys.has(key)) return { sourceTurn: turnNumber };
      }
      remaining -= row.excerpt.length;
      if (remaining <= 0) break;
    }
  }
}

function considered(store, work, branch, actorId, blocks, history) {
  const used = new Set();
  for (const record of branch.state.lwnDecisions ?? []) {
    if (record.actorId !== actorId) continue;
    const related = record.sourceTurn ? history.some(row => row.turnNumber === record.sourceTurn)
      : record.blocks.some(id => blocks.has(id));
    if (!related) continue;
    const turn = store.readTurnByNumber({ branchId: branch.branchId, turnNumber: record.turnNumber });
    if (!turn || turn.hiddenFromContext) continue;
    checkSource(turn, work);
    if (record.sourceTurn) used.add(record.sourceTurn);
    else for (const id of record.blocks) blocks.delete(id);
  }
  return used;
}

function sharedKeys(rows) {
  const keys = new Set();
  // Require both anchors inside one uninterrupted phrase, never across deliveries.
  for (const key of boundedKeys(rows, 512)) {
    if (matchesExperience([{ excerpt: key }], key)) keys.add(key);
  }
  return keys;
}

function outsideOpportunity(store, work, branch, candidates) {
  for (const { actorId, current, outsideTurn } of candidates) {
    const keys = sharedKeys(current.filter(row => row.author === 'player' && row.kind === 'speech' && !row.private));
    if (!keys.size) continue;
    let note;
    try {
      note = outsideExperience({ store, work, branch, actorId });
    } catch (error) {
      // A hidden or superseded source is not evidence for an optional listener.
      if (error.code === 'LWN_STALE_SOURCE' || error.code === 'LWN_DEPARTURE') continue;
      throw error;
    }
    for (const key of phrases(note.slice(0, 8192))) {
      if (keys.has(key)) return { actorId, current, hits: [], outsideExperience: note, decision: { actorId, outsideTurn } };
    }
  }
}

export function opportunity({ store, work, continuity }, branch, { binding, inputText }, sources, text, acted,
  audience = binding.audience, addressed = false, hasRoom = true) {
  const { performance, outsideAgency } = lwnMode(work.experiment);
  const eligible = audience.filter(id => id !== acted && work.nameOf(id)).slice(0, 8);
  const outside = [];
  for (const actorId of eligible) {
    const current = projectSources(sources, actorId, inputText, text, work);
    if (outsideAgency && hasRoom) {
      const { lwnOutside, lwnOutsideUsed } = branch.state.actors[actorId];
      if (lwnOutside && lwnOutside !== lwnOutsideUsed) outside.push({ actorId, current, outsideTurn: lwnOutside });
    }
    let keys = new Set();
    // An empty list keeps experience matching enabled, without looking up author material.
    // Undefined is reserved for the legacy phrase-index path.
    const hits = personalContextMode(work.experiment) ? [] : work.retrieve?.(actorId, current);
    const blocks = new Set(hits?.map(hit => hit.id));
    if (!hits) {
      for (const key of boundedKeys(current, 512)) {
        const block = work.opportunityFor(actorId, key);
        if (block) blocks.add(block);
        else keys.add(key);
      }
    }
    if (!current.length || (!hits && !keys.size && !blocks.size)) continue;
    const history = continuity ? continuity.recent(actorId, current, audience)
      : historyFor(store, work, branch, actorId, current, audience);
    const used = considered(store, work, branch, actorId, blocks, history);
    if (addressed && !blocks.size) {
      const player = current.filter(row => row.author === 'player' && !row.private);
      keys = sharedKeys(player);
      if (!keys.size) continue;
    }
    const repeated = performance ? new Set(current.filter(row => row.author === 'player'
      && row.kind === 'action' && !row.private).map(row => row.excerpt)) : null;
    const evidence = blocks.size ? { blocks: [...blocks] } : priorMatch(history, keys, used, hits && current, repeated, addressed);
    if (evidence) return { actorId, current, history,
      hits: hits?.filter(hit => blocks.has(hit.id)),
      decision: { actorId, ...evidence, turnNumber: branch.state.turn + 1 } };
  }
  if (outside.length) return outsideOpportunity(store, work, branch, outside);
}

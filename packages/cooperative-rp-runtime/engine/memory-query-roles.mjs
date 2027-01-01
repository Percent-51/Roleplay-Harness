// Original validated player request + adopted same-request told; never directory authority.
import { isDeepStrictEqual } from 'node:util';
import { copy, fail } from '../protocol.mjs';

export function bindMemoryQueryRoles({ work, materials, requestId, query, readInput, readAdopted, scope, addCost } = {}) {
  if (typeof readInput !== 'function') return undefined;
  const measured = callback => { const start = performance.now(); try { return callback(); } finally { addCost(performance.now() - start); } };
  const input = measured(() => readInput());
  if (!input || input.text !== query || typeof query !== 'string' || !Array.isArray(input.communications)) return undefined;
  const accepted = copy(input), adopted = measured(() => typeof readAdopted === 'function' ? copy(readAdopted()) : []);
  const playerId = work.play.playerEntityId, prefix = `${requestId}:material:`;
  const person = id => materials.work.entities.some(row => row.id === id && row.kind === 'person');
  const dependencies = [], recipients = new Set();
  function accept(sourceId, text, receivers) {
    if (text !== query || typeof sourceId !== 'string' || !sourceId.startsWith(prefix) || !Array.isArray(receivers) || !receivers.length || receivers.some(id => !person(id))) return;
    const record = materials.state.records.find(row => row.id === sourceId);
    if (!record || record.kind !== 'told' || record.text !== query || record.speakerId !== playerId || record.readerVisible !== true || record.public !== false || !Array.isArray(record.sourceIds) || record.sourceIds.length !== 0 ||
      record.entityIds.length !== 1 || record.entityIds[0] !== playerId || !isDeepStrictEqual([...new Set(record.knownBy)].sort(), [...new Set([playerId, ...receivers])].sort())) return;
    materials.requireSources({ role: 'narrate' }, [sourceId]);
    dependencies.push(copy(record));
    for (const id of receivers) recipients.add(id);
  }
  measured(() => {
    accepted.communications.forEach((row, index) => accept(`${prefix}${index + 1}`, row.text, row.recipients));
    if (Array.isArray(adopted)) {
      const grouped = new Map();
      for (const row of adopted) if (row?.quote === query && typeof row.sourceId === 'string') {
        const group = grouped.get(row.sourceId) ?? [];
        group.push(row.actorId); grouped.set(row.sourceId, group);
      }
      for (const [id, ids] of grouped) accept(id, query, ids);
    }
  });
  const roles = { format: 'memory-v2-query-roles@1', scope: copy(scope), querySpeakerId: person(playerId) ? playerId : null,
    interlocutorSpeakerId: recipients.size === 1 ? [...recipients][0] : null };
  function assertCurrent() {
    measured(() => {
      if (!isDeepStrictEqual(readInput(), accepted) || accepted.text !== query ||
        !isDeepStrictEqual(typeof readAdopted === 'function' ? readAdopted() : [], adopted))
        fail('COOPERATIVE_MEMORY_QUERY_ROLES', '同请求输入或已采用通信接收者已改变');
      for (const prior of dependencies) {
        const current = materials.state.records.find(row => row.id === prior.id);
        if (!isDeepStrictEqual(current, prior)) fail('COOPERATIVE_MEMORY_QUERY_ROLES', '同请求真实传递来源或接收者已改变');
        materials.requireSources({ role: 'narrate' }, [prior.id]);
      }
    });
  }
  return Object.freeze({ read() { assertCurrent(); return copy(roles); }, assertCurrent });
}



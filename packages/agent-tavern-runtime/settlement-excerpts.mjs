import { failure, object } from './protocol.mjs';

/** Separate only the approved auxiliary field; the store still validates every other key. */
export function separateSettlementExcerpts(result) {
  if (!object(result) || ![Object.prototype, null].includes(Object.getPrototypeOf(result)) || !Object.hasOwn(result, 'memoryExcerpts')) {
    return { settlement: result, present: false };
  }
  const { memoryExcerpts, ...settlement } = result;
  return { settlement, present: true, excerpts: memoryExcerpts };
}

function checkedExcerpt(row, turn) {
  if (object(row) && Object.hasOwn(row, 'quote')) {
    const { quote, note, entityName, kind } = row;
    if (Object.keys(row).every(key => ['quote', 'note', 'entityName', 'kind', 'sourcePart'].includes(key)) &&
        [quote, note, entityName].every(value => typeof value === 'string' && value.trim()) &&
        ['entity_registry', 'relationship_impression'].includes(kind)) {
      const parts = ['player', 'assistant'].filter(part => (part === 'player' ? turn.input : turn.text).includes(quote));
      if (parts.length === 1 && (!Object.hasOwn(row, 'sourcePart') || row.sourcePart === parts[0])) {
        return { sourcePart: parts[0], kind, title: entityName, text: note, quote };
      }
    }
    throw failure('MEMORY_EXCERPT_INVALID', '解释须有唯一消息侧的连续原话');
  }
  if (!object(row) || Object.keys(row).some(key => !['sourcePart', 'kind', 'title', 'text'].includes(key)) ||
    !['player', 'assistant'].includes(row.sourcePart) || !['entity_registry', 'relationship_impression'].includes(row.kind) ||
    typeof row.title !== 'string' || !row.title.trim() || typeof row.text !== 'string' || !row.text.trim()) {
    throw failure('MEMORY_EXCERPT_INVALID', '摘录只能包含本楼sourcePart、登记/印象kind及非空title/text');
  }
  return row;
}

// Preserve indexes for deterministic archive IDs. Invalid auxiliary data must
// never prevent a valid state change from reaching the save.
export function pendingSettlementArchive({ excerpts }, turn) {
  if (!Array.isArray(excerpts) || excerpts.length > 24) return { excerpts: [] };
  return { excerpts: excerpts.map(row => {
    try {
      const checked = checkedExcerpt(row, turn);
      if (checked.quote) {
        const { sourcePart, ...excerpt } = row;
        return excerpt;
      }
    }
    catch (error) { if (error.code === 'MEMORY_EXCERPT_INVALID') return null; throw error; }
    return (row.sourcePart === 'assistant' ? turn.text : turn.input).includes(row.text) ? row : null;
  }) };
}

/** Synchronous post-commit adapter; memory remains the original-source validation owner. */
export function ingestSettlementExcerpts({ memory, sessionId, turn, fence, separated, report }) {
  const { present, excerpts } = separated;
  if (!present || Array.isArray(excerpts) && !excerpts.length) return report;
  if (!Array.isArray(excerpts) || excerpts.length > 24) {
    report.status = 'partial'; report.message = '辅助摘录未登记，见诊断';
    report.diagnostics.push({ index: null, code: 'MEMORY_EXCERPT_INVALID', message: 'memoryExcerpts需要至多24项的单层数组' });
    return report;
  }
  report.status = 'registering'; report.message = '正在登记本楼辅助摘录';
  const registered = new Set();
  for (let index = 0; index < excerpts.length; index++) {
    let row;
    try { row = checkedExcerpt(excerpts[index], turn); }
    catch (error) {
      if (error.code !== 'MEMORY_EXCERPT_INVALID') throw error;
      report.diagnostics.push({ index, code: error.code, message: error.message }); continue;
    }
    const sourceMessageId = `${turn.id}:${row.sourcePart}`, id = `settlement-${row.sourcePart}-${index}`;
    if (typeof memory?.ingestEntries !== 'function') {
      report.diagnostics.push({ index, sourceMessageId, code: 'MEMORY_EXCERPT_UNAVAILABLE', message: '当前engine没有绑定记忆摘录写口，未登记该条' }); continue;
    }
    // Only identical observations in this reply, never identity by name.
    const observation = row.kind === 'entity_registry'
      ? JSON.stringify([sourceMessageId, row.title, row.text, row.quote]) : null;
    if (registered.has(observation)) continue;
    try {
      memory.ingestEntries(sessionId, { sourceId: turn.id, sourceMessageId,
        entries: [{ id, kind: row.kind, title: row.title, text: row.text, ...(row.quote && { quote: row.quote }) }] }, fence);
      report.entries.push({ index, id: `excerpt:${turn.id}:${id}`, kind: row.kind, sourceId: turn.id, sourceMessageId });
      if (observation !== null) registered.add(observation);
      report.registered = report.entries.length;
    } catch (error) {
      if (error.code !== 'MEMORY_SOURCE') throw error;
      report.diagnostics.push({ index, sourceId: turn.id, sourceMessageId, code: error.code, message: error.message });
    }
  }
  report.registered = report.entries.length;
  report.status = report.diagnostics.length ? 'partial' : 'registered';
  report.message = report.diagnostics.length ? '合法硬结算已提交；部分辅助摘录未登记，见诊断' : '本楼逐字摘录已登记';
  return report;
}

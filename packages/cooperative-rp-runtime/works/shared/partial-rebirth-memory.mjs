import { createWorkPrograms } from '../../work-programs.mjs';
import { createAdoptedWorkPrograms } from '../../adopted-work-programs.mjs';
import { createCooperativeWorkPrograms } from '../../cooperative-work-programs.mjs';

// 受信作品附属件：不增加引擎字段；类别与确认准则由作品声明，真实来源由原更新路径核验。
export function createPartialRebirthMemory({ work, entries, retainIds, limit, multiLife }) {
  const playerId = work.play.playerEntityId;
  const empty = { type: 'object', properties: {}, additionalProperties: false };
  const failure = (code, message) => Object.assign(new Error(message), { code });
  const multiple = multiLife !== undefined;
  if (multiple && (!multiLife || typeof multiLife !== 'object' || Array.isArray(multiLife) ||
    Object.keys(multiLife).some(key => key !== 'maxBytes') || !Number.isSafeInteger(multiLife.maxBytes) || multiLife.maxBytes < 2 ||
    !Number.isSafeInteger(limit) || limit < 1 || !Array.isArray(retainIds) || !retainIds.length ||
    new Set(retainIds).size !== retainIds.length || retainIds.some(id => !entries.some(row => row.id === id && row.kind !== 'guess')) ||
    work.rebirth?.rebuildHardState !== true))
    throw failure('PARTIAL_MEMORY_POLICY', '多世须声明硬状态重建、有效白名单、正整数条数与至少2字节的maxBytes');
  const policy = multiple ? { retainIds: [...retainIds], limit, maxBytes: multiLife.maxBytes } : undefined;
  const byteSize = value => new TextEncoder().encode(JSON.stringify(value)).length;
  const eligible = row => (policy?.retainIds ?? retainIds).includes(row.id) && row.kind !== 'guess';
  function bounded(memories) {
    if (!multiple) return memories;
    const ranked = memories.map((row, index) => ({ row, index })).sort((a, b) =>
      Number(eligible(b.row)) - Number(eligible(a.row)) || b.row.sourceCycle - a.row.sourceCycle || b.index - a.index);
    const kept = [];
    for (const { row } of ranked) {
      if (kept.length === policy.limit) break;
      if (byteSize([...kept, row]) <= policy.maxBytes) kept.push(row);
    }
    // 保原采用顺序；下一次限额不会把同世的新旧顺序翻转。
    return memories.filter(row => kept.includes(row));
  }
  const initial = { cycle: 1, rebirths: 0, memories: [], ...(multiple ? { memoryPolicy: policy } : {}) };
  const adoptedPrograms = createAdoptedWorkPrograms({ id: `${work.id}.memory-sources`, version: '1',
    updates: entries.map(row => ({ id: row.id, description: row.description, inputSchema: empty, sourceKinds: row.sourceKinds })),
    actors: Object.fromEntries([...new Set(entries.map(row => row.actorId))].map(actorId => [actorId, entries.filter(row => row.actorId === actorId).map(row => row.id)])),
    implementations: Object.fromEntries(entries.map(row => [row.id, (state, args, evidence) => {
      const [source] = evidence.records;
      if (evidence.records.length !== 1 || !source.readerVisible || !source.knownBy.includes(playerId) ||
        !row.sourceKinds.includes(source.kind) || !row.accept(source))
        throw failure('PARTIAL_MEMORY_SOURCE', '来源不符合本作品的确认／猜测／印象规则');
      const memory = { id: row.id, kind: row.kind, topic: row.topic, text: source.text, receiverId: playerId,
        sourceId: source.id, sourceKind: source.kind, sourceTime: source.time, sourceCycle: state.cycle, readableCycle: state.cycle,
        mode: 'this-life', ...(row.kind === 'impression' ? { weight: 'strong' } : {}) };
      const memories = bounded([...state.memories.filter(item => item.id !== row.id || multiple && item.sourceCycle !== state.cycle), memory]);
      return { status: 'candidate', state: { ...state, memories }, result: { memoryId: row.id,
        ...(multiple ? { stored: memories.some(item => item.sourceId === memory.sourceId && item.id === memory.id) } : {}) } };
    }])) });
  const recall = (state, question) => {
    const available = row => row.receiverId === playerId && row.readableCycle === state.cycle && question.includes(row.topic);
    const memory = multiple ? state.memories.findLast(available) : state.memories.find(available);
    if (!memory) return { known: false, question, text: '我不知道，没有这件事的可用记忆。', sources: [] };
    const text = memory.kind === 'impression' ? `${memory.mode === 'previous-life' ? '前世弱印象' : '本世印象'}：${memory.text}${memory.weight === 'weak' ? '只作弱线索，这一世的信任、承诺和同意未成立。' : '只记录当时的合作话语，不保证后续承诺。'}` :
      memory.kind === 'guess' ? `未验证的猜测：${memory.text}` :
        `${memory.mode === 'previous-life' ? '前世知识' : '本世记录'}：${memory.text}这不保证本世现状相同，需要重新核实。`;
    return { known: true, question, kind: memory.kind, mode: memory.mode, ...(memory.weight ? { weight: memory.weight } : {}), text,
      sources: [{ sourceId: memory.sourceId, sourceCycle: memory.sourceCycle, sourceTime: memory.sourceTime, sourceKind: memory.sourceKind }] };
  };
  const programs = createWorkPrograms({ id: `${work.id}.personal-memory`, version: '1',
    actions: [{ id: 'recall', title: '回忆查询', description: '只查询本人本世获准的记忆，不补世界秘密。', interaction: 'program-only',
      inputSchema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'], additionalProperties: false } }],
    views: [{ id: 'personal-memory' }], implementations: {
      actions: { recall: (state, { question }) => ({ status: 'candidate', state, result: recall(state, question) }) },
      views: { 'personal-memory': state => ({ cycle: state.cycle, memories: state.memories }) },
    } });
  return createCooperativeWorkPrograms({ programs, adoptedPrograms, initialState: initial,
    contextRecall: ({state,input}) => recall(state,input.text).known
      ? {kind:'work_program',actionId:'recall',args:{question:input.text},accepted:true,basis:'本轮原话命中本人当前世获准记忆，沿原只读 recall 取证。'} : undefined,
    surfaces: [{ id: 'personal-memory', actions: ['recall'], views: ['personal-memory'] }], roleViews: {},
    lifecycle: { id: `${work.id}.${multiple ? 'bounded-multi-life' : 'single-partial-rebirth'}`, version: '1', onRebirth({ state, initialState, fromCycle, toCycle }) {
      if (multiple) {
        if (state.cycle !== fromCycle || state.rebirths !== fromCycle - 1)
          throw failure('PARTIAL_MEMORY_CYCLE', '记忆世次和已提交轮回次数不一致');
        const memories = bounded(state.memories.filter(row => eligible(row) && row.receiverId === playerId &&
          row.readableCycle === fromCycle && Number.isSafeInteger(row.sourceCycle) && row.sourceCycle >= 1 && row.sourceCycle <= fromCycle)
          .map(row => ({ ...row, readableCycle: toCycle, mode: 'previous-life', ...(row.kind === 'impression' ? { weight: 'weak' } : {}) })));
        return { ...initialState, cycle: toCycle, rebirths: state.rebirths + 1, memories };
      }
      if (state.rebirths !== 0 || fromCycle !== 1 || toCycle !== 2)
        throw failure('PARTIAL_REBIRTH_ONCE_ONLY', '此作品版只允许第1世重来一次');
      const memories = state.memories.filter(row => retainIds.includes(row.id) && row.kind !== 'guess' && row.sourceCycle === fromCycle)
        .slice(0, limit).map(row => ({ ...row, readableCycle: toCycle, mode: 'previous-life', ...(row.kind === 'impression' ? { weight: 'weak' } : {}) }));
      return { ...initialState, cycle: toCycle, rebirths: 1, memories };
    } }, projectReceipt: receipt => [{ text: receipt.result.text, entityIds: [playerId], knownBy: [playerId], readerVisible: true }],
  });
}

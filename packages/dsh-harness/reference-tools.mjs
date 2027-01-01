const tool = (description, properties, execute) => Object.assign(execute, {
  description, parameters: { type: 'object', properties, additionalProperties: false },
});
const identity = ref => ref.referenceId ?? `${ref.runtimeId}:${ref.workId}`;
const invalid = message => Object.assign(new Error(message), { code: 'AGENT_REFERENCE_INPUT', recoverableTool: true });
const paging = ({ offset = 0, limit = 25 }) => {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw invalid('参考卡分页需要非负 offset 和 1–100 的 limit');
  return { offset, limit };
};

/** The host supplies only a reader and its existing card inspector; no write port crosses this seam. */
export function createReferenceTools({ references, readCard, inspectCard }) {
  const select = input => {
    const matches = references.filter(ref => input.referenceId !== undefined
      ? identity(ref) === input.referenceId : input.name !== undefined && ref.title === input.name);
    if (matches.length !== 1) throw invalid('请使用本轮 references 中唯一的 referenceId 或卡名');
    return matches[0];
  };
  const source = async (input, context) => {
    const ref = select(input), snapshot = await readCard(ref, context);
    const card = snapshot.card ?? snapshot;
    return { ref, snapshot, model: inspectCard(structuredClone(card)) };
  };
  const common = { referenceId: { type: 'string' }, name: { type: 'string' },
    offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 } };
  const page = (rows, input) => {
    const { offset, limit } = paging(input);
    return { total: rows.length, offset, limit, blocks: structuredClone(rows.slice(offset, offset + limit)),
      nextOffset: offset + limit < rows.length ? offset + limit : null };
  };
  return {
    read_reference_card: tool('按本轮参考卡 ID 或卡名只读指定区块；原卡正文不自动注入，offset从0开始。',
      { ...common, section: { type: 'string', enum: ['basic', 'character', 'opening', 'worldbook', 'variable', 'regex', 'ui', 'system'] } },
      async (input, context) => {
        const { ref, snapshot, model } = await source(input, context);
        if (input.section !== undefined && !Object.hasOwn(model.groups, input.section)) throw invalid('参考卡区块无效');
        const rows = input.section ? model.groups[input.section] : Object.values(model.groups).flat();
        return { referenceId: identity(ref), name: ref.title, readOnly: true, revision: snapshot.revision, ...page(rows, input) };
      }),
    search_reference_worldbook: tool('只读检索本轮参考卡世界书标题、触发词和正文；结果分页，绝不改参考卡。',
      { ...common, query: { type: 'string' } }, async (input, context) => {
        if (typeof input.query !== 'string' || !input.query.trim()) throw invalid('请提供参考世界书关键词');
        const { ref, snapshot, model } = await source(input, context), query = input.query.toLocaleLowerCase();
        const rows = model.groups.worldbook.filter(block =>
          JSON.stringify([block.label, block.value, block.meta]).toLocaleLowerCase().includes(query));
        return { referenceId: identity(ref), name: ref.title, readOnly: true, revision: snapshot.revision, ...page(rows, input) };
      }),
  };
}

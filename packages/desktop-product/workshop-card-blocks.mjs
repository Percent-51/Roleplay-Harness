import { inspectCardSource, sourcePath } from './card-inspection-model.mjs';
import { createCardInspectionService } from './card-inspection-service.mjs';
import { dependency, fields, hostError, required } from './batch1-02-host-support.mjs';

export const WORKSHOP_CARD_BLOCK_TYPES = Object.freeze({
  character: 'persona', opening: 'opening', worldbook: 'worldbook', variable: 'variables', regex: 'regex', ui: 'ui',
});
const batchPrefix = 'workshop-card-blocks:';
const walk = node => [node, ...node.children.flatMap(walk)];
const nodesOf = model => Object.keys(WORKSHOP_CARD_BLOCK_TYPES).flatMap(kind => model.groups[kind]);
const missing = () => hostError('WORKSHOP_COPY_BLOCK_NOT_FOUND', '该内容块已不存在，请重新读取清单。');
const inputError = message => hostError('WORKSHOP_COPY_INPUT', message);
const checkRevision = revision => {
  if (!Number.isSafeInteger(revision) || revision < 0) throw inputError('请提供读取时的非负整数修订号。');
};

/** 编排现有自省、原路径写回和工作副本；不创建另一套解析或存储。 */
export function createWorkshopCardBlocks({ workingCards, resolveScope = workId => ({ runtimeId: 'sillytavern', workId }) }) {
  for (const method of ['read', 'readStored', 'save', 'undoEdit']) dependency(workingCards?.[method], `工作副本 ${method}`);
  dependency(resolveScope, '作品作用域解析');
  const load = async workId => {
    required(workId, 'workId');
    const scope = await resolveScope(workId);
    if (scope?.workId !== workId) throw inputError('作品作用域与所选作品不一致。');
    const current = await workingCards.read(scope, { includePng: false }), stored = await workingCards.readStored(scope);
    const model = inspectCardSource(current.card);
    const nodes = nodesOf(model);
    const byId = new Map(nodes.flatMap(walk).map(node => [node.blockId, node]));
    // 分步批准的 batchId 是提案号，整稿快照不属于块历史。
    const candidate = stored?.revision === current.revision && stored?.edit?.revision === current.revision
      && stored.edit.kind !== 'guided' ? stored.edit : undefined;
    const start = /^workshop-card-blocks:(\d+):/.exec(candidate?.batchId ?? '');
    const beforeRevision = start ? Number(start[1]) : undefined;
    const edit = Number.isSafeInteger(beforeRevision) && beforeRevision < current.revision ? candidate : undefined;
    const revisions = edit ? [{ revision: beforeRevision, canRevert: true, kind: 'before-batch' }] : [];
    return { workId, scope, current, model, nodes, byId, edit, revisions };
  };
  const affected = (row, node) => walk(node).some(field => {
    // JSON/YAML 编码字段的差异归属其外层字段。
    const address = field.path.split('#/')[0];
    return row.edit?.diff.some(change => sourcePath(change.path) === address);
  });
  const revisionsOf = (row, node) => affected(row, node) ? row.revisions : [];
  const info = (row, node) => ({ id: node.blockId, type: WORKSHOP_CARD_BLOCK_TYPES[node.kind], title: node.label,
    path: node.path, summary: summaryOf(node), editable: walk(node).some(field => field.editable),
    revision: row.current.revision, revisions: revisionsOf(row, node) });
  const envelope = row => ({ workId: row.workId, revision: row.current.revision, revisions: row.revisions,
    diagnostics: row.model.diagnostics });
  const detail = (row, node) => ({ ...envelope(row), revisions: node ? revisionsOf(row, node) : [],
    block: node ? info(row, node) : null, content: node ?? null });
  const select = (row, blockId) => {
    const node = row.byId.get(blockId);
    if (!node) throw missing();
    return node;
  };
  const list = (row, nodes = row.nodes) => ({ ...envelope(row),
    counts: Object.fromEntries(Object.entries(WORKSHOP_CARD_BLOCK_TYPES).map(([kind, type]) => [type, row.model.groups[kind].length])),
    blocks: nodes.map(node => info(row, node)) });

  return Object.freeze({
    async listBlocks(workId) { return list(await load(workId)); },
    async readBlock(workId, blockId) {
      const row = await load(workId);
      return detail(row, select(row, blockId));
    },
    async writeBlock(workId, blockId, patch, expectedRevision) {
      checkRevision(expectedRevision);
      fields(patch, ['value', 'changes'], 'WORKSHOP_COPY_INPUT');
      if (Object.hasOwn(patch, 'value') === Object.hasOwn(patch, 'changes')) throw inputError('请提供 value 或 changes 中的一种补丁。');
      const row = await load(workId), node = select(row, blockId);
      if (row.current.revision !== expectedRevision) throw hostError('WORKSHOP_COPY_STALE', '工作副本已在别处修改，请重新读取后再应用');
      const changes = Object.hasOwn(patch, 'value') ? [{ path: node.path, value: patch.value }] : patch.changes;
      if (!Array.isArray(changes) || !changes.length) throw inputError('请提供至少一处字段修改。');
      const paths = new Set(walk(node).map(field => field.path));
      for (const change of changes) {
        fields(change, ['path', 'value'], 'WORKSHOP_COPY_INPUT');
        if (!Object.hasOwn(change, 'value') || !paths.has(change.path)) throw inputError('补丁路径须来自当前块详情，不能跨块修改。');
      }
      // 校验路径与生成差异必须使用同一份原文。只在本次写入内复用，保存仍由存储层原子核对修订。
      const inspection = createCardInspectionService({ workingCards: {
        read: () => row.current,
        save: input => workingCards.save({ ...input, edit: { ...input.edit,
          batchId: `${batchPrefix}${input.expectedRevision}:${input.edit.batchId}` } }),
      } });
      const saved = await inspection.writeBlocks({ scope: row.scope, expectedRevision, changes });
      const after = await load(workId);
      if (!saved.saved && after.current.revision !== expectedRevision)
        throw hostError('WORKSHOP_COPY_STALE', '工作副本已在别处修改，请重新读取后再应用');
      return { ...detail(after, after.byId.get(blockId)),
        ...(!after.byId.has(blockId) ? { revisions: after.revisions } : {}), saved: saved.saved, diff: saved.diff,
        committedRevision: saved.revision };
    },
    async revertBlock(workId, blockId, toRevision) {
      checkRevision(toRevision);
      const row = await load(workId);
      const node = row.byId.get(blockId) ?? (row.edit?.before.card
        ? nodesOf(inspectCardSource(row.edit.before.card)).flatMap(walk).find(item => item.blockId === blockId) : undefined);
      if (!node) throw missing();
      if (!revisionsOf(row, node).some(version => version.revision === toRevision))
        throw hostError('WORKSHOP_COPY_REVISION_UNAVAILABLE', '该修订没有可恢复的快照，目前只能撤回最近一个有效批次。');
      const batchNodes = [...row.nodes, ...nodesOf(inspectCardSource(row.edit.before.card))];
      const affectedBlockIds = [...new Set(batchNodes.filter(node => affected(row, node)).map(node => node.blockId))];
      const undone = await workingCards.undoEdit({ scope: row.scope, expectedRevision: row.current.revision });
      const after = await load(workId);
      return { ...detail(after, after.byId.get(blockId)), undone: true, committedRevision: undone.revision,
        revertScope: 'batch', affectedBlockIds };
    },
    async searchBlocks(workId, query) {
      const options = typeof query === 'string' ? { text: query } : query;
      fields(options, ['text', 'type', 'filter', 'offset', 'limit', 'expectedRevision'], 'WORKSHOP_COPY_INPUT');
      const { text = '', type, filter = 'all', offset = 0, limit, expectedRevision } = options;
      if (options.offset !== undefined || limit !== undefined) {
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 200)
          throw inputError('分页起点须为非负整数，每页可读取 1 至 200 项。');
      }
      if (offset > 0 || expectedRevision !== undefined) checkRevision(expectedRevision);
      if (typeof text !== 'string' || type !== undefined && !Object.values(WORKSHOP_CARD_BLOCK_TYPES).includes(type)
        || !['all', 'constant', 'keyword', 'recursive'].includes(filter)) throw inputError('请提供文本、六类块类型和支持的世界书筛选条件。');
      const row = await load(workId), needle = text.trim().toLocaleLowerCase();
      if (expectedRevision !== undefined && expectedRevision !== row.current.revision)
        throw hostError('WORKSHOP_COPY_STALE', '草稿已变化，请从第一页重新读取。');
      const selected = row.nodes.filter(node => (!type || WORKSHOP_CARD_BLOCK_TYPES[node.kind] === type)
        && (!needle || JSON.stringify(node).toLocaleLowerCase().includes(needle))
        && (filter === 'all' || node.kind === 'worldbook' && (filter === 'constant' && node.meta.constant
          || filter === 'keyword' && node.meta.constant === false || filter === 'recursive' && node.meta.recursive)));
      if (limit === undefined) return { ...list(row, selected), total: selected.length };
      return { ...list(row, selected.slice(offset, offset + limit)), total: selected.length,
        nextOffset: offset + limit < selected.length ? offset + limit : null };
    },
  });
}

function summaryOf(node) {
  const values = walk(node).filter(field => field.value !== null && typeof field.value !== 'object')
    .map(field => String(field.value));
  return values.join(' · ').replace(/\s+/gu, ' ').slice(0, 160);
}


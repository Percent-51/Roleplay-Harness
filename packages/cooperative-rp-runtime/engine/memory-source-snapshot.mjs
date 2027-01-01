// 当前世原提交来源的只读投影；不持久化修订、不计预算、不授权派发。
import { isDeepStrictEqual } from 'node:util';
import { copy, fail } from '../protocol.mjs';
import { Materials } from '../materials.mjs';
import { encounterWork } from '../encounters.mjs';
import { SNAPSHOT_KIND } from './committed-snapshot.mjs';
import { isMemoryCommittedReceipt } from './memory-committed-receipts.mjs';
import { isReadonlyJsonWitness } from '../../../harness-v1/execution-coordinator.mjs';

const histories = new WeakMap();
export function createMemorySourceSnapshotHistory() {
  const history = Object.freeze(Object.create(null));
  histories.set(history, { binding: undefined, prefix: [], memo: new Map(), rows: undefined,
    lastRecord: undefined, priorVersion: 0, firstSnapshot: true });
  return history;
}

const dimensions = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const kinds = Object.freeze({ setting: 'interpretation', event: 'observation', told: 'telling',
  belief: 'belief', state: 'historical-state' });
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const scopeKey = scope => {
  if (!scope || Object.keys(scope).sort().join(',') !== [...dimensions].sort().join(',') ||
    dimensions.some(key => !nonempty(scope[key]))) fail('MEMORY_SOURCE_SCOPE', '须由宿主准确绑定五维来源范围');
  return JSON.stringify(dimensions.map(key => scope[key]));
};
function synchronous(callback, input, label) {
  const value = callback(input);
  if (value?.then) {
    void Promise.resolve(value).catch(() => {});
    fail('MEMORY_SOURCE_BINDING', `${label}须同步返回原宿主证明`);
  }
  return value;
}
function cycleOf(work, state) {
  if (!work.rebirth) {
    if (state.lifecycle !== undefined) fail('MEMORY_SOURCE_CYCLE', '无轮回作品不能伪造生命周期');
    return ['fixed'];
  }
  if (!Number.isSafeInteger(state.lifecycle?.cycle) || state.lifecycle.cycle < 1)
    fail('MEMORY_SOURCE_CYCLE', '轮回来源缺少实际当前世身份');
  return ['rebirth', state.lifecycle.cycle];
}
function assertState(work, programs, state) {
  if (!state || !isDeepStrictEqual(state.work, work))
    fail('WORK_BINDING_MISMATCH', '记忆来源不是同一完整作品提交面');
  if (programs === undefined ? state.workProgram !== undefined :
    !isDeepStrictEqual(state.workProgram?.binding, programs.binding))
    fail('WORK_PROGRAM_BINDING_MISMATCH', '记忆来源不是同一完整程序绑定');
  if (!Array.isArray(state.records)) fail('MEMORY_SOURCE_SNAPSHOT', '来源提交面缺少完整原材料');
  return cycleOf(work, state);
}
function recordsById(records) {
  const rows = new Map();
  for (const record of records) {
    if (!nonempty(record?.id) || rows.has(record.id)) fail('MEMORY_SOURCE_SNAPSHOT', '原材料身份缺失或重复');
    if (!Object.hasOwn(kinds, record.kind)) fail('MEMORY_SOURCE_KIND', '原材料类型没有可信记忆映射', { kind: record.kind });
    if (!nonempty(record.text) || !Number.isSafeInteger(record.version) || record.version < 0)
      fail('MEMORY_SOURCE_SNAPSHOT', '原材料缺少完整原文或真实非负版本');
    rows.set(record.id, record);
  }
  return rows;
}
function sourceProjection(materials) {
  const records = recordsById(materials.state.records);
  const receiver = { role: 'narrate' }, visible = new Map(materials.visible(receiver).map(row => [row.id, row]));
  return new Map([...records].map(([id, record]) => [id, materials.canRead(receiver, record) ?
    { record, item: visible.get(id) } : null]));
}

// 仅在一次read内保相邻依赖；完整raw比较之后才复用，不能以同ID/版本号代替来源证明。
function projectedTransition(row, previous, cycle, receipt, firstSnapshot) {
  if (!row) return undefined;
  if (previous && isDeepStrictEqual(previous.cycle, cycle) &&
      (previous.row === row || isDeepStrictEqual(previous.row, row))) return previous;
  return { row, cycle: copy(cycle), revision: firstSnapshot && row.record.version === 0 ? 0 : receipt.version,
    receipt: copy(receipt) };
}
function incrementalProjection(work, state, options, previous, trustedPlain = false, cycle, receipt, firstSnapshot) {
  const records = recordsById(state.records), acquisitions = new Map();
  for (const row of state.acquisitions ?? []) {
    if (!acquisitions.has(row.sourceId)) acquisitions.set(row.sourceId, []);
    acquisitions.get(row.sourceId).push(row);
  }
  const memo = new Map(), changed = [], contextRecords = new Map();
  // Exact immutable parent pairs are compared once within this snapshot only.
  // No identity/ID/version substitutes for the first full-value comparison.
  let parentComparisons;
  function sameParents(prior, current) {
    if (prior.length !== current.length) return false;
    for (let index = 0; index < current.length; index++) {
      const left = prior[index], right = current[index];
      if (left === right) continue;
      if (left === null || right === null) return false;
      parentComparisons ??= new WeakMap();
      let rights = parentComparisons.get(left);
      if (!rights) { rights = new WeakMap(); parentComparisons.set(left, rights); }
      if (!rights.has(right)) rights.set(right, isDeepStrictEqual(left, right));
      if (!rights.get(right)) return false;
    }
    return true;
  }
  const entities = state.entities ?? Object.fromEntries(work.entities.filter(row => row.kind !== 'person').map(row => [row.id, {}]));
  for (const [id, record] of records) {
    const readable = record.readerVisible === true;
    const parents = readable ? record.sourceIds.map(sourceId => records.get(sourceId) ?? null) : [];
    // 原store只读JSON用完整序列化逐值比较，避免对每个旧record反复遍历Proxy描述符。
    // 键顺序差异至多重建，最终完整row严格相等仍决定revision；不是摘要或同ID信任。
    const sourceAcquisitions = acquisitions.get(id) ?? [];
    const playerEntityId = work.play.playerEntityId;
    const currentEntity = readable && record.kind === 'state' && record.entityIds.length === 1 && Object.hasOwn(entities, record.entityIds[0]);
    const prior = previous.get(id);
    let dependencies, raw;
    if (trustedPlain) {
      // Only the original deeply frozen private plain receipt can retain raw references.
      // Every receipt still checks complete record + parents + acquisitions; ID/version never proves equality.
      raw = { record, parents, acquisitions: sourceAcquisitions, playerEntityId, currentEntity };
      if (prior?.raw && prior.raw.playerEntityId === playerEntityId && prior.raw.currentEntity === currentEntity &&
          isDeepStrictEqual(prior.raw.record, record) && sameParents(prior.raw.parents, parents) &&
          isDeepStrictEqual(prior.raw.acquisitions, sourceAcquisitions)) {
        memo.set(id, { raw, row: prior.row, transition: projectedTransition(prior.row, prior.transition, cycle, receipt, firstSnapshot) }); continue;
      }
    } else {
      // Existing custom/no-cap complete validation and serialization contract stays unchanged.
      dependencies = JSON.stringify([record, parents, sourceAcquisitions, playerEntityId, currentEntity]);
      if (prior && prior.dependencies === dependencies) {
        memo.set(id, { dependencies, row: prior.row, transition: projectedTransition(prior.row, prior.transition, cycle, receipt, firstSnapshot) }); continue;
      }
    }
    memo.set(id, { ...(trustedPlain ? { raw } : { dependencies }), row: null }); changed.push(id); contextRecords.set(id, record);
    for (const parent of parents) if (parent) contextRecords.set(parent.id, parent);
  }
  if (changed.length) {
    const contextAcquisitions = [...contextRecords.keys()].flatMap(id => acquisitions.get(id) ?? []);
    const context = new Materials(work, { records: [...contextRecords.values()], acquisitions: contextAcquisitions, entities },
      { communications: [] }, 'memory-source-read', options);
    const receiver = { role: 'narrate' };
    const visibleIds = changed.filter(id => context.canRead(receiver, contextRecords.get(id)));
    const copiedRecords = new Map(context.state.records.map(row => [row.id, row]));
    for (const item of context.requireSources(receiver, visibleIds)) {
      const entry = memo.get(item.id);
      entry.row = { record: copiedRecords.get(item.id), item: copy(item) };
      entry.transition = projectedTransition(entry.row, previous.get(item.id)?.transition, cycle, receipt, firstSnapshot);
    }
  }
  return { memo };
}

function speakerDirectory(materials, scope) {
  const entities = new Map(materials.work.entities.map(entity => [entity.id, entity]));
  const entries = materials.narrativeEntities().filter(entity => entity.kind === 'person' &&
    nonempty(entity.name) && entity.name !== '现场接触过的人' && entities.get(entity.id)?.name === entity.name)
    .map(entity => ({ speakerId: entity.id, displayName: entity.name }));
  return { format: 'memory-v2-speaker-directory@1', scope: copy(scope), entries };
}

/** Host-private callbacks come from the original committed head and findCompleted ledger. */
export function createMemorySourceSnapshotAdapter({
  scope, work, workPrograms, materials, receiver, requestId, getHead, getReceipts, assertAuthority, readJsonWitness, history = createMemorySourceSnapshotHistory(),
} = {}) {
  const key = scopeKey(scope), identity = copy(scope), originalWork = copy(work);
  const programs = workPrograms === undefined ? undefined : { binding: copy(workPrograms.binding) };
  if (!receiver || Object.keys(receiver).join(',') !== 'role' || receiver.role !== 'narrate')
    fail('MEMORY_SOURCE_RECEIVER', '首版记忆来源只允许受信当前叙事岗位');
  if (identity.workId !== originalWork.id || !nonempty(requestId) || !(materials instanceof Materials) ||
    materials.prefix !== requestId ||
    [getHead, getReceipts, assertAuthority].some(callback => typeof callback !== 'function'))
    fail('MEMORY_SOURCE_BINDING', '需要原Materials、原提交读口及同步本请求授权');
  const projectionOptions = Object.freeze({ observationBasis: materials.observationBasis });
  const savedHistory = histories.get(history);
  if (!savedHistory) fail('MEMORY_SOURCE_BINDING', '来源history须由原宿主创建');
  const historyBinding = { scope: identity, work: originalWork, ...(programs === undefined ? {} : { programs }),
    observationBasis: projectionOptions.observationBasis };
  if (savedHistory.binding && !isDeepStrictEqual(savedHistory.binding, historyBinding))
    fail('MEMORY_SOURCE_CHANGED', '来源history的范围、作品或投影选项已改变');
  const liveWork = copy(materials.work);
  const authority = () => synchronous(assertAuthority, { scope: copy(identity), requestId, receiver: { role: 'narrate' } }, '来源授权');
  const readHead = () => {
    const rawHead = synchronous(getHead, undefined, '当前head');
    const head = readJsonWitness === undefined ? copy(rawHead) : synchronous(readJsonWitness, rawHead, '原私有JSON见证');
    if (!Number.isSafeInteger(head?.version) || head.version < 1 || head.record?.kind !== SNAPSHOT_KIND ||
      !nonempty(head.record.requestId)) fail('MEMORY_SOURCE_SNAPSHOT', '需要已实际提交的当前head');
    assertState(originalWork, programs, head.record.state);
    return head;
  };
  const assertLiveMaterials = (head, expectedRows) => {
    if (!Object.is(materials.observationBasis, projectionOptions.observationBasis))
      fail('MEMORY_SOURCE_CHANGED', '本请求活材料的叙事来源投影选项已改变');
    const expectedCycle = assertState(originalWork, programs, head.record.state);
    if (!isDeepStrictEqual(cycleOf(originalWork, materials.state), expectedCycle) ||
      !isDeepStrictEqual(materials.state.work, originalWork) ||
      !isDeepStrictEqual(materials.work, liveWork) ||
      !isDeepStrictEqual(materials.work, encounterWork(originalWork, materials.state)))
      fail('MEMORY_SOURCE_CHANGED', '本请求活材料的作品或当前世已改变');
    if (programs === undefined ? materials.state.workProgram !== undefined :
      !isDeepStrictEqual(materials.state.workProgram?.binding, programs.binding))
      fail('WORK_PROGRAM_BINDING_MISMATCH', '活材料的程序绑定已改变');
    const liveRows = sourceProjection(materials);
    for (const [id, row] of expectedRows) if (!isDeepStrictEqual(liveRows.get(id), row))
      fail('MEMORY_SOURCE_CHANGED', '已提交可读原文在活材料中改变或撤权', { sourceId: id });
  };

  return Object.freeze({
    readSnapshot({ scope: requestedScope = identity, signal } = {}) {
      if (scopeKey(requestedScope) !== key) fail('MEMORY_SOURCE_SCOPE', '不能读取另一来源范围');
      signal?.throwIfAborted(); authority();
      const head = readHead(), cycle = cycleOf(originalWork, head.record.state);
      const completed = synchronous(getReceipts, { scope: copy(identity) }, '原提交回执');
      if (!Array.isArray(completed) || !completed.length) fail('MEMORY_SOURCE_RECEIPT', '来源缺少原append-only提交回执');
      if (completed.length < savedHistory.prefix.length) fail('MEMORY_SOURCE_RECEIPT', '原提交history prefix已缩短');
      for (let i = 0; i < savedHistory.prefix.length; i++) {
        const expected = savedHistory.prefix[i], actual = completed[i];
        const same = expected.original === actual && isMemoryCommittedReceipt(actual) ||
          expected.original !== undefined && isDeepStrictEqual(expected.original, actual) ||
          expected.original === undefined && (expected.signature === JSON.stringify(actual) || isDeepStrictEqual(expected.value, actual));
        if (!same)
          fail('MEMORY_SOURCE_RECEIPT', '原提交history prefix逐值已漂移');
      }
      let { priorVersion, lastRecord, rows, firstSnapshot } = savedHistory;
      let memo = new Map(savedHistory.memo);
      const prefix = [...savedHistory.prefix];
      for (const value of completed.slice(prefix.length)) {
        const receipt = value?.receipt;
        if (!receipt || receipt.instanceId !== identity.sessionId || receipt.requestId !== value.requestId ||
          value.version !== receipt.version || !Number.isSafeInteger(receipt.version) ||
          receipt.version <= priorVersion || receipt.version > head.version || !Array.isArray(value.worldRecords))
          fail('MEMORY_SOURCE_RECEIPT', '来源回执不是同实例的准确递增原提交');
        priorVersion = receipt.version;
        for (const record of value.worldRecords.filter(row => row?.kind === SNAPSHOT_KIND)) {
          if (record.requestId !== value.requestId) fail('MEMORY_SOURCE_RECEIPT', 'snapshot与原提交request身份不同');
          if (firstSnapshot && (receipt.version !== 1 || value.hasTurn !== false))
            fail('MEMORY_SOURCE_RECEIPT', '来源历史缺少原初始化提交snapshot');
          // getReceipts来自原已验证JSON提交读口；只在变更Materials context中复制proof原文。
          const state = record.state;
          const recordCycle = assertState(originalWork, programs, state);
          const projected = incrementalProjection(encounterWork(originalWork, state), state, projectionOptions, memo,
            isMemoryCommittedReceipt(value) && isReadonlyJsonWitness(value), recordCycle, receipt, firstSnapshot);
          memo = projected.memo; lastRecord = record; firstSnapshot = false;
        }
        prefix.push({ original: isMemoryCommittedReceipt(value) ? value : undefined,
          value: isMemoryCommittedReceipt(value) ? undefined : copy(value),
          signature: isMemoryCommittedReceipt(value) ? undefined : JSON.stringify(value) });
      }
      if (!isDeepStrictEqual(lastRecord, head.record)) fail('MEMORY_SOURCE_RECEIPT', '原回执最后snapshot与当前head不同');
      rows = new Map([...memo].map(([id, value]) => [id, value.row]));
      assertLiveMaterials(head, rows);
      const items = [];
      for (const [id, row] of rows) {
        if (!row) continue;
        const sourceId = JSON.stringify(['cooperative-material', cycle, id]), transition = memo.get(id).transition;
        if (!transition || !isDeepStrictEqual(transition.cycle, cycle) || !isDeepStrictEqual(transition.row, row)) fail('MEMORY_SOURCE_RECEIPT', '当前来源缺少连续真实transition');
        items.push({ sourceId, ref: { ...copy(identity), sourceId, revision: transition.revision },
          active: true, audience: 'public-narrative', kind: kinds[row.record.kind],
          speaker: row.record.speakerId ?? `material:${row.record.kind}`, text: row.record.text, order: items.length,
          provenance: { sourceId: id, materialVersion: row.record.version, cycle: copy(cycle),
            receipt: copy(transition.receipt), material: copy(row.item) } });
      }
      const capturedSpeakerDirectory = speakerDirectory(materials, identity);
      signal?.throwIfAborted(); authority();
      if (!isDeepStrictEqual(readHead(), head)) fail('MEMORY_SOURCE_CHANGED', '读取来源期间当前head已改变');
      // 只存已核原append-only prefix的派生fold；返回prepared仍绑定本次head/live/authority。
      Object.assign(savedHistory, { binding: historyBinding, prefix, priorVersion, lastRecord: JSON.parse(JSON.stringify(lastRecord)), rows,
        firstSnapshot, memo });
      return { items: JSON.parse(JSON.stringify(items)), speakerDirectory: copy(capturedSpeakerDirectory),
        assertCurrent({ signal: checkSignal = signal } = {}) {
        checkSignal?.throwIfAborted(); authority();
        if (!isDeepStrictEqual(readHead(), head)) fail('MEMORY_SOURCE_CHANGED', 'prepared来源的原提交head已改变');
        assertLiveMaterials(head, rows);
        if (!isDeepStrictEqual(speakerDirectory(materials, identity), capturedSpeakerDirectory))
          fail('MEMORY_SOURCE_CHANGED', 'prepared说话人公开目录已改变');
        checkSignal?.throwIfAborted(); authority();
      } };
    },
  });
}

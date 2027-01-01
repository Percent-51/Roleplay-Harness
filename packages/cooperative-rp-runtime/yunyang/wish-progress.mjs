import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copy, fail, keys, text, ids } from '../protocol.mjs';
import { validateYunyangContent } from './import-content.mjs';
import { createWorkPrograms } from '../work-programs.mjs';

const FORMAT = 'yunyang-independent-wish-progress@1';
const dimensions = ['德', '智', '体', '美', '劳'];
const relationships = ['初识', '熟识', '信任', '亲近'];
export async function importWishProgressMaterial({ gameRoot, content, loadModule = url => import(url.href) }) {
  const bundle = validateYunyangContent(content), root = await realpath(gameRoot);
  if (basename(root) !== 'game' || basename(dirname(root)) !== '云养独立版') fail('YUNYANG_SOURCE_MISMATCH', '只接受云养独立版/game');
  const { stageGate, stageRelGate, wishDoubt } = await loadModule(pathToFileURL(join(root, 'engine/wishes.js')));
  const characters = Object.fromEntries(bundle.characters.map(({ heroine, wishes }) => [heroine.id, {
    actorId: `heroine-${heroine.id.toLowerCase()}`,
    wishes: Object.fromEntries(wishes.wishes.map(wish => [wish.id, {
      requiresReveal: wish.requiresReveal ?? null,
      stages: Object.fromEntries([1, 2, 3].map(stage => [stage, { dims: stageGate(heroine.id, wish, stage),
        relationship: stageRelGate({ relationship_stage: '初识' }, wish, stage)?.need ?? null }])),
    }])),
  }]));
  const doubts = [1, 2, 3].map(stage => ({ stage, levels: [0, 20, 50].map(progress => ({ progress,
    reason: wishDoubt({ truth_progress: progress, truth_revealed: false }, stage) })) }));
  return validateWishProgressMaterial({ format: FORMAT, source: { kind: 'yunyang-independent', module: 'engine/wishes.js',
    exports: ['stageGate', 'stageRelGate', 'wishDoubt'] }, characters, doubts }, bundle);
}

export function validateWishProgressMaterial(value, content) {
  const bundle = validateYunyangContent(content);keys(value, ['format', 'source', 'characters', 'doubts'], 'wishProgress');
  if (value.format !== FORMAT) fail('YUNYANG_WISH_PROGRESS_INVALID', '不是原心愿推进规则');
  for (const { heroine, wishes } of bundle.characters) {
    const rules = value.characters?.[heroine.id];
    if (rules?.actorId !== `heroine-${heroine.id.toLowerCase()}`) fail('YUNYANG_WISH_PROGRESS_INVALID', '人物规则身份不一致');
    for (const wish of wishes.wishes) {
      const rule = rules.wishes?.[wish.id];
      if (!rule || rule.requiresReveal !== null && (!Number.isSafeInteger(rule.requiresReveal) || rule.requiresReveal < 1 || rule.requiresReveal > 3))
        fail('YUNYANG_WISH_PROGRESS_INVALID', '缺心愿或坦白门槛');
      for (const stage of [1, 2, 3]) {
        const gate = rule.stages?.[stage];
        if (!gate || gate.relationship !== null && !relationships.includes(gate.relationship)) fail('YUNYANG_WISH_PROGRESS_INVALID', '阶段关系门槛无效');
        keys(gate.dims, dimensions, 'wishProgress.dims');
        if (Object.values(gate.dims).some(n => !Number.isSafeInteger(n) || n < 0 || n > 100)) fail('YUNYANG_WISH_PROGRESS_INVALID', '五维门槛无效');
      }
    }
  }
  if (!Array.isArray(value.doubts) || value.doubts.length !== 3) fail('YUNYANG_WISH_PROGRESS_INVALID', '缺怀疑规则');
  for (const [index, row] of value.doubts.entries()) {
    if (row.stage !== index + 1 || !Array.isArray(row.levels) || row.levels.length !== 3 ||
      row.levels.some((entry, i) => entry.progress !== [0, 20, 50][i] || typeof entry.reason !== 'string'))
      fail('YUNYANG_WISH_PROGRESS_INVALID', '怀疑规则阶段或数值无效');
  }
  return copy(value);
}

// 只接受宿主已经采用且本人有读权的当前来源；这不是UI动作或文本正则更新器。
export function applyAdoptedWishChanges(state, changes, evidence, material) {
  keys(evidence, ['requestId', 'actorId', 'sourceIds', 'records', 'worldTime', 'date'], 'wishProgressEvidence');
  text(evidence.requestId, 'evidence.requestId');text(evidence.actorId, 'evidence.actorId');ids(evidence.sourceIds, 'evidence.sourceIds');
  if (!Number.isSafeInteger(evidence.worldTime) || evidence.worldTime < 0 || typeof evidence.date !== 'string' || !Array.isArray(evidence.records))
    fail('YUNYANG_WISH_PROGRESS_INVALID', '宿主时间或来源集合无效');
  const rules = material.characters?.[state.heroineId];
  if (material.format !== FORMAT || rules?.actorId !== evidence.actorId) fail('YUNYANG_WISH_PROGRESS_INVALID', '不是本人的心愿采用');
  if (!Array.isArray(changes)) fail('YUNYANG_WISH_PROGRESS_INVALID', '变化须为数组');
  if (!relationships.includes(state.relationshipStage) || typeof state.truthRevealed !== 'boolean' ||
    !Number.isSafeInteger(state.truthProgress) || state.truthProgress < 0 || state.truthProgress > 100)
    fail('YUNYANG_WISH_PROGRESS_INVALID', '关系或真相状态无效');
  const originals = new Map(evidence.records.map(record => [record.id, record])), adopted = new Set(evidence.sourceIds), seen = new Set();
  for (const change of changes) {
    keys(change, ['wishId', 'delta', 'reason', 'sourceIds'], 'wishChange');text(change.wishId, 'wishChange.wishId');text(change.reason, 'wishChange.reason');
    ids(change.sourceIds, 'wishChange.sourceIds');
    const record = state.wishes?.[change.wishId];
    if (![1, -1].includes(change.delta) || seen.has(change.wishId) || !rules.wishes[change.wishId] || !record ||
      !Number.isSafeInteger(record.stage) || record.stage < 0 || record.stage > 3 || !Array.isArray(record.claimable) || !Array.isArray(record.claimed))
      fail('YUNYANG_WISH_PROGRESS_INVALID', '变化须对应本作心愿，一轮最多一步，原阶段合法');
    if (!change.sourceIds.length || change.sourceIds.some(id => {
      const source = originals.get(id);
      return !adopted.has(id) || !source || !['event', 'state', 'told'].includes(source.kind) ||
        !source.knownBy?.includes(evidence.actorId) || !Number.isSafeInteger(source.time) || source.time > evidence.worldTime;
    })) fail('YUNYANG_WISH_EVIDENCE_INVALID', '只采用本轮新发表且本人实际可读的变化来源');
    seen.add(change.wishId);
  }
  const next = copy(state), results = [];
  for (const change of changes) {
    const record = next.wishes[change.wishId], rule = rules.wishes[change.wishId], from = record.stage;
    if (record.lastProgressRequestId === evidence.requestId) { results.push({ wishId: change.wishId, status: 'duplicate', from, to: from });continue; }
    const target = Math.max(0, Math.min(3, from + change.delta));
    if (target === from) { results.push({ wishId: change.wishId, status: 'unchanged', from, to: from });continue; }
    const note = change.reason.trim().slice(0, 120);let blocked = '';
    if (target > from) {
      if (!next.truthRevealed) {
        const thresholds = material.doubts.find(row => row.stage === target).levels;
        blocked = [...thresholds].reverse().find(row => next.truthProgress >= row.progress)?.reason ?? '';
      }
      if (!blocked && rule.requiresReveal && target >= rule.requiresReveal && !next.truthRevealed) blocked = '需要你先向她坦白';
      const gate = rule.stages[target];
      if (!blocked && gate.relationship && relationships.indexOf(next.relationshipStage) < relationships.indexOf(gate.relationship))
        blocked = `关系还停在${next.relationshipStage}，这一步要到${gate.relationship}`;
      const short = Object.entries(gate.dims).filter(([key, need]) => (next.dims[key] ?? 0) < need);
      if (!blocked && short.length) blocked = short.map(([key, need]) => `${key}≥${need}`).join('、');
      record.blocked = blocked;
    }
    record.note = note;record.lastProgressRequestId = evidence.requestId;record.progressSourceIds = copy(change.sourceIds);
    if (blocked) { results.push({ wishId: change.wishId, status: 'blocked', from, to: from, reason: blocked });continue; }
    if (target > from) {
      if (!record.claimable.includes(target) && !record.claimed.includes(target)) record.claimable.push(target);
    } else record.claimable = record.claimable.filter(stage => stage <= target);
    record.stage = target;record.updated = evidence.date;
    if (target === 3) record.finishedAt = evidence.date;
    results.push({ wishId: change.wishId, status: 'candidate', from, to: target, sourceIds: copy(change.sourceIds) });
  }
  return { state: next, results };
}

// 采用桥绑定真实证据后才创建此私有scope；不向作品UI发布内部推进动作。
// 原program岗位只传operationId，阶段/奖励/完整状态都不能由tool参数指定。
export function beginAdoptedWishProgram({ programId, programVersion, state, requestId, baseVersion, operationId, changes, evidence, material }) {
  if (evidence.requestId !== requestId) fail('YUNYANG_WISH_EVIDENCE_INVALID', '变化证据必须属于原当前请求');
  const acceptedEvidence = copy(evidence), acceptedRules = copy(material);
  const programs = createWorkPrograms({ id: programId, version: programVersion,
    actions: [{ id: 'wish.progress', description: '仅按本次已采用本人变化的真实来源结算心愿阶段，不领取或伪造行动。',
      inputSchema: { type: 'object', properties: { changes: { type: 'array', items: { type: 'object',
        properties: { wishId: { type: 'string' }, delta: { type: 'integer', enum: [-1, 1] }, reason: { type: 'string' },
          sourceIds: { type: 'array', items: { type: 'string' } } }, required: ['wishId', 'delta', 'reason', 'sourceIds'], additionalProperties: false } } },
        required: ['changes'], additionalProperties: false } }], views: [], implementations: { actions: { 'wish.progress'(current, args) {
      const result = applyAdoptedWishChanges(current, args.changes, acceptedEvidence, acceptedRules);
      return { status: 'candidate', state: result.state, result: { changes: result.results } };
    } }, views: {} } });
  return programs.begin({ state, requestId, baseVersion, operation: { id: operationId, actionId: 'wish.progress', args: { changes } } });
}

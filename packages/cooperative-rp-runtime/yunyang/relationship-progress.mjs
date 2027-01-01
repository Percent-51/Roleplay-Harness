import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { copy, fail, keys, text } from '../protocol.mjs';
import { createAdoptedWorkPrograms } from '../adopted-work-programs.mjs';
import { validateYunyangContent } from './import-content.mjs';

const FORMAT = 'yunyang-independent-relationship@1';
const stages = ['初识', '熟识', '信任', '亲近'];
const canonKeys = { 初识: '初识与观察', 熟识: '建立信任', 信任: '建立信任', 亲近: '亲密协商' };
export const RELATIONSHIP_RULE = '只按本轮真实共同互动判断自然好感和信任变化；未定可省略，零增量也可记录有意义的相处。'
  + '手机操作、礼物出现、领取、预约或内部调用次数不算相处；同一礼物／任务收益不重复提自然增量。'
  + 'sourceRefs只引实际共同事件／状态或已经发表、玩家收到的本人交流，不拿计划和自称签兑现。'
  + '阶段由程序判，不指定最终数值、阶段或次数；阶段不是当场同意、永久亲密许可、坦白或心愿完成。';

function invalid(message) { fail('YUNYANG_RELATIONSHIP_INVALID', message); }
function integer(value, min, max) { if (!Number.isSafeInteger(value) || value < min || value > max) invalid('关系数值或次数无效'); }
export function validateRelationshipMaterial(value) {
  keys(value, ['format', 'source', 'stages', 'gates', 'rules', 'naturalStep'], 'relationshipMaterial');
  if (value.format !== FORMAT || JSON.stringify(value.stages) !== JSON.stringify(stages)) invalid('缺原关系阶段');
  keys(value.gates, stages.slice(1), 'relationship.gates');keys(value.rules, stages, 'relationship.rules');
  keys(value.naturalStep, ['affinity', 'trust'], 'relationship.naturalStep');
  for (const stage of stages) {
    text(value.rules[stage], 'relationship.rule');
    if (stage === stages[0]) continue;
    keys(value.gates[stage], ['affinity', 'trust', 'turns'], 'relationship.gate');
    integer(value.gates[stage].affinity, 0, 100);integer(value.gates[stage].trust, 0, 100);integer(value.gates[stage].turns, 1, Number.MAX_SAFE_INTEGER);
  }
  for (const amount of Object.values(value.naturalStep)) integer(amount, 1, 50);
  return copy(value);
}

// Static trusted import. The original arithmetic is measured locally, never inferred from a model.
export async function importRelationshipMaterial({ gameRoot, loadModule = url => import(url.href) }) {
  const root = await realpath(gameRoot);
  if (basename(root) !== 'game' || basename(dirname(root)) !== '云养独立版') fail('YUNYANG_SOURCE_MISMATCH', '只接受云养独立版/game');
  const [relationship, stateModule] = await Promise.all(['engine/relationship.js', 'engine/state.js']
    .map(relative => loadModule(pathToFileURL(join(root, relative)))));
  if (typeof stateModule.applyPatch !== 'function') invalid('缺原自然数值结算函数');
  const initial = { heroine_id: 'C11', dims: Object.fromEntries(['德', '智', '体', '美', '劳'].map(key => [key, 50])), affinity: 50, trust: 50 };
  const up = stateModule.applyPatch(copy(initial), { affinity: 100, trust: 100 }), down = stateModule.applyPatch(copy(initial), { affinity: 0, trust: 0 });
  const naturalStep = Object.fromEntries(['affinity', 'trust'].map(key => {
    const amount = up[key] - 50;if (amount !== 50 - down[key]) invalid('原自然关系增量不是对称范围');return [key, amount];
  }));
  return validateRelationshipMaterial({ format: FORMAT, source: { kind: 'yunyang-independent', modules: ['engine/relationship.js', 'engine/state.js'],
    exports: ['STAGES', 'STAGE_GATES', 'STAGE_RULES', 'applyPatch'] }, stages: relationship.STAGES,
  gates: relationship.STAGE_GATES, rules: relationship.STAGE_RULES, naturalStep });
}

export function settleRelationshipStage(state, worldTime = null) {
  const material = state.relationshipMaterial, progress = state.relationshipProgress;
  if (!material || material.heroineId !== state.heroineId || !progress || !stages.includes(state.relationshipStage)) invalid('须为同版关系账');
  integer(state.affinity, 0, 100);integer(state.trust, 0, 100);integer(progress.interactions, 0, Number.MAX_SAFE_INTEGER);
  const from = state.relationshipStage;let to = from;
  for (const stage of stages.slice(1)) {
    const gate = material.gates[stage];
    if (stages.indexOf(stage) > stages.indexOf(to) && state.affinity >= gate.affinity && state.trust >= gate.trust && progress.interactions >= gate.turns) to = stage;
  }
  if (to === from) return state;
  return { ...state, relationshipStage: to, relationshipProgress: { ...progress, stageChange: { from, to, worldTime } } };
}

// Normalize existing numerical settlements without creating an interaction or changing receipts.
export function settleRelationshipCandidate(result, worldTime) {
  return result.status === 'candidate' ? { ...result, state: settleRelationshipStage(result.state, worldTime) } : result;
}
export function withRelationshipStageSettlement(program) {
  return { ...program, begin(options) {
    const scope = program.begin(options);
    return { ...scope, candidate() {
      const candidate = scope.candidate();
      return candidate.receipt.status === 'candidate' ? { ...candidate,
        state: settleRelationshipStage(candidate.state, options.worldTime) } : candidate;
    } };
  } };
}

export function applyRelationshipInteraction(state, args, evidence) {
  keys(args, ['affinityDelta', 'trustDelta', 'reason'], 'relationship.interaction');text(args.reason, 'relationship.reason');
  const material = state.relationshipMaterial, progress = state.relationshipProgress;
  if (!material || material.heroineId !== state.heroineId || evidence.actorId !== `heroine-${state.heroineId.toLowerCase()}` || !progress)
    invalid('须为当前人物的同版关系账');
  for (const key of ['affinity', 'trust']) { integer(state[key], 0, 100);integer(args[`${key}Delta`], -material.naturalStep[key], material.naturalStep[key]); }
  integer(progress.interactions, 0, Number.MAX_SAFE_INTEGER - 1);
  if (!stages.includes(state.relationshipStage)) invalid('当前关系阶段无效');
  text(evidence.requestId, 'relationship.requestId');integer(evidence.worldTime, 0, Number.MAX_SAFE_INTEGER);
  if (!Array.isArray(evidence.sourceIds) || !evidence.sourceIds.length || !Array.isArray(evidence.records) || evidence.sourceIds.some(id => {
    const source = evidence.records.find(row => row.id === id);
    if (!source || !source.knownBy?.includes(evidence.actorId) || !source.knownBy.includes('player') || !Number.isSafeInteger(source.time) || source.time > evidence.worldTime) return true;
    if (source.kind === 'told') return source.speakerId !== evidence.actorId && source.speakerId !== 'player';
    return !['event', 'state'].includes(source.kind) || !source.entityIds?.includes(evidence.actorId) || !source.entityIds.includes('player');
  })) fail('WORK_UPDATE_SOURCE_INVALID', '关系只依据双方实际可知的共同互动或真实交流');
  if (progress.lastRequestId === evidence.requestId) return { status: 'rejected', code: 'RELATIONSHIP_ALREADY_SETTLED', result: { counted: false } };
  const next = copy(state), from = state.relationshipStage;
  for (const key of ['affinity', 'trust']) next[key] = Math.min(100, Math.max(0, state[key] + args[`${key}Delta`]));
  const interactions = progress.interactions + 1;
  next.relationshipProgress = { interactions, lastRequestId: evidence.requestId, worldTime: evidence.worldTime,
    sourceIds: copy(evidence.sourceIds), reason: args.reason.trim().slice(0, 160),
    stageChange: null };
  const settled = settleRelationshipStage(next, evidence.worldTime);
  return { status: 'candidate', state: settled, result: { counted: true, from, to: settled.relationshipStage,
    affinityDelta: next.affinity - state.affinity, trustDelta: next.trust - state.trust } };
}

export function prepareYunyangRelationshipProgress({ content, heroineId, material: value }) {
  const bundle = validateYunyangContent(content), rules = validateRelationshipMaterial(value), row = bundle.characters.find(row => row.heroine.id === heroineId);
  if (!row || !stages.includes(row.heroine.initial.relationship_stage)) invalid('缺本人的原初始关系');
  const boundaries = Object.fromEntries(stages.map(stage => { const boundary = row.canon.rel?.[canonKeys[stage]];text(boundary, 'relationship.canon');return [stage, boundary]; }));
  const material = { ...rules, heroineId, boundaries }, actorId = `heroine-${heroineId.toLowerCase()}`;
  const update = { id: 'relationship.interaction', sourceKinds: ['event', 'state', 'told'], description: RELATIONSHIP_RULE,
    inputSchema: { type: 'object', properties: { affinityDelta: { type: 'integer', enum: Array.from({ length: rules.naturalStep.affinity * 2 + 1 }, (_, i) => i - rules.naturalStep.affinity) },
      trustDelta: { type: 'integer', enum: Array.from({ length: rules.naturalStep.trust * 2 + 1 }, (_, i) => i - rules.naturalStep.trust) }, reason: { type: 'string' } },
    required: ['affinityDelta', 'trustDelta', 'reason'], additionalProperties: false } };
  const adoptedPrograms = createAdoptedWorkPrograms({ id: `yunyang-relationship-${heroineId.toLowerCase()}`, version: '1', updates: [update],
    actors: { [actorId]: [update.id] }, implementations: { [update.id]: applyRelationshipInteraction } });
  return { adoptedPrograms, initial: { relationshipMaterial: copy(material), relationshipProgress: { interactions: 0, lastRequestId: null,
    worldTime: null, sourceIds: [], reason: '', stageChange: null } },
  read(state, { forActor = false } = {}) {
    if (state.heroineId !== heroineId || state.relationshipMaterial?.heroineId !== heroineId) invalid('不能读其他人物的关系账');
    const current = { stage: state.relationshipStage, affinity: state.affinity, trust: state.trust };
    return forActor ? { ...current, rule: RELATIONSHIP_RULE, currentBoundary: state.relationshipMaterial.boundaries[current.stage],
      stageRule: state.relationshipMaterial.rules[current.stage] } : current;
  } };
}

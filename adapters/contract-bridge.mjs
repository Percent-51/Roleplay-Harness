import {
  validateResolution, validateToolResult, validateEvent,
  validateObservation, validateCommitReceipt
} from '../src/validate.mjs';
import { assertObservationSource, assertResolutionToolResultConsistency } from '../src/invariants.mjs';

let sequence = 0;
let observationSequence = 0;

function nextEventId(project, clock) {
  sequence += 1;
  return `evt-${project}-${clock}-${sequence}`;
}

function nextObservationId(project, clock) {
  observationSequence += 1;
  return `obs-${project}-${clock}-${observationSequence}`;
}

function observationChannel(fact, itemName) {
  if (['sight', 'sound', 'smell', 'touch'].includes(fact?.sense)) return fact.sense;
  if (fact?.type === 'take' && itemName && String(fact.text || '').includes(itemName)) return 'touch';
  if (fact?.type === 'fact' && itemName && String(fact.text || '').includes(itemName)) return 'touch';
  return null;
}

function observationsForTake({ project, state, event, before, itemId, itemName, facts }) {
  const out = [];
  const seen = new Set();
  for (const fact of Array.isArray(facts) ? facts : []) {
    if (!fact || fact.visible === false || fact.type === 'death') continue;
    if (typeof fact.text !== 'string' || !fact.text.trim()) continue;
    const channel = observationChannel(fact, itemName);
    if (!channel) continue;
    const text = fact.text.trim();
    if (seen.has(text)) continue;
    seen.add(text);
    const observation = {
      id: nextObservationId(project, event.clock),
      observerId: 'player',
      channel,
      fact: text,
      // 只取本次动作事实；默认时间用动作完成时刻，不把期间 worldFacts 混进来。
      clock: Number.isInteger(fact.clock) ? fact.clock : event.clock,
      sourceEventId: event.id,
      confidence: 1,
      subjectId: itemId,
      placeId: before.location
    };
    validateObservation(observation);
    assertObservationSource(observation, {
      eventExists: (id) => id === event.id
    });
    out.push(observation);
  }
  return out;
}

function vitalsOf(run) {
  return {
    essence: Number.isFinite(run?.essence?.current) ? run.essence.current : null,
    satiety: Number.isFinite(run?.vitals?.satiety) ? run.vitals.satiety : null,
    health: Number.isFinite(run?.vitals?.health) ? run.vitals.health : null
  };
}

function vitalsDelta(before, after) {
  const out = {};
  for (const key of ['essence', 'satiety', 'health']) {
    if (!Number.isFinite(before?.[key]) || !Number.isFinite(after?.[key])) continue;
    const delta = after[key] - before[key];
    // 保留实际前后差值；不把小额成本四舍五入到 0。
    if (!Number.isFinite(delta) || delta === 0) continue;
    out[key] = delta;
  }
  return out;
}

/**
 * 把两个旧项目各自的 move/crawl + tick 结果映射成共同契约。
 * 这是 adapter 层的结果，不修改旧项目状态机。
 *
 * 版本口径统一用旧状态已有的 run.turn；分钟数只放在 gameMinutes/delta.minutes。
 * noise/light 的 0 是未映射占位，不是实测静音。
 */
export function bridgeMove({ project, state, originalAction, before, step }) {
  const afterLocation = state.run?.player?.location;
  const worldId = state.world?.houseId || state.world?.id || project;
  const minutes = Math.max(0, Number(state.run?.clock || 0) - Number(before.clock || 0));
  const moved = Boolean(afterLocation && afterLocation !== before.location);
  const dead = Boolean(step?.death) || state.run?.lifecycle?.status === 'dead';
  const failReason = step?.resolved?.failReason || null;
  const goal = !moved ? 'blocked' : dead ? 'partial' : 'completed';
  const commit = moved ? 'committed' : 'none';
  const reason = dead ? 'death' : (failReason || (moved ? 'ok' : 'blocked'));
  const vitals = vitalsDelta(before.vitals, vitalsOf(state.run));

  const resolution = {
    access: 'understood',
    goal,
    commit,
    narration: 'pending',
    reason,
    source: 'rule'
  };
  const toolResult = {
    access: 'understood',
    goal,
    commit,
    narration: 'pending',
    reason,
    tool: 'move',
    delta: {
      ...(moved ? { location: afterLocation } : {}),
      ...(minutes > 0 ? { minutes } : {}),
      ...(Object.keys(vitals).length ? { vitals } : {}),
      ...(dead ? { flags: ['dead'] } : {})
    }
  };
  validateResolution(resolution);
  validateToolResult(toolResult);
  assertResolutionToolResultConsistency(resolution, toolResult);

  if (!moved) {
    return { state, resolution, toolResult, receipt: null, event: null, observations: [] };
  }

  const effect = { type: 'state.set', entityId: 'player', path: 'location', value: afterLocation };
  const event = {
    id: nextEventId(project, state.run.clock),
    clock: state.run.clock,
    actorId: 'player',
    actionType: 'move',
    placeId: before.location,
    effects: [effect],
    byproducts: { noise: 0, light: 0, timeMinutes: minutes },
    witnessIds: [],
    source: 'action'
  };
  validateEvent(event);

  const receipt = {
    worldId,
    branchId: 'adapter-main',
    requestId: `adapter-${project}-${before.clock}`,
    segmentId: event.id,
    stateVersionBefore: String(before.version),
    stateVersionAfter: String(state.run.turn ?? 0),
    gameMinutes: minutes,
    action: {
      type: 'move',
      actorId: 'player',
      from: before.location,
      to: afterLocation,
      minutes
    },
    result: { goal, reason },
    costs: {
      minutes,
      noise: 0,
      ...(Object.keys(vitals).length ? { vitals } : {})
    },
    effects: [effect],
    events: [event],
    observations: [],
    policyVersion: 'adapter-0.1',
    createdAt: new Date().toISOString()
  };
  validateCommitReceipt(receipt);

  return { state, resolution, toolResult, receipt, event, observations: [] };
}

export function captureBefore(state) {
  return {
    clock: Number(state.run?.clock || 0),
    location: state.run?.player?.location ?? null,
    version: Number(state.run?.turn ?? 0),
    vitals: vitalsOf(state.run)
  };
}

/**
 * 把两个旧项目各自的取得物品动作映射成共同 take。
 * 来源减少量必须与随身增加量一致；不按输入猜成功。
 */
export function bridgeTake({
  project, state, before, step, sourceId, itemId, itemName,
  sourceBefore, sourceAfter, inventoryBefore, inventoryAfter,
  facts = []
}) {
  const worldId = state.world?.houseId || state.world?.id || project;
  const minutes = Math.max(0, Number(state.run?.clock || 0) - Number(before.clock || 0));
  const sourceDelta = Number(sourceAfter) - Number(sourceBefore);
  const acquiredQuantity = -sourceDelta;
  const acquired = acquiredQuantity > 0;
  const dead = Boolean(step?.death) || state.run?.lifecycle?.status === 'dead';
  const failReason = step?.resolved?.failReason || null;
  const goal = !acquired ? 'blocked' : dead ? 'partial' : 'completed';
  const commit = acquired ? 'committed' : 'none';
  const reason = dead ? 'death' : (failReason || (acquired ? 'ok' : 'not_acquired'));
  const vitals = vitalsDelta(before.vitals, vitalsOf(state.run));

  const resolution = {
    access: 'understood', goal, commit, narration: 'pending', reason, source: 'rule'
  };
  const toolResult = {
    access: 'understood', goal, commit, narration: 'pending', reason,
    tool: 'take',
    delta: {
      ...(acquired ? {
        inventory: [{ itemId, name: itemName, delta: acquiredQuantity }]
      } : {}),
      ...(minutes > 0 ? { minutes } : {}),
      ...(Object.keys(vitals).length ? { vitals } : {}),
      ...(dead ? { flags: ['dead'] } : {})
    }
  };
  validateResolution(resolution);
  validateToolResult(toolResult);
  assertResolutionToolResultConsistency(resolution, toolResult);

  if (!acquired) {
    return { state, resolution, toolResult, receipt: null, event: null, observations: [] };
  }

  const effect = {
    type: 'inventory.transfer',
    from: sourceId,
    to: 'player',
    itemId,
    quantity: acquiredQuantity
  };
  const event = {
    id: nextEventId(project, state.run.clock),
    clock: state.run.clock,
    actorId: 'player',
    actionType: 'take',
    placeId: before.location,
    objectId: sourceId,
    effects: [effect],
    byproducts: { noise: 0, light: 0, timeMinutes: minutes },
    witnessIds: [],
    source: 'action'
  };
  validateEvent(event);

  const observations = observationsForTake({
    project, state, event, before, itemId, itemName, facts
  });

  const receipt = {
    worldId,
    branchId: 'adapter-main',
    requestId: `adapter-${project}-${before.clock}`,
    segmentId: event.id,
    stateVersionBefore: String(before.version),
    stateVersionAfter: String(state.run.turn ?? 0),
    gameMinutes: minutes,
    action: {
      type: 'take',
      actorId: 'player',
      objectId: sourceId,
      itemId,
      quantity: acquiredQuantity,
      minutes
    },
    result: { goal, reason },
    costs: {
      minutes,
      noise: 0,
      ...(Object.keys(vitals).length ? { vitals } : {})
    },
    effects: [effect],
    events: [event],
    observations,
    policyVersion: 'adapter-0.1',
    createdAt: new Date().toISOString()
  };
  validateCommitReceipt(receipt);

  return { state, resolution, toolResult, receipt, event, observations };
}

/**
 * 只接受本次分享日志与目标新增 knowledge 的精确对齐。
 * 不用历史同文记录、resolved.facts 台词或整份知识列表自证成功。
 */
export function resolveShareLog(state, {
  targetId, sourceId, knowledgeEntry, beforeLocation = null
}) {
  if (!knowledgeEntry) return null;
  const shareId = knowledgeEntry.evidenceSource?.shareId;
  const log = (state.run?.logs || []).find((item) => item.type === 'knowledge_share' && item.id === shareId);
  if (!log) throw new Error('knowledge_share_log_missing');
  if (
    log.id !== shareId
    || log.npcId !== targetId
    || log.sourceId !== sourceId
    || log.text !== knowledgeEntry.text
    || log.turn !== knowledgeEntry.evidenceSource?.turn
    || log.clock !== knowledgeEntry.evidenceSource?.clock
    || log.turn !== state.run?.turn
    || (beforeLocation !== null && log.location !== beforeLocation)
  ) {
    throw new Error('knowledge_share_log_mismatch');
  }
  return log;
}

/**
 * 把旧项目的 share/knowledge 写入映射成 NPC “被告知”观察。
 * 只有目标 NPC 实际新增 knowledge、且能对应分享日志时才生成。
 */
export function bridgeTell({ project, state, before, step, targetId, knowledgeEntry, logEntry }) {
  const worldId = state.world?.houseId || state.world?.id || project;
  const minutes = Math.max(0, Number(state.run?.clock || 0) - Number(before.clock || 0));
  const told = typeof knowledgeEntry?.text === 'string' && knowledgeEntry.text.trim().length > 0;
  const dead = Boolean(step?.death) || state.run?.lifecycle?.status === 'dead';
  const failReason = step?.resolved?.failReason || null;
  const goal = !told ? 'blocked' : dead ? 'partial' : 'completed';
  const commit = told ? 'committed' : 'none';
  const reason = dead ? 'death' : (failReason || (told ? 'ok' : 'not_told'));
  const vitals = vitalsDelta(before.vitals, vitalsOf(state.run));

  const resolution = {
    access: 'understood', goal, commit, narration: 'pending', reason, source: 'rule'
  };
  const toolResult = {
    access: 'understood', goal, commit, narration: 'pending', reason,
    tool: 'talk',
    delta: {
      ...(minutes > 0 ? { minutes } : {}),
      ...(Object.keys(vitals).length ? { vitals } : {}),
      ...(dead ? { flags: ['dead'] } : {})
    }
  };
  validateResolution(resolution);
  validateToolResult(toolResult);
  assertResolutionToolResultConsistency(resolution, toolResult);

  if (!told) {
    return { state, resolution, toolResult, receipt: null, event: null, observations: [] };
  }

  const fact = knowledgeEntry.text.trim();
  const effect = { type: 'perception.observe', npcId: targetId, fact };
  const event = {
    id: nextEventId(project, state.run.clock),
    clock: state.run.clock,
    actorId: 'player',
    actionType: 'talk',
    placeId: before.location,
    effects: [effect],
    byproducts: { noise: 0, light: 0, timeMinutes: minutes },
    witnessIds: [],
    source: 'action'
  };
  validateEvent(event);

  const knowledgeClock = logEntry?.clock ?? knowledgeEntry?.evidenceSource?.clock;
  const observation = {
    id: nextObservationId(project, event.clock),
    observerId: targetId,
    channel: 'telling',
    fact,
    clock: Number.isInteger(knowledgeClock) ? knowledgeClock : event.clock,
    sourceEventId: event.id,
    confidence: 1,
    placeId: before.location
  };
  validateObservation(observation);
  assertObservationSource(observation, { eventExists: (id) => id === event.id });
  const observations = [observation];

  const receipt = {
    worldId,
    branchId: 'adapter-main',
    requestId: `adapter-${project}-${before.clock}`,
    segmentId: event.id,
    stateVersionBefore: String(before.version),
    stateVersionAfter: String(state.run.turn ?? 0),
    gameMinutes: minutes,
    action: {
      type: 'talk',
      actorId: 'player',
      targetId,
      minutes
    },
    result: { goal, reason },
    costs: {
      minutes,
      noise: 0,
      ...(Object.keys(vitals).length ? { vitals } : {})
    },
    effects: [effect],
    events: [event],
    observations,
    policyVersion: 'adapter-0.1',
    createdAt: new Date().toISOString()
  };
  validateCommitReceipt(receipt);

  return { state, resolution, toolResult, receipt, event, observations };
}

import {
  blockedResult, commitSeedAction, effectivePlaceOf, isAccessibleTo, isPlaceLit
} from './engine.mjs';
import { ContractError } from '../src/validate.mjs';

function countFact(subjectId, quantity, missingQuantity) {
  const base = `数量观察 ${subjectId}=${quantity}`;
  return missingQuantity === undefined ? base : `${base}; 已知减少=${missingQuantity}`;
}

function observedQuantity(observation, subjectId) {
  if (observation.subjectId !== subjectId || typeof observation.fact !== 'string') return null;
  const prefix = `数量观察 ${subjectId}=`;
  if (!observation.fact.startsWith(prefix)) return null;
  const quantityText = observation.fact.slice(prefix.length).split('; 已知减少=')[0];
  const quantity = Number(quantityText);
  if (!Number.isFinite(quantity) || quantity < 0 || String(quantity) !== quantityText) return null;
  return quantity;
}

function findBaseline(state, npc, actorId, objectId, itemId) {
  const subjectId = `${objectId}:${itemId}`;
  const runObservations = Array.isArray(state.run.observations) ? state.run.observations : [];
  const npcObservations = Array.isArray(npc.observations) ? npc.observations : [];
  const observations = new Map();
  for (const observation of [...runObservations, ...npcObservations]) {
    if (observation?.observerId === actorId) observations.set(observation.id, observation);
  }

  const beliefs = [
    ...(Array.isArray(state.run.beliefs) ? state.run.beliefs : []),
    ...(Array.isArray(npc.beliefs) ? npc.beliefs : [])
  ];
  const events = Array.isArray(state.run.events) ? state.run.events : [];
  const candidates = [];

  for (let index = 0; index < beliefs.length; index += 1) {
    const belief = beliefs[index];
    if (
      belief?.holderId !== actorId ||
      belief.subject !== subjectId ||
      belief.predicate !== 'count' ||
      belief.source !== 'observation' ||
      typeof belief.value !== 'number' ||
      !Number.isFinite(belief.value) ||
      belief.value < 0 ||
      !Array.isArray(belief.basedOn)
    ) continue;

    for (const observationId of belief.basedOn) {
      const observation = observations.get(observationId);
      if (!observation ||
          !runObservations.some((entry) => entry?.id === observationId && entry.observerId === actorId) ||
          !npcObservations.some((entry) => entry?.id === observationId && entry.observerId === actorId)) continue;
      const quantity = observedQuantity(observation, subjectId);
      if (quantity !== belief.value) continue;
      const sourceEvent = events.find((event) => event?.id === observation.sourceEventId);
      if (
        !sourceEvent ||
        sourceEvent.actorId !== actorId ||
        sourceEvent.actionType !== 'observe' ||
        sourceEvent.objectId !== objectId
      ) continue;
      candidates.push({ belief, observation, index });
      break;
    }
  }

  candidates.sort((left, right) => {
    const clockDifference = (left.belief.clock || 0) - (right.belief.clock || 0);
    return clockDifference || left.index - right.index;
  });
  const latest = candidates.at(-1);
  return latest ? { quantity: latest.belief.value, observationId: latest.observation.id } : null;
}

function currentQuantity(state, object, itemId) {
  const dynamicContents = state.run.objectStates?.[object.id]?.contents;
  const contents = Array.isArray(dynamicContents)
    ? dynamicContents
    : Array.isArray(object.initialContents) ? object.initialContents : [];
  let quantity = 0;
  for (const entry of contents) {
    if (entry?.itemId !== itemId) continue;
    if (typeof entry.quantity !== 'number' || !Number.isFinite(entry.quantity) || entry.quantity < 0) {
      throw new ContractError('seed_quantity_invalid', object.id);
    }
    quantity += entry.quantity;
  }
  if (!Number.isFinite(quantity)) throw new ContractError('seed_quantity_invalid', object.id);
  return quantity;
}

export function applyNpcDecision(state, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new ContractError('keeper_options_invalid');
  }
  const alias = state.world?.pack?.intentAliases?.check || {};
  const {
    decision,
    actorId = alias.npcId,
    objectId = alias.objectId,
    itemId = alias.itemId,
    reaction = 'notice',
    minutes = 1
  } = options;

  if (decision !== 'check' && decision !== 'ignore') {
    throw new ContractError('keeper_decision_invalid', String(decision));
  }
  if (reaction !== 'notice' && reaction !== 'suspect') {
    throw new ContractError('keeper_reaction_invalid', String(reaction));
  }
  if (!Number.isInteger(minutes) || minutes < 0) {
    throw new ContractError('keeper_minutes_invalid', String(minutes));
  }

  if (decision === 'ignore') {
    const resolution = {
      access: 'understood', goal: 'not_started', commit: 'none',
      narration: 'pending', reason: 'ignored', source: 'rule'
    };
    const toolResult = {
      access: 'understood', goal: 'not_started', commit: 'none',
      narration: 'pending', reason: 'ignored', tool: 'observe', delta: {}
    };
    return { state, resolution, toolResult, receipt: null, event: null, observations: [], beliefs: [] };
  }

  if (!actorId || !objectId || !itemId) throw new ContractError('keeper_target_missing');
  const object = state.world.objects?.[objectId];
  if (!object) throw new ContractError('seed_object_unknown', objectId);
  if (!state.world.items?.[itemId]) throw new ContractError('seed_item_unknown', itemId);
  const containerPlace = effectivePlaceOf(state, objectId);

  const npc = state.run.npcs?.[actorId];
  let blockedReason;
  if (!npc || npc.alive !== true) blockedReason = 'npc_unavailable';
  else if (npc.asleep !== false) blockedReason = 'npc_asleep';
  else if (npc.location !== containerPlace) blockedReason = 'npc_not_present';
  else if (!isAccessibleTo(state, actorId, objectId)) blockedReason = 'container_not_accessible';
  else if (npc.attention === 'none' || npc.attention === 'blind') blockedReason = 'npc_cannot_perceive';
  else if (!isPlaceLit(state, containerPlace)) blockedReason = 'npc_cannot_see';
  if (blockedReason) return blockedResult(state, { reason: blockedReason, tool: 'observe' });

  const subjectId = `${objectId}:${itemId}`;
  const baseline = findBaseline(state, npc, actorId, objectId, itemId);
  const quantity = currentQuantity(state, object, itemId);
  const missingQuantity = baseline && baseline.quantity > quantity ? baseline.quantity - quantity : undefined;
  const observation = {
    observerId: actorId,
    channel: missingQuantity === undefined ? 'sight' : 'missing',
    fact: countFact(subjectId, quantity, missingQuantity),
    confidence: 1,
    subjectId,
    placeId: containerPlace
  };
  const beliefs = [{
    holderId: actorId,
    subject: subjectId,
    predicate: 'count',
    value: quantity,
    source: 'observation',
    confidence: 1,
    observationIndex: 0,
    ...(baseline ? { basedOn: [baseline.observationId] } : {})
  }];

  if (missingQuantity !== undefined) {
    const basedOn = [baseline.observationId];
    beliefs.push({
      holderId: actorId,
      subject: subjectId,
      predicate: 'missing',
      value: missingQuantity,
      source: 'inference',
      confidence: 1,
      observationIndex: 0,
      basedOn
    });
    if (reaction === 'suspect') {
      beliefs.push({
        holderId: actorId,
        subject: subjectId,
        predicate: 'unexplained_loss',
        value: true,
        source: 'inference',
        confidence: 1,
        observationIndex: 0,
        basedOn
      });
    }
  }

  return commitSeedAction(state, {
    action: { type: 'observe', actorId, objectId, itemId, minutes },
    effects: [],
    eventType: 'observe',
    eventPlace: containerPlace,
    objectId,
    witnesses: [],
    minutes,
    noise: 0,
    traceTypes: [],
    observations: [observation],
    beliefs,
    resultReason: missingQuantity === undefined ? 'count_observed' : 'items_missing'
  });
}

// 兼容旧调用名；实现已按 world.pack.intentAliases.check 参数化。
export const applyKeeperDecision = applyNpcDecision;

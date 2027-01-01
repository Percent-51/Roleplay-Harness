/**
 * next-memory-resolver@1
 *
 * Factory for the trusted producer seam:
 *   resolveNextMemory({session, requestId, version, currentConfig})
 *     -> {requestId, actors, historian}
 *
 * The factory receives the caller's explicit sourceIdFor/observersFor policy.
 * It never infers successor observers from cast, body text or prior grants,
 * never writes recap/config/store, never calls a model, and never returns
 * turn.text. Projection creation is delegated read-only to 0309's builder.
 */
import {
  buildCommittedHeadSource,
  isTrustedCommittedHeadSource
} from './committed-head-source.mjs';

export const NEXT_MEMORY_RESOLVER_CONTRACT = 'next-memory-resolver@1';

export class NextMemoryResolverError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'NextMemoryResolverError';
    this.code = code;
    this.detail = detail;
  }
}

function fail(code, detail = '') {
  throw new NextMemoryResolverError(code, detail);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function validSource(source, label) {
  if (!isPlainObject(source) || !nonEmpty(source.branchId) || !nonEmpty(source.policyVersion)
    || !Array.isArray(source.selections)) {
    fail('NEXT_MEMORY_CONFIG_INVALID', label);
  }
  return source;
}

function validRelations(relations, label) {
  if (!isPlainObject(relations) || !Array.isArray(relations.observations)
    || !Array.isArray(relations.tellings) || !Array.isArray(relations.beliefs)) {
    fail('NEXT_MEMORY_CONFIG_INVALID', label);
  }
  return relations;
}

function readConfig(config) {
  if (!isPlainObject(config) || !Array.isArray(config.actors) || !isPlainObject(config.historian)) {
    fail('NEXT_MEMORY_CONFIG_INVALID', 'currentConfig');
  }
  const actorIds = new Set();
  const actorBindings = new Set();
  for (const [index, actor] of config.actors.entries()) {
    if (!isPlainObject(actor) || !nonEmpty(actor.actorId) || !nonEmpty(actor.observerId)
      || !nonEmpty(actor.agentId) || actor.agentId !== `actor-${actor.actorId}`) {
      fail('NEXT_MEMORY_CONFIG_INVALID', `actors[${index}]`);
    }
    validSource(actor.source, `actors[${index}].source`);
    validRelations(actor.relations, `actors[${index}].relations`);
    if (actorIds.has(actor.actorId) || actorBindings.has(actor.observerId)) {
      fail('NEXT_MEMORY_CONFIG_INVALID', `actors[${index}] duplicate`);
    }
    actorIds.add(actor.actorId);
    actorBindings.add(actor.observerId);
  }
  const historian = config.historian;
  if (!nonEmpty(historian.recapObserverId) || !nonEmpty(historian.strategyVersion)
    || !nonEmpty(historian.filePath) || !nonEmpty(historian.query)
    || typeof historian.score !== 'number') {
    fail('NEXT_MEMORY_CONFIG_INVALID', 'historian');
  }
  validSource(historian.source, 'historian.source');
  validRelations(historian.relations, 'historian.relations');
  if (historian.recapSourceIds !== undefined
    && (!Array.isArray(historian.recapSourceIds) || historian.recapSourceIds.some(id => !nonEmpty(id)))) {
    fail('NEXT_MEMORY_CONFIG_INVALID', 'historian.recapSourceIds');
  }
  return config;
}

function authorizedExact(bindings, actor) {
  return bindings.some(row => row.actorId === actor.actorId && row.observerId === actor.observerId);
}

function observerAuthorized(bindings, observerId) {
  return bindings.some(row => row.observerId === observerId);
}

function appendSelection(source, selection, label) {
  if (source.selections.some(row => row.sourceId === selection.sourceId)) {
    fail('NEXT_MEMORY_SOURCE_ID_COLLISION', `${label}:${selection.sourceId}`);
  }
  return {
    branchId: source.branchId,
    policyVersion: source.policyVersion,
    selections: [...structuredClone(source.selections), structuredClone(selection)]
  };
}

function mergeRelations(previous, increment, label) {
  const base = structuredClone(previous);
  const next = structuredClone(increment);
  const seen = new Set(base.observations.map(row => row.observationId));
  for (const observation of next.observations) {
    if (!isPlainObject(observation) || !nonEmpty(observation.observationId)) {
      fail('NEXT_MEMORY_RELATIONS_INVALID', label);
    }
    if (seen.has(observation.observationId)) continue;
    seen.add(observation.observationId);
    base.observations.push(observation);
  }
  return base;
}

/**
 * @param {object} policy
 * @param {(ctx:{requestId:string,version:number,currentConfig:object})=>string|Promise<string>} policy.sourceIdFor
 * @param {(ctx:{requestId:string,version:number,currentConfig:object})=>Array<{actorId:string,observerId:string,clock:number}>|Promise<Array<...>>} policy.observersFor
 */
export function createNextMemoryResolver({ sourceIdFor, observersFor } = {}) {
  if (typeof sourceIdFor !== 'function' || typeof observersFor !== 'function') {
    fail('NEXT_MEMORY_POLICY_MISSING', 'explicit sourceIdFor/observersFor required');
  }
  return async function resolveNextMemory({ session, requestId, version, currentConfig } = {}) {
    if (!isPlainObject(session) || !isPlainObject(session.store)
      || typeof session.store.snapshot !== 'function' || typeof session.store.findCompleted !== 'function'
      || !nonEmpty(session.instanceId) || !nonEmpty(session.packageId) || !nonEmpty(session.packageDigest)) {
      fail('NEXT_MEMORY_SESSION_INVALID', 'session/store identity');
    }
    if (!nonEmpty(requestId) || !Number.isSafeInteger(version) || version < 1) {
      fail('NEXT_MEMORY_INPUT_INVALID', 'requestId/version');
    }
    const config = readConfig(currentConfig);
    const snapshot = session.store.snapshot(session.instanceId);
    const completed = session.store.findCompleted(session.instanceId, requestId);
    if (!isPlainObject(snapshot) || snapshot.version !== version
      || !isPlainObject(completed) || completed.hasTurn !== true
      || completed.version !== version) {
      fail('NEXT_MEMORY_HEAD_INVALID', requestId);
    }
    const sourceId = await sourceIdFor({ requestId, version, currentConfig: config });
    if (!nonEmpty(sourceId)) fail('NEXT_MEMORY_SOURCE_POLICY_INVALID', 'sourceIdFor');
    const observers = await observersFor({ requestId, version, currentConfig: config });
    if (!Array.isArray(observers)) fail('NEXT_MEMORY_OBSERVER_POLICY_INVALID', 'observersFor');
    const built = buildCommittedHeadSource({
      store: session.store,
      instanceId: session.instanceId,
      packageId: session.packageId,
      packageDigest: session.packageDigest,
      requestId,
      sourceId,
      branchId: config.historian.source.branchId,
      policyVersion: config.historian.source.policyVersion,
      authorizedObservers: observers
    });
    // The builder is same-process and immediately consumed here; no serialized
    // DTO/shape-only authorization is accepted from an external caller.
    if (!isTrustedCommittedHeadSource(built)) fail('NEXT_MEMORY_BUILDER_UNTRUSTED', sourceId);
    const bindings = built.authorizedBindings;
    const actors = config.actors.map((actor, index) => {
      const authorized = authorizedExact(bindings, actor);
      const source = authorized ? appendSelection(actor.source, built.selection, `actors[${index}]`) : structuredClone(actor.source);
      const relations = authorized ? mergeRelations(actor.relations, built.relations, `actors[${index}].relations`) : structuredClone(actor.relations);
      return {
        ...structuredClone(actor),
        source,
        relations
      };
    });
    const historian = config.historian;
    const historianAuthorized = observerAuthorized(bindings, historian.recapObserverId);
    if (historianAuthorized && Array.isArray(historian.recapSourceIds)
      && !historian.recapSourceIds.includes(sourceId)) {
      fail('NEXT_MEMORY_RECAP_SOURCE_UNMAPPED', sourceId);
    }
    const nextHistorian = {
      ...structuredClone(historian),
      source: historianAuthorized
        ? appendSelection(historian.source, built.selection, 'historian')
        : structuredClone(historian.source),
      relations: historianAuthorized
        ? mergeRelations(historian.relations, built.relations, 'historian.relations')
        : structuredClone(historian.relations)
    };
    return {
      requestId,
      actors,
      historian: nextHistorian
    };
  };
}

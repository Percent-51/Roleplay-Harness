/** Explicit, pinned @1-prefix replay for an otherwise unchanged @2 runtime. */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  AssignmentStateError, validateAssignmentStateResource, validateBaseState,
  foldWorldRecords as strictFold,
} from './native-assignment-state-r7.mjs';

export const ASSIGNMENT_REPLAY_PARENT_CONTRACT = 'native-assignment-parent-replay@1';
export const ASSIGNMENT_REPLAY_PARENT_FILE = 'assignment-state-ancestry.json';
const PARENTS = new WeakMap();
const V1 = 'native-assignment-state@1';
const V2 = 'native-assignment-state@2';
const clone = value => JSON.parse(JSON.stringify(value));
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const fail = (message, code = 'ASSIGNMENT_STATE_ANCESTRY') => { throw new AssignmentStateError(code, message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const same = (a, b, at) => { if (!isDeepStrictEqual(a, b)) fail(at + ' differs from exact parent'); };
function exact(value, keys, at) {
  if (!plain(value) || !isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort())) fail(at + ' fields');
}
function legacyState(resource, state) {
  validateBaseState(resource, state);
  exact(state, ['slots', 'activeActorId'], 'parent state');
  exact(state.slots, resource.perActor.map(actor => actor.actorId), 'parent slots');
  for (const actor of resource.perActor) {
    const slot = state.slots[actor.actorId];
    exact(slot.fields, actor.readScope.fields, 'parent fields');
    exact(slot.numeric, Object.keys(actor.numericFields), 'parent numeric');
    exact(slot.body, Object.keys(actor.bodyFields), 'parent body');
  }
  return state;
}

/**
 * Raw parent bytes are pinned by the already-bound @2 resource; this function
 * does not read paths, grant a database lineage, or relabel historical records.
 */
export function createAssignmentReplayParent({ resource, baseState, ancestry } = {}) {
  validateAssignmentStateResource(resource);
  validateBaseState(resource, baseState);
  if (resource.contract !== V2) fail('parent replay requires explicit @2 resource');
  exact(ancestry, ['contract', 'parentResourceText', 'parentBaseText'], 'ancestry');
  if (ancestry.contract !== ASSIGNMENT_REPLAY_PARENT_CONTRACT
    || typeof ancestry.parentResourceText !== 'string' || typeof ancestry.parentBaseText !== 'string') fail('ancestry contract/text');
  if (sha(Buffer.from(ancestry.parentResourceText, 'utf8')) !== resource.parentResourceSha256
    || sha(Buffer.from(ancestry.parentBaseText, 'utf8')) !== resource.parentBaseSha256) fail('parent byte identity');
  let parent, base;
  try { parent = JSON.parse(ancestry.parentResourceText); base = JSON.parse(ancestry.parentBaseText); }
  catch { fail('parent JSON'); }
  validateAssignmentStateResource(parent);
  if (parent.contract !== V1) fail('exact @1 parent required');
  legacyState(parent, base);
  for (const key of ['sourceSha256', 'candidateSha256', 'proposalSha256', 'openingTargets']) same(resource[key], parent[key], key);
  same(resource.rules.filter(rule => rule.id !== 'appearance-update'), parent.rules, 'legacy rules');
  for (const old of parent.perActor) {
    const actor = resource.perActor.find(row => row.actorId === old.actorId);
    if (!actor || actor.slot !== old.slot) fail('parent actor binding');
    const keys = Object.keys(actor.appearanceFields);
    const restored = clone(actor);
    delete restored.appearanceFields;
    restored.readScope.fields = restored.readScope.fields.filter(key => !keys.includes(key));
    for (const key of keys) delete restored.fields[key];
    restored.writeCandidates.fields = restored.writeCandidates.fields.filter(key => !keys.includes(key));
    same(restored, old, 'legacy actor contract');
  }
  const oldBase = clone(baseState);
  for (const actor of resource.perActor) {
    for (const key of Object.keys(actor.appearanceFields)) delete oldBase.slots[actor.actorId].fields[key];
  }
  same(oldBase, base, 'legacy source base');
  const token = Object.freeze({ contract: ASSIGNMENT_REPLAY_PARENT_CONTRACT,
    parentResourceSha256: resource.parentResourceSha256, parentBaseSha256: resource.parentBaseSha256 });
  PARENTS.set(token, { parent, base, resource: clone(resource), currentBase: clone(baseState) });
  return token;
}

function parentOf(token, resource, baseState) {
  if (token === null || typeof token !== 'object' || !PARENTS.has(token)) fail('verified parent replay token required');
  const facts = PARENTS.get(token);
  same(resource, facts.resource, 'bound @2 resource');
  same(baseState, facts.currentBase, 'bound @2 base');
  return facts;
}
function lift(facts, legacy) {
  const state = clone(facts.currentBase);
  state.activeActorId = legacy.activeActorId;
  for (const actor of facts.parent.perActor) {
    const old = legacy.slots[actor.actorId];
    const slot = state.slots[actor.actorId];
    slot.fields = { ...slot.fields, ...clone(old.fields) };
    for (const key of ['numeric', 'body', 'locks', 'unknowns']) slot[key] = clone(old[key]);
  }
  validateBaseState(facts.resource, state);
  return state;
}
function assertParentRecord(record, parent) {
  const actor = parent.perActor.find(actor => actor.actorId === record.actorId);
  if (!actor) fail('record actor is not in exact parent', 'ASSIGNMENT_STATE_SOURCE_DRIFT');
  if (!Array.isArray(record.operations)) fail('parent record operations', 'ASSIGNMENT_STATE_RECORDS');
  for (const op of record.operations) {
    exact(op, ['ruleId', 'ruleRefs', 'conditionSha256'], 'parent record operation');
    const rule = parent.rules.find(rule => rule.id === op.ruleId);
    if (!rule || rule.conditionSha256 !== op.conditionSha256 || !Array.isArray(op.ruleRefs)
      || op.ruleRefs.length === 0 || op.ruleRefs.some(ref => !rule.ruleRefs.includes(ref))) {
      fail('record rule is not in exact parent', 'ASSIGNMENT_STATE_SOURCE_DRIFT');
    }
  }
  legacyState(parent, record.state);
}

/** Default calls preserve the strict predecessor; only a verified prefix lifts. */
export function foldWorldRecords({ resource, baseState, records, parentReplay = null } = {}) {
  if (parentReplay === null) return strictFold({ resource, baseState, records });
  const facts = parentOf(parentReplay, resource, baseState);
  if (!Array.isArray(records)) fail('records array required', 'ASSIGNMENT_STATE_RECORDS');
  let legacy = clone(facts.base), state = clone(baseState), currentSeen = false;
  for (const record of records) {
    if (!plain(record) || record.type !== 'native-assignment-state-update') continue;
    const old = ['resourceContract', 'parentResourceSha256', 'extensionSha256'].every(key => !Object.hasOwn(record, key));
    if (old) {
      if (currentSeen) fail('legacy record after current resource boundary', 'ASSIGNMENT_STATE_SOURCE_DRIFT');
      // strict @1 replay verifies original source/candidate and record contract.
      legacy = strictFold({ resource: facts.parent, baseState: legacy, records: [record] });
      assertParentRecord(record, facts.parent);
      state = lift(facts, legacy);
    } else {
      currentSeen = true;
      state = strictFold({ resource, baseState: state, records: [record] });
    }
  }
  validateBaseState(resource, state);
  return state;
}

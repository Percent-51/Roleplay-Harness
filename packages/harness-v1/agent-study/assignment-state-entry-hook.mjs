/**
 * assignment-state-entry-hook@1 — minimal glue used by template-entry when the
 * same-source compiler adds assignment-state resources.
 *
 * It reads only local package resources, uses the shared entry `api` surface,
 * and never prints private values. It keeps the current entry's assignment and
 * commit paths: one assignment call, one finalize, at most one api.propose.
 */
import { existsSync, readFileSync } from 'node:fs';
import {
  ASSIGNMENT_ACTIVATION_CONTRACT,
  applyValidatedUpdate,
  applyActivationRecord,
  buildActivationRecord,
  buildUpdateRequest,
  foldWorldRecords,
  projectSelfState,
  proposeAndCommitOnce,
  selectActivation,
  validateAssignmentStateResource,
  validateBaseState
} from './native-assignment-state.mjs';

const RESOURCE_URL = new URL('./assignment-state.json', import.meta.url);
const BASE_URL = new URL('./assignment-state-base.json', import.meta.url);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const readJson = url => JSON.parse(readFileSync(url, 'utf8'));
const clone = value => JSON.parse(JSON.stringify(value));

export function hasAssignmentState() { return existsSync(RESOURCE_URL); }
export function loadAssignmentRuntime() {
  return {
    resource: validateAssignmentStateResource(readJson(RESOURCE_URL)),
    base: existsSync(BASE_URL) ? readJson(BASE_URL) : null
  };
}

function chooseSelection({ resource, originalInput, turn }) {
  const explicit = turn && typeof turn === 'object' && turn.assignmentSelection && typeof turn.assignmentSelection === 'object'
    ? turn.assignmentSelection : null;
  if (explicit) return explicit;
  const trimmed = typeof originalInput === 'string' ? originalInput.trim() : '';
  const matches = trimmed === '' ? [] : resource.openingTargets.filter(target => trimmed === target.name || trimmed === target.actorId);
  if (matches.length === 0) return null;
  if (matches.length > 1) fail('ASSIGNMENT_ACTIVATION_AMBIGUOUS', 'exact input matches more than one opening target');
  return { kind: 'explicit-selection', target: matches[0].actorId };
}
/**
 * Resolve exact base from package base + committed records, then activation and
 * self projection. Returns either {clarification:true} or an active hook.
 */
export function prepareAssignmentStage({ api, originalInput, turn = null } = {}) {
  if (!hasAssignmentState()) return null;
  const { resource, base } = loadAssignmentRuntime();
  if (base === null) fail('ASSIGNMENT_STATE_BASE_MISSING', 'exact source-bound assignment-state-base.json required');
  validateBaseState(resource, base);
  if (typeof api?.readRecords !== 'function') fail('ASSIGNMENT_STATE_RECORDS', 'api.readRecords required');
  const records = api.readRecords();
  if (!Array.isArray(records)) fail('ASSIGNMENT_STATE_RECORDS', 'api.readRecords must return an array');
  const state = foldWorldRecords({ resource, baseState: base, records });
  let selection = chooseSelection({ resource, originalInput, turn });
  if (selection === null) {
    const hasCommittedActive = Array.isArray(records) && records.some(row => row && row.type === 'native-assignment-state-update' && row.state && typeof row.state.activeActorId === 'string');
    if (hasCommittedActive && typeof state.activeActorId === 'string') {
      selection = { kind: 'scene-evidence', target: state.activeActorId, evidence: { targetActorId: state.activeActorId, basis: 'committed-same-source-active-record' } };
    } else {
      return Object.freeze({ clarification: true, resource, state, targetCount: resource.openingTargets.length });
    }
  }
  const activation = selectActivation({ resource, selection, state });
  let nextState = state;
  if (activation.switched) nextState = buildActivationRecord({ resource, baseState: state, activation }).state;
  else if (nextState.activeActorId !== activation.actorId) nextState = buildActivationRecord({ resource, baseState: state, activation }).state;
  const projection = projectSelfState({ resource, activation, state: nextState });
  return Object.freeze({ clarification: false, resource, activation, state: nextState, projection, switched: activation.switched });
}

/** Restrict model assignment cast to the one active actor; non-active = deny. */
export function filterActiveAssignment({ assignment, activation } = {}) {
  if (!assignment || !Array.isArray(assignment.cast) || assignment.cast.length === 0) fail('ASSIGNMENT_ACTIVATION_EMPTY', 'non-empty active cast required');
  if (assignment.cast.length !== 1 || assignment.cast[0].actorId !== activation.actorId) fail('ASSIGNMENT_CROSS_ACTOR_DENIED', 'assignment cast must contain exactly the active actor');
  return { ...assignment, cast: [{ actorId: activation.actorId, note: assignment.cast[0].note ?? '' }] };
}

/** Actor prompt includes only the active actor's self projection. */
export function actorAssignments({ assignment, projection } = {}) {
  return { ...assignment, cast: assignment.cast.map(member => ({ ...member, selfState: projection.fields })) };
}

/** Commit a slot-switch-only record when no model update changes state. */
export async function finalizeAssignmentStage({ api, hook, finalText, originalInput, recentTurns = [] } = {}) {
  if (!hook || hook.clarification) return null;
  const { resource, activation } = hook;
  if (typeof api?.readRecords !== 'function') fail('ASSIGNMENT_STATE_RECORDS', 'api.readRecords required');
  const records = api.readRecords();
  if (!Array.isArray(records)) fail('ASSIGNMENT_STATE_RECORDS', 'api.readRecords must return an array');
  const base = foldWorldRecords({ resource, baseState: loadAssignmentRuntime().base, records });
  const needsActivation = base.activeActorId !== activation.actorId;
  const workingBase = needsActivation ? applyActivationRecord({ resource, state: base, activation }) : base;
  const request = buildUpdateRequest({ resource, activation, state: workingBase, input: originalInput, finalText, recentTurns });
  const result = await proposeAndCommitOnce({
    resource,
    activation,
    baseState: workingBase,
    phase: 'pre-commit',
    produce: async ({ attempt, previousError }) => {
      const response = await api.call('assignment-state-producer', [{
        role: 'user',
        content: JSON.stringify({ ...request, attempt, previousError })
      }]);
      if (response === null || typeof response !== 'object' || typeof response.text !== 'string' || response.text.trim() === '') fail('ASSIGNMENT_UPDATE_SCHEMA', 'assignment state producer returned no text');
      return JSON.parse(response.text);
    },
    commit: async record => api.propose({ worldRecords: [record] })
  });
  if (!result.committed && needsActivation) {
    const switchRecord = buildActivationRecord({ resource, baseState: base, activation });
    await api.propose({ worldRecords: [switchRecord] });
    return Object.freeze({ committed: true, switchOnly: true, update: result });
  }
  return Object.freeze({ committed: result.committed, switchOnly: false, update: result });
}

/**
 * native-assignment-state@1 / @2 — conditional cast, self-only state projection
 * and source-rule constrained update proposals.
 *
 * @1 is the frozen 14-field contract; its validation and behaviour below are
 * unchanged. @2 is an explicit configurable extension: each actor declares its
 * own field set (the 14 approved fields plus this slot's explicit appearance
 * fields), permissions are split into selfRead/stateWrite/playerDisplay, and one
 * additional source-rule-bound `appearance-update` operation writes only the
 * active actor's own appearance fields.
 *
 * This module is intentionally pure: it does not read files, call models,
 * commit, or invent initial values. The entry/consumer supplies the frozen
 * candidate resource, the exact source-bound state base and a model proposal.
 * Private field values never appear in errors; errors carry safe codes only.
 */
import { createHash } from 'node:crypto';

export const ASSIGNMENT_STATE_RESOURCE_CONTRACT = 'native-assignment-state@1';
export const ASSIGNMENT_STATE_RESOURCE_CONTRACT_V2 = 'native-assignment-state@2';
export const ASSIGNMENT_ACTIVATION_CONTRACT = 'native-assignment-activation@1';
export const ASSIGNMENT_SELF_PROJECTION_CONTRACT = 'native-assignment-self-projection@1';
export const ASSIGNMENT_UPDATE_REQUEST_CONTRACT = 'native-assignment-update-request@1';
export const ASSIGNMENT_UPDATE_PROPOSAL_CONTRACT = 'native-assignment-update-proposal@1';
export const ASSIGNMENT_WORLD_RECORD_CONTRACT = 'native-assignment-state-update@1';
export const ASSIGNMENT_APPEARANCE_RULE_ID = 'appearance-update';

const RESOURCE_KEYS = ['contract', 'version', 'decisionSha256', 'sourceSha256', 'candidateSha256', 'proposalSha256',
  'openingTargets', 'perActor', 'rules'];
const TARGET_KEYS = ['actorId', 'slot', 'name'];
const ACTOR_KEYS = ['actorId', 'slot', 'readScope', 'fields', 'numericFields', 'bodyFields', 'writeCandidates'];
const RULE_KEYS = ['id', 'ruleRefs', 'condition', 'conditionSha256', 'constraints', 'constraintsSha256', 'authorized'];
const READ_COUNT = 14;
const NUMERIC_COUNT = 4;
const BODY_COUNT = 8;
const RULE_IDS = Object.freeze(['slot-reselection', 'field-lock', 'update-timing', 'numeric-delta', 'clone-canonical', 'visibility-unknown']);
const SHOW_RE = /^(c[1-3])_show$/u;
const FLAT_FIELD_RE = /^(c[1-3])_(?:show|id|name|role|rel|location|schedule|stage|act|mind|clone_state|anchor_state|risk|recent_hook)$/u;
const NUMERIC_RE = /^(c[1-3])_(?:aff|trust|lust|corr)$/u;
const BODY_RE = /^(c[1-3])_bf_(?:fa|li|fe|ch|bu|th|pu|an)$/u;
const SLOT_RE = /^(c[1-3])$/u;
const HASH_RE = /^[a-f0-9]{64}$/u;

const RESOURCE_KEYS_V2 = ['contract', 'version', 'parentResourceSha256', 'parentBaseSha256', 'extensionSha256',
  'sourceSha256', 'candidateSha256', 'proposalSha256', 'approval', 'permissions', 'openingTargets', 'perActor', 'rules'];
const ACTOR_KEYS_V2 = ['actorId', 'slot', 'readScope', 'fields', 'numericFields', 'bodyFields', 'appearanceFields', 'writeCandidates'];
const RULES_V2 = Object.freeze([...RULE_IDS, ASSIGNMENT_APPEARANCE_RULE_ID]);
const APPEARANCE_RULE_KEYS = ['id', 'ruleRefs', 'condition', 'conditionSha256', 'constraints', 'constraintsSha256',
  'authorized', 'updateFields', 'schemaPointers', 'ruleSourceSha256', 'ruleRefHashes', 'ruleBindingSha256'];
const RULE_REF_HASH_KEYS = ['ruleRef', 'bytes', 'sha256'];
const PERMISSION_KEYS = ['selfRead', 'stateWrite', 'playerDisplay'];
const PERMISSION_CLASS_KEYS = ['authorized', 'status'];
const APPROVAL_KEYS = ['status', 'approved', 'mainAdmission', 'basis'];
const APPEARANCE_RE = /^(c[1-3])_(?:look|outfit)$/u;
const APPEARANCE_SUFFIXES = Object.freeze(['look', 'outfit']);
const APPEARANCE_RULE_REFS = Object.freeze(['4', '6', '7']);
const RECORD_V2_KEYS = ['resourceContract', 'parentResourceSha256', 'extensionSha256'];

const isV2Resource = resource => resource !== null && typeof resource === 'object' && resource.contract === ASSIGNMENT_STATE_RESOURCE_CONTRACT_V2;
const appearanceKeysOf = actor => Object.keys(actor.appearanceFields);
const actorOfSlot = (resource, slot) => resource.perActor.find(row => row.slot === slot) ?? null;

export class AssignmentStateError extends Error {
  constructor(code, message, cause = null) {
    super(message);
    this.name = 'AssignmentStateError';
    this.code = code;
    if (cause !== null) Object.defineProperty(this, 'cause', { value: cause, enumerable: false });
  }
}
const fail = (code, message, cause) => { throw new AssignmentStateError(code, message, cause); };
const hashJson = value => createHash('sha256').update(Buffer.from(JSON.stringify(value), 'utf8')).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const exactKeys = (value, keys, at) => {
  if (!isObject(value)) fail('ASSIGNMENT_STATE_INVALID', at + ' must be an object');
  const actual = Object.keys(value).sort(); const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    fail('ASSIGNMENT_STATE_INVALID', at + ' has invalid fields');
  }
};
const text = (value, at) => { if (typeof value !== 'string' || value.trim() === '') fail('ASSIGNMENT_STATE_INVALID', at + ' must be non-empty text'); return value; };
const hash = (value, at) => { if (typeof value !== 'string' || !HASH_RE.test(value)) fail('ASSIGNMENT_STATE_INVALID', at + ' must be 64 lowercase hex'); return value; };
const unique = values => new Set(values).size === values.length;

function validateRule(rule, index) {
  exactKeys(rule, RULE_KEYS, 'rules[' + index + ']');
  if (!RULE_IDS.includes(rule.id)) fail('ASSIGNMENT_STATE_RULE_UNKNOWN', 'unknown rule id');
  if (!Array.isArray(rule.ruleRefs) || rule.ruleRefs.some(ref => typeof ref !== 'string' || ref.trim() === '')) fail('ASSIGNMENT_STATE_INVALID', 'ruleRefs');
  text(rule.condition, 'rules[' + index + '].condition');
  hash(rule.conditionSha256, 'rules[' + index + '].conditionSha256');
  if (rule.conditionSha256 !== hashJson(rule.condition)) fail('ASSIGNMENT_STATE_RULE_CONDITION', 'rule condition hash mismatch');
  text(rule.constraints, 'rules[' + index + '].constraints');
  hash(rule.constraintsSha256, 'rules[' + index + '].constraintsSha256');
  if (rule.constraintsSha256 !== hashJson(rule.constraints)) fail('ASSIGNMENT_STATE_RULE_CONDITION', 'rule constraints hash mismatch');
  if (rule.authorized !== false) fail('ASSIGNMENT_STATE_INVALID', 'source rule must remain authorized:false');
}

export function validateAssignmentStateResource(resource) {
  if (isV2Resource(resource)) return validateAssignmentStateResourceV2(resource);
  exactKeys(resource, RESOURCE_KEYS, 'resource');
  if (resource.contract !== ASSIGNMENT_STATE_RESOURCE_CONTRACT) fail('ASSIGNMENT_STATE_INVALID', 'resource contract');
  if (resource.version !== 1) fail('ASSIGNMENT_STATE_INVALID', 'resource version');
  hash(resource.decisionSha256, 'decisionSha256');
  hash(resource.sourceSha256, 'sourceSha256');
  hash(resource.candidateSha256, 'candidateSha256');
  hash(resource.proposalSha256, 'proposalSha256');
  if (!Array.isArray(resource.openingTargets) || resource.openingTargets.length !== 3) fail('ASSIGNMENT_STATE_INVALID', 'three opening targets required');
  const targetIds = new Set(); const targetSlots = new Set(); const targetNames = new Set();
  for (const [index, target] of resource.openingTargets.entries()) {
    exactKeys(target, TARGET_KEYS, 'openingTargets[' + index + ']');
    text(target.actorId, 'openingTargets[' + index + '].actorId');
    if (!SLOT_RE.test(target.slot)) fail('ASSIGNMENT_STATE_INVALID', 'openingTargets[' + index + '].slot');
    text(target.name, 'openingTargets[' + index + '].name');
    if (targetIds.has(target.actorId) || targetSlots.has(target.slot) || targetNames.has(target.name)) fail('ASSIGNMENT_STATE_INVALID', 'opening target duplicate');
    targetIds.add(target.actorId); targetSlots.add(target.slot); targetNames.add(target.name);
  }
  if (!Array.isArray(resource.perActor) || resource.perActor.length !== 3) fail('ASSIGNMENT_STATE_INVALID', 'perActor must contain three actors');
  const actors = new Set(); const slots = new Set();
  for (const [index, actor] of resource.perActor.entries()) {
    exactKeys(actor, ACTOR_KEYS, 'perActor[' + index + ']');
    text(actor.actorId, 'perActor[' + index + '].actorId');
    if (!SLOT_RE.test(actor.slot)) fail('ASSIGNMENT_STATE_INVALID', 'perActor[' + index + '].slot');
    if (!targetIds.has(actor.actorId) || !targetSlots.has(actor.slot)) fail('ASSIGNMENT_STATE_INVALID', 'perActor actor is not an opening target');
    if (actors.has(actor.actorId) || slots.has(actor.slot)) fail('ASSIGNMENT_STATE_INVALID', 'perActor duplicate');
    actors.add(actor.actorId); slots.add(actor.slot);
    exactKeys(actor.readScope, ['boundary', 'fields', 'authorized'], 'perActor[' + index + '].readScope');
    if (actor.readScope.boundary !== 'self' || actor.readScope.authorized !== true) fail('ASSIGNMENT_STATE_PERMISSION', 'readScope must be self/authorized');
    if (!Array.isArray(actor.readScope.fields) || actor.readScope.fields.length !== READ_COUNT || !unique(actor.readScope.fields)) fail('ASSIGNMENT_STATE_PERMISSION', 'exact 14 field readScope required');
    if (!isObject(actor.fields) || Object.keys(actor.fields).length !== READ_COUNT) fail('ASSIGNMENT_STATE_PERMISSION', 'exact 14 fields required');
    if (JSON.stringify(Object.keys(actor.fields).sort()) !== JSON.stringify([...actor.readScope.fields].sort())) fail('ASSIGNMENT_STATE_PERMISSION', 'fields must equal readScope.fields');
    for (const key of actor.readScope.fields) if (!FLAT_FIELD_RE.test(key)) fail('ASSIGNMENT_STATE_PERMISSION', 'field outside self slot: ' + key);
    if (!isObject(actor.numericFields) || Object.keys(actor.numericFields).length !== NUMERIC_COUNT) fail('ASSIGNMENT_STATE_PERMISSION', 'exact four numeric fields required');
    if (Object.keys(actor.numericFields).some(key => !NUMERIC_RE.test(key))) fail('ASSIGNMENT_STATE_PERMISSION', 'numeric key outside four-value slots');
    if (!isObject(actor.bodyFields) || Object.keys(actor.bodyFields).length !== BODY_COUNT) fail('ASSIGNMENT_STATE_PERMISSION', 'exact eight body fields required');
    if (Object.keys(actor.bodyFields).some(key => !BODY_RE.test(key))) fail('ASSIGNMENT_STATE_PERMISSION', 'body key outside eight body slots');
    exactKeys(actor.writeCandidates, ['authorized', 'fields', 'ruleRefs'], 'perActor[' + index + '].writeCandidates');
    if (actor.writeCandidates.authorized !== false || !Array.isArray(actor.writeCandidates.fields) || actor.writeCandidates.fields.length !== READ_COUNT) fail('ASSIGNMENT_STATE_PERMISSION', 'write candidates remain proposal-only');
  }
  if (!Array.isArray(resource.rules) || resource.rules.length !== 6) fail('ASSIGNMENT_STATE_INVALID', 'exactly six source rules required');
  if (!unique(resource.rules.map(rule => rule?.id)) || !RULE_IDS.every(id => resource.rules.some(rule => rule?.id === id))) fail('ASSIGNMENT_STATE_INVALID', 'six unique known rules required');
  for (const [index, rule] of resource.rules.entries()) validateRule(rule, index);
  return resource;
}

function validatePermissionClass(value, at, extraKeys = []) {
  exactKeys(value, [...PERMISSION_CLASS_KEYS, ...extraKeys], at);
  if (typeof value.authorized !== 'boolean') fail('ASSIGNMENT_STATE_PERMISSION', at + '.authorized');
  text(value.status, at + '.status');
}

function validateAppearanceRule(rule, index, expectedFields) {
  exactKeys(rule, APPEARANCE_RULE_KEYS, 'rules[' + index + ']');
  if (rule.id !== ASSIGNMENT_APPEARANCE_RULE_ID) fail('ASSIGNMENT_STATE_RULE_UNKNOWN', 'unknown appearance rule id');
  if (!Array.isArray(rule.ruleRefs) || rule.ruleRefs.length === 0 || rule.ruleRefs.some(ref => typeof ref !== 'string' || ref.trim() === '')) fail('ASSIGNMENT_STATE_INVALID', 'ruleRefs');
  text(rule.condition, 'rules[' + index + '].condition');
  hash(rule.conditionSha256, 'rules[' + index + '].conditionSha256');
  if (rule.conditionSha256 !== hashJson(rule.condition)) fail('ASSIGNMENT_STATE_RULE_CONDITION', 'rule condition hash mismatch');
  text(rule.constraints, 'rules[' + index + '].constraints');
  hash(rule.constraintsSha256, 'rules[' + index + '].constraintsSha256');
  if (rule.constraintsSha256 !== hashJson(rule.constraints)) fail('ASSIGNMENT_STATE_RULE_CONDITION', 'rule constraints hash mismatch');
  if (rule.authorized !== false) fail('ASSIGNMENT_STATE_INVALID', 'source rule must remain authorized:false');
  if (!Array.isArray(rule.updateFields) || rule.updateFields.length !== 6 || !unique(rule.updateFields)
    || rule.updateFields.some(key => !APPEARANCE_RE.test(key))) fail('ASSIGNMENT_STATE_PERMISSION', 'exact six appearance update fields required');
  if (JSON.stringify([...rule.updateFields]) !== JSON.stringify(expectedFields)) fail('ASSIGNMENT_STATE_PERMISSION', 'appearance update fields differ from per-actor declaration');
  if (!Array.isArray(rule.schemaPointers) || rule.schemaPointers.length !== 6
    || rule.schemaPointers.some(pointer => typeof pointer !== 'string' || pointer.trim() === '' || !pointer.startsWith('/'))) {
    fail('ASSIGNMENT_STATE_PERMISSION', 'exact six appearance schema pointers required');
  }
  hash(rule.ruleSourceSha256, 'rules[' + index + '].ruleSourceSha256');
  if (!Array.isArray(rule.ruleRefHashes) || rule.ruleRefHashes.length !== rule.ruleRefs.length) {
    fail('ASSIGNMENT_STATE_PERMISSION', 'one resolved source-rule identity per ruleRef required');
  }
  for (const [position, row] of rule.ruleRefHashes.entries()) {
    exactKeys(row, RULE_REF_HASH_KEYS, 'rules[' + index + '].ruleRefHashes[' + position + ']');
    if (row.ruleRef !== rule.ruleRefs[position]) fail('ASSIGNMENT_STATE_PERMISSION', 'source-rule hash order differs from ruleRefs');
    if (!Number.isSafeInteger(row.bytes) || row.bytes <= 0) fail('ASSIGNMENT_STATE_PERMISSION', 'source-rule bytes');
    hash(row.sha256, 'rules[' + index + '].ruleRefHashes[' + position + '].sha256');
  }
  hash(rule.ruleBindingSha256, 'rules[' + index + '].ruleBindingSha256');
  if (rule.ruleBindingSha256 !== hashJson([rule.ruleSourceSha256, [...rule.ruleRefs], rule.ruleRefHashes])) {
    fail('ASSIGNMENT_STATE_PERMISSION', 'source-rule binding identity differs from its declared parts');
  }
}

/**
 * @2 explicit extension. The approved @1 resource/base remain the parent
 * identity; the six appearance fields are declared per actor with their exact
 * source schema pointers, and the three permission classes are explicit.
 */
export function validateAssignmentStateResourceV2(resource) {
  if (!isObject(resource) || resource.contract !== ASSIGNMENT_STATE_RESOURCE_CONTRACT_V2) fail('ASSIGNMENT_STATE_INVALID', 'resource contract');
  exactKeys(resource, RESOURCE_KEYS_V2, 'resource');
  if (resource.version !== 2) fail('ASSIGNMENT_STATE_INVALID', 'resource version');
  for (const key of ['parentResourceSha256', 'parentBaseSha256', 'extensionSha256', 'sourceSha256', 'candidateSha256', 'proposalSha256']) {
    hash(resource[key], key);
  }
  exactKeys(resource.approval, APPROVAL_KEYS, 'approval');
  if (resource.approval.status !== 'candidate-not-active' || resource.approval.approved !== false || resource.approval.mainAdmission !== null) {
    fail('ASSIGNMENT_STATE_PERMISSION', 'new resource must remain candidate-not-active with no admission');
  }
  text(resource.approval.basis, 'approval.basis');
  exactKeys(resource.permissions, PERMISSION_KEYS, 'permissions');
  validatePermissionClass(resource.permissions.selfRead, 'permissions.selfRead');
  validatePermissionClass(resource.permissions.playerDisplay, 'permissions.playerDisplay', ['candidateKeys']);
  validatePermissionClass(resource.permissions.stateWrite, 'permissions.stateWrite', ['ruleId']);
  if (resource.permissions.stateWrite.ruleId !== ASSIGNMENT_APPEARANCE_RULE_ID) fail('ASSIGNMENT_STATE_PERMISSION', 'stateWrite ruleId');
  if (resource.permissions.playerDisplay.authorized !== false) fail('ASSIGNMENT_STATE_PERMISSION', 'candidate resource cannot self-authorize player display');
  const displayKeys = resource.permissions.playerDisplay.candidateKeys;
  if (!Array.isArray(displayKeys) || displayKeys.length !== 6 || !unique(displayKeys)
    || displayKeys.some(key => !APPEARANCE_RE.test(key))) fail('ASSIGNMENT_STATE_PERMISSION', 'player display candidate keys');

  if (!Array.isArray(resource.openingTargets) || resource.openingTargets.length !== 3) fail('ASSIGNMENT_STATE_INVALID', 'three opening targets required');
  const targetIds = new Set(); const targetSlots = new Set(); const targetNames = new Set();
  for (const [index, target] of resource.openingTargets.entries()) {
    exactKeys(target, TARGET_KEYS, 'openingTargets[' + index + ']');
    text(target.actorId, 'openingTargets[' + index + '].actorId');
    if (!SLOT_RE.test(target.slot)) fail('ASSIGNMENT_STATE_INVALID', 'openingTargets[' + index + '].slot');
    text(target.name, 'openingTargets[' + index + '].name');
    if (targetIds.has(target.actorId) || targetSlots.has(target.slot) || targetNames.has(target.name)) fail('ASSIGNMENT_STATE_INVALID', 'opening target duplicate');
    targetIds.add(target.actorId); targetSlots.add(target.slot); targetNames.add(target.name);
  }
  if (!Array.isArray(resource.perActor) || resource.perActor.length !== 3) fail('ASSIGNMENT_STATE_INVALID', 'perActor must contain three actors');
  const actors = new Set(); const slots = new Set(); const updateFields = [];
  for (const [index, actor] of resource.perActor.entries()) {
    exactKeys(actor, ACTOR_KEYS_V2, 'perActor[' + index + ']');
    text(actor.actorId, 'perActor[' + index + '].actorId');
    if (!SLOT_RE.test(actor.slot)) fail('ASSIGNMENT_STATE_INVALID', 'perActor[' + index + '].slot');
    if (!targetIds.has(actor.actorId) || !targetSlots.has(actor.slot)) fail('ASSIGNMENT_STATE_INVALID', 'perActor actor is not an opening target');
    if (actors.has(actor.actorId) || slots.has(actor.slot)) fail('ASSIGNMENT_STATE_INVALID', 'perActor duplicate');
    actors.add(actor.actorId); slots.add(actor.slot);
    exactKeys(actor.readScope, ['boundary', 'fields', 'authorized'], 'perActor[' + index + '].readScope');
    if (actor.readScope.boundary !== 'self' || actor.readScope.authorized !== true) fail('ASSIGNMENT_STATE_PERMISSION', 'readScope must be self/authorized');
    const scopeFields = actor.readScope.fields;
    if (!Array.isArray(scopeFields) || scopeFields.length !== READ_COUNT + 2 || !unique(scopeFields)) fail('ASSIGNMENT_STATE_PERMISSION', 'exact 16 field readScope required');
    if (!isObject(actor.fields) || Object.keys(actor.fields).length !== READ_COUNT + 2) fail('ASSIGNMENT_STATE_PERMISSION', 'exact 16 fields required');
    if (JSON.stringify(Object.keys(actor.fields).sort()) !== JSON.stringify([...scopeFields].sort())) fail('ASSIGNMENT_STATE_PERMISSION', 'fields must equal readScope.fields');
    let legacyCount = 0;
    for (const key of scopeFields) {
      if (APPEARANCE_RE.test(key)) {
        if (!key.startsWith(actor.slot + '_')) fail('ASSIGNMENT_STATE_PERMISSION', 'appearance field outside self slot: ' + key);
        continue;
      }
      if (!FLAT_FIELD_RE.test(key) || !key.startsWith(actor.slot + '_')) fail('ASSIGNMENT_STATE_PERMISSION', 'field outside self slot: ' + key);
      legacyCount += 1;
    }
    if (legacyCount !== READ_COUNT) fail('ASSIGNMENT_STATE_PERMISSION', 'exact 14 legacy self fields required');
    const expectedAppearance = APPEARANCE_SUFFIXES.map(suffix => actor.slot + '_' + suffix);
    if (!isObject(actor.appearanceFields) || JSON.stringify(Object.keys(actor.appearanceFields).sort()) !== JSON.stringify([...expectedAppearance].sort())) {
      fail('ASSIGNMENT_STATE_PERMISSION', 'exact slot appearance fields required');
    }
    for (const key of expectedAppearance) {
      const pointer = actor.appearanceFields[key];
      if (typeof pointer !== 'string' || pointer.trim() === '' || !pointer.startsWith('/')) fail('ASSIGNMENT_STATE_PERMISSION', 'appearance field source pointer');
      updateFields.push(key);
    }
    if (!isObject(actor.numericFields) || Object.keys(actor.numericFields).length !== NUMERIC_COUNT) fail('ASSIGNMENT_STATE_PERMISSION', 'exact four numeric fields required');
    if (Object.keys(actor.numericFields).some(key => !NUMERIC_RE.test(key) || !key.startsWith(actor.slot + '_'))) fail('ASSIGNMENT_STATE_PERMISSION', 'numeric key outside four-value slots');
    if (!isObject(actor.bodyFields) || Object.keys(actor.bodyFields).length !== BODY_COUNT) fail('ASSIGNMENT_STATE_PERMISSION', 'exact eight body fields required');
    if (Object.keys(actor.bodyFields).some(key => !BODY_RE.test(key) || !key.startsWith(actor.slot + '_'))) fail('ASSIGNMENT_STATE_PERMISSION', 'body key outside eight body slots');
    exactKeys(actor.writeCandidates, ['authorized', 'fields', 'ruleRefs'], 'perActor[' + index + '].writeCandidates');
    if (actor.writeCandidates.authorized !== false || !Array.isArray(actor.writeCandidates.fields)
      || JSON.stringify([...actor.writeCandidates.fields].sort()) !== JSON.stringify([...scopeFields].sort())
      || !Array.isArray(actor.writeCandidates.ruleRefs) || actor.writeCandidates.ruleRefs.some(ref => typeof ref !== 'string' || ref.trim() === '')) {
      fail('ASSIGNMENT_STATE_PERMISSION', 'write candidates remain proposal-only');
    }
  }
  if (!Array.isArray(resource.rules) || resource.rules.length !== 7) fail('ASSIGNMENT_STATE_INVALID', 'six source rules and one appearance rule required');
  if (!unique(resource.rules.map(rule => rule?.id)) || !RULES_V2.every(id => resource.rules.some(rule => rule?.id === id))) fail('ASSIGNMENT_STATE_INVALID', 'seven unique known rules required');
  const appearance = resource.rules.find(rule => rule?.id === ASSIGNMENT_APPEARANCE_RULE_ID);
  for (const [index, rule] of resource.rules.entries()) {
    if (rule?.id === ASSIGNMENT_APPEARANCE_RULE_ID) validateAppearanceRule(rule, index, updateFields);
    else validateRule(rule, index);
  }
  if (appearance.updateFields.length !== 6 || new Set(appearance.updateFields.map(key => key.slice(0, 2))).size !== 3) fail('ASSIGNMENT_STATE_PERMISSION', 'appearance fields are not three slot pairs');
  return resource;
}

/**
 * Build the runtime resource from the frozen candidate/proposal. The caller
 * supplies exact identities; no source document is read or emitted.
 */
export function buildAssignmentStateResource({ decisionSha256, proposal, candidate, initialState = null } = {}) {
  if (!isObject(proposal) || !isObject(candidate)) fail('ASSIGNMENT_STATE_INVALID', 'frozen proposal and candidate required');
  hash(decisionSha256, 'decisionSha256');
  const ext = candidate.extension;
  if (!isObject(ext) || ext.contract !== 'c01-assignment-state-template-input@1') fail('ASSIGNMENT_STATE_CANDIDATE', 'candidate extension contract');
  if (ext.assignmentProposal === undefined || !Array.isArray(ext.stateBindingProposalsDetailed) || !isObject(ext.updateRules)) fail('ASSIGNMENT_STATE_CANDIDATE', 'exact extension keys required');
  const cast = ext.assignmentProposal?.cast;
  const detailed = ext.stateBindingProposalsDetailed;
  if (!Array.isArray(cast) || cast.length !== 3 || detailed.length !== 3) fail('ASSIGNMENT_STATE_CANDIDATE', 'three conditional cast targets required');
  if (!isObject(proposal.source) || !HASH_RE.test(proposal.source.sha256)) fail('ASSIGNMENT_STATE_CANDIDATE', 'proposal source identity');
  const bySlot = new Map(cast.map(row => [row.stateBinding?.slot, row]));
  const targets = cast.map(row => {
    const slot = row.stateBinding?.slot;
    if (!SLOT_RE.test(slot) || typeof row.actorId !== 'string' || typeof row.name !== 'string') fail('ASSIGNMENT_STATE_CANDIDATE', 'opening target identity');
    return { actorId: row.actorId, slot, name: row.name };
  });
  const perActor = detailed.map(actor => {
    const slot = actor.slot; const castRow = bySlot.get(slot);
    if (!castRow || typeof castRow.actorId !== 'string') fail('ASSIGNMENT_STATE_CANDIDATE', 'detailed actor slot binding');
    const fieldKeys = Object.keys(actor.fields ?? {});
    const numericKeys = Object.keys(actor.numericFields ?? {});
    const bodyKeys = Object.keys(actor.bodyFields ?? {});
    if (fieldKeys.length !== READ_COUNT || numericKeys.length !== NUMERIC_COUNT || bodyKeys.length !== BODY_COUNT) fail('ASSIGNMENT_STATE_CANDIDATE', 'per-actor count');
    return {
      actorId: castRow.actorId, slot,
      readScope: { boundary: 'self', fields: [...fieldKeys], authorized: true },
      fields: Object.fromEntries(fieldKeys.map(key => [key, null])),
      numericFields: Object.fromEntries(numericKeys.map(key => [key, null])),
      bodyFields: Object.fromEntries(bodyKeys.map(key => [key, null])),
      writeCandidates: { authorized: false, fields: [...fieldKeys], ruleRefs: [...(actor.writeCandidates?.ruleRefs ?? [])] }
    };
  });
  const rules = ext.updateRules.operations.map(operation => {
    const condition = text(operation.condition, 'rule condition');
    const constraints = text(operation.constraints, 'rule constraints');
    return { id: operation.id, ruleRefs: [...operation.ruleRefs], condition, conditionSha256: hashJson(condition),
      constraints, constraintsSha256: hashJson(constraints), authorized: false };
  });
  if (!unique(rules.map(rule => rule.id)) || !RULE_IDS.every(id => rules.some(rule => rule.id === id))) fail('ASSIGNMENT_STATE_CANDIDATE', 'six known rule ids');
  const resource = {
    contract: ASSIGNMENT_STATE_RESOURCE_CONTRACT, version: 1,
    decisionSha256,
    sourceSha256: proposal.source.sha256,
    candidateSha256: hashJson(candidate),
    proposalSha256: hashJson(proposal),
    openingTargets: targets,
    perActor,
    rules
  };
  validateAssignmentStateResource(resource);
  if (initialState !== null) validateBaseState(resource, initialState);
  return resource;
}

function actorOf(resource, actorId) {
  const actor = resource.perActor.find(row => row.actorId === actorId);
  if (!actor) fail('ASSIGNMENT_STATE_ACTOR_DENIED', 'actor is not an opening target');
  return actor;
}
function targetOf(resource, actorId) { return resource.openingTargets.find(row => row.actorId === actorId); }

export function validateBaseState(resource, state) {
  if (isV2Resource(resource)) return validateBaseStateV2(resource, state);
  if (!isObject(state)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'exact source-bound base state required');
  if (!Object.hasOwn(state, 'slots') || !isObject(state.slots)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'slots required');
  if (!Object.hasOwn(state, 'activeActorId')) fail('ASSIGNMENT_STATE_BASE_MISSING', 'activeActorId required');
  if (state.activeActorId !== null && !resource.openingTargets.some(row => row.actorId === state.activeActorId)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'active actor not a target');
  for (const actor of resource.perActor) {
    const slot = state.slots[actor.actorId];
    if (!isObject(slot)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'actor slot missing');
    exactKeys(slot, ['fields', 'numeric', 'body', 'locks', 'unknowns'], 'slot');
    if (!isObject(slot.fields) || Object.keys(slot.fields).length !== READ_COUNT) fail('ASSIGNMENT_STATE_BASE_MISSING', '14 field base required');
    if (JSON.stringify(Object.keys(slot.fields).sort()) !== JSON.stringify([...actor.readScope.fields].sort())) fail('ASSIGNMENT_STATE_BASE_MISSING', 'base fields differ from readScope');
    if (!isObject(slot.numeric) || Object.keys(slot.numeric).length !== NUMERIC_COUNT) fail('ASSIGNMENT_STATE_BASE_MISSING', 'numeric base required');
    if (JSON.stringify(Object.keys(slot.numeric).sort()) !== JSON.stringify([...Object.keys(actor.numericFields)].sort())) fail('ASSIGNMENT_STATE_BASE_MISSING', 'numeric base keys must equal actor.numericFields');
    if (Object.values(slot.numeric).some(value => typeof value !== 'number' || !Number.isFinite(value))) fail('ASSIGNMENT_STATE_BASE_MISSING', 'numeric base values must be finite numbers');
    if (!isObject(slot.body) || Object.keys(slot.body).length !== BODY_COUNT) fail('ASSIGNMENT_STATE_BASE_MISSING', 'body base required');
    if (!Array.isArray(slot.locks) || slot.locks.some(key => !FLAT_FIELD_RE.test(key)) || !unique(slot.locks)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'locks');
    if (!Array.isArray(slot.unknowns) || slot.unknowns.some(value => typeof value !== 'string')) fail('ASSIGNMENT_STATE_BASE_MISSING', 'unknowns');
  }
  return state;
}

/** @2 base: same envelope; appearance fields carry exact source-initial text. */
export function validateBaseStateV2(resource, state) {
  if (!isObject(state)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'exact source-bound base state required');
  if (!Object.hasOwn(state, 'slots') || !isObject(state.slots)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'slots required');
  if (!Object.hasOwn(state, 'activeActorId')) fail('ASSIGNMENT_STATE_BASE_MISSING', 'activeActorId required');
  if (state.activeActorId !== null && !resource.openingTargets.some(row => row.actorId === state.activeActorId)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'active actor not a target');
  for (const actor of resource.perActor) {
    const slot = state.slots[actor.actorId];
    if (!isObject(slot)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'actor slot missing');
    exactKeys(slot, ['fields', 'numeric', 'body', 'locks', 'unknowns'], 'slot');
    if (!isObject(slot.fields) || Object.keys(slot.fields).length !== READ_COUNT + 2) fail('ASSIGNMENT_STATE_BASE_MISSING', '16 field base required');
    if (JSON.stringify(Object.keys(slot.fields).sort()) !== JSON.stringify([...actor.readScope.fields].sort())) fail('ASSIGNMENT_STATE_BASE_MISSING', 'base fields differ from readScope');
    for (const key of appearanceKeysOf(actor)) {
      if (typeof slot.fields[key] !== 'string') fail('ASSIGNMENT_STATE_BASE_MISSING', 'appearance base value must be text: ' + key);
    }
    if (!isObject(slot.numeric) || Object.keys(slot.numeric).length !== NUMERIC_COUNT) fail('ASSIGNMENT_STATE_BASE_MISSING', 'numeric base required');
    if (JSON.stringify(Object.keys(slot.numeric).sort()) !== JSON.stringify([...Object.keys(actor.numericFields)].sort())) fail('ASSIGNMENT_STATE_BASE_MISSING', 'numeric base keys must equal actor.numericFields');
    if (Object.values(slot.numeric).some(value => typeof value !== 'number' || !Number.isFinite(value))) fail('ASSIGNMENT_STATE_BASE_MISSING', 'numeric base values must be finite numbers');
    if (!isObject(slot.body) || Object.keys(slot.body).length !== BODY_COUNT) fail('ASSIGNMENT_STATE_BASE_MISSING', 'body base required');
    if (JSON.stringify(Object.keys(slot.body).sort()) !== JSON.stringify([...Object.keys(actor.bodyFields)].sort())) fail('ASSIGNMENT_STATE_BASE_MISSING', 'body base keys must equal actor.bodyFields');
    if (!Array.isArray(slot.locks) || slot.locks.some(key => !actor.readScope.fields.includes(key)) || !unique(slot.locks)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'locks must reference this actor own declared fields');
    if (!Array.isArray(slot.unknowns) || slot.unknowns.some(value => typeof value !== 'string')) fail('ASSIGNMENT_STATE_BASE_MISSING', 'unknowns');
  }
  return state;
}

/** Explicit selection or source-bound scene evidence; never a default cast. */
export function selectActivation({ resource, selection, state = null } = {}) {
  validateAssignmentStateResource(resource);
  if (selection === undefined || selection === null) return Object.freeze({ contract: ASSIGNMENT_ACTIVATION_CONTRACT, active: false, reason: 'CLARIFICATION_REQUIRED' });
  if (!isObject(selection)) fail('ASSIGNMENT_ACTIVATION_INVALID', 'selection object required');
  if (!['explicit-selection', 'scene-evidence'].includes(selection.kind)) fail('ASSIGNMENT_ACTIVATION_INVALID', 'selection kind');
  const targetValue = selection.target;
  if (typeof targetValue !== 'string' || targetValue.trim() === '') fail('ASSIGNMENT_ACTIVATION_INVALID', 'exact target required');
  const matches = resource.openingTargets.filter(target => target.actorId === targetValue || target.name === targetValue);
  if (matches.length === 0) fail('ASSIGNMENT_ACTIVATION_DENIED', 'target is not an approved opening target');
  if (matches.length !== 1) fail('ASSIGNMENT_ACTIVATION_AMBIGUOUS', 'target is not unique');
  if (selection.kind === 'scene-evidence') {
    if (!isObject(selection.evidence) || typeof selection.evidence.basis !== 'string' || selection.evidence.basis.trim() === '') fail('ASSIGNMENT_ACTIVATION_EVIDENCE', 'exact scene evidence required');
    if (selection.evidence.targetActorId !== matches[0].actorId) fail('ASSIGNMENT_ACTIVATION_EVIDENCE', 'evidence target differs');
  }
  if (state !== null) validateBaseState(resource, state);
  const previous = state !== null && typeof state.activeActorId === 'string' ? state.activeActorId : null;
  const switched = previous !== null && previous !== matches[0].actorId;
  return Object.freeze({
    contract: ASSIGNMENT_ACTIVATION_CONTRACT,
    active: true,
    actorId: matches[0].actorId,
    slot: matches[0].slot,
    kind: selection.kind,
    previousActorId: previous,
    switched,
    cast: Object.freeze([{ actorId: matches[0].actorId, note: '' }])
  });
}

/** Self-only projection; @2 appearance fields appear only when selfRead is authorized. */
export function projectSelfState({ resource, activation, state } = {}) {
  validateAssignmentStateResource(resource);
  if (!isObject(activation) || activation.contract !== ASSIGNMENT_ACTIVATION_CONTRACT || activation.active !== true) fail('ASSIGNMENT_ACTIVATION_REQUIRED', 'active activation required');
  validateBaseState(resource, state);
  if (state.activeActorId !== activation.actorId) fail('ASSIGNMENT_CROSS_ACTOR_DENIED', 'state active actor differs from activation');
  const actor = actorOf(resource, activation.actorId);
  const slot = state.slots[actor.actorId];
  const v2 = isV2Resource(resource);
  const appearanceSelfRead = !v2 || resource.permissions.selfRead.authorized === true;
  const keys = actor.readScope.fields.filter(key => appearanceSelfRead || !APPEARANCE_RE.test(key));
  const fields = {};
  for (const key of keys) {
    if (!Object.hasOwn(slot.fields, key)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'self field missing');
    fields[key] = slot.fields[key];
  }
  const expected = v2 ? READ_COUNT + (appearanceSelfRead ? 2 : 0) : READ_COUNT;
  if (Object.keys(fields).length !== expected) fail('ASSIGNMENT_STATE_INVALID', 'self projection count');
  if (!v2) return Object.freeze({ contract: ASSIGNMENT_SELF_PROJECTION_CONTRACT, actorId: actor.actorId, slot: actor.slot, fields: Object.freeze(fields) });
  return Object.freeze({ contract: ASSIGNMENT_SELF_PROJECTION_CONTRACT, actorId: actor.actorId, slot: actor.slot,
    fields: Object.freeze(fields), appearanceSelfRead });
}

/** Build a model request from active self projection and the source rules. */
export function buildUpdateRequest({ resource, activation, state, input, finalText, recentTurns = [] } = {}) {
  const projection = projectSelfState({ resource, activation, state });
  if (typeof input !== 'string' || input.trim() === '') fail('ASSIGNMENT_STATE_INVALID', 'input required');
  if (typeof finalText !== 'string' || finalText.trim() === '') fail('ASSIGNMENT_STATE_INVALID', 'finalText required');
  const actor = actorOf(resource, projection.actorId);
  const v2 = isV2Resource(resource);
  const selfFields = { ...projection.fields };
  let appearanceFields = null;
  if (v2) {
    appearanceFields = appearanceKeysOf(actor);
    if (resource.permissions.stateWrite.authorized === true) {
      for (const key of appearanceFields) selfFields[key] = state.slots[actor.actorId].fields[key];
    }
  }
  const finish = rules => ({
    contract: ASSIGNMENT_UPDATE_REQUEST_CONTRACT,
    actorId: projection.actorId,
    slot: projection.slot,
    input,
    finalText,
    selfFields,
    numericFields: Object.keys(actor.numericFields),
    rules,
    ...(v2 ? { appearanceFields, appearanceWriteAuthorized: resource.permissions.stateWrite.authorized === true } : {}),
    recentTurns: Array.isArray(recentTurns) ? clone(recentTurns) : [],
    commitPhase: 'pre-commit'
  });
  if (!v2) return finish(resource.rules.map(rule => ({ id: rule.id, ruleRefs: [...rule.ruleRefs], condition: rule.condition, conditionSha256: rule.conditionSha256, constraints: rule.constraints })));
  return finish(resource.rules.map(rule => rule.id === ASSIGNMENT_APPEARANCE_RULE_ID
    ? { id: rule.id, ruleRefs: [...rule.ruleRefs], condition: rule.condition, conditionSha256: rule.conditionSha256,
      constraints: rule.constraints, updateFields: [...rule.updateFields], schemaPointers: [...rule.schemaPointers],
      ruleSourceSha256: rule.ruleSourceSha256, ruleRefHashes: rule.ruleRefHashes.map(row => ({ ...row })),
      ruleBindingSha256: rule.ruleBindingSha256 }
    : { id: rule.id, ruleRefs: [...rule.ruleRefs], condition: rule.condition, conditionSha256: rule.conditionSha256, constraints: rule.constraints }));
}

const proposalRule = (resource, id) => resource.rules.find(rule => rule.id === id);
const safePatchFields = (fields, allowed, at) => {
  if (fields === undefined) return {};
  if (!isObject(fields)) fail('ASSIGNMENT_UPDATE_SCHEMA', at + ' fields must be an object');
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!allowed.includes(key)) fail('ASSIGNMENT_UPDATE_UNAUTHORIZED_FIELD', at + ' field is outside the active actor 14 fields');
    if (key.includes('craft_recipe_index') || key.includes('recipe_index')) fail('ASSIGNMENT_UPDATE_RECIPE_DENIED', 'recipe index is not writable');
    out[key] = isObject(value) ? clone(value) : value;
  }
  return out;
};
const safeNumeric = (numeric, actor) => {
  if (numeric === undefined) return {};
  if (!isObject(numeric)) fail('ASSIGNMENT_UPDATE_SCHEMA', 'numeric must be an object');
  const out = {};
  for (const [key, delta] of Object.entries(numeric)) {
    if (!Object.hasOwn(actor.numericFields, key)) fail('ASSIGNMENT_UPDATE_NUMERIC_DENIED', 'numeric field is not this actor own four-value slot');
    if (typeof delta !== 'number' || !Number.isFinite(delta) || delta < 0 || delta > 1) fail('ASSIGNMENT_UPDATE_NUMERIC_RANGE', 'ordinary interaction delta must be 0..1 per value');
    out[key] = delta;
  }
  return out;
};

/**
 * Validate one model proposal. Empty operations are a legitimate no-change
 * result and never create a record. Conditions remain exact source identity:
 * the proposal must carry the same ruleRef and condition hash.
 */
export function validateUpdateProposal({ resource, activation, state, proposal, phase = 'pre-commit', judge = null } = {}) {
  validateAssignmentStateResource(resource);
  if (!isObject(activation) || activation.contract !== ASSIGNMENT_ACTIVATION_CONTRACT || activation.active !== true) fail('ASSIGNMENT_ACTIVATION_REQUIRED', 'active activation required');
  validateBaseState(resource, state);
  if (state.activeActorId !== activation.actorId) fail('ASSIGNMENT_CROSS_ACTOR_DENIED', 'state active actor differs');
  if (phase !== 'pre-commit') fail('ASSIGNMENT_UPDATE_TIMING', 'updates only at pre-commit');
  if (!isObject(proposal)) fail('ASSIGNMENT_UPDATE_SCHEMA', 'proposal object required');
  exactKeys(proposal, ['contract', 'actorId', 'operations'], 'proposal');
  if (proposal.contract !== ASSIGNMENT_UPDATE_PROPOSAL_CONTRACT) fail('ASSIGNMENT_UPDATE_SCHEMA', 'proposal contract');
  if (proposal.actorId !== activation.actorId) fail('ASSIGNMENT_CROSS_ACTOR_DENIED', 'proposal actor differs from active actor');
  if (!Array.isArray(proposal.operations)) fail('ASSIGNMENT_UPDATE_SCHEMA', 'operations must be an array');
  if (judge !== null && typeof judge === 'function') {
    const verdict = judge({ resource, activation, proposal });
    if (verdict !== true && verdict?.ok !== true) fail('ASSIGNMENT_JUDGE_REJECTED', 'judge rejected the proposal');
  }
  if (proposal.operations.length === 0) return Object.freeze({ contract: 'native-assignment-validated-update@1', actorId: activation.actorId, noChange: true, operations: Object.freeze([]), statePatch: Object.freeze({}) });
  const actor = actorOf(resource, activation.actorId);
  const allowedFields = actor.readScope.fields;
  const baseLocks = state.slots[activation.actorId].locks;
  const effectiveLocks = new Set(baseLocks);
  const numericSeen = new Set();
  const operations = [];
  let statePatch = {};
  for (const [index, operation] of proposal.operations.entries()) {
    if (!isObject(operation)) fail('ASSIGNMENT_UPDATE_SCHEMA', 'operation must be an object');
    const rule = proposalRule(resource, operation.ruleId);
    if (!rule) fail('ASSIGNMENT_STATE_RULE_UNKNOWN', 'unknown rule id');
    if (!Array.isArray(operation.ruleRefs) || operation.ruleRefs.length === 0 || operation.ruleRefs.some(ref => !rule.ruleRefs.includes(ref))) fail('ASSIGNMENT_UPDATE_CONDITION', 'ruleRefs differ from source rule');
    if (operation.conditionSha256 !== rule.conditionSha256) fail('ASSIGNMENT_UPDATE_CONDITION', 'source condition hash differs');
    const keys = Object.keys(operation).sort();
    const allowed = ['conditionSha256', 'ruleId', 'ruleRefs'];
    if (rule.id === 'slot-reselection') allowed.push('slot');
    if (rule.id === 'field-lock') allowed.push('lock');
    if (rule.id === 'update-timing') allowed.push('timing');
    if (rule.id === 'numeric-delta') allowed.push('numeric');
    if (rule.id === 'clone-canonical') allowed.push('fields');
    if (rule.id === ASSIGNMENT_APPEARANCE_RULE_ID) allowed.push('fields');
    if (rule.id === 'visibility-unknown') allowed.push('unknowns');
    if (keys.length !== allowed.length || keys.some(key => !allowed.includes(key))) fail('ASSIGNMENT_UPDATE_SCHEMA', 'operation has invalid fields');
    if (rule.id === 'slot-reselection') {
      if (typeof operation.slot !== 'string' || !resource.openingTargets.some(target => target.slot === operation.slot)) fail('ASSIGNMENT_UPDATE_SLOT', 'slot must be an approved opening target');
      const current = state.activeActorId; const next = actorOf(resource, resource.openingTargets.find(target => target.slot === operation.slot).actorId);
      if (next.actorId !== current) {
        const currentActor = actorOf(resource, current);
        statePatch = { ...statePatch, activeActorId: next.actorId, [`${currentActor.actorId}.show`]: false, [`${next.actorId}.show`]: true };
      }
    } else if (rule.id === 'field-lock') {
      if (!Array.isArray(operation.lock) || operation.lock.length === 0 || operation.lock.some(key => !allowedFields.includes(key)) || !unique(operation.lock)) fail('ASSIGNMENT_UPDATE_LOCK', 'lock must be exact own fields');
      if (baseLocks.some(key => !operation.lock.includes(key))) fail('ASSIGNMENT_UPDATE_LOCK', 'cannot silently unlock');
      for (const key of operation.lock) effectiveLocks.add(key);
      statePatch = { ...statePatch, [`${activation.actorId}.locks`]: [...new Set([...baseLocks, ...operation.lock])] };
    } else if (rule.id === 'update-timing') {
      if (operation.timing !== 'pre-commit') fail('ASSIGNMENT_UPDATE_TIMING', 'only pre-commit timing');
    } else if (rule.id === 'numeric-delta') {
      const deltas = safeNumeric(operation.numeric, actor);
      for (const key of Object.keys(deltas)) {
        if (numericSeen.has(key)) fail('ASSIGNMENT_UPDATE_NUMERIC_DUPLICATE', 'numeric key may appear only once per proposal');
        numericSeen.add(key);
      }
      statePatch = { ...statePatch, [`${activation.actorId}.numeric`]: { ...(statePatch[`${activation.actorId}.numeric`] ?? {}), ...deltas } };
    } else if (rule.id === 'clone-canonical') {
      const fields = safePatchFields(operation.fields, allowedFields, 'clone-canonical');
      const cloneKeys = Object.keys(fields);
      if (cloneKeys.some(key => !/_(?:clone_state|anchor_state)$/u.test(key))) fail('ASSIGNMENT_UPDATE_CLONE_DENIED', 'clone-canonical only clone/anchor fields');
      for (const key of cloneKeys) if (effectiveLocks.has(key)) fail('ASSIGNMENT_UPDATE_LOCKED', 'locked field update denied');
      statePatch = { ...statePatch, [`${activation.actorId}.fields`]: { ...(statePatch[`${activation.actorId}.fields`] ?? {}), ...fields } };
    } else if (rule.id === ASSIGNMENT_APPEARANCE_RULE_ID) {
      if (resource.permissions.stateWrite.authorized !== true) fail('ASSIGNMENT_UPDATE_APPEARANCE_DENIED', 'appearance state write is not authorized');
      const ownAppearance = appearanceKeysOf(actor);
      const fields = safePatchFields(operation.fields, ownAppearance, 'appearance-update');
      const appearanceKeys = Object.keys(fields);
      if (appearanceKeys.length === 0) fail('ASSIGNMENT_UPDATE_SCHEMA', 'appearance update requires at least one explicit field');
      for (const key of appearanceKeys) {
        if (effectiveLocks.has(key)) fail('ASSIGNMENT_UPDATE_LOCKED', 'locked field update denied');
        if (typeof fields[key] !== 'string') fail('ASSIGNMENT_UPDATE_TYPE', 'appearance value must be text');
      }
      statePatch = { ...statePatch, [`${activation.actorId}.fields`]: { ...(statePatch[`${activation.actorId}.fields`] ?? {}), ...fields } };
    } else if (rule.id === 'visibility-unknown') {
      if (!Array.isArray(operation.unknowns) || operation.unknowns.length === 0 || operation.unknowns.some(value => typeof value !== 'string' || value.trim() === '')) fail('ASSIGNMENT_UPDATE_UNKNOWN', 'unknowns required');
      const unknownKey = `${activation.actorId}.unknowns`;
      const existing = Object.hasOwn(statePatch, unknownKey) ? statePatch[unknownKey] : state.slots[activation.actorId].unknowns;
      statePatch = { ...statePatch, [unknownKey]: [...new Set([...existing, ...operation.unknowns])] };
    }
    operations.push(Object.freeze({ index, ruleId: rule.id, ruleRefs: Object.freeze([...operation.ruleRefs]), conditionSha256: rule.conditionSha256 }));
  }
  const candidate = {
    contract: 'native-assignment-validated-update@1',
    actorId: activation.actorId, noChange: false, operations: Object.freeze(operations), statePatch: Object.freeze(statePatch)
  };
  const after = applyValidatedUpdate({ resource, state, update: candidate });
  if (JSON.stringify(after) === JSON.stringify(state)) {
    return Object.freeze({ contract: 'native-assignment-validated-update@1', actorId: activation.actorId, noChange: true, operations: Object.freeze([]), statePatch: Object.freeze({}) });
  }
  return Object.freeze(candidate);
}

/** Apply a validated patch to a JSON state copy; caller base is never mutated. */
export function applyValidatedUpdate({ resource, state, update } = {}) {
  validateAssignmentStateResource(resource);
  validateBaseState(resource, state);
  if (!isObject(update) || update.contract !== 'native-assignment-validated-update@1') fail('ASSIGNMENT_UPDATE_SCHEMA', 'validated update required');
  const next = clone(state);
  for (const [key, value] of Object.entries(update.statePatch)) {
    if (key === 'activeActorId') { next.activeActorId = value; continue; }
    const [actorId, kind] = key.split('.');
    if (kind === 'show') {
      const actor = actorOf(resource, actorId);
      const field = actor.readScope.fields.find(name => SHOW_RE.test(name));
      if (!field) fail('ASSIGNMENT_UPDATE_SCHEMA', 'show field missing');
      next.slots[actorId].fields[field] = value;
    } else if (kind === 'locks') next.slots[actorId].locks = [...value];
    else if (kind === 'numeric') { for (const [numericKey, delta] of Object.entries(value)) { const current = next.slots[actorId].numeric[numericKey]; if (typeof current !== 'number' || !Number.isFinite(current)) fail('ASSIGNMENT_STATE_BASE_MISSING', 'numeric base value must be finite number'); const result = current + delta; if (!Number.isFinite(result)) fail('ASSIGNMENT_UPDATE_NUMERIC_RANGE', 'numeric result must be finite'); next.slots[actorId].numeric[numericKey] = result; } }
    else if (kind === 'unknowns') next.slots[actorId].unknowns = [...value];
    else if (kind === 'fields') next.slots[actorId].fields = { ...next.slots[actorId].fields, ...value };
    else if (kind === 'activeActorId') next.activeActorId = value;
    else fail('ASSIGNMENT_UPDATE_SCHEMA', 'unknown patch key');
  }
  validateBaseState(resource, next);
  return next;
}

/** One world-record proposal; no recipe index, no body write. */
export function buildWorldRecord({ resource, actorId, update, baseState, nextState } = {}) {
  validateAssignmentStateResource(resource);
  if (!isObject(update) || update.contract !== 'native-assignment-validated-update@1') fail('ASSIGNMENT_UPDATE_SCHEMA', 'validated update required');
  validateBaseState(resource, baseState);
  validateBaseState(resource, nextState);
  return {
    type: 'native-assignment-state-update',
    contract: ASSIGNMENT_WORLD_RECORD_CONTRACT,
    sourceSha256: resource.sourceSha256,
    candidateSha256: resource.candidateSha256,
    ...(isV2Resource(resource) ? { resourceContract: ASSIGNMENT_STATE_RESOURCE_CONTRACT_V2,
      parentResourceSha256: resource.parentResourceSha256, extensionSha256: resource.extensionSha256 } : {}),
    actorId,
    operations: update.operations.map(row => ({ ruleId: row.ruleId, ruleRefs: [...row.ruleRefs], conditionSha256: row.conditionSha256 })),
    state: clone(nextState)
  };
}


/** A slot switch/hide record; used when activation changes the active actor. */
export function buildActivationRecord({ resource, baseState, activation } = {}) {
  validateAssignmentStateResource(resource);
  validateBaseState(resource, baseState);
  if (!isObject(activation) || activation.active !== true) fail('ASSIGNMENT_ACTIVATION_REQUIRED', 'active activation required');
  const actor = actorOf(resource, activation.actorId);
  const next = clone(baseState);
  const showField = actor.readScope.fields.find(name => SHOW_RE.test(name));
  if (!showField) fail('ASSIGNMENT_UPDATE_SCHEMA', 'show field missing');
  if (next.activeActorId !== actor.actorId) {
    if (next.activeActorId !== null) {
      const previous = actorOf(resource, next.activeActorId);
      const previousShow = previous.readScope.fields.find(name => SHOW_RE.test(name));
      if (previousShow) next.slots[previous.actorId].fields[previousShow] = false;
    }
    next.activeActorId = actor.actorId;
  }
  next.slots[actor.actorId].fields[showField] = true;
  validateBaseState(resource, next);
  return {
    type: 'native-assignment-state-update',
    contract: ASSIGNMENT_WORLD_RECORD_CONTRACT,
    sourceSha256: resource.sourceSha256,
    candidateSha256: resource.candidateSha256,
    ...(isV2Resource(resource) ? { resourceContract: ASSIGNMENT_STATE_RESOURCE_CONTRACT_V2,
      parentResourceSha256: resource.parentResourceSha256, extensionSha256: resource.extensionSha256 } : {}),
    actorId: actor.actorId,
    operations: [],
    state: clone(next)
  };
}

export function applyActivationRecord({ resource, state, activation } = {}) {
  return buildActivationRecord({ resource, baseState: state, activation }).state;
}
/** Deterministic replay of our own records over the exact source base. */
export function foldWorldRecords({ resource, baseState, records } = {}) {
  validateAssignmentStateResource(resource);
  validateBaseState(resource, baseState);
  if (!Array.isArray(records)) fail('ASSIGNMENT_STATE_RECORDS', 'records array required');
  let state = clone(baseState);
  for (const [index, record] of records.entries()) {
    if (!isObject(record) || record.type !== 'native-assignment-state-update') continue;
    if (record.contract !== ASSIGNMENT_WORLD_RECORD_CONTRACT) fail('ASSIGNMENT_STATE_RECORDS', 'record contract');
    if (record.sourceSha256 !== resource.sourceSha256 || record.candidateSha256 !== resource.candidateSha256) fail('ASSIGNMENT_STATE_SOURCE_DRIFT', 'record source/candidate identity differs');
    if (isV2Resource(resource)) {
      if (record.resourceContract !== ASSIGNMENT_STATE_RESOURCE_CONTRACT_V2
        || record.parentResourceSha256 !== resource.parentResourceSha256
        || record.extensionSha256 !== resource.extensionSha256) fail('ASSIGNMENT_STATE_SOURCE_DRIFT', 'record does not belong to this @2 resource identity');
    } else if (record.resourceContract !== undefined || record.parentResourceSha256 !== undefined || record.extensionSha256 !== undefined) {
      fail('ASSIGNMENT_STATE_RECORDS', 'record belongs to another resource version');
    }
    if (!isObject(record.state)) fail('ASSIGNMENT_STATE_RECORDS', 'record state');
    state = clone(record.state);
  }
  validateBaseState(resource, state);
  return state;
}

/**
 * A successfully produced proposal gets at most one parse/validation correction.
 * A produce rejection propagates unchanged: the runtime has already failed that
 * model call. Commit remains outside the correction loop and is never repeated.
 * The identity parser preserves existing object-producing callers.
 */
export async function proposeAndCommitOnce({ resource, activation, baseState, phase = 'pre-commit', produce, parseProposal = value => value, judge = null, commit } = {}) {
  if (typeof produce !== 'function') fail('ASSIGNMENT_STATE_INVALID', 'produce callback required');
  if (typeof parseProposal !== 'function') fail('ASSIGNMENT_STATE_INVALID', 'parseProposal callback required');
  if (typeof commit !== 'function') fail('ASSIGNMENT_STATE_INVALID', 'commit callback required');
  validateBaseState(resource, baseState);
  let lastError = null;
  let validated = null;
  let proposal = null;
  let attempts = 0;
  // Acquiring model output is outside the catch: only successful output may
  // need a protocol/business correction, never a rejected model call.
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    attempts = attempt;
    const produced = await produce({ attempt, previousError: lastError === null ? null : lastError.code });
    try {
      proposal = parseProposal(produced);
      validated = validateUpdateProposal({ resource, activation, state: baseState, proposal, phase, judge });
      break;
    } catch (error) {
      lastError = error;
      if (attempt === 2) throw error;
    }
  }
  if (validated === null) throw lastError ?? new AssignmentStateError('ASSIGNMENT_UPDATE_REJECTED', 'proposal rejected');
  if (validated.noChange) return Object.freeze({ committed: false, noChange: true, attempts, proposal });
  const state = applyValidatedUpdate({ resource, state: baseState, update: validated });
  const record = buildWorldRecord({ resource, actorId: activation.actorId, update: validated, baseState, nextState: state });
  await commit(record);
  return Object.freeze({ committed: true, noChange: false, attempts, state, record });
}

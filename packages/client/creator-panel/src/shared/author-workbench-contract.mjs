/**
 * Creator-panel author workbench contract increments.
 *
 * These are wire DTOs only. The workbench bodies come from the existing
 * creator-document-public-view@1 projection; this layer adds no store, session,
 * proposal or confirmation logic.
 */
export const AUTHOR_WORKBENCH_CONTRACT = 'creator-panel-author-workbench@1';
export const AUTHOR_ENTER_CONTRACT = 'creator-panel-author-enter@1';
export const AUTHOR_PROPOSAL_CONTRACT = 'creator-panel-author-proposal@1';
export const AUTHOR_CONFIRM_CONTRACT = 'creator-panel-author-confirm@1';
export const AUTHOR_RECONCILE_CONTRACT = 'creator-panel-author-reconcile@1';
export const AUTHOR_CLOSE_CONTRACT = 'creator-panel-author-close@1';
export const CONDITION_PREVIEW_CONTRACT = 'creator-panel-condition-preview@1';
export const CONDITION_PREVIEW_FIELDS = Object.freeze([
  'w_loc', 'w_time', 'w_weather', 'p_name', 'p_title', 'p_realm', 'p_alch', 'p_mp', 'p_load', 'p_objective'
]);
const CONDITION_PREVIEW_CODES = new Set([
  'C01_CONDITION_INPUT', 'C01_CONDITION_IDENTITY', 'C01_CONDITION_DRIFT',
  'C01_CONDITION_PERMISSION', 'C01_CONDITION_UNKNOWN'
]);
const CONDITION_PREVIEW_STATES = new Set(['visible', 'hidden', 'unknown']);
const CONDITION_PREVIEW_REASONS = new Set([
  'trusted-condition-true', 'trusted-condition-false', 'condition-input-missing', 'condition-input-unknown'
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const BINDING_FIELDS = Object.freeze(['projectId', 'sessionId', 'requestId', 'proposalId', 'baseVersion',
  'baseCandidateSha256', 'profileSha256', 'sourceArchiveDigest', 'changesDigest', 'digest']);
const CHECKPOINT_FIELDS = Object.freeze(['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256']);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = (detail) => { throw Object.assign(new Error(detail), { code: 'AUTHOR_WORKBENCH_DTO_INVALID' }); };
const text = (value, at) => { if (typeof value !== 'string' || value === '') invalid(at); return value; };
const integer = (value, at) => { if (!Number.isSafeInteger(value) || value < 0) invalid(at); return value; };
const hash = (value, at) => { if (typeof value !== 'string' || !HASH.test(value)) invalid(at); return value; };
const identifier = (value, at) => { if (typeof value !== 'string' || !UUID.test(value)) invalid(at); return value; };
const exact = (value, keys, at) => {
  if (!isObject(value)) invalid(at);
  const own = Object.keys(value);
  if (own.length !== keys.length || !keys.every((key) => Object.hasOwn(value, key))) invalid(at);
  return value;
};
const exactList = (value, allowed, at) => {
  if (!Array.isArray(value)) invalid(at);
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string' || !allowed.includes(item) || seen.has(item)) invalid(at);
    seen.add(item);
  }
  return Object.freeze([...value]);
};
export function parseAuthorCheckpoint(value) {
  exact(value, CHECKPOINT_FIELDS, 'checkpoint');
  if (!text(value.projectId, 'checkpoint.projectId')) invalid('checkpoint.projectId');
  return Object.freeze({
    projectId: value.projectId,
    sequence: integer(value.sequence, 'checkpoint.sequence'),
    headSha256: hash(value.headSha256, 'checkpoint.headSha256'),
    version: integer(value.version, 'checkpoint.version'),
    candidateSha256: hash(value.candidateSha256, 'checkpoint.candidateSha256')
  });
}
export function parseAuthorBinding(value) {
  exact(value, BINDING_FIELDS, 'binding');
  const parsed = {
    projectId: identifier(value.projectId, 'binding.projectId'),
    sessionId: identifier(value.sessionId, 'binding.sessionId'),
    requestId: identifier(value.requestId, 'binding.requestId'),
    proposalId: identifier(value.proposalId, 'binding.proposalId'),
    baseVersion: integer(value.baseVersion, 'binding.baseVersion'),
    baseCandidateSha256: hash(value.baseCandidateSha256, 'binding.baseCandidateSha256'),
    profileSha256: hash(value.profileSha256, 'binding.profileSha256'),
    sourceArchiveDigest: hash(value.sourceArchiveDigest, 'binding.sourceArchiveDigest'),
    changesDigest: hash(value.changesDigest, 'binding.changesDigest'),
    digest: hash(value.digest, 'binding.digest')
  };
  return Object.freeze(parsed);
}
export function parseAuthorChange(value) {
  exact(value, ['op', 'fieldId', 'value'], 'change');
  if (value.op !== 'set-value' || typeof value.fieldId !== 'string' || value.fieldId === '') invalid('change');
  const scalar = value.value;
  if (!(scalar === null || typeof scalar === 'string' || typeof scalar === 'boolean'
    || (typeof scalar === 'number' && Number.isFinite(scalar)))) invalid('change.value');
  return Object.freeze({ op: 'set-value', fieldId: value.fieldId, value: scalar });
}
const changes = (value) => {
  if (!Array.isArray(value)) invalid('changes');
  const seen = new Set();
  return Object.freeze(value.map((row) => {
    const parsed = parseAuthorChange(row);
    if (seen.has(parsed.fieldId)) invalid('duplicate change');
    seen.add(parsed.fieldId);
    return parsed;
  }));
};
const selection = (value) => exactList(value, value, 'selection');
export const AuthorEnterInputSchema = Object.freeze({
  parse(input) {
    exact(input, ['projectId', 'checkpoint'], 'author enter input');
    return Object.freeze({ projectId: text(input.projectId, 'projectId'), checkpoint: parseAuthorCheckpoint(input.checkpoint) });
  }
});
export const AuthorGetStateInputSchema = Object.freeze({
  parse(input) {
    exact(input, ['projectId'], 'author state input');
    return Object.freeze({ projectId: text(input.projectId, 'projectId') });
  }
});
export const AuthorProposeInputSchema = Object.freeze({
  parse(input) {
    exact(input, ['projectId', 'mode', 'authorInput', 'targetSelection', 'changes'], 'author propose input');
    const mode = input.mode;
    if (mode !== 'author' && mode !== 'preserve') invalid('author propose mode');
    if (typeof input.authorInput !== 'string' || input.authorInput === '') invalid('authorInput');
    if (!Array.isArray(input.targetSelection) || !input.targetSelection.every((row) => typeof row === 'string' && row !== '')) {
      invalid('targetSelection');
    }
    const targetSelection = Object.freeze([...new Set(input.targetSelection)]);
    const typedChanges = changes(input.changes);
    if (mode === 'preserve' && (targetSelection.length !== 0 || typedChanges.length !== 0)) invalid('preserve requires empty');
    if (mode === 'author' && targetSelection.length === 0) invalid('author requires selection');
    return Object.freeze({ projectId: text(input.projectId, 'projectId'), mode, authorInput: input.authorInput,
      targetSelection, changes: typedChanges });
  }
});
export const AuthorReviseInputSchema = Object.freeze({
  parse(input) {
    exact(input, ['projectId', 'binding', 'changes'], 'author revise input');
    return Object.freeze({ projectId: text(input.projectId, 'projectId'), binding: parseAuthorBinding(input.binding),
      changes: changes(input.changes) });
  }
});
export const AuthorRejectInputSchema = Object.freeze({
  parse(input) {
    exact(input, ['projectId', 'binding', 'reason'], 'author reject input');
    if (typeof input.reason !== 'string' || input.reason.trim() === '') invalid('reason');
    return Object.freeze({ projectId: text(input.projectId, 'projectId'), binding: parseAuthorBinding(input.binding),
      reason: input.reason });
  }
});
export const AuthorConfirmInputSchema = Object.freeze({
  parse(input) {
    exact(input, ['projectId', 'binding', 'requestId'], 'author confirm input');
    return Object.freeze({ projectId: text(input.projectId, 'projectId'), binding: parseAuthorBinding(input.binding),
      requestId: text(input.requestId, 'requestId') });
  }
});
export const AuthorReconcileInputSchema = Object.freeze({
  parse(input) {
    exact(input, ['projectId'], 'author reconcile input');
    return Object.freeze({ projectId: text(input.projectId, 'projectId') });
  }
});
export const AuthorCloseInputSchema = AuthorGetStateInputSchema;

const proposalFields = Object.freeze(['binding', 'changes', 'targetSelection', 'changed', 'differences', 'applied', 'runtimeVerified']);
export function parseAuthorProposal(value) {
  exact(value, proposalFields, 'proposal');
  if (typeof value.changed !== 'boolean' || value.applied !== false || value.runtimeVerified !== false) invalid('proposal flags');
  if (!Array.isArray(value.differences)) invalid('differences');
  return Object.freeze({
    binding: parseAuthorBinding(value.binding),
    changes: changes(value.changes),
    targetSelection: Object.freeze([...value.targetSelection]),
    changed: value.changed,
    differences: Object.freeze(value.differences.map((row) => {
      exact(row, ['fieldId', 'before', 'after'], 'difference');
      return Object.freeze({ fieldId: row.fieldId, before: row.before, after: row.after });
    })),
    applied: false,
    runtimeVerified: false
  });
}
const projectStateFields = Object.freeze(['projectId', 'sourceId', 'profileId', 'profileSha256', 'sourceArchiveDigest',
  'sourceManifestDigest', 'checkpoint', 'version', 'candidate', 'registry', 'compatibility', 'authorRecords',
  'applied', 'runtimeVerified', 'sessionId', 'status', 'proposal', 'lastFailure', 'uncertainty']);
export function parseAuthorWorkbenchState(value, expectedProjectId) {
  exact(value, projectStateFields, 'workbench state');
  if (value.projectId !== expectedProjectId) invalid('workbench project mismatch');
  if (value.applied !== false || value.runtimeVerified !== false) invalid('workbench flags');
  if (!Array.isArray(value.registry) || !Array.isArray(value.authorRecords?.explicit)
    || !Array.isArray(value.authorRecords?.suggestions) || !Array.isArray(value.authorRecords?.rejected)
    || !Array.isArray(value.authorRecords?.confirmed)) invalid('workbench records');
  return Object.freeze({
    ...value,
    projectId: value.projectId,
    checkpoint: parseAuthorCheckpoint(value.checkpoint),
    proposal: value.proposal === null ? null : parseAuthorProposal(value.proposal),
    registry: Object.freeze(value.registry),
    authorRecords: Object.freeze(value.authorRecords),
    applied: false,
    runtimeVerified: false
  });
}
export function parseAuthorEnterResult(value, expected) {
  exact(value, ['contract', 'projectId', 'sessionId', 'checkpoint', 'state'], 'author enter result');
  if (value.contract !== AUTHOR_ENTER_CONTRACT || value.projectId !== expected.projectId) invalid('author enter result');
  return Object.freeze({ contract: AUTHOR_ENTER_CONTRACT, projectId: value.projectId, sessionId: identifier(value.sessionId, 'sessionId'),
    checkpoint: parseAuthorCheckpoint(value.checkpoint),
    state: parseAuthorWorkbenchState(value.state, expected.projectId) });
}
function parseConditionProjectionIdentity(value) {
  exact(value, ['private', 'summary', 'handoff'], 'condition projection identity');
  const one = (entry, at) => {
    exact(entry, ['bytes', 'sha256'], at);
    integer(entry.bytes, `${at}.bytes`);
    hash(entry.sha256, `${at}.sha256`);
    return Object.freeze({ bytes: entry.bytes, sha256: entry.sha256 });
  };
  return Object.freeze({
    private: one(value.private, 'condition projection private'),
    summary: one(value.summary, 'condition projection summary'),
    handoff: one(value.handoff, 'condition projection handoff')
  });
}
function parseConditionIdentity(value) {
  exact(value, ['projectId', 'sourceId', 'sourceSha256', 'checkpoint', 'projection'], 'condition preview identity');
  exact(value.checkpoint, ['sequence', 'version', 'headSha256', 'candidateSha256'], 'condition preview checkpoint');
  return Object.freeze({
    projectId: text(value.projectId, 'condition preview projectId'),
    sourceId: text(value.sourceId, 'condition preview sourceId'),
    sourceSha256: hash(value.sourceSha256, 'condition preview sourceSha256'),
    checkpoint: Object.freeze({
      sequence: integer(value.checkpoint.sequence, 'condition preview checkpoint.sequence'),
      version: integer(value.checkpoint.version, 'condition preview checkpoint.version'),
      headSha256: hash(value.checkpoint.headSha256, 'condition preview checkpoint.headSha256'),
      candidateSha256: hash(value.checkpoint.candidateSha256, 'condition preview checkpoint.candidateSha256')
    }),
    projection: parseConditionProjectionIdentity(value.projection)
  });
}
export function parseConditionPreview(value) {
  if (!isObject(value) || value.contract !== CONDITION_PREVIEW_CONTRACT) invalid('condition preview');
  if (value.status === 'unavailable') {
    exact(value, ['contract', 'status', 'code'], 'condition preview unavailable');
    if (!CONDITION_PREVIEW_CODES.has(value.code)) invalid('condition preview code');
    return Object.freeze({ contract: CONDITION_PREVIEW_CONTRACT, status: 'unavailable', code: value.code });
  }
  exact(value, ['contract', 'status', 'inputKey', 'inputOutcome', 'identity', 'fields', 'counts'], 'condition preview ready');
  if (value.status !== 'ready' || value.inputKey !== 'p1.on') invalid('condition preview ready');
  if (!CONDITION_PREVIEW_STATES.has(value.inputOutcome)) invalid('condition preview input outcome');
  const identity = parseConditionIdentity(value.identity);
  if (!Array.isArray(value.fields) || value.fields.length !== CONDITION_PREVIEW_FIELDS.length) invalid('condition preview fields');
  const fields = value.fields.map((field, index) => {
    exact(field, ['key', 'state', 'visible', 'reason'], 'condition preview field');
    if (field.key !== CONDITION_PREVIEW_FIELDS[index]) invalid('condition preview field key');
    if (!CONDITION_PREVIEW_STATES.has(field.state)) invalid('condition preview field state');
    if (field.visible !== (field.state === 'visible' ? true : field.state === 'hidden' ? false : null)) invalid('condition preview field visible');
    if (typeof field.reason !== 'string' || !CONDITION_PREVIEW_REASONS.has(field.reason)) invalid('condition preview field reason');
    return Object.freeze({ key: field.key, state: field.state, visible: field.visible, reason: field.reason });
  });
  exact(value.counts, ['visible', 'hidden', 'unknown'], 'condition preview counts');
  const counts = Object.freeze({
    visible: integer(value.counts.visible, 'condition preview count visible'),
    hidden: integer(value.counts.hidden, 'condition preview count hidden'),
    unknown: integer(value.counts.unknown, 'condition preview count unknown')
  });
  if (counts.visible + counts.hidden + counts.unknown !== CONDITION_PREVIEW_FIELDS.length) invalid('condition preview count total');
  if (value.inputOutcome === 'visible' && counts.visible !== CONDITION_PREVIEW_FIELDS.length) invalid('condition preview visible count');
  if (value.inputOutcome === 'hidden' && counts.hidden !== CONDITION_PREVIEW_FIELDS.length) invalid('condition preview hidden count');
  if (value.inputOutcome === 'unknown' && counts.unknown !== CONDITION_PREVIEW_FIELDS.length) invalid('condition preview unknown count');
  return Object.freeze({
    contract: CONDITION_PREVIEW_CONTRACT, status: 'ready', inputKey: 'p1.on', inputOutcome: value.inputOutcome,
    identity, fields: Object.freeze(fields), counts
  });
}
export function parseAuthorStateResult(value, expected) {
  if (!isObject(value)) invalid('author state result');
  const own = Object.keys(value);
  if (!own.every((key) => ['contract', 'projectId', 'state', 'conditionPreview'].includes(key))
    || !['contract', 'projectId', 'state'].every((key) => Object.hasOwn(value, key))) invalid('author state result');
  if (value.contract !== AUTHOR_WORKBENCH_CONTRACT || value.projectId !== expected.projectId) invalid('author state result');
  const result = {
    contract: AUTHOR_WORKBENCH_CONTRACT,
    projectId: value.projectId,
    state: parseAuthorWorkbenchState(value.state, expected.projectId)
  };
  if (Object.hasOwn(value, 'conditionPreview')) result.conditionPreview = parseConditionPreview(value.conditionPreview);
  return Object.freeze(result);
}
export function parseAuthorProposalResult(value, expected) {
  exact(value, ['contract', 'projectId', 'proposal'], 'author proposal result');
  if (value.contract !== AUTHOR_PROPOSAL_CONTRACT || value.projectId !== expected.projectId) invalid('proposal result');
  return Object.freeze({ contract: AUTHOR_PROPOSAL_CONTRACT, projectId: value.projectId, proposal: parseAuthorProposal(value.proposal) });
}
export function parseAuthorConfirmResult(value, expected) {
  exact(value, ['contract', 'projectId', 'status', 'confirmationId', 'candidateSha256', 'checkpoint', 'stateRead', 'runtimeVerified'], 'confirm result');
  if (value.contract !== AUTHOR_CONFIRM_CONTRACT || value.projectId !== expected.projectId) invalid('confirm result');
  if (value.status !== 'committed' && value.status !== 'already_committed') invalid('confirm status');
  if (value.stateRead !== 'ok' && value.stateRead !== 'failed') invalid('confirm stateRead');
  if (value.stateRead === 'failed' && value.checkpoint !== null) invalid('confirm failed read checkpoint');
  if (value.runtimeVerified !== false) invalid('confirm verification');
  return Object.freeze({ contract: AUTHOR_CONFIRM_CONTRACT, projectId: value.projectId, status: value.status,
    confirmationId: hash(value.confirmationId, 'confirmationId'), candidateSha256: hash(value.candidateSha256, 'candidateSha256'),
    checkpoint: value.checkpoint === null ? null : parseAuthorCheckpoint(value.checkpoint),
    stateRead: value.stateRead, runtimeVerified: false });
}
export function parseAuthorReconcileResult(value, expected) {
  exact(value, ['contract', 'projectId', 'status'], 'reconcile result');
  if (value.contract !== AUTHOR_RECONCILE_CONTRACT || value.projectId !== expected.projectId) invalid('reconcile result');
  if (!['committed', 'not_committed', 'no_uncertainty'].includes(value.status)) invalid('reconcile status');
  return Object.freeze({ contract: AUTHOR_RECONCILE_CONTRACT, projectId: value.projectId, status: value.status });
}
export function parseAuthorCloseResult(value, expected) {
  exact(value, ['contract', 'projectId', 'status'], 'close result');
  if (value.contract !== AUTHOR_CLOSE_CONTRACT || value.projectId !== expected.projectId) invalid('close result');
  if (value.status !== 'closed' && value.status !== 'already_closed') invalid('close status');
  return Object.freeze({ contract: AUTHOR_CLOSE_CONTRACT, projectId: value.projectId, status: value.status });
}

export const AUTHOR_ERROR_CONTRACT = 'creator-panel-author-error@1';
const ERROR_STAGES = Object.freeze(['enter', 'state', 'propose', 'revise', 'reject', 'confirm', 'reconcile', 'close', 'transport']);
const ERROR_ACTIONS = Object.freeze(['read', 'write', 'confirm', 'reconcile', 'close']);
const COMMIT_STATUSES = Object.freeze(['known', 'unknown', 'committed', 'not_committed']);
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
export function makeAuthorError({ projectId, operation, error } = {}) {
  const safeProject = typeof projectId === 'string' && projectId !== '' ? projectId : null;
  const safeOperation = ERROR_STAGES.includes(operation) ? operation : 'transport';
  const raw = error !== null && typeof error === 'object' ? error : {};
  const code = typeof raw.code === 'string' && SAFE_CODE.test(raw.code) ? raw.code : 'AUTHOR_RPC_FAILED';
  const stage = ERROR_STAGES.includes(raw.stage) ? raw.stage : safeOperation;
  const action = ERROR_ACTIONS.includes(raw.action) ? raw.action : (safeOperation === 'confirm' ? 'confirm' : 'write');
  const commitStatus = COMMIT_STATUSES.includes(raw.commitStatus) ? raw.commitStatus : undefined;
  return Object.freeze({ contract: AUTHOR_ERROR_CONTRACT, projectId: safeProject, operation: safeOperation,
    error: Object.freeze({ code, stage, action, retryable: false, autoRetry: false,
      unknown: raw.unknown === true || commitStatus === 'unknown',
      ...(commitStatus === undefined ? {} : { commitStatus }) }) });
}
export function parseAuthorError(value, expected) {
  exact(value, ['contract', 'projectId', 'operation', 'error'], 'author error');
  if (value.contract !== AUTHOR_ERROR_CONTRACT) invalid('author error contract');
  if (expected?.projectId !== undefined && value.projectId !== expected.projectId) invalid('author error project');
  if (!ERROR_STAGES.includes(value.operation)) invalid('author error operation');
  exact(value.error, ['code', 'stage', 'action', 'retryable', 'autoRetry', 'unknown', ...(value.error?.commitStatus === undefined ? [] : ['commitStatus'])], 'author error detail');
  if (typeof value.error.code !== 'string' || !SAFE_CODE.test(value.error.code)) invalid('author error code');
  if (!ERROR_STAGES.includes(value.error.stage) || !ERROR_ACTIONS.includes(value.error.action)) invalid('author error classification');
  if (value.error.retryable !== false || value.error.autoRetry !== false || typeof value.error.unknown !== 'boolean') invalid('author error flags');
  if (value.error.commitStatus !== undefined && !COMMIT_STATUSES.includes(value.error.commitStatus)) invalid('author error commitStatus');
  return Object.freeze({ contract: AUTHOR_ERROR_CONTRACT, projectId: value.projectId, operation: value.operation,
    error: Object.freeze({ code: value.error.code, stage: value.error.stage, action: value.error.action,
      retryable: false, autoRetry: false, unknown: value.error.unknown,
      ...(value.error.commitStatus === undefined ? {} : { commitStatus: value.error.commitStatus }) }) });
}

// ---------------------------------------------------------------------------
// R9 native generation wire increment. Two explicit stages only:
// prepare (draft identity, unapproved) -> build (generated-unapproved version).
// These are host-private outputs projected to a fixed safe shape: no paths, no
// raw source bytes, no draft text, no workflow handle. The host-private
// templateVersionWorkflow itself never crosses this module.
// ---------------------------------------------------------------------------
export const NATIVE_GENERATION_CONTRACT = 'creator-panel-native-generation@1';
export const NATIVE_GENERATION_PREPARED_PHASE = 'prepared';
export const NATIVE_GENERATION_BUILT_PHASE = 'built';
export const NATIVE_GENERATION_PREPARED_STATUS = 'unapproved';
export const NATIVE_GENERATION_BUILT_STATUS = 'generated-unapproved';

const sameCheckpointFields = (a, b) => CHECKPOINT_FIELDS.every((key) => a[key] === b[key]);

/** Both native generation methods take exactly the resolved project, the full
 * five-field checkpoint and one request identity. No paths/options/selection. */
export const NativeGenerationInputSchema = Object.freeze({
  parse(input) {
    exact(input, ['projectId', 'checkpoint', 'requestId'], 'native generation input');
    return Object.freeze({
      projectId: text(input.projectId, 'projectId'),
      checkpoint: parseAuthorCheckpoint(input.checkpoint),
      requestId: text(input.requestId, 'requestId')
    });
  }
});

function nativeExpected(value, expected) {
  if (value.projectId !== expected.projectId || value.requestId !== expected.requestId) {
    invalid('native generation result identity mismatch');
  }
  if (!sameCheckpointFields(value.checkpoint, expected.checkpoint)) invalid('native generation result checkpoint mismatch');
}

/** Limited safe identity of the prepared draft: two hashes only. */
export function parseNativeGenerationDraft(value) {
  exact(value, ['candidateSha256', 'sourceSha256'], 'native generation draft');
  return Object.freeze({
    candidateSha256: hash(value.candidateSha256, 'draft.candidateSha256'),
    sourceSha256: hash(value.sourceSha256, 'draft.sourceSha256')
  });
}

export function parseNativeGenerationPrepared(value, expected) {
  exact(value, ['contract', 'projectId', 'requestId', 'phase', 'status', 'draft', 'checkpoint'], 'native generation prepared result');
  if (value.contract !== NATIVE_GENERATION_CONTRACT) invalid('native generation prepared contract');
  if (value.phase !== NATIVE_GENERATION_PREPARED_PHASE || value.status !== NATIVE_GENERATION_PREPARED_STATUS) {
    invalid('native generation prepared phase/status');
  }
  nativeExpected(value, expected);
  return Object.freeze({
    contract: NATIVE_GENERATION_CONTRACT,
    projectId: value.projectId,
    requestId: value.requestId,
    phase: NATIVE_GENERATION_PREPARED_PHASE,
    status: NATIVE_GENERATION_PREPARED_STATUS,
    draft: parseNativeGenerationDraft(value.draft),
    checkpoint: parseAuthorCheckpoint(value.checkpoint)
  });
}

export function parseNativeGenerationBuilt(value, expected) {
  exact(value, ['contract', 'projectId', 'requestId', 'phase', 'status', 'versionId', 'checkpoint'], 'native generation built result');
  if (value.contract !== NATIVE_GENERATION_CONTRACT) invalid('native generation built contract');
  if (value.phase !== NATIVE_GENERATION_BUILT_PHASE || value.status !== NATIVE_GENERATION_BUILT_STATUS) {
    invalid('native generation built phase/status');
  }
  nativeExpected(value, expected);
  return Object.freeze({
    contract: NATIVE_GENERATION_CONTRACT,
    projectId: value.projectId,
    requestId: value.requestId,
    phase: NATIVE_GENERATION_BUILT_PHASE,
    status: NATIVE_GENERATION_BUILT_STATUS,
    versionId: text(value.versionId, 'versionId'),
    checkpoint: parseAuthorCheckpoint(value.checkpoint)
  });
}
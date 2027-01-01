/**
 * Safe, identity-bound submit diagnostic (v3).
 *
 * Public RemoteError code stays CREATOR_PANEL_INTERNAL. Only source-enumerated
 * fixed failure codes are classified; no message/stack/cause/raw/private detail
 * is ever serialized. AG handoff may carry the same finite path whitelist used
 * by host-session-service.
 *
 * v3 adds one fixed field `commit`: the authoritative completed-record proof
 * gathered by the trusted session-instance port after a submit failure.
 *   'none'    -> the request is proven NOT committed; the same requestId/instance/
 *                original input may be retried explicitly by the player.
 *   'unknown' -> the outcome cannot be proven either way (transport lost, malformed
 *                answer, or the proof read itself failed); only "read first" is legal.
 * v2 payloads (older hosts) stay parseable and are conservatively mapped to
 * 'unknown': an older host never claimed a proof, so it cannot enable a retry.
 */
export const SUBMIT_DIAGNOSTIC_CONTRACT = 'creator-panel-submit-diagnostic@3';
export const SUBMIT_DIAGNOSTIC_CONTRACT_V2 = 'creator-panel-submit-diagnostic@2';
export const SUBMIT_DIAGNOSTIC_COMMIT_STATES = Object.freeze(['none', 'unknown']);
const STAGE = Object.freeze({
  handoff: 'handoff', assignment: 'assignment', model: 'model',
  runtime: 'runtime', session: 'session', instance: 'instance', boundary: 'boundary'
});
export const SUBMIT_DIAGNOSTIC_STAGES = Object.freeze(Object.values(STAGE));
const BOUNDARY_CODE = Object.freeze({
  'host-call': 'SUBMIT_BOUNDARY_HOST_CALL',
  'host-result': 'SUBMIT_BOUNDARY_HOST_RESULT',
  transport: 'SUBMIT_BOUNDARY_TRANSPORT',
  'client-result': 'SUBMIT_BOUNDARY_CLIENT_RESULT'
});
// Source-enumerated fixed codes only. Prefix families are expanded explicitly;
// arbitrary/unknown code strings are never accepted.
const CODE_STAGE = Object.freeze({
  SUBMIT_BOUNDARY_HOST_CALL: STAGE.boundary,
  SUBMIT_BOUNDARY_HOST_RESULT: STAGE.boundary,
  SUBMIT_BOUNDARY_TRANSPORT: STAGE.boundary,
  SUBMIT_BOUNDARY_CLIENT_RESULT: STAGE.boundary,
  AG_HANDOFF_INVALID: STAGE.handoff,
  ASSIGNMENT_JSON_INVALID: STAGE.assignment,
  HOST_MODEL_CLOSED: STAGE.model,
  HOST_MODEL_BUSY: STAGE.model,
  HOST_MODEL_EMPTY: STAGE.model,
  HOST_MODEL_FAILED: STAGE.model,
  AUTH: STAGE.model,
  QUOTA: STAGE.model,
  ACCOUNT_QUOTA: STAGE.model,
  MISSING_CREDENTIAL: STAGE.model,
  INVALID_CREDENTIAL: STAGE.model,
  UNKNOWN_MODEL: STAGE.model,
  CONTEXT_WINDOW_EXCEEDED: STAGE.model,
  EMPTY_RESPONSE: STAGE.model,
  PI_AI_ERROR: STAGE.model,
  RATE_LIMIT: STAGE.model,
  INVALID_REQUEST: STAGE.model,
  SERVER: STAGE.model,
  TIMEOUT: STAGE.model,
  TRANSPORT: STAGE.model,
  STREAM_FAILED: STAGE.model,
  HOST_STREAM_FAILED: STAGE.model,
  STREAM_INCOMPLETE: STAGE.model,
  HOST_STREAM_INVALID: STAGE.model,
  HOST_STREAM_AFTER_FINISH: STAGE.model,
  HOST_BINDING_DRIFT: STAGE.model,
  HOST_ROUTE_CONFIG_INVALID: STAGE.model,
  HOST_ROUTE_MISSING: STAGE.model,
  HOST_ROUTE_DRIFT: STAGE.model,
  HOST_CREDENTIAL_REF_MISSING: STAGE.model,
  HOST_CREDENTIAL_UNAVAILABLE: STAGE.model,
  HOST_CREDENTIAL_UNCONFIGURED: STAGE.model,
  HOST_LLM_REQUIRED: STAGE.model,
  HOST_BATCH_CONFIG_REQUIRED: STAGE.model,
  HOST_PROFILE_INVALID: STAGE.model,
  HOST_SETTINGS_UNAVAILABLE: STAGE.model,
  ABORTED: STAGE.model,
  INVOKE_INVALID: STAGE.model,
  TEXT_CALL_INVALID: STAGE.model,
  // model-backend fixed producer codes with literal throw sites in
  // adapters/rph-v3/model-backend/{packet,output,profile,backend,dsh-host-transport}.mjs.
  // Unknown/prefix-like values still fall through to the fixed boundary marker.
  PACKET_INVALID: STAGE.model,
  UNASSOCIATED_MESSAGE: STAGE.model,
  CORRELATION_CONTEXT_CHANGED: STAGE.model,
  CORRELATION_PREFIX_CHANGED: STAGE.model,
  CORRELATION_REQUEST_MISMATCH: STAGE.model,
  CORRELATION_RESULT_MISMATCH: STAGE.model,
  CORRELATION_RESULTS_MISSING: STAGE.model,
  CORRELATION_CAPACITY: STAGE.model,
  OUTPUT_TRUNCATED: STAGE.model,
  OUTPUT_INVALID: STAGE.model,
  TOOL_JSON_INVALID: STAGE.model,
  TOOL_SHAPE_INVALID: STAGE.model,
  UNKNOWN_TOOL: STAGE.model,
  UNSUPPORTED_CONTENT: STAGE.model,
  PROFILE_INVALID: STAGE.model,
  OFFLINE_ENDPOINT_REQUIRED: STAGE.model,
  OFFLINE_IDENTITY_REQUIRED: STAGE.model,
  BACKEND_INVALID: STAGE.model,
  BACKEND_CLOSED: STAGE.model,
  CALL_BUSY: STAGE.model,
  TOOL_ROUND_LIMIT: STAGE.model,
  TEXT_CALL_TOOL_UNSUPPORTED: STAGE.model,
  TRANSPORT_PROTOCOL_MISMATCH: STAGE.model,
  HOST_REQUEST_INVALID: STAGE.model,
  HOST_LLM_INVALID: STAGE.model,
  ADMISSION_REQUIRED: STAGE.model,
  ADMISSION_DENIED: STAGE.model,
  // runtime/execution fixed ContractError codes
  instance_closed: STAGE.runtime,
  agent_not_declared: STAGE.runtime,
  call_invalid: STAGE.runtime,
  turn_closed: STAGE.runtime,
  turn_invalid: STAGE.runtime,
  turn_no_output: STAGE.runtime,
  completed_request_missing: STAGE.runtime,
  emit_invalid: STAGE.runtime,
  emit_conflict: STAGE.runtime,
  proposal_conflict: STAGE.runtime,
  proposal_invalid: STAGE.runtime,
  state_mode_none: STAGE.runtime,
  version_conflict: STAGE.runtime,
  instance_busy: STAGE.runtime,
  request_id_conflict: STAGE.runtime,
  instance_invalid: STAGE.runtime,
  instance_not_found: STAGE.runtime,
  version_invalid: STAGE.runtime,
  store_busy: STAGE.runtime,
  store_readonly: STAGE.runtime,
  commit_invalid: STAGE.runtime,
  commit_failed: STAGE.runtime,
  agent_output_invalid: STAGE.runtime,
  step_hook_unknown: STAGE.runtime,
  step_output_invalid: STAGE.runtime,
  step_artifact_invalid: STAGE.runtime,
  step_source_invalid: STAGE.runtime,
  tool_input_invalid: STAGE.runtime,
  tool_schema_invalid: STAGE.runtime,
  tool_timeout: STAGE.runtime,
  program_closed: STAGE.runtime,
  program_execution_failed: STAGE.runtime,
  program_output_invalid: STAGE.runtime,
  resource_not_allowed: STAGE.runtime,
  // trusted session/instance fixed codes
  SESSION_CLOSED: STAGE.session,
  SESSION_MEMORY_INPUT_INVALID: STAGE.session,
  SESSION_HISTORIAN_ALREADY_CREATED: STAGE.session,
  SESSION_HISTORIAN_INPUT_INVALID: STAGE.session,
  SESSION_PACKAGE_INVALID: STAGE.session,
  SESSION_NATIVE_MODE_INVALID: STAGE.session,
  SESSION_APPROVAL_BINDING_REQUIRED: STAGE.session,
  SESSION_APPROVAL_BINDING_INVALID: STAGE.session,
  SESSION_APPROVAL_SNAPSHOT_MISMATCH: STAGE.session,
  SESSION_CONFIG_INVALID: STAGE.session,
  SESSION_BACKEND_INVALID: STAGE.session,
  SESSION_STORE_INVALID: STAGE.session,
  SESSION_TRUST_REQUIRED: STAGE.session,
  SESSION_NATIVE_RESULT_INVALID: STAGE.session,
  SESSION_INSTANCE_INVALID: STAGE.instance,
  SESSION_INSTANCE_UNSUPPORTED: STAGE.instance,
  SESSION_INSTANCE_NOT_FOUND: STAGE.instance,
  SESSION_INSTANCE_REVOKED: STAGE.instance,
  SESSION_INSTANCE_NOT_OPEN: STAGE.instance,
  SESSION_INSTANCE_CLOSED: STAGE.instance,
  SESSION_INSTANCE_ID_MISMATCH: STAGE.instance,
  SESSION_INSTANCE_REQUEST_REQUIRED: STAGE.instance,
  SESSION_INSTANCE_TEXT_REQUIRED: STAGE.instance,
  SESSION_INSTANCE_SUBMIT_INVALID: STAGE.instance,
  SESSION_INSTANCE_PACKAGE_MISMATCH: STAGE.instance,
  SESSION_INSTANCE_AMBIGUOUS: STAGE.instance,
  SESSION_INSTANCE_RESULT_UNKNOWN: STAGE.instance,
  SESSION_INSTANCE_RESULT_INVALID: STAGE.instance,
  SESSION_INSTANCE_RESULT_TURN_MISSING: STAGE.instance,
  SESSION_INSTANCE_RESULT_BINDING_MISMATCH: STAGE.instance,
  SESSION_INSTANCE_REQUEST_CONFLICT: STAGE.instance,
  SESSION_INSTANCE_VERSION_REQUIRED: STAGE.instance,
  SESSION_INSTANCE_PROJECT_REQUIRED: STAGE.instance,
  SESSION_INSTANCE_CHECKPOINT_INVALID: STAGE.instance,
  // Assignment/self-state entry-hook exact literal codes. These are the codes the
  // real approved C01 package can throw before crew execution when a natural-language
  // action names a target but the assignment hook has not been given a selection.
  ASSIGNMENT_SELECTION_REQUIRED: STAGE.assignment,
  ASSIGNMENT_ACTIVATION_AMBIGUOUS: STAGE.assignment,
  ASSIGNMENT_ACTIVATION_EMPTY: STAGE.assignment,
  ASSIGNMENT_CROSS_ACTOR_DENIED: STAGE.assignment,
  ASSIGNMENT_STATE_BASE_MISSING: STAGE.assignment,
  ASSIGNMENT_STATE_RECORDS: STAGE.assignment,
  ASSIGNMENT_UPDATE_SCHEMA: STAGE.assignment,
  NATIVE_ASSIGNMENT_STATE_PRODUCTION_MUTEX: STAGE.assignment,
  // Template-entry exact literal codes reachable on the submit path before/around
  // front/curator/compat/finalize. No prefix matching is used.
  API_READ_CONVERSATION_MISSING: STAGE.runtime,
  API_TOOL_RECORDS_INVALID: STAGE.runtime,
  API_TOOL_RECORDS_MISSING: STAGE.runtime,
  COMPAT_CONTRACT_INVALID: STAGE.runtime,
  COMPAT_RESULT_INVALID: STAGE.runtime,
  CURATOR_CONTRACT_INVALID: STAGE.runtime,
  CURATOR_CONVERSATION_INVALID: STAGE.runtime,
  CURATOR_MATERIALS_INVALID: STAGE.runtime,
  CURATOR_RULE_INVALID: STAGE.runtime,
  EMPTY_FINAL_TEXT: STAGE.runtime,
  NATIVE_CURATOR_RESULT_INVALID: STAGE.runtime,
  NATIVE_CURATOR_RULES_INVALID: STAGE.runtime,
  NATIVE_CURATOR_SELECTION_INVALID: STAGE.runtime,
  NATIVE_CURATOR_SELECTION_MISSING: STAGE.runtime,
  RESULT_SOURCE_MISSING: STAGE.runtime,
  STATE_FINALIZE_DUPLICATE: STAGE.runtime,
  STATE_PROPOSAL_INVALID: STAGE.runtime,
  // Local client service / action-query exact literal codes reachable before the
  // raw session submit (service closed, malformed identity/result, project mismatch).
  SERVICE_CLOSED: STAGE.runtime,
  BAD_REQUEST: STAGE.instance,
  SUBMIT_INVALID: STAGE.instance,
  PROJECT_ID_MISMATCH: STAGE.instance,
  CREATOR_ACTION_QUERY_INPUT_INVALID: STAGE.instance,
  CREATOR_ACTION_QUERY_INSTANCE_INVALID: STAGE.instance,
  CREATOR_ACTION_QUERY_PROJECT_INVALID: STAGE.instance,
  CREATOR_ACTION_QUERY_RESULT_INVALID: STAGE.instance
});
export const SUBMIT_DIAGNOSTIC_CODES = Object.freeze(Object.keys(CODE_STAGE));
const CODE_SET = new Set(SUBMIT_DIAGNOSTIC_CODES);
const STAGE_SET = new Set(SUBMIT_DIAGNOSTIC_STAGES);
const SAFE_ID = /^[A-Za-z0-9._-]{1,160}$/;
const HANDOFF_AT_ROOTS = new Set([
  'text', 'originalInput', 'front', 'publicEntities', 'content',
  'conversation', 'initial', 'frontProduct', 'producer', 'result', 'value'
]);
const HANDOFF_AT_SEGMENTS = new Set([
  'contract', 'kind', 'originalInput', 'intent', 'action', 'targetId', 'object',
  'wishes', 'settledResults', 'references', 'surface', 'entityId', 'basisRef',
  'unresolved', 'candidates', 'reason', 'id', 'name', 'aliases', 'alias',
  'scene', 'location', 'rules', 'materials', 'people', 'motive', 'oldPromise',
  'knowledge', 'input', 'text', 'agentId', 'callId', 'execution', 'producer'
]);
const MAX_DEPTH = 6;
const MAX_AT_LENGTH = 160;
function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function isIdentity(value) {
  return isObject(value) && typeof value.projectId === 'string' && SAFE_ID.test(value.projectId)
    && typeof value.instanceId === 'string' && SAFE_ID.test(value.instanceId)
    && typeof value.requestId === 'string' && SAFE_ID.test(value.requestId);
}
export function safeHandoffAt(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_AT_LENGTH) return null;
  const parts = value.split('/');
  if (!HANDOFF_AT_ROOTS.has(parts[0]) || parts.length > MAX_DEPTH) return null;
  for (const part of parts.slice(1)) {
    if (/^[0-9]{1,4}$/.test(part)) continue;
    if (!HANDOFF_AT_SEGMENTS.has(part)) return null;
  }
  return value;
}
const MAX_PROBES = 64;
function ownCode(value) {
  try { return value !== null && typeof value === 'object' && typeof value.code === 'string' ? value.code : null; }
  catch { return null; }
}
function probeKnownCode(root) {
  const seen = new Set();
  const queue = [{ value: root, depth: 0, layer: null }];
  let probes = 0;
  while (queue.length > 0 && probes < MAX_PROBES) {
    const item = queue.shift();
    probes += 1;
    if (item.depth > MAX_DEPTH) continue;
    const value = item.value;
    if (typeof value === 'string') {
      // A producer may reject with the exact fixed code string. Only an exact
      // member of the finite whitelist is accepted; arbitrary message text is not.
      if (CODE_SET.has(value)) return { code: value, layer: null };
      continue;
    }
    if (value === null || typeof value !== 'object') continue;
    if (seen.has(value)) continue;
    seen.add(value);
    const code = ownCode(value);
    if (code !== null && CODE_SET.has(code)) return { code, layer: value };
    // Preserve the original cause-chain contract, and additionally inspect an
    // AggregateError's errors array (a non-Error/failed-call details shape).
    let cause;
    try { cause = value.cause; } catch { cause = undefined; }
    if (cause !== undefined) queue.push({ value: cause, depth: item.depth + 1, layer: null });
    let errors;
    try { errors = value.errors; } catch { errors = undefined; }
    if (Array.isArray(errors)) {
      for (const error of errors) queue.push({ value: error, depth: item.depth + 1, layer: null });
    }
  }
  return null;
}
/**
 * The only accepted commit proof annotation: a trusted producer (the session
 * instance port) may attach `commitState:'none'` to a thrown error after it has
 * read the same trusted session's completed record and found none. Anything
 * else (absent, unreadable, foreign value) is conservatively 'unknown' — the
 * annotation is never trusted for cross-request identity, only for "no commit".
 */
export function commitStateOf(error) {
  try {
    const value = error !== null && typeof error === 'object' ? error.commitState : undefined;
    return value === 'none' ? 'none' : 'unknown';
  } catch {
    return 'unknown';
  }
}

export function buildSubmitDiagnostic(error, identity) {
  if (!isIdentity(identity)) return null;
  const found = probeKnownCode(error);
  if (found === null) return null;
  const { code, layer } = found;
  const stage = CODE_STAGE[code];
  const at = code === 'AG_HANDOFF_INVALID' && layer !== null ? safeHandoffAt(layer.at) : null;
  return Object.freeze({
    contract: SUBMIT_DIAGNOSTIC_CONTRACT,
    projectId: identity.projectId,
    instanceId: identity.instanceId,
    requestId: identity.requestId,
    stage,
    code,
    commit: commitStateOf(error),
    ...(at === null ? {} : { at })
  });
}
/**
 * Fixed boundary provenance only: never inspects an unknown source code/message/cause.
 * The transport/result boundary is always 'unknown' unless a caller passes an explicit
 * fixed commit proof (only 'none' is accepted; anything else becomes 'unknown').
 */
export function buildSubmitBoundaryDiagnostic(kind, identity, commit = 'unknown') {
  if (!isIdentity(identity)) return null;
  const code = BOUNDARY_CODE[kind];
  if (code === undefined) return null;
  return Object.freeze({
    contract: SUBMIT_DIAGNOSTIC_CONTRACT,
    projectId: identity.projectId,
    instanceId: identity.instanceId,
    requestId: identity.requestId,
    stage: STAGE.boundary,
    code,
    commit: commit === 'none' ? 'none' : 'unknown'
  });
}
export function parseSubmitDiagnostic(value, identity) {
  if (!isObject(value) || !isIdentity(identity)) return null;
  const keys = Object.keys(value);
  const version3 = value.contract === SUBMIT_DIAGNOSTIC_CONTRACT;
  const version2 = value.contract === SUBMIT_DIAGNOSTIC_CONTRACT_V2;
  if (!version3 && !version2) return null;
  const required = version3
    ? ['contract', 'projectId', 'instanceId', 'requestId', 'stage', 'code', 'commit']
    : ['contract', 'projectId', 'instanceId', 'requestId', 'stage', 'code'];
  if (keys.length < required.length || keys.length > required.length + 1) return null;
  for (const key of keys) if (key !== 'at' && !required.includes(key)) return null;
  if (value.projectId !== identity.projectId || value.instanceId !== identity.instanceId
    || value.requestId !== identity.requestId) return null;
  if (typeof value.stage !== 'string' || !STAGE_SET.has(value.stage)) return null;
  if (typeof value.code !== 'string' || !CODE_SET.has(value.code)) return null;
  if (CODE_STAGE[value.code] !== value.stage) return null;
  // v2 has no proof field; older producers never claimed "未提交", so it can only be unknown.
  const commit = version3 ? (value.commit === 'none' ? 'none' : value.commit === 'unknown' ? 'unknown' : null) : 'unknown';
  if (commit === null) return null;
  if (value.code === 'AG_HANDOFF_INVALID') {
    if (Object.hasOwn(value, 'at')) {
      const at = safeHandoffAt(value.at);
      if (at === null) return null;
      return Object.freeze({ ...value, contract: SUBMIT_DIAGNOSTIC_CONTRACT, commit, at });
    }
    return Object.freeze({ ...value, contract: SUBMIT_DIAGNOSTIC_CONTRACT, commit });
  }
  if (Object.hasOwn(value, 'at')) return null;
  return Object.freeze({ ...value, contract: SUBMIT_DIAGNOSTIC_CONTRACT, commit });
}

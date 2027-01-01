/**
 * committed-head-source@1
 *
 * Read-only builder for one explicit committed head request:
 *   public session/store snapshot + findCompleted(requestId)
 *   -> exact shared-public-excerpt@1 projection
 *   -> request/source/revision identity
 *   -> optional explicit authorized-observer relation increment.
 *
 * It never logs, returns or sends turn.text; only projected selection and
 * bounded provenance leave this module. It does not commit, write recap/config,
 * call a model, or infer observers from cast/text.
 */
import { createHash } from 'node:crypto';
import { selectPublicSpeechSpans } from './speech-spans-2343.mjs';
import { selectAttributedPublicSpeechSpans, validatePublicSpeakers } from './public-speech-attribution.mjs';

export const COMMITTED_HEAD_SOURCE_CONTRACT = 'committed-head-source@1';
export const PUBLIC_PROJECTION_MODE = 'shared-public-excerpt@1';
export const PUBLIC_ACCESS = 'shared-public';

const OPTION_KEYS = new Set([
  'store', 'instanceId', 'packageId', 'packageDigest', 'requestId', 'sourceId',
  'branchId', 'policyVersion', 'authorizedObservers', 'speechFormat', 'publicSpeakers'
]);
const OBSERVER_KEYS = new Set(['actorId', 'observerId', 'clock']);

export class CommittedHeadSourceError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'CommittedHeadSourceError';
    this.code = code;
    this.detail = detail;
  }
}

const TRUSTED_BUILDER_OUTPUTS = new WeakSet();

/** Same-process receipt for a freshly built result; a cloned/forged DTO is not accepted. */
export function isTrustedCommittedHeadSource(value) {
  return TRUSTED_BUILDER_OUTPUTS.has(value);
}

function fail(code, detail = '') {
  throw new CommittedHeadSourceError(code, detail);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Freeze the complete post-clone receipt graph. A WeakSet brand alone proves
 * "built once", not "content unchanged", so every holder-reachable object and
 * array must be immutable before the brand is added.
 */
function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  for (const child of Object.values(value)) {
    if (child !== null && typeof child === 'object') deepFreeze(child, seen);
  }
  return Object.freeze(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function isSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function assertOptions(options) {
  if (!isPlainObject(options)) fail('committed_head_options_invalid', 'options');
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) fail('committed_head_options_invalid', `options.${key}`);
  }
  for (const key of ['instanceId', 'packageId', 'packageDigest', 'requestId', 'sourceId',
    'branchId', 'policyVersion']) {
    if (!isNonEmptyString(options[key])) fail('committed_head_options_invalid', key);
  }
  const speechFormat = options.speechFormat ?? 'legacy-panel-data@1';
  if (!['legacy-panel-data@1', 'separate-native-state@1'].includes(speechFormat)) fail('committed_head_options_invalid', 'speechFormat');
  if (Object.hasOwn(options, 'publicSpeakers')) validatePublicSpeakers(options.publicSpeakers);
  const store = options.store;
  if (!isPlainObject(store) || typeof store.snapshot !== 'function'
    || typeof store.findCompleted !== 'function') {
    fail('committed_head_store_invalid', 'snapshot/findCompleted');
  }
  if (!Array.isArray(options.authorizedObservers)) {
    fail('committed_head_options_invalid', 'authorizedObservers');
  }
  const seenActor = new Set();
  const seenObserver = new Set();
  const observers = options.authorizedObservers.map((raw, index) => {
    if (!isPlainObject(raw)) fail('committed_head_observer_invalid', `authorizedObservers[${index}]`);
    for (const key of Object.keys(raw)) {
      if (!OBSERVER_KEYS.has(key)) fail('committed_head_observer_invalid', `authorizedObservers[${index}].${key}`);
    }
    if (!isNonEmptyString(raw.actorId)) fail('committed_head_observer_invalid', `authorizedObservers[${index}].actorId`);
    if (!isNonEmptyString(raw.observerId)) fail('committed_head_observer_invalid', `authorizedObservers[${index}].observerId`);
    if (!Number.isSafeInteger(raw.clock) || raw.clock < 1) fail('committed_head_observer_invalid', `authorizedObservers[${index}].clock`);
    if (seenActor.has(raw.actorId)) fail('committed_head_observer_duplicate', `actorId:${raw.actorId}`);
    if (seenObserver.has(raw.observerId)) fail('committed_head_observer_duplicate', `observerId:${raw.observerId}`);
    seenActor.add(raw.actorId);
    seenObserver.add(raw.observerId);
    return Object.freeze({ actorId: raw.actorId, observerId: raw.observerId, clock: raw.clock });
  });
  return Object.freeze({
    store,
    instanceId: options.instanceId,
    packageId: options.packageId,
    packageDigest: options.packageDigest,
    requestId: options.requestId,
    sourceId: options.sourceId,
    branchId: options.branchId,
    policyVersion: options.policyVersion,
    speechFormat,
    ...(Object.hasOwn(options, 'publicSpeakers') ? { publicSpeakers: structuredClone(options.publicSpeakers) } : {}),
    authorizedObservers: Object.freeze(observers)
  });
}

function readSnapshot(store, options, phase) {
  const snapshot = store.snapshot(options.instanceId);
  if (!isPlainObject(snapshot)) fail('committed_head_snapshot_invalid', `${phase}.snapshot`);
  if (snapshot.instanceId !== options.instanceId
    || snapshot.packageId !== options.packageId
    || snapshot.packageDigest !== options.packageDigest) {
    fail('committed_head_identity_mismatch', phase);
  }
  if (!Number.isSafeInteger(snapshot.version) || snapshot.version < 1) {
    fail('committed_head_snapshot_invalid', `${phase}.version`);
  }
  return snapshot;
}

function readHead(store, options, snapshotVersion) {
  const completed = store.findCompleted(options.instanceId, options.requestId);
  if (completed === undefined || completed === null) {
    fail('committed_head_request_missing', options.requestId);
  }
  if (!isPlainObject(completed)) {
    fail('committed_head_request_invalid', `${options.requestId}.completed`);
  }
  if (completed.requestId !== options.requestId) {
    fail('committed_head_request_mismatch', `${options.requestId}.requestId`);
  }
  if (!Number.isSafeInteger(completed.version) || completed.version < 1) {
    fail('committed_head_request_invalid', `${options.requestId}.version`);
  }
  if (completed.version !== snapshotVersion) {
    fail('committed_head_stale', `${completed.version}->${snapshotVersion}`);
  }
  if (completed.hasTurn !== true || !isPlainObject(completed.turn)
    || !isNonEmptyString(completed.turn.text)) {
    fail('committed_head_turn_missing', `${options.requestId}.turn.text`);
  }
  if (!isNonEmptyString(completed.turn.turnId)) {
    fail('committed_head_turn_missing', `${options.requestId}.turn.turnId`);
  }
  if (!isPlainObject(completed.receipt)
    || completed.receipt.requestId !== options.requestId
    || completed.receipt.version !== completed.version) {
    fail('committed_head_request_mismatch', `${options.requestId}.receipt`);
  }
  return {
    text: completed.turn.text,
    turnId: completed.turn.turnId,
    version: completed.version
  };
}

function hashText(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function project(text, sourceId, speechFormat, publicSpeakers) {
  let spans;
  try {
    spans = publicSpeakers === undefined ? selectPublicSpeechSpans(text, { format: speechFormat })
      : selectAttributedPublicSpeechSpans(text, { format: speechFormat, publicSpeakers });
  } catch (error) {
    fail('committed_head_projection_invalid', `${sourceId}.speech:${error.message}`);
  }
  if (!Array.isArray(spans) || spans.length === 0) {
    fail('committed_head_projection_invalid', `${sourceId}.speech`);
  }
  let priorEnd = -1;
  const segments = spans.map((span, index) => {
    if (!isPlainObject(span) || !Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end)
      || span.start < 0 || span.end <= span.start || span.end > text.length) {
      fail('committed_head_projection_invalid', `${sourceId}.segments[${index}]`);
    }
    if (span.start < priorEnd) fail('committed_head_projection_invalid', `${sourceId}.segments overlap`);
    priorEnd = span.end;
    return Object.freeze({ start: span.start, end: span.end });
  });
  const projected = segments.map(segment => text.slice(segment.start, segment.end)).join('\n');
  if (!projected.trim()) fail('committed_head_projection_invalid', `${sourceId}.projection empty`);
  if (projected.includes('[PANEL_DATA]') || projected.includes('[/PANEL_DATA]')) {
    fail('committed_head_projection_invalid', `${sourceId}.projection PANEL`);
  }
  const originalBytes = Buffer.byteLength(text, 'utf8');
  const originalSha256 = hashText(text);
  const projectionBytes = Buffer.byteLength(projected, 'utf8');
  const projectionSha256 = hashText(projected);
  const projection = Object.freeze({
    mode: PUBLIC_PROJECTION_MODE,
    access: PUBLIC_ACCESS,
    segments: Object.freeze(segments),
    originalBytes,
    originalSha256,
    projectionBytes,
    projectionSha256
  });
  return { projected, projection };
}

function observationId(sourceId, observerId, revision) {
  const digest = createHash('sha256')
    .update(`${sourceId}\u0000${observerId}\u0000${revision}`, 'utf8')
    .digest('hex')
    .slice(0, 16);
  return `obs:${digest}`;
}

/**
 * Build one exact current-head source selection.
 *
 * @returns {{
 *   status: 'ready',
 *   source: {branchId, policyVersion, selections: object[]},
 *   selection: object,
 *   revision: string,
 *   relations: object|null,
 *   relationStatus: 'ready'|'pending-authorized-observer',
 *   authorizedBindings: object[],
 *   provenance: object,
 *   summary: object
 * }}
 */
export function buildCommittedHeadSource(rawOptions) {
  const options = assertOptions(rawOptions);
  const before = readSnapshot(options.store, options, 'before');
  const head = readHead(options.store, options, before.version);
  const { projected, projection } = project(head.text, options.sourceId, options.speechFormat, options.publicSpeakers);

  // Recompute before exposing: a caller/host must never receive an unverified projection.
  if (projection.projectionSha256 !== hashText(projected)
    || projection.projectionBytes !== Buffer.byteLength(projected, 'utf8')) {
    fail('committed_head_projection_invalid', `${options.sourceId}.projection hash`);
  }

  const selection = Object.freeze({
    sourceId: options.sourceId,
    requestId: options.requestId,
    projection
  });
  const source = Object.freeze({
    branchId: options.branchId,
    policyVersion: options.policyVersion,
    selections: Object.freeze([selection])
  });
  const sourceRef = Object.freeze({
    instanceId: options.instanceId,
    branchId: options.branchId,
    sourceId: options.sourceId,
    revision: projection.projectionSha256
  });
  const relations = options.authorizedObservers.length === 0 ? null : Object.freeze({
    observations: Object.freeze(options.authorizedObservers.map(binding => Object.freeze({
      observationId: observationId(options.sourceId, binding.observerId, projection.projectionSha256),
      observerId: binding.observerId,
      sourceRef,
      clock: binding.clock
    }))),
    tellings: Object.freeze([]),
    beliefs: Object.freeze([])
  });

  const after = readSnapshot(options.store, options, 'after');
  if (after.version !== before.version) {
    fail('committed_head_snapshot_unstable', `${before.version}->${after.version}`);
  }

  const provenance = Object.freeze({
    contract: COMMITTED_HEAD_SOURCE_CONTRACT,
    instanceId: options.instanceId,
    packageId: options.packageId,
    packageDigest: options.packageDigest,
    requestId: options.requestId,
    sourceId: options.sourceId,
    branchId: options.branchId,
    policyVersion: options.policyVersion,
    turnId: head.turnId,
    completedVersion: head.version,
    beforeVersion: before.version,
    afterVersion: after.version,
    requestSourceRelation: Object.freeze({ requestId: options.requestId, sourceId: options.sourceId, revision: projection.projectionSha256 }),
    projection: Object.freeze({
      mode: projection.mode,
      access: projection.access,
      segments: projection.segments,
      originalBytes: projection.originalBytes,
      originalSha256: projection.originalSha256,
      projectionBytes: projection.projectionBytes,
      projectionSha256: projection.projectionSha256
    }),
    authorizedBindings: Object.freeze(options.authorizedObservers.map(binding => Object.freeze({ ...binding }))),
    textReturned: false
  });
  const summary = Object.freeze({
    status: 'ready',
    requestId: options.requestId,
    sourceId: options.sourceId,
    revision: projection.projectionSha256,
    originalBytes: projection.originalBytes,
    projectionBytes: projection.projectionBytes,
    segmentCount: projection.segments.length,
    observationCount: relations === null ? 0 : relations.observations.length,
    relationStatus: relations === null ? 'pending-authorized-observer' : 'ready',
    textReturned: false
  });

  const result = deepFreeze(structuredClone({
    status: 'ready',
    source,
    selection,
    revision: projection.projectionSha256,
    relations,
    relationStatus: summary.relationStatus,
    authorizedBindings: provenance.authorizedBindings,
    provenance,
    summary
  }));
  TRUSTED_BUILDER_OUTPUTS.add(result);
  return result;
}

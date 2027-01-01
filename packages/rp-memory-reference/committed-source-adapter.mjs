/**
 * rp-memory-reference / committed-source-adapter：
 * 将调用方显式选定的正式提交 turn.text 投影为 E reader 的 source-only 输入。
 *
 * 只读：只调用公开 store.snapshot / store.findCompleted；不 open/commit/close，
 * 不生成观察/告知/信念，不从正文或日志推断关系。
 */

import {
  isNonEmptyString,
  isNonNegativeSafeInteger,
  isPlainObject,
  sha256Of
} from './source-index.mjs';

const OPTION_KEYS = new Set([
  'instanceId',
  'packageId',
  'packageDigest',
  'branchId',
  'policyVersion',
  'sourceMode',
  'selections'
]);
const SELECTION_KEYS = new Set(['sourceId', 'requestId', 'legacy']);
const LEGACY_KEYS = new Set(['mode', 'name']);
const LEGACY_MODE = 'name-prefix-truncated@1';
const SOURCE_MODE = 'committed-turn-text';
const PUBLIC_MODE = 'shared-public-excerpt@1';
const PUBLIC_ACCESS = 'shared-public';
const PROJECTION_KEYS = new Set(['mode', 'access', 'segments', 'originalBytes', 'originalSha256', 'projectionBytes', 'projectionSha256']);
const SEGMENT_KEYS = new Set(['start', 'end']);

export class CommittedSourceAdapterError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'CommittedSourceAdapterError';
    this.code = code;
    this.detail = detail;
  }
}

function fail(code, detail = '') {
  throw new CommittedSourceAdapterError(code, detail);
}

function assertOptions(options) {
  if (!isPlainObject(options)) {
    fail('committed_source_options_invalid', 'options');
  }
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) fail('committed_source_options_invalid', `options.${key}`);
  }
  for (const key of ['instanceId', 'packageId', 'packageDigest', 'branchId', 'policyVersion']) {
    if (!isNonEmptyString(options[key])) {
      fail('committed_source_options_invalid', key);
    }
  }
  if (options.sourceMode !== SOURCE_MODE) {
    fail('committed_source_options_invalid', 'sourceMode');
  }
  if (!Array.isArray(options.selections)) {
    fail('committed_source_options_invalid', 'selections');
  }

  const sourceIds = new Set();
  const requestIds = new Set();
  const selections = options.selections.map((raw, index) => {
    if (!isPlainObject(raw)) {
      fail('committed_source_options_invalid', `selections[${index}]`);
    }
    for (const key of Object.keys(raw)) {
      if (!SELECTION_KEYS.has(key)) {
        fail('committed_source_options_invalid', `selections[${index}].${key}`);
      }
    }
    if (!isNonEmptyString(raw.sourceId)) {
      fail('committed_source_options_invalid', `selections[${index}].sourceId`);
    }
    if (!isNonEmptyString(raw.requestId)) {
      fail('committed_source_options_invalid', `selections[${index}].requestId`);
    }
    if (sourceIds.has(raw.sourceId)) {
      fail('committed_source_options_invalid', `duplicate sourceId:${raw.sourceId}`);
    }
    if (requestIds.has(raw.requestId)) {
      fail('committed_source_options_invalid', `duplicate requestId:${raw.requestId}`);
    }
    const legacy = readLegacyMarker(raw.legacy, `selections[${index}].legacy`);
    sourceIds.add(raw.sourceId);
    requestIds.add(raw.requestId);
    return Object.freeze({ sourceId: raw.sourceId, requestId: raw.requestId, ...(legacy === null ? {} : { legacy }) });
  });

  return Object.freeze({
    instanceId: options.instanceId,
    packageId: options.packageId,
    packageDigest: options.packageDigest,
    branchId: options.branchId,
    policyVersion: options.policyVersion,
    sourceMode: SOURCE_MODE,
    selections: Object.freeze(selections)
  });
}

function readLegacyMarker(value, detail) {
  if (value === undefined) return null;
  if (!isPlainObject(value) || Object.keys(value).some((key) => !LEGACY_KEYS.has(key))
    || value.mode !== LEGACY_MODE || !isNonEmptyString(value.name)
    || /[\r\n：:「」『』]/u.test(value.name)) {
    fail('committed_source_options_invalid', detail);
  }
  return Object.freeze({ mode: LEGACY_MODE, name: value.name });
}

function assertStore(store) {
  if (store === null || typeof store !== 'object'
    || typeof store.snapshot !== 'function'
    || typeof store.findCompleted !== 'function') {
    fail('committed_source_store_invalid', 'snapshot/findCompleted');
  }
}

function readSnapshot(store, options, detail) {
  const snapshot = store.snapshot(options.instanceId);
  if (!isPlainObject(snapshot)) {
    fail('committed_source_snapshot_invalid', `${detail}.snapshot`);
  }
  if (snapshot.instanceId !== options.instanceId
    || snapshot.packageId !== options.packageId
    || snapshot.packageDigest !== options.packageDigest) {
    fail('committed_source_identity_mismatch', detail);
  }
  if (!isNonNegativeSafeInteger(snapshot.version)) {
    fail('committed_source_snapshot_invalid', `${detail}.version`);
  }
  return snapshot;
}

function readCompletedTurn(store, options, selection) {
  const completed = store.findCompleted(options.instanceId, selection.requestId);
  if (completed === undefined || completed === null) {
    fail('committed_source_request_missing', selection.requestId);
  }
  if (!isPlainObject(completed)) {
    fail('committed_source_request_mismatch', `${selection.requestId}.completed`);
  }
  if (completed.requestId !== selection.requestId) {
    fail('committed_source_request_mismatch', `${selection.requestId}.requestId`);
  }
  if (!isNonNegativeSafeInteger(completed.version) || completed.version < 1) {
    fail('committed_source_request_mismatch', `${selection.requestId}.version`);
  }
  if (completed.hasTurn !== true) {
    fail('committed_source_turn_missing', `${selection.requestId}.hasTurn`);
  }
  if (!isPlainObject(completed.turn) || !isNonEmptyString(completed.turn.text)) {
    fail('committed_source_turn_missing', `${selection.requestId}.turn.text`);
  }
  const receipt = completed.receipt;
  if (!isPlainObject(receipt)
    || receipt.requestId !== selection.requestId
    || receipt.version !== completed.version) {
    fail('committed_source_request_mismatch', `${selection.requestId}.receipt`);
  }

  return {
    text: completed.turn.text,
    completedVersion: completed.version
  };
}

/**
 * @param {object} store createMemoryStore()/createSqliteStore() 对象
 * @param {object} options 见 committed-source-adapter.md
 * @returns {{readerInput: object, provenance: object}}
 */
function readLegacyCommittedSources(store, options) {
  const parsed = assertOptions(options);
  assertStore(store);

  const before = readSnapshot(store, parsed, 'before');
  const sources = [];
  const provenanceSources = [];

  for (const selection of parsed.selections) {
    const completed = readCompletedTurn(store, parsed, selection);
    const text = completed.text;
    const revision = sha256Of(text);
    sources.push({
      sourceId: selection.sourceId,
      revision,
      text
    });
    provenanceSources.push({
      sourceId: selection.sourceId,
      requestId: selection.requestId,
      completedVersion: completed.completedVersion,
      turnTextPath: 'findCompleted.turn.text',
      turnTextBytes: Buffer.byteLength(text, 'utf8'),
      turnTextSha256: revision,
      ...(typeof store.continuationFor !== 'function' ? {} : {
        origin: store.continuationFor(parsed.instanceId, selection.requestId) ?? {
          instanceId: before.instanceId, packageId: before.packageId, packageDigest: before.packageDigest,
          requestId: selection.requestId, version: completed.completedVersion
        }
      })
    });
  }

  const after = readSnapshot(store, parsed, 'after');
  if (after.version !== before.version) {
    fail('committed_source_snapshot_unstable', `${before.version}->${after.version}`);
  }

  const readerInput = {
    instanceId: parsed.instanceId,
    branchId: parsed.branchId,
    policyVersion: parsed.policyVersion,
    sources,
    relations: {
      observations: [],
      tellings: [],
      beliefs: []
    }
  };
  const provenance = {
    sourceMode: parsed.sourceMode,
    instanceId: before.instanceId,
    packageId: before.packageId,
    packageDigest: before.packageDigest,
    declared: {
      branchId: parsed.branchId,
      policyVersion: parsed.policyVersion
    },
    beforeVersion: before.version,
    afterVersion: after.version,
    sourceCount: sources.length,
    sources: provenanceSources
  };

  return structuredClone({ readerInput, provenance });
}

// A colon-ending narration prefix (e.g. "她顿了顿，才问：") is not a speaker
// name. Sentence punctuation in the prefix disqualifies it; explicit public
// names never contain these marks.
const NAME_PREFIX = /^([^\r\n：:「」『』，。！？、；…]{1,40})：/u;
function projectPublicExcerpt(text, raw, sourceId, legacy = null, requireAttribution = false) {
  if (!isPlainObject(raw)) fail('committed_source_projection_invalid', `${sourceId}.projection`);
  for (const key of Object.keys(raw)) {
    if (!PROJECTION_KEYS.has(key)) fail('committed_source_projection_invalid', `${sourceId}.projection.${key}`);
  }
  if (raw.mode !== PUBLIC_MODE) fail('committed_source_projection_invalid', `${sourceId}.projection.mode`);
  if (raw.access !== PUBLIC_ACCESS) fail('committed_source_projection_invalid', `${sourceId}.projection.access`);
  if (!Array.isArray(raw.segments) || raw.segments.length === 0) {
    fail('committed_source_projection_invalid', `${sourceId}.projection.segments`);
  }
  let priorEnd = -1;
  const segments = raw.segments.map((segment, index) => {
    if (!isPlainObject(segment)) fail('committed_source_projection_invalid', `${sourceId}.segments[${index}]`);
    for (const key of Object.keys(segment)) {
      if (!SEGMENT_KEYS.has(key)) fail('committed_source_projection_invalid', `${sourceId}.segments[${index}].${key}`);
    }
    if (!Number.isSafeInteger(segment.start) || !Number.isSafeInteger(segment.end)
      || segment.start < 0 || segment.end <= segment.start || segment.end > text.length) {
      fail('committed_source_projection_invalid', `${sourceId}.segments[${index}] range`);
    }
    const lineStart = text.lastIndexOf('\n', segment.start - 1) + 1;
    const prefix = text.slice(lineStart, segment.start);
    if (segment.start !== lineStart && NAME_PREFIX.test(prefix) && (requireAttribution || legacy !== null)) {
      if (legacy === null || prefix !== legacy.name + '：') fail('committed_source_projection_attribution_lost', sourceId);
    }
    if (segment.start < priorEnd) fail('committed_source_projection_invalid', `${sourceId}.segments overlap`);
    priorEnd = segment.end;
    return Object.freeze({ start: segment.start, end: segment.end });
  });
  const projected = segments.map((segment) => text.slice(segment.start, segment.end)).join('\n');
  if (!projected.trim()) fail('committed_source_projection_invalid', `${sourceId}.projection empty`);
  const originalBytes = Buffer.byteLength(text, 'utf8');
  const originalSha256 = sha256Of(text);
  const projectionBytes = Buffer.byteLength(projected, 'utf8');
  const projectionSha256 = sha256Of(projected);
  if (raw.originalBytes !== originalBytes || raw.originalSha256 !== originalSha256) {
    fail('committed_source_projection_original_mismatch', sourceId);
  }
  if (raw.projectionBytes !== projectionBytes || raw.projectionSha256 !== projectionSha256) {
    fail('committed_source_projection_mismatch', sourceId);
  }
  return Object.freeze({
    text: projected,
    projection: Object.freeze({ mode: PUBLIC_MODE, access: PUBLIC_ACCESS, segments: Object.freeze(segments),
      originalBytes, originalSha256, projectionBytes, projectionSha256 })
  });
}

function readProjectionSources(store, options, requireAttribution = false) {
  if (options.sourceMode !== SOURCE_MODE && options.sourceMode !== PUBLIC_MODE) {
    fail('committed_source_options_invalid', 'sourceMode');
  }
  const cleaned = { ...options, sourceMode: SOURCE_MODE,
    selections: options.selections.map((row) => {
      if (!isPlainObject(row)) return row;
      const { projection, legacy, ...rest } = row;
      return rest;
    }) };
  const legacy = readLegacyCommittedSources(store, cleaned);
  const legacyMarkers = options.selections.map((row, index) => isPlainObject(row)
    ? readLegacyMarker(row.legacy, `selections[${index}].legacy`) : null);
  const byId = new Map(legacy.readerInput.sources.map((source) => [source.sourceId, source]));
  const provenanceById = new Map(legacy.provenance.sources.map((row) => [row.sourceId, row]));
  const sources = [];
  const provenanceSources = [];
  for (let index = 0; index < options.selections.length; index += 1) {
    const selection = options.selections[index];
    if (!isPlainObject(selection) || !isNonEmptyString(selection.sourceId) || !isNonEmptyString(selection.requestId)) {
      fail('committed_source_options_invalid', 'selection');
    }
    const full = byId.get(selection.sourceId);
    const old = provenanceById.get(selection.sourceId);
    if (full === undefined || old === undefined || old.requestId !== selection.requestId) {
      fail('committed_source_projection_invalid', selection.sourceId);
    }
    if (!isPlainObject(selection.projection)) {
      fail('committed_source_projection_invalid', `${selection.sourceId}.projection missing`);
    }
    const projected = projectPublicExcerpt(full.text, selection.projection, selection.sourceId, legacyMarkers[index] ?? null, requireAttribution);
    sources.push({ sourceId: selection.sourceId, revision: projected.projection.projectionSha256, text: projected.text });
    provenanceSources.push({
      sourceId: selection.sourceId,
      requestId: selection.requestId,
      completedVersion: old.completedVersion,
      sourceTextPath: 'findCompleted.turn.text',
      sourceTextBytes: projected.projection.originalBytes,
      sourceTextSha256: projected.projection.originalSha256,
      projection: projected.projection,
      turnTextPath: old.turnTextPath,
      turnTextBytes: projected.projection.projectionBytes,
      turnTextSha256: projected.projection.projectionSha256,
      ...(old.origin === undefined ? {} : { origin: old.origin })
    });
  }
  return structuredClone({
    readerInput: { ...legacy.readerInput, sources },
    provenance: { ...legacy.provenance, sourceMode: PUBLIC_MODE, sourceCount: sources.length, sources: provenanceSources }
  });
}

/**
 * Preserve the legacy committed-turn-text path byte-for-byte; only an explicit
 * selection.projection selects the shared-public projection path.
 */
export function readCommittedSources(store, options) {
  if (!isPlainObject(options) || !Array.isArray(options.selections)
    || !options.selections.some((row) => isPlainObject(row) && Object.hasOwn(row, 'projection'))) {
    return readLegacyCommittedSources(store, options);
  }
  return readProjectionSources(store, options);
}

/** New role contract: same selected committed sources, strict named speech. */
export function readAttributedCommittedSources(store, options) {
  if (!isPlainObject(options) || !Array.isArray(options.selections)
    || options.selections.some(row => !isPlainObject(row) || !isPlainObject(row.projection))) {
    fail('committed_source_options_invalid', 'attributed selections require public projections');
  }
  return readProjectionSources(store, options, true);
}

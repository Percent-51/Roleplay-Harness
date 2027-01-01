/**
 * rp-memory-reference / committed-memory-handoff：
 * 在 E14 source-only 投影上桥接调用方显式给出的关系。
 *
 * 不读 store、不生成 observation/telling/belief/clock/branch/observer，
 * 不验证剧情真实性；关系由调用方/B/D/包显式提供。
 */

import {
  isNonEmptyString,
  isNonNegativeSafeInteger,
  isPlainObject,
  sha256Of
} from './source-index.mjs';
import { createMemoryReader } from './index.mjs';

const PROJECTION_KEYS = new Set(['readerInput', 'provenance']);
const READER_KEYS = new Set(['instanceId', 'branchId', 'policyVersion', 'sources', 'relations']);
const RELATION_KEYS = new Set(['observations', 'tellings', 'beliefs']);
const SOURCE_MODE = 'committed-turn-text';
const TURN_TEXT_PATH = 'findCompleted.turn.text';

export class CommittedMemoryHandoffError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'CommittedMemoryHandoffError';
    this.code = code;
    this.detail = detail;
  }
}

function fail(code, detail = '') {
  throw new CommittedMemoryHandoffError(code, detail);
}

function optionsInvalid(detail) {
  fail('committed_memory_handoff_invalid', detail);
}

function projectionInvalid(detail) {
  fail('committed_memory_handoff_source_projection_invalid', detail);
}

function assertExactKeys(value, allowed, detail) {
  if (!isPlainObject(value)) optionsInvalid(detail);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) optionsInvalid(`${detail}.${key}`);
  }
}

function assertPlainRelations(raw) {
  if (!isPlainObject(raw)) optionsInvalid('relations');
  const keys = Object.keys(raw);
  for (const key of keys) {
    if (!RELATION_KEYS.has(key)) optionsInvalid(`relations.${key}`);
  }
  for (const key of RELATION_KEYS) {
    if (!Object.hasOwn(raw, key)) optionsInvalid(`relations.${key} missing`);
    if (!Array.isArray(raw[key])) optionsInvalid(`relations.${key} must be an array`);
  }
  return {
    observations: structuredClone(raw.observations),
    tellings: structuredClone(raw.tellings),
    beliefs: structuredClone(raw.beliefs)
  };
}

function assertEmptyRelations(relations, detail) {
  if (!isPlainObject(relations)) projectionInvalid(`${detail}.relations`);
  for (const key of RELATION_KEYS) {
    if (!Array.isArray(relations[key]) || relations[key].length !== 0) {
      projectionInvalid(`${detail}.relations.${key} must be empty (E14 source-only)`);
    }
  }
}

function assertSourceProjection(sourceProjection) {
  assertExactKeys(sourceProjection, PROJECTION_KEYS, 'sourceProjection');
  const readerInput = sourceProjection.readerInput;
  const provenance = sourceProjection.provenance;
  if (!isPlainObject(readerInput) || !isPlainObject(provenance)) {
    projectionInvalid('readerInput/provenance');
  }
  assertExactKeys(readerInput, READER_KEYS, 'readerInput');
  for (const key of ['instanceId', 'branchId', 'policyVersion']) {
    if (!isNonEmptyString(readerInput[key])) projectionInvalid(`readerInput.${key}`);
  }
  if (!Array.isArray(readerInput.sources)) projectionInvalid('readerInput.sources');
  assertEmptyRelations(readerInput.relations, 'readerInput');

  if (provenance.sourceMode !== SOURCE_MODE) {
    projectionInvalid('provenance.sourceMode');
  }
  if (!isNonEmptyString(provenance.instanceId)
    || provenance.instanceId !== readerInput.instanceId) {
    projectionInvalid('provenance.instanceId');
  }
  if (!isNonEmptyString(provenance.packageId)) projectionInvalid('provenance.packageId');
  if (!isNonEmptyString(provenance.packageDigest)) projectionInvalid('provenance.packageDigest');
  if (!isPlainObject(provenance.declared)
    || provenance.declared.branchId !== readerInput.branchId
    || provenance.declared.policyVersion !== readerInput.policyVersion) {
    projectionInvalid('provenance.declared');
  }
  if (!isNonNegativeSafeInteger(provenance.beforeVersion)
    || !isNonNegativeSafeInteger(provenance.afterVersion)
    || provenance.beforeVersion !== provenance.afterVersion) {
    projectionInvalid('provenance.beforeVersion/afterVersion');
  }
  if (provenance.sourceCount !== readerInput.sources.length) {
    projectionInvalid('provenance.sourceCount');
  }
  if (!Array.isArray(provenance.sources)
    || provenance.sources.length !== readerInput.sources.length) {
    projectionInvalid('provenance.sources');
  }
  if (Object.hasOwn(provenance, 'handoff')) {
    projectionInvalid('provenance.handoff reserved');
  }

  const byId = new Map();
  for (const source of readerInput.sources) {
    if (!isPlainObject(source)
      || !isNonEmptyString(source.sourceId)
      || !isNonEmptyString(source.revision)
      || !isNonEmptyString(source.text)) {
      projectionInvalid('readerInput.sources[]');
    }
    if (byId.has(source.sourceId)) projectionInvalid(`duplicate sourceId:${source.sourceId}`);
    if (source.revision !== sha256Of(source.text)) {
      projectionInvalid(`source revision/hash mismatch:${source.sourceId}`);
    }
    byId.set(source.sourceId, source);
  }

  const provenanceIds = new Set();
  for (const row of provenance.sources) {
    if (!isPlainObject(row)
      || !isNonEmptyString(row.sourceId)
      || !isNonEmptyString(row.requestId)
      || !isNonNegativeSafeInteger(row.completedVersion)
      || row.completedVersion < 1
      || row.turnTextPath !== TURN_TEXT_PATH
      || !isNonNegativeSafeInteger(row.turnTextBytes)
      || !isNonEmptyString(row.turnTextSha256)) {
      projectionInvalid('provenance.sources[]');
    }
    if (provenanceIds.has(row.sourceId)) projectionInvalid(`duplicate provenance sourceId:${row.sourceId}`);
    provenanceIds.add(row.sourceId);
    const source = byId.get(row.sourceId);
    if (source === undefined) projectionInvalid(`provenance missing source:${row.sourceId}`);
    if (source.revision !== row.turnTextSha256) {
      projectionInvalid(`provenance revision mismatch:${row.sourceId}`);
    }
    if (row.turnTextSha256 !== sha256Of(source.text)) {
      projectionInvalid(`provenance text hash mismatch:${row.sourceId}`);
    }
    if (row.turnTextBytes !== Buffer.byteLength(source.text, 'utf8')) {
      projectionInvalid(`provenance text bytes mismatch:${row.sourceId}`);
    }
  }
  if (provenanceIds.size !== byId.size) {
    projectionInvalid('provenance/readInput source set mismatch');
  }

  return { readerInput, provenance };
}

/**
 * @param {{sourceProjection: object, relations: object}} input
 * @returns {{readerInput: object, provenance: object}}
 */
function buildLegacyCommittedMemoryHandoff(input) {
  if (!isPlainObject(input)) optionsInvalid('input');
  const inputKeys = Object.keys(input);
  if (inputKeys.some((key) => key !== 'sourceProjection' && key !== 'relations')) {
    optionsInvalid('input keys');
  }
  if (!Object.hasOwn(input, 'sourceProjection')) optionsInvalid('sourceProjection missing');
  if (!Object.hasOwn(input, 'relations')) optionsInvalid('relations missing');
  const relations = assertPlainRelations(input.relations);
  const { readerInput, provenance } = assertSourceProjection(input.sourceProjection);

  const merged = structuredClone(readerInput);
  merged.relations = relations;
  createMemoryReader(merged);

  return structuredClone({
    readerInput: merged,
    provenance: {
      ...structuredClone(provenance),
      handoff: {
        relationCounts: {
          observations: relations.observations.length,
          tellings: relations.tellings.length,
          beliefs: relations.beliefs.length
        },
        relationsSource: 'caller-explicit',
        note: 'relations are explicit; E validates shape/refs/access, not world truth'
      }
    }
  });
}

const PUBLIC_PROJECTION_MODE = 'shared-public-excerpt@1';
const PUBLIC_ACCESS = 'shared-public';
const PUBLIC_PROJECTION_KEYS = new Set(['mode', 'access', 'segments', 'originalBytes', 'originalSha256', 'projectionBytes', 'projectionSha256']);
const PUBLIC_SEGMENT_KEYS = new Set(['start', 'end']);

function assertPublicSourceProjection(sourceProjection) {
  assertExactKeys(sourceProjection, PROJECTION_KEYS, 'sourceProjection');
  const readerInput = sourceProjection.readerInput;
  const provenance = sourceProjection.provenance;
  if (!isPlainObject(readerInput) || !isPlainObject(provenance)) projectionInvalid('readerInput/provenance');
  assertExactKeys(readerInput, READER_KEYS, 'readerInput');
  for (const key of ['instanceId', 'branchId', 'policyVersion']) {
    if (!isNonEmptyString(readerInput[key])) projectionInvalid(`readerInput.${key}`);
  }
  if (!Array.isArray(readerInput.sources) || readerInput.sources.length === 0) projectionInvalid('readerInput.sources');
  assertEmptyRelations(readerInput.relations, 'readerInput');
  if (provenance.sourceMode !== PUBLIC_PROJECTION_MODE) projectionInvalid('provenance.sourceMode');
  if (!isNonEmptyString(provenance.instanceId) || provenance.instanceId !== readerInput.instanceId) projectionInvalid('provenance.instanceId');
  if (!isNonEmptyString(provenance.packageId)) projectionInvalid('provenance.packageId');
  if (!isNonEmptyString(provenance.packageDigest)) projectionInvalid('provenance.packageDigest');
  if (!isPlainObject(provenance.declared)
    || provenance.declared.branchId !== readerInput.branchId
    || provenance.declared.policyVersion !== readerInput.policyVersion) projectionInvalid('provenance.declared');
  if (!isNonNegativeSafeInteger(provenance.beforeVersion)
    || !isNonNegativeSafeInteger(provenance.afterVersion)
    || provenance.beforeVersion !== provenance.afterVersion) projectionInvalid('provenance.beforeVersion/afterVersion');
  if (provenance.sourceCount !== readerInput.sources.length) projectionInvalid('provenance.sourceCount');
  if (!Array.isArray(provenance.sources) || provenance.sources.length !== readerInput.sources.length) projectionInvalid('provenance.sources');
  if (Object.hasOwn(provenance, 'handoff')) projectionInvalid('provenance.handoff reserved');
  const byId = new Map();
  for (const source of readerInput.sources) {
    if (!isPlainObject(source) || !isNonEmptyString(source.sourceId)
      || !isNonEmptyString(source.revision) || !isNonEmptyString(source.text)) projectionInvalid('readerInput.sources[]');
    if (byId.has(source.sourceId)) projectionInvalid(`duplicate sourceId:${source.sourceId}`);
    if (source.revision !== sha256Of(source.text)) projectionInvalid(`source revision/hash mismatch:${source.sourceId}`);
    byId.set(source.sourceId, source);
  }
  const provenanceIds = new Set();
  for (const row of provenance.sources) {
    if (!isPlainObject(row) || !isNonEmptyString(row.sourceId) || !isNonEmptyString(row.requestId)
      || !isNonNegativeSafeInteger(row.completedVersion) || row.completedVersion < 1
      || row.sourceTextPath !== 'findCompleted.turn.text'
      || !isNonNegativeSafeInteger(row.sourceTextBytes) || row.sourceTextBytes < 1
      || !isNonEmptyString(row.sourceTextSha256) || !isPlainObject(row.projection)) {
      projectionInvalid('provenance.sources[]');
    }
    if (provenanceIds.has(row.sourceId)) projectionInvalid(`duplicate provenance sourceId:${row.sourceId}`);
    provenanceIds.add(row.sourceId);
    const source = byId.get(row.sourceId);
    if (source === undefined) projectionInvalid(`provenance missing source:${row.sourceId}`);
    const p = row.projection;
    for (const key of Object.keys(p)) if (!PUBLIC_PROJECTION_KEYS.has(key)) projectionInvalid(`projection.${key}`);
    if (p.mode !== PUBLIC_PROJECTION_MODE || p.access !== PUBLIC_ACCESS
      || !Array.isArray(p.segments) || p.segments.length === 0) projectionInvalid('projection header');
    let prior = -1;
    for (const segment of p.segments) {
      if (!isPlainObject(segment) || Object.keys(segment).some((key) => !PUBLIC_SEGMENT_KEYS.has(key))
        || !Number.isSafeInteger(segment.start) || !Number.isSafeInteger(segment.end)
        || segment.start < 0 || segment.end <= segment.start || segment.start < prior) projectionInvalid('projection segments');
      prior = segment.end;
    }
    if (!isNonNegativeSafeInteger(p.originalBytes) || p.originalBytes < 1
      || !isNonEmptyString(p.originalSha256) || p.originalBytes < p.projectionBytes) projectionInvalid('projection original identity');
    if (p.originalBytes !== row.sourceTextBytes || p.originalSha256 !== row.sourceTextSha256) projectionInvalid('projection original provenance');
    if (p.projectionSha256 !== source.revision || source.revision !== sha256Of(source.text)) projectionInvalid('projection revision/hash');
    if (p.projectionBytes !== Buffer.byteLength(source.text, 'utf8')) projectionInvalid('projection bytes');
    if (row.turnTextPath !== undefined && row.turnTextPath !== 'findCompleted.turn.text') projectionInvalid('provenance turnTextPath');
    if (row.turnTextBytes !== undefined && row.turnTextBytes !== p.projectionBytes) projectionInvalid('provenance turnTextBytes');
    if (row.turnTextSha256 !== undefined && row.turnTextSha256 !== p.projectionSha256) projectionInvalid('provenance turnTextSha256');
  }
  if (provenanceIds.size !== byId.size) projectionInvalid('provenance/readInput source set mismatch');
  return { readerInput, provenance };
}

function buildPublicCommittedMemoryHandoff(input) {
  if (!isPlainObject(input)) optionsInvalid('input');
  const inputKeys = Object.keys(input);
  if (inputKeys.some((key) => key !== 'sourceProjection' && key !== 'relations')) optionsInvalid('input keys');
  if (!Object.hasOwn(input, 'sourceProjection')) optionsInvalid('sourceProjection missing');
  if (!Object.hasOwn(input, 'relations')) optionsInvalid('relations missing');
  const relations = assertPlainRelations(input.relations);
  const { readerInput, provenance } = assertPublicSourceProjection(input.sourceProjection);
  const merged = structuredClone(readerInput);
  merged.relations = relations;
  createMemoryReader(merged);
  return structuredClone({
    readerInput: merged,
    provenance: {
      ...structuredClone(provenance),
      handoff: {
        relationCounts: {
          observations: relations.observations.length,
          tellings: relations.tellings.length,
          beliefs: relations.beliefs.length
        },
        relationsSource: 'caller-explicit',
        note: 'relations are explicit; E validates shape/refs/access, not world truth'
      }
    }
  });
}

/** Legacy committed-turn-text handoff remains the default. */
export function buildCommittedMemoryHandoff(input) {
  if (isPlainObject(input) && isPlainObject(input.sourceProjection)
    && isPlainObject(input.sourceProjection.provenance)
    && input.sourceProjection.provenance.sourceMode === PUBLIC_PROJECTION_MODE) {
    return buildPublicCommittedMemoryHandoff(input);
  }
  return buildLegacyCommittedMemoryHandoff(input);
}

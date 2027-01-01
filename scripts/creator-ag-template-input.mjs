import { exportConfirmedCreatorProject } from './creator-project-export.mjs';
import { decodePointer } from './creator-document-profile.mjs';
import { encode, sha } from './creator-project-store.mjs';

const ROLES = ['content', 'initial', 'request', 'result', 'mapping', 'public'];
const CHECKPOINT = ['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256'];
const HASH = /^[a-f0-9]{64}$/;

function fail(code) {
  const messages = {
    CREATOR_TEMPLATE_INPUT_INVALID: 'Invalid creator template input',
    CREATOR_TEMPLATE_ROLE_MISSING: 'Selected creator template role is missing',
    CREATOR_TEMPLATE_CANDIDATE_DRIFT: 'Confirmed creator candidate identity differs'
  };
  throw Object.assign(new Error(messages[code]), { code });
}

const invalid = () => fail('CREATOR_TEMPLATE_INPUT_INVALID');

function fields(value, required, optional = []) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalid();
  const keys = Reflect.ownKeys(value);
  if (required.some(key => !keys.includes(key))
    || keys.some(key => typeof key !== 'string' || ![...required, ...optional].includes(key))) invalid();
  const result = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) invalid();
    Object.defineProperty(result, key, { value: descriptor.value, enumerable: true });
  }
  return result;
}

function jsonCopy(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'object' || ancestors.has(value)) invalid();
  const array = Array.isArray(value);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== (array ? Array.prototype : Object.prototype) && prototype !== null) invalid();
  const keys = Reflect.ownKeys(value);
  if (array && keys.length !== value.length + 1) invalid();
  const result = array ? [] : {};
  ancestors.add(value);
  for (const key of keys) {
    if (array && key === 'length') continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')
      || (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length))) invalid();
    Object.defineProperty(result, key, {
      value: jsonCopy(descriptor.value, ancestors), enumerable: true, writable: true, configurable: true
    });
  }
  ancestors.delete(value);
  return result;
}

const nonempty = value => typeof value === 'string' && value.trim() !== '';

function selectedSubtree(document, parts) {
  let value = document;
  for (const part of parts) {
    if (value === null || typeof value !== 'object') fail('CREATOR_TEMPLATE_ROLE_MISSING');
    if (Array.isArray(value) && (!/^(0|[1-9][0-9]*)$/.test(part)
      || !Number.isSafeInteger(Number(part)) || Number(part) >= value.length)) {
      fail('CREATOR_TEMPLATE_ROLE_MISSING');
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, part);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) fail('CREATOR_TEMPLATE_ROLE_MISSING');
    value = descriptor.value;
  }
  return value;
}

export function exportConfirmedAgentStudyWork(options) {
  const input = fields(options, ['project', 'selection', 'projection']);
  const project = fields(input.project, ['dataRoot', 'profile', 'io'], ['idFactory', 'exportConfirmed']);
  if (!nonempty(project.dataRoot) || project.profile === null || typeof project.profile !== 'object'
    || Array.isArray(project.profile) || project.io === null || typeof project.io !== 'object'
    || Array.isArray(project.io)
    || (project.idFactory !== undefined && typeof project.idFactory !== 'function')
    || (project.exportConfirmed !== undefined && typeof project.exportConfirmed !== 'function')) invalid();
  const profile = jsonCopy(project.profile);
  const selection = jsonCopy(fields(input.selection, CHECKPOINT));
  if (!nonempty(selection.projectId)
    || !Number.isSafeInteger(selection.sequence) || selection.sequence < 0
    || !Number.isSafeInteger(selection.version) || selection.version < 0
    || typeof selection.headSha256 !== 'string' || !HASH.test(selection.headSha256)
    || typeof selection.candidateSha256 !== 'string' || !HASH.test(selection.candidateSha256)) invalid();
  const projection = jsonCopy(fields(input.projection, ['contract', 'profileId', 'templateId', 'encoding', 'selectors']));
  fields(projection.selectors, ROLES);
  if (projection.contract !== 'ag-template-document-projection@1'
    || !nonempty(projection.profileId) || projection.templateId !== 'ag-template'
    || projection.encoding !== 'json-pretty@1') invalid();
  const pointers = ROLES.map(role => {
    try { return decodePointer(projection.selectors[role]); }
    catch { invalid(); }
  });
  const projectionSha256 = sha(encode(projection));

  // The original export exclusively owns the lock, full-chain checks and cleanup.
  const snapshot = project.exportConfirmed === undefined ? exportConfirmedCreatorProject({
    dataRoot: project.dataRoot, profile, io: project.io,
    idFactory: project.idFactory, expected: selection
  }) : project.exportConfirmed({ expected: selection });
  if (snapshot === null || typeof snapshot !== 'object'
    || !CHECKPOINT.every(key => snapshot.checkpoint?.[key] === selection[key])) {
    fail('CREATOR_TEMPLATE_CANDIDATE_DRIFT');
  }
  const compact = Buffer.from(JSON.stringify(snapshot.document), 'utf8');
  if (compact.length !== snapshot.candidate.bytes || sha(compact) !== snapshot.candidate.sha256
    || snapshot.candidate.sha256 !== snapshot.checkpoint.candidateSha256) {
    fail('CREATOR_TEMPLATE_CANDIDATE_DRIFT');
  }
  const roles = ROLES.map((role, index) => {
    const bytes = Buffer.from(encode(selectedSubtree(snapshot.document, pointers[index])), 'utf8');
    return {
      role, pointer: projection.selectors[role], data: Uint8Array.from(bytes),
      identity: { bytes: bytes.length, sha256: sha(bytes) }
    };
  });
  return {
    contract: 'creator-agent-study-work@1',
    templateId: 'ag-template',
    checkpoint: structuredClone(snapshot.checkpoint),
    confirmation: { binding: structuredClone(snapshot.confirmed.binding), version: snapshot.confirmed.version },
    source: {
      sourceId: snapshot.sourceId, sourceArchiveDigest: snapshot.sourceArchiveDigest,
      sourceManifestDigest: snapshot.sourceManifestDigest, profileSha256: snapshot.profileSha256
    },
    candidate: { ...snapshot.candidate },
    projection: { profileId: projection.profileId, sha256: projectionSha256 },
    roles,
    approved: false,
    runnable: false
  };
}

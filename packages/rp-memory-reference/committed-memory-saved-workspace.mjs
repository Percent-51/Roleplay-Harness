/**
 * rp-memory-reference / committed-memory-saved-workspace：
 * 只读定位并打开主审已关闭的固定记忆样例，校验正式 store 与 binding/recap 身份，
 * 提供当前 session 的 recap 读回与角色查询。
 *
 * 不新建实例、不 commit、不生成 recap、不复制数据库；store 生命周期归调用方。
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { isNonEmptyString, isPlainObject, sha256Of } from './source-index.mjs';
import { loadMemoryBinding, openMemoryBinding } from './committed-memory-binding.mjs';
import { deserializeRecapRecord } from './recap-cache.mjs';

export const SAVED_WORKSPACE_VERSION = 'committed-memory-saved-workspace@1';
export const SAVED_LOCATOR_VERSION = 'committed-memory-saved-locator@1';
export const SAVED_ACTIONS_VERSION = 'committed-memory-saved-actions@1';
export const SAVED_MANIFEST_CONTRACT = 'reviewed-e23-saved-samples@1';
export const SAVED_MANIFEST_PATH = path.resolve(process.env.RPH_MEMORY_SAMPLE_MANIFEST ||
  path.join(tmpdir(), 'codex-d23-e23-review-209c8e7392d547b1ae915c7d866fb3b8', 'e-saved-samples.json'));
export const SAVED_MANIFEST_BYTES = 7400;
export const SAVED_MANIFEST_SHA256 = '13e7d93372fa248c16b98e63fdb50257d26fbc15a5ce562fa09ce133769cf502';
export const FORMAL_CONTENT_IDENTITY_ALGORITHM = 'committed-memory-formal-content@1';

export function formalContentIdentity({ version, commitCount, requestCount, conversation, completed }, scope) {
  const normalizedScope = {
    instanceId: scope.instanceId,
    packageId: scope.packageId,
    packageDigest: scope.packageDigest
  };
  const input = {
    algorithm: FORMAL_CONTENT_IDENTITY_ALGORITHM,
    scope: normalizedScope,
    version,
    commitCount,
    requestCount,
    conversation,
    completed
  };
  return {
    algorithm: FORMAL_CONTENT_IDENTITY_ALGORITHM,
    sha256: sha256Of(JSON.stringify(input)).slice('sha256:'.length),
    scope: normalizedScope,
    version,
    commitCount,
    requestCount,
    conversationCount: conversation.length,
    completedCount: completed.length,
    requestIds: completed.map((record) => record.requestId),
    receiptCount: completed.filter((record) => record.receipt !== null).length,
    turnCount: completed.filter((record) => record.hasTurn === true).length
  };
}

function fixedManifestPath(filePath) {
  return path.resolve(filePath).toLowerCase() === path.resolve(SAVED_MANIFEST_PATH).toLowerCase();
}

const MANIFEST_KEYS = new Set(['contract', 'root', 'samples', 'permission']);
const SAMPLE_KEYS = new Set([
  'kind', 'directory', 'dataRoot', 'database', 'scope', 'bindings', 'recaps',
  'commands', 'result', 'selectedBinding', 'requestIds', 'turnIds',
  'formalRecordsSha256', 'before', 'after', 'steps', 'recapReads'
]);
const SAMPLE_IDENTITY_KEYS = new Set(['kind', 'directory', 'dataRoot', 'database', 'scope']);
const SCOPE_KEYS = new Set(['instanceId', 'packageId', 'packageDigest']);
const FILE_KEYS = new Set(['path', 'bytes', 'sha256']);
const BINDING_KEYS = new Set(['path', 'bytes', 'sha256']);
const RECAP_KEYS = new Set(['name', 'path', 'bytes', 'sha256']);
const COUNTER_KEYS = new Set(['version', 'commits', 'requests']);
const RECAP_READ_KEYS = new Set(['name', 'status', 'reasons']);
const LOCATOR_KEYS = new Set(['schemaVersion', 'manifest', 'sample']);
const LOCATOR_SAMPLE_KEYS = new Set([
  'kind', 'directory', 'dataRoot', 'database', 'scope', 'selectedBinding',
  'bindings', 'recaps', 'commands', 'result', 'requestIds', 'turnIds',
  'formalRecordsSha256', 'before', 'after'
]);
const ACTIONS_KEYS = new Set(['schemaVersion', 'recaps', 'roles', 'export']);
const ACTION_ROLE_KEYS = new Set(['key', 'observerId', 'query', 'budget', 'recap', 'score']);
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export class CommittedMemorySavedWorkspaceError extends Error {
  constructor(code, detail = '', cause) {
    super(detail ? `${code}:${detail}` : code, cause === undefined ? undefined : { cause });
    this.name = 'CommittedMemorySavedWorkspaceError';
    this.code = code;
    this.detail = detail;
    if (cause !== undefined) this.cause = cause;
  }
}

function fail(detail) {
  throw new CommittedMemorySavedWorkspaceError('committed_memory_saved_invalid', detail);
}

function field(value, key) {
  if (value === null || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor === undefined ? undefined : descriptor.value;
}

function assertExact(value, allowed, detail) {
  if (!isPlainObject(value)) fail(detail);
  if (Object.getOwnPropertySymbols(value).length !== 0) fail(`${detail}.symbol`);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!allowed.has(key)) fail(`${detail}.${key}`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      fail(`${detail}.${key}.accessor`);
    }
    if (descriptor.enumerable !== true) fail(`${detail}.${key}.non-enumerable`);
  }
}

function assertRequired(value, keys, detail) {
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) fail(`${detail}.${key} missing`);
  }
}

function assertString(value, detail) {
  if (!isNonEmptyString(value)) fail(detail);
}

function assertInside(root, target, detail) {
  assertString(target, detail);
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    fail(`${detail}.outside`);
  }
}

function assertCounter(value, detail) {
  assertExact(value, COUNTER_KEYS, detail);
  assertRequired(value, ['version', 'commits', 'requests'], detail);
  for (const key of COUNTER_KEYS) {
    if (!Number.isSafeInteger(field(value, key)) || field(value, key) < 0) fail(`${detail}.${key}`);
  }
}

function assertScope(scope, detail) {
  assertExact(scope, SCOPE_KEYS, detail);
  for (const key of SCOPE_KEYS) assertString(field(scope, key), `${detail}.${key}`);
}

function bindingNameOf(filePath) {
  const base = path.basename(filePath, '.json');
  return base.startsWith('binding-') ? base.slice('binding-'.length) : base;
}

function resolveFile(raw, root, detail, keys = FILE_KEYS) {
  assertExact(raw, keys, detail);
  assertRequired(raw, ['path', 'bytes', 'sha256'], detail);
  assertString(field(raw, 'path'), `${detail}.path`);
  assertString(field(raw, 'sha256'), `${detail}.sha256`);
  assertInside(root, field(raw, 'path'), `${detail}.path`);
  if (!Number.isSafeInteger(field(raw, 'bytes')) || field(raw, 'bytes') < 0) fail(`${detail}.bytes`);
  return raw;
}

function fileDigest(filePath) {
  const bytes = readFileSync(filePath);
  return { bytes: bytes.length, sha256: sha256Of(bytes.toString('utf8')) };
}

function assertFileIdentity(file, detail) {
  if (!existsSync(field(file, 'path'))) fail(`${detail}.missing`);
  const actual = fileDigest(field(file, 'path'));
  if (actual.bytes !== field(file, 'bytes')) fail(`${detail}.bytes`);
  if (actual.sha256 !== `sha256:${field(file, 'sha256')}`) fail(`${detail}.sha256`);
}

function assertSampleScope(sample, root, detail) {
  assertExact(sample, SAMPLE_KEYS, detail);
  assertRequired(sample,
    ['kind', 'directory', 'dataRoot', 'database', 'scope', 'bindings', 'recaps',
      'commands', 'result', 'selectedBinding', 'requestIds', 'turnIds',
      'formalRecordsSha256', 'before', 'after', 'steps', 'recapReads'], detail);
  if (field(sample, 'kind') !== 'source' && field(sample, 'kind') !== 'strategy') {
    fail(`${detail}.kind`);
  }
  for (const key of ['directory', 'dataRoot', 'database']) {
    assertString(field(sample, key), `${detail}.${key}`);
    assertInside(root, field(sample, key), `${detail}.${key}`);
  }
  if (!existsSync(field(sample, 'directory'))) fail(`${detail}.directory.missing`);
  if (!existsSync(field(sample, 'dataRoot'))) fail(`${detail}.dataRoot.missing`);
  if (!existsSync(field(sample, 'database'))) fail(`${detail}.database.missing`);
  assertScope(field(sample, 'scope'), `${detail}.scope`);
  const bindings = field(sample, 'bindings');
  if (!Array.isArray(bindings) || bindings.length === 0) fail(`${detail}.bindings`);
  const names = new Set();
  for (const [index, entry] of bindings.entries()) {
    resolveFile(entry, root, `${detail}.bindings[${index}]`, BINDING_KEYS);
    const name = bindingNameOf(field(entry, 'path'));
    if (!SAFE_NAME.test(name)) fail(`${detail}.bindings[${index}].name`);
    if (names.has(name)) fail(`${detail}.bindings.duplicate:${name}`);
    names.add(name);
    assertFileIdentity(entry, `${detail}.bindings[${index}]`);
  }
  const selected = field(sample, 'selectedBinding');
  assertString(selected, `${detail}.selectedBinding`);
  if (!names.has(bindingNameOf(selected))) fail(`${detail}.selectedBinding`);
  const recaps = field(sample, 'recaps');
  if (!Array.isArray(recaps) || recaps.length === 0) fail(`${detail}.recaps`);
  const recapNames = new Set();
  for (const [index, entry] of recaps.entries()) {
    resolveFile(entry, root, `${detail}.recaps[${index}]`, RECAP_KEYS);
    assertString(field(entry, 'name'), `${detail}.recaps[${index}].name`);
    if (!SAFE_NAME.test(field(entry, 'name'))) fail(`${detail}.recaps[${index}].name`);
    if (recapNames.has(field(entry, 'name'))) fail(`${detail}.recaps.duplicate`);
    recapNames.add(field(entry, 'name'));
    assertFileIdentity(entry, `${detail}.recaps[${index}]`);
  }
  for (const key of ['commands', 'result']) {
    resolveFile(field(sample, key), root, `${detail}.${key}`);
    assertFileIdentity(field(sample, key), `${detail}.${key}`);
  }
  const requestIds = field(sample, 'requestIds');
  if (!Array.isArray(requestIds) || requestIds.length === 0) fail(`${detail}.requestIds`);
  for (const [index, id] of requestIds.entries()) assertString(id, `${detail}.requestIds[${index}]`);
  const turnIds = field(sample, 'turnIds');
  if (!Array.isArray(turnIds) || turnIds.length !== requestIds.length) fail(`${detail}.turnIds`);
  assertString(field(sample, 'formalRecordsSha256'), `${detail}.formalRecordsSha256`);
  assertCounter(field(sample, 'before'), `${detail}.before`);
  assertCounter(field(sample, 'after'), `${detail}.after`);
  if (!Number.isSafeInteger(field(sample, 'steps')) || field(sample, 'steps') < 0) fail(`${detail}.steps`);
  const reads = field(sample, 'recapReads');
  if (!Array.isArray(reads)) fail(`${detail}.recapReads`);
  for (const [index, read] of reads.entries()) {
    assertExact(read, RECAP_READ_KEYS, `${detail}.recapReads[${index}]`);
    assertRequired(read, ['name', 'status', 'reasons'], `${detail}.recapReads[${index}]`);
    assertString(field(read, 'name'), `${detail}.recapReads[${index}].name`);
    if (field(read, 'status') !== 'valid' && field(read, 'status') !== 'invalid') {
      fail(`${detail}.recapReads[${index}].status`);
    }
  }
  return sample;
}

export function loadSavedSamplesManifest(filePath, { expectedBytes, expectedSha256 } = {}) {
  assertString(filePath, 'manifest.path');
  if (!fixedManifestPath(filePath)) fail('manifest.path.untrusted');
  if (expectedBytes !== undefined && (!Number.isSafeInteger(expectedBytes) || expectedBytes < 0)) {
    fail('manifest.expectedBytes');
  }
  assertString(expectedSha256, 'manifest.expectedSha256');
  if (expectedSha256 !== SAVED_MANIFEST_SHA256) fail('manifest.expectedSha256.untrusted');
  if (expectedBytes !== undefined && expectedBytes !== SAVED_MANIFEST_BYTES) fail('manifest.expectedBytes');
  if (!existsSync(filePath)) fail('manifest.missing');
  const bytes = readFileSync(filePath);
  if (bytes.length !== SAVED_MANIFEST_BYTES) fail('manifest.bytes');
  if (sha256Of(bytes.toString('utf8')) !== `sha256:${SAVED_MANIFEST_SHA256}`) fail('manifest.sha256');
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    fail(`manifest.json:${error.message}`);
  }
  assertExact(parsed, MANIFEST_KEYS, 'manifest');
  assertRequired(parsed, ['contract', 'root', 'samples', 'permission'], 'manifest');
  if (field(parsed, 'contract') !== SAVED_MANIFEST_CONTRACT) fail('manifest.contract');
  assertString(field(parsed, 'root'), 'manifest.root');
  if (!existsSync(field(parsed, 'root'))) fail('manifest.root.missing');
  const samples = field(parsed, 'samples');
  if (!Array.isArray(samples) || samples.length !== 2) fail('manifest.samples');
  const kinds = new Set();
  for (const [index, sample] of samples.entries()) {
    assertSampleScope(sample, field(parsed, 'root'), `manifest.samples[${index}]`);
    if (kinds.has(field(sample, 'kind'))) fail('manifest.samples.duplicate-kind');
    kinds.add(field(sample, 'kind'));
  }
  assertString(field(parsed, 'permission'), 'manifest.permission');
  return {
    ...structuredClone(parsed),
    file: { path: filePath, bytes: bytes.length, sha256: expectedSha256 }
  };
}

export function buildSavedLocator(manifest, { sample, binding } = {}) {
  if (!isPlainObject(manifest)) fail('locator.manifest');
  assertString(sample, 'locator.sample');
  assertString(binding, 'locator.binding');
  if (!isPlainObject(manifest.file)) fail('locator.manifest.file');
  const selected = manifest.samples.find((entry) => entry.kind === sample);
  if (selected === undefined) fail('locator.sample.unknown');
  const bindingEntry = selected.bindings.find(
    (entry) => bindingNameOf(entry.path) === bindingNameOf(binding)
  );
  if (bindingEntry === undefined) fail('locator.binding.unknown');
  const canonicalBinding = bindingNameOf(bindingEntry.path);
  const locator = {
    schemaVersion: SAVED_LOCATOR_VERSION,
    manifest: {
      path: manifest.file.path,
      bytes: manifest.file.bytes,
      sha256: manifest.file.sha256
    },
    sample: {
      kind: selected.kind,
      directory: selected.directory,
      dataRoot: selected.dataRoot,
      database: selected.database,
      scope: structuredClone(selected.scope),
      selectedBinding: {
        name: canonicalBinding,
        path: bindingEntry.path,
        bytes: bindingEntry.bytes,
        sha256: bindingEntry.sha256
      },
      bindings: selected.bindings.map((entry) => ({
        name: bindingNameOf(entry.path),
        path: entry.path,
        bytes: entry.bytes,
        sha256: entry.sha256
      })),
      recaps: selected.recaps.map((entry) => structuredClone(entry)),
      commands: structuredClone(selected.commands),
      result: structuredClone(selected.result),
      requestIds: [...selected.requestIds],
      turnIds: [...selected.turnIds],
      formalRecordsSha256: selected.formalRecordsSha256,
      before: structuredClone(selected.before),
      after: structuredClone(selected.after)
    }
  };
  return Object.freeze(locator);
}

function assertLocatorBoundToManifest(sample, manifest) {
  const authoritative = manifest.samples.find((entry) => entry.kind === sample.kind);
  if (authoritative === undefined) fail('locator.sample.untrusted');
  for (const key of ['directory', 'dataRoot', 'database', 'requestIds', 'turnIds',
    'formalRecordsSha256', 'before', 'after']) {
    if (!isDeepStrictEqual(sample[key], authoritative[key])) {
      fail(`locator.sample.${key}.untrusted`);
    }
  }
  if (!isDeepStrictEqual(sample.scope, authoritative.scope)) {
    fail('locator.sample.scope.untrusted');
  }
  if (!isDeepStrictEqual(sample.commands, authoritative.commands)
    || !isDeepStrictEqual(sample.result, authoritative.result)) {
    fail('locator.sample.files.untrusted');
  }
  if (!isDeepStrictEqual(sample.recaps, authoritative.recaps)) {
    fail('locator.sample.recaps.untrusted');
  }
  const selectedName = bindingNameOf(sample.selectedBinding.name);
  const authoritativeBinding = authoritative.bindings.find(
    (entry) => bindingNameOf(entry.path) === selectedName
  );
  if (authoritativeBinding === undefined) fail('locator.sample.selectedBinding.untrusted');
  for (const key of ['path', 'bytes', 'sha256']) {
    if (!isDeepStrictEqual(sample.selectedBinding[key], authoritativeBinding[key])) {
      fail(`locator.sample.selectedBinding.${key}.untrusted`);
    }
  }
  const expectedBindings = authoritative.bindings
    .map((entry) => ({
      name: bindingNameOf(entry.path),
      path: entry.path,
      bytes: entry.bytes,
      sha256: entry.sha256
    }))
    .sort((left, right) => (left.name < right.name ? -1 : 1));
  const actualBindings = sample.bindings
    .map((entry) => ({
      name: bindingNameOf(entry.name),
      path: entry.path,
      bytes: entry.bytes,
      sha256: entry.sha256
    }))
    .sort((left, right) => (left.name < right.name ? -1 : 1));
  if (!isDeepStrictEqual(actualBindings, expectedBindings)) {
    fail('locator.sample.bindings.untrusted');
  }
}

export function loadSavedLocator(filePath, { expectedManifestSha256 } = {}) {
  assertString(filePath, 'locator.path');
  assertString(expectedManifestSha256, 'locator.expectedManifestSha256');
  if (!existsSync(filePath)) fail('locator.missing');
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    fail(`locator.json:${error.message}`);
  }
  assertExact(parsed, LOCATOR_KEYS, 'locator');
  assertRequired(parsed, ['schemaVersion', 'manifest', 'sample'], 'locator');
  if (field(parsed, 'schemaVersion') !== SAVED_LOCATOR_VERSION) fail('locator.schemaVersion');
  const manifest = field(parsed, 'manifest');
  assertExact(manifest, FILE_KEYS, 'locator.manifest');
  assertRequired(manifest, ['path', 'bytes', 'sha256'], 'locator.manifest');
  assertString(field(manifest, 'path'), 'locator.manifest.path');
  if (!fixedManifestPath(field(manifest, 'path'))) fail('locator.manifest.path.untrusted');
  if (field(manifest, 'bytes') !== SAVED_MANIFEST_BYTES) fail('locator.manifest.bytes');
  if (`${field(manifest, 'sha256')}` !== SAVED_MANIFEST_SHA256) fail('locator.manifest.sha256');
  if (expectedManifestSha256 !== SAVED_MANIFEST_SHA256) fail('locator.manifest.expected');
  const authoritativeManifest = loadSavedSamplesManifest(field(manifest, 'path'), {
    expectedBytes: SAVED_MANIFEST_BYTES,
    expectedSha256: SAVED_MANIFEST_SHA256
  });
  const sample = field(parsed, 'sample');
  assertExact(sample, LOCATOR_SAMPLE_KEYS, 'locator.sample');
  assertRequired(sample,
    ['kind', 'directory', 'dataRoot', 'database', 'scope', 'selectedBinding',
      'bindings', 'recaps', 'commands', 'result', 'requestIds', 'turnIds',
      'formalRecordsSha256', 'before', 'after'], 'locator.sample');
  assertExact(field(sample, 'selectedBinding'),
    new Set(['name', 'path', 'bytes', 'sha256']), 'locator.sample.selectedBinding');
  assertRequired(field(sample, 'selectedBinding'), ['name', 'path', 'bytes', 'sha256'],
    'locator.sample.selectedBinding');
  assertLocatorBoundToManifest(sample, authoritativeManifest);
  const sampleLike = {
    ...sample,
    selectedBinding: field(field(sample, 'selectedBinding'), 'name'),
    bindings: sample.bindings.map((entry) => ({
      path: entry.path, bytes: entry.bytes, sha256: entry.sha256
    })),
    steps: 0,
    recapReads: []
  };
  assertSampleScope(sampleLike, path.dirname(field(manifest, 'path')), 'locator.sample');
  return Object.freeze(structuredClone(parsed));
}

export function parseSavedActions(input, locator) {
  if (!isPlainObject(locator)) fail('actions.locator');
  assertExact(input, ACTIONS_KEYS, 'actions');
  assertRequired(input, ['schemaVersion', 'recaps', 'roles', 'export'], 'actions');
  if (field(input, 'schemaVersion') !== SAVED_ACTIONS_VERSION) fail('actions.schemaVersion');
  const knownRecaps = new Set(locator.sample.recaps.map((entry) => entry.name));
  const recaps = field(input, 'recaps');
  if (!Array.isArray(recaps) || recaps.length > 4) fail('actions.recaps');
  const recapNames = new Set();
  for (const [index, name] of recaps.entries()) {
    assertString(name, `actions.recaps[${index}]`);
    if (!knownRecaps.has(name)) fail(`actions.recaps[${index}].unknown`);
    if (recapNames.has(name)) fail(`actions.recaps.duplicate:${name}`);
    recapNames.add(name);
  }
  const rawRoles = field(input, 'roles');
  if (!Array.isArray(rawRoles) || rawRoles.length === 0 || rawRoles.length > 4) fail('actions.roles');
  const roles = [];
  const keys = new Set();
  for (const [index, role] of rawRoles.entries()) {
    const detail = `actions.roles[${index}]`;
    assertExact(role, ACTION_ROLE_KEYS, detail);
    assertRequired(role, ['key', 'observerId', 'query', 'budget'], detail);
    assertString(field(role, 'key'), `${detail}.key`);
    if (!SAFE_NAME.test(field(role, 'key'))) fail(`${detail}.key`);
    if (keys.has(field(role, 'key'))) fail(`${detail}.key.duplicate`);
    keys.add(field(role, 'key'));
    if (field(role, 'observerId') !== 'yi' && field(role, 'observerId') !== 'bing') {
      fail(`${detail}.observerId`);
    }
    assertString(field(role, 'query'), `${detail}.query`);
    if (!Number.isSafeInteger(field(role, 'budget')) || field(role, 'budget') <= 0
      || field(role, 'budget') > 1000000) {
      fail(`${detail}.budget`);
    }
    const normalized = {
      key: field(role, 'key'),
      observerId: field(role, 'observerId'),
      query: field(role, 'query'),
      budget: field(role, 'budget')
    };
    if (Object.hasOwn(role, 'recap')) {
      assertString(field(role, 'recap'), `${detail}.recap`);
      if (!knownRecaps.has(field(role, 'recap'))) fail(`${detail}.recap.unknown`);
      normalized.recap = field(role, 'recap');
      if (!Object.hasOwn(role, 'score')) fail(`${detail}.score missing`);
      const score = field(role, 'score');
      if (typeof score !== 'number' || !Number.isFinite(score) || Object.is(score, -0)
        || score < 0 || score > 1) {
        fail(`${detail}.score`);
      }
      normalized.score = score;
    } else if (Object.hasOwn(role, 'score')) {
      fail(`${detail}.score`);
    }
    roles.push(normalized);
  }
  if (typeof field(input, 'export') !== 'boolean') fail('actions.export');
  return Object.freeze({
    schemaVersion: SAVED_ACTIONS_VERSION,
    recaps: Object.freeze([...recaps]),
    roles: Object.freeze(roles.map((role) => Object.freeze(role))),
    export: field(input, 'export')
  });
}

function assertLocator(locator) {
  if (!isPlainObject(locator) || locator.schemaVersion !== SAVED_LOCATOR_VERSION) {
    fail('locator.invalid');
  }
  if (!isPlainObject(locator.sample)) fail('locator.sample');
}

export function openSavedWorkspace({ locator, store, generateText } = {}) {
  assertLocator(locator);
  if (store === null || typeof store !== 'object'
    || typeof store.getInstance !== 'function'
    || typeof store.snapshot !== 'function'
    || typeof store.readConversation !== 'function'
    || typeof store.findCompleted !== 'function') {
    fail('store');
  }
  if (typeof generateText !== 'function') fail('generateText');
  const sample = locator.sample;
  const instanceId = sample.scope.instanceId;
  const instance = store.getInstance(instanceId);
  if (instance === undefined) fail('store.instance.missing');
  if (instance.instanceId !== instanceId
    || instance.packageId !== sample.scope.packageId
    || instance.packageDigest !== sample.scope.packageDigest) {
    fail('store.instance.identity');
  }
  const inspected = store.inspect(instanceId);
  if (inspected.version !== sample.before.version
    || inspected.commitCount !== sample.before.commits
    || inspected.requestCount !== sample.before.requests) {
    fail('store.counters');
  }
  const conversation = store.readConversation(instanceId);
  if (conversation.length !== sample.before.commits) fail('store.conversation');
  const completed = [];
  for (const requestId of sample.requestIds) {
    const record = store.findCompleted(instanceId, requestId);
    if (record === undefined) fail(`store.request.missing:${requestId}`);
    if (record.requestId !== requestId) fail(`store.request.identity:${requestId}`);
    const receipt = record.receipt;
    if (receipt === null || typeof receipt !== 'object'
      || receipt.instanceId !== instanceId
      || receipt.requestId !== requestId
      || receipt.version !== record.version) {
      fail(`store.request.receipt:${requestId}`);
    }
    if (record.hasTurn !== (record.turn !== null && record.turn !== undefined)) {
      fail(`store.request.turn:${requestId}`);
    }
    if (record.hasTurn && record.turn.text !== record.text) {
      fail(`store.request.turn-text:${requestId}`);
    }
    completed.push(record);
  }
  if (store.snapshot(instanceId).version !== sample.before.version) fail('store.snapshot');
  const bindingFile = sample.selectedBinding;
  assertFileIdentity(bindingFile, 'binding');
  const binding = loadMemoryBinding(bindingFile.path);
  if (binding.scope.instanceId !== sample.scope.instanceId
    || binding.scope.packageId !== sample.scope.packageId
    || binding.scope.packageDigest !== sample.scope.packageDigest) {
    fail('binding.scope');
  }
  const opened = openMemoryBinding(binding, { store, generateText });
  const formalComputed = sha256Of(JSON.stringify({ conversation, completed }));
  const contentIdentity = formalContentIdentity({
    version: inspected.version,
    commitCount: inspected.commitCount,
    requestCount: inspected.requestCount,
    conversation,
    completed
  }, sample.scope);
  return {
    binding: opened.binding,
    session: opened.session,
    sample,
    recaps: sample.recaps,
    formal: {
      version: inspected.version,
      commitCount: inspected.commitCount,
      requestCount: inspected.requestCount,
      conversation,
      completed,
      contentIdentity,
      integrity: {
        requestIds: sample.requestIds,
        requestCount: completed.length,
        receiptCount: completed.filter((record) => record.receipt !== null).length,
        turnCount: completed.filter((record) => record.hasTurn === true).length,
        turnIdsDeclared: sample.turnIds.length
      },
      digest: {
        declared: sample.formalRecordsSha256,
        computed: formalComputed.slice('sha256:'.length),
        matches: formalComputed.slice('sha256:'.length) === sample.formalRecordsSha256,
        algorithm: 'sha256(JSON.stringify({conversation,completed}))',
        note: '原清单未给出摘要算法；不一致时记录差异，不改清单'
      }
    }
  };
}

export function readSavedRecap(workspace, name) {
  if (!isPlainObject(workspace) || !Array.isArray(workspace.recaps)) fail('workspace');
  const entry = workspace.recaps.find((recap) => recap.name === name);
  if (entry === undefined) fail(`recap.unknown:${name}`);
  assertFileIdentity(entry, `recap.${name}`);
  const validation = workspace.session.readRecap(entry.path);
  if (validation.status !== 'valid') return { ...validation, name, file: entry };
  return {
    ...validation,
    name,
    file: entry,
    record: deserializeRecapRecord(readFileSync(entry.path, 'utf8'))
  };
}

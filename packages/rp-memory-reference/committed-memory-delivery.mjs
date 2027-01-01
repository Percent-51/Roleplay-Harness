/**
 * rp-memory-reference / committed-memory-role-delivery：
 * 馆长端把既有 saved 角色材料封装为显式交付包；角色端按明确 role/observer/binding
 * 重新读取固定 locator 并重放原角色请求，只有准确匹配交付 role 才返回纯 role 材料。
 *
 * 本模块不新造 reader/预算/recap/绑定；来源校验复用 E24 saved-workspace。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { isNonEmptyString, isPlainObject, sha256Of } from './source-index.mjs';
import {
  FORMAL_CONTENT_IDENTITY_ALGORITHM,
  SAVED_MANIFEST_BYTES,
  SAVED_MANIFEST_PATH,
  SAVED_MANIFEST_SHA256,
  loadSavedLocator
} from './committed-memory-saved-workspace.mjs';

export const DELIVERY_VERSION = 'committed-memory-role-delivery@1';
export const DELIVERY_MANIFEST_NAME = 'delivery-manifest.json';
export const DELIVERY_ROLE_VERSION = 'committed-memory-role-payload@1';
export const DELIVERY_MAINTAINER_VERSION = 'committed-memory-role-maintainer@1';
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const BINDING_NAME = /^(v1|v2|v2s)$/;

const MANIFEST_KEYS = new Set(['schemaVersion', 'source', 'roles', 'ledger']);
const SOURCE_KEYS = new Set(['manifest', 'locator', 'sampleKind', 'scope', 'binding', 'formal', 'inspection', 'recapReads']);
const ROLE_KEYS = new Set([
  'key', 'observerId', 'query', 'budget', 'recap', 'score',
  'roleFile', 'maintainerFile'
]);
const FILE_KEYS = new Set(['name', 'bytes', 'sha256']);
const SOURCE_FILE_KEYS = new Set(['path', 'bytes', 'sha256']);
const FORMAL_KEYS = new Set([
  'before', 'after', 'afterVerified', 'formalUnchanged', 'digest', 'integrity', 'increments', 'contentIdentity'
]);
const INSPECTION_KEYS = new Set(['selectedBinding', 'bindings', 'recaps', 'head', 'sourceIds', 'sources']);
const BINDING_KEYS = new Set(['name', 'path', 'bytes', 'sha256', 'strategyVersion']);
const LOCATOR_KEYS = new Set(['path', 'bytes', 'sha256']);
const ROLE_PAYLOAD_KEYS = new Set(['audience', 'observerId', 'viewId', 'text', 'blocks']);
const BLOCK_KEYS = new Set(['blockId', 'slot', 'text', 'candidateId']);
const MAX_BLOCKS = 256;
const MAX_BLOCK_BYTES = 65536;
const MAX_ROLE_BYTES = 1048576;
const REQUEST_KEYS = new Set(['key', 'observerId', 'query', 'budget', 'recap', 'score']);

export class CommittedMemoryRoleDeliveryError extends Error {
  constructor(code, detail = '', cause) {
    super(detail ? `${code}:${detail}` : code, cause === undefined ? undefined : { cause });
    this.name = 'CommittedMemoryRoleDeliveryError';
    this.code = code;
    this.detail = detail;
    if (cause !== undefined) this.cause = cause;
  }
}

function fail(detail) {
  throw new CommittedMemoryRoleDeliveryError('committed_memory_delivery_invalid', detail);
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

function assertInteger(value, detail) {
  if (!Number.isSafeInteger(value) || value < 0) fail(detail);
}

function safeName(value, detail) {
  assertString(value, detail);
  if (!SAFE_NAME.test(value)) fail(detail);
}

function resolveInside(packageDir, relative, detail) {
  assertString(relative, detail);
  if (path.isAbsolute(relative)) fail(`${detail}.absolute`);
  const resolved = path.resolve(packageDir, relative);
  const rel = path.relative(path.resolve(packageDir), resolved);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) fail(`${detail}.outside`);
  return resolved;
}

function fileMeta(filePath) {
  const bytes = readFileSync(filePath);
  return { bytes: bytes.length, sha256: sha256Of(bytes.toString('utf8')).slice('sha256:'.length) };
}

function assertFileMeta(entry, detail) {
  assertExact(entry, FILE_KEYS, detail);
  assertRequired(entry, ['name', 'bytes', 'sha256'], detail);
  assertString(field(entry, 'name'), `${detail}.name`);
  assertInteger(field(entry, 'bytes'), `${detail}.bytes`);
  assertString(field(entry, 'sha256'), `${detail}.sha256`);
}

function writePackageFile(written, filePath, text, filePathRelative) {
  try {
    writeFileSync(filePath, text, 'utf8');
    written.push({ name: filePathRelative, ...fileMeta(filePath) });
  } catch (error) {
    if (existsSync(filePath)) {
      try { written.push({ name: filePathRelative, ...fileMeta(filePath) }); } catch { /* 不可读 */ }
    }
    error.written = written;
    throw error;
  }
}

function assertNoAbsoluteRolePaths(role) {
  const serialized = JSON.stringify(role);
  if (/[A-Za-z]:\\\\|[A-Za-z]:\//.test(serialized)) {
    fail('role.absolute-path');
  }
}

export function assertRoleBlocks(blocks) {
  if (!Array.isArray(blocks)) fail('role.blocks');
  if (blocks.length > MAX_BLOCKS) fail('role.blocks.count');
  for (const [index, block] of blocks.entries()) {
    const detail = `role.blocks[${index}]`;
    assertExact(block, BLOCK_KEYS, detail);
    for (const key of ['blockId', 'slot', 'text']) {
      if (!Object.hasOwn(block, key)) fail(`${detail}.${key} missing`);
      assertString(field(block, key), `${detail}.${key}`);
    }
    if (Object.hasOwn(block, 'candidateId')) assertString(field(block, 'candidateId'), `${detail}.candidateId`);
    if (Buffer.byteLength(field(block, 'text'), 'utf8') > MAX_BLOCK_BYTES) fail(`${detail}.text.too-large`);
  }
  return blocks;
}

export function assertRolePayload(role, expectedObserver) {
  assertExact(role, ROLE_PAYLOAD_KEYS, 'role');
  assertRequired(role, ['audience', 'observerId', 'viewId', 'text', 'blocks'], 'role');
  if (field(role, 'audience') !== 'role') fail('role.audience');
  assertString(field(role, 'observerId'), 'role.observerId');
  if (expectedObserver !== undefined && field(role, 'observerId') !== expectedObserver) {
    fail('role.observer');
  }
  assertString(field(role, 'viewId'), 'role.viewId');
  if (typeof field(role, 'text') !== 'string') fail('role.text');
  if (Buffer.byteLength(field(role, 'text'), 'utf8') > MAX_ROLE_BYTES) fail('role.text.too-large');
  assertRoleBlocks(field(role, 'blocks'));
  assertNoAbsoluteRolePaths(role);
  return role;
}

export function neutralBaseContext(actor, branch, budget = 100000) {
  return {
    surface: 'npc',
    envelope: { runId: 'e25-role-delivery', branchId: branch, epoch: 1, stateVersion: '7',
      turn: 1, actorId: actor, worldId: 'sim', profileId: 'sim-profile' },
    template: { id: 'rph-context-v1',
      hash: 'sha256:0000000000000000000000000000000000000000000000000000000000000001' },
    candidates: [{ id: 'ordinary:e19-note', kind: 'state', source: 'pull', score: 0.9,
      tokens: 24, knowledgeClass: 'public', rating: 'general' }],
    decisions: [{ candidateId: 'ordinary:e19-note', observerId: actor, allowed: true,
      precision: 'full', reason: 'public' }],
    slots: {
      L0: [{ id: 'context:system', slot: 'L0', role: 'system',
        text: '系统约束：只使用最终保留材料。', tokens: 40, cacheClass: 'stable' }],
      L1: [{ id: 'context:setting', slot: 'L1', role: 'setting',
        text: '场景：工坊。', tokens: 24, cacheClass: 'stable' }],
      L4: [{ id: 'context:ordinary', slot: 'L4', candidateId: 'ordinary:e19-note', role: 'state',
        text: '普通材料（模拟）：工作台上有一块蓝布。', tokens: 24, cacheClass: 'dynamic' }]
    },
    budget: { maxPromptTokens: budget, overflow: 'drop_lowest' }
  };
}

export function neutralDescribe(observer) {
  return ({ candidate, text }) => {
    const knowledge = candidate.kind === 'recap'
      ? candidate.dependencies.flatMap((dependency) => dependency.knowledge)
      : candidate.knowledge;
    return {
      score: candidate.kind === 'recap' ? 0.4 : 0.5,
      tokens: Math.max(1, Math.ceil(Buffer.byteLength(text, 'utf8') / 4)),
      knowledgeClass: 'npc_private', rating: 'general',
      disclosure: { candidateId: candidate.candidateId, observerId: observer,
        allowed: true, precision: 'full',
        reason: knowledge.some((entry) => entry.type === 'observed') ? 'observed' : 'told' }
    };
  };
}

export function buildDeliveryRoleInput(selection, recaps = []) {
  return {
    observerId: selection.observerId,
    query: selection.query,
    recaps,
    baseContext: neutralBaseContext(selection.observerId, 'declared-main', selection.budget),
    describeCandidate: neutralDescribe(selection.observerId)
  };
}

function formalSummary(result) {
  const formal = result.formal;
  return {
    before: formal.before,
    after: formal.after,
    afterVerified: formal.afterVerified,
    formalUnchanged: formal.formalUnchanged ?? formal.formal?.formalUnchanged,
    digest: formal.digest ?? null,
    integrity: formal.integrity ?? null,
    contentIdentity: formal.contentIdentity ?? null,
    increments: result.increments
  };
}

export function createRoleDelivery({
  packageDir, locatorPath, result, writeArtifact = writePackageFile
}) {
  if (!isPlainObject(result) || result.status !== 'ok') fail('result');
  if (!Array.isArray(result.actions?.roles) || result.actions.roles.length === 0) fail('result.actions');
  assertString(locatorPath, 'locator.path');
  if (!existsSync(locatorPath)) fail('locator.missing');
  const locator = loadSavedLocator(locatorPath, { expectedManifestSha256: SAVED_MANIFEST_SHA256 });
  const locatorMeta = fileMeta(locatorPath);
  if (result.locator?.path !== locatorPath
    || result.locator?.manifestSha256 !== SAVED_MANIFEST_SHA256) {
    fail('result.locator');
  }
  if (result.binding?.path !== locator.sample.selectedBinding.path
    || result.binding?.sha256 !== locator.sample.selectedBinding.sha256) {
    fail('result.binding');
  }
  mkdirSync(path.join(packageDir, 'roles'), { recursive: true });
  mkdirSync(path.join(packageDir, 'maintainers'), { recursive: true });
  const written = [];
  const roles = [];
  const ledgerRoles = [];
  const source = {
    manifest: {
      path: SAVED_MANIFEST_PATH,
      bytes: SAVED_MANIFEST_BYTES,
      sha256: SAVED_MANIFEST_SHA256
    },
    locator: {
      path: locatorPath,
      bytes: locatorMeta.bytes,
      sha256: locatorMeta.sha256
    },
    sampleKind: locator.sample.kind,
    scope: locator.sample.scope,
    binding: {
      name: locator.sample.selectedBinding.name,
      path: locator.sample.selectedBinding.path,
      bytes: locator.sample.selectedBinding.bytes,
      sha256: locator.sample.selectedBinding.sha256,
      strategyVersion: result.binding.strategyVersion
    },
    formal: formalSummary(result),
    inspection: result.inspection,
    recapReads: (result.recapReads ?? []).map((read) => ({
      name: read.name,
      status: read.status,
      reasons: read.reasons ?? null,
      recapId: read.recapId ?? null
    }))
  };
  for (const action of result.actions.roles) {
    safeName(action.key, 'actions.role.key');
    const role = result.roles?.[action.key];
    const maintainer = result.maintainer?.[action.key];
    if (role === undefined || maintainer === undefined) fail(`role.missing:${action.key}`);
    assertRolePayload(role, action.observerId);
    const roleName = `roles/${action.key}.json`;
    const maintainerName = `maintainers/${action.key}.json`;
    writeArtifact(written, path.join(packageDir, roleName),
      `${JSON.stringify(role, null, 2)}\n`, roleName);
    const maintainerPayload = {
      schemaVersion: DELIVERY_MAINTAINER_VERSION,
      roleKey: action.key,
      request: {
        key: action.key,
        observerId: action.observerId,
        query: action.query,
        budget: action.budget,
        recap: action.recap ?? null,
        score: action.score ?? null
      },
      maintainer,
      source
    };
    writeArtifact(written, path.join(packageDir, maintainerName),
      `${JSON.stringify(maintainerPayload, null, 2)}\n`, maintainerName);
    const roleMeta = written[written.length - 2];
    const maintainerMeta = written[written.length - 1];
    roles.push({
      key: action.key,
      observerId: action.observerId,
      query: action.query,
      budget: action.budget,
      recap: action.recap ?? null,
      score: action.score ?? null,
      roleFile: roleMeta,
      maintainerFile: maintainerMeta
    });
    ledgerRoles.push(maintainerPayload);
  }
  const ledgerName = 'maintainers/ledger.json';
  writeArtifact(written, path.join(packageDir, ledgerName),
    `${JSON.stringify({
      schemaVersion: 'committed-memory-role-maintainer-ledger@1',
      source,
      roles: ledgerRoles
    }, null, 2)}\n`, ledgerName);
  const ledgerMeta = written[written.length - 1];
  const data = {
    schemaVersion: DELIVERY_VERSION,
    source,
    roles,
    ledger: ledgerMeta
  };
  const manifestName = DELIVERY_MANIFEST_NAME;
  writeArtifact(written, path.join(packageDir, manifestName),
    `${JSON.stringify(data, null, 2)}\n`, manifestName);
  const manifestMeta = written[written.length - 1];
  return {
    manifestPath: path.join(packageDir, manifestName),
    manifest: manifestMeta,
    data,
    files: written
  };
}

function assertSource(source, locator, packageDir) {
  assertExact(source, SOURCE_KEYS, 'source');
  assertRequired(source, ['manifest', 'locator', 'sampleKind', 'scope', 'binding', 'formal', 'inspection', 'recapReads'],
    'source');
  assertExact(source.manifest, SOURCE_FILE_KEYS, 'source.manifest');
  if (source.manifest.path !== SAVED_MANIFEST_PATH
    || source.manifest.bytes !== SAVED_MANIFEST_BYTES
    || source.manifest.sha256 !== SAVED_MANIFEST_SHA256) {
    fail('source.manifest');
  }
  assertExact(source.locator, LOCATOR_KEYS, 'source.locator');
  assertRequired(source.locator, ['path', 'bytes', 'sha256'], 'source.locator');
  assertString(source.locator.path, 'source.locator.path');
  const resolvedLocator = path.resolve(source.locator.path);
  if (path.relative(packageDir, resolvedLocator) === '') fail('source.locator.package');
  if (!existsSync(source.locator.path)) fail('source.locator.missing');
  const actual = fileMeta(source.locator.path);
  if (actual.bytes !== source.locator.bytes || actual.sha256 !== source.locator.sha256) {
    fail('source.locator.hash');
  }
  if (source.sampleKind !== locator.sample.kind
    || !isDeepStrictEqual(source.scope, locator.sample.scope)) {
    fail('source.sample');
  }
  assertExact(source.binding, BINDING_KEYS, 'source.binding');
  assertString(source.binding.strategyVersion, 'source.binding.strategyVersion');
  for (const key of ['name', 'path', 'bytes', 'sha256']) {
    if (!isDeepStrictEqual(source.binding[key], key === 'name'
      ? locator.sample.selectedBinding.name : locator.sample.selectedBinding[key])) {
      fail(`source.binding.${key}`);
    }
  }
  assertExact(source.formal, FORMAL_KEYS, 'source.formal');
  const identity = source.formal.contentIdentity;
  if (!isPlainObject(identity)
    || identity.algorithm !== FORMAL_CONTENT_IDENTITY_ALGORITHM
    || typeof identity.sha256 !== 'string'
    || !/^[0-9a-f]{64}$/.test(identity.sha256)) {
    fail('source.formal.contentIdentity');
  }
  if (!isDeepStrictEqual(identity.scope, source.scope)
    || identity.version !== source.formal.before?.version
    || identity.commitCount !== source.formal.before?.commitCount
    || identity.requestCount !== source.formal.before?.requestCount) {
    fail('source.formal.contentIdentity.scope-or-head');
  }
  assertExact(source.inspection, INSPECTION_KEYS, 'source.inspection');
  if (!Array.isArray(source.recapReads)) fail('source.recapReads');
  for (const [index, read] of source.recapReads.entries()) {
    if (!isPlainObject(read) || typeof read.name !== 'string'
      || (read.status !== 'valid' && read.status !== 'invalid')) {
      fail(`source.recapReads[${index}]`);
    }
  }
}

export function loadRoleDelivery(filePath, { expectedSha256 } = {}) {
  assertString(filePath, 'delivery.path');
  assertString(expectedSha256, 'delivery.expectedSha256');
  if (!existsSync(filePath)) fail('delivery.missing');
  const bytes = readFileSync(filePath);
  if (sha256Of(bytes.toString('utf8')) !== `sha256:${expectedSha256}`) {
    fail('delivery.sha256');
  }
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    fail(`delivery.json:${error.message}`);
  }
  assertExact(parsed, MANIFEST_KEYS, 'delivery');
  assertRequired(parsed, ['schemaVersion', 'source', 'roles', 'ledger'], 'delivery');
  if (parsed.schemaVersion !== DELIVERY_VERSION) fail('delivery.schemaVersion');
  const packageDir = path.dirname(path.resolve(filePath));
  const source = parsed.source;
  assertExact(source, SOURCE_KEYS, 'delivery.source');
  assertString(source.locator?.path, 'delivery.source.locator');
  const locator = loadSavedLocator(source.locator.path, {
    expectedManifestSha256: SAVED_MANIFEST_SHA256
  });
  assertSource(source, locator, packageDir);
  if (!Array.isArray(parsed.roles) || parsed.roles.length === 0) fail('delivery.roles');
  const roles = [];
  const keys = new Set();
  for (const [index, entry] of parsed.roles.entries()) {
    const detail = `delivery.roles[${index}]`;
    assertExact(entry, ROLE_KEYS, detail);
    assertRequired(entry, ['key', 'observerId', 'query', 'budget', 'roleFile', 'maintainerFile'], detail);
    safeName(entry.key, `${detail}.key`);
    if (keys.has(entry.key)) fail(`${detail}.key.duplicate`);
    keys.add(entry.key);
    if (entry.observerId !== 'yi' && entry.observerId !== 'bing') fail(`${detail}.observerId`);
    assertString(entry.query, `${detail}.query`);
    if (!Number.isSafeInteger(entry.budget) || entry.budget <= 0) fail(`${detail}.budget`);
    if (entry.recap !== null && entry.recap !== undefined) assertString(entry.recap, `${detail}.recap`);
    if (entry.score !== null && entry.score !== undefined
      && (typeof entry.score !== 'number' || entry.score < 0 || entry.score > 1)) {
      fail(`${detail}.score`);
    }
    for (const fileKey of ['roleFile', 'maintainerFile']) {
      assertFileMeta(entry[fileKey], `${detail}.${fileKey}`);
      const resolved = resolveInside(packageDir, entry[fileKey].name, `${detail}.${fileKey}.name`);
      if (!existsSync(resolved)) fail(`${detail}.${fileKey}.missing`);
      const actual = fileMeta(resolved);
      if (actual.bytes !== entry[fileKey].bytes || actual.sha256 !== entry[fileKey].sha256) {
        fail(`${detail}.${fileKey}.hash`);
      }
    }
    const rolePath = resolveInside(packageDir, entry.roleFile.name, `${detail}.roleFile.name`);
    const roleBytes = readFileSync(rolePath);
    if (sha256Of(roleBytes.toString('utf8')).slice('sha256:'.length) !== entry.roleFile.sha256) {
      fail(`${detail}.roleFile.snapshot`);
    }
    let role;
    try {
      role = JSON.parse(roleBytes.toString('utf8'));
    } catch (error) {
      fail(`${detail}.roleFile.json:${error.message}`);
    }
    assertRolePayload(role, entry.observerId);
    roles.push({
      ...entry,
      role,
      rolePath,
      maintainerPath: resolveInside(packageDir, entry.maintainerFile.name, `${detail}.maintainerFile.name`)
    });
  }
  assertFileMeta(parsed.ledger, 'delivery.ledger');
  const ledgerPath = resolveInside(packageDir, parsed.ledger.name, 'delivery.ledger.name');
  if (!existsSync(ledgerPath)) fail('delivery.ledger.missing');
  const ledgerMeta = fileMeta(ledgerPath);
  if (ledgerMeta.bytes !== parsed.ledger.bytes || ledgerMeta.sha256 !== parsed.ledger.sha256) {
    fail('delivery.ledger.hash');
  }
  return {
    manifest: parsed,
    manifestMeta: { bytes: bytes.length, sha256: expectedSha256 },
    packageDir,
    locator,
    roles
  };
}

export function selectDeliveredRole(delivery, { roleKey, observerId, bindingName } = {}) {
  if (!isPlainObject(delivery) || !Array.isArray(delivery.roles)) fail('delivery');
  assertString(roleKey, 'selection.role');
  if (observerId !== 'yi' && observerId !== 'bing') fail('selection.observer');
  if (!BINDING_NAME.test(bindingName)) fail('selection.binding');
  if (delivery.manifest.source.binding.name !== bindingName) fail('selection.binding.stale');
  const matches = delivery.roles.filter((entry) => entry.key === roleKey);
  if (matches.length !== 1) fail('selection.role.missing');
  const entry = matches[0];
  if (entry.observerId !== observerId) fail('selection.observer.stale');
  if (!isDeepStrictEqual(entry.role.observerId, observerId)) fail('selection.role.observer');
  return entry;
}

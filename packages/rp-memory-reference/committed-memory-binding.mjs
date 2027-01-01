/**
 * rp-memory-reference / committed-memory-binding：
 * 显式记忆调用配置的版本化纯数据声明、保存/加载与真实 E19 session 绑定。
 *
 * 只保存已有显式参数；不保存原文/角色材料/recap 正文/store/reader/handle/
 * generateText/describeCandidate/路径或可执行字段。
 *
 * 结构/纯度校验先于属性读取、克隆与序列化：拒绝未知字段、accessor、Proxy、
 * 函数、非有限数、稀疏数组与 toJSON，避免静默删值/改值或执行调用方代码。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { types as utilTypes } from 'node:util';

import {
  isNonEmptyString,
  isPlainObject,
  sha256Of
} from './source-index.mjs';
import { readCommittedSources } from './committed-source-adapter.mjs';
import { buildCommittedMemoryHandoff } from './committed-memory-handoff.mjs';
import { createCommittedMemorySession } from './committed-memory-session.mjs';

export const MEMORY_BINDING_SCHEMA_VERSION = 'committed-memory-binding@1';
export const MEMORY_BINDING_KIND = 'explicit-memory-binding';

const TOP_KEYS = new Set([
  'schemaVersion', 'kind', 'scope', 'declared', 'strategyVersion',
  'recapObserverId', 'selections', 'relations'
]);
const SCOPE_KEYS = new Set(['instanceId', 'packageId', 'packageDigest']);
const DECLARED_KEYS = new Set(['branchId', 'policyVersion']);
const SELECTION_KEYS = new Set(['sourceId', 'requestId']);
const RELATION_KEYS = new Set(['observations', 'tellings', 'beliefs']);
const REF_KEYS = new Set(['instanceId', 'branchId', 'sourceId', 'revision']);
const OBSERVATION_KEYS = new Set(['observationId', 'observerId', 'sourceRef', 'clock']);
const TELLING_KEYS = new Set([
  'tellingId', 'tellerId', 'recipientId', 'statementSourceRef', 'aboutSourceRef', 'clock'
]);
const BELIEF_KEYS = new Set([
  'beliefId', 'holderId', 'objectSourceRef', 'basis', 'evidenceSourceRefs', 'confidence', 'clock'
]);
const BELIEF_BASES = new Set(['observation', 'told', 'inference']);
const CREATE_KEYS = new Set([
  'store', 'scope', 'declared', 'selections', 'relations',
  'strategyVersion', 'recapObserverId'
]);
const OPEN_KEYS = new Set(['store', 'generateText']);

export class CommittedMemoryBindingError extends Error {
  constructor(code, detail = '', cause) {
    super(detail ? `${code}:${detail}` : code, cause === undefined ? undefined : { cause });
    this.name = 'CommittedMemoryBindingError';
    this.code = code;
    this.detail = detail;
    if (cause !== undefined) this.cause = cause;
  }
}

function fail(code, detail = '', cause) {
  throw new CommittedMemoryBindingError(code, detail, cause);
}

function invalid(detail) {
  fail('committed_memory_binding_invalid', detail);
}

function field(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor === undefined ? undefined : descriptor.value;
}

/**
 * 纯对象外壳：拒绝 Proxy、非 plain 原型、symbol 键、accessor 与非可枚举字段。
 * 必须在任何属性读取/克隆之前调用。
 */
function assertDataObject(value, detail) {
  if (utilTypes.isProxy(value)) invalid(`${detail}.proxy`);
  if (!isPlainObject(value)) invalid(detail);
  if (Object.getOwnPropertySymbols(value).length !== 0) invalid(`${detail}.symbol`);
  for (const key of Object.getOwnPropertyNames(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      invalid(`${detail}.${key}.accessor`);
    }
    if (descriptor.enumerable !== true) invalid(`${detail}.${key}.non-enumerable`);
  }
}

/** 稠密普通数组：拒绝 Proxy、子类原型、稀疏、额外字段、symbol 键与 accessor。 */
function assertDataArray(value, detail) {
  if (utilTypes.isProxy(value)) invalid(`${detail}.proxy`);
  if (!Array.isArray(value)) invalid(detail);
  if (Object.getPrototypeOf(value) !== Array.prototype) invalid(`${detail}.prototype`);
  if (Object.getOwnPropertySymbols(value).length !== 0) invalid(`${detail}.symbol`);
  const indices = [];
  for (const name of Object.getOwnPropertyNames(value)) {
    if (name === 'length') continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      invalid(`${detail}.${name}.accessor`);
    }
    if (descriptor.enumerable !== true) invalid(`${detail}.${name}.non-enumerable`);
    indices.push(name);
  }
  if (indices.length !== value.length) invalid(`${detail}.sparse`);
  for (let index = 0; index < indices.length; index += 1) {
    if (indices[index] !== String(index)) invalid(`${detail}.${indices[index]}.index`);
  }
}

function assertExactObject(value, allowed, detail) {
  assertDataObject(value, detail);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!allowed.has(key)) invalid(`${detail}.${key}`);
  }
}

function assertString(value, detail, required = true) {
  if (value === undefined) {
    if (required) invalid(detail);
    return;
  }
  if (!isNonEmptyString(value)) invalid(detail);
}

function assertStringField(object, key, detail, required = true) {
  const value = field(object, key);
  if (value === undefined && !required) return;
  assertString(value, detail, required);
}

function assertClock(value, detail) {
  if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0)) invalid(detail);
}

function assertConfidence(value, detail) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Object.is(value, -0)
    || value < 0 || value > 1) {
    invalid(detail);
  }
}

function assertScope(scope) {
  assertExactObject(scope, SCOPE_KEYS, 'scope');
  for (const key of SCOPE_KEYS) assertStringField(scope, key, `scope.${key}`);
}

function assertDeclared(declared) {
  assertExactObject(declared, DECLARED_KEYS, 'declared');
  for (const key of DECLARED_KEYS) assertStringField(declared, key, `declared.${key}`);
}

function assertSelections(selections) {
  assertDataArray(selections, 'selections');
  const sourceIds = new Set();
  const requestIds = new Set();
  for (const [index, selection] of selections.entries()) {
    const detail = `selections[${index}]`;
    assertExactObject(selection, SELECTION_KEYS, detail);
    assertStringField(selection, 'sourceId', `${detail}.sourceId`);
    assertStringField(selection, 'requestId', `${detail}.requestId`);
    const sourceId = field(selection, 'sourceId');
    const requestId = field(selection, 'requestId');
    if (sourceIds.has(sourceId)) invalid(`selections.duplicate-source:${sourceId}`);
    if (requestIds.has(requestId)) invalid(`selections.duplicate-request:${requestId}`);
    sourceIds.add(sourceId);
    requestIds.add(requestId);
  }
}

function assertRef(raw, detail) {
  assertExactObject(raw, REF_KEYS, detail);
  assertStringField(raw, 'sourceId', `${detail}.sourceId`);
  assertStringField(raw, 'revision', `${detail}.revision`);
  for (const key of ['instanceId', 'branchId']) {
    if (Object.hasOwn(raw, key)) assertStringField(raw, key, `${detail}.${key}`);
  }
}

function assertRelationId(raw, key, detail, seen) {
  assertStringField(raw, key, `${detail}.${key}`);
  const id = field(raw, key);
  if (seen.has(id)) invalid(`relations.duplicate:${id}`);
  seen.add(id);
}

function assertObservation(raw, index, seen) {
  const detail = `relations.observations[${index}]`;
  assertExactObject(raw, OBSERVATION_KEYS, detail);
  assertRelationId(raw, 'observationId', detail, seen);
  assertStringField(raw, 'observerId', `${detail}.observerId`);
  assertRef(field(raw, 'sourceRef'), `${detail}.sourceRef`);
  assertClock(field(raw, 'clock'), `${detail}.clock`);
}

function assertTelling(raw, index, seen) {
  const detail = `relations.tellings[${index}]`;
  assertExactObject(raw, TELLING_KEYS, detail);
  assertRelationId(raw, 'tellingId', detail, seen);
  assertStringField(raw, 'tellerId', `${detail}.tellerId`);
  assertStringField(raw, 'recipientId', `${detail}.recipientId`);
  if (field(raw, 'tellerId') === field(raw, 'recipientId')) invalid(`${detail}.self-telling`);
  assertRef(field(raw, 'statementSourceRef'), `${detail}.statementSourceRef`);
  if (Object.hasOwn(raw, 'aboutSourceRef')) {
    assertRef(field(raw, 'aboutSourceRef'), `${detail}.aboutSourceRef`);
  }
  assertClock(field(raw, 'clock'), `${detail}.clock`);
}

function assertBelief(raw, index, seen) {
  const detail = `relations.beliefs[${index}]`;
  assertExactObject(raw, BELIEF_KEYS, detail);
  assertRelationId(raw, 'beliefId', detail, seen);
  assertStringField(raw, 'holderId', `${detail}.holderId`);
  const basis = field(raw, 'basis');
  if (!BELIEF_BASES.has(basis)) invalid(`${detail}.basis`);
  assertClock(field(raw, 'clock'), `${detail}.clock`);
  if (Object.hasOwn(raw, 'confidence')) {
    assertConfidence(field(raw, 'confidence'), `${detail}.confidence`);
  }
  assertRef(field(raw, 'objectSourceRef'), `${detail}.objectSourceRef`);
  const evidence = field(raw, 'evidenceSourceRefs');
  assertDataArray(evidence, `${detail}.evidenceSourceRefs`);
  if (evidence.length === 0) invalid(`${detail}.evidenceSourceRefs`);
  for (const [refIndex, ref] of evidence.entries()) {
    assertRef(ref, `${detail}.evidenceSourceRefs[${refIndex}]`);
  }
}

function assertRelations(relations) {
  assertExactObject(relations, RELATION_KEYS, 'relations');
  const seen = new Set();
  for (const key of RELATION_KEYS) {
    if (!Object.hasOwn(relations, key)) invalid(`relations.${key}`);
    const list = field(relations, key);
    assertDataArray(list, `relations.${key}`);
    const assertEntry = key === 'observations'
      ? assertObservation
      : key === 'tellings' ? assertTelling : assertBelief;
    for (const [index, entry] of list.entries()) assertEntry(entry, index, seen);
  }
}

export function assertMemoryBinding(binding) {
  assertExactObject(binding, TOP_KEYS, 'binding');
  const schemaVersion = field(binding, 'schemaVersion');
  if (schemaVersion !== MEMORY_BINDING_SCHEMA_VERSION) {
    fail('committed_memory_binding_unsupported_version', String(schemaVersion));
  }
  if (field(binding, 'kind') !== MEMORY_BINDING_KIND) invalid('binding.kind');
  assertScope(field(binding, 'scope'));
  assertDeclared(field(binding, 'declared'));
  assertStringField(binding, 'strategyVersion', 'binding.strategyVersion');
  assertStringField(binding, 'recapObserverId', 'binding.recapObserverId');
  assertSelections(field(binding, 'selections'));
  assertRelations(field(binding, 'relations'));
  return binding;
}

/** 只复制已校验的 JSON 值；读取自有数据属性，不触发 accessor/toJSON。 */
function cloneJson(value) {
  if (Array.isArray(value)) {
    const out = [];
    for (let index = 0; index < value.length; index += 1) {
      out.push(cloneJson(value[index]));
    }
    return out;
  }
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const key of Object.getOwnPropertyNames(value)) {
      out[key] = cloneJson(field(value, key));
    }
    return out;
  }
  return value;
}

function toJsonReady(value) {
  if (Array.isArray(value)) return value.map((entry) => toJsonReady(entry));
  if (value !== null && typeof value === 'object') {
    const out = Object.create(null);
    for (const key of Object.getOwnPropertyNames(value)) {
      out[key] = toJsonReady(field(value, key));
    }
    return out;
  }
  return value;
}

export function createMemoryBinding(input) {
  assertExactObject(input, CREATE_KEYS, 'input');
  for (const key of CREATE_KEYS) {
    if (!Object.hasOwn(input, key)) invalid(`input.${key} missing`);
  }
  const store = field(input, 'store');
  if (store === null || typeof store !== 'object'
    || typeof store.snapshot !== 'function'
    || typeof store.findCompleted !== 'function') {
    invalid('store');
  }
  assertScope(field(input, 'scope'));
  assertDeclared(field(input, 'declared'));
  assertSelections(field(input, 'selections'));
  assertRelations(field(input, 'relations'));
  assertStringField(input, 'strategyVersion', 'input.strategyVersion');
  assertStringField(input, 'recapObserverId', 'input.recapObserverId');

  const binding = {
    schemaVersion: MEMORY_BINDING_SCHEMA_VERSION,
    kind: MEMORY_BINDING_KIND,
    scope: cloneJson(field(input, 'scope')),
    declared: cloneJson(field(input, 'declared')),
    strategyVersion: field(input, 'strategyVersion'),
    recapObserverId: field(input, 'recapObserverId'),
    selections: cloneJson(field(input, 'selections')),
    relations: cloneJson(field(input, 'relations'))
  };
  assertMemoryBinding(binding);

  // 复用 E14/E16 对正式 store 当前来源做校验；不复制其解析。
  const projection = readCommittedSources(store, {
    ...binding.scope,
    branchId: binding.declared.branchId,
    policyVersion: binding.declared.policyVersion,
    sourceMode: 'committed-turn-text',
    selections: binding.selections
  });
  buildCommittedMemoryHandoff({
    sourceProjection: projection,
    relations: binding.relations
  });
  return cloneJson(binding);
}

export function serializeMemoryBinding(binding) {
  assertMemoryBinding(binding);
  const text = `${JSON.stringify(toJsonReady(binding), null, 2)}\n`;
  // 防止任何静默丢值/改值：解析回来必须与写入文本一致。
  if (`${JSON.stringify(JSON.parse(text), null, 2)}\n` !== text) {
    invalid('binding.serialize-roundtrip');
  }
  return text;
}

export function parseMemoryBinding(text) {
  if (typeof text !== 'string') invalid('text');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    fail('committed_memory_binding_invalid_json', 'json', error);
  }
  assertMemoryBinding(parsed);
  return cloneJson(parsed);
}

export function saveMemoryBinding(filePath, binding) {
  if (!isNonEmptyString(filePath)) invalid('filePath');
  assertMemoryBinding(binding);
  if (existsSync(filePath)) fail('committed_memory_binding_exists', filePath);
  const text = serializeMemoryBinding(binding);
  try {
    writeFileSync(filePath, text, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error?.code === 'EEXIST' || error?.code === 'EISDIR') {
      fail('committed_memory_binding_exists', filePath, error);
    }
    fail('committed_memory_binding_io', String(error?.code ?? error?.message ?? 'error'), error);
  }
  return {
    filePath,
    bytes: Buffer.byteLength(text, 'utf8'),
    sha256: sha256Of(text),
    schemaVersion: MEMORY_BINDING_SCHEMA_VERSION
  };
}

export function loadMemoryBinding(filePath) {
  if (!isNonEmptyString(filePath)) invalid('filePath');
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') fail('committed_memory_binding_missing', filePath, error);
    fail('committed_memory_binding_io', String(error?.code ?? error?.message ?? 'error'), error);
  }
  return parseMemoryBinding(text);
}

export function openMemoryBinding(binding, options) {
  assertMemoryBinding(binding);
  assertExactObject(options, OPEN_KEYS, 'options');
  for (const key of OPEN_KEYS) {
    if (!Object.hasOwn(options, key)) invalid(`options.${key} missing`);
  }
  const store = field(options, 'store');
  const generateText = field(options, 'generateText');
  if (typeof generateText !== 'function') invalid('options.generateText');
  const session = createCommittedMemorySession({
    store,
    ...cloneJson(binding.scope),
    branchId: binding.declared.branchId,
    policyVersion: binding.declared.policyVersion,
    selections: cloneJson(binding.selections),
    relations: cloneJson(binding.relations),
    recapObserverId: binding.recapObserverId,
    strategyVersion: binding.strategyVersion,
    generateText
  });
  return { binding: cloneJson(binding), session };
}

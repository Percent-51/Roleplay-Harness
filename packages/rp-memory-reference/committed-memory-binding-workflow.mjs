/**
 * rp-memory-reference / committed-memory-binding-workflow：
 * 已加载绑定的显式候选编辑、两角色真实预览与同一 E19 session 的明确 apply。
 *
 * 只组合 E14/E16/E19/E20；不新建关系/权限/数据库/队列/UI，不拥有 store。
 */

import { isDeepStrictEqual, types as utilTypes } from 'node:util';

import { isNonEmptyString, isPlainObject } from './source-index.mjs';
import {
  assertMemoryBinding,
  createMemoryBinding,
  openMemoryBinding
} from './committed-memory-binding.mjs';

export const MEMORY_BINDING_WORKFLOW_VERSION = 'committed-memory-binding-workflow@1';
export const MEMORY_BINDING_CANDIDATE_VERSION = 'committed-memory-binding-candidate@1';

const WORKFLOW_KEYS = new Set(['binding', 'store', 'generateText']);
const EDIT_KEYS = new Set(['selections', 'relations', 'strategyVersion']);
const CANDIDATE_KEYS = new Set(['schemaVersion', 'binding', 'changed']);
const CHANGED_KEYS = new Set(['selections', 'relations', 'strategyVersion']);
const PREVIEW_KEYS = new Set(['roles']);
const ROLE_KEYS = new Set([
  'key', 'observerId', 'query', 'recaps', 'baseContext', 'describeCandidate', 'limit'
]);

export class CommittedMemoryBindingWorkflowError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'CommittedMemoryBindingWorkflowError';
    this.code = code;
    this.detail = detail;
  }
}

function fail(code, detail = '') {
  throw new CommittedMemoryBindingWorkflowError(code, detail);
}

function invalid(detail) {
  fail('committed_memory_workflow_invalid', detail);
}

function assertExactObject(value, allowed, detail) {
  if (utilTypes.isProxy(value)) invalid(`${detail}.proxy`);
  if (!isPlainObject(value)) invalid(detail);
  if (Object.getOwnPropertySymbols(value).length !== 0) invalid(`${detail}.symbol`);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!allowed.has(key)) invalid(`${detail}.${key}`);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) {
      invalid(`${detail}.${key}.accessor`);
    }
    if (descriptor.enumerable !== true) invalid(`${detail}.${key}.non-enumerable`);
  }
}

function field(value, key) {
  if (value === null || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor === undefined ? undefined : descriptor.value;
}

function assertRequired(value, keys, detail) {
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) invalid(`${detail}.${key} missing`);
  }
}

function clone(value) {
  return structuredClone(value);
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.getOwnPropertyNames(value)) deepFreeze(field(value, key));
  }
  return value;
}

function assertStore(store) {
  if (store === null || typeof store !== 'object'
    || typeof store.snapshot !== 'function'
    || typeof store.findCompleted !== 'function') {
    invalid('store');
  }
}

function assertCandidateShape(candidate) {
  assertExactObject(candidate, CANDIDATE_KEYS, 'candidate');
  assertRequired(candidate, ['schemaVersion', 'binding', 'changed'], 'candidate');
  if (field(candidate, 'schemaVersion') !== MEMORY_BINDING_CANDIDATE_VERSION) {
    fail('committed_memory_workflow_candidate_mismatch', 'schemaVersion');
  }
  assertMemoryBinding(field(candidate, 'binding'));
  const changed = field(candidate, 'changed');
  assertExactObject(changed, CHANGED_KEYS, 'candidate.changed');
  assertRequired(changed, ['selections', 'relations', 'strategyVersion'], 'candidate.changed');
  for (const key of CHANGED_KEYS) {
    if (typeof field(changed, key) !== 'boolean') invalid(`candidate.changed.${key}`);
  }
}

function assertRole(role, index, seen) {
  const detail = `roles[${index}]`;
  assertExactObject(role, ROLE_KEYS, detail);
  assertRequired(role,
    ['key', 'observerId', 'query', 'recaps', 'baseContext', 'describeCandidate'], detail);
  for (const key of ['key', 'observerId', 'query']) {
    if (!isNonEmptyString(field(role, key))) invalid(`${detail}.${key}`);
  }
  const key = field(role, 'key');
  if (seen.has(key)) invalid(`roles.duplicate:${key}`);
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    invalid(`roles.reserved:${key}`);
  }
  seen.add(key);
  if (!Array.isArray(field(role, 'recaps'))) invalid(`${detail}.recaps`);
  if (!isPlainObject(field(role, 'baseContext'))) invalid(`${detail}.baseContext`);
  if (typeof field(role, 'describeCandidate') !== 'function') invalid(`${detail}.describeCandidate`);
  if (Object.hasOwn(role, 'limit')) {
    const limit = field(role, 'limit');
    if (limit !== undefined && typeof limit !== 'number') invalid(`${detail}.limit`);
  }
}

export function createBindingWorkflow(input) {
  assertExactObject(input, WORKFLOW_KEYS, 'input');
  for (const key of WORKFLOW_KEYS) {
    if (!Object.hasOwn(input, key)) invalid(`input.${key} missing`);
  }
  const store = field(input, 'store');
  const generateText = field(input, 'generateText');
  assertStore(store);
  if (typeof generateText !== 'function') invalid('generateText');

  const opened = openMemoryBinding(field(input, 'binding'), { store, generateText });
  let activeBinding = opened.binding;
  const session = opened.session;
  // 只暴露查询/生成/读回/检查，不暴露 refresh；apply 是唯一刷新入口。
  const sessionApi = Object.freeze({
    queryRole: (queryInput) => session.queryRole(queryInput),
    generateRecap: (job) => session.generateRecap(job),
    readRecap: (filePath) => session.readRecap(filePath),
    inspect: () => session.inspect()
  });

  function read() {
    return { binding: clone(activeBinding), session: session.inspect() };
  }

  function prepareCandidate(edit) {
    assertExactObject(edit, EDIT_KEYS, 'edit');
    if (Object.getOwnPropertyNames(edit).length === 0) invalid('edit.empty');
    const selections = Object.hasOwn(edit, 'selections')
      ? field(edit, 'selections')
      : activeBinding.selections;
    const relations = Object.hasOwn(edit, 'relations')
      ? field(edit, 'relations')
      : activeBinding.relations;
    const strategyVersion = Object.hasOwn(edit, 'strategyVersion')
      ? field(edit, 'strategyVersion')
      : activeBinding.strategyVersion;
    const binding = createMemoryBinding({
      store,
      scope: activeBinding.scope,
      declared: activeBinding.declared,
      selections,
      relations,
      strategyVersion,
      recapObserverId: activeBinding.recapObserverId
    });
    const changed = {
      selections: !isDeepStrictEqual(binding.selections, activeBinding.selections),
      relations: !isDeepStrictEqual(binding.relations, activeBinding.relations),
      strategyVersion: binding.strategyVersion !== activeBinding.strategyVersion
    };
    return deepFreeze({
      schemaVersion: MEMORY_BINDING_CANDIDATE_VERSION,
      binding,
      changed
    });
  }

  function assertCandidateFixed(candidate) {
    assertCandidateShape(candidate);
    const binding = field(candidate, 'binding');
    if (!isDeepStrictEqual(binding.scope, activeBinding.scope)
      || !isDeepStrictEqual(binding.declared, activeBinding.declared)
      || binding.recapObserverId !== activeBinding.recapObserverId) {
      fail('committed_memory_workflow_candidate_mismatch', 'fixed-identity');
    }
    return binding;
  }

  function preview(candidate, previewInput) {
    const binding = assertCandidateFixed(candidate);
    assertExactObject(previewInput, PREVIEW_KEYS, 'preview');
    assertRequired(previewInput, ['roles'], 'preview');
    const roles = field(previewInput, 'roles');
    if (!Array.isArray(roles) || roles.length === 0) invalid('preview.roles');
    const seen = new Set();
    for (const [index, role] of roles.entries()) assertRole(role, index, seen);

    let generationCalls = 0;
    const previewSession = openMemoryBinding(binding, {
      store,
      generateText: () => {
        generationCalls += 1;
        fail('committed_memory_workflow_preview_generate', 'generateText');
      }
    }).session;

    const roleMaterials = {};
    const maintainerRoles = {};
    for (const role of roles) {
      const key = field(role, 'key');
      const queryInput = {
        observerId: field(role, 'observerId'),
        query: field(role, 'query'),
        recaps: clone(field(role, 'recaps')),
        baseContext: clone(field(role, 'baseContext')),
        describeCandidate: field(role, 'describeCandidate')
      };
      if (Object.hasOwn(role, 'limit') && field(role, 'limit') !== undefined) {
        queryInput.limit = field(role, 'limit');
      }
      const result = previewSession.queryRole(queryInput);
      roleMaterials[key] = result.role;
      maintainerRoles[key] = result.maintainer;
    }
    if (generationCalls !== 0) fail('committed_memory_workflow_preview_generate', String(generationCalls));
    const inspected = previewSession.inspect();
    const candidateSummary = {
      branchId: binding.declared.branchId,
      recapObserverId: binding.recapObserverId,
      strategyVersion: binding.strategyVersion,
      selections: clone(binding.selections),
      sourceIds: inspected.sourceIds,
      sourceCount: inspected.sourceCount
    };
    return clone({
      candidate: candidateSummary,
      roleMaterials,
      maintainer: {
        candidate: candidateSummary,
        roles: maintainerRoles,
        note: 'maintainer-only; role 材料与来源/选材诊断分开'
      }
    });
  }

  function apply(candidate) {
    const binding = assertCandidateFixed(candidate);
    // 明确 apply 前重新按当前正式 store 校验；失败在 refresh 之前抛出。
    const revalidated = createMemoryBinding({
      store,
      scope: binding.scope,
      declared: binding.declared,
      selections: binding.selections,
      relations: binding.relations,
      strategyVersion: binding.strategyVersion,
      recapObserverId: binding.recapObserverId
    });
    const refresh = session.refresh({
      selections: revalidated.selections,
      relations: revalidated.relations,
      branchId: activeBinding.declared.branchId,
      policyVersion: activeBinding.declared.policyVersion,
      strategyVersion: revalidated.strategyVersion
    });
    activeBinding = revalidated;
    return {
      binding: clone(activeBinding),
      refresh,
      session: session.inspect()
    };
  }

  return Object.freeze({
    version: MEMORY_BINDING_WORKFLOW_VERSION,
    session: sessionApi,
    read,
    prepareCandidate,
    preview,
    apply
  });
}

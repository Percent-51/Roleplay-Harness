/**
 * rp-memory-reference / index：平台中立的只读记忆检索门面。
 *
 * 用法：
 *   const reader = createMemoryReader({ instanceId, branchId, policyVersion, sources, relations });
 *   const handle = reader.bindObserver('yi');
 *   reader.search(handle, { query: '铜钥匙' });
 *   reader.read(handle, { sourceRef: { sourceId: 'e17', revision: 'rev-e17-1' } });
 *
 * 约束见 contract.md：只读、不制造事实、不装配 prompt、不调用模型。
 */

import {
  MemoryReferenceError,
  buildSnapshot,
  fail,
  isNonEmptyString,
  isPlainObject,
  normalizeSourceRef,
  resolveReference
} from './source-index.mjs';
import {
  buildAccessIndex,
  candidatesAuthorized,
  isRegisteredObserver,
  maintainerOverview,
  readAuthorized,
  searchAuthorized,
  unavailableRead,
  viewIdOf
} from './observer-view.mjs';

export { MemoryReferenceError };
export { MEMORY_SCHEMA_VERSION } from './source-index.mjs';

const HANDLE_KEYS = new Set([
  'handleId', 'observerId', 'instanceId', 'branchId', 'policyVersion', 'scopeHash'
]);
const SEARCH_KEYS = new Set(['query', 'limit']);
const READ_KEYS = new Set(['sourceRef']);

function copyOutput(value) {
  return structuredClone(value);
}

function assertOptions(value, allowed, detail) {
  if (!isPlainObject(value)) fail('memory_input_invalid', detail);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail('memory_input_invalid', `${detail}.${key}`);
  }
}

function scopeViewOf(identity, scopeHash, sourceCount, relationCount) {
  return {
    instanceId: identity.instanceId,
    branchId: identity.branchId,
    policyVersion: identity.policyVersion,
    scopeHash,
    sourceCount,
    relationCount
  };
}

function handleIdOf(viewId, observerId) {
  return `mem-handle:${viewId.slice('sha256:'.length, 'sha256:'.length + 16)}:${observerId}`;
}

/**
 * 创建一个只读 reader。构造期完成全部校验；失败抛 `MemoryReferenceError`。
 * 同输入得到同 scopeHash、同查询结果。
 */
export function createMemoryReader(input) {
  const snapshot = buildSnapshot(input);
  const access = buildAccessIndex(snapshot.relations);
  snapshot.access = access;

  const relationCount = snapshot.relations.observations.length
    + snapshot.relations.tellings.length
    + snapshot.relations.beliefs.length;
  const scope = Object.freeze(
    scopeViewOf(snapshot.identity, snapshot.scopeHash, snapshot.sources.length, relationCount)
  );

  function viewIdFor(observerId) {
    return viewIdOf({ snapshot, observerId, byObserver: access.get(observerId) });
  }

  function assertHandle(handle) {
    if (!isPlainObject(handle)) fail('memory_input_invalid', 'handle');
    for (const key of Object.keys(handle)) {
      if (!HANDLE_KEYS.has(key)) fail('memory_input_invalid', `handle.${key}`);
    }
    for (const key of ['handleId', 'observerId', 'instanceId', 'branchId', 'policyVersion', 'scopeHash']) {
      if (!isNonEmptyString(handle[key])) fail('memory_input_invalid', `handle.${key}`);
    }
    if (handle.instanceId !== snapshot.identity.instanceId) {
      fail('memory_handle_scope_mismatch', 'instanceId');
    }
    if (handle.branchId !== snapshot.identity.branchId) {
      fail('memory_handle_scope_mismatch', 'branchId');
    }
    if (handle.policyVersion !== snapshot.identity.policyVersion) {
      fail('memory_handle_scope_mismatch', 'policyVersion');
    }
    if (handle.scopeHash !== snapshot.scopeHash) {
      fail('memory_handle_scope_mismatch', 'scopeHash');
    }
    if (!isRegisteredObserver(access, handle.observerId)) {
      fail('memory_observer_unknown', handle.observerId);
    }
    if (handle.handleId !== handleIdOf(viewIdFor(handle.observerId), handle.observerId)) {
      fail('memory_handle_scope_mismatch', 'handleId');
    }
    return handle.observerId;
  }

  function bindObserver(observerId) {
    if (!isNonEmptyString(observerId) || observerId.trim().length === 0) {
      fail('memory_input_invalid', 'observerId');
    }
    if (!isRegisteredObserver(access, observerId)) {
      fail('memory_observer_unknown', observerId);
    }
    return Object.freeze({
      handleId: handleIdOf(viewIdFor(observerId), observerId),
      observerId,
      instanceId: snapshot.identity.instanceId,
      branchId: snapshot.identity.branchId,
      policyVersion: snapshot.identity.policyVersion,
      scopeHash: snapshot.scopeHash
    });
  }

  function viewId(handle) {
    return viewIdFor(assertHandle(handle));
  }

  function search(handle, options) {
    const observerId = assertHandle(handle);
    assertOptions(options, SEARCH_KEYS, 'search');
    const result = searchAuthorized({
      snapshot,
      observerId,
      viewId: viewIdFor(observerId),
      byObserver: access.get(observerId),
      query: options.query,
      limit: options.limit
    });
    return copyOutput(result);
  }

  function read(handle, options) {
    const observerId = assertHandle(handle);
    assertOptions(options, READ_KEYS, 'read');
    if (options.sourceRef === undefined) fail('memory_input_invalid', 'sourceRef');

    // R1：先 shape/自身 scope，再判断观察者资格；只有有权时才看修订。
    const ref = normalizeSourceRef(options.sourceRef, snapshot.identity);
    const byObserver = access.get(observerId);
    const currentViewId = viewIdFor(observerId);
    if (!byObserver.has(ref.sourceId)) {
      return copyOutput(unavailableRead({ observerId, viewId: currentViewId }));
    }

    const resolved = resolveReference(ref, snapshot.identity, snapshot.sourcesById);
    if (resolved === null) {
      return copyOutput(unavailableRead({ observerId, viewId: currentViewId }));
    }
    const entry = byObserver.get(resolved.source.sourceId);
    if (entry === undefined) {
      return copyOutput(unavailableRead({ observerId, viewId: currentViewId }));
    }
    return copyOutput(readAuthorized({
      snapshot,
      observerId,
      viewId: currentViewId,
      source: resolved.source,
      accessEntry: entry
    }));
  }

  function candidates(handle, options) {
    const observerId = assertHandle(handle);
    assertOptions(options, SEARCH_KEYS, 'candidates');
    const result = candidatesAuthorized({
      snapshot,
      observerId,
      viewId: viewIdFor(observerId),
      byObserver: access.get(observerId),
      query: options.query,
      limit: options.limit
    });
    return copyOutput(result);
  }

  function overview() {
    return copyOutput(maintainerOverview({ snapshot }));
  }

  const reader = {
    bindObserver,
    viewId,
    search,
    read,
    candidates,
    overview
  };
  Object.defineProperty(reader, 'scope', {
    enumerable: true,
    get() {
      return copyOutput(scope);
    }
  });
  return Object.freeze(reader);
}

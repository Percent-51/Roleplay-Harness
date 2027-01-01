import { isDeepStrictEqual } from 'node:util';
import { memoryV2Error, memoryV2ScopeKey, memoryV2SourceKey } from './scope.mjs';

const fields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const fail = message => memoryV2Error('MEMORY_V2_CONTROL_RECORD', message);
const revision = value => Number.isSafeInteger(value) && value >= 0;
const sourceScope = ref => Object.fromEntries(fields.map(key => [key, ref?.[key]]));
function globalRecord(value) {
  if (value === null) return { enabled: false, revision: 0 };
  if (!value || Object.keys(value).sort().join(',') !== 'enabled,revision'
    || typeof value.enabled !== 'boolean' || !revision(value.revision) || value.revision < 1) throw fail('全局记忆控制记录无效');
  return structuredClone(value);
}
function sessionRecord(value) {
  if (value === null) return { enabled: false, revision: 0, blocked: [], clearedThrough: [] };
  if (!value || Object.keys(value).sort().join(',') !== 'blocked,clearedThrough,enabled,revision'
    || typeof value.enabled !== 'boolean' || !revision(value.revision) || value.revision < 1
    || !Array.isArray(value.blocked) || value.blocked.some(id => typeof id !== 'string' || !id.trim())
    || new Set(value.blocked).size !== value.blocked.length || !Array.isArray(value.clearedThrough)) throw fail('会话记忆控制记录无效');
  const ids = new Set();
  for (const row of value.clearedThrough) {
    if (!row || Object.keys(row).sort().join(',') !== 'revision,sourceId' || typeof row.sourceId !== 'string'
      || !row.sourceId.trim() || !Number.isSafeInteger(row.revision) || row.revision < 0 || ids.has(row.sourceId)) throw fail('清空原话的修订记录无效');
    ids.add(row.sourceId);
  }
  return structuredClone(value);
}
export function assertMemoryV2CurrentSources(scope, items) {
  const key = memoryV2ScopeKey(scope), ids = new Set();
  if (!Array.isArray(items)) throw memoryV2Error('MEMORY_V2_SOURCE', '需要完整当前来源数组');
  for (const item of items) {
    memoryV2SourceKey(item?.ref);
    if (memoryV2ScopeKey(sourceScope(item.ref)) !== key || item.active !== true || item.audience !== 'public-narrative'
      || typeof item.text !== 'string' || !item.text.trim() || typeof item.kind !== 'string' || !item.kind
      || typeof item.speaker !== 'string' || !item.speaker || !item.provenance || typeof item.provenance !== 'object'
      || Array.isArray(item.provenance) || !Number.isSafeInteger(item.order) || item.order < 0 || ids.has(item.ref.sourceId)) {
      throw memoryV2Error('MEMORY_V2_SOURCE', '来源必须是本范围完整有效公开原话，同ID只保当前修订');
    }
    ids.add(item.ref.sourceId);
  }
  return items;
}

/** Bind trusted host persistence; callers cannot supply another scope per action. */
export function createMemoryV2Control({ scope, readGlobal, writeGlobal, readSession, writeSession, readSnapshot, executeClearLease, coordinate } = {}) {
  const key = memoryV2ScopeKey(scope), identity = Object.freeze({ ...scope }), workspace = Object.freeze({ workspaceId: scope.workspaceId });
  if ([readGlobal, writeGlobal, readSession, writeSession, coordinate].some(fn => typeof fn !== 'function')) {
    throw memoryV2Error('MEMORY_V2_CONTROL_BINDING', '需要原宿主持久读取、两级原子写入及共享workspace协调器');
  }
  const issued = new WeakSet(), stamps = new WeakSet();
  const read = async () => ({ global: globalRecord(await readGlobal(workspace)), session: sessionRecord(await readSession(identity)) });
  const stampFor = state => { const stamp = Object.freeze({ scopeKey: key, globalRevision: state.global.revision, sessionRevision: state.session.revision }); stamps.add(stamp); return stamp; };
  const statusFor = state => {
    const result = Object.freeze({ scope: Object.freeze({ ...identity }), enabled: state.global.enabled && state.session.enabled,
      globalEnabled: state.global.enabled, sessionEnabled: state.session.enabled,
      globalRevision: state.global.revision, sessionRevision: state.session.revision,
      blocked: Object.freeze([...state.session.blocked]), clearedThrough: Object.freeze(state.session.clearedThrough.map(row => Object.freeze({ ...row }))), stamp: stampFor(state) });
    issued.add(result); return result;
  };
  const expect = (actual, expected) => {
    if (expected === undefined) return;
    if (!revision(expected)) throw fail('预期控制修订必须为非负整数');
    if (actual !== expected) throw memoryV2Error('MEMORY_V2_CONTROL_CHANGED', '另一窗口已改变该范围记忆选择');
  };
  const advance = current => { if (current.revision === Number.MAX_SAFE_INTEGER) throw fail('控制修订已耗尽'); return current.revision + 1; };
  const write = async (type, before, next) => {
    const result = type === 'global' ? globalRecord(await writeGlobal(workspace, { expectedRevision: before.revision, next }))
      : sessionRecord(await writeSession(identity, { expectedRevision: before.revision, next }));
    if (!isDeepStrictEqual(result, next)) throw memoryV2Error('MEMORY_V2_CONTROL_CHANGED', '持久写入没有返回本次完整控制修订');
    const current = await read();
    if (!isDeepStrictEqual(current[type], next)) throw memoryV2Error('MEMORY_V2_CONTROL_CHANGED', '写入后控制状态已改变');
    return statusFor(current);
  };
  const assertCurrent = async stamp => {
    if (!stamps.has(stamp) || stamp.scopeKey !== key) throw memoryV2Error('MEMORY_V2_CONTROL_CHANGED', '准备凭据不属于本宿主控制实例');
    const state = await read();
    if (state.global.revision !== stamp.globalRevision || state.session.revision !== stamp.sessionRevision) {
      throw memoryV2Error('MEMORY_V2_CONTROL_CHANGED', '准备后开关、屏蔽或清空已改变');
    }
    return statusFor(state);
  };
  const leases = new WeakSet();
  const withControlLease = task => {
    if (typeof task !== 'function') throw memoryV2Error('MEMORY_V2_CONTROL_BINDING', '控制短队列需要明确task');
    return coordinate(workspace, async () => {
      let active = true;
      const checkLease = () => { if (!active) throw memoryV2Error('MEMORY_V2_CONTROL_CHANGED', '控制lease已经结束'); };
      const lease = Object.freeze({
        async status() { checkLease(); return statusFor(await read()); },
        async assertCurrent(stamp) { checkLease(); return assertCurrent(stamp); },
      });
      leases.add(lease);
      try { return await task(lease); } finally { active = false; }
    });
  };
  return Object.freeze({
    withControlLease,
    async status() { return withControlLease(lease => lease.status()); },
    async assertCurrent(stamp, { controlLease } = {}) {
      if (controlLease !== undefined) {
        if (!leases.has(controlLease)) throw memoryV2Error('MEMORY_V2_CONTROL_CHANGED', '控制lease不属于本实例');
        return controlLease.assertCurrent(stamp);
      }
      return withControlLease(lease => lease.assertCurrent(stamp));
    },
    filterSources(items, status) {
      if (!issued.has(status)) throw memoryV2Error('MEMORY_V2_CONTROL_CHANGED', '来源过滤需要本实例当前status');
      assertMemoryV2CurrentSources(identity, items);
      if (!status.enabled) return [];
      const blocked = new Set(status.blocked), cleared = new Map(status.clearedThrough.map(row => [row.sourceId, row.revision]));
      return structuredClone(items.filter(item => !blocked.has(item.ref.sourceId) && item.ref.revision > (cleared.get(item.ref.sourceId) ?? -1)));
    },
    async setGlobalEnabled({ enabled, expectedRevision } = {}) {
      if (typeof enabled !== 'boolean') throw fail('开关必须明确true或false');
      return withControlLease(async () => {
        const state = await read(); expect(state.global.revision, expectedRevision);
        if (state.global.enabled === enabled) return statusFor(state);
        return write('global', state.global, { enabled, revision: advance(state.global) });
      });
    },
    async setSessionEnabled({ enabled, expectedRevision } = {}) {
      if (typeof enabled !== 'boolean') throw fail('开关必须明确true或false');
      return withControlLease(async () => {
        const state = await read(); expect(state.session.revision, expectedRevision);
        if (state.session.enabled === enabled) return statusFor(state);
        return write('session', state.session, { ...state.session, enabled, revision: advance(state.session) });
      });
    },
    async setBlocked({ ref, blocked, expectedRevision } = {}) {
      memoryV2SourceKey(ref);
      if (memoryV2ScopeKey(sourceScope(ref)) !== key) throw memoryV2Error('MEMORY_V2_SOURCE', '不能屏蔽另一工作空间或分支来源');
      if (typeof blocked !== 'boolean') throw fail('屏蔽状态必须明确true或false');
      return withControlLease(async () => {
        const state = await read(); expect(state.session.revision, expectedRevision);
        const ids = new Set(state.session.blocked);
        if (ids.has(ref.sourceId) === blocked) return statusFor(state);
        if (blocked) ids.add(ref.sourceId); else ids.delete(ref.sourceId);
        return write('session', state.session, { ...state.session, blocked: [...ids].sort(), revision: advance(state.session) });
      });
    },
    async clear({ expectedRevision, signal } = {}) {
      if (typeof readSnapshot !== 'function' || typeof executeClearLease !== 'function') throw memoryV2Error('MEMORY_V2_CONTROL_BINDING', '清空需要可信宿主完整快照与原生保存短队列');
      return withControlLease(() => executeClearLease(identity, async () => {
        signal?.throwIfAborted();
        const state = await read(); expect(state.session.revision, expectedRevision);
        const snapshot = await readSnapshot({ scope: identity, signal });
        assertMemoryV2CurrentSources(identity, snapshot?.items);
        if (typeof snapshot.assertCurrent !== 'function') throw memoryV2Error('MEMORY_V2_CONTROL_BINDING', '清空快照缺少原生当前复核');
        await snapshot.assertCurrent(); signal?.throwIfAborted();
        await assertCurrent(stampFor(state));
        const cleared = new Map(state.session.clearedThrough.map(row => [row.sourceId, row.revision]));
        for (const item of snapshot.items) cleared.set(item.ref.sourceId, Math.max(cleared.get(item.ref.sourceId) ?? -1, item.ref.revision));
        const next = { ...state.session, revision: advance(state.session),
          clearedThrough: [...cleared].sort(([a], [b]) => a.localeCompare(b)).map(([sourceId, revision]) => ({ sourceId, revision })) };
        return write('session', state.session, next);
      }));
    },
  });
}

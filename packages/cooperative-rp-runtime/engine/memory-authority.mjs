import {bindMemoryQueryRoles} from './memory-query-roles.mjs';
// Runtime-private narrate source authority; public packet fields never grant it.
import { AsyncLocalStorage } from 'node:async_hooks';
import { isDeepStrictEqual } from 'node:util';
import { copy, fail } from '../protocol.mjs';
import { Materials } from '../materials.mjs';
import { createMemorySourceSnapshotAdapter, createMemorySourceSnapshotHistory } from './memory-source-snapshot.mjs';
import { SNAPSHOT_KIND } from './committed-snapshot.mjs';

const dimensions = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const synchronous = (callback, label, ...args) => {
  if (typeof callback !== 'function') fail('COOPERATIVE_MEMORY_AUTHORITY', label + '需要原宿主同步入口');
  const result = callback(...args);
  if (result?.then) { void Promise.resolve(result).catch(() => {});
    fail('COOPERATIVE_MEMORY_AUTHORITY', label + '不能异步等待'); }
  return result;
};
function scopeIdentity(value) {
  if (!value || Object.keys(value).sort().join(',') !== [...dimensions].sort().join(',') ||
      dimensions.some(key => !nonempty(value[key]))) fail('COOPERATIVE_MEMORY_SCOPE', '记忆authority须绑定宿主真实五维范围');
  return copy(value);
}
const snapshotCycle = (work, state) => {
  if (!work.rebirth) {
    if (state.lifecycle !== undefined) fail('COOPERATIVE_MEMORY_CYCLE', '无轮回作品不能伪造当前世');
    return ['fixed'];
  }
  if (!Number.isSafeInteger(state.lifecycle?.cycle) || state.lifecycle.cycle < 1)
    fail('COOPERATIVE_MEMORY_CYCLE', '当前世须有真实正整数身份');
  return ['rebirth', state.lifecycle.cycle];
};
const object = value => value !== null && typeof value === 'object';

/** Created only by the original runtime owner; no registry or page-granted scope. */
export function createCooperativeMemoryAuthority({ memory, work, workPrograms, instanceId,
  readScope, readActive, readPlayerInput, getHead, getReceipts, getPreparationCostMs, readJsonWitness, withDispatchLease, carrierSymbol } = {}) {
  const setupStartedAt = performance.now();
  const enabled = memory?.enabled === true;
  const tickets = new WeakMap(), carriers = new WeakSet(), calls = new AsyncLocalStorage();
  const trustedWork = enabled ? copy(work) : undefined;
  const trustedPrograms = enabled && workPrograms !== undefined ? copy(workPrograms.binding) : undefined;
  const sourceHistory = enabled ? createMemorySourceSnapshotHistory() : undefined;
  const assertPrograms = state => {
    if (trustedPrograms === undefined ? state.workProgram !== undefined :
        !isDeepStrictEqual(state.workProgram?.binding, trustedPrograms))
      fail('WORK_PROGRAM_BINDING_MISMATCH', '当前请求程序绑定不再相同');
    if (trustedPrograms !== undefined && !isDeepStrictEqual(workPrograms.binding, trustedPrograms))
      fail('WORK_PROGRAM_BINDING_MISMATCH', '宿主程序绑定不再相同');
  };
  const cancel = record => {
    record.signal?.throwIfAborted();
    record.controller.signal.throwIfAborted();
  };
  function assertRecord(record, { head = false } = {}) {
    cancel(record);
    const owner = synchronous(readActive, '当前request owner');
    if (owner !== record.owner || owner?.ownsEntry !== true || owner.committed === true ||
        owner.requestId !== record.requestId || owner.baseVersion !== record.baseVersion ||
        owner.controller !== record.controller)
      fail('COOPERATIVE_MEMORY_OWNER', '本次原request owner或基准版本已改变');
    if (!isDeepStrictEqual(scopeIdentity(synchronous(readScope, '当前五维范围')), record.scope))
      fail('COOPERATIVE_MEMORY_SCOPE', '本次原五维范围已改变');
    if (!isDeepStrictEqual(work, trustedWork) || !isDeepStrictEqual(record.materials.state.work, trustedWork) ||
        !isDeepStrictEqual(record.materials.work, record.dynamicWork) || record.materials.prefix !== record.requestId)
      fail('WORK_BINDING_MISMATCH', '本次实际Materials或宿主完整作品已改变');
    if (!isDeepStrictEqual(snapshotCycle(trustedWork, record.materials.state), record.cycle))
      fail('COOPERATIVE_MEMORY_CYCLE', '本次活Materials当前世已改变');
    if (!Object.is(record.materials.observationBasis, record.observationBasis))
      fail('MEMORY_SOURCE_CHANGED', '本请求叙事来源投影选项已改变');
    assertPrograms(record.materials.state);
    record.queryRoles?.assertCurrent();
    if (head) {
      const current = synchronous(getHead, '原提交head');
      if (current?.version !== record.baseVersion || current.record?.kind !== SNAPSHOT_KIND ||
          !isDeepStrictEqual(current.record.state.work, trustedWork))
        fail('COOPERATIVE_MEMORY_HEAD', '原提交head已不再是本请求基准');
      if (!isDeepStrictEqual(snapshotCycle(trustedWork, current.record.state), record.cycle))
        fail('COOPERATIVE_MEMORY_CYCLE', '原提交head已进入另一世');
      assertPrograms(current.record.state);
      // Authored Work remains bound to the committed head; the current catalogue may gain
      // legitimate scene/person entries in this turn before narrate, owned by original guards.
      if (!isDeepStrictEqual(record.materials.state.work, current.record.state.work))
        fail('WORK_BINDING_MISMATCH', '活Materials与原提交面的作者作品绑定不同');
    }
    cancel(record);
  }
  let setupCostMs;
  function bindNarrateCall({ materials, requestId, baseVersion, signal, query, intent, baselineSupport, readAdoptedPlayerCommunications } = {}) {
    if (!enabled) return undefined;
    const bindStartedAt = performance.now();
    const owner = synchronous(readActive, '当前request owner');
    const scope = scopeIdentity(synchronous(readScope, '当前五维范围'));
    if (!(materials instanceof Materials) || !nonempty(requestId) || materials.prefix !== requestId ||
        !Number.isSafeInteger(baseVersion) || baseVersion < 1 || !object(owner) ||
        !object(owner.controller) || !owner.controller.signal || scope.sessionId !== instanceId || scope.workId !== trustedWork.id)
      fail('COOPERATIVE_MEMORY_BINDING', '需要本实例原Materials、原request与真实基准版本');
    const ticket = Object.freeze(Object.create(null));
    const record = { owner, controller: owner.controller, materials, requestId, baseVersion, signal,
      scope, cycle: snapshotCycle(trustedWork, materials.state), dynamicWork: copy(materials.work),
      observationBasis: materials.observationBasis, snapshot: undefined, adapter: undefined,
      preparationCostMs:getPreparationCostMs===undefined?0:synchronous(getPreparationCostMs,'本request新增proof成本') };
    if (!Number.isFinite(record.preparationCostMs) || record.preparationCostMs < 0)
      fail('COOPERATIVE_MEMORY_BINDING','本request新增proof成本须为真实非负毫秒');
    assertRecord(record);
    const assertAuthority = () => assertRecord(record);
    const assertLive = () => assertRecord(record, { head: true });
    const readSnapshot = (options = {}) => {
      assertLive();
      if (record.adapter === undefined) record.adapter = createMemorySourceSnapshotAdapter({ scope, work: trustedWork,
        ...(trustedPrograms !== undefined ? { workPrograms: { binding: trustedPrograms } } : {}), materials,
        receiver: { role: 'narrate' }, requestId, getHead, getReceipts, assertAuthority,
        ...(readJsonWitness === undefined ? {} : { readJsonWitness }), history: sourceHistory });
      const snapshot = record.adapter.readSnapshot(options);
      assertLive();
      if(record.queryRoles===undefined&&typeof readPlayerInput==='function')record.queryRoles=bindMemoryQueryRoles({work:trustedWork,materials,requestId,query,
        readInput:readPlayerInput,readAdopted:readAdoptedPlayerCommunications,scope,addCost:elapsed=>{record.preparationCostMs+=elapsed;}});
      const queryRoles=record.queryRoles?.read();
      const wrapped=queryRoles===undefined?snapshot:{...snapshot,queryRoles,assertCurrent(options){snapshot.assertCurrent(options);assertLive();}};
      assertLive();record.snapshot=wrapped;
      return wrapped;
    };
    const carrier = Object.freeze({ scope: Object.freeze(copy(scope)), receiver: Object.freeze({ role: 'narrate' }),
      control: memory.control, query, intent, baselineSupport,
      budget: memory.budget, readSnapshot, assertAuthority, assertLive,
      getPreparationCostMs:()=>record.preparationCostMs,
      assertSourceProof() {
        assertLive();
        if (!record.snapshot) fail('COOPERATIVE_MEMORY_SOURCE_PROOF', '没有本次已捕获来源快照');
        record.snapshot.assertCurrent(); assertLive();
      },
      ...(memory.createNativePort === undefined ? {} : { createNativePort(options) {
        assertAuthority();
        if (typeof memory.createNativePort !== 'function') fail('COOPERATIVE_MEMORY_BINDING', '原factory NativePort入口无效');
        return memory.createNativePort(options);
      } }),
      ...(memory.observeNativePort === undefined ? {} : { observeNativePort(value) {
        assertAuthority();
        if (typeof memory.observeNativePort !== 'function') fail('COOPERATIVE_MEMORY_BINDING', '原factory透明读口无效');
        return memory.observeNativePort(value);
      } }),
      withDispatchLease(callback) {
        assertAuthority();
        if (typeof withDispatchLease !== 'function' || typeof callback !== 'function')
          fail('COOPERATIVE_MEMORY_LEASE', '须由原runtime owner提供保存短原子段');
        return withDispatchLease(() => { assertLive(); return callback(); });
      } });
    record.carrier = carrier; carriers.add(carrier); tickets.set(ticket, record);
    record.preparationCostMs += (setupCostMs ?? 0) + performance.now() - bindStartedAt;
    setupCostMs = 0; // 初始化成本只归首次真实启用request；carrier getter不清账。
    return ticket;
  }
  function withCall(ticket, callback) {
    if (ticket === undefined) return enabled ? calls.run(undefined, callback) : callback();
    const record = tickets.get(ticket);
    if (!record) fail('COOPERATIVE_MEMORY_TICKET', '来源票不是当前runtime主动绑定');
    assertRecord(record);
    return calls.run(ticket, callback);
  }
  function carry(packet) {
    if (!enabled) return packet;
    const ticket = calls.getStore();
    if (ticket === undefined) return packet;
    const record = tickets.get(ticket);
    if (!record || !object(packet)) fail('COOPERATIVE_MEMORY_TICKET', '需要本runtime原调用对象与私有来源票');
    assertRecord(record);
    if (typeof carrierSymbol !== 'symbol')
      fail('COOPERATIVE_MEMORY_TICKET', '需要宿主新建的局部私有Symbol，不使用公开字段');
    if (Object.hasOwn(packet, carrierSymbol) && packet[carrierSymbol] !== record.carrier)
      fail('COOPERATIVE_MEMORY_TICKET', '同一调用对象不能改绑另一request');
    return { ...packet, [carrierSymbol]: record.carrier };
  }
  function readAuthority(packet) {
    if (!enabled || !object(packet) || typeof carrierSymbol !== 'symbol') return undefined;
    const carrier = packet[carrierSymbol];
    if (carrier === undefined) return undefined;
    if (!carriers.has(carrier)) fail('COOPERATIVE_MEMORY_TICKET', '私有carrier不是当前runtime绑定');
    carrier.assertAuthority();
    return carrier;
  }

  setupCostMs = enabled ? performance.now() - setupStartedAt : 0;
  return Object.freeze({ bindNarrateCall, withCall, carry, readAuthority });
}

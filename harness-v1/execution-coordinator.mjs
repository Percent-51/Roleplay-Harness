import {assertCommittedProjection} from './committed-value-projection.mjs';
/**
 * V3-01：单宿主进程的执行协调及请求/提交规范化。
 * SQLite 的物理身份由 store 提供；memory 按 store 对象区分。
 * 本模块不承诺跨进程并发执行去重或外部工具副作用回滚。
 */
import { createHash, randomUUID } from 'node:crypto';
import { ContractError } from './contracts.mjs';

function invalid(code, message) {
  throw new ContractError(code, message);
}

/** 严格 JSON 复制：不通过 JSON.stringify 静默丢弃非法值。 */
export function cloneJson(value, code = 'commit_invalid') {
  const ancestors = new Set();
  function copy(item, location) {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) invalid(code, `${location} must contain finite JSON numbers`);
      return Object.is(item, -0) ? 0 : item;
    }
    if (typeof item !== 'object') invalid(code, `${location} contains a non-JSON ${typeof item}`);
    if (ancestors.has(item)) invalid(code, `${location} contains a circular JSON reference`);
    const array = Array.isArray(item);
    const prototype = Object.getPrototypeOf(item);
    if (!array && prototype !== Object.prototype && prototype !== null) {
      invalid(code, `${location} must contain only plain JSON objects`);
    }
    ancestors.add(item);
    const descriptors = Object.getOwnPropertyDescriptors(item);
    const keys = Reflect.ownKeys(descriptors);
    if (keys.some((key) => typeof key !== 'string')) invalid(code, `${location} contains a symbol key`);
    const result = array ? [] : {};
    if (array && keys.length !== item.length + 1) invalid(code, `${location} must be a dense JSON array`);
    for (const key of keys) {
      if (array && key === 'length') continue;
      const descriptor = descriptors[key];
      if (!Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
        invalid(code, `${location}.${key} must be an enumerable JSON data property`);
      }
      if (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= item.length)) {
        invalid(code, `${location}.${key} is not a JSON array element`);
      }
      Object.defineProperty(result, key, {
        value: copy(descriptor.value, `${location}.${key}`),
        enumerable: true, writable: true, configurable: true
      });
    }
    ancestors.delete(item);
    return result;
  }
  return copy(value, 'value');
}

/** JSON 读视图，与源对象断开；保留合法的 __proto__ 自有字段。 */
function readonlyJsonView(value, witnessOwner) {
  const copied = cloneJson(value);
  const cache = new WeakMap();
  const deny = () => invalid('store_readonly', 'this view is read-only; the ledger can only change through commit()');
  function wrap(item) {
    if (item === null || typeof item !== 'object') return item;
    if (cache.has(item)) return cache.get(item);
    const proxy = new Proxy(item, {
      get: (target, key, receiver) => wrap(Reflect.get(target, key, receiver)),
      getOwnPropertyDescriptor(target, key) {
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
        if (descriptor === undefined || !Object.hasOwn(descriptor, 'value')) return descriptor;
        return { ...descriptor, value: wrap(descriptor.value) };
      },
      set: deny, deleteProperty: deny, defineProperty: deny, setPrototypeOf: deny, preventExtensions: deny
    });
    cache.set(item, proxy);
    if (witnessOwner) {
      const startedAt = performance.now();
      readonlyWitnesses.set(proxy, { owner: witnessOwner, copied: item });
      witnessCosts.get(witnessOwner).value += performance.now() - startedAt;
    }
    return proxy;
  }
  return wrap(copied);
}


const readonlyWitnesses = new WeakMap();
const plainWitnesses = new WeakMap();
const witnessCosts = new WeakMap();
export const isReadonlyJsonWitness = value => value !== null && typeof value === 'object' && plainWitnesses.has(value);
export function readonlyJson(value) { return readonlyJsonView(value); }
export function createReadonlyJsonWitnessOwner({ isVerifiedOriginal } = {}) {
  const startedAt = performance.now();
  const owner = Object.freeze(Object.create(null)), cost = { value: 0 }, captured = new WeakMap();
  witnessCosts.set(owner, cost);
  const freeze = value => { if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; };
  function copyVerified(value) {
    if (value === null || typeof value !== 'object') return Object.is(value, -0) ? 0 : value;
    if (captured.has(value)) return captured.get(value);
    const result = Array.isArray(value) ? [] : {};
    // This recursion is reachable only under an original store-verified immutable root.
    for (const key of Object.keys(value)) Object.defineProperty(result, key, {
      value: copyVerified(value[key]), enumerable: true, writable: true, configurable: true,
    });
    Object.freeze(result); // isolate each subtree; never freeze the original ledger or Proxy backing
    const startedAt = performance.now();
    captured.set(value, result); plainWitnesses.set(result, owner);
    cost.value += performance.now() - startedAt;
    return result;
  }
  const accessor = Object.freeze({
    getPreparationCostMs: () => cost.value,
    view: value => readonlyJsonView(value, owner),
    // Only the original store closure holds capture; never exposed by its instance capability.
    capture(value) {
      if (value === null || typeof value !== 'object') return cloneJson(value);
      if (typeof isVerifiedOriginal === 'function' && isVerifiedOriginal(value) === true) return copyVerified(value);
      // A generic/mutable root cannot use the verified nested cache, even if a child was seen before.
      const plain = freeze(cloneJson(value));
      const startedAt = performance.now();
      plainWitnesses.set(plain, owner);
      cost.value += performance.now() - startedAt;
      return plain;
    },
    retainIsolated(value, authority) {
      assertCommittedProjection(value,authority); // private WeakMap proves original projection owner
      plainWitnesses.set(value, owner); return value;
    },
    read(view) {
      if (plainWitnesses.get(view) === owner) return view;
      const witness = readonlyWitnesses.get(view);
      if (!witness || witness.owner !== owner) invalid('store_witness_invalid', 'readonly JSON view is not from this original store owner');
      if (witness.plain === undefined) {
        witness.plain = freeze(JSON.parse(JSON.stringify(witness.copied)));
        plainWitnesses.set(witness.plain, owner);
      }
      return witness.plain;
    },
  });
  cost.value += performance.now() - startedAt;
  return accessor;
}

/** 调用方已完成 JSON 校验；键顺序不改变摘要。 */
export function digestJson(value) {
  function canonical(item) {
    if (item === null || typeof item !== 'object') return JSON.stringify(item);
    if (Array.isArray(item)) return `[${item.map(canonical).join(',')}]`;
    return `{${Object.keys(item).sort().map((key) => `${JSON.stringify(key)}:${canonical(item[key])}`).join(',')}}`;
  }
  return `sha256:${createHash('sha256').update(canonical(value)).digest('hex')}`;
}

export function assertBaseVersion(value, code = 'commit_invalid') {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
    invalid(code, 'baseVersion must be omitted or a non-negative safe integer');
  }
  return value;
}

function requestObject(request, code) {
  if (request === null || typeof request !== 'object' || Array.isArray(request)) {
    invalid(code, 'request must be an object');
  }
}

function requiredId(value, name, code) {
  if (typeof value !== 'string' || value.trim() === '') invalid(code, `${name} must be a non-empty string`);
  return value;
}

function copyRecords(value, code) {
  if (value !== undefined && !Array.isArray(value)) invalid(code, 'worldRecords must be omitted or a JSON array');
  return value === undefined ? undefined : cloneJson(value, code);
}

/** 所有校验和复制都发生在查重、join 或模型调用之前。 */
export function prepareTurnRequest(request) {
  const code = 'turn_invalid';
  requestObject(request, code);
  const { input, requestId, commit, baseVersion, proposal, worldRecords } = request;
  if (typeof input !== 'string' || input === '') invalid(code, 'runTurn requires a non-empty string input');
  if (commit !== undefined && typeof commit !== 'boolean') invalid(code, 'commit must be omitted or a boolean');
  assertBaseVersion(baseVersion, code);
  const accepted = {
    input,
    requestId: requestId === undefined ? `turn-${randomUUID()}` : requiredId(requestId, 'requestId', code),
    commit: commit !== false,
    baseVersion,
    proposal: proposal === undefined ? null : cloneJson(proposal, code),
    worldRecords: copyRecords(worldRecords, code)
  };
  accepted.writeMode = accepted.commit ? 'commit' : 'execute-only';
  accepted.fingerprint = digestJson({
    input,
    proposal: accepted.proposal,
    worldRecords: accepted.worldRecords ?? null,
    writeMode: accepted.writeMode,
    baseVersion: baseVersion ?? null
  });
  return accepted;
}

/** store 共用的提交边界；持久载荷摘要不混入执行前版本条件。 */
export function prepareCommit(request) {
  const code = 'commit_invalid';
  requestObject(request, code);
  const { instanceId, requestId, input: rawInput, turn: rawTurn, worldRecords: rawRecords,
    proposal: rawProposal, baseVersion, execution: rawExecution } = request;
  requiredId(instanceId, 'instanceId', code);
  requiredId(requestId, 'requestId', code);
  assertBaseVersion(baseVersion, code);
  const hasTurn = rawTurn !== undefined;
  const turn = hasTurn ? cloneJson(rawTurn, code) : null;
  const input = rawInput === undefined ? (typeof turn?.input === 'string' ? turn.input : '') : rawInput;
  if (typeof input !== 'string') invalid(code, 'input must be omitted or a string');
  const worldRecords = copyRecords(rawRecords, code) ?? [];
  const proposal = rawProposal === undefined ? null : cloneJson(rawProposal, code);
  const execution = rawExecution === undefined ? null : cloneJson(rawExecution, code);
  if (execution !== null && (typeof execution !== 'object' || Array.isArray(execution) ||
      Object.keys(execution).sort().join(',') !== 'fingerprint,writeMode' ||
      typeof execution.fingerprint !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(execution.fingerprint) ||
      execution.writeMode !== 'commit')) {
    invalid(code, 'execution must contain a request fingerprint and writeMode="commit"');
  }
  return {
    instanceId, requestId, input, turn, hasTurn, worldRecords, proposal, baseVersion, execution,
    payloadDigest: digestJson({ input, turn, hasTurn, worldRecords, proposal }),
    executionDigest: digestJson(execution)
  };
}

const objectStores = new WeakMap();
const physicalStores = new Map();

function stateFor(store, instanceId) {
  const identity = typeof store.executionIdentity === 'function' ? store.executionIdentity(instanceId) : store;
  const registry = typeof identity === 'object' && identity !== null ? objectStores : physicalStores;
  let instances = registry.get(identity);
  if (!instances) registry.set(identity, instances = new Map());
  let state = instances.get(instanceId);
  if (!state) instances.set(instanceId, state = { active: null, executedOnly: new Map() });
  return state;
}

function sameRequest(priorFingerprint, request) {
  if (priorFingerprint !== request.fingerprint) {
    invalid('request_id_conflict', `requestId "${request.requestId}" already belongs to a different request`);
  }
}

/**
 * 门的获取是同步的，先占用再执行 entry。只有 execute-only 完成态驻留内存；
 * 已提交结果始终从 store 读取，join/replay 不共享调用方可改的结果对象。
 */
export function runCoordinated({ store, instanceId, request, readVersion, execute, replay }) {
  const state = stateFor(store, instanceId);
  if (state.active !== null) {
    if (state.active.requestId !== request.requestId) {
      invalid('instance_busy', `instance "${instanceId}" is executing request "${state.active.requestId}"`);
    }
    sameRequest(state.active.fingerprint, request);
    return state.active.promise.then(({ completed }) => replay(completed));
  }
  const cached = state.executedOnly.get(request.requestId);
  if (cached !== undefined) {
    sameRequest(cached.requestFingerprint, request);
    return Promise.resolve(replay(cached));
  }
  const prior = typeof store.findCompleted === 'function' ? store.findCompleted(instanceId, request.requestId) : undefined;
  if (prior !== undefined && prior !== null) {
    sameRequest(prior.requestFingerprint, request);
    return Promise.resolve(replay(prior));
  }
  const baseVersion = readVersion();
  if (request.baseVersion !== undefined && request.baseVersion !== baseVersion) {
    throw new ContractError('version_conflict', `expected head version ${request.baseVersion}, found ${baseVersion}`,
      { expected: request.baseVersion, actual: baseVersion });
  }
  const active = { requestId: request.requestId, fingerprint: request.fingerprint, promise: null };
  // Promise 回调在门已登记后运行，也捕获 entry 同步抛错。
  active.promise = Promise.resolve().then(() => execute(baseVersion)).then((trace) => {
    const completed = {
      requestFingerprint: request.fingerprint,
      writeMode: request.writeMode,
      version: trace.receipt?.version ?? baseVersion,
      input: request.input,
      text: trace.text,
      turn: { turnId: trace.turnId },
      receipt: cloneJson(trace.receipt)
    };
    if (!request.commit) state.executedOnly.set(request.requestId, completed);
    return { trace, completed };
  }).finally(() => {
    if (state.active === active) state.active = null;
  });
  state.active = active;
  return active.promise.then(({ trace }) => trace);
}

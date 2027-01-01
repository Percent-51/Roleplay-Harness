/**
 * 原生公开记忆的共享 RPC/DTO 合同（host 与浏览器同源，零 node 依赖）。
 *
 * 新增两个官方 typert 方法（同一既有 `creatorPanelHost` 服务/命名空间）：
 *   - readNativeMemoryStatus({instanceId}) -> 固定 `creator-panel-native-memory-status@1`
 *   - repairNativeMemory({instanceId, requestId, repairId}) -> 固定 `creator-panel-native-memory-repair@1`
 *
 * 公开边界（GPT REVIEW P2）：状态/修复 DTO 只含批准固定字段与白名单 code，
 * 不运输任何原始上游 message/stack/异常名、宿主绝对路径、凭据或角色私态；
 * 原错误只留在 host-private cause/inspect。
 *
 * 本模块同时导出 descriptors/schemas；共享挂载由 `withNativeMemoryHostContribution` /
 * `withNativeMemoryRemoteContribution` 在既有 contribution 上做**最小叠加**（见 shared-patches）。
 */
export const PACKAGE_ID = '@world-runtime/creator-panel';
export const SERVICE_KEY = 'creatorPanelHost';
export const NAMESPACE = 'creatorPanelHost';

export const NATIVE_MEMORY_STATUS_CONTRACT = 'creator-panel-native-memory-status@1';
export const NATIVE_MEMORY_REPAIR_CONTRACT = 'creator-panel-native-memory-repair@1';

export const RPC = Object.freeze({
  HOST_UNAVAILABLE: 'CREATOR_PANEL_HOST_UNAVAILABLE',
  INPUT_INVALID: 'CREATOR_PANEL_INPUT_INVALID',
  INVALID_RESULT: 'CREATOR_PANEL_RESULT_INVALID',
  REFUSED: 'CREATOR_PANEL_REFUSED',
  INTERNAL: 'CREATOR_PANEL_INTERNAL'
});
export const RPC_MESSAGE = Object.freeze({
  [RPC.HOST_UNAVAILABLE]: 'Creator panel host is unavailable',
  [RPC.INPUT_INVALID]: 'Creator panel query input is invalid',
  [RPC.INVALID_RESULT]: 'Creator panel query returned an invalid result',
  [RPC.REFUSED]: 'Creator panel query refused the action',
  [RPC.INTERNAL]: 'Creator panel query failed'
});

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u;
const HASH = /^sha256:[a-f0-9]{64}$/u;
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const STATES = Object.freeze(['current', 'pending', 'gap', 'closed']);
const SAVED_STATUSES = Object.freeze(['saved', 'no-new-source']);
const REPAIR_STATUSES = Object.freeze(['saved', 'current', 'pending', 'gap']);
export const STATUS_KEYS = Object.freeze(['contract', 'instanceId', 'projectId', 'packageId', 'packageDigest',
  'head', 'savedVersion', 'savedStatus', 'state', 'pending', 'gap', 'canSubmit', 'canRepair', 'causeCode']);
export const REPAIR_KEYS = Object.freeze(['contract', 'instanceId', 'requestId', 'repairId', 'status',
  'version', 'causeCode']);

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && ID.test(value);
const safeInteger = (value, min) => Number.isSafeInteger(value) && value >= min;

function invalid(message) {
  return Object.assign(new Error(message), { code: RPC.INVALID_RESULT });
}
function inputInvalid(message) {
  return Object.assign(new Error(message), { code: RPC.INPUT_INVALID });
}
function exact(value, keys, subject) {
  if (!object(value)) throw invalid(subject + ' must be an object');
  const actual = Object.keys(value);
  if (actual.length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    throw invalid(subject + ' must have exactly ' + keys.join('/'));
  }
}
export function sanitizeCauseCode(value) {
  return typeof value === 'string' && SAFE_CODE.test(value) ? value : null;
}

/** 输入：只接受显式 instanceId（身份由调用方保存，不由 UI 猜）。 */
export const NativeMemoryStatusInputSchema = Object.freeze({
  parse(value) {
    exact(value, ['instanceId'], 'Native memory status input');
    if (!id(value.instanceId)) throw inputInvalid('Native memory status input instanceId invalid');
    return Object.freeze({ instanceId: value.instanceId });
  }
});
export const NativeMemoryRepairInputSchema = Object.freeze({
  parse(value) {
    exact(value, ['instanceId', 'requestId', 'repairId'], 'Native memory repair input');
    for (const key of ['instanceId', 'requestId', 'repairId']) {
      if (!id(value[key])) throw inputInvalid('Native memory repair input ' + key + ' invalid');
    }
    return Object.freeze({ instanceId: value.instanceId, requestId: value.requestId, repairId: value.repairId });
  }
});

function parsePending(value) {
  if (value === null) return null;
  exact(value, ['requestId', 'version'], 'Native memory status pending');
  if (!id(value.requestId) || !safeInteger(value.version, 1)) throw invalid('Native memory status pending invalid');
  return Object.freeze({ requestId: value.requestId, version: value.version });
}
function parseGap(value) {
  if (value === null) return null;
  exact(value, ['head', 'saved'], 'Native memory status gap');
  if (!safeInteger(value.head, 1) || !safeInteger(value.saved, 0) || value.saved >= value.head) {
    throw invalid('Native memory status gap invalid');
  }
  return Object.freeze({ head: value.head, saved: value.saved });
}

/** 严格解析公开状态；身份字段必须与请求 instanceId 逐值一致。 */
export function parseNativeMemoryStatus(value, expected) {
  exact(value, STATUS_KEYS, 'Native memory status');
  if (value.contract !== NATIVE_MEMORY_STATUS_CONTRACT) throw invalid('Native memory status contract mismatch');
  for (const key of ['instanceId', 'projectId', 'packageId']) if (!id(value[key])) throw invalid('Native memory status ' + key + ' invalid');
  if (typeof value.packageDigest !== 'string' || !HASH.test(value.packageDigest)) throw invalid('Native memory status packageDigest invalid');
  if (value.instanceId !== expected.instanceId) throw invalid('Native memory status instance differs from request');
  if (value.head !== null && !safeInteger(value.head, 0)) throw invalid('Native memory status head invalid');
  if (value.savedVersion !== null && !safeInteger(value.savedVersion, 0)) throw invalid('Native memory status savedVersion invalid');
  if (value.savedStatus !== null && !SAVED_STATUSES.includes(value.savedStatus)) throw invalid('Native memory status savedStatus invalid');
  if ((value.savedVersion === null) !== (value.savedStatus === null)) throw invalid('Native memory status saved pair invalid');
  if (!STATES.includes(value.state)) throw invalid('Native memory status state invalid');
  const pending = parsePending(value.pending);
  const gap = parseGap(value.gap);
  if ((value.state === 'pending') !== (pending !== null)) throw invalid('Native memory status pending/state mismatch');
  if ((value.state === 'gap') !== (gap !== null)) throw invalid('Native memory status gap/state mismatch');
  if (typeof value.canSubmit !== 'boolean' || typeof value.canRepair !== 'boolean') throw invalid('Native memory status flags invalid');
  if (value.canRepair !== (value.state === 'pending')) throw invalid('Native memory status canRepair mismatch');
  if (value.canSubmit !== (value.state === 'current')) throw invalid('Native memory status canSubmit mismatch');
  if (value.causeCode !== null && sanitizeCauseCode(value.causeCode) === null) throw invalid('Native memory status causeCode invalid');
  if (value.state !== 'pending' && value.state !== 'gap' && value.causeCode !== null) throw invalid('Native memory status causeCode not applicable');
  return Object.freeze({
    contract: NATIVE_MEMORY_STATUS_CONTRACT,
    instanceId: value.instanceId,
    projectId: value.projectId,
    packageId: value.packageId,
    packageDigest: value.packageDigest,
    head: value.head,
    savedVersion: value.savedVersion,
    savedStatus: value.savedStatus,
    state: value.state,
    pending,
    gap,
    canSubmit: value.canSubmit,
    canRepair: value.canRepair,
    causeCode: value.causeCode
  });
}

export function parseNativeMemoryRepair(value, expected) {
  exact(value, REPAIR_KEYS, 'Native memory repair');
  if (value.contract !== NATIVE_MEMORY_REPAIR_CONTRACT) throw invalid('Native memory repair contract mismatch');
  for (const key of ['instanceId', 'requestId', 'repairId']) {
    if (!id(value[key]) || value[key] !== expected[key]) throw invalid('Native memory repair ' + key + ' differs from request');
  }
  if (!REPAIR_STATUSES.includes(value.status)) throw invalid('Native memory repair status invalid');
  if (value.version !== null && !safeInteger(value.version, 0)) throw invalid('Native memory repair version invalid');
  if (value.status === 'saved' && !(value.version >= 1)) throw invalid('Native memory repair saved version required');
  if (value.causeCode !== null && sanitizeCauseCode(value.causeCode) === null) throw invalid('Native memory repair causeCode invalid');
  if (value.status !== 'pending' && value.causeCode !== null) throw invalid('Native memory repair causeCode not applicable');
  return Object.freeze({
    contract: NATIVE_MEMORY_REPAIR_CONTRACT,
    instanceId: value.instanceId,
    requestId: value.requestId,
    repairId: value.repairId,
    status: value.status,
    version: value.version,
    causeCode: value.causeCode
  });
}

/** host-private memory status -> 公开固定 DTO（唯一搬运点；不传播 message/path）。 */
export function buildNativeMemoryStatus(hostStatus) {
  const saved = object(hostStatus?.saved) ? hostStatus.saved : null;
  const state = STATES.includes(hostStatus?.state) ? hostStatus.state : 'closed';
  return Object.freeze({
    contract: NATIVE_MEMORY_STATUS_CONTRACT,
    instanceId: hostStatus.instanceId,
    projectId: hostStatus.projectId,
    packageId: hostStatus.packageId,
    packageDigest: hostStatus.packageDigest,
    head: hostStatus.head,
    savedVersion: saved === null ? null : saved.version,
    savedStatus: saved === null ? null : saved.status,
    state,
    pending: state === 'pending' && object(hostStatus.pending)
      ? Object.freeze({ requestId: hostStatus.pending.requestId, version: hostStatus.pending.version }) : null,
    gap: state === 'gap' && object(hostStatus.gap)
      ? Object.freeze({ head: hostStatus.gap.head, saved: hostStatus.gap.saved }) : null,
    canSubmit: hostStatus.canSubmit === true,
    canRepair: hostStatus.canRepair === true,
    causeCode: state === 'pending' || state === 'gap'
      ? sanitizeCauseCode(hostStatus.lastCaptureFailureCode ?? hostStatus.pending?.causeCode) : null
  });
}

export function buildNativeMemoryRepair({ instanceId, requestId, repairId, status, version, causeCode }) {
  return Object.freeze({
    contract: NATIVE_MEMORY_REPAIR_CONTRACT,
    instanceId, requestId, repairId, status,
    version: Number.isSafeInteger(version) ? version : null,
    causeCode: status === 'pending' ? sanitizeCauseCode(causeCode) : null
  });
}

function strict(typeSymbol, create) { return Object.freeze({ mode: 'strict', typeSymbol, create }); }

export const NATIVE_MEMORY_SCHEMAS = Object.freeze([
  Object.freeze({ name: 'NativeMemoryStatusInput', create: () => NativeMemoryStatusInputSchema }),
  Object.freeze({ name: 'NativeMemoryStatus', create: () => Object.freeze({
    parse: value => parseNativeMemoryStatus(value, { instanceId: value?.instanceId }) }) }),
  Object.freeze({ name: 'NativeMemoryRepairInput', create: () => NativeMemoryRepairInputSchema }),
  Object.freeze({ name: 'NativeMemoryRepair', create: () => Object.freeze({
    parse: value => parseNativeMemoryRepair(value, value ?? {}) }) })
]);
export const NATIVE_MEMORY_DESCRIPTORS = Object.freeze([
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/readNativeMemoryStatus`,
    service: SERVICE_KEY, namespace: NAMESPACE, method: 'readNativeMemoryStatus',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json',
      codec: strict('NativeMemoryStatusInput', () => NativeMemoryStatusInputSchema) })]),
    result: strict('NativeMemoryStatus', () => Object.freeze({
      parse: value => parseNativeMemoryStatus(value, { instanceId: value?.instanceId }) }))
  }),
  Object.freeze({
    id: `${PACKAGE_ID}#${NAMESPACE}/repairNativeMemory`,
    service: SERVICE_KEY, namespace: NAMESPACE, method: 'repairNativeMemory',
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: Object.freeze([Object.freeze({ name: 'input', wire: 'input', source: 'json',
      codec: strict('NativeMemoryRepairInput', () => NativeMemoryRepairInputSchema) })]),
    result: strict('NativeMemoryRepair', () => Object.freeze({
      parse: value => parseNativeMemoryRepair(value, value ?? {}) }))
  })
]);

/** 最小叠加：既有 host contribution + 原生记忆方法与 schema（共享挂载 patch 的纯函数版）。 */
export function withNativeMemoryHostContribution(contribution) {
  if (!object(contribution) || !Array.isArray(contribution.schemas) || !Array.isArray(contribution.invocations)) {
    throw new TypeError('host contribution with schemas/invocations required');
  }
  return Object.freeze({
    ...contribution,
    schemas: Object.freeze([...contribution.schemas, ...NATIVE_MEMORY_SCHEMAS]),
    invocations: Object.freeze([...contribution.invocations, ...NATIVE_MEMORY_DESCRIPTORS])
  });
}
export function withNativeMemoryRemoteContribution(contribution) {
  if (!object(contribution) || !Array.isArray(contribution.descriptors)) {
    throw new TypeError('remote contribution with descriptors required');
  }
  return Object.freeze({
    ...contribution,
    descriptors: Object.freeze([...contribution.descriptors, ...NATIVE_MEMORY_DESCRIPTORS])
  });
}

export function findNativeMemoryDescriptor(method) {
  return NATIVE_MEMORY_DESCRIPTORS.find(row => row.method === method) ?? null;
}

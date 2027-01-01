import { nativeViewUrl } from './view-policy.mjs';
import { hasSessionWarningCode, isSessionDirectoryWarning } from './restored-play-sessions.mjs';
import { SUPPORTED_RUNTIME_IDS } from './runtime-registry.mjs';

export const RUNTIME_METHODS = Object.freeze(['getStatus', 'listWorks', 'listSessions', 'open', 'confirmOpen', 'close', 'closeManager', 'openManager']);
const optionalMethods = ['confirmOpen', 'closeManager', 'openManager'];
const requiredMethods = RUNTIME_METHODS.filter(method => !optionalMethods.includes(method));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.length > 0;
const own = (value, key) => Object.hasOwn(value, key);

function fail(code, message, statusCode = 400, details) {
  const error = Object.assign(new Error(message), { code, publicMessage: message, statusCode, retryable: false });
  if (details !== undefined) error.details = details;
  throw error;
}
function invalidReply(reply) {
  fail('INVALID_RUNTIME_REPLY', '运行系统回执与请求不一致或格式无效。', 502, reply);
}
function checkIdentity(reply, input, { work = false, session = false, required = false } = {}) {
  if (!object(reply)) invalidReply(reply);
  for (const key of ['runtimeId', ...(work ? ['workId'] : []), ...(session ? ['sessionId'] : [])]) {
    if ((required || own(reply, key)) && reply[key] !== input[key]) invalidReply(reply);
  }
}
function optionalFields(source, fields, reply = source) {
  const result = {};
  for (const [key, type] of Object.entries(fields)) {
    if (!own(source, key)) continue;
    if (typeof source[key] !== type) invalidReply(reply);
    result[key] = source[key];
  }
  return result;
}
function viewOf(view, reply) {
  if (!object(view) || typeof view.url !== 'string') invalidReply(reply);
  try { nativeViewUrl(view.url); } catch { invalidReply(reply); }
  return { url: view.url };
}
function validateInput(method, input) {
  if (!object(input)) fail('INVALID_RUNTIME_INPUT', '运行系统请求必须是对象。');
  if (!SUPPORTED_RUNTIME_IDS.includes(input.runtimeId)) fail('UNKNOWN_RUNTIME', '未知运行系统。', 404);
  const keys = ['runtimeId'];
  if (!['getStatus', 'listWorks', 'closeManager', 'openManager'].includes(method)) keys.push('workId');
  if (method === 'open') keys.push('intent', 'sessionId');
  if (['close', 'confirmOpen'].includes(method)) keys.push('sessionId');
  if (Object.keys(input).some(key => !keys.includes(key))) fail('INVALID_RUNTIME_INPUT', '运行系统请求包含不支持的字段。');
  if (keys.includes('workId') && !id(input.workId)) fail('INVALID_RUNTIME_INPUT', '必须指定作品身份。');
  if (method === 'open') {
    if (!['new', 'resume', 'edit'].includes(input.intent)) fail('INVALID_RUNTIME_INPUT', '必须明确选择新开、继续或编辑。');
    if (input.intent === 'resume' ? !id(input.sessionId) : own(input, 'sessionId')) {
      fail('INVALID_RUNTIME_INPUT', '继续必须指定会话；新开和编辑不能携带会话身份。');
    }
  }
  if (['close', 'confirmOpen'].includes(method) && input.sessionId !== null && !id(input.sessionId)) {
    fail('INVALID_RUNTIME_INPUT', '必须指定会话身份；编辑视图使用 null。');
  }
  // 复制字段，避免调用方在异步回执返回前改变校验目标。不解析或改写原生 ID。
  return Object.fromEntries(keys.filter(key => own(input, key)).map(key => [key, input[key]]));
}
function validateReply(method, value, input, adapter) {
  if (method === 'getStatus') {
    checkIdentity(value, input, { required: true });
    if (!['starting', 'ready', 'stopped', 'error'].includes(value.state) || typeof value.label !== 'string') invalidReply(value);
    if (own(value, 'nativeHomeUrl') && typeof adapter.closeManager !== 'function') invalidReply(value);
    const optional = optionalFields(value, { version: 'string', message: 'string', nativeHomeUrl: 'string', licenseUrl: 'string', managerOpenRequired: 'boolean', managerActive: 'boolean' });
    if (optional.managerOpenRequired === true
      && (typeof adapter.openManager !== 'function' || typeof adapter.closeManager !== 'function')) invalidReply(value);
    for (const key of ['nativeHomeUrl', 'licenseUrl']) {
      if (own(optional, key)) viewOf({ url: optional[key] }, value);
    }
    return { runtimeId: value.runtimeId, state: value.state, label: value.label, ...optional };
  }
  if (method === 'listWorks' || method === 'listSessions') {
    if (!Array.isArray(value)) invalidReply(value);
    const seen = new Set();
    return value.map(row => {
      const sessions = method === 'listSessions';
      if (sessions && hasSessionWarningCode(row)) {
        if (!isSessionDirectoryWarning(row, input.runtimeId)) invalidReply(value);
        return { ...row };
      }
      checkIdentity(row, input, { work: sessions });
      const key = sessions ? 'sessionId' : 'workId';
      if (!id(row[key]) || seen.has(row[key]) || typeof row.title !== 'string'
        || (sessions && row.workId !== input.workId)) invalidReply(value);
      seen.add(row[key]);
      return sessions
        ? { sessionId: row.sessionId, workId: row.workId, title: row.title, ...optionalFields(row, { updatedAt: 'string', draftOnly: 'boolean', canResume: 'boolean' }, value) }
        : { workId: row.workId, title: row.title, ...optionalFields(row, { description: 'string', coverUrl: 'string', canEdit: 'boolean' }, value) };
    });
  }
  if (method === 'closeManager') {
    if (!object(value) || value.status !== 'closed') invalidReply(value);
    return { status: 'closed' };
  }
  if (method === 'openManager') {
    checkIdentity(value, input, { required: true });
    if (value.status !== 'mounting') invalidReply(value);
    return { runtimeId: value.runtimeId, status: value.status, view: viewOf(value.view, value) };
  }
  if (method === 'close') {
    checkIdentity(value, input, { work: true, session: true });
    if (value.status !== 'closed') invalidReply(value);
    return { status: 'closed' };
  }
  checkIdentity(value, input, { work: true, required: true });
  if (method === 'confirmOpen') {
    if (value.status !== 'ready' || value.sessionId !== input.sessionId) invalidReply(value);
  } else {
    if (!['ready', 'mounting'].includes(value.status)) invalidReply(value);
    if (value.status === 'mounting' && typeof adapter.confirmOpen !== 'function') invalidReply(value);
    if (input.intent === 'resume' && value.sessionId !== input.sessionId) invalidReply(value);
    if (input.intent !== 'edit' && !id(value.sessionId)) invalidReply(value);
    if (input.intent === 'edit' && value.sessionId != null && !id(value.sessionId)) invalidReply(value);
  }
  const result = { runtimeId: value.runtimeId, workId: value.workId, sessionId: value.sessionId ?? null, status: value.status };
  if (method === 'open' || own(value, 'view')) result.view = viewOf(value.view, value);
  return result;
}

/**
 * 聚合可信宿主 adapter：接受 adapter 数组，或以已批准 runtimeId 为键的对象。
 * 每个 adapter 必须声明与键一致的 runtimeId；允许暂未注册部分运行系统。
 * confirmOpen、closeManager 与 openManager 为可选方法；提供 nativeHomeUrl 时须实现 closeManager。
 * managerOpenRequired 状态为 true 时须同时实现 openManager 与 closeManager。管理动作只按 runtimeId 选择 adapter，不传作品或会话参数。
 * 方法只分发一次，不启动服务、不自动重试，不将 resume 变成 new。
 * adapter 抛出的原始错误原样向宿主传播；公开 HTTP 错误由 http-handler 屏蔽。
 */
export function createRuntimeGateway({ adapters } = {}) {
  if (!Array.isArray(adapters) && !object(adapters)) throw new TypeError('adapters must be an array or a runtime-keyed object');
  const registry = new Map();
  const entries = Array.isArray(adapters) ? adapters.map(adapter => [adapter?.runtimeId, adapter]) : Object.entries(adapters);
  for (const [runtimeId, adapter] of entries) {
    if (!SUPPORTED_RUNTIME_IDS.includes(runtimeId) || !object(adapter) || adapter.runtimeId !== runtimeId || registry.has(runtimeId)) {
      throw new TypeError('Each adapter must have a unique, matching approved runtimeId');
    }
    if (requiredMethods.some(method => typeof adapter[method] !== 'function')
      || optionalMethods.some(method => adapter[method] !== undefined && typeof adapter[method] !== 'function')) throw new TypeError('Adapter methods do not implement runtime interface v1');
    registry.set(runtimeId, adapter);
  }
  return Object.freeze(Object.fromEntries(RUNTIME_METHODS.map(method => [method, async supplied => {
    const input = validateInput(method, supplied);
    const adapter = registry.get(input.runtimeId);
    if (!adapter) fail('RUNTIME_UNAVAILABLE', '运行系统尚未接入。', 503);
    if (typeof adapter[method] !== 'function') fail('RUNTIME_METHOD_UNSUPPORTED', '运行系统不支持此操作。', 501);
    const { runtimeId, ...nativeInput } = input;
    const value = ['getStatus', 'listWorks', 'closeManager', 'openManager'].includes(method)
      ? await adapter[method]() : await adapter[method](nativeInput);
    return validateReply(method, value, input, adapter);
  }])));
}

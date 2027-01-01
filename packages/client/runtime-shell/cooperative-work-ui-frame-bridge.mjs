import { createWorkUiClient } from '../../cooperative-rp-runtime/work-ui-client.mjs';
import { nativeViewUrl } from './view-policy.mjs';

const rpcMethods = ['describe', 'read', 'submit', 'readRequest'];
const bindingKeys = ['workId', 'workVersion', 'instanceId', 'surfaceId'];
const prefix = 'cooperative-work-ui-frame@1';
const clone = value => structuredClone(value);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const same = (a, b) => a && Object.keys(a).length === 4 && bindingKeys.every(key => a[key] === b[key]);
const errorValue = error => ({ code: error.code ?? 'WORK_UI_BRIDGE_FAILED', message: error.message,
  ...(error.retryable === undefined ? {} : { retryable: error.retryable }) });
const errorFrom = value => Object.assign(new Error(value.message), value);
export function validateCooperativeWorkUiFrameGrant(binding, channelId) {
  createWorkUiClient({ binding, actions: [], views: [], transport: {} });
  if (typeof channelId !== 'string' || !channelId.trim()) fail('WORK_UI_CHANNEL_INVALID', '须提供当前批准文档的通道身份。');
  return clone(binding);
}
function exact(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function allowed(method, input, binding) {
  const extras = { describe: [], read: ['viewId'], submit: ['requestId', 'operation'], readRequest: ['requestId'] };
  if (!Object.hasOwn(extras, method) || !exact(input, ['binding', ...extras[method]]) || !same(input.binding, binding))
    fail('WORK_UI_BRIDGE_INPUT_DENIED', '作品界面请求不属于该获准表面。');
  if (method === 'submit' && !exact(input.operation, ['id', 'actionId', 'args']))
    fail('WORK_UI_BRIDGE_INPUT_DENIED', '程序动作只能携带原operation身份和参数。');
}

/** Four narrow RPCs forwarded by the authenticated shell. In-flight sets are transient message correlation only. */
export function createCooperativeWorkUiFrameHost({ window: host, frame, binding, channelId, documentUrl,
  shellOrigin = host.location.origin, service, makeId = () => host.crypto.randomUUID() }) {
  const fixed = validateCooperativeWorkUiFrameGrant(binding, channelId), url = nativeViewUrl(documentUrl, shellOrigin), origin = new URL(url).origin;
  if (!frame?.contentWindow || frame.src !== url || rpcMethods.some(method => typeof service?.[method] !== 'function'))
    fail('WORK_UI_FRAME_INVALID', '须提供当前批准原文档及四方法transport。');
  const target = frame.contentWindow, active = new Set(), controls = new Map();
  let prepared = false, disposed = false;
  const current = () => !disposed && frame.contentWindow === target && frame.src === url;
  const post = value => target.postMessage({ ...value, channelId, binding: clone(fixed) }, origin);
  async function receive(event) {
    const data = event.data;
    if (!current() || event.source !== target || event.origin !== origin || data?.channelId !== channelId) return;
    if (data.type === `${prefix}:control-reply` && same(data.binding, fixed)) {
      const waiter = controls.get(data.id); if (!waiter) return;
      controls.delete(data.id); data.ok === true ? waiter.resolve(data.value) : waiter.reject(errorFrom(data.error)); return;
    }
    if (data.type !== `${prefix}:request` || typeof data.id !== 'string' || !data.id) return;
    if (active.has(data.id)) return; // The original request is already pending; never dispatch it twice.
    active.add(data.id);
    try {
      if (prepared) fail('WORK_UI_CLOSING', '作品正在保存退出，请保留原界面。');
      allowed(data.method, data.input, fixed);
      const value = await service[data.method](clone(data.input));
      if (current()) post({ type: `${prefix}:reply`, id: data.id, ok: true, value });
    } catch (error) { if (current()) post({ type: `${prefix}:reply`, id: data.id, ok: false, error: errorValue(error) }); }
    finally { active.delete(data.id); }
  }
  host.addEventListener('message', receive);
  function control(method) {
    if (!current()) fail('WORK_UI_FRAME_RETIRED', '原作品文档已经改变。');
    const id = makeId();
    return new Promise((resolve, reject) => {
      controls.set(id, { resolve, reject }); post({ type: `${prefix}:control`, id, method });
    }).then(value => {
      const [key, expected] = { refresh: ['refreshed', true], prepareClose: ['prepared', true], resume: ['prepared', false], dispose: ['disposed', true] }[method];
      if (!exact(value, [key]) || value[key] !== expected) fail('WORK_UI_CONTROL_REPLY_INVALID', '作品文档未确认该生命周期动作。');
      return value;
    });
  }
  return {
    async refresh() { return control('refresh'); },
    async prepareClose() {
      if (active.size || controls.size) fail('WORK_UI_ACTION_PENDING', '作品RPC仍在处理，请先收束原动作。');
      const value = await control('prepareClose'); prepared = true; return value;
    },
    async resume() { const value = await control('resume'); prepared = false; return value; },
    async dispose() {
      if (active.size || controls.size || !prepared) fail('WORK_UI_ACTION_PENDING', '先由原界面准备并完成真实保存关闭，再撤作品文档。');
      const value = await control('dispose'); disposed = true; host.removeEventListener('message', receive); return value;
    },
    getSnapshot: () => ({ prepared, disposed, inFlightRpc: active.size, inFlightControl: controls.size }),
  };
}

/** Runs inside the isolated work document; parent owns authenticated fetch. */
export function createCooperativeWorkUiFrameService({ window: host, binding, channelId, parentOrigin,
  makeId = () => host.crypto.randomUUID() }) {
  const fixed = validateCooperativeWorkUiFrameGrant(binding, channelId);
  if (new URL(parentOrigin).origin !== parentOrigin || parentOrigin === host.location.origin)
    fail('WORK_UI_PARENT_INVALID', '须提供独立客户端的准确来源。');
  const pending = new Map(); let disposed = false;
  function receive(event) {
    const data = event.data;
    if (event.source !== host.parent || event.origin !== parentOrigin || data?.channelId !== channelId
      || data.type !== `${prefix}:reply` || !same(data.binding, fixed)) return;
    const waiter = pending.get(data.id); if (!waiter) return;
    pending.delete(data.id); data.ok === true ? waiter.resolve(data.value) : waiter.reject(errorFrom(data.error));
  }
  host.addEventListener('message', receive);
  return {
    ...Object.fromEntries(rpcMethods.map(method => [method, input => {
      if (disposed) fail('WORK_UI_BRIDGE_CLOSED', '作品文档transport已关闭。');
      allowed(method, input, fixed); const id = makeId();
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          host.parent.postMessage({ type: `${prefix}:request`, channelId, id, method, input: clone(input) }, parentOrigin);
        } catch (error) {
          // A synchronous clone/send failure never dispatched this correlation.
          pending.delete(id); reject(error);
        }
      });
    }])),
    dispose() {
      if (pending.size) fail('WORK_UI_ACTION_PENDING', '作品RPC尚未返回，请保留原文档。');
      disposed = true; host.removeEventListener('message', receive);
    },
    getSnapshot: () => ({ disposed, inFlightRpc: pending.size }),
  };
}

export const COOPERATIVE_WORK_UI_FRAME_PROTOCOL = prefix;

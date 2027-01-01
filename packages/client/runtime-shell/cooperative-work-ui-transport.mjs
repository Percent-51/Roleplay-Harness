import { createWorkUiClient } from '../../cooperative-rp-runtime/work-ui-client.mjs';

export const COOPERATIVE_WORK_UI_ENDPOINT = '/api/cooperative-work-ui';
const methods = ['describe', 'read', 'submit', 'readRequest'];
const keys = ['workId', 'workVersion', 'instanceId', 'surfaceId'];
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

/** The existing shell-authenticated JSON convention; no gameplay queue, retries, or credentials in payloads. */
export function createCooperativeWorkUiHttpService({ fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch required');
  return Object.fromEntries(methods.map(method => [method, async input => {
    const response = await fetchImpl(COOPERATIVE_WORK_UI_ENDPOINT, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, input }) });
    let reply;
    try { reply = await response.json(); }
    catch (cause) { throw Object.assign(new Error('无法读取作品界面回执。', { cause }), { code: 'INVALID_HTTP_REPLY' }); }
    if (!response.ok || reply?.ok !== true) {
      const message = reply?.error?.message ?? `作品界面请求失败（HTTP ${response.status}）。`;
      throw Object.assign(new Error(message), { code: reply?.error?.code ?? 'RUNTIME_HTTP_ERROR',
        publicMessage: message, retryable: reply?.error?.retryable === true });
    }
    return reply.value;
  }]));
}

/** Describe only an explicit attached surface, then hand the incumbent SDK its original transport shape. */
export async function connectCooperativeWorkUiSurface({ binding, service = createCooperativeWorkUiHttpService() }) {
  // Use the original SDK binding contract before dispatch. It does not perform IO or create world state.
  createWorkUiClient({ binding, actions: [], views: [], transport: service });
  const fixed = structuredClone(binding), value = await service.describe({ binding: structuredClone(fixed) });
  if (!value?.binding || Object.keys(value.binding).length !== keys.length || keys.some(key => value.binding[key] !== fixed[key]))
    fail('WORK_UI_BINDING_MISMATCH', '作品界面公告不属于当前作品、版本与存档。');
  if (Object.keys(value).some(key => !['binding', 'actions', 'views'].includes(key))
    || ['actions', 'views'].some(key => !Array.isArray(value[key]) || value[key].some(id => typeof id !== 'string' || !id.trim())))
    fail('WORK_UI_DESCRIPTOR_INVALID', '作品界面公告格式无效。');
  return { binding: structuredClone(fixed), actions: [...value.actions], views: [...value.views], transport: {
    read: input => service.read(input), submit: input => service.submit(input), readRequest: input => service.readRequest(input),
  } };
}

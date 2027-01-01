import { createCooperativeWorkUiFrameService, COOPERATIVE_WORK_UI_FRAME_PROTOCOL as protocol } from './cooperative-work-ui-frame-bridge.mjs';
import { validateYunyangComposedGrants, sameBinding, exact, fail } from './yunyang-composed-grants.product-0.1.mjs';
import { nativeViewUrl } from './view-policy.mjs';

/** Three original authenticated channels share one document lifecycle. */
export function createYunyangComposedFrameHost(options) {
  const grants = validateYunyangComposedGrants(options.grants), { window, frame, documentUrl, service } = options;
  const url = nativeViewUrl(documentUrl, options.shellOrigin ?? window.location.origin);
  if (!frame?.contentWindow || frame.src !== url || ['describe', 'read', 'submit', 'readRequest'].some(method => typeof service?.[method] !== 'function')) fail('WORK_UI_FRAME_INVALID', '须提供获准组合文档与原四方法transport。');
  const origin = new URL(url).origin, source = frame.contentWindow, active = new Map(), controls = new Map();
  let disposed = false, prepared = false, sequence = 0;
  const preparedRows = new Set(), disposedRows = new Set();
  const grant = data => Object.values(grants).find(row => data?.channelId === row.channelId
    && sameBinding(data.type === `${protocol}:request` ? data.input?.binding : data.binding, row.binding));
  const current = () => !disposed && frame.contentWindow === source && frame.src === documentUrl;
  function post(row, value) { source.postMessage({ ...value, binding: row.binding, channelId: row.channelId }, origin); }
  async function receive(event) {
    if (!current() || event.source !== source || event.origin !== origin) return;
    const data = event.data, row = grant(data); if (!row) return;
    if (data.type === `${protocol}:control-reply`) {
      const waiter = controls.get(data.id); if (!waiter || waiter.row !== row) return;
      controls.delete(data.id); data.ok === true ? waiter.resolve(data.value) : waiter.reject(Object.assign(new Error(data.error?.message), data.error)); return;
    }
    if (data.type !== `${protocol}:request` || typeof data.id !== 'string' || !data.id) return;
    const key = `${row.channelId}:${data.id}`; if (active.has(key)) return;
    active.set(key, data.method);
    try {
      if (prepared) fail('WORK_UI_CLOSING', '组合文档正在保存退出。');
      const extras = { describe: [], read: ['viewId'], submit: ['requestId', 'operation'], readRequest: ['requestId'] };
      if (!Object.hasOwn(extras, data.method) || !sameBinding(data.input?.binding, row.binding)
        || !exact(data.input, ['binding', ...extras[data.method]])) fail('WORK_UI_BRIDGE_INPUT_DENIED', '原四wire不接受额外字段或错binding。');
      if (data.method === 'submit' && (!data.input.operation || Object.keys(data.input.operation).length !== 3
        || !['id', 'actionId', 'args'].every(key => Object.hasOwn(data.input.operation, key)))) fail('WORK_UI_BRIDGE_INPUT_DENIED', '动作须为原operation。');
      const value = await service[data.method](structuredClone(data.input)); if (current()) post(row, { type: `${protocol}:reply`, id: data.id, ok: true, value });
    } catch (error) { if (current()) post(row, { type: `${protocol}:reply`, id: data.id, ok: false, error: { code: error.code, message: error.message } }); }
    finally { active.delete(key); }
  }
  window.addEventListener('message', receive);
  async function control(method, rows = Object.values(grants)) {
    if (!current()) fail('WORK_UI_FRAME_RETIRED', '组合文档身份已改变。');
    for (const row of rows) {
      const id = `composed-control-${++sequence}`;
      const value = await new Promise((resolve, reject) => { controls.set(id, { row, resolve, reject }); post(row, { type: `${protocol}:control`, id, method }); });
      const [key, expected] = { refresh: ['refreshed', true], prepareClose: ['prepared', true], resume: ['prepared', false], dispose: ['disposed', true] }[method];
      if (!value || Object.keys(value).length !== 1 || value[key] !== expected) fail('WORK_UI_CONTROL_REPLY_INVALID', '组合文档未确认原生命周期动作。');
    }
  }
  async function prepareRow(row) {
    // Only original pure reads may drain inside the document's shared prepare.
    if ([...active.values()].some(method => method !== 'read')) fail('WORK_UI_ACTION_PENDING', '三个通道尚有动作或请求查询。');
    await control('prepareClose', [row]);
    if (active.size) fail('WORK_UI_ACTION_PENDING', '三个通道尚有RPC。');
    preparedRows.add(row.channelId); if (preparedRows.size === 3) prepared = true;
  }
  async function resumeRow(row) { await control('resume', [row]); preparedRows.delete(row.channelId); disposedRows.delete(row.channelId); prepared = false; }
  async function disposeRow(row) {
    if (!prepared || active.size) fail('WORK_UI_ACTION_PENDING', '三个通道须全部准备并完成原保存。');
    await control('dispose', [row]); disposedRows.add(row.channelId);
    if (disposedRows.size === 3) { disposed = true; window.removeEventListener('message', receive); }
  }
  const channels = Object.fromEntries(Object.entries({ program: 'phone', city: 'map', messages: 'messages' }).map(([name, key]) => [name, {
    prepareClose: () => prepareRow(grants[key]), resume: () => resumeRow(grants[key]), dispose: () => disposeRow(grants[key]),
  }]));
  const resume = async () => { await control('resume'); preparedRows.clear(); disposedRows.clear(); prepared = false; };
  return {
    channels,
    async refresh() { await control('refresh', [Object.values(grants)[0]]); },
    async prepareClose() {
      if (controls.size || [...active.values()].some(method => method !== 'read')) fail('WORK_UI_ACTION_PENDING', '三个通道尚有动作、请求查询或控制动作。');
      try { for (const row of Object.values(grants)) await prepareRow(row); }
      catch (error) { try { await resume(); } catch (resumeError) { error.resumeError = resumeError; } throw error; }
    },
    resume,
    async dispose() {
      if (!prepared || active.size || controls.size) fail('WORK_UI_ACTION_PENDING', '三个通道须全部准备并完成保存后撤。');
      try { for (const row of Object.values(grants)) await disposeRow(row); }
      catch (error) { try { await resume(); } catch (resumeError) { error.resumeError = resumeError; } throw error; }
    },
    getSnapshot: () => ({ disposed, prepared, inFlightRpc: active.size, inFlightControl: controls.size }),
  };
}

export function createYunyangComposedFrameServices({ window, grants, parentOrigin, makeId }) {
  const fixed = validateYunyangComposedGrants(grants);
  return Object.fromEntries(Object.entries(fixed).map(([key, grant]) => [key,
    createCooperativeWorkUiFrameService({ window, ...grant, parentOrigin, makeId })]));
}
export function installYunyangComposedControls({ window, grants, parentOrigin, controller, services, ui, onError = () => {} }) {
  const fixed = validateYunyangComposedGrants(grants), preparedChannels = new Set(), disposedChannels = new Set();
  function checkIdle() { if (Object.values(services).some(service => service.getSnapshot().inFlightRpc)) fail('WORK_UI_ACTION_PENDING', '三个通道尚有RPC，请保留原文档。'); }
  const operations = {
    async refresh() { await controller.read(); return { refreshed: true }; },
    prepareClose(channel) { checkIdle(); controller.prepareClose(); ui.setInert(true); preparedChannels.add(channel); return { prepared: true }; },
    resume() { if (controller.getSnapshot().disposed) fail('WORK_UI_CLOSED', '组合文档已撤销'); preparedChannels.clear(); disposedChannels.clear(); controller.resume(); ui.setInert(false); return { prepared: false }; },
    dispose(channel) {
      checkIdle(); if (preparedChannels.size !== 3) fail('WORK_UI_ACTION_PENDING', '须全部通道共同准备。');
      // Each acknowledgement is correlated, but actual removal is atomic after all three votes.
      disposedChannels.add(channel);
      if (disposedChannels.size === 3) { ui.dispose(); controller.dispose(); Object.values(services).forEach(service => service.dispose()); window.removeEventListener('message', receive); }
      return { disposed: true };
    },
  };
  async function receive(event) {
    const data = event.data;
    if (event.source !== window.parent || event.origin !== parentOrigin || data?.type !== `${protocol}:control` || typeof data.id !== 'string') return;
    const grant = Object.values(fixed).find(row => row.channelId === data.channelId && sameBinding(data.binding, row.binding));
    if (!grant || !Object.hasOwn(operations, data.method)) return;
    let result;
    try { result = { ok: true, value: await operations[data.method](data.channelId) }; }
    catch (error) { onError(error); result = { ok: false, error: { code: error.code ?? 'WORK_UI_BRIDGE_FAILED', message: error.message } }; }
    window.parent.postMessage({ type: `${protocol}:control-reply`, channelId: grant.channelId, binding: grant.binding, id: data.id, ...result }, parentOrigin);
  }
  window.addEventListener('message', receive);
  return { remove() { window.removeEventListener('message', receive); } };
}

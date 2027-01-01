import { nativeViewUrl } from './view-policy.mjs';
import { connectCooperativeWorkUiSurface } from './cooperative-work-ui-transport.mjs';
import { createCooperativeWorkUiFrameService, validateCooperativeWorkUiFrameGrant, COOPERATIVE_WORK_UI_FRAME_PROTOCOL as protocol } from './cooperative-work-ui-frame-bridge.mjs';

const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const bindingKeys = ['workId', 'workVersion', 'instanceId', 'surfaceId'];
const same = (a, b) => a && Object.keys(a).length === 4 && bindingKeys.every(key => a[key] === b[key]);
const html = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');

/** A resource for the already-authorized native document host, not a guessed URL or a second app. */
export function createCooperativeWorkDocument({ binding, channelId, shellOrigin, documentUrl, moduleUrl, title }, mountExport) {
  validateCooperativeWorkUiFrameGrant(binding, channelId);
  if (new URL(shellOrigin).origin !== shellOrigin) fail('WORK_UI_PARENT_INVALID', '须提供客户端的准确来源。');
  const document = nativeViewUrl(documentUrl, shellOrigin), module = nativeViewUrl(moduleUrl, shellOrigin);
  if (new URL(document).origin !== new URL(module).origin) fail('WORK_UI_RESOURCE_ORIGIN', '作品文档和模块须属于同一批准来源。');
  if (typeof title !== 'string' || !title.trim()) fail('WORK_UI_RESOURCE_TITLE', '须提供原作品标题。');
  const config = { binding, channelId, parentOrigin: shellOrigin };
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${html(title)}</title></head><body><p id="work-status" role="status">正在连接原作品界面…</p><div id="work"></div><script type="module">import { ${mountExport} } from ${json(module)};
window.__RPH_WORK_UI_DOCUMENT__ = await ${mountExport}({window,root:document.getElementById('work'),status:document.getElementById('work-status'),...${json(config)}});</script></body></html>`;
}

// Original DSH CardStage layout shape; layout is display-only and still comes from the exact parent.
function validLayout(data) {
  return data?.type === 'runtime-surface-layout' && ['width', 'height'].every(key => Number.isFinite(data[key]) && data[key] >= 0) &&
    data.column && ['left', 'right', 'top', 'bottom'].every(key => Number.isFinite(data.column[key])) &&
    ['light', 'dark'].includes(data.scheme) && typeof data.visible === 'boolean' && typeof data.reducedMotion === 'boolean';
}

export async function mountCooperativeWorkDocumentLifecycle({ window: host, root, status, binding, channelId, parentOrigin, makeId }, mountUi) {
  const service = createCooperativeWorkUiFrameService({ window: host, binding, channelId, parentOrigin, makeId });
  let ui, opening = null, refreshes = 0, prepared = false, disposed = false, visible = true;
  const show = error => { status.hidden = false; status.setAttribute('role', 'alert'); status.textContent = `${error.code ?? 'WORK_UI_BRIDGE_FAILED'}: ${error.message}`; };
  const resize = () => {
    const height = root.getBoundingClientRect().height;
    if (Number.isFinite(height) && height > 0) host.parent.postMessage({ type: 'runtime-surface-resize', height: Math.ceil(height) }, parentOrigin);
  };
  function active() {
    if (disposed) fail('WORK_UI_CLOSED', '原作品文档已经关闭。');
    if (prepared) fail('WORK_UI_CLOSING', '原作品文档正在保存关闭，不能启动新读取。');
  }
  async function openUi() {
    const owner = (async () => {
      const surface = await connectCooperativeWorkUiSurface({ binding, service });
      active();
      try {
        const created = await mountUi({ window: host, root, surface, makeId, onFrame: resize });
        active(); ui = created;
      } catch (error) {
        // Only this opening owner may retain the original partial UI and its cleanup handle.
        if (!disposed && error.workUi) ui = error.workUi;
        throw error;
      }
    })();
    opening = owner;
    try { await owner; } finally { if (opening === owner) opening = null; }
  }
  async function refresh() {
    active(); refreshes++;
    try {
      // Even if mount has already allocated a partial UI, wait for its single opening owner.
      const earlier = opening;
      if (earlier) {
        await earlier; active(); await ui.refresh();
      } else if (ui) await ui.refresh();
      else await openUi();
      status.hidden = true; resize(); return { refreshed: true };
    } catch (error) { show(error); throw error; }
    finally { refreshes--; }
  }
  function prepareClose() {
    if (disposed) fail('WORK_UI_CLOSED', '原作品文档已经关闭。');
    const state = ui?.controller.getSnapshot();
    if (opening || refreshes || service.getSnapshot().inFlightRpc || state?.busy || state?.pendingRequestId)
      fail('WORK_UI_ACTION_PENDING', '原动作尚未收束，请保留同一作品界面核对。');
    prepared = true; root.inert = true; return { prepared: true };
  }
  function resume() { if (disposed) fail('WORK_UI_CLOSED', '原作品文档已经关闭。'); prepared = false; root.inert = !visible; return { prepared: false }; }
  function dispose() {
    if (disposed) return { disposed: true };
    if (!prepared) fail('WORK_UI_ACTION_PENDING', '须先准备原文档，并由原宿主完成保存关闭。');
    if (opening || refreshes || service.getSnapshot().inFlightRpc) fail('WORK_UI_ACTION_PENDING', '作品读取或RPC尚未返回，不能撤文档。');
    ui?.dispose(); service.dispose(); disposed = true;
    host.removeEventListener('message', receive); observer?.disconnect(); status.remove(); return { disposed: true };
  }
  const operations = { refresh, prepareClose, resume, dispose };
  async function receive(event) {
    const data = event.data;
    if (event.source !== host.parent || event.origin !== parentOrigin || disposed) return;
    if (validLayout(data)) { root.dataset.scheme = data.scheme; visible = data.visible; root.inert = prepared || !visible; resize(); return; }
    if (data?.type !== `${protocol}:control` || data.channelId !== channelId || !same(data.binding, binding)
      || typeof data.id !== 'string' || !Object.hasOwn(operations, data.method)) return;
    let reply;
    try { reply = { ok: true, value: await operations[data.method]() }; }
    catch (error) { show(error); reply = { ok: false, error: { code: error.code ?? 'WORK_UI_BRIDGE_FAILED', message: error.message } }; }
    host.parent.postMessage({ type: `${protocol}:control-reply`, channelId, binding: structuredClone(binding), id: data.id, ...reply }, parentOrigin);
  }
  host.addEventListener('message', receive);
  const observer = typeof host.ResizeObserver === 'function' ? new host.ResizeObserver(resize) : null;
  observer?.observe(root);
  // Initial read failure is visible and recoverable on this document; no remount, fallback data or automatic retry.
  try { await refresh(); } catch { /* refresh retains the original error and recovery handle. */ }
  host.parent.postMessage({ type: 'runtime-surface-layout-request' }, parentOrigin);
  return { refresh, prepareClose, resume, dispose, getSnapshot: () => ({ prepared, disposed, ui: ui?.controller.getSnapshot() ?? null }) };
}

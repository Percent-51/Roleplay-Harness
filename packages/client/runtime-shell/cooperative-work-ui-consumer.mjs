import { createWorkUiClient } from '../../cooperative-rp-runtime/work-ui-client.mjs';
import { createWorkUiReadProjection } from '../../cooperative-rp-runtime/work-ui-read-projection.mjs';
import { nativeViewUrl } from './view-policy.mjs';

const clone = value => structuredClone(value);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const sameBinding = (a, b) => ['workId', 'workVersion', 'instanceId', 'surfaceId'].every(key => a?.[key] === b?.[key]);

/** A granted current panel, not an MVU updater, new ledger, or narrative parser. */
export function createCommittedWorkUiController({ surface, viewId, catalogViewId, additionalViewIds = [], project, makeId }) {
  const client = createWorkUiClient({ ...surface, ...(makeId ? { makeId } : {}) });
  const display = createWorkUiReadProjection({ client, viewId, project });
  const extraViewIds = [...new Set(additionalViewIds)].filter(id => id !== viewId && id !== catalogViewId);
  const listeners = new Set();
  let state = { frame: null, catalog: null, ...(extraViewIds.length ? { views: null } : {}),
    busy: false, pendingRequestId: null, outcome: null, error: null };
  let disposed = false, reading = null;
  const open = () => { if (disposed) fail('WORK_UI_CLOSED', '作品界面已关闭。'); };
  const publish = patch => {
    if (disposed) return;
    state = { ...state, ...patch };
    for (const fn of listeners) fn(clone(state));
  };
  async function read() {
    open();
    // A read already in flight may have captured data before this explicit refresh/terminal.
    // Drain that exact task first; its original rejection remains this caller's error.
    const earlier = reading;
    if (earlier) await earlier;
    open();
    // Other callers waiting on the same earlier task may share the newly started pair.
    if (reading) return reading;
    reading = (async () => {
      try {
        let primary;
        const frame = extraViewIds.length ? await createWorkUiReadProjection({
          client: { async read(id) { primary = await client.read(id); return primary; } }, viewId, project,
        }).read() : await display.read();
        const catalog = catalogViewId ? await client.read(catalogViewId) : null;
        if (catalog && (!sameBinding(catalog.binding, frame.binding) || catalog.version !== frame.version))
          fail('WORK_UI_READ_VERSION_MISMATCH', '商城与当前变量不属于同一次提交，请明确重读。');
        // 原 program11 各公开页共用已提交版本；不发布部分刷新结果。
        const views = {};
        if (extraViewIds.length) {
          views[viewId] = primary;
          if (catalog) views[catalogViewId] = catalog;
          for (const id of extraViewIds) {
            const view = await client.read(id);
            if (!sameBinding(view.binding, frame.binding) || view.version !== frame.version)
              fail('WORK_UI_READ_VERSION_MISMATCH', '公开页面不属于同一次提交，请明确重读。');
            views[id] = view;
          }
        }
        if (!disposed) publish({ frame, catalog: catalog?.data ?? null,
          ...(extraViewIds.length ? { views } : {}), error: null });
        return clone(frame);
      } catch (error) { publish({ error: { code: error.code, message: error.message } }); throw error; }
      finally { reading = null; }
    })();
    return reading;
  }
  async function settle(outcome) {
    const terminal = ['completed', 'failed', 'cancelled'].includes(outcome.status);
    publish({ outcome, pendingRequestId: terminal ? null : outcome.requestId, error: null });
    if (terminal) await read();
    return outcome;
  }
  async function act(actionId, args) {
    open();
    if (state.busy || state.pendingRequestId) fail('WORK_UI_ACTION_PENDING', '请先核对原动作，不能重复提交。');
    publish({ busy: true, error: null });
    try { return await settle(await client.act(actionId, args)); }
    catch (error) {
      publish({ pendingRequestId: error.requestId ?? state.pendingRequestId,
        error: { code: error.code, message: error.message, ...(error.cause?.message ? { cause: error.cause.message } : {}) } });
      throw error;
    } finally { publish({ busy: false }); }
  }
  async function recover() {
    open();
    if (state.busy || !state.pendingRequestId) fail('WORK_UI_REQUEST_NOT_PENDING', '没有可核对的原动作。');
    const requestId = state.pendingRequestId;
    publish({ busy: true, error: null });
    try { return await settle(await client.recover(requestId)); }
    catch (error) { publish({ error: { code: error.code, message: error.message } }); throw error; }
    finally { publish({ busy: false }); }
  }
  return {
    read, act, recover,
    getSnapshot: () => clone(state),
    subscribe(fn) { open(); listeners.add(fn); return () => listeners.delete(fn); },
    dispose() {
      if (state.busy || state.pendingRequestId) fail('WORK_UI_ACTION_PENDING', '原动作尚未收束，请保留作品界面核对。');
      disposed = true; listeners.clear();
    },
  };
}

/** Use the incumbent WorkLayers/WorkFrame path; never attach latest variables to old messages. */
export function projectCurrentWorkUiLayer(snapshot, { binding, workVersion, documentUrl, shellOrigin, title, hudWidth = 360 }) {
  if (!sameBinding(binding, { ...binding, workVersion, instanceId: snapshot?.sessionId, workId: snapshot?.workId }))
    fail('WORK_UI_BINDING_MISMATCH', '作品面不属于当前版本与存档。');
  if (snapshot.runtimeId !== 'cooperative-rp-runtime') fail('WORK_UI_RUNTIME_MISMATCH', '程序面只接已准 Living-World 作品。');
  if (snapshot.layers?.some(layer => layer.placement === 'hud')) fail('WORK_UI_HUD_OCCUPIED', '原作品已有HUD，不能覆盖。');
  const url = nativeViewUrl(documentUrl, shellOrigin);
  return { ...snapshot, layers: [...(snapshot.layers ?? []), {
    layerId: `work-ui:${binding.surfaceId}`, placement: 'hud', hudWidth,
    surface: { kind: 'frame', url, title },
  }] };
}

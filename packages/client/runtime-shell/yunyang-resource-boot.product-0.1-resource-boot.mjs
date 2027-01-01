import { createYunyangSelectionHttpPort, createYunyangSelectionService } from './yunyang-composed-selection.product-0.1.mjs';
import { createCooperativeWorkUiHttpService } from './cooperative-work-ui-transport.mjs';
import { exact, validateSelectionBinding, validateConfirmedSelection, validateYunyangComposedResource, fail, YUNYANG_COMPOSED_WORK, YUNYANG_CHANNEL_IDS } from './yunyang-composed-grants.product-0.1.mjs';
import { resumePlayerSession } from './resume-player-session.mjs';

const endpoint = '/api/cooperative-work-ui';
const keys = ['runtimeId', 'workId', 'sessionId'];
export const isYunyangComposedTarget = target => target?.runtimeId === 'cooperative-rp-runtime' && target.workId === YUNYANG_COMPOSED_WORK;
const sameTarget = (a, b) => Boolean(a && b && keys.every(key => a[key] === b[key]));
function targetInput(target) {
  if (!exact(target, keys) || !isYunyangComposedTarget(target) || typeof target.sessionId !== 'string' || !target.sessionId.trim())
    fail('WORK_UI_BINDING_MISMATCH', '请明确选择完整云养的准确存档。');
  return structuredClone(target);
}
export function sameYunyangResource(a, b) {
  return Boolean(a && b && a.format === b.format && a.runtimeId === b.runtimeId && a.shellOrigin === b.shellOrigin
    && a.document.url === b.document.url && a.document.moduleUrl === b.document.moduleUrl
    && sameTarget(a.target, b.target) && a.target.intent === b.target.intent
    && ['program', 'city', 'messages'].every(name => a.channels[name].channelId === b.channels[name].channelId
      && ['workId', 'workVersion', 'instanceId', 'surfaceId'].every(key => a.channels[name].binding[key] === b.channels[name].binding[key])
      && ['actions', 'views'].every(key => a.channels[name][key].length === b.channels[name][key].length
        && a.channels[name][key].every((value, index) => value === b.channels[name][key][index]))));
}
export function assertYunyangResourceMatches(resource, target, descriptors) {
  const value = validateYunyangComposedResource(resource);
  if (Object.entries(YUNYANG_CHANNEL_IDS).some(([name,id]) => value.channels[name].channelId !== id))
    fail('WORK_UI_BINDING_MISMATCH', '资源须供原三个固定channel。');
  if (!sameTarget(value.target, target) || descriptors && Object.entries(descriptors).some(([name, descriptor]) =>
    ['workId', 'workVersion', 'instanceId', 'surfaceId'].some(key => value.channels[name].binding[key] !== descriptor.binding[key])
    || ['actions', 'views'].some(key => value.channels[name][key].length !== descriptor[key].length
      || value.channels[name][key].some((item, index) => item !== descriptor[key][index]))))
    fail('WORK_UI_BINDING_MISMATCH', '资源不是这次明确选择的原档与三个descriptor。');
  return value;
}

/** Optional fields on the incumbent boot only. Construction performs no HTTP or model work. */
export function createConfiguredYunyangResourceOptions({ boot = globalThis.__RPH_COOPERATIVE_WORK_UI__, fetchImpl = globalThis.fetch } = {}) {
  const selection = boot?.selection, composed = boot?.composed;
  const result = { yunyangComposedResource: undefined };
  const validEndpoint = cap => cap?.enabled === true && cap.endpoint === endpoint;
  if (validEndpoint(selection)) {
    validateSelectionBinding(selection.binding);
    result.yunyangSelectionService = createYunyangSelectionService({ capability: selection, port: createYunyangSelectionHttpPort({ fetchImpl }) });
  }
  if (validEndpoint(composed) && composed.selectionResourceMethod === 'selectionResourceRead' && composed.sessionResourceMethod === 'sessionResourceRead') {
    const port = createYunyangSelectionHttpPort({ fetchImpl });
    result.yunyangComposedCapability = Object.freeze({ enabled: true, runtimeId: 'cooperative-rp-runtime', endpoint });
    result.yunyangComposedService = createCooperativeWorkUiHttpService({ fetchImpl });
    result.resolveYunyangComposedResource = async confirmed => {
      const fixed = validateConfirmedSelection(confirmed, confirmed?.requestId);
      if (typeof fixed.requestId !== 'string' || !fixed.requestId.trim()) fail('YUNYANG_SELECTION_RESULT', '原确认缺准确requestId。');
      const value = await port.selectionResourceRead({ binding: fixed.binding, requestId: fixed.requestId });
      return assertYunyangResourceMatches(value, fixed.target, fixed.descriptors);
    };
    result.resolveYunyangSessionResource = async target => {
      const fixed = targetInput(target), value = await port.sessionResourceRead({ target: fixed });
      return assertYunyangResourceMatches(value, fixed);
    };
  }
  return result;
}

/** One explicit selection owner around the incumbent controller. Never creates a controller or loosens its open/close gates. */
export function createYunyangResourceSelection({ controller, page, initialResource, resolveConfirmation, resolveSession }) {
  const listeners = new Set(); let revision = 0, committing = false, installed = initialResource ?? null;
  let state = { target: null, ready: false, busy: false, error: null };
  const publish = patch => { state = { ...state, ...patch }; for (const listener of listeners) listener(); };
  const current = owner => owner === revision;
  const failure = (code, message) => ({ code, message });
  function invalidate() { ++revision; publish({ target: null, ready: false, busy: false, error: null }); }
  function canDismissError(error = state.error) {
    const snapshot = controller.getSnapshot();
    return Boolean(error?.code === 'WORK_UI_RESOURCE_UNAVAILABLE' && error === state.error && !error.unknown && !state.busy && !committing
      && !snapshot.operation && !snapshot.playOperation && !snapshot.manager && !snapshot.active
      && !snapshot.stale && !snapshot.uncertainOpen && !snapshot.sendRecovery && !snapshot.closeRecovery && !snapshot.play?.pendingAcceptance
      && !['running', 'cancelling'].includes(snapshot.play?.generation?.state) && snapshot.play?.analysis?.state !== 'running');
  }
  function dismissError(error = state.error) {
    if (!canDismissError(error)) return false;
    publish({ error: null }); return true;
  }
  function assertAvailable(snapshot, target) {
    const selected = snapshot.selected;
    if (selected?.runtimeId !== target.runtimeId || selected.workId !== target.workId)
      throw failure('WORK_UI_BINDING_MISMATCH', '当前选择已变化，不能关闭原档或安装此资源。');
    if (snapshot.sessionsStatus !== 'ready')
      throw snapshot.sessionsError ?? failure('WORK_UI_SESSION_UNAVAILABLE', '本次准确存档目录未确认，保留原档。');
    if (!snapshot.sessions.some(row => row.workId === target.workId && row.sessionId === target.sessionId))
      throw failure('WORK_UI_SESSION_UNAVAILABLE', '本次准确存档已不在当前目录，保留原档。');
    const catalog = snapshot.catalog[target.runtimeId];
    if (snapshot.capabilities[target.runtimeId] !== true || catalog?.status !== 'ready' || catalog.stale
      || catalog.runtime?.state !== 'ready' || !catalog.works.some(row => row.workId === target.workId))
      throw snapshot.capabilityErrors?.[target.runtimeId] ?? catalog?.error
        ?? failure('UNIFIED_PLAY_UNSUPPORTED', '本次运行系统与作品尚未确认可续玩，保留原档。');
  }
  async function acquire(owner, target, load, descriptors, stillCurrent = () => true) {
    const origin = controller.getSnapshot().play;
    const value = assertYunyangResourceMatches(await load(), target, descriptors);
    if (!current(owner) || !stillCurrent()) return null;
    if (committing) throw failure('WORK_UI_ACTION_PENDING', '原保存或选档仍在收束，请重新核对当前选择。');
    committing = true;
    try {
      const retainOrigin = () => {
        if (!current(owner) || !stillCurrent()) return false;
        const snapshot = controller.getSnapshot();
        if (snapshot.play !== origin) throw failure('WORK_UI_BINDING_MISMATCH', '原档绑定已变化，不能关闭或安装迟到资源。');
        if (snapshot.playOperation || snapshot.operation || snapshot.manager || snapshot.active || snapshot.play?.pendingAcceptance || snapshot.stale)
          throw failure('WORK_UI_ACTION_PENDING', '原档操作尚未收束，保留当前稿与资源。');
        return true;
      };
      if (!retainOrigin()) return null;
      // Reuse incumbent reads; a legal resource is not current session/catalog/play admission.
      const work = { runtimeId: target.runtimeId, workId: target.workId };
      await controller.refresh();
      if (!retainOrigin()) return null;
      const selected = await controller.select(work);
      if (!retainOrigin()) return null;
      if (!selected) throw controller.getSnapshot().sessionsError
        ?? failure('WORK_UI_SESSION_UNAVAILABLE', '本次准确存档目录未确认，保留原档。');
      const listed = controller.getSnapshot();
      if (listed.selected?.runtimeId !== target.runtimeId || listed.selected.workId !== target.workId
        || listed.sessionsStatus !== 'ready' || !listed.sessions.some(row => row.workId === target.workId && row.sessionId === target.sessionId))
        throw listed.sessionsError ?? failure('WORK_UI_SESSION_UNAVAILABLE', '本次准确存档已不在当前目录，保留原档。');
      const before = controller.getSnapshot();
      assertAvailable(before, target);
      if (before.play && !sameTarget(before.play, target)) {
        // The old bridge must save through its old resource before installing a different session.
        if (!await controller.close()) throw controller.getSnapshot().playError ?? failure('WORK_UI_CLOSE_FAILED', '原保存关闭未确认，保留当前稿与资源。');
      }
      if (!current(owner) || !stillCurrent()) return null;
      const active = controller.getSnapshot();
      if (active.play && !sameTarget(active.play, target)) throw failure('WORK_UI_BINDING_MISMATCH', '原档已变化，不能安装迟到资源。');
      if (!sameYunyangResource(installed, value)) page.setResource(value);
      installed = value;
      await controller.refresh();
      if (!current(owner) || !stillCurrent()) return null;
      return value;
    } finally { committing = false; }
  }
  async function run(target, task) {
    const owner = ++revision; publish({ target: structuredClone(target), ready: false, busy: true, error: null });
    try { const result = await task(owner); if (current(owner)) publish({ ready: Boolean(result), error: null }); return result; }
    catch (error) { if (current(owner)) publish({ ready: false, error }); return false; }
    finally { if (current(owner)) publish({ busy: false }); }
  }
  async function prepare(confirmed) {
    const fixed = validateConfirmedSelection(confirmed, confirmed?.requestId), target = targetInput(Object.fromEntries(keys.map(key => [key, fixed.target[key]])));
    return run(target, owner => acquire(owner, target, () => {
      if (typeof resolveConfirmation !== 'function') throw failure('WORK_UI_RESOURCE_UNAVAILABLE', '这次创建已确认；宿主未公告准确资源核对。');
      return resolveConfirmation(fixed);
    }, fixed.descriptors));
  }
  async function resume(work, sessionId, { resumeController = controller, stillCurrent = () => true } = {}) {
    if (!isYunyangComposedTarget(work)) { invalidate(); return resumePlayerSession(resumeController, work, sessionId); }
    const target = targetInput({ runtimeId: work.runtimeId, workId: work.workId, sessionId });
    return run(target, async owner => {
      const resource = await acquire(owner, target, () => {
        if (typeof resolveSession !== 'function') throw failure('WORK_UI_RESOURCE_UNAVAILABLE', '宿主未公告此完整云养存档的准确资源核对。');
        return resolveSession(target);
      }, undefined, stillCurrent);
      if (!resource || !current(owner) || !stillCurrent()) return false;
      // Keep the later incumbent select/open window in addition to pre-close qualification.
      const guarded = { select: row => resumeController.select(row), getSnapshot: () => resumeController.getSnapshot(),
        open: (intent, id) => current(owner) && stillCurrent() ? resumeController.open(intent, id) : false };
      const opened = await resumePlayerSession(guarded, work, sessionId);
      if (!current(owner) || !stillCurrent()) return false;
      if (!opened) {
        const snapshot = resumeController.getSnapshot();
        assertAvailable(snapshot, target);
        throw snapshot.sessionsError ?? snapshot.playError ?? failure('WORK_UI_OPEN_FAILED', '本次准确存档续玩未确认。');
      }
      return opened;
    });
  }
  return { prepare, resume, invalidate, canDismissError, dismissError, getSnapshot: () => state, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    readyFor: target => state.ready && !state.busy && sameTarget(state.target, target) && sameTarget(installed?.target, target) };
}

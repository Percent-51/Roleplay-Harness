import { projectCurrentWorkUiLayer } from './cooperative-work-ui-consumer.mjs';
import { connectCooperativeWorkUiSurface, createCooperativeWorkUiHttpService, COOPERATIVE_WORK_UI_ENDPOINT } from './cooperative-work-ui-transport.mjs';
import { createCooperativeWorkUiFrameHost } from './cooperative-work-ui-frame-bridge.mjs';
import { validateCooperativeWorkUiDeclaration } from './cooperative-work-ui-declaration.mjs';
import { createWorkUiDiagnostics, workUiTarget } from './work-ui-diagnostics.mjs';

const same = (snapshot, resource) => Boolean(resource?.binding) && snapshot?.runtimeId === 'cooperative-rp-runtime' && snapshot.workId === resource.binding.workId
  && snapshot.sessionId === resource.binding.instanceId;
const fail = (code, message) => { throw Object.assign(new Error(message), { code, publicMessage: message }); };

/** One transient frame attachment around the incumbent service, not another gameplay controller. */
export function createCooperativeWorkUiPageBinding({ window, resource, capability, service = createCooperativeWorkUiHttpService(), surfaceContract = { actions: ['gift.appear'], views: ['gift-inventory', 'gift-shop'] }, onCommitted, getRequestSequence, verifyCommit = false, requireExactDescriptor = false }) {
  const diagnostics = createWorkUiDiagnostics({ getRequestSequence }), consumed = new Set(), observations = new Map(); let bridge = null, granted = false, refreshingBody = false, projection = 0, verifying = 0, verificationError = null, lastCommit = null;
  // A code-owned static requirement, not a browser-selected program or factory.
  const required = structuredClone(surfaceContract);
  const publish = diagnostics.publish;
  const report = (error, target = workUiTarget(resource?.binding), sequence) => publish(target, { error: { code: error.code ?? 'WORK_UI_BRIDGE_FAILED', message: error.message }, notice: null }, sequence);
  async function commit(value, sequence, explicit = false) {
    if (consumed.has(value.requestId) && !explicit) return;
    if (!verifyCommit) consumed.add(value.requestId);
    verifying++; refreshingBody = true;
    try {
      await onCommitted({ target: { runtimeId: 'cooperative-rp-runtime', workId: resource.binding.workId, sessionId: resource.binding.instanceId },
        binding: structuredClone(resource.binding), requestId: value.requestId, status: value.status,
        ...(verifyCommit && Object.hasOwn(value, 'version') ? { version: value.version } : {}),
        ...(verifyCommit && explicit ? { explicit: true } : {}) });
      consumed.add(value.requestId); observations.delete(value.requestId);
      if (verifyCommit) lastCommit = structuredClone(value);
      if (!observations.size) verificationError = null;
      if (verifyCommit) publish(workUiTarget(resource.binding), { error: null, notice: null });
    } finally { verifying--; refreshingBody = verifying > 0; }
  }
  const observedService = { ...service, ...(verifyCommit ? { async read(input) {
    // 原panel的终态后read会呈现此真实核对失败，并沿原error锁禁新动作；不伪造请求未接纳。
    if (observations.size && verificationError) throw verificationError;
    return service.read(input);
  } } : {}), ...Object.fromEntries(['submit', 'readRequest'].map(method => [method, async input => {
    const sequence = diagnostics.captureRequestSequence(true);
    const value = await service[method](input);
    const exactBinding = binding => binding && Object.keys(binding).length === 4 && ['workId','workVersion','instanceId','surfaceId'].every(key => binding[key] === resource?.binding?.[key]);
    if (granted && exactBinding(input.binding) && exactBinding(value?.binding) && value.requestId === input.requestId
      && ['completed','failed','cancelled'].includes(value.status) && !consumed.has(input.requestId) && typeof onCommitted === 'function') {
      if (verifyCommit) observations.set(value.requestId, { ...observations.get(value.requestId), ...structuredClone(value) });
      try { await commit(verifyCommit ? observations.get(value.requestId) : value, sequence); }
      catch (error) { if (verifyCommit) verificationError = error; report(error, undefined, sequence); }
    }
    return value;
  }])) };
  async function project(snapshot, owner, sequence) {
    if (owner !== projection || snapshot.runtimeId !== 'cooperative-rp-runtime') return snapshot;
    try {
      const declaration = Object.hasOwn(snapshot, 'workUi')
        ? validateCooperativeWorkUiDeclaration(snapshot.workUi, snapshot) : undefined;
      if (declaration?.state === 'none') {
        publish(snapshot, { error: null, notice: null }); return snapshot;
      }
      if (declaration?.state === 'declared' && resource?.binding) {
        const keys = ['workId', 'workVersion', 'instanceId', 'surfaceId'];
        if (Object.keys(resource.binding).length !== keys.length || !keys.every(key => Object.hasOwn(resource.binding, key))
          || !declaration.surfaces.some(binding => keys.every(key => binding[key] === resource.binding[key])))
          fail('WORK_UI_BINDING_MISMATCH', '作品资源不属于当前已声明的版本、存档与表面。');
      }
      if (!declaration && resource?.binding?.workId && snapshot.workId !== resource.binding.workId) {
        publish(snapshot, { error: null, notice: null }); return snapshot;
      }
      if (capability?.enabled !== true || capability.runtimeId !== snapshot.runtimeId || capability.endpoint !== COOPERATIVE_WORK_UI_ENDPOINT || !same(snapshot, resource)) {
        publish(snapshot, { error: null, notice: '当前作品程序面资源尚未接入，原正文游玩仍可使用。' }); return snapshot;
      }
      if (resource.shellOrigin !== window.location.origin) fail('WORK_UI_PARENT_INVALID', '作品资源不属于当前客户端来源。');
      const value = projectCurrentWorkUiLayer(snapshot, { ...resource, workVersion: resource.binding.workVersion });
      if (!granted) {
        const surface = await connectCooperativeWorkUiSurface({ binding: resource.binding, service });
        if (owner !== projection) return snapshot;
        if (!required.actions.every(id => surface.actions.includes(id)) || !required.views.every(id => surface.views.includes(id))
          || requireExactDescriptor && ['actions', 'views'].some(key => JSON.stringify(surface[key]) !== JSON.stringify(required[key])))
          fail('WORK_UI_DESCRIPTOR_INVALID', required.actions.includes('gift.appear') ? '此原手机没有获准礼物动作与读面。' : '此作品面没有获准的动作与读面。');
        granted = true;
      }
      if (bridge && !refreshingBody) {
        try { await bridge.refresh(); } catch (error) { if (owner === projection) report(error, snapshot, sequence); return value; }
      }
      if (owner === projection && (!verifyCommit || !observations.size)) publish(snapshot, { error: null, notice: null }); return value;
    } catch (error) { if (owner === projection) report(error, snapshot, sequence); return snapshot; }
  }
  return {
    getSnapshot: diagnostics.getSnapshot,
    getSnapshotFor: diagnostics.getSnapshotFor,
    subscribe: diagnostics.subscribe,
    isGranted: () => granted,
    async recheckCommitted(requestIds = []) {
      if (!verifyCommit || !granted || verifying) fail('WORK_UI_ACTION_PENDING', '原程序面尚未就绪或仍在核对。');
      for (const requestId of requestIds) await observedService.readRequest({ binding: structuredClone(resource.binding), requestId });
      const hadObservation = observations.size > 0;
      for (const value of [...observations.values()]) await commit(value, diagnostics.captureRequestSequence(true), true);
      if (!requestIds.length && !hadObservation && lastCommit) await commit(lastCommit, diagnostics.captureRequestSequence(true), true);
      if (!requestIds.length && !observations.size && bridge) await bridge.refresh();
    },
    matchesSurface: surface => granted && surface?.url === resource.documentUrl,
    attachFrame(frame) {
      if (!granted) return;
      if (bridge) return;
      try { bridge = createCooperativeWorkUiFrameHost({ window, frame, ...resource, service: observedService }); } catch (error) { report(error); }
    },
    wrap(playService, { requestSequence } = {}) {
      return { ...playService, ...Object.fromEntries(['playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction'].filter(method => typeof playService[method] === 'function').map(method => [method, async (input, context) => {
        const owner = ++projection, sequence = context?.requestSequence ?? requestSequence ?? diagnostics.captureRequestSequence(), snapshot = await playService[method](input, context); return project(snapshot, owner, sequence);
      }])), ...(typeof playService.playClose === 'function' ? { async playClose(input, context) {
        const sequence = context?.requestSequence ?? requestSequence ?? diagnostics.captureRequestSequence();
        const current = granted && same(input, resource);
        if (!current) { ++projection; return playService.playClose(input, context); }
        if (!bridge) fail('WORK_UI_FRAME_NOT_READY', '原作品文档尚未连接，不能提前撤面；请保留当前页。');
        if (verifying || verifyCommit && observations.size) fail('WORK_UI_ACTION_PENDING', '原动作回显尚未核对，请先读取程序状态，不重发动作。');
        await bridge.prepareClose();
        let closed;
        try {
          closed = await playService.playClose(input, context);
          if (closed?.status !== 'closed' || ['runtimeId', 'workId', 'sessionId'].some(key => Object.hasOwn(closed, key) && closed[key] !== input[key]))
            fail('INVALID_RUNTIME_REPLY', '保存关闭回执与当前原档不一致。');
        } catch (error) { try { await bridge.resume(); } catch (resumeError) { report(resumeError, undefined, sequence); } throw error; }
        await bridge.dispose(); bridge = null; granted = false; consumed.clear(); observations.clear(); lastCommit = null; ++projection;
        publish(input, { error: null, notice: null }); return closed;
      } } : {}) };
    },
  };
}

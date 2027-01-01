import { projectCurrentWorkUiLayer } from './cooperative-work-ui-consumer.mjs';
import { connectCooperativeWorkUiSurface, createCooperativeWorkUiHttpService, COOPERATIVE_WORK_UI_ENDPOINT } from './cooperative-work-ui-transport.mjs';
import { createCooperativeWorkUiFrameHost } from './cooperative-work-ui-frame-bridge.mjs';
import { validateCooperativeWorkUiDeclaration } from './cooperative-work-ui-declaration.mjs';
import { createWorkUiDiagnostics, workUiTarget } from './work-ui-diagnostics.mjs';

const same = (snapshot, resource) => Boolean(resource?.binding) && snapshot?.runtimeId === 'cooperative-rp-runtime' && snapshot.workId === resource.binding.workId
  && snapshot.sessionId === resource.binding.instanceId;
const fail = (code, message) => { throw Object.assign(new Error(message), { code, publicMessage: message }); };

/** One transient frame attachment around the incumbent service, not another gameplay controller. */
export function createCooperativeWorkUiPageBinding({ window, resource, capability, service = createCooperativeWorkUiHttpService(), getRequestSequence }) {
  const diagnostics = createWorkUiDiagnostics({ getRequestSequence }); let bridge = null, granted = false, projection = 0;
  const publish = diagnostics.publish;
  const report = (error, target = workUiTarget(resource?.binding), sequence) => publish(target, { error: { code: error.code ?? 'WORK_UI_BRIDGE_FAILED', message: error.message }, notice: null }, sequence);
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
        if (!surface.actions.includes('gift.appear') || !['gift-inventory', 'gift-shop'].every(id => surface.views.includes(id)))
          fail('WORK_UI_DESCRIPTOR_INVALID', '此原手机没有获准礼物动作与读面。');
        granted = true;
      }
      if (bridge) {
        try { await bridge.refresh(); } catch (error) { if (owner === projection) report(error, snapshot, sequence); return value; }
      }
      if (owner === projection) publish(snapshot, { error: null, notice: null }); return value;
    } catch (error) { if (owner === projection) report(error, snapshot, sequence); return snapshot; }
  }
  return {
    getSnapshot: diagnostics.getSnapshot,
    getSnapshotFor: diagnostics.getSnapshotFor,
    subscribe: diagnostics.subscribe,
    matchesSurface: surface => granted && surface?.url === resource.documentUrl,
    attachFrame(frame) {
      if (!granted) return;
      if (bridge) return;
      try { bridge = createCooperativeWorkUiFrameHost({ window, frame, ...resource, service }); } catch (error) { report(error); }
    },
    wrap(playService) {
      return { ...playService, ...Object.fromEntries(['playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction'].filter(method => typeof playService[method] === 'function').map(method => [method, async (input, context) => {
        const owner = ++projection, sequence = context?.requestSequence ?? diagnostics.captureRequestSequence(), snapshot = await playService[method](input, context); return project(snapshot, owner, sequence);
      }])), ...(typeof playService.playClose === 'function' ? { async playClose(input, context) {
        const sequence = context?.requestSequence ?? diagnostics.captureRequestSequence();
        const current = granted && same(input, resource);
        if (!current) { ++projection; return playService.playClose(input, context); }
        if (!bridge) fail('WORK_UI_FRAME_NOT_READY', '原作品文档尚未连接，不能提前撤面；请保留当前页。');
        await bridge.prepareClose();
        let closed;
        try {
          closed = await playService.playClose(input, context);
          if (closed?.status !== 'closed' || ['runtimeId', 'workId', 'sessionId'].some(key => Object.hasOwn(closed, key) && closed[key] !== input[key]))
            fail('INVALID_RUNTIME_REPLY', '保存关闭回执与当前原档不一致。');
        } catch (error) { try { await bridge.resume(); } catch (resumeError) { report(resumeError, undefined, sequence); } throw error; }
        await bridge.dispose(); bridge = null; granted = false; ++projection;
        publish(input, { error: null, notice: null }); return closed;
      } } : {}) };
    },
  };
}

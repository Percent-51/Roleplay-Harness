import { createCooperativeWorkUiHttpService, connectCooperativeWorkUiSurface } from './cooperative-work-ui-transport.mjs';
import { projectCurrentWorkUiLayer } from './cooperative-work-ui-consumer.mjs';
import { createYunyangComposedFrameHost } from './yunyang-composed-frame.product-0.1.mjs';
import { validateYunyangComposedResource, resourceGrants, sameBinding, fail, validateYunyangComposedSurface } from './yunyang-composed-grants.product-0.1.mjs';
import { createWorkUiDiagnostics } from './work-ui-diagnostics.mjs';
/** Added page DI, not a rewrite of the incumbent Root or controller. */
export function createYunyangComposedPageBinding({ window, resource, capability, service = createCooperativeWorkUiHttpService(), makeBridge = createYunyangComposedFrameHost, makeClose, onCommitted, getRequestSequence }) {
  const diagnostics = createWorkUiDiagnostics({ getRequestSequence }), consumed = new Set(); let fixed, bridge = null, granted = false, refreshingBody = false, projection = 0;
  const emit = (patch, target = resource?.target, sequence) => diagnostics.publish(target, patch, sequence);
  const same = input => fixed && input.runtimeId === 'cooperative-rp-runtime' && input.workId === fixed.grants.phone.binding.workId && input.sessionId === fixed.grants.phone.binding.instanceId;
  const observedService = { ...service, ...Object.fromEntries(['submit', 'readRequest'].map(method => [method, async input => {
    const sequence = diagnostics.captureRequestSequence(true);
    const value = await service[method](input);
    const grant = fixed && Object.values(fixed.grants).find(row => sameBinding(input.binding, row.binding));
    const key = grant && JSON.stringify([grant.binding.surfaceId, input.requestId]);
    // Only a correlated, SDK-valid terminal gets consumed; unknown/invalid replies stay the original SDK's error.
    if (grant && sameBinding(value?.binding, grant.binding) && value.requestId === input.requestId
      && ['completed', 'failed', 'cancelled'].includes(value.status) && !consumed.has(key)) {
      consumed.add(key);
      if (typeof onCommitted !== 'function') emit({ error: Object.assign(new Error('原正文终态刷新DI尚未接入。'), { code: 'WORK_UI_BODY_REFRESH_UNAVAILABLE' }) }, undefined, sequence);
      else {
        refreshingBody = true;
        try { await onCommitted({ target: { runtimeId: 'cooperative-rp-runtime', workId: grant.binding.workId, sessionId: grant.binding.instanceId }, binding: structuredClone(grant.binding), requestId: input.requestId, status: value.status }); }
        catch (error) { emit({ error }, undefined, sequence); }
        finally { refreshingBody = false; }
      }
    }
    return value;
  }])) };
  async function project(snapshot, owner, sequence) {
    if (owner !== projection || snapshot.runtimeId !== 'cooperative-rp-runtime' || snapshot.workId !== resource?.target?.workId) return snapshot;
    if (capability?.enabled !== true || capability.runtimeId !== 'cooperative-rp-runtime' || capability.endpoint !== '/api/cooperative-work-ui') {
      emit({ error: null, notice: '完整云养三面尚未接入，原正文仍可使用。' }, snapshot); return snapshot;
    }
    if (!fixed) { const value = validateYunyangComposedResource(resource); fixed = { ...value, grants: resourceGrants(value), documentUrl: value.document.url, title: '完整云养' }; }
    if (!same(snapshot) || fixed.shellOrigin !== window.location.origin) fail('WORK_UI_BINDING_MISMATCH', '完整云养资源不属于当前原档与来源。');
    if (!granted) {
      for (const [key, grant] of Object.entries(fixed.grants)) {
        const surface = await connectCooperativeWorkUiSurface({ binding: grant.binding, service });
        if (owner !== projection) return snapshot;
        validateYunyangComposedSurface(key, surface, grant);
      }
      granted = true;
    }
    const projected = projectCurrentWorkUiLayer(snapshot, { binding: fixed.grants.phone.binding, workVersion: fixed.grants.phone.binding.workVersion,
      documentUrl: fixed.documentUrl, shellOrigin: fixed.shellOrigin, title: fixed.title });
    if (bridge && !refreshingBody) { try { await bridge.refresh(); } catch (error) { if (owner === projection) emit({ error, notice: null }, snapshot, sequence); return projected; } }
    if (owner === projection) emit({ error: null, notice: null }, snapshot);
    return projected;
  }
  return {
    getSnapshot: diagnostics.getSnapshot, getSnapshotFor: diagnostics.getSnapshotFor, subscribe: diagnostics.subscribe,
    setResource(next) {
      const candidate = validateYunyangComposedResource(next);
      if (bridge || granted) {
        if (JSON.stringify(candidate) === JSON.stringify(resource)) return false;
        fail('WORK_UI_ACTION_PENDING', '先收束并保存退出当前三面，不能替换已授权原档。');
      }
      resource = candidate; fixed = null; consumed.clear(); emit({ error: null, notice: null }); return true;
    },
    matchesSurface: surface => granted && surface?.url === fixed.documentUrl,
    attachFrame(frame) { if (granted && !bridge) bridge = makeBridge({ window, frame, ...fixed, service: observedService }); },
    wrap(playService) {
      let closeOwner;
      return { ...playService, ...Object.fromEntries(['playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction'].filter(key => typeof playService[key] === 'function')
        .map(key => [key, async (input, context) => { const owner = ++projection, sequence = context?.requestSequence ?? diagnostics.captureRequestSequence(), snapshot = await playService[key](input, context); try { return await project(snapshot, owner, sequence); }
          catch (error) { if (owner === projection) emit({ error, notice: null }, snapshot, sequence); return snapshot; } }])),
        async playClose(input, context) {
          const sequence = context?.requestSequence ?? diagnostics.captureRequestSequence();
          if (!granted || !same(input)) { ++projection; return playService.playClose(input, context); }
          if (!bridge) fail('WORK_UI_FRAME_NOT_READY', '组合文档未连接，请保留原页。');
          if (makeClose) {
            try { closeOwner ??= makeClose({ bridges: Object.values(bridge.channels), playService, target: { runtimeId: input.runtimeId, workId: input.workId, sessionId: input.sessionId } });
              const closed = await closeOwner.close(context); if (closed?.status !== 'closed') fail('INVALID_RUNTIME_REPLY', '原组合关闭未确认同档。');
              bridge = null; granted = false; closeOwner = null; ++projection; emit({ error: null, notice: null }, input); return closed;
            } catch (error) { try { await bridge.resume(); } catch (resumeError) { error.resumeError = resumeError; } emit({ error }, undefined, sequence); throw error; }
          }
          await bridge.prepareClose();
          try {
            const closed = await playService.playClose(input, context);
            if (closed?.status !== 'closed' || ['runtimeId', 'workId', 'sessionId'].some(key => Object.hasOwn(closed, key) && closed[key] !== input[key])) fail('INVALID_RUNTIME_REPLY', '原关闭未确认同档。');
            await bridge.dispose(); bridge = null; granted = false; ++projection; emit({ error: null, notice: null }, input); return closed;
          } catch (error) { try { await bridge.resume(); } catch (resumeError) { error.resumeError = resumeError; } emit({ error }, undefined, sequence); throw error; }
        },
      };
    },
  };
}

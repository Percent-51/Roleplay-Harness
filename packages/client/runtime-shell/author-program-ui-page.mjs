import { createCooperativeWorkUiPageBinding } from './cooperative-work-ui-page.product-0.1-assembly.mjs';
import { createCooperativeWorkUiHttpService } from './cooperative-work-ui-transport.mjs';
import { validateCooperativeWorkUiDeclaration } from './cooperative-work-ui-declaration.mjs';
import { createWorkUiDiagnostics, workUiTarget } from './work-ui-diagnostics.mjs';
import { nativeViewUrl } from './view-policy.mjs';

const endpoint = '/api/cooperative-work-ui';
const names = { resourceMethod: 'authorProgramResourceRead', committedMethod: 'authorProgramCommittedRead', recoveryMethod: 'authorProgramRecoveryRead' };
const keys = ['workId', 'workVersion', 'instanceId', 'surfaceId'];
const identity = value => typeof value === 'string' && value.trim().length > 0;
const exact = (value, fields) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
const same = (a, b) => exact(a, keys) && keys.every(key => a[key] === b?.[key]);
const sameTarget = (a, b) => ['runtimeId', 'workId', 'sessionId'].every(key => a?.[key] === b?.[key]);
const targetKey = value => JSON.stringify([value?.runtimeId, value?.workId, value?.sessionId]);
const fail = (code, message) => { throw Object.assign(new Error(message), { code, publicMessage: message }); };

export function validateAuthorProgramUiCapability(value) {
  if (value === undefined) return undefined;
  if (!exact(value, ['enabled', 'endpoint', ...Object.keys(names)]) || value.enabled !== true || value.endpoint !== endpoint
    || Object.entries(names).some(([key, name]) => value[key] !== name))
    throw new TypeError('Invalid author program UI capability');
  return structuredClone(value);
}

/** 三个只读名方法仍走原同源认证端口；不进入作品frame的四RPC白名单。 */
export function createAuthorProgramUiResourcePort({ fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch required');
  return Object.fromEntries(Object.values(names).map(method => [method, async input => {
    const response = await fetchImpl(endpoint, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, input }) });
    let reply;
    try { reply = await response.json(); }
    catch (cause) { throw Object.assign(new Error('无法读取作者程序面回执。', { cause }), { code: 'INVALID_HTTP_REPLY' }); }
    if (!response.ok || reply?.ok !== true) {
      const message = reply?.error?.message ?? `作者程序面请求失败（HTTP ${response.status}）。`;
      throw Object.assign(new Error(message), { code: reply?.error?.code ?? 'RUNTIME_HTTP_ERROR', publicMessage: message,
        retryable: reply?.error?.retryable === true });
    }
    return reply.value;
  }]));
}

export function createConfiguredAuthorProgramUiOptions({ boot = globalThis.__RPH_COOPERATIVE_WORK_UI__?.authorProgramUi,
  fetchImpl = globalThis.fetch } = {}) {
  const capability = validateAuthorProgramUiCapability(boot);
  return capability ? { authorProgramUiCapability: capability, authorProgramUiService: createAuthorProgramUiResourcePort({ fetchImpl }) } : {};
}

export function validateAuthorProgramUiRecovery(value, binding, actions) {
  if (!exact(value, ['binding', 'requests']) || !same(value.binding, binding) || !Array.isArray(value.requests))
    fail('WORK_UI_RECOVERY_INVALID', '原请求恢复信息不属于当前作者程序面。');
  const seen = new Set();
  for (const row of value.requests) {
    if (!exact(row, ['requestId', 'operationId', 'actionId', 'status']) || ![row.requestId, row.operationId].every(identity)
      || !actions.includes(row.actionId) || !['unknown', 'accepted'].includes(row.status) || seen.has(row.requestId))
      fail('WORK_UI_RECOVERY_INVALID', '恢复信息必须保持原请求、动作与未确认状态。');
    seen.add(row.requestId);
  }
  return structuredClone(value);
}

export function validateAuthorProgramUiResource(value, snapshot, origin) {
  const declaration = validateCooperativeWorkUiDeclaration(snapshot.workUi, snapshot);
  if (declaration.state !== 'declared' || declaration.surfaces.length !== 1)
    fail('WORK_UI_SURFACE_LAYOUT_UNSUPPORTED', '此增量只支持一个已声明程序面，保留原作品布局。');
  const binding = declaration.surfaces[0];
  if (!exact(value, ['format', 'resource', 'descriptor', 'recovery']) || value.format !== 'cooperative-author-program-ui-resource@1'
    || !exact(value.resource, ['binding', 'channelId', 'documentUrl', 'shellOrigin', 'title'])
    || !same(value.resource.binding, binding) || !exact(value.descriptor, ['binding', 'actions', 'views'])
    || !same(value.descriptor.binding, binding)) fail('WORK_UI_BINDING_MISMATCH', '资源与真实声明不是同一作品、版本、会话与程序面。');
  const { resource, descriptor } = value;
  if (['actions', 'views'].some(key => !Array.isArray(descriptor[key]) || descriptor[key].some(id => !identity(id))
    || new Set(descriptor[key]).size !== descriptor[key].length) || !descriptor.views.length)
    fail('WORK_UI_DESCRIPTOR_INVALID', '作者程序面必须提供真实获准动作与非空读面。');
  if (resource.shellOrigin !== origin || !identity(resource.channelId) || !identity(resource.title))
    fail('WORK_UI_PARENT_INVALID', '作者程序面来源或文档通道无效。');
  const url = new URL(nativeViewUrl(resource.documentUrl, origin));
  const prefix = `/api/roleplay-harness-work-ui/author-program/${encodeURIComponent(binding.instanceId)}/${encodeURIComponent(binding.surfaceId)}/`;
  const grant = url.pathname.slice(prefix.length);
  if (!url.pathname.startsWith(prefix) || !/^[^/]+\/$/u.test(grant) || url.hash)
    fail('WORK_UI_RESOURCE_ORIGIN', '作者程序文档必须属于当前原生临时grant。');
  validateAuthorProgramUiRecovery(value.recovery, binding, descriptor.actions);
  return structuredClone(value);
}

export function validateAuthorProgramUiCommit(value, observed, viewIds) {
  const { binding, requestId, status, version } = observed;
  if (!exact(value, ['snapshot', 'requestOutcome']) || !same(value.snapshot?.binding, binding)
    || !Number.isSafeInteger(value.snapshot.version) || value.snapshot.version < 0
    || version !== undefined && value.snapshot.version !== version)
    fail('WORK_UI_SNAPSHOT_CHANGED', '原正文与程序读面不是同一提交头，请明确读取核对。');
  const snapshot = value.snapshot, outcome = value.requestOutcome;
  if (!same(outcome?.binding, binding) || outcome.requestId !== requestId || outcome.status !== status)
    fail('WORK_UI_OUTCOME_INVALID', '只读原请求结果与本次回执身份或终态不一致。');
  const events = snapshot.events;
  if (!Array.isArray(events) || events.length !== 3 || events[0]?.type !== 'STATE_SNAPSHOT'
    || events[1]?.type !== 'MESSAGES_SNAPSHOT' || !Array.isArray(events[1].messages)
    || events[2]?.type !== 'CUSTOM' || events[2].name !== 'cooperative.ui.committed-snapshot')
    fail('WORK_UI_SNAPSHOT_INVALID', '同次提交证明缺少原公开正文、程序读面或提交事件。');
  const state = events[0].snapshot, committed = events[2].value;
  if (!same(state?.binding, binding) || state.version !== snapshot.version || !Array.isArray(state.views)
    || state.views.length !== viewIds.length || state.views.some((view, index) => view.viewId !== viewIds[index])
    || !same(committed?.binding, binding) || committed.version !== snapshot.version || committed.requestId !== requestId)
    fail('WORK_UI_SNAPSHOT_CHANGED', '公开正文与全部获准读面没有对齐同一请求和数字头。');
  if (status === 'completed' && committed.businessCommitted !== true)
    fail('WORK_UI_REQUEST_COMMIT_MISSING', '原动作已完成，但公开正文没有同一请求的提交。');
  return structuredClone(value);
}

/** 原single/composed/榆街dispatcher外层；会话与提交仍只由原controller和四RPC拥有。 */
export function createAuthorProgramUiPageDispatcher({ original, window, capability, controller,
  resourceService = createAuthorProgramUiResourcePort(), service = createCooperativeWorkUiHttpService(), getRequestSequence }) {
  const enabled = Boolean(validateAuthorProgramUiCapability(capability));
  if (!enabled) return original;
  const diagnostics = createWorkUiDiagnostics({ getRequestSequence }), listeners = new Set(), entries = new Map(), merged = new Map();
  let target = null, operation = 0;
  const publish = () => { for (const listener of listeners) listener(); };
  original.subscribe?.(publish); diagnostics.subscribe(publish);
  const snapshotFor = input => {
    const key = targetKey(input), own = diagnostics.getSnapshotFor(input), entry = entries.get(key);
    const prior = entry?.page.getSnapshotFor(input) ?? original.getSnapshotFor?.(input) ?? original.getSnapshot();
    const next = { ...prior, ...own, error: own.error ?? prior.error ?? null, notice: own.notice ?? prior.notice ?? null,
      program: entry?.program ?? null, canRecheck: Boolean(entry || own.error), checking: entry?.checking === true };
    const last = merged.get(key);
    if (last && Object.keys(next).every(field => Object.is(last[field], next[field]))) return last;
    merged.set(key, next); return next;
  };
  const report = (input, error, sequence) => diagnostics.publish(input, { error: { code: error.code ?? 'WORK_UI_BRIDGE_FAILED', message: error.message }, notice: null }, sequence);
  async function acquire(snapshot, owner, sequence) {
    const input = workUiTarget({ workId: snapshot.workId, instanceId: snapshot.sessionId }), key = targetKey(input);
    if (entries.has(key)) return entries.get(key);
    if (snapshot.layers?.some(layer => layer.placement === 'hud')) return null;
    const declaration = validateCooperativeWorkUiDeclaration(snapshot.workUi, snapshot);
    if (declaration.state !== 'declared') return null;
    if (declaration.surfaces.length !== 1) fail('WORK_UI_SURFACE_LAYOUT_UNSUPPORTED', '多个程序面的布局尚未接入，原会话与正文保留。');
    const value = validateAuthorProgramUiResource(await resourceService.authorProgramResourceRead({ target: input }), snapshot, window.location.origin);
    if (owner !== operation) return null;
    const entry = { value, page: null, program: null, checking: false };
    const current = () => entries.get(key) === entry && sameTarget(controller?.getSnapshot()?.play, input);
    entry.page = createCooperativeWorkUiPageBinding({ window, resource: value.resource,
      capability: { enabled: true, runtimeId: 'cooperative-rp-runtime', endpoint }, service,
      surfaceContract: value.descriptor, requireExactDescriptor: true, verifyCommit: true, getRequestSequence,
      onCommitted: async observed => {
        if (!current()) fail('WORK_UI_FRAME_RETIRED', '原请求结果不再属于当前文档。');
        const expected = observed.explicit ? { ...observed, version: undefined } : observed;
        const proof = validateAuthorProgramUiCommit(await resourceService.authorProgramCommittedRead({ binding: observed.binding,
          viewIds: value.descriptor.views, requestId: observed.requestId, ...(expected.version === undefined ? {} : { version: expected.version }) }), expected, value.descriptor.views);
        if (!current()) return;
        if (!await controller.read({ background: true })) fail('WORK_UI_BODY_REFRESH_FAILED', '原动作已确认，正文尚未刷新；请读取程序状态核对，不重复动作。');
        if (!current()) return;
        // 原正文读回也须落在刚证明的数字头；不把期间发生的新提交冒成这次回显。
        validateAuthorProgramUiCommit(await resourceService.authorProgramCommittedRead({ binding: observed.binding,
          viewIds: value.descriptor.views, requestId: observed.requestId, version: proof.snapshot.version }),
        { ...observed, version: proof.snapshot.version }, value.descriptor.views);
        if (!current()) return;
        entry.program = { requestId: proof.requestOutcome.requestId, status: proof.requestOutcome.status, version: proof.snapshot.version,
          ...(observed.version === undefined ? {} : { submitVersion: observed.version }),
          error: proof.requestOutcome.error ?? null };
        diagnostics.publish(input, { error: null, notice: null }); publish();
      } });
    entry.page.subscribe(publish); entries.set(key, entry); return entry;
  }
  async function project(snapshot, owner, sequence) {
    if (owner !== operation || snapshot?.runtimeId !== 'cooperative-rp-runtime' || !Object.hasOwn(snapshot, 'workUi')) return snapshot;
    const input = workUiTarget({ workId: snapshot.workId, instanceId: snapshot.sessionId });
    try {
      const entry = await acquire(snapshot, owner, sequence);
      if (owner !== operation || !entry) return snapshot;
      const result = await entry.page.wrap({ playRead: async () => snapshot }, { requestSequence: sequence }).playRead(input);
      if (owner === operation && !entry.page.getSnapshotFor(input).error) diagnostics.publish(input, { error: null, notice: null });
      return owner === operation ? result : snapshot;
    } catch (error) { if (owner === operation) report(input, error, sequence); return snapshot; }
  }
  return {
    getSnapshot: () => target ? snapshotFor(target) : original.getSnapshot(), getSnapshotFor: snapshotFor,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setResource: value => original.setResource(value),
    matchesSurface: surface => [...entries.values()].some(entry => entry.page.matchesSurface(surface)) || original.matchesSurface(surface),
    attachFrame(frame) {
      const entry = [...entries.values()].find(entry => entry.page.matchesSurface({ url: frame?.src }));
      if (entry) entry.page.attachFrame(frame); else original.attachFrame(frame);
    },
    async recheck(input) {
      const entry = entries.get(targetKey(input));
      if (!sameTarget(controller?.getSnapshot()?.play, input) || entry?.checking) return false;
      if (!entry) return controller.read({ background: true });
      if (!entry.page.isGranted()) return controller.read({ background: true });
      entry.checking = true; publish();
      try {
        const recovery = validateAuthorProgramUiRecovery(await resourceService.authorProgramRecoveryRead({ binding: entry.value.resource.binding }),
          entry.value.resource.binding, entry.value.descriptor.actions);
        if (entries.get(targetKey(input)) !== entry || !sameTarget(controller.getSnapshot().play, input)) return false;
        await entry.page.recheckCommitted(recovery.requests.map(row => row.requestId));
        return true;
      } catch (error) { report(input, error, diagnostics.captureRequestSequence(true)); return false; }
      finally { entry.checking = false; publish(); }
    },
    wrap(playService) {
      const legacy = original.wrap(playService);
      return { ...legacy, ...Object.fromEntries(['playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction', 'playClose']
        .filter(method => typeof playService[method] === 'function').map(method => [method, async (input, context) => {
          const owner = ++operation, sequence = context?.requestSequence ?? diagnostics.captureRequestSequence();
          target = input; publish(); const key = targetKey(input), entry = entries.get(key);
          if (method === 'playClose' && entry) {
            if (entry.checking) fail('WORK_UI_ACTION_PENDING', '程序原请求核对尚未收束，请保留当前文档。');
            const result = await entry.page.wrap(playService, { requestSequence: sequence }).playClose(input, context);
            if (result?.status === 'closed') { entries.delete(key); diagnostics.publish(input, { error: null, notice: null }); }
            return result;
          }
          const result = await legacy[method](input, context);
          if (owner !== operation || method === 'playClose') return result;
          target = result;
          return project(result, owner, sequence);
        }])) };
    },
  };
}

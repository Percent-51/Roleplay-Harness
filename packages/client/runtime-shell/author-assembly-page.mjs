import { createAssemblyWorkUiPageBinding } from './cooperative-work-ui-page-static.product-0.1-assembly.mjs';
import { createWorkUiDiagnostics, hasWorkUiTarget } from './work-ui-diagnostics.mjs';

const endpoint = '/api/cooperative-work-ui', bundleId = 'yu-street-tactile-map-author-v1';
const sessions = Object.freeze({ 'yu-street-tactile-map-author-0-1': '0.1.0', 'yu-street-tactile-map-author-0-2': '0.2.0' });
const fail = (code, message) => { throw Object.assign(new Error(message), { code, publicMessage: message, retryable: false }); };
const isTarget = value => value?.runtimeId === 'cooperative-rp-runtime' && value.workId === 'yu-street-tactile-map' && Object.hasOwn(sessions, value.sessionId);
const sameTarget = (a,b) => ['runtimeId','workId','sessionId'].every(key => a?.[key] === b?.[key]);
export function validateAuthorAssemblyPageResource(resource, target, origin) {
  if (!isTarget(target) || !resource || Object.keys(resource).length !== 5 || !['binding','channelId','documentUrl','shellOrigin','title'].every(key => Object.hasOwn(resource,key)))
    fail('WORK_UI_BINDING_MISMATCH', '作者资源格式或准确目标不一致。');
  const b = resource.binding;
  if (!b || Object.keys(b).length !== 4 || b.workId !== target.workId || b.workVersion !== sessions[target.sessionId] || b.instanceId !== target.sessionId || b.surfaceId !== 'assembly-panel')
    fail('WORK_UI_BINDING_MISMATCH', '作者资源不属于当前版本与存档。');
  if (resource.channelId !== `yu-street-tactile-map-assembly-${sessions[target.sessionId]}` || resource.title !== '榆街触觉地图工坊' || resource.shellOrigin !== origin)
    fail('WORK_UI_PARENT_INVALID', '作者资源来源或固定channel不一致。');
  const url = new URL(resource.documentUrl);
  const path = `/api/roleplay-harness-work-ui/assembly-panel/${encodeURIComponent(target.sessionId)}/`;
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.hash || url.pathname !== path || url.origin === origin)
    fail('WORK_UI_RESOURCE_ORIGIN', '须使用隔离的原native作者document。');
  return structuredClone(resource);
}
export function createAuthorAssemblyResourcePort({ fetchImpl = globalThis.fetch } = {}) {
  return Object.freeze({ async authorSessionResourceRead(input) {
    if (!input || Object.keys(input).length !== 1 || !isTarget(input.target) || Object.keys(input.target).length !== 3)
      fail('WORK_UI_BINDING_MISMATCH', '请明确选择作者的准确原档。');
    const response = await fetchImpl(endpoint, { method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({method:'authorSessionResourceRead',input}) });
    let reply; try { reply = await response.json(); } catch (cause) { throw Object.assign(new Error('无法读取作者资源回执。',{cause}),{code:'INVALID_HTTP_REPLY'}); }
    if (!response.ok || reply?.ok !== true) fail(reply?.error?.code ?? 'RUNTIME_HTTP_ERROR', reply?.error?.message ?? '作者资源请求失败。');
    return reply.value;
  } });
}
/** 原DI装饰器：旧single/composed原对象保持；只按准确作者target接静态assembly page。 */
export function createAuthorAssemblyPageDispatcher({ original, window, capability, service, controller, resolveResource, getRequestSequence,
  makeAssemblyPage = createAssemblyWorkUiPageBinding }) {
  if (!original || typeof original.wrap !== 'function') throw new TypeError('原single/composed dispatcher required');
  const cap = capability?.authorAssembly ?? capability, enabled = cap?.enabled === true && cap.endpoint === endpoint
    && cap.sessionResourceMethod === 'authorSessionResourceRead' && cap.bundleId === bundleId;
  const cache = new Map(), listeners = new Set(), diagnostics = createWorkUiDiagnostics({ getRequestSequence }), snapshots = new Map(), requestOwners = new Map();
  let revision = 0, currentPage = null, currentTarget = null, visibleTarget = null, operation = 0;
  const publish = () => { for (const listener of listeners) listener(); };
  original.subscribe?.(publish);
  diagnostics.subscribe(publish);
  const snapshotFor = target => {
    if (!enabled || !isTarget(target)) return original.getSnapshotFor?.(target) ?? original.getSnapshot();
    const own = diagnostics.getSnapshotFor(target), page = cache.get(target.sessionId)?.page;
    const next = page?.getSnapshotFor?.(target) ?? page?.getSnapshot();
    const error = own.error ?? next?.error ?? null, notice = next?.notice ?? null;
    let snapshot = snapshots.get(target.sessionId);
    if (!snapshot || !Object.is(snapshot.error, error) || !Object.is(snapshot.notice, notice)) {
      snapshot = { error, notice }; snapshots.set(target.sessionId, snapshot);
    }
    return snapshot;
  };
  const checkAdmission = target => {
    if (!controller) return;
    const state = controller.getSnapshot();
    if (!state || state.selected?.runtimeId !== target.runtimeId || state.selected.workId !== target.workId
      || state.sessionsStatus !== 'ready' || !state.sessions?.some(row => row.workId === target.workId && row.sessionId === target.sessionId)
      || state.catalog?.[target.runtimeId]?.status !== 'ready' || state.catalog[target.runtimeId].stale)
      fail('WORK_UI_SESSION_UNAVAILABLE', '当前作者目录或原档尚未确认。');
  };
  async function acquire(target) {
    checkAdmission(target); const owner = ++revision, key = target.sessionId;
    if (currentPage && !sameTarget(currentTarget,target)) fail('WORK_UI_ACTION_PENDING','请先沿原保存关闭当前作者原档。');
    const originalPlay=controller?.getSnapshot().play;
    if (cache.has(key)) { currentTarget = structuredClone(target); currentPage = cache.get(key).page; return currentPage; }
    const resource = validateAuthorAssemblyPageResource(await resolveResource({ target: structuredClone(target) }), target, window.location.origin);
    if (owner !== revision) fail('WORK_UI_BINDING_MISMATCH', '迟到作者资源不属于当前选择。');
    checkAdmission(target);
    if(controller && controller.getSnapshot().play!==originalPlay) fail('WORK_UI_BINDING_MISMATCH','资源读取期间原档已变化。');
    const page = makeAssemblyPage({window,resource,capability:{enabled:true,runtimeId:'cooperative-rp-runtime',endpoint},service,getRequestSequence,
      onCommitted:async({target:committed})=>{
        if (controller && sameTarget(controller.getSnapshot().play,committed)) {
          if (!await controller.read({background:true})) fail('WORK_UI_BODY_REFRESH_FAILED', '作品动作已确认，原正文尚未刷新；请读取当前状态。');
        }
      }});
    page.subscribe?.(publish); cache.set(key,{resource,page}); currentPage = page; currentTarget = structuredClone(target); return page;
  }
  return {
    getSnapshot: () => visibleTarget ? snapshotFor(visibleTarget) : original.getSnapshot(),
    getSnapshotFor: snapshotFor,
    subscribe(listener) {listeners.add(listener);return()=>listeners.delete(listener);},
    setResource(value) { return original.setResource(value); },
    matchesSurface(surface) { return currentPage?.matchesSurface(surface) || original.matchesSurface(surface); },
    attachFrame(frame) { if(currentPage?.matchesSurface({url:frame?.src}))currentPage.attachFrame(frame);else original.attachFrame(frame); },
    wrap(playService) {
      const legacy=original.wrap(playService);
      return {...playService,...Object.fromEntries(['playOpen','playRead','playSubmit','playCancel','playAction','playClose']
        .filter(method=>typeof playService[method]==='function').map(method=>[method,async (input,context)=>{
          const owner = ++operation, sequence = context?.requestSequence ?? diagnostics.captureRequestSequence();
          if (hasWorkUiTarget(input)) { visibleTarget = {runtimeId:input.runtimeId,workId:input.workId,sessionId:input.sessionId}; publish(); }
          if (!enabled || !isTarget(input)) {
            const result = await legacy[method](input,context);
            if (owner === operation && hasWorkUiTarget(result)) { visibleTarget = {runtimeId:result.runtimeId,workId:result.workId,sessionId:result.sessionId}; publish(); }
            return result;
          }
          requestOwners.set(input.sessionId, owner);
          try {
            let page=currentPage;
            if(method==='playOpen')page=await acquire({runtimeId:input.runtimeId,workId:input.workId,sessionId:input.sessionId});
            if(!page || !sameTarget(input,currentTarget)) fail('WORK_UI_BINDING_MISMATCH','请先打开这个准确作者原档。');
            const result=await page.wrap(playService,{requestSequence:sequence})[method](input,context);
            if(method==='playClose'&&result?.status==='closed'){cache.delete(input.sessionId);currentPage=null;currentTarget=null;++revision;}
            if (requestOwners.get(input.sessionId) === owner) diagnostics.publish(input,{error:null});return result;
          } catch(cause){if (requestOwners.get(input.sessionId) === owner) diagnostics.publish(input,{error:{code:cause.code??'WORK_UI_BRIDGE_FAILED',message:cause.message}},sequence);throw cause;}
        }]))};
    },
  };
}

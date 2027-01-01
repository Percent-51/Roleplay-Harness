import {
  projectSt119QuickReplyAutoSendScriptCandidate,
  projectSt119QuickReplyAutoSendSetCandidate,
  projectSt119QuickReplyAutoSendBindingCandidate,
  projectSt119QuickReplyAutoSendPlayerCandidate,
} from './unified-native-quick-reply-auto.candidate.mjs';

const proxyRoutes = new Map([
  ['/script.js', projectSt119QuickReplyAutoSendScriptCandidate],
  ['/scripts/extensions/quick-reply/src/QuickReplySet.js', source => {
    if (!source.includes('export async function executeWorldRuntimeManualQuickReply(')) {
      throw Object.assign(new Error('Automatic Quick Reply requires the existing manual Set projection'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
    }
    return projectSt119QuickReplyAutoSendSetCandidate(source);
  }],
]);
const bridgeRoutes = new Map([
  ['/__managed/unified-execution/unified-native-binding.mjs', projectSt119QuickReplyAutoSendBindingCandidate],
  ['/__managed/unified-execution/unified-native-quick-reply-player.mjs', projectSt119QuickReplyAutoSendPlayerCandidate],
]);

// Current suppliers emit one complete end(body). Do not intercept upstream pipes.
function finalSourceResponse(response, project) {
  let status = response.statusCode;
  let proxy;
  proxy = new Proxy(response, {
    get(target, key) {
      if (key === 'writeHead') return (...args) => {
        const result = Reflect.apply(target.writeHead, target, args);
        status = args[0];
        return result === target ? proxy : result;
      };
      if (key === 'end') return (...args) => {
        const body = args[0];
        if (status === 200 && (typeof body === 'string' || Buffer.isBuffer(body))) {
          const source = Buffer.isBuffer(body) ? body.toString('utf8') : body;
          const projected = project(source);
          args[0] = Buffer.isBuffer(body) ? Buffer.from(projected, 'utf8') : projected;
        }
        return Reflect.apply(target.end, target, args);
      };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return proxy;
}

/** Opt-in around the complete current factory, observing its final callbacks. */
export function wrapSt119QuickReplyAutoExecutionFactoryCandidate(baseFactory, { enabled = false } = {}) {
  if (!enabled) return baseFactory;
  if (typeof baseFactory !== 'function') throw Object.assign(new Error('Original complete ST execution factory is required'), {
    code: 'ST_UNIFIED_DOCUMENT_DEPENDENCY',
  });
  return function (options, ...args) {
    if (typeof options?.onViewRequest !== 'function' || typeof options?.getManagedExecutionView !== 'function') throw Object.assign(new Error('Original ST view authorization callback and trusted getManagedExecutionView reader are required'), {
      code: 'ST_UNIFIED_DOCUMENT_DEPENDENCY',
    });
    let characterDocument = false;
    const service = Reflect.apply(baseFactory, this, [{ ...options,
      onViewRequest(request, response, url, ...rest) {
        characterDocument = false;
        const authorized = Reflect.apply(options.onViewRequest, this, [request, response, url, ...rest]);
        const view = authorized ? options.getManagedExecutionView() : null;
        characterDocument = !!authorized && !!view
          && typeof view.workId === 'string' && !!view.workId.trim()
          && typeof view.sessionId === 'string' && !!view.sessionId.trim()
          && typeof view.intent === 'string' && !!view.intent.trim() && view.intent !== 'manager' && !view.group
          && request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')
          && url.searchParams.has('managed') && !url.searchParams.has('manager')
          && url.searchParams.get('unifiedExecution') === '1'
          && !options.getManagedGroupViewLease?.();
        return authorized;
      },
    }, ...args]);
    for (const [name, routes] of [['beforeProxy', proxyRoutes], ['onBridge', bridgeRoutes]]) {
      const original = service?.[name];
      if (typeof original !== 'function') throw Object.assign(new Error('Final ST service callback is required: ' + name), {
        code: 'ST_UNIFIED_DOCUMENT_DEPENDENCY',
      });
      service[name] = function (request, response, url, ...rest) {
        const project = characterDocument && request.method === 'GET' && !url.search ? routes.get(url.pathname) : null;
        return Reflect.apply(original, this, [request, project ? finalSourceResponse(response, project) : response, url, ...rest]);
      };
    }
    return service;
  };
}

/** Pure, opt-in source projection: identity comes from the original lexical active. */
export function projectSt119QuickReplyAutoAdapterScopeCandidate(source) {
  const factory = 'export function createSillyTavernAdapter(options) {';
  const scope = '  let active = null;';
  const call = '  const service = serviceFactory({ distributionRoot, dataRoot: root, controlRoot, nativePort, port, onBridge, beforeProxy, onViewRequest,\n';
  const group = '    ...(groupResume && { inspectNativeProxy, getManagedGroupViewLease: () => active?.reattaching ? undefined : active?.groupMount }) });';
  const reader = "    getManagedExecutionView: () => !active || active.intent === 'manager' || active.group\n"
    + '      ? null : { workId: active.workId, sessionId: active.sessionId, intent: active.intent },\n';
  if (typeof source !== 'string' || source.includes('getManagedExecutionView')
    || [factory, scope, call + group, 'const service = serviceFactory('].some(marker => source.split(marker).length !== 2)
    || !(source.indexOf(factory) < source.indexOf(scope) && source.indexOf(scope) < source.indexOf(call))) {
    throw Object.assign(new Error('Quick Reply auto scope requires the original single ST adapter serviceFactory seam'), {
      code: 'ST_UNIFIED_SOURCE_DRIFT',
    });
  }
  return source.replace(call + group, call + reader + group);
}

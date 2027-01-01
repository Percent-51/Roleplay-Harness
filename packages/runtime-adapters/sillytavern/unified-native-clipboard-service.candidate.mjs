import { ManagedService } from './managed-service.mjs';
import { createSt119NativeContentReasoningInputExecutionServiceFactoryCandidate } from './unified-native-reasoning-input-service.candidate.mjs';
import { projectStNativeClipboardChatSourceCandidate, projectStNativeClipboardScriptSourceCandidate,
  projectStNativeClipboardReasoningSourceCandidate, projectStNativeClipboardGateSourceCandidate } from './unified-native-clipboard.candidate.mjs';

export const ST_NATIVE_CONTENT_EXECUTION_REVISION = 'native-content-execution-r7-clipboard';
const endProxy = (response, project) => new Proxy(response, { get(target, property) {
  if (property === 'end') return body => target.end(project(body));
  const value = Reflect.get(target, property); return typeof value === 'function' ? value.bind(target) : value;
} });
export function createSt119NativeContentClipboardExecutionServiceFactoryCandidate(options) {
  const makeService = options.serviceFactory ?? (supplied => new ManagedService(supplied));
  return createSt119NativeContentReasoningInputExecutionServiceFactoryCandidate({ ...options,
    serviceFactory(supplied) { return makeService({ ...supplied,
      onBridge(request, response, url) {
        return supplied.onBridge(request, request.method === 'GET' && url.pathname === '/__managed/unified-execution/unified-native-direct-action-gate.mjs'
          ? endProxy(response, projectStNativeClipboardGateSourceCandidate) : response, url);
      },
      beforeProxy(request, response, url) {
        const project = url.pathname === '/scripts/chats.js' ? projectStNativeClipboardChatSourceCandidate
          : url.pathname === '/scripts/reasoning.js' ? projectStNativeClipboardReasoningSourceCandidate
            : url.pathname === '/script.js' ? projectStNativeClipboardScriptSourceCandidate : null;
        return supplied.beforeProxy(request, project ? endProxy(response, project) : response, url);
      },
    }); },
  });
}

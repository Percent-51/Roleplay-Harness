import { ManagedService } from './managed-service.mjs';
import { createSt119NativeContentReasoningActionExecutionServiceFactoryCandidate } from './unified-native-reasoning-action-service.candidate.mjs';
import { projectStNativeReasoningInputChatSourceCandidate, projectStNativeReasoningInputScriptSourceCandidate,
  projectStNativeReasoningInputReasoningSourceCandidate, projectStNativeReasoningInputGateSourceCandidate } from './unified-native-reasoning-input.candidate.mjs';

export const ST_NATIVE_CONTENT_EXECUTION_REVISION = 'native-content-execution-r6-edit-input';
const proxyEnd = (response, project) => new Proxy(response, { get(target, property) {
  if (property === 'end') return body => target.end(project(body));
  const value = Reflect.get(target, property); return typeof value === 'function' ? value.bind(target) : value;
} });

export function createSt119NativeContentReasoningInputExecutionServiceFactoryCandidate(options) {
  const makeService = options.serviceFactory ?? (supplied => new ManagedService(supplied));
  return createSt119NativeContentReasoningActionExecutionServiceFactoryCandidate({ ...options,
    serviceFactory(supplied) {
      return makeService({ ...supplied,
        onBridge(request, response, url) {
          return supplied.onBridge(request,
            request.method === 'GET' && url.pathname === '/__managed/unified-execution/unified-native-direct-action-gate.mjs'
              ? proxyEnd(response, projectStNativeReasoningInputGateSourceCandidate) : response, url);
        },
        beforeProxy(request, response, url) {
          const project = url.pathname === '/scripts/chats.js' ? projectStNativeReasoningInputChatSourceCandidate
            : url.pathname === '/scripts/reasoning.js' ? projectStNativeReasoningInputReasoningSourceCandidate
              : url.pathname === '/script.js' ? projectStNativeReasoningInputScriptSourceCandidate : null;
          return supplied.beforeProxy(request, project ? proxyEnd(response, project) : response, url);
        },
      });
    },
  });
}

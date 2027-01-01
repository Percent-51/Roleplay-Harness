import { ManagedService } from './managed-service.mjs';
import { createSt119NativeContentSynchronousViewExecutionServiceFactoryCandidate } from './unified-native-sync-view-service.candidate.mjs';
import { projectStNativeReasoningActionChatSourceCandidate, projectStNativeReasoningActionScriptSourceCandidate,
  projectStNativeReasoningActionReasoningSourceCandidate, projectStNativeReasoningActionGateSourceCandidate,
  addStNativeReasoningActionStyleCandidate } from './unified-native-reasoning-actions.candidate.mjs';

export const ST_NATIVE_CONTENT_EXECUTION_REVISION = 'native-content-execution-r4-reasoning-completions';

export function createSt119NativeContentReasoningActionExecutionServiceFactoryCandidate(options) {
  const gate = projectStNativeReasoningActionGateSourceCandidate(options?.unifiedRuntime?.moduleSources?.['unified-native-direct-action-gate.mjs']);
  const makeService = options.serviceFactory ?? (supplied => new ManagedService(supplied));
  return createSt119NativeContentSynchronousViewExecutionServiceFactoryCandidate({ ...options,
    unifiedRuntime: { ...options.unifiedRuntime, moduleSources: { ...options.unifiedRuntime.moduleSources,
      'unified-native-direct-action-gate.mjs': gate } },
    serviceFactory(supplied) {
      return makeService({ ...supplied,
        onViewRequest(request, response, url) {
          if (url.searchParams.get('unifiedExecution') !== '1') return supplied.onViewRequest(request, response, url);
          let executionHtml = false;
          return supplied.onViewRequest(request, new Proxy(response, {
            get(target, property) {
              if (property === 'writeHead') return (status, headers) => {
                executionHtml = status === 200 && headers?.['Content-Type']?.startsWith('text/html');
                return target.writeHead(status, headers);
              };
              if (property === 'end') return body => target.end(executionHtml ? addStNativeReasoningActionStyleCandidate(body) : body);
              const value = Reflect.get(target, property);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          }), url);
        },
        async beforeProxy(request, response, url) {
          const project = url.pathname === '/scripts/chats.js' ? projectStNativeReasoningActionChatSourceCandidate
            : url.pathname === '/scripts/reasoning.js' ? projectStNativeReasoningActionReasoningSourceCandidate
              : url.pathname === '/script.js' ? projectStNativeReasoningActionScriptSourceCandidate : null;
          if (!project) return supplied.beforeProxy(request, response, url);
          return supplied.beforeProxy(request, new Proxy(response, {
            get(target, property) {
              if (property === 'end') return body => target.end(project(body));
              const value = Reflect.get(target, property);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          }), url);
        },
      });
    },
  });
}

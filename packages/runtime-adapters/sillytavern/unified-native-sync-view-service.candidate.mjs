import { ManagedService } from './managed-service.mjs';
import { createSt119NativeContentExecutionServiceFactoryCandidate } from './unified-native-content-service.candidate.mjs';
import { addStNativeSynchronousViewStyleCandidate, projectStNativeSynchronousViewChatSourceCandidate, projectStNativeSynchronousViewReasoningSourceCandidate } from './unified-native-direct-sync-view.candidate.mjs';

export const ST_NATIVE_CONTENT_EXECUTION_REVISION = 'native-content-execution-r2-synchronous-view';

/** Reuse the complete existing native-content factory and its authorization.
 * Project only a body it actually serves, not a second native route/service. */
export function createSt119NativeContentSynchronousViewExecutionServiceFactoryCandidate(options) {
  const makeService = options?.serviceFactory ?? (supplied => new ManagedService(supplied));
  return createSt119NativeContentExecutionServiceFactoryCandidate({ ...options,
    serviceFactory(supplied) {
      const originalBeforeProxy = supplied.beforeProxy;
      return makeService({ ...supplied,
        onViewRequest(request, response, url) {
          if (url.searchParams.get('unifiedExecution') !== '1') return supplied.onViewRequest(request, response, url);
          let isExecutionHtml = false;
          const projectedResponse = new Proxy(response, {
            get(target, property) {
              if (property === 'writeHead') return (status, headers) => {
                isExecutionHtml = status === 200 && headers?.['Content-Type']?.startsWith('text/html');
                return target.writeHead(status, headers);
              };
              if (property === 'end') return body => target.end(isExecutionHtml ? addStNativeSynchronousViewStyleCandidate(body) : body);
              const value = Reflect.get(target, property);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          return supplied.onViewRequest(request, projectedResponse, url);
        },
        async beforeProxy(request, response, url) {
          const project = url.pathname === '/scripts/chats.js' ? projectStNativeSynchronousViewChatSourceCandidate
            : url.pathname === '/scripts/reasoning.js' ? projectStNativeSynchronousViewReasoningSourceCandidate : null;
          if (!project) return originalBeforeProxy(request, response, url);
          const projectedResponse = new Proxy(response, {
            get(target, property) {
              if (property === 'end') return body => target.end(project(body));
              const value = Reflect.get(target, property);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          // Denied or legacy calls do not serve a body and therefore do not
          // enter either projection. All original callbacks retain their order.
          return originalBeforeProxy(request, projectedResponse, url);
        },
      });
    },
  });
}

import { ManagedService } from './managed-service.mjs';
import { projectSt119UnifiedMessageActionsScript } from './unified-message-actions-projection.mjs';
import { createSt119NativeContentMessageEditorExecutionServiceFactoryCandidate } from './unified-native-message-editor-service.candidate.mjs';
import { projectStNativeCommandMutationChatSourceCandidate, projectStNativeCommandMutationScriptSourceCandidate,
  projectStNativeCommandMutationGateSourceCandidate, projectStNativeCommandMutationPresentationSourceCandidate,
  projectStNativeCommandMutationBootstrapSourceCandidate } from './unified-native-command-mutation.candidate.mjs';

export const ST_NATIVE_CONTENT_EXECUTION_REVISION = 'native-content-execution-r9-command-mutations';
const endProxy = (response, project) => new Proxy(response, { get(target, property) {
  if (property === 'end') return body => target.end(project(body));
  const value = Reflect.get(target, property); return typeof value === 'function' ? value.bind(target) : value;
} });
export function createSt119NativeContentCommandMutationExecutionServiceFactoryCandidate(options) {
  const makeService = options.serviceFactory ?? (supplied => new ManagedService(supplied));
  return createSt119NativeContentMessageEditorExecutionServiceFactoryCandidate({ ...options,
    serviceFactory(supplied) { return makeService({ ...supplied,
      onBridge(request, response, url) {
        const route = url.pathname, project = request.method !== 'GET' ? null
          : route === '/__managed/unified-execution/unified-native-direct-action-gate.mjs' ? projectStNativeCommandMutationGateSourceCandidate
            : route === '/__managed/unified-execution/unified-native-content-presentation.mjs' ? projectStNativeCommandMutationPresentationSourceCandidate
              : route === '/__managed/unified-execution/runtime-bootstrap.mjs' ? projectStNativeCommandMutationBootstrapSourceCandidate : null;
        return supplied.onBridge(request, project ? endProxy(response, project) : response, url);
      },
      beforeProxy(request, response, url) {
        const project = url.pathname === '/scripts/chats.js' ? projectStNativeCommandMutationChatSourceCandidate
          : url.pathname === '/script.js' ? source => projectSt119UnifiedMessageActionsScript(projectStNativeCommandMutationScriptSourceCandidate(source)) : null;
        return supplied.beforeProxy(request, project ? endProxy(response, project) : response, url);
      },
    }); },
  });
}

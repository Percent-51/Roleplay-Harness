import { ManagedService } from './managed-service.mjs';
import { createSt119NativeContentClipboardExecutionServiceFactoryCandidate } from './unified-native-clipboard-service.candidate.mjs';
import { projectStNativeMessageEditorChatSourceCandidate, projectStNativeMessageEditorScriptSourceCandidate,
  projectStNativeMessageEditorGateSourceCandidate, projectStNativeMessageEditorPresentationSourceCandidate,
  projectStNativeMessageEditorBootstrapSourceCandidate } from './unified-native-message-editor.candidate.mjs';

export const ST_NATIVE_CONTENT_EXECUTION_REVISION = 'native-content-execution-r8-message-editor';
const endProxy = (response, project) => new Proxy(response, { get(target, property) {
  if (property === 'end') return body => target.end(project(body));
  const value = Reflect.get(target, property); return typeof value === 'function' ? value.bind(target) : value;
} });
export function createSt119NativeContentMessageEditorExecutionServiceFactoryCandidate(options) {
  const makeService = options.serviceFactory ?? (supplied => new ManagedService(supplied));
  return createSt119NativeContentClipboardExecutionServiceFactoryCandidate({ ...options,
    serviceFactory(supplied) { return makeService({ ...supplied,
      onBridge(request, response, url) {
        const route = url.pathname, project = request.method !== 'GET' ? null
          : route === '/__managed/unified-execution/unified-native-direct-action-gate.mjs' ? projectStNativeMessageEditorGateSourceCandidate
            : route === '/__managed/unified-execution/unified-native-content-presentation.mjs' ? projectStNativeMessageEditorPresentationSourceCandidate
              : route === '/__managed/unified-execution/runtime-bootstrap.mjs' ? projectStNativeMessageEditorBootstrapSourceCandidate : null;
        return supplied.onBridge(request, project ? endProxy(response, project) : response, url);
      },
      beforeProxy(request, response, url) {
        const project = url.pathname === '/scripts/chats.js' ? projectStNativeMessageEditorChatSourceCandidate
          : url.pathname === '/script.js' ? projectStNativeMessageEditorScriptSourceCandidate : null;
        return supplied.beforeProxy(request, project ? endProxy(response, project) : response, url);
      },
    }); },
  });
}

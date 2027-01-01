import { ManagedService } from './managed-service.mjs';
import { buildSt119ExecutionDocument } from './unified-execution-document.mjs';
import { projectSt119ExecutionSource } from './unified-source-projection.mjs';
import { projectStUnifiedCloseBridge } from './unified-bridge-projection.mjs';
import { buildStWorkSurfaceDocument } from './unified-work-renderer.mjs';
import { projectSt119ChatWorkSource, projectSt119CopyEventsSource, projectSt119ReasoningWorkSource } from './unified-work-event-projection.mjs';

const PREFIX = '/__managed/unified-execution/';
const BOOT = `import * as st from '/script.js';
import { initializeSt119ExecutionDocument } from '${PREFIX}document.mjs';
try {
    await initializeSt119ExecutionDocument({ st, document, managedReady: window.__managedDocument?.ready });
    await import('/__managed/bridge.js');
} catch (error) {
    document.documentElement.dataset.managedRuntime = 'error';
    // No settings, keys or complete context is exported into the public shell.
    document.documentElement.dataset.stExecutionError = error?.code || 'ST_NATIVE_INITIALIZATION';
    console.error('ST dedicated execution initialization failed:', error);
    const managed = window.__managedDocument;
    if (managed) {
        try {
            await managed.ready;
            // Same failure ACK used by the original bridge: do not leave the
            // native confirmation waiting for a generic timeout after init fails.
            const response = await fetch('/__managed/ack', { method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Managed-Token': managed.token,
                    'X-Managed-Document': managed.id },
                body: JSON.stringify({ ok: false, error: error?.message || String(error) }) });
            if (!response.ok) throw new Error('ST initialization failure ACK HTTP ' + response.status);
        } catch (ackError) { console.error('ST initialization failure ACK failed:', ackError); }
    }
    throw error;
}
`;
function serve(response, type, body, desktopParentOrigin) {
  response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store',
    'Content-Security-Policy': "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*" + (desktopParentOrigin ? ` ${desktopParentOrigin}` : ''),
    'Referrer-Policy': 'no-referrer' });
  response.end(body);
}
const escape = text => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/**
 * Construct a serviceFactory for an explicitly NEW, cold managed adapter.
 * Inputs are retained fixed sources, not a remote page or running document.
 * The returned factory does not start the service. Legacy views remain default.
 * This is a DOM-initialization candidate, NOT the complete unified-play adapter.
 */
export function createSt119ExecutionServiceFactory({ indexHtml, scriptSource, documentModuleSource,
  htmlParser, chatSource = null, reasoningSource = null, unifiedRuntime = null, serviceFactory = options => new ManagedService(options) }) {
  if (typeof documentModuleSource !== 'string' || !documentModuleSource.includes('export async function initializeSt119ExecutionDocument')) {
    throw Object.assign(new Error('Dedicated execution document module source is required'), { code: 'ST_UNIFIED_DOCUMENT_DEPENDENCY' });
  }
  const projected = projectSt119ExecutionSource(chatSource === null ? scriptSource : projectSt119CopyEventsSource(scriptSource));
  const projectedChats = chatSource === null ? null : projectSt119ChatWorkSource(chatSource);
  if (reasoningSource !== null && projectedChats === null) throw Object.assign(
    new Error('Native reasoning events require the original shared chat Event observer'), { code: 'ST_UNIFIED_DOCUMENT_DEPENDENCY' });
  const projectedReasoning = reasoningSource === null ? null : projectSt119ReasoningWorkSource(reasoningSource);
  const html = buildSt119ExecutionDocument({ indexHtml, htmlParser, bootPath: `${PREFIX}boot.mjs` });
  const runtimeModules = new Map();
  let boot = BOOT;
  if (unifiedRuntime) {
    // Sources are local owner-supplied modules. Preserve relative imports at this
    // one canonical prefix; no settings, remote URLs or authored scripts here.
    const required = ['unified-browser-runtime.mjs', 'unified-play.mjs', 'unified-native-binding.mjs',
      'unified-save-verifier.mjs', 'unified-rpc.mjs'];
    for (const name of required) if (typeof unifiedRuntime.moduleSources?.[name] !== 'string') {
      throw Object.assign(new Error('ST unified runtime module source missing: ' + name), { code: 'ST_PLAY_BINDING_REQUIRED' });
    }
    for (const [name, source] of Object.entries(unifiedRuntime.moduleSources)) {
      if (!/^[a-z][a-z0-9-]*\.mjs$/.test(name) || typeof source !== 'string' || ['boot.mjs','document.mjs','native-bridge.mjs','runtime-bootstrap.mjs'].includes(name)) {
        throw Object.assign(new Error('Invalid ST unified runtime static module: ' + name), { code: 'ST_PLAY_BINDING_REQUIRED' });
      }
      runtimeModules.set(`${PREFIX}${name}`, source);
    }
    const bootstrapSource = unifiedRuntime.bootstrapSource || (runtimeModules.has(`${PREFIX}unified-work-renderer.mjs`) ? `
import * as st from '/script.js';
import { getContext } from '/scripts/st-context.js';
import { installStUnifiedBrowserRuntime } from '${PREFIX}unified-browser-runtime.mjs';
import { createStNativeWorkRenderer } from '${PREFIX}unified-work-renderer.mjs';
${unifiedRuntime.memoryEnabled ? `import { installStUnifiedMemory } from '${PREFIX}unified-memory-browser.mjs';` : ''}
${projectedChats ? "import { worldRuntimeWorkEvents } from '/scripts/chats.js';" : ''}
const renderer = createStNativeWorkRenderer({ window, document, getContext,
    reasoningActionsEnabled: ${!!projectedReasoning},
    ${projectedChats ? 'dispatchNativeEvent: (target, event) => worldRuntimeWorkEvents.dispatch(target, event),' : ''}
    loadHistory: count => st.showMoreMessages(count) });
const runtime = installStUnifiedBrowserRuntime({ st, getContext, renderer, document, managed: window.__managedDocument${unifiedRuntime.memoryEnabled ? ',\n    installMemory: () => installStUnifiedMemory({ enabled: true, managed: window.__managedDocument, getContext })' : ''} });
runtime.startPolling().catch(error => {
    document.documentElement.dataset.managedRuntime = 'error';
    document.documentElement.dataset.stExecutionError = error?.code || 'ST_PLAY_RPC_HTTP';
    console.error('ST unified runtime stopped:', error);
});
` : null);
    if (typeof bootstrapSource !== 'string' || !bootstrapSource.trim()) {
      throw Object.assign(new Error('Explicit ST native work renderer/runtime bootstrap is required'), { code: 'ST_PLAY_RENDERER_REQUIRED' });
    }
    runtimeModules.set(`${PREFIX}runtime-bootstrap.mjs`, bootstrapSource);
    const closeBridge = unifiedRuntime.nativeBridgeIsUnified === true ? unifiedRuntime.nativeBridgeSource : projectStUnifiedCloseBridge(unifiedRuntime.nativeBridgeSource);
    runtimeModules.set(`${PREFIX}native-bridge.mjs`, unifiedRuntime.extendCloseBridge ? unifiedRuntime.extendCloseBridge(closeBridge) : closeBridge);
    boot = BOOT.replace("    await import('/__managed/bridge.js');", `    await import('${PREFIX}runtime-bootstrap.mjs');
    await import('${PREFIX}native-bridge.mjs');`);
    if (unifiedRuntime.helperIntegration) boot = boot.replace('    await initializeSt119ExecutionDocument',
      `    const { configureStHelperIntegration } = await import('${PREFIX}unified-browser-runtime.mjs');
    configureStHelperIntegration(${JSON.stringify(unifiedRuntime.helperIntegration)});
    await initializeSt119ExecutionDocument`);
    if (runtimeModules.has(`${PREFIX}unified-work-renderer.mjs`)) {
      boot = boot.replace('    await initializeSt119ExecutionDocument', `    const preparation = new URL(location.href).searchParams.get('unifiedPreparation');
    if (preparation) {
        const { installStNativeDialogSurface } = await import('${PREFIX}unified-work-renderer.mjs');
        ${projectedChats ? "const { worldRuntimeWorkEvents } = await import('/scripts/chats.js');" : ''}
        installStNativeDialogSurface({ window, document, token: preparation${projectedChats ? ', dispatchNativeEvent: (target, event) => worldRuntimeWorkEvents.dispatch(target, event)' : ''} });
    }
    await initializeSt119ExecutionDocument`);
    }
  }
  return options => {
    if (options.desktopParentOrigin !== undefined && options.desktopParentOrigin !== 'dsh-app://app') {
      throw new TypeError('Invalid managed ST desktop parent origin');
    }
    const reply = (response, type, body) => serve(response, type, body, options.desktopParentOrigin);
    for (const name of ['onViewRequest', 'onBridge', 'beforeProxy']) {
      if (typeof options[name] !== 'function') throw Object.assign(
        new Error('Original ST authorization callback is required: ' + name), { code: 'ST_UNIFIED_DOCUMENT_DEPENDENCY' });
    }
    // The original adapter owns one active native document; this is its view
    // presentation mode, not another document lease or native session database.
    let unifiedDocument = false;
    return serviceFactory({ ...options,
      onViewRequest(request, response, url) {
        if (options.onViewRequest && !options.onViewRequest(request, response, url)) return false;
        unifiedDocument = url.searchParams.get('unifiedExecution') === '1';
        if (!unifiedDocument) return true;
        // Keep original fragment resolution on the actual root/query URL. All
        // generated script paths are absolute, so native module identity stays /.
        const nativeBase = escape(`${url.pathname}${url.search}`);
        reply(response, 'text/html', html.replace('<base href="/">', `<base href="${nativeBase}">`));
        return false;
      },
      async onBridge(request, response, url) {
        if (request.method === 'GET' && url.pathname === `${PREFIX}boot.mjs`) {
          reply(response, 'text/javascript', boot); return;
        }
        if (request.method === 'GET' && url.pathname === `${PREFIX}document.mjs`) {
          reply(response, 'text/javascript', documentModuleSource); return;
        }
        if (request.method === 'GET' && runtimeModules.has(url.pathname)) {
          reply(response, 'text/javascript', runtimeModules.get(url.pathname)); return;
        }
        if (request.method === 'GET' && url.pathname === `${PREFIX}work.html` && runtimeModules.has(`${PREFIX}unified-work-renderer.mjs`)) {
          reply(response, 'text/html', buildStWorkSurfaceDocument()); return;
        }
        // Original attach/command/ack/read-snapshot/allow-save auth is unchanged.
        return options.onBridge(request, response, url);
      },
      async beforeProxy(request, response, url) {
        if (options.beforeProxy && !await options.beforeProxy(request, response, url)) return false;
        if (unifiedDocument && request.method === 'GET' && url.pathname === '/script.js') {
          reply(response, 'text/javascript', projected); return false;
        }
        if (unifiedDocument && projectedChats && request.method === 'GET' && url.pathname === '/scripts/chats.js') {
          reply(response, 'text/javascript', projectedChats); return false;
        }
        if (unifiedDocument && projectedReasoning && request.method === 'GET' && url.pathname === '/scripts/reasoning.js') {
          reply(response, 'text/javascript', projectedReasoning); return false;
        }
        return true;
      },
    });
  };
}

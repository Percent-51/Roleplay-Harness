import { createSt119ExecutionServiceFactory } from './unified-service-candidate.mjs';
import { projectSt119ChatWorkSource } from './unified-work-event-projection.mjs';
import { projectSt119CaptionWorkSource, addStCaptionErrorCapture, enableStCaptionRendererSource } from './unified-caption-projection.candidate.mjs';

function serve(response, body) {
  response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*", 'Referrer-Policy': 'no-referrer' });
  response.end(body);
}

/** Separate factory; default/v1 sources are untouched. Original authorizer
 * runs first, then only the explicitly located unified document gets sources. */
export function createSt119CaptionExecutionServiceFactory(options) {
  const adoptedPlay = options.unifiedRuntime.moduleSources['unified-play.mjs'];
  const adoptedRuntime = options.unifiedRuntime.moduleSources['unified-browser-runtime.mjs'];
  if (typeof adoptedPlay !== 'string' || adoptedPlay.split('async awaitActionSettlement(input)').length !== 2 ||
      typeof adoptedRuntime !== 'string' || adoptedRuntime.split('await play.awaitActionSettlement(input)').length !== 2) {
    throw Object.assign(new Error('Caption r2 requires the adopted native action terminal settlement sources; it does not install the old r1 projection'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  const caption = projectSt119CaptionWorkSource(options.captionSource);
  const chats = addStCaptionErrorCapture(projectSt119ChatWorkSource(options.chatSource));
  const moduleSources = { ...options.unifiedRuntime.moduleSources,
    'unified-work-renderer.mjs': enableStCaptionRendererSource(options.unifiedRuntime.moduleSources['unified-work-renderer.mjs']) };
  const base = createSt119ExecutionServiceFactory({ ...options,
    unifiedRuntime: { ...options.unifiedRuntime, moduleSources } });
  return nativeOptions => {
    let unified = false;
    return base({ ...nativeOptions,
      onViewRequest(request, response, url) {
        const accepted = nativeOptions.onViewRequest(request, response, url);
        if (accepted) unified = url.searchParams.get('unifiedExecution') === '1';
        return accepted;
      },
      async beforeProxy(request, response, url) {
        if (!await nativeOptions.beforeProxy(request, response, url)) return false;
        if (unified && request.method === 'GET') {
          if (url.pathname === '/scripts/chats.js') { serve(response, chats); return false; }
          if (url.pathname === '/scripts/extensions/caption/index.js') { serve(response, caption); return false; }
        }
        return true;
      },
    });
  };
}

import { projectHelper4121EventStopSource } from './unified-helper-event-stop.candidate.mjs';

export const HELPER4121_ENTRY_URL = '/scripts/extensions/third-party/JS-Slash-Runner/dist/index.js';

/** Wrap a new private execution factory. Original authorization runs first. */
export function wrapHelper4121EventStopExecutionFactory(baseFactory, { enabled = false, helperSource, helperManifest } = {}) {
  if (!enabled) return baseFactory;
  if (typeof baseFactory !== 'function' || helperManifest?.js !== 'dist/index.js') {
    throw Object.assign(new Error('Original execution factory and reviewed Helper entry are required'), { code: 'ST_HELPER_EVENT_SOURCE_DRIFT' });
  }
  const projected = projectHelper4121EventStopSource(helperSource, { version: helperManifest.version });
  return options => {
    let unifiedCharacterDocument = false;
    return baseFactory({ ...options,
      onViewRequest(request, response, url) {
        const authorized = options.onViewRequest(request, response, url);
        if (authorized) unifiedCharacterDocument = url.searchParams.has('managed') && !url.searchParams.has('manager')
          && url.searchParams.get('unifiedExecution') === '1';
        return authorized;
      },
      async beforeProxy(request, response, url) {
        const authorized = await options.beforeProxy(request, response, url);
        if (authorized && unifiedCharacterDocument && request.method === 'GET' && url.pathname === HELPER4121_ENTRY_URL && !url.search) {
          response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store',
            'Content-Security-Policy': "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*", 'Referrer-Policy': 'no-referrer' });
          response.end(projected);
          return false;
        }
        return authorized;
      },
    });
  };
}

import { projectSt119ManagedGroupOpenCandidate, projectSt119ManagedGroupRossStartupCandidate } from './unified-native-group-open.candidate.mjs';

/** Optional layer around the existing execution factory. getManagedGroupViewLease is
 * provided by the native adapter, stable across this mount, and revoked on replacement.
 * It must not infer group ownership from query strings or browser assertions. */
export function wrapSt119ManagedGroupOpenExecutionCandidate(baseFactory, { groupSource, rossSource }) {
  const modules = new Map([
    ['/scripts/group-chats.js', projectSt119ManagedGroupOpenCandidate(groupSource)],
    ['/scripts/RossAscends-mods.js', projectSt119ManagedGroupRossStartupCandidate(rossSource)],
  ]);
  return options => {
    const { getManagedGroupViewLease } = options;
    if (typeof getManagedGroupViewLease !== 'function') throw Object.assign(
      new Error('Original verified group view lease is required for ST group execution'), { code: 'ST_PLAY_BINDING_REQUIRED' });
    let selectedLease;
    return baseFactory({ ...options,
      onViewRequest(request, response, url) {
        const authorized = options.onViewRequest(request, response, url);
        if (authorized) {
          selectedLease = url.searchParams.get('unifiedExecution') === '1' ? getManagedGroupViewLease() : undefined;
        }
        return authorized;
      },
      async beforeProxy(request, response, url) {
        if (!await options.beforeProxy(request, response, url)) return false;
        const source = request.method === 'GET' ? modules.get(url.pathname) : undefined;
        if (!source || !selectedLease || selectedLease !== getManagedGroupViewLease()) return true;
        response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*",
          'Referrer-Policy': 'no-referrer' });
        response.end(source);
        return false;
      },
    });
  };
}

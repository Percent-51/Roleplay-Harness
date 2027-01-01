import { projectStNativeCommandOutcomeSlashSourceCandidate } from './unified-native-command-outcome.candidate.mjs';

export const ST_NATIVE_CONTENT_EXECUTION_REVISION = 'native-content-execution-r10-command-outcomes';

/** Wrap the existing authorized callbacks, not its process/session state.
 * Script source is supplied projected by the entry; slash keeps its native URL.
 * Neither construction nor import starts a service or native document. */
export function wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate(baseFactory, slashCommandSource) {
  const projected = projectStNativeCommandOutcomeSlashSourceCandidate(slashCommandSource);
  return options => {
    let unifiedDocument = false;
    return baseFactory({ ...options,
      onViewRequest(request, response, url) {
        const authorized = options.onViewRequest(request, response, url);
        if (authorized) unifiedDocument = url.searchParams.get('unifiedExecution') === '1';
        return authorized;
      },
      async beforeProxy(request, response, url) {
        const authorized = await options.beforeProxy(request, response, url);
        if (authorized && unifiedDocument && request.method === 'GET' && url.pathname === '/scripts/slash-commands.js') {
          response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(projected); return false;
        }
        return authorized;
      },
    });
  };
}

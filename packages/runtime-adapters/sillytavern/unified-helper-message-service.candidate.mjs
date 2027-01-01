import { hasEventStopProjection } from './unified-helper-event-stop.candidate.mjs';
import { ManagedService } from './managed-service.mjs';
import { HELPER4121_ENTRY_URL } from './unified-helper-event-stop-service.candidate.mjs';
import { projectHelper4121MessageOwnerSource } from './unified-helper-message-source.candidate.mjs';
import { projectStHelperMessageRuntimeSourceCandidate } from './unified-helper-message-runtime.candidate.mjs';
import { projectStHelperMessageSettlementRuntimeSourceCandidate, projectStHelperMessageSettlementBridgeSourceCandidate } from './unified-helper-message-settlement.candidate.mjs';
import { projectStHelperAuthorSendRuntimeSourceCandidate } from './unified-helper-author-send-source.candidate.mjs';

const prefix = '/__managed/unified-execution/';
const failure = message => Object.assign(new Error(message), { code: 'ST_HELPER_MESSAGE_SOURCE_DRIFT' });
function endProxy(response, project) {
  return new Proxy(response, { get(target, key) {
    if (key === 'end') return (body, ...args) => target.end(project(body), ...args);
    const value = Reflect.get(target, key);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
}

/** Observe the original service callbacks' output; never serve or authorize a route. */
export function createStHelperMessageServiceFactoryCandidate({ baseServiceFactory = options => new ManagedService(options),
  parse, approvedWorkIds, authorSend = false, authorScripts } = {}) {
  if (typeof baseServiceFactory !== 'function' || typeof parse !== 'function' || !Array.isArray(approvedWorkIds)
    || !approvedWorkIds.length || approvedWorkIds.some(id => typeof id !== 'string' || !id) || typeof authorSend !== 'boolean') {
    throw failure('Private original service factory, installed parser and approved original work IDs are required');
  }
  const ownerOptions = { version: '4.12.1', parse, approvedWorkIds: [...approvedWorkIds], authorSend,
    authorScripts: authorSend && Array.isArray(authorScripts) ? [...authorScripts] : undefined };
  return supplied => baseServiceFactory({ ...supplied,
    onBridge(request, response, url) {
      let project = null;
      if (request.method === 'GET' && !url.search) {
        if (url.pathname === prefix + 'unified-browser-runtime.mjs') project = source => {
          const double = projectStHelperMessageSettlementRuntimeSourceCandidate(projectStHelperMessageRuntimeSourceCandidate(source));
          return authorSend ? projectStHelperAuthorSendRuntimeSourceCandidate(double) : double;
        };
        if (url.pathname === prefix + 'native-bridge.mjs') project = projectStHelperMessageSettlementBridgeSourceCandidate;
      }
      return supplied.onBridge(request, project ? endProxy(response, project) : response, url);
    },
    beforeProxy(request, response, url) {
      const target = request.method === 'GET' && !url.search && url.pathname === HELPER4121_ENTRY_URL;
      return supplied.beforeProxy(request, target ? endProxy(response, source => {
        // Only the existing authorized event-stop supplier emits this postimage.
        // Ordinary upstream proxy responses do not pass through this end hook.
        if (!hasEventStopProjection(source)) return source;
        return projectHelper4121MessageOwnerSource(source, ownerOptions);
      }) : response, url);
    },
  });
}

/** Narrow projection of the current cumulative entry, not an old whole-file replacement. */
export function projectStHelperMessageEntrySourceCandidate(source) {
  const mark = '/* world-runtime-helper-message-entry-r1 */';
  const seam = '...(options.serviceFactory&&{serviceFactory:options.serviceFactory})';
  const guard = "  if(options.memory?.enabled===true)throw Object.assign(new Error('Native content candidate has no optional-memory composition'),{code:'ST_PLAY_MEMORY_UNINSTALLED'});";
  if (typeof source !== 'string' || source.includes(mark) || source.split(seam).length !== 2 || source.split(guard).length !== 2) {
    throw failure('Current cumulative native-content entry seam missing or repeated');
  }
  const output = source.replace(guard, `${guard}
  if(options.helperMessageOwner?.enabled===true && options.helperEventStop?.enabled!==true)
    throw Object.assign(new Error('Message owner requires the same fixed Helper event-stop supplier'),{code:'ST_HELPER_MESSAGE_SOURCE_DRIFT'});`)
    .replace(seam, `...((options.serviceFactory||options.helperMessageOwner?.enabled===true)&&{serviceFactory:options.helperMessageOwner?.enabled===true?createStHelperMessageServiceFactoryCandidate({baseServiceFactory:options.serviceFactory,parse:createRequire(path.join(distributionRoot,'package.json'))('acorn').parse,approvedWorkIds:options.helperMessageOwner.approvedWorkIds}):options.serviceFactory})`);
  return `import { createStHelperMessageServiceFactoryCandidate } from './unified-helper-message-service.candidate.mjs';\n${output}\n${mark}\n`;
}

/** Opt-in author supplier on the same cumulative factory; the main owner supplies its private permission. */
export function projectStHelperAuthorSendEntrySourceCandidate(source) {
  const marker = '/* world-runtime-helper-author-send-entry-r1 */';
  const guard = "  if(options.memory?.enabled===true)throw Object.assign(new Error('Native content candidate has no optional-memory composition'),{code:'ST_PLAY_MEMORY_UNINSTALLED'});";
  const seam = "parse:createRequire(path.join(distributionRoot,'package.json'))('acorn').parse,approvedWorkIds:options.helperMessageOwner.approvedWorkIds}):options.serviceFactory})";
  if (typeof source !== 'string' || source.includes(marker) || !source.includes('/* world-runtime-helper-message-entry-r1 */')
    || source.split(guard).length !== 2 || source.split(seam).length !== 2) {
    throw failure('Current cumulative author-send entry seam missing or repeated');
  }
  const output = source.replace(guard, `${guard}
  if(options.helperAuthorSend?.enabled===true && (options.helperMessageOwner?.enabled!==true || options.helperEventStop?.enabled!==true))
    throw Object.assign(new Error('Author send requires the same approved message owner and fixed Helper supplier'),{code:'ST_HELPER_MESSAGE_SOURCE_DRIFT'});`)
    .replace(seam, seam.replace('approvedWorkIds:options.helperMessageOwner.approvedWorkIds}',
      'approvedWorkIds:options.helperMessageOwner.approvedWorkIds,authorSend:options.helperAuthorSend?.enabled===true,authorScripts:options.helperAuthorSend?.scripts}'));
  return `${output}\n${marker}\n`;
}

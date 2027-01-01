import { hasEventStopProjection } from './unified-helper-event-stop.candidate.mjs';
import { ManagedService } from './managed-service.mjs';
import { projectHelperCharacterConfirmationSource, projectStHelperCharacterDialogConsumer } from './helper-character-confirmation-source.candidate.mjs';

const prefix = '/__managed/unified-execution/';
const helperEntry = '/scripts/extensions/third-party/JS-Slash-Runner/dist/index.js';
const fail = message => Object.assign(new Error(message), { code: 'ST_HELPER_CONFIRMATION_SOURCE_DRIFT' });
function endProxy(response, project) {
  return new Proxy(response, { get(target, key) {
    if (key === 'end') return (body, ...args) => target.end(project(body), ...args);
    const value = Reflect.get(target, key);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
}

/** 仅累计已有原供应输出；本wrapper不建立路由或授权。 */
export function createStHelperCharacterConfirmationServiceFactory({ baseServiceFactory = options => new ManagedService(options),
  parse, approvedWorkIds } = {}) {
  if (typeof baseServiceFactory !== 'function' || typeof parse !== 'function' || !Array.isArray(approvedWorkIds)
    || !approvedWorkIds.length || approvedWorkIds.some(id => typeof id !== 'string' || !id.trim() || id !== id.trim())
    || new Set(approvedWorkIds).size !== approvedWorkIds.length) throw fail('Fixed parser and explicit original avatar IDs required');
  const ownerOptions = { version: '4.12.1', parse, approvedWorkIds: [...approvedWorkIds] };
  return supplied => baseServiceFactory({ ...supplied,
    onBridge(request, response, url) {
      const target = request.method === 'GET' && !url.search && url.pathname === prefix + 'unified-work-renderer.mjs';
      return supplied.onBridge(request, target ? endProxy(response, projectStHelperCharacterDialogConsumer) : response, url);
    },
    beforeProxy(request, response, url) {
      const target = request.method === 'GET' && !url.search && url.pathname === helperEntry;
      return supplied.beforeProxy(request, target ? endProxy(response, source => {
        if (!hasEventStopProjection(source)
          || !source.includes('/* world-runtime-helper-message-owner-r1 */')) return source;
        return projectHelperCharacterConfirmationSource(source, ownerOptions);
      }) : response, url);
    },
  });
}

export function projectStHelperCharacterConfirmationEntry(source) {
  const marker = '/* world-runtime-helper-character-confirmation-entry-v1 */';
  const guard = "  if(options.memory?.enabled===true)throw Object.assign(new Error('Native content candidate has no optional-memory composition'),{code:'ST_PLAY_MEMORY_UNINSTALLED'});";
  const seam = 'createStHelperMessageServiceFactoryCandidate({baseServiceFactory:options.serviceFactory,parse:';
  if (typeof source !== 'string' || source.includes(marker) || !source.includes('/* world-runtime-helper-message-entry-r1 */')
    || source.split(guard).length !== 2 || source.split(seam).length !== 2) throw fail('Current cumulative Helper entry seam missing or repeated');
  const result = source.replace(guard, `${guard}
  if(options.helperCharacterConfirmation?.enabled===true && (options.helperMessageOwner?.enabled!==true || options.helperEventStop?.enabled!==true))
    throw Object.assign(new Error('Character confirmation requires the same approved message owner and fixed Helper supplier'),{code:'ST_HELPER_CONFIRMATION_SOURCE_DRIFT'});`)
    .replace(seam, `createStHelperMessageServiceFactoryCandidate({baseServiceFactory:options.helperCharacterConfirmation?.enabled===true?createStHelperCharacterConfirmationServiceFactory({baseServiceFactory:options.serviceFactory,parse:createRequire(path.join(distributionRoot,'package.json'))('acorn').parse,approvedWorkIds:options.helperMessageOwner.approvedWorkIds}):options.serviceFactory,parse:`);
  return `import { createStHelperCharacterConfirmationServiceFactory } from './helper-character-confirmation-service.candidate.mjs';\n${result}\n${marker}\n`;
}

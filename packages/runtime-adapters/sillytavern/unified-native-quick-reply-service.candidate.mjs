import { readFile } from 'node:fs/promises';
import { projectSt119QuickReplySetSourceCandidate } from './unified-native-quick-reply.candidate.mjs';
import { ST_QUICK_REPLY_INDEX_URL, ST_QUICK_REPLY_PLAYER_PATHS, projectStQuickReplyScopeSourceCandidate,
  projectStQuickReplyRuntimeCandidate } from './unified-native-quick-reply-player-projection.candidate.mjs';

export const ST_QUICK_REPLY_SET_URL = '/scripts/extensions/quick-reply/src/QuickReplySet.js';

/** Native imports continue to resolve the same class, static list and callbacks. */
export function wrapSt119ManualQuickReplyExecutionFactoryCandidate(baseFactory, { quickReplySetSource, quickReplyIndexSource }) {
  const projected = new Map([
    [ST_QUICK_REPLY_SET_URL, projectSt119QuickReplySetSourceCandidate(quickReplySetSource)],
    [ST_QUICK_REPLY_INDEX_URL, projectStQuickReplyScopeSourceCandidate(quickReplyIndexSource)],
  ]);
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
        if (authorized && unifiedCharacterDocument && request.method === 'GET' && projected.has(url.pathname) && !url.search) {
          response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store',
            'Content-Security-Policy': "frame-ancestors 'self' http://127.0.0.1:* http://localhost:*", 'Referrer-Policy': 'no-referrer' });
          response.end(projected.get(url.pathname));
          return false;
        }
        return authorized;
      },
    });
  };
}

export async function buildSt119QuickReplyRuntimeCandidate(moduleSources, bootstrapSource) {
  const [player, manual] = await Promise.all(ST_QUICK_REPLY_PLAYER_PATHS.map(path =>
    readFile(new URL(path.split('/').at(-1).replace('.mjs', '.candidate.mjs'), import.meta.url), 'utf8')));
  return projectStQuickReplyRuntimeCandidate(moduleSources, bootstrapSource, { player, manual });
}

/** Private composition of the already installed deferred intake, not a new default. */
export function projectSt119QuickReplyEntryCandidate(source) {
  const ownerImport = './unified-native-quick-reply-service.candidate.mjs';
  const branch = '  return createStUnifiedHostCandidate({nativeOptions:options,executionServiceFactory,unifiedPlayEnabled:true});';
  const slash = 'projectStDeferredPlayerSlash(slashCommandSource)';
  const input = 'projectStDeferredRegenerationScript(projectStNativeCommandOutcomeScriptSourceCandidate(';
  const moduleProjection = 'projectStNativeImageZoomModuleSourcesCandidate(projectStNativeCommandCancelModuleSourcesCandidate(projectStNativeRowIdentityModuleSourcesCandidate(moduleSources)))';
  const runtime = `moduleSources:${moduleProjection},nativeBridgeSource`;
  const compose = '  const executionServiceFactory=wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate(';
  if (typeof source !== 'string' || source.includes(ownerImport) || [branch, slash, input, runtime, compose].some(marker => source.split(marker).length !== 2)) {
    throw Object.assign(new Error('Quick Reply requires the complete deferred ST command-settlement entry'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  const header = `import { ST_QUICK_REPLY_SET_URL, buildSt119QuickReplyRuntimeCandidate, wrapSt119ManualQuickReplyExecutionFactoryCandidate } from '${ownerImport}';
import { buildStNativeContentBootstrapCandidate } from './unified-native-content-service.candidate.mjs';
`;
  return header + source.replace(runtime, '...runtimeSources,nativeBridgeSource')
    .replace(compose, `  const nativeModules=${moduleProjection};
  const runtimeSources=options.quickReply?.enabled === true
    ? await buildSt119QuickReplyRuntimeCandidate(nativeModules, buildStNativeContentBootstrapCandidate())
    : { moduleSources:nativeModules };
${compose}`)
    .replace(branch, `  const factory = options.quickReply?.enabled === true
    ? wrapSt119ManualQuickReplyExecutionFactoryCandidate(executionServiceFactory, {
        quickReplySetSource: await readFile(path.join(distributionRoot, 'public', ST_QUICK_REPLY_SET_URL.slice(1)), 'utf8'),
        quickReplyIndexSource: await readFile(path.join(distributionRoot, 'public/scripts/extensions/quick-reply/index.js'), 'utf8'),
      })
    : executionServiceFactory;
  return createStUnifiedHostCandidate({nativeOptions:options,executionServiceFactory:factory,unifiedPlayEnabled:true});`);
}

/** 当前累计 Helper Event Stop 入口的独立投影；旧 const 入口合同不变。 */
export function projectSt119QuickReplyHelperEventStopEntryCandidate(source) {
  const ownerImport = './unified-native-quick-reply-service.candidate.mjs';
  const branch = '  return createStUnifiedHostCandidate({nativeOptions:options,executionServiceFactory,unifiedPlayEnabled:true});';
  const slash = 'projectStDeferredPlayerSlash(slashCommandSource)';
  const input = 'projectStDeferredRegenerationScript(projectStNativeCommandOutcomeScriptSourceCandidate(';
  const moduleProjection = 'projectStNativeImageZoomModuleSourcesCandidate(projectStNativeCommandCancelModuleSourcesCandidate(projectStNativeRowIdentityModuleSourcesCandidate(moduleSources)))';
  const runtime = `moduleSources:${moduleProjection},nativeBridgeSource`;
  const compose = '  let executionServiceFactory=wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate(';
  const composeEnd = `}), ${slash});\n`;
  const stop = `  if (options.helperEventStop?.enabled === true) {
    const midtermHelperProfileRoot = path.join(path.resolve(options.dataRoot), 'default-user', 'extensions', 'JS-Slash-Runner');
    const [helperSource, helperManifestText] = await Promise.all([
      readFile(path.join(midtermHelperProfileRoot, 'dist/index.js'), 'utf8'),
      readFile(path.join(midtermHelperProfileRoot, 'manifest.json'), 'utf8'),
    ]);
    executionServiceFactory = wrapHelper4121EventStopExecutionFactory(executionServiceFactory, {
      enabled: true, helperSource, helperManifest: JSON.parse(helperManifestText),
    });
  }
`;
  const imports = [
    "import { projectStDeferredRegenerationScript, projectStDeferredPlayerSlash } from './project-regeneration-settlement.mjs';",
    "import { wrapHelper4121EventStopExecutionFactory } from './unified-helper-event-stop-service.candidate.mjs';",
    "import { projectStNativeImageZoomModuleSourcesCandidate } from './unified-native-image-zoom.candidate.mjs';",
    "import { projectStNativeCommandCancelModuleSourcesCandidate } from './unified-native-command-cancel.candidate.mjs';",
    "import { projectStNativeCommandOutcomeScriptSourceCandidate } from './unified-native-command-outcome.candidate.mjs';",
    "import { wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate } from './unified-native-command-outcome-service.candidate.mjs';",
    "import { projectSt119NativeRowIdentitySourceCandidate, projectStNativeRowIdentityModuleSourcesCandidate } from './unified-native-row-identity.candidate.mjs';",
    "import path from 'node:path';",
    "import {readFile} from 'node:fs/promises';",
    "import {createStUnifiedHostCandidate} from './unified-host-candidate.mjs';",
    "import {createSt119NativeContentCommandMutationExecutionServiceFactoryCandidate as createSt119NativeContentExecutionServiceFactoryCandidate} from './unified-native-command-mutation-service.candidate.mjs';",
  ];
  const markers = [branch, slash, input, runtime, compose, composeEnd, stop + branch, ...imports,
    'wrapHelper4121EventStopExecutionFactory(', 'executionServiceFactory=', 'executionServiceFactory ='];
  const projectedMarkers = [ownerImport, 'buildStNativeContentBootstrapCandidate', 'buildSt119QuickReplyRuntimeCandidate',
    'wrapSt119ManualQuickReplyExecutionFactoryCandidate', '  const nativeModules=', '  const runtimeSources=', '  const factory ='];
  if (typeof source !== 'string' || projectedMarkers.some(marker => source.includes(marker))
    || markers.some(marker => source.split(marker).length !== 2)) {
    throw Object.assign(new Error('Quick Reply requires the complete cumulative Helper Event Stop ST entry'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  const start = source.indexOf(compose), inputAt = source.indexOf(input), runtimeAt = source.indexOf(runtime);
  const end = source.indexOf(composeEnd), stopAt = source.indexOf(stop);
  if (imports.some(marker => source.indexOf(marker) >= start)
    || !(start < inputAt && inputAt < runtimeAt && runtimeAt < end)
    || end + composeEnd.length !== stopAt) {
    throw Object.assign(new Error('Quick Reply requires the original factory then the final Helper Event Stop wrapper'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  const header = `import { ST_QUICK_REPLY_SET_URL, buildSt119QuickReplyRuntimeCandidate, wrapSt119ManualQuickReplyExecutionFactoryCandidate } from '${ownerImport}';
import { buildStNativeContentBootstrapCandidate } from './unified-native-content-service.candidate.mjs';
`;
  return header + source.replace(runtime, '...runtimeSources,nativeBridgeSource')
    .replace(compose, `  const nativeModules=${moduleProjection};
  const runtimeSources=options.quickReply?.enabled === true
    ? await buildSt119QuickReplyRuntimeCandidate(nativeModules, buildStNativeContentBootstrapCandidate())
    : { moduleSources:nativeModules };
${compose}`)
    .replace(branch, `  const factory = options.quickReply?.enabled === true
    ? wrapSt119ManualQuickReplyExecutionFactoryCandidate(executionServiceFactory, {
        quickReplySetSource: await readFile(path.join(distributionRoot, 'public', ST_QUICK_REPLY_SET_URL.slice(1)), 'utf8'),
        quickReplyIndexSource: await readFile(path.join(distributionRoot, 'public/scripts/extensions/quick-reply/index.js'), 'utf8'),
      })
    : executionServiceFactory;
  return createStUnifiedHostCandidate({nativeOptions:options,executionServiceFactory:factory,unifiedPlayEnabled:true});`);
}

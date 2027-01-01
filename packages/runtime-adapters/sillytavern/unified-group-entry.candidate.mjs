import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createSt119ExecutionServiceFactory } from './unified-service-candidate.mjs';
import { createStUnifiedHostCandidate } from './unified-host-candidate.mjs';
import { projectSt119NativeRowIdentitySourceCandidate } from './unified-native-row-identity.candidate.mjs';
import { projectStNativeCommandOutcomeScriptSourceCandidate } from './unified-native-command-outcome.candidate.mjs';
import { wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate } from './unified-native-command-outcome-service.candidate.mjs';
import { projectStNativeCommandCancelModuleSourcesCandidate } from './unified-native-command-cancel.candidate.mjs';
import { projectStNativeImageZoomModuleSourcesCandidate } from './unified-native-image-zoom.candidate.mjs';
import { wrapSt119ManagedGroupOpenExecutionCandidate } from './unified-native-group-open-service.candidate.mjs';
import { createSt119GroupCatalog } from './unified-group-catalog.mjs';
import { createSt119GroupProxyGuard } from './unified-group-proxy-guard.mjs';
import { extendSt119GroupBridge } from './unified-group-bridge.candidate.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });

/** Cold, private assembly. Leaves the existing default and other entries intact. */
export async function createStUnifiedGroupAdapterCandidate(options) {
  if (options?.groupExecution?.enabled !== true || !options.distributionRoot) {
    throw fail('ST_PLAY_BINDING_REQUIRED', 'Explicit private groupExecution and fixed ST distributionRoot are required');
  }
  if (options.memory?.enabled === true) throw fail('ST_PLAY_MEMORY_UNINSTALLED', 'ST group execution has no optional-memory composition');
  const distributionRoot = path.resolve(options.distributionRoot);
  const pkgPath = path.join(distributionRoot, 'package.json');
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
  if (pkg.name !== 'sillytavern' || pkg.version !== '1.19.0' || pkg.license !== 'AGPL-3.0') {
    throw fail('ST_UNIFIED_SOURCE_DRIFT', 'ST group execution requires retained SillyTavern 1.19.0 AGPL-3.0 source');
  }
  const local = name => readFile(new URL(`./${name}`, import.meta.url), 'utf8');
  const stock = name => readFile(path.join(distributionRoot, 'public', name), 'utf8');
  const [indexHtml, script, chatSource, reasoningSource, slashSource, groupSource, rossSource, documentModuleSource, nativeBridgeSource] = await Promise.all([
    ...['index.html', 'script.js', 'scripts/chats.js', 'scripts/reasoning.js', 'scripts/slash-commands.js', 'scripts/group-chats.js', 'scripts/RossAscends-mods.js'].map(stock),
    local('unified-execution-document.mjs'), local('unified-native-bridge.mjs'),
  ]);
  const names = ['unified-browser-runtime.mjs', 'unified-play.mjs', 'unified-native-binding.mjs',
    'unified-save-verifier.mjs', 'unified-rpc.mjs', 'unified-work-renderer.mjs', 'message-identity.mjs', 'helper-write-settlement.mjs'];
  const modules = Object.fromEntries(await Promise.all(names.map(async name => [name, await local(name)])));
  const scriptSource = projectStNativeCommandOutcomeScriptSourceCandidate(projectSt119NativeRowIdentitySourceCandidate(script));
  const moduleSources = projectStNativeImageZoomModuleSourcesCandidate(projectStNativeCommandCancelModuleSourcesCandidate(modules));
  const factory = createSt119ExecutionServiceFactory({ indexHtml, scriptSource, chatSource, reasoningSource, documentModuleSource,
    htmlParser: createRequire(pkgPath)('parse5'), unifiedRuntime: { nativeBridgeSource, nativeBridgeIsUnified: true, moduleSources, extendCloseBridge: extendSt119GroupBridge },
    ...(options.serviceFactory && { serviceFactory: options.serviceFactory }) });
  const executionServiceFactory = wrapSt119ManagedGroupOpenExecutionCandidate(
    wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate(factory, slashSource), { groupSource, rossSource });
  return createStUnifiedHostCandidate({ nativeOptions: { ...options,
    groupResume: { createCatalog: createSt119GroupCatalog, createProxyGuard: createSt119GroupProxyGuard } }, executionServiceFactory });
}

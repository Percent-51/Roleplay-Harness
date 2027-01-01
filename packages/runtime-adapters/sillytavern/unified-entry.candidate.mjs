import { projectStNativeImageZoomModuleSourcesCandidate } from './unified-native-image-zoom.candidate.mjs';
import { projectStNativeCommandCancelModuleSourcesCandidate } from './unified-native-command-cancel.candidate.mjs';
import { projectStNativeCommandOutcomeScriptSourceCandidate } from './unified-native-command-outcome.candidate.mjs';
import { wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate } from './unified-native-command-outcome-service.candidate.mjs';
import { projectSt119NativeRowIdentitySourceCandidate, projectStNativeRowIdentityModuleSourcesCandidate } from './unified-native-row-identity.candidate.mjs';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createSt119ExecutionServiceFactory } from './unified-service-candidate.mjs';
import { createStUnifiedHostCandidate } from './unified-host-candidate.mjs';

/**
 * Cold opt-in candidate entry. Loads retained local sources/dependencies only;
 * constructs but never starts a native service. No package-export/v1 changes.
 * unifiedPlayEnabled remains false until main has actual acceptance evidence.
 */
export async function createStUnifiedAdapterCandidate(options) {
  if (options?.memory?.enabled === true) throw Object.assign(
    new Error('ST stable optional-memory binding has not been installed in this cold unified candidate; use its explicit adoption boundary'),
    { code: 'ST_PLAY_MEMORY_UNINSTALLED' });
  if (!options?.distributionRoot) throw Object.assign(new Error('Fixed local ST distributionRoot is required'), { code: 'ST_PLAY_BINDING_REQUIRED' });
  const distributionRoot = path.resolve(options.distributionRoot);
  const pkg = JSON.parse(await readFile(path.join(distributionRoot, 'package.json'), 'utf8'));
  if (pkg.name !== 'sillytavern' || pkg.version !== '1.19.0' || pkg.license !== 'AGPL-3.0') {
    throw Object.assign(new Error('ST unified candidate requires retained SillyTavern 1.19.0 AGPL-3.0 source'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  const htmlParser = createRequire(path.join(distributionRoot, 'package.json'))('parse5');
  const [indexHtml, scriptSource, documentModuleSource, nativeBridgeSource, chatSource, reasoningSource] = await Promise.all([
    readFile(path.join(distributionRoot, 'public', 'index.html'), 'utf8'),
    readFile(path.join(distributionRoot, 'public', 'script.js'), 'utf8'),
    readFile(new URL('./unified-execution-document.mjs', import.meta.url), 'utf8'),
    readFile(new URL('./bridge.js', import.meta.url), 'utf8'),
    readFile(path.join(distributionRoot, 'public', 'scripts', 'chats.js'), 'utf8'),
    readFile(path.join(distributionRoot, 'public', 'scripts', 'reasoning.js'), 'utf8'),
  ]);
  const names = ['unified-browser-runtime.mjs', 'unified-play.mjs', 'unified-native-binding.mjs',
    'unified-save-verifier.mjs', 'unified-rpc.mjs', 'unified-work-renderer.mjs'];
  const moduleSources = Object.fromEntries(await Promise.all(names.map(async name =>
    [name, await readFile(new URL(`./${name}`, import.meta.url), 'utf8')])));
  const slashCommandSource=await readFile(path.join(distributionRoot,'public/scripts/slash-commands.js'),'utf8');
  const executionServiceFactory = wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate(createSt119ExecutionServiceFactory({ indexHtml, scriptSource:projectStNativeCommandOutcomeScriptSourceCandidate(projectSt119NativeRowIdentitySourceCandidate(scriptSource)), documentModuleSource, chatSource, reasoningSource,
    htmlParser, unifiedRuntime: { nativeBridgeSource, moduleSources:projectStNativeImageZoomModuleSourcesCandidate(projectStNativeCommandCancelModuleSourcesCandidate(projectStNativeRowIdentityModuleSourcesCandidate(moduleSources))) },
    ...(options.serviceFactory && { serviceFactory: options.serviceFactory }) }), slashCommandSource);
  return createStUnifiedHostCandidate({ nativeOptions: options, executionServiceFactory,
    unifiedPlayEnabled: options.unifiedPlayEnabled === true });
}

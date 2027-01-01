import { projectStNativeImageZoomModuleSourcesCandidate } from './unified-native-image-zoom.candidate.mjs';
import { projectStNativeCommandCancelModuleSourcesCandidate } from './unified-native-command-cancel.candidate.mjs';
import { projectStNativeCommandOutcomeScriptSourceCandidate } from './unified-native-command-outcome.candidate.mjs';
import { wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate } from './unified-native-command-outcome-service.candidate.mjs';
import { projectSt119NativeRowIdentitySourceCandidate, projectStNativeRowIdentityModuleSourcesCandidate } from './unified-native-row-identity.candidate.mjs';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createSt119CaptionExecutionServiceFactory } from './unified-caption-service.candidate.mjs';
import { createStUnifiedHostCandidate } from './unified-host-candidate.mjs';

export const ST_CAPTION_EXECUTION_REVISION = 'caption-execution-r2-terminal-adopted';

/** Independent explicit candidate. Uses original configured caption service,
 * never opens a service/database or changes settings during construction. */
export async function createStUnifiedCaptionAdapterCandidate(options) {
  if (options?.caption?.enabled !== true) throw Object.assign(
    new Error('Use the default ST entry when caption execution is not explicitly enabled'), { code: 'ST_PLAY_BINDING_REQUIRED' });
  if (options?.memory?.enabled === true) throw Object.assign(
    new Error('Caption candidate has no optional-memory integration; use the approved memory entry'), { code: 'ST_PLAY_MEMORY_UNINSTALLED' });
  if (!options.distributionRoot) throw Object.assign(new Error('Fixed local ST distributionRoot is required'), { code: 'ST_PLAY_BINDING_REQUIRED' });
  const distributionRoot = path.resolve(options.distributionRoot);
  const pkg = JSON.parse(await readFile(path.join(distributionRoot, 'package.json'), 'utf8'));
  if (pkg.name !== 'sillytavern' || pkg.version !== '1.19.0' || pkg.license !== 'AGPL-3.0') throw Object.assign(
    new Error('Caption candidate requires retained SillyTavern 1.19.0 AGPL-3.0'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  const htmlParser = createRequire(path.join(distributionRoot, 'package.json'))('parse5');
  const [indexHtml, scriptSource, chatSource, reasoningSource, captionSource, documentModuleSource, nativeBridgeSource] = await Promise.all([
    readFile(path.join(distributionRoot, 'public/index.html'), 'utf8'),
    readFile(path.join(distributionRoot, 'public/script.js'), 'utf8'),
    readFile(path.join(distributionRoot, 'public/scripts/chats.js'), 'utf8'),
    readFile(path.join(distributionRoot, 'public/scripts/reasoning.js'), 'utf8'),
    readFile(path.join(distributionRoot, 'public/scripts/extensions/caption/index.js'), 'utf8'),
    readFile(new URL('./unified-execution-document.mjs', import.meta.url), 'utf8'),
    readFile(new URL('./bridge.js', import.meta.url), 'utf8'),
  ]);
  const names = ['unified-browser-runtime.mjs', 'unified-play.mjs', 'unified-native-binding.mjs',
    'unified-save-verifier.mjs', 'unified-rpc.mjs', 'unified-work-renderer.mjs'];
  const moduleSources = Object.fromEntries(await Promise.all(names.map(async name =>
    [name, await readFile(new URL(`./${name}`, import.meta.url), 'utf8')])));
  const slashCommandSource=await readFile(path.join(distributionRoot,'public/scripts/slash-commands.js'),'utf8');
  const executionServiceFactory = wrapStNativeCommandOutcomeExecutionServiceFactoryCandidate(createSt119CaptionExecutionServiceFactory({ indexHtml, scriptSource:projectStNativeCommandOutcomeScriptSourceCandidate(projectSt119NativeRowIdentitySourceCandidate(scriptSource)), chatSource, reasoningSource,
    captionSource, documentModuleSource, htmlParser, unifiedRuntime: { nativeBridgeSource, moduleSources:projectStNativeImageZoomModuleSourcesCandidate(projectStNativeCommandCancelModuleSourcesCandidate(projectStNativeRowIdentityModuleSourcesCandidate(moduleSources))) },
    ...(options.serviceFactory && { serviceFactory: options.serviceFactory }) }), slashCommandSource);
  return createStUnifiedHostCandidate({ nativeOptions: options, executionServiceFactory,
    unifiedPlayEnabled: options.unifiedPlayEnabled === true });
}

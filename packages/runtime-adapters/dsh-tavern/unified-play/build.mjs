import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extractFrameRuntime } from './extract-frame-runtime.mjs';
import { collectOfficialMarkdownAssets } from './extract-markdown-runtime.mjs';

/** Offline asset build. A new output directory only; never writes source/lib. */
export async function collectUnifiedPlayAssets({ sourceRoot, dependencyAnchor = process.env.DSH_TAVERN_HOST_DEPENDENCY_ANCHOR, nativeStory = false }) {
  if (nativeStory === true) {
    const { collectNativeStoryAssets } = await import('./build-native-story.mjs');
    return collectNativeStoryAssets({ sourceRoot, dependencyAnchor });
  }
  const source = resolve(sourceRoot);
  const pkg = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  if (pkg.version !== '3.3.0') throw new Error(`DSHT_SOURCE_VERSION:${pkg.version}`);
  const require = createRequire(join(source, 'tavern-plugin/package.json'));
  const { parse } = require('acorn');
  const frame = await extractFrameRuntime({ sourceRoot: source });
  const execution = await extractFrameRuntime({ sourceRoot: source, requestedRoots:
    ['createTavernScriptExecutionModule', 'tavernScriptRuntimeReady', 'installFrameStorageBridge', 'createTavernFrameSlashExecutor', 'tavernErrorHub', 'cardStagePrefs', 'cardStageKey'] });
  const story = await extractFrameRuntime({ sourceRoot: source, requestedRoots:
    ['tavernStoryTranscriptRows', 'projectionPartsOf', 'tavernStoryTranscriptStreamRows'] });
  const assets = new Map([['official-frame-runtime.mjs', frame.source], ['official-story-runtime.mjs', story.source], ['official-script-runtime.mjs', execution.source]]);
  assets.set('acorn.mjs', await readFile(join(require.resolve('acorn'), '..', 'acorn.mjs')));
  assets.set('acorn-LICENSE', await readFile(join(require.resolve('acorn/package.json'), '..', 'LICENSE')));
  for (const name of ['surface-client.mjs', 'surface-entry.mjs', 'script-host.mjs', 'opening-setup-client.mjs', 'markdown-client.mjs', 'work-dom.mjs', 'execution-client.mjs', 'execution-entry.mjs', 'card-stage-client.mjs', 'card-stage-entry.mjs', 'session-patch-client.mjs']) {
    assets.set(name, await readFile(new URL(name, import.meta.url), 'utf8'));
  }
  const markdown = await collectOfficialMarkdownAssets({ sourceRoot: source, dependencyAnchor });
  for (const [name, bytes] of markdown.assets) assets.set(`markdown/${name}`, bytes);
  for (const [name, text] of assets) if (/\.(?:m?js)$/.test(name)) parse(text.toString(), { ecmaVersion: 'latest', sourceType: 'module' });
  const manifest = { source: { project: 'dsh-tavern', version: '3.3.0', commit: 'c8f31d62689092646517cb05955101e0bad2fb69', license: 'AGPL-3.0' },
    dependencies: { node: process.versions.node, acorn: require('acorn/package.json').version, typescript: markdown.typescript },
    markdown: { project: '@deepseek-ai/dsh-web-frontend', version: markdown.version, license: markdown.license, entry: markdown.entry,
      declarations: markdown.declarations, initializers: markdown.effects, styles: markdown.styles },
    frame: { roots: frame.roots, declarations: frame.declarations }, story: { roots: story.roots, declarations: story.declarations },
    execution: { roots: execution.roots, declarations: execution.declarations },
    patches: ['buildTavernFrameDocument.readyReporter: bounded paint wait after original Helper/DOM gate; exact-token delivery once',
      'createTavernMessageFrameLifecycle.flushRuntime: explicit coalesced report drain',
      'configureFrameRuntime: original clipExportTransport seam', 'flushFrameStorage: original save boolean becomes explicit failure',
      'createTavernScriptExecutionModule: pause/resume claims; explicit awaited release and post-save disposal',
      'createTavernScriptExecutionModule: native-approved work DOM readiness gates original claims/chat announcements',
      'tavernErrorHub: original diagnostics projected to visible work status without changing script readiness',
      'releaseTavernHostJQueryHandlers: include native-approved same-session work peer documents; retain original Function-realm cleanup',
      'mountCardStageRegion: inject original lifecycle options; expose snapshot/runtime flush/exact frame-token readiness',
      'createTavernHelperScriptRuntime: pending-event/generation inspect; explicit RPC/compatibility drain'],
    assets: [...assets].map(([name, text]) => ({ name, bytes: Buffer.byteLength(text) })) };
  return { assets, manifest, styles: markdown.styles.map(name => `markdown/${name}`) };
}

export async function buildUnifiedPlayAssets({ sourceRoot, outputRoot, dependencyAnchor, nativeStory = false }) {
  const source = resolve(sourceRoot), output = resolve(outputRoot);
  const { assets, manifest } = await collectUnifiedPlayAssets({ sourceRoot: source, dependencyAnchor, nativeStory });
  await mkdir(output, { recursive: false });
  for (const [name, text] of assets) {
    await mkdir(join(output, name, '..'), { recursive: true });
    await writeFile(join(output, name), text, { flag: 'wx' });
  }
  if (!assets.has('LICENSE')) await writeFile(join(output, 'LICENSE'), await readFile(join(source, 'LICENSE')), { flag: 'wx' });
  await writeFile(join(output, 'BUILD.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  return manifest;
}

/** Append to the main-owned cold CLI overlay; not an installation function. */
export function unifiedNativePatch({ sourceRoot, instanceRoot, nativeStory = false }) {
  if (!sourceRoot || !instanceRoot) throw new TypeError('Explicit fixed source and owned instance roots required');
  return `- insert:\n    - id: roleplay-harness-unified-play\n      name: ${JSON.stringify(pathToFileURL(fileURLToPath(new URL('./native-plugin.mjs', import.meta.url))).href)}\n      config:\n        sourceRoot: ${JSON.stringify(resolve(sourceRoot))}\n        workspaceRoot: ${JSON.stringify(join(resolve(instanceRoot), 'workspace'))}\n${nativeStory === true ? '        nativeStory: true\n' : ''}`;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [, , sourceRoot, outputRoot, dependencyAnchor] = process.argv;
  if (!sourceRoot || !outputRoot) throw new Error('Usage: node build.mjs <fixed-source-root> <new-output-directory> [fixed-runtime-package-anchor]');
  const result = await buildUnifiedPlayAssets({ sourceRoot, outputRoot, dependencyAnchor });
  console.log(JSON.stringify({ assets: result.assets, source: result.source, offline: true }));
}

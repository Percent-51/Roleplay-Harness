import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve, posix } from 'node:path';
import { collectUnifiedPlayAssets } from './build.mjs';
import { collectNativeGalPublicationAssets } from './build-gal-publication.mjs';
import { extractPermanentStoryRuntime } from './extract-permanent-story-runtime.mjs';

export const nativeStoryModules = Object.freeze([
  'bootstrap-surface-call.mjs', 'story-surface-entry.mjs', 'story-surface-client.mjs',
  'story-peer-owner.mjs', 'story-projection-peer-client.mjs', 'story-projection-client.mjs',
  'story-gal-work.mjs', 'gal-execution-work-story.mjs', 'gal-pack-bootstrap-lifetime.mjs',
  'permanent-story-presentation.mjs', 'execution-story-entry.mjs', 'execution-story-client.mjs',
  'execution-presentation.mjs', 'gal-card-page-rpc.mjs', 'native-stage-menu-rpc.mjs', 'native-stage-mods-client.mjs',
]);

/** Extract the original three cascade slots; never load the full Tavern client. */
async function collectTavernStyles(sourceRoot, parse) {
  const tree = parse(await readFile(join(sourceRoot, 'tavern-plugin/lib/client.js'), 'utf8'), { ecmaVersion: 'latest', sourceType: 'script' });
  const calls = [];
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'CallExpression' && node.callee?.name === 'installTavernStylesheet') calls.push(node);
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(walk);
      else if (child && typeof child === 'object') walk(child);
    }
  }
  walk(tree);
  assert.equal(calls.length, 1, 'DSHT_TAVERN_STYLES_CALL');
  const [, base, features] = calls[0].arguments;
  assert.equal(base?.type, 'Literal', 'DSHT_TAVERN_BASE_STYLE');
  assert.equal(features?.type, 'ArrayExpression', 'DSHT_TAVERN_FEATURE_STYLES');
  assert.equal(features.elements.length, 2, 'DSHT_TAVERN_CASCADE_SLOTS');
  const css = [base, ...features.elements].map(node => {
    assert.equal(node.type, 'Literal'); assert.equal(typeof node.value, 'string'); return node.value;
  });
  const names = ['tavern.css', 'features.css', 'features-after-stage.css'];
  return names.map((name, index) => ({ name: `native/styles/${name}`, owner: `dsh-tavern-plugin/${name}`, css: css[index] }));
}

export function assertNativeStoryImportClosure(assets, parse) {
  for (const [name, bytes] of assets) {
    if (!/\.(?:m?js)$/.test(name) || /^LICENSE(?:[-.]|$)/i.test(posix.basename(name))) continue;
    let tree;
    try { tree = parse(bytes.toString(), { ecmaVersion: 'latest', sourceType: 'module' }); }
    catch (error) { error.asset = name; throw error; }
    function walk(node) {
      if (!node || typeof node !== 'object') return;
      const specifier = ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type) ? node.source?.value : null;
      if (typeof specifier === 'string' && specifier.startsWith('.')) {
        const target = posix.normalize(posix.join(posix.dirname(name), specifier.split(/[?#]/)[0]));
        assert.ok(assets.has(target), `DSHT_NATIVE_STORY_IMPORT:${name} -> ${specifier}`);
      }
      for (const child of Object.values(node)) {
        if (Array.isArray(child)) child.forEach(walk);
        else if (child && typeof child === 'object') walk(child);
      }
    }
    walk(tree);
  }
}

/** Ordinary source collectors only. No frozen graph, copied BUILD.json or installation. */
export async function collectNativeStoryAssets({ sourceRoot, dependencyAnchor }) {
  const source = resolve(sourceRoot);
  const { parse } = createRequire(join(source, 'tavern-plugin/package.json'))('acorn');
  const base = await collectUnifiedPlayAssets({ sourceRoot: source, dependencyAnchor });
  const gal = await collectNativeGalPublicationAssets({ sourceRoot: source, dependencyAnchor });
  const assets = new Map(base.assets), collisions = [];
  for (const [name, bytes] of gal.assets) {
    if (assets.has(name) && !Buffer.from(assets.get(name)).equals(Buffer.from(bytes))) {
      assert.equal(name, 'markdown/official-markdown-runtime.mjs', 'DSHT_NATIVE_STORY_ASSET_COLLISION');
      const suffix = '\nexport {C as React};\nexport const ReactDOM=hC();\n';
      assert.equal(bytes.toString(), assets.get(name).toString() + suffix, 'DSHT_NATIVE_STORY_REACT_SEAM');
      collisions.push({ name, seam: 'same React/ReactDOM export pair' });
    }
    assets.set(name, bytes);
  }
  const story = await extractPermanentStoryRuntime({ sourceRoot: source, galRoots: gal.manifest.roots });
  assets.set('official-gal-runtime.mjs', story.source);
  for (const name of nativeStoryModules) assets.set(name, await readFile(new URL(name, import.meta.url)));
  const nativeStyles = await collectTavernStyles(source, parse);
  for (const style of nativeStyles) assets.set(style.name, style.css);
  const styles = [...new Set([...base.styles, ...gal.manifest.frontend.styles, ...nativeStyles.map(style => style.name)])];
  for (const name of styles) assert.ok(assets.has(name), `DSHT_NATIVE_STORY_STYLE:${name}`);
  assertNativeStoryImportClosure(assets, parse);
  const stylesheetOwners = Object.fromEntries(nativeStyles.map(style => [style.name, style.owner]));
  return { assets, styles, stylesheetOwners, nativeRoutes: gal.nativeRoutes ?? gal.manifest.nativeRoutes,
    manifest: { source: base.manifest.source, base: base.manifest, gal: gal.manifest,
      story: { roots: story.roots, declarations: story.declarations, storyLiveViews: story.storyLiveViews },
      collisions, styles, stylesheetOwners, entry: 'execution-story-entry.mjs', sameExecutionFactory: true,
      nativeRoutes: gal.nativeRoutes ?? gal.manifest.nativeRoutes,
      assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })) } };
}

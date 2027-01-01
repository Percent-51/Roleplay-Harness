import { readFile } from 'node:fs/promises';
import { posix } from 'node:path';

export const FIXED_STORY_ASSETS = 'dsh-fixed-story-assets@1';
export const FIXED_STORY_RESOURCE_ROOT = 'runtime/dsh-tavern/story-assets';
const fail = (message, details = {}, cause) => Object.assign(new Error(message, cause ? { cause } : undefined),
  { code: 'DSHT_FIXED_STORY_ASSET', ...details });
export function assertFixedStoryAssetName(name) {
  if (typeof name !== 'string' || !name || name.includes('\\') || /[:%?#\x00-\x1f]/u.test(name) ||
    name.startsWith('/') || posix.normalize(name) !== name || name === '..' || name.startsWith('../'))
    throw fail('固定Story资产名称越界或不规范', { asset: name });
  return name;
}
export function assertFixedStoryManifest(manifest, { assetCount = 182 } = {}) {
  if (manifest?.source?.project !== 'dsh-tavern' || manifest.source.version !== '3.3.0' ||
    manifest.source.commit !== 'c8f31d62689092646517cb05955101e0bad2fb69' || manifest.source.license !== 'AGPL-3.0' ||
    manifest.entry !== 'execution-story-entry.mjs' || manifest.sameExecutionFactory !== true ||
    !Number.isSafeInteger(assetCount) || assetCount < 1 ||
    !Array.isArray(manifest.assets) || manifest.assets.length !== assetCount || !Array.isArray(manifest.styles))
    throw fail('固定Story BUILD身份、原入口或完整库存不符');
  const names = new Set(), folded = new Set();
  for (const row of manifest.assets) {
    assertFixedStoryAssetName(row.name);
    if (!Number.isSafeInteger(row.bytes) || row.bytes < 0 || names.has(row.name) || folded.has(row.name.toLowerCase()))
      throw fail('固定Story资产库存重复或字节数非法', { asset: row.name });
    names.add(row.name); folded.add(row.name.toLowerCase());
  }
  for (const name of ['official-gal-runtime.mjs', 'official-gal-plugin.mjs', 'official-frame-runtime.mjs',
    'execution-story-entry.mjs', 'story-surface-entry.mjs', 'card-stage-entry.mjs', 'surface-entry.mjs', 'LICENSE', 'acorn-LICENSE'])
    if (!names.has(name)) throw fail('固定Story缺少原必要资产', { asset: name });
  for (const name of manifest.styles) if (!names.has(name) || !name.endsWith('.css'))
    throw fail('固定Story样式库存缺失', { asset: name });
  for (const [name, owner] of Object.entries(manifest.stylesheetOwners ?? {}))
    if (!manifest.styles.includes(name) || typeof owner !== 'string' || !owner) throw fail('固定Story stylesheet owner不符', { asset: name });
  for (const [route, name] of Object.entries(manifest.nativeRoutes ?? {}))
    if (!route.startsWith('/api/dsh-tavern/') || !names.has(name)) throw fail('固定Story原native route资产缺失', { route, asset: name });
  return manifest;
}

/** Read exactly the installed, declared inventory; no collector, hooks, SDK, model or mutable state. */
export async function readFixedStoryAssets({ root, manifestSource } = {}, { read = readFile } = {}) {
  if (!(root instanceof URL) || root.protocol !== 'file:' || !root.href.endsWith('/') ||
    typeof manifestSource !== 'string') throw fail('固定Story reader需要安装字面量根与声明库存');
  let bytes;
  try { bytes = await read(new URL('BUILD.json', root)); }
  catch (cause) { throw fail('固定Story BUILD缺失或不可读', { asset: 'BUILD.json' }, cause); }
  if (Buffer.from(bytes).toString('utf8') !== manifestSource) throw fail('固定Story BUILD不等安装供源', { asset: 'BUILD.json' });
  let manifest;
  try {
    const declared = JSON.parse(manifestSource);
    manifest = assertFixedStoryManifest(declared, { assetCount: declared?.assets?.length });
  }
  catch (cause) { if (cause.code === 'DSHT_FIXED_STORY_ASSET') throw cause; throw fail('固定Story BUILD不是合法JSON', {}, cause); }
  const assets = new Map();
  for (const row of manifest.assets) {
    let value;
    try { value = Buffer.from(await read(new URL(row.name, root))); }
    catch (cause) { throw fail('固定Story资产缺失或不可读', { asset: row.name }, cause); }
    if (value.length !== row.bytes)
      throw fail('固定Story资产字节数不等声明', { asset: row.name });
    assets.set(row.name, value);
  }
  return { assets, styles: manifest.styles, stylesheetOwners: manifest.stylesheetOwners ?? {},
    nativeRoutes: manifest.nativeRoutes, manifest };
}

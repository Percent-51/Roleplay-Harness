import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { collectNativeGalPackLifetimeAssets } from './build-gal-pack-lifetime.mjs';

/** Observe complete original resource loads, including their late lease
 * release and deferred-font finally. No resource/cache/IO algorithm changes. */
export function inspectStageResourceWork(original) {
  const seams = [
    ['const allocations = new Set();\n    const entries = new Map(), getService = typeof service',
      'const allocations = new Set();\n    const pendingWork = new Set();\n' +
      '    const observeWork = task => { pendingWork.add(task); void task.then(() => pendingWork.delete(task), () => pendingWork.delete(task)); return task; };\n' +
      '    const entries = new Map(), getService = typeof service'],
    ['entry.promise = load(entry).catch(error => {destroy(entry); throw error;});',
      'entry.promise = observeWork(load(entry).catch(error => {destroy(entry); throw error;}));'],
    ['return file.loading ||= (async () => {', 'return file.loading ||= observeWork((async () => {'],
    ['})().catch(error => { file.loading = null; throw error; });',
      '})().catch(error => { file.loading = null; throw error; }));'],
    ['snapshot: () => ({bytes, items:entries.size + allocations.size, pins:',
      'async settlePending() { while (pendingWork.size) await Promise.allSettled([...pendingWork]); },\n' +
      '        snapshot: () => ({bytes, items:entries.size + allocations.size, pins:'],
  ];
  let source = original;
  for (const [before, after] of seams) {
    if (source.split(before).length !== 2) throw new Error('DSHT_GAL_RESOURCE_WORK_SEAM');
    source = source.replace(before, after);
  }
  let reversed = source;
  for (const [before, after] of [...seams].reverse()) reversed = reversed.replace(after, before);
  if (reversed !== original) throw new Error('DSHT_GAL_RESOURCE_WORK_REVERSE');
  return { source, seams };
}

/** New frozen candidate; the existing r3/r1 collectors and admitted snapshots
 * remain usable. Caller opts into packLifetime on its one work document. */
export async function collectNativeGalPackWorkAssets(input) {
  const base = await collectNativeGalPackLifetimeAssets(input), assets = new Map(base.assets);
  const inspected = inspectStageResourceWork(assets.get('official-gal-plugin.mjs').toString());
  assets.set('official-gal-plugin.mjs', inspected.source);
  return { ...base, assets, manifest: { ...base.manifest,
    packWork: { entry: 'gal-work-owner.mjs', optIn: 'same packLifetime',
      resourceWorkSeams: inspected.seams.length,
      cutoff: 'original frontend disposal; original load/font work settles; pack IO and FrameStorage/RPC drain',
      nativeSave: 'caller final native flush(saved:true) before detach; retained Session document on failure',
      activeSurfaceInstalled: false },
    assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })) } };
}
export async function buildNativeGalPackWorkAssets({ outputRoot, ...input }) {
  const result = await collectNativeGalPackWorkAssets(input), output = resolve(outputRoot);
  await mkdir(output, { recursive: false });
  for (const [name, bytes] of result.assets) {
    await mkdir(join(output, name, '..'), { recursive: true });
    await writeFile(join(output, name), bytes, { flag: 'wx' });
  }
  await writeFile(join(output, 'BUILD.json'), JSON.stringify(result.manifest, null, 2), { flag: 'wx' });
  return result.manifest;
}

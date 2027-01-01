import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { collectNativeGalPackWorkAssets } from './build-gal-pack-work.mjs';
import { extractNativeGalRuntime } from './extract-gal-runtime.mjs';
import { inspectNativeStageSfxClient } from './native-stage-sfx-client-source.mjs';
import { projectBoundAudioPackGetSheet } from './bound-audio-pack-get-projection.mjs';

export function inspectStageWriter(original) {
  const seams = [
    ['function enqueue(job,quiet=false){\n    const run=queue.current.then(async()=>{setStatus(\'saving\');const result=await job();setStatus(\'saved\');return result;});',
      'function enqueue(job,quiet=false){\n    const submit=token=>{\n    const run=queue.current.then(async()=>{setStatus(\'saving\');const result=await (binding.writeJobs?binding.writeJobs.execute(token,job):job());setStatus(\'saved\');return result;});'],
    ['queue.current=run.catch(e=>{setStatus(quiet?\'idle\':{error:errorText(e)});return refetchCard().catch(()=>{});});\n    return run;',
      'queue.current=run.catch(e=>{setStatus(quiet?\'idle\':{error:errorText(e)});return refetchCard().catch(()=>{});});\n' +
      '    binding.writeJobs?.observeRecovery(queue.current);\n    return run;\n    };\n' +
      '    return binding.writeJobs?binding.writeJobs.admit(submit):submit();'],
    ['function writeLayer(kind,patch,job){\n    const layer=',
      'function writeLayer(kind,patch,job){\n    if(binding.writeJobs&&!binding.writeJobs.isOpen())return Promise.reject(new Error(\'DSHT_CLOSING\'));\n    const layer='],
    ['write(makePatch,{retryConflict=true}={}){\n      s.pending.push(makePatch);',
      'write(makePatch,{retryConflict=true}={}){\n      if(binding.writeJobs&&!binding.writeJobs.isOpen())return Promise.reject(new Error(\'DSHT_CLOSING\'));\n      s.pending.push(makePatch);'],
  ];
  let source = original;
  for (const [before, after] of seams) {
    if (source.split(before).length !== 2) throw new Error('DSHT_GAL_WRITER_OBSERVATION_SEAM');
    source = source.replace(before, after);
  }
  let reversed = source;
  for (const [before, after] of [...seams].reverse()) reversed = reversed.replace(after, before);
  if (reversed !== original) throw new Error('DSHT_GAL_WRITER_OBSERVATION_REVERSE');
  return { source, seams };
}
export async function collectNativeGalWorkbenchAssets(input) {
  const original = await collectNativeGalPackWorkAssets(input), assets = new Map(original.assets);
  // The full native launcher normally connects this transport to the factory's
  // packListeners. This sliced host does not install that launcher; expose only
  // its original notify function and let the existing stage owner hold the off.
  const feedRuntime = await extractNativeGalRuntime({ ...input,
    roots: [...original.manifest.roots, 'notifyPackChange'], bindings: original.manifest.bindings });
  const storageExports = 'return { load, flush, snapshot, capability, register, receive, start, stop, readZoom, writeZoom, zoomLoaded: () => loaded, loaded: () => loaded, seen, markSeen };';
  if (feedRuntime.source.split(storageExports).length !== 2) throw new Error('DSHT_GAL_STORAGE_INSPECTION_SEAM');
  const observedRuntime = feedRuntime.source.replace(storageExports,
    storageExports.replace('seen, markSeen };', 'seen, markSeen, pendingWrites: () => pending.length };'));
  assets.set('official-gal-runtime.mjs', observedRuntime);
  const ports = await extractNativeGalRuntime({ ...input,
    roots: ['createAssetPackBinding', 'workbenchRpc', 'engineRpc', 'stagePrompts', 'stageNav', 'packNav'],
    bindings: ['React', 'ReactDOM', 'rpc', 'bubbleStore', 'stageSessions', 'stageSidebar', 'tavernErrorHub'] });
  assets.set('official-gal-workbench-ports.mjs', ports.source);
  const boundAudio = projectBoundAudioPackGetSheet(assets.get('official-gal-pack-ui.mjs').toString());
  assets.set('official-gal-pack-ui.mjs', boundAudio.source);
  const inspected = inspectStageWriter(assets.get('official-gal-plugin.mjs').toString());
  const sfx = inspectNativeStageSfxClient(inspected.source);
  assets.set('official-gal-plugin.mjs', sfx.source);
  for (const name of ['gal-workbench-jobs.mjs', 'gal-workbench-client.mjs'])
    assets.set(name, await readFile(new URL(`./${name}`, import.meta.url)));
  return { ...original, assets, manifest: { ...original.manifest,
    roots: feedRuntime.roots, bindings: feedRuntime.bindings, declarations: feedRuntime.declarations,
    originalRequireBranches: feedRuntime.modules,
    workbench: { entry: 'gal-workbench-client.mjs', ports: ports.roots, bindings: ports.bindings,
      declarations: ports.declarations, writerObservationSeams: inspected.seams.length,
      sfxTestSeams: sfx.seams, boundAudioImportSeams: boundAudio.seams.length,
      packFeed: 'same original factory notifyPackChange; stage owner holds exact transport subscription',
      activeSurfaceInstalled: false, nativeSave: 'caller final flush before detach' },
    assets: [...assets].map(([name, bytes]) => ({ name, bytes: Buffer.byteLength(bytes) })) } };
}
export async function buildNativeGalWorkbenchAssets({ outputRoot, ...input }) {
  const result = await collectNativeGalWorkbenchAssets(input), output = resolve(outputRoot);
  await mkdir(output, { recursive: false });
  for (const [name, bytes] of result.assets) {
    await mkdir(join(output, name, '..'), { recursive: true });
    await writeFile(join(output, name), bytes, { flag: 'wx' });
  }
  await writeFile(join(output, 'BUILD.json'), JSON.stringify(result.manifest, null, 2), { flag: 'wx' });
  return result.manifest;
}

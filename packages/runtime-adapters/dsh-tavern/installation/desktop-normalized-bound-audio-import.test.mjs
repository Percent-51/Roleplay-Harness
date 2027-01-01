import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { importDesktopNormalizedBoundAudio } from './desktop-normalized-bound-audio-import.mjs';

const resourceCandidate = resolve('.local/desktop-release-20261124/bound-audio-normalized-resource');
const ids = ['41818b6c-9c54-4b73-8f3a-0e6ea5ba9e36','2f3f4666-0098-4a45-9d07-9ff0cc42d1b2'];
const write = (file, value) => writeFile(file, Buffer.isBuffer(value) ? value : JSON.stringify(value), {flag:'wx'});
async function scenario({ installed = false, unknown = false, getterFails = false, scriptRisk = false, drift = false, userDiff = false, inspectBarrier = false } = {}) {
  const root = await mkdtemp(join(resourceCandidate, 'test-fs-'));
  const resourceRoot = join(root, 'resources'), ledgerRoot = join(root, 'ledger');
  await mkdir(resourceRoot);
  const packs = ids.map((packId,index) => ({ packId, archive:packId+'.zip', archiveBytes:4, contentHash:String(index+1).repeat(64),
    manifest:{id:packId,contentHash:String(index+1).repeat(64),name:'固定包',assets:[],files:[],credits:[]} }));
  await write(join(resourceRoot,'RESOURCE-INDEX.json'), {format:'rph-desktop-normalized-bound-audio@1',runtimeAudioAnalysisRequired:false,packs});
  for (const pack of packs) await write(join(resourceRoot,pack.archive), Buffer.from('test'));
  const pack = packs[0];
  let snapshot = installed ? {manifest:structuredClone(pack.manifest),revision:'same'} : null;
  if (userDiff) { snapshot = {manifest:structuredClone(pack.manifest),revision:'user'}; snapshot.manifest.name='用户修改'; }
  const calls=[], error=Object.assign(new Error('original-unknown-apply'),{code:'ORIGINAL_APPLY_UNKNOWN'});
  let reads=0, applies=0, inspections=0, releaseInspections; const barrier=new Promise(resolve=>{releaseInspections=resolve;});
  const assetLibrary = {
    async getPackSnapshot() {
      calls.push('read'); reads++;
      if (reads === 2 && snapshot && !installed && !userDiff) { const persisted=JSON.parse(await readFile(join(ledgerRoot,pack.packId+'.apply-receipt.json'),'utf8')); assert.equal(persisted.result.status,'installed'); calls.push('receipt-present-before-read'); }
      if (getterFails && reads === 2) throw Object.assign(new Error('original-readback-failure'),{code:'ORIGINAL_GETTER_FAILED'});
      return snapshot;
    },
    async inspectImportFile({file}) {
      inspections++; calls.push('inspect'); assert.equal(file,join(resourceRoot,pack.archive)); if(inspectBarrier){if(inspections===2) releaseInspections(); await barrier;}
      const manifest=structuredClone(pack.manifest); if(drift) manifest.name='新归一化差额';
      return {packId:pack.packId,contentHash:pack.contentHash,incoming:{manifest},inspectionId:'official-inspection',expectedRevision:null,choices:['install','cancel'],scriptRisk:scriptRisk?['script']:[]};
    },
    async applyImport(input) {
      applies++; calls.push('apply'); const intent=JSON.parse(await readFile(join(ledgerRoot,pack.packId+'.apply-intent.json'),'utf8'));
      assert.deepEqual(intent.input,input); assert.equal(input.decision,'install');
      if(unknown) throw error;
      snapshot={manifest:structuredClone(pack.manifest),revision:'published'};
      return {status:'installed',snapshot};
    },
  };
  return {root,resourceRoot,ledgerRoot,pack,assetLibrary,calls,error,counters:()=>({reads,applies,inspections}),
    invoke:(extra={})=>importDesktopNormalizedBoundAudio({action:'import-bound-audio',packId:pack.packId,resourceRoot,ledgerRoot,assetLibrary,...extra})};
}

test('显式动作是唯一入口；正常缺包原inspect/apply一次且fsync原receipt先后读',async()=>{
  const s=await scenario();
  await assert.rejects(s.invoke({action:undefined}),{code:'DESKTOP_BOUND_AUDIO_EXPLICIT_ACTION'});
  assert.deepEqual(s.counters(),{reads:0,applies:0,inspections:0});
  const result=await s.invoke(); assert.equal(result.action,'installed');
  assert.deepEqual(s.calls,['read','inspect','apply','read','receipt-present-before-read']);
  assert.deepEqual(s.counters(),{reads:2,applies:1,inspections:1});
  assert.equal((await s.invoke()).action,'read-receipt'); assert.equal(s.counters().applies,1);
});

test('同ID精确版本仅reuse；用户差额/脚本风险/normalized新差额均不apply',async()=>{
  const existing=await scenario({installed:true}); assert.equal((await existing.invoke()).action,'reuse'); assert.equal(existing.counters().inspections,0);
  for (const [options,code] of [[{userDiff:true},'DSHT_BOUND_AUDIO_PACK_SUPPLY'],[{scriptRisk:true},'DSHT_BOUND_AUDIO_PACK_SUPPLY'],[{drift:true},'DESKTOP_BOUND_AUDIO_NORMALIZED_DRIFT']]) {
    const s=await scenario(options); await assert.rejects(s.invoke(),{code}); assert.equal(s.counters().applies,0);
    await assert.rejects(stat(s.ledgerRoot),{code:'ENOENT'});
  }
});

test('原成功receipt后的getter失败保持原Error；下一明确动作只核读不二发',async()=>{
  const s=await scenario({getterFails:true});
  await assert.rejects(s.invoke(),{code:'ORIGINAL_GETTER_FAILED'});
  assert.equal(JSON.parse(await readFile(join(s.ledgerRoot,s.pack.packId+'.apply-receipt.json'),'utf8')).result.status,'installed');
  assert.equal((await s.invoke()).action,'read-receipt'); assert.equal(s.counters().applies,1); assert.equal(s.counters().inspections,1);
});

test('原apply未知错误保intent、原Error；后续只恢复核读且并发wx门不二发',async()=>{
  const s=await scenario({unknown:true});
  await assert.rejects(s.invoke(),error=>error===s.error);
  await assert.rejects(s.invoke(),{code:'DESKTOP_BOUND_AUDIO_IMPORT_PENDING'});
  assert.equal(s.counters().applies,1); assert.equal(s.counters().inspections,1);
  const concurrent=await scenario({inspectBarrier:true});
  const results=await Promise.allSettled([concurrent.invoke(),concurrent.invoke()]);
  assert.equal(concurrent.counters().applies,1); assert.equal(results.filter(row=>row.status==='fulfilled').length,1);
  assert.equal(results.find(row=>row.status==='rejected').reason.code,'EEXIST');
});

test('两真实normalized ZIP经原官方inspect免ffmpeg，原measurer零调用；媒体/署名沿第131字节证据',async()=>{
  const upstream=resolve('.local/desktop-release-20261123/resources/dsht-product/runtime/dsh-tavern/source/tavern-plugin/packages/dsh-asset-library/lib');
  const [{createAssetPackService},{decodeMedia},{PACK_BUDGET}] = await Promise.all(['pack-v2/service.js','pack-v2/media.js','pack-v2/budget.js'].map(file=>import(pathToFileURL(join(upstream,file)).href)));
  const index=JSON.parse(await readFile(join(resourceCandidate,'resources-r2/RESOURCE-INDEX.json'),'utf8'));
  const root=await mkdtemp(join(resourceCandidate,'official-inspect-fs-'));
  let measureCalls=0;
  const library=createAssetPackService({assetRoot:join(root,'asset-packs'),decodeMedia,limits:PACK_BUDGET,
    measureAudio:async()=>{measureCalls++;throw new Error('AUDIO_MEASURE_FORBIDDEN');}});
  try {
    for(const pack of index.packs){
      const preview=await library.inspectImportFile({file:join(resourceCandidate,'resources-r2',pack.archive)});
      assert.deepEqual(preview.incoming.manifest,pack.manifest);
      assert.equal(preview.packId,pack.packId); assert.equal(preview.contentHash,pack.contentHash);
      assert.equal(preview.expectedRevision,null); assert.ok(preview.choices.includes('install')); assert.deepEqual(preview.scriptRisk,[]);
    }
    assert.equal(measureCalls,0);
  } finally {await library.dispose();}
});



import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {projectFixedStoryNativePlugin,restoreCanonicalStoryNativePlugin} from './native-story-source-supplier.mjs';
import {projectBoundAudioPackGetSheet} from '../unified-play/bound-audio-pack-get-projection.mjs';
const repo=fileURLToPath(new URL('../../../../',import.meta.url));
const prefix='product/packages/runtime-adapters/dsh-tavern/';
const resourcePrefix='product/runtime/dsh-tavern/story-assets/';
const bytes=value=>Buffer.isBuffer(value)?value:Buffer.from(value?.data??value);
const fail=message=>Object.assign(new Error(message),{code:'DSHT_BOUND_AUDIO_INSTALL_PROJECTION'});
/** Delta over the frozen admitted Story supply, not a raw replacement of its
 * installed loading seam. Parent merges these exact targets once at build. */
export async function supplyBoundAudioExplicitInstallation({storySupply}={}) {
  if(storySupply?.contract!=='dsh-native-story-installation-source@1')throw fail('需要第149固定Story准确供件');
  const all=[...storySupply.moduleSources,...storySupply.canonicalDependencies];
  const nativeTarget=prefix+'unified-play/native-plugin.mjs';
  const fixedTarget=prefix+'installation/fixed-story-asset-source.mjs';
  const oldNative=all.find(row=>row.path===nativeTarget),oldFixed=all.find(row=>row.path===fixedTarget);
  if(!oldNative||!oldFixed)throw fail('原固定Story两个安装body缺失');
  const native=await readFile(join(repo,'packages/runtime-adapters/dsh-tavern/unified-play/native-plugin.mjs'),'utf8');
  const installed=projectFixedStoryNativePlugin(native);
  if(restoreCanonicalStoryNativePlugin(installed)!==native)throw fail('normal loading接头不可逆');
  const moduleSources=[{path:nativeTarget,source:installed,origin:'bound-audio-over-original-fixed-story-projection'}];
  const projections=[{path:nativeTarget,before:oldNative.source,after:installed,canonicalAfter:native}];
  for(const file of ['unified-play/native-bound-audio-control.mjs','unified-play/bound-audio-close-parent.mjs',
    'unified-play/gal-workbench-jobs.mjs','managed-service.mjs','installation/desktop-normalized-bound-audio-import.mjs',
    'installation/desktop-normalized-bound-audio-status.mjs','installation/bound-audio-pack-supplier.mjs']) {
    const source=await readFile(join(repo,'packages/runtime-adapters/dsh-tavern',file),'utf8'),path=prefix+file;
    const previous=all.find(row=>row.path===path);
    if(previous?.source===source)continue;
    moduleSources.push({path,source,origin:file.includes('desktop-normalized')?'same-normalized-importer-and-readonly-status':'bound-audio-explicit-native-consumer'});
    projections.push({path,before:previous?.source??null,after:source});
  }
  const oldUi=storySupply.resources.find(row=>row.path===resourcePrefix+'official-gal-pack-ui.mjs');
  const oldClient=storySupply.resources.find(row=>row.path===resourcePrefix+'gal-workbench-client.mjs');
  if(!oldUi||!oldClient)throw fail('原获取窗口/工作台资源缺失');
  const projected=projectBoundAudioPackGetSheet(bytes(oldUi.source).toString());
  const client=await readFile(join(repo,'packages/runtime-adapters/dsh-tavern/unified-play/gal-workbench-client.mjs'));
  const resources=[{path:oldUi.path,source:Buffer.from(projected.source),origin:'original-PackGetSheet-import-and-readonly-status-seams'},
    {path:oldClient.path,source:client,origin:'canonical-gal-workbench-bound-audio-binding'}];
  const manifest=JSON.parse(JSON.stringify(storySupply.manifest));
  for(const row of resources){const name=row.path.slice(resourcePrefix.length),entry=manifest.assets.find(asset=>asset.name===name);if(!entry)throw fail('资源不在原固定库存');entry.bytes=row.source.length;}
  const manifestBytes=Buffer.from(JSON.stringify(manifest,null,2)+'\n');
  const oldDeclaration='const manifestSource = '+JSON.stringify(bytes(storySupply.manifestBytes).toString())+';';
  const newDeclaration='const manifestSource = '+JSON.stringify(manifestBytes.toString())+';';
  if(oldFixed.source.split(oldDeclaration).length!==2)throw fail('原fixedSource库存literal漂移');
  const fixed=oldFixed.source.replace(oldDeclaration,newDeclaration);
  moduleSources.push({path:fixedTarget,source:fixed,origin:'same-fixed-story-reader-new-two-resource-bytes'});
  projections.push({path:fixedTarget,before:oldFixed.source,after:fixed});
  resources.push({path:resourcePrefix+'BUILD.json',source:manifestBytes,origin:'fixed-story-runtime-manifest-bound-audio-delta'});
  return {contract:'dsh-native-bound-audio-explicit-installation@1',moduleSources,resources,projections,manifest,manifestBytes,
    originalAssetCount:storySupply.assetCount,assetCount:manifest.assets.length,runtimeHooks:0,runtimeCollectors:0,
    normalPluginConfig:{boundAudioImport:{resourceRoot:'OWNER: product/resources/dsh-bound-audio-normalized',ledgerRoot:'OWNER: instance/bound-audio-import-ledger'}},
    ownerConfigKeys:['boundAudioImport.resourceRoot','boundAudioImport.ledgerRoot'],
    resourceRebuild:{driver:'buildNativeGalWorkbenchAssets via buildNativeStoryAssets',changed:['official-gal-pack-ui.mjs','gal-workbench-client.mjs','BUILD.json'],reuseAllOtherAdmittedAssets:true},
    writeMode:'return-only; merge exact delta over frozen149, no live/lib/pack write; no startup import'};
}

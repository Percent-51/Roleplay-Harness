import {readFile} from 'node:fs/promises';
import {historyOnce,projectHistoricalDirectorObservation,projectWorkshopHistoryPermanent,projectWorkshopHistoryExecution,projectWorkshopHistoryRender,projectWorkshopHistoryRoot,projectWorkshopHistoryWorkshop} from './workshop-history-director-projection.mjs';
import {supplyWorkshopHistoryNavigation} from './workshop-history-navigation-projection.mjs';

const resourceRoot='product/runtime/dsh-tavern/story-assets/';
const moduleRoot='product/packages/runtime-adapters/dsh-tavern/';
const clientRoot='product/packages/client/runtime-shell/';
const text=value=>Buffer.isBuffer(value)?value.toString('utf8'):value;
const fail=(target,message='历史工坊累计供源缺失或漂移')=>Object.assign(new Error(message),{code:'DSHT_WORKSHOP_HISTORY_SOURCE',target});
const helpers=['workshop-history-director-view.mjs','workshop-history-director-panel.mjs','workshop-history-director.css'];
// The initial three-resource entry remains usable under its original contract.
// Later canonical helpers belong to the separately explicit readable increment.
const initialResources=JSON.parse(await readFile(new URL('./fixtures/workshop-history-initial-resources.json',import.meta.url),'utf8'));

export function projectWorkshopHistoryConfigured(source,target){
 const once=(before,after)=>source=historyOnce(source,before,after,target);
 const anchor="import { createConfiguredNativeAssetWorkbench } from './asset-workbench-remote.mjs';";
 once(anchor,anchor+"\nimport {createConfiguredWorkshopHistoryNavigation} from './workshop-history-navigation-browser.mjs';");
 once('  nativeAssetsBoot = globalThis.__RPH_NATIVE_ASSETS__,','  nativeAssetsBoot = globalThis.__RPH_NATIVE_ASSETS__,\n  workshopHistoryBoot = globalThis.__RPH_WORKSHOP_HISTORY_DIRECTOR__,');
 once('    ...createConfiguredNativeAssetWorkbench({ boot: nativeAssetsBoot, fetchImpl }),','    ...createConfiguredNativeAssetWorkbench({ boot: nativeAssetsBoot, fetchImpl }),\n    ...createConfiguredWorkshopHistoryNavigation({boot:workshopHistoryBoot,fetchImpl}),');
 return source;
}

/** Exact sparse composition. Resources remain fixed declared bytes, not a
 * second source tree or runtime collector. Call with the consumer's own Map. */
export async function supplyWorkshopHistoryDirector({currentBodies,resourceRows}={}){
 if(!(currentBodies instanceof Map)||!Array.isArray(resourceRows))throw new TypeError('Exact cumulative bodies and resource inventory required');
 const initial=new Map(currentBodies),result=new Map(currentBodies),changes=new Map();
 const put=(target,after,kind='module')=>{const before=initial.has(target)?initial.get(target):null;result.set(target,after);changes.set(target,{target,before,after,source:after,kind});};
 const get=target=>{const value=text(result.get(target));if(typeof value!=='string')throw fail(target);return value;};
 for(const [name,project]of [['historical-director-client.mjs',projectHistoricalDirectorObservation],['permanent-story-presentation.mjs',projectWorkshopHistoryPermanent],['execution-story-client.mjs',projectWorkshopHistoryExecution]]){
  const target=resourceRoot+name;put(target,Buffer.from(project(get(target),target)),'resource');
 }
 const render=moduleRoot+'unified-play/native-story-render-bridge.mjs';put(render,projectWorkshopHistoryRender(get(render),render));
 const nav=await supplyWorkshopHistoryNavigation({currentBodies:result});
 for(const row of nav.targets)put(row.target,row.after,row.kind);
 for(const name of helpers){
  const target=resourceRoot+name,after=Buffer.from(initialResources[name]);
  if(initial.has(target)&&!Buffer.from(initial.get(target)).equals(after))throw fail(target);
  put(target,after,'resource');
 }
 const browserTarget=clientRoot+'workshop-history-navigation-browser.mjs';
 const browser=await readFile(new URL('../native-assets/workshop-history-navigation-browser.mjs',import.meta.url),'utf8');
 if(initial.has(browserTarget)&&text(initial.get(browserTarget))!==browser)throw fail(browserTarget);
 put(browserTarget,browser);
 for(const [name,project]of [['OpenDesignSourceRoot.tsx',projectWorkshopHistoryRoot],['OpenDesignWorkshopView.tsx',projectWorkshopHistoryWorkshop],['configured-play-options.mjs',projectWorkshopHistoryConfigured]]){
  const target=clientRoot+name;put(target,project(get(target),target));
 }
 const buildTarget=resourceRoot+'BUILD.json',beforeBuild=get(buildTarget);let build;
 try{build=JSON.parse(beforeBuild);}catch{throw fail(buildTarget,'历史工坊BUILD不是合法JSON');}
 if(build.source?.license!=='AGPL-3.0'||build.entry!=='execution-story-entry.mjs'||build.sameExecutionFactory!==true||!Array.isArray(build.assets)||!Array.isArray(build.styles))throw fail(buildTarget);
 const declared=new Map(build.assets.map(row=>[row.name,row]));if(declared.size!==build.assets.length)throw fail(buildTarget);
 for(const row of changes.values())if(row.kind==='resource'){
  const name=row.target.slice(resourceRoot.length),bytes=Buffer.from(row.after).length;
  if(declared.has(name))declared.get(name).bytes=bytes;else{const value={name,bytes};declared.set(name,value);build.assets.push(value);}
 }
 build.styles.push('workshop-history-director.css');
 build.workshopHistory={entry:'workshop-history-director-panel.mjs',navigation:'original execution command/ACK',action:'original historical client actions Map',proseWrites:false};
 const buildAfter=JSON.stringify(build,null,2)+'\n';put(buildTarget,Buffer.from(buildAfter),'resource');
 const fixedTarget=moduleRoot+'installation/fixed-story-asset-source.mjs',fixed=get(fixedTarget);
 const literal=/const manifestSource=("(?:\\.|[^"\\])*");/u.exec(fixed);
 if(!literal||JSON.parse(literal[1])!==beforeBuild)throw fail(fixedTarget,'固定Story声明不等当前BUILD');
 put(fixedTarget,historyOnce(fixed,literal[0],'const manifestSource='+JSON.stringify(buildAfter)+';',fixedTarget));
 const inventory=new Map();
 for(const row of resourceRows){const target=row.target??resourceRoot+row.name;if(!target.startsWith(resourceRoot)||inventory.has(target))throw fail(target);inventory.set(target,{...row,target,name:row.name??target.slice(resourceRoot.length)});}
 for(const row of changes.values())if(row.kind==='resource')inventory.set(row.target,{...inventory.get(row.target),target:row.target,name:row.target.slice(resourceRoot.length),bytes:Buffer.from(row.after).length,source:row.after});
 if(inventory.size!==build.assets.length+1)throw fail(buildTarget,'历史工坊完整资源库存不等BUILD');
 for(const declared of build.assets){const target=resourceRoot+declared.name,row=inventory.get(target);if(!row||row.bytes!==declared.bytes)throw fail(target);}
 const targets=[...changes.values()],clientSourceOverrides=targets.filter(row=>row.target.startsWith(clientRoot)).map(row=>({path:row.target.slice('product/'.length),before:text(row.before),after:text(row.after),source:text(row.after)}));
 return {contract:'native-workshop-history-director-installation@1',complete:true,sourceFrozen:true,activeWrites:0,currentBodies:result,targets,moduleSources:targets.filter(row=>row.kind==='module'),resourceTargets:targets.filter(row=>row.kind==='resource'),resourceRows:[...inventory.values()],clientSourceOverrides,
  entryFields:nav.entryFields,normalPatch:{existingHistoricalDirectorRequired:true,existingAssetWorkbenchRequired:true,noAdditionalOwner:true},licenseReferences:['original Story BUILD AGPL-3.0 and declared dependency licenses'],normalClientBuilt:false,actualInstalled:false,modelRequests:0,collectorRuns:0};
}

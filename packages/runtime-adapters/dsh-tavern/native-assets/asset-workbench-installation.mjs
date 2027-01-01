import {readFile} from 'node:fs/promises';
import {extractAssetWorkbenchStageViews,projectAssetWorkbenchHealth,projectAssetWorkbenchPackQueue,projectUnifiedAssetPreview,projectAssetFrozenCleanup,projectLegacyAssetWorkbenchClient} from './asset-workbench-source.mjs';

const replace=(body,from,to)=>{if(body.split(from).length!==2)throw Object.assign(new Error('素材工作台供源接头已漂移'),{code:'DSHT_ASSET_SOURCE_SEAM',seam:from});return body.replace(from,to);};
/** Full target-keyed cumulative delta. Preserve supplied historical/health after
 * rather than projecting an archive over the current installed runtime. */
export async function supplyNativeAssetWorkbench({currentBodies,parse}){
  if(!(currentBodies instanceof Map))throw new TypeError('currentBodies required');
  const moduleRoot='product/packages/runtime-adapters/dsh-tavern/',assetRoot='product/runtime/dsh-tavern/story-assets/';
  const targets=[];const take=target=>{const body=currentBodies.get(target);if(typeof body!=='string')throw Object.assign(new Error('素材工作台缺少同版构建输入'),{code:'DSHT_ASSET_SOURCE_MISSING',target});return body;};
  const put=(target,after)=>targets.push({target,before:currentBodies.get(target)??null,after,kind:target.startsWith(assetRoot)?'resource':'module'});
  const nativeTarget=moduleRoot+'unified-play/native-plugin.mjs',native=take(nativeTarget);
  let body=replace(native,"export const inject =", "import {installNativeAssetWorkbench} from '../native-assets/native-asset-workbench-plugin.mjs';\n\nexport const inject =");
  body=replace(body,"  if (boundAudio) ctx.effect(() => {","  let assetWorkbench;\n  if (boundAudio) ctx.effect(() => {");
  body=replace(body,'const off=installBoundAudioCloseIPC(boundAudio);','const off=installBoundAudioCloseIPC({quiesce:async()=>{await assetWorkbench?.closeAll();return boundAudio.quiesce();}});');
  body=replace(body,"  const methods = new Set(","  assetWorkbench=installNativeAssetWorkbench(ctx,{config:config.assetWorkbench,render,assets,styles,stylesheetOwners,boundAudio});\n  if(assetWorkbench&&!boundAudio)ctx.effect(()=>{const off=installBoundAudioCloseIPC({quiesce:()=>assetWorkbench.closeAll()});return async()=>{await assetWorkbench.closeAll();off();};});\n  const methods = new Set(");put(nativeTarget,body);
  for(const name of ['native-asset-workbench-owner.mjs','native-asset-workbench-plugin.mjs','native-asset-workbench-api.mjs'])put(moduleRoot+'native-assets/'+name,await readFile(new URL(name,import.meta.url),'utf8'));
  const renderTarget=moduleRoot+'unified-play/native-story-render-bridge.mjs';body=take(renderTarget);
  body=replace(body,'  return {\n    issue({ workId, sessionId }) {',"  return {\n    findIdentity({workId,sessionId}){for(const [ticket,entry]of entries)if(entry.workId===workId&&entry.sessionId===sessionId)return {ticket};return null;},\n    openAssetLibrary({ticket}){if(!current(ticket).surfaces.has('@native-execution'))throw runtimeError('DSHT_ASSET_WORKBENCH_UNAVAILABLE','原素材工作台尚未挂载');return command(ticket,'openAssetLibrary',new Set(['@native-execution']));},\n    issue({ workId, sessionId }) {");put(renderTarget,body);
  const entryTarget=assetRoot+'execution-story-entry.mjs';body=take(entryTarget);
  const entrySeam='mountPermanentStoryExecution({window,root,identity,call})';
  const details="const details=document.createElement('details'),summary=document.createElement('summary'),settings=document.createElement('section');summary.textContent='素材与舞台设置';settings.setAttribute('aria-label','素材与舞台设置');details.append(summary,settings);root.after(details);\n";
  body=replace(body,entrySeam,details+"mountPermanentStoryExecution({window,root,identity,call,workbench:{root:settings,initialPage:'library',onNavigate:()=>{details.open=true;},async openTab({type}){throw Object.assign(new Error('此入口未接原外部设置页：'+type),{code:'DSHT_WORKBENCH_EXTERNAL_NAVIGATION'});}}})");put(entryTarget,body);
  const permanentTarget=assetRoot+'permanent-story-presentation.mjs';body=take(permanentTarget);body=replace(body,'root:workbench.root,cardPath,openTab:workbench.openTab','root:workbench.root,cardPath,openTab:workbench.openTab,initialPage:workbench.initialPage,onNavigate:workbench.onNavigate');put(permanentTarget,body);
  const benchTarget=assetRoot+'gal-workbench-client.mjs';body=take(benchTarget);body=replace(body,'readBoundAudioImportStatus })','readBoundAudioImportStatus, initialPage, onNavigate })');body=replace(body,"state = 'open', page = 'stage'","state = 'open', page = initialPage === 'library' ? 'library' : 'stage'");body=replace(body,"page = 'library'; renderPage?.();","page = 'library'; onNavigate?.('library'); renderPage?.();");body=replace(body,'  return {\n    async prepare(kind)',"  return {\n    openLibrary(){if(state!=='open')throw new Error('DSHT_CLOSING');page='library';onNavigate?.('library');renderPage?.();return {opened:true};},\n    async prepare(kind)");put(benchTarget,body);
  const ownerTarget=assetRoot+'gal-work-owner.mjs';body=take(ownerTarget);body=replace(body,'    return { prepare, resume, retire,',"    return { prepare, resume, retire,\n      openAssetLibrary(){if(state!=='open'||!panel)throw new Error('DSHT_ASSET_WORKBENCH_UNAVAILABLE');return panel.openLibrary();},");put(ownerTarget,body);
  const clientTarget=assetRoot+'execution-story-client.mjs';body=take(clientTarget);body=replace(body,"    if (command.kind === 'cardStagePreference') {","    if(command.kind==='openAssetLibrary'){if(prepared||frozen||!galOwner)throw new Error('DSHT_CLOSING');await galOwner.openAssetLibrary();return;}\n    if (command.kind === 'cardStagePreference') {");put(clientTarget,body);
  const plugin=take(assetRoot+'official-gal-plugin.mjs'),views=extractAssetWorkbenchStageViews({pluginSource:plugin,parse});put(assetRoot+'asset-workbench-stage-views.mjs',views.source);
  const ui=assetRoot+'official-gal-pack-ui.mjs';put(ui,projectAssetWorkbenchPackQueue(projectAssetWorkbenchHealth(take(ui)).source).source);
  for(const name of ['asset-workbench-client.mjs','asset-workbench-entry.mjs']){const source=await readFile(new URL(name,import.meta.url),'utf8');put(assetRoot+name,name==='asset-workbench-client.mjs'?projectLegacyAssetWorkbenchClient(source):source);}
  const buildTarget=assetRoot+'BUILD.json',build=JSON.parse(take(buildTarget));
  for(const row of targets.filter(row=>row.kind==='resource')){const item=build.assets.find(asset=>asset.name===row.target.slice(assetRoot.length));if(item)item.bytes=Buffer.byteLength(row.after);else build.assets.push({name:row.target.slice(assetRoot.length),bytes:Buffer.byteLength(row.after)});}
  build.assetWorkbench={entry:'asset-workbench-entry.mjs',stageViews:'asset-workbench-stage-views.mjs',globalSession:false,card:'same existing Story owner',health:'original explicit two-pack status'};const buildAfter=JSON.stringify(build,null,2);put(buildTarget,buildAfter);
  const fixedTarget=moduleRoot+'installation/fixed-story-asset-source.mjs',fixed=take(fixedTarget),ast=parse(fixed,{ecmaVersion:'latest',sourceType:'module'});let literal;for(const node of ast.body)if(node.type==='VariableDeclaration')for(const declaration of node.declarations)if(declaration.id.name==='manifestSource')literal=declaration.init;
  if(literal?.type!=='Literal'||typeof literal.value!=='string'||JSON.parse(literal.value).assets.length!==JSON.parse(take(buildTarget)).assets.length)throw Object.assign(new Error('原fixed Story库存接头已漂移'),{code:'DSHT_ASSET_FIXED_MANIFEST_SEAM',target:fixedTarget});
  const declared=JSON.parse(literal.value),previous=JSON.parse(take(buildTarget));if(JSON.stringify(declared)!==JSON.stringify(previous))throw Object.assign(new Error('同版fixed reader声明不等当前BUILD'),{code:'DSHT_ASSET_FIXED_MANIFEST_MISMATCH',target:fixedTarget});
  put(fixedTarget,fixed.slice(0,literal.start)+JSON.stringify(buildAfter)+fixed.slice(literal.end));
  return {contract:'native-asset-workbench-installation@1',targets,normalPatch:{assetWorkbench:{instanceId:'<trusted current instance id>',lifetimeId:'<trusted child generation id>'}},sourceFrozen:true,activeWrites:0};
}

/** Next increment over already-installed asset/health sources. This does not
 * reapply old Story projections or overwrite their cumulative client body. */
export async function supplyUnifiedNativeAssets({currentBodies,parse}) {
  if(!(currentBodies instanceof Map)||typeof parse!=='function')throw new TypeError('currentBodies/parse required');
  const root='product/runtime/dsh-tavern/story-assets/',targets=[];
  const take=target=>{
    let value=currentBodies.get(target);if(Buffer.isBuffer(value))value=value.toString('utf8');
    if(typeof value!=='string')throw Object.assign(new Error('自家素材面板缺少同版输入'),{code:'DSHT_UNIFIED_ASSET_SOURCE_MISSING',target});
    return value;
  };
  const put=(target,after)=>targets.push({target,before:currentBodies.has(target)?take(target):null,after,kind:target.startsWith(root)?'resource':'module'});
  const clientTarget=root+'asset-workbench-client.mjs';let body=take(clientTarget);
  if(!body.includes('await mediaHealth.quiesce();binding.dispose();')||!body.includes('port.service.readMediaHealthSnapshot(args)'))
    throw Object.assign(new Error('需要已准健康与完整关闭接头，不能用前健康体覆盖'),{code:'DSHT_UNIFIED_ASSET_LIFETIME_MISSING',target:clientTarget});
  body=replace(body,"import {createPackMediaHealth} from './pack-media-health.mjs';","import {createPackMediaHealth} from './pack-media-health.mjs';\nimport {createUnifiedAssetPanel} from './unified-asset-panel.mjs';");
  body=replace(body,'    class Boundary extends React.Component','    const Panel=createUnifiedAssetPanel(React,{preview:packed.packUi.assetPreview,App:packed.packUi.App});\n    class Boundary extends React.Component');
  body=replace(body,'React.createElement(packed.packUi.App,{enabled:true,binding})','React.createElement(Panel,{binding})');
  // Project only the new close body from the maintained implementation; all
  // other cumulative caller text remains the supplied current body.
  const maintained=await readFile(new URL('asset-workbench-client.mjs',import.meta.url),'utf8');
  body=replace(body,"let state='open',renderer,binding,unbind,mediaHealth;","let state='open',renderer,binding,unbind,mediaHealth,closingTask,cleanupRetry=[];");
  const beforeClose="    return {async close(){state='closing';mediaHealth.beginRetire();root.inert=true;try{if(renderer){ReactDOM.flushSync(()=>renderer.unmount());renderer=null;}await mediaHealth.quiesce();binding.dispose();unbind();while(extra.size)await Promise.allSettled([...extra]);await jobs.quiesce();const result=await lifetime.quiesce();if(result.failures.length)throw result.failures[0].error;await prepareDocument();await invoke('close');lifetime.retire();state='closed';return {closed:true};}catch(error){await prepareDocument(error);throw error;}},snapshot:()=>({state,pack:lifetime.getSnapshot(),pending:extra.size})};";
  const nextStart=maintained.indexOf('    function close(){'),nextEnd=maintained.indexOf('\n  }catch(error)',nextStart);
  if(nextStart<0||nextEnd<0)throw Object.assign(new Error('自家素材关闭接头已漂移'),{code:'DSHT_UNIFIED_ASSET_CLOSE_SEAM'});
  body=replace(body,beforeClose,maintained.slice(nextStart,nextEnd));
  put(clientTarget,body);
  const uiTarget=root+'official-gal-pack-ui.mjs',projected=projectUnifiedAssetPreview(take(uiTarget));put(uiTarget,projected.source);
  const lifetimeTarget=root+'gal-pack-bootstrap-lifetime.mjs';put(lifetimeTarget,projectAssetFrozenCleanup(take(lifetimeTarget)).source);
  for(const name of ['unified-asset-panel.mjs','unified-asset-panel.css'])put(root+name,await readFile(new URL(name,import.meta.url),'utf8'));
  // The same admitted helper is consumed, not replaced with another health owner.
  const health=await readFile(new URL('pack-media-health.mjs',import.meta.url),'utf8');
  if(take(root+'pack-media-health.mjs')!==health)throw Object.assign(new Error('同版媒体健康helper已变化，请先合原owner差额'),{code:'DSHT_UNIFIED_ASSET_HEALTH_INPUT',target:root+'pack-media-health.mjs'});
  const buildTarget=root+'BUILD.json',beforeBuild=take(buildTarget),build=JSON.parse(beforeBuild);
  for(const row of targets){const name=row.target.slice(root.length),entry=build.assets.find(item=>item.name===name);if(entry)entry.bytes=Buffer.byteLength(row.after);else build.assets.push({name,bytes:Buffer.byteLength(row.after)});}
  if(!build.styles.includes('unified-asset-panel.css'))build.styles.push('unified-asset-panel.css');
  build.assetWorkbench={...build.assetWorkbench,defaultUI:'unified-asset-panel.mjs',advancedUI:'explicit original App',preview:'same original packUi.assetPreview',card:'not granted by global descriptor',mediaHealth:{...build.assetWorkbench?.mediaHealth,entry:'own selected detail'}};
  const afterBuild=JSON.stringify(build,null,2);put(buildTarget,afterBuild);
  const fixedTarget='product/packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs',fixed=take(fixedTarget),ast=parse(fixed,{ecmaVersion:'latest',sourceType:'module'});
  const literal=ast.body.flatMap(node=>node.declarations??[]).find(row=>row.id.name==='manifestSource')?.init;
  if(literal?.type!=='Literal'||literal.value!==beforeBuild)throw Object.assign(new Error('fixed reader声明不等当前完整BUILD'),{code:'DSHT_UNIFIED_ASSET_FIXED_MANIFEST',target:fixedTarget});
  put(fixedTarget,fixed.slice(0,literal.start)+JSON.stringify(afterBuild)+fixed.slice(literal.end));
  return {contract:'unified-native-assets@1',complete:true,targets,resourceTargets:targets.filter(row=>row.kind==='resource'),moduleSources:targets.filter(row=>row.kind==='module'),normalPatchUnchanged:true,rootConsumer:'existing nativeAssetWorkbench open/close slot',nativeOwnerUnchanged:true,licence:'original AGPL and all supplied credits retained',sourceFrozen:true,activeWrites:0};
}

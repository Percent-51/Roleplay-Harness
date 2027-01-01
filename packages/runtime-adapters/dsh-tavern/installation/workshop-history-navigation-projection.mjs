import {readFile} from 'node:fs/promises';
export const workshopHistoryNavigationTargets=Object.freeze({
  capability:'product/packages/runtime-adapters/dsh-tavern/native-assets/native-asset-shell-capability.mjs',
  plugin:'product/packages/runtime-adapters/dsh-tavern/unified-play/native-plugin.mjs',
  host:'product/packages/client/creator-panel/src/host/configured-product-host.mjs',
  helper:'product/packages/runtime-adapters/dsh-tavern/native-assets/workshop-history-navigation.mjs',
  browser:'product/packages/runtime-adapters/dsh-tavern/native-assets/workshop-history-navigation-browser.mjs',
});
const fail=target=>Object.assign(new Error('历史演出导航原接头不唯一或已漂移'),{code:'DSHT_WORKSHOP_HISTORY_NAVIGATION_SOURCE',target});
const text=value=>Buffer.isBuffer(value)?value.toString('utf8'):value;
function once(source,before,after,target){if(typeof source!=='string')throw fail(target);if(source.split(after).length===2)return source;if(source.split(before).length!==2)throw fail(target);return source.replace(before,()=>after);}

export function projectWorkshopHistoryCapability(source,target=workshopHistoryNavigationTargets.capability){
  const anchor="import {createNativeAssetWorkbenchApi} from './native-asset-workbench-api.mjs';";
  source=once(source,anchor,anchor+"\nimport {createWorkshopHistoryNativeNavigationApi} from './workshop-history-navigation.mjs';",target);
  const api='  const api=createNativeAssetWorkbenchApi({service,...(request===undefined?{}:{request})});';
  source=once(source,api,api+'\n  const historyApi=createWorkshopHistoryNativeNavigationApi({service,...(request===undefined?{}:{request})});',target);
  const seam="    beginRetire(){if(state==='open')state='closing';},";
  return once(source,seam,`    async openHistoryDirector(input,token){
      if(!tokens.has(token))throw fail('DSHT_ASSET_AUTHORITY','历史演出导航缺少原接收权限');
      if(token.closing||state!=='open')throw fail('DSHT_CLOSING','实例正在关闭，不能打开历史演出');
      const entry=service.webUrl,result=await historyApi.open(input);
      if(service.webUrl!==entry)throw fail('DSHT_NATIVE_GENERATION_CHANGED','原生宿主已换代，请重新核对历史演出');
      return result;
    },
`+seam,target);
}
export function projectWorkshopHistoryChildNavigation(source,target=workshopHistoryNavigationTargets.plugin){
  const importAnchor="import {installNativeAssetWorkbench} from '../native-assets/native-asset-workbench-plugin.mjs';";
  source=once(source,importAnchor,importAnchor+"\nimport {installWorkshopHistoryChildNavigation} from '../native-assets/workshop-history-navigation.mjs';",target);
  const anchor='  assetWorkbench=installNativeAssetWorkbench(ctx,{config:config.assetWorkbench,render,assets,styles,stylesheetOwners,boundAudio});';
  return once(source,anchor,anchor+'\n  installWorkshopHistoryChildNavigation(ctx,{assetWorkbench,historicalDirector,render});',target);
}
export function projectWorkshopHistoryShellNavigation(source,target=workshopHistoryNavigationTargets.host){
  const importAnchor="import { installNativeAssetShellHost } from '../../../../desktop-product/native-asset-shell-host.mjs';";
  source=once(source,importAnchor,importAnchor+"\nimport {installWorkshopHistoryShellNavigation} from '../../../../runtime-adapters/dsh-tavern/native-assets/workshop-history-navigation.mjs';",target);
  const call='  installWorkshopHistoryShellNavigation(ctx, emitDiagnostic, {enabled:config.workshopHistory?.enabled===true});';
  if(source.split(call).length===2)return source;
  const matches=[...source.matchAll(/^  installNativeAssetShellHost\(ctx, emitDiagnostic[^\n]*;$/gm)];
  if(matches.length!==1)throw fail(target);
  return once(source,matches[0][0],matches[0][0]+'\n'+call,target);
}

/** Build-only sparse projection over the exact cumulative map. It preserves
 * later generic/static-image/root changes; no frozen shared source is written. */
export async function supplyWorkshopHistoryNavigation({currentBodies}={}){
  if(!(currentBodies instanceof Map))throw new TypeError('Exact cumulative currentBodies required');
  const result=new Map(currentBodies),targets=[];
  const put=(target,after)=>{const before=currentBodies.get(target)??null;result.set(target,after);targets.push({target,before,after,source:after,kind:'module'});};
  for(const [key,project]of [['capability',projectWorkshopHistoryCapability],['plugin',projectWorkshopHistoryChildNavigation],['host',projectWorkshopHistoryShellNavigation]]){
    const target=workshopHistoryNavigationTargets[key];put(target,project(text(currentBodies.get(target)),target));
  }
  for(const [key,name]of [['helper','workshop-history-navigation.mjs'],['browser','workshop-history-navigation-browser.mjs']]){
    const target=workshopHistoryNavigationTargets[key],after=await readFile(new URL('../native-assets/'+name,import.meta.url),'utf8'),before=currentBodies.get(target);
    if(before!==undefined&&text(before)!==after)throw fail(target);put(target,after);
  }
  return {contract:'workshop-history-navigation-installation@1',complete:true,activeWrites:0,currentBodies:result,targets,moduleSources:targets,
    entryFields:{workshopHistory:{enabled:true}},publicBootstrap:'__RPH_WORKSHOP_HISTORY_DIRECTOR__',
    rootInterface:{option:'workshopHistoryNavigation',method:'open',input:['workId','sessionId']},
    prerequisites:['same nativeAssetWorkbench capability','original historicalDirector constructor','render.openHistoryDirector original command/ACK'],authorityUnchanged:true};
}

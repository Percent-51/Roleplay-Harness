import {readFile} from 'node:fs/promises';
const root='product/runtime/dsh-tavern/story-assets/';
const replace=(body,from,to,target)=>{if(body.split(from).length!==2)throw Object.assign(new Error('本卡自家素材供源接头已漂移'),{code:'DSHT_CARD_ASSET_SOURCE_SEAM',target,seam:from});return body.replace(from,to);};
export async function supplyUnifiedCardAssets({currentBodies,parse}){
  if(!(currentBodies instanceof Map)||typeof parse!=='function')throw new TypeError('currentBodies/parse required');
  const take=target=>{const value=currentBodies.get(target),body=Buffer.isBuffer(value)?value.toString():value;if(typeof body!=='string')throw Object.assign(new Error('本卡素材缺同版源'),{code:'DSHT_CARD_ASSET_SOURCE_MISSING',target});return body;},targets=[];
  const put=(target,after)=>targets.push({target,before:currentBodies.has(target)?take(target):null,after,kind:target.startsWith(root)?'resource':'module'});
  const uiTarget=root+'official-gal-pack-ui.mjs';let body=take(uiTarget);
  body=replace(body,'assetPreview:{useAudioPreview,entryView},VoiceCataloguePicker','assetPreview:{useAudioPreview,entryView},cardAssets:{useLoad,usePackScope,loadPackRows,get useStageWriter(){return stageScope.views?.useStageWriter;}},VoiceCataloguePicker',uiTarget);put(uiTarget,body);
  const panelTarget=root+'unified-asset-panel.mjs';body=take(panelTarget);
  body=replace(body,'return function UnifiedAssetPanel({binding})','return function UnifiedAssetPanel({binding,renderPackActions,heading="素材与音频",contextLabel="已装素材 · 原库与原试听。当前是全局管理，不写本卡绑定。",advancedProps})',panelTarget);
  body=replace(body,'h(App,{enabled:true,binding})','h(App,{enabled:true,binding,...advancedProps})',panelTarget);
  body=replace(body,"h('h2',null,'素材与音频'),h('p',null,'已装素材 · 原库与原试听。当前是全局管理，不写本卡绑定。')","h('h2',null,heading),h('p',null,contextLabel)",panelTarget);
  const tail="h('span',{className:'ua-meta'},Object.entries(value.counts||{}).map(([kind,count])=>(kindLabels[kind]||kind)+' '+count).join(' · ')))))))";
  body=replace(body,tail,"h('span',{className:'ua-meta'},Object.entries(value.counts||{}).map(([kind,count])=>(kindLabels[kind]||kind)+' '+count).join(' · '))),!value.error&&renderPackActions?.(value)))))",panelTarget);put(panelTarget,body);
  const benchTarget=root+'gal-workbench-client.mjs';body=take(benchTarget);
  body="import {createUnifiedCardAssetPanel} from './unified-card-asset-panel.mjs';\n"+body;
  body=replace(body,"  const auxiliary = new Set();","  const CardAssets=createUnifiedCardAssetPanel(React,{packUi,report});\n  const auxiliary = new Set();",benchTarget);
  body=replace(body,'React.createElement(packUi.App, { enabled: true, binding, sessionId, cardPath,','React.createElement(CardAssets, { binding, sessionId, cardPath,',benchTarget);put(benchTarget,body);
  for(const name of ['card-asset-view-binding.mjs','unified-card-asset-panel.mjs','unified-card-asset-panel.css'])put(root+name,await readFile(new URL(name,import.meta.url),'utf8'));
  const buildTarget=root+'BUILD.json',beforeBuild=take(buildTarget),build=JSON.parse(beforeBuild);
  for(const row of targets){const name=row.target.slice(root.length),entry=build.assets.find(value=>value.name===name);if(entry)entry.bytes=Buffer.byteLength(row.after);else build.assets.push({name,bytes:Buffer.byteLength(row.after)});}
  if(!build.styles.includes('unified-card-asset-panel.css'))build.styles.push('unified-card-asset-panel.css');
  build.assetWorkbench={...build.assetWorkbench,cardUI:'unified-card-asset-panel.mjs',cardWriter:'original stageScope useStageWriter/usePackScope, same Session/CAS'};
  const afterBuild=JSON.stringify(build,null,2);put(buildTarget,afterBuild);
  const fixedTarget='product/packages/runtime-adapters/dsh-tavern/installation/fixed-story-asset-source.mjs',fixed=take(fixedTarget),ast=parse(fixed,{ecmaVersion:'latest',sourceType:'module'}),literal=ast.body.flatMap(node=>node.declarations??[]).find(row=>row.id.name==='manifestSource')?.init;
  if(literal?.type!=='Literal'||literal.value!==beforeBuild)throw Object.assign(new Error('本卡素材fixed reader声明不等同版BUILD'),{code:'DSHT_CARD_ASSET_MANIFEST'});
  put(fixedTarget,fixed.slice(0,literal.start)+JSON.stringify(afterBuild)+fixed.slice(literal.end));
  return{contract:'unified-card-assets@1',complete:true,sourceFrozen:true,activeWrites:0,targets,resourceTargets:targets.filter(row=>row.kind==='resource'),moduleSources:targets.filter(row=>row.kind==='module'),nativeOpen:{action:'open',input:{cardContext:{workId:'<same actual work>',sessionId:'<same actual Session>'}}},authority:'original renderer execution ticket + workbench RPC',globalCardGrant:false};
}

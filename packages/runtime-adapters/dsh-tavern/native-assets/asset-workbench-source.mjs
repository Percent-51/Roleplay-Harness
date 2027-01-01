
/** Take the already-built Stage UI closure, not another stage engine or app apply.
 * All original card writer/helpers stay together; no collector/build runs here. */
export function extractAssetWorkbenchStageViews({pluginSource,parse}) {
  const ast=parse(pluginSource,{ecmaVersion:'latest',sourceType:'module'}),found=[];
  function walk(node){if(!node||typeof node!=='object')return;if(node.type==='FunctionDeclaration'&&node.id?.name==='createStageAssetPackViews')found.push(node);for(const [key,value]of Object.entries(node)){if(['start','end','loc'].includes(key))continue;if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')walk(value);}}
  walk(ast);
  if(found.length!==1)throw Object.assign(new Error('原 Stage 素材页声明缺失或漂移'),{code:'DSHT_ASSET_STAGE_VIEWS_SEAM'});
  const node=found[0],body=pluginSource.slice(node.start,node.end);
  return {source:'// AGPL-3.0; original built Stage asset UI closure. No engine/app lifecycle.\nexport '+body+'\n',original:body};
}

/** Add health beside the installed rows without touching PackGetSheet's import
 * jobs or turning an unknown receipt into an automatic second install. */
export function projectAssetWorkbenchHealth(original){
  const from="const writer=useStageWriter(binding,cardPath,cardState,sessionId),ext=cardPath&&cardState.value?writer.extension:null;";
  const to=from+"\n    const [health,setHealth]=React.useState({}),[checking,setChecking]=React.useState(false);\n    const checkHealth=async()=>{if(checking)return;setChecking(true);await Promise.all(['41818b6c-9c54-4b73-8f3a-0e6ea5ba9e36','2f3f4666-0098-4a45-9d07-9ff0cc42d1b2'].map(async packId=>{try{const value=await binding.readBoundAudioImportStatus(packId);setHealth(old=>({...old,[packId]:{value}}));}catch(error){setHealth(old=>({...old,[packId]:{error}}));}}));setChecking(false);};";
  if(original.split(from).length!==2)throw new Error('DSHT_ASSET_HEALTH_WRITER_SEAM');
  const region="binding.readBoundAudioImportStatus&&h('section',{className:'ap-hint-line','aria-label':'绑定音频导入健康'},h(Button,{disabled:checking,onClick:checkHealth},checking?'正在核对…':'核对绑定音频'),...Object.entries(health).map(([id,row])=>h('p',{key:id,role:row.error?'alert':'status','data-bound-audio-pack':id},(id.startsWith('41818')?'通用 BGM：':'通用音效：')+(row.error?row.error.message:row.value.message)))),";
  const marker='catalogue.tray,';
  if(original.split(marker).length!==2)throw new Error('DSHT_ASSET_HEALTH_HOME_SEAM');
  const source=original.replace(from,to).replace(marker,marker+'\n'+region);
  return {source,seams:[{from,to},{from:marker,to:marker+'\n'+region}]};
}

/** Observe the original PackModal serial queue; accepted writes finish before
 * port admission closes, including its original recovery finally chain. */
export function projectAssetWorkbenchPackQueue(original){
 const start=original.indexOf('function enqueue(job){',original.indexOf('function PackModal(')),end=original.indexOf('const commit=',start);
 if(start<0||end<0)throw new Error('DSHT_ASSET_PACK_QUEUE_SEAM');
 const from=original.slice(start,end),begin='const run=queue.current.then(',tail='queue.current=run.catch(()=>{});return run;';
 if(from.split(begin).length!==2||from.split(tail).length!==2)throw new Error('DSHT_ASSET_PACK_QUEUE_SEAM');
 const to=from.replace(begin,'const submit=()=>{const run=queue.current.then(').replace(tail,'queue.current=run.catch(()=>{});binding.writeJobs?.observeRecovery(queue.current);return run;};return binding.writeJobs?binding.writeJobs.admit(submit):submit();');
 return {source:original.slice(0,start)+to+original.slice(end),seams:[{from,to}]};
}

/** Export the original hook from its complete factory closure. Its queue,
 * entry/variant helpers, React and forkStageAudio remain the original objects. */
export function projectUnifiedAssetPreview(original) {
  const from='const api=stageExposed({VoiceCataloguePicker,voiceKey,voiceFromKey,App,Home,';
  const to='const api=stageExposed({assetPreview:{useAudioPreview,entryView},VoiceCataloguePicker,voiceKey,voiceFromKey,App,Home,';
  if (original.split(from).length !== 2 || !original.includes('function useAudioPreview(binding,packId,speech)') ||
      !original.includes('forkStageAudio.preview(audio,asset.loudness') || !original.includes('function clearPreviewAudio(audio)'))
    throw Object.assign(new Error('自家试听需要同版原预览完整闭包'), {code:'DSHT_ASSET_PREVIEW_SOURCE_SEAM'});
  const source=original.replace(from,to);
  return {source,seams:[{from,to}]};
}

/** A failed original cleanup can be retried while frozen, without reopening
 * its feed or granting arbitrary IO. All other original admission stays intact. */
export function projectAssetFrozenCleanup(original) {
  const from='    return admit(record.kind, record.args, record.run);';
  const to="    if(state==='frozen'){barrier=undefined;return observe(record.kind,record.args,record.run);}\n"+from;
  if(original.split(from).length!==2||!original.includes("['releaseLease', 'discardUpload'].includes(payload?.method)"))
    throw Object.assign(new Error('原素材cleanup准确重试接头已漂移'),{code:'DSHT_ASSET_CLEANUP_SOURCE_SEAM'});
  const exportFrom='packTransport: port, quiesce, resume, retire, retryCleanup,',exportTo=exportFrom+`\n    getFailedCleanupIds:()=>[...unresolved.values()].filter(row=>{if(row.kind!=='send'||row.args[0]!=='control'||typeof row.args[1]?.body!=='string')return false;try{return ['releaseLease','discardUpload'].includes(JSON.parse(row.args[1].body).method);}catch{return false;}}).map(row=>row.id),`;
  if(original.split(exportFrom).length!==2)throw Object.assign(new Error('原素材cleanup读取接头已漂移'),{code:'DSHT_ASSET_CLEANUP_SOURCE_SEAM'});
  return {source:original.replace(from,to).replace(exportFrom,exportTo),seams:[{from,to},{from:exportFrom,to:exportTo}]};
}

/** Preserve the initial installation entry's pre-health contract. The next
 * cumulative entry supplies health/panel together; initial callers never
 * receive a client importing resources that their BUILD does not contain. */
export function projectLegacyAssetWorkbenchClient(source) {
  const swap=(from,to)=>{if(source.split(from).length!==2)throw Object.assign(new Error('原初始素材客户端逆变接头已漂移'),{code:'DSHT_ASSET_LEGACY_CLIENT_SEAM'});source=source.replace(from,to);};
  swap("import {createPackMediaHealth} from './pack-media-health.mjs';\n",'');
  swap("import {createUnifiedAssetPanel} from './unified-asset-panel.mjs';\n",'');
  swap("let state='open',renderer,binding,unbind,mediaHealth,closingTask,cleanupRetry=[];","let state='open',renderer,binding,unbind;");
  swap('    mediaHealth=createPackMediaHealth({service:{getPackSnapshot:args=>port.service.readMediaHealthSnapshot(args),leaseMedia:args=>port.service.leaseMedia(args),releaseLease:ticket=>invoke(\'release\',{ticket})},report});binding.mediaHealth=mediaHealth;\n','');
  swap('    const Panel=createUnifiedAssetPanel(React,{preview:packed.packUi.assetPreview,App:packed.packUi.App});\n','');
  swap('React.createElement(Panel,{binding})','React.createElement(packed.packUi.App,{enabled:true,binding})');
  const start=source.indexOf('    function close(){'),end=source.indexOf('\n  }catch(error)',start);
  if(start<0||end<0)throw Object.assign(new Error('原初始素材关闭逆变接头已漂移'),{code:'DSHT_ASSET_LEGACY_CLIENT_SEAM'});
  const legacy="    return {async close(){state='closing';root.inert=true;try{if(renderer){ReactDOM.flushSync(()=>renderer.unmount());renderer=null;binding.dispose();unbind();}while(extra.size)await Promise.allSettled([...extra]);await jobs.quiesce();const result=await lifetime.quiesce();if(result.failures.length)throw result.failures[0].error;await prepareDocument();await invoke('close');lifetime.retire();state='closed';return {closed:true};}catch(error){await prepareDocument(error);throw error;}},snapshot:()=>({state,pack:lifetime.getSnapshot(),pending:extra.size})};";
  source=source.slice(0,start)+legacy+source.slice(end);
  swap("}catch(error){state='closing';try{await mediaHealth?.quiesce();}catch(cleanupError){error.cleanupError=cleanupError;}binding?.dispose();","}catch(error){state='closing';binding?.dispose();");
  return source;
}

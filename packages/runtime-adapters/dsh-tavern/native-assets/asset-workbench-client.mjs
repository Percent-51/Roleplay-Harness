import {createPackMediaHealth} from './pack-media-health.mjs';
import {createUnifiedAssetPanel} from './unified-asset-panel.mjs';
import {createGalWorkbenchJobs} from './gal-workbench-jobs.mjs';
import {createNativeGalRuntime as createPorts} from './official-gal-workbench-ports.mjs';
import {createNativeGalRuntime as createPackUi} from './official-gal-pack-ui.mjs';
import {createNativeGalRuntime as createServices} from './official-gal-services.mjs';
import {createStageAssetPackViews} from './asset-workbench-stage-views.mjs';
import {createNativeGalPackLifetime} from './gal-pack-bootstrap-lifetime.mjs';
import {React,ReactDOM,MarkdownText} from './markdown/official-markdown-runtime.mjs';

/** Owner-issued global library only; a card scope lives in the existing Story
 * workbench. Own catalogue/detail UI borrows the original preview and lifetime. */
export async function mountNativeAssetWorkbench({window:host,root,descriptor,call,request=host.fetch.bind(host),prepareDocument=async()=>{},report=()=>{}}){
  if(descriptor?.format!=='dsh-native-asset-workbench@1'||!descriptor.id||descriptor.cardContext||root?.ownerDocument!==host.document)throw new Error('DSHT_ASSET_DESCRIPTOR');
  let state='open',renderer,binding,unbind,mediaHealth,closingTask,cleanupRetry=[];const extra=new Set(),jobs=createGalWorkbenchJobs({report}),imports=new Map();
  const invoke=(action,input)=>call({action,id:descriptor.id,...(input===undefined?{}:{input})});
  const track=task=>{extra.add(task);void task.then(()=>extra.delete(task),()=>extra.delete(task));return task;};
  const scopedRequest=async(url,options)=>{
    if(url==='/api/dsh-asset-library/v2/control'&&options?.body){const data=JSON.parse(options.body);
      if(data.method==='leaseMedia'||data.method==='releaseLease'){
        const value=await invoke(data.method==='leaseMedia'?'lease':'release',data.args);
        return new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json'}});
      }}
    return request(url,options);
  };
  const lifetime=createNativeGalPackLifetime({fetch:scopedRequest});lifetime.packTransport.start();
  try{
    await lifetime.waitForBootstrap();
    const rpc=(method,args)=>{
      if(state!=='open')return Promise.reject(new Error('DSHT_CLOSING'));
      return request('/api/dsh-tavern/'+method,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(args||{})}).then(response=>response.json()).then(value=>{if(!value?.ok)throw Object.assign(new Error(value?.error?.message||value?.error||'原素材设置未完成'),{code:value?.errorCode||value?.error?.code});return value;});
    };
    const services=createServices({modules:{},bindings:{rpc}}),liveTavernView=services.createLiveTavernViewModule({load:(sessionId,options)=>rpc('getSession',{sessionId,...options})});
    const port=lifetime.packTransport;
    const packed=createPackUi({modules:{},bindings:{DshUi:{MarkdownText},React,ReactDOM,bubbleStore:services.bubbleStore,liveTavernView,packTransport:port,rpc,tavernSessionSignals:host.tavernSessionSignals}});
    unbind=packed.packUi.stageScope.bind(createStageAssetPackViews(packed.packUi.stageScope.names));
    const ports=createPorts({modules:{},bindings:{React,ReactDOM,rpc,bubbleStore:services.bubbleStore,stageSessions:undefined,stageSidebar:undefined,tavernErrorHub:{report:(_label,error)=>report(error)}}});
    binding=ports.createAssetPackBinding({service:port.service,engineRpc:ports.engineRpc,settings:port.settings,download:value=>port.download(value),readExport:value=>port.bytes(value),onUnavailable:fn=>port.onUnavailable(fn)});
    binding.writeJobs=jobs;
    mediaHealth=createPackMediaHealth({service:{getPackSnapshot:args=>port.service.readMediaHealthSnapshot(args),leaseMedia:args=>port.service.leaseMedia(args),releaseLease:ticket=>invoke('release',{ticket})},report});binding.mediaHealth=mediaHealth;
    for(const name of ['loadSettings','setGlobalEnabled','previewMedia']){const original=binding[name];binding[name]=(...args)=>track(Promise.resolve(original.apply(binding,args)));}
    if(descriptor.boundAudioImport===true){
      binding.importBoundAudio=packId=>{if(state!=='open')return Promise.reject(new Error('DSHT_CLOSING'));const row=imports.get(packId)??{};if(row.task)return row.task;const failed=jobs.getSnapshot().failures.find(item=>item.error===row.error);row.task=failed?jobs.retryWrite(failed.id):jobs.admit(()=>call({action:'import-bound-audio',packId}));imports.set(packId,row);void row.task.then(()=>{row.task=null;row.error=null;},error=>{row.task=null;row.error=error;});return row.task;};
      binding.readBoundAudioImportStatus=packId=>track(call({action:'read-bound-audio-status',packId}));
    }
    const Panel=createUnifiedAssetPanel(React,{preview:packed.packUi.assetPreview,App:packed.packUi.App});
    class Boundary extends React.Component{constructor(props){super(props);this.state={error:null};}static getDerivedStateFromError(error){return {error};}componentDidCatch(error){report(error);}render(){return this.state.error?React.createElement('p',{role:'alert'},this.state.error.message):this.props.children;}}
    renderer=ReactDOM.createRoot(root);ReactDOM.flushSync(()=>renderer.render(React.createElement(Boundary,null,React.createElement(Panel,{binding}))));
    function close(){
      if(closingTask)return closingTask;
      state='closing';mediaHealth.beginRetire();root.inert=true;
      const retry=cleanupRetry;cleanupRetry=[];
      const task=Promise.resolve().then(async()=>{try{
        if(renderer){ReactDOM.flushSync(()=>renderer.unmount());renderer=null;}
        for(const id of retry)await lifetime.retryCleanup(id);
        await mediaHealth.quiesce();binding.dispose();unbind();
        while(extra.size)await Promise.allSettled([...extra]);await jobs.quiesce();
        const result=await lifetime.quiesce();
        cleanupRetry=lifetime.getFailedCleanupIds();
        if(result.failures.length)throw result.failures[0].error;
        await prepareDocument();await invoke('close');lifetime.retire();state='closed';return {closed:true};
      }catch(error){cleanupRetry=lifetime.getFailedCleanupIds();await prepareDocument(error);throw error;}});
      closingTask=task;void task.then(()=>{},()=>{if(closingTask===task)closingTask=null;});return task;
    }
    return {close,snapshot:()=>({state,pack:lifetime.getSnapshot(),pending:extra.size})};
  }catch(error){state='closing';try{await mediaHealth?.quiesce();}catch(cleanupError){error.cleanupError=cleanupError;}binding?.dispose();unbind?.();try{const result=await lifetime.quiesce();if(result.failures.length)throw result.failures[0].error;await prepareDocument();await invoke('close');lifetime.retire();}catch(cleanupError){error.cleanupError=cleanupError;await prepareDocument(cleanupError);}throw error;}
}

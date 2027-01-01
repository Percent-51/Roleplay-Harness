import {readFile} from 'node:fs/promises';
const replace=(body,from,to)=>{if(body.split(from).length!==2)throw Object.assign(new Error('素材工坊入口前像漂移'),{code:'DSHT_ASSET_WORKSHOP_SEAM',seam:from});return body.replace(from,to);};
/** Input is the full current card-editor/capability-fixed Root, not the older
 * canonical source. Only the four explicit entry/slot hunks are applied. */
export async function projectNativeAssetWorkshop({rootSource,viewSource}){
 let root=rootSource,view=viewSource;
 root=replace(root,"import { OpenDesignWorkshopView } from './OpenDesignWorkshopView.tsx';","import { OpenDesignWorkshopView } from './OpenDesignWorkshopView.tsx';\nimport { NativeAssetWorkbench } from './NativeAssetWorkbench.tsx';");
 root=replace(root,'  nativeCardEditing,','  nativeCardEditing,\n  nativeAssetWorkbench,');
 root=replace(root,'  const operating = Boolean(state.playOperation);',"  const [assetWorkbenchOpen,setAssetWorkbenchOpen]=useState(false),[assetWorkbenchFailure,setAssetWorkbenchFailure]=useState<any>(null),assetOpenPending=useRef(false);\n  const assetWorkbenchReady=typeof nativeAssetWorkbench?.open==='function'&&typeof nativeAssetWorkbench?.close==='function';\n  const openAssets=async()=>{if(!assetWorkbenchReady||assetWorkbenchOpen||assetOpenPending.current)return;assetOpenPending.current=true;setAssetWorkbenchFailure(null);try{const snapshot=controller.getSnapshot();if(snapshot.operation||snapshot.playOperation||snapshot.manager||snapshot.stale||workshopLoopBusyRef.current||creatorWorkbench?.hasPendingCurrentAuthor?.())return;const current=snapshot.play;if(current?.runtimeId==='dsh-tavern'&&current.workId===workshopSelectedWork?.workId&&current.sessionId){await nativeAssetWorkbench.open({cardContext:{workId:current.workId,sessionId:current.sessionId}});setNav('play');}else setAssetWorkbenchOpen(true);}catch(error){setAssetWorkbenchFailure(error);}finally{assetOpenPending.current=false;}};\n  const operating = Boolean(state.playOperation);");
 root=replace(root,'const nativeCardWriteBlocked = !nativeCardSelected ||','const nativeCardWriteBlocked = assetWorkbenchOpen || !nativeCardSelected ||');
 root=replace(root,'    managerOpen: Boolean(manager),','    assetWorkbenchOpen,\n    managerOpen: Boolean(manager),');
 root=replace(root,"      const h = handlersRef.current;","      const h = handlersRef.current;\n      if(h.assetWorkbenchOpen&&!(event.target as Element|null)?.closest('[data-region=\"od-native-assets\"]'))return;");
 root=replace(root,'            nativeEdit: workshopManagerSupported ?',"            assets: assetWorkbenchReady&&activeWorkshopRuntime==='dsh-tavern'?{disabled:operating||workshopLoopBusy||currentAuthorPending||assetWorkbenchOpen,onClick:()=>void openAssets()}:null,\n            nativeEdit: workshopManagerSupported ?");
 root=replace(root,"          editor={{ nativeCard:","          assetWorkbench={assetWorkbenchOpen?<NativeAssetWorkbench service={nativeAssetWorkbench} onClosed={()=>setAssetWorkbenchOpen(false)} onError={setAssetWorkbenchFailure}/>:null}\n          assetError={assetWorkbenchFailure?<p role=\"alert\">{assetWorkbenchFailure.message}</p>:null}\n          editor={{ nativeCard:");
 view=replace(view,'    nativeEdit: { title:',"    assets?: {disabled:boolean;onClick:()=>void}|null;\n    nativeEdit: { title:");
 view=replace(view,'  manager: ComponentProps<typeof NativeManager> | null;','  assetWorkbench?:ReactNode;assetError?:ReactNode;\n  manager: ComponentProps<typeof NativeManager> | null;');
 view=replace(view,'context, editor, authors, manager }: WorkshopViewProps','context, editor, authors, manager, assetWorkbench, assetError }: WorkshopViewProps');
 view=replace(view,'            {context.nativeEdit &&',"            {context.assets&&<button type=\"button\" className=\"btn-secondary\" data-workshop-action=\"open-assets\" disabled={context.assets.disabled} onClick={context.assets.onClick}>素材与音频</button>}\n            {context.nativeEdit &&");
 view=replace(view,'    <div ref={slots.subtabs} className="rph-slot-contents">','    <div ref={slots.subtabs} hidden={Boolean(assetWorkbench)} className="rph-slot-contents">');
 view=replace(view,'    <div ref={slots.rail} className="rph-slot-contents">','    <div ref={slots.rail} hidden={Boolean(assetWorkbench)} className="rph-slot-contents">');
 view=replace(view,'{editor.conversion &&','{!assetWorkbench && editor.conversion &&');
 view=replace(view,'{editor.nativeCard &&','{!assetWorkbench && editor.nativeCard &&');
 view=replace(view,'{!editor.nativeCard && editor.fields &&','{!assetWorkbench && !editor.nativeCard && editor.fields &&');
 view=replace(view,'hidden={editor.assistantHidden}','hidden={editor.assistantHidden||Boolean(assetWorkbench)}');
 view=replace(view,'        {context.error}','        {context.error}\n        {assetError}\n        {assetWorkbench}');
 return {root,view,component:await readFile(new URL('./NativeAssetWorkbench.tsx',import.meta.url),'utf8'),sourceFrozen:true};
}

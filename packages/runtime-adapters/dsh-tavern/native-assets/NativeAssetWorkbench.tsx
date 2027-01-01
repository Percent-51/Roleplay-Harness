import {useEffect,useRef,useState} from 'react';
export function NativeAssetWorkbench({service,onClosed,onError,onErrorResolved}:any){
 const [active,setActive]=useState<any>(null),[failure,setFailure]=useState<any>(null),[busy,setBusy]=useState(false),[retiredFailures,setRetiredFailures]=useState<any[]>([]);
 const live=useRef(false),current=useRef<any>(null),callbacks=useRef({onClosed,onError,onErrorResolved}),frame=useRef<HTMLIFrameElement>(null);
 callbacks.current={onClosed,onError,onErrorResolved};
 const isCurrent=(row:any)=>live.current&&current.current===row&&!row.retired;
 const report=(row:any,error:any)=>{
  row.failure=error;
  if(live.current){if(isCurrent(row))setFailure(error);else if(row.descriptor)setRetiredFailures(rows=>rows.includes(row)?rows:[...rows,row]);}
  callbacks.current.onError?.(error);
 };
 const closeOriginal=(row:any,explicit=false)=>{
  if(row.closed)return Promise.resolve({closed:true});
  if(row.closing)return row.closing;
  if(row.failure&&!explicit)return Promise.reject(row.failure);
  if(!row.descriptor)return Promise.resolve(null);
  const task=Promise.resolve().then(()=>row.service.close({id:row.descriptor.id})).then((value:any)=>{row.closed=true;return value;});
  row.closing=task;
  void task.then(()=>{if(row.closing===task)row.closing=null;},()=>{if(row.closing===task)row.closing=null;});
  return task;
 };
 const notifyClosed=(row:any,error=row.failure)=>{if(isCurrent(row)&&!row.notified){row.notified=true;callbacks.current.onClosed?.(error);}};
 const explicitCloseSucceeded=(row:any,originalError:any)=>{
  if(!row.closed)return;
  if(isCurrent(row))notifyClosed(row,originalError);
  else if(live.current){
   setRetiredFailures(rows=>rows.filter(value=>value!==row));
   if(originalError&&row.failure===originalError)callbacks.current.onErrorResolved?.(originalError);
  }
 };
 useEffect(()=>{
  live.current=true;
  const row={service,descriptor:null,retired:false,closed:false,closing:null,failure:null,notified:false};
  current.current=row;setActive(null);setFailure(null);setBusy(false);
  void Promise.resolve().then(()=>row.service.open()).then((value:any)=>{
   row.descriptor=value;
   if(isCurrent(row))setActive(row);
   else return closeOriginal(row);
  }).catch((error:any)=>report(row,error));
  return()=>{
   row.retired=true;
   if(current.current===row){live.current=false;current.current=null;}
   if(row.descriptor&&!row.closed){
    if(row.failure)setRetiredFailures(rows=>rows.includes(row)?rows:[...rows,row]);
    else void closeOriginal(row).catch((error:any)=>report(row,error));
   }
  };
 },[service]);
 useEffect(()=>{
  if(!active)return;
  const row=active,descriptor=row.descriptor;
  const listener=(event:MessageEvent)=>{
   if(!isCurrent(row)||event.source!==frame.current?.contentWindow||event.origin!==new URL(descriptor.url).origin||event.data?.type!=='dsh-native-assets-closed'||event.data.id!==descriptor.id)return;
   row.closed=true;notifyClosed(row);
  };
  window.addEventListener('message',listener);
  return()=>window.removeEventListener('message',listener);
 },[active]);
 const close=()=>{
  const row=current.current;if(!row?.descriptor||row.closing||row.closed)return;
  setBusy(true);
  const originalError=row.failure;
  void closeOriginal(row,true).then(()=>explicitCloseSucceeded(row,originalError),(error:any)=>report(row,error)).finally(()=>{if(isCurrent(row))setBusy(false);});
 };
 const retryRetired=(row:any)=>{
  if(row.closing||row.closed)return;
  const originalError=row.failure;
  void closeOriginal(row,true).then(()=>explicitCloseSucceeded(row,originalError),(error:any)=>report(row,error));
 };
 const descriptor=active?.descriptor;
 return <section className="multi-runtime-shell" data-region="od-native-assets"><header><h3>素材与音频</h3><p>原素材库 · 全局管理。本卡绑定请从同作品存档的游玩头进入。</p>{descriptor&&<button type="button" className="btn-secondary" disabled={busy} onClick={close}>{busy?'正在关闭…':failure?'重试关闭素材工作台':'关闭素材工作台'}</button>}</header>{failure&&<p role="alert">{failure.message}</p>}{retiredFailures.map(row=><div key={row.descriptor?.id} data-asset-retired={row.descriptor?.id}><p role="alert">{row.failure.message}</p><button type="button" className="btn-secondary" onClick={()=>retryRetired(row)}>重试关闭旧素材工作台</button></div>)}{descriptor?<iframe ref={frame} title="原素材与音频工作台" src={descriptor.url} style={{width:'100%',minHeight:560,border:0}}/>:!failure&&<p role="status">正在打开原素材库…</p>}</section>;
}

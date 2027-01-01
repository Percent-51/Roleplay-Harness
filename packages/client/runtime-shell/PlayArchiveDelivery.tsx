import {useEffect,useRef,useState} from 'react';
import {downloadPlayArchive,savePlayArchiveFile} from './play-archive-download.mjs';
import {ArchiveRuntimeRequirements} from './PlayArchiveExport.tsx';
import css from './archive-delivery.css';

/** Mounted outside page slots: navigating or the original ST close cannot retire the generated file. */
export function PlayArchiveDelivery({archive,visible=true,onRelease}:{archive:any;visible?:boolean;onRelease():void}){
  const attempted=useRef<any>(),guard=useRef(false),current=useRef(archive);current.current=archive;
  const [phase,setPhase]=useState('generated'),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [deliveryError,setDeliveryError]=useState<{code?:string;message:string}|null>(null);
  const deliver=async(local=false)=>{
    if(guard.current)return;
    const owner=archive;guard.current=true;setBusy(true);setMessage('');setDeliveryError(null);
    try{
      if(local){const result=await savePlayArchiveFile(owner);if(current.current!==owner)return;
        if(result.cancelled){setMessage('已取消文件选择，备份仍保留，可再次保存。');return;}
        setPhase('saved');setMessage(`已保存到本地文件：${result.filename}`);
      }else{downloadPlayArchive(owner);if(current.current===owner)setPhase('requested');}
    }catch(error:any){if(current.current===owner){setPhase('failed');setMessage('文件尚未保存；备份已生成，重试只交付文件，不再导出或退出。');
      setDeliveryError({code:error?.code,message:error?.message??String(error)});}}
    finally{if(current.current===owner){guard.current=false;setBusy(false);}}
  };
  useEffect(()=>{if(attempted.current===archive)return;attempted.current=archive;setPhase('generated');void deliver();},[archive]);
  return <section className="rph-archive-delivery" data-region="archive-delivery" hidden={!visible} aria-label="已生成备份的文件交付" aria-busy={busy}>
    <style>{css}</style>
    <strong>{phase==='saved'?'备份已保存到本地':phase==='requested'?'备份已生成，已发起下载':'备份已生成，文件尚未保存'}</strong>
    <p>{archive.work?.title??archive.work?.workId??'完整存档'} · {archive.download?.filename??'完整存档.json'}</p>
    {message&&<p role={phase==='failed'?'alert':'status'}>{message}</p>}
    {deliveryError&&<details><summary>文件交付错误详情</summary><p>{deliveryError.message}</p>{deliveryError.code&&<code>{deliveryError.code}</code>}</details>}
    {phase==='requested'&&<p>请在浏览器下载列表确认文件。若未看到，可直接保存到本地文件。</p>}
    <div className="rph-banner-actions">
      <button type="button" className="btn-secondary" disabled={busy} onClick={()=>void deliver()}>重试下载</button>
      <button type="button" className="btn-primary" disabled={busy||typeof globalThis.showSaveFilePicker!=='function'} onClick={()=>void deliver(true)}>直接保存到本地文件</button>
      {['requested','saved'].includes(phase)&&<button type="button" className="btn-secondary" disabled={busy} onClick={onRelease}>我已保存，收起回执</button>}
    </div>
    {typeof globalThis.showSaveFilePicker!=='function'&&<p>当前浏览器未提供文件选择；可重试下载并核对下载列表。</p>}
    {archive.work?.runtimeId==='sillytavern'&&archive.archiveKind!=='st-shell'&&<details><summary>存档运行要求</summary><ArchiveRuntimeRequirements archive={archive} deliveryState={phase}/></details>}
  </section>;
}

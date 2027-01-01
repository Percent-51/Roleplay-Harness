import { isAbsolute } from 'node:path';
import { createGalWorkbenchJobs } from './gal-workbench-jobs.mjs';
import { BOUND_AUDIO_STATUS_MESSAGES, publicBoundAudioFailure, readDesktopNormalizedBoundAudioStatus } from '../installation/desktop-normalized-bound-audio-status.mjs';
export const BOUND_AUDIO_IDS = Object.freeze(['41818b6c-9c54-4b73-8f3a-0e6ea5ba9e36','2f3f4666-0098-4a45-9d07-9ff0cc42d1b2']);
export const AUDIO_READY = 'dsh-bound-audio-import-ready@1';
export const AUDIO_CLOSE = 'dsh-bound-audio-import-close@1';
export const AUDIO_CLOSED = 'dsh-bound-audio-import-closed@1';
const fail = (code,message) => Object.assign(new Error(message), {code});
export function assertBoundAudioAction(input) {
  if (!input || Array.isArray(input) || Object.keys(input).length !== 2 ||
      input.action !== 'import-bound-audio' || !BOUND_AUDIO_IDS.includes(input.packId))
    throw fail('DESKTOP_BOUND_AUDIO_EXPLICIT_ACTION','需要明确选择固定绑定音频包，不能提交路径或其他scope');
  return {action:input.action,packId:input.packId};
}
export function assertBoundAudioStatusInput(input) {
  if (!input || Array.isArray(input) || Object.keys(input).length !== 1 || !BOUND_AUDIO_IDS.includes(input.packId))
    throw fail('DESKTOP_BOUND_AUDIO_EXPLICIT_ACTION','核对状态只能选择固定音频包，不能提交路径或scope');
  return input.packId;
}
/** Reuse the admitted queue's pending/failure/retry semantics. A different pack
 * cannot erase a failed record. Same-pack retry is available only while open;
 * closing never reopens admission or authorizes another import. */
export function createNativeBoundAudioControl({config,getAssetLibrary,importer,report=()=>{}}) {
  if (!config || Object.keys(config).some(key=>!['resourceRoot','ledgerRoot'].includes(key)) ||
      ![config.resourceRoot,config.ledgerRoot].every(value=>typeof value==='string'&&isAbsolute(value)))
    throw fail('DESKTOP_BOUND_AUDIO_INPUT','需要正常entry的固定资源根和实例导入账根');
  config=Object.freeze({resourceRoot:config.resourceRoot,ledgerRoot:config.ledgerRoot});
  const records = new Map(), reads = new Set(); let open=true, closeState='open', closeError;
  function record(packId) {
    if (!records.has(packId)) records.set(packId,{jobs:createGalWorkbenchJobs({report}),task:null});
    return records.get(packId);
  }
  return {
    readStatus(input) {
      const packId=assertBoundAudioStatusInput(input);
      if (!open) return Promise.resolve({packId,state:'closing',closeState,message:BOUND_AUDIO_STATUS_MESSAGES.closing,
        ...(closeError ? {error:publicBoundAudioFailure(closeError)} : {})});
      const task=(async()=>{
        try {
          const value=await readDesktopNormalizedBoundAudioStatus({...config,packId,assetLibrary:getAssetLibrary()});
          if (!open) return {packId,state:'closing',closeState,message:BOUND_AUDIO_STATUS_MESSAGES.closing};
          if (records.get(packId)?.task) return {packId,state:'readback-pending',message:BOUND_AUDIO_STATUS_MESSAGES['readback-pending']};
          return value;
        } catch (error) {
          try { report(error); } catch {}
          const state=!open?'closing':records.get(packId)?.task?'readback-pending':
            ['readback-pending','unknown'].includes(error.boundAudioState)?error.boundAudioState:'failed';
          return {packId,state,message:BOUND_AUDIO_STATUS_MESSAGES[state],error:publicBoundAudioFailure(error),
            ...(!open?{closeState}:{})};
        }
      })();
      reads.add(task);void task.then(()=>reads.delete(task),()=>reads.delete(task));return task;
    },
    import(input) {
      const action=assertBoundAudioAction(input);
      if (!open) return Promise.reject(fail('DSHT_CLOSING','实例正在关闭，不能开始新的音频导入'));
      const row=record(action.packId);
      if (row.task) return row.task;
      const run=async()=>{
        const assetLibrary=getAssetLibrary();
        if (!['getPackSnapshot','inspectImportFile','applyImport'].every(key=>typeof assetLibrary?.[key]==='function'))
          throw fail('DESKTOP_BOUND_AUDIO_SERVICE_MISSING','本实例原生素材库服务尚未就绪');
        const execute=importer ?? (await import('../installation/desktop-normalized-bound-audio-import.mjs')).importDesktopNormalizedBoundAudio;
        const result=await execute({...action,...config,assetLibrary});
        return {action:result.action,packId:result.packId,snapshot:result.snapshot};
      };
      const failed=row.jobs.getSnapshot().failures[0];
      const task=failed ? row.jobs.retryWrite(failed.id) : row.jobs.admit(run);
      row.task=task;
      void task.then(()=>{row.task=null;},()=>{row.task=null;});
      return task;
    },
    async quiesce() {
      open=false;closeState='draining';
      const results=await Promise.allSettled([...records.values()].map(row=>row.jobs.quiesce()));
      while(reads.size)await Promise.allSettled([...reads]);
      const failures=results.filter(row=>row.status==='rejected').map(row=>row.reason);
      if(failures.length){closeState='failed';closeError=failures.length===1?failures[0]:new AggregateError(failures,'原绑定音频导入尚未成功结清');throw closeError;}
      closeState='drained';closeError=undefined;
      return {drained:true};
    },
    snapshot:()=>({open,packs:[...records].map(([packId,row])=>({packId,...row.jobs.getSnapshot()}))}),
  };
}
/** Trusted parent IPC is separate from browser control and precedes CLI exit.
 * No signal is raised here, no service is disposed, and errors retain the owner. */
export function installBoundAudioCloseIPC(control, channel=process) {
  if(typeof channel.send!=='function') return ()=>{};
  const handler=message=>{
    if(message?.type!==AUDIO_CLOSE || message.childPid!==channel.pid || message.parentPid!==channel.ppid || typeof message.requestId!=='string')return;
    void control.quiesce().then(value=>channel.send({type:AUDIO_CLOSED,requestId:message.requestId,childPid:channel.pid,ok:true,value}),
      error=>channel.send({type:AUDIO_CLOSED,requestId:message.requestId,childPid:channel.pid,ok:false,error:{code:error.code||'DSHT_BOUND_AUDIO_CLOSE',message:error.message}}));
  };
  channel.on('message',handler);
  channel.send({type:AUDIO_READY,childPid:channel.pid});
  return ()=>channel.removeListener('message',handler);
}

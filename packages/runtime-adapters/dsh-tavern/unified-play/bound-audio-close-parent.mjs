import { randomUUID } from 'node:crypto';
import { AUDIO_READY, AUDIO_CLOSE, AUDIO_CLOSED } from './native-bound-audio-control.mjs';
/** One owned child channel. Absent capability is precisely the original CLI
 * contract. A pending or failed import never triggers shutdown as a fallback. */
export function createBoundAudioCloseParent(child,{parentPid=process.pid,timeoutMs=30000}={}) {
  let enabled=false; const pending=new Map();
  const onMessage=message=>{
    if(message?.childPid!==child.pid)return;
    if(message.type===AUDIO_READY){enabled=true;return;}
    if(message.type!==AUDIO_CLOSED)return;
    const record=pending.get(message.requestId);if(!record)return;
    pending.delete(message.requestId);clearTimeout(record.timer);
    if(message.ok===true&&message.value?.drained===true)record.resolve(message.value);
    else record.reject(Object.assign(new Error(message.error?.message||'原音频关闭回执未确认'),{code:message.error?.code||'DSHT_BOUND_AUDIO_CLOSE'}));
  };
  child.on('message',onMessage);
  return {
    prepare() {
      if(!enabled)return Promise.resolve({drained:true,legacy:true});
      const requestId=randomUUID();
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{pending.delete(requestId);reject(Object.assign(new Error('原音频导入仍未取得完整终态，保留child与导入账'),{code:'DSHT_BOUND_AUDIO_CLOSE_PENDING'}));},timeoutMs);
        pending.set(requestId,{resolve,reject,timer});
        child.send({type:AUDIO_CLOSE,requestId,childPid:child.pid,parentPid},error=>{if(!error)return;const row=pending.get(requestId);if(!row)return;pending.delete(requestId);clearTimeout(timer);reject(error);});
      });
    },
    dispose() {child.removeListener('message',onMessage);for(const row of pending.values()){clearTimeout(row.timer);row.reject(Object.assign(new Error('原child通道已退，关闭回执未知'),{code:'DSHT_BOUND_AUDIO_CLOSE_PENDING'}));}pending.clear();},
    enabled:()=>enabled,
  };
}

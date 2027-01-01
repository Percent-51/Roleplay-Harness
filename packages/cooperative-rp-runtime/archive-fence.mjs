import { isDeepStrictEqual } from 'node:util';
import { copy } from './protocol.mjs';

// prepare may await; commit is synchronous and rechecks the original fence at the write boundary.
export function createRevisionFencedArchive({readFence,onEvent=()=>{}}) {
  const pending=new Set();let retired=false;
  function enqueue({prepare,commit}) {
    const fence=copy(readFence());
    const current=()=>!retired&&isDeepStrictEqual(fence,readFence());
    // A later event-loop turn ensures even the synchronous native projection is off the player-return path.
    const operation=new Promise(resolve=>setImmediate(resolve)).then(async()=>{
      try {
        if(!current())return {status:'discarded',reason:'revision_fence'};
        const prepared=prepare(fence);
        const value=prepared&&typeof prepared.then==='function'?await prepared:prepared;
        if(!current())return {status:'discarded',reason:'revision_fence'};
        commit(value,{fence,assertCurrent(){if(!current())throw Object.assign(new Error('归档源 revision 已过时'),{code:'ARCHIVE_REVISION_STALE'});}});
        return {status:'synced'};
      } catch(error) {
        return {status:error.code==='ARCHIVE_REVISION_STALE'?'discarded':'failed',code:error.code??error.name,message:error.message};
      }
    }).then(result=>{onEvent({...result,fence});return result;});
    pending.add(operation);operation.finally(()=>pending.delete(operation));
    return {status:'queued',revision:fence.revision};
  }
  return {enqueue,flush:()=>Promise.all([...pending]),retire(){retired=true;},get pending(){return pending.size;}};
}

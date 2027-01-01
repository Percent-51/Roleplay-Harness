/** One Gal document's accepted native RPCs. The supplied rpc remains the
 * authenticated, method-authorizing transport; this channel grants no method
 * or endpoint access and owns neither Session execution nor persistence. */
export function createGalRpcChannel({sessionId,rpc:send,report,serialFrameStorage=false,scopedWriteJobs=false,revocableReadMethods=[]}) {
  if(typeof sessionId!=='string'||!sessionId||typeof send!=='function'||typeof report!=='function')
    throw new TypeError('DSHT_GAL_RPC_INPUT');
  const pending=new Map(),failures=new Map();
  const revocableReads=new Set(revocableReadMethods),cancelledReads=[];
  const contexts=new WeakMap();let contextSequence=0;
  let state='open',sequence=0,barrier;
  const error=(code,message)=>Object.assign(new Error(message),{code});
  function rpc(method,args={},target,request) {
    target??=sessionId;
    if(target!==sessionId||args?.sessionId&&args.sessionId!==sessionId)
      return Promise.reject(error('DSHT_VIEW_IDENTITY','舞台请求与原会话不符'));
    if(state!=='open')return Promise.reject(error(state==='retired'?'DSHT_GAL_RETIRED':'DSHT_CLOSING',
      state==='retired'?'舞台文档已退休':'舞台正在保存关闭，请保留原界面'));
    // The work owner alone has one original serial FrameStorage queue. Its
    // retry may coalesce a failed set with a newer value before the real ACK.
    // Other RPCs and standalone channels keep their complete argument keys.
    const storage=serialFrameStorage&&method==='updateFrameStorage';
    const context=scopedWriteJobs&&request?.galWriteJob;
    if(context && !contexts.has(context))contexts.set(context,++contextSequence);
    const key=JSON.stringify([method,context?['native-write-job',contexts.get(context)]:storage?null:args,target]),id=++sequence;
    const nativeRequest=context?Object.fromEntries(Object.entries(request).filter(([key])=>key!=='galWriteJob')):request;
    // Defer execution by one microtask so even a synchronously throwing native
    // transport is registered before a same-stack save begins.
    const task=Promise.resolve().then(()=>send(method,args,target,nativeRequest)).then(
      value=>{
        const acknowledged=!storage||Array.isArray(args?.ops)&&value?.ok===true&&value.applied===args.ops.length;
        if(acknowledged&&(!failures.has(key)||failures.get(key).id<id))failures.delete(key);
        return value;
      },
      failure=>{
        // The original refresh controller revokes its own read on replacement,
        // timeout or last unsubscribe. Preserve that exact Promise rejection;
        // it is not an unacknowledged write or a permanent save failure.
        const cancelled=revocableReads.has(method)&&nativeRequest?.signal?.aborted&&
          failure===nativeRequest.signal.reason;
        if(cancelled)cancelledReads.push({id,method,error:failure});
        else {
          failures.set(key,{id,method,error:failure});
          // A reporting failure must not replace the original native RPC Error.
          try{report(failure);}catch{}
        }
        throw failure;
      }).finally(()=>pending.delete(id));
    pending.set(id,{method,task});return task;
  }
  function quiesce() {
    if(state==='retired')return Promise.reject(error('DSHT_GAL_RETIRED','舞台文档已退休'));
    if(barrier)return barrier;
    state='quiescing';
    barrier=(async()=>{
      try {
        while(pending.size)await Promise.allSettled([...pending.values()].map(entry=>entry.task));
        if(failures.size)throw failures.values().next().value.error;
        return {drained:true};
      }finally{state='frozen';}
    })();
    return barrier;
  }
  function resume() {
    if(state==='retired')throw error('DSHT_GAL_RETIRED','舞台文档已退休');
    if(state==='quiescing')throw error('DSHT_BUSY','舞台原在途请求尚未结束');
    state='open';barrier=undefined;
  }
  function retire() {
    if(state==='retired')return;
    if(state!=='frozen'||pending.size||failures.size)throw error('DSHT_GAL_NOT_DRAINED','舞台请求未完整保存，不能退休');
    state='retired';
  }
  return {rpc,quiesce,resume,retire,getSnapshot:()=>({sessionId,state,
    pending:[...pending].map(([id,entry])=>({id,method:entry.method})),
    failures:[...failures.values()],...(revocableReads.size?{cancelledReads:[...cancelledReads]}:{})})};
}

const failure=(code,message)=>Object.assign(new Error(message),{code});
/** One view action over original upload/inspection/apply/colour tools. It owns
 * no library, transport, writer, persistence or permission. */
export function createGenericPackImport({binding,tools,report=()=>{}}){
  if(typeof binding?.service?.inspectImport!=='function'||typeof binding.service.applyImport!=='function'||typeof tools?.fillImportedFigureColors!=='function')throw failure('DSHT_PACK_IMPORT_MISSING','本版原便携包导入接口未供齐');
  const listeners=new Set(),pending=new Set(),inspectionErrors=new Set();let state='open',reading=false,error=null,fileName='',rows=[],generation=0,closing,rechecked=0,recoveryTail;
  const notify=()=>{for(const fn of listeners)fn();};
  const track=run=>{let result;try{result=run();}catch(e){result=Promise.reject(e);}const task=Promise.resolve(result);pending.add(task);void task.then(()=>{pending.delete(task);notify();},()=>{pending.delete(task);notify();});return task;};
  const snapshot=()=>({state,reading,error,fileName,rechecked,rows:rows.map(row=>({...row}))});
  const open=()=>{if(state!=='open'||!binding.writeJobs?.isOpen())throw failure('DSHT_CLOSING','素材工坊正在关闭，不能开始新的导入');};
  async function cancelRow(row){
    if(row.done||row.receipt||row.submitted&&!row.knownRejected)return;
    const result=await binding.service.applyImport({inspectionId:row.preview.inspectionId,expectedRevision:row.preview.expectedRevision,decision:'cancel'});
    row.done='cancelled';row.cleanupError=null;return result;
  }
  async function cancelAll(){
    const errors=[];for(const row of rows)try{await cancelRow(row);}catch(e){row.cleanupError=e;errors.push(e);}
    notify();if(errors.length)throw errors[0];
  }
  function select(file){
    open();if(reading||rows.some(row=>!row.done))return Promise.reject(failure('DSHT_PACK_IMPORT_PENDING','先处理当前检查或导入结果'));
    if(!file||typeof file.arrayBuffer!=='function'||!String(file.name).toLowerCase().endsWith('.zip'))return Promise.reject(failure('INVALID_INPUT','请选择本地 ZIP 便携素材包'));
    // Explicit new File gesture synchronously binds the private failed check
    // recovery; no renderer-supplied receipt, scope or error object can mint it.
    const recoveries=[...inspectionErrors].map(error=>({error,witness:binding.packInspectionRecovery?.issue(error)})).filter(row=>row.witness);
    reading=true;fileName=file.name;const ticket=++generation;notify();
    return track(async()=>{try{
      const bytes=new Uint8Array(await file.arrayBuffer());
      // Closing during file read starts no new upload.
      if(state!=='open')return;
      const preview=await binding.service.inspectImport({bytes});
      rows=(preview.kind==='pack-set'?preview.packs:[preview]).map(value=>({preview:value,done:null,busy:false,submitted:false,receipt:null,readback:null,error:null}));
      if(ticket===generation){recoveryTail={recoveries,preview,error:null};await settleRecovery();}
      if(state!=='open'||ticket!==generation)await cancelAll();notify();return preview;
    }catch(e){if(!rows.some(row=>row.cleanupError===e)){error=e;if(!recoveryTail||recoveryTail.error!==e)inspectionErrors.add(e);}try{report(e);}catch{}throw e;}finally{reading=false;notify();}});
  }
  async function settleRecovery(){
    const tail=recoveryTail;if(!tail)return;
    try{while(tail.recoveries.length){const row=tail.recoveries[0];await binding.packInspectionRecovery.settle(row.witness,tail.preview);inspectionErrors.delete(row.error);tail.recoveries.shift();rechecked++;}if(!inspectionErrors.size||error===tail.error)error=null;recoveryTail=null;}
    catch(e){tail.error=e;error=e;throw e;}
  }
  async function finish(row){
    const packId=row.receipt.snapshot?.manifest?.id||row.receipt.mapping?.packId||row.preview.packId;
    row.readback=await binding.service.getPackSnapshot({packId});
    if(!row.readback||row.readback.manifest?.id!==packId)throw failure('DSHT_PACK_IMPORT_READBACK','已收到导入回执，但当前包未能读回');
    if(row.decision!=='noop')row.colour=await tools.fillImportedFigureColors(binding,row.readback);
    row.done='applied';row.error=null;return row.receipt;
  }
  function apply(index,{decision,acceptScriptRisk=false,adoptLooks=[]}={}){
    open();const row=rows[index];if(!row||row.done||row.busy||row.submitted||binding.writeJobs.getSnapshot().pending)return Promise.reject(failure('DSHT_PACK_IMPORT_PENDING','这笔决定已提交或原素材保存尚未结清'));
    if(!row.preview.choices.includes(decision)||decision==='cancel')return Promise.reject(failure('INVALID_INPUT','请选择本次检查允许的导入决定'));
    if(decision!=='noop'&&row.preview.scriptRisk?.length&&acceptScriptRisk!==true)return Promise.reject(failure('SCRIPT_CONFIRMATION_REQUIRED','请明确确认信任此包中的程序文件'));
    row.busy=true;row.submitted=true;row.decision=decision;notify();
    const run=async()=>{
      if(row.cancelRequested){const cancelled=await cancelRow(row);row.error=null;return cancelled;}
      if(!row.receipt){
        try{row.receipt=await binding.service.applyImport({inspectionId:row.preview.inspectionId,expectedRevision:row.preview.expectedRevision,decision,acceptScriptRisk,...(decision==='update'&&adoptLooks.length?{adoptLooks}:{})});}
        catch(e){row.knownRejected=e?.code==='REVISION_CONFLICT'||e?.code==='SCRIPT_CONFIRMATION_REQUIRED';throw e;}
      }
      return finish(row);
    };
    // Execute under the existing workbench token. Original preview/colour
    // methods may finish after close admission shuts; accepted tails retain
    // their original permission without creating a second writer or queue.
    const task=binding.writeJobs.admit(token=>binding.writeJobs.execute(token,run));row.task=task;
    return track(()=>task).catch(e=>{row.error=e;try{report(e);}catch{}throw e;}).finally(()=>{row.busy=false;notify();});
  }
  function continueTail(index){
    open();const row=rows[index];if(!row?.receipt||row.done||row.busy)return Promise.reject(failure('DSHT_PACK_IMPORT_RECEIPT','只有已有成功回执的未完成尾可以继续'));
    const record=binding.writeJobs.getSnapshot().failures.find(value=>value.error===row.error);if(!record)return Promise.reject(row.error||failure('DSHT_PACK_IMPORT_PENDING','原任务未结清'));
    row.busy=true;notify();return track(()=>binding.writeJobs.retryWrite(record.id)).catch(e=>{row.error=e;throw e;}).finally(()=>{row.busy=false;notify();});
  }
  function cancel(index){open();const row=rows[index];if(!row||row.busy)return Promise.reject(failure('DSHT_PACK_IMPORT_PENDING','原导入正在结清'));
    if(row.submitted&&!row.knownRejected&&!row.receipt)return Promise.reject(row.error||failure('DSHT_PACK_IMPORT_PENDING','未知应用不能当未应用取消'));
    const failed=row.knownRejected&&binding.writeJobs.getSnapshot().failures.find(value=>value.error===row.error);
    row.cancelRequested=!!failed;row.busy=true;notify();return track(()=>failed?binding.writeJobs.retryWrite(failed.id):cancelRow(row)).catch(e=>{row.cleanupError=e;if(failed)row.error=e;throw e;}).finally(()=>{row.busy=false;notify();});}
  function readCurrent(index){open();const row=rows[index];if(!row)return Promise.reject(failure('INVALID_INPUT','没有这笔检查'));
    return track(async()=>{row.current=await binding.service.getPackSnapshot({packId:row.receipt?.snapshot?.manifest?.id||row.preview.mapping?.packId||row.preview.packId});notify();return row.current;});}
  function beginRetire(){state='closing';notify();}
  function quiesce(){if(closing)return closing;beginRetire();const task=(async()=>{while(pending.size)await Promise.allSettled([...pending]);try{await settleRecovery();}finally{await cancelAll();}const original=rows.find(row=>row.error)?.error||error;if(original)throw original;state='prepared';notify();return{drained:true};})();closing=task;void task.then(()=>{closing=null;},()=>{closing=null;});return task;}
  function resume(){if(state!=='prepared'||pending.size)throw failure('DSHT_PACK_IMPORT_NOT_PREPARED','原导入尚未完整结清，不能恢复新动作');state='open';notify();}
  return{select,apply,cancel,continueTail,readCurrent,beginRetire,quiesce,resume,snapshot,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);}};
}

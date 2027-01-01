/** Same controller's explicitly rejected local patch, not a backend cancel.
 * Both original owners validate before either exact failure key is retired. */
export function createPackPatchRecovery({lifetime,jobs}){
  const witnesses=new WeakMap();
  return{issue({owner,error,input,jobId}){
    if(!owner||error?.code!=='REVISION_CONFLICT')return null;
    const io=lifetime.patchRejection?.issue({owner,error,input}),job=jobs.patchRejection?.issue({owner,error,jobId});
    if(!io||!job)return null;const witness={};witnesses.set(witness,{owner,error,input,jobId,io,job});return witness;
  },async settle(witness,{owner,error,input,jobId}){
    const row=witnesses.get(witness);if(!row||row.owner!==owner||row.error!==error||row.input!==input||row.jobId!==jobId)throw Object.assign(new Error('原版本冲突恢复身份不匹配'),{code:'DSHT_PATCH_RECOVERY_WITNESS'});
    await lifetime.patchRejection.wait(row.io);
    lifetime.patchRejection.assert(row.io);jobs.patchRejection.assert(row.job);
    // No await between exact two commits; old outcomes/history stay intact.
    lifetime.patchRejection.commit(row.io);jobs.patchRejection.commit(row.job);witnesses.delete(witness);return{rejectedPatchRetired:true};
  }};
}

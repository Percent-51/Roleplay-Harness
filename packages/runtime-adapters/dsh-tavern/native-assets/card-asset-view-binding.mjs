/** View-only observation over the original binding. No writer, request queue,
 * persistent record or authority is created. Original Errors leave unchanged. */
export function createCardAssetViewBinding({binding,onFailure,onRecoverySettled=()=>{}}) {
  if(typeof binding?.rpc!=='function'||typeof onFailure!=='function')throw new TypeError('DSHT_CARD_ASSET_BINDING');
  const rpc=(...args)=>Promise.resolve().then(()=>binding.rpc(...args)).catch(error=>{
    if(args[0]==='saveCardAssetBindings')onFailure(error);throw error;
  });
  // Original scope.set also writes the shared settings layer. Admit that
  // existing write to the same original jobs ledger, so its swallowed UI
  // rejection still holds the workbench close barrier and the exact Error.
  const setGlobalEnabled=(...args)=>{
    const run=()=>{
      let task;
      try{task=binding.setGlobalEnabled(...args);}catch(error){task=Promise.reject(error);}
      return Promise.resolve(task).catch(error=>{onFailure(error);throw error;});
    };
    return binding.writeJobs?binding.writeJobs.admit(run):run();
  };
  const jobs=binding.writeJobs&&new Proxy(binding.writeJobs,{get(target,key){
    if(key==='observeRecovery')return task=>{
      target.observeRecovery(task);
      // Observe the original recovery tail only to refresh the current view.
      // Do not consume, replace, clear or retry the original job/Promise.
      void task.then(onRecoverySettled,onRecoverySettled);
    };
    return Reflect.get(target,key,target);
  }});
  return new Proxy(binding,{get(target,key){if(key==='rpc')return rpc;if(key==='setGlobalEnabled')return setGlobalEnabled;if(key==='writeJobs')return jobs;return Reflect.get(target,key,target);}});
}

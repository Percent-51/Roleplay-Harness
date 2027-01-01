/** Observe the existing consumer Promise tails. No admission, job or release
 * ownership is created here; successful tails survive an explicit close retry. */
export function createWorkbenchCloseDrain(){
  const settled=new Map();
  return {
    settled:key=>settled.has(key),
    async settle(consumers){
      const results=await Promise.allSettled(consumers.map(([key,run])=>{
        if(settled.has(key))return settled.get(key);
        return Promise.resolve().then(run).then(value=>{settled.set(key,value);return value;});
      }));
      const failure=results.find(row=>row.status==='rejected');if(failure)throw failure.reason;
      return {drained:true};
    },
    reset(){settled.clear();}
  };
}

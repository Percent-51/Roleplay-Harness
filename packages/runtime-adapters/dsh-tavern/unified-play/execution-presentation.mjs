/** Read actual native Stage/ImageViewer ownership in this execution document.
 * The viewer selector and close button are the fixed image-viewer.js DOM;
 * exiting invokes its original callback and confirms actual removal. */
export function createOriginalExecutionPresentation({window:host,runtime,sessionId,documentId,timeoutMs=45000}){
  const nodes=new WeakMap();let ordinal=0,revision=0,key='',disposed=false;
  const viewers=()=>[...host.document.querySelectorAll('.fork-viewer[role="dialog"]')];
  function read(){
    const stage=runtime.galActive.get();
    if(stage&&stage!==sessionId)throw new Error('DSHT_VIEW_IDENTITY');
    const current=viewers(),next=JSON.stringify([stage,...current.map(node=>{if(!nodes.has(node))nodes.set(node,++ordinal);return nodes.get(node);})]);
    if(next!==key){key=next;revision++;}
    return{active:!!stage||current.length>0,revision:`${documentId}:${revision}`};
  }
  const observer=new host.MutationObserver(()=>{if(!disposed)read();});
  observer.observe(host.document.body,{childList:true,subtree:true});
  const releaseStage=runtime.galActive.subscribe(()=>{if(!disposed)read();});read();
  async function until(check){const end=Date.now()+timeoutMs;while(!check()){
    if(Date.now()>=end)throw Object.assign(new Error('原查看器或舞台未确认关闭'),{code:'DSHT_PRESENTATION_EXIT_TIMEOUT'});
    await new Promise(resolve=>host.setTimeout(resolve,5));
  }}
  async function exit(expected){
    const before=read();if(!before.active||before.revision!==expected)throw new Error('DSHT_PRESENTATION_STALE');
    const previous=host.document.documentElement.inert;host.document.documentElement.inert=true;
    try{
      for(const node of viewers()){
        const close=node.querySelector('.fork-viewer-button[aria-label="关闭"]');
        if(!close||close.disabled)throw new Error('DSHT_PRESENTATION_NATIVE_CLOSE_UNAVAILABLE');
        close.click();await until(()=>!node.isConnected);
      }
      if(runtime.galActive.get()===sessionId){runtime.galLeave();await until(()=>!runtime.galActive.get());}
      await until(()=>!read().active);return{accepted:true};
    }finally{host.document.documentElement.inert=previous;}
  }
  return{inspect:read,exit,async closeForSave(){const state=read();if(state.active)await exit(state.revision);},
    dispose(){disposed=true;observer.disconnect();releaseStage();}};
}

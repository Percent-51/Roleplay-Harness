import { registerWorkDomPeer } from './work-dom.mjs';
const peerKey='__dshUnifiedWorkDomPeer';

/** A Story document owns its one departure even while attach/registration is pending. */
export async function mountStorySurface({window:host,root,call,identity,pollMs=200}){
  const bridge=(method,input={})=>call(`render:${method}`,{...identity,...input});
  let value,projectedValue,mount,native,ownerState='waiting',preparedCommand,prepared=false,stopped=false,handling=false,timer,stopObserved,readyJob;
  let attached=false,departed=false,abortTask,observer,release=()=>{};
  const alert=host.document.createElement('p');alert.setAttribute('role','alert');alert.hidden=true;root.before(alert);
  const report=error=>{alert.hidden=false;alert.textContent=`${error.code||'DSHT_STORY'}: ${error.message}`;};
  function abortWaiting(){
    if(!attached)return;
    return abortTask??=bridge('abortInitialization',{error:{code:'DSHT_DOCUMENT_LEFT',message:'原Story初始化文档在publication前离开'}});
  }
  const leaving=()=>{
    if(ownerState!=='waiting'||mount||prepared||stopped)return;
    departed=stopped=true;host.clearTimeout(timer);observer?.disconnect();release();
    abortWaiting()?.catch(report);
  };
  // Before either await: one event is enough; no second pagehide is required.
  host.addEventListener('pagehide',leaving,{once:true});
  const matches=()=>JSON.stringify(value)===JSON.stringify(projectedValue);
  const isReady=()=>!stopped&&!prepared&&ownerState==='open'&&matches()&&mount?.getSnapshot().ready===true;
  async function ready(){
    if(!isReady())return {ready:false};if(readyJob)return readyJob;
    const rendered=projectedValue;readyJob=bridge('ready',{value:rendered}).finally(()=>{readyJob=undefined;});return readyJob;
  }
  function notify(){
    host.parent.postMessage({type:'runtime-surface-resize',height:Math.ceil(root.getBoundingClientRect().height)},'*');
    const error=mount?.getSnapshot().error;
    if(error){report(error);bridge('fail',{error:{code:error.code||'DSHT_STORY',message:error.message}}).catch(report);}
    else ready().catch(report);
  }
  try{
    const result=await bridge('attach');
    identity={...identity,sessionId:result.sessionId,surfaceVersion:result.surfaceVersion};value=result.value;attached=true;
    if(value?.kind!=='story'||value.content?.storyProps?.sessionId!==identity.sessionId)throw new Error('DSHT_STORY_SURFACE_IDENTITY');
    if(departed){await abortWaiting();return handle();}
    release=registerWorkDomPeer({window:host,root,identity,runtime:{tavernScriptLayers:(...args)=>native?native.tavernScriptLayers(...args):[]},available:isReady});
    const peer=host[peerKey];peer.story={root,retained:()=>!stopped&&ownerState!=='retired',
      published(next,runtime,source){
        if(stopped||ownerState==='retired'||runtime!==native&&native)throw new Error('DSHT_STORY_SURFACE_RUNTIME');
        if(source?.kind!=='story'||source.content?.storyProps?.sessionId!==identity.sessionId)throw new Error('DSHT_STORY_SURFACE_IDENTITY');
        stopObserved?.();mount=next;native=runtime;projectedValue=source;value=source;ownerState='open';
        stopObserved=mount.subscribe(notify);notify();
      },
      prepared(command){stopObserved?.();stopObserved=undefined;mount=undefined;ownerState='prepared';preparedCommand=command;},
      retired(){stopObserved?.();stopObserved=undefined;mount=undefined;ownerState='retired';},
    };
    // Registration signifies an actual discoverable DOM peer, not just a slot
    // in the server manifest. The retained Execution may now resume at once.
    await bridge('registerBootstrapPeer');
    if(departed){await abortWaiting();return handle();}
  }catch(error){host.removeEventListener('pagehide',leaving);stopObserved?.();release();throw error;}
  async function wait(command,check){while(!check()){
    if(stopped)throw new Error('DSHT_STORY_SURFACE_STOPPED');
    const current=await bridge('poll');if(current.command?.id!==command.id)return false;
    await new Promise(resolve=>host.setTimeout(resolve,pollMs));
  }return true;}
  async function command(command){
    root.inert=true;prepared=true;
    if(['beforeSubmit','prepareClose','prepareRetire'].includes(command.kind))return wait(command,()=>preparedCommand?.id===command.id&&preparedCommand.kind===command.kind);
    if(['resume','resumeRetire'].includes(command.kind)){const completed=await wait(command,()=>ownerState==='open');if(completed){prepared=false;root.inert=false;}return completed;}
    if(['retire','detach'].includes(command.kind))return wait(command,()=>ownerState==='retired');
    throw new Error('DSHT_STORY_SURFACE_COMMAND');
  }
  async function poll(){
    if(stopped||handling)return;
    try{
      const next=await bridge('poll');if(!next.command&&!prepared){value=next.value;notify();}
      if(next.initializationClose && ownerState==='waiting' && !mount){
        await bridge('abortInitialization',{error:{code:'DSHT_INITIALIZATION_CLOSING',message:'玩家已请求关闭，原Story尚未publication'}});
        stopped=true;host.clearTimeout(timer);observer?.disconnect();release();return;
      }
      if(next.command){handling=true;
        try{if(!await command(next.command))return;await bridge('acknowledge',{commandId:next.command.id});
          if(['retire','detach'].includes(next.command.kind)){stopped=true;release();observer.disconnect();host.clearTimeout(timer);}
          else if(next.command.kind==='beforeSubmit'){prepared=false;root.inert=false;}
        }catch(error){report(error);await bridge('acknowledge',{commandId:next.command.id,error:{code:error.code||'DSHT_STORY_SAVE',message:error.message}});}
        finally{handling=false;}
      }
    }catch(error){report(error);try{await bridge('fail',{error:{code:error.code||'DSHT_STORY',message:error.message}});}catch{}}
    finally{if(!stopped)timer=host.setTimeout(poll,pollMs);}
  }
  observer=new host.MutationObserver(notify);observer.observe(root,{subtree:true,childList:true,characterData:true});
  timer=host.setTimeout(poll,pollMs);
  return handle();
  function handle(){return {poll,snapshot:()=>({value,ownerState,prepared,ready:!stopped&&ownerState==='open'&&!prepared&&JSON.stringify(value)===JSON.stringify(projectedValue)&&mount?.getSnapshot().ready===true,identity}),
    dispose(){host.removeEventListener('pagehide',leaving);stopped=true;host.clearTimeout(timer);observer?.disconnect();stopObserved?.();release();}};}
}

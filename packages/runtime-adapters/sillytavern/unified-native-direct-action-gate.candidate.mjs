import {ST_PLAY_MESSAGE_ID} from './unified-play.mjs';

export const ST_NATIVE_DIRECT_ACTION_REVISION='native-direct-observed-actions-r1';
const ACTION='native-direct-observed-event';
const CLICK='.mes_file_delete,.mes_file_open,.mes_img,.mes_media_enlarge,.mes_media_delete,.mes_media_list,.mes_media_gallery,.mes_img_swipe_left,.mes_img_swipe_right,.mes_img_caption';
const fail=(code,message)=>Object.assign(new Error(message),{code});

/** Local original callback gate. The supplied getPlay returns the SAME runtime
 * controller. Closures/Events stay local; the journal carries only stable IDs. */
export function createStNativeDirectActionGateCandidate({document,getContext,workEvents,renderer,getPlay,isNativeTarget,onError,
  uuid=()=>globalThis.crypto.randomUUID()}){
  for(const value of [getContext,getPlay,isNativeTarget,onError,uuid])if(typeof value!=='function')
    throw fail('ST_PLAY_BINDING_REQUIRED','Native direct work gate requires explicit local context/controller/target/error boundaries');
  if(!document?.getElementById||!workEvents?.installNativeGate||!workEvents?.executeOriginal||!renderer?.action||!renderer?.detach)
    throw fail('ST_PLAY_BINDING_REQUIRED','Native direct work gate requires the candidate original observer and renderer');
  const byEvent=new WeakMap(),active=new Map();let disposed=false,binding=null,matchesContext=null;
  function locate(event){
    if(disposed)throw fail('ST_PLAY_NATIVE_DIRECT_UNAVAILABLE','Native direct work gate has been disposed');
    if(event.type!=='click'||!event.target?.closest?.(CLICK))
      throw fail('ST_PLAY_NATIVE_DIRECT_ACTION_UNSUPPORTED','This original native event requires its own propagation or activation adapter');
    const context=getContext(),chat=document.getElementById('chat');
    let row=event.target;
    while(row&&row.parentElement!==chat)row=row.parentElement;
    const index=Number(row?.getAttribute('mesid'));
    if(!row?.classList.contains('mes')||!Number.isInteger(index)||index<0||String(index)!==row.getAttribute('mesid'))
      throw fail('ST_PLAY_RENDER_ACTION_STALE','Native direct event has no original direct message root');
    if(matchesContext&&!matchesContext(context))throw fail('ST_PLAY_NATIVE_IDENTITY','Original Group direct work context changed');
    const messageId=context.chat?.[index]?.extra?.[ST_PLAY_MESSAGE_ID],workId=matchesContext?binding?.workId:context.characters?.[context.characterId]?.avatar,sessionId=context.chatId;
    if(typeof messageId!=='string'||!messageId||typeof workId!=='string'||typeof sessionId!=='string')
      throw fail('ST_PLAY_NATIVE_IDENTITY','Native direct work event is not bound to stable original message/work/session IDs');
    return{row,workId,sessionId,messageId,type:event.type};
  }
  function matches(record,payload){return record&&payload?.eventId===record.eventId&&payload.messageId===record.messageId&&payload.type===record.type;}
  function report(promise){promise.catch(onError);return promise;}
  const gate={
    accepts:event=>!disposed&&isNativeTarget(event.target),
    capture(event,operation){
      const originalEvent=event.originalEvent??event,previous=byEvent.get(originalEvent);
      if(previous){if(!previous.sealed)previous.operations.push(operation);return previous.promise;}
      let target;try{target=locate(originalEvent);}catch(error){return report(Promise.reject(error));}
      const record={...target,event:originalEvent,eventId:uuid(),operations:[operation],sealed:false,started:false};
      const request={workId:record.workId,sessionId:record.sessionId,requestId:uuid(),actionId:ACTION,
        payload:{eventId:record.eventId,messageId:record.messageId,type:record.type}};
      active.set(record.eventId,record);byEvent.set(originalEvent,record);
      record.promise=(async()=>{
        const play=getPlay();
        if(typeof play?.playAction!=='function'||typeof play?.awaitActionSettlement!=='function')
          throw fail('ST_PLAY_BINDING_REQUIRED','Native direct gate requires the installed action settlement controller');
        await play.playAction(request);
        const snapshot=await play.awaitActionSettlement(request);
        if(snapshot.generation.error)throw Object.assign(new Error(snapshot.generation.error.message),snapshot.generation.error);
        return snapshot;
      })().finally(()=>{record.sealed=true;record.operations.length=0;active.delete(record.eventId);});
      return report(record.promise);
    },
  };
  const release=workEvents.installNativeGate(gate);
  return{
    renderer:{...renderer,
      async attach(identity,matcher){const result=await renderer.attach(identity,matcher);binding=identity;matchesContext=typeof matcher==='function'?matcher:null;return result;},
      supportsAction(input){return input.actionId===ACTION?matches(active.get(input.payload?.eventId),input.payload):renderer.supportsAction?.(input)===true;},
      async action(input){
        if(input.actionId!==ACTION)return renderer.action(input);
        const record=active.get(input.payload?.eventId);
        if(!matches(record,input.payload)||record.started)throw fail('ST_PLAY_RENDER_ACTION_STALE','Original direct callback is unavailable or has already executed');
        const current=locate(record.event);
        if(current.row!==record.row||current.workId!==record.workId||current.sessionId!==record.sessionId||current.messageId!==record.messageId)
          throw fail('ST_PLAY_NATIVE_IDENTITY','Original native message identity changed before its accepted callback');
        record.sealed=true;record.started=true;
        return workEvents.executeOriginal(record.event,record.operations);
      },
      async detach(){
        if(active.size)throw fail('ST_PLAY_BUSY','Original direct native work and its terminal save have not settled');
        return renderer.detach();
      },
    },
    whenSettled:event=>byEvent.get(event.originalEvent??event)?.promise,
    get pending(){return active.size;},
    dispose(){if(active.size)throw fail('ST_PLAY_BUSY','Cannot release original native work gate while its action is pending');release();disposed=true;},
  };
}

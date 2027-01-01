import {ST_PLAY_MESSAGE_ID} from './unified-play.mjs';

export const ST_NATIVE_CONTENT_PRESENTATION_REVISION='native-content-presentation-r1';
export const ST_NATIVE_CONTENT_HIDE_ACTION='native-content-hide';
const SHOW='native-content-show:';
const fail=(code,message)=>Object.assign(new Error(message),{code});
const same=(a,b)=>a&&b&&a.workId===b.workId&&a.sessionId===b.sessionId;
const showId=messageId=>SHOW+encodeURIComponent(messageId);

/** Decorate the same renderer before installing its one runtime/play controller.
 * Published action IDs already contain their native stable-message binding. */
export function createStNativeContentPresentationRendererCandidate({renderer,portal,getContext}){
  if(typeof getContext!=='function'||!portal?.show||!portal?.hide||!renderer?.attach||!renderer?.actions||!renderer?.action||!renderer?.detach)
    throw fail('ST_PLAY_BINDING_REQUIRED','Original renderer, portal and context are required for native content presentation');
  let binding=null,presentation=null,detachedSelection=null,matchesContext=null;
  function current(){
    const context=getContext();
    if(!(matchesContext?matchesContext(context):same(binding,{workId:context.characters?.[context.characterId]?.avatar,sessionId:context.chatId})))
      throw fail('ST_PLAY_NATIVE_IDENTITY','Native content presentation no longer matches its original work/session');
    return context;
  }
  function selected(messageId){
    const context=current(),index=context.chat.findIndex(message=>message.extra?.[ST_PLAY_MESSAGE_ID]===messageId);
    if(index<0)throw fail('ST_PLAY_RENDER_ACTION_STALE','The selected original native message is no longer present');
    return{context,index};
  }
  function options(){
    const context=current(),rows=context.chat.map(message=>message.extra?.[ST_PLAY_MESSAGE_ID]);
    const actions=[];
    if(presentation){
      const {index}=selected(presentation.messageId);
      if(typeof rows[index-1]==='string')actions.push({actionId:showId(rows[index-1]),label:'上一条原消息'});
      if(typeof rows[index+1]==='string')actions.push({actionId:showId(rows[index+1]),label:'下一条原消息'});
      actions.push({actionId:ST_NATIVE_CONTENT_HIDE_ACTION,label:'返回对话'});
    }else if(typeof rows.at(-1)==='string')actions.push({actionId:showId(rows.at(-1)),label:'查看最新原消息'});
    return actions;
  }
  return{
    ...renderer,
    async attach(identity,matcher){
      await renderer.attach(identity,matcher);
      matchesContext=typeof matcher==='function'?matcher:null;
      if(!same(binding,identity)){presentation=null;detachedSelection=null;}
      binding={workId:identity.workId,sessionId:identity.sessionId};
      if(detachedSelection){
        const restored=await portal.show({...binding,messageId:detachedSelection.messageId},matchesContext);
        if(restored?.status!=='shown'||!same(restored,binding)||restored.messageId!==detachedSelection.messageId)
          throw fail('ST_PLAY_RENDER_PORTAL_UNCONFIRMED','The original native portal did not confirm same-binding recovery');
        selected(detachedSelection.messageId);
        presentation=detachedSelection;detachedSelection=null;
      }
    },
    actions(){return[...renderer.actions(),...options()];},
    supportsAction(input){return options().some(action=>action.actionId===input.actionId)||renderer.supportsAction?.(input)===true;},
    executionPresentation(){
      if(!presentation)return null;
      selected(presentation.messageId);
      return{kind:'message',messageId:presentation.messageId,exitActionId:ST_NATIVE_CONTENT_HIDE_ACTION};
    },
    async action(input){
      if(!input.actionId?.startsWith(SHOW)&&input.actionId!==ST_NATIVE_CONTENT_HIDE_ACTION)return renderer.action(input);
      if(input.payload!==null&&input.payload!==undefined)throw fail('ST_PLAY_INVALID_INPUT','Native content view actions are already fully bound and require a null payload');
      if(!options().some(action=>action.actionId===input.actionId))throw fail('ST_PLAY_RENDER_ACTION_STALE','Read the current original content actions before selecting a message');
      if(input.actionId===ST_NATIVE_CONTENT_HIDE_ACTION){
        const hidden=await portal.hide();
        if(hidden?.status!=='hidden')throw fail('ST_PLAY_RENDER_PORTAL_UNCONFIRMED','The original native portal did not confirm hiding');
        selected(presentation.messageId);
        presentation=null;return hidden;
      }
      const messageId=decodeURIComponent(input.actionId.slice(SHOW.length));selected(messageId);
      const shown=await portal.show({...binding,messageId},matchesContext);
      if(shown?.status!=='shown'||!same(shown,binding)||shown.messageId!==messageId)
        throw fail('ST_PLAY_RENDER_PORTAL_UNCONFIRMED','The original native portal did not confirm the selected message');
      selected(messageId);presentation={messageId};detachedSelection=null;return shown;
    },
    async detach(){
      const original=await renderer.detach();
      if(original?.status!=='closed')throw fail('ST_PLAY_CLOSE_UNCONFIRMED','The original renderer did not confirm native detachment');
      try{
        if(presentation){
          const hidden=await portal.hide();
          if(hidden?.status!=='hidden')throw fail('ST_PLAY_RENDER_PORTAL_UNCONFIRMED','The original native portal did not confirm hiding during detachment');
          selected(presentation.messageId);
          detachedSelection=presentation;presentation=null;
        }
      }catch(error){
        try{await renderer.attach(binding,matchesContext);}catch(recovery){error.rendererRecoveryError={code:recovery.code,message:recovery.message};}
        throw error;
      }
      return original;
    },
  };
}

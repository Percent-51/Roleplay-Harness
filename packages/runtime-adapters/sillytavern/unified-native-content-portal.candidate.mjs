import { ST_PLAY_MESSAGE_ID } from './unified-play.mjs';

export const ST_NATIVE_CONTENT_PORTAL_REVISION='native-content-island-r2-direct-message-roots';

const owners=new WeakMap();
const fail=(code,message)=>Object.assign(new Error(message),{code});

/** Explicit, uninstalled native content island inside the dedicated ST realm.
 * Original nodes/frames/handlers remain the owners. Never serialize HTML or
 * assign iframe.src, and never reparent a React-owned outer execution frame. */
export function createSt119NativeContentPortalCandidate({window,document,getContext}){
  if(!window||window.document!==document||typeof getContext!=='function')
    throw fail('ST_PLAY_BINDING_REQUIRED','Native content portal requires its original execution window/document/context');
  if(owners.has(document))throw fail('ST_PLAY_BUSY','The original ST execution document already has a native content portal owner');
  const dependencies=document.getElementById('world-runtime-execution-dependencies');
  const root=document.getElementById('sheld'),chat=document.getElementById('chat');
  if(!dependencies||!root||root.parentElement!==dependencies||!chat||!root.contains(chat)||!dependencies.hidden||!dependencies.hasAttribute('inert'))
    throw fail('ST_UNIFIED_DOCUMENT_DEPENDENCY','Native content portal requires the dedicated hidden/inert dependency root and original sheld/chat');
  if(typeof root.moveBefore!=='function'||typeof document.body.moveBefore!=='function')
    throw fail('ST_PLAY_RENDER_PORTAL_UNAVAILABLE','This browser lacks state-preserving moveBefore; moving active native frames by appendChild would reset them');
  const originalParent=root.parentElement,originalNext=root.nextSibling;
  let stage=null,selectionStyle=null,active=null,disposed=false,matchesContext=null;
  function bound(input,matcher=matchesContext){
    if(disposed)throw fail('ST_PLAY_RENDER_PORTAL_UNAVAILABLE','Native content portal has been disposed');
    const context=getContext();
    if(!input||!(matcher?matcher(context):context.characters?.[context.characterId]?.avatar===input.workId&&context.chatId===input.sessionId))
      throw fail('ST_PLAY_IDENTITY','Native content portal does not match the original work/session');
    return context;
  }
  function intact(){
    if(!root.isConnected||root.ownerDocument!==document||chat.ownerDocument!==document||!root.contains(chat)||
      (root.parentElement!==originalParent&&root.parentElement!==stage))
      throw fail('ST_PLAY_RENDER_PORTAL_CHANGED','Original native content root changed ownership; it cannot be moved by this portal');
  }
  const portal={
    show(input,matcher=null){
      const context=bound(input,matcher);intact();
      matchesContext=matcher;
      const index=context.chat.findIndex(message=>message.extra?.[ST_PLAY_MESSAGE_ID]===input.messageId);
      if(index<0)throw fail('ST_PLAY_RENDER_MESSAGE','Native content portal requires an existing original stable message ID');
      const rows=Array.from(chat.children).filter(row=>row.classList.contains('mes'));
      const selected=rows.filter(row=>row.getAttribute('mesid')===String(index));
      if(selected.length!==1)throw fail('ST_PLAY_RENDER_NATIVE_DOM_PENDING','Original native message node is unavailable or ambiguous');
      if(selected[0].hidden)
        throw fail('ST_PLAY_RENDER_PORTAL_UNAVAILABLE','The original native message is hidden; the portal cannot override native visibility');
      if(!stage){
        stage=document.createElement('section');stage.id='world-runtime-native-content-stage';stage.hidden=true;
        selectionStyle=document.createElement('style');stage.append(selectionStyle);document.body.append(stage);
      }
      // Only our own view stylesheet changes. Native hidden/style attributes
      // and later native-script updates remain untouched, including on hide.
      selectionStyle.textContent=`body > :not(#world-runtime-native-content-stage){display:none!important}\n#world-runtime-native-content-stage #sheld > :not(#chat){display:none!important}\n#world-runtime-native-content-stage #chat > .mes[mesid]:not([mesid="${index}"]){display:none!important}`;
      if(root.parentElement!==stage)stage.moveBefore(root,null);
      active={workId:input.workId,sessionId:input.sessionId,messageId:input.messageId};stage.hidden=false;
      return {status:'shown',...active};
    },
    hide(){
      if(disposed)throw fail('ST_PLAY_RENDER_PORTAL_UNAVAILABLE','Native content portal has been disposed');
      if(!active)return {status:'hidden'};
      // Hide first if native identity drifted; never expose another session or
      // restore its message attributes under a stale binding.
      stage.hidden=true;bound(active);intact();
      if(originalNext&&originalNext.parentElement!==originalParent)
        throw fail('ST_PLAY_RENDER_PORTAL_CHANGED','Original native content insertion anchor changed; explicit recovery is required');
      originalParent.moveBefore(root,originalNext);selectionStyle.textContent='';active=null;return {status:'hidden'};
    },
    dispose(){
      if(disposed)return {status:'disposed'};
      portal.hide();stage?.remove();owners.delete(document);disposed=true;return {status:'disposed'};
    },
    get element(){return stage;},
  };
  owners.set(document,portal);return portal;
}

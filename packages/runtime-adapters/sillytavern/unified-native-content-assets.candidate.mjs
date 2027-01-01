export const ST_NATIVE_CONTENT_ASSET_REVISION='native-content-local-icons-r1';
const CONTROL='.mes_file_open,.mes_file_delete,.mes_media_enlarge,.mes_media_delete,.mes_media_list,.mes_media_gallery,.mes_img_swipe_left,.mes_img_swipe_right,.mes_img_caption';
const fail=(code,message)=>Object.assign(new Error(message),{code});

/** Only retained local icon resources. No stock client layout or remote CSS. */
export async function loadStNativeContentIconAssets({document,stage}){
  const style=document.createElement('style');
  style.textContent=`#world-runtime-native-content-stage :is(${CONTROL}){box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-inline-size:32px;min-block-size:32px;padding:6px;line-height:1;cursor:pointer}
#world-runtime-native-content-stage :is(${CONTROL}):focus-visible{outline:2px solid currentColor;outline-offset:2px}`;
  stage.append(style);
  await Promise.all(['/css/fontawesome.min.css','/css/solid.min.css'].map(href=>new Promise((resolve,reject)=>{
    const link=document.createElement('link');link.rel='stylesheet';link.href=href;
    link.onload=resolve;link.onerror=()=>reject(fail('ST_PLAY_RENDER_NATIVE_ICON_ASSET','Required retained native icon CSS failed: '+href));stage.append(link);
  })));
  if(!document.fonts?.load)throw fail('ST_PLAY_RENDER_NATIVE_ICON_ASSET','This document cannot load its retained native icon font');
  const faces=await document.fonts.load('900 20px "Font Awesome 6 Free"');
  if(!faces.length)throw fail('ST_PLAY_RENDER_NATIVE_ICON_ASSET','Retained Font Awesome 6 Free face is unavailable');
}

/** Decorate the SAME r2 portal. Original nodes/attributes are not edited. */
export function withStNativeContentIconAssetsCandidate({portal,document,loadAssets=loadStNativeContentIconAssets}){
  if(!portal?.show||!portal?.hide||!portal?.dispose||!document||typeof loadAssets!=='function')
    throw fail('ST_PLAY_BINDING_REQUIRED','Native content assets require the original local portal and resource boundary');
  let installation=null,loading=false;
  return{
    async show(input,matcher){
      if(loading)throw fail('ST_PLAY_BUSY','Original native icon resources are still loading');
      const shown=portal.show(input,matcher);loading=true;
      try{installation??=Promise.resolve().then(()=>loadAssets({document,stage:portal.element}));await installation;return shown;}
      catch(error){try{portal.hide();}catch(recovery){error.portalRecoveryError={code:recovery.code,message:recovery.message};}throw error;}
      finally{loading=false;}
    },
    hide(){if(loading)throw fail('ST_PLAY_BUSY','Wait for original native icon resource loading before hiding its portal');return portal.hide();},
    dispose(){if(loading)throw fail('ST_PLAY_BUSY','Wait for original native icon resource loading before disposing its portal');return portal.dispose();},
    get element(){return portal.element;},
  };
}

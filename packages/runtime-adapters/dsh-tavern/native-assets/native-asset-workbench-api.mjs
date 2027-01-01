import {createNativeApi} from '../native-api.mjs';
/** Original announced child authentication. No credential export or public
 * renderer URL selection; parent composes this native service at one endpoint. */
export function createNativeAssetWorkbenchApi({service,request=fetch}){
 const api=createNativeApi({service,request:(url,options)=>{const target=new URL(url);if(target.pathname==='/api/roleplay-harness-native')target.pathname='/api/roleplay-harness-play/assets';return request(target,options);}});
 return {async open(input={}){const value=await api.bridge({action:'open',input});if(value.inPlay)return value;const url=new URL(service.webUrl);url.pathname=value.url;url.hash='';return {...value,url:url.href};},close:({id})=>api.bridge({action:'close',id})};
}

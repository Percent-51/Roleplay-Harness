import {createNativeApi} from '../native-api.mjs';
import {validateWorkshopHistoryTarget,WORKSHOP_HISTORY_SHELL_ENDPOINT} from './workshop-history-navigation-browser.mjs';

export const WORKSHOP_HISTORY_CHILD_ENDPOINT='/api/roleplay-harness-play/history-director';
export {WORKSHOP_HISTORY_SHELL_ENDPOINT};
const fail=(code,message,statusCode)=>Object.assign(new Error(message),{code,...(statusCode===undefined?{}:{statusCode})});
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key));
function envelope(value){
  if(!exact(value,['action','input'])||value.action!=='open')throw fail('DSHT_DIRECTOR_NAVIGATION_INPUT','历史演出导航只接受明确打开动作');
  return validateWorkshopHistoryTarget(value.input);
}
function send(response,status,value){response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});response.end(JSON.stringify(value));}

async function readAuthenticated(request,connection,path,{native=false}={}){
  const denied=await connection.requestRejection(request);
  if(denied!==undefined)throw fail(denied===401?'AUTH_REQUIRED':'ORIGIN_FORBIDDEN','请使用本实例的认证入口',denied===401?401:403);
  const url=new URL(request.url,'http://navigation.invalid');
  if(url.pathname!==path||url.search||url.hash)throw fail('NOT_FOUND','历史演出导航入口不存在',404);
  if(request.method!=='POST')throw fail('METHOD_NOT_ALLOWED','历史演出导航需要 POST',405);
  const headers=request.headers??{},origin=headers.origin,site=headers['sec-fetch-site'];
  if(!headers.host||(site&&site!=='same-origin'&&site!=='none'))throw fail('ORIGIN_FORBIDDEN','请求来源不受信任',403);
  if(origin!==undefined){
    let same=native&&origin==='dsh-app://app';
    try{same ||= origin!=='null'&&new URL(origin).origin===new URL(`${request.socket?.encrypted?'https':'http'}://${headers.host}`).origin;}catch{}
    if(!same)throw fail('ORIGIN_FORBIDDEN','请求来源不受信任',403);
  }
  if(!/^application\/json(?:\s*;|$)/i.test(headers['content-type']??''))throw fail('UNSUPPORTED_MEDIA_TYPE','历史演出导航需要 JSON',415);
  const chunks=[];let size=0;
  for await(const chunk of typeof request.iterator==='function'?request.iterator({destroyOnReturn:false}):request){const bytes=Buffer.from(chunk);size+=bytes.length;if(size>16384){request.resume?.();throw fail('REQUEST_TOO_LARGE','历史演出导航超过16KiB',413);}chunks.push(bytes);}
  try{return envelope(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch(error){if(error.code)throw error;throw fail('DSHT_DIRECTOR_NAVIGATION_INPUT','历史演出导航格式无效',400);}
}
function guarded(operation,report){return async(request,response)=>{try{send(response,200,{ok:true,value:await operation(request)});}catch(error){try{report?.(error);}catch{}send(response,error.statusCode??(error.code==='DSHT_CLOSING'?409:400),{ok:false,error:{code:error.code??'DSHT_DIRECTOR_NAVIGATION',message:error.message??'历史演出面板未打开'}});}};}

/** Child resolves the original issued ticket itself. Navigation awaits the
 * execution document's original command ACK; it never issues a new document,
 * creates an action, generates text or substitutes a director close owner. */
export function createWorkshopHistoryChildHandler({connection,render,historicalDirector,report}={}){
  if(typeof connection?.requestRejection!=='function'||typeof historicalDirector!=='function'||typeof render?.findIdentity!=='function'||typeof render?.openHistoryDirector!=='function')throw new TypeError('Original child render and director constructor required');
  return guarded(async request=>{
    const target=await readAuthenticated(request,connection,WORKSHOP_HISTORY_CHILD_ENDPOINT,{native:true});
    if(!historicalDirector())throw fail('DSHT_DIRECTOR_CAPABILITY_MISSING','本实例未供应历史导演动作');
    const ticket=render.findIdentity(target)?.ticket;
    if(!ticket)throw fail('DSHT_DIRECTOR_DOCUMENT_STALE','请先从同作品存档进入游玩，再打开历史演出');
    await render.openHistoryDirector({ticket});
    return {inPlay:true,...target};
  },report);
}

/** Optional adjacency to the existing assets owner, not a new owner/ledger. */
export function installWorkshopHistoryChildNavigation(ctx,{assetWorkbench,historicalDirector,render}={}){
  if(!assetWorkbench||typeof historicalDirector!=='function')return null;
  const handler=createWorkshopHistoryChildHandler({connection:ctx.get('connection'),render,historicalDirector,report:error=>ctx.logger?.error?.(error)});
  return ctx.effect(()=>ctx.get('webServer').register({kind:'exact',path:WORKSHOP_HISTORY_CHILD_ENDPOINT,handler}));
}

export function createWorkshopHistoryNativeNavigationApi({service,request=fetch}={}){
  const api=createNativeApi({service,request:(url,options)=>{const target=new URL(url);if(target.pathname==='/api/roleplay-harness-native')target.pathname=WORKSHOP_HISTORY_CHILD_ENDPOINT;return request(target,options);}});
  return Object.freeze({open:input=>api.bridge({action:'open',input:validateWorkshopHistoryTarget(input)})});
}

/** Same original capability.accept owns authentication, body reading, child
 * request and the complete ACK Promise. Its existing retire drains this tail. */
export function createWorkshopHistoryShellHandler({capability,connection,report}={}){
  if(capability?.contract!=='native-asset-shell-capability@1'||typeof capability.accept!=='function'||typeof capability.openHistoryDirector!=='function'||typeof connection?.requestRejection!=='function')throw new TypeError('Original native asset capability and authenticated connection required');
  return guarded(request=>capability.accept(async token=>capability.openHistoryDirector(await readAuthenticated(request,connection,WORKSHOP_HISTORY_SHELL_ENDPOINT),token)),report);
}

export function installWorkshopHistoryShellNavigation(ctx,report=()=>{},{enabled=false}={}){
  if(enabled!==true)return null;
  return ctx.inject(['multiRuntimeAdapters'],adapterScope=>{
    const rows=adapterScope.get('multiRuntimeAdapters'),capability=Array.isArray(rows)?rows.find(row=>row.runtimeId==='dsh-tavern')?.nativeAssetWorkbench:undefined;
    if(capability===undefined||typeof capability.openHistoryDirector!=='function')return;
    adapterScope.inject(['webServer','connection'],scope=>{
      scope.effect(()=>{const unregister=scope.get('webServer').register({kind:'exact',path:WORKSHOP_HISTORY_SHELL_ENDPOINT,handler:createWorkshopHistoryShellHandler({capability,connection:scope.get('connection'),report})});return async()=>{await capability.retire();await unregister();};});
      scope.on('webserver/index-inject',table=>table.push({kind:'global',name:'__RPH_WORKSHOP_HISTORY_DIRECTOR__',value:{enabled:true,endpoint:WORKSHOP_HISTORY_SHELL_ENDPOINT}}));
    });
  });
}

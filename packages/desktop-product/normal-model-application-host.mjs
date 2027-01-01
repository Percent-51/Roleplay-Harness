import { createNormalModelApplicationHttp } from './normal-model-application-http.mjs';
import { MODEL_DEFAULT_ENDPOINT, MODEL_DEFAULT_BOOTSTRAP } from './normal-model-application-wire.mjs';
/** Original webServer/connection registration; normal lifetime explicitly awaits retire. */
export function installNormalModelApplicationHost(ctx,config={},onDiagnostic=()=>{}) {
  if(config.enabled!==true)return null;
  if(!config.owner || typeof config.assertAuthorized!=='function' || typeof config.instanceId!=='string'||!config.instanceId)throw new TypeError('MODEL_DEFAULT_REAL_BINDING_REQUIRED');
  let installed,subscription,retirement;
  const consumer={status:()=>installed?.http.status()??{lifecycle:'waiting',pending:0},
    retire(){if(retirement)return retirement;retirement=(async()=>{
      if(installed){await installed.http.retire();await installed.removeBootstrap();await installed.removeRoute();installed=undefined;}
      if(subscription){await subscription.dispose();subscription=undefined;}
    })().finally(()=>{retirement=undefined;});return retirement;}};
  subscription=ctx.inject(['webServer','connection'],scope=>{
    if(installed)throw new Error('MODEL_DEFAULT_HOST_REBIND_REQUIRES_RETIRE');
    const http=createNormalModelApplicationHttp({owner:config.owner,instanceId:config.instanceId,assertAuthorized:config.assertAuthorized,
      connection:scope.get('connection'),onDiagnostic,...(config.maxBodyBytes===undefined?{}:{maxBodyBytes:config.maxBodyBytes})});
    const removeRoute=scope.get('webServer').register({kind:'exact',path:MODEL_DEFAULT_ENDPOINT,handler:http.handler});
    const removeBootstrap=scope.on('webserver/index-inject',table=>{if(http.status().lifecycle==='active')table.push({kind:'global',name:MODEL_DEFAULT_BOOTSTRAP,
      value:{endpoint:MODEL_DEFAULT_ENDPOINT,instanceId:config.instanceId}});});
    if(typeof removeRoute!=='function'||typeof removeBootstrap!=='function')throw new TypeError('MODEL_DEFAULT_REGISTRATION_DISPOSER_REQUIRED');
    installed={http,removeRoute,removeBootstrap};
    scope.effect(()=>()=>installed?consumer.retire():undefined);
  });
  return consumer;
}

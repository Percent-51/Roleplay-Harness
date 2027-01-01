import {ManagedService} from './managed-service.mjs';
import {createSt119GroupCatalog} from './unified-group-catalog.mjs';
import {createSt119GroupProxyGuard} from './unified-group-proxy-guard.mjs';
import {stFixedExecutionRuntimeConfig} from './fixed-execution-config.mjs';
import {readStFixedExecutionSource} from './fixed-execution-source-reader.mjs';
const PREFIX='/__managed/unified-execution/';
const fail=(code,message)=>Object.assign(new Error(message),{code});
const escape=text=>text.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
function responseProbe(){return {status:200,headers:{},body:'',setHeader(key,value){this.headers[key]=value;},writeHead(status,headers={}){this.status=status;Object.assign(this.headers,headers);return this;},end(body=''){this.body+=body;return this;}};}
async function authorizeConfig(options,request,response,url){
  const authRequest=Object.create(request);Object.defineProperty(authRequest,'method',{value:'GET'});
  if(!await options.beforeProxy(authRequest,response,new URL('/api/chats/get',url)))return false;
  const probe=responseProbe();
  await options.onBridge(authRequest,probe,new URL('/__managed/command',url));
  if(probe.status!==200){response.writeHead(probe.status,probe.headers);response.end(probe.body);return false;}
  return true;
}
/** Read-only constructor; resource read errors are never replaced by legacy projections. */
export async function createStFixedExecutionServiceFactory(options){
  if(options.desktopParentOrigin!==undefined&&options.desktopParentOrigin!=='dsh-app://app')throw new TypeError('Invalid managed ST desktop parent origin');
  if(options.groupExecution?.enabled===true&&options.groupMemory?.enabled===true)throw fail('ST_PLAY_MEMORY_UNINSTALLED','ST group execution has no optional-memory composition');
  const {profile,manifest,resources}=await readStFixedExecutionSource(options);
  const runtimeConfig=stFixedExecutionRuntimeConfig(options);
  const makeService=options.serviceFactory??(nativeOptions=>new ManagedService(nativeOptions));
  const groupResume=profile.groupExecution?{createCatalog:createSt119GroupCatalog,createProxyGuard:createSt119GroupProxyGuard}:undefined;
  const executionServiceFactory=nativeOptions=>{
    for(const name of ['onViewRequest','onBridge','beforeProxy'])if(typeof nativeOptions[name]!=='function')throw fail('ST_UNIFIED_DOCUMENT_DEPENDENCY','Original ST authorization callback is required: '+name);
    if(profile.groupExecution&&typeof nativeOptions.getManagedGroupViewLease!=='function')throw fail('ST_PLAY_BINDING_REQUIRED','Original verified group view lease is required for ST group execution');
    let unifiedDocument=false,unifiedCharacterDocument=false,selectedLease;
    const send=(response,item,body=item.body)=>{
      const headers={...item.headers};
      if(options.desktopParentOrigin){
        const key=Object.keys(headers).find(key=>key.toLowerCase()==='content-security-policy');
        if(key)headers[key]=headers[key].replace(/frame-ancestors[^;]*/i,"frame-ancestors 'self' http://127.0.0.1:* http://localhost:* "+options.desktopParentOrigin);
      }
      response.writeHead(item.status,headers);response.end(body);
    };
    const eligible=(item,request,url)=>request.method==='GET'&&(!item.noQuery||!url.search)&&
      (item.scope==='asset'||item.scope==='managed'||item.scope==='unified'&&unifiedDocument||
       item.scope==='character'&&unifiedCharacterDocument||item.scope==='group'&&selectedLease&&selectedLease===nativeOptions.getManagedGroupViewLease());
    return makeService({...nativeOptions,
      onViewRequest(request,response,url){
        if(!nativeOptions.onViewRequest(request,response,url))return false;
        unifiedDocument=url.searchParams.get('unifiedExecution')==='1';
        unifiedCharacterDocument=url.searchParams.has('managed')&&!url.searchParams.has('manager')&&unifiedDocument;
        selectedLease=profile.groupExecution&&unifiedDocument?nativeOptions.getManagedGroupViewLease():undefined;
        if(!unifiedDocument)return true;
        const html=resources.get('/');
        send(response,html,html.body.toString('utf8').replace('<base href="/">','<base href="'+escape(url.pathname+url.search)+'">'));
        return false;
      },
      async beforeProxy(request,response,url){
        if(!await nativeOptions.beforeProxy(request,response,url))return false;
        const item=resources.get(url.pathname);
        if(item&&item.scope!=='view'&&item.scope!=='managed'&&eligible(item,request,url)){send(response,item);return false;}
        return true;
      },
      async onBridge(request,response,url){
        if(url.pathname===PREFIX+'runtime-config.json'&&request.method==='GET'&&!url.search){
          if(!await authorizeConfig(nativeOptions,request,response,url))return;
          response.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
          response.end(JSON.stringify(runtimeConfig));return;
        }
        const item=resources.get(url.pathname);
        if(item&&item.scope==='managed'&&eligible(item,request,url)){send(response,item);return;}
        return nativeOptions.onBridge(request,response,url);
      },
      ...(profile.helperEventStop&&{async inspectNativeProxy(request,url){
        const plan=await nativeOptions.inspectNativeProxy?.(request,url);
        if(plan?.deny||request.method!=='GET'||url.pathname!=='/api/extensions/discover'||url.search)return plan;
        return {...plan,transformNativeResponse(result){
          const original=plan?.transformNativeResponse?.(result)??result;
          if(original.statusCode!==200)return original;
          try{
            const entries=JSON.parse(original.body.toString('utf8'));
            if(!Array.isArray(entries))throw new TypeError('ST native extension discovery did not return an array');
            if(!entries.some(entry=>entry?.name==='third-party/JS-Slash-Runner'))entries.push({type:'local',name:'third-party/JS-Slash-Runner'});
            return {...original,headers:{...original.headers,'cache-control':'no-store'},body:Buffer.from(JSON.stringify(entries))};
          }catch(error){return {statusCode:502,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'},body:Buffer.from(JSON.stringify({error:{code:'ST_HELPER_DISCOVERY_INVALID',message:error.message}}))};}
        }};
      }}),
    });
  };
  return {executionServiceFactory,groupResume,manifest};
}

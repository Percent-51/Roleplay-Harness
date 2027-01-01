// SPDX-License-Identifier: AGPL-3.0
// Shared route capture for the existing fixed build and the public edition.
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {stFixedExecutionRuntimeConfig} from '../fixed-execution-config.mjs';
const PREFIX='/__managed/unified-execution/';
const fail=message=>Object.assign(new Error(message),{code:'ST_FIXED_EXECUTION_SOURCE_DRIFT'});
const runtimeNames=['boot','document','native-bridge','runtime-bootstrap','unified-browser-runtime','unified-play','unified-native-binding','unified-save-verifier','unified-rpc','unified-work-renderer','message-identity','group-product-cumulative-identity','helper-write-settlement','unified-native-content-portal','unified-native-content-assets','unified-native-direct-action-gate','unified-native-content-presentation','unified-message-actions','unified-native-fork'];
export const stockNames=['index.html','script.js','scripts/chats.js','scripts/reasoning.js','scripts/openai.js','scripts/slash-commands.js','scripts/bookmarks.js'];
function responseCapture(){return {status:200,headers:{},chunks:[],ended:false,setHeader(key,value){this.headers[key]=value;},writeHead(status,headers={}){this.status=status;Object.assign(this.headers,headers);return this;},end(body=''){this.ended=true;this.chunks.push(Buffer.isBuffer(body)?body:Buffer.from(body));return this;}};}
const profileOptions=profile=>Object.fromEntries(Object.entries(profile).map(([key,enabled])=>[key,{enabled,...(key==='helperMessageOwner'?{approvedWorkIds:[]}: {})}]));
function replaceExactly(source,before,after,label){if(source.split(before).length!==2)throw fail('Fixed ST configuration anchor drift: '+label);return source.replace(before,after);}
function injectRuntimeConfiguration(resources,options){
  const helper=stFixedExecutionRuntimeConfig(options).helperIntegration;
  const boot=resources.get(PREFIX+'boot.mjs');
  let source=replaceExactly(boot.body.toString('utf8'),'\ntry {\n',`
try {
    const { loadStFixedExecutionRuntimeConfig } = await import('${PREFIX}fixed-execution-browser-initializer.mjs');
    const fixedRuntimeConfig = await loadStFixedExecutionRuntimeConfig();`,'boot initialization');
  if(helper)source=replaceExactly(source,`configureStHelperIntegration(${JSON.stringify(helper)});`,'configureStHelperIntegration(fixedRuntimeConfig.helperIntegration);','boot Helper configuration');
  boot.body=Buffer.from(source);
  if(helper){
    const bootstrap=resources.get(PREFIX+'runtime-bootstrap.mjs');
    source=replaceExactly(bootstrap.body.toString('utf8'),',helperIntegration:'+JSON.stringify(helper),',helperIntegration:fixedRuntimeConfig.helperIntegration','runtime Helper configuration');
    bootstrap.body=Buffer.from(`import {loadStFixedExecutionRuntimeConfig} from '${PREFIX}fixed-execution-browser-initializer.mjs';
const fixedRuntimeConfig=await loadStFixedExecutionRuntimeConfig();
`+source);
  }
}
export function importLiterals(ast,strict=false){
  const values=[];
  const visit=node=>{
    if(!node||typeof node!=='object')return;
    if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type)&&node.source?.value)values.push(node.source.value);
    if(strict && node.type==='ImportExpression' && (node.source?.type!=='Literal'||typeof node.source.value!=='string'))throw fail('Nonliteral managed import');
    if(node.type==='ImportExpression'&&node.source?.type==='Literal'&&typeof node.source.value==='string')values.push(node.source.value);
    for(const [key,value]of Object.entries(node)){if(key==='start'||key==='end')continue;if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);}
  };visit(ast);return values;
}
export async function captureBaseRoutes(distributionRoot,profile,createStUnifiedNativeContentExecutionFactoryCandidate){
  const options={...profileOptions(profile),distributionRoot,nativeContent:{enabled:true},unifiedPlayEnabled:true};
  let callbacks;
  const assembly=await createStUnifiedNativeContentExecutionFactoryCandidate({...options,serviceFactory:supplied=>{callbacks=supplied;return {state:'unstarted'};}});
  const lease={buildTimeLease:true};
  assembly.executionServiceFactory({onViewRequest:()=>true,beforeProxy:async()=>true,onBridge:()=>{},getManagedGroupViewLease:()=>lease});
  if(!callbacks)throw fail('ST fixed source factory did not reach its no-start service sink');
  const resources=new Map();
  const capture=async(url,scope,noQuery=false,method='GET')=>{
    const response=responseCapture();const request={method,headers:{}};const parsed=new URL(url,'http://127.0.0.1');
    if(scope==='view')callbacks.onViewRequest(request,response,parsed);
    else if(scope==='managed')await callbacks.onBridge(request,response,parsed);
    else await callbacks.beforeProxy(request,response,parsed);
    if(!response.ended||response.status!==200)throw fail('ST fixed source route was not supplied: '+url);
    const key=scope==='view'?'/':parsed.pathname;
    resources.set(key,{url:key,scope,noQuery,status:response.status,headers:response.headers,body:Buffer.concat(response.chunks)});
  };
  await capture('/?managed=fixed-build&unifiedExecution=1','view');
  const html=resources.get('/');html.body=Buffer.from(replaceExactly(html.body.toString('utf8'),'<base href="/?managed=fixed-build&amp;unifiedExecution=1">','<base href="/">','native query base'));
  for(const name of runtimeNames)await capture(PREFIX+name+'.mjs','managed');
  await capture(PREFIX+'work.html','managed');
  for(const name of stockNames.filter(name=>!['index.html','scripts/bookmarks.js'].includes(name)))await capture('/'+name,'unified');
  // Bookmarks stays byte-identical stock. The native service serves this same
  // module; include its bytes in the fixed inventory rather than project it.
  resources.set('/scripts/bookmarks.js',{url:'/scripts/bookmarks.js',scope:'unified',noQuery:false,status:200,
    headers:resources.get('/script.js').headers,body:await readFile(path.join(distributionRoot,'public/scripts/bookmarks.js'))});
  if(profile.caption)await capture('/scripts/extensions/caption/index.js','unified');
  if(profile.quickReply){
    for(const name of ['unified-native-quick-reply-player','unified-native-quick-reply'])await capture(PREFIX+name+'.mjs','managed');
    for(const name of ['scripts/extensions/quick-reply/src/QuickReplySet.js','scripts/extensions/quick-reply/index.js'])await capture('/'+name,'character',true);
  }
  if(profile.groupExecution)for(const name of ['scripts/group-chats.js','scripts/RossAscends-mods.js'])await capture('/'+name,'group');
  return {resources,capture,options};
}

export async function finalizeRoutes({resources,options,distributionRoot,adapterRoot,checkImport}){
  const captured=new Map([...resources].map(([url,item])=>[url,{...item,body:Buffer.from(item.body)}]));
  injectRuntimeConfiguration(resources,options);
  resources.set(PREFIX+'fixed-execution-browser-initializer.mjs',{url:PREFIX+'fixed-execution-browser-initializer.mjs',scope:'managed',noQuery:false,status:200,headers:resources.get(PREFIX+'boot.mjs').headers,body:await readFile(path.join(adapterRoot,'fixed-execution-browser-initializer.mjs'))});
  const {parse}=createRequire(path.join(distributionRoot,'package.json'))('acorn');
  const importClosure=[];
  for(const item of resources.values())if(item.url.startsWith(PREFIX)&&item.url.endsWith('.mjs')){
    for(const specifier of importLiterals(parse(item.body.toString('utf8'),{ecmaVersion:'latest',sourceType:'module'}),!!checkImport)){
      if(!checkImport&&!specifier.startsWith('.')&&!specifier.startsWith('/'))continue;
      const resolved=new URL(specifier,new URL(item.url,'http://127.0.0.1')).pathname;
      checkImport?.({from:item.url,specifier,resolved});
      if(!resources.has(resolved)){
        if(resolved.startsWith(PREFIX))throw fail('Fixed ST managed import is missing: '+item.url+' -> '+specifier);
        await readFile(path.join(distributionRoot,'public',resolved.slice(1)));
      }
      importClosure.push({from:item.url,specifier,resolved});
    }
  }
  return {captured,importClosure,parse};
}

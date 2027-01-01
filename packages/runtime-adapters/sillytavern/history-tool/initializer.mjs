import {createHistoryFixedClient} from './fixed-client.mjs';
import {installStHistoryTool} from './browser.mjs';
import {fail} from './budget.mjs';
/** Built into an explicitly selected fixed tree, never config inference or runtime source mutation. */
export function initializeHistoryTool({ToolManager,managed,getContext,fetchImpl=globalThis.fetch}={}){
  if(!managed?.id||!managed.token||!managed.ready?.then||typeof getContext!=='function')throw fail('ST_HISTORY_INITIALIZER','原已附着document/ready/context须完整');
  let accepted=null;
  const assertDocument=()=>{if(globalThis.window?.__managedDocument&&globalThis.window.__managedDocument!==managed)throw fail('ST_HISTORY_DOCUMENT','原document已换代');};
  const request=async(method,body)=>{await managed.ready;assertDocument();const response=await fetchImpl('/__managed/unified-memory/'+method,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-Managed-Token':managed.token,'X-Managed-Document':managed.id},body:JSON.stringify(body)});const result=await response.json();if(!response.ok||result?.ok!==true)throw Object.assign(new Error(result?.error?.message??'ST history prepare HTTP '+response.status),{code:result?.error?.code??'ST_HISTORY_HTTP',remote:true});assertDocument();return result.value;};
  const client=createHistoryFixedClient({request,assertDocument,readAccepted:()=>accepted});
  const tool=installStHistoryTool({ToolManager,client});
  return Object.freeze({...tool,async withOperation(value,task){if(accepted)throw fail('ST_HISTORY_BUSY','同doc只一accepted');accepted=value;try{return await tool.withOperation(value,task);}finally{accepted=null;}}});
}
export function projectHistoryBootstrap(source){
  const anchor='runtime=installStUnifiedBrowserRuntime({st,getContext,',before='let runtime;';if(source.split(anchor).length!==2||source.split(before).length!==2)throw fail('ST_HISTORY_BOOTSTRAP_DRIFT','原bootstrap唯一锚漂移');
  return `import { ToolManager } from '/scripts/tool-calling.js';\nimport { initializeHistoryTool } from '/scripts/history-tool/initializer.mjs';\n`+source.replace(before,`const historyTool=initializeHistoryTool({ToolManager,managed:window.__managedDocument,getContext});\n${before}`).replace(anchor,anchor+'historyTool,');
}

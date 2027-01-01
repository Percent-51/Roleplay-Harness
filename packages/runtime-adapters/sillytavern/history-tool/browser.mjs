import {TOOL_NAME,TOOL_DEFINITION,parameters,fail,emptyResult} from './budget.mjs';
let installed=null;
/** The caller supplies a private same-child facade, never a JSON bootstrap capability. */
export function installStHistoryTool({ToolManager,client}={}){
  if(installed)throw fail('ST_HISTORY_INSTALLED','本document已安装');
  if(!ToolManager||!client||['beginOperation','prepare','eligible','dispatch','invoke','finish','protect','beginRetire','flush','retire'].some(name=>typeof client[name]!=='function'))throw fail('ST_HISTORY_CLIENT','须真实samechild facade');
  if(ToolManager.tools.some(tool=>tool.toFunctionOpenAI().function.name===TOOL_NAME))throw fail('ST_HISTORY_COLLISION','不覆盖已有同名tool');
  let current=null,invocation=null,closing=false,suspended=0;
  const responses=new WeakMap(),pending=new Set(),failures=[];
  const track=task=>{const promise=Promise.resolve().then(task);pending.add(promise);promise.then(()=>pending.delete(promise),error=>{failures.push(error);pending.delete(promise);});return promise;};
  const checked=()=>{if(!current||closing)throw fail('ST_HISTORY_OPERATION','无本笔原行动或已退休');current.signal.throwIfAborted();return current;};
  const drain=async()=>{while(pending.size)await Promise.allSettled([...pending]);await client.flush();if(failures.length)throw failures.shift();};
  ToolManager.registerFunctionTool({name:TOOL_NAME,displayName:'已保存历史',description:TOOL_DEFINITION.function.description,parameters:TOOL_DEFINITION.function.parameters,stealth:false,
    shouldRegister:()=>!suspended&&!closing&&!!current?.eligible&&!current.signal.aborted,
    action:async args=>{try{if(!invocation||invocation.operation!==checked())throw fail('ST_HISTORY_ENVELOPE','直接slash没有实际response资格');
      return await client.invoke(invocation.prepared,invocation.response,invocation.call,parameters(args),invocation.wireForResult);
    }catch(error){throw client.protect(error);}}});
  const definition=ToolManager.tools.find(tool=>tool.toFunctionOpenAI().function.name===TOOL_NAME);
  installed=Object.freeze({
    async withOperation(accepted,task){if(current||closing)throw fail('ST_HISTORY_BUSY','同document仅一原行动');
      const operation={handle:await client.beginOperation(accepted),signal:accepted.signal,eligible:false,prepared:null,body:null};current=operation;
      try{checked();return await track(task);}finally{try{await client.finish(operation.handle);}finally{if(current===operation)current=null;}}},
    async beforePacking(originalPrepared,makePrototype){if(!current)return null;const operation=checked();operation.eligible=false;
      suspended++;let baseline;try{baseline=await makePrototype();}finally{suspended--;}
      checked();const reserve=JSON.parse(JSON.stringify(baseline));reserve.tools=[...(reserve.tools??[]),TOOL_DEFINITION];reserve.tool_choice=reserve.tool_choice??'auto';
      reserve.messages=[...(reserve.messages??[]),{role:'assistant',tool_calls:[{id:'reserved',type:'function',function:{name:TOOL_NAME,arguments:'{"purpose":"p","query":"q"}'}}]},{role:'tool',tool_call_id:'reserved',content:JSON.stringify(emptyResult('no-match'))}];
      operation.prepared=await client.prepare(operation.handle,originalPrepared,baseline,reserve);operation.eligible=client.eligible(operation.prepared);return operation.prepared;},
    dispatch(originalPrepared,body,start){if(!current)return start();const operation=checked();if(!operation.prepared)throw fail('ST_HISTORY_PREPARED','必须packing前准备');
      operation.body=JSON.parse(JSON.stringify(body));return client.dispatch(operation.prepared,body,start);},
    associate(response,data){if(!current)return data;const operation=checked();if(!data||typeof data!=='object')throw fail('ST_HISTORY_RESPONSE','实际response缺data');responses.set(data,{operation,prepared:operation.prepared,response,body:operation.body,pendingBundles:[]});return data;},
    async invokeTools(manager,data,options){if(!current)return manager.invokeFunctionTools(data,options);const context=responses.get(data);
      if(!context||context.operation!==checked())throw fail('ST_HISTORY_RESPONSE','非本prepared实际response');
      return track(async()=>{let effectiveData=data,effectiveOptions=options;
        if(typeof client.readResponse==='function'){const normalized=await client.readResponse(context.prepared);checked();effectiveData=[normalized.calls];effectiveOptions={...options,reasoningText:normalized.reasoning};responses.set(effectiveData,context);}
        context.reasoningText=effectiveOptions?.reasoningText??null;return manager.invokeFunctionTools(effectiveData,effectiveOptions);});},
    async invokeCall(data,call,task,encodeBundle){if(call?.function?.name!==TOOL_NAME)return task();const context=responses.get(data);
      if(!context||context.operation!==checked()||invocation)throw fail('ST_HISTORY_ENVELOPE','实际调用栈缺失/重入');
      const bundle=await encodeBundle(call,context.reasoningText,JSON.stringify(emptyResult('no-match')));checked();
      const wireForResult=result=>{const body=JSON.parse(JSON.stringify(context.body)),messages=JSON.parse(JSON.stringify(bundle));messages.find(message=>message.role==='tool'&&message.tool_call_id===call.id).content=JSON.stringify(result);body.messages=[...body.messages,...context.pendingBundles.flatMap(group=>JSON.parse(JSON.stringify(group))),...messages];return body;};
      invocation={...context,call,wireForResult};try{const result=await track(task);if(typeof result==='string'){const finished=JSON.parse(JSON.stringify(bundle));finished.find(message=>message.role==='tool'&&message.tool_call_id===call.id).content=result;context.pendingBundles.push(finished);}return result;}finally{invocation=null;}},
    async saved(invocations){if (typeof client.saved === 'function') await client.saved(invocations);},
    beginRetire(){closing=true;client.beginRetire();},flush:drain,
    async retire(){closing=true;client.beginRetire();await drain();await client.retire();
      if(ToolManager.tools.find(tool=>tool.toFunctionOpenAI().function.name===TOOL_NAME)===definition)ToolManager.unregisterFunctionTool(TOOL_NAME);installed=null;},
    hasOperation(){return !!current;},
  });return installed;
}
export const stHistoryTool=()=>installed;




import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {createMemoryContextSourceLookup} from '../../../memory-service/context-source-lookup.mjs';
import {createHistoryBudget,TOOL_NAME,TOOL_DEFINITION,emptyResult,historyCounterfactual,parameters,fail} from './budget.mjs';
const clone=value=>JSON.parse(JSON.stringify(value));
const sync=(fn,...args)=>{const value=fn(...args);if(value?.then){void Promise.resolve(value).catch(()=>{});throw fail('ST_HISTORY_ASYNC_PROOF','原最后owner proof必须同步');}return value;};
const sameDoc=(a,b)=>['workId','sessionId','documentId'].every(key=>a?.[key]===b?.[key]);
const phases={begin:['phase','requestId'],qualify:['phase','operationId','prototype'],prepare:['phase','operationId','qualificationId','body'],response:['phase','operationId','subtoken'],lookup:['phase','operationId','subtoken','callId','purpose','query','bundle'],saved:['phase','operationId','invocations'],finish:['phase','operationId'],drain:['phase']};
export function historyEnvelope(args){
  if(!args||Object.keys(args).join(',')!=='historyTool'||!args.historyTool||Array.isArray(args.historyTool))throw fail('ST_HISTORY_ENVELOPE','只接受唯一historyTool子信封');
  const value=args.historyTool,keys=phases[value.phase];if(!keys||Object.keys(value).sort().join(',')!==[...keys].sort().join(','))throw fail('ST_HISTORY_ENVELOPE','strict historyTool phase/字段白名单');return value;
}
/** All authority remains inside original RPC/current document/native JSONL owners. Returned IDs are correlation only. */
export function createHistoryTransportOwner({readDeliveredPlay,assertDocument,readSavedProof,scopeFor,lookupInputs,decodeOwnedResponse,estimate,
  assertNativeBody,lookupFactory=createMemoryContextSourceLookup,clock=()=>performance.now(),uuid=randomUUID}={}){
  if([readDeliveredPlay,assertDocument,readSavedProof,scopeFor,lookupInputs,decodeOwnedResponse,estimate,assertNativeBody].some(fn=>typeof fn!=='function'))throw fail('ST_HISTORY_TRANSPORT_BINDING','须原RPC/document/JSONL/source与固定decoder能力');
  const operations=new Map(),children=new Map(),qualifications=new Map(),pending=new Set(),terminals=new Set(),failures=[];let closing=false,retired=false;
  const track=fn=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});pending.add(promise);promise.then(()=>pending.delete(promise),error=>{failures.push(error);pending.delete(promise);});try{Promise.resolve(fn()).then(resolve,reject);}catch(error){reject(error);}return promise;};
  const current=(row,identity,{drain=false}={})=>{if(!row||retired||!drain&&(closing||row.closed))throw fail('ST_HISTORY_RETIRED','已关新/未知原行动');if(!sameDoc(row.identity,identity))throw fail('ST_HISTORY_DOCUMENT','非原附着文档');sync(assertDocument,identity,{drain});
    const delivered=sync(readDeliveredPlay,identity,row.requestId);if(delivered!==row.delivered||delivered.command.input?.requestId!==row.requestId||delivered.documentId!==identity.documentId)throw fail('ST_HISTORY_RPC_OWNER','原delivered command已改变');if(!drain){if(delivered.historyCancel?.runId===row.runId)throw delivered.historyCancel.error;row.controller.signal.throwIfAborted();}return row;};
  const saved=async(row,identity,{drain=false}={})=>{current(row,identity,{drain});const proof=await readSavedProof(row.scope,identity,{drain});current(row,identity,{drain});if(!proof?.records||typeof proof.assertCurrent!=='function')throw fail('ST_HISTORY_NATIVE_PROOF','原JSONL缺同步保存证明');
    const journal=proof.records[0]?.chat_metadata?.world_runtime_unified_v1,record=journal?.requests?.[row.requestId];
    if(journal?.currentRequestId!==row.requestId||record?.runId!==row.runId||(!drain&&record.state!=='accepted')||proof.records[0]?.chat_metadata?.integrity!==row.scope.branchId)throw fail('ST_HISTORY_ACCEPTANCE','原JSONL accepted/run/branch改变');
    sync(proof.assertCurrent);return proof;};
  const rowFor=(id,identity,options)=>current(operations.get(id),identity,options);
  const candidateBody=(row,child,call,bundle,result)=>{const messages=clone(bundle);if(!Array.isArray(messages)||messages.length!==2||messages[0].role!=='assistant'||messages[1].role!=='tool'||messages[1].tool_call_id!==call.id||messages[0].tool_calls?.length!==1)throw fail('ST_HISTORY_BUNDLE','须原Message完整assistant/tool bundle');
    const encoded=messages[0].tool_calls[0],expectedArgs=typeof call.function.arguments==='string'?call.function.arguments:JSON.stringify(call.function.arguments);
    if(encoded.id!==call.id||encoded.type!=='function'||encoded.function?.name!==TOOL_NAME||encoded.function.arguments!==expectedArgs||Object.keys(encoded).some(key=>!['id','type','function','signature'].includes(key))||encoded.signature!==undefined&&encoded.signature!==call.signature||messages[0].reasoning!==undefined&&messages[0].reasoning!==child.response.reasoning)throw fail('ST_HISTORY_RESPONSE','tool envelope不是原上游call/signature/reasoning');
    if(Object.keys(messages[0]).some(key=>!['role','content','tool_calls','reasoning'].includes(key))||messages[0].content!==undefined&&messages[0].content!==null&&messages[0].content!==''||Object.keys(messages[1]).sort().join(',')!=='content,role,tool_call_id')throw fail('ST_HISTORY_BUNDLE','拒额外工具信封字段');
    messages[1].content=JSON.stringify(result);const body=clone(child.body);body.messages=[...body.messages,...child.pendingBundles.flatMap(group=>clone(group)),...messages];return {body,messages};};
  const drain=async seal=>{while(pending.size||terminals.size)await Promise.allSettled([...pending,...terminals]);if(failures.length)throw failures.shift();if(seal)retired=true;};
  const api={contract:'st-history-tool-transport-owner@1',enabled:true,
    beginReply(args){const message=historyEnvelope(args);if(message.phase==='drain')return null;if(retired||closing&&!['saved','finish'].includes(message.phase))throw fail('ST_HISTORY_RETIRING','新reply已关准入');let resolve;const promise=new Promise(yes=>{resolve=yes;});pending.add(promise);promise.then(()=>pending.delete(promise));let finished=false;return ()=>{if(!finished){finished=true;resolve();}};},
    invoke(method,args,identity,guard){if(method!=='prepare')return Promise.reject(fail('ST_HISTORY_ENVELOPE','historyTool仅原prepare路径'));let message;try{message=historyEnvelope(args);}catch(error){return Promise.reject(error);}
      if(retired)return Promise.reject(fail('ST_HISTORY_RETIRED','原owner已退休'));
      if(closing&&message.phase!=='drain'&&message.phase!=='finish'&&message.phase!=='saved')return Promise.reject(fail('ST_HISTORY_RETIRING','已关新'));
      if(message.phase==='drain')return api.flush();
      return track(async()=>{await guard?.();sync(assertDocument,identity,{drain:['saved','finish','drain'].includes(message.phase)});

        if(message.phase==='begin'){
          if(typeof message.requestId!=='string'||!message.requestId)throw fail('ST_HISTORY_ACCEPTANCE','缺本次原request');const delivered=sync(readDeliveredPlay,identity,message.requestId);
          if(!delivered?.delivered||delivered.documentId!==identity.documentId||!['playSubmit','playAction'].includes(delivered.command?.method)||delivered.command.input?.requestId!==message.requestId)throw fail('ST_HISTORY_RPC_OWNER','无原delivered RPC');
          if([...operations.values()].some(row=>row.delivered===delivered))throw fail('ST_HISTORY_REPLAY','本原行动已初始化');
          const provisional=await readSavedProof({runtimeId:'sillytavern',workId:identity.workId,sessionId:identity.sessionId},identity);await guard?.();sync(assertDocument,identity);const journal=provisional.records[0]?.chat_metadata?.world_runtime_unified_v1,record=journal?.requests?.[message.requestId];
          if(journal?.currentRequestId!==message.requestId||record?.state!=='accepted'||typeof record.runId!=='string')throw fail('ST_HISTORY_ACCEPTANCE','没有原JSONL持久accepted/run');
          sync(provisional.assertCurrent);if(delivered.historyCancel?.runId===record.runId)throw delivered.historyCancel.error;const scope=sync(scopeFor,identity,provisional.records);const operationId=uuid(),row={operationId,delivered,identity:Object.freeze({...identity}),scope:Object.freeze({...scope}),requestId:message.requestId,runId:record.runId,controller:new AbortController(),budget:createHistoryBudget({estimate,clock}),ids:new Set(),results:new Map(),closed:false};operations.set(operationId,row);return {contract:'st-history-tool-operation@1',operationId};
        }
        const row=rowFor(message.operationId,identity,{drain:['saved','finish'].includes(message.phase)});const readNativeProof=async()=>{const proof=await saved(row,identity,{drain:['saved','finish'].includes(message.phase)});await guard?.();current(row,identity,{drain:['saved','finish'].includes(message.phase)});return proof;};const nativeProof = await (['saved','finish'].includes(message.phase)?readNativeProof():row.budget.active(readNativeProof));
        if(message.phase==='qualify'){
          if(!Array.isArray(message.prototype?.messages))throw fail('ST_HISTORY_BODY','须完整原prototype');const prototype=clone(message.prototype),baseline=historyCounterfactual(prototype,row.ids),reserve=clone(prototype);reserve.tools=[...(reserve.tools??[]).filter(tool=>tool.function?.name!==TOOL_NAME),TOOL_DEFINITION];reserve.tool_choice=reserve.tool_choice??'auto';reserve.messages=[...reserve.messages,{role:'assistant',tool_calls:[{id:'reserved',type:'function',function:{name:TOOL_NAME,arguments:'{"purpose":"p","query":"q"}'}}]},{role:'tool',tool_call_id:'reserved',content:JSON.stringify(emptyResult('no-match'))}];
          const qualificationId=uuid(),eligible=row.budget.trial(baseline,reserve);qualifications.set(qualificationId,{row,eligible,used:false});return {contract:'st-history-tool-qualification@1',qualificationId,eligible};
        }
        if(message.phase==='prepare'){
          const qualified=qualifications.get(message.qualificationId);if(!qualified||qualified.row!==row||qualified.used)throw fail('ST_HISTORY_PREPARED','未知/重复资格');qualified.used=true;
          if(!Array.isArray(message.body?.messages))throw fail('ST_HISTORY_BODY','缺实际完整generatebody');sync(assertNativeBody,message.body,row.identity,row.scope);const subtoken=uuid();children.set(subtoken,{subtoken,row,identity:row.identity,body:clone(message.body),eligible:qualified.eligible,dispatched:false,response:null,terminal:null,callIds:new Set(),pendingBundles:[]});return {contract:'st-history-tool-prepared@1',subtoken};
        }
        if(message.phase==='response'){
          const child=children.get(message.subtoken);if(!child||child.row!==row||!child.dispatched||!child.terminal)throw fail('ST_HISTORY_RESPONSE','非本原派发响应');
          await child.terminal;current(row,identity);await guard?.();current(row,identity);
          return {contract:'st-history-tool-response@1',calls:clone(child.response.calls),reasoning:child.response.reasoning};
        }
        if(message.phase==='lookup'){
          const child=children.get(message.subtoken);if(!child||child.row!==row||!child.dispatched||!child.eligible)throw fail('ST_HISTORY_PREPARED','非本原派发子request');await child.terminal;current(row,identity);await guard?.();const call=child.response?.calls.find(call=>call.id===message.callId&&call.function?.name===TOOL_NAME);
          if(!call||child.callIds.has(call.id)||row.results.has(call.id))throw fail('ST_HISTORY_RESPONSE','callId没有原上游完整响应owner或重复调用');const query=parameters({purpose:message.purpose,query:message.query}),actual=parameters(typeof call.function.arguments==='string'?JSON.parse(call.function.arguments):call.function.arguments);if(!isDeepStrictEqual(query,actual))throw fail('ST_HISTORY_ARGUMENTS','purpose/query非本实际上游call');
          child.callIds.add(call.id);row.ids.add(call.id);const wire=result=>candidateBody(row,child,call,message.bundle,result);const baseline=historyCounterfactual(wire(emptyResult('no-match')).body,row.ids);if(!row.budget.trial(baseline,wire(emptyResult('no-match')).body))throw fail('ST_HISTORY_BUDGET_EXHAUSTED','已生成toolargs超余量，拒lookup/续调');
          return row.budget.active(async()=>{const bounds=row.budget.remaining();if(bounds.maxItems<1||bounds.maxCandidates<bounds.maxItems||bounds.maxResultBytes<512||bounds.maxLatencyMs<=0)throw fail('ST_HISTORY_BUDGET_EXHAUSTED','本parent累计余量不足');
            const lookup=lookupFactory({...lookupInputs(row.scope,row.identity),...bounds,admitResult:candidate=>row.budget.trial(baseline,wire(candidate).body,candidate.items.length)}),ticket=await lookup.prepare({...query,signal:row.controller.signal});
            const result=await lookup.withCurrentResult(ticket.ticket,candidate=>{current(row,identity);sync(nativeProof.assertCurrent);row.budget.inspectCandidates(candidate.retrieval?.candidateCount??0);const packet=wire(candidate);row.budget.reserve(baseline,packet.body,candidate.items.length);const text=JSON.stringify(candidate);row.results.set(call.id,{text,call:clone(call),saved:false});child.pendingBundles.push(packet.messages);return text;});if(!result.published)throw fail('ST_HISTORY_DEADLINE','原lookup未发布');return {contract:'st-history-tool-result@1',text:result.value};});
        }
        if(message.phase==='saved'){
          if(!Array.isArray(message.invocations))throw fail('ST_HISTORY_SAVE','须本次原invocations');const proof=await saved(row,identity,{drain:true});
          const stored=proof.records.flatMap(record=>record.extra?.tool_invocations??[]);for(const invocation of message.invocations.filter(item=>item.name===TOOL_NAME)){const result=row.results.get(invocation.id);if(!result||invocation.result!==result.text||!stored.some(item=>isDeepStrictEqual(item,invocation)))throw fail('ST_HISTORY_SAVE','原JSONL没有本真实tool完整invocation保存');result.saved=true;}
          sync(proof.assertCurrent);return {saved:true};
        }
        if(message.phase==='finish'){if([...row.results.values()].some(result=>!result.saved))throw fail('ST_HISTORY_SAVE','本操作工具结果尚无原JSONL保存回执');row.closed=true;return {finished:true};}
      });
    },
    identityForDispatch(subtoken,documentId){const child=children.get(subtoken);if(!child||child.identity.documentId!==documentId)throw fail('ST_HISTORY_PREPARED','未知subtoken/doc');return child.identity;},
    dispatch({subtoken,identity,body,encodedBody,guard,assertLive,start}){return track(async()=>{const child=children.get(subtoken),row=child?.row;current(row,identity);if(!child||child.dispatched||!isDeepStrictEqual(body,child.body))throw fail('ST_HISTORY_REPLAY','子request已派发或实际完整body不等');const proof=await row.budget.active(async()=>{await saved(row,identity);await guard?.();return saved(row,identity);});current(row,identity);row.budget.assertActive();sync(assertLive);sync(proof.assertCurrent);sync(assertNativeBody,body,identity,row.scope);
      for(const [id,result]of row.results){const toolRows=body.messages.filter(m=>m.role==='tool'&&m.tool_call_id===id),assistantRows=body.messages.filter(m=>m.role==='assistant'&&m.tool_calls?.some(c=>c.id===id));
        const expected=result.call,encoded=assistantRows[0]?.tool_calls?.find(c=>c.id===id),expectedArgs=typeof expected.function.arguments==='string'?expected.function.arguments:JSON.stringify(expected.function.arguments);
        if(toolRows.length!==1||toolRows[0].content!==result.text||assistantRows.length!==1||encoded?.function?.name!==TOOL_NAME||encoded.type!=='function'||encoded.function.arguments!==expectedArgs||encoded.signature!==undefined&&encoded.signature!==expected.signature)throw fail('ST_HISTORY_PACKING','原tool/result/signature完整bundle未精确选入本次实际SDKbody');}
      if(!child.eligible&&body.tools?.some(tool=>tool.function?.name===TOOL_NAME))throw fail('ST_HISTORY_PACKING','未预留schema不能晚添加');row.budget.wire(historyCounterfactual(body,row.ids),body);child.dispatched=true;
      const receipt=start({observe:response=>{if(child.response)throw fail('ST_HISTORY_RESPONSE','原response只登记一次');child.response=response;}});
      if(!receipt?.terminal?.then)throw fail('ST_HISTORY_PROXY','原proxy须供完整response终态');child.terminal=receipt.terminal.then(raw=>{const decoded=decodeOwnedResponse({stream:body.stream===true,text:raw.text,body});child.response={...decoded,status:raw.status,encodedBody};if(raw.status<200||raw.status>=300)throw fail('ST_HISTORY_PROVIDER_ERROR','原上游HTTP '+raw.status);return child.response;});terminals.add(child.terminal);child.terminal.then(()=>terminals.delete(child.terminal),error=>{failures.push(error);terminals.delete(child.terminal);});return {started:true};});},
    cancelCurrent(view,runId){for(const row of operations.values())if(row.identity.workId===view.workId&&row.identity.sessionId===view.sessionId&&row.runId===runId&&!row.closed)row.controller.abort();},
    cancel(identity){for(const row of operations.values())if(sameDoc(row.identity,identity)&&!row.closed)row.controller.abort();},
    beginRetire(){closing=true;},
    async flush(){await drain(false);return {drained:true};},
    async retire(){closing=true;await drain(true);return {retired:true};},
    readBudget(operationId){return operations.get(operationId)?.budget.read()??null;},
  };return Object.freeze(api);
}



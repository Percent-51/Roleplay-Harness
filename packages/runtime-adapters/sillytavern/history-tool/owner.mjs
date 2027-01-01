import {createMemoryContextSourceLookup} from '../../../memory-service/context-source-lookup.mjs';
import {createHistoryBudget,TOOL_DEFINITION,emptyResult,parameters,fail,historyCounterfactual,TOOL_NAME} from './budget.mjs';
const sync=(fn,label)=>{const value=fn();if(value?.then){void Promise.resolve(value).catch(()=>{});throw fail('ST_HISTORY_ASYNC_PROOF',label);}return value;};
const clone=value=>JSON.parse(JSON.stringify(value));
/** This constructor is private: accepted, prepared, response and final-start assertions come from the real same-child owner. */
export function createStNativeHistoryToolOwner({assertAccepted,assertPrepared,assertResponse,assertDispatch,lookupInputs,
  lookupFactory=createMemoryContextSourceLookup,serialize=JSON.stringify,estimate,clock}={}){
  if([assertAccepted,assertPrepared,assertResponse,assertDispatch,lookupInputs,lookupFactory].some(fn=>typeof fn!=='function'))throw fail('ST_HISTORY_OWNER_BINDING','须原同child accepted/prepared/response/dispatch与source能力');
  const operations=new WeakMap(),preparations=new WeakMap(),failures=[],pending=new Set(),errorOutcomes=new WeakMap();
  let closing=false,retired=false;
  const check=row=>{if(!row||row.closed||retired)throw fail('ST_HISTORY_OPERATION','未知或已退休原行动');sync(()=>assertAccepted(row.accepted),'原accepted同步核');row.signal.throwIfAborted();return row;};
  const accept=task=>{if(closing||retired)throw fail('ST_HISTORY_RETIRING','已关新');const promise=Promise.resolve().then(task);pending.add(promise);promise.then(()=>pending.delete(promise),error=>{failures.push(error);pending.delete(promise);});return promise;};
  const drain=async()=>{while(pending.size)await Promise.allSettled([...pending]);if(failures.length)throw failures.shift();};
  return Object.freeze({contract:'st-native-history-tool-owner@1',
    beginOperation(accepted){if(closing||retired)throw fail('ST_HISTORY_RETIRING','已关新');const identity=sync(()=>assertAccepted(accepted),'原accepted同步核');
      if(!identity?.signal||!identity.scope||!identity.documentId||!identity.requestId||!identity.nativeRunId)throw fail('ST_HISTORY_ACCEPTANCE','须原persist后run/doc/scope/signal');
      const handle=Object.freeze({});operations.set(handle,{accepted,identity,signal:identity.signal,closed:false,ids:new Set(),results:new Map(),budget:createHistoryBudget({serialize,estimate,clock})});return handle;},
    prepare(handle,originalPrepared,baseline,reserveBody){const row=check(operations.get(handle));if(closing)throw fail('ST_HISTORY_RETIRING','已关新');sync(()=>assertPrepared(row.accepted,originalPrepared),'原prepared同步核');
      const value=Object.freeze({}),eligible=row.budget.trial(baseline,reserveBody);preparations.set(value,{row,originalPrepared,baseline:clone(baseline),eligible,dispatched:false,calls:new WeakSet(),callIds:new Set()});return value;},
    eligible(value){return !!preparations.get(value)?.eligible&&!closing&&!retired;},
    dispatch(value,body,start){const record=preparations.get(value);if(!record)throw fail('ST_HISTORY_PREPARED','未知prepared');check(record.row);if(closing||record.dispatched)throw fail('ST_HISTORY_REPLAY','已关新或此子request已派发');
      sync(()=>assertDispatch(record.row.accepted,record.originalPrepared,body),'同笔原final同步proof');
      const baseline=historyCounterfactual(body,record.row.ids);
      for(const [id,result]of record.row.results){const matches=body.messages?.filter(message=>message.role==='tool'&&message.tool_call_id===id&&message.content===result);if(matches?.length!==1||!body.messages.some(message=>message.role==='assistant'&&message.tool_calls?.some(call=>call.id===id&&call.function?.name===TOOL_NAME)))throw fail('ST_HISTORY_PACKING','本行动已发布完整tool bundle未选入');}
      if(!record.eligible&&body.tools?.some(tool=>tool?.function?.name===TOOL_NAME))throw fail('ST_HISTORY_PACKING','未预留资格却加入工具schema');
      record.row.budget.wire(baseline,body);record.dispatched=true;
      // start is the original synchronous fetch initiation; never another provider request.
      return start();},
    invoke(value,response,call,args,wireForResult){return accept(async()=>{const record=preparations.get(value);if(!record||!record.dispatched||!record.eligible)throw fail('ST_HISTORY_PREPARED','未派发本笔冻结工具准备');check(record.row);
      sync(()=>assertResponse(record.row.accepted,record.originalPrepared,response,call),'实际response/toolCall同步核');
      if(!call||typeof call.id!=='string'||!call.id||call.function?.name!==TOOL_NAME||record.calls.has(call)||record.callIds.has(call.id)||record.row.results.has(call.id))throw fail('ST_HISTORY_REPLAY','非实际本工具或重复toolCall');
      const query=parameters(args),actual=parameters(typeof call.function.arguments==='string'?JSON.parse(call.function.arguments):call.function.arguments);
      if(query.purpose!==actual.purpose||query.query!==actual.query)throw fail('ST_HISTORY_ARGUMENTS','原actual参数不同');
      record.calls.add(call);record.callIds.add(call.id);record.row.ids.add(call.id);
      if(typeof wireForResult!=='function')throw fail('ST_HISTORY_WIRE','须原Message.setToolCalls生成的完整信封');
      const baseline=historyCounterfactual(wireForResult(emptyResult('no-match')),record.row.ids);
      if(!record.row.budget.trial(baseline,wireForResult(emptyResult('no-match'))))throw fail('ST_HISTORY_BUDGET_EXHAUSTED','已生成参数/完整包装超余量，不lookup/续调');
      return record.row.budget.active(async()=>{const bounds=record.row.budget.remaining();if(bounds.maxItems<1||bounds.maxCandidates<bounds.maxItems||bounds.maxResultBytes<512||bounds.maxLatencyMs<=0)throw fail('ST_HISTORY_BUDGET_EXHAUSTED','累计lookup余量不足');
        const input=lookupInputs(record.row.identity),lookup=lookupFactory({...input,...bounds,admitResult:candidate=>record.row.budget.trial(baseline,wireForResult(candidate),candidate.items.length)});
        const ticket=await lookup.prepare({...query,signal:record.row.signal});
        const result=await lookup.withCurrentResult(ticket.ticket,candidate=>{check(record.row);sync(()=>assertResponse(record.row.accepted,record.originalPrepared,response,call),'发布原response末核');
          record.row.budget.inspectCandidates(candidate.retrieval?.candidateCount??0);record.row.budget.reserve(baseline,wireForResult(candidate),candidate.items.length);
          const text=JSON.stringify(candidate);record.row.results.set(call.id,text);return text;});
        if(!result.published)throw fail('ST_HISTORY_DEADLINE','deadline未发布，不签工具结果');return result.value;});});},
    finish(handle){const row=operations.get(handle);if(row)row.closed=true;},
    readBudget(handle){return operations.get(handle)?.budget.read()??null;},
    protect(error){const wrapper=Object.assign(new Error(error?.message??'历史工具原错误'),{code:error?.code??'ST_HISTORY_ERROR'});errorOutcomes.set(wrapper,{originalError:error});return wrapper;},
    readFailure(error){return errorOutcomes.get(error)??null;},
    beginRetire(){closing=true;},flush:drain,
    async retire(){closing=true;await drain();retired=true;},
  });
}


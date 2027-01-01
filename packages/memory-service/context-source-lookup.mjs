import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { memoryV2ScopeKey, memoryV2SourceKey, memoryV2Error } from './v2/scope.mjs';
import { createMemoryAnchorIndex } from './v2/anchor-index.mjs';
import { withinRecallDeadline } from './v2/budget.mjs';

const bytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');
const synchronous = (fn, label) => {
  const value = fn();
  if (value?.then) { void Promise.resolve(value).catch(() => {});
    throw memoryV2Error('MEMORY_CONTEXT_SOURCE_PROOF', `${label}必须同步`); }
  return value;
};

/** Host-private raw lookup. The native tool owner budgets its complete response/messages. */
export function createMemoryContextSourceLookup({ scope, control, readSnapshot, withSourceLease,
  assertSourceProof, createIndex = createMemoryAnchorIndex, clock = () => performance.now(),
  maxAliasHops = 1, maxItems = 6, maxCandidates = 24, maxResultBytes = 8192, maxLatencyMs = 250,
  admitResult } = {}) {
  const identity = Object.freeze({ ...scope }), key = memoryV2ScopeKey(scope), pending = new Map();
  if (!control || ['status','assertCurrent','filterSources','withControlLease'].some(name=>typeof control[name]!=='function')
    || [readSnapshot,withSourceLease,assertSourceProof,createIndex].some(fn=>typeof fn!=='function')) {
    throw memoryV2Error('MEMORY_CONTEXT_SOURCE_BINDING','来源lookup需要原scope/current/control/native短lease及同步proof');
  }
  if (![1,2].includes(maxAliasHops) || !Number.isSafeInteger(maxItems) || maxItems<1 || maxItems>6
    || !Number.isSafeInteger(maxCandidates) || maxCandidates<maxItems || maxCandidates>24
    || !Number.isSafeInteger(maxResultBytes) || maxResultBytes<512 || maxResultBytes>8192
    || !Number.isFinite(maxLatencyMs) || maxLatencyMs<=0 || maxLatencyMs>250) {
    throw memoryV2Error('MEMORY_CONTEXT_SOURCE_BUDGET','来源lookup不得扩大原6/24/8192/250预算');
  }
  const noOmissions = () => ({itemBudgetGroups:0,contentBudgetGroups:0,refsListed:false});
  const envelope = (status, items = [], notReturned = noOmissions(), retrieval = null) => ({
    format:'memory-context-source-result@1',status,items,notReturned,retrieval,completeTimeline:false,
    cost:{toolEnvelopeMeasured:false,addedTokens:null,sdkTokens:null},
  });
  const emptyResult = status => envelope(status);
  if(admitResult!==undefined&&typeof admitResult!=='function')throw memoryV2Error('MEMORY_CONTEXT_SOURCE_BUDGET','信封试算须为宿主同步callback');
  const admits = (result,deadline) => {
    deadline.assertRemaining();
    if(bytes(result)>maxResultBytes)return false;
    if(admitResult===undefined)return true;
    const candidate=structuredClone(result), before=structuredClone(candidate);
    const accepted=synchronous(()=>admitResult(candidate),'原tool完整信封试算');
    if(typeof accepted!=='boolean'||!isDeepStrictEqual(candidate,before))throw memoryV2Error('MEMORY_CONTEXT_SOURCE_BUDGET','完整候选试算须纯boolean且不得改candidate');
    deadline.assertRemaining();return accepted;
  };
  return Object.freeze({
    async prepare(input = {}) {
      const signal = input?.signal;
      const execution = await withinRecallDeadline({maxLatencyMs,signal,clock},async deadline=>{
        const status = await control.status();deadline.assertRemaining();
        if(memoryV2ScopeKey(status.scope)!==key)throw memoryV2Error('MEMORY_CONTEXT_SOURCE_BINDING','来源控制不属于本scope');
        if(!status.enabled)return {result:emptyResult('disabled'),stamp:status.stamp,snapshot:null};
        if(!input || Object.keys(input).some(name=>!['query','purpose','signal'].includes(name))) {
          throw memoryV2Error('MEMORY_CONTEXT_SOURCE_INPUT','模型只能给非空query/purpose，不能挑scope/path/source或预算');
        }
        const {query,purpose}=input;
        if([query,purpose].some(value=>typeof value!=='string'||!value.trim())) {
          throw memoryV2Error('MEMORY_CONTEXT_SOURCE_INPUT','模型只能给非空query/purpose，不能挑scope/path/source或预算');
        }
        const snapshot = await readSnapshot({scope:identity,signal:deadline.signal});deadline.assertRemaining();
        if(!snapshot || typeof snapshot.assertCurrent!=='function')throw memoryV2Error('MEMORY_CONTEXT_SOURCE_BINDING','需要原current snapshot proof');
        const sources = control.filterSources(snapshot.items,status);
        let result = emptyResult('no-match');
        if(sources.length){
          const index = createIndex({scope:identity,sources,maxAliasHops,
            ...(snapshot.speakerDirectory===undefined?{}:{speakerDirectory:snapshot.speakerDirectory,
              originalSpeakerKeys:snapshot.items.map(row=>row.speaker)})});deadline.assertRemaining();
          // Final item/envelope admission happens below; over-budget leaders must not hide later candidates.
          const lookup = index.lookup({query,limit:maxCandidates,maxCandidates});deadline.assertRemaining();
          const retrieval = {recordCount:lookup.recordCount,matchedCount:lookup.matchedCount,
            candidateCount:lookup.candidateCount,truncated:lookup.truncated,omittedGroups:lookup.omittedGroups};
          const selected = new Map(), omitted = noOmissions(), acceptedGroups=[];
          // Reserve the complete omission-count envelope before admitting any source.
          const reservedOmissions = {itemBudgetGroups:maxCandidates,contentBudgetGroups:maxCandidates,refsListed:false};
          for(const group of lookup.groups){
            deadline.assertRemaining();
            const merged = new Map(selected);
            for(const item of group.items)merged.set(memoryV2SourceKey(item.ref),item);
            const items = [...merged.values()].sort((a,b)=>a.order-b.order||a.sourceId.localeCompare(b.sourceId));
            const trial = envelope(items.length?'sources':'no-match',structuredClone(items),reservedOmissions,retrieval);
            if(items.length>maxItems || !admits(trial,deadline)){
              omitted[items.length>maxItems?'itemBudgetGroups':'contentBudgetGroups']++;
              continue;
            }
            selected.clear();for(const [id,item] of merged)selected.set(id,item);
            acceptedGroups.push(group);
          }
          result = envelope(selected.size?'sources':lookup.groups.length
            || lookup.omittedGroups>0 && lookup.matchedCount>0 && lookup.truncated===true?'budget-exhausted':'no-match',
            structuredClone([...selected.values()].sort((a,b)=>a.order-b.order||a.sourceId.localeCompare(b.sourceId))),omitted,retrieval);
          // Real omission fields also pass the caller's complete-envelope gate.
          while(!admits(result,deadline)&&acceptedGroups.length){
            acceptedGroups.pop();omitted.contentBudgetGroups++;
            selected.clear();
            for(const group of acceptedGroups)for(const item of group.items)selected.set(memoryV2SourceKey(item.ref),item);
            result=envelope(selected.size?'sources':'budget-exhausted',structuredClone([...selected.values()]
              .sort((a,b)=>a.order-b.order||a.sourceId.localeCompare(b.sourceId))),{...omitted},retrieval);
          }
        }
        if(!admits(result,deadline))throw memoryV2Error('MEMORY_CONTEXT_SOURCE_BUDGET','连本次完整未返回工具信封也不能装入累计预算');
        await snapshot.assertCurrent({signal:deadline.signal});deadline.assertRemaining();
        await control.assertCurrent(status.stamp);deadline.assertRemaining();
        return {result,stamp:status.stamp,snapshot};
      });
      const ticket = randomUUID(), value = execution.status==='deadline'
        ? {result:emptyResult('deadline'),snapshot:null,stamp:null} : execution.value;
      pending.set(ticket,{...value,signal,activeElapsedMs:execution.elapsedMs});
      return {ticket,status:value.result.status,sourceCount:value.result.items.length,
        resultBytes:bytes(value.result),elapsedMs:execution.elapsedMs,toolEnvelopeMeasured:false,capability:false};
    },
    async withCurrentResult(ticket,publish){
      const run = pending.get(ticket);
      if(!run || typeof publish!=='function')throw memoryV2Error('MEMORY_CONTEXT_SOURCE_TICKET','lookup ticket只可发布一次且须绑定原host');
      pending.delete(ticket);
      run.signal?.throwIfAborted();
      const remaining = maxLatencyMs-run.activeElapsedMs;
      if(run.result.status==='deadline'||remaining<=0)return {status:'deadline',published:false,elapsedMs:run.activeElapsedMs};
      let published=false, publishedValue;
      const validation=await withinRecallDeadline({maxLatencyMs:remaining,signal:run.signal,clock},deadline=>
        control.withControlLease(async lease=>{
          const activeStart=clock();
          const scoped=task=>withinRecallDeadline({maxLatencyMs:Math.max(0.001,remaining-(clock()-activeStart)),signal:deadline.signal,clock},task);
          const task=()=>scoped(async inner=>{
          deadline.assertRemaining();
          await control.assertCurrent(run.stamp,{controlLease:lease});deadline.assertRemaining();
          if(run.snapshot)await run.snapshot.assertCurrent({signal:inner.signal});inner.assertRemaining();deadline.assertRemaining();
          await control.assertCurrent(run.stamp,{controlLease:lease});deadline.assertRemaining();
          if(run.result.items.length)synchronous(()=>assertSourceProof(run.result),'原native来源proof');
          deadline.assertRemaining();
          publishedValue=synchronous(()=>publish(structuredClone(run.result)),'原tool result publication');
          published=true;return publishedValue;
          });
          // These inner races release both accepted callbacks even if a final read never resolves.
          const accepted=await scoped(()=>run.snapshot?withSourceLease(task):task());
          return accepted;
        }));
      return {status:published?'published':'deadline',published,
        ...(published?{value:publishedValue}:{}),elapsedMs:run.activeElapsedMs+validation.elapsedMs};
    },
    discard(ticket){return {discarded:pending.delete(ticket)};},
  });
}

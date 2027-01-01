// Shared invoke core. Connections and SDK message construction are supplied by the owning Host.
import { randomUUID } from 'node:crypto';

function problem(code,message,cause){return Object.assign(new Error(message,cause===undefined?undefined:{cause}),{code});}

// Keep confirmed machine evidence without copying response bodies, private paths or auth data.
// A normal terminal wraps the shared connection's sanitized failure as its original cause.
function recordedError(error){
  const recorded={code:error.code??error.name,message:error.message};
  if(error.code==='MODEL_CANCELLED')return recorded; // A caller's abort reason is not upstream HTTP evidence.
  const source=[error,error.cause,error.failure].find(value=>Number.isInteger(value?.status)&&value.status>=400&&value.status<=599);
  if(source){
    recorded.status=source.status;
    if(['http-response','structured'].includes(source.statusEvidence))recorded.statusEvidence=source.statusEvidence;
  }
  return recorded;
}

function textPrefixBytes(left,right){
  let end=0,stop=Math.min(left.length,right.length);
  while(end<stop&&left.charCodeAt(end)===right.charCodeAt(end))end++;
  // A shared high surrogate alone does not establish a shared Unicode character.
  const last=left.charCodeAt(end-1);
  if((end<left.length||end<right.length)&&last>=0xd800&&last<=0xdbff)end--;
  return Buffer.byteLength(left.slice(0,end),'utf8');
}

// Each bucket stores counts and first arrival only; complete lengths stay separate from deltas.
function streamObservationCapture(elapsed){
  const bucket=()=>({count:0,textChars:0,reasoningChars:0,firstMs:null});
  const rawCategories=['created','item-added','item-done','text-delta','text-done','refusal-delta','refusal-done',
    'reasoning-delta','reasoning-done','summary-delta','summary-done','summary-part-added','summary-part-done',
    'content-part-added','content-part-done','tool-delta','tool-done','completed','incomplete','failed','error','unknown'];
  const mappedCategories=['block-start-text','block-start-reasoning','block-start-tool','text-delta','reasoning-delta',
    'tool-delta','block-end-text','block-end-reasoning','block-end-tool','usage','finish-stop','finish-max-tokens',
    'finish-aborted','finish-error','finish-tool-calls','unknown'];
  const observation={version:1,state:'pending',dispatches:0,
    raw:{state:'pending',count:0,observedDispatches:0,missingDispatches:0,events:Object.fromEntries(rawCategories.map(key=>[key,bucket()])),
      slots:{matched:0,missing:0,unknown:0,notApplicable:0,trackingIncomplete:false,maxLive:0},
      outputIndex:{present:0,valid:0},encryptedPresent:false,
      terminalOutput:{present:0,items:0,textChars:0,reasoningChars:0},
      incompleteReason:{maxOutputTokens:0,other:0,missing:0}},
    mapped:{count:0,events:Object.fromEntries(mappedCategories.map(key=>[key,bucket()]))}};
  const count=(table,key,textChars=0,reasoningChars=0)=>{
    const row=table[key]??table.unknown;
    if(row.firstMs===null)row.firstMs=Math.round(elapsed());
    row.count++;row.textChars+=textChars;row.reasoningChars+=reasoningChars;
  };
  return {observation,
    bind(){
      observation.dispatches++;observation.raw.missingDispatches++;
      let observed=false;
      return event=>{
        if(!observed){observed=true;observation.raw.observedDispatches++;observation.raw.missingDispatches--;}
        this.raw(event);
      };
    },
    error(){observation.state='observer-error';observation.raw.state='observer-error';},
    raw(event){
      observation.raw.count++;count(observation.raw.events,event.category,event.textChars,event.reasoningChars);
      const slots=observation.raw.slots;
      if(event.slot==='not-applicable')slots.notApplicable++;
      else if(Object.hasOwn(slots,event.slot))slots[event.slot]++;
      slots.trackingIncomplete ||= event.trackingIncomplete;
      slots.maxLive=Math.max(slots.maxLive,event.liveSlots);
      observation.raw.outputIndex.present+=Number(event.outputIndex.present);
      observation.raw.outputIndex.valid+=Number(event.outputIndex.value!==undefined);
      observation.raw.encryptedPresent ||= event.encryptedPresent;
      if(event.terminalOutputPresent)observation.raw.terminalOutput.present++;
      observation.raw.terminalOutput.items+=event.terminalItems;
      observation.raw.terminalOutput.textChars+=event.terminalTextChars;
      observation.raw.terminalOutput.reasoningChars+=event.terminalReasoningChars;
      if(event.category==='incomplete'){
        const key=event.incompleteReason==='max-output-tokens'?'maxOutputTokens':event.incompleteReason;
        observation.raw.incompleteReason[key]++;
      }
    },
    mapped(chunk){
      let key='unknown',textChars=0,reasoningChars=0;
      if(chunk.type==='text-delta'){key='text-delta';textChars=chunk.text.length;}
      else if(chunk.type==='reasoning-delta'){key='reasoning-delta';reasoningChars=chunk.text.length;}
      else if(chunk.type==='tool-call-delta')key='tool-delta';
      else if(chunk.type==='block-start')key=chunk.blockType==='tool-call'?'block-start-tool':`block-start-${chunk.blockType}`;
      else if(chunk.type==='block-end'){
        key=chunk.block.type==='tool-call'?'block-end-tool':`block-end-${chunk.block.type}`;
        if(chunk.block.type==='text')textChars=chunk.block.text.length;
        else if(chunk.block.type==='reasoning')reasoningChars=chunk.block.text.length;
      }else if(chunk.type==='usage')key='usage';
      else if(chunk.type==='finish')key=`finish-${chunk.reason.kind}`;
      observation.mapped.count++;count(observation.mapped.events,key,textChars,reasoningChars);
    },
    finish(){
      if(observation.raw.state!=='observer-error')observation.raw.state=
        observation.raw.count&&!observation.raw.missingDispatches?'observed':'missing';
      if(observation.state!=='observer-error')observation.state=observation.raw.state==='missing'?'missing'
        :observation.raw.slots.trackingIncomplete?'incomplete':'observed';
    },
  };
}

export function createStreamingCooperativeBackend({connection,messagesFor,id='cooperative-configured-model',reasoningConnection,resolveReasoningConnection,onCall=()=>{},maxTokens=16384,
  captureActorSourceView=false,captureRequestPrefix=false,captureProviderUsage=false,captureStreamObservation=false,onFirstText}){
  if(!connection||typeof connection.stream!=='function')throw problem('OFFICIAL_CONNECTION_REQUIRED','须注入官方stream连接');
  if(!Number.isSafeInteger(maxTokens)||maxTokens<=0)throw problem('INVALID_OUTPUT_BUDGET','maxTokens须为正整数');
  if(typeof messagesFor!=='function')throw problem('SDK_MESSAGE_FACTORY_REQUIRED','须注入当前DSH SDK原message构造边界');
  const calls=[], previousText=new Map();
  const linmou=connection.metadata?.provider==='linmou';
  const backend={id,metadata:connection.metadata,calls,async invoke(packet){
    const call={id:randomUUID(),agentId:packet.agentId,startedAt:new Date().toISOString(),maxTokens,
      ...(packet.reasoning?{reasoning:{...packet.reasoning,adapterSent:null,effective:'unknown',providerVerified:false,providerAccepted:null}}:{}),
      textChars:0,textDeltas:0,firstTextMs:null,finished:false,cancelled:false};
    // gross 回执与原 call.usage net 分列；只捕获本 invoke 的 call，不按 Session 寻址。
    const providerUsage=captureProviderUsage?{version:1,state:'pending',dispatches:[]}:undefined;
    if(providerUsage)call.providerUsage=providerUsage;
    const streamCapture=captureStreamObservation?streamObservationCapture(()=>performance.now()-start):undefined;
    if(streamCapture)call.streamObservation=streamCapture.observation;
    const usageObservation=providerUsage||streamCapture?{
      bind(request){
        let dispatch;
        if(providerUsage){
          dispatch={sequence:providerUsage.dispatches.length+1,request,observations:[]};
          providerUsage.dispatches.push(dispatch);
        }
        const observer=usage=>{dispatch?.observations.push(usage);};
        if(streamCapture)observer.onStreamEvent=streamCapture.bind();
        return observer;
      },
      reportError(){if(providerUsage)providerUsage.state='observer-error';streamCapture?.error();},
    }:undefined;
    calls.push(call);onCall(call);const start=performance.now();const text=[];
    try{
      if(!Array.isArray(packet.messages)||!packet.messages.length||typeof packet.definition!=='string')throw problem('TEXT_MESSAGES_REQUIRED','须有岗位定义和显式文本消息');
      // 资料由本域runtime经过权限过滤后填入显式messages。不拼自动共享历史或card。
      const rows=[{role:'system',content:packet.definition}];
      for(const row of packet.messages){
        if(!row||!['system','user','assistant'].includes(row.role)||typeof row.content!=='string'||Object.keys(row).some(key=>!['role','content'].includes(key)))throw problem('UNSUPPORTED_COOPERATIVE_MESSAGE','本域只接受纯文本system/user/assistant消息');
        rows.push({role:row.role,content:row.content});
      }
      call.request={definitionChars:packet.definition.length,messageChars:rows.slice(1).reduce((n,row)=>n+row.content.length,0),
        textBytes:rows.reduce((n,row)=>n+Buffer.byteLength(row.content,'utf8'),0)};
      // 观测只读取已授权的显式packet；不保存额外原文，不改变传输或解析错误路径。
      try {
        const {role,payload}=JSON.parse(packet.messages.at(-1).content);
        if(payload&&typeof payload==='object'){
          call.request={...call.request,role,taskId:payload.task?.id??null,
            actorId:payload.actor?.id??null,repairCode:payload.repair?.code??null,queryReplies:payload.queryReplies?.length??0,
            fields:Object.fromEntries(Object.entries(payload).map(([key,value])=>[key,JSON.stringify(value)?.length??0]))};
          if(role==='narrate'&&role===packet.agentId&&typeof payload.task?.id==='string'&&
            (payload.task.revisionOf===undefined||typeof payload.task.revisionOf==='string'))
            call.request.narrativeRevisionOf=payload.task.revisionOf??null;
          const retrievalReplies=payload.queryReplies?.filter(row=>row.result?.retrievalProfile);
          if(retrievalReplies?.length)call.request.retrievalReplies=retrievalReplies.map(row=>({profile:row.result.retrievalProfile,
            sourceIds:row.result.items.map(item=>item.id),bytes:Buffer.byteLength(JSON.stringify(row.result.items),'utf8')}));
          if(captureActorSourceView && role==='actor' && packet.agentId===role && Array.isArray(payload.actor?.materials)){
            const ids = items => Array.isArray(items) ? items.flatMap(row => typeof row?.id==='string' ? [row.id] : []) : [];
            const replies = Array.isArray(payload.queryReplies) ? payload.queryReplies : [];
            call.request.actorSourceView = { version:payload.version,
              defaultSourceIds:ids(payload.actor.materials), taskSourceIds:ids(payload.sources),
              queryReplySourceIds:replies.flatMap(reply=>ids(reply?.result?.items)) };
          }
        }
      } catch {} // 不要求任意合法文本消息同时是本域JSON。
      const messages=messagesFor(rows);let terminal=null,selectedConnection=connection;
      const streamOptions={messages,signal:packet.signal,maxTokens};
      // Only the optional gauge capability uses SDK tool blocks; old registry tools stay unchanged.
      const gaugeSchemas=(packet.tools??[]).filter(row=>row?.type==='function'&&row.function?.name==='applyGaugeDelta');
      const toolBlocks=new Map(),assistantBlocks=new Map();let toolReplayState;
      if(gaugeSchemas.length){
        streamOptions.tools=gaugeSchemas.map(({function:row})=>({name:row.name,description:row.description,parameters:row.parameters}));
        for(const turn of packet.gaugeToolConversation??[]){
          const [assistant]=messagesFor([{role:'assistant',content:turn.text}]);
          messages.push({...assistant,...(turn.assistant?.replayState?{source:{...assistant.source,replayState:turn.assistant.replayState}}:{}),
            content:turn.assistant?.content??[...(turn.text?[{type:'text',text:turn.text}]:[]),
            ...turn.toolCalls.map(row=>({type:'tool-call',id:row.id,name:row.name,
              arguments:typeof row.arguments==='string'?row.arguments:JSON.stringify(row.arguments)}))]});
          for(const row of turn.results)messages.push({role:'tool',id:randomUUID(),source:{kind:'tool',callId:row.callId},
            toolCallId:row.callId,isError:row.result.ok!==true,content:[{type:'text',text:JSON.stringify(row.result)}]});
        }
      }
      if(packet.reasoning){
        const effort=packet.reasoning.requested;
        if(!['low','medium','high'].includes(effort))throw problem('REASONING_MODE_INVALID','显式请求须为low、medium或high');
        selectedConnection=reasoningConnection??await resolveReasoningConnection?.();
        if(!selectedConnection?.metadata?.reasoning?.efforts?.some(row=>(typeof row==='string'?row:row.id)===effort))
          throw problem('UNSUPPORTED_REASONING_EFFORT',`官方连接未声明${effort}推理档位`);
        streamOptions.reasoningEffort=effort;
        call.reasoning.declarationSource=selectedConnection.metadata.reasoning.declarationSource??'connection_metadata';
        // 指交适配器实参，不冒provider采用；opt-in descriptor每调用必显式effort。
        call.reasoning.adapterSent=effort;
        onCall(call);
      }
      const {role,actorId}=call.request;
      const actorCall=role==='actor'&&typeof actorId==='string'&&actorId.length>0;
      if(captureRequestPrefix&&role===packet.agentId&&(role==='host'||role==='adjudicate'||actorCall)&&rows.length===2&&rows[1].role==='user'){
        const key=JSON.stringify([role,actorCall?actorId:null,streamOptions.reasoningEffort??null]);
        const previous=previousText.get(key), system=rows[0].content, user=rows[1].content;
        if(previous){
          const sameSystem=previous.system===system;
          call.request.localPrefix={previousCallId:previous.id,sameSystem,systemPrefixBytes:textPrefixBytes(previous.system,system),
            userPrefixBytes:sameSystem?textPrefixBytes(previous.user,user):null};
        }
        previousText.set(key,{id:call.id,system,user});
      }
      const stream=usageObservation===undefined?selectedConnection.stream(streamOptions)
        :selectedConnection.stream(streamOptions,usageObservation);
      for await(const chunk of stream){
        if(streamCapture){try{streamCapture.mapped(chunk);}catch{streamCapture.error();}}
        if(chunk.type==='text-delta'){
          const first=chunk.text.length>0&&call.firstTextMs===null;
          if(first)call.firstTextMs=Math.round(performance.now()-start);
          call.textDeltas++;call.textChars+=chunk.text.length;text.push(chunk.text);
          if(first)onFirstText?.({callId:call.id,agentId:call.agentId,elapsedMs:call.firstTextMs});
        }
        // A delta is not an executable call: only a completed SDK block may enter pending.
        else if(gaugeSchemas.length&&chunk.type==='block-end'){
          assistantBlocks.set(chunk.index,chunk.block);
          if(chunk.block.type==='tool-call'){
            const {id,name,arguments:args}=chunk.block;
            toolBlocks.set(chunk.index,{id,name,arguments:args});
          }
        }
        else if(chunk.type==='usage')call.usage=chunk.usage;
        else if(chunk.type==='finish'){
          if(terminal)throw problem('MODEL_MULTIPLE_FINISH','模型返回重复终态');
          terminal=chunk.reason;call.finish=terminal.kind;
          if(gaugeSchemas.length)toolReplayState=chunk.replayState;
          const response=linmou?chunk.replayState?.response:undefined;
          if(response?.kind==='pi-ai'&&response.provider==='linmou'&&response.api==='openai-responses'&&
            typeof response.responseId==='string'&&/^[A-Za-z0-9][\w-]{0,199}$/u.test(response.responseId))call.responseId=response.responseId;
          if(packet.signal?.aborted||terminal.kind==='aborted')throw problem('MODEL_CANCELLED','OFFICIAL_MODEL_ABORTED',packet.signal?.reason);
          if(terminal.kind==='max-tokens'&&!packet.controlledContinuation)throw problem('MODEL_OUTPUT_BUDGET_EXHAUSTED','结构输出达到预算，不能提交截断JSON',terminal);
          if(terminal.kind==='max-tokens'&&packet.controlledContinuation)continue;
          if(terminal.kind==='tool-calls'&&gaugeSchemas.length)continue;
          if(terminal.kind!=='stop'){
            const original=terminal.failure??terminal;
            throw problem(original.code??'OFFICIAL_MODEL_FAILED',original.message??'OFFICIAL_MODEL_FAILED',original);
          }
        }
      }
      if(packet.signal?.aborted)throw problem('MODEL_CANCELLED','OFFICIAL_MODEL_ABORTED',packet.signal.reason);
      if(!terminal)throw problem('OFFICIAL_MODEL_NO_FINISH','官方流缺少正式终态');
      if(!call.textChars&&!toolBlocks.size)throw problem('MODEL_EMPTY_OUTPUT','Model ended without visible response text');
      if(call.reasoning)call.reasoning.providerAccepted=true;
      call.finished=true;call.responseText=text.join('');return {text:call.responseText,
        ...(toolBlocks.size?{toolCalls:[...toolBlocks.values()]}:{}),
        ...(toolBlocks.size&&toolReplayState?{gaugeToolAssistant:{content:[...assistantBlocks.entries()].sort(([a],[b])=>a-b).map(([,block])=>block),
          replayState:toolReplayState}}:{}),
        ...(packet.controlledContinuation?{finishReason:terminal.kind==='max-tokens'?'max_tokens':'stop'}:{}),
        ...((packet.controlledContinuation||packet.observeTokenUsage)&&call.usage?{usage:call.usage}: {})};
    }catch(error){if(text.length)call.partialResponseText=text.join('');call.cancelled=packet.signal?.aborted===true||error.code==='MODEL_CANCELLED';call.error=recordedError(error);
      if(packet.controlledContinuation&&call.usage)error.usage=call.usage;throw error;}
    finally{
      streamCapture?.finish();
      if(providerUsage&&providerUsage.state!=='observer-error')providerUsage.state=
        providerUsage.dispatches.length&&providerUsage.dispatches.every(row=>row.observations.length)?'observed':'missing';
      call.endedAt=new Date().toISOString();call.durationMs=Math.round(performance.now()-start);onCall(call);
    }
  },close:async()=>{previousText.clear();}};
  return backend;
}


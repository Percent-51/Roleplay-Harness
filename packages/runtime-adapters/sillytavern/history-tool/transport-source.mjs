import {fail} from './budget.mjs';
/** Build-only extraction of actual stock tool decoding. No second tool registry. */
export function buildOwnedResponseDecoder(toolBody,{openaiBody,reasoningBody,utilsBody}={}){
  const take=(body,start,end)=>{const a=body?.indexOf(start),b=body?.indexOf(end,a+start.length);if(!(a>=0&&b>a)||body.indexOf(start,a+start.length)>=0)throw fail('ST_HISTORY_DECODER_DRIFT','原provider decoder锚漂移:'+start);return body.slice(a,b);};
  const parse=take(toolBody,'    static parseToolCalls(', '    static #applyToolCallDelta(');
  const apply=take(toolBody,'    static #applyToolCallDelta(', '    static isToolCallingSupported(');
  const get=take(toolBody,'    static #getToolCallsFromData(', '    static hasToolCalls(');
  const sources=take(openaiBody,'export const chat_completion_sources = {','const character_names_behavior = {');
  const streamReply=take(openaiBody,'export function getStreamingReply(', '/**\n * parseChatCompletionLogprobs');
  const reasoning=take(reasoningBody,'export function extractReasoningFromData(', '/**\n * Extracts encrypted reasoning signature');
  const isData=take(utilsBody,'export function isDataURL(', '/**\n * Gets the size of an image');
  return `// Fixed derived stock provider functions. Each actual response is normalized once by its Node owner.
${sources}
${isData}
${streamReply}
${reasoning}
const oai_settings={show_thoughts:false,chat_completion_source:'custom'};
class ToolManager {
static #INPUT_DELTA_KEY='__input_json_delta';
static isToolCallingSupported(){return true;}
${parse}${apply}${get}
static take(data){return this.#getToolCallsFromData(data);}
}
export function decodeOwnedResponse({stream,text,body={}}) {
 const source=body.chat_completion_source??'custom',show=body.include_reasoning===true;
 if(!stream){const data=JSON.parse(text);if(data.error)throw Object.assign(new Error(data.error.message??String(data.error)),{code:data.error.code??'ST_HISTORY_PROVIDER_ERROR'});const calls=ToolManager.take(data)??[],reasoning=extractReasoningFromData(data,{mainApi:'openai',chatCompletionSource:source,ignoreShowThoughts:show});return {data,calls,reasoning:reasoning||null};}
 const toolCalls=[],state={reasoning:'',images:[],signature:'',toolSignatures:{}};let done=false;
 for(const frame of text.split(/\\r?\\n\\r?\\n/)){const raw=frame.split(/\\r?\\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\\n');if(!raw)continue;if(raw==='[DONE]'){done=true;continue;}const parsed=JSON.parse(raw);if(parsed.error)throw Object.assign(new Error(parsed.error.message??String(parsed.error)),{code:parsed.error.code??'ST_HISTORY_PROVIDER_ERROR'});getStreamingReply(parsed,state,{chatCompletionSource:source,overrideShowThoughts:show});ToolManager.parseToolCalls(toolCalls,parsed,state.toolSignatures);}
 if(!done)throw Object.assign(new Error('原stream未完整DONE，不能给toolresponse资格'),{code:'ST_HISTORY_RESPONSE_INCOMPLETE'});return {data:toolCalls,calls:ToolManager.take(toolCalls)??[],reasoning:state.reasoning||null};
}
`;
}
/** Only the original RPC closure can return the delivered record. This accessor never enters JSON. */
export function projectHistoryRpcOwner(source){
  const anchor='    ack(auth, receipt) {',addition=`    cancelHistoryDelivered(value, runId) {
      match(identity, value);
      for (const record of requests.values()) if (record.delivered && ['playSubmit', 'playAction'].includes(record.command.method)) record.historyCancel = { runId, error: fail('ST_HISTORY_CANCELLED', '原同笔playCancel已取消该delivered行动') };
    },
    readHistoryDelivered(auth, requestId) {
      authenticated(auth);
      const matches = [...requests.values()].filter(record => record.delivered && record.documentId === auth.documentId && ['playSubmit', 'playAction'].includes(record.command.method) && record.command.input?.requestId === requestId);
      if (matches.length !== 1) throw fail('ST_HISTORY_RPC_OWNER', '需要准确原delivered command，不能由requestId授票');
      return matches[0];
    },
`;
  if(source.split(anchor).length!==2)throw fail('ST_HISTORY_RPC_DRIFT','原RPC owner锚漂移');return source.replace(anchor,addition+anchor);
}
/** Delegate old envelopes verbatim. New finite family stays inside the original prepare route. */
export function projectHistoryMemoryHandler(source){
  const signature='export function createStUnifiedMemoryBridgeHandler({ binding, originalOnBridge, originalBeforeProxy, readBody, getIdentity }) {';
  const call='      const value = await binding.invoke(method, args, { ...current.identity, documentId: current.documentId }, async () => {';
  if(source.split(signature).length!==2||source.split(call).length!==2)throw fail('ST_HISTORY_BRIDGE_DRIFT','原认证memory handler锚漂移');
  let body=source.replace(signature,signature.replace('getIdentity })','getIdentity, historyTool })'));
  body=body.replace(call,`      if (Object.hasOwn(args ?? {}, 'historyTool') && (method !== 'prepare' || !historyTool)) throw fail('ST_HISTORY_ENVELOPE', '显式historyTool仅新prepare使用');
      const selectedBinding = Object.hasOwn(args ?? {}, 'historyTool') ? historyTool : binding;
      finishHistoryReply = selectedBinding === historyTool ? historyTool.beginReply(args) : null;
      const value = await selectedBinding.invoke(method, args, { ...current.identity, documentId: current.documentId }, async () => {`);
  const start='    try {\n      const first = await authorize();',end='    }\n    return true;\n  };';
  if(body.split(start).length!==2||body.split(end).length!==2)throw fail('ST_HISTORY_BRIDGE_DRIFT','原reply尾锚漂移');
  body=body.replace(start,'    let finishHistoryReply = null;\n'+start).replace(end,'    } finally { finishHistoryReply?.(); }\n    return true;\n  };');
  return body;
}

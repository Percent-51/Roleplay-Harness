import { checkAbort } from './protocol.mjs';

export const MAX_OUTPUT_CONTINUATIONS=2;
const truncated=value=>['max_tokens','length','max-tokens'].includes(value);
export function addTokenUsage(left={},right={}) {
  const result={...left};
  for(const [key,value] of Object.entries(right??{})) {
    if(typeof value==='number')result[key]=(typeof result[key]==='number'?result[key]:0)+value;
    else if(value&&typeof value==='object'&&!Array.isArray(value))result[key]=addTokenUsage(result[key],value);
  }
  return result;
}
export function stitchOutput(left,right) {
  for(let n=Math.min(left.length,right.length);n>0;n--)if(left.endsWith(right.slice(0,n)))return left+right.slice(n);
  return left+right;
}
function safeClose(raw,role) {
  // JSON fragments cannot authorize state changes or masquerade as natural text.
  const natural=/^\s*(?:[\[{]|```)/u.test(raw)?'':raw;
  const end=Math.max(natural.lastIndexOf('。'),natural.lastIndexOf('！'),natural.lastIndexOf('？'),natural.lastIndexOf('\n'));
  return (end>=0?natural.slice(0,end+1):'')+(role==='actor'?'我先说到这里，稍后再继续。':'这段叙述暂时收住；已发生的事实保持不变，你可以继续选择下一步。');
}
export async function invokeWithContinuation({packet,invoke,role,signal,onContinuation=()=>{}}) {
  let result=await invoke(packet),body=result.text??'',usage=addTokenUsage({},result.usage),attempts=0;
  let reason=result.finishReason??result.finish_reason;
  if(!truncated(reason))return result;
  const evidence={role,attempts:0,status:'complete'};
  while(truncated(reason)&&attempts<MAX_OUTPUT_CONTINUATIONS) {
    checkAbort(signal);attempts++;
    try {
      const next=await invoke({...packet,continuation:{attempt:attempts,max:MAX_OUTPUT_CONTINUATIONS},messages:[...packet.messages,
        {role:'assistant',content:body},{role:'user',content:'从上段截断处继续，保持同一输出格式，只补尚未输出的尾部；不重写开头、不重复前文、不新增玩家选择或已采用行动。'}]});
      usage=addTokenUsage(usage,next.usage);
      if(typeof next.text!=='string'||!next.text.length) {
        evidence.status='stopped';evidence.reason='empty_continuation';break;
      }
      body=stitchOutput(body,next.text);result=next;reason=next.finishReason??next.finish_reason;
    } catch(error) {
      checkAbort(signal);
      if(['TURN_CANCELLED','MODEL_CANCELLED'].includes(error.code))throw error;
      usage=addTokenUsage(usage,error.usage);
      evidence.status='stopped';evidence.reason='continuation_error';evidence.error={code:error.code??error.name,message:error.message};break;
    }
  }
  if(truncated(reason)&&evidence.status==='complete'){evidence.status='stopped';evidence.reason='continuation_limit';}
  evidence.attempts=attempts;
  if(evidence.status==='stopped')body=safeClose(body,role);
  if(attempts)onContinuation({...evidence,usage});
  return {...result,text:body,...(Object.keys(usage).length?{usage}:{}),...(attempts?{outputContinuation:evidence}:{})};
}

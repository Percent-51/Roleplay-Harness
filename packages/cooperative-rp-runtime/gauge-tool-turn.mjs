import {createGaugeTools} from './gauge-tools.mjs';
import {checkAbort,copy,fail} from './protocol.mjs';
import {addTokenUsage} from './output-continuation.mjs';

const denied=(code,message,path='call')=>({ok:false,error:{code,message,path}});

/** 请求私有 pending；不拥有保存态或正文的改写权。 */
export function createGaugeToolTurn(work,owner){
  const surface=createGaugeTools(work);
  if(!surface.tools.length)return undefined;
  const calls=new Map(),receipts=[];
  return {tools:surface.tools,receipts,async invoke({packet,dispatch,countDispatch,signal}){
    let next=packet,body='',usage={},conversation=[...(packet.gaugeToolConversation??[])];
    for(;;){
      checkAbort(signal);
      const response=await dispatch(next);
      body+=response.text??'';
      // Each dispatch already contributes to the runtime's authoritative usage ledger.
      usage=addTokenUsage(usage,response.usage);
      if(!response.toolCalls?.length)return {...response,text:body,...(Object.keys(usage).length?{usage}: {})};
      const results=[];
      for(const call of response.toolCalls){
        if(typeof call.id!=='string'||!call.id)fail('GAUGE_TOOL_CALL_INVALID','标准工具调用须有非空 id');
        const validated=surface.validateCall({name:call.name,arguments:call.arguments});
        const key=JSON.stringify([packet.agentId,call.id]),signature=JSON.stringify([call.name,call.arguments]);
        const prior=calls.get(key);
        let result;
        if(prior)result=prior.signature===signature?prior.result:denied('GAUGE_TOOL_CALL_ID_CONFLICT','相同调用 id 不得改变参数');
        else{
          result=validated;
          if(!result.ok&&result.error.path==='arguments.target'&&result.error.code==='GAUGE_SOURCE_UNDECLARED')
            result={...result,error:{...result.error,message:'该量未被本作品声明'}};
          if(result.ok&&packet.agentId!=='narrate')result=denied('GAUGE_TOOL_ROLE_DENIED','只有主笔可提议记账');
          if(result.ok&&owner.resonanceSettlement)result=denied('GAUGE_TOOL_SETTLED','本回合事实已封存，不能追加记账');
          if(result.ok){
            owner.gaugeProposals=[...(owner.gaugeProposals??[]),copy(result.proposal)];
            result={...result,status:'pending'};
          }
          calls.set(key,{signature,result});
        }
        receipts.push({agentId:packet.agentId,callId:call.id,result:copy(result)});
        results.push({callId:call.id,result:copy(result)});
      }
      conversation.push({text:response.text??'',toolCalls:copy(response.toolCalls),results,
        ...(response.gaugeToolAssistant?{assistant:copy(response.gaugeToolAssistant)}:{})});
      countDispatch();
      next={...packet,gaugeToolConversation:copy(conversation)};
    }
  }};
}

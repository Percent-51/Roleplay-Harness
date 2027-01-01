import {isDeepStrictEqual} from 'node:util';
const fail=code=>{throw Object.assign(new Error(code),{code});};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());

/** Three matching facts: current parent turn, original ticket terminal, and
 * the same authenticated native cancellation receipt. No grant writes. */
export function verifyDshAuthorCancelledStage(stage,native,guide,receipt){
  const turn=stage?.authorTurn,sequence=Number(turn?.slice(9));
  if(!/^dialogue:[1-9]\d*$/u.test(turn??'')||!Number.isSafeInteger(sequence)||!stage.attempted||
      native?.closed!==true||native.terminal?.id!==stage.ticket.id||native.terminal.sessionId!==stage.ticket.sessionId||
      native.terminal.status!=='failed'||native.terminal.connectionClosed!==true||native.terminal.agentDisposed!==true||native.terminal.ownerRevoked!==true||
      native.terminal.nativeOutcome?.status!=='failed'||native.terminal.nativeOutcome.cancelled!==true||
      native.terminal.nativeOutcome.cancelReason!=='user'||native.terminal.nativeOutcome.agentDisposed!==true||
      guide?.busy!==false||guide.blocked!==false||guide.sequence!==sequence||guide.cancellation?.turn!==turn||guide.cancellation.status!=='cancelled'||
      !exact(receipt,['turn','status','cancelRequested'])||receipt.turn!==turn||receipt.status!=='cancelled'||receipt.cancelRequested!==true)
    fail('DSH_AUTHOR_CANCEL_NOT_VERIFIED');
  return Object.freeze({turn,sessionId:stage.ticket.sessionId,verified:true});
}

/** 原普通FIFO；仅取消/查询旁路。回报失败独立保存，输入收尾才交付。
 * 原调用/解析错误已成功回报时，仍按旧合同保同stdin继续。 */
export async function runDshAuthorCommandStream({lines,execute,onError,isEnded=()=>false}){
  let normal=Promise.resolve(),firstError,inputError;
  const commandStreamErrors=[],reportingErrors=[];
  const capture=async error=>{
    firstError??=error;commandStreamErrors.push(error);
    reportingErrors.push(...(error.commandReportingErrors??[]));
    try{await onError(error);}catch(reportingError){reportingErrors.push(reportingError);}
  };
  // 每个任务在自己的Promise内即时接收失败；队尾始终可续，不悬空拒绝。
  const invoke=async(input,queued=false)=>{
    try{if(!queued||!isEnded())await execute(input);}catch(error){await capture(error);}
  };
  try{
    for await(const line of lines){
      if(isEnded())break;
      let input;try{input=typeof line==='string'?JSON.parse(line):line;}catch(error){await capture(error);continue;}
      if(['cancel-author','read-author-cancel'].includes(input?.command))await invoke(input);
      else normal=normal.then(()=>invoke(input,true));
    }
  }catch(error){inputError=error;await capture(error);}
  finally{await normal;}
  if(reportingErrors.length||inputError){
    throw Object.assign(firstError,{commandStreamErrors,reportingErrors,...(inputError&&{inputError})});
  }
}

import {isDeepStrictEqual} from 'node:util';
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());

/** Same native registry, same original record. A cancellation receipt does not
 * release an author grant or recover another native IPC request. */
export function createDshAuthorCancellationRegistry(){
  const operations=new WeakMap();
  const view=operation=>Object.freeze({projectId:operation.record.projectId,descriptionId:operation.record.descriptionId,
    turn:operation.turn,sessionId:operation.sessionId,status:operation.status,cancelRequested:operation.requested});
  function find(record,input){
    if(!exact(input,['operation','projectId','descriptionId','openingGuideTurn'])||
      input.projectId!==record.projectId||input.descriptionId!==record.descriptionId)
      fail('DSHT_AUTHOR_CANCEL_SCOPE','取消请求不是本次原作者项目和描述');
    const operation=operations.get(record);
    if(!operation||operation.turn!==input.openingGuideTurn)fail('DSHT_AUTHOR_CANCEL_STALE','取消请求不是当前原作者回合');
    return operation;
  }
  function request(operation){
    if(operation.cancelError)throw operation.cancelError;
    if(!['running','requested'].includes(operation.status))return view(operation);
    operation.requested=true;operation.status='requested';
    if(operation.control&&!operation.sent){
      operation.sent=true;
      try{const value=operation.control.cancel();if(value?.requested!==true)throw new Error('原作者取消未给请求见证');}
      catch(error){operation.cancelError=error;throw error;}
    }
    return view(operation);
  }
  return Object.freeze({
    begin(record,turn){
      if(!/^dialogue:[1-9]\d*$/u.test(turn??''))fail('DSHT_AUTHOR_CANCEL_SCOPE','只登记本次自然制作回合');
      const previous=operations.get(record);
      if(previous&&['running','requested','cleanup_unknown'].includes(previous.status))fail('DSHT_AUTHOR_CANCEL_BUSY','原作者取消或释放仍未闭合');
      const operation={record,turn,sessionId:null,status:'running',requested:false,sent:false,control:null,cancelError:null};
      operations.set(record,operation);
      return Object.freeze({
        bind(control,expectedSessionId){
          if(operations.get(record)!==operation||operation.control||control?.sessionId!==expectedSessionId||typeof control?.cancel!=='function')
            fail('DSHT_AUTHOR_CANCEL_SCOPE','原取消控制未绑定本次准确作者 Session');
          operation.control=control;operation.sessionId=expectedSessionId;
          if(operation.requested)request(operation);
        },
        finish(primary,releaseError){
          if(releaseError){operation.status='cleanup_unknown';return view(operation);}
          const aborted=primary?.code==='DSHT_CREATOR_AGENT_INCOMPLETE'&&primary.cause?.kind==='aborted'&&primary.cause.reason?.kind==='user';
          const cancelled=operation.sent&&!operation.cancelError&&(primary?.code==='DSHT_CREATOR_AGENT_CANCELLED'||aborted);
          operation.status=cancelled?'cancelled':primary?'failed':'completed';return view(operation);
        },
      });
    },
    cancel(record,input){return request(find(record,input));},
    read(record,input){return view(find(record,input));},
  });
}

import { MODEL_DEFAULT_ENDPOINT, validateModelDefaultRequest, projectModelDefaultState } from './normal-model-application-wire.mjs';
const failure = (code,status=400) => Object.assign(new Error(code),{code,statusCode:status});
const messages = { AUTH_REQUIRED:'请通过本实例的登录入口重新连接。',ORIGIN_FORBIDDEN:'请求来源不受信任。',MODEL_DEFAULT_PERMISSION:'当前连接没有模型默认设置权限。',MODEL_DEFAULT_INPUT:'模型默认请求格式无效。',MODEL_DEFAULT_RETIRED:'模型默认接口已停止新操作。',NORMAL_MODEL_CONFLICT:'默认配置已改变，请重读后再提交。',NORMAL_MODEL_CATALOG:'该选择不在当前模型目录中。',NORMAL_MODEL_BUSY:'上一笔模型操作尚未结束。' };
const own = (value,key) => Object.getOwnPropertyDescriptor(value ?? {},key)?.value;
/** One exact route on the original webServer; no new connection or server. */
export function createNormalModelApplicationHttp({ owner,instanceId,connection,assertAuthorized,maxBodyBytes=16384,onDiagnostic=()=>{} }={}) {
  if (!owner || ['read','saveDefault','applyDefault','status','retire'].some(key=>typeof owner[key]!=='function')
    || typeof instanceId!=='string' || !instanceId || typeof connection?.requestRejection!=='function' || typeof assertAuthorized!=='function'
    || !Number.isSafeInteger(maxBodyBytes) || maxBodyBytes<1) throw new TypeError('MODEL_DEFAULT_REAL_OWNER_REQUIRED');
  let lifecycle='active',retirement,firstFailure;
  const pending=new Set();let errorOrder=0;
  const authorized=(request,action,phase)=>{ if(assertAuthorized({request,instanceId,action,phase})!==true) throw failure('MODEL_DEFAULT_PERMISSION',403); };
  const handler=async(request,response,accepted)=>{
    let action=null,granted=false;
    const replied=Promise.withResolvers();replied.promise.catch(()=>{});
    const send=(status,body)=>{
      if(response.destroyed===true||response.closed===true)return;
      response.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});
      response.end(JSON.stringify(body),()=>replied.resolve());
    };
    const responseError=error=>replied.reject(error);
    const responseClose=()=>{if(response.writableFinished!==true)replied.reject(failure('MODEL_DEFAULT_REPLY_CLOSED',500));};
    response.on?.('error',responseError);response.on?.('close',responseClose);
    if(response.destroyed===true||response.closed===true)responseClose();
    try {
      if(!accepted)throw failure('MODEL_DEFAULT_RETIRED',503);
      const denied=connection.requestRejection(request);if(denied!==undefined)throw failure(denied===401?'AUTH_REQUIRED':'ORIGIN_FORBIDDEN',denied);
      let url;try{url=new URL(request.url,'http://runtime.invalid');}catch{throw failure('MODEL_DEFAULT_INPUT');}
      if(url.pathname!==MODEL_DEFAULT_ENDPOINT||url.search)throw failure('MODEL_DEFAULT_NOT_FOUND',404);
      if(request.method!=='POST')throw failure('MODEL_DEFAULT_METHOD',405);
      const headers=request.headers??{};
      let origin=headers.origin;
      if(origin===undefined&&headers.referer!==undefined){try{origin=new URL(headers.referer).origin;}catch{origin=null;}}
      if(headers['sec-fetch-site']==='cross-site')throw failure('ORIGIN_FORBIDDEN',403);
      if(origin!==undefined){let same=false;try{same=origin!==null&&origin!=='null'&&new URL(origin).origin===new URL(`${request.socket?.encrypted?'https':'http'}://${headers.host}`).origin;}catch{}
        if(!same)throw failure('ORIGIN_FORBIDDEN',403);}
      if(!/^application\/json(?:\s*;|$)/i.test(headers['content-type']??''))throw failure('MODEL_DEFAULT_MEDIA',415);
      const chunks=[];let size=0;
      for await(const chunk of typeof request.iterator==='function'?request.iterator({destroyOnReturn:false}):request){const bytes=Buffer.from(chunk);size+=bytes.length;
        if(size>maxBodyBytes){request.resume?.();throw failure('MODEL_DEFAULT_SIZE',413);}chunks.push(bytes);}
      let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw failure('MODEL_DEFAULT_INPUT');}
      validateModelDefaultRequest(input,instanceId);action=input.action;authorized(request,action,'admission');granted=true;
      const value=action==='readDefault'?await owner.read():action==='saveDefault'
        ?await owner.saveDefault({selection:input.selection,expectedRevision:input.expectedRevision})
        :await owner.applyDefault({expectedRevision:input.expectedRevision});
      send(200,{ok:true,value:projectModelDefaultState(value)});
    } catch(error){
      if(accepted){accepted.failure=error;accepted.failureOrder=++errorOrder;if(lifecycle==='retiring')firstFailure??=error;}
      try{onDiagnostic({error,operation:action,instanceId});}catch{}
      const originalCode=own(error,'code');const code=typeof originalCode==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(originalCode)?originalCode:'MODEL_DEFAULT_FAILED';
      const explicit=own(error,'statusCode');const status=Number.isInteger(explicit)?explicit:code==='NORMAL_MODEL_CONFLICT'?409:code==='NORMAL_MODEL_BUSY'?409:500;
      let state;if(granted)try{state=projectModelDefaultState(owner.status());}catch{}
      try{send(status,{ok:false,error:{code,message:messages[code]??'模型默认操作失败；请重读实际状态，勿自动重试。'},...(state?{state}:{})});}
      catch(replyError){replied.reject(replyError);}
    }
    try{await replied.promise;}catch(error){if(accepted&&!accepted.failure){accepted.failure=error;accepted.failureOrder=++errorOrder;}if(lifecycle==='retiring')firstFailure??=error;try{onDiagnostic({error,operation:action,instanceId,phase:'reply'});}catch{}throw error;}
    finally{response.off?.('error',responseError);response.off?.('close',responseClose);if(accepted)pending.delete(accepted);}
  };
  const completeHandler=(request,response)=>{
    const row=lifecycle==='active'?{}:undefined;
    if(row)pending.add(row);
    // Install reply terminal listeners synchronously, before body/business can yield.
    const promise=handler(request,response,row);
    if(row)row.promise=promise;
    return promise;
  };
  return {handler:completeHandler,status:()=>({lifecycle,pending:pending.size}),
    retire(){if(retirement)return retirement;if(lifecycle==='retired')return Promise.resolve();lifecycle='retiring';firstFailure=[...pending].filter(row=>row.failure).sort((a,b)=>a.failureOrder-b.failureOrder)[0]?.failure;
      retirement=(async()=>{await Promise.allSettled([...pending].map(row=>row.promise));if(firstFailure)throw firstFailure;await owner.retire();lifecycle='retired';})().finally(()=>{retirement=undefined;});return retirement;}};
}

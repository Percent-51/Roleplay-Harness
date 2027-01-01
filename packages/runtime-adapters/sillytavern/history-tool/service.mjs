import http from 'node:http';
import {gunzipSync} from 'node:zlib';
import {fail} from './budget.mjs';
export const HISTORY_SUBTOKEN_HEADER='x-st-history-subrequest';
const route='/api/backends/chat-completions/generate';
/** New explicit usage only. Old native/memory proxy receives every request without our subtoken unchanged. */
export function wrapHistoryDispatchServiceFactory({owner,serviceFactory,requestImpl=http.request}={}){
  if(!owner||typeof serviceFactory!=='function')throw fail('ST_HISTORY_SERVICE','须真实同childowner和原serviceFactory');
  return options=>{const service=serviceFactory(options),originalHandle=service.handle.bind(service),assertDocument=options.assertMemoryDocument;
    if(typeof assertDocument!=='function')throw fail('ST_HISTORY_SERVICE','原ST document同步租约未供');
    service.handle=async function(request,response){const url=new URL(request.url,this.baseUrl),subtoken=request.headers[HISTORY_SUBTOKEN_HEADER];
      if(!subtoken||request.method!=='POST'||url.pathname!==route)return originalHandle(request,response);
      if(request.headers.host!==`127.0.0.1:${this.port}`){response.writeHead(403).end();return;}
      try{if(!await this.beforeProxy(request,response,url))return;const identity=owner.identityForDispatch(subtoken,request.headers['x-managed-document']);
        const guard=async()=>{if(request.aborted||response.destroyed)throw fail('ST_HISTORY_DOCUMENT','原请求已取消');let status=200,text='';const probe={setHeader(){},writeHead(code){status=code;return this;},end(value=''){text+=value;return this;}};
          if(!await this.beforeProxy(request,probe,url))throw fail('ST_HISTORY_DOCUMENT','原native API拒');const auth=Object.create(request);Object.defineProperty(auth,'method',{value:'GET'});await this.onBridge(auth,probe,new URL('/__managed/command',this.baseUrl));const command=JSON.parse(text);
          if(status!==200||command.operation!=='open'||command.workId!==identity.workId||command.sessionId!==identity.sessionId)throw fail('ST_HISTORY_DOCUMENT','原command与同笔文档不符');assertDocument(identity);};
        const chunks=[];for await(const chunk of request)chunks.push(Buffer.from(chunk));const encodedBody=Buffer.concat(chunks),body=JSON.parse((request.headers['content-encoding']==='gzip'?gunzipSync(encodedBody):encodedBody).toString('utf8'));
        await owner.dispatch({subtoken,identity,body,encodedBody,guard,assertLive(){assertDocument(identity);if(request.aborted||response.destroyed)throw fail('ST_HISTORY_DOCUMENT','原最后start已取消');},start(){
          const headers={...request.headers,host:`127.0.0.1:${service.nativePort}`,'accept-encoding':'identity',cookie:service.cookies.upstream(request.headers.cookie)};delete headers[HISTORY_SUBTOKEN_HEADER];
          const completion=Promise.withResolvers();const upstream=requestImpl(`${service.nativeUrl}${request.url}`,{method:request.method,headers},result=>{
            const observed=[],replyHeaders={...result.headers};if(replyHeaders['set-cookie'])replyHeaders['set-cookie']=service.cookies.browser(replyHeaders['set-cookie']);
            delete replyHeaders['x-frame-options'];delete replyHeaders['cross-origin-embedder-policy'];delete replyHeaders['cross-origin-opener-policy'];delete replyHeaders['cross-origin-resource-policy'];replyHeaders['content-security-policy']="frame-ancestors 'self' http://127.0.0.1:* http://localhost:*";replyHeaders['referrer-policy']='no-referrer';
            result.on('data',chunk=>observed.push(Buffer.from(chunk)));result.once('end',()=>completion.resolve({status:result.statusCode,text:Buffer.concat(observed).toString('utf8')}));result.once('error',error=>completion.reject(error));result.once('aborted',()=>completion.reject(fail('ST_HISTORY_RESPONSE_INCOMPLETE','原上游响应中止')));response.writeHead(result.statusCode,replyHeaders);result.pipe(response);
          });
          upstream.once('error',error=>{completion.reject(error);if(!response.headersSent)response.writeHead(502);response.end('ST_NATIVE_UNAVAILABLE');});
          const cancel = () => {owner.cancel(identity);completion.reject(fail('ST_HISTORY_CANCELLED','原下游已取消，upstream终态不授tool资格'));upstream.destroy();};
          request.once('aborted',cancel);response.once('close',()=>{if(!response.writableEnded)cancel();});upstream.end(encodedBody);return {terminal:completion.promise};
        }});
      }catch(error){if(!response.headersSent)response.writeHead(409,{'Content-Type':'application/json','Cache-Control':'no-store'});response.end(JSON.stringify({error:{code:error.code??'ST_HISTORY_DISPATCH',message:error.message}}));}
    };return service;
  };
}

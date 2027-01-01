import { randomUUID } from 'node:crypto';
const fail=(code,message)=>Object.assign(new Error(message),{code});
const scopeKey=scope=>JSON.stringify([scope?.instanceId,scope?.workspaceId,scope?.runtimeId,scope?.workId,scope?.sessionId,scope?.branchId]);
/** Private same-child port; no HTTP read response grants final provider start. */
export function createStChatProofPort({owner,assertTrustedParent,coordinateWorkspace,leaseMilliseconds=5000}){
  if(!owner||typeof assertTrustedParent!=='function'||typeof coordinateWorkspace!=='function'||!Number.isSafeInteger(leaseMilliseconds)||leaseMilliseconds<=0)throw new TypeError('trusted workspace/account coordinator required');
  const leases=new Map(),generateBindings=new WeakMap(),attemptedRequests=new WeakSet();let retiring=false;
  const trusted=(request,input)=>{if(retiring)throw fail('ST_CHAT_PORT_RETIRED','原chat proof端口已退休');if(assertTrustedParent(request,input)!==true)throw fail('ST_CHAT_PORT_PERMISSION','原trusted parent未批准');if(input.generation!==owner.generation)throw fail('ST_CHAT_LEASE_GENERATION','原child代际不匹配');};
  const release=lease=>{if(lease.released)return;lease.released=true;clearTimeout(lease.timer);leases.delete(lease.id);lease.finish();};
  return Object.freeze({
    async acquire(request,input){
      trusted(request,input);
      let acquired,rejected;const ready=new Promise((resolve,reject)=>{acquired=resolve;rejected=reject;});
      const coordinated=coordinateWorkspace(input.scope,async()=>{
        const operation=owner.runAccount(request,async()=>{
          try{
            trusted(request,input);const proof=await owner.captureInOperation(request,input.scope);if(input.expectedRevision!==undefined&&proof.revision!==input.expectedRevision)throw fail('ST_CHAT_SOURCE_STALE','原prepared来源版本已变化');
            let finish;const held=new Promise(resolve=>{finish=resolve;});
            const lease={id:randomUUID(),deadline:performance.now()+leaseMilliseconds,request,scope:scopeKey(input.scope),generation:owner.generation,proof,finish,context:owner.captureFence(request),released:false};
            lease.timer=setTimeout(()=>release(lease),leaseMilliseconds);lease.timer.unref?.();leases.set(lease.id,lease);
            acquired(Object.freeze({leaseId:lease.id,generation:lease.generation,revision:proof.revision,scope:proof.scope}));await held;
          }catch(error){rejected(error);throw error;}
        });
        // Retain failures without an unhandled rejected account operation.
        await operation;
      });
      Promise.resolve(coordinated).catch(rejected);return ready;
    },
    startWithLease(request,input,start){
      trusted(request,input);const lease=leases.get(input.leaseId);
      if(!lease||lease.released)throw fail('ST_CHAT_LEASE_EXPIRED','原末发lease不存在或已释放');
      if(performance.now()>=lease.deadline){release(lease);throw fail('ST_CHAT_LEASE_EXPIRED','原末发lease已过期');}
      try{
        if(lease.request.user.directories.root!==request?.user?.directories?.root||lease.scope!==scopeKey(input.scope)||lease.generation!==input.generation||typeof start!=='function')throw fail('ST_CHAT_LEASE_SCOPE','原末发scope/account不匹配');
        return lease.context(()=>{lease.proof.assertCurrent();trusted(request,input);return start();});
      }finally{release(lease);}
    },
    release(request,input){trusted(request,input);const lease=leases.get(input.leaseId);if(!lease)return false;if(lease.scope!==scopeKey(input.scope)||lease.request.user.directories.root!==request?.user?.directories?.root)throw fail('ST_CHAT_LEASE_SCOPE','原释放scope/account不匹配');release(lease);return true;},
    beginRetire(){retiring=true;for(const lease of leases.values())release(lease);},
    bindGenerateRequest(request,input){trusted(request,input);if(attemptedRequests.has(request)||generateBindings.has(request))throw fail('ST_CHAT_PROVIDER_ALREADY_ATTEMPTED','本笔末发已登记/已尝试');if(!leases.has(input.leaseId))throw fail('ST_CHAT_LEASE_EXPIRED','原末发lease不存在');generateBindings.set(request,Object.freeze({...input,scope:Object.freeze({...input.scope})}));},
    providerStart(request,start){const input=generateBindings.get(request);if(!input){if(attemptedRequests.has(request))throw fail('ST_CHAT_PROVIDER_ALREADY_ATTEMPTED','本笔末发已尝试，不自动重投');return start();}generateBindings.delete(request);attemptedRequests.add(request);return this.startWithLease(request,input,start);},
    activeCount:()=>leases.size,
    capabilities:Object.freeze({privateLease:true,actualGenerateCaller:false}),
  });
}

let current=null;
export function configureStChatProofPort(configuration){if(current)throw fail("ST_CHAT_PORT_CONFIGURED","原chat proof端口已配置");current=createStChatProofPort(configuration);return current;}
export function stChatProviderStart(request,start){return current?current.providerStart(request,start):start();}

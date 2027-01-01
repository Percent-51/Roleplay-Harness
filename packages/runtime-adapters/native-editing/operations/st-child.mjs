import { createStNativeOperationAuthority } from './st-account/authority.mjs';
import { configureStNativeOperationAuthority, createOriginalStOperationWriter } from './st-account/runtime.mjs';
import { createStNativeOperationReaders, listStApprovedOperationResources } from './st-account/readers.mjs';
import { createStNativeOperationOwner } from './st-owner.mjs';
import { createNativeOperationService } from './service.mjs';

/** Build-injected child factory. Authentication and browser registration are private Node inputs. */
export function createStNativeOperationsChild({ editingAuthority, instanceId, generation, assertAuthorized,
  originalHandlers, readWorldInfoFile, readCharacterData, getEditorForRequest, readApprovedResources, getBrowserOwner } = {}) {
  if (typeof getEditorForRequest !== 'function' || typeof readApprovedResources !== 'function'
    || typeof assertAuthorized !== 'function') throw new TypeError('actual child editor, approved resources and authenticated permission required');
  const readers = createStNativeOperationReaders({ readWorldInfoFile, readCharacterData });
  const writerKinds = ['settings','worldbook','preset', ...(typeof originalHandlers?.card === 'function' ? ['card'] : [])];
  const writers = Object.fromEntries(writerKinds.map(kind => [kind,
    createOriginalStOperationWriter({ handler: originalHandlers?.[kind], kind })]));
  const account = createStNativeOperationAuthority({ editingAuthority, instanceId, generation, assertAuthorized, readers, writers });
  configureStNativeOperationAuthority(account);
  const owner = createStNativeOperationOwner({ account, editor: getEditorForRequest, getBrowserOwner, assertAuthorized,
    async readApprovedResources(request, scope) {
      return listStApprovedOperationResources(request, await readApprovedResources(request, scope));
    } });
  const services = new Map();
  const serviceFor = request => {
    const root = editingAuthority.accountRoot(request), handle = request.user?.profile?.handle;
    if (request.user?.profile?.enabled !== true || typeof handle !== 'string' || !handle) throw new Error('original authenticated child principal required');
    const key = JSON.stringify([generation, root, handle]);
    if (!services.has(key)) services.set(key, createNativeOperationService({ owner }));
    return services.get(key);
  };
  let open = true;
  const pending = new Set(), failures = [];
  const invoke = (action, request, input) => {
    if (!open) return Promise.reject(Object.assign(new Error('原操作child已退休'), {code:'NATIVE_OPERATION_CLOSED'}));
    let lease;
    try { lease = account.createDrainLease(); }
    catch (error) { return Promise.reject(error); }
    const operation = lease.run(() => {
      const service = serviceFor(request), context = { request,
        assertAuthorized(phase) { if (assertAuthorized({request,scope:action==='readOperations'?input:input.scope,operation:action,phase}) !== true)
          throw Object.assign(new Error('原操作认证权限未批准'), {code:'NATIVE_OPERATION_PERMISSION'}); return true; } };
      return action === 'readOperations' ? service.readOperations(input,{context}) : service.operate(input,{context});
    }).finally(() => lease.close());
    pending.add(operation);operation.then(()=>pending.delete(operation),error=>{pending.delete(operation);failures.push(error);});
    return operation;
  };
  return Object.freeze({contract:'st-native-operations-child@1',instanceId,generation,account,
    readOperations:(request,scope)=>invoke('readOperations',request,scope),operate:(request,input)=>invoke('operate',request,input),
    isCommittedFailure:error=>account.isCommittedFailure(error)||owner.isCommittedFailure(error)||[...services.values()].some(service=>service.isCommittedFailure(error)),
    isAppliedFailure:error=>owner.isAppliedFailure(error)||[...services.values()].some(service=>service.isAppliedFailure(error)),
    isUnknownFailure:error=>owner.isUnknownFailure(error)||[...services.values()].some(service=>service.isUnknownFailure(error)),
    beginRetire(){open=false;account.beginRetire();},
    async flush(){const results=await Promise.allSettled([...pending]);const failed=results.find(result=>result.status==='rejected');
      if(failed)throw failed.reason; if(failures.length)throw failures[0];await account.flush();},
    async retire(){open=false;account.beginRetire();const results=await Promise.allSettled([...pending]);const failed=results.find(result=>result.status==='rejected');
      if(failed)throw failed.reason;if(failures.length)throw failures[0];await account.retire();for(const service of services.values())service.retire();},
    inspect:()=>Object.freeze({open,pending:pending.size,account:account.inspect()}),
    readRecovery:()=>Object.freeze(failures.map(error=>Object.freeze({error}))),
    acknowledgeFailure(error, assertResolved) {
      if (open || pending.size || typeof assertResolved !== 'function' || assertResolved(error) !== true)
        throw Object.assign(new Error('原child失败尚未完成可信终态核证'), {code:'NATIVE_OPERATION_RECOVERY'});
      const index=failures.indexOf(error);
      if(index<0)throw Object.assign(new Error('不是本child记录的原失败'), {code:'NATIVE_OPERATION_RECOVERY'});
      if(account.hasFailure(error)) account.acknowledgeFailure(error,assertResolved);
      failures.splice(index,1);
    },
  });
}

export function createStNativeOperationsChildHandler(child, action) {
  if(child?.contract!=='st-native-operations-child@1'||!['readOperations','operate'].includes(action))throw new TypeError('configured child action required');
  return async(request,response,next)=>{try{const value=await child[action](request,action==='readOperations'?request.body?.scope:request.body);
    response.send({ok:true,value});}catch(error){if(response.headersSent)return next(error);
    const code=Object.getOwnPropertyDescriptor(error,'code')?.value;
    response.status(['NATIVE_OPERATION_STALE','NATIVE_OPERATION_CONFLICT'].includes(code)?409:400).send({ok:false,error:{code:typeof code==='string'?code:'ST_NATIVE_OPERATION_FAILED',
      message:'原ST操作失败，请读取当前实值核对。',...(child.isCommittedFailure(error)?{committed:true}:{}),...(child.isAppliedFailure(error)?{applied:true}:{}),...(child.isUnknownFailure(error)?{unknown:true}:{})}});}};
}

let configured = null;
/** Explicit trusted bootstrap; omission keeps the original child read/save routes. */
export function configureStNativeOperationsChild(configuration) {
  if (configured) throw Object.assign(new Error('原操作child已配置'), {code:'ST_OPERATION_CONFIGURED'});
  configured = createStNativeOperationsChild(configuration); return configured;
}
export function configuredStNativeOperationHandler(action) {
  if (!['readOperations','operate'].includes(action)) throw new TypeError('supported native operation action required');
  return (request,response,next) => configured
    ? createStNativeOperationsChildHandler(configured,action)(request,response,next) : response.sendStatus(404);
}

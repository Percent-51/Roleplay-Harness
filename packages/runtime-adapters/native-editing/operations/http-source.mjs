/** Build-only cumulative extension of the exact frozen receiver body. */
export function supplyNativeOperationsHttpSource({ source } = {}) {
  if (typeof source !== 'string') throw new TypeError('complete frozen editing HTTP source required');
  const replace = (before, after) => {
    if (source.split(before).length !== 2) throw new Error('native operation receiver anchor mismatch');
    source = source.replace(before, after);
  };
  replace("const keys = envelope?.action === 'read' ? ['action','scope'] : ['action','scope','revision','changes'];",
    "const keys = ['read','readOperations'].includes(envelope?.action) ? ['action','scope'] : envelope?.action === 'operate' ? ['action','scope','revision','operation'] : ['action','scope','revision','changes'];");
  replace("!['read','save'].includes(envelope.action)", "!['read','save','readOperations','operate'].includes(envelope.action)");
  replace("const value = action === 'read' ? await service.read(request,envelope.scope)\n        : await service.save(request,{scope:envelope.scope,revision:envelope.revision,changes:envelope.changes});",
    "const value = action === 'read' ? await service.read(request,envelope.scope)\n        : action === 'save' ? await service.save(request,{scope:envelope.scope,revision:envelope.revision,changes:envelope.changes})\n        : action === 'readOperations' ? await service.readOperations(request,envelope.scope)\n        : await service.operate(request,{scope:envelope.scope,revision:envelope.revision,operation:envelope.operation});");
  replace("...(ownData(error,'unknown') === true || service.isUnknownFailure?.(error) === true ? {unknown:true} : {})",
    "...(ownData(error,'unknown') === true || service.isUnknownFailure?.(error) === true ? {unknown:true} : {}),\n        ...(service.isAppliedFailure?.(error) === true ? {applied:true} : {}),\n        ...(typeof service.failureOperationId?.(error) === 'string' ? {operationId:service.failureOperationId(error)} : {})");
  replace("const statusOf = code => ['NATIVE_EDIT_CONFLICT','RPH_STORE_READ_CHANGED'].includes(code) ? 409",
    "const statusOf = code => ['NATIVE_OPERATION_STALE','NATIVE_OPERATION_TARGET','NATIVE_EDIT_CONFLICT','RPH_STORE_READ_CHANGED'].includes(code) ? 409");
  replace(": ['NATIVE_EDIT_PERMISSION','ORIGIN_FORBIDDEN'].includes(code) ? 403",
    ": ['NATIVE_OPERATION_PERMISSION','NATIVE_OPERATION_CONNECTION','NATIVE_OPERATION_CONFIRM_REQUIRED','NATIVE_EDIT_PERMISSION','ORIGIN_FORBIDDEN'].includes(code) ? 403");
  replace("code === 'AUTH_REQUIRED' ? 401 : code === 'NATIVE_EDIT_HOST_CLOSED' ? 503",
    "code === 'AUTH_REQUIRED' ? 401 : ['NATIVE_OPERATION_CLOSED','NATIVE_OPERATION_UNAVAILABLE','NATIVE_EDIT_HOST_CLOSED'].includes(code) ? 503");
  replace("['NATIVE_EDIT_FIELD','NATIVE_EDIT_TYPE','NATIVE_EDIT_SCOPE','NATIVE_EDIT_INPUT','NATIVE_EDIT_SHAPE'].includes(code)",
    "['NATIVE_OPERATION_INPUT','NATIVE_EDIT_FIELD','NATIVE_EDIT_TYPE','NATIVE_EDIT_SCOPE','NATIVE_EDIT_INPUT','NATIVE_EDIT_SHAPE'].includes(code)");
  replace("    } catch (error) {\n      try { onDiagnostic", "    } catch (error) {\n      const operationFailure = service.readRequestFailure?.(request,error);\n      try { onDiagnostic");
  replace("ownData(error,'committed') === true || service.isCommittedFailure(error)","ownData(error,'committed') === true || (operationFailure ? operationFailure.committed === true : service.isCommittedFailure(error))");
  replace("ownData(error,'unknown') === true || service.isUnknownFailure?.(error) === true","ownData(error,'unknown') === true || (operationFailure ? operationFailure.unknown === true : service.isUnknownFailure?.(error) === true)");
  replace("service.isAppliedFailure?.(error) === true ? {applied:true}","(operationFailure ? operationFailure.applied === true : service.isAppliedFailure?.(error) === true) ? {applied:true}");
  replace("...(typeof service.failureOperationId?.(error) === 'string' ? {operationId:service.failureOperationId(error)} : {})","...(typeof operationFailure?.operationId === 'string' ? {operationId:operationFailure.operationId} : typeof service.failureOperationId?.(error) === 'string' ? {operationId:service.failureOperationId(error)} : {})");
  return source;
}

/** Upgrade only the operation-aware current receiver, leaving original read/save and all auth/body gates intact. */
export function supplyCorrelatedResourceHttpSource({source}={}){
  if(typeof source!=='string')throw new TypeError('current operation HTTP source required');
  if(source.includes('const operationFailure = service.readRequestFailure?.(request,error);'))return source;
  const once=(before,after)=>{if(source.split(before).length!==2)throw new Error('correlated resource HTTP anchor mismatch');source=source.replace(before,()=>after);};
  once("    } catch (error) {\n      try { onDiagnostic", "    } catch (error) {\n      const operationFailure = service.readRequestFailure?.(request,error);\n      try { onDiagnostic");
  once("ownData(error,'committed') === true || service.isCommittedFailure(error)","ownData(error,'committed') === true || (operationFailure ? operationFailure.committed === true : service.isCommittedFailure(error))");
  once("ownData(error,'unknown') === true || service.isUnknownFailure?.(error) === true","ownData(error,'unknown') === true || (operationFailure ? operationFailure.unknown === true : service.isUnknownFailure?.(error) === true)");
  once("service.isAppliedFailure?.(error) === true ? {applied:true}","(operationFailure ? operationFailure.applied === true : service.isAppliedFailure?.(error) === true) ? {applied:true}");
  once("...(typeof service.failureOperationId?.(error) === 'string' ? {operationId:service.failureOperationId(error)} : {})","...(typeof operationFailure?.operationId === 'string' ? {operationId:operationFailure.operationId} : typeof service.failureOperationId?.(error) === 'string' ? {operationId:service.failureOperationId(error)} : {})");
  return source;
}

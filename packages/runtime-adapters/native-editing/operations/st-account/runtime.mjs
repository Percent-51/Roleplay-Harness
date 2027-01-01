let current = null;
const fail = (code,message) => Object.assign(new Error(message),{code});

/** Trusted native-child bootstrap only; no request or browser can configure the owner. */
export function configureStNativeOperationAuthority(authority) {
  if (current) throw fail('ST_OPERATION_CONFIGURED','同child操作owner已配置');
  if (authority?.contract !== 'st-native-operation-account@1') throw new TypeError('same-child operation authority required');
  current = authority; return authority;
}
export const getStNativeOperationAuthority = () => current;
export const recordStOperationFileCommitted = (request,file) => current?.recordFileCommitted(request,file);
export function stOperationAccountRoute(handler) {
  return function(request,response,next) {
    if (!current) return handler(request,response,next);
    return current.runOriginalRoute(request,() => handler(request,response,next)).catch(next);
  };
}

/** Invoke only an exported fixed original handler with the current authenticated request. */
export function createOriginalStOperationWriter({handler,kind}) {
  if (typeof handler !== 'function' || !['settings','card','worldbook','preset'].includes(kind)) throw new TypeError('fixed original writer handler and kind required');
  return async (request,native,resource) => {
    if (resource?.kind !== kind) throw fail('NATIVE_OPERATION_RESOURCE','writer资源类型不符');
    if (kind === 'card') {
      if (typeof resource.workId !== 'string' || !resource.workId.endsWith('.png') || !resource.file) throw fail('NATIVE_OPERATION_RESOURCE','原PNG writer须准确已捕获卡身份');
      return handler(resource.file,JSON.stringify(native),resource.workId.slice(0,-4),request);
    }
    const body = kind === 'settings' ? native : kind === 'worldbook' ? {name:resource.name,data:native} : {name:resource.name,apiId:resource.apiId,preset:native};
    const originalBody = request.body;
    let status = 200, sent = false;
    const response = {status(code) {status=code;return this;},sendStatus(code) {status=code;sent=true;return this;},send(value) {
      if (value instanceof Error) throw value;
      sent=true;return this;
    }};
    request.body = body;
    try {
      await handler(request,response,error => {throw error;});
      if (!sent || status < 200 || status >= 300) throw fail('NATIVE_OPERATION_ORIGINAL_WRITE','原文件writer拒绝提交');
      return true;
    } finally { request.body = originalBody; }
  };
}

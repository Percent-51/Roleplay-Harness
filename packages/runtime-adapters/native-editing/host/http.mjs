export const NATIVE_EDITING_ENDPOINT = '/api/native-editing';
const ownData = (value,key) => value !== null && (typeof value === 'object' || typeof value === 'function')
  ? Object.getOwnPropertyDescriptor(value,key)?.value : undefined;
const publicMessages = Object.freeze({
  AUTH_REQUIRED:'请通过本实例的登录入口重新连接。', ORIGIN_FORBIDDEN:'请求来源不受信任。',
  NATIVE_EDIT_CONFLICT:'原数据已变化，请保留草稿并重读比较。', RPH_STORE_READ_CHANGED:'原数据已变化，请保留草稿并重读比较。',
  NATIVE_EDIT_READBACK:'保存已提交，但原宿主重读与编辑值不一致，请核对当前实值。',
  NATIVE_EDIT_PERMISSION:'当前连接没有该作品或设置的编辑权限。', NATIVE_EDIT_HOST_CLOSED:'编辑连接已停止新操作。',
  NATIVE_EDIT_FIELD:'该字段未支持或不可编辑。', NATIVE_EDIT_TYPE:'字段值与原结构不一致。',
  NATIVE_EDIT_SCOPE:'请选择本实例的准确作品或设置。', NATIVE_EDIT_NOT_FOUND:'原作品不存在。',
  NATIVE_EDIT_INPUT:'请求格式无效。', NATIVE_EDIT_SHAPE:'原字段父结构不可替换。',
  NOT_FOUND:'未找到原生编辑接口。', METHOD_NOT_ALLOWED:'接口只接受POST。',
  UNSUPPORTED_MEDIA_TYPE:'请求必须使用JSON。', REQUEST_TOO_LARGE:'请求内容过大。',
});
const statusOf = code => ['NATIVE_EDIT_CONFLICT','RPH_STORE_READ_CHANGED'].includes(code) ? 409
  : ['NATIVE_EDIT_PERMISSION','ORIGIN_FORBIDDEN'].includes(code) ? 403
    : code === 'AUTH_REQUIRED' ? 401 : code === 'NATIVE_EDIT_HOST_CLOSED' ? 503
      : ['NATIVE_EDIT_FIELD','NATIVE_EDIT_TYPE','NATIVE_EDIT_SCOPE','NATIVE_EDIT_INPUT','NATIVE_EDIT_SHAPE'].includes(code) ? 400
        : code === 'NATIVE_EDIT_NOT_FOUND' ? 404 : 500;

/** Original auth/origin/JSON lifecycle, one endpoint and one flat action envelope. */
export function createNativeEditingHttpHandler({ service, connection, maxBodyBytes = 1024 * 1024, onDiagnostic = () => {} } = {}) {
  if (service?.contract !== 'native-editing-host@1' || typeof connection?.requestRejection !== 'function'
    || !Number.isInteger(maxBodyBytes) || maxBodyBytes < 1) throw new TypeError('native editing service, official connection and positive body limit required');
  return async (request,response) => {
    let action = null;
    const send = (status,body) => { response.writeHead(status, {'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}); response.end(JSON.stringify(body)); };
    const reject = (code,message,statusCode,cause) => { throw Object.assign(new Error(message,cause ? {cause} : undefined),{code,publicMessage:message,statusCode}); };
    try {
      const denied = connection.requestRejection(request);
      if (denied !== undefined) reject(denied === 401 ? 'AUTH_REQUIRED' : 'ORIGIN_FORBIDDEN', denied === 401 ? publicMessages.AUTH_REQUIRED : publicMessages.ORIGIN_FORBIDDEN, denied);
      let url;
      try { url = new URL(request.url,'http://runtime.invalid'); } catch (cause) { reject('NATIVE_EDIT_INPUT','请求地址无效。',400,cause); }
      if (url.pathname !== NATIVE_EDITING_ENDPOINT || url.search) reject('NOT_FOUND','未找到原生编辑接口。',404);
      if (request.method !== 'POST') reject('METHOD_NOT_ALLOWED','接口只接受POST。',405);
      const headers = request.headers ?? {};
      let origin = headers.origin;
      if (origin === undefined && headers.referer !== undefined) { try { origin = new URL(headers.referer).origin; } catch { origin = null; } }
      if (headers['sec-fetch-site'] === 'cross-site') reject('ORIGIN_FORBIDDEN',publicMessages.ORIGIN_FORBIDDEN,403);
      if (origin !== undefined) {
        let same = false;
        try { same = origin !== null && origin !== 'null' && new URL(origin).origin === new URL(`${request.socket?.encrypted ? 'https' : 'http'}://${headers.host}`).origin; } catch { /* Invalid origin remains rejected. */ }
        if (!same) reject('ORIGIN_FORBIDDEN',publicMessages.ORIGIN_FORBIDDEN,403);
      }
      if (!/^application\/json(?:\s*;|$)/i.test(headers['content-type'] ?? '')) reject('UNSUPPORTED_MEDIA_TYPE','请求必须使用JSON。',415);
      let size = 0; const chunks = [];
      for await (const chunk of typeof request.iterator === 'function' ? request.iterator({destroyOnReturn:false}) : request) {
        const bytes = Buffer.from(chunk); size += bytes.length;
        if (size > maxBodyBytes) { request.resume?.(); reject('REQUEST_TOO_LARGE','请求内容过大。',413); }
        chunks.push(bytes);
      }
      let envelope;
      try { envelope = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (cause) { reject('NATIVE_EDIT_INPUT','请求格式无效。',400,cause); }
      const keys = envelope?.action === 'read' ? ['action','scope'] : ['action','scope','revision','changes'];
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) || !['read','save'].includes(envelope.action)
        || Object.keys(envelope).length !== keys.length || keys.some(key => !Object.hasOwn(envelope,key))) reject('NATIVE_EDIT_INPUT','请求格式无效。',400);
      action = envelope.action;
      const value = action === 'read' ? await service.read(request,envelope.scope)
        : await service.save(request,{scope:envelope.scope,revision:envelope.revision,changes:envelope.changes});
      send(200,{ok:true,value});
    } catch (error) {
      try { onDiagnostic({error,operation:action,instanceId:service.instanceId}); } catch { /* Diagnostics cannot replace the original failure. */ }
      const rawCode = ownData(error,'code');
      const code = typeof rawCode === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(rawCode) ? rawCode : 'NATIVE_EDIT_FAILED';
      const statusCode = ownData(error,'statusCode');
      const status = Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599 ? statusCode : statusOf(code);
      send(status,{ok:false,error:{code,message:publicMessages[code] || '原生编辑请求失败，请保留草稿。',
        ...(ownData(error,'committed') === true || service.isCommittedFailure(error) ? {committed:true} : {}),
        ...(ownData(error,'unknown') === true || service.isUnknownFailure?.(error) === true ? {unknown:true} : {})}});
    }
  };
}

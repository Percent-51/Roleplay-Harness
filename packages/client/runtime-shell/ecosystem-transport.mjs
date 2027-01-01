/** Optional authenticated browser remotes; no archive codec or filesystem enters the client. */
const fail = (code, message, unknown = false) => Object.assign(new Error(message), { code, ...(unknown ? { unknown: true } : {}) });
const sameEndpoint = value => {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\?#]/.test(value))
    throw fail('ECOSYSTEM_ENDPOINT', '生态接口必须是宿主声明的同源地址');
  return value;
};
const allowedFormats = ['json', 'png', 'charx'];
export async function fileInput(file) {
  const format = file?.name?.split('.').at(-1)?.toLowerCase();
  if (!allowedFormats.includes(format) || typeof file.arrayBuffer !== 'function') throw fail('CARD_IMPORT_FORMAT', '请选择 JSON、PNG 或 CHARX 文件');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (format === 'json') {
    try { return { format, payload: JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, '')) }; }
    catch { throw fail('CARD_IMPORT_JSON', 'JSON 无法读取，请保留原文件并检查格式'); }
  }
  return { format, base64: base64(bytes) };
}
export async function stWorldbookInput(file, runtimeId, { stWorldbookFile: book, sourceMetadata, files }) {
  if (sourceMetadata !== undefined || files !== undefined)
    throw fail('CARD_WORLDBOOK_CONFLICT', '请选择唯一的配套世界书来源');
  if (runtimeId !== 'sillytavern' || !file?.name?.toLowerCase().endsWith('.json') ||
      !book?.name?.toLowerCase().endsWith('.json') || typeof book.arrayBuffer !== 'function')
    throw fail('CARD_WORLDBOOK_INVALID', '请为 ST 的 JSON 角色卡选择一本 JSON 世界书');
  const card = await fileInput(file);
  return { ...card, runtimeId, stWorldbook: { id: book.name, base64: base64(new Uint8Array(await book.arrayBuffer())) } };
}
async function zipInput(file) {
  if (!file?.name?.toLowerCase().endsWith('.zip') || typeof file.arrayBuffer !== 'function') throw fail('BACKUP_FORMAT', '请选择便携备份 ZIP');
  return { base64: base64(new Uint8Array(await file.arrayBuffer())) };
}
function base64(bytes) {
  let text = ''; for (let offset = 0; offset < bytes.length; offset += 8192) text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return globalThis.btoa(text);
}
export function createEcosystemRemotes({ declarations, instanceId, fetchImpl, deliverDownload } = {}) {
  if (!declarations) return undefined;
  const bind = declaration => {
    const endpoint = sameEndpoint(declaration.endpoint);
    return async (method, input, options = {}) => {
      let response;
      try { response = await fetchImpl(endpoint, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ instanceId, method, input }), ...(options.keepalive ? { keepalive: true } : {}) }); }
      catch { throw fail('ECOSYSTEM_NO_RECEIPT', '未收到操作回执，请保留原文件并核对宿主结果', !['read', 'status', 'sessions', 'memoryRead', 'memorySearch', 'readOriginal', 'examples', 'inspectRestore'].includes(method)); }
      if (response.ok && response.headers.get('content-disposition')?.startsWith('attachment;')) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        await deliverDownload({ bytes, contentType: response.headers.get('content-type') ?? 'application/zip',
          filename: /filename="([\w.-]+)"/.exec(response.headers.get('content-disposition'))?.[1] ?? 'portable-backup.zip' });
        return { delivered: true };
      }
      let reply; try { reply = await response.json(); } catch { throw fail('ECOSYSTEM_NO_RECEIPT', '回执无法读取，请核对原操作', true); }
      if (!response.ok || reply?.ok !== true) throw Object.assign(new Error(reply?.error?.message ?? '生态操作未完成'), reply?.error);
      return reply.value;
    };
  };
  const result = {};
  if (declarations.socialChat) {
    if (declarations.socialChat.endpoint !== '/api/rph-0.2/social-chat') throw fail('SOCIAL_ENDPOINT', '社交接口声明不匹配');
    const call = bind(declarations.socialChat), adapter = declarations.socialChat.adapter;
    const hostMethods = { playStatus: 'status', listWorks: 'examples', listSessions: 'sessions', playOpenNew: 'create', playOpenResume: 'read',
      playRead: 'read', playSubmit: 'send', returnToRoom: 'return', cardActivate: 'cardActivate', cardPause: 'cardPause', cardPulse: 'cardPulse', cardView: 'cardView', playCancel: 'cancel', playClose: 'close', memoryList: 'memoryRead', memorySearchLocal: 'memorySearch', memoryReadOriginal: 'readOriginal' };
    if (adapter !== undefined && (adapter.runtimeId !== 'social-chat-runtime' || !adapter.hostMethods
      || Object.entries(adapter.hostMethods).some(([key, value]) => hostMethods[key] !== value)
      || !Array.isArray(adapter.submitFields) || adapter.submitFields.some(key => !['runtimeId', 'workId', 'sessionId', 'roomId', 'text', 'requestId', 'expectedRevision', 'respond'].includes(key))
      || adapter.defaultRespond !== false || adapter.maxResponders !== 1 || adapter.maxAutonomousHops !== 0))
      throw fail('INVALID_RUNTIME_REPLY', '群聊宿主能力公告无效');
    const methods = adapter ? [...new Set(Object.values(adapter.hostMethods))] : ['examples', 'create', 'read', 'send'];
    result.socialChat = { ...(adapter ? { adapter: Object.freeze({ ...adapter, hostMethods: Object.freeze({ ...adapter.hostMethods }), submitFields: Object.freeze([...adapter.submitFields]) }) } : {}),
      supports: method => methods.includes(method), invoke: (method, input = {}, options = {}) => {
      if (!methods.includes(method)) throw fail('SOCIAL_METHOD', '社交操作尚未接入');
      return call(method, input, options);
    } };
  }
  if (declarations.cardImport) {
    const call = bind(declarations.cardImport), formats = declarations.cardImport.formats;
    if (!Array.isArray(formats) || !formats.length || formats.some(id => !allowedFormats.includes(id))) throw fail('CARD_IMPORT_FORMAT', '宿主导入格式声明无效');
    result.cardImport = { formats: [...formats],
      ...(declarations.cardImport.runtimeChoices === undefined ? {} : { runtimeChoices: structuredClone(declarations.cardImport.runtimeChoices) }),
      async importFile(file, target) {
      const runtimeId = target && typeof target === 'object' ? target.runtimeId : target;
      if (target && typeof target === 'object' && (typeof runtimeId !== 'string' || !runtimeId))
        throw fail('CARD_RUNTIME_SELECTION', '请选择导入运行系统');
      if (target?.stWorldbookFile !== undefined) {
        if (!formats.includes('json')) throw fail('CARD_IMPORT_FORMAT', '当前宿主尚未接入此文件格式');
        return call('import', await stWorldbookInput(file, runtimeId, target));
      }
      const input = await fileInput(file); if (!formats.includes(input.format)) throw fail('CARD_IMPORT_FORMAT', '当前宿主尚未接入此文件格式');
      if (target && typeof target === 'object') {
        if (target.sourceMetadata !== undefined) input.sourceMetadata = target.sourceMetadata;
        if (target.files !== undefined) input.files = await Promise.all(Array.from(target.files).map(async attachment => ({
          id: attachment.webkitRelativePath || attachment.name,
          base64: base64(new Uint8Array(await attachment.arrayBuffer())),
        })));
      }
      // 省略目标保留原宿主默认；明确给出的目标交原接口核对，不静默改投另一个库。
      return call('import', runtimeId === undefined ? input : { ...input, runtimeId });
    } };
  }
  if (declarations.portableBackup) {
    const call = bind(declarations.portableBackup);
    result.portableBackup = { export: input => call('export', input), inspectRestore: async file => call('inspectRestore', await zipInput(file)),
      restore: input => call('restore', input) };
  }
  if (declarations.cardUiCapabilities) {
    const declaration = declarations.cardUiCapabilities, call = bind(declaration);
    result.cardUiCapabilities = { card: declaration.card, requestedCapabilities: declaration.requestedCapabilities,
      service: { read: input => call('read', input), decide: input => call('decide', input),
        prepareOriginalUi: input => call('prepareOriginalUi', input), releaseOriginalUi: input => call('releaseOriginalUi', input),
        writeOriginalUiStorage: input => call('writeOriginalUiStorage', input) } };
  }
  return result;
}

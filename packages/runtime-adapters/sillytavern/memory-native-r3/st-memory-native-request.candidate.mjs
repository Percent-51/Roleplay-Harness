const fail = message => Object.assign(Error(message), { code: 'ST_MEMORY_NATIVE_REQUEST_SOURCE_DRIFT' });
function replace(source, before, after) {
  if (source.split(before).length !== 2) throw fail('原openai每次调用接缝缺失或重复');
  return source.replace(before, after);
}

/** The native local request stack binds SettingsReady to this exact fetch. */
export function projectStMemoryNativeOpenAiSource(source) {
  let value = replace(source,
    '    await eventSource.emit(event_types.CHAT_COMPLETION_SETTINGS_READY, generate_data);',
    `    const stMemoryRequest = { type, signal };
    await eventSource.emit(event_types.CHAT_COMPLETION_SETTINGS_READY, generate_data, stMemoryRequest);
    if (stMemoryRequest.error) throw stMemoryRequest.error;
    if (typeof stMemoryRequest.runToken !== 'string') throw Object.assign(Error('原native请求缺本次记忆准备'), { code: 'ST_MEMORY_NATIVE_RUN' });
    const stMemoryHeaders = new Headers(getRequestHeaders());
    stMemoryHeaders.set('X-ST-Memory-Run', stMemoryRequest.runToken);`);
  value = replace(value,
    `        body: JSON.stringify(generate_data),
        headers: getRequestHeaders(),
        signal: signal,`,
    `        body: JSON.stringify(generate_data),
        headers: stMemoryHeaders,
        signal: signal,`);
  return value;
}

/** Only the authorized cold unified document serves projected /scripts/openai.js. */
export function wrapStMemoryNativeRequestExecutionFactory(baseFactory, openAiSource) {
  const projected = projectStMemoryNativeOpenAiSource(openAiSource);
  return options => {
    let unifiedDocument = false;
    return baseFactory({ ...options,
      onViewRequest(request, response, url) {
        const authorized = options.onViewRequest(request, response, url);
        if (authorized) unifiedDocument = url.searchParams.get('unifiedExecution') === '1';
        return authorized;
      },
      async beforeProxy(request, response, url) {
        const authorized = await options.beforeProxy(request, response, url);
        if (authorized && unifiedDocument && request.method === 'GET' && url.pathname === '/scripts/openai.js') {
          response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(projected); return false;
        }
        return authorized;
      },
    });
  };
}

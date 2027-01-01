const fail = message => Object.assign(new Error(message), { code: 'ST_MEMORY_BROWSER_SOURCE_DRIFT' });
function replace(source, before, after) {
  if (source.split(before).length !== 2) throw fail('原ST记忆browser锚点缺失或重复');
  return source.replace(before, after);
}

/** Cold-only projection: the native per-request descriptor owns its token.
 * Quiet/RAW never replaces the story generation or gains completion authority. */
export function projectStMemoryControlledBrowserSource(source) {
  let value = replace(source, '  let generation = null;', '  let generation = null;\n  const pendingRequests = new Map();');
  value = replace(value, '    if (!dryRun) generation =', "    if (!dryRun && type !== 'quiet') generation =");
  value = replace(value,
    '  st.eventSource.on(st.event_types.CHAT_CHANGED, () => { generation = null; });',
    '  st.eventSource.on(st.event_types.CHAT_CHANGED, () => { generation = null; pendingRequests.clear(); });');
  value = replace(value,
    '  st.eventSource.on(st.event_types.GENERATION_STOPPED, () => { if (generation) generation.stopped = true; });',
    '  st.eventSource.on(st.event_types.GENERATION_STOPPED, () => { if (generation) generation.stopped = true; for (const request of pendingRequests.values()) request.active.stopped = true; });');
  value = replace(value,
    '  st.eventSource.on(st.event_types.CHAT_COMPLETION_SETTINGS_READY, async data => {\n    const active = generation;',
    `  st.eventSource.on(st.event_types.CHAT_COMPLETION_SETTINGS_READY, async (data, nativeRequest) => {
    const auxiliary = nativeRequest?.type === 'quiet';
    const active = auxiliary ? { type: 'quiet', scope: scope(snapshot()), stopped: false, completed: null, prepareError: null, transport: Promise.resolve(false) } : generation;`);
  value = replace(value, '      if (!query?.trim()) return;', '      if (!auxiliary && !query?.trim()) return;');
  value = replace(value,
    `      if (['1_memory', 'chromadb', '3_vectors', '4_vectors_data_bank'].some(key => prompts?.[key]?.value?.trim())) {
        throw new Error('ST_MEMORY_EXTENSION_CONFLICT: 先明确选择原生摘要/向量扩展或本记忆服务，避免重复注入');
      }`,
    `      const nativeExtensionConflicts = ['1_memory', 'chromadb', '3_vectors', '4_vectors_data_bank']
        .filter(key => prompts?.[key]?.value?.trim());`);
  value = replace(value,
    "      data.messages = await invoke('prepare', { snapshot: current, messages: data.messages, query });",
    `      if (!active || (!auxiliary && generation !== active) || active.stopped || nativeRequest?.signal?.aborted) throw Error('ST_MEMORY_NATIVE_RUN: 原generation已失效');
      if (nativeRequest && data.type !== nativeRequest.type) throw Error('ST_MEMORY_NATIVE_RUN: 原native请求type不匹配');
      const prepared = await invoke('prepare', { snapshot: current, messages: data.messages, query, nativeExtensionConflicts,
        ...(nativeRequest && { nativeRequestType: nativeRequest.type }) });
      if ((!auxiliary && generation !== active) || active.stopped || nativeRequest?.signal?.aborted || !sameScope(active.scope, scope(snapshot())) ||
        !Array.isArray(prepared?.messages) || typeof prepared.runToken !== 'string') {
        throw Error('ST_MEMORY_NATIVE_RUN: 原准备没有返回本次token或文档scope已变');
      }
      data.messages = prepared.messages;
      if (!auxiliary) active.runToken = prepared.runToken;
      pendingRequests.set(prepared.runToken, { active, auxiliary });
      if (nativeRequest) nativeRequest.runToken = prepared.runToken;`);
  value = replace(value, '      if (active) active.prepareError = error;',
    '      if (nativeRequest) nativeRequest.error = error;\n      if (active) active.prepareError = error;');
  value = replace(value,
    `    const active = generation;
    if (route === '/api/backends/chat-completions/generate' && active?.prepareError) throw active.prepareError;`,
    `    const generationRoute = route === '/api/backends/chat-completions/generate';
    const suppliedToken = generationRoute ? new Headers(options?.headers ?? (input instanceof Request ? input.headers : undefined)).get('X-ST-Memory-Run') : null;
    const token = suppliedToken ?? (generationRoute ? generation?.runToken : null);
    const pending = generationRoute ? pendingRequests.get(token) : null;
    const active = generationRoute ? pending?.active : generation;
    if (generationRoute && !suppliedToken && generation?.prepareError) throw generation.prepareError;`);
  value = replace(value, '    const response = await originalFetch.call(this, input, options);',
    `    if (generationRequest) {
      if (!pending || active.stopped || (!pending.auxiliary && generation !== active) || !sameScope(active.scope, scope(snapshot()))) {
        throw Error('ST_MEMORY_NATIVE_RUN: 原最终派发缺本次准备或已失效');
      }
      const headers = new Headers(options?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set('X-ST-Memory-Run', token);
      options = { ...options, headers };
      pendingRequests.delete(token);
    }
    const response = await originalFetch.call(this, input, options);`);
  value = replace(value, "await invoke('saved', { snapshot: native, completed });",
    "await invoke('saved', { snapshot: native, completed, runToken: completed ? active.runToken : null });");
  return value;
}

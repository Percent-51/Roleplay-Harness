// Installed explicitly by the owning host; no hooks or fetch changes when disabled.
export async function installSillyTavernMemory({ enabled = false, invoke } = {}) {
  if (!enabled) return { enabled: false };
  if (typeof invoke !== 'function') throw new Error('ST memory host binding required');
  const st = await import('/script.js');
  const { getContext } = await import('/scripts/st-context.js');
  let generation = null;
  const status = { enabled: true, saves: 0, injections: 0, errors: [] };
  const snapshot = () => {
    const context = getContext();
    return structuredClone({ workId: context.characters[context.characterId]?.avatar, sessionId: context.chatId,
      groupId: context.groupId, metadata: context.chatMetadata, chat: context.chat });
  };
  const identity = (m, i) => JSON.stringify([JSON.stringify([i, m.send_date ?? null, m.swipe_id ?? 0]), m.name, m.mes]);
  const scope = value => ({ runtimeId: 'sillytavern', workId: value.workId, sessionId: value.sessionId, branchId: value.metadata?.integrity });
  const sameScope = (left, right) => ['runtimeId', 'workId', 'sessionId', 'branchId'].every(key => left?.[key] === right?.[key]);
  const report = error => { status.errors.push({ message: error.message, code: error.code }); console.error('ST memory:', error); };
  st.eventSource.on(st.event_types.GENERATION_STARTED, (type, _options, dryRun) => {
    if (!dryRun) generation = { type, scope: scope(snapshot()), stopped: false, completed: null, prepareError: null, transport: Promise.resolve(false) };
  });
  st.eventSource.on(st.event_types.CHAT_CHANGED, () => { generation = null; });
  st.eventSource.on(st.event_types.GENERATION_STOPPED, () => { if (generation) generation.stopped = true; });
  st.eventSource.on(st.event_types.MESSAGE_RECEIVED, async (index, type) => {
    const active = generation;
    if (!active || ['first_message', 'impersonate', 'quiet'].includes(type) || active.stopped) return;
    const processor = st.streamingProcessor;
    if (processor && (processor.isStopped || !processor.isFinished || processor.abortController.signal.aborted)) return;
    if (!await active.transport || active.stopped || generation !== active) return;
    const value = snapshot();
    if (!sameScope(active.scope, scope(value))) return;
    const message = value.chat[index];
    if (!message || message.is_user || message.is_system || !message.mes?.trim()) return;
    active.completed = { scope: active.scope, index, identity: identity(message, index) };
  });
  st.eventSource.on(st.event_types.CHAT_COMPLETION_SETTINGS_READY, async data => {
    const active = generation;
    try {
      const current = snapshot();
      const query = [...current.chat].reverse().find(m => m.is_user)?.mes;
      if (!query?.trim()) return;
      const prompts = getContext().extensionPrompts;
      if (['1_memory', 'chromadb', '3_vectors', '4_vectors_data_bank'].some(key => prompts?.[key]?.value?.trim())) {
        throw new Error('ST_MEMORY_EXTENSION_CONFLICT: 先明确选择原生摘要/向量扩展或本记忆服务，避免重复注入');
      }
      data.messages = await invoke('prepare', { snapshot: current, messages: data.messages, query });
      if (data.messages.some(m => m.content?.includes('[roleplay-harness-memory@1]'))) status.injections++;
    } catch (error) {
      // Native EventEmitter.emit logs and swallows listener errors. Reject at fetch instead.
      if (active) active.prepareError = error;
      report(error); throw error;
    }
  });
  const originalFetch = window.fetch;
  async function requestBody(input, options) {
    let body = options?.body;
    const headers = new Headers(options?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (body === undefined && input instanceof Request) body = await input.clone().arrayBuffer();
    if (headers.get('Content-Encoding') === 'gzip') {
      body = await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    }
    return JSON.parse(typeof body === 'string' ? body : await new Response(body).text());
  }
  window.fetch = async function(input, options) {
    const route = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
    const active = generation;
    if (route === '/api/backends/chat-completions/generate' && active?.prepareError) throw active.prepareError;
    let saved;
    let retirement;
    const generationRequest = route === '/api/backends/chat-completions/generate' ? await requestBody(input, options) : null;
    if (route === '/api/chats/save') saved = await requestBody(input, options);
    if (route === '/api/chats/delete' || route === '/api/chats/rename') {
      const body = await requestBody(input, options);
      if (!body.is_group) retirement = await invoke('beforeRetire', { workId: body.avatar_url,
        sessionId: String(body.chatfile ?? body.original_file).replace(/\.jsonl$/, '') });
    }
    const response = await originalFetch.call(this, input, options);
    if (retirement && response.ok) {
      const body = await response.clone().json();
      if (body.ok === true) await invoke('retired', { snapshot: retirement });
    }
    if (route === '/api/backends/chat-completions/generate' && active) {
      active.transport = (async () => {
        if (!response.ok) return false;
        const copy = response.clone();
        // ST 1.19.0 forwardFetchResponse pipes bytes but does not forward upstream Content-Type.
        if (!generationRequest.stream) {
          const body = await copy.json();
          return !body.error && body.choices?.[0]?.finish_reason === 'stop';
        }
        const text = await copy.text();
        let terminal = false;
        for (const line of text.split(/\r?\n/)) {
          if (!line.startsWith('data: ') || line === 'data: [DONE]') continue;
          const data = JSON.parse(line.slice(6));
          if (data.error) return false;
          if (data.choices?.[0]?.finish_reason === 'stop') terminal = true;
        }
        return terminal && text.includes('data: [DONE]');
      })().catch(() => false);
    }
    if (saved && response.ok) {
      const native = { workId: saved.avatar_url, sessionId: saved.file_name, metadata: saved.chat[0].chat_metadata, chat: saved.chat.slice(1) };
      const candidate = active?.stopped ? null : active?.completed;
      // A branch/checkpoint save may contain a truncated snapshot; never attach another chat's completion.
      const current = snapshot();
      const completed = candidate && sameScope(candidate.scope, scope(native)) && sameScope(candidate.scope, scope(current)) &&
        native.chat[candidate.index] && identity(native.chat[candidate.index], candidate.index) === candidate.identity ? candidate : null;
      // A successful native save consumes this proof; later ordinary saves must not regrant it.
      if (completed) active.completed = null;
      try { await invoke('saved', { snapshot: native, completed }); status.saves++; }
      catch (error) { report(error); }
    }
    return response;
  };
  return status;
}

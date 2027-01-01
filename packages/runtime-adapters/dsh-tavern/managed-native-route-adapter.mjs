import { randomUUID } from 'node:crypto';
import { nativeProviderDispatchOf, nativeProviderDispatchFailure }
  from './native-plugin/native-memory-fetch-boundary.candidate.mjs';

function officialMessages(messages, route) {
  let changed = false;
  const mapped = messages.map(message => {
    const source = message.source;
    if (message.role !== 'assistant' || source?.provider !== route.alias || source.model !== route.model) return message;
    changed = true;
    const state = source.replayState;
    const replayState = state?.response?.provider === route.alias
      ? { ...state, response: { ...state.response, provider: route.provider } } : state;
    return { ...message, source: { ...source, provider: route.provider, ...(state ? { replayState } : {}) } };
  });
  return changed ? mapped : messages;
}

/** 原受管连接的原生路由别名。SDK 类型必须来自调用方同一安装，模块不解析运行目录。 */
export function createManagedNativeRouteAdapter(route, { connection, LlmAdapter, resolveRetryPolicy,
  onCall = () => {}, defaultMaxTokens = 16384, noAutomaticRetry = false }) {
  if (typeof LlmAdapter !== 'function') throw new TypeError('Installed SDK LlmAdapter is required');
  if (noAutomaticRetry && typeof resolveRetryPolicy !== 'function')
    throw new TypeError('Installed SDK resolveRetryPolicy is required for noAutomaticRetry');
  const retryPolicy = noAutomaticRetry
    ? resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, 'private-test-model retryPolicy') : undefined;
  return new class extends LlmAdapter {
    get nativeMemoryDispatchFetchVersion() { return connection.nativeMemoryDispatchFetchVersion; }
    providerRetryPolicy(provider) { return provider === route.alias ? retryPolicy : undefined; }
    providerInfo(provider) { return { id: provider, name: route.label }; }
    async listModels(provider) { return [{ provider, id: route.model, name: route.model, inputModalities: ['text'] }]; }
    async *stream(options) {
      if (options.provider !== route.alias || options.model !== route.model)
        throw Object.assign(new Error('Only the authorized test model route is available'), { code: 'TEST_MODEL_ROUTE' });
      if (nativeProviderDispatchOf(options) && connection.nativeMemoryDispatchFetchVersion !== 1)
        throw Object.assign(Error('Controlled memory requires the exact connection provider fetch boundary'), { code: 'MEMORY_CONTROL_BINDING' });
      const call = { id: randomUUID(), startedAt: new Date().toISOString(), provider: route.provider, model: route.model,
        protocol: route.api, nativeTransport: 'official-dsh-llm-adapter', tools: options.tools?.length || 0,
        maxTokens: options.maxTokens ?? defaultMaxTokens, textDeltas: 0, textChars: 0, toolDeltas: 0, finished: false, cancelled: false };
      await onCall('begin', call);
      let observedTerminal = false;
      try {
        for await (const chunk of connection.stream({ ...options, messages: officialMessages(options.messages, route), maxTokens: call.maxTokens })) {
          if (chunk.type === 'text-delta') { call.textDeltas++; call.textChars += chunk.text.length; }
          if (chunk.type?.startsWith('tool')) call.toolDeltas++;
          if (chunk.type === 'usage') call.usage = chunk.usage;
          if (chunk.type === 'finish') {
            observedTerminal = true;
            call.finish = chunk.reason.kind;
            call.upstreamFinished = true;
            call.finished = chunk.reason.kind === 'tool-calls' || (chunk.reason.kind === 'stop' && call.textChars > 0);
            call.completeText = chunk.reason.kind === 'stop' && call.textChars > 0;
            call.truncated = chunk.reason.kind === 'max-tokens';
            call.cancelled = options.signal?.aborted === true;
            if (chunk.reason.failure?.code) call.errorCode = chunk.reason.failure.code;
          }
          const state = chunk.replayState;
          yield state?.response?.provider === route.provider && state.response.model === route.model
            ? { ...chunk, replayState: { ...state, response: { ...state.response, provider: route.alias } } } : chunk;
        }
      } catch (error) {
        observedTerminal = true;
        call.errorCode = error.code || 'OFFICIAL_NATIVE_MODEL_FAILURE';
        call.cancelled = options.signal?.aborted === true;
        throw error;
      } finally {
        if (!observedTerminal) call.cancelled = options.signal?.aborted === true;
        // 原 SDK 可在 fetch 门失败后提前关闭迭代器；账本保原失败，不补 provider finish。
        const controlFailure = nativeProviderDispatchFailure(options);
        if (controlFailure && !options.signal?.aborted) {
          call.errorCode = controlFailure.code || 'MEMORY_CONTROL_BINDING';
          call.finished = false;
          if (call.completeText !== undefined) call.completeText = false;
        }
        call.endedAt = new Date().toISOString();
        await onCall('end', call);
      }
    }
  }();
}

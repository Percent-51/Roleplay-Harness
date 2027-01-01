// Living-World v3：本地 Magpie 网关（OpenAI Chat Completions + SSE 流式）真实模型适配器。
// 严格遵守：不导出密钥、不自动切换供应商、不静默吞错、完整记录每次真实调用的耗时与 Token 回执。

import { toOpenAiTools, toOpenAiMessages, fromOpenAiToolCalls } from './tool-protocol.mjs';

export function createMagpieTeamBackend({
  baseURL = 'http://127.0.0.1:3425/v1',
  model = 'yizhichun/deepseek-v4.1-flash',
  apiKey,
  reasoningEffortByRole = {
    host: 'low',
    arbiter: 'low',
    actor: 'low',
    narrator: 'low',
    chronicler: 'low',
  },
  // 默认不人为传入 max_tokens，交给模型/中转站按原生上限运行；异常失控由流式复读熔断、空闲超时与截断拒签兜底。调用方如确需硬顶可按岗位显式传入正整数
  maxTokensByRole = {},
  maxConcurrency = Infinity,
  requestTimeoutMs = 120_000,
  streamIdleTimeoutMs = 60_000,
  maxTransientRetries = 2,
  transientRetryBaseDelayMs = 1500,
  onCallRecord,
} = {}) {
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname);
  if (!(local && apiKey === undefined) && (typeof apiKey !== 'string' || !apiKey.trim() || /[\r\n]/.test(apiKey))) {
    throw Object.assign(new Error('需要显式提供网关认证信息'), { code: 'GATEWAY_AUTH_REQUIRED' });
  }
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey !== undefined) headers.Authorization = 'Bearer ' + apiKey;
  const callRecords = [];
  let activeCount = 0;
  const waitQueue = [];
  const acquireSlot = async () => {
    if (!Number.isFinite(maxConcurrency) || maxConcurrency <= 0) return () => {};
    if (activeCount < maxConcurrency) {
      activeCount += 1;
      return () => {
        activeCount -= 1;
        const next = waitQueue.shift();
        if (next) next();
      };
    }
    await new Promise(resolve => waitQueue.push(resolve));
    activeCount += 1;
    return () => {
      activeCount -= 1;
      const next = waitQueue.shift();
      if (next) next();
    };
  };

  async function call({ role, actorId = null, system, messages, tools = [], toolChoice = 'auto', responseFormat = null, maxTokens, temperature, llmRetry, signal }) {
    const release = await acquireSlot();
    try {
      return await callInner({ role, actorId, system, messages, tools, toolChoice, responseFormat, maxTokens, temperature, llmRetry, signal });
    } finally {
      release();
    }
  }

  const buildEffectiveSignal = (userSignal) => {
    const timeoutSig = Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0
      ? AbortSignal.timeout(requestTimeoutMs)
      : null;
    if (userSignal && timeoutSig) return AbortSignal.any([userSignal, timeoutSig]);
    return userSignal ?? timeoutSig ?? undefined;
  };

  const sleepWithAbort = (ms, userSignal) => new Promise((resolve, reject) => {
    if (userSignal?.aborted) return reject(userSignal.reason ?? new Error('Aborted'));
    const onAbort = () => {
      clearTimeout(timer);
      reject(userSignal.reason ?? new Error('Aborted'));
    };
    const timer = setTimeout(() => {
      userSignal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    userSignal?.addEventListener('abort', onAbort, { once: true });
  });

  const resolveMaxTokens = (role) => {
    const v = maxTokensByRole?.[role];
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
  };

  async function callInner({ role, actorId = null, system, messages, tools = [], toolChoice = 'auto', responseFormat = null, maxTokens: requestedMaxTokens, temperature, llmRetry, signal }) {
    const oaiTools = toOpenAiTools(tools);
    // 实机实证：DeepSeek/部分中转站在同时传入 tools 与 response_format:json_object（即使 tool_choice=none）时偶发空回；仅对纯无工具 JSON 岗位开启 json_object
    const useJsonObject = responseFormat === 'json_object' && oaiTools.length === 0;
    const maxTokens = requestedMaxTokens ?? resolveMaxTokens(role);
    const body = {
      model,
      messages: toOpenAiMessages(system, messages),
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      reasoning: { effort: reasoningEffortByRole[role] ?? 'low' },
      ...(oaiTools.length ? { tools: oaiTools, tool_choice: toolChoice } : {}),
      ...(useJsonObject ? { response_format: { type: 'json_object' } } : {}),
      ...(temperature !== undefined ? { temperature } : {}),
    };
    const bodyStr = JSON.stringify(body);
    const retryLimit = Math.max(0, Number(llmRetry?.maxRetries ?? maxTransientRetries) || 0);
    const RETRYABLE_HTTP = new Set([429, 502, 503, 504]);

    for (let attempt = 0; attempt <= retryLimit; attempt++) {
      const started = performance.now();
      let res;
      try {
        res = await fetch(`${baseURL}/chat/completions`, {
          method: 'POST',
          headers,
          body: bodyStr,
          signal: buildEffectiveSignal(signal),
        });
      } catch (fetchErr) {
        const elapsedMs = Math.round(performance.now() - started);
        const rec = { role, actorId, stream: false, elapsedMs, attempt, error: String(fetchErr?.message ?? fetchErr) };
        callRecords.push(rec);
        onCallRecord?.(rec);
        if (!signal?.aborted && attempt < retryLimit) {
          await sleepWithAbort(transientRetryBaseDelayMs * (attempt + 1), signal);
          continue;
        }
        throw fetchErr;
      }

      const elapsedMs = Math.round(performance.now() - started);
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const err = Object.assign(new Error(`Magpie HTTP ${res.status}: ${errText.slice(0, 300)}`), {
          code: `HTTP_${res.status}`,
          status: res.status,
        });
        const rec = { role, actorId, stream: false, elapsedMs, attempt, error: err.message };
        callRecords.push(rec);
        onCallRecord?.(rec);
        if (RETRYABLE_HTTP.has(res.status) && !signal?.aborted && attempt < retryLimit) {
          await sleepWithAbort(transientRetryBaseDelayMs * (attempt + 1), signal);
          continue;
        }
        throw err;
      }

      const json = await res.json();
      const choice = json.choices?.[0];
      const msg = choice?.message ?? {};
      const usage = json.usage ?? {};
      const toolCalls = fromOpenAiToolCalls(msg.tool_calls ?? []);

      const textContent = typeof msg.content === 'string' ? msg.content : '';
      const finishReason = choice?.finish_reason ?? null;
      const rec = {
        role,
        actorId,
        stream: false,
        elapsedMs,
        attempt,
        promptTokens: usage.prompt_tokens ?? null,
        cachedTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
        completionTokens: usage.completion_tokens ?? null,
        finishReason,
        toolCallsCount: toolCalls.length,
      };

      // 实机实证：部分中转站在上游瞬态抖动时会返回 HTTP 200 但 message 无正文/无工具且 usage={}，绝不能静默当作合法空回复
      if (toolCalls.length === 0 && !textContent.trim()) {
        if (finishReason === 'length') {
          const err = Object.assign(
            new Error(`Magpie 模型思考耗尽输出上限(${maxTokens ?? '模型原生默认'})未输出正文（finish_reason=length，reasoningChars=${String(msg.reasoning_content ?? '').length}）`),
            { code: 'UPSTREAM_REASONING_TRUNCATED', finishReason },
          );
          rec.error = err.message;
          callRecords.push(rec);
          onCallRecord?.(rec);
          throw err;
        }
        const err = Object.assign(
          new Error(`Magpie 上游返回空响应（HTTP 200 但无正文与工具调用，finish_reason=${finishReason ?? 'null'}，completion_tokens=${usage.completion_tokens ?? 0}）`),
          { code: 'UPSTREAM_EMPTY_COMPLETION', finishReason },
        );
        rec.error = err.message;
        callRecords.push(rec);
        onCallRecord?.(rec);
        if (llmRetry?.retryEmptyResponse !== false && !signal?.aborted && attempt < retryLimit) {
          await sleepWithAbort(transientRetryBaseDelayMs * (attempt + 1), signal);
          continue;
        }
        throw err;
      }

      callRecords.push(rec);
      onCallRecord?.(rec);

      const reasoningContent = typeof msg.reasoning_content === 'string' && msg.reasoning_content.length > 0
        ? msg.reasoning_content
        : (typeof msg.reasoning === 'string' && msg.reasoning.length > 0 ? msg.reasoning : undefined);
      if (toolCalls.length > 0) {
        return {
          toolCalls,
          text: textContent,
          finishReason,
          ...(reasoningContent !== undefined ? { reasoning_content: reasoningContent, reasoningContent } : {}),
        };
      }
      return {
        text: textContent,
        finishReason,
        ...(reasoningContent !== undefined ? { reasoning_content: reasoningContent, reasoningContent } : {}),
      };
    }
  }

  async function* stream({ role = 'narrator', actorId = null, system, messages, signal }) {
    const release = await acquireSlot();
    try {
      yield* streamInner({ role, actorId, system, messages, signal });
    } finally {
      release();
    }
  }

  async function* streamInner({ role = 'narrator', actorId = null, system, messages, signal }) {
    const started = performance.now();
    let firstTokenMs = null;
    const maxTokens = resolveMaxTokens(role);
    const body = {
      model,
      messages: toOpenAiMessages(system, messages),
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      reasoning: { effort: reasoningEffortByRole[role] ?? 'low' },
      stream: true,
      stream_options: { include_usage: true },
    };

    // 流式接口采用“空闲超时”（有新字节就续命），既不误杀正常长正文，又能及时切断彻底卡死的僵尸连接
    const streamController = new AbortController();
    const forwardUserAbort = () => streamController.abort(signal.reason);
    if (signal) {
      if (signal.aborted) streamController.abort(signal.reason);
      else signal.addEventListener('abort', forwardUserAbort, { once: true });
    }
    let idleTimer = null;
    const armIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      if (Number.isFinite(streamIdleTimeoutMs) && streamIdleTimeoutMs > 0) {
        idleTimer = setTimeout(() => {
          streamController.abort(Object.assign(new Error(`Magpie Stream 空闲超时（>${streamIdleTimeoutMs}ms 无新数据）`), { code: 'STREAM_IDLE_TIMEOUT' }));
        }, streamIdleTimeoutMs);
      }
    };
    const clearIdleTimer = () => {
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      if (signal) signal.removeEventListener('abort', forwardUserAbort);
    };

    let res;
    armIdleTimer();
    try {
      res = await fetch(`${baseURL}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: streamController.signal,
      });
    } catch (err) {
      clearIdleTimer();
      throw err;
    }

    if (!res.ok) {
      let errText = '';
      try {
        armIdleTimer();
        errText = await res.text().catch(() => '');
      } finally {
        clearIdleTimer();
      }
      const err = Object.assign(new Error(`Magpie Stream HTTP ${res.status}: ${errText.slice(0, 300)}`), {
        code: `HTTP_${res.status}`,
        status: res.status,
      });
      throw err;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let usage = {};
    let finishReason = null;
    let sawDone = false;

    const processLine = (rawLine) => {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) return null;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') {
        sawDone = true;
        return null;
      }
      let evt;
      try {
        evt = JSON.parse(payload);
      } catch (parseErr) {
        throw Object.assign(new Error(`Magpie Stream SSE JSON 解析失败: ${payload.slice(0, 160)}`), {
          code: 'STREAM_MALFORMED_SSE',
          cause: parseErr,
        });
      }
      if (evt.error) {
        const errMsg = typeof evt.error === 'string' ? evt.error : (evt.error.message ?? JSON.stringify(evt.error));
        throw Object.assign(new Error(`Magpie Stream 上游错误: ${errMsg}`), {
          code: evt.error.code ?? 'STREAM_UPSTREAM_ERROR',
          rawError: evt.error,
        });
      }
      if (evt.usage) usage = evt.usage;
      const choice = evt.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const deltaText = choice?.delta?.content;
      if (typeof deltaText === 'string' && deltaText.length > 0) {
        if (firstTokenMs === null) firstTokenMs = Math.round(performance.now() - started);
        return deltaText;
      }
      return null;
    };

    let streamCompleted = false;
    try {
      while (true) {
        armIdleTimer();
        const { done, value } = await reader.read();
        if (done) {
          streamCompleted = true;
          break;
        }
        armIdleTimer();
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const deltaText = processLine(rawLine);
          if (deltaText !== null) yield { type: 'delta', text: deltaText };
        }
      }
      if (buffer.trim()) {
        const deltaText = processLine(buffer);
        if (deltaText !== null) yield { type: 'delta', text: deltaText };
      }
    } finally {
      if (!streamCompleted) {
        try { streamController.abort(); } catch { /* noop */ }
        try { await reader.cancel(); } catch { /* noop */ }
      }
      clearIdleTimer();
      try { reader.releaseLock(); } catch { /* noop */ }
    }

    if (!sawDone && !finishReason) {
      throw Object.assign(new Error('Magpie Stream 异常中断：未收到结束标记或 finish_reason'), {
        code: 'STREAM_TRUNCATED_EOF',
      });
    }

    const elapsedMs = Math.round(performance.now() - started);
    const rec = {
      role,
      actorId,
      stream: true,
      firstTokenMs,
      elapsedMs,
      promptTokens: usage.prompt_tokens ?? null,
      cachedTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
      completionTokens: usage.completion_tokens ?? null,
      finishReason,
      toolCallsCount: 0,
    };
    callRecords.push(rec);
    onCallRecord?.(rec);
    yield { type: 'finish', finishReason, usage };
  }

  return {
    model,
    call,
    stream,
    getCallRecords: () => [...callRecords],
  };
}

import { markModelInvocation, tracksPhysicalCall } from './play-model-invocation.mjs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createAtomicJsonFile, hostError } from './batch1-02-host-support.mjs';
import { projectModelCallContext } from './batch1-02-model-host.mjs';
import { isModelContentFiltered, normalizeModelFailure, modelHttpFailure } from './model-failure.mjs';
import { projectOpenAiUsage, withModelFailureDetails } from './rph-0.2-model-provider.mjs';

/** Instance-local provider owner; credentials never enter the public DTO or portable backup. */
export function createDesktop02ModelOwner({ root, fetchImpl = fetch, authorizedCapability, maxTokens, onSdkCall, onCall }) {
  if (maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens < 1))
    throw hostError('MODEL_OUTPUT_CAP_INVALID', '单请求输出上限须为正整数');
  const profiles = createAtomicJsonFile({ file: join(root, 'model-provider.json') });
  const secrets = createAtomicJsonFile({ file: join(root, 'model-credentials.json') });
  const provider = 'openai-compatible';
  const initial = () => ({ revision: 0, endpoint: '', models: [] });
  const read = async () => await profiles.read() ?? initial();
  const endpoint = value => {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || url.search)
      throw hostError('MODEL_ENDPOINT_INVALID', '请提供不含凭据的接口地址');
    return url.href.replace(/\/$/, '');
  };
  const assertProvider = id => { if (id !== provider) throw hostError('MODEL_PROVIDER_INVALID', '接口身份无效'); };
  const ready = async () => {
    const row = await read(), credential = await secrets.read();
    if (!row.endpoint || !credential?.key) throw hostError('MODEL_NOT_CONFIGURED', '请先保存接口地址、密钥与模型目录');
    return { row, credential };
  };
  const request = async (path, init = {}, meter) => {
    const { row, credential } = await ready();
    const url = endpoint(row.endpoint) + path;
    if (meter) meter.sent = true;
    const response = await fetchImpl(url, { ...init, headers: {
      'content-type': 'application/json', authorization: 'Bearer ' + credential.key, ...init.headers } });
    if (!response.ok) throw await modelHttpFailure(response, hostError('MODEL_HTTP_FAILED', '模型接口未接受请求'),
      meter && ((usage, finishReason) => { meter.usage = usage; meter.finishReason = finishReason; }));
    return response.json();
  };
  const settings = {
    async read() {
      const row = await read(), credential = await secrets.read();
      return { ok: true, value: { providers: [{ id: provider, title: 'OpenAI-compatible', active: Boolean(row.endpoint),
        endpoint: row.endpoint, models: row.models, revision: row.revision, protocol: 'chat-completions',
        configurationStatus: 'addressed', endpointWritable: true, keyWritable: true,
        keyState: credential?.key ? 'configured' : 'unconfigured', discoverable: true, setupAvailable: false }] } };
    },
    async saveEndpoint(id, revision, value) {
      assertProvider(id); const url = endpoint(value);
      return profiles.change(current => {
        const row = current ?? initial();
        if (revision !== row.revision) throw hostError('MODEL_SETTINGS_STALE', '接口配置已改变，请重新读取');
        return { value: { ...row, revision: revision + 1, endpoint: url, models: [] }, result: { ok: true } };
      });
    },
    async replaceKey(id, value) {
      assertProvider(id);
      if (typeof value !== 'string' || !/^[\x21-\x7e]+$/.test(value) || value.length < 3)
        throw hostError('MODEL_CREDENTIAL_INVALID', '请只输入密钥本身');
      await secrets.change(() => ({ value: { key: value }, result: true })); return { ok: true };
    },
    async discover(id) {
      assertProvider(id); const before = await read();
      const response = await request('/models');
      if (!Array.isArray(response.data) || response.data.some(row => typeof row.id !== 'string'))
        throw hostError('MODEL_DIRECTORY_INVALID', '接口未返回有效模型目录');
      const models = [...new Set(response.data.map(row => row.id))];
      await profiles.change(current => {
        if (current?.revision !== before.revision) throw hostError('MODEL_SETTINGS_STALE', '模型目录读取期间接口已改变');
        return { value: { ...current, revision: current.revision + 1, models }, result: true };
      });
      return { ok: true, value: { providerId: id, models } };
    },
    async readCatalog() { const row = await read(); return { ok: true, value: row.models.map(model => ({ provider, model })) }; },
  };
  const assertModelSelection = async selection => {
    if (authorizedCapability) return authorizedCapability.assertModelSelection(selection);
    const row = await read();
    return selection?.provider === provider && row.models.includes(selection.model) && Boolean(row.endpoint);
  };
  const transport = {
    [tracksPhysicalCall]: true,
    async open() { return { id: randomUUID() }; },
    async close() {},
    async run(input) {
      if (!await assertModelSelection(input.modelSelection)) throw hostError('MODEL_NOT_CONFIGURED', '请先显式选择已读取目录中的模型');
      const started = performance.now();
      const outputCap = input.maxTokens ?? maxTokens;
      if (outputCap !== undefined && (!Number.isSafeInteger(outputCap) || outputCap < 1 || maxTokens !== undefined && outputCap > maxTokens))
        throw hostError('MODEL_OUTPUT_CAP_INVALID', '请求输出上限须为正整数且不超过宿主上限');
      const messages = input.messages.map(row => ({ role: row.role, content: row.text ?? row.content }));
      const context = input.callContext === undefined ? undefined : projectModelCallContext(input.callContext);
      if (context) context.httpRetryCount ??= 0;
      const tools = Object.keys(input.tools ?? {}).map(name => ({ type: 'function', function: { name,
        description: name, parameters: { type: 'object', additionalProperties: true } } }));
      const totalUsage = keys => {
        const usage = Object.fromEntries(keys.map(key => [key, 0]));
        for (const row of sdkCalls) for (const key of keys) {
          const value = row.projectedUsage?.[key];
          usage[key] = typeof value === 'number' && Number.isFinite(value) && typeof usage[key] === 'number'
            ? usage[key] + value : null;
        }
        return usage;
      };
      let completedCalls = 0;
      const sdkCalls = [];
      try {
        for (let step = 0; step < 12; step++) {
          input.signal?.throwIfAborted();
          const sdkCall = { callId: randomUUID(), sequence: step + 1, maxTokens: outputCap ?? null,
            provider: input.modelSelection.provider, model: input.modelSelection.model,
            ...(context ? { callContext: step === 0 ? context : { ...context, requestId: randomUUID(),
              toolRound: (context.toolRound ?? 0) + step, httpRetryCount: 0 } } : {}) };
          sdkCalls.push(sdkCall);
          const meter = { sent: Boolean(authorizedCapability) };
          const sdkStarted = performance.now(), startedAt = new Date().toISOString(); let response, original;
          sdkCall.startedAt = startedAt;
          try {
            const body = { model: input.modelSelection.model, messages, ...(tools.length ? { tools } : {}),
              ...(outputCap === undefined ? {} : { max_tokens: outputCap }) };
            response = authorizedCapability
              ? await authorizedCapability.complete({ ...body, modelSelection: input.modelSelection, signal: input.signal }, meter)
              : await request('/chat/completions', { method: 'POST', signal: input.signal, body: JSON.stringify(body) }, meter);
          } catch (failure) {
            if (!meter.sent) throw failure;
            original = normalizeModelFailure(failure);
          } finally { if (meter.sent) markModelInvocation(); }
          const choice = response?.choices?.[0], message = choice?.message;
          sdkCall.elapsedMs = performance.now() - sdkStarted;
          sdkCall.usage = response?.usage ?? meter.usage ?? null;
          sdkCall.projectedUsage = projectOpenAiUsage(sdkCall.usage);
          sdkCall.ttftMs = response?.ttftMs ?? meter.ttftMs ?? null;
          sdkCall.finishReason = choice?.finish_reason ?? meter.finishReason ?? null;
          if (!original) {
            if (isModelContentFiltered(response?.error) || isModelContentFiltered(choice))
              original = normalizeModelFailure(hostError('content_filter', ''));
            else if (!Number.isFinite(sdkCall.usage?.prompt_tokens) || !Number.isFinite(sdkCall.usage?.completion_tokens)
              || !Number.isSafeInteger(sdkCall.projectedUsage.inputTokens) || !Number.isSafeInteger(sdkCall.projectedUsage.outputTokens))
              original = hostError('MODEL_RECEIPT_INVALID', '模型未返回完整用量回执');
            else if (!message?.tool_calls?.length && (!message || (message.content !== null && typeof message.content !== 'string')))
              original = hostError('MODEL_RECEIPT_INVALID', '模型未返回正文');
            else if (!message.tool_calls?.length && !message.content?.trim())
              original = hostError('MODEL_EMPTY_RESPONSE', '模型正常结束但未返回正文或工具调用');
            else if (message?.tool_calls?.length && sdkCall.finishReason === 'length')
              original = hostError('MODEL_OUTPUT_INCOMPLETE', '工具调用因输出上限截断，不能执行');
          }
          const measured = { ttftMs: sdkCall.ttftMs, finishReason: sdkCall.finishReason, usage: sdkCall.projectedUsage };
          sdkCall.state = original ? (input.signal?.aborted || original.name === 'AbortError' ? 'cancelled' : 'failed') : 'completed';
          if (original) {
            sdkCall.error = { code: typeof original.code === 'string' && original.code ? original.code : original.name ?? 'MODEL_REQUEST_FAILED' };
            const outputStarted = meter.outputStarted || Boolean(message?.tool_calls?.length || message?.content?.trim?.());
            if (sdkCall.usage || sdkCall.finishReason || sdkCall.ttftMs !== null || outputStarted)
              original = withModelFailureDetails(original, { ...measured, ...(outputStarted ? { outputStarted: true } : {}) });
          }
          const recordFailure = failure => {
            if (!original) original = withModelFailureDetails(failure, { ...measured, retryable: false });
            else original = withModelFailureDetails(original, { retryable: false, usageRecordError: original.usageRecordError
              ? new AggregateError([original.usageRecordError, failure], '用量记录失败') : failure });
          };
          if (onCall) try {
            await onCall({ callId: sdkCall.callId, provider: sdkCall.provider, model: sdkCall.model,
              ...(input.usageContext === undefined ? {} : { usageContext: input.usageContext }),
              ...(sdkCall.callContext ? { callContext: sdkCall.callContext } : {}),
              startedAt, elapsedMs: sdkCall.elapsedMs, ...measured, state: sdkCall.state,
              ...(sdkCall.error ? { error: { ...sdkCall.error, message: '模型调用失败；原错误由caller保留' } } : {}) });
          } catch (failure) { recordFailure(failure); }
          try { await onSdkCall?.(structuredClone(sdkCall)); } catch (failure) { recordFailure(failure); }
          if (original) throw original;
          completedCalls++;
          if (!message.tool_calls?.length) {
            return { text: message.content, finishReason: sdkCall.finishReason, receipt: { ...(onCall ? {} : { callId: randomUUID() }),
              usage: totalUsage(['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']), elapsedMs: performance.now() - started,
              startedAt: sdkCalls[0]?.startedAt ?? null, ttftMs: sdkCalls.find(row => row.ttftMs !== null && row.ttftMs !== undefined)?.ttftMs ?? null, usageRecorded: typeof onCall === 'function', sdkCalls } };
          }
          messages.push(message);
          const batch = message.tool_calls.map(call => {
            const fn = input.tools?.[call.function?.name];
            if (call.type !== 'function' || typeof fn !== 'function') throw hostError('MODEL_TOOL_INVALID', '模型请求了未开放工具');
            const args = JSON.parse(call.function.arguments);
            if (args === null || typeof args !== 'object' || Array.isArray(args)) throw hostError('MODEL_TOOL_INVALID', '工具参数须为对象');
            return { call, fn, args };
          });
          for (const { call, fn, args } of batch) {
            input.signal?.throwIfAborted();
            const result = await fn(args, { signal: input.signal });
            input.signal?.throwIfAborted();
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result ?? null) });
          }
        }
        throw hostError('MODEL_TOOL_LIMIT', '当前工具回合达到上限，请读取已完成草稿');
      } catch (error) { throw completedCalls ? withModelFailureDetails(error, { unknown: true }) : error; }
    },
  };
  return Object.freeze({ settings: authorizedCapability?.settings ?? settings, transport, assertModelSelection });
}

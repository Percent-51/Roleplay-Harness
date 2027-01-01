// Shared text-only Chat Completions transport over an injected DSH SDK call.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
function assertNativeTextMessages(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('TEXT_MESSAGES_REQUIRED');
  for (const row of rows) {
    if (!row || !['system', 'user', 'assistant'].includes(row.role) || typeof row.content !== 'string' || row.tool_calls) throw new Error('UNSUPPORTED_NATIVE_MESSAGE');
  }
}
export function nativeTextMessages(rows, { createAssistantMessage, createSystemMessage }, sourceProvider, sourceModel) {
  assertNativeTextMessages(rows);
  return rows.map(row => {
    if (row.role === 'system') return createSystemMessage(row.content);
    const content = [{ type: 'text', text: row.content }];
    return row.role === 'user' ? { role: 'user', content }
      : createAssistantMessage({ content, source: { provider: sourceProvider, model: sourceModel } });
  });
}

const NATIVE_CLIENT_OPTIONAL_SAMPLING_KEYS = new Set([
  'presence_penalty', 'frequency_penalty', 'top_p', 'top_k', 'min_p', 'repetition_penalty',
  'logit_bias', 'seed', 'n', 'logprobs', 'top_logprobs', 'stop', 'user', 'response_format',
]);

export function validateNativeTextEndpoint({ port, defaultMaxTokens = 4096 }) {
  if (!Number.isInteger(port) || port < 1024 || [3080,3181,3280].includes(port)) throw new Error('ISOLATED_PORT_REQUIRED');
  if (!Number.isSafeInteger(defaultMaxTokens) || defaultMaxTokens <= 0) throw new Error('POSITIVE_OUTPUT_BUDGET_REQUIRED');
}

export async function startNativeTextTransport({ port, allowedOrigins = [], defaultMaxTokens = 4096, models, prepareCall, sdk, allowNativeClientSamplingFields = false, nativeStopSequences = false, busyCode = 'NATIVE_MODEL_BUSY', protocol = 'dsh-sdk', recordUpstreamStatus = false, onCall = () => {} }) {
  validateNativeTextEndpoint({ port, defaultMaxTokens });
  if (!Array.isArray(models) || !models.length || models.some(model => typeof model !== 'string' || !model)
    || typeof prepareCall !== 'function' || typeof sdk?.createAssistantMessage !== 'function' || typeof sdk?.createSystemMessage !== 'function') {
    throw new TypeError('Explicit model list, SDK and prepared-call factory are required');
  }
  const allowedModels = [...models];
  const calls = [];
  let active = false;
  const controllers = new Set();
  const server = http.createServer(async (request, response) => {
    if (request.headers.host !== `127.0.0.1:${port}` || (request.headers.origin && !allowedOrigins.includes(request.headers.origin))) { response.writeHead(403).end(); return; }
    if (request.headers.origin) {
      response.setHeader('Access-Control-Allow-Origin', request.headers.origin);
      response.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
      response.setHeader('Vary', 'Origin');
    }
    if (request.method === 'OPTIONS') { response.writeHead(204).end(); return; }
    if (request.method === 'GET' && request.url === '/v1/models') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ data: allowedModels.map(id => ({ id, object: 'model' })) })); return;
    }
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') { response.writeHead(404).end(); return; }
    if (active) { response.writeHead(409).end(JSON.stringify({ error: { message: busyCode } })); return; }
    active = true; // Reserve before reading the body; a slow upload also owns the slot.
    let call;
    const controller = new AbortController(); controllers.add(controller);
    const abort = () => { if (!response.writableEnded) controller.abort(); };
    response.once('close', abort);
    try {
      request.setEncoding('utf8');
      let raw = ''; for await (const chunk of request) { raw += chunk; if (raw.length > 2 * 1024 * 1024) throw new Error('BODY_TOO_LARGE'); }
      const body = JSON.parse(raw);
      if (!allowedModels.includes(body.model) || typeof body.stream !== 'boolean' || body.tools?.length || (!nativeStopSequences && !allowNativeClientSamplingFields && body.stop?.length)) throw new Error('UNSUPPORTED_NATIVE_OPTIONS');
      const supported = new Set(['model','messages','stream','temperature','max_tokens','max_completion_tokens','stream_options']);
      if (nativeStopSequences) {
        supported.add('stop');
        if (body.stop != null && typeof body.stop !== 'string'
          && (!Array.isArray(body.stop) || body.stop.some(value => typeof value !== 'string'))) {
          throw Object.assign(new Error('Stop sequences must be text or a text array'), { code: 'UNSUPPORTED_NATIVE_OPTIONS' });
        }
      }
      const extraKeys = Object.keys(body).filter(key => !supported.has(key));
      const disallowedKeys = allowNativeClientSamplingFields
        ? extraKeys.filter(key => !NATIVE_CLIENT_OPTIONAL_SAMPLING_KEYS.has(key))
        : extraKeys;
      if (disallowedKeys.length > 0 || (body.stream_options &&
        (Object.keys(body.stream_options).some(key=>key!=='include_usage') || typeof body.stream_options.include_usage!=='boolean'))) {
        throw Object.assign(new Error('Unsupported generation options must not be silently ignored'),{code:'UNSUPPORTED_NATIVE_OPTIONS'});
      }
      assertNativeTextMessages(body.messages);
      const maxTokens = body.max_completion_tokens ?? body.max_tokens ?? defaultMaxTokens;
      if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0) throw Object.assign(new Error('Output budget must be a positive integer'),{code:'INVALID_OUTPUT_BUDGET'});
      call = { id: randomUUID(), startedAt: new Date().toISOString(), model: body.model, protocol,
        nativeProtocol: 'openai-completions', nativeStream: body.stream, requestFields: Object.keys(body), maxTokens,
        ...(extraKeys.length > 0 ? { ignoredSamplingFields: extraKeys } : {}),
        budgetSource: body.max_completion_tokens != null ? 'native-max-completion-tokens' : body.max_tokens != null ? 'native-max-tokens' : 'bridge-default',
        textDeltas: 0, textChars: 0, finished: false, cancelled: false };
      calls.push(call); onCall(call);
      const controls = { maxTokens,
        ...(nativeStopSequences && body.stop != null ? { stop: typeof body.stop === 'string' ? [body.stop] : body.stop } : {}),
        ...(typeof body.temperature === 'number' ? { temperature: body.temperature } : {}) };
      const prepared = await prepareCall(body.model, { controls, signal: controller.signal });
      const messages = nativeTextMessages(body.messages, sdk, prepared.provider, prepared.model);
      call.protocol = prepared.api ?? 'dsh-sdk';
      call.upstreamProvider = prepared.provider; call.upstreamModel = prepared.model;
      let started = false;
      const created = Math.floor(Date.now() / 1000);
      const textParts = [];
      const write = (delta, finish = null) => {
        if (!started) {
          response.setHeader('Content-Type', 'text/event-stream');
          response.writeHead(200, { 'Cache-Control': 'no-cache' });
          response.flushHeaders();
          started = true;
        }
        response.write(`data: ${JSON.stringify({ id: call.id, object: 'chat.completion.chunk', model: body.model,
          choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      };
      for await (const chunk of prepared.stream({ model: body.model, messages, signal: controller.signal, ...controls })) {
        if (chunk.type === 'text-delta') {
          call.textDeltas++; call.textChars += chunk.text.length;
          if (chunk.text.length) {
            if (body.stream) write({ content: chunk.text });
            else textParts.push(chunk.text);
          }
        }
        else if (chunk.type === 'usage') call.usage = chunk.usage;
        else if (chunk.type === 'finish') {
          call.upstreamFinished = true; call.finish = chunk.reason.kind;
          if (controller.signal.aborted || chunk.reason.kind === 'aborted') throw Object.assign(new Error('OFFICIAL_MODEL_ABORTED'),{
            code:controller.signal.aborted?'MODEL_CANCELLED':'MODEL_ABORTED',
          });
          if (!['stop','max-tokens'].includes(chunk.reason.kind)) throw Object.assign(new Error('OFFICIAL_MODEL_FAILED'), {
            code: chunk.reason.failure?.code ?? chunk.reason.code ?? 'UNSUPPORTED_FINISH', status: chunk.reason.failure?.status,
          });
          if (call.textChars === 0) throw Object.assign(new Error('Model ended without visible response text'),{
            code:chunk.reason.kind === 'max-tokens' ? 'MODEL_OUTPUT_BUDGET_EXHAUSTED' : 'MODEL_EMPTY_OUTPUT',
          });
          call.finished = true; call.truncated = chunk.reason.kind === 'max-tokens';
          if (body.stream) write({}, chunk.reason.kind === 'max-tokens' ? 'length' : 'stop');
        }
      }
      if (!call.finished) throw new Error('OFFICIAL_MODEL_NO_FINISH');
      const usage = call.usage && { prompt_tokens: call.usage.inputTokens,
        completion_tokens: call.usage.outputTokens, total_tokens: call.usage.totalTokens };
      if (body.stream) {
        if (body.stream_options?.include_usage && usage) response.write(`data: ${JSON.stringify({id:call.id,object:'chat.completion.chunk',model:body.model,choices:[],usage})}\n\n`);
        response.end('data: [DONE]\n\n');
      } else {
        if (controller.signal.aborted) throw Object.assign(new Error('OFFICIAL_MODEL_ABORTED'), { code: 'MODEL_CANCELLED' });
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ id: call.id, object: 'chat.completion', created, model: body.model,
          choices: [{ index: 0, message: { role: 'assistant', content: textParts.join('') },
            finish_reason: call.truncated ? 'length' : 'stop' }], ...(usage ? { usage } : {}) }));
      }
    } catch (error) {
      const code = controller.signal.aborted ? 'MODEL_CANCELLED' : /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'NATIVE_MODEL_TRANSPORT_FAILED';
      if (call) {
        call.errorCode = code; call.cancelled = controller.signal.aborted;
        if (recordUpstreamStatus && Number.isInteger(error.status)) call.upstreamStatus = error.status;
      }
      if (!response.headersSent) response.writeHead(502, { 'Content-Type': 'application/json' });
      if (!response.destroyed) response.end(response.getHeader('Content-Type') === 'text/event-stream'
        ? `data: ${JSON.stringify({ error: { message: code } })}\n\n`
        : JSON.stringify({ error: { message: code } }));
    } finally { if (call) call.endedAt = new Date().toISOString(); active = false; controllers.delete(controller); response.off('close', abort); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { baseURL: `http://127.0.0.1:${port}/v1`, defaultMaxTokens, calls,
    async close() { for (const controller of controllers) controller.abort(); await new Promise(resolve => server.close(resolve)); },
  };
}

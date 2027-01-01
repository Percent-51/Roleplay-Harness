// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from llm/llm-retry: per-request bounded backoff and cancellable waits.
import { setTimeout as delay } from 'node:timers/promises';
import { isPermanentLlmFailure } from './llm-failure.mjs';

const TRANSIENT_CODE = new Set(['ECONNRESET', 'ETIMEDOUT',
  'MODEL_OUTPUT_INCOMPLETE', 'server_error', 'rate_limit', 'RATE_LIMIT', 'TRANSPORT', 'TIMEOUT', 'SERVER',
  'INVALID_TOOL_ARGUMENTS']);
const statusOf = error => Number(error?.status ?? error?.statusCode ?? error?.response?.status ?? error?.cause?.status);

export const isEmptyModelResponse = error => error?.code === 'MODEL_EMPTY_RESPONSE'
  || error?.code === 'UPSTREAM_EMPTY_COMPLETION';

export function lostUsageReceipt(error) {
  return Boolean(error?.usageRecordError || error?.code === 'MODEL_USAGE_STORAGE' && error.modelInvoked === true);
}

export function unresolvedModelCall(error) {
  return error?.unknown === true || lostUsageReceipt(error);
}

export function cannotReplayModelRequest(error) {
  return error?.name === 'AbortError' || unresolvedModelCall(error) || error?.retryable === false
    || Boolean(error?.partialText || error?.outputStarted);
}

function forbidden(error) {
  const status = statusOf(error);
  const networkFailure = ['ECONNRESET', 'ETIMEDOUT'].includes(error?.code)
    || ['ECONNRESET', 'ETIMEDOUT'].includes(error?.cause?.code);
  return cannotReplayModelRequest(error)
    || isPermanentLlmFailure(error)
    || (error instanceof TypeError && !networkFailure) || error instanceof SyntaxError
    || (status >= 400 && status < 500 && status !== 429);
}

export function isRetryableLlmError(error) {
  if (forbidden(error)) return false;
  return transient(error);
}

// Only the request owner may retry a transient failure. Once it has returned
// an error, a surrounding workflow must not start a new turn to retry it.
export function isLlmRequestFailure(error) {
  return forbidden(error) || transient(error);
}

function transient(error) {
  if (isEmptyModelResponse(error)) return true;
  const status = statusOf(error);
  if (Number.isInteger(status) && status >= 400) return status === 429 || status >= 500 && status < 600;
  // pi-ai can flatten an SSE relay failure into the error message. Never scan
  // ordinary output, or infer a status from numbers quoted by a gateway.
  if (/upstream.?sse.?stream.?failed/i.test(error?.code ?? '') || /upstream.?sse.?stream.?failed/i.test(error?.message ?? '')) return true;
  return TRANSIENT_CODE.has(error?.code) || TRANSIENT_CODE.has(error?.type)
    || TRANSIENT_CODE.has(error?.cause?.code) || TRANSIENT_CODE.has(error?.error?.code)
    || TRANSIENT_CODE.has(error?.error?.type);
}

function retryAfterMs(error) {
  const ms = error?.providerRetryAfterMs ?? error?.retryAfterMs;
  if (Number.isFinite(ms) && ms >= 0) return ms;
  const headers = error?.headers ?? error?.response?.headers;
  const milliseconds = Number(headers?.get?.('retry-after-ms') ?? headers?.['retry-after-ms'] ?? headers?.['Retry-After-Ms']);
  if (Number.isFinite(milliseconds) && milliseconds > 0) return milliseconds;
  const raw = headers?.get?.('retry-after') ?? headers?.['retry-after'] ?? headers?.['Retry-After'] ?? error?.retryAfter;
  if (raw === undefined || raw === null) return 0;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

const defaultSleep = (ms, signal) => delay(ms, undefined, { signal });

async function cancellableSleep(sleep, ms, signal) {
  if (!signal) return sleep(ms, signal);
  signal.throwIfAborted();
  let onAbort;
  const stopped = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try { return await Promise.race([Promise.resolve().then(() => {
    signal.throwIfAborted();
    return sleep(ms, signal);
  }), stopped]); }
  finally { signal.removeEventListener('abort', onAbort); }
}

export async function waitForEmptyResponseRetry({ error, signal, sleep = defaultSleep }) {
  signal?.throwIfAborted();
  if (!isEmptyModelResponse(error) || forbidden(error)) throw error;
  const waitMs = Math.max(1500 + Math.floor(Math.random() * 1001), retryAfterMs(error));
  if (waitMs > 2147483647) throw error;
  await cancellableSleep(sleep, waitMs, signal);
  signal?.throwIfAborted();
}

function requestBackoff({ maxRetries = 3, baseDelayMs = 800, maxDelayMs = 15000,
  signal, retryEmptyResponse = true, isRetryable, beforeRetry, sleep = defaultSleep }) {
  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) throw new TypeError('maxRetries 须为非负整数');
  if (!Number.isFinite(baseDelayMs) || baseDelayMs < 0 || !Number.isFinite(maxDelayMs) || maxDelayMs < 0)
    throw new TypeError('退避时间须为非负有限数');
  let emptyRetried = false;
  return async (error, attempt) => {
    // A late cancellation must not turn a missing provider receipt into a
    // successful stop. The failure may wrap, rather than be, signal.reason.
    if (unresolvedModelCall(error)) throw error;
    signal?.throwIfAborted();
    if (attempt >= maxRetries || !isRetryableLlmError(error) || (isRetryable && !isRetryable(error))) throw error;
    if (isEmptyModelResponse(error)) {
      if (!retryEmptyResponse || emptyRetried) throw error;
      emptyRetried = true;
      await waitForEmptyResponseRetry({ error, signal, sleep });
    } else {
      const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.min(attempt, 1024));
      const jittered = Math.min(maxDelayMs, exponential * (0.8 + 0.4 * Math.random()));
      const waitMs = Math.max(jittered, retryAfterMs(error));
      // A server budget outside our timer range cannot be shortened honestly.
      if (waitMs > 2147483647) throw error;
      await cancellableSleep(sleep, waitMs, signal);
    }
    // Outside the provider try block: a rejected grant is not another failed attempt.
    signal?.throwIfAborted();
    if (beforeRetry) await beforeRetry(attempt + 1);
  };
}

/** Retries only the failing model request, never the enclosing tool round. */
export async function runWithLlmRetry(fn, options = {}) {
  const backoff = requestBackoff(options);
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted();
    try { return await fn(attempt); }
    catch (error) { await backoff(error, attempt); }
  }
}

/** The provider owns per-attempt usage; never replay a stream that exposed output. */
export async function* streamWithLlmRetry(open, options = {}) {
  const backoff = requestBackoff(options);
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted();
    let outputStarted = false, usage;
    try {
      for await (const event of open(attempt)) {
        // 失败尝试的用量已由 provider 单独入账，不能混入后一个成功回包。
        if (event.type === 'usage') { usage = event; continue; }
        if (event.type === 'finish' && usage) { yield usage; usage = undefined; }
        if (['text-delta', 'reasoning-delta', 'delta', 'reasoning'].includes(event.type) && !event.text) continue;
        if (['text-delta', 'delta', 'tool-call', 'tool_call', 'finish'].includes(event.type)) outputStarted = true;
        yield event;
      }
      if (usage) yield usage;
      return;
    } catch (error) {
      if (outputStarted) throw error;
      await backoff(error, attempt);
    }
  }
}

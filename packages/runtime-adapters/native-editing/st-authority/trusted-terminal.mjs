import { isDeepStrictEqual } from 'node:util';

const fail = (code, message) => Object.assign(new Error(message), { code });
const copy = value => structuredClone(value);
const keys = ['generation', 'documentId', 'requestId', 'runId', 'rowId', 'formatRevision'];
const scopeKeys = ['instanceId', 'workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const nonempty = value => typeof value === 'string' && value.length > 0;
const sync = (fn, ...args) => { const value = fn(...args); if (value?.then) { void Promise.resolve(value).catch(() => {}); throw fail('ST_TERMINAL_BINDING', '原terminal当前门必须同步'); } return value; };
const rowIdentity = row => ({ rowId: row?.extra?.world_runtime_message_id, swipe: row?.swipe_id ?? 0 });
const matchesRow = (row, context) => rowIdentity(row).rowId === context.rowId && rowIdentity(row).swipe === context.swipe;
const contextIdentity = context => Object.fromEntries([...keys, 'swipe', 'mode', 'provider', 'stream'].map(key => [key, context[key]]));
const unsupported = () => fail('ST_TERMINAL_UNSUPPORTED', '本次原provider/formatter不能授完整来源资格');
const validate = context => {
  if (!context || keys.some(key => !nonempty(context[key])) || !context.scope || context.scope.runtimeId !== 'sillytavern'
    || scopeKeys.some(key => !nonempty(context.scope[key])) || !Number.isSafeInteger(context.swipe) || context.swipe < 0
    || !Array.isArray(context.baselineRecords) || typeof context.stream !== 'boolean')
    throw fail('ST_TERMINAL_CONTEXT', '需要真实原生成身份/完整baseline');
  if (!['openai', 'deepseek'].includes(context.provider) || !['normal', 'continue', 'swipe'].includes(context.mode)
    || context.group === true || context.quiet === true || context.tools === true || context.dynamicEvents === true)
    throw unsupported();
  return Object.freeze({ ...copy(contextIdentity(context)), scope: Object.freeze(Object.fromEntries(scopeKeys.map(key => [key, context.scope[key]]))),
    baselineRecords: copy(context.baselineRecords) });
};
const choice = value => {
  if (!value || value.error || !Array.isArray(value.choices) || value.choices.length !== 1
    || (value.choices[0].index !== undefined && value.choices[0].index !== 0)) throw unsupported();
  const selected = value.choices[0], message = selected.delta ?? selected.message;
  if (!message || message.tool_calls || message.function_call || message.reasoning_content || message.reasoning
    || (message.content !== undefined && message.content !== null && typeof message.content !== 'string')) throw unsupported();
  return { text: message.content ?? '', finish: selected.finish_reason ?? null };
};
/** Consume a clone/tee supplied by the original provider owner, never the original forwarding body. */
export async function readStCompletedProviderText(response, { stream, signal, onObserverRetirement } = {}) {
  if (!response?.body) throw unsupported();
  let reader;
  if (typeof response.body.getReader === 'function') reader = response.body.getReader();
  else if (typeof response.body[Symbol.asyncIterator] === 'function' && typeof response.body.destroy === 'function') {
    // Stock node-fetch exposes a Node Readable, not a Web ReadableStream.
    const iterator = response.body[Symbol.asyncIterator]();
    reader = { read: () => iterator.next(), cancel(reason) { response.body.destroy(reason); return Promise.resolve(); }, releaseLock() {} };
  } else throw unsupported();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '', data = [], text = '', stopped = false, done = false;
  let retirement = null;
  const retireObserver = reason => {
    if (retirement) return;
    try { retirement = Promise.resolve(reader.cancel(reason)); }
    catch (error) { retirement = Promise.reject(error); }
    // Web tee cancellation may wait for the original forwarding branch.
    // Qualification failure returns now; the registry owns retirement drain.
    void retirement.catch(() => {});
    onObserverRetirement?.(retirement);
  };
  const dispatch = () => {
    if (!data.length) return;
    const payload = data.join('\n'); data = [];
    if (done) throw unsupported();
    if (payload === '[DONE]') { if (!stopped) throw unsupported(); done = true; return; }
    const selected = choice(JSON.parse(payload));
    if (stopped && selected.text) throw unsupported();
    text += selected.text;
    if (selected.finish !== null) { if (selected.finish !== 'stop') throw unsupported(); stopped = true; }
  };
  const line = value => { if (value === '') dispatch(); else if (value.startsWith('data:')) data.push(value.slice(5).replace(/^ /, '')); };
  const abort = () => { retireObserver(signal.reason); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    signal?.throwIfAborted();
    if (!Number.isInteger(response.status) || response.status < 200 || response.status >= 300) throw unsupported();
    while (true) {
      signal?.throwIfAborted();
      const next = await reader.read(); signal?.throwIfAborted();
      if (next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
      if (!stream) continue;
      let match;
      while ((match = /\r\n|\n|\r/.exec(buffer))) {
        // A trailing CR may be the first half of a CRLF split across chunks.
        if (match[0] === '\r' && match.index === buffer.length - 1) break;
        line(buffer.slice(0, match.index)); buffer = buffer.slice(match.index + match[0].length);
      }
    }
    buffer += decoder.decode();
    if (!stream) {
      const selected = choice(JSON.parse(buffer));
      if (selected.finish !== 'stop') throw unsupported();
      return selected.text;
    }
    if (buffer.endsWith('\r')) { line(buffer.slice(0, -1)); buffer = ''; }
    if (buffer) line(buffer);
    dispatch();
    if (!done || !stopped) throw unsupported();
    return text;
  } catch (error) {
    // This is the provider owner's independent observer branch. Detach it on
    // rejection so stock node-fetch's clone cannot backpressure forwarding.
    // Never destroy/cancel the original forwarding Response or retry it.
    retireObserver();
    throw error;
  } finally { signal?.removeEventListener('abort', abort); reader.releaseLock(); }
}

/** Trusted provider + exact native formatter + original atomic saved reader. No browser completion flag. */
export function createStTrustedTerminalRegistry({ readGenerationContext, assertCurrent, formatCompleted, readSavedRecords } = {}) {
  if ([readGenerationContext, assertCurrent, formatCompleted, readSavedRecords].some(fn => typeof fn !== 'function'))
    throw new TypeError('原provider身份/formatter/atomic saved reader四接口必需');
  let state = 'open'; const observations = new WeakMap(), receipts = new WeakMap(), pending = new Set(), failures = [];
  const admit = () => { if (state !== 'open') throw fail('ST_TERMINAL_RETIRED', '原terminal准入已关闭'); };
  const assert = (request, context) => {
    const current = validate(sync(readGenerationContext, request));
    if (!isDeepStrictEqual(current, context) || sync(assertCurrent, request, context) !== true)
      throw fail('ST_TERMINAL_STALE', '原生成/账号/文档/规则已变化');
  };
  const track = callback => {
    const operation = Promise.resolve().then(callback); pending.add(operation);
    operation.then(() => pending.delete(operation), error => { pending.delete(operation); failures.push(error); });
    return operation;
  };
  const flush = async () => {
    const results = await Promise.allSettled([...pending]);
    // Once admission is shut, accepted observer work may still register its
    // cancellation/drain child. Finish those children before reporting failure.
    if (state !== 'open') {
      while (pending.size) results.push(...await Promise.allSettled([...pending]));
    }
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  };
  return Object.freeze({
    contract: 'st-trusted-completed-terminal@1',
    observeProviderResponse(request, response, { signal } = {}) {
      admit();
      if (observations.has(request)) throw fail('ST_TERMINAL_REUSE', '同原生成不得二次观察provider');
      const context = validate(sync(readGenerationContext, request)); assert(request, context);
      const record = { context, text: null, verified: false }; observations.set(request, record);
      record.operation = track(async () => {
        const text = await readStCompletedProviderText(response, { stream: context.stream, signal,
          onObserverRetirement(operation) {
            pending.add(operation);
            operation.then(() => pending.delete(operation), error => { pending.delete(operation); failures.push(error); });
          } });
        assert(request, context); record.text = text; return Object.freeze({ observed: true });
      });
      return record.operation;
    },
    verifySaved(request) {
      admit(); const record = observations.get(request);
      if (!record || record.verified || record.verifying) throw fail('ST_TERMINAL_REUSE', '缺原provider观察或完成稿已核');
      record.verifying = true;
      return track(async () => {
        await record.operation; assert(request, record.context);
        const formatted = await formatCompleted({ request, context: record.context, providerText: record.text, baselineRecords: copy(record.context.baselineRecords) });
        if (formatted?.supported !== true || !formatted.row || formatted.row.is_user !== false
          || !matchesRow(formatted.row, record.context) || !nonempty(formatted.row.mes)) throw unsupported();
        const saved = await readSavedRecords(request, record.context); assert(request, record.context);
        if (!Array.isArray(saved)) throw fail('ST_TERMINAL_SAVE', '需要原atomic保存后完整records');
        const baseline = copy(record.context.baselineRecords), targetIndices = baseline.flatMap((row, index) => matchesRow(row, record.context) ? [index] : []);
        if (record.context.mode === 'normal') {
          if (targetIndices.length) throw fail('ST_TERMINAL_ROW', '普通新生成不能覆盖原目标');
          baseline.push(formatted.row);
        } else {
          if (targetIndices.length !== 1) throw fail('ST_TERMINAL_ROW', 'continue/swipe必须唯一原目标');
          baseline[targetIndices[0]] = formatted.row;
        }
        if (!isDeepStrictEqual(saved, baseline) || saved.filter(row => matchesRow(row, record.context)).length !== 1)
          throw fail('ST_TERMINAL_SAVE', '原保存全稿/唯一row/swipe与原formatter不符');
        const receipt = Object.freeze({ scope: record.context.scope, requestId: record.context.requestId,
          runId: record.context.runId, rowId: record.context.rowId, swipe: record.context.swipe, completedText: formatted.row.mes });
        record.verified = true; receipts.set(receipt, { request, context: record.context, consumed: false }); return receipt;
      }).finally(() => { record.verifying = false; });
    },
    readTrustedNativeTerminal(request, receipt) {
      admit(); const record = receipts.get(receipt);
      if (!record || record.request !== request || record.consumed) throw fail('ST_TERMINAL_RECEIPT', '非本registry真实核证terminal');
      assert(request, record.context); record.consumed = true; return receipt;
    },
    beginRetire() { if (state === 'open') state = 'retiring'; },
    flush,
    async retire() { if (state === 'closed') return; state = 'retiring'; await flush(); state = 'closed'; },
    inspect: () => Object.freeze({ state, pending: pending.size, failures: failures.length }),
    capabilities: Object.freeze({ trustedTerminalSource: true, actualGenerateCaller: false, actualFormatter: false }),
  });
}

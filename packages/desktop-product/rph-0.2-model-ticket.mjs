import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { hostError } from './batch1-02-host-support.mjs';

export const FINAL_SOURCE_MODEL_TICKET = Object.freeze({ id: 'FINAL-SOURCE-JOURNEY-DS-20261128',
  playerInputs: 8, sdkCalls: 32, grossTokens: 180000, maxTokens: 4096, concurrency: 1, automaticRetries: 0, requestMaxBytes: 65536 });
const tokenKeys = ['inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens'];
const count = field => field?.present === true && Number.isSafeInteger(field.value) && field.value >= 0 ? field.value : null;
export function projectProviderUsage(value) {
  return { terminal: typeof value?.terminal === 'string' ? value.terminal : 'unknown',
    ...Object.fromEntries(['usagePresent', 'inputDetailsPresent', 'outputDetailsPresent'].map(key => [key, value?.[key] === true])),
    ...Object.fromEntries(tokenKeys.map(key => [key, { present: value?.[key]?.present === true,
      ...(count(value?.[key]) === null ? {} : { value: count(value[key]) }) }])) };
}

/** One ticket borrows the original usage store; no provider or credential owner here. */
export function createModelTicketController({ ticket = FINAL_SOURCE_MODEL_TICKET, modelUsage, recordPath, requestGrossUpperBound,
  grossBudgetMode = requestGrossUpperBound === undefined ? 'receipt-threshold' : 'hard-bound' } = {}) {
  if (ticket.id !== FINAL_SOURCE_MODEL_TICKET.id || ticket.concurrency !== 1 || ticket.automaticRetries !== 0 ||
    ['playerInputs', 'sdkCalls', 'grossTokens', 'maxTokens'].some(key => !Number.isSafeInteger(ticket[key]) || ticket[key] < 1 || ticket[key] > FINAL_SOURCE_MODEL_TICKET[key]))
    throw hostError('MODEL_TICKET_INVALID', '票只能保持或收紧已批准的8输入/32SDK/180000gross/4096上限');
  if (!['receipt-threshold', 'hard-bound'].includes(grossBudgetMode)) throw hostError('MODEL_TICKET_INVALID', 'gross预算模式无效');
  const requestMaxBytes = ticket.requestMaxBytes ?? FINAL_SOURCE_MODEL_TICKET.requestMaxBytes;
  if (!Number.isSafeInteger(requestMaxBytes) || requestMaxBytes < 1 || requestMaxBytes > FINAL_SOURCE_MODEL_TICKET.requestMaxBytes)
    throw hostError('MODEL_TICKET_INVALID', '本票SDK请求上限最多65536 bytes');
  const context = new AsyncLocalStorage(), pending = new Set();
  const scope = ticket.id;
  let inputs = 0, sdkCalls = 0, admitted = 0, gross = 0, active = false, stopped;
  const snapshot = () => ({ ticket: { ...ticket, requestMaxBytes }, grossBudgetMode, playerInputs: inputs, sdkCalls, admitted,
    grossTokens: admitted === 0 ? null : stopped?.unknownUsage ? null : gross,
    knownGrossTokens: gross, grossThresholdExceededBy: Math.max(0, gross - ticket.grossTokens), active,
    ...(stopped ? { stopped: { ...stopped } } : {}), recordPath,
    grossBoundAvailable: typeof requestGrossUpperBound === 'function' });
  const halt = (code, message, unknownUsage = false) => {
    stopped = stopped ? { ...stopped, unknownUsage: stopped.unknownUsage || unknownUsage } : { code, message, unknownUsage };
  };
  const check = () => { if (stopped) throw hostError(stopped.code, stopped.message); };
  let initial;
  const checkFresh = () => initial ??= modelUsage.query({ scope }).then(value => {
    if (value.records?.length) {
      halt('MODEL_TICKET_ALREADY_CONSUMED', '已有本票逐SDK记录，禁止以新controller重置已消费预算');
      check();
    }
  });
  const controller = {
    snapshot,
    async runPlayerInput(roundId, operation) {
      check();
      await checkFresh();
      check();
      if (typeof roundId !== 'string' || !roundId.trim()) throw hostError('MODEL_TICKET_ROUND_REQUIRED', '请提供本次真实玩家输入ID');
      if (inputs >= ticket.playerInputs) throw hostError('MODEL_TICKET_PLAYER_LIMIT', '本票玩家输入达到上限');
      inputs++;
      return context.run({ roundId }, operation);
    },
    async waitForIdle() { while (pending.size) await Promise.all([...pending]); },
    stream(connection, request, downstream) {
      return (async function* () {
        check();
        const round = context.getStore();
        if (!round) throw hostError('MODEL_TICKET_ROUND_REQUIRED', '本票SDK须属于已接纳玩家输入（含其辅助调用）');
        if (active) throw hostError('MODEL_TICKET_BUSY', '本票SDK并发上限为1');
        if (admitted >= ticket.sdkCalls) throw hostError('MODEL_TICKET_SDK_LIMIT', '本票SDK达到上限');
        if (!Number.isSafeInteger(request.maxTokens) || request.maxTokens < 1 || request.maxTokens > ticket.maxTokens)
          throw hostError('MODEL_TICKET_OUTPUT_CAP', '本票单请求输出上限为4096');
        if (gross >= ticket.grossTokens) {
          halt('MODEL_TICKET_GROSS_LIMIT', '原SDK累计gross达到停票阈值，禁止下一SDK'); check();
        }
        const requestBytes = Buffer.byteLength(JSON.stringify(request), 'utf8');
        if (requestBytes > requestMaxBytes) throw hostError('MODEL_TICKET_REQUEST_SIZE', '本票完整SDK请求超过65536 bytes，不截断输入');
        if (grossBudgetMode === 'hard-bound' && typeof requestGrossUpperBound !== 'function') throw hostError('MODEL_TICKET_GROSS_BOUND_UNAVAILABLE',
          '原SDK只有事后gross回执；须原宿主供应完整请求gross可信上界，才能执行180000硬总量票');
        active = true;
        let release; const done = new Promise(resolve => { release = resolve; }); pending.add(done);
        const started = performance.now();
        let row, original, bound, opened = false, binds = 0, net;
        const observations = [];
        let observerFailed = false;
        try {
          request.signal?.throwIfAborted();
          if (grossBudgetMode === 'hard-bound') {
            bound = await requestGrossUpperBound(request);
            if (!Number.isSafeInteger(bound) || bound < request.maxTokens) throw hostError('MODEL_TICKET_GROSS_BOUND_INVALID', '可信gross上界必须覆盖完整输入与最大输出');
            if (gross + bound > ticket.grossTokens) throw hostError('MODEL_TICKET_GROSS_LIMIT', '剩余gross不足以预留本次请求上界');
          }
          row = { scope, roundId: round.roundId, callId: randomUUID(), usage: { inputTokens: null, outputTokens: null, totalTokens: null }, elapsedMs: null,
            sdk: { ticketId: ticket.id, sequence: ++admitted, provider: request.provider, model: request.model, maxTokens: request.maxTokens,
              requestBytes, grossBudgetMode,
              state: 'admitted', actualSdk: null, grossTokens: null, reasoningTokens: null, cacheReadTokens: null, cacheWriteTokens: null, providerUsage: [] } };
          await modelUsage.record(row); // Recovery retains an admitted/unknown row if the process dies after dispatch.
          const observation = {
            bind(identity) {
              binds++; sdkCalls++;
              if (binds !== 1) { observerFailed = true; halt('MODEL_TICKET_DISPATCH_COUNT', '原无重试SDK出现额外dispatch', true); }
              const next = downstream?.bind(identity);
              const own = async value => { observations.push(projectProviderUsage(value)); await next?.(value); };
              if (next?.onStreamEvent) own.onStreamEvent = event => next.onStreamEvent(event);
              return own;
            },
            reportError() { observerFailed = true; downstream?.reportError(); },
          };
          opened = true;
          for await (const chunk of connection.stream(request, observation)) {
            if (chunk.type === 'usage') net = chunk.usage;
            yield chunk;
          }
          const reported = observations.at(-1);
          const actualGross = count(reported?.totalTokens);
          if (binds !== 1 || observerFailed || actualGross === null) {
            halt('MODEL_TICKET_USAGE_UNKNOWN', '本次SDK未返回可核对gross；停止后续调用，先核原provider回执', true);
            throw hostError(stopped.code, stopped.message);
          }
          if (grossBudgetMode === 'hard-bound' && (actualGross > bound || gross + actualGross > ticket.grossTokens)) {
            halt('MODEL_TICKET_GROSS_BOUND_BREACH', '原provider实际gross超过可信上界，停止本票');
            throw hostError(stopped.code, stopped.message);
          }
          row.sdk.state = 'completed';
        } catch (error) {
          original = error;
          if (row) {
            row.sdk.state = request.signal?.aborted ? 'cancelled' : 'failed';
            // Raw errors stay with the caller; the durable DTO must not copy credentials or upstream bodies.
            row.sdk.error = { code: error.code ?? error.name, message: 'SDK调用失败；原错误由caller保留' };
            const reported = count(observations.at(-1)?.totalTokens);
            if (!opened) halt('MODEL_TICKET_RECORD_FAILED', '请求前逐SDK记录写入失败，停止后续调用');
            if (opened && reported === null) halt('MODEL_TICKET_USAGE_UNKNOWN', '失败SDK的gross未知；停止后续调用', true);
          }
          throw error;
        } finally {
          try {
            if (row) {
              const last = observations.at(-1);
              row.sdk.actualSdk = binds === 1 ? true : opened ? null : false;
              row.sdk.grossTokens = count(last?.totalTokens);
              if (row.sdk.grossTokens !== null) {
                gross += row.sdk.grossTokens;
                if (grossBudgetMode === 'hard-bound' && (row.sdk.grossTokens > bound || gross > ticket.grossTokens))
                  halt('MODEL_TICKET_GROSS_BOUND_BREACH', '原provider实际gross超过可信上界，停止本票');
                else if (gross >= ticket.grossTokens) halt('MODEL_TICKET_GROSS_LIMIT', '原SDK累计gross达到停票阈值，禁止下一SDK');
              } else if (opened) halt('MODEL_TICKET_USAGE_UNKNOWN', '本次SDK gross未知；停止后续调用', true);
              if (row.sdk.state === 'admitted') row.sdk.state = request.signal?.aborted ? 'cancelled' : 'failed';
              for (const key of ['reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens']) row.sdk[key] = count(last?.[key]);
              row.sdk.providerUsage = observations;
              row.usage = { inputTokens: Number.isSafeInteger(net?.inputTokens) && net.inputTokens >= 0 ? net.inputTokens : null,
                outputTokens: Number.isSafeInteger(net?.outputTokens) && net.outputTokens >= 0 ? net.outputTokens : null,
                totalTokens: Number.isSafeInteger(net?.totalTokens) && net.totalTokens >= 0 ? net.totalTokens : null };
              row.elapsedMs = performance.now() - started;
              await modelUsage.record(row);
            }
          } catch (recordError) {
            halt('MODEL_TICKET_RECORD_FAILED', '逐SDK记录写入失败，停止后续调用', true);
            if (!original) throw recordError;
          } finally { active = false; pending.delete(done); release(); }
        }
      })();
    },
  };
  return Object.freeze(controller);
}

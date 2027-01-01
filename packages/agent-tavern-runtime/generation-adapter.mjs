import { stopTool } from '../dsh-harness/tool-circuit.mjs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { clone, failure, requireText } from './protocol.mjs';
import { pendingSettlementArchive } from './settlement-excerpts.mjs';
import { isEmptyModelResponse, isRetryableLlmError, waitForEmptyResponseRetry } from '../dsh-harness/llm-retry.mjs';
import { createReadingCircuit, createWriterRounds, emptyWriterRetryDone, emptyWriterRetryRequest } from './tool-round-contract.mjs';
import { checkedWriterFrame, checkRetryReads, createWriterReadDelivery, withWriterHistoryReview, writerCorrectionReadFrame, writerReadFrame, writerRetryReadFrame } from './writer-read-delivery.mjs';
import { writerHistoryReview } from './writer-history-review.mjs';
import { withVisibleSettingReferences } from './visible-setting-references.mjs';
import { observeWriterAdoption, toolDraft, useToolDraft, writerFrameFinish } from './writer-adoption.mjs';
import { assertSummaryFinish } from './history-compaction.mjs';
import {
  shouldFoldActiveTurnTools,
  liveToolReceipt,
  boundToolResultForContext,
  normalizeToolResultPruningMode,
  DEFAULT_BATCH_RESULT_MAX_CHARS,
  READ_TOOL_RESULT_TOOL,
} from './tool-result-pruner.mjs';

// 普通循环和 DSH 循环共用同一主笔请求边界。工具后的空停留给原正文选择逻辑处理。
function writerRoundStream(stream, writerCapacity, protocol) {
  const { correcting, source } = protocol;
  const recoveryId = randomUUID();
  let previous;
  return async function* send(packet, toolRound, emptyFinish) {
    const ownsEmpty = Boolean(packet.tools?.length || toolRound > 0);
    if (emptyFinish) await waitForEmptyResponseRetry({ signal: packet.signal,
      error: emptyFinish.emptyError ?? failure('MODEL_EMPTY_RESPONSE', '主笔工具轮空停') });
    const original = emptyFinish && previous?.finish === emptyFinish && previous.toolRound === toolRound
      ? previous.packet : undefined;
    let frame = writerReadFrame(packet);
    if (original) frame = await writerRetryReadFrame(packet, original, writerCapacity);
    else if (correcting && source && !emptyFinish) frame = await writerCorrectionReadFrame(packet, source, writerCapacity);
    previous = undefined;
    const request = { ...frame, callContext: { scene: 'at', role: 'writer', requestId: randomUUID(), recoveryId,
      phase: packet.continuation ? 'continuation' : 'writer', toolRound, emptyResponseRetry: Number(Boolean(emptyFinish)) },
      ...(ownsEmpty ? { llmRetry: { ...packet.llmRetry, retryEmptyResponse: false } } : {}) };
    function finishFrame(event) {
      const finish = writerFrameFinish(request, event);
      if (emptyFinish) return { ...finish, [emptyWriterRetryDone]: true };
      if ((toolRound > 0 || correcting) && event.finishReason !== 'tool_calls') previous = { packet, toolRound, finish };
      return finish;
    }
    let outputStarted = false, wroteText = false;
    try {
      const { events, delivered } = await stream(request, original ?? (correcting ? packet : undefined));
      if (!events?.[Symbol.asyncIterator]) throw failure('MODEL_STREAM_INVALID', '模型边界必须返回异步事件流');
      // A late tool block invalidates earlier prose. Drain text-only replies to
      // the provider's finish so its own failure and usage are preserved.
      const retryText = emptyFinish || correcting ? [] : undefined;
      let retryTool = false;
      for await (const event of events) {
        if ((event.type === 'delta' && event.text) || event.type === 'tool_call') outputStarted = true;
        if (!wroteText && event.type === 'delta' && typeof event.text === 'string' && event.text.trim()) wroteText = true;
        if (retryText) {
          packet.signal?.throwIfAborted();
          if (event.type === 'delta') { retryText.push(event); continue; }
          if (event.type === 'tool_call') { retryTool = true; continue; }
        }
        if (event.type === 'finish') {
          if (retryTool) throw failure('MODEL_TOOL_INVALID', '正文补问不允许调用工具');
          // An empty stop may select a draft from before these reads. Only a
          // reply written in this frame can carry its pages into correction.
          if (!correcting && toolRound > 0 && wroteText && event.finishReason !== 'tool_calls')
            protocol.source = { packet: original ?? packet, delivered };
          if (retryText && event.finishReason !== 'tool_calls') yield* retryText;
          yield finishFrame(event);
        } else yield event;
      }
    } catch (error) {
      if (!ownsEmpty || outputStarted || emptyFinish || !isEmptyModelResponse(error) || !isRetryableLlmError(error)
        || !['stop', 'end_turn', 'complete'].includes(error.finishReason)) throw error;
      yield finishFrame({ type: 'finish', finishReason: error.finishReason, usage: error.usage ?? {}, emptyError: error });
    }
  };
}

// The output schema is unique to a build and survives route selection by reference.
// Keep the original off the wire. Only an array reply needs the full comparison.
const initialExcerptTasks = new WeakMap();
export function bindInitialExcerptTask({ outputSchema, messages, sessionId, branchId, revision }, project) {
  const original = { messages: messages.map(row => ({ ...row })) };
  const schema = clone(outputSchema);
  initialExcerptTasks.set(outputSchema, (sent, dispatched, excerpts) => {
    const context = sent.callContext;
    if (sent.sessionId !== sessionId || sent.branchId !== branchId || sent.revision !== revision ||
        sent.role !== 'settlement' || context?.scene !== 'at' || context.role !== 'settlement' || context.phase !== 'initial' ||
        context.emptyResponseRetry !== 0 || context.toolRound !== 0 || sent.syntaxRepair || sent.submission !== undefined ||
        sent.tools !== undefined || sent.toolChoice !== undefined || !isDeepStrictEqual(sent.outputSchema, schema)) return false;
    const expected = project(original);
    if (expected === original || !isDeepStrictEqual(expected.messages, dispatched) || !isDeepStrictEqual(dispatched, sent.messages)) return false;
    const { deliveredTurn } = JSON.parse(expected.messages[1].content);
    const checked = pendingSettlementArchive({ excerpts }, deliveredTurn).excerpts;
    // Legacy text normally needs only the indicated side. Without the envelope
    // even that text must be unambiguous, and a single bad slot rejects the set.
    return checked.length > 0 && checked.every(row => row && (row.quote !== undefined ||
      !(row.sourcePart === 'player' ? deliveredTurn.text : deliveredTurn.input).includes(row.text)));
  });
}

/** Model boundary accepts standard function declarations; executions stay inside the runtime. */
export function createAgentTavernGenerationAdapter({ stream, complete, maxToolRounds, enableSelfInquiry = false,
  dshRuntime = 'off', onDshSession, onToolRound, writerCapacity, visibleSettingReferences = false, historyReview = 'off' } = {}) {
  if (typeof stream !== 'function' || typeof complete !== 'function') throw failure('MODEL_BINDING', '须绑定流式模型与结算模型边界');
  if (maxToolRounds !== undefined && (!Number.isSafeInteger(maxToolRounds) || maxToolRounds < 1)) throw failure('MODEL_BINDING', '工具回合上限须为正整数');
  if (typeof enableSelfInquiry !== 'boolean') throw failure('MODEL_BINDING', '本人问答开关需要布尔值');
  if (!['on', 'off'].includes(dshRuntime)) throw failure('MODEL_BINDING', 'dshRuntime需要on或off');
  if (!['off', 'skill', 'coverage', 'action'].includes(historyReview)) throw failure('MODEL_BINDING', 'historyReview需要off、skill、coverage或action');
  return Object.freeze({
    async summarize({ request }) {
      const result = await complete(request);
      assertSummaryFinish(result);
      if (typeof result?.text !== 'string') throw failure('HISTORY_SUMMARY_INVALID', '摘要模型须返回JSON文本');
      return JSON.parse(extractSettlementJson(result.text));
    },
    ...(enableSelfInquiry ? { async actor(request) {
      const result = await complete(request);
      if (typeof result?.text !== 'string') throw failure('ACTOR_RESPONSE_INVALID', '本人模型须返回JSON文本');
      if (result.tool_calls?.length) throw failure('ACTOR_RESPONSE_INVALID', '本人问答不授工具执行权');
      if (result.finishReason && !['stop', 'end_turn', 'complete'].includes(result.finishReason))
        throw failure('ACTOR_RESPONSE_INVALID', `本人问答未正常结束：${result.finishReason}`);
      let response;
      try { response = JSON.parse(result.text); }
      catch (error) { throw failure('ACTOR_RESPONSE_INVALID', '本人问答须返回严格JSON', { cause: error }); }
      return { response, usage: result.receipt?.usage ?? result.usage ?? {} };
    } } : {}),
    async *writer(initial) {
      const protocol = {};
      const generate = async function* (request) {
        // Only the narrative guard replaces the candidate. Provider shaping
        // may omit toolChoice on the wire, including for a text-only correction.
        protocol.correcting = request !== initial && request.toolChoice === 'none';
        const review = historyReview !== 'off' && writerCapacity && writerHistoryReview(request, historyReview);
        const send = writerRoundStream(async (packet, retryOf) => {
          let outgoing = visibleSettingReferences === true
            ? await withVisibleSettingReferences(packet, request.tools, writerCapacity) : packet;
          if (review) outgoing = await withWriterHistoryReview(outgoing, review, writerCapacity);
          outgoing.signal?.throwIfAborted();
          const final = checkedWriterFrame(outgoing, request.assertMemoryAccess);
          if (retryOf) checkRetryReads(retryOf, final);
          return { events: await stream(final), delivered: final };
        }, writerCapacity, protocol);
        if (dshRuntime === 'on') {
          const { writerWithDsh } = await import('./dsh-runtime/adapter.mjs');
          yield* writerWithDsh({ stream: send, maxToolRounds, onDshSession, onToolRound, writerCapacity,
            ...(request.pluginFlowOwned ? { plugins: { enabled: false } } : {}) }, request);
          return;
        }
        const handlers = request.tools ?? {}, tools = Object.entries(handlers).map(([name, tool]) => ({
          type: 'function', function: { name, description: tool.description, parameters: clone(tool.parameters) },
        }));
        const messages = clone(request.messages), usage = {}, currentToolResults = [];
        const pruningMode = normalizeToolResultPruningMode(request.toolResultPruning);
        const delivery = createWriterReadDelivery(writerCapacity, pruningMode);
        const rounds = createWriterRounds(maxToolRounds);
        const seenReadKeys = new Map(), observe = createReadingCircuit();
        let finishLookup = false;
        let toolRoundProse, emptyRecoveryUsed = false;
        for (let round = 0; ; round++) {
          request.signal?.throwIfAborted();
          const modelRequest = await rounds.prepare(request, messages, tools, round, finishLookup, delivery);
          const events = send(modelRequest, round);
          const calls = [], pending = []; let text = '', reasoningContent = '', finish;
          for await (const event of events) {
            request.signal?.throwIfAborted();
            if (event?.type === 'delta' && typeof event.text === 'string') {
              text += event.text;
              if (modelRequest.tools.length && modelRequest.toolChoice !== 'none') pending.push(event);
              else yield event;
            } else if (event?.type === 'reasoning' && typeof event.text === 'string') {
              reasoningContent += event.text;
            } else if (event?.type === 'tool_call') {
              requireText(event.id, '工具调用ID'); requireText(event.name, '工具名称');
              if (calls.some(row => row.id === event.id)) throw failure('MODEL_TOOL_INVALID', '同回合工具调用ID重复');
              calls.push(event);
            } else if (event?.type === 'finish' && typeof event.finishReason === 'string') {
              if (!reasoningContent && typeof (event.reasoning_content ?? event.reasoningContent) === 'string') {
                reasoningContent = event.reasoning_content ?? event.reasoningContent;
              }
              finish = event; break;
            }
            else throw failure('MODEL_STREAM_INVALID', '模型边界事件无效');
          }
          if (!finish) throw failure('MODEL_STREAM_INVALID', '模型边界缺少结束原因');
          for (const [key, value] of Object.entries(finish.usage ?? {}))
            if (typeof value === 'number' && Number.isFinite(value)) usage[key] = (usage[key] ?? 0) + value;
          if (finish.finishReason !== 'tool_calls') {
            if (calls.length) throw failure('MODEL_TOOL_INVALID', '工具调用与结束原因不一致');
            if (!text.trim() && ['stop', 'end_turn', 'complete'].includes(finish.finishReason) && (modelRequest.tools.length > 0 || round > 0)) {
              if (toolRoundProse) {
                yield { type: 'delta', text: toolRoundProse.text };
                yield { ...useToolDraft(finish, toolRoundProse), usage }; return;
              }
              if (!emptyRecoveryUsed) {
                emptyRecoveryUsed = true;
                const retryEvents = send(emptyWriterRetryRequest(modelRequest), round, finish);
                let retryFinish;
                for await (const event of retryEvents) {
                  request.signal?.throwIfAborted();
                  if (event?.type === 'delta' && typeof event.text === 'string') yield event;
                  else if (event?.type === 'reasoning') { /* ignore reasoning on final text retry */ }
                  else if (event?.type === 'finish' && typeof event.finishReason === 'string') { retryFinish = event; break; }
                  else if (event?.type !== 'tool_call') throw failure('MODEL_STREAM_INVALID', '模型边界事件无效');
                }
                if (!retryFinish) throw failure('MODEL_STREAM_INVALID', '模型边界缺少结束原因');
                for (const [key, value] of Object.entries(retryFinish.usage ?? {}))
                  if (typeof value === 'number' && Number.isFinite(value)) usage[key] = (usage[key] ?? 0) + value;
                yield { ...retryFinish, usage }; return;
              }
            }
            for (const event of pending) yield event;
            yield { ...finish, usage }; return;
          }
          if (!calls.length) throw failure('MODEL_TOOL_INVALID', '工具结束缺少调用');
          rounds.check(round, finishLookup);
          toolRoundProse = toolDraft(toolRoundProse, text, finish);
          await onToolRound?.({ round, text, toolCalls: clone(calls), finishReason: finish.finishReason,
            usage: clone(finish.usage ?? {}) });
          if (!delivery.known && handlers[READ_TOOL_RESULT_TOOL] && shouldFoldActiveTurnTools(messages, { mode: pruningMode })) {
            delivery.foldLegacy(messages);
          }
          messages.push({
            role: 'assistant',
            content: text,
            ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
            tool_calls: calls.map(call => ({
              id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.input) },
            })),
          });
          const readMessages = [...clone(modelRequest.messages), clone(messages.at(-1))];
          let remainingBatchChars = DEFAULT_BATCH_RESULT_MAX_CHARS;
          let allRepeated = true;
          for (const call of calls) {
            request.signal?.throwIfAborted();
            const tool = Object.hasOwn(handlers, call.name) ? handlers[call.name] : null;
            if (!tool || typeof tool.execute !== 'function') throw failure('MODEL_TOOL_UNKNOWN', '模型请求了未提供的工具');
            let result;
            const settingDelivery = delivery.begin(call.name, call.input, call.id);
            try { result = await tool.execute(call.input, { messages: readMessages, tools, toolCallId: call.id, signal: request.signal, settingDelivery,
              currentToolResults, settingFolded: delivery.folded,
              contextWindow: request.contextWindow, outputTokens: request.generation?.maxOutputTokens ?? 0 }); }
            catch (cause) {
              request.signal?.throwIfAborted();
              if (stopTool(cause) || cause?.name === 'AbortError' || ['REVISION_STALE', 'MEMORY_CONTEXT_STALE', 'MEMORY_CONTEXT_EXCEEDED', 'SETTING_CONTEXT_EXCEEDED', 'MODEL_TOOL_UNKNOWN'].includes(cause?.code)) throw cause;
              result = { isError: true, error: { ...(cause?.code === undefined ? {} : { code: cause.code }),
                message: typeof cause?.message === 'string' ? cause.message : String(cause) } };
            }
            request.signal?.throwIfAborted();
            const rawContent = JSON.stringify(result);
            const { receipt, address } = liveToolReceipt(call.name, call.input, call.id, rawContent, currentToolResults, settingDelivery);
            if (!observe(call.name, call.input, result, receipt.id, settingDelivery)) allRepeated = false;
            currentToolResults.push(receipt);
            let projection;
            if (!settingDelivery && pruningMode === 'balanced' && handlers[READ_TOOL_RESULT_TOOL]) {
              projection = boundToolResultForContext({
                id: address,
                toolCallId: call.id,
                toolName: call.name,
                input: call.input,
                rawContent,
                remainingBatchChars,
                seenReadKeys,
              });
              remainingBatchChars = Math.max(0, remainingBatchChars - projection.consumedChars);
            }
            const wireContent = projection?.content ?? rawContent;
            delivery.legacyRead(call.name, call.id, result, projection, address);
            messages.push({ role: 'tool', tool_call_id: call.id, content: wireContent });
            readMessages.push(clone(messages.at(-1)));
          }
          finishLookup = allRepeated;
        }
      };
      yield* observeWriterAdoption(initial, generate);
    },
    async settle({ settlementRequest, maxJsonRetries = 2, onModelResult }) {
      const messages = clone(settlementRequest.messages);
      const acceptsExcerpts = initialExcerptTasks.get(settlementRequest.outputSchema);
      if (acceptsExcerpts) initialExcerptTasks.delete(settlementRequest.outputSchema);
      for (let attempt = 0; ; attempt++) {
        settlementRequest.signal?.throwIfAborted();
        const result = await complete(attempt ? { ...settlementRequest, messages: clone(messages) } : settlementRequest);
        onModelResult?.(result);
        if (typeof result?.text !== 'string' && !result?.tool_calls?.length) throw failure('MODEL_SETTLEMENT_INVALID', '结算模型须返回text');
        let text = result.text ?? '';
        const finishReason = result.finishReason ?? result.finish_reason;
        const usage = result.receipt?.usage ?? result.usage ?? {};
        const completionTokens = usage.completionTokens ?? usage.completion_tokens ?? usage.outputTokens;
        try {
          if (result.tool_calls?.length) {
            if (settlementRequest.submission !== 'tool' || result.tool_calls.length !== 1 || result.tool_calls[0].function?.name !== 'submit_settlement')
              throw failure('MODEL_SETTLEMENT_INVALID', '结算只接受已声明的单次submit_settlement工具提交');
            text = result.tool_calls[0].function.arguments;
            if (typeof text !== 'string') throw failure('MODEL_SETTLEMENT_INVALID', '结算工具参数须为 JSON 字符串');
          } else if (!text.trim()) {
            throw failure('MODEL_EMPTY_RESPONSE', '结算模型返回空内容', { finishReason, completionTokens });
          } else if (settlementRequest.submission === 'tool' && settlementRequest.toolChoice?.function?.name === 'submit_settlement') {
            throw failure('MODEL_SETTLEMENT_INVALID', '本次结算要求工具提交，未收到 submit_settlement');
          }
          if (['length', 'max_tokens', 'max-tokens'].includes(finishReason)) throw new SyntaxError('结算输出达到上限，完整JSON尚未交付');
          const raw = result.tool_calls?.length ? text : extractSettlementJson(text);
          const proposal = JSON.parse(raw);
          // 仅在语法已通过后计数；JSON.parse 会把同层同名键静默覆盖（含 Unicode 转义）。
          const members = json => json.replace(/"(?:[^"\\]|\\.)*"/gu, '').split(':').length;
          if (members(raw) !== members(JSON.stringify(proposal))) throw new SyntaxError('结算对象存在重复键，须合并为同一笔操作');
          if (Array.isArray(proposal) && !attempt && !result.tool_calls?.length && !result.truncated &&
              ['stop', 'end_turn', 'complete'].includes(finishReason) &&
              (result.finish_reason === undefined || result.finish_reason === finishReason) &&
              acceptsExcerpts?.(settlementRequest, messages, proposal)) {
            return { stateDelta: {}, memoryExcerpts: proposal };
          }
          return proposal;
        }
        catch (error) {
          settlementRequest.signal?.throwIfAborted();
          if (attempt >= maxJsonRetries || error.code) throw Object.assign(error, { settlementResponse: text, finishReason, completionTokens });
          const clean = canRetainSettlementResponse(text, finishReason);
          if (clean) messages.push({ role: 'assistant', content: text });
          messages.push({ role: 'user', content:
            JSON.stringify({ error: error.message, finishReason, completionTokens, reason: clean ? 'invalid-json' : text.trim() ? 'non-json-or-truncated' : 'empty-content', path: ['stateDelta'] }) + '\n' +
            (text.trimStart().startsWith('{') ? settlementJsonRetryInstruction(text, { concise: ['length', 'max_tokens', 'max-tokens'].includes(finishReason) }) + (clean ? settlementJsonErrorExcerpt(text, error) : '') : '只按已声明路径重新输出一个干净完整JSON对象；不复述草稿或推理。') +
            '\n正文已由主笔产出，不需要也不许再写；本次失败提案尚未提交。按原stateSchema、当前状态及已交付正文重新序列化整个响应，不改变事实或操作结构，不原样复述上次失败文本。所有选项和其他允许字段必须仍位于同一根对象内，逐层核对每个对象和数组的闭合后只输出完整JSON。' });
        }
      }
    },
  });
}

export function canRetainSettlementResponse(text, finishReason) {
  if (typeof text !== 'string' || !text.trimStart().startsWith('{') || ['length', 'max_tokens', 'max-tokens'].includes(finishReason)) return false;
  const stack = []; let quoted = false, escaped = false;
  for (const char of text) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{' || char === '[') stack.push(char);
    else if (char === '}' || char === ']') {
      if (stack.pop() !== (char === '}' ? '{' : '[')) return false;
    }
  }
  return !quoted && !stack.length;
}

/** Remove transport wrappers only; malformed or multiple objects keep their original parse error. */
export function extractSettlementJson(text) {
  const value = text.trim().replace(/^```(?:json)?\s*\n?([\s\S]*?)\n?```\s*$/iu, '$1').trim();
  if (!value.startsWith('{')) return text;
  const start = 0;
  let depth = 0, inString = false, escaped = false;
  for (let index = start; index < value.length; index++) {
    const char = value[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) {
      const suffix = value.slice(index + 1).trim();
      if (/^[,}\]]/u.test(suffix) || /[{}]/u.test(suffix)) return text;
      return value.slice(start, index + 1);
    }
  }
  return text;
}

// Diagnosis only: do not repair malformed nesting or append missing brackets.
export function settlementJsonRetryInstruction(text, { concise = false } = {}) {
  const value = text.trim();
  const offset = text.indexOf(value);
  if (!value.startsWith('{')) return '你之前输出了正文或其他非JSON对象内容，本轮只允许JSON对象本身，不许写正文。';
  const brackets = []; let inString = false, escaped = false;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{' || char === '[') brackets.push({ char, position: index + offset });
    else if (char === '}' || char === ']') {
      if (brackets.at(-1)?.char !== (char === '}' ? '{' : '['))
        return concise ? '对象提前闭合或闭合括号不匹配。按声明层级重新输出完整JSON。'
          : `你的对象提前闭合或闭合括号不匹配：字符位置${index + offset}出现${char}，第一个尚未闭合的起始括号为${JSON.stringify(brackets.slice(0, 1))}。请只输出一个完整对象，不在闭合后继续追加字段。`;
      brackets.pop();
      if (!brackets.length) {
        const tail = value.slice(index + 1).trim();
        if (concise && tail) return '对象提前闭合或包含第二个对象。选项与stateDelta必须在同一根对象内，只输出一个完整JSON。';
        const extraClosings = tail.match(/^[}\]\s]*/u)[0];
        const nextFields = tail.slice(extraClosings.length);
        if (/^[}\],]/u.test(tail)) return `你的对象提前闭合：根对象在字符位置${index + offset}已结束，之后却还有${JSON.stringify(tail.slice(0, 120))}。请只输出一个完整对象，不在闭合后继续追加字段或多余括号。` +
          (nextFields.startsWith(',') ? `此处这个根闭合}放早了${extraClosings.trim() ? `，之后还有${extraClosings.replace(/\s/gu, '').length}个多余闭合括号` : ''}：字段前不要关闭根对象，也不要追加多余闭合，保留stateDelta及内部值的闭合，把根闭合}移到整个响应末尾。该位置正确衔接应为${JSON.stringify(value.slice(Math.max(0, index - 40), index) + nextFields.slice(0, 80))}，请按此层级重新输出完整JSON。` : '');
        if (tail) return '只输出JSON，不要任何说明、Markdown围栏或第二个对象。';
      }
    }
  }
  if (inString || brackets.length) return concise ? `JSON未闭合：到末尾仍有${brackets.length}个对象或数组未闭合${inString ? '，字符串也未闭合' : ''}。请逐层检查，不要只在末尾补括号。`
    : `你的JSON未闭合：到EOF字符位置${text.length}仍有${brackets.length}个对象/数组未闭合，第一个起始括号及其从0开始的位置为${JSON.stringify(brackets.slice(0, 1))}，字符串${inString ? '也未闭合' : '已闭合'}。请输出完整对象，完整闭合对象、数组和字符串；先修正嵌套层级，确保选项在根对象内，不要只在末尾盲加括号。`;
  return '请按解析错误修正JSON语法，只输出JSON，不要任何说明。';
}

function settlementJsonErrorExcerpt(text, error) {
  const position = error.message.match(/position (\d+)/u)?.[1];
  if (position === undefined) return '';
  const index = Number(position), start = Math.max(0, index - 60);
  return `\n原始错误附近文本（从0开始的字符位置${start}）：${JSON.stringify(text.slice(start, index + 60))}`;
}

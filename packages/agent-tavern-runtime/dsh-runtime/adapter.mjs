import { stopTool } from '../../dsh-harness/tool-circuit.mjs';
import { randomUUID } from 'node:crypto';
import { Context } from '@deepseek-ai/cordis';
import LlmRuntime, { LlmAdapter, createUserMessage } from '@deepseek-ai/dsh-llm';
import SessionStore from '@deepseek-ai/dsh-session';
import SessionProjection from '@deepseek-ai/dsh-session-projection';
import SystemPrompt from '@deepseek-ai/dsh-system-prompt';
import Tools from '@deepseek-ai/dsh-tools';
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native';
import AgentRegistry from '@deepseek-ai/dsh-agent';
import AgentLoop from '@deepseek-ai/dsh-agent-loop';
import { clone, failure, requireText } from '../protocol.mjs';
import { createReadingCircuit, createWriterRounds, emptyWriterRetryRequest } from '../tool-round-contract.mjs';
import { createWriterReadDelivery } from '../writer-read-delivery.mjs';
import { toolDraft, useToolDraft } from '../writer-adoption.mjs';
import {
  shouldFoldActiveTurnTools,
  liveToolReceipt,
  boundToolResultForContext,
  normalizeToolResultPruningMode,
  DEFAULT_BATCH_RESULT_MAX_CHARS,
  READ_TOOL_RESULT_TOOL,
} from '../tool-result-pruner.mjs';

const textOf = message => message.content.filter(block => block.type === 'text').map(block => block.text).join('');

/** 插件片段只进入模型输入，不改引擎请求对象、正文与存档。 */
function insertFragments(messages, fragments) {
  if (!fragments.length) return messages;
  const lastUser = messages.findLastIndex(message => message.role === 'user');
  const at = lastUser === -1 ? messages.length : lastUser;
  return [...messages.slice(0, at), ...fragments.map(fragment => ({ role: fragment.role, content: fragment.content })),
    ...messages.slice(at)];
}

/** Project dsh's structured history back to the existing model wire. */
function modelMessages(messages, requestSourceKind, reasoningByBatch) {
  let batch = 0;
  return messages.flatMap(message => {
    if (message.source.kind === requestSourceKind) return clone(message.source.messages);
    const content = textOf(message);
    if (message.role === 'tool') return [{ role: 'tool', tool_call_id: message.toolCallId, content }];
    if (message.role === 'assistant') {
      const calls = message.content.filter(block => block.type === 'tool-call');
      const reasoning = calls.length ? reasoningByBatch[batch++] : undefined;
      return [{ role: 'assistant', content,
        ...(reasoning ? { reasoning_content: reasoning } : {}),
        ...(calls.length ? { tool_calls: calls.map(call => ({
          id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments },
        })) } : {}) }];
    }
    return content ? [{ role: message.role, content }] : [];
  });
}

/** The original stream is a provider adapter; dsh owns every next step and tool batch. */
class AtModelAdapter extends LlmAdapter {
  constructor({ stream, request, maxToolRounds, requestSourceKind, onToolRound, writerCapacity }) {
    super(); this.streamBoundary = stream; this.request = request;
    this.rounds = createWriterRounds(maxToolRounds); this.requestSourceKind = requestSourceKind; this.onToolRound = onToolRound;
    this.observe = createReadingCircuit();
    this.round = 0; this.usage = {}; this.originalError = null;
    this.emptyRecoveryUsed = false;
    this.pruningMode = normalizeToolResultPruningMode(request.toolResultPruning);
    this.delivery = createWriterReadDelivery(writerCapacity, this.pruningMode);
    this.seenReadKeys = new Map();
    this.currentToolResults = [];
    this.reasoningByBatch = [];
    this.batch = [];
    this.received = 0;
    this.remainingBatchChars = DEFAULT_BATCH_RESULT_MAX_CHARS;
  }
  matches({ callId, name }) {
    const call = this.batch[this.received];
    return call && call.id === callId && call.name === name;
  }
  invalidReceipt() {
    return this.originalError ??= failure('MODEL_TOOL_INVALID', '工具回执与本批调用不一致');
  }
  // Official DSH finalizes even pre-dispatch refusals here, in request order.
  // The serial loop admits at most one body before its final notification.
  complete(execution, result) {
    const body = this.running;
    if (!this.matches(execution) || body && body.execution !== execution) throw this.invalidReceipt();
    this.received++;
    this.running = undefined;
    if (this.originalError) return;
    const content = textOf(result);
    if (result.isError) {
      if (result.error?.info?.code === 'UNKNOWN_TOOL') throw failure('MODEL_TOOL_UNKNOWN', result.error.message);
      if (body?.receipt) throw this.invalidReceipt();
      this.finishLookup = false;
      if (!body) this.observe(execution.name, execution.arguments, { error: result.error.info ?? result.error });
    } else if (!body?.receipt || content !== body.wireContent) throw this.invalidReceipt();
    // A refusal has a wire error but no business original to read later.
    if (body) this.currentToolResults.push(body.receipt ?? liveToolReceipt(execution.name, execution.arguments,
      execution.callId, content, this.currentToolResults).receipt);
    this.readContext.messages.push({ role: 'tool', tool_call_id: execution.callId, content });
  }
  async resolveModel(provider, model) { return { provider, id: model, name: model }; }
  async *stream(options) {
    if (this.originalError) throw this.originalError;
    if (this.received !== this.batch.length) throw this.invalidReceipt();
    try {
      const round = this.round++;
      const declarations = new Map((options.tools ?? []).map(tool => [tool.name, tool]));
      const tools = Object.keys(this.request.tools ?? {}).filter(name => declarations.has(name)).map(name => ({
        type: 'function', function: clone(declarations.get(name)),
      }));
      const messages = modelMessages(options.messages, this.requestSourceKind, this.reasoningByBatch);
      // DSH rebuilds the transcript on every call. Decide which prior receipts
      // the next frame will fold before the new tools answer alreadyInjected.
      const foldNext = !this.delivery.known && this.request.tools?.[READ_TOOL_RESULT_TOOL] &&
        shouldFoldActiveTurnTools(messages, { mode: this.pruningMode });
      if (!this.delivery.known && round > 1 && this.request.tools?.[READ_TOOL_RESULT_TOOL]) {
        const lastBatch = messages.findLastIndex(row => row.role === 'assistant' && row.tool_calls?.length);
        const priorMessages = messages.slice(0, lastBatch);
        if (shouldFoldActiveTurnTools(priorMessages, { mode: this.pruningMode })) {
          this.delivery.foldConsumed(priorMessages);
        }
      }
      const modelRequest = await this.rounds.prepare({ ...this.request, signal: options.signal },
        messages, tools, round, this.finishLookup, this.delivery);
      this.readContext = { messages: clone(modelRequest.messages), tools: clone(tools),
        currentToolResults: this.currentToolResults, settingFolded: this.delivery.folded,
        contextWindow: this.request.contextWindow, outputTokens: this.request.generation?.maxOutputTokens ?? 0 };
      const events = await this.streamBoundary(modelRequest, round);
      if (!events?.[Symbol.asyncIterator]) throw failure('MODEL_STREAM_INVALID', '模型边界必须返回异步事件流');
      let text = '', reasoningContent = '', textStarted = false, finish; const calls = [], pending = [];
      for await (const event of events) {
        options.signal?.throwIfAborted();
        if (event?.type === 'delta' && typeof event.text === 'string') {
          text += event.text;
          if (modelRequest.tools.length && modelRequest.toolChoice !== 'none') pending.push(event);
          else {
            if (!textStarted) { textStarted = true; yield { type: 'block-start', index: 0, blockType: 'text' }; }
            yield { type: 'text-delta', index: 0, text: event.text };
          }
        } else if (event?.type === 'reasoning' && typeof event.text === 'string') {
          reasoningContent += event.text;
        } else if (event?.type === 'tool_call') {
          requireText(event.id, '工具调用ID'); requireText(event.name, '工具名称');
          if (calls.some(call => call.id === event.id)) throw failure('MODEL_TOOL_INVALID', '同回合工具调用ID重复');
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
      if (finish.finishReason === 'tool_calls') {
        if (!calls.length) throw failure('MODEL_TOOL_INVALID', '工具结束缺少调用');
        this.rounds.check(round, this.finishLookup);
        this.toolRoundProse = toolDraft(this.toolRoundProse, text, finish);
        this.reasoningByBatch.push(reasoningContent);
        this.batch = calls;
        this.received = 0;
        this.remainingBatchChars = DEFAULT_BATCH_RESULT_MAX_CHARS;
        if (foldNext) this.delivery.foldLegacy(messages.map(row => ({ ...row })));
        this.finishLookup = true;
        await this.onToolRound?.({ round, text, toolCalls: clone(calls), finishReason: finish.finishReason,
          usage: clone(finish.usage ?? {}) });
        this.readContext.messages.push({ role: 'assistant', content: text,
          ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
          tool_calls: calls.map(call => ({
            id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.input) },
          })) });
      } else if (calls.length) throw failure('MODEL_TOOL_INVALID', '工具调用与结束原因不一致');
      else if (!text.trim() && ['stop', 'end_turn', 'complete'].includes(finish.finishReason) && (modelRequest.tools.length > 0 || round > 0)) {
        if (this.toolRoundProse) {
          text = this.toolRoundProse.text;
          finish = useToolDraft(finish, this.toolRoundProse);
          pending.push({ type: 'delta', text });
          this.toolRoundProse = undefined;
        } else if (!this.emptyRecoveryUsed) {
          this.emptyRecoveryUsed = true;
          for (const [key, value] of Object.entries(finish.usage ?? {})) {
            if (typeof value === 'number' && Number.isFinite(value)) this.usage[key] = (this.usage[key] ?? 0) + value;
          }
          const retryEvents = await this.streamBoundary(emptyWriterRetryRequest(modelRequest), round, finish);
          if (!retryEvents?.[Symbol.asyncIterator]) throw failure('MODEL_STREAM_INVALID', '模型边界必须返回异步事件流');
          let retryFinish;
          for await (const event of retryEvents) {
            options.signal?.throwIfAborted();
            if (event?.type === 'delta' && typeof event.text === 'string') {
              text += event.text;
              if (!textStarted) { textStarted = true; yield { type: 'block-start', index: 0, blockType: 'text' }; }
              yield { type: 'text-delta', index: 0, text: event.text };
            } else if (event?.type === 'reasoning') {
              // ignore reasoning during empty-recovery retry
            } else if (event?.type === 'finish' && typeof event.finishReason === 'string') {
              retryFinish = event; break;
            } else if (event?.type !== 'tool_call') {
              throw failure('MODEL_STREAM_INVALID', '模型边界事件无效');
            }
          }
          if (!retryFinish) throw failure('MODEL_STREAM_INVALID', '模型边界缺少结束原因');
          finish = retryFinish;
        }
      }
      if (pending.length) {
        textStarted = true;
        yield { type: 'block-start', index: 0, blockType: 'text' };
        // Keep tool-round text in DSH's execution history, never its public deltas.
        if (finish.finishReason !== 'tool_calls')
          for (const event of pending) yield { type: 'text-delta', index: 0, text: event.text };
      }
      if (textStarted) yield { type: 'block-end', index: 0, block: { type: 'text', text } };
      for (const [position, call] of calls.entries()) {
        const index = position + (textStarted ? 1 : 0);
        yield { type: 'block-start', index, blockType: 'tool-call' };
        yield { type: 'block-end', index, block: { type: 'tool-call', id: call.id, name: call.name, arguments: JSON.stringify(call.input) } };
      }
      for (const [key, value] of Object.entries(finish.usage ?? {})) {
        if (typeof value === 'number' && Number.isFinite(value)) this.usage[key] = (this.usage[key] ?? 0) + value;
      }
      if (Number.isFinite(finish.usage?.inputTokens) && Number.isFinite(finish.usage?.outputTokens)) {
        yield { type: 'usage', usage: finish.usage };
      }
      this.finish = { ...finish, usage: clone(this.usage) };
      yield { type: 'finish', reason: { kind: finish.finishReason === 'tool_calls' ? 'tool-calls' :
        ['length', 'max_tokens', 'max-tokens'].includes(finish.finishReason) ? 'max-tokens' : 'stop' } };
    } catch (error) { this.originalError = error; throw error; }
  }
}

// Shared setup only. Every caller owns a fresh Context and explicitly supplies
// its own tools, model adapter and lifetime. No file or shell plugins here.
export async function installSerialAgentLoop(ctx, provider) {
  await ctx.plugin(LlmRuntime);
  await ctx.plugin(SessionStore);
  await ctx.plugin(SessionProjection);
  await ctx.plugin(SystemPrompt, { personaPrefix: '', includeHarnessIdentity: false });
  ctx.systemPrompt.section({ name: provider, order: 0, text: '', complete: true, interpolate: false });
  await ctx.plugin(Tools);
  await ctx.plugin(NativeToolRegistry);
  await ctx.plugin(AgentRegistry);
  await ctx.plugin(AgentLoop, { maxParallelToolCalls: 1 });
}

export async function* writerWithDsh({ stream, maxToolRounds, onDshSession, onToolRound, writerCapacity,
  requestSourceKind = 'rph-at-request', sessionPrefix = 'at', plugins }, request) {
  request.signal?.throwIfAborted();
  const ctx = new Context(), queued = []; let notify, done = false, error, agent, handle;
  const push = event => { queued.push(event); notify?.(); notify = null; };
  const adapter = new AtModelAdapter({ stream, request, maxToolRounds, requestSourceKind, onToolRound, writerCapacity });
  const toolErrors = new WeakMap();
  const provider = 'rph-' + sessionPrefix;
  const cancel = () => agent?.cancel({ kind: 'user' });
  const run = (async () => {
    let pluginHost;
    try {
      await installSerialAgentLoop(ctx, provider);
      // Agent 可继承本机插件；ST 兼容会话显式关闭该入口。
      const pluginConfig = plugins ?? (process.env.RPH_PLUGINS === 'on'
        ? { enabled: true, directory: process.env.RPH_PLUGIN_DIRECTORY } : { enabled: false });
      if (pluginConfig.enabled) {
        const { LocalPlugins } = await import('../../local-plugins/dsh-extension.mjs');
        await ctx.plugin(LocalPlugins, pluginConfig);
        pluginHost = ctx.get('rphPlugins');
      }
      ctx.llm.registerAdapter([provider], adapter);
      for (const [name, tool] of Object.entries(request.tools ?? {})) {
        ctx.tools.register({ name, description: tool.description, parameters: clone(tool.parameters),
          output: { schema: {}, render: (_args, value) => [{ type: 'text', text: typeof value?.__rphWireContent === 'string' ? value.__rphWireContent : JSON.stringify(value) }] },
          finalizeContent(execution, result) {
            if (!result.isError) return;
            const cause = toolErrors.get(execution), code = cause?.code ?? result.error.info?.code;
            const message = cause === undefined ? result.error.message :
              typeof cause?.message === 'string' ? cause.message : String(cause);
            return [{ type: 'text', text: JSON.stringify({ isError: true,
              error: { ...(code === undefined ? {} : { code }), message } }) }];
          },
          async execute(input, execution) {
            const { callId } = execution;
            if (!adapter.matches(execution) || name !== execution.name || adapter.running) throw adapter.invalidReceipt();
            const body = adapter.running = { execution };
            try {
              execution.signal.throwIfAborted();
              if (adapter.originalError) throw adapter.originalError;
              const settingDelivery = adapter.delivery.begin(name, input, callId);
              const result = await tool.execute(input, { ...adapter.readContext, toolCallId: callId, signal: execution.signal, settingDelivery });
              execution.signal.throwIfAborted();
              const rawContent = JSON.stringify(result);
              const { receipt, address } = liveToolReceipt(name, input, callId, rawContent, adapter.currentToolResults, settingDelivery);
              body.receipt = receipt;
              try { if (!adapter.observe(name, input, result, receipt.id, settingDelivery)) adapter.finishLookup = false; }
              catch (error) { adapter.originalError = error; throw error; }
              let projection;
              if (!settingDelivery && adapter.pruningMode === 'balanced' && request.tools?.[READ_TOOL_RESULT_TOOL]) {
                projection = boundToolResultForContext({
                  id: address,
                  toolCallId: callId,
                  toolName: name,
                  input,
                  rawContent,
                  remainingBatchChars: adapter.remainingBatchChars,
                  seenReadKeys: adapter.seenReadKeys,
                });
                adapter.remainingBatchChars = Math.max(0, adapter.remainingBatchChars - projection.consumedChars);
              }
              body.wireContent = projection?.content ?? rawContent;
              adapter.delivery.legacyRead(name, callId, result, projection, address);
              return body.wireContent === rawContent ? result : { __rphWireContent: body.wireContent };
            }
            catch (cause) {
              adapter.finishLookup = false;
              if (!adapter.originalError) {
                try { adapter.observe(name, input, { error:cause }); }
                catch (error) { adapter.originalError = error; }
              }
              if (stopTool(cause) || execution.signal.aborted || cause?.name === 'AbortError' ||
                ['REVISION_STALE', 'MEMORY_CONTEXT_STALE', 'MEMORY_CONTEXT_EXCEEDED', 'SETTING_CONTEXT_EXCEEDED', 'MODEL_TOOL_UNKNOWN'].includes(cause?.code)) adapter.originalError = cause;
              toolErrors.set(execution, cause);
              throw cause;
            }
          },
        });
      }
      ctx.on('tools/result', (execution, result) => {
        // DSH reports observer exceptions to its logger, not to the writer.
        try { adapter.complete(execution, result); }
        catch (cause) { adapter.originalError ??= cause; }
      });
      ctx.on('agent/assistant-stream', ({ frame }) => {
        if (frame.type === 'chunk' && frame.chunk.type === 'text-delta') push({ type: 'delta', text: frame.chunk.text });
      });
      handle = await ctx.agents.create({ sessionId: sessionPrefix + '-' + randomUUID(), signal: request.signal,
        agentOptions: { provider, model: 'bound-model', maxTokens: request.generation?.maxOutputTokens } });
      agent = handle.agent;
      request.signal?.addEventListener('abort', cancel, { once: true });
      request.signal?.throwIfAborted();
      const prompt = request.messages.findLast(message => message.role === 'user')?.content ?? '';
      let modelMessagesSource = clone(request.messages);
      if (pluginHost) {
        // 底座不知道作品/会话身份，按引擎稳定分桶；更细的 scope 由宿主后续传入。
        const injected = await pluginHost.beforeGeneration({ runtimeId: 'dsh-' + sessionPrefix });
        modelMessagesSource = insertFragments(modelMessagesSource, injected?.fragments ?? []);
      }
      agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }],
        source: { kind: requestSourceKind, messages: modelMessagesSource } }));
      await agent.whenIdle();
      const events = agent.session.snapshotEvents(), end = events.findLast(event => event.type === 'turn/end');
      await onDshSession?.(agent.session, { request });
      request.signal?.throwIfAborted();
      if (adapter.originalError) throw adapter.originalError;
      const completed = ['completed', 'max-tokens'].includes(end?.data.reason.kind);
      if (completed && adapter.received !== adapter.batch.length) throw adapter.invalidReceipt();
      if (pluginHost && completed) {
        const contentOf = event => Array.isArray(event?.data?.message?.content) ? event.data.message.content : [];
        const finalText = events.flatMap(event => event.type === 'assistant/message'
          && !contentOf(event).some(block => block.type === 'tool-call')
          ? contentOf(event).filter(block => block.type === 'text').map(block => block.text) : []).join('');
        await pluginHost.emitEvent('message.arrived', { sessionId: agent.session.id,
          message: { role: 'assistant', text: finalText } });
      }
      if (!completed) {
        throw failure('MODEL_STREAM_INVALID', end?.data.reason.error?.message ?? 'dsh主笔回合未完成');
      }
      if (!adapter.finish) throw failure('MODEL_STREAM_INVALID', '模型边界缺少结束原因');
      push(adapter.finish);
    } catch (cause) { error = cause; }
    finally {
      request.signal?.removeEventListener('abort', cancel);
      try { await handle?.dispose(); }
      catch (cause) { error ??= cause; }
      try { await ctx.fiber.dispose(); }
      catch (cause) { error ??= cause; }
      done = true; notify?.(); notify = null;
    }
  })();
  try {
    while (!done || queued.length) {
      if (queued.length) yield queued.shift();
      else if (!done) await new Promise(resolve => { notify = resolve; });
    }
    if (error) throw error;
  } finally { cancel(); await run; }
}

/** ST keeps its one-shot generation response and all postprocessing in the shell. */
export async function generateStWithDsh({ generate, onDshSession }, request) {
  let response;
  const stream = async function* ({ messages }) {
    response = await generate({ ...request, messages });
    if (typeof response?.text !== 'string') throw failure('ST_MODEL_RESPONSE', '模型回复缺少正文');
    yield { type: 'delta', text: response.text };
    // This marks completion of model.generate, not a new provider finish policy.
    yield { type: 'finish', finishReason: 'stop', usage: response.receipt?.usage ?? response.usage ?? {} };
  };
  for await (const _event of writerWithDsh({ stream, maxToolRounds: 0, onDshSession, plugins: { enabled: false },
    requestSourceKind: 'rph-st-request', sessionPrefix: 'st' }, request)) {
    // Consume the execution stream; ST receives the original response object below.
  }
  return response;
}

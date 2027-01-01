import { createToolCircuit, stopTool } from '../dsh-harness/tool-circuit.mjs';
import { randomUUID } from 'node:crypto';
import { stableStringify } from '../prompt-cache/prefix.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { acceptWorkshopRead, guardAgentToolResult } from './agent-tool-result.mjs';
import { createWorkshopReadDelivery } from './workshop-read-delivery.mjs';
import { estimateModelInput, estimateToolCallTokens, modelMessageRow, modelOutputLimit } from './model-request-capacity.mjs';
import { createWorkshopReadProgress, createWorkshopTurnProgress } from './workshop-read-progress.mjs';
import { createAgentHarness, admitAgentAttachments, attachmentContext, bindHarnessSubagents, bindHarnessPtc, compactAgentMessages } from '../dsh-harness/agent-context.mjs';
import { createRepeatToolGuard, withToolTimeout } from '../dsh-harness/tool-guard.mjs';
import { runWithLlmRetry } from '../dsh-harness/llm-retry.mjs';
import { completedParentMessages } from '../dsh-harness/subagent-runner.mjs';
import { insightUsageMetrics } from './rph-0.2-second-wave-plugins.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const executeOf = tool => typeof tool === 'function' ? tool : typeof tool?.execute === 'function' ? tool.execute.bind(tool) : undefined;

async function undeclaredTool(manual, name, batch) {
  if (manual) {
    const progress = manual.progress;
    const extension = await manual.isExtension(name);
    const direct = progress.mode === 'direct' && ['tool_search', 'tool_invoke'].includes(name);
    progress.firstMismatch ??= { batch, kind: extension ? 'extension' : direct ? 'direct' : 'undeclared', ...(extension && { name }) };
    if (extension || direct) return { ok: false, error: extension
      ? { code: 'AGENT_TOOL_DISCOVERY_REQUIRED', message: '本批未执行。须先用 tool_search 按名称查询本轮声明，再用 tool_invoke 和刚取得的 schemaRev 调用。' }
      : { code: 'AGENT_TOOL_DIRECT_REQUIRED', message: '本批未执行。本轮工具直接列出，请按当前工具声明调用，不使用其他会话的发现凭据。' } };
  }
  throw hostError('AGENT_TOOL_UNKNOWN', '模型请求了本轮未供应的工具');
}

// Report only known failure classes. An unknown name or a draft fragment may be private.
function workshopRejection({ progress, atEdits }, tool, args, error) {
  const name = tool === 'tool_invoke' ? args?.name : tool;
  const input = tool === 'tool_invoke' ? args?.args : args;
  const edit = atEdits?.find(({ read, field, submit }) => name === read || name === submit ||
    (name === 'validate_card_tech' && input?.[field] !== undefined));
  let hint;
  if (edit && error.code === 'AGENT_DRAFT_CHANGED')
    hint = name === edit.read
      ? '先重读 read_at_state 或设定目录重新定位；底本有冲突先停下核对。沿新地址点读时，把最新 batchBasis 的修订字段按原类型和 ids 一起传给 read_at_worldbook。'
      : '重读 ' + edit.read + '，核对当前内容，再把 batchBasis 的字段和值按原类型放入 ' + edit.field + '。不要把版本字符串改成数字或改为整卡覆盖。';
  if (edit && name === edit.submit && error.code === 'AGENT_TECH_VALIDATION_REQUIRED')
    hint = '单独预检 ' + edit.field + '，通过后只交 summary 和对应的 technicalValidationId。不使用其他预检的凭据。';
  if (edit && name === edit.read && error.code === 'AGENT_DRAFT_READ')
    hint = name === 'read_at_worldbook' && input?.checkUpdate !== undefined
      ? '先用 read_at_state 核协议和开场；用 ids 单读原条后按同版原文选段。未授权就停止核验，不改原稿。'
      : '先用 ' + edit.read + '({}) 读当前目录，按已保存的标识读取；待审条目还没有写入。';
  if (error.code === 'AGENT_TECH_VALIDATION_REQUIRED' && name === 'propose_worldbook_batch')
    hint = '用 validate_card_tech 的 worldbookBatch 只检查本批。拿到 passed:true 后，在 batch 原样提交并带上本次的 technicalValidationId。请勿重交旧凭据。';
  if (error.code === 'AGENT_DRAFT_READ' && name === 'read_worldbook_entry')
    hint = '先按 read_card_index 的 worldbooks 核对原 path 数组和从 1 开始的 entryNumber，不要用 id 当序号。主世界书也可用 read_worldbook_entries 直接按序号读。待审条目尚未写入。';
  if (error.code === 'AGENT_DRAFT_READ' && name === 'read_card_field')
    hint = '用 read_card_index 的 fields 核对当前实际存在的字段 id。不存在的字段不可当作已读到的内容；新建前先核对可用的制作工具。';
  if (!hint) return;
  progress.firstRejection ??= { batch: progress.batches, tool: name, code: error.code };
  return hint;
}

/** Adapt only the handlers supplied by the existing Agent bridge; it owns permission and draft fencing. */
export function createDefaultAgentToolTransport({ singleRun, readProtocol, readToolProfile, maxToolRounds: configuredRounds, subagentMaxToolRounds = 8, harnessRoot, compaction,
  toolTimeoutMs = 120000, repeatToolGuard, llmRetry, manualWorkshopProgress = false, workshopLoop } = {}) {
  const maxToolRounds = configuredRounds === undefined ? 40 : configuredRounds;
  if (typeof singleRun !== 'function' || (typeof readProtocol !== 'function' && typeof readToolProfile !== 'function'))
    throw new TypeError('Original provider run and protocol reader required');
  const profile = readToolProfile ?? (async selection => ({ protocol: await readProtocol(selection) }));
  if (!Number.isSafeInteger(maxToolRounds) || maxToolRounds < 1) throw new TypeError('Positive tool round limit required');
  const sessionHarnesses = new Map();
  const harnessFor = input => {
    const key = input.sessionId ?? input.session;
    if (key == null) return createAgentHarness({ compaction });
    if (!sessionHarnesses.has(key)) sessionHarnesses.set(key, createAgentHarness({
      ...(harnessRoot ? { root: `${harnessRoot}/${encodeURIComponent(String(typeof key === 'object' ? key.id ?? sessionHarnesses.size : key))}` } : {}), compaction }));
    return sessionHarnesses.get(key);
  };
  return async function run(input) {
    if (input.contextInsight?.scene === 'st') return singleRun(input);
    let api, rejected, declarationBytes = 0;
    const author = input.callContext?.scene === 'workshop' && input.callContext.role === 'author';
    const cost = author ? input.harness?.workshopCost : undefined;
    const workshop = author ? input.harness?.workshopRead : undefined;
    const packet = author ? input.harness?.authorPacket : undefined;
    const automatic = author ? input.harness?.workshopAuto : undefined;
    const research = input.callContext?.scene === 'workshop' && input.callContext.role === 'subagent' &&
      input.callContext.phase === 'research' ? input.harness?.workshopResearch : undefined;
    const { scene, role, phase } = input.callContext ?? {};
    const general = scene === 'general' && object(input.tools) && (role === 'assistant' && phase === 'conversation' ||
      role === 'subagent' && phase === 'research') ? input.harness?.generalLoop : undefined;
    const accounting = automatic ?? packet ?? research ?? workshop ?? general;
    const privateBinding = accounting || input.harness?.generalLoop;
    const modelRun = async (request, toolRound) => {
      let forward = request;
      if (privateBinding || Object.hasOwn(request, 'llmRetry')) {
        const { llmRetry: _retry, ...outbound } = request;
        if (privateBinding) {
          const { authorPacket: _local, workshopAuto: _block, workshopResearch: _research, workshopRead: _reader,
            generalLoop: _general, ...harness } = request.harness;
          outbound.harness = harness;
        }
        forward = outbound;
      }
      const context = forward.callContext && { ...forward.callContext,
        toolRound: toolRound ?? forward.callContext.toolRound ?? 0,
        requestId: toolRound === undefined && forward.callContext.requestId ? forward.callContext.requestId : randomUUID() };
      const started = performance.now();
      const attempt = forward.tools?.length && (toolRound !== undefined || context?.scene === 'lw' ||
        context?.scene === 'at' && context.role !== 'settlement')
        // Handler-owned rounds can return a rejection receipt after visible text.
        ? { ...forward, validateToolArguments: toolRound === undefined ? true : 'tool-only' } : forward;
      let reply = await runWithLlmRetry(async httpRetryCount => {
        if (workshop && toolRound > 0) await workshop.checkCurrent();
        else if (workshop?.checkAccess) {
          await workshop.checkAccess();
          input.signal?.throwIfAborted();
        }
        if (research) await research.checkAccess();
        if (general) {
          await general.checkAccess();
          input.signal?.throwIfAborted();
        }
        if (packet) {
          if (packet.checkDraft) await packet.checkDraft();
          if (packet.checkAccess) await packet.checkAccess();
          input.signal?.throwIfAborted();
        }
        return singleRun(context ? { ...attempt, callContext: { ...context, httpRetryCount } } : attempt);
      }, { ...llmRetry, ...input.llmRetry, signal: input.signal });
      // Account for each physical call outside HTTP retry, before cancellation or
      // aggregation can discard its identity. The aggregate must not be billed again.
      if (accounting?.recordReceipt && reply?.receipt && !reply.receipt.usageRecorded) {
        await accounting.recordReceipt(reply.receipt);
        reply = { ...reply, receipt: { ...reply.receipt, usageRecorded: true } };
      }
      rejected = cost?.record({ selection: request.modelSelection, protocol: api, toolRound, reply,
        declarationBytes: forward.tools?.length ? declarationBytes : 0 });
      if (object(reply?.receipt?.usage)) {
        const elapsedMs = performance.now() - started;
        let metered = false;
        if (input.harness?.tokenMeter?.recordTurn) {
          try {
            const usage = insightUsageMetrics(reply.receipt.usage, api) ?? reply.receipt.usage;
            input.harness.tokenMeter.recordTurn({ usage, messages: forward.messages, elapsedMs, modelId: request.modelSelection?.model });
            metered = true;
          } catch { /* a non-standard test receipt must not fail an executed model call */ }
        }
        await input.onModelUsage?.({ usage: reply.receipt.usage, elapsedMs, protocol: api,
          modelId: request.modelSelection?.model, messages: forward.messages });
        if (metered) return { ...reply, receipt: { ...reply.receipt, tokenMeterRecorded: true } };
      }
      return reply;
    };
    // Every public run represents a new user round; model continuations share this guard.
    const guard = createRepeatToolGuard(repeatToolGuard), observe = createToolCircuit(), timedOutTools = new Set();
    let harness = input.harness, attachments = input.attachments ?? [];
    let handlers = object(input.tools) ? input.tools : null;
    if (!harness && input.attachments !== undefined && Array.isArray(input.tools))
      throw hostError('AGENT_ATTACHMENT_TOOLS_REQUIRED', '附件需要当前 Agent 的执行 handler；仅有 JSON 工具声明的调用请由原工具 owner 摄入并挂载附件工具');
    if (!harness && input.attachments !== undefined) {
      harness = await harnessFor(input);
      attachments = await admitAgentAttachments(harness, attachments);
      handlers = { ...handlers, ...harness.tools };
    }
    if (!harness && handlers && Object.keys(handlers).length) {
      harness = await harnessFor(input);
      handlers = { ...handlers, ...harness.tools };
    }
    if (harness && !input.harness && handlers) {
      const childTools = bindHarnessSubagents(harness, { tools: handlers, parentMessages: completedParentMessages(input.messages), runAgent: child => run({
        ...input, session: child.subagentId, sessionId: child.subagentId, requestId: child.subagentId,
        callContext: { scene: input.callContext?.scene ?? 'general', role: 'subagent', phase: 'research', recoveryId: child.subagentId },
        messages: child.messages, modelSelection: child.modelSelection ?? input.modelSelection,
        tools: child.tools, signal: child.signal, attachments: undefined, references: [],
        maxToolRounds: Math.min(maxToolRounds, subagentMaxToolRounds), finalizeOnToolLimit: true,
        harness: { spill: harness.spill },
      }) });
      const ptcTools = bindHarnessPtc(harness, { tools: handlers });
      handlers = { ...handlers, ...childTools, ...ptcTools };
    }
    const entries = handlers ? Object.entries(handlers) : [];
    const visibleEntries = entries.filter(([, handler]) => !handler?.hiddenFromModel);
    const supplied = new Set(visibleEntries.map(([name]) => name));
    const manual = workshop?.manual;
    if (manual) manual.progress.declared = [...supplied];
    const references = input.references ?? [];
    let messages = references.length ? [{ role: 'user', text: JSON.stringify({ referenceSummaries: references }) }, ...input.messages] : input.messages;
    const context = input.harness ? [] : attachmentContext(attachments, input.targetScope);
    if (context.length) messages = [...context, ...messages];
    // Standard JSON tools already have an owning runtime loop. Preserve that caller's return contract.
    if (!visibleEntries.length) {
      if (input.onModelUsage || input.harness?.tokenMeter) {
        try { api = (await profile(input.modelSelection)).protocol; } catch { /* legacy calls did not require a protocol read */ }
      }
      const nextInput = entries.length > 0 ? (({ tools: _hiddenHandlers, ...rest }) => rest)(input) : input;
      return modelRun(references.length || context.length ? { ...nextInput, messages } : nextInput);
    }
    if (visibleEntries.some(([, tool]) => typeof executeOf(tool) !== 'function'))
      throw hostError('MODEL_TOOLS_INVALID', 'Agent 工具须为本轮已供应的执行 handler');
    const { protocol: rawApi, maxAutoOutputTokens } = await profile(input.modelSelection);
    api = rawApi === 'chat-completions' ? 'openai-completions' : rawApi;
    if (!['openai-responses', 'openai-completions'].includes(api)) throw hostError('MODEL_API_INVALID', '当前 Agent 工具协议未接入');
    const definitions = visibleEntries.map(([name, handler]) => JSON.parse(JSON.stringify({
      name,
      description: typeof handler.description === 'string' ? handler.description : name,
      parameters: handler.parameters ?? { type: 'object', additionalProperties: true },
    })));
    const tools = definitions.map(definition => api === 'openai-responses'
      ? { type: 'function', ...definition } : { type: 'function', function: definition });
    if (cost) declarationBytes = Buffer.byteLength(JSON.stringify(tools));
    const delivery = workshop && createWorkshopReadDelivery({ ...workshop, tools, spill: harness.spill,
      maxTokens: input.maxTokens, maxAutoOutputTokens });
    // A tool call ID is local to one request. Keep the binding off the wire;
    // the opaque key follows a page or pointer when sizing copies the row.
    const readKey = Symbol('workshopReadReceipt'), pendingReads = new Map();
    const implicit = configuredRounds === undefined && input.maxToolRounds === undefined;
    const turn = manual && manualWorkshopProgress && implicit ? createWorkshopTurnProgress() : undefined;
    const progress = workshop && implicit && !turn ? createWorkshopReadProgress() : undefined;
    const sections = packet?.sections;
    const paged = sections && Number.isSafeInteger(packet.contextWindow) && packet.contextWindow > 0;
    // The packet's idle budget and an explicit per-run or provider limit
    // are different: only the former can be refunded by a delivered page.
    const requestedRounds = Number.isSafeInteger(input.maxToolRounds) && input.maxToolRounds > 0 ? input.maxToolRounds : undefined;
    const effectiveMaxToolRounds = packet?.idleLimit ?? requestedRounds ?? maxToolRounds;
    const batchLimit = sections ? Math.min(configuredRounds ?? Infinity, requestedRounds ?? Infinity) : Infinity;
    let nextActionTokens = 0;
    let batchStart, batchSize, chargedRounds = 0;
    // A used ID stays closed unless this exact manual read reaches the next
    // model step. A later batch can reuse the label, never the same arguments.
    const seen = new Map(), receipts = []; let body = '', rounds = 0;
    const batch = manual && !automatic && !packet ? new Map() : undefined;
    const reminders = [];
    function confirmReads(rows) {
      for (const message of rows) {
        const pending = pendingReads.get(message[readKey]);
        if (!pending) continue;
        if (pending.savedText !== undefined) {
          if (message.content === pending.savedText) pending.received();
        } else if (message === pending.receipt) pending.received(pending.result);
        else {
          // A replacement can supply a cursor or part of an actual page,
          // never an attestation for the original full result.
          const view = JSON.parse(message.content);
          if (view.spilled || pending.page && !view.pruned) pending.received(view);
        }
      }
      pendingReads.clear();
    }
    function withReceipts(reply) {
      if (receipts.length < 2) return reply;
      const known = receipts.every(row => object(row.usage)), usage = known ? {} : null;
      if (known) for (const key of new Set(receipts.flatMap(row => Object.keys(row.usage)))) {
        const values = receipts.map(row => row.usage[key]);
        usage[key] = values.every(value => typeof value === 'number' && Number.isFinite(value))
          ? values.reduce((sum, value) => sum + value, 0) : null;
      }
      const receipt = { ...(receipts[0].callId === undefined ? {} : { callId: receipts[0].callId }), usage,
        elapsedMs: receipts.reduce((sum, row) => sum + row.elapsedMs, 0),
        usageRecorded: receipts.every(row => row.usageRecorded === true),
        ...(receipts.every(row => row.tokenMeterRecorded === true) && { tokenMeterRecorded: true }) };
      return { ...reply, receipt };
    }
    // Either driver advances through this same boundary. It owns the actual
    // provider transcript, compaction, accounting and whole-batch admission.
    async function advance() {
      input.signal?.throwIfAborted();
      if (reminders.length) messages.push(...reminders.splice(0));
      // Delivery may shorten or replace a row. Follow its local slot, not an
      // earlier receipt carrying the same provider label in the transcript.
      const delivered = rows => batch ? rows.filter(row => {
        const pending = batch.get(row[readKey]);
        return pending && (row === pending.receipt || !JSON.parse(row.content)?.pruned);
      }) : rows;
      let current, warning;
      if (delivery?.hasReads) {
        // Compact history, never the still-undelivered call/output group.
        const history = await compactAgentMessages(harness, messages.slice(0, batchStart));
        const incoming = messages.slice(batchStart);
        messages = await delivery.prepare(history, incoming);
        current = delivered(messages);
        const hint = turn?.check(current, { deferWarning: true });
        if (hint) {
          // Only size again when the actual page (not its requested limit)
          // failed to advance. Keep the original tool calls and cursor basis.
          messages = await delivery.prepare(history, incoming, { role: 'user', text: hint });
          current = delivered(messages);
          warning = turn.check(current);
        }
      } else {
        messages = await compactAgentMessages(harness, messages);
        current = delivered(messages);
        warning = turn?.check(current);
      }
      harness?.subagents?.bind({ parentMessages: completedParentMessages(messages) });
      if (warning) messages = [...messages, { role: 'user', text: warning }];
      if (paged && rounds) {
        const needed = Math.max(input.maxTokens ?? 1, nextActionTokens);
        modelOutputLimit({ contextWindow: packet.contextWindow, max_output_tokens: maxAutoOutputTokens },
          estimateModelInput(messages.map(modelMessageRow), tools), needed);
        nextActionTokens = 0;
      }
      const reply = await modelRun({ ...input, messages, tools }, rounds);
      const calls = reply?.tool_calls;
      const noCalls = calls === undefined || Array.isArray(calls) && !calls.length;
      const missingBilledReply = typeof reply?.text !== 'string' && noCalls &&
        (manual || general || research) && reply?.receipt?.usageRecorded === true;
      // A stop during accounting cancels the next action, not the page that
      // reached this manual step. A missing answer cannot attest to a read.
      const stopped = input.signal?.aborted && batch && pendingReads.size;
      const stoppedRead = stopped && current.some(row => {
        const pending = pendingReads.get(row[readKey]);
        return pending && pending.savedText === undefined;
      });
      if (stopped && typeof reply?.text === 'string') confirmReads(current);
      if (!(missingBilledReply && (role === 'subagent' || stoppedRead))) input.signal?.throwIfAborted();
      if (sections?.delivered(messages, batchSize) && paged) chargedRounds--;
      if (progress?.delivered(current, batchSize)) chargedRounds--;
      if (batch) {
        for (const row of current) {
          const { read } = batch.get(row[readKey]);
          if (read) seen.set(row.tool_call_id, read);
        }
        batch.clear();
      }
      if (typeof reply?.text !== 'string') {
        const error = hostError('AGENT_RESPONSE_INVALID', '原 provider 未返回正文');
        if (missingBilledReply) error.unknown = true;
        throw error;
      }
      if (pendingReads.size) confirmReads(messages);
      // Structured phases consume the final JSON, not earlier tool preambles.
      // Earlier words remain in the actual transcript below, with their calls.
      body = packet ? reply.text : body + reply.text;
      if (reply.receipt) receipts.push(reply.receipt);
      if (noCalls)
        return { text: reply.text, reply: withReceipts({ ...reply, text: body }) };
      if (!Array.isArray(calls)) throw hostError('MODEL_TOOL_CALL_INVALID', '工具调用须为完整数组');
      rounds++;
      if (manual) manual.progress.batches = rounds;
      if (!turn && (rounds > batchLimit || chargedRounds++ >= effectiveMaxToolRounds)) {
        if (input.finalizeOnToolLimit === true) {
          const finalReply = await modelRun({
            ...input,
            messages: [...messages, { role: 'user', text: '已达本轮考据工具上限，请立刻停止调用工具，直接基于上述已查到的全部材料输出精炼结论。' }],
            tools: [],
          }, rounds);
          // Earlier tool preambles cannot stand in for this no-tools answer.
          const finalCalls = finalReply?.tool_calls;
          if (typeof finalReply?.text !== 'string' || !finalReply.text.trim() || finalReply.finishReason === 'tool_calls' ||
              finalCalls !== undefined && (!Array.isArray(finalCalls) || finalCalls.length)) {
            throw Object.assign(hostError('AGENT_RESPONSE_INVALID', '考据末答没有可用结论，请按原号核对。'), { unknown: true });
          }
          if (finalReply.receipt) receipts.push(finalReply.receipt);
          const answer = { ...finalReply, text: body + finalReply.text };
          return { text: finalReply.text, reply: research || general ? withReceipts(answer) : answer };
        }
        throw hostError('AGENT_TOOL_LIMIT', '本轮达到工具调用批次上限');
      }
      const admitted = [];
      for (const call of calls) {
        const prior = seen.get(call?.id);
        if (typeof call?.id !== 'string' || !call.id || call.type !== 'function' || typeof call.function?.name !== 'string'
          || typeof call.function.arguments !== 'string' || prior === null || prior && prior.name !== call.function.name)
          throw hostError('MODEL_TOOL_CALL_INVALID', '工具调用身份或参数无效');
        seen.set(call.id, null);
        if (!supplied.has(call.function.name)) {
          admitted.push({ call, argumentError: await undeclaredTool(manual, call.function.name, rounds) });
          continue;
        }
        let args, argumentError;
        try {
          args = JSON.parse(call.function.arguments);
          if (!object(args)) throw new TypeError('工具参数须为对象');
        }
        catch (error) { argumentError = { ok: false, error: { code: 'AGENT_TOOL_ARGUMENTS_INVALID',
          message: '工具未执行：参数不是完整 JSON，请重新提交完整工具调用。', detail: error.message } }; }
        // Capture the parsed arguments before a handler can change them. The
        // bridge must still attest the actual reader before this key is kept.
        const name = call.function.name;
        const direct = batch && !argumentError && (name.startsWith('read_') ||
          ['list_attachments', 'doc_outline', 'fs_read', 'fs_grep'].includes(name));
        const inputKey = direct ? stableStringify(args) : undefined;
        if (prior && (!direct || prior.inputs.has(inputKey)))
          throw hostError('MODEL_TOOL_CALL_INVALID', '工具调用身份或参数无效');
        admitted.push({ call, args, argumentError, prior, inputKey, execute: executeOf(handlers[name]) });
      }
      batchStart = messages.length;
      batchSize = admitted.length;
      messages = [...messages, { role: 'assistant', content: reply.text, tool_calls: calls }];
      const malformed = admitted.some(item => item.argumentError);
      let batchFailure;
      async function deliver({ call, args, argumentError, prior, inputKey, execute }) {
        input.signal?.throwIfAborted();
        let readName, received, bookEdition;
        let result = argumentError ?? (malformed ? { ok: false, error: { code: 'AGENT_TOOL_BATCH_REJECTED',
          message: '同批有不可用的工具或参数，本批均未执行。请核对本轮声明。' } } : undefined);
        if (!result) {
          if (timedOutTools.has(call.function.name)) throw Object.assign(new Error('本轮该工具已超时，请先核对结果。'),
            { code: 'AGENT_TOOL_BLOCKED', blocker: { tool: call.function.name, errorCode: 'TOOL_TIMEOUT', attempts: 2, nextStep: 'review' } });
          try {
            result = await withToolTimeout(signal => execute(args, { signal,
              ...(workshop ? { [acceptWorkshopRead]: (name, confirm, edition) => {
                readName = name; received = confirm; bookEdition = edition;
              } } : {}) }), {
              timeoutMs: handlers[call.function.name].timeoutMs ?? input.toolTimeoutMs ?? toolTimeoutMs,
              signal: input.signal, toolName: call.function.name });
          } catch (error) {
            readName = undefined;
            received = undefined;
            // Report a recoverable rejection or local timeout; never replay a timed-out handler.
            if (error.recoverableTool !== true || stopTool(error)) throw error;
            if (automatic) batchFailure ??= error;
            result = { ok: false, error: { ...error, code: error.code, message: error.message } };
            const hint = manual && workshopRejection(manual, call.function.name, args, error);
            if (hint) result.error.message += ' ' + hint;
            error.toolFeedbackReturned = true;
          }
        }
        input.signal?.throwIfAborted();
        if (result?.ok === false || result?.status === 'rejected') {
          rejected?.();
          if (automatic) batchFailure ??= hostError(result.error?.code ?? 'AGENT_TOOL_BLOCKED',
            '同批另有操作未完成，请先核对已存稿。');
        }
        if (result?.error?.code === 'TOOL_TIMEOUT') timedOutTools.add(call.function.name);
        if (result?.error?.code !== 'AGENT_TOOL_BATCH_REJECTED') {
          // The address, not just the tool name, distinguishes checks of two different entries.
          const target = manual && call.function.name === 'read_worldbook_entry' && result?.error?.code === 'AGENT_DRAFT_READ'
            ? { entryId: [args.path, args.entryNumber] } : args;
          observe(call.function.name, target, result);
        }
        // A spill pointer loses the original ST row addresses. Keep their
        // signed source locally until this batch's delivery has been checked.
        const book = readName === 'read_worldbook_entries' || readName === 'read_worldbook_entry' ? result : undefined;
        if (harness && !argumentError && !handlers[call.function.name].spillHandled)
          result = await guardAgentToolResult(harness.spill, call.function.name, result);
        const receipt = { role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) };
        if (batch) {
          const key = {};
          receipt[readKey] = key;
          let read;
          if (inputKey !== undefined && readName === call.function.name && !result?.error && !result?.isError &&
              result?.ok !== false && result?.status !== 'rejected') {
            read = prior ?? { name: readName, inputs: new Set() };
            read.inputs.add(inputKey);
          }
          batch.set(key, { receipt, read });
        }
        workshop?.recordMaterial?.(result, receipt);
        if (sections && !malformed && call.function.name === 'read_author_section') {
          sections.record(call.id, args, result);
          if (paged) {
            const more = Number.isSafeInteger(result.next);
            const needed = estimateToolCallTokens({ id: call.id, name: call.function.name,
              input: more ? { ...args, offset: result.next } : args });
            nextActionTokens = Math.max(nextActionTokens, more ? needed : Math.min(needed, maxAutoOutputTokens ?? Infinity));
          }
        }
        if (manual) manual.progress.results++;
        turn?.record(call.id, call.function.name, args, book, readName && bookEdition);
        if (received) {
          const key = receipt[readKey] ??= {};
          // A saved text diff can update the next edit's basis, but it is
          // not a read round, a reusable call ID or a reason to turn a page.
          pendingReads.set(key, readName ? { receipt, result, received, page: readName === 'read_spill' }
            : { savedText: receipt.content, received });
        }
        if (readName) {
          delivery?.record(receipt, readName);
          progress?.record(call.id, readName);
        }
        messages.push(receipt);
        const reminder = guard.observe(call.function.name, argumentError ? call.function.arguments : args);
        if (reminder) reminders.push({ role: 'user', text: reminder });
      }
      // Unavailable names have no registered body. Prepare every rejection in
      // wire order here; neither driver may invoke a sibling from this batch.
      if (malformed) {
        for (const item of admitted) await deliver(item);
        return { text: reply.text, calls, rejectedBatch: true };
      }
      const byId = new Map(admitted.map(item => [item.call.id, item]));
      return { text: reply.text, calls, execute: id => deliver(byId.get(id)),
        ...(automatic && { conclude() {
          if (!automatic.saved()) return;
          // A committed block cannot be retried or used to mask a rejected
          // sibling. No assistant reply is invented for a local completion.
          if (batchFailure) throw batchFailure;
          return withReceipts({ text: '', ...(receipts.length && { receipt: receipts[0] }) });
        } }) };
    }
    if (workshopLoop && (manual || packet || automatic || research || general)) {
      return workshopLoop({ tools: definitions, advance, prompt: manual?.requestText ?? input.callContext.phase, signal: input.signal });
    }
    while (true) {
      const step = await advance();
      if (step.reply) return step.reply;
      if (!step.rejectedBatch) for (const call of step.calls) await step.execute(call.id);
      const completed = step.conclude?.();
      if (completed !== undefined) return completed;
    }
  };
}

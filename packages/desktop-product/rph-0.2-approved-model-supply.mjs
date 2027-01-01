import { join } from 'node:path';
import { nativeTextMessages } from './native-text-transport.mjs';
import { createStreamingCooperativeBackend } from '../cooperative-rp-runtime/streaming-backend.mjs';
import { createDesktop02ModelOwner } from './rph-0.2-bootstrap-model.mjs';
import { createFileModelDefault } from './rph-0.2-real-host-files.mjs';
import { createModelUsageHost } from './batch1-02-model-host.mjs';
import { createModelTicketController, FINAL_SOURCE_MODEL_TICKET } from './rph-0.2-model-ticket.mjs';
import { hostError } from './batch1-02-host-support.mjs';

const approvedRoute = Object.freeze({ provider: 'sta1n', model: 'deepseek-v4.1-flash', api: 'openai-responses', baseURL: 'https://sta1n.ai/v1' });

/** Explicit host supply: the original provider owns credentials, model route and SDK. */
export async function createApprovedDesktop02ModelSupply({ dataRoot, connection, sdk, connect,
  ticket, usageFile = join(dataRoot, 'rph-0.2', 'model-sdk-usage.json'), requestGrossUpperBound, grossBudgetMode } = {}) {
  const owned = connection === undefined;
  if (!sdk || typeof sdk.createAssistantMessage !== 'function' || typeof sdk.createSystemMessage !== 'function')
    throw hostError('APPROVED_MODEL_SDK_REQUIRED', '可信宿主须供应同ctx原SDK message构造能力');
  if (!connection) {
    if (typeof connect !== 'function') throw hostError('APPROVED_MODEL_CONNECTION_REQUIRED', '可信宿主须供应原已授权连接或原connect能力');
    connection = await connect({ model: approvedRoute.model, retryPolicy: { mode: 'normal', maxRetries: 0 },
      enableUsageObservation: true, enableReasoningTiers: true });
  }
  try {
    const metadata = connection.metadata;
    if (metadata?.provider !== approvedRoute.provider || metadata.model !== approvedRoute.model || metadata.api !== approvedRoute.api
      || metadata.baseURL !== approvedRoute.baseURL || metadata.configured !== true || metadata.secretExported !== false)
      throw hostError('APPROVED_MODEL_IDENTITY', '必须借用原批准sta1n/deepseek-v4.1-flash能力，不替换渠道');
    if (metadata.retryPolicy?.maxRetries !== 0) throw hostError('APPROVED_MODEL_RETRY_POLICY', '原provider必须确认自动重试0');
    const modelUsage = createModelUsageHost({ file: usageFile, assertAccess: () => true });
    const diagnosticUsage = createModelUsageHost({ file: join(dataRoot, 'rph-0.2', 'model-usage.json'), assertAccess: () => true });
    let readUsageContext = () => ({ scope: 'desktop-model' });
    const bounded = ticket === undefined ? undefined : createModelTicketController({
      ticket: ticket === true ? FINAL_SOURCE_MODEL_TICKET : ticket, modelUsage, recordPath: usageFile, requestGrossUpperBound, grossBudgetMode });
    const selected = selection => selection?.provider === metadata.provider && selection.model === metadata.model
      && selection.reasoningEffort === undefined;
    const borrowed = { metadata, stream(request, observation, meter) {
      const packet = { ...request, provider: metadata.provider, model: metadata.model };
      // 票额校验可能在触达 SDK 前拒绝请求；只在实际调用原连接时开始计量。
      const source = meter ? { stream(...args) { meter.sent = true; return connection.stream(...args); } } : connection;
      return bounded ? bounded.stream(source, packet, observation) : source.stream(packet, observation);
    } };
    const settings = Object.freeze({
      async read() { return { ok: true, value: { providers: [{ id: metadata.provider, title: 'sta1n（宿主已授权）', active: true,
        endpoint: metadata.baseURL, models: [metadata.model], revision: 0, protocol: metadata.api, configurationStatus: 'addressed',
        endpointWritable: false, keyWritable: false, keyState: 'configured', discoverable: false, setupAvailable: false }] } }; },
      async readCatalog() { return { ok: true, value: [{ provider: metadata.provider, model: metadata.model }] }; },
      async saveEndpoint() { throw hostError('MODEL_SETTINGS_READ_ONLY', '授权连接设置由原provider管理'); },
      async replaceKey() { throw hostError('MODEL_SETTINGS_READ_ONLY', '授权连接密钥由原credential provider管理'); },
      async discover() { return { ok: true, value: { providerId: metadata.provider, models: [metadata.model] } }; },
    });
    const authorizedCapability = { settings, assertModelSelection: async selection => selected(selection),
      async complete(input, meter) {
        meter.sent = false;
        if (input.tools?.length) throw hostError('APPROVED_MODEL_TEXT_ONLY', '此原批准供件为Agent/Living文本能力，未供应工具SDK协议');
        const started = performance.now();
        const rows = input.messages.map(row => ({ role: row.role, content: row.content }));
        const request = { messages: nativeTextMessages(rows, sdk, metadata.provider, metadata.model), signal: input.signal,
          maxTokens: input.max_tokens ?? 4096 };
        const text = []; let finish;
        for await (const chunk of borrowed.stream(request, undefined, meter)) {
          if (chunk.type === 'text-delta') {
            if (chunk.text) meter.ttftMs ??= performance.now() - started;
            if (chunk.text?.trim()) meter.outputStarted = true;
            text.push(chunk.text);
          } else if (chunk.type === 'usage') {
            const usage = chunk.usage;
            // SDK 净输入不含缓存读取；只在有净输入时还原 Chat 的总输入口径。
            meter.usage = { prompt_tokens: Number.isSafeInteger(usage?.inputTokens) ? usage.inputTokens + (usage.cacheReadTokens ?? 0) : null,
              completion_tokens: usage?.outputTokens, total_tokens: usage?.totalTokens,
              prompt_tokens_details: { cached_tokens: usage?.cacheReadTokens },
              completion_tokens_details: { reasoning_tokens: usage?.reasoningTokens }, cache_write_input_tokens: usage?.cacheWriteTokens };
          } else if (chunk.type === 'finish') {
            finish = chunk.reason;
            meter.finishReason = finish.kind;
            if (finish.kind !== 'stop') {
              if (finish.failure instanceof Error) throw finish.failure;
              throw Object.assign(hostError(finish.failure?.code ?? (finish.kind === 'max-tokens' ? 'MODEL_OUTPUT_BUDGET_EXHAUSTED' : 'OFFICIAL_MODEL_FAILED'),
                finish.failure?.message ?? '原SDK未正常结束'), { cause: finish.failure ?? finish });
            }
          }
        }
        if (!finish) throw hostError('OFFICIAL_MODEL_NO_FINISH', '原SDK没有正式终态');
        return { choices: [{ finish_reason: finish.kind, message: { role: 'assistant', content: text.join('') } }],
          ttftMs: meter.ttftMs ?? null, usage: meter.usage };
      } };
    const modelPorts = createDesktop02ModelOwner({ root: dataRoot, authorizedCapability, maxTokens: 4096,
      async onCall({ usageContext, ...row }) {
        const supplied = usageContext ?? await readUsageContext();
        await diagnosticUsage.record({ ...row, scope: supplied.scope,
          ...(supplied.roundId === undefined ? {} : { roundId: supplied.roundId }),
          ...(supplied.card === undefined ? {} : { card: supplied.card }),
          cacheHit: typeof row.usage?.cacheReadTokens === 'number' ? row.usage.cacheReadTokens > 0 : null });
      } });
    const main = createFileModelDefault({ file: join(dataRoot, 'rph-0.2', 'main-model.json'), assertAccess: () => true,
      assertModelSelection: modelPorts.assertModelSelection });
    const core = createStreamingCooperativeBackend({ connection: borrowed, reasoningConnection: borrowed,
      messagesFor: rows => nativeTextMessages(rows, sdk, metadata.provider, metadata.model),
      maxTokens: 4096, captureProviderUsage: true });
    const cooperativeBackend = Object.freeze({ id: 'desktop02-approved-cooperative',
      async invoke(packet) {
        if (!selected(await main.readMain())) throw hostError('MODEL_NOT_CONFIGURED', '请通过原保存入口选择宿主授权主模型');
        return core.invoke(packet);
      }, close: () => core.close() });
    let closing;
    return Object.freeze({ modelPorts, cooperativeBackend, readMainCapabilities: () => ({ image: false, voice: false, embedding: false }),
      bindUsageContext(read) { if (typeof read !== 'function') throw hostError('MODEL_USAGE_BINDING', '用量上下文读取器须为函数'); readUsageContext = read; },
      ticket: bounded, modelUsage, recordPath: usageFile,
      capability: Object.freeze({ provider: metadata.provider, model: metadata.model, api: metadata.api, endpoint: metadata.baseURL,
        configured: true, credentialSource: metadata.credentialSource, secretExported: false, text: true, image: false, voice: false, embedding: false,
        maxTokens: 4096, automaticRetries: 0, providerUsage: 'same-ctx-original-observer',
        contextWindow: connection.qualityTransport?.contextWindow ?? null,
        reasoning: metadata.reasoning ?? null,
        ...(bounded ? { ticketGrossBudgetMode: bounded.snapshot().grossBudgetMode, ticketRequestMaxBytes: bounded.snapshot().ticket.requestMaxBytes } : {}),
        ticketGrossBoundAvailable: typeof requestGrossUpperBound === 'function' }),
      close: () => closing ??= (async () => { await bounded?.waitForIdle(); await core.close(); if (owned) await connection.close(); })() });
  } catch (error) { if (owned) { try { await connection.close(); } catch {} } throw error; }
}

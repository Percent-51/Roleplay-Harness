import { modelSlots, roleModelSlots, resolveModelSlots } from '../client/runtime-shell/model-slot-inheritance.mjs';
import { projectModelUsageQuery } from '../client/runtime-shell/model-usage-summary.mjs';
import { authorize, createAtomicJsonFile, dependency, diagnose, fields, hostError, object, privateCall, required } from './batch1-02-host-support.mjs';

const roleIds = new Set(roleModelSlots.map(slot => slot.id));
const slotIds = [...modelSlots.map(slot => slot.id), ...roleIds];
function overridesOf(input, main) {
  fields(input, slotIds, 'MODEL_SLOT_INPUT');
  const overrides = {};
  for (const [id, selection] of Object.entries(input)) {
    if (selection === null) { overrides[id] = null; continue; }
    if (roleIds.has(id)) {
      fields(selection, ['provider', 'model'], 'MODEL_SLOT_INPUT');
      if (typeof selection.provider !== 'string' || !selection.provider.trim() || typeof selection.model !== 'string' || !selection.model.trim())
        throw hostError('MODEL_SLOT_INPUT', '岗位须指定完整的提供方与模型');
      overrides[id] = { provider: selection.provider.trim(), model: selection.model.trim() };
      continue;
    }
    fields(selection, ['provider', 'model', 'reasoningEffort'], 'MODEL_SLOT_INPUT');
    const model = required(selection.model, 'model');
    if (selection.provider !== undefined && typeof selection.provider !== 'string' ||
      selection.reasoningEffort !== undefined && (typeof selection.reasoningEffort !== 'string' || !selection.reasoningEffort.trim()))
      throw hostError('MODEL_SLOT_INPUT', '提供方与推理强度须为合法字符串');
    overrides[id] = { ...(selection.provider === undefined ? {} : { provider: selection.provider }), model,
      ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }) };
  }
  resolveModelSlots({ main, overrides });
  return overrides;
}
const slotState = value => {
  if (value === undefined) return { schema: 'rph-model-slots@0.2', overrides: {}, settlementFreeFallback: false };
  fields(value, ['schema', 'overrides', 'settlementFreeFallback']);
  if (value.schema !== 'rph-model-slots@0.2' || !object(value.overrides)) throw hostError('MODEL_SLOT_STORAGE', '槽位文件格式无效');
  if (value.settlementFreeFallback !== undefined && typeof value.settlementFreeFallback !== 'boolean')
    throw hostError('MODEL_SLOT_STORAGE', '免费结算开关须为布尔值');
  return { ...value, settlementFreeFallback: value.settlementFreeFallback ?? false };
};

export function validateStoredModelSlots(value, main) {
  overridesOf(slotState(value).overrides, main);
}

export function createModelSlotConfigurationHost({ file, assertAccess, assertModelSelection, readMain = () => undefined,
  readMainCapabilities = () => ({}), fsOps, onDiagnostic } = {}) {
  dependency(assertAccess, '槽位设置授权'); dependency(readMain, '已保存主模型读取器'); dependency(readMainCapabilities, '主模型能力读取器');
  const storage = createAtomicJsonFile({ file, fsOps });
  const main = () => privateCall(readMain, 'MODEL_SLOT_MAIN', '无法读取已保存主模型', onDiagnostic);
  const load = () => privateCall(() => storage.read(), 'MODEL_SLOT_STORAGE', '槽位配置读取失败，请在宿主检查文件', onDiagnostic);
  const service = Object.freeze({
    async read() {
      await authorize(assertAccess, undefined, onDiagnostic);
      const state = slotState(await load());
      const overrides = overridesOf(state.overrides, await main());
      const announced = await privateCall(readMainCapabilities, 'MODEL_SLOT_MAIN', '无法读取主模型能力', onDiagnostic);
      if (announced !== undefined && !object(announced)) throw hostError('MODEL_SLOT_INPUT', '主模型能力须为宿主公告对象');
      const mainCapabilities = {};
      for (const kind of ['image', 'voice', 'embedding']) {
        const value = announced?.[kind];
        if (value === undefined) continue;
        if (typeof value !== 'boolean') throw hostError('MODEL_SLOT_INPUT', '主模型能力须由宿主明确公告');
        mainCapabilities[kind] = value;
      }
      await authorize(assertAccess, undefined, onDiagnostic);
      return { overrides, mainCapabilities: structuredClone(mainCapabilities), settlementFreeFallback: state.settlementFreeFallback };
    },
    async saveOverrides(input) {
      await authorize(assertAccess, undefined, onDiagnostic);
      const overrides = overridesOf(input, await main());
      await authorize(assertAccess, undefined, onDiagnostic);
      try {
        return await storage.change(async current => {
          const state = slotState(current);
          // 与队列中最新落盘值比较。旧凭据失效时仍须允许逐个清除或改选。
          if (assertModelSelection) for (const { id, label } of roleModelSlots) {
            const before = state.overrides[id], next = overrides[id];
            if (!next || before?.provider === next.provider && before?.model === next.model) continue;
            const message = `${label}模型不在已配置目录中`;
            const valid = await privateCall(() => assertModelSelection(next), 'MODEL_NOT_CONFIGURED', message, onDiagnostic);
            if (valid !== true) throw hostError('MODEL_NOT_CONFIGURED', message);
          }
          await authorize(assertAccess, undefined, onDiagnostic);
          return { value: { ...state, overrides }, result: { ok: true, overrides: structuredClone(overrides) } };
        });
      } catch (error) {
        if (error.code === 'MODEL_NOT_CONFIGURED') throw error;
        diagnose(onDiagnostic, error);
        throw hostError('MODEL_SLOT_STORAGE', '槽位配置未保存，原覆盖保持不变');
      }
    },
    async saveSettlementPolicy(input) {
      await authorize(assertAccess, undefined, onDiagnostic);
      fields(input, ['settlementFreeFallback'], 'MODEL_SLOT_INPUT');
      if (typeof input.settlementFreeFallback !== 'boolean') throw hostError('MODEL_SLOT_INPUT', '免费结算开关须为布尔值');
      return privateCall(() => storage.change(async current => {
        await authorize(assertAccess, undefined, onDiagnostic);
        const state = slotState(current);
        return { value: { ...state, settlementFreeFallback: input.settlementFreeFallback },
          result: { ok: true, settlementFreeFallback: input.settlementFreeFallback } };
      }), 'MODEL_SLOT_STORAGE', '免费结算开关未保存，原配置保持不变', onDiagnostic);
    },
  });
  return service;
}

function sdkOf(input) {
  fields(input, ['ticketId', 'sequence', 'provider', 'model', 'maxTokens', 'state', 'actualSdk',
    'grossTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens', 'providerUsage', 'error', 'requestBytes', 'grossBudgetMode'], 'MODEL_USAGE_INPUT');
  for (const key of ['ticketId', 'provider', 'model']) required(input[key], key);
  for (const key of ['sequence', 'maxTokens']) {
    if (!Number.isSafeInteger(input[key]) || input[key] < 1) throw hostError('MODEL_USAGE_INPUT', 'SDK序号与上限须为正整数');
  }
  if (!['admitted', 'completed', 'failed', 'cancelled'].includes(input.state) || ![true, false, null].includes(input.actualSdk))
    throw hostError('MODEL_USAGE_INPUT', 'SDK执行状态无效');
  if (input.requestBytes !== undefined && (!Number.isSafeInteger(input.requestBytes) || input.requestBytes < 0) ||
    input.grossBudgetMode !== undefined && !['receipt-threshold', 'hard-bound'].includes(input.grossBudgetMode))
    throw hostError('MODEL_USAGE_INPUT', 'SDK请求字节或gross预算模式无效');
  for (const key of ['grossTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
    if (input[key] !== null && (!Number.isSafeInteger(input[key]) || input[key] < 0))
      throw hostError('MODEL_USAGE_INPUT', 'SDK Token缺失须为null，有值须为实际上报的非负安全整数');
  }
  if (!Array.isArray(input.providerUsage)) throw hostError('MODEL_USAGE_INPUT', '须保留原SDK provider观察');
  for (const observation of input.providerUsage) {
    fields(observation, ['terminal', 'usagePresent', 'inputDetailsPresent', 'outputDetailsPresent',
      'inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens'], 'MODEL_USAGE_INPUT');
    if (typeof observation.terminal !== 'string') throw hostError('MODEL_USAGE_INPUT', 'Provider终态无效');
    for (const key of ['usagePresent', 'inputDetailsPresent', 'outputDetailsPresent']) {
      if (typeof observation[key] !== 'boolean') throw hostError('MODEL_USAGE_INPUT', 'Provider字段出现状态无效');
    }
    for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
      fields(observation[key], ['present', 'value'], 'MODEL_USAGE_INPUT');
      if (typeof observation[key].present !== 'boolean' || observation[key].value !== undefined &&
        (!Number.isSafeInteger(observation[key].value) || observation[key].value < 0)) throw hostError('MODEL_USAGE_INPUT', 'Provider原Token观察无效');
    }
  }
  if (input.error !== undefined) {
    fields(input.error, ['code', 'message'], 'MODEL_USAGE_INPUT'); required(input.error.code, 'code'); required(input.error.message, 'message');
  }
  return structuredClone(input);
}
const callContextFields = ['requestId', 'scene', 'role', 'actorId', 'phase', 'recoveryId', 'toolRound', 'emptyResponseRetry', 'httpRetryCount'];

// 只复制计量维度；消息、工具参数和完整请求对象不属于用量记录。
export function projectModelCallContext(input) {
  if (!object(input)) throw hostError('MODEL_USAGE_INPUT', '模型计量上下文须为对象');
  const result = {};
  for (const key of callContextFields) {
    const value = input[key];
    if (value === undefined || (key === 'actorId' && input.role !== 'actor')) continue;
    if (['toolRound', 'emptyResponseRetry', 'httpRetryCount'].includes(key)) {
      if (!Number.isSafeInteger(value) || value < 0 || (key === 'emptyResponseRetry' && value > 1))
        throw hostError('MODEL_USAGE_INPUT', '工具轮次或重试序号无效');
    } else if (typeof value !== 'string' || !value.trim()) throw hostError('MODEL_USAGE_INPUT', `${key} 须为非空字符串`);
    result[key] = value;
  }
  return result;
}

function receiptOf(input) {
  fields(input, ['scope', 'roundId', 'callId', 'usage', 'elapsedMs', 'ttftMs', 'responseHeadersMs', 'firstEventMs', 'firstTextMs', 'firstReasoningMs',
    'usageSource', 'usageIncomplete', 'emptyShape', 'startedAt', 'provider', 'model', 'api', 'state', 'finishReason', 'callContext', 'cacheHit', 'card', 'error', 'sdk', 'usageRecorded'], 'MODEL_USAGE_INPUT');
  const result = { scope: required(input.scope, 'scope'), callId: required(input.callId, 'callId') };
  if (input.api !== undefined) {
    if (!['openai-completions', 'openai-responses', 'anthropic'].includes(input.api)) throw hostError('MODEL_USAGE_INPUT', '模型协议无效');
    result.api = input.api;
  }
  if (input.callContext !== undefined) {
    fields(input.callContext, callContextFields, 'MODEL_USAGE_INPUT');
    result.callContext = projectModelCallContext(input.callContext);
  }
  if (input.finishReason !== undefined) result.finishReason = input.finishReason === null ? null : required(input.finishReason, 'finishReason');
  if (input.emptyShape !== undefined) {
    if (!['message-content', 'non-string-delta', 'refusal', 'reasoning-only', 'whitespace', 'no-content'].includes(input.emptyShape))
      throw hostError('MODEL_USAGE_INPUT', '空回形态无效');
    result.emptyShape = input.emptyShape;
  }
  if (input.roundId !== undefined) result.roundId = required(input.roundId, 'roundId');
  for (const key of ['provider', 'model', 'startedAt', 'state']) if (input[key] !== undefined) result[key] = required(input[key], key);
  if (input.startedAt !== undefined && !Number.isFinite(Date.parse(input.startedAt))) throw hostError('MODEL_USAGE_INPUT', '调用时间须为有效时间');
  if (input.state !== undefined && !['completed', 'failed', 'cancelled'].includes(input.state)) throw hostError('MODEL_USAGE_INPUT', '调用执行状态无效');
  if (input.cacheHit !== undefined && input.cacheHit !== null && typeof input.cacheHit !== 'boolean') throw hostError('MODEL_USAGE_INPUT', '缓存命中须为布尔值或null');
  if (input.cacheHit !== undefined) result.cacheHit = input.cacheHit;
  if (input.card !== undefined) {
    fields(input.card, ['runtimeId', 'workId', 'sessionId', 'branchId'], 'MODEL_USAGE_INPUT');
    result.card = {};
    for (const key of ['runtimeId', 'workId', 'sessionId', 'branchId']) if (input.card[key] !== undefined) result.card[key] = required(input.card[key], key);
  }
  if (input.error !== undefined) {
    fields(input.error, ['code', 'message'], 'MODEL_USAGE_INPUT');
    result.error = { code: required(input.error.code, 'code'), message: required(input.error.message, 'message') };
  }
  if (input.usage !== undefined && input.usage !== null) {
    fields(input.usage, ['inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens'], 'MODEL_USAGE_INPUT');
    result.usage = {};
    for (const [key, value] of Object.entries(input.usage)) {
      if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw hostError('MODEL_USAGE_INPUT', 'Token 必须是实际上报的非负安全整数');
      result.usage[key] = value;
    }
  }
  if (input.elapsedMs !== undefined) {
    if (input.elapsedMs !== null && (typeof input.elapsedMs !== 'number' || !Number.isFinite(input.elapsedMs) || input.elapsedMs < 0))
      throw hostError('MODEL_USAGE_INPUT', '响应耗时须为实际非负有限数');
    result.elapsedMs = input.elapsedMs;
  }
  for (const key of ['ttftMs', 'responseHeadersMs', 'firstEventMs', 'firstTextMs', 'firstReasoningMs']) {
    if (input[key] === undefined) continue;
    if (input[key] !== null && (!Number.isFinite(input[key]) || input[key] < 0))
      throw hostError('MODEL_USAGE_INPUT', '响应时点须为实际非负有限数');
    result[key] = input[key];
  }
  if (input.usageSource !== undefined) {
    if (!['provider', 'unreported'].includes(input.usageSource)) throw hostError('MODEL_USAGE_INPUT', '用量来源无效');
    result.usageSource = input.usageSource;
  }
  if (input.usageIncomplete !== undefined) {
    const incomplete = result.usage?.inputTokens == null || result.usage?.outputTokens == null;
    if (input.usageIncomplete !== incomplete) throw hostError('MODEL_USAGE_INPUT', '缺报标记与实报用量不一致');
    result.usageIncomplete = incomplete;
  }
  if (input.sdk !== undefined) result.sdk = sdkOf(input.sdk);
  return result;
}
export function parseStoredModelUsage(value) {
  if (value === undefined) return { schema: 'rph-model-usage@0.2', observedScopes: [], records: [] };
  fields(value, ['schema', 'observedScopes', 'records', 'historyIncomplete']);
  if (value.historyIncomplete !== undefined && value.historyIncomplete !== true)
    throw hostError('MODEL_USAGE_STORAGE', '用量文件状态无效');
  if (value.schema !== 'rph-model-usage@0.2' || !Array.isArray(value.observedScopes) || !Array.isArray(value.records))
    throw hostError('MODEL_USAGE_STORAGE', '用量文件格式无效');
  value.observedScopes.forEach(scope => required(scope, 'scope'));
  const observed = new Set(value.observedScopes);
  const records = value.records.map(receiptOf);
  if (records.some(row => !observed.has(row.scope))) throw hostError('MODEL_USAGE_STORAGE', '用量来源范围未确认');
  return { ...value, records };
}

export function createModelUsageHost({ file, assertAccess, fsOps, onDiagnostic } = {}) {
  dependency(assertAccess, '用量授权');
  const storage = createAtomicJsonFile({ file, fsOps });
  const read = () => privateCall(async () => parseStoredModelUsage(await storage.read()),
    'MODEL_USAGE_STORAGE', '用量记录读取失败，请先核对本机存储', onDiagnostic);
  const change = fn => privateCall(() => storage.change(current => fn(parseStoredModelUsage(current))),
    'MODEL_USAGE_STORAGE', '用量记录未保存，原记录保持不变', onDiagnostic);
  return Object.freeze({
    async assertReadable() {
      await authorize(assertAccess, undefined, onDiagnostic);
      await read();
    },
    async observe(scope) {
      required(scope, 'scope'); await authorize(assertAccess, scope, onDiagnostic);
      return change(async state => {
        await authorize(assertAccess, scope, onDiagnostic);
        return { value: { ...state, observedScopes: [...new Set([...state.observedScopes, scope])] }, result: { observed: true } };
      });
    },
    async record(input) {
      const receipt = receiptOf(input); await authorize(assertAccess, receipt.scope, onDiagnostic);
      return change(async state => {
        await authorize(assertAccess, receipt.scope, onDiagnostic);
        const records = state.records.filter(row => row.scope !== receipt.scope || row.callId !== receipt.callId);
        records.push(receipt);
        return { value: { ...state, records, observedScopes: [...new Set([...state.observedScopes, receipt.scope])] }, result: { recorded: true } };
      });
    },
    async query(input) {
      fields(input, ['scope', 'roundId']);
      const scope = required(input.scope, 'scope');
      const { roundId } = input;
      if (roundId !== undefined) required(roundId, 'roundId');
      await authorize(assertAccess, scope, onDiagnostic);
      const state = await read();
      await authorize(assertAccess, scope, onDiagnostic);
      const records = state.observedScopes.includes(scope) ? state.records : undefined;
      return { scope, ...(roundId === undefined ? {} : { roundId }),
        ...(state.historyIncomplete && { historyIncomplete: true }),
        ...projectModelUsageQuery(records, { scope, roundId }) };
    },
  });
}

import { checkPlayDispatch, markModelInvocation, tracksPhysicalCall } from './play-model-invocation.mjs';
import { join, resolve } from 'node:path';
import { catalogModelReasoning } from './model-output-capabilities.mjs';
import { randomUUID } from 'node:crypto';
import { withProviderCache } from '../prompt-cache/provider-cache.mjs';
import { createFileModelDefault } from './rph-0.2-real-host-files.mjs';
import { createAtomicJsonFile, fields, hostError } from './batch1-02-host-support.mjs';
import { isModelContentFiltered, normalizeModelFailure, modelHttpFailure, modelRetryDelay } from './model-failure.mjs';
import { imageBlocksForApi, assertVisionSupport } from './rph-0.2-play-vision-input.mjs';
import { createModelSlotConfigurationHost, projectModelCallContext } from './batch1-02-model-host.mjs';
import { resolveModelSlot } from '../client/runtime-shell/model-slot-inheritance.mjs';
import { estimateModelInput, modelMessageRow, modelOutputLimit, modelToolsForApi } from './model-request-capacity.mjs';
import { runWithLlmRetry } from '../dsh-harness/llm-retry.mjs';

// 原 SDK 可以抛冻结的 Error；必须补充不可重放标识或回执时，保留原错作为 cause。
export function withModelFailureDetails(error, details) {
  if (Object.isExtensible(error)) return Object.assign(error, details);
  return Object.assign(new Error(error?.message ?? String(error), { cause: error }), {
    name: error?.name ?? 'Error', code: error?.code, status: error?.status, retryable: error?.retryable, unknown: error?.unknown,
  }, details);
}

export const projectOpenAiUsage = (usage, api = 'openai-completions') => {
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const rawInput = count(usage?.input_tokens ?? usage?.prompt_tokens);
  const read = count(usage?.input_tokens_details?.cached_tokens ?? usage?.prompt_tokens_details?.cached_tokens
    ?? usage?.cached_tokens ?? usage?.prompt_cache_hit_tokens ?? usage?.cache_read_input_tokens ?? usage?.cache_read_tokens);
  const native = api === 'anthropic';
  const cacheReadTokens = !native && rawInput !== null && read > rawInput ? null : read;
  return { inputTokens: native || rawInput === null ? rawInput : rawInput - (cacheReadTokens ?? 0),
    outputTokens: count(usage?.output_tokens ?? usage?.completion_tokens), totalTokens: count(usage?.total_tokens),
    reasoningTokens: count(usage?.output_tokens_details?.reasoning_tokens ?? usage?.completion_tokens_details?.reasoning_tokens
      ?? usage?.reasoning_tokens),
    cacheReadTokens,
    cacheWriteTokens: count(usage?.cache_creation_input_tokens ?? usage?.cache_write_input_tokens
      ?? usage?.input_tokens_details?.cache_creation_tokens ?? usage?.prompt_tokens_details?.cache_creation_tokens
      ?? usage?.prompt_tokens_details?.cache_write_tokens ?? usage?.input_tokens_details?.cache_write_tokens) };
};
// SSE 用量是累计快照；部分网关把缓存、推理明细和最终总数拆成多帧。
function mergeUsage(previous, update) {
  if (!previous) return update;
  const next = { ...previous };
  for (const [key, value] of Object.entries(update)) {
    if (value == null) continue;
    next[key] = key.endsWith('_tokens_details') && typeof value === 'object'
      ? mergeUsage(previous[key], value) : value;
  }
  return next;
}
const protocolError = (value, fallback) => normalizeModelFailure(Object.assign(hostError(
  typeof value?.code === 'string' ? value.code : fallback,
  typeof value?.message === 'string' ? value.message : '模型未正常完成请求'), { upstream: true,
    ...(Number.isInteger(value?.status) && value.status >= 400 && value.status < 600 ? { status: value.status } : {}),
    ...(typeof value?.type === 'string' ? { type: value.type } : {}),
    ...(isModelContentFiltered(value) ? { code: 'content_filter' } : {}) }));

const credentialDraft = value => {
  if (typeof value !== 'string' || !/^[\x21-\x7e]+$/.test(value.trim()))
    throw new TypeError('请输入不含空格或换行的 API Key。');
  return value.trim();
};

const modelEndpoint = value => {
  let url;
  try { url = new URL(value); } catch { throw new TypeError('请输入完整的 HTTP(S) 接口地址。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new TypeError('请输入不含凭据、查询参数或 fragment 的 HTTP(S) 接口地址。');
  return url.href.replace(/\/$/, '');
};

// 只适配凭据 owner 已授权的请求头。Windows owner 供应 Bearer，
// Anthropic 要求把同一授权放在 x-api-key 中。
const authorizedRequestForApi = (init, api) => {
  if (api !== 'anthropic') return init;
  const headers = new Headers(init.headers);
  if (!headers.has('x-api-key') && /^Bearer\s+\S+$/i.test(headers.get('authorization') ?? '')) {
    headers.set('x-api-key', headers.get('authorization').replace(/^Bearer\s+/i, ''));
    headers.delete('authorization');
  }
  return { ...init, headers };
};

const textId = value => typeof value === 'string' && value.trim().length > 0;
const functionCall = value => value?.type === 'function' && textId(value.id)
  && textId(value.function?.name) && typeof value.function?.arguments === 'string';
const jsonTool = value => value === null || ['string', 'boolean'].includes(typeof value)
  || typeof value === 'number' && Number.isFinite(value)
  || typeof value === 'object' && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype)
    && Object.values(value).every(jsonTool);

const requestMessages = messages => {
  if (!Array.isArray(messages)) throw hostError('MODEL_MESSAGE_INVALID', '须供应完整消息数组');
  return messages.map(value => {
    const content = value?.text ?? value?.content, calls = value?.tool_calls;
    if (!['system', 'user', 'assistant', 'tool'].includes(value?.role)
      || calls !== undefined && (value.role !== 'assistant' || !Array.isArray(calls) || calls.some(call => !functionCall(call)))
      || typeof content !== 'string' && !(value.role === 'user' && Array.isArray(content)) && !(value.role === 'assistant' && calls?.length && (content === null || content === undefined))
      || value.role === 'tool' && !textId(value.tool_call_id))
      throw hostError('MODEL_MESSAGE_INVALID', '须供应文本消息或完整助手工具调用，工具结果须含 tool_call_id');
    if (Array.isArray(content)) imageBlocksForApi(content, 'openai-completions');
    return modelMessageRow(value);
  });
};
const responsesInput = messages => messages.flatMap(value => {
  if (value.role === 'tool') return [{ type: 'function_call_output', call_id: value.tool_call_id, output: value.content }];
  if (value.tool_calls?.length) return [
    ...(value.content ? [{ role: value.role, content: value.content }] : []),
    ...value.tool_calls.map(call => ({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments })),
  ];
  return [{ ...value, content: imageBlocksForApi(value.content, 'openai-responses') }];
});

/** Protocol envelopes only; arguments remain an unmodified string for the runtime validator. */
const toolAccumulator = progress => {
  const rows = new Map();
  const fail = () => { throw hostError('MODEL_TOOL_CALL_INVALID', '模型工具调用缺少完整 index、ID、函数名称或参数，或调用身份冲突'); };
  const rowAt = index => {
    if (!Number.isSafeInteger(index) || index < 0) fail();
    if (!rows.has(index)) rows.set(index, { id: '', type: 'function', function: { name: '', arguments: '' } });
    return rows.get(index);
  };
  const append = (row, source) => {
    for (const field of ['id', 'name', 'arguments']) if (source[field] !== undefined) {
      if (typeof source[field] !== 'string') fail();
      if (field === 'id') row.id += source[field];
      else {
        row.function[field] += source[field];
        progress(source[field]);
      }
    }
  };
  const snapshot = (index, item) => {
    const row = rowAt(index);
    for (const [field, value] of Object.entries({ id: item.call_id, name: item.name, arguments: item.arguments })) {
      if (value === undefined) continue;
      const previous = field === 'id' ? row.id : row.function[field];
      if (typeof value !== 'string' || !value.startsWith(previous)) fail();
      if (field === 'id') row.id = value;
      else {
        row.function[field] = value;
        if (value.length > previous.length) progress(value.slice(previous.length));
      }
    }
    if (item.id !== undefined) row.itemId = item.id;
  };
  return {
    chat(deltas) {
      if (!Array.isArray(deltas)) fail();
      for (const delta of deltas) {
        const row = rowAt(delta?.index);
        if (delta.type !== undefined && delta.type !== 'function') fail();
        append(row, { id: delta.id, name: delta.function?.name, arguments: delta.function?.arguments });
      }
    },
    responses(chunk) {
      if (['response.output_item.added', 'response.output_item.done'].includes(chunk.type) && chunk.item?.type === 'function_call')
        snapshot(chunk.output_index, chunk.item);
      if (['response.function_call_arguments.delta', 'response.function_call_arguments.done'].includes(chunk.type)) {
        const index = chunk.output_index ?? [...rows].find(([, row]) => row.itemId === chunk.item_id)?.[0];
        const row = rowAt(index);
        if (chunk.type.endsWith('.delta')) append(row, { arguments: chunk.delta });
        else snapshot(index, { arguments: chunk.arguments });
      }
      if (chunk.type === 'response.completed' && Array.isArray(chunk.response?.output))
        chunk.response.output.forEach((item, index) => { if (item.type === 'function_call') snapshot(index, item); });
    },
    finish() {
      const values = [...rows].sort(([a], [b]) => a - b).map(([, row]) => ({ id: row.id, type: row.type, function: { ...row.function } }));
      if (values.some(value => !functionCall(value)) || new Set(values.map(value => value.id)).size !== values.length) fail();
      return values;
    },
  };
};

/** Current-run credentials only. No getter exposes the secret and no operation writes files. */
export function createMemoryCredentialReference(initial = {}) {
  const values = new Map(); let closed = false;
  const check = () => { if (closed) throw hostError('MODEL_CREDENTIALS_DISPOSED', '本次运行的凭据已清除'); };
  const set = (reference, value) => {
    check();
    if (typeof reference !== 'string' || !reference.trim()) throw new TypeError('凭据引用名不可为空。');
    values.set(reference, credentialDraft(value));
  };
  for (const [reference, value] of Object.entries(initial)) set(reference, value);
  return Object.freeze({ retention: 'process', set,
    describe(reference) { return { configured: !closed && values.has(reference) }; },
    clear(reference) { if (reference === undefined) values.clear(); else values.delete(reference); },
    dispose() { closed = true; values.clear(); },
    withAuthorizedRequest({ reference, init, api }, send) {
      check(); const value = values.get(reference);
      if (!value) throw hostError('MODEL_NOT_CONFIGURED', '请填写本次运行的凭据');
      const headers = new Headers(init.headers);
      if (api === 'anthropic') headers.set('x-api-key', value);
      else headers.set('authorization', `Bearer ${value}`);
      return send({ ...init, headers });
    },
  });
}

async function* readEvents(reader, signal) {
  const decoder = new TextDecoder(); let buffer = '', data = [];
  const line = value => {
    if (value.endsWith('\r')) value = value.slice(0, -1);
    if (!value) { const event = data.join('\n'); data = []; return event || null; }
    if (value.startsWith('data:')) data.push(value.slice(5).replace(/^ /, ''));
    return null;
  };
  while (true) {
    signal.throwIfAborted();
    const { value, done } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const event = line(buffer.slice(0, index)); buffer = buffer.slice(index + 1);
      if (event !== null) yield event;
    }
    if (done) {
      if (buffer) { const event = line(buffer); if (event !== null) yield event; }
      if (data.length) yield data.join('\n');
      return;
    }
  }
}

function normalizeModels(id, entries) {
  const models = entries.map(value => {
    if (typeof value === 'string') value = { id: value };
    fields(value, ['id', 'name', 'vision', 'contextWindow', 'max_output_tokens', 'reasoning'], 'MODEL_CONFIG_INVALID');
    if (typeof value.id !== 'string' || !value.id.trim() || value.name !== undefined && typeof value.name !== 'string')
      throw hostError('MODEL_CONFIG_INVALID', '模型 ID 与名称无效');
    if (value.vision !== undefined && typeof value.vision !== 'boolean')
      throw hostError('MODEL_CONFIG_INVALID', '模型识图标注须为布尔值');
    if (value.contextWindow !== undefined && (!Number.isSafeInteger(value.contextWindow) || value.contextWindow < 1))
      throw hostError('MODEL_CONFIG_INVALID', '模型上下文窗口须为正整数');
    if (value.max_output_tokens !== undefined && (!Number.isSafeInteger(value.max_output_tokens) || value.max_output_tokens < 1))
      throw hostError('MODEL_CONFIG_INVALID', '模型声明的输出上限须为正整数');
    if (value.reasoning !== undefined) {
      fields(value.reasoning, ['efforts'], 'MODEL_CONFIG_INVALID');
      if (!Array.isArray(value.reasoning.efforts)) throw hostError('MODEL_CONFIG_INVALID', '模型推理档位须为数组');
      for (const effort of value.reasoning.efforts) {
        fields(effort, ['id', 'name'], 'MODEL_CONFIG_INVALID');
        if (!textId(effort.id) || effort.name !== undefined && typeof effort.name !== 'string')
          throw hostError('MODEL_CONFIG_INVALID', '模型推理档位 ID 与名称无效');
      }
    }
    return Object.freeze({ provider: id, id: value.id, name: value.name ?? value.id, ...(value.vision === undefined ? {} : { inputModalities: value.vision ? ['text', 'image'] : ['text'] }),
      ...(value.vision === undefined ? {} : { vision: value.vision }),
      ...(value.reasoning === undefined ? {} : { reasoning: structuredClone(value.reasoning) }),
      ...(value.contextWindow === undefined ? {} : { contextWindow: value.contextWindow }),
      ...(value.max_output_tokens === undefined ? {} : { max_output_tokens: value.max_output_tokens }) });
  });
  if (new Set(models.map(model => model.id)).size !== models.length) throw hostError('MODEL_CONFIG_INVALID', '模型 ID 重复');
  return models;
}

// Provider responses are untrusted. Validate the filtered fields before either
// the legacy replacement or the multi-provider merge becomes durable.
export function parseModelDiscovery(provider, payload, current) {
  if (!Array.isArray(payload?.data) || payload.data.some(model => !textId(model?.id)))
    throw hostError('MODEL_DIRECTORY_INVALID', '供应商未返回有效 /models 列表；仍可手动添加模型');
  const found = new Map();
  try {
    for (const value of payload.data) {
      if (found.has(value.id)) continue;
      const name = value.name ?? value.display_name;
      const contextWindow = value.contextWindow ?? value.context_window;
      const reasoning = catalogModelReasoning(value);
      const modalities = value.inputModalities ?? value.input_modalities ?? value.modalities ?? value.architecture?.input_modalities;
      const vision = typeof value.vision === 'boolean' ? value.vision
        : Array.isArray(modalities) ? modalities.includes('image') : undefined;
      found.set(value.id, { id: value.id, ...(name === undefined ? {} : { name }),
        ...(vision === undefined ? {} : { vision }), ...(contextWindow === undefined ? {} : { contextWindow }),
        ...(reasoning === undefined ? {} : { reasoning }),
        ...(value.max_output_tokens === undefined ? {} : { max_output_tokens: value.max_output_tokens }) });
    }
    normalizeModels(provider, [...found.values()]);
  } catch (cause) {
    throw Object.assign(hostError('MODEL_DIRECTORY_INVALID', '模型目录包含无效的能力声明，未更改本机目录'), { cause });
  }
  const known = new Map(current.map(model => [model.id, model]));
  const additions = [];
  for (const [id, model] of found) {
    const prior = known.get(id);
    if (!prior) { additions.push(model); continue; }
    const missing = Object.entries(model).filter(([key]) => prior[key] === undefined);
    if (missing.length) additions.push({ id, ...Object.fromEntries(missing) });
  }
  return { models: [...found.values()], additions };
}

function addModels(row, entries) {
  const models = new Map(row.models.map(model => [model.id, model]));
  for (const [i, model] of normalizeModels(row.id, entries).entries()) {
    const prior = models.get(model.id);
    // A bare ID gets a display name during normalization. It is not a rename.
    models.set(model.id, prior ? Object.freeze({ ...prior, ...model, name: entries[i].name ?? prior.name }) : model);
  }
  row.models = [...models.values()];
}

/**
 * 模型配置沿用原凭据引用、main-model.json 与 model-slots.json。
 * dataRoot/rph-0.2/model-providers.json 只保存地址、协议、引用名及模型元数据。
 * settings.saveProvider({provider:{id,baseURL,api,credentialReference,models,name?},expectedRevision})
 * 新建或整体更新供应商；removeProvider / addModels / removeModels 同样使用目录 expectedRevision。
 * discover(providerId) 经凭据 owner 请求 /models 后合并目录；失败抛错，手动编辑仍可用。
 * readChannels()/saveChannel({channel,selection|null}) 沿用原槽位文件；createClient 的 request.channel
 * 选择该槽位，空覆盖沿用主模型。删除已被选择的模型前须显式切换或清除引用。
 * OpenAI Completions、Responses、Anthropic 从标准 image_url 消息块适配。
 * vision:false 明确拒绝图片；未标注能力的目录不推断支持状态。
 */
function normalizeProviders(providers) {
  if (Array.isArray(providers)) {
    const entries = providers.map(row => {
      fields(row, ['id', 'baseURL', 'protocol', 'models', 'name', 'credentialReference', 'reasoningParameter'], 'MODEL_CONFIG_INVALID');
      if (typeof row.id !== 'string' || !['openai', 'anthropic'].includes(row.protocol)) throw hostError('MODEL_CONFIG_INVALID', '须供应提供方 ID 与 openai 协议');
      return [row.id, { baseURL: row.baseURL, api: row.protocol === 'anthropic' ? 'anthropic' : 'openai-completions', models: row.models,
        credentialReference: row.credentialReference ?? row.id, ...(row.name === undefined ? {} : { name: row.name }),
        ...(row.reasoningParameter === undefined ? {} : { reasoningParameter: row.reasoningParameter }) }];
    });
    if (new Set(entries.map(([id]) => id)).size !== entries.length) throw hostError('MODEL_CONFIG_INVALID', '提供方 ID 重复');
    providers = Object.fromEntries(entries);
  }
  fields(providers, Object.keys(providers), 'MODEL_CONFIG_INVALID');
  return new Map(Object.entries(providers).map(([id, row]) => {
    if (!id.trim()) throw hostError('MODEL_CONFIG_INVALID', '提供方 ID 不可为空');
    fields(row, ['baseURL', 'api', 'credentialReference', 'models', 'name', 'reasoningParameter', 'revision'], 'MODEL_CONFIG_INVALID');
    const endpoint = new URL(row.baseURL);
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
      || !['openai-completions', 'openai-responses', 'anthropic'].includes(row.api)
      || row.reasoningParameter !== undefined && !['reasoning_effort', 'reasoning'].includes(row.reasoningParameter)
        && !(row.api === 'openai-completions' && row.reasoningParameter === 'thinking')
      || typeof row.credentialReference !== 'string' || !row.credentialReference.trim() || !Array.isArray(row.models))
      throw hostError('MODEL_CONFIG_INVALID', '须供应无凭据接口、OpenAI 兼容协议、引用与模型目录');
    const models = normalizeModels(id, row.models);
    if (row.revision !== undefined && (!Number.isSafeInteger(row.revision) || row.revision < 0))
      throw hostError('MODEL_CONFIG_INVALID', '供应商版本须为非负整数');
    return [id, { id, name: row.name ?? id, baseURL: endpoint.href.replace(/\/$/, ''), api: row.api, revision: row.revision ?? 0,
      reasoningParameter: row.api === 'openai-responses' ? 'reasoning' : row.reasoningParameter ?? 'reasoning_effort',
      reference: row.credentialReference, models }];
  }));
}

export function createModelPortsFromConfig({ dataRoot, providers = {}, credentialReference, onCall, observeProjection, readUsageContext, fetchImpl = fetch, fsOps } = {}) {
  if (onCall !== undefined && typeof onCall !== 'function') throw hostError('MODEL_USAGE_BINDING', '逐次模型计量须为函数');
  let directory = normalizeProviders(providers);
  if (credentialReference === undefined || credentialReference === null
    || typeof credentialReference?.describe !== 'function') {
    credentialReference = createMemoryCredentialReference(credentialReference ?? {});
  }
  const temporaryCredentials = credentialReference.retention === 'process' && typeof credentialReference.set === 'function';
  const serializeDirectory = map => Object.fromEntries([...map].map(([id, row]) => [id, {
    baseURL: row.baseURL, api: row.api, credentialReference: row.reference, name: row.name,
    revision: row.revision, reasoningParameter: row.reasoningParameter,
    models: row.models.map(({ provider, inputModalities, ...model }) => model),
  }]));
  const initialProviders = serializeDirectory(directory);
  const configFile = dataRoot ? createAtomicJsonFile({ file: join(resolve(dataRoot), 'rph-0.2', 'model-providers.json'), fsOps }) : null;
  let configRevision = 0;
  const parseConfig = value => {
    if (value === undefined) return { schema: 'rph-model-providers@0.2', revision: 0, providers: initialProviders };
    fields(value, ['schema', 'revision', 'providers'], 'MODEL_CONFIG_INVALID');
    if (value.schema !== 'rph-model-providers@0.2' || !Number.isSafeInteger(value.revision) || value.revision < 0)
      throw hostError('MODEL_CONFIG_INVALID', '供应商配置文件版本无效');
    normalizeProviders(value.providers); return value;
  };
  const adopt = value => { directory = normalizeProviders(value.providers); configRevision = value.revision; };
  let loading, storedConfig = false;
  const refresh = async (force = false) => {
    check();
    if (configFile && (force || !loading)) loading = configFile.read().then(value => {
      check(); adopt(parseConfig(value)); storedConfig = value !== undefined;
    });
    await loading; check();
  };
  const editConfig = async (expectedRevision, transform) => {
    check();
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw hostError('MODEL_SETTINGS_INPUT', '请提供目录原版本');
    const update = async current => {
      check(); const state = parseConfig(current);
      if (state.revision !== expectedRevision) throw hostError('MODEL_SETTINGS_STALE', '供应商目录已改变，请重新读取');
      const map = normalizeProviders(state.providers); await transform(map);
      const value = { ...state, revision: state.revision + 1, providers: serializeDirectory(map) };
      return { value, result: { ok: true, value: { revision: value.revision } } };
    };
    if (!configFile) throw hostError('MODEL_SETTINGS_STORAGE_REQUIRED', '保存供应商目录须提供 dataRoot');
    const result = await configFile.change(update); await refresh(true); return result;
  };
  let disposed = false, disposal;
  const active = new Set(), pending = new Set();
  const check = () => { if (disposed) throw hostError('MODEL_PROVIDER_DISPOSED', '模型供给已关闭'); };
  const configured = async row => {
    check();
    if (typeof credentialReference?.describe !== 'function' || typeof credentialReference?.withAuthorizedRequest !== 'function') return false;
    const result = await credentialReference.describe(row.reference);
    check(); return result?.configured === true;
  };
  const listProviders = async () => { await refresh(); return Promise.all([...directory.values()].map(async row => ({
    id: row.id, name: row.name, configured: await configured(row),
  }))); };
  const listModels = async provider => {
    await refresh();
    if (provider === undefined) return (await Promise.all([...directory.keys()].map(listModels))).flat();
    check(); const row = directory.get(provider);
    return row && await configured(row) ? structuredClone(row.models) : [];
  };
  const resolveModelInfo = async (provider, model) => {
    await refresh();
    if (model === undefined) {
      const matches = [...directory.values()].filter(row => row.models.some(value => value.id === provider));
      if (matches.length !== 1) throw hostError('MODEL_ID_AMBIGUOUS', '模型 ID 不存在或属于多个提供方，请指定 provider/model');
      model = provider; provider = matches[0].id;
    }
    const row = directory.get(provider), info = row?.models.find(item => item.id === model);
    if (!info || !await configured(row)) throw hostError('MODEL_NOT_CONFIGURED', '尚未配置所选模型的凭据引用');
    return structuredClone(info);
  };
  const assertModelSelection = async selection => {
    await refresh(); const row = directory.get(selection?.provider);
    return Boolean(row && row.models.some(model => model.id === selection?.model)
      && selection.reasoningEffort === undefined && await configured(row));
  };
  let memorySelection, memoryRevision = 0;
  const memoryView = () => ({ ok: true, value: { selection: memorySelection && structuredClone(memorySelection), revision: memoryRevision } });
  const main = dataRoot ? createFileModelDefault({ file: join(resolve(dataRoot), 'rph-0.2', 'main-model.json'),
    assertAccess: check, assertModelSelection }) : {
    async readMain() { check(); return memorySelection && structuredClone(memorySelection); },
    async readDefault() { check(); return memoryView(); },
    async saveDefault({ selection, expectedRevision }) {
      if (!await assertModelSelection(selection)) throw hostError('MODEL_NOT_CONFIGURED', '尚未配置所选模型');
      if (expectedRevision !== memoryRevision) throw hostError('MODEL_DEFAULT_STALE', '默认选择已改变');
      memorySelection = structuredClone(selection); memoryRevision++; return memoryView();
    },
  };

  const channels = dataRoot ? createModelSlotConfigurationHost({
    file: join(resolve(dataRoot), 'rph-0.2', 'model-slots.json'), assertAccess: check, readMain: () => main.readMain(), fsOps,
  }) : null;
  const readChannels = async () => {
    check();
    if (channels) return channels.read();
    // Without dataRoot the caller can still build a client with an explicit selection;
    // report an empty override set rather than failing an unrelated channel read.
    return { overrides: {} };
  };
  const saveChannel = async input => {
    fields(input, ['channel', 'selection'], 'MODEL_SLOT_INPUT');
    if (!channels) throw hostError('MODEL_SETTINGS_STORAGE_REQUIRED', '保存通道配置须提供 dataRoot');
    const before = await readChannels();
    if (input.selection !== null && !await assertModelSelection(input.selection))
      throw hostError('MODEL_NOT_CONFIGURED', '通道模型不在已配置目录中');
    return channels.saveOverrides({ ...before.overrides, [input.channel]: input.selection });
  };
  const ensureNotSelected = async predicate => {
    const selections = [await main.readMain()];
    if (channels) selections.push(...Object.values((await channels.read()).overrides).filter(Boolean)
      .map(value => ({ ...value, provider: value.provider ?? selections[0]?.provider })));
    if (selections.some(value => value && predicate(value)))
      throw hostError('MODEL_SELECTION_IN_USE', '请先切换或清除引用此模型的主模型及通道选择');
  };
  const readDefault = () => main.readDefault();
  const saveDefault = input => {
    check(); const task = (async () => {
      if (typeof input === 'string') {
        const info = await resolveModelInfo(input), before = await main.readDefault();
        input = { selection: { provider: info.provider, model: info.id }, expectedRevision: before.value.revision };
      }
      return main.saveDefault(input);
    })(); pending.add(task);
    void task.then(() => pending.delete(task), () => pending.delete(task)); return task;
  };
  const createClient = selection => {
    const fixed = selection === undefined ? undefined : structuredClone(selection);
    const streamImplementation = async function* ({ messages, maxTokens, reasoningEffort, temperature, generation, stop, signal, tools, tool_choice, toolChoice, response_format, responseFormat, text, usageContext, callContext, channel, validateToolArguments, onModelProgress, expectedProviderRevision, assertMemoryAccess } = {}, resource) {
      check(); signal?.throwIfAborted();
      const context = callContext === undefined ? undefined : projectModelCallContext(callContext);
      usageContext ??= await readUsageContext?.();
      if (context) context.httpRetryCount ??= 0;
      const emptyLegacyTools = tools && !Array.isArray(tools) && Object.getPrototypeOf(tools) === Object.prototype && Object.keys(tools).length === 0;
      if (tools !== undefined && !emptyLegacyTools && (!Array.isArray(tools) || !jsonTool(tools)))
        throw hostError('MODEL_TOOLS_INVALID', '请供应当前协议的标准 JSON tools 数组，不要传执行函数或 handler 对象');
      const hasTools = Array.isArray(tools) && tools.length > 0;
      const rawResponseFormat = response_format ?? responseFormat;
      const effectiveResponseFormat = hasTools ? undefined
        : rawResponseFormat === 'json_object' ? { type: 'json_object' }
        : rawResponseFormat === null ? undefined : rawResponseFormat;
      const rawToolChoice = tool_choice ?? toolChoice;
      if (maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens < 1))
        throw hostError('MODEL_OUTPUT_CAP_INVALID', '输出上限须为正整数');
      const topP = generation?.topP;
      if (topP !== undefined && (!Number.isFinite(topP) || topP < 0 || topP > 1))
        throw hostError('MODEL_CONTROL_INVALID', '请在预设中将 Top-P 设为 0 到 1 之间的数字，或清空该项');
      const rows = requestMessages(messages);
      const selected = fixed ?? (channel === undefined ? await main.readMain()
        : resolveModelSlot({ main: await main.readMain(), overrides: (await readChannels()).overrides }, channel).route);
      if (!await assertModelSelection(selected)) throw hostError('MODEL_NOT_CONFIGURED', '请保存已有凭据引用的可用模型');
      check(); const row = directory.get(selected.provider), info = row.models.find(model => model.id === selected.model);
      if (expectedProviderRevision !== undefined && row.revision !== expectedProviderRevision)
        throw hostError('MODEL_SETTINGS_STALE', '所选提供方配置已变化，请重新确认');
      if (row.reasoningParameter === 'thinking' && reasoningEffort !== undefined && reasoningEffort !== 'off')
        throw hostError('MODEL_REASONING_UNSUPPORTED', '当前 thinking 实验通道只支持明确关闭思考，其他档位请用原协议');
      assertVisionSupport(info, rows.some(value => Array.isArray(value.content) && value.content.some(block => block.type === 'image_url')));
      const normalizedTools = modelToolsForApi(tools, row.api);
      const normalizedToolChoice = !hasTools || rawToolChoice === undefined ? undefined
        : row.api === 'openai-responses' && rawToolChoice?.type === 'function' && rawToolChoice.function && typeof rawToolChoice.function === 'object'
          ? { type: 'function', name: rawToolChoice.function.name }
          : rawToolChoice;
      const inputTokens = info.contextWindow === undefined ? null : estimateModelInput(rows, normalizedTools);
      maxTokens = modelOutputLimit(info, inputTokens, maxTokens);
      if (info.max_output_tokens === undefined)
        console.warn(`MODEL_OUTPUT_CAP_UNKNOWN: ${selected.provider}/${selected.model} 输出上限未知，按请求值 ${maxTokens} 发送`);
      const controller = new AbortController();
      const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      resource.controller = controller; active.add(resource);
      const common = { model: selected.model, stream: true, ...(temperature === undefined ? {} : { temperature }),
        ...(topP === undefined ? {} : { top_p: topP }),
        ...(reasoningEffort === undefined ? {} : row.reasoningParameter === 'thinking' ? { thinking: { type: 'disabled' } } : row.reasoningParameter === 'reasoning'
          ? { reasoning: { effort: reasoningEffort } } : { reasoning_effort: reasoningEffort }),
        ...(normalizedTools === undefined ? {} : { tools: normalizedTools }),
        ...(normalizedToolChoice === undefined ? {} : { tool_choice: normalizedToolChoice }) };
      if (stop !== undefined && row.api === 'openai-responses') {
        active.delete(resource); throw hostError('MODEL_CONTROL_UNSUPPORTED', 'Responses 协议未开放 stop 参数');
      }
      const responsesText = text !== undefined ? text
        : effectiveResponseFormat?.type === 'json_object' ? { format: { type: 'json_object' } } : undefined;
      let body = row.api === 'openai-responses' ? { ...common, input: responsesInput(rows), max_output_tokens: maxTokens,
        ...(responsesText === undefined ? {} : { text: responsesText }) }
        : { ...common, messages: rows, max_tokens: maxTokens, stream_options: { include_usage: true }, ...(stop === undefined ? {} : { stop }),
          ...(effectiveResponseFormat === undefined ? {} : { response_format: effectiveResponseFormat }) };
      if (row.api === 'anthropic') {
        if (hasTools || rows.some(value => value.role === 'tool' || value.tool_calls?.length) || reasoningEffort !== undefined
          || effectiveResponseFormat !== undefined || text !== undefined) {
          active.delete(resource); throw hostError('MODEL_CONTROL_UNSUPPORTED', '此 Anthropic 接口尚未开放工具、推理及结构化输出参数');
        }
        body = { model: selected.model, stream: true, max_tokens: maxTokens,
          ...(temperature === undefined ? {} : { temperature }), ...(stop === undefined ? {} : { stop_sequences: stop }),
          ...(rows.some(value => value.role === 'system') ? { system: rows.filter(value => value.role === 'system').map(value => value.content).join('\n') } : {}),
          messages: rows.filter(value => value.role !== 'system').map(value => ({ role: value.role, content: imageBlocksForApi(value.content, 'anthropic') })) };
      }
      const url = row.baseURL + (row.api === 'openai-responses' ? '/responses' : row.api === 'anthropic' ? '/messages' : '/chat/completions');
      let sent = false, recorded = false, completed = false, finish, lastUsage = null, retryAfter, original;
      let emittedResponsesText = false, hasText = false, hasToolDelta = false;
      let firstTextMs = null, firstReasoningMs = null;
      let responseHeadersMs = null, firstEventMs = null, emptyShape;
      let messageContent = false, otherDelta = false, refusal = false, whitespace = false;
      let startedAt, started, callId;
      // One event can contain several deltas. The observer never receives their contents.
      let notified = false;
      const progress = delta => {
        if (!onModelProgress || notified || !textId(delta)) return;
        requestSignal.throwIfAborted();
        notified = true;
        onModelProgress();
        requestSignal.throwIfAborted();
      };
      const observeText = value => {
        progress(value);
        if (value) resource.ttftMs ??= performance.now() - started;
        if (value?.trim()) { hasText = true; firstTextMs ??= performance.now() - started; }
        return { type: 'text-delta', text: value };
      };
      const projectUsage = () => projectOpenAiUsage(lastUsage, row.api);
      const measurements = () => ({ usage: projectUsage(),
        finishReason: textId(finish) ? finish : null, ttftMs: resource.ttftMs ?? null });
      const completeCall = async (state, error) => {
        if (!sent || !onCall || recorded) return;
        recorded = true;
        try {
          const measured = measurements();
          const code = textId(error?.code) ? error.code : error?.name;
          const publicCode = error?.upstream && !['server_error', 'rate_limit', 'bad_request', 'MODEL_UPSTREAM_FAILED',
            'MODEL_CONTENT_FILTERED', 'MODEL_REASONING_UNSUPPORTED'].includes(code) ? 'MODEL_UPSTREAM_FAILED' : code;
          await onCall({ callId, provider: selected.provider, model: selected.model, api: row.api,
            ...(usageContext === undefined ? {} : { usageContext }), ...(context === undefined ? {} : { callContext: context }),
            startedAt, elapsedMs: performance.now() - started, ...measured, state, responseHeadersMs, firstEventMs, firstTextMs, firstReasoningMs,
            ...(emptyShape && { emptyShape }),
            usageSource: lastUsage == null ? 'unreported' : 'provider',
            usageIncomplete: measured.usage.inputTokens == null || measured.usage.outputTokens == null,
            finishReason: ['stop', 'length', 'tool_calls', 'content_filter', 'error', 'max_output_tokens', 'max_tokens'].includes(finish) ? finish : null,
            ...(error ? { error: { code: textId(publicCode) ? publicCode : 'MODEL_REQUEST_FAILED',
              message: '模型调用失败；原错误由caller保留' } } : {}) });
        } catch (recordError) {
          // 物理调用已发生，保存失败不能让上层再发一次。
          if (error) original = withModelFailureDetails(error, { usageRecordError: recordError, retryable: false });
          else throw withModelFailureDetails(recordError, { retryable: false });
        }
      };
      const calls = toolAccumulator(progress);
      try {
        const payload = JSON.stringify(withProviderCache(body, { api: row.api, baseURL: row.baseURL, rows,
          card: usageContext?.card, role: context?.role }));
        const response = await credentialReference.withAuthorizedRequest({ reference: row.reference, url, api: row.api,
          init: { method: 'POST', headers: { 'content-type': 'application/json', ...(row.api === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {}) }, body: payload, signal: requestSignal } },
        async authorized => {
          check(); requestSignal.throwIfAborted();
          if (sent) throw hostError('MODEL_REQUEST_ALREADY_SENT', '同一模型请求不能再次发送');
          const init = { ...authorizedRequestForApi(authorized, row.api), method: 'POST', body: payload, signal: requestSignal, redirect: 'error' };
          checkPlayDispatch({ dataRoot, context, assertMemoryAccess });
          resource.startedAt = startedAt = new Date().toISOString();
          callId = randomUUID();
          // 只有启用记录的观察者才解码独立副本；不接触鉴权头，也不能修改已序列化的请求。
          observeProjection?.({ get body() { return JSON.parse(payload); }, api: row.api, provider: selected.provider,
            usageContext, startedAt, callId, callContext: context && { ...context } });
          started = performance.now(); sent = true;
          markModelInvocation();
          const received = await fetchImpl(url, init);
          responseHeadersMs = performance.now() - started;
          return received;
        });
        if (!sent) throw hostError('MODEL_NOT_CONFIGURED', '凭据引用未授权模型请求');
        if (!response.ok) {
          throw await modelHttpFailure(response, Object.assign(hostError('MODEL_HTTP_FAILED', `模型请求失败：HTTP ${response.status}`), { status: response.status }),
            (usage, reason) => { lastUsage = usage; finish = reason; });
        }
        retryAfter = modelRetryDelay(response.headers);
        if (!response.body) throw hostError('MODEL_STREAM_INVALID', '模型未返回响应流');
        resource.reader = response.body.getReader();
        for await (const event of readEvents(resource.reader, requestSignal)) {
          notified = false;
          if (event.trim()) firstEventMs ??= performance.now() - started;
          check();
          if (event === '[DONE]') break;
          let chunk;
          try { chunk = JSON.parse(event); } catch (cause) { throw Object.assign(hostError('MODEL_STREAM_INVALID', '模型流不是有效 JSON'), { cause }); }
          const reported = chunk.response?.usage ?? chunk.usage;
          if (row.api !== 'anthropic' && reported) lastUsage = mergeUsage(lastUsage, reported);
          if (chunk.choices?.[0]?.finish_reason) finish = chunk.choices[0].finish_reason;
          if (chunk.response?.incomplete_details?.reason) finish = chunk.response.incomplete_details.reason;
          if (chunk.error) throw protocolError(chunk.error, 'MODEL_UPSTREAM_FAILED');
          if (row.api === 'anthropic') {
            if (chunk.type === 'content_block_delta' && chunk.delta?.type === 'text_delta') {
              yield observeText(chunk.delta.text);
            }
            if (chunk.type === 'content_block_delta' && chunk.delta?.type === 'thinking_delta' && chunk.delta.thinking) {
              progress(chunk.delta.thinking);
              firstReasoningMs ??= performance.now() - started;
            }
            if (chunk.type === 'message_start' && chunk.message?.usage) lastUsage = chunk.message.usage;
            if (chunk.type === 'message_delta') {
              if (chunk.usage) lastUsage = mergeUsage(lastUsage, chunk.usage);
              if (chunk.delta?.stop_reason) finish = chunk.delta.stop_reason;
            }
            if (chunk.type === 'message_stop') {
              if (['end_turn', 'stop_sequence'].includes(finish)) finish = 'stop';
              if (lastUsage) yield { type: 'usage', usage: projectUsage() };
            }
          } else if (row.api === 'openai-responses') {
            calls.responses(chunk);
            if (['response.reasoning_summary_text.delta', 'response.reasoning_text.delta'].includes(chunk.type) && chunk.delta) {
              progress(chunk.delta);
              firstReasoningMs ??= performance.now() - started;
            }
            if (chunk.item?.type === 'function_call' || chunk.type === 'response.function_call_arguments.delta') {
              hasToolDelta = true;
              resource.ttftMs ??= performance.now() - started;
            }
            if (chunk.type === 'response.output_text.delta') {
              if (chunk.delta) emittedResponsesText = true;
              yield observeText(chunk.delta);
            }
            if (chunk.type === 'response.failed' || chunk.type === 'error') throw protocolError(chunk.response?.error ?? chunk, 'MODEL_UPSTREAM_FAILED');
            if (chunk.type === 'response.incomplete') {
              const reason = chunk.response?.incomplete_details?.reason;
              if (reason === 'max_output_tokens' || (emittedResponsesText && !isModelContentFiltered(chunk.response))) {
                finish = 'length';
                if (chunk.response?.usage) yield { type: 'usage', usage: projectOpenAiUsage(lastUsage) };
              } else {
                throw protocolError(chunk.response?.incomplete_details, 'MODEL_OUTPUT_INCOMPLETE');
              }
            }
            if (chunk.type === 'response.completed') {
              if (chunk.response?.status !== 'completed') throw hostError('MODEL_OUTPUT_INCOMPLETE', '模型未返回 completed 终态');
              finish = 'stop';
              if (!emittedResponsesText) {
                const fallbackParts = [];
                if (Array.isArray(chunk.response?.output)) {
                  for (const item of chunk.response.output) {
                    if (item?.type === 'message' && Array.isArray(item.content)) {
                      for (const part of item.content) {
                        if ((part?.type === 'output_text' || part?.type === 'text') && typeof part.text === 'string' && part.text) {
                          fallbackParts.push(part.text);
                        }
                      }
                    }
                  }
                }
                const fallbackText = fallbackParts.join('') || (typeof chunk.response?.output_text === 'string' ? chunk.response.output_text : '');
                if (fallbackText) {
                  emittedResponsesText = true;
                  yield observeText(fallbackText);
                }
              }
              if (chunk.response.usage) yield { type: 'usage', usage: projectOpenAiUsage(lastUsage) };
            }
          } else {
            const choice = chunk.choices?.[0];
            const content = choice?.delta?.content;
            messageContent ||= Boolean(choice?.message?.content?.length);
            otherDelta ||= content != null && typeof content !== 'string';
            refusal ||= Boolean(choice?.delta?.refusal || choice?.message?.refusal);
            whitespace ||= typeof content === 'string' && content.length > 0 && !content.trim();
            if (choice?.delta?.tool_calls !== undefined) {
              calls.chat(choice.delta.tool_calls);
              if (choice.delta.tool_calls.length) {
                hasToolDelta = true;
                resource.ttftMs ??= performance.now() - started;
              }
            }
            const reasoningDelta = typeof choice?.delta?.reasoning_content === 'string'
              ? choice.delta.reasoning_content
              : (typeof choice?.delta?.reasoning === 'string' ? choice.delta.reasoning : '');
            if (reasoningDelta) {
              progress(reasoningDelta);
              resource.ttftMs ??= performance.now() - started;
              firstReasoningMs ??= performance.now() - started;
              yield { type: 'reasoning-delta', text: reasoningDelta };
            }
            if (typeof choice?.delta?.content === 'string') yield observeText(choice.delta.content);
            if (chunk.usage) yield { type: 'usage', usage: projectOpenAiUsage(lastUsage) };
          }
        }
        requestSignal.throwIfAborted();
        if (isModelContentFiltered({ finish_reason: finish })) throw normalizeModelFailure(hostError('content_filter', ''));
        if (!['stop', 'tool_calls', 'length'].includes(finish)) throw hostError(finish ? 'MODEL_OUTPUT_INCOMPLETE' : 'MODEL_STREAM_NO_FINISH', '模型未返回正常结束终态');
        const completedCalls = calls.finish();
        if (finish === 'length' && completedCalls.length) throw hostError('MODEL_OUTPUT_INCOMPLETE', '工具调用因输出上限截断，不能执行');
        if (finish === 'tool_calls' && !completedCalls.length) throw hostError('MODEL_TOOL_CALL_INVALID', 'tool_calls 终态没有完整工具调用');
        if (row.api === 'openai-responses' && completedCalls.length) {
          finish = 'tool_calls';
          resource.ttftMs ??= performance.now() - started;
        }
        if (!hasText && !completedCalls.length) {
          if (row.api === 'openai-completions') {
            emptyShape = messageContent ? 'message-content' : otherDelta ? 'non-string-delta' : refusal ? 'refusal'
              : firstReasoningMs !== null ? 'reasoning-only' : whitespace ? 'whitespace' : 'no-content';
          }
          throw hostError('MODEL_EMPTY_RESPONSE', '模型正常结束但未返回正文或工具调用');
        }
        // No tool has been published yet. Prior text forbids replay, not validation.
        // Handler-owned mixed replies are validated together by the receipt loop.
        if (hasTools && (validateToolArguments === true || validateToolArguments === 'tool-only' && !hasText)) {
          for (const call of completedCalls) {
            try {
              const args = JSON.parse(call.function.arguments);
              if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new TypeError('工具参数须为对象');
            }
            catch (cause) {
              hasToolDelta = false;
              throw Object.assign(hostError('INVALID_TOOL_ARGUMENTS', '模型返回的工具参数不是完整 JSON 对象，本批工具均未执行'), { cause });
            }
          }
        }
        await completeCall('completed');
        completed = true;
        for (const toolCall of completedCalls) yield { type: 'tool-call', toolCall };
        yield { type: 'finish', reason: { kind: finish } };
      } catch (error) {
        original = Object.isExtensible(error) || lastUsage || finish || resource.ttftMs != null || retryAfter != null
          ? withModelFailureDetails(error, { ...measurements(), ...retryAfter,
            ...(hasText || hasToolDelta ? { outputStarted: true } : {}) }) : error;
        await completeCall(requestSignal.aborted || error?.name === 'AbortError' ? 'cancelled' : 'failed', original);
        throw original;
      } finally {
        try {
          if (resource.reader) {
            try { await resource.reader.cancel(); }
            finally { resource.reader.releaseLock(); }
          }
        } catch (cleanupError) {
          // 已收到确切终态，关闭流的故障不能丢弃工具结果或触发重发。
          if (completed) console.warn('MODEL_STREAM_CLEANUP_FAILED', { name: cleanupError?.name, code: cleanupError?.code });
          else if (!original) throw withModelFailureDetails(cleanupError, { ...measurements(), retryable: false });
          else if (Object.isExtensible(original) && cleanupError !== original) original.cleanupError = cleanupError;
        } finally {
          controller.abort(); active.delete(resource);
          // 消费方在流中途 return() 会跳过 catch。
          if (sent && !recorded) await completeCall('cancelled');
        }
      }
    };
    const stream = input => {
      const resource = { controller: null, reader: null, iterator: null };
      resource.iterator = streamImplementation(input, resource);
      return resource.iterator;
    };
    return Object.freeze({ stream, async complete(input) {
      const resource = {};
      const iterator = streamImplementation(input, resource);
      resource.iterator = iterator;
      const started = performance.now(); let text = '', usage, finishReason;
      const tool_calls = [];
      try {
        for await (const chunk of iterator) {
          if (chunk.type === 'text-delta') {
            text += chunk.text;
            input.onTextProgress?.(text);
          }
          if (chunk.type === 'usage') usage = chunk.usage;
          if (chunk.type === 'tool-call') tool_calls.push(chunk.toolCall);
          if (chunk.type === 'finish') finishReason = chunk.reason.kind;
        }
      } catch (error) { if (text.trim() && Object.isExtensible(error)) error.partialText = text; throw error; }
      return { text, finishReason, usage: usage ?? null, elapsedMs: performance.now() - started,
        ttftMs: resource.ttftMs ?? null, startedAt: resource.startedAt ?? null,
        usageRecorded: typeof onCall === 'function',
        ...(tool_calls.length ? { tool_calls } : {}) };
    } });
  };
  const settings = Object.freeze({
    async read() { await refresh(storedConfig); const rows = await listProviders(); return { ok: true, value: { revision: configRevision, providers: rows.map(value => {
      const row = directory.get(value.id); return { id: value.id, title: value.name, active: value.configured,
        endpoint: row.baseURL, models: row.models.map(model => model.id), modelDetails: structuredClone(row.models),
        protocol: row.api, credentialReference: row.reference,
        configurationStatus: configFile || temporaryCredentials ? 'addressed' : 'read-only', keyState: value.configured ? 'configured' : 'unconfigured', revision: row.revision,
        ...(temporaryCredentials ? { credentialRetention: 'process' } : {}),
        endpointWritable: Boolean(configFile) || temporaryCredentials, keyWritable: temporaryCredentials, discoverable: true, setupAvailable: false };
    }) } }; },
    async saveProvider(input) {
      fields(input, ['provider', 'expectedRevision'], 'MODEL_SETTINGS_INPUT');
      const { id, ...config } = input.provider ?? {};
      if (!textId(id)) throw hostError('MODEL_PROVIDER_INVALID', '请提供供应商 ID');
      const validated = normalizeProviders({ [id]: config }).get(id);
      return editConfig(input.expectedRevision, async map => {
        const previous = map.get(id);
        if (previous) await ensureNotSelected(selection => selection.provider === id && !validated.models.some(model => model.id === selection.model));
        validated.revision = previous ? previous.revision + 1 : 0; map.set(id, validated);
      });
    },
    async renameProvider(input) {
      fields(input, ['providerId', 'name', 'expectedRevision'], 'MODEL_SETTINGS_INPUT');
      if (!textId(input.name)) throw hostError('MODEL_SETTINGS_INPUT', '请提供供应商名称');
      const { providerId, expectedRevision } = input, name = input.name.trim();
      // A no-op must also respect the directory revision, without creating a
      // directory file for an unchanged legacy provider. Writes recheck under CAS.
      await refresh(true);
      if (configFile && configRevision === expectedRevision && directory.get(providerId)?.name === name)
        return { ok: true, value: { revision: configRevision } };
      return editConfig(expectedRevision, map => {
        const row = map.get(providerId);
        if (!row) throw hostError('MODEL_PROVIDER_INVALID', '供应商不存在');
        row.name = name;
        row.revision++;
      });
    },
    async removeProvider(input) {
      fields(input, ['providerId', 'expectedRevision'], 'MODEL_SETTINGS_INPUT');
      return editConfig(input.expectedRevision, async map => {
        if (!map.has(input.providerId)) throw hostError('MODEL_PROVIDER_INVALID', '供应商不存在');
        await ensureNotSelected(selection => selection.provider === input.providerId); map.delete(input.providerId);
      });
    },
    async addModels(input) {
      fields(input, ['providerId', 'models', 'expectedRevision'], 'MODEL_SETTINGS_INPUT');
      if (!Array.isArray(input.models) || !input.models.length) throw hostError('MODEL_CONFIG_INVALID', '请提供非空模型数组');
      return editConfig(input.expectedRevision, map => {
        const row = map.get(input.providerId); if (!row) throw hostError('MODEL_PROVIDER_INVALID', '供应商不存在');
        addModels(row, input.models);
        row.revision++;
      });
    },
    async removeModels(input) {
      fields(input, ['providerId', 'modelIds', 'expectedRevision'], 'MODEL_SETTINGS_INPUT');
      if (!Array.isArray(input.modelIds) || !input.modelIds.length || input.modelIds.some(id => !textId(id))
        || new Set(input.modelIds).size !== input.modelIds.length) throw hostError('MODEL_CONFIG_INVALID', '请提供不重复的模型 ID 数组');
      return editConfig(input.expectedRevision, async map => {
        const row = map.get(input.providerId); if (!row) throw hostError('MODEL_PROVIDER_INVALID', '供应商不存在');
        if (input.modelIds.some(id => !row.models.some(model => model.id === id))) throw hostError('MODEL_NOT_FOUND', '待删除模型不存在');
        await ensureNotSelected(selection => selection.provider === row.id && input.modelIds.includes(selection.model));
        row.models = row.models.filter(model => !input.modelIds.includes(model.id)); row.revision++;
      });
    },
    async discover(providerId) {
      await refresh(); const row = directory.get(providerId);
      if (!row) throw hostError('MODEL_PROVIDER_INVALID', '供应商不存在');
      if (!await configured(row)) throw hostError('MODEL_NOT_CONFIGURED', '请先配置此供应商的凭据引用；也可手动添加模型');
      const revision = configRevision, url = row.baseURL + '/models';
      let response, payload, sent = false;
      try {
        response = await credentialReference.withAuthorizedRequest({ reference: row.reference, url, api: row.api,
          init: { method: 'GET', headers: { ...(row.api === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {}) } } }, init => {
          check();
          if (sent) throw hostError('MODEL_REQUEST_ALREADY_SENT', '同一模型目录请求不能再次发送');
          sent = true; return fetchImpl(url, { ...authorizedRequestForApi(init, row.api), method: 'GET', redirect: 'error' });
        });
        if (!sent) throw hostError('MODEL_NOT_CONFIGURED', '凭据引用未授权模型目录请求');
      } catch (cause) {
        throw Object.assign(hostError('MODEL_DISCOVERY_FAILED', '拉取模型列表失败，请检查连接和凭据引用；仍可手动添加模型'), { cause });
      }
      if (!response.ok) throw Object.assign(hostError('MODEL_DISCOVERY_HTTP_FAILED',
        `拉取模型列表失败：HTTP ${response.status}；仍可手动添加模型`), { status: response.status });
      try { payload = await response.json(); }
      catch (cause) { throw Object.assign(hostError('MODEL_DIRECTORY_INVALID', '供应商模型列表不是有效 JSON；仍可手动添加模型'), { cause }); }
      const { models, additions } = parseModelDiscovery(providerId, payload, row.models);
      if (additions.length) {
        if (configFile) await this.addModels({ providerId, models: additions, expectedRevision: revision });
        else { addModels(row, additions); row.revision++; }
      }
      return { ok: true, value: { providerId, models: models.map(model => model.id), revision: configRevision } };
    },
    async diagnoseSaved(providerId) {
      const id = typeof providerId === 'string' ? providerId : providerId?.providerId;
      await refresh();
      const row = typeof id === 'string' ? directory.get(id) : undefined;
      if (!row) return { ok: false, providerId: String(id ?? ''), status: 404, latencyMs: 0, message: '供应商不存在' };
      if (!await configured(row)) return { ok: false, providerId: row.id, status: 0, latencyMs: 0, message: '请先配置此供应商的凭据引用' };
      const url = row.baseURL + '/models';
      const started = performance.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('连通检查超时')), 10_000);
      try {
        let sent = false;
        const response = await credentialReference.withAuthorizedRequest({ reference: row.reference, url, api: row.api,
          init: { method: 'GET', signal: controller.signal, headers: { ...(row.api === 'anthropic' ? { 'anthropic-version': '2023-06-01' } : {}) } } }, init => {
          check();
          if (sent) throw hostError('MODEL_REQUEST_ALREADY_SENT', '同一诊断请求不能再次发送');
          sent = true;
          return fetchImpl(url, { ...authorizedRequestForApi(init, row.api), method: 'GET', signal: controller.signal, redirect: 'error' });
        });
        const latencyMs = Math.round(performance.now() - started);
        if (!response.ok) {
          await response.body?.cancel?.();
          return { ok: false, providerId: row.id, status: response.status, latencyMs, message: `连通检查失败：HTTP ${response.status}` };
        }
        let modelCount;
        try {
          const payload = await response.json();
          if (Array.isArray(payload?.data)) modelCount = payload.data.length;
        } catch {}
        return { ok: true, providerId: row.id, status: response.status, latencyMs,
          message: `连接正常（HTTP ${response.status}，${latencyMs}ms）`,
          value: { providerId: row.id, status: response.status, latencyMs, elapsedMs: latencyMs, ...(modelCount === undefined ? {} : { modelCount }) } };
      } catch (error) {
        const latencyMs = Math.round(performance.now() - started);
        return { ok: false, providerId: row.id, status: 0, latencyMs,
          message: error?.message ? `连通检查失败：${error.message}` : '连通检查失败，请核对接口地址与网络' };
      } finally {
        clearTimeout(timer);
      }
    },
    validate({ endpoint, key } = {}) { if (endpoint !== undefined) modelEndpoint(endpoint); if (key) credentialDraft(key); },
    async saveEndpoint(provider, revision, value) {
      await refresh(); const row = directory.get(provider);
      if (!row) throw hostError('MODEL_PROVIDER_INVALID', '提供方不存在');
      if (!configFile && !temporaryCredentials) throw hostError('MODEL_SETTINGS_READ_ONLY', '此显式凭据来源的接口只读');
      const endpoint = modelEndpoint(value);
      if (revision !== row.revision) throw hostError('MODEL_SETTINGS_STALE', '接口配置已改变，请重新读取设置。');
      if (configFile) return editConfig(configRevision, map => {
        const current = map.get(provider);
        if (current.revision !== revision) throw hostError('MODEL_SETTINGS_STALE', '接口配置已改变，请重新读取设置。');
        current.baseURL = endpoint; current.revision++;
      });
      row.baseURL = endpoint; row.revision++;
      return { ok: true };
    },
    async replaceKey(provider, value) {
      await refresh(); const row = directory.get(provider);
      if (!row) throw hostError('MODEL_PROVIDER_INVALID', '提供方不存在');
      if (!temporaryCredentials) throw hostError('MODEL_CREDENTIAL_READ_ONLY', '此显式凭据来源只读');
      if (value === '') {
        if (typeof credentialReference.clear !== 'function') throw hostError('MODEL_CREDENTIAL_READ_ONLY', '此凭据来源未提供清除能力');
        credentialReference.clear(row.reference);
      } else credentialReference.set(row.reference, value);
      return { ok: true, value: { credentialRetention: 'process' } };
    },
    hasCatalog: () => true,
    async readCatalog() {
      const rows = await listProviders(), groups = [];
      for (const row of rows) if (row.configured) groups.push({ id: row.id, name: row.name, models: await listModels(row.id) });
      return { ok: true, value: { groups, routableProviders: groups.map(row => row.id),
        defaultRoute: await main.readMain() ?? null, failures: [] } };
    },
  });
  const transport = Object.freeze({ async open() { check(); return { id: randomUUID() }; }, async close() {},
    [tracksPhysicalCall]: true, [Symbol.for('rph.jsonToolsOnlyTransport')]: true,
    async run(input) {
      // ST bypasses the agent tool loop. Tag its single writer at the physical boundary only.
      if (input.contextInsight?.scene === 'st' && !input.callContext) input = { ...input,
        callContext: { scene: 'st', role: 'writer', phase: 'writer', toolRound: 0, requestId: randomUUID() } };
      const retry = input?.llmRetry;
      const execute = httpRetryCount => createClient(input.modelSelection).complete(retry && input.callContext
        ? { ...input, callContext: { ...input.callContext, httpRetryCount } } : input);
      const result = retry ? await runWithLlmRetry(execute, { ...retry, signal: input.signal }) : await execute();
      return { text: result.text, finishReason: result.finishReason, ...(result.tool_calls ? { tool_calls: result.tool_calls } : {}),
        receipt: { ...(result.usageRecorded ? {} : { callId: randomUUID() }), usage: result.usage, elapsedMs: result.elapsedMs,
          ttftMs: result.ttftMs, startedAt: result.startedAt, usageRecorded: result.usageRecorded } };
    } });
  const dispose = () => disposal ??= (async () => {
    disposed = true;
    if (temporaryCredentials) credentialReference.dispose();
    for (const resource of active) resource.controller.abort(hostError('MODEL_PROVIDER_DISPOSED', '模型供给已关闭'));
    await Promise.allSettled([...active].map(resource => resource.reader?.cancel()));
    await Promise.allSettled([...active].map(resource => resource.iterator.return()));
    await Promise.allSettled([...pending]);
  })();
  return Object.freeze({ listProviders, listModels, resolveModelInfo, readDefault, saveDefault, readChannels, saveChannel, createClient, dispose,
    ports: Object.freeze({ settings, transport, assertModelSelection,
      resolveContextWindow: async ({ provider, model }) => (await resolveModelInfo(provider, model)).contextWindow ?? null }) });
}

import { memoryV2Error } from './scope.mjs';

const encoder = new TextEncoder();
const requiredString = value => typeof value === 'string' && value.trim().length > 0;
const identityFields = ['name', 'version', 'provider', 'model', 'api', 'serializer', 'serializerVersion'];
const defaultSerializer = Object.freeze({ name: 'memory-v2-full-message-json', version: '1', serialize: JSON.stringify });
const supportedBlocks = new Set(['text', 'reasoning', 'thinking', 'tool-call', 'tool-result', 'toolCall', 'toolResult']);
const promptMessagesForEstimate = messages => messages.map(message => {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    throw memoryV2Error('MEMORY_V2_ESTIMATOR', '完整messages必须包含消息对象');
  }
  if (message.content !== undefined && typeof message.content !== 'string') {
    if (!Array.isArray(message.content) || message.content.some(block => !block || !supportedBlocks.has(block.type))) {
      throw memoryV2Error('MEMORY_V2_ESTIMATOR', '本地估计不支持未知多模态content，保留原请求并报告错误');
    }
  }
  const { id, ...prompt } = message;
  return prompt;
});

/** Public audit identity. This describes an estimate, never a tokenizer claim. */
export function recallEstimatorIdentity(estimator) {
  const identity = estimator?.identity;
  if (typeof estimator !== 'function' || !identity
    || identityFields.some(key => !requiredString(identity[key]))) {
    throw memoryV2Error('MEMORY_V2_ESTIMATOR', '估计器必须明确名称、版本、目标provider/model/api与serializer');
  }
  return Object.fromEntries(identityFields.map(key => [key, identity[key]]));
}

export function assertRecallEstimatorIdentity(estimator, boundIdentity) {
  const current = recallEstimatorIdentity(estimator);
  if (identityFields.some(key => current[key] !== boundIdentity[key])) {
    throw memoryV2Error('MEMORY_V2_ESTIMATOR', '本地估计器身份已改变，不能重绑定或误标目标模型');
  }
}

/** Local prompt estimate; transport-only random IDs do not change prompt cost. */
export function createLocalRecallEstimator({ provider, model, api, serializer = defaultSerializer } = {}) {
  if (![provider, model, api, serializer?.name, serializer?.version].every(requiredString)
    || typeof serializer?.serialize !== 'function') {
    throw memoryV2Error('MEMORY_V2_ESTIMATOR', '须供应目标准确标识及有名称/版本的本地同步serializer');
  }
  const serialize = serializer.serialize;
  const identity = Object.freeze({ name: 'utf8-four-byte-message-estimator', version: '1', provider, model, api,
    serializer: serializer.name, serializerVersion: serializer.version });
  const estimate = (messages, { signal } = {}) => {
    signal?.throwIfAborted();
    if (!Array.isArray(messages)) throw memoryV2Error('MEMORY_V2_ESTIMATOR', '估计输入必须是完整messages数组');
    const promptMessages = promptMessagesForEstimate(messages);
    const serialized = serialize(promptMessages);
    if (typeof serialized !== 'string') {
      throw memoryV2Error('MEMORY_V2_ESTIMATOR', '本地serializer须同步返回完整消息序列化字符串');
    }
    signal?.throwIfAborted();
    return Math.ceil(encoder.encode(serialized).byteLength / 4);
  };
  Object.defineProperty(estimate, 'identity', { value: identity, enumerable: true });
  return Object.freeze(estimate);
}

/** New text content only; original summary/history/tool objects are preserved. */
export function addedRecallMessageBytes(originalMessages, finalMessages) {
  if (!Array.isArray(originalMessages) || !Array.isArray(finalMessages)) {
    throw memoryV2Error('MEMORY_V2_ESTIMATOR', '正文硬限需要完整原消息和最终消息数组');
  }
  const originals = new Set(originalMessages);
  let bytes = 0;
  for (const message of finalMessages) {
    if (originals.has(message)) continue;
    if (!message || typeof message !== 'object') {
      throw memoryV2Error('MEMORY_V2_ESTIMATOR', '新增记忆须为完整消息对象');
    }
    if (typeof message.content === 'string') bytes += encoder.encode(message.content).byteLength;
    else if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (block?.type !== 'text' || typeof block.text !== 'string') {
          throw memoryV2Error('MEMORY_V2_ESTIMATOR', '新增记忆block只能为完整text正文，不静默忽略非text内容');
        }
        bytes += encoder.encode(block.text).byteLength;
      }
    } else throw memoryV2Error('MEMORY_V2_ESTIMATOR', '新增记忆消息须为文本content或text block数组');
  }
  return bytes;
}

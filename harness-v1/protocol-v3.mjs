/**
 * protocol-v3@1：普通包调用的能力表，以及未来桥消息的数据形状。
 * 校验通过只说明数据合法，不授予 UI 或 interaction 运行能力。
 * `steps` 为 true 只表示五个有限生命周期执行点已实现，不是通用步骤市场或手动执行口。
 * BridgeReceipt 与 store 的 CommitReceipt 是不同契约；本模块不转换回执。
 */
import { ContractError } from './contracts.mjs';
import { cloneJson } from './execution-coordinator.mjs';

export const PROTOCOL_VERSION = 'protocol-v3@1';

/** 标量能力表不可改写；不把自动注入范围声称为所有读取通道的 ACL。 */
export const CAPABILITIES = Object.freeze({
  ordinaryTurns: true,
  model: true,
  program: true,
  autoInjection: true,
  records: true,
  proposals: true,
  ui: false,
  interaction: false,
  // V3-03：只表示五个有限生命周期 hook 已真正执行；不是通用步骤市场或手动执行口。
  steps: true,
  gameCommands: false,
  readChannelACL: false
});

export function getCapabilities() {
  return CAPABILITIES;
}

function invalid(message) {
  throw new ContractError('protocol_invalid', message);
}

function objectWithKeys(value, keys, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid(`${label} must be a JSON object`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) invalid(`${label} contains unknown field "${key}"`);
  }
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) invalid(`${label}.${key} is required`);
  }
}

function text(value, label, { allowEmpty = false, identifier = false } = {}) {
  if (typeof value !== 'string' || (!allowEmpty && value.length === 0) || (identifier && value.trim() === '')) {
    invalid(`${label} must be ${allowEmpty ? 'a' : 'a non-empty'} string`);
  }
}

function id(value, label) {
  text(value, label, { identifier: true });
}

function version(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    invalid(`${label} must be a non-negative safe integer`);
  }
}

function digest(value, label) {
  if (typeof value !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(value)) {
    invalid(`${label} must be sha256:<64 lowercase hexadecimal characters>`);
  }
}

/**
 * 校验五类桥事件的数据声明，返回脱离调用方对象的 JSON 副本。
 * 尚未实现的事件也可作为合法数据保存；宿主运行前仍须检查能力。
 */
export function assertClientEvent(value) {
  const event = cloneJson(value, 'protocol_invalid');
  if (event === null || typeof event !== 'object' || Array.isArray(event)) {
    invalid('ClientEvent must be a JSON object');
  }
  switch (event.kind) {
    case 'draft.set':
      objectWithKeys(event, ['kind', 'text'], 'ClientEvent');
      text(event.text, 'ClientEvent.text', { allowEmpty: true });
      break;
    case 'view.local':
      objectWithKeys(event, ['kind', 'key', 'value'], 'ClientEvent');
      id(event.key, 'ClientEvent.key');
      break;
    case 'input.submit':
      objectWithKeys(event, ['kind', 'requestId', 'text'], 'ClientEvent');
      id(event.requestId, 'ClientEvent.requestId');
      text(event.text, 'ClientEvent.text');
      break;
    case 'game.command':
      objectWithKeys(event, ['kind', 'requestId', 'commandId', 'args'], 'ClientEvent');
      id(event.requestId, 'ClientEvent.requestId');
      id(event.commandId, 'ClientEvent.commandId');
      break;
    case 'interaction.reply':
      objectWithKeys(event, ['kind', 'interactionId', 'replyId', 'value'], 'ClientEvent');
      id(event.interactionId, 'ClientEvent.interactionId');
      id(event.replyId, 'ClientEvent.replyId');
      break;
    default:
      invalid(`unknown ClientEvent kind: ${String(event.kind)}`);
  }
  return event;
}

/** 仅验证绑定数据形状；身份仍必须由宿主产生，不能据此信任客户端声明。 */
export function assertBoundContext(value) {
  const context = cloneJson(value, 'protocol_invalid');
  objectWithKeys(context, ['instanceId', 'packageDigest', 'executionProfileDigest', 'activationEpoch', 'baseVersion'], 'BoundContext');
  id(context.instanceId, 'BoundContext.instanceId');
  digest(context.packageDigest, 'BoundContext.packageDigest');
  digest(context.executionProfileDigest, 'BoundContext.executionProfileDigest');
  version(context.activationEpoch, 'BoundContext.activationEpoch');
  version(context.baseVersion, 'BoundContext.baseVersion');
  return context;
}

/** 未来桥回执的数据形状；不替换 V3-01 原始 CommitReceipt。 */
export function assertBridgeReceipt(value) {
  const receipt = cloneJson(value, 'protocol_invalid');
  objectWithKeys(receipt, ['operationId', 'version', 'status', 'resultRefs'], 'BridgeReceipt');
  id(receipt.operationId, 'BridgeReceipt.operationId');
  version(receipt.version, 'BridgeReceipt.version');
  if (receipt.status !== 'committed') invalid('BridgeReceipt.status must be "committed"');
  if (!Array.isArray(receipt.resultRefs)) invalid('BridgeReceipt.resultRefs must be an array');
  receipt.resultRefs.forEach((ref, index) => id(ref, `BridgeReceipt.resultRefs[${index}]`));
  return receipt;
}

/** 运行能力检查；未知能力与未实现能力都显式拒绝，不假执行成功。 */
export function assertSupportedCapability(name) {
  if (typeof name !== 'string' || !Object.hasOwn(CAPABILITIES, name) || CAPABILITIES[name] !== true) {
    throw new ContractError('capability_unavailable', `capability "${String(name)}" is unavailable in ${PROTOCOL_VERSION}`, {
      capability: typeof name === 'string' ? name : null,
      protocol: PROTOCOL_VERSION
    });
  }
  return true;
}

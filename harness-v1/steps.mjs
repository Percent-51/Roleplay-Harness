/**
 * harness-v1 / steps.mjs
 *
 * 模板声明步骤的**有限**执行语义：声明排序/匹配、显式消息来源、只读 services、失败包装。
 *
 * 这里**不**提供：
 *   - 任意脚本插件市场、DAG、条件表达式求值（`when` 只认 `always`）；
 *   - call / tool / store / commit / 网络 / 文件写代理给步骤；
 *   - 手动执行入口（生命周期自动触发是唯一路径）。
 *
 * 步骤代码本身仍走 loader 的信任登记与实例模块域（见 loader.mjs / code-snapshot.mjs）。
 */

import { ContractError, isPlainObject } from './contracts.mjs';
import { cloneJson, digestJson } from './execution-coordinator.mjs';

/** 显式消息允许的角色；与 runtime 的 conversation 形状一致。 */
const MESSAGE_ROLES = new Set(['system', 'user', 'assistant', 'tool']);

/**
 * 按 `order` 升序，同值保持声明序（显式用声明下标兜底，不依赖引擎排序细节）。
 *
 * @param {readonly Object[]} [steps]
 * @returns {{declaration: Object, index: number}[]}
 */
export function sortStepDeclarations(steps = []) {
  return steps
    .map((declaration, index) => ({ declaration, index }))
    .sort((left, right) => (left.declaration.order - right.declaration.order) || (left.index - right.index));
}

/**
 * 某个 hook 上真正匹配的步骤，以及同一 hook 上因岗位不符而跳过的步骤。
 * 无匹配不是失败，但两者都要作为证据返回。
 *
 * @param {{declaration: Object, index: number}[]} ordered
 * @param {string} hook
 * @param {string|null} [agentId]
 */
export function matchStepDeclarations(ordered, hook, agentId = null) {
  /** @type {{declaration: Object, index: number}[]} */
  const matched = [];
  /** @type {{declaration: Object, index: number}[]} */
  const skipped = [];
  for (const entry of ordered) {
    if (entry.declaration.hook !== hook) continue;
    const declaredAgent = entry.declaration.target.agentId ?? null;
    if (declaredAgent === null || declaredAgent === agentId) matched.push(entry);
    else skipped.push(entry);
  }
  return { matched, skipped };
}

/**
 * 显式消息的形状校验。步骤只能改消息内容，不能改出宿主不认识的角色/字段。
 *
 * @param {unknown} value
 * @param {string} code
 * @param {string} label
 * @returns {Object[]}
 */
export function assertMessageValue(value, code, label) {
  if (!Array.isArray(value)) {
    throw new ContractError(code, `${label} must be an array of messages`);
  }
  for (const [index, message] of value.entries()) {
    const at = `${label}[${index}]`;
    if (!isPlainObject(message)) throw new ContractError(code, `${at} must be an object`);
    for (const key of Object.keys(message)) {
      if (!['role', 'content', 'meta'].includes(key)) {
        throw new ContractError(code, `${at} contains an unknown field "${key}"`);
      }
    }
    if (!MESSAGE_ROLES.has(message.role)) {
      throw new ContractError(code, `${at}.role must be one of ${[...MESSAGE_ROLES].join(', ')}`);
    }
    if (typeof message.content !== 'string') {
      throw new ContractError(code, `${at}.content must be a string`);
    }
    if (message.meta !== undefined && !isPlainObject(message.meta)) {
      throw new ContractError(code, `${at}.meta must be an object`);
    }
  }
  return value;
}

/**
 * 步骤改写/增删消息后重新标注来源：
 *   - 内容未变的消息保留原来源（entry / model / tool / 先前的 step）；
 *   - 新出现或内容改变的消息标成 `step:<stepId>`；
 *   - 删除的消息不留任何索引（调用方按下标重建，不保留旧索引）。
 *
 * @param {Object[]} inputMessages
 * @param {string[]} inputSources
 * @param {Object[]} outputMessages
 * @param {string} stepId
 * @returns {string[]}
 */
export function attributeMessageSources(inputMessages, inputSources, outputMessages, stepId) {
  if (!Array.isArray(inputSources) || inputSources.length !== inputMessages.length) {
    throw new ContractError('step_source_invalid', 'host message provenance does not line up with the message list');
  }
  /** @type {Map<string, {source: string, used: boolean}[]>} */
  const available = new Map();
  for (const [index, message] of inputMessages.entries()) {
    const key = digestJson(message);
    if (!available.has(key)) available.set(key, []);
    available.get(key).push({ source: inputSources[index], used: false });
  }
  return outputMessages.map((message) => {
    const bucket = available.get(digestJson(message));
    const match = bucket?.find((item) => item.used !== true);
    if (match === undefined) return `step:${stepId}`;
    match.used = true;
    return match.source;
  });
}

/**
 * packet 里除了显式消息以外的部分；before-model-request 只允许消息不同。
 *
 * @param {Object} packet
 * @returns {Object}
 */
export function stripMessageFields(packet) {
  const copy = cloneJson(packet, 'step_output_invalid');
  delete copy.messages;
  if (isPlainObject(copy.context) && isPlainObject(copy.context.explicit)) {
    delete copy.context.explicit.messages;
  }
  return copy;
}

/**
 * 步骤 services：本波只有**只读**包资源（来自实例的已核字节快照）。
 * 明确没有 call / tool / store / commit / 网络 / 文件写代理。
 *
 * @param {{step: Object, resources: Object}} options
 */
export function createStepServices({ step, resources }) {
  const assertPath = (relativePath) => {
    if (typeof relativePath !== 'string' || relativePath.trim() === '') {
      throw new ContractError('resource_not_allowed', `step "${step.id}" requires a non-empty package-relative path`);
    }
    return relativePath;
  };
  return Object.freeze({
    resources: Object.freeze({
      readText: (file) => resources.readText(assertPath(file)),
      readPackage: (file) => cloneJson(resources.readPackage(assertPath(file)), 'step_output_invalid'),
      exists: (file) => resources.exists(assertPath(file)),
      list: () => Object.freeze(resources.list())
    }),
    step: Object.freeze({ id: step.id, hook: step.hook, kind: step.target.kind })
  });
}

/**
 * 失败包装：把步骤自己的错误保留为 cause，宿主侧用固定 code（fail-visible）。
 *
 * @param {unknown} cause
 * @param {Object} declaration
 */
export function stepFailure(cause, declaration) {
  const originalCode = typeof cause?.code === 'string' ? cause.code : 'step_failed';
  const error = new ContractError(
    'step_failed',
    `step "${declaration.id}" (${declaration.hook}) failed: ${cause?.message ?? String(cause)}`,
    { stepId: declaration.id, hook: declaration.hook, originalCode }
  );
  error.cause = cause;
  return error;
}

/**
 * 调一次已准入步骤。返回值必须恰好是 `{value: Json}`。
 *
 * @param {{declaration: Object, execute: Function, artifact: Object, binding: Object, resources: Object}} options
 * @returns {Promise<any>}
 */
export async function invokeStep({ declaration, execute, artifact, binding, resources }) {
  if (typeof execute !== 'function') {
    throw new ContractError(
      'step_implementation_missing',
      `step "${declaration.id}" has no loaded implementation export "${declaration.implementation.export}"`,
      { stepId: declaration.id, hook: declaration.hook }
    );
  }
  const services = createStepServices({ step: declaration, resources });
  let output;
  try {
    output = await execute({ artifact, binding }, services);
  } catch (cause) {
    throw stepFailure(cause, declaration);
  }
  if (!isPlainObject(output) || Object.keys(output).some((key) => key !== 'value') || !Object.hasOwn(output, 'value')) {
    throw stepFailure(
      new ContractError('step_output_invalid', `step "${declaration.id}" must return exactly {value: Json}`),
      declaration
    );
  }
  try {
    return cloneJson(output.value, 'step_output_invalid');
  } catch (cause) {
    throw stepFailure(cause, declaration);
  }
}

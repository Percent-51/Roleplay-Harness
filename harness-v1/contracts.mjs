/**
 * harness-v1 / contracts.mjs
 *
 * H1 只做结构校验，不引入 TypeScript。所有校验失败统一抛 ContractError，
 * 用 `code` 区分「拒绝发生在执行之前」的哪一步——判据是副作用，不是日志。
 *
 * 结构约定（JSDoc，供 IDE 提示，不参与运行）：
 *
 * @typedef {Object} PackageManifest
 * @property {1} apiVersion
 * @property {string} id
 * @property {string} version
 * @property {{id: string, version: string}} template
 * @property {string} entry                     入口模块，必须导出 run(ctx)
 * @property {AgentSpec[]} agents               本包声明的 agent（H1 允许任意个数，不要求 5 个）
 * @property {ToolSpec[]} [tools]               本包声明的工具（宿主执行）
 * @property {{mode: 'none'}} [state]           世界状态形态；H1 只支持 none
 * @property {string} [mock]                    包内 mock 行为模块（只替模型决策/续写，不替工具/IO）
 * @property {Record<string, string>} [card]    无条件卡面内容（如 {character: 'content/character.json'}）；
 *                                              世界书**不得**放在这里，它只能经 agent 主动请求工具读到
 * @property {StepDeclaration[]} [steps]        模板声明的必经步骤（缺省 = 没有步骤）
 * @property {{conventions?: string[], verified?: string[]}} [claims]
 *
 * @typedef {Object} StepDeclaration
 * @property {string} id
 * @property {'before-call'|'before-model-request'|'after-call'|'before-commit'|'before-display'} hook
 * @property {{kind: 'messages'|'model-request'|'agent-output'|'commit'|'narrative', agentId?: string}} target
 * @property {{file: string, export: string}} implementation
 * @property {number} order
 * @property {{kind: 'always'}} when
 * @property {'fail-visible'} onError
 *
 * @typedef {Object} AgentSpec
 * @property {string} id
 * @property {string} definition                身份说明（相对包根路径）
 * @property {string[]} [skills]                工作法说明（相对包根路径）——是文本，不是权限
 * @property {string[]} [tools]                 该 agent 可请求的工具 id（宿主据此做第二道校验）
 * @property {'model'|'program'} execution       模型调用或已准入程序
 * @property {{file: string, export: string}} [implementation] program 必填
 * @property {string[]} [resources]             程序获授的包内只读资源路径；缺省为空
 * @property {{scope:'auto-injection',autoInject?:Object}} [context] 仅自动注入，不是读取 ACL
 * @property {{name: string, scope: string}[]} [capabilities]  只是申请，宿主不据此放行
 *
 * @typedef {Object} ToolSpec
 * @property {string} id
 * @property {string} description
 * @property {string} implementation            相对包根路径，且必须在 trust 里登记
 * @property {Object} inputSchema
 * @property {{name: string, scope: string}[]} [capabilities]
 *
 * @typedef {Object} ToolRequest
 * @property {string} toolId
 * @property {Object} args
 *
 * @typedef {Object} AgentOutput
 * @property {string} [text]                    最终正文
 * @property {ToolRequest[]} [toolRequests]     需要宿主执行的工具请求（与 text 互斥）
 */

import { isBuiltin } from 'node:module';

export class ContractError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {Object} [details]
   */
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ContractError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/** @param {unknown} value */
export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 深拷贝。store 的所有对外出口都要经过它：拿到的必须是**另一份数据**。
 *
 * 只处理 JSON 值（store 里存的本来就只有这些）。遇到循环引用就抛，
 * 而不是悄悄截断——账本里不该出现这种东西。
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function deepClone(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return /** @type {any} */ (value.map((item) => deepClone(item)));
  }
  if (value instanceof Date) {
    return /** @type {any} */ (new Date(value.getTime()));
  }
  /** @type {Record<string, any>} */
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = deepClone(item);
  }
  return /** @type {any} */ (out);
}

/**
 * 只读视图：**深拷贝 + Proxy**。
 *
 * 为什么两层都要：
 *   - 深拷贝：拿到的必须是另一份数据，改它不能反噬账本；
 *   - Proxy：写入时抛的是带 `code` 的 ContractError（`store_readonly`），
 *     而不是光秃秃的 TypeError——调用方能分辨「我想写一个只读视图」和「我的程序有 bug」。
 *
 * 嵌套对象在**读取时**才包 Proxy（惰性），所以：
 *   - 不会一次性把所有层级都包一遍；
 *   - 顶层和嵌套层的写入都被拦住（`view.a.b = 1` 也会抛）。
 *
 * 注意：**不要**在包 Proxy 之前 freeze 目标。冻结后属性变成
 * non-configurable + non-writable，Proxy 的 get 再返回包装对象就违反不变量，
 * Node 会直接抛 "expected ... but got ..."。只读语义由 Proxy 的写陷阱保证。
 *
 * @template T
 * @param {T} value
 * @returns {Readonly<T>}
 */
export function deepReadonly(value) {
  /** @type {WeakMap<object, any>} */
  const cache = new WeakMap();

  const readonlyError = () =>
    new ContractError('store_readonly', 'this view is read-only; the ledger can only change through commit()');

  /**
   * @param {any} target
   * @returns {any}
   */
  function wrap(target) {
    if (target === null || typeof target !== 'object') return target;
    const cached = cache.get(target);
    if (cached !== undefined) return cached;

    const proxy = new Proxy(target, {
      get(object, key, receiver) {
        return wrap(Reflect.get(object, key, receiver));
      },
      set() {
        throw readonlyError();
      },
      deleteProperty() {
        throw readonlyError();
      },
      defineProperty() {
        throw readonlyError();
      },
      setPrototypeOf() {
        throw readonlyError();
      },
      preventExtensions() {
        throw readonlyError();
      }
    });
    cache.set(target, proxy);
    return proxy;
  }

  return wrap(deepClone(value));
}

/**
 * @param {unknown} value
 * @param {string} code
 * @param {string} label
 * @returns {string}
 */
export function assertNonEmptyString(value, code, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ContractError(code, `${label} must be a non-empty string`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @param {string} code
 * @param {string} label
 * @returns {string[]}
 */
export function assertStringArray(value, code, label) {
  if (!Array.isArray(value)) {
    throw new ContractError(code, `${label} must be an array of strings`);
  }
  for (const [index, item] of value.entries()) {
    if (typeof item !== 'string' || item.trim() === '') {
      throw new ContractError(code, `${label}[${index}] must be a non-empty string`);
    }
  }
  return value;
}

/**
 * capabilities 只是「申请」。H1 不据此放行任何东西，但形状必须可读。
 * @param {unknown} capabilities
 * @param {string} label
 */
function assertCapabilities(capabilities, label) {
  if (capabilities === undefined) return;
  if (!Array.isArray(capabilities)) {
    throw new ContractError('manifest_invalid', `${label} must be an array`);
  }
  for (const [index, capability] of capabilities.entries()) {
    if (!isPlainObject(capability)) {
      throw new ContractError('manifest_invalid', `${label}[${index}] must be an object`);
    }
    assertNonEmptyString(capability.name, 'manifest_invalid', `${label}[${index}].name`);
    assertNonEmptyString(capability.scope, 'manifest_invalid', `${label}[${index}].scope`);
  }
}

/** 岗位声明只裁剪自动材料，不对显式交接或所有其他读取通道作 ACL 承诺。 */
export function assertContextDeclaration(context, card = {}, label = 'context') {
  if (context === undefined) return;
  if (!isPlainObject(context) || context.scope !== 'auto-injection') {
    throw new ContractError('manifest_invalid', `${label}.scope must be "auto-injection"`);
  }
  if (Object.keys(context).some((key) => !['scope', 'autoInject'].includes(key))) {
    throw new ContractError('manifest_invalid', `${label} contains an unknown declaration`);
  }
  if (context.autoInject === undefined) return;
  const auto = context.autoInject;
  if (!isPlainObject(auto) || Object.keys(auto).some((key) => !['history', 'worldRecords', 'cardKeys'].includes(key))) {
    throw new ContractError('manifest_invalid', `${label}.autoInject must contain only history, worldRecords and cardKeys`);
  }
  if (auto.history !== undefined && !['none', 'committed-conversation'].includes(auto.history)) {
    throw new ContractError('manifest_invalid', `${label}.autoInject.history has an unknown source`);
  }
  if (auto.worldRecords !== undefined && !['none', 'committed-records'].includes(auto.worldRecords)) {
    throw new ContractError('manifest_invalid', `${label}.autoInject.worldRecords has an unknown source`);
  }
  if (auto.cardKeys !== undefined) {
    assertStringArray(auto.cardKeys, 'manifest_invalid', `${label}.autoInject.cardKeys`);
    for (const key of auto.cardKeys) {
      if (!Object.hasOwn(card, key)) {
        throw new ContractError('manifest_invalid', `${label}.autoInject.cardKeys references unknown card key "${key}"`);
      }
    }
  }
}

/**
 * 步骤声明：这一波只做有限 hook，不让 manifest 变成通用工作流市场。
 * hook 与产物 kind 一一对应；`when` 只认 `always`，不求值任何表达式。
 */
export const STEP_HOOKS = Object.freeze([
  'before-call',
  'before-model-request',
  'after-call',
  'before-commit',
  'before-display'
]);

export const STEP_HOOK_TARGET_KIND = Object.freeze({
  'before-call': 'messages',
  'before-model-request': 'model-request',
  'after-call': 'agent-output',
  'before-commit': 'commit',
  'before-display': 'narrative'
});

/** 只有这三个调用级 hook 允许（且必须）指定已声明岗位。 */
export const STEP_CALL_LEVEL_HOOKS = Object.freeze(['before-call', 'before-model-request', 'after-call']);

const STEP_KEYS = Object.freeze(['id', 'hook', 'target', 'implementation', 'order', 'when', 'onError']);

/**
 * 校验 `manifest.steps`。正式装载时（loader）调用；不合格声明一律拒绝，不降级成"跳过"。
 *
 * @param {unknown} steps
 * @param {{agentIds?: Set<string>, label?: string}} [options]
 */
export function assertStepDeclarations(steps, options = {}) {
  const { agentIds, label = 'manifest.steps' } = options;
  if (steps === undefined) return;
  if (!Array.isArray(steps)) {
    throw new ContractError('manifest_invalid', `${label} must be an array`);
  }
  /** @type {Set<string>} */
  const ids = new Set();
  for (const [index, step] of steps.entries()) {
    const at = `${label}[${index}]`;
    if (!isPlainObject(step)) {
      throw new ContractError('manifest_invalid', `${at} must be an object`);
    }
    for (const key of Object.keys(step)) {
      if (!STEP_KEYS.includes(key)) {
        throw new ContractError('manifest_invalid', `${at} contains an unknown field "${key}"`);
      }
    }
    assertNonEmptyString(step.id, 'manifest_invalid', `${at}.id`);
    if (ids.has(step.id)) {
      throw new ContractError('manifest_invalid', `${at}.id duplicates step id "${step.id}"`);
    }
    ids.add(step.id);
    if (!STEP_HOOKS.includes(step.hook)) {
      throw new ContractError('manifest_invalid', `${at}.hook must be one of ${STEP_HOOKS.join(', ')}`);
    }
    if (!isPlainObject(step.target)) {
      throw new ContractError('manifest_invalid', `${at}.target must be an object`);
    }
    for (const key of Object.keys(step.target)) {
      if (!['kind', 'agentId'].includes(key)) {
        throw new ContractError('manifest_invalid', `${at}.target contains an unknown field "${key}"`);
      }
    }
    const kind = STEP_HOOK_TARGET_KIND[step.hook];
    if (step.target.kind !== kind) {
      throw new ContractError(
        'manifest_invalid',
        `${at}.target.kind must be "${kind}" for hook "${step.hook}" (hook and kind are one-to-one in this wave)`
      );
    }
    if (step.target.agentId !== undefined) {
      if (!STEP_CALL_LEVEL_HOOKS.includes(step.hook)) {
        throw new ContractError(
          'manifest_invalid',
          `${at}.target.agentId is only valid for call-level hooks (${STEP_CALL_LEVEL_HOOKS.join(', ')})`
        );
      }
      assertNonEmptyString(step.target.agentId, 'manifest_invalid', `${at}.target.agentId`);
      if (agentIds !== undefined && !agentIds.has(step.target.agentId)) {
        throw new ContractError(
          'manifest_invalid',
          `${at}.target.agentId references undeclared agent "${step.target.agentId}"`
        );
      }
    }
    if (!isPlainObject(step.implementation)) {
      throw new ContractError('manifest_invalid', `${at}.implementation must be an object`);
    }
    for (const key of Object.keys(step.implementation)) {
      if (!['file', 'export'].includes(key)) {
        throw new ContractError('manifest_invalid', `${at}.implementation contains an unknown field "${key}"`);
      }
    }
    assertNonEmptyString(step.implementation.file, 'manifest_invalid', `${at}.implementation.file`);
    assertNonEmptyString(step.implementation.export, 'manifest_invalid', `${at}.implementation.export`);
    if (typeof step.order !== 'number' || !Number.isFinite(step.order)) {
      throw new ContractError('manifest_invalid', `${at}.order must be a finite number`);
    }
    if (!isPlainObject(step.when) || step.when.kind !== 'always' || Object.keys(step.when).some((key) => key !== 'kind')) {
      throw new ContractError(
        'manifest_invalid',
        `${at}.when must be {"kind":"always"} in this wave; condition expressions are deferred, not evaluated`
      );
    }
    if (step.onError !== 'fail-visible') {
      throw new ContractError('manifest_invalid', `${at}.onError must be "fail-visible"`);
    }
  }
}

/**
 * 校验并返回 manifest（不修改原对象）。
 * @param {unknown} manifest
 * @returns {PackageManifest}
 */
export function assertManifest(manifest) {
  if (!isPlainObject(manifest)) {
    throw new ContractError('manifest_invalid', 'package.json must be a JSON object');
  }
  if (manifest.apiVersion !== 1) {
    throw new ContractError('manifest_invalid', `unsupported apiVersion: ${String(manifest.apiVersion)}`);
  }
  assertNonEmptyString(manifest.id, 'manifest_invalid', 'manifest.id');
  assertNonEmptyString(manifest.version, 'manifest_invalid', 'manifest.version');
  assertNonEmptyString(manifest.entry, 'manifest_invalid', 'manifest.entry');

  if (!isPlainObject(manifest.template)) {
    throw new ContractError('manifest_invalid', 'manifest.template must be an object');
  }
  assertNonEmptyString(manifest.template.id, 'manifest_invalid', 'manifest.template.id');
  assertNonEmptyString(manifest.template.version, 'manifest_invalid', 'manifest.template.version');

  if (!Array.isArray(manifest.agents) || manifest.agents.length === 0) {
    throw new ContractError('manifest_invalid', 'manifest.agents must be a non-empty array');
  }

  /** @type {Set<string>} */
  const agentIds = new Set();
  for (const [index, agent] of manifest.agents.entries()) {
    const label = `manifest.agents[${index}]`;
    if (!isPlainObject(agent)) {
      throw new ContractError('manifest_invalid', `${label} must be an object`);
    }
    assertNonEmptyString(agent.id, 'manifest_invalid', `${label}.id`);
    if (agentIds.has(agent.id)) {
      throw new ContractError('manifest_invalid', `duplicate agent id: ${agent.id}`);
    }
    agentIds.add(agent.id);
    assertNonEmptyString(agent.definition, 'manifest_invalid', `${label}.definition`);
    if (agent.skills !== undefined) {
      assertStringArray(agent.skills, 'manifest_invalid', `${label}.skills`);
    }
    if (agent.tools !== undefined) {
      assertStringArray(agent.tools, 'manifest_invalid', `${label}.tools`);
    }
    if (agent.execution !== 'model' && agent.execution !== 'program') {
      throw new ContractError(
        'manifest_invalid',
        `${label}.execution must be "model" or "program"`
      );
    }
    if (agent.execution === 'program') {
      if (!isPlainObject(agent.implementation)) {
        throw new ContractError('manifest_invalid', `${label}.implementation is required for program execution`);
      }
      assertNonEmptyString(agent.implementation.file, 'manifest_invalid', `${label}.implementation.file`);
      assertNonEmptyString(agent.implementation.export, 'manifest_invalid', `${label}.implementation.export`);
    } else if (agent.implementation !== undefined) {
      throw new ContractError('manifest_invalid', `${label}.implementation is only valid for program execution`);
    }
    if (agent.resources !== undefined) {
      assertStringArray(agent.resources, 'manifest_invalid', `${label}.resources`);
    }
    assertContextDeclaration(agent.context, manifest.card ?? {}, `${label}.context`);
    assertCapabilities(agent.capabilities, `${label}.capabilities`);
  }

  /** @type {Set<string>} */
  const toolIds = new Set();
  if (manifest.tools !== undefined) {
    if (!Array.isArray(manifest.tools)) {
      throw new ContractError('manifest_invalid', 'manifest.tools must be an array');
    }
    for (const [index, tool] of manifest.tools.entries()) {
      const label = `manifest.tools[${index}]`;
      if (!isPlainObject(tool)) {
        throw new ContractError('manifest_invalid', `${label} must be an object`);
      }
      assertNonEmptyString(tool.id, 'manifest_invalid', `${label}.id`);
      if (toolIds.has(tool.id)) {
        throw new ContractError('manifest_invalid', `duplicate tool id: ${tool.id}`);
      }
      toolIds.add(tool.id);
      assertNonEmptyString(tool.description, 'manifest_invalid', `${label}.description`);
      assertNonEmptyString(tool.implementation, 'manifest_invalid', `${label}.implementation`);
      if (!isPlainObject(tool.inputSchema)) {
        throw new ContractError('manifest_invalid', `${label}.inputSchema must be an object`);
      }
      assertCapabilities(tool.capabilities, `${label}.capabilities`);
    }
  }

  for (const agent of manifest.agents) {
    for (const toolId of agent.tools ?? []) {
      if (!toolIds.has(toolId)) {
        throw new ContractError(
          'manifest_invalid',
          `agent "${agent.id}" references undeclared tool "${toolId}"`
        );
      }
    }
  }

  // 模板声明的必经步骤：有限 hook、一对一产物、只认 always。缺省等于没有步骤。
  assertStepDeclarations(manifest.steps, { agentIds });

  if (manifest.state !== undefined) {
    if (!isPlainObject(manifest.state)) {
      throw new ContractError('manifest_invalid', 'manifest.state must be an object');
    }
    const mode = manifest.state.mode ?? 'none';
    // H2 放开 "records"：有账本的模板（五层）需要它。
    // 其余值仍然明确拒绝——与其装作支持，不如说清楚。
    if (mode !== 'none' && mode !== 'records') {
      throw new ContractError(
        'state_mode_unsupported',
        `state.mode "${String(mode)}" is not supported (only "none" and "records"); ` +
          'an absent state block is equivalent to "none"'
      );
    }
    if (manifest.state.fold !== undefined) {
      assertNonEmptyString(manifest.state.fold, 'manifest_invalid', 'manifest.state.fold');
    }
  }

  if (manifest.mock !== undefined) {
    assertNonEmptyString(manifest.mock, 'manifest_invalid', 'manifest.mock');
  }

  if (manifest.code !== undefined) {
    if (!isPlainObject(manifest.code) ||
        Object.keys(manifest.code).some((key) => !['dependencies', 'nodeBuiltins'].includes(key))) {
      throw new ContractError('manifest_invalid', 'manifest.code must contain dependencies and nodeBuiltins');
    }
    assertStringArray(manifest.code.dependencies, 'manifest_invalid', 'manifest.code.dependencies');
    assertStringArray(manifest.code.nodeBuiltins, 'manifest_invalid', 'manifest.code.nodeBuiltins');
    for (const builtin of manifest.code.nodeBuiltins) {
      if (!builtin.startsWith('node:') || !isBuiltin(builtin)) {
        throw new ContractError('manifest_invalid', `manifest.code.nodeBuiltins contains unknown builtin "${builtin}"`);
      }
    }
  }

  // card：无条件卡面内容（角色描述等）。**不含世界书**——世界书只能经工具读到。
  if (manifest.card !== undefined) {
    if (!isPlainObject(manifest.card)) {
      throw new ContractError('manifest_invalid', 'manifest.card must be an object of relative paths');
    }
    for (const [key, relativePath] of Object.entries(manifest.card)) {
      assertNonEmptyString(relativePath, 'manifest_invalid', `manifest.card.${key}`);
    }
  }

  if (manifest.claims !== undefined) {
    if (!isPlainObject(manifest.claims)) {
      throw new ContractError('manifest_invalid', 'manifest.claims must be an object');
    }
    if (manifest.claims.conventions !== undefined) {
      assertStringArray(manifest.claims.conventions, 'manifest_invalid', 'manifest.claims.conventions');
    }
    if (manifest.claims.verified !== undefined) {
      assertStringArray(manifest.claims.verified, 'manifest_invalid', 'manifest.claims.verified');
    }
  }

  return manifest;
}

/**
 * 极简 JSON Schema 子集校验（type/properties/required/items/additionalProperties）。
 * 只校验「宿主执行工具之前」必须挡住的东西，不做完整 JSON Schema 实现。
 *
 * @param {Object} schema
 * @param {unknown} value
 * @param {string} [pointer]
 * @returns {unknown} 校验通过的原值
 */
export function validateToolInput(schema, value, pointer = '$') {
  if (!isPlainObject(schema)) {
    throw new ContractError('tool_schema_invalid', `${pointer}: tool inputSchema must be an object`);
  }

  const type = schema.type;

  if (type === 'object') {
    if (!isPlainObject(value)) {
      throw new ContractError('tool_input_invalid', `${pointer}: expected object, got ${describe(value)}`);
    }
    const properties = isPlainObject(schema.properties) ? schema.properties : {};
    for (const required of Array.isArray(schema.required) ? schema.required : []) {
      if (!(required in value)) {
        throw new ContractError('tool_input_invalid', `${pointer}: missing required property "${required}"`);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in properties)) {
          throw new ContractError('tool_input_invalid', `${pointer}: unexpected property "${key}"`);
        }
      }
    }
    for (const [key, subSchema] of Object.entries(properties)) {
      if (key in value) validateToolInput(subSchema, value[key], `${pointer}.${key}`);
    }
    return value;
  }

  if (type === 'string') {
    if (typeof value !== 'string') {
      throw new ContractError('tool_input_invalid', `${pointer}: expected string, got ${describe(value)}`);
    }
    return value;
  }

  if (type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new ContractError('tool_input_invalid', `${pointer}: expected number, got ${describe(value)}`);
    }
    return value;
  }

  if (type === 'integer') {
    if (!Number.isInteger(value)) {
      throw new ContractError('tool_input_invalid', `${pointer}: expected integer, got ${describe(value)}`);
    }
    return value;
  }

  if (type === 'boolean') {
    if (typeof value !== 'boolean') {
      throw new ContractError('tool_input_invalid', `${pointer}: expected boolean, got ${describe(value)}`);
    }
    return value;
  }

  if (type === 'array') {
    if (!Array.isArray(value)) {
      throw new ContractError('tool_input_invalid', `${pointer}: expected array, got ${describe(value)}`);
    }
    if (schema.items !== undefined) {
      for (const [index, item] of value.entries()) {
        validateToolInput(schema.items, item, `${pointer}[${index}]`);
      }
    }
    return value;
  }

  if (type !== undefined) {
    throw new ContractError('tool_schema_invalid', `${pointer}: unsupported schema type "${String(type)}"`);
  }

  return value;
}

/** @param {unknown} value */
function describe(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * 校验模型（H1 里是 mock backend）的返回：要么是最终正文，要么是一批工具请求。
 * 两者同时出现或同时缺失都算违约——这挡住「悄悄把工具结果当正文」这类含混实现。
 *
 * @param {unknown} output
 * @returns {AgentOutput}
 */
export function assertAgentOutput(output) {
  if (!isPlainObject(output)) {
    throw new ContractError('agent_output_invalid', 'agent output must be an object');
  }

  const hasText = typeof output.text === 'string' && output.text.trim() !== '';
  const hasToolRequests = Array.isArray(output.toolRequests) && output.toolRequests.length > 0;

  if (output.text !== undefined && typeof output.text !== 'string') {
    throw new ContractError('agent_output_invalid', 'agent output text must be a string');
  }
  if (output.toolRequests !== undefined && !Array.isArray(output.toolRequests)) {
    throw new ContractError('agent_output_invalid', 'agent output toolRequests must be an array');
  }
  if (hasText === hasToolRequests) {
    throw new ContractError(
      'agent_output_invalid',
      'agent output must contain exactly one of: non-empty text, non-empty toolRequests'
    );
  }

  if (hasToolRequests) {
    for (const [index, request] of output.toolRequests.entries()) {
      if (!isPlainObject(request)) {
        throw new ContractError('agent_output_invalid', `toolRequests[${index}] must be an object`);
      }
      assertNonEmptyString(request.toolId, 'agent_output_invalid', `toolRequests[${index}].toolId`);
      if (request.args !== undefined && !isPlainObject(request.args)) {
        throw new ContractError('agent_output_invalid', `toolRequests[${index}].args must be an object`);
      }
    }
  }

  return output;
}

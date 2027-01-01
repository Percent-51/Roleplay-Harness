/**
 * harness-v1 / tools.mjs
 *
 * 工具由**宿主**执行，不由模型执行。
 *
 * 一次派发要过三道闸，任何一道不过都在「执行之前」拒绝，因此不会产生副作用：
 *   1. 这个工具在 manifest.tools 里声明了吗？         → tool_not_declared
 *   2. 这个 agent 的 tools 清单里有它吗？              → tool_not_allowed_for_agent
 *   3. 参数符合 inputSchema 吗？                        → tool_input_invalid
 *
 * 第 3.5 道：真正执行。抛错就是抛错，**绝不降级为空命中**——
 * 「工具挂了」和「世界书里没有这一条」是两件事，混起来 narrator 就会开始编。
 *
 * Skill 文本在这里完全没有发言权：它是一段说明，不是权限。
 */

import { ContractError, validateToolInput } from './contracts.mjs';
import { withToolTimeout } from '../packages/dsh-harness/tool-guard.mjs';

const DEFAULT_TOOL_TIMEOUT_MS = 5000;

/**
 * @typedef {Object} ToolCallRecord
 * @property {string} toolCallId   宿主分配
 * @property {string} toolId
 * @property {string} agentId
 * @property {string} callId       发起这次工具请求的 agent 调用 id
 * @property {Object} args
 * @property {'ok'|'rejected'|'error'} status
 * @property {unknown} [result]
 * @property {string} [code]
 * @property {string} [message]
 * @property {number} startedAt
 * @property {number} durationMs
 */

/**
 * @param {Object} options
 * @param {import('./contracts.mjs').PackageManifest} options.manifest
 * @param {Map<string, Function>} options.toolImplementations
 * @param {ReturnType<import('./loader.mjs').createResources>} options.resources
 * @param {{toolCallIdPrefix?: string, timeoutMs?: number, onEvent?: Function}} [options]
 */
export function createToolRegistry({ manifest, toolImplementations, resources, timeoutMs = DEFAULT_TOOL_TIMEOUT_MS, onEvent = () => {} }) {
  /** @type {Map<string, {spec: any, allow: Set<string>}>} */
  const tools = new Map();
  for (const spec of manifest.tools ?? []) {
    tools.set(spec.id, { spec, allow: new Set() });
  }
  for (const agent of manifest.agents) {
    for (const toolId of agent.tools ?? []) {
      tools.get(toolId)?.allow.add(agent.id);
    }
  }

  let sequence = 0;
  /** @type {ToolCallRecord[]} */
  const records = [];
  const counters = { requested: 0, executed: 0, rejected: 0, errored: 0 };

  /**
   * 宿主分配 toolCallId。模型**不能**自己指定它——
   * 否则模型可以伪造「我上一次已经查过了」。
   */
  function nextToolCallId() {
    sequence += 1;
    return `tcall-${String(sequence).padStart(4, '0')}`;
  }

  /**
   * @returns {{id: string, description: string, inputSchema: Object}[]}
   */
  function listForAgent(agentId) {
    return [...tools.entries()]
      .filter(([, entry]) => entry.allow.has(agentId))
      .map(([id, entry]) => ({
        id,
        description: entry.spec.description,
        inputSchema: entry.spec.inputSchema
      }));
  }

  /**
   * 执行一次工具请求。返回结构化结果；拒绝/报错以 status 区分，不吞异常。
   *
   * @param {{agentId: string, callId: string, toolId: string, args?: Object, signal?: AbortSignal}} call
   * @returns {Promise<ToolCallRecord>}
   */
  async function dispatch(call) {
    const startedAt = Date.now();
    const toolCallId = nextToolCallId();
    const args = call.args ?? {};
    counters.requested += 1;

    /** @type {ToolCallRecord} */
    const record = {
      toolCallId,
      toolId: call.toolId,
      agentId: call.agentId,
      callId: call.callId,
      args,
      status: 'ok',
      startedAt,
      durationMs: 0
    };

    const reject = (code, message) => {
      record.status = 'rejected';
      record.code = code;
      record.message = message;
      record.durationMs = Date.now() - startedAt;
      counters.rejected += 1;
      records.push(record);
      onEvent({ type: 'tool.rejected', ...record });
      return record;
    };

    // 闸 1：声明
    const entry = tools.get(call.toolId);
    if (entry === undefined) {
      return reject(
        'tool_not_declared',
        `tool "${call.toolId}" is not declared in manifest.tools (declared: ${[...tools.keys()].join(', ') || 'none'})`
      );
    }

    // 闸 2：该 agent 的清单
    if (!entry.allow.has(call.agentId)) {
      return reject(
        'tool_not_allowed_for_agent',
        `agent "${call.agentId}" does not declare tool "${call.toolId}"`
      );
    }

    // 闸 3：参数
    try {
      validateToolInput(entry.spec.inputSchema, args);
    } catch (error) {
      const code = error instanceof ContractError ? error.code : 'tool_input_invalid';
      return reject(code, error instanceof Error ? error.message : String(error));
    }

    const execute = toolImplementations.get(call.toolId);
    if (typeof execute !== 'function') {
      return reject('tool_not_implemented', `tool "${call.toolId}" has no loaded implementation`);
    }

    onEvent({ type: 'tool.request', ...record });

    // 闸 3.5：真的执行
    try {
      const result = await withToolTimeout(signal => execute(args, resources, { signal }),
        { timeoutMs, signal: call.signal, toolName: call.toolId });
      record.status = 'ok';
      record.result = result;
      record.durationMs = Date.now() - startedAt;
      counters.executed += 1;
      records.push(record);
      onEvent({ type: 'tool.result', ...record });
      return record;
    } catch (error) {
      record.status = 'error';
      const timedOut = error?.code === 'TOOL_TIMEOUT';
      record.code = timedOut ? 'tool_timeout' : error instanceof ContractError ? error.code : 'tool_execution_failed';
      record.message = timedOut ? `tool "${call.toolId}" timed out after ${timeoutMs}ms`
        : error instanceof Error ? error.message : call.signal?.aborted ? 'tool call aborted' : String(error);
      record.durationMs = Date.now() - startedAt;
      counters.errored += 1;
      records.push(record);
      onEvent({ type: 'tool.error', ...record });
      return record;
    }
  }

  return {
    /** 该 agent 可请求的工具（给模型看的清单，不含任何权限语义） */
    listForAgent,
    /** 是否声明了这个工具 */
    has: (toolId) => tools.has(toolId),
    dispatch,
    /** 当前记录条数——当作「本回合起点」的书签 */
    mark: () => records.length,
    /** 书签之后的记录：**本回合**产生的那些 */
    recordsSince: (mark) => records.slice(mark),
    /** 这个实例从开始到现在的全部工具记录（副本）。注意它不是「本回合」 */
    records: () => records.slice(),
    stats: () => ({ ...counters }),
    /** 已执行次数——判据用它，不用日志 */
    executionCount: () => counters.executed
  };
}

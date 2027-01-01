/**
 * harness-v1 / backends/mock.mjs
 *
 * Mock 模型后端。**只替「决策 / 续写」，不替工具，不替 IO。**
 *
 * 它拿到的是一个 packet（身份 + skill 文本 + 卡面 + 工具清单 + 本 call 的对话），
 * 返回 {@link AgentOutput}：要么正文，要么一批工具请求。
 * 它自己**不会**去读世界书、**不会**调用搜索函数——工具必须由宿主动。
 *
 * 想换行为就换 behavior，不用改 harness：`createMockBackend({ behavior })`。
 * 验收里「决定不查」的替身就是这么来的。
 *
 * 注意：本文件不含任何包内容、任何关键词。关键词匹配只写在包的 tool 实现里。
 */

import { ContractError, assertAgentOutput, isPlainObject } from '../contracts.mjs';

/**
 * @typedef {(packet: Object) => Object|Promise<Object>} MockBehavior
 */

/**
 * 默认行为：什么都不做，直接把「我没有行为」说出来。
 * 这是为了防止 harness 自带任何隐藏的默认演出——包没给行为就演不出来。
 *
 * @returns {never}
 */
function noBehavior() {
  throw new ContractError(
    'mock_behavior_missing',
    'no mock behavior was supplied; the harness ships no default performance'
  );
}

/**
 * @param {Object} [options]
 * @param {MockBehavior} [options.behavior]  决策/续写替身；不给则包内 mock.mjs 兜底
 * @param {string} [options.id]              backend id，默认 'mock'
 * @param {Function} [options.onInvoke]      观测钩子（测试用，记录每次 packet）
 */
export function createMockBackend({ behavior, id = 'mock', onInvoke = () => {} } = {}) {
  /** @type {Object[]} */
  const invocations = [];

  return {
    id,
    /** 观测：每次 invoke 的 packet（含 skills/card/definition/messages）——测试断言用 */
    invocations: () => invocations.slice(),
    /**
     * @param {Object} packet
     * @returns {Promise<Object>}
     */
    async invoke(packet) {
      if (!isPlainObject(packet)) {
        throw new ContractError('mock_packet_invalid', 'mock backend received a non-object packet');
      }
      invocations.push(structuredCloneSafe(packet));
      onInvoke(packet);
      const selected = behavior ?? noBehavior;
      const output = await selected(packet);
      return assertAgentOutput(output);
    }
  };
}

/**
 * 把包内 mock.mjs 导出的 behavior 包成 backend。
 * 包自己写决策/续写——harness 不替它决定任何事。
 *
 * @param {{createBehavior?: Function, behavior?: MockBehavior}} mockModule
 * @param {Object} [options]
 * @param {string} [options.id]
 */
export function createPackageMockBackend(mockModule, { id = 'mock' } = {}) {
  const behavior =
    typeof mockModule?.createBehavior === 'function'
      ? mockModule.createBehavior()
      : mockModule?.behavior;
  if (typeof behavior !== 'function') {
    throw new ContractError(
      'mock_behavior_missing',
      'package mock module must export createBehavior() returning a behavior function, or `behavior`'
    );
  }
  return createMockBackend({ behavior, id });
}

/**
 * 「决定不查」替身：一次工具都不请求，直接用固定短句收尾。
 * 它存在的唯一目的，是证明 entry 没有预查——工具调用次数必须仍是 0。
 *
 * @param {string} [text]
 */
export function createNeverLookupBehavior(text = '（替身没有说话。）') {
  return () => ({ text });
}

/**
 * packet 里是否有工具结果（即上一次请求已经执行完）。
 * @param {Object} packet
 */
export function toolMessagesOf(packet) {
  return (packet.messages ?? []).filter((message) => message.role === 'tool');
}

/**
 * packet 里的第一轮用户输入。
 * @param {Object} packet
 */
export function userInputOf(packet) {
  const user = (packet.messages ?? []).find((message) => message.role === 'user');
  return user ? user.content : '';
}

/**
 * 结构化克隆的降级版（packet 里只有 JSON 值，够用）。
 * @param {any} value
 */
function structuredCloneSafe(value) {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      /* fallthrough */
    }
  }
  return JSON.parse(JSON.stringify(value));
}

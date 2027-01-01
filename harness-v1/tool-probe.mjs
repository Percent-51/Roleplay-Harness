/**
 * harness-v1 / tool-probe.mjs
 *
 * 「真实 handler 被调用了几次」的观测钩子。
 *
 * 为什么需要它：只数**宿主的分派记录**证明不了「entry 没有预查」。
 * 如果 entry 绕过宿主，自己 `import` 工具实现并直接调 `execute()`，
 * 一条分派记录都不会产生——原来那条断言照样绿。
 *
 * 所以判据必须下沉到**工具实现自己**：每次真的进到 handler 里，
 * 它向一个进程级钩子报到。钩子由测试安装，harness 平时不装
 * （不装的时候工具照常工作，只是没人听）。
 *
 * 注册表挂在 `globalThis[Symbol.for(...)]` 上，而不是模块变量上：
 * 包被复制到临时目录、或同一文件被 import 两次（不同 URL 即不同模块实例）时，
 * 模块变量会各算各的，全局符号才是同一个。
 *
 * 已知局限（诚实写在文档里）：如果 entry 不是「调用工具实现」而是
 * **把关键词匹配逻辑抄一遍**，这个钩子抓不到。它抓的是「直调 handler」，
 * 不是「逻辑抄袭」。
 */

const PROBE_KEY = Symbol.for('harness-v1.tool-invocation-probe');

/**
 * 工具实现里调用的一行报到代码。用全局符号查钩子，所以**不需要 import harness**，
 * 包被拷到任何目录都能工作。
 *
 * @param {string} toolId
 * @param {{args?: Object}} [details]
 */
export function reportToolInvocation(toolId, details = {}) {
  const probe = globalThis[PROBE_KEY];
  if (typeof probe !== 'function') return;
  try {
    probe(toolId, details);
  } catch {
    // 观测钩子出问题不许影响工具本身
  }
}

/**
 * 安装钩子。返回一个句柄，测试用它读计数。
 *
 * @returns {{count: (toolId?: string) => number, snapshot: () => Record<string, number>, reset: () => void, uninstall: () => void}}
 */
export function installToolProbe() {
  /** @type {Record<string, number>} */
  let counts = Object.create(null);
  globalThis[PROBE_KEY] = (toolId) => {
    counts[toolId] = (counts[toolId] ?? 0) + 1;
  };

  return {
    /** 某个工具被真实执行了几次；不传则返回总数 */
    count(toolId) {
      if (toolId === undefined) {
        return Object.values(counts).reduce((total, value) => total + value, 0);
      }
      return counts[toolId] ?? 0;
    },
    snapshot: () => ({ ...counts }),
    reset() {
      counts = Object.create(null);
    },
    uninstall() {
      if (globalThis[PROBE_KEY] !== undefined) delete globalThis[PROBE_KEY];
      counts = Object.create(null);
    }
  };
}

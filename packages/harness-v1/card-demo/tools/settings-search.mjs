/**
 * card-demo / tools/settings-search.mjs
 *
 * **关键词匹配只写在这里。** entry 里没有，mock 里也没有。
 *
 * 这是宿主执行的工具：它真的去读本实例包副本里的 content/worldbook.json。
 * 将来把它换成语义检索 / 披露门，上层（entry、agent、skill）一行都不用改。
 *
 * 返回数组：命中条目（按 query 出现在 keywords 里的强度排序）。没命中就是 `[]`——
 * 空命中是一次**成功的查询**，不是错误。
 */

/**
 * 「真实 handler 被调用了」的报到钩子。
 *
 * 为什么工具里要写这一段：只数**宿主的分派记录**证明不了「entry 没有预查」。
 * entry 若绕过宿主、直接 import 本文件并调 execute()，一条分派记录都不会产生，
 * 原来那条断言照样绿。所以判据必须下沉到 handler 自己。
 *
 * 实现上刻意**不 import harness**：用全局符号查钩子，这样包被整份复制到任何
 * 临时目录都照样工作（相对的 `../../harness-v1/...` 路径在副本里就断了）。
 * 没人安装钩子时它是空操作。
 *
 * 已知局限：它抓的是「直调 handler」，不是「把关键词匹配逻辑抄一遍」。
 */
const PROBE_KEY = Symbol.for('harness-v1.tool-invocation-probe');

function reportToolInvocation(toolId, details) {
  const probe = globalThis[PROBE_KEY];
  if (typeof probe !== 'function') return;
  try {
    probe(toolId, details);
  } catch {
    // 观测钩子出问题不许影响工具本身
  }
}

/**
 * @param {{query: string}} args
 * @param {{readPackage: (relativePath: string) => any}} resources
 * @returns {Promise<{keywords: string[], text: string, score: number}[]>}
 */
export async function execute(args, resources) {
  reportToolInvocation('settings.search', { args });

  const query = String(args.query ?? '').trim();
  if (query === '') {
    // 不该走到这里：宿主的 inputSchema 已经挡过必填。
    // 真走到了，就是报错，不是空命中。
    throw new Error('settings.search: query must not be empty');
  }

  const worldbook = resources.readPackage('content/worldbook.json');
  if (!Array.isArray(worldbook)) {
    throw new Error('settings.search: content/worldbook.json must be an array of entries');
  }

  const needle = query.toLowerCase();
  const hits = [];
  for (const entry of worldbook) {
    if (entry === null || typeof entry !== 'object') continue;
    const keywords = Array.isArray(entry.keywords) ? entry.keywords : [];
    const text = typeof entry.text === 'string' ? entry.text : '';
    let score = 0;
    for (const keyword of keywords) {
      const normalized = String(keyword).toLowerCase();
      if (normalized === '') continue;
      if (normalized === needle) score = Math.max(score, 3);
      else if (normalized.includes(needle) || needle.includes(normalized)) score = Math.max(score, 2);
      else if (text.toLowerCase().includes(needle)) score = Math.max(score, 1);
    }
    if (score > 0) hits.push({ keywords: [...keywords], text, score });
  }

  hits.sort((a, b) => b.score - a.score);
  return hits;
}

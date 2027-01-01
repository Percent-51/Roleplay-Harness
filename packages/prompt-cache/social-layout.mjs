import { promptCacheConfig, stableStringify } from './prefix.mjs';

/** Keep mutable pinned rules after history; only fixed author material is rearranged. */
export function socialStaticLayout(content, { pack, promptCache } = {}) {
  if (!promptCacheConfig(pack.promptCache, promptCache)) return content;
  const lines = content.split('\n');
  const labels = ['世界观：', '群规：', '受权静态设定目录：', '固定人物档案：',
    '本人作者初始有向立场（动态standpointDirectory为当前房间可见演化）：'];
  const fixed = new Map();
  const rules = lines.filter(line => {
    const label = labels.find(prefix => line.startsWith(prefix));
    if (!label) return true;
    fixed.set(label, label + stableStringify(JSON.parse(line.slice(label.length))));
    return false;
  });
  return [...rules, ...labels.flatMap(label => fixed.has(label) ? [fixed.get(label)] : [])].join('\n');
}

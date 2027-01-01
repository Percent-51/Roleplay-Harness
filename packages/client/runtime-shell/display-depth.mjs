/**
 * ST display rules count depth from the newest message: the newest message is 0 and each
 * earlier message adds one (packages/compatibility/st-compat/regex/README.md). The reading
 * surface only knows the absolute floor index, so map each rule's ST depth window onto that
 * floor once per rendered message list. 原卡规则不改，只在呈现边界换算，送模路径不经过这里。
 */
export function displayRulesForFloor(rules, lastFloorIndex) {
  if (!Array.isArray(rules) || !Number.isSafeInteger(lastFloorIndex) || lastFloorIndex < 0) return rules;
  return rules.map(rule => {
    if (!rule || typeof rule !== 'object' || rule.minDepth == null && rule.maxDepth == null) return rule;
    const min = rule.minDepth == null ? null : Number(rule.minDepth);
    const max = rule.maxDepth == null ? null : Number(rule.maxDepth);
    if (!Number.isSafeInteger(min) && min !== null || !Number.isSafeInteger(max) && max !== null) return rule;
    // maxDepth <=> floorIndex >= lastFloorIndex - maxDepth; minDepth <=> floorIndex <= lastFloorIndex - minDepth.
    return { ...rule, minDepth: max == null ? null : lastFloorIndex - max, maxDepth: min == null ? null : lastFloorIndex - min };
  });
}

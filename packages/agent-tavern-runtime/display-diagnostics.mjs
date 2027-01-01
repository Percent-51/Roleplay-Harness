const STATUS_PLACEHOLDER = /StatusPlaceHolder(?:Impl)?/i;

/**
 * 卡的显示正则只能消费作者主笔写出的占位符。世界书没有任何条目要求主笔保留占位符时，
 * 状态栏会永久缺失；这里给出可诊断原因，避免玩家只看到「状态栏不出现」。
 */
export function projectDisplayDiagnostics(pack) {
  const rules = Array.isArray(pack?.displayRules) ? pack.displayRules : [];
  const statusRules = rules.filter(rule => [rule?.findRegex, rule?.find_regex, rule?.pattern, rule?.regex]
    .some(value => typeof value === 'string' && STATUS_PLACEHOLDER.test(value)));
  if (!statusRules.length) return [];
  // 规范包的 worldbook 是按楼层号索引的对象，另一些导入保留 entries 数组。
  const worldbookRows = source => {
    if (Array.isArray(source?.entries)) return source.entries;
    return Object.entries(source ?? {}).filter(([key]) => /^\d+$/.test(key)).map(([, row]) => row);
  };
  const instructions = [
    ...worldbookRows(pack?.stCompatibility?.worldbook).map(row => row?.content),
    ...worldbookRows(pack?.worldbook).map(row => typeof row === 'string' ? row : row?.content),
    ...((pack?.characters) ?? []).map(row => row?.profile),
  ];
  if (instructions.some(text => typeof text === 'string' && STATUS_PLACEHOLDER.test(text))) return [];
  return [{ code: 'DISPLAY_STATUS_PLACEHOLDER_UNCLAIMED', placeholder: 'StatusPlaceHolderImpl',
    ruleIds: statusRules.map(rule => rule?.id).filter(id => typeof id === 'string' && id),
    message: '状态栏显示正则在等 <StatusPlaceHolderImpl/>，但世界书和人物说明都没有要求主笔输出这个占位符；正则不会命中，状态栏不会出现。请在世界书里写明每次回复末尾保留占位符，或移除这条状态栏规则。' }];
}

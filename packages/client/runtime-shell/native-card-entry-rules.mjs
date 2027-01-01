// Finite rule paths only. The native field draft remains the sole edit/save owner.
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const num = (key, label, options = {}) => ({ key, label, type: 'number', ...options });
const bool = (key, label) => ({ key, label, type: 'boolean' });
const depth = key => num(key, key === 'minDepth' ? '最小消息深度' : '最大消息深度', { nullable: true, nullLabel: '不限制' });
const read = (entry, path) => {
  let value = entry;
  for (const key of path) { if (!record(value) || !Object.hasOwn(value, key)) return { present: false }; value = value[key]; }
  return { present: true, value };
};
const valid = (rule, value) => rule.type === 'boolean' ? typeof value === 'boolean'
  : rule.type === 'string' ? typeof value === 'string'
  : rule.type === 'mode' ? ['display', 'prompt'].includes(value)
  : value === null ? rule.nullable === true
  : typeof value === 'number' && Number.isFinite(value) && (!rule.integer || Number.isInteger(value))
    && (rule.min === undefined || value >= rule.min) && (rule.max === undefined || value <= rule.max);

export function describeCardEntryRules({ runtimeId, fieldId, entry }) {
  if (!record(entry)) return { fields: [], notices: ['此条目不是原对象，规则保留在完整 JSON。'] };
  let definitions, notices = [];
  if (runtimeId === 'agent-tavern' && fieldId === 'worldbook') {
    definitions = [{ ...bool('enabled', '启用条目'), defaultValue: true }, { ...bool('constant', '常驻前置（关闭后按关键词回忆）'), defaultValue: false }];
    notices = ['常驻条目进入系统前置，关键词条目进入本轮回忆。任意插入深度、概率与脚本触发仅原生。'];
  } else if (fieldId === 'worldbook') {
    const rph = runtimeId === 'rph';
    definitions = rph ? [num('order', '顺序'), num('depth', '插入深度'),
      num('scanDepth', '扫描深度', { nullable: true, nullLabel: '继承全局', min: 0 }), num('probability', '概率', { min: 0, max: 100 }),
      bool('constant', '常驻'), bool('useProbability', '采用概率'), bool('useRegex', '关键词正则匹配')]
      : [num('insertion_order', '顺序'), num('extensions.depth', '插入深度'),
        num('extensions.scan_depth', '扫描深度', { nullable: true, nullLabel: '继承全局', min: 0, max: 1000, integer: true }),
        num('extensions.probability', '概率', { min: 0, max: 100 }), bool('extensions.useProbability', '采用概率'), bool('constant', '常驻')];
    const constant = entry.constant, probabilityUsed = rph ? entry.useProbability : entry.extensions?.useProbability;
    const atDepth = rph ? entry.position === 'at_depth' : entry.extensions?.position === 4;
    if (!atDepth) notices.push('当前位置不是按深度插入；插入深度保留，但当前不用于插入。');
    if (constant === true && rph) notices.push('常驻直接触发，绕过关键词与概率。');
    else if (probabilityUsed !== true) notices.push('当前未采用概率；修改开关不会清空或补写概率值。');
    if (rph) notices.push('扫描深度仍受原宿主全局扫描上限约束。');
    else {
      notices.push('ST关键词中的 /表达式/旗标由原宿主解析，不另设关键词正则开关。');
      const vectorized = read(entry, ['extensions', 'vectorized']);
      if (vectorized.present && vectorized.value !== false) {
        notices.push(vectorized.value === true ? '当前是向量化条目；常驻三态请用完整 JSON 核对。' : '向量化原值类型异常；常驻三态请用完整 JSON 核对。');
        definitions = definitions.map(rule => rule.key === 'constant' ? { ...rule, blocked: true } : rule);
      }
    }
  } else if (fieldId === 'regex') {
    definitions = [depth('minDepth'), depth('maxDepth')];
    if (runtimeId === 'rph') {
      const key = Object.hasOwn(entry, 'flags') ? 'flags' : 'regexFlags';
      definitions.unshift({ key, label: key === 'flags' ? '正则旗标' : '原兼容旗标', type: 'string' });
      const mode = typeof entry.markdownOnly === 'boolean' && typeof entry.promptOnly === 'boolean'
        && !(entry.markdownOnly && entry.promptOnly);
      definitions.push({ key: 'processingMode', label: '处理模式', type: 'mode', path: null, present: mode,
        value: entry.promptOnly ? 'prompt' : 'display' });
      notices.push('仅显示／仅提示词沿原两键互斥；明确选择时才改两键。两键均false按仅显示处理。');
      notices.push('runOnEdit保留原值，当前RPH处理器未读取它，不提供执行开关。');
    } else {
      definitions = definitions.map(rule => ({ ...rule, integer: true, min: rule.key === 'minDepth' ? -1 : 0, max: 9999 }));
      if (runtimeId === 'agent-tavern') notices.push('显示正则在游玩页处理；旗标写在 findRegex 中。提示词正则与原平台编辑事件仅原生，完整 JSON 保留原值。');
      else {
        definitions.push(bool('markdownOnly', '显示文本处理'), bool('promptOnly', '提示词文本处理'), bool('runOnEdit', '编辑消息时处理'));
        notices.push('两个处理模式独立；同时开启可处理两条路径。旗标写在原findRegex表达式中。');
      }
    }
    if (typeof entry.minDepth === 'number' && typeof entry.maxDepth === 'number' && entry.minDepth > entry.maxDepth)
      notices.push('最小深度大于最大深度，当前范围不产生匹配；不会自动交换数值。');
  } else return { fields: [], notices: [] };
  const fields = definitions.map(rule => {
    const path = rule.path === null ? null : rule.key.split('.');
    let source = path ? read(entry, path) : { present: rule.present, value: rule.value };
    if (!source.present && Object.hasOwn(rule, 'defaultValue')) source = { present: true, value: rule.defaultValue };
    return { ...rule, path, ...source, editable: source.present && !rule.blocked && valid(rule, source.value),
      state: !source.present ? '原键未设置，完整 JSON 可编辑' : !valid(rule, source.value) ? source.value === null ? '原值为null，当前规则不支持继承' : '原值类型或范围异常，完整 JSON 保留' : rule.blocked ? '当前三态保留，完整 JSON 可编辑' : null };
  });
  return { fields, notices };
}

export function applyCardEntryRule({ runtimeId, fieldId, entry, key, value }) {
  const rule = describeCardEntryRules({ runtimeId, fieldId, entry }).fields.find(field => field.key === key);
  if (!rule?.editable || !valid(rule, value)) throw Object.assign(new Error('规则值或原字段不可编辑；原草稿保持，请核对完整 JSON。'), { code: 'NATIVE_CARD_ENTRY_RULE' });
  if (rule.type === 'mode') { entry.markdownOnly = value === 'display'; entry.promptOnly = value === 'prompt'; }
  else { let holder = entry; for (const segment of rule.path.slice(0, -1)) holder = holder[segment]; holder[rule.path.at(-1)] = value; }
  return entry;
}

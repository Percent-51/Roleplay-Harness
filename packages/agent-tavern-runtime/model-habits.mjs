import { clone, failure, object } from './protocol.mjs';

const FAMILY_RULES = Object.freeze({
  deepseek: '围绕眼前的目标写出几次有变化的来回，不越过玩家要做的下一次选择；少用“不是……而是……”对照否定句与复盘腔。',
  gpt: '保持原卡人物语气，不用客服总结、说教收尾或机械列 A/B/C 选项替代真实互动。',
  claude: '守住人物独立判断与原卡允许的锋芒冲突，不用过度礼貌的旁白调解或无条件顺从消解张力。',
  gemini: '用具体动作、神态与对白呈现情绪，不额外追加“她心里想/防线松动了”这类翻译腔旁白，也不替玩家收束决定。',
  qwen: '使用自然紧凑的叙事段落，避免每句强行换行或堆砌排比散文诗腔。',
});

export function normalizeModelHabits(value = false) {
  if (typeof value === 'boolean') return value;
  if (!object(value) || Object.keys(value).some(key => !['enabled', 'family', 'rules'].includes(key)) ||
    typeof value.enabled !== 'boolean' || value.family !== undefined && !Object.hasOwn(FAMILY_RULES, value.family) ||
    value.rules !== undefined && (!Array.isArray(value.rules) || value.rules.some(row => typeof row !== 'string' || !row.trim())))
    throw failure('MODEL_HABITS_INVALID', 'antiModelHabits需要布尔值或enabled、family、rules配置');
  return clone(value);
}

export function applyModelHabits(messages, value, modelSelection) {
  const config = normalizeModelHabits(value);
  if (config === false || config.enabled === false) return messages;
  const id = String(modelSelection?.model ?? '').toLowerCase();
  const family = config.family ?? Object.keys(FAMILY_RULES).find(key => id.includes(key) || key === 'gpt' && /(?:^|\/)o\d/.test(id));
  const rules = [...(family ? [FAMILY_RULES[family]] : []), ...(config.rules ?? [])];
  if (!rules.length) return messages;
  const addition = { role: 'system', content: `【温和文风校正】\n${rules.join('\n')}\n原卡人物、情节和输出协议优先。` };
  const at = messages.findLastIndex(message => message.role === 'user');
  return [...messages.slice(0, at >= 0 ? at : messages.length), addition, ...messages.slice(at >= 0 ? at : messages.length)];
}

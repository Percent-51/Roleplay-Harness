import { clone, failure, object, requireText } from './protocol.mjs';
import { validateWritingPreset } from '../writing-presets/specification.mjs';

export const ENGINE_PRESET_DEFAULTS = Object.freeze({ playerControlMode: 'strict', antiRepetitionLevel: 'mild', directorMode: 'off' });
export const LEGACY_WRITING_DISCIPLINE = Object.freeze([
  '金额加减先算再写；核账发现前轮算错时，直接更正数字，不新编遗失、补款等事件解释差额。',
  '续写前对照最近一次明确写到的物品持有者、位置、剩余量，人物亲历或听说的来源，以及许可期限；变化须贴合剧情。保持角色扮演沉浸，绝不出戏说教或以「抱歉，需要先澄清」打断玩家；遵守原卡明确禁制与客观阻碍，玩家合理切换地点、跳过时间或推进场景时，自然顺着场景衔接演绎，不以「前文不符」生硬拒演。',
  '始终在戏里演绎。遵守作者明确的问答和互动规则；人物按所知与动机行事，愿答就直说，也可试探、撒谎、回避、反问或沉默。',
  '用人物反应、直接结果或相关线索接住玩家的举动。每个动作和对白只演一次，停在可回应的变化，不为收尾另造事件或凑长度。',
  '避免连续复读“不是A，而是B”之类先否定再肯定的叙述句式，用具体行动与对白表达。',
  '不在每轮结尾机械写“等待玩家反应”；让人物按原动机自然推进，停在玩家可回应的现场变化。',
  '开篇直接切入现场变化、器物受力或对方即时反应，不把玩家刚才的话换词重演。',
  '描写随真实因果、人物交锋和局势变化展开；外貌、衣着与环境只在传递新情报、暴露破绽或推进局势时细写，不重复物件或微动作凑字。',
  '停在新信息、新阻力或确需玩家拍板的开口处，末笔落在具象画面、未完成动作或有分量台词上；不作旁白总结、说教或客服式反问。',
  '召回摘要是往事，不是刚才或昨天。只有确切时间依据且在场角色亲历或获知时才写出跨度；依据不清时自然说早先、上次或那回。',
]);

export function normalizeEnginePreset(value = {}) {
  if (!object(value) || Object.keys(value).some(key => ![...Object.keys(ENGINE_PRESET_DEFAULTS), 'writingPreset'].includes(key)))
    throw failure('ENGINE_PRESET_INVALID', 'enginePreset只接受playerControlMode、antiRepetitionLevel、directorMode和writingPreset');
  const result = { ...ENGINE_PRESET_DEFAULTS, ...clone(value) };
  for (const [key, choices] of Object.entries({ playerControlMode: ['strict', 'relaxed'], antiRepetitionLevel: ['off', 'mild', 'strong'], directorMode: ['off', 'subtle', 'active'] }))
    if (!choices.includes(result[key])) throw failure('ENGINE_PRESET_INVALID', `${key}选项无效`);
  if (result.writingPreset !== undefined) {
    if (Array.isArray(result.writingPreset)) {
      result.writingPreset.forEach(row => {
        if (!object(row) || Object.keys(row).some(key => !['id', 'enabled', 'text'].includes(key)) ||
          row.enabled !== undefined && typeof row.enabled !== 'boolean') throw failure('ENGINE_PRESET_INVALID', '自定义风格条目需要text和可选enabled/id');
        requireText(row.text, '自定义风格');
      });
    } else result.writingPreset = validateWritingPreset(result.writingPreset);
  }
  return result;
}

export function enginePreferenceInstructions(preset) {
  const selected = normalizeEnginePreset(preset), rows = [...LEGACY_WRITING_DISCIPLINE];
  rows.push('按原卡视角和人物口吻，顺着玩家的意思演出有来有回的戏。可以顺势补出动作、短句和对变化的反应，尊重沉默、私话和明确的扮演限制。');
  rows.push(selected.playerControlMode === 'relaxed'
    ? '玩家允许适度顺带推进不影响选择的日常动作。'
    : '只展开玩家本次意图。');
  rows.push('新的代价、承诺或分岔留给玩家决定。只说「继续」时，让人物或环境接戏，不代选或代答。');
  if (selected.antiRepetitionLevel === 'strong') rows.push('强防复读：对照最近两轮的对白、动作与收尾；已完成的回应不再演绎，改用与本轮输入直接相关的新变化。');
  if (Array.isArray(selected.writingPreset)) rows.push(...selected.writingPreset.filter(row => row.enabled !== false).map(row => row.text));
  return rows;
}

export function normalizeHotPush(value = {}) {
  if (!object(value) || Object.keys(value).some(key => !['enabled', 'maxEntries', 'maxChars'].includes(key)) ||
    value.enabled !== undefined && typeof value.enabled !== 'boolean') throw failure('HOT_PUSH_INVALID', 'hotPush需要enabled、maxEntries和maxChars');
  const config = { enabled: false, maxEntries: 2, maxChars: 1500, ...value };
  if (!Number.isSafeInteger(config.maxEntries) || config.maxEntries < 1 || config.maxEntries > 2 ||
    !Number.isSafeInteger(config.maxChars) || config.maxChars < 1 || config.maxChars > 1500)
    throw failure('HOT_PUSH_INVALID', '热推最多2条、合计最多1500字');
  return config;
}

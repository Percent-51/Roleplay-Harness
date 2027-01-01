import { hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { novelAiDefaults, novelAiSamplers } from './novelai-catalog.mjs';
import { novelAiPromptDefaults, validNovelAiPromptPreset } from './novelai-prompt-presets.mjs';

export { novelAiDefaults, novelAiSamplers, novelAiModels } from './novelai-catalog.mjs';

const parameterKeys = ['steps', 'sampler', 'scale', 'negativePrompt', 'seed', 'ucPreset', 'cfgRescale'];

export function novelAiPromptPreset(input) {
  const keys = ['enabled', 'artistPreset', 'positivePrefix', 'negativePrefix', 'quality'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !keys.includes(key)))
    throw hostError('MEDIA_INPUT_INVALID', 'NovelAI 画师串设置无效');
  const value = { ...novelAiPromptDefaults, ...input };
  if (!validNovelAiPromptPreset(value))
    throw hostError('MEDIA_INPUT_INVALID', '请选择画师串与质量档位，并填写有效前缀');
  return Object.fromEntries(keys.map(key => [key, value[key]]));
}

export function novelAiParameters(input = {}) {
  for (const key of Object.keys(input)) if (!['model', ...parameterKeys, 'promptPreset'].includes(key))
    throw hostError('MEDIA_INPUT_INVALID', 'NovelAI 参数无效');
  const value = { ...novelAiDefaults, ...input };
  if (typeof value.model !== 'string' || !value.model.trim()
    || !Number.isInteger(value.steps) || value.steps < 1 || value.steps > 50
    || !novelAiSamplers.includes(value.sampler)
    || typeof value.scale !== 'number' || !Number.isFinite(value.scale) || value.scale < 0 || value.scale > 20
    || typeof value.negativePrompt !== 'string'
    || !Number.isInteger(value.seed) || value.seed < -1 || value.seed > 0xffffffff
    || !Number.isInteger(value.ucPreset) || value.ucPreset < 0 || value.ucPreset > 3
    || typeof value.cfgRescale !== 'number' || !Number.isFinite(value.cfgRescale) || value.cfgRescale < 0 || value.cfgRescale > 1)
    throw hostError('MEDIA_INPUT_INVALID', '请检查 NovelAI 模型、步数、采样器、CFG、种子与质量预设');
  return { ...Object.fromEntries(['model', ...parameterKeys].map(key => [key, value[key]])),
    ...(input.promptPreset === undefined ? {} : { promptPreset: novelAiPromptPreset(input.promptPreset) }) };
}

export function normalizeNovelAiPresets(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw hostError('MEDIA_CONFIG_INVALID', 'NovelAI 预设格式无效');
  return value.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || Object.keys(row).some(key => !['presetId', 'name', 'parameters'].includes(key))
      || typeof row.presetId !== 'string' || !row.presetId
      || typeof row.name !== 'string' || !row.name.trim())
      throw hostError('MEDIA_CONFIG_INVALID', 'NovelAI 预设需要名称与参数');
    return { presetId: row.presetId, name: row.name.trim(), parameters: novelAiParameters(row.parameters) };
  });
}

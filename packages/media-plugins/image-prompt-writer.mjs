import { hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { imageStylePresets } from './image-prompt-styles.mjs';

export { imageStylePresets };
export const imagePromptFields = ['主体', '动作', '场景', '光影/氛围', '构图/镜头', '风格', '负面词'];
const englishLabels = ['Subject', 'Action', 'Scene', 'Lighting/Mood', 'Composition/Camera', 'Style', 'Negative Prompt'];

export function imageStyle(value = 'natural') {
  if (!Object.hasOwn(imageStylePresets, value)) throw hostError('MEDIA_INPUT_INVALID', '请选择有效的画面风格预设');
  return { id: value, instruction: imageStylePresets[value] };
}

/** A narrow text-model boundary; the caller supplies only the current turn and optional visual context. */
export async function writeImagePrompt({ generateText, body, visualContext, style = 'natural', signal } = {}) {
  if (typeof generateText !== 'function') throw hostError('MEDIA_PROMPT_MODEL_UNAVAILABLE', '未配置提示词模型');
  const selected = imageStyle(style);
  const system = ['你是配图提示词作者，不续写剧情。根据用户给出的本回合正文，选择一个能够同时成立、最具辨识度的视觉瞬间。',
    '只写当前正文或视觉摘要明确支持的可见事实。地点、人物关系、动作、道具、天气与时段不得改写；不安排未出场人物，不带入其他回合。',
    '去掉对白、心理活动和叙事解释，将它们以外的关键画面转译为可绘制的描述。允许多个正文动作只保留一个定格瞬间，不拼凑互相矛盾的姿势。',
    `风格预设：${selected.instruction}`,
    '只输出以下七段，每段一行，中文标签与顺序固定；各段内容全部使用简洁英文自然语言，以兼容只接受英文的图像模型。不要 JSON、XML、Markdown、引号或解释。负面词只写希望避免的画面问题，不写“无”以外的说明。',
    '主体：出场人物及其有依据的外观与相互位置\n动作：同一瞬间的姿态、表情、手部与道具归属\n场景：地点、时段、天气、关键陈设\n光影/氛围：正文支持的光源、色调与情绪\n构图/镜头：景别、视角、前中后景关系\n风格：把所选风格预设具体化\n负面词：简洁的英文排除词，避免文字、水印、额外肢体、错误道具与串场元素；没有额外依据时写 text, watermark, extra limbs'].join('\n\n');
  const user = `${visualContext?.trim() ? `卡的人设/世界观视觉摘要（仅用于补全已出场对象，不得增加剧情）：\n${visualContext.trim()}\n\n` : ''}本回合正文：\n${body}`;
  const result = await generateText({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    maxTokens: 1400, usageContext: { scope: 'media-image-prompt' }, signal });
  const text = typeof result === 'string' ? result : result?.text;
  if (typeof text !== 'string') throw hostError('MEDIA_PROMPT_MODEL_INVALID', '提示词模型没有返回文字');
  return parseImagePrompt(text);
}

export function parseImagePrompt(value) {
  const text = value.trim().replace(/^```(?:\w+)?\s*/i, '').replace(/\s*```$/, '').trim();
  const english = { '主体': 'Subject', '动作': 'Action', '场景': 'Scene', '光影/氛围': 'Lighting/Mood', '构图/镜头': 'Composition/Camera', '风格': 'Style', '负面词': 'Negative(?: Prompt)?' };
  const match = name => text.match(new RegExp(`(?:^|\\n)\\s*(?:[-*]\\s*)?(?:\\*\\*)?(?:${name.replace('/', '\\/')}|${english[name]})(?:\\*\\*)?\\s*[：:]\\s*([^\\n]*)`, 'i'))?.[1].trim();
  const fields = Object.fromEntries(imagePromptFields.map(name => [name, match(name)]));
  for (const name of imagePromptFields) if (!fields[name] || /[^\x00-\x7f]/.test(fields[name]))
    throw hostError('MEDIA_PROMPT_MODEL_INVALID', `提示词模型的${name}段缺失或不是英文画面描述`);
  return { fields, style: fields['风格'], negative: fields['负面词'],
    positive: imagePromptFields.slice(0, -1).map((name, index) => `${englishLabels[index]}: ${fields[name]}`).join('\n'),
    text: imagePromptFields.map(name => `${name}：${fields[name]}`).join('\n') };
}

export function createConfiguredImagePromptModel({ readMain, readSlots, assertModelSelection, transport } = {}) {
  if (typeof readMain !== 'function' || typeof assertModelSelection !== 'function' || typeof transport?.run !== 'function')
    throw hostError('MEDIA_PROMPT_MODEL_UNAVAILABLE', '提示词模型需要现有文本模型 owner');
  return Object.freeze({
    async generateText(input) {
      const main = await readMain();
      const slots = readSlots ? await readSlots() : { overrides: {} };
      const override = slots.overrides?.auxiliary;
      if (!override) throw hostError('MEDIA_PROMPT_MODEL_UNAVAILABLE', '请先为辅助模型单独选择低价文本模型');
      const modelSelection = { provider: override.provider?.trim() || main?.provider, model: override.model?.trim(),
        ...(override.reasoningEffort ? { reasoningEffort: override.reasoningEffort } : {}) };
      if (modelSelection.provider === main?.provider && modelSelection.model === main?.model?.trim())
        throw hostError('MEDIA_PROMPT_MODEL_UNAVAILABLE', '辅助模型与主模型相同，请选择独立的低价文本模型');
      if (!await assertModelSelection(modelSelection)) throw hostError('MEDIA_PROMPT_MODEL_UNAVAILABLE', '请先配置可用的辅助文本模型');
      return transport.run({ ...input, modelSelection });
    },
  });
}

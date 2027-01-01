import { fields, hostError } from '../desktop-product/batch1-02-host-support.mjs';

export const DEFAULT_TRANSLATION_OPTIONS = Object.freeze({
  direction: 'to-chinese', targetLanguage: 'en', sourceLanguage: 'auto', scope: 'all', view: 'translated', cacheEnabled: true,
});

export function translationOptions(value = {}, current = DEFAULT_TRANSLATION_OPTIONS) {
  fields(value, Object.keys(DEFAULT_TRANSLATION_OPTIONS), 'TRANSLATION_OPTIONS_INVALID');
  const options = { ...current, ...value };
  if (typeof options.targetLanguage === 'string' && /^english$/i.test(options.targetLanguage.trim())) options.targetLanguage = 'en';
  if (!['to-chinese', 'from-chinese'].includes(options.direction)
    || !['body', 'dialogue', 'all'].includes(options.scope)
    || !['original', 'bilingual', 'translated'].includes(options.view)
    || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(options.targetLanguage)
    || !(options.sourceLanguage === 'auto' || /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(options.sourceLanguage))
    || typeof options.cacheEnabled !== 'boolean')
    throw hostError('TRANSLATION_OPTIONS_INVALID', '请选择有效的翻译方向、语言、范围和显示模式');
  if (options.direction === 'from-chinese' && /^zh(?:-|$)/i.test(options.targetLanguage))
    throw hostError('TRANSLATION_OPTIONS_INVALID', '中文 → 外语需要选择非中文目标语言');
  return options;
}

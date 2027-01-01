import { validNovelAiPromptPreset } from './novelai-prompt-presets.mjs';
import { isValidBase64 } from '../compatibility/base64.mjs';
import { imageMediaType } from './image-type.mjs';

const mediaTypes = Object.freeze({
  image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
  audio: ['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/flac'],
});

export const validDisplayRevision = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export function validImagePlacement(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 2 && Object.hasOwn(value, 'displayRevision') && Object.hasOwn(value, 'afterBlockId') &&
    validDisplayRevision(value.displayRevision) &&
    typeof value.afterBlockId === 'string' && /^b(?:0|[1-9][0-9]*)$/.test(value.afterBlockId);
}

/** Public media boundary: no remote URL, HTML, provider configuration or credential fields. */
export function validateMediaAttachment(value) {
  const invalid = () => { throw Object.assign(new Error('消息媒体附件无效'), { code: 'MEDIA_ATTACHMENT_INVALID' }); };
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !['attachmentId', 'kind', 'mediaType', 'bytes', 'url', 'imageOptions', 'speechScope', 'generationParameters', 'placement'].includes(key))
    || typeof value.attachmentId !== 'string' || !value.attachmentId
    || !mediaTypes[value.kind]?.includes(value.mediaType)
    || !Number.isSafeInteger(value.bytes) || value.bytes <= 0
    || typeof value.url !== 'string' || !value.url.startsWith(`data:${value.mediaType};base64,`)) invalid();
  const encoded = value.url.slice(value.url.indexOf(',') + 1);
  if (!isValidBase64(encoded)) invalid();
  const decoded = Buffer.from(encoded, 'base64');
  if (decoded.length !== value.bytes || value.kind === 'image' && imageMediaType(decoded) !== value.mediaType) invalid();
  if (value.imageOptions !== undefined && (value.kind !== 'image' || !value.imageOptions
    || Object.keys(value.imageOptions).some(key => !['resolution', 'aspectRatio'].includes(key))
    || !['1K', '2K'].includes(value.imageOptions.resolution) || !['1:1', '16:9', '9:16', '4:3', '3:4'].includes(value.imageOptions.aspectRatio))) invalid();
  if (value.speechScope !== undefined && (value.kind !== 'audio' || !['full', 'dialogue-inner', 'dialogue', 'thoughts'].includes(value.speechScope))) invalid();
  if (value.placement !== undefined && (value.kind !== 'image' || !validImagePlacement(value.placement))) invalid();
  if (value.generationParameters !== undefined) {
    const row = value.generationParameters, keys = ['provider', 'model', 'prompt', 'negativePrompt', 'width', 'height', 'steps', 'scale', 'sampler', 'ucPreset', 'seed', 'cfgRescale'];
    if (value.kind !== 'image' || !row || Array.isArray(row) || Object.keys(row).some(key => ![...keys, 'promptPreset'].includes(key))
      || keys.some(key => !Object.hasOwn(row, key))
      || ['provider', 'model', 'prompt', 'negativePrompt', 'sampler'].some(key => typeof row[key] !== 'string')
      || ['width', 'height', 'steps', 'seed'].some(key => !Number.isInteger(row[key]))
      || !Number.isInteger(row.ucPreset) || row.ucPreset < 0 || row.ucPreset > 3
      || ['scale', 'cfgRescale'].some(key => typeof row[key] !== 'number' || !Number.isFinite(row[key]))
      || row.width <= 0 || row.height <= 0 || row.steps < 1 || row.seed < 0) invalid();
    if (row.promptPreset !== undefined && !validNovelAiPromptPreset(row.promptPreset)) invalid();
  }
  return { attachmentId: value.attachmentId, kind: value.kind, mediaType: value.mediaType, bytes: value.bytes, url: value.url,
    ...(value.placement ? { placement: { ...value.placement } } : {}),
    ...(value.imageOptions ? { imageOptions: { resolution: value.imageOptions.resolution, aspectRatio: value.imageOptions.aspectRatio } } : {}),
    ...(value.generationParameters ? { generationParameters: { ...value.generationParameters } } : {}),
    ...(value.speechScope ? { speechScope: value.speechScope } : {}) };
}

import { randomInt } from 'node:crypto';
import { readSafeZip } from '../compatibility/charx-and-portable-backup.mjs';
import { hostError } from '../desktop-product/batch1-02-host-support.mjs';

// Protocol references: ST src/endpoints/novelai.js (AGPL-3.0),
// CicaTavern server/media.mjs naiRequest (AGPL-3.0-only); no source copied.
export function novelAiRequest(model, prompt, { width = 1024, height = 1024, steps = 28, scale = 5,
  sampler = 'k_euler_ancestral', negativePrompt = '', seed = -1, ucPreset = 0, cfgRescale = 0 } = {}) {
  const actualSeed = seed === -1 ? randomInt(0, 0x100000000) : seed;
  return { action: 'generate', input: prompt, model, parameters: {
    params_version: 3, width, height, n_samples: 1,
    scale, steps, sampler, noise_schedule: 'karras',
    seed: actualSeed, negative_prompt: negativePrompt, ucPreset,
    qualityToggle: false, cfg_rescale: cfgRescale, sm: false, sm_dyn: false,
    dynamic_thresholding: false, legacy: false, legacy_v3_extend: false,
    deliberate_euler_ancestral_bug: false, prefer_brownian: true,
    characterPrompts: [],
    v4_prompt: { caption: { base_caption: prompt, char_captions: [] }, use_coords: false, use_order: true },
    v4_negative_prompt: { caption: { base_caption: negativePrompt, char_captions: [] }, legacy_uc: false },
  } };
}

// The cunzaijiang relay takes the model at the top level and every image parameter,
// including n_samples, inside `parameters`; the official NovelAI body is not accepted.
// 4.5/5 read the caption from `v4_prompt`; without it the relay returns noise instead of an image.
// k_euler alone degrades scenery prompts to noise, so the request keeps the official
// k_euler_ancestral + karras defaults instead of the relay example's bare k_euler.
export function novelAiProxyRequest(model, prompt, { width = 1024, height = 1024, steps = 28, scale = 5,
  sampler = 'k_euler_ancestral', negativePrompt = '', seed = -1, ucPreset = 0, cfgRescale = 0 } = {}) {
  const actualSeed = seed === -1 ? randomInt(0, 0x100000000) : seed;
  return { model, parameters: {
    n_samples: 1, prompt, width, height, steps, scale, sampler, noise_schedule: 'karras',
    seed: actualSeed, negative_prompt: negativePrompt, ucPreset, cfg_rescale: cfgRescale,
    v4_prompt: { caption: { base_caption: prompt, char_captions: [] }, use_coords: false, use_order: true },
    v4_negative_prompt: { caption: { base_caption: negativePrompt, char_captions: [] }, legacy_uc: false },
  } };
}

export function novelAiImage(bytes) {
  if (bytes.readUInt32LE(0) !== 0x04034b50) return bytes;
  try {
    const image = readSafeZip(bytes).find(entry => /\.(png|jpe?g|webp)$/i.test(entry.id));
    if (image) return image.bytes;
  } catch { /* Malformed provider ZIP is a media-format error, never a log payload. */ }
  throw hostError('MEDIA_FORMAT_INVALID', 'NovelAI 未返回有效图片 ZIP');
}

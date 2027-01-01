// Reference: nai.sta1n.cn app.js artistPresets structure and community tags.
// No website code copied; neutral variants and negative prefixes are project-authored.
export const novelAiArtistPresets = Object.freeze([
  { presetId: 'fresh', label: '清新',
    positivePrefix: '[[[artist:dishwasher1910]]], {{yd_(orange_maru)}}, [artist:ciloranko], [artist:sho_(sho_lwlw)], [ningen mame], soft lighting, year 2024',
    negativePrefix: 'harsh shadows, oversaturated, gritty texture' },
  { presetId: 'comicDoujin', label: '动漫同人',
    positivePrefix: 'modern Japanese anime, official anime art, anime key visual, anime screencap, soft cel shading, soft anime coloring, smooth color transitions, natural skin tones, restrained color palette, slightly desaturated, muted colors, soft ambient lighting, gentle contrast, subtle gradients, subtle bloom, detailed anime background',
    negativePrefix: 'photorealistic, 3d render, rough brush strokes' },
  { presetId: '2.5d', label: '2.5D 写实',
    positivePrefix: '0.9::misaka_12003-gou::, dino_(dinoartforame), wanke, liduke, year 2025, realistic, 4k, textless version, 1.35::realistic material texture::, 1.63::photorealistic::, 1.63::photo(medium)::',
    negativePrefix: 'flat shading, plastic texture, low detail' },
  { presetId: 'smooth25d', label: '2.5D 柔光',
    positivePrefix: 'semi-realistic illustration, soft studio lighting, smooth color gradients, delicate linework, subtle skin texture, muted tones, 1.2::soft focus lighting::',
    negativePrefix: 'harsh contrast, oversaturated, plastic texture' },
  { presetId: 'doujin', label: '同人插画',
    positivePrefix: 'anime fan illustration, expressive character design, dynamic composition, clean ink lines, rich color accents, detailed costume, illustrated background',
    negativePrefix: 'photorealistic, dull colors, stiff pose' },
  { presetId: 'galgame', label: 'Galgame',
    positivePrefix: 'artist:ningen_mame, noyu_(noyu23386566), toosaka asagi, visual novel illustration, detailed location, no text',
    negativePrefix: 'text, interface, speech bubble, photorealistic' },
  { presetId: 'impasto', label: '厚涂插画',
    positivePrefix: 'painterly illustration, impasto, visible brush strokes, layered pigments, textured canvas, expressive edges, dramatic reflected light, rich color harmony',
    negativePrefix: 'cel shading, vector art, plastic texture, sterile rendering' },
].map(row => Object.freeze(row)));

export const novelAiQualityPresets = Object.freeze([
  { quality: 'off', label: '关闭', prefix: '' },
  { quality: 'standard', label: '标准', prefix: 'best quality' },
  { quality: 'high', label: '高', prefix: 'masterpiece, best quality, very aesthetic' },
  { quality: 'ultra', label: '极高', prefix: 'masterpiece, best quality, very aesthetic, absurdres' },
].map(row => Object.freeze(row)));

export const novelAiPromptDefaults = Object.freeze({ enabled: 'off', artistPreset: 'fresh',
  positivePrefix: novelAiArtistPresets[0].positivePrefix, negativePrefix: novelAiArtistPresets[0].negativePrefix, quality: 'high' });

export function validNovelAiPromptPreset(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => ['enabled', 'artistPreset', 'positivePrefix', 'negativePrefix', 'quality'].includes(key))
    && ['on', 'off'].includes(value.enabled)
    && ['custom', ...novelAiArtistPresets.map(row => row.presetId)].includes(value.artistPreset)
    && typeof value.positivePrefix === 'string' && typeof value.negativePrefix === 'string'
    && novelAiQualityPresets.some(row => row.quality === value.quality);
}

/** Treat all weight syntax as text. Nothing inside a prefix is parsed or rewritten. */
export function composeNovelAiPrompt(text, negativePrompt, preset) {
  if (!preset || preset.enabled !== 'on') return { prompt: text, negativePrompt };
  const join = parts => parts.filter(part => part !== '').join(', ');
  return { prompt: join([novelAiQualityPresets.find(row => row.quality === preset.quality).prefix, preset.positivePrefix, text]),
    negativePrompt: join([preset.negativePrefix, negativePrompt]) };
}

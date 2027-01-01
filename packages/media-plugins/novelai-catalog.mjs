export const novelAiSamplers = Object.freeze([
  'k_euler', 'k_euler_ancestral', 'k_dpmpp_2m', 'k_dpmpp_sde',
  'k_dpmpp_2s_ancestral', 'k_dpm_fast', 'ddim',
]);

export const novelAiDefaults = Object.freeze({
  model: 'nai-diffusion-4-5-full', steps: 28, sampler: 'k_euler_ancestral',
  scale: 5, negativePrompt: '', seed: -1, ucPreset: 3, cfgRescale: 0,
});

/** These labels describe the configured relay's billing, not NovelAI's official subscription. */
export const novelAiModels = Object.freeze([
  { model: 'nai-diffusion-4-5-full', label: 'NAI 4.5 Full', billing: '免费或付费，以账户额度为准' },
  { model: 'nai-diffusion-4-5-curated', label: 'NAI 4.5 Curated', billing: '免费或付费，以账户额度为准' },
  { model: 'nai-diffusion-5-full', label: 'NAI 5 Full', billing: '付费额度' },
  { model: 'nai-diffusion-5-curated', label: 'NAI 5 Curated', billing: '付费额度' },
]);

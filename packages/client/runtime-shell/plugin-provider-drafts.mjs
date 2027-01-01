const defaults = {
  translation: {
    'openai-compatible': ['https://api.openai.com/v1', 'gpt-4.1-mini'],
    google: ['https://translate.googleapis.com/translate_a/single', ''],
    libre: ['https://libretranslate.com/translate', ''],
    lingva: ['https://lingva.ml/api/v1', ''],
  },
  image: {
    'openai-compatible': ['https://api.openai.com/v1', 'gpt-image-1'],
    'gpt-image': ['https://api.openai.com/v1', 'gpt-image-1'],
    novelai: ['https://image.novelai.net', 'nai-diffusion-4-5-full'],
    'novelai-proxy': ['', 'nai-diffusion-4-5-full'],
    custom: ['', ''],
  },
};

// Per-window drafts only. Never copy key input, retention or other provider data.
export function createProviderDrafts(kind) {
  const drafts = new Map();
  return {
    remember({ provider, endpoint, model, configured }) {
      drafts.set(provider, { endpoint, model: kind === 'translation' && provider !== 'openai-compatible' ? '' : model,
        configured: Boolean(configured) });
    },
    select(provider) {
      const [endpoint, model] = defaults[kind][provider] ?? ['', ''];
      return { provider, endpoint, model, configured: false, ...drafts.get(provider) };
    },
  };
}

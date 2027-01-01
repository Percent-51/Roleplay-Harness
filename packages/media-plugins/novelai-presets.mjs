import { join } from 'node:path';
import { createAtomicJsonFile, fields, hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { novelAiParameters, normalizeNovelAiPresets } from './novelai-options.mjs';

const presetId = name => `nai-${Buffer.from(name).toString('base64url')}`;

/** Player-owned parameter presets; never stored in a card or a credential record. */
export function createNovelAiPresetStore({ dataRoot }) {
  const storage = createAtomicJsonFile({ file: join(dataRoot, 'media-plugins', 'novelai-presets.json') });
  return Object.freeze({
    async list() { return normalizeNovelAiPresets(await storage.read()); },
    async save(input) {
      fields(input, ['name', 'parameters'], 'MEDIA_CONFIG_INVALID');
      if (typeof input.name !== 'string' || !input.name.trim())
        throw hostError('MEDIA_CONFIG_INVALID', '请填写预设名称');
      const row = { presetId: presetId(input.name.trim()), name: input.name.trim(), parameters: novelAiParameters(input.parameters) };
      await storage.change(current => {
        const presets = normalizeNovelAiPresets(current);
        return { value: [...presets.filter(item => item.presetId !== row.presetId), row], result: true };
      });
      return this.list();
    },
  });
}

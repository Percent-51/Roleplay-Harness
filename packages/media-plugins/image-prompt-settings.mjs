import { join } from 'node:path';
import { createAtomicJsonFile, fields, hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { imageStyle } from './image-prompt-writer.mjs';

const defaults = Object.freeze({ imagePromptMode: 'off', imageStyle: 'natural' });

export function createImagePromptSettings({ dataRoot }) {
  const storage = createAtomicJsonFile({ file: join(dataRoot, 'media-plugins', 'image-prompt.json') });
  const read = async () => {
    const value = await storage.read();
    if (value === undefined) return { ...defaults };
    fields(value, ['imagePromptMode', 'imageStyle'], 'MEDIA_PROMPT_CONFIG_INVALID');
    if (!['off', 'on'].includes(value.imagePromptMode)) throw hostError('MEDIA_PROMPT_CONFIG_INVALID', '画面提示词开关无效');
    imageStyle(value.imageStyle);
    return { imagePromptMode: value.imagePromptMode, imageStyle: value.imageStyle };
  };
  return Object.freeze({ read, async save(input) {
    fields(input, ['imagePromptMode', 'imageStyle'], 'MEDIA_PROMPT_CONFIG_INVALID');
    if (!['off', 'on'].includes(input.imagePromptMode)) throw hostError('MEDIA_PROMPT_CONFIG_INVALID', '画面提示词开关无效');
    imageStyle(input.imageStyle);
    await storage.change(() => ({ value: { imagePromptMode: input.imagePromptMode, imageStyle: input.imageStyle }, result: true }));
    return read();
  } });
}

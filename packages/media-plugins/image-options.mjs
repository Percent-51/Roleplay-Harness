import { hostError } from '../desktop-product/batch1-02-host-support.mjs';

const sizes = {
  '1:1': [1024, 1024], '16:9': [1024, 576], '9:16': [576, 1024],
  '4:3': [1024, 768], '3:4': [768, 1024],
};

// NovelAI rejects any canvas above 3,145,728 px (2048×1536) with "native estimate
// invalid dimensions"; 2K therefore uses the largest 64-aligned size under that cap.
const novelAiSizes = {
  '1:1': [1728, 1728], '16:9': [2048, 1152], '9:16': [1152, 2048],
  '4:3': [2048, 1536], '3:4': [1536, 2048],
};

export function imageOptions({ count = 1, resolution = '1K', aspectRatio = '1:1' } = {}) {
  if (!Number.isInteger(count) || count < 1 || count > 4 || !['1K', '2K'].includes(resolution) || !Object.hasOwn(sizes, aspectRatio))
    throw hostError('MEDIA_INPUT_INVALID', '请选择 1–4 张、1K/2K 与有效比例');
  const scale = resolution === '2K' ? 2 : 1, [width, height] = sizes[aspectRatio].map(value => value * scale);
  return { count, resolution, aspectRatio, width, height };
}

/** The provider's own pixel grid for the same 1K/2K + ratio choice. */
export function providerTarget(row, options) {
  return row.provider === 'novelai' || row.provider === 'novelai-proxy'
    ? (options.resolution === '2K' ? novelAiSizes : sizes)[options.aspectRatio]
    : [options.width, options.height];
}

export function assertImageSupport(row, options) {
  // These models publish fixed dimensions; nearby aspect ratios are not the requested ratios.
  if (row.provider !== 'novelai' && /^(?:gpt-image-1(?:\.5|-mini)?|dall-e-[23])$/.test(row.model)
    && (options.resolution !== '1K' || options.aspectRatio !== '1:1'))
    throw hostError('MEDIA_PARAMETER_UNSUPPORTED', '该服务不支持所选清晰度或比例');
}

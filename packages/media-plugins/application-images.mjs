import { isDeepStrictEqual } from 'node:util';
import { hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { validateMediaAttachment } from './attachment.mjs';
import { assertImageConfigured, createOpenAiMediaProvider } from './openai-compatible.mjs';
import { novelAiParameters, novelAiSamplers } from './novelai-options.mjs';
import { composeNovelAiPrompt } from './novelai-prompt-presets.mjs';

const stale = () => hostError('MEDIA_APPLICATION_STALE', '配图服务或权限已变化，请重新打开应用后确认。');
const unresolved = () => hostError('MEDIA_APPLICATION_UNRESOLVED', '这张图已登记但没有可用结果。请先核对配图服务记录和费用，回看不会再次生成。');
const unsupported = () => hostError('MEDIA_PARAMETER_UNSUPPORTED', '当前配图服务不支持这组画幅或参数，请检查配图设置。');

// A named orientation is not a resolution. Only adapt it to the player's
// selected service; never substitute a square for a portrait or landscape.
function canvas(row, size, notices) {
  const direction = { portrait: [832, 1216], landscape: [1216, 832], square: [1024, 1024] };
  let [width, height] = Object.hasOwn(direction, size) ? direction[size] : size.split('x').map(Number);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 64 || height < 64 ||
      width % 64 || height % 64 || width * height > 3145728) throw unsupported();
  const gpt = /^gpt-image-1(?:\.5|-mini)?$/.test(row.model);
  if (gpt || /^dall-e-[23]$/.test(row.model)) {
    if (row.model === 'dall-e-2' && width !== height) throw unsupported();
    const long = gpt ? 1536 : 1792;
    const target = width === height ? [1024, 1024] : width < height ? [1024, long] : [long, 1024];
    if (!Object.hasOwn(direction, size) && (target[0] !== width || target[1] !== height))
      notices.push('原画幅 ' + width + '×' + height + '，按所选模型调整为 ' + target.join('×') + '。');
    [width, height] = target;
  }
  return { width, height, count: 1 };
}

function applicationPlan(row, intent) {
  const provider = row.provider ?? 'openai-compatible', model = row.model;
  const notices = [];
  const pixels = canvas(row, intent.size, notices);
  const image = { provider, model, ...pixels, notices };
  if (intent.model && intent.model !== model) notices.push('使用你选择的模型，不切换到作品指定的模型。');
  const text = [intent.artist, intent.prompt].filter(Boolean).join(', ');
  const options = { applicationPixels: pixels };
  let preview = text;
  if (provider === 'novelai' || provider === 'novelai-proxy') {
    const params = { ...row.novelAiParameters, model };
    for (const field of ['steps', 'seed', 'scale']) if (intent[field] !== undefined) params[field] = intent[field];
    if (intent.cfg !== undefined) params.cfgRescale = intent.cfg;
    if (intent.negativePrompt) params.negativePrompt = [params.negativePrompt, intent.negativePrompt].filter(Boolean).join(', ');
    if (novelAiSamplers.includes(intent.sampler)) params.sampler = intent.sampler;
    else if (intent.sampler) notices.push('作品的采样器不可用，改用配图设置中的采样器。');
    if (intent.noiseSchedule && intent.noiseSchedule !== 'karras') notices.push('当前服务仅使用 karras 噪声调度。');
    const p = options.novelAiParameters = novelAiParameters(params);
    const composed = composeNovelAiPrompt(text, p.negativePrompt, p.promptPreset);
    preview = composed.prompt + (composed.negativePrompt ? '\n\n负面提示：' + composed.negativePrompt : '') +
      '\n\n' + p.sampler + ' · ' + p.steps + ' 步 · 引导 ' + p.scale + ' · CFG 重缩放 ' + p.cfgRescale +
      ' · 种子 ' + (p.seed === -1 ? '随机' : p.seed);
  } else {
    if (intent.negativePrompt) notices.push('此接口不能单独发送负面提示词。');
    if (intent.seed !== undefined) notices.push('此接口不能指定种子。');
    if (intent.steps !== undefined || intent.sampler || intent.scale !== undefined || intent.cfg !== undefined || intent.noiseSchedule)
      notices.push('此接口不传步数、采样器、引导和噪声设置。');
  }
  return { options, image, text, preview };
}

// Reuse the archive's media store. An empty, stamped entry is a charge fence:
// a crash, cancellation or incomplete response cannot turn a lookup into a retry.
export function createApplicationImages({ storage, keyOf, settings, credentialReference, enabled, epoch, generate }) {
  async function configured() {
    if (!enabled()) throw hostError('MEDIA_IMAGE_DISABLED', '请先开启剧情配图，再重新打开应用。');
    const { image } = await settings.readProviders();
    await assertImageConfigured(image, credentialReference);
    createOpenAiMediaProvider({ providers: { image } });
    return image;
  }
  async function ready() {
    const initial = epoch();
    try { await configured(); return enabled() && initial === epoch(); }
    catch { return false; }
  }
  const imageKey = (scope, source, reference) => keyOf(scope, JSON.stringify(['application-image', source, reference]));
  async function mode(scope, source) {
    if (await ready()) return 'create';
    // Only a completed image in this application's own archive permits the
    // offline marker. A pending reservation is never evidence of a picture.
    for (const [key, entry] of Object.entries(await storage.read() ?? {})) {
      if (!entry?.stamp || entry.attachments?.length !== 1 || entry.attachments[0]?.kind !== 'image' ||
          typeof entry.source !== 'string' || !/^rph-image:[0-9a-f]{64}$/.test(entry.source) ||
          key !== imageKey(scope, source, entry.source)) continue;
      try { validateMediaAttachment(entry.attachments[0]); }
      catch (error) { if (error.code === 'MEDIA_ATTACHMENT_INVALID') continue; throw error; }
      return 'gallery';
    }
  }
  async function prepare({ scope, source, reference, intent, requestId }) {
    const key = imageKey(scope, source, reference);
    const saved = (await storage.read())?.[key];
    if (saved) {
      if (saved.source !== reference || !saved.stamp || saved.attachments?.length !== 1) throw unresolved();
      const attachment = validateMediaAttachment(saved.attachments[0]);
      if (attachment.kind !== 'image') throw unresolved();
      return { status: 'attached', image: attachment.url };
    }
    if (!intent || intent.readOnly) return { status: 'missing' };
    const revision = epoch(), row = await configured();
    const { text, preview, image, options } = applicationPlan(row, intent);
    const check = () => { if (!enabled() || epoch() !== revision) throw stale(); };
    check();
    return {
      image, preview, revision, steps: options.novelAiParameters?.steps,
      async current() {
        check();
        const actual = await configured();
        check();
        return isDeepStrictEqual(actual, row);
      },
      async render(signal, verify) {
        const entry = { source: reference, stamp: requestId, attachments: [] };
        await storage.change(async (entries = {}) => {
          if (Object.hasOwn(entries, key)) throw unresolved();
          await verify();
          return { value: { ...entries, [key]: entry } };
        });
        await verify();
        const result = await generate(text, revision, options, signal);
        signal.throwIfAborted();
        check();
        if (result.error) throw hostError(result.error.code, result.error.message + '。请核对配图服务记录和费用，未自动重试。');
        if (result.attachments?.length !== 1 || result.attachment.kind !== 'image') throw unresolved();
        // Neither the author's request nor the player's private prompt preset
        // belongs in the application's copy or in the portable attachment.
        const { attachmentId, kind, mediaType, bytes, url } = result.attachment;
        const attachment = { attachmentId, kind, mediaType, bytes, url };
        await storage.change(async entries => {
          if (!isDeepStrictEqual(entries?.[key], entry)) throw stale();
          await verify();
          return { value: { ...entries, [key]: { ...entry, attachments: [attachment] } } };
        });
        await verify();
        return { image: url };
      },
    };
  }
  return Object.freeze({ ready, mode, prepare });
}

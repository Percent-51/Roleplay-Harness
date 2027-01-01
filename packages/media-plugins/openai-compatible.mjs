import { hostError, fields } from '../desktop-product/batch1-02-host-support.mjs';
import { novelAiRequest, novelAiProxyRequest, novelAiImage } from './novelai.mjs';
import { assertImageSupport, providerTarget } from './image-options.mjs';
import { rasterSize } from './raster-size.mjs';
import { novelAiParameters } from './novelai-options.mjs';
import { composeNovelAiPrompt } from './novelai-prompt-presets.mjs';
import { imageMediaType } from './image-type.mjs';
import { createSpeechAdapter, TTS_PROVIDERS } from './tts-provider.mjs';
import { diagnosticCopy, responseBytes, safeError, withDeadline } from './provider-boundary.mjs';

const quotaCodes = ['insufficient_quota', 'insufficient_user_quota', 'quota_exceeded', 'billing_hard_limit_reached', 'credit_balance_exhausted'];
const providerError = (status, detail) => {
  const message = typeof detail?.message === 'string' ? detail.message : '';
  if (detail?.code === 'model_not_found' || detail?.type === 'model_not_found'
    || /model_not_found|no available channel for model|not supported by any configured/i.test(message))
    return hostError('MEDIA_MODEL_NOT_FOUND', '服务没有这个模型，请检查模型 ID');
  if (status === 402 || quotaCodes.includes(detail?.code) || /(?:not enough|insufficient).*(?:anlas|credits|quota)/i.test(message))
    return hostError('MEDIA_QUOTA_EXCEEDED', '该模型需付费额度，或当前免费额度已用完');
  if (status === 429) return hostError('MEDIA_RATE_LIMITED', '媒体服务请求过于频繁');
  if (status === 401 || status === 403) return hostError('MEDIA_AUTH_FAILED', '媒体服务凭据无效或无权访问');
  if ((status === 400 || status === 422) && /invalid dimensions|dimension|unsupported size|width|height|resolution/i.test(message))
    return hostError('MEDIA_PARAMETER_UNSUPPORTED', '该服务不支持所选尺寸，请检查清晰度与比例');
  if (status === 400 || status === 422) return hostError('MEDIA_FORMAT_INVALID', '服务未接受参数，请检查模型、音色与接口协议');
  return hostError('MEDIA_PROVIDER_FAILED', '媒体服务生成失败');
};

function mediaResult(kind, data) {
  const prefix = data.toString('ascii', 0, 4);
  let mediaType;
  if (kind === 'image') {
    mediaType = imageMediaType(data);
  } else {
    if (data.toString('ascii', 0, 3) === 'ID3' || data[0] === 255 && (data[1] & 224) === 224) mediaType = 'audio/mpeg';
    else if (prefix === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE') mediaType = 'audio/wav';
    else if (prefix === 'OggS') mediaType = 'audio/ogg';
    else if (prefix === 'fLaC') mediaType = 'audio/flac';
    else if (data.toString('ascii', 4, 8) === 'ftyp') mediaType = 'audio/mp4';
  }
  if (!mediaType) throw hostError('MEDIA_FORMAT_INVALID', '媒体服务未返回有效图片或音频');
  return { kind, mediaType, data };
}

export async function assertImageConfigured(row, credentialReference) {
  if (!row || !credentialReference || !(await credentialReference.describe(row.credentialReference)).configured)
    throw hostError('MEDIA_NOT_CONFIGURED', '未配置服务');
}

/** Host-only provider. Requests can supply text, never an endpoint, headers or key. */
export function createOpenAiMediaProvider({ providers = {}, credentialReference, fetchImpl = globalThis.fetch,
  timeoutMs = 600_000, maxResponseBytes = 64 * 1024 * 1024 } = {}) {
  fields(providers, ['image', 'tts'], 'MEDIA_CONFIG_INVALID');
  const configured = {};
  for (const [kind, row] of Object.entries(providers)) {
    fields(row, ['provider', 'endpoint', 'baseURL', 'model', 'credentialReference', ...(kind === 'tts' ? ['voice', 'dialogueOnly'] : ['novelAiParameters'])], 'MEDIA_CONFIG_INVALID');
    const provider = row.provider ?? 'openai-compatible';
    if (!(kind === 'image' ? ['openai-compatible', 'novelai', 'novelai-proxy', 'gpt-image', 'custom'] : TTS_PROVIDERS).includes(provider))
      throw hostError('MEDIA_CONFIG_INVALID', '媒体服务商无效');
    let url;
    try { url = new URL(row.endpoint ?? row.baseURL); } catch { throw hostError('MEDIA_CONFIG_INVALID', '请填写完整的 HTTP(S) 媒体接口地址'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash
      || typeof row.model !== 'string' || !row.model.trim()
      || typeof row.credentialReference !== 'string' || !row.credentialReference.trim()
      || kind === 'tts' && (typeof row.voice !== 'string' || !row.voice.trim()))
      throw hostError('MEDIA_CONFIG_INVALID', '媒体服务需要无凭据接口、模型和宿主凭据引用');
    configured[kind] = { ...row, provider, endpoint: url.href.replace(/\/$/, '') };
  }
  const secrets = new WeakMap();
  const request = (input, action) => withDeadline('MEDIA', timeoutMs, input.signal, async signal => {
    const keys = new Set();
    secrets.set(signal, keys);
    try { return await action({ ...input, signal }); }
    catch (error) { throw safeError(error, keys); }
    finally { secrets.delete(signal); }
  });
  const fetchMedia = async (url, init) => {
    const { signal } = init;
    signal.throwIfAborted();
    const headers = new Headers(init.headers);
    const keys = secrets.get(signal);
    for (const name of ['authorization', 'xi-api-key', 'ocp-apim-subscription-key']) {
      const value = headers.get(name);
      if (value) keys.add(value.replace(/^Bearer /i, ''));
    }
    let response, bytes;
    try {
      response = await fetchImpl(url, init);
      bytes = await responseBytes(response, { signal, maxBytes: maxResponseBytes, prefix: 'MEDIA' });
    } catch (cause) {
      if (signal.aborted) throw signal.reason;
      if (cause?.code === 'MEDIA_RESPONSE_TOO_LARGE') throw cause;
      throw Object.assign(hostError('MEDIA_NETWORK_FAILED', '媒体服务连接失败，请检查网络与接口地址'), { cause });
    }
    const error = reason => Object.assign(reason, { status: response.status, responseText: bytes.toString('utf8') });
    const json = () => {
      try { return JSON.parse(bytes.toString('utf8')); }
      catch { throw error(hostError('MEDIA_FORMAT_INVALID', '媒体服务未返回有效 JSON')); }
    };
    if (!response.ok) {
      let value;
      try { value = JSON.parse(bytes.toString('utf8')); } catch { /* HTTP 状态与脱敏原文仍可用。 */ }
      const detail = value?.error ?? value?.detail ?? value;
      return { ok: false, status: response.status, detail: typeof detail === 'string' ? { message: detail } : detail, error };
    }
    if (/^text\/html\b/i.test(response.headers.get('content-type') ?? '') || /^\s*<(?:!doctype|html)\b/i.test(bytes.toString('utf8', 0, 128)))
      throw error(hostError('MEDIA_FORMAT_INVALID', '媒体服务返回了 HTML 页面'));
    const binary = decode => {
      try { return decode(bytes); }
      catch (cause) {
        if (/^(?:text\/|application\/json)/i.test(response.headers.get('content-type') ?? '')) throw error(cause);
        throw cause;
      }
    };
    return { ok: true, status: response.status, headers: response.headers, bytes, json, error, binary };
  };
  const speech = createSpeechAdapter({ row: configured.tts, credentialReference, fetchMedia, providerError, mediaResult });
  return Object.freeze({
    listVoices: (input = {}) => request(input, async ({ signal }) => diagnosticCopy(await speech.listVoices({ signal }), secrets.get(signal))),
    generate: input => request(input, generate),
  });
  async function generate({ kind, text, signal, imageOptions, applicationPixels, negativePrompt, novelAiParameters: suppliedNovelAiParameters }) {
    if (kind === 'tts') return speech.generate({ text, signal });
    const row = configured[kind];
    await assertImageConfigured(row, credentialReference);
    if (imageOptions) assertImageSupport(row, imageOptions);
    const isNovelAi = kind === 'image' && ['novelai', 'novelai-proxy'].includes(row.provider);
    const playerNegative = suppliedNovelAiParameters?.negativePrompt ?? row.novelAiParameters?.negativePrompt;
    const novelParameters = isNovelAi ? novelAiParameters({ model: row.model, ...row.novelAiParameters, ...suppliedNovelAiParameters,
      ...(negativePrompt !== undefined && !playerNegative ? { negativePrompt } : {}) }) : undefined;
    const { model: _model, promptPreset, ...novelFields } = novelParameters ?? {};
    const composed = isNovelAi ? composeNovelAiPrompt(text, novelFields.negativePrompt, promptPreset) : { prompt: text };
    const target = applicationPixels ? [applicationPixels.width, applicationPixels.height]
      : imageOptions ? providerTarget(row, imageOptions) : undefined;
    const single = row.provider === 'novelai' || row.provider === 'novelai-proxy' || row.model === 'dall-e-3';
    const count = imageOptions?.count ?? 1, perRequest = single ? 1 : count;
    const url = row.endpoint + (row.provider === 'custom' ? '' : ['novelai', 'novelai-proxy'].includes(row.provider) ? '/ai/generate-image'
      : '/images/generations');
    const media = [];
    for (let index = 0; index < (single ? count : 1); index++) {
      signal?.throwIfAborted();
      const novelOptions = { ...novelFields, ...(isNovelAi ? { negativePrompt: composed.negativePrompt } : {}),
        ...(target ? { width: target[0], height: target[1] } : {}) };
      const body = row.provider === 'novelai' ? novelAiRequest(row.model, composed.prompt, novelOptions)
        : row.provider === 'novelai-proxy' ? novelAiProxyRequest(row.model, composed.prompt, novelOptions)
        : { model: row.model, prompt: text, n: perRequest, ...(target ? { size: `${target[0]}x${target[1]}` } : {}) };
      const response = await credentialReference.withAuthorizedRequest({ reference: row.credentialReference,
        init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal } },
      init => fetchMedia(url, { ...init, redirect: 'error' }));
      if (!response.ok) {
        const { detail } = response;
        const error = providerError(response.status, detail);
        // The NovelAI relay answers non-ASCII prompts with a 502 "native upstream returned HTTP 400";
        // English prompts succeed, so report the prompt language instead of a generic provider failure.
        if (kind === 'image' && ['novelai', 'novelai-proxy'].includes(row.provider) && /[^\x00-\x7f]/.test(text)
          && detail?.code === 'invalid_request' && error.code === 'MEDIA_PROVIDER_FAILED')
          throw response.error(hostError('MEDIA_PROMPT_REJECTED', '该 NovelAI 服务只接受英文提示词，请改用英文描述'));
        if (imageOptions && error.code === 'MEDIA_FORMAT_INVALID')
          throw response.error(hostError('MEDIA_PARAMETER_UNSUPPORTED', '该服务不支持所选参数，请检查清晰度、比例、张数与模型'));
        throw response.error(error);
      }
      if (row.provider === 'novelai' || row.provider === 'novelai-proxy') {
        const { bytes } = response;
        if (bytes.length < 4) throw response.error(hostError('MEDIA_FORMAT_INVALID', 'NovelAI 图片响应为空'));
        media.push({ ...response.binary(data => mediaResult('image', novelAiImage(data))), generationParameters: {
          provider: row.provider, ...novelParameters, prompt: composed.prompt, negativePrompt: composed.negativePrompt,
          width: body.parameters.width, height: body.parameters.height, seed: body.parameters.seed,
        } });
        continue;
      }
      if (row.provider === 'custom' && response.headers.get('content-type')?.startsWith('image/')) {
        if (perRequest !== 1) throw hostError('MEDIA_PARAMETER_UNSUPPORTED', '该服务不支持多张图片响应');
        media.push(mediaResult('image', response.bytes));
        continue;
      }
      const result = response.json();
      if (result?.error) throw response.error(providerError(response.status, result.error));
      if (!Array.isArray(result?.data) || !result.data.length || (imageOptions || applicationPixels) && result.data.length !== perRequest)
        throw hostError(imageOptions ? 'MEDIA_PARAMETER_UNSUPPORTED' : 'MEDIA_FORMAT_INVALID',
          imageOptions ? '该服务不支持所选张数，返回图片数量不符' : '媒体服务未返回有效图片');
      for (const image of imageOptions ? result.data : result.data.slice(0, 1)) {
        if (typeof image?.b64_json === 'string' && image.b64_json) {
          media.push(mediaResult('image', Buffer.from(image.b64_json, 'base64')));
          continue;
        }
        if (typeof image?.url === 'string') {
          // A card is never a download proxy. Only the player's configured
          // generation endpoint is contacted on the in-application path.
          if (applicationPixels) throw hostError('MEDIA_FORMAT_INVALID', '需要直接返回图片文件的配图服务');
          let url;
          try { url = new URL(image.url); } catch { throw hostError('MEDIA_FORMAT_INVALID', '媒体服务未返回有效图片地址'); }
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
            throw hostError('MEDIA_FORMAT_INVALID', '媒体服务未返回有效图片');
          // Generated URLs may be signed; fetch without forwarding the provider credential.
          const download = await fetchMedia(url.href, { signal, redirect: 'error' });
          if (!download.ok) throw download.error(providerError(download.status, download.detail));
          media.push(download.binary(data => mediaResult('image', data)));
          continue;
        }
        throw hostError('MEDIA_FORMAT_INVALID', '媒体服务未返回有效图片');
      }
    }
    if (target) for (const image of media) {
      const size = rasterSize(image.data, image.mediaType);
      if (!size) throw hostError('MEDIA_FORMAT_INVALID', '无法读取服务返回图片的尺寸');
      const actualRatio = size[0] / Math.max(1, size[1]);
      const targetRatio = target[0] / Math.max(1, target[1]);
      const sameAspect = Math.abs(actualRatio - targetRatio) <= 0.12;
      const meetsMinEdge = Math.max(size[0], size[1]) >= Math.min(target[0], target[1]) * 0.75;
      if (!sameAspect || !meetsMinEdge)
        throw Object.assign(hostError('MEDIA_PARAMETER_UNSUPPORTED', '该服务不支持所选清晰度或比例，返回图片尺寸不符'),
          { requestedPixels: target, returnedPixels: size });
    }
    return imageOptions ? { ...media[0], media } : media[0];
  }
}

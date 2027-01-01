import { join } from 'node:path';
import { createAtomicJsonFile, fields, hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { createOpenAiMediaProvider } from './openai-compatible.mjs';
import { TTS_PROVIDERS } from './tts-provider.mjs';
import { credentialCall } from './provider-boundary.mjs';
import { novelAiParameters } from './novelai-options.mjs';

const choices = { image: ['openai-compatible', 'novelai', 'novelai-proxy', 'gpt-image', 'custom'], tts: TTS_PROVIDERS };

/** Only the authenticated settings service receives key drafts. Stored JSON contains references. */
export function createMediaSettings({ dataRoot, providers = {}, credentialReference }) {
  const storage = createAtomicJsonFile({ file: join(dataRoot, 'media-plugins/providers.json') });
  const readProviders = async () => ({ ...providers, ...(await storage.read()) });
  return Object.freeze({ readProviders,
    async read() {
      const rows = await readProviders();
      return { providers: await Promise.all(['image', 'tts'].map(async kind => {
        const row = rows[kind], metadata = row && credentialReference
          ? await credentialCall(() => credentialReference.describe(row.credentialReference)) : { configured: false };
        return { kind, provider: row?.provider ?? 'openai-compatible', endpoint: row?.endpoint ?? row?.baseURL ?? '',
          model: row?.model ?? '', ...(kind === 'tts' ? { voice: row?.voice ?? '', dialogueOnly: Boolean(row?.dialogueOnly) } : {}),
          ...(kind === 'image' && ['novelai', 'novelai-proxy'].includes(row?.provider)
            ? { novelAiParameters: novelAiParameters({ model: row.model, ...row.novelAiParameters }) } : {}),
          keyState: metadata.configured ? 'configured' : 'unconfigured', credentialRetention: metadata.credentialRetention ?? 'process' };
      })), credentialRetentionOptions: credentialReference?.set ? ['process', 'machine'] : [] };
    },
    async save(input) {
      fields(input, ['kind', 'provider', 'endpoint', 'model', 'voice', 'dialogueOnly', 'key', 'retention', 'novelAiParameters'], 'MEDIA_CONFIG_INVALID');
      if (!choices[input.kind]?.includes(input.provider) || input.kind === 'image' && (input.voice !== undefined || input.dialogueOnly !== undefined))
        throw hostError('MEDIA_CONFIG_INVALID', '请选择图片或语音服务商');
      if (input.dialogueOnly !== undefined && typeof input.dialogueOnly !== 'boolean')
        throw hostError('MEDIA_CONFIG_INVALID', 'dialogueOnly 须为布尔值');
      if (!credentialReference?.set) throw hostError('MEDIA_CREDENTIAL_UNAVAILABLE', '宿主尚未提供媒体凭据保存入口');
      const retention = input.retention ?? 'process';
      if (!['process', 'machine'].includes(retention) || input.key !== undefined
        && (typeof input.key !== 'string' || input.key && !/^[\x21-\x7e]{3,}$/.test(input.key)))
        throw hostError('MEDIA_CONFIG_INVALID', '请填写密钥本身，并选择凭据保留方式');
      const row = { provider: input.provider, endpoint: input.endpoint, model: input.model,
        credentialReference: `media:${input.kind}:${input.provider}`, ...(input.kind === 'tts' ? { voice: input.voice, ...(input.dialogueOnly !== undefined ? { dialogueOnly: input.dialogueOnly } : {}) } : {}),
        ...(input.kind === 'image' && ['novelai', 'novelai-proxy'].includes(input.provider)
          ? { novelAiParameters: novelAiParameters({ model: input.model, ...input.novelAiParameters }) } : {}) };
      // Validate at the configuration boundary, using the same owning protocol as dispatch.
      createOpenAiMediaProvider({ providers: { [input.kind]: row } });
      await storage.change(async current => {
        if (input.key) await credentialCall(() => credentialReference.set(row.credentialReference, input.key, retention), input.key);
        return { value: { ...current, [input.kind]: row }, result: true };
      });
      return this.read();
    },
    async clearKey(input) {
      fields(input, ['kind'], 'MEDIA_CONFIG_INVALID');
      if (!choices[input.kind]) throw hostError('MEDIA_CONFIG_INVALID', '请选择图片或语音');
      if (!credentialReference?.clear) throw hostError('MEDIA_CREDENTIAL_UNAVAILABLE', '宿主尚未提供媒体凭据清除入口');
      const row = (await readProviders())[input.kind];
      if (row) await credentialCall(() => credentialReference.clear(row.credentialReference));
      return this.read();
    },
  });
}

import { join } from 'node:path';
import { createAtomicJsonFile, fields, hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { translationOptions } from './options.mjs';
import { translationProviderConfiguration } from './provider.mjs';
import { credentialCall } from '../media-plugins/provider-boundary.mjs';

export function createTranslationSettings({ dataRoot, credentialReference }) {
  const storage = createAtomicJsonFile({ file: join(dataRoot, 'translation-plugin/settings.json') });
  const load = async () => (await storage.read()) ?? { options: translationOptions() };
  const read = async () => {
    const value = await load(), row = value.provider;
    const metadata = row?.credentialReference && credentialReference
      ? await credentialCall(() => credentialReference.describe(row.credentialReference)) : { configured: false, credentialRetention: 'process' };
    return { options: value.options, provider: row ? { provider: row.provider, endpoint: row.endpoint, model: row.model ?? '',
      keyState: metadata.configured ? 'configured' : 'unconfigured', credentialRetention: metadata.credentialRetention } : null,
    credentialRetentionOptions: credentialReference?.set ? ['process', 'machine'] : [] };
  };
  return Object.freeze({ load, read,
    async saveProvider(input) {
      fields(input, ['provider', 'endpoint', 'model', 'key', 'retention'], 'TRANSLATION_CONFIG_INVALID');
      const retention = input.retention ?? 'process';
      if (!['process', 'machine'].includes(retention) || input.key !== undefined && (typeof input.key !== 'string' || !input.key))
        throw hostError('TRANSLATION_CONFIG_INVALID', '请填写密钥本身，并选择凭据保留方式');
      if (input.key !== undefined && !['openai-compatible', 'libre'].includes(input.provider))
        throw hostError('TRANSLATION_CONFIG_INVALID', '该免费接口不使用 API Key');
      const row = translationProviderConfiguration({ provider: input.provider, endpoint: input.endpoint,
        ...(input.model === undefined ? {} : { model: input.model }), credentialReference: `translation:${input.provider}` });
      if (input.key !== undefined && !credentialReference?.set)
        throw hostError('TRANSLATION_CREDENTIAL_UNAVAILABLE', '当前环境无法保存翻译 API Key。');
      await storage.change(async current => {
        if (input.key !== undefined) await credentialCall(() => credentialReference.set(row.credentialReference, input.key, retention), input.key);
        return { value: { ...current, options: current?.options ?? translationOptions(), provider: row }, result: true };
      });
      return read();
    },
    async saveOptions(input) {
      await storage.change(current => ({ value: { ...current, options: translationOptions(input, current?.options ?? translationOptions()) }, result: true }));
      return read();
    },
    async clearKey(input = {}) {
      fields(input, [], 'TRANSLATION_CONFIG_INVALID');
      if (!credentialReference?.clear) throw hostError('TRANSLATION_CREDENTIAL_UNAVAILABLE', '当前环境无法清除翻译 API Key。');
      const row = (await load()).provider;
      if (row) await credentialCall(() => credentialReference.clear(row.credentialReference));
      return read();
    },
  });
}

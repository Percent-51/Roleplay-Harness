import { mkdir, readFile, open, rename, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { credentialCall, diagnosticCopy, redactText } from '../media-plugins/provider-boundary.mjs';

export const VISION_BRIDGE_PROVIDERS = Object.freeze(['openai-compatible', 'gemini', 'anthropic']);
export const VISION_BRIDGE_STRATEGIES = Object.freeze(['auto-when-text-only', 'always', 'off']);
export const DEFAULT_VISION_BRIDGE_SETTINGS = Object.freeze({ enabled: false, strategy: 'auto-when-text-only',
  provider: 'openai-compatible', endpoint: '', model: '', credentialReference: '' });
const configFields = Object.keys(DEFAULT_VISION_BRIDGE_SETTINGS);
const writes = new Map();

export const visionBridgeError = (code, message) => Object.assign(new Error(message), { code });
export function assertVisionBridgeFields(value, allowed, code = 'VISION_BRIDGE_CONFIG_INVALID') {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key)))
    throw visionBridgeError(code, '参数必须是对象，且不能包含未声明字段');
}

export function visionBridgeConfiguration(value = {}) {
  assertVisionBridgeFields(value, configFields);
  const config = { ...DEFAULT_VISION_BRIDGE_SETTINGS, ...value };
  if (typeof config.enabled !== 'boolean' || !VISION_BRIDGE_STRATEGIES.includes(config.strategy)
    || !VISION_BRIDGE_PROVIDERS.includes(config.provider)
    || ['endpoint', 'model', 'credentialReference'].some(key => typeof config[key] !== 'string'))
    throw visionBridgeError('VISION_BRIDGE_CONFIG_INVALID', '视觉桥开关、策略、服务类型或配置字段无效');
  for (const key of ['endpoint', 'model', 'credentialReference']) config[key] = config[key].trim();
  if (config.endpoint) {
    let endpoint;
    try { endpoint = new URL(config.endpoint); }
    catch { throw visionBridgeError('VISION_BRIDGE_CONFIG_INVALID', '视觉桥需要完整的 HTTP(S) 接口地址'); }
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
      throw visionBridgeError('VISION_BRIDGE_CONFIG_INVALID', '接口地址不能包含凭据、查询串或片段');
    config.endpoint = endpoint.href.replace(/\/+$/, '');
  }
  return config;
}

/** 保留错误上下文；凭据可能同时出现在异常消息、响应正文和嵌套请求头中。 */
export function redactVisionBridgeError(error, secrets = [], fallbackCode = 'VISION_BRIDGE_FAILED') {
  const result = error && typeof error === 'object' ? diagnosticCopy(error, secrets) : {};
  return { ...result, code: result.code ?? fallbackCode, message: result.message ?? redactText(error, secrets) };
}

/** 配置文件只接收归一后的白名单字段；密钥的生命周期由宿主凭据对象负责。 */
export function createVisionBridgeSettings({ dataRoot, credentialReference } = {}) {
  if (typeof dataRoot !== 'string' || !dataRoot.trim())
    throw visionBridgeError('VISION_BRIDGE_CONFIG_INVALID', '设置持久化需要 dataRoot');
  const file = resolve(join(dataRoot, 'vision-bridge-plugin', 'settings.json'));
  const loadFile = async () => {
    let content;
    try { content = await readFile(file, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return visionBridgeConfiguration(); throw error; }
    return visionBridgeConfiguration(JSON.parse(content));
  };
  const load = async () => { await writes.get(file); return loadFile(); };
  const read = async () => {
    const config = await load();
    const metadata = config.credentialReference && credentialReference?.describe
      ? await credentialCall(() => credentialReference.describe(config.credentialReference)) : { configured: false };
    return { ...config, keyState: metadata?.configured ? 'configured' : 'unconfigured',
      credentialRetention: metadata?.credentialRetention ?? 'process' };
  };
  async function save(input) {
    assertVisionBridgeFields(input, [...configFields, 'key', 'retention']);
    if (input.key !== undefined && (typeof input.key !== 'string' || !input.key.trim())
      || input.retention !== undefined && !['process', 'machine'].includes(input.retention))
      throw visionBridgeError('VISION_BRIDGE_CONFIG_INVALID', '密钥须为非空字符串，保留方式须为 process 或 machine');
    if (input.key !== undefined && typeof credentialReference?.set !== 'function')
      throw visionBridgeError('VISION_BRIDGE_CREDENTIAL_UNAVAILABLE', '宿主尚未提供凭据保存入口');
    const operation = (writes.get(file) ?? Promise.resolve()).then(async () => {
      const config = visionBridgeConfiguration({ ...await loadFile(),
        ...Object.fromEntries(Object.entries(input).filter(([key]) => configFields.includes(key))) });
      const providerRef = `vision-bridge:${config.provider}`;
      if (input.key !== undefined) {
        config.credentialReference = input.credentialReference ?? providerRef;
        await credentialCall(() => credentialReference.set(config.credentialReference, input.key, input.retention ?? 'process'), input.key);
      } else if (input.provider !== undefined && config.credentialReference && config.credentialReference !== providerRef) {
        const nextDesc = credentialReference?.describe ? await credentialCall(() => credentialReference.describe(providerRef)) : null;
        config.credentialReference = nextDesc?.configured ? providerRef : '';
      }
      await mkdir(dirname(file), { recursive: true });
      const temporary = `${file}.${randomUUID()}.tmp`;
      let handle, created = false;
      try {
        handle = await open(temporary, 'wx', 0o600); created = true;
        await handle.writeFile(JSON.stringify(config, null, 2), 'utf8');
        await handle.sync(); await handle.close(); handle = undefined;
        await rename(temporary, file); created = false;
      } catch (error) {
        if (handle) { try { await handle.close(); } catch (closeError) { error.closeError = closeError; } }
        if (created) { try { await unlink(temporary); } catch (cleanupError) { error.cleanupError = cleanupError; } }
        throw error;
      }
    });
    const tail = operation.then(() => undefined, () => undefined);
    writes.set(file, tail);
    void tail.then(() => { if (writes.get(file) === tail) writes.delete(file); });
    await operation;
    return read();
  }
  return Object.freeze({ load, read, save,
    saveOptions(input) { assertVisionBridgeFields(input, ['enabled', 'strategy']); return save(input); },
    saveProvider(input) { assertVisionBridgeFields(input, ['provider', 'endpoint', 'model', 'credentialReference', 'key', 'retention']); return save(input); },
  });
}

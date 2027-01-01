import { isAbsolute, resolve } from 'node:path';

const modules = { 'pi-ai': '@deepseek-ai/dsh-llm-pi-ai', 'deepseek-api-key': '@deepseek-ai/dsh-llm-deepseek-api-key' };
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const unsafeKeys = new Set(['headers', 'authorization', 'apiKey', 'token', 'accessToken', 'refreshToken', 'password', 'secret']);
const blocked = reason => { throw Object.assign(new Error(reason), { supplyReason: reason }); };

function detachedConfig(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    if (/^\*{3,}$/u.test(value) || value === '[REDACTED]') blocked('redacted-config');
    return value;
  }
  if (Array.isArray(value)) return value.map(detachedConfig);
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) blocked('non-data-config');
  const result = {};
  for (const key of Object.keys(value)) {
    if (unsafeKeys.has(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) blocked(key === 'headers' ? 'headers-auth-source' : 'secret-config-source');
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !own(descriptor, 'value')) blocked('config-accessor-source');
    result[key] = detachedConfig(descriptor.value);
  }
  return result;
}

/** Configuration intake only; the owning composition supplies actual child modules and schema. */
export async function prepareNativeProviderSupply({ llm, agentDefaultModel, settings, explicit,
  binding, credentialStore, instanceHome } = {}) {
  const current = explicit?.provider && explicit?.model ? explicit : agentDefaultModel.currentSelection();
  const selection = { provider: current.provider, model: current.model,
    ...(current.reasoningEffort === undefined ? {} : { reasoningEffort: current.reasoningEffort }) };
  const base = { contract: 'desktop-native-provider-supply@1', selection };
  const needs = (reason, source) => ({ ...base, status: 'needs-source', reason, ...(source ? { source } : {}) });
  const directory = await llm.listConfigurableProviders();
  const entry = directory.find(row => row.provider === selection.provider);
  if (!entry) return needs('provider-directory', '原选中provider的配置目录');
  const source = { ns: entry.settingsNs, path: [...entry.settingsPath] };
  if (!binding || !own(binding, 'kind') || !own(modules, binding.kind) || binding.provider !== selection.provider || binding.module !== modules[binding.kind]
    || binding.version !== '0.2.1-rc.2' || binding.runtimeVersion !== '0.2.1-rc.2' || binding.host !== 'cli') {
    return needs('child-provider-binding', source);
  }
  if ((binding.kind === 'pi-ai' && (source.path.length !== 2 || source.path[0] !== 'providers' || source.path[1] !== selection.provider))
    || (binding.kind === 'deepseek-api-key' && (source.path.length !== 0 || selection.provider !== 'deepseek-official'))) return needs('provider-config-shape', source);
  if (entry.nativeAuth?.oauth === true || binding.authContextRequired === true) return needs('native-auth-context', source);
  if (!credentialStore || credentialStore.module !== '@deepseek-ai/dsh-credentials-local'
    || typeof credentialStore.path !== 'string' || !isAbsolute(credentialStore.path)) return needs('credential-store-path', source);
  if (typeof instanceHome !== 'string' || !isAbsolute(instanceHome) || resolve(instanceHome) === resolve(credentialStore.path)) {
    return needs('independent-instance-home', source);
  }
  if (!Array.isArray(binding.configKeys) || typeof binding.validateConfig !== 'function'
    || typeof binding.childSettingsNs !== 'string' || !binding.childSettingsNs) return needs('provider-schema-source', source);
  const namespaces = await settings.describe({ redactSecrets: true });
  const namespace = namespaces.find(row => row.ns === source.ns);
  if (!namespace) return needs('settings-namespace', source);
  source.revision = namespace.revision;
  if (namespace.secrets?.some(slot => slot.set && source.path.slice(0, Math.min(source.path.length, slot.path.length))
    .every((part, index) => slot.path[index] === part))) return needs('secret-config-source', source);
  let profile = namespace.value;
  for (const part of source.path) {
    if (!profile || typeof profile !== 'object' || !own(profile, part)) return needs('provider-config-source', source);
    const descriptor = Object.getOwnPropertyDescriptor(profile, part);
    if (!descriptor || !own(descriptor, 'value')) return needs('config-accessor-source', source);
    profile = descriptor.value;
  }
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return needs('provider-config-source', source);
  if (own(profile, 'headers')) return needs('headers-auth-source', source);
  if (Object.keys(profile).some(key => !binding.configKeys.includes(key))) return needs('provider-schema-fields', source);
  let config;
  try { config = detachedConfig(profile); }
  catch (error) { if (error.supplyReason) return needs(error.supplyReason, source); throw error; }
  // Original schema validation checks a detached copy without writing defaults back to the host.
  binding.validateConfig(config);
  // Original CredentialRef grammar; never confuse a configured value with a reference.
  if (typeof config.apiKeyEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(config.apiKeyEnv)) return needs('credential-reference', source);
  if (config.baseURL !== undefined) {
    let endpoint;
    try { endpoint = new URL(config.baseURL); } catch { return needs('provider-endpoint-source', source); }
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      return needs('endpoint-auth-source', source);
    }
  }
  return { ...base, status: 'ready-for-composition', source,
    child: { host: binding.host, runtimeVersion: binding.runtimeVersion, module: binding.module,
      version: binding.version, settingsNs: binding.childSettingsNs,
      path: [...source.path], config },
    credentials: { module: credentialStore.module, path: credentialStore.path, ref: config.apiKeyEnv },
    instanceHome };
}

// Browser-side DSH rc.2 service adapter. The caller supplies the authenticated
// Remote namespaces, never a URL, token, or credential file.
import { inspectModelProfileSetup, createModelSetupProfile } from './model-profile-setup.mjs';
const getModelProfilePath = (value, path) => path.reduce((node, key) => node && Object.hasOwn(node, key) ? node[key] : undefined, value);
const getModelProfileNamespace = (view, entry) => view.namespaces.find(row => row.ns === entry.settingsNs);
const getModelCredentialReference = profile => typeof profile?.apiKeyEnv === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(profile.apiKeyEnv) ? profile.apiKeyEnv : undefined;
// Read-only explanation from this read's owning directory/schema; never a write grant.
const modelConfigurationStatus = (id, space, profile, writable) => id === 'deepseek-account' ? 'original-account-auth'
  : space === undefined ? 'namespace-missing' : profile === undefined ? 'profile-missing'
    : writable ? 'addressed' : 'read-only';
const modelSetupAvailable = (row, writable, schema) => {
  try { return inspectModelProfileSetup({ row, writable, schema }).ok; }
  catch { return false; }
};
const parseModelCredentialDraft = value => {
  if (typeof value !== 'string') throw new TypeError('请输入密钥。');
  const clean = value.trim();
  if (!/^[\x21-\x7e]+$/.test(clean) || /^[A-Z][A-Z0-9_]*=[^=]/.test(clean) || /^("|\x27|`)..*\1$/.test(clean)) throw new TypeError('请只粘贴密钥本身，不含引号、变量名或空格。');
  return clean;
};
const assertModelEndpoint = value => {
  let url;
  try { url = new URL(value); } catch { throw new TypeError('请输入完整的 HTTP(S) 接口地址。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new TypeError('请输入不含用户名或密码的 HTTP(S) 接口地址。');
};
export function validateModelSettingsDraft({ endpoint, key }) {
  if (endpoint !== undefined) assertModelEndpoint(endpoint);
  if (key) parseModelCredentialDraft(key);
}

async function callModelSettingsRemote(invoke, sensitive, safeMessage = '未收到宿主回执，请重读当前设置后再决定是否重试。') {
  let result;
  try { result = await invoke(); }
  catch { return { ok: false, code: 'NO_RECEIPT', message: safeMessage }; }
  if (result?.ok === true) return result;
  return { ok: false, code: result?.error?.code ?? 'NO_RECEIPT', message: sensitive ? safeMessage : result?.error?.message ?? safeMessage };
}

export function createModelSettingsRemote(remote, getSession, { now = () => performance.now(), getSchema, getSchemaSource, openSection, defaultApplication } = {}) {
  const { settings, credentials, llm } = remote;
  let granted;
  let readVersion = 0;
  let catalogVersion = 0;
  const diagnostics = new Map();
  const setups = new Map();
  const pendingCredentials = new Map();
  const unresolvedSetups = new Map();
  const setupReadback = Symbol('setup-internal-readback');
  const unresolvedSetup = id => unresolvedSetups.get(id);
  const retainUnknown = (id, result) => {
    if (result.unknown) unresolvedSetups.set(id, result);
    return result;
  };
  const invalidate = () => { readVersion++; granted = undefined; };
  const superseded = { ok: false, code: 'SETTINGS_READ_SUPERSEDED', message: '已有更新的读取。' };
  const byId = id => granted?.rows.find(row => row.id === id);
  const schemaSource = () => typeof getSchemaSource === 'function' ? getSchemaSource() : getSchema?.();
  const liveSetupSource = plan => getSchema?.() === plan.schema && schemaSource() === plan.schemaSource;
  const retiredSetup = id => {
    pendingCredentials.delete(id);
    return { ok: false, code: 'MODEL_SETUP_RETIRED', message: '接口配置已创建；配置来源已退休，未提交密钥。请关闭创建信息并重新读取设置。',
      profileCommitted: true, readRequired: true };
  };
  // A supplied live getter owns absence too: do not resurrect a retired namespace.
  const resolveSession = () => typeof getSession === 'function' ? getSession() : remote?.session;
  return {
    ...(defaultApplication && ['readDefault','saveDefault','applyDefault'].every(key => typeof defaultApplication[key] === 'function') ? {
      readDefault: () => defaultApplication.readDefault(),
      saveDefault: (request, controls) => defaultApplication.saveDefault(request, controls),
      applyDefault: (request, controls) => defaultApplication.applyDefault(request, controls),
    } : {}),
    ...(typeof openSection === 'function' ? { openOriginalSettings: () => openSection('models') } : {}),
    async readSetup(id) {
      if (unresolvedSetup(id)) return unresolvedSetup(id);
      let inspected;
      try { inspected = inspectModelProfileSetup({ row: byId(id), writable: granted?.writable, schema: getSchema?.() }); }
      catch { return { ok: false, code: 'MODEL_SETUP_SCHEMA_INVALID', message: '原 schema 无法读取，请重新读取配置来源。' }; }
      if (!inspected.ok) return inspected;
      const version = readVersion, row = byId(id), value = inspected.value;
      const source = schemaSource();
      let keyWritable = false;
      if (value.credentialSupported) {
        const metadata = await callModelSettingsRemote(() => credentials.describe([value.reference]));
        if (version !== readVersion) return superseded;
        if (getSchema?.() !== value.schema || schemaSource() !== source) return { ok: false,
          code: 'MODEL_SETUP_READ_REQUIRED', message: '配置来源已改变，请重新读取创建信息。' };
        keyWritable = metadata.ok && metadata.value[value.reference]?.writable === true;
      }
      setups.set(id, { version, row, value, schema: value.schema, schemaSource: source });
      return { ok: true, value: { providerId: id, revision: value.revision, protocols: value.protocols,
        keyWritable, ...(value.defaultEndpoint === undefined ? {} : { defaultEndpoint: value.defaultEndpoint }) } };
    },
    async setupProfile(id, { revision, endpoint = '', protocol = '', key = '' } = {}, { signal, onCredentialSent } = {}) {
      if (unresolvedSetup(id)) return unresolvedSetup(id);
      const plan = setups.get(id);
      const interrupted = () => signal?.aborted === true;
      const currentPlan = () => !interrupted() && plan && setups.get(id) === plan && plan.version === readVersion
        && plan.row === byId(id) && revision === plan.value.revision && liveSetupSource(plan);
      if (!currentPlan()) {
        return { ok: false, code: 'MODEL_SETUP_READ_REQUIRED', message: '配置来源已改变，请重新读取创建信息。' };
      }
      if (endpoint.trim()) assertModelEndpoint(endpoint.trim());
      const draft = key ? parseModelCredentialDraft(key) : '';
      const profile = createModelSetupProfile(plan.value, { endpoint, protocol, withCredential: Boolean(draft) });
      if (!profile.ok) return profile;
      if (draft) {
        const metadata = await callModelSettingsRemote(() => credentials.describe([plan.value.reference]));
        if (!currentPlan()) return { ok: false, code: 'MODEL_SETUP_READ_REQUIRED', message: '配置来源已改变，请重新读取创建信息。' };
        if (!metadata.ok || metadata.value[plan.value.reference]?.writable !== true) return { ok: false,
          code: 'MODEL_SETUP_CREDENTIAL_READ_ONLY', message: '当前宿主没有开放此凭据的写入能力。' };
      }
      setups.delete(id);
      const written = await callModelSettingsRemote(() => settings.mutate(plan.row.entry.settingsNs,
        [{ op: 'set', path: [...plan.row.entry.settingsPath], value: profile.value }], revision));
      if (!written.ok) return retainUnknown(id, { ...written, stage: 'profile', unknown: written.code === 'NO_RECEIPT' });
      const pending = { entry: plan.row.entry, reference: plan.value.reference, schema: plan.schema,
        schemaSource: plan.schemaSource, namespaceSchema: JSON.stringify(plan.row.space.schema) };
      if (draft) pendingCredentials.set(id, pending);
      if (!liveSetupSource(pending)) return retiredSetup(id);
      const read = await this.read(setupReadback);
      if (!liveSetupSource(pending)) return retiredSetup(id);
      if (interrupted()) return { ok: false, code: 'MODEL_SETUP_RETIRED', message: '接口配置已创建；当前界面已退休，未继续提交密钥。', profileCommitted: true };
      if (!read.ok) return { ...read, profileCommitted: true, stage: 'readback' };
      if (!draft) return { ok: true, value: { profileCommitted: true, credentialConfirmed: false, current: read.value } };
      return this.completeSetupCredential(id, key, { signal, onCredentialSent });
    },
    async completeSetupCredential(id, key, { signal, onCredentialSent } = {}) {
      if (unresolvedSetup(id)) return unresolvedSetup(id);
      const pending = pendingCredentials.get(id), row = byId(id);
      if (pending && !liveSetupSource(pending)) return retiredSetup(id);
      if (signal?.aborted || !pending || !row || row.entry.settingsNs !== pending.entry.settingsNs
        || JSON.stringify(row.entry.settingsPath) !== JSON.stringify(pending.entry.settingsPath) || row.ref !== pending.reference
        || JSON.stringify(row.space?.schema) !== pending.namespaceSchema) {
        return { ok: false, code: 'MODEL_SETUP_READ_REQUIRED', message: '接口配置来源已改变，请重读后使用原保存入口。', profileCommitted: Boolean(pending) };
      }
      if (granted.credentialError || granted.states[row.ref]?.writable !== true) return { ok: false,
        code: 'MODEL_SETUP_CREDENTIAL_READ_ONLY', message: '接口配置已创建；当前密钥不可写，请重读凭据状态。', profileCommitted: true, credentialRetry: true };
      const draft = parseModelCredentialDraft(key);
      pendingCredentials.delete(id);
      onCredentialSent?.();
      const written = await callModelSettingsRemote(() => credentials.set(row.ref, draft), true,
        '接口配置已创建；密钥保存结果未知。请重读状态，勿重复提交。');
      if (!written.ok) {
        if (written.code !== 'NO_RECEIPT') pendingCredentials.set(id, pending);
        return retainUnknown(id, { ...written, stage: 'credential', profileCommitted: true,
          ...(written.code === 'NO_RECEIPT' ? {} : { message: '接口配置已创建；宿主拒绝密钥保存。请重新输入密钥，仅重试密钥保存。' }),
          credentialRetry: written.code !== 'NO_RECEIPT', unknown: written.code === 'NO_RECEIPT' });
      }
      pendingCredentials.delete(id);
      const current = await this.read(setupReadback);
      return current.ok ? { ok: true, value: { profileCommitted: true, credentialConfirmed: true, current: current.value } }
        : { ...current, profileCommitted: true, credentialConfirmed: true, stage: 'readback' };
    },
    validate({ endpoint, key }) {
      validateModelSettingsDraft({ endpoint, key });
    },
    hasCatalog() {
      return typeof resolveSession()?.modelCatalog === 'function';
    },
    async readCatalog() {
      const session = resolveSession();
      if (typeof session?.modelCatalog !== 'function') return { ok: false, code: 'MODEL_CATALOG_UNAVAILABLE', message: '当前宿主未提供可用模型目录。' };
      const version = ++catalogVersion;
      const result = await callModelSettingsRemote(() => session.modelCatalog(), false, '未能读取可用模型目录，请重试。');
      if (resolveSession() !== session) return { ok: false, code: 'MODEL_CATALOG_RETIRED',
        message: '模型目录来源已更换，当前可用性未确认。请显式刷新模型目录。' };
      if (version !== catalogVersion) return superseded;
      if (!result.ok) return result;
      const data = result.value ?? {};
      const groups = Array.isArray(data.groups) ? data.groups.map(group => ({
        id: String(group?.id ?? ''),
        name: String(group?.name ?? group?.id ?? ''),
        models: Array.isArray(group?.models) ? group.models.map(model => ({
          id: String(model?.id ?? ''),
          name: String(model?.name ?? model?.id ?? ''),
          description: typeof model?.description === 'string' && model.description ? model.description : undefined,
          ...(Array.isArray(model?.reasoning?.efforts) ? { reasoning: { efforts: model.reasoning.efforts.filter(row => typeof row?.id === 'string' && row.id)
            .map(row => ({id:row.id,...(typeof row.name === 'string' ? {name:row.name} : {})})) } } : {}),
        })) : [],
      })) : [];
      const failures = Array.isArray(data.failures) ? data.failures.map(item => ({
        id: String(item?.id ?? ''),
        name: String(item?.name ?? item?.id ?? ''),
        message: String(item?.message ?? '读取失败'),
      })) : [];
      const routableProviders = Array.isArray(data.routableProviders) ? data.routableProviders.filter(id => typeof id === 'string') : [];
      const defaultRoute = data.default && typeof data.default.provider === 'string' && typeof data.default.model === 'string'
        ? { provider: data.default.provider, model: data.default.model } : null;
      return { ok: true, value: { defaultRoute, routableProviders, groups, failures } };
    },
    async read(mode) {
      const unresolvedBeforeRead = mode === setupReadback || mode?.reason === 'automatic' ? [] : [...unresolvedSetups];
      invalidate();
      const version = readVersion;
      const [schema, providers, active] = await Promise.all([
        callModelSettingsRemote(() => settings.describe()), callModelSettingsRemote(() => llm.listConfigurableProviders()), callModelSettingsRemote(() => llm.listProviders()),
      ]);
      const failure = [schema, providers, active].find(result => !result.ok);
      if (failure) return failure;
      const view = schema.value;
      const directory = providers.value.map(entry => {
        const space = getModelProfileNamespace(view, entry);
        const profile = getModelProfilePath(space?.value, entry.settingsPath);
        // Account login and unchanged provider-native auth stay with their own platform service.
        const ref = entry.provider === 'deepseek-account' ? undefined : getModelCredentialReference(profile);
        return { id: entry.provider, entry, space, profile, ref };
      });
      const refs = [...new Set(directory.flatMap(row => row.ref ? [row.ref] : []))];
      const states = {};
      let credentialError;
      for (let i = 0; i < refs.length; i += 64) {
        const result = await callModelSettingsRemote(() => credentials.describe(refs.slice(i, i + 64)));
        if (!result.ok) { credentialError = result; break; }
        Object.assign(states, result.value);
      }
      if (version !== readVersion) return superseded;
      granted = { writable: view.writable === true, rows: directory, states, credentialError };
      if (!credentialError) {
        for (const [id, result] of unresolvedBeforeRead) {
          if (unresolvedSetup(id) === result) unresolvedSetups.delete(id);
        }
      }
      const known = new Set(directory.map(row => row.id));
      const activeIds = new Set(active.value.map(provider => provider.id));
      return { ok: true, value: { credentialError, providers: [
        ...directory.map(({ id, entry, space, profile, ref }) => ({
          id, title: entry.displayName, active: activeIds.has(id),
          endpoint: profile?.baseURL ?? entry.defaultBaseURL ?? '', protocol: profile?.api,
          models: Array.isArray(profile?.models) ? profile.models.flatMap(row => typeof row?.id === 'string' ? [row.id] : []) : [],
          error: entry.error, revision: space?.revision,
          configurationStatus: modelConfigurationStatus(id, space, profile, granted.writable),
          setupAvailable: modelSetupAvailable({ id, entry, space, profile, ref }, granted.writable, getSchema?.()),
          // First connection slice only edits already-addressed profiles and keys.
          endpointWritable: granted.writable && space !== undefined && profile !== undefined && typeof space.revision === 'number' && id !== 'deepseek-account',
          keyState: !ref ? 'managed' : states[ref]?.configured === true ? 'configured' : states[ref]?.configured === false ? 'unconfigured' : 'unknown',
          keyWritable: Boolean(ref && !credentialError && states[ref]?.writable === true),
          discoverable: Boolean(space && profile && id !== 'deepseek-account'),
        })),
        ...active.value.filter(provider => !known.has(provider.id)).map(provider => ({ id: provider.id, title: provider.name, active: true,
          keyState: 'managed', configurationStatus: 'unknown' })),
      ] } };
    },
    async saveEndpoint(id, revision, value) {
      const row = byId(id);
      if (!row?.space || row.profile === undefined || id === 'deepseek-account' || !granted.writable || typeof revision !== 'number' || row.space.revision !== revision) return { ok: false, code: 'SETTINGS_READ_REQUIRED', message: '请先读取当前可编辑的接口配置。' };
      assertModelEndpoint(value);
      invalidate();
      const result = await callModelSettingsRemote(() => settings.mutate(row.entry.settingsNs, [{ op: 'set', path: [...row.entry.settingsPath, 'baseURL'], value }], revision));
      return result.ok ? { ok: true } : result;
    },
    async replaceKey(id, value) {
      const row = byId(id);
      if (!row?.ref || granted.credentialError || granted.states[row.ref]?.writable !== true) return { ok: false, code: 'CREDENTIAL_READ_REQUIRED', message: '请先读取此接口的密钥状态。' };
      const draft = parseModelCredentialDraft(value);
      invalidate();
      const result = await callModelSettingsRemote(() => credentials.set(row.ref, draft), true, '未能确认密钥已保存。请读取当前状态，勿重复提交。');
      return result.ok ? { ok: true } : result;
    },
    async discover(id, { endpoint, key = '' } = {}) {
      const row = byId(id);
      if (!row?.space || !row.profile || id === 'deepseek-account') return { ok: false, code: 'SETTINGS_READ_REQUIRED', message: '请先读取此接口配置。' };
      const effective = row.profile.baseURL ?? row.entry.defaultBaseURL ?? '';
      if (endpoint !== undefined && endpoint !== effective) return { ok: false, code: 'SETTINGS_ENDPOINT_UNSAVED', message: '请先保存接口地址，再获取模型列表。' };
      if (effective) assertModelEndpoint(effective);
      const draft = key ? parseModelCredentialDraft(key) : undefined;
      const result = await callModelSettingsRemote(() => llm.discoverModels(row.entry.settingsNs, {
        provider: id, ...(effective ? { baseURL: effective } : {}),
        ...(row.profile.api ? { api: row.profile.api } : {}), ...(draft ? { apiKey: draft } : {}),
      }), Boolean(draft), '未能读取模型列表，请核对接口和密钥后重试。');
      return result.ok ? { ok: true, value: result.value.map(({ id, name }) => ({ id, name })) } : result;
    },
    diagnoseSaved(id) {
      const row = byId(id);
      if (!row?.space || !row.profile || id === 'deepseek-account') return Promise.resolve({ ok: false, code: 'SETTINGS_READ_REQUIRED', message: '请先读取此接口配置。' });
      if (row.ref && (granted.credentialError || granted.states[row.ref]?.configured !== true)) return Promise.resolve({
        ok: false, code: 'CREDENTIAL_READ_REQUIRED', message: granted.states[row.ref]?.configured === false
          ? '请先保存此接口的密钥，再检查连接。' : '请重新读取密钥状态，再检查连接。',
      });
      const version = readVersion;
      const previous = diagnostics.get(id);
      if (previous?.version === version) return previous.promise;
      const promise = (async () => {
        const effective = row.profile.baseURL ?? row.entry.defaultBaseURL ?? '';
        if (effective) assertModelEndpoint(effective);
        const started = now();
        const result = await callModelSettingsRemote(() => llm.discoverModels(row.entry.settingsNs, {
          provider: id, ...(effective ? { baseURL: effective } : {}), ...(row.profile.api ? { api: row.profile.api } : {}),
        }), true, '未能读取模型目录。请核对已保存的接口与密钥，再显式重试。');
        if (version !== readVersion) return superseded;
        if (!result.ok) return result;
        if (!Array.isArray(result.value)) return { ok: false, code: 'MODEL_DIRECTORY_INVALID', message: '宿主未返回有效模型目录，请重新读取设置。' };
        return { ok: true, value: { providerId: id, modelCount: result.value.length, elapsedMs: Math.max(0, Math.round(now() - started)) } };
      })();
      diagnostics.set(id, { version, promise });
      const retire = () => { if (diagnostics.get(id)?.promise === promise) diagnostics.delete(id); };
      void promise.then(retire, retire);
      return promise;
    },
  };
}

const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
export const DESKTOP_STA1N_REFERENCE_ROUTE = Object.freeze({
  provider: 'sta1n', baseURL: 'https://sta1n.ai/v1', api: 'openai-responses',
  credentialReference: 'STA1N_API_KEY',
  models: Object.freeze(['deepseek-v4.1-flash', '[ASP]gemini-4-hydrogen']),
  defaultModel: 'deepseek-v4.1-flash',
});

/** Borrow the authorized native owners. Never obtain or store a credential value. */
export async function registerDesktopReferencedModels({ settings, configEditor, credentials, credentialRef, llm,
  agentDefaultModel, assertAccess, providerSettingsNs, defaultSettingsNs,
  route = DESKTOP_STA1N_REFERENCE_ROUTE }) {
  if (typeof assertAccess !== 'function' || await assertAccess() !== true)
    fail('MODEL_REFERENCE_ACCESS_DENIED', '当前调用没有模型配置授权');
  if (!route?.provider || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(route.credentialReference ?? '')
    || !Array.isArray(route.models) || !route.models.length || route.models.some(id => typeof id !== 'string' || !id.trim())
    || !route.models.includes(route.defaultModel)) fail('MODEL_REFERENCE_ROUTE_INVALID', '引用、模型目录与默认选择须完整');
  const url = new URL(route.baseURL);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    fail('MODEL_REFERENCE_ROUTE_INVALID', '接口须为不含凭据的 HTTP(S) 地址');
  if (typeof credentialRef !== 'function') fail('MODEL_CREDENTIAL_REFERENCE_ENTRY_MISSING', '宿主未供应原凭据引用构造器');
  const metadata = await credentials.describe(credentialRef(route.credentialReference));
  if (metadata?.configured !== true) fail('MODEL_CREDENTIAL_REFERENCE_UNAVAILABLE', '宿主未配置所需的既有凭据引用');
  const readNamespace = ns => {
    const row = settings.describe({ redactSecrets: true }).find(item => item.ns === ns);
    if (!row || !Number.isSafeInteger(row.revision)) fail('MODEL_REFERENCE_NAMESPACE_MISSING', `宿主未供应可编辑 namespace：${ns}`);
    return row;
  };
  const providerBefore = readNamespace(providerSettingsNs);
  // Establish both real owning entries before the first commit.
  const defaultsBefore = readNamespace(defaultSettingsNs);
  const defaultEntry = configEditor?.entries().find(row => row.options.id === defaultSettingsNs);
  if (!defaultEntry) fail('MODEL_DEFAULT_WRITER_MISSING', '宿主未供应原默认 owner 的 ConfigEditor entry');
  if (await assertAccess() !== true) fail('MODEL_REFERENCE_ACCESS_DENIED', '模型配置授权已撤回');
  const profile = { displayName: route.provider, baseURL: route.baseURL, api: route.api,
    apiKeyEnv: route.credentialReference, models: route.models.map(id => ({ id })) };
  await settings.mutate(providerSettingsNs, Object.entries(profile).map(([key, value]) => ({
    op: 'set', path: ['providers', route.provider, key], value,
  })), providerBefore.revision);
  const providers = llm.listProviders();
  if (!providers.some(row => row.id === route.provider)) fail('MODEL_REFERENCE_PROVIDER_UNREGISTERED', '保存后未读回目标提供方');
  const models = await llm.listModels(route.provider);
  for (const id of route.models) {
    if (!models.some(row => row.id === id)) fail('MODEL_REFERENCE_MODEL_UNREGISTERED', `保存后未读回模型：${id}`);
    const info = await llm.resolveModelInfo(route.provider, id);
    if (info.id !== id) fail('MODEL_REFERENCE_MODEL_UNRESOLVED', `模型解析身份不一致：${id}`);
  }
  if (await assertAccess() !== true) fail('MODEL_REFERENCE_ACCESS_DENIED', '模型配置授权已撤回；目录已保存，默认未写');
  const selection = { provider: route.provider, model: route.defaultModel };
  // Original Settings unset restores inherited values. Use the original default
  // owner's editor semantics to remove stale reasoning rather than inherit it.
  await configEditor.edit(defaultEntry, current => {
    if (readNamespace(defaultSettingsNs).revision !== defaultsBefore.revision)
      fail('MODEL_REFERENCE_DEFAULT_CONFLICT', '默认配置已改变；目录已保存，请重读默认后再提交');
    const next = { ...current, ...selection };
    delete next.reasoningEffort;
    return next;
  });
  const effective = agentDefaultModel.currentSelection();
  if (effective.provider !== selection.provider || effective.model !== selection.model || effective.reasoningEffort !== undefined)
    fail('MODEL_REFERENCE_DEFAULT_UNCONFIRMED', '原默认 owner 尚未确认此次选择');
  return { provider: route.provider, models: route.models.slice(), selection, credentialReference: route.credentialReference };
}

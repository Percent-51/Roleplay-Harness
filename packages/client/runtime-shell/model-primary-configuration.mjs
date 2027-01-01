const errorText = result => result.error?.message ?? result.message ?? '未收到完整保存回执，请重新读取。';

/** One explicit save, through the existing authenticated services. No retries or storage. */
export async function savePrimaryModelConfiguration({ service, defaultApplication, provider, endpoint = '', key = '',
  model, reasoningEffort, expectedRevision }, { signal, isCurrent = () => true, onCredentialSent = () => {} } = {}) {
  let connectionCommitted = false, defaultCommitted = false;
  let catalogInvalidated = false;
  let phase = 'connection';
  const current = () => !signal?.aborted && isCurrent();
  const failure = (phase, result) => ({ ok: false, phase, connectionCommitted, defaultCommitted,
    message: errorText(result), ...(result.code || result.error?.code ? { code: result.code ?? result.error.code } : {}),
    ...(result.unknown ? { unknown: true } : {}), ...(result.state ? { state: result.state } : {}) });
  const retired = () => failure('retired', { code: 'MODEL_PRIMARY_RETIRED', message: '当前连接已更换，未继续后继保存。' });
  if (!provider?.id || typeof model !== 'string' || !model.trim() || !Number.isSafeInteger(expectedRevision)) {
    return failure('input', { code: 'MODEL_PRIMARY_INPUT', message: '请填写主模型 ID，并先读取当前默认状态。' });
  }
  if (!current()) return retired();
  try {
    const nextEndpoint = endpoint !== (provider.endpoint ?? '') ? endpoint : undefined;
    service.validate({ endpoint: nextEndpoint, key });
    if (provider.configurationStatus === 'profile-missing') {
      if (!provider.setupAvailable || typeof service.readSetup !== 'function') {
        return failure('connection', { message: '宿主尚未提供首次接口创建，请使用原设置入口。' });
      }
      const info = await service.readSetup(provider.id);
      if (!current()) return retired();
      if (!info.ok) return failure('connection', info);
      const created = await service.setupProfile(provider.id, { revision: info.value.revision, endpoint, key },
        { signal, onCredentialSent });
      connectionCommitted = created.ok || created.profileCommitted === true;
      if (!current()) return retired();
      if (!created.ok) return failure('connection', created);
    } else {
      if (nextEndpoint !== undefined) {
        if (!provider.endpointWritable) return failure('connection', { message: '当前主 API 地址只读。' });
        const saved = await service.saveEndpoint(provider.id, provider.revision, nextEndpoint);
        if (saved.ok) { connectionCommitted = true; catalogInvalidated = true; }
        if (!current()) return retired();
        if (!saved.ok) return failure('connection', saved);
        // Preserve the original address → reference readback → credential sequence.
        const read = await service.read({ reason: 'automatic' });
        if (!current()) return retired();
        if (!read.ok) return failure('connection', read);
        provider = read.value.providers.find(row => row.id === provider.id);
        if (!provider) return failure('connection', { message: '接口已保存，当前提供方尚未读回。' });
      }
      if (key) {
        if (!provider.keyWritable) return failure('connection', { message: '当前主 API 密钥不可写，请重新读取。' });
        onCredentialSent();
        const saved = await service.replaceKey(provider.id, key);
        if (saved.ok) connectionCommitted = true;
        if (!current()) return retired();
        if (!saved.ok) return failure('connection', saved);
      }
    }
    if (catalogInvalidated && provider.discoverable === true) {
      phase = 'catalog';
      const directory = await service.discover(provider.id, { endpoint: provider.endpoint, key: '' });
      if (!current()) return retired();
      if (!directory.ok) return failure('catalog', directory);
    }
    phase = 'default';
    const saved = await defaultApplication.saveDefault({ selection: { provider: provider.id, model: model.trim(),
      ...(reasoningEffort ? { reasoningEffort } : {}) }, expectedRevision }, { signal });
    if (saved.ok) defaultCommitted = saved.value.default.state === 'saved';
    if (!current()) return retired();
    if (!saved.ok) return failure('default', saved);
    if (saved.value.canApply !== true) return { ok: true, value: saved.value, connectionCommitted, defaultCommitted, applied: false };
    phase = 'apply';
    const applied = await defaultApplication.applyDefault({ expectedRevision: saved.value.revision }, { signal });
    if (!current()) return retired();
    if (!applied.ok) return failure('apply', applied);
    return { ok: true, value: applied.value, connectionCommitted, defaultCommitted, applied: applied.value.native.state === 'prepared' };
  } catch (error) {
    return failure(phase, { message: error instanceof Error ? error.message : String(error), unknown: !(error instanceof TypeError) });
  }
}

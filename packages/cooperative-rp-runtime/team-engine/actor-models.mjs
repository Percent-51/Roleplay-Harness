const fail = (code, message) => Object.assign(new Error(message), { code });
const label = value => typeof value === 'string' && value.length > 0 && value.trim() === value && !/[\x00-\x1f]/.test(value);
const record = value => value && typeof value === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(value));

// Only channel identities cross the storage boundary. Each transport is bound
// by the trusted host, never selected by actor output or a work declaration.
export function createActorRouter({ backend, channels = [], store, library }) {
  if (!Array.isArray(channels)) throw fail('LW_MODEL_INVALID', '演员通道须为数组');
  const registry = new Map();
  const transports = new Map();
  for (const row of channels) {
    if (!record(row) || ![row.id, row.model, row.providerId].every(label) || typeof row.backend !== 'object'
      || typeof row.backend?.call !== 'function' || (row.backend.resolveModelSelection != null && typeof row.backend.resolveModelSelection !== 'function'))
      throw fail('LW_MODEL_INVALID', '须登记通道 ID、供应商、模型及独立 backend');
    if (registry.has(row.id)) throw fail('LW_MODEL_CONFLICT', `重复演员通道：${row.id}`);
    const prior = transports.get(row.backend);
    if (prior && (prior.model !== row.model || prior.providerId !== row.providerId))
      throw fail('LW_MODEL_CONFLICT', '同一固定通道不能登记为不同模型');
    transports.set(row.backend, row);
    registry.set(row.id, { id: row.id, model: row.model, providerId: row.providerId, backend: row.backend });
  }

  function resolve(actorId, id, state) {
    if (!library.index.charactersById.has(actorId) && !Object.hasOwn(state?.roamingActors ?? {}, actorId))
      throw fail('LW_ACTOR_UNKNOWN', `当前分支没有该演员：${actorId}`);
    if (!label(id) || !registry.has(id)) throw fail('LW_MODEL_UNKNOWN', `演员 ${actorId} 未登记有效模型通道`);
    return registry.get(id);
  }

  function read(branchId, state) {
    const saved = store.readActorModelBindings(branchId);
    return Object.fromEntries(Object.entries(saved).map(([actorId, binding]) => {
      if (!library.index.charactersById.has(actorId)) state ??= store.readState(branchId);
      const channel = resolve(actorId, binding?.id, state);
      if (binding.providerId !== channel.providerId || binding.model !== channel.model)
        throw fail('LW_MODEL_CONFLICT', `演员 ${actorId} 的通道已更换供应商或模型，请重新选择`);
      return [actorId, channel.id];
    }));
  }

  async function set(options) {
    const overrides = options.actorModelOverrides;
    if (!record(overrides)) throw fail('LW_MODEL_INVALID', '须提供角色到通道 ID 的映射');
    const state = store.readState(options.branchId);
    const saved = Object.fromEntries(Object.keys(overrides).sort().map(actorId => {
      const { id, providerId, model } = resolve(actorId, overrides[actorId], state);
      return [actorId, { id, providerId, model }];
    }));
    // Check the host's actual route before persisting any part of the table.
    for (const [actorId, binding] of Object.entries(saved)) await select(actorId, registry.get(binding.id));
    return store.saveActorModelBindings(options, saved);
  }

  async function select(actorId, channel, mixed = false) {
    const target = channel?.backend ?? backend;
    const declared = target.resolveModelSelection ? await target.resolveModelSelection('actor', actorId)
      : target.modelSelection ?? target.model;
    const model = typeof declared === 'string' ? declared : declared?.model;
    const providerId = declared?.providerId ?? declared?.provider;
    if (channel && (target.resolveModelSelection || declared != null) && !label(model))
      throw fail('LW_MODEL_UNKNOWN', `演员 ${actorId} 的通道没有返回可用模型`);
    if (declared?.providerId != null && declared.provider != null && declared.providerId !== declared.provider)
      throw fail('LW_MODEL_CONFLICT', `演员 ${actorId} 的通道声明了不同的供应商`);
    if (channel && ((model != null && model !== channel.model) || (providerId != null && providerId !== channel.providerId)))
      throw fail('LW_MODEL_CONFLICT', `演员 ${actorId} 的实际通道与登记不符`);
    if (!channel && !label(model)) {
      if (mixed) throw fail('LW_MODEL_INVALID', '混模时默认演员通道须声明实际模型');
      return backend; // Legacy single-provider backend with no model metadata.
    }
    const selection = { model: channel?.model ?? model, ...(channel || providerId ? { provider: channel?.providerId ?? providerId } : {}) };
    return {
      modelSelection: selection,
      call(request) {
        const callContext = { ...request.callContext, actorId, model: selection.model,
          ...(selection.provider && { providerId: selection.provider }), ...(channel && { channelId: channel.id }) };
        return target.call({ ...request, modelSelection: { ...selection }, callContext });
      },
    };
  }
  function forActor(branchId, actorId) {
    const bindings = read(branchId);
    const channel = Object.hasOwn(bindings, actorId) ? registry.get(bindings[actorId]) : null;
    return select(actorId, channel, Object.keys(bindings).length > 0);
  }
  return { read, set, forActor };
}

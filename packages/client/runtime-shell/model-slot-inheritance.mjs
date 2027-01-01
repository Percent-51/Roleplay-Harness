export const modelSlots = Object.freeze([
  { id: 'auxiliary', label: '辅助模型', kind: 'text' },
  { id: 'workshop', label: '工坊 Agent', kind: 'text' },
  { id: 'settlement', label: '结算模型', kind: 'text' },
  { id: 'image', label: '生图', kind: 'image' },
  { id: 'voice', label: '语音', kind: 'voice' },
  { id: 'embedding', label: '向量模型', kind: 'embedding' },
].map(Object.freeze));

export const roleModelSlots = Object.freeze([
  ['at', 'writer', '主笔'], ['at', 'actor', '本人问答'], ['at', 'settlement', '结算'], ['at', 'options', '建议行动'],
  ['at', 'history-summary', '历史摘要'], ['lw', 'host', '主持'], ['lw', 'actor', '演员'],
  ['lw', 'arbiter', '判官'], ['lw', 'narrator', '主笔'], ['lw', 'chronicler', '场记'],
].map(([scene, role, label]) => Object.freeze({ id: `${scene}.${role}`, label, kind: 'text', scene, role })));
const slotsById = new Map([...modelSlots, ...roleModelSlots].map(slot => [slot.id, slot]));

const route = value => ({ provider: value.provider, model: value.model,
  ...(value.reasoningEffort ? { reasoningEffort: value.reasoningEffort } : {}) });
const hasMain = main => typeof main?.provider === 'string' && main.provider.trim()
  && typeof main?.model === 'string' && main.model.trim();

/** Resolves selection data only; it does not claim that a capability has run. */
export function resolveModelSlot({ main, overrides = {}, mainCapabilities = {} } = {}, id) {
  const slot = slotsById.get(id);
  if (!slot) throw new TypeError('未知模型槽位。');
  const override = overrides[id];
  if (override != null) {
    if (slot.scene && (!hasMain(override) || Object.keys(override).some(key => !['provider', 'model'].includes(key)))) {
      throw new TypeError(`${slot.label}仅接受完整的提供方与模型。`);
    }
    const provider = override.provider?.trim() || main?.provider;
    if (typeof provider !== 'string' || !provider.trim() || typeof override.model !== 'string' || !override.model.trim()) {
      throw new TypeError(`${slot.label}需要完整的提供方与模型，或清除覆盖以使用默认规则。`);
    }
    return { ...slot, status: 'overridden', route: route({ ...override, provider, model: override.model.trim() }) };
  }
  if (slot.scene) {
    const upstream = id === 'at.settlement' && overrides.settlement != null ? 'settlement'
    : ['at.settlement', 'at.options', 'at.history-summary', 'lw.host', 'lw.chronicler'].includes(id) && overrides.auxiliary != null
        ? 'auxiliary' : 'main';
    const selected = upstream === 'main' ? (hasMain(main) ? route(main) : null)
      : resolveModelSlot({ main, overrides }, upstream).route;
    return { ...slot, status: selected ? 'inherited' : 'main-unconfigured', route: selected, source: upstream };
  }
  if (slot.kind !== 'text' && mainCapabilities[slot.kind] !== true) {
    return { ...slot, status: 'unconfigured', route: null };
  }
  return hasMain(main) ? { ...slot, status: 'inherited', route: route(main) }
    : { ...slot, status: 'main-unconfigured', route: null };
}

export function resolveModelSlots(config) {
  for (const id of Object.keys(config?.overrides ?? {})) {
    if (!slotsById.has(id)) throw new TypeError('未知模型槽位。');
    if (slotsById.get(id).scene) resolveModelSlot(config, id);
  }
  return modelSlots.map(slot => resolveModelSlot(config, slot.id));
}

/** Slot inheritance stays unchanged; automatic free routing is an execution policy. */
export function resolveSettlementModelRoutes(config, explicit) {
  if (explicit != null) return [{ route: explicit, automatic: false }];
  const resolved = resolveModelSlot(config, 'settlement');
  const primary = { route: resolved.route, automatic: false };
  if (resolved.status !== 'inherited' || config.settlementFreeFallback !== true) return [primary];
  const free = ['1/gpt-6.1-sol', '2-2/gpt-6.1-sol']
    .filter(model => model !== resolved.route.model)
    .map(model => ({ route: { provider: resolved.route.provider, model }, automatic: true }));
  return [...free, primary];
}

/** 保留旧调用方的内存覆盖。正式五岗读持久化槽位，其余辅助调用沿用辅助槽。 */
export function resolveLivingWorldModelRoute(config, role) {
  const explicitRole = config?.roleOverrides?.[role];
  if (explicitRole != null) {
    const provider = explicitRole.provider?.trim() || config?.main?.provider;
    if (typeof provider === 'string' && provider.trim() && typeof explicitRole.model === 'string' && explicitRole.model.trim()) {
      return route({ ...explicitRole, provider, model: explicitRole.model.trim() });
    }
  }
  const id = `lw.${role === 'narrate' ? 'narrator' : role === 'adjudicate' ? 'arbiter' : role}`;
  return resolveModelSlot(config, slotsById.has(id) ? id : 'auxiliary').route;
}

export function resolveAgentTavernSettlementRoutes(config, explicit) {
  if (explicit != null) return resolveSettlementModelRoutes(config, explicit);
  const slot = resolveModelSlot(config, 'at.settlement');
  return slot.source === 'main' ? resolveSettlementModelRoutes(config) : [{ route: slot.route, automatic: false }];
}

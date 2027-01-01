import { roleModelSlots, resolveModelSlot } from './model-slot-inheritance.mjs';

export const modelKey = selection => selection?.provider && selection?.model ? `${selection.provider}::${selection.model}` : '';

export function catalogModels(provider) {
  const byId = new Map(provider.modelDetails?.map(row => [row.id, row]));
  return (provider.models ?? []).map(row => {
    const model = typeof row === 'string' ? { id: row } : row;
    return { ...byId.get(model.id), ...model };
  });
}

export function playableModelKeys(providers) {
  const keys = [];
  for (const p of providers ?? []) {
    if (!p || p.enabled === false || p.active === false) continue;
    const local = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(String(p.baseUrl || p.baseURL || p.endpoint || ''));
    if (!(local || p.keyConfigured || p.keyState === 'configured' || p.hasKey || p.keyMasked || p.credentialConfigured)) continue;
    for (const model of p.models ?? []) {
      if (model && model.enabled !== false) keys.push(p.id + '::' + (model.id ?? model));
    }
  }
  return keys;
}

export function modelChoice(choices, key) {
  const label = key ? `未启用 · ${key}` : '未选择模型';
  return choices.find(row => row.key === key) ?? { key: key ?? '', label, modelLabel: label, providerName: '', ctx: '' };
}

export function selectedWriter(runtimeId, protocol, overrides, choices) {
  const slot = runtimeId === 'agent-tavern' ? 'at.writer' : protocol === 'lw-work/v1' ? 'lw.narrator' : null;
  const key = slot && modelKey(overrides?.[slot]);
  if (!key) return null;
  return modelChoice(choices, key);
}
export function selectionOf(key) {
  if (!key) return null;
  const [provider, ...parts] = key.split('::');
  if (!provider || !parts.join('::')) throw new Error('请选择完整的提供方和模型。');
  return { provider, model: parts.join('::') };
}

export function backgroundOptions(overrides, choices, esc) {
  const settlement = modelKey(overrides?.settlement), auxiliary = modelKey(overrides?.auxiliary);
  const separate = settlement !== auxiliary || Boolean(overrides?.settlement?.model && !settlement || overrides?.auxiliary?.model && !auxiliary);
  return `${separate ? '<option disabled selected>分别配置</option>' : ''}
    <option value="" ${!separate && !settlement ? 'selected' : ''}>默认分流</option>
    ${options(choices, separate ? '' : settlement, esc)}`;
}

function options(choices, key, esc) {
  const missing = key && !choices.some(row => row.key === key);
  return (missing ? `<option selected disabled value="${esc(key)}">未启用 · ${esc(key)}</option>` : '') +
    choices.map(row => `<option value="${esc(row.key)}" ${row.key === key ? 'selected' : ''}>${esc(row.modelLabel ? row.label : `${row.label} · ${row.providerName}`)}</option>`).join('');
}

export function roleSelectors({ scene, choices, mainKey, overrides = {}, esc, mobile }) {
  const main = mainKey?.includes('::') ? selectionOf(mainKey) : null;
  return roleModelSlots.filter(row => row.scene === scene).map(({ id, label }) => {
    const key = modelKey(overrides[id]);
    const { source, route } = resolveModelSlot({ main, overrides: { ...overrides, [id]: null } }, id);
    const from = { settlement: '通用结算', auxiliary: '辅助', main: '主力' }[source] ?? '主力';
    const policy = id === 'at.settlement' && source === 'main';
    const origin = policy ? '默认结算策略' : `跟随${from}`;
    const inherited = modelChoice(choices, modelKey(route));
    const name = inherited.modelLabel || inherited.label;
    const inherit = `${key ? origin : '继承'} · ${name}`;
    const showProvider = !key && inherited.providerName;
    const hint = showProvider ? [policy ? '默认候选' : '', inherited.providerName, route.model !== name ? route.model : ''].filter(Boolean).join(' · ') : '';
    return `<div class="${mobile ? 'm-field' : 'form-field'} rph-role" ${key ? 'data-custom' : ''}>
      <label class="${mobile ? 'm-label' : 'form-label'}" for="slot-${id}">${label}<span class="rph-role-source" aria-hidden="true">${key ? '单独指定' : origin}</span></label>
      <select class="${mobile ? 'm-select' : 'form-select'}" id="slot-${id}" data-task-slot="${id}" ${hint ? `aria-describedby="route-${id}"` : ''}>
        <option value="" ${key ? '' : 'selected'}>${esc(inherit)}</option>${options(choices, key, esc)}
      </select>${hint ? `<span class="rph-route" id="route-${id}">${esc(hint)}</span>` : ''}</div>`;
  }).join('');
}

// Slot storage replaces a table. Queue same-client mutations and merge only the keys owned by each action.
export function createSlotEditor(api, onRead) {
  let pending = Promise.resolve();
  function enqueue(fn) {
    const operation = pending.then(fn);
    pending = operation.catch(() => {});
    return operation;
  }
  async function read() {
    const snapshot = await api.slots?.read?.();
    if (!snapshot?.overrides) throw new Error('无法读取现有模型分配，本次更改未保存。');
    return snapshot.overrides;
  }
  function update(changes, preview) {
    return enqueue(async () => {
      const current = await read(), overrides = { ...current };
      for (const [id, key] of changes) {
        if (preview && modelKey(current[id]) !== modelKey(preview[id])) {
          onRead(current);
          throw new Error('预览后岗位分配已变化，请取消并重新导入。');
        }
        if (key) overrides[id] = selectionOf(key);
        else delete overrides[id];
      }
      try {
        const saved = await api.slots.save(overrides);
        if (!saved?.overrides || changes.some(([id, key]) => modelKey(saved.overrides[id]) !== key)) throw new Error('未收到模型分配的保存回执。');
        onRead(saved.overrides);
      } catch (error) { onRead(current); throw error; }
    });
  }
  const save = (keys, key) => update(keys.map(id => [id, key]));
  save.read = () => enqueue(read);
  save.applyPreset = update;
  return save;
}

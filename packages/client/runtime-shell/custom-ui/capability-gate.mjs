import { fields, freeze, safeJson, uiError } from './protocol.mjs';

// card_iframe permits the isolated bridge origin, never same-origin access to the shell.
export const SENSITIVE_UI_CAPABILITIES = Object.freeze(['auto_send_message', 'invoke_model', 'network_fetch', 'card_iframe']);
const capability = value => {
  if (!SENSITIVE_UI_CAPABILITIES.includes(value)) throw uiError('CUSTOM_UI_CAPABILITY_UNKNOWN', '脚本能力未开放');
  return value;
};
function cardIdentity(input) {
  fields(input, ['workspaceId', 'runtimeId', 'workId', 'cardRevision']);
  for (const name of ['workspaceId', 'runtimeId', 'workId', 'cardRevision']) {
    if (typeof input[name] !== 'string' || !input[name].trim()) throw uiError('CUSTOM_UI_CARD_IDENTITY', '须绑定完整作品卡身份与内容 revision');
  }
  return freeze(safeJson(Object.fromEntries(['workspaceId', 'runtimeId', 'workId', 'cardRevision'].map(name => [name, input[name]])), true));
}
const cardKey = input => JSON.stringify(cardIdentity(input));

/** Trusted side only. Never publish the decision authority to a sandboxed document. */
export function createCardCapabilityGate({ authorizeDecision } = {}) {
  if (typeof authorizeDecision !== 'function') throw uiError('CUSTOM_UI_CAPABILITY_BINDING', '须提供宿主显式逐卡授权核验');
  const decisions = new Map(), running = new Set(), versions = new Map(); let retired = false;
  const key = (card, name) => cardKey(card) + ':' + capability(name);
  const active = () => { if (retired) throw uiError('CUSTOM_UI_RETIRED', '逐卡能力门已关闭'); };
  const allowed = (card, name) => !retired && decisions.get(key(card, name)) === true;
  const assertGranted = (card, name) => {
    active(); if (!allowed(card, name)) throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '此作品卡尚未明确授权该能力');
  };
  return Object.freeze({
    isGranted: allowed, assertGranted,
    grantVersion: (card, name) => allowed(card, name) ? versions.get(key(card, name)) : undefined,
    async decide(input) {
      active(); fields(input, ['card', 'capability', 'allow', 'confirmation']);
      const card = cardIdentity(input.card), name = capability(input.capability), id = key(card, name);
      if (typeof input.allow !== 'boolean') throw uiError('CUSTOM_UI_CAPABILITY_DECISION', '授权决定须明确 allow');
      const generation = (versions.get(id) ?? 0) + 1; versions.set(id, generation);
      if (await authorizeDecision({ card, capability: name, allow: input.allow, confirmation: input.confirmation }) !== true)
        throw uiError('CUSTOM_UI_CAPABILITY_DECISION', '逐卡授权未获宿主明确确认');
      active(); if (versions.get(id) !== generation) throw uiError('CUSTOM_UI_CAPABILITY_STALE', '授权决定已被较新决定取代');
      decisions.set(id, input.allow);
      if (!input.allow) for (const row of running) if (row.key === id) row.abort.abort();
      return freeze({ card, capability: name, allowed: input.allow });
    },
    bindScript({ card: input, handlers } = {}) {
      active(); const card = cardIdentity(input);
      if (!handlers || Object.keys(handlers).some(name => !SENSITIVE_UI_CAPABILITIES.includes(name) || typeof handlers[name] !== 'function'))
        throw uiError('CUSTOM_UI_CAPABILITY_BINDING', '须提供受控脚本能力 handler');
      const functions = { ...handlers }; let closed = false;
      const owned = new Set();
      return Object.freeze({
        async request(input) {
          if (closed) throw uiError('CUSTOM_UI_RETIRED', '脚本通道已关闭');
          fields(input, ['capability', 'payload', 'signal']); const name = capability(input.capability);
          assertGranted(card, name);
          if (typeof functions[name] !== 'function') throw uiError('CUSTOM_UI_CAPABILITY_BINDING', '当前宿主未提供该能力');
          const payload = freeze(safeJson(input.payload ?? {}, true)), abort = new AbortController();
          const forward = () => abort.abort(input.signal.reason); input.signal?.addEventListener('abort', forward, { once: true });
          if (input.signal?.aborted) forward();
          let settle; const done = new Promise(yes => { settle = yes; });
          const row = { key: key(card, name), abort, done }; running.add(row); owned.add(row);
          try {
            // Recheck after crossing into the scheduling boundary, before any host effect.
            await Promise.resolve(); assertGranted(card, name); abort.signal.throwIfAborted();
            const result = await functions[name]({ card, capability: name, payload, signal: abort.signal });
            assertGranted(card, name); abort.signal.throwIfAborted(); return freeze(safeJson(result));
          } catch (error) {
            if (/^CUSTOM_UI_[A-Z_]+$/.test(error?.code ?? '')) throw error;
            throw Object.assign(uiError('CUSTOM_UI_CAPABILITY_FAILED', '受控能力未完成，请在主界面核对结果'), { unknown: true });
          } finally { input.signal?.removeEventListener('abort', forward); running.delete(row); owned.delete(row); settle(); }
        },
        async close() { closed = true; for (const row of owned) row.abort.abort(); await Promise.all([...owned].map(row => row.done)); },
      });
    },
    async close() { retired = true; decisions.clear(); for (const row of running) row.abort.abort(); await Promise.all([...running].map(row => row.done)); },
  });
}

/** Independent bridges: script never receives the deterministic backend or a raw variable setter. */
export function createCardUiChannels({ card: input, gate, state, actionBridge, actionCapabilities = {}, handlers = {} } = {}) {
  const card = cardIdentity(input), scope = state?.getSnapshot?.().scope;
  if (!scope || typeof state.subscribe !== 'function' || typeof actionBridge?.invoke !== 'function' ||
    ['workspaceId', 'runtimeId', 'workId'].some(name => scope[name] !== card[name] || actionBridge.scope?.[name] !== card[name]) ||
    ['sessionId', 'branchId'].some(name => !scope[name] || scope[name] !== actionBridge.scope?.[name]))
    throw uiError('CUSTOM_UI_SCOPE_MISMATCH', '卡身份、变量和动作桥须在同一作品维度');
  if (typeof gate?.assertGranted !== 'function') throw uiError('CUSTOM_UI_CAPABILITY_BINDING', '须连接逐卡能力门');
  for (const [action, name] of Object.entries(actionCapabilities)) {
    capability(name); if (!actionBridge.hasAction(action)) throw uiError('CUSTOM_UI_ACTION_UNDECLARED', '能力映射引用未声明动作');
  }
  for (const name of SENSITIVE_UI_CAPABILITIES) if (actionBridge.hasAction(name) && actionCapabilities[name] !== name)
    throw uiError('CUSTOM_UI_CAPABILITY_BINDING', '敏感同名动作必须显式绑定能力门');
  const mapping = { ...actionCapabilities }, script = gate.bindScript({ card, handlers }); let closed = false;
  const guardedActions = gate.bindScript({ card, handlers: Object.fromEntries([...new Set(Object.values(mapping))].map(name => [name,
    ({ payload, signal }) => actionBridge.invoke({ ...payload, signal })])) });
  const subscriptions = new Set();
  const active = () => { if (closed) throw uiError('CUSTOM_UI_RETIRED', '卡 UI 通道已关闭'); };
  const variables = Object.freeze({
    getSnapshot() { active(); return freeze(safeJson(state.getSnapshot())); },
    subscribe(listener) {
      active(); if (typeof listener !== 'function') throw uiError('CUSTOM_UI_INPUT', '订阅须提供回调');
      const cancel = state.subscribe((snapshot, update) => listener(freeze(safeJson(snapshot)), freeze(safeJson(update))));
      subscriptions.add(cancel); return () => { subscriptions.delete(cancel); cancel(); };
    },
    invoke(input) {
      active(); if (mapping[input?.actionId]) {
        const { signal, ...payload } = input;
        return guardedActions.request({ capability: mapping[input.actionId], payload, signal });
      }
      return actionBridge.invoke(input);
    },
  });
  return Object.freeze({ variables, script,
    async close() { closed = true; for (const cancel of subscriptions) cancel(); subscriptions.clear(); await Promise.all([script.close(), guardedActions.close()]); },
  });
}

/** ID-based lazy loading: no enumeration/evaluation of the unselected catalogue. */
export function createSelectedTemplateRenderer({ loadEntry, renderTemplate } = {}) {
  if (typeof loadEntry !== 'function' || typeof renderTemplate !== 'function') throw uiError('CUSTOM_UI_TEMPLATE_BINDING', '须提供按 ID 读取与可信模板渲染器');
  return Object.freeze({
    async render(input) {
      fields(input, ['card', 'selectedIds', 'variables', 'signal']); const card = cardIdentity(input.card);
      if (!Array.isArray(input.selectedIds) || input.selectedIds.some(id => typeof id !== 'string' || !id.trim()))
        throw uiError('CUSTOM_UI_TEMPLATE_SELECTION', '须提供当轮已选中的条目 ID');
      const variables = freeze(safeJson(input.variables ?? {})), result = [];
      for (const id of new Set(input.selectedIds)) {
        input.signal?.throwIfAborted();
        const entry = await loadEntry(id, { card, signal: input.signal });
        if (!entry || entry.id !== id) throw uiError('CUSTOM_UI_TEMPLATE_MISSING', '选中条目未找到或身份不符');
        input.signal?.throwIfAborted();
        const rendered = await renderTemplate(freeze(safeJson(entry, true)), variables, { card, signal: input.signal });
        input.signal?.throwIfAborted(); result.push(freeze({ id, rendered: safeJson(rendered, true) }));
      }
      return Object.freeze(result);
    },
  });
}

import { isDeepStrictEqual } from 'node:util';
import { hasActionPanel } from '../agent-tavern-runtime/action-sources.mjs';
import { agentEjsContext } from '../agent-tavern-runtime/ejs-chain.mjs';
import { savedMessages } from '../agent-tavern-runtime/message-history.mjs';
import { safeJson } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { frameMessageText } from '../compatibility/st-compat/legacy-workshop-card/ui-template-updates.mjs';
import { validateLegacyWorkshopValue } from '../compatibility/st-compat/legacy-workshop-card/variables.mjs';
import { hostError, object } from './batch1-02-host-support.mjs';

// A scoped pack has only template-owned roots. They must not also be rendered
// as a generic HUD, injected into opening macros or sent to every Helper.
export function visualInputs(pack, session) {
  if (!pack.authorState?.namespaced) return { pack, session };
  const ui = pack.ui.hud ? { ...pack.ui, hud: { ...pack.ui.hud, fields: [] } } : pack.ui;
  return { pack: { ...pack, ui, stateSchema: {} }, session: { ...session, state: {}, opening: frameMessageText(session.opening) } };
}

export function displayEjsContext(pack, session) {
  const context = agentEjsContext({ pack, session });
  if (pack.authorState?.namespaced) {
    context.variables.stat_data = {};
    context.variableScopes.initial.stat_data = {};
    for (const row of context.messages) {
      if (row.data) row.data.stat_data = {};
      if (row.role === 'assistant') row.content = frameMessageText(row.content);
    }
  }
  return context;
}

// Move, don't duplicate, the per-floor states from this one public projection.
// The save and the writer's inputs are never changed by building a view.
export function projectTemplateProtocol(pack, session, helper) {
  const declaration = pack.authorState;
  if (!declaration?.enabled || declaration.protocol !== 'merge') return;
  const templates = declaration.uiTemplates ?? [];
  if (!declaration.namespaced) return { templates, state: structuredClone(session.state) };
  const checkpoints = helper.messages.map(({ messageId, data }) => {
    const state = data.stat_data;
    data.stat_data = {};
    return { messageId, state };
  });
  return { namespaced: true, templates, state: structuredClone(session.state), checkpoints };
}

export function templateHasActions(pack, templates, state, granted) {
  if (!pack.authorState?.namespaced) return hasActionPanel(templates, state, granted);
  return templates.some(row => row.sourcePath && hasActionPanel([row], state[row.id], granted));
}

// A Helper replaces stat_data for a specific floor. The script sees the
// original local shape, never the enclosing map. Reassemble it from that
// floor, not from the newest turn, before the existing fenced save.
export function scopedHelperOperation(pack, session, operation, template, granted) {
  if (!pack.authorState?.namespaced) return operation;
  if (!granted) throw hostError('CUSTOM_UI_CAPABILITY_DENIED', '本卡脚本授权已撤回');
  const owner = template?.sourcePath && pack.authorState.uiTemplates.find(t =>
    t.id === template.id && t.sourcePath === template.sourcePath);
  let batch;
  const scoped = (variables, index) => {
    if (!object(variables) || !Object.hasOwn(variables, 'stat_data')) return variables;
    if (!owner) throw hostError('ORIGINAL_HELPER_WRITE_SCOPE', '请从已授权的原面板更新本面板变量');
    if (operation.kind === 'messages' && operation.messages.length > 1) batch ??= savedMessages(session);
    const point = Number.isSafeInteger(index) && index >= 0 && (batch ? batch[index] : savedMessages(session, { from: index, to: index })[0]);
    const before = point?.state?.[owner.id], after = variables.stat_data;
    const visible = safeJson(before);
    if (!object(visible) || !object(after) || Object.keys(after).length !== Object.keys(visible).length ||
        Object.keys(after).some(key => !Object.hasOwn(visible, key)))
      throw hostError('ORIGINAL_HELPER_WRITE_SCOPE', '楼层或变量与本面板声明不一致');
    safeJson(after, true);
    const local = { ...before };
    for (const definition of owner.fields) {
      const key = definition.field;
      if (isDeepStrictEqual(visible[key], after[key])) continue;
      // A partial public projection is not an editable copy of the entire object.
      if (definition.readonly || !isDeepStrictEqual(visible[key], before[key]))
        throw hostError('ORIGINAL_HELPER_WRITE_SCOPE', '面板不能替换只读或未完整公开的变量');
      local[key] = validateLegacyWorkshopValue(definition, after[key]);
    }
    return { ...variables, stat_data: { ...point.state, [owner.id]: local } };
  };
  if (operation.kind === 'variables' && operation.type === 'message')
    return { ...operation, variables: scoped(operation.variables, operation.message_id) };
  if (operation.kind === 'messages' && Array.isArray(operation.messages)) return { ...operation,
    messages: operation.messages.map(patch => {
      if (patch.data != null) return { ...patch, data: scoped(patch.data, patch.message_id) };
      if (patch.swipes_data !== undefined && !Array.isArray(patch.swipes_data))
        throw hostError('ORIGINAL_HELPER_WRITE_SCOPE', '消息变量需要按原楼层提交');
      if (patch.swipes_data?.length)
        return { ...patch, swipes_data: [scoped(patch.swipes_data[0], patch.message_id), ...patch.swipes_data.slice(1)] };
      return patch;
    }) };
  return operation;
}

import { fields, safeJson, uiError } from './custom-ui/protocol.mjs';
import { sanitizeDisplayHtml, safeDisplayCss } from '../../compatibility/play-display-regex.mjs';
import { createStateSubscription, createControlledActionBridge } from './custom-ui/index.mjs';
import { validateTurnResonanceCapability } from './turn-resonance-consumer.mjs';

const keys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
export function visualUiScopeKey(scope) { return JSON.stringify(keys.map(key => scope?.[key])); }

/** Only the issued public snapshot and three static declaration kinds cross into the browser. */
export function validateCooperativeVisualUi(value, play) {
  if (value === undefined || value === null) return null;
  const fail = () => { throw uiError('CUSTOM_UI_VISUAL_SNAPSHOT', '可视化快照与当前协作会话不一致'); };
  const source = value.snapshot, scope = source?.scope;
  if (!['cooperative-rp-runtime','agent-tavern','agent-tavern-runtime'].includes(play?.runtimeId) || !scope || Object.keys(scope).length !== keys.length
    || !keys.every(key => typeof scope[key] === 'string' && scope[key].trim() && scope[key] === play.memoryScope?.[key])
    || !['runtimeId','workId','sessionId'].every(key => scope[key] === play[key])
    || !Number.isSafeInteger(source.revision) || source.revision < 0 || !source.values || Array.isArray(source.values)
    || !Array.isArray(value.surfaces)) fail();
  const snapshot = safeJson({ scope, revision: source.revision, values: source.values }, true);
  const ids = new Set();
  const surfaces = value.surfaces.map(row => {
    fields(row, ['id','kind','title','html','css','actions','height']);
    if (typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id) || !['hud','inline_card','panel_stage'].includes(row.kind)
      || typeof row.title !== 'string' || !row.title.trim() || typeof row.html !== 'string'
      || !Array.isArray(row.actions) || row.actions.length || row.height !== undefined && (!Number.isSafeInteger(row.height) || row.height < 80 || row.height > 2048)) fail();
    ids.add(row.id);
    const safe = sanitizeDisplayHtml(row.html);
    return safeJson({ id: row.id, kind: row.kind, title: row.title, html: safe.html,
      css: safe.css + '\n' + safeDisplayCss(row.css ?? ''), actions: [], ...(row.height === undefined ? {} : { height: row.height }) }, true);
  });
  const result = { snapshot, surfaces };
  if (Object.hasOwn(value, 'turnResonance')) result.turnResonance = validateTurnResonanceCapability(value.turnResonance, result, play, validateCooperativeVisualUi);
  return result;
}

/** Read-only subscription feeds the established isolated channel; it creates no runtime, ticket or write. */
export function createCooperativeVisualBinding(initial) {
  let projection = initial, listener;
  const state = createStateSubscription({ scope: initial.snapshot.scope, publicFields: 'host-projected',
    readSnapshot: () => ({ revision: projection.snapshot.revision, state: projection.snapshot.values }),
    subscribeState: fn => { listener = fn; return () => { listener = null; }; } });
  const actionBridge = createControlledActionBridge({ scope: initial.snapshot.scope, actions: [],
    readRevision: () => state.getSnapshot().revision, assertAccess: () => false,
    dispatch: () => { throw uiError('CUSTOM_UI_ACTION_UNDECLARED', '确定性可视化不执行动作'); } });
  return { scope: initial.snapshot.scope, state, actionBridge,
    publish(next) {
      if (visualUiScopeKey(next.snapshot.scope) !== visualUiScopeKey(initial.snapshot.scope)) throw uiError('CUSTOM_UI_SCOPE_MISMATCH', '可视化不可跨会话更新');
      if (next.snapshot.revision < state.getSnapshot().revision) return false;
      projection = next; listener?.({ revision: next.snapshot.revision, state: next.snapshot.values });
      return true;
    },
    async close() { await actionBridge.retire(); state.dispose(); },
  };
}

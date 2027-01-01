import { randomUUID } from 'node:crypto';
import { createLocalCardBridgeHost } from '../compatibility/st-compat/bridge/local-host.mjs';
import { createStSessionCardApi } from '../compatibility/st-compat/bridge/session-api.mjs';
import { SENSITIVE_UI_CAPABILITIES } from '../client/runtime-shell/custom-ui/capability-gate.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { compileStDomAliasDeclaration } from '../compatibility/st-compat/bridge/dom-aliases.mjs';

/** Supplies the proven bridge; the session and durable capability gate retain authority. */
export function createStCardBridge02({ rowFor, project, worldbook, handlers = {}, bridgeFactory = createLocalCardBridgeHost }) {
  let gate, captureBookScope, host, opening, retired = false;
  const resources = new Map(), bindings = new Map(), approvedRows = new Set();
  const ensureHost = async () => { if (!host) { opening ??= bridgeFactory(); host = await opening; } return host; };
  const check = () => { if (retired) throw hostError('ST_API_CLOSED', '卡片供应已关闭'); };
  const declared = row => {
    check();
    if (!row.session.compiled.cardUi.iframe) throw hostError('ST_CARD_UI_UNDECLARED', '作品未声明 cardUi.iframe');
    if (!gate) throw hostError('CUSTOM_UI_CAPABILITY_BINDING', '默认宿主尚未供应逐卡能力门');
  };
  const allowed = row => { declared(row); gate.assertGranted(row.cardIdentity, 'card_iframe'); };
  const bind = (row, subscribe = true) => {
    allowed(row);
    if (!bindings.has(row)) {
      const api = createStSessionCardApi({ session: row.session, card: row.cardIdentity, capabilityGate: gate, handlers });
      bindings.set(row, { api, events: [] });
    }
    const binding = bindings.get(row);
    if (subscribe) binding.stop ??= binding.api.subscribeEvents(event => binding.events.push(event));
    return binding;
  };
  const release = id => { const entry = resources.get(id); if (!entry) return; entry.resource.release(); resources.delete(id); };
  return Object.freeze({
    bindWorldbookScope(capture) { captureBookScope = capture; },
    bindGate(supplied) { if (gate && gate !== supplied) throw hostError('ST_API_BINDING', '卡片能力门已有 owner'); gate = supplied; },
    async frameOrigins() {
      check();
      const approved = [...approvedRows].some(row => gate?.isGranted(row.cardIdentity, 'card_iframe'));
      return approved ? [(await ensureHost()).origin] : [];
    },
    async prepare(row) {
      if (row.session.compiled.cardUi.iframe && gate?.isGranted(row.cardIdentity, 'card_iframe')) {
        approvedRows.add(row); await ensureHost();
      }
    },
    project(row) {
      if (!row.session.compiled.cardUi.iframe || !gate) return undefined;
      const original = row.session.compiled.original, source = original?.data ?? original?.character ?? original;
      const stDomAliases = compileStDomAliasDeclaration(source?.extensions?.rph_st_dom_aliases);
      return { card: row.cardIdentity, grants: Object.fromEntries(SENSITIVE_UI_CAPABILITIES.map(name => [name, gate.isGranted(row.cardIdentity, name)])),
        ...(stDomAliases.length ? { stDomAliases } : {}),
        ...(host && gate.isGranted(row.cardIdentity, 'card_iframe') ? { origin: host.origin } : {}) };
    },
    async invoke(method, input) {
      check();
      const bookRead = method === 'dispatch' && input?.method === 'getWorldbook';
      fields(input, ['runtimeId', 'workId', 'sessionId', ...(method === 'provision' ? ['declaration'] : method === 'release' ? ['resourceId'] : method === 'dispatch' ? ['method', 'args'] : []),
        ...(bookRead ? ['valueOnly'] : [])]);
      if (bookRead && Object.hasOwn(input, 'valueOnly') && typeof input.valueOnly !== 'boolean')
        throw hostError('HOST_02_INPUT', 'valueOnly 须为布尔值');
      if (input.runtimeId !== 'sillytavern') throw hostError('ST_API_SCOPE', '卡片供应只属于当前 ST 会话');
      // The desktop owner can request a single issued page. This is not a
      // guest helper and may never open or reactivate a session via rowFor.
      if (method === 'dispatch' && input.method === 'readFooterDocument') {
        if (!Array.isArray(input.args) || input.args.length !== 1) throw hostError('HOST_02_INPUT', '底栏取页参数无效');
        const request = input.args[0];
        fields(request, ['scope', 'cardRevision', 'expectedRevision', 'templateId', 'slot', 'ticket']);
        const keys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
        fields(request.scope, keys);
        if (!worldbook || !gate || keys.some(key => typeof request.scope[key] !== 'string' || !request.scope[key].trim()) ||
            ['runtimeId', 'workId', 'sessionId'].some(key => request.scope[key] !== input[key]))
          throw hostError('ST_API_SCOPE', '底栏不属于当前存档');
        const verify = captureBookScope?.(request.scope);
        if (!verify) throw hostError('ST_API_SCOPE', '请从当前存档打开底栏');
        verify();
        const value = await worldbook('readFooterDocument', request, verify, gate);
        check(); verify();
        return { value };
      }
      if (method === 'release') {
        const entry = resources.get(input.resourceId);
        if (entry && ['runtimeId', 'workId', 'sessionId'].some(key => entry.row.scope[key] !== input[key])) throw hostError('ST_API_SCOPE', '资源不属于当前会话');
        release(input.resourceId); return { released: true };
      }
      const row = await rowFor(input); declared(row);
      if (method === 'read') {
        if (gate.isGranted(row.cardIdentity, 'card_iframe')) { approvedRows.add(row); await ensureHost(); }
        return project(row);
      }
      // Only the panel's one-shot book reader opts out of snapshots and event subscriptions.
      const valueOnly = bookRead && input.valueOnly === true;
      const binding = bind(row, !valueOnly);
      if (method === 'events') return { events: binding.events.splice(0), snapshot: project(row) };
      const verify = captureBookScope?.(row.scope);
      const dispatch = (command, args) => {
        if (!['st.worldbook.read', 'st.worldbook.write'].includes(command)) return binding.api.dispatch(command, args);
        if (!verify || !worldbook) throw hostError('ST_WORLDBOOK_SCOPE', '请从当前档案打开世界书');
        verify(); allowed(row);
        const read = command === 'st.worldbook.read';
        if (!Array.isArray(args) || args.length !== 1) throw hostError('ST_WORLDBOOK_INPUT', '世界书命令参数无效');
        const request = args[0];
        fields(request, read ? ['name'] : ['name', 'expectedRevision', 'command', 'entries', 'uids']);
        return worldbook(read ? 'readWorldbook' : 'writeWorldbook', { ...request, scope: row.scope,
          cardRevision: row.cardIdentity.cardRevision, ...(read && { expectedRevision: String(row.session.revision) }) }, verify, gate);
      };
      if (method === 'dispatch') {
        const value = await dispatch(input.method, input.args);
        if (bookRead) {
          allowed(row);
          if (bindings.get(row) !== binding) throw hostError('ST_API_CLOSED', '卡片会话已关闭');
        }
        return valueOnly ? { value } : { value, snapshot: project(row) };
      }
      if (method !== 'provision') throw hostError('ST_API_UNIMPLEMENTED', '卡片供应方法未声明');
      const declaration = input.declaration;
      fields(declaration, ['sessionId', 'token', 'nonce', 'html', 'css', 'script', 'actions', 'stDomAliases']);
      if (['sessionId', 'token', 'nonce'].some(key => typeof declaration[key] !== 'string' || !declaration[key]) ||
        ['html', 'css', 'script'].some(key => typeof declaration[key] !== 'string') || !Array.isArray(declaration.actions) || declaration.actions.length)
        throw hostError('ST_API_INPUT', '卡片面板声明无效');
      if (declaration.stDomAliases !== undefined && JSON.stringify(compileStDomAliasDeclaration({ selectors: declaration.stDomAliases })) !== JSON.stringify(binding.api.stDomAliases))
        throw hostError('ST_API_DOM_DECLARATION', '别名名单与当前作品声明不符');
      approvedRows.add(row); await ensureHost();
      allowed(row);
      const resourceId = randomUUID();
      const resource = host.provision({ ...declaration, stDomAliases: binding.api.stDomAliases, snapshot: { scope: row.scope, revision: row.session.readSnapshot().revision,
        values: row.session.readPublicSnapshot().state }, dispatch: (method, args) => { allowed(row); return dispatch(method, args); } });
      resources.set(resourceId, { resource, row });
      return { resourceId, url: resource.url, origin: resource.origin };
    },
    async releaseSession(row) {
      approvedRows.delete(row);
      for (const [id, entry] of resources) if (entry.row === row) release(id);
      const binding = bindings.get(row); if (binding) { binding.stop?.(); await binding.api.close(); bindings.delete(row); }
    },
    async close() {
      retired = true;
      for (const id of resources.keys()) release(id);
      for (const binding of bindings.values()) { binding.stop?.(); await binding.api.close(); }
      bindings.clear(); approvedRows.clear(); if (opening) await opening; await host?.close();
    },
  });
}

import { createCardCapabilityGate, SENSITIVE_UI_CAPABILITIES } from './custom-ui/capability-gate.mjs';

const keys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const same = (left, right) => keys.every(key => left?.[key] === right?.[key]);
const fail = (code, message) => Object.assign(new Error(message), { code });

/** The original registry requires synchronous provision; only that seam uses local XHR. */
export function createStCardBridgeRemote({ invoke, invokeSync, session, accept, authorize, onDiagnostic = () => {} }) {
  const gate = createCardCapabilityGate({ authorizeDecision: () => true }), pumps = new Map();
  const identity = () => {
    if (!session.compiled?.cardUi?.iframe || !session.cardBridge?.card) throw fail('ST_CARD_UI_UNDECLARED', '当前作品未供应 iframe');
    return structuredClone(session.scope);
  };
  const inputFor = scope => Object.fromEntries(['runtimeId', 'workId', 'sessionId'].map(key => [key, scope[key]]));
  const supplied = async value => {
    const declaration = value?.stShellState?.cardBridge;
    if (!declaration) return;
    for (const name of SENSITIVE_UI_CAPABILITIES) await gate.decide({ card: declaration.card, capability: name,
      allow: declaration.grants[name] === true, confirmation: 'host-confirmed-projection' });
  };
  const update = async (value, scope) => {
    if (!same(scope, session.scope)) return;
    await supplied(value);
    if (same(scope, session.scope)) accept(value);
  };
  const bridge = Object.freeze({
    get card() { return session.cardBridge?.card; },
    capabilityGate: gate,
    async authorize() {
      const scope = identity(), card = structuredClone(session.cardBridge.card);
      await authorize(card);
      await update(await invoke('read', inputFor(scope)), scope);
      return { scope, origin: session.cardBridge?.origin };
    },
    bridgeHost: Object.freeze({ provision(declaration) {
      const scope = identity(); gate.assertGranted(session.cardBridge.card, 'card_iframe');
      const data = Object.fromEntries(['sessionId', 'token', 'nonce', 'html', 'css', 'script', 'actions'].map(key => [key, declaration[key]]));
      if (declaration.stDomAliases !== undefined) data.stDomAliases = declaration.stDomAliases;
      const resource = invokeSync('provision', { ...inputFor(scope), declaration: data });
      return Object.freeze({ ...resource, release: () => invokeSync('release', { ...inputFor(scope), resourceId: resource.resourceId }) });
    } }),
    cardApi: Object.freeze({
      get stDomAliases() { return session.cardBridge?.stDomAliases; },
      async dispatch(method, args) {
        const scope = identity();
        const result = await invoke('dispatch', { ...inputFor(scope), method, args });
        await update(result.snapshot, scope);
        if (method === 'getWorldbook' && !same(scope, session.scope)) throw fail('ST_API_SCOPE', '读取世界书期间已切换存档');
        return result.value;
      },
      subscribeEvents(listener) {
        const scope = identity(), key = JSON.stringify(scope);
        let pump = pumps.get(key);
        if (!pump) {
          pump = { listeners: new Set(), stopped: false, timer: null }; pumps.set(key, pump);
          const tick = async () => {
            try {
              const result = await invoke('events', inputFor(scope));
              if (pump.stopped) return;
              await update(result.snapshot, scope);
              for (const event of result.events) for (const callback of pump.listeners) callback(event);
            } catch (error) {
              if (pump.stopped) return;
              // Read remains available after revoke; let the existing gate retire its lease.
              try { await update(await invoke('read', inputFor(scope)), scope); } catch { /* The original failure is reported below. */ }
              onDiagnostic(error); pump.stopped = true; pumps.delete(key);
            }
            if (!pump.stopped) pump.timer = setTimeout(tick, 250);
          };
          pump.timer = setTimeout(tick, 250);
        }
        pump.listeners.add(listener);
        return () => { pump.listeners.delete(listener); if (!pump.listeners.size) {
          pump.stopped = true; clearTimeout(pump.timer); pumps.delete(key);
        } };
      },
    }),
  });
  return { bridge, accept: supplied };
}

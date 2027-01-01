/** Additive transport; the old single-iframe DTO remains unchanged. Browser-safe. */
export const CUMULATIVE_APP_CONTRACT = 'creator-panel-cumulative-app@1';
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = v => typeof v === 'string' && v !== '';
const check = (ok, message) => { if (!ok) throw Object.assign(new Error(message), { code: 'CREATOR_PANEL_INPUT_INVALID' }); };
function exact(v, keys) {
  check(object(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k)), 'Cumulative transport fields differ');
}
export const CumulativeAppInput = Object.freeze({ parse(v) {
  check(object(v), 'Cumulative operation required');
  if (v.operation === 'read') {
    exact(v, ['operation', 'projectId', 'instanceId', 'requestId']);
    check(text(v.projectId) && text(v.instanceId) && (v.requestId === null || text(v.requestId)), 'Cumulative selection required');
  } else {
    const keys = v.operation === 'confirm' ? ['operation', 'sessionId', 'actionId']
      : v.operation === 'mapMessage' ? ['operation', 'sessionId', 'message'] : ['operation', 'sessionId'];
    exact(v, keys);
    check(['confirm', 'mapMessage', 'release'].includes(v.operation) && text(v.sessionId), 'Cumulative session required');
    if (v.operation === 'confirm') check(text(v.actionId), 'Cumulative action required');
    if (v.operation === 'mapMessage') check(object(v.message), 'Map message required');
  }
  return v;
} });
export function parseCumulativeAppResult(v) {
  check(object(v) && v.contract === CUMULATIVE_APP_CONTRACT, 'Cumulative result contract differs');
  check(['ready', 'unavailable', 'confirmed', 'intent', 'released'].includes(v.status), 'Cumulative result status differs');
  if (v.status === 'ready') {
    exact(v, ['contract', 'status', 'sessionId', 'main', 'map', 'hostLifecycleBridge']);
    check(text(v.sessionId) && v.main?.contract === 'creator-panel-cumulative-host@1'
      && v.main.status === 'ready' && v.main.sessionId === v.sessionId && text(v.main.document)
      && text(v.main.token) && text(v.main.nonce) && object(v.main.binding)
      && /^[a-f0-9]{64}$/.test(v.main.bindingKey ?? '') && Array.isArray(v.main.actions)
      && Number.isSafeInteger(v.main.binding.hostLifecycleGeneration), 'Cumulative main frame invalid');
    check(object(v.map) && text(v.map.sessionId) && Number.isSafeInteger(v.map.generation)
      && text(v.map.iframeHost?.document), 'Cumulative map frame invalid');
    check(v.hostLifecycleBridge?.contract === 'c01-cumulative-host-lifecycle-bridge@2'
      && /^http:\/\/127\.0\.0\.1:\d+\/c01-host-lifecycle$/.test(v.hostLifecycleBridge.url ?? ''), 'Cumulative lifecycle bridge invalid');
    check(!Object.hasOwn(v.main.binding, 'hostLifecycleGuard'), 'Process-local guard must not cross Remote');
  } else if (v.status === 'unavailable') {
    exact(v, ['contract', 'status', 'code']); check(text(v.code), 'Cumulative refusal code required');
  } else if (v.status === 'confirmed') {
    exact(v, ['contract', 'status', 'value']); check(object(v.value), 'Cumulative confirmation required');
  } else if (v.status === 'intent') {
    exact(v, ['contract', 'status', 'value']); check(v.value === null || object(v.value), 'Cumulative intent invalid');
  } else { exact(v, ['contract', 'status']); }
  return v;
}
export function cumulativeAppProtocol({ packageId, serviceKey, namespace }) {
  const codec = (typeSymbol, parse) => Object.freeze({ mode: 'strict', typeSymbol, create: () => ({ parse }) });
  return {
    schemas: [
      { name: 'CumulativeAppInput', create: () => CumulativeAppInput },
      { name: 'CumulativeAppResult', create: () => ({ parse: parseCumulativeAppResult }) },
    ],
    descriptors: [{ id: `${packageId}#${namespace}/cumulativeIframeHost`, service: serviceKey, namespace,
      method: 'cumulativeIframeHost', invocation: { kind: 'direct' },
      parameters: [{ name: 'input', wire: 'input', source: 'json', codec: codec('CumulativeAppInput', CumulativeAppInput.parse) }],
      result: codec('CumulativeAppResult', parseCumulativeAppResult) }],
  };
}

/**
 * r3-initial revision of the existing iframe contract (frozen 0531 revision untouched).
 *
 * Compatible extension for the C01 first-screen capability: a ready result may carry an
 * explicit initial binding instead of a turn binding. An initial binding has no turn/request
 * and storeVersion 0 — it is not a fabricated turn. Every old committed/clarification
 * binding keeps the exact old shape and key.
 */
export const CONTRACT = 'creator-panel-iframe-host@1';
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = v => typeof v === 'string' && v.length > 0;
const HASH = /^[a-f0-9]{64}$/;
export function invalid() {
  return Object.assign(new Error('Iframe host data is invalid'), { code: 'CREATOR_PANEL_RESULT_INVALID' });
}
export function isInitialBinding(v) {
  return object(v) && v.initial === true;
}
export function bindingKey(v) {
  if (!object(v) || !text(v.projectId) || !text(v.instanceId)
    || !HASH.test(v.sourceSha256) || !Number.isSafeInteger(v.generation) || v.generation < 0) throw invalid();
  if (isInitialBinding(v)) {
    if (v.storeVersion !== 0 || v.turnId !== null || v.requestId !== null) throw invalid();
    return JSON.stringify([v.projectId, v.instanceId, v.sourceSha256, 'initial', 0, v.generation]);
  }
  if (!text(v.turnId)) throw invalid();
  return JSON.stringify([v.projectId, v.instanceId, v.sourceSha256, v.turnId, v.generation]);
}
function copyBinding(v) {
  bindingKey(v);
  if (isInitialBinding(v)) {
    return Object.freeze({ projectId: v.projectId, instanceId: v.instanceId, sourceSha256: v.sourceSha256,
      initial: true, storeVersion: 0, turnId: null, requestId: null, generation: v.generation });
  }
  return Object.freeze({ projectId: v.projectId, instanceId: v.instanceId, sourceSha256: v.sourceSha256,
    turnId: v.turnId, generation: v.generation });
}
export const IframeInput = Object.freeze({ parse(v) {
  if (!object(v) || !['read', 'selfSend', 'confirm', 'release'].includes(v.operation)) throw invalid();
  const fields = {
    read: ['operation', 'projectId', 'instanceId', 'requestId'],
    selfSend: ['operation', 'sessionId', 'selectionId'],
    confirm: ['operation', 'sessionId', 'proposalId', 'actionId', 'expected'],
    release: ['operation', 'sessionId']
  }[v.operation];
  if (Object.keys(v).length !== fields.length || !fields.every(k => Object.hasOwn(v, k))) throw invalid();
  for (const k of fields) {
    if (k === 'expected') {
      if (!object(v.expected) || !text(v.expected.bindingKey) || !text(v.expected.instanceId)
        || !Number.isSafeInteger(v.expected.epoch) || v.expected.epoch < 0
        || !Number.isSafeInteger(v.expected.lifecycleGeneration) || v.expected.lifecycleGeneration < 0) throw invalid();
    } else if ((k === 'instanceId' || k === 'requestId') && v[k] === null) continue;
    else if (!text(v[k])) throw invalid();
  }
  return structuredClone(v);
} });
const CODES = new Set(['INPUTS_UNAVAILABLE', 'SOURCE_UNAVAILABLE', 'INSTANCE_UNAVAILABLE',
  'TURN_UNAVAILABLE', 'STALE_BINDING', 'ACTION_UNAVAILABLE', 'HOST_FAILED', 'RELEASED']);
export function parseIframeResult(v) {
  if (!object(v) || v.contract !== CONTRACT) throw invalid();
  if (v.status === 'unavailable') {
    if (!CODES.has(v.code)) throw invalid();
    return Object.freeze({ contract: CONTRACT, status: v.status, code: v.code });
  }
  if (v.status === 'released') return Object.freeze({ contract: CONTRACT, status: v.status });
  if (v.status === 'ready') {
    bindingKey(v.binding);
    if (!text(v.sessionId) || !text(v.document) || !text(v.token)
      || !Array.isArray(v.actions) || !v.actions.every(a => object(a) && text(a.id) && text(a.label))) throw invalid();
    return Object.freeze({ contract: CONTRACT, status: v.status, sessionId: v.sessionId,
      binding: copyBinding(v.binding), document: v.document, token: v.token,
      actions: Object.freeze(v.actions.map(a => Object.freeze({ id: a.id, label: a.label }))),
      stateReady: false });
  }
  if (v.status === 'pending' && text(v.proposalId) && text(v.actionId)) {
    return Object.freeze({ contract: CONTRACT, status: v.status, proposalId: v.proposalId, actionId: v.actionId });
  }
  if (v.status === 'confirmed' && text(v.sessionId) && typeof v.text === 'string') {
    bindingKey(v.binding);
    return Object.freeze({ contract: CONTRACT, status: v.status, sessionId: v.sessionId,
      binding: copyBinding(v.binding), text: v.text });
  }
  throw invalid();
}

// Keep the public Remote protocol factory when selecting this compatible revision.
// Its codecs must use this revision's parser so an initial/null-turn binding survives Remote.
export function iframeProtocol({ packageId, serviceKey, namespace }) {
  const strict = (name, create) => Object.freeze({ mode: 'strict', typeSymbol: name, create });
  return {
    schemas: [
      { name: 'IframeHostInput', create: () => IframeInput },
      { name: 'IframeHostResult', create: () => ({ parse: parseIframeResult }) }
    ],
    descriptors: [{ id: `${packageId}#${namespace}/iframeHost`, service: serviceKey, namespace,
      method: 'iframeHost', invocation: { kind: 'direct' },
      parameters: [{ name: 'input', wire: 'input', source: 'json', codec: strict('IframeHostInput', () => IframeInput) }],
      result: strict('IframeHostResult', () => ({ parse: parseIframeResult })) }]
  };
}

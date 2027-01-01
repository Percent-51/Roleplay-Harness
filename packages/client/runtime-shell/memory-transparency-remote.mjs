import { MEMORY_TRANSPARENCY_ENDPOINT, MEMORY_ACTIONS, exact, text, memoryWireError, validateMemoryBootstrap,
  validateMemoryActionInput, projectMemoryTransparencyResult } from './memory-transparency-wire.mjs';
const missing = () => memoryWireError('MEMORY_TRANSPARENCY_UNAVAILABLE', '当前会话尚未提供透明记忆。');
const retired = () => memoryWireError('MEMORY_TRANSPARENCY_RETIRED', '此记忆面板已退休，请打开当前会话。');
async function post(fetchImpl, body) {
  let response;
  try { response = await fetchImpl(MEMORY_TRANSPARENCY_ENDPOINT, { method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw memoryWireError('MEMORY_TRANSPARENCY_TRANSPORT', '记忆回执未收到，不会自动重投。'); }
  let reply;
  try { reply = await response.json(); } catch { throw memoryWireError('MEMORY_TRANSPARENCY_REPLY', '记忆回执无法读取，请重新核对。'); }
  if (exact(reply, ['ok', 'error']) && reply.ok === false && exact(reply.error, ['code', 'message', 'retryable'])
    && /^[A-Z][A-Z0-9_]{0,95}$/.test(reply.error.code) && text(reply.error.message) && reply.error.message.length <= 240
    && reply.error.retryable === false) throw memoryWireError(reply.error.code, reply.error.message);
  if (response.ok !== true) throw memoryWireError('MEMORY_TRANSPARENCY_HTTP', `记忆接口请求失败（HTTP ${response.status}）。`);
  if (!exact(reply, ['ok', 'value']) || reply.ok !== true) throw memoryWireError('MEMORY_TRANSPARENCY_REPLY', '记忆回执格式无效。');
  return reply.value;
}
export async function discoverMemoryTransparencyBinding({ boot = globalThis.__RPH_MEMORY_TRANSPARENCY__, fetchImpl = globalThis.fetch } = {}) {
  if (boot === undefined || boot === null) return null;
  if (!exact(boot, ['contract', 'endpoint']) || boot.contract !== 'memory-transparency-discovery@1'
    || boot.endpoint !== MEMORY_TRANSPARENCY_ENDPOINT || typeof fetchImpl !== 'function') throw missing();
  return validateMemoryBootstrap(await post(fetchImpl, { action: 'bootstrap' }));
}
export function createMemoryTransparencyRemote(bootstrap, fetchImpl = globalThis.fetch) {
  const bound = validateMemoryBootstrap(bootstrap);
  if (typeof fetchImpl !== 'function') throw missing();
  let live = true;
  const assertCurrent = () => { if (!live) throw retired(); };
  const invoke = async (action, input) => {
    assertCurrent();
    const owned = validateMemoryActionInput(action, input, bound.scope);
    let result;
    try { result = await post(fetchImpl, { bindingId: bound.bindingId, action, input: owned }); }
    catch (error) { assertCurrent(); throw error; }
    assertCurrent(); return projectMemoryTransparencyResult(action, result, bound.scope);
  };
  const service = Object.freeze(Object.fromEntries(MEMORY_ACTIONS.map(action => [action,
    action === 'read' ? () => invoke('read', {}) : input => invoke(action, input)])));
  return Object.freeze({ service, bindingKey: bound.bindingKey,
    witness: Object.freeze({ bindingId: bound.bindingId, scope: bound.scope, playRevision: bound.playRevision }),
    retire() { live = false; },
  });
}
/** Optional old usage stays synchronous/no-op; only an explicit discover() asks the authenticated host. */
export function createConfiguredMemoryTransparencyOptions({ bootstrap, fetchImpl = globalThis.fetch } = {}) {
  if (bootstrap === undefined || bootstrap === null) return {};
  const remote = createMemoryTransparencyRemote(bootstrap, fetchImpl);
  return { memoryTransparency: { service: remote.service, bindingKey: remote.bindingKey, witness: remote.witness },
    retireMemoryTransparency: remote.retire };
}

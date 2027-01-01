// Browser-only installation boundary; no Node/database imports in this graph.
const PREFIX = '/__managed/unified-memory/';
const MODULE = '/__managed/unified-execution/sillytavern-memory-browser.mjs';
const METHODS = new Set(['prepare', 'saved', 'beforeRetire', 'retired']);
const fail = (code, message) => Object.assign(new Error(message), { code });
let installation;

export async function installStUnifiedMemory({ enabled = false, managed, getContext,
  loadBrowserModule = () => import(MODULE), fetchImpl = globalThis.fetch } = {}) {
  if (!enabled) return { enabled: false };
  if (installation) return installation;
  if (!managed?.ready?.then || !managed.id || !managed.token || typeof getContext !== 'function') {
    throw fail('ST_MEMORY_BINDING', 'ST memory requires the original attached browser realm');
  }
  installation = (async () => {
    await managed.ready;
    const context = getContext();
    const identity = { workId: context.characters?.[context.characterId]?.avatar, sessionId: context.chatId };
    if (!identity.workId || !identity.sessionId || !context.chatMetadata?.integrity || context.groupId) {
      throw fail('ST_MEMORY_IDENTITY', 'Install ST memory only after exact single-character native locate');
    }
    let saveRevision = 0, lastSave = null;
    const module = await loadBrowserModule();
    const status = await module.installSillyTavernMemory({ enabled: true, async invoke(method, args) {
      if (!METHODS.has(method)) throw fail('ST_MEMORY_METHOD', 'ST memory invoke method is not allowed');
      try {
        const response = await fetchImpl(`${PREFIX}${method}`, { method: 'POST', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', 'X-Managed-Token': managed.token, 'X-Managed-Document': managed.id },
          body: JSON.stringify(args) });
        const result = await response.json();
        if (!response.ok || result?.ok !== true) throw Object.assign(new Error(result?.error?.message || `ST memory HTTP ${response.status}`),
          { code: result?.error?.code || 'ST_MEMORY_HTTP', retryable: !!result?.error?.retryable });
        if (method === 'saved') lastSave = { revision: ++saveRevision, snapshot: structuredClone(args.snapshot), error: null };
        return result.value;
      } catch (error) {
        // The stable native wrapper deliberately records saved failures while
        // returning the native HTTP response. Keep the same failure for unified
        // save/close acceptance rather than trusting JSONL alone.
        if (method === 'saved') lastSave = { revision: ++saveRevision, error };
        throw error;
      }
    } });
    return { enabled: true, status, checkpoint: () => saveRevision,
      verifySaved(before) {
        if (!lastSave || lastSave.revision <= before) throw fail('ST_MEMORY_SAVE_UNOBSERVED', 'Original ST save did not receive a memory saved receipt');
        if (lastSave.error) throw lastSave.error;
        const current = getContext(), snapshot = lastSave.snapshot;
        if (snapshot.workId !== identity.workId || snapshot.sessionId !== identity.sessionId ||
            current.characters[current.characterId]?.avatar !== identity.workId || current.chatId !== identity.sessionId ||
            JSON.stringify(snapshot.metadata) !== JSON.stringify(current.chatMetadata) || JSON.stringify(snapshot.chat) !== JSON.stringify(current.chat)) {
          throw fail('ST_MEMORY_SAVE_MISMATCH', 'Memory saved receipt does not match the current exact native snapshot');
        }
      } };
  })();
  return installation;
}

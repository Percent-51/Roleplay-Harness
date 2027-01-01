const fail = (code, message) => Object.assign(new Error(message), { code });
let current = null;
/** Read execution data only after the original managed document attached. */
export function loadStFixedExecutionRuntimeConfig({ managed = globalThis.window?.__managedDocument, fetchImpl = globalThis.fetch } = {}) {
  if (current) return current;
  if (!managed?.ready?.then || !managed.id || !managed.token || typeof fetchImpl !== 'function') {
    throw fail('ST_PLAY_BINDING_REQUIRED', 'Original ST managed document is required for fixed runtime configuration');
  }
  current = managed.ready.then(async () => {
    const response = await fetchImpl('/__managed/unified-execution/runtime-config.json', {
      headers: { 'X-Managed-Token': managed.token, 'X-Managed-Document': managed.id }, cache: 'no-store',
    });
    if (!response.ok) throw fail('ST_FIXED_EXECUTION_CONFIG_HTTP', 'ST fixed execution configuration HTTP ' + response.status);
    const value = await response.json();
    if (value?.contract !== 'st-fixed-execution-source@1' || !value.profile ||
        (value.helperIntegration !== null && (!value.helperIntegration || value.helperIntegration.enabled !== true ||
          !Array.isArray(value.helperIntegration.approvedWorkIds)))) {
      throw fail('ST_FIXED_EXECUTION_CONFIG_INVALID', 'ST fixed execution configuration contract is invalid');
    }
    return value;
  });
  return current;
}

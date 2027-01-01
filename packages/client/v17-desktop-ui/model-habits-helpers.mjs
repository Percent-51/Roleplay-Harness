// Pure shared receipt validator for AT anti-model-habits configuration.
// Shared between v17 desktop and v27 mobile UIs.

export function parseVerifiedModelHabitsReceipt(res) {
  if (!res || typeof res !== 'object' || Array.isArray(res)) return null;
  const payload = (res.config && typeof res.config === 'object' && !Array.isArray(res.config))
    ? res.config
    : res;
  if (typeof payload.enabled !== 'boolean') return null;
  if (typeof payload.familyOverride !== 'string' || !payload.familyOverride.trim()) return null;
  const result = {
    enabled: payload.enabled,
    familyOverride: payload.familyOverride.trim()
  };
  if (Array.isArray(payload.rules)) {
    result.rules = payload.rules;
  }
  return result;
}

export function isMatchingModelHabitsReceipt(parsed, expected = {}) {
  if (!parsed) return false;
  if (typeof expected.enabled === 'boolean' && parsed.enabled !== expected.enabled) return false;
  if (typeof expected.familyOverride === 'string' && expected.familyOverride.trim()) {
    const want = expected.familyOverride.trim();
    // Backend normalizes disabled state to { enabled: false, familyOverride: 'auto' }
    // (rph-0.2-engine-config-service.mjs:722-738).
    if (expected.enabled === false) {
      if (parsed.familyOverride !== 'auto' && parsed.familyOverride !== want) return false;
    } else if (parsed.familyOverride !== want) {
      return false;
    }
  }
  return true;
}

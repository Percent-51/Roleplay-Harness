// The historical build API is kept only to diagnose stale private callers.
// Do not resolve a directory, read an extension, or advertise a discovery route.
export function legacyHelperUnavailable() {
  return Object.assign(new Error('当前版本不再内建旧扩展。请使用公开固定源；依赖旧扩展的存档需在原环境打开。'),
    { code: 'ST_LEGACY_HELPER_UNAVAILABLE' });
}

export async function readCompiledHelperResources() {
  throw legacyHelperUnavailable();
}

export function wrapCompiledHelperExecutionFactory() {
  throw legacyHelperUnavailable();
}

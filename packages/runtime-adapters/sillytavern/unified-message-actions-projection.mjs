/** Build-time observation of the fixed original latest-regenerate callback. */
export function projectSt119UnifiedMessageActionsScript(source) {
  const before = "                    Generate('regenerate', buildOrFillAdditionalArgs());";
  if (typeof source !== 'string' || source.split(before).length !== 2 || source.includes('worldRuntimeUnifiedLatestRegenerate'))
    throw Object.assign(new Error('Fixed ST latest regenerate callback changed'), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  return source.replace(before, "                    // worldRuntimeUnifiedLatestRegenerate: retain the original callback and its full completion.\n                    return worldRuntimeWorkEvents.track(event, () => Generate('regenerate', buildOrFillAdditionalArgs()));");
}

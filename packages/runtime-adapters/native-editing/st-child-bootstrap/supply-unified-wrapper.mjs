const before = '  return {\n    ...native,\n';
const after = '  return {\n    ...native,\n    ...(native?.nativeEditing !== undefined && { nativeEditing: native.nativeEditing }),\n';

/** Build-only complete-source supplier; does not write canonical or create a new owner. */
export function supplyStUnifiedNativeEditingWrapper({ source }) {
  if (typeof source !== 'string' || source.split(before).length !== 2 ||
      source.split('export function createStUnifiedHostCandidate(').length !== 2 ||
      source.includes('native?.nativeEditing !== undefined')) {
    throw Object.assign(new Error('准确 outer unified factory 接点缺失、重复或已供应'), { code: 'ST_EDIT_UNIFIED_SOURCE' });
  }
  return source.replace(before, () => after);
}

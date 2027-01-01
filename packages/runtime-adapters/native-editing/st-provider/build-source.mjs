/** Build-only private NativeApi seam; the child remains the authoritative CAS owner. */
export function supplyStNativeEditingProviderSource({ source, providerImport }) {
  if (typeof source !== 'string' || typeof providerImport !== 'string' || !providerImport.trim()) {
    throw new TypeError('exact ST factory source and provider import required');
  }
  if (source.includes('createStNativeEditingAccessor') || source.includes('const nativeEditing = options.nativeEditing;')) {
    throw Object.assign(new Error('ST原编辑provider已供，不能重复物化'), { code: 'NATIVE_EDIT_ST_SOURCE' });
  }
  const once = (before, after) => {
    if (source.split(before).length !== 2) {
      throw Object.assign(new Error('ST原编辑provider接点缺失或重复'), { code: 'NATIVE_EDIT_ST_SOURCE' });
    }
    source = source.replace(before, () => after);
  };
  once('export function createSillyTavernAdapter(options) {',
    `import { createStNativeEditingAccessor } from ${JSON.stringify(providerImport)};\n\nexport function createSillyTavernAdapter(options) {`);
  once('  const root = path.resolve(dataRoot);', `  const nativeEditing = options.nativeEditing;
  if (nativeEditing !== undefined && (typeof nativeEditing?.instanceId !== 'string' || !nativeEditing.instanceId.trim() ||
      typeof nativeEditing?.assertAuthorized !== 'function')) {
    throw new TypeError('explicit native editing instance and authorization required');
  }
  const root = path.resolve(dataRoot);`);
  once('  return adapter;', `  if (nativeEditing !== undefined) {
    adapter.nativeEditing = createStNativeEditingAccessor({ getApi: () => { requireReady(); return api; },
      instanceId: nativeEditing.instanceId, assertAuthorized: nativeEditing.assertAuthorized });
  }
  return adapter;`);
  return source;
}

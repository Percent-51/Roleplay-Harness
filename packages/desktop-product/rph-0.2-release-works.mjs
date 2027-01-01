import { hostError } from './batch1-02-host-support.mjs';

// The shipping runner owns the sole LWN preview. Old development catalogs and assets are absent.
export const extendedCatalog = null;
export async function loadDesktop02BuiltinLivingEntries() {
  throw hostError('LWN_PREVIEW_REQUIRED', '请从应用的活世界技术预览入口打开校园作品');
}

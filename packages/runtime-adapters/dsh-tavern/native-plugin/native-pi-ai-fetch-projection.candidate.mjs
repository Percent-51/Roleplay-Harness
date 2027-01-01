import assert from 'node:assert/strict';

/** Keep the full original provider adapter. Only the trusted per-request fetch
 * capability is forwarded into pi-ai's EXISTING public fetch option. */
export function addNativePiAiMemoryFetchBoundary(source) {
  const marker = 'export const NATIVE_MEMORY_FETCH_DISPATCH_VERSION = 1;\n';
  const helper = `import { nativeMemoryFetchOptions } from ${JSON.stringify(new URL('./native-memory-fetch-boundary.candidate.mjs', import.meta.url).href)};\n`;
  assert.ok(!source.includes('NATIVE_MEMORY_FETCH_DISPATCH_VERSION'));
  const before = '\t\t\t\t\theaders: requestHeaders(profile.headers, options, model.baseUrl, this.config.prepareHeaders)\n';
  const after = '\t\t\t\t\theaders: requestHeaders(profile.headers, options, model.baseUrl, this.config.prepareHeaders),\n\t\t\t\t\t...nativeMemoryFetchOptions(options)\n';
  assert.equal(source.split(before).length - 1, 1, '原PiAi准确options接缝须唯一');
  const capability = '\nObject.defineProperty(PiAiAdapter.prototype, "nativeMemoryDispatchFetchVersion", { value: 1 });\n';
  const projected = source.replace(before, after);
  assert.equal(projected.replace(after, before), source, '原PiAi全文逆转');
  return { source: marker + helper + projected + capability, marker, helper, before, after, capability };
}

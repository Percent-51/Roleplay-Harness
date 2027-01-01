/** Original ST/resource owner supplies lock, revision, serializer and read-back. */
export function createScopedNativeEditingOwner({ read, commit, assertAuthorized }) {
  if ([read,commit,assertAuthorized].some(value => typeof value !== 'function')) throw new TypeError('original read/commit/authorization required');
  const authorize = scope => { if (assertAuthorized(scope) !== true) throw new Error('Original native editing permission required'); };
  return Object.freeze({
    async readNative(scope) { authorize(scope); const value = await read(scope); authorize(scope); return value; },
    async commitNative(input) { authorize(input.scope); return commit(input); },
  });
}

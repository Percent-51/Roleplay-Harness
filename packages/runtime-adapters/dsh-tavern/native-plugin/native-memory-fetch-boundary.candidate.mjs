// One process-local code capability. JSON, a provider payload, or a page DTO
// cannot recreate the trusted instance kept in this module's WeakSet.
const KEY = Symbol('roleplay-harness-native-memory-provider-dispatch');
const trusted = new WeakSet();

export function withNativeProviderDispatch(request, authorizeAndStart) {
  let failure;
  const capability = Object.freeze({
    async begin(start) {
      let started;
      // authorizeAndStart returns a BOX around the transport Promise, so the
      // scope queue releases at fetch invocation, not after its response.
      try { started = await authorizeAndStart(start); }
      catch (error) { failure = error; throw error; }
      return started.result;
    },
    get failure() { return failure; },
  });
  trusted.add(capability);
  return { ...request, [KEY]: capability };
}
export function nativeProviderDispatchOf(request) {
  const capability = request?.[KEY];
  return trusted.has(capability) ? capability : undefined;
}
export function nativeProviderDispatchFailure(request) { return nativeProviderDispatchOf(request)?.failure; }
export function nativeMemoryFetchOptions(request, fetch = globalThis.fetch) {
  const capability = nativeProviderDispatchOf(request);
  if (!capability) return {};
  return { fetch: (...args) => capability.begin(() => fetch(...args)) };
}

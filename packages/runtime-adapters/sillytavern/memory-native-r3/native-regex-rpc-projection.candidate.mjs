const method = 'readNativeRegexState';
const stateModule = './native-regex-state.mjs';
const fail = () => Object.assign(Error('ST 原游玩私有 RPC 的 Regex 状态锚点已改变。'), {
  code: 'ST_MEMORY_PUBLIC_PROJECTION_UNAVAILABLE',
});
function once(source, old, value) {
  if (source.split(old).length !== 2) throw fail();
  return source.replace(old, value);
}

/** Used by BOTH ends of the original authenticated private poll/ack.
 * It is served only for the optional-memory edition that installs this check. */
export function projectStNativeRegexRpc(source) {
  let result = once(source,
    "'playSubmit', 'playCancel', 'playAction', 'playClose']);",
    `"playSubmit", "playCancel", "playAction", "playClose", ${JSON.stringify(method)}]);`);
  result = once(result, 'function validateResult(identity, method, value) {', `function validateResult(identity, method, value) {
  if (method === ${JSON.stringify(method)}) {
    match(identity, value);
    if (typeof value.branchId !== 'string' || !value.branchId || typeof value.state?.disabled !== 'boolean' || !Array.isArray(value.state.rules)) {
      throw fail('ST_PLAY_RPC_SHAPE', 'ST original Regex rule-state receipt is incomplete');
    }
    return;
  }`);
  return result;
}

/** Bind the new read-only method to the same identity checked by playRead. */
export function projectStNativeRegexRpcHost(source) {
  return once(source, '    async playRead(input) {', `    async ${method}(scope) {
      const view = ready(scope);
      const input = { workId: view.workId, sessionId: view.sessionId, branchId: scope.branchId };
      if (scope.runtimeId !== 'sillytavern' || typeof input.branchId !== 'string' || !input.branchId) {
        throw fail('ST_PLAY_NATIVE_IDENTITY', 'Exact native integrity is required for the Regex rule-state probe');
      }
      const receipt = await view.rpc.call(${JSON.stringify(method)}, input);
      if (ready(scope) !== view || receipt.branchId !== input.branchId) {
        throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original Regex rule-state receipt belongs to another session or branch');
      }
      return receipt.state;
    },
    async playRead(input) {`);
}

/** Uses the actual original engine's selection, not test data or construction
 * from DOM. No projected source text enters this channel. */
export function projectStNativeRegexRpcBrowser(source) {
  const binding = once(source, '  const play = createSillyTavernUnifiedPlay({ native });', `  const play = createSillyTavernUnifiedPlay({ native });
  play.${method} = input => {
    bound(input);
    return { workId: input.workId, sessionId: input.sessionId, branchId: input.branchId,
      state: takeStNativeRegexState({ st, extensionSettings: extension_settings, getRegexScripts, scope: input }) };
  };`);
  return `import { extension_settings } from '/scripts/extensions.js';
import { getRegexScripts } from '/scripts/extensions/regex/engine.js';
import { takeStNativeRegexState } from ${JSON.stringify(stateModule)};
${binding}`;
}

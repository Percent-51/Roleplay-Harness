import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Pure selection shared by the original service's one spawn path. */
export function createNativeCliLaunch({ nativeLlmDispatchOverride, nativeMutationGraphOverride, nativeFinalAgentLoopOverride, cli }) {
  if (nativeLlmDispatchOverride !== undefined && (typeof nativeLlmDispatchOverride !== 'string' || !nativeLlmDispatchOverride.trim()
      || !nativeMutationGraphOverride || !nativeFinalAgentLoopOverride))
    throw new TypeError('Controlled native dispatch requires its LLM, native graph and final AgentLoop descriptors');
  const runner = fileURLToPath(new URL(nativeLlmDispatchOverride ? './native-cli-controlled-cold.candidate.mjs'
    : nativeMutationGraphOverride ? './native-cli-mutation-cold-r3.candidate.mjs'
      : nativeFinalAgentLoopOverride ? './native-cli-final-cold.candidate.mjs' : './native-cli.mjs', import.meta.url));
  return { runner, args: [runner, ...(nativeLlmDispatchOverride ? [resolve(nativeLlmDispatchOverride)] : []),
    ...(nativeMutationGraphOverride ? [resolve(nativeMutationGraphOverride)] : []),
    ...(nativeFinalAgentLoopOverride ? [resolve(nativeFinalAgentLoopOverride)] : []), cli] };
}

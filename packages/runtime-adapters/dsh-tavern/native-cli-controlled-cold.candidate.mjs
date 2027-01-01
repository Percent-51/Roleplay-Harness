import { resolve } from 'node:path';
import { installNativeLlmDispatchOverride } from './native-plugin/native-llm-dispatch-resolve.candidate.mjs';
import { installNativeMutationGraph } from './native-plugin/native-mutation-graph-r3.candidate.mjs';
import { installFinalAgentLoopOverride } from './native-plugin/final-agent-loop-resolve.candidate.mjs';

const [llm, graph, final] = process.argv.splice(2, 3);
const cli = process.argv[2];
const sourceRoot = process.env.DSH_TAVERN_NATIVE_MUTATION_SOURCE_ROOT;
if (!llm || !graph || !final || !cli || !process.env.DSH_HOME || !sourceRoot)
  throw new Error('Explicit controlled dispatch, graph, final descriptors, original CLI and isolated roots required');
const instanceRoot = resolve(process.env.DSH_HOME, '..'), runtimeRoot = resolve(cli, '../../../../..');
// Final validation resolves its original dependencies. Registering the LLM
// first would redirect that validation's require.resolve and change its oracle.
// Every hook is still installed before the first original runCli import.
await installNativeMutationGraph({ descriptorPath: graph, instanceRoot, sourceRoot });
await installFinalAgentLoopOverride({ descriptorPath: final, instanceRoot, runtimeRoot });
await installNativeLlmDispatchOverride({ descriptorPath: llm, instanceRoot, runtimeRoot });
await import('./native-cli.mjs'); // Keep original runCli and owned IPC shutdown.

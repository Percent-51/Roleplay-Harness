import { resolve } from 'node:path';
import { installNativeMutationGraph } from './native-plugin/native-mutation-graph-r3.candidate.mjs';

const descriptorPath = process.argv.splice(2,1)[0];
const instanceRoot = process.env.DSH_HOME && resolve(process.env.DSH_HOME,'..');
const sourceRoot = process.env.DSH_TAVERN_NATIVE_MUTATION_SOURCE_ROOT;
if (!descriptorPath || !instanceRoot || !sourceRoot) throw new Error('Explicit native mutation graph and isolated roots required');
await installNativeMutationGraph({descriptorPath,instanceRoot,sourceRoot});
// Original final runner retains AgentLoop validation, original runCli and IPC.
await import('./native-cli-final-cold.candidate.mjs');

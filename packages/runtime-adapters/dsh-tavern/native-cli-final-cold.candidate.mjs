import { resolve } from 'node:path';
import { installFinalAgentLoopOverride } from './native-plugin/final-agent-loop-resolve.candidate.mjs';

// Explicit enhanced usage only. The original runner still owns runCli and normal IPC shutdown.
const descriptorPath = process.argv.splice(2, 1)[0];
const cli = process.argv[2];
if (!descriptorPath || !cli || !process.env.DSH_HOME) throw new Error('Explicit final override, original CLI and isolated DSH_HOME required');
const instanceRoot = resolve(process.env.DSH_HOME, '..');
const runtimeRoot = resolve(cli, '../../../../..');
await installFinalAgentLoopOverride({ descriptorPath, instanceRoot, runtimeRoot });
await import('./native-cli.mjs');

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseProjectRunArgs, runProjectNode } from '../packages/desktop-release/project-storage/runner.mjs';
import { projectStoragePaths } from '../packages/desktop-release/project-storage/paths.mjs';
import { restoreRun, sweep } from '../packages/desktop-release/project-storage/retention.mjs';

export async function main(args) {
  if (args.length === 2 && args[0] === '--restore') {
    const report = await restoreRun(projectStoragePaths({ retention: true }), args[1]);
    console.log(JSON.stringify(report, null, 2));
    return report;
  }
  if (args.length === 1 && args[0] === '--sweep') {
    const report = await sweep(projectStoragePaths({ retention: true }));
    console.log(JSON.stringify(report, null, 2));
    return report;
  }
  const invocation = parseProjectRunArgs(args);
  const result = await runProjectNode(invocation.args, invocation.options);
  if (result.maintenance) console.error('[RPH] 清退结果', JSON.stringify(result.maintenance));
  if (result.error) console.error(result.error);
  if (result.recordingError) console.error(result.recordingError);
  if (result.signal) process.kill(process.pid, result.signal);
  else process.exitCode = result.code ?? 1;
  return result;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
}

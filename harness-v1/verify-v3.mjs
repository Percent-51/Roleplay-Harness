/** V3 驱动：注册 01/02/03.core；未注册资格门明确 BLOCKED（不借门放行）。 */
import { pathToFileURL } from 'node:url';

const GATES = Object.freeze(['V3-01.core', 'V3-02.core', 'V3-03.core']);
const ALIASES = Object.freeze(['V3-01', 'V3-02', 'V3-03']);

const SCENARIOS = Object.freeze({
  'V3-01.core': '../tests/harness-v1/fixtures/v3-01/scenarios.mjs',
  'V3-02.core': '../tests/harness-v1/fixtures/v3-02/scenarios.mjs',
  'V3-03.core': '../tests/harness-v1/fixtures/v3-03/scenarios.mjs'
});

/** 注入边界只用于验证缺前提/失败路径；CLI 默认始终装载真实场景。 */
export async function runVerification({
  argv = process.argv.slice(2),
  loadScenarios = (gate) => import(SCENARIOS[gate]),
  stdout = (line) => console.log(line),
  stderr = (line) => console.error(line)
} = {}) {
  const requested = argv[0];
  const gate = ALIASES.includes(requested) ? `${requested}.core` : requested;
  if (argv.length !== 1 || !GATES.includes(gate)) {
    stderr(`BLOCKED ${gate ?? 'V3-unknown'}: this driver only implements ${GATES.join(', ')}`);
    return 2;
  }
  try {
    const { runCoreScenarios } = await loadScenarios(gate);
    const results = await runCoreScenarios();
    stdout(JSON.stringify(results));
    stdout(`PASS ${gate}`);
    return 0;
  } catch (error) {
    const missing = [
      'ERR_UNKNOWN_BUILTIN_MODULE', 'ERR_MODULE_NOT_FOUND', 'ENOENT',
      'trust_registry_missing', 'code_missing', 'package_file_missing', 'package_not_found'
    ].includes(error?.code);
    stderr(error?.stack ?? error);
    stderr(`${missing ? 'BLOCKED' : 'FAIL'} ${gate}`);
    return missing ? 2 : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runVerification();
}

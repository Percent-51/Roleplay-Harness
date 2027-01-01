/**
 * E12 本方模拟来源快照写入 CLI。
 *
 * 只接受现有 base|belief|revised fixture；输出全新目录中的
 * source-snapshot.json。不扫描/导入其他资料，不查询、不生成 recap。
 */

import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

import { writeSourceSnapshot } from '../packages/rp-memory-reference/source-snapshot.mjs';
import {
  createBaseScenario,
  createBeliefScenario,
  createRevisedScenario
} from '../tests/rp-memory/fixtures/source-view-scenario.mjs';

const SCENARIOS = new Set(['base', 'belief', 'revised']);

const USAGE = [
  'Usage:',
  '  node scripts/historian-source-snapshot.mjs --scenario <base|belief|revised> --out-dir <new-dir>',
  '  node scripts/historian-source-snapshot.mjs --help',
  '',
  '本方显式模拟已提交输入快照；不是世界账本、通用导入器或生产授权接口。'
].join('\n');

function parseArgs(argv) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    return { help: true };
  }
  const allowed = new Set(['--scenario', '--out-dir']);
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!allowed.has(flag)) return { error: `unknown argument: ${flag}` };
    if (Object.hasOwn(values, flag)) return { error: `${flag} given more than once` };
    if (index + 1 >= argv.length) return { error: `${flag} requires a value` };
    const value = argv[index + 1];
    if (value.startsWith('--')) return { error: `${flag} requires a value` };
    values[flag] = value;
    index += 1;
  }
  for (const flag of allowed) {
    if (!Object.hasOwn(values, flag)) return { error: `${flag} is required` };
  }
  if (!SCENARIOS.has(values['--scenario'])) {
    return { error: '--scenario must be base, belief or revised' };
  }
  if (values['--out-dir'].trim().length === 0) return { error: '--out-dir must not be empty' };
  return {
    scenario: values['--scenario'],
    outDir: path.resolve(values['--out-dir'])
  };
}

function scenarioOf(name) {
  if (name === 'base') return createBaseScenario();
  if (name === 'belief') return createBeliefScenario();
  return createRevisedScenario();
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log(`${USAGE}\n\nE12_SNAPSHOT_HELP`);
    return 0;
  }
  if (parsed.error !== undefined) {
    console.error(`E12_SNAPSHOT_USAGE_ERROR: ${parsed.error}\n${USAGE}`);
    return 2;
  }
  if (!existsSync(path.dirname(parsed.outDir))) {
    console.error(`E12_SNAPSHOT_OUTPUT_ERROR: parent directory does not exist: ${path.dirname(parsed.outDir)}`);
    return 3;
  }
  if (existsSync(parsed.outDir)) {
    console.error(`E12_SNAPSHOT_REFUSED: output directory already exists: ${parsed.outDir}`);
    return 2;
  }
  try {
    mkdirSync(parsed.outDir);
  } catch (error) {
    console.error(`E12_SNAPSHOT_OUTPUT_ERROR: ${error.code ?? error.message}`);
    return 3;
  }

  const scenario = scenarioOf(parsed.scenario);
  const snapshotPath = path.join(parsed.outDir, 'source-snapshot.json');
  const written = writeSourceSnapshot(snapshotPath, {
    input: scenario.input,
    label: `${scenario.fixtureId}:${parsed.scenario}`
  });

  console.log('E12_SNAPSHOT_DATA_NOTE: 本方显式模拟已提交输入；不是世界账本或生产授权。');
  console.log(`PID=${process.pid}`);
  console.log(`OUT_DIR=${parsed.outDir}`);
  console.log(`SNAPSHOT=${snapshotPath}`);
  console.log(`BYTES=${written.bytes}`);
  console.log(`SHA256=${written.sha256}`);
  console.log(`SCENARIO=${parsed.scenario}`);
  console.log('E12_SNAPSHOT_OK');
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error('E12_SNAPSHOT_INTERNAL_ERROR');
  console.error(error);
  process.exitCode = 3;
}

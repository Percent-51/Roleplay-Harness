#!/usr/bin/env node
/**
 * harness-v1 / reopen-probe.mjs
 *
 * 「重开」的证据生成器。**它必须在新进程里跑**——
 * 同进程 new 一个新 runtime 对象不算重开（内存里可能还有残留）。
 *
 *   node harness-v1/reopen-probe.mjs --data-root <dir> --instance alice \
 *        --package packages/harness-v1/card-demo --mode read
 *
 * 输出一行 JSON 到 stdout，带 `pid`——两次运行 PID 不同，就是「换了进程」的硬证据。
 *
 * 模式：
 *   read  只打开实例，读出账本状态（不跑回合）
 *   run   打开实例，跑一回合，再读出状态
 */

import process from 'node:process';

import { createPackageMockBackend } from './backends/mock.mjs';
import { loadPackage } from './loader.mjs';
import { openInstance } from './runtime.mjs';
import { createSqliteStore } from './sqlite-store.mjs';

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  const options = { mode: 'read', instance: 'default', dataRoot: '', packageDir: '', input: '', requestId: '' };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    switch (token) {
      case '--mode':
        options.mode = argv[++index] ?? 'read';
        break;
      case '--instance':
        options.instance = argv[++index] ?? '';
        break;
      case '--data-root':
        options.dataRoot = argv[++index] ?? '';
        break;
      case '--package':
        options.packageDir = argv[++index] ?? '';
        break;
      case '--input':
        options.input = argv[++index] ?? '';
        break;
      case '--request-id':
        options.requestId = argv[++index] ?? '';
        break;
      default:
        if (token.startsWith('--')) throw new Error(`unknown option: ${token}`);
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
if (!options.dataRoot) throw new Error('--data-root is required');
if (!options.packageDir) throw new Error('--package is required');

const pkg = await loadPackage(options.packageDir);
const store = createSqliteStore({ dataRoot: options.dataRoot });
store.openInstance({
  instanceId: options.instance,
  packageId: pkg.manifest.id,
  packageDigest: pkg.digest,
  stateMode: pkg.manifest.state?.mode ?? 'none'
});

const backend = createPackageMockBackend(pkg.mockBehavior, { id: 'mock' });
// 观测：跑回合时把「模型看到的 history」记下来——重开之后
// 第二轮的 packet 里到底有没有上一轮，是这条输出说的，不是日志说的。
/** @type {any[]} */
const historySeen = [];
const recorder = {
  id: backend.id,
  async invoke(packet) {
    historySeen.push(packet.history ?? []);
    return backend.invoke(packet);
  }
};

const harness = openInstance({ package: pkg, store, backend: recorder, instanceId: options.instance });

let turn = null;
if (options.mode === 'run') {
  turn = await harness.runTurn({
    input: options.input || '我推开门',
    ...(options.requestId ? { requestId: options.requestId } : {})
  });
}

const snapshot = store.snapshot(options.instance);
const info = store.inspect(options.instance);
const backendInvocations = backend.invocations().length;

process.stdout.write(
  `${JSON.stringify({
    pid: process.pid,
    mode: options.mode,
    instanceId: options.instance,
    packageId: pkg.manifest.id,
    stateMode: snapshot.hasWorldState ? 'records' : 'none',
    version: snapshot.version,
    turns: snapshot.turns.length,
    worldRecords: snapshot.worldRecordsCount,
    dbPath: info.dbPath,
    integrity: info.integrity,
    backendInvocations,
    historySeen,
    conversation: snapshot.turns.map((entry) => ({ input: entry.input, text: entry.text })),
    turn: turn === null ? null : { text: turn.text, receipt: turn.receipt, replayed: turn.replayed }
  })}\n`
);

harness.close();

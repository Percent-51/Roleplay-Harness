#!/usr/bin/env node
/**
 * harness-v1 / demo.mjs
 *
 * 验收驱动。**它只做两件事：真的跑一遍，然后对着副作用打 PASS/FAIL。**
 *
 *   node harness-v1/demo.mjs h1
 *
 * 判据全部是副作用：
 *   - agentCalls     本次 runTurn 真的发起了几次 agent 调用
 *   - toolCalls      宿主真的执行了几次工具
 *   - worldRecords   实例里真的有多少条世界记录
 *
 * 日志一条都不作为判据。
 */

import path from 'node:path';
import process from 'node:process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { createMockBackend, createNeverLookupBehavior, createPackageMockBackend } from './backends/mock.mjs';
import { loadPackage } from './loader.mjs';
import { createMemoryStore } from './memory-store.mjs';
import { openInstance } from './runtime.mjs';
import { createSqliteStore } from './sqlite-store.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const CARD_PACKAGE = path.join(REPO_ROOT, 'packages', 'harness-v1', 'card-demo');

/**
 * @param {Object} options
 * @param {Awaited<ReturnType<import('./loader.mjs').loadPackage>>} options.package
 * @param {Object} options.backend
 * @param {string} options.instanceId
 * @param {string} options.input
 */
async function runOnce({ package: pkg, backend, instanceId, input }) {
  const store = createMemoryStore();
  const harness = openInstance({ package: pkg, store, backend, instanceId });
  const trace = await harness.runTurn({ input });
  return { trace, harness, store };
}

/**
 * @param {string} label
 * @param {{trace: Object, harness: Object}} result
 * @param {{agentCalls: number, toolCalls: number, worldRecords: number}} expected
 * @param {(trace: Object) => string|true} [extraCheck]
 */
function report(label, result, expected, extraCheck) {
  const { trace } = result;
  const actual = {
    agentCalls: trace.agentCalls.length,
    toolCalls: trace.toolCalls.filter((record) => record.status === 'ok').length,
    worldRecords: trace.worldRecords
  };

  const problems = [];
  for (const [key, want] of Object.entries(expected)) {
    if (actual[key] !== want) problems.push(`${key}: expected ${want}, got ${actual[key]}`);
  }
  if (extraCheck) {
    const outcome = extraCheck(trace);
    if (outcome !== true) problems.push(outcome);
  }

  if (problems.length === 0) {
    process.stdout.write(
      `PASS H1 ${label} agentCalls=${actual.agentCalls} toolCalls=${actual.toolCalls} worldRecords=${actual.worldRecords}\n`
    );
    return true;
  }

  process.stdout.write(
    `FAIL H1 ${label} agentCalls=${actual.agentCalls} toolCalls=${actual.toolCalls} worldRecords=${actual.worldRecords}\n`
  );
  for (const problem of problems) process.stdout.write(`  - ${problem}\n`);
  process.stdout.write(`  text: ${JSON.stringify(trace.text)}\n`);
  return false;
}

function fail(message) {
  process.stdout.write(`FAIL ${message}\n`);
  process.exitCode = 1;
}

async function demoH1() {
  const pkg = await loadPackage(CARD_PACKAGE);

  // ── ① 查设定：agent 决定查 → 宿主真执行 → 结果回灌 → narrator 续写
  const lookup = await runOnce({
    package: pkg,
    backend: createPackageMockBackend(pkg.mockBehavior, { id: 'mock' }),
    instanceId: 'demo-lookup',
    input: '我推开门'
  });

  const lookupOk = report('lookup', lookup, { agentCalls: 1, toolCalls: 1, worldRecords: 0 }, (trace) => {
    const usedSkill = trace.agentCalls.length === 1;
    if (!usedSkill) return 'agentCalls should be exactly 1 even though a tool round-trip happened';
    const call = trace.agentCalls[0];
    if (call.toolCallIds.length !== 1) return `expected 1 host-assigned toolCallId, got ${call.toolCallIds.length}`;
    const record = trace.toolCalls.find((candidate) => candidate.toolCallId === call.toolCallIds[0]);
    if (!record) return 'tool record for the agent call is missing';
    if (record.toolId !== 'settings.search') return `expected toolId=settings.search, got ${record.toolId}`;
    if (record.args.query !== '门') return `expected query=门, got ${JSON.stringify(record.args.query)}`;
    if (!Array.isArray(record.result) || record.result.length === 0) return 'tool returned no hits for 门';
    const hit = record.result[0];
    if (!String(hit.text ?? '').includes('门轴会响')) return 'worldbook entry for 门 was not read back';
    if (!/门轴|木门|吱呀|响/.test(trace.text)) return `narration does not reflect the 门 entry: ${JSON.stringify(trace.text)}`;
    return true;
  });

  // ── ② 不查：把 backend 换成「决定不查」的替身，工具调用次数必须仍是 0
  const noLookup = await runOnce({
    package: pkg,
    backend: createMockBackend({ id: 'mock:no-lookup', behavior: createNeverLookupBehavior('她没有去翻什么。') }),
    instanceId: 'demo-no-lookup',
    input: '我推开门'
  });

  const noLookupOk = report('no-lookup', noLookup, { agentCalls: 1, toolCalls: 0, worldRecords: 0 }, (trace) => {
    if (trace.text !== '她没有去翻什么。') return `expected the stand-in text, got ${JSON.stringify(trace.text)}`;
    if (trace.toolCalls.length !== 0) return 'a stand-in that never looks up still produced tool calls';
    return true;
  });

  // ── ③ 空命中：查了，但世界书里没有 → 仍是成功的一次查询，narrator 仍能写
  const emptyHit = await runOnce({
    package: pkg,
    backend: createPackageMockBackend(pkg.mockBehavior, { id: 'mock' }),
    instanceId: 'demo-empty-hit',
    input: '后院有井吗'
  });

  const emptyHitOk = report('empty-hit', emptyHit, { agentCalls: 1, toolCalls: 1, worldRecords: 0 }, (trace) => {
    const record = trace.toolCalls.find((candidate) => candidate.status === 'ok');
    if (!record) return 'expected exactly one executed tool call';
    if (!Array.isArray(record.result)) return 'tool result is not an array';
    if (record.result.length !== 0) return `expected an empty hit array, got ${record.result.length} entries`;
    if (!trace.text || trace.text.trim() === '') return 'narrator produced no text on an empty hit';
    return true;
  });

  // ── ④ 包自己写的 skill / 身份真的进了 packet
  const mock = createPackageMockBackend(pkg.mockBehavior, { id: 'mock' });
  await runOnce({ package: pkg, backend: mock, instanceId: 'demo-skill', input: '我推开门' });
  const firstPacket = mock.invocations()[0];
  const skillTexts = (firstPacket?.skills ?? []).map((skill) => skill.text).join('\n');
  const skillOk =
    firstPacket !== undefined &&
    skillTexts.includes('什么时候该查设定') &&
    skillTexts.includes('怎么把查到的写进叙述');
  if (!skillOk) {
    process.stdout.write('FAIL H1 skills-in-packet both skill bodies must reach the model packet\n');
  } else {
    process.stdout.write(`PASS H1 skills-in-packet skills=${firstPacket.skills.length} bytes=${skillTexts.length}\n`);
  }

  const allOk = lookupOk && noLookupOk && emptyHitOk && skillOk;
  if (!allOk) process.exitCode = 1;
  return allOk;
}

/**
 * H2：唯一提交、幂等、原子回滚、正常重开。
 *
 * 判据仍然是副作用：
 *   - commitsForDuplicateRequest  同一个 requestId 真的只落了几条 commit
 *   - sameReceipt                 两次返回的回执**严格相等**
 *   - versions                    版本号序列
 *   - integrity                   SQLite integrity_check 的结果
 *
 * 这里**不**用 child_process 起新进程做重开（那条由 commit.test.mjs 覆盖）：
 * demo 要在同一条命令里同时打印「幂等」和「完整性」，
 * 而重开的证据在测试里更清楚（两次 PID）。
 */
async function demoH2() {
  const pkg = await loadPackage(CARD_PACKAGE);
  const dataRoot = mkdtempSync(path.join(os.tmpdir(), 'h2-demo-'));

  const store = createSqliteStore({ dataRoot });
  store.openInstance({
    instanceId: 'alice',
    packageId: pkg.manifest.id,
    packageDigest: pkg.digest,
    stateMode: pkg.manifest.state?.mode ?? 'none'
  });

  const backend = createPackageMockBackend(pkg.mockBehavior, { id: 'mock' });
  const harness = openInstance({ package: pkg, store, backend, instanceId: 'alice' });

  try {
    // 第一次：真的调 backend、真的调工具、真的写一条
    const first = await harness.runTurn({ input: '我推开门', requestId: 'req-1' });
    const backendAfterFirst = backend.invocations().length;

    // 第二次：同 requestId 同输入 —— 必须**不再调 backend / 工具**，回执一字不差
    const second = await harness.runTurn({ input: '我推开门', requestId: 'req-1' });
    const backendAfterSecond = backend.invocations().length;

    // 第三次：不同 requestId、同输入 —— 这是两次真实发生，必须追加第二条
    const third = await harness.runTurn({ input: '我推开门', requestId: 'req-2' });

    const info = store.inspect('alice');
    // 判据用「这个 requestId 落了几条」——不是「总共有几条」。
    // 前者恒为 1 才叫幂等；后者会把「不同 requestId 追加」也算进来，混淆两件事。
    const commitsForDuplicateRequest = store.commitCountFor('alice', 'req-1');
    const sameReceipt = JSON.stringify(first.receipt) === JSON.stringify(second.receipt);
    const versions = `${first.receipt.version},${third.receipt.version}`;
    const integrity = info.integrity;

    const problems = [];
    if (!sameReceipt) problems.push('duplicate request returned a different receipt');
    if (second.replayed !== true) problems.push('duplicate request was not marked as a replay');
    if (backendAfterSecond !== backendAfterFirst) problems.push('duplicate request re-invoked the backend');
    if (second.toolCalls.length !== 0) problems.push('duplicate request re-executed a tool');
    if (second.text !== first.text) problems.push('duplicate request returned different text');
    if (commitsForDuplicateRequest !== 1) {
      problems.push(`the same requestId produced ${commitsForDuplicateRequest} commits (must be exactly 1)`);
    }
    if (info.commitCount !== 2) problems.push(`expected 2 commits total, got ${info.commitCount}`);
    if (versions !== '1,2') problems.push(`expected versions 1,2; got ${versions}`);
    if (integrity !== 'ok') problems.push(`integrity_check = ${integrity}`);
    if (third.receipt.version !== 2) problems.push('different requestId with the same input did not append');

    if (problems.length === 0) {
      process.stdout.write(
        `PASS H2 commitsForDuplicateRequest=${commitsForDuplicateRequest} sameReceipt=${sameReceipt} ` +
          `versions=${versions} integrity=${integrity}\n`
      );
      return true;
    }
    process.stdout.write(
      `FAIL H2 commitsForDuplicateRequest=${commitsForDuplicateRequest} sameReceipt=${sameReceipt} ` +
        `versions=${versions} integrity=${integrity}\n`
    );
    for (const problem of problems) process.stdout.write(`  - ${problem}\n`);
    process.exitCode = 1;
    return false;
  } finally {
    harness.close();
    rmSync(dataRoot, { recursive: true, force: true });
  }
}

const target = process.argv[2];
if (target === 'h1') {
  await demoH1();
} else if (target === 'h2') {
  await demoH2();
} else if (target === undefined || target === '--help' || target === 'help') {
  process.stdout.write('用法: node harness-v1/demo.mjs <h1|h2>\n');
} else {
  fail(`unknown demo: ${target}`);
}

/**
 * E9/E10 观察者检索、原文读回与当次预算 context CLI。
 *
 * 只做参数与展示：每次新建只读 reader、绑定显式模拟观察者；search/read 直接
 * 调用既有 reader，context 调用一次既有 E6 assembleMemoryContext。不是运行时
 * 授权，不是新检索器，不把全部命中拼作 prompt。
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { createMemoryReader } from '../packages/rp-memory-reference/index.mjs';
import { assembleMemoryContext } from '../packages/rp-memory-reference/context-materials.mjs';
import { loadPersistedContext } from '../packages/rp-memory-reference/persisted-context.mjs';
import { readSourceSnapshot } from '../packages/rp-memory-reference/source-snapshot.mjs';
import {
  createBaseScenario,
  createBeliefScenario,
  createRevisedScenario
} from '../tests/rp-memory/fixtures/source-view-scenario.mjs';

const SCENARIOS = new Set(['base', 'belief', 'revised']);
const OBSERVERS = new Set(['jia', 'yi', 'bing']);
const STRATEGY_VERSION = 'recap-sim-1';
const CONTEXT_CONSTANTS = Object.freeze({
  surface: 'npc',
  templateId: 'rph-context-v1',
  templateHash: 'sha256:0000000000000000000000000000000000000000000000000000000000000001',
  strategyVersion: STRATEGY_VERSION,
  outputReserveTokens: 0,
  systemTokens: 40,
  settingTokens: 24,
  ordinaryId: 'ordinary:e10-context-note',
  ordinaryTokens: 24,
  ordinaryScore: 0.9,
  ordinaryKnowledgeClass: 'public',
  ordinaryRating: 'general',
  sourceNoteScore: 0.5,
  recapNoteScore: 0.4,
  persistedRecordScore: 0.5,
  mockTokenFormula: 'max(1, ceil(UTF-8 bytes / 4))'
});
const TEMPLATE = Object.freeze({
  id: CONTEXT_CONSTANTS.templateId,
  hash: CONTEXT_CONSTANTS.templateHash
});

const USAGE = [
  'Usage:',
  '  node scripts/historian-query.mjs search --scenario <base|belief|revised>|--source-snapshot <file> --observer <jia|yi|bing> --query <text> --out-dir <new-dir>',
  '  node scripts/historian-query.mjs read --scenario <base|belief|revised>|--source-snapshot <file> --observer <jia|yi|bing> --source-id <id> --revision <rev> --out-dir <new-dir>',
  '  node scripts/historian-query.mjs context --scenario <base|belief|revised>|--source-snapshot <file> --observer <jia|yi|bing> --query <text> --budget <positive integer> [--from-epoch <E7-dir>] --out-dir <new-dir>',
  '  node scripts/historian-query.mjs --help',
  '',
  '本方显式模拟只读工具，非正式剧情提交，未调用模型；不是运行时任意换身份接口。'
].join('\n');

function parseArgs(argv) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    return { help: true };
  }
  const command = argv[0];
  if (command !== 'search' && command !== 'read' && command !== 'context') {
    return { error: 'first argument must be search, read, context or --help' };
  }
  const allowed = command === 'search'
    ? new Set(['--scenario', '--source-snapshot', '--observer', '--query', '--out-dir'])
    : command === 'read'
      ? new Set(['--scenario', '--source-snapshot', '--observer', '--source-id', '--revision', '--out-dir'])
      : new Set(['--scenario', '--source-snapshot', '--observer', '--query', '--budget', '--from-epoch', '--out-dir']);
  const values = {};
  for (let index = 1; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!allowed.has(flag)) return { error: `unknown/unsupported argument: ${flag}` };
    if (Object.hasOwn(values, flag)) return { error: `${flag} given more than once` };
    if (index + 1 >= argv.length) return { error: `${flag} requires a value` };
    const value = argv[index + 1];
    if (value.startsWith('--')) return { error: `${flag} requires a value` };
    values[flag] = value;
    index += 1;
  }

  const required = command === 'search'
    ? ['--observer', '--query', '--out-dir']
    : command === 'read'
      ? ['--observer', '--source-id', '--revision', '--out-dir']
      : ['--observer', '--query', '--budget', '--out-dir'];
  for (const flag of required) {
    if (!Object.hasOwn(values, flag)) return { error: `${flag} is required` };
  }
  const hasScenario = Object.hasOwn(values, '--scenario');
  const hasSnapshot = Object.hasOwn(values, '--source-snapshot');
  if (hasScenario === hasSnapshot) {
    return { error: 'exactly one of --scenario or --source-snapshot is required' };
  }
  if (hasScenario && !SCENARIOS.has(values['--scenario'])) {
    return { error: '--scenario must be base, belief or revised' };
  }
  if (hasSnapshot && values['--source-snapshot'].trim().length === 0) {
    return { error: '--source-snapshot must not be empty' };
  }
  if (!OBSERVERS.has(values['--observer'])) {
    return { error: '--observer must be jia, yi or bing' };
  }
  if (values['--out-dir'].trim().length === 0) return { error: '--out-dir must not be empty' };
  if ((command === 'search' || command === 'context')
    && values['--query'].trim().length === 0) {
    return { error: '--query must not be empty' };
  }
  if (command === 'read'
    && (values['--source-id'].trim().length === 0 || values['--revision'].trim().length === 0)) {
    return { error: '--source-id/--revision must not be empty' };
  }
  let budget;
  if (command === 'context') {
    if (!/^[1-9][0-9]*$/.test(values['--budget'])) {
      return { error: '--budget must be a positive safe integer' };
    }
    budget = Number(values['--budget']);
    if (!Number.isSafeInteger(budget) || budget < 1) {
      return { error: '--budget must be a positive safe integer' };
    }
    if (values['--from-epoch'] !== undefined && values['--from-epoch'].trim().length === 0) {
      return { error: '--from-epoch must not be empty' };
    }
  }

  return {
    command,
    scenario: hasScenario ? values['--scenario'] : undefined,
    sourceSnapshot: hasSnapshot ? path.resolve(values['--source-snapshot']) : undefined,
    observer: values['--observer'],
    query: values['--query'],
    sourceId: values['--source-id'],
    revision: values['--revision'],
    budget,
    fromEpoch: values['--from-epoch'] === undefined
      ? undefined
      : path.resolve(values['--from-epoch']),
    outDir: path.resolve(values['--out-dir'])
  };
}

function scenarioOf(name) {
  if (name === 'base') return createBaseScenario();
  if (name === 'belief') return createBeliefScenario();
  return createRevisedScenario();
}

function sha256OfFile(content) {
  return `sha256:${createHash('sha256').update(content).digest('hex')}`;
}

function fenceFor(text) {
  const runs = [...text.matchAll(/`+/g)].map((match) => match[0].length);
  const size = Math.max(3, ...runs.map((length) => length + 1));
  const fence = '`'.repeat(size);
  return `${fence}\n${text}\n${fence}`;
}

function mockTokenCount(text) {
  return Math.max(1, Math.ceil(Buffer.byteLength(text, 'utf8') / 4));
}

function containsOrEquals(parent, child) {
  const relative = path.relative(parent, child);
  return relative === ''
    || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function contextBaseContext(reader, observer, budget) {
  const scope = reader.scope;
  return {
    surface: CONTEXT_CONSTANTS.surface,
    envelope: {
      runId: 'e10-context-demo',
      branchId: scope.branchId,
      epoch: 1,
      stateVersion: '7',
      turn: 1,
      actorId: observer,
      worldId: scope.instanceId,
      profileId: 'sim-profile'
    },
    template: TEMPLATE,
    candidates: [{
      id: CONTEXT_CONSTANTS.ordinaryId,
      kind: 'state',
      source: 'pull',
      score: CONTEXT_CONSTANTS.ordinaryScore,
      tokens: CONTEXT_CONSTANTS.ordinaryTokens,
      knowledgeClass: CONTEXT_CONSTANTS.ordinaryKnowledgeClass,
      rating: CONTEXT_CONSTANTS.ordinaryRating
    }],
    decisions: [{
      candidateId: CONTEXT_CONSTANTS.ordinaryId,
      observerId: observer,
      allowed: true,
      precision: 'full',
      reason: 'public'
    }],
    slots: {
      L0: [{
        id: 'context:system',
        slot: 'L0',
        role: 'system',
        text: '系统约束：只使用本次装配保留的材料。',
        tokens: CONTEXT_CONSTANTS.systemTokens,
        cacheClass: 'stable'
      }],
      L1: [{
        id: 'context:setting',
        slot: 'L1',
        role: 'setting',
        text: '场景：书房。',
        tokens: CONTEXT_CONSTANTS.settingTokens,
        cacheClass: 'stable'
      }],
      L4: [{
        id: 'context:ordinary',
        slot: 'L4',
        candidateId: CONTEXT_CONSTANTS.ordinaryId,
        role: 'state',
        text: '普通材料（模拟）：书房柜门内侧有铜钩。',
        tokens: CONTEXT_CONSTANTS.ordinaryTokens,
        cacheClass: 'dynamic'
      }]
    },
    budget: {
      maxPromptTokens: budget,
      overflow: 'drop_lowest'
    }
  };
}

function contextDescribe(observer) {
  return ({ candidate, text }) => {
    const knowledge = candidate.kind === 'recap'
      ? candidate.dependencies.flatMap((dependency) => dependency.knowledge)
      : candidate.knowledge;
    const observed = knowledge.some((entry) => entry.type === 'observed');
    return {
      score: candidate.kind === 'recap'
        ? CONTEXT_CONSTANTS.recapNoteScore
        : CONTEXT_CONSTANTS.sourceNoteScore,
      tokens: mockTokenCount(text),
      knowledgeClass: 'npc_private',
      rating: 'general',
      disclosure: {
        candidateId: candidate.candidateId,
        observerId: observer,
        allowed: true,
        precision: 'full',
        reason: observed ? 'observed' : 'told'
      }
    };
  };
}

function renderContextRole(role) {
  const lines = [];
  lines.push('# 本次保留的角色材料（模拟）');
  lines.push('');
  lines.push('> 本方显式模拟数据，非正式剧情提交，未调用模型。');
  lines.push('> 只显示 E6 最终保留块；不附被裁剪正文、查询或预算元数据。');
  lines.push('');
  lines.push('## 保留块');
  lines.push('');
  if (role.blocks.length === 0) {
    lines.push('无保留块。');
    lines.push('');
    return lines.join('\n');
  }
  role.blocks.forEach((block, index) => {
    lines.push(`### 块 ${index + 1}`);
    lines.push('');
    lines.push(fenceFor(block.text));
    lines.push('');
  });
  return lines.join('\n');
}

function renderSearch(result, meta) {
  const lines = [];
  lines.push('# 模拟检索结果（只读）');
  lines.push('');
  lines.push('> 本方显式模拟数据，非正式剧情提交，未调用模型。');
  lines.push(`> scenario=\`${meta.scenario}\`，observer=\`${meta.observer}\`。`);
  lines.push('');
  lines.push('## 查询');
  lines.push('');
  lines.push(fenceFor(JSON.stringify(result.query)));
  lines.push('');
  lines.push('terms：');
  lines.push('');
  lines.push(fenceFor(JSON.stringify(result.terms)));
  lines.push('');
  if (result.notFound) {
    lines.push('## 结果');
    lines.push('');
    lines.push('零命中（`notFound: true`）。查询成功；不表示世界不存在。');
    lines.push('');
    return lines.join('\n');
  }
  lines.push(`## 结果：${result.hits.length} 条命中`);
  lines.push('');
  result.hits.forEach((hit, index) => {
    lines.push(`### 命中 ${index + 1}`);
    lines.push('');
    lines.push('来源引用：');
    lines.push('');
    lines.push(fenceFor(JSON.stringify(hit.sourceRef)));
    lines.push('');
    lines.push('知情类型与依据（原样）：');
    lines.push('');
    lines.push(fenceFor(JSON.stringify(hit.knowledge)));
    lines.push('');
    lines.push('matchedTerms/score：');
    lines.push('');
    lines.push(fenceFor(JSON.stringify({
      matchedTerms: hit.matchedTerms,
      score: hit.score
    })));
    lines.push('');
    lines.push('完整原文：');
    lines.push('');
    lines.push(fenceFor(hit.text));
    lines.push('');
  });
  return lines.join('\n');
}

function renderRead(result, meta) {
  const lines = [];
  lines.push('# 模拟原文读回（只读）');
  lines.push('');
  lines.push('> 本方显式模拟数据，非正式剧情提交，未调用模型。');
  lines.push(`> scenario=\`${meta.scenario}\`，observer=\`${meta.observer}\`。`);
  lines.push('');
  lines.push('## 请求的引用');
  lines.push('');
  lines.push(fenceFor(JSON.stringify({
    sourceId: meta.sourceId,
    revision: meta.revision
  })));
  lines.push('');
  if (!result.available) {
    lines.push('## 结果：not-available');
    lines.push('');
    lines.push('查询成功；无权或不存在都保持同一 `not-available`，不细分、不表示世界不存在。');
    lines.push('');
    return lines.join('\n');
  }
  lines.push('## 结果：available');
  lines.push('');
  lines.push('来源引用：');
  lines.push('');
  lines.push(fenceFor(JSON.stringify(result.source.sourceRef)));
  lines.push('');
  lines.push('知情类型与依据（原样）：');
  lines.push('');
  lines.push(fenceFor(JSON.stringify(result.source.knowledge)));
  lines.push('');
  lines.push('完整原文：');
  lines.push('');
  lines.push(fenceFor(result.source.text));
  lines.push('');
  return lines.join('\n');
}

function writeStatus(outDir, status) {
  const statusPath = path.join(outDir, 'maintainer-status.json');
  writeFileSync(statusPath, `${JSON.stringify(status, null, 2)}\n`, 'utf8');
  return statusPath;
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log(`${USAGE}\n\nE9_QUERY_HELP`);
    return 0;
  }
  if (parsed.error !== undefined) {
    console.error(`E9_QUERY_USAGE_ERROR: ${parsed.error}\n${USAGE}`);
    return 2;
  }

  let recapFilePath;
  if (parsed.command === 'context' && parsed.fromEpoch !== undefined) {
    if (!existsSync(parsed.fromEpoch)) {
      console.error(`E9_QUERY_INPUT_ERROR: --from-epoch does not exist: ${parsed.fromEpoch}`);
      return 3;
    }
    if (containsOrEquals(parsed.fromEpoch, parsed.outDir)
      || containsOrEquals(parsed.outDir, parsed.fromEpoch)) {
      console.error('E9_QUERY_USAGE_ERROR: --from-epoch and --out-dir must not contain each other');
      return 2;
    }
    recapFilePath = path.join(parsed.fromEpoch, 'recap.json');
  }

  let snapshotState;
  if (parsed.sourceSnapshot !== undefined) {
    if (!existsSync(parsed.sourceSnapshot)) {
      console.error(`E9_QUERY_INPUT_ERROR: --source-snapshot does not exist: ${parsed.sourceSnapshot}`);
      return 3;
    }
    if (containsOrEquals(parsed.outDir, parsed.sourceSnapshot)) {
      console.error('E9_QUERY_USAGE_ERROR: --out-dir must not contain --source-snapshot');
      return 2;
    }
    try {
      snapshotState = readSourceSnapshot(parsed.sourceSnapshot);
    } catch (error) {
      console.error(`E9_QUERY_SOURCE_ERROR: ${error.code ?? error.message ?? 'error'}`);
      return 3;
    }
  }

  if (!existsSync(path.dirname(parsed.outDir))) {
    console.error(`E9_QUERY_OUTPUT_ERROR: parent directory does not exist: ${path.dirname(parsed.outDir)}`);
    return 3;
  }
  if (existsSync(parsed.outDir)) {
    console.error(`E9_QUERY_REFUSED: output directory already exists: ${parsed.outDir}`);
    return 2;
  }
  try {
    mkdirSync(parsed.outDir);
  } catch (error) {
    console.error(`E9_QUERY_OUTPUT_ERROR: ${error.code ?? error.message}`);
    return 3;
  }

  const scenario = parsed.scenario === undefined ? null : scenarioOf(parsed.scenario);
  const reader = snapshotState === undefined
    ? createMemoryReader(scenario.input)
    : snapshotState.reader;
  const handle = reader.bindObserver(parsed.observer);
  const baseStatus = {
    audience: 'maintainer-only',
    tool: 'historian-query',
    label: parsed.command === 'context' ? 'MEM-E10.context' : 'MEM-E9.query',
    pid: process.pid,
    argv: process.argv,
    args: process.argv.slice(2),
    command: parsed.command,
    scenario: parsed.scenario ?? null,
    observer: parsed.observer,
    simulated: true,
    fixtureId: scenario === null ? null : scenario.fixtureId,
    ...(snapshotState === undefined
      ? {}
      : {
        source: {
          kind: 'source-snapshot',
          file: snapshotState.file,
          ...(snapshotState.snapshot.label === undefined
            ? {}
            : { label: snapshotState.snapshot.label })
        }
      }),
    ...(parsed.command === 'context'
      ? {
        query: parsed.query,
        budget: parsed.budget,
        constants: { ...CONTEXT_CONSTANTS },
        ...(parsed.fromEpoch === undefined
          ? {}
          : { fromEpoch: parsed.fromEpoch, recapFilePath })
      }
      : {}),
    note: '本方显式模拟数据，非正式剧情提交，未调用模型；观察者选择仅维护者离线演示，不是运行时换身份。'
  };

  let roleDocument;
  let contextDiagnostics = null;
  let persistedDiagnostics = null;
  let rolePath;
  let resultPath;
  let resultText;
  try {
    if (parsed.command === 'search') {
      roleDocument = reader.search(handle, { query: parsed.query });
      rolePath = path.join(parsed.outDir, 'role-result.json');
      resultPath = path.join(parsed.outDir, 'result.md');
      resultText = renderSearch(roleDocument, parsed);
      writeFileSync(rolePath, `${JSON.stringify(roleDocument, null, 2)}\n`, 'utf8');
      writeFileSync(resultPath, resultText, 'utf8');
    } else if (parsed.command === 'read') {
      roleDocument = reader.read(handle, {
        sourceRef: { sourceId: parsed.sourceId, revision: parsed.revision }
      });
      rolePath = path.join(parsed.outDir, 'role-result.json');
      resultPath = path.join(parsed.outDir, 'result.md');
      resultText = renderRead(roleDocument, parsed);
      writeFileSync(rolePath, `${JSON.stringify(roleDocument, null, 2)}\n`, 'utf8');
      writeFileSync(resultPath, resultText, 'utf8');
    } else if (parsed.fromEpoch === undefined) {
      const contextResult = assembleMemoryContext({
        materialInput: {
          reader,
          handle,
          query: parsed.query,
          strategyVersion: STRATEGY_VERSION,
          recaps: []
        },
        baseContext: contextBaseContext(reader, parsed.observer, parsed.budget),
        describeCandidate: contextDescribe(parsed.observer)
      });
      roleDocument = contextResult.role;
      contextDiagnostics = contextResult.diagnostics;
      rolePath = path.join(parsed.outDir, 'role-context.json');
      resultPath = path.join(parsed.outDir, 'result.md');
      resultText = renderContextRole(roleDocument);
      writeFileSync(rolePath, `${JSON.stringify(roleDocument, null, 2)}\n`, 'utf8');
      writeFileSync(resultPath, resultText, 'utf8');
    } else {
      const persisted = loadPersistedContext({
        recapFilePath,
        materialInput: {
          reader,
          handle,
          query: parsed.query,
          strategyVersion: STRATEGY_VERSION
        },
        score: CONTEXT_CONSTANTS.persistedRecordScore,
        baseContext: contextBaseContext(reader, parsed.observer, parsed.budget),
        describeCandidate: contextDescribe(parsed.observer)
      });
      roleDocument = persisted.role;
      contextDiagnostics = persisted.diagnostics.e6;
      persistedDiagnostics = {
        fromEpoch: parsed.fromEpoch,
        recapFilePath,
        status: persisted.status,
        file: persisted.diagnostics.file,
        record: persisted.diagnostics.record,
        rejectedRecaps: persisted.diagnostics.rejectedRecaps
      };
      rolePath = path.join(parsed.outDir, 'role-context.json');
      resultPath = path.join(parsed.outDir, 'result.md');
      resultText = renderContextRole(roleDocument);
      writeFileSync(rolePath, `${JSON.stringify(roleDocument, null, 2)}\n`, 'utf8');
      writeFileSync(resultPath, resultText, 'utf8');
    }
  } catch (error) {
    const statusPath = writeStatus(parsed.outDir, {
      ...baseStatus,
      exitCode: 3,
      error: {
        name: error?.name,
        code: error?.code,
        detail: error?.detail,
        message: error?.message
      },
      outputs: null
    });
    console.error(`E9_QUERY_ERROR: ${error?.code ?? error?.message ?? 'error'}`);
    console.error(`STATUS=${statusPath}`);
    return 3;
  }

  const roleContent = `${JSON.stringify(roleDocument, null, 2)}\n`;
  const roleKey = parsed.command === 'context' ? 'roleContext' : 'roleResult';
  const statusPath = writeStatus(parsed.outDir, {
    ...baseStatus,
    exitCode: 0,
    error: null,
    ...(parsed.command === 'context'
      ? { context: contextDiagnostics }
      : {}),
    ...(persistedDiagnostics === null ? {} : { persisted: persistedDiagnostics }),
    outputs: {
      [roleKey]: {
        path: rolePath,
        bytes: Buffer.byteLength(roleContent, 'utf8'),
        sha256: sha256OfFile(Buffer.from(roleContent, 'utf8'))
      },
      resultMd: {
        path: resultPath,
        bytes: Buffer.byteLength(resultText, 'utf8'),
        sha256: sha256OfFile(Buffer.from(resultText, 'utf8'))
      }
    }
  });

  if (parsed.command === 'context') {
    console.log(`E10_CONTEXT_PID=${process.pid}`);
    console.log(`E10_CONTEXT_OK scenario=${parsed.scenario} observer=${parsed.observer} budget=${parsed.budget}`);
    console.log(`ROLE_CONTEXT=${rolePath}`);
  } else {
    console.log(`E9_QUERY_PID=${process.pid}`);
    console.log(`E9_QUERY_OK command=${parsed.command} scenario=${parsed.scenario} observer=${parsed.observer}`);
    console.log(`ROLE_RESULT=${rolePath}`);
  }
  console.log(`RESULT_MD=${resultPath}`);
  console.log(`STATUS=${statusPath}`);
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error('E9_QUERY_INTERNAL_ERROR');
  console.error(error);
  process.exitCode = 3;
}

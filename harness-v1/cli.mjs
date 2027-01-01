#!/usr/bin/env node
/**
 * harness-v1 / cli.mjs
 *
 * 命令行入口。**丑没关系，能看清发生了什么就行。**
 *
 *   node harness-v1/cli.mjs run <packageDir> --instance alice --backend mock --input '我推开门' --ephemeral
 *   node harness-v1/cli.mjs run <packageDir> --instance alice --input '我推开门' --data-root .data --request-id req-1
 *
 * stdout 只有正文（给下游管道用）；stderr 是宿主事件流（给人看）。
 * 判据不在这里——这里只打印，断言在测试里。
 *
 * 存储：
 *   - 不给 `--data-root` → 内存 store（进程结束即丢，H1 的行为）
 *   - 给 `--data-root`   → 落盘 store，路径 `<data-root>/instances/<id>/state/instance.sqlite`
 */

import process from 'node:process';

import { createMockBackend, createNeverLookupBehavior, createPackageMockBackend } from './backends/mock.mjs';
import { ContractError } from './contracts.mjs';
import { loadPackage } from './loader.mjs';
import { createMemoryStore } from './memory-store.mjs';
import { openInstance } from './runtime.mjs';
import { createSqliteStore, instanceDbPathOf } from './sqlite-store.mjs';

const USAGE = `用法:
  node harness-v1/cli.mjs run <packageDir> [选项]

选项:
  --instance <id>     实例 id（默认 default）
  --input <text>      本回合输入
  --backend <kind>    mock（用包内 mock.mjs）| no-lookup（决定不查的替身，默认 mock）
  --ephemeral         不保留实例（仅在内存 store 下有意义）
  --data-root <dir>   落盘根目录；给了就存 <dir>/instances/<id>/state/instance.sqlite
  --request-id <id>   幂等键；同一个 id 再说一次会直接回放上一次的结果
  --json              额外在 stderr 打印本回合结构化 trace
  --quiet             不打印事件流
`;

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {
    command,
    instance: 'default',
    backend: 'mock',
    input: '',
    ephemeral: false,
    json: false,
    quiet: false,
    dataRoot: '',
    requestId: ''
  };
  /** @type {string[]} */
  const positional = [];

  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    switch (token) {
      case '--instance':
        options.instance = rest[++index] ?? '';
        break;
      case '--input':
        options.input = rest[++index] ?? '';
        break;
      case '--backend':
        options.backend = rest[++index] ?? '';
        break;
      case '--data-root':
        options.dataRoot = rest[++index] ?? '';
        break;
      case '--request-id':
        options.requestId = rest[++index] ?? '';
        break;
      case '--ephemeral':
        options.ephemeral = true;
        break;
      case '--json':
        options.json = true;
        break;
      case '--quiet':
        options.quiet = true;
        break;
      default:
        if (token.startsWith('--')) throw new ContractError('cli_invalid', `unknown option: ${token}`);
        positional.push(token);
    }
  }

  return { options, positional };
}

/**
 * 宿主事件 → stderr。只描述**已经发生的事实**，不做判据。
 * @param {Object} event
 */
function renderEvent(event) {
  const time = new Date().toISOString().slice(11, 23);
  switch (event.type) {
    case 'agent.call':
      return `${time} agent.call callId=${event.callId} agent=${event.agentId} skills=${event.skills.join(',')}`;
    case 'agent.output': {
      const shape = event.output?.toolRequests
        ? `toolRequests=${event.output.toolRequests.map((request) => `${request.toolId}(${JSON.stringify(request.args)})`).join(',')}`
        : `text(${String(event.output?.text ?? '').length} chars)`;
      return `${time} agent.output callId=${event.callId} round=${event.round} ${shape}`;
    }
    case 'tool.request':
      return `${time} tool.request toolCallId=${event.toolCallId} toolId=${event.toolId} callId=${event.callId} query=${JSON.stringify(event.args?.query ?? null)}`;
    case 'tool.result':
      return `${time} tool.result toolCallId=${event.toolCallId} toolId=${event.toolId} callId=${event.callId} status=ok hits=${Array.isArray(event.result) ? event.result.length : 'n/a'}`;
    case 'tool.error':
      return `${time} tool.error toolCallId=${event.toolCallId} toolId=${event.toolId} callId=${event.callId} code=${event.code} message=${JSON.stringify(event.message)}`;
    case 'tool.rejected':
      return `${time} tool.rejected toolCallId=${event.toolCallId} toolId=${event.toolId} callId=${event.callId} code=${event.code} message=${JSON.stringify(event.message)}`;
    case 'turn.end':
      return `${time} turn.end turnId=${event.turnId} executor=${event.executor} agentCalls=${event.agentCalls.length} toolCalls=${event.toolCalls.length} worldRecords=${event.worldRecords}`;
    default:
      return `${time} ${event.type}`;
  }
}

async function main() {
  const { options, positional } = parseArgs(process.argv.slice(2));

  if (options.command === undefined || options.command === '--help' || options.command === 'help') {
    process.stdout.write(USAGE);
    return 0;
  }
  if (options.command !== 'run') {
    process.stderr.write(`unknown command: ${options.command}\n\n${USAGE}`);
    return 2;
  }

  const packageDir = positional[0];
  if (!packageDir) {
    process.stderr.write(`missing <packageDir>\n\n${USAGE}`);
    return 2;
  }
  if (!options.input) {
    process.stderr.write('missing --input\n');
    return 2;
  }

  const pkg = await loadPackage(packageDir);

  const backend =
    options.backend === 'no-lookup'
      ? createMockBackend({ id: 'mock:no-lookup', behavior: createNeverLookupBehavior() })
      : options.backend === 'mock'
        ? pkg.mockBehavior
          ? createPackageMockBackend(pkg.mockBehavior, { id: 'mock' })
          : (() => {
              throw new ContractError('mock_behavior_missing', 'package declares no mock behavior module');
            })()
        : (() => {
            throw new ContractError('backend_unsupported', `unknown backend: ${options.backend}`);
          })();

  // 给了 --data-root 就落盘；否则仍是 H1 的内存 store（进程结束即丢）
  let store;
  if (options.dataRoot) {
    store = createSqliteStore({ dataRoot: options.dataRoot });
    process.stderr.write(`# store=sqlite db=${instanceDbPathOf(options.dataRoot, options.instance)}\n`);
  } else {
    store = createMemoryStore();
  }

  const harness = openInstance({
    package: pkg,
    store,
    backend,
    instanceId: options.instance,
    onEvent: options.quiet ? () => {} : (event) => process.stderr.write(`${renderEvent(event)}\n`)
  });

  process.stderr.write(
    `# executor=${harness.backend} package=${harness.packageId} instance=${harness.instanceId} state=${harness.stateMode} template=${pkg.manifest.template.id}@${pkg.manifest.template.version}\n`
  );

  const trace = await harness.runTurn({
    input: options.input,
    ...(options.requestId ? { requestId: options.requestId } : {})
  });

  process.stdout.write(`${trace.text}\n`);
  process.stderr.write(
    `# summary agentCalls=${trace.agentCalls.length} callIds=${trace.agentCalls.map((call) => call.callId).join(',')} ` +
      `toolCalls=${trace.toolCalls.length} worldRecords=${trace.worldRecords} version=${trace.receipt?.version ?? 'n/a'}` +
      `${trace.replayed ? ' replayed=true' : ''}\n`
  );

  if (options.json) {
    process.stderr.write(`${JSON.stringify(trace, null, 2)}\n`);
  }

  harness.close();
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    if (error instanceof ContractError) {
      process.stderr.write(`error ${error.code}: ${error.message}\n`);
      if (error.details) process.stderr.write(`details ${JSON.stringify(error.details)}\n`);
      process.exitCode = 1;
      return;
    }
    process.stderr.write(`error: ${error && error.stack ? error.stack : String(error)}\n`);
    process.exitCode = 1;
  }
);

export { renderEvent, parseArgs };

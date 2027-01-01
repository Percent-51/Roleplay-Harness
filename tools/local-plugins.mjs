import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalPluginMarket } from '../packages/local-plugins/market.mjs';

const USAGE = '用法：node tools/local-plugins.mjs [--data-root <宿主数据根> | --directory <插件目录>] install <ZIP或目录> | list | enable <id> | disable <id> | uninstall <id> | postprocess <消息JSON> | variables <上下文JSON>';

export async function main(args = process.argv.slice(2)) {
  const argv = [...args];
  let directory, dataRoot;
  while (['--directory', '--data-root'].includes(argv[0])) {
    const flag = argv.shift(), value = argv.shift();
    if (!value || value.startsWith('--')) throw Object.assign(new Error(USAGE), { code: 'PLUGIN_CLI_USAGE' });
    if (flag === '--directory') directory = value; else dataRoot = value;
  }
  const [command, value, ...extra] = argv;
  const needsValue = ['install', 'enable', 'disable', 'uninstall', 'postprocess', 'variables'];
  if (!(command === 'list' || needsValue.includes(command)) || extra.length
    || (command === 'list' ? value !== undefined : !value)) {
    throw Object.assign(new Error(USAGE), { code: 'PLUGIN_CLI_USAGE' });
  }
  const market = await createLocalPluginMarket({ dataRoot, directory,
    logger: record => console.error(JSON.stringify({ type: 'plugin-log', ...record })) });
  try {
    let result;
    if (command === 'postprocess') result = await market.postprocessMessage(JSON.parse(value));
    else if (command === 'variables') result = await market.provideVariables(JSON.parse(value));
    else result = await market[command](value);
    console.log(JSON.stringify(result, null, 2));
    if (result?.errors?.length) process.exitCode = 1;
    return result;
  } finally { await market.close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(JSON.stringify({ code: error.code ?? 'PLUGIN_CLI_ERROR', message: error.message,
      ...(error.errors ? { errors: error.errors } : {}) }, null, 2));
    process.exitCode = 1;
  });
}

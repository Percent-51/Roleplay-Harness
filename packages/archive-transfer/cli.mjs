import * as commands from './index.mjs';
import { json, requireThat } from './bundle.mjs';

try {
  const [method, path, runtimeId] = process.argv.slice(2);
  requireThat(Object.hasOwn(commands, method) && path, 'COMMAND');
  const options = json(path);
  requireThat(!Object.hasOwn(options, 'fault'), 'COMMAND');
  if (runtimeId !== undefined) {
    requireThat(['exportSession', 'preflightSession', 'importSession'].includes(method) &&
      (options.runtimeId === undefined || options.runtimeId === runtimeId), 'RUNTIME');
    options.runtimeId = runtimeId;
  }
  console.log(JSON.stringify(await commands[method](options)));
} catch (error) {
  console.error(JSON.stringify({ code: error.code ?? 'TRANSFER_FAILED' }));
  process.exitCode = 1;
}

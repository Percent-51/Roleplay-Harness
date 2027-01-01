import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { installCreatorOwnerSource } from './creator-owner-source.candidate.mjs';
import { installNativeFileUploadResolverSource } from './native-plugin/native-file-upload-resolver-source.candidate.mjs';
import { installNativeStageSfxSource } from './native-plugin/native-stage-sfx-source.mjs';

const configFile = process.env.DSH_CREATOR_OWNER_CONTROL;
if (!configFile || !process.send) throw new Error('原生作者runner只能由准确管理父进程启动');
const config = JSON.parse(await readFile(configFile, 'utf8'));
if (config.contract !== 'dsh-creator-owner-control@1') throw new Error('原生作者启动描述不匹配');
if (config.fileUploadResolverColdSource !== undefined && typeof config.fileUploadResolverColdSource !== 'boolean') {
  throw new TypeError('fileUploadResolverColdSource must be an explicit boolean');
}
installCreatorOwnerSource(config.sourceRoot);
process.on('message', message => { if (message === 'shutdown-managed-dsh-tavern') process.emit('SIGTERM'); });
const cli = process.argv.splice(2, 1)[0];
if (!cli) throw new Error('Explicit official CLI entry required');
const uploadResolverHook = config.fileUploadResolverColdSource === true
  ? installNativeFileUploadResolverSource({ runtimeRoot: config.runtimeRoot }) : undefined;
const stageSfxHook = installNativeStageSfxSource({ sourceRoot: config.sourceRoot });
try {
  const { runCli } = await import(pathToFileURL(cli).href);
  await runCli();
} finally {
  stageSfxHook.deregister();
  uploadResolverHook?.deregister();
}

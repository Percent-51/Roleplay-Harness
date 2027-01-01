// Build from the current v17 entry and trusted host, never from an old application payload.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildRph02Client, checkedBuildOutput } from '../../desktop-product/build-rph-0.2-client.mjs';
import { stageRph02Candidate } from '../../desktop-product/stage-rph-0.2-candidate.mjs';
import { assemble02ElectronPortable } from '../../../scripts/assemble-02-electron-portable.mjs';
import { resolveWindowsAudit } from './windows-audit.mjs';
import { pinReleaseHead } from '../../desktop-product/release-head.mjs';

const { values, positionals: args } = parseArgs({ allowPositionals: true, options: {
  'release-head': { type: 'string' }, 'st-distribution-root': { type: 'string' }, 'portable-zip': { type: 'boolean' },
  'dependency-root': { type: 'string' }, 'opening-media-dir': { type: 'string' },
} });
const dependencyRoot = values['dependency-root'];
if (dependencyRoot !== undefined && (!isAbsolute(dependencyRoot) || values['release-head'] !== undefined || !values['st-distribution-root']))
  throw Error('库外重建须指定绝对依赖根及 ST 原版目录，不传 --release-head');
if (values['portable-zip'] && !values['release-head']) throw Error('便携 ZIP 需指定 --release-head 完整提交号');
const release = values['release-head'] === undefined ? undefined : pinReleaseHead(values['release-head']);
const stDistributionRoot = values['st-distribution-root'];
if (stDistributionRoot === '') throw Error('缺少 ST 原版目录');
if (args.length !== 4 || args.some(value => !value))
  throw Error('需要新的构建目录、纯 Electron 目录、Node 目录和发行审计 JSON');
const [root, electronDist, nodeDist, audit] = args.map(value => resolve(value));
checkedBuildOutput(root);
const { auditedDynamicImports, auditedVendorBuildPaths } = await resolveWindowsAudit(
  JSON.parse(await readFile(audit, 'utf8')), electronDist, nodeDist);
if (!Array.isArray(auditedDynamicImports) || !Array.isArray(auditedVendorBuildPaths))
  throw Error('需要与本次源及运行文件匹配的动态加载和供应商审计');
await mkdir(root);
const client = join(root, 'client');
const clientBundlePath = join(client, 'client.js');
await buildRph02Client({ entry: '../client/v17-desktop-ui/entry.mjs', output: clientBundlePath, release, dependencyRoot });
const sourceCandidate = join(root, 'candidate');
await stageRph02Candidate({ destination: sourceCandidate, clientBundlePath, auditedDynamicImports, stDistributionRoot, dependencyRoot,
  release, sourceOverrides: release?.sourceOverrides, lwnOnly: true,
  clientInputsPath: join(client, 'client.inputs.json'), clientMetafilePath: join(client, 'client.metafile.json'),
  entryFiles: ['packages/desktop-product/rph-0.2-trusted-bootstrap.mjs'] });
const outputDir = join(root, 'app');
await assemble02ElectronPortable({ sourceCandidate, outputDir, electronDist, nodeDist, nodeBinary: join(nodeDist, 'node.exe'),
  nativeRuntimeAssets: 'none', release, dependencyRoot, openingMediaDir: values['opening-media-dir'], auditedDynamicImports, auditedVendorBuildPaths });
const parameters = join(root, 'installer-inputs.json');
const auditedDynamicImportsFile = join(root, 'imports.json');
const auditedVendorBuildPathsFile = join(root, 'vendor.json');
for (const [path, data] of [[auditedDynamicImportsFile, auditedDynamicImports], [auditedVendorBuildPathsFile, auditedVendorBuildPaths],
  [parameters, { auditedDynamicImportsFile, auditedVendorBuildPathsFile, releaseHead: release?.head }]]) {
  await writeFile(path, JSON.stringify(data, null, 2), { flag: 'wx' });
}
const installer = fileURLToPath(new URL('../../../scripts/build-02-per-user-installer.mjs', import.meta.url));
release?.check();
execFileSync(process.execPath, [installer, outputDir, join(root, 'installer'), parameters], { stdio: 'inherit', windowsHide: true });
if (release) {
  const payload = join(root, 'installer/payload');
  const manifest = JSON.parse(await readFile(join(payload, 'release-02.json'), 'utf8'));
  if (manifest.product.sourceRevision !== release.head || manifest.product.kind !== 'per-user-installed')
    throw Error('安装载荷与冻结提交不一致');
  const prefix = 'resources/app/product/';
  await release.verify(join(payload, prefix), manifest.files.filter(row => row.path.startsWith(prefix))
    .map(row => ({ path: row.path.slice(prefix.length) })));
}
if (values['portable-zip']) {
  release.check();
  const revision = values['release-head'];
  const zip = join(root, 'RoleplayHarness-0.2-Portable-' + revision.slice(0, 7) + '.zip');
  const script = fileURLToPath(new URL('zip-payload.ps1', import.meta.url));
  const shell = join(process.env.WINDIR, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  execFileSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-Source', outputDir, '-Destination', zip, '-PortableRevision', revision], { stdio: 'inherit', windowsHide: true });
  release.check();
}

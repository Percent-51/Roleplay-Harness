import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readdir, readFile } from 'node:fs/promises';
import { buildRph02Client, inspectReleaseClient } from '../../desktop-product/build-rph-0.2-client.mjs';
import { stageRph02Candidate } from '../../desktop-product/stage-rph-0.2-candidate.mjs';
import { pinReleaseHead } from '../../desktop-product/release-head.mjs';
import { ANDROID_FULL_DYNAMIC_IMPORT_AUDIT } from './dynamic-import-audit.mjs';

// Git is required only for an explicitly pinned preflight. Never substitute
// files compiled directly from the working tree (client, native shell, tooling).
function pinnedBackend(head) {
  const git = (...args) => execFileSync('git', args, { cwd: new URL('../../../', import.meta.url), windowsHide: true, maxBuffer: 32 << 20 });
  const changed = () => {
    if (git('rev-parse', 'HEAD').toString().trim() !== head) throw new Error('干跑 HEAD 不匹配');
    const names = git('diff', '--name-only', '-z', head, '--', 'packages').toString().split('\0').filter(Boolean);
    for (const name of names) {
      if (/^packages\/(client|mobile-android|desktop-product)\//.test(name) || !/\.(mjs|md)$/.test(name))
        throw new Error('请先冻结构建输入：' + name);
    }
    return names;
  };
  const paths = changed();
  const sourceOverrides = new Map(paths.map(name => [name, git('show', head + ':' + name)]));
  return { sourceOverrides, async verify(destination, files) {
    if (changed().join('\0') !== paths.join('\0')) throw new Error('干跑期间后端变更集合已变化');
    const included = new Set(files.map(row => row.path));
    for (const [name, bytes] of sourceOverrides) {
      if (included.has(name) && !(await readFile(join(destination, name))).equals(bytes))
        throw new Error('后端载荷与冻结版本不符：' + name);
    }
  } };
}

export async function stageAndroidFullApp({ destination, clientBundlePath, buildV27 = false, backendHead, releaseHead, stDistributionRoot }) {
  if (Boolean(clientBundlePath) === buildV27) throw new Error('需要且只能选择 --build-v27 或 --client-bundle');
  if (releaseHead !== undefined && (backendHead || !buildV27)) throw new Error('仅能冻结本次构建的 v27');
  const release = releaseHead === undefined ? undefined : pinReleaseHead(releaseHead);
  const pinned = backendHead === undefined ? undefined : pinnedBackend(backendHead);
  const compilation = {};
  let mobileClient;
  if (buildV27) {
    const directory = resolve(destination, '../client');
    clientBundlePath = join(directory, 'client.js');
    await buildRph02Client({ entry: '../client/v27-mobile-ui/entry.mjs', output: clientBundlePath, release });
    compilation.clientInputsPath = join(directory, 'client.inputs.json');
    compilation.clientMetafilePath = join(directory, 'client.metafile.json');
    const meta = JSON.parse(await readFile(compilation.clientMetafilePath));
    const bytes = await readFile(clientBundlePath);
    mobileClient = { ...inspectReleaseClient('v27', meta, bytes), bytes };
  }
  const vendor = new URL('./vendor/', import.meta.url);
  const licenses = (await readdir(vendor)).filter(name => /^(LICENSE|NOTICE)/.test(name))
    .map(name => 'packages/mobile-android/full-app/vendor/' + name);
  const result = await stageRph02Candidate({ destination, clientBundlePath, stDistributionRoot, ...compilation,
    sourceOverrides: release?.sourceOverrides ?? pinned?.sourceOverrides, release, lwnOnly: true, targetPlatform: 'android-arm64',
    entryFiles: ['packages/desktop-product/rph-0.2-candidate-launch.mjs',
      'packages/mobile-android/full-app/android-host.mjs'], licenses,
    androidPayload: { client: mobileClient, createMarker },
    auditedDynamicImports: ANDROID_FULL_DYNAMIC_IMPORT_AUDIT,
    extraResources: ['packages/mobile-android/full-app/vendor/termux-lock.json'] });
  await pinned?.verify(result.destination, result.manifest.files);
  const payloadManifest = JSON.parse(await readFile(join(result.destination, 'payload-manifest.json'), 'utf8'));
  return { destination: result.destination, files: result.manifest.files.length,
    fingerprint: payloadManifest.fingerprint,
    clientBundle: payloadManifest.clientBundle, clientBuild: payloadManifest.clientBuild, verification: result.verification };
}

function createMarker(files, client, inputCount) {
  const digest = createHash('sha256');
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  for (const row of sorted) digest.update(`${row.path}:${row.size}:${row.sha256}\n`);
  const payloadManifest = {
    format: 'android-payload-manifest@1',
    fingerprint: digest.digest('hex'),
    totalFiles: sorted.length,
    entryScript: 'packages/mobile-android/full-app/android-host.mjs',
    clientBundle: 'assets/rph-0.2/client.js',
  };
  if (client) {
    payloadManifest.clientBuild = {
      ...client, inputCount,
      bundle: sorted.find(row => row.path === payloadManifest.clientBundle),
      license: sorted.find(row => row.path === 'assets/rph-0.2/client.dependencies-LICENSE.txt'),
    };
  }
  return payloadManifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = {}, args = process.argv.slice(2);
    for (let index = 0; index < args.length; index++) {
      if (args[index] === '--build-v27') { options.buildV27 = true; continue; }
      if (args[index] === '--release-head') {
        if (!args[index + 1]) throw new Error('缺少发行提交号');
        options.releaseHead = args[++index];
        continue;
      }
      if (args[index] === '--backend-head') {
        if (!args[index + 1]) throw new Error('缺少冻结提交号');
        options.backendHead = args[++index];
        continue;
      }
      const key = { '--out': 'destination', '--client-bundle': 'clientBundlePath', '--st-distribution-root': 'stDistributionRoot' }[args[index]];
      if (!key || !args[index + 1]) throw new Error('用法：stage.mjs (--build-v27 | --client-bundle <client.js>) --out <payload目录> [--st-distribution-root <原版目录>]');
      options[key] = resolve(args[++index]);
    }
    const result = await stageAndroidFullApp(options);
    console.log(JSON.stringify({ ok: true, payload: result.destination, files: result.files,
      fingerprint: result.fingerprint, clientBundle: result.clientBundle, clientBuild: result.clientBuild }));
  } catch (error) { console.error(error); process.exitCode = 1; }
}

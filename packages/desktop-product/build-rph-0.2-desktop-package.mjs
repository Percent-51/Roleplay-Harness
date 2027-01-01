import * as fs from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageRph02Candidate } from './stage-rph-0.2-candidate.mjs';

/** Freeze the complete production HTTP entry before either independent release gate runs. */
export async function buildRph02DesktopPackage({ destination, clientBundlePath, auditedDynamicImports = [], auditPath,
  sourceCandidate, clientInputsPath, clientMetafilePath } = {}) {
  if (auditPath !== undefined) auditedDynamicImports = JSON.parse(await fs.readFile(auditPath, 'utf8'));
  return stageRph02Candidate({ destination, clientBundlePath, auditedDynamicImports, sourceCandidate, clientInputsPath, clientMetafilePath,
    entryFiles: ['packages/desktop-product/rph-0.2-trusted-bootstrap.mjs'],
    // The build CLI imports installation-only projectors; it is not a runtime entry.
    extraResources: ['packages/desktop-product/rph-0.2-approved-model-supply.mjs',
      'packages/client/runtime-shell/play-archive-binding.mjs',
      'packages/desktop-product/rph-0.2-native-runtime-supervisor.mjs',
      'packages/runtime-adapters/dsh-tavern/native-cli.mjs',
      'packages/cooperative-rp-runtime/works/harbor-night.json', 'packages/cooperative-rp-runtime/works/orbital-garden.json'] });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2), options = {};
    for (let index = 0; index < args.length; index += 2) {
      const key = { '--destination': 'destination', '--client-bundle': 'clientBundlePath', '--audited-dynamic-imports': 'auditPath',
        '--source-candidate': 'sourceCandidate', '--client-inputs': 'clientInputsPath', '--client-metafile': 'clientMetafilePath' }[args[index]];
      if (!key || !args[index + 1]) throw Object.assign(new Error('参数无效'), { code: 'DESKTOP_02_BUILD_ARGUMENT' });
      options[key] = args[index + 1];
    }
    const result = await buildRph02DesktopPackage(options);
    console.log(JSON.stringify({ ok: true, files: result.manifest.files.length, scope: result.verification.scope,
      entry: result.manifest.entries[0], startup: 'Node IPC parent invokes the trusted bootstrap with an isolated data root' }));
  } catch (error) { console.error(JSON.stringify({ ok: false, code: error.code ?? 'DESKTOP_02_BUILD_FAILED',
    ...(error.verification ? { issues: error.verification.issues.map(({ file, rule, gate, line }) => ({ file, rule, gate, line })) } : {}) })); process.exitCode = 1; }
}

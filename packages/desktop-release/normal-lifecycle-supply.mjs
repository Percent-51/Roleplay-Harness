import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const NORMAL_LIFECYCLE_SOURCE_NAMES = Object.freeze([
  'normal-lifecycle-authority.mjs', 'normal-main-lifecycle.mjs', 'private-job-transport-v2.mjs',
  'original-handle-registration.mjs', 'owned-process-channel.mjs', 'original-lifecycle-connectors.mjs',
  'private-job-transport.mjs', 'proxy-lifecycle-connectors.mjs', 'original-normal-private-capabilities.mjs',
  'abandoned-generation-capabilities.mjs', 'failed-generation-recovery-capabilities.mjs',
]);
const root = dirname(fileURLToPath(import.meta.url));

/** Build/resource supply reads the same maintained modules used by the recovery launcher. */
export function readNormalLifecycleSourceSupply() {
  return Object.freeze({ contract: 'normal-lifecycle-maintained-source/v1', sourceRoot: root,
    files: NORMAL_LIFECYCLE_SOURCE_NAMES,
    modules: NORMAL_LIFECYCLE_SOURCE_NAMES.map(name => ({ name, sourcePath: join(root, name),
      target: `product/packages/desktop-release/${name}`, source: readFileSync(join(root, name), 'utf8') })),
    recoveryImports: Object.freeze({
      authority: pathToFileURL(join(root, 'normal-lifecycle-authority.mjs')).href,
      abandonedCapabilities: pathToFileURL(join(root, 'abandoned-generation-capabilities.mjs')).href,
      failedCapabilities: pathToFileURL(join(root, 'failed-generation-recovery-capabilities.mjs')).href,
      ownedProcessChannel: pathToFileURL(join(root, 'owned-process-channel.mjs')).href,
    }) });
}

/** Resolve original private module coordinates directly to maintained source, not emitted bundles. */
export function createNormalLifecycleBuildPlugin({ upstreamRoot }) {
  const aliases = new Map();
  for (const name of NORMAL_LIFECYCLE_SOURCE_NAMES) {
    for (const directory of ['src', 'desktop-release']) {
      aliases.set(resolve(upstreamRoot, 'apps/desktop', directory, name), join(root, name));
    }
  }
  return { name: 'roleplay-harness-maintained-normal-lifecycle', setup(build) {
    build.onResolve({ filter: /./ }, args => {
      const target = aliases.get(resolve(args.resolveDir, args.path));
      return target ? { path: target } : undefined;
    });
  } };
}

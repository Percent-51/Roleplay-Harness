import { mkdtempDisposable, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPublicExecutionSource } from '../../runtime-adapters/sillytavern/installation/build-public-execution-source.mjs';
import { PUBLIC_LICENSE, PUBLIC_ROUTES } from '../../runtime-adapters/sillytavern/public-execution-source.mjs';
import { publicStIndex, publicStTree } from '../fixed-text-runtime-layout.mjs';

export async function publicStResources(distributionRoot) {
  await using scratch = await mkdtempDisposable(join(tmpdir(), 'rph-st-install-'));
  const { fixedExecutionSource } = await buildPublicExecutionSource({ distributionRoot, outputRoot: join(scratch.path, 'fixed') });
  const { root, ...receipt } = fixedExecutionSource;
  const files = new Map([[publicStIndex, Buffer.from(JSON.stringify(receipt) + '\n')]]);
  for (const name of ['manifest.json', ...PUBLIC_ROUTES.map(row => row.file), PUBLIC_LICENSE.file]) {
    files.set(`${publicStTree}/${name}`, await readFile(join(root, name)));
  }
  return files;
}

export function assertPublicAssets(paths) {
  for (const name of paths) {
    if (/(?:^|\/)(?:runtime-adapters\/sillytavern\/(?:vendor\/|installation\/|unified-native-content-entry\.|(?:unified-helper-|helper-(?:compiled|character-confirmation|integration|worldbook-document)))|text-runtime-fixed\/(?!sillytavern\/public-agpl-v1\/)|rph-runtime\/)|\.map$/i.test(name)) {
      throw Object.assign(new Error(`公开版不允许此供件：${name}`), { code: 'ST_PUBLIC_ASSET' });
    }
  }
}

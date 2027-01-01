import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSillyTavernAdapter } from './index.mjs';

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** Explicit opt-in factory for this authorized batch. Does not start a service. */
export function createBatchSillyTavernAdapter(overrides = {}) {
  const batch = path.join(repositoryRoot, 'analysis/multi-runtime-20261115');
  return createSillyTavernAdapter({
    distributionRoot: path.join(batch, 'vendor/SillyTavern-1.19.0'),
    dataRoot: path.join(batch, 'st/managed-instance/data'),
    controlRoot: path.join(batch, 'st/managed-instance/control'),
    nativePort: 4392, port: 4391,
    ...overrides,
  });
}

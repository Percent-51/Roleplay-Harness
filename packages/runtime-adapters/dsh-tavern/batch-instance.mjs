import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createDshTavernAdapter } from './index.mjs';

const distribution = fileURLToPath(new URL('../../../analysis/multi-runtime-20261115/dsh-tavern/distribution/', import.meta.url));
export function createBatchDshTavernAdapter(options = {}) {
  return createDshTavernAdapter({
    sourceRoot: join(distribution, 'source/dsh-tavern-c8f31d62689092646517cb05955101e0bad2fb69'),
    instanceRoot: join(distribution, 'instance'), port: 4510, ...options,
  });
}

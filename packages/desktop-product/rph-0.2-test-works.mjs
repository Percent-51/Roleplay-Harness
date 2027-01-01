import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { readBoundFile } from './rph-0.2-real-host-files.mjs';
import { hostError } from './batch1-02-host-support.mjs';

/** Explicit migration identities, never a title heuristic on a user's catalog. */
export function createTestWorkVisibility02({ root }) {
  const read = async () => {
    let bytes;
    try { bytes = await readBoundFile(root, 'test-work-isolation.json'); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const value = JSON.parse(bytes);
    if (value.schema !== 'rph-test-work-isolation@1' || !Array.isArray(value.works)
      || value.works.some(row => typeof row.runtimeId !== 'string' || typeof row.workId !== 'string'
        || typeof row.evidenceDirectory !== 'string' || !/^E:[\\/]/i.test(row.evidenceDirectory)))
      throw hostError('TEST_WORK_ISOLATION_INVALID', '测试作品隔离登记无效，请恢复登记表');
    return value.works;
  };
  return Object.freeze({
    async filter(works, runtimeId) {
      const isolated = new Set((await read()).map(row => JSON.stringify([row.runtimeId, row.workId])));
      return works.filter(row => !isolated.has(JSON.stringify([row.runtimeId ?? runtimeId, row.workId ?? row.id])));
    },
  });
}

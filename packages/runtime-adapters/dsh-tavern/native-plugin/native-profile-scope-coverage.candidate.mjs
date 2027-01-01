import { isAbsolute, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { memoryError } from '../../../memory-service/index.mjs';
import { createMemoryScopePolicy } from '../../../memory-service/scope-coverage.candidate.mjs';

const invalid = () => memoryError('MEMORY_SCOPE_COVERAGE', '原宿主范围覆盖未与同一记忆库配对');

/** Original profileData owns the only record transaction. Cold assembly,
 * not a missing file or a player control, supplies historical coverage. */
export function createNativeProfileScopeCoverageStore(port, { dataRoot, path }) {
  if (!isAbsolute(dataRoot || '') || !isAbsolute(path || '') || !isAbsolute(port?.dataRoot || '')
      || resolve(dataRoot) !== resolve(port.dataRoot) || typeof port.readScopeCoverage !== 'function'
      || typeof port.updateScopeCoverage !== 'function') throw invalid();
  const memoryPath = resolve(path);
  function checked(record) {
    if (record === undefined) return undefined;
    if (!record || Object.keys(record).sort().join(',') !== 'coverage,format,memoryPath'
        || record.format !== 'dsh-native-scope-coverage@1' || record.memoryPath !== memoryPath) throw invalid();
    createMemoryScopePolicy(record.coverage);
    if (record.coverage === undefined) throw invalid();
    return structuredClone(record.coverage);
  }
  return Object.freeze({
    async readCoverage() { return checked(await port.readScopeCoverage()); },
    async replaceCoverage(coverage, assertColdAssembly) {
      if (typeof assertColdAssembly !== 'function' || coverage === undefined) throw invalid();
      createMemoryScopePolicy(coverage);
      assertColdAssembly();
      const record = { format: 'dsh-native-scope-coverage@1', memoryPath, coverage: structuredClone(coverage) };
      await port.updateScopeCoverage(() => { assertColdAssembly(); return structuredClone(record); });
      assertColdAssembly();
      const saved = await port.readScopeCoverage();
      checked(saved);
      if (!isDeepStrictEqual(saved, record)) throw invalid();
      return structuredClone(saved.coverage);
    },
  });
}

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { validateStFixedExecutionProfile } from './fixed-execution-config.mjs';
import { readPublicExecutionResources } from './public-execution-source.mjs';
import { readStFixedExecutionSource } from './fixed-execution-source-reader.mjs';
const fail = (code, message) => Object.assign(new Error(message), { code, retryable: false });
export const ST_FIXED_RUNTIME_DEPENDENCY = 'st-fixed-runtime-dependency@1';
/** Portable declaration of the officially supplied environment, never host paths
 * or a per-game duplicate installation. Revisions come from the real manifest. */
export async function readStFixedRuntimeDependency({ fixedExecutionSource, distributionRoot }) {
  const manifest = fixedExecutionSource.edition !== undefined
    ? (await readPublicExecutionResources({ fixedExecutionSource })).manifest
    : JSON.parse(await readFile(path.join(fixedExecutionSource.root, 'manifest.json'), 'utf8'));
  const profile = validateStFixedExecutionProfile(manifest.profile);
  if (manifest.edition !== fixedExecutionSource.edition || manifest.contract !== fixedExecutionSource.contract || !isDeepStrictEqual(profile, fixedExecutionSource.profile))
    throw fail('ST_FIXED_EXECUTION_SOURCE_DRIFT', 'Runtime dependency differs from its bound fixed contract/profile');
  const pkg = JSON.parse(await readFile(path.join(distributionRoot, 'package.json'), 'utf8'));
  if (pkg.name !== 'sillytavern' || pkg.version !== '1.19.0' || pkg.license !== 'AGPL-3.0')
    throw fail('ST_UNIFIED_SOURCE_DRIFT', 'Runtime dependency is not the retained SillyTavern package');
  const plugins = [];
  if (profile.helperEventStop) {
    // Legacy v1 descriptors pin this version. Verify the supplied execution
    // bytes on resume, not a different checkout's development manifest.
    const notice = manifest.licenses.find(item => item.name === 'Tavern Helper 4.12.1');
    if (notice?.license !== 'PolyForm-Noncommercial-1.0.0')
      throw fail('ST_FIXED_EXECUTION_SOURCE_DRIFT', 'Legacy runtime notice does not identify the required extension');
    plugins.push({ id: 'TavernHelper', version: '4.12.1', license: notice.license });
  }
  if (profile.helperMessageOwner) plugins.push({ id: 'MagVarUpdate',
    revision: 'd03b7dc8a6ebf9bd611c7e2dc91f3b35462deebc', license: 'MIT',
    sourceUrl: 'https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@beta/artifact/bundle.js',
    resolvedUrl: '/__managed/unified-execution/vendor/mvu/bundle.js' });
  return { format: ST_FIXED_RUNTIME_DEPENDENCY, contract: manifest.contract, profile,
    nativeForkRevision: manifest.nativeForkRevision ?? null,
    runtime: { id: pkg.name, version: pkg.version, license: pkg.license }, plugins,
    inventory: manifest.inventory, importClosure: manifest.importClosure,
    licenses: manifest.licenses.map(({ name, license, file, bytes }) => ({ name, license, file, bytes })) };
}

/** Original fixed reader checks all bytes before the scope can resume. Failure
 * leaves already restored game files untouched and reports the missing runtime. */
export async function checkStFixedRuntimeDependency({ descriptor, fixedExecutionSource, distributionRoot }) {
  try {
    const actual = await readStFixedRuntimeDependency({ fixedExecutionSource, distributionRoot });
    if (!isDeepStrictEqual(actual, descriptor)) throw fail('ST_FIXED_RUNTIME_INCOMPATIBLE', 'Supplied runtime does not match the saved version/profile/revision/inventory');
    const profile = actual.profile;
    if (fixedExecutionSource.edition !== undefined) return { status: 'matched', descriptor: actual };
    const { resources } = await readStFixedExecutionSource({ fixedExecutionSource,
      ...Object.fromEntries(Object.entries(profile).map(([key, enabled]) => [key, { enabled }])) });
    if (profile.helperEventStop) {
      const item = resources.get('/scripts/extensions/third-party/JS-Slash-Runner/manifest.json');
      if (!item || JSON.parse(item.body).version !== actual.plugins[0].version)
        throw fail('ST_FIXED_RUNTIME_INCOMPATIBLE', 'Legacy runtime extension is missing or has changed');
    }
    return { status: 'matched', descriptor: actual };
  } catch (error) {
    return { status: 'requiredRuntime', descriptor, error: { code: error.code ?? 'ST_FIXED_RUNTIME_ERROR', message: error.message, retryable: false } };
  }
}

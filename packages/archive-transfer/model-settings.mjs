import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import { parseStoredMainModel } from '../desktop-product/rph-0.2-real-host-files.mjs';
import { parseStoredModelUsage, validateStoredModelSlots } from '../desktop-product/batch1-02-model-host.mjs';
import { createModelPortsFromConfig } from '../desktop-product/rph-0.2-model-provider.mjs';
import { fields, hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { pathAt, requireThat, write } from './bundle.mjs';

const catalog = 'rph-0.2/model-providers.json';
const oldCatalog = 'model-provider.json';
const usageFile = 'rph-0.2/model-usage.json';
const scopeFile = 'rph-0.2/.model-credential-scope.json';
function parseScope(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value))
    throw hostError('MODEL_SETTINGS_DAMAGED', '模型授权记录损坏。请用安全启动保留原件后重新配置。');
  return value;
}
export function readCatalogScope(root) {
  const file = pathAt(root, scopeFile);
  try { return parseScope(JSON.parse(fs.readFileSync(file, 'utf8'))); }
  catch (error) {
    if (error.code === 'ENOENT') return undefined;
    if (error instanceof SyntaxError) throw hostError('MODEL_SETTINGS_DAMAGED', '模型授权记录损坏。请用安全启动保留原件后重新配置。');
    throw error;
  }
}
const empty = { schema: 'rph-model-providers@0.2', revision: 0, providers: {} };

export function legacyProviders(row) {
  return row.endpoint ? { [row.provider ?? 'openai-compatible']: {
    baseURL: row.endpoint, api: row.api ?? 'openai-completions',
    credentialReference: row.credentialReference ?? row.provider ?? 'openai-compatible',
    models: row.models, revision: row.revision,
    ...(row.reasoningParameter === undefined ? {} : { reasoningParameter: row.reasoningParameter }),
  } } : {};
}

// Use the real catalog normalizer with neither a data root nor a credential store.
// An unavailable key, missing selection or offline server is not file damage.
async function validateProviders(providers) {
  if (!providers || typeof providers !== 'object') throw hostError('MODEL_CONFIG_INVALID', '未找到供应商目录');
  const owner = createModelPortsFromConfig({ providers });
  await owner.dispose();
}

export async function inspectModelFiles(root, { includeUsage = false } = {}) {
  const damaged = [];
  async function inspect(name, kind, validate) {
    const file = pathAt(root, name);
    let bytes;
    try { bytes = fs.readFileSync(file); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    try { return await validate(JSON.parse(bytes)); }
    catch (error) {
      // Only data parsers run in this block. Never interpret a read/permission failure as damage.
      if (!(error instanceof SyntaxError || error instanceof TypeError) &&
          !['MODEL_SLOT_STORAGE', 'MODEL_SLOT_INPUT', 'HOST_02_INPUT', 'REAL_HOST_MODEL_STORAGE', 'MODEL_CONFIG_INVALID', 'MODEL_SETTINGS_DAMAGED',
            'MODEL_USAGE_STORAGE', 'MODEL_USAGE_INPUT'].includes(error.code)) throw error;
      damaged.push({ name, kind, bytes });
    }
  }
  const main = await inspect('rph-0.2/main-model.json', 'main-model', parseStoredMainModel);
  await inspect('rph-0.2/model-slots.json', 'model-slots', row => validateStoredModelSlots(row, main?.selection));
  await inspect(catalog, 'model-providers', row => {
    fields(row, ['schema', 'revision', 'providers'], 'MODEL_CONFIG_INVALID');
    if (row.schema !== empty.schema || !Number.isSafeInteger(row.revision) || row.revision < 0)
      throw hostError('MODEL_CONFIG_INVALID', '供应商目录版本无效');
    return validateProviders(row.providers);
  });
  // The old directory is still read by the endpoint editor, but only supplies models
  // when the new one is absent. Don't invalidate dormant, readable settings.
  if (fs.existsSync(pathAt(root, catalog))) await inspect(oldCatalog, 'model-provider', () => {});
  else await inspect(oldCatalog, 'model-provider', row => validateProviders(legacyProviders(row)));
  await inspect(scopeFile, 'model-authorization', parseScope);
  if (includeUsage) await inspect(usageFile, 'model-usage', parseStoredModelUsage);
  return damaged;
}

// This is local-only configuration, excluded from every portable archive. Keep the
// catalog name occupied during replacement: deleting it activates legacy endpoints.
export function rescueModelFiles(root, dir, damaged) {
  if (!damaged.length) return [];
  const destination = pathAt(root, catalog);
  const resetProviders = damaged.some(row => row.name === catalog || row.name === oldCatalog && !fs.existsSync(destination));
  const scope = pathAt(root, scopeFile);
  const replaceScope = resetProviders || damaged.some(row => row.name === scopeFile);
  const originals = [...damaged];
  if (resetProviders && fs.existsSync(scope) && !originals.some(row => row.name === scopeFile))
    originals.push({ name: scopeFile, kind: 'model-authorization', bytes: fs.readFileSync(scope) });
  const folder = pathAt(root, '.archive-rescue');
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const quarantined = originals.map(({ kind, bytes }) => {
    const name = '.archive-rescue/' + kind + '-' + randomUUID() + '.json';
    const backup = pathAt(root, name);
    fs.writeFileSync(backup, bytes, { flag: 'wx', mode: 0o600, flush: true });
    requireThat(fs.readFileSync(backup).equals(bytes), 'INTEGRITY');
    return name;
  });
  for (const { name, bytes } of originals) requireThat(fs.readFileSync(pathAt(root, name)).equals(bytes), 'STALE');
  if (replaceScope) {
    // Rotate before making an empty directory available. Re-adding a provider
    // with the old ID must not attach the old machine key to an unrelated URL.
    fs.mkdirSync(dirname(scope), { recursive: true });
    const staged = join(dir, 'new-scope.json');
    write(staged, randomUUID());
    fs.renameSync(staged, scope);
  }
  if (resetProviders) {
    const staged = join(dir, 'empty-catalog.json');
    write(staged, empty);
    fs.renameSync(staged, destination);
  }
  if (damaged.some(row => row.name === usageFile)) {
    const staged = join(dir, 'new-usage.json');
    write(staged, { ...parseStoredModelUsage(undefined), historyIncomplete: true });
    fs.renameSync(staged, pathAt(root, usageFile));
  }
  for (const { name } of damaged) {
    if (![catalog, scopeFile, usageFile].includes(name)) fs.unlinkSync(pathAt(root, name));
  }
  return quarantined;
}

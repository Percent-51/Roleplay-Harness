import * as fs from 'node:fs/promises';
import { join, isAbsolute, relative, sep } from 'node:path';
import { createAtomicJsonFile, fields, hostError, required } from './batch1-02-host-support.mjs';
import { importOriginalCardJson, importOriginalCardPng } from './rph-0.2-card-codec.mjs';
import { validModelSelection } from './normal-model-application-wire.mjs';
import { absoluteRoot, checkedPath, badPath } from './checked-product-path.mjs';
export { absoluteRoot, checkedPath };

export function leaf(value) {
  required(value, 'workId');
  if (/[\\/:\x00-\x1f]/.test(value) || value === '.' || value === '..' || /[. ]$/.test(value)) throw badPath();
  return value;
}
export async function readBoundFile(root, name) {
  return withBoundFile(root, name, handle => handle.readFile());
}
export async function withBoundFile(root, name, read) {
  root = await checkedPath(root); const path = join(root, leaf(name));
  const rel = relative(root, path);
  if (!rel || rel.startsWith('..' + sep) || isAbsolute(rel)) throw badPath();
  await checkedPath(path); const handle = await fs.open(path, 'r');
  try { if (!(await handle.stat()).isFile()) throw badPath(); return await read(handle); }
  finally { await handle.close(); }
}

export function createDiskOriginalReader({ stCharactersRoot, stPresets } = {}) {
  if (stCharactersRoot !== undefined) absoluteRoot(stCharactersRoot);
  const presetNames = Object.freeze({ ...(stPresets?.files ?? {}) });
  return async ({ runtimeId, workId }) => {
    if (runtimeId !== 'sillytavern' || !stCharactersRoot) throw hostError('REAL_HOST_SOURCE_MISSING', 'ST 原卡目录未供应');
    const name = leaf(workId);
    if (!/\.(png|json)$/i.test(name)) throw badPath(); // ST's native work ID is the avatar filename, not an arbitrary path.
    const bytes = await readBoundFile(stCharactersRoot, name), isPng = /\.png$/i.test(name);
    const card = isPng ? importOriginalCardPng(bytes) : importOriginalCardJson(bytes);
    const preset = Object.hasOwn(presetNames, workId)
      ? importOriginalCardJson(await readBoundFile(stPresets.root, presetNames[workId])) : undefined;
    return { card, ...(isPng ? { pngBytes: bytes } : {}), ...(preset === undefined ? {} : { preset }) };
  };
}

export function parseStoredMainModel(row) {
  if (row === undefined) return { schema: 'rph-main-model@0.2', revision: 0 };
  fields(row, ['schema', 'revision', 'selection']);
  if (row.schema !== 'rph-main-model@0.2' || !Number.isSafeInteger(row.revision) || row.revision < 0
    || !validModelSelection(row.selection)) throw hostError('REAL_HOST_MODEL_STORAGE', '主模型配置文件无效，保留原文件');
  return row;
}

/** Separate 0.2 saved configuration. Applying to a running native instance is never implemented here. */
export function createFileModelDefault({ file, assertAccess, assertModelSelection, applyDefault } = {}) {
  absoluteRoot(file); const storage = createAtomicJsonFile({ file });
  const view = row => ({ ...(row.selection ? { selection: row.selection } : {}), revision: row.revision,
    default: { state: row.selection ? 'saved' : 'unread', ...(row.selection ? { selection: row.selection } : {}), revision: row.revision },
    native: { state: 'pending-application' }, lifecycle: 'active', canApply: false });
  return Object.freeze({
    async readMain() { assertAccess(); return parseStoredMainModel(await storage.read()).selection; },
    async readDefault() { assertAccess(); return { ok: true, value: view(parseStoredMainModel(await storage.read())) }; },
    async saveDefault(input) {
      assertAccess(); fields(input, ['selection', 'expectedRevision']);
      if (!validModelSelection(input.selection) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
        throw hostError('MODEL_DEFAULT_INPUT', '请提供完整选择与原配置版本');
      if (await assertModelSelection(input.selection) !== true) throw hostError('AGENT_MODEL_REJECTED', '模型未获原配置目录授权');
      return storage.change(current => {
        assertAccess(); const row = parseStoredMainModel(current);
        if (row.revision !== input.expectedRevision) throw hostError('MODEL_DEFAULT_STALE', '主模型配置已变更，原覆盖保留');
        const value = { schema: row.schema, revision: row.revision + 1, selection: structuredClone(input.selection) };
        return { value, result: { ok: true, value: view(value) } };
      });
    },
    async applyDefault(input) {
      assertAccess();
      if (typeof applyDefault !== 'function') throw hostError('MODEL_DEFAULT_STOPPED_REQUIRED', '应用默认必须交原 stopped-only owner');
      return applyDefault(input);
    },
  });
}

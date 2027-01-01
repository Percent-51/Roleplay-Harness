import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createEngineConfigService } from '../desktop-product/rph-0.2-engine-config-service.mjs';
import { readLibraryGroups, readLibraryRemovals } from '../desktop-product/rph-0.2-library-management.mjs';
import { readPluginPackage } from '../local-plugins/manifest.mjs';
import { cloneDb, inventory, json, pack, pathAt, requireThat, sqlite, unpack, write } from './bundle.mjs';
import { prepareNativeLibrary, saveTime } from './native-library.mjs';
import { legacyStageParts } from './stage-files.mjs';
import { inspectModelFiles, rescueModelFiles } from './model-settings.mjs';
import { describeStLibrary, incomingBindings } from './st-library.mjs';
import { offline, commit } from './transaction.mjs';

export { clearStageObjects } from './stage-objects.mjs';
export { rollbackSnapshot } from './transaction.mjs';
import * as living from './living-world.mjs';
import * as native from './native-session.mjs';

function adapter({ runtimeId = 'cooperative-rp-runtime' }) {
  if (runtimeId === 'cooperative-rp-runtime') return living;
  requireThat(runtimeId === 'sillytavern' || runtimeId === 'agent-tavern', 'RUNTIME');
  return native;
}
export async function exportSession(options) { return adapter(options).exportSession(options); }
export async function preflightSession(options) { return adapter(options).preflightSession(options); }
export async function importSession(options) { return adapter(options).importSession(options); }

// Cross-device recovery never carries the source machine's blanket card trust.
const engine = 'rph-0.2/engine-config.json';
function portableEngine(file, dir) {
  const config = json(file);
  const local = ['trustCardUi', 'panelGeneration', 'autoSend'];
  if (!Object.hasOwn(config, 'consentRoot') && !local.some(name => config.stCompat?.[name] === true)) return file;
  delete config.consentRoot;
  for (const name of local) if (config.stCompat?.[name] === true) config.stCompat[name] = false;
  const clean = join(dir, 'portable-engine.json');
  write(clean, config);
  return clean;
}

const libraryIndexes = new Map([
  ['rph-0.2/library-removals.json', [readLibraryRemovals, 'LIBRARY_REMOVALS']],
  ['rph-0.2/library-groups.json', [readLibraryGroups, 'LIBRARY_GROUPS']],
]);

// Check only the incoming state. A damaged local index is still a valid before-image for undo.
function checkLibraryIndexes(parts) {
  for (const [name, file] of parts) {
    const index = libraryIndexes.get(name.toLowerCase());
    if (!index) continue;
    const [read, code] = index;
    const text = fs.readFileSync(file, 'utf8');
    try { read(JSON.parse(text)); }
    catch { requireThat(false, code); }
  }
}

export function backupLibrary(options) {
  return offline(options, (root, dir) => {
    const parts = new Map(), names = inventory(root);
    const legacy = legacyStageParts(root, dir, names);
    for (const name of names) {
      if (legacy.get(name) === null) continue;
      const source = legacy.get(name) ?? pathAt(root, name);
      if (sqlite(name)) {
        const target = join(dir, `db-${parts.size}`);
        cloneDb(source, target);
        parts.set(name, target);
      } else parts.set(name, name === engine ? portableEngine(source, dir) : source);
    }
    checkLibraryIndexes(parts);
    const { saves, ...scope } = prepareNativeLibrary(parts, dir, { source: root, workspaceId: options.workspaceId });
    return pack(root, options.file, { kind: 'library', ...scope }, parts, files => {
      // For SQLite the packed part is a fresh VACUUM copy, not the original save.
      for (const entry of files) if (saves.has(entry.name)) {
        entry.updatedAt = fs.statSync(pathAt(root, entry.name)).mtime.toISOString();
        saveTime(entry.name, entry.updatedAt);
      }
      const st = describeStLibrary(root, parts, files);
      return st.length ? { st } : {};
    });
  });
}
export function restoreLibrary(options) {
  return offline(options, (root, dir) => {
    requireThat(options.confirm === true, 'CONFIRM');
    const { info, parts } = unpack(root, options.file, dir, 'library');
    checkLibraryIndexes(parts);
    const current = inventory(root);
    const { retainedSt, saves } = prepareNativeLibrary(parts, dir, { destination: root, current, info, workspaceId: options.workspaceId });
    const modified = new Map();
    for (const { name, updatedAt } of info.files) if (updatedAt !== undefined) {
      requireThat(saves.has(name), 'WORK');
      modified.set(name, saveTime(name, updatedAt));
    }
    requireThat(!modified.size || modified.size === saves.size);
    const st = describeStLibrary(root, parts, info.files, info.st ?? [], dir);
    if (parts.has(engine)) parts.set(engine, portableEngine(parts.get(engine), dir));
    const alias = new Set([...parts.keys()].map(k => k.normalize('NFC').toLowerCase()));
    for (const old of current) if (!parts.has(old)) {
      requireThat(!alias.has(old.normalize('NFC').toLowerCase()), 'PATH');
      if (!retainedSt.has(old)) parts.set(old, null);
    }
    const snapshotId = commit(root, dir, parts, options.fault, incomingBindings(st, parts), options.onPublication, { retainedSt, modified });
    return { files: info.files.length, snapshotId, ...(retainedSt.size && { retainedUnreadableSt: retainedSt.size }) };
  });
}

const flag = '.archive-safe-mode';
function stageUiRepairs(root, dir, reasons, workspaceId = 'desktop02') {
  requireThat(typeof workspaceId === 'string' && workspaceId.trim(), 'WORKSPACE');
  const updates = new Map();
  function repair(name, reason, valid, value) {
    const file = pathAt(root, name);
    let current;
    try { current = json(file); }
    catch (error) {
      if (error.code === 'ENOENT') return;
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (valid(current)) return;
    const replacement = join(dir, reason + '.json');
    write(replacement, value);
    updates.set(name, replacement);
    reasons.push(reason);
  }
  // AT and legacy LW allow suggestions when the preference is absent.
  repair('rph-0.2/ui-prefs.json', 'ui-prefs', prefs => prefs && typeof prefs === 'object' && !Array.isArray(prefs) &&
    (!Object.hasOwn(prefs, 'showActionChoices') || typeof prefs.showActionChoices === 'boolean'), { showActionChoices: false });
  const workspace = Buffer.from(workspaceId).toString('hex');
  repair(`rph-0.2/desktop-recent/${workspace}.json`, 'desktop-recent', Array.isArray, []);
  return updates;
}
const pluginState = 'plugins/.market-state.json';
function readPluginState(root) {
  const file = pathAt(root, pluginState);
  if (!fs.existsSync(file)) return [];
  let state;
  try { state = json(file); }
  catch (error) {
    if (error instanceof SyntaxError) requireThat(false, 'PLUGIN_STATE');
    throw error;
  }
  requireThat(state?.version === 1 && state.plugins && typeof state.plugins === 'object' && !Array.isArray(state.plugins), 'PLUGIN_STATE');
  const entries = Object.entries(state.plugins);
  requireThat(entries.every(([id, row]) => id && typeof row?.enabled === 'boolean'), 'PLUGIN_STATE');
  return entries;
}
async function checkPlugins(root) {
  for (const [id, row] of readPluginState(root)) {
    requireThat(!id.includes('/'), 'PLUGIN');
    if (!row.enabled) continue;
    const dir = pathAt(root, 'plugins/' + id);
    const { manifest } = await readPluginPackage(dir);
    requireThat(manifest.id === id, 'PLUGIN');
  }
}
export function prepareSafeMode(options) {
  return offline(options, async (root, dir) => {
    const marker = pathAt(root, flag), reasons = [], quarantined = [];
    if (fs.existsSync(marker)) reasons.push('marked');
    if (options.force === true) reasons.push('manual');
    if (options.pluginFailure === true) reasons.push('plugin-startup');
    let damagedState = false;
    try { await checkPlugins(root); } catch (error) {
      damagedState = error.code === 'TRANSFER_PLUGIN_STATE';
      reasons.push('plugin-invalid');
    }
    const file = pathAt(root, engine);
    if (fs.existsSync(file)) {
      try { await createEngineConfigService({ dataRoot: root }).readStCompat(); }
      catch (error) {
        if (!(error instanceof SyntaxError) && !error.code?.startsWith('ENGINE_')) throw error;
        reasons.push('engine-config');
      }
    }
    const updates = options.force === true ? stageUiRepairs(root, dir, reasons, options.workspaceId) : null;
    const modelFiles = options.force === true ? await inspectModelFiles(root, { includeUsage: true }) : [];
    reasons.push(...modelFiles.map(row => row.kind));
    const safeMode = reasons.length > 0;
    if (safeMode && !fs.existsSync(marker)) write(marker, { reasons });
    function isolate(source, kind) {
      const name = `.archive-rescue/${kind}-${randomUUID()}.json`;
      fs.mkdirSync(pathAt(root, '.archive-rescue'), { recursive: true });
      fs.renameSync(source, pathAt(root, name));
      quarantined.push(name);
    }
    if (options.force === true && options.quarantineDamagedCredentials) {
      const rescued = await options.quarantineDamagedCredentials(root);
      if (rescued) { reasons.push('local-credentials'); quarantined.push(rescued); }
    }
    quarantined.push(...rescueModelFiles(root, dir, modelFiles));
    if (reasons.includes('engine-config')) isolate(file, 'config');
    // A missing or broken package does not invalidate the approvals for healthy plugins.
    if (options.force === true && damagedState) isolate(pathAt(root, pluginState), 'plugins');
    if (updates?.size) {
      const id = commit(root, dir, updates, options.fault);
      for (let i = 0; i < updates.size; i++) quarantined.push(`.archive-rescue/${id}/${i}`);
    }
    return { safeMode, reasons, quarantined, bootstrapOptions: safeMode ? { pluginsEnabled: false } : {} };
  });
}
export function clearSafeMode(options) {
  return offline(options, root => {
    requireThat(options.confirm === true, 'CONFIRM');
    const marker = pathAt(root, flag);
    if (fs.existsSync(marker)) {
      readPluginState(root);
      fs.unlinkSync(marker);
    }
    return { cleared: true };
  });
}

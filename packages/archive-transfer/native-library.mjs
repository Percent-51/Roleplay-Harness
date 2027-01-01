import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { importAgentTavernCard } from '../agent-tavern-runtime/card-carrier.mjs';
import { validateStChat } from '../compatibility/portable-st-native.mjs';
import { readStSessionEnvelope } from '../desktop-product/st-session-envelope.mjs';
import { personaSlotName, readPersonaSlot } from '../desktop-product/player-personas.mjs';
import { checkLivingRestores } from './living-restores.mjs';
import { checkStoryLibraries } from './lwn-library.mjs';
import { join } from 'node:path';
import { nativeIndex, restoreDirectories, agentSaveName, hasAgentRegistrationShape } from '../desktop-product/rph-0.2-native-save-layout.mjs';
import { digest, json, pathAt, readNativeIndex, requireThat, withDb, write } from './bundle.mjs';

function asArchivePath(read) {
  try { return read(); }
  catch (error) {
    if (['PORTABLE_SAVE_PATH', 'REAL_HOST_PATH', 'HOST_02_INPUT'].includes(error.code)) requireThat(false, 'PATH');
    throw error;
  }
}

// The AT library enumerates directories, not work.json files. An empty directory
// would otherwise disappear from the archive without failing the backup.
function checkCardInventory(parts, source) {
  const base = 'native/agent-tavern-cards';
  if (source) {
    const dir = pathAt(source, base);
    if (existsSync(dir)) for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (item.isDirectory()) requireThat(parts.has(base + '/' + item.name + '/work.json'), 'WORK');
    }
  }
  for (const name of parts.keys()) {
    if (!name.startsWith(base + '/')) continue;
    const id = name.split('/')[2];
    requireThat(parts.has(base + '/' + id + '/work.json'), 'WORK');
  }
}

function checkCardRecord(record, workId) {
  requireThat(hasAgentRegistrationShape(record, workId), 'WORK');
  const card = importAgentTavernCard(record.card);
  requireThat(card.ok && card.pack.id === workId, 'WORK');
}

// The current work record selects the directory. A ZIP adoption without its index
// is not an empty work and must not be repaired using a same-name destination.
function agentDirectories(rows) {
  const byId = new Map();
  for (const row of rows) if (row.runtimeId === 'agent-tavern') {
    requireThat(!byId.has(row.workId), 'WORK');
    byId.set(row.workId, row.directory);
  }
  return byId;
}
function agentArchiveFolder(value, workId, directories) {
  const folder = asArchivePath(() => agentSaveName(value, workId));
  if (folder.startsWith('native-restores/')) {
    requireThat(directories().get(workId) === folder, 'WORK');
  }
  return folder;
}
// A lost ZIP index must not let a different snapshot replace the last remaining
// pointer to a restored game. Do not require unrelated broken cards to open.
function checkLocalRestoreLinks(root, works) {
  const dir = 'native/agent-tavern-cards', shelf = pathAt(root, dir);
  if (!existsSync(shelf)) return;
  const known = agentDirectories(works);
  for (const item of readdirSync(shelf, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const file = pathAt(root, dir + '/' + item.name + '/work.json');
    if (!existsSync(file)) continue;
    let record;
    try { record = json(file); }
    catch (error) { if (error instanceof SyntaxError) continue; throw error; }
    if (record?.saveDirectory == null) continue;
    const folder = asArchivePath(() => agentSaveName(record.saveDirectory, item.name));
    if (folder.startsWith('native-restores/')) requireThat(known.get(item.name) === folder, 'REGISTRY');
  }
}

export function localAgentDirectories(root) {
  const index = pathAt(root, nativeIndex);
  return existsSync(index) ? agentDirectories(readNativeIndex(index).works) : new Map();
}
export function localAgentFolder(root, value, workId) {
  return agentArchiveFolder(value, workId, () => localAgentDirectories(root));
}

export function readAgentHeader(file, sqlite) {
  if (!sqlite) return json(file);
  return withDb(file, db => JSON.parse(db.prepare('SELECT body FROM head WHERE id=1').get().body));
}
function checkAgentSessions(parts, row, names, claim, saves) {
  const { workId, directory, knowledgePath, sessions } = row;
  requireThat(row.work?.id === workId && parts.has(knowledgePath), 'WORK');
  const current = new Map();
  for (const path of names) {
    if (path === knowledgePath) continue;
    const filename = path.slice(directory.length + 1);
    const match = /^([a-zA-Z0-9][a-zA-Z0-9_-]{0,95})\.(json|at\.sqlite)$/.exec(filename);
    requireThat(match && !current.has(match[1]), 'PATH');
    const file = parts.get(path);
    const header = readAgentHeader(file, match[2] !== 'json');
    claim(header.workspaceId);
    requireThat(header.sessionId === match[1] && header.packId === workId, 'WORK');
    saves.add(path);
    current.set(header.sessionId, header);
  }
  // More branches can have been created since the ZIP was imported.
  for (const { scope } of sessions) {
    const saved = current.get(scope?.sessionId);
    requireThat(saved && scope.runtimeId === row.runtimeId && scope.workId === workId &&
      scope.branchId === saved.branchId && scope.workspaceId === saved.workspaceId, 'WORK');
  }
}

function checkStFiles(parts, row, names, saves) {
  const user = row.dataRoot + '/default-user/';
  const chats = new Set(row.sessions.map(({ scope }) => {
    requireThat(scope?.runtimeId === row.runtimeId && scope.workId === row.workId &&
      scope.branchId === scope.sessionId, 'WORK');
    return user + 'chats/' + row.workId.replace('.png', '') + '/' + scope.sessionId + '.jsonl';
  }));
  requireThat(chats.size && parts.has(user + 'characters/' + row.workId), 'WORK');
  for (const chat of chats) requireThat(parts.has(chat), 'WORK');
  const prefix = user + 'chats/' + row.workId.replace('.png', '') + '/';
  const children = [];
  for (const path of names) {
    if (chats.has(path)) { saves.add(path); continue; }
    if (path.startsWith(prefix) && /^[^/]+\.jsonl$/.test(path.slice(prefix.length))) {
      children.push(path);
      saves.add(path);
      continue;
    }
    const name = path.slice(user.length);
    requireThat(path.startsWith(user) && (name === 'settings.json' ||
      /^(?:OpenAI Settings|worlds)\/[^/]+\.json$/.test(name) ||
      /^(?:user\/(?:images|files)|backgrounds|characters|User(?:%20| )Avatars|assets)\//.test(name)), 'PATH');
  }
  if (!children.length) return;
  // ST's native fork writer stores both references. Never accept an arbitrary
  // extra JSONL as a branch just because it is in the character's directory.
  const edges = new Map();
  for (const path of [...chats, ...children]) {
    const sessionId = path.slice(prefix.length, -6), workId = row.workId;
    const jsonl = readFileSync(parts.get(path), 'utf8');
    const records = jsonl.split(/\r?\n/).filter(Boolean).map(JSON.parse);
    validateStChat({ runtimeId: row.runtimeId, sessionId, workId, jsonl, records });
    const branches = new Set();
    for (const record of records) {
      const names = record.extra?.branches;
      if (Array.isArray(names)) for (const name of names) branches.add(name);
    }
    edges.set(path, { sessionId, parent: records[0].chat_metadata?.main_chat, branches });
  }
  for (let child of children) {
    const seen = new Set();
    while (!chats.has(child)) {
      requireThat(!seen.has(child), 'TREE');
      seen.add(child);
      const { parent, sessionId } = edges.get(child);
      requireThat(typeof parent === 'string' && parent, 'TREE');
      child = prefix + parent + '.jsonl';
      requireThat(edges.get(child)?.branches.has(sessionId), 'TREE');
    }
    for (const path of seen) chats.add(path);
  }
}

export function unoccupied(root) {
  if (!existsSync(root)) return true;
  // Rollback removes installed files, not the empty parent directories.
  return readdirSync(root, { withFileTypes: true }).every(entry =>
    entry.isDirectory() && unoccupied(join(root, entry.name)));
}

const personaFolder = 'rph-0.2/player-personas/';
const personaSlot = /^rph-0\.2\/player-personas\/([0-9a-f]+)\.[01]\.json$/;

function personaWorkspace(hex, claim) {
  const workspace = Buffer.from(hex, 'hex').toString();
  requireThat(Buffer.from(workspace).toString('hex') === hex, 'WORKSPACE');
  claim(workspace);
}

function checkPersonas(parts, claim, exporting) {
  const settings = parts.get('rph-0.2/ui-prefs.json');
  const prefs = settings && json(settings);
  const ref = prefs?.personaDirectory;
  let selected;
  if (ref !== undefined) {
    try {
      selected = personaFolder + personaSlotName(ref);
      requireThat(parts.has(selected), 'PERSONAS');
      readPersonaSlot(prefs, json(parts.get(selected)));
    } catch { requireThat(false, 'PERSONAS'); }
    personaWorkspace(ref.workspace, claim);
  }
  // Keep the full inventory for rollback. Only the export, never the source
  // directory, drops unpublished writes and the slot with superseded profiles.
  for (const name of parts.keys()) {
    if (!name.toLowerCase().startsWith(personaFolder) || name === selected) continue;
    requireThat(exporting && personaSlot.test(name), 'PERSONAS');
    parts.delete(name);
  }
}

const stSave = /^native\/st-shell-sessions\/[^/]+\.json$/;
const atSave = /^native\/(?:agent-tavern\/[^/]+|agent-tavern-cards\/[^/]+\/saves)\/([^/]+)\.(json|at\.sqlite)$/;

// Only the file already named by a save may carry its modification time.
// Never let archive metadata choose a timestamp for a PNG, definition or index.
export function isSaveFile(name) {
  return stSave.test(name) || atSave.test(name) ||
    /^native-restores\/agent\/[^/]+\/[^/]+\/[^/]+\.(?:json|at\.sqlite)$/.test(name) ||
    /^native-restores\/st\/[^/]+\/default-user\/chats\/[^/]+\/[^/]+\.jsonl$/.test(name);
}

export function saveTime(name, value) {
  requireThat(isSaveFile(name), 'PATH');
  requireThat(typeof value === 'string' && value.length === 24);
  const date = new Date(value);
  requireThat(date.getTime() >= 0 && date.toISOString() === value);
  return date;
}

function checkWorkspace(name, file, claim, replacing) {
  if (stSave.test(name)) {
    const bytes = readFileSync(file);
    let saved;
    try { saved = JSON.parse(bytes.toString('utf8')); }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      requireThat(replacing, 'ST_SESSION');
      // Unreadable is not a workspace claim. Protect the exact local bytes in place.
      requireThat(!replacing.parts.has(name), 'ST_COLLISION');
      replacing.retainedSt.set(name, digest(bytes));
      return;
    }
    // Older loose JSON files are preserved, never treated as typed sessions.
    if (saved?.scope !== undefined || saved?.nativeSave !== undefined || saved?.format === 'portable-game-session/v1') {
      claim(saved.scope?.workspaceId);
      if (replacing) return; // Old content may be damaged; only its owner is relevant here.
      requireThat(name === 'native/st-shell-sessions/' + saved.scope.sessionId + '.json', 'WORK');
      readStSessionEnvelope(saved);
      return true;
    }
  } else if (atSave.test(name)) {
    const saved = readAgentHeader(file, name.endsWith('.at.sqlite'));
    if (saved?.packId !== undefined || saved?.workspaceId !== undefined) claim(saved.workspaceId);
    return saved?.packId !== undefined && saved.sessionId === atSave.exec(name)[1];
  } else if (replacing && /^native\/lwn(?:-preview)?\/sessions\.sqlite$/.test(name)) {
    withDb(file, db => {
      for (const row of db.prepare('SELECT DISTINCT workspaceId FROM sessions').iterate()) claim(row.workspaceId);
    });
  } else if (name === 'rph-0.2/session-management.json') {
    const { deletions = [] } = json(file);
    requireThat(Array.isArray(deletions) && !deletions.length, 'PENDING');
  }
}

// Check the complete incoming set in isolation, before comparing local files or
// opening any game. Only staged metadata can be rewritten; never edit the source.
export function prepareNativeLibrary(parts, dir, { source, destination, current, info, workspaceId }) {
  checkCardInventory(parts, source);
  function claim(id) {
    requireThat(typeof id === 'string' && id.trim() && (workspaceId === undefined || id === workspaceId), 'WORKSPACE');
    workspaceId = id;
  }
  if (workspaceId !== undefined) claim(workspaceId);
  if (info?.workspaceId !== undefined) claim(info.workspaceId);
  checkPersonas(parts, claim, Boolean(source));
  checkStoryLibraries(parts, claim);
  const { index: registry, works = [] } = parts.has(nativeIndex) ? readNativeIndex(parts.get(nativeIndex)) : {};
  for (const row of registry?.restoreStatuses ?? []) if (row.scope) claim(row.scope.workspaceId);
  const directories = agentDirectories(works);
  const nativeRestores = { version: 1, works: works.length };
  if (info?.nativeRestores !== undefined) requireThat(info.nativeRestores?.version === 1 &&
    info.nativeRestores.works === nativeRestores.works, 'WORK');
  const roots = restoreDirectories(works), byRoot = new Map(roots.map(root => [root, []]));
  requireThat(byRoot.size === roots.length, 'WORK');
  const retainedSt = new Map();
  if (destination) {
    // The restore replaces the whole library, including sessions absent from the incoming package.
    for (const name of current) {
      const slot = personaSlot.exec(name);
      if (slot) personaWorkspace(slot[1], claim);
      if (name.startsWith('native/') || name === 'rph-0.2/session-management.json')
        checkWorkspace(name, pathAt(destination, name), claim, { parts, retainedSt });
    }
    const file = pathAt(destination, nativeIndex);
    const { index: existing, works: previous = [] } = existsSync(file) ? readNativeIndex(file) : {};
    for (const row of existing?.restoreStatuses ?? []) if (row.scope) claim(row.scope.workspaceId);
    checkLocalRestoreLinks(destination, previous);
    // Earlier backups never listed this domain: absence is not permission to
    // delete the target's only copies of imported works.
    requireThat(!previous.length || info.nativeRestores !== undefined, 'WORK');
    for (const row of previous) for (const { scope } of row.sessions) claim(scope?.workspaceId);
    const old = new Set(restoreDirectories(previous));
    for (const root of roots) requireThat(old.has(root) || unoccupied(pathAt(destination, root)), 'CONFLICT');
  }
  let sequence = 0;
  function replace(name, record) {
    const file = join(dir, 'registered-' + sequence++);
    write(file, record);
    parts.set(name, file);
  }
  if (registry && JSON.stringify(works) !== JSON.stringify(registry.works)) replace(nativeIndex, { ...registry, works });
  const agents = new Map(), saves = new Set();
  for (const [name, file] of parts) {
    if (checkWorkspace(name, file, claim)) saves.add(name);
    if (name.startsWith('native-restores/') && name !== nativeIndex) {
      const keys = name.split('/');
      const root = keys.slice(0, keys[1] === 'st' ? 3 : 4).join('/');
      requireThat(byRoot.has(root), 'PATH');
      byRoot.get(root).push(name);
    }
    const card = /^native\/agent-tavern-cards\/([^/]+)\/work\.json$/.exec(name);
    if (!card) continue;
    const record = json(file);
    checkCardRecord(record, card[1]);
    if (record.saveDirectory == null) continue;
    const folder = agentArchiveFolder(record.saveDirectory, card[1], () => directories);
    agents.set(card[1], folder);
    if (folder !== record.saveDirectory) replace(name, { ...record, saveDirectory: folder });
  }
  for (const row of works) {
    for (const { scope } of row.sessions) claim(scope?.workspaceId);
    if (row.runtimeId === 'agent-tavern') {
      requireThat(agents.get(row.workId) === row.directory, 'WORK');
      checkAgentSessions(parts, row, byRoot.get(row.directory), claim, saves);
    } else if (row.runtimeId === 'sillytavern') checkStFiles(parts, row, byRoot.get(row.dataRoot), saves);
    else checkLivingRestores(parts, row, byRoot);
  }
  return { nativeRestores, workspaceId, saves, ...(destination && { retainedSt }) };
}

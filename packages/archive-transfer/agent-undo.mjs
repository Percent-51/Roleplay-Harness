import * as fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fileGeneration } from '../agent-tavern-runtime/file-generation.mjs';
import { identifier } from '../agent-tavern-runtime/protocol.mjs';
import { sessionIdFromName } from '../agent-tavern-runtime/session-files.mjs';
import { pathAt, requireThat } from './bundle.mjs';
import { localAgentDirectories, readAgentHeader } from './native-library.mjs';

const registration = /^native\/agent-tavern-cards\/([^/]+)\/work\.json$/;
const save = /^(?:native\/agent-tavern\/([^/]+)|native\/agent-tavern-cards\/([^/]+)\/saves|native-restores\/agent\/[^/]+\/([^/]+))\/([^/]+)$/;

// A branch can be added without altering its parent. A changed registration can
// also strand an independent new save in any of the three supported layouts.
function dependencies(rows, session) {
  const works = new Map();
  function work(id) {
    if (!works.has(id)) works.set(id, { all: false, sessions: new Set() });
    return works.get(id);
  }
  for (const { name } of rows) {
    const card = registration.exec(name);
    if (card) work(card[1]).all = true;
    const match = save.exec(name), sid = match && sessionIdFromName(match[4]);
    if (sid) work(match[1] ?? match[2] ?? match[3]).sessions.add(sid);
  }
  if (session?.runtimeId === 'agent-tavern') {
    const { sessions } = work(identifier(session.workId));
    for (const id of session.sessionIds) sessions.add(identifier(id));
  }
  return works;
}

export function captureAgentUndo(root, rows, session) {
  const works = dependencies(rows, session);
  if (!works.size) return;
  const registry = localAgentDirectories(root), state = [];
  for (const [id, { all, sessions }] of works) {
    const card = 'native/agent-tavern-cards/' + id;
    const file = pathAt(root, card + '/work.json');
    const generation = !all && fs.existsSync(file) ? fileGeneration(fs, file) : null;
    const restored = registry.get(id) ?? null;
    const members = [];
    for (const folder of [card + '/saves', 'native/agent-tavern/' + id, restored]) {
      if (!folder) continue;
      const directory = pathAt(root, folder);
      if (!fs.existsSync(directory)) continue;
      for (const filename of fs.readdirSync(directory).sort()) {
        const sid = sessionIdFromName(filename);
        if (!sid) continue;
        const name = folder + '/' + filename, source = pathAt(root, name);
        const sqlite = filename.endsWith('.at.sqlite');
        if (sqlite) for (const suffix of ['-wal', '-shm', '-journal']) pathAt(root, name + suffix);
        const header = readAgentHeader(source, sqlite);
        // Older whole-library archives can contain unregistered named folders.
        // Preserve those bytes on restore; they cannot prove a later undo safe.
        if (header?.sessionId !== sid || header.packId !== id || !header.workspaceId || !header.branchId) {
          members.push([name, null]);
          continue;
        }
        const parent = header.parent?.sessionId ?? header.parentSessionId ?? null;
        if (all || sessions.has(sid) || sessions.has(parent)) {
          members.push([name, header.workspaceId, header.branchId, parent, header.packVersion, header.revision]);
        }
      }
    }
    state.push({ id, generation, restored, members });
  }
  return state;
}

export function assertAgentUndo(root, rows, session, saved) {
  let current;
  try { current = captureAgentUndo(root, rows, session); }
  catch (error) {
    if (error.syscall) throw error;
    requireThat(false, 'STALE');
  }
  requireThat(isDeepStrictEqual(saved, current) &&
    !current?.some(row => row.members.some(([, workspace]) => !workspace)), 'STALE');
}

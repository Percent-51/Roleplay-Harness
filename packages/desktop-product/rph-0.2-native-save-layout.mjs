import { posix, win32 } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hostError } from './batch1-02-host-support.mjs';
import { leaf } from './rph-0.2-real-host-files.mjs';

const invalid = () => hostError('PORTABLE_SAVE_PATH', '存档登记与本机数据目录不匹配，请核对搬迁的资料库');
function parts(value) {
  if (typeof value !== 'string' || !value || value.split(/[\\/]/).some(p => p === '..' || p === '.')) throw invalid();
  return value.split(/[\\/]/);
}

// An older installation can be on either platform. Never open or stat the old root.
function owned(value, expected) {
  const actual = parts(value);
  if (!posix.isAbsolute(value) && !win32.isAbsolute(value) && actual.length !== expected.length) throw invalid();
  const tail = actual.slice(-expected.length);
  if (tail.length !== expected.length || !tail.every((part, i) => part === expected[i])) throw invalid();
  return expected.join('/');
}
function restoreId(id) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) throw invalid();
  return id;
}
export function agentSaveName(value, workId) {
  const path = parts(value);
  return owned(value, path.at(-2) === 'agent-tavern' ? ['native', 'agent-tavern', leaf(workId)]
    : ['native-restores', 'agent', restoreId(path.at(-2)), leaf(workId)]);
}

// Same envelope at cold start and on both sides of the offline archive. The
// engine remains responsible for validating the actual card and its pack.
export function hasAgentRegistrationShape(record, workId) {
  const media = row => typeof row?.base64 === 'string';
  return record?.format === 'agent-tavern-card-library/v1' && record.runtimeId === 'agent-tavern' &&
    record.workId === workId && Array.isArray(record.assets) && record.assets.every(media) &&
    (record.cover == null || media(record.cover)) && (record.openingSourceHistory == null ||
      Array.isArray(record.openingSourceHistory) && record.openingSourceHistory.every(row => row != null));
}

export const nativeIndex = 'native-restores/registry.json';

export function registryError() {
  return hostError('RESTORE_REGISTRY_INVALID', '无法核实导入作品的恢复登记，请保留原资料并使用安全启动');
}

// Only the registration envelope belongs here. The online owner binds a workspace;
// an offline archive must instead reconcile that workspace with the staged files.
export function nativeRestoreRows(index, { map, scoped = true } = {}) {
  if (!Array.isArray(index?.works) || (index.restoreStatuses !== undefined &&
    (!Array.isArray(index.restoreStatuses) || index.restoreStatuses.some(row =>
      typeof row?.id !== 'string' || !row.id || typeof row.workId !== 'string' || !row.workId ||
      row.runtimeId !== 'sillytavern' || !['pending', 'failed', 'ready'].includes(row.state))))) throw registryError();
  const roots = new Set(), owners = new Set();
  return index.works.map(row => {
    if (typeof row?.workId !== 'string' || !row.workId || !Array.isArray(row.sessions) ||
      row.sessions.some(session => !session || typeof session !== 'object')) throw registryError();
    const local = mapNativeRestore(row, map);
    if (scoped) {
      if (row.runtimeId !== 'sillytavern') {
        const key = row.runtimeId + ':' + row.workId;
        if (owners.has(key) || row.work?.id !== row.workId) throw registryError();
        owners.add(key);
      }
      for (const { scope } of row.sessions) {
        if (!scope || Object.keys(scope).length !== 5 ||
          ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].some(key =>
            typeof scope[key] !== 'string' || !scope[key].trim())) throw registryError();
      }
    }
    for (const name of restoreDirectories([local])) {
      if (roots.has(name)) throw registryError();
      roots.add(name);
    }
    return local;
  });
}

export function restoreDirectories(works) {
  return works.flatMap(row => row.runtimeId === 'cooperative-rp-runtime'
    ? row.sessions.map(session => session.nativeRoot) : [row.runtimeId === 'agent-tavern' ? row.directory : row.dataRoot]);
}

// Sessions in the adoption record are the originals named by the ZIP. A later
// creation need not appear there. Only an authorized deletion or replacement can
// retire a recorded reference; a missing file isn't evidence of deletion.
export function retireAgentReferences(index, folder, retired) {
  if (!Array.isArray(index?.works)) throw invalid();
  let found = false;
  const works = index.works.map(row => {
    if (row.runtimeId !== 'agent-tavern' || mapNativeRestore(row).directory !== folder) return row;
    if (found) throw invalid();
    found = true;
    const sessions = row.sessions.filter(({ scope }) => {
      const removed = retired.get(scope.sessionId);
      if (!removed) return true;
      if (!isDeepStrictEqual(scope, removed)) throw invalid();
      return false;
    });
    return { ...row, sessions };
  });
  if (!found) throw invalid();
  return { ...index, works };
}

// Reuse the same subdirectories for installed, portable and archive readers. map() may
// only change their representation (absolute local target or portable archive name).
export function mapNativeRestore(row, map = (_value, name) => name) {
  if (!Array.isArray(row?.sessions)) throw invalid();
  const field = (value, path) => map(value, owned(value, path));
  if (row.runtimeId === 'agent-tavern') {
    const path = ['native-restores', 'agent', restoreId(parts(row.directory).at(-2)), leaf(row.workId)];
    return { ...row, directory: field(row.directory, path), knowledgePath: field(row.knowledgePath, [...path, 'memory-v2.sqlite']) };
  }
  if (row.runtimeId === 'sillytavern') {
    const path = ['native-restores', 'st', restoreId(parts(row.dataRoot).at(-1))];
    return { ...row, dataRoot: field(row.dataRoot, path) };
  }
  if (row.runtimeId === 'cooperative-rp-runtime') {
    const id = restoreId(parts(row.sessions[0]?.nativeRoot).at(-2));
    return { ...row, sessions: row.sessions.map((session, index) => {
      const path = ['native-restores', 'living', id, String(index)];
      return { ...session, nativeRoot: field(session.nativeRoot, path),
        knowledgePath: field(session.knowledgePath, [...path, 'memory-v2.sqlite']) };
    }) };
  }
  throw invalid();
}

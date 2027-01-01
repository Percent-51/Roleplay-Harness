import * as fs from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { restorePortableLivingSession, restoreUnifiedMemory, restorePortableStWork } from '../compatibility/charx-and-portable-backup.mjs';
import { createSessionStore } from '../agent-tavern-runtime/index.mjs';
import { sessionFile } from '../agent-tavern-runtime/session-files.mjs';
import { normalizePack } from '../agent-tavern-runtime/pack.mjs';
import { createAtomicJsonFile, hostError } from './batch1-02-host-support.mjs';
import { checkedPath, leaf } from './rph-0.2-real-host-files.mjs';
import { isDeepStrictEqual } from 'node:util';
import { agentSaveName, mapNativeRestore, nativeRestoreRows, registryError, retireAgentReferences } from './rph-0.2-native-save-layout.mjs';

export function validateAgentRestoreScope02(work, workspaceId) {
  if ((work.card.pack ?? work.card).id !== work.id || work.sessions.some(({ scope }) => scope?.runtimeId !== 'agent-tavern' ||
    scope.workspaceId !== workspaceId || scope.workId !== work.id))
    throw hostError('PLAY_SCOPE_INVALID', '恢复保存不属于本工作区与作品');
}

/** Host registration identity, not a replacement for the typed archive validator. */
export async function validateStNativeRegistration02(row, { dataRoot, workspaceId }) {
  if (row?.runtimeId !== 'sillytavern' || typeof row.workId !== 'string' || !row.workId ||
    typeof row.dataRoot !== 'string' || !Array.isArray(row.sessions) || !row.sessions.length ||
    typeof row.selectedSessionId !== 'string') throw hostError('ST_RESTORE_REGISTRATION', '恢复会话登记字段不完整');
  const directory = await checkedPath(row.dataRoot), owned = relative(resolve(dataRoot, 'native-restores', 'st'), directory);
  if (!owned || owned.includes('/') || owned.includes('\\') || owned === '..' || !/^[a-f0-9-]{36}$/i.test(owned))
    throw hostError('ST_RESTORE_REGISTRATION', '恢复会话根不属于本实例独占恢复目录');
  const ids = new Set();
  for (const session of row.sessions) {
    const scope = session?.scope;
    if (!scope || Object.keys(scope).length !== 5 || scope.workspaceId !== workspaceId ||
      scope.runtimeId !== row.runtimeId || scope.workId !== row.workId || typeof scope.sessionId !== 'string' ||
      !scope.sessionId || scope.branchId !== scope.sessionId || ids.has(scope.sessionId))
      throw hostError('PLAY_SCOPE_INVALID', '恢复会话登记不属于原工作区、作品与分支');
    leaf(scope.sessionId); ids.add(scope.sessionId);
  }
  if (!ids.has(row.selectedSessionId)) throw hostError('ST_RESTORE_REGISTRATION', '选定原会话不在恢复登记中');
  return { ...row, dataRoot: directory };
}

/** Adoption index only; original typed restore writes the native databases. */
export async function createNativeRestoreRegistry02({ dataRoot, workspaceId }) {
  const root = await checkedPath(join(dataRoot,'native-restores'));
  const ledger = createAtomicJsonFile({ file: await checkedPath(join(root, 'registry.json')) });
  const agentRoots = new Set();
  let unavailable = false;
  const assertAvailable = () => { if (unavailable) throw registryError(); };
  const encode = (value, name) => {
    if (relative(join(dataRoot, name), value))
      throw hostError('PORTABLE_SAVE_PATH', '只能登记当前资料库内的存档');
    return name;
  };
  const agentSavePaths = {
    resolve(value, workId) {
      const name = agentSaveName(value, workId);
      if (name.startsWith('native-restores/') && !agentRoots.has(name)) {
        unavailable = true;
        throw registryError();
      }
      return join(dataRoot, name);
    },
    encode: (value, workId) => encode(value, agentSaveName(value, workId)),
  };
  const read = async () => {
    assertAvailable();
    let works, index;
    const files = [];
    try {
      index = await ledger.read();
      works = index === undefined ? [] : nativeRestoreRows(index, {
        scoped: workspaceId !== undefined,
        map(_value, name) { const path = join(dataRoot, name); files.push(path); return path; },
      });
    } catch (error) {
      if (!(error instanceof SyntaxError) && !['RESTORE_REGISTRY_INVALID', 'PORTABLE_SAVE_PATH', 'HOST_02_INPUT', 'REAL_HOST_PATH'].includes(error.code)) throw error;
      unavailable = true;
      throw registryError();
    }
    // A valid registration for a different workspace and a link on disk are not
    // damaged metadata. Neither may be bypassed by starting in safe mode.
    if (workspaceId !== undefined && (works.some(row => row.sessions.some(({ scope }) =>
      scope.workspaceId !== workspaceId || scope.runtimeId !== row.runtimeId || scope.workId !== row.workId)) ||
      index?.restoreStatuses?.some(row => row.scope && row.scope.workspaceId !== workspaceId)))
      throw hostError('PLAY_SCOPE_INVALID', '恢复存档不属于本工作区与作品');
    await Promise.all(files.map(checkedPath));
    for (const row of works) if (row.runtimeId === 'agent-tavern') agentRoots.add(agentSaveName(row.directory, row.workId));
    return works;
  };
  return Object.freeze({ root, read, agentSavePaths, assertAvailable,
    get unavailable() { return unavailable; },
    async retireAgentReference(directory, scope) {
      if (relative(join(root, 'agent'), directory).startsWith('..')) return;
      assertAvailable();
      const folder = encode(directory, agentSaveName(directory, scope.workId));
      const retired = new Map([[scope.sessionId, scope]]);
      await ledger.change(old => ({ value: retireAgentReferences(old, folder, retired) }));
    },
    readRestoreStatuses: async () => (await ledger.read())?.restoreStatuses ?? [],
    async writeRestoreStatuses(rows) { assertAvailable(); return ledger.change(old => {
      const restoreStatuses = [...(old?.restoreStatuses ?? [])];
      for (const row of rows) { const index=restoreStatuses.findIndex(value=>value.id===row.id);
        if(index<0)restoreStatuses.push(row);else restoreStatuses[index]=row; }
      return {value:{...old,works:old?.works??[],restoreStatuses},result:rows};
    }); },
    async record(row) {
      assertAvailable();
      const stored = mapNativeRestore(row, encode);
      return ledger.change(old => {
      const works = old?.works ?? [];
      const emptyAgent = row.runtimeId === 'agent-tavern' ? works.findIndex(value => value.runtimeId === row.runtimeId &&
        value.workId === row.workId && !value.sessions.length && row.sessions.length > 0 && isDeepStrictEqual(value.work, row.work)) : -1;
      if (emptyAgent >= 0) {
        const next = [...works]; next[emptyAgent] = stored;
        return { value: { ...old, works: next }, result: row };
      }
      if (works.some(value => value.runtimeId === row.runtimeId && value.workId === row.workId &&
        (row.runtimeId !== 'sillytavern' || value.sessions.some(saved => row.sessions.some(session => saved.scope.sessionId === session.scope.sessionId)))))
        throw hostError('BACKUP_CONFLICT','该恢复作品或原会话已登记');
      return {value:{...old,works:[...works,stored]},result:row};
    }); },
    async finishAgentRegistration(row) {
      assertAvailable();
      const expected = mapNativeRestore(row, encode);
      await ledger.change(old => {
        const works = [...(old?.works ?? [])];
        const index = works.findIndex(entry => entry.runtimeId === 'agent-tavern' && entry.workId === row.workId);
        if (index < 0 || !isDeepStrictEqual(works[index], expected)) throw registryError();
        const { pendingVersions, ...registered } = works[index];
        works[index] = registered;
        return { value: { ...old, works } };
      });
    },
    async restoreAgent(work) {
      assertAvailable();
      validateAgentRestoreScope02(work, workspaceId);
      const pack = normalizePack(work.card.pack ?? work.card);
      const directory = await checkedPath(join(root,'agent',randomUUID(),leaf(work.id)));
      await fs.mkdir(directory,{recursive:true});
      const versions = new Map([pack, ...(work.atDefinitions?.versions ?? [])].map(item => [item.version, item]));
      const stores = new Map();
      for (const [index, session] of work.sessions.entries()) {
        const version = session.nativeSave.packVersion;
        if (!versions.has(version)) throw hostError('BACKUP_STRUCTURE', '备份缺失存档对应的作品版本。');
        if (!stores.has(version)) stores.set(version, createSessionStore({ directory, pack: versions.get(version) }));
        stores.get(version).restoreSavedSession(session);
        if (work.sessionTimes) {
          const time = new Date(work.sessionTimes[index].updatedAt);
          await fs.utimes(sessionFile(directory, session.scope.sessionId), time, time);
        }
      }
      const knowledgePath = join(directory,'memory-v2.sqlite'), db = openSqlite(knowledgePath);
      try { if (work.memorySnapshot) restoreUnifiedMemory(work.memorySnapshot,db); }
      finally { db.close(); }
      // Do not point a work at this directory until every database is ready.
      agentRoots.add(agentSaveName(directory, work.id));
      return {runtimeId:'agent-tavern',workId:work.id,work:pack,directory,knowledgePath,
        sessions:work.sessions.map(session=>({scope:session.scope})),
        pendingVersions: work.atDefinitions?.versions ?? [] };
    },
    async restoreSt(work, runtime = {}) {
      assertAvailable();
      const destination = join(root,'st',randomUUID());
      const restored = await restorePortableStWork(work,{dataRoot:destination,
        fixedExecutionSource:runtime.fixedExecutionSource,runtimeDistributionRoot:runtime.distributionRoot});
      if (!restored.restored) return restored;
      try {
        const registration = await validateStNativeRegistration02({ runtimeId:'sillytavern', workId:work.nativeWork.workId,
          dataRoot:restored.dataRoot, selectedSessionId:work.nativeWork.selectedSessionId,
          sessions:work.sessions.map(session=>({scope:session.scope})), requiredRuntime:restored.requiredRuntime,
          dependencies:restored.dependencies }, {dataRoot,workspaceId});
        return {...restored,registration};
      } catch(error) { return {...restored,registrationError:{code:error.code??'ST_RESTORE_REGISTRATION'}}; }
    },
    async restoreLiving(work) {
      assertAvailable();
      const sessions = work.sessions;
      if (!sessions.length || sessions.some(row => row.scope?.runtimeId !== 'cooperative-rp-runtime' || row.scope.workspaceId !== workspaceId || row.scope.workId !== work.id))
        throw hostError('PLAY_SCOPE_INVALID','恢复保存不属于本工作区与作品');
      const adopted = {runtimeId:'cooperative-rp-runtime',workId:work.id,work:work.card,sessions:[]};
      const destination = await checkedPath(join(root,'living',randomUUID())); await fs.mkdir(destination,{recursive:true});
      for (const [index,session] of sessions.entries()) {
        // Keep the original instance ID in its native layout once, not twice in
        // the adoption path (SQLite journal filenames must remain Windows-usable).
        const nativeRoot = join(destination,String(index)), state = join(nativeRoot,'instances',leaf(session.scope.sessionId),'state');
        await fs.mkdir(state,{recursive:true});
        const knowledgePath = join(nativeRoot,'memory-v2.sqlite');
        using storeDb = openSqlite(join(state,'instance.sqlite'));
        using journalDb = openSqlite(join(state,'request-state.sqlite'));
        using knowledgeDb = openSqlite(knowledgePath);
        restorePortableLivingSession(session,{storeDb,journalDb,knowledgeDb});
        adopted.sessions.push({scope:session.scope,nativeRoot,knowledgePath});
      }
      return adopted;
    },
  });
}

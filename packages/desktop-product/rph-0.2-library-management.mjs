import { createWorkAssets } from './work-assets.mjs';
import { createWorkCovers, inlineWorkCovers } from './work-covers.mjs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createAtomicJsonFile, fields, required, hostError } from './batch1-02-host-support.mjs';
import { sessionProgress } from '../client/runtime-shell/library-progress.mjs';
import { assertHostRuntime02 } from './rph-0.2-runtime-policy.mjs';

const key = row => JSON.stringify([row.runtimeId, row.workId]);
const identity = input => {
  required(input.runtimeId, 'runtimeId'); required(input.workId, 'workId');
  return { runtimeId: input.runtimeId, workId: input.workId };
};
export const readLibraryRemovals = value => {
  if (value === undefined) return { schema: 'rph-library-removals@1', works: [] };
  if (value?.schema !== 'rph-library-removals@1' || !Array.isArray(value.works)
    || value.works.some(row => typeof row?.runtimeId !== 'string' || !row.runtimeId || typeof row.workId !== 'string' || !row.workId
      || (row.removedAt !== undefined && typeof row.removedAt !== 'string')
      || (row.removalId !== undefined && (typeof row.removalId !== 'string' || !row.removalId.trim())))
    || new Set(value.works.map(key)).size !== value.works.length)
    throw hostError('LIBRARY_REMOVALS_INVALID', '作品删除登记损坏，请恢复登记表后重读作品库');
  return value;
};
const groupText = (value, label) => {
  if (typeof value !== 'string' || !value.trim() || /[<>:"/\\|?*\x00-\x1f]/.test(value))
    throw hostError('LIBRARY_GROUP_INPUT', `${label}须为非空文本且不能包含非法路径字符`);
  return value.trim();
};
const defaults = () => ({ schema: 'rph-library-groups@1', revision: 0,
  groups: [{ id: 'favorites', name: '收藏', order: 0 }], assignments: [] });
export const readLibraryGroups = value => {
  if (value === undefined) return defaults();
  if (value?.schema !== 'rph-library-groups@1' || !Number.isSafeInteger(value.revision) || value.revision < 0
    || !Array.isArray(value.groups) || !Array.isArray(value.assignments))
    throw hostError('LIBRARY_GROUP_STORAGE', '作品分组文件无效，请恢复后重读');
  const ids = new Set();
  for (const [index, group] of value.groups.entries()) {
    groupText(group?.id, '分组 ID'); groupText(group?.name, '分组名称');
    if (ids.has(group.id) || group.order !== index) throw hostError('LIBRARY_GROUP_STORAGE', '作品分组身份或顺序无效');
    ids.add(group.id);
  }
  if (!value.groups.some(group => group.id === 'favorites' && group.name === '收藏'))
    throw hostError('LIBRARY_GROUP_STORAGE', '收藏组缺失或被修改');
  const works = new Set();
  for (const assignment of value.assignments) {
    identity(assignment); assertHostRuntime02(assignment.runtimeId);
    if (works.has(key(assignment)) || !Array.isArray(assignment.groupIds) || !assignment.groupIds.length
      || new Set(assignment.groupIds).size !== assignment.groupIds.length || assignment.groupIds.some(id => !ids.has(id)))
      throw hostError('LIBRARY_GROUP_STORAGE', '作品分组归属无效');
    works.add(key(assignment));
  }
  return structuredClone(value);
};

/** 作品库管理不改变原卡与存档。
 * 分组文件 root/library-groups.json：rph-library-groups@1，数字 revision CAS。
 * listGroups({}) 返回 { schema, revision, groups:[{id,name,order}], assignments:[{runtimeId,workId,groupIds}] }。
 * 写入均带 expectedRevision，成功返回同形快照：saveGroup({id?,name})、deleteGroup({groupId})、
 * reorderGroups({groupIds})、setWorkGroups({runtimeId,workId,groupIds})、setGroupWorks({groupId,works})。
 * setGroupWorks 一次原子替换该组成员，保留作品的其他分组；favorites 是不可重命名、不可删除的收藏组。
 */
export function createLibraryManagement02({ root, libraryService, assertAccess, generateCover, storageFactory = createAtomicJsonFile }) {
  const storage = storageFactory({ file: join(root, 'library-removals.json') });
  const groupStorage = storageFactory({ file: join(root, 'library-groups.json') });
  const removalId = row => row.removalId ?? 'legacy:' + (row.removedAt ?? '');
  const currentWorks = async runtimeId => {
    const rows = await libraryService.listWorks({ runtimeId,
      ...(['sillytavern', 'agent-tavern'].includes(runtimeId) && { includeCover: false }) });
    return new Map(rows.filter(row => (row.runtimeId ?? runtimeId) === runtimeId).map(row => [row.workId, row]));
  };
  const groupAt = (state, id) => {
    const group = state.groups.find(group => group.id === id);
    if (!group) throw hostError('LIBRARY_GROUP_NOT_FOUND', '所选分组不存在');
    return group;
  };
  const groupIdsFor = (state, ids) => {
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length) throw hostError('LIBRARY_GROUP_INPUT', '分组 ID 须为不重复的数组');
    ids.forEach(id => groupAt(state, id)); return [...ids];
  };
  const mutateGroups = (input, edit) => {
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
      throw hostError('LIBRARY_GROUP_INPUT', '请提供分组当前数字版本');
    assertAccess('library-remove', {});
    return groupStorage.change(async current => {
      assertAccess('library-remove', {}); const state = readLibraryGroups(current);
      if (state.revision !== input.expectedRevision) throw hostError('LIBRARY_GROUP_STALE', '作品分组已改变，请重新读取');
      await edit(state); state.revision++;
      return { value: state, result: structuredClone(state) };
    });
  };
  const assertWork = async target => {
    assertHostRuntime02(target.runtimeId); assertAccess('library-read', target);
    const [works, removed] = await Promise.all([libraryService.listWorks({ runtimeId: target.runtimeId }), storage.read()]);
    if (!works.some(row => row.workId === target.workId && (row.runtimeId ?? target.runtimeId) === target.runtimeId)
      || readLibraryRemovals(removed).works.some(row => key(row) === key(target)))
      throw hostError('LIBRARY_WORK_NOT_FOUND', '当前作品库没有此作品');
  };
  const assign = (state, target, groupIds) => {
    const index = state.assignments.findIndex(row => key(row) === key(target));
    if (!groupIds.length) { if (index >= 0) state.assignments.splice(index, 1); }
    else if (index < 0) state.assignments.push({ ...target, groupIds });
    else state.assignments[index] = { ...target, groupIds };
  };
  const covers = generateCover && createWorkCovers({ root, generateCover, assertWork, assertAccess });
  return Object.freeze({ ...libraryService, ...createWorkAssets({ root, assertWork, assertAccess }),
    ...(covers && { generateCover: covers.generate }),
    management: Object.freeze({ assets: true, removeWork: true, listRemovedWorks: true, restoreWork: true,
      readProgress: true, groups: true, deleteSaves: false, ...(covers && { generateCover: true }) }),
    async listGroups(input = {}) {
      fields(input, [], 'LIBRARY_GROUP_INPUT'); assertAccess('library-read', {});
      return readLibraryGroups(await groupStorage.read());
    },
    saveGroup(input) {
      fields(input, ['id', 'name', 'expectedRevision'], 'LIBRARY_GROUP_INPUT');
      const id = input.id === undefined ? randomUUID() : groupText(input.id, '分组 ID'), name = groupText(input.name, '分组名称');
      if (id === 'favorites' && name !== '收藏') throw hostError('LIBRARY_GROUP_RESERVED', '收藏组不能重命名');
      return mutateGroups(input, state => {
        const group = state.groups.find(group => group.id === id);
        if (group) group.name = name; else state.groups.push({ id, name, order: state.groups.length });
      });
    },
    deleteGroup(input) {
      fields(input, ['groupId', 'expectedRevision'], 'LIBRARY_GROUP_INPUT');
      if (input.groupId === 'favorites') throw hostError('LIBRARY_GROUP_RESERVED', '收藏组不能删除');
      return mutateGroups(input, state => {
        groupAt(state, input.groupId); state.groups = state.groups.filter(group => group.id !== input.groupId);
        state.groups.forEach((group, index) => { group.order = index; });
        state.assignments = state.assignments.map(row => ({ ...row, groupIds: row.groupIds.filter(id => id !== input.groupId) }))
          .filter(row => row.groupIds.length);
      });
    },
    reorderGroups(input) {
      fields(input, ['groupIds', 'expectedRevision'], 'LIBRARY_GROUP_INPUT');
      return mutateGroups(input, state => {
        const ids = groupIdsFor(state, input.groupIds);
        if (ids.length !== state.groups.length) throw hostError('LIBRARY_GROUP_INPUT', '排序须包含全部分组');
        state.groups = ids.map((id, order) => ({ ...groupAt(state, id), order }));
      });
    },
    setWorkGroups(input) {
      fields(input, ['runtimeId', 'workId', 'groupIds', 'expectedRevision'], 'LIBRARY_GROUP_INPUT'); const target = identity(input);
      return mutateGroups(input, async state => {
        const ids = groupIdsFor(state, input.groupIds); await assertWork(target); assign(state, target, ids);
      });
    },
    setGroupWorks(input) {
      fields(input, ['groupId', 'works', 'expectedRevision'], 'LIBRARY_GROUP_INPUT');
      if (!Array.isArray(input.works)) throw hostError('LIBRARY_GROUP_INPUT', '分组作品须为数组');
      const targets = input.works.map(row => { fields(row, ['runtimeId', 'workId'], 'LIBRARY_GROUP_INPUT'); return identity(row); });
      if (new Set(targets.map(key)).size !== targets.length) throw hostError('LIBRARY_GROUP_INPUT', '分组作品不能重复');
      return mutateGroups(input, async state => {
        groupAt(state, input.groupId); await Promise.all(targets.map(assertWork));
        const selected = new Set(targets.map(key));
        for (const row of [...state.assignments]) {
          const ids = row.groupIds.filter(id => id !== input.groupId);
          if (selected.has(key(row))) ids.push(input.groupId);
          assign(state, identity(row), ids);
        }
        for (const target of targets) if (!state.assignments.some(row => key(row) === key(target))) assign(state, target, [input.groupId]);
      });
    },
    async listWorks(input) {
      assertAccess('library-read', input);
      if (input.includeCover !== undefined && (typeof input.includeCover !== 'boolean' ||
          !['sillytavern', 'agent-tavern'].includes(input.runtimeId)))
        throw hostError('LIBRARY_LIST_INPUT', '请仅为 ST 或 AT 选择是否随作品列表读取封面');
      const [works, removed] = await Promise.all([libraryService.listWorks(input), storage.read()]);
      const keys = new Set(readLibraryRemovals(removed).works.map(key));
      const visible = works.filter(row => !keys.has(key({ runtimeId: row.runtimeId ?? input.runtimeId, workId: row.workId })));
      return covers && inlineWorkCovers(input.runtimeId, works.length, input.includeCover) ? covers.project(input.runtimeId, visible) : visible;
    },
    async readCover(input) {
      fields(input, ['runtimeId', 'workId']);
      const target = identity(input);
      assertAccess('library-read', target);
      if (!libraryService.readCover || !['sillytavern', 'agent-tavern'].includes(target.runtimeId))
        throw hostError('PLAY_OPERATION_UNSUPPORTED', '当前底座未提供单作封面');
      if (readLibraryRemovals(await storage.read()).works.some(row => key(row) === key(target)))
        throw hostError('LIBRARY_WORK_NOT_FOUND', '当前作品库没有此作品');
      const coverUrl = await libraryService.readCover(target);
      const row = { ...target, coverUrl };
      return covers ? (await covers.project(target.runtimeId, [row]))[0] : row;
    },
    async removeWork(input) {
      fields(input, ['runtimeId', 'workId', 'keepSaves']); const target = identity(input);
      if (input.keepSaves !== true) throw hostError('LIBRARY_DELETE_SAVES_UNSUPPORTED', '此底座未供应一致删除存档；请选择保留存档');
      assertAccess('library-remove', target);
      return storage.change(async current => {
        assertAccess('library-remove', target); const value = readLibraryRemovals(current);
        if (!value.works.some(row => key(row) === key(target))) {
          const works = await currentWorks(target.runtimeId);
          if (!works.has(target.workId)) throw hostError('LIBRARY_WORK_NOT_FOUND', '当前作品库没有此作品');
          assertAccess('library-remove', target);
          value.works.push({ ...target, removedAt: new Date().toISOString(), removalId: randomUUID() });
        }
        return { value, result: { ...target, status: 'removed', originalsRetained: true, savesRetained: true } };
      });
    },
    async listRemovedWorks(input) {
      fields(input, ['runtimeId']);
      const { runtimeId } = input;
      assertHostRuntime02(runtimeId); assertAccess('library-read', input);
      const removed = readLibraryRemovals(await storage.read()).works.filter(row => row.runtimeId === runtimeId);
      if (!removed.length) return [];
      const works = await currentWorks(runtimeId), result = [];
      for (const row of removed) {
        const work = works.get(row.workId);
        if (!work) continue;
        const target = identity(row);
        try { assertAccess('library-read', target); }
        catch (error) { if (error.code === 'HOST_02_ACCESS') continue; throw error; }
        result.push({ ...target, title: work.title ?? target.workId, removedAt: row.removedAt ?? null,
          removalId: removalId(row), canOpen: work.canOpen !== false });
      }
      return result;
    },
    async restoreWork(input) {
      fields(input, ['runtimeId', 'workId', 'removalId']);
      const target = identity(input), expected = required(input.removalId, 'removalId');
      assertHostRuntime02(target.runtimeId);
      assertAccess('library-remove', target); assertAccess('library-read', target);
      const works = await currentWorks(target.runtimeId);
      if (!works.has(target.workId)) throw hostError('LIBRARY_WORK_NOT_FOUND', '当前作品库没有此作品');
      return storage.change(current => {
        assertAccess('library-remove', target); assertAccess('library-read', target);
        const value = readLibraryRemovals(current), index = value.works.findIndex(row => key(row) === key(target));
        if (index < 0 || removalId(value.works[index]) !== expected)
          throw hostError('LIBRARY_REMOVAL_STALE', '移除记录已变化，请重新读取作品库');
        value.works.splice(index, 1);
        return { value, result: { ...target, status: 'restored' } };
      });
    },
    async readProgress(input) {
      fields(input, ['runtimeId', 'workId', 'sessionId']); const target = identity(input); required(input.sessionId, 'sessionId');
      assertAccess('library-read', target);
      const rows = await libraryService.listSessions(target);
      const row = rows.find(row => row.sessionId === input.sessionId && (row.workId === undefined || row.workId === target.workId));
      if (!row) throw hostError('LIBRARY_SESSION_NOT_FOUND', '当前作品没有所选存档');
      return { ...target, sessionId: input.sessionId, ...sessionProgress(row) };
    },
  });
}

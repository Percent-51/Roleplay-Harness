import * as fs from 'node:fs/promises';
import * as syncFs from 'node:fs';
import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openSqlite, sqliteFilename } from '../storage-port/sqlite-file.mjs';
import { createAtomicJsonFile, fields, required, hostError } from './batch1-02-host-support.mjs';
import { absoluteRoot, checkedPath, leaf, readBoundFile, withBoundFile } from './rph-0.2-real-host-files.mjs';
import { stageStoragePath } from './st-stage-storage.mjs';
import { interruptedFile } from './st-interrupted-reply.mjs';
import { stageOwner } from '../compatibility/st-compat/stage-object-format.mjs';
import { stBranchHeader } from './st-history.mjs';
import { validateStSessionTitle } from '../compatibility/st-shell-session.mjs';
import { forkStSetting } from '../compatibility/st-setting-publication.mjs';
import { createPortableGameSession } from '../compatibility/portable-game-identity.mjs';
import { readStSessionEnvelope } from './st-session-envelope.mjs';
import { rebindStHeader, retainedExternalHistory } from '../compatibility/portable-st-native.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { createOriginalJsonBackend } from '../dsh-storage/original-format.mjs';
import { sessionFile, sessionIdFromName, isSqliteSession, readSessionHeader, writeSqliteSession } from '../agent-tavern-runtime/session-files.mjs';

const clone = value => structuredClone(value);
const runtimes = ['sillytavern', 'agent-tavern'];
// 同一数据根的管理操作串行，避免冷读恢复与正在执行的删档重复处理同一意图。
const managementQueues = new Map();

/** 沿用 ST JSONL envelope，保留原楼层 extra 与聊天 metadata。 */
export function readStManagedSnapshot(saved) {
  return { ...clone(saved.nativeSave.records[0].chat_metadata.rph_st_shell),
    messages: saved.nativeSave.records.slice(1).map(row => {
      const { world_runtime_message_id: id, ...extra } = row.extra;
      return { id, role: row.is_user ? 'user' : row.is_system ? 'system' : 'assistant', content: row.mes, ...clone(extra) };
    }) };
}

export function writeStManagedSnapshot(saved, snapshot, scope = saved.scope) {
  if (scope.sessionId !== saved.scope.sessionId) snapshot = forkStSetting(snapshot, saved, scope);
  const { messages, ...metadata } = snapshot;
  const header = clone(saved.nativeSave.records[0]);
  header.chat_metadata.rph_st_shell = clone(metadata);
  const history = retainedExternalHistory(saved, messages, metadata.authorNote);
  if (history) header.chat_metadata.rph_st_external_history = history;
  else delete header.chat_metadata.rph_st_external_history;
  rebindStHeader(saved, scope, header.chat_metadata, messages);
  if (header.chat_metadata.rph_st_import !== undefined && Object.keys(saved.scope).some(key => saved.scope[key] !== scope[key])) {
    // A new local branch has its own origin, not the imported parent's ancestry.
    delete header.chat_metadata.rph_st_import;
    delete header.chat_metadata.main_chat;
  }
  if (scope.sessionId !== saved.scope.sessionId) {
    // A branch inherits the edition and reserved numbers, not the right to
    // undo the parent's last sync or to certify its completed actions.
    const chat = header.chat_metadata;
    if (chat.rph_st_card_sync) {
      const { active, events, undo, ...binding } = chat.rph_st_card_sync;
      chat.rph_st_card_sync = binding;
    }
  }
  const originals = new Map(saved.nativeSave.records.slice(1).map(row => [row.extra.world_runtime_message_id, row]));
  const records = [stBranchHeader(snapshot, header), ...messages.map(({ id, role, content, ...extra }) => ({
    ...clone(originals.get(id) ?? {}), name: extra.name ?? (role === 'user' ? header.user_name : header.character_name),
    is_user: role === 'user', is_system: extra.is_hidden ?? role === 'system', mes: content,
    extra: { ...clone(extra), ...(extra.is_hidden === undefined ? {} : { role }), world_runtime_message_id: id },
  }))];
  return createPortableGameSession({ scope, nativeSave: { runtimeId: scope.runtimeId,
    workId: scope.workId, sessionId: scope.sessionId, records, jsonl: records.map(row => JSON.stringify(row)).join('\n') + '\n' } });
}

const damagedStEntry = error => error instanceof SyntaxError || ['SESSION_IDENTITY_INVALID', 'BACKUP_STRUCTURE'].includes(error.code);
const unavailableActive = () => hostError('SESSION_ACTIVE_UNREADABLE', '无法核对上次选择的存档，请从作品中选择可用的存档或从备份恢复。');

// Both public directory readers inspect each published ST file independently.
// A bad chat must not hide unrelated saves. Direct reads, backups and fork
// deduplication still require complete evidence, not this partial directory.
export async function listStSessionDirectory({ dataRoot, workspaceId, workId }, management) {
  leaf(workId);
  const directory = await checkedPath(join(dataRoot, 'native', 'st-shell-sessions'));
  let names;
  try { names = await fs.readdir(directory); }
  catch (error) { if (error.code === 'ENOENT') names = []; else throw error; }
  const rows = [], runtimeId = 'sillytavern';
  let unreadable = 0;
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const sessionId = sessionIdFromName(name);
    if (!sessionId) continue;
    try {
      await withBoundFile(directory, name, async handle => {
        const saved = JSON.parse(await handle.readFile('utf8')), scope = saved?.scope;
        if ((scope?.workspaceId && scope.workspaceId !== workspaceId) || (scope?.workId && scope.workId !== workId)) return;
        if (scope?.workspaceId !== workspaceId || scope.runtimeId !== runtimeId || scope.workId !== workId || scope.sessionId !== sessionId)
          throw hostError('SESSION_IDENTITY_INVALID', '无法核对酒馆存档身份');
        const { meta, messageCount, turnCount } = readStSessionEnvelope(saved);
        const updatedAt = (await handle.stat()).mtime.toISOString();
        const summary = { runtimeId, workId, sessionId, title: meta.title || 'ST 卡会话', messageCount };
        if (management) {
          const { active } = management;
          rows.push({ ...summary, branchId: scope.branchId, revision: meta.revision, updatedAt,
            parentSessionId: meta.parentSessionId ?? meta.forkOrigin?.sourceSessionId ?? meta.parent?.sessionId ?? null,
            isActive: active?.runtimeId === runtimeId && active.sessionId === sessionId });
        } else rows.push({ ...summary, revision: String(meta.revision), canResume: true,
          turnCount, lastSavedAt: updatedAt });
      });
    } catch (error) {
      if (!damagedStEntry(error)) throw error;
      unreadable++;
    }
  }
  if (management?.active && !rows.some(row => row.isActive)) throw unavailableActive();
  if (management) rows.sort(byLatest);
  if (unreadable) rows.push({ draftOnly: true, canResume: false, code: 'ST_SESSION_UNREADABLE', count: unreadable,
    title: '有 ' + unreadable + ' 份酒馆存档无法读取或核对，原件已保留' });
  return rows;
}
const byLatest = (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.sessionId.localeCompare(b.sessionId);

/**
 * 桌面端存档管理入口（本模块不注册路由）。
 * createSessionManagementService02({ dataRoot, workspaceId, assertAccess,
 *   stSessionFor, agentStoreFor, retireSession, storageFactory? })
 * stSessionFor(identity) 返回当前唯一 ST session owner；删除/重命名通过其原子 commit。
 * agentStoreFor(identity, { cachedOnly }?) 返回原 createSessionStore owner；只查热档时不从磁盘猜版本。
 * retireSession(identity) 在 AT 删档前关闭该档 engine/memory 并禁止新操作，返回 true。
 *
 * listSessions({workId, runtimeId}) 返回该作品的全部会话与分支摘要；
 * readActive({workId}) 返回当前激活身份或 null；
 * deleteMessage({runtimeId, workId, sessionId, messageId, mode:'single'|'tail', expectedRevision})；
 * renameSession({runtimeId, workId, sessionId, title, expectedRevision})；
 * deleteSession({runtimeId, workId, sessionId, expectedRevision, replacement?:{runtimeId,sessionId}})；
 * switchBranch({runtimeId, workId, sessionId, expectedRevision})；
 * forkSession({runtimeId, workId, sessionId, messageId, expectedRevision, title?, activate?})。
 * revision 是原存档的数值版本；重命名增加版本，激活指针独立持久化。
 * 分支包含指定楼层；派生不改源档。AT 原 before 分支仍保留玩家楼为 pendingInput。
 * 删档先登记意图与安全指针，冷读自动完成未决删除；SQLite 失败恢复原文件及旧指针。
 */
export function createSessionManagementService02({ dataRoot, workspaceId, assertAccess, stSessionFor, agentStoreFor, retireSession, retireAgentReference,
  storageFactory = createAtomicJsonFile } = {}) {
  dataRoot = absoluteRoot(dataRoot); required(workspaceId, 'workspaceId');
  if (typeof assertAccess !== 'function') throw hostError('SESSION_MANAGEMENT_BINDING', '须提供存档管理授权端口');
  const registry = storageFactory({ file: join(dataRoot, 'rph-0.2', 'session-management.json') });
  const parseRegistry = value => {
    if (value === undefined) return { schema: 'session-management@1', active: [], deletions: [] };
    if (value?.schema !== 'session-management@1' || !Array.isArray(value.active) ||
      value.active.some(row => !runtimes.includes(row.runtimeId) || typeof row.workId !== 'string' || typeof row.sessionId !== 'string') ||
      new Set(value.active.map(row => row.workId)).size !== value.active.length)
      throw hostError('SESSION_MANAGEMENT_INVALID', '存档激活登记损坏');
    if (value.deletions !== undefined && (!Array.isArray(value.deletions) || value.deletions.some(row =>
      !runtimes.includes(row.target?.runtimeId) || typeof row.target.workId !== 'string' || typeof row.target.sessionId !== 'string' ||
      typeof row.branchId !== 'string' || typeof row.backupName !== 'string' || !row.backupName.startsWith('.deleting-'))))
      throw hostError('SESSION_MANAGEMENT_INVALID', '存档删除登记损坏');
    return { ...value, deletions: value.deletions ?? [] };
  };
  const identity = (input, session = true) => {
    if (!runtimes.includes(input.runtimeId)) throw hostError('SESSION_RUNTIME_UNSUPPORTED', '仅支持 ST 与 AT 存档管理');
    leaf(input.workId); if (session) leaf(input.sessionId);
    return { runtimeId: input.runtimeId, workId: input.workId, ...(session ? { sessionId: input.sessionId } : {}) };
  };
  const authorize = async (capability, target) => {
    if (await assertAccess(capability, target) !== true) throw hostError('SESSION_ACCESS_DENIED', '本次存档管理未获授权');
  };
  const ownerFor = async (target, options) => {
    if (typeof agentStoreFor !== 'function') throw hostError('SESSION_MANAGEMENT_BINDING', 'AT 操作须连接原存档 owner');
    return agentStoreFor(target, options);
  };
  const directoryFor = async target => checkedPath(target.runtimeId === 'sillytavern'
    ? join(dataRoot, 'native', 'st-shell-sessions') : (await ownerFor(target)).directory);
  const validate = (saved, target) => {
    const scope = target.runtimeId === 'sillytavern' ? saved?.scope : {
      workspaceId: saved.workspaceId, workId: saved.packId, sessionId: saved.sessionId, branchId: saved.branchId };
    if (!scope || scope.workspaceId !== workspaceId || scope.workId !== target.workId || scope.sessionId !== target.sessionId)
      throw hostError('SESSION_IDENTITY_INVALID', '存档不属于指定作品或工作空间');
    if (target.runtimeId === 'sillytavern') {
      if (saved.format !== 'portable-game-session/v1' || scope.runtimeId !== target.runtimeId ||
          !saved.nativeSave?.records?.[0]?.chat_metadata?.rph_st_shell)
        throw hostError('SESSION_IDENTITY_INVALID', 'ST 存档身份无效');
      readStSessionEnvelope(saved);
    }
    return saved;
  };
  const revisionOf = (saved, target) => target.runtimeId === 'sillytavern' ? readStManagedSnapshot(saved).revision : saved.revision;
  const expected = (saved, target, revision) => {
    if (!Number.isSafeInteger(revision) || revision < 0) throw hostError('SESSION_REVISION_INVALID', 'expectedRevision 须为非负整数');
    if (revisionOf(saved, target) !== revision) throw hostError('SESSION_REVISION_STALE', '存档版本已变化，请重新读取');
  };
  const fileFor = (directory, target, sqlite = false) => target.runtimeId === 'agent-tavern'
    ? sessionFile(directory, leaf(target.sessionId), sqlite) : join(directory, leaf(target.sessionId) + '.json');
  const read = async target => {
    const directory = await directoryFor(target), file = fileFor(directory, target);
    let saved;
    try { saved = isSqliteSession(file) ? readSessionHeader(await checkedPath(file))
      : JSON.parse((await readBoundFile(directory, basename(file))).toString('utf8')); }
    catch (error) { if (error.code === 'ENOENT') throw hostError('SESSION_NOT_FOUND', '指定存档不存在'); throw error; }
    validate(saved, target);
    if (target.runtimeId === 'agent-tavern') saved = validate((await ownerFor(target)).read(target.sessionId), target);
    return { saved, directory, file };
  };
  const readListEntry = (directory, target, bind = false) => withBoundFile(directory, basename(fileFor(directory, target)), async handle => {
    const atEntry = store => {
      const entry = store.readSummary(target.sessionId);
      if (entry.workspaceId !== workspaceId || entry.packId !== target.workId) return null;
      validate(entry, target);
      return bind ? { store, fence: store.fence(target.sessionId) } : entry;
    };
    const store = await ownerFor(target, { cachedOnly: true });
    if (store?.hasCurrentHead(target.sessionId)) return atEntry(store);
    // Filter unrelated files before asking the host to resolve a possibly unavailable card version.
    const file = fileFor(directory, target);
    const saved = isSqliteSession(file) ? readSessionHeader(file) : JSON.parse(await handle.readFile('utf8'));
    if ((saved.scope?.workId ?? saved.packId) !== target.workId || (saved.scope?.workspaceId ?? saved.workspaceId) !== workspaceId) return null;
    validate(saved, target);
    return atEntry(await ownerFor(target));
  });
  const bindSelection = async target => {
    const directory = await directoryFor(identity(target, false));
    try {
      const entry = await readListEntry(directory, target, true);
      if (!entry) throw hostError('SESSION_IDENTITY_INVALID', '存档不属于指定作品或工作空间');
      return entry;
    } catch (error) { if (error.code === 'ENOENT') throw hostError('SESSION_NOT_FOUND', '指定存档不存在'); throw error; }
  };
  // 释放受控文件句柄时也会让出执行权，提交前须再次核对修订和同修订文件替换。
  const currentSelection = ({ store, fence }) => {
    if (!store.isCurrent(fence)) throw hostError('SESSION_REVISION_STALE', '存档版本已变化，请重新读取');
    return store;
  };
  const agentSummary = (saved, target, updatedAt, active) => {
    return { ...target, title: saved.title ?? 'AT 会话', branchId: saved.scope?.branchId ?? saved.branchId,
      parentSessionId: saved.parentSessionId ?? saved.forkOrigin?.sourceSessionId ?? saved.parent?.sessionId ?? null,
      messageCount: saved.messageCount,
      updatedAt, revision: saved.revision, isActive: active?.runtimeId === target.runtimeId && active?.sessionId === target.sessionId };
  };
  const stOwner = async target => {
    if (typeof stSessionFor !== 'function') throw hostError('SESSION_MANAGEMENT_BINDING', 'ST 操作须连接当前唯一会话 owner');
    const session = await stSessionFor(target);
    if (!session || session.scope.workspaceId !== workspaceId || session.scope.runtimeId !== target.runtimeId ||
      session.scope.workId !== target.workId || session.scope.sessionId !== target.sessionId)
      throw hostError('SESSION_IDENTITY_INVALID', 'ST owner 与存档身份不一致');
    return session;
  };
  const same = (a, b) => a.runtimeId === b.runtimeId && a.workId === b.workId && a.sessionId === b.sessionId;
  let recovering;
  const finishDeletion = async entry => {
    const target = identity(entry.target), directory = await directoryFor(target);
    // After a crash between rename and memory commit the original file is absent.
    // Preserve its format if the metadata transaction must be rolled back.
    const file = fileFor(directory, target, entry.sqlite === true), backup = join(directory, leaf(entry.backupName));
    if (isSqliteSession(file) !== (entry.sqlite === true)) throw hostError('SESSION_REVISION_STALE', '待删除存档的格式已改变');
    await checkedPath(file); await checkedPath(backup);
    const exists = syncFs.existsSync(file), staged = syncFs.existsSync(backup);
    if (target.runtimeId === 'agent-tavern' && (exists || staged)) {
      if (typeof retireSession !== 'function' || await retireSession(target) !== true)
        throw hostError('SESSION_RETIRE_BINDING', 'AT 删档须由宿主关闭该档并暂停新操作');
    } else if (target.runtimeId === 'sillytavern' && exists) await (await stOwner(target)).close();
    let transaction, committed = false;
    try {
      if (exists) {
        const saved = validate(readSessionHeader(file), target);
        expected(saved, target, entry.expectedRevision);
        if ((saved.scope?.branchId ?? saved.branchId) !== entry.branchId)
          throw hostError('SESSION_REVISION_STALE', '待删除存档的分支已改变');
      }
      const scope = { workspaceId, ...target, branchId: entry.branchId };
      transaction = await beginMetadataDelete(dataRoot, directory, scope);
      if (exists) syncFs.renameSync(file, backup);
      transaction?.commit();
      committed = true;
      if (syncFs.existsSync(backup)) syncFs.unlinkSync(backup);
      if (target.runtimeId === 'sillytavern') {
        const reply = await interruptedFile(directory, target.sessionId);
        if (syncFs.existsSync(reply)) syncFs.unlinkSync(reply);
      }
    } catch (error) {
      transaction?.rollback(error);
      if (!committed && syncFs.existsSync(backup) && !syncFs.existsSync(file)) {
        try { syncFs.renameSync(backup, file); } catch (recoveryError) { error.recoveryError = recoveryError; error.recoveryFile = backup; }
      }
      throw error;
    } finally { transaction?.close(); }
    // Keep the intent durable until the archive owner has retired the exact
    // reference. Replaying this after a crash must never forget a different file.
    if (target.runtimeId === 'agent-tavern')
      await retireAgentReference?.(directory, { workspaceId, ...target, branchId: entry.branchId });
    await registry.change(value => {
      const next = parseRegistry(value); next.deletions = next.deletions.filter(row => !same(row.target, target));
      return { value: next, result: true };
    });
  };
  const recoverDeletes = () => {
    if (recovering) return recovering;
    const operation = (async () => {
      const value = parseRegistry(await registry.read());
      for (const entry of value.deletions) await finishDeletion(entry);
    })();
    recovering = operation;
    void operation.then(() => { recovering = undefined; }, () => { recovering = undefined; });
    return operation;
  };
  const api = {
    async listSessions(input) {
      fields(input, ['workId', 'runtimeId']); identity(input, false);
      await authorize('session.list', input);
      await recoverDeletes();
      if (input.runtimeId === 'sillytavern') {
        const active = parseRegistry(await registry.read()).active.find(row => row.workId === input.workId && row.runtimeId === input.runtimeId);
        return listStSessionDirectory({ dataRoot, workspaceId, workId: input.workId }, { active });
      }
      const active = await api.readActive({ workId: input.workId });
      const rows = [];
      const target = identity(input, false), directory = await directoryFor(target);
      let names;
      try { names = await fs.readdir(directory); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
      for (const name of names) {
        const sessionId = sessionIdFromName(name);
        if (!sessionId) continue;
        const scoped = { ...target, sessionId };
        const value = await readListEntry(directory, scoped);
        if (!value) continue;
        rows.push(agentSummary(value, scoped, (await fs.stat(join(directory, name))).mtime.toISOString(), active));
      }
      return rows.sort(byLatest);
    },
    async readActive(input) {
      fields(input, ['workId']); leaf(input.workId); await authorize('session.list', input);
      await recoverDeletes();
      const current = parseRegistry(await registry.read()).active.find(row => row.workId === input.workId);
      if (!current) return null;
      const target = identity(current);
      if (target.runtimeId === 'agent-tavern') currentSelection(await bindSelection(target));
      else {
        try { await read(target); }
        catch (error) {
          if (damagedStEntry(error) || error.code === 'SESSION_NOT_FOUND') throw unavailableActive();
          throw error;
        }
      }
      return clone(current);
    },
    async renameSession(input) {
      fields(input, ['runtimeId', 'workId', 'sessionId', 'title', 'expectedRevision']);
      const target = identity(input), title = validateStSessionTitle(input.title);
      await authorize('session.rename', target);
      await recoverDeletes();
      const { saved, file } = await read(target); expected(saved, target, input.expectedRevision);
      if (target.runtimeId === 'sillytavern') return (await stOwner(target)).rename(title, { expectedRevision: input.expectedRevision });
      // AT 为同步单写入者；重新核对版本到原子替换之间不插入 await。
      const store = await ownerFor(target); await checkedPath(file);
      const current = validate(store.read(target.sessionId), target); expected(current, target, input.expectedRevision);
      const next = { ...current, title, revision: current.revision + 1 };
      if (isSqliteSession(file)) writeSqliteSession(file, next);
      else createOriginalJsonBackend({ sync: true }).document.write(file, JSON.stringify(next, null, 2) + '\n');
      store.read(target.sessionId);
      return { status: 'applied', revision: next.revision };
    },
    async deleteMessage(input) {
      fields(input, ['runtimeId', 'workId', 'sessionId', 'messageId', 'mode', 'expectedRevision']);
      const target = identity(input); await authorize('message.delete', target);
      await recoverDeletes();
      const { saved } = await read(target); expected(saved, target, input.expectedRevision);
      if (target.runtimeId !== 'sillytavern') throw hostError('SESSION_MESSAGE_DELETE_UNSUPPORTED', 'AT 不能单独删除一条消息，原文和结算已保留。要从较早的位置继续，请在对应楼层选择分叉。');
      return (await stOwner(target)).deleteMessage(input.messageId, { mode: input.mode ?? 'single', expectedRevision: input.expectedRevision });
    },
    async switchBranch(input, created) {
      fields(input, ['runtimeId', 'workId', 'sessionId', 'expectedRevision']);
      const target = identity(input); await authorize('session.switch', target);
      await recoverDeletes();
      return registry.change(async value => {
        const saved = target.runtimeId === 'agent-tavern'
          ? currentSelection(await bindSelection(target)).readSummary(target.sessionId) : (await read(target)).saved;
        expected(saved, target, input.expectedRevision);
        // 分叉和激活分别授权。第二次授权期间，即使换入同修订档，也不能把它当作刚创建的分支。
        if (created) currentSelection(created);
        const next = parseRegistry(value); next.active = next.active.filter(row => row.workId !== target.workId);
        next.active.push(target); return { value: next, result: clone(target) };
      });
    },
    async forkSession(input) {
      fields(input, ['runtimeId', 'workId', 'sessionId', 'messageId', 'expectedRevision', 'title', 'activate']);
      const target = identity(input); required(input.messageId, 'messageId');
      if (input.activate !== undefined && typeof input.activate !== 'boolean') throw hostError('SESSION_INPUT_INVALID', 'activate 须为布尔值');
      const title = input.title === undefined ? undefined : validateStSessionTitle(input.title);
      await authorize('session.fork', target);
      await recoverDeletes();
      const sessionId = randomUUID(), branchId = sessionId, branchTarget = { ...target, sessionId };
      let revision, created;
      if (target.runtimeId === 'sillytavern') {
        const { saved, directory } = await read(target); expected(saved, target, input.expectedRevision);
        const session = await stOwner(target), snapshot = clone(session.createBranchSnapshot(input.messageId, { expectedRevision: input.expectedRevision }));
        const source = await read(target); expected(source.saved, target, input.expectedRevision);
        const scope = { ...saved.scope, sessionId, branchId };
        snapshot.parentSessionId = target.sessionId;
        snapshot.forkOrigin = { sourceSessionId: target.sessionId, messageId: input.messageId, revision: input.expectedRevision };
        if (title !== undefined) snapshot.title = title;
        const branch = writeStManagedSnapshot(source.saved, snapshot, scope);
        await storageFactory({ file: join(directory, sessionId + '.json') }).change(current => {
          if (current) throw hostError('SESSION_EXISTS', '新分支已存在');
          return { value: branch, result: true };
        });
        revision = revisionOf((await read(branchTarget)).saved, branchTarget);
      } else {
        const store = currentSelection(await bindSelection(target));
        const snapshot = store.readSnapshot(target.sessionId);
        expected(validate(snapshot.session, target), target, input.expectedRevision);
        revision = store.branchFromMessage(snapshot, input.messageId, { sessionId, title }).revision;
        if (input.activate) created = { store, fence: store.fence(sessionId) };
      }
      if (input.activate === true) await api.switchBranch({ ...branchTarget, expectedRevision: revision }, created);
      return { ...branchTarget, branchId, parentSessionId: target.sessionId, revision };
    },
    async deleteSession(input) {
      fields(input, ['runtimeId', 'workId', 'sessionId', 'expectedRevision', 'replacement']);
      const target = identity(input); await authorize('session.delete', target);
      await recoverDeletes();
      if (target.runtimeId === 'agent-tavern' && typeof retireSession !== 'function')
        throw hostError('SESSION_RETIRE_BINDING', 'AT 删档须连接宿主关闭端口');
      let replacement;
      if (input.replacement !== undefined) {
        fields(input.replacement, ['runtimeId', 'sessionId']); replacement = identity({ ...input.replacement, workId: target.workId });
        if (replacement.runtimeId === target.runtimeId && replacement.sessionId === target.sessionId)
          throw hostError('SESSION_REPLACEMENT_INVALID', '替代存档不能是待删除存档');
      }
      const entry = await registry.change(async value => {
        const { saved, file } = await read(target); expected(saved, target, input.expectedRevision);
        if (replacement) await read(replacement);
        const next = clone(parseRegistry(value)), active = next.active.find(row => row.workId === target.workId);
        if (active?.runtimeId === target.runtimeId && active?.sessionId === target.sessionId) {
          next.active = next.active.filter(row => row.workId !== target.workId);
          if (replacement) next.active.push(replacement);
        }
        const entry = { target, branchId: saved.scope?.branchId ?? saved.branchId, backupName: '.deleting-' + randomUUID(),
          ...(isSqliteSession(file) ? { sqlite: true } : {}),
          expectedRevision: input.expectedRevision, previousActive: active ?? null };
        next.deletions.push(entry);
        return { value: next, result: entry };
      });
      try { await finishDeletion(entry); }
      catch (error) {
        const directory = await directoryFor(target), file = fileFor(directory, target);
        if (syncFs.existsSync(file)) {
          try { await registry.change(value => {
            const next = parseRegistry(value); next.deletions = next.deletions.filter(row => !same(row.target, target));
            next.active = next.active.filter(row => row.workId !== target.workId);
            if (entry.previousActive) next.active.push(entry.previousActive);
            return { value: next, result: true };
          }); } catch (recoveryError) { error.recoveryError = recoveryError; }
        }
        throw error;
      }
      return { ...target, status: 'deleted', active: await api.readActive({ workId: target.workId }) };
    },
  };
  const serialize = task => {
    const operation = (managementQueues.get(dataRoot) ?? Promise.resolve()).then(task);
    const tail = operation.then(() => undefined, () => undefined); managementQueues.set(dataRoot, tail);
    void tail.then(() => { if (managementQueues.get(dataRoot) === tail) managementQueues.delete(dataRoot); });
    return operation;
  };
  return Object.freeze(Object.fromEntries(Object.entries(api).map(([method, call]) => [method, input => serialize(() => call(input))])));
}

// Take both writer locks before retiring the save. The persisted deletion intent
// remains authoritative across a crash, including WAL recovery of either file.
async function beginMetadataDelete(dataRoot, directory, scope) {
  const stage = await stageStoragePath(dataRoot);
  const memory = join(directory, 'memory-v2.sqlite');
  const hasMemory = scope.runtimeId === 'agent-tavern' && syncFs.existsSync(memory);
  const hasStage = syncFs.existsSync(stage);
  if (!hasStage && !hasMemory) return;
  if (hasMemory) await checkedPath(memory);
  const db = openSqlite(hasMemory ? memory : stage); let began = false;
  const rollback = error => { if (began) { try { db.exec('ROLLBACK'); began = false; } catch (rollbackError) { error.rollbackError = rollbackError; } } };
  try {
    if (hasStage && hasMemory) db.prepare('ATTACH DATABASE ? AS stage').run(sqliteFilename(stage));
    db.exec('BEGIN IMMEDIATE'); began = true;
    if (hasMemory) {
      const key = memoryV2ScopeKey(scope);
      const tables = new Set(db.prepare("SELECT name FROM main.sqlite_master WHERE type='table'").all().map(row => row.name));
      for (const table of ['memory_archive_entries', 'memory_archive_edits', 'memory_archive_presentations', 'memory_archive_vectors'])
        if (tables.has(table)) db.prepare(`DELETE FROM main.${table} WHERE scope=?`).run(key);
    }
    if (hasStage) db.prepare(hasMemory ? 'DELETE FROM stage.objects WHERE owner=?' : 'DELETE FROM main.objects WHERE owner=?')
      .run(stageOwner(scope));
    return { commit() { db.exec('COMMIT'); began = false; }, rollback, close() { db.close(); } };
  } catch (error) { rollback(error); db.close(); throw error; }
}

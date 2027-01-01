import * as fs from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { checkedPath, createDiskOriginalReader, leaf, readBoundFile } from '../rph-0.2-real-host-files.mjs';
import { hostError, object } from '../batch1-02-host-support.mjs';
import { readStManagedSnapshot } from '../rph-0.2-session-management-service.mjs';
import { stBranchHeader } from '../st-history.mjs';
import { readStSessionEnvelope } from '../st-session-envelope.mjs';
import { versionIdentity } from '../st-save-definition.mjs';
import { createPublishedStCards02, stPlaySourceVersion } from '../rph-0.2-card-working-copy.mjs';
import { importedSwipeSource, projectExternalChat } from '../../compatibility/external-chat-migration/index.mjs';
import { compileStShellCard } from '../../compatibility/st-shell-session.mjs';
import { resolveCardRuntimeFamily } from '../../compatibility/clean-room-runtime-family.mjs';
import { compileDeclarativeShellCard } from '../../compatibility/st-compat/declarative-shell-card.mjs';
import { validateStChat } from '../../compatibility/portable-st-native.mjs';
import { createSessionStore } from '../../agent-tavern-runtime/store.mjs';
import { sessionFile } from '../../agent-tavern-runtime/session-files.mjs';
import { identifier } from '../../agent-tavern-runtime/protocol.mjs';

const conflict = () => hostError('MIGRATION_CONFLICT', '目标会话已存在或正在使用，请更换根会话 ID 后重新预览');
const stale = () => hostError('MIGRATION_TARGET_STALE', '目标作品或存储位置已改变，请重新预览');
const invalid = () => hostError('MIGRATION_TARGET', '未找到对应的已发布作品或原生存档端口');
const mismatch = () => hostError('MIGRATION_READBACK', '迁入存档读回与计划不一致，已停止激活');
const collisions = new Set(['BACKUP_CONFLICT', 'SESSION_EXISTS', 'ST_SAVE_EXISTS', 'EEXIST']);

export function validateWork({ runtimeId, workId }) {
  if (!['sillytavern', 'agent-tavern'].includes(runtimeId)) throw invalid();
  leaf(workId);
  if (runtimeId === 'sillytavern') {
    if (!workId.endsWith('.png')) throw invalid();
  } else identifier(workId);
  return { runtimeId, workId };
}

function compiledTarget(workId, card, revision, source) {
  const compile = resolveCardRuntimeFamily(card) === 'declarative-card' ? compileDeclarativeShellCard : compileStShellCard;
  const compiled = compile({ input: card });
  return { workId, source, revision, initialState: compiled.initialState, characterName: compiled.card.data.name };
}

// 与新开局同读正式头。提交复核时也要读取当前版本，不能按计划中的旧号回看。
export function stPublicationTarget(publication) {
  return async ({ workId }) => {
    let head;
    try { head = await publication.read(workId); }
    catch (error) { if (error.code === 'NATIVE_EDIT_CONFLICT') throw stale(); throw error; }
    const target = compiledTarget(workId, head.card, head.revision, head.sourceRevision);
    if (head.version != null) target.definitionVersion = head.version;
    return target;
  };
}

// 未接入正式版本库的宿主仍用原游玩源。
export function publishedTarget(dataRoot, charactersRoot) {
  const persistenceRoot = join(dataRoot, 'rph-0.2');
  const published = createPublishedStCards02({ persistenceRoot, readOriginal: createDiskOriginalReader({ stCharactersRoot: charactersRoot }) });
  return async scope => {
    const version = () => stPlaySourceVersion({ charactersRoot, persistenceRoot, workId: scope.workId });
    const source = await version();
    const { card, revision } = await published.read(scope);
    if (!equal(source, await version())) throw stale();
    return compiledTarget(scope.workId, card, revision, source);
  };
}

async function binding(ports, target) {
  const scope = validateWork(target);
  if (scope.runtimeId === 'sillytavern') {
    if (!ports.stShell?.restoreSaved || !ports.readStTarget) throw invalid();
    const card = await ports.readStTarget(scope);
    if (card?.workId !== scope.workId || !object(card.initialState) || card.revision == null) throw invalid();
    return { st: true, version: structuredClone(card), directory: await checkedPath(join(ports.dataRoot, 'native', 'st-shell-sessions')) };
  }
  const store = await ports.agentStoreFor?.(scope);
  if (store?.pack?.id !== scope.workId || !store.restoreSavedSession) throw invalid();
  const directory = await checkedPath(store.directory);
  const rel = relative(ports.dataRoot, directory);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw invalid();
  return { st: false, version: store.pack.version, directory, store };
}

async function exists(path) {
  await checkedPath(path);
  try { await fs.lstat(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function vacant(owner, id) {
  const prefix = join(owner.directory, leaf(id));
  if (await exists(prefix + '.json') || !owner.st && await exists(prefix + '.at.sqlite')) throw conflict();
}

function stateSource({ latestState, messages }) {
  if (latestState == null) return { kind: 'target-initial' };
  // The inspector retains the selected snapshot object, even when two floors have identical values.
  const source = messages.findLast(row => row.state === latestState);
  return source ? { kind: 'message', floor: source.floor } : { kind: 'chat-metadata' };
}

// Each external branch is a complete history. Record its local neighbours,
// not a cut through the parent's messages or an external branch identifier.
function stImportTree(branches) {
  const group = randomUUID(), members = new Map();
  for (const { session } of branches) {
    const target = session.scope.sessionId;
    const parent = session.nativeSave.records[0].chat_metadata.rph_st_shell.parentSessionId ?? null;
    members.set(target, { group, target, parent, children: [] });
  }
  for (const { target, parent } of members.values()) {
    if (parent !== null) members.get(parent).children.push(target);
  }
  return members;
}

export async function planChat(ports, inspected, target) {
  const owner = await binding(ports, target);
  const { runtimeId, workId } = target;
  const sessionId = identifier(target.sessionId ?? randomUUID());
  const plan = projectExternalChat(inspected, { workspaceId: ports.workspaceId, runtimeId, workId, sessionId,
    ...(owner.st ? { initialState: owner.version.initialState, characterName: owner.version.characterName } : { pack: owner.store.pack }) });
  const ids = new Set();
  const branches = [];
  const members = owner.st && plan.branches.length > 1 ? stImportTree(plan.branches) : undefined;
  const sources = new Map(inspected.branches.map(branch => [branch.id, branch]));
  for (const { sourceBranchId, session, memory, warnings } of plan.branches) {
    const id = session.scope.sessionId;
    if (ids.has(id.toLowerCase())) throw conflict();
    ids.add(id.toLowerCase());
    await vacant(owner, id);
    if (owner.st) {
      const { records, jsonl } = session.nativeSave;
      records[0] = stBranchHeader(readStManagedSnapshot(session), records[0]);
      // Only this projection owns the local ids. Never import a guard from the input.
      const metadata = records[0].chat_metadata;
      metadata.rph_st_external_history = { version: 1,
        messageIds: records.slice(1).map(row => row.extra.world_runtime_message_id),
        ...(metadata.rph_st_shell.authorNote && { authorNote: true }) };
      // An empty note can still disable both adjacent worldbook positions.
      if (metadata.note_interval === 0 && !metadata.rph_st_shell.authorNote)
        metadata.rph_st_shell.authorNote = { enabled: false };
      if (members) records[0].chat_metadata.rph_st_import = members.get(id);
      const version = owner.version.definitionVersion;
      if (version != null) records[0].chat_metadata.rph_st_card_sync = { version, bookSource: versionIdentity(version) };
      const receipt = importedSwipeSource(sources.get(sourceBranchId), owner.version.initialState);
      if (receipt) {
        const { world_runtime_message_id: messageId, swipes, swipe_id: selected } = records.at(-1).extra;
        const origin = typeof owner.version.source === 'string' ? owner.version.source : JSON.stringify(owner.version.source);
        records[0].chat_metadata.rph_st_swipe = (version || origin) && !receipt.invalid
          ? { version: 1, work: workId, target: id, messageId, floor: records.length - 1, count: swipes.length,
            selected, revision: 0, source: version ? { version } : { origin }, ...receipt }
          : { version: 1, invalid: true, messageId };
      }
      // 新计划的 JSONL 已逐行校验，只替换首行，保留全部原生消息行。
      session.nativeSave.jsonl = JSON.stringify(records[0]) + jsonl.slice(jsonl.indexOf('\n'));
      // Activation only opens the chosen branch. Its siblings must be usable too.
      try { readStSessionEnvelope(session); }
      catch (error) {
        if (error.code !== 'BACKUP_STRUCTURE') throw error;
        const position = `分支清单第 ${branches.length + 1} 项`;
        if (records.length === 1) throw hostError('MIGRATION_INPUT', `${position}没有消息，请核对原文件后重新预览`);
        const floor = records.findIndex(({ mes, extra }) => extra?.swipes && extra.swipes[extra.swipe_id] !== mes);
        if (floor > 0) throw hostError('MIGRATION_INPUT', `${position}第 ${floor} 楼正文与选中的候选不一致，请核对原文件后重新预览`);
        throw error;
      }
    }
    const head = owner.st ? session.nativeSave.records[0].chat_metadata.rph_st_shell : session.nativeSave;
    branches.push({ branchId: sourceBranchId, sessionId: id, parentSessionId: head.parentSessionId ?? null,
      revision: head.revision, warnings, stateSource: stateSource(sources.get(sourceBranchId)),
      ...(memory ? { memory: { action: memory.canRebuild ? 'rebuild' : 'import', count: memory.suggestions.length } } : {}) });
  }
  return { owner, plan, view: { runtimeId, workId, activeSessionId: plan.activeSessionId, branches } };
}

async function diskRecord(owner, session, reader) {
  const id = session.scope.sessionId;
  const path = owner.st ? join(owner.directory, leaf(id) + '.json') : sessionFile(owner.directory, id);
  await checkedPath(path);
  if (owner.st) {
    const saved = JSON.parse((await readBoundFile(owner.directory, id + '.json')).toString('utf8'));
    validateStChat(saved.nativeSave, saved.scope);
    if (!equal(saved, session) || !equal(readStManagedSnapshot(saved), readStManagedSnapshot(session))) throw mismatch();
  } else {
    // 新 reader 没有写入 owner 的热头，经过正式 SQLite/JSON 版本、楼层和状态链检查。
    const cold = (reader ?? createSessionStore({ directory: owner.directory, pack: owner.store.pack })).read(id);
    const { provisionalEntities, ...save } = cold;
    if (!equal(save, session.nativeSave)) throw mismatch();
  }
}

async function stamp(path) {
  const stat = await fs.lstat(await checkedPath(path), { bigint: true });
  if (!stat.isFile()) throw mismatch();
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs];
}

async function archive(ports, inspected, view, undo) {
  const root = await checkedPath(join(ports.dataRoot, 'rph-0.2', 'external-migration', 'originals'));
  await fs.mkdir(root, { recursive: true });
  const archiveId = randomUUID(), name = archiveId + '.json', path = await checkedPath(join(root, name));
  const value = { schema: 'external-chat-original@1', workspaceId: ports.workspaceId, runtimeId: view.runtimeId,
    workId: view.workId, branches: view.branches.map(({ branchId, sessionId }) => ({ branchId, sessionId })),
    source: inspected.preservedUnsupported.source };
  const handle = await fs.open(path, 'wx', 0o600);
  try {
    const created = await handle.stat({ bigint: true });
    undo.push(async () => {
      const [dev, ino] = await stamp(path);
      if (created.dev !== dev || created.ino !== ino) throw mismatch();
      await fs.chmod(path, 0o600); await fs.unlink(path);
    });
    await handle.writeFile(JSON.stringify(value)); await handle.sync();
  }
  finally { await handle.close(); }
  await fs.chmod(path, 0o400);
  if (!equal(JSON.parse((await readBoundFile(root, name)).toString('utf8')), value)) throw mismatch();
  return archiveId;
}

async function restoreOne(ports, owner, session, undo) {
  const { sessionId, workId } = session.scope;
  await vacant(owner, sessionId);
  let written = false;
  try {
    if (owner.st) {
      // 此处只绑定已有卡，不能让备份恢复路径安装或覆盖另一张卡。
      await ports.stShell.restoreSaved({ id: workId, sessions: [session] }, { restoreCard: async () => ({ workId }) });
    } else await owner.store.restoreSavedSession(session);
    written = true;
  } catch (error) {
    if (collisions.has(error.code)) throw conflict();
    // owner 可能在原子改名后、返回前失败。仅接管确实与本次计划一致的新档。
    const prefix = join(owner.directory, sessionId);
    if (await exists(prefix + '.json') || !owner.st && await exists(prefix + '.at.sqlite')) {
      await diskRecord(owner, session);
      written = true;
    }
    throw error;
  } finally {
    if (written) {
      const file = owner.st ? join(owner.directory, sessionId + '.json') : sessionFile(owner.directory, sessionId);
      const identity = await stamp(file);
      undo.push(async () => {
        if (!equal(identity, await stamp(file))) throw mismatch();
        await fs.unlink(file);
      });
    }
  }
}

export async function commitChat(ports, inspected, prepared, authorize) {
  const { owner, view, plan } = prepared;
  const target = { runtimeId: view.runtimeId, workId: view.workId };
  const manager = ports.sessionManagement;
  if (!manager?.switchBranch || !manager.readActive) throw invalid();
  const verify = async () => {
    await authorize();
    const current = await binding(ports, target);
    if (current.directory !== owner.directory || !equal(current.version, owner.version) ||
        !owner.st && current.store !== owner.store) throw stale();
  };
  await verify();
  const previous = await manager.readActive({ workId: view.workId });
  for (const row of view.branches) await vacant(owner, row.sessionId);
  const undo = [];
  let switching = false, archiveId;
  const result = { ...view, branches: structuredClone(view.branches) };
  const handoffs = [];
  try {
    archiveId = await archive(ports, inspected, view, undo);
    for (const { session } of plan.branches) await restoreOne(ports, owner, session, undo);
    const reader = !owner.st && createSessionStore({ directory: owner.directory, pack: owner.store.pack });
    for (const [i, { session, memory }] of plan.branches.entries()) {
      try { await diskRecord(owner, session, reader); }
      catch (cause) { throw Object.assign(mismatch(), { cause }); }
      if (memory) {
        const handoffId = randomUUID(), id = session.scope.sessionId;
        result.branches[i].handoffId = handoffId;
        handoffs.push({ handoffId, scope: session.scope, memory, store: owner.store, fence: owner.store.fence(id) });
      }
    }
    await verify();
    if (!equal(previous, await manager.readActive({ workId: view.workId }))) throw stale();
    const active = view.branches.find(row => row.sessionId === view.activeSessionId);
    switching = true;
    const activated = await manager.switchBranch({ ...target, sessionId: active.sessionId, expectedRevision: active.revision });
    if (activated?.sessionId !== active.sessionId || activated.workId !== target.workId || activated.runtimeId !== target.runtimeId) throw mismatch();
  } catch (error) {
    if (switching) {
      // 外层端口可能在指针已提交、清退旧 owner 时才报错，不能删除已激活的有效会话。
      let current;
      try { current = await manager.readActive({ workId: view.workId }); }
      catch (cause) {
        throw Object.assign(hostError('MIGRATION_ACTIVATION_UNKNOWN', '分支均已写入，激活结果无法确认，请先刷新存档列表，勿重复导入'), { cause });
      }
      if (current?.sessionId === view.activeSessionId && current.runtimeId === view.runtimeId)
        return { result: { ...result, archiveId, activationWarning: true }, handoffs };
    }
    const failures = [];
    for (const remove of undo.reverse()) {
      try { await remove(); } catch (cause) { failures.push(cause); }
    }
    if (failures.length) throw Object.assign(hostError('MIGRATION_ROLLBACK', '文件已变化或清理失败，请停止重试并由宿主核对本批存档'), { cause: failures });
    throw error;
  }
  return { result: { ...result, archiveId }, handoffs };
}

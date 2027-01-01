import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { containsPath, releasePath } from './layout.mjs';
import { createProgramRecoveryChild } from './normal-program-recovery.mjs';

const FORMAT = 'roleplay-harness-data-snapshot@1';
const OPERATION_FORMAT = 'roleplay-harness-data-recovery-operation@1';
const STATE_FORMAT = 'roleplay-harness-data-recovery-state@1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (code, message) => Object.assign(new Error(message), { code });
const invalid = message => fail('DESKTOP_DATA_RECOVERY_INPUT', message);
function note(error, phase, secondary) {
  try { (error.dataRecoveryDiagnostics ??= []).push({ phase, error: secondary }); } catch {}
}
function requireId(id) { if (typeof id !== 'string' || !UUID.test(id)) throw invalid('只接受当前service公告的备份UUID。'); return id; }
async function ordinary(path, kind, io) {
  const stat = await io.lstat(path);
  if (stat.isSymbolicLink() || !(kind === 'directory' ? stat.isDirectory() : stat.isFile())
    || resolve(await io.realpath(path)) !== resolve(path)) throw fail('DESKTOP_DATA_RECOVERY_PATH', '数据恢复只接受准确普通路径，不跟随链接或reparse。');
  return stat;
}
async function ancestors(path, io) {
  let current = resolve(path);
  while (true) {
    await ordinary(current, 'directory', io);
    const parent = dirname(current); if (parent === current) return; current = parent;
  }
}
async function assertAbsent(path, io) {
  try { await io.lstat(path); throw fail('DESKTOP_DATA_RECOVERY_EXISTS', '新备份或恢复代际已经存在，未覆盖。'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
async function flushFile(path, io) {
  let handle, primary;
  try { handle = await io.open(path, 'r+'); await handle.sync(); } catch (error) { primary = error; }
  if (handle) try { await handle.close(); } catch (error) { if (primary) note(primary, 'file-close', error); else primary = error; }
  if (primary) throw primary;
}
async function writeReceipt(path, value, io) {
  let handle, primary;
  try { handle = await io.open(path, 'wx', 0o600); await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); }
  catch (error) { primary = error; }
  if (handle) try { await handle.close(); } catch (error) { if (primary) note(primary, 'receipt-close', error); else primary = error; }
  if (primary) throw primary;
}
async function writeFinalReceipt(path, value, io, pendingPath = `${path}.pending`) {
  await writeReceipt(pendingPath, value, io); await io.rename(pendingPath, path);
}
async function contentDigest(path, io) {
  const digest = createHash('sha256'), buffer = Buffer.allocUnsafe(65536); let handle, primary;
  try {
    handle = await io.open(path, 'r');
    while (true) { const { bytesRead } = await handle.read(buffer, 0, buffer.length, null); if (!bytesRead) break; digest.update(buffer.subarray(0, bytesRead)); }
  } catch (error) { primary = error; }
  if (handle) try { await handle.close(); } catch (error) { if (primary) note(primary, 'digest-close', error); else primary = error; }
  if (primary) throw primary;
  return digest.digest('hex');
}
async function inventory(root, name, io) {
  await ancestors(root, io);
  const rows = [];
  async function walk(directory, prefix) {
    const names = (await io.readdir(directory)).sort();
    for (const name of names) {
      const path = prefix ? `${prefix}/${name}` : name;
      const absolute = releasePath(root, path), stat = await io.lstat(absolute);
      if (stat.isDirectory()) {
        await ordinary(absolute, 'directory', io); rows.push({ root: nameOfRoot, path, kind: 'directory' }); await walk(absolute, path);
      } else {
        await ordinary(absolute, 'file', io);
        if (!Number.isSafeInteger(stat.size) || stat.size < 0) throw invalid('数据文件大小无效。');
        rows.push({ root: nameOfRoot, path, kind: 'file', bytes: stat.size, sha256: await contentDigest(absolute, io) });
      }
    }
  }
  const nameOfRoot = name; await walk(root, ''); return rows;
}
async function copyInventory(source, target, rows, io) {
  await assertAbsent(target, io); await ancestors(dirname(target), io); await io.mkdir(target, { mode: 0o700 });
  for (const row of rows) {
    const from = releasePath(source, row.path), to = releasePath(target, row.path);
    if (row.kind === 'directory') { await ordinary(from, 'directory', io); await io.mkdir(to, { mode: 0o700 }); }
    else {
      if ((await ordinary(from, 'file', io)).size !== row.bytes || await contentDigest(from, io) !== row.sha256) throw fail('DESKTOP_DATA_RECOVERY_CHANGED', '停机围栏内数据文件内容发生变化，未采用此备份。');
      await io.copyFile(from, to, constants.COPYFILE_EXCL); await flushFile(to, io);
      if ((await ordinary(to, 'file', io)).size !== row.bytes || await contentDigest(to, io) !== row.sha256) throw fail('DESKTOP_DATA_RECOVERY_CHANGED', '复制后的完整文件内容不一致。');
    }
  }
}
const summary = receipt => ({ id: receipt.snapshotId, createdAt: receipt.createdAt, status: 'complete',
  files: receipt.entries.filter(row => row.kind === 'file').length,
  bytes: receipt.entries.reduce((sum, row) => sum + (row.bytes ?? 0), 0) });

/** Full normal data recovery; the caller owns actual stopped-process exclusion and compatibility. */
export function createNormalDataRecovery({ localAppData, snapshotStoreRoot, installationRollback: programConfig }, {
  fileSystem: io = fs, withDataStopped, confirmSnapshotCompatibility, confirmSafeRecovery, uuid = randomUUID, now = () => new Date().toISOString(),
  installationRollback: programDependencies,
} = {}) {
  if (!isAbsolute(localAppData ?? '') || !isAbsolute(snapshotStoreRoot ?? '')) throw invalid('正常LocalAppData和备份私有根必须明确。');
  const roots = { data: join(resolve(localAppData), 'RoleplayHarness', 'data'), shell: join(resolve(localAppData), 'RoleplayHarness', 'shell') };
  const store = resolve(snapshotStoreRoot);
  for (const root of Object.values(roots)) if (containsPath(root, store) || containsPath(store, root)) throw invalid('备份根不得覆盖或包含当前数据根。');
  if (programConfig !== undefined && Object.values(roots).some(root => !programConfig?.protectedDataRoots?.some(path => typeof path === 'string' && resolve(path) === root))) {
    throw invalid('程序恢复保护根必须包含本服务实际data和shell两根。');
  }
  if (typeof programConfig?.operationRoot === 'string' && (containsPath(store, programConfig.operationRoot) || containsPath(programConfig.operationRoot, store))) {
    throw invalid('程序操作记录与数据备份库存必须使用互不包含的私有根。');
  }
  const program = programConfig === undefined ? undefined : createProgramRecoveryChild(programConfig, { ...programDependencies, fileSystem: io });
  let pending = null, unresolved = null;
  const capabilities = { createSnapshot: typeof withDataStopped === 'function',
    restoreSnapshot: typeof withDataStopped === 'function' && typeof confirmSnapshotCompatibility === 'function' };
  const leased = (operation, action) => {
    if (typeof withDataStopped !== 'function') throw fail('DESKTOP_DATA_STOP_REQUIRED', '先由正常运行owner确认所有进程退出，再执行数据动作。');
    if (pending) throw fail('DESKTOP_DATA_RECOVERY_BUSY', '已有数据动作正在执行，未重复提交。');
    const token = {}; pending = token;
    return Promise.resolve().then(() => withDataStopped({ dataRoot: roots.data, shellRoot: roots.shell, operation }, async () => {
      await hydrate();
      if (unresolved && operation !== 'resolve-data-recovery') throw unresolved.error;
      return action();
    }))
      .finally(() => { if (pending === token) pending = null; });
  };
  const operationScope = (snapshotId, generation) => ({ snapshotId, generation, recoveryId: `restore-${generation}`,
    dataRoot: roots.data, shellRoot: roots.shell });
  const expectedStates = generation => ['data', 'shell'].map(key => ({ key, current: roots[key],
    stage: `${roots[key]}.restore-${generation}`, preserved: `${roots[key]}.before-restore-${generation}` }));
  const uncertainRecovery = states => ({ originalRestored: false, stateUnknown: true,
    locations: states.flatMap(state => [{ root: state.key, originalAt: state.current, snapshotAt: state.stage },
      { root: state.key, originalAt: state.preserved, snapshotAt: state.current }]) });
  function validateOperation(value, snapshotId, generation) {
    const scope = operationScope(snapshotId, generation);
    if (value.format !== OPERATION_FORMAT || Object.entries(scope).some(([key, expected]) => value[key] !== expected)
      || !isDeepStrictEqual(value.locations, expectedStates(generation))) throw invalid('恢复意图的代际、两根或保留位置不符，保留现场。');
    return scope;
  }
  async function readRecord(path) {
    try { await ordinary(path, 'file', io); return JSON.parse(await io.readFile(path, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  function validateState(value, scope, kind) {
    if (value.format !== STATE_FORMAT || value.kind !== kind
      || Object.entries(scope).some(([key, expected]) => value[key] !== expected)) throw invalid('恢复状态回执的代际或两根不符。');
  }
  function validateCommittedResult(value, scope) {
    validateState(value, scope, 'restored');
    if (value.restored !== true || value.started !== false || value.preservedDataRoot !== expectedStates(scope.generation)[0].preserved
      || value.preservedShellRoot !== expectedStates(scope.generation)[1].preserved
      || typeof value.dataCompatibilityEvidence !== 'string' || !value.dataCompatibilityEvidence.trim()) throw invalid('成功恢复回执缺准确提交证据。');
  }
  async function hydrate() {
      const previous = unresolved;
      try { await ancestors(store, io); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
      for (const snapshotId of (await io.readdir(store)).sort()) {
        requireId(snapshotId); const container = join(store, snapshotId); await ancestors(container, io);
        for (const name of (await io.readdir(container)).sort()) {
          const match = /^OPERATION-([0-9a-f-]+)\.json$/i.exec(name); if (!match) continue;
          const generation = requireId(match[1]), operationPath = join(container, name);
          const intent = await readRecord(operationPath), scope = validateOperation(intent, snapshotId, generation);
          const restored = await readRecord(join(container, `RESTORE-${generation}.json`));
          if (restored) {
            validateCommittedResult(restored, scope);
            continue;
          }
          const resolved = await readRecord(join(container, `RESOLVED-${generation}.json`));
          if (resolved) {
            validateState(resolved, scope, 'resolved');
            if (resolved.safe !== true || typeof resolved.evidence !== 'string' || !resolved.evidence.trim()) throw invalid('安全退休回执缺原owner证据。');
            continue;
          }
          const diagnostic = await readRecord(join(container, `DIAGNOSTIC-${generation}.json`));
          if (diagnostic) validateState(diagnostic, scope, 'diagnostic');
          if (diagnostic?.committed === true) validateCommittedResult(diagnostic.result, scope);
          if (previous?.id === scope.recoveryId) { unresolved = previous; return; }
          const error = fail(typeof diagnostic?.code === 'string' ? diagnostic.code : 'DESKTOP_DATA_RECOVERY_UNRESOLVED', '存在尚未持久退休的恢复意图，请由正常owner核定。');
          const recovery = diagnostic?.originalRestored === true ? { originalRestored: true, stateUnknown: false,
            locations: intent.locations.map(state => ({ root: state.key, originalAt: state.current, snapshotAt: state.stage })) }
            : uncertainRecovery(intent.locations);
          Object.assign(error, { recoveryId: scope.recoveryId, dataRecovery: recovery, operationPath,
            ...(diagnostic?.committed === true ? { committed: true } : {}) });
          unresolved = { id: scope.recoveryId, error, recovery, scope, container, operationPath,
            ...(diagnostic?.committed === true ? { committed: true, result: diagnostic.result } : {}) }; return;
        }
      }
      unresolved = null;
  }
  async function retainFailure(error, state, { recovery = uncertainRecovery(expectedStates(state.scope.generation)), result } = {}) {
    const committed = result?.restored === true;
    unresolved = { ...state, error, recovery, id: state.scope.recoveryId, ...(committed ? { committed: true, result } : {}) };
    try { error.recoveryId = unresolved.id; error.operationPath = state.operationPath; error.dataRecovery ??= recovery; } catch {}
    try { await writeFinalReceipt(join(state.container, `DIAGNOSTIC-${state.scope.generation}.json`), {
      format: STATE_FORMAT, kind: 'diagnostic', ...state.scope, code: typeof error.code === 'string' ? error.code : 'DESKTOP_DATA_RECOVERY_UNRESOLVED', committed,
      originalRestored: recovery.originalRestored === true,
      ...(committed ? { result } : {}),
    }, io); } catch (secondary) { note(error, 'persist-recovery-diagnostic', secondary); }
  }
  async function inspect(snapshotId) {
    const container = join(store, requireId(snapshotId)); await ancestors(container, io);
    const path = join(container, 'SNAPSHOT.json'); await ordinary(path, 'file', io);
    const receipt = JSON.parse(await io.readFile(path, 'utf8'));
    if (receipt.format !== FORMAT || receipt.snapshotId !== snapshotId || receipt.dataRoot !== roots.data || receipt.shellRoot !== roots.shell
      || typeof receipt.createdAt !== 'string' || !Number.isFinite(Date.parse(receipt.createdAt)) || !Array.isArray(receipt.entries)) throw invalid('备份回执不属于当前两个数据根。');
    const seen = new Set();
    for (const row of receipt.entries) {
      if (!['data', 'shell'].includes(row.root) || !['directory', 'file'].includes(row.kind)) throw invalid('备份清单包含未知类型。');
      releasePath(container, row.path);
      const key = `${row.root}/${row.path}`.toLowerCase();
      if (seen.has(key) || (row.kind === 'file' && (!Number.isSafeInteger(row.bytes) || row.bytes < 0 || !/^[0-9a-f]{64}$/.test(row.sha256)))) throw invalid('备份清单重复、大小或内容digest无效。');
      seen.add(key);
    }
    const actual = [];
    for (const key of ['data', 'shell']) actual.push(...await inventory(join(container, key), key, io));
    if (!isDeepStrictEqual(actual, receipt.entries)) throw fail('DESKTOP_DATA_SNAPSHOT_CHANGED', '备份实际库存与完成回执不同，未恢复。');
    const contents = (await io.readdir(container)).sort();
    for (const name of contents) {
      if (['SNAPSHOT.json', 'data', 'shell'].includes(name)) continue;
      const match = /^(?:RESTORE|OPERATION|RESOLVED|DIAGNOSTIC)-([0-9a-f-]+)\.json(?:\.pending(?:-[0-9a-f-]+)?)?$/i.exec(name);
      if (!match || !UUID.test(match[1])) throw invalid('完成备份含清单之外的目标。');
      const pendingId = /\.pending-(.+)$/i.exec(name); if (pendingId && !UUID.test(pendingId[1])) throw invalid('恢复回执pending代际无效。');
      await ordinary(join(container, name), 'file', io);
    }
    return { receipt, container };
  }
  return Object.freeze({
    ...(program ? { installationRollback: program } : {}),
    async describe() { await hydrate(); return { dataRoot: roots.data, shellRoot: roots.shell, snapshotStoreRoot: store,
      capabilities: { ...capabilities, ...(unresolved ? { createSnapshot: false, restoreSnapshot: false } : {}) },
      ...(unresolved ? { recoveryState: { needsRecovery: true, recoveryId: unresolved.id, code: unresolved.error.code,
        recovery: structuredClone(unresolved.recovery), ...(unresolved.committed ? { committed: true, result: structuredClone(unresolved.result) } : {}) } } : {}) }; },
    async listSnapshots() {
      try { await ancestors(store, io); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
      const result = [];
      for (const id of (await io.readdir(store)).sort()) {
        if (!UUID.test(id)) throw invalid('备份私有根出现未知目录，请保留现场。');
        try { result.push(summary((await inspect(id)).receipt)); }
        catch (error) { result.push({ id, status: 'incomplete', code: error.code ?? 'DESKTOP_DATA_SNAPSHOT_INVALID' }); }
      }
      return result.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
    },
    async createSnapshot() {
      return leased('create-data-snapshot', async () => {
        const snapshotId = requireId(uuid()), container = join(store, snapshotId), entries = [];
        await ancestors(dirname(store), io);
        try { await io.mkdir(store, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
        await ancestors(store, io); await assertAbsent(container, io);
        for (const key of ['data', 'shell']) entries.push(...await inventory(roots[key], key, io));
        await io.mkdir(container, { mode: 0o700 });
        try {
          for (const key of ['data', 'shell']) await copyInventory(roots[key], join(container, key), entries.filter(row => row.root === key), io);
          const createdAt = now(); if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) throw invalid('备份时间无效。');
          const receipt = { format: FORMAT, snapshotId, createdAt, dataRoot: roots.data, shellRoot: roots.shell, entries };
          const final = join(container, 'SNAPSHOT.json'), pending = `${final}.pending`;
          await writeReceipt(pending, receipt, io); await io.rename(pending, final);
          const verified = await inspect(snapshotId);
          return { ...summary(verified.receipt), completed: true, consistentStopped: true };
        } catch (error) { try { error.partialSnapshotRoot = container; } catch {} throw error; }
      });
    },
    async restoreSnapshot({ snapshotId, confirmed } = {}) {
      requireId(snapshotId);
      if (confirmed !== true) throw fail('DESKTOP_DATA_CONFIRM_REQUIRED', '恢复需要用户明确确认保留当前数据。');
      if (typeof confirmSnapshotCompatibility !== 'function') throw fail('DESKTOP_DATA_COMPATIBILITY_REQUIRED', '缺正常数据owner的兼容判定，不恢复。');
      return leased('restore-data-snapshot', async () => {
        const { receipt, container } = await inspect(snapshotId);
        const compatibility = await confirmSnapshotCompatibility({ snapshotId, dataRoot: roots.data, shellRoot: roots.shell, receipt });
        if (compatibility?.compatible !== true || compatibility.snapshotId !== snapshotId || compatibility.dataRoot !== roots.data
          || compatibility.shellRoot !== roots.shell || typeof compatibility.evidence !== 'string' || !compatibility.evidence.trim()) throw fail('DESKTOP_DATA_COMPATIBILITY_REQUIRED', '此备份的当前数据兼容性尚未确认，不改变原档。');
        for (const key of ['data', 'shell']) await inventory(roots[key], key, io);
        const generation = requireId(uuid()), states = expectedStates(generation).map(state => ({ ...state, oldMoved: false, promoted: false }));
        for (const state of states) { await assertAbsent(state.stage, io); await assertAbsent(state.preserved, io); }
        try { for (const state of states) await copyInventory(join(container, state.key), state.stage, receipt.entries.filter(row => row.root === state.key), io); }
        catch (error) { try { error.dataRecovery = { originalRestored: true, locations: states.map(state => ({ root: state.key, originalAt: state.current, snapshotAt: state.stage })) }; } catch {} throw error; }
        const scope = operationScope(snapshotId, generation), operationPath = join(container, `OPERATION-${generation}.json`);
        const operationState = { scope, container, operationPath };
        try { await writeFinalReceipt(operationPath, { format: OPERATION_FORMAT, ...scope, locations: expectedStates(generation) }, io); }
        catch (error) { try { error.dataRecovery = { originalRestored: true, locations: states.map(state => ({ root: state.key, originalAt: state.current, snapshotAt: state.stage })) }; } catch {} throw error; }
        try {
          for (const state of states) { await io.rename(state.current, state.preserved); state.oldMoved = true; }
          for (const state of states) { await io.rename(state.stage, state.current); state.promoted = true; }
        } catch (error) {
          const recovery = { originalRestored: true, locations: [] };
          for (const state of [...states].reverse()) {
            try {
              if (state.promoted) { await io.rename(state.current, state.stage); state.promoted = false; }
              if (state.oldMoved) { await io.rename(state.preserved, state.current); state.oldMoved = false; }
            } catch (secondary) { recovery.originalRestored = false; note(error, `restore-original-${state.key}`, secondary); }
            recovery.locations.push({ root: state.key, originalAt: state.oldMoved ? state.preserved : state.current,
              snapshotAt: state.promoted ? state.current : state.stage });
          }
          try { error.dataRecovery = recovery; } catch {}
          await retainFailure(error, operationState, { recovery }); throw error;
        }
        // Both promotions completed: logging failure is now a committed result, not a reason
        // to move the restored data back or automatically repeat the operation.
        const result = { format: STATE_FORMAT, kind: 'restored', ...scope, restored: true, started: false, dataCompatibilityEvidence: compatibility.evidence,
          preservedDataRoot: states[0].preserved, preservedShellRoot: states[1].preserved };
        const resultPath = join(container, `RESTORE-${generation}.json`), pendingPath = `${resultPath}.pending`;
        try { await writeReceipt(pendingPath, result, io); await io.rename(pendingPath, resultPath); }
        catch (error) { try { error.committed = true; error.dataRecoveryResult = result; error.pendingReceiptPath = pendingPath; } catch {}
          await retainFailure(error, operationState, { result }); throw error; }
        return result;
      });
    },
    ...(typeof confirmSafeRecovery === 'function' ? { async resolveRecovery({ recoveryId } = {}) {
      await hydrate();
      if (!unresolved || recoveryId !== unresolved.id) throw invalid('只有当前未决恢复代际可请求正常owner核定。');
      return leased('resolve-data-recovery', async () => {
        const state = unresolved;
        const result = await confirmSafeRecovery({ recoveryId, dataRoot: roots.data, shellRoot: roots.shell, recovery: structuredClone(state.recovery) });
        if (result?.safe !== true || result.recoveryId !== recoveryId || result.dataRoot !== roots.data || result.shellRoot !== roots.shell
          || typeof result.evidence !== 'string' || !result.evidence.trim()) throw fail('DESKTOP_DATA_RECOVERY_UNRESOLVED', '正常owner尚未确认该代际安全，保留原错误与位置。');
        const resolutionPath = join(state.container, `RESOLVED-${state.scope.generation}.json`);
        try { await assertAbsent(resolutionPath, io); await writeFinalReceipt(resolutionPath, {
          format: STATE_FORMAT, kind: 'resolved', ...state.scope, safe: true, evidence: result.evidence,
        }, io, `${resolutionPath}.pending-${requireId(uuid())}`); } catch (secondary) { note(state.error, 'persist-safe-resolution', secondary); throw state.error; }
        if (unresolved === state) unresolved = null;
        return { resolved: true, recoveryId, evidence: result.evidence };
      });
    } } : {}),
  });
}

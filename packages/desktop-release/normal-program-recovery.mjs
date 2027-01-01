import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { containsPath, PRODUCT } from './layout.mjs';
import { inspectPreviousInstallation, restorePreviousInstallation, installationRollbackFailureEvidence } from './installation-rollback.mjs';

const FORMAT = 'roleplay-harness-program-recovery@1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (code, message) => Object.assign(new Error(message), { code });
const invalid = message => fail('DESKTOP_ROLLBACK_INPUT', message);
const codeOf = error => typeof error?.code === 'number' && Number.isSafeInteger(error.code) ? String(error.code)
  : typeof error?.code === 'string' && /^[A-Za-z0-9_]{1,80}$/.test(error.code) ? error.code : 'DESKTOP_ROLLBACK_UNRESOLVED';
const cause = (error, message) => error ? { code: codeOf(error), message } : undefined;
const validId = value => { if (typeof value !== 'string' || !UUID.test(value)) throw invalid('程序恢复只接受当前操作UUID。'); return value; };

/** Optional child of the existing normal recovery service; no runtime, process or registry ownership. */
export function createProgramRecoveryChild(config, { fileSystem: io = fs, withInstallationStopped,
  installationRegistration, confirmSafeRecovery, uuid = randomUUID } = {}) {
  if (!config || !isAbsolute(config.installationRoot ?? '') || !isAbsolute(config.operationRoot ?? '')
    || !Array.isArray(config.protectedDataRoots) || !config.protectedDataRoots.length
    || config.protectedDataRoots.some(path => !isAbsolute(path ?? ''))) throw invalid('程序根、完整数据保护根和独立记录根必须由正常owner明确供给。');
  const input = { installationRoot: resolve(config.installationRoot), protectedDataRoots: config.protectedDataRoots.map(path => resolve(path)) };
  const store = resolve(config.operationRoot);
  for (const path of [dirname(input.installationRoot), ...input.protectedDataRoots]) {
    if (containsPath(path, store) || containsPath(store, path)) throw invalid('程序记录根不得位于程序代或用户数据内，也不得包含它们。');
  }
  let pending = null, unresolved = null, completed = null;
  const canRestore = typeof withInstallationStopped === 'function' && installationRegistration
    && ['read', 'forProgram', 'write'].every(key => typeof installationRegistration[key] === 'function');
  async function ordinary(path, kind) {
    const stat = await io.lstat(path);
    if (stat.isSymbolicLink() || !(kind === 'directory' ? stat.isDirectory() : stat.isFile())
      || resolve(await io.realpath(path)) !== resolve(path)) throw fail('DESKTOP_ROLLBACK_PATH', '程序操作记录必须是准确普通路径，不跟随链接。');
    return stat;
  }
  async function ancestors(path) {
    let current = resolve(path);
    while (true) { await ordinary(current, 'directory'); const parent = dirname(current); if (parent === current) return; current = parent; }
  }
  async function readRecord(path) {
    try { if ((await ordinary(path, 'file')).size > 65536) throw invalid('程序操作记录超出完整元数据范围。'); return JSON.parse(await io.readFile(path, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async function writeRecord(kind, id, value, suffix = '') {
    const path = join(store, `${kind}-${id}.json`), temporary = `${path}.pending${suffix}`;
    try { await io.lstat(path); throw fail('DESKTOP_ROLLBACK_EXISTS', '程序操作记录已存在，未覆盖。'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    let handle, primary;
    try { handle = await io.open(temporary, 'wx', 0o600); await handle.writeFile(JSON.stringify(value, null, 2) + '\n'); await handle.sync(); }
    catch (error) { primary = error; }
    if (handle) try { await handle.close(); } catch (error) { if (!primary) primary = error; }
    if (primary) throw primary;
    await io.rename(temporary, path);
    if (!isDeepStrictEqual(await readRecord(path), value)) throw fail('DESKTOP_ROLLBACK_RECORD_READBACK', '程序操作记录完整读回不一致。');
    return value;
  }
  function scopeOf(state, id) {
    return { operationId: id, installationRoot: input.installationRoot, protectedDataRoots: input.protectedDataRoots,
      currentVersion: state.currentVersion, previousVersion: state.previousVersion, previousRoot: state.previousRoot,
      failedRoot: `${input.installationRoot}.failed-{${id}}` };
  }
  function validateIntent(value, id) {
    if (value?.format !== FORMAT || value.kind !== 'operation' || value.operationId !== id || value.installationRoot !== input.installationRoot
      || !isDeepStrictEqual(value.protectedDataRoots, input.protectedDataRoots) || typeof value.currentVersion !== 'string' || !value.currentVersion
      || typeof value.previousVersion !== 'string' || !value.previousVersion || !isAbsolute(value.previousRoot ?? '')
      || dirname(value.previousRoot) !== dirname(input.installationRoot)
      || !value.previousRoot.startsWith(`${input.installationRoot}.old-{`) || !UUID.test(value.previousRoot.slice(`${input.installationRoot}.old-{`.length, -1))
      || !value.previousRoot.endsWith('}') || value.failedRoot !== `${input.installationRoot}.failed-{${id}}`) throw invalid('程序恢复意图的完整身份或保留位置不符。');
    return scopeOf(value, id);
  }
  function validateRecord(value, kind, scope) {
    if (value?.format !== FORMAT || value.kind !== kind || Object.entries(scope).some(([key, expected]) => !isDeepStrictEqual(value[key], expected))) throw invalid('程序恢复记录与准确同代意图不符。');
  }
  function validateRecovery(recovery, scope) {
    const allowed = new Set([scope.installationRoot, scope.previousRoot, scope.failedRoot]);
    if (!recovery || !allowed.has(recovery.currentPreservedAt) || !allowed.has(recovery.previousPreservedAt)
      || typeof recovery.currentRestored !== 'boolean' || typeof recovery.registrationRestored !== 'boolean') throw invalid('程序恢复事实缺实际保留位置或双恢复状态。');
    for (const key of ['directoryCause', 'registrationCause']) if (recovery[key]
      && (codeOf(recovery[key]) !== recovery[key].code || !['当前程序目录复原失败。', '当前安装注册复原失败。'].includes(recovery[key].message))) throw invalid('程序诊断只能公开安全阶段摘要。');
  }
  function validateResult(result, scope) {
    if (result?.restored !== true || result.registrationRestored !== true || result.userDataModified !== false || result.started !== false
      || result.kind !== 'program-only' || result.installationRoot !== scope.installationRoot || result.restoredVersion !== scope.previousVersion
      || result.failedProgramPreservedAt !== scope.failedRoot || result.dataCompatibilityConfirmed !== false) throw invalid('程序结果未确认同代完整成功。');
  }
  const unknown = scope => ({ stateUnknown: true, plannedLocations: [scope.installationRoot, scope.previousRoot, scope.failedRoot] });
  async function hydrate() {
    const before = unresolved;
    completed = null;
    try { await ancestors(store); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
    let next = null;
    const records = new Map();
    for (const name of (await io.readdir(store)).sort()) {
      const match = /^(OPERATION|DIAGNOSTIC|RESTORE|RESOLVED)-([0-9a-f-]+)\.json(\.pending(?:-[0-9a-f-]+)?)?$/i.exec(name);
      if (!match || !UUID.test(match[2]) || (match[3]?.startsWith('.pending-') && !UUID.test(match[3].slice(9)))) throw invalid('程序操作根含未知记录，未清理或解除保护。');
      await ordinary(join(store, name), 'file');
      const id = validId(match[2]);
      if (!records.has(id)) records.set(id, []);
      records.get(id).push({ name, kind: match[1], pending: !!match[3] });
    }
    const retainPending = (id, scope) => {
      if (next) throw invalid('同程序存在多个未决恢复代际，保留所有记录由正常owner核定。');
      next = before?.scope.operationId === id ? before : { scope: scope ?? { operationId: id, installationRoot: input.installationRoot },
        error: fail('DESKTOP_ROLLBACK_RECORD_INCOMPLETE', '程序恢复记录尚未完整落盘，请由正常安装入口核定。'),
        recovery: scope ? unknown(scope) : { stateUnknown: true, plannedLocations: [input.installationRoot] }, durableDiagnostic: false, observationOnly: true };
    };
    for (const [id, rows] of records) {
      const intent = await readRecord(join(store, `OPERATION-${id}.json`));
      if (!intent) {
        if (rows.some(row => !row.pending)) throw invalid('程序状态记录缺完整同代OPERATION，未授予恢复。');
        const pendingIntent = rows.find(row => row.kind === 'OPERATION');
        let scope;
        if (pendingIntent) {
          let value;
          try { value = await readRecord(join(store, pendingIntent.name)); }
          catch (error) { if (!(error instanceof SyntaxError)) throw error; }
          if (value) scope = validateIntent(value, id);
        }
        retainPending(id, scope); continue;
      }
      const scope = validateIntent(intent, id);
      const restored = await readRecord(join(store, `RESTORE-${id}.json`));
      if (restored) {
        validateRecord(restored, 'restored', scope); validateResult(restored.result, scope);
        completed = restored.result;
        if (before?.scope.operationId === id && before.observationOnly !== true) next = { ...before, committed: true, result: restored.result };
        continue;
      }
      const diagnostic = await readRecord(join(store, `DIAGNOSTIC-${id}.json`));
      if (diagnostic) {
        validateRecord(diagnostic, 'diagnostic', scope); validateRecovery(diagnostic.installationRecovery, scope);
        if (codeOf(diagnostic) !== diagnostic.code) throw invalid('程序诊断错误码不合法。');
        if (diagnostic.committed === true) validateResult(diagnostic.result, scope);
      }
      const resolved = await readRecord(join(store, `RESOLVED-${id}.json`));
      if (resolved) {
        validateRecord(resolved, 'resolved', scope);
        if (!diagnostic || resolved.currentRestored !== true || resolved.registrationRestored !== true
          || typeof resolved.evidence !== 'string' || !resolved.evidence.trim()) throw invalid('安全退休缺正式诊断及原owner准确证据。');
        continue;
      }
      if (next) throw invalid('同程序存在多个未决恢复代际，保留所有记录由正常owner核定。');
      next = before?.scope.operationId === id && before.observationOnly !== true ? { ...before, durableDiagnostic: !!diagnostic }
        : { scope, error: fail(diagnostic?.code ?? 'DESKTOP_ROLLBACK_UNRESOLVED', '程序恢复仍有未决记录，由正常安装入口核定。'),
          recovery: diagnostic?.installationRecovery ?? unknown(scope), durableDiagnostic: !!diagnostic, observationOnly: !diagnostic,
          ...(diagnostic?.committed === true ? { committed: true, result: diagnostic.result } : {}) };
    }
    unresolved = next;
  }
  const publicState = () => unresolved ? { needsRecovery: true, operationId: unresolved.scope.operationId, code: codeOf(unresolved.error),
    installationRecovery: structuredClone(unresolved.recovery), durableDiagnostic: unresolved.durableDiagnostic === true,
    ...(unresolved.committed ? { committed: true, result: structuredClone(unresolved.result) } : {}),
    ...(unresolved.diagnosticCause ? { diagnosticCause: unresolved.diagnosticCause } : {}) } : undefined;
  async function retain(error, scope, result) {
    const evidence = installationRollbackFailureEvidence(error), actual = evidence?.installationRecovery;
    const recovery = actual ? { currentPreservedAt: actual.currentPreservedAt, previousPreservedAt: actual.previousPreservedAt,
      currentRestored: actual.currentRestored, registrationRestored: actual.registrationRestored,
      ...(actual.error ? { directoryCause: cause(actual.error, '当前程序目录复原失败。') } : {}),
      ...(actual.registrationError ? { registrationCause: cause(actual.registrationError, '当前安装注册复原失败。') } : {}) }
      : result ? { currentPreservedAt: result.failedProgramPreservedAt, previousPreservedAt: scope.installationRoot,
        currentRestored: false, registrationRestored: false } : unknown(scope);
    unresolved = { scope, error, recovery, durableDiagnostic: false, ...(result ? { committed: true, result } : {}) };
    // Unknown core failures remain unknown, not a fabricated completed directory recovery.
    if (recovery.stateUnknown) return;
    try {
      validateRecovery(recovery, scope);
      await writeRecord('DIAGNOSTIC', scope.operationId, { format: FORMAT, kind: 'diagnostic', ...scope, code: codeOf(error),
        installationRecovery: recovery, ...(result ? { committed: true, result } : {}) });
      unresolved.durableDiagnostic = true;
    } catch (secondary) { unresolved.diagnosticCause = cause(secondary, '恢复诊断记录写入或读回失败。'); }
  }
  const run = async action => {
    if (pending) throw fail('DESKTOP_ROLLBACK_BUSY', '已有程序恢复动作未结束，未重复提交。');
    const token = {}; pending = token;
    try { return await action(); } finally { if (pending === token) pending = null; }
  };
  return Object.freeze({
    async read() {
      await hydrate();
      let description;
      if (completed && !unresolved) {
        const manifestPath = join(input.installationRoot, 'resources', 'product', 'desktop-release.json');
        await ordinary(manifestPath, 'file');
        const manifest = JSON.parse(await io.readFile(manifestPath, 'utf8'));
        if (manifest.format !== 'roleplay-harness-desktop-release@1' || manifest.product?.appId !== PRODUCT.appId || manifest.product?.name !== PRODUCT.name) throw invalid('正式恢复记录与当前产品身份不符。');
        if (manifest.product.version === completed.restoredVersion) return { installationRoot: input.installationRoot,
          currentVersion: completed.restoredVersion, previousAvailable: false, capabilities: { restore: false }, result: structuredClone(completed) };
      }
      try { description = { ...await inspectPreviousInstallation(input, { fileSystem: io }), previousAvailable: true }; }
      catch (error) {
        if (unresolved) description = { installationRoot: input.installationRoot, currentVersion: unresolved.scope.currentVersion };
        else if (error.code === 'ENOENT') {
          await ordinary(input.installationRoot, 'directory');
          try { await io.lstat(join(input.installationRoot, '.rph-previous-installation.ini')); throw error; }
          catch (receiptError) {
            if (receiptError === error || receiptError.code !== 'ENOENT') throw receiptError;
            description = { installationRoot: input.installationRoot, previousAvailable: false };
          }
        }
        else throw error;
      }
      return { ...description, capabilities: { restore: !!canRestore && !unresolved }, ...(unresolved ? { recoveryState: publicState() } : {}) };
    },
    async restore(request = {}) {
      if (request.confirmed !== true) throw fail('DESKTOP_ROLLBACK_CONFIRM_REQUIRED', '请明确选择并确认这一代程序。');
      return run(async () => {
        let scope;
        return restorePreviousInstallation(input, { fileSystem: io, installationRegistration, id: () => scope.operationId,
            withInstallationStopped: typeof withInstallationStopped === 'function' ? (fence, action) => withInstallationStopped(fence, async () => {
              await hydrate(); if (unresolved) throw unresolved.error;
              const state = await inspectPreviousInstallation(input, { fileSystem: io });
              if (request.currentVersion !== state.currentVersion || request.previousVersion !== state.previousVersion || request.previousRoot !== state.previousRoot) throw fail('DESKTOP_ROLLBACK_IDENTITY_CHANGED', '原版本或上一代位置已改变，请重新读取并确认。');
              scope = scopeOf(state, validId(uuid()));
              await ancestors(dirname(store)); try { await io.mkdir(store, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
              await ancestors(store);
              await writeRecord('OPERATION', scope.operationId, { format: FORMAT, kind: 'operation', ...scope });
              let actual;
              try {
                actual = await action(); validateResult(actual, scope);
                await writeRecord('RESTORE', scope.operationId, { format: FORMAT, kind: 'restored', ...scope, result: actual });
                return actual;
              } catch (error) { await retain(error, scope, actual); throw error; }
            }) : undefined });
      });
    },
    ...(typeof confirmSafeRecovery === 'function' && typeof withInstallationStopped === 'function' ? { async resolveRecovery({ operationId } = {}) {
      validId(operationId);
      return run(() => withInstallationStopped({ installationRoot: input.installationRoot, operation: 'resolve-program-recovery' }, async () => {
        await hydrate(); const state = unresolved;
        if (!state || state.scope.operationId !== operationId || !state.durableDiagnostic) throw fail('DESKTOP_ROLLBACK_SAFETY_UNCONFIRMED', '未知或缺正式诊断的恢复不能由本次私有结果解除。');
        const result = await confirmSafeRecovery({ operationId, installationRoot: input.installationRoot, protectedDataRoots: input.protectedDataRoots,
          installationRecovery: structuredClone(state.recovery) });
        if (result?.operationId !== operationId || result.installationRoot !== input.installationRoot || result.currentRestored !== true
          || result.registrationRestored !== true || typeof result.evidence !== 'string' || !result.evidence.trim()) throw fail('DESKTOP_ROLLBACK_SAFETY_UNCONFIRMED', '正常owner尚未核定同代程序和注册均复原。');
        await writeRecord('RESOLVED', operationId, { format: FORMAT, kind: 'resolved', ...state.scope,
          currentRestored: true, registrationRestored: true, evidence: result.evidence }, `-${validId(uuid())}`);
        unresolved = null;
        return { resolved: true, operationId, evidence: result.evidence, currentRestored: true, registrationRestored: true };
      }));
    } } : {}),
  });
}

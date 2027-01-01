import * as fs from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { containsPath, PRODUCT } from './layout.mjs';
const rollbackFailures = new WeakMap();
/** Private normal-owner outcome; frozen original Errors remain untouched. */
export const installationRollbackFailureEvidence = error => rollbackFailures.get(error) ?? null;

const fail = (code, message) => Object.assign(new Error(message), { code });
const GUID = '\\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\}';
const RECEIPT = '.rph-previous-installation.ini';
async function ordinaryDirectory(path, fileSystem) {
  const stat = await fileSystem.lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || resolve(await fileSystem.realpath(path)) !== resolve(path)) throw fail('DESKTOP_ROLLBACK_PATH', '回退只接受实际安装的普通目录，不沿链接改变其它位置。');
}
function parseIntent(bytes) {
  const text = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString('utf16le') : bytes.toString('utf16le');
  const rows = text.replace(/\r/g, '').trim().split('\n');
  if (rows.shift() !== '[RoleplayHarnessPreviousInstallation]') throw fail('DESKTOP_ROLLBACK_RECEIPT', '不是本产品保留记录。');
  const result = {};
  for (const row of rows) {
    const index = row.indexOf('='); if (index < 1) throw fail('DESKTOP_ROLLBACK_RECEIPT', '保留记录格式错误。');
    const key = row.slice(0, index); if (Object.hasOwn(result, key)) throw fail('DESKTOP_ROLLBACK_RECEIPT', '保留记录字段重复。');
    result[key] = row.slice(index + 1);
  }
  if (Object.keys(result).sort().join('|') !== 'appId|currentVersion|finalDirectory|previousDirectory|previousVersion' || result.appId !== PRODUCT.appId) throw fail('DESKTOP_ROLLBACK_RECEIPT', '保留记录身份不完整。');
  return result;
}
async function readIdentity(root, fileSystem) {
  const path = join(root, 'resources', 'product', 'desktop-release.json');
  const stat = await fileSystem.lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink() || !containsPath(root, await fileSystem.realpath(path))) throw fail('DESKTOP_ROLLBACK_IDENTITY', '缺准确普通产品manifest。');
  const manifest = JSON.parse(await fileSystem.readFile(path, 'utf8'));
  if (manifest.format !== 'roleplay-harness-desktop-release@1' || manifest.product?.appId !== PRODUCT.appId
    || manifest.product?.name !== PRODUCT.name || typeof manifest.product?.version !== 'string' || !manifest.product.version) throw fail('DESKTOP_ROLLBACK_IDENTITY', '安装产品身份与保留记录不匹配。');
  return manifest.product;
}

/** 只读：意图必须对应真实上一安装程序，不能把存在receipt当作已保留。 */
export async function inspectPreviousInstallation({ installationRoot, protectedDataRoots } = {}, { fileSystem = fs } = {}) {
  if (!isAbsolute(installationRoot ?? '') || !Array.isArray(protectedDataRoots) || !protectedDataRoots.length || protectedDataRoots.some(p => typeof p !== 'string' || !isAbsolute(p))) throw fail('DESKTOP_ROLLBACK_INPUT', '必须由正常安装owner供实际程序根和全部受保护数据根。');
  const root = resolve(installationRoot), parent = dirname(root);
  for (const data of protectedDataRoots) if (containsPath(parent, data) || containsPath(data, parent)) throw fail('DESKTOP_ROLLBACK_DATA', '程序回退目录不得包含用户数据或位于数据目录内。');
  await ordinaryDirectory(root, fileSystem);
  const receiptPath = join(root, RECEIPT), stat = await fileSystem.lstat(receiptPath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32768) throw fail('DESKTOP_ROLLBACK_RECEIPT', '保留记录不是准确普通文件。');
  const intent = parseIntent(await fileSystem.readFile(receiptPath));
  const previous = resolve(intent.previousDirectory);
  if (!isAbsolute(intent.finalDirectory) || !isAbsolute(intent.previousDirectory) || resolve(intent.finalDirectory) !== root
    || dirname(previous) !== parent || !new RegExp(`^${basename(root).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.old-${GUID}$`, 'i').test(basename(previous))) throw fail('DESKTOP_ROLLBACK_PATH', '保留目录不是当前安装同一次GUID的上一版。');
  await ordinaryDirectory(previous, fileSystem);
  const [currentIdentity, previousIdentity] = await Promise.all([readIdentity(root, fileSystem), readIdentity(previous, fileSystem)]);
  if (currentIdentity.version !== intent.currentVersion || previousIdentity.version !== intent.previousVersion) throw fail('DESKTOP_ROLLBACK_IDENTITY', '实际版本与保留记录不同。');
  return Object.freeze({ installationRoot: root, previousRoot: previous, currentVersion: currentIdentity.version, previousVersion: previousIdentity.version,
    kind: 'program-only', dataRollbackIncluded: false, receipt: intent });
}

/** 唯一正常安装owner的排他停机接口包住整个校验/移动；不杀进程、不降数据schema。 */
export async function restorePreviousInstallation(input, { fileSystem = fs, withInstallationStopped, installationRegistration, id = randomUUID } = {}) {
  if (typeof withInstallationStopped !== 'function') throw fail('DESKTOP_ROLLBACK_STOP_REQUIRED', '回退需要原安装owner确认同程序及所有子进程正常退出的排他操作。');
  if (!installationRegistration || ['read', 'forProgram', 'write'].some(key => typeof installationRegistration[key] !== 'function')) throw fail('DESKTOP_ROLLBACK_REGISTRATION_REQUIRED', '程序与安装注册必须在同一排他事务恢复，缺原注册快照接口时不移动程序。');
  return withInstallationStopped({ installationRoot: input?.installationRoot, operation: 'restore-previous-program' }, async () => {
    const state = await inspectPreviousInstallation(input, { fileSystem });
    const request = { installationRoot: state.installationRoot, appId: PRODUCT.appId };
    const validateRegistration = (snapshot, version) => {
      if (snapshot?.format !== 'roleplay-harness-installation-registration@1' || snapshot.appId !== PRODUCT.appId
        || snapshot.installLocation !== state.installationRoot || snapshot.displayName !== PRODUCT.name
        || snapshot.displayVersion !== version || !Array.isArray(snapshot.values) || !snapshot.values.length) throw fail('DESKTOP_ROLLBACK_REGISTRATION', '完整原安装注册快照与实际程序身份不一致。');
      const validSubkey = value => value === '' || (typeof value === 'string' && !value.includes('/')
        && !value.includes('\0') && value.split('\\').every(segment => segment && segment !== '.' && segment !== '..'));
      if (snapshot.keys !== undefined) {
        if (!Array.isArray(snapshot.keys)) throw fail('DESKTOP_ROLLBACK_REGISTRATION', '原注册空键清单必须是数组。');
        const seen = new Set();
        for (const key of snapshot.keys) {
          const id = `${key?.key}\0${key?.subkey?.toLowerCase()}`;
          if (!['installation', 'uninstall'].includes(key?.key) || !validSubkey(key.subkey) || seen.has(id)) throw fail('DESKTOP_ROLLBACK_REGISTRATION', '原注册空键清单包含越界或重复子键。');
          seen.add(id);
        }
      }
      const keys = new Set();
      for (const value of snapshot.values) {
        const subkey = value?.subkey ?? '';
        const key = `${value?.key}\0${typeof subkey === 'string' ? subkey.toLowerCase() : subkey}\0${value?.name?.toLowerCase()}`;
        const numericType = typeof value?.type === 'string' && /^REG_TYPE_\d+$/.test(value.type) && Number(value.type.slice(9)) <= 0xffffffff;
        if (!['installation', 'uninstall'].includes(value?.key) || typeof value.name !== 'string'
          || !validSubkey(subkey) || (!['REG_NONE', 'REG_SZ', 'REG_EXPAND_SZ', 'REG_DWORD', 'REG_QWORD', 'REG_MULTI_SZ', 'REG_BINARY'].includes(value.type) && !numericType)
          || !Object.hasOwn(value, 'data') || keys.has(key)) throw fail('DESKTOP_ROLLBACK_REGISTRATION', '原注册快照值类型、键或字段不完整/重复。');
        keys.add(key);
      }
      for (const [key, name, data] of [['installation', 'InstallLocation', state.installationRoot],
        ['uninstall', 'DisplayName', PRODUCT.name], ['uninstall', 'DisplayVersion', version]]) {
        const value = snapshot.values.find(row => row.key === key && !(row.subkey ?? '') && row.name.toLowerCase() === name.toLowerCase());
        if (value?.type !== 'REG_SZ' || value.data !== data) throw fail('DESKTOP_ROLLBACK_REGISTRATION', '原注册字段与快照身份不一致。');
      }
      return structuredClone(snapshot);
    };
    const currentRegistration = validateRegistration(await installationRegistration.read(request), state.currentVersion);
    const previousRegistration = validateRegistration(await installationRegistration.forProgram({ ...request,
      programRoot: state.previousRoot, version: state.previousVersion }), state.previousVersion);
    const stamp = id();
    if (typeof stamp !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stamp)) throw fail('DESKTOP_ROLLBACK_INPUT', '新保留目录必须是正常UUID代际。');
    const failedRoot = `${state.installationRoot}.failed-{${stamp}}`;
    try { await fileSystem.lstat(failedRoot); throw fail('DESKTOP_ROLLBACK_EXISTS', '新程序保留目录已存在。'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    await fileSystem.rename(state.installationRoot, failedRoot);
    let previousPromoted = false, registrationAttempted = false;
    try {
      await fileSystem.rename(state.previousRoot, state.installationRoot);
      previousPromoted = true;
      registrationAttempted = true;
      await installationRegistration.write({ ...request, snapshot: structuredClone(previousRegistration) });
      const actual = validateRegistration(await installationRegistration.read(request), state.previousVersion);
      if (!isDeepStrictEqual(actual, previousRegistration)) throw fail('DESKTOP_ROLLBACK_REGISTRATION_READBACK', '上一版注册写回与完整快照不同，不声明回退成功。');
    }
    catch (error) {
      const recovery = { currentPreservedAt: failedRoot, previousPreservedAt: previousPromoted ? state.installationRoot : state.previousRoot,
        currentRestored: false, registrationRestored: !registrationAttempted };
      try {
        if (previousPromoted) {
          await fileSystem.rename(state.installationRoot, state.previousRoot);
          recovery.previousPreservedAt = state.previousRoot;
        }
        await fileSystem.rename(failedRoot, state.installationRoot);
        recovery.currentRestored = true; recovery.currentPreservedAt = state.installationRoot;
      }
      catch (recoveryError) { recovery.error = recoveryError; }
      if (registrationAttempted) {
        try {
          await installationRegistration.write({ ...request, snapshot: structuredClone(currentRegistration) });
          recovery.registrationRestored = isDeepStrictEqual(await installationRegistration.read(request), currentRegistration);
          if (!recovery.registrationRestored) throw fail('DESKTOP_ROLLBACK_REGISTRATION_READBACK', '恢复当前注册快照后读回仍不同。');
        } catch (registrationError) { recovery.registrationError = registrationError; }
      }
      rollbackFailures.set(error, { installationRoot: state.installationRoot,
        currentVersion: state.currentVersion, previousVersion: state.previousVersion,
        installationRecovery: recovery, started: false, userDataModified: false });
      // Preserve legacy callers without allowing a readonly diagnostic property to replace the first Error.
      if (Object.isExtensible(error)) { try { error.installationRecovery = recovery; } catch {} }
      throw error;
    }
    return { restored: true, kind: 'program-only', installationRoot: state.installationRoot, restoredVersion: state.previousVersion,
      failedProgramPreservedAt: failedRoot, registrationRestored: true, userDataModified: false, started: false, dataCompatibilityConfirmed: false };
  });
}

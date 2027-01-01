import * as fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isAbsolute, join, resolve } from 'node:path';
import { containsPath, PRODUCT } from './layout.mjs';
import { inspectPreviousInstallation } from './installation-rollback.mjs';

// Pinned app-builder-lib 26.17.0: UUID.v5(appId, 50e065bc-3134-11e6-9bab-38c9862bdaf3),
// multiUser.nsh root keys and common.nsh APP_64 registry view. No caller-selected keys.
export const INSTALLATION_REGISTRY_KEYS = Object.freeze({
  installation: 'Software\\c97050d2-f7cb-5f94-9959-58462ea18cab',
  uninstall: 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\c97050d2-f7cb-5f94-9959-58462ea18cab',
});
export const PREVIOUS_REGISTRY_FILES = Object.freeze({ installation: '.rph-previous-installation.reg', uninstall: '.rph-previous-uninstall.reg' });
const TYPES = { 0: 'REG_NONE', 1: 'REG_SZ', 2: 'REG_EXPAND_SZ', 3: 'REG_BINARY', 4: 'REG_DWORD', 7: 'REG_MULTI_SZ', 11: 'REG_QWORD' };
const fail = (message, code = 'DESKTOP_REGISTRATION_INPUT') => Object.assign(new Error(message), { code });
const subkeyValid = subkey => typeof subkey === 'string' && (subkey === '' || (!/[\x00-\x1f\[\]]/.test(subkey) && subkey.split('\\').every(part => part && part !== '.' && part !== '..')));
const quoted = text => {
  if (!/^"(?:[^"\\]|\\["\\])*"$/u.test(text)) throw fail('注册表导出字符串不完整。');
  return text.slice(1, -1).replace(/\\(["\\])/g, '$1');
};
const quote = text => '"' + text.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';
const utf16 = bytes => bytes.toString('utf16le').replace(/\0$/, '');
function decodeValue(code, bytes) {
  if ([1, 2].includes(code)) return utf16(bytes);
  if (code === 4 && bytes.length === 4) return bytes.readUInt32LE();
  if (code === 11 && bytes.length === 8) return bytes.readBigUInt64LE().toString();
  if (code === 7) return bytes.toString('utf16le').replace(/\0\0$/, '').split('\0').filter((value, index, list) => value !== '' || list.length > 1);
  return bytes.toString('hex');
}

/** Parse real reg.exe UTF-16 export without flattening child keys or unknown Win32 types. */
export function parseInstallationRegistryExport(input, key) {
  if (!Object.hasOwn(INSTALLATION_REGISTRY_KEYS, key)) throw fail('只接受原两个HKCU安装键。');
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (bytes.length < 2 || bytes[0] !== 255 || bytes[1] !== 254 || bytes.length % 2) throw fail('需要reg.exe原UTF-16LE/BOM导出。');
  const lines = bytes.subarray(2).toString('utf16le').replaceAll('\r\n', '\n').split('\n');
  if (lines.shift() !== 'Windows Registry Editor Version 5.00') throw fail('不是Windows原注册表导出。');
  const values = [], keys = [], seenKeys = new Set(), seenValues = new Set(); let subkey;
  const root = 'HKEY_CURRENT_USER\\' + INSTALLATION_REGISTRY_KEYS[key];
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index].trim(); if (!line || line.startsWith(';')) continue;
    if (line.startsWith('[')) {
      if (!line.endsWith(']')) throw fail('注册表键标题不完整。');
      const full = line.slice(1, -1), lower = full.toLowerCase(), rootLower = root.toLowerCase();
      if (lower !== rootLower && !lower.startsWith(rootLower + '\\')) throw fail('导出包含原安装键外路径。');
      subkey = full.slice(root.length).replace(/^\\/, '');
      if (!subkeyValid(subkey) || seenKeys.has(subkey.toLowerCase())) throw fail('注册表子键不规范或重复。');
      seenKeys.add(subkey.toLowerCase()); keys.push({ key, subkey }); continue;
    }
    if (subkey === undefined) throw fail('注册表值未归属准确键。');
    while (line.endsWith('\\')) {
      if (++index >= lines.length) throw fail('注册表hex续行不完整。');
      line = line.slice(0, -1) + lines[index].trim();
    }
    const match = line.match(/^(@|"(?:[^"\\]|\\["\\])*")=(.*)$/u);
    if (!match) throw fail('注册表值不是完整原导出格式。');
    const name = match[1] === '@' ? '' : quoted(match[1]), encoded = match[2];
    let typeCode, raw;
    if (encoded.startsWith('"')) { typeCode = 1; raw = Buffer.from(quoted(encoded) + '\0', 'utf16le'); }
    else if (/^dword:[0-9a-f]{8}$/i.test(encoded)) { typeCode = 4; raw = Buffer.alloc(4); raw.writeUInt32LE(parseInt(encoded.slice(6), 16)); }
    else {
      const hex = encoded.match(/^hex(?:\(([0-9a-f]{1,8})\))?:(.*)$/i);
      if (!hex || !/^(?:[0-9a-f]{2}(?:,[0-9a-f]{2})*)?$/i.test(hex[2])) throw fail('注册表hex数据不完整。');
      typeCode = hex[1] === undefined ? 3 : parseInt(hex[1], 16); raw = Buffer.from(hex[2].replaceAll(',', ''), 'hex');
    }
    const identity = subkey.toLowerCase() + '\0' + name.toLowerCase();
    if (seenValues.has(identity)) throw fail('注册表值大小写重复。'); seenValues.add(identity);
    values.push({ key, subkey, name, type: TYPES[typeCode] ?? `REG_TYPE_${typeCode}`, typeCode, rawHex: raw.toString('hex'), data: decodeValue(typeCode, raw) });
  }
  if (!seenKeys.has('')) throw fail('注册表导出缺根键。');
  return { keys, values };
}

function normalizeSnapshot(snapshot, root) {
  if (snapshot?.format !== 'roleplay-harness-installation-registration@1' || snapshot.appId !== PRODUCT.appId || snapshot.installLocation !== root
    || snapshot.displayName !== PRODUCT.name || typeof snapshot.displayVersion !== 'string' || !snapshot.displayVersion
    || !Array.isArray(snapshot.keys) || !Array.isArray(snapshot.values)) throw fail('完整安装注册快照身份不匹配。');
  const keySet = new Set(), valueSet = new Set();
  for (const row of snapshot.keys) {
    if (!Object.hasOwn(INSTALLATION_REGISTRY_KEYS, row.key) || !subkeyValid(row.subkey)) throw fail('快照键越界。');
    const identity = row.key + '\0' + row.subkey.toLowerCase(); if (keySet.has(identity)) throw fail('快照键重复。'); keySet.add(identity);
  }
  for (const row of snapshot.values) {
    if (!Object.hasOwn(INSTALLATION_REGISTRY_KEYS, row.key) || !subkeyValid(row.subkey) || typeof row.name !== 'string' || /[\x00-\x1f]/.test(row.name)
      || !Number.isInteger(row.typeCode) || row.typeCode < 0 || row.typeCode > 0xffffffff || row.type !== (TYPES[row.typeCode] ?? `REG_TYPE_${row.typeCode}`)
      || typeof row.rawHex !== 'string' || !/^(?:[0-9a-f]{2})*$/u.test(row.rawHex)
      || JSON.stringify(row.data) !== JSON.stringify(decodeValue(row.typeCode, Buffer.from(row.rawHex, 'hex')))) throw fail('快照注册值类型或原字节不完整。');
    const keyIdentity = row.key + '\0' + row.subkey.toLowerCase(), identity = keyIdentity + '\0' + row.name.toLowerCase();
    if (!keySet.has(keyIdentity) || valueSet.has(identity)) throw fail('快照值未归属/重复。'); valueSet.add(identity);
  }
  for (const [key, name, data] of [['installation', 'InstallLocation', root], ['uninstall', 'DisplayName', PRODUCT.name], ['uninstall', 'DisplayVersion', snapshot.displayVersion]]) {
    const value = snapshot.values.find(row => row.key === key && row.subkey === '' && row.name.toLowerCase() === name.toLowerCase());
    if (value?.type !== 'REG_SZ' || value.data !== data) throw fail('快照根身份字段不一致。');
  }
  return structuredClone(snapshot);
}

export function encodeInstallationRegistryExport(snapshot, key) {
  if (!Object.hasOwn(INSTALLATION_REGISTRY_KEYS, key)) throw fail('只接受原两个安装键。');
  normalizeSnapshot(snapshot, snapshot.installLocation);
  const lines = ['Windows Registry Editor Version 5.00', ''];
  for (const row of snapshot.keys.filter(row => row.key === key)) {
    lines.push(`[HKEY_CURRENT_USER\\${INSTALLATION_REGISTRY_KEYS[key]}${row.subkey ? '\\' + row.subkey : ''}]`);
    for (const value of snapshot.values.filter(value => value.key === key && value.subkey === row.subkey)) {
      const data = value.rawHex.match(/../g)?.join(',') ?? '';
      lines.push(`${value.name === '' ? '@' : quote(value.name)}=hex(${value.typeCode.toString(16)}):${data}`);
    }
    lines.push('');
  }
  return Buffer.concat([Buffer.from([255, 254]), Buffer.from(lines.join('\r\n') + '\r\n', 'utf16le')]);
}

/** 保完整已确认注册快照，只更新本次同产品manifest的三个根身份字段。 */
export function installationSnapshotForProduct(snapshot, product) {
  const result = normalizeSnapshot(snapshot, snapshot.installLocation);
  if (product?.appId !== PRODUCT.appId || product.name !== PRODUCT.name || typeof product.version !== 'string' || !product.version)
    throw fail('安装登记须使用本次manifest的原产品身份。');
  result.displayVersion = product.version;
  for (const [key, name, data] of [['installation', 'InstallLocation', result.installLocation],
    ['uninstall', 'DisplayName', product.name], ['uninstall', 'DisplayVersion', product.version]]) {
    const value = result.values.find(row => row.key === key && row.subkey === '' && row.name.toLowerCase() === name.toLowerCase());
    Object.assign(value, { type: 'REG_SZ', typeCode: 1, data, rawHex: Buffer.from(data + '\0', 'utf16le').toString('hex') });
  }
  return normalizeSnapshot(result, result.installLocation);
}

function makeSnapshot(parts, installationRoot) {
  const values = parts.flatMap(part => part.values), keys = parts.flatMap(part => part.keys);
  const get = (key, name) => values.find(value => value.key === key && value.subkey === '' && value.name.toLowerCase() === name.toLowerCase())?.data;
  return normalizeSnapshot({ format: 'roleplay-harness-installation-registration@1', appId: PRODUCT.appId,
    installLocation: get('installation', 'InstallLocation'), displayName: get('uninstall', 'DisplayName'), displayVersion: get('uninstall', 'DisplayVersion'), keys, values }, installationRoot);
}

/** Explicit normal-owner construction. execute:true is required for native reg.exe operations. */
export function createInstallationRegistration({ installationRoot, protectedDataRoots, operationRoot, windowsDirectory, execute = false },
  { fileSystem = fs, runCommand } = {}) {
  for (const root of [installationRoot, operationRoot, windowsDirectory]) if (!isAbsolute(root ?? '')) throw fail('安装根、全新操作记录根和Windows根必须由正常owner显式供给。');
  if (!Array.isArray(protectedDataRoots) || !protectedDataRoots.length || protectedDataRoots.some(root => !isAbsolute(root))) throw fail('必须供全部受保护数据根。');
  if ([installationRoot, ...protectedDataRoots].some(root => containsPath(root, operationRoot) || containsPath(operationRoot, root))) throw fail('注册操作记录不得位于程序/数据根或覆盖它们。');
  if (typeof execute !== 'boolean' || (runCommand && typeof runCommand !== 'function')) throw fail('原命令运行边界不完整。');
  const root = resolve(installationRoot), reg = join(windowsDirectory, 'System32', 'reg.exe');
  const native = promisify(execFile); let initialized, ownershipConfirmed = false;
  const runner = runCommand ?? (async (file, args) => {
    if (!execute || process.platform !== 'win32' || process.arch !== 'x64') throw fail('仅正常owner明确执行的Windows x64通道可操作原注册表。', 'DESKTOP_REGISTRATION_EXECUTION_REQUIRED');
    const result = await native(file, args, { windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024 });
    return { exitCode: 0, stdout: result.stdout, stderr: result.stderr };
  });
  const checkRequest = request => {
    if (request?.appId !== PRODUCT.appId || request.installationRoot !== root) throw fail('调用不属于已确认当前安装。');
  };
  async function directory() {
    initialized ??= fileSystem.mkdir(operationRoot); await initialized;
    return fileSystem.mkdtemp(join(operationRoot, 'registration-'));
  }
  async function command(args) {
    const result = await runner(reg, args);
    if (result?.exitCode !== 0) throw Object.assign(fail('Windows原注册命令失败。', 'DESKTOP_REGISTRATION_COMMAND'), { executable: reg, args, result });
    return result;
  }
  async function ordinaryFile(path, base) {
    const stat = await fileSystem.lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || !containsPath(base, await fileSystem.realpath(path))) throw fail('注册供源不是准确普通文件。');
    return fileSystem.readFile(path);
  }
  const read = async request => {
    checkRequest(request); const dir = await directory(), parts = [];
    for (const key of Object.keys(INSTALLATION_REGISTRY_KEYS)) {
      const file = join(dir, key + '.reg');
      await command(['export', 'HKCU\\' + INSTALLATION_REGISTRY_KEYS[key], file]);
      parts.push(parseInstallationRegistryExport(await ordinaryFile(file, dir), key));
    }
    const snapshot = makeSnapshot(parts, root); ownershipConfirmed = true; return snapshot;
  };
  return {
    read,
    async forProgram(request) {
      checkRequest(request);
      const state = await inspectPreviousInstallation({ installationRoot: root, protectedDataRoots }, { fileSystem });
      if (request.programRoot !== state.previousRoot || request.version !== state.previousVersion) throw fail('前代注册快照必须与当前回执/真实上一程序同版。');
      const parts = [];
      for (const key of Object.keys(INSTALLATION_REGISTRY_KEYS)) parts.push(parseInstallationRegistryExport(await ordinaryFile(join(root, PREVIOUS_REGISTRY_FILES[key]), root), key));
      const snapshot = makeSnapshot(parts, root);
      if (snapshot.displayVersion !== state.previousVersion) throw fail('原注册导出与前代manifest版本不同。');
      return snapshot;
    },
    async write(request) {
      checkRequest(request); const snapshot = normalizeSnapshot(request.snapshot, root), dir = await directory();
      if (!ownershipConfirmed) throw fail('先读取确认原两个安装注册键及同产品位置，再进入同一次排他回退事务。');
      const files = [];
      for (const key of Object.keys(INSTALLATION_REGISTRY_KEYS)) {
        const path = join(dir, key + '.reg'), handle = await fileSystem.open(path, 'wx');
        let primary;
        try {
          const body = encodeInstallationRegistryExport(snapshot, key);
          const text = body.subarray(2).toString('utf16le').replace('Windows Registry Editor Version 5.00\r\n',
            `Windows Registry Editor Version 5.00\r\n\r\n[-HKEY_CURRENT_USER\\${INSTALLATION_REGISTRY_KEYS[key]}]\r\n`);
          await handle.writeFile(Buffer.concat([Buffer.from([255, 254]), Buffer.from(text, 'utf16le')])); await handle.sync();
        } catch (error) { primary = error; }
        try { await handle.close(); } catch (error) { if (!primary) primary = error; else if (Object.isExtensible(primary)) primary.closeError = error; }
        if (primary) throw primary;
        files.push([key, path]);
      }
      for (const [key, path] of files) {
        // A .reg deletion section clears the whole exact tree; absent keys remain recoverable
        // after a previous partial import. No reg.exe delete failure can block restoring them.
        await command(['import', path]);
      }
      return { written: true, operationRoot: dir, snapshot };
    },
  };
}

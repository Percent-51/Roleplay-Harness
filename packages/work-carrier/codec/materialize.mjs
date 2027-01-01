// 受控显式输出（r3：r2 返修 + 写失败即时登记 + 缺失 root 祖先链先核再逐级创建）。
// 安全边界：
//  - root 及其所有已存在祖先：写前 lstat（拒符号链接/junction）+ realpath 双证；到卷根，无静默层数截断；
//  - root 不存在时：先核最近已存在祖先到卷根的整条链，再**逐级** mkdir + 每级复核/登记（任何 mkdir 之前不产生副作用）；
//  - 当前文件 open(wx) 成功即登记；write/fsync/stat/close 失败也会清理或准确报告残留，保留原错与 close 错误；
//  - 清理只针对本次登记的文件与目录（深→浅），清理失败记入 cleanupErrors 且 clean=false，绝不删除既有文件。
import fs from 'node:fs';
import path from 'node:path';
import { CarrierError, ERR, isPlainObject, toBuffer } from './contract.mjs';

export const DEFAULT_IO = Object.freeze({
  existsSync: (p) => fs.existsSync(p),
  lstatSync: (p) => fs.lstatSync(p),
  statSync: (p) => fs.statSync(p),
  mkdirSync: (p, options) => fs.mkdirSync(p, options),
  realpathSync: (p) => fs.realpathSync(p),
  openSync: (p, flags) => fs.openSync(p, flags),
  writeSync: (fd, buffer, offset, length) => fs.writeSync(fd, buffer, offset, length),
  closeSync: (fd) => fs.closeSync(fd),
  fsyncSync: (fd) => fs.fsyncSync(fd),
  unlinkSync: (p) => fs.unlinkSync(p),
  rmdirSync: (p) => fs.rmdirSync(p),
});

const isWin = process.platform === 'win32';
const comparable = (p) => (isWin ? path.resolve(p).toLowerCase() : path.resolve(p));
const MAX_ANCESTOR_DEPTH = 100000; // 防御性上界；超出显式报错，绝不静默放行

function ioOf(options) {
  if (options.io === undefined) return DEFAULT_IO;
  if (!isPlainObject(options.io)) throw new CarrierError(ERR.INPUT, 'options.io must be an object');
  const io = { ...DEFAULT_IO, ...options.io };
  for (const name of Object.keys(DEFAULT_IO)) {
    if (typeof io[name] !== 'function') throw new CarrierError(ERR.INPUT, `options.io.${name} must be a function`);
  }
  return io;
}

function outputError(message, detail = null) { return new CarrierError(ERR.OUTPUT_TARGET, message, detail); }
function linkError(message, detail = null) { return new CarrierError(ERR.MATERIALIZE_LINK, message, detail); }

/** 若路径存在：拒绝符号链接/junction/realpath 重定向；返回是否存在。 */
function assertNotRedirected(io, absolute, where) {
  let lstat;
  try {
    lstat = io.lstatSync(absolute);
  } catch (error) {
    if (error && error.code === 'ENOENT') return false;
    throw outputError(`cannot lstat ${where} ${absolute}: ${error.code || error.message}`, { path: absolute });
  }
  if (lstat.isSymbolicLink()) {
    throw linkError(`${where} is a symbolic link/junction; refusing to write through a redirectable node`,
      { path: absolute, kind: 'symlink' });
  }
  let real;
  try {
    real = io.realpathSync(absolute);
  } catch (error) {
    throw outputError(`cannot realpath ${where} ${absolute}: ${error.code || error.message}`, { path: absolute });
  }
  if (comparable(real) !== comparable(absolute)) {
    throw linkError(`${where} redirects (realpath ${real}) away from lexical path ${absolute}; refusing`,
      { path: absolute, realpath: real, kind: 'redirect' });
  }
  return true;
}

/** 列出 path 的全部祖先（parent → 卷根），到卷根为止；超过防御上界显式报错而非静默通过。 */
function ancestorChain(fromPath) {
  const chain = [];
  let current = path.dirname(fromPath);
  for (let depth = 0; ; depth += 1) {
    if (depth > MAX_ANCESTOR_DEPTH) {
      throw outputError(`ancestor chain exceeds defensive depth ${MAX_ANCESTOR_DEPTH}; refusing to guess boundary`,
        { from: fromPath, depth });
    }
    chain.push(current);
    const parent = path.dirname(current);
    if (parent === current) return chain;
    current = parent;
  }
}

/**
 * 写前祖先链证明（任何 mkdir/open/unlink/rmdir 之前调用）：
 * 对已有祖先从 root 的父级一路到卷根逐级 lstat+realpath；若存在重定向立即拒绝。
 * @returns {string} 最近已存在祖先（调用方据此逐级创建 root 链）
 */
function assertAncestorChainSafe(io, root) {
  const chain = ancestorChain(root);
  let nearestExisting = null;
  for (const ancestor of chain) {
    const exists = assertNotRedirected(io, ancestor, 'target ancestor');
    if (exists) {
      if (nearestExisting === null) nearestExisting = ancestor;
    } else if (nearestExisting !== null) {
      // 已存在祖先之上不应再出现缺失（卷内不可能），保守报错避免误判。
      throw outputError(`ancestor chain has missing directory ${ancestor} above existing ${nearestExisting}`,
        { ancestor, nearestExisting });
    }
  }
  if (nearestExisting === null) {
    throw outputError('no existing ancestor found up to volume root; refusing to create target', { root });
  }
  return nearestExisting;
}

/** 逐级创建 root 链（从最近已存在祖先下一级开始），每级创建后立即复核并登记。 */
function createRootChain(io, root, nearestExisting, createdDirs) {
  const missingLevels = [];
  let current = root;
  while (comparable(current) !== comparable(nearestExisting)) {
    missingLevels.push(current);
    const parent = path.dirname(current);
    if (parent === current) throw outputError(`cannot build root chain to existing ancestor ${nearestExisting}`, { root });
    current = parent;
    if (missingLevels.length > MAX_ANCESTOR_DEPTH) {
      throw outputError(`root chain exceeds defensive depth ${MAX_ANCESTOR_DEPTH}`, { root });
    }
  }
  missingLevels.reverse(); // 浅 → 深
  for (const level of missingLevels) {
    try {
      io.mkdirSync(level);
    } catch (error) {
      throw outputError(`cannot create directory ${level}: ${error.code || error.message}`, { path: level, original: { code: error.code ?? null, message: String(error.message ?? error) } });
    }
    createdDirs.push(level); // mkdir 成功立即登记，后续失败才可清理
    assertNotRedirected(io, level, 'newly created path component');
    let stat;
    try {
      stat = io.statSync(level);
    } catch (error) {
      throw outputError(`cannot stat newly created ${level}: ${error.code || error.message}`, { path: level });
    }
    if (!stat.isDirectory()) throw outputError(`newly created path ${level} is not a directory`, { path: level });
  }
  assertNotRedirected(io, root, 'target root');
}

function validateEntryPath(entryPath) {
  if (typeof entryPath !== 'string' || entryPath.length === 0) {
    throw outputError('entry path must be a non-empty string');
  }
  if (entryPath.startsWith('/') || entryPath.startsWith('\\') || /^[A-Za-z]:/.test(entryPath)) {
    throw outputError(`entry path must be relative: ${entryPath}`);
  }
  const segments = entryPath.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw outputError(`entry path has empty/dot segment: ${entryPath}`);
  }
  return segments;
}

function writeAll(io, fd, bytes, entryPath) {
  let offset = 0;
  while (offset < bytes.length) {
    const written = io.writeSync(fd, bytes, offset, bytes.length - offset);
    if (!Number.isInteger(written) || written <= 0) {
      throw outputError(`short write for ${entryPath} at ${offset}/${bytes.length}`, { path: entryPath });
    }
    offset += written;
  }
}

/** 清理本次登记的文件（逆序）与目录（逆序）；返回清理诊断，绝不删除未登记路径。 */
function cleanup(io, createdFiles, createdDirs) {
  const cleanupErrors = [];
  for (const file of [...createdFiles].reverse()) {
    try { io.unlinkSync(file); } catch (error) {
      cleanupErrors.push({ path: file, phase: 'unlink', code: error.code ?? null, message: String(error.message ?? error) });
    }
  }
  for (const dir of [...createdDirs].reverse()) {
    try { io.rmdirSync(dir); } catch (error) {
      cleanupErrors.push({ path: dir, phase: 'rmdir', code: error.code ?? null, message: String(error.message ?? error) });
    }
  }
  return cleanupErrors;
}

/**
 * 把已校验文件集合写到显式目标目录。
 * @param files [{path, bytes:Buffer}]
 * @param targetDir 显式目标目录（可不存在；不存在时先证祖先链再逐级创建）
 * @param options.io 可注入 Mock fs（重定向/失败分支测试，不创建真实链接）
 */
export function materializeFiles(files, targetDir, options = {}) {
  if (!Array.isArray(files) || files.length === 0) {
    throw outputError('materializeFiles requires a non-empty files array');
  }
  if (typeof targetDir !== 'string' || targetDir.length === 0) {
    throw outputError('materializeFiles requires an explicit target directory string');
  }
  if (options !== undefined && !isPlainObject(options)) throw new CarrierError(ERR.INPUT, 'options must be an object');
  const io = ioOf(options);
  const root = path.resolve(targetDir);
  const createdFiles = [];
  const createdDirs = [];

  const fail = (error) => {
    const isCarrier = error instanceof CarrierError;
    const primaryDetail = isCarrier ? (error.detail ?? null) : null;
    const closeDiagnostic = error && error.closeDiagnostic ? { ...error.closeDiagnostic } : null;
    const stage = (error && error.primaryStage) || 'unknown';
    const original = isCarrier
      ? { code: error.code, stage, message: error.message, detail: primaryDetail }
      : {
        code: error && error.code ? error.code : ERR.UNSUPPORTED, stage,
        message: String(error && error.message ? error.message : error),
        detail: (error && error.detail) ?? null,
      };
    const cleanupErrors = cleanup(io, createdFiles, createdDirs);
    const code = isCarrier ? error.code : ERR.OUTPUT_TARGET;
    // 双错误可读性：first(original) + closeError + chain 全部保留，不因第一错误无 detail 而丢第二错误。
    const chain = [{ stage, code: original.code, message: original.message }];
    if (primaryDetail && primaryDetail.cause) chain.push({ stage: 'cause', ...primaryDetail.cause });
    if (closeDiagnostic) chain.push({ ...closeDiagnostic });
    const detail = {
      targetDir: root,
      original,
      closeError: closeDiagnostic,
      chain,
      cleaned: { files: [...createdFiles], dirs: [...createdDirs] },
      cleanupErrors,
      clean: cleanupErrors.length === 0,
    };
    if (primaryDetail) detail.primaryDetail = primaryDetail;
    throw new CarrierError(code, original.message, detail);
  };

  try {
    // ① root 是否存在：无论是否存在，先证已存在祖先链（到卷根），再做任何副作用操作。
    const rootExists = io.existsSync(root);
    let nearestExisting = null;
    if (rootExists) {
      const lstat = io.lstatSync(root);
      if (lstat.isSymbolicLink()) throw linkError('target root is a symbolic link/junction', { path: root, kind: 'symlink' });
      const stat = io.statSync(root);
      if (!stat.isDirectory()) throw outputError(`target ${root} is not a directory`, { path: root });
      assertNotRedirected(io, root, 'target root');
      // root 已存在的祖先链也要逐级证明（到卷根）。
      for (const ancestor of ancestorChain(root)) {
        if (io.existsSync(ancestor)) assertNotRedirected(io, ancestor, 'target ancestor');
      }
    } else {
      nearestExisting = assertAncestorChainSafe(io, root);
      createRootChain(io, root, nearestExisting, createdDirs);
    }

    // ② 逐文件写出。
    for (const file of files) {
      if (!isPlainObject(file) || typeof file.path !== 'string') throw outputError('entry must be {path,bytes}');
      if (!(file.bytes instanceof Uint8Array)) throw outputError(`${file.path}: bytes must be Buffer/Uint8Array`);
      const bytes = toBuffer(file.bytes);
      const segments = validateEntryPath(file.path);
      const absolute = path.join(root, ...segments);
      if (comparable(absolute) === comparable(root) || !comparable(absolute).startsWith(comparable(root) + path.sep)) {
        throw outputError(`entry ${file.path} does not resolve inside target root`);
      }
      let current = root;
      for (let i = 0; i < segments.length - 1; i += 1) {
        current = path.join(current, segments[i]);
        if (io.existsSync(current)) {
          assertNotRedirected(io, current, `path component of ${file.path}`);
          if (!io.statSync(current).isDirectory()) {
            throw outputError(`path component ${current} is not a directory`, { path: file.path });
          }
        } else {
          io.mkdirSync(current);
          createdDirs.push(current); // 立即登记
          assertNotRedirected(io, current, `newly created path component of ${file.path}`);
        }
      }
      if (io.existsSync(absolute)) {
        throw outputError(`refusing to overwrite existing path ${file.path}`, { path: absolute });
      }
      let fd = null;
      let primaryError = null;
      let primaryStage = null;
      let closeDiagnostic = null;
      let phase = 'open';
      try {
        fd = io.openSync(absolute, 'wx');
        createdFiles.push(absolute); // ③ 当前文件 open 成功立即登记（write/stat/fsync/close 失败都能被清理或报告残留）
        phase = 'stat';
        const stat = io.statSync(absolute);
        if (!stat.isFile() || stat.isSymbolicLink()) {
          phase = 'stat-check';
          throw outputError(`written target ${file.path} is not a regular file`, { path: absolute });
        }
        phase = 'write';
        writeAll(io, fd, bytes, file.path);
        phase = 'fsync';
        if (typeof io.fsyncSync === 'function') io.fsyncSync(fd);
      } catch (error) {
        primaryError = error;
        primaryStage = phase;
      } finally {
        if (fd !== null) {
          // 无论先前是否失败都实际关闭真实 fd；close 自身失败记录为第二错误，不吞。
          try {
            io.closeSync(fd);
          } catch (closeError) {
            closeDiagnostic = {
              stage: 'close',
              code: closeError.code ?? null,
              message: String(closeError.message ?? closeError),
            };
          }
        }
      }
      if (closeDiagnostic !== null && primaryError === null) {
        // 只有 close 失败：保留 close 诊断（原错即 close 错误）。
        const wrapped = outputError(`close failed for ${file.path}: ${closeDiagnostic.code || closeDiagnostic.message}`,
          { path: absolute, closeError: { code: closeDiagnostic.code, message: closeDiagnostic.message } });
        wrapped.closeDiagnostic = { ...closeDiagnostic };
        wrapped.primaryStage = 'close';
        primaryError = wrapped;
        primaryStage = 'close';
      } else if (primaryError !== null) {
        // 第一错误可能是普通 fs Error（无 detail）；close 诊断必须独立保留，不能只在 detail 存在时记录。
        try {
          primaryError.primaryStage = primaryStage;
          if (closeDiagnostic) {
            primaryError.closeDiagnostic = { ...closeDiagnostic };
            // 兼容 r3：第一错误本身是 CarrierError 且已有 detail 时，回填 primaryDetail.closeError。
            if (primaryError.detail && typeof primaryError.detail === 'object' && !primaryError.detail.closeError) {
              primaryError.detail.closeError = { ...closeDiagnostic };
            }
          }
        } catch { /* 不可扩展对象走下面的包装兜底 */ }
        if (closeDiagnostic && !(primaryError.closeDiagnostic)) {
          const wrapped = outputError(primaryError.message, {
            path: absolute,
            cause: { code: primaryError.code ?? null, message: String(primaryError.message ?? primaryError) },
            closeError: { code: closeDiagnostic.code, message: closeDiagnostic.message },
          });
          wrapped.closeDiagnostic = { ...closeDiagnostic };
          wrapped.primaryStage = primaryStage;
          primaryError = wrapped;
        }
      }
      if (primaryError !== null) throw primaryError;
    }
  } catch (error) {
    fail(error);
  }
  return {
    targetDir: root,
    count: files.length,
    bytes: files.reduce((sum, file) => sum + toBuffer(file.bytes).length, 0),
    written: files.map((file) => file.path),
  };
}

export { comparable as comparablePath };

/** 原有界七同步项目 IO；从 host-bootstrap 原样抽出，不载入应用入口。 */
import {
  existsSync as fsExistsSync,
  lstatSync as fsLstatSync,
  mkdirSync as fsMkdirSync,
  readFileSync as fsReadFileSync,
  readdirSync as fsReaddirSync,
  realpathSync as fsRealpathSync,
  unlinkSync as fsUnlinkSync,
  writeFileSync as fsWriteFileSync
} from 'node:fs';
import path from 'node:path';

export const HOST_BOOTSTRAP_CONTRACT = 'creator-panel-host-bootstrap@1';

export const HOST_BOOTSTRAP_ERROR = Object.freeze({
  DESCRIPTOR_INVALID: 'CREATOR_BOOTSTRAP_DESCRIPTOR_INVALID',
  PATH_OUT_OF_BOUNDS: 'CREATOR_BOOTSTRAP_PATH_OUT_OF_BOUNDS'
});

const isText = (value) => typeof value === 'string' && value.trim() !== '';

function fail(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) error.details = details;
  return error;
}

/** 对不存在的尾段：取最近存在祖先的 realpath，再拼回未存在部分。 */
function realpathLoose(target) {
  const absolute = path.resolve(target);
  const tail = [];
  let current = absolute;
  while (!fsExistsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return absolute;
    tail.unshift(path.basename(current));
    current = parent;
  }
  const resolved = fsRealpathSync(current);
  return tail.length === 0 ? resolved : path.join(resolved, ...tail);
}

function readSources(sources) {
  if (!Array.isArray(sources)) {
    throw fail(HOST_BOOTSTRAP_ERROR.DESCRIPTOR_INVALID, 'descriptor.sources must be an array', { field: 'sources' });
  }
  const paths = new Set();
  for (const entry of sources) {
    if (entry === null || typeof entry !== 'object' || !isText(entry.path) || !path.isAbsolute(entry.path)) {
      throw fail(HOST_BOOTSTRAP_ERROR.DESCRIPTOR_INVALID, 'each source.path must be an absolute path', { field: 'sources.path' });
    }
    paths.add(path.resolve(entry.path));
  }
  return paths;
}

/**
 * 构造本实例的有界七同步 IO。
 * @param {{dataRoot: string, sources?: Array<{path: string}>}} descriptor
 */
export function createBoundedProjectIO({ dataRoot, sources = [] } = {}) {
  if (!isText(dataRoot) || !path.isAbsolute(dataRoot)) {
    throw fail(HOST_BOOTSTRAP_ERROR.DESCRIPTOR_INVALID, 'descriptor.dataRoot must be an absolute path', { field: 'dataRoot' });
  }
  const rootAbs = path.resolve(dataRoot);
  const rootReal = realpathLoose(rootAbs);
  const sourceAbs = readSources(sources);
  // B1/113：已知 source 的真实目标集合——写/删/建一律先拒；读侧只允许“同一无别名 canonical 路径”，
  // 绝不因 realpath 落在 root 内而放行词法越界的 alias。
  const sourceRealTargets = new Set();
  for (const sourcePath of sourceAbs) sourceRealTargets.add(realpathLoose(sourcePath));

  // F5：固定根及其已存在祖先不得是 symlink/junction；不按 rootReal !== rootAbs 裸比较判断
  // （避免 Windows 大小写/短名差异误伤），只看重解析点本身。
  function anchorRoot(op, code) {
    let current = rootAbs;
    while (true) {
      if (fsExistsSync(current) && fsLstatSync(current).isSymbolicLink()) {
        throw fail(code, `bounded io: ${op} hit a reparse point on the project root path`, { op, path: current });
      }
      const parent = path.dirname(current);
      if (parent === current) return;
      current = parent;
    }
  }
  anchorRoot('construct', HOST_BOOTSTRAP_ERROR.DESCRIPTOR_INVALID);

  function lexicalInside(target) {
    const relative = path.relative(rootAbs, path.resolve(target));
    if (relative === '') return 'equal';
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return 'outside';
    return 'inside';
  }

  // F3：先词法、后真实双判；外部 alias 指向项目内不得因真实目标在内而放行。
  function inside(target) {
    const lexical = lexicalInside(target);
    if (lexical === 'outside') return 'outside';
    const relative = path.relative(rootReal, realpathLoose(target));
    if (relative === '') return 'equal';
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return 'outside';
    return 'inside';
  }

  // F4：只认 descriptor 的精确规范化字符串路径，不接 realpath alias。
  function isSource(target) {
    return sourceAbs.has(path.resolve(target));
  }

  // B1：精确 source 路径或同一已知真实目标（写/删/建先拒；读侧见 assertReadable 的 canonical 例外）。
  function isKnownSourceTarget(target) {
    const absolute = path.resolve(target);
    if (sourceAbs.has(absolute)) return true;
    return sourceRealTargets.has(realpathLoose(absolute));
  }

  // 113：target 与其 realpath 是否为同一路径（无别名）。path.relative 处理 Windows 大小写/短名差异。
  function isCanonicalPath(target) {
    const absolute = path.resolve(target);
    return path.relative(absolute, realpathLoose(absolute)) === '';
  }

  function isAncestorOfRoot(target) {
    const relative = path.relative(path.resolve(target), rootAbs);
    return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  }

  function deny(op, target) {
    return fail(HOST_BOOTSTRAP_ERROR.PATH_OUT_OF_BOUNDS, `bounded io: ${op} is outside the project root`, { op, path: String(target) });
  }

  function assertReadable(op, target) {
    anchorRoot(op, HOST_BOOTSTRAP_ERROR.PATH_OUT_OF_BOUNDS);
    // 精确 descriptor source 字符串先放行；其余必须 inside 双判为 inside。
    if (isSource(target)) return;
    if (isKnownSourceTarget(target)) {
      // 113：同一无别名的项目内部 canonical 路径可读；alias 与边界外 canonical 仍拒。
      if (!isCanonicalPath(target)) throw deny(op, target);
      if (inside(target) === 'inside') return;
      throw deny(op, target);
    }
    if (inside(target) === 'inside') return;
    throw deny(op, target);
  }

  function assertMetadata(op, target) {
    anchorRoot(op, HOST_BOOTSTRAP_ERROR.PATH_OUT_OF_BOUNDS);
    if (isSource(target) || inside(target) !== 'outside' || isAncestorOfRoot(target)) return;
    throw deny(op, target);
  }

  function assertListable(op, target) {
    anchorRoot(op, HOST_BOOTSTRAP_ERROR.PATH_OUT_OF_BOUNDS);
    const where = inside(target);
    if (where === 'inside' || where === 'equal') return;
    throw deny(op, target);
  }

  function assertWritable(op, target) {
    anchorRoot(op, HOST_BOOTSTRAP_ERROR.PATH_OUT_OF_BOUNDS);
    // F2/B1：精确 source 或同一已知真实目标先拒（含 source 在 root 内、source 自身 symlink 目标）。
    if (isKnownSourceTarget(target)) throw deny(op, target);
    const where = inside(target);
    if (where === 'inside') return;
    throw deny(op, target);
  }

  function assertCreatable(op, target) {
    anchorRoot(op, HOST_BOOTSTRAP_ERROR.PATH_OUT_OF_BOUNDS);
    if (isKnownSourceTarget(target)) throw deny(op, target);
    const where = inside(target);
    if (where === 'inside' || where === 'equal' || isAncestorOfRoot(target)) return;
    throw deny(op, target);
  }

  return Object.freeze({
    contract: HOST_BOOTSTRAP_CONTRACT,
    dataRoot: rootAbs,
    existsSync(target) { assertMetadata('exists', target); return fsExistsSync(target); },
    lstatSync(target, options) { assertMetadata('lstat', target); return fsLstatSync(target, options); },
    readFileSync(target, options) { assertReadable('readFile', target); return fsReadFileSync(target, options); },
    readdirSync(target, options) { assertListable('readdir', target); return fsReaddirSync(target, options); },
    mkdirSync(target, options) { assertCreatable('mkdir', target); return fsMkdirSync(target, options); },
    writeFileSync(target, data, options) { assertWritable('writeFile', target); return fsWriteFileSync(target, data, options); },
    unlinkSync(target) { assertWritable('unlink', target); return fsUnlinkSync(target); }
  });
}


/**
 * harness-v1 / resources.mjs
 *
 * 宿主**声明**资源清单的只读字节入口（V3-05.bridge-core）。
 *
 * 三条边界：
 *   - 只读正式 loader 已核快照（`package.snapshot`）里的字节；装载后不回读源目录、不下载；
 *   - 只有宿主显式声明过的逻辑资源可读；"包内可读"不等于"允许向调用方暴露"；
 *   - 逻辑 id 不是路径：绝对路径/盘符/UNC/`..`/编码穿越/`http(s):`/`file:`/`data:` 一律拒绝，
 *     不做路径或 URL 解析，因此不会变成任意文件或网络读取。
 *
 * 本模块不导入 fs / http / fetch，也不改变 loader 的 2 MiB 快照限额。
 */

import { ContractError } from './contracts.mjs';
import { hashBytes } from './loader.mjs';

export const RESOURCE_CONTRACT = 'resources@1';

/** 逻辑资源 id：只允许字母数字开头，后接字母数字与 `.` `_` `-`；不含分隔符/冒号/百分号。 */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** 可执行代码不进资源暴露面。 */
const CODE_FILE = /\.(mjs|js)$/i;

function invalidDeclaration(label, message) {
  return new ContractError('resource_declaration_invalid', `resource declaration ${label} ${message}`);
}

/**
 * 校验并冻结宿主声明清单。
 * @param {unknown} declarations
 * @param {Object} pkg 已装载包（用于核对代码文件不允许暴露）
 * @returns {{id: string, file: string, hash: string, mediaType: string|null}[]}
 */
function normalizeDeclarations(declarations, pkg) {
  if (!Array.isArray(declarations)) {
    throw new ContractError('resource_declaration_invalid', 'declarations must be an array');
  }
  const seen = new Set();
  const codeFiles = new Set((pkg?.verifiedCode ?? []).map((item) => item.file));
  const normalized = declarations.map((declaration, index) => {
    const label = `[${index}]`;
    if (declaration === null || typeof declaration !== 'object' || Array.isArray(declaration)) {
      throw invalidDeclaration(label, 'must be a plain object');
    }
    const { id, file, hash, mediaType } = declaration;
    if (typeof id !== 'string' || !SAFE_ID.test(id)) {
      throw invalidDeclaration(label, `id must match ${SAFE_ID} (logical name, never a path)`);
    }
    if (seen.has(id)) throw invalidDeclaration(label, `duplicates resource id "${id}"`);
    seen.add(id);
    if (typeof file !== 'string' || file.trim() === '') {
      throw invalidDeclaration(label, 'file must be a non-empty package-relative path');
    }
    if (file.startsWith('/') || /^[A-Za-z]:/.test(file) || file.startsWith('\\\\') ||
        file.split('/').includes('..') || file.includes('\\')) {
      throw invalidDeclaration(label, `file must be a package-relative path without traversal: ${file}`);
    }
    if (typeof hash !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(hash)) {
      throw invalidDeclaration(label, 'hash must be "sha256:<64 lowercase hex>"');
    }
    if (mediaType !== undefined && (typeof mediaType !== 'string' || mediaType.trim() === '')) {
      throw invalidDeclaration(label, 'mediaType must be omitted or a non-empty string');
    }
    if (CODE_FILE.test(file) || codeFiles.has(file)) {
      throw new ContractError(
        'resource_exposure_forbidden',
        `resource "${id}" points at executable package code (${file}); code is not part of the exposure surface`,
        { id, file }
      );
    }
    return Object.freeze({ id, file, hash, mediaType: mediaType ?? null });
  });
  return Object.freeze(normalized);
}

/**
 * @param {Object} options
 * @param {Object} options.package                 正式 loadPackage 结果
 * @param {{id: string, file: string, hash: string, mediaType?: string}[]} options.declarations
 * @param {(observation: Object) => void} [options.onRead] 观测钩子（不是判据）
 */
export function createDeclaredResources({ package: pkg, declarations, onRead = () => {} } = {}) {
  if (pkg === null || pkg === undefined || typeof pkg !== 'object' || typeof pkg.digest !== 'string') {
    throw new ContractError('resource_package_invalid', 'createDeclaredResources requires a loaded package');
  }
  const normalized = normalizeDeclarations(declarations, pkg);
  /** 已核字节快照：在这里取一份引用，之后不再回读源目录。 */
  const snapshot = pkg.snapshot;
  const byId = new Map(normalized.map((declaration) => [declaration.id, declaration]));

  function observe(observation) {
    try {
      onRead(Object.freeze({ contract: RESOURCE_CONTRACT, ...observation }));
    } catch {
      // 观测钩子的错误不影响读取结果，也不作为判据。
    }
  }

  /**
   * 只按宿主声明清单解析：未声明就是不读，绝不退回"按 id 当路径"。
   * @param {string} id
   */
  function resolveDeclared(id) {
    const declaration = byId.get(id);
    if (declaration === undefined) {
      throw new ContractError(
        'resource_not_declared',
        `resource "${id}" is not in the host declaration list`,
        { id }
      );
    }
    const asset = snapshot.files.get(declaration.file);
    if (asset === undefined) {
      throw new ContractError(
        'resource_bytes_missing',
        `declared resource "${id}" has no captured bytes for ${declaration.file}`,
        { id, file: declaration.file }
      );
    }
    const actual = hashBytes(asset.bytes);
    if (actual !== declaration.hash) {
      throw new ContractError(
        'resource_hash_mismatch',
        `declared resource "${id}" bytes do not match the declared hash`,
        { id, file: declaration.file, expected: declaration.hash, actual }
      );
    }
    return { declaration, bytes: asset.bytes, hash: actual };
  }

  /**
   * @param {unknown} id
   * @returns {{id: string, bytes: Buffer, hash: string, mediaType: string|null}}
   */
  function read(id) {
    if (typeof id !== 'string' || !SAFE_ID.test(id)) {
      const error = new ContractError(
        'resource_invalid_id',
        'resource id must be a logical name (letters/digits/dot/underscore/hyphen); ' +
          'paths, drive letters, UNC, "..", percent-encoding and URLs are not accepted',
        { id: typeof id === 'string' ? id : null }
      );
      observe({ id: typeof id === 'string' ? id : null, ok: false, code: error.code });
      throw error;
    }
    let resolved;
    try {
      resolved = resolveDeclared(id);
    } catch (error) {
      observe({ id, ok: false, code: error.code ?? null });
      throw error;
    }
    // 返回独立字节副本：调用方改它不会影响已核快照或其它通道。
    const bytes = Buffer.from(resolved.bytes);
    observe({ id, ok: true, code: null, byteLength: bytes.length, hash: resolved.hash });
    return Object.freeze({
      id,
      bytes,
      hash: resolved.hash,
      mediaType: resolved.declaration.mediaType
    });
  }

  return Object.freeze({
    contract: RESOURCE_CONTRACT,
    packageDigest: pkg.digest,
    /** 清单视图（不含字节）。 */
    list: () => Object.freeze(normalized.map((item) => ({ ...item }))),
    has: (id) => typeof id === 'string' && byId.has(id),
    read,
    inspect: () => Object.freeze({
      contract: RESOURCE_CONTRACT,
      packageDigest: pkg.digest,
      count: normalized.length,
      ids: normalized.map((item) => item.id)
    })
  });
}

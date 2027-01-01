/**
 * rp-memory-reference / recap-file：单记录 recap 文件边界。
 *
 * 只做一件事：把一个既有 recap 记录显式写到一个新文件，或从文件读回并
 * 用当前 reader/handle/strategy 重新核验。复用 recap-cache 的序列化与核验，
 * 不复制 schema 验证器，不建 Store/索引/锁/后台服务。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import {
  isNonEmptyString,
  isPlainObject,
  sha256Of
} from './source-index.mjs';
import {
  deserializeRecapRecord,
  serializeRecapRecord,
  verifyRecap
} from './recap-cache.mjs';

const READ_OPTION_KEYS = new Set(['reader', 'handle', 'strategyVersion']);

/** 单记录文件层的错误；记录/schema 错误继续用 RecapCacheError。 */
export class RecapFileError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'RecapFileError';
    this.code = code;
    this.detail = detail;
  }
}

function failFile(code, detail = '') {
  throw new RecapFileError(code, detail);
}

function systemCodeOf(error) {
  return error !== null && typeof error === 'object' && isNonEmptyString(error.code)
    ? error.code
    : 'unknown';
}

/**
 * 显式写一个新文件；create-exclusive，目标存在即拒绝，绝不覆盖/删除旧记录。
 * 父目录由调用方准备；本函数不创建目录、不扫盘。
 */
export function writeRecapFile(filePath, record) {
  if (!isNonEmptyString(filePath)) failFile('recap_file_invalid_path', 'filePath');
  if (existsSync(filePath)) failFile('recap_file_exists', filePath);

  // serializeRecapRecord 复用既有 schema 校验；记录非法时抛 RecapCacheError。
  const text = serializeRecapRecord(record);
  try {
    writeFileSync(filePath, text, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    const code = systemCodeOf(error);
    if (code === 'EEXIST' || code === 'EISDIR') {
      failFile('recap_file_exists', filePath);
    }
    failFile('recap_file_io', code);
  }

  return {
    filePath,
    bytes: Buffer.byteLength(text, 'utf8'),
    sha256: sha256Of(text),
    recapId: record.recapId
  };
}

/**
 * 只读文件，解析后必须用当前 reader/handle/strategyVersion 走 verifyRecap。
 * valid 才返回摘要；invalid 只返回原因，不返回旧正文/旧依赖。
 */
export function readRecapFile(filePath, options) {
  if (!isNonEmptyString(filePath)) failFile('recap_file_invalid_path', 'filePath');
  if (!isPlainObject(options)) failFile('recap_file_invalid_options', 'options');
  for (const key of Object.keys(options)) {
    if (!READ_OPTION_KEYS.has(key)) failFile('recap_file_invalid_options', `options.${key}`);
  }

  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (error) {
    const code = systemCodeOf(error);
    if (code === 'ENOENT') failFile('recap_file_missing', filePath);
    failFile('recap_file_io', code);
  }

  // 坏 JSON / 旧 schema / 记录结构错由既有 deserialize 明确抛出，不静默当 miss。
  const record = deserializeRecapRecord(text);
  const verification = verifyRecap(record, options);
  const bytes = Buffer.byteLength(text, 'utf8');
  const sha256 = sha256Of(text);

  if (verification.status === 'valid') {
    return {
      filePath,
      bytes,
      sha256,
      status: 'valid',
      recapId: verification.recapId,
      text: verification.text,
      generator: verification.generator,
      authority: verification.authority,
      synthetic: verification.synthetic,
      dependencies: verification.dependencies,
      checkedAgainst: verification.checkedAgainst
    };
  }

  return {
    filePath,
    bytes,
    sha256,
    status: 'invalid',
    recapId: verification.recapId,
    reasons: verification.reasons,
    checkedAgainst: verification.checkedAgainst
  };
}

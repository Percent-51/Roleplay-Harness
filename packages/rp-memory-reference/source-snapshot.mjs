/**
 * rp-memory-reference / source-snapshot：本方模拟 reader 输入的窄 JSON 快照。
 *
 * 只读写显式文件；写入前用 createMemoryReader 做语义校验，读取后将 input
 * 交给同一 reader 校验。不是世界账本、通用导入器或生产提交接口。
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

import { createMemoryReader } from './index.mjs';
import { isNonEmptyString, isPlainObject } from './source-index.mjs';

export const SOURCE_SNAPSHOT_SCHEMA = 'memory-source-snapshot@1';

const OUTER_KEYS = new Set(['schemaVersion', 'simulated', 'label', 'input']);
const WRITE_KEYS = new Set(['input', 'label']);

export class SourceSnapshotError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'SourceSnapshotError';
    this.code = code;
    this.detail = detail;
  }
}

function failSnapshot(code, detail = '') {
  throw new SourceSnapshotError(code, detail);
}

function sha256OfBuffer(buffer) {
  return `sha256:${createHash('sha256').update(buffer).digest('hex')}`;
}

/**
 * 先由既有 reader 校验 input，再 create-exclusive 写快照。
 */
export function writeSourceSnapshot(filePath, options = {}) {
  if (!isNonEmptyString(filePath)) {
    failSnapshot('source_snapshot_input_invalid', 'filePath');
  }
  if (!isPlainObject(options)) failSnapshot('source_snapshot_input_invalid', 'options');
  for (const key of Object.keys(options)) {
    if (!WRITE_KEYS.has(key)) failSnapshot('source_snapshot_input_invalid', `options.${key}`);
  }
  const { input, label } = options;
  if (!isPlainObject(input)) failSnapshot('source_snapshot_input_invalid', 'input');
  if (label !== undefined && !isNonEmptyString(label)) {
    failSnapshot('source_snapshot_input_invalid', 'label');
  }

  // 语义校验复用既有 reader；错误原样抛。
  createMemoryReader(input);

  const snapshot = {
    schemaVersion: SOURCE_SNAPSHOT_SCHEMA,
    simulated: true,
    ...(label === undefined ? {} : { label }),
    input
  };
  const text = `${JSON.stringify(snapshot, null, 2)}\n`;
  const buffer = Buffer.from(text, 'utf8');

  // 不覆盖：wx 由 fs 原错表达 EEXIST/EISDIR。
  writeFileSync(filePath, buffer, { flag: 'wx' });
  return {
    filePath,
    bytes: buffer.length,
    sha256: sha256OfBuffer(buffer),
    schemaVersion: SOURCE_SNAPSHOT_SCHEMA
  };
}

/**
 * 单字节快照读取；坏 JSON/外层格式显式错误，input 语义交给 createMemoryReader。
 */
export function readSourceSnapshot(filePath) {
  if (!isNonEmptyString(filePath)) {
    failSnapshot('source_snapshot_input_invalid', 'filePath');
  }

  const bytesBuffer = readFileSync(filePath);
  const bytes = bytesBuffer.length;
  const sha256 = sha256OfBuffer(bytesBuffer);
  const text = bytesBuffer.toString('utf8');

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    failSnapshot('source_snapshot_json_invalid', filePath);
  }
  if (!isPlainObject(parsed)) failSnapshot('source_snapshot_schema_invalid', 'root');
  for (const key of Object.keys(parsed)) {
    if (!OUTER_KEYS.has(key)) failSnapshot('source_snapshot_schema_invalid', key);
  }
  if (parsed.schemaVersion !== SOURCE_SNAPSHOT_SCHEMA) {
    failSnapshot('source_snapshot_schema_invalid', 'schemaVersion');
  }
  if (parsed.simulated !== true) failSnapshot('source_snapshot_schema_invalid', 'simulated');
  if (parsed.label !== undefined && !isNonEmptyString(parsed.label)) {
    failSnapshot('source_snapshot_schema_invalid', 'label');
  }
  if (!isPlainObject(parsed.input)) failSnapshot('source_snapshot_schema_invalid', 'input');

  // 不复制 schema 验证器；source/relations/scope 由既有 reader 实际校验。
  const reader = createMemoryReader(parsed.input);
  return {
    snapshot: parsed,
    reader,
    file: { path: filePath, bytes, sha256 }
  };
}

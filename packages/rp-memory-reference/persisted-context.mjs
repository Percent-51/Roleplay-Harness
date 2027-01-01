/**
 * rp-memory-reference / persisted-context：从单个磁盘 recap 文件重开当次材料。
 *
 * 只读一次文件字节快照，复用 deserializeRecapRecord + E6/E5 当前核验；
 * 不调用 E4 readRecapFile（不返回 record），不生成/写缓存，不复制验证器。
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { deserializeRecapRecord } from './recap-cache.mjs';
import { assembleMemoryContext } from './context-materials.mjs';
import { isNonEmptyString, isPlainObject } from './source-index.mjs';

const INPUT_KEYS = new Set([
  'recapFilePath', 'materialInput', 'score', 'baseContext', 'describeCandidate'
]);
const MATERIAL_KEYS = new Set([
  'reader', 'handle', 'query', 'limit', 'strategyVersion'
]);

/** E8 适配层输入错误；文件/JSON/schema/E6 错误原样传播。 */
export class PersistedContextError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'PersistedContextError';
    this.code = code;
    this.detail = detail;
  }
}

function failPersisted(code, detail = '') {
  throw new PersistedContextError(code, detail);
}

function assertKeys(value, allowed, detail) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) failPersisted('persisted_context_input_invalid', `${detail}.${key}`);
  }
}

/**
 * 显式只读一个 recap 文件，当前 reader/handle/strategy 核验后交给 E6 预算。
 */
export function loadPersistedContext(input = {}) {
  if (!isPlainObject(input)) failPersisted('persisted_context_input_invalid', 'input');
  assertKeys(input, INPUT_KEYS, 'input');
  const { recapFilePath, materialInput, score, baseContext, describeCandidate } = input;

  if (!isNonEmptyString(recapFilePath)) {
    failPersisted('persisted_context_input_invalid', 'recapFilePath');
  }
  if (!isPlainObject(materialInput)) {
    failPersisted('persisted_context_input_invalid', 'materialInput');
  }
  assertKeys(materialInput, MATERIAL_KEYS, 'materialInput');
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    failPersisted('persisted_context_input_invalid', 'score');
  }

  // 单次字节快照：hash 与解析使用同一份 bytes，避免双读竞态。
  const bytesBuffer = readFileSync(recapFilePath);
  const bytes = bytesBuffer.length;
  const sha256 = `sha256:${createHash('sha256').update(bytesBuffer).digest('hex')}`;
  const text = bytesBuffer.toString('utf8');

  // 不复制 schema 验证器；坏 JSON/旧 schema 原错传播。
  const record = deserializeRecapRecord(text);

  // 不调用 E4 readRecapFile；把磁盘 record 显式交给 E6 -> E5 当次核验。
  const e6 = assembleMemoryContext({
    materialInput: {
      ...materialInput,
      recaps: [{ record, score }]
    },
    baseContext,
    describeCandidate
  });

  const rejected = e6.diagnostics.materialDiagnostics.rejectedRecaps
    .some((entry) => entry.recapId === record.recapId);
  const status = rejected ? 'invalid-recap' : 'valid-recap';

  return {
    role: e6.role,
    status,
    diagnostics: {
      audience: 'maintainer-only',
      status,
      file: {
        recapFilePath,
        bytes,
        sha256
      },
      record: {
        recapId: record.recapId,
        schemaVersion: record.schemaVersion,
        authority: record.authority,
        synthetic: record.synthetic,
        textHash: record.textHash,
        generator: record.generator
      },
      e6: e6.diagnostics,
      rejectedRecaps: e6.diagnostics.materialDiagnostics.rejectedRecaps,
      note: 'maintainer-only；文件/失效原因不得进入角色材料。当前核验由 E5/E6 完成。'
    }
  };
}

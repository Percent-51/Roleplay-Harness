/**
 * rp-memory-reference / committed-role-context：
 * 把 E16 handoff 接到现有 reader 与 E5/E6 材料/预算，返回严格分开的
 * role 材料与 maintainer 来源/诊断。
 *
 * 不读 store、不复制 reader/预算、不生成关系/条件/评分。
 */

import { createMemoryReader } from './index.mjs';
import { assembleMemoryContext } from './context-materials.mjs';
import { isNonEmptyString, isPlainObject } from './source-index.mjs';

const INPUT_KEYS = new Set([
  'handoff',
  'observerId',
  'query',
  'limit',
  'strategyVersion',
  'recaps',
  'baseContext',
  'describeCandidate'
]);
const HANDOFF_KEYS = new Set(['readerInput', 'provenance']);

export class CommittedRoleContextError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}:${detail}` : code);
    this.name = 'CommittedRoleContextError';
    this.code = code;
    this.detail = detail;
  }
}

function fail(code, detail = '') {
  throw new CommittedRoleContextError(code, detail);
}

function invalid(detail) {
  fail('committed_role_context_input_invalid', detail);
}

function assertKeys(value, allowed, detail) {
  if (!isPlainObject(value)) invalid(detail);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) invalid(`${detail}.${key}`);
  }
}

function assertHandoff(handoff) {
  assertKeys(handoff, HANDOFF_KEYS, 'handoff');
  if (!isPlainObject(handoff.readerInput) || !isPlainObject(handoff.provenance)) {
    invalid('handoff.readerInput/provenance');
  }
  return handoff;
}

/**
 * @param {object} input 见 contract.md
 * @returns {{role: object, maintainer: object}}
 */
export function buildCommittedRoleContext(input) {
  assertKeys(input, INPUT_KEYS, 'input');
  for (const key of ['handoff', 'observerId', 'query', 'strategyVersion', 'recaps', 'baseContext', 'describeCandidate']) {
    if (!Object.hasOwn(input, key)) invalid(`${key} missing`);
  }
  const handoff = assertHandoff(input.handoff);
  if (!isNonEmptyString(input.observerId)) invalid('observerId');
  if (!isNonEmptyString(input.query)) invalid('query');
  if (!isNonEmptyString(input.strategyVersion)) invalid('strategyVersion');
  if (!Array.isArray(input.recaps)) invalid('recaps');
  if (!isPlainObject(input.baseContext)) invalid('baseContext');
  if (typeof input.describeCandidate !== 'function') invalid('describeCandidate');
  if (Object.hasOwn(input, 'limit') && input.limit !== undefined) {
    // 交给 E5 的原始参数校验；这里只拒绝明显非法类型，不另设默认。
    if (typeof input.limit !== 'number') invalid('limit');
  }

  const reader = createMemoryReader(handoff.readerInput);
  const handle = reader.bindObserver(input.observerId);
  const materialInput = {
    reader,
    handle,
    query: input.query,
    strategyVersion: input.strategyVersion,
    recaps: input.recaps,
    ...(Object.hasOwn(input, 'limit') && input.limit !== undefined
      ? { limit: input.limit }
      : {})
  };
  const e6 = assembleMemoryContext({
    materialInput,
    baseContext: input.baseContext,
    describeCandidate: input.describeCandidate
  });

  const recapIds = input.recaps.map((entry) => {
    const id = entry?.record?.recapId;
    return typeof id === 'string' ? id : null;
  });

  return structuredClone({
    role: e6.role,
    maintainer: {
      audience: 'maintainer-only',
      handoff: handoff.provenance,
      request: {
        observerId: input.observerId,
        query: input.query,
        limit: Object.hasOwn(input, 'limit') ? input.limit ?? null : null,
        strategyVersion: input.strategyVersion,
        recapIds,
        recapCount: input.recaps.length
      },
      assembly: e6.diagnostics,
      note: 'maintainer-only; role 不含 provenance/diagnostics/他人原文'
    }
  });
}

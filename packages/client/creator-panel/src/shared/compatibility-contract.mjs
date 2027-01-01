/**
 * 兼容说明的公开合同（CL-INT-001 新增，U1 唯一 owner）。
 *
 * 该模块同被 host 面与浏览器面引用，因此保持：
 *   - 零外部依赖、零 `node:` import、无绝对路径；
 *   - 只用自带严格校验器（与 `query-contract.mjs` 同风格的 codec shape）；
 *   - 不 import `query-contract.mjs`，避免环：`query-contract.mjs` 单向 import 本文件。
 *
 * 结果 `creator-panel-compatibility@1` 是**纯数据**：
 *   { contract, projectId, authorRevision, sourceVersion, facts, unsupported, unsupportedPrivateLocations }
 * 不携带方法、DOM、闭包、原文、URL、磁盘路径或凭据；`facts` 原义复用 `creator-resource-facts@1`。
 */

export const COMPATIBILITY_CONTRACT = 'creator-panel-compatibility@1';
export const RESOURCE_FACTS_CONTRACT = 'creator-resource-facts@1';

/** 与 `query-contract.mjs` 的 `QUERY_ERROR_CODE.INVALID_RESULT` 同值；本文件不 import 以免成环。 */
export const COMPATIBILITY_RESULT_INVALID = 'CREATOR_PANEL_RESULT_INVALID';

/** host-private 工厂与 host 服务之间使用的内部码（公开面另行映射成固定码）。 */
export const COMPATIBILITY_INTERNAL_CODE = Object.freeze({
  INPUT_INVALID: 'COMPATIBILITY_INPUT_INVALID',
  SOURCE_UNAVAILABLE: 'COMPATIBILITY_SOURCE_UNAVAILABLE',
  SOURCE_UNCONFIRMED: 'COMPATIBILITY_SOURCE_UNCONFIRMED',
  SOURCE_STALE: 'COMPATIBILITY_SOURCE_STALE',
  SOURCE_MISMATCH: 'COMPATIBILITY_SOURCE_MISMATCH',
  REPORT_INVALID: 'COMPATIBILITY_REPORT_INVALID'
});

/** unsupported 行缺 reason 时的固定字面量（只表示“声明为不支持”，不编造原因）。 */
export const UNSUPPORTED_DECLARED_REASON = 'declared-unsupported';

/**
 * 公开运输的有限注册值域（CL-FIX-007，部长裁决）。
 *
 * 这是**本客户端公开 DTO 的运输白名单**：不表示这些能力已支持运行，也不修改上游插件能力。
 * 未注册值（含 NUL/控制字符、URL、磁盘路径、凭据样式与任何新 token）一律整次拒绝，
 * 不做“看起来像 identifier”的正则推断，不替换、不截断、不静默丢行。
 * 新扩展值须另附来源与合同登记，不能只改这里。
 */
export const PUBLIC_CAPABILITY_VALUES = Object.freeze([
  'ui',
  'worldbook',
  'regex',
  'state',
  'materials',
  'mvu',
  'regex_scripts',
  'iframe',
  'ejs'
]);

export const PUBLIC_REASON_VALUES = Object.freeze([
  'profile-unsupported',
  'unsupported-or-no-pointer',
  'missing-ui-value',
  'multiple-ui-not-packed',
  'not-declared',
  'not-present',
  'declared-unsupported'
]);

// 私有 Set 只做查找，不导出：调用方无法扩展公开注册。
const CAPABILITY_REGISTRY = new Set(PUBLIC_CAPABILITY_VALUES);
const REASON_REGISTRY = new Set(PUBLIC_REASON_VALUES);

export function isPublicCapability(value) {
  return typeof value === 'string' && CAPABILITY_REGISTRY.has(value);
}

export function isPublicReason(value) {
  return typeof value === 'string' && REASON_REGISTRY.has(value);
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value !== '';
const isInt = (value, min) => Number.isSafeInteger(value) && value >= min;
const HASH64 = /^[a-f0-9]{64}$/;

function invalid(message) {
  return Object.assign(new Error(message), { code: COMPATIBILITY_RESULT_INVALID });
}

function exactKeys(value, keys, subject) {
  if (!isObject(value)) throw invalid(`${subject} must be an object`);
  const actual = Object.keys(value);
  if (actual.length !== keys.length) throw invalid(`${subject} must have exactly ${keys.length} fields`);
  for (const key of keys) if (!Object.hasOwn(value, key)) throw invalid(`${subject} is missing ${key}`);
  for (const key of actual) if (!keys.includes(key)) throw invalid(`${subject} has an unexpected field`);
  return value;
}

/** JSON 数据性检查：函数、类实例、Symbol、非有限数、undefined 一律视为不可出网。 */
function assertJsonData(value, path, depth = 0) {
  if (depth > 24) throw invalid(`${path} is nested too deeply`);
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw invalid(`${path} must be a finite number`);
    return;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) assertJsonData(value[index], `${path}/${index}`, depth + 1);
    return;
  }
  if (!isObject(value)) throw invalid(`${path} must be JSON data`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw invalid(`${path} must be a plain object`);
  for (const key of Object.keys(value)) assertJsonData(value[key], `${path}/${key}`, depth + 1);
}

/** 读取请求：projectId 非空文本、authorRevision 非负安全整数。 */
export function parseReadCompatibilityInput(value) {
  if (!isObject(value)) throw invalid('Compatibility request must be an object');
  exactKeys(value, ['projectId', 'authorRevision'], 'Compatibility request');
  if (!isText(value.projectId)) throw invalid('Compatibility request projectId must be a non-empty string');
  if (!isInt(value.authorRevision, 0)) {
    throw invalid('Compatibility request authorRevision must be a non-negative safe integer');
  }
  return Object.freeze({ projectId: value.projectId, authorRevision: value.authorRevision });
}

/** shape 与 `ReadProjectInputSchema` 同：只暴露 `parse`。 */
export const ReadCompatibilityInputSchema = Object.freeze({
  parse(value) {
    return parseReadCompatibilityInput(value);
  }
});

function parseCheckpoint(value, subject) {
  exactKeys(value, ['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256'], subject);
  if (!isText(value.projectId)) throw invalid(`${subject}.projectId must be a non-empty string`);
  if (!isInt(value.sequence, 0)) throw invalid(`${subject}.sequence must be a non-negative safe integer`);
  if (typeof value.headSha256 !== 'string' || !HASH64.test(value.headSha256)) {
    throw invalid(`${subject}.headSha256 must be 64 lowercase hex characters`);
  }
  if (!isInt(value.version, 1)) throw invalid(`${subject}.version must be a positive safe integer`);
  if (typeof value.candidateSha256 !== 'string' || !HASH64.test(value.candidateSha256)) {
    throw invalid(`${subject}.candidateSha256 must be 64 lowercase hex characters`);
  }
  return Object.freeze({
    projectId: value.projectId,
    sequence: value.sequence,
    headSha256: value.headSha256,
    version: value.version,
    candidateSha256: value.candidateSha256
  });
}

function parseCandidate(value, subject) {
  exactKeys(value, ['bytes', 'sha256'], subject);
  if (!isInt(value.bytes, 0)) throw invalid(`${subject}.bytes must be a non-negative safe integer`);
  if (typeof value.sha256 !== 'string' || !HASH64.test(value.sha256)) {
    throw invalid(`${subject}.sha256 must be 64 lowercase hex characters`);
  }
  return Object.freeze({ bytes: value.bytes, sha256: value.sha256 });
}

const CHECKPOINT_KEYS = Object.freeze(['projectId', 'sequence', 'headSha256', 'version', 'candidateSha256']);

function sameCheckpoint(a, b) {
  return CHECKPOINT_KEYS.every((key) => a[key] === b[key]);
}

function sameCandidate(a, b) {
  return a.bytes === b.bytes && a.sha256 === b.sha256;
}

const CATEGORIES = Object.freeze(['reusable', 'adapt', 'unknown', 'unsupported']);

function parseSourceVersion(value, subject) {
  exactKeys(value, ['checkpoint', 'candidate'], subject);
  const checkpoint = parseCheckpoint(value.checkpoint, `${subject}.checkpoint`);
  const candidate = parseCandidate(value.candidate, `${subject}.candidate`);
  if (checkpoint.candidateSha256 !== candidate.sha256) {
    throw invalid(`${subject}.candidate.sha256 must equal checkpoint.candidateSha256`);
  }
  return Object.freeze({ checkpoint, candidate });
}

function parseCounts(value, keys, subject) {
  if (!isObject(value)) throw invalid(`${subject} must be an object`);
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) throw invalid(`${subject} is missing ${key}`);
    if (!isInt(value[key], 0)) throw invalid(`${subject}.${key} must be a non-negative safe integer`);
  }
  return Object.freeze(Object.fromEntries(keys.map((key) => [key, value[key]])));
}

function parseAsset(value, subject) {
  if (value === null) return null;
  exactKeys(value, ['bytes', 'hasHash', 'hasLicense', 'byteVerified'], subject);
  if (value.bytes !== null && !isInt(value.bytes, 0)) throw invalid(`${subject}.bytes must be null or a non-negative safe integer`);
  for (const key of ['hasHash', 'hasLicense']) if (typeof value[key] !== 'boolean') throw invalid(`${subject}.${key} must be boolean`);
  // 声明不是字节校验：true 一律拒绝，不把声明升级成验证。
  if (value.byteVerified !== false) throw invalid(`${subject}.byteVerified must be false (a declaration is not verification)`);
  return Object.freeze({ bytes: value.bytes, hasHash: value.hasHash, hasLicense: value.hasLicense, byteVerified: false });
}

function parseFactItem(value, subject) {
  exactKeys(value, ['itemId', 'category', 'status', 'classification', 'kinds', 'occurrences', 'duplicate', 'asset', 'question'], subject);
  if (!isText(value.itemId)) throw invalid(`${subject}.itemId must be a non-empty string`);
  if (!CATEGORIES.includes(value.category)) throw invalid(`${subject}.category is unknown`);
  if (!isText(value.status)) throw invalid(`${subject}.status must be a non-empty string`);
  if (!isText(value.classification)) throw invalid(`${subject}.classification must be a non-empty string`);
  if (!Array.isArray(value.kinds) || value.kinds.some((kind) => !isText(kind))) throw invalid(`${subject}.kinds must be non-empty strings`);
  if (!isInt(value.occurrences, 1)) throw invalid(`${subject}.occurrences must be a positive safe integer`);
  if (typeof value.duplicate !== 'boolean') throw invalid(`${subject}.duplicate must be boolean`);
  if (value.question !== null && typeof value.question !== 'string') throw invalid(`${subject}.question must be a string or null`);
  return Object.freeze({
    itemId: value.itemId,
    category: value.category,
    status: value.status,
    classification: value.classification,
    kinds: Object.freeze([...value.kinds]),
    occurrences: value.occurrences,
    duplicate: value.duplicate,
    asset: parseAsset(value.asset, `${subject}.asset`),
    question: value.question
  });
}

function parseFacts(value, expectedSourceVersion) {
  exactKeys(value, ['contract', 'sourceVersion', 'coverage', 'totals', 'items', 'flags', 'limits'], 'Compatibility facts');
  if (value.contract !== RESOURCE_FACTS_CONTRACT) throw invalid('Compatibility facts contract mismatch');

  const sourceVersion = parseSourceVersion(value.sourceVersion, 'Compatibility facts.sourceVersion');
  if (!sameCheckpoint(sourceVersion.checkpoint, expectedSourceVersion.checkpoint)
    || !sameCandidate(sourceVersion.candidate, expectedSourceVersion.candidate)) {
    throw invalid('Compatibility facts.sourceVersion differs from the result sourceVersion');
  }

  // coverage 允许既有可选的 regex* 增量键；其余键必须已知，未知键整体拒绝。
  const coverageRequired = ['selectedTemplates', 'htmlFragments', 'missingHtml', 'bytesChecked', 'externalChecked'];
  const coverageOptional = ['regexScripts', 'regexFragments', 'regexMissing'];
  if (!isObject(value.coverage)) throw invalid('Compatibility facts.coverage must be an object');
  for (const key of Object.keys(value.coverage)) {
    if (!coverageRequired.includes(key) && !coverageOptional.includes(key)) {
      throw invalid(`Compatibility facts.coverage has an unexpected field: ${key}`);
    }
  }
  for (const key of coverageRequired) {
    if (!Object.hasOwn(value.coverage, key)) throw invalid(`Compatibility facts.coverage is missing ${key}`);
  }
  const coverage = {
    ...parseCounts(
      { selectedTemplates: value.coverage.selectedTemplates, htmlFragments: value.coverage.htmlFragments, missingHtml: value.coverage.missingHtml },
      ['selectedTemplates', 'htmlFragments', 'missingHtml'],
      'Compatibility facts.coverage'
    )
  };
  for (const key of coverageOptional) {
    if (value.coverage[key] === undefined) continue;
    if (!isInt(value.coverage[key], 0)) throw invalid(`Compatibility facts.coverage.${key} must be a non-negative safe integer`);
    coverage[key] = value.coverage[key];
  }
  // 未扫描语义必须保留：这两项只能是 false。
  if (value.coverage.bytesChecked !== false) throw invalid('Compatibility facts.coverage.bytesChecked must be false');
  if (value.coverage.externalChecked !== false) throw invalid('Compatibility facts.coverage.externalChecked must be false');

  exactKeys(value.totals, ['references', 'occurrences', 'duplicateGroups', 'candidateAttributes', 'unresolved', 'byCategory', 'byStatus'], 'Compatibility facts.totals');
  const totals = parseCounts(value.totals, ['references', 'occurrences', 'duplicateGroups', 'candidateAttributes', 'unresolved'], 'Compatibility facts.totals');
  exactKeys(value.totals.byCategory, CATEGORIES, 'Compatibility facts.totals.byCategory');
  const byCategory = parseCounts(value.totals.byCategory, CATEGORIES, 'Compatibility facts.totals.byCategory');
  if (!isObject(value.totals.byStatus)) throw invalid('Compatibility facts.totals.byStatus must be an object');
  const byStatus = {};
  for (const [key, count] of Object.entries(value.totals.byStatus)) {
    if (!isText(key) || !isInt(count, 0)) throw invalid('Compatibility facts.totals.byStatus must map statuses to non-negative safe integers');
    byStatus[key] = count;
  }

  if (!Array.isArray(value.items)) throw invalid('Compatibility facts.items must be an array');
  const items = value.items.map((item, index) => parseFactItem(item, `Compatibility facts.items[${index}]`));

  exactKeys(value.flags, ['approved', 'runnable', 'byteVerified', 'notCompleteDiscovery'], 'Compatibility facts.flags');
  if (value.flags.approved !== false || value.flags.runnable !== false) {
    throw invalid('Compatibility facts must not claim approved/runnable');
  }
  if (value.flags.byteVerified !== false) throw invalid('Compatibility facts.byteVerified must be false');
  if (value.flags.notCompleteDiscovery !== true) throw invalid('Compatibility facts.notCompleteDiscovery must stay true (not a complete scan)');

  exactKeys(value.limits, ['network', 'bytes', 'external'], 'Compatibility facts.limits');
  for (const key of ['network', 'bytes', 'external']) {
    if (value.limits[key] !== false) throw invalid(`Compatibility facts.limits.${key} must be false`);
  }

  return Object.freeze({
    contract: RESOURCE_FACTS_CONTRACT,
    sourceVersion,
    coverage: Object.freeze({ ...coverage, bytesChecked: false, externalChecked: false }),
    totals: Object.freeze({ ...totals, byCategory, byStatus: Object.freeze(byStatus) }),
    items: Object.freeze(items),
    flags: Object.freeze({ approved: false, runnable: false, byteVerified: false, notCompleteDiscovery: true }),
    limits: Object.freeze({ network: false, bytes: false, external: false })
  });
}

/**
 * 严格解析公开 unsupported 行。
 *
 * 值域：capability/reason 必须命中同一份公开注册（工厂共用该注册）；
 * 去重：按结构化二元组 `(capability, reason)` 判重，**不用分隔符拼接**；
 * 重复即非规范编码，整份拒绝（工厂负责归并，parser 只接受唯一规范形）。
 */
function parseUnsupported(value) {
  if (!Array.isArray(value)) throw invalid('Compatibility unsupported must be an array');
  const seen = new Map();
  const rows = value.map((row, index) => {
    exactKeys(row, ['capability', 'reason'], `Compatibility unsupported[${index}]`);
    // 不回显原值：固定拒绝原因，避免把可疑 token 带进错误面。
    if (!isPublicCapability(row.capability)) {
      throw invalid(`Compatibility unsupported[${index}].capability is not a registered public value`);
    }
    if (!isPublicReason(row.reason)) {
      throw invalid(`Compatibility unsupported[${index}].reason is not a registered public value`);
    }
    const reasons = seen.get(row.capability);
    if (reasons !== undefined && reasons.has(row.reason)) {
      throw invalid('Compatibility unsupported repeats a capability/reason pair (non-canonical encoding)');
    }
    if (reasons === undefined) seen.set(row.capability, new Set([row.reason]));
    else reasons.add(row.reason);
    return Object.freeze({ capability: row.capability, reason: row.reason });
  });
  return Object.freeze(rows);
}

/**
 * 严格解析 `creator-panel-compatibility@1`。
 * @param {unknown} value 线上结果
 * @param {{projectId: string, authorRevision: number}} [expected] 请求回显校验
 */
export function parseCompatibility(value, expected) {
  assertJsonData(value, 'Compatibility result');
  exactKeys(
    value,
    ['contract', 'projectId', 'authorRevision', 'sourceVersion', 'facts', 'unsupported', 'unsupportedPrivateLocations'],
    'Compatibility result'
  );
  if (value.contract !== COMPATIBILITY_CONTRACT) throw invalid('Compatibility result contract mismatch');
  if (!isText(value.projectId)) throw invalid('Compatibility result projectId must be a non-empty string');
  if (!isInt(value.authorRevision, 0)) throw invalid('Compatibility result authorRevision must be a non-negative safe integer');

  if (expected !== undefined && expected !== null) {
    if (expected.projectId !== undefined && value.projectId !== expected.projectId) {
      throw invalid('Compatibility result projectId differs from the request');
    }
    if (expected.authorRevision !== undefined && value.authorRevision !== expected.authorRevision) {
      throw invalid('Compatibility result authorRevision differs from the request');
    }
  }

  const sourceVersion = parseSourceVersion(value.sourceVersion, 'Compatibility sourceVersion');
  if (sourceVersion.checkpoint.projectId !== value.projectId) {
    throw invalid('Compatibility sourceVersion.projectId differs from the result projectId');
  }
  // 修订一致性：面板的 authorRevision 必须就是宿主可信 checkpoint 的版本，不允许重写或对齐。
  if (sourceVersion.checkpoint.version !== value.authorRevision) {
    throw invalid('Compatibility sourceVersion.version differs from authorRevision');
  }
  if (!isInt(value.unsupportedPrivateLocations, 0)) {
    throw invalid('Compatibility unsupportedPrivateLocations must be a non-negative safe integer');
  }

  return Object.freeze({
    contract: COMPATIBILITY_CONTRACT,
    projectId: value.projectId,
    authorRevision: value.authorRevision,
    sourceVersion,
    facts: parseFacts(value.facts, sourceVersion),
    unsupported: parseUnsupported(value.unsupported),
    unsupportedPrivateLocations: value.unsupportedPrivateLocations
  });
}

/** codec shape（typert registry 需要 `{mode:'strict', typeSymbol, create()}`；本文件只导出 parse 工厂）。 */
export function compatibilityCodec() {
  return Object.freeze({ parse: (value) => parseCompatibility(value) });
}

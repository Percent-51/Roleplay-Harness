// rph-work-carrier@2 — 载体域契约常量与通用工具（r2 返修版）。
// 相对 @1 的破坏性边界（旧试验产物显式拒绝，不做隐式迁移）：
//   - 作品 PNG 块名改为私有块 `rpWK`（第一字母 r=ancillary，第二字母 p=private，
//     第三字母 W=大写保留位，第四字母 K=大写 unsafe-to-copy）；旧试验块 `wORK` 明确报 E_PNG_LEGACY_CHUNK。
//   - 载荷版本 2；清单 contract `rph-work-archive@2`（新增 included 扩展文件闭包与 contentSha256）。
//   - 预算不再内置 4096/200/10000 之类产品容量常数；只保留现 loader 30MiB 单文件合同，
//     其余预算必须由宿主显式 policy 提供，诊断逐项给出 actual/limit/declared。
// 只读契约：本模块不读写文件系统、不执行归档内代码、不接触宿主/秘密。
import { createHash } from 'node:crypto';

export const WORK_ARCHIVE_CONTRACT = 'rph-work-archive@2';
export const WORK_CARRIER_CONTRACT = 'rph-work-carrier@2';
export const PAYLOAD_MAGIC = 'RPHW';
export const PAYLOAD_TRAILER = 'ENDP';
export const PAYLOAD_VERSION = 2;
export const HEADER_BYTES = 16;
export const TRAILER_BYTES = 8; // 'ENDP' + crc32
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// 私有辅助块：r=ancillary, p=private, W=保留位(必须大写), K=unsafe-to-copy。
// 不是 PNG 公共注册块名，不占用公共命名空间；第三字母大写满足 PNG 保留位规则。
export const PNG_WORK_CHUNK = 'rpWK';
export const PNG_LEGACY_WORK_CHUNKS = Object.freeze(['wORK']);
export const ARCHIVE_EXTENSION = '.rphwork';
export const ARCHIVE_MEDIA_TYPE = 'application/vnd.rph.work-archive';

// 现 loader 单文件上限合同（30 MiB）。载体不得提高，也不发明体积阈值。
export const SINGLE_FILE_LIMIT_BYTES = 30 * 1024 * 1024;

export const ENTRY_ROLES = ['content', 'rules', 'ui', 'code', 'asset', 'declaration', 'cover'];
export const EXTENSION_ROLES = ['architecture', 'ui', 'code', 'rules', 'world', 'asset'];
export const TRUST_KINDS = ['code', 'ui', 'asset-script'];
export const DELIVERY_KINDS = ['included', 'host', 'external'];
export const EXTERNAL_KINDS = ['template', 'extension', 'module', 'service'];
export const PROVENANCE_ORIGINS = ['native', 'converted'];

// 宿主导入预算：宿主显式 policy 参数。只有 maxFileBytes 有产品已定默认（30MiB 单文件合同）；
// 其余默认 null = 宿主未声明，诊断 declared:false，不把实现新设常数伪装成产品容量限制。
export const DEFAULT_BUDGET = Object.freeze({
  maxFileBytes: SINGLE_FILE_LIMIT_BYTES,
  maxEntries: null,
  maxPathLength: null,
  maxTotalBytes: null,
  maxManifestBytes: null,
});
export const BUDGET_KEYS = Object.freeze(Object.keys(DEFAULT_BUDGET));

export const ERR = Object.freeze({
  INPUT: 'E_INPUT', NOT_PNG: 'E_NOT_PNG', PNG_TRUNCATED: 'E_PNG_TRUNCATED',
  PNG_CRC: 'E_PNG_CRC', PNG_STRUCTURE: 'E_PNG_STRUCTURE', PNG_TRAILING: 'E_PNG_TRAILING',
  PNG_DUPLICATE_PAYLOAD: 'E_PNG_DUPLICATE_PAYLOAD', PNG_WORK_LENGTH: 'E_PNG_WORK_LENGTH',
  PNG_LEGACY_CHUNK: 'E_PNG_LEGACY_CHUNK', PNG_IMAGE: 'E_PNG_IMAGE',
  PAYLOAD_MAGIC: 'E_PAYLOAD_MAGIC', PAYLOAD_VERSION: 'E_PAYLOAD_VERSION',
  PAYLOAD_TRUNCATED: 'E_PAYLOAD_TRUNCATED', PAYLOAD_CRC: 'E_PAYLOAD_CRC',
  PAYLOAD_LENGTH: 'E_PAYLOAD_LENGTH', PAYLOAD_TRAILING: 'E_PAYLOAD_TRAILING',
  MANIFEST_JSON: 'E_MANIFEST_JSON', MANIFEST_CONTRACT: 'E_MANIFEST_CONTRACT',
  MANIFEST_SHAPE: 'E_MANIFEST_SHAPE', MANIFEST_ORDER: 'E_MANIFEST_ORDER',
  PATH_INVALID: 'E_PATH_INVALID', PATH_ABSOLUTE: 'E_PATH_ABSOLUTE',
  PATH_TRAVERSAL: 'E_PATH_TRAVERSAL', PATH_DUPLICATE: 'E_PATH_DUPLICATE',
  PATH_CONFLICT: 'E_PATH_CONFLICT', PATH_RESERVED: 'E_PATH_RESERVED',
  ENTRY_DUP: 'E_ENTRY_DUP', ENTRY_MISSING: 'E_ENTRY_MISSING', ENTRY_EXTRA: 'E_ENTRY_EXTRA',
  ENTRY_HASH: 'E_ENTRY_HASH', ENTRY_SIZE: 'E_ENTRY_SIZE', ENTRY_MEDIA: 'E_ENTRY_MEDIA',
  ENTRY_ROLE: 'E_ENTRY_ROLE', ENTRY_INFLATE: 'E_ENTRY_INFLATE', ENTRY_EXEC: 'E_ENTRY_EXEC',
  ENTRY_SOURCE: 'E_ENTRY_SOURCE',
  EXTENSION_INCOMPLETE: 'E_EXTENSION_INCOMPLETE', EXTENSION_FILE_MISSING: 'E_EXTENSION_FILE_MISSING',
  EXTENSION_CONTENT: 'E_EXTENSION_CONTENT', EXTENSION_DECL: 'E_EXTENSION_DECL',
  TRUST_UNDECLARED: 'E_TRUST_UNDECLARED', TRUST_INVALID: 'E_TRUST_INVALID',
  BUDGET_FILE: 'E_BUDGET_FILE', BUDGET_TOTAL: 'E_BUDGET_TOTAL',
  BUDGET_ENTRIES: 'E_BUDGET_ENTRIES', BUDGET_PATH: 'E_BUDGET_PATH',
  BUDGET_MANIFEST: 'E_BUDGET_MANIFEST',
  COVER_REQUIRED: 'E_COVER_REQUIRED', COVER_INVALID: 'E_COVER_INVALID',
  HOST_CONTEXT: 'E_HOST_CONTEXT', OUTPUT_TARGET: 'E_OUTPUT_TARGET',
  MATERIALIZE_LINK: 'E_MATERIALIZE_LINK', WORK_TAMPERED: 'E_WORK_TAMPERED',
  UNSUPPORTED: 'E_UNSUPPORTED',
});

export class CarrierError extends Error {
  constructor(code, message, detail = null) {
    super(`${code}: ${message}`);
    this.name = 'CarrierError';
    this.code = code;
    this.detail = detail;
  }
}

export const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && !Buffer.isBuffer(value) &&
  !(value instanceof Uint8Array) && Object.getPrototypeOf(value) === Object.prototype;

export const sha256Hex = (data) =>
  createHash('sha256').update(Buffer.isBuffer(data) ? data : Buffer.from(data)).digest('hex');

export const sha256OfJson = (value) => sha256Hex(Buffer.from(canonicalJson(value), 'utf8'));

/** 稳定 JSON：对象键递归排序、无空白、UTF-8。清单与其身份哈希以此为准。 */
export function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new CarrierError(ERR.MANIFEST_SHAPE, 'non-finite number in manifest');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  }
  throw new CarrierError(ERR.MANIFEST_SHAPE, `unsupported value type: ${typeof value}`);
}

/** 深冻结纯数据对象（用于已校验清单，防止调用者可变对象绕过完整性）。 */
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Buffer.isBuffer(value) || value instanceof Uint8Array) return value;
  if (Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

export function normalizeBudget(input) {
  const budget = { ...DEFAULT_BUDGET };
  if (input === undefined || input === null) return budget;
  if (!isPlainObject(input)) throw new CarrierError(ERR.INPUT, 'policy.budget must be an object');
  for (const key of Object.keys(input)) {
    if (!BUDGET_KEYS.includes(key)) throw new CarrierError(ERR.INPUT, `unknown budget key: ${key}`);
    const value = input[key];
    if (value === null || value === undefined) { budget[key] = null; continue; }
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new CarrierError(ERR.INPUT, `budget.${key} must be a non-negative safe integer or null`);
    }
    budget[key] = value;
  }
  return budget;
}

/** 实际值/限制值诊断：limit null 时显式 declared:false，不把缺省当已声明阈值。 */
export function budgetDiagnostics(actual, budget) {
  const rows = [
    { resource: 'entries', actual: actual.entries, limit: budget.maxEntries },
    { resource: 'fileBytesMax', actual: actual.fileBytesMax, limit: budget.maxFileBytes },
    { resource: 'totalBytes', actual: actual.totalBytes, limit: budget.maxTotalBytes },
    { resource: 'pathLengthMax', actual: actual.pathLengthMax, limit: budget.maxPathLength },
    { resource: 'manifestBytes', actual: actual.manifestBytes, limit: budget.maxManifestBytes },
  ];
  return rows.map((row) => {
    const declared = row.limit !== null && row.limit !== undefined;
    return {
      ...row,
      declared,
      over: declared && row.actual > row.limit,
      note: declared ? null : 'host-policy-not-set',
    };
  });
}

export function requireBudget(actual, budget) {
  const diagnostics = budgetDiagnostics(actual, budget);
  const over = diagnostics.find((row) => row.over);
  if (!over) return diagnostics;
  const code = over.resource === 'entries' ? ERR.BUDGET_ENTRIES
    : over.resource === 'fileBytesMax' ? ERR.BUDGET_FILE
      : over.resource === 'totalBytes' ? ERR.BUDGET_TOTAL
        : over.resource === 'manifestBytes' ? ERR.BUDGET_MANIFEST : ERR.BUDGET_PATH;
  throw new CarrierError(code, `${over.resource} ${over.actual} exceeds host policy limit ${over.limit}`, { diagnostics });
}

export const toBuffer = (value) => Buffer.isBuffer(value) ? value : Buffer.from(value);

/** PNG 块类型位：返回四个大写注释属性，便于文档/测试核对私有位与保留位。 */
export function pngChunkTypeBits(type) {
  if (typeof type !== 'string' || !/^[A-Za-z]{4}$/.test(type)) {
    throw new CarrierError(ERR.PNG_STRUCTURE, `invalid PNG chunk type ${type}`);
  }
  const letters = type.split('');
  return {
    type,
    ancillary: letters[0] === letters[0].toLowerCase(),
    private: letters[1] === letters[1].toLowerCase(),
    reservedBitValid: letters[2] === letters[2].toUpperCase(),
    safeToCopy: letters[3] === letters[3].toLowerCase(),
    public: letters[1] === letters[1].toUpperCase(),
  };
}

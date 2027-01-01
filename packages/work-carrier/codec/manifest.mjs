// 作品归档清单 @2：声明期校验（解压前）+ 解码后逐文件身份校验。
// 新增：included 扩展必须有可核对的必要文件闭包与 contentSha256（内容身份）；
//       host/external 扩展可声明 contentSha256 供准备期解析核验；
//       预算先检查清单声明（条目数/声明大小/路径长度/manifest 大小），再受限解压。
import {
  CarrierError, ERR, WORK_ARCHIVE_CONTRACT, ENTRY_ROLES, EXTENSION_ROLES, TRUST_KINDS,
  DELIVERY_KINDS, EXTERNAL_KINDS, PROVENANCE_ORIGINS, canonicalJson, sha256Hex, sha256OfJson,
  toBuffer, isPlainObject, requireBudget,
} from './contract.mjs';

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._/@-]{1,119}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const MEDIA_RE = /^[a-z0-9][a-z0-9.+-]*\/[A-Za-z0-9][A-Za-z0-9.+-]*$/;
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const FORBIDDEN_SEGMENT = /[<>:"|?*\\\u0000-\u001f]/;

const MANIFEST_KEYS = ['contract', 'work', 'template', 'extensions', 'requires', 'provenance', 'cover', 'entries', 'entryCount', 'totalBytes'];
const WORK_KEYS = ['id', 'title', 'version', 'formatVersion', 'author', 'description', 'license'];
const TEMPLATE_KEYS = ['id', 'version', 'contentSha256'];
const EXTENSION_KEYS = ['id', 'version', 'role', 'delivery', 'files', 'contentSha256'];
const REQUIRES_KEYS = ['trust', 'external'];
const TRUST_KEYS = ['extensionId', 'kind', 'reason'];
const EXTERNAL_KEYS = ['id', 'version', 'kind', 'optional', 'contentSha256'];
const PROVENANCE_KEYS = ['origin', 'converter', 'sourceId'];
const COVER_KEYS = ['path', 'mediaType'];
const ENTRY_KEYS = ['path', 'bytes', 'sha256', 'mediaType', 'role', 'extension', 'executable', 'source'];
const SOURCE_KEYS = ['kind', 'ref'];
const SOURCE_KINDS = ['author-file', 'converted', 'generated'];

function bad(message, detail) { throw new CarrierError(ERR.MANIFEST_SHAPE, message, detail); }

function assertObject(value, where, allowed, required) {
  if (!isPlainObject(value)) bad(`${where} must be a plain object`);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) bad(`${where} has unknown field ${key}`, { field: key });
  }
  for (const key of required) {
    if (!(key in value)) bad(`${where} missing required field ${key}`, { field: key });
  }
}

function assertString(value, where, { min = 1, max = Infinity, pattern = null } = {}) {
  if (typeof value !== 'string') bad(`${where} must be a string`);
  if (value.length < min || value.length > max) bad(`${where} length ${value.length} outside [${min},${max}]`);
  if (pattern && !pattern.test(value)) bad(`${where} has invalid syntax`, { value: value.slice(0, 120) });
  return value;
}

const assertId = (value, where) => assertString(value, where, { pattern: ID_RE });
const assertVersion = (value, where) => assertString(value, where, { pattern: VERSION_RE });
function assertSha(value, where) { return assertString(value, where, { min: 64, max: 64, pattern: SHA_RE }); }

/**
 * 相对路径严格校验：绝对/盘符/穿越/UNC/控制符/Windows 保留名/非 NFC/重复分隔一律拒绝。
 * 长度上限不在此处发明，由宿主 budget.maxPathLength 显式限制（诊断给 actual/limit）。
 */
export function validateRelPath(relPath, where = 'path') {
  if (typeof relPath !== 'string' || relPath.length === 0) {
    throw new CarrierError(ERR.PATH_INVALID, `${where} must be a non-empty string`);
  }
  if (relPath.normalize('NFC') !== relPath) throw new CarrierError(ERR.PATH_INVALID, `${where} must be NFC normalized`);
  if (relPath.startsWith('//') || relPath.startsWith('/') || relPath.startsWith('\\')) {
    throw new CarrierError(ERR.PATH_ABSOLUTE, `${where} must be relative (${relPath.slice(0, 120)})`);
  }
  if (/^[A-Za-z]:/.test(relPath)) throw new CarrierError(ERR.PATH_ABSOLUTE, `${where} must not carry a drive letter`);
  const segments = relPath.split('/');
  if (segments.some((segment) => segment === '')) {
    throw new CarrierError(ERR.PATH_INVALID, `${where} has empty segment (leading/trailing/double slash)`);
  }
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new CarrierError(ERR.PATH_TRAVERSAL, `${where} contains traversal segment`);
  }
  for (const segment of segments) {
    if (FORBIDDEN_SEGMENT.test(segment)) throw new CarrierError(ERR.PATH_INVALID, `${where} has forbidden character in segment`);
    if (/[. ]$/.test(segment)) throw new CarrierError(ERR.PATH_INVALID, `${where} has segment ending with dot/space`);
    if (WIN_RESERVED.test(segment)) throw new CarrierError(ERR.PATH_RESERVED, `${where} uses reserved device name`);
  }
  if (relPath === 'manifest.json' || relPath.startsWith('manifest.json/')) {
    throw new CarrierError(ERR.PATH_RESERVED, `${where} collides with reserved manifest path`);
  }
  return relPath;
}

function assertPathSet(entries) {
  const seenExact = new Set();
  const seenFold = new Map();
  for (const entry of entries) {
    if (seenExact.has(entry.path)) throw new CarrierError(ERR.PATH_DUPLICATE, `duplicate path ${entry.path}`);
    seenExact.add(entry.path);
    const fold = entry.path.toLowerCase();
    if (seenFold.has(fold)) {
      throw new CarrierError(ERR.PATH_DUPLICATE, `case-colliding paths ${seenFold.get(fold)} and ${entry.path}`);
    }
    seenFold.set(fold, entry.path);
  }
  for (const entry of entries) {
    const segments = entry.path.split('/');
    let prefix = '';
    for (let i = 0; i < segments.length - 1; i += 1) {
      prefix = prefix === '' ? segments[i] : `${prefix}/${segments[i]}`;
      if (seenFold.has(prefix.toLowerCase())) {
        throw new CarrierError(ERR.PATH_CONFLICT, `file/directory conflict at ${prefix} (for ${entry.path})`);
      }
    }
  }
}

function validateSource(source, where) {
  assertObject(source, where, SOURCE_KEYS, ['kind']);
  if (!SOURCE_KINDS.includes(source.kind)) bad(`${where}.kind must be one of ${SOURCE_KINDS.join('|')}`);
  if ('ref' in source) assertString(source.ref, `${where}.ref`, { max: 300 });
}

function validateProvenance(provenance) {
  assertObject(provenance, 'manifest.provenance', PROVENANCE_KEYS, ['origin']);
  if (!PROVENANCE_ORIGINS.includes(provenance.origin)) bad(`manifest.provenance.origin must be one of ${PROVENANCE_ORIGINS.join('|')}`);
  if ('converter' in provenance) {
    assertObject(provenance.converter, 'manifest.provenance.converter', ['id', 'version'], ['id', 'version']);
    assertId(provenance.converter.id, 'manifest.provenance.converter.id');
    assertVersion(provenance.converter.version, 'manifest.provenance.converter.version');
  }
  if ('sourceId' in provenance) assertString(provenance.sourceId, 'manifest.provenance.sourceId', { max: 300 });
}

/** 扩展必要文件闭包的内容身份：对 (path, sha256) 排序串做 sha256。 */
export function extensionContentSha256(entries, extensionId) {
  const files = entries
    .filter((entry) => entry.extension === extensionId)
    .map((entry) => `${entry.path}\n${entry.sha256}`)
    .sort();
  return sha256Hex(Buffer.from(files.join('\n'), 'utf8'));
}

function validateCoverDeclaration(cover, entries) {
  if (cover === null || cover === undefined) return null;
  assertObject(cover, 'manifest.cover', COVER_KEYS, ['path', 'mediaType']);
  validateRelPath(cover.path, 'manifest.cover.path');
  if (cover.mediaType !== 'image/png') bad('manifest.cover.mediaType must be image/png');
  const match = entries.find((entry) => entry.path === cover.path);
  if (!match) throw new CarrierError(ERR.COVER_REQUIRED, `cover path ${cover.path} not present in entries`);
  if (match.role !== 'cover') bad(`entry ${cover.path} must have role cover`);
  return { path: cover.path, mediaType: 'image/png' };
}

function validateExtensions(manifest, entries) {
  if (!Array.isArray(manifest.extensions)) bad('manifest.extensions must be an array');
  const extById = new Map();
  for (const [index, extension] of manifest.extensions.entries()) {
    const where = `manifest.extensions[${index}]`;
    assertObject(extension, where, EXTENSION_KEYS, ['id', 'version', 'role', 'delivery']);
    assertId(extension.id, `${where}.id`);
    assertVersion(extension.version, `${where}.version`);
    if (!EXTENSION_ROLES.includes(extension.role)) bad(`${where}.role must be one of ${EXTENSION_ROLES.join('|')}`);
    if (!DELIVERY_KINDS.includes(extension.delivery)) bad(`${where}.delivery must be one of ${DELIVERY_KINDS.join('|')}`);
    const fold = extension.id.toLowerCase();
    if (extById.has(fold)) bad(`${where}.id duplicates ${extById.get(fold).id}`);
    const files = extension.files;
    if (files !== undefined) {
      if (!Array.isArray(files)) bad(`${where}.files must be an array`);
      for (const file of files) validateRelPath(file, `${where}.files[]`);
      if (new Set(files).size !== files.length) throw new CarrierError(ERR.PATH_DUPLICATE, `${where}.files has duplicates`);
    }
    if ('contentSha256' in extension) assertSha(extension.contentSha256, `${where}.contentSha256`);
    // included 扩展：必须有非空必要文件闭包，并核对其内容身份；伪声明/缺文件直接拒绝。
    if (extension.delivery === 'included') {
      if (!Array.isArray(files) || files.length === 0) {
        throw new CarrierError(ERR.EXTENSION_INCOMPLETE,
          `${where} (${extension.id}) is delivery:included but declares no necessary files`);
      }
      if (!('contentSha256' in extension)) {
        throw new CarrierError(ERR.EXTENSION_INCOMPLETE,
          `${where} (${extension.id}) is delivery:included but declares no contentSha256`);
      }
      const actual = extensionContentSha256(entries, extension.id);
      if (actual !== extension.contentSha256) {
        throw new CarrierError(ERR.EXTENSION_CONTENT,
          `${where} (${extension.id}) contentSha256 ${extension.contentSha256} != actual ${actual}`);
      }
      const declaredSet = new Set(files);
      for (const entry of entries.filter((candidate) => candidate.extension === extension.id)) {
        if (!declaredSet.has(entry.path)) {
          throw new CarrierError(ERR.EXTENSION_FILE_MISSING,
            `${where} (${extension.id}) has entry ${entry.path} not listed in its file closure`);
        }
      }
      for (const file of files) {
        const entry = entries.find((candidate) => candidate.path === file);
        if (!entry) throw new CarrierError(ERR.EXTENSION_FILE_MISSING, `${where} (${extension.id}) file ${file} absent from entries`);
        if (entry.extension !== extension.id) {
          throw new CarrierError(ERR.EXTENSION_DECL, `${where} (${extension.id}) file ${file} not attributed to the extension`);
        }
      }
    } else if (Array.isArray(files) && files.length > 0) {
      throw new CarrierError(ERR.EXTENSION_DECL,
        `${where} (${extension.id}) is delivery:${extension.delivery}; only included extensions may carry files`);
    }
    extById.set(fold, extension);
  }
  // 条目引用的扩展必须已声明且角色一致；code/ui 条目必须绑定同角色扩展。
  for (const entry of entries) {
    if (!('extension' in entry)) {
      if (entry.role === 'code' || entry.role === 'ui') {
        bad(`entry ${entry.path} has role ${entry.role} but no extension binding`);
      }
      continue;
    }
    assertId(entry.extension, `entry ${entry.path}.extension`);
    const extension = extById.get(entry.extension.toLowerCase());
    if (!extension) throw new CarrierError(ERR.EXTENSION_DECL, `entry ${entry.path} references undeclared extension ${entry.extension}`);
    if (extension.delivery === 'included' && !(extension.files ?? []).includes(entry.path)) {
      throw new CarrierError(ERR.EXTENSION_FILE_MISSING, `entry ${entry.path} not declared in ${extension.id} closure`);
    }
    if (entry.role === 'code' || entry.role === 'ui') {
      if (extension.role !== entry.role) bad(`entry ${entry.path} role ${entry.role} does not match extension role ${extension.role}`);
      if (entry.role === 'code' && entry.executable !== false) {
        throw new CarrierError(ERR.ENTRY_EXEC,
          `entry ${entry.path} is carried code and must declare executable:false (data-only)`);
      }
    }
  }
  return extById;
}

function validateTrustDeclarations(manifest, extById) {
  assertObject(manifest.requires, 'manifest.requires', REQUIRES_KEYS, ['trust', 'external']);
  if (!Array.isArray(manifest.requires.trust)) bad('manifest.requires.trust must be an array');
  if (!Array.isArray(manifest.requires.external)) bad('manifest.requires.external must be an array');
  const trustKeys = new Set();
  for (const [index, trust] of manifest.requires.trust.entries()) {
    const where = `manifest.requires.trust[${index}]`;
    assertObject(trust, where, TRUST_KEYS, ['extensionId', 'kind']);
    assertId(trust.extensionId, `${where}.extensionId`);
    if (!TRUST_KINDS.includes(trust.kind)) bad(`${where}.kind must be one of ${TRUST_KINDS.join('|')}`);
    if ('reason' in trust) assertString(trust.reason, `${where}.reason`, { max: 300 });
    const extension = extById.get(trust.extensionId.toLowerCase());
    if (!extension) throw new CarrierError(ERR.TRUST_UNDECLARED, `${where} references undeclared extension ${trust.extensionId}`);
    if (!['code', 'ui'].includes(extension.role)) bad(`${where} extension role ${extension.role} is not an execution surface`);
    const key = `${trust.extensionId}\u0000${trust.kind}`;
    if (trustKeys.has(key)) bad(`duplicate trust requirement ${trust.extensionId}/${trust.kind}`);
    trustKeys.add(key);
  }
  for (const extension of manifest.extensions) {
    if (extension.role === 'code' || extension.role === 'ui') {
      const key = `${extension.id}\u0000${extension.role}`;
      if (!trustKeys.has(key)) {
        throw new CarrierError(ERR.TRUST_UNDECLARED,
          `extension ${extension.id} (${extension.role}) carries executable content but declares no trust requirement`);
      }
    }
  }
  const externalKeys = new Set();
  for (const [index, external] of manifest.requires.external.entries()) {
    const where = `manifest.requires.external[${index}]`;
    assertObject(external, where, EXTERNAL_KEYS, ['id', 'version', 'kind']);
    assertId(external.id, `${where}.id`);
    assertVersion(external.version, `${where}.version`);
    if (!EXTERNAL_KINDS.includes(external.kind)) bad(`${where}.kind must be one of ${EXTERNAL_KINDS.join('|')}`);
    if ('optional' in external && typeof external.optional !== 'boolean') bad(`${where}.optional must be boolean`);
    if ('contentSha256' in external) assertSha(external.contentSha256, `${where}.contentSha256`);
    const key = `${external.kind}\u0000${external.id}\u0000${external.version}`;
    if (externalKeys.has(key)) bad(`duplicate external dependency ${external.id}`);
    externalKeys.add(key);
  }
}

/**
 * 声明期严格校验（**不解压任何条目**）。预算在这里先于解压检查：
 * 条目数、声明字节总数、单文件声明字节、路径长度、manifest 字节数。
 * @returns {manifest, entries:声明条目, cover, provenance, actuals, diagnostics, extById}
 */
export function validateManifestDeclarations(manifest, budget, opts = {}) {
  assertObject(manifest, 'manifest', MANIFEST_KEYS, ['contract', 'work', 'template', 'extensions', 'requires', 'entries', 'entryCount', 'totalBytes']);
  if (manifest.contract !== WORK_ARCHIVE_CONTRACT) {
    throw new CarrierError(ERR.MANIFEST_CONTRACT,
      `unsupported manifest contract ${manifest.contract} (this carrier implements ${WORK_ARCHIVE_CONTRACT}; @1 trial artifacts are not auto-migrated)`);
  }
  assertObject(manifest.work, 'manifest.work', WORK_KEYS, ['id', 'title', 'version', 'formatVersion', 'author']);
  assertId(manifest.work.id, 'manifest.work.id');
  assertString(manifest.work.title, 'manifest.work.title', { max: 200 });
  assertVersion(manifest.work.version, 'manifest.work.version');
  if (!Number.isSafeInteger(manifest.work.formatVersion) || manifest.work.formatVersion < 1) {
    bad('manifest.work.formatVersion must be a positive integer');
  }
  assertString(manifest.work.author, 'manifest.work.author', { max: 120 });
  if ('description' in manifest.work) assertString(manifest.work.description, 'manifest.work.description', { max: 4000 });
  if ('license' in manifest.work) assertString(manifest.work.license, 'manifest.work.license', { max: 120 });

  assertObject(manifest.template, 'manifest.template', TEMPLATE_KEYS, ['id', 'version']);
  assertId(manifest.template.id, 'manifest.template.id');
  assertVersion(manifest.template.version, 'manifest.template.version');
  if ('contentSha256' in manifest.template) assertSha(manifest.template.contentSha256, 'manifest.template.contentSha256');

  if (!Array.isArray(manifest.entries) || manifest.entries.length === 0) bad('manifest.entries must be a non-empty array');
  const entries = [];
  const byPath = new Map();
  for (const [index, raw] of manifest.entries.entries()) {
    const where = `manifest.entries[${index}]`;
    assertObject(raw, where, ENTRY_KEYS, ['path', 'bytes', 'sha256', 'mediaType', 'role']);
    validateRelPath(raw.path, `${where}.path`);
    if (!Number.isSafeInteger(raw.bytes) || raw.bytes < 0) bad(`${where}.bytes must be a non-negative safe integer`);
    assertSha(raw.sha256, `${where}.sha256`);
    assertString(raw.mediaType, `${where}.mediaType`, { pattern: MEDIA_RE });
    if (!ENTRY_ROLES.includes(raw.role)) bad(`${where}.role must be one of ${ENTRY_ROLES.join('|')}`);
    if ('extension' in raw) assertId(raw.extension, `${where}.extension`);
    if ('executable' in raw && typeof raw.executable !== 'boolean') bad(`${where}.executable must be boolean`);
    if ('source' in raw) validateSource(raw.source, `${where}.source`);
    if (byPath.has(raw.path)) throw new CarrierError(ERR.PATH_DUPLICATE, `duplicate path ${raw.path}`);
    byPath.set(raw.path, raw);
    entries.push({ ...raw });
  }
  assertPathSet(entries);
  for (let i = 1; i < entries.length; i += 1) {
    if (!(entries[i - 1].path < entries[i].path)) {
      throw new CarrierError(ERR.MANIFEST_ORDER, `manifest.entries must be sorted by path (index ${i})`);
    }
  }
  const extById = validateExtensions(manifest, entries);
  validateTrustDeclarations(manifest, extById);

  const provenance = 'provenance' in manifest ? (validateProvenance(manifest.provenance), manifest.provenance) : null;
  const cover = validateCoverDeclaration(manifest.cover ?? null, entries);
  for (const entry of entries) {
    if (entry.role === 'cover' && (!cover || cover.path !== entry.path)) {
      bad(`entry ${entry.path} has role cover but is not the declared manifest.cover`);
    }
  }
  if (manifest.entryCount !== entries.length) {
    throw new CarrierError(ERR.MANIFEST_SHAPE, `manifest.entryCount ${manifest.entryCount} != ${entries.length}`);
  }
  const totalBytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  if (manifest.totalBytes !== totalBytes) {
    throw new CarrierError(ERR.MANIFEST_SHAPE, `manifest.totalBytes ${manifest.totalBytes} != ${totalBytes}`);
  }
  if (opts.manifestBytes) {
    const canonical = Buffer.from(canonicalJson(manifest), 'utf8');
    if (!canonical.equals(opts.manifestBytes)) bad('manifest is not in canonical serialized form');
  }
  const actuals = {
    entries: entries.length,
    fileBytesMax: entries.reduce((max, entry) => Math.max(max, entry.bytes), 0),
    totalBytes,
    pathLengthMax: entries.reduce((max, entry) => Math.max(max, entry.path.length), 0),
    manifestBytes: opts.manifestBytes ? opts.manifestBytes.length : Buffer.byteLength(canonicalJson(manifest), 'utf8'),
  };
  const diagnostics = requireBudget(actuals, budget);
  return { manifest, entries, cover, provenance, actuals, diagnostics, extById };
}

/** 解码后逐文件严格校验：数量/声明字节/sha256 与清单完全一致。 */
export function validateDecodedFiles(declarations, table) {
  const { entries } = declarations;
  if (!Array.isArray(table)) throw new CarrierError(ERR.ENTRY_MISSING, 'no decoded file table supplied');
  if (table.length < entries.length) {
    throw new CarrierError(ERR.ENTRY_MISSING, `manifest declares ${entries.length} files but carrier carries ${table.length}`);
  }
  if (table.length > entries.length) {
    throw new CarrierError(ERR.ENTRY_EXTRA, `carrier carries ${table.length} files but manifest declares ${entries.length}`);
  }
  const decoded = [];
  for (let i = 0; i < entries.length; i += 1) {
    const declaration = entries[i];
    const row = table[i];
    if (row.rawLength !== declaration.bytes) {
      throw new CarrierError(ERR.ENTRY_SIZE, `${declaration.path}: carried ${row.rawLength} bytes != declared ${declaration.bytes}`);
    }
    if (row.sha256 !== declaration.sha256) {
      throw new CarrierError(ERR.ENTRY_HASH, `${declaration.path}: sha256 mismatch（载荷块损坏或清单 sha 被篡改）`);
    }
    if (row.bytes.length !== declaration.bytes) {
      throw new CarrierError(ERR.ENTRY_SIZE, `${declaration.path}: decoded length mismatch`);
    }
    decoded.push({ ...declaration, declaredBytes: declaration.bytes, bytes: row.bytes });
  }
  return decoded;
}

/** 兼容组合入口（不校验 cover 图像有效性；codec 在拿到载体字节后做图像校验）。 */
export function validateManifest(manifest, table, budget, opts = {}) {
  const declarations = validateManifestDeclarations(manifest, budget, opts);
  const entries = validateDecodedFiles(declarations, table);
  return { ...declarations, entries };
}

export function identityOf(manifest, entries) {
  const entrySetSha256 = sha256Hex(Buffer.from(entries.map((entry) => `${entry.path}\n${entry.sha256}`).join('\n'), 'utf8'));
  return {
    workId: manifest.work.id,
    version: manifest.work.version,
    formatVersion: manifest.work.formatVersion,
    manifestSha256: sha256OfJson(manifest),
    entrySetSha256,
    entryCount: manifest.entryCount,
    totalBytes: manifest.totalBytes,
  };
}

const EXTENSION_MEDIA = {
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.html': 'text/html', '.css': 'text/css',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml',
  '.csv': 'text/csv', '.txt': 'text/plain', '.md': 'text/markdown',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};

export function inferMediaType(filePath) {
  const dot = filePath.lastIndexOf('.');
  if (dot === -1) return 'application/octet-stream';
  return EXTENSION_MEDIA[filePath.slice(dot).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * 从显式文件集合构建规范清单（只经声明文件，绝不递归工作区）。
 * included 扩展的 files/contentSha256 由条目的 extension 归属自动推导并闭合；
 * host/external 扩展只允许声明身份（版本 + 可选 contentSha256），不得携带文件。
 */
export function buildManifest({ work, template, extensions = [], requires = { trust: [], external: [] }, provenance, cover = null, files, budget }) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new CarrierError(ERR.INPUT, 'files must be a non-empty explicit array');
  }
  const normalized = [];
  for (const [index, raw] of files.entries()) {
    if (!isPlainObject(raw)) throw new CarrierError(ERR.INPUT, `files[${index}] must be an object`);
    for (const key of Object.keys(raw)) {
      if (!['path', 'bytes', 'mediaType', 'role', 'extension', 'executable', 'source'].includes(key)) {
        throw new CarrierError(ERR.INPUT, `files[${index}] has unknown field ${key}`);
      }
    }
    validateRelPath(raw.path, `files[${index}].path`);
    if (!(raw.bytes instanceof Uint8Array)) throw new CarrierError(ERR.INPUT, `files[${index}].bytes must be Buffer/Uint8Array`);
    if (!ENTRY_ROLES.includes(raw.role)) throw new CarrierError(ERR.INPUT, `files[${index}].role invalid`);
    if (raw.mediaType !== undefined && !MEDIA_RE.test(raw.mediaType)) throw new CarrierError(ERR.INPUT, `files[${index}].mediaType invalid`);
    if (raw.extension !== undefined) assertId(raw.extension, `files[${index}].extension`);
    if (raw.executable !== undefined && typeof raw.executable !== 'boolean') throw new CarrierError(ERR.INPUT, `files[${index}].executable must be boolean`);
    if (raw.source !== undefined) validateSource(raw.source, `files[${index}].source`);
    normalized.push(raw);
  }
  if (new Set(normalized.map((file) => file.path)).size !== normalized.length) {
    throw new CarrierError(ERR.PATH_DUPLICATE, 'duplicate explicit file path');
  }
  if (cover) {
    if (!isPlainObject(cover)) throw new CarrierError(ERR.INPUT, 'cover must be an object');
    validateRelPath(cover.path, 'cover.path');
    if (cover.mediaType !== 'image/png') throw new CarrierError(ERR.COVER_INVALID, 'cover must be image/png');
    const match = normalized.find((file) => file.path === cover.path);
    if (!match || match.role !== 'cover') {
      throw new CarrierError(ERR.COVER_REQUIRED, `cover path ${cover.path} must be declared with role cover in files`);
    }
  }
  const entries = normalized.map((file) => {
    const bytes = toBuffer(file.bytes);
    const entry = {
      path: file.path,
      bytes: bytes.length,
      sha256: sha256Hex(bytes),
      mediaType: file.mediaType ?? inferMediaType(file.path),
      role: file.role,
    };
    if (file.extension !== undefined) entry.extension = file.extension;
    if (file.executable !== undefined) entry.executable = file.executable;
    if (file.source !== undefined) entry.source = file.source;
    return entry;
  }).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const extensionSpecs = extensions.map((extension) => {
    if (!isPlainObject(extension)) throw new CarrierError(ERR.INPUT, 'extensions entries must be objects');
    const spec = {
      id: extension.id,
      version: extension.version,
      role: extension.role,
      delivery: extension.delivery,
    };
    if (extension.delivery === 'included') {
      const closure = entries.filter((entry) => entry.extension === extension.id).map((entry) => entry.path).sort();
      if (closure.length === 0) {
        throw new CarrierError(ERR.EXTENSION_INCOMPLETE,
          `extension ${extension.id} is delivery:included but no declared file is attributed to it`);
      }
      spec.files = closure;
      spec.contentSha256 = extensionContentSha256(entries, extension.id);
      if ('contentSha256' in extension && extension.contentSha256 !== spec.contentSha256) {
        throw new CarrierError(ERR.EXTENSION_CONTENT,
          `extension ${extension.id} declared contentSha256 ${extension.contentSha256} != computed ${spec.contentSha256}`);
      }
    } else if ('contentSha256' in extension) {
      spec.contentSha256 = extension.contentSha256;
    }
    return spec;
  });
  const entryPaths = new Set(entries.map((entry) => entry.path));
  for (const entry of entries) {
    if (!('extension' in entry)) continue;
    const spec = extensionSpecs.find((extension) => extension.id === entry.extension);
    if (!spec) throw new CarrierError(ERR.EXTENSION_DECL, `entry ${entry.path} references undeclared extension ${entry.extension}`);
    if (spec.delivery === 'included' && !(spec.files ?? []).includes(entry.path)) {
      throw new CarrierError(ERR.EXTENSION_FILE_MISSING, `entry ${entry.path} missing from ${spec.id} closure`);
    }
  }
  for (const spec of extensionSpecs) {
    for (const file of spec.files ?? []) {
      if (!entryPaths.has(file)) throw new CarrierError(ERR.EXTENSION_FILE_MISSING, `${spec.id} closure file ${file} absent from entries`);
    }
  }
  const manifest = {
    contract: WORK_ARCHIVE_CONTRACT,
    work,
    template,
    extensions: extensionSpecs,
    requires: {
      trust: requires.trust ?? [],
      external: (requires.external ?? []).map((external) => ({ ...external })),
    },
    entries,
    entryCount: entries.length,
    totalBytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
  };
  if (provenance !== undefined) manifest.provenance = provenance;
  manifest.cover = cover ? { path: cover.path, mediaType: 'image/png' } : null;
  const bytesByPath = new Map(normalized.map((file) => [file.path, toBuffer(file.bytes)]));
  const orderedTable = manifest.entries.map((entry) => {
    const bytes = bytesByPath.get(entry.path);
    return { rawLength: bytes.length, bytes, sha256: sha256Hex(bytes) };
  });
  const budgetIn = budget ?? { maxFileBytes: null, maxEntries: null, maxPathLength: null, maxTotalBytes: null, maxManifestBytes: null };
  const declarations = validateManifestDeclarations(manifest, budgetIn, { manifestBytes: Buffer.from(canonicalJson(manifest), 'utf8') });
  const decoded = validateDecodedFiles(declarations, orderedTable);
  return { ...declarations, entries: decoded, entryTable: orderedTable };
}

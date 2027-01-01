/**
 * 作品面板「分发/导入/预览/缺项/保存开始/关开」公开 wire 合同（本域新增）。
 *
 * 同时被 host 面与浏览器面引用，因此：
 *   - 不 import node:fs/path/url，不出现绝对安装路径，不 import 任何需要安装的包；
 *   - 只做结构解析：DTO 不含主机路径、trust 表、session 对象、raw error；
 *   - 输入在浏览器侧先解析（不合法不发请求），结果在 remote 与 host 两处各解析一次。
 *
 * 十一个 RPC 方法（见 CARRIER_RPC）：carrierImportPreview/carrierImportSave/carrierWorks/
 * carrierPlayOpen/carrierPlayReopen/carrierPlayClose/carrierSubmit/carrierReadTurn/
 * carrierReadLatestTurn/carrierSources/carrierExport。query-contract.mjs 只 spread 本文件生成的
 * SCHEMAS/DESCRIPTORS（按 name 去重）。
 */

export const CARRIER_CONTRACT_TAG = 'creator-panel-carrier@1';
export const PREVIEW_CONTRACT = 'creator-panel-carrier-preview@1';
export const SAVE_CONTRACT = 'creator-panel-carrier-save@1';
export const LIBRARY_CONTRACT = 'creator-panel-carrier-library@1';
export const PLAY_CONTRACT = 'creator-panel-carrier-play@1';
export const SUBMIT_CONTRACT = 'creator-panel-carrier-submit@1';
export const TURN_CONTRACT = 'creator-panel-carrier-turn@1';
export const SOURCES_CONTRACT = 'creator-panel-carrier-sources@1';
export const EXPORT_CONTRACT = 'creator-panel-carrier-export@1';

/** 缺项四类；浏览器只据此显示固定文案，不接收宿主内部原因。 */
export const MISSING_KINDS = Object.freeze(['template', 'resource', 'code-trust', 'ui-grant']);
export const MISSING_CODES = Object.freeze([
  'TEMPLATE_NOT_INSTALLED', 'RESOURCE_MISSING', 'RESOURCE_MISMATCH',
  'CODE_TRUST_MISSING', 'UI_GRANT_MISSING'
]);

export const PREVIEW_STATUSES = Object.freeze(['ok', 'plain-image', 'invalid']);
export const PREVIEW_CODES = Object.freeze(['PLAIN_IMAGE', 'CARRIER_INVALID']);
export const SAVE_STATUSES = Object.freeze(['saved', 'conflict', 'expired', 'refused']);
export const SAVE_CODES = Object.freeze(['SAVE_CONFLICT', 'PREVIEW_EXPIRED', 'SAVE_REFUSED']);
export const VERSION_STATUSES = Object.freeze(['pending', 'runnable']);
export const INSTANCE_STATUSES = Object.freeze(['open', 'closed']);
export const PLAY_ACTIONS = Object.freeze(['open', 'reopen', 'close']);
export const PLAY_STATUSES = Object.freeze(['ok', 'refused']);
export const PLAY_CODES = Object.freeze([
  'VERSION_NOT_RUNNABLE', 'ADMISSION_CHANGED', 'INSTANCE_MISMATCH', 'INSTANCE_CLOSED',
  'INSTANCE_BUSY', 'PLAY_REFUSED'
]);
export const SUBMIT_STATUSES = Object.freeze(['ok', 'unknown', 'refused']);
export const SUBMIT_CODES = Object.freeze([
  'SUBMIT_UNCONFIRMED', 'VERSION_NOT_RUNNABLE', 'INSTANCE_CLOSED', 'INSTANCE_BUSY', 'SUBMIT_REFUSED'
]);
export const TURN_STATUSES = Object.freeze(['ok', 'empty', 'unavailable']);
export const TURN_CODES = Object.freeze(['TURN_NOT_COMMITTED', 'TURN_UNAVAILABLE']);
/**
 * 第 11 个只读方法：按原 SQLite latest-cursor 读**已有权威正文**（重开/页面重建用）。
 * 与 carrierReadTurn 的区别：请求方不知道 requestId，正文的准确 requestId 由 host 权威游标给出。
 */
export const LATEST_TURN_CONTRACT = 'creator-panel-carrier-latest-turn@1';
export const LATEST_TURN_STATUSES = Object.freeze(['ok', 'empty', 'unavailable']);
export const LATEST_TURN_CODES = Object.freeze(['TURN_NOT_COMMITTED', 'TURN_UNAVAILABLE']);
export const EXPORT_KINDS = Object.freeze(['png', 'archive']);
export const EXPORT_STATUSES = Object.freeze(['ok', 'refused']);
export const EXPORT_CODES = Object.freeze([
  'EXPORT_SOURCE_INVALID', 'EXPORT_COVER_INVALID', 'EXPORT_CLOSURE_MISSING',
  'EXPORT_REFUSED', 'EXPORT_UNAVAILABLE'
]);
export const EXPORT_MEDIA_TYPES = Object.freeze({ png: 'image/png', archive: 'application/octet-stream' });
export const COVER_MEDIA_TYPE = 'image/png';

/** 单文件装载上限（既有 30MiB 合同）→ base64 粗上限；host 解码后仍按真实字节预算核。 */
export const MAX_CARRIER_BASE64_CHARS = 48 * 1024 * 1024;
export const MAX_COVER_BASE64_CHARS = 12 * 1024 * 1024;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@-]*$/;

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && value !== '';
const id = (value) => typeof value === 'string' && value.length <= 200 && ID_RE.test(value);

function invalid(message) {
  return Object.assign(new Error(message), { code: 'CREATOR_PANEL_RESULT_INVALID' });
}
function exactKeys(value, keys, subject) {
  const actual = Object.keys(value);
  if (actual.length !== keys.length) throw invalid(`${subject} must have exactly ${keys.length} fields`);
  for (const key of keys) if (!Object.hasOwn(value, key)) throw invalid(`${subject} is missing ${key}`);
  for (const key of actual) if (!keys.includes(key)) throw invalid(`${subject} has an unexpected field ${key}`);
}
function base64(value, subject, maxChars) {
  if (typeof value !== 'string' || value === '' || value.length > maxChars
    || value.length % 4 !== 0 || !BASE64_RE.test(value)) {
    throw invalid(`${subject} must be canonical base64 within the transport bound`);
  }
  return value;
}
function oneOf(value, list, subject) {
  if (!list.includes(value)) throw invalid(`${subject} is not a known value`);
  return value;
}
function nullable(value, check, subject) {
  if (value === null) return null;
  if (!check(value)) throw invalid(`${subject} has an invalid value`);
  return value;
}
function nonEmpty(value, subject) {
  if (!text(value)) throw invalid(`${subject} must be a non-empty string`);
  return value;
}
function stringOrNull(value, subject, allowEmpty = false) {
  if (value === null) return null;
  if (typeof value !== 'string') throw invalid(`${subject} must be a string or null`);
  if (!allowEmpty && value === '') throw invalid(`${subject} must not be empty`);
  return value;
}
function count(value, subject, allowZero = true) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) throw invalid(`${subject} must be a valid count`);
  return value;
}
function versionNumber(value, subject) {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value < 0) throw invalid(`${subject} must be a non-negative safe integer or null`);
  return value;
}
function expectedEcho(value, expected, keys, subject) {
  if (expected === undefined || expected === null) return;
  for (const key of keys) {
    if (expected[key] !== undefined && value[key] !== expected[key]) {
      throw invalid(`${subject} ${key} differs from the request`);
    }
  }
}

/* ------------------------------- 复合行解析 ------------------------------- */

export function parseMissingEntries(value, subject = 'missing') {
  if (!Array.isArray(value)) throw invalid(`${subject} must be an array`);
  const seen = new Set();
  return Object.freeze(value.map((entry) => {
    if (!object(entry)) throw invalid(`${subject}[] must be an object`);
    exactKeys(entry, ['kind', 'code', 'count'], `${subject}[]`);
    oneOf(entry.kind, MISSING_KINDS, `${subject}[].kind`);
    oneOf(entry.code, MISSING_CODES, `${subject}[].code`);
    count(entry.count, `${subject}[].count`, false);
    const tag = `${entry.kind}/${entry.code}`;
    if (seen.has(tag)) throw invalid(`${subject}[] repeats ${tag}`);
    seen.add(tag);
    return Object.freeze({ kind: entry.kind, code: entry.code, count: entry.count });
  }));
}

export function parseTemplate(value, subject = 'template') {
  if (!object(value)) throw invalid(`${subject} must be an object`);
  exactKeys(value, ['id', 'version'], subject);
  return Object.freeze({ id: nonEmpty(value.id, `${subject}.id`), version: nonEmpty(value.version, `${subject}.version`) });
}

export function parseCover(value, subject = 'cover') {
  if (!object(value)) throw invalid(`${subject} must be an object`);
  exactKeys(value, ['mediaType', 'bytes', 'base64'], subject);
  if (value.mediaType !== COVER_MEDIA_TYPE) throw invalid(`${subject}.mediaType must be image/png`);
  count(value.bytes, `${subject}.bytes`, false);
  return Object.freeze({
    mediaType: COVER_MEDIA_TYPE,
    bytes: value.bytes,
    base64: base64(value.base64, `${subject}.base64`, MAX_COVER_BASE64_CHARS)
  });
}

function parseCarrierInfo(value, subject) {
  if (!object(value)) throw invalid(`${subject} must be an object`);
  exactKeys(value, ['kind', 'bytes'], subject);
  oneOf(value.kind, EXPORT_KINDS, `${subject}.kind`);
  count(value.bytes, `${subject}.bytes`, false);
  return Object.freeze({ kind: value.kind, bytes: value.bytes });
}

function parseWork(value, subject) {
  if (!object(value)) throw invalid(`${subject} must be an object`);
  exactKeys(value, ['title', 'author', 'description', 'packageId', 'packageVersion', 'formatVersion'], subject);
  return Object.freeze({
    title: nonEmpty(value.title, `${subject}.title`),
    author: nonEmpty(value.author, `${subject}.author`),
    description: stringOrNull(value.description, `${subject}.description`, true),
    packageId: nonEmpty(value.packageId, `${subject}.packageId`),
    packageVersion: nonEmpty(value.packageVersion, `${subject}.packageVersion`),
    formatVersion: count(value.formatVersion, `${subject}.formatVersion`, false)
  });
}

export function parseInstanceRow(value, subject = 'instance') {
  if (!object(value)) throw invalid(`${subject} must be an object`);
  exactKeys(value, ['instanceId', 'status', 'version'], subject);
  return Object.freeze({
    instanceId: nonEmpty(value.instanceId, `${subject}.instanceId`),
    status: oneOf(value.status, INSTANCE_STATUSES, `${subject}.status`),
    version: versionNumber(value.version, `${subject}.version`)
  });
}

export function parseVersionRow(value, subject = 'version') {
  if (!object(value)) throw invalid(`${subject} must be an object`);
  exactKeys(value, ['versionId', 'packageId', 'packageDigest', 'template', 'title', 'author',
    'versionStatus', 'missing', 'cover', 'instances'], subject);
  if (!DIGEST_RE.test(value.packageDigest ?? '')) throw invalid(`${subject}.packageDigest must be sha256:<64 hex>`);
  if (!Array.isArray(value.instances)) throw invalid(`${subject}.instances must be an array`);
  const instanceIds = new Set();
  const instances = value.instances.map((entry) => {
    const parsed = parseInstanceRow(entry, `${subject}.instances[]`);
    if (instanceIds.has(parsed.instanceId)) throw invalid(`${subject}.instances[] repeats an instanceId`);
    instanceIds.add(parsed.instanceId);
    return parsed;
  });
  return Object.freeze({
    versionId: nonEmpty(value.versionId, `${subject}.versionId`),
    packageId: nonEmpty(value.packageId, `${subject}.packageId`),
    packageDigest: value.packageDigest,
    template: parseTemplate(value.template, `${subject}.template`),
    title: nonEmpty(value.title, `${subject}.title`),
    author: nonEmpty(value.author, `${subject}.author`),
    versionStatus: oneOf(value.versionStatus, VERSION_STATUSES, `${subject}.versionStatus`),
    missing: parseMissingEntries(value.missing, `${subject}.missing`),
    cover: value.cover === null ? null : parseCover(value.cover, `${subject}.cover`),
    instances: Object.freeze(instances)
  });
}

/* ------------------------------- 输入 schema ------------------------------ */

function inputSchema(keys, normalize, subject) {
  return Object.freeze({
    parse(value) {
      if (!object(value)) throw invalid(`${subject} must be an object`);
      exactKeys(value, keys, subject);
      return normalize(value);
    }
  });
}

export const ImportPreviewInputSchema = inputSchema(
  ['requestId', 'fileName', 'bytesBase64'], (value) => Object.freeze({
    requestId: nonEmpty(value.requestId, 'Preview requestId'),
    fileName: nonEmpty(value.fileName, 'Preview fileName'),
    bytesBase64: base64(value.bytesBase64, 'Preview bytesBase64', MAX_CARRIER_BASE64_CHARS)
  }), 'Carrier preview input');

export const ImportSaveInputSchema = inputSchema(
  ['requestId', 'previewToken'], (value) => Object.freeze({
    requestId: nonEmpty(value.requestId, 'Save requestId'),
    previewToken: nonEmpty(value.previewToken, 'Save previewToken')
  }), 'Carrier save input');

export const PlayOpenInputSchema = inputSchema(
  ['requestId', 'projectId', 'versionId'], (value) => Object.freeze({
    requestId: nonEmpty(value.requestId, 'Play requestId'),
    projectId: nonEmpty(value.projectId, 'Play projectId'),
    versionId: nonEmpty(value.versionId, 'Play versionId')
  }), 'Carrier play-open input');

export const PlayInstanceInputSchema = inputSchema(
  ['requestId', 'instanceId'], (value) => Object.freeze({
    requestId: nonEmpty(value.requestId, 'Play requestId'),
    instanceId: nonEmpty(value.instanceId, 'Play instanceId')
  }), 'Carrier play instance input');

export const SubmitInputSchema = inputSchema(
  ['requestId', 'instanceId', 'text'], (value) => {
    const body = value.text;
    if (typeof body !== 'string' || body.trim() === '') throw invalid('Submit text must be non-empty');
    return Object.freeze({
      requestId: nonEmpty(value.requestId, 'Submit requestId'),
      instanceId: nonEmpty(value.instanceId, 'Submit instanceId'),
      text: body
    });
  }, 'Carrier submit input');

export const ReadTurnInputSchema = inputSchema(
  ['requestId', 'instanceId'], (value) => Object.freeze({
    requestId: nonEmpty(value.requestId, 'Read requestId'),
    instanceId: nonEmpty(value.instanceId, 'Read instanceId')
  }), 'Carrier read-turn input');

/** latest 读取输入：requestId 只是调用关联 id；权威回合 requestId 由宿主游标给出。 */
export const ReadLatestTurnInputSchema = inputSchema(
  ['requestId', 'instanceId'], (value) => Object.freeze({
    requestId: nonEmpty(value.requestId, 'Read-latest requestId'),
    instanceId: nonEmpty(value.instanceId, 'Read-latest instanceId')
  }), 'Carrier read-latest-turn input');

export const ExportInputSchema = Object.freeze({
  parse(value) {
    if (!object(value)) throw invalid('Carrier export input must be an object');
    exactKeys(value, ['requestId', 'kind', 'sourceId', 'versionId', 'coverBase64'], 'Carrier export input');
    const requestId = nonEmpty(value.requestId, 'Export requestId');
    const kind = oneOf(value.kind, EXPORT_KINDS, 'Export kind');
    const sourceId = value.sourceId === null ? null : nonEmpty(value.sourceId, 'Export sourceId');
    const versionId = value.versionId === null ? null : nonEmpty(value.versionId, 'Export versionId');
    if ((sourceId === null) === (versionId === null)) throw invalid('Export needs exactly one of sourceId/versionId');
    const coverBase64 = value.coverBase64 === null
      ? null : base64(value.coverBase64, 'Export coverBase64', MAX_COVER_BASE64_CHARS);
    return Object.freeze({ requestId, kind, sourceId, versionId, coverBase64 });
  }
});

/** 零参方法：显式拒绝任何入参，不退化成“忽略多传”。 */
export const NoInputSchema = Object.freeze({
  parse(value) {
    if (value !== undefined && value !== null && (!object(value) || Object.keys(value).length > 0)) {
      throw invalid('This carrier query takes no input');
    }
    return Object.freeze({});
  }
});

/* ------------------------------- 结果解析 ------------------------------- */

export function parseImportPreview(value, expected) {
  if (!object(value)) throw invalid('Carrier preview must be an object');
  exactKeys(value, ['contract', 'status', 'requestId', 'previewToken', 'work', 'template', 'carrier', 'cover',
    'missing', 'saveAllowed', 'startAllowed', 'code'], 'Carrier preview');
  if (value.contract !== PREVIEW_CONTRACT) throw invalid('Carrier preview contract mismatch');
  const requestId = nonEmpty(value.requestId, 'Carrier preview requestId');
  expectedEcho({ requestId }, expected, ['requestId'], 'Carrier preview');
  const status = oneOf(value.status, PREVIEW_STATUSES, 'Carrier preview status');
  const missing = parseMissingEntries(value.missing, 'Carrier preview missing');
  if (typeof value.saveAllowed !== 'boolean' || typeof value.startAllowed !== 'boolean') {
    throw invalid('Carrier preview allowed flags must be boolean');
  }
  if (status === 'ok') {
    const work = parseWork(value.work, 'Carrier preview work');
    const template = parseTemplate(value.template, 'Carrier preview template');
    const carrier = parseCarrierInfo(value.carrier, 'Carrier preview carrier');
    const cover = parseCover(value.cover, 'Carrier preview cover');
    if (value.code !== null) throw invalid('Carrier preview ok code must be null');
    if (value.saveAllowed !== true) throw invalid('Carrier preview ok must allow save');
    if (value.startAllowed !== (missing.length === 0)) throw invalid('Carrier preview startAllowed must equal missing emptiness');
    return Object.freeze({ contract: PREVIEW_CONTRACT, status, requestId,
      previewToken: nonEmpty(value.previewToken, 'Carrier preview previewToken'),
      work, template, carrier,
      cover, missing, saveAllowed: true, startAllowed: value.startAllowed, code: null });
  }
  if (value.previewToken !== null) throw invalid('Carrier preview non-ok must not expose a previewToken');
  if (value.work !== null || value.template !== null || value.carrier !== null || value.cover !== null) {
    throw invalid('Carrier preview non-ok must not expose work/template/carrier/cover');
  }
  if (value.saveAllowed !== false || value.startAllowed !== false) {
    throw invalid('Carrier preview non-ok must not allow save/start');
  }
  if (missing.length !== 0) throw invalid('Carrier preview non-ok must not list missing items');
  const code = oneOf(value.code, PREVIEW_CODES, 'Carrier preview code');
  return Object.freeze({ contract: PREVIEW_CONTRACT, status, requestId, previewToken: null, work: null, template: null,
    carrier: null, cover: null, missing, saveAllowed: false, startAllowed: false, code });
}

export function parseImportSave(value, expected) {
  if (!object(value)) throw invalid('Carrier save result must be an object');
  exactKeys(value, ['contract', 'status', 'requestId', 'projectId', 'versionId', 'packageId',
    'packageDigest', 'template', 'versionStatus', 'missing', 'startAllowed', 'code'], 'Carrier save result');
  if (value.contract !== SAVE_CONTRACT) throw invalid('Carrier save contract mismatch');
  const requestId = nonEmpty(value.requestId, 'Carrier save requestId');
  expectedEcho({ requestId }, expected, ['requestId'], 'Carrier save');
  const status = oneOf(value.status, SAVE_STATUSES, 'Carrier save status');
  const missing = parseMissingEntries(value.missing, 'Carrier save missing');
  if (typeof value.startAllowed !== 'boolean') throw invalid('Carrier save startAllowed must be boolean');
  if (status === 'saved') {
    if (value.projectId === null || value.versionId === null || value.packageId === null
      || value.packageDigest === null || value.template === null || value.versionStatus === null) {
      throw invalid('Carrier save saved result must expose the saved identity');
    }
    if (!DIGEST_RE.test(value.packageDigest)) throw invalid('Carrier save packageDigest invalid');
    if (value.code !== null) throw invalid('Carrier save saved code must be null');
    if (value.startAllowed !== (missing.length === 0 || value.versionStatus === 'runnable')) {
      throw invalid('Carrier save startAllowed must reflect the recomputed admission');
    }
    return Object.freeze({
      contract: SAVE_CONTRACT, status, requestId,
      projectId: nonEmpty(value.projectId, 'Carrier save projectId'),
      versionId: nonEmpty(value.versionId, 'Carrier save versionId'),
      packageId: nonEmpty(value.packageId, 'Carrier save packageId'),
      packageDigest: value.packageDigest,
      template: parseTemplate(value.template, 'Carrier save template'),
      versionStatus: oneOf(value.versionStatus, VERSION_STATUSES, 'Carrier save versionStatus'),
      missing, startAllowed: value.startAllowed, code: null
    });
  }
  for (const key of ['projectId', 'versionId', 'packageId', 'packageDigest', 'template', 'versionStatus']) {
    if (value[key] !== null) throw invalid(`Carrier save ${status} must not expose ${key}`);
  }
  if (value.startAllowed !== false) throw invalid(`Carrier save ${status} must not allow start`);
  if (missing.length !== 0) throw invalid(`Carrier save ${status} must not list missing items`);
  const code = oneOf(value.code, SAVE_CODES, 'Carrier save code');
  return Object.freeze({ contract: SAVE_CONTRACT, status, requestId, projectId: null, versionId: null,
    packageId: null, packageDigest: null, template: null, versionStatus: null, missing, startAllowed: false, code });
}

export function parseLibrary(value) {
  if (!object(value)) throw invalid('Carrier library must be an object');
  exactKeys(value, ['contract', 'works'], 'Carrier library');
  if (value.contract !== LIBRARY_CONTRACT) throw invalid('Carrier library contract mismatch');
  if (!Array.isArray(value.works)) throw invalid('Carrier library works must be an array');
  const projectIds = new Set();
  const works = value.works.map((row) => {
    if (!object(row)) throw invalid('Carrier library work must be an object');
    exactKeys(row, ['projectId', 'packageId', 'versions'], 'Carrier library work');
    const projectId = nonEmpty(row.projectId, 'Carrier library projectId');
    if (projectIds.has(projectId)) throw invalid('Carrier library repeats a projectId');
    projectIds.add(projectId);
    if (!Array.isArray(row.versions) || row.versions.length === 0) throw invalid('Carrier library versions required');
    const versionIds = new Set();
    const versions = row.versions.map((entry) => {
      const parsed = parseVersionRow(entry, 'Carrier library version');
      if (versionIds.has(parsed.versionId)) throw invalid('Carrier library repeats a versionId');
      versionIds.add(parsed.versionId);
      if (parsed.packageId !== nonEmpty(row.packageId, 'Carrier library packageId')) {
        throw invalid('Carrier library version packageId differs from its work');
      }
      return parsed;
    });
    return Object.freeze({ projectId, packageId: row.packageId, versions: Object.freeze(versions) });
  });
  return Object.freeze({ contract: LIBRARY_CONTRACT, works: Object.freeze(works) });
}

export function parsePlayResult(value, expected) {
  if (!object(value)) throw invalid('Carrier play result must be an object');
  exactKeys(value, ['contract', 'action', 'status', 'requestId', 'instanceId', 'projectId',
    'versionId', 'version', 'code'], 'Carrier play result');
  if (value.contract !== PLAY_CONTRACT) throw invalid('Carrier play contract mismatch');
  const action = oneOf(value.action, PLAY_ACTIONS, 'Carrier play action');
  const status = oneOf(value.status, PLAY_STATUSES, 'Carrier play status');
  const requestId = nonEmpty(value.requestId, 'Carrier play requestId');
  expectedEcho({ requestId }, expected, ['requestId'], 'Carrier play');
  const version = versionNumber(value.version, 'Carrier play version');
  if (status === 'ok') {
    if (value.code !== null) throw invalid('Carrier play ok code must be null');
    return Object.freeze({
      contract: PLAY_CONTRACT, action, status, requestId,
      instanceId: nonEmpty(value.instanceId, 'Carrier play instanceId'),
      projectId: value.projectId === null ? null : nonEmpty(value.projectId, 'Carrier play projectId'),
      versionId: value.versionId === null ? null : nonEmpty(value.versionId, 'Carrier play versionId'),
      version, code: null
    });
  }
  for (const key of ['instanceId', 'projectId', 'versionId']) {
    if (value[key] !== null) throw invalid(`Carrier play ${status} must not expose ${key}`);
  }
  if (version !== null) throw invalid(`Carrier play ${status} must not expose a version`);
  const code = oneOf(value.code, PLAY_CODES, 'Carrier play code');
  return Object.freeze({ contract: PLAY_CONTRACT, action, status, requestId, instanceId: null,
    projectId: null, versionId: null, version: null, code });
}

export function parseSubmitResult(value, expected) {
  if (!object(value)) throw invalid('Carrier submit result must be an object');
  exactKeys(value, ['contract', 'status', 'instanceId', 'requestId', 'turnId', 'version', 'replayed', 'code'], 'Carrier submit result');
  if (value.contract !== SUBMIT_CONTRACT) throw invalid('Carrier submit contract mismatch');
  const status = oneOf(value.status, SUBMIT_STATUSES, 'Carrier submit status');
  const instanceId = nonEmpty(value.instanceId, 'Carrier submit instanceId');
  const requestId = nonEmpty(value.requestId, 'Carrier submit requestId');
  expectedEcho({ instanceId, requestId }, expected, ['instanceId', 'requestId'], 'Carrier submit');
  const version = versionNumber(value.version, 'Carrier submit version');
  if (typeof value.replayed !== 'boolean') throw invalid('Carrier submit replayed must be boolean');
  if (status === 'ok') {
    if (value.code !== null) throw invalid('Carrier submit ok code must be null');
    return Object.freeze({ contract: SUBMIT_CONTRACT, status, instanceId, requestId,
      turnId: nonEmpty(value.turnId, 'Carrier submit turnId'), version, replayed: value.replayed, code: null });
  }
  if (value.turnId !== null) throw invalid(`Carrier submit ${status} must not expose a turnId`);
  if (version !== null) throw invalid(`Carrier submit ${status} must not expose a version`);
  if (status === 'unknown' && value.replayed !== false) throw invalid('Carrier submit unknown cannot claim a replay');
  const code = oneOf(value.code, SUBMIT_CODES, 'Carrier submit code');
  return Object.freeze({ contract: SUBMIT_CONTRACT, status, instanceId, requestId, turnId: null,
    version: null, replayed: false, code });
}

export function parseTurnResult(value, expected) {
  if (!object(value)) throw invalid('Carrier turn result must be an object');
  exactKeys(value, ['contract', 'status', 'instanceId', 'requestId', 'turnId', 'text', 'displayText', 'version', 'code'], 'Carrier turn result');
  if (value.contract !== TURN_CONTRACT) throw invalid('Carrier turn contract mismatch');
  const status = oneOf(value.status, TURN_STATUSES, 'Carrier turn status');
  const instanceId = nonEmpty(value.instanceId, 'Carrier turn instanceId');
  const requestId = nonEmpty(value.requestId, 'Carrier turn requestId');
  expectedEcho({ instanceId, requestId }, expected, ['instanceId', 'requestId'], 'Carrier turn');
  const version = versionNumber(value.version, 'Carrier turn version');
  if (status === 'ok') {
    if (value.code !== null) throw invalid('Carrier turn ok code must be null');
    return Object.freeze({ contract: TURN_CONTRACT, status, instanceId, requestId,
      turnId: nonEmpty(value.turnId, 'Carrier turn turnId'),
      text: nonEmpty(value.text, 'Carrier turn text'),
      displayText: stringOrNull(value.displayText, 'Carrier turn displayText', true),
      version, code: null });
  }
  if (value.turnId !== null || value.text !== null || value.displayText !== null) {
    throw invalid(`Carrier turn ${status} must not expose turn content`);
  }
  if (version !== null) throw invalid(`Carrier turn ${status} must not expose a version`);
  const code = oneOf(value.code, TURN_CODES, 'Carrier turn code');
  return Object.freeze({ contract: TURN_CONTRACT, status, instanceId, requestId, turnId: null,
    text: null, displayText: null, version: null, code });
}

/**
 * latest 回合结果（第 11 个只读方法的 DTO）。
 * ok：turnRequestId/turnId/text 必填；empty：权威游标证明该实例尚无已提交回合；
 * unavailable：只读游标/权威结果读取失败（不伪 empty）。都只在 ok 时携带正文。
 */
export function parseLatestTurn(value, expected) {
  if (!object(value)) throw invalid('Carrier latest turn result must be an object');
  exactKeys(value, ['contract', 'status', 'instanceId', 'turnRequestId', 'turnId', 'text', 'displayText', 'version', 'code'],
    'Carrier latest turn result');
  if (value.contract !== LATEST_TURN_CONTRACT) throw invalid('Carrier latest turn contract mismatch');
  const status = oneOf(value.status, LATEST_TURN_STATUSES, 'Carrier latest turn status');
  const instanceId = nonEmpty(value.instanceId, 'Carrier latest turn instanceId');
  expectedEcho({ instanceId }, expected, ['instanceId'], 'Carrier latest turn');
  const version = versionNumber(value.version, 'Carrier latest turn version');
  if (status === 'ok') {
    if (value.code !== null) throw invalid('Carrier latest turn ok code must be null');
    return Object.freeze({
      contract: LATEST_TURN_CONTRACT, status, instanceId,
      turnRequestId: nonEmpty(value.turnRequestId, 'Carrier latest turn turnRequestId'),
      turnId: nonEmpty(value.turnId, 'Carrier latest turn turnId'),
      text: nonEmpty(value.text, 'Carrier latest turn text'),
      displayText: stringOrNull(value.displayText, 'Carrier latest turn displayText', true),
      version, code: null
    });
  }
  for (const key of ['turnRequestId', 'turnId', 'text', 'displayText']) {
    if (value[key] !== null) throw invalid(`Carrier latest turn ${status} must not expose ${key}`);
  }
  if (version !== null) throw invalid(`Carrier latest turn ${status} must not expose a version`);
  const code = oneOf(value.code, LATEST_TURN_CODES, 'Carrier latest turn code');
  if (status === 'empty' && code !== 'TURN_NOT_COMMITTED') throw invalid('Carrier latest turn empty code must be TURN_NOT_COMMITTED');
  if (status === 'unavailable' && code !== 'TURN_UNAVAILABLE') throw invalid('Carrier latest turn unavailable code must be TURN_UNAVAILABLE');
  return Object.freeze({
    contract: LATEST_TURN_CONTRACT, status, instanceId, turnRequestId: null, turnId: null,
    text: null, displayText: null, version: null, code
  });
}

export function parseSources(value) {
  if (!object(value)) throw invalid('Carrier sources must be an object');
  exactKeys(value, ['contract', 'sources'], 'Carrier sources');
  if (value.contract !== SOURCES_CONTRACT) throw invalid('Carrier sources contract mismatch');
  if (!Array.isArray(value.sources)) throw invalid('Carrier sources list must be an array');
  const ids = new Set();
  const sources = value.sources.map((entry) => {
    if (!object(entry)) throw invalid('Carrier source must be an object');
    exactKeys(entry, ['sourceId', 'title', 'author'], 'Carrier source');
    const sourceId = nonEmpty(entry.sourceId, 'Carrier source sourceId');
    if (ids.has(sourceId)) throw invalid('Carrier sources repeat a sourceId');
    ids.add(sourceId);
    return Object.freeze({
      sourceId,
      title: nonEmpty(entry.title, 'Carrier source title'),
      author: nonEmpty(entry.author, 'Carrier source author')
    });
  });
  return Object.freeze({ contract: SOURCES_CONTRACT, sources: Object.freeze(sources) });
}

export function parseExportResult(value, expected) {
  if (!object(value)) throw invalid('Carrier export result must be an object');
  exactKeys(value, ['contract', 'status', 'requestId', 'kind', 'fileName', 'mediaType', 'bytes',
    'base64', 'payloadSha256', 'distribution', 'code'], 'Carrier export result');
  if (value.contract !== EXPORT_CONTRACT) throw invalid('Carrier export contract mismatch');
  const requestId = nonEmpty(value.requestId, 'Carrier export requestId');
  expectedEcho({ requestId }, expected, ['requestId'], 'Carrier export');
  const kind = oneOf(value.kind, EXPORT_KINDS, 'Carrier export kind');
  const status = oneOf(value.status, EXPORT_STATUSES, 'Carrier export status');
  if (status === 'ok') {
    if (value.code !== null) throw invalid('Carrier export ok code must be null');
    if (value.mediaType !== EXPORT_MEDIA_TYPES[kind]) throw invalid('Carrier export mediaType differs from its kind');
    if (!DIGEST_RE.test(value.payloadSha256 ?? '')) throw invalid('Carrier export payloadSha256 invalid');
    if (!object(value.distribution)) throw invalid('Carrier export distribution required');
    exactKeys(value.distribution, ['fileCount', 'excludedCount', 'digestPreserved'], 'Carrier export distribution');
    if (typeof value.distribution.digestPreserved !== 'boolean') throw invalid('Carrier export digestPreserved must be boolean');
    return Object.freeze({
      contract: EXPORT_CONTRACT, status, requestId, kind,
      fileName: nonEmpty(value.fileName, 'Carrier export fileName'),
      mediaType: value.mediaType,
      bytes: count(value.bytes, 'Carrier export bytes', false),
      base64: base64(value.base64, 'Carrier export base64', MAX_CARRIER_BASE64_CHARS),
      payloadSha256: value.payloadSha256,
      distribution: Object.freeze({
        fileCount: count(value.distribution.fileCount, 'Carrier export fileCount'),
        excludedCount: count(value.distribution.excludedCount, 'Carrier export excludedCount'),
        digestPreserved: value.distribution.digestPreserved
      }),
      code: null
    });
  }
  for (const key of ['fileName', 'mediaType', 'bytes', 'base64', 'payloadSha256', 'distribution']) {
    if (value[key] !== null) throw invalid(`Carrier export ${status} must not expose ${key}`);
  }
  const code = oneOf(value.code, EXPORT_CODES, 'Carrier export code');
  return Object.freeze({ contract: EXPORT_CONTRACT, status, requestId, kind, fileName: null,
    mediaType: null, bytes: null, base64: null, payloadSha256: null, distribution: null, code });
}

/* ------------------------- 多 UI 面板：逐面板 iframe 读取（R4 new RPC） ------------------------- */

/**
 * 同一作品多个获准来源面板的读取结果：每个 panel 各带自己的
 * `creator-panel-iframe-host@1` ready（独立 session/token/nonce/actions）与公开 namespace 名。
 * 既有单 UI `iframeHost` read/ready 合同一字不改；本 DTO 只做并列面板的聚合，不替代旧合同。
 */
export const IFRAME_PANELS_CONTRACT = 'creator-panel-iframe-panels@1';
export const IFRAME_PANELS_STATUSES = Object.freeze(['ok', 'unavailable']);
export const PANEL_STATUSES = Object.freeze(['ready', 'unavailable']);
const IFRAME_HOST_READY_CONTRACT = 'creator-panel-iframe-host@1';
const PANEL_READY_CODES = Object.freeze(['INSTANCE_UNAVAILABLE', 'SOURCE_UNAVAILABLE', 'TURN_UNAVAILABLE',
  'STALE_BINDING', 'ACTION_UNAVAILABLE', 'HOST_FAILED', 'RELEASED']);

export const IframePanelsInputSchema = Object.freeze({
  parse(value) {
    if (!object(value)) throw invalid('Carrier iframe panels input must be an object');
    exactKeys(value, ['projectId', 'instanceId', 'requestId'], 'Carrier iframe panels input');
    // requestId stays the latest-call correlation id (non-empty string). `null` means: no committed latest
    // correlation exists yet (zero-commit initial read) — it is NOT a history selector; explicit historical
    // selection is the separate panelsAtSnapshot seam.
    return Object.freeze({
      projectId: nonEmpty(value.projectId, 'Iframe panels projectId'),
      instanceId: nonEmpty(value.instanceId, 'Iframe panels instanceId'),
      requestId: value.requestId === null ? null : nonEmpty(value.requestId, 'Iframe panels requestId')
    });
  }
});

function copyPanelReady(value, subject) {
  if (!object(value)) throw invalid(subject + ' must be an object');
  if (value.contract !== IFRAME_HOST_READY_CONTRACT || value.status !== 'ready') {
    throw invalid(subject + ' must be a ready iframe host DTO');
  }
  const sessionId = nonEmpty(value.sessionId, subject + ' sessionId');
  const document = nonEmpty(value.document, subject + ' document');
  const token = nonEmpty(value.token, subject + ' token');
  if (!object(value.binding)) throw invalid(subject + ' binding required');
  const binding = value.binding;
  if (!text(binding.projectId) || !text(binding.instanceId)
    || typeof binding.sourceSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(binding.sourceSha256)
    || !Number.isSafeInteger(binding.generation) || binding.generation < 0) {
    throw invalid(subject + ' binding is invalid');
  }
  const turnId = binding.turnId === null || binding.turnId === undefined ? null
    : nonEmpty(binding.turnId, subject + ' binding.turnId');
  if (!Array.isArray(value.actions)) throw invalid(subject + ' actions must be an array');
  const actions = value.actions.map((action, index) => {
    if (!object(action) || !text(action.id) || !text(action.label)) throw invalid(subject + ' action ' + index + ' is invalid');
    return Object.freeze({ id: action.id, label: action.label });
  });
  return Object.freeze({
    contract: IFRAME_HOST_READY_CONTRACT, status: 'ready', sessionId, document, token,
    binding: Object.freeze({
      projectId: binding.projectId, instanceId: binding.instanceId, sourceSha256: binding.sourceSha256,
      turnId, ...(binding.initial === true ? { initial: true, storeVersion: 0, requestId: null } : {}),
      generation: binding.generation
    }),
    actions: Object.freeze(actions)
  });
}

export function parseIframePanels(value, expected) {
  if (!object(value)) throw invalid('Carrier iframe panels result must be an object');
  exactKeys(value, ['contract', 'status', 'projectId', 'instanceId', 'multi', 'panels', 'code'], 'Carrier iframe panels result');
  if (value.contract !== IFRAME_PANELS_CONTRACT) throw invalid('Carrier iframe panels contract mismatch');
  const status = oneOf(value.status, IFRAME_PANELS_STATUSES, 'Carrier iframe panels status');
  const projectId = nonEmpty(value.projectId, 'Iframe panels projectId');
  const instanceId = nonEmpty(value.instanceId, 'Iframe panels instanceId');
  if (typeof value.multi !== 'boolean') throw invalid('Carrier iframe panels multi must be boolean');
  if (!Array.isArray(value.panels)) throw invalid('Carrier iframe panels panels must be an array');
  if (expected !== undefined && expected !== null) {
    if (expected.projectId !== undefined && expected.projectId !== projectId) throw invalid('Iframe panels projectId echo mismatch');
    if (expected.instanceId !== undefined && expected.instanceId !== instanceId) throw invalid('Iframe panels instanceId echo mismatch');
  }
  const seen = new Set();
  const panels = value.panels.map((panel, index) => {
    if (!object(panel)) throw invalid('Carrier iframe panel ' + index + ' must be an object');
    const panelId = nonEmpty(panel.panelId, 'Iframe panel ' + index + ' panelId');
    if (seen.has(panelId)) throw invalid('duplicate iframe panelId ' + panelId);
    seen.add(panelId);
    const title = nonEmpty(panel.title, 'Iframe panel ' + index + ' title');
    const namespace = panel.namespace === null || panel.namespace === undefined ? null
      : nonEmpty(panel.namespace, 'Iframe panel ' + index + ' namespace');
    const panelStatus = oneOf(panel.status, PANEL_STATUSES, 'Iframe panel ' + index + ' status');
    if (panelStatus === 'ready') {
      exactKeys(panel, ['panelId', 'title', 'namespace', 'status', 'ready'], 'Carrier iframe panel ' + index);
      return Object.freeze({ panelId, title, namespace, status: panelStatus, ready: copyPanelReady(panel.ready, 'Iframe panel ' + panelId) });
    }
    exactKeys(panel, ['panelId', 'title', 'namespace', 'status', 'code'], 'Carrier iframe panel ' + index);
    return Object.freeze({ panelId, title, namespace, status: panelStatus,
      code: oneOf(panel.code, PANEL_READY_CODES, 'Iframe panel ' + index + ' code') });
  });
  if (status === 'ok') {
    if (value.code !== null) throw invalid('Carrier iframe panels ok code must be null');
    return Object.freeze({ contract: IFRAME_PANELS_CONTRACT, status, projectId, instanceId,
      multi: value.multi, panels: Object.freeze(panels), code: null });
  }
  if (panels.length !== 0) throw invalid('Carrier iframe panels unavailable must not carry panels');
  return Object.freeze({ contract: IFRAME_PANELS_CONTRACT, status, projectId, instanceId,
    multi: false, panels: Object.freeze([]), code: oneOf(value.code, PANEL_READY_CODES, 'Carrier iframe panels code') });
}



const INPUT_SCHEMAS = Object.freeze({
  carrierImportPreview: ImportPreviewInputSchema,
  carrierImportSave: ImportSaveInputSchema,
  carrierPlayOpen: PlayOpenInputSchema,
  carrierPlayReopen: PlayInstanceInputSchema,
  carrierPlayClose: PlayInstanceInputSchema,
  carrierSubmit: SubmitInputSchema,
  carrierReadTurn: ReadTurnInputSchema,
  carrierReadLatestTurn: ReadLatestTurnInputSchema,
  carrierExport: ExportInputSchema,
  carrierIframePanels: IframePanelsInputSchema
});
const INPUT_NAMES = Object.freeze({
  carrierImportPreview: 'CarrierImportPreviewInput',
  carrierImportSave: 'CarrierImportSaveInput',
  carrierPlayOpen: 'CarrierPlayOpenInput',
  carrierPlayReopen: 'CarrierPlayInstanceInput',
  carrierPlayClose: 'CarrierPlayInstanceInput',
  carrierSubmit: 'CarrierSubmitInput',
  carrierReadTurn: 'CarrierReadTurnInput',
  carrierReadLatestTurn: 'CarrierReadLatestTurnInput',
  carrierExport: 'CarrierExportInput',
  carrierIframePanels: 'CarrierIframePanelsInput'
});
const RESULT_PARSERS = Object.freeze({
  carrierImportPreview: parseImportPreview,
  carrierImportSave: parseImportSave,
  carrierWorks: parseLibrary,
  carrierPlayOpen: parsePlayResult,
  carrierPlayReopen: parsePlayResult,
  carrierPlayClose: parsePlayResult,
  carrierSubmit: parseSubmitResult,
  carrierReadTurn: parseTurnResult,
  carrierReadLatestTurn: parseLatestTurn,
  carrierSources: parseSources,
  carrierExport: parseExportResult,
  carrierIframePanels: parseIframePanels
});
const RESULT_NAMES = Object.freeze({
  carrierImportPreview: 'CarrierImportPreviewResult',
  carrierImportSave: 'CarrierImportSaveResult',
  carrierWorks: 'CarrierLibraryResult',
  carrierPlayOpen: 'CarrierPlayResult',
  carrierPlayReopen: 'CarrierPlayResult',
  carrierPlayClose: 'CarrierPlayResult',
  carrierSubmit: 'CarrierSubmitResult',
  carrierReadTurn: 'CarrierTurnResult',
  carrierReadLatestTurn: 'CarrierLatestTurnResult',
  carrierSources: 'CarrierSourcesResult',
  carrierExport: 'CarrierExportResult',
  carrierIframePanels: 'CarrierIframePanelsResult'
});

/** 11 个方法的表：method / 是否单参 input / input schema 名 / result schema 名 / 解析器。 */
export const CARRIER_RPC = Object.freeze([
  Object.freeze({ method: 'carrierImportPreview', input: true, inputName: INPUT_NAMES.carrierImportPreview, resultName: RESULT_NAMES.carrierImportPreview, parse: parseImportPreview }),
  Object.freeze({ method: 'carrierImportSave', input: true, inputName: INPUT_NAMES.carrierImportSave, resultName: RESULT_NAMES.carrierImportSave, parse: parseImportSave }),
  Object.freeze({ method: 'carrierWorks', input: false, inputName: null, resultName: RESULT_NAMES.carrierWorks, parse: parseLibrary }),
  Object.freeze({ method: 'carrierPlayOpen', input: true, inputName: INPUT_NAMES.carrierPlayOpen, resultName: RESULT_NAMES.carrierPlayOpen, parse: parsePlayResult }),
  Object.freeze({ method: 'carrierPlayReopen', input: true, inputName: INPUT_NAMES.carrierPlayReopen, resultName: RESULT_NAMES.carrierPlayReopen, parse: parsePlayResult }),
  Object.freeze({ method: 'carrierPlayClose', input: true, inputName: INPUT_NAMES.carrierPlayClose, resultName: RESULT_NAMES.carrierPlayClose, parse: parsePlayResult }),
  Object.freeze({ method: 'carrierSubmit', input: true, inputName: INPUT_NAMES.carrierSubmit, resultName: RESULT_NAMES.carrierSubmit, parse: parseSubmitResult }),
  Object.freeze({ method: 'carrierReadTurn', input: true, inputName: INPUT_NAMES.carrierReadTurn, resultName: RESULT_NAMES.carrierReadTurn, parse: parseTurnResult }),
  // 第 11 个：只读 latest 权威回合游标（重开/重建读取旧正文；零模型、零 commit）。
  Object.freeze({ method: 'carrierReadLatestTurn', input: true, inputName: INPUT_NAMES.carrierReadLatestTurn, resultName: RESULT_NAMES.carrierReadLatestTurn, parse: parseLatestTurn }),
  Object.freeze({ method: 'carrierSources', input: false, inputName: null, resultName: RESULT_NAMES.carrierSources, parse: parseSources }),
  Object.freeze({ method: 'carrierExport', input: true, inputName: INPUT_NAMES.carrierExport, resultName: RESULT_NAMES.carrierExport, parse: parseExportResult }),
  // 第 12 个：同作品多 UI 逐面板 iframe 读取（独立 session/token/nononce/actions；单 UI 旧合同不变）。
  Object.freeze({ method: 'carrierIframePanels', input: true, inputName: INPUT_NAMES.carrierIframePanels, resultName: RESULT_NAMES.carrierIframePanels, parse: parseIframePanels })
]);

const strict = (typeSymbol, create) => Object.freeze({ mode: 'strict', typeSymbol, create });
const resultCodec = (spec) => () => Object.freeze({ parse: (value) => spec.parse(value) });

/**
 * 供 query-contract.mjs `SCHEMAS` 直接 spread 的唯一 schema 项（17 项）。
 * typert registry 对同一 contribution 内重名 schema 会原子注册失败：10 个旧方法里
 * CarrierPlayResult 由 open/reopen/close 共享、CarrierPlayInstanceInput 由 reopen/close 共享，
 * 这里按 name 去重（同名 codec 合同相同），不是漏方法；第 11 个 latest 方法引入
 * CarrierReadLatestTurnInput + CarrierLatestTurnResult 两个唯一名。
 */
export function makeCarrierSchemas() {
  const unique = new Map();
  for (const spec of CARRIER_RPC) {
    if (spec.input && !unique.has(spec.inputName)) {
      unique.set(spec.inputName, Object.freeze({ name: spec.inputName, create: () => INPUT_SCHEMAS[spec.method] }));
    }
    if (!unique.has(spec.resultName)) {
      unique.set(spec.resultName, Object.freeze({ name: spec.resultName, create: resultCodec(spec) }));
    }
  }
  return Object.freeze([...unique.values()]);
}

/** 供 query-contract.mjs `DESCRIPTORS` 直接 spread 的 11 项；零参方法 parameters 为空数组。 */
export function makeCarrierDescriptors({ packageId, serviceKey, namespace } = {}) {
  for (const [key, value] of Object.entries({ packageId, serviceKey, namespace })) {
    if (typeof value !== 'string' || value === '') throw new TypeError(`makeCarrierDescriptors: ${key} required`);
  }
  return Object.freeze(CARRIER_RPC.map((spec) => Object.freeze({
    id: `${packageId}#${namespace}/${spec.method}`,
    service: serviceKey,
    namespace,
    method: spec.method,
    invocation: Object.freeze({ kind: 'direct' }),
    parameters: spec.input
      ? Object.freeze([Object.freeze({
        name: 'input', wire: 'input', source: 'json',
        codec: strict(spec.inputName, () => INPUT_SCHEMAS[spec.method])
      })])
      : Object.freeze([]),
    result: strict(spec.resultName, resultCodec(spec))
  })));
}

/** 浏览器侧按方法名解析结果（remote-query 用）；未知方法抛错。 */
export function parseCarrierResult(method, value, expected) {
  const spec = CARRIER_RPC.find((entry) => entry.method === method);
  if (!spec) throw Object.assign(new Error(`unknown carrier method ${method}`), { code: 'CREATOR_PANEL_RESULT_INVALID' });
  return spec.parse(value, expected);
}

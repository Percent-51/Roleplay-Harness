// rph-work-carrier@2 稳定接口：构建作品 → 导出 PNG/独立归档 → 统一导入 → 准确准备态 → 受控输出。
// 约束：纯数据路径，不执行归档内代码；导入全程内存；写盘仅经显式 materializeWork（链接安全边界）。
import {
  CarrierError, ERR, WORK_CARRIER_CONTRACT, ARCHIVE_EXTENSION, ARCHIVE_MEDIA_TYPE,
  PNG_WORK_CHUNK, PNG_LEGACY_WORK_CHUNKS, DEFAULT_BUDGET, PNG_SIGNATURE, canonicalJson,
  normalizeBudget, sha256Hex, toBuffer, isPlainObject, pngChunkTypeBits,
} from './contract.mjs';
import { encodePayload, decodePayload } from './container.mjs';
import { inspectPng, injectWorkChunk, validatePngImage } from './png.mjs';
import { buildManifest, validateManifestDeclarations, identityOf } from './manifest.mjs';
import { sealWork, assertWorkIntegrity, encodingEntries } from './integrity.mjs';
import { prepareImport } from './prepare.mjs';
import { materializeFiles } from './materialize.mjs';

export * from './contract.mjs';
export { prepareImport, PREPARE_STATES } from './prepare.mjs';
export { encodePayload, decodePayload } from './container.mjs';
export { parsePng, inspectPng, injectWorkChunk, validatePngImage } from './png.mjs';
export {
  buildManifest, validateManifest, validateManifestDeclarations, validateDecodedFiles,
  identityOf, validateRelPath, inferMediaType, extensionContentSha256,
} from './manifest.mjs';
export { assertWorkIntegrity, sealWork } from './integrity.mjs';
export { materializeFiles, DEFAULT_IO } from './materialize.mjs';

const COVER_DEFAULT_PATH = 'meta/cover.png';

/** 真实 PNG 图像校验（独立 zlib 解码 + 结构），失败统一映射为 COVER_INVALID。 */
function validateCoverBytes(bytes, where = 'cover') {
  let inspected;
  try {
    inspected = inspectPng(bytes);
  } catch (error) {
    if (error instanceof CarrierError) {
      throw new CarrierError(ERR.COVER_INVALID, `${where} is not a valid plain PNG: ${error.message}`, { cause: error.code });
    }
    throw error;
  }
  if (inspected.kind !== 'ordinary-image') {
    throw new CarrierError(ERR.COVER_INVALID, `${where} must not itself contain a work payload`);
  }
  let image;
  try {
    image = validatePngImage(bytes);
  } catch (error) {
    throw new CarrierError(ERR.COVER_INVALID, `${where} PNG image data invalid: ${error.message}`, { cause: error.code });
  }
  return { image, strippedBytes: bytes };
}

function asWorkParts(parts, identity) {
  return { ...parts, identity };
}

function coverEntryOf(manifest, entries) {
  if (!manifest.cover) return null;
  const entry = entries.find((candidate) => candidate.path === manifest.cover.path);
  if (!entry) throw new CarrierError(ERR.COVER_REQUIRED, `cover ${manifest.cover.path} missing from decoded entries`);
  return entry;
}

/**
 * 从显式文件集合 + 封面 PNG 构建有效作品（不写盘、不执行）。
 * @returns 冻结的 work 对象：{contract, manifest, files, identity, integrity, diagnostics, cover, image}
 */
export function createWork(options) {
  if (!isPlainObject(options)) throw new CarrierError(ERR.INPUT, 'createWork requires an options object');
  const { work, template, extensions, requires, provenance, files, cover, budget } = options;
  if (!Array.isArray(files) || files.length === 0) {
    throw new CarrierError(ERR.INPUT, 'createWork requires an explicit non-empty files array');
  }
  const normalizedBudget = normalizeBudget(budget);
  const fileSpecs = files.map((file) => ({ ...file, bytes: toBuffer(file.bytes) }));
  let coverSpec = null;
  let coverImage = null;
  if (cover) {
    if (!isPlainObject(cover)) throw new CarrierError(ERR.INPUT, 'cover must be an object');
    const coverPath = cover.path ?? COVER_DEFAULT_PATH;
    if (cover.bytes !== undefined) {
      const validated = validateCoverBytes(toBuffer(cover.bytes), `cover ${coverPath}`);
      if (fileSpecs.some((file) => file.path === coverPath)) {
        throw new CarrierError(ERR.PATH_DUPLICATE, `cover path ${coverPath} already declared in files`);
      }
      coverImage = validated.image;
      coverSpec = {
        path: coverPath,
        bytes: toBuffer(cover.bytes),
        spec: { path: coverPath, bytes: toBuffer(cover.bytes), role: 'cover', mediaType: 'image/png', source: cover.source ?? { kind: 'author-file' } },
      };
    } else {
      const declared = fileSpecs.find((file) => file.path === coverPath);
      if (!declared || declared.role !== 'cover') {
        throw new CarrierError(ERR.COVER_REQUIRED, `cover ${coverPath} not declared with role cover`);
      }
      const validated = validateCoverBytes(declared.bytes, `cover ${coverPath}`);
      coverImage = validated.image;
      coverSpec = { path: coverPath, bytes: declared.bytes, spec: declared };
    }
    if (!fileSpecs.some((file) => file.path === coverSpec.path)) fileSpecs.push(coverSpec.spec);
  }
  const explicitCover = coverSpec ? { path: coverSpec.path, mediaType: 'image/png' } : null;
  const parts = buildManifest({
    work, template, extensions, requires, provenance, cover: explicitCover, files: fileSpecs, budget: normalizedBudget,
  });
  const payload = encodePayload(parts.manifest, parts.entries.map((entry) => ({
    path: entry.path, bytes: entry.bytes, declaredBytes: entry.declaredBytes,
  })));
  const workObject = sealWork(parts, {
    identity: { payloadSha256: `sha256:${sha256Hex(payload)}` },
    fields: {
      cover: coverSpec ? { path: coverSpec.path, image: coverImage } : null,
      image: coverImage,
      carrier: null,
      budget: normalizedBudget,
    },
  });
  return workObject;
}

/** 导出单张完整作品 PNG：原封面 PNG 块逐字节保留，作品载荷写入 IEND 前的私有 rpWK 块。 */
export function exportPng(work, options = {}) {
  const budget = normalizeBudget(options.budget);
  assertWorkIntegrity(work, budget);
  const coverEntry = coverEntryOf(work.manifest, work.files);
  if (!coverEntry) throw new CarrierError(ERR.COVER_REQUIRED, 'work has no cover entry; cannot produce a complete single PNG');
  const payload = encodePayload(work.manifest, encodingEntries(work));
  const injected = injectWorkChunk(coverEntry.bytes, payload);
  if (!injected.strippedBytes.equals(coverEntry.bytes)) {
    throw new CarrierError(ERR.COVER_INVALID, 'cover PNG visible bytes changed while injecting work payload');
  }
  const inspected = inspectPng(injected.bytes);
  if (inspected.kind !== 'png-carrier' || !inspected.payload.equals(payload)) {
    throw new CarrierError(ERR.COVER_INVALID, 'exported PNG failed self-check');
  }
  const image = validatePngImage(coverEntry.bytes);
  return {
    contract: WORK_CARRIER_CONTRACT,
    kind: 'png-carrier',
    bytes: injected.bytes,
    payloadBytes: payload.length,
    mediaType: 'image/png',
    image,
    strippedBytes: coverEntry.bytes,
    coverPath: coverEntry.path,
    identity: { ...work.identity, payloadSha256: `sha256:${sha256Hex(payload)}` },
    budget,
  };
}

/** 导出同义独立完整归档（同一清单/同一载荷字节，只是没有 PNG 外壳）。 */
export function exportArchive(work, options = {}) {
  const budget = normalizeBudget(options.budget);
  assertWorkIntegrity(work, budget);
  const payload = encodePayload(work.manifest, encodingEntries(work));
  return {
    contract: WORK_CARRIER_CONTRACT,
    kind: 'archive',
    bytes: payload,
    payloadBytes: payload.length,
    mediaType: ARCHIVE_MEDIA_TYPE,
    extension: ARCHIVE_EXTENSION,
    identity: { ...work.identity, payloadSha256: `sha256:${sha256Hex(payload)}` },
    budget,
  };
}

function finalizeWork(decoded, payloadBytes, carrier, carrierStrippedBytes) {
  const coverEntry = coverEntryOf(decoded.manifest, decoded.entries);
  let image = null;
  if (coverEntry) {
    const validated = validateCoverBytes(coverEntry.bytes, `cover entry ${coverEntry.path}`);
    image = validated.image;
    if (carrierStrippedBytes && !carrierStrippedBytes.equals(coverEntry.bytes)) {
      throw new CarrierError(ERR.COVER_INVALID, 'carrier image bytes differ from declared cover entry');
    }
  }
  const identity = {
    ...identityOf(decoded.manifest, decoded.entries),
    payloadSha256: `sha256:${sha256Hex(payloadBytes)}`,
  };
  return sealWork({ ...decoded, diagnostics: decoded.declarations.diagnostics }, {
    identity: { payloadSha256: identity.payloadSha256 },
    fields: {
      cover: coverEntry ? { path: coverEntry.path, image } : null,
      image,
      carrier,
      budget: undefined,
    },
  });
}

/**
 * 统一载体入口（非抛出）：识别 PNG 载体 / 独立归档 / 普通图片，严格校验后返回作品。
 * - 普通图片（合法 PNG 无作品块）：kind:'ordinary-image' + requiresOriginal，不登记空作品；
 * - 损坏的 PNG 图像数据（IDAT zlib 无效）：ok:false + E_PNG_IMAGE（不冒充普通图片）；
 * - 旧试验块 wORK：ok:false + E_PNG_LEGACY_CHUNK（明确迁移边界，不静默降级）。
 * 所有错误均无写盘副作用。
 */
export function readCarrier(input, options = {}) {
  try {
    if (options !== undefined && !isPlainObject(options)) throw new CarrierError(ERR.INPUT, 'options must be an object');
    const budget = normalizeBudget(options.budget);
    const bytes = toBuffer(input);
    if (bytes.length === 0) {
      return { ok: false, kind: 'unknown', error: { code: ERR.INPUT, message: 'empty input' } };
    }
    const isPng = bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE);
    if (isPng) {
      const inspected = inspectPng(bytes);
      if (inspected.kind === 'ordinary-image') {
        let image;
        try {
          image = validatePngImage(bytes);
        } catch (error) {
          throw new CarrierError(ERR.PNG_IMAGE, `PNG image data invalid (not a usable image): ${error.message}`, { cause: error.code });
        }
        return {
          ok: true,
          kind: 'ordinary-image',
          canImport: false,
          requiresOriginal: true,
          message: '普通图片：不含作品数据，需要原图（导出完整作品时的 PNG）；未登记任何作品',
          image: { ...image, ...inspected.image },
          payloadBytes: 0,
          budget,
        };
      }
      const decoded = decodePayload(inspected.payload, budget);
      const work = finalizeWork(decoded, inspected.payload, { kind: 'png-carrier', payloadBytes: inspected.payload.length }, inspected.strippedBytes);
      return {
        ok: true,
        kind: 'png-carrier',
        canImport: true,
        requiresOriginal: false,
        work,
        image: work.image,
        payloadBytes: inspected.payload.length,
        budget,
      };
    }
    const decoded = decodePayload(bytes, budget);
    const work = finalizeWork(decoded, bytes, { kind: 'archive', payloadBytes: bytes.length }, null);
    return {
      ok: true,
      kind: 'archive',
      canImport: true,
      requiresOriginal: false,
      mediaType: ARCHIVE_MEDIA_TYPE,
      extension: ARCHIVE_EXTENSION,
      work,
      image: work.image,
      payloadBytes: bytes.length,
      budget,
    };
  } catch (error) {
    if (error instanceof CarrierError) {
      return { ok: false, kind: 'invalid', error: { code: error.code, message: error.message, detail: error.detail ?? null } };
    }
    return { ok: false, kind: 'invalid', error: { code: ERR.INPUT, message: String(error && error.message ? error.message : error) } };
  }
}

/** 语义别名：产品/模板用同一入口读取作品载体。 */
export const importCarrier = readCarrier;

/** 读取载体并立即计算准确准备态（依赖 + trust 分离，不执行代码、不自动授权）。 */
export function prepareCarrier(input, options = {}) {
  const result = readCarrier(input, options);
  if (!result.ok || !result.work) return result;
  return {
    ...result,
    preparation: prepareImport(result.work, options.host, { budget: result.budget }),
  };
}

/**
 * 显式受控输出：链接/重定向安全边界在 src/materialize.mjs；本函数先重新核验作品完整性，
 * 再委托输出。不执行内容、不覆盖既有文件、不留半成品登记。
 */
export function materializeWork(work, targetDir, options = {}) {
  const budget = normalizeBudget(options.budget);
  assertWorkIntegrity(work, budget);
  const files = work.files.map((file) => ({ path: file.path, bytes: file.bytes }));
  return materializeFiles(files, targetDir, { io: options.io });
}

/** 供模板 owner 复核：重新走编码/解码/完整性/图像校验，返回可核验身份与诊断。 */
export function verifyWork(work, options = {}) {
  const budget = normalizeBudget(options.budget);
  const { declarations } = assertWorkIntegrity(work, budget);
  const payload = encodePayload(work.manifest, encodingEntries(work));
  const decoded = decodePayload(payload, budget);
  const identity = {
    ...identityOf(decoded.manifest, decoded.entries),
    payloadSha256: `sha256:${sha256Hex(payload)}`,
  };
  if (identity.manifestSha256 !== work.identity.manifestSha256
    || identity.entrySetSha256 !== work.identity.entrySetSha256
    || identity.payloadSha256 !== work.identity.payloadSha256) {
    throw new CarrierError(ERR.WORK_TAMPERED, 'work identity changed during verify roundtrip');
  }
  const coverEntry = coverEntryOf(decoded.manifest, decoded.entries);
  const image = coverEntry ? validateCoverBytes(coverEntry.bytes, `cover entry ${coverEntry.path}`).image : null;
  return {
    ok: true,
    identity,
    diagnostics: declarations.diagnostics,
    image,
    manifestBytes: Buffer.byteLength(canonicalJson(work.manifest), 'utf8'),
  };
}

export const CARRIER_BUDGET_DEFAULT = DEFAULT_BUDGET;
export const CARRIER_PNG_CHUNK_BITS = pngChunkTypeBits(PNG_WORK_CHUNK);
export const CARRIER_LEGACY_PNG_CHUNKS = PNG_LEGACY_WORK_CHUNKS;
export const CARRIER_CONTRACT_JSON = canonicalJson({ carrier: WORK_CARRIER_CONTRACT, archive: ARCHIVE_EXTENSION, chunk: PNG_WORK_CHUNK });

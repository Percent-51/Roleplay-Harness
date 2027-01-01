// 作品对象封装与完整性：防止调用者可变对象绕过已校验身份。
// 设计：清单深冻结 + 每个文件对象冻结 + 每次消费（export/prepare/materialize/verify）
// 重新核对 manifest canonical sha、结构声明、逐文件字节 sha 与 identity；不一致抛 E_WORK_TAMPERED。
import {
  CarrierError, ERR, WORK_CARRIER_CONTRACT, canonicalJson, deepFreeze, sha256Hex, sha256OfJson,
} from './contract.mjs';
import { validateManifestDeclarations, identityOf } from './manifest.mjs';

/** 把通过校验的 parts 封装成供应商作品对象，并记录 integrity 身份。 */
export function sealWork(parts, extra = {}) {
  const manifest = deepFreeze(structuredCloneJson(parts.manifest));
  const files = parts.entries.map((entry) => Object.freeze({
    path: entry.path,
    bytes: entry.bytes,
    mediaType: entry.mediaType,
    role: entry.role,
    extension: entry.extension ?? null,
    executable: entry.executable ?? null,
    source: entry.source ?? null,
  }));
  const identity = deepFreeze({ ...identityOf(manifest, parts.entries), ...(extra.identity ?? {}) });
  const work = Object.freeze({
    contract: WORK_CARRIER_CONTRACT,
    manifest,
    files: Object.freeze(files),
    identity,
    integrity: deepFreeze({
      manifestSha256: identity.manifestSha256,
      entrySetSha256: identity.entrySetSha256,
      entryCount: identity.entryCount,
      totalBytes: identity.totalBytes,
    }),
    diagnostics: parts.diagnostics,
    ...extra.fields,
  });
  return work;
}

function structuredCloneJson(value) {
  // 保持纯 JSON 数据（清单已校验，不含 Buffer/函数/循环引用）。
  return JSON.parse(JSON.stringify(value));
}

/**
 * 完整性断言：重新校验 manifest 结构（含扩展闭包/路径/信任声明）与逐文件字节身份。
 * 任何调用者改动 manifest/files（含替换 Buffer 内容、重排文件、插入文件）都会被拒绝。
 * @returns {declarations, diagnostics}
 */
export function assertWorkIntegrity(work, budget) {
  if (!work || typeof work !== 'object' || work.contract !== WORK_CARRIER_CONTRACT
    || !work.manifest || !Array.isArray(work.files) || !work.integrity) {
    throw new CarrierError(ERR.INPUT, 'expected a sealed work object from createWork/readCarrier');
  }
  const manifestSha = sha256OfJson(work.manifest);
  if (manifestSha !== work.integrity.manifestSha256) {
    throw new CarrierError(ERR.WORK_TAMPERED, 'work manifest changed after validation');
  }
  let declarations;
  try {
    declarations = validateManifestDeclarations(work.manifest, budget);
  } catch (error) {
    if (error instanceof CarrierError) {
      throw new CarrierError(ERR.WORK_TAMPERED, `work manifest no longer valid: ${error.message}`, { cause: error.code });
    }
    throw error;
  }
  if (work.files.length !== declarations.entries.length) {
    throw new CarrierError(ERR.WORK_TAMPERED, 'work file count changed after validation');
  }
  for (let i = 0; i < declarations.entries.length; i += 1) {
    const declaration = declarations.entries[i];
    const file = work.files[i];
    if (!file || file.path !== declaration.path) {
      throw new CarrierError(ERR.WORK_TAMPERED, `work file order/path changed at index ${i}`);
    }
    if (!(file.bytes instanceof Uint8Array)) {
      throw new CarrierError(ERR.WORK_TAMPERED, `${file.path}: bytes are not a Buffer/Uint8Array`);
    }
    if (file.bytes.length !== declaration.bytes) {
      throw new CarrierError(ERR.WORK_TAMPERED, `${file.path}: byte length changed`);
    }
    if (sha256Hex(file.bytes) !== declaration.sha256) {
      throw new CarrierError(ERR.WORK_TAMPERED, `${file.path}: byte content changed`);
    }
  }
  const identity = identityOf(work.manifest, declarations.entries.map((entry, index) => ({
    path: entry.path, sha256: work.manifest.entries[index].sha256,
  })));
  if (identity.entrySetSha256 !== work.integrity.entrySetSha256 || identity.manifestSha256 !== work.integrity.manifestSha256) {
    throw new CarrierError(ERR.WORK_TAMPERED, 'work identity changed after validation');
  }
  return { declarations, identity };
}

/** 从声明+已解码条目生成编码输入表（顺序 = manifest.entries）。 */
export function encodingEntries(work) {
  return work.manifest.entries.map((entry) => {
    const file = work.files.find((candidate) => candidate.path === entry.path);
    if (!file) throw new CarrierError(ERR.WORK_TAMPERED, `missing bytes for ${entry.path}`);
    return { path: entry.path, bytes: file.bytes, declaredBytes: entry.bytes };
  });
}

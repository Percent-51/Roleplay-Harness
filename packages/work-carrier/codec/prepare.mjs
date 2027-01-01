// 导入准备：依赖满足（准确身份）与执行信任分离，不执行作品代码、不授予 trust、不接受清单自带授权。
// 相对 r1 的返修：
//   - included 扩展由清单文件闭包+contentSha256 核验（manifest 层已拒绝缺文件/伪声明）；
//   - external/host 扩展按准确可用依赖解析（kind/id/version + 可选 contentSha256 精确匹配）；
//   - trust 授权必须绑定扩展版本、能力范围与内容身份（contentSha256），不再接受仅名称+kind 的旧 grant；
//     默认 deny，宿主 resolver/grants 显式提供；解析成功≠可运行，最终 loader admission 仍归原 owner。
import {
  CarrierError, ERR, isPlainObject, TRUST_KINDS, normalizeBudget,
} from './contract.mjs';
import { assertWorkIntegrity } from './integrity.mjs';

export const PREPARE_STATES = ['ready-for-admission', 'pending-dependencies', 'pending-trust'];
const VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const key = (...parts) => parts.join('\u0000');

function hostError(message, detail) { throw new CarrierError(ERR.HOST_CONTEXT, message, detail); }

function assertVersion(value, where) {
  if (typeof value !== 'string' || !VERSION_RE.test(value)) hostError(`${where} must be an exact semver string`);
}

function validateGrant(grant, where) {
  if (!isPlainObject(grant)) throw new CarrierError(ERR.TRUST_INVALID, `${where} must be an object`);
  const allowed = ['extensionId', 'version', 'capabilities', 'contentSha256', 'scope'];
  for (const field of Object.keys(grant)) {
    if (!allowed.includes(field)) throw new CarrierError(ERR.TRUST_INVALID, `${where} has unknown field ${field}`);
  }
  if (typeof grant.extensionId !== 'string' || grant.extensionId.length === 0) hostError(`${where}.extensionId required`);
  assertVersion(grant.version, `${where}.version`);
  if (!Array.isArray(grant.capabilities) || grant.capabilities.length === 0) {
    throw new CarrierError(ERR.TRUST_INVALID, `${where}.capabilities must be a non-empty array`);
  }
  for (const capability of grant.capabilities) {
    if (!TRUST_KINDS.includes(capability)) throw new CarrierError(ERR.TRUST_INVALID, `${where}.capabilities has unknown ${capability}`);
  }
  if (typeof grant.contentSha256 !== 'string' || !SHA_RE.test(grant.contentSha256)) {
    throw new CarrierError(ERR.TRUST_INVALID, `${where}.contentSha256 is required (exact content identity)`);
  }
  if ('scope' in grant) {
    if (!isPlainObject(grant.scope)) throw new CarrierError(ERR.TRUST_INVALID, `${where}.scope must be an object`);
    if ('workId' in grant.scope && typeof grant.scope.workId !== 'string') hostError(`${where}.scope.workId must be a string`);
  }
  return grant;
}

function normalizeHost(host) {
  if (host === undefined || host === null) host = {};
  if (!isPlainObject(host)) hostError('host context must be an object');
  for (const field of Object.keys(host)) {
    if (!['templates', 'extensions', 'external', 'trust'].includes(field)) hostError(`host context has unknown field ${field}`);
  }
  const templates = host.templates ?? [];
  const extensions = host.extensions ?? [];
  const external = host.external ?? { available: [] };
  const trust = host.trust ?? {};
  if (!Array.isArray(templates)) hostError('host.templates must be an array');
  if (!Array.isArray(extensions)) hostError('host.extensions must be an array');
  if (!isPlainObject(external) || !Array.isArray(external.available ?? [])) hostError('host.external.available must be an array');
  for (const [index, item] of templates.entries()) {
    if (!isPlainObject(item) || typeof item.id !== 'string') hostError(`host.templates[${index}] must be {id, version}`);
    assertVersion(item.version, `host.templates[${index}].version`);
    if ('contentSha256' in item && (typeof item.contentSha256 !== 'string' || !SHA_RE.test(item.contentSha256))) {
      hostError(`host.templates[${index}].contentSha256 must be 64-hex`);
    }
  }
  for (const [index, item] of extensions.entries()) {
    if (!isPlainObject(item) || typeof item.id !== 'string') hostError(`host.extensions[${index}] must be {id, version}`);
    assertVersion(item.version, `host.extensions[${index}].version`);
    if ('contentSha256' in item && (typeof item.contentSha256 !== 'string' || !SHA_RE.test(item.contentSha256))) {
      hostError(`host.extensions[${index}].contentSha256 must be 64-hex`);
    }
  }
  for (const [index, item] of (external.available ?? []).entries()) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || typeof item.kind !== 'string') {
      hostError(`host.external.available[${index}] must be {kind, id, version}`);
    }
    assertVersion(item.version, `host.external.available[${index}].version`);
    if ('contentSha256' in item && (typeof item.contentSha256 !== 'string' || !SHA_RE.test(item.contentSha256))) {
      hostError(`host.external.available[${index}].contentSha256 must be 64-hex`);
    }
  }
  if (!isPlainObject(trust)) hostError('host.trust must be an object');
  for (const field of Object.keys(trust)) {
    if (!['grants', 'resolver', 'granted'].includes(field)) hostError(`host.trust has unknown field ${field}`);
  }
  if ('granted' in trust) {
    throw new CarrierError(ERR.HOST_CONTEXT,
      'host.trust.granted (name+kind only) is not accepted: exact version/capabilities/contentSha256 grants required; see host.trust.grants/resolver');
  }
  if ('resolver' in trust && typeof trust.resolver !== 'function') hostError('host.trust.resolver must be a function');
  const grants = trust.grants ?? [];
  if (!Array.isArray(grants)) hostError('host.trust.grants must be an array');
  for (const [index, grant] of grants.entries()) validateGrant(grant, `host.trust.grants[${index}]`);
  return {
    templates, extensions, external: external.available ?? [],
    trust: { grants, resolver: trust.resolver ?? null },
  };
}

function matchGrant(grant, query, workId) {
  if (grant.extensionId !== query.extensionId) return { ok: false, reason: 'grant-extension-mismatch' };
  if (grant.version !== query.version) return { ok: false, reason: 'grant-version-mismatch' };
  if (!grant.capabilities.includes(query.kind)) return { ok: false, reason: 'grant-capability-mismatch' };
  if (grant.scope && grant.scope.workId !== undefined && grant.scope.workId !== workId) {
    return { ok: false, reason: 'grant-scope-mismatch' };
  }
  if (!query.contentSha256) return { ok: false, reason: 'content-identity-unverifiable' };
  if (grant.contentSha256 !== query.contentSha256) return { ok: false, reason: 'grant-content-mismatch' };
  return { ok: true, reason: 'matched', grant };
}

function contentCheck(declared, resolved, where, missing, item) {
  if (!declared) return true;
  if (!resolved) {
    missing.push({ ...item, reason: 'content-identity-unverifiable', where });
    return false;
  }
  if (declared !== resolved) {
    missing.push({ ...item, reason: 'content-mismatch', where, declaredContentSha256: declared, resolvedContentSha256: resolved });
    return false;
  }
  return true;
}

/**
 * @param work 已校验并由 createWork/readCarrier 封装的 work
 * @param host {templates, extensions, external:{available}, trust:{grants|resolver}}
 * @param options {budget?} 与导入一致的宿主预算（重新核验内存作品完整性）
 */
export function prepareImport(work, host, options = {}) {
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new CarrierError(ERR.INPUT, 'prepareImport options must be an object');
  }
  const budget = normalizeBudget(options && options.budget);
  const { declarations } = assertWorkIntegrity(work, budget);
  const context = normalizeHost(host);
  const manifest = work.manifest;
  const workId = manifest.work.id;

  const templateKey = (item) => key(item.id, item.version);
  const missing = [];
  const optionalMissing = [];
  const missingTrust = [];
  const satisfied = { template: null, extensions: [], external: [], trust: [] };
  const resolvedContent = new Map();

  // 1) 模板：精确 id+version；若清单声明内容身份，宿主必须提供且一致。
  const template = context.templates.find((item) => templateKey(item) === templateKey(manifest.template));
  if (!template) {
    missing.push({ kind: 'template', id: manifest.template.id, version: manifest.template.version });
  } else if (contentCheck(manifest.template.contentSha256, template.contentSha256, 'template',
    missing, { kind: 'template', id: manifest.template.id, version: manifest.template.version })) {
    satisfied.template = {
      id: template.id, version: template.version,
      contentSha256: template.contentSha256 ?? null,
      contentPinned: Boolean(manifest.template.contentSha256),
    };
  }

  // 2) 扩展：included 用清单闭包；host/external 走准确可用依赖解析。
  for (const extension of manifest.extensions) {
    const item = { kind: 'extension', id: extension.id, version: extension.version, delivery: extension.delivery };
    if (extension.delivery === 'included') {
      // manifest 层已核对 files 闭包与 contentSha256；此处仅确认已解析内容身份可用于信任匹配。
      if (!extension.contentSha256) {
        missing.push({ ...item, reason: 'included-closure-missing' });
        continue;
      }
      resolvedContent.set(extension.id, extension.contentSha256);
      satisfied.extensions.push({
        id: extension.id, version: extension.version, delivery: 'included',
        contentSha256: extension.contentSha256, fileCount: extension.files.length,
      });
      continue;
    }
    const pool = extension.delivery === 'host' ? context.extensions : context.external;
    const provider = pool.find((candidate) => candidate.id === extension.id
      && candidate.version === extension.version
      && (extension.delivery === 'host' || candidate.kind === 'extension'));
    if (!provider) {
      missing.push({ ...item, reason: 'not-available' });
      continue;
    }
    if (!contentCheck(extension.contentSha256, provider.contentSha256, `extension:${extension.id}`,
      missing, item)) continue;
    resolvedContent.set(extension.id, provider.contentSha256 ?? null);
    satisfied.extensions.push({
      id: extension.id, version: extension.version, delivery: extension.delivery,
      contentSha256: provider.contentSha256 ?? null,
      contentPinned: Boolean(extension.contentSha256),
    });
  }

  // 3) 外部依赖（requires.external）：按 kind 精确解析到宿主可用项。
  //    optional 依赖的缺失 / 内容错配 / 内容身份不可核验统一进入 optionalMissing（不阻断 canStart、不使用不可核内容）；
  //    mandatory 的内容错配/不可核验仍阻断进入 missing。
  for (const external of manifest.requires.external) {
    const item = { kind: external.kind, id: external.id, version: external.version, external: true };
    const optional = external.optional === true;
    let provider = null;
    if (external.kind === 'template') {
      provider = context.templates.find((candidate) => candidate.id === external.id && candidate.version === external.version);
    } else if (external.kind === 'extension') {
      provider = context.extensions.find((candidate) => candidate.id === external.id && candidate.version === external.version);
    } else {
      provider = context.external.find((candidate) => candidate.kind === external.kind
        && candidate.id === external.id && candidate.version === external.version);
    }
    if (!provider) {
      if (optional) optionalMissing.push({ ...item, optional: true, reason: 'not-available' });
      else missing.push({ ...item, reason: 'not-available' });
      continue;
    }
    const resolvedContent = provider.contentSha256 ?? null;
    if (external.contentSha256) {
      if (!resolvedContent) {
        const row = { ...item, reason: 'content-identity-unverifiable', where: `external:${external.id}`, declaredContentSha256: external.contentSha256 };
        if (optional) optionalMissing.push({ ...row, optional: true }); else missing.push(row);
        continue;
      }
      if (external.contentSha256 !== resolvedContent) {
        const row = {
          ...item, reason: 'content-mismatch', where: `external:${external.id}`,
          declaredContentSha256: external.contentSha256, resolvedContentSha256: resolvedContent,
        };
        if (optional) optionalMissing.push({ ...row, optional: true }); else missing.push(row);
        continue;
      }
    }
    satisfied.external.push({
      kind: external.kind, id: external.id, version: external.version,
      contentSha256: resolvedContent,
      contentPinned: Boolean(external.contentSha256),
    });
  }

  // 4) 信任：默认 deny；要求精确版本+能力+内容身份，不接受清单自带授权或仅名字命中。
  const extById = new Map(manifest.extensions.map((extension) => [extension.id, extension]));
  for (const requirement of manifest.requires.trust) {
    const extension = extById.get(requirement.extensionId);
    const query = {
      extensionId: requirement.extensionId,
      version: extension.version,
      role: extension.role,
      delivery: extension.delivery,
      kind: requirement.kind,
      contentSha256: resolvedContent.get(requirement.extensionId) ?? null,
      workId,
    };
    let match = { ok: false, reason: 'no-grant' };
    if (context.trust.resolver) {
      let grant;
      try {
        grant = context.trust.resolver({ ...query });
      } catch (error) {
        throw new CarrierError(ERR.HOST_CONTEXT, `host.trust.resolver threw: ${error && error.message ? error.message : error}`);
      }
      if (grant !== null && grant !== undefined) {
        validateGrant(grant, 'host.trust.resolver result');
        match = matchGrant(grant, query, workId);
      }
    } else {
      for (const grant of context.trust.grants) {
        const candidate = matchGrant(grant, query, workId);
        if (candidate.ok) { match = candidate; break; }
        if (candidate.reason !== 'grant-extension-mismatch' && match.reason === 'no-grant') match = candidate;
      }
    }
    if (match.ok) {
      satisfied.trust.push({
        extensionId: requirement.extensionId, kind: requirement.kind,
        version: query.version, contentSha256: query.contentSha256,
        capabilities: match.grant.capabilities,
        scope: match.grant.scope ?? null,
      });
    } else {
      missingTrust.push({
        extensionId: requirement.extensionId,
        kind: requirement.kind,
        version: query.version,
        reason: requirement.reason ?? null,
        unmet: match.reason,
        contentSha256: query.contentSha256,
      });
    }
  }

  const state = missing.length > 0 ? 'pending-dependencies'
    : missingTrust.length > 0 ? 'pending-trust' : 'ready-for-admission';
  const blocks = [];
  if (missing.length > 0) blocks.push('dependencies');
  if (missingTrust.length > 0) blocks.push('trust');
  return {
    state,
    canAdmit: true, // 结构有效且依赖未满足的作品可先保存为待满足版本
    canStart: state === 'ready-for-admission', // 只有依赖+信任都满足才是可开始证据
    execution: 'not-executed',
    confirmationsRequired: 0,
    blocks,
    missing,
    optionalMissing,
    missingTrust,
    satisfied,
    admission: {
      kind: 'candidate-evidence',
      finalAdmissionOwner: 'template-loader-owner',
      requiresLoaderAdmission: true,
      note: '本准备态不替代现有 loader/版本/实例链的最终准入；解析成功或 ready 不等于生产批准',
    },
    diagnostics: {
      template: manifest.template,
      requiresTrust: manifest.requires.trust.length,
      requiresExternal: manifest.requires.external.length,
      contentIdentities: {
        includedExtensions: manifest.extensions.filter((extension) => extension.delivery === 'included')
          .map((extension) => ({ id: extension.id, version: extension.version, contentSha256: extension.contentSha256 })),
        templatePinned: Boolean(manifest.template.contentSha256),
      },
      host: {
        templates: context.templates.length,
        extensions: context.extensions.length,
        external: context.external.length,
        grants: context.trust.grants.length,
        hasResolver: Boolean(context.trust.resolver),
      },
      budget: declarations.diagnostics,
    },
  };
}

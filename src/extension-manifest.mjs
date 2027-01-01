/**
 * 扩展 manifest 校验与内存 registry（阶段九 9A-1 最小切片）。
 *
 * 只做两件事：
 * 1. 机器校验 manifest 的结构/字段/版本/信任组合；
 * 2. 内存 registry 的 quarantine / enable / disable / get / list / assertEnabled。
 *
 * 明确不做：Profile 接口、热插拔、文件监听、持久化、contentHash 与实际内容比对、
 * kind 级权限细分、引擎/存档接线。权限授予策略留给宿主与 9A-2。
 *
 * 错误统一用 `ContractError`（与 src/validate.mjs 同一套 code/message 约定）：
 * `manifest_invalid` / `api_version_unsupported` / `extension_conflict` /
 * `extension_unknown` / `extension_disabled` / `capability_unsupported` /
 * `capability_denied` / `host_capabilities_invalid`。
 */

import { ContractError } from './validate.mjs';

export const EXTENSION_API_VERSION = 1;

/** 五种扩展种类（顺序即对外声明顺序）。 */
export const EXTENSION_KINDS = Object.freeze([
  'world-package',
  'profile',
  'core-extension',
  'client-adapter',
  'harness-adapter'
]);

/**
 * 扩展可以申请的权限（合同 §4 表格的 7 项）。
 *
 * 保留权限 `state.write` / `tools.register` / `secret.read` / `run.cross`
 * 不在本表内：它们可以被识别，但申请即 `capability_denied`，永远不授予。
 */
export const EXTENSION_PERMISSIONS = Object.freeze([
  'state.read',
  'state.propose',
  'context.read',
  'prompt.contribute',
  'ui.project',
  'authoring.write',
  'world.source.write'
]);

const RESERVED_PERMISSIONS = Object.freeze([
  'state.write',
  'tools.register',
  'secret.read',
  'run.cross'
]);

const TRUST_LEVELS = new Set(['trusted', 'untrusted']);

const EXTENSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CAPABILITY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CONTENT_HASH_PATTERN = /^sha256:[a-fA-F0-9]{64}$/;

const MANIFEST_KEYS = Object.freeze([
  'kind',
  'id',
  'version',
  'apiVersion',
  'ownerId',
  'contentHash',
  'requires',
  'provides',
  'permissions',
  'trust'
]);
const ALLOWED_MANIFEST_KEYS = new Set(MANIFEST_KEYS);

const MAX_VERSION_LENGTH = 32;
const MAX_OWNER_ID_LENGTH = 120;
const MAX_CAPABILITIES = 64;
const MAX_PERMISSIONS = 16;

const GRANTABLE_PERMISSIONS = new Set(EXTENSION_PERMISSIONS);
const RESERVED_PERMISSION_SET = new Set(RESERVED_PERMISSIONS);
const KIND_SET = new Set(EXTENSION_KINDS);

function fail(code, detail = '') {
  throw new ContractError(code, detail);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCapabilityId(value) {
  return typeof value === 'string' && CAPABILITY_ID_PATTERN.test(value);
}

function hasWhitespace(value) {
  return /\s/.test(value);
}

function identityKey(kind, id) {
  return `${kind}:${id}`;
}

/**
 * 校验并归一化一个扩展 manifest。
 *
 * 9A-1 只实现 `EXTENSION_API_VERSION`（= 1）；manifest 的 `apiVersion`
 * 不等于它即 `api_version_unsupported`，不做自动转换。
 *
 * 返回新的归一化对象（数组已复制），不修改入参。
 */
export function validateExtensionManifest(manifest) {
  if (!isObject(manifest)) fail('manifest_invalid', 'manifest');

  for (const key of Object.keys(manifest)) {
    if (!ALLOWED_MANIFEST_KEYS.has(key)) fail('manifest_invalid', `unknown_field:${key}`);
  }
  for (const key of MANIFEST_KEYS) {
    if (!Object.hasOwn(manifest, key)) fail('manifest_invalid', `missing_field:${key}`);
  }

  if (!KIND_SET.has(manifest.kind)) fail('manifest_invalid', 'kind');
  if (typeof manifest.id !== 'string' || !EXTENSION_ID_PATTERN.test(manifest.id)) {
    fail('manifest_invalid', 'id');
  }
  if (typeof manifest.version !== 'string'
    || manifest.version.length === 0
    || manifest.version.length > MAX_VERSION_LENGTH) {
    fail('manifest_invalid', 'version');
  }
  if (!Number.isInteger(manifest.apiVersion)) fail('manifest_invalid', 'apiVersion');
  if (manifest.apiVersion !== EXTENSION_API_VERSION) {
    fail('api_version_unsupported', String(manifest.apiVersion));
  }
  if (typeof manifest.ownerId !== 'string'
    || manifest.ownerId.length > MAX_OWNER_ID_LENGTH
    || hasWhitespace(manifest.ownerId)) {
    fail('manifest_invalid', 'ownerId');
  }
  if (typeof manifest.contentHash !== 'string' || !CONTENT_HASH_PATTERN.test(manifest.contentHash)) {
    fail('manifest_invalid', 'contentHash');
  }

  const requires = validateCapabilityList(manifest.requires, 'requires');
  const provides = validateCapabilityList(manifest.provides, 'provides');
  const permissions = validatePermissionList(manifest.permissions);

  if (!TRUST_LEVELS.has(manifest.trust)) fail('manifest_invalid', 'trust');
  if (manifest.trust === 'untrusted' && manifest.kind === 'core-extension') {
    fail('manifest_invalid', 'untrusted_core_extension');
  }

  return {
    kind: manifest.kind,
    id: manifest.id,
    version: manifest.version,
    apiVersion: manifest.apiVersion,
    ownerId: manifest.ownerId,
    contentHash: manifest.contentHash,
    requires: [...requires],
    provides: [...provides],
    permissions: [...permissions],
    trust: manifest.trust
  };
}

function validateCapabilityList(value, field) {
  if (!Array.isArray(value) || value.length > MAX_CAPABILITIES) fail('manifest_invalid', field);
  const seen = new Set();
  for (const item of value) {
    if (!isCapabilityId(item)) fail('manifest_invalid', `${field}_item`);
    if (seen.has(item)) fail('manifest_invalid', `${field}_duplicate`);
    seen.add(item);
  }
  return value;
}

function validatePermissionList(value) {
  if (!Array.isArray(value) || value.length > MAX_PERMISSIONS) fail('manifest_invalid', 'permissions');
  const seen = new Set();
  for (const item of value) {
    // 保留权限与未知权限都属于“永远无法授予”，按 §13.3 归到 capability_denied；
    // 类型/重复/超量才是结构问题（manifest_invalid）。
    if (typeof item !== 'string') fail('manifest_invalid', 'permissions_item');
    if (GRANTABLE_PERMISSIONS.has(item)) {
      if (seen.has(item)) fail('manifest_invalid', 'permissions_duplicate');
      seen.add(item);
      continue;
    }
    if (RESERVED_PERMISSION_SET.has(item)) fail('capability_denied', `reserved:${item}`);
    fail('capability_denied', `unknown:${item}`);
  }
  return value;
}

function validateHostCapabilities(value) {
  if (!Array.isArray(value)) fail('host_capabilities_invalid', 'hostCapabilities');
  const seen = new Set();
  for (const item of value) {
    if (!isCapabilityId(item)) fail('host_capabilities_invalid', 'hostCapabilities_item');
    if (seen.has(item)) fail('host_capabilities_invalid', 'hostCapabilities_duplicate');
    seen.add(item);
  }
  return new Set(value);
}

function validateGrantedPermissions(value) {
  if (!Array.isArray(value)) fail('host_capabilities_invalid', 'grantedPermissions');
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string') fail('host_capabilities_invalid', 'grantedPermissions_item');
    if (RESERVED_PERMISSION_SET.has(item)) fail('host_capabilities_invalid', `reserved:${item}`);
    if (!GRANTABLE_PERMISSIONS.has(item)) fail('host_capabilities_invalid', `unknown:${item}`);
    if (seen.has(item)) fail('host_capabilities_invalid', 'grantedPermissions_duplicate');
    seen.add(item);
  }
  return new Set(value);
}

/**
 * 创建内存扩展 registry。
 *
 * - `apiVersion` 必须等于 `EXTENSION_API_VERSION`：9A-1 只实现 v1，
 *   接受其它版本（如 `apiVersion: 2`）等于宣称尚未实现的兼容性；
 * - `register` 只校验并登记，默认 `quarantined` / `enabled:false`；
 * - `enable` 才检查宿主能力与授权权限；
 * - 身份键固定为 `${kind}:${id}`，不按名称、数组顺序或第一个匹配解析。
 */
export function createExtensionRegistry({
  apiVersion = EXTENSION_API_VERSION,
  hostCapabilities = [],
  grantedPermissions = []
} = {}) {
  // 顺序固定：先判宿主配置本身是否合法（非整数/非正整数 → host_capabilities_invalid），
  // 再判该版本是否受支持（9A-1 只有 v1，其它 → api_version_unsupported）。
  if (!Number.isInteger(apiVersion) || apiVersion < 1) {
    fail('host_capabilities_invalid', 'apiVersion');
  }
  if (apiVersion !== EXTENSION_API_VERSION) fail('api_version_unsupported', String(apiVersion));
  const hostCapabilitiesSet = validateHostCapabilities(hostCapabilities);
  const grantedPermissionsSet = validateGrantedPermissions(grantedPermissions);

  const records = new Map();

  function requireRecord(kind, id) {
    if (typeof kind !== 'string' || typeof id !== 'string') fail('extension_unknown', 'identity');
    const record = records.get(identityKey(kind, id));
    if (!record) fail('extension_unknown', identityKey(kind, id));
    return record;
  }

  function snapshot(record) {
    return structuredClone(record);
  }

  return {
    register(manifest) {
      const normalized = validateExtensionManifest(manifest);
      const key = identityKey(normalized.kind, normalized.id);
      if (records.has(key)) fail('extension_conflict', key);
      const record = {
        manifest: normalized,
        status: 'quarantined',
        enabled: false
      };
      records.set(key, record);
      return snapshot(record);
    },

    enable(kind, id) {
      const record = requireRecord(kind, id);
      const missingCapability = record.manifest.requires.find((capability) => !hostCapabilitiesSet.has(capability));
      if (missingCapability !== undefined) fail('capability_unsupported', missingCapability);
      const missingPermission = record.manifest.permissions.find((permission) => !grantedPermissionsSet.has(permission));
      if (missingPermission !== undefined) fail('capability_denied', missingPermission);
      record.status = 'enabled';
      record.enabled = true;
      return snapshot(record);
    },

    disable(kind, id) {
      const record = requireRecord(kind, id);
      record.status = 'disabled';
      record.enabled = false;
      return snapshot(record);
    },

    get(kind, id) {
      if (typeof kind !== 'string' || typeof id !== 'string') return null;
      const record = records.get(identityKey(kind, id));
      return record ? snapshot(record) : null;
    },

    list() {
      return [...records.values()]
        .sort((left, right) => {
          if (left.manifest.kind !== right.manifest.kind) {
            return left.manifest.kind < right.manifest.kind ? -1 : 1;
          }
          if (left.manifest.id !== right.manifest.id) {
            return left.manifest.id < right.manifest.id ? -1 : 1;
          }
          return 0;
        })
        .map(snapshot);
    },

    assertEnabled(kind, id, permission) {
      const record = requireRecord(kind, id);
      if (!record.enabled) fail('extension_disabled', identityKey(kind, id));
      if (permission !== undefined) {
        if (typeof permission !== 'string') fail('capability_denied', 'permission');
        if (RESERVED_PERMISSION_SET.has(permission)) fail('capability_denied', `reserved:${permission}`);
        if (!record.manifest.permissions.includes(permission)) fail('capability_denied', `undeclared:${permission}`);
        if (!grantedPermissionsSet.has(permission)) fail('capability_denied', `ungranted:${permission}`);
      }
      return snapshot(record);
    }
  };
}

/**
 * ProfileBundle 加载与可用性检查（阶段九 9A-2b-1）。
 *
 * `loadProfileBundle(bundle, options)` 只做纯内存的“可加载”判定：
 * 1. bundle 是只含 `manifest` / `profile` 的普通对象；
 * 2. manifest 走 9A-1 `validateExtensionManifest`；
 * 3. `manifest.kind === 'profile'`；
 * 4. Profile 走 9A-2a `validateProfileDefinition`；
 * 5. `id` / `version` / `apiVersion` 与 Profile 一致；
 * 6. `profile.actions` ⊆ 宿主支持动作（默认 `CONTRACT_LISTS.ACTION_TYPES`）；
 * 7. `profile.validators` ⊆ 宿主显式声明支持的 validator；
 * 8. `manifest.requires` ⊆ `hostCapabilities`；
 * 9. `manifest.permissions` ⊆ `grantedPermissions`。
 *
 * 明确不做：不读文件/不扫目录/不加载模块、不执行动作、不跑 validator 或
 * policy、不写 registry、不设置 `enabled`、不改引擎与存档、不 import
 * `reference/engine.mjs`。通过只代表“可加载”，不代表“已启用/已执行”。
 *
 * 输入域：普通 JSON 数据模型的记录/数组。调用方负责把外部数据清洗成普通
 * JSON；本模块不宣称任意 JavaScript 对象沙箱（访问器、Symbol/不可枚举属性、
 * 自定义迭代器、Map/Set/Date/RegExp、类实例与宿主对象不在处理范围）。
 *
 * 错误统一用 `ContractError`：`profile_bundle_invalid` /
 * `profile_manifest_mismatch` / `profile_action_unsupported` /
 * `profile_validator_unsupported` / `capability_unsupported` /
 * `capability_denied`；manifest/Profile 自身错误沿用 9A-1/9A-2a 的 code。
 * 宿主侧选项本身畸形（非数组、元素非字符串或空串、重复项）→
 * `host_capabilities_invalid`。
 */

import { ContractError, CONTRACT_LISTS } from './validate.mjs';
import { validateExtensionManifest } from './extension-manifest.mjs';
import { validateProfileDefinition } from './profile-interface.mjs';

/** bundle 允许且仅允许的两个顶层键（顺序即检查顺序）。 */
const BUNDLE_KEYS = Object.freeze(['manifest', 'profile']);

const ALLOWED_BUNDLE_KEYS = new Set(BUNDLE_KEYS);

function fail(code, detail = '') {
  throw new ContractError(code, detail);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 把宿主声明的字符串集合归一化成 `Set`。
 *
 * 非数组、元素不是非空字符串、或出现重复项都属于宿主配置畸形，沿用 9A-1
 * 的 `host_capabilities_invalid`（不为 loader 新造错误码；9A-1 的
 * `validateHostCapabilities` / `validateGrantedPermissions` 同样对重复项报错，
 * 这里保持一致而不静默折叠）。集合只用于成员判定，不对外返回。
 */
function toStringSet(value, field) {
  if (!Array.isArray(value)) fail('host_capabilities_invalid', field);
  const set = new Set();
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0) {
      fail('host_capabilities_invalid', `${field}_item`);
    }
    if (set.has(item)) fail('host_capabilities_invalid', `${field}_duplicate`);
    set.add(item);
  }
  return set;
}

function requireBundleShape(bundle) {
  if (!isObject(bundle)) fail('profile_bundle_invalid', 'bundle');
  for (const key of BUNDLE_KEYS) {
    if (!Object.hasOwn(bundle, key)) fail('profile_bundle_invalid', `missing_field:${key}`);
  }
  for (const key of Object.keys(bundle)) {
    if (!ALLOWED_BUNDLE_KEYS.has(key)) fail('profile_bundle_invalid', `unknown_field:${key}`);
  }
  return bundle;
}

/** 声明集合中任一项不在支持集合内 → 抛 `code`（detail 为该项名字）。 */
function requireSupported(declared, supported, code) {
  for (const name of declared) {
    if (!supported.has(name)) fail(code, name);
  }
}

/**
 * 加载并校验一个 ProfileBundle。
 *
 * - 返回 `{ manifest, profile }` 两个归一化副本；不修改输入、不返回 registry
 *   记录、不设置 `enabled`；
 * - 检查顺序固定：bundle 结构 → manifest → kind → Profile → id/version/apiVersion
 *   → 宿主选项归一化 → actions → validators → requires → permissions，失败即抛错，
 *   不产生半加载结果；
 * - 同一输入重复调用结果 `deepStrictEqual`：不读文件、不读时钟、不用随机源。
 *
 * @param {{ manifest: object, profile: object }} bundle
 * @param {{
 *   supportedActions?: string[] | null,
 *   supportedValidators?: string[],
 *   hostCapabilities?: string[],
 *   grantedPermissions?: string[]
 * }} [options] `supportedActions` 为 `null` 时使用契约动作表；传数组时
 *   **替换**默认集合（不取并集），只收窄/替换宿主声明，不会扩大 Profile 声明。
 * @returns {{ manifest: object, profile: object }}
 */
export function loadProfileBundle(bundle, {
  supportedActions = null,
  supportedValidators = [],
  hostCapabilities = [],
  grantedPermissions = []
} = {}) {
  requireBundleShape(bundle);

  const manifest = validateExtensionManifest(bundle.manifest);
  if (manifest.kind !== 'profile') fail('profile_manifest_mismatch', `kind:${manifest.kind}`);

  const profile = validateProfileDefinition(bundle.profile);

  // 版本不允许漂移：manifest 与 Profile 必须逐字段一致。
  if (manifest.id !== profile.id) fail('profile_manifest_mismatch', 'id');
  if (manifest.version !== profile.version) fail('profile_manifest_mismatch', 'version');
  if (manifest.apiVersion !== profile.apiVersion) fail('profile_manifest_mismatch', 'apiVersion');

  // 宿主选项在内容校验之后、可用性检查之前归一化：畸形选项不能被
  // “Profile 不可用”或“manifest 缺能力”抢先掩盖，也不会在失败路径上被忽略。
  const supportedActionSet = supportedActions === null
    ? new Set(CONTRACT_LISTS.ACTION_TYPES)
    : toStringSet(supportedActions, 'supportedActions');
  const supportedValidatorSet = toStringSet(supportedValidators, 'supportedValidators');
  const hostCapabilitySet = toStringSet(hostCapabilities, 'hostCapabilities');
  const grantedPermissionSet = toStringSet(grantedPermissions, 'grantedPermissions');

  requireSupported(profile.actions, supportedActionSet, 'profile_action_unsupported');
  requireSupported(profile.validators, supportedValidatorSet, 'profile_validator_unsupported');
  requireSupported(manifest.requires, hostCapabilitySet, 'capability_unsupported');
  requireSupported(manifest.permissions, grantedPermissionSet, 'capability_denied');

  return { manifest, profile };
}

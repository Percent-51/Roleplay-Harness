/**
 * Profile 接口（阶段九 9A-2a）：声明式 Profile 数据的机器校验。
 *
 * Profile 是策略数据，不是插件代码：本模块只校验结构与字段，不提供执行函数、
 * 不提供 registry、不加载文件、不读写存档，也不 import 任何具体 Profile 或
 * `reference/engine.mjs`。Core/引擎同样不 import 本模块；动作分发与 RPH 接线
 * 留给 9A-2b。
 *
 * 错误统一用 `ContractError`（与 src/validate.mjs 同一套 code/message 约定）：
 * `profile_invalid` / `api_version_unsupported` / `profile_action_missing`。
 *
 * 输入域：普通 JSON 数据模型的记录/数组（可冻结）。不处理访问器、Symbol/
 * 不可枚举属性、自定义迭代器、Map/Set/Date/RegExp 或类实例；函数拒绝针对
 * 普通数据记录中的误填函数，不是任意 JavaScript 对象沙箱。
 */

import { ContractError } from './validate.mjs';

export const PROFILE_API_VERSION = 1;

/** 允许的状态域（9A-2a 固定 8 个，9B-1 只加 `intimate`；不预留任意字符串）。 */
export const PROFILE_STATE_DOMAINS = Object.freeze([
  'space',
  'doors',
  'inventory',
  'perception',
  'knowledge',
  'social',
  'time',
  'weather',
  'intimate'
]);

const PROFILE_ID_PATTERN = /^[a-z][a-z0-9._-]{0,127}$/;
const ACTION_PATTERN = /^[a-z][a-z0-9_]*$/;
const VALIDATOR_PATTERN = /^[a-z][a-z0-9.*-]*$/;

const CONTENT_RATINGS = new Set(['general', 'mature', 'explicit']);
const STATE_DOMAIN_SET = new Set(PROFILE_STATE_DOMAINS);

const MAX_VERSION_LENGTH = 32;
const MAX_ACTIONS = 64;
const MAX_STATE_DOMAINS = 32;
const MAX_VALIDATORS = 64;

const PROFILE_KEYS = Object.freeze([
  'id',
  'version',
  'apiVersion',
  'actions',
  'stateDomains',
  'validators',
  'resolutionPolicy',
  'contextPolicy',
  'narrationPolicy',
  'contentPolicy'
]);
const ALLOWED_PROFILE_KEYS = new Set(PROFILE_KEYS);

const RESOLUTION_POLICY_KEYS = Object.freeze(['mode', 'adjudicator', 'conflict']);
const CONTEXT_POLICY_KEYS = Object.freeze(['retrieval', 'disclosure', 'budget']);
const NARRATION_POLICY_KEYS = Object.freeze(['contract', 'style']);
const CONTENT_POLICY_KEYS = Object.freeze(['rating', 'ageGate', 'boundariesRequired']);

const ALLOWED_RESOLUTION_POLICY_KEYS = new Set(RESOLUTION_POLICY_KEYS);
const ALLOWED_CONTEXT_POLICY_KEYS = new Set(CONTEXT_POLICY_KEYS);
const ALLOWED_NARRATION_POLICY_KEYS = new Set(NARRATION_POLICY_KEYS);
const ALLOWED_CONTENT_POLICY_KEYS = new Set(CONTENT_POLICY_KEYS);

function fail(code, detail = '') {
  throw new ContractError(code, detail);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 递归判定值里是否出现函数（含数组元素与嵌套对象值）。
 *
 * Profile 必须是纯数据：函数、闭包、可变外部引用都不算 Profile。
 * 用 `WeakSet` 防环，保证任何输入都有确定结果。
 */
function containsFunction(value, seen = new WeakSet()) {
  if (typeof value === 'function') return true;
  if (value === null || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (containsFunction(value[key], seen)) return true;
  }
  return false;
}

function rejectUnknownKeys(value, allowed, field) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail('profile_invalid', `${field}_unknown_field:${key}`);
  }
}

function requirePolicyObject(value, field) {
  if (!isObject(value)) fail('profile_invalid', field);
  return value;
}

function requireNonEmptyString(value, field) {
  if (typeof value !== 'string' || value.length === 0) fail('profile_invalid', field);
  return value;
}

function requireBoolean(value, field) {
  if (typeof value !== 'boolean') fail('profile_invalid', field);
  return value;
}

function validateNameList(value, { field, max, pattern = null, allowed = null }) {
  if (!Array.isArray(value) || value.length > max) fail('profile_invalid', field);
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string') fail('profile_invalid', `${field}_item`);
    if (pattern && !pattern.test(item)) fail('profile_invalid', `${field}_item_format`);
    if (allowed && !allowed.has(item)) fail('profile_invalid', `${field}_item_unknown:${item}`);
    if (seen.has(item)) fail('profile_invalid', `${field}_duplicate:${item}`);
    seen.add(item);
  }
  return value;
}

function validateResolutionPolicy(value) {
  const policy = requirePolicyObject(value, 'resolutionPolicy');
  rejectUnknownKeys(policy, ALLOWED_RESOLUTION_POLICY_KEYS, 'resolutionPolicy');
  if (policy.mode !== 'deterministic') fail('profile_invalid', 'resolutionPolicy.mode');
  if (policy.adjudicator !== 'kernel') fail('profile_invalid', 'resolutionPolicy.adjudicator');
  if (policy.conflict !== 'kernel') fail('profile_invalid', 'resolutionPolicy.conflict');
  return { mode: policy.mode, adjudicator: policy.adjudicator, conflict: policy.conflict };
}

function validateContextPolicy(value) {
  const policy = requirePolicyObject(value, 'contextPolicy');
  rejectUnknownKeys(policy, ALLOWED_CONTEXT_POLICY_KEYS, 'contextPolicy');
  return {
    retrieval: requireNonEmptyString(policy.retrieval, 'contextPolicy.retrieval'),
    disclosure: requireNonEmptyString(policy.disclosure, 'contextPolicy.disclosure'),
    budget: requireNonEmptyString(policy.budget, 'contextPolicy.budget')
  };
}

function validateNarrationPolicy(value) {
  const policy = requirePolicyObject(value, 'narrationPolicy');
  rejectUnknownKeys(policy, ALLOWED_NARRATION_POLICY_KEYS, 'narrationPolicy');
  if (policy.contract !== 'observable-only') fail('profile_invalid', 'narrationPolicy.contract');
  return {
    contract: policy.contract,
    style: requireNonEmptyString(policy.style, 'narrationPolicy.style')
  };
}

function validateContentPolicy(value) {
  const policy = requirePolicyObject(value, 'contentPolicy');
  rejectUnknownKeys(policy, ALLOWED_CONTENT_POLICY_KEYS, 'contentPolicy');
  if (!CONTENT_RATINGS.has(policy.rating)) fail('profile_invalid', 'contentPolicy.rating');
  return {
    rating: policy.rating,
    ageGate: requireBoolean(policy.ageGate, 'contentPolicy.ageGate'),
    boundariesRequired: requireBoolean(policy.boundariesRequired, 'contentPolicy.boundariesRequired')
  };
}

/**
 * 校验并归一化一个 Profile 定义。
 *
 * - 结构/类型/枚举/重复项/未知键/函数值 → `profile_invalid`；
 * - `apiVersion` 非整数 → `profile_invalid`；整数但非 `PROFILE_API_VERSION` →
 *   `api_version_unsupported`（不做自动转换）；
 * - 返回新的归一化对象（数组与 policy 均为副本），不修改入参。
 */
export function validateProfileDefinition(profile) {
  if (!isObject(profile)) fail('profile_invalid', 'profile');
  // 先做函数值扫描：Profile 是纯数据，函数不能借由类型检查的先后顺序混进归一化结果。
  if (containsFunction(profile)) fail('profile_invalid', 'function_value');

  rejectUnknownKeys(profile, ALLOWED_PROFILE_KEYS, 'profile');
  for (const key of PROFILE_KEYS) {
    if (!Object.hasOwn(profile, key)) fail('profile_invalid', `missing_field:${key}`);
  }

  if (typeof profile.id !== 'string' || !PROFILE_ID_PATTERN.test(profile.id)) {
    fail('profile_invalid', 'id');
  }
  if (typeof profile.version !== 'string'
    || profile.version.length === 0
    || profile.version.length > MAX_VERSION_LENGTH) {
    fail('profile_invalid', 'version');
  }
  if (!Number.isInteger(profile.apiVersion)) fail('profile_invalid', 'apiVersion');
  if (profile.apiVersion !== PROFILE_API_VERSION) {
    fail('api_version_unsupported', String(profile.apiVersion));
  }

  const actions = validateNameList(profile.actions, {
    field: 'actions',
    max: MAX_ACTIONS,
    pattern: ACTION_PATTERN
  });
  if (actions.length === 0) fail('profile_invalid', 'actions');

  const stateDomains = validateNameList(profile.stateDomains, {
    field: 'stateDomains',
    max: MAX_STATE_DOMAINS,
    allowed: STATE_DOMAIN_SET
  });
  if (stateDomains.length === 0) fail('profile_invalid', 'stateDomains');

  const validators = validateNameList(profile.validators, {
    field: 'validators',
    max: MAX_VALIDATORS,
    pattern: VALIDATOR_PATTERN
  });
  if (validators.length === 0) fail('profile_invalid', 'validators');

  return {
    id: profile.id,
    version: profile.version,
    apiVersion: profile.apiVersion,
    actions: [...actions],
    stateDomains: [...stateDomains],
    validators: [...validators],
    resolutionPolicy: validateResolutionPolicy(profile.resolutionPolicy),
    contextPolicy: validateContextPolicy(profile.contextPolicy),
    narrationPolicy: validateNarrationPolicy(profile.narrationPolicy),
    contentPolicy: validateContentPolicy(profile.contentPolicy)
  };
}

/**
 * 断言 Profile 是合法 Profile 且声明了全部期望动作。
 *
 * 顺序固定：先 `validateProfileDefinition(profile)`（畸形 Profile 不会因为
 * 只带了 actions 数组就蒙混过关），再检查覆盖范围。覆盖检查基于归一化结果，
 * 与 `validateProfileDefinition` 对同一输入的判定一致。
 *
 * 只做覆盖检查：`expectedActions` 中任一项不在 `profile.actions` 中即
 * `profile_action_missing`。不判断动作语义、不判权限、不执行动作。
 */
export function assertProfileCoversActions(profile, expectedActions) {
  // 缺 validators / policy / 未知键 / 函数值 / apiVersion 不受支持等，
  // 都在这里按 validateProfileDefinition 的 code 抛出。
  const normalized = validateProfileDefinition(profile);
  if (!Array.isArray(expectedActions)) fail('profile_invalid', 'expectedActions');

  const declared = new Set(normalized.actions);
  for (const action of expectedActions) {
    if (typeof action !== 'string') fail('profile_invalid', 'expectedActions_item');
    if (!declared.has(action)) fail('profile_action_missing', action);
  }
  return true;
}

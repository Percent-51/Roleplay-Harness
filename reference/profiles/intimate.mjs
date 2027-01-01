/**
 * `intimate.base` Profile 描述符（阶段九 9B-1）。
 *
 * 纯数据：不含函数、闭包、正则或可变外部引用；不 import `reference/engine.mjs`，
 * 也不 import `src/profile-interface.mjs`（校验方与数据方互不依赖）。
 * 深层 `Object.freeze` 防止调用方/测试改坏共享数据；
 * 需要可变副本请用 `validateProfileDefinition(intimateProfile)` 的返回值。
 *
 * 与规格 `docs/phase9b1-intimate-profile-spec.md` §2.1 逐字一致：
 * 1. `actions` 是 Profile 动作名，不是 `Action.type`；真正的引擎映射留给 9B-2/RPH；
 *    因此本描述符**不**断言这些名字出现在 `CONTRACT_LISTS.ACTION_TYPES` 中；
 * 2. `stateDomains` 需要 9B-1 新增的 `intimate` 域（9A-2a 的 `PROFILE_STATE_DOMAINS`
 *    只加这一项，其余 8 个域不变）；
 * 3. `contentPolicy` 只描述分级/年龄门/边界必填，不生成内容也不做实际过滤。
 */

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

export const intimateProfile = deepFreeze({
  id: 'intimate.base',
  version: '0.1.0',
  apiVersion: 1,
  actions: [
    'approach',
    'propose',
    'accept',
    'withdraw',
    'aftercare',
    'boundary',
    'reset'
  ],
  stateDomains: [
    'social',
    'intimate',
    'knowledge',
    'time'
  ],
  // 只存名字；参数与执行留给 9B-2/RPH。
  validators: [
    'intimate.phase',
    'intimate.consent',
    'intimate.boundaries',
    'intimate.privacy',
    'social.change'
  ],
  resolutionPolicy: {
    mode: 'deterministic',
    adjudicator: 'kernel',
    conflict: 'kernel'
  },
  contextPolicy: {
    retrieval: 'participants-only',
    disclosure: 'observation/telling',
    budget: 'intimate-default'
  },
  narrationPolicy: {
    contract: 'observable-only',
    style: 'intimate'
  },
  contentPolicy: {
    rating: 'mature',
    ageGate: true,
    boundariesRequired: true
  }
});

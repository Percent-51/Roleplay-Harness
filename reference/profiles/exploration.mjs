/**
 * `exploration.base` Profile 描述符（阶段九 9A-2a）。
 *
 * 纯数据：不含函数、闭包、正则或可变外部引用；不 import `reference/engine.mjs`，
 * 也不 import `src/profile-interface.mjs`（校验方与数据方互不依赖）。
 * 深层 `Object.freeze` 防止调用方/测试改坏共享数据；
 * 需要可变副本请用 `validateProfileDefinition(explorationProfile)` 的返回值。
 *
 * 与规格 `docs/phase9a2-profile-interface-spec.md` §2 逐字一致：
 * 1. `id: 'exploration.base'` —— id 规则不允许 `/`；
 * 2. `talk` 是 `Action.type` —— 引擎讲述入口 `applyNpcTell` 的 `eventType` 才是 `tell`；
 * 3. `validators` 末项 `player.view.fields` —— validators 规则 `^[a-z][a-z0-9.*-]*$`
 *    不允许大写与下划线。
 */

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

export const explorationProfile = deepFreeze({
  id: 'exploration.base',
  version: '0.1.0',
  apiVersion: 1,
  actions: [
    'move',
    'take',
    'put',
    'give',
    'consume',
    'use',
    'open',
    'close',
    'unlock',
    'hide',
    'search',
    'ask',
    'talk',
    'observe'
  ],
  stateDomains: [
    'space',
    'doors',
    'inventory',
    'perception',
    'knowledge',
    'social',
    'time',
    'weather'
  ],
  // 只存名字；参数与执行留给 9A-2b/RPH。
  validators: [
    'space.reachability',
    'door.state',
    'inventory.quantity',
    'perception.light',
    'sensory.propagation',
    'belief.source',
    'social.change',
    'time.clock',
    'weather.config',
    'player.view.fields'
  ],
  resolutionPolicy: {
    mode: 'deterministic',
    adjudicator: 'kernel',
    conflict: 'kernel'
  },
  contextPolicy: {
    retrieval: 'push+pull',
    disclosure: 'observation/telling',
    budget: 'exploration-default'
  },
  narrationPolicy: {
    contract: 'observable-only',
    style: 'neutral'
  },
  contentPolicy: {
    rating: 'general',
    ageGate: false,
    boundariesRequired: false
  }
});
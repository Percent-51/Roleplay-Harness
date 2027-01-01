import {
  validateReferenceTimeLighting, validateReferenceWeather, intimateGatesOf
} from './engine.mjs';
import { prepareSaveImport, applyPreparedSave } from '../src/save.mjs';
import { ContractError } from '../src/validate.mjs';
import { validateIntimateRecord } from './intimate.mjs';

/**
 * 9B-2a：`run.intimate` 的导入校验。
 *
 * - 缺失 → 在候选副本上补 `{}`（旧档兼容；候选已是 clone，输入存档不被修改）；
 * - 存在时必须是非数组普通对象；
 * - 每个 key 必须是 `world.npcs` 中的 NPC；
 * - 每条记录走 9B-1 `validateIntimateRecord`；
 * - 任一失败 → `save_intimate_invalid`（detail 带 npcId），不静默丢弃或回落默认值。
 */
function assertIntimateCandidate(candidate) {
  const intimate = candidate.run?.intimate;
  if (intimate === undefined) {
    if (candidate.run && typeof candidate.run === 'object') candidate.run.intimate = {};
    return;
  }
  if (intimate === null || typeof intimate !== 'object' || Array.isArray(intimate)) {
    throw new ContractError('save_intimate_invalid', 'run.intimate');
  }
  const npcs = candidate.world?.npcs || {};
  for (const [npcId, record] of Object.entries(intimate)) {
    if (!Object.hasOwn(npcs, npcId)) {
      throw new ContractError('save_intimate_invalid', `npc_unknown:${npcId}`);
    }
    try {
      validateIntimateRecord(record);
    } catch (error) {
      if (error instanceof ContractError) {
        throw new ContractError('save_intimate_invalid', `${npcId}:${error.code}`);
      }
      throw error;
    }
  }
}

/**
 * 9B-2b-2：`rules.intimate.gates` 的导入校验。
 *
 * - 缺失 → 默认门槛（旧档兼容），不补写任何字段；
 * - 出现时整体走 `intimateGatesOf`，同一套规则；
 * - 非法 → `save_intimate_rules_invalid`（不暴露内部 code，统一一个导入错误码）。
 */
function assertIntimateRulesCandidate(candidate) {
  try {
    intimateGatesOf(candidate.world);
  } catch (error) {
    if (error instanceof ContractError && error.code === 'seed_intimate_rules_invalid') {
      throw new ContractError('save_intimate_rules_invalid', error.detail);
    }
    throw error;
  }
}

/**
 * 参考运行时的存档导入入口。
 *
 * 复用通用 `prepareSaveImport`（结构校验 + 社会候选校验 + 可选 migrate），
 * 额外注入参考配置钩子：
 * - 8B-1：`rules.time` / `places[].skylight` / `run.clock`；
 * - 8B-2：`rules.weather`（缺失合法，出现则必须整体合法）；
 * - 9B-2a：`run.intimate`（缺失合法=旧档，出现则必须整体合法）；
 * - 9B-2b-2：`rules.intimate.gates`（缺失=默认，出现则必须整体合法）。
 * 钩子在 migrate 之后的最终候选上调用；抛错时 `candidate=null`，
 * `current` 与输入存档均不被修改。不通过 `createWorldState` 重建状态，
 * 也不重置 clock / inventory / events。
 */
export function validateReferenceSaveCandidate(candidate) {
  if (!candidate || typeof candidate !== 'object') {
    throw new ContractError('seed_world_invalid');
  }
  validateReferenceTimeLighting(candidate.world, candidate.run?.clock);
  validateReferenceWeather(candidate.world);
  assertIntimateRulesCandidate(candidate);
  assertIntimateCandidate(candidate);
  return true;
}

export function prepareReferenceSaveImport(current, save, { migrate = null } = {}) {
  return prepareSaveImport(current, save, {
    migrate,
    validateCandidate: validateReferenceSaveCandidate
  });
}

/** 一步式导入：失败返回原 current，不做任何替换。 */
export function importReferenceSave(current, save, { migrate = null } = {}) {
  const prepared = prepareReferenceSaveImport(current, save, { migrate });
  if (!prepared.ok) return { ok: false, error: prepared.error, state: current, prepared };
  return { ok: true, error: null, state: applyPreparedSave(current, prepared), prepared };
}

export { applyPreparedSave };

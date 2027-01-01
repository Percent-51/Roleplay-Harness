/**
 * 9D-3a：幕级 FactRecord / recap 投影（纯函数）。
 *
 * 幕边界压缩的**纯投影**：从事件日志生成可追溯的 `FactRecord`（`authority:'kernel'`，
 * 可回指 `eventId`），并允许宿主附带一份明确标记 `authority:'recap'` 的叙述摘要。
 *
 * 关键约束：
 * - fact 来自引擎事件，是**真相**；recap 只是前情/文风材料，**不能覆盖 fact**，
 *   也不参与 `facts` 列表与 `factCount`；
 * - 不写状态、不追加事件、不调用模型、不做语义摘要；不读文件/时间/随机源；
 * - 不做逐轮滑窗，只在幕边界生成一次；
 * - 幕级 `ContextPlan` 装配、provider cache profile、RunTrace 聚合留给 9D-3b/后续。
 *
 * 依赖只有 `./validate.mjs`（`ContractError`）与 `./authoring.mjs`（`contentHashOf`）。
 * 不 import 引擎/存档/Profile/PlayerView。
 */

import { ContractError } from './validate.mjs';
import { contentHashOf } from './authoring.mjs';

/** 本投影的 schema 版本。 */
export const CONTEXT_EPOCH_SCHEMA_VERSION = 'context-epoch-0.1';

function fail(detail) {
  throw new ContractError('context_epoch_invalid', detail);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function isNonNegativeSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function compareIds(left, right) {
  if (left === right) return 0;
  return String(left) < String(right) ? -1 : 1;
}

/** 校验 `fromClock <= toClock` 的闭区间；两端都非负安全整数。 */
function assertClockRange(fromClock, toClock) {
  if (!isNonNegativeSafeInteger(fromClock)) fail('fromClock');
  if (!isNonNegativeSafeInteger(toClock)) fail('toClock');
  if (fromClock > toClock) fail('toClock');
}

/** 单条事件 → FactRecord 的白名单拷贝；任何字段非法都整批失败。 */
function factOf(event) {
  if (!isPlainObject(event)) fail('events');
  const { id, clock, actionType, placeId, actorId } = event;
  if (!isNonEmptyString(id)) fail('events');
  if (!isNonNegativeSafeInteger(clock)) fail('events');
  if (!isNonEmptyString(actionType)) fail('events');
  if (!isNonEmptyString(placeId)) fail('events');
  if (!isNonEmptyString(actorId)) fail('events');
  return {
    id: `fact:${id}`,
    eventId: id,
    clock,
    actionType,
    placeId,
    actorId,
    summary: `${actionType}@${placeId}`,
    authority: 'kernel'
  };
}

/**
 * 从事件日志生成 FactRecord 列表。
 *
 * 闭区间 `[fromClock, toClock]`；按 `clock` 升序、`eventId` 升序排序；
 * **只返回白名单字段**——`effects`/`byproducts`/`witnessIds`/`objectId`/`targetId`/
 * 观察原文一律不出现（它们不进上下文，避免把私密细节带进幕摘要）。
 *
 * 校验粒度：
 * - `clock` **总是**校验（它决定区间归属，坏 clock 无法判断该不该跳过）；
 * - 其余字段（`id`/`actionType`/`placeId`/`actorId`）只校验**落在区间内**的事件
 *   ——区间外的条目不进这一幕，不该让本次投影失败（与 9D-2d `ctxHistory` 同思路）；
 * - 区间内的 `event.id` 必须唯一（`fact:<id>` 唯一性假设）；区间外的重复忽略。
 */
export function buildFactRecords({ events, fromClock = 0, toClock } = {}) {
  if (!Array.isArray(events)) fail('events');
  assertClockRange(fromClock, toClock);

  const facts = [];
  // `fact:<eventId>` 必须在一份幕摘要里唯一：区间内重复的 `event.id` 会生成重复 fact，
  // 破坏 trace/hash 的唯一性假设，因此直接拒绝。区间外的重复不参与本幕，按“区间外只
  // 校验 clock”的口径忽略。
  const seenEventIds = new Set();
  for (const event of events) {
    if (!isPlainObject(event)) fail('events');
    const { clock } = event;
    if (!isNonNegativeSafeInteger(clock)) fail('events');
    if (clock < fromClock || clock > toClock) continue;
    if (!isNonEmptyString(event.id)) fail('events');
    if (seenEventIds.has(event.id)) fail('events');
    seenEventIds.add(event.id);
    facts.push(factOf(event));
  }

  facts.sort((left, right) => (left.clock - right.clock) || compareIds(left.eventId, right.eventId));
  return facts;
}

/** 校验 recap：`{ text, generatedBy? }`，输出总是带 `authority:'recap'`。 */
function recapOf(recap) {
  if (recap === undefined) return null;
  if (!isPlainObject(recap)) fail('recap');
  for (const key of Object.keys(recap)) {
    if (key !== 'text' && key !== 'generatedBy') fail('recap');
  }
  if (!isNonEmptyString(recap.text)) fail('recap');
  if (recap.generatedBy !== undefined && !isNonEmptyString(recap.generatedBy)) fail('recap');
  const normalized = { text: recap.text };
  if (recap.generatedBy !== undefined) normalized.generatedBy = recap.generatedBy;
  normalized.authority = 'recap';
  return normalized;
}

/**
 * 生成一份幕级投影。
 *
 * `state` 只读 `run.branchId`/`run.epoch`/`run.version`/`run.clock`；旧档按 9C-1 的
 * 默认值回退（`branchId ?? 'main'`、`epoch ?? 1`、`version ?? 1`）。`toClock` 缺省取
 * `run.clock`。`recap` 完全由调用方提供，本模块**不生成摘要**。
 */
export function createEpochSummary({ state, fromClock = 0, toClock, recap } = {}) {
  if (!isPlainObject(state) || !isPlainObject(state.run)) fail('state');
  const run = state.run;

  const branchId = run.branchId === undefined ? 'main' : run.branchId;
  const epoch = run.epoch === undefined ? 1 : run.epoch;
  const version = run.version === undefined ? 1 : run.version;
  if (!isNonEmptyString(branchId)) fail('state');
  if (!Number.isSafeInteger(epoch) || epoch < 1) fail('state');
  // `version` 与引擎的 stateVersion 同口径：正整数或规范十进制字符串。
  const versionOk = (Number.isSafeInteger(version) && version >= 1)
    || (isNonEmptyString(version) && /^[1-9][0-9]*$/.test(version));
  if (!versionOk) fail('state');

  const resolvedToClock = toClock === undefined ? run.clock : toClock;
  if (resolvedToClock === undefined) fail('toClock');
  assertClockRange(fromClock, resolvedToClock);

  const facts = buildFactRecords({ events: run.events, fromClock, toClock: resolvedToClock });
  const normalizedRecap = recapOf(recap);

  const summary = {
    schemaVersion: CONTEXT_EPOCH_SCHEMA_VERSION,
    branchId,
    epoch,
    version,
    fromClock,
    toClock: resolvedToClock,
    facts,
    factCount: facts.length,
    recap: normalizedRecap
  };
  // hash 覆盖除自身以外的全部字段：facts 与 recap 任一变化都会改变 hash，
  // 因此 recap 被替换/篡改是可发现的（虽然它本身不是真相）。
  summary.hash = contentHashOf({
    branchId,
    epoch,
    version,
    fromClock,
    toClock: resolvedToClock,
    facts,
    recap: normalizedRecap
  });
  return summary;
}

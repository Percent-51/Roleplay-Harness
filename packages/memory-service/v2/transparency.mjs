import { memoryV2Error, memoryV2ScopeKey } from './scope.mjs';
import { assertMemoryV2CurrentSources } from './controls.mjs';
import { assertMemoryV2RecallCoverage } from './packet.mjs';

const tokenFields = ['inputTokens', 'outputTokens', 'totalTokens'];
const copy = value => structuredClone(value);
const error = message => memoryV2Error('MEMORY_V2_TRANSPARENCY', message);
const turn = id => { if (typeof id !== 'string' || !id.trim()) throw error('本轮记录需要准确turnId'); return id; };
function budgetRecord(budget) {
  if (budget === undefined) return null;
  if (!budget || !Number.isSafeInteger(budget.addedTokens) || budget.addedTokens < 0
    || !Number.isSafeInteger(budget.maxAddedTokens) || budget.maxAddedTokens < 1
    || budget.addedTokens > budget.maxAddedTokens || !Number.isFinite(budget.elapsedMs) || budget.elapsedMs < 0
    || !Number.isFinite(budget.maxLatencyMs) || budget.maxLatencyMs <= 0) throw error('准备预算必须是实际本地计数及合法上限');
  if (budget.budgetMode !== undefined && !['accurate', 'estimated'].includes(budget.budgetMode)) throw error('未知预算模式');
  if (budget.budgetMode === 'estimated' && (!Number.isSafeInteger(budget.addedBytes) || budget.addedBytes < 0
    || !Number.isSafeInteger(budget.maxAddedBytes) || budget.maxAddedBytes < 1 || budget.addedBytes > budget.maxAddedBytes
    || !budget.estimator || ['name', 'version', 'model', 'serializer'].some(key => typeof budget.estimator[key] !== 'string' || !budget.estimator[key].trim()))) {
    throw error('估计预算必须公开估计器身份及实际正文硬字节占用');
  }
  return copy(budget);
}
function usageRecord(value) {
  if (value === undefined || value === null) return Object.fromEntries(tokenFields.map(key => [key, null]));
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !tokenFields.includes(key))) throw error('SDK成本仅接受本轮实际报告的token字段');
  const result = {};
  for (const key of tokenFields) {
    const n = value[key] ?? null;
    if (n !== null && (!Number.isSafeInteger(n) || n < 0)) throw error('SDK token必须是实际非负整数或null');
    result[key] = n;
  }
  return result;
}

/** This host-bound ledger records observations; it grants no source or dispatch authority. */
export function createMemoryV2Transparency({ scope } = {}) {
  memoryV2ScopeKey(scope);
  const identity = Object.freeze({ ...scope }), records = new Map(), validatedSkips = new WeakSet(), admissionSkips = new WeakSet(); let latest = null;
  const requireRecord = id => { turn(id); const row = records.get(id); if (!row) throw error('本轮尚未准备或记录跳过'); return row; };
  const create = row => {
    turn(row.turnId); if (records.has(row.turnId)) throw error('同一turn不能重复记录');
    records.set(row.turnId, row); latest = row.turnId; return copy(row);
  };
  return Object.freeze({
    prepare({ turnId, items, trigger, budget, recallCoverage } = {}) {
      assertMemoryV2CurrentSources(identity, items);
      assertMemoryV2RecallCoverage(recallCoverage);
      if (recallCoverage && !items.length) throw error('零选录不能声明部分历史原文');
      if (!trigger || typeof trigger.kind !== 'string' || !trigger.kind || typeof trigger.source !== 'string' || !trigger.source) throw error('召回记录需要准确触发原因');
      return create({ turnId, scope: { ...identity }, status: 'prepared', used: false, items: copy(items),
        trigger: copy(trigger), budget: budgetRecord(budget), sdkUsage: usageRecord(), reason: null,
        ...(recallCoverage ? { recallCoverage: copy(recallCoverage) } : {}) });
    },
    skip({ turnId, reason, budget, trigger = null, validateBeforeStart = false, observeAdmissionOutcome = false } = {}) {
      if (typeof reason !== 'string' || !reason) throw error('跳过需要可读原因');
      if (typeof validateBeforeStart !== 'boolean' || (validateBeforeStart && budget === undefined)) throw error('零追加最终复核须有完整预算');
      if (typeof observeAdmissionOutcome !== 'boolean' || (observeAdmissionOutcome && (trigger === null || budget === undefined))) {
        throw error('准入观察须有明确boolean、准确触发和完整准备预算');
      }
      if (trigger !== null && (typeof trigger !== 'object' || Array.isArray(trigger)
        || Reflect.ownKeys(trigger).length !== 2 || !Object.hasOwn(trigger, 'kind') || !Object.hasOwn(trigger, 'source'))) {
        throw error('跳过的触发观察仅接受准确kind/source，不接受scope或私有证明');
      }
      const observedTrigger = trigger === null ? null : { kind: trigger.kind, source: trigger.source };
      if (observedTrigger !== null && (typeof observedTrigger.kind !== 'string' || !observedTrigger.kind
        || typeof observedTrigger.source !== 'string' || !observedTrigger.source)) throw error('跳过需要准确触发原因string pair');
      const row = { turnId, scope: { ...identity }, status: 'skipped', used: false, items: [], trigger: copy(observedTrigger),
        budget: budgetRecord(budget), sdkUsage: usageRecord(), reason };
      const visible = create(row); if (validateBeforeStart) validatedSkips.add(row);
      if (observeAdmissionOutcome) admissionSkips.add(row); return visible;
    },
    dispatch(turnId) {
      const row = requireRecord(turnId);
      if (row.status !== 'prepared') throw error('只有prepared记录能标实际发送');
      row.status = 'dispatched'; row.used = row.items.length > 0; return copy(row);
    },
    recordValidation({ turnId, preparedElapsedMs, validationElapsedMs, totalElapsedMs, skipped = false } = {}) {
      const row = requireRecord(turnId);
      const validatedSkip = row.status === 'skipped' && validatedSkips.has(row);
      if ((!['prepared', 'dispatched'].includes(row.status) && !validatedSkip) || !row.budget
        || [preparedElapsedMs, validationElapsedMs, totalElapsedMs].some(n => !Number.isFinite(n) || n < 0)
        || typeof skipped !== 'boolean' || (skipped && row.status !== 'prepared' && !validatedSkip)) throw error('最终验证须对应本轮准备与实际累计耗时');
      row.budget = { ...row.budget, preparedElapsedMs, validationElapsedMs, elapsedMs: totalElapsedMs,
        preparedAddedTokens: row.budget.addedTokens, ...(skipped ? { addedTokens: 0 } : {}),
        ...(row.budget.budgetMode === 'estimated' ? { preparedAddedBytes: row.budget.addedBytes,
          ...(skipped ? { addedBytes: 0 } : {}) } : {}) };
      if (skipped) { row.status = 'skipped'; row.reason = 'latency-budget'; row.items = []; row.used = false; delete row.recallCoverage; }
      return copy(row);
    },
    finish({ turnId, status, sdkUsage } = {}) {
      const row = requireRecord(turnId);
      const validatedSkip = row.status === 'skipped' && validatedSkips.has(row);
      const admissionSkip = row.status === 'skipped' && admissionSkips.has(row);
      if (!['completed', 'failed', 'cancelled'].includes(status) || (!['prepared', 'dispatched'].includes(row.status) && !validatedSkip && !admissionSkip)
        || (status === 'completed' && row.status !== 'dispatched')) throw error('终态必须对应本轮实际准备或发送阶段');
      const usage = usageRecord(sdkUsage);
      if (row.status !== 'dispatched' && tokenFields.some(key => usage[key] !== null)) throw error('尚未发送不能声明实际SDK成本');
      row.status = status; row.sdkUsage = usage; return copy(row);
    },
    read(turnId = latest) {
      return { format: 'memory-v2-transparency@1', scope: { ...identity },
        turn: turnId === null ? null : copy(requireRecord(turnId)) };
    },
  });
}

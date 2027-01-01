// Living-World 作品硬账本执行器（引擎托管的下一代确定性规则/数值层）
// + ST/AT 兼容的视角安全只读屏幕投影桥（variableState / stat_data）。

import { validRoster } from './schema.mjs';
import { canViewerReadEntry, isEntryEligible, resolveVisibleClocks, getActiveDynamicEntriesForViewer } from '../setting-library/index.mjs';

export function createInitialLedgerState(work) {
  if (!work?.initialLedger) return {};
  return structuredClone(work.initialLedger);
}

export function createInitialUiState(work) {
  if (!work?.ui?.initialState) return {};
  return structuredClone(work.ui.initialState);
}

/**
 * 轮回重置作者 UI 自治存档区：支持整块 reset/keep，或按顶层字段细粒度指定 reset/keep。
 */
export function applyUiStateRebirth(work, currentUiState = {}) {
  const initial = createInitialUiState(work);
  const rule = work?.ui?.rebirth ?? 'reset';
  if (rule === 'keep') {
    return { ...initial, ...structuredClone(currentUiState ?? {}) };
  }
  if (rule && typeof rule === 'object') {
    const next = structuredClone(initial);
    for (const [k, mode] of Object.entries(rule)) {
      if (mode === 'keep' && Object.prototype.hasOwnProperty.call(currentUiState ?? {}, k)) {
        next[k] = structuredClone(currentUiState[k]);
      }
    }
    return next;
  }
  return initial;
}

/**
 * 轮回重置硬账：按作品字段声明，rebirth==='keep' 跨世保留，其余一律回到开局初值。
 */
export function applyLedgerRebirth(work, currentLedger = {}) {
  const next = createInitialLedgerState(work);
  for (const [key, def] of Object.entries(work?.ledger?.fields ?? {})) {
    if (def.rebirth === 'keep' && Object.prototype.hasOwnProperty.call(currentLedger ?? {}, key)) {
      next[key] = structuredClone(currentLedger[key]);
    }
  }
  return next;
}

function checkLedgerCondition(actual, cond) {
  if (cond.eq !== undefined && actual !== cond.eq) return { ok: false, expected: `= ${cond.eq}` };
  if (cond.neq !== undefined && actual === cond.neq) return { ok: false, expected: `!= ${cond.neq}` };
  if (cond.gte !== undefined && !(Number(actual) >= Number(cond.gte))) return { ok: false, expected: `>= ${cond.gte}` };
  if (cond.gt !== undefined && !(Number(actual) > Number(cond.gt))) return { ok: false, expected: `> ${cond.gt}` };
  if (cond.lte !== undefined && !(Number(actual) <= Number(cond.lte))) return { ok: false, expected: `<= ${cond.lte}` };
  if (cond.lt !== undefined && !(Number(actual) < Number(cond.lt))) return { ok: false, expected: `< ${cond.lt}` };
  return { ok: true };
}

/**
 * 代码层硬校验并应用判官/动作提出的硬账变更（绝不允许越界、扣成非法负数或写入未声明字段）。
 */
export function applyLedgerChanges(work, currentLedger = {}, { delta = {}, set = {} } = {}) {
  const fields = work?.ledger?.fields ?? {};
  const next = { ...createInitialLedgerState(work), ...(currentLedger ?? {}) };
  const changes = [];
  const rejected = [];

  for (const [key, rawDelta] of Object.entries(delta ?? {})) {
    const def = fields[key];
    if (!def) {
      rejected.push({ key, op: 'delta', code: 'UNKNOWN_LEDGER_FIELD', message: `未声明的硬账字段：${key}` });
      continue;
    }
    if (def.type !== 'number') {
      rejected.push({ key, op: 'delta', code: 'LEDGER_TYPE_MISMATCH', message: `字段 ${key} 非数字，不支持 delta` });
      continue;
    }
    const d = Number(rawDelta);
    if (!Number.isFinite(d)) {
      rejected.push({ key, op: 'delta', code: 'LEDGER_VALUE_INVALID', message: `字段 ${key} delta 非法` });
      continue;
    }
    const before = Number(next[key] ?? def.initial);
    const after = before + d;
    if (!Number.isFinite(after)) {
      rejected.push({ key, op: 'delta', code: 'LEDGER_VALUE_INVALID', message: `字段 ${key} 结算结果不是有限数字` });
      continue;
    }
    if (def.min !== undefined && after < def.min) {
      rejected.push({ key, op: 'delta', code: 'LEDGER_BELOW_MIN', message: `${def.label}不足（当前 ${before}，变化 ${d}，下限 ${def.min}）` });
      continue;
    }
    if (def.max !== undefined && after > def.max) {
      rejected.push({ key, op: 'delta', code: 'LEDGER_ABOVE_MAX', message: `${def.label}超出上限 ${def.max}` });
      continue;
    }
    next[key] = after;
    if (after !== before) changes.push({ key, label: def.label, before, after, delta: d, visibility: def.visibility });
  }

  for (const [key, rawVal] of Object.entries(set ?? {})) {
    const def = fields[key];
    if (!def) {
      rejected.push({ key, op: 'set', code: 'UNKNOWN_LEDGER_FIELD', message: `未声明的硬账字段：${key}` });
      continue;
    }
    const before = next[key];
    let after = rawVal;
    if (def.type === 'number') {
      after = Number(rawVal);
      if (!Number.isFinite(after)) {
        rejected.push({ key, op: 'set', code: 'LEDGER_VALUE_INVALID', message: `字段 ${key} 须为数字` });
        continue;
      }
      if ((def.min !== undefined && after < def.min) || (def.max !== undefined && after > def.max)) {
        rejected.push({ key, op: 'set', code: 'LEDGER_OUT_OF_RANGE', message: `${def.label}超出允许范围` });
        continue;
      }
    } else if (def.type === 'boolean') {
      after = Boolean(rawVal);
    } else if (def.type === 'json') {
      if (def.rebirthRoster && !validRoster(work.library, def.rebirthRoster, rawVal)) {
        rejected.push({ key, op: 'set', code: 'LEDGER_VALUE_INVALID', message: '跨世名单须为限额内、不重复的固定人物 ID 数组' });
        continue;
      }
      if (!rawVal || typeof rawVal !== 'object') {
        rejected.push({ key, op: 'set', code: 'LEDGER_VALUE_INVALID', message: `字段 ${key} 须为 JSON 对象或数组` });
        continue;
      }
      const serialized = JSON.stringify(rawVal);
      const limit = Number.isFinite(def.maxLen) && def.maxLen > 0 ? Math.floor(def.maxLen) : 4000;
      if (serialized.length > limit) {
        rejected.push({ key, op: 'set', code: 'LEDGER_OUT_OF_RANGE', message: `${def.label} 体积超出上限 (${limit} chars)` });
        continue;
      }
      after = JSON.parse(serialized);
    } else {
      after = String(rawVal ?? '');
    }
    next[key] = after;
    const changed = def.type === 'json' ? JSON.stringify(after) !== JSON.stringify(before) : after !== before;
    if (changed) changes.push({ key, label: def.label, before, after, visibility: def.visibility });
  }

  if (rejected.length > 0) {
    // 整笔原子语义：同一笔硬账变更只要有一项被拒，整笔不变更（杜绝“扣款失败、发货成功”白嫖漏洞）
    return {
      ok: false,
      ledger: { ...createInitialLedgerState(work), ...(currentLedger ?? {}) },
      changes: [],
      rejected,
    };
  }
  return { ok: true, ledger: next, changes, rejected: [] };
}

/**
 * 列出指定岗位（arbiter 或 chronicler）负责分析填写的 AI 软状态字段清单，供结构化输入给对应岗位。
 */
export function listAiStateDescriptors(work, currentLedger = {}, analyzer) {
  const out = [];
  for (const [key, def] of Object.entries(work?.ledger?.fields ?? {})) {
    if (def.mode !== 'ai') continue;
    if (analyzer && def.analyzer !== analyzer) continue;
    out.push({
      key,
      label: def.label,
      type: def.type,
      current: currentLedger?.[key] ?? def.initial,
      ...(def.allowedValues ? { allowedValues: def.allowedValues } : {}),
      ...(def.promptHint ? { promptHint: def.promptHint } : {}),
    });
  }
  return out;
}

/**
 * 校验并应用判官/场记分析出的 AI 软状态更新：
 * 严守硬软隔离——绝不允许经由 aiStateUpdates 篡改 mode==='hard' 的硬账字段！
 */
export function applyAiStateUpdates(work, currentLedger = {}, updates = {}, { analyzer = null } = {}) {
  const fields = work?.ledger?.fields ?? {};
  const next = { ...createInitialLedgerState(work), ...(currentLedger ?? {}) };
  const changes = [];
  const rejected = [];

  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    return { ok: true, ledger: next, changes, rejected };
  }

  for (const [key, rawVal] of Object.entries(updates)) {
    const def = fields[key];
    if (!def) {
      rejected.push({ key, code: 'UNKNOWN_AI_STATE_FIELD', message: `未声明的 AI 分析字段：${key}` });
      continue;
    }
    if (def.mode !== 'ai') {
      rejected.push({ key, code: 'AI_CANNOT_WRITE_HARD_LEDGER', message: `字段 ${key} 为硬账（hard），禁止经由 AI 软状态通道写入` });
      continue;
    }
    if (analyzer && def.analyzer !== analyzer) {
      rejected.push({ key, code: 'AI_ANALYZER_MISMATCH', message: `字段 ${key} 归属 ${def.analyzer}，${analyzer} 无权改写` });
      continue;
    }
    const before = next[key];
    let after = rawVal;
    if (def.type === 'number') {
      after = Number(rawVal);
      if (!Number.isFinite(after)) {
        rejected.push({ key, code: 'AI_STATE_INVALID_VALUE', message: `${def.label} 须为数字` });
        continue;
      }
      if ((def.min !== undefined && after < def.min) || (def.max !== undefined && after > def.max)) {
        rejected.push({ key, code: 'AI_STATE_OUT_OF_RANGE', message: `${def.label} 超出范围` });
        continue;
      }
    } else if (def.type === 'boolean') {
      after = Boolean(rawVal);
    } else if (def.type === 'json') {
      if (!rawVal || typeof rawVal !== 'object') {
        rejected.push({ key, code: 'AI_STATE_INVALID_VALUE', message: `${def.label} 须为对象或数组` });
        continue;
      }
      const serialized = JSON.stringify(rawVal);
      const limit = Number.isFinite(def.maxLen) && def.maxLen > 0 ? Math.floor(def.maxLen) : 4000;
      if (serialized.length > limit) {
        rejected.push({ key, code: 'AI_STATE_OUT_OF_RANGE', message: `${def.label} JSON 体积超过上限 ${limit}` });
        continue;
      }
      after = JSON.parse(serialized);
    } else {
      const limit = Number.isFinite(def.maxLen) && def.maxLen > 0 ? Math.floor(def.maxLen) : 240;
      const trimmed = String(rawVal ?? '').trim();
      if (trimmed.length > limit) {
        const head = trimmed.slice(0, Math.max(1, limit - 1));
        const punctIdx = Math.max(
          head.lastIndexOf('。'),
          head.lastIndexOf('；'),
          head.lastIndexOf('！'),
          head.lastIndexOf('？'),
          head.lastIndexOf('，'),
          head.lastIndexOf(','),
          head.lastIndexOf(';'),
        );
        after = (punctIdx >= Math.floor(limit * 0.6) ? head.slice(0, punctIdx) : head).trimEnd() + '…';
      } else {
        after = trimmed;
      }
      if (def.allowedValues?.length && !def.allowedValues.includes(after)) {
        rejected.push({
          key,
          code: 'AI_STATE_INVALID_ENUM',
          message: `${def.label} 取值「${after}」不在允许列表 [${def.allowedValues.join(' / ')}] 中`,
        });
        continue;
      }
    }
    next[key] = after;
    const changed = def.type === 'json' ? JSON.stringify(after) !== JSON.stringify(before) : after !== before;
    if (changed) {
      changes.push({ key, label: def.label, before, after, mode: 'ai', analyzer: def.analyzer, visibility: def.visibility });
    }
  }

  return { ok: rejected.length === 0, ledger: next, changes, rejected };
}

function renderReceiptTemplate(tpl, { work, action, changes, ledger }) {
  const allowWorldOnly = action.visibility === 'world_only';
  const visibleChanges = allowWorldOnly ? changes : changes.filter(c => c.visibility !== 'world_only');
  if (!tpl) {
    if (visibleChanges.length === 0) return `已执行「${action.title}」。`;
    const parts = visibleChanges.map(c => `${c.label} ${c.before}→${c.after}`);
    return `已执行「${action.title}」：${parts.join('，')}。`;
  }
  return tpl.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, path) => {
    if (path.startsWith('ledger.')) {
      const k = path.slice('ledger.'.length);
      if (!allowWorldOnly && work?.ledger?.fields?.[k]?.visibility === 'world_only') return '';
      const v = ledger[k];
      return v === undefined ? '' : String(v);
    }
    return '';
  });
}

/**
 * 纯函数确定性试算作品声明式动作（或可选自定义纯函数动作）：
 * 只产出候选态与回执，不直接改盘；剧情动作交前景提交，即时动作交 store 的同一事务提交。
 */
export function evaluateWorkAction(work, state, actionId, { input = {}, customActionHandlers = null } = {}) {
  const action = (work?.actions ?? []).find(a => a.id === actionId);
  if (!action) {
    return { ok: false, actionId, code: 'ACTION_NOT_FOUND', reason: `未声明的作品动作：${actionId}` };
  }
  const ledgerNow = { ...createInitialLedgerState(work), ...(state?.ledger ?? {}) };

  // 1. 校验地点 / 阶段 / 事件 / 硬账前置条件
  if (action.requires.locationIds.length > 0 && !action.requires.locationIds.includes(state.locationId)) {
    return {
      ok: false,
      actionId,
      title: action.title,
      visibility: action.visibility,
      code: 'ACTION_WRONG_LOCATION',
      reason: `当前地点无法执行「${action.title}」`,
    };
  }
  if (action.requires.phases.length > 0 && !action.requires.phases.includes(state.phase)) {
    return {
      ok: false,
      actionId,
      title: action.title,
      visibility: action.visibility,
      code: 'ACTION_WRONG_PHASE',
      reason: `当前阶段无法执行「${action.title}」`,
    };
  }
  for (const evId of action.requires.events) {
    if (!(state.completedEvents ?? []).includes(evId)) {
      return {
        ok: false,
        actionId,
        title: action.title,
        visibility: action.visibility,
        code: 'ACTION_EVENT_REQUIRED',
        reason: `尚未满足前置条件（${evId}）`,
      };
    }
  }
  if (action.relievesClockId) {
    const clock = state.clocks?.[action.relievesClockId];
    const def = work.library.index.clocksById.get(action.relievesClockId);
    const ended = clock?.completed || clock?.completedOnce || state.completedEvents?.includes(def.onCompleteEventId);
    // 满格但尚未交付后果时，仍要留给玩家最后一次应对机会。
    if (ended || !(clock?.current > 0)) {
      return {
        ok: false,
        actionId,
        title: action.title,
        visibility: action.visibility,
        code: ended ? 'ACTION_CLOCK_COMPLETED' : 'ACTION_CLOCK_IDLE',
        reason: ended ? `「${def.title}」已结束` : `「${def.title}」尚无进展，无需应对`,
      };
    }
  }
  for (const [k, cond] of Object.entries(action.requires.ledger ?? {})) {
    const def = work.ledger?.fields?.[k];
    const actual = ledgerNow[k];
    const chk = checkLedgerCondition(actual, cond);
    if (!chk.ok) {
      const hideSecret = action.visibility !== 'world_only' && def?.visibility === 'world_only';
      return {
        ok: false,
        actionId,
        title: action.title,
        visibility: action.visibility,
        code: 'ACTION_LEDGER_REQUIREMENT_FAILED',
        reason: hideSecret ? `暂不满足执行「${action.title}」的条件` : `${def?.label ?? k}不足（当前 ${actual}，需要 ${chk.expected}）`,
      };
    }
  }

  // 2. 若挂载了自定义纯函数动作处理器，走纯函数试算；否则走纯 JSON 声明式效果
  // 配套行动的扣料来自编译时核准的声明，不能被同名处理器替换掉。
  const customFn = action.relievesClockId ? null : customActionHandlers?.[actionId];
  if (typeof customFn === 'function') {
    const out = customFn({
      action,
      input: structuredClone(input ?? {}),
      ledger: structuredClone(ledgerNow),
      state: {
        time: state.time,
        phase: state.phase,
        locationId: state.locationId,
        present: [...(state.present ?? [])],
        completedEvents: [...(state.completedEvents ?? [])],
      },
    });
    if (!out || out.ok === false) {
      return {
        ok: false,
        actionId,
        title: action.title,
        visibility: action.visibility,
        code: out?.code ?? 'ACTION_REJECTED',
        reason: out?.reason ?? `动作「${action.title}」未通过校验`,
      };
    }
    const applied = applyLedgerChanges(work, ledgerNow, { delta: out.ledgerDelta, set: out.ledgerSet });
    if (!applied.ok) {
      return {
        ok: false,
        actionId,
        title: action.title,
        visibility: action.visibility,
        code: applied.rejected[0]?.code ?? 'ACTION_LEDGER_REJECTED',
        reason: applied.rejected.map(r => r.message).join('；'),
      };
    }
    return {
      ok: true,
      actionId,
      title: action.title,
      visibility: action.visibility,
      immediate: action.immediate === true,
      nextLedger: applied.ledger,
      changes: applied.changes,
      emitEvents: Array.isArray(out.emitEvents) ? out.emitEvents : [...action.effects.emitEvents],
      advanceMinutes: Number.isFinite(Number(out.advanceMinutes)) ? Number(out.advanceMinutes) : action.effects.advanceMinutes,
      receipt: typeof out.receipt === 'string' && out.receipt.trim()
        ? out.receipt.trim()
        : renderReceiptTemplate(action.receiptTemplate, { work, action, changes: applied.changes, ledger: applied.ledger }),
    };
  }

  const applied = applyLedgerChanges(work, ledgerNow, {
    delta: action.effects.ledgerDelta,
    set: action.effects.ledgerSet,
  });
  if (!applied.ok) {
    const hideSecret = action.visibility !== 'world_only'
      && applied.rejected.some(r => work.ledger?.fields?.[r.key]?.visibility === 'world_only');
    return {
      ok: false,
      actionId,
      title: action.title,
      visibility: action.visibility,
      code: applied.rejected[0]?.code ?? 'ACTION_LEDGER_REJECTED',
      reason: hideSecret ? `暂不满足执行「${action.title}」的条件` : applied.rejected.map(r => r.message).join('；'),
    };
  }
  if (action.relievesClockId && !applied.changes.some(({ key, before, delta }) =>
    delta < 0 && work.ledger.fields[key].mode === 'hard' && applied.ledger[key] < before)) {
    return {
      ok: false, actionId, title: action.title, visibility: action.visibility,
      code: 'ACTION_COST_NOT_APPLIED', reason: `「${action.title}」未实际扣除材料`,
    };
  }
  return {
    ok: true,
    actionId,
    title: action.title,
    visibility: action.visibility,
    immediate: action.immediate === true,
    nextLedger: applied.ledger,
    changes: applied.changes,
    emitEvents: [...action.effects.emitEvents],
    advanceMinutes: action.effects.advanceMinutes,
    receipt: renderReceiptTemplate(action.receiptTemplate, { work, action, changes: applied.changes, ledger: applied.ledger }),
  };
}

/**
 * 列出当前所有作品动作的可用状态（供主持轻目录与 UI 屏幕按钮状态共用，0 模型）。
 */
export function listWorkActionStates(work, state, { customActionHandlers = null } = {}) {
  return (work?.actions ?? []).map(a => {
    const check = evaluateWorkAction(work, state, a.id, { customActionHandlers });
    return {
      id: a.id,
      title: a.title,
      description: a.description,
      keywords: a.keywords,
      immediate: a.immediate === true,
      canRun: check.ok,
      ...(check.ok ? {} : { disabledReason: check.reason }),
    };
  });
}

function resolveProjectionPath(path, ctx, library, state) {
  if (path.startsWith('events.') && path.endsWith('.title')) {
    const id = path.slice('events.'.length, -'.title'.length);
    const node = library?.index.entriesById.get(id);
    if (node?.family !== 'event_node' || node.initialVisibility.scope !== 'public' || !state?.completedEvents?.includes(id)
        || !canViewerReadEntry(node, state, { role: 'player' })) return undefined;
    // A once-only event cannot fire again, but its public record remains readable.
    return isEntryEligible({ ...node, once: false }, state).ok ? node.title : undefined;
  }
  if (path === 'time') return ctx.time;
  if (path === 'phase') return ctx.phase;
  if (path === 'cycle') return ctx.cycle;
  if (path === 'location.id') return ctx.location.id;
  if (path === 'location.name') return ctx.location.name;
  if (path === 'present.names') return ctx.present.map(p => p.name);
  if (path === 'present.ids') return ctx.present.map(p => p.id);
  if (path.startsWith('ledger.')) {
    const k = path.slice('ledger.'.length);
    return Object.prototype.hasOwnProperty.call(ctx.ledger, k) ? ctx.ledger[k] : undefined;
  }
  if (path.startsWith('ai.')) {
    const k = path.slice('ai.'.length);
    return Object.prototype.hasOwnProperty.call(ctx.aiState, k) ? ctx.aiState[k] : undefined;
  }
  if (path.startsWith('clocks.')) {
    const rest = path.slice('clocks.'.length).split('.');
    const clk = ctx.clocks.find(c => c.id === rest[0]);
    if (!clk) return undefined;
    if (!rest[1] || rest[1] === 'value' || rest[1] === 'current') return clk.current ?? clk.value;
    return clk[rest[1]];
  }
  if (path.startsWith('characters.')) {
    const rest = path.slice('characters.'.length).split('.');
    const ch = ctx.characters[rest[0]];
    if (!ch) return undefined;
    return rest[1] ? ch[rest[1]] : ch;
  }
  if (path.startsWith('uiState.')) {
    const k = path.slice('uiState.'.length);
    return Object.prototype.hasOwnProperty.call(ctx.uiState, k) ? ctx.uiState[k] : undefined;
  }
  return undefined;
}

/**
 * 0 模型视角安全屏幕投影（兼容 ST/AT 传统面板的 variableState 与 stat_data 双读法）：
 * 统一汇总硬账、AI 分析软状态、在场人物公开状态、可见时钟与玩家可见动态条目；
 * 严守底线：绝不投影 world_only 硬账、幕后暗流、离屏私密底档或未解锁剧透！
 */
export function projectWorkUiFrame(work, state, { branchId = 'main', turnNumber = state?.turn ?? 0, revision = state?.revision ?? 0, uiRevision = undefined, customActionHandlers = null } = {}) {
  const library = work?.library ?? null;
  const loc = library?.index?.locationsById?.get(state?.locationId);
  const location = { id: state?.locationId ?? null, name: loc?.name ?? state?.locationId ?? '' };
  const presentSet = new Set(state?.present ?? []);
  const present = (state?.present ?? []).map(id => {
    const ch = library?.index?.charactersById?.get(id) ?? state?.roamingActors?.[id];
    return { id, name: ch?.name ?? id };
  });

  // 严格过滤：只投影非 world_only 的玩家可见状态（同步区分 hard 与 ai，方便画板统一消费）
  const visibleLedger = {};
  const visibleHardLedger = {};
  const visibleAiState = {};
  const visibleLedgerMeta = [];
  const rawLedger = { ...(work?.initialLedger ?? {}), ...(state?.ledger ?? {}) };
  for (const [k, def] of Object.entries(work?.ledger?.fields ?? {})) {
    if (def.visibility === 'world_only') continue;
    visibleLedger[k] = rawLedger[k];
    if (def.mode === 'ai') visibleAiState[k] = rawLedger[k];
    else visibleHardLedger[k] = rawLedger[k];
    visibleLedgerMeta.push({
      id: k,
      label: def.label,
      mode: def.mode ?? 'hard',
      value: rawLedger[k],
      group: def.group ?? '基础状态',
      display: def.display ?? (def.type === 'number' ? (def.max !== undefined ? 'bar' : 'number') : def.type === 'json' ? 'list' : 'text'),
      ...(def.order !== undefined ? { order: def.order } : {}),
      ...(def.unit ? { unit: def.unit } : {}),
      ...(def.min !== undefined ? { min: def.min } : {}),
      ...(def.max !== undefined ? { max: def.max } : {}),
    });
  }

  // 只投影在场人物的公开状态与关系阶段（绝不投影未出场人物私密底档或离屏行踪）
  const visibleCharacters = {};
  for (const id of presentSet) {
    const fixed = library?.index?.charactersById?.get(id);
    if (fixed) {
      const rt = state?.actors?.[id];
      const rawAtt = rt?.attitudes?.player;
      visibleCharacters[id] = {
        id,
        name: fixed.name,
        present: true,
        condition: rt?.condition ?? '',
        attitudeStage: typeof rawAtt === 'string' ? rawAtt : (rawAtt?.stage ?? null),
      };
      continue;
    }
    const roam = state?.roamingActors?.[id];
    if (roam) {
      visibleCharacters[id] = {
        id,
        name: roam.name,
        present: true,
        condition: roam.runtime?.condition ?? '',
        attitudeStage: null,
      };
    }
  }

  // 只投影玩家/主笔可见时钟（严禁投影 world_only 暗流时钟）与玩家可见动态世界条目
  const visibleClocks = library ? resolveVisibleClocks(library, state, { role: 'narrator' }) : [];
  const visibleDynamicEntries = getActiveDynamicEntriesForViewer(state, { role: 'narrator' })
    .slice(-12)
    .map(d => ({ id: d.id, title: d.title, tags: d.tags, text: d.text, reliability: d.reliability }));
  const playerReflections = Array.isArray(state?.reflections?.player) ? [...state.reflections.player] : [];

  const actions = listWorkActionStates(work, state, { customActionHandlers })
    .filter(a => {
      const def = work?.actions?.find(x => x.id === a.id);
      return def?.visibility !== 'world_only';
    });

  const hasStoredUiState = Boolean(
    state && Object.prototype.hasOwnProperty.call(state, 'uiState')
      && state.uiState !== undefined && state.uiState !== null && typeof state.uiState === 'object',
  );
  const uiState = hasStoredUiState ? structuredClone(state.uiState) : createInitialUiState(work);
  const pendingUiReport = state?.pendingUiReport ? structuredClone(state.pendingUiReport) : null;

  const baseCtx = {
    time: state?.time ?? 0,
    phase: state?.phase ?? 'default',
    cycle: state?.cycle ?? 1,
    location,
    present,
    ledger: visibleLedger,
    aiState: visibleAiState,
    clocks: visibleClocks,
    characters: visibleCharacters,
    uiState,
  };

  // 构建兼容 ST / AT / MVU 面板的统一只读变量树（硬账 + AI 分析软状态 + 人物公开关系 + 动态条目 + UI 自治存档区一站式汇聚）
  const variables = {
    time: baseCtx.time,
    phase: baseCtx.phase,
    cycle: baseCtx.cycle,
    location: baseCtx.location.name,
    locationId: baseCtx.location.id,
    present: baseCtx.present.map(p => p.name),
    characters: visibleCharacters,
    dynamicEntries: visibleDynamicEntries,
    reflections: playerReflections,
    uiState,
    ...visibleLedger,
  };
  for (const [alias, sourcePath] of Object.entries(work?.ui?.projection ?? {})) {
    const resolved = resolveProjectionPath(sourcePath, baseCtx, library, state);
    if (resolved !== undefined) {
      variables[alias] = resolved;
    }
  }

  return {
    binding: {
      workId: work?.manifest?.id ?? library?.world?.id ?? 'unknown',
      openingId: work?.opening?.id ?? 'default',
      branchId,
      turnNumber,
      revision,
      ...(uiRevision !== undefined ? { uiRevision } : {}),
    },
    time: baseCtx.time,
    phase: baseCtx.phase,
    cycle: baseCtx.cycle,
    location,
    present,
    ledger: visibleLedger,
    hardLedger: visibleHardLedger,
    aiState: visibleAiState,
    ledgerMeta: visibleLedgerMeta,
    characters: visibleCharacters,
    clocks: visibleClocks,
    dynamicEntries: visibleDynamicEntries,
    reflections: playerReflections,
    uiState,
    ...(pendingUiReport ? { pendingUiReport } : {}),
    actions,
    templates: work?.ui?.templates ?? [],
    // 与 packages/cooperative-rp-runtime/work-ui-read-projection.mjs 完全对齐的双读面
    variableState: structuredClone(variables),
    stat_data: structuredClone(variables),
  };
}

const UNSAFE_TEMPLATE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function escapeLwHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function walkSafePath(root, parts) {
  let cur = root;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    if (UNSAFE_TEMPLATE_KEYS.has(part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

/**
 * 在视角安全的 lw:frame 上按点路径取值（供 window.LW.get / {{...}} / EJS 模板共用，绝不接触 world_only）。
 */
export function resolveLwFramePath(frame, rawPath, fallback = undefined) {
  if (!frame || typeof frame !== 'object') return fallback;
  const path = String(rawPath ?? '').trim();
  if (!path) return fallback;
  const parts = path.split('.');
  const [head, ...rest] = parts;
  let val;
  if (head === 'var' || head === 'vars' || head === 'ledger' || head === 'hard' || head === 'stat_data') {
    const root = head === 'hard'
      ? (frame.hardLedger ?? frame.ledger)
      : (head === 'ledger' ? frame.ledger : (frame.variableState ?? frame.ledger));
    val = rest.length ? walkSafePath(root, rest) : root;
  } else if (head === 'ai' || head === 'aiState') {
    val = rest.length ? walkSafePath(frame.aiState, rest) : frame.aiState;
  } else if (head === 'loc' || head === 'location') {
    val = rest.length ? walkSafePath(frame.location, rest) : frame.location?.name;
  } else if (head === 'char' || head === 'characters') {
    val = rest.length ? walkSafePath(frame.characters, rest) : frame.characters;
  } else if (head === 'clock' || head === 'clocks') {
    if (!rest.length) {
      val = frame.clocks;
    } else {
      const found = (Array.isArray(frame.clocks) ? frame.clocks : []).find(c => c?.id === rest[0]);
      if (found) {
        if (rest.length === 1 || (rest.length === 2 && (rest[1] === 'value' || rest[1] === 'current'))) {
          val = found.current ?? found.value;
        } else {
          val = walkSafePath(found, rest.slice(1));
        }
      }
    }
  } else if (head === 'ui' || head === 'uiState') {
    val = rest.length ? walkSafePath(frame.uiState, rest) : frame.uiState;
  } else if (frame.ledger && Object.prototype.hasOwnProperty.call(frame.ledger, head)) {
    val = walkSafePath(frame.ledger, parts);
  } else if (frame.variableState && Object.prototype.hasOwnProperty.call(frame.variableState, head)) {
    val = walkSafePath(frame.variableState, parts);
  } else {
    val = walkSafePath(frame, parts);
  }
  return val === undefined ? fallback : val;
}

/**
 * Node 侧零执行安全模板插值（仅支持纯声明式 {{ var.xxx }} / {{{ raw }}}，严禁在 Node 宿主侧执行任何作者脚本/EJS），
 * 仅消费视角安全的 lw:frame 投影数据，绝不泄漏 world_only；EJS 仅允许在浏览器隔离沙箱 iframe 内由 window.LW 渲染。
 */
export function renderLwPanelTemplate(rawHtml, frame = {}) {
  const safeFrame = frame && typeof frame === 'object' ? frame : {};
  let out = String(rawHtml ?? '');
  out = out.replace(/\{\{\{\s*([\w.$\-\u4e00-\u9fff]+)\s*\}\}\}/g, (_, path) => {
    const v = resolveLwFramePath(safeFrame, path, '');
    return v == null ? '' : String(v);
  });
  out = out.replace(/\{\{\s*([\w.$\-\u4e00-\u9fff]+)\s*\}\}/g, (_, path) => {
    const v = resolveLwFramePath(safeFrame, path, '');
    return v == null ? '' : escapeLwHtml(v);
  });
  return out;
}

/**
 * 零代码通用默认状态面板（当作品未提供自定义 ui.templates 且 ui.defaultPanel !== false 时自动启用）：
 * - 按 ledgerMeta 的 group + display（number/bar/badge/list/text，跳过 hidden）分组渲染；
 * - 严格只消费视角安全的 lw:frame（零 world_only 泄漏），支持深浅主题热切换。
 */
export function buildDefaultLwPanelTemplate(work) {
  const title = String(work?.manifest?.title || work?.library?.world?.title || '世界状态面板').replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
  return {
    id: 'lw-default-panel',
    title: `${work?.manifest?.title || '世界'} · 状态面板`,
    placement: 'side',
    order: 999,
    html: `<div class="lw-dp">
  <header class="lw-dp-head">
    <strong id="dp-title">${title}</strong>
    <span id="dp-loc" class="lw-dp-pill">当前地点</span>
  </header>
  <div id="dp-groups" class="lw-dp-groups"><div class="lw-dp-card"><span class="lw-dp-muted">等待同步当前回合状态…</span></div></div>
  <section id="dp-clocks-wrap" class="lw-dp-card" hidden>
    <h2>世界进度钟</h2>
    <div id="dp-clocks" class="lw-dp-list"></div>
  </section>
  <section id="dp-chars-wrap" class="lw-dp-card" hidden>
    <h2>在场人物</h2>
    <div id="dp-chars" class="lw-dp-list"></div>
  </section>
</div>`,
    css: `:root{--bg:#f3f6fa;--card:#ffffff;--text:#182438;--muted:#64748b;--line:rgba(24,36,56,0.10);--accent:#2b7de9;--fill:rgba(24,36,56,0.06);color-scheme:light}
:root[data-host-theme="dark"],:root[data-rph-theme-mode="dark"]{--bg:#0d131d;--card:#151e2e;--text:#e6edf8;--muted:#94a3b8;--line:rgba(148,184,224,0.16);--accent:#38bdf8;--fill:rgba(255,255,255,0.08);color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;padding:0;min-height:100%;background:var(--bg);color:var(--text);font:13.5px/1.55 "PingFang SC","Microsoft YaHei UI",system-ui,sans-serif}
.lw-dp{padding:12px;display:flex;flex-direction:column;gap:10px}
.lw-dp-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-radius:12px;background:var(--card);border:1px solid var(--line)}
.lw-dp-pill{font-size:11.5px;padding:2px 9px;border-radius:999px;background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--accent);font-weight:600}
.lw-dp-groups{display:flex;flex-direction:column;gap:10px}
.lw-dp-card{padding:11px 12px;border-radius:12px;background:var(--card);border:1px solid var(--line);display:flex;flex-direction:column;gap:8px}
.lw-dp-card h2{margin:0;font-size:12px;color:var(--muted);font-weight:600;letter-spacing:.03em}
.lw-dp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.lw-dp-item{padding:7px 9px;border-radius:8px;background:var(--fill);display:flex;flex-direction:column;gap:4px}
.lw-dp-item.is-wide{grid-column:span 2}
.lw-dp-row{display:flex;justify-content:space-between;align-items:center;gap:8px}
.lw-dp-bar{height:6px;border-radius:999px;background:var(--line);overflow:hidden}
.lw-dp-bar>i{display:block;height:100%;background:var(--accent);border-radius:999px}
.lw-dp-list{display:flex;flex-direction:column;gap:6px}
.lw-dp-muted{color:var(--muted);font-size:12px}`,
    script: `(function(){
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];});}
  function renderFrame(frame){
    if(!frame||typeof frame!=='object')return;
    var loc=document.getElementById('dp-loc');
    if(loc)loc.textContent=(frame.location&&frame.location.name)||'当前现场';
    var meta=Array.isArray(frame.ledgerMeta)?frame.ledgerMeta.filter(function(m){return m.display!=='hidden';}):[];
    var groups={};
    meta.forEach(function(m){var g=m.group||'基础状态';if(!groups[g])groups[g]=[];groups[g].push(m);});
    var groupsEl=document.getElementById('dp-groups');
    if(groupsEl){
      var gKeys=Object.keys(groups);
      groupsEl.innerHTML=gKeys.length?gKeys.map(function(g){
        var cards=groups[g].map(function(m){
          var val=m.value;
          var unit=m.unit?(' '+m.unit):'';
          if(m.display==='bar'&&typeof val==='number'&&typeof m.max==='number'&&m.max>0){
            var pct=Math.max(0,Math.min(100,Math.round((val/(m.max))*100)));
            return '<div class="lw-dp-item is-wide"><div class="lw-dp-row"><span>'+esc(m.label)+'</span><strong>'+esc(val)+' / '+esc(m.max)+esc(unit)+'</strong></div><div class="lw-dp-bar"><i style="width:'+pct+'%"></i></div></div>';
          }
          if(m.display==='list'&&Array.isArray(val)){
            return '<div class="lw-dp-item is-wide"><span class="lw-dp-muted">'+esc(m.label)+'</span><div>'+(val.length?val.map(function(x){return '<span class="lw-dp-pill" style="margin:2px 4px 2px 0;display:inline-block">'+esc(typeof x==='object'?JSON.stringify(x):x)+'</span>';}).join(''):'<span class="lw-dp-muted">空</span>')+'</div></div>';
          }
          if(m.display==='text'||typeof val==='string'&&val.length>14){
            return '<div class="lw-dp-item is-wide"><span class="lw-dp-muted">'+esc(m.label)+'</span><div>'+esc(val||'—')+'</div></div>';
          }
          return '<div class="lw-dp-item"><div class="lw-dp-row"><span class="lw-dp-muted">'+esc(m.label)+'</span><strong>'+esc(val==null?'—':val)+esc(unit)+'</strong></div></div>';
        }).join('');
        return '<section class="lw-dp-card"><h2>'+esc(g)+'</h2><div class="lw-dp-grid">'+cards+'</div></section>';
      }).join(''):'<div class="lw-dp-card"><span class="lw-dp-muted">暂无公开状态字段</span></div>';
    }
    var clocks=Array.isArray(frame.clocks)?frame.clocks:[];
    var clkWrap=document.getElementById('dp-clocks-wrap');
    var clkEl=document.getElementById('dp-clocks');
    if(clkWrap&&clkEl){
      clkWrap.hidden=!clocks.length;
      clkEl.innerHTML=clocks.map(function(c){var cur=c.current!=null?c.current:(c.value!=null?c.value:0);return '<div class="lw-dp-row"><span>'+esc(c.title||c.id)+'</span><strong>'+esc(cur+' / '+(c.segments||4))+'</strong></div>';}).join('');
    }
    var chars=Object.values(frame.characters||{});
    var chWrap=document.getElementById('dp-chars-wrap');
    var chEl=document.getElementById('dp-chars');
    if(chWrap&&chEl){
      chWrap.hidden=!chars.length;
      chEl.innerHTML=chars.map(function(c){return '<div class="lw-dp-row"><span>'+esc(c.name||c.id)+'</span><span class="lw-dp-muted">'+esc(c.attitudeStage||c.condition||'在场')+'</span></div>';}).join('');
    }
  }
  window.addEventListener('message',function(ev){
    var d=ev&&ev.data;
    if(!d||typeof d!=='object')return;
    if(d.type==='lw:frame')renderFrame(d.frame||(d.payload&&d.payload.frame));
    if(d.type==='rph:theme-mode'){
      var m=d.themeMode==='dark'?'dark':'light';
      document.documentElement.setAttribute('data-host-theme',m);
      document.documentElement.style.colorScheme=m;
    }
  });
  try{parent.postMessage({type:'lw:ready'},'*');}catch(e){}
})();`,
  };
}

// Living-World v3：4 抽屉设定库与 5 类标准原语加载、规范化与校验。
// 纯数据校验与编译层，不修改原输入对象，不依赖外部库。

export const SETTING_LIBRARY_FORMAT = 'lw-setting-library/v1';

export const VALID_FAMILIES = Object.freeze(['rules', 'fact', 'event_node']);
export const VALID_MODES = Object.freeze(['constant', 'smart', 'conditional']);
export const VALID_TARGET_ROLES = Object.freeze(['host', 'arbiter', 'actor', 'narrator', 'all']);
export const VALID_VISIBILITY_SCOPES = Object.freeze(['world_only', 'public', 'player_only', 'actors']);
export const VALID_DISCOVERABLE_BY = Object.freeze(['observe', 'ask', 'told', 'lookup', 'experience', 'locked']);
export const VALID_RELIABILITIES = Object.freeze(['verified', 'rumor', 'impression']);
export const VALID_DOSSIER_DIMENSIONS = Object.freeze(['ID', 'A', 'B', 'C', 'D', 'E', 'F', 'H', 'K', 'R', 'V', 'CUSTOM']);
export const VALID_DOSSIER_STATUSES = Object.freeze(['established', 'absent', 'pending']);
export const VALID_DOSSIER_TAGS = Object.freeze(['[基线]', '[初始]']);
export const VALID_DOSSIER_USES = Object.freeze(['subject', 'world']);
export const VALID_DOSSIER_LAYERS = Object.freeze(['surface', 'private', 'secret']);
export const VALID_STAGE_KINDS = Object.freeze(['milestone', 'state']);

function fail(code, message) {
  return Object.assign(new Error(message), { code });
}

function assertNonEmptyString(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw fail('SETTING_LIBRARY_INVALID', `${field} 必须是非空字符串`);
  }
  return value.trim();
}

// 长局可选条件：不声明时沿用原有无门禁行为，声明后按当前事件与硬账判断。
export function normalizeStateRequirements(raw, field = 'requires') {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw fail('SETTING_LIBRARY_INVALID', `${field} 必须是对象`);
  const ledgerMin = {};
  for (const [key, value] of Object.entries(raw.ledgerMin ?? {})) {
    if (!Number.isFinite(value)) throw fail('SETTING_LIBRARY_INVALID', `${field}.ledgerMin.${key} 必须是有限数字`);
    ledgerMin[key] = value;
  }
  return { eventsAll: asStringArray(raw.eventsAll, `${field}.eventsAll`), eventsNone: asStringArray(raw.eventsNone, `${field}.eventsNone`), ledgerMin };
}

export function meetsStateRequirements(state, requires) {
  if (!requires) return true;
  const events = new Set(state?.completedEvents ?? []);
  return (requires.eventsAll ?? []).every(id => events.has(id))
    && (requires.eventsNone ?? []).every(id => !events.has(id))
    && Object.entries(requires.ledgerMin ?? {}).every(([key, min]) => Number(state?.ledger?.[key]) >= min);
}

// 单份编译索引，搜索只评分命中的文档，不再线性扫百万字原文。
const searchIndexes = new WeakMap();

export function searchIndexFor(entries) {
  return searchIndexes.get(entries) ?? buildSettingSearchIndex(entries);
}

export function buildSettingSearchIndex(entries) {
  const postings = new Map();
  entries.forEach((entry, index) => {
    const text = `${entry.id} ${entry.title} ${entry.tags.join(' ')} ${entry.agentHint ?? ''} ${entry.text}`.toLowerCase();
    const tokens = new Set(text.match(/[\p{L}\p{N}_-]+/gu) ?? []);
    for (let i = 0; i < text.length; i++) {
      tokens.add(text[i]);
      if (i + 1 < text.length) tokens.add(text.slice(i, i + 2));
    }
    for (const token of tokens) {
      let ids = postings.get(token);
      if (!ids) postings.set(token, ids = []);
      ids.push(index);
    }
  });
  const result = { postings };
  searchIndexes.set(entries, result);
  return result;
}

function asStringArray(value, field, { allowEmpty = true } = {}) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw fail('SETTING_LIBRARY_INVALID', `${field} 必须是字符串数组`);
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) {
      throw fail('SETTING_LIBRARY_INVALID', `${field} 包含空或非字符串项`);
    }
    if (!out.includes(item.trim())) out.push(item.trim());
  }
  if (!allowEmpty && out.length === 0) throw fail('SETTING_LIBRARY_INVALID', `${field} 不能为空`);
  return out;
}

function normalizeVisibility(raw, field, knownActorIds) {
  if (raw === undefined || raw === null) return { scope: 'public', actorIds: [] };
  if (typeof raw === 'string') {
    if (!VALID_VISIBILITY_SCOPES.includes(raw)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.scope 非法：${raw}`);
    }
    if (raw === 'actors') throw fail('SETTING_LIBRARY_INVALID', `${field} 为 actors 时必须指定 actorIds`);
    return { scope: raw, actorIds: [] };
  }
  if (typeof raw !== 'object') throw fail('SETTING_LIBRARY_INVALID', `${field} 必须是对象或字符串`);
  const scope = raw.scope ?? 'public';
  if (!VALID_VISIBILITY_SCOPES.includes(scope)) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.scope 非法：${scope}`);
  }
  const actorIds = asStringArray(raw.actorIds, `${field}.actorIds`);
  const excludeActorIds = asStringArray(raw.excludeActorIds, `${field}.excludeActorIds`);
  if (scope === 'actors' && actorIds.length === 0) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.actorIds 不能为空`);
  }
  for (const id of actorIds) {
    if (knownActorIds.size > 0 && !knownActorIds.has(id)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.actorIds 引用了未知人物：${id}`);
    }
  }
  for (const id of excludeActorIds) {
    if (id !== 'player' && knownActorIds.size > 0 && !knownActorIds.has(id)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.excludeActorIds 引用了未知人物：${id}`);
    }
  }
  return { scope, actorIds, ...(excludeActorIds.length ? { excludeActorIds } : {}) };
}

function normalizeEntry(raw, defaultFamily, field, knownActorIds) {
  if (!raw || typeof raw !== 'object') throw fail('SETTING_LIBRARY_INVALID', `${field} 必须是对象`);
  const id = assertNonEmptyString(raw.id, `${field}.id`);
  const title = assertNonEmptyString(raw.title, `${field}.title`);
  const family = raw.family ?? defaultFamily;
  if (!VALID_FAMILIES.includes(family)) throw fail('SETTING_LIBRARY_INVALID', `${field}.family 非法：${family}`);
  const text = assertNonEmptyString(raw.text, `${field}.text`);

  const mode = raw.mode ?? (family === 'event_node' ? 'conditional' : 'smart');
  if (!VALID_MODES.includes(mode)) throw fail('SETTING_LIBRARY_INVALID', `${field}.mode 非法：${mode}`);

  if (raw.onOpeningDeparture !== undefined && (typeof raw.onOpeningDeparture !== 'boolean'
      || raw.onOpeningDeparture && (family !== 'event_node' || !raw.once || !raw.effects?.setPhase?.trim?.()
        || raw.effects.ledgerDelta || raw.effects.ledgerSet || raw.effects.clockDeltas))) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.onOpeningDeparture 仅用于一次性阶段切换事件`);
  }
  const defaultRoles = family === 'rules' ? ['arbiter'] : ['all'];
  const targetRoles = raw.targetRoles ? asStringArray(raw.targetRoles, `${field}.targetRoles`, { allowEmpty: false }) : defaultRoles;
  for (const role of targetRoles) {
    if (!VALID_TARGET_ROLES.includes(role)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.targetRoles 包含非法岗位：${role}`);
    }
  }

  const priority = raw.priority === undefined ? 50 : Number(raw.priority);
  if (!Number.isFinite(priority)) throw fail('SETTING_LIBRARY_INVALID', `${field}.priority 必须是有限数字`);

  const triggersRaw = raw.triggers && typeof raw.triggers === 'object' ? raw.triggers : {};
  const triggers = {
    phases: asStringArray(triggersRaw.phases, `${field}.triggers.phases`),
    locations: asStringArray(triggersRaw.locations, `${field}.triggers.locations`),
    actors: asStringArray(triggersRaw.actors, `${field}.triggers.actors`),
    keywords: asStringArray(triggersRaw.keywords, `${field}.triggers.keywords`),
  };

  const discoverableBy = raw.discoverableBy === undefined
    ? ['observe', 'ask', 'told', 'lookup', 'experience']
    : asStringArray(raw.discoverableBy, `${field}.discoverableBy`);
  for (const via of discoverableBy) {
    if (!VALID_DISCOVERABLE_BY.includes(via)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.discoverableBy 包含非法途径：${via}`);
    }
  }

  const shareRaw = raw.shareable && typeof raw.shareable === 'object' ? raw.shareable : {};
  const shareReliability = shareRaw.asReliability ?? 'rumor';
  if (!VALID_RELIABILITIES.includes(shareReliability)) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.shareable.asReliability 非法：${shareReliability}`);
  }

  const twRaw = raw.timeWindow && typeof raw.timeWindow === 'object' ? raw.timeWindow : null;
  const timeWindow = twRaw ? {
    fromMinute: twRaw.fromMinute === undefined || twRaw.fromMinute === null ? null : Number(twRaw.fromMinute),
    toMinute: twRaw.toMinute === undefined || twRaw.toMinute === null ? null : Number(twRaw.toMinute),
  } : null;
  if (timeWindow) {
    if (timeWindow.fromMinute !== null && !Number.isFinite(timeWindow.fromMinute)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.timeWindow.fromMinute 非法`);
    }
    if (timeWindow.toMinute !== null && !Number.isFinite(timeWindow.toMinute)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.timeWindow.toMinute 非法`);
    }
    if (timeWindow.fromMinute !== null && timeWindow.toMinute !== null && timeWindow.fromMinute > timeWindow.toMinute) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.timeWindow 起止颠倒`);
    }
  }

  const cooldownTurns = raw.cooldownTurns === undefined ? 0 : Number(raw.cooldownTurns);
  const cooldownMinutes = raw.cooldownMinutes === undefined ? 0 : Number(raw.cooldownMinutes);
  if (!Number.isInteger(cooldownTurns) || cooldownTurns < 0) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.cooldownTurns 必须是非负整数`);
  }
  if (!Number.isFinite(cooldownMinutes) || cooldownMinutes < 0) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.cooldownMinutes 必须是非负数`);
  }

  const excludeRoles = asStringArray(raw.excludeRoles, `${field}.excludeRoles`);
  for (const role of excludeRoles) {
    if (!['host', 'arbiter', 'actor', 'narrator'].includes(role)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.excludeRoles 包含非法岗位：${role}`);
    }
  }
  const agentHint = typeof raw.agentHint === 'string' && raw.agentHint.trim() ? raw.agentHint.trim().slice(0, 400) : '';
  const relatedActors = asStringArray(raw.relatedActors, `${field}.relatedActors`);
  const relatedLocations = asStringArray(raw.relatedLocations, `${field}.relatedLocations`);

  return {
    id,
    title,
    family,
    tags: asStringArray(raw.tags, `${field}.tags`),
    text,
    mode,
    when: typeof raw.when === 'string' ? raw.when.trim() : '',
    ...(agentHint ? { agentHint } : {}),
    targetRoles,
    ...(excludeRoles.length ? { excludeRoles } : {}),
    priority,
    triggers,
    links: asStringArray(raw.links, `${field}.links`),
    ...(relatedActors.length ? { relatedActors } : {}),
    ...(relatedLocations.length ? { relatedLocations } : {}),
    exclusiveGroup: typeof raw.exclusiveGroup === 'string' && raw.exclusiveGroup.trim() ? raw.exclusiveGroup.trim() : null,
    requires: asStringArray(raw.requires, `${field}.requires`),
    blocks: asStringArray(raw.blocks, `${field}.blocks`),
    ...(raw.onOpeningDeparture ? { onOpeningDeparture: true } : {}),
    once: Boolean(raw.once),
    cooldownTurns,
    cooldownMinutes,
    phase: typeof raw.phase === 'string' && raw.phase.trim() ? raw.phase.trim() : null,
    timeWindow,
    initialVisibility: normalizeVisibility(raw.initialVisibility, `${field}.initialVisibility`, knownActorIds),
    discoverableBy,
    shareable: {
      allowed: shareRaw.allowed !== false,
      asReliability: shareReliability,
    },
    // 可选事件节点前置账本/时钟条件与硬后果（v1.2 通用事件池原语）
    ...(raw.requiresLedger && typeof raw.requiresLedger === 'object' && !Array.isArray(raw.requiresLedger)
      ? { requiresLedger: structuredClone(raw.requiresLedger) } : {}),
    ...(raw.requiresClocks && typeof raw.requiresClocks === 'object' && !Array.isArray(raw.requiresClocks)
      ? { requiresClocks: structuredClone(raw.requiresClocks) } : {}),
    // 可选事件节点效果（如切换世界 phase、标记已发生事件、推时钟、改账本）
    effects: raw.effects && typeof raw.effects === 'object' ? {
      setPhase: typeof raw.effects.setPhase === 'string' && raw.effects.setPhase.trim() ? raw.effects.setPhase.trim() : null,
      emitEventId: typeof raw.effects.emitEventId === 'string' && raw.effects.emitEventId.trim() ? raw.effects.emitEventId.trim() : null,
      ...(raw.effects.clockDeltas && typeof raw.effects.clockDeltas === 'object' && !Array.isArray(raw.effects.clockDeltas)
        ? { clockDeltas: structuredClone(raw.effects.clockDeltas) } : {}),
      ...(raw.effects.ledgerDelta && typeof raw.effects.ledgerDelta === 'object' && !Array.isArray(raw.effects.ledgerDelta)
        ? { ledgerDelta: structuredClone(raw.effects.ledgerDelta) } : {}),
      ...(raw.effects.ledgerSet && typeof raw.effects.ledgerSet === 'object' && !Array.isArray(raw.effects.ledgerSet)
        ? { ledgerSet: structuredClone(raw.effects.ledgerSet) } : {}),
    } : null,
    // v1.1 可选防剧透表象与传闻降级兜底
    ...(typeof raw.observableClue === 'string' && raw.observableClue.trim() ? { observableClue: raw.observableClue.trim() } : {}),
    ...(typeof raw.rumorFallback === 'string' && raw.rumorFallback.trim() ? { rumorFallback: raw.rumorFallback.trim() } : {}),
  };
}

export function normalizeDossierEntry(raw, field) {
  if (!raw || typeof raw !== 'object') throw fail('SETTING_LIBRARY_INVALID', `${field} 必须是对象`);
  const dimension = assertNonEmptyString(raw.dimension, `${field}.dimension`);
  if (!VALID_DOSSIER_DIMENSIONS.includes(dimension)) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.dimension 非法：${dimension}`);
  }
  const slotId = assertNonEmptyString(raw.slotId, `${field}.slotId`);
  const status = raw.status ?? 'established';
  if (!VALID_DOSSIER_STATUSES.includes(status)) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.status 非法：${status}`);
  }
  const tag = raw.tag ?? '[初始]';
  if (!VALID_DOSSIER_TAGS.includes(tag)) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.tag 非法：${tag}`);
  }
  const use = raw.use ?? 'subject';
  if (!VALID_DOSSIER_USES.includes(use)) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.use 非法：${use}`);
  }
  const scope = assertNonEmptyString(raw.scope, `${field}.scope`);
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  if (status === 'pending' && text !== '') {
    throw fail('SETTING_LIBRARY_INVALID', `${field} 为 pending 留白时 text 必须为空`);
  }
  if (status !== 'pending' && !text) {
    throw fail('SETTING_LIBRARY_INVALID', `${field} 为 ${status} 时 text 不能为空`);
  }
  const layer = raw.layer === undefined || raw.layer === null ? null : assertNonEmptyString(raw.layer, `${field}.layer`);
  if (layer !== null && !VALID_DOSSIER_LAYERS.includes(layer)) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.layer 非法：${layer}`);
  }
  const category = typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim() : null;
  const revealMinStage = typeof raw.revealMinStage === 'string' && raw.revealMinStage.trim() ? raw.revealMinStage.trim() : null;
  return {
    dimension,
    ...(category !== null ? { category } : {}),
    slotId,
    status,
    tag,
    scope,
    text,
    use,
    tags: asStringArray(raw.tags, `${field}.tags`),
    relatedActorId: typeof raw.relatedActorId === 'string' && raw.relatedActorId.trim() ? raw.relatedActorId.trim() : null,
    ...(layer !== null ? { layer } : {}),
    ...(revealMinStage !== null ? { revealMinStage } : {}),
  };
}

function normalizeScheduleGoal(item, field, knownLocationIds) {
  const goal = item.goal;
  if (!goal || typeof goal !== 'object' || Array.isArray(goal)
    || Object.keys(goal).some(key => key !== 'action' && key !== 'clockId')) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.goal 只能声明 action 和 clockId`);
  }
  const minute = item.atMinute ?? item.at;
  if (item.repeatDaily !== true || !Number.isInteger(minute) || minute < 0 || minute >= 1440) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.goal 须安排在每日重复日程，atMinute 为 0–1439 的整数`);
  }
  if (typeof item.locationId !== 'string' || !knownLocationIds.has(item.locationId.trim())) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.goal 须指定有效的 locationId`);
  }
  const action = assertNonEmptyString(goal.action, `${field}.goal.action`);
  if ([...action].length > 180) throw fail('SETTING_LIBRARY_INVALID', `${field}.goal.action 不得超过 180 字`);
  return { action, clockId: assertNonEmptyString(goal.clockId, `${field}.goal.clockId`) };
}

function checkGoalSchedule(schedule, field) {
  const ids = new Set();
  const dailyMinutes = new Set();
  const onceMinutes = new Set();
  for (const slot of schedule) {
    if (ids.has(slot.id) || (!slot.repeatDaily && /@d\d+$/u.test(slot.id))) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.schedule 日程 ID 重复或与每日完成键冲突：${slot.id}`);
    }
    ids.add(slot.id);
    const minutes = slot.repeatDaily ? dailyMinutes : onceMinutes;
    if (minutes.has(slot.atMinute)) throw fail('SETTING_LIBRARY_INVALID', `${field}.schedule 同一时刻有多项日程：${slot.atMinute}`);
    minutes.add(slot.atMinute);
  }
  for (const minute of onceMinutes) {
    if (dailyMinutes.has(minute % 1440)) throw fail('SETTING_LIBRARY_INVALID', `${field}.schedule 一次性日程与每日排班时间冲突：${minute}`);
  }
}

function normalizeCharacter(raw, field, knownLocationIds) {
  if (!raw || typeof raw !== 'object') throw fail('SETTING_LIBRARY_INVALID', `${field} 必须是对象`);
  const id = assertNonEmptyString(raw.id, `${field}.id`);
  const name = assertNonEmptyString(raw.name, `${field}.name`);
  const coreRaw = raw.core && typeof raw.core === 'object' ? raw.core : {};
  const initialLocationId = typeof coreRaw.initialLocationId === 'string' && coreRaw.initialLocationId.trim()
    ? coreRaw.initialLocationId.trim()
    : null;
  if (initialLocationId && knownLocationIds.size > 0 && !knownLocationIds.has(initialLocationId)) {
    throw fail('SETTING_LIBRARY_INVALID', `${field}.core.initialLocationId 引用了未知地点：${initialLocationId}`);
  }
  const rawHardNo = coreRaw.hardNo === undefined || coreRaw.hardNo === null
    ? []
    : (typeof coreRaw.hardNo === 'string' ? [coreRaw.hardNo.trim()].filter(Boolean) : asStringArray(coreRaw.hardNo, `${field}.core.hardNo`));
  const baseBoundaryF = typeof coreRaw.boundaryF === 'string' ? coreRaw.boundaryF.trim() : '';
  const mergedBoundaryParts = [baseBoundaryF, ...rawHardNo.filter(item => !baseBoundaryF.includes(item))].filter(Boolean);
  const core = {
    identity: assertNonEmptyString(coreRaw.identity ?? raw.profile ?? '', `${field}.core.identity`),
    anchorA: typeof coreRaw.anchorA === 'string' ? coreRaw.anchorA.trim() : '',
    desireFearB: typeof coreRaw.desireFearB === 'string' ? coreRaw.desireFearB.trim() : '',
    boundaryF: mergedBoundaryParts.join('；'),
    voiceV: typeof coreRaw.voiceV === 'string' ? coreRaw.voiceV.trim() : '',
    initialLocationId,
    initialCondition: typeof coreRaw.initialCondition === 'string' ? coreRaw.initialCondition.trim() : '',
    ...(typeof coreRaw.dailyLoop === 'string' && coreRaw.dailyLoop.trim() ? { dailyLoop: coreRaw.dailyLoop.trim() } : {}),
    ...(typeof coreRaw.secretAgenda === 'string' && coreRaw.secretAgenda.trim() ? { secretAgenda: coreRaw.secretAgenda.trim() } : {}),
    ...(typeof coreRaw.voiceTic === 'string' && coreRaw.voiceTic.trim() ? { voiceTic: coreRaw.voiceTic.trim() } : {}),
    ...(typeof coreRaw.factionId === 'string' && coreRaw.factionId.trim() ? { factionId: coreRaw.factionId.trim() } : {}),
    ...(typeof coreRaw.worldviewLens === 'string' && coreRaw.worldviewLens.trim() ? { worldviewLens: coreRaw.worldviewLens.trim() } : {}),
  };

  const tensionsRaw = raw.tensions && typeof raw.tensions === 'object' && !Array.isArray(raw.tensions) ? raw.tensions : {};
  const tensions = {};
  for (const [targetKey, desc] of Object.entries(tensionsRaw)) {
    const cleanTarget = String(targetKey ?? '').trim();
    const cleanDesc = typeof desc === 'string' ? desc.trim() : '';
    if (cleanTarget && cleanDesc) tensions[cleanTarget] = cleanDesc;
  }

  const stagesRaw = Array.isArray(raw.stages) ? raw.stages : [];
  const seenStageIds = new Set();
  const stages = stagesRaw.map((st, idx) => {
    if (!st || typeof st !== 'object' || Array.isArray(st)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.stages[${idx}] 必须是对象`);
    }
    const sid = assertNonEmptyString(st.id, `${field}.stages[${idx}].id`);
    if (seenStageIds.has(sid)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.stages 存在重复阶段 ID：${sid}`);
    }
    seenStageIds.add(sid);
    const kind = st.kind ?? 'milestone';
    if (!VALID_STAGE_KINDS.includes(kind)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.stages[${idx}].kind 非法：${kind}`);
    }
    const label = typeof st.label === 'string' && st.label.trim() ? st.label.trim() : sid;
    const order = kind === 'milestone' ? Number(st.order ?? idx) : undefined;
    if (kind === 'milestone' && (!Number.isFinite(order) || !Number.isInteger(order))) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.stages[${idx}].order 须为整数`);
    }
    const priority = kind === 'state' ? Number(st.priority ?? 50) : undefined;
    if (kind === 'state' && !Number.isFinite(priority)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.stages[${idx}].priority 须为有限数字`);
    }
    const ovRaw = (st.overrides && typeof st.overrides === 'object' && !Array.isArray(st.overrides))
      ? st.overrides
      : (st.coreOverrides && typeof st.coreOverrides === 'object' && !Array.isArray(st.coreOverrides) ? st.coreOverrides : {});
    const overrides = {};
    for (const k of ['identity', 'anchorA', 'desireFearB', 'boundaryF', 'voiceV', 'voiceTic', 'dailyLoop', 'secretAgenda', 'initialCondition', 'factionId', 'worldviewLens']) {
      if (typeof ovRaw[k] === 'string' && ovRaw[k].trim()) overrides[k] = ovRaw[k].trim();
    }
    if (Array.isArray(ovRaw.goals)) overrides.goals = asStringArray(ovRaw.goals, `${field}.stages[${idx}].overrides.goals`);
    if (ovRaw.tensions && typeof ovRaw.tensions === 'object' && !Array.isArray(ovRaw.tensions)) {
      const ovTensions = {};
      for (const [tk, tv] of Object.entries(ovRaw.tensions)) {
        if (String(tk).trim() && typeof tv === 'string' && tv.trim()) ovTensions[String(tk).trim()] = tv.trim();
      }
      if (Object.keys(ovTensions).length) overrides.tensions = ovTensions;
    }
    return {
      id: sid,
      kind,
      label,
      ...(kind === 'milestone' ? { order, ...(st.initial ? { initial: true } : {}), ...(typeof st.archivedSummary === 'string' && st.archivedSummary.trim() ? { archivedSummary: st.archivedSummary.trim() } : {}) } : { priority }),
      aliasesAdd: asStringArray(st.aliasesAdd, `${field}.stages[${idx}].aliasesAdd`),
      overrides,
      ...(st.activateOn !== undefined ? { activateOn: normalizeStateRequirements(st.activateOn, `${field}.stages[${idx}].activateOn`) } : {}),
    };
  });

  const dossierRaw = Array.isArray(raw.dossier) ? raw.dossier : [];
  const seenSlots = new Set();
  const dossier = dossierRaw.map((item, idx) => {
    const normalized = normalizeDossierEntry(item, `${field}.dossier[${idx}]`);
    const slotKey = `${normalized.dimension}:${normalized.slotId}`;
    if (seenSlots.has(slotKey)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.dossier 存在重复槽位：${slotKey}`);
    }
    seenSlots.add(slotKey);
    return normalized;
  });

  const scheduleRaw = Array.isArray(raw.schedule) ? raw.schedule : [];
  const schedule = scheduleRaw.map((item, idx) => {
    if (!item || typeof item !== 'object') throw fail('SETTING_LIBRARY_INVALID', `${field}.schedule[${idx}] 必须是对象`);
    const sid = assertNonEmptyString(item.id, `${field}.schedule[${idx}].id`);
    const atMinute = Number(item.atMinute ?? item.at ?? 0);
    if (!Number.isFinite(atMinute) || atMinute < 0) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.schedule[${idx}].atMinute 非法`);
    }
    const intent = assertNonEmptyString(item.intent, `${field}.schedule[${idx}].intent`);
    const targetLocationId = typeof item.locationId === 'string' && item.locationId.trim() ? item.locationId.trim() : null;
    return { id: sid, atMinute, intent, locationId: targetLocationId, ...(item.repeatDaily ? { repeatDaily: true } : {}),
      ...(item.goal !== undefined ? { goal: normalizeScheduleGoal(item, `${field}.schedule[${idx}]`, knownLocationIds) } : {}) };
  });
  if (schedule.some(slot => slot.goal)) checkGoalSchedule(schedule, field);

  const growthRaw = raw.growth && typeof raw.growth === 'object' ? raw.growth : {};
  const attitudeTracks = (Array.isArray(growthRaw.attitudeTracks) ? growthRaw.attitudeTracks : []).map((t, idx) => {
    const targetId = assertNonEmptyString(t.targetId, `${field}.growth.attitudeTracks[${idx}].targetId`);
    const stages = asStringArray(t.stages, `${field}.growth.attitudeTracks[${idx}].stages`, { allowEmpty: false });
    const initialStage = assertNonEmptyString(t.initialStage ?? stages[0], `${field}.growth.attitudeTracks[${idx}].initialStage`);
    if (!stages.includes(initialStage)) {
      throw fail('SETTING_LIBRARY_INVALID', `${field}.growth.attitudeTracks[${idx}].initialStage 不在 stages 中`);
    }
    if (t.slowBurn !== undefined && typeof t.slowBurn !== 'boolean')
      throw fail('SETTING_LIBRARY_INVALID', `${field}.growth.attitudeTracks[${idx}].slowBurn 必须为布尔值`);
    for (const key of ['trustThreshold', 'minTrust']) {
      if (t[key] !== undefined && (!Number.isSafeInteger(t[key]) || t[key] < 0))
        throw fail('SETTING_LIBRARY_INVALID', `${field}.growth.attitudeTracks[${idx}].${key} 必须为非负整数`);
    }
    if (t.trustThreshold !== undefined && t.minTrust !== undefined && t.trustThreshold !== t.minTrust)
      throw fail('SETTING_LIBRARY_INVALID', `${field}.growth.attitudeTracks[${idx}] 信任门槛声明冲突`);
    return {
      targetId,
      initialStage,
      stages,
      rule: typeof t.rule === 'string' ? t.rule.trim() : '',
      ...(t.trustThreshold === undefined ? {} : { trustThreshold: t.trustThreshold }),
      ...(t.minTrust === undefined ? {} : { minTrust: t.minTrust }),
      ...(t.slowBurn === undefined ? {} : { slowBurn: t.slowBurn }),
    };
  });
  const potentialArcs = (Array.isArray(growthRaw.potentialArcs) ? growthRaw.potentialArcs : []).map((a, idx) => ({
    id: assertNonEmptyString(a.id, `${field}.growth.potentialArcs[${idx}].id`),
    trigger: assertNonEmptyString(a.trigger, `${field}.growth.potentialArcs[${idx}].trigger`),
    direction: assertNonEmptyString(a.direction, `${field}.growth.potentialArcs[${idx}].direction`),
  }));

  const mergedHardLimits = [...new Set([...asStringArray(growthRaw.hardLimits, `${field}.growth.hardLimits`), ...rawHardNo])];
  return {
    id,
    name,
    aliases: asStringArray(raw.aliases, `${field}.aliases`),
    core,
    ...(Object.keys(tensions).length ? { tensions } : {}),
    ...(stages.length ? { stages } : {}),
    goals: asStringArray(raw.goals, `${field}.goals`),
    schedule,
    dossier,
    growth: {
      attitudeTracks,
      potentialArcs,
      learnableScope: asStringArray(growthRaw.learnableScope, `${field}.growth.learnableScope`),
      hardLimits: mergedHardLimits,
    },
    ...(raw.extra !== undefined && raw.extra !== null ? { extra: structuredClone(raw.extra) } : {}),
  };
}

export function normalizeSettingLibrary(input) {
  if (!input || typeof input !== 'object') {
    throw fail('SETTING_LIBRARY_INVALID', '设定库必须是对象');
  }
  const format = input.format ?? SETTING_LIBRARY_FORMAT;
  if (format !== SETTING_LIBRARY_FORMAT) {
    throw fail('SETTING_LIBRARY_UNSUPPORTED', `不支持的设定库格式：${format}`);
  }

  // 抽屉 4.1 地点先解析，供人物初始地点和开场校验引用
  const loreRaw = input.lore && typeof input.lore === 'object' ? input.lore : {};
  const locationsRaw = Array.isArray(loreRaw.locations) ? loreRaw.locations : [];
  const locationIds = new Set();
  const locations = locationsRaw.map((loc, idx) => {
    if (!loc || typeof loc !== 'object') throw fail('SETTING_LIBRARY_INVALID', `lore.locations[${idx}] 必须是对象`);
    const id = assertNonEmptyString(loc.id, `lore.locations[${idx}].id`);
    if (locationIds.has(id)) throw fail('SETTING_LIBRARY_INVALID', `重复地点 ID：${id}`);
    locationIds.add(id);
    const routes = (Array.isArray(loc.routes) ? loc.routes : []).map((r, rIdx) => ({
      to: assertNonEmptyString(r.to, `lore.locations[${idx}].routes[${rIdx}].to`),
      minutes: Number(r.minutes ?? 1),
      access: typeof r.access === 'string' && r.access.trim() ? r.access.trim() : 'public',
      ...(r.requires !== undefined ? { requires: normalizeStateRequirements(r.requires, `lore.locations[${idx}].routes[${rIdx}].requires`) } : {}),
      ...(typeof r.label === 'string' && r.label.trim() ? { label: r.label.trim() } : {}),
    }));
    const spots = Array.isArray(loc.spots)
      ? loc.spots.map((s) => (typeof s === 'string' ? s.trim() : (s && typeof s === 'object' ? structuredClone(s) : null))).filter(Boolean)
      : [];
    return {
      id,
      name: assertNonEmptyString(loc.name, `lore.locations[${idx}].name`),
      summary: typeof loc.summary === 'string' ? loc.summary.trim() : '',
      ...(typeof loc.description === 'string' && loc.description.trim() ? { description: loc.description.trim() } : {}),
      ...(typeof loc.domain === 'string' && loc.domain.trim() ? { domain: loc.domain.trim() } : {}),
      ...(Array.isArray(loc.tags) && loc.tags.length ? { tags: asStringArray(loc.tags, `lore.locations[${idx}].tags`) } : {}),
      ...(spots.length ? { spots } : {}),
      ...(typeof loc.atmosphere === 'string' && loc.atmosphere.trim() ? { atmosphere: loc.atmosphere.trim() } : {}),
      ...(typeof loc.accessRule === 'string' && loc.accessRule.trim() ? { accessRule: loc.accessRule.trim() } : {}),
      ...(Array.isArray(loc.secrets) && loc.secrets.length ? { secrets: asStringArray(loc.secrets, `lore.locations[${idx}].secrets`) } : {}),
      ...(loc.extra !== undefined && loc.extra !== null ? { extra: structuredClone(loc.extra) } : {}),
      routes,
    };
  });

  // 抽屉 3 人物先解析，供条目权限校验引用
  const charsRaw = input.characters && typeof input.characters === 'object' ? input.characters : {};
  const fixedRaw = Array.isArray(charsRaw.fixed) ? charsRaw.fixed : [];
  const actorIds = new Set();
  const fixed = fixedRaw.map((c, idx) => {
    const normalized = normalizeCharacter(c, `characters.fixed[${idx}]`, locationIds);
    if (actorIds.has(normalized.id)) throw fail('SETTING_LIBRARY_INVALID', `重复人物 ID：${normalized.id}`);
    actorIds.add(normalized.id);
    return normalized;
  });

  const poolRaw = charsRaw.roamingPool && typeof charsRaw.roamingPool === 'object' ? charsRaw.roamingPool : {};
  const roamingPool = {
    allowedLocations: asStringArray(poolRaw.allowedLocations, 'characters.roamingPool.allowedLocations'),
    materials: (Array.isArray(poolRaw.materials) ? poolRaw.materials : []).map((m, idx) => ({
      id: assertNonEmptyString(m.id, `characters.roamingPool.materials[${idx}].id`),
      dimension: assertNonEmptyString(m.dimension, `characters.roamingPool.materials[${idx}].dimension`),
      text: assertNonEmptyString(m.text, `characters.roamingPool.materials[${idx}].text`),
      boundary: typeof m.boundary === 'string' ? m.boundary.trim() : '',
      tags: asStringArray(m.tags, `characters.roamingPool.materials[${idx}].tags`),
      ...(typeof m.title === 'string' && m.title.trim() ? { title: m.title.trim() } : {}),
      ...(typeof m.domain === 'string' && m.domain.trim() ? { domain: m.domain.trim() } : {}),
      ...(typeof m.facade === 'string' && m.facade.trim() ? { facade: m.facade.trim() } : {}),
      ...(typeof m.voiceTic === 'string' && m.voiceTic.trim() ? { voiceTic: m.voiceTic.trim() } : {}),
      ...(typeof m.hardLimit === 'string' && m.hardLimit.trim() ? { hardLimit: m.hardLimit.trim() } : {}),
    })),
  };

  // 抽屉 1 世界基座与开场
  const worldRaw = input.world && typeof input.world === 'object' ? input.world : null;
  if (!worldRaw) throw fail('SETTING_LIBRARY_INVALID', '缺少抽屉 1：world');
  const openRaw = worldRaw.opening && typeof worldRaw.opening === 'object' ? worldRaw.opening : null;
  if (!openRaw) throw fail('SETTING_LIBRARY_INVALID', '缺少 world.opening');
  const openLoc = assertNonEmptyString(openRaw.locationId, 'world.opening.locationId');
  if (locationIds.size > 0 && !locationIds.has(openLoc)) {
    throw fail('SETTING_LIBRARY_INVALID', `world.opening.locationId 引用了未知地点：${openLoc}`);
  }
  const openPresent = asStringArray(openRaw.present, 'world.opening.present');
  for (const id of openPresent) {
    if (!actorIds.has(id)) throw fail('SETTING_LIBRARY_INVALID', `world.opening.present 引用了未知人物：${id}`);
  }

  const world = {
    id: assertNonEmptyString(worldRaw.id, 'world.id'),
    version: assertNonEmptyString(worldRaw.version ?? '1.0.0', 'world.version'),
    title: assertNonEmptyString(worldRaw.title, 'world.title'),
    premise: assertNonEmptyString(worldRaw.premise, 'world.premise'),
    playerEntityId: assertNonEmptyString(worldRaw.playerEntityId ?? 'player', 'world.playerEntityId'),
    styleGuide: typeof worldRaw.styleGuide === 'string' ? worldRaw.styleGuide.trim() : '',
    paragraphSpec: worldRaw.paragraphSpec && typeof worldRaw.paragraphSpec === 'object'
      ? structuredClone(worldRaw.paragraphSpec)
      : null,
    ...(worldRaw.calendar && typeof worldRaw.calendar === 'object' && !Array.isArray(worldRaw.calendar)
      ? { calendar: structuredClone(worldRaw.calendar) } : {}),
    ...(Array.isArray(worldRaw.phases) && worldRaw.phases.length
      ? { phases: structuredClone(worldRaw.phases) } : {}),
    opening: {
      time: Number.isFinite(Number(openRaw.time)) ? Number(openRaw.time) : 0,
      phase: typeof openRaw.phase === 'string' && openRaw.phase.trim() ? openRaw.phase.trim() : 'initial',
      locationId: openLoc,
      present: openPresent,
      summary: assertNonEmptyString(openRaw.summary, 'world.opening.summary'),
      playerOpening: typeof openRaw.playerOpening === 'string' ? openRaw.playerOpening.trim() : '',
    },
  };

  // 抽屉 2 规则 + 抽屉 4 事实/事件节点：单正文统一索引
  const rulesRaw = Array.isArray(input.rules) ? input.rules : [];
  const loreEntriesRaw = Array.isArray(loreRaw.entries) ? loreRaw.entries : [];

  const allEntries = [];
  const entryMap = new Map();
  const registerEntry = (raw, defaultFamily, field) => {
    const entry = normalizeEntry(raw, defaultFamily, field, actorIds);
    if (entryMap.has(entry.id)) {
      throw fail('SETTING_LIBRARY_INVALID', `重复设定条目 ID：${entry.id}`);
    }
    entryMap.set(entry.id, entry);
    allEntries.push(entry);
    return entry;
  };

  const rules = rulesRaw.map((r, idx) => registerEntry(r, 'rules', `rules[${idx}]`));
  const loreEntries = loreEntriesRaw.map((e, idx) => registerEntry(e, e?.family ?? 'fact', `lore.entries[${idx}]`));

  // 校验 links 引用完整性（requires / blocks 允许引用运行时动态事件 ID，不强制限制在静态表）
  for (const entry of allEntries) {
    for (const linkedId of entry.links) {
      if (!entryMap.has(linkedId)) {
        throw fail('SETTING_LIBRARY_INVALID', `条目 ${entry.id} 的 links 引用了不存在的条目：${linkedId}`);
      }
    }
  }

  // 可选：作品/题材级可插拔 playSkills（支持 on_demand 按需加载或 auto 条件触发）
  const playSkillsRaw = Array.isArray(input.playSkills) ? input.playSkills : [];
  const playSkills = [];
  const playSkillsById = new Map();
  for (let idx = 0; idx < playSkillsRaw.length; idx++) {
    const raw = playSkillsRaw[idx];
    if (!raw || typeof raw !== 'object') throw fail('SETTING_LIBRARY_INVALID', `playSkills[${idx}] 必须是对象`);
    const id = assertNonEmptyString(raw.id, `playSkills[${idx}].id`);
    if (playSkillsById.has(id)) throw fail('SETTING_LIBRARY_INVALID', `重复 playSkills ID：${id}`);
    const roles = asStringArray(raw.roles, `playSkills[${idx}].roles`);
    const mode = raw.mode === 'auto' ? 'auto' : 'on_demand';
    const trigRaw = raw.triggers && typeof raw.triggers === 'object' ? raw.triggers : {};
    const skill = {
      id,
      roles: roles.length ? roles : ['arbiter', 'actor', 'narrator'],
      summary: assertNonEmptyString(raw.summary, `playSkills[${idx}].summary`),
      mode,
      triggers: {
        keywords: asStringArray(trigRaw.keywords, `playSkills[${idx}].triggers.keywords`),
        phases: asStringArray(trigRaw.phases, `playSkills[${idx}].triggers.phases`),
      },
      content: assertNonEmptyString(raw.content, `playSkills[${idx}].content`),
    };
    playSkills.push(skill);
    playSkillsById.set(id, skill);
  }

  // 可选：PbtA 风格标准进度时钟（lore.clocks）
  const clocksRaw = Array.isArray(loreRaw.clocks) ? loreRaw.clocks : [];
  const clocks = [];
  const clocksById = new Map();
  const guardedEvents = new Map();
  for (let idx = 0; idx < clocksRaw.length; idx++) {
    const raw = clocksRaw[idx];
    if (!raw || typeof raw !== 'object') throw fail('SETTING_LIBRARY_INVALID', `lore.clocks[${idx}] 必须是对象`);
    const id = assertNonEmptyString(raw.id, `lore.clocks[${idx}].id`);
    if (clocksById.has(id)) throw fail('SETTING_LIBRARY_INVALID', `重复进度时钟 ID：${id}`);
    const segments = [4, 6, 8].includes(Number(raw.segments)) ? Number(raw.segments) : 4;
    const initial = Math.max(0, Math.min(segments, Number(raw.initial) || 0));
    if (raw.decayPerDay !== undefined && (!Number.isFinite(raw.decayPerDay) || raw.decayPerDay < 0)) throw fail('SETTING_LIBRARY_INVALID', `时钟 ${id} decayPerDay 须为非负有限数字`);
    if (raw.onMaxMode !== undefined && !['once', 'reset_and_repeat'].includes(raw.onMaxMode)) throw fail('SETTING_LIBRARY_INVALID', `时钟 ${id} onMaxMode 非法`);
    const clock = {
      id,
      title: assertNonEmptyString(raw.title, `lore.clocks[${idx}].title`),
      segments,
      initial,
      visibility: normalizeVisibility(raw.visibility ?? { scope: 'world_only' }, `lore.clocks[${idx}].visibility`, actorIds),
      advanceHint: typeof raw.advanceHint === 'string' ? raw.advanceHint.trim() : '',
      onCompleteEventId: typeof raw.onCompleteEventId === 'string' && raw.onCompleteEventId.trim() ? raw.onCompleteEventId.trim() : null,
      repeatable: Boolean(raw.repeatable),
      ...(raw.decayPerDay !== undefined ? { decayPerDay: raw.decayPerDay } : {}),
      ...(raw.onMaxMode !== undefined ? { onMaxMode: raw.onMaxMode } : {}),
      ...(typeof raw.softWarning === 'string' && raw.softWarning.trim() ? { softWarning: raw.softWarning.trim() } : {}),
      ...(typeof raw.hardConsequence === 'string' && raw.hardConsequence.trim() ? { hardConsequence: raw.hardConsequence.trim() } : {}),
    };
    if (raw.warningAt != null) {
      const excerpt = assertNonEmptyString(raw.warningAt.excerpt, `lore.clocks[${idx}].warningAt.excerpt`);
      const places = asStringArray(raw.warningAt.locations, `lore.clocks[${idx}].warningAt.locations`);
      if (!places.length || places.some(place => !locationIds.has(place)) || !clock.softWarning?.includes(excerpt))
        throw fail('SETTING_LIBRARY_INVALID', `时钟 ${id} 的征兆须取自 softWarning，并指定有效地点`);
      if (clock.repeatable || clock.onMaxMode === 'reset_and_repeat' || entryMap.get(clock.onCompleteEventId)?.family !== 'event_node'
        || guardedEvents.has(clock.onCompleteEventId))
        throw fail('SETTING_LIBRARY_INVALID', `时钟 ${id} 的征兆须对应唯一的一次性后果事件`);
      clock.warningAt = { excerpt, locations: places };
      entryMap.get(clock.onCompleteEventId).requiresDeliveredSign = true;
      guardedEvents.set(clock.onCompleteEventId, clock);
    }
    clocks.push(clock);
    clocksById.set(id, clock);
  }

  for (const character of fixed) {
    for (const slot of character.schedule) {
      if (slot.goal && !clocksById.get(slot.goal.clockId)?.warningAt) {
        throw fail('SETTING_LIBRARY_INVALID', `人物 ${character.id} 日程 ${slot.id} 的 goal.clockId 须指向配置了 warningAt 的时钟：${slot.goal.clockId}`);
      }
    }
  }

  const eventNodes = allEntries.filter(e => e.family === 'event_node');
  const departures = eventNodes.filter(e => e.onOpeningDeparture);
  if (departures.length > 1) throw fail('SETTING_LIBRARY_INVALID', '开局离场只能指定一个阶段切换事件');
  return {
    format,
    world,
    rules,
    playSkills,
    characters: { fixed, roamingPool },
    lore: { locations, entries: loreEntries, clocks },
    // 编译期只读索引（单正文存一份，零副本）
    index: {
      entriesById: entryMap,
      allEntries,
      charactersById: new Map(fixed.map(c => [c.id, c])),
      locationsById: new Map(locations.map(l => [l.id, l])),
      playSkillsById,
      clocksById,
      guardedEvents,
      hasExclusiveGroups: allEntries.some(entry => entry.exclusiveGroup),
      eventNodes,
      openingDepartureId: departures[0]?.id,
      calendarEvents: eventNodes.filter(e => e.timeWindow?.fromMinute != null),
      triggerEventIds: [...new Set(allEntries.flatMap(e => [...e.requires, ...e.blocks]))].sort(),
      search: buildSettingSearchIndex(allEntries),
    },
  };
}

export function validateSettingLibrary(input) {
  return normalizeSettingLibrary(input);
}

/**
 * 纯函数折叠人物有效态：Base < Active Milestone (至多1) < Active State Overlays (0..N, 按 priority 升序叠加)。
 * 旧 milestone 的特质与口癖彻底剥离，仅把 archivedSummary 投影进只读 pastStages。
 */
export function resolveEffectiveCharacter(ch, runtimeState = null) {
  if (!ch || typeof ch !== 'object') return null;
  const stages = Array.isArray(ch.stages) ? ch.stages : [];
  const milestones = stages.filter(s => s.kind === 'milestone').sort((a, b) => a.order - b.order);
  const stateStageMap = new Map(stages.filter(s => s.kind === 'state').map(s => [s.id, s]));
  const milestoneById = new Map(milestones.map(s => [s.id, s]));
  const actorRuntime = runtimeState?.actors?.[ch.id] ?? null;

  const initialMilestone = milestones.find(s => s.initial) ?? null;
  const activeStageId = actorRuntime && Object.hasOwn(actorRuntime, 'activeStageId')
    ? actorRuntime.activeStageId
    : (initialMilestone?.id ?? null);
  const activeMilestone = activeStageId ? (milestoneById.get(activeStageId) ?? null) : null;

  const activeOverlayIds = Array.isArray(actorRuntime?.activeOverlays) ? actorRuntime.activeOverlays : [];
  const activeOverlays = activeOverlayIds
    .map(id => stateStageMap.get(id))
    .filter(Boolean)
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));

  const effectiveCore = { ...(ch.core ?? {}) };
  let effectiveGoals = [...(ch.goals ?? [])];
  const effectiveTensions = { ...(ch.tensions ?? {}) };
  const aliasSet = new Set(Array.isArray(ch.aliases) ? ch.aliases : []);

  const applyLayer = layer => {
    if (!layer) return;
    for (const alias of layer.aliasesAdd ?? []) aliasSet.add(alias);
    const ov = layer.overrides ?? {};
    for (const k of ['identity', 'anchorA', 'desireFearB', 'boundaryF', 'voiceV', 'voiceTic', 'dailyLoop', 'secretAgenda', 'initialCondition', 'factionId', 'worldviewLens']) {
      if (ov[k] !== undefined) effectiveCore[k] = ov[k];
    }
    if (Array.isArray(ov.goals)) effectiveGoals = [...ov.goals];
    if (ov.tensions && typeof ov.tensions === 'object') {
      Object.assign(effectiveTensions, ov.tensions);
    }
  };

  if (activeMilestone) applyLayer(activeMilestone);
  for (const overlay of activeOverlays) applyLayer(overlay);

  // 仅从 stageHistory 投影过往里程碑的 archivedSummary（丢弃旧阶段特质与口癖）
  const pastStages = [];
  const seenPast = new Set();
  for (const hist of Array.isArray(actorRuntime?.stageHistory) ? actorRuntime.stageHistory : []) {
    const hid = typeof hist === 'string' ? hist : hist?.stageId;
    if (!hid || hid === activeStageId || seenPast.has(hid)) continue;
    seenPast.add(hid);
    const ms = milestoneById.get(hid);
    const summary = (typeof hist === 'object' && hist?.archivedSummary) || ms?.archivedSummary || '';
    if (summary || ms?.label) {
      pastStages.push({
        id: hid,
        label: ms?.label ?? hid,
        archivedSummary: summary || `曾经历「${ms?.label ?? hid}」阶段。`,
      });
    }
  }

  return {
    id: ch.id,
    name: ch.name,
    aliases: [...aliasSet],
    core: effectiveCore,
    goals: effectiveGoals,
    tensions: effectiveTensions,
    activeStageId: activeMilestone?.id ?? null,
    activeStageLabel: activeMilestone?.label ?? null,
    activeStageOrder: activeMilestone?.order ?? null,
    activeOverlays: activeOverlays.map(o => ({ id: o.id, label: o.label, priority: o.priority })),
    pastStages,
  };
}

export function createInitialRuntimeState(library) {
  const lib = library?.index ? library : normalizeSettingLibrary(library);
  const actors = {};
  for (const ch of lib.characters.fixed) {
    const attitudes = {};
    for (const track of ch.growth.attitudeTracks) {
      attitudes[track.targetId] = {
        stage: track.initialStage,
        history: [],
      };
    }
    const initialMilestone = (ch.stages ?? []).find(s => s.kind === 'milestone' && s.initial) ?? null;
    actors[ch.id] = {
      locationId: ch.core.initialLocationId,
      condition: ch.core.initialCondition,
      goals: [...ch.goals],
      scheduleDone: [],
      attitudes,
      learned: [],
      arcsTriggered: [],
      growthLog: [],
      activeStageId: initialMilestone?.id ?? null,
      activeOverlays: [],
      stageHistory: [],
    };
  }
  const clocksState = {};
  for (const clk of lib.lore.clocks ?? []) {
    clocksState[clk.id] = { current: clk.initial, completed: clk.initial >= clk.segments };
  }
  return {
    workId: lib.world.id,
    workVersion: lib.world.version,
    revision: 0,
    turn: 0,
    time: lib.world.opening.time,
    phase: lib.world.opening.phase,
    locationId: lib.world.opening.locationId,
    present: [...lib.world.opening.present],
    completedEvents: [],
    triggeredOnce: [],
    cooldowns: {},
    clocks: clocksState,
    sceneTraces: {},
    reflections: {
      player: [],
      actors: {},
    },
    acquiredKnowledge: {
      player: {},
      actors: {},
    },
    actors,
    roamingActors: {},
    dynamicEntries: {},
  };
}

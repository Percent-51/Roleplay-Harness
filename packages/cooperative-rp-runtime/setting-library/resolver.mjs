// Living-World v3：代码层 0 模型确定性预解析器。
// 负责执行 5 类标准原语的确定性部分：时间/阶段、依赖/屏蔽、一次性/冷却、互斥组、硬锚点+links级联、动态权限交并集与岗位路由。

import { resolveEffectiveCharacter } from './schema.mjs';
import { acquiredEntries, bookFor, byId, byRank, GENERIC_STOP_TERMS, titleTerms } from './indexed-book.mjs';

function isRoleAllowed(entry, role) {
  if (Array.isArray(entry.excludeRoles) && entry.excludeRoles.includes(role)) return false;
  return entry.targetRoles.includes('all') || entry.targetRoles.includes(role);
}

/**
 * 判断条目在当前运行状态下，对指定视角是否可读（静态初始权限 ∪ 运行时动态已获知；支持岗位排除与角色黑名单）。
 */
export function canViewerReadEntry(entry, runtimeState, viewer) {
  const role = viewer?.role;
  if (!role) return false;
  if (Array.isArray(entry.excludeRoles) && entry.excludeRoles.includes(role)) return false;
  if (role === 'arbiter' || role === 'chronicler') return true; // 判官与后台场记拥有世界记账视角（绝不向演员/主笔透传）
  if (entry.requiresDeliveredSign && !runtimeState.completedEvents.includes(entry.id)) return false;

  const scope = entry.initialVisibility.scope;
  const excluded = Array.isArray(entry.initialVisibility?.excludeActorIds) ? entry.initialVisibility.excludeActorIds : [];

  if (role === 'narrator' || role === 'player') {
    if (runtimeState.acquiredKnowledge?.player?.[entry.id]) return true;
    if (excluded.includes('player')) return false;
    if (scope === 'public' || scope === 'player_only') return true;
    return false;
  }

  if (role === 'actor') {
    const actorId = viewer.actorId;
    if (!actorId) return false;
    if (runtimeState.acquiredKnowledge?.actors?.[actorId]?.[entry.id]) return true;
    if (excluded.includes(actorId)) return false;
    if (scope === 'public') return true;
    if (scope === 'actors' && entry.initialVisibility.actorIds.includes(actorId)) return true;
    return false;
  }

  if (role === 'host') {
    // 主持只读轻目录（不读全文），允许看公开与玩家侧/已解锁条目的目录；world_only 与他人私有条目不泄露给非判官
    if (scope === 'public' || scope === 'player_only') return true;
    if (runtimeState.acquiredKnowledge?.player?.[entry.id]) return true;
    return scope === 'world_only'; // 主持可看规则/事件节点的标题目录用于分诊，绝不拿原文也不泄露给主笔/演员
  }

  return false;
}

/**
 * 1 跳防递归关联指针目录（硬锁 depth=1，绝不展开二跳，防止大世界书递归爆炸）。
 */
export function buildOneHopPointerCatalog(library, entry, runtimeState = null, viewer = null, check = null) {
  if (!library || !entry) return null;
  if (runtimeState) check ??= createEntryEligibility(library, runtimeState);
  const actors = (entry.relatedActors ?? []).slice(0, 8).map(id => {
    const ch = library.index.charactersById.get(id);
    if (!ch) return null;
    return { id: ch.id, name: ch.name, summary: String(ch.core?.identity ?? '').slice(0, 48) };
  }).filter(Boolean);
  const locations = (entry.relatedLocations ?? []).slice(0, 8).map(id => {
    const loc = library.index.locationsById.get(id);
    if (!loc) return null;
    return { id: loc.id, name: loc.name, ...(loc.domain ? { domain: loc.domain } : {}), summary: String(loc.summary || loc.description || '').slice(0, 48) };
  }).filter(Boolean);
  const entries = (entry.links ?? []).slice(0, 8).map(id => {
    const target = library.index.entriesById.get(id);
    if (!target) return null;
    if (check && !check(target).ok) return null;
    if (viewer && runtimeState && !canViewerReadEntry(target, runtimeState, viewer)) return null;
    return { id: target.id, title: target.title, family: target.family, ...(target.agentHint ? { agentHint: target.agentHint } : {}) };
  }).filter(Boolean);
  if (!actors.length && !locations.length && !entries.length) return null;
  return {
    ...(actors.length ? { actors } : {}),
    ...(locations.length ? { locations } : {}),
    ...(entries.length ? { entries } : {}),
  };
}

/**
 * 判官（世界意志）在场人物聚焦投影：
 * 仅投影当前在场/被提及的 1–2 位角色（离屏角色 0 字节，不破坏静态前缀缓存），
 * 完整暴露生效 core（含 boundaryF/secretAgenda/worldviewLens）、当前态度、命中底档（标注 unlockedForPlayer）与全部 use:'world' 裁判槽。
 */
export function buildArbiterPresentCharactersProjection(library, runtimeState, actorIds = [], inputText = '') {
  const lowerInput = String(inputText ?? '').toLowerCase();
  const out = [];
  const seen = new Set();
  for (const rawId of actorIds) {
    const actorId = String(rawId ?? '').trim();
    if (!actorId || seen.has(actorId)) continue;
    seen.add(actorId);
    const fixedChar = library.index.charactersById.get(actorId);
    const roamingChar = runtimeState.roamingActors?.[actorId];
    if (!fixedChar && !roamingChar) continue;
    const actorRuntime = runtimeState.actors?.[actorId] ?? roamingChar?.runtime ?? {};
    const effective = fixedChar ? resolveEffectiveCharacter(fixedChar, runtimeState) : null;
    const core = effective ? effective.core : roamingChar.core;
    const allDossier = fixedChar ? (fixedChar.dossier ?? []) : (roamingChar?.dossier ?? []);
    const matchedDossier = [];
    const worldUseDossier = [];
    for (const item of allDossier) {
      const unlockedForPlayer = isDossierItemRevealed(item, fixedChar ?? roamingChar, runtimeState);
      if (item.use === 'world') {
        worldUseDossier.push({
          dimension: item.dimension,
          ...(item.category ? { category: item.category } : {}),
          slotId: item.slotId,
          scope: item.scope,
          text: item.text,
          ...(item.layer ? { layer: item.layer } : {}),
        });
        continue;
      }
      const isHit = lowerInput && (
        (item.tags ?? []).some(t => lowerInput.includes(t.toLowerCase())) ||
        String(item.scope ?? '').split(/[、，,\s/]+/).some(tok => tok.length >= 2 && lowerInput.includes(tok.toLowerCase()))
      );
      if (isHit && matchedDossier.length < 6) {
        matchedDossier.push({
          dimension: item.dimension,
          ...(item.category ? { category: item.category } : {}),
          slotId: item.slotId,
          scope: item.scope,
          text: item.text,
          ...(item.layer ? { layer: item.layer } : {}),
          ...(item.revealMinStage ? { revealMinStage: item.revealMinStage } : {}),
          unlockedForPlayer,
        });
      }
    }
    out.push({
      id: actorId,
      name: fixedChar?.name ?? roamingChar?.name ?? actorId,
      ...(roamingChar && !fixedChar ? { isRoaming: true } : {}),
      core: {
        identity: core?.identity ?? '',
        boundaryF: core?.boundaryF ?? '',
        ...(core?.secretAgenda ? { secretAgenda: core.secretAgenda } : {}),
        ...(core?.factionId ? { factionId: core.factionId } : {}),
        ...(core?.worldviewLens ? { worldviewLens: core.worldviewLens } : {}),
      },
      condition: actorRuntime?.condition ?? core?.initialCondition ?? '',
      attitudes: Object.fromEntries(
        Object.entries(actorRuntime?.attitudes ?? {}).map(([k, v]) => [
          k,
          typeof v === 'string' ? v : (v?.stage ?? ''),
        ]),
      ),
      ...(effective?.activeStageId ? { activeStageId: effective.activeStageId } : {}),
      ...(effective?.activeOverlays?.length ? { activeOverlays: effective.activeOverlays } : {}),
      ...(matchedDossier.length ? { matchedDossier } : {}),
      ...(worldUseDossier.length ? { worldUseDossier } : {}),
    });
  }
  return out;
}

/**
 * 确定性门控检查：时间窗、阶段、requires、blocks、once、cooldown。
 */
function eligibilityCheck(runtimeState, { resolvingSign = false } = {}) {
  const completed = new Set(runtimeState.completedEvents ?? []);
  const triggeredOnce = new Set(runtimeState.triggeredOnce ?? []);
  return entry => checkEntry(entry, runtimeState, completed, triggeredOnce, resolvingSign);
}

export function isEntryEligible(entry, runtimeState, options) {
  return eligibilityCheck(runtimeState, options)(entry);
}

// 同分保留作者先写的条目，胜者不随查询人的读权改变。互斥落选的记录顺序沿用逐项替换过程。
function selectExclusiveEntries(library, state) {
  const test = eligibilityCheck(state);
  const winners = new Map(), lost = new Map(), inactive = new Map();
  for (const e of bookFor(library).gated) {
    const status = test(e);
    if (!status.ok) {
      inactive.set(e, status.reason);
      continue;
    }
    if (!e.exclusiveGroup) continue;
    const prior = winners.get(e.exclusiveGroup);
    if (!prior || e.priority > prior.priority) {
      if (prior) lost.set(prior, `exclusive_lost:${e.exclusiveGroup}`);
      winners.set(e.exclusiveGroup, e);
    } else lost.set(e, `exclusive_lost:${e.exclusiveGroup}`);
  }
  const check = entry => {
    const status = test(entry);
    if (!status.ok || !entry.exclusiveGroup || winners.get(entry.exclusiveGroup)?.id === entry.id) return status;
    return { ok: false, reason: `exclusive_lost:${entry.exclusiveGroup}` };
  };
  return { check, lost, inactive };
}

/** 一次请求或一批同状态披露共用；改变时间、事件或冷却后需重新创建。 */
export function createEntryEligibility(library, runtimeState) {
  if (library.index.hasExclusiveGroups === false) return eligibilityCheck(runtimeState);
  return selectExclusiveEntries(library, runtimeState).check;
}

// once / 冷却只可能命中本档出现过的 ID。独立互斥与征兆门由各自的候选循环处理。
export function individualBlocks(library, state, check) {
  const { bucketOf } = bookFor(library);
  const result = new Map();
  for (const id of new Set([...(state.triggeredOnce ?? []), ...Object.keys(state.cooldowns ?? {})])) {
    const entry = library.index.entriesById.get(id);
    if (!bucketOf.has(entry)) continue;
    const status = check(entry);
    if (!status.ok) result.set(entry, status.reason);
  }
  return result;
}

function matchNumericCond(actual, cond) {
  if (typeof cond === 'number' || typeof cond === 'boolean' || typeof cond === 'string') return actual === cond;
  if (!cond || typeof cond !== 'object') return true;
  if (cond.eq !== undefined && actual !== cond.eq) return false;
  if (cond.neq !== undefined && actual === cond.neq) return false;
  if (cond.gte !== undefined && !(Number(actual) >= Number(cond.gte))) return false;
  if (cond.gt !== undefined && !(Number(actual) > Number(cond.gt))) return false;
  if (cond.lte !== undefined && !(Number(actual) <= Number(cond.lte))) return false;
  if (cond.lt !== undefined && !(Number(actual) < Number(cond.lt))) return false;
  return true;
}

function checkEntry(entry, runtimeState, completed, triggeredOnce, resolvingSign) {

  // 账本和时钟限制的是设定本身，不只是判官的候选事件。未解锁时，表象和传闻也不能提前投递。
  if (entry.requiresLedger && !Object.entries(entry.requiresLedger).every(([key, cond]) =>
    Object.hasOwn(runtimeState.ledger ?? {}, key) && matchNumericCond(runtimeState.ledger[key], cond))) {
    return { ok: false, reason: 'ledger_requirement' };
  }
  if (entry.requiresClocks && !Object.entries(entry.requiresClocks).every(([id, cond]) =>
    runtimeState.clocks?.[id]?.current != null && matchNumericCond(runtimeState.clocks[id].current, cond))) {
    return { ok: false, reason: 'clock_requirement' };
  }
  if (entry.requiresDeliveredSign && !resolvingSign && !completed.has(entry.id)) {
    return { ok: false, reason: 'awaiting_warning' };
  }
  // 旧档可能仅因向判官展示了候选而留下 triggeredOnce，事件必须有完成凭据。
  if (entry.once && (entry.family === 'event_node' ? completed : triggeredOnce).has(entry.id)) {
    return { ok: false, reason: 'once_consumed' };
  }
  if (entry.phase && entry.phase !== runtimeState.phase) {
    return { ok: false, reason: 'phase_mismatch' };
  }
  if (entry.timeWindow) {
    if (entry.timeWindow.fromMinute !== null && runtimeState.time < entry.timeWindow.fromMinute) {
      return { ok: false, reason: 'before_time_window' };
    }
    if (entry.timeWindow.toMinute !== null && runtimeState.time > entry.timeWindow.toMinute) {
      return { ok: false, reason: 'after_time_window' };
    }
  }
  for (const req of entry.requires) {
    if (!completed.has(req)) {
      return { ok: false, reason: `missing_require:${req}` };
    }
  }
  for (const blk of entry.blocks) {
    if (completed.has(blk)) {
      return { ok: false, reason: `blocked_by:${blk}` };
    }
  }

  const cd = runtimeState.cooldowns?.[entry.id];
  if (cd) {
    if (entry.cooldownTurns > 0 && (runtimeState.turn - cd.lastTurn) < entry.cooldownTurns) {
      return { ok: false, reason: 'cooldown_turns' };
    }
    if (entry.cooldownMinutes > 0 && (runtimeState.time - cd.lastMinute) < entry.cooldownMinutes) {
      return { ok: false, reason: 'cooldown_minutes' };
    }
  }
  return { ok: true, reason: null };
}

function matchesHardTriggers(entry, runtimeState, inputText) {
  const t = entry.triggers;
  if (!t) return false;
  const hasAny = t.phases.length || t.locations.length || t.actors.length || t.keywords.length;
  if (!hasAny) return false;

  if (t.phases.length && !t.phases.includes(runtimeState.phase)) return false;
  if (t.locations.length && !t.locations.includes(runtimeState.locationId)) return false;
  if (t.actors.length && !t.actors.some(id => runtimeState.present.includes(id))) return false;
  if (t.keywords.length) {
    const lower = String(inputText ?? '').toLowerCase();
    if (!t.keywords.some(kw => lower.includes(kw.toLowerCase()))) return false;
  }
  return true;
}

function toCatalogItem(entry) {
  return {
    id: entry.id,
    title: entry.title,
    family: entry.family,
    tags: entry.tags,
    mode: entry.mode,
    when: entry.when,
    priority: entry.priority,
  };
}

export function getAcquiredRecordForViewer(runtimeState, viewer, entryId) {
  const role = viewer?.role;
  if (role === 'narrator' || role === 'player') {
    return runtimeState.acquiredKnowledge?.player?.[entryId] ?? null;
  }
  if (role === 'actor' && viewer.actorId) {
    return runtimeState.acquiredKnowledge?.actors?.[viewer.actorId]?.[entryId] ?? null;
  }
  return null;
}

export function isCurrentKnowledgeVerified(record) {
  return record?.reliability === 'verified' && !record.needsReverification;
}

export function pendingKnowledgeOrigin(record) {
  return record?.needsReverification ? { fromCycle: record.fromCycle, needsReverification: true } : {};
}

function toFullItem(entry, source, acquiredRecord = null) {
  return {
    id: entry.id,
    title: entry.title,
    family: entry.family,
    tags: entry.tags,
    text: entry.text,
    priority: entry.priority,
    source,
    ...(acquiredRecord ? {
      knowledgeMeta: {
        via: acquiredRecord.via,
        reliability: acquiredRecord.reliability,
        ...(acquiredRecord.fromId ? { fromId: acquiredRecord.fromId } : {}),
        ...(acquiredRecord.fromCycle != null ? { fromCycle: acquiredRecord.fromCycle } : {}),
        ...(acquiredRecord.needsReverification ? { needsReverification: true } : {}),
      },
    } : {}),
  };
}

/**
 * 0 模型极速相关性打分（升级版）：
 * - 滑动窗口中文 2-gram（i += 1，根治步长 2 错位漏召）
 * - 标题/标签强权重，移除通用 when 模板套话误加分（防止 700+ 条大世界书假高分污染 Top 3）
 */
export function scoreRelevanceForPreselect(entry, inputText, previousText = '') {
  const raw = String(inputText ?? '').trim().toLowerCase();
  const prev = String(previousText ?? '').trim().toLowerCase().slice(-120);
  if ((!raw || raw.length < 2) && !prev) return 0;
  const combined = prev ? `${raw} ${prev}` : raw;
  let score = 0;

  // 1. 精确标题 / ID / 标签命中权重最高
  const { cleanTitle, terms } = titleTerms(entry);
  if (cleanTitle.length >= 2 && raw.includes(cleanTitle)) score += 90;
  else if (cleanTitle.length >= 2 && prev && prev.includes(cleanTitle)) score += 45;

  for (const tag of entry.tags) {
    const t = tag.toLowerCase();
    if (t.length < 2 || GENERIC_STOP_TERMS.has(t)) continue;
    if (raw.includes(t)) score += 50;
    else if (prev && prev.includes(t)) score += 22;
  }

  // 2. 滑动窗口 2-gram 匹配标题词段（根治步长 2 错位漏召）
  let titleHits = 0;
  for (const term of terms) {
    if (combined.includes(term)) {
      titleHits += 1;
      if (titleHits <= 3) score += 24;
    }
  }
  return score;
}

function expandAliases(inputText, library, runtimeState) {
  // 1) 将输入中提及的人物别名（含当前激活里程碑/状态叠加层 aliasesAdd）展开为同义检索上下文
  let enrichedInput = String(inputText ?? '');
  const lowerInput = enrichedInput.toLowerCase();
  const aliasMatchedActorNames = [];
  if (library?.characters?.fixed && lowerInput) {
    for (const ch of library.characters.fixed) {
      const eff = resolveEffectiveCharacter(ch, runtimeState);
      const aliases = eff?.aliases ?? ch.aliases ?? [];
      if (aliases.some(alias => alias.length >= 2 && lowerInput.includes(alias.toLowerCase()))) {
        aliasMatchedActorNames.push(ch.name, ch.id);
      }
    }
  }
  if (aliasMatchedActorNames.length) {
    enrichedInput = `${enrichedInput} ${aliasMatchedActorNames.join(' ')}`;
  }

  return enrichedInput;
}

export function preselectSmartEntries(candidates, inputText, { maxItems = 3, minScore = 36, previousText = '', library = null, runtimeState = null } = {}) {
  const enrichedInput = expandAliases(inputText, library, runtimeState);
  return rankSmartEntries(candidates, enrichedInput, previousText, library, runtimeState, maxItems, minScore);
}

function rankSmartEntries(candidates, enrichedInput, previousText, library, runtimeState, maxItems, minScore) {
  // 2) 直接相关性打分
  const smartCandidates = candidates.filter(e => e.mode === 'smart');
  const candidateById = new Map(smartCandidates.map(e => [e.id, e]));
  const scoreMap = new Map();
  const directHits = [];

  for (const entry of smartCandidates) {
    const score = scoreRelevanceForPreselect(entry, enrichedInput, previousText);
    if (score > 0) {
      scoreMap.set(entry.id, score);
      if (score >= minScore) directHits.push({ entry, score });
    }
  }

  // 3) 0ms 1跳实体扩散（衰减 0.6，严禁 >= 2 跳递归）：
  //    (a) 从直接命中条目的 links 扩散 1 跳
  for (const { entry, score } of directHits) {
    const propagated = Math.round(score * 0.6);
    if (propagated <= 0) continue;
    for (const linkedId of entry.links ?? []) {
      if (!candidateById.has(linkedId)) continue;
      if ((scoreMap.get(linkedId) ?? 0) < propagated) {
        scoreMap.set(linkedId, propagated);
      }
    }
  }
  //    (b) 在场人物/当前地点关联 1 跳轻加权（仅作用于直接命中当前地点/在场人物触发或标签的条目）
  if (runtimeState) {
    const presentIds = new Set(runtimeState.present ?? []);
    const currentLoc = runtimeState.locationId;
    const locObj = currentLoc ? library?.index?.locationsById?.get(currentLoc) : null;
    for (const entry of smartCandidates) {
      let boost = 0;
      if (currentLoc && (entry.triggers?.locations?.includes(currentLoc) || (locObj?.name && entry.tags.includes(locObj.name)))) {
        boost += 18;
      }
      if (presentIds.size && entry.triggers?.actors?.some(aid => presentIds.has(aid))) {
        boost += 18;
      }
      if (boost > 0) {
        const base = scoreMap.get(entry.id) ?? 0;
        if (base > 0) scoreMap.set(entry.id, base + boost);
      }
    }
  }

  const scored = [];
  const compare = (a, b) => b.score - a.score || byRank(a.entry, b.entry);
  const keepTop = maxItems > 0 && maxItems <= 16;
  for (const [id, score] of scoreMap) {
    const entry = candidateById.get(id);
    if (!entry || score < minScore) continue;
    const row = { entry, score };
    if (keepTop && scored.length >= maxItems) {
      if (compare(row, scored.at(-1)) >= 0) continue;
      scored.pop();
    }
    scored.push(row);
    if (keepTop) scored.sort(compare);
  }
  if (!keepTop) scored.sort(compare);
  return scored.slice(0, maxItems).map(row => row.entry);
}

// 规则与真实事件提交一致：普通连锁不能直接引发有征兆门槛的后果。
export function arbiterEventDefinition(library, { id, title, text, effects }) {
  if (effects && library.index.guardedEvents.has(effects.emitEventId)) {
    effects = { ...effects, emitEventId: null };
  }
  return { id, title, text, ...(effects && { effects }) };
}

/** 按视角权限过滤可见的未满进度时钟（PbtA Clocks）。 */
export function resolveVisibleClocks(library, runtimeState, viewer) {
  const out = [];
  for (const clk of library.lore?.clocks ?? []) {
    const st = runtimeState.clocks?.[clk.id] ?? { current: clk.initial, completed: false };
    if ((st.completed || (clk.warningAt && st.completedOnce)) && !clk.repeatable) continue;
    const pseudoEntry = { id: clk.id, initialVisibility: clk.visibility };
    if (!canViewerReadEntry(pseudoEntry, runtimeState, viewer)) continue;
    out.push({
      id: clk.id,
      title: clk.title,
      current: st.current,
      segments: clk.segments,
      ...(clk.softWarning && !clk.warningAt ? { softWarning: clk.softWarning } : {}),
      ...(viewer.role === 'arbiter' || viewer.role === 'chronicler' ? {
        advanceHint: clk.advanceHint,
        ...(clk.warningAt ? { needsWarning: true } : {
          onCompleteEventId: clk.onCompleteEventId,
          ...(clk.hardConsequence ? { hardConsequence: clk.hardConsequence } : {}),
        }),
      } : {}),
    });
  }
  return out;
}

/**
 * 为指定岗位解析本轮自动触发的作品级 playSkills（mode:'auto'，上限 2 条，不破前缀缓存）。
 */
export function resolveAutoPlaySkills(library, runtimeState, role, inputText = '') {
  const lower = String(inputText ?? '').toLowerCase();
  const out = [];
  for (const sk of library.playSkills ?? []) {
    if (sk.mode !== 'auto') continue;
    if (!sk.roles.includes(role) && !sk.roles.includes('all')) continue;
    const phaseOk = sk.triggers.phases.length === 0 || sk.triggers.phases.includes(runtimeState.phase);
    const kwOk = sk.triggers.keywords.length === 0 || sk.triggers.keywords.some(kw => lower.includes(kw.toLowerCase()));
    if (phaseOk && kwOk) {
      out.push({ id: sk.id, summary: sk.summary, content: sk.content });
      if (out.length >= 2) break;
    }
  }
  return out;
}

/**
 * 探索/打听回合确定性轻抽样（0 模型成本、严格防后期剧透）：
 * 仅在探索/航行/打捞/打听/改装类输入时，从当前未获知的 smart fact 设定中按话题相关度与轮次轮转
 * 轻抽 1–2 条同档安全素材摆在判官桌上，由判官决定是否顺水推舟放进 revealEntryIds。
 */
const EXPLORE_OR_INQUIRE_RE = /探索|搜寻|打捞|侦察|远海|未知海面|沉船|暗礁|岛屿|副本|秘境|海兽|传闻|打听|情报|风声|货|改装|升级|配件|装备|模块|船体|序列|途径|职业|见闻|拾荒|寻宝|出航|航行|观察|翻找|查访|巡视|打探|海面|近海|交易|摊|修船|遗迹|石窟|木梁|逛|散步|挑|买|书店|夜市|咖啡|画室|工坊|暗房|诊所|收音机|电台|物资|囤货|药店|街区|走廊|窗外|滤芯|路障|集结/;
const SPOILER_TAG_SET = new Set([
  'spoiler', 'late_game', 'secret',
  '神祇', '地海组织', '收容物', '中级势力', '章节人物', '榜单求生者', '异族', '阶位说明',
]);
const HIGH_TIER_SPOILER_RE = /(?:[3-9]|1[0-9])\s*[阶星级]|(?:三|四|五|六|七|八|九|十)阶|至高神器|神话级?|终焉|灭世|创世|原初之海|原初世界|旧神|古神|深渊|SCP-\d|O5-\d/i;

/**
 * 统一早期防剧透判定：保护探索抽样与判官/主持递素材通道，避免前 15 天提前透出高阶/后期大区设定。
 */
export function isEarlyGameSpoiler(entry, runtimeState) {
  if (!entry) return false;
  if ((entry.tags ?? []).some(t => SPOILER_TAG_SET.has(t))) return true;
  const isEarlyStage = (Number(runtimeState?.time) || 0) < 21600;
  if (isEarlyStage && entry.family === 'fact' && entry.initialVisibility?.scope === 'world_only') {
    const head = `${entry.title ?? ''} ${String(entry.text ?? '').slice(0, 180)}`;
    if (HIGH_TIER_SPOILER_RE.test(head)) return true;
  }
  return false;
}

const TOPIC_CATEGORY_HINTS = [
  { re: /海兽|掠食|血月|怪物|黑影|暗影|鱼|水下/, tags: ['海兽'] },
  { re: /沉船|副本|遗迹|石窟|秘境|暗礁|浅滩/, tags: ['副本', '海兽'] },
  { re: /改装|修船|船体|木梁|篷布|升船|升级|模块|船骨|打捞|工具|武器|装备|换|摊|货/, tags: ['船体模块', '装备'] },
  { re: /岛|远海|未知海面|出航|航行|海鸟|资源|漂流/, tags: ['岛屿', '副本', '海兽'] },
  { re: /序列|途径|魔药|超凡|职业|晋升|传闻|打听|势力|情报/, tags: ['职业路径', '岛屿', '装备'] },
];

const topicTags = new Set(TOPIC_CATEGORY_HINTS.flatMap(h => h.tags));

function explorationGroups(book) {
  if (book.exploration) return book.exploration;
  const groups = new Map();
  for (const e of book.sorted) {
    if (e.family !== 'fact' || e.mode !== 'smart' || !e.discoverableBy.length || e.discoverableBy.includes('locked')
      || e.excludeRoles?.includes('arbiter') || isEarlyGameSpoiler(e, { time: 21600 })) continue;
    const earlyBlocked = isEarlyGameSpoiler(e, { time: 0 });
    const earlySafe = e.tags.includes('early_safe');
    const topics = e.tags.filter(t => topicTags.has(t)).sort();
    const gate = book.bucketOf.get(e)?.gate;
    const key = JSON.stringify([earlyBlocked, earlySafe, topics, gate?.phase, gate?.requires, gate?.blocks, gate?.timeWindow,
      gate?.requiresLedger, gate?.requiresClocks]);
    let group = groups.get(key);
    if (!group) groups.set(key, group = { items: [], categories: new Set(), topics, earlyBlocked, earlySafe, gate });
    group.items.push(e);
    group.categories.add(e.tags[0] ?? e.family);
  }
  return book.exploration = [...groups.values()];
}

export function sampleExplorationCandidates(library, runtimeState, { inputText = '', maxItems = 2, excludeIds = [] } = {}) {
  const raw = String(inputText ?? '').trim();
  if (!raw || !EXPLORE_OR_INQUIRE_RE.test(raw)) return [];

  const excludeSet = new Set(excludeIds);
  const playerKnown = runtimeState.acquiredKnowledge?.player ?? {};
  const isEarlyStage = (Number(runtimeState.time) || 0) < 21600; // 前 15 天严控高阶剧透
  const preferredTags = new Set();
  for (const h of TOPIC_CATEGORY_HINTS) {
    if (h.re.test(raw)) {
      for (const t of h.tags) preferredTags.add(t);
    }
  }

  const book = bookFor(library);
  const check = createEntryEligibility(library, runtimeState);
  const groups = explorationGroups(book);
  const closed = new Set(book.buckets.filter(bucket => bucket.gate && !check(bucket.gate).ok));
  if (!book.gated.length && closed.size === book.buckets.length) return [];
  const hits = book.relevance.matches(raw.toLowerCase());
  const eligible = [];
  const add = (entry, score) => {
    if (excludeSet.has(entry.id) || playerKnown[entry.id] || !check(entry).ok) return -1;
    // 确定性伪随机扰动（按 turn + entry.id 哈希），让连续探索轮自然轮转不同同档素材而不重复
    let h = (Number(runtimeState.turn) || 0) * 2654435761;
    for (let i = 0; i < entry.id.length; i++) {
      h = Math.imul(h ^ entry.id.charCodeAt(i), 16777619);
    }
    const jitter = (h >>> 0) % 23;
    eligible.push({ entry, score: score + jitter });
    return jitter;
  };
  // 相关性非零的项全部参与排序。余项按固定加分分组，组内按 ID 升序；已有足够不同类别
  // 达到扰动上限 22 后，后续项绝不可能赢得类别首位或补位，同分也一定排在后面。
  for (const e of hits) {
    if (closed.has(book.bucketOf.get(e))) continue;
    if (e.family !== 'fact' || e.mode !== 'smart' || !e.discoverableBy.length || e.discoverableBy.includes('locked')
      || e.excludeRoles?.includes('arbiter') || isEarlyGameSpoiler(e, runtimeState)) continue;
    add(e, scoreRelevanceForPreselect(e, raw) + (e.tags.some(t => preferredTags.has(t)) ? 35 : 0)
      + (e.tags.includes('early_safe') ? 15 : 0));
  }
  for (const group of groups) {
    if ((isEarlyStage && group.earlyBlocked) || (group.gate && !check(group.gate).ok)) continue;
    const base = (group.topics.some(t => preferredTags.has(t)) ? 35 : 0) + (group.earlySafe ? 15 : 0);
    const topCategories = new Set();
    let atCeiling = 0;
    for (const e of group.items) {
      if (hits.has(e)) continue;
      if (add(e, base) === 22) {
        atCeiling++;
        topCategories.add(e.tags[0] ?? e.family);
      }
      if (eligible.length > maxItems * 2 && atCeiling >= maxItems
        && topCategories.size >= Math.min(maxItems, group.categories.size)) break;
    }
  }

  if (eligible.length === 0) return [];
  eligible.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));

  // 尽量选不同类别的 2 条，丰富场景质感
  const picked = [];
  const usedCats = new Set();
  for (const row of eligible) {
    if (picked.length >= maxItems) break;
    const cat = row.entry.tags[0] ?? row.entry.family;
    if (picked.length > 0 && usedCats.has(cat) && eligible.length > maxItems * 2) continue;
    picked.push(row.entry);
    usedCats.add(cat);
  }
  if (picked.length < maxItems) {
    for (const row of eligible) {
      if (picked.length >= maxItems) break;
      if (picked.some(p => p.id === row.entry.id)) continue;
      picked.push(row.entry);
    }
  }

  return picked.map(e => ({
    id: e.id,
    title: e.title,
    tags: e.tags,
    summary: String(e.text ?? '').replace(/\s+/g, ' ').slice(0, 140),
  }));
}

/**
 * 返回指定视角有权读取的当前有效（status === 'active'）运行时动态世界条目。
 * 严守视域隔离；已过时（superseded）条目仅归档留痕，默认不参与日常召回。
 */
export function getActiveDynamicEntriesForViewer(runtimeState, viewer) {
  const out = [];
  for (const d of Object.values(runtimeState.dynamicEntries ?? {})) {
    if (!d || d.status !== 'active') continue;
    const pseudo = { id: d.id, initialVisibility: d.visibility ?? { scope: 'world_only', actorIds: [] } };
    if (!canViewerReadEntry(pseudo, runtimeState, viewer)) continue;
    out.push(d);
  }
  return out.sort((a, b) => (b.updatedAtTurn ?? 0) - (a.updatedAtTurn ?? 0) || a.id.localeCompare(b.id));
}

/**
 * 按话题检索指定视角可见的当前有效动态世界条目（0 模型成本、已过时条目自动跳过）。
 */
export function searchDynamicEntriesForViewer(runtimeState, viewer, query, { limit = 3, minScore = 24 } = {}) {
  const active = getActiveDynamicEntriesForViewer(runtimeState, viewer);
  if (active.length === 0) return [];
  const raw = String(query ?? '').trim();
  if (!raw) return active.slice(0, limit);
  const scored = active
    .map(entry => ({ entry, score: scoreRelevanceForPreselect(entry, raw) }))
    .filter(row => row.score >= minScore)
    .sort((a, b) => b.score - a.score || (b.entry.updatedAtTurn ?? 0) - (a.entry.updatedAtTurn ?? 0) || a.entry.id.localeCompare(b.entry.id));
  return scored.slice(0, limit).map(r => r.entry);
}

/**
 * 底档按里程碑顺序或所在态度轨道累积解锁；投影与本人自查共用此门控。
 */
export function isDossierItemRevealed(item, character, runtimeState) {
  if (!item.revealMinStage) return true;
  const milestone = (character?.stages ?? []).find(stage => stage.kind === 'milestone' && stage.id === item.revealMinStage);
  if (milestone) {
    const effective = resolveEffectiveCharacter(character, runtimeState);
    return effective?.activeStageOrder != null && effective.activeStageOrder >= milestone.order;
  }

  const actorRuntime = runtimeState?.actors?.[character?.id] ?? runtimeState?.roamingActors?.[character?.id]?.runtime;
  return (character?.growth?.attitudeTracks ?? []).some(track => {
    const stageIds = track.stages.map(stage => typeof stage === 'string' ? stage : stage.id);
    const attitude = actorRuntime?.attitudes?.[track.targetId];
    const currentStage = typeof attitude === 'string' ? attitude : (attitude?.stage ?? track.initialStage);
    const currentStageId = typeof currentStage === 'string' ? currentStage : currentStage?.id;
    const minIdx = stageIds.indexOf(item.revealMinStage);
    const curIdx = stageIds.indexOf(currentStageId);
    return minIdx !== -1 && curIdx >= minIdx;
  });
}

// 在场与离屏的日常表演只读班次，选做动作及其后果由单独的决策流程处理。
export function projectScheduleSlot({ id, atMinute, intent, locationId, repeatDaily }) {
  return { id, atMinute, intent, locationId, ...(repeatDaily ? { repeatDaily: true } : {}) };
}

/**
 * 为某位在场/焦点人物投影其受权个人包（[初始]稳定核 + 场景相关条件底档 + [路径]成长态）。
 * 绝不向无关岗位暴露，未出场角色绝不调用此函数塞入全局包。
 */
export function buildActorPrivateProjection(library, runtimeState, actorId, inputText = '') {
  const fixedChar = library.index.charactersById.get(actorId);
  const roamingChar = runtimeState.roamingActors?.[actorId];
  const actorRuntime = runtimeState.actors?.[actorId] ?? roamingChar?.runtime;
  if (!fixedChar && !roamingChar) return null;

  const effective = fixedChar ? resolveEffectiveCharacter(fixedChar, runtimeState) : null;
  const baseCore = effective ? effective.core : roamingChar.core;
  const allDossier = fixedChar ? fixedChar.dossier : (roamingChar.dossier ?? []);
  const subjectDossier = allDossier.filter(item => item.use !== 'world' && isDossierItemRevealed(item, fixedChar ?? roamingChar, runtimeState));

  // 稳定核常驻；条件底档按输入关键词/标签选择性注入，其余留给本人用 dossier.read 按需自查
  const lowerInput = String(inputText ?? '').toLowerCase();
  const matchedDossier = [];
  const availableDossierCatalog = [];

  for (const item of subjectDossier) {
    const isHit = lowerInput && (
      item.tags.some(t => lowerInput.includes(t.toLowerCase())) ||
      item.scope.split(/[、，,\s/]+/).some(tok => tok.length >= 2 && lowerInput.includes(tok.toLowerCase()))
    );
    if (isHit) {
      matchedDossier.push({
        dimension: item.dimension,
        slotId: item.slotId,
        status: item.status,
        tag: item.tag,
        scope: item.scope,
        text: item.text,
        ...(item.layer ? { layer: item.layer } : {}),
      });
    } else {
      availableDossierCatalog.push({
        dimension: item.dimension,
        slotId: item.slotId,
        status: item.status,
        scope: item.scope,
        ...(item.layer ? { layer: item.layer } : {}),
      });
    }
  }

  // NPC 人物张力（tensions）仅在对方同场或在输入中被提及（按 id/姓名/别名匹配）时按需注入
  const activeTensions = {};
  const presentSet = new Set(runtimeState?.present ?? []);
  for (const [targetId, desc] of Object.entries(effective?.tensions ?? {})) {
    if (targetId === 'player' || presentSet.has(targetId)) {
      activeTensions[targetId] = desc;
      continue;
    }
    if (!lowerInput) continue;
    const targetFixed = library.index.charactersById.get(targetId);
    const targetEffective = targetFixed ? resolveEffectiveCharacter(targetFixed, runtimeState) : null;
    const targetRoam = runtimeState?.roamingActors?.[targetId];
    const namesToCheck = [
      targetId,
      targetFixed?.name,
      targetRoam?.name,
      ...(targetEffective?.aliases ?? []),
    ].filter(v => typeof v === 'string' && v.trim().length >= 2);
    if (namesToCheck.some(token => lowerInput.includes(token.toLowerCase()))) {
      activeTensions[targetId] = desc;
    }
  }

  const day = Math.floor(Math.max(0, runtimeState.time) / 1440);
  const done = new Set(actorRuntime?.scheduleDone ?? []);
  const schedule = (fixedChar?.schedule ?? [])
    .filter(slot => !done.has(slot.repeatDaily ? `${slot.id}@d${day}` : slot.id))
    .map(projectScheduleSlot);
  const pastStages = effective?.pastStages ?? [];
  return {
    id: actorId,
    name: fixedChar ? fixedChar.name : roamingChar.name,
    ...(effective?.aliases?.length ? { aliases: effective.aliases } : {}),
    core: { ...baseCore },
    ...(effective?.activeStageId ? { activeStage: { id: effective.activeStageId, label: effective.activeStageLabel } } : {}),
    ...(effective?.activeOverlays?.length ? { activeOverlays: effective.activeOverlays } : {}),
    ...(pastStages.length ? {
      pastStages,
      pastStagesDiscipline: '以下过往阶段已经翻篇：你清楚记得那段经历，但当时特有的口癖、旧心境与执念已经淡去，请只按当下的状态与想法回应眼前之事。',
    } : {}),
    ...(Object.keys(activeTensions).length ? { tensions: activeTensions } : {}),
    currentState: actorRuntime ? {
      locationId: actorRuntime.locationId,
      condition: actorRuntime.condition,
      goals: [...(effective?.goals ?? actorRuntime.goals ?? [])],
    } : null,
    schedule,
    matchedDossier,
    availableDossierCatalog,
    growthState: actorRuntime ? {
      // 演员动态尾仅携带当前阶段与最近 3 条态度演变依据，避免长局数百轮态度流水账无限膨胀
      attitudes: Object.fromEntries(
        Object.entries(actorRuntime.attitudes ?? {}).map(([k, v]) => [
          k,
          { stage: v.stage, recentHistory: (v.history ?? []).slice(-3) },
        ]),
      ),
      learned: [...(actorRuntime.learned ?? [])],
      arcsTriggered: [...(actorRuntime.arcsTriggered ?? [])],
      recentGrowthLog: (actorRuntime.growthLog ?? []).slice(-6),
    } : null,
    growthRules: fixedChar ? structuredClone(fixedChar.growth) : null,
  };
}

const emptyKnowledge = { completedEvents: [], acquiredKnowledge: {} };

function roleCatalog(book, viewer, activeBuckets, activeGated, acquired, injected, readable) {
  const facts = [], priority = [], categories = [], changes = new Map();
  // The actor also carries a personal dossier, schedule and growth tracks.
  const maxInline = viewer.role === 'actor' ? 32 : 40;
  const initiallyReadable = e => (viewer.role === 'host' || isRoleAllowed(e, viewer.role))
    && canViewerReadEntry(e, emptyKnowledge, viewer);
  const count = (category, n) => changes.set(category, (changes.get(category) ?? 0) + n);
  let total = 0;
  for (const bucket of activeBuckets) {
    const sample = bucket.entries[0];
    if (!initiallyReadable(sample)) continue;
    total += bucket.entries.length;
    if (sample.family !== 'fact') {
      for (const e of bucket.entries) if (!injected.has(e)) priority.push(e);
      continue;
    }
    categories.push(bucket.categories);
    let seen = 0;
    for (const e of bucket.entries) {
      if (injected.has(e)) continue;
      facts.push(e);
      if (++seen >= maxInline) break;
    }
  }
  for (const e of injected) {
    if (!book.bucketOf.has(e) || !initiallyReadable(e)) continue;
    total--;
    if (e.family === 'fact') count(e.tags[0] ?? e.family, -1);
  }
  const unlocked = acquired.filter(e => book.bucketOf.has(e) && !initiallyReadable(e));
  for (const e of [...activeGated, ...unlocked]) {
    if (injected.has(e) || !readable(e)) continue;
    total++;
    if (e.family === 'fact') {
      facts.push(e);
      count(e.tags[0] ?? e.family, 1);
    } else priority.push(e);
  }
  priority.sort(byId);
  const rulesCatalog = priority.filter(e => e.family === 'rules').map(toCatalogItem);
  if (total <= maxInline) return { catalog: [...priority, ...facts].sort(byId).map(toCatalogItem), rulesCatalog };
  const inlineFacts = facts.sort(byId).slice(0, Math.max(0, maxInline - priority.length));
  for (const e of inlineFacts) count(e.tags[0] ?? e.family, -1);
  const catalog = [...priority, ...inlineFacts].map(toCatalogItem);
  return { catalog, rulesCatalog, catalogOverflow: {
    totalAvailable: total, inlineCount: catalog.length, omittedCount: total - catalog.length,
    get omittedByCategory() {
      const counts = new Map(changes);
      for (const bucket of categories) {
        for (const [category, n] of bucket) counts.set(category, (counts.get(category) ?? 0) + n);
      }
      return [...counts].filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b))
        .map(([category, n]) => `${category}(${n})`);
    },
    hint: '完整大设定库已省略内联目录，请按需调用 setting.search / setting.grep / setting.list 精准检索。',
  } };
}

// 作者可让同地的背景人物暂不入镜；已有席位不是跨地点的通行证。
export function presentAtLocation(state, locationId = state.locationId, seats = state.present) {
  const selected = new Set(seats);
  const here = actor => actor?.locationId === locationId && (actor.localPoint ?? '') === (state.localPoint ?? '');
  const fixed = [...selected].filter(id => here(state.actors?.[id]));
  const roaming = Object.values(state.roamingActors ?? {})
    .filter(r => here(r.runtime) && (!state.contactVersion || selected.has(r.id)))
    .sort((a, b) => (b.runtime.lastInteractionAtMinute ?? 0) - (a.runtime.lastInteractionAtMinute ?? 0) || a.id.localeCompare(b.id))
    .map(r => r.id);
  return [...new Set([...fixed, ...roaming])];
}

/**
 * 步骤 0：代码层 0 模型确定性预解析。
 * 返回五人团队（主持、判官、在场演员、主笔、场记）各自合法的必读上下文与可检索目录，以及完整诊断 trace。
 */
export function resolveTurnContext(library, runtimeState, { inputText = '', previousText = '', activeActorIds, deferActors = false } = {}) {
  const effectivePresentIds = presentAtLocation(runtimeState);
  runtimeState = { ...runtimeState, present: effectivePresentIds };
  const activeBuckets = [], closed = new Map();
  const book = bookFor(library);
  const byEntryId = id => library.index.entriesById.get(id);
  const { check, lost, inactive } = selectExclusiveEntries(library, runtimeState);
  const exceptions = individualBlocks(library, runtimeState, check);
  let closedCount = 0;
  for (const bucket of book.buckets) {
    const gate = bucket.gate && check(bucket.gate);
    if (!gate || gate.ok) activeBuckets.push(bucket);
    else {
      closed.set(bucket, gate.reason);
      closedCount += bucket.entries.length;
    }
  }
  const individual = new Set();
  for (const [entry, reason] of exceptions) {
    if (closed.has(book.bucketOf.get(entry))) continue;
    individual.add(entry);
    inactive.set(entry, reason);
  }
  const filteredCount = closedCount + inactive.size + lost.size;
  const activeCount = library.index.allEntries.length - filteredCount;
  const active = e => e && !closed.has(book.bucketOf.get(e)) && !inactive.has(e) && !lost.has(e);
  const activeGated = book.gated.filter(active);

  // 每个关闭桶已按作者顺序排好；求前 N 个原因只需取各桶前 N 项。
  function filteredRows(limit) {
    const rows = [...inactive.keys()];
    for (const bucket of closed.keys()) {
      for (let i = 0; i < Math.min(limit, bucket.sourceOrder.length); i++) rows.push(bucket.sourceOrder[i]);
    }
    rows.sort((a, b) => book.order.get(a) - book.order.get(b));
    const details = rows.slice(0, limit).map(e => ({ id: e.id,
      reason: exceptions.get(e) ?? inactive.get(e) ?? closed.get(book.bucketOf.get(e)) }));
    for (const [entry, reason] of lost) {
      if (details.length >= limit) break;
      details.push({ id: entry.id, reason });
    }
    return details;
  }

  // 硬入选（constant + 命中硬 triggers）+ links 确定性 BFS 级联
  function sourcesFor(text) {
    const sources = new Map();
    if (!activeCount) return sources;
    const queue = [];
    const candidates = [...book.constants, ...book.triggerCandidates(runtimeState, text)].filter(active).sort(byRank);
    for (const entry of candidates) {
      if (entry.mode === 'constant') {
        sources.set(entry.id, 'constant');
      } else if (matchesHardTriggers(entry, runtimeState, text)) {
        sources.set(entry.id, 'trigger');
        queue.push({ entry, depth: 0 });
      }
    }
    let linkedCount = 0;
    for (const { entry: current, depth } of queue) {
      if (depth >= 2 || linkedCount >= 8) continue;
      for (const linkedId of current.links) {
        if (linkedCount >= 8) break;
        if (sources.has(linkedId)) continue;
        const target = byEntryId(linkedId);
        if (!active(target)) continue; // 关联项自身未通过门控，不得越门拉入
        sources.set(linkedId, `link:${current.id}`);
        linkedCount += 1;
        queue.push({ entry: target, depth: depth + 1 });
      }
    }
    return sources;
  }
  const mandatorySources = sourcesFor(inputText);
  const previous = String(previousText ?? '').trim().toLowerCase().slice(-120);
  const relevant = text => activeCount ? book.relevance.matches(`${String(text ?? '').trim().toLowerCase()} ${previous}`) : new Set();
  const directHits = relevant(inputText);

  // 按角色与视角权限切片（按固定 id 稳定排序 catalog，保提示词缓存稳定）
  const buildRoleView = (viewer, { includeText = true, enablePreselect = false, observedText = inputText } = {}) => {
    const sources = observedText === inputText ? mandatorySources : sourcesFor(observedText);
    const required = [];
    const preselected = [];
    const injected = new Set(individual);
    const readable = e => active(e) && (viewer.role === 'host' || isRoleAllowed(e, viewer.role))
      && canViewerReadEntry(e, runtimeState, viewer);
    const known = acquiredEntries(library, runtimeState, viewer).filter(readable);
    const nominations = new Set(includeText ? [...sources.keys()].map(byEntryId) : []);
    if (includeText) for (const e of known) nominations.add(e);
    for (const entry of [...nominations].filter(readable).sort(byRank)) {

      const acquired = getAcquiredRecordForViewer(runtimeState, viewer, entry.id);
      const sameScene = viewer.role !== 'actor' || runtimeState.present.includes(viewer.actorId);
      let source = sources.get(entry.id);
      if (acquired && entry.initialVisibility.scope !== 'public' && entry.mode !== 'constant') {
        source = matchesHardTriggers(entry, runtimeState, observedText) ? 'trigger'
          : (sameScene && (acquired.sameSceneInjections ?? 0) < 3 ? 'acquired_recent' : null);
      }
      if (source && includeText) {
        required.push({ ...toFullItem(entry, source, acquired), ...(entry.links.length ? { relatedCatalog: buildOneHopPointerCatalog(library, entry, runtimeState, viewer, check) } : {}) });
        injected.add(entry);
      }
    }

    const preselectedIds = new Set();
    if (enablePreselect && includeText && (inputText || previousText)) {
      const enriched = expandAliases(inputText, library, runtimeState);
      const hits = enriched === inputText ? directHits : relevant(enriched);
      const allowed = e => readable(e) && !injected.has(e) && e.mode === 'smart' && !getAcquiredRecordForViewer(runtimeState, viewer, e.id);
      const candidates = new Set([...hits].filter(allowed));
      for (const e of hits) if (candidates.has(e)) {
        for (const id of e.links) if (allowed(byEntryId(id))) candidates.add(byEntryId(id));
      }
      for (const entry of rankSmartEntries([...candidates], enriched, previousText, library, runtimeState, 3, 30)) {
        preselected.push(toFullItem(entry, 'preselected'));
        preselectedIds.add(entry.id);
        injected.add(entry);
      }
    }

    const allInjected = [...required, ...preselected];
    return {
      required: allInjected,
      preselectedIds: [...preselectedIds],
      requiredIds: allInjected.map(r => r.id),
      acquiredKnowledgeIndex: known.filter(e => !injected.has(e) && getAcquiredRecordForViewer(runtimeState, viewer, e.id))
        .sort(byRank).map(e => {
          const record = getAcquiredRecordForViewer(runtimeState, viewer, e.id);
          return { id: e.id, title: e.title, reliability: record.reliability, ...pendingKnowledgeOrigin(record) };
        }),
      ...roleCatalog(book, viewer, activeBuckets, activeGated, known, injected, readable),
    };
  };

  // 1. 主持（Host）：只给轻目录，0 全文，0 人物底档
  const hostView = {
    location: library.index.locationsById.get(runtimeState.locationId) ?? null,
    time: runtimeState.time,
    phase: runtimeState.phase,
    present: effectivePresentIds.map(id => {
      const fixed = library.index.charactersById.get(id);
      const roam = runtimeState.roamingActors?.[id];
      return {
        id,
        name: fixed?.name ?? roam?.name ?? id,
        ...(roam && !fixed ? { isRoaming: true } : {}),
      };
    }),
    ...buildRoleView({ role: 'host' }, { includeText: false }),
  };

  // 当前地点的物理痕迹（按地点隔离，未衰减，最多 3 条）
  const currentTurnNum = Number(runtimeState?.turn) || 0;
  const activeLocationTraces = Array.isArray(runtimeState?.sceneTraces?.[runtimeState.locationId])
    ? runtimeState.sceneTraces[runtimeState.locationId]
      .filter(item => (item?.localPoint ?? '') === (runtimeState.localPoint ?? ''))
      .filter(item => item && typeof item.text === 'string' && item.text.trim() && (item.expiresAtWorldMinutes !== undefined ? item.expiresAtWorldMinutes > runtimeState.time : (Number(item.expiresAtTurn) || 0) > currentTurnNum))
      .slice(-3)
      .map(item => ({ id: item.id, text: item.text }))
    : [];

  // 2. 判官（Arbiter = 世界意志）：世界真相视角 + 在场人物聚焦投影（含 use:'world' 槽）+ 必读规则/事件原文 + 可查目录
  const arbiterFocusIds = activeActorIds ? [...new Set([...effectivePresentIds, ...activeActorIds])] : [...effectivePresentIds];
  const arbiterPresentCharacters = buildArbiterPresentCharactersProjection(library, runtimeState, arbiterFocusIds, inputText);
  const arbiterView = {
    location: library.index.locationsById.get(runtimeState.locationId) ?? null,
    time: runtimeState.time,
    phase: runtimeState.phase,
    present: [...effectivePresentIds],
    ...(arbiterPresentCharacters.length ? { presentCharacters: arbiterPresentCharacters } : {}),
    ...(activeLocationTraces.length ? { sceneTraces: activeLocationTraces } : {}),
    ...buildRoleView({ role: 'arbiter' }, { includeText: true, enablePreselect: true }),
  };

  // 3. 演员（Actors）：只为当前在场（含当地动态路人）或显式指定的焦点人物装配私有包，未出场人物 0 字节进入全局
  const targetActors = activeActorIds ? [...new Set(activeActorIds)] : [...effectivePresentIds];
  const actorViews = {};
  // 主持分发原话后才做演员关键词命中，沿用同一份已过门控的条目池。
  function actorViewFor(actorId, observedText) {
    if (!targetActors.includes(actorId)) return null;
    const privateProfile = buildActorPrivateProjection(library, runtimeState, actorId, observedText);
    if (!privateProfile) return null;
    return {
      ...privateProfile,
      ...(activeLocationTraces.length && effectivePresentIds.includes(actorId) ? { sceneTraces: activeLocationTraces } : {}),
      knowledge: buildRoleView({ role: 'actor', actorId }, { observedText }),
    };
  }
  if (!deferActors) for (const actorId of targetActors) {
    const view = actorViewFor(actorId, inputText);
    if (view) actorViews[actorId] = view;
  }

  // world_only 命中条目若声明了 observableClue，仅向主笔投影纯表象观察线索（surfaceClues），绝不透出条目真相原文
  const surfaceClues = [];
  const clueCandidates = new Set([...mandatorySources.keys()].map(byEntryId));
  for (const e of directHits) if (active(e) && e.observableClue) clueCandidates.add(e);
  for (const e of book.clueLocations.get(runtimeState.locationId) ?? []) clueCandidates.add(e);
  for (const entry of [...clueCandidates].filter(active).sort(byRank)) {
    if (entry.excludeRoles?.includes('narrator')) continue;
    if (entry.initialVisibility?.scope !== 'world_only') continue;
    if (!entry.observableClue) continue;
    if (canViewerReadEntry(entry, runtimeState, { role: 'narrator' })) continue;
    const hitByTriggerOrLink = mandatorySources.has(entry.id);
    const hitByRelevance = scoreRelevanceForPreselect(entry, inputText, previousText) >= 30;
    const hitByLocation = Boolean(runtimeState.locationId && entry.triggers?.locations?.includes(runtimeState.locationId));
    if (hitByTriggerOrLink || hitByRelevance || hitByLocation) {
      surfaceClues.push({ id: entry.id, clue: entry.observableClue });
      if (surfaceClues.length >= 3) break;
    }
  }

  // 4. 主笔（Narrator）：开场/纯净笔法 + 仅玩家「初始 ∪ 动态已获知」视角
  const narratorView = {
    world: {
      title: library.world.title,
      premise: library.world.premise,
      styleGuide: library.world.styleGuide,
      paragraphSpec: library.world.paragraphSpec,
    },
    location: library.index.locationsById.get(runtimeState.locationId) ?? null,
    time: runtimeState.time,
    phase: runtimeState.phase,
    present: hostView.present,
    ...(activeLocationTraces.length ? { sceneTraces: activeLocationTraces } : {}),
    ...(surfaceClues.length ? { surfaceClues } : {}),
    ...buildRoleView({ role: 'narrator' }, { includeText: true }),
  };

  const traceFields = {
    totalEntries: library.index.allEntries.length,
    activeCount,
    mandatoryCount: mandatorySources.size,
    loadedActorIds: Object.keys(actorViews),
  };
  const linksExpanded = [...mandatorySources.entries()]
    .filter(([, src]) => src.startsWith('link:'))
    .map(([id, src]) => ({ id, from: src.slice(5) }));
  let fullRows, compact;
  const context = {
    // 只有显式诊断才需要物化整份列表；事件和存盘使用 compactTrace。
    get activeEntryIds() {
      book.ranked ??= [...library.index.allEntries].sort(byRank);
      return book.ranked.filter(active).map(e => e.id);
    },
    mandatoryEntryIds: [...mandatorySources.keys()],
    host: hostView,
    arbiter: arbiterView,
    actors: actorViews,
    ...(deferActors ? { actorViewFor } : {}),
    narrator: narratorView,
    trace: {
      ...traceFields,
      get filteredOut() { return fullRows ??= filteredRows(filteredCount); },
      linksExpanded,
    },
  };
  return Object.defineProperty(context, 'compactTrace', {
    get() {
      return compact ??= { ...traceFields, filteredOut: filteredRows(64), linksExpanded,
        ...(filteredCount > 64 ? { filteredOutCount: filteredCount, filteredOutTruncated: true } : {}) };
    },
  });
}

// Living-World v3：固定受权工具集（只读检索四工具 + 场记受控落账三工具）。
// 核心铁律：检索命中 ≠ 允许披露；所有只读工具强制绑定调用者视角鉴权；所有写工具返回新态，绝不修改原作品底本。

import {
  VALID_DISCOVERABLE_BY,
  VALID_RELIABILITIES,
  normalizeDossierEntry,
  searchIndexFor,
  meetsStateRequirements,
} from './schema.mjs';
import { arbiterEventDefinition, canViewerReadEntry, createEntryEligibility, individualBlocks, isEntryEligible, isEarlyGameSpoiler, getAcquiredRecordForViewer, isDossierItemRevealed, buildOneHopPointerCatalog, presentAtLocation } from './resolver.mjs';
import { acquiredEntries, bookFor } from './indexed-book.mjs';

function failResult(code, message, extra = {}) {
  return { ok: false, code, message, ...extra };
}

function catalogOnly() {
  return failResult('ACCESS_DENIED', '主持只可查看设定轻目录');
}

function dynamicEntryToView(d) {
  return {
    id: d.id,
    title: d.title,
    family: 'fact',
    tags: Array.isArray(d.tags) ? d.tags : [],
    text: d.text,
    when: '运行时动态演进条目',
    priority: 75,
    initialVisibility: d.visibility ?? { scope: 'world_only', actorIds: [] },
    isDynamic: true,
    reliability: d.reliability ?? 'verified',
    status: d.status ?? 'active',
  };
}

function readableCandidates(entries, runtimeState, viewer, { family, tag }, check) {
  const result = [];
  for (const entry of entries) {
    if (family && entry.family !== family) continue;
    if (tag && !entry.tags.includes(tag)) continue;
    const acquired = getAcquiredRecordForViewer(runtimeState, viewer, entry.id);
    // 已个人获知的条目（含轮回保留的前世亲见记忆）即使本世尚未进入对应阶段也允许本人读取，并标注待复核
    if (!acquired && !check(entry).ok) continue;
    if (!canViewerReadEntry(entry, runtimeState, viewer)) continue;
    result.push(entry);
  }
  if (!family || family === 'fact') {
    for (const rawDyn of Object.values(runtimeState.dynamicEntries ?? {})) {
      if (!rawDyn) continue;
      if (rawDyn.status !== 'active') continue;
      const dyn = dynamicEntryToView(rawDyn);
      if (tag && !dyn.tags.includes(tag)) continue;
      if (!canViewerReadEntry(dyn, runtimeState, viewer)) continue;
      result.push(dyn);
    }
  }
  return result;
}

function listPage(library, state, viewer, family, tag, offset, limit) {
  const book = bookFor(library);
  const initial = { acquiredKnowledge: {}, completedEvents: [] };
  const check = createEntryEligibility(library, state);
  const granted = acquiredEntries(library, state, viewer).filter(e => book.bucketOf.has(e)
    && (!canViewerReadEntry(e, initial, viewer) || !check(e).ok));
  const extra = readableCandidates([...book.gated, ...granted], state, viewer, { family, tag }, check);
  const runs = [];
  const available = new Set();
  for (const bucket of book.buckets) {
    const sample = bucket.entries[0];
    if ((family && sample.family !== family) || !canViewerReadEntry(sample, initial, viewer)
      || (bucket.gate && !check(bucket.gate).ok)) continue;
    const rows = tag ? bucket.tags.get(tag) : bucket.list;
    if (rows) { runs.push(rows); available.add(bucket); }
  }
  const exceptions = individualBlocks(library, state, check);
  let total = runs.reduce((n, rows) => n + rows.length, extra.length);
  for (const e of exceptions.keys()) {
    if (available.has(book.bucketOf.get(e)) && (!tag || e.tags.includes(tag))) total--;
  }
  // 限制各有序段参与归并的深度，total 包含所有授权命中，翻页不丢同优先级的作者顺序。
  const end = offset + limit;
  const depth = end < 0 || offset < 0 ? total : end;
  const eligible = runs.flatMap(rows => rows.slice(0, depth + exceptions.size)).filter(e => !exceptions.has(e));
  const slice = eligible.concat(extra).sort(book.listOrder).slice(offset, end);
  return { total, slice };
}

function literalPostings(postings, lower) {
  let shortest = postings.get(lower.slice(0, 2)) ?? [];
  for (let i = 1; i < lower.length - 1 && shortest.length; i++) {
    const rows = postings.get(lower.slice(i, i + 2)) ?? [];
    if (rows.length < shortest.length) shortest = rows;
  }
  return shortest;
}

function extractSearchBigrams(q) {
  const terms = new Set();
  // 英文/数字/下划线标识符保持整体（避免 yy_player_app_secret 被拆出通用词 app 误命中）
  for (const tok of q.split(/[\s,，、。；;：:?!？！（）()【】\[\]「」“”"'/·]+/)) {
    if (tok.length < 2) continue;
    terms.add(tok);
    // 仅对连续中文汉字串提取滑动 2-gram（i += 1）
    const cjkRuns = tok.match(/[\u4e00-\u9fff]{3,}/g) ?? [];
    for (const run of cjkRuns) {
      for (let i = 0; i <= run.length - 2; i += 1) {
        terms.add(run.slice(i, i + 2));
      }
    }
  }
  return [...terms];
}

function scoreEntry(entry, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return 0;
  const titleL = entry.title.toLowerCase();
  const hintL = String(entry.agentHint ?? '').toLowerCase();
  const textL = entry.text.toLowerCase();
  let score = 0;
  if (entry.id.toLowerCase() === q) score += 140;
  if (titleL.includes(q)) score += 110;
  if (entry.tags.some(t => t.toLowerCase() === q)) score += 90;
  else if (entry.tags.some(t => t.toLowerCase().includes(q))) score += 60;
  if (hintL && hintL.includes(q)) score += 48;
  if (textL.includes(q)) score += 30;

  // 滑动中文 2-gram + 英文词段打分（解决无标点长中文短语如“1级轻型梭舟升级材料”漏召）
  const tokens = extractSearchBigrams(q);
  let textHits = 0;
  for (const tok of tokens) {
    if (titleL.includes(tok)) score += 26;
    if (entry.tags.some(t => t.toLowerCase().includes(tok))) score += 16;
    if (hintL && hintL.includes(tok)) score += 14;
    if (textL.includes(tok)) {
      textHits += 1;
      if (textHits <= 5) score += 6;
    }
  }
  return score;
}

function makeHitSnippet(entry, query) {
  const q = String(query ?? '').trim().toLowerCase();
  const text = String(entry.text ?? '');
  const idx = q ? text.toLowerCase().indexOf(q) : -1;
  if (idx !== -1) {
    const start = Math.max(0, idx - 15);
    return text.slice(start, start + 68).replace(/\s+/g, ' ');
  }
  return text.slice(0, 68).replace(/\s+/g, ' ');
}

/**
 * 为指定视角（判官 / 某位演员 / 主笔）创建只读受权检索工具。
 */
export function createViewerReadTools(library, runtimeState, viewer, { alreadyInjectedIds = [], store = null, branchId } = {}) {
  const injectedSet = new Set(alreadyInjectedIds);

  return {
    list({ family, tag, offset = 0, limit = 50 } = {}) {
      const { total, slice } = listPage(library, runtimeState, viewer, family, tag, offset, limit);
      return {
        ok: true,
        total,
        offset,
        nextOffset: offset + slice.length < total ? offset + slice.length : null,
        items: slice.map(e => ({
          id: e.id,
          title: e.title,
          family: e.family,
          tags: e.tags,
          when: e.when,
          ...(e.isDynamic ? { reliability: e.reliability } : {}),
          ...(viewer.role !== 'host' && e.agentHint ? { agentHint: e.agentHint } : {}),
          injected: injectedSet.has(e.id),
        })),
      };
    },

    search({ query, family, tag, limit = 10, includeArchived = false } = {}) {
      if (viewer.role === 'host') return catalogOnly();
      const q = String(query ?? '').trim();
      if (!q) return failResult('INVALID_QUERY', 'query 不能为空');
      const lower = q.toLowerCase();
      const tokens = new Set(extractSearchBigrams(lower));
      const indexes = new Set();
      const { postings } = searchIndexFor(library.index.allEntries);
      if (!tokens.size || (tokens.size === 1 && tokens.has(lower))) {
        // 单个不可拆词（含 ID）只有完整子串才得分。先保留完整词平分顺序，再从最短倒排段补子串。
        for (const idx of postings.get(lower) ?? []) indexes.add(idx);
        for (const idx of literalPostings(postings, lower)) indexes.add(idx);
      } else {
        for (const token of [...tokens]) {
          for (let i = 0; i < token.length - 1; i++) tokens.add(token.slice(i, i + 2));
        }
        for (const token of tokens) for (const idx of postings.get(token) ?? []) indexes.add(idx);
      }
      const staticEntries = [...indexes].map(i => library.index.allEntries[i]);
      const check = createEntryEligibility(library, runtimeState);
      const candidates = staticEntries.filter(e => (!family || e.family === family) && (!tag || e.tags.includes(tag))
        && (getAcquiredRecordForViewer(runtimeState, viewer, e.id) || check(e).ok)
        && canViewerReadEntry(e, runtimeState, viewer));
      const dynamic = Object.values(runtimeState.dynamicEntries ?? {}).filter(e => e.status === 'active');
      if (includeArchived) {
        dynamic.push(...(runtimeState.pendingArchives ?? []).filter(e => e.kind === 'dynamic').map(e => e.payload));
        dynamic.push(...(store?.readArchivedEntries({ branchId, kind: 'dynamic', query: q, viewer, throughTurn: runtimeState.turn }) ?? []).filter(e => !runtimeState.dynamicEntries?.[e.itemId]).map(e => e.payload));
      }
      for (const d of dynamic) {
        const e = dynamicEntryToView(d);
        if ((!family || family === 'fact') && (!tag || e.tags.includes(tag)) && canViewerReadEntry(e, runtimeState, viewer)) candidates.push(e);
      }
      const scored = candidates
        .map(entry => ({ entry, score: scoreEntry(entry, q) }))
        .filter(row => row.score > 0)
        .sort((a, b) => b.score - a.score || b.entry.priority - a.entry.priority);
      const top = scored.slice(0, limit);
      return {
        ok: true,
        total: scored.length,
        items: top.map(({ entry, score }) => ({
          id: entry.id,
          title: entry.title,
          family: entry.family,
          tags: entry.tags,
          when: entry.when,
          ...(entry.isDynamic ? { reliability: entry.reliability } : {}),
          ...(entry.agentHint ? { agentHint: entry.agentHint } : {}),
          snippet: makeHitSnippet(entry, q),
          score,
          injected: injectedSet.has(entry.id),
        })),
      };
    },

    grep({ query, family, limit = 10 } = {}) {
      if (viewer.role === 'host') return catalogOnly();
      const q = String(query ?? '').trim();
      if (!q) return failResult('INVALID_QUERY', 'query 不能为空');
      const lowerQ = q.toLowerCase();
      const entries = library.index.allEntries;
      const nominations = literalPostings(searchIndexFor(entries).postings, lowerQ).map(i => entries[i]);
      const candidates = readableCandidates(nominations, runtimeState, viewer, { family }, createEntryEligibility(library, runtimeState))
        .sort((a, b) => b.priority - a.priority);
      const hits = [];
      for (const entry of candidates) {
        const idx = entry.text.toLowerCase().indexOf(lowerQ);
        if (idx === -1) continue;
        const start = Math.max(0, idx - 30);
        const end = Math.min(entry.text.length, idx + q.length + 30);
        hits.push({
          id: entry.id,
          title: entry.title,
          family: entry.family,
          snippet: entry.text.slice(start, end),
          ...(entry.isDynamic ? { reliability: entry.reliability } : {}),
          injected: injectedSet.has(entry.id),
        });
        if (hits.length >= limit) break;
      }
      return { ok: true, total: hits.length, items: hits };
    },

    read({ id, ids, offset = 0, limit = 4000, includeSuperseded = false, includeArchived = false } = {}) {
      if (viewer.role === 'host') return catalogOnly();
      const check = createEntryEligibility(library, runtimeState);
      const readOne = (rawId, itemOffset, itemLimit) => {
        const entryId = String(rawId ?? '').trim();
        if (!entryId) return failResult('INVALID_ID', 'id 不能为空');
        let entry = library.index.entriesById.get(entryId);
        let isDynamic = false;
        let acquired = null;
        let inactiveInCurrentWorld = false;
        if (entry) {
          acquired = getAcquiredRecordForViewer(runtimeState, viewer, entryId);
          const eligible = check(entry);
          if (!eligible.ok) {
            if (acquired) {
              inactiveInCurrentWorld = true;
            } else {
              return failResult('ENTRY_INACTIVE', `条目当前未激活或已屏蔽：${entryId}`);
            }
          }
        } else {
          const rawDyn = runtimeState.dynamicEntries?.[entryId] ?? (includeArchived
            ? (runtimeState.pendingArchives ?? []).find(e => e.kind === 'dynamic' && e.itemId === entryId)?.payload
              ?? store?.readArchivedEntries({ branchId, kind: 'dynamic', itemId: entryId, viewer, throughTurn: runtimeState.turn })[0]?.payload : null);
          if (!rawDyn) return failResult('NOT_FOUND', `不存在条目：${entryId}`);
          entry = dynamicEntryToView(rawDyn);
          isDynamic = true;
        }
        if (!canViewerReadEntry(entry, runtimeState, viewer)) {
          // 防剧透优雅降级：条目激活且声明了 rumorFallback 时返回传闻降级版，避免硬撞 ACCESS_DENIED
          if (!isDynamic && !inactiveInCurrentWorld && !entry.excludeRoles?.includes(viewer.role)
            && typeof entry.rumorFallback === 'string' && entry.rumorFallback.trim()) {
            return {
              ok: true,
              id: entry.id,
              title: entry.title,
              reliability: 'rumor',
              degradedFromAccessDenied: true,
              text: entry.rumorFallback.trim(),
              alreadyInjected: false,
            };
          }
          return failResult('ACCESS_DENIED', `当前视角无权读取条目：${entryId}`);
        }
        if (isDynamic && !includeSuperseded && !includeArchived && entry.status !== 'active') {
          const next = runtimeState.dynamicEntries[runtimeState.dynamicEntries[entryId].supersededBy];
          const supersededBy = next && canViewerReadEntry(dynamicEntryToView(next), runtimeState, viewer) ? next.id : null;
          return failResult('ENTRY_SUPERSEDED', `动态条目已过时归档：${entryId}`, { supersededBy });
        }
        const safeOffset = Math.max(0, Number(itemOffset) || 0);
        const safeLimit = Math.max(200, Math.min(8000, Number(itemLimit) || 4000));
        if (safeOffset === 0 && injectedSet.has(entry.id)) {
          return { ok: true, id: entry.id, title: entry.title, alreadyInjected: true };
        }
        const slice = entry.text.slice(safeOffset, safeOffset + safeLimit);
        const nextOffset = safeOffset + slice.length < entry.text.length ? safeOffset + slice.length : null;
        if (safeOffset === 0 && (viewer.role !== 'arbiter' || nextOffset === null)) injectedSet.add(entry.id);
        const relatedCatalog = !isDynamic ? buildOneHopPointerCatalog(library, entry, runtimeState, viewer, check) : null;
        return {
          ok: true,
          id: entry.id,
          title: entry.title,
          family: entry.family,
          tags: entry.tags,
          ...(entry.agentHint ? { agentHint: entry.agentHint } : {}),
          text: slice,
          totalChars: entry.text.length,
          ...(relatedCatalog ? { relatedCatalog } : {}),
          ...(isDynamic ? { isDynamic: true, reliability: entry.reliability, status: entry.status } : {}),
          ...(acquired ? {
            knowledgeMeta: {
              via: acquired.via,
              reliability: acquired.reliability,
              ...(acquired.fromId ? { fromId: acquired.fromId } : {}),
              ...(acquired.fromCycle != null ? { fromCycle: acquired.fromCycle } : {}),
              ...(acquired.needsReverification ? { needsReverification: true } : {}),
              ...(acquired.previousLife ? { previousLife: { ...acquired.previousLife } } : {}),
              ...(inactiveInCurrentWorld ? { inactiveInCurrentWorld: true } : {}),
            },
          } : {}),
          ...(nextOffset !== null ? { nextOffset } : {}),
          alreadyInjected: false,
        };
      };

      if (Array.isArray(ids) && ids.length > 0) {
        const batchIds = [...new Set(ids.map(v => String(v ?? '').trim()).filter(Boolean))].slice(0, 4);
        if (!batchIds.length) return failResult('INVALID_ID', 'ids 不能为空');
        const items = batchIds.map(entryId => readOne(entryId, offset, limit));
        return { ok: true, items, count: items.length };
      }
      return readOne(id, offset, limit);
    },

    // 人物详细底档查阅：演员严格隔离只查本人已解锁 subject 槽；判官（世界意志）可查任意 actorId 全量底档含 use:'world' 槽
    readOwnDossier({ actorId, dimension, slotId } = {}) {
      const isArbiter = viewer.role === 'arbiter';
      if (viewer.role !== 'actor' && !isArbiter) {
        return failResult('ACCESS_DENIED', '仅演员本人或判官（世界意志）可读取人物底档');
      }
      const targetActorId = isArbiter ? String(actorId ?? '').trim() : viewer.actorId;
      if (!targetActorId) {
        return failResult('INVALID_ID', '判官查人物底档须指定 actorId');
      }
      if (!isArbiter && actorId && actorId !== viewer.actorId) {
        return failResult('ACCESS_DENIED', `演员 ${viewer.actorId} 无权读取他人底档：${actorId}`);
      }
      const fixedChar = library.index.charactersById.get(targetActorId);
      const roamingChar = runtimeState.roamingActors?.[targetActorId];
      if (!fixedChar && !roamingChar) {
        return failResult('NOT_FOUND', `未找到人物：${targetActorId}`);
      }
      const subjectChar = fixedChar ?? roamingChar;
      const all = fixedChar ? fixedChar.dossier : (roamingChar?.dossier ?? []);
      const filtered = all.filter(item => {
        if (!isArbiter && item.use === 'world') return false;
        if (!isArbiter && !isDossierItemRevealed(item, subjectChar, runtimeState)) return false;
        if (dimension && item.dimension !== dimension) return false;
        if (slotId && item.slotId !== slotId) return false;
        return true;
      });
      return {
        ok: true,
        actorId: targetActorId,
        items: filtered.map(item => ({
          dimension: item.dimension,
          ...(item.category ? { category: item.category } : {}),
          slotId: item.slotId,
          status: item.status,
          tag: item.tag,
          scope: item.scope,
          text: item.text,
          ...(isArbiter ? {
            use: item.use,
            ...(item.layer ? { layer: item.layer } : {}),
            ...(item.revealMinStage ? { revealMinStage: item.revealMinStage } : {}),
            unlockedForPlayer: isDossierItemRevealed(item, subjectChar, runtimeState),
          } : {}),
        })),
      };
    },
  };
}

/**
 * 场记（Background）受控落账工具集：
 * 1. knowledge.acquire：动态解锁玩家或 NPC 的知情权（校验 discoverableBy 与 shareable）
 * 2. dossier.expand：受控路人渐进补档（补而不改，绝不覆盖固定人物的 absent/pending）
 * 3. growth.record：沉淀人物 [路径] 动态成长（校验态度轨防跳级、校验硬底线防造挂）
 */
export function applyKnowledgeAcquire(library, runtimeState, { target, entryId, via, reliability, fromId = null }, check = createEntryEligibility(library, runtimeState)) {
  const entry = library.index.entriesById.get(entryId);
  if (!entry) return failResult('NOT_FOUND', `不存在条目：${entryId}`);
  const eligible = check(entry);
  if (!eligible.ok) {
    return failResult('ENTRY_INACTIVE', `条目当前未激活或已屏蔽，禁止提前获知：${entryId}（${eligible.reason}）`);
  }
  if (isEarlyGameSpoiler(entry, runtimeState)) {
    return failResult('EARLY_SPOILER_BLOCKED', `条目 ${entryId} 属于当前阶段禁透的高阶/后期设定，禁止提前落账`);
  }
  if (!VALID_DISCOVERABLE_BY.includes(via) || via === 'locked') {
    return failResult('INVALID_DISCOVERY_VIA', `非法探索/传播途径：${via}`);
  }
  if (entry.discoverableBy.includes('locked') || !entry.discoverableBy.includes(via)) {
    return failResult('DISCOVERY_FORBIDDEN', `条目 ${entryId} 不允许通过 ${via} 途径获知`);
  }
  if (via === 'told' && !entry.shareable.allowed) {
    return failResult('SHARE_FORBIDDEN', `条目 ${entryId} 不允许口头转述`);
  }

  // 转述默认按条目 shareable.asReliability 降级（例如口头说重生记忆只落为 rumor）
  const effectiveReliability = via === 'told' ? entry.shareable.asReliability
    : via === 'ask' ? 'rumor'
      : (reliability && VALID_RELIABILITIES.includes(reliability) ? reliability : 'verified');

  const previous = target === 'player' ? runtimeState.acquiredKnowledge.player[entryId] : runtimeState.acquiredKnowledge.actors[target]?.[entryId];
  const reverified = target === 'player' && previous?.needsReverification && previous.reliability === 'verified'
    && (via === 'observe' || via === 'experience') && (fromId === null || fromId === target)
    && (reliability === undefined || reliability === 'verified');
  if (!reverified && previous && (previous.reliability === 'verified' || previous.reliability === effectiveReliability)) {
    return { ok: true, state: runtimeState, record: structuredClone(previous), alreadyAcquired: true };
  }
  const nextState = structuredClone(runtimeState);
  const record = {
    entryId,
    via,
    reliability: effectiveReliability,
    fromId,
    atTurn: runtimeState.turn,
    atMinute: runtimeState.time,
    sameSceneInjections: reverified ? 0 : previous?.sameSceneInjections ?? 0,
    ...(reverified ? { previousLife: { fromCycle: previous.fromCycle, via: previous.via, fromId: previous.fromId,
      atTurn: previous.atTurn, atMinute: previous.atMinute } } : {}),
  };

  if (target === 'player') {
    nextState.acquiredKnowledge.player[entryId] = record;
  } else if (typeof target === 'string' && (library.index.charactersById.has(target) || nextState.roamingActors[target])) {
    nextState.acquiredKnowledge.actors[target] ??= {};
    nextState.acquiredKnowledge.actors[target][entryId] = record;
  } else {
    return failResult('INVALID_TARGET', `未知获知对象：${target}`);
  }

  return { ok: true, state: nextState, record };
}

export function applyRoamingActorCreate(library, runtimeState, { id, name, core, role, note, summary, goals = [], initialDossier = [], tier = 'transient' }) {
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName) return failResult('INVALID_ACTOR', '路人 name 不能为空');
  // 禁止把已有固定人物重复建档为动态路人（例如为固定人物 shen-lian 另建 roaming_shen_lian）
  const fixedSameName = library.characters.fixed.find(ch => ch.name === cleanName);
  if (fixedSameName) {
    return failResult('FIXED_ACTOR_EXISTS', `「${cleanName}」已是固定人物（${fixedSameName.id}），禁止重复建档为动态路人`);
  }
  const targetLoc = core?.initialLocationId ?? runtimeState.locationId;
  const allowedLocs = library.characters.roamingPool?.allowedLocations ?? [];
  if (allowedLocs.length > 0 && targetLoc && !allowedLocs.includes(targetLoc)) {
    return failResult('ROAMING_LOCATION_FORBIDDEN', `地点 ${targetLoc} 未授权生成动态路人（允许：${allowedLocs.join(',')}）`);
  }
  let resolvedId = typeof id === 'string' && id.trim() ? id.trim() : '';
  if (!resolvedId) {
    // 未显式传 id 时按名称与地点生成稳定确定性 slug，避免场记漏填 id 被误拒
    let hash = 2166136261;
    const seed = `${runtimeState.locationId ?? 'world'}:${cleanName}`;
    for (let i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    resolvedId = `roaming_${(hash >>> 0).toString(36)}`;
  }
  if (library.index.charactersById.has(resolvedId) || runtimeState.roamingActors?.[resolvedId]) {
    return failResult('ACTOR_EXISTS', `人物已存在，禁止重抽覆盖：${resolvedId}`);
  }
  const normalizedDossier = initialDossier.map((d, idx) => {
    const item = normalizeDossierEntry({ ...d, tag: '[初始]' }, `initialDossier[${idx}]`);
    return item;
  });
  const fallbackIdentity = [role, summary, note].filter(v => typeof v === 'string' && v.trim()).join('；');
  const nextState = structuredClone(runtimeState);
  nextState.roamingActors[resolvedId] = {
    id: resolvedId,
    name: cleanName,
    tier: tier === 'recurring' ? 'recurring' : 'transient',
    core: {
      identity: String(core?.identity ?? '').trim() || fallbackIdentity || cleanName,
      anchorA: String(core?.anchorA ?? '').trim(),
      desireFearB: String(core?.desireFearB ?? '').trim(),
      boundaryF: String(core?.boundaryF ?? '').trim() || (typeof note === 'string' ? note.trim() : ''),
      voiceV: String(core?.voiceV ?? '').trim(),
      initialLocationId: core?.initialLocationId ?? runtimeState.locationId,
      initialCondition: String(core?.initialCondition ?? '').trim(),
    },
    dossier: normalizedDossier,
    runtime: {
      locationId: core?.initialLocationId ?? runtimeState.locationId,
      ...(runtimeState.localPoint && (!core?.initialLocationId || core.initialLocationId === runtimeState.locationId)
        && { localPoint: runtimeState.localPoint }),
      condition: String(core?.initialCondition ?? '').trim(),
      goals: [...goals],
      attitudes: {},
      learned: [],
      arcsTriggered: [],
      growthLog: [],
      interactionCount: 0,
      lastInteractionAtMinute: runtimeState.time,
      lastPresentAtMinute: runtimeState.time,
    },
  };
  return { ok: true, state: nextState, actorId: resolvedId };
}

export function applyDossierExpand(library, runtimeState, { actorId, entry }) {
  // 铁律 1：固定人物的底本（含明确留白 pending 与否定 absent）绝不交由模型自动补写覆盖
  if (library.index.charactersById.has(actorId)) {
    return failResult('FIXED_DOSSIER_LOCKED', `固定人物 ${actorId} 的初始底本锁定，禁止自动补档覆盖`);
  }
  const roaming = runtimeState.roamingActors?.[actorId];
  if (!roaming) return failResult('NOT_FOUND', `未找到可补档的已登记路人：${actorId}`);

  let normalized;
  try {
    normalized = normalizeDossierEntry({ ...entry, tag: '[初始]' }, 'dossier.expand.entry');
  } catch (err) {
    return failResult(err.code ?? 'INVALID_DOSSIER', err.message);
  }

  // 铁律 2：补而不改——已有同 dimension+slotId（无论 established / absent / pending）严禁覆盖
  const exists = roaming.dossier.find(
    d => d.dimension === normalized.dimension && d.slotId === normalized.slotId,
  );
  if (exists) {
    return failResult(
      'DOSSIER_SLOT_EXISTS',
      `槽位 ${normalized.dimension}:${normalized.slotId} 已存在（状态 ${exists.status}），禁止覆写重抽`,
    );
  }

  const nextState = structuredClone(runtimeState);
  nextState.roamingActors[actorId].dossier.push(normalized);
  return { ok: true, state: nextState, added: normalized };
}

export function applyCharacterGrowth(library, runtimeState, {
  actorId,
  kind,
  summary,
  sourceEventId,
  targetId,
  newStage,
  skill,
  arcId,
  trustDelta,
  violatedHardLimit = null,
}) {
  if (!sourceEventId || typeof sourceEventId !== 'string') {
    return failResult('MISSING_SOURCE_EVENT', '人物成长必须绑定真实事件来源 sourceEventId，禁止凭空突变');
  }
  if (!summary || typeof summary !== 'string') {
    return failResult('INVALID_SUMMARY', '成长说明 summary 不能为空');
  }

  const fixedChar = library.index.charactersById.get(actorId);
  const roamingChar = runtimeState.roamingActors?.[actorId];
  if (!fixedChar && !roamingChar) {
    return failResult('NOT_FOUND', `未找到人物：${actorId}`);
  }

  const nextState = structuredClone(runtimeState);
  const actorRuntime = fixedChar ? nextState.actors[actorId] : nextState.roamingActors[actorId].runtime;
  const tracks = fixedChar?.growth.attitudeTracks ?? roamingChar?.growth?.attitudeTracks ?? [];
  const trustTrack = tracks.find(t => t.targetId === targetId);
  const threshold = trustTrack?.trustThreshold ?? trustTrack?.minTrust ?? (trustTrack?.slowBurn ? 3 : undefined);
  if (kind === 'experience' && threshold !== undefined && trustDelta !== undefined) {
    if (![1, -1].includes(trustDelta)) return failResult('INVALID_TRUST_DELTA', '信任事件 trustDelta 需要 1 或 -1');
    const attitude = actorRuntime.attitudes[targetId];
    if (attitude.trustEvents?.some(event => event.sourceEventId === sourceEventId))
      return failResult('TRUST_ALREADY_RECORDED', '同一来源事件不能重复积累信任');
    attitude.trust = Math.max(0, (attitude.trust ?? 0) + trustDelta);
    (attitude.trustEvents ??= []).push({ sourceEventId, delta: trustDelta, atTurn: runtimeState.turn, summary });
    rollHistory(nextState, actorId, attitude.trustEvents, 12, 'trustEvents', targetId);
  }

  if (kind === 'attitude') {
    if (!targetId || !newStage) return failResult('INVALID_ATTITUDE', '态度推进需要 targetId 与 newStage');
    // 同来源事件或同回合同一人物/对象只允许一次态度变更，防止同轮重复塞条绕过单级限幅
    const prevHist = actorRuntime.attitudes[targetId]?.history ?? [];
    if (prevHist.some(h => h.sourceEventId === sourceEventId || h.atTurn === runtimeState.turn)) {
      return failResult('ATTITUDE_ALREADY_UPDATED_THIS_TURN', `本轮或同一来源事件 ${sourceEventId} 已更新过 ${actorId} 对 ${targetId} 的态度，禁止同轮叠加跳级`);
    }
    const track = tracks.find(t => t.targetId === targetId);
    let effectiveStage = newStage;
    if (track) {
      const currentStage = actorRuntime.attitudes[targetId]?.stage ?? track.initialStage;
      const curIdx = track.stages.indexOf(currentStage);
      const nextIdx = track.stages.indexOf(newStage);
      if (nextIdx === -1) {
        return failResult('INVALID_STAGE', `目标态度阶段 ${newStage} 不在声明轨道中`);
      }
      // 防一键洗白/防跨级跳变：单次事件最多推进或倒退 1 级
      if (Math.abs(nextIdx - curIdx) > 1) {
        return failResult(
          'ATTITUDE_JUMP_FORBIDDEN',
          `态度不能从「${currentStage}」直接跳变到「${newStage}」，须按轨道逐级演进`,
        );
      }
      if (nextIdx > curIdx && threshold !== undefined) {
        const attitude = actorRuntime.attitudes[targetId];
        if ((attitude?.trust ?? 0) < threshold)
          return failResult('TRUST_THRESHOLD_NOT_MET', `信任尚未达到阶段推进门槛 ${threshold}`);
        attitude.trust = (attitude.trust ?? 0) - threshold;
      }
      const attitude = actorRuntime.attitudes[targetId] ??= { stage: currentStage, history: [] };
      if (nextIdx < curIdx) {
        const hardLimits = fixedChar?.growth.hardLimits ?? roamingChar?.growth?.hardLimits ?? [];
        const hitHardLimit = violatedHardLimit && hardLimits.includes(violatedHardLimit);
        attitude.negativeRecords = (attitude.negativeRecords ?? 0) + 1;
        if (!hitHardLimit && attitude.negativeRecords < 2) effectiveStage = currentStage;
        else attitude.negativeRecords = 0;
      } else if (nextIdx > curIdx) attitude.negativeRecords = 0;
    }
    actorRuntime.attitudes[targetId] ??= { stage: newStage, history: [] };
    const before = actorRuntime.attitudes[targetId].stage;
    actorRuntime.attitudes[targetId].stage = effectiveStage;
    actorRuntime.attitudes[targetId].history.push({
      from: before,
      to: effectiveStage,
      proposedStage: newStage,
      sourceEventId,
      summary,
      atTurn: runtimeState.turn,
    });
    rollHistory(nextState, actorId, actorRuntime.attitudes[targetId].history, 12, 'history', targetId);
  } else if (kind === 'learn') {
    if (!skill) return failResult('INVALID_SKILL', 'learn 成长必须提供 skill');
    // 检查是否触碰人物底档中的 absent 否定或 hardLimits 硬底线
    const allDossier = fixedChar ? fixedChar.dossier : roamingChar.dossier;
    const lowerSkill = skill.toLowerCase();
    const denied = allDossier.find(
      d => d.status === 'absent' && (d.scope.toLowerCase().includes(lowerSkill) || d.text.toLowerCase().includes(lowerSkill)),
    );
    if (denied) {
      return failResult('HARD_LIMIT_VIOLATION', `技能「${skill}」与人物明确否定项（${denied.scope}）冲突，禁止凭空习得`);
    }
    const hardLimitHit = (fixedChar?.growth.hardLimits ?? []).find(
      limit => limit.toLowerCase().includes(lowerSkill),
    );
    if (hardLimitHit) {
      return failResult('HARD_LIMIT_VIOLATION', `技能「${skill}」触碰人物硬底线：${hardLimitHit}`);
    }
    if (!actorRuntime.learned.includes(skill)) actorRuntime.learned.push(skill);
  } else if (kind === 'arc') {
    if (!arcId) return failResult('INVALID_ARC', 'arc 成长必须提供 arcId');
    if (fixedChar && !fixedChar.growth.potentialArcs.some(a => a.id === arcId)) {
      return failResult('UNKNOWN_ARC', `人物 ${actorId} 未声明潜在弧光：${arcId}`);
    }
    if (!actorRuntime.arcsTriggered.includes(arcId)) actorRuntime.arcsTriggered.push(arcId);
  } else if (kind !== 'experience') {
    return failResult('INVALID_GROWTH_KIND', `不支持的成长类型：${kind}`);
  }

  const logEntry = {
    tag: '[路径]',
    kind,
    summary,
    sourceEventId,
    atTurn: runtimeState.turn,
    atMinute: runtimeState.time,
  };
  actorRuntime.growthLog.push(logEntry);
  rollHistory(nextState, actorId, actorRuntime.growthLog, 20, 'growthLog');
  return { ok: true, state: nextState, logEntry };
}

/**
 * 标记事件发生、消耗 once 条目或记录冷却（供判官/场记在回合提交时调用）。
 */
export function applyWorldEventCommit(library, runtimeState, {
  eventIds = [],
  resolveOffscreen = false,
  consumedEntryIds = [],
  advanceMinutes = 0,
  nextLocationId,
  nextPresent,
  bumpTurn = true,
}) {
  const nextState = structuredClone(runtimeState);
  if (bumpTurn) {
    nextState.turn += 1;
    nextState.revision += 1;
  }
  if (advanceMinutes > 0) nextState.time += advanceMinutes;
  if (nextLocationId) nextState.locationId = nextLocationId;
  if (Array.isArray(nextPresent)) nextState.present = [...nextPresent];

  const seen = new Set(), maturedEvents = [];
  function commitEvents(queue) {
    for (const eid of queue) {
      if (!eid || seen.has(eid)) continue;
      if (library.index.guardedEvents.has(eid) && !maturedEvents.includes(eid)) continue;
      seen.add(eid);
      if (!nextState.completedEvents.includes(eid)) nextState.completedEvents.push(eid);
      const node = library.index.entriesById.get(eid);
      if (node?.effects?.setPhase) nextState.phase = node.effects.setPhase;
      if (node?.once && !nextState.triggeredOnce.includes(eid)) nextState.triggeredOnce.push(eid);
      if (node?.effects?.emitEventId && !seen.has(node.effects.emitEventId)) queue.push(node.effects.emitEventId);
    }
  }
  commitEvents([...eventIds]);
  if (resolveOffscreen) decayWorldClocks(library, nextState);
  // 受保护事件的唯一入口：有前因、玩家上一楼或更早已看见征兆，且其后作品时间确实走过。
  if (resolveOffscreen) for (const [eventId, def] of library.index.guardedEvents) {
    const clock = nextState.clocks[def.id];
    const event = library.index.entriesById.get(eventId);
    if (!clock?.cause || !clock.warning || clock.completedOnce || clock.current < def.segments
      || clock.warning.turn < clock.cause.turn || clock.warning.turn > runtimeState.turn || clock.warning.minute >= nextState.time
      || !isEntryEligible(event, nextState, { resolvingSign: true }).ok
      || !matchesEventScene(event, nextState)) continue;
    clock.completed = true;
    clock.completedOnce = true;
    maturedEvents.push(eventId);
    commitEvents([eventId]);
  }

  for (const cid of consumedEntryIds) {
    const entry = library.index.entriesById.get(cid);
    if (!entry) continue;
    if (entry.family !== 'event_node' && entry.once && !nextState.triggeredOnce.includes(cid)) nextState.triggeredOnce.push(cid);
    if (entry.cooldownTurns > 0 || entry.cooldownMinutes > 0) {
      nextState.cooldowns[cid] = { lastTurn: nextState.turn, lastMinute: nextState.time };
    }
  }
  return { ok: true, state: nextState, ...(resolveOffscreen ? { maturedEvents } : {}) };
}

/**
 * 通用轮回/重生重置（吸收旧 apocalypse-rebirth 正确跨世契约，彻底去掉逐字硬编码）：
 * - 世界时间/阶段/地点/已发生事件重置为开局初态，世次 cycle + 1；
 * - 玩家已验证前世事实（verified）跨世保留（标明 needsReverification:true，不签本世现态）；
 * - 未验证猜测（rumor）丢弃；关系印象（impression）跨世降权为弱线索；
 * - 全部 NPC 知情权与 [路径] 成长彻底清零（绝不继承上世信任），但已建档路人的 [初始] 底本保留。
 */
export function applyRebirthReset(library, runtimeState, { maxRetainedFacts = 12, preserveActorIds = [] } = {}) {
  const preserveSet = new Set(Array.isArray(preserveActorIds) ? preserveActorIds.filter(id => typeof id === 'string' && id.trim()) : []);
  const prevCycle = runtimeState.cycle ?? 1;
  const nextCycle = prevCycle + 1;

  const retainedPlayerKnowledge = {};
  const retainedSummary = { keptVerified: [], keptWeakImpressions: [], droppedRumors: [] };
  const entries = Object.entries(runtimeState.acquiredKnowledge?.player ?? {});

  for (const [entryId, rec] of entries) {
    if (Object.keys(retainedPlayerKnowledge).length >= maxRetainedFacts) break;
    if (rec.reliability === 'verified') {
      retainedPlayerKnowledge[entryId] = {
        ...rec,
        fromCycle: rec.fromCycle ?? prevCycle,
        needsReverification: true,
      };
      retainedSummary.keptVerified.push(entryId);
    } else if (rec.reliability === 'impression') {
      retainedPlayerKnowledge[entryId] = {
        ...rec,
        fromCycle: rec.fromCycle ?? prevCycle,
        weight: 'weak',
        needsReverification: true,
      };
      retainedSummary.keptWeakImpressions.push(entryId);
    } else {
      retainedSummary.droppedRumors.push(entryId);
    }
  }

  // 重置所有固定人物回开局初态；若作品显式传入 preserveActorIds，保留指定角色的成长、阶段与知情记忆
  const resetActors = {};
  const preservedActorsKnowledge = {};
  for (const ch of library.characters.fixed) {
    if (preserveSet.has(ch.id) && runtimeState.actors?.[ch.id]) {
      const prev = structuredClone(runtimeState.actors[ch.id]);
      delete prev.pendingGoal;
      delete prev.lastGoal;
      resetActors[ch.id] = {
        ...prev,
        locationId: ch.core.initialLocationId,
        condition: ch.core.initialCondition,
        scheduleDone: [],
      };
      if (runtimeState.acquiredKnowledge?.actors?.[ch.id]) {
        preservedActorsKnowledge[ch.id] = structuredClone(runtimeState.acquiredKnowledge.actors[ch.id]);
      }
      continue;
    }
    const attitudes = {};
    for (const track of ch.growth.attitudeTracks) {
      attitudes[track.targetId] = { stage: track.initialStage, history: [] };
    }
    const initialMilestone = (ch.stages ?? []).find(s => s.kind === 'milestone' && s.initial) ?? null;
    resetActors[ch.id] = {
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

  // 保留已建档路人的 [初始] 底本，但重置其本世运行态与成长
  const resetRoaming = {};
  for (const [id, roam] of Object.entries(runtimeState.roamingActors ?? {})) {
    resetRoaming[id] = {
      id: roam.id,
      name: roam.name,
      core: structuredClone(roam.core),
      dossier: structuredClone(roam.dossier),
      runtime: {
        locationId: roam.core.initialLocationId,
        condition: roam.core.initialCondition,
        goals: [],
        attitudes: {},
        learned: [],
        arcsTriggered: [],
        growthLog: [],
      },
    };
  }

  const resetClocks = {};
  for (const clk of library.lore?.clocks ?? []) {
    resetClocks[clk.id] = { current: clk.initial, completed: clk.initial >= clk.segments };
  }

  const nextState = {
    workId: library.world.id,
    workVersion: library.world.version,
    revision: (runtimeState.revision ?? 0) + 1,
    cycle: nextCycle,
    turn: 0,
    time: library.world.opening.time,
    phase: library.world.opening.phase,
    locationId: library.world.opening.locationId,
    present: [...library.world.opening.present],
    completedEvents: [],
    triggeredOnce: [],
    cooldowns: {},
    clocks: resetClocks,
    localPoint: '',
    sceneTraces: {},
    reflections: { player: [], actors: {} },
    acquiredKnowledge: {
      player: retainedPlayerKnowledge,
      actors: preservedActorsKnowledge,
    },
    actors: resetActors,
    roamingActors: resetRoaming,
    dynamicEntries: {},
  };

  return { ok: true, state: nextState, cycle: nextCycle, retainedSummary };
}

const DYNAMIC_BUCKET_QUOTAS = { world_only: 16, public: 16, actors: 16 };
const VALID_DYNAMIC_SCOPES = new Set(['public', 'player_only', 'world_only', 'actors']);

function queueArchive(state, kind, itemId, payload) {
  (state.pendingArchives ??= []).push({ kind, itemId, title: payload.title ?? payload.name ?? itemId,
    payload: structuredClone(payload), archivedAtTurn: state.turn ?? 0 });
}

function archiveColdDynamicEntries(state) {
  const bucketOf = e => ['public', 'player_only'].includes(e.visibility?.scope) ? 'public' : e.visibility?.scope ?? 'world_only';
  const priority = e => Number(e.status === 'active') * 2 + Number(Boolean(e.pinned));
  const touched = e => e.lastHitAtTurn ?? e.updatedAtTurn ?? e.createdAtTurn ?? 0;
  for (const [bucket, quota] of Object.entries(DYNAMIC_BUCKET_QUOTAS)) {
    const entries = Object.values(state.dynamicEntries ?? {}).reverse().filter(e => bucketOf(e) === bucket)
      .sort((a, b) => priority(b) - priority(a) || touched(b) - touched(a));
    for (const [index, entry] of entries.entries()) {
      if (index < quota && (entry.status === 'active' || state.turn - entry.updatedAtTurn <= 40)) continue;
      if (entry.status === 'active') entry.status = 'archived';
      queueArchive(state, 'dynamic', entry.id, entry);
      delete state.dynamicEntries[entry.id];
    }
  }
}

function rollHistory(state, actorId, rows, limit, field, targetId = null) {
  if (!rows || rows.length <= limit) return;
  const details = rows.splice(0, rows.length - limit);
  const id = JSON.stringify([actorId, field, targetId, state.turn, details[0]?.sourceEventId, state.pendingArchives?.length ?? 0]);
  queueArchive(state, 'history', id, { actorId, field, targetId, details, visibility: { scope: 'world_only' } });
}

export function enforceHotLimits(state, interactions = new Set()) {
  archiveColdDynamicEntries(state);
  coolRoaming(state, interactions);
}

function coolRoaming(state, interactions) {
  const present = new Set(state.present);
  const priority = r => interactions.has(r.id) ? 4 : r.runtime.lastRecallTurn === state.turn ? 3
    : present.has(r.id) ? 2 : 0;
  const recent = r => Math.max(r.runtime.lastPresentAtMinute ?? 0, r.runtime.lastInteractionAtMinute ?? 0);
  const actors = Object.values(state.roamingActors ?? {}).reverse().sort((a, b) => priority(b) - priority(a)
    || (b.runtime.lastInteractionAtTurn ?? 0) - (a.runtime.lastInteractionAtTurn ?? 0) || recent(b) - recent(a));
  for (const [index, person] of actors.entries()) {
    if (index < 24 && (priority(person) || state.time - recent(person) <= 4320)) continue;
    const id = person.id;
    const privateState = { knowledge: state.acquiredKnowledge?.actors?.[id], reflections: state.reflections?.actors?.[id] };
    queueArchive(state, 'roaming', id, { ...person, privateState, status: 'archived' });
    delete state.roamingActors[id];
    delete state.acquiredKnowledge?.actors?.[id];
    delete state.reflections?.actors?.[id];
    present.delete(id);
  }
  state.present = [...present];
}

export function normalizeReflections(value, previous = null) {
  const clean = list => [...new Set((Array.isArray(list) ? list : []).map(s => String(s ?? '').trim()).filter(Boolean))];
  const oldAnchors = Array.isArray(previous) ? previous.slice(0, 3) : previous?.anchors ?? [];
  const anchors = clean([...oldAnchors, ...(Array.isArray(value) ? value.slice(0, 3) : value?.anchors ?? [])]).slice(0, 3);
  const recent = clean(Array.isArray(value) ? value : value?.recent).filter(s => !anchors.includes(s)).slice(-4);
  return { anchors, recent };
}

// 只改调用方的候选态。门禁、楼尾与场记共享已结算到的作品日。
function decayWorldClocks(library, state) {
  const day = Math.floor(state.time / 1440);
  const previousDay = state.lastMaintenanceDay ?? Math.floor(library.world.opening.time / 1440);
  const daysElapsed = Math.max(0, day - previousDay);
  for (const [id, clock] of Object.entries(state.clocks ?? {})) {
    const def = library.index.clocksById.get(id);
    if (daysElapsed > 0 && def?.decayPerDay) {
      clock.current = Math.max(0, clock.current - def.decayPerDay * daysElapsed);
      if (clock.current < def.segments) clock.completed = false;
      if (def.warningAt && !clock.current) { delete clock.cause; delete clock.warning; }
    }
  }
  state.lastMaintenanceDay = day;
  return day;
}

/** 单轮一次的长局维护：世界日衰减、冷归档、环形日志、同场知情权注入计数；工具不写 SQLite。 */
export function applyRuntimeMaintenance(library, runtimeState, { interactionActorIds = [], referencedEntryIds = [], countKnowledge = true, archive = true } = {}) {
  let state = structuredClone(runtimeState);
  const day = decayWorldClocks(library, state);
  for (const [locationId] of Object.entries(state.sceneTraces ?? {})) {
    const active = liveTraces(state, locationId);
    if (active.length) state.sceneTraces[locationId] = active;
    else delete state.sceneTraces[locationId];
  }
  const runtimes = [...Object.entries(state.actors ?? {}), ...Object.values(state.roamingActors ?? {}).map(r => [r.id, r.runtime])];
  for (const [actorId, runtime] of runtimes) {
    rollHistory(state, actorId, runtime.growthLog ??= [], 20, 'growthLog');
    runtime.scheduleDone = (runtime.scheduleDone ?? []).filter(key => {
      const match = String(key).match(/@d(\d+)$/u);
      return !match || Number(match[1]) >= day;
    });
    const pending = runtime.pendingGoal;
    if (runtime.lastGoal && !runtime.lastGoal.key.endsWith(`@d${day}`)) delete runtime.lastGoal;
    if (pending && (state.time >= pending.expiresAt || !pending.key.endsWith(`@d${day}`))) {
      delete runtime.pendingGoal;
    }
    for (const [target, attitude] of Object.entries(runtime.attitudes ?? {})) {
      rollHistory(state, actorId, attitude.history ??= [], 12, 'history', target);
      rollHistory(state, actorId, attitude.trustEvents, 12, 'trustEvents', target);
    }
  }
  for (const id of referencedEntryIds) if (state.dynamicEntries?.[id]) state.dynamicEntries[id].lastHitAtTurn = state.turn;
  const interactions = new Set(interactionActorIds);
  state.present = presentAtLocation(state);
  for (const roaming of Object.values(state.roamingActors ?? {})) {
    const runtime = roaming.runtime;
    roaming.tier ??= 'transient';
    if (interactions.has(roaming.id) && runtime.lastInteractionAtTurn !== state.turn) {
      runtime.interactionCount = (runtime.interactionCount ?? 0) + 1;
      runtime.lastInteractionAtTurn = state.turn;
      runtime.lastInteractionAtMinute = state.time;
    }
    if (runtime.locationId === state.locationId && state.present?.includes(roaming.id)) runtime.lastPresentAtMinute = state.time;
    if (runtime.interactionCount >= 2) roaming.tier = 'recurring';
  }
  if (archive) enforceHotLimits(state, interactions);
  for (const character of library.characters.fixed) {
    for (const stage of (character.stages ?? []).filter(s => s.kind === 'milestone' && s.activateOn).sort((a, b) => a.order - b.order)) {
      if (state.actors[character.id].activeStageId !== stage.id && meetsStateRequirements(state, stage.activateOn)) {
        const result = applyCharacterStageTransition(library, state, { actorId: character.id, stageId: stage.id, reason: '满足 activateOn' });
        if (result.ok) state = result.state;
      }
    }
  }
  state.reflections ??= { player: [], actors: {} };
  state.reflections.player = normalizeReflections(state.reflections.player);
  for (const [id, value] of Object.entries(state.reflections.actors ?? {})) state.reflections.actors[id] = normalizeReflections(value);
  if (countKnowledge) {
    const acquire = (records, sameScene) => {
      if (!sameScene) return;
      for (const record of Object.values(records ?? {})) {
        if (record.lastInjectionAtTurn === state.turn) continue;
        if ((record.sameSceneInjections ?? 0) < 3) {
          record.sameSceneInjections = (record.sameSceneInjections ?? 0) + 1;
          record.lastInjectionAtTurn = state.turn;
        }
      }
    };
    acquire(state.acquiredKnowledge.player, true);
    for (const [id, records] of Object.entries(state.acquiredKnowledge.actors ?? {})) acquire(records,
      state.present.includes(id));
  }
  return { ok: true, state };
}

/**
 * 场记受控写入运行时动态世界条目（独立叠加层 state.dynamicEntries，绝不触碰/覆盖作者原设定库）：
 * - 强制 dyn_ 前缀与原书冲突拦截（ORIGINAL_ENTRY_LOCKED）；
 * - 每个可见域最多保留 16 条，按有效性、置顶和最近使用排列，溢出原件随本轮提交；
 * - 支持 supersedesId 原子标记旧动态条目为 superseded 归档，防止新旧事实打架。
 */
export function applyDynamicEntryUpsert(library, runtimeState, {
  id,
  title,
  tags = [],
  text,
  visibility,
  reliability,
  supersedesId = null,
  sourceTurnId = null,
  pinned,
} = {}, { store = null, branchId, createOnly = false } = {}) {
  const cleanTitle = String(title ?? '').trim().slice(0, 40);
  const cleanText = String(text ?? '').trim().slice(0, 240);
  if (!cleanTitle || !cleanText) {
    return failResult('INVALID_DYNAMIC_ENTRY', '动态条目 title 与 text 均不能为空');
  }

  const rawId = String(id ?? '').trim();
  if (rawId && library.index.entriesById.has(rawId)) {
    return failResult('ORIGINAL_ENTRY_LOCKED', `条目 ${rawId} 属于作者只读原书，禁止覆写或污染`);
  }

  let resolvedId = rawId;
  if (!resolvedId) {
    let hash = 2166136261;
    const seed = `${cleanTitle}:${cleanText.slice(0, 32)}`;
    for (let i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    resolvedId = `dyn_${(hash >>> 0).toString(36)}`;
  } else if (!resolvedId.startsWith('dyn_')) {
    resolvedId = `dyn_${resolvedId.replace(/[^a-zA-Z0-9_-]+/g, '_')}`;
  }
  if (library.index.entriesById.has(resolvedId)) {
    return failResult('ORIGINAL_ENTRY_LOCKED', `条目 ${resolvedId} 与作者只读原书冲突，禁止覆盖`);
  }

  const nextState = structuredClone(runtimeState);
  nextState.dynamicEntries ??= {};
  const prior = itemId => nextState.dynamicEntries[itemId]
    ?? nextState.pendingArchives?.findLast(item => item.kind === 'dynamic' && item.itemId === itemId)?.payload
    ?? store?.readArchivedEntries({ branchId, kind: 'dynamic', itemId, throughTurn: nextState.turn })[0]?.payload;
  const existing = prior(resolvedId);

  if (createOnly && existing) return failResult('DYNAMIC_EXISTS', '现场观察不能覆盖已有记录');
  // 更新已有动态条目时：未显式传入 visibility/reliability 则继承旧值，绝不静默把私密事实降级成 public；显式非法值直接报错拒绝
  let visScope;
  let validActorIds = [];
  if (visibility === undefined || visibility === null) {
    visScope = existing?.visibility?.scope ?? 'public';
    validActorIds = [...(existing?.visibility?.actorIds ?? [])];
  } else {
    if (!VALID_DYNAMIC_SCOPES.has(visibility?.scope)) {
      return failResult('INVALID_VISIBILITY', `非法的动态条目可见范围：${String(visibility?.scope)}`);
    }
    visScope = visibility.scope;
    const rawActorIds = Array.isArray(visibility?.actorIds) ? visibility.actorIds : [];
    validActorIds = visScope === 'actors'
      ? [...new Set(rawActorIds.filter(aid => library.index.charactersById.has(aid) || Boolean(runtimeState.roamingActors?.[aid])))]
      : [];
    if (visScope === 'actors' && validActorIds.length === 0) {
      return failResult('INVALID_VISIBILITY', 'visibility.scope="actors" 时必须指定至少一个合法人物 ID');
    }
  }

  let rel;
  if (reliability === undefined || reliability === null) {
    rel = existing?.reliability ?? 'verified';
  } else {
    if (!VALID_RELIABILITIES.includes(reliability)) {
      return failResult('INVALID_RELIABILITY', `非法的动态条目可信度：${String(reliability)}`);
    }
    rel = reliability;
  }

  const cleanTags = [...new Set(
    (Array.isArray(tags) ? tags : [])
      .map(t => String(t ?? '').trim())
      .filter(t => t.length >= 1)
      .slice(0, 5),
  )];
  if (cleanTags.length === 0) cleanTags.push(...(existing?.tags?.length ? existing.tags : ['动态演化']));

  const curTurn = Number(runtimeState.turn) || 0;
  let superseded = null;
  const replacedEntry = supersedesId && supersedesId !== resolvedId ? prior(supersedesId) : null;
  if (replacedEntry) {
    nextState.dynamicEntries[supersedesId] = { ...replacedEntry };
    nextState.dynamicEntries[supersedesId].status = 'superseded';
    nextState.dynamicEntries[supersedesId].supersededBy = resolvedId;
    nextState.dynamicEntries[supersedesId].updatedAtTurn = curTurn;
    superseded = supersedesId;
  }

  const entry = {
    id: resolvedId,
    title: cleanTitle,
    kind: 'fact',
    tags: cleanTags,
    text: cleanText,
    visibility: { scope: visScope, actorIds: validActorIds },
    reliability: rel,
    status: 'active',
    supersededBy: null,
    createdAtTurn: existing?.createdAtTurn ?? curTurn,
    updatedAtTurn: curTurn,
    sourceTurnId: sourceTurnId ?? existing?.sourceTurnId ?? null,
    pinned: pinned === undefined ? existing?.pinned === true : pinned === true,
    lastHitAtTurn: curTurn,
  };
  nextState.dynamicEntries[resolvedId] = entry;
  archiveColdDynamicEntries(nextState);
  return { ok: true, state: nextState, entry, superseded, previousEntry: existing, replacedEntry };
}

/**
 * 将过时的运行时动态世界条目归档标记为 superseded（保留痕迹但不参与日常召回，严禁修改原书）。
 */
export function applyDynamicEntrySupersede(library, runtimeState, { id, supersededBy = null } = {}) {
  const entryId = String(id ?? '').trim();
  if (!entryId) return failResult('INVALID_ID', 'id 不能为空');
  if (library.index.entriesById.has(entryId)) {
    return failResult('ORIGINAL_ENTRY_LOCKED', `条目 ${entryId} 属于作者只读原书，禁止标记过时`);
  }
  const existing = runtimeState.dynamicEntries?.[entryId];
  if (!existing) return failResult('NOT_FOUND', `不存在动态条目：${entryId}`);
  const nextState = structuredClone(runtimeState);
  nextState.dynamicEntries[entryId].status = 'superseded';
  nextState.dynamicEntries[entryId].supersededBy = supersededBy ? String(supersededBy).trim() : null;
  nextState.dynamicEntries[entryId].updatedAtTurn = Number(runtimeState.turn) || 0;
  return { ok: true, state: nextState, id: entryId };
}

/**
 * 标准进度时钟受控推进（PbtA Clocks）：单轮每时钟限幅 [-1, +2]，满格自动触发 onCompleteEventId。
 */
export function applyClockDeltas(library, runtimeState, deltas = [], { turn, sources = [], narrativeText = '' } = {}) {
  if (!Array.isArray(deltas) || deltas.length === 0) {
    return { ok: true, state: runtimeState, changes: [], triggeredEventIds: [] };
  }
  // 按 clockId 聚合本轮净增量后再统一限幅 [-1, +2]，防止同轮数组塞多条重复项绕过限幅一次灌满
  const aggregated = new Map();
  for (const item of deltas) {
    const id = String(item?.id ?? '').trim();
    if (!id || !library.index.clocksById?.has(id)) continue;
    const rawDelta = Number(item?.delta);
    if (!Number.isFinite(rawDelta) || rawDelta === 0) continue;
    const prev = aggregated.get(id) ?? { delta: 0, reasons: [] };
    if (rawDelta > 0 && library.index.clocksById.get(id).warningAt) {
      const excerpt = typeof item.evidence === 'string' ? item.evidence.trim() : '';
      if (!turn || !excerpt || [...excerpt].length > 180) continue;
      if (!sources.some(text => text?.includes(excerpt))) {
        if (!narrativeText.includes(excerpt)) continue;
        (prev.narrativeEvidence ??= []).push(excerpt);
      }
      prev.cause = { turn, excerpt };
    }
    prev.delta += Math.trunc(rawDelta);
    const r = String(item?.reason ?? '').trim();
    if (r) prev.reasons.push(r);
    aggregated.set(id, prev);
  }
  if (aggregated.size === 0) {
    return { ok: true, state: runtimeState, changes: [], triggeredEventIds: [] };
  }

  const nextState = structuredClone(runtimeState);
  nextState.clocks ??= {};
  const changes = [];
  const triggeredEventIds = [];

  for (const [id, agg] of aggregated.entries()) {
    const def = library.index.clocksById.get(id);
    if (!def || agg.delta === 0) continue;
    const clampedDelta = Math.max(-1, Math.min(2, agg.delta));

    const cur = nextState.clocks[id] ?? { current: def.initial, completed: false };
    const repeatable = def.onMaxMode ? def.onMaxMode === 'reset_and_repeat' : def.repeatable;
    if ((cur.completed || (def.warningAt && cur.completedOnce)) && !repeatable) continue;

    const before = cur.current;
    const afterRaw = Math.max(0, Math.min(def.segments, before + clampedDelta));
    let completedNow = false;
    if (def.warningAt) {
      cur.current = afterRaw;
      if (agg.cause && clampedDelta > 0 && !cur.cause) cur.cause = agg.cause;
      if (!afterRaw) { delete cur.warning; delete cur.cause; }
    } else if (afterRaw >= def.segments) {
      completedNow = true;
      if (def.onCompleteEventId && (repeatable || !cur.completedOnce)) triggeredEventIds.push(def.onCompleteEventId);
      cur.completedOnce = true;
      if (repeatable) {
        cur.current = 0;
        cur.completed = false;
      } else {
        cur.current = def.segments;
        cur.completed = true;
      }
    } else {
      cur.current = afterRaw;
    }
    nextState.clocks[id] = cur;
    changes.push({ id, title: def.title, before, after: cur.current, segments: def.segments, completedNow, reason: agg.reasons.join('；'),
      ...(cur.current > before && agg.narrativeEvidence ? { narrativeEvidence: agg.narrativeEvidence } : {}) });
  }

  return { ok: true, state: nextState, changes, triggeredEventIds };
}

/**
 * 人物不可逆里程碑阶段推进（kind: 'milestone'，按 order 单调递增，零新表，自然随 turns.state_snapshot_json 回退）。
 */
export function applyCharacterStageTransition(library, runtimeState, { actorId, stageId, reason = '' }) {
  const ch = library.index.charactersById.get(actorId);
  if (!ch) return failResult('NOT_FOUND', `未找到固定人物：${actorId}`);
  const target = (ch.stages ?? []).find(s => s.id === stageId && s.kind === 'milestone');
  if (!target) return failResult('STAGE_NOT_FOUND', `人物 ${actorId} 未声明里程碑阶段：${stageId}`);

  const nextState = structuredClone(runtimeState);
  nextState.actors ??= {};
  const actorRuntime = nextState.actors[actorId];
  if (!actorRuntime) return failResult('NOT_FOUND', `运行态缺少人物记录：${actorId}`);

  const currentId = actorRuntime.activeStageId ?? null;
  if (currentId === stageId) {
    return failResult('STAGE_ALREADY_ACTIVE', `人物 ${actorId} 已处于里程碑阶段：${stageId}`);
  }
  const currentMilestone = currentId ? (ch.stages ?? []).find(s => s.id === currentId && s.kind === 'milestone') : null;
  if (currentMilestone && target.order <= currentMilestone.order) {
    return failResult(
      'STAGE_REGRESSION_FORBIDDEN',
      `里程碑阶段不可逆：无法从 ${currentId}(order=${currentMilestone.order}) 倒退至 ${stageId}(order=${target.order})`,
    );
  }
  actorRuntime.stageHistory ??= [];
  if (currentMilestone) {
    actorRuntime.stageHistory.push({
      stageId: currentMilestone.id,
      archivedSummary: currentMilestone.archivedSummary ?? `曾经历「${currentMilestone.label}」阶段。`,
      atTurn: runtimeState.turn ?? 0,
      reason: String(reason ?? '').trim(),
    });
  }
  rollHistory(nextState, actorId, actorRuntime.stageHistory, 12, 'stageHistory');
  actorRuntime.activeStageId = target.id;
  return { ok: true, state: nextState, actorId, previousStageId: currentId, activeStageId: target.id };
}

/**
 * 人物可逆状态叠加层切换（kind: 'state'，如受伤/伪装/微醺，可随时启停并按 priority 叠加）。
 */
export function applyCharacterStateOverlay(library, runtimeState, { actorId, overlayId, active = true }) {
  const ch = library.index.charactersById.get(actorId);
  if (!ch) return failResult('NOT_FOUND', `未找到固定人物：${actorId}`);
  const overlay = (ch.stages ?? []).find(s => s.id === overlayId && s.kind === 'state');
  if (!overlay) return failResult('OVERLAY_NOT_FOUND', `人物 ${actorId} 未声明状态叠加层：${overlayId}`);

  const nextState = structuredClone(runtimeState);
  nextState.actors ??= {};
  const actorRuntime = nextState.actors[actorId];
  if (!actorRuntime) return failResult('NOT_FOUND', `运行态缺少人物记录：${actorId}`);

  const list = Array.isArray(actorRuntime.activeOverlays) ? [...actorRuntime.activeOverlays] : [];
  if (active) {
    if (!list.includes(overlayId)) list.push(overlayId);
  } else {
    const idx = list.indexOf(overlayId);
    if (idx !== -1) list.splice(idx, 1);
  }
  actorRuntime.activeOverlays = list;
  return { ok: true, state: nextState, actorId, overlayId, active: Boolean(active), activeOverlays: list };
}

const MAX_SCENE_TRACES_PER_LOCATION = 3;
const DEFAULT_SCENE_TRACE_DECAY_TURNS = 10;

/**
 * 读取指定地点尚未衰减的物理痕迹（按地点严格隔离，上限 3 条）。
 */
export function getActiveSceneTraces(runtimeState, locationId) {
  const point = locationId === runtimeState.locationId ? runtimeState.localPoint : '';
  return liveTraces(runtimeState, locationId).filter(row => (row.localPoint ?? '') === (point ?? ''))
    .slice(-MAX_SCENE_TRACES_PER_LOCATION);
}

function liveTraces(runtimeState, locationId) {
  const locId = String(locationId ?? '').trim();
  if (!locId) return [];
  const currentTurn = Number(runtimeState?.turn) || 0;
  const raw = runtimeState?.sceneTraces?.[locId];
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return raw
    .filter(item => item && typeof item.text === 'string' && item.text.trim() && (item.expiresAtWorldMinutes !== undefined
      ? item.expiresAtWorldMinutes > runtimeState.time : (Number(item.expiresAtTurn) || 0) > currentTurn));
}

/**
 * 记录地点物理痕迹（单地点最多保留 3 条，默认 10 轮衰减，按地点隔离，轮回重置清零）。
 */
export function applySceneTraceRecord(library, runtimeState, {
  locationId,
  text,
  decayTurns,
  ttlMinutes = 360,
  id = null,
}) {
  const locId = String(locationId ?? runtimeState?.locationId ?? '').trim();
  const cleanText = String(text ?? '').trim().slice(0, 120);
  if (!locId) return failResult('INVALID_LOCATION', '记录场景痕迹需要有效的 locationId');
  if (library?.index?.locationsById?.size > 0 && !library.index.locationsById.has(locId)) {
    return failResult('UNKNOWN_LOCATION', `未知地点：${locId}`);
  }
  if (!cleanText) return failResult('INVALID_TRACE', '场景痕迹 text 不能为空');

  const safeDecay = Math.max(1, Math.min(100, Math.round(Number(decayTurns) || DEFAULT_SCENE_TRACE_DECAY_TURNS)));
  const currentTurn = Number(runtimeState?.turn) || 0;
  const nextState = structuredClone(runtimeState);
  nextState.sceneTraces ??= {};
  const all = liveTraces(nextState, locId);
  const point = locId === nextState.locationId ? nextState.localPoint ?? '' : '';
  const existing = all.filter(row => (row.localPoint ?? '') === point);
  const trace = {
    id: typeof id === 'string' && id.trim() ? id.trim() : `trace_${locId}_t${currentTurn}_${existing.length + 1}`,
    text: cleanText,
    createdAtTurn: currentTurn,
    ...(point && { localPoint: point }),
    decayTurns: safeDecay,
    ...(decayTurns === undefined ? { expiresAtWorldMinutes: runtimeState.time + Math.max(1, Number(ttlMinutes) || 360) } : { expiresAtTurn: currentTurn + safeDecay }),
  };
  const updated = [...existing.filter(item => item.id !== trace.id), trace].slice(-MAX_SCENE_TRACES_PER_LOCATION);
  nextState.sceneTraces[locId] = [...all.filter(row => (row.localPoint ?? '') !== point), ...updated].slice(-24);
  return { ok: true, state: nextState, locationId: locId, trace, traces: updated };
}

/** 按需读取动态路人生态原型（突破静态前缀 6 条截断限制）。 */
export function readRoamingMaterial(library, { materialId = null, keyword = '', domain = '', limit = 6 } = {}) {
  const list = library?.characters?.roamingPool?.materials ?? [];
  if (materialId) {
    const found = list.find(m => m.id === materialId);
    return found ? { ok: true, items: [found] } : failResult('NOT_FOUND', `未找到路人原型：${materialId}`);
  }
  const kw = String(keyword ?? '').trim().toLowerCase();
  const dom = String(domain ?? '').trim().toLowerCase();
  const matched = list.filter(m => {
    if (dom && String(m.domain ?? '').toLowerCase() !== dom) return false;
    if (!kw) return true;
    const hay = `${m.id} ${m.title ?? ''} ${m.domain ?? ''} ${m.dimension ?? ''} ${(m.tags ?? []).join(' ')} ${m.text ?? ''}`.toLowerCase();
    return hay.includes(kw);
  });
  return { ok: true, total: matched.length, items: matched.slice(0, Math.max(1, Math.min(20, Number(limit) || 6))) };
}

function matchesEventScene(event, state) {
  const { phases, locations } = event.triggers ?? {};
  return (!phases?.length || phases.includes(state.phase))
    && (!locations?.length || locations.includes(state.locationId));
}

/** 事件池与判官显式回传共用门控，纯事件标记没有对应的设定实体。 */
export function createArbiterEventCheck(library, runtimeState, ledgerState = runtimeState.ledger) {
  const check = createEntryEligibility(library, { ...runtimeState, ledger: ledgerState });
  return id => {
    if (library.index.guardedEvents.has(id)) return false;
    const entry = library.index.entriesById.get(id);
    return !entry || (!entry.excludeRoles?.includes('arbiter') && check(entry).ok
      && (entry.family !== 'event_node' || matchesEventScene(entry, runtimeState)));
  };
}

/** 确定性事件池前置筛查：按 phase / location / once / cooldown / requiresLedger / requiresClocks 筛出本轮已达标事件候选。 */
export function listEligibleEventNodes(library, runtimeState, ledgerState = runtimeState.ledger, { limit = 3 } = {}) {
  const out = [];
  const allowed = createArbiterEventCheck(library, runtimeState, ledgerState);
  for (const e of library.index.eventNodes) {
    if (allowed(e.id)) out.push(e);
  }
  return out.sort((a, b) => (b.priority ?? 50) - (a.priority ?? 50)).slice(0, Math.max(1, Number(limit) || 3));
}

/** 已跨日衰减的一次性时钟只保留事件事实，不再作为满格强制执行。 */
export function pastClockEvents(library, state) {
  const past = [];
  for (const [id, clk] of library.index.guardedEvents) {
    const rt = state.clocks?.[clk.id];
    if (!rt?.completedOnce || rt.completed || rt.current >= clk.segments || !state.completedEvents.includes(id)) continue;
    const event = library.index.entriesById.get(id);
    if (!event.excludeRoles?.includes('arbiter')) past.push(arbiterEventDefinition(library, event));
  }
  return past;
}

/** 读取已满格进度时钟的硬后果清单，供每轮 Arbiter 强制执行。 */
export function listCappedClocks(library, runtimeState) {
  const out = [];
  for (const clk of library?.lore?.clocks ?? []) {
    const rt = runtimeState?.clocks?.[clk.id];
    const current = rt ? Number(rt.current ?? clk.initial) : clk.initial;
    if (clk.warningAt && !rt?.completedOnce) continue;
    if (current >= clk.segments || rt?.completed) {
      // 一次性事件兑现后常规检索会判 once_consumed。此时再把原作者定义交给判官。
      const event = clk.warningAt && library.index.entriesById.get(clk.onCompleteEventId);
      out.push({
        id: clk.id,
        title: clk.title,
        current,
        segments: clk.segments,
        hardConsequence: clk.hardConsequence || '',
        onCompleteEventId: clk.onCompleteEventId || null,
        ...(event && !event.excludeRoles?.includes('arbiter') && { completedEvent: arbiterEventDefinition(library, event) }),
      });
    }
  }
  return out;
}

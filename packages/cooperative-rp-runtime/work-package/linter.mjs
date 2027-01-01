// Living-World 作品静态体检器（0 模型成本）：
// 开箱即帮作者与制卡 AI 抓出 6 类真实制卡暗坑：
// 1. 孤岛地点（开局多跳寻路到不了的死角）；
// 2. 日程/开局人物与地点引用空悬；
// 3. 断头事件（requires 无人能产出）与断头时钟/成长轨；
// 4. 早期剧透漏标风险（含后期标签/阶段却常驻公开）；
// 5. 硬账动作与 UI 投影引用错误（特别是误把 world_only 幕后字段投影到玩家屏幕！）；
// 6. 首轮静态前缀过胖告警（提醒把大段背景从 constant 改为 smart 保 KV 缓存）。

import { buildStaticSystemPrompt } from '../team-engine/skills.mjs';

function findReachableLocationIds(library, startId) {
  const visited = new Set();
  if (!startId || !library.index.locationsById.has(startId)) return visited;
  visited.add(startId);
  const queue = [startId];
  while (queue.length > 0) {
    const cur = queue.shift();
    const loc = library.index.locationsById.get(cur);
    for (const r of loc?.routes ?? []) {
      if (!visited.has(r.to) && library.index.locationsById.has(r.to)) {
        visited.add(r.to);
        queue.push(r.to);
      }
    }
  }
  return visited;
}

/**
 * 对已编译的 `lw-work/v1` 作品包（或纯 `lw-setting-library/v1` 设定库）执行 0 成本静态体检。
 */
export function lintLwWork(workOrLibrary, { maxNarratorStaticChars = 80000, maxArbiterStaticChars = 120000 } = {}) {
  const isWork = Boolean(workOrLibrary?.library && workOrLibrary?.manifest);
  const work = isWork ? workOrLibrary : null;
  const library = isWork ? workOrLibrary.library : workOrLibrary;
  if (!library?.index) {
    throw Object.assign(new Error('lintLwWork 需要已编译的 lw-work/v1 或 lw-setting-library/v1 对象'), { code: 'LINT_INVALID_INPUT' });
  }

  const errors = [];
  const warnings = [];
  const addError = (code, message, detail = {}) => errors.push({ severity: 'error', code, message, ...detail });
  const addWarn = (code, message, detail = {}) => warnings.push({ severity: 'warning', code, message, ...detail });

  // 1. 孤岛地点检查
  const startLoc = library.world.opening.locationId;
  const reachable = findReachableLocationIds(library, startLoc);
  for (const loc of library.lore.locations) {
    if (!reachable.has(loc.id)) {
      addWarn('ISOLATED_LOCATION', `地点「${loc.name}」(${loc.id}) 从开局地点 ${startLoc} 经多跳寻路无法到达`, { locationId: loc.id });
    }
  }

  // 2. 人物日程地点与成长轨检查
  for (const ch of library.characters.fixed) {
    for (const slot of ch.schedule ?? []) {
      if (slot.locationId && !library.index.locationsById.has(slot.locationId)) {
        addError('SCHEDULE_UNKNOWN_LOCATION', `人物「${ch.name}」日程 ${slot.id} 指向不存在的地点：${slot.locationId}`, {
          actorId: ch.id,
          scheduleId: slot.id,
          locationId: slot.locationId,
        });
      }
    }
    for (const track of ch.growth?.attitudeTracks ?? []) {
      if (!Array.isArray(track.stages) || track.stages.length < 2) {
        addWarn('GROWTH_TRACK_TOO_SHORT', `人物「${ch.name}」态度轨 ${track.id ?? track.targetId} 阶段数不足 2 级`, { actorId: ch.id });
      }
      for (const key of ['trustThreshold', 'minTrust', 'minTurns']) {
        if (track[key] !== undefined && (typeof track[key] !== 'number' || !Number.isFinite(track[key]) || track[key] < 0)) {
          addWarn('GROWTH_SLOW_BURN_INVALID', `人物「${ch.name}」态度轨 ${track.id ?? track.targetId} 的慢热参数 ${key} 须为非负有限数值`, {
            actorId: ch.id,
            field: key,
            value: track[key],
          });
        }
      }
    }
    // v1.1 多阶段角色 stages[] / tensions / dossier.revealMinStage 体检
    const milestoneOrders = new Set();
    const declaredStageIds = new Set((ch.stages ?? []).map(s => s.id));
    const attitudeStageNames = new Set((ch.growth?.attitudeTracks ?? []).flatMap(t => t.stages ?? []));
    for (const st of ch.stages ?? []) {
      if (st.kind === 'milestone') {
        if (milestoneOrders.has(st.order)) {
          addWarn('STAGE_DUPLICATE_ORDER', `人物「${ch.name}」存在相同顺序号(order=${st.order})的里程碑阶段：${st.id}`, {
            actorId: ch.id,
            stageId: st.id,
            order: st.order,
          });
        }
        milestoneOrders.add(st.order);
      }
    }
    for (const targetId of Object.keys(ch.tensions ?? {})) {
      if (targetId !== 'player' && !library.index.charactersById.has(targetId)) {
        addWarn('TENSION_UNKNOWN_TARGET', `人物「${ch.name}」的 tensions 引用了未声明的人物 ID：${targetId}`, {
          actorId: ch.id,
          targetId,
        });
      }
    }
    for (const d of ch.dossier ?? []) {
      if (d.revealMinStage && !declaredStageIds.has(d.revealMinStage) && !attitudeStageNames.has(d.revealMinStage)) {
        addWarn('DOSSIER_UNKNOWN_REVEAL_STAGE', `人物「${ch.name}」底档 ${d.dimension}:${d.slotId} 的 revealMinStage 引用了未声明阶段：${d.revealMinStage}`, {
          actorId: ch.id,
          slotId: d.slotId,
          revealMinStage: d.revealMinStage,
        });
      }
    }
  }

  // 3. 断头事件与时钟检查
  const producibleEvents = new Set();
  for (const e of library.index.allEntries) {
    if (e.family === 'event_node') producibleEvents.add(e.id);
    if (e.effects?.emitEventId) producibleEvents.add(e.effects.emitEventId);
  }
  const libraryClocks = library.lore?.clocks ?? [];
  for (const clk of libraryClocks) {
    if (clk.onCompleteEventId) producibleEvents.add(clk.onCompleteEventId);
  }
  for (const act of work?.actions ?? []) {
    for (const eid of act.effects?.emitEvents ?? []) producibleEvents.add(eid);
  }
  for (const e of library.index.allEntries) {
    for (const reqId of e.requires ?? []) {
      if (!producibleEvents.has(reqId)) {
        addWarn('UNPRODUCIBLE_REQUIRED_EVENT', `条目「${e.title}」(${e.id}) 依赖事件 ${reqId}，但作品内未声明任何事件节点/时钟/动作产出该事件（若依赖判官自由触发请核对命名）`, {
          entryId: e.id,
          eventId: reqId,
        });
      }
    }
  }

  // 4. 早期剧透漏标风险检查（rules 规则族本身用于约束边界与防剧透，不应误报为剧透正文）
  const SPOILER_TAG_RE = /后期|剧透|真相|终局|核心秘密|高阶|spoiler/i;
  for (const e of library.index.allEntries) {
    if (e.family === 'rules') continue;
    const looksSensitive = e.tags.some(t => SPOILER_TAG_RE.test(t)) || SPOILER_TAG_RE.test(e.title);
    if (looksSensitive && e.mode === 'constant' && e.initialVisibility?.scope === 'public') {
      addWarn('POSSIBLE_EARLY_SPOILER', `条目「${e.title}」(${e.id}) 带有后期/秘密特征，却设为常驻公开（constant + public），容易首轮剧透`, {
        entryId: e.id,
      });
    }
  }

  // 5. 硬账动作与 UI 投影引用检查（严禁把 world_only 幕后字段投影到玩家屏幕！）
  if (work) {
    const ledgerFields = work.ledger?.fields ?? {};
    const clockIds = new Set(libraryClocks.map(c => c.id));
    for (const act of work.actions ?? []) {
      for (const lid of act.requires.locationIds) {
        if (!library.index.locationsById.has(lid)) {
          addError('ACTION_UNKNOWN_LOCATION', `动作「${act.title}」(${act.id}) 引用了不存在的地点：${lid}`, { actionId: act.id, locationId: lid });
        }
      }
      for (const k of [
        ...Object.keys(act.requires.ledger ?? {}),
        ...Object.keys(act.effects.ledgerDelta ?? {}),
        ...Object.keys(act.effects.ledgerSet ?? {}),
      ]) {
        if (!ledgerFields[k]) {
          addError('ACTION_UNKNOWN_LEDGER_FIELD', `动作「${act.title}」(${act.id}) 引用了未声明的硬账字段：${k}`, { actionId: act.id, field: k });
        }
      }
      if (act.receiptTemplate) {
        for (const m of act.receiptTemplate.matchAll(/\{\{\s*ledger\.([a-zA-Z0-9_-]+)\s*\}\}/g)) {
          const k = m[1];
          const def = ledgerFields[k];
          if (!def) {
            addError('ACTION_UNKNOWN_LEDGER_FIELD', `动作「${act.title}」(${act.id}) 回执模板引用了未声明字段：${k}`, { actionId: act.id, field: k });
          } else if (act.visibility !== 'world_only' && def.visibility === 'world_only') {
            addError('ACTION_RECEIPT_LEAKS_WORLD_ONLY_FIELD', `公开动作「${act.title}」(${act.id}) 回执模板试图插入幕后机密字段 ${k} (world_only)，已被拦截`, { actionId: act.id, field: k });
          }
        }
      }
    }

    const BUILTIN_UI_PATHS = new Set(['time', 'phase', 'cycle', 'location.id', 'location.name', 'present.names', 'present.ids']);
    for (const [alias, sourcePath] of Object.entries(work.ui?.projection ?? {})) {
      if (BUILTIN_UI_PATHS.has(sourcePath)) continue;
      if (sourcePath.startsWith('ledger.') || sourcePath.startsWith('ai.')) {
        const k = sourcePath.startsWith('ai.') ? sourcePath.slice('ai.'.length) : sourcePath.slice('ledger.'.length);
        const def = ledgerFields[k];
        if (!def) {
          addError('UI_UNKNOWN_LEDGER_FIELD', `UI 投影字段「${alias}」引用了不存在的状态字段：${k}`, { alias, sourcePath });
        } else if (def.visibility === 'world_only') {
          addError('UI_LEAKS_WORLD_ONLY_FIELD', `UI 投影字段「${alias}」试图把幕后机密字段 ${k} (world_only) 暴露到玩家屏幕，已被拦截`, { alias, sourcePath });
        }
        continue;
      }
      if (sourcePath.startsWith('characters.')) {
        const cid = sourcePath.slice('characters.'.length).split('.')[0];
        if (!library.index.charactersById.has(cid)) {
          addError('UI_UNKNOWN_CHARACTER', `UI 投影字段「${alias}」引用了不存在的人物：${cid}`, { alias, sourcePath });
        }
        continue;
      }
      if (sourcePath.startsWith('uiState.')) {
        continue;
      }
      if (sourcePath.startsWith('events.') && sourcePath.endsWith('.title')) {
        const node = library.index.entriesById.get(sourcePath.slice('events.'.length, -'.title'.length));
        if (node?.family !== 'event_node' || node.initialVisibility.scope !== 'public') {
          addError('UI_EVENT_NOT_PUBLIC', '事件标题投影必须引用公开事件：' + alias, { alias, sourcePath });
        }
        continue;
      }
      if (sourcePath.startsWith('clocks.')) {
        const cid = sourcePath.slice('clocks.'.length).split('.')[0];
        const clk = libraryClocks.find(c => c.id === cid);
        if (!clockIds.has(cid)) {
          addError('UI_UNKNOWN_CLOCK', `UI 投影字段「${alias}」引用了不存在的时钟：${cid}`, { alias, sourcePath });
        } else if (clk?.visibility?.scope === 'world_only') {
          addError('UI_LEAKS_WORLD_ONLY_CLOCK', `UI 投影字段「${alias}」试图把幕后暗流时钟 ${cid} (world_only) 暴露到玩家屏幕，已被拦截`, { alias, sourcePath });
        }
        continue;
      }
      addWarn('UI_UNKNOWN_PROJECTION_PATH', `UI 投影字段「${alias}」使用了未识别路径：${sourcePath}`, { alias, sourcePath });
    }
    for (const e of library.index.allEntries) {
      for (const k of Object.keys(e.requiresLedger ?? {})) {
        if (!ledgerFields[k]) {
          addError('ENTRY_UNKNOWN_LEDGER_FIELD', `条目「${e.title}」(${e.id}) requiresLedger 引用了未声明字段：${k}`, { entryId: e.id, field: k });
        }
      }
      for (const cid of Object.keys(e.requiresClocks ?? {})) {
        if (!clockIds.has(cid)) {
          addError('ENTRY_UNKNOWN_CLOCK', `条目「${e.title}」(${e.id}) requiresClocks 引用了不存在的时钟：${cid}`, { entryId: e.id, clockId: cid });
        }
      }
    }
  }

  // 6. 首轮静态前缀体量与缓存破坏检查（防止大世界书全设 constant 或顶层放 {{random}} 击穿前缀缓存）
  const RANDOM_CACHE_RE = /\{\{\s*(?:random|pick|roll)\s*(?:::|:|\s)/i;
  for (const [fieldName, text] of [['world.premise', library.world?.premise], ['world.narrativeStyle', library.world?.narrativeStyle]]) {
    if (typeof text === 'string' && RANDOM_CACHE_RE.test(text)) {
      addWarn('PREFIX_CACHE_RANDOM_MACRO', `顶层静态字段 ${fieldName} 含 {{random}}/{{pick}}/{{roll}} 宏，每轮跳变会击穿前缀缓存`, { field: fieldName });
    }
  }
  for (const e of library.index.allEntries) {
    if (e.mode === 'constant' && typeof e.text === 'string' && RANDOM_CACHE_RE.test(e.text)) {
      addWarn('PREFIX_CACHE_RANDOM_MACRO', `常驻条目「${e.title}」(${e.id}) 含 {{random}}/{{pick}}/{{roll}} 宏，每轮跳变会击穿前缀缓存`, { entryId: e.id });
    }
  }
  const narratorStaticChars = buildStaticSystemPrompt(library, 'narrator', null, { work }).length;
  const arbiterStaticChars = buildStaticSystemPrompt(library, 'arbiter', null, { work }).length;
  if (narratorStaticChars > maxNarratorStaticChars) {
    addWarn('HEAVY_NARRATOR_STATIC_PREFIX', `主笔首轮常驻静态前缀达 ${narratorStaticChars} 字符（建议 <= ${maxNarratorStaticChars}）；作品总字数与按需设定库存不设上限，请把非首轮必需设定从 constant 改为 smart 按需触发以保前缀缓存`, {
      narratorStaticChars,
    });
  }
  if (arbiterStaticChars > maxArbiterStaticChars) {
    addWarn('HEAVY_ARBITER_STATIC_PREFIX', `判官首轮常驻静态前缀达 ${arbiterStaticChars} 字符（建议 <= ${maxArbiterStaticChars}）；作品总字数不设限，建议把大世界书条目改为按需检索以保常驻区精干`, {
      arbiterStaticChars,
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      locationsCount: library.lore.locations.length,
      reachableLocationsCount: reachable.size,
      entriesCount: library.index.allEntries.length,
      fixedCharactersCount: library.characters.fixed.length,
      clocksCount: libraryClocks.length,
      ledgerFieldsCount: Object.keys(work?.ledger?.fields ?? {}).length,
      actionsCount: (work?.actions ?? []).length,
      uiTemplatesCount: (work?.ui?.templates ?? []).length,
      narratorStaticChars,
      arbiterStaticChars,
    },
  };
}

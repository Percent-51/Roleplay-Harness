// Pure shared helpers for Workshop old-save sync error handling (C1-rule323-ip16-b)
// and AT worldbook categoryPath / AI agentHint draft request parity (A2 §705).

import { workshopWorldbookUiEntry } from './workshop-session.mjs';

const STATE_INCOMPAT_RE = /面板变量归属不同|状态结构|stateSchema|缺少必填|状态校验失败/i;

/**
 * Classify a failure from `saveCardSyncPreview` / `saveCardSyncApply` / `saveCardSyncUndo`.
 * Never masks refusal as upgraded or instructs blind retry when state schema is incompatible.
 */
export function classifySaveCardSyncFailure(error, { isUncertain = false } = {}) {
  const code = String(error?.code || '').trim().toUpperCase();
  const detail = String(error?.message || error || '').trim();

  if (isUncertain) {
    return {
      kind: 'uncertain-receipt',
      code: code || 'UNCERTAIN_RECEIPT',
      preserveOriginal: true,
      suggestNewSave: false,
      retryPreview: false,
      mustReconcile: true,
      title: '同步回执丢失，结果待核实',
      summary: '尚未确认本次同步是否已写入；系统不会自动重发，请先重新读取本档当前状态后再决定。',
      actionHint: '核查本档当前状态',
      detail
    };
  }

  if (code === 'STATE_INVALID' || code === 'SAVE_INVALID' || STATE_INCOMPAT_RE.test(detail)) {
    return {
      kind: 'state-incompatible',
      code: code || 'STATE_INVALID',
      preserveOriginal: true,
      suggestNewSave: true,
      retryPreview: false,
      mustReconcile: false,
      title: '旧档状态与新版不兼容，无法直接同步',
      summary: '原存档与既有聊天已完整保留、未被改写，也不会静默补零伪装升级。请保留原档，并使用新版本另开一局游玩。',
      actionHint: '保留原档 · 用新版另开一局',
      detail
    };
  }

  if (code === 'PLAY_WORK_VERSION_MISSING') {
    return {
      kind: 'version-missing',
      code,
      preserveOriginal: true,
      suggestNewSave: true,
      retryPreview: false,
      mustReconcile: false,
      title: '本局记录的旧卡版本已不可用',
      summary: '原存档未被改动，但无法与新版直接计算同步差异。请保留原档，或使用新版本另开一局。',
      actionHint: '保留原档 · 用新版另开一局',
      detail
    };
  }

  if (code === 'TURN_BUSY') {
    return {
      kind: 'turn-busy',
      code,
      preserveOriginal: true,
      suggestNewSave: false,
      retryPreview: true,
      mustReconcile: false,
      title: '当前楼层仍在生成或结算中',
      summary: '原存档未做变更。请等本轮正文与结算完成后再重新预览同步。',
      actionHint: '完成后重试',
      detail
    };
  }

  if (['REVISION_STALE', 'NATIVE_EDIT_CONFLICT', 'MIGRATION_BUSY', 'WORKSHOP_COPY_STALE', 'ST_WORLDBOOK_CHOICE'].includes(code)) {
    return {
      kind: 'stale-or-conflict',
      code,
      preserveOriginal: true,
      suggestNewSave: false,
      retryPreview: true,
      mustReconcile: false,
      title: '存档或作品版本已变化',
      summary: '原存档未做变更，请重新核对最新差异后再提交。',
      actionHint: '重新预览差异',
      detail
    };
  }

  if (code === 'ST_DEFINITION_BASELINE') {
    return {
      kind: 'definition-baseline',
      code,
      preserveOriginal: true,
      suggestNewSave: false,
      retryPreview: false,
      mustReconcile: false,
      title: '原卡基线记录不完整',
      summary: detail || '当前旧档缺少原卡基线定义，未改写原档。',
      actionHint: '保留原档',
      detail
    };
  }

  return {
    kind: 'error',
    code: code || 'SYNC_FAILED',
    preserveOriginal: true,
    suggestNewSave: false,
    retryPreview: true,
    mustReconcile: false,
    title: '存档同步未完成',
    summary: detail || '同步未成功，原存档保持不变。',
    actionHint: '检查后重试',
    detail
  };
}

function splitCategorySegments(raw) {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw.split(/[\/／]/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

/**
 * Normalize AT worldbook `categoryPath` (with `group` fallback only when `categoryPath` is absent/empty).
 */
export function formatAtWorldbookCategoryPath(entry) {
  if (!entry || typeof entry !== 'object') {
    return { path: '', topCategory: '', segments: [], hasExplicitCategoryPath: false };
  }
  const explicitSegments = splitCategorySegments(entry.categoryPath);
  if (explicitSegments.length > 0) {
    return {
      path: explicitSegments.join(' / '),
      topCategory: explicitSegments[0],
      segments: explicitSegments,
      hasExplicitCategoryPath: true
    };
  }
  const fallbackSegments = splitCategorySegments(entry.group);
  return {
    path: fallbackSegments.join(' / '),
    topCategory: fallbackSegments[0] || '',
    segments: fallbackSegments,
    hasExplicitCategoryPath: false
  };
}

/**
 * Aggregate top-level AT worldbook category counts sorted by descending count then locale name.
 */
export function collectAtWorldbookCategories(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const counts = new Map();
  let categorizedCount = 0;
  let uncategorizedCount = 0;

  for (const entry of list) {
    const info = formatAtWorldbookCategoryPath(entry);
    if (!info.topCategory) {
      uncategorizedCount++;
      continue;
    }
    categorizedCount++;
    counts.set(info.topCategory, (counts.get(info.topCategory) || 0) + 1);
  }

  const categories = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name, 'zh-CN'));

  return {
    categories,
    categorizedCount,
    uncategorizedCount,
    total: list.length
  };
}

/**
 * Build a concise, accurate AI drafting request for an AT worldbook entry's `agentHint`.
 * Respects whether the card carries `stCompatibility` vs pure native AT authoring.
 */
export function buildAtAgentHintDraftRequest({ entry, cardTitle = '', hasStCompat = false } = {}) {
  const title = String(entry?.comment || entry?.title || entry?.name || entry?.id || '当前条目').trim();
  const id = entry?.id ? String(entry.id).trim() : '';
  const cat = formatAtWorldbookCategoryPath(entry);
  const rawContent = String(entry?.content || '').trim();
  const excerpt = rawContent.length > 240 ? `${rawContent.slice(0, 240)}…` : rawContent;
  const currentHint = String(entry?.agentHint || '').trim();
  const lines = [
    `请帮我为${cardTitle ? `《${cardTitle}》` : '当前作品'}的世界书条目「${title}」${id ? `（ID：${id}）` : ''}起草一句简明、准确的「AI 查阅指引（agentHint）」，先给我看建议稿，等我确认后再写入草稿。`
  ];
  if (cat.path) lines.push(`分类路径：${cat.path}`);
  if (currentHint) lines.push(`当前指引：${currentHint}`);
  if (excerpt) lines.push(`条目正文摘录：${excerpt}`);
  lines.push(hasStCompat
    ? '要求：用自然语言说明在什么剧情或情境下值得 AI 主动查阅这条设定；不要修改原卡已有的触发关键词与触发条件。'
    : '要求：用自然语言说明在什么剧情或情境下值得 AI 主动查阅这条设定，减少穷举触发关键词的负担。');
  return lines.join('\n');
}

/**
 * Append a generated request to the author's existing input draft verbatim.
 * NEVER trims or mutates `prevDraft`.
 */
export function appendDraftVerbatim(prevDraft, request) {
  const prev = typeof prevDraft === 'string' ? prevDraft : '';
  const req = String(request ?? '');
  if (prev.length > 0) return `${prev}\n\n${req}`;
  return req;
}

/**
 * Apply ONLY the user-selected snapshot modules (`picked`) onto `card`, `wd`, and optional `metaCard` / `lwDraft`.
 * Never mutates any module NOT listed in `picked`.
 */
export function applyWorkshopSelectiveRestore({ card, wd, snap, picked, metaCard = null, lwDraft = null } = {}) {
  const actuallyRestored = [];
  const missingModules = [];
  const selected = Array.isArray(picked) ? picked : [];
  const source = snap && typeof snap === 'object' ? snap : {};
  if (!card || !selected.length) return { actuallyRestored, missingModules };

  if (card.systemId === 'living-world') {
    if (!source.lwPkg || !lwDraft) {
      return { actuallyRestored, missingModules: [...selected], lwUnavailable: true };
    }
    lwDraft.pkg = structuredClone(source.lwPkg);
    lwDraft.dirty = true;
    if (source.title) card.title = source.title;
    if (source.synopsis != null) card.synopsis = source.synopsis;
    actuallyRestored.push(...selected);
    return { actuallyRestored, missingModules };
  }

  if (!wd || typeof wd !== 'object') return { actuallyRestored, missingModules };

  const isAtCard = Boolean(
    metaCard && (
      metaCard.format === 'agent-tavern-pack/v1'
      || (metaCard.id && Array.isArray(metaCard.characters))
      || Object.hasOwn(metaCard, 'originalHelper')
    )
  );

  if (selected.includes('基本与设定')) {
    let anyBasic = false;
    if (source.title !== undefined) { card.title = source.title; anyBasic = true; }
    if (source.author !== undefined) { card.author = source.author; anyBasic = true; }
    if (source.synopsis !== undefined) { card.synopsis = source.synopsis; anyBasic = true; }
    if (source.persona !== undefined) { wd.persona = source.persona; anyBasic = true; }
    if (source.personality !== undefined) { wd.personality = source.personality; anyBasic = true; }
    if (source.scenario !== undefined) { wd.scenario = source.scenario; anyBasic = true; }
    for (const key of ['creatorNotes', 'creatorVersion', 'mesExample', 'systemPrompt', 'postHistory', 'depthPrompt']) {
      if (Object.hasOwn(source, key) && source[key] !== undefined) {
        wd[key] = structuredClone(source[key]);
        anyBasic = true;
      }
    }
    if (anyBasic && metaCard?.data) {
      if (Object.hasOwn(source, 'creatorVersion')) {
        metaCard.data.character_version = source.creatorVersion;
      }
      const srcData = source.rawBackendCard?.data;
      if (srcData && typeof srcData === 'object') {
        if (Object.hasOwn(srcData, 'creator')) metaCard.data.creator = srcData.creator;
        if (Array.isArray(srcData.tags)) metaCard.data.tags = structuredClone(srcData.tags);
      }
    }
    if (anyBasic) actuallyRestored.push('基本与设定');
    else missingModules.push('基本与设定');
  }

  if (selected.includes('开场白')) {
    if (source.firstMes !== undefined || Array.isArray(source.greetings) || Array.isArray(source.greetingBodies) || Array.isArray(source.altGreetings)) {
      if (source.firstMes != null) wd.firstMes = source.firstMes;
      if (Array.isArray(source.greetings)) card.greetings = structuredClone(source.greetings);
      if (Array.isArray(source.greetingBodies)) wd.greetingBodies = structuredClone(source.greetingBodies);
      if (Array.isArray(source.altGreetings)) wd.altGreetings = structuredClone(source.altGreetings);
      else if (Array.isArray(source.greetingBodies)) wd.altGreetings = structuredClone(source.greetingBodies.slice(1));
      actuallyRestored.push('开场白');
    } else {
      missingModules.push('开场白');
    }
  }

  if (selected.includes('角色世界书')) {
    const rawWbEntries = source.rawBackendCard?.data?.character_book?.entries
      ?? source.rawBackendCard?.stCompatibility?.worldbook?.entries
      ?? source.rawBackendCard?.worldbook;
    const rawWbList = Array.isArray(rawWbEntries)
      ? rawWbEntries
      : (rawWbEntries && typeof rawWbEntries === 'object' ? Object.values(rawWbEntries) : null);
    if (Array.isArray(source.stWorldbook) || Array.isArray(rawWbList)) {
      wd.stWorldbook = Array.isArray(source.stWorldbook)
        ? structuredClone(source.stWorldbook)
        : rawWbList.map((entry, idx) => workshopWorldbookUiEntry(entry, idx));
      if (isAtCard && metaCard && source.rawBackendCard) {
        if (Array.isArray(source.rawBackendCard.worldbook)) {
          metaCard.worldbook = structuredClone(source.rawBackendCard.worldbook);
        }
        if (source.rawBackendCard.stCompatibility?.worldbook && typeof source.rawBackendCard.stCompatibility.worldbook === 'object') {
          metaCard.stCompatibility = metaCard.stCompatibility && typeof metaCard.stCompatibility === 'object'
            ? { ...metaCard.stCompatibility }
            : {};
          metaCard.stCompatibility.worldbook = structuredClone(source.rawBackendCard.stCompatibility.worldbook);
        }
      } else if (metaCard?.data && source.rawBackendCard?.data?.character_book) {
        metaCard.data.character_book = structuredClone(source.rawBackendCard.data.character_book);
      }
      actuallyRestored.push('角色世界书');
    } else {
      missingModules.push('角色世界书');
    }
  }

  if (selected.includes('局部正则')) {
    if (isAtCard) {
      const srcCompatRx = Array.isArray(source.rawBackendCard?.stCompatibility?.regexScripts)
        ? source.rawBackendCard.stCompatibility.regexScripts
        : null;
      const srcDisplayRules = Array.isArray(source.rawBackendCard?.displayRules)
        ? source.rawBackendCard.displayRules
        : null;
      if (Array.isArray(source.stRegexes) || srcCompatRx || srcDisplayRules) {
        if (Array.isArray(source.stRegexes)) {
          wd.stRegexes = structuredClone(source.stRegexes);
        }
        if (metaCard && (srcCompatRx || Array.isArray(metaCard.stCompatibility?.regexScripts))) {
          metaCard.stCompatibility = metaCard.stCompatibility && typeof metaCard.stCompatibility === 'object'
            ? { ...metaCard.stCompatibility }
            : {};
          metaCard.stCompatibility.regexScripts = structuredClone(srcCompatRx ?? source.stRegexes ?? []);
        } else if (metaCard && srcDisplayRules) {
          metaCard.displayRules = structuredClone(srcDisplayRules);
        }
        actuallyRestored.push('局部正则');
      } else {
        missingModules.push('局部正则');
      }
    } else {
      const srcData = source.rawBackendCard?.data || source.rawBackendCard;
      const srcExt = source.rawBackendCard?.data?.extensions || source.rawBackendCard?.extensions || source.extensions;
      const rawRxKey = srcExt && typeof srcExt === 'object'
        ? (Array.isArray(srcExt.regex_scripts) ? 'regex_scripts' : (Array.isArray(srcExt.regexScripts) ? 'regexScripts' : null))
        : null;
      const hasDirectRx = Boolean(srcData && typeof srcData === 'object' && Array.isArray(srcData.regex_scripts));
      if (Array.isArray(source.stRegexes) || rawRxKey || hasDirectRx) {
        if (Array.isArray(source.stRegexes)) {
          wd.stRegexes = structuredClone(source.stRegexes);
        }
        if (metaCard && rawRxKey) {
          const targetData = metaCard.data || metaCard;
          targetData.extensions = targetData.extensions && typeof targetData.extensions === 'object'
            ? { ...targetData.extensions }
            : {};
          targetData.extensions[rawRxKey] = structuredClone(srcExt[rawRxKey]);
        }
        if (metaCard && hasDirectRx) {
          const targetData = metaCard.data || metaCard;
          targetData.regex_scripts = structuredClone(srcData.regex_scripts);
        }
        actuallyRestored.push('局部正则');
      } else {
        missingModules.push('局部正则');
      }
    }
  }

  if (selected.includes('扩展与变量UI')) {
    const hasCompleteRawCard = Boolean(
      source.rawBackendCard && typeof source.rawBackendCard === 'object' && !Array.isArray(source.rawBackendCard)
    );
    const hasRawExt = Boolean(hasCompleteRawCard || source.uiTemplates !== undefined || source.extensions !== undefined);
    if (!hasRawExt || !metaCard) {
      missingModules.push('扩展与变量UI');
    } else if (!hasCompleteRawCard && isAtCard) {
      // Legacy partial snapshots lack rawBackendCard proof for AT originalHelper / stCompatibility;
      // never guess-delete live variables or claim restoration succeeded without evidence.
      missingModules.push('扩展与变量UI（旧快照缺原脚本变量证据，未改动）');
    } else {
      const targetData = metaCard.data || metaCard;
      const srcData = hasCompleteRawCard ? (source.rawBackendCard.data || source.rawBackendCard) : {};
      if (hasCompleteRawCard) {
        if (Object.hasOwn(srcData, 'uiTemplates') && Array.isArray(srcData.uiTemplates)) {
          targetData.uiTemplates = structuredClone(srcData.uiTemplates);
        } else if (!Object.hasOwn(srcData, 'uiTemplates') && Array.isArray(source.uiTemplates) && source.uiTemplates.length > 0) {
          targetData.uiTemplates = structuredClone(source.uiTemplates);
        } else {
          delete targetData.uiTemplates;
        }
        const prevExt = targetData.extensions && typeof targetData.extensions === 'object' ? targetData.extensions : null;
        const rawSrcExt = Object.hasOwn(srcData, 'extensions') && srcData.extensions && typeof srcData.extensions === 'object'
          ? srcData.extensions
          : null;
        const nextExt = rawSrcExt ? structuredClone(rawSrcExt) : {};
        if (!selected.includes('局部正则')) {
          if (prevExt && Object.hasOwn(prevExt, 'regex_scripts')) nextExt.regex_scripts = structuredClone(prevExt.regex_scripts);
          else delete nextExt.regex_scripts;
          if (prevExt && Object.hasOwn(prevExt, 'regexScripts')) nextExt.regexScripts = structuredClone(prevExt.regexScripts);
          else delete nextExt.regexScripts;
        }
        if (!selected.includes('基本与设定')) {
          if (prevExt && Object.hasOwn(prevExt, 'depth_prompt')) nextExt.depth_prompt = structuredClone(prevExt.depth_prompt);
          else delete nextExt.depth_prompt;
        }
        if (rawSrcExt || Object.keys(nextExt).length > 0) targetData.extensions = nextExt;
        else delete targetData.extensions;

        if (Object.hasOwn(source.rawBackendCard, 'originalHelper')
          && source.rawBackendCard.originalHelper
          && typeof source.rawBackendCard.originalHelper === 'object') {
          metaCard.originalHelper = structuredClone(source.rawBackendCard.originalHelper);
        } else if (Object.hasOwn(metaCard, 'originalHelper') && metaCard.originalHelper !== undefined) {
          // For AT cards, mergeAtHelper spreads `...original` before `...incoming`, so deleting the key
          // would leave newly added variables intact on the backend; pass explicit empty groups instead.
          if (isAtCard) metaCard.originalHelper = { scripts: [], character: {} };
          else delete metaCard.originalHelper;
        }

        const prevStCompat = metaCard.stCompatibility && typeof metaCard.stCompatibility === 'object'
          ? metaCard.stCompatibility
          : null;
        if (Object.hasOwn(source.rawBackendCard, 'stCompatibility')
          && source.rawBackendCard.stCompatibility
          && typeof source.rawBackendCard.stCompatibility === 'object') {
          const nextStCompat = structuredClone(source.rawBackendCard.stCompatibility);
          if (!selected.includes('角色世界书') && prevStCompat && Object.hasOwn(prevStCompat, 'worldbook')) {
            nextStCompat.worldbook = structuredClone(prevStCompat.worldbook);
          }
          if (!selected.includes('局部正则') && prevStCompat && Object.hasOwn(prevStCompat, 'regexScripts')) {
            nextStCompat.regexScripts = structuredClone(prevStCompat.regexScripts);
          }
          metaCard.stCompatibility = nextStCompat;
        } else if (prevStCompat) {
          const keepUnselected = {};
          if (!selected.includes('角色世界书') && Object.hasOwn(prevStCompat, 'worldbook')) {
            keepUnselected.worldbook = structuredClone(prevStCompat.worldbook);
          }
          if (!selected.includes('局部正则') && Object.hasOwn(prevStCompat, 'regexScripts')) {
            keepUnselected.regexScripts = structuredClone(prevStCompat.regexScripts);
          }
          if (Object.keys(keepUnselected).length > 0) metaCard.stCompatibility = keepUnselected;
          else delete metaCard.stCompatibility;
        }
      } else {
        if (Array.isArray(source.uiTemplates)) targetData.uiTemplates = structuredClone(source.uiTemplates);
        if (source.extensions && typeof source.extensions === 'object') {
          const prevExt = targetData.extensions && typeof targetData.extensions === 'object' ? targetData.extensions : {};
          const nextExt = structuredClone(source.extensions);
          if (!selected.includes('局部正则')) {
            if (Object.hasOwn(prevExt, 'regex_scripts')) nextExt.regex_scripts = structuredClone(prevExt.regex_scripts);
            else delete nextExt.regex_scripts;
            if (Object.hasOwn(prevExt, 'regexScripts')) nextExt.regexScripts = structuredClone(prevExt.regexScripts);
            else delete nextExt.regexScripts;
          }
          if (!selected.includes('基本与设定')) {
            if (Object.hasOwn(prevExt, 'depth_prompt')) nextExt.depth_prompt = structuredClone(prevExt.depth_prompt);
            else delete nextExt.depth_prompt;
          }
          targetData.extensions = nextExt;
        }
      }
      actuallyRestored.push('扩展与变量UI');
    }
  }

  return { actuallyRestored, missingModules };
}

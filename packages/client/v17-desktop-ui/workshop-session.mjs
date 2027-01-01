import { auditAtStateSchemaLinkage, buildTrialStateLinkageNotes } from './workshop-state-linkage.mjs';
export { auditAtStateSchemaLinkage };

const messagesOf = snapshot => snapshot?.messages ?? snapshot?.stShellState?.snapshot?.messages ?? [];
const lastAssistant = snapshot => messagesOf(snapshot).findLast(row => row.role === 'assistant');
const messageKey = message => message?.id ?? message?.messageId ?? null;

export function advanceTrialSnapshot(trial, snapshot) {
  if (snapshot === trial.snapshot) return;
  const previous = trial.snapshot;
  if (messageKey(lastAssistant(previous)) !== messageKey(lastAssistant(snapshot)) ||
      messagesOf(previous).length !== messagesOf(snapshot).length) {
    trial.previousSnapshot = previous;
    trial.renderErrors = [];
  }
  trial.snapshot = snapshot;
}

const stateOf = snapshot => snapshot?.stShellState?.snapshot?.state ?? snapshot?.view?.state ?? snapshot?.state ?? snapshot?.visualUi?.snapshot?.values ?? {};
const flatten = (value, prefix = '', result = {}) => {
  for (const [key, item] of Object.entries(value ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (item && typeof item === 'object' && !Array.isArray(item)) flatten(item, path, result);
    else result[path] = item;
  }
  return result;
};
function isStTrialSnapshot(snapshot) {
  return (snapshot?.trial?.source?.runtimeId ?? snapshot?.runtimeId) === 'sillytavern'
    || snapshot?.trial?.injection?.method === 'st-writer-request';
}

function collectDuplicateEntryPositions(snapshot) {
  const injection = snapshot?.trial?.injection;
  if (!isStTrialSnapshot(snapshot) || injection?.exact !== true) return [];
  const { injectedIds, injectedEntryIndexes, notInsertedIds, notInsertedEntryIndexes } = injection;
  if (
    !Array.isArray(injectedIds)
    || !Array.isArray(injectedEntryIndexes)
    || !Array.isArray(notInsertedIds)
    || !Array.isArray(notInsertedEntryIndexes)
    || injectedIds.length !== injectedEntryIndexes.length
    || notInsertedIds.length !== notInsertedEntryIndexes.length
  ) {
    return [];
  }
  const isValidIndex = i => Number.isSafeInteger(i) && i >= 0;
  if (!injectedEntryIndexes.every(isValidIndex) || !notInsertedEntryIndexes.every(isValidIndex)) {
    return [];
  }
  const byId = new Map();
  const record = (rawId, index, field) => {
    const id = String(rawId);
    let bucket = byId.get(id);
    if (!bucket) {
      bucket = { id, injectedIndexes: [], notInsertedIndexes: [] };
      byId.set(id, bucket);
    }
    bucket[field].push(index);
  };
  for (let i = 0; i < injectedIds.length; i += 1) {
    record(injectedIds[i], injectedEntryIndexes[i], 'injectedIndexes');
  }
  for (let i = 0; i < notInsertedIds.length; i += 1) {
    record(notInsertedIds[i], notInsertedEntryIndexes[i], 'notInsertedIndexes');
  }
  const out = [];
  for (const item of byId.values()) {
    if (item.injectedIndexes.length > 0 && item.notInsertedIndexes.length > 0) {
      out.push(item);
    }
  }
  return out;
}

export function workshopTrialHealth(snapshot, previous, { visibleText, renderErrors = [], rendered = false, panelMounted = false, unreadPanel = false } = {}) {
  const messages = messagesOf(snapshot), last = lastAssistant(snapshot);
  const raw = last?.text ?? last?.content ?? '', before = flatten(stateOf(previous)), after = flatten(stateOf(snapshot));
  const changes = !previous ? [] : [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  const diagnostics = snapshot?.diagnostics ?? snapshot?.stShellState?.diagnostics ?? [];
  const errors = [...renderErrors, ...diagnostics.filter(row => row.error || row.level === 'error' || /error|failed/i.test(row.code ?? '')),
    ...(snapshot?.stShellState?.display ?? []).filter(row => row.displayError).map(row => row.displayError),
    ...(snapshot?.settlement?.error ? [snapshot.settlement.error] : [])];
  const leaks = rendered ? [...new Set((visibleText ?? '').match(/<\/?(?:UpdateVariable|ui_template_updates|JSONPatch|StatusPlaceHolder)\b>?/gi) ?? [])] : [];
  const injection = snapshot?.trial?.injection;
  const exact = injection?.exact === true;
  const isStTrial = isStTrialSnapshot(snapshot);
  return { messageId: messageKey(last), round: Math.max(0, messages.filter(row => row.role === 'user').length),
    chars: Array.from(raw).length, rendered: rendered ? (visibleText ?? '').trim().length > 0 : null,
    panelMounted, unreadPanel, leaks, errorCount: errors.length, errors: errors.map(error => typeof error === 'string' ? error : error.message ?? error.code ?? JSON.stringify(error)),
    injectedCount: exact && Number.isInteger(injection.injectedCount) ? injection.injectedCount : null,
    scannedEntries: isStTrial && exact && Number.isInteger(injection.scannedEntries) ? injection.scannedEntries : null,
    worldbookCount: snapshot?.trial?.worldbookCount ?? null,
    duplicateEntryPositions: collectDuplicateEntryPositions(snapshot),
    stateKeys: Object.keys(after).length,
    stateChanges: changes, settlement: snapshot?.settlement?.status ?? snapshot?.settlement?.state ?? null,
    rawProtocol: /<(?:UpdateVariable|ui_template_updates)\b/i.test(raw) };
}

export function trialReadingSummary(row) {
  const parts = [];
  if (row.rendered) parts.push('已显示文字');
  if (row.panelMounted) parts.push(row.unreadPanel ? '界面已挂载，内容需实测' : '界面已挂载');
  if (!parts.length) parts.push(row.rendered === false ? '未读到可见文字' : '显示待核实');
  return parts.join('，');
}

export function trialSettingsSummary(row) {
  const count = Number.isInteger(row.scannedEntries)
    ? (row.worldbookCount != null && row.worldbookCount !== row.scannedEntries
      ? `运行书共 ${row.scannedEntries} 条（稿件载体 ${row.worldbookCount} 行）`
      : `运行书共 ${row.scannedEntries} 条`)
    : (row.worldbookCount == null ? '' : `设定共 ${row.worldbookCount} 条`);
  const sent = Number.isInteger(row.injectedCount) ? `最近一次主笔收到 ${row.injectedCount} 条` : '';
  const dup = Array.isArray(row.duplicateEntryPositions) && row.duplicateEntryPositions.length > 0
    ? `同号条目解包运行书零基原位：${row.duplicateEntryPositions.map(item => `${item.id}（实投 ${item.injectedIndexes.join('、')} / 未送 ${item.notInsertedIndexes.join('、')}）`).join('；')}`
    : '';
  return [count, sent, dup].filter(Boolean).join('，');
}

export function workshopTrialFeedback(trial, playerFeedback = '', draftCard = null) {
  const rounds = trial.health.map(row => [
    `${row.round ? `第${row.round}轮` : '开场'}：原稿${row.chars}字`, trialReadingSummary(row), trialSettingsSummary(row),
    row.round ? `状态变动${row.stateChanges.length}项${row.stateChanges.length ? `（${row.stateChanges.join('、')}）` : ''}` : `初始状态${row.stateKeys}项`,
    row.settlement && `结算：${row.settlement}`,
    row.errors.length && `错误：${row.errors.join('；')}`,
    row.leaks.length && `可见文字含协议标记：${row.leaks.join('、')}`
  ].filter(Boolean).join('；')).join('\n');
  const linkageNotes = buildTrialStateLinkageNotes(trial, draftCard);
  const linkageBlock = linkageNotes.length ? `${linkageNotes.join('\n')}\n` : '';
  return `请根据隔离试玩证据定位并提出修卡方案，保留已有内容，修改前按需读取条目，不要重写整张卡。\n来源：${trial.source.runtimeId} / ${trial.source.workId}，草稿版本 ${trial.sourceRevision}\n${rounds}\n${trial.failure ? `试玩中断：${trial.failure}\n` : ''}${linkageBlock}${playerFeedback ? `玩家反馈：${playerFeedback}\n` : ''}请区分卡片问题与宿主问题；先给具体改动 Diff，由我确认。`;
}
export function workshopTrialActions(card) {
  const book = card.workshopData?.stWorldbook ?? [], entry = book.find(row => row.keys?.length && row.strategy !== 'constant' && !row.constant);
  const key = entry?.keys?.[0];
  return [key ? `我观察周围，寻找与“${key}”有关的人物或线索，描述眼前能看到的情况。` : '我观察眼前的场景，寻找可以互动的人物与线索。',
    '我向当前场景里的人物询问这里的规则，并选择一个能立刻尝试的小行动。',
    '我执行刚才的行动，再检查它对位置、关系或资源造成的实际变化，继续当前场景。'];
}
export function workshopCanEdit(card, draft) {
  if (!card?.projectId || card.guided === false) return true;
  return draft?.authoring?.canEditManually ?? (draft?.generation ? Boolean(draft.generation.complete) : true);
}

/** Split comma/newline-separated worldbook keywords without slicing commas inside /regex/flags literals (e.g. /foo.{1,5}bar/i). */
export function splitWorldbookKeys(raw) {
  const text = String(raw ?? '');
  const out = [];
  let buf = '';
  let inRegex = false;
  let escaped = false;
  let inCharClass = false;
  const flush = () => {
    const t = buf.trim();
    if (t) out.push(t);
    buf = '';
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inRegex) {
      buf += ch;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '[') {
        inCharClass = true;
        continue;
      }
      if (ch === ']' && inCharClass) {
        inCharClass = false;
        continue;
      }
      if (ch === '/' && !inCharClass) {
        inRegex = false;
        while (i + 1 < text.length && /[a-z]/i.test(text[i + 1])) {
          buf += text[++i];
        }
      }
      continue;
    }
    if (ch === '/' && buf.trim() === '') {
      inRegex = true;
      buf += ch;
      continue;
    }
    if (ch === ',' || ch === '，' || ch === '\n' || ch === '\r') {
      flush();
      continue;
    }
    buf += ch;
  }
  flush();
  return out;
}

export function guidedTrialOptions(targetRuntime) {
  return `${targetRuntime ? '' : '<option value="">选择试玩引擎</option>'}
    <option value="sillytavern" ${targetRuntime === 'sillytavern' ? 'selected' : ''}>ST 原卡</option>
    <option value="agent-tavern" ${targetRuntime === 'agent-tavern' ? 'selected' : ''}>AT 智能酒馆</option>`;
}

export function guidedProjectLabel(project) {
  return project.targetRuntime === 'agent-tavern' ? 'AT 草稿' : project.targetRuntime === 'sillytavern' ? 'ST 草稿' : '新卡草稿';
}
export function readWorkshopCardSynopsis(rawCard) {
  if (!rawCard || typeof rawCard !== 'object') return undefined;
  const dataExt = rawCard.data?.extensions;
  if (dataExt && typeof dataExt === 'object' && typeof dataExt.rph_synopsis === 'string') {
    return dataExt.rph_synopsis;
  }
  const topExt = rawCard.extensions;
  if (topExt && typeof topExt === 'object' && typeof topExt.rph_synopsis === 'string') {
    return topExt.rph_synopsis;
  }
  if (typeof rawCard.synopsis === 'string') {
    return rawCard.synopsis;
  }
  return undefined;
}

export function workshopCardUiData(card) {
  if (card.data) return card.data;
  if (!card.id || !card.characters) return card;
  return { name: card.title, description: card.characters?.[0]?.profile ?? '', scenario: card.premise ?? '',
    first_mes: card.openings?.[0] ?? '', alternate_greetings: card.openings?.slice(1) ?? [],
    extensions: { regex_scripts: card.stCompatibility?.regexScripts ?? card.displayRules ?? [] },
    ...(card.originalHelper ? { originalHelper: card.originalHelper } : {}),
    character_book: {
      ...(card.stCompatibility?.worldbook?.groupIsCategory ? { groupIsCategory: true } : {}),
      entries: card.stCompatibility?.worldbook?.entries ?? (card.worldbook ?? []).map(entry => ({ ...entry,
        comment: entry.title, content: entry.text, keys: entry.keywords ?? [] }))
    } };
}
const effectiveWorldbookEnabled = (row) => Boolean(
  row && row.enabled !== false && row.disabled !== true && row.disable !== true
);

export function workshopWorldbookUiEntry(entry, index, book = null) {
  const atExt = entry.extensions?.rph_at && typeof entry.extensions.rph_at === 'object' ? entry.extensions.rph_at : null;
  const agentHint = typeof entry.agentHint === 'string' ? entry.agentHint : (typeof atExt?.agentHint === 'string' ? atExt.agentHint : '');
  const excludeActors = Array.isArray(entry.excludeActors) ? [...entry.excludeActors] : (Array.isArray(atExt?.excludeActors) ? [...atExt.excludeActors] : []);
  const relatedEntryIds = Array.isArray(entry.relatedEntryIds) ? [...entry.relatedEntryIds] : (Array.isArray(atExt?.relatedEntryIds) ? [...atExt.relatedEntryIds] : []);
  const keysOf = value => Array.isArray(value) ? [...value] : splitWorldbookKeys(value);
  const cloned = structuredClone(entry);
  const realBook = book && typeof book === 'object' && !Array.isArray(book) ? book : null;
  const ownsExtGroup = Boolean(entry.extensions && typeof entry.extensions === 'object' && Object.hasOwn(entry.extensions, 'group'));
  const groupIsCategory = Boolean(realBook?.groupIsCategory);
  // Real competition group matches stWorldbookGroup: extensions.group (including "") wins;
  // when groupIsCategory=true without extensions.group, top-level `group` is only a category label.
  const effectiveGroup = ownsExtGroup
    ? (entry.extensions.group ?? '')
    : (groupIsCategory ? '' : (Object.hasOwn(entry, 'group') ? (entry.group ?? '') : undefined));
  const out = { ...cloned, id: String(entry.id ?? index),
    _wsOriginId: entry.id,
    _wsOriginIndex: index,
    ...(realBook ? { _wsGroupKnown: true } : {}),
    ...(Object.hasOwn(entry, 'sourceId') ? { sourceId: cloned.sourceId } : {}),
    ...(effectiveGroup !== undefined ? { group: effectiveGroup } : {}),
    comment: entry.comment ?? entry.name ?? `条目 ${index + 1}`, keys: keysOf(entry.keys),
    secondaryKeys: keysOf(entry.secondary_keys ?? entry.keysecondary), enabled: effectiveWorldbookEnabled(entry),
    strategy: entry.constant ? 'constant' : 'selective', content: entry.content ?? '',
    useRegex: Boolean(entry.use_regex ?? entry.useRegex),
    agentHint, excludeActors, relatedEntryIds,
    order: Number.isFinite(Number(entry.order ?? entry.insertion_order ?? entry.insertionOrder))
      ? Number(entry.order ?? entry.insertion_order ?? entry.insertionOrder) : undefined,
    position: typeof (entry.extensions?.position ?? entry.position) === 'number'
      ? ['before_char', 'after_char', 'before_an', 'after_an', 'at_depth', 'before_em', 'after_em'][entry.extensions?.position ?? entry.position]
      : entry.extensions?.position ?? entry.position ?? 'after_char', depth: entry.extensions?.depth ?? entry.depth ?? 4 };
  if (effectiveGroup === undefined) delete out.group;
  return out;
}
const ST_PLACEMENT_TO_UI = { 1: 'user', 2: 'ai', 3: 'slash', 5: 'world', 6: 'reasoning' };
const UI_PLACEMENT_TO_ST = { user: 1, ai: 2, slash: 3, world: 5, reasoning: 6 };
const ST_SUB_TO_UI = { 0: 'none', 1: 'raw', 2: 'escaped' };
const UI_SUB_TO_ST = { none: 0, raw: 1, escaped: 2 };

const REGEX_NAME_KEYS = ['scriptName', 'name'];
const REGEX_FIND_KEYS = ['findRegex', 'find_regex', 'pattern', 'regex'];
const REGEX_REPLACE_KEYS = ['replaceString', 'replace_string', 'replacement', 'replace'];

const firstOwnKey = (obj, keys) => {
  for (const key of keys) {
    if (obj && Object.hasOwn(obj, key)) return key;
  }
  return null;
};

const firstNonEmptyTrimmedKey = (obj, keys) => {
  for (const key of keys) {
    if (obj && Object.hasOwn(obj, key) && typeof obj[key] === 'string' && obj[key].trim()) return key;
  }
  return null;
};

export function normalizeWorkshopRegexMirror(rawMirror, card) {
  if (!rawMirror || typeof rawMirror !== 'object' || Array.isArray(rawMirror)) return null;
  if (!Array.isArray(rawMirror.directPath) || rawMirror.directPath.length !== 2
    || rawMirror.directPath[0] !== 'data' || rawMirror.directPath[1] !== 'regex_scripts') {
    return null;
  }
  if (!Array.isArray(rawMirror.extensionPath) || rawMirror.extensionPath.length !== 3
    || rawMirror.extensionPath[0] !== 'data' || rawMirror.extensionPath[1] !== 'extensions'
    || rawMirror.extensionPath[2] !== 'regex_scripts') {
    return null;
  }
  if (!Number.isSafeInteger(rawMirror.count) || rawMirror.count <= 0) return null;
  const directList = card?.data?.regex_scripts;
  const extList = card?.data?.extensions?.regex_scripts;
  if (!Array.isArray(directList) || !Array.isArray(extList)) return null;
  if (directList.length !== rawMirror.count || extList.length !== rawMirror.count) return null;
  return {
    directPath: ['data', 'regex_scripts'],
    extensionPath: ['data', 'extensions', 'regex_scripts'],
    count: rawMirror.count
  };
}

export function describeWorkshopRegexMirrorNotice(mirror) {
  if (!mirror || typeof mirror !== 'object' || !Number.isSafeInteger(mirror.count) || mirror.count <= 0) {
    return '';
  }
  return `当前 ST 工作稿同时保存了两份一致的局部正则表（data.regex_scripts 与 data.extensions.regex_scripts，共 ${mirror.count} 条），在此启用、修改或保存会同步更新两处。`;
}

export function verifyWorkshopRegexMirrorReverify({ fresh, expectedRevision, expectedSourceRevision, expectedCard } = {}) {
  if (!fresh || !fresh.card || fresh.revision !== expectedRevision) {
    return { ok: false, reason: 'revision-mismatch', mirror: null };
  }
  if (fresh.sourceChanged === true) {
    return { ok: false, reason: 'source-changed', mirror: null };
  }
  if (expectedSourceRevision !== undefined && fresh.sourceRevision !== expectedSourceRevision) {
    return { ok: false, reason: 'source-changed', mirror: null };
  }
  const sameDirect = JSON.stringify(fresh.card?.data?.regex_scripts ?? null) === JSON.stringify(expectedCard?.data?.regex_scripts ?? null);
  const sameExt = JSON.stringify(fresh.card?.data?.extensions?.regex_scripts ?? null) === JSON.stringify(expectedCard?.data?.extensions?.regex_scripts ?? null);
  if (!sameDirect || !sameExt) {
    return { ok: false, reason: 'base-card-changed', mirror: null };
  }
  const mirror = normalizeWorkshopRegexMirror(fresh.regexMirror, fresh.card);
  if (!mirror) {
    return { ok: false, reason: 'mirror-missing', mirror: null };
  }
  return { ok: true, reason: null, mirror };
}

export function workshopRegexUiEntry(entry, index) {
  const src = structuredClone(entry ?? {});
  const rawPlace = Array.isArray(src.placement) ? src.placement : [2];
  const placement = rawPlace.map(p => (typeof p === 'number' ? (ST_PLACEMENT_TO_UI[p] ?? p) : String(p)));
  const trimStrings = Array.isArray(src.trimStrings) ? src.trimStrings.join('\n') : String(src.trimStrings ?? '');
  const sub = typeof src.substituteRegex === 'number' ? (ST_SUB_TO_UI[src.substituteRegex] ?? 'none') : (src.substituteRegex ?? 'none');
  const nameKey = firstOwnKey(src, REGEX_NAME_KEYS);
  const findKey = firstNonEmptyTrimmedKey(src, REGEX_FIND_KEYS) ?? firstOwnKey(src, REGEX_FIND_KEYS);
  const replaceKey = firstOwnKey(src, REGEX_REPLACE_KEYS);
  const scriptName = nameKey !== null ? (src[nameKey] ?? '') : `局部正则 ${index + 1}`;
  const findRegex = findKey !== null ? (src[findKey] ?? '') : '';
  const replaceString = replaceKey !== null ? (src[replaceKey] ?? '') : '';
  return {
    ...src,
    id: String(src.id ?? `rx-${index}`),
    sourceId: src.id,
    _wsOriginIndex: index,
    _wsUiKey: `rx-slot-${index}`,
    _wsHasExplicitId: Object.hasOwn(src, 'id'),
    enabled: src.disabled !== true && src.enabled !== false,
    scriptName,
    findRegex,
    flags: src.flags ?? 'g',
    replaceString,
    trimStrings,
    placement,
    markdownOnly: Boolean(src.markdownOnly),
    promptOnly: Boolean(src.promptOnly),
    runOnEdit: src.runOnEdit !== false,
    substituteRegex: sub,
    minDepth: src.minDepth === null || src.minDepth === undefined ? '' : String(src.minDepth),
    maxDepth: src.maxDepth === null || src.maxDepth === undefined ? '' : String(src.maxDepth)
  };
}

function scriptBody(entry) {
  return entry?.type === 'script' && typeof entry.value?.content === 'string' ? entry.value : entry;
}

export function workshopHelperScriptUiEntry(entry, index) {
  const src = structuredClone(scriptBody(entry) ?? {});
  const exportWith = src.export_with ?? src.exportWith;
  const rawBtn = src.button && typeof src.button === 'object' ? src.button : { enabled: Array.isArray(src.buttons), buttons: src.buttons };
  const buttons = Array.isArray(rawBtn.buttons)
    ? rawBtn.buttons.map((b, bi) => ({ ...b, name: b.name ?? `按钮 ${bi + 1}`, visible: b.visible !== false }))
    : [];
  const dataStr = typeof src.data === 'string' ? src.data : JSON.stringify(src.data ?? {}, null, 2);
  return {
    ...src,
    id: String(src.id ?? `hs-${index}`),
    sourceId: src.id,
    enabled: src.enabled !== false && src.disabled !== true,
    name: src.name ?? `角色脚本 ${index + 1}`,
    info: src.info ?? '',
    content: src.content ?? '',
    data: dataStr,
    button: { enabled: Boolean(rawBtn.enabled), buttons },
    exportWith: { data: exportWith?.data !== false, button: exportWith?.button !== false }
  };
}

// A draft edits the declaration it read. Creating an empty modern extension
// would shadow older scripts when this card is imported again.
function workshopHelpers(data) {
  const ext = data?.extensions ?? {};
  const th = ext.tavern_helper;
  const legacy = th === undefined && (ext.TavernHelper_scripts !== undefined || ext.TavernHelper_characterScriptVariables !== undefined);
  const read = field => Array.isArray(th) ? th.findLast(pair => Array.isArray(pair) && pair[0] === field)?.[1] : th?.[field];
  const scripts = legacy ? ext.TavernHelper_scripts : read('scripts') ?? data?.originalHelper?.scripts;
  const variables = legacy ? ext.TavernHelper_characterScriptVariables : read('variables') ?? data?.originalHelper?.character;
  const field = variables == null && ['initialVariableState', 'variables'].find(key =>
    ext[key] && typeof ext[key] === 'object' && !Array.isArray(ext[key]));
  return { legacy, scripts, field, variables: field ? ext[field] : variables };
}

function variableInput(value) {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return JSON.stringify(value);
  // The field accepts both plain text and JSON. Quote only ambiguous strings.
  try { JSON.parse(value); return JSON.stringify(value); } catch { return value; }
}

export function extractWorkshopCardExtensions(data) {
  const ext = data?.extensions ?? {};
  const rawRegex = Array.isArray(ext.regex_scripts) ? ext.regex_scripts
    : Array.isArray(ext.regexScripts) ? ext.regexScripts : null;
  const { scripts, variables, field } = workshopHelpers(data);
  const initVars = variables && typeof variables === 'object' && !Array.isArray(variables)
    ? Object.entries(variables).map(([key, val]) => {
        const wrapper = val && typeof val === 'object' && Object.hasOwn(val, 'value') && Object.hasOwn(val, 'scope');
        return { key, sourceKey: key, value: variableInput(wrapper ? val.value : val),
          scope: wrapper && val.scope || 'chat', desc: wrapper && val.desc || '',
          ...(wrapper && { originalWrapper: structuredClone(val) }) };
      })
    : null;
  return {
    stRegexes: rawRegex ? rawRegex.map(workshopRegexUiEntry) : null,
    helperScripts: Array.isArray(scripts) ? scripts.map(workshopHelperScriptUiEntry) : null,
    initVars, variableSource: field || 'helper'
  };
}

export function extractAtStateSchemaEntries(card) {
  const schema = card?.stateSchema ?? card?.pack?.stateSchema ?? null;
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return [];
  const formatInitialDisplay = value => {
    if (value === undefined) return '';
    if (typeof value === 'string') return value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  };
  return Object.entries(schema).map(([key, def]) => {
    const raw = def && typeof def === 'object' && !Array.isArray(def) ? structuredClone(def) : def;
    const isObj = def && typeof def === 'object' && !Array.isArray(def);
    const type = isObj && typeof def.type === 'string' ? def.type : (def === null ? 'null' : typeof def);
    const initial = isObj && Object.hasOwn(def, 'initial') ? structuredClone(def.initial) : undefined;
    const min = isObj && Number.isFinite(Number(def.min)) ? Number(def.min) : null;
    const max = isObj && Number.isFinite(Number(def.max)) ? Number(def.max) : null;
    const enumValues = isObj && Array.isArray(def.enum) ? structuredClone(def.enum) : null;
    const description = isObj && typeof def.description === 'string'
      ? def.description
      : (isObj && typeof def.desc === 'string' ? def.desc : '');
    return {
      key,
      type,
      initial,
      initialDisplay: formatInitialDisplay(initial),
      min,
      max,
      enumValues,
      description,
      raw
    };
  });
}

function serializeWorkshopRegexes(uiList, originalList = []) {
  const prior = Array.isArray(originalList) ? originalList : [];
  return (uiList ?? []).map(row => {
    const {
      sourceId,
      enabled,
      _wsOriginIndex,
      _wsUiKey,
      _wsHasExplicitId,
      ...rest
    } = structuredClone(row);
    const originIndex = Number.isInteger(_wsOriginIndex) && _wsOriginIndex >= 0 && _wsOriginIndex < prior.length
      ? _wsOriginIndex
      : -1;
    const prev = originIndex >= 0 ? prior[originIndex] : undefined;
    const useNumPlacement = Array.isArray(prev?.placement) ? typeof prev.placement[0] === 'number' : true;
    const placement = (Array.isArray(row.placement) ? row.placement : ['ai'])
      .map(p => (useNumPlacement ? (typeof p === 'number' ? p : (UI_PLACEMENT_TO_ST[p] ?? 2)) : String(p)));
    const trimStrings = typeof row.trimStrings === 'string'
      ? row.trimStrings.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      : Array.isArray(row.trimStrings) ? row.trimStrings : [];
    const substituteRegex = typeof prev?.substituteRegex === 'number' || typeof row.substituteRegex === 'string'
      ? (typeof row.substituteRegex === 'number' ? row.substituteRegex : (UI_SUB_TO_ST[row.substituteRegex] ?? 0))
      : 0;
    const minDepth = row.minDepth === '' || row.minDepth === null || row.minDepth === undefined ? null : Number(row.minDepth);
    const maxDepth = row.maxDepth === '' || row.maxDepth === null || row.maxDepth === undefined ? null : Number(row.maxDepth);
    const serialized = {
      ...rest,
      id: sourceId ?? row.id,
      scriptName: row.scriptName ?? '',
      findRegex: row.findRegex ?? '',
      replaceString: row.replaceString ?? '',
      trimStrings,
      placement,
      disabled: enabled === false,
      markdownOnly: Boolean(row.markdownOnly),
      promptOnly: Boolean(row.promptOnly),
      runOnEdit: row.runOnEdit !== false,
      substituteRegex,
      minDepth: Number.isFinite(minDepth) ? minDepth : null,
      maxDepth: Number.isFinite(maxDepth) ? maxDepth : null
    };
    if (!prev) return serialized;
    // 仅回写真正编辑过的字段。严格按原槽位保留作者省略的缺省值、原始 ID 类型、未知 placement 和扩展。
    const before = workshopRegexUiEntry(prev, originIndex);
    const result = structuredClone(prev);
    for (const key of ['scriptName', 'findRegex', 'flags', 'replaceString', 'trimStrings', 'placement', 'enabled',
      'markdownOnly', 'promptOnly', 'runOnEdit', 'substituteRegex', 'minDepth', 'maxDepth']) {
      if (!Object.hasOwn(row, key) || JSON.stringify(row[key]) === JSON.stringify(before[key])) continue;
      if (key === 'enabled') {
        result.disabled = !enabled;
        if (Object.hasOwn(prev, 'enabled')) result.enabled = enabled;
      } else if (key === 'scriptName') {
        const winningKey = firstOwnKey(prev, REGEX_NAME_KEYS) ?? 'scriptName';
        result[winningKey] = serialized.scriptName;
      } else if (key === 'findRegex') {
        const winningKey = firstNonEmptyTrimmedKey(prev, REGEX_FIND_KEYS) ?? firstOwnKey(prev, REGEX_FIND_KEYS) ?? 'findRegex';
        result[winningKey] = serialized.findRegex;
      } else if (key === 'replaceString') {
        const winningKey = firstOwnKey(prev, REGEX_REPLACE_KEYS) ?? 'replaceString';
        result[winningKey] = serialized.replaceString;
      } else result[key] = serialized[key];
    }
    return result;
  });
}

const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const workshopInputError = message => Object.assign(new Error(message), { code: 'WORKSHOP_EXTENSION_INPUT' });

function serializeWorkshopHelperScripts(uiList, originalList, legacy = false) {
  return uiList.map((row, position) => {
    const matches = (item, i) => String(scriptBody(item)?.id ?? `hs-${i}`) === String(row.sourceId ?? row.id);
    const index = position < originalList.length && matches(originalList[position], position)
      ? position : originalList.findIndex(matches);
    const original = originalList[index], prev = scriptBody(original);
    let parsedData = row.data;
    if (typeof row.data === 'string') {
      try { parsedData = JSON.parse(row.data); } catch { parsedData = row.data; }
    }
    if (prev) {
      const before = workshopHelperScriptUiEntry(original, index), result = structuredClone(prev);
      for (const key of ['enabled', 'name', 'info', 'content', 'data', 'button', 'exportWith']) {
        if (!Object.hasOwn(row, key) || sameJson(before[key], row[key])) continue;
        if (key === 'data') result.data = parsedData;
        else if (key === 'enabled') {
          result.enabled = row.enabled;
          if (Object.hasOwn(prev, 'disabled')) result.disabled = !row.enabled;
        } else if (key === 'exportWith') {
          const field = Object.hasOwn(prev, 'exportWith') && !Object.hasOwn(prev, 'export_with') ? 'exportWith' : 'export_with';
          result[field] = { ...prev[field], ...row.exportWith };
        } else if (key === 'button' && legacy && !prev.button) result.buttons = structuredClone(row.button.buttons);
        else if (key === 'button') result.button = { ...prev.button, ...structuredClone(row.button) };
        else result[key] = structuredClone(row[key]);
      }
      return original === prev ? result : { ...original, value: result };
    }
    const script = { id: row.id, enabled: row.enabled !== false, name: row.name ?? '', info: row.info ?? '',
      content: row.content ?? '', data: parsedData };
    if (legacy) return { type: 'script', value: { ...script, buttons: row.button?.buttons ?? [] } };
    return { ...script, type: 'script', button: row.button ?? { enabled: false, buttons: [] },
      ...(row.exportWith && { export_with: row.exportWith }) };
  });
}

function serializeWorkshopInitVars(uiList) {
  const entries = new Map();
  for (const row of uiList) {
    const key = row.sourceKey !== undefined && row.key === row.sourceKey ? row.key : String(row.key ?? '').trim();
    if (!key && row.sourceKey !== '') throw workshopInputError('请填写变量名后再保存。');
    if (entries.has(key)) throw workshopInputError(`变量名「${key}」重复，请换一个名称。`);
    let value = row.value;
    if (typeof value === 'string' && value.trim()) {
      try { value = JSON.parse(value); } catch { /* 普通文字按原样保存。 */ }
    }
    const original = row.originalWrapper;
    if (original) {
      const record = { ...original, value };
      if ((original.scope || 'chat') !== row.scope) record.scope = row.scope;
      if ((original.desc || '') !== row.desc) record.desc = row.desc;
      entries.set(key, record);
    } else entries.set(key, row.scope && row.scope !== 'chat' || row.desc
      ? { value, scope: row.scope || 'chat', desc: row.desc || '' } : value);
  }
  return Object.fromEntries(entries);
}

function changedHelperGroups(source, wd) {
  const result = {};
  if (Array.isArray(wd.helperScripts)) {
    if (source.scripts != null && !Array.isArray(source.scripts) && wd.helperScripts.length)
      throw workshopInputError('原稿的脚本列表无法识别，请核对后再添加脚本。');
    const before = Array.isArray(source.scripts) ? source.scripts : [];
    const scripts = serializeWorkshopHelperScripts(wd.helperScripts, before, source.legacy);
    if (!sameJson(scripts, before)) result.helperScripts = scripts;
  }
  if (Array.isArray(wd.initVars)) {
    if (source.variables != null && (typeof source.variables !== 'object' || Array.isArray(source.variables))) {
      if (wd.initVars.length) throw workshopInputError('原稿的变量表无法识别，请核对后再添加变量。');
      return result;
    }
    const variables = serializeWorkshopInitVars(wd.initVars);
    if (!sameJson(variables, source.variables ?? {})) result.initVars = variables;
  }
  return result;
}

function saveWorkshopExtensions(ext, wd) {
  const source = workshopHelpers({ extensions: ext });
  const { helperScripts, initVars } = changedHelperGroups(source, wd);
  const save = (key, value) => {
    if (value === undefined) return;
    if (key === 'variables' && source.field) ext[source.field] = value;
    else if (source.legacy) ext[key === 'scripts' ? 'TavernHelper_scripts' : 'TavernHelper_characterScriptVariables'] = value;
    else {
      const th = ext.tavern_helper ??= {};
      if (typeof th !== 'object') throw workshopInputError('原稿的脚本设置无法识别，请核对后再修改。');
      if (!Array.isArray(th)) { th[key] = value; return; }
      const matches = th.filter(pair => Array.isArray(pair) && pair[0] === key);
      if (matches.length > 1) throw workshopInputError(`原稿有多组${key === 'scripts' ? '脚本' : '变量'}，请先核对要修改的来源。`);
      if (matches.length) matches[0][1] = value;
      else th.push([key, value]);
    }
  };
  save('scripts', helperScripts);
  save('variables', initVars);
}

export function buildAtNativeHelperPayload(original, card) {
  const source = { scripts: original?.originalHelper?.scripts, variables: original?.originalHelper?.character };
  const payload = changedHelperGroups(source, card?.workshopData ?? {});
  for (const row of payload.helperScripts ?? []) {
    if (!row.data || typeof row.data !== 'object' || Array.isArray(row.data))
      throw workshopInputError(`脚本「${row.name || row.id}」的默认数据需要 JSON 对象，请修正后再保存`);
  }
  return payload;
}

export function parseWorldbookRelatedIdsText(raw) {
  // Arrays are preserved item-by-item (never joined and re-parsed).
  // Text follows splitWorldbookKeys semantics (comma / Chinese comma / newline only — never space or 、).
  const tokens = Array.isArray(raw)
    ? raw.map((s) => String(s ?? '').trim()).filter(Boolean)
    : splitWorldbookKeys(raw).map((s) => String(s ?? '').trim()).filter(Boolean);
  return [...new Set(tokens)];
}

/**
 * Bidirectional sync between the free-text relatedEntryIds input and the visible chip checkboxes.
 * Preserves non-visible IDs in original order and never re-unions an unchecked visible ID.
 */
export function syncWorldbookRelatedIds({
  currentIds = [],
  visibleChipIds = [],
  checkedIds = [],
  textValue = '',
  editedSide = 'chips'
} = {}) {
  const visible = [...new Set((Array.isArray(visibleChipIds) ? visibleChipIds : []).map((s) => String(s ?? '').trim()).filter(Boolean))];
  const visibleSet = new Set(visible);
  let ids;
  if (editedSide === 'text') {
    ids = parseWorldbookRelatedIdsText(textValue);
  } else {
    const checked = [...new Set((Array.isArray(checkedIds) ? checkedIds : []).map((s) => String(s ?? '').trim()).filter(Boolean))];
    const checkedSet = new Set(checked);
    const base = parseWorldbookRelatedIdsText(currentIds);
    ids = base.filter((id) => !visibleSet.has(id) || checkedSet.has(id));
    for (const id of checked) {
      if (!ids.includes(id)) ids.push(id);
    }
  }
  const idSet = new Set(ids);
  return {
    ids,
    text: ids.join(', '),
    checkedIds: visible.filter((id) => idSet.has(id))
  };
}

export function stripWsInternalWbFields(row) {
  if (!row || typeof row !== 'object') return row;
  const copy = { ...row };
  delete copy._wsOriginId;
  delete copy._wsOriginIndex;
  delete copy._wsGroupKnown;
  return copy;
}

function editedWorldbookEntries(original, rows) {
  if (!Array.isArray(rows)) return;
  const book = original?.stCompatibility?.worldbook ?? original?.data?.character_book ?? null;
  const groupIsCategory = Boolean(book?.groupIsCategory);
  const ownsExtGroup = (obj) => Boolean(obj?.extensions && typeof obj.extensions === 'object' && Object.hasOwn(obj.extensions, 'group'));
  const matchesOriginalEntry = (entry, index, row) => {
    const cleanRow = stripWsInternalWbFields(row);
    if (sameJson(stripWsInternalWbFields(workshopWorldbookUiEntry(entry, index, book)), cleanRow)) return true;
    // Callers using `.map(workshopWorldbookUiEntry)` omit `book` (3rd arg is array), so for
    // groupIsCategory=true entries without extensions.group, legacy UI rows still echo top-level category `group`.
    // Never apply this legacy echo fallback when the row was explicitly read with real `book` (`_wsGroupKnown: true`).
    if (groupIsCategory && row?._wsGroupKnown !== true && !ownsExtGroup(entry) && !ownsExtGroup(row)) {
      return sameJson(stripWsInternalWbFields(workshopWorldbookUiEntry(entry, index, null)), cleanRow);
    }
    return false;
  };
  const entries = workshopCardUiData(original).character_book?.entries;
  const prior = Array.isArray(entries) ? entries : Object.values(entries ?? {});
  // 工坊视图会补全默认值与显示名称。未改书时，两个引擎都保留原数据，不重建投影。
  if (prior.length === rows.length && prior.every((entry, i) => matchesOriginalEntry(entry, i, rows[i]))) return;
  const byExplicitId = new Map();
  for (const [index, entry] of prior.entries()) {
    if (entry.id !== undefined && entry.id !== null && String(entry.id) !== '') {
      const key = String(entry.id);
      if (!byExplicitId.has(key)) byExplicitId.set(key, { entry, index });
    }
  }
  const hasExplicitId = (obj) => obj && obj.id !== undefined && obj.id !== null && String(obj.id) !== '';
  const matchSource = (clonedRow) => {
    const originId = Object.hasOwn(clonedRow, '_wsOriginId') ? clonedRow._wsOriginId : undefined;
    const originIndex = Object.hasOwn(clonedRow, '_wsOriginIndex') && Number.isInteger(clonedRow._wsOriginIndex)
      ? clonedRow._wsOriginIndex
      : null;
    if (originId !== undefined && originId !== null && String(originId) !== '' && byExplicitId.has(String(originId))) {
      return byExplicitId.get(String(originId));
    }
    // Unkeyed original entries match strictly by their original slot index, never by `undefined === undefined`.
    if (originIndex !== null && originIndex >= 0 && originIndex < prior.length && !hasExplicitId(prior[originIndex])) {
      return { entry: prior[originIndex], index: originIndex };
    }
    if (originId === undefined && Object.hasOwn(clonedRow, 'sourceId') && byExplicitId.has(String(clonedRow.sourceId))) {
      return byExplicitId.get(String(clonedRow.sourceId));
    }
    if (originId === undefined && originIndex === null && hasExplicitId(clonedRow) && byExplicitId.has(String(clonedRow.id))) {
      return byExplicitId.get(String(clonedRow.id));
    }
    return null;
  };
  const resolved = rows.map(row => {
    const clonedRow = structuredClone(row);
    const matched = matchSource(clonedRow);
    const source = matched?.entry ?? null;
    const originIndex = matched ? matched.index : null;
    if (source && matchesOriginalEntry(source, matched.index, clonedRow)) {
      // Unmodified original entry: return verbatim clone with zero silent field additions or sourceId loss.
      return { entry: structuredClone(source), sourceIndex: originIndex, source };
    }
    const { _wsOriginId, _wsOriginIndex, _wsGroupKnown, strategy, secondaryKeys, useRegex, ...entry } = clonedRow;
    // Only drop synthetic legacy `sourceId` when caller passed a pre-fix UI row that copied `id` into `sourceId`.
    if (!source && Object.hasOwn(entry, 'sourceId') && _wsOriginId === undefined && String(entry.sourceId) === String(entry.id)) {
      delete entry.sourceId;
    }
    if (source) {
      if (Object.hasOwn(source, 'sourceId')) entry.sourceId = structuredClone(source.sourceId);
      else if (_wsOriginId === undefined && String(entry.sourceId) === String(source.id)) delete entry.sourceId;
    }
    const originalPosition = source?.extensions?.position ?? source?.position;
    const position = typeof originalPosition === 'number' ? ['before_char', 'after_char', 'before_an', 'after_an', 'at_depth', 'before_em', 'after_em'].indexOf(row.position) : row.position;
    if (entry.scanDepth === '' || entry.scanDepth === null || entry.scanDepth === undefined) {
      delete entry.scanDepth;
    } else {
      const parsedDepth = Number(entry.scanDepth);
      if (Number.isFinite(parsedDepth)) entry.scanDepth = parsedDepth;
      else delete entry.scanDepth;
    }
    if (entry.scan_depth === '' || entry.scan_depth === null || entry.scan_depth === undefined) {
      delete entry.scan_depth;
    } else if (typeof entry.scan_depth === 'string') {
      const parsedDepth = Number(entry.scan_depth);
      if (Number.isFinite(parsedDepth)) entry.scan_depth = parsedDepth;
      else delete entry.scan_depth;
    }
    const cleanAgentHint = typeof entry.agentHint === 'string' ? entry.agentHint.trim() : '';
    const cleanExcludeActors = Array.isArray(entry.excludeActors) ? [...new Set(entry.excludeActors.map(s => String(s ?? '').trim()).filter(Boolean))] : [];
    const cleanRelatedIds = Array.isArray(entry.relatedEntryIds) ? [...new Set(entry.relatedEntryIds.map(s => String(s ?? '').trim()).filter(Boolean))] : [];
    const prevUi = source ? workshopWorldbookUiEntry(source, originIndex ?? 0, book) : null;
    const positionChanged = !source || !sameJson(row.position, prevUi.position);
    const depthChanged = !source || !sameJson(row.depth, prevUi.depth);
    const orderChanged = !source || !sameJson(row.order, prevUi.order);
    const nextExt = { ...(entry.extensions && typeof entry.extensions === 'object' ? entry.extensions : {}) };
    if (!source || Object.hasOwn(source.extensions ?? {}, 'position') || positionChanged) {
      nextExt.position = position;
    }
    if (!source || Object.hasOwn(source.extensions ?? {}, 'depth') || depthChanged) {
      nextExt.depth = row.depth;
    }
    if (cleanAgentHint || cleanExcludeActors.length || cleanRelatedIds.length) {
      nextExt.rph_at = {
        ...(cleanAgentHint ? { agentHint: cleanAgentHint } : {}),
        ...(cleanExcludeActors.length ? { excludeActors: cleanExcludeActors } : {}),
        ...(cleanRelatedIds.length ? { relatedEntryIds: cleanRelatedIds } : {}),
      };
    } else if (nextExt.rph_at) {
      delete nextExt.rph_at;
    }
    if (!cleanAgentHint) delete entry.agentHint; else entry.agentHint = cleanAgentHint;
    if (!cleanExcludeActors.length) delete entry.excludeActors; else entry.excludeActors = cleanExcludeActors;
    if (!cleanRelatedIds.length) delete entry.relatedEntryIds; else entry.relatedEntryIds = cleanRelatedIds;
    if (source) {
      if (!Object.hasOwn(source, 'position') && !positionChanged) delete entry.position;
      if (!Object.hasOwn(source, 'depth') && !depthChanged) delete entry.depth;
      if (!Object.hasOwn(source, 'order') && !orderChanged) delete entry.order;
    }
    // Align group write target with workshop-at-worldbook / stWorldbookGroup:
    // extensions.group (including "") takes precedence; when groupIsCategory=true,
    // top-level `group` is only the category label and must NOT be overwritten by competition group edits.
    const rowHasGroup = Object.hasOwn(clonedRow, 'group');
    const sourceHasExtGroup = ownsExtGroup(source);
    const prevUiGroup = prevUi ? (prevUi.group ?? '') : '';
    const nextUiGroup = rowHasGroup ? (clonedRow.group ?? '') : prevUiGroup;
    const isUntouchedLegacyCategoryCopy = Boolean(
      source
      && groupIsCategory
      && _wsGroupKnown !== true
      && !sourceHasExtGroup
      && !ownsExtGroup(clonedRow)
      && rowHasGroup
      && Object.hasOwn(source, 'group')
      && sameJson(clonedRow.group, source.group)
    );
    const groupChanged = rowHasGroup && !isUntouchedLegacyCategoryCopy && !sameJson(nextUiGroup, prevUiGroup);
    if (groupIsCategory || sourceHasExtGroup) {
      if (source) {
        if (Object.hasOwn(source, 'group')) entry.group = structuredClone(source.group);
        else delete entry.group;
      } else if (groupIsCategory) {
        delete entry.group;
      }
      if (groupChanged) {
        nextExt.group = nextUiGroup;
      } else if (sourceHasExtGroup) {
        nextExt.group = structuredClone(source.extensions.group);
      }
    }
    const includeConstant = !source || Object.hasOwn(source, 'constant') || strategy === 'constant';
    const includeSecondaryKeys = !source || Object.hasOwn(source, 'secondary_keys') || (Array.isArray(secondaryKeys) && secondaryKeys.length > 0);
    const includeUseRegex = !source || Object.hasOwn(source, 'use_regex') || Boolean(useRegex);
    const includeExtensions = !source || Object.hasOwn(source, 'extensions') || Object.keys(nextExt).length > 0;
    const out = {
      ...entry,
      ...(includeConstant ? { constant: strategy === 'constant' } : {}),
      ...(includeSecondaryKeys ? { secondary_keys: secondaryKeys ?? [] } : {}),
      ...(includeUseRegex ? { use_regex: Boolean(useRegex) } : {}),
      ...(Object.hasOwn(entry, 'keysecondary') ? { keysecondary: secondaryKeys ?? [] } : {}),
      ...(Object.hasOwn(entry, 'position') ? { position } : {}),
      ...(includeExtensions ? { extensions: nextExt } : {})
    };
    if (source && !includeExtensions) delete out.extensions;
    if (source) {
      if (hasExplicitId(source)) out.id = source.id;
      else delete out.id;
    } else if (_wsOriginId !== undefined && _wsOriginId !== null && String(_wsOriginId) !== '') {
      out.id = _wsOriginId;
    }
    return { entry: out, sourceIndex: originIndex, source };
  });
  return resolved;
}

function defaultGreetingTitle(text, index = 0) {
  return String(text ?? '').replace(/<!--[\s\S]*?-->/g, '').trim().split(/\r?\n/)[0].trim() || `开场白 ${index + 1}`;
}

function mergeStCardBody(target, card, wd, bodies, firstMes, alternateGreetings, entries, options = {}) {
  const prevExt = target.extensions && typeof target.extensions === 'object' ? structuredClone(target.extensions) : {};
  const validMirror = options?.validMirror ?? null;
  if (Array.isArray(wd.stRegexes)) {
    const key = Array.isArray(prevExt.regex_scripts) || !Array.isArray(prevExt.regexScripts) ? 'regex_scripts' : 'regexScripts';
    if (wd.stRegexes.length || Array.isArray(prevExt[key])) {
      const updated = serializeWorkshopRegexes(wd.stRegexes, prevExt[key]);
      prevExt[key] = updated;
      if (validMirror && key === 'regex_scripts') {
        target.regex_scripts = structuredClone(updated);
      }
    }
  }
  saveWorkshopExtensions(prevExt, wd);
  if (wd.depthPrompt && typeof wd.depthPrompt === 'object') {
    for (const [key, initial] of Object.entries({ prompt: '', depth: 4, role: 'system' })) {
      const value = wd.depthPrompt[key];
      if (value === undefined) continue;
      const before = prevExt.depth_prompt?.[key] ?? initial;
      if (key === 'depth' ? Number(value) === Number(before) : value === before) continue;
      (prevExt.depth_prompt ??= {})[key] = key === 'depth' ? Number(value) : value;
    }
  }
  if (Array.isArray(wd.greetingBodies) && Array.isArray(card.greetings)) {
    const prevTitles = Array.isArray(prevExt.rph_greeting_titles) ? prevExt.rph_greeting_titles : [];
    const nextTitles = wd.greetingBodies.map((body, idx) => {
      const origBody = (idx === 0 ? target.first_mes : target.alternate_greetings?.[idx - 1]) ?? '';
      const defTitle = defaultGreetingTitle(body, idx);
      const origDefTitle = defaultGreetingTitle(origBody, idx);
      const genericTitle = `开场白 ${idx + 1}`;
      const prevSaved = typeof prevTitles[idx] === 'string' ? prevTitles[idx].trim() : '';
      const curTitle = typeof card.greetings[idx] === 'string' ? card.greetings[idx].trim() : '';
      if (!curTitle || curTitle === defTitle || curTitle === genericTitle) return '';
      if (!prevSaved && curTitle === origDefTitle) return '';
      return curTitle;
    });
    if (nextTitles.some(Boolean)) {
      prevExt.rph_greeting_titles = nextTitles;
    } else if (Object.hasOwn(prevExt, 'rph_greeting_titles')) {
      delete prevExt.rph_greeting_titles;
    }
  }
  if (typeof wd.synopsis === 'string') {
    const prevSyn = prevExt.rph_synopsis;
    const hasPrevSyn = Object.hasOwn(prevExt, 'rph_synopsis') && typeof prevSyn === 'string';
    if (hasPrevSyn ? wd.synopsis !== prevSyn : wd.synopsis !== '') {
      prevExt.rph_synopsis = wd.synopsis;
    }
  }
  if (Object.keys(prevExt).length) target.extensions = prevExt;
  else if (Object.hasOwn(target, 'extensions')) delete target.extensions;
  const textFields = { name: card.title, description: wd.persona ?? wd.description, personality: wd.personality,
    scenario: wd.scenario, mes_example: wd.mesExample, creator_notes: wd.creatorNotes, system_prompt: wd.systemPrompt,
    post_history_instructions: wd.postHistory };
  if (wd.firstMes !== undefined || bodies) textFields.first_mes = firstMes;
  for (const [key, value] of Object.entries(textFields)) {
    if (value !== undefined && value !== (target[key] ?? '')) target[key] = value;
  }
  if (alternateGreetings && !sameJson(alternateGreetings, target.alternate_greetings ?? [])) target.alternate_greetings = alternateGreetings;
  if (entries) target.character_book = { ...target.character_book, entries };
}

const AT_WB_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const AT_WB_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function isSafeAtWorldbookId(value) {
  return typeof value === 'string' && AT_WB_ID_RE.test(value) && !AT_WB_RESERVED_RE.test(value);
}

/**
 * Produce a safe, unique single-segment AT worldbook entry identifier matching
 * packages/agent-tavern-runtime/protocol.mjs `identifier()`.
 */
export function makeSafeAtWorldbookEntryId(rawId, usedIds = new Set(), { fallbackPrefix = 'lore' } = {}) {
  const taken = usedIds instanceof Set ? usedIds : new Set(usedIds || []);
  const raw = String(rawId ?? '').trim();
  const baseCleaned = raw
    .replace(/::+/g, '-')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  let base = baseCleaned || fallbackPrefix;
  if (!/^[a-zA-Z0-9]/.test(base) || AT_WB_RESERVED_RE.test(base)) {
    base = `${fallbackPrefix}-${base}`;
  }
  base = base.slice(0, 96).replace(/[-_]+$/g, '') || fallbackPrefix;
  if (!isSafeAtWorldbookId(base)) base = fallbackPrefix;
  if (!taken.has(base)) return base;
  for (let n = 2; n < 10000; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${base.slice(0, 96 - suffix.length)}${suffix}`;
    if (isSafeAtWorldbookId(candidate) && !taken.has(candidate)) return candidate;
  }
  return `${fallbackPrefix}-${Date.now()}`;
}

/**
 * Pure parser for explicit user-selected worldbook JSON files (shared by Desktop v17 & Mobile v27).
 * Never synthesizes placeholder entries, never mutates existingEntries.
 */
export function parseImportedWorldbookJson(rawText, { existingEntries = [], runtimeId = 'sillytavern' } = {}) {
  const src = String(rawText ?? '');
  if (!src.trim()) {
    return { ok: false, error: '所选文件为空，未修改当前工作稿。', entries: [], skippedCount: 0, summary: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(src);
  } catch {
    return { ok: false, error: '所选文件不是有效的 JSON，未修改当前工作稿。', entries: [], skippedCount: 0, summary: null };
  }
  let importedBook = null;
  let rawList = null;
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    if (parsed.entries !== undefined) {
      importedBook = parsed;
      rawList = Array.isArray(parsed.entries)
        ? parsed.entries
        : (parsed.entries && typeof parsed.entries === 'object' ? Object.values(parsed.entries) : null);
    } else if (parsed.character_book?.entries !== undefined) {
      importedBook = parsed.character_book;
      rawList = Array.isArray(parsed.character_book.entries)
        ? parsed.character_book.entries
        : (parsed.character_book.entries && typeof parsed.character_book.entries === 'object'
          ? Object.values(parsed.character_book.entries)
          : null);
    } else if (parsed.data?.character_book?.entries !== undefined) {
      importedBook = parsed.data.character_book;
      rawList = Array.isArray(parsed.data.character_book.entries)
        ? parsed.data.character_book.entries
        : (parsed.data.character_book.entries && typeof parsed.data.character_book.entries === 'object'
          ? Object.values(parsed.data.character_book.entries)
          : null);
    }
  }
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return { ok: false, error: '未在该 JSON 中找到有效的世界书条目（entries），未修改当前工作稿。', entries: [], skippedCount: 0, summary: null };
  }
  const existing = Array.isArray(existingEntries) ? existingEntries : [];
  const usedIds = new Set();
  for (const e of existing) {
    const eid = String(e?.id ?? '').trim();
    if (eid) usedIds.add(eid);
    // Reserve IDs already referenced by destination entries so dangling old links
    // never silently attach to a newly imported unrelated entry.
    for (const refList of [e?.relatedEntryIds, e?.extensions?.rph_at?.relatedEntryIds]) {
      if (!Array.isArray(refList)) continue;
      for (const r of refList) {
        const refId = String(r ?? '').trim();
        if (refId) usedIds.add(refId);
      }
    }
  }
  const entries = [];
  const sourceIdCounts = new Map();
  const sourceIdToNewId = new Map();
  let skippedCount = 0;
  let constantCount = 0;
  let enabledCount = 0;
  const WORLD_BOOK_ENTRY_FIELDS = [
    'content', 'text', 'comment', 'title', 'name',
    'keys', 'key', 'keywords', 'secondary_keys', 'keysecondary', 'constant'
  ];
  for (let i = 0; i < rawList.length; i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      skippedCount += 1;
      continue;
    }
    if (!WORLD_BOOK_ENTRY_FIELDS.some((k) => Object.hasOwn(item, k))) {
      skippedCount += 1;
      continue;
    }
    // Strip any untrusted internal UI markers and normalize ST/AT export aliases
    // (singular `key`, `disable`, `uid`, `title`, `text`, `keywords`).
    const normalized = stripWsInternalWbFields(structuredClone(item));
    if (normalized.id === undefined && normalized.uid !== undefined) normalized.id = normalized.uid;
    if (normalized.keys === undefined && normalized.key !== undefined) normalized.keys = normalized.key;
    if (normalized.keys === undefined && normalized.keywords !== undefined) normalized.keys = normalized.keywords;
    if (normalized.comment === undefined && typeof normalized.title === 'string') normalized.comment = normalized.title;
    if (normalized.content === undefined && typeof normalized.text === 'string') normalized.content = normalized.text;
    if (normalized.disable === true || normalized.disabled === true || normalized.enabled === false) {
      normalized.enabled = false;
    } else if (normalized.enabled === undefined && normalized.disabled === undefined && normalized.disable === false) {
      normalized.enabled = true;
    }
    // Validate & reconcile knownBy and excludeActors across top-level and extensions.rph_at before mapping.
    // Never silently drop extension-only values, coerce strings/null/invalid elements, or pick
    // the wider side when top-level and extensions.rph_at conflict.
    const atExtObj = normalized.extensions?.rph_at && typeof normalized.extensions.rph_at === 'object' && !Array.isArray(normalized.extensions.rph_at)
      ? normalized.extensions.rph_at
      : null;
    const isValidActorList = (val) => Array.isArray(val) && val.every((v) => typeof v === 'string' && v.trim() !== '');
    for (const listKey of ['knownBy', 'excludeActors']) {
      const topHas = Object.hasOwn(normalized, listKey);
      const extHas = Boolean(atExtObj && Object.hasOwn(atExtObj, listKey));
      if (topHas && !isValidActorList(normalized[listKey])) {
        return {
          ok: false,
          error: `第 ${i + 1} 条世界书的 ${listKey} 格式无效（须为非空字符串数组或空数组 []），请核对后再导入，未修改当前工作稿。`,
          entries: [],
          skippedCount,
          summary: null
        };
      }
      if (extHas && !isValidActorList(atExtObj[listKey])) {
        return {
          ok: false,
          error: `第 ${i + 1} 条世界书的 extensions.rph_at.${listKey} 格式无效（须为非空字符串数组或空数组 []），请核对后再导入，未修改当前工作稿。`,
          entries: [],
          skippedCount,
          summary: null
        };
      }
      if (topHas && extHas && !sameJson(normalized[listKey], atExtObj[listKey])) {
        return {
          ok: false,
          error: `第 ${i + 1} 条世界书的顶层 ${listKey} 与 extensions.rph_at.${listKey} 不一致，请核对后再导入，未修改当前工作稿。`,
          entries: [],
          skippedCount,
          summary: null
        };
      }
      if (!topHas && extHas) {
        normalized[listKey] = structuredClone(atExtObj[listKey]);
      }
    }
    // Capture source ID from the imported file before assigning a new destination ID.
    const rawSourceId = normalized.id !== undefined && normalized.id !== null && String(normalized.id).trim() !== ''
      ? String(normalized.id).trim()
      : null;
    // Foreign imported entries must never inherit sourceId identity from the destination card.
    delete normalized.sourceId;

    const mapped = workshopWorldbookUiEntry(normalized, existing.length + entries.length, importedBook);
    delete mapped.sourceId;
    // Mark as foreign/new so editedWorldbookEntries matchSource never re-links it to an existing local entry.
    mapped._wsOriginId = null;
    delete mapped._wsOriginIndex;
    if (runtimeId === 'agent-tavern') {
      const safeId = makeSafeAtWorldbookEntryId(mapped.id, usedIds);
      usedIds.add(safeId);
      mapped.id = safeId;
    } else {
      let nextId = String(mapped.id ?? existing.length + entries.length);
      if (usedIds.has(nextId)) {
        let n = 2;
        while (usedIds.has(`${nextId}-${n}`)) n += 1;
        nextId = `${nextId}-${n}`;
      }
      usedIds.add(nextId);
      mapped.id = nextId;
    }
    if (rawSourceId !== null) {
      sourceIdCounts.set(rawSourceId, (sourceIdCounts.get(rawSourceId) || 0) + 1);
      sourceIdToNewId.set(rawSourceId, mapped.id);
    }
    if (mapped.enabled !== false) enabledCount += 1;
    if (mapped.strategy === 'constant' || mapped.constant === true) constantCount += 1;
    entries.push(mapped);
  }
  if (!entries.length) {
    return { ok: false, error: '所选文件中的世界书条目格式无效，未修改当前工作稿。', entries: [], skippedCount, summary: null };
  }
  // Pass 2: after the whole batch has final IDs, remap intra-batch relatedEntryIds across both layers.
  // Never guess ambiguous duplicate source IDs and never bind missing targets onto destination old entries.
  let remappedLinkCount = 0;
  let unresolvedLinkCount = 0;
  const remapLinks = (rawIds) => {
    const out = [];
    for (const rawRef of rawIds) {
      const refKey = String(rawRef ?? '').trim();
      if (!refKey) continue;
      const count = sourceIdCounts.get(refKey) || 0;
      if (count === 1) {
        out.push(sourceIdToNewId.get(refKey));
        remappedLinkCount += 1;
      } else if (count > 1 || usedIds.has(refKey)) {
        unresolvedLinkCount += 1;
      } else {
        out.push(refKey);
      }
    }
    return out;
  };
  for (const entry of entries) {
    if (Array.isArray(entry.relatedEntryIds) && entry.relatedEntryIds.length > 0) {
      entry.relatedEntryIds = remapLinks(entry.relatedEntryIds);
    }
    if (entry.extensions?.rph_at && Array.isArray(entry.extensions.rph_at.relatedEntryIds) && entry.extensions.rph_at.relatedEntryIds.length > 0) {
      entry.extensions.rph_at.relatedEntryIds = remapLinks(entry.extensions.rph_at.relatedEntryIds);
    }
  }
  return {
    ok: true,
    error: '',
    entries,
    skippedCount,
    summary: {
      totalCount: entries.length,
      enabledCount,
      constantCount,
      remappedLinkCount,
      unresolvedLinkCount,
      sampleTitles: entries.slice(0, 8).map((e) => String(e.comment || e.title || e.id || '未命名条目'))
    }
  };
}

export function mergeWorkshopUiCard(original, card, nativeHelper, options = {}) {
  const next = structuredClone(original), wd = card.workshopData ?? {};
  const validMirror = normalizeWorkshopRegexMirror(options?.regexMirror, original);
  const resolvedEntries = editedWorldbookEntries(original, wd.stWorldbook);
  const entries = resolvedEntries ? resolvedEntries.map(r => r.entry) : undefined;
  const bodies = Array.isArray(wd.greetingBodies) ? wd.greetingBodies : card.greetings;
  const firstMes = wd.firstMes ?? bodies?.[0] ?? '';
  const alternateGreetings = bodies?.slice(1).map((body, idx) => (typeof body === 'string' ? body : String(card.greetings?.[idx + 1] ?? '')));
  if (next.data) {
    mergeStCardBody(next.data, card, wd, bodies, firstMes, alternateGreetings, entries, { validMirror });
  } else if (next.id && next.characters) {
    // The draft baseline and conflict view must include the same patch as
    // the two optional top-level groups sent to the host.
    const { helperScripts, initVars } = nativeHelper ?? buildAtNativeHelperPayload(original, card);
    if (helperScripts || initVars) {
      next.originalHelper ??= { scripts: [], character: {} };
      if (helperScripts) next.originalHelper.scripts = helperScripts;
      if (initVars) next.originalHelper.character = initVars;
    }
    next.title = card.title;
    if (typeof wd.synopsis === 'string') {
      const prevSyn = next.synopsis;
      const hasPrevSyn = Object.hasOwn(next, 'synopsis') && typeof prevSyn === 'string';
      if (hasPrevSyn ? wd.synopsis !== prevSyn : wd.synopsis !== '') {
        next.synopsis = wd.synopsis;
      }
    }
    if (wd.scenario !== undefined) next.premise = wd.scenario;
    const profile = wd.persona ?? wd.description;
    const blankDraft = card.draftOnly && !next.stCompatibility;
    if (next.characters[0]) {
      if (profile !== undefined) next.characters[0].profile = profile;
    } else if (blankDraft && profile) {
      next.characters.push({ id: 'lead', name: card.title, profile });
    }
    if (Array.isArray(wd.greetingBodies)) {
      const addFirst = blankDraft && !next.openings.length && !next.openingStates?.length && wd.greetingBodies.length === 1;
      const blankSlot = next.openings.length === 1 && next.openings[0] === '' && !wd.greetingBodies.length && !firstMes;
      if (!addFirst && !blankSlot && wd.greetingBodies.length !== next.openings.length) throw new Error('AT 开场与初值按原顺序对应，请重新读取后逐条编辑。');
      if (wd.greetingBodies.length && (!addFirst || firstMes)) next.openings = [firstMes, ...alternateGreetings];
    } else if (wd.firstMes !== undefined && (!blankDraft || next.openings.length || firstMes)) next.openings[0] = wd.firstMes;
    if (Array.isArray(wd.stRegexes)) {
      const compatibility = Array.isArray(next.stCompatibility?.regexScripts);
      const rules = compatibility ? next.stCompatibility.regexScripts : next.displayRules ?? [];
      const updated = serializeWorkshopRegexes(wd.stRegexes, rules);
      if (compatibility) next.stCompatibility.regexScripts = updated;
      else if (updated.length || next.displayRules) next.displayRules = updated;
    }
    if (!resolvedEntries) return next;
    // Preserve all existing original entries by explicit ID first, then by original slot index
    // (never matching `undefined === undefined`!). Sanitize IDs ONLY for genuinely new entries.
    const originalWorldbook = next.worldbook ?? [];
    const originalWorldbookById = new Map();
    for (const row of originalWorldbook) {
      if (row.id !== undefined && row.id !== null && String(row.id) !== '') {
        originalWorldbookById.set(String(row.id), row);
      }
    }
    const originalCompatList = next.stCompatibility?.worldbook?.entries ?? [];
    const originalCompatById = new Map();
    for (const row of originalCompatList) {
      if (row.id !== undefined && row.id !== null && String(row.id) !== '') {
        originalCompatById.set(String(row.id), row);
      }
    }
    const usedIds = new Set([...originalWorldbookById.keys(), ...originalCompatById.keys()]);
    const normalizedRecords = resolvedEntries.map(rec => {
      const { entry, sourceIndex, source } = rec;
      // Matched original entry: keep original identity untouched (including omitted id).
      if (source !== null) {
        if (entry.id !== undefined && entry.id !== null && String(entry.id) !== '') usedIds.add(String(entry.id));
        return rec;
      }
      const rawId = entry.id !== undefined && entry.id !== null ? String(entry.id) : '';
      if (isSafeAtWorldbookId(rawId) && !usedIds.has(rawId)) {
        usedIds.add(rawId);
        return rec;
      }
      const safeId = makeSafeAtWorldbookEntryId(rawId, usedIds);
      usedIds.add(safeId);
      return { ...rec, entry: { ...entry, id: safeId } };
    });
    if (next.stCompatibility?.worldbook) next.stCompatibility.worldbook.entries = normalizedRecords.map(r => r.entry);
    next.worldbook = normalizedRecords.map(({ entry, sourceIndex, source }) => {
      const hasExplicitEntryId = entry.id !== undefined && entry.id !== null && String(entry.id) !== '';
      const originalEntry = source !== null
        ? (hasExplicitEntryId
          ? originalWorldbookById.get(String(entry.id))
          : (sourceIndex !== null && sourceIndex >= 0 && sourceIndex < originalWorldbook.length ? originalWorldbook[sourceIndex] : null))
        : null;
      const originalCompat = source !== null
        ? (hasExplicitEntryId
          ? originalCompatById.get(String(entry.id))
          : (sourceIndex !== null && sourceIndex >= 0 && sourceIndex < originalCompatList.length ? originalCompatList[sourceIndex] : null))
        : null;
      if (originalEntry && originalCompat && sameJson(originalCompat, entry)) {
        // Untouched entry: keep native AT entry object verbatim (no silent default field materialization).
        return structuredClone(originalEntry);
      }
      if (originalEntry && !originalCompat && sameJson(source, entry)) {
        // Native-only AT entry with no compatibility mirror: keep verbatim clone.
        return structuredClone(originalEntry);
      }
      const base = { ...(originalEntry || {}), title: entry.comment, text: entry.content, keywords: entry.keys, constant: entry.constant };
      if (hasExplicitEntryId) base.id = entry.id;
      else delete base.id;
      const compareBase = originalCompat ?? source ?? null;
      // Preserve effective enabled/disabled state without letting an unedited mirror flip a native disabled entry on.
      const entryEnabled = effectiveWorldbookEnabled(entry);
      const compareEnabled = compareBase ? effectiveWorldbookEnabled(compareBase) : null;
      if (originalEntry && compareEnabled !== null && entryEnabled === compareEnabled) {
        if (Object.hasOwn(originalEntry, 'enabled')) base.enabled = originalEntry.enabled;
        else delete base.enabled;
      } else if (!originalEntry || Object.hasOwn(originalEntry, 'enabled') || entryEnabled !== true) {
        // Native AT entries can omit the default. Editing a profile must not materialize it.
        base.enabled = entryEnabled;
      }
      // Preserve explicit reader restrictions & AT actor metadata without treating unedited
      // compatibility-mirror values as user re-authorization over native AT `originalEntry`.
      const sameOwnField = (a, b, field) => {
        const aHas = Boolean(a && Object.hasOwn(a, field));
        const bHas = Boolean(b && Object.hasOwn(b, field));
        if (aHas !== bHas) return false;
        return !aHas || sameJson(a[field], b[field]);
      };
      const protectedMetaFields = ['knownBy', 'contextRole', 'entityId', 'properNames', 'aliases', 'linkedEntities'];
      if (!originalEntry) {
        if (Object.hasOwn(entry, 'knownBy') && entry.knownBy !== undefined) {
          base.knownBy = Array.isArray(entry.knownBy) ? structuredClone(entry.knownBy) : entry.knownBy;
        }
        for (const metaKey of ['contextRole', 'entityId', 'properNames', 'aliases', 'linkedEntities']) {
          if (Object.hasOwn(entry, metaKey) && entry[metaKey] !== undefined) {
            base[metaKey] = structuredClone(entry[metaKey]);
          }
        }
      } else {
        for (const metaKey of protectedMetaFields) {
          if (compareBase && sameOwnField(compareBase, entry, metaKey)) {
            if (Object.hasOwn(originalEntry, metaKey)) base[metaKey] = structuredClone(originalEntry[metaKey]);
            else delete base[metaKey];
            continue;
          }
          if (!Object.hasOwn(entry, metaKey)) continue;
          if (entry[metaKey] === undefined) {
            if (metaKey === 'knownBy' && Object.hasOwn(originalEntry, 'knownBy')) {
              base.knownBy = structuredClone(originalEntry.knownBy);
            } else {
              delete base[metaKey];
            }
          } else {
            base[metaKey] = Array.isArray(entry[metaKey]) ? structuredClone(entry[metaKey]) : structuredClone(entry[metaKey]);
          }
        }
      }
      if (entry.agentHint) base.agentHint = entry.agentHint; else delete base.agentHint;
      const prevExclude = compareBase
        ? (Array.isArray(compareBase.excludeActors) ? compareBase.excludeActors : (Array.isArray(compareBase.extensions?.rph_at?.excludeActors) ? compareBase.extensions.rph_at.excludeActors : []))
        : null;
      const nextExclude = Array.isArray(entry.excludeActors) ? entry.excludeActors : [];
      if (originalEntry && prevExclude !== null && sameJson(prevExclude, nextExclude)) {
        if (Object.hasOwn(originalEntry, 'excludeActors')) base.excludeActors = structuredClone(originalEntry.excludeActors);
        else delete base.excludeActors;
      } else if (entry.excludeActors?.length) {
        base.excludeActors = entry.excludeActors;
      } else {
        delete base.excludeActors;
      }
      if (entry.relatedEntryIds?.length) base.relatedEntryIds = entry.relatedEntryIds; else delete base.relatedEntryIds;
      return base;
    });
  } else {
    mergeStCardBody(next, card, wd, bodies, firstMes, alternateGreetings, entries);
  }
  return next;
}

/**
 * Reconcile AT worldbook entries before single-book JSON export (shared by Desktop v17 & Mobile v27).
 * Prevents mirror-projected UI rows (`workshopCardUiData`) from overwriting native AT reader
 * restrictions (`knownBy`, `excludeActors`, `contextRole`, `entityId`, `properNames`, `aliases`,
 * `linkedEntities`), blocks ambiguous duplicate IDs, and blocks unsaved permission edits until saved.
 */
export function prepareAtWorldbookEntriesForExport(rawEntries, card) {
  const list = Array.isArray(rawEntries) ? rawEntries : [];
  if (!card || typeof card !== 'object' || !Array.isArray(card.worldbook)) {
    return { ok: true, error: '', entries: list.map((item) => structuredClone(item)), blockedCount: 0 };
  }
  const hasExplicitId = (obj) => obj && obj.id !== undefined && obj.id !== null && String(obj.id).trim() !== '';
  const buildUniqueMap = (rows) => {
    const map = new Map();
    const ambiguous = new Set();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!hasExplicitId(row)) continue;
      const key = String(row.id).trim();
      if (ambiguous.has(key)) continue;
      if (map.has(key)) {
        map.delete(key);
        ambiguous.add(key);
      } else {
        map.set(key, row);
      }
    }
    return { map, ambiguous };
  };
  const native = buildUniqueMap(card.worldbook);
  const mirror = buildUniqueMap(card.stCompatibility?.worldbook?.entries);
  const protectedFields = ['knownBy', 'contextRole', 'entityId', 'properNames', 'aliases', 'linkedEntities'];
  const sameOwnField = (a, b, field) => {
    const aHas = Boolean(a && Object.hasOwn(a, field));
    const bHas = Boolean(b && Object.hasOwn(b, field));
    if (aHas !== bHas) return false;
    return !aHas || sameJson(a[field], b[field]);
  };
  const excludeListOf = (obj) => {
    if (!obj || typeof obj !== 'object') return [];
    if (Array.isArray(obj.excludeActors)) return obj.excludeActors.map((x) => String(x));
    const ext = obj.extensions?.rph_at;
    if (ext && typeof ext === 'object' && Array.isArray(ext.excludeActors)) return ext.excludeActors.map((x) => String(x));
    return [];
  };

  const outEntries = [];
  for (let i = 0; i < list.length; i += 1) {
    const row = list[i];
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      outEntries.push(structuredClone(row));
      continue;
    }
    const rawOrigin = Object.hasOwn(row, '_wsOriginId') ? row._wsOriginId : undefined;
    const matchId = rawOrigin === null
      ? ''
      : (rawOrigin !== undefined && rawOrigin !== null && String(rawOrigin).trim() !== ''
        ? String(rawOrigin).trim()
        : (hasExplicitId(row) ? String(row.id).trim() : ''));
    if (!matchId) {
      outEntries.push(structuredClone(row));
      continue;
    }
    if (native.ambiguous.has(matchId) || mirror.ambiguous.has(matchId)) {
      return {
        ok: false,
        error: `世界书条目「${matchId}」存在重复编号，无法安全核对权限与角色归属，已阻止单书导出，请先处理重复条目。`,
        entries: [],
        blockedCount: 1
      };
    }
    const nativeRow = native.map.get(matchId) ?? null;
    if (!nativeRow) {
      outEntries.push(structuredClone(row));
      continue;
    }
    const mirrorRow = mirror.map.get(matchId) ?? null;
    const cloned = structuredClone(row);
    for (const field of protectedFields) {
      const matchesNative = sameOwnField(nativeRow, row, field);
      const matchesMirror = mirrorRow ? sameOwnField(mirrorRow, row, field) : false;
      if (matchesNative) continue;
      if (mirrorRow && matchesMirror) {
        // Restore authoritative native value when UI row only carries unedited mirror projection.
        if (Object.hasOwn(nativeRow, field)) cloned[field] = structuredClone(nativeRow[field]);
        else delete cloned[field];
        if (field === 'knownBy' && cloned.extensions?.rph_at && typeof cloned.extensions.rph_at === 'object' && Object.hasOwn(cloned.extensions.rph_at, 'knownBy')) {
          if (Object.hasOwn(nativeRow, 'knownBy')) cloned.extensions.rph_at.knownBy = structuredClone(nativeRow.knownBy);
          else delete cloned.extensions.rph_at.knownBy;
        }
        continue;
      }
      return {
        ok: false,
        error: `条目「${matchId}」的 ${field} 存在尚未保存的修改，请先保存并核对权限后再导出单书。`,
        entries: [],
        blockedCount: 1
      };
    }
    const nativeExcl = excludeListOf(nativeRow);
    const rowExcl = excludeListOf(row);
    const mirrorExcl = mirrorRow ? excludeListOf(mirrorRow) : null;
    if (!sameJson(nativeExcl, rowExcl)) {
      if (mirrorExcl !== null && sameJson(mirrorExcl, rowExcl)) {
        if (nativeExcl.length) cloned.excludeActors = [...nativeExcl];
        else delete cloned.excludeActors;
        if (cloned.extensions?.rph_at && typeof cloned.extensions.rph_at === 'object' && Object.hasOwn(cloned.extensions.rph_at, 'excludeActors')) {
          if (nativeExcl.length) cloned.extensions.rph_at.excludeActors = [...nativeExcl];
          else delete cloned.extensions.rph_at.excludeActors;
        }
      } else {
        return {
          ok: false,
          error: `条目「${matchId}」的 excludeActors 存在尚未保存的修改，请先保存并核对权限后再导出单书。`,
          entries: [],
          blockedCount: 1
        };
      }
    }
    const nativeEnabled = effectiveWorldbookEnabled(nativeRow);
    const rowEnabled = effectiveWorldbookEnabled(row);
    const mirrorEnabled = mirrorRow ? effectiveWorldbookEnabled(mirrorRow) : null;
    if (nativeEnabled !== rowEnabled) {
      if (mirrorEnabled !== null && mirrorEnabled === rowEnabled) {
        if (nativeEnabled === false) {
          cloned.enabled = false;
          if (Object.hasOwn(cloned, 'disabled')) cloned.disabled = true;
          if (Object.hasOwn(cloned, 'disable')) cloned.disable = true;
        } else {
          cloned.enabled = true;
          delete cloned.disabled;
          delete cloned.disable;
        }
      } else {
        return {
          ok: false,
          error: `条目「${matchId}」的启用状态存在尚未保存的修改，请先保存并核对后再导出单书。`,
          entries: [],
          blockedCount: 1
        };
      }
    }
    outEntries.push(cloned);
  }
  return { ok: true, error: '', entries: outEntries, blockedCount: 0 };
}

export function isNativeAtWorkshopCard(card, runtimeId) {
  return runtimeId === 'agent-tavern' && Boolean(card && typeof card === 'object' && card.id && Array.isArray(card.characters) && !card.data);
}

export function extractAtPatchableFields(card) {
  const openings = Array.isArray(card?.openings) ? card.openings.map(v => (typeof v === 'string' ? v : '')) : [];
  const firstChar = Array.isArray(card?.characters) ? card.characters[0] : null;
  return {
    name: typeof card?.title === 'string' ? card.title : '',
    scenario: typeof card?.premise === 'string' ? card.premise : '',
    profile: {
      characterId: typeof firstChar?.id === 'string' ? firstChar.id : '',
      value: typeof firstChar?.profile === 'string' ? firstChar.profile : ''
    },
    openings
  };
}

function stripAtPatchableFields(card) {
  if (!card || typeof card !== 'object') return card;
  const clone = structuredClone(card);
  delete clone.title;
  delete clone.premise;
  delete clone.version;
  if (Array.isArray(clone.characters) && clone.characters[0]) {
    clone.characters[0] = { ...clone.characters[0] };
    delete clone.characters[0].profile;
  }
  if (Array.isArray(clone.openings)) {
    clone.openings = clone.openings.map(() => '');
  }
  return clone;
}

export function hasNonTextAtChanges(baselineCard, localCard) {
  if (!baselineCard || !localCard) return false;
  const baseOpenings = Array.isArray(baselineCard.openings) ? baselineCard.openings.length : 0;
  const localOpenings = Array.isArray(localCard.openings) ? localCard.openings.length : 0;
  if (baseOpenings !== localOpenings) return true;
  try {
    return JSON.stringify(stripAtPatchableFields(baselineCard)) !== JSON.stringify(stripAtPatchableFields(localCard));
  } catch {
    return true;
  }
}

export function computeAtFieldChanges({ baselineCard, localCard, serverCard, choices = {} }) {
  const base = extractAtPatchableFields(baselineCard);
  const local = extractAtPatchableFields(localCard);
  const server = serverCard ? extractAtPatchableFields(serverCard) : null;
  const ready = [];
  const conflicts = [];
  const matchedServer = [];
  const dropped = [];
  const addField = ({ key, id, label, baseVal, localVal, serverVal, extra = {}, valid = true }) => {
    if (localVal === baseVal) return;
    if (!valid) {
      conflicts.push({ key, id, label, before: baseVal, local: localVal, server: serverVal ?? '', unpatchable: true, ...extra });
      return;
    }
    const decision = choices[key];
    if (decision === 'server') {
      dropped.push({ key, id, label });
      return;
    }
    if (server !== null) {
      if (serverVal === localVal) {
        matchedServer.push({ key, id, label });
        return;
      }
      if (serverVal !== baseVal) {
        if (decision === 'local') {
          ready.push({ key, id, label, before: serverVal, value: localVal, ...extra });
        } else {
          conflicts.push({ key, id, label, before: baseVal, local: localVal, server: serverVal, ...extra });
        }
        return;
      }
    }
    ready.push({ key, id, label, before: baseVal, value: localVal, ...extra });
  };
  addField({ key: 'name', id: 'name', label: '作品名', baseVal: base.name, localVal: local.name, serverVal: server?.name });
  addField({ key: 'scenario', id: 'scenario', label: '场景设定', baseVal: base.scenario, localVal: local.scenario, serverVal: server?.scenario });
  const baseCharId = base.profile.characterId;
  const localCharId = local.profile.characterId;
  const serverCharId = server?.profile.characterId ?? '';
  const profileValid = Boolean(
    baseCharId &&
    localCharId &&
    baseCharId === localCharId &&
    (!server || (serverCharId && serverCharId === baseCharId))
  );
  addField({
    key: 'profile', id: 'profile', label: '首位角色人设',
    baseVal: base.profile.value, localVal: local.profile.value, serverVal: server?.profile.value,
    extra: { characterId: baseCharId }, valid: profileValid
  });
  const openingsAligned = base.openings.length === local.openings.length && (!server || server.openings.length === base.openings.length);
  const count = Math.max(base.openings.length, local.openings.length, server ? server.openings.length : 0);
  for (let i = 0; i < count; i++) {
    const valid = openingsAligned && i < base.openings.length && i < local.openings.length && (!server || i < server.openings.length);
    addField({
      key: `opening:${i}`, id: 'opening', label: i === 0 ? '主开场白' : `备选开场白 ${i + 1}`,
      baseVal: base.openings[i] ?? '', localVal: local.openings[i] ?? '', serverVal: server?.openings[i] ?? '',
      extra: { index: i }, valid
    });
  }
  const hasNonText = hasNonTextAtChanges(baselineCard, localCard);
  const patchChanges = ready.map(({ id, before, value, characterId, index }) => ({
    id, before, value,
    ...(id === 'profile' ? { characterId } : {}),
    ...(id === 'opening' ? { index } : {})
  }));
  return { ready, conflicts, matchedServer, dropped, hasNonText, patchChanges };
}

export function cleanWorkSynopsis(rawText) {
  const cleaned = String(rawText || '')
    .replace(/<(?:style|script|ui_template_updates|UpdateVariable)\b[^>]*>[\s\S]*?<\/(?:style|script|ui_template_updates|UpdateVariable)\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(?:OpeningPlaceHolder|StatusPlaceHolder)\b[^>]*\/?>/gi, ' ')
    .replace(/<img\b[\s\S]*?(?:>|$)/gi, ' ')
    .replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*\b[^>\r\n]*$/gm, ' ')
    .replace(/\{\{\/\/[\s\S]*?\}\}/g, ' ')
    .replace(/\{\{\s*(?:char|user|original)\s*\}\}/gi, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/(?:\*\*|__|~~|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

/**
 * Reorder a two-item batch approval strictly per W1-BOOK-ORDER / A1 18:04 contract:
 * ONLY when the current pending list contains EXACTLY two live approvable proposals,
 * BOTH are explicitly selected, and EXACTLY ONE declares `approveAfter` pointing to the
 * other proposalId (unidirectional, no cycle). Never auto-selects, skips, or guesses.
 */
export function orderProposalsForBatchApproval(selectedIds, pendingProposals) {
  const selected = Array.isArray(selectedIds)
    ? selectedIds.map((id) => String(id ?? '')).filter(Boolean)
    : [];
  if (selected.length !== 2) return [...selected];
  const list = Array.isArray(pendingProposals) ? pendingProposals : [];
  if (list.length !== 2) return [...selected];
  const isApprovable = (p) => Boolean(
    p && typeof p === 'object' && typeof p.proposalId === 'string' && p.proposalId
    && p.canApprove !== false && p.blocked !== true
    && (!p.status || p.status === 'pending' || p.status === 'awaiting_confirmation')
  );
  const [first, second] = list;
  if (!isApprovable(first) || !isApprovable(second)) return [...selected];
  const liveIds = new Set([first.proposalId, second.proposalId]);
  if (selected[0] === selected[1] || !liveIds.has(selected[0]) || !liveIds.has(selected[1])) {
    return [...selected];
  }
  const firstAfter = typeof first.approveAfter === 'string' && first.approveAfter ? first.approveAfter : null;
  const secondAfter = typeof second.approveAfter === 'string' && second.approveAfter ? second.approveAfter : null;
  // Strictly unidirectional: exactly one points to the other (never mutual / cyclic).
  if (firstAfter === second.proposalId && !secondAfter) {
    return [second.proposalId, first.proposalId];
  }
  if (secondAfter === first.proposalId && !firstAfter) {
    return [first.proposalId, second.proposalId];
  }
  return [...selected];
}

/**
 * Shared pure diff & conflict data/view helpers for workshop sync & proposals.
 * Used by both v17-desktop-ui and v27-mobile-ui to ensure identical semantics.
 */

const BOOK_SUMMARY_HEAD = 6;
const BOOK_PAGE_SIZE = 10;
const TEXT_INLINE_MAX = 280;
const TEXT_SEGMENT_SIZE = 8000;
const BOOK_ENTRY_SEGMENT_SIZE = 4000;

function defaultEsc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function serializeSyncSideValue(value, pretty = false) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string') return value;
  try {
    return pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function isPlainEntryLike(item) {
  return Boolean(item && typeof item === 'object' && !Array.isArray(item));
}

function isEntryListArray(arr) {
  if (!Array.isArray(arr)) return false;
  const nonNull = arr.filter((item) => item !== null && item !== undefined);
  return nonNull.length > 0 && nonNull.every(isPlainEntryLike);
}

export function extractWholeBookEntries(value, { allowBareArray = false } = {}) {
  if (value && typeof value === 'object' && !Array.isArray(value) && Array.isArray(value.entries)) {
    return value.entries;
  }
  if (allowBareArray && Array.isArray(value)) {
    return value;
  }
  return null;
}

export function isWholeBookConflict(conflict) {
  if (!conflict || typeof conflict !== 'object') return false;
  const id = String(conflict.id || '');
  const hasBookHint = id.startsWith('book:') || conflict.kind === 'whole-book' || (conflict.entryId === undefined || conflict.entryId === null);
  if (!hasBookHint) return false;
  const sides = [conflict.base, conflict.local, conflict.incoming].filter((v) => v !== null && v !== undefined);
  if (!sides.length) return false;
  return sides.every((v) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.entries)) return true;
    if (Array.isArray(v)) return v.length === 0 || isEntryListArray(v);
    return false;
  });
}

export function isWholeBookDiffRow(row) {
  if (!row || typeof row !== 'object') return false;
  const path = Array.isArray(row.path) ? row.path.map(String) : [];
  const last = path[path.length - 1] || '';
  const prev = path[path.length - 2] || '';
  const isBookObjPath = last === 'character_book' || last === 'worldbook';
  const isBookEntriesPath = last === 'entries' && (prev === 'character_book' || prev === 'worldbook');
  if (!isBookObjPath && !isBookEntriesPath) return false;
  const sides = [];
  if (Object.hasOwn(row, 'before') && row.before != null) sides.push(row.before);
  if (Object.hasOwn(row, 'after') && row.after != null) sides.push(row.after);
  if (!sides.length) return false;
  if (isBookObjPath) {
    return sides.every((v) =>
      (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.entries))
      || (Array.isArray(v) && (v.length === 0 || isEntryListArray(v)))
    );
  }
  return sides.every((v) => Array.isArray(v) && (v.length === 0 || isEntryListArray(v)));
}

export function computeSyncTextWindows(str, peerTexts = [], maxLen = TEXT_INLINE_MAX) {
  if (str === undefined) return { kind: 'missing', summary: '未设置（无此项）', truncated: false, full: '' };
  if (str === null) return { kind: 'deleted', summary: '已删除/无', truncated: false, full: '' };
  const text = String(str);
  if (!text) return { kind: 'empty', summary: '（空）', truncated: false, full: '' };
  if (text.length <= maxLen) return { kind: 'short', summary: text, truncated: false, full: text };

  let minDiff = Infinity;
  let minSuffix = Infinity;
  let hasDiffPeer = false;

  for (const peer of peerTexts) {
    if (typeof peer !== 'string' || peer === text) continue;
    hasDiffPeer = true;
    const limit = Math.min(text.length, peer.length);
    let head = 0;
    while (head < limit && text.charCodeAt(head) === peer.charCodeAt(head)) head++;
    if (head < minDiff) minDiff = head;

    let tail = 0;
    const maxTail = Math.max(0, limit - head);
    while (tail < maxTail && text.charCodeAt(text.length - 1 - tail) === peer.charCodeAt(peer.length - 1 - tail)) {
      tail++;
    }
    if (tail < minSuffix) minSuffix = tail;
  }

  if (!hasDiffPeer || !Number.isFinite(minDiff)) {
    const rem = text.length - maxLen;
    return {
      kind: 'long',
      summary: `${text.slice(0, maxLen)}…（后余 ${rem} 字）`,
      truncated: true,
      full: text
    };
  }

  const start1 = minDiff > 48 ? Math.max(0, minDiff - 36) : 0;
  const lastDiffEnd = Math.max(minDiff, text.length - (Number.isFinite(minSuffix) ? minSuffix : 0));

  // If the differing span fits within one window, focus cleanly on that region.
  if (lastDiffEnd <= start1 + maxLen) {
    const end = Math.min(text.length, start1 + maxLen);
    const tailRem = text.length - end;
    const prefixNote = start1 > 0 ? `…（前 ${start1} 字相同）…` : '';
    const suffixNote = tailRem > 0 ? `…（后余 ${tailRem} 字）` : '';
    return {
      kind: 'long-single',
      summary: `${prefixNote}${text.slice(start1, end)}${suffixNote}`,
      truncated: true,
      full: text
    };
  }

  // Two or more widely separated edits (e.g. head + tail past 24,000 chars): show BOTH start & end divergence windows!
  const half = Math.max(96, Math.floor(maxLen / 2));
  const end1 = Math.min(text.length, start1 + half);
  const end2 = Math.min(text.length, lastDiffEnd + 24);
  const start2 = Math.max(end1, end2 - half);
  const gap = Math.max(0, start2 - end1);
  const tailRem = text.length - end2;
  const prefixNote = start1 > 0 ? `…（前 ${start1} 字相同）…` : '';
  const suffixNote = tailRem > 0 ? `…（后余 ${tailRem} 字）` : '';
  const midNote = gap > 0 ? `…（中段略 ${gap} 字）…` : '';
  return {
    kind: 'long-multi',
    summary: `${prefixNote}${text.slice(start1, end1)}${midNote}${text.slice(start2, end2)}${suffixNote}`,
    truncated: true,
    full: text
  };
}

function buildWholeBookChanges(entries, peerEntryLists) {
  const lists = peerEntryLists.length > 0 ? peerEntryLists : [[]];
  const maxCount = Math.max(entries.length, ...lists.map((list) => list.length));
  const changed = [];
  let sameCount = 0;
  for (let i = 0; i < maxCount; i++) {
    const cur = i < entries.length ? entries[i] : undefined;
    const curJson = serializeSyncSideValue(cur);
    const peerJsons = lists.map((list) => serializeSyncSideValue(i < list.length ? list[i] : undefined));
    if (peerJsons.some((p) => p !== curJson)) {
      changed.push({ index: i, cur, curJson, peerJsons });
    } else if (i < entries.length) {
      sameCount++;
    }
  }
  return { total: entries.length, changed, sameCount };
}

function renderEntryTag(item) {
  return item.cur && typeof item.cur === 'object' && item.cur.id !== undefined && item.cur.id !== null
    ? `#${item.cur.id}`
    : `第 ${item.index + 1} 条`;
}

function renderLongTextDetails({
  scopeKey,
  full,
  pageIndex = 0,
  hasTouchedPage = false,
  textPageAction,
  segmentSize = TEXT_SEGMENT_SIZE,
  summaryPrefix = '分段查看原文',
  esc
}) {
  const totalLen = full.length;
  if (totalLen <= segmentSize) {
    return `<details class="ws-sync-side-expand"><summary>展开全部内容（共 ${totalLen} 字）</summary><pre style="white-space:pre-wrap;word-break:break-word;max-height:200px;overflow:auto;margin:4px 0 0;font-size:11.5px;">${esc(full)}</pre></details>`;
  }
  const totalPages = Math.max(1, Math.ceil(totalLen / segmentSize));
  const safePage = Math.max(0, Math.min(totalPages - 1, Number(pageIndex) || 0));
  const isOpen = safePage > 0 || hasTouchedPage;
  const from = safePage * segmentSize;
  const to = Math.min(totalLen, from + segmentSize);
  const chunk = full.slice(from, to);
  const navHtml = textPageAction ? `<div class="ws-sync-pager" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:4px 0;">
    <span style="font-size:11px;">第 ${safePage + 1} / ${totalPages} 段（第 ${from + 1}–${to} 字，共 ${totalLen} 字）</span>
    <button type="button" data-action="${esc(textPageAction)}" data-scope-key="${esc(scopeKey)}" data-page="${Math.max(0, safePage - 1)}" ${safePage <= 0 ? 'disabled' : ''}>上一段</button>
    <button type="button" data-action="${esc(textPageAction)}" data-scope-key="${esc(scopeKey)}" data-page="${Math.min(totalPages - 1, safePage + 1)}" ${safePage >= totalPages - 1 ? 'disabled' : ''}>下一段</button>
    <button type="button" data-action="${esc(textPageAction)}" data-scope-key="${esc(scopeKey)}" data-page="${totalPages - 1}" ${safePage >= totalPages - 1 ? 'disabled' : ''}>跳至末段</button>
  </div>` : `<div style="font-size:11px;margin:4px 0;">仅展示第 ${from + 1}–${to} 字（共 ${totalLen} 字，其余段需分页查看）</div>`;
  return `<details class="ws-sync-side-expand" ${isOpen ? 'open' : ''}><summary>${esc(summaryPrefix)}（共 ${totalLen} 字 · 共 ${totalPages} 段）</summary>${navHtml}<pre style="white-space:pre-wrap;word-break:break-word;max-height:200px;overflow:auto;margin:4px 0 0;font-size:11.5px;">${esc(chunk)}</pre></details>`;
}

export function renderSyncSideHtml(value, peerValues = [], options = {}) {
  const {
    hasValue = true,
    isWholeBook = false,
    scopeKey = 'side',
    viewState = null,
    bookPageAction = '',
    textPageAction = '',
    maxInlineLen = TEXT_INLINE_MAX,
    esc = defaultEsc
  } = options;

  if (!hasValue || value === undefined) {
    return `<span class="ws-sync-missing">未设置（无此项）</span>`;
  }
  if (value === null) {
    return `<span class="ws-sync-deleted">已删除/无</span>`;
  }

  if (isWholeBook) {
    const entries = extractWholeBookEntries(value, { allowBareArray: true });
    if (entries !== null) {
      const peerEntryLists = peerValues.length > 0
        ? peerValues.map((pv) => extractWholeBookEntries(pv, { allowBareArray: true }) ?? [])
        : [[]];
      const { total, changed, sameCount } = buildWholeBookChanges(entries, peerEntryLists);
      if (total === 0 && !changed.length) {
        return `<span class="ws-sync-side-summary" style="white-space:pre-wrap;word-break:break-word;">整本世界书（空列表 []，0 条）</span>`;
      }
      const peerCounts = peerEntryLists.map((list) => list.length);
      const hasCountDiff = peerCounts.some((n) => n !== total);
      let head;
      if (hasCountDiff) {
        const peerDesc = peerCounts.length === 1
          ? `对侧 ${peerCounts[0]} 条`
          : `对侧 ${peerCounts.join(' / ')} 条`;
        const samePart = sameCount > 0 ? `，${sameCount} 条相同已折叠` : '';
        head = `整本世界书（本侧 ${total} 条、${peerDesc}；${changed.length} 处有差异${samePart}）`;
      } else {
        const totalDesc = total === 0 ? '空列表 []，共 0 条' : `共 ${total} 条`;
        head = `整本世界书（${totalDesc}；${changed.length} 条有差异${sameCount > 0 ? `，其余 ${sameCount} 条相同已折叠` : ''}）`;
      }
      if (!changed.length) {
        return `<span class="ws-sync-side-summary" style="white-space:pre-wrap;word-break:break-word;">${esc(head)}</span>`;
      }
      const inlineParts = [];
      if (changed.length <= BOOK_SUMMARY_HEAD + 1) {
        for (const item of changed) {
          const focused = computeSyncTextWindows(item.curJson, item.peerJsons.filter((p) => typeof p === 'string'), 180);
          inlineParts.push(`[${renderEntryTag(item)}] ${focused.summary}`);
        }
      } else {
        for (const item of changed.slice(0, BOOK_SUMMARY_HEAD)) {
          const focused = computeSyncTextWindows(item.curJson, item.peerJsons.filter((p) => typeof p === 'string'), 160);
          inlineParts.push(`[${renderEntryTag(item)}] ${focused.summary}`);
        }
        const omitted = changed.length - BOOK_SUMMARY_HEAD - 1;
        inlineParts.push(`…（中间省略 ${omitted} 项变化，可展开按页浏览全部 ${changed.length} 项）…`);
        const lastItem = changed[changed.length - 1];
        const lastFocused = computeSyncTextWindows(lastItem.curJson, lastItem.peerJsons.filter((p) => typeof p === 'string'), 160);
        inlineParts.push(`[${renderEntryTag(lastItem)}] ${lastFocused.summary}`);
      }

      const totalPages = Math.max(1, Math.ceil(changed.length / BOOK_PAGE_SIZE));
      const hasBookPageTouched = Boolean(viewState?.bookPages && Object.hasOwn(viewState.bookPages, scopeKey));
      const requestedPage = Number(viewState?.bookPages?.[scopeKey] || 0);
      const safePage = Math.max(0, Math.min(totalPages - 1, requestedPage));
      const sliceStart = safePage * BOOK_PAGE_SIZE;
      const sliceEnd = Math.min(changed.length, sliceStart + BOOK_PAGE_SIZE);
      const pageItems = changed.slice(sliceStart, sliceEnd);
      let hasNestedTextTouched = false;
      const detailEntriesHtml = pageItems.map((item) => {
        const tag = renderEntryTag(item);
        const entryScopeKey = `${scopeKey}:entry:${item.index}`;
        const entryTextTouched = Boolean(viewState?.textPages && Object.hasOwn(viewState.textPages, entryScopeKey));
        const entryTextPage = Number(viewState?.textPages?.[entryScopeKey] || 0);
        if (entryTextTouched || entryTextPage > 0) hasNestedTextTouched = true;
        if (item.cur === undefined) {
          return `<div class="ws-sync-book-entry" data-entry-index="${item.index}"><div style="font-size:11.5px;font-weight:600;margin-top:4px;">--- ${esc(tag)} ---</div><span class="ws-sync-missing">未设置（无此项）</span></div>`;
        }
        if (item.cur === null) {
          return `<div class="ws-sync-book-entry" data-entry-index="${item.index}"><div style="font-size:11.5px;font-weight:600;margin-top:4px;">--- ${esc(tag)} ---</div><span class="ws-sync-deleted">已删除/无</span></div>`;
        }
        const pretty = serializeSyncSideValue(item.cur, true) || '';
        if (pretty.length > BOOK_ENTRY_SEGMENT_SIZE) {
          const entryDetails = renderLongTextDetails({
            scopeKey: entryScopeKey,
            full: pretty,
            pageIndex: entryTextPage,
            hasTouchedPage: entryTextTouched,
            textPageAction,
            segmentSize: BOOK_ENTRY_SEGMENT_SIZE,
            summaryPrefix: `${tag} · 分段查看原文`,
            esc
          });
          return `<div class="ws-sync-book-entry" data-entry-index="${item.index}"><div style="font-size:11.5px;font-weight:600;margin-top:4px;">--- ${esc(tag)} ---</div>${entryDetails}</div>`;
        }
        return `<div class="ws-sync-book-entry" data-entry-index="${item.index}"><div style="font-size:11.5px;font-weight:600;margin-top:4px;">--- ${esc(tag)} ---</div><pre style="white-space:pre-wrap;word-break:break-word;max-height:200px;overflow:auto;margin:2px 0 0;font-size:11.5px;">${esc(pretty)}</pre></div>`;
      }).join('');
      const pagerHtml = (totalPages > 1 && bookPageAction)
        ? `<div class="ws-sync-pager" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:4px 0;">
            <span style="font-size:11px;">第 ${safePage + 1} / ${totalPages} 页（第 ${sliceStart + 1}–${sliceEnd} 项 / 共 ${changed.length} 项变化）</span>
            <button type="button" data-action="${esc(bookPageAction)}" data-scope-key="${esc(scopeKey)}" data-page="${Math.max(0, safePage - 1)}" ${safePage <= 0 ? 'disabled' : ''}>上一页</button>
            <button type="button" data-action="${esc(bookPageAction)}" data-scope-key="${esc(scopeKey)}" data-page="${Math.min(totalPages - 1, safePage + 1)}" ${safePage >= totalPages - 1 ? 'disabled' : ''}>下一页</button>
            <button type="button" data-action="${esc(bookPageAction)}" data-scope-key="${esc(scopeKey)}" data-page="${totalPages - 1}" ${safePage >= totalPages - 1 ? 'disabled' : ''}>末页（含第 ${changed.length} 项）</button>
          </div>`
        : '';
      const expandSummary = totalPages > 1
        ? `按页查看变化条目（共 ${changed.length} 项变化 · 第 ${safePage + 1}/${totalPages} 页）`
        : `展开变化条目详情（共 ${changed.length} 项变化）`;
      const outerOpen = safePage > 0 || hasBookPageTouched || hasNestedTextTouched;
      return `<span class="ws-sync-side-summary" style="white-space:pre-wrap;word-break:break-word;">${esc(head)}\n${esc(inlineParts.join('\n'))}</span><details class="ws-sync-side-expand" ${outerOpen ? 'open' : ''}><summary>${esc(expandSummary)}</summary>${pagerHtml}<div class="ws-sync-book-entries" style="max-height:240px;overflow:auto;margin:4px 0 0;">${detailEntriesHtml}</div></details>`;
    }
  }

  if (Array.isArray(value) && value.length === 0) {
    return `<span class="ws-sync-side-summary">空列表 []</span>`;
  }

  const str = serializeSyncSideValue(value, false);
  const peerStrs = peerValues
    .map((pv) => serializeSyncSideValue(pv, false))
    .filter((s) => typeof s === 'string');
  const focused = computeSyncTextWindows(str, peerStrs, maxInlineLen);
  if (!focused.truncated) {
    return `<span class="ws-sync-side-summary" style="white-space:pre-wrap;word-break:break-word;">${esc(focused.summary)}</span>`;
  }
  const prettyFull = serializeSyncSideValue(value, true) || focused.full;
  const hasTouchedPage = Boolean(viewState?.textPages && Object.hasOwn(viewState.textPages, scopeKey));
  const pageIndex = Number(viewState?.textPages?.[scopeKey] || 0);
  const detailsHtml = renderLongTextDetails({
    scopeKey,
    full: prettyFull,
    pageIndex,
    hasTouchedPage,
    textPageAction,
    esc
  });
  return `<span class="ws-sync-side-summary" style="white-space:pre-wrap;word-break:break-word;">${esc(focused.summary)}</span>${detailsHtml}`;
}

const WB_FIELD_LABELS = {
  content: '正文',
  text: '正文',
  comment: '标题',
  title: '标题',
  name: '标题',
  keys: '关键词',
  keywords: '关键词',
  secondary_keys: '次关键词',
  keysecondary: '次关键词',
  enabled: '启用状态',
  disabled: '启用状态',
  constant: '常驻',
  disable: '启用状态',
  knownBy: '可见读者',
  excludeActors: '排除角色',
  relatedEntryIds: '关联条目',
  contextRole: '角色视角',
  entityId: '归属角色',
  group: '分组',
  properNames: '专名',
  aliases: '别名',
  linkedEntities: '关联实体',
  agentHint: 'AI查阅指引',
  categoryPath: '分类路径',
  order: '顺序',
  insertion_order: '顺序',
  position: '插入位置',
  depth: '深度'
};

const RX_FIELD_LABELS = {
  scriptName: '名称',
  name: '名称',
  findRegex: '匹配规则',
  regex: '匹配规则',
  pattern: '匹配规则',
  replaceString: '替换文本',
  replacement: '替换文本',
  disabled: '启用状态',
  enabled: '启用状态',
  placement: '作用范围'
};

const SIMPLE_PATH_LABELS = {
  first_mes: '主开场白',
  'data.first_mes': '主开场白',
  'openings.0': '主开场白',
  name: '作品名称',
  'data.name': '作品名称',
  title: '作品名称',
  description: '角色人设',
  'data.description': '角色人设',
  'characters.0.profile': '角色人设',
  personality: '性格设定',
  'data.personality': '性格设定',
  scenario: '场景设定',
  'data.scenario': '场景设定',
  premise: '场景设定',
  creator_notes: '作者备注',
  'data.creator_notes': '作者备注',
  system_prompt: '系统提示',
  'data.system_prompt': '系统提示',
  post_history_instructions: '历史后置指令',
  'data.post_history_instructions': '历史后置指令',
  mes_example: '示例对话',
  'data.mes_example': '示例对话',
  worldbook: '角色世界书',
  'worldbook.entries': '角色世界书',
  'data.character_book': '角色世界书',
  'data.character_book.entries': '角色世界书',
  synopsis: '书架简介',
  'data.extensions.rph_synopsis': '书架简介',
  'extensions.rph_synopsis': '书架简介',
  actionCatalog: '行动与规则目录',
  authorRules: '作者规则与公式',
  declaredFormulas: '作者规则与公式',
  declaredOwners: '作者规则与公式',
  'originalHelper.character': '初始变量',
  'ui.hud': '状态面板 HUD',
  'ui.hud.differences': '状态栏差额显示',
  'pack.ui.hud': '状态面板 HUD',
  'pack.ui.hud.differences': '状态栏差额显示'
};

export function formatWorkshopDiffPathLabel(pathArr) {
  const parts = Array.isArray(pathArr) ? pathArr.map(String).filter(Boolean) : [];
  if (!parts.length) return '未指定字段';
  const joined = parts.join('.');
  if (Object.hasOwn(SIMPLE_PATH_LABELS, joined)) return SIMPLE_PATH_LABELS[joined];

  const altMatch = /^(?:data\.)?alternate_greetings\.(\d+)$/.exec(joined);
  if (altMatch) return `备选开场白 #${Number(altMatch[1]) + 1}`;
  const openingMatch = /^openings\.(\d+)$/.exec(joined);
  if (openingMatch) {
    const idx = Number(openingMatch[1]);
    return idx === 0 ? '主开场白' : `备选开场白 #${idx}`;
  }

  const wbMatch = /^(?:worldbook\.entries|data\.character_book\.entries)\.(\d+)(?:\.(.+))?$/.exec(joined);
  if (wbMatch) {
    const n = Number(wbMatch[1]) + 1;
    const field = wbMatch[2] || '';
    const suffix = field ? ` · ${WB_FIELD_LABELS[field] || field}` : '';
    return `世界书 · 第 ${n} 条${suffix}`;
  }

  const rxMatch = /^(?:data\.(?:extensions\.)?(?:regex_scripts|regexScripts)|stCompatibility\.regexScripts|displayRules)\.(\d+)(?:\.(.+))?$/.exec(joined);
  if (rxMatch) {
    const n = Number(rxMatch[1]) + 1;
    const field = rxMatch[2] || '';
    const suffix = field ? ` · ${RX_FIELD_LABELS[field] || field}` : '';
    return `局部正则 · 第 ${n} 条${suffix}`;
  }
  if (/^(?:data\.)?regex_scripts$/.test(joined)) return '局部正则';

  const stateMatch = /^stateSchema\.(.+)$/.exec(joined);
  if (stateMatch) return `状态变量 · ${stateMatch[1]}`;

  const charMatch = /^characters\.(\d+)(?:\.(.+))?$/.exec(joined);
  if (charMatch) {
    const n = Number(charMatch[1]) + 1;
    const sub = charMatch[2] || '';
    if (sub === 'profile') return `角色 #${n} · 人设`;
    if (sub === 'name') return `角色 #${n} · 姓名`;
    return sub ? `角色 #${n} · ${sub}` : `角色 #${n} · 角色设定`;
  }

  const chapterMatch = /^chapters\.(\d+)(?:\.(.+))?$/.exec(joined);
  if (chapterMatch) return `章节 #${Number(chapterMatch[1]) + 1}${chapterMatch[2] ? ` · ${chapterMatch[2]}` : ''}`;

  const openingStateMatch = /^openingStates\.(\d+)(?:\.(.+))?$/.exec(joined);
  if (openingStateMatch) return `开场白 #${Number(openingStateMatch[1]) + 1} · 初始状态`;

  const hudDiffMatch = /^(?:pack\.)?ui\.hud\.differences\.(\d+)(?:\.(.+))?$/.exec(joined);
  if (hudDiffMatch) {
    const n = Number(hudDiffMatch[1]) + 1;
    const sub = hudDiffMatch[2] || '';
    const subLabels = { label: '显示名称', left: '被减项', right: '减项', floorZero: '负数处理' };
    return `状态栏差额 · 第 ${n} 项${sub ? ` · ${subLabels[sub] || sub}` : ''}`;
  }

  if (/^(?:actionCatalog|authorRules|declaredFormulas|declaredOwners)(?:\.|$)/.test(joined)) return '规则与公式';
  if (/^(?:originalHelper\.scripts|data\.extensions\.tavern_helper|extensions\.tavern_helper)(?:\.|$)/.test(joined)) return '扩展脚本';
  if (/^originalHelper\.character(?:\.|$)/.test(joined)) return '初始变量';
  if (/^ui\.(?:panels|templates|stage)(?:\.|$)/.test(joined) || /^ui(?:\/|$)/.test(joined)) return '交互界面与面板';
  if (joined.startsWith('ui.hud.') || joined.startsWith('pack.ui.hud.')) return '状态面板 HUD';
  return joined;
}

function sectionOfPath(pathArr) {
  const joined = (Array.isArray(pathArr) ? pathArr.map(String) : []).join('.');
  if (/^(?:data\.)?(?:first_mes|alternate_greetings)|^openings|^openingStates/.test(joined)) return '开场白';
  if (/^(?:worldbook|data\.character_book)/.test(joined)) return '世界书';
  if (/(?:regex_scripts|regexScripts|displayRules)/.test(joined)) return '局部正则';
  if (/^(?:data\.)?(?:name|title|description|personality|scenario|premise|creator_notes|system_prompt|post_history_instructions|mes_example|synopsis|characters|chapters)|^(?:data\.)?extensions\.rph_synopsis/.test(joined)) return '基本设定';
  if (/^(?:actionCatalog|authorRules|declaredFormulas|declaredOwners)/.test(joined)) return '规则与变量';
  if (/^(?:originalHelper\.scripts|(?:data\.)?extensions\.tavern_helper)/.test(joined)) return '扩展脚本';
  if (/^(?:stateSchema|originalHelper\.character|(?:pack\.)?ui\.)|^ui(?:\/|$)/.test(joined)) return '状态与面板';
  return '其他';
}

export function classifyDiffRowChange(row) {
  const hasBefore = Object.hasOwn(row || {}, 'before') && row.before !== undefined && row.before !== null;
  const hasAfter = Object.hasOwn(row || {}, 'after') && row.after !== undefined && row.after !== null;
  if (!hasBefore && hasAfter) return { kind: 'added', label: '新增' };
  if (hasBefore && !hasAfter) return { kind: 'deleted', label: '删除' };
  return { kind: 'modified', label: '修改' };
}

function entryDisplayTitle(entry, fallbackIndex = 0) {
  if (!entry || typeof entry !== 'object') return `第 ${fallbackIndex + 1} 条`;
  return String(entry.comment || entry.title || entry.name || entry.id || `第 ${fallbackIndex + 1} 条`);
}

function diffEntryFields(beforeEntry, afterEntry) {
  const keys = new Set([...Object.keys(beforeEntry || {}), ...Object.keys(afterEntry || {})]);
  const changed = [];
  for (const key of keys) {
    if (key.startsWith('_ws')) continue;
    if (serializeSyncSideValue(beforeEntry?.[key]) !== serializeSyncSideValue(afterEntry?.[key])) {
      changed.push(WB_FIELD_LABELS[key] || key);
    }
  }
  return changed;
}

export function diffWholeBookByIdentity(beforeEntries, afterEntries) {
  const beforeList = Array.isArray(beforeEntries) ? beforeEntries : [];
  const afterList = Array.isArray(afterEntries) ? afterEntries : [];
  const hasExplicitId = (e) => Boolean(e && typeof e === 'object' && e.id !== undefined && e.id !== null && String(e.id).trim() !== '');
  const countIds = (list) => {
    const counts = new Map();
    for (const item of list) {
      if (!hasExplicitId(item)) continue;
      const key = String(item.id).trim();
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  };
  const beforeCounts = countIds(beforeList);
  const afterCounts = countIds(afterList);
  const uniqueBeforeById = new Map();
  const usedBeforeIdx = new Set();

  beforeList.forEach((item, idx) => {
    if (!hasExplicitId(item)) return;
    const key = String(item.id).trim();
    if (beforeCounts.get(key) === 1 && afterCounts.get(key) === 1) {
      uniqueBeforeById.set(key, { item, idx });
    }
  });

  const added = [];
  const modified = [];
  const deleted = [];
  const matchedPairs = [];
  let unchangedCount = 0;

  afterList.forEach((afterItem, afterIdx) => {
    const key = hasExplicitId(afterItem) ? String(afterItem.id).trim() : '';
    let match = null;
    if (key && uniqueBeforeById.has(key)) {
      match = uniqueBeforeById.get(key);
    } else if (afterIdx < beforeList.length && !usedBeforeIdx.has(afterIdx)) {
      const candidate = beforeList[afterIdx];
      const candKey = hasExplicitId(candidate) ? String(candidate.id).trim() : '';
      // Never match two entries with different explicit IDs by position!
      // Only fall back to index when both are unkeyed OR share the exact same duplicate ID.
      if ((!key && !candKey) || (key && key === candKey && (beforeCounts.get(key) > 1 || afterCounts.get(key) > 1))) {
        match = { item: candidate, idx: afterIdx };
      }
    }
    if (!match) {
      added.push({
        id: key || null,
        title: entryDisplayTitle(afterItem, afterIdx),
        index: afterIdx,
        changedFields: []
      });
      return;
    }
    usedBeforeIdx.add(match.idx);
    matchedPairs.push({ beforeIdx: match.idx, afterIdx });
    const changedFields = diffEntryFields(match.item, afterItem);
    if (!changedFields.length) {
      unchangedCount += 1;
    } else {
      modified.push({
        id: key || null,
        title: entryDisplayTitle(afterItem, afterIdx),
        index: afterIdx,
        changedFields
      });
    }
  });

  // Detect pure order changes (e.g. swapping two identical entries [A, B] -> [B, A]).
  let orderChanged = false;
  for (let i = 1; i < matchedPairs.length; i += 1) {
    if (matchedPairs[i].beforeIdx < matchedPairs[i - 1].beforeIdx) {
      orderChanged = true;
      break;
    }
  }

  beforeList.forEach((beforeItem, beforeIdx) => {
    if (usedBeforeIdx.has(beforeIdx)) return;
    const key = hasExplicitId(beforeItem) ? String(beforeItem.id).trim() : '';
    deleted.push({
      id: key || null,
      title: entryDisplayTitle(beforeItem, beforeIdx),
      index: beforeIdx,
      changedFields: []
    });
  });

  return {
    added,
    modified,
    deleted,
    unchangedCount,
    orderChanged,
    beforeTotal: beforeList.length,
    afterTotal: afterList.length
  };
}

export function summarizeProposalDiff(diff) {
  const list = Array.isArray(diff) ? diff : [];
  const sections = [];
  const sectionSet = new Set();
  const labels = [];
  const labelSet = new Set();
  let addedChars = 0;
  let removedChars = 0;
  let addedCount = 0;
  let modifiedCount = 0;
  let deletedCount = 0;
  let worldbookSummary = null;

  for (const row of list) {
    const pathArr = Array.isArray(row?.path) ? row.path.map(String) : [];
    const sec = sectionOfPath(pathArr);
    if (!sectionSet.has(sec)) { sectionSet.add(sec); sections.push(sec); }
    const label = formatWorkshopDiffPathLabel(pathArr);
    if (!labelSet.has(label)) { labelSet.add(label); labels.push(label); }
    const cls = classifyDiffRowChange(row);
    if (cls.kind === 'added') addedCount += 1;
    else if (cls.kind === 'deleted') deletedCount += 1;
    else modifiedCount += 1;

    if (isWholeBookDiffRow(row)) {
      const bEntries = extractWholeBookEntries(row.before, { allowBareArray: true });
      const aEntries = extractWholeBookEntries(row.after, { allowBareArray: true });
      if (Array.isArray(bEntries) && Array.isArray(aEntries)) {
        const wbDiff = diffWholeBookByIdentity(bEntries, aEntries);
        worldbookSummary = {
          added: (worldbookSummary?.added || 0) + wbDiff.added.length,
          modified: (worldbookSummary?.modified || 0) + wbDiff.modified.length,
          deleted: (worldbookSummary?.deleted || 0) + wbDiff.deleted.length,
          unchanged: (worldbookSummary?.unchanged || 0) + wbDiff.unchangedCount,
          orderChanged: Boolean(worldbookSummary?.orderChanged || wbDiff.orderChanged)
        };
      }
    }

    const beforeLen = Object.hasOwn(row || {}, 'before') ? (serializeSyncSideValue(row.before) ?? '').length : 0;
    const afterLen = Object.hasOwn(row || {}, 'after') ? (serializeSyncSideValue(row.after) ?? '').length : 0;
    if (afterLen > beforeLen) addedChars += afterLen - beforeLen;
    else if (beforeLen > afterLen) removedChars += beforeLen - afterLen;
  }

  const breakdownParts = [];
  if (worldbookSummary) {
    const wbParts = [];
    if (worldbookSummary.added > 0) wbParts.push(`新增 ${worldbookSummary.added} 条`);
    if (worldbookSummary.modified > 0) wbParts.push(`修改 ${worldbookSummary.modified} 条`);
    if (worldbookSummary.deleted > 0) wbParts.push(`删除 ${worldbookSummary.deleted} 条`);
    if (worldbookSummary.orderChanged) wbParts.push('顺序有变');
    if (worldbookSummary.unchanged > 0) wbParts.push(`未改 ${worldbookSummary.unchanged} 条`);
    if (wbParts.length) breakdownParts.push(`世界书${wbParts.join('、')}`);
  }
  const rowParts = [];
  if (addedCount > 0) rowParts.push(`新增 ${addedCount}`);
  if (modifiedCount > 0) rowParts.push(`修改 ${modifiedCount}`);
  if (deletedCount > 0) rowParts.push(`删除 ${deletedCount}`);
  if (!worldbookSummary && rowParts.length) breakdownParts.push(rowParts.join(' · '));
  const changeBreakdownText = breakdownParts.join('；');

  let coupledImpactHint = '';
  if (sectionSet.has('规则与变量') && sectionSet.has('状态与面板')) {
    coupledImpactHint = '同时涉及规则/变量与面板联动，建议批准后隔离试玩核对显示。';
  } else if (sectionSet.has('世界书') && (sectionSet.has('开场白') || sectionSet.has('基本设定'))) {
    coupledImpactHint = '同时涉及世界书与开场/基本设定，请核对前后叙述一致。';
  } else if (sectionSet.has('世界书') && sectionSet.has('规则与变量')) {
    coupledImpactHint = '同时涉及世界书与规则/变量，请核对触发与结算一致。';
  }

  const deltaParts = [];
  if (addedChars > 0) deltaParts.push(`+${addedChars}`);
  if (removedChars > 0) deltaParts.push(`-${removedChars}`);
  const deltaText = deltaParts.length ? ` · ${deltaParts.join(' / ')} 字` : '';
  const summaryText = list.length
    ? `共 ${list.length} 处改动（${sections.join('、')}）${deltaText}`
    : '无字段改动';
  return {
    totalChanges: list.length,
    sections,
    labels,
    addedChars,
    removedChars,
    addedCount,
    modifiedCount,
    deletedCount,
    worldbookSummary,
    changeBreakdownText,
    coupledImpactHint,
    summaryText
  };
}

export function buildProposalRevisionRequest({ proposal, feedback = '', workTitle = '' } = {}) {
  const titlePart = workTitle ? `《${workTitle}》` : '当前作品';
  const summaryPart = String(proposal?.summary || '刚才的提案').trim();
  const diffInfo = summarizeProposalDiff(proposal?.diff);
  const targets = diffInfo.labels.slice(0, 6);
  const cleanFeedback = String(feedback ?? '');
  const lines = [
    `请根据我的修改意见，调整${titlePart}刚才的提案「${summaryPart}」，重新提交一份新提案供我确认。`
  ];
  if (targets.length) {
    lines.push(`涉及位置：${targets.join('、')}`);
  }
  if (cleanFeedback.trim().length > 0) {
    lines.push(`修改意见：${cleanFeedback}`);
  }
  lines.push('要求：仅修改上述提到的内容，保持未提及的模块与条目原样不变，不要直接覆写无关内容。');
  return lines.join('\n');
}

function describeHudDifferenceItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return '';
  const name = typeof item.label === 'string' && item.label.trim() ? item.label.trim() : '未命名差额';
  const left = typeof item.left === 'string' && item.left.trim() ? item.left.trim() : '（未填）';
  const right = typeof item.right === 'string' && item.right.trim() ? item.right.trim() : '（未填）';
  const floor = item.floorZero === true ? '负数按零显示' : '保留负数';
  return `显示「${name}」：${left} 减 ${right}（${floor}）`;
}

function buildHudDifferenceSummaryHtml(pathArr, row, esc) {
  const joined = pathArr.join('.');
  const itemMatch = /^(?:pack\.)?ui\.hud\.differences\.(\d+)$/.exec(joined);
  if (itemMatch) {
    const idx = Number(itemMatch[1]) + 1;
    const beforeDesc = describeHudDifferenceItem(row?.before);
    const afterDesc = describeHudDifferenceItem(row?.after);
    let text = '';
    if (beforeDesc && afterDesc) text = `第 ${idx} 项差额：${beforeDesc} → ${afterDesc}`;
    else if (afterDesc) text = `第 ${idx} 项差额（新增）：${afterDesc}`;
    else if (beforeDesc) text = `第 ${idx} 项差额（删除）：${beforeDesc}`;
    return text ? `<div class="ws-diff-hud-summary" data-diff-hud-summary style="font-size:11.5px;opacity:.9;margin:3px 0;">${esc(text)}</div>` : '';
  }
  if (/^(?:pack\.)?ui\.hud\.differences$/.test(joined)) {
    const beforeList = Array.isArray(row?.before) ? row.before : [];
    const afterList = Array.isArray(row?.after) ? row.after : [];
    const maxLen = Math.max(beforeList.length, afterList.length);
    const items = [];
    for (let i = 0; i < maxLen && items.length < 4; i++) {
      const bDesc = describeHudDifferenceItem(beforeList[i]);
      const aDesc = describeHudDifferenceItem(afterList[i]);
      if (bDesc === aDesc) continue;
      if (bDesc && aDesc) items.push(`第 ${i + 1} 项：${bDesc} → ${aDesc}`);
      else if (aDesc) items.push(`＋第 ${i + 1} 项：${aDesc}`);
      else if (bDesc) items.push(`－第 ${i + 1} 项：${bDesc}`);
    }
    const header = `差额行 ${beforeList.length} → ${afterList.length} 项`;
    const text = items.length ? `${header}；${items.join('；')}` : header;
    return `<div class="ws-diff-hud-summary" data-diff-hud-summary style="font-size:11.5px;opacity:.9;margin:3px 0;">${esc(text)}</div>`;
  }
  return '';
}

export function renderSyncDiffRowHtml(row, options = {}) {
  const {
    rowIndex = 0,
    variant = 'desktop',
    viewState = null,
    bookPageAction = '',
    textPageAction = '',
    esc = defaultEsc
  } = options;
  const pathArr = Array.isArray(row?.path) ? row.path.map(String) : [];
  const rawPath = pathArr.join('.');
  const label = formatWorkshopDiffPathLabel(pathArr);
  const hasBefore = Object.hasOwn(row || {}, 'before');
  const hasAfter = Object.hasOwn(row || {}, 'after');
  const isWhole = isWholeBookDiffRow(row);
  const { kind, label: kindLabel } = classifyDiffRowChange(row);
  const keyBase = `diff:${rowIndex}:${rawPath}`;
  let bookSummaryHtml = '';
  if (isWhole) {
    const bEntries = extractWholeBookEntries(row.before, { allowBareArray: true });
    const aEntries = extractWholeBookEntries(row.after, { allowBareArray: true });
    if (Array.isArray(bEntries) && Array.isArray(aEntries)) {
      const wbDiff = diffWholeBookByIdentity(bEntries, aEntries);
      const parts = [];
      if (wbDiff.added.length) parts.push(`新增 ${wbDiff.added.length} 条`);
      if (wbDiff.modified.length) parts.push(`修改 ${wbDiff.modified.length} 条`);
      if (wbDiff.deleted.length) parts.push(`删除 ${wbDiff.deleted.length} 条`);
      if (wbDiff.orderChanged) parts.push('顺序有变');
      parts.push(`未改动 ${wbDiff.unchangedCount} 条`);
      const samples = [
        ...wbDiff.added.slice(0, 2).map((item) => `＋${item.title}`),
        ...wbDiff.modified.slice(0, 2).map((item) => `～${item.title}${item.changedFields.length ? `（${item.changedFields.slice(0, 3).join('、')}）` : ''}`),
        ...wbDiff.deleted.slice(0, 1).map((item) => `－${item.title}`)
      ];
      bookSummaryHtml = `<div class="ws-diff-book-summary" data-diff-book-summary style="font-size:11.5px;opacity:.9;margin:3px 0;">${esc(parts.join(' · '))}${samples.length ? `：${esc(samples.join('；'))}` : ''}</div>`;
    }
  }
  const badgeHtml = `<span class="ws-diff-badge is-${kind}">${esc(kindLabel)}</span>`;
  const hudSummaryHtml = buildHudDifferenceSummaryHtml(pathArr, row, esc);

  const beforeHtml = renderSyncSideHtml(
    hasBefore ? row.before : undefined,
    hasAfter ? [row.after] : [],
    {
      hasValue: hasBefore,
      isWholeBook: isWhole,
      scopeKey: `${keyBase}:before`,
      viewState,
      bookPageAction,
      textPageAction,
      maxInlineLen: 180,
      esc
    }
  );
  const afterHtml = renderSyncSideHtml(
    hasAfter ? row.after : undefined,
    hasBefore ? [row.before] : [],
    {
      hasValue: hasAfter,
      isWholeBook: isWhole,
      scopeKey: `${keyBase}:after`,
      viewState,
      bookPageAction,
      textPageAction,
      maxInlineLen: 180,
      esc
    }
  );

  if (variant === 'mobile') {
    return `<div class="m-diff-item-main" data-diff-path="${esc(rawPath)}" data-diff-kind="${kind}">
      <strong title="${esc(rawPath)}">${esc(label)}</strong> ${badgeHtml}
      ${bookSummaryHtml}${hudSummaryHtml}
      <div class="m-diff-line is-del">− ${beforeHtml}</div>
      <div class="m-diff-line is-add">+ ${afterHtml}</div>
    </div>`;
  }
  return `<li class="ws-sync-diff-row" data-diff-path="${esc(rawPath)}" data-diff-kind="${kind}"><strong title="${esc(rawPath)}">${esc(label)}</strong> ${badgeHtml}：${bookSummaryHtml}${hudSummaryHtml}<span class="ws-sync-diff-before">${beforeHtml}</span> → <span class="ws-sync-diff-after">${afterHtml}</span></li>`;
}

export function renderSyncConflictsHtml(conflicts, choices, options = {}) {
  const {
    variant = 'desktop',
    target = 'apply',
    busy = false,
    viewState = null,
    choiceAction = variant === 'mobile' ? 'sandbox-sync-choice' : 'workshop-sync-choice',
    bookPageAction = variant === 'mobile' ? 'sandbox-sync-book-page' : 'workshop-sync-book-page',
    textPageAction = variant === 'mobile' ? 'sandbox-sync-text-page' : 'workshop-sync-text-page',
    esc = defaultEsc
  } = options;

  const isUndo = target === 'undo';
  const localLabel = isUndo ? (variant === 'mobile' ? '保留本档' : '保留同步后本档修改') : '保留本档';
  const incomingLabel = isUndo ? '恢复同步前' : '采用新版';
  const incomingSideLabel = isUndo ? (variant === 'mobile' ? '撤回目标（同步前）' : '同步前内容') : (variant === 'mobile' ? '正式新版' : '新版');

  const cards = (conflicts || []).map((c) => {
    const id = c.id;
    const picked = choices?.[id] || '';
    const isWhole = isWholeBookConflict(c);
    const isDeletion = c.local === null || c.incoming === null;
    const heading = c.entryId !== undefined && c.entryId !== null
      ? `${variant === 'mobile' ? '条目' : '世界书条目 #'}${variant === 'mobile' ? ' ' : ''}${esc(c.entryId)}${isDeletion ? '（含删除）' : ''}`
      : (isWhole ? '整本世界书冲突（按需查看差异条目）' : esc(c.reason || c.kind || '整本世界书/结构冲突'));

    const baseHtml = renderSyncSideHtml(c.base, [c.local, c.incoming], {
      hasValue: Object.hasOwn(c, 'base'),
      isWholeBook: isWhole,
      scopeKey: `conflict:${target}:${id}:base`,
      viewState,
      bookPageAction,
      textPageAction,
      esc
    });
    const localHtml = renderSyncSideHtml(c.local, [c.base, c.incoming], {
      hasValue: Object.hasOwn(c, 'local'),
      isWholeBook: isWhole,
      scopeKey: `conflict:${target}:${id}:local`,
      viewState,
      bookPageAction,
      textPageAction,
      esc
    });
    const incomingHtml = renderSyncSideHtml(c.incoming, [c.base, c.local], {
      hasValue: Object.hasOwn(c, 'incoming'),
      isWholeBook: isWhole,
      scopeKey: `conflict:${target}:${id}:incoming`,
      viewState,
      bookPageAction,
      textPageAction,
      esc
    });

    if (variant === 'mobile') {
      return `<div data-sync-conflict="${esc(id)}" style="border:1px solid var(--border-subtle);border-radius:8px;padding:8px;background:var(--bg-elevated);display:flex;flex-direction:column;gap:6px;">
        <strong style="font-size:12.5px;">${heading}</strong>
        <div style="font-size:12px;"><b>上次基线：</b>${baseHtml}</div>
        <div style="font-size:12px;"><b>本档当前：</b>${localHtml}</div>
        <div style="font-size:12px;"><b>${incomingSideLabel}：</b>${incomingHtml}</div>
        <div class="m-grid-2">
          <button type="button" class="${picked === 'local' ? 'm-btn-primary' : 'm-btn-secondary'}" data-action="${esc(choiceAction)}" data-conflict-id="${esc(id)}" data-choice="local" aria-pressed="${picked === 'local' ? 'true' : 'false'}" ${busy ? 'disabled' : ''}>${localLabel}</button>
          <button type="button" class="${picked === 'incoming' ? 'm-btn-primary' : 'm-btn-secondary'}" data-action="${esc(choiceAction)}" data-conflict-id="${esc(id)}" data-choice="incoming" aria-pressed="${picked === 'incoming' ? 'true' : 'false'}" ${busy ? 'disabled' : ''}>${incomingLabel}</button>
        </div>
      </div>`;
    }

    return `<div class="ws-sync-conflict-card" data-conflict-id="${esc(id)}">
      <div class="ws-sync-conflict-head"><strong>${heading}</strong></div>
      <div class="ws-sync-conflict-sides">
        <div><span class="ws-sync-side-label">基线：</span>${baseHtml}</div>
        <div><span class="ws-sync-side-label">${isUndo ? '同步后本档：' : '本档：'}</span>${localHtml}</div>
        <div><span class="ws-sync-side-label">${incomingSideLabel}：</span>${incomingHtml}</div>
      </div>
      <div class="ws-receipt-actions">
        <button type="button" class="${picked === 'local' ? 'btn-primary' : 'btn-secondary'} ws-rc-btn" data-action="${esc(choiceAction)}" data-target="${esc(target)}" data-conflict-id="${esc(id)}" data-choice="local" aria-pressed="${picked === 'local' ? 'true' : 'false'}" ${busy ? 'disabled' : ''}>${localLabel}</button>
        <button type="button" class="${picked === 'incoming' ? 'btn-primary' : 'btn-secondary'} ws-rc-btn" data-action="${esc(choiceAction)}" data-target="${esc(target)}" data-conflict-id="${esc(id)}" data-choice="incoming" aria-pressed="${picked === 'incoming' ? 'true' : 'false'}" ${busy ? 'disabled' : ''}>${isUndo ? '恢复同步前内容' : '采用新版'}</button>
      </div>
    </div>`;
  }).join('');

  return variant === 'mobile' ? cards : `<div class="ws-sync-conflicts">${cards}</div>`;
}

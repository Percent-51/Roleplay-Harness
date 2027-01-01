import { categoryPath, knowledgeMap, nativeMatches, sameEdition, exchangeReference, exchangeCandidate, actionReference, evidence, rankedTerms, childCategories } from './native-directory.mjs';
import { nativeHistoryReply, narrativeSearchText, separateHistoryWords } from './memory-source-labels.mjs';
import { writerTurnProjection } from './legacy-card-compat.mjs';
import { hash } from 'node:crypto';
import { createMemoryAnchorIndex } from '../memory-service/v2/anchor-index.mjs';
import { selectStWorldbook } from '../compatibility/st-compat/worldbook/index.mjs';
import { writerLore, usesStCharacterFilters } from './writer-isolation.mjs';
import { embeddedImageMarker, writerImageRanges } from './writer-image-projection.mjs';
import { failure, object } from './protocol.mjs';
import { priorityOrder, estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';
import { stableStringify } from '../prompt-cache/prefix.mjs';
import { identifyWorldbookStateRule } from './author-state-rules.mjs';
import { portableStaticLore } from './static-lore-anchors.mjs';
import { lookupInstruction } from './skill-prompt.mjs';
import { staticWorldbookEntry, liveWorldbookEntry, fixedWorldbookEntry, staticReceiptEntry, promptSettingDirectory, publicSettingDirectory } from './prompt-material.mjs';
import { hasBookDraw, hasCurrentStateSlot } from './worldbook-current-state.mjs';

// 参考/复用自：dsh-tavern tavern-plugin/lib/tools/worldbook-files.js（AGPL-3.0）
// flizzywine 与 dsh-tavern contributors；分页与标题/片段返回结构适配现有受权索引。
// required_entries 设计参考 ElecKoi setting-library-tools.mjs（AGPL-3.0），未复制源码。
// 标题/原关键词优先与结果分页改造自 dsh-tavern lib/domain/worldbook-files.js
// titleMatchRank / listFiles（flizzywine 与 contributors，AGPL-3.0）；许可见 vendor/LICENSE.upstream。
// 分层供给参考 dsh-tavern foreground-worldbook.js（AGPL-3.0）与 NextTavern
// roleplay-author-contributions.ts（GPL-3.0-only）的常驻/被动分工，未复制源码。
// 静态分类与已提交回执判据改造自 dsh-tavern worldbook-entry-classification.js /
// worldbook-auto-injection.js（flizzywine 与 contributors，AGPL-3.0）。
// AT 请求显式保留一份历史全文，作者时序仍由 ST 选择器独立执行。

export function settingInjectionPolicy(value) {
  if (value === undefined) return undefined;
  if (!object(value) || Object.keys(value).some(key => !['sceneSelection', 'turnDirection', 'staticLoreCooldownTurns'].includes(key)))
    throw failure('SETTING_POLICY_INVALID', 'settingInjection只接受sceneSelection、turnDirection、staticLoreCooldownTurns；请移除已撤销的注入预算字段');
  if (value.sceneSelection !== undefined && typeof value.sceneSelection !== 'boolean')
    throw failure('SETTING_POLICY_INVALID', 'sceneSelection需要布尔值');
  if (value.turnDirection !== undefined && typeof value.turnDirection !== 'boolean')
    throw failure('SETTING_POLICY_INVALID', 'turnDirection需要布尔值');
  if (value.staticLoreCooldownTurns !== undefined && (!Number.isSafeInteger(value.staticLoreCooldownTurns) || value.staticLoreCooldownTurns < 0))
    throw failure('SETTING_POLICY_INVALID', 'staticLoreCooldownTurns需要非负整数，0关闭静态防重复');
  return { ...(value.sceneSelection === undefined ? {} : { sceneSelection: value.sceneSelection }),
    ...(value.turnDirection === undefined ? {} : { turnDirection: value.turnDirection }),
    ...(value.staticLoreCooldownTurns === undefined ? {} : { staticLoreCooldownTurns: value.staticLoreCooldownTurns }) };
}

const body = row => ({ id: row.id, title: row.title, text: row.text });
const cost = value => estimateWorldBookTokens(JSON.stringify(value)) + 2;
const normalize = value => value.normalize('NFKC').trim().toLowerCase();
const ruleTitle = /规则|机制|系统|协议|状态|公式|变量|结算|初始化|\[initvar\]|\[initialvariables\]|rules?|mechanics?|systems?|protocol|status|state|mvu|formula|variableSchema/iu;
const genericRules = /^(?:请|帮我|我想|我先|先)?(?:查(?:一下|一查|看)?|看看|了解(?:一下)?|介绍(?:一下)?|解释(?:一下)?)?(?:这(?:个)?(?:世界|游戏|作品)|本(?:世界|游戏|作品))?(?:的)?(?:规则(?:是什么|有哪些)?|机制(?:是什么|有哪些)?|怎么(?:运作|运行)|如何(?:运作|运行))(?:吧|呢|呀|啊)?[？?。！!\s]*$/u;
const vagueReference = /^(?:请|帮我)?(?:查(?:一下|一查|看)?|看看|找(?:一下)?|我想找)?(?:我(?:们)?)(?:上次|之前|以前)(?:的)?(?:那个|那件|那把|那只)(?:东西|物品|道具|人|人物)(?:是什么|叫(?:什么)?|在哪(?:里)?|呢|来着)?[？?。！!\s]*$/u;
// Match positions are UTF-16 offsets. Both the context window and image
// ranges count original code points, before any replacement changes length.
export function settingGrepSnippet(text, position, length) {
  const before = Array.from(text.slice(0, position));
  const after = Array.from(text.slice(position + length)).slice(0, 40);
  const start = Math.max(0, before.length - 40);
  const snippet = before.slice(start).join('') + text.slice(position, position + length) + after.join('');
  const ranges = writerImageRanges(text);
  if (!ranges.length) return snippet;
  const points = Array.from(snippet);
  let cursor = 0, result = '';
  for (const [from, to] of ranges) {
    if (from >= start + points.length) break;
    if (to <= start) continue;
    result += points.slice(cursor, Math.max(0, from - start)).join('') + embeddedImageMarker;
    cursor = to - start;
  }
  return result + points.slice(cursor).join('');
}

// Unicode case folding maps final sigma (U+03C2) to U+03C3. Lowercasing
// alone chooses between them based on letters outside the search term.
const foldSigma = lower => lower.replaceAll('ς', 'σ');
const searchLiteral = value => foldSigma(normalize(value));

// Compile once per query. Only a length-changing match needs to walk the
// source again; a hit inside an expansion includes the whole source point.
export function settingGrepMatcher(query, { regex, caseSensitive }) {
  if (regex) {
    const pattern = new RegExp(query, caseSensitive ? 'u' : 'iu');
    return text => {
      const match = pattern.exec(text);
      if (match) return settingGrepSnippet(text, match.index, match[0].length);
    };
  }
  const fold = value => foldSigma(value.toLocaleLowerCase());
  const needle = caseSensitive ? query : fold(query);
  return text => {
    const haystack = caseSensitive ? text : fold(text);
    const at = haystack.indexOf(needle);
    if (at < 0) return;
    if (haystack.length === text.length) return settingGrepSnippet(text, at, needle.length);
    let start = 0, end = 0, foldedOffset = 0;
    for (const point of text) {
      if (foldedOffset <= at) start = end;
      end += point.length;
      foldedOffset += point.toLocaleLowerCase().length;
      if (foldedOffset >= at + needle.length) break;
    }
    return settingGrepSnippet(text, start, end - start);
  };
}

// Only the query can be split. Do not join authors' keys, lines, IDs or body text.
export function settingSearchRanker(input) {
  const query = searchLiteral(input);
  const joined = /^\p{Script=Han}+(?:[ \t]+\p{Script=Han}+)+$/u.test(query) ? query.replace(/[ \t]+/gu, '') : undefined;
  return row => {
    const title = searchLiteral(row.title);
    if (searchLiteral(row.id) === query || title === query) return 0;
    const keys = row.keywords.map(searchLiteral);
    if (keys.includes(query)) return 1;
    if (title.includes(query) || keys.some(key => key.includes(query)) ||
      (row.agentHint && searchLiteral(row.agentHint).includes(query))) return 2;
    if (joined && (title === joined || keys.includes(joined))) return 3;
    return searchLiteral(row.text).includes(query) ? 4 : Infinity;
  };
}
export function ruleReasons(row, stateSchema) {
  return [row.constant && 'author-constant', ruleTitle.test(row.title) && 'author-rule-title',
    identifyWorldbookStateRule(row, stateSchema).selected && 'state-maintenance'].filter(Boolean);
}
// Adapted from DSH's execution-free static classification; no template/script execution.
function protectedEntry(row, original, lore, stateSchema, reasons = ruleReasons(lore, stateSchema)) {
  const text = `${original?.content ?? lore.text}\n${row.content}`;
  const position = original?.extensions?.position ?? original?.position;
  const channel = original?.extensions?.tavern_channel ?? original?.channel;
  return row.constant || reasons.length > 0 ||
    position === 'at_depth' || position === 4 || row.placement === 'at_depth' && original?.content !== undefined ||
    ['prefix', 'tail'].includes(channel) || original?.dynamic === true ||
    /<%|%>|\{\{|\}\}|^@@|\[(?:GENERATE:|RENDER:|InitialVariables|Preprocessing)|@INJECT|<script\b|```\s*(?:javascript|js|typescript|ts|ejs)\b|<\/?(?:UpdateVariable|JSONPatch|VariableInsert|VariableUpdate|VariableDelete)\b/imu.test(text) ||
    /(?:必须|禁止|不得|每回合|每轮|每次|每当)[^。\n]{0,100}(?:更新|输出|注入|遵循|执行|结算)|\b(?:must|shall)\b[^.\n]{0,100}\b(?:update|output|inject|follow|execute)\b/iu.test(text);
}

export function validateStaticLoreInjection(value) {
  const ids = new Set();
  if (!Array.isArray(value)) throw failure('SAVE_INVALID', '静态设定注入回执需要数组');
  for (const row of value) {
    if (!object(row) || Object.keys(row).some(key => !['id', 'title', 'text', 'version'].includes(key)) ||
      row.version !== undefined && typeof row.version !== 'string' ||
      !['id', 'title', 'text'].every(key => typeof row[key] === 'string' && row[key].trim()) || ids.has(row.id))
      throw failure('SAVE_INVALID', '静态设定注入回执需要唯一ID、标题和完整原文');
    ids.add(row.id);
  }
}
const advanced = row => row.selective && (row.secondary_keys ?? []).length > 0 ||
  (row.extensions?.useProbability ?? row.useProbability ?? row.use_probability ?? true) &&
    (row.extensions?.probability ?? row.probability ?? 100) !== 100 || [row, row.extensions ?? {}].some(values =>
  Object.entries(values).some(([key, value]) => ['group', 'cooldown', 'sticky', 'delay',
    'vectorized', 'delay_until_recursion', 'delayUntilRecursion', 'match_persona_description', 'match_character_description',
    'match_character_personality', 'match_character_depth_prompt', 'match_scenario', 'match_creator_notes'].includes(key) &&
    !!value));

const LORE_CACHE = new WeakMap();
const MAX_SCOPE_INDICES = 16;
const MAX_LOOKUP_QUERIES = 8;
/** Normalized packs are deeply frozen. Mutable author previews must not reuse a stale index. */
function settingCorpus(pack, session, characterFilterContext) {
  const stateKeys = JSON.stringify(Object.keys(pack.stateSchema));
  const owner = pack.worldbook, raw = pack.stCompatibility?.worldbook.entries;
  const groupIsCategory = pack.stCompatibility?.worldbook.groupIsCategory === true;
  const stExamples = !!raw && !pack.workshopSemantics?.enabled;
  const ordinarySt = stExamples && !groupIsCategory && pack.cardOrigin?.family === 'legacy-st';
  const opening = session.openingIndex ?? 0;
  const filterKey = usesStCharacterFilters(pack) ? JSON.stringify(characterFilterContext ?? {}) : undefined;
  const openings = LORE_CACHE.get(owner) ?? new Map();
  const cached = openings.get(opening);
  if (cached && cached.packId === pack.id && cached.packVersion === pack.version && cached.stateKeys === stateKeys &&
    cached.filterKey === filterKey && cached.raw === raw && !!cached.invocationAnchors === stExamples && cached.ordinarySt === ordinarySt &&
    cached.groupIsCategory === groupIsCategory && cached.isolation === pack.writerIsolation) return cached;
  const originals = new Map((raw ?? owner).map(row => [row.id, row]));
  const rejected = [];
  const lore = writerLore(pack, session, originals, characterFilterContext, rejected);
  const reasons = new Map(lore.map(row => [row.id, ruleReasons(row, pack.stateSchema)]));
  const rules = lore.filter(row => reasons.get(row.id).length);
  const autonomous = !pack.stCompatibility && lore.some(row => categoryPath(row) || !row.constant && !row.keywords.length);
  const corpus = { filterKey, rejected, autonomous, map: autonomous ? knowledgeMap(lore) : null, packId: pack.id, packVersion: pack.version, stateKeys, lore, raw, originals, groupIsCategory, isolation: pack.writerIsolation,
    ordinarySt,
    invocationAnchors: stExamples ? new Set(raw.filter(row => [5, 6, 'before_em', 'after_em'].includes(row.extensions?.position ?? row.position) ||
      ordinarySt && (hasCurrentStateSlot(row.content) || hasBookDraw(row.content))).map(row => row.id)) : undefined,
    directory: publicSettingDirectory(pack, lore),
    fixed: lore.filter(row => fixedWorldbookEntry(originals.get(row.id) ?? row)).map(({ id, title }) => ({ id, title })),
    order: new Map(lore.map((row, i) => [row.id, i])), revisions: new Map(),
    byId: new Map(lore.map(row => [row.id, row])), reasons, rules, ruleIds: new Set(rules.map(row => row.id)),
    indices: new Map(), bodyCosts: new Map(), snippets: new Map() };
  if (Object.isFrozen(owner) && (!raw || Object.isFrozen(raw))) {
    openings.set(opening, corpus);
    if (openings.size > MAX_SCOPE_INDICES) openings.delete(openings.keys().next().value);
    LORE_CACHE.set(owner, openings);
  }
  return corpus;
}

function secondaryKeys(row) {
  const keys = row?.secondary_keys ?? row?.secondaryKeys ?? row?.keysecondary;
  return Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : [];
}

// An entry can change outside the visible excerpt without changing its ID.
// Keep the existing content revision separate from the reader/branch epoch.
function entryRevision(corpus, id) {
  if (!corpus.revisions.has(id)) {
    const source = [corpus.byId.get(id), corpus.raw && corpus.originals.get(id)];
    corpus.revisions.set(id, { revision: hash('sha256', stableStringify(source), 'base64url'),
      dynamic: corpus.ordinarySt && !staticWorldbookEntry(source[1] ?? source[0]) });
  }
  return corpus.revisions.get(id);
}

/** A source revision survives a cold read, but not a same-ID edit, including an edit outside a pushed excerpt. */
export function writerLoreContext({ pack, session, characterFilterContext, userPersonaDesc = session.userPersonaDesc,
  recentTurns = session.turns.length, historyCheckpoint, memoryCycle }) {
  const corpus = settingCorpus(pack, session, characterFilterContext);
  const scope = { workspaceId: session.workspaceId, runtimeId: 'agent-tavern', workId: pack.id,
    sessionId: session.sessionId, branchId: session.branchId };
  const identity = [scope.workspaceId, pack.id, pack.version, scope.sessionId, scope.branchId, session.openingIndex ?? 0];
  const epoch = JSON.stringify([...identity, historyCheckpoint?.id, historyCheckpoint?.endTurn]);
  // Preserve pre-checkpoint receipts; visible frames have a separate epoch.
  const strict = pack.stCompatibility && !pack.workshopSemantics?.enabled && !corpus.groupIsCategory;
  const staticEpoch = strict ? epoch : JSON.stringify([...identity, null, null]);
  let readerEpoch;
  const history = recentTurns ? session.turns.slice(-recentTurns).filter(turn => turn.settled === true) : [];
  return { corpus, scope, history, characterFilterContext, receiptTurns: strict ? history : session.turns,
    ...(!pack.stCompatibility && memoryCycle != null && { vagueReferenceCycle: memoryCycle }),
    lookup: query => settingLookup(corpus, scope).lookup(query),
    version(id, staticReceipt = false) {
      if (!corpus.byId.has(id)) return;
      const { revision, dynamic } = entryRevision(corpus, id);
      // A template may consult another entry via getwi. Its own source alone
      // cannot prove that a cached rendering belongs to the current reader.
      if (dynamic && !staticReceipt) {
        readerEpoch ??= hash('sha256', JSON.stringify([epoch, session.userName || '你', userPersonaDesc ?? '',
          pack.characters[0].nickname ?? pack.characters[0].name, corpus.filterKey]), 'base64url');
        return readerEpoch + ':' + revision;
      }
      return (staticReceipt ? staticEpoch : epoch) + ':' + revision;
    } };
}

// 同一份静态原文，无论留在可见工具回执还是从折叠记录补入，都要核实当前书目。
function matchesStaticRead(corpus, item) {
  if (item.offset || item.projectionBounded) return false;
  const entry = staticReceiptEntry(corpus, item);
  return entry && (item.truncated ? entry.text.startsWith(item.text) : entry.text === item.text);
}

// 本轮已按读权过滤。只有未知窗口沿用原折叠预算。
export function recentSettingReads({ corpus, history, vagueReferenceCycle }, foldedIds, suppliedIds, budget) {
  const rows = new Map();
  for (const turn of history.slice(-2).reverse()) {
    if (vagueReferenceCycle != null && (turn.memoryCycle ?? 1) !== vagueReferenceCycle) continue;
    if (turn.cardVersion !== undefined && turn.cardVersion !== corpus.packVersion) continue;
    const results = turn.toolResults ?? [];
    for (const receipt of (budget === undefined ? results : results.slice(-16)).toReversed()) {
      if (!foldedIds.has(receipt.id) || receipt.name !== 'agent_tavern_read_setting') continue;
      const value = JSON.parse(receipt.content);
      if (value.source !== 'author-setting' || value.isError || value.projectionBounded) continue;
      for (const item of value.items ?? [value]) {
        const { id, title, text } = item;
        if (!text || suppliedIds.has(id)) continue;
        const previous = rows.get(id);
        if (previous && (budget !== undefined || !previous.partial || previous.text.length >= text.length)) continue;
        if (!matchesStaticRead(corpus, item)) continue;
        const partial = value.bounded || item.bounded || item.truncated;
        if (budget === undefined) {
          rows.set(id, partial ? { id, title, text, partial: true } : { id, title, text });
          continue;
        }
        const row = partial || text.length > budget
          ? { id, title, text: Array.from(text.slice(0, 1600)).slice(0, 800).join(''), partial: true } : { id, title, text };
        const length = JSON.stringify(row).length + 1;
        if (length > budget) continue;
        budget -= length;
        rows.set(id, row);
      }
    }
  }
  return [...rows.values()];
}

// The balanced tool log has already checked each receipt against this reader.
// Validate recent and older reads alike. The caller distinguishes a page
// already on the wire from a prior read that would have to be restored.
// A supplied original still counts when checking for ambiguous older reads.
export function* previousSettingReads({ corpus, history }, reads) {
  for (const { turn, receipt, distance } of reads.toReversed()) {
    const at = history.length - distance;
    if (turn !== history[at] || turn.bookReferences?.version !== corpus.packVersion || receipt.isError) continue;
    const value = JSON.parse(receipt.content);
    if (value.source !== 'author-setting' || value.isError || value.projectionBounded || value.bounded) continue;
    for (const item of value.items ?? [value]) {
      const { id, title, text } = item;
      if (!text || item.bounded || item.truncated || !matchesStaticRead(corpus, item)) continue;
      yield { at, row: { id, title, text } };
    }
  }
}

export const recentReadMessage = rows => ({ role: 'system', content: '近期查阅的设定原文，仅供核对，不代表已触发：\n' + JSON.stringify(rows) });

// Price the actual message, including JSON quoted inside JSON, only after
// dialogue, memory, directory, tool declarations and output are fixed.
function fitRecentReads(rows, context, optionalRoom) {
  const frame = recentReadMessage(rows);
  if (!context.contextKnown) return { message: frame, rows };
  const spare = context.contextWindow - context.inputTokens - Math.max(context.outputTokens, 1);
  // inputTokens already covers both arrays; the outer packet also has keys and separators.
  const price = row => estimateWorldBookTokens(JSON.stringify({ messages: [row], tools: [] }));
  // A previously expanded search already has an address in the log. It may
  // use spare room, never a second pointer or a cut-off source.
  const required = price(frame);
  if (optionalRoom !== undefined && required > Math.min(spare, optionalRoom)) return;
  if (required <= spare) return { message: frame, rows };

  // Prefer whole sources. A long source must not crowd out a shorter one or
  // present a leading snippet as all that was known about the current scene.
  const chosen = new Map();
  let room = spare - price(recentReadMessage([]));
  const take = row => {
    const escaped = JSON.stringify(JSON.stringify(row)).slice(1, -1);
    const need = estimateWorldBookTokens((chosen.size ? ',' : '') + escaped);
    if (need > room) return;
    room -= need;
    chosen.set(row.id, row);
  };
  for (const row of rows) if (!row.partial) take(row);
  for (const row of rows) if (row.partial) take(row);
  const fullOrExcerpt = chosen.size;
  for (const { id, title } of rows) {
    if (chosen.has(id)) continue;
    const pointer = { id, partial: true, read_tool: 'agent_tavern_read_setting' };
    take({ ...pointer, title });
    if (!chosen.has(id)) take(pointer);
  }
  if (fullOrExcerpt < rows.length) {
    context.diagnostics ??= [];
    context.diagnostics.push({ code: 'RECENT_SETTING_READS_REDUCED', references: chosen.size - fullOrExcerpt,
      omittedCount: rows.length - chosen.size });
  }
  if (!chosen.size) return;
  const selected = rows.map(row => chosen.get(row.id)).filter(Boolean);
  return { message: recentReadMessage(selected), rows: selected };
}

function settingLookup(corpus, scope) {
  const key = JSON.stringify(scope);
  let cached = corpus.indices.get(key);
  if (cached) {
    corpus.indices.delete(key); corpus.indices.set(key, cached);
    return cached;
  }
  const index = createMemoryAnchorIndex({ scope, sources: corpus.lore.map((row, order) => ({
    sourceId: row.id, ref: { ...scope, sourceId: row.id, revision: 0 }, active: true,
    audience: 'public-narrative', kind: 'historical-state', speaker: '系统', order,
    text: [row.title, ...(corpus.autonomous && categoryPath(row) ? [categoryPath(row)] : []), ...(row.agentHint ? [row.agentHint] : []), ...row.keywords, ...secondaryKeys(corpus.originals.get(row.id)),
      ...(row.properNames ?? []), ...(row.aliases ?? []), row.text].join('\n'), provenance: { kind: 'author-setting', entryId: row.id },
  })) });
  const queries = new Map();
  cached = { lookup(query) {
    let matches = queries.get(query);
    if (matches) { queries.delete(query); queries.set(query, matches); return matches; }
    // The plan needs scores and IDs, not cloned source bodies or provenance.
    matches = index.lookupScores({ query, limit: null, maxCandidates: null })
      .sort((a, b) => b.score - a.score || corpus.order.get(a.sourceId) - corpus.order.get(b.sourceId));
    queries.set(query, matches);
    if (queries.size > MAX_LOOKUP_QUERIES) queries.delete(queries.keys().next().value);
    return matches;
  } };
  corpus.indices.set(key, cached);
  if (corpus.indices.size > MAX_SCOPE_INDICES) corpus.indices.delete(corpus.indices.keys().next().value);
  return cached;
}

function countDelivery(context) {
  const delivery = context.delivered;
  delivery.total = delivery.fresh + delivery.retainedStaticLore + delivery.dynamicReplay + delivery.recentReads + delivery.toolReads;
  context.worldbookTokens = delivery.total;
  if (context.inputTokens != null) context.nonSettingTokens = context.inputTokens - delivery.total;
}

// A consumed pointer still addresses the original, but no longer carries its prose.
export function dropSettingRead(context, content) {
  if (!context?.delivered) return;
  const value = JSON.parse(content);
  for (const item of value.items ?? value.byRequest ?? [value]) {
    if (item.text) context.delivered.toolReads -= estimateWorldBookTokens(item.text);
  }
  countDelivery(context);
}

// A guide describes when to read. It must never be required to advance a
// directory cursor or receive even a one-character source. Keep the original
// receipt intact: read_tool_result addresses its original JSON.
export function omitSettingHint(row) {
  if (!row.agentHint) return row;
  const { agentHint, ...rest } = row;
  return { ...rest, agentHintOmitted: true };
}

export function compactDirectoryItem(page) {
  const key = page.items ? 'items' : 'relatedCatalog';
  const [first] = page[key];
  return first?.agentHint && page[key].length === 1 ? { ...page, [key]: [omitSettingHint(first)] } : page;
}

// Direct and legacy tool calls have no subsequent whole-frame allocator.
export function fitSettingDirectory(page, count, total, offset, execution, context) {
  const window = execution?.contextWindow ?? context.contextWindow;
  if (window == null) return page(count);
  const previous = execution?.messages ? estimateWorldBookTokens(JSON.stringify(execution.messages)) +
    estimateWorldBookTokens(JSON.stringify(execution.tools ?? [])) : context.inputTokens ?? context.used;
  const available = window - previous - (execution?.outputTokens ?? context.outputTokens ?? 0);
  const fits = result => estimateWorldBookTokens(JSON.stringify({ role: 'tool',
    tool_call_id: execution?.toolCallId ?? '', content: JSON.stringify(result) })) <= available;
  const full = page(count);
  if (fits(full)) return full;
  if (count) {
    let low = 0, high = count - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (fits(page(middle))) low = middle;
      else high = middle - 1;
    }
    if (low) return page(low);
    const first = compactDirectoryItem(page(1));
    if (fits(first)) return first;
  }
  throw failure('SETTING_CONTEXT_EXCEEDED', '当前剩余模型上下文无法容纳设定查询回执，请缩小查询或更换更大窗口模型',
    { contextWindow: window, availableTokens: available, total, offset });
}

/** Reuse scoped BM25 and author metadata while the exact visible corpus is unchanged. */
export function createSettingInjectionPlan({ pack, session, characterFilterContext, input, authorEntries, contextWindow, reservedTokens = 0, staticLoreHistory, loreContext } = {}) {
  const policy = settingInjectionPolicy(pack.settingInjection) ?? (pack.stCompatibility ? { sceneSelection: false } : {});
  if (contextWindow != null && (!Number.isSafeInteger(contextWindow) || contextWindow < 1))
    throw failure('SETTING_CONTEXT_INVALID', '模型上下文窗口须为正整数');
  const { corpus, scope, version } = loreContext ?? writerLoreContext({ pack, session, characterFilterContext, recentTurns: 0 });
  if (!pack.stCompatibility && !corpus.autonomous && pack.settingInjection === undefined) return null;
  const { lore, byId, rules, ruleIds, autonomous } = corpus;
  const { lookup } = settingLookup(corpus, scope);
  const current = new Map(lookup(input).map(row => [row.sourceId, row.score]));
  const previous = session.turns.at(-1);
  // Author triggers below still scan the original. Only a writer-side hint
  // should be based on the same answer the writer is allowed to see here.
  const bound = autonomous && loreContext?.nativeExchange?.pairs.get(previous);
  // A zero-turn history can still carry the previous turn as current facts.
  const project = !bound && previous && !pack.stCompatibility && writerTurnProjection(pack, session, { authorOnly: true });
  const reply = project ? project(previous).text : previous?.text;
  const pair = autonomous && previous && (bound ?? nativeHistoryReply(reply));
  const sceneText = pair ? pair.reply.slice(-1200) : reply ?? session.opening;
  const masked = pair ? narrativeSearchText(pair.reply) : reply;
  const evidenceText = pair ? separateHistoryWords(masked, pair.cuts) : reply;
  // An ineligible reply is not a fresh opening. Keep current state evidence
  // independent of it, and leave the author's original scan below intact.
  const sceneCycle = loreContext?.vagueReferenceCycle ?? previous?.memoryCycle ?? 1;
  const sceneReply = previous && !pack.stCompatibility && !sameEdition(previous, session, corpus, sceneCycle)
    ? '' : pair ? separateHistoryWords(masked, pair.cuts, 1200) : sceneText;
  const sceneQuery = [sceneReply,
    ...Object.values(session.state).filter(value => typeof value === 'string' && value.trim())].filter(Boolean).join('\n');
  const scene = new Map(sceneQuery ? lookup(sceneQuery).map(row => [row.sourceId, row.score]) : []);
  const matches = autonomous ? nativeMatches(corpus, input, sceneQuery, current, scene) : [];
  const rank = new Map(matches.map((row, i) => [row.id, i]));
  const relevance = (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || (current.get(b.id) ?? 0) - (current.get(a.id) ?? 0) ||
    (scene.get(b.id) ?? 0) - (scene.get(a.id) ?? 0) || corpus.order.get(a.id) - corpus.order.get(b.id);
  const rawRows = pack.stCompatibility ? corpus.originals : new Map();
  const rawHistory = [{ role: 'assistant', content: session.turns.at(-1)?.text ?? session.opening }, { role: 'user', content: input }];
  // 复用可见语料的静态选择器输入，不能缓存逐楼变化的作者触发结果。
  function selectAuthorEntries() {
    const book = pack.stCompatibility?.worldbook;
    corpus.selectorEntries ??= book ? book.entries.filter(row => byId.has(row.id)) : lore.map((row, index) => ({ ...row,
      content: row.text, comment: row.title, keys: row.keywords, position: 'at_depth', depth: 0,
      insertion_order: row.order ?? row.priority ?? 100, index }));
    return selectStWorldbook({ ...book, entries: corpus.selectorEntries }, rawHistory,
      { characterFilterContext: loreContext?.characterFilterContext ?? characterFilterContext, characterFilters: usesStCharacterFilters(pack) });
  }
  const author = authorEntries?.filter(row => byId.has(row.id)) ?? selectAuthorEntries();
  const candidates = new Map(author.map(row => [row.id, row]));
  const authorIds = new Set(candidates.keys());
  // For ST only the original executor can admit an entry, even if a secondary keyword ranks first.
  const supplements = autonomous ? matches.filter(hit => !authorIds.has(hit.id) && !byId.get(hit.id).constant)
    .slice(0, 11).map(row => [row.id, row.score]) : current.size ? current : scene;
  if (!pack.stCompatibility) for (const [id, score] of supplements) {
    const row = byId.get(id);
    if (score <= 0 || candidates.has(id) || row.constant || advanced(row)) continue;
    candidates.set(id, { id, index: corpus.order.get(id), content: row.text, order: row.order ?? row.priority ?? 100,
      placement: 'at_depth', depth: 0, role: 'system', constant: false, source: 'supplement',
      trace: { source: 'supplement', entryId: row.id, reason: 'scene-relevance' } });
  }
  const entryBody = row => ({ id: row.id, title: byId.get(row.id).title, text: row.content });
  const bodyCosts = new Map();
  const entryCosts = row => {
    let costs = bodyCosts.get(row.id);
    if (costs) return costs;
    costs = corpus.bodyCosts.get(row.id);
    if (!costs || costs.text !== row.content) {
      costs = { text: row.content, body: estimateWorldBookTokens(row.content), entry: cost(entryBody(row)) };
      if (row.content === byId.get(row.id).text) corpus.bodyCosts.set(row.id, costs);
    }
    bodyCosts.set(row.id, costs);
    return costs;
  };
  const allEntries = priorityOrder([...candidates.values()]).sort((a, b) => Number(b.order ?? 100) - Number(a.order ?? 100) || relevance(a, b));
  const protectedIds = new Set(allEntries.filter(row => (!autonomous || authorIds.has(row.id)) && protectedEntry(row, rawRows.get(row.id) ?? byId.get(row.id), byId.get(row.id), pack.stateSchema, corpus.reasons.get(row.id)))
    .map(row => row.id));
  const cooldownTurns = policy.staticLoreCooldownTurns ?? 10;
  const recentReceipts = new Map();
  const history = loreContext?.receiptTurns ?? staticLoreHistory ?? [];
  let remaining = cooldownTurns;
  for (let i = history.length - 1; i >= 0 && remaining; i--) {
    const turn = history[i];
    if (turn.settled !== true) continue;
    remaining--;
    for (const receipt of turn.staticLoreInjection ?? []) {
      if (!recentReceipts.has(receipt.id)) recentReceipts.set(receipt.id, receipt);
    }
  }
  // An in-window origin is still readable after the cooldown timer expires.
  // Once evicted, only the N-turn ledger above can justify a tail copy.
  if (cooldownTurns && (corpus.groupIsCategory || loreContext?.anchorSupplements) && !pack.workshopSemantics?.enabled && loreContext) {
    for (const turn of loreContext.history) for (const row of turn.staticLoreInjection ?? []) {
      if (loreContext.anchorSupplements && !row.version?.endsWith(':supplement')) continue;
      if (!recentReceipts.has(row.id) && portableStaticLore(corpus, row)) recentReceipts.set(row.id, row);
    }
  }
  const reusable = row => {
    const original = corpus.originals.get(row.id) ?? byId.get(row.id);
    return !row.constant && (row.role ?? 'system') === 'system' && staticWorldbookEntry(original) && !liveWorldbookEntry(original, corpus);
  };
  const staticVersion = row => version(row.id, true) + ':' + (row.source ?? 'author-rule');
  const coolingIds = new Set(allEntries.filter(row => {
    const receipt = recentReceipts.get(row.id);
    return receipt && reusable(row) && receipt.version === staticVersion(row) &&
      receipt.text === row.content && receipt.title === byId.get(row.id).title;
  }).map(row => row.id));

  const originalBodyTokens = allEntries.reduce((sum, row) => sum + entryCosts(row).body, 0);
  const directoryBaseTokens = cost({ entryCount: lore.length });
  const physicalTokenLimit = contextWindow == null ? null : Math.max(0, contextWindow - reservedTokens - directoryBaseTokens);
  const layered = policy.sceneSelection !== false && physicalTokenLimit !== null && originalBodyTokens > physicalTokenLimit;
  const fullIds = new Set([...protectedIds].filter(id => !coolingIds.has(id)));
  let retainedTokens = allEntries.filter(row => protectedIds.has(row.id) || coolingIds.has(row.id))
    .reduce((sum, row) => sum + entryCosts(row).body, 0);
  if (layered) {
    const ordinary = allEntries.filter(row => !protectedIds.has(row.id) && !coolingIds.has(row.id)).sort(relevance);
    const deferredExtraPerEntry = 96;
    const toolReadHeadroom = Math.min(24576, Math.floor(physicalTokenLimit * 0.25));
    const overflowBudget = Math.max(0, physicalTokenLimit - ordinary.length * deferredExtraPerEntry - toolReadHeadroom);
    for (const row of ordinary) {
      const tokens = entryCosts(row).entry;
      if (retainedTokens + tokens > overflowBudget) continue;
      fullIds.add(row.id); retainedTokens += tokens;
    }
  } else for (const row of allEntries) if (!coolingIds.has(row.id)) fullIds.add(row.id);
  const readingCandidates = new Set();
  if (autonomous && policy.sceneSelection !== false) {
    let budget = 1800, slots = 3;
    const supplied = allEntries.filter(row => !authorIds.has(row.id)).sort(relevance);
    const paths = new Map(), ambiguousTitles = new Set();
    for (const entry of lore) {
      const { title } = entry, path = categoryPath(entry);
      if (paths.has(title) && paths.get(title) !== path) ambiguousTitles.add(title);
      paths.set(title, path);
    }
    const uniquePath = matches.filter(hit => hit.explicitPath).length === 1;
    const continuation = /她|他|它|此人|那位/u.test(input) && !matches.some(hit => hit.named) &&
      matches.filter(hit => hit.mentioned).length === 1;
    for (const row of supplied) {
      const hit = matches[rank.get(row.id)];
      const ambiguous = !hit.pathHit && ambiguousTitles.has(byId.get(row.id).title);
      const tokens = entryCosts(row).entry;
      const strong = hit.named || hit.distinctive || (hit.explicitPath && uniquePath) || (hit.mentioned && continuation);
      if (slots && !ambiguous && strong && tokens <= budget &&
          (fullIds.has(row.id) || coolingIds.has(row.id))) {
        slots--; budget -= tokens;
      } else {
        // Never compete with a direct choice. Only a normal, already ranked
        // excerpt can use attention left over after all stronger choices.
        if (!strong && !ambiguous && hit.snippet && fullIds.has(row.id) && !byId.get(row.id).keywords.length)
          readingCandidates.add(row.id);
        fullIds.delete(row.id); coolingIds.delete(row.id);
      }
    }
    for (const id of readingCandidates) if (!slots || entryCosts(candidates.get(id)).entry > budget) readingCandidates.delete(id);
  }
  const staticLoreContextEntries = allEntries.filter(row => coolingIds.has(row.id)).map(entryBody);
  const entries = allEntries.filter(row => fullIds.has(row.id));
  const staticLoreInjection = entries.filter(reusable).map(row => ({ ...entryBody(row), version: staticVersion(row) }));
  const deferredIds = new Set(allEntries.filter(row => !fullIds.has(row.id) && !coolingIds.has(row.id)).map(row => row.id));
  const injected = new Set(entries.map(row => row.id));
  const rulePage = rules.map(({ id, title }) => ({ id, title, injected: injected.has(id) }));
  const context = { contextWindow: contextWindow ?? null, contextKnown: contextWindow != null,
    title: pack.title, worldbookTokens: entries.reduce((sum, row) => sum + entryCosts(row).body, 0) +
      staticLoreContextEntries.reduce((sum, row) => sum + estimateWorldBookTokens(row.text), 0),
    constantTokens: entries.filter(row => row.constant).reduce((sum, row) => sum + entryCosts(row).entry, 0),
    injectedEntryCount: entries.length, authorEntryCount: author.length,
    used: entries.reduce((sum, row) => sum + entryCosts(row).entry, 0) + staticLoreContextEntries.reduce((sum, row) => sum + cost(row), 0),
    authorRuleTokens: entries.filter(row => authorIds.has(row.id)).reduce((sum, row) => sum + entryCosts(row).entry, 0),
    supplementTokens: entries.filter(row => !authorIds.has(row.id)).reduce((sum, row) => sum + entryCosts(row).entry, 0),
    toolReadTokens: 0, toolDirectoryTokens: 0,
    injectionLayers: { layered, candidateEntryCount: allEntries.length, protectedEntryCount: protectedIds.size,
      fullEntryCount: entries.length, coolingEntryCount: coolingIds.size, cooldownTurns,
      deferredEntryCount: deferredIds.size, physicalTokenLimit,
      originalBodyTokens,
      injectedBodyTokens: entries.reduce((sum, row) => sum + entryCosts(row).body, 0),
      historyBodyTokens: staticLoreContextEntries.reduce((sum, row) => sum + estimateWorldBookTokens(row.text), 0),
      deferredBodyTokens: allEntries.filter(row => deferredIds.has(row.id)).reduce((sum, row) => sum + entryCosts(row).body, 0) },
    estimator: 'dsh-unicode-estimate', scope: 'unique-setting-bodies-and-directory', sceneSelection: policy.sceneSelection !== false };
  const snippet = (id, text) => {
    if (!corpus.snippets.has(id)) corpus.snippets.set(id, Array.from(text).slice(0, 48).join(''));
    return corpus.snippets.get(id);
  };
  const item = ({ id, title, text, keywords, agentHint }) => ({ id, title,
      ...(agentHint ? { agentHint } : {}),
      ...(coolingIds.has(id) ? { cooling: true } : {}),
      ...(deferredIds.has(id) ? { deferred: true, snippet: snippet(id, text),
        keywords: keywords.slice(0, 3) } : {}) });
  // The writer only sees deferred items. Materialize the complete ranked directory
  // only for callers explicitly reading it; trimSettingDirectory may replace it.
  let fullDirectory;
  const directory = { entryCount: lore.length,
    get items() { return fullDirectory ??= lore.toSorted(relevance).map(item); },
    set items(rows) { fullDirectory = rows; },
    required_entries: entries.filter(row => authorIds.has(row.id)).map(row => ({ id: row.id,
      title: byId.get(row.id).title, injected: true })),
    cooling_entries: staticLoreContextEntries.map(({ id, title }) => ({ id, title })),
    rule_entries: rulePage, ruleEntryCount: rules.length, ruleNextOffset: rulePage.length < rules.length ? rulePage.length : null,
    instruction: `本卡共${lore.length}条公开设定。` +
      (coolingIds.size ? `本轮${coolingIds.size}条纯静态设定进入防重复冷却，仅提示ID和标题，全文保留在历史上下文。` : '') +
      (autonomous ? '候选片段只供定位，不是本轮事实。需要精确依据时按 ID 读取。' : deferredIds.size ? `本轮命中超出当前模型真实上下文窗口，${deferredIds.size}条溢出背景设定转为deferred目录，snippet只供定位；需要其事实时按id读完整原文。动态、规则、状态、协议、at_depth和常驻正文完整供给。` : '') +
      lookupInstruction(corpus) };
  const directoryIds = new Set();
  const recordDirectory = rows => {
    const fresh = rows.filter(row => !directoryIds.has(row.id));
    const required = fresh.reduce((total, row) => total + cost(row), 0);
    context.used += required; context.toolDirectoryTokens += required;
    fresh.forEach(row => directoryIds.add(row.id));
  };
  const deferred = Array.from(deferredIds, id => byId.get(id)).sort(relevance).map(item);
  const candidatesForPrompt = autonomous ? deferred.slice(0, 8).map(row => {
    const original = byId.get(row.id);
    const hit = matches[rank.get(row.id)];
    const fragment = hit?.snippet ?? hit?.sceneSnippet ?? row.snippet;
    // A short candidate must not silently become a second full-text channel.
    return { ...row, categoryPath: categoryPath(original), snippet: fragment === original.text
      ? Array.from(fragment).slice(0, Math.floor(Array.from(fragment).length / 2)).join('') : fragment };
  }) : deferred;
  const reference = autonomous && policy.sceneSelection !== false && loreContext
    ? exchangeReference(loreContext, session, input) : undefined;
  if (reference && !injected.has(reference.id) && !coolingIds.has(reference.id) &&
      !candidatesForPrompt.some(row => row.id === reference.id)) {
    // Last to enter, first to leave under pressure. It is not a trigger or a read.
    candidatesForPrompt.push({ id: reference.id, title: reference.title, via: '近期对话线索' });
  }
  // Automatic candidates are locators. A long guide is optional even when
  // the directory itself precedes history selection and final window sizing.
  const promptDirectory = promptSettingDirectory(directory, candidatesForPrompt.map(row => {
    if (!row.agentHint) return row;
    const locator = omitSettingHint(row);
    return cost(row.agentHint) > cost(locator) ? locator : row;
  }));
  context.directoryTokens = cost(promptDirectory); context.used += context.directoryTokens;
  const trace = allEntries.map(row => ({ entryId: row.id, disposition: injected.has(row.id) ? 'injected' : coolingIds.has(row.id) ? 'static-cooldown' : 'deferred',
    tokenCost: injected.has(row.id) ? entryCosts(row).entry : 0,
    ...(coolingIds.has(row.id) ? { reason: 'static-lore-history', historyBodyTokens: estimateWorldBookTokens(row.content) } : {}),
    ...(deferredIds.has(row.id) ? { reason: autonomous && !layered ? 'narrative-attention' : 'context-window-overflow', deferredBodyTokens: entryCosts(row).body } : {}),
    source: row.source ?? 'author-rule', priority: row.order, currentScore: current.get(row.id) ?? 0, sceneScore: scene.get(row.id) ?? 0 }));
  const delivery = context.delivered = { fresh: context.injectionLayers.injectedBodyTokens,
    retainedStaticLore: context.injectionLayers.historyBodyTokens, dynamicReplay: 0, recentReads: 0, toolReads: 0, total: 0 };
  countDelivery(context);
  const readProgress = new Map();
  const searchResults = new Map();
  const filtered = ({ family = 'all', title, category } = {}) => lore.filter(row =>
    (!category || categoryPath(row) === category || categoryPath(row).startsWith(category + '/')) && (family !== 'rules' || ruleIds.has(row.id)) &&
    (title === undefined || normalize(row.title).includes(normalize(title))));
  const page = (rows, offset, limit, source, execution, extra = {}) => {
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1))
      throw failure('SETTING_INPUT', 'limit须为正安全整数');
    if (autonomous && limit === undefined) limit = 8;
    const selected = limit === undefined ? rows.slice(offset) : rows.slice(offset, offset + limit);
    const query = extra.decision?.query;
    const conversation = extra.decision?.route === 'recent-exchange' || extra.decision?.route === 'recalled-exchange';
    const terms = autonomous && query ? rankedTerms(corpus, query) : [];
    const rankTitle = autonomous && query && settingSearchRanker(query);
    const folded = execution?.settingDelivery?.folded ?? execution?.settingFolded;
    const candidates = autonomous && !extra.categoriesOnly ? selected.map(item => ({ ...item, categoryPath: categoryPath(byId.get(item.id)),
      ...(query && !conversation && { snippet: evidence(byId.get(item.id).text, query, terms) ?? snippet(item.id, byId.get(item.id).text) }),
      alreadyInjected: !folded?.(item.id) && (injected.has(item.id) || coolingIds.has(item.id)) })) : selected;
    const result = count => {
      const items = candidates.slice(0, count), nextOffset = offset + count < rows.length ? offset + count : null;
      const follow = conversation && !autonomous
        ? items.find(item => !injected.has(item.id) && !coolingIds.has(item.id))
        : autonomous && query && items.find(item => !item.alreadyInjected &&
          (conversation || rankTitle(byId.get(item.id)) < 4 || terms.length && item.snippet?.includes(query)));
      return { items, total: rows.length, offset, nextOffset, truncated: nextOffset !== null, source, ...extra,
        ...(follow && { readHint: '若细节影响本轮，请用agent_tavern_read_setting核对原文，id=' + follow.id }) };
    };
    const recordPage = delivered => {
      if (extra.categoriesOnly) {
        const tokens = cost(delivered);
        context.used += tokens;
        context.toolDirectoryTokens += tokens;
      } else recordDirectory(delivered.items);
    };
    if (execution?.settingDelivery?.onDirectory) {
      const full = result(candidates.length);
      const order = source === 'author-setting-directory' ? { reader: page, full, rows: () => rows } : undefined;
      execution.settingDelivery.onDirectory(result, recordPage, () => {
        for (const [i, item] of candidates.entries()) {
          if (item.alreadyInjected && folded?.(item.id)) candidates[i] = { ...item, alreadyInjected: false };
        }
        return result(candidates.length);
      }, autonomous && source !== 'author-setting-snippets' ? undefined : id => injected.has(id) || coolingIds.has(id), order);
      return full;
    }
    const delivered = fitSettingDirectory(result, candidates.length, rows.length, offset, execution, context);
    recordPage(delivered);
    return delivered;
  };
  function read(row, { offset = 0, end = Array.from(row.text).length, text = row.text, reissued = false } = {}) {
    const counted = injected.has(row.id) || coolingIds.has(row.id);
    if (counted && !reissued) return { id: row.id, title: row.title, source: 'author-setting', alreadyInjected: true };
    delivery.toolReads += estimateWorldBookTokens(text);
    countDelivery(context);
    // A dropped page can return to the live frame without becoming a new
    // unique source in the turn's read trace.
    if (counted) return null;
    const required = cost(body({ ...row, text }));
    context.used += required; context.toolReadTokens += required;
    let progress = readProgress.get(row.id);
    if (!progress) {
      progress = { source: 'tool-read', entryId: row.id, disposition: 'partial', tokenCost: 0, ranges: [] };
      readProgress.set(row.id, progress); trace.push(progress); context.injectedEntryCount++;
    }
    progress.tokenCost += required; progress.ranges.push({ offset, end });
    if (end === Array.from(row.text).length) { progress.disposition = 'injected'; injected.add(row.id); }
    return null;
  }

  function recordRecentRead(row, placement) {
    if (row.partial && !context.contextKnown) return;
    if (!row.partial) {
      injected.add(row.id);
      context.injectedEntryCount++;
    }
    if (row.text) delivery.recentReads += estimateWorldBookTokens(row.text);
    const tokenCost = cost(row);
    context.used += tokenCost;
    trace.push({ entryId: row.id, source: 'recent-read', tokenCost, ...placement,
      disposition: !row.text ? 'deferred' : row.partial ? 'partial' : 'injected' });
  }

  return { autonomous, entries, directory, promptDirectory, context, trace, staticLoreInjection, staticLoreContextEntries,
    ruleCandidates: rules.map(row => ({ id: row.id, title: row.title, reasons: [...corpus.reasons.get(row.id)] })),
    readableEntry: id => byId.get(id),
    fitDirectory(request) { trimSettingDirectory(request, directory); },
    measureDelivery(messages, rendered, receipts) {
      const frames = messages.filter(message => message.kind === 'worldbook-history' && !message.staticLore);
      const replays = new Set(frames.map(message => message.worldbookEntryId));
      const fresh = receipts?.filter(row => !row.withdrawn) ?? [];
      delivery.fresh = rendered.reduce((sum, entry) => sum + (replays.has(entry.id) ? 0 :
        estimateWorldBookTokens(entry.renderedContent ?? entry.content)), 0);
      const latest = fresh.reduce((sum, row) => sum + estimateWorldBookTokens(row.text), 0);
      delivery.fresh += latest;
      delivery.dynamicReplay = frames.reduce((sum, frame) => sum + estimateWorldBookTokens(frame.content), 0) - latest;
      countDelivery(context);
    },
    retainHistorical(rows) {
      // These are already visible historical facts, not additional author hits.
      if (!rows.length) return;
      context.injectionLayers.historyOnlyEntryCount = rows.length;
      for (const row of rows) {
        const tokens = estimateWorldBookTokens(row.text);
        delivery.retainedStaticLore += tokens;
        context.injectionLayers.historyBodyTokens += tokens;
        context.used += cost(row);
        staticLoreContextEntries.push(row);
        injected.add(row.id);
      }
      countDelivery(context);
    },
    restoreRead(item, { historical, recentMessageIndex }) {
      const row = byId.get(item.id);
      if (!row) return;
      if (historical) {
        delivery.recentReads += estimateWorldBookTokens(item.text);
        if (recentMessageIndex === undefined || item.truncated || item.bounded || !matchesStaticRead(corpus, item)) return;
        if (!injected.has(item.id) && !coolingIds.has(item.id)) {
          context.injectedEntryCount++;
          const tokenCost = cost(item);
          context.used += tokenCost;
          trace.push({ entryId: item.id, source: 'recent-read', messageIndex: recentMessageIndex, tokenCost, disposition: 'injected' });
          injected.add(item.id);
        }
        return true;
      }
      delivery.toolReads += estimateWorldBookTokens(item.text);
      if (!item.projectionBounded && !item.truncated && !item.offset && item.text === row.text) injected.add(item.id);
    },
    retainReads(rows, insert, optionalRoom) {
      const frame = fitRecentReads(rows, context, optionalRoom);
      if (!frame) return;
      insert(frame.message);
      for (const row of frame.rows) recordRecentRead(row);
      countDelivery(context);
      return frame;
    },
    retainComparison(row, messageIndex) {
      recordRecentRead(row, { reason: 'read-reference', messageIndex });
      countDelivery(context);
    },
    withdrawRecent(request, row) {
      injected.delete(row.id);
      const undo = (ledger, items) => {
        const index = items.findLastIndex(item => item.source === 'recent-read' && item.entryId === row.id);
        if (index < 0) return;
        ledger.used -= items[index].tokenCost;
        ledger.delivered.recentReads -= estimateWorldBookTokens(row.text);
        ledger.injectedEntryCount--;
        items.splice(index, 1);
        countDelivery(ledger);
      };
      undo(context, trace);
      if (request.settingContext !== context) undo(request.settingContext, request.settingInjectionTrace);
    },
    recentLiteral(item, revision) {
      const row = staticReceiptEntry(corpus, item);
      if (!row || injected.has(row.id) || coolingIds.has(row.id) || !row.text.includes(item.snippet) ||
          entryRevision(corpus, row.id).revision !== revision) return;
      return { id: row.id, title: row.title, text: row.text };
    },
    alreadyInjected(id) { return injected.has(id) || coolingIds.has(id); },
    exchangeReading: readingCandidates.size && loreContext ? (items, recent, memoryCycle) => {
      const rows = [];
      for (const item of items) {
        if (!item.deferred || !item.snippet || !readingCandidates.has(item.id)) continue;
        const row = staticReceiptEntry(corpus, item);
        if (row && portableStaticLore(corpus, row)) rows.push({ ...row, snippet: item.snippet });
      }
      if (!rows.length) return;
      const match = exchangeCandidate({ ...loreContext, memoryCycle, sceneText }, session, input, rows, recent);
      if (match && !injected.has(match.id)) return body(match);
    } : undefined,
    retainExchange(row, messageIndex) {
      const index = trace.findIndex(item => item.entryId === row.id);
      const previous = trace[index];
      const { deferredBodyTokens, ...hit } = previous;
      const tokenCost = cost(row);
      trace[index] = { ...hit, messageIndex, tokenCost, disposition: 'injected', reason: 'exchange-reference' };
      injected.add(row.id);
      function account(ledger, delta) {
        const layers = ledger.injectionLayers;
        ledger.injectedEntryCount += delta;
        ledger.used += delta * tokenCost;
        ledger.supplementTokens += delta * tokenCost;
        ledger.delivered.fresh += delta * deferredBodyTokens;
        layers.fullEntryCount += delta;
        layers.deferredEntryCount -= delta;
        layers.injectedBodyTokens += delta * deferredBodyTokens;
        layers.deferredBodyTokens -= delta * deferredBodyTokens;
        countDelivery(ledger);
      }
      account(context, 1);
      return request => {
        injected.delete(row.id);
        trace[index] = previous;
        account(context, -1);
        // A frozen retry carries a separate request, but uses fresh tools.
        if (request.settingContext !== context) {
          request.settingInjectionTrace[index] = { ...previous };
          account(request.settingContext, -1);
        }
      };
    },
    actionReference(packet, recent) {
      if (!loreContext?.visibleExchange || !context.sceneSelection || !context.contextKnown ||
          packet.sessionId !== session.sessionId || packet.branchId !== session.branchId || packet.revision !== session.revision ||
          packet.messages.find(m => m.id === 'current-input' && m.role === 'user')?.content !== input) return;
      const hint = actionReference(loreContext, session, input, current, recent, packet.worldbookTrace);
      if (hint && !candidates.has(hint.id) && portableStaticLore(corpus, byId.get(hint.id))) return hint;
    },
    read,
    search(query, limit, { offset = 0, family = 'all', title, categoryPath: category } = {}, execution) {
      const key = JSON.stringify([query, family, title, category]);
      const cached = searchResults.get(key);
      if (cached) return page(cached.rows, offset, limit, 'author-setting-directory', execution, { decision: cached.decision });
      let decision = { route: 'authored-anchor', query }, effectiveQuery = query;
      if (genericRules.test(query.trim())) {
        family = 'rules'; decision = { route: 'rules', query, basis: 'author-constant/rule-title/state-maintenance' };
        const rows = filtered({ family, title, category }).map(({ id, title, agentHint }) => ({ id, title, ...(agentHint ? { agentHint } : {}) }));
        searchResults.set(key, { rows, decision });
        return page(rows, offset, limit, 'author-setting-directory', execution, { decision });
      }
      if (vagueReference.test(query.trim())) {
        const cycle = loreContext?.vagueReferenceCycle ?? previous?.memoryCycle ?? 1;
        const recent = previous && (pack.stCompatibility || sameEdition(previous, session, corpus, cycle))
          ? [previous.input, evidenceText] : [];
        const evidence = [...recent, ...Object.values(session.state).filter(value => typeof value === 'string')].join('\n');
        const anchors = [...new Set(lore.flatMap(row => [row.title, ...row.keywords]).filter(key =>
          key.trim().length >= 2 && normalize(evidence).includes(normalize(key))))];
        decision = { route: anchors.length ? 'recent-authored-anchor' : 'needs-clarification', query,
          anchors, basis: 'last-turn-input/text-and-current-state-strings' };
        if (!anchors.length) return page([], offset, limit, 'author-setting-directory', execution, { decision });
        effectiveQuery = anchors.join('\n');
      }
      const scores = new Map(lookup(effectiveQuery).map(match => [match.sourceId, match.score]));
      const rankTitle = settingSearchRanker(effectiveQuery);
      const available = filtered({ family, title, category });
      const rows = available.map(row => ({ row, rank: rankTitle(row) }))
        .filter(({ row, rank }) => scores.has(row.id) || Number.isFinite(rank))
        .sort((a, b) => a.rank - b.rank || (scores.get(b.row.id) ?? 0) - (scores.get(a.row.id) ?? 0))
        .map(({ row: { id, title, agentHint } }) => ({ id, title, ...(agentHint ? { agentHint } : {}) }));
      if (!rows.length) {
        const term = normalize(query);
        let hint = reference?.terms.includes(term) && reference;
        // Filtering an existing book result out must not turn a known term
        // into a new alias. Consider only the requested word, not the scene.
        if (loreContext?.visibleExchange && decision.route === 'authored-anchor' && !scores.size &&
            (available.length === lore.length || !lore.some(row => Number.isFinite(rankTitle(row))))) {
          hint = exchangeReference(loreContext, session, input, term, pack);
        }
        if (hint && available.some(row => row.id === hint.id)) {
          rows.push({ id: hint.id, title: hint.title });
          decision = hint.fromDiary
            ? { route: 'recalled-exchange', query, basis: '本支原话日记里的线索，非原书字面命中。' }
            : { route: 'recent-exchange', query, basis: '同段对话的线索，非原书字面命中。' };
        }
      }
      searchResults.set(key, { rows, decision });
      return page(rows, offset, limit, 'author-setting-directory', execution, { decision });
    },
    list(offset = 0, limit, options = {}, execution) {
      if (autonomous && options.categoriesOnly) {
        const groups = childCategories(filtered(options), options.categoryPath);
        return page(groups, offset, Math.min(limit ?? 8, 32), 'author-setting-categories', execution, { categoriesOnly: true });
      }
      return page(filtered({ ...options, category: options.categoryPath }).map(({ id, title, agentHint }) => ({ id, title, ...(agentHint ? { agentHint } : {}) })), offset, limit, 'author-setting-directory', execution);
    },
    grep(query, { regex = false, caseSensitive = false, offset = 0, family = 'all', title, limit, categoryPath: category } = {}, execution) {
      const match = settingGrepMatcher(query, { regex, caseSensitive });
      const rows = [];
      for (const row of filtered({ family, title, category })) {
        const snippet = match(row.text);
        if (snippet !== undefined) rows.push({ id: row.id, title: row.title, snippet });
      }
      // Only an explicit literal lookup can offer the matching source to this
      // writer frame. A one-item page is not necessarily a unique match.
      if (!regex && !offset && rows.length === 1 && execution?.settingDelivery?.offerMatch) {
        const row = staticReceiptEntry(corpus, rows[0]);
        if (row && !injected.has(row.id) && !coolingIds.has(row.id) &&
            (corpus.originals.get(row.id)?.content ?? row.text) === row.text)
          execution.settingDelivery.offerMatch(row, () => {
            read(row);
            if (context.sceneSelection) return entryRevision(corpus, row.id).revision;
          });
      }
      return page(rows, offset, limit, 'author-setting-snippets', execution);
    },
  };
}

/** Only the exploratory directory may shrink; author bodies and tool results stay intact. */
export function trimSettingDirectory(request, directory, capacity) {
  const context = request.settingContext;
  if (!context?.contextKnown) return;
  const tools = Array.isArray(request.tools) ? request.tools : Object.entries(request.tools ?? {}).map(([name, tool]) => ({
    type: 'function', function: { name, description: tool.description, parameters: tool.parameters },
  }));
  const toolTokens = estimateWorldBookTokens(JSON.stringify(tools));
  const measure = capacity ? () => capacity.inputTokens(request.messages)
    : () => estimateWorldBookTokens(JSON.stringify(request.messages)) + toolTokens;
  let inputTokens = measure();
  const outputTokens = capacity?.outputTokens ?? request.generation?.maxOutputTokens ?? 0;
  const window = capacity?.contextWindow ?? context.contextWindow;
  if (inputTokens + outputTokens > window) {
    for (const message of request.messages) {
      if (message.nativeWriterTail !== 'directory') continue;
      const value = JSON.parse(message.content);
      const count = () => value.directory.groups?.reduce((sum, row) => sum + row.items.length, 0) ??
        value.directory.items.length + (value.directory.rule_entries?.length ?? 0);
      const originalCount = count();
      const originalCost = cost(value.directory);
      const originalBytes = Buffer.byteLength(message.content);
      while (count() && inputTokens + outputTokens > window) {
        if (value.directory.groups) {
          const group = value.directory.groups.at(-1); group.items.pop();
          if (!group.items.length) value.directory.groups.pop();
        } else if (value.directory.items.length) value.directory.items.pop();
        else {
          value.directory.rule_entries.pop();
          value.directory.ruleNextOffset = value.directory.rule_entries.length;
        }
        message.content = JSON.stringify(value);
        inputTokens = measure();
      }
      const retainedCount = count();
      if (retainedCount !== originalCount) {
        if (directory && value.directory.items) Object.assign(directory, { items: value.directory.items, rule_entries: value.directory.rule_entries,
          ruleNextOffset: value.directory.ruleNextOffset });
        const saved = originalCost - cost(value.directory);
        context.used -= saved; context.directoryTokens -= saved;
        if (request.cache) {
          const savedBytes = originalBytes - Buffer.byteLength(message.content);
          if (request.messages[0] === message && request.cache.staticPrefixBytes === originalBytes)
            request.cache.staticPrefixBytes -= savedBytes;
          else request.cache.dynamicBytes -= savedBytes;
          request.cache.staticShare = request.cache.staticPrefixBytes / (request.cache.staticPrefixBytes + request.cache.dynamicBytes);
        }
        context.diagnostics ??= [];
        context.diagnostics.push({ code: 'SETTING_DIRECTORY_REDUCED', previousCount: originalCount,
          retainedCount, omittedCount: originalCount - retainedCount });
      }
      if (inputTokens + outputTokens <= window) break;
    }
  }
  Object.assign(context, { inputTokens, outputTokens, nonSettingTokens: inputTokens - context.worldbookTokens });
}

/** Check the final complete request, including successful tool results. */
export function assertSettingContext(request, capacity) {
  trimSettingDirectory(request, undefined, capacity);
  const context = request.settingContext;
  if (!context?.contextKnown) return;
  const { inputTokens, outputTokens } = context;
  const window = capacity?.contextWindow ?? context.contextWindow;
  if (inputTokens + outputTokens <= window) return;
  const message = context.worldbookTokens > window
    ? `这张卡世界书 ${context.worldbookTokens} token，超过当前模型 ${window} token 上下文`
    : `这张卡世界书 ${context.worldbookTokens} token；完整输入 ${inputTokens} token 加输出预留 ${outputTokens} token，超过当前模型 ${window} token 上下文`;
  throw failure('SETTING_CONTEXT_EXCEEDED', `${context.title}：${message}（本地估算）。请减少 recentTurns 或更换更大上下文模型；世界书条目未裁剪。`,
    { ...context });
}

import { hybridRank } from './hybrid-retrieval.mjs';
import { normalizeHotPush } from './engine-preset.mjs';
import { estimateHistoryTokens } from './history-compaction.mjs';
import { liveWorldbookEntry, staticWorldbookEntry } from './prompt-material.mjs';

// Reference: flizzywine / dsh-tavern contributors, worldbook-recall.js
// (AGPL-3.0). Reuse AT's public directory and injected-message IDs; no new selector.
export const LARGE_DIRECTORY_INSTRUCTION = '公开目录较大：分类下的items仅列原标题、关键词与ID。陌生名称或规则有目录线索但正文未展开时，先搜索定位或按候选ID阅读；不要只看标题续写细节，查阅不激活作者条件。';

export const SUBCONSCIOUS_MEMORY_BAN = '以下为眼下自然浮上心头的风物印象与设定底色，只融入细节、神态与语气中，绝不生硬科普、不背诵设定说明书，也不激活未触发的作者条件。';
const RECALL_BYTES = 1800;
const envelope = lines => `<subconscious_memory>\n${SUBCONSCIOUS_MEMORY_BAN}\n${lines.join('\n')}\n</subconscious_memory>`;
const candidateEnvelope = cards => JSON.stringify({ settingCandidates: cards,
  instruction: '候选仅供判断是否需要agent_tavern_read_setting读取全文，短摘不是完整规则。' });

/** 构造单行 <= 60 Tokens 的 [当下锚点]（场景 / 口吻 / 痕迹），贴近生成前锚定，不污染静态前缀。 */
export function buildPresentMomentAnchor({ scene = '', voice = '', traces = [] } = {}) {
  const parts = [];
  const cleanScene = String(scene ?? '').replace(/\s+/gu, ' ').trim();
  const cleanVoice = String(voice ?? '').replace(/\s+/gu, ' ').trim();
  const cleanTraces = (Array.isArray(traces) ? traces : [])
    .map(t => (typeof t === 'string' ? t : t?.text ?? '').replace(/\s+/gu, ' ').trim())
    .filter(Boolean)
    .slice(0, 2);
  if (cleanScene) parts.push(`场景：${Array.from(cleanScene).slice(0, 24).join('')}`);
  if (cleanVoice) parts.push(`口吻：${Array.from(cleanVoice).slice(0, 20).join('')}`);
  if (cleanTraces.length) parts.push(`痕迹：${Array.from(cleanTraces.join('；')).slice(0, 28).join('')}`);
  if (!parts.length) return '';
  let line = `[当下锚点] ${parts.join('｜')}`;
  while (estimateHistoryTokens(line) > 60 && Array.from(line).length > 16) {
    line = Array.from(line).slice(0, -4).join('') + '…';
  }
  return line;
}

/** 将热推设定包进自然的 <subconscious_memory> 信封（硬限 <= 1800 UTF-8 字节）。 */
export function formatSubconsciousMemoryEnvelope(items = [], { maxBytes = RECALL_BYTES, onIncluded } = {}) {
  if (!Array.isArray(items) || !items.length) return '';
  const lines = [];
  for (const row of items) {
    const title = String(row.title ?? row.id ?? '').replace(/\s+/gu, ' ').trim();
    const rawText = String(row.text ?? '').replace(/\s+/gu, ' ').trim();
    if (!rawText) continue;
    const prefix = title ? `- 【${title}】` : '- ';
    let candidateLine = prefix + rawText;
    const trial = () => envelope([...lines, candidateLine]);
    if (Buffer.byteLength(trial(), 'utf8') <= maxBytes) {
      lines.push(candidateLine);
      onIncluded?.(row.id, [...rawText].length, candidateLine);
      continue;
    }
    // 按字符边界干净截断至 maxBytes 以内
    const chars = Array.from(rawText);
    let low = 0, high = chars.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      candidateLine = prefix + chars.slice(0, mid).join('') + (mid < chars.length ? '…' : '');
      if (Buffer.byteLength(trial(), 'utf8') <= maxBytes) low = mid;
      else high = mid - 1;
    }
    if (low >= 8) {
      lines.push(prefix + chars.slice(0, low).join('') + (low < chars.length ? '…' : ''));
      onIncluded?.(row.id, low, lines.at(-1));
    }
    break;
  }
  if (!lines.length) return '';
  return envelope(lines);
}

/** Match only author-supplied title/keywords/aliases, never bodies or invented categories. */
export function settingCandidateHint(directory, input, injectedIds) {
  const deferred = directory.groups.flatMap(group => group.items).filter(row => !injectedIds.has(row.id));
  if (deferred.length < 15) return '';
  const query = input.toLocaleLowerCase(), ids = [];
  const mentions = key => {
    key = key.toLocaleLowerCase();
    let offset = query.indexOf(key);
    while (offset >= 0) {
      const before = query[offset - 1] ?? '', after = query[offset + key.length] ?? '';
      if (!(/^[a-z\d_]/u.test(key) && /[a-z\d_]/u.test(before)) &&
        !(/[a-z\d_]$/u.test(key) && /[a-z\d_]/u.test(after))) return true;
      offset = query.indexOf(key, offset + 1);
    }
    return false;
  };
  for (const row of deferred) {
    const title = row.title.replace(/^(?:【[^】]+】|\[[^\]]+\])\s*/u, '');
    const keys = [title, ...(row.keywords ?? []), ...(row.aliases ?? [])].filter(key => Array.from(key.trim()).length >= 2);
    if (!keys.some(mentions)) continue;
    const candidate = JSON.stringify({ settingCandidates: [...ids, row.id] });
    if (Buffer.byteLength(candidate, 'utf8') <= 300) ids.push(row.id);
  }
  return ids.length ? JSON.stringify({ settingCandidates: ids }) : '';
}

function exactMention(input, key) {
  if ([...key.trim()].length < 2) return false;
  const query = input.toLocaleLowerCase(), term = key.toLocaleLowerCase();
  let offset = query.indexOf(term);
  while (offset >= 0) {
    const before = query[offset - 1] ?? '', after = query[offset + term.length] ?? '';
    if (!(/^[a-z\d_]/u.test(term) && /[a-z\d_]/u.test(before)) &&
      !(/[a-z\d_]$/u.test(term) && /[a-z\d_]/u.test(after))) return true;
    offset = query.indexOf(term, offset + 1);
  }
  return false;
}

function hotPushTitleKeys(title) {
  if (typeof title !== 'string') return [];
  const raw = title.trim();
  if (!raw) return [];
  const keys = new Set([raw]);
  const stripped = raw
    .replace(/^(?:【[^】]+】|\[[^\]]+\]|[A-Za-z0-9_-]{1,8}\s*[·.\-：:]\s*)+/gu, '')
    .replace(/\s*[（(][^（）()]{1,30}[）)]\s*$/gu, '')
    .replace(/(?:的详细设定|及其子区域设定|及其伴生空洞|的设定|设定)$/u, '')
    .trim();
  if ([...stripped].length >= 2) keys.add(stripped);
  for (const match of raw.matchAll(/【([^【】]{2,16})】/gu)) {
    if (match.index > 0) {
      const inner = match[1].trim();
      if ([...inner].length >= 2) keys.add(inner);
    }
  }
  return [...keys];
}

const excerpt = (text, limit) => [...text.replace(/<[^>]*>/gu, '').replace(/\s+/gu, ' ').trim()].slice(0, limit).join('');

/**
 * 0ms 1跳实体扩散（衰减系数 0.6，严禁 >= 2 跳递归）：
 * 仅由本轮直接命中的种子条目（精确标题/专名/别名命中或热推命中）沿 linkedEntities 扩散 1 跳。
 */
export function diffuseOneHopLinkedEntities(lore = [], seedScores = new Map(), { decay = 0.6, byId = new Map(lore.map(row => [row.id, row])) } = {}) {
  const diffused = new Map();
  for (const [seedId, score] of seedScores.entries()) {
    const seed = byId.get(seedId);
    if (!seed || !Array.isArray(seed.linkedEntities) || !seed.linkedEntities.length) continue;
    const propagated = Number((score * decay).toFixed(4));
    if (propagated <= 0) continue;
    for (const targetId of seed.linkedEntities) {
      if (seedScores.has(targetId) || !byId.has(targetId)) continue;
      const prev = diffused.get(targetId) ?? 0;
      if (propagated > prev) diffused.set(targetId, propagated);
    }
  }
  return diffused;
}

const recallCorpora = new WeakMap();
function recallCorpus(directory, lore, corpus) {
  if (corpus && recallCorpora.has(corpus)) return recallCorpora.get(corpus);
  const publicIds = new Set(directory.groups.flatMap(group => group.items).map(row => row.id));
  const byId = new Map(), names = new Map();
  for (const row of lore) {
    if (row.constant || !publicIds.has(row.id)) continue;
    const original = corpus?.originals.get(row.id) ?? row;
    // An untriggered template is not a plain-text excerpt, and must never be evaluated by retrieval.
    if (!staticWorldbookEntry(original) || liveWorldbookEntry(original, corpus) || /\{\{/u.test(row.text)) continue;
    byId.set(row.id, row);
    names.set(row.id, [...hotPushTitleKeys(row.title), ...(row.properNames ?? []), ...(row.aliases ?? [])]);
  }
  const result = { byId, names };
  if (corpus) recallCorpora.set(corpus, result);
  return result;
}

/** Supplemental retrieval never runs the author activation selector. */
export function buildSettingRecall({ directory, lore, input, hintCount = 0, injectedIds, session, loreContext, hotPush, embeddingProvider, semanticRetriever, predictedLoreIds = [], signal, assertCurrent, cooldownTurns = 10 }) {
  const config = normalizeHotPush(hotPush);
  if (!config.enabled && !embeddingProvider && !semanticRetriever && !predictedLoreIds.length) {
    const hint = loreContext?.corpus.autonomous ? '' : settingCandidateHint(directory, input, injectedIds);
    return { messages: hint ? [{ role: 'system', content: hint }] : [], trace: { mode: 'lexical', items: [] }, hotPushIds: [] };
  }
  const { byId, names } = recallCorpus(directory, lore, loreContext?.corpus);
  const cooling = new Map();
  if (loreContext && cooldownTurns) for (const turn of loreContext.history.slice(-cooldownTurns)) {
    for (const item of turn.settingRecallTrace?.items ?? []) {
      if (!item.historyTurnId && item.version && byId.has(item.entryId) && item.version === loreContext.version(item.entryId))
        cooling.set(item.entryId, { ...item, historyTurnId: turn.id });
    }
  }
  const frames = new Map(), remaining = { lines: RECALL_BYTES, cards: RECALL_BYTES };
  const record = (item, material) => {
    const { entryId: id, source, chars } = item;
    const previous = cooling.get(id);
    const retained = previous?.source === source && previous.chars === chars;
    const turnId = retained ? previous.historyTurnId : undefined;
    const frame = frames.get(turnId) ?? { lines: [], cards: [] };
    // Replaying at a different turn repeats the complete wrapper, including its instruction.
    const hot = source === 'hot-push', kind = hot ? 'lines' : 'cards', serialize = hot ? envelope : candidateEnvelope;
    const rows = frame[kind];
    const bytes = Buffer.byteLength(serialize([...rows, material])) - (rows.length ? Buffer.byteLength(serialize(rows)) : 0);
    if (bytes > remaining[kind]) return false;
    remaining[kind] -= bytes;
    rows.push(material);
    frames.set(turnId, frame);
    if (hot && !retained) hotPushIds.push(id);
    items.push({ ...item, ...(loreContext ? { version: loreContext.version(id) } : {}), ...(retained ? { historyTurnId: turnId } : {}) });
    return true;
  };
  const pushed = [], hotPushIds = [], items = [];
  const seedScores = new Map();
  let available = config.maxChars;
  for (const [id, keys] of names) {
    if (!keys.some(key => exactMention(input, key))) continue;
    seedScores.set(id, 1.0);
    if (loreContext?.corpus.autonomous || !config.enabled || injectedIds.has(id) || pushed.length >= config.maxEntries || available <= 0) continue;
    const row = byId.get(id);
    const text = excerpt(row.text, available);
    if (!text) continue;
    pushed.push({ id, title: row.title, text }); available -= [...text].length;
  }
  const supplied = new Set(injectedIds);
  formatSubconsciousMemoryEnvelope(pushed, { onIncluded(id, chars, line) {
    if (record({ entryId: id, source: 'hot-push', reason: 'exact-title-or-proper-name', chars }, line)) supplied.add(id);
  } });
  const eligible = id => byId.has(id) && !supplied.has(id);
  const diffusedScores = diffuseOneHopLinkedEntities(lore, seedScores, { byId });
  const diffusedIds = [...diffusedScores.entries()]
    .filter(([id]) => eligible(id))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);

  const lexicalIds = loreContext?.corpus.autonomous ? [] : loreContext?.lookup(input).map(row => row.sourceId).filter(eligible);
  const documents = !loreContext || embeddingProvider || semanticRetriever
    ? [...byId.values()].filter(row => eligible(row.id)).map(row => ({ id: row.id,
      text: [row.title, ...(row.keywords ?? []), ...(row.aliases ?? []), row.text].join('\n') })) : [];
  const ranked = hybridRank({ query: input, documents, lexicalIds, embeddingProvider, semanticRetriever,
    scope: { sessionId: session.sessionId, branchId: session.branchId }, signal, assertCurrent });
  const finish = ranking => {
    const admitted = new Set();
    const ids = [...new Set([
      ...predictedLoreIds.filter(eligible),
      ...diffusedIds,
      ...ranking.ids,
    ])];
    for (const id of ids) {
      if (admitted.size >= 5 || hintCount + admitted.size >= 8) break;
      const row = byId.get(id), card = { id, title: row.title, excerpt: excerpt(row.text, 70) };
      const source = predictedLoreIds.includes(id)
        ? 'director-prediction'
        : diffusedScores.has(id)
          ? '1-hop-diffusion'
          : 'candidate';
      if (record({
        entryId: id,
        source,
        mode: ranking.mode,
        ...(diffusedScores.has(id) ? { hop: 1, weight: diffusedScores.get(id) } : {}),
      }, card)) admitted.add(id);
    }
    // Persist evidence of delivered cards, not the entire ranked corpus on every saved turn.
    const trace = { ...ranking, items };
    for (const key of ['ids', 'lexicalIds', 'semanticIds']) if (trace[key]) trace[key] = trace[key].filter(id => admitted.has(id));
    const messages = [], replay = [];
    for (const [turnId, frame] of frames) {
      const rows = [];
      if (frame.lines.length) rows.push({ role: 'system', content: envelope(frame.lines) });
      if (frame.cards.length) rows.push({ role: 'system', content: candidateEnvelope(frame.cards) });
      if (turnId) replay.push({ turnId, messages: rows });
      else messages.push(...rows);
    }
    return { messages, replay, trace, hotPushIds };
  };
  return ranked instanceof Promise ? ranked.then(finish) : finish(ranked);
}

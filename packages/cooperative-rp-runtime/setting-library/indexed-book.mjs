// 每个编译后（含引擎措辞投影后）的条目数组独立持有索引。这里不缓存任何运行态或查询结果。
const books = new WeakMap();

function append(map, key, item) {
  let rows = map.get(key);
  if (!rows) map.set(key, rows = []);
  rows.push(item);
}

// 关键词允许单字、符号和任意子串。只走输入中存在的前缀，避免同前缀的万条编号互相召回。
class PhraseIndex {
  root = new Map();

  add(phrase, entry) {
    if (!phrase) return;
    let node = this.root;
    for (let i = 0; i < phrase.length; i++) {
      const unit = phrase[i];
      if (!node.has(unit)) node.set(unit, new Map());
      node = node.get(unit);
    }
    append(node, null, entry);
  }

  matches(text) {
    const result = new Set();
    const emitted = new Set();
    for (let start = 0; start < text.length; start++) {
      let node = this.root;
      for (let i = start; i < text.length; i++) {
        node = node.get(text[i]);
        if (!node) break;
        if (node.has(null) && !emitted.has(node)) {
          emitted.add(node);
          for (const e of node.get(null)) result.add(e);
        }
      }
    }
    return result;
  }
}

export const GENERIC_STOP_TERMS = new Set(['当航', '航行', '探索', '打听', '传闻', '遭遇', '具体', '对象', '涉及', '时候', '相关', '玩家', '人物', '世界', '发生', '当前', '情况', '进行']);

export function titleTerms(entry) {
  const lower = String(entry.title ?? '').toLowerCase();
  const cleanTitle = lower.replace(/^[^·：:]+[·：:]/, '').trim();
  const terms = new Set();
  for (const w of (cleanTitle || lower).split(/[\s,，、。；;：:?!？！（）()【】\[\]「」“”"'\-_/·]+/)) {
    if (w.length < 2) continue;
    if (w.length <= 4) {
      if (!GENERIC_STOP_TERMS.has(w)) terms.add(w);
    } else {
      for (let i = 0; i < w.length - 1; i++) {
        const bg = w.slice(i, i + 2);
        if (!GENERIC_STOP_TERMS.has(bg)) terms.add(bg);
      }
    }
  }
  return { cleanTitle, terms };
}

export function byId(a, b) { return a.id.localeCompare(b.id); }
export function byRank(a, b) { return b.priority - a.priority || byId(a, b); }

export function bookFor(library) {
  const entries = library.index.allEntries;
  const existing = books.get(entries);
  if (existing) return existing;
  const sorted = [...entries].sort(byId);
  const order = new Map(entries.map((e, i) => [e, i]));
  const listOrder = (a, b) => b.priority - a.priority || (order.get(a) ?? entries.length) - (order.get(b) ?? entries.length);
  const keywords = new PhraseIndex(), relevance = new PhraseIndex(), hiddenTitles = new PhraseIndex();
  const locations = new Map(), actors = new Map(), phases = new Map(), clueLocations = new Map();
  const buckets = new Map(), gated = [], constants = [];
  for (const e of entries) {
    if (e.mode === 'constant') constants.push(e);
    else {
      // 一个维度提供候选，调用者再对所有维度取交集。
      const t = e.triggers;
      if (t.keywords.length) for (const kw of t.keywords) keywords.add(kw.toLowerCase(), e);
      else if (t.locations.length) for (const k of t.locations) append(locations, k, e);
      else if (t.actors.length) for (const k of t.actors) append(actors, k, e);
      else for (const k of t.phases) append(phases, k, e);
    }
    if (e.observableClue) for (const k of e.triggers.locations) append(clueLocations, k, e);
    if (e.mode === 'smart' || e.observableClue) {
      const { cleanTitle, terms } = titleTerms(e);
      if (cleanTitle.length >= 2) terms.add(cleanTitle);
      for (const tag of e.tags) {
        const t = tag.toLowerCase();
        if (t.length >= 2 && !GENERIC_STOP_TERMS.has(t)) terms.add(t);
      }
      for (const term of terms) relevance.add(term, e);
    }
    if (e.initialVisibility.scope === 'world_only' && e.title.trim().length >= 4) hiddenTitles.add(e.title.trim(), e);
    if (e.exclusiveGroup || e.requiresDeliveredSign) {
      gated.push(e);
      continue;
    }
    // 桶内初始读权、角色路由、条目族和非个人门控相同，故可用一条代表全桶判定。
    const key = JSON.stringify([e.family, e.initialVisibility, e.targetRoles, e.excludeRoles,
      e.phase, e.requires, e.blocks, e.timeWindow, e.requiresLedger, e.requiresClocks]);
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, bucket = {
      entries: [], categories: new Map(), tags: new Map(),
      gate: e.phase || e.requires.length || e.blocks.length || e.timeWindow || e.requiresLedger || e.requiresClocks
        ? { ...e, once: false, cooldownTurns: 0, cooldownMinutes: 0 } : null,
    });
    bucket.entries.push(e);
    const category = e.tags[0] ?? e.family;
    bucket.categories.set(category, (bucket.categories.get(category) ?? 0) + 1);
  }
  const bucketOf = new Map();
  for (const bucket of buckets.values()) {
    if (bucket.gate) bucket.sourceOrder = [...bucket.entries];
    bucket.list = [...bucket.entries].sort(listOrder);
    bucket.entries.sort(byId);
    for (const e of bucket.list) {
      bucketOf.set(e, bucket);
      for (const tag of e.tags) append(bucket.tags, tag, e);
    }
  }
  const book = {
    sorted, order, listOrder, buckets: [...buckets.values()], bucketOf, gated, constants,
    relevance, hiddenTitles, clueLocations,
    triggerCandidates(state, text) {
      const hits = keywords.matches(String(text ?? '').toLowerCase());
      for (const e of locations.get(state.locationId) ?? []) hits.add(e);
      for (const e of phases.get(state.phase) ?? []) hits.add(e);
      for (const id of state.present) for (const e of actors.get(id) ?? []) hits.add(e);
      return hits;
    },
  };
  books.set(entries, book);
  return book;
}

export function acquiredEntries(library, state, viewer) {
  const known = viewer.role === 'actor' ? state.acquiredKnowledge?.actors?.[viewer.actorId]
    : ['narrator', 'player', 'host'].includes(viewer.role) ? state.acquiredKnowledge?.player : null;
  return Object.keys(known ?? {}).filter(id => known[id]).map(id => library.index.entriesById.get(id)).filter(Boolean);
}

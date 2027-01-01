import { lookupArchiveAnchors, prepareArchiveAnchor, singleAnchorTerm, anchorTermScore,
  createHanWordReader, lexicalTerms, queryWeight, lexicalText, matchesPhrase, attributiveFragments } from './anchor-index.mjs';
import { fieldTermScore, rankCjkFields, tokenizeCjkNgrams } from './cjk-bm25.mjs';
import { fuseMemoryRanks } from './embeddings.mjs';
import { memoryV2Error, memoryV2ScopeKey } from './scope.mjs';

// Persistent postings use archive IDs. Each query projects just the requested
// terms onto its own positions: window and subject DF must never include hidden rows.
function invertedField() {
  const postings = new Map();
  return {
    posting: term => postings.get(term),
    add(id, tokens, words) {
      const terms = [];
      for (const term of tokens.concat(words)) {
        if (!postings.has(term)) postings.set(term, new Map());
        const list = postings.get(term), count = list.get(id) ?? 0;
        if (!count) terms.push(term);
        list.set(id, count + 1);
      }
      return { length: tokens.length, terms };
    },
    remove(id, { terms }) {
      for (const term of terms) {
        const list = postings.get(term);
        list.delete(id);
        if (!list.size) postings.delete(term);
      }
    },
    view(positions) {
      const selected = new Map();
      return { get(term) {
        const list = postings.get(term);
        if (!list) return;
        if (!selected.has(term)) {
          const matches = new Map();
          for (const [id, tf] of list) {
            const index = positions.get(id);
            if (index !== undefined) matches.set(index, tf);
          }
          selected.set(term, matches);
        }
        return selected.get(term);
      } };
    },
  };
}

// The append-only view never moves a row. Store alternating position / TF numbers
// rather than a hash table and a second removal list for every document.
class Posting {
  pairs = [];
  get size() { return this.pairs.length / 2; }
  add(position) {
    const data = this.pairs;
    if (data[data.length - 2] === position) data[data.length - 1]++;
    else data.push(position, 1);
  }
  get(position) {
    let lo = 0, hi = this.size;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.pairs[mid * 2] < position) lo = mid + 1;
      else hi = mid;
    }
    if (this.pairs[lo * 2] === position) return this.pairs[lo * 2 + 1];
  }
  *keys() {
    for (let i = 0; i < this.pairs.length; i += 2) yield this.pairs[i];
  }
  *[Symbol.iterator]() {
    for (let i = 0; i < this.pairs.length; i += 2) yield [this.pairs[i], this.pairs[i + 1]];
  }
}

function appendField(corpus) {
  const postings = new Map();
  return {
    posting: term => postings.get(term),
    add(position, tokens, words) {
      for (const source of [tokens, words]) for (const term of source) {
        let list = postings.get(term);
        if (!list) postings.set(term, list = new Posting());
        list.add(position);
      }
      return { length: tokens.length };
    },
    view(positions) {
      if (positions === corpus.positions) return postings;
      // Subject-specific rescoring uses positions and DF within the subset.
      return { get(term) {
        const list = postings.get(term);
        if (!list) return;
        const matches = new Map();
        for (const [pos, tf] of list) {
          const index = positions.get(corpus.docs[pos].id);
          if (index !== undefined) matches.set(index, tf);
        }
        return matches;
      } };
    },
  };
}

// Exact top 24 for dense, repeated single-term searches. Documents with the same
// TF and field lengths tie for every corpus size, but IDF and averages change on
// each append. Keep positions, never old scores, results or authorization data.
function denseRanking(corpus, query, keys, lists, index) {
  const { docs, candidates, lengths } = corpus;
  const { buckets } = index;
  if (buckets.size > 64) return;
  for (; index.next < docs.length; index.next++) {
    const doc = docs[index.next];
    const tf = lists.map(list => list?.get(index.next) ?? 0);
    if (!tf.some(Boolean)) continue;
    const key = [...tf, doc.length, tf[keys.length] && doc.cjk.text.length,
      tf[2 * keys.length] && doc.cjk.title.length].join(':');
    if (!buckets.has(key)) buckets.set(key, { tf, doc, positions:[] });
    if (buckets.size > 64) return; // Heterogeneous scores: use the general ranker.
    buckets.get(key).positions.push(index.next);
  }
  const count = docs.length;
  const idf = lists.map(list => list && Math.log(1 + (count - list.size + 0.5) / (list.size + 0.5)));
  const groups = [...buckets.values()];
  for (const g of groups) {
    const { tf, doc } = g;
    g.anchor = g.bm = 0;
    let i = 0;
    for (const key of keys) {
      if (tf[i]) g.anchor += queryWeight(key, query) * anchorTermScore(tf[i], doc.length, corpus.anchorLength / count, idf[i]);
      i++;
    }
    for (const field of ['text', 'title']) for (const key of keys) {
      if (tf[i]) g.bm += fieldTermScore(tf[i], doc.cjk[field].length, lengths[field].totalLength / count,
        idf[i], (field === 'title' ? 2 : 1) * queryWeight(key, query));
      i++;
    }
  }
  // Ties run newest-first for anchors and oldest-first for field BM25.
  function head(field, reverse) {
    return groups.filter(g => g[field] > 0).flatMap(g =>
      (reverse ? g.positions.slice(-24) : g.positions.slice(0, 24)).map(pos => ({ pos, score:g[field], bm:g.bm })))
      .sort((x, y) => y.score - x.score || (reverse ? y.pos - x.pos : x.pos - y.pos)).slice(0, 24);
  }
  const lexical = head('anchor', true), ranks = new Map(head('bm', false).map(({ pos }, i) => [pos, i]));
  // Only an anchor hit can enter the fused top 24 from beyond BM25's first
  // page. Its contribution still uses the exact rank, including omitted ties.
  for (const { pos, bm } of lexical) {
    if (!bm || ranks.has(pos)) continue;
    let rank = 0;
    for (const group of groups) {
      if (group.bm > bm) rank += group.positions.length;
      if (group.bm !== bm) continue;
      let lo = 0, hi = group.positions.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (group.positions[mid] < pos) lo = mid + 1; else hi = mid;
      }
      rank += lo;
    }
    ranks.set(pos, rank);
  }
  const selected = fuseMemoryRanks(lexical.map(item => item.pos), [...ranks.keys()], ranks);
  return { rows:selected.map(pos => candidates[pos]), lookup:{ queryTerms:[lexicalText(keys[0])], truncated:true } };
}

/** One owner, one scope and one visibility policy. Never retain or return a previous result row. */
export function createArchiveRanker({ scope, recall, bm25, writerOnly = false }) {
  memoryV2ScopeKey(scope);
  const cache = new Map(), excerpts = new Map(), anchors = invertedField();
  let appended = 0;
  const readWords = createHanWordReader();
  const cjk = writerOnly ? {} : { text: invertedField(), title: invertedField() };
  const fields = Object.keys(cjk);
  const counts = { queries: 0, indexed: 0, replaced: 0, removed: 0, cjkText: 0, cjkTitle: 0, lexicon: 0 };

  function document(row, automatic, index) {
    const { id, title, text } = row;
    // A summary does not say everything its source message says. Keep both
    // postings lazy; automatic and explicit reads can alternate in one turn.
    const excerpt = automatic && !row.pinned && row.origin !== 'player' && id.startsWith('excerpt:');
    const originalText = excerpt ? row.quote ?? text : row.originalText;
    const documents = excerpt ? excerpts : cache;
    const previous = index ? undefined : documents.get(id);
    const key = index ? index.docs.length : previous?.key ?? (excerpt ? { id } : id);
    if (previous && previous.title === title && previous.text === text && previous.originalText === originalText) return previous;
    const body = `${title}\n${text}${originalText === text ? '' : '\n' + originalText}`;
    const { tokens, lower, speaker, edges } = prepareArchiveAnchor(title, body);
    const terms = recall?.indexTerms(body);
    if (terms) counts.lexicon++;
    if (previous) {
      anchors.remove(key, previous.anchor);
      counts.replaced++;
    }
    const titleWords = readWords(title), textWords = readWords(text);
    const anchor = (index?.anchors ?? anchors).add(key, tokens, titleWords.concat(textWords, originalText === text ? [] : readWords(originalText ?? '')));
    const doc = { id, key: index ? id : key, title, text, originalText, lower, speaker, edges, terms, anchor, length: anchor.length, cjk: {} };
    for (const field of fields) {
      if (previous && previous[field] === row[field]) doc.cjk[field] = previous.cjk[field];
      else {
        if (previous) cjk[field].remove(key, previous.cjk[field]);
        doc.cjk[field] = (index?.cjk ?? cjk)[field].add(key, tokenizeCjkNgrams(row[field]), field === 'text' ? textWords : titleWords);
        if (field === 'text') counts.cjkText++; else counts.cjkTitle++;
      }
    }
    if (!index) documents.set(id, doc);
    counts.indexed++;
    return doc;
  }

  function prune(allRows) {
    const active = new Set(allRows.map(row => row.id));
    for (const documents of [cache, excerpts]) for (const [id, doc] of documents) if (!active.has(id)) {
      anchors.remove(doc.key, doc.anchor);
      for (const field of fields) cjk[field].remove(doc.key, doc.cjk[field]);
      documents.delete(id);
      counts.removed++;
    }
  }

  function rank(candidates, query, limit = 24, ctx, allRows, { automatic = false } = {}) {
    if (allRows) prune(allRows);
    const positions = new Map(), visibleTerms = new Set();
    const docs = candidates.map((row, index) => {
      if (typeof row.id !== 'string' || !row.id.trim() || positions.has(row.id) || typeof row.title !== 'string' || !row.title.trim() ||
        !Number.isSafeInteger(row.revision) || row.revision < 0)
        throw memoryV2Error('MEMORY_V2_SOURCE', '档案候选须有唯一来源 ID、标题及准确修订');
      positions.set(row.id, index);
      const doc = document(row, automatic);
      if (recall) for (const term of doc.terms) visibleTerms.add(term);
      return doc;
    });
    return score({ candidates, docs, positions, visibleTerms, automatic }, query, limit, ctx);
  }

  // Dedicated append-only view. Its owner drops the whole view on non-append writes or access changes.
  function appendView() {
    const dense = new Map();
    const corpus = { candidates: [], docs: [], positions: new Map(), visibleTerms: new Set(), anchorLength:0, hasAliases:false,
      projection: { rows: [], edges: [], speakers: new Map(), length: 0 },
      lengths: Object.fromEntries(fields.map(field => [field, { lengths: [], totalLength: 0 }])) };
    const anchors = corpus.anchors = appendField(corpus);
    const cjk = corpus.cjk = Object.fromEntries(fields.map(field => [field, appendField(corpus)]));
    return {
      append(rows) {
        for (const row of rows) {
          if (corpus.positions.has(row.id)) throw memoryV2Error('MEMORY_V2_SOURCE', '追加索引不能替换已有来源');
          const doc = document(row, false, corpus);
          corpus.anchorLength += doc.length;
          corpus.hasAliases ||= doc.edges.length > 0;
          corpus.positions.set(row.id, corpus.docs.length);
          corpus.docs.push(doc);
          appended++;
          corpus.candidates.push(row);
          if (recall) for (const term of doc.terms) corpus.visibleTerms.add(term);
          for (const field of fields) {
            corpus.lengths[field].lengths.push(doc.cjk[field].length);
            corpus.lengths[field].totalLength += doc.cjk[field].length;
          }
        }
      },
      rank(query, limit, ctx) {
        if (limit === 24 && !writerOnly && !recall && !corpus.hasAliases && !Object.keys(bm25 ?? {}).length &&
            typeof query === 'string') {
          // Only cache the lexical plan of a dense query in this authorized view.
          // Recompute scores and visibility on every lookup, including after append.
          const known = dense.get(query);
          const keys = known?.keys ?? singleAnchorTerm(query), term = keys?.[0];
          const list = term && anchors.posting(term);
          if (list?.size >= 256 && query.length <= 128) {
            if (!known) {
              const tokens = [...lexicalTerms(query, tokenizeCjkNgrams(query))];
              if (tokens.length !== keys.length || tokens.some((key, i) => key !== keys[i])) return score(corpus, query, limit, ctx);
              if (dense.size >= 4) dense.delete(dense.keys().next().value);
              dense.set(query, { keys, next:0, buckets:new Map() });
            }
            const lists = [anchors, cjk.text, cjk.title].flatMap(field => keys.map(field.posting));
            const result = denseRanking(corpus, query, keys, lists, dense.get(query));
            if (result) { counts.queries++; return result; }
          }
        }
        return score(corpus, query, limit, ctx);
      },
    };
  }

  // Only an automatically proposed diary needs a stronger reason than one
  // ubiquitous word boundary. Document frequency is local to this projection.
  function incidentalDiaries({ candidates, docs }, query, lookup, postings, subject) {
    const fragments = attributiveFragments(query);
    for (const term of fragments) if ((postings.get(term)?.size ?? 0) <= docs.length / 2) fragments.delete(term);
    if (!fragments.size) return;

    const ids = new Set(), confirmed = new Set();
    for (const term of lookup.queryTerms) {
      const weak = fragments.has(term), whole = weak && postings.get('+' + term);
      for (const index of postings.get(term)?.keys() ?? []) {
        const row = candidates[index];
        if (!weak || ids.has(row.id)) confirmed.add(row.id);
        else if (row.kind === 'story_diary' && row.id === `turn:${row.sourceId}` && !row.pinned && row.origin !== 'player' &&
            !subject?.has(row.id) && !whole?.has(index) && !docs[index].speaker.includes(term)) ids.add(row.id);
      }
    }
    for (const id of confirmed) ids.delete(id);
    for (const group of lookup.groups) if (group.indivisible)
      for (const item of group.items) ids.delete(item.sourceId);
    return { ids, fragments };
  }

  function score(corpus, query, limit, ctx) {
    const { candidates, docs, positions, visibleTerms, projection, lengths, automatic } = corpus;
    const anchorField = corpus.anchors ?? anchors;
    const fieldsIndex = corpus.cjk ?? cjk;
    counts.queries++;
    const prepared = recall?.prepareIndexed(query, ctx?.recentMessages, visibleTerms);
    const options = { query: prepared?.query ?? query, limit, maxCandidates: limit === null ? null : Math.max(24, limit) };
    // Automatic excerpts use opaque posting keys. Resolve just the postings
    // touched by this query, without copying the entire position map again.
    function postingPositions(rows, ids) {
      if (!automatic || !excerpts.size) return ids;
      return { get(key) {
        const index = ids.get(typeof key === 'string' ? key : key.id);
        if (index !== undefined && rows[index].key === key) return index;
      } };
    }
    const selected = postingPositions(docs, positions);
    const postings = anchorField.view(selected);
    const lookup = lookupArchiveAnchors(docs, postings, options, projection);
    const { queryTerms } = lookup;
    let { truncated } = lookup;
    let anchorIds = lookup.items.map(item => item.sourceId), subject;
    if (prepared?.subjectTerms.length) {
      const subset = docs.filter(doc => prepared.subjectTerms.some(term => doc.terms.has(term)));
      subject = new Map(subset.map((doc, index) => [doc.id, index]));
      const preferred = lookupArchiveAnchors(subset, anchorField.view(postingPositions(subset, subject)), options);
      anchorIds = [...new Set([...preferred.items.map(item => item.sourceId), ...anchorIds])];
      truncated ||= preferred.truncated || limit !== null && anchorIds.length > limit;
      if (limit !== null) anchorIds = anchorIds.slice(0, limit);
    }
    const incidental = automatic ? incidentalDiaries(corpus, options.query, lookup, postings, subject) : undefined;
    const currentRow = id => candidates[positions.get(id)];
    // Field BM25 also matches trigrams and terms outside the anchor vocabulary.
    // Reuse its actual query postings rather than discarding independent hits.
    let bm25Ids = writerOnly ? [] : rankCjkFields(docs.length, options.query, bm25, (field, terms) => {
      const view = fieldsIndex[field].view(selected);
      if (incidental?.ids.size) for (const term of terms) if (!incidental.fragments.has(term))
        for (const index of view.get(term)?.keys() ?? []) incidental.ids.delete(docs[index].id);
      return {
        contains: (i, phrase) => matchesPhrase(docs[i][field].normalize('NFKC').toLowerCase(), phrase),
        ...(lengths?.[field] ?? { lengths: docs.map(doc => doc.cjk[field].length) }), postings: view,
      };
    }).map(({ index }) => docs[index].id);
    if (incidental?.ids.size) {
      anchorIds = anchorIds.filter(id => !incidental.ids.has(id));
      bm25Ids = bm25Ids.filter(id => !incidental.ids.has(id));
    }
    if (writerOnly) {
      const rows = anchorIds.map(currentRow).sort((a, b) => Number(b.pinned) - Number(a.pinned));
      return { rows, lookup: { queryTerms, truncated } };
    }
    let ids = fuseMemoryRanks(anchorIds, bm25Ids);
    if (subject) ids = [...ids.filter(id => subject.has(id)), ...ids.filter(id => !subject.has(id))];
    // RRF caps its own result at 24; the remaining CJK then anchor order is observable.
    if (limit === null) ids = [...new Set([...ids, ...bm25Ids, ...anchorIds])];
    else {
      truncated ||= new Set([...anchorIds, ...bm25Ids]).size > limit;
      ids = ids.slice(0, limit);
    }
    return { rows: ids.map(currentRow), lookup: { queryTerms, truncated } };
  }

  return Object.freeze({ rank, appendView, stats: () => ({ ...counts, cached: cache.size + excerpts.size + appended }) });
}

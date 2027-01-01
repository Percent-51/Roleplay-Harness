import { normalizeEmbedding } from '../memory-service/v2/embeddings.mjs';

// RRF organization reference: NextTavern contributors, memory-retrieval.ts
// (GPL-3.0-only). Ranking primitives are reused from this project's memory service.
export function retrievalTerms(text) {
  const terms = [];
  for (const match of text.toLocaleLowerCase().matchAll(/[\p{Script=Han}]+|[\p{L}\p{N}_]+/gu)) {
    const word = match[0];
    if (/\p{Script=Han}/u.test(word)) {
      const chars = [...word];
      if (chars.length === 1) terms.push(word);
      else for (let i = 0; i < chars.length - 1; i++) terms.push(chars[i] + chars[i + 1]);
    } else terms.push(word);
  }
  return terms;
}

export function bm25Rank(query, documents) {
  const terms = [...new Set(retrievalTerms(query))];
  if (!terms.length || !documents.length) return [];
  const indexed = documents.map(row => {
    const tokens = retrievalTerms(row.text), frequencies = new Map();
    for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    return { id: row.id, length: tokens.length, frequencies };
  });
  const average = indexed.reduce((sum, row) => sum + row.length, 0) / indexed.length || 1;
  const frequency = new Map(terms.map(term => [term, indexed.filter(row => row.frequencies.has(term)).length]));
  return indexed.map(row => ({ id: row.id, score: terms.reduce((score, term) => {
    const tf = row.frequencies.get(term) ?? 0, df = frequency.get(term);
    return score + (tf ? Math.log(1 + (indexed.length - df + 0.5) / (df + 0.5)) *
      tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * row.length / average)) : 0);
  }, 0) })).filter(row => row.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export function hybridRank({ query, documents, lexicalIds, embeddingProvider, semanticRetriever, scope, signal, assertCurrent = () => {} }) {
  const lexical = lexicalIds ?? bm25Rank(query, documents).map(row => row.id);
  if (!embeddingProvider && !semanticRetriever || !query.trim() || !documents.length) return { ids: lexical, mode: 'lexical' };
  return (async () => {
    let semantic;
    try {
      if (semanticRetriever) {
        const retrieve = typeof semanticRetriever === 'function' ? semanticRetriever : semanticRetriever.retrieve.bind(semanticRetriever);
        const hits = await retrieve({ query, documents, scope, signal });
        if (!Array.isArray(hits) || hits.some(row => typeof row?.id !== 'string' || !Number.isFinite(row.score)))
          throw new Error('SEMANTIC_RESPONSE_INVALID: 语义检索需返回id/score数组');
        const allowed = new Set(documents.map(row => row.id));
        semantic = [...new Set(hits.filter(row => allowed.has(row.id) && row.score > 0)
          .sort((a, b) => b.score - a.score).map(row => row.id))];
      } else {
        const texts = [query, ...documents.map(row => row.text)], vectors = [];
        for (let start = 0; start < texts.length; start += 24) {
          signal?.throwIfAborted(); assertCurrent();
          const batch = texts.slice(start, start + 24), response = await embeddingProvider.embed(batch, { signal });
          if (!Array.isArray(response) || response.length !== batch.length) throw new Error('EMBEDDING_RESPONSE_INVALID: 向量数量不匹配');
          vectors.push(...response.map(normalizeEmbedding));
        }
        if (vectors.some(vector => vector.length !== vectors[0].length)) throw new Error('EMBEDDING_RESPONSE_INVALID: 向量维度不一致');
        // The memory service's rank helper caps at 24; history pagination needs all
        // eligible matches, so only its normalization is reused here.
        semantic = documents.map((row, i) => ({ id: row.id,
          score: vectors[i + 1].reduce((sum, value, index) => sum + value * vectors[0][index], 0) }))
          .filter(row => row.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).map(row => row.id);
      }
    } catch (error) {
      signal?.throwIfAborted(); assertCurrent();
      return { ids: lexical, mode: 'lexical', fallbackReason: error.message, ...(error.code ? { fallbackCode: error.code } : {}) };
    }
    signal?.throwIfAborted(); assertCurrent();
    const scores = new Map();
    for (const ids of [lexical, semantic]) ids.forEach((id, index) => scores.set(id, (scores.get(id) ?? 0) + 1 / (60 + index + 1)));
    const ids = [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a));
    return { ids, mode: 'hybrid', lexicalIds: lexical, semanticIds: semantic };
  })();
}

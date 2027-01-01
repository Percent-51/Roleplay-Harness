import { memoryV2Error } from './scope.mjs';

export function normalizeEmbedding(vector) {
  if (!Array.isArray(vector) || !vector.length || vector.some(value => typeof value !== 'number' || !Number.isFinite(value)))
    throw memoryV2Error('MEMORY_EMBEDDING_RESPONSE', '向量必须为有限非空数值数组');
  const norm = Math.hypot(...vector);
  if (!Number.isFinite(norm) || norm === 0) throw memoryV2Error('MEMORY_EMBEDDING_RESPONSE', '向量范数无效');
  return vector.map(value => value / norm);
}

/** OpenAI-compatible adapter; configuration is passed by the host, credentials are never persisted. */
export function createOpenAICompatibleEmbeddings({ baseUrl, model, apiKey, fetch: request = globalThis.fetch, timeoutMs = 100 } = {}) {
  if (typeof model !== 'string' || !model.trim() || typeof request !== 'function' ||
    !Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 1000)
    throw memoryV2Error('MEMORY_EMBEDDING_CONFIG', '需要向量模型、fetch与1–1000ms期限');
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw memoryV2Error('MEMORY_EMBEDDING_CONFIG', '向量接口须为无内嵌凭据的HTTP地址');
  const endpoint = url.href.replace(/\/$/u, '') + '/embeddings';
  const identity = JSON.stringify([endpoint, model]);
  return Object.freeze({ identity,
    async embed(input, { signal } = {}) {
      if (!Array.isArray(input) || !input.length || input.length > 24 || input.some(value => typeof value !== 'string' || !value.trim()))
        throw memoryV2Error('MEMORY_EMBEDDING_INPUT', '每次向量化需要1–24段非空文本');
      signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(timeoutMs);
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
      let abort;
      const cancelled = new Promise((_, reject) => {
        abort = () => reject(combined.reason);
        combined.addEventListener('abort', abort, { once: true });
      });
      try {
        return await Promise.race([(async () => {
          const response = await request(endpoint, { method: 'POST', signal: combined,
            headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
            body: JSON.stringify({ model, input, encoding_format: 'float' }) });
          if (!response.ok) throw memoryV2Error('MEMORY_EMBEDDING_HTTP', `向量接口返回HTTP ${response.status}`);
          const body = await response.json();
          if (!Array.isArray(body.data) || body.data.length !== input.length)
            throw memoryV2Error('MEMORY_EMBEDDING_RESPONSE', '向量响应数量与输入不一致');
          const ordered = Array(input.length);
          for (const row of body.data) {
            if (!Number.isSafeInteger(row.index) || row.index < 0 || row.index >= input.length || ordered[row.index])
              throw memoryV2Error('MEMORY_EMBEDDING_RESPONSE', '向量响应索引重复或越界');
            ordered[row.index] = normalizeEmbedding(row.embedding);
          }
          if (ordered.some(vector => vector.length !== ordered[0].length))
            throw memoryV2Error('MEMORY_EMBEDDING_RESPONSE', '同批向量维度不一致');
          combined.throwIfAborted();
          return ordered;
        })(), cancelled]);
      } finally { combined.removeEventListener('abort', abort); }
    } });
}

export function rankEmbeddingMatches(queryVector, indexed) {
  const query = normalizeEmbedding(queryVector);
  return indexed.filter(row => row.vector.length === query.length).map(row => ({ id: row.id,
    score: row.vector.reduce((score, value, index) => score + value * query[index], 0) }))
    .filter(row => row.score > 0).toSorted((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 24);
}

/** Equal reciprocal-rank contributions, not a semantic-confidence or factual-sufficiency gate. */
export function fuseMemoryRanks(lexicalIds, semanticIds, semanticRanks) {
  const scores = new Map(), order = new Map();
  for (const ids of [lexicalIds, semanticIds]) ids.forEach((id, index) => {
    if (!order.has(id)) order.set(id, order.size);
    const rank = ids === semanticIds && semanticRanks ? semanticRanks.get(id) : index;
    scores.set(id, (scores.get(id) ?? 0) + 1 / (60 + rank + 1));
  });
  return [...scores.keys()].toSorted((a, b) => scores.get(b) - scores.get(a) || order.get(a) - order.get(b)).slice(0, 24);
}

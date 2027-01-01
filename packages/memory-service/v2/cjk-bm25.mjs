/**
 * 参考机制：dsh-tavern:tavern-plugin/lib/domain/bm25.js（GNU AGPL v3）。
 * 自写理由：本包需要 Unicode Han 双／三字词元、标题分域权重和可配置参数；未复制原码。
 */
import { createHanWordReader, lexicalTerms, queryWeight, literalPhrase, matchesPhrase } from './anchor-index.mjs';

const normalize = value => value.normalize('NFKC').toLowerCase();

export function tokenizeCjkNgrams(text) {
  const tokens = [];
  const normalized = normalize(text);
  for (const match of normalized.matchAll(/\p{Script=Han}+|[\p{L}\p{N}_]+/gu)) {
    // The second alternative may include Han after a Latin prefix; split that boundary too.
    for (const part of match[0].match(/\p{Script=Han}+|[^\p{Script=Han}]+/gu)) {
      if (!/^\p{Script=Han}+$/u.test(part)) { tokens.push(part); continue; }
      const chars = [...part];
      if (chars.length === 1) tokens.push(chars[0]);
      for (const size of [2, 3]) for (let at = 0; at + size <= chars.length; at++)
        tokens.push(chars.slice(at, at + size).join(''));
    }
  }
  return tokens;
}

/** Standard BM25 per field; titleWeight multiplies title's independent BM25 score. */
export function rankCjkBm25(documents, query, options) {
  const readWords = createHanWordReader();
  const ranked = rankCjkFields(documents.length, query, options, (field, terms) => {
    const postings = new Map();
    const lengths = documents.map((row, index) => {
      const tokens = tokenizeCjkNgrams(row[field] ?? '');
      for (const term of tokens.concat(readWords(row[field] ?? ''))) {
        if (!terms.has(term)) continue;
        if (!postings.has(term)) postings.set(term, new Map());
        const list = postings.get(term);
        list.set(index, (list.get(index) ?? 0) + 1);
      }
      return tokens.length;
    });
    return { lengths, postings, contains: (i, phrase) => matchesPhrase(normalize(documents[i][field] ?? ''), phrase) };
  });
  return ranked.map(({ index, score }) => ({ ...documents[index], score }));
}

export function fieldTermScore(tf, length, average, idf, weight, k1 = 1.5, b = 0.75) {
  return weight * idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * length / average));
}

/** Both fresh and incremental indexes supply lengths and posting indices in candidate order. */
export function rankCjkFields(count, query, { k1 = 1.5, b = 0.75, titleWeight = 2, limit = null } = {}, readField) {
  if (!Number.isFinite(k1) || k1 <= 0 || !Number.isFinite(b) || b < 0 || b > 1 ||
    !Number.isFinite(titleWeight) || titleWeight < 0 || limit !== null && (!Number.isSafeInteger(limit) || limit < 0))
    throw new RangeError('BM25 参数需要 k1 > 0、0 <= b <= 1、titleWeight >= 0 和非负整数 limit');
  const terms = lexicalTerms(query, tokenizeCjkNgrams(query));
  if (!count || !terms.size || limit === 0) return [];
  const scores = new Map(), phrase = literalPhrase(query);
  for (const [field, weight] of [['text', 1], ['title', titleWeight]]) {
    if (!weight) continue;
    const { lengths, postings, totalLength, contains } = readField(field, terms);
    const matches = new Map();
    const average = (totalLength ?? lengths.reduce((sum, length) => sum + length, 0)) / count;
    if (!average) continue;
    for (const term of terms) {
      const list = postings.get(term), df = list?.size;
      if (!df) continue;
      const idf = Math.log(1 + (count - df + 0.5) / (df + 0.5));
      const termWeight = weight * queryWeight(term, query);
      for (const [index, tf] of list) {
        if (phrase && !matches.has(index)) matches.set(index, contains(index, phrase));
        scores.set(index, (scores.get(index) ?? 0) + fieldTermScore(tf, lengths[index], average, idf,
          termWeight * (matches.get(index) ? 3 : 1), k1, b));
      }
    }
  }
  const ranked = Array.from(scores, ([index, score]) => ({ index, score }))
    .filter(row => row.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
  return limit === null ? ranked : ranked.slice(0, limit);
}

const similarityTokens = text => new Set(tokenizeCjkNgrams(normalize(text)
  .replace(/(?<=\p{Script=Han})[\p{P}\p{Z}\s]+(?=\p{Script=Han})/gu, '')));
export function computeTextSimilarity(a, b) {
  const left = similarityTokens(a), right = similarityTokens(b);
  if (!left.size || !right.size) return 0;
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection++;
  return intersection / (left.size + right.size - intersection);
}

/** Observable conflict cues for review, not a semantic contradiction classifier. */
export function findMemoryTextConflict(a, b) {
  const markers = text => {
    const normalized = normalize(text);
    return {
      numbers: [...new Set(normalized.match(/\d+(?:\.\d+)?/gu) ?? [])].sort().join(','),
      negative: /不|勿|禁止|避免|拒绝|讨厌|不要|不得|不能|从不|未曾|没有|\b(?:not|never|no|avoid|dislike|without)\b/iu.test(normalized),
    };
  };
  const left = markers(a), right = markers(b);
  if (left.negative !== right.negative) return 'polarity';
  if (left.numbers && right.numbers && left.numbers !== right.numbers) return 'numbers';
  return null;
}

/** No summarization: differing clauses survive a merge in full. */
export function mergeMemoryText(a, b) {
  if (a.includes(b)) return a;
  if (b.includes(a)) return b;
  return a.length >= b.length ? `${a}\n${b}` : `${b}\n${a}`;
}

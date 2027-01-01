// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from util/text-search; replaces fuzzysort with a word-start subsequence scorer.
const DIACRITIC = /[\u0300-\u036f]/gu;
const STROKED = { 'ø': 'o', 'Ø': 'O', 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D',
  'ð': 'd', 'Ð': 'D', 'ı': 'i', 'ħ': 'h', 'Ħ': 'H', 'ŧ': 't', 'Ŧ': 'T' };
const UNSPACED = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]/u;
const WORD = /[\p{L}\p{N}]/u;
const strip = text => text.normalize('NFKD').replace(DIACRITIC, '').normalize('NFKC')
  .replace(/[øØłŁđĐðÐıħĦŧŦ]/gu, char => STROKED[char]);
export const normalizeSearchText = text => strip(text).toLowerCase();
export const localizedValues = text => text === undefined ? [] : typeof text === 'string' ? [text] : Object.values(text);

function fuzzyScore(query, value) {
  const original = Array.from(strip(value)), text = original.map(char => char.toLowerCase()), term = Array.from(query);
  const joined = text.join(''), at = joined.indexOf(query);
  if (at === 0) return 4;
  if (at > 0) return 3;
  let best = 0;
  for (let start = 0; start < text.length; start++) {
    if (text[start] !== term[0]) continue;
    const wordStart = start === 0 || !WORD.test(original[start - 1]) || UNSPACED.test(original[start])
      || (/\p{Lu}/u.test(original[start]) && /\p{Ll}/u.test(original[start - 1]));
    if (!wordStart) continue;
    let cursor = start + 1, matched = 1;
    for (; matched < term.length; matched++) {
      while (cursor < text.length && text[cursor] !== term[matched]) cursor++;
      if (cursor === text.length) break;
      cursor++;
    }
    if (matched === term.length) best = Math.max(best, 2 + term.length / (cursor - start + 1));
  }
  return best;
}

/** Best-key matching for every term; long prose only permits substring hits. */
export function scoreTextMatch(query, { fuzzy = [], substring = [] } = {}) {
  const terms = query.trim().split(/\s+/u).map(normalizeSearchText).filter(Boolean);
  let score = 0;
  for (const term of terms) {
    let best = 0;
    for (const value of fuzzy) if (value) best = Math.max(best, fuzzyScore(term, value));
    for (const value of substring) if (value && normalizeSearchText(value).includes(term)) best = Math.max(best, 1);
    if (!best) return null;
    score += best;
  }
  return score;
}

/** Stateless list search; equal scores retain the caller's product order. */
export function searchText(items, query, keys = item => ({ fuzzy: [item] })) {
  return items.map((item, index) => ({ item, index, score: scoreTextMatch(query, keys(item)) }))
    .filter(row => row.score !== null).sort((a, b) => b.score - a.score || a.index - b.index).map(row => row.item);
}

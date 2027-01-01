import { memoryV2Error } from './scope.mjs';

const invalid = message => memoryV2Error('MEMORY_RECALL_LEXICON', message);
const normalize = value => value.normalize('NFKC').toLowerCase();
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const quoted = /“[^”]*”|‘[^’]*’|"[^"]*"|'[^']*'/gu;
const nonHanWord = char => /[\p{L}\p{N}_]/u.test(char ?? '') && !/\p{Script=Han}/u.test(char ?? '');

function occurrences(text, term) {
  const found = [];
  const chars = [...term], left = nonHanWord(chars[0]), right = nonHanWord(chars.at(-1));
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length)) {
    // Two UTF-16 units suffice for either adjacent code point, including non-BMP letters.
    const end = at + term.length;
    if (left && nonHanWord([...text.slice(Math.max(0, at - 2), at)].at(-1))) continue;
    if (right && nonHanWord([...text.slice(end, end + 2)][0])) continue;
    found.push(at);
  }
  return found;
}

/** Shared author contract; absent/empty declarations do not enable a new usage. */
export function workRecallLexicon(workId, declaration) {
  if (declaration === undefined) return undefined;
  if (!object(declaration) || Object.keys(declaration).some(key => !['entries', 'references'].includes(key)) || !Array.isArray(declaration.entries))
    throw invalid('memoryRecall只接受entries词组数组与可选references指代声明');
  if (declaration.references !== undefined) {
    if (!object(declaration.references) || Object.keys(declaration.references).some(key => !['person', 'object'].includes(key)))
      throw invalid('references只接受person/object指代词数组');
    for (const values of Object.values(declaration.references)) {
      if (!Array.isArray(values) || values.some(value => typeof value !== 'string' || !value.trim()) ||
        new Set(values.map(value => normalize(value.trim()))).size !== values.length)
        throw invalid('指代声明需要不同的非空字符串');
    }
  }
  const names = new Set();
  for (const row of declaration.entries) {
    if (!object(row) || Object.keys(row).some(key => !['canonical', 'aliases', 'kind'].includes(key)) ||
      typeof row.canonical !== 'string' || !row.canonical.trim() || !Array.isArray(row.aliases) ||
      !['person', 'object', 'term'].includes(row.kind ?? 'term') || row.aliases.some(alias => typeof alias !== 'string' || !alias.trim()))
      throw invalid('词组需要canonical、aliases与可选person/object/term类型');
    const terms = [row.canonical, ...row.aliases].map(value => normalize(value.trim()));
    if (new Set(terms).size !== terms.length || names.has(terms[0])) throw invalid('同一词组或规范名称不能重复');
    if (row.aliases.some(alias => /^(?:他|她|那家伙)$/u.test(alias.trim()))) throw invalid('人物指代不能声明为永久别名');
    names.add(terms[0]);
  }
  return { workId, entries: structuredClone(declaration.entries),
    ...(declaration.references === undefined ? {} : { references: structuredClone(declaration.references) }) };
}

/** Pure query resolver, scoped by the owning archive; no prompts, models, or writes. */
export function createWorkRecallResolver(workId, lexicon) {
  if (lexicon === undefined) return undefined;
  if (!object(lexicon) || Object.keys(lexicon).some(key => !['workId', 'entries', 'references'].includes(key)) || lexicon.workId !== workId)
    throw invalid('召回词表必须属于当前作品');
  const checked = workRecallLexicon(workId, { entries: lexicon.entries,
    ...(lexicon.references === undefined ? {} : { references: lexicon.references }) });
  if (!checked.entries.length) return undefined;
  const groups = checked.entries.map(row => ({ canonical: row.canonical.trim(), kind: row.kind ?? 'term',
    terms: [row.canonical, ...row.aliases].map(value => value.trim()) }));
  const hasTerms = (text, terms) => terms.some(term => occurrences(normalize(text), normalize(term)).length);
  const subjects = groups.filter(row => row.kind !== 'term');
  const ownerKey = (subject, term) => subject.kind + '\0' + normalize(term);
  const owners = new Map();
  for (const subject of subjects) for (const term of subject.terms) {
    const key = ownerKey(subject, term);
    if (!owners.has(key)) owners.set(key, new Set());
    owners.get(key).add(subject);
  }
  const lastMention = (text, kind) => {
    let normalized = normalize(text);
    const mentions = [], masked = normalized.split('');
    for (const reference of checked.references?.[kind] ?? []) {
      const term = normalize(reference.trim());
      for (const at of occurrences(normalized, term)) masked.fill(' ', at, at + term.length);
    }
    normalized = masked.join('');
    for (const subject of subjects.filter(row => row.kind === kind)) for (const term of subject.terms) {
      if (checked.references?.[kind]?.some(reference => normalize(reference.trim()) === normalize(term))) continue;
      const unique = owners.get(ownerKey(subject, term)).size === 1;
      for (const at of occurrences(normalized, normalize(term))) mentions.push({ at, end: at + term.length, subject: unique ? subject : undefined });
    }
    mentions.sort((a, b) => b.end - a.end || a.at - b.at);
    return mentions[0];
  };
  const unquoted = text => text.replace(quoted, quote => ' '.repeat(quote.length));
  const pronouns = /(?<!其|吉)(?:那家伙|她|他)(?!们|人)/gu;
  const referenceKind = query => {
    const text = normalize(unquoted(query)), matches = [];
    for (const kind of ['person', 'object']) {
      const references = checked.references?.[kind];
      if (kind === 'person' && references === undefined) {
        for (const match of text.matchAll(pronouns)) matches.push({ kind, at: match.index, end: match.index + match[0].length });
      } else for (const term of references ?? []) {
        for (const at of occurrences(text, normalize(term.trim()))) matches.push({ kind, at, end: at + normalize(term.trim()).length });
      }
    }
    matches.sort((a, b) => b.end - a.end || a.at - b.at);
    const last = matches[0];
    if (!last || matches.some(row => row.at === last.at && row.end === last.end && row.kind !== last.kind)) return undefined;
    return last.kind;
  };
  const prepare = (query, recentMessages, isEligible) => {
    if (!Array.isArray(recentMessages) || recentMessages.some(value => typeof value !== 'string'))
      throw invalid('近程召回上下文须为当前受权对话字符串数组');
    const eligible = groups.filter(isEligible);
    const added = new Set();
    for (const group of eligible) if (hasTerms(query, group.terms)) for (const term of group.terms) added.add(term);
    let subject;
    const kind = referenceKind(query);
    if (kind) {
      let mention = lastMention(query, kind);
      if (!mention) for (const message of recentMessages.slice(-6).toReversed()) {
        mention = lastMention(message, kind);
        if (mention) break;
      }
      // A newer inaccessible/ambiguous mention does not resurrect an older entity's binding.
      subject = mention?.subject && eligible.includes(mention.subject) ? mention.subject : undefined;
    }
    if (subject) for (const term of subject.terms) added.add(term);
    const expanded = added.size ? [query, ...added].join(' ') : query;
    return { query: expanded, subjectTerms: subject?.terms.filter(term => owners.get(ownerKey(subject, term)).size === 1) ?? [] };
  };
  const vocabulary = new Map(groups.flatMap(group => group.terms.map(term => [term, normalize(term)])));
  return Object.freeze({
    hasTerms,
    prepare(query, recentMessages = [], candidates = []) {
      return prepare(query, recentMessages, group => candidates.some(text => hasTerms(text, group.terms)));
    },
    indexTerms(text) {
      const normalized = normalize(text), matched = new Set();
      for (const [term, key] of vocabulary) if (occurrences(normalized, key).length) matched.add(term);
      return matched;
    },
    prepareIndexed(query, recentMessages = [], visibleTerms) {
      return prepare(query, recentMessages, group => group.terms.some(term => visibleTerms.has(term)));
    },
  });
}

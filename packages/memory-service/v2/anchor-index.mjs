import { memoryV2ScopeKey, memoryV2SourceKey, memoryV2Error } from './scope.mjs';
import { createMemorySpeechActKeys } from './speech-act-keys.mjs';

const fields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const kinds = new Set(['original-utterance', 'narrative', 'interpretation', 'observation', 'telling', 'belief', 'historical-state']);
const stop = new Set(['现在', '在哪', '哪里', '什么', '怎么', '如何', '为何', '是否', '存放', '放在', '原来', '来叫', '的那', '那件', '件物', '物品', '那把', '当时', '以前', '之后', '后来', '没有', '已经', '请问', '记得', '回忆', '原话', '原句', '逐字', 'what', 'where', 'when', 'which', 'the', 'is', 'was', 'now', 'please']);
const normalize = text => text.normalize('NFKC').toLowerCase();
const segmenter = typeof globalThis.Intl?.Segmenter === 'function' && Intl.Segmenter.supportedLocalesOf('zh-CN').length
  ? new Intl.Segmenter('zh-CN', { granularity: 'word' }) : null;
export const memoryAnchorTokenizer = segmenter ? 'han-icu-ngram-v3' : 'han-bigram-word-v2';

// A separate posting namespace keeps DF and length normalization of the grams intact.
// Cache only within one index owner, never share narrative text across scopes.
const particles = new Set([...'的了着过是有在和与或也就都还把被吗呢啊呀吧我你他她它这那谁哪什么很不没又去来到从对给让为以而但']);
const isSingleHan = text => /^\p{Script=Han}$/u.test(text);
const boundary = word => word && (!isSingleHan(word) || particles.has(word));
export function createHanWordReader() {
  const cache = new Map();
  return text => {
    const words = [];
    if (!segmenter) return words;
    for (const [run] of normalize(text).matchAll(/\p{Script=Han}+/gu)) {
      let parts = cache.get(run);
      if (!parts) {
        parts = [];
        const segments = [...segmenter.segment(run)].map(item => item.segment);
        for (const [i, segment] of segments.entries()) {
          if (particles.has(segment) || stop.has(segment)) continue;
          const next = segments[i + 1];
          // Two adjacent unknown characters can form one compound. Give the pair
          // a word posting only with an outside boundary, never inside another word.
          if (next && isSingleHan(segment) && isSingleHan(next) && !particles.has(next) &&
              (segments.length === 2 || boundary(segments[i - 1]) || boundary(segments[i + 2]))) {
            const pair = segment + next;
            if (!stop.has(pair)) parts.push('+' + pair);
          }
          // ICU also emits runs of unknown characters one at a time. Require a
          // neighbouring word or grammatical boundary before expanding a singleton.
          if (segments.length > 1 && isSingleHan(segment) && !boundary(segments[i - 1]) && !boundary(segments[i + 1])) continue;
          parts.push('+' + segment);
        }
        if (run.length <= 64) {
          if (cache.size >= 512) cache.delete(cache.keys().next().value);
          cache.set(run, parts);
        }
      }
      for (const part of parts) words.push(part);
    }
    return words;
  };
}

export function lexicalTerms(query, grams) {
  if (!segmenter) return new Set(grams);
  if (grams.length === 1 && isSingleHan(grams[0]) && !particles.has(grams[0]) &&
      normalize(query).match(/[\p{L}\p{N}]+/gu)?.join('') === grams[0]) return new Set(['+' + grams[0]]);
  const words = createHanWordReader()(query);
  const keys = new Set(grams);
  for (const word of words) if (!isSingleHan(word.slice(1))) keys.add(word);
  return keys;
}

export const lexicalText = term => term.startsWith('+') ? term.slice(1) : term;

// A complete, unbroken name is stronger evidence than a dictionary word inside it.
export function literalPhrase(query) {
  const text = normalize(query).trim();
  return segmenter && /\p{Script=Han}/u.test(text) && /^[\p{L}\p{N}]{3,}$/u.test(text) ? text : null;
}

export function matchesPhrase(text, phrase) {
  return /^\p{Script=Han}+$/u.test(phrase) ? text.includes(phrase) : containsChainName(text, phrase);
}

// Suppress grammatical fragments in questions, but never discard the grams.
export function queryWeight(term, query) {
  if (segmenter && !term.startsWith('+') && /[?？吗呢谁哪]/u.test(query) &&
      [...term].some(char => particles.has(char))) return 0.25;
  return term.startsWith('+') ? 2 : 1;
}

const genericSpeakers = new Set(['玩家', '旁白', '系统', '助手', '叙述者', '原生叙述者', 'user', 'assistant', 'system', 'narrator']);
const publicNamePlaceholders = new Set([...genericSpeakers, '现场接触过的人']);
const speechTail = /^(?:当时|以前|上次|最初|曾经|早先|先前)?(?:说过|说了|说道|说出|说的|说[：:“”"'‘’]|讲过|讲了|讲道|谈到|谈过|谈起|答应|承诺|保证|表示|提到|问过|问了|问道)/u;

function speechContent(tail, explicitSpeech) {
  const content = explicitSpeech ? tail.replace(speechTail, '') : tail.replace(/^的(?:原话|原句)/u, '');
  // Only a terminal question shell. Quoted original text remains a content anchor.
  const outside = content.replace(/“[^”]*”|‘[^’]*’|"[^"]*"|'[^']*'/gu, quote => ' '.repeat(quote.length));
  const suffix = outside.match(/(?:[，,]\s*)?(?:的)?(?:原话|原句|逐字)(?:(?:是)?什么(?:来着|呢|吗|呀|啊|的)?)?[？?。！!\s]*$/u);
  if (suffix) {
    let end = suffix.index;
    // “谈到主题时，原句是什么？”: 时 belongs to this exact temporal shell.
    if (/^[，,]/u.test(suffix[0]) && content[end - 1] === '时') end--;
    return content.slice(0, end).trim();
  }
  if (!explicitSpeech && /^(?:是)?什么(?:来着|呢|吗|呀|啊|的)?[？?。！!\s]*$/u.test(outside)) return '';
  return content;
}

function publicSpeakerKeys(scope, directory, rows, originalSpeakerKeys) {
  const result = new Map();
  if (directory === undefined) return result;
  const invalid = () => memoryV2Error('MEMORY_V2_SPEAKER_DIRECTORY', '公开人名目录须属于同snapshot准确范围及原人物ID');
  if (!directory || Object.keys(directory).sort().join(',') !== 'entries,format,scope'
    || directory.format !== 'memory-v2-speaker-directory@1' || !Array.isArray(directory.entries)) throw invalid();
  if (memoryV2ScopeKey(directory.scope) !== memoryV2ScopeKey(scope)) throw invalid();
  const reserved = originalSpeakerKeys ?? rows.map(row => row.speaker);
  if (!Array.isArray(reserved) || reserved.some(key => typeof key !== 'string' || !key.trim())) throw invalid();
  const ids = new Set(), names = new Map(), originalKeys = new Set([...reserved, ...rows.map(row => row.speaker)].map(normalize));
  const byId = new Map();
  for (const [index, row] of rows.entries()) {
    if (!byId.has(row.speaker)) byId.set(row.speaker, []);
    byId.get(row.speaker).push(index);
  }
  for (const entry of directory.entries) {
    if (!entry || Object.keys(entry).sort().join(',') !== 'displayName,speakerId'
      || ['speakerId', 'displayName'].some(key => typeof entry[key] !== 'string' || !entry[key].trim())
      || ids.has(entry.speakerId)) throw invalid();
    ids.add(entry.speakerId);
    const key = normalize(entry.displayName);
    if (!names.has(key)) names.set(key, []);
    names.get(key).push({ speakerId: entry.speakerId, displayName: entry.displayName });
  }
  for (const [name, entries] of names) {
    // Never replace an old raw speaker key, or pick one person sharing a public name.
    if (entries.length !== 1 || originalKeys.has(name) || publicNamePlaceholders.has(name)) continue;
    const entry = entries[0], indices = byId.get(entry.speakerId);
    if (indices?.length) result.set(name, { ...entry, indices: [...indices] });
  }
  return result;
}

// Only a leading, single named speech subject. A mentioned person is not the speaker.
function speakerQuery(query, speakers) {
  if (!/原话|原句|逐字/u.test(query)) return null;
  const text = query.trim();
  const quoted = text.match(/^(?:“([^”]+)”|‘([^’]+)’|"([^"]+)"|'([^']+)')/u);
  if (!quoted && /^(?:谁|哪位|什么人|关于|有关|请|回忆|追溯)/u.test(text)) return null;
  let subject, tail;
  if (quoted) { subject = quoted.slice(1).find(value => value !== undefined); tail = text.slice(quoted[0].length); }
  else {
    // Try complete known values first, so a character's name may itself contain a speech verb.
    for (let length = 1; length <= Math.min(text.length, 64); length++) {
      const prefix = text.slice(0, length), remaining = text.slice(length);
      if (speakers.has(normalize(prefix)) && (speechTail.test(remaining) || /^的(?:原话|原句)/u.test(remaining))) {
        subject = prefix; tail = remaining;
      }
    }
    if (subject === undefined) return null;
  }
  const name = normalize(subject.trim());
  if (!name || genericSpeakers.has(name) || !speakers.has(name) && /与|和|及|、|，|,/u.test(subject)) return null;
  // “唐栀谈到的孟姐…” is a relative modifier, not a verified speech subject.
  if (/^(?:当时|以前|上次|最初|曾经|早先|先前)?(?:谈到|谈过|谈起)的/u.test(tail)) return null;
  const explicitSpeech = speechTail.test(tail);
  if (!explicitSpeech && (!/^的(?:原话|原句)/u.test(tail) || !speakers.has(name))) return null;
  const content = speechContent(tail, explicitSpeech);
  return { name, original: subject.trim(), content };
}

function tokenize(text) {
  return (normalize(text).match(/[\p{L}\p{N}]+/gu) ?? []).flatMap(part =>
    (part.match(/[\p{Script=Han}]+|[^\p{Script=Han}]+/gu) ?? []).flatMap(run => {
      if (!/^\p{Script=Han}+$/u.test(run)) return [run];
      const chars = [...run];
      return chars.length === 1 ? chars : chars.slice(1).map((char, i) => chars[i] + char);
    }));
}

// Query-only locative framing is not an entity anchor. Protect explicitly quoted text.
const queryFrame = /(?:(?:最初|当时|以前|上次|后来|现在|如今)(?:是)?(?:存放在|存放|放在|放入|放到|位于)|(?:存)?放在哪(?:里|儿)|(?:存)?放在哪(?=$|[\s？?，,。！!；;的呢呀啊吗])|在哪(?:里|儿)|在哪(?=$|[\s？?，,。！!；;的呢呀啊吗])|在何处)/gu;
function anchorQuery(text) {
  // Query-only, single historical conversation question. Keep all raw content.
  const historyQuestion = text.match(/^(\s*我们(?:此前|之前|以前|上次|前面)(?:聊过|谈过|谈到))([^。！？!?；;\n]+?)(吗[？?]\s*)$/u);
  if (historyQuestion) text = ' ' + historyQuestion[2] + ' ';
  const quoted = /“[^”]*”|‘[^’]*’|"[^"]*"|'[^']*'/gu;
  let from = 0, result = '';
  for (const match of text.matchAll(quoted)) {
    result += text.slice(from, match.index).replace(queryFrame, ' ') + match[0];
    from = match.index + match[0].length;
  }
  return result + text.slice(from).replace(queryFrame, ' ');
}

// An attributive particle between two words is not by itself a subject.
// Do not weaken a term also used independently, quoted or as a whole word.
export function attributiveFragments(query) {
  const fragments = new Set();
  if (!segmenter || !query.includes('的')) return fragments;
  const text = normalize(query), protectedTerms = new Set();
  for (const [run] of text.matchAll(/\p{Script=Han}+/gu)) {
    const words = [...segmenter.segment(run)].map(part => part.segment);
    for (const word of words) if (word.endsWith('的')) protectedTerms.add(word);
    for (let i = 1; i < words.length; i++) {
      if (words[i] !== '的') continue;
      const pair = [...words[i - 1]].at(-1) + words[i];
      if (i > 1 && i + 1 < words.length) fragments.add(pair);
      else protectedTerms.add(pair);
    }
  }
  if (!fragments.size) return fragments;
  for (const [quote] of text.matchAll(/“[^”]*”|‘[^’]*’|"[^"]*"|'[^']*'|「[^」]*」|『[^』]*』/gu))
    for (const pair of tokenize(quote)) protectedTerms.add(pair);
  for (const term of protectedTerms) fragments.delete(term);
  return fragments;
}

// The append-only ranker may group an ordinary lookup, never a speaker or alias search.
export function singleAnchorTerm(query) {
  if (/原话|原句|逐字/u.test(query)) return;
  const text = anchorQuery(query), terms = tokenize(text);
  if (terms.length === 1 && !stop.has(terms[0])) return [...lexicalTerms(text, terms)];
}

export function anchorTermScore(tf, length, averageLength, idf) {
  return idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * length / (averageLength || 1)));
}

function currentSources(scope, sources) {
  memoryV2ScopeKey(scope);
  if (!Array.isArray(sources)) throw memoryV2Error('MEMORY_V2_SOURCE', '索引需要本次完整当前来源数组');
  const found = new Set();
  return sources.map(source => {
    if (!source || fields.some(field => source.ref?.[field] !== scope[field])
      || source.active !== true || source.audience !== 'public-narrative' || !kinds.has(source.kind)
      || typeof source.sourceId !== 'string' || !source.sourceId.trim() || source.ref.sourceId !== source.sourceId
      || typeof source.text !== 'string' || !source.text.trim() || typeof source.speaker !== 'string' || !source.speaker.trim()
      || !Number.isSafeInteger(source.order) || source.order < 0
      || !source.provenance || typeof source.provenance !== 'object' || Array.isArray(source.provenance)) {
      throw memoryV2Error('MEMORY_V2_SOURCE', '索引须由同五维范围的当前公开原文及准确出处构成');
    }
    memoryV2SourceKey(source.ref);
    if (found.has(source.sourceId)) throw memoryV2Error('MEMORY_V2_SOURCE', '完整当前快照不得混同ID多个修订');
    found.add(source.sourceId);
    return structuredClone(source);
  });
}

// Only narrow, affirmative text-local rename statements create an identity edge.
function aliasEdges(source, sourceIndex, eligibleKind) {
  if (!eligibleKind(source.kind)) return [];
  const edges = [];
  const expression = /(?:^|[。！？；;\n])\s*([^。！？；;，,\n]{1,32}?)(改名为|更名为|登记为|旧称为?|曾用名为?|又称|也叫)[“"‘']([^”"’'。！？；;\n]{1,32})[”"’']/gu;
  for (const match of source.text.matchAll(expression)) {
    const left = match[1].trim(), right = match[3].trim(), relation = match[2];
    const start = match.index, contentStart = /[。！？；;\n]/u.test(source.text[start]) ? start + 1 : start;
    const endMatch = source.text.slice(contentStart).search(/[。！？；;\n]/u);
    const sentence = source.text.slice(contentStart, endMatch < 0 ? source.text.length : contentStart + endMatch);
    if (/(?:不是同一|并非同一|不同实物|撤回.{0,8}(?:登记|改名|更名)|撤销.{0,8}(?:登记|改名|更名)|否认.{0,8}(?:登记|改名|更名))/u.test(source.text)
      || /(?:不是同一|并非同一|不同实物|希望|打算|计划|想要|尝试|建议|能否|是否|没有|未曾|并未|不再称为|传闻|据说|听说|假设|假如|引用|旧稿)/u.test(sentence)
      || /(?:不是|并非|不曾|未曾|没有|没|未|不|欲|拟|要|将)$/u.test(left)
      || /^(?:他|她|它|这|那|其|该)(?:件|个|把|只|枚|盏)?$/u.test(left)) continue;
    if (relation === '登记为' && !/(?:同一件|同一实物|同一个|同一物品)/u.test(sentence)) continue;
    const a = normalize(left), b = normalize(right);
    if (a === b || a.length < 2 || b.length < 2) continue;
    const leftStart = source.text.indexOf(left, start), rightStart = source.text.indexOf(right, leftStart + left.length);
    edges.push({ sourceIndex, left: a, right: b, relation,
      spans: [{ text: left, start: leftStart, end: leftStart + left.length },
        { text: right, start: rightStart, end: rightStart + right.length }] });
  }
  return edges;
}

const stableOrder = (a, b) => b.order - a.order || (a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0);
const sourceOrder = (a, b) => a.order - b.order || (a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0);
const spans = (text, term) => {
  const output = [];
  // Exact raw spans only. NFKC/case matches without raw equality still retain the token reason.
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + Math.max(term.length, 1)))
    output.push({ start: at, end: at + term.length, text: text.slice(at, at + term.length) });
  return output;
};

const nonHanWord = char => /[\p{L}\p{N}_]/u.test(char ?? '') && !/\p{Script=Han}/u.test(char ?? '');
const chainNameAt = (text, name, at) => {
  const chars = [...name], before = [...text.slice(0, at)].at(-1), after = [...text.slice(at + name.length)][0];
  return (!nonHanWord(chars[0]) || !nonHanWord(before)) && (!nonHanWord(chars.at(-1)) || !nonHanWord(after));
};
const containsChainName = (text, name) => {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
    if (chainNameAt(text, name, at)) return true;
  }
  return false;
};
// Alias explanations share name admission, without changing ordinary BM25 raw spans.
const aliasSpans = (text, name) => spans(text, name).filter(span => chainNameAt(text, name, span.start));

// A small evidence chain, not general entity resolution or an inferred timeline.
function twoRenameChains(edges, rows) {
  const adjacent = new Map(), directed = new Map();
  for (const edge of edges) {
    for (const [a, b] of [[edge.left, edge.right], [edge.right, edge.left]]) {
      if (!adjacent.has(a)) adjacent.set(a, new Set()); adjacent.get(a).add(b);
    }
    if (!/^(?:改名为|更名为|登记为|旧称为?|曾用名为?)$/u.test(edge.relation)) continue;
    const reverse = /^(?:旧称|曾用名)/u.test(edge.relation);
    const from = reverse ? edge.right : edge.left, to = reverse ? edge.left : edge.right;
    const key = JSON.stringify([from, to]);
    if (!directed.has(key)) directed.set(key, { from, to, edges: [] });
    directed.get(key).edges.push(edge);
  }
  const seen = new Set(), chains = [];
  for (const first of adjacent.keys()) {
    if (seen.has(first)) continue;
    const nodes = [], pending = [first];
    while (pending.length) {
      const node = pending.pop(); if (seen.has(node)) continue;
      seen.add(node); nodes.push(node); for (const next of adjacent.get(node)) pending.push(next);
    }
    if (nodes.length !== 3) continue;
    const pairs = [...directed.values()].filter(pair => nodes.includes(pair.from) && nodes.includes(pair.to));
    if (pairs.length !== 2 || nodes.some(node => adjacent.get(node).size > 2)) continue;
    const predecessors = node => pairs.filter(pair => pair.to === node);
    const successors = node => pairs.filter(pair => pair.from === node);
    if (nodes.some(node => predecessors(node).length > 1 || successors(node).length > 1)) continue;
    const start = nodes.find(node => predecessors(node).length === 0), edgeA = successors(start)[0];
    const edgeB = edgeA && successors(edgeA.to)[0];
    if (!edgeB || edgeA.from === edgeB.to) continue;
    const earliest = pair => pair.edges.toSorted((a, b) => rows[a.sourceIndex].order - rows[b.sourceIndex].order
      || Math.min(...a.spans.map(span => span.start)) - Math.min(...b.spans.map(span => span.start)))[0];
    const witnessA = earliest(edgeA), witnessB = earliest(edgeB);
    const orderA = rows[witnessA.sourceIndex].order, orderB = rows[witnessB.sourceIndex].order;
    if (orderB < orderA || orderB === orderA && (witnessA.sourceIndex !== witnessB.sourceIndex
      || Math.min(...witnessB.spans.map(span => span.start)) <= Math.min(...witnessA.spans.map(span => span.start)))) continue;
    // Non-directed alias edges or reversed duplicate relations do not establish this path.
    const chainNodes = [edgeA.from, edgeA.to, edgeB.to];
    const componentEdges = edges.filter(edge => chainNodes.includes(edge.left) && chainNodes.includes(edge.right));
    if (componentEdges.some(edge => !pairs.some(pair => pair.edges.includes(edge)))) continue;
    chains.push({ names: chainNodes, edges: [...edgeA.edges, ...edgeB.edges] });
  }
  return chains;
}

/** Only archive narratives use this compact, single-hop ranking projection. */
export function prepareArchiveAnchor(speaker, text) {
  return { speaker: normalize(speaker), lower: normalize(text), tokens: tokenize(text),
    edges: aliasEdges({ text, kind: 'narrative' }, 0, () => true) };
}

export function lookupArchiveAnchors(docs, postings, options, projection = { rows: [], edges: [], speakers: new Map(), length: 0 }) {
  const { rows, edges, speakers } = projection;
  for (let index = rows.length; index < docs.length; index++) {
    const doc = docs[index];
    projection.length += doc.length;
    rows.push({ sourceId: doc.id, order: index, kind: 'narrative', speaker: doc.title });
    for (const edge of doc.edges) edges.push({ ...edge, sourceIndex: index });
    addSpeaker(speakers, doc.speaker, index);
  }
  return anchorIndex({ rows, docs, speakers, postings, edges, rankOnly: true, totalLength: projection.length }).lookup(options);
}

function addSpeaker(speakers, speaker, index) {
  if (genericSpeakers.has(speaker)) return;
  if (!speakers.has(speaker)) speakers.set(speaker, []);
  speakers.get(speaker).push(index);
}

/** Per-snapshot pure index. The host owns authorization, freshness and native dispatch. */
export function createMemoryAnchorIndex({ scope, sources, maxAliasHops = 1, speakerDirectory, originalSpeakerKeys, queryRoles } = {}) {
  if (![1, 2].includes(maxAliasHops)) throw memoryV2Error('MEMORY_V2_BUDGET', '明确别称展开只支持原一跳或显式两跳');
  const rows = currentSources(scope, sources), identity = structuredClone(scope), postings = new Map(), docs = [], speakers = new Map();
  const publicKeys = publicSpeakerKeys(scope, speakerDirectory, rows, originalSpeakerKeys);
  const readWords = createHanWordReader();
  for (const [index, row] of rows.entries()) {
    addSpeaker(speakers, normalize(row.speaker), index);
    const tokens = tokenize(row.text), frequencies = new Map();
    for (const token of tokens.concat(readWords(row.text))) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    docs.push({ row, length: tokens.length, lower: normalize(row.text) });
    for (const [term, frequency] of frequencies) {
      if (!postings.has(term)) postings.set(term, new Map());
      postings.get(term).set(index, frequency);
    }
  }
  for (const [name, entry] of publicKeys) speakers.set(name, entry.indices);
  return anchorIndex({ scope, identity, rows, docs, speakers, postings, publicKeys, maxAliasHops, queryRoles });
}

function anchorIndex({ scope, identity, rows, docs, speakers, postings, publicKeys = new Map(), maxAliasHops = 1,
  queryRoles, edges, rankOnly = false, totalLength }) {
  const averageLength = docs.length ? (totalLength ?? docs.reduce((sum, doc) => sum + doc.length, 0)) / docs.length : 0;
  const eligibleAliasKind = kind => kind === 'narrative' || (maxAliasHops === 2 && kind === 'observation');
  edges ??= rows.flatMap((source, index) => aliasEdges(source, index, eligibleAliasKind));
  const aliasIdentities = new Map();
  for (const edge of edges) {
    const pair = JSON.stringify([edge.left, edge.right].sort());
    for (const alias of [edge.left, edge.right]) {
      if (!aliasIdentities.has(alias)) aliasIdentities.set(alias, new Set());
      aliasIdentities.get(alias).add(pair);
    }
  }
  const unambiguous = edges.filter(edge => aliasIdentities.get(edge.left).size === 1 && aliasIdentities.get(edge.right).size === 1);
  const chains = maxAliasHops === 2 ? twoRenameChains(edges, rows) : [];
  const aliasPostings = new Map();
  const findAlias = alias => {
    if (!aliasPostings.has(alias)) {
      const terms = [...new Set(tokenize(alias))], first = terms.toSorted((a, b) => (postings.get(a)?.size ?? 0) - (postings.get(b)?.size ?? 0))[0];
      const candidates = first ? postings.get(first)?.keys() ?? [] : [];
      aliasPostings.set(alias, [...candidates].filter(index => containsChainName(docs[index].lower, alias)));
    }
    return aliasPostings.get(alias);
  };
  const resultItem = (index, matches, score) => rankOnly ? { sourceId: rows[index].sourceId, order: rows[index].order,
    matches: matches ?? [], score } : { ...structuredClone(rows[index]), matches: structuredClone(matches), score };
  // Archive orders are unique. A source key only breaks ties for full snapshots.
  const groupKey = index => rankOnly ? rows[index].sourceId : memoryV2SourceKey(rows[index].ref);
  // One original BM25 body matcher serves ordinary lookup and role-filtered supplements.
  const readBodyLexical = (query, scoresOnly = false) => {
    const text = anchorQuery(query);
    const keys = lexicalTerms(text, tokenize(text).filter(term => !stop.has(term)));
    const queryTerms = [...new Set([...keys].map(lexicalText))];
    const scores = new Map(), reasons = new Map();
    for (const key of keys) {
      const term = lexicalText(key), list = postings.get(key);
      if (!list) continue;
      const idf = Math.log(1 + (docs.length - list.size + 0.5) / (list.size + 0.5));
      const weight = queryWeight(key, text);
      for (const [index, tf] of list) {
        const length = docs[index].length;
        const score = weight * anchorTermScore(tf, length, averageLength, idf);
        scores.set(index, (scores.get(index) ?? 0) + score);
        if (rankOnly || scoresOnly || key !== term && keys.has(term)) continue;
        if (!reasons.has(index)) reasons.set(index, []);
        reasons.get(index).push({ kind: 'lexical-anchor', term, spans: spans(rows[index].text, term) });
      }
    }
    const phrase = literalPhrase(text);
    if (phrase) for (const [index, score] of scores) {
      if (matchesPhrase(docs[index].lower, phrase)) scores.set(index, score * 3);
    }
    return { queryTerms, scores, reasons };
  };
  const roleKeys = queryRoles === undefined ? null : createMemorySpeechActKeys({ scope, sources: rows, queryRoles,
    readLexicalCandidates({ query }) {
      const { queryTerms, scores, reasons } = readBodyLexical(query);
      return { queryTerms, items: [...scores.keys()].map(index => resultItem(index, reasons.get(index), scores.get(index))) };
    } });
  // Scores are a projection of lookup, including its two different tie-breaks before and after budgeting.
  // Role filters, named speakers and indivisible alias groups need the original evidence-aware path.
  function lookupScores({ query, limit = 6, maxCandidates = 24 } = {}) {
    validate(query, limit, maxCandidates);
    if (roleKeys || edges.length || speakerQuery(query, speakers)) {
      return api.lookup({ query, limit, maxCandidates }).items.map(({ sourceId, score }) => ({ sourceId, score }));
    }
    const { scores } = readBodyLexical(query, true);
    const ranked = [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a) || stableOrder(rows[a], rows[b]));
    if (maxCandidates !== null && ranked.length > maxCandidates) ranked.length = maxCandidates;
    const tied = (a, b) => scores.get(a) === scores.get(b) && rows[a].order === rows[b].order;
    for (let start = 0; start < ranked.length;) {
      let end = start + 1;
      while (end < ranked.length && tied(ranked[start], ranked[end])) end++;
      if (end > start + 1) {
        const group = ranked.slice(start, end).map(index => ({ index, id: 'source:' + groupKey(index) }));
        group.sort((a, b) => a.id.localeCompare(b.id));
        for (const { index } of group) ranked[start++] = index;
      }
      start = end;
    }
    return ranked.slice(0, limit ?? Infinity).map(i => ({ sourceId: rows[i].sourceId, score: scores.get(i) }));
  }
  function validate(query, limit, maxCandidates) {
    if (typeof query !== 'string' || !query.trim()) throw memoryV2Error('MEMORY_V2_INPUT', '原话检索需要非空问题');
    if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) || maxCandidates !== null &&
      (!Number.isSafeInteger(maxCandidates) || maxCandidates < (limit ?? 1) || maxCandidates > 200))
      throw memoryV2Error('MEMORY_V2_BUDGET', '原话候选须有1至50条结果及不超过200候选，null表示不设预算');
  }
  const api = Object.freeze({
    scope: Object.freeze(identity), recordCount: rows.length, tokenizerKey: memoryAnchorTokenizer, lookupScores,
    lookup({ query, limit = 6, maxCandidates = 24 } = {}) {
      validate(query, limit, maxCandidates);
      const roleLookup = roleKeys?.lookup({ query, limit, maxCandidates });
      if (roleLookup != null) return roleLookup;
      limit ??= Infinity; maxCandidates ??= Infinity;
      const speaker = speakerQuery(query, speakers), contentTerms = speaker ? tokenize(speaker.content).filter(term => !stop.has(term)) : [];
      const { queryTerms, scores, reasons } = readBodyLexical(speaker && contentTerms.length ? speaker.content : query);
      const speakerMatches = new Set(speaker ? (speakers.get(speaker.name) ?? [])
        .filter(index => !contentTerms.length || scores.has(index)) : []);
      if (speaker) {
        for (const index of scores.keys())
          if (!speakerMatches.has(index) && !containsChainName(docs[index].lower, speaker.name)) { scores.delete(index); reasons.delete(index); }
        for (const index of speakerMatches) {
          if (!scores.has(index)) scores.set(index, 0);
          if (!reasons.has(index)) reasons.set(index, []);
          reasons.get(index).push({ kind: 'metadata-speaker-anchor', speaker: rows[index].speaker,
            queryName: speaker.original, field: 'speaker', ...(publicKeys.has(speaker.name) ? {
              displayName: publicKeys.get(speaker.name).displayName, keySource: 'snapshot-speaker-directory',
            } : {}) });
        }
      }
      const speakerOnly = !!speaker && !contentTerms.length;
      const compare = (a, b) => (speakerOnly ? Number(speakerMatches.has(b)) - Number(speakerMatches.has(a)) : 0)
        || (scores.get(b) ?? 0) - (scores.get(a) ?? 0)
        || Number(speakerMatches.has(b)) - Number(speakerMatches.has(a)) || stableOrder(rows[a], rows[b]);
      const ranked = [...scores.keys()].toSorted(compare), normalizedQuery = normalize(query), groups = [], grouped = new Set();
      let candidateCount = 0, matchedCount = ranked.length, omittedGroups = 0;
      const chainMatched = new Set(ranked);
      for (const chain of speaker ? [] : chains) {
        const matchedAlias = chain.names.find(name => containsChainName(normalizedQuery, name));
        if (!matchedAlias) continue;
        const related = [...new Set([...chain.edges.map(edge => edge.sourceIndex),
          ...chain.names.flatMap(name => findAlias(name).filter(index => containsChainName(docs[index].lower, name)))])]
          .filter(index => eligibleAliasKind(rows[index].kind)).toSorted(compare);
        const intersects = related.some(index => grouped.has(index));
        related.forEach(index => grouped.add(index));
        for (const index of related) if (!chainMatched.has(index)) { matchedCount++; chainMatched.add(index); }
        if (intersects) { omittedGroups++; continue; }
        if (related.length > maxCandidates - candidateCount) { omittedGroups++; continue; }
        const edgeReasons = chain.edges.map(edge => ({ kind: 'text-local-explicit-alias',
          ref: structuredClone(rows[edge.sourceIndex].ref), relation: edge.relation, spans: structuredClone(edge.spans) }));
        const items = related.toSorted((a, b) => sourceOrder(rows[a], rows[b])).map(index => resultItem(index,
          [...reasons.get(index) ?? [], { kind: 'bounded-explicit-alias-chain', matchedAlias,
            aliases: [...chain.names], maxAliasHops: 2, via: chain.edges.map(edge => structuredClone(rows[edge.sourceIndex].ref)) }], scores.get(index) ?? 0));
        candidateCount += items.length;
        groups.push({ id: 'alias2:' + memoryV2SourceKey(rows[chain.edges[0].sourceIndex].ref), items, indivisible: true,
          kind: 'bounded-explicit-alias-chain', completeTimeline: false, reasons: edgeReasons,
          rankScore: Math.max(...related.map(index => scores.get(index) ?? 0)) });
      }
      for (const edge of speaker ? [] : unambiguous) {
        const matchedAlias = [edge.left, edge.right].find(alias => containsChainName(normalizedQuery, alias));
        if (!matchedAlias) continue;
        const related = [...new Set([edge.sourceIndex, ...findAlias(edge.left), ...findAlias(edge.right)])]
          .filter(index => eligibleAliasKind(rows[index].kind)).toSorted(compare);
        if (related.length < 2) continue; // A lone identity sentence is not a timeline group.
        if (related.some(index => grouped.has(index))) continue;
        if (related.length > maxCandidates - candidateCount) { omittedGroups++; for (const index of related) grouped.add(index); continue; }
        const items = related.toSorted((a, b) => sourceOrder(rows[a], rows[b])).map(index => {
          if (rankOnly) return resultItem(index, [], scores.get(index) ?? 0);
          const matches = [...reasons.get(index) ?? [], { kind: index === edge.sourceIndex ? 'explicit-alias-source' : 'explicit-alias-match',
            matchedAlias, aliases: edge.spans.map(span => span.text), via: structuredClone(rows[edge.sourceIndex].ref),
            relation: edge.relation, spans: index === edge.sourceIndex ? structuredClone(edge.spans) : aliasSpans(rows[index].text, normalize(edge.spans.find(span => containsChainName(docs[index].lower, normalize(span.text)))?.text ?? matchedAlias)) }];
          return resultItem(index, matches, scores.get(index) ?? 0);
        });
        related.forEach(index => grouped.add(index)); candidateCount += items.length;
        matchedCount += related.filter(index => !scores.has(index)).length;
        groups.push({ id: 'alias:' + groupKey(edge.sourceIndex), items, indivisible: true,
          kind: 'explicit-alias-chain', completeTimeline: false,
          reasons: rankOnly ? [] : [{ kind: 'text-local-explicit-alias', ref: structuredClone(rows[edge.sourceIndex].ref), spans: structuredClone(edge.spans) }],
          rankScore: Math.max(...related.map(index => scores.get(index) ?? 0)) });
      }
      for (const index of ranked) {
        if (grouped.has(index)) continue;
        if (candidateCount >= maxCandidates) break;
        candidateCount++;
        const item = resultItem(index, reasons.get(index), scores.get(index));
        groups.push({ id: 'source:' + groupKey(index), items: [item], indivisible: false,
          kind: 'lexical-anchor', completeTimeline: false, reasons: rankOnly ? [] : structuredClone(item.matches), rankScore: item.score });
      }
      const metadataRank = group => Number(group.items.some(item => item.matches.some(match => match.kind === 'metadata-speaker-anchor')));
      groups.sort((a, b) => (speakerOnly ? metadataRank(b) - metadataRank(a) : 0)
        || b.rankScore - a.rankScore || metadataRank(b) - metadataRank(a)
        || Math.max(...b.items.map(item => item.order))
        - Math.max(...a.items.map(item => item.order)) || a.id.localeCompare(b.id));
      const selected = []; let used = 0;
      for (const group of groups) {
        if (used + group.items.length > limit) { omittedGroups++; continue; }
        selected.push(group); used += group.items.length;
      }
      return { items: selected.flatMap(group => group.items), groups: selected, queryTerms,
        recordCount: rows.length, matchedCount, candidateCount, omittedGroups,
        truncated: matchedCount > candidateCount || omittedGroups > 0, tokenizerKey: memoryAnchorTokenizer,
        sourceFreshness: 'caller-owned-current-snapshot', completeTimeline: false };
    },
  });
  return api;
}

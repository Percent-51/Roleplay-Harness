import { stableStringify } from '../prompt-cache/prefix.mjs';
import { createHanWordReader } from '../memory-service/v2/anchor-index.mjs';
import { splitPromptMaterial, staticReceiptEntry } from './prompt-material.mjs';
import { memorySourceLabels, narrativeSearchText, separateHistoryWords } from './memory-source-labels.mjs';
import { estimateWorldBookTokens as estimate } from './vendor/dsh-worldbook-budget.mjs';
import { projectWriterImageText } from './writer-image-projection.mjs';

// Only the writer-visible corpus enters this map. Paths are labels, not trigger groups.
export function categoryPath(row) {
  const value = row.categoryPath ?? row.category;
  return (Array.isArray(value) ? value : value?.split('/') ?? []).map(part => part.trim()).join('/');
}

export function knowledgeMap(lore) {
  const groups = new Map();
  for (const row of lore) {
    const path = categoryPath(row);
    const group = groups.get(path) ?? { categoryPath: path, count: 0, items: [] };
    group.count++;
    if (group.items.length < (lore.length <= 32 ? 32 : lore.length <= 300 ? 4 : 2)) {
      group.items.push({ id: row.id, title: row.title });
    }
    groups.set(path, group);
  }
  const all = [...groups.values()];
  const categories = [];
  let remaining = 4800;
  // Collapse a high-fanout tree to its roots before dropping individual branches.
  const roots = new Map();
  for (const group of all) {
    const root = group.categoryPath.split('/')[0];
    roots.set(root, (roots.get(root) ?? 0) + group.count);
  }
  const collapsed = JSON.stringify(all).length > remaining;
  const rows = collapsed ? Array.from(roots, ([categoryPath, count]) => ({ categoryPath, count })) : all;
  for (const group of rows) {
    const size = JSON.stringify(group).length;
    if (size > remaining) continue;
    categories.push(group);
    remaining -= size;
  }
  return { total: lore.length, categories, collapsed, omittedCategories: rows.length - categories.length };
}

// Keep only references and a lower bound per readable corpus. In particular,
// don't serialize a ten-thousand-row catalogue to refuse it on every turn.
const catalogues = new WeakMap();
function navigationChoices(corpus) {
  const cached = catalogues.get(corpus);
  if (cached) return cached;
  const fixed = new Set(corpus.fixed.map(row => row.id));
  const entries = [], guided = [];
  let titles = 0, withHints = 0, guides = 0;
  for (const row of corpus.lore) {
    if (fixed.has(row.id)) continue;
    entries.push(row);
    const label = estimate(JSON.stringify([row.id, row.title])) - 1;
    titles += label;
    withHints += label;
    if (!row.agentHint?.trim()) continue;
    const hint = estimate(row.agentHint) - 1;
    guided.push(row);
    withHints += hint;
    guides += label + hint;
  }
  const choices = [];
  if (guided.length) choices.push({ rows: entries, hints: true, minimum: withHints });
  const shown = corpus.map.categories.reduce((n, group) => n + (group.items?.length ?? 0), 0);
  if (shown < corpus.lore.length) choices.push({ rows: entries, minimum: titles });
  if (guided.length && guided.length < entries.length) choices.push({ rows: guided, hints: true, sparse: true, minimum: guides });
  catalogues.set(corpus, choices);
  return choices;
}

function guideGroups({ rows, hints }, macros) {
  const groups = new Map();
  const label = value => splitPromptMaterial(value, macros).fixed;
  for (const row of rows) {
    const path = label(categoryPath(row));
    if (!groups.has(path)) groups.set(path, { categoryPath: path, items: [] });
    // IDs are addresses. Expand only static labels, never execute an authored
    // expression or lose the rest of the catalogue to a single dynamic hint.
    const item = [row.id, label(row.title)];
    const guide = hints && row.agentHint && label(row.agentHint);
    if (guide && guide.trim()) item.push(guide);
    groups.get(path).items.push(item);
  }
  return [...groups.values()];
}

// Only the exact host-generated definitions line may change. Author prose,
// examples and the visible directory below the dialogue aren't search targets.
export function expandedKnowledgePrefix(system, corpus, fixed, macros, spare) {
  if (system?.role !== 'system' || spare <= 0) return;
  const original = '\n' + stableStringify(fixed) + '\n';
  const index = system.content.indexOf(original);
  if (index < 0 || system.content.lastIndexOf(original) !== index) return;
  const base = estimate(JSON.stringify(system.content));
  const oldMap = estimate(JSON.stringify(stableStringify(fixed.knowledgeMap)));
  const ceiling = Math.min(base - oldMap, oldMap + spare);
  for (const choice of navigationChoices(corpus)) {
    if (choice.minimum > ceiling) continue;
    const columns = choice.hints ? ['id', 'title', 'agentHint?'] : ['id', 'title'];
    const groups = guideGroups(choice, macros);
    const knowledgeMap = choice.sparse ? { ...fixed.knowledgeMap, guides: { columns, categories: groups } }
      : { columns, categories: groups, total: corpus.lore.length };
    const body = stableStringify({ ...fixed, knowledgeMap });
    const prefix = system.content.slice(0, index + 1) + projectWriterImageText(body).text +
      system.content.slice(index + original.length - 1);
    const extra = estimate(JSON.stringify(prefix)) - base;
    if (oldMap + extra <= ceiling) return prefix;
  }
}

const fold = text => text.normalize('NFKC').toLowerCase();
const common = new Set(['多谢', '老丈', '前头', '我们', '你们', '他们', '这个', '那个', '什么', '知道', '一下', '这里', '那里']);
const pairs = text => new Set(Array.from(fold(text).matchAll(/(?=([\p{L}\p{N}]{2}))/gu), m => m[1])
  .filter(term => !common.has(term) && !/[的了着吗呢吧啊]/u.test(term)));

// Document frequency belongs to this writer-visible revision only.
export function rankedTerms(corpus, query) {
  if (!corpus.frequency) {
    const frequency = new Map();
    for (const row of corpus.lore) for (const term of pairs(row.text)) frequency.set(term, (frequency.get(term) ?? 0) + 1);
    corpus.frequency = frequency;
  }
  return [...pairs(query)].filter(term => corpus.frequency.has(term))
    .sort((a, b) => corpus.frequency.get(a) - corpus.frequency.get(b));
}

const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
function words(text) {
  const result = new Set();
  for (const { segment, isWordLike } of segmenter.segment(text)) {
    if (isWordLike && /\p{L}.*\p{L}/u.test(segment) && !common.has(segment)) result.add(segment);
  }
  return result;
}

// Match a prior lookup to words already on screen, never to a phrase mined
// from a hidden part of the book. The current place may corroborate one
// speaker only when it was also an explicit restriction on this lookup.
export function followsLookup(input, { query, title, caseSensitive }, exchanges, state) {
  const term = caseSensitive ? query : fold(query);
  function literal(source) {
    const text = caseSensitive ? source : fold(source);
    if (!text.includes(term)) return false;
    if (!/^[\p{Script=Latin}\p{N}]+$/u.test(term)) return true;
    for (const part of segmenter.segment(text)) if (part.segment === term) return true;
    return false;
  }
  if (literal(input)) return true;
  const now = fold(input);
  const cues = [...pairs(now)].filter(pair => /\p{Script=Han}/u.test(pair));
  const tokens = [...words(now)].filter(word => !/\p{Script=Han}/u.test(word));
  if (!cues.length && !tokens.length) return false;
  function linked(text) {
    if (cues.some(cue => text.includes(cue))) return true;
    if (!tokens.length) return false;
    const spoken = words(text);
    return tokens.some(token => spoken.has(token));
  }
  const here = title && scenePlaces(state).parts.has(title);
  let player = false, reply = false;
  for (const exchange of exchanges()) {
    if (!literal(exchange.player)) continue;
    const question = fold(exchange.player);
    const fromPlayer = linked(question), fromReply = linked(fold(exchange.reply));
    if (here && question.includes(fold(title)) && (fromPlayer || fromReply)) return true;
    player ||= fromPlayer;
    reply ||= fromReply;
    if (player && reply) return true;
  }
  return false;
}

// A lookup boundary is not a sentence break. Classify the delivered reply
// first, or a cut after “打算” turns the rest of a plan into an independent fact.
function prose(text, assistant = false, cuts) {
  const parts = [];
  let offset = 0, index = 0;
  for (const row of memorySourceLabels(text, { assistant })) {
    const start = offset;
    offset += row.text.length;
    if (row.label === 'plan' || row.label === 'context') continue;
    if (!cuts?.length || index === cuts.length) {
      parts.push(row.text);
      continue;
    }
    const local = [];
    while (index < cuts.length && cuts[index] < offset) {
      const at = cuts[index++];
      if (at > start) local.push(at - start);
    }
    parts.push(separateHistoryWords(row.text, local));
  }
  return parts.join('\n');
}

export function sameEdition(turn, session, corpus, cycle) {
  return !turn.pendingArchive && (turn.memoryCycle ?? 1) === cycle &&
    (turn.cardVersion === undefined ? !session.cardSync : turn.cardVersion === corpus.packVersion) &&
    (!turn.bookReferences || turn.bookReferences.version === corpus.packVersion);
}

// Ask about a name from a later reply. Keep only its last visible use:
// an unrelated occurrence must not make an older exchange current again.
function visibleMentions({ corpus, history, memoryCycle, version, nativeExchange }, session, recent, cues, { current, keys = new Set(), details = [] }) {
  const cycle = memoryCycle ?? history.at(-1).memoryCycle ?? 1;
  const pairs = new Map(), named = new Map(), last = new Map();
  const seeking = new Set([...keys, ...cues]);
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    if (!sameEdition(turn, session, corpus, cycle)) {
      if (corpus.autonomous) break;
      continue;
    }
    const { player, reply: original } = recent(turn.id);
    if (!player || !original) continue;
    // A more recent draft must not displace the last spoken use of a name.
    const pair = corpus.autonomous && nativeExchange?.pairs.get(turn);
    if (pair?.cuts?.length && pair.reply !== original) continue;
    const masked = corpus.autonomous ? narrativeSearchText(original) : original;
    const reply = separateHistoryWords(masked, pair?.cuts);
    // Avoid segmenting whole long replies just to reject an unrelated topic.
    let narrative, tokens;
    const spoken = () => narrative ??= prose(masked, false, pair?.cuts);
    const said = () => tokens ??= words(spoken());
    if (last.size && keys.size) for (const row of turn.staticLoreInjection ?? []) {
      if (!current.has(row.id) || !reply.includes(row.title) || !spoken().includes(row.title)) continue;
      const entry = corpus.byId.get(row.id);
      if (row.title !== entry.title || row.version !== version(row.id, true) + ':author-rule') continue;
      const cue = [...keys].find(key => last.has(key) && !reply.includes(key) && !player.includes(key) && entry.text.includes(key));
      if (cue) named.set(row.id, { cue, earlier: [row.title] });
    }
    if (cues.size && (last.size || details.some(term => reply.includes(term)))) {
      const question = words(corpus.autonomous ? prose(player) : player);
      const both = [...question].filter(term => reply.includes(term));
      if (both.length >= 2) for (const key of corpus.autonomous ? both : question) {
        if (!pairs.has(key)) pairs.set(key, []);
        pairs.get(key).push({ i, both, said, spoken });
      }
    }
    for (const term of seeking) if (reply.includes(term)) {
      seeking.delete(term);
      if ((keys.has(term) && spoken().includes(term)) || said().has(term)) last.set(term, { i, said, spoken });
    }
  }
  return { pairs, named, last };
}

// Compare two adjacent content words immediately before each name. Keep
// word boundaries (including a number's first digit) and stop at punctuation.
// A second, differently qualified use leaves the reference ambiguous.
function qualifier(text, name, han) {
  let first, last, end, found;
  for (const { segment, index, isWordLike } of segmenter.segment(text)) {
    if (segment === name) {
      if (first == null) return;
      const phrase = text.slice(first, end);
      if (found && found !== phrase) return;
      found = phrase;
    }
    if (!isWordLike) { first = last = end = undefined; continue; }
    if (!han(segment).length && !/[\p{N}\p{Script=Latin}]/u.test(segment)) continue;
    first = index === end ? last : undefined;
    last = index;
    end = index + segment.length;
  }
  return found;
}

// A player can give the identifying phrase themselves, using the short
// form of the old name. Don't cross into another clause to find that word.
function namesAgain(input, phrase, topic) {
  let after;
  for (const { index, segment, isWordLike } of segmenter.segment(input)) {
    if (!isWordLike) after = undefined;
    else if (after !== undefined && index >= after && topic.endsWith(segment)) return true;
    else if (input.startsWith(phrase, index)) after = index + phrase.length;
  }
  return false;
}

// The caller has checked that both terms occur. They must have disjoint
// occurrences, not just two sliding windows over the same three letters.
function separate(text, a, b) {
  return text.indexOf(a) + a.length <= text.lastIndexOf(b) || text.indexOf(b) + b.length <= text.lastIndexOf(a);
}

// Look up the actual question and reply separately. Concatenating them with
// today's input lets an old topic win even when the player has moved on.
function samePage({ history, corpus, memoryCycle, lookup, sceneText, nativeExchange }, session, input, rows, recent) {
  const last = history.at(-1);
  if (last.id !== session.turns.at(-1)?.id || !sameEdition(last, session, corpus, memoryCycle ?? last.memoryCycle ?? 1)) return;
  function leader(query) {
    const [first, second] = lookup(query);
    if (first && (!second || first.score > second.score)) return first.sourceId;
  }
  const id = leader(input), page = rows.find(row => row.id === id);
  if (!page) return;
  const shown = recent(last.id);
  // Don't do a second full-text search on a long or hidden historical answer.
  if (!shown.player || !shown.reply || sceneText !== shown.reply) return;
  const pair = nativeExchange?.pairs.get(last);
  if (pair?.cuts?.length && pair.reply !== shown.reply) return;
  const spoken = prose(shown.reply, true, pair?.cuts), asked = prose(shown.player);
  const question = fold(asked), reply = fold(spoken), snippet = fold(page.snippet), now = fold(input);
  const shared = [...pairs(now)].filter(key => snippet.includes(key) && question.includes(key) && reply.includes(key));
  if (!shared.length) return;
  const added = key => !now.includes(key) && !question.includes(key) && reply.includes(key);
  const independent = (text, anchors, key) => anchors.some(term => separate(text, term, key) && separate(reply, term, key));
  const local = [...pairs(snippet)].some(key => added(key) && independent(snippet, shared, key));
  if (!local) {
    // A condition can be far from the matching price or action. Look beyond
    // the excerpt only when both clues independently identify this same page.
    const unique = key => corpus.frequency.get(key) === 1;
    const anchors = shared.filter(unique);
    if (!anchors.length) return;
    const body = fold(page.text);
    if (![...pairs(reply)].some(key => unique(key) && added(key) && body.includes(key) && independent(body, anchors, key))) return;
  }
  if (leader(spoken) === id && leader(asked) === id) return page;
}

// This is evidence for reading a candidate, never for equating two objects.
// Reuse the authorized body frequencies; don't index names coined in play.
export function exchangeCandidate(lore, session, input, rows, recent) {
  if (!lore.history.length) return;
  const agreed = samePage(lore, session, input, rows, recent);
  const cues = new Set([...words(input)].filter(term => rows.some(row => row.text.includes(term))));
  if (!cues.size) return agreed;
  const unique = term => [...pairs(term)].some(key => lore.corpus.frequency.get(key) === 1);
  const details = [...cues].filter(unique);
  const { pairs: earlier, last } = visibleMentions(lore, session, recent, cues, { details });
  if (!earlier.size) return agreed;
  const han = createHanWordReader();
  function related(row) {
    if (row === agreed) return true;
    for (const [topic, turns] of earlier) {
      if (!row.title.includes(topic) || !row.text.includes(topic)) continue;
      for (const { i, both, said, spoken } of turns) {
        const evidence = both.filter(term => !row.title.includes(term) && row.text.includes(term) && unique(term) && said().has(term));
        if (!evidence.length || !said().has(topic)) continue;
        if (cues.has(topic) && last.get(topic)?.i === i &&
            evidence.some(term => cues.has(term) && last.get(term)?.i === i)) return true;
        const label = qualifier(spoken(), topic, han);
        if (!label || row.text.includes(label) || row.title.includes(label)) continue;
        if (evidence.some(term => cues.has(term)) && namesAgain(input, label, topic)) return true;
        for (const [cue, mention] of last) {
          if (i >= mention.i || cue === topic || !row.text.includes(cue) || !evidence.some(term => term !== cue)) continue;
          if (label === qualifier(mention.spoken(), cue, han)) return true;
        }
      }
    }
  }
  const linked = rows.filter(related);
  if (linked.length === 1) return linked[0];
}

// A book address is not a replay. Intersect the current lookup with words
// actually exchanged on this branch, not with a parent branch's receipt IDs.
export function actionReference(lore, session, input, current, recent, trace) {
  if (!lore.history.length || !current.size) return;
  const cues = words(input), keys = new Set();
  for (const row of trace) for (const { kind, key, resolvedKey } of row.matchedKeys ?? []) {
    if (kind === 'text' && key === resolvedKey && /\p{L}.*\p{L}/u.test(key) && input.includes(key)) keys.add(key);
  }
  if (!cues.size && !keys.size) return;
  const { pairs, named, last } = visibleMentions(lore, session, recent, cues, { current, keys });
  if (!named.size && !pairs.size) return;
  function link(row) {
    if (named.has(row.id)) return named.get(row.id);
    if (lore.corpus.originals.get(row.id).useRegex) return;
    for (const key of row.keywords) {
      if (!pairs.has(key) || !row.title.includes(key)) continue;
      for (const { i, both, said } of pairs.get(key)) {
        const topic = both.find(term => row.title.includes(term) && row.text.includes(term) && said().has(term));
        if (!topic) continue;
        const detail = both.find(term => !row.title.includes(term) && row.text.includes(term) && said().has(term));
        if (!detail) continue;
        for (const [cue, mention] of last) {
          if (mention.i <= i || !cues.has(cue) || cue === topic || cue === detail || !row.text.includes(cue)) continue;
          for (const word of said()) if (mention.said().has(word)) return { cue, earlier: [topic, detail] };
        }
      }
    }
  }
  let match;
  for (const id of current.keys()) {
    const row = lore.corpus.byId.get(id);
    if (row.constant) continue;
    const hint = link(row);
    if (!hint) continue;
    if (match) return;
    match = { id, ...hint };
  }
  return match;
}

// A name coined in play can point back to the question that elicited it.
// Keep the association local to this request, never in the shared book index.
export function exchangeReference({ corpus, history, lookup, visibleExchange, nativeExchange, memoryCycle }, session, input, query, pack) {
  if (!query && !nativeExchange) return;
  // Imports arrive here only after an explicit, unsuccessful book search.
  // Their scene is not an invitation to scan the book for other new names.
  const cues = [...words(fold(input))].filter(word => query ? word === query : !corpus.frequency.has(word));
  if (!cues.length) return;
  const cycle = memoryCycle ?? nativeExchange?.memoryCycle ?? history.at(-1)?.memoryCycle ?? 1;
  const recalled = query && visibleExchange.recalled(pack, session, cycle);
  const turns = recalled?.length ? history.concat(recalled) : history;
  let source, terms, fromDiary;
  for (const [index, turn] of turns.entries()) {
    if (!sameEdition(turn, session, corpus, cycle)) continue;
    const diary = index >= history.length;
    const pair = diary ? { player: turn.input, reply: turn.text }
      : query ? visibleExchange.recent(turn.id) : nativeExchange.pairs.get(turn);
    const { player } = pair;
    if (!pair.reply) continue;
    const reply = separateHistoryWords(pair.reply, pair.cuts);
    const text = fold(reply);
    if (cues.length <= 8 && !cues.some(cue => text.includes(cue))) continue;
    const projected = projectWriterImageText(pair.reply, pair.cuts);
    const spoken = words(fold(prose(projected.text, corpus.autonomous, projected.cuts)));
    const matched = cues.filter(cue => spoken.has(cue) && !lookup(cue).length);
    if (!matched.length) continue;
    if (!player || source) return;
    source = player;
    terms = matched;
    fromDiary = diary;
  }
  if (!source) return;

  // Require independent evidence in the title and the text, not a single
  // incidental word from a long reply or a tie broken by author order.
  const question = fold(projectWriterImageText(source).text);
  const anchors = [...words(question)];
  if (anchors.length < 2) return;
  let candidate;
  for (const { sourceId } of lookup(question)) {
    const row = corpus.byId.get(sourceId);
    const title = fold(row.title);
    if (!anchors.some(word => title.includes(word))) continue;
    const body = fold(row.text);
    if (!anchors.some(word => !title.includes(word) && body.includes(word))) continue;
    if (candidate) return;
    candidate = row;
  }
  if (candidate && !candidate.constant && staticReceiptEntry(corpus, candidate))
    return { id: candidate.id, title: candidate.title, terms, fromDiary };
}

export function evidence(text, query, terms = pairs(query)) {
  const hit = [...terms].find(term => text.includes(term));
  const index = hit ? text.indexOf(hit) : text.indexOf(query);
  if (index < 0) return;
  return Array.from(text.slice(0, index)).slice(-24).join('') + Array.from(text.slice(index)).slice(0, 64).join('');
}

export function childCategories(rows, parent = '') {
  const counts = new Map(), prefix = parent ? parent + '/' : '';
  for (const row of rows) {
    const path = categoryPath(row);
    if (!path.startsWith(prefix)) continue;
    const child = path.slice(prefix.length).split('/')[0];
    if (child) counts.set(prefix + child, (counts.get(prefix + child) ?? 0) + 1);
  }
  return Array.from(counts, ([categoryPath, count]) => ({ categoryPath, count }));
}

function scenePlaces(state) {
  const fields = ['current_location', 'currentLocation', 'location', '地点', '当前地点', 'current_region', 'region', 'area', '区域'];
  const places = [...new Set(fields.map(key => state[key]).filter(value => typeof value === 'string' && value.trim()))];
  const parts = new Set(places.flatMap(value => value.split('（')[0].split('·')).map(part => part.trim()).filter(Boolean));
  return { places, parts };
}

export function sceneAnchor(state, lore) {
  const { places, parts } = scenePlaces(state);
  if (!places.length) return;
  const paths = new Set();
  for (const row of lore) {
    const path = categoryPath(row);
    if (path && (parts.has(row.title) || path.split('/').some(part => parts.has(part)))) paths.add(path);
    if (paths.size === 4) break;
  }
  return {
    places: places.map(value => Array.from(value).slice(0, 96).join('')),
    areaHints: [...parts].slice(0, 4).map(part => Array.from(part).slice(0, 48).join('')),
    categoryPaths: [...paths],
  };
}

function distinctDetails(terms, input, snippet, title) {
  const found = terms.filter(term => snippet.includes(term));
  for (let i = 0; i < found.length; i++) for (let j = i + 1; j < found.length; j++) {
    const a = found[i], b = found[j];
    if (separate(input, a, b) && separate(snippet, a, b)) return true;
    // Preserve a short name used verbatim in both the title and the body.
    for (const [left, right] of [[a, b], [b, a]]) {
      const [first, last] = Array.from(right);
      if (!left.endsWith(first)) continue;
      const label = left + last;
      if (title.includes(label) && input.includes(label) && snippet.includes(label)) return true;
    }
  }
  return false;
}

// Locate the conversation, not the verdict. A shared name cannot establish
// which condition applied, and a later offer is not evidence of fulfilment.
export function continuedReading({ history, corpus, nativeExchange }, session, input, memoryCycle, recent, readings) {
  const last = history.at(-1), cycle = memoryCycle ?? last?.memoryCycle ?? 1;
  if (!last || last !== session.turns.at(-1) || session.packId !== corpus.packId || session.packVersion !== corpus.packVersion) return;
  const shown = new Map();
  function pair(turn) {
    if (!turn || turn.truncated || turn.triggerOnly || !sameEdition(turn, session, corpus, cycle)) return;
    // Regeneration replaces the answer and its tool receipts together. Only
    // the last revision can identify this answer; edits keep the old request ID.
    const lastRevision = turn.revisions?.at(-1);
    if (lastRevision && (lastRevision.operation !== 'regenerate' || lastRevision.field !== 'text' ||
        !turn.submitRequestId || lastRevision.requestId !== turn.submitRequestId)) return;
    if (!shown.has(turn)) {
      const { player, reply } = recent(turn.id);
      if (!player || !reply) return;
      const projected = nativeExchange?.pairs.get(turn);
      if (projected?.cuts?.length && projected.reply !== reply) return;
      shown.set(turn, { player, reply, spoken: fold(prose(reply, corpus.autonomous, projected?.cuts)) });
    }
    return shown.get(turn);
  }
  const latest = pair(last), now = fold(input);
  if (!latest) return;
  const question = [...pairs(now)].filter(term => latest.spoken.includes(term));
  if (!question.length) return;
  let chosen;
  for (const { row, at } of readings) {
    const body = fold(row.text);
    const terms = rankedTerms(corpus, body).filter(term => corpus.frequency.get(term) === 1);
    const matches = text => distinctDetails(terms, body, text, '');
    const first = pair(history[at]);
    if (!first || !matches(first.spoken)) continue;
    // Require a thread through the visible replies and independent evidence
    // again in the current scene. Never search a hidden tail for a bridge.
    let cues = terms.filter(term => first.spoken.includes(term));
    let renewed = false;
    const start = session.turns.length - (history.length - at);
    const dialogue = [];
    for (let i = at; i < history.length && cues.length; i++) {
      const turn = history[i], index = start + i - at, view = pair(turn);
      if (!view || session.turns[index] !== turn) break;
      cues = cues.filter(term => view.spoken.includes(term));
      if (i >= history.length - 2 && matches(view.spoken)) renewed = true;
      dialogue.push({ ...view, turn, index });
    }
    if (!renewed || !cues.length || dialogue.length !== history.length - at) continue;
    // A name introduced at the reading can be used again in the latest
    // exchange. A single shorter expression needs the whole chain, and
    // cannot be just the common book cue that kept the thread alive.
    if (!distinctDetails(question, now, latest.spoken, first.spoken) &&
        !question.some(term => !cues.includes(term) && dialogue.every(pair => pair.spoken.includes(term)))) continue;
    if (chosen && chosen.row.id !== row.id) return;
    // Receipts arrive newest first. Only a second independently verified,
    // uninterrupted exchange may point back to an earlier reading.
    if (chosen) {
      chosen.readIndices.add(start);
      continue;
    }
    const previous = history[at - 1], prior = pair(previous);
    chosen = { row, dialogue, readIndices: new Set([start]) };
    if (prior && session.turns[start - 1] === previous && matches(prior.spoken) && cues.some(term => prior.spoken.includes(term))) {
      // Quote only the whole visible reply, never the separated lookup copy.
      const original = nativeExchange?.pairs.get(previous)?.cuts?.length ? fold(prose(prior.reply, corpus.autonomous)) : prior.spoken;
      if (original === fold(prior.reply)) chosen.prior = { ...prior, turn: previous, index: start - 1 };
    }
  }
  return chosen;
}

export function nativeMatches(corpus, input, scene, current, recent) {
  const now = fold(input), prior = fold(scene);
  const tokens = rankedTerms(corpus, now);
  const rare = tokens.filter(term => corpus.frequency.get(term) <= Math.max(1, corpus.lore.length * 0.02));
  // A shared background phrase can match an entire book. Only distinctive scene
  // evidence earns a hint, and background scores alone never pre-send a body.
  const floor = Array.from(recent.values())[8] ?? 0;
  const sceneTerms = rankedTerms(corpus, prior);
  // Each lookup is already sorted. Keep its top contribution unchanged,
  // but preserve the gap to weaker matches instead of saturating every hit.
  const directScale = 1 + (current.values().next().value ?? 0);
  const sceneScale = 1 + (recent.values().next().value ?? 0);
  const routes = [];
  for (const row of corpus.lore) {
    const title = fold(row.title), path = fold(categoryPath(row));
    const named = title.length > 1 && !common.has(title) && now.includes(title);
    const mentioned = title.length > 1 && !common.has(title) && prior.includes(title);
    const direct = current.get(row.id) ?? 0, background = recent.get(row.id) ?? 0;
    const explicitPath = path.length > 1 && (now.trim() === path || path.includes('/') && now.includes(path));
    const pathHit = path.split('/').some(part => part.length > 1 && !common.has(part) && now.includes(part));
    if (!direct && !named && !mentioned && !pathHit && !explicitPath && background <= floor) continue;
    const snippet = direct && tokens.length ? evidence(row.text, input, tokens) : undefined;
    const sceneSnippet = !snippet && background > floor ? evidence(row.text, scene, sceneTerms) : undefined;
    if (!named && !mentioned && !snippet && !pathHit && !explicitPath && !sceneSnippet) continue;
    const distinctive = snippet && distinctDetails(rare, now, snippet, title);
    const score = (distinctive ? 4 : 0) + (named ? 6 : 0) + (mentioned ? 2 : 0) + (pathHit ? 3 : 0) +
      (snippet ? 1 : 0) + direct / directScale + 0.5 * background / sceneScale;
    routes.push({ id: row.id, score, explicitPath, distinctive, named, pathHit, mentioned, snippet, sceneSnippet });
  }
  return routes.sort((a, b) => b.score - a.score);
}

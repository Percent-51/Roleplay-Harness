import { createHanWordReader, lexicalText } from '../memory-service/v2/anchor-index.mjs';
import { tokenizeCjkNgrams } from '../memory-service/v2/cjk-bm25.mjs';
import { memorySourceLabels } from './memory-source-labels.mjs';

// Two words in the question locate an event. For a separate link between
// replies, allow a name joined to a one-character title. Keep the exact span.
const words = new Intl.Segmenter('zh-CN', { granularity: 'word' });
const normalize = text => text.normalize('NFKC').toLowerCase();
function phrases(text, link = false) {
  const source = normalize(text);
  const result = new Set();
  let previous;
  for (const part of words.segment(source)) {
    if (!part.isWordLike) {
      if (part.segment !== ' ') previous = undefined;
      continue;
    }
    const substantive = /\p{L}.*\p{L}/u.test(part.segment);
    if (previous && (substantive || link && previous.substantive))
      result.add(source.slice(previous.index, part.index + part.segment.length));
    if (substantive || link) previous = { index: part.index, substantive };
  }
  return result;
}

function prose(text) {
  return memorySourceLabels(text, { assistant: true }).filter(row => row.label !== 'context' && row.label !== 'plan')
    .map(row => row.text).join('\n');
}

const sentences = new Intl.Segmenter('zh-CN', { granularity: 'sentence' });
const direct = (text, options) => memorySourceLabels(text, options).filter(row => row.label === 'fact').map(row => row.text).join('\n');

// Verify the diary against the saved turn first. Only the writer's two
// visible message sides can supply wording, including an empty replacement.
function visible(proof, row, turn) {
  return proof?.visible ? proof.visible(row, turn) : turn;
}

// A pair of names need not be dictionary words. Count independent passages,
// not overlapping postings in one name, or the same wording repeated twice.
function referenceRuns(text, excluded) {
  const origins = new Map();
  for (const run of text.matchAll(/\p{Script=Han}+/gu)) {
    for (const term of tokenizeCjkNgrams(run[0])) {
      if (!/^\p{Script=Han}{3}$/u.test(term) || excluded?.has(term)) continue;
      if (!origins.has(term)) origins.set(term, run.index);
      else if (origins.get(term) !== run.index) origins.set(term, null);
    }
  }
  return origins;
}

function separateReferences(sentence, following) {
  const left = new Set(), right = new Set();
  for (const [term, index] of referenceRuns(sentence)) {
    // A mark repeated in the source cannot distinguish the two clauses. In
    // the follow-up it can be repeated, e.g. once to identify and once to act.
    if (index === null || !following.has(term)) continue;
    left.add(index);
    right.add(following.get(term));
    if (left.size > 1 && (right.size > 1 || right.has(null))) return true;
  }
  return false;
}

// An old request and its answer may both name the object, while the next
// answer uses only distinguishing marks. Check the leading diary, not each
// possible pair in the archive. Competing exchanges must remain ambiguous.
function jointEpisode(query, ranked, turns, end, original, hits, focus, proof) {
  const first = ranked.find(row => row.id === 'turn:' + row.sourceId);
  if (!first || focus && focus.row.id !== first.id) return;
  const index = proof.position(first.sourceId);
  if (index == null || index < 0 || index + 1 >= end || hits.has('turn:' + turns[index + 1].id)) return;
  const anchor = original(index), next = original(index + 1);
  if (!anchor || !next || anchor.cycle !== next.cycle) return;
  if (!proof.unchanged(anchor, turns[index]) || !proof.unchanged(next, turns[index + 1])) return;
  const turn = visible(proof, anchor, turns[index]), after = visible(proof, next, turns[index + 1]);
  const read = createHanWordReader();
  const wordsOf = text => new Set(read(text).map(lexicalText).filter(word => /\p{L}.*\p{L}/u.test(word)));
  const asked = wordsOf(direct(turn.input)), now = wordsOf(query);
  const shared = [...now].filter(term => asked.has(term));
  if (!shared.length) return;
  // The two questions attest to word boundaries. In a longer answer the same
  // literal may be part of a compound with a neighbouring classifier.
  const reply = direct(turn.text, { assistant: true });
  const topic = shared.filter(term => reply.includes(term));
  if (!topic.length) return;
  const excluded = new Set(tokenizeCjkNgrams(query + '\n' + turn.input));
  const following = referenceRuns(direct(after.text, { assistant: true }), excluded);
  let linked = false;
  for (const { segment } of sentences.segment(reply)) {
    if (topic.every(term => segment.includes(term)) && separateReferences(segment, following)) {
      linked = true;
      break;
    }
  }
  if (!linked) return;

  // Only a trailing run of partial matches can yield its place. Preserve full
  // mentions on either side and the first partial hit for each other subject.
  const other = new Set(now);
  for (const term of topic) other.delete(term);
  const covers = value => topic.every(term => value.includes(term));
  let before;
  for (let i = ranked.indexOf(first) + 1; i < ranked.length; i++) {
    const hit = ranked[i];
    if (hit.id !== 'turn:' + hit.sourceId) { before = undefined; continue; }
    const at = proof.position(hit.sourceId);
    const row = at >= 0 && at < end && original(at);
    if (!row || row.edited) { before = undefined; continue; }
    const { input, text } = visible(proof, row, turns[at]);
    const question = direct(input), answer = prose(text);
    if (covers(question) && covers(answer)) return;
    const mentions = term => question.includes(term) || answer.includes(term);
    if (topic.length === 1 || topic.every(mentions) || !topic.some(mentions)) {
      before = undefined;
      continue;
    }
    const prior = other.size;
    for (const term of other) if (mentions(term)) other.delete(term);
    if (prior === other.size) before ??= row.id;
    else before = undefined;
  }
  return { anchor, next, before };
}

// A short question can name the document in one reply and the place it was
// amended in the next. Segment the two sources: the same compound in a longer
// question need not have the same ICU word boundaries as in the original.
function splitAnchor(query, first, second) {
  const read = createHanWordReader();
  const question = normalize(query), left = normalize(first), right = normalize(second);
  const terms = text => new Set(read(text).map(lexicalText).filter(word => /\p{L}.*\p{L}/u.test(word)));
  let subject;
  for (const word of terms(left)) {
    if ((!subject || word.length > subject.length) && question.includes(word) && !right.includes(word)) subject = word;
  }
  if (!subject) return;
  const rest = question.replaceAll(subject, ' ');
  for (const word of terms(right)) {
    if (rest.includes(word) && !left.includes(word)) return subject;
  }
}

// Only the current writer's active records can link consecutive replies. Never
// bridge a hidden/replaced turn or infer a decision from the neighbouring text.
export function episodeContext(query, ranked, rows, turns, end, diaryText, onlyHit, proof) {
  if (!ranked.length || end < 2) return;
  const cues = phrases(query);
  // Moving an already consecutive pair does nothing. A split match requires
  // two non-overlapping multi-character words from the Han index.
  const canReorder = onlyHit && ranked.length > 2 && /\p{Script=Han}{2}.*\p{Script=Han}{2}/su.test(query);
  const canLink = proof && /\p{Script=Han}{2}/u.test(query);
  if (!cues.size && !canReorder && !canLink) return;
  // For short questions rule out obvious misses before parsing a whole chapter.
  // Longer queries use one segmentation pass, never a scan per query term.
  const literals = cues.size <= 8 ? [...cues] : undefined;
  const available = new Map(), excerpts = [];
  for (const row of rows) {
    if (row.kind === 'story_diary' && row.origin === 'source' && !row.pinned && !row.textEdited &&
        row.id === 'turn:' + row.sourceId && !row.interpretation) available.set(row.sourceId, row);
    if (canReorder && row.sourceId === ranked[0].sourceId && row.origin === 'source' && !row.edited && !row.pinned &&
        row.sourceMessageId === row.sourceId + ':assistant' && row.id.startsWith('excerpt:' + row.sourceId + ':'))
      excerpts.push(row);
  }
  function original(index) {
    const turn = turns[index], row = available.get(turn.id);
    if (!row || !turn.settled || turn.pendingArchive || row.revision !== turn.revision ||
        row.text !== diaryText(turn)) return;
    return row;
  }
  const hits = new Set(ranked.map(row => row.id));
  let best = 0, focus;
  for (let index = 0; cues.size && index < end; index++) {
    if (!hits.has('turn:' + turns[index].id)) continue;
    const row = original(index);
    if (!row) continue;
    const { text } = visible(proof, row, turns[index]);
    if (literals) {
      const raw = normalize(text);
      if (!literals.some(term => raw.includes(term))) continue;
    }
    const reply = prose(text);
    let score = 0;
    for (const cue of phrases(reply)) if (cues.has(cue)) score++;
    if (score === best) {
      focus = undefined;
      if (best === cues.size) break; // A phrase alone cannot separate two complete matches.
    } else if (score > best) {
      best = score;
      focus = { index, row, reply };
    }
  }
  if (canLink) {
    const pair = jointEpisode(query, ranked, turns, end, original, hits, focus, proof);
    if (pair) return pair;
  }
  // Only promote an existing, lower-ranked hit. Never resolve a tied phrase
  // by rank, mint a new hit from one word, or cross an intervening floor.
  if (!best && canReorder) {
    const index = turns.findIndex(turn => turn.id === ranked[0].sourceId);
    if (index < 0 || index + 1 >= end) return;
    const row = original(index);
    if (!row || !hits.has(row.id)) return;
    focus = { index, row, reply: prose(visible(proof, row, turns[index]).text), rank: ranked.findIndex(hit => hit.id === row.id) };
  }
  if (!focus || focus.index + 1 >= end) return;
  const next = original(focus.index + 1);
  if (!next || next.cycle !== focus.row.cycle) return;
  if (!best && ranked.findIndex(hit => hit.id === next.id) <= focus.rank + 1) return;
  const reply = prose(visible(proof, next, turns[focus.index + 1]).text);
  const shared = phrases(focus.reply, true), asked = phrases(query, true);
  for (const term of phrases(reply, true)) {
    if (!shared.has(term) || asked.has(term)) continue;
    if (!best) {
      const subject = splitAnchor(query, focus.reply, reply);
      if (!subject) return;
      // A diary and its literal quotations are one answer, not competing
      // witnesses. A title or an interpretation alone cannot establish this.
      const copies = new Set();
      const originalText = turns[focus.index].text;
      const originalReply = excerpts.length && prose(originalText);
      for (const row of excerpts) {
        const quote = row.quote ?? row.text;
        if (row.cycle === focus.row.cycle && row.revision === focus.row.revision &&
            row.originalText === originalText && originalReply.includes(quote) && focus.reply.includes(quote) && normalize(quote).includes(subject))
          copies.add(row.id);
      }
      if (ranked.slice(0, focus.rank).some(hit => !copies.has(hit.id)) || !onlyHit(subject, focus.row.id, copies)) return;
      if (copies.size) return { anchor: focus.row, next, copies };
    }
    return { anchor: focus.row, next };
  }
}

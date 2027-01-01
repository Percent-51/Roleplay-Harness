import { estimateHistoryTokens } from '../../agent-tavern-runtime/history-compaction.mjs';

// Positions belong to one delivered excerpt. Never concatenate separate speakers or channels.
function* pairs(text) {
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    let offset = match.index;
    let previous;
    for (const char of match[0]) {
      if (previous) yield { term: previous + char, start: offset - previous.length, end: offset + char.length };
      previous = char;
      offset += char.length;
    }
  }
}

function* sentences(text) {
  for (const [sentence] of text.matchAll(/[^。！？\n]+(?:[。！？\n]+[”’」』]*)?|[。！？\n]+[”’」』]*/gu)) yield sentence;
}

function* windows(text, overlap = 0) {
  if (text.length <= 128) {
    yield text;
    return;
  }
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i += 128) {
    yield chars.slice(i, i + 128 + overlap).join('');
    if (i + 128 + overlap >= chars.length) break;
  }
}

function* segments(text) {
  // Earlier projections and trials keep their original segmentation.
  for (const [part] of text.matchAll(/[^。！？；\n]+[。！？；\n]*|[。！？；\n]+/gu)) yield* windows(part);
}

const clueDistance = 12;

function cooccurs(anchors, text, reversed = false) {
  const prior = [];
  for (const item of pairs(text)) {
    const locations = anchors.get(item.term);
    if (!locations) continue;
    while (prior.length && item.start - prior[0].start > clueDistance) prior.shift();
    for (const left of prior) {
      if (left.end > item.start || new Set(left.term + item.term).size < 4) continue;
      // Both position lists are in source order. Do not compare every pair
      // of occurrences in a long, repetitive speech.
      const earlier = reversed ? locations : anchors.get(left.term);
      const later = reversed ? anchors.get(left.term) : locations;
      let i = 0;
      for (const a of earlier) {
        while (i < later.length && later[i].start < a.end) i++;
        if (i === later.length) break;
        if (later[i].start - a.start <= clueDistance) return true;
      }
    }
    prior.push(item);
  }
  return false;
}

function* stimuli(current, remaining = 512) {
  for (const { excerpt } of current) {
    if (remaining <= 0) break;
    const anchors = new Map();
    for (const item of pairs(excerpt.slice(0, remaining))) {
      if (!anchors.has(item.term)) anchors.set(item.term, []);
      anchors.get(item.term).push(item);
    }
    remaining -= excerpt.length;
    if (anchors.size >= 2) yield anchors;
  }
}

// Keep separate anchors for every perception. Use the same two independent
// clues, in order and close together, for the index probe and the original.
export function memoryClues(current, full = false) {
  const inputs = full ? current : current.slice(-16);
  const width = full ? Infinity : Math.floor(512 / inputs.length);
  const perceptions = inputs.map(({ excerpt }) => ({ excerpt: excerpt.slice(-width).toLowerCase() }));
  return [...stimuli(perceptions, full ? Infinity : 512)].map(anchors => ({
    terms: [...anchors.keys()],
    matches: text => cooccurs(anchors, text.toLowerCase()),
  }));
}

// A name at the door and an arrangement at the end of the same performance
// can be far apart. Proximity is required in the question, not in that
// answer. Four distinct characters also rule out overlapping hits there.
export function recallsPerformance(question, performance) {
  const terms = new Set();
  for (const { term } of pairs(performance.toLowerCase())) terms.add(term);
  const nearby = [];
  for (const item of pairs(question.toLowerCase())) {
    if (!terms.has(item.term)) continue;
    while (nearby.length && item.start - nearby[0].start > 12) nearby.shift();
    if (nearby.some(left => left.end <= item.start && new Set(left.term + item.term).size === 4)) return true;
    nearby.push(item);
  }
  return false;
}

export function matchesExperience(current, excerpt) {
  for (const anchors of stimuli(current)) if (cooccurs(anchors, excerpt)) return true;
  return false;
}

// Only local encounters can try the same two intact terms in the opposite order.
export function matchesReorderedClues(current, excerpt) {
  for (const anchors of stimuli(current)) if (cooccurs(anchors, excerpt, true)) return true;
  return false;
}

const commonTermLimit = 16;

function indexPersonal(blocks) {
  const actors = new Map();
  let nextId = 0;
  for (const { kind, text, audience } of blocks) {
    if (kind !== 'material' || !Array.isArray(audience) || audience.length !== 1) continue;
    const actor = audience[0];
    if (!actors.has(actor)) actors.set(actor, new Map());
    const postings = actors.get(actor);
    for (const excerpt of segments(text)) {
      const segment = { id: nextId++, excerpt };
      for (const term of new Set(Array.from(pairs(excerpt), p => p.term))) {
        if (!postings.has(term)) postings.set(term, []);
        const list = postings.get(term);
        if (list?.length === commonTermLimit) postings.set(term, null);
        else list?.push(segment);
      }
    }
  }
  return (viewer, current) => {
    const postings = actors.get(viewer);
    if (!postings) return [];
    const hits = new Map();
    let checks = 0;
    for (const anchors of stimuli(current)) {
      const candidates = new Map();
      for (const term of anchors.keys()) {
        const list = postings.get(term);
        if (!list) { anchors.delete(term); continue; }
        for (const segment of list) candidates.set(segment, (candidates.get(segment) ?? 0) + 1);
      }
      for (const [segment, count] of [...candidates].sort((a, b) => b[1] - a[1])) {
        if (count < 2 || hits.has(segment.id)) continue;
        if (++checks > 64) return [...hits.values()];
        if (cooccurs(anchors, segment.excerpt)) hits.set(segment.id, segment);
        if (hits.size === 4) return [...hits.values()];
      }
    }
    return [...hits.values()];
  };
}

function prefix(items) {
  const rows = [];
  let remaining = 4096;
  for (const row of items) {
    if (row.text.length <= remaining) {
      rows.push(row);
      remaining -= row.text.length;
      continue;
    }
    if (row.text.length > 4096) {
      for (const text of segments(row.text)) {
        if (text.length > remaining) break;
        rows.push({ kind: row.kind, text });
        remaining -= text.length;
      }
    }
    return { rows, partial: true };
  }
  return { rows, partial: false };
}

// A character can have the ID "cast". The shared directory must be distinct
// from both that person's grants and the public directory.
export const castScope = Symbol('cast');

function readerScopes(index, viewer) {
  const scopes = [index.get('public')];
  if (viewer === 'public') return scopes;
  if (viewer !== 'player' && viewer !== castScope && index.has(castScope)) scopes.push(index.get(castScope));
  scopes.push(index.get(viewer));
  return scopes;
}

export function compileRetrieval(blocks, byViewer) {
  const initial = new Map(Array.from(byViewer, ([id, rows]) => [id, prefix(rows)]));
  const retrieve = indexPersonal(blocks);
  const sourceScope = Object.freeze({ partial: [...initial.values()].some(group => group.partial) });
  return { retrieve, sourceScope, projection(viewer) {
    const scopes = readerScopes(initial, viewer);
    return { rows: scopes.flatMap(s => s.rows), partial: scopes.some(s => s.partial) };
  } };
}

// Index each shared grant just once, never the union of people's private material.
export function compileTheatreSources(byViewer, phrases) {
  const directories = new Map();
  const lowerBound = text => phrases && text.length > 128 ? estimateHistoryTokens(text) : 0;
  for (const [viewer, rows] of byViewer) {
    const postings = new Map();
    const pieces = [], spans = [];
    let length = 0;
    for (const row of rows) {
      Object.freeze(row);
      length += row.text.length;
      const rowMinimum = lowerBound(row.text);
      let offset = 0;
      for (const text of phrases ? sentences(row.text) : segments(row.text)) {
        // Compute a lower bound once, not on every hit in a huge unbroken
        // passage. Final admission still measures the entire request.
        const minimum = text === row.text ? rowMinimum : lowerBound(text);
        // A semicolon separates search clues, not the terms of the rule
        // the reader must see. Both sides point back to the same sentence.
        const clauses = phrases && text.includes('；') ? Object.freeze(text.split(/(?<=；)/u)) : undefined;
        const piece = Object.freeze({ row, offset, text, minimum, rowMinimum, clauses });
        pieces.push(piece);
        offset += text.length;
        // Search a bounded window, but hand over the original sentence. An
        // anchor at the last position can reach a second pair up to four
        // UTF-16 units wide. The overlap never crosses a sentence or grant.
        for (const clause of clauses ?? [text]) {
          const parts = phrases ? windows(clause.toLowerCase(), clueDistance + 4) : [clause.toLowerCase()];
          for (const part of parts) {
            const span = { piece, part };
            if (phrases) spans.push(span);
            for (const term of new Set(Array.from(pairs(part), p => p.term))) {
              if (!postings.has(term)) postings.set(term, []);
              postings.get(term).push(span);
            }
          }
        }
      }
    }
    // Only ambiguous bigrams need a more selective posting. Build it once per
    // audience, not once per reader or turn. No cross-sentence joins.
    for (const span of spans) {
      for (const phrase of new Set(phrases(span.part))) {
        if (![...pairs(phrase)].every(({ term }) => postings.get(term)?.length > commonTermLimit)) continue;
        if (!postings.has(phrase)) postings.set(phrase, []);
        postings.get(phrase).push(span);
      }
    }
    const scope = Object.freeze({ length, pieces: Object.freeze(pieces), resident: !prefix(rows).partial });
    directories.set(viewer, { scope, postings });
  }
  return (viewer, current, budget) => {
    const grants = readerScopes(directories, viewer);
    const available = budget && !budget.countTokens ? budget.contextWindow - budget.maxTokens : Infinity;
    // Two nearby clues must occur within one delivered excerpt and one
    // source segment. Never join a player's thought to a spoken question.
    const lists = [];
    for (const { excerpt } of current) {
      const anchors = new Map();
      for (const item of pairs(excerpt.toLowerCase())) {
        if (!anchors.has(item.term)) anchors.set(item.term, []);
        anchors.get(item.term).push(item);
      }
      const precise = phrases && new Set(phrases(excerpt.toLowerCase()));
      for (const { postings } of grants) {
        if (precise) for (const term of precise) {
          const list = postings.get(term);
          if (list) lists.push({ list, anchors });
        }
        const hits = [...anchors.keys()].map(term => postings.get(term)).filter(Boolean);
        if (hits.length >= 2) for (const list of hits) lists.push({ list, anchors });
      }
    }
    lists.sort((a, b) => a.list.length - b.list.length);
    // Deliberate reading can follow even one short name. Walk the actual
    // authorized postings lazily, including the middle of a frequent list.
    function* lookup(group) {
      const hits = [];
      for (const { postings } of grants) for (const term of group.terms) {
        const list = postings.get(term);
        if (list) hits.push(list);
      }
      const seen = new Set();
      for (const list of hits.sort((a, b) => a.length - b.length)) for (const { piece } of list) {
        if (seen.has(piece) || piece.minimum > available) continue;
        seen.add(piece);
        if (piece.clauses ? piece.clauses.some(group.matches) : group.matches(piece.text)) yield piece;
      }
    }
    return { scopes: grants.map(grant => grant.scope), lookup, *related(common) {
      const seen = new Set();
      for (const { list, anchors } of lists) {
        if ((list.length > commonTermLimit) !== common) continue;
        // For a ubiquitous clue inspect both ends, not the entire directory.
        const candidates = common ? [...list.slice(0, commonTermLimit), ...list.slice(-commonTermLimit)] : list;
        for (const { piece, part } of candidates) {
          if (seen.has(piece) || piece.minimum > available || !cooccurs(anchors, part)) continue;
          seen.add(piece);
          yield piece;
        }
      }
    } };
  };
}

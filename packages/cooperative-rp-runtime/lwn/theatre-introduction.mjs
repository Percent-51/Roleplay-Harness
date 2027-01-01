import { isDeepStrictEqual } from 'node:util';
import { fitsContent } from './continuity.mjs';
import { foregroundScene } from './experience.mjs';
import { checkGuestReceipt, guestPointer, introductionGrants } from './guest-witness.mjs';
import { atThreshold, nearbyPages } from './theatre-portraits.mjs';
import { originalPassage } from './theatre-prose.mjs';
import { stageCrossingReader } from './theatre-stage.mjs';
import { requireLwn } from './work.mjs';

function exact(turn, excerpt) {
  if (!excerpt?.trim() || !excerpt.isWellFormed()) return;
  const { narrativeText: story, revision, turnNumber, trace } = turn;
  const start = story.indexOf(excerpt);
  if (start < 0 || start !== story.lastIndexOf(excerpt)) return;
  return { turnNumber, revision, requestId: trace.submitRequestId, start, excerpt };
}

// Like a main portrait, a second quotation reserves its paragraph against
// being assigned to a different person. Other paragraphs remain available.
export function previousIntroduction(store, branch, read, page, quote) {
  const ids = introductionGrants(store, branch, page.turnNumber);
  if (!ids.length) return;
  const span = exact(page, originalPassage(page.narrativeText, quote));
  if (!span) return { blocked: true };
  const end = span.start + span.excerpt.length;
  const pieces = [...page.narrativeText.matchAll(/[^\r\n\u2028\u2029]+/gu)]
    .filter(row => row.index < end && span.start < row.index + row[0].length);
  let owner;
  for (const n of ids) {
    const grant = read(n);
    if (!grant) return { blocked: true };
    const data = grant.trace.lwn;
    const contact = data.guestContact;
    const lines = contact?.also?.filter(p => p.turnNumber === page.turnNumber);
    requireLwn(contact?.private && contact.origin.grantTurn === n && lines?.length
      && guestPointer(store, branch.branchId, contact, n).direct === n, 'LWN_STALE_SOURCE');
    checkGuestReceipt(data, contact, store.readTurnState({ branchId: branch.branchId, turnNumber: n })?.locationId);
    let touched = false, inside = false;
    for (const line of lines) {
      requireLwn(isDeepStrictEqual(line, exact(page, line.excerpt)), 'LWN_STALE_SOURCE');
      const until = line.start + line.excerpt.length;
      if (!pieces.some(p => p.index < until && line.start < p.index + p[0].length)) continue;
      touched = true;
      if (span.start >= line.start && end <= until) inside = true;
    }
    if (!touched) continue;
    if (owner || !inside) return { blocked: true };
    owner = { contact, grant };
  }
  return owner;
}

// This is evidence from the same encounter, not a second address, a
// player perception or an invitation to search the whole branch.
export function openingLines(ports, branch, read, first, meeting, saved, view, quotes) {
  const { store, budget } = ports;
  const { id, turnNumber, origin } = meeting;
  const fresh = !saved;
  let rows = saved;
  if (fresh) {
    if (!quotes?.length) return;
    const pages = nearbyPages(view, turnNumber);
    rows = [];
    for (const quote of quotes) {
      if (!quote.trim() || !quote.isWellFormed() || first.narrativeText.includes(quote)) return;
      const matches = pages.filter(p => p.story.includes(quote));
      if (matches.length !== 1) return;
      const [seen] = matches;
      const page = read(seen.turnNumber);
      if (!page) return;
      requireLwn(page.narrativeText === seen.story && page.inputText === seen.input, 'LWN_STALE_SOURCE');
      const span = exact(page, quote);
      if (!span || rows.some(p => p.turnNumber === span.turnNumber && p.start < span.start + span.excerpt.length
        && span.start < p.start + p.excerpt.length)) return;
      rows.push(span);
    }
    rows.sort((a, b) => a.turnNumber - b.turnNumber || a.start - b.start);
  }
  requireLwn(Array.isArray(rows) && rows.length && rows.every((p, i) => {
    const previous = rows[i - 1];
    return Number.isSafeInteger(p.turnNumber) && p.turnNumber > 0 && p.turnNumber < origin.grantTurn && p.turnNumber !== turnNumber
      && (!previous || p.turnNumber > previous.turnNumber
        || p.turnNumber === previous.turnNumber && p.start >= previous.start + previous.excerpt.length);
  }), 'LWN_STALE_SOURCE');
  const pages = Map.groupBy(rows, p => p.turnNumber);
  const lo = Math.min(turnNumber, rows[0].turnNumber);
  const hi = Math.max(turnNumber, rows.at(-1).turnNumber);
  const location = foregroundScene(first.trace.lwn).page.locationId;
  const crossing = stageCrossingReader(ports, branch);
  function proof() {
    const originals = [];
    for (let n = lo; n <= hi; n++) {
      const page = read(n);
      if (!page) return;
      const data = page.trace.lwn;
      const front = foregroundScene(data);
      if (!front || front.sight || front.page.whileWaiting || data.guestContact || data.guestContacts) return;
      const state = store.readTurnState({ branchId: branch.branchId, turnNumber: n });
      requireLwn(state.locationId === front.page.locationId, 'LWN_STALE_SOURCE');
      // Only the final published doorstep can be carried into a confirmed
      // stop. An older page of the journey is not the same encounter.
      if (state.locationId !== location) {
        if (n !== lo || n >= turnNumber) return;
        const next = read(n + 1);
        if (!next || !atThreshold(next.trace.lwn.sources[0], state, location, page.revision)) return;
        originals.push(crossing(n + 1));
      } else if (state.lwnStop?.inTransit) return;
      for (const line of pages.get(n) ?? []) {
        requireLwn(isDeepStrictEqual(line, exact(page, line.excerpt)), 'LWN_STALE_SOURCE');
        if (fresh) {
          if (guestPointer(store, branch.branchId, { id: 'guest:theatre:' + n, turnNumber: n }, branch.state.turn).prior
            || previousIntroduction(store, branch, read, page, line.excerpt)) return;
        } else requireLwn(introductionGrants(store, branch, n).includes(origin.grantTurn), 'LWN_STALE_SOURCE');
      }
      originals.push(page);
    }
    return originals;
  }
  const original = proof();
  if (!original) return;
  let applied;
  const before = rows.filter(p => p.turnNumber < turnNumber);
  const after = rows.filter(p => p.turnNumber > turnNumber);
  const surround = (middle, project) => [...before.map(project), ...middle, ...after.map(project)];
  function include(packet, content) {
    const body = JSON.parse(content);
    const own = row => ({ author: id, relation: 'own', kind: 'performance', excerpt: row.excerpt });
    const firstMeeting = surround(body.firstMeeting, own);
    const enriched = JSON.stringify({ ...body, firstMeeting });
    if (!fitsContent(packet, enriched, budget)) return content;
    if (fresh) meeting.also = rows;
    applied = firstMeeting;
    return enriched;
  }
  function turns(lines, main) {
    requireLwn(isDeepStrictEqual(lines, applied), 'LWN_STALE_SOURCE');
    return surround(main, row => row.turnNumber);
  }
  return { include, turns, verify() {
    if (applied) requireLwn(isDeepStrictEqual(original, proof()), 'LWN_STALE_SOURCE');
  } };
}

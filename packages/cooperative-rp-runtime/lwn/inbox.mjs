import { requireLwn } from './work.mjs';
import { hasExchange } from './experience.mjs';

// One fresh page per reader. A gap is resolved by the branch pointer, never
// by searching page after page for the next turn the actor might have heard.
export function receiptPage(store, branchId, viewer) {
  let page = new Map();
  return {
    get(n) {
      if (!page.has(n)) {
        const rows = store.readRecentTurns({ branchId, beforeTurn: n + 1, limit: 16 });
        page = new Map(rows.map(turn => [turn.turnNumber, turn]));
      }
      const turn = page.get(n);
      requireLwn(turn?.branchId === branchId && turn.turnNumber === n, 'LWN_STALE_SOURCE');
      return turn;
    },
    adjacent(n) {
      const turn = page.get(n);
      if (!turn || turn.hiddenFromContext || !turn.actorResponses.some(a => a.actorId === viewer)) return;
      requireLwn(turn.branchId === branchId && turn.trace?.lwn, 'LWN_STALE_SOURCE');
      return { prior: n, direct: hasExchange(turn.trace.lwn, viewer) ? n : undefined };
    },
  };
}

// A pointer names a receipt, not a range of turns. In particular the next
// lookup is just before that receipt, never just before the previous lookup.
export function readInbox({ head, excluded, locate, receipt, add, page }) {
  let cutoff = head;
  let exchangeTurn, pendingDirect, verifiedExchange;
  while (cutoff > 0) {
    const adjacent = page?.adjacent(cutoff);
    const { prior, direct } = adjacent ?? locate(cutoff);
    if (!adjacent) pendingDirect = direct;
    else if (pendingDirect !== null) {
      requireLwn((pendingDirect === prior) === (direct === prior), 'LWN_STALE_SOURCE');
    }
    if (prior === direct) pendingDirect = null;
    if (prior === undefined) break;
    requireLwn(Number.isSafeInteger(prior) && prior > 0 && prior <= cutoff, 'LWN_STALE_SOURCE');
    const row = receipt(prior, prior === direct, cutoff, page?.get(prior));
    // Stop at a hidden receipt. Keep only a more recent exchange that we
    // already visited on this reader's chain, never a pointer across the gap.
    if (!row) return { hidden: prior, exchangeTurn: verifiedExchange };
    if (cutoff === head) exchangeTurn = direct;
    if (prior === exchangeTurn && prior === direct) verifiedExchange = prior;
    if (!excluded.has(prior) && !add(row)) return { limited: true, exchangeTurn };
    cutoff = prior - 1;
  }
  return { exchangeTurn };
}

/**
 * Viewport-driven, deduplicated, concurrency-throttled lazy cover loader for
 * large ST / AT work libraries (library.readCover).
 * Never fires a storm of cover requests for off-screen cards when opening a 40+ work library.
 */

const LAZY_COVER_RUNTIMES = new Set(['sillytavern', 'agent-tavern']);

export function needsLazyCover(card) {
  if (!card || typeof card !== 'object') return false;
  const runtimeId = card.runtimeId || (card.systemId === 'st' ? 'sillytavern' : card.systemId);
  if (!LAZY_COVER_RUNTIMES.has(runtimeId)) return false;
  if (!card.workId) return false;
  if (card._hasBackendCoverUrl || card._coverResolved) return false;
  return true;
}

export function createLazyCoverLoader({
  readCover,
  concurrency = 3,
  onCoverLoaded = () => {},
  onCoverMissing = () => {}
} = {}) {
  const loaded = new Map(); // key -> string | null
  const inFlight = new Set();
  const queuedKeys = new Set();
  const queue = [];
  let activeCount = 0;
  let observer = null;
  let generation = 0;

  function keyOf(card) {
    const runtimeId = card?.runtimeId || (card?.systemId === 'st' ? 'sillytavern' : card?.systemId) || '';
    return runtimeId && card?.workId ? `${runtimeId}::${card.workId}` : '';
  }

  function pump() {
    while (activeCount < concurrency && queue.length > 0) {
      const item = queue.shift();
      if (!item) continue;
      const { card, key, gen } = item;
      queuedKeys.delete(key);
      if (gen !== generation) continue;
      if (loaded.has(key) || inFlight.has(key)) continue;
      inFlight.add(key);
      activeCount += 1;
      const runtimeId = card.runtimeId || (card.systemId === 'st' ? 'sillytavern' : card.systemId);
      Promise.resolve()
        .then(() => readCover({ runtimeId, workId: card.workId }))
        .then((res) => {
          if (gen !== generation) return;
          const url = typeof res?.coverUrl === 'string' && res.coverUrl.trim() ? res.coverUrl : null;
          loaded.set(key, url);
          card._coverResolved = true;
          if (url) {
            card._hasBackendCoverUrl = true;
            onCoverLoaded(card, url);
          } else {
            onCoverMissing(card, null);
          }
        })
        .catch((err) => {
          if (gen !== generation) return;
          const code = String(err?.code || '');
          if (code === 'LIBRARY_WORK_NOT_FOUND' || code === 'DESKTOP_02_NOT_FOUND' || err?.unsupported) {
            loaded.set(key, null);
            card._coverResolved = true;
          }
          onCoverMissing(card, err);
        })
        .finally(() => {
          inFlight.delete(key);
          activeCount = Math.max(0, activeCount - 1);
          pump();
        });
    }
  }

  function requestCards(cards) {
    if (typeof readCover !== 'function' || !Array.isArray(cards) || !cards.length) return 0;
    let added = 0;
    for (const card of cards) {
      if (!needsLazyCover(card)) continue;
      const key = keyOf(card);
      if (!key) continue;
      if (loaded.has(key)) {
        const cached = loaded.get(key);
        card._coverResolved = true;
        if (cached) {
          card._hasBackendCoverUrl = true;
          onCoverLoaded(card, cached);
        }
        continue;
      }
      if (inFlight.has(key) || queuedKeys.has(key)) continue;
      queuedKeys.add(key);
      queue.push({ card, key, gen: generation });
      added += 1;
    }
    if (added > 0) pump();
    return added;
  }

  function observeContainer(container, { selector = '[data-card-id]', getCardById, root = null, rootMargin = '220px 0px', fallbackBatchSize = 12 } = {}) {
    disconnect();
    if (!container || typeof getCardById !== 'function') return;
    const nodes = [...container.querySelectorAll(selector)];
    if (!nodes.length) return;

    if (typeof globalThis.IntersectionObserver === 'function') {
      const targetMap = new WeakMap();
      observer = new globalThis.IntersectionObserver((entries) => {
        const visibleCards = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const card = targetMap.get(entry.target);
          observer?.unobserve(entry.target);
          if (card && needsLazyCover(card)) visibleCards.push(card);
        }
        if (visibleCards.length) requestCards(visibleCards);
      }, { root: root || null, rootMargin, threshold: 0.01 });

      for (const node of nodes) {
        const cid = node.getAttribute('data-card-id');
        const card = cid ? getCardById(cid) : null;
        if (!card || !needsLazyCover(card)) continue;
        targetMap.set(node, card);
        observer.observe(node);
      }
      return;
    }

    // Fallback when IntersectionObserver is unavailable: only request initial visible slice.
    const initial = [];
    for (const node of nodes) {
      const cid = node.getAttribute('data-card-id');
      const card = cid ? getCardById(cid) : null;
      if (card && needsLazyCover(card)) {
        initial.push(card);
        if (initial.length >= fallbackBatchSize) break;
      }
    }
    if (initial.length) requestCards(initial);
  }

  function disconnect() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function reset() {
    disconnect();
    generation += 1;
    queue.length = 0;
    queuedKeys.clear();
    inFlight.clear();
    loaded.clear();
  }

  return Object.freeze({
    requestCards,
    observeContainer,
    disconnect,
    reset,
    dispose: reset,
    get cachedCount() { return loaded.size; },
    get inFlightCount() { return inFlight.size; }
  });
}

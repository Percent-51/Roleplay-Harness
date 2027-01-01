/**
 * Mobile long-session 5-floor iframe panel virtualizer with locked height on eviction.
 * Keeps at most MAX_LIVE_PANELS per-floor panels live in Android WebView to prevent OOM
 * while locking measured container minHeight before unmounting to eliminate scroll jumps.
 */
export const DEFAULT_MAX_LIVE_PANELS = 5;

export function createMobilePanelVirtualizer({
  maxLivePanels = DEFAULT_MAX_LIVE_PANELS,
  rootMargin = '400px 0px',
  defaultHeight = 160,
  disposeHandle = handle => handle?.unmount?.(),
} = {}) {
  let activeMaxLivePanels = maxLivePanels;
  const heightCache = new Map();
  let observer = null;
  let activeScrollRoot = null;
  let scrollHandler = null;
  let scrollRaf = null;
  let layoutRetryHandle = null;
  let layoutRetryIsRaf = false;
  let layoutResizeObserver = null;
  let slots = new Map();
  let observedTargets = new Map();
  let generation = 0;
  let listenerEpoch = 0;
  let tick = 0;
  let viewportDirty = false;
  let viewportWork = null;

  function floorNode(entry) {
    if (entry?.visibilityTarget && entry.visibilityTarget.isConnected) return entry.visibilityTarget;
    return entry?.container || null;
  }

  function slotNode(entry) {
    if (entry?.container && entry.container.isConnected) return entry.container;
    return floorNode(entry);
  }

  function observeEntry(entry) {
    const target = entry?.visibilityTarget || entry?.container;
    if (!observer || !target) return;
    let bucket = observedTargets.get(target);
    if (!bucket) {
      bucket = new Set();
      observedTargets.set(target, bucket);
      observer.observe(target);
    }
    bucket.add(entry);
    entry.observedNode = target;
  }

  function unobserveEntry(entry) {
    const target = entry?.observedNode;
    if (!target) return;
    entry.observedNode = null;
    const bucket = observedTargets.get(target);
    if (!bucket) return;
    bucket.delete(entry);
    if (bucket.size === 0) {
      observedTargets.delete(target);
      observer?.unobserve(target);
    }
  }

  function parseVerticalMargin(marginStr) {
    const m = /^(-?\d+(?:\.\d+)?)px/.exec(String(marginStr || '').trim());
    return m ? Number(m[1]) : 400;
  }

  function computeViewportMetrics(entry) {
    const root = activeScrollRoot;
    const floorEl = floorNode(entry);
    const slotEl = slotNode(entry);
    if (!root || !floorEl || !floorEl.isConnected || typeof root.getBoundingClientRect !== 'function' || typeof floorEl.getBoundingClientRect !== 'function') {
      return { visible: Boolean(entry?.visible), inView: false, slotInView: false, fullyVisible: false, bottom: Number.POSITIVE_INFINITY, distance: Number.POSITIVE_INFINITY };
    }
    const r = root.getBoundingClientRect();
    const fb = floorEl.getBoundingClientRect();
    if (r.height <= 0) return { visible: Boolean(entry?.visible), inView: false, slotInView: false, fullyVisible: false, bottom: Number.POSITIVE_INFINITY, distance: Number.POSITIVE_INFINITY };
    const margin = parseVerticalMargin(rootMargin);
    const inBand = fb.bottom >= (r.top - margin) && fb.top <= (r.bottom + margin);
    const b = (slotEl && slotEl !== floorEl && typeof slotEl.getBoundingClientRect === 'function')
      ? slotEl.getBoundingClientRect()
      : fb;
    const hasBox = b.height > 0 && Number.isFinite(b.top) && Number.isFinite(b.bottom);
    const slotInView = hasBox ? (b.bottom > r.top && b.top < r.bottom) : (fb.bottom > r.top && fb.top < r.bottom);
    const inView = hasBox ? slotInView : (fb.bottom > r.top && fb.top < r.bottom);
    const rootCenter = (r.top + r.bottom) / 2;
    const targetBox = hasBox ? b : fb;
    const elCenter = (targetBox.top + targetBox.bottom) / 2;
    const distance = (targetBox.top <= rootCenter && targetBox.bottom >= rootCenter) ? 0 : Math.abs(elCenter - rootCenter);
    const fullyVisible = targetBox.top >= r.top && targetBox.bottom <= r.bottom;
    return { visible: inBand, inView, slotInView, bottom: targetBox.bottom, distance, fullyVisible };
  }

  function measureHeight(entry) {
    const iframe = entry.container?.querySelector?.('iframe, webview');
    const h = entry.container?.offsetHeight || iframe?.offsetHeight || parseFloat(iframe?.style?.height) || 0;
    if (Number.isFinite(h) && h >= 40) {
      heightCache.delete(entry.slotKey);
      heightCache.set(entry.slotKey, Math.round(h));
      if (heightCache.size > 1024) heightCache.delete(heightCache.keys().next().value);
    }
    return heightCache.get(entry.slotKey) || defaultHeight;
  }

  function renderHibernatedPlaceholder(entry, locked = heightCache.get(entry.slotKey) || defaultHeight) {
    if (entry.container) {
      entry.container.style.minHeight = `${locked}px`;
      entry.container.dataset.panelHibernated = '1';
      if (!entry.container.querySelector('.m-panel-hibernated')) {
        const doc = entry.container.ownerDocument;
        const tip = doc.createElement('div');
        tip.className = 'm-panel-hibernated';
        tip.style.cssText = 'display:flex;align-items:center;justify-content:center;min-height:48px;padding:10px 12px;border-radius:10px;font-size:12px;opacity:0.72;border:1px dashed currentColor;';
        tip.textContent = '已折叠旧楼面板 · 滑回此处自动恢复';
        entry.container.replaceChildren(tip);
      }
    }
  }

  async function evictEntry(entry) {
    if (entry.container?.querySelector('[data-fullscreen="true"]')) return;
    if (!entry.handle) return;
    const handle = entry.handle;
    entry.handle = null;
    entry.hasStageLease = false;
    const locked = measureHeight(entry);
    entry.container.style.minHeight = `${locked}px`;
    try { await disposeHandle(handle); } catch { /* ignore unmount error */ }
    if (slots.get(entry.slotKey) === entry) renderHibernatedPlaceholder(entry, locked);
  }

  function entryWeight(entry) {
    const domFrames = typeof entry?.container?.querySelectorAll === 'function'
      ? entry.container.querySelectorAll('iframe, webview').length
      : 0;
    const declared = Number.isInteger(entry?.frameCount) && entry.frameCount > 0 ? entry.frameCount : 1;
    return Math.max(1, domFrames || declared);
  }

  function countLiveFrames() {
    let total = 0;
    for (const entry of slots.values()) {
      if (entry.handle) total += entryWeight(entry);
    }
    return total;
  }

  function planViewport() {
    const keep = new Set();
    const candidates = [];
    let used = 0;
    const root = activeScrollRoot;
    const atEnd = root?.scrollTop > 0 && root.scrollHeight - root.clientHeight - root.scrollTop <= 1;
    for (const entry of slots.values()) {
      if (entry.handle && entry.container.querySelector('[data-fullscreen="true"]')) {
        keep.add(entry);
        used += entryWeight(entry);
        continue;
      }
      // Reading the box of every skipped descendant forces layout of every old floor.
      // Before the first observer report (and without IO), use exact geometry as before.
      if (!entry.handle && entry.observed && !entry.visible) continue;
      const metrics = computeViewportMetrics(entry);
      if (metrics.visible || entry.handle) candidates.push({ entry, ...metrics });
    }
    // Separate whole-floor wake (metrics.visible) from per-slot geometric priority
    // (slotInView / fullyVisible / distance) so LRU never keeps an off-screen slot
    // alive over an actually visible sibling slot on the same floor.
    candidates.sort((a, b) => Number(b.visible) - Number(a.visible)
      || Number(b.inView) - Number(a.inView)
      || Number(b.slotInView) - Number(a.slotInView)
      || (atEnd && a.inView && b.inView ? b.bottom - a.bottom : 0)
      || Number(b.fullyVisible) - Number(a.fullyVisible)
      || a.distance - b.distance || b.entry.lastUsed - a.entry.lastUsed);
    for (const { entry } of candidates) {
      const weight = entryWeight(entry);
      // A single oversized multi-frame floor still needs to be usable alone.
      if (used && used + weight > activeMaxLivePanels) continue;
      keep.add(entry);
      used += weight;
    }
    return keep;
  }

  async function reconcileViewport(currentGen) {
    const keep = planViewport();
    for (const entry of slots.values()) {
      if (currentGen !== generation) return;
      if (entry.handle && !keep.has(entry)) await evictEntry(entry);
    }
    for (const entry of keep) {
      if (currentGen !== generation || viewportDirty) return;
      if (entry.handle || entry.mounting || slots.get(entry.slotKey) !== entry || !entry.container?.isConnected) continue;
      const used = Number.isFinite(activeMaxLivePanels) ? countLiveFrames() : 0;
      if (used && used + entryWeight(entry) > activeMaxLivePanels) continue;
      delete entry.container.dataset.panelHibernated;
      entry.container.querySelector('.m-panel-hibernated')?.remove();
      entry.mounting = true;
      let handle;
      try {
        handle = await entry.mount(entry.container);
      } catch (error) {
        entry.mounting = false;
        if (currentGen !== generation || slots.get(entry.slotKey) !== entry || !entry.container?.isConnected) return;
        throw error;
      }
      entry.mounting = false;
      if (currentGen !== generation || slots.get(entry.slotKey) !== entry || !entry.container?.isConnected) {
        try { await disposeHandle(handle); } catch {}
        return;
      }
      entry.handle = handle || { unmount() {} };
      entry.hasStageLease = Boolean(handle?.hasStageLease === true);
      entry.hadFrame = Boolean(entry.container?.querySelector?.('iframe, webview'));
      entry.lastUsed = ++tick;
      if (entry.hadFrame && typeof globalThis.requestAnimationFrame === 'function') {
        const clearGen = currentGen;
        const containerRef = entry.container;
        globalThis.requestAnimationFrame(() => {
          if (clearGen === generation && entry.handle && containerRef?.isConnected) {
            containerRef.style.minHeight = '';
          }
        });
      } else {
        entry.container.style.minHeight = '';
      }
      // A mount can reveal more frames than its original declaration.
      const actual = entryWeight(entry);
      if (actual > entry.frameCount) {
        entry.frameCount = actual;
        if (used && used + actual > activeMaxLivePanels) viewportDirty = true;
      }
    }
  }

  // Scroll, intersection and data sync share one budget. A notification during
  // teardown or mount requests a fresh measurement instead of a competing pass.
  function requestViewport(currentGen) {
    if (currentGen !== generation) return;
    viewportDirty = true;
    const work = viewportWork ??= Promise.resolve().then(async () => {
      try {
        while (viewportDirty && currentGen === generation) {
          viewportDirty = false;
          await reconcileViewport(currentGen);
        }
      } finally {
        if (viewportWork === work) viewportWork = null;
      }
    });
    return work;
  }

  function clearLayoutRetry() {
    if (layoutRetryHandle !== null) {
      if (layoutRetryIsRaf && typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(layoutRetryHandle);
      } else {
        clearTimeout(layoutRetryHandle);
      }
      layoutRetryHandle = null;
      layoutRetryIsRaf = false;
    }
    if (layoutResizeObserver) {
      layoutResizeObserver.disconnect();
      layoutResizeObserver = null;
    }
  }

  function scheduleLayoutSettleRetry(root, boundEpoch) {
    if (!root || typeof root.getBoundingClientRect !== 'function') return;
    if (root.getBoundingClientRect().height > 0) {
      clearLayoutRetry();
      return;
    }
    const triggerIfReady = () => {
      if (boundEpoch !== listenerEpoch || activeScrollRoot !== root) {
        clearLayoutRetry();
        return;
      }
      const rect = root.getBoundingClientRect();
      if (rect && rect.height > 0) {
        clearLayoutRetry();
        void requestViewport(generation);
      }
    };
    if (layoutRetryHandle === null) {
      if (typeof globalThis.requestAnimationFrame === 'function') {
        layoutRetryIsRaf = true;
        layoutRetryHandle = globalThis.requestAnimationFrame(() => {
          layoutRetryHandle = null;
          layoutRetryIsRaf = false;
          triggerIfReady();
        });
      } else {
        layoutRetryIsRaf = false;
        layoutRetryHandle = setTimeout(() => {
          layoutRetryHandle = null;
          triggerIfReady();
        }, 32);
      }
    }
    const RO = globalThis.ResizeObserver;
    if (typeof RO === 'function' && !layoutResizeObserver) {
      layoutResizeObserver = new RO(() => triggerIfReady());
      try { layoutResizeObserver.observe(root); } catch { clearLayoutRetry(); }
    }
  }

  async function reset() {
    generation++;
    listenerEpoch++;
    viewportDirty = false;
    viewportWork = null;
    clearLayoutRetry();
    if (scrollRaf !== null) {
      clearTimeout(scrollRaf);
      scrollRaf = null;
    }
    if (activeScrollRoot && scrollHandler) {
      activeScrollRoot.removeEventListener('scroll', scrollHandler);
    }
    activeScrollRoot = null;
    scrollHandler = null;
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    observedTargets.clear();
    const entries = [...slots.values()];
    slots.clear();
    const handlesToDispose = [];
    for (const entry of entries) {
      entry.observedNode = null;
      if (entry.handle) {
        measureHeight(entry);
        handlesToDispose.push(entry.handle);
        entry.handle = null;
        entry.hasStageLease = false;
      }
    }
    if (handlesToDispose.length) {
      await Promise.allSettled(handlesToDispose.map((handle) => Promise.resolve().then(() => disposeHandle(handle))));
    }
  }

  async function sync({ scrollRoot, items = [] }) {
    if (activeScrollRoot && (!items.length || activeScrollRoot !== scrollRoot)) await reset();
    let currentGen = generation;
    const wanted = new Map(items.map(item => [item.slotKey, item]));
    let supersededInFlight = false;
    const evictedHandles = [];
    for (const [key, entry] of slots) {
      const next = wanted.get(key);
      const frameDetached = Boolean(
        !entry.hasStageLease &&
        entry.handle &&
        entry.hadFrame &&
        !entry.container?.querySelector?.('iframe, webview')
      );
      if (next && !frameDetached && next.container === entry.container && next.signature === entry.signature) continue;
      if (entry.mounting) supersededInFlight = true;
      unobserveEntry(entry); slots.delete(key);
      if (entry.handle) {
        evictedHandles.push(entry.handle);
        entry.handle = null;
        entry.hasStageLease = false;
      }
    }
    if (evictedHandles.length) {
      await Promise.allSettled(evictedHandles.map((handle) => Promise.resolve().then(() => disposeHandle(handle))));
    }
    if (supersededInFlight) {
      generation++;
      currentGen = generation;
      viewportWork = null;
      viewportDirty = false;
    }
    if (!items.length) return;
    activeScrollRoot = scrollRoot || null;

    let initialLiveStart = 0;
    if (Number.isFinite(activeMaxLivePanels)) {
      let budgetUsed = 0;
      initialLiveStart = items.length;
      for (let i = items.length - 1; i >= 0; i--) {
        const w = Number.isInteger(items[i]?.frameCount) && items[i].frameCount > 0 ? items[i].frameCount : 1;
        if (budgetUsed > 0 && budgetUsed + w > activeMaxLivePanels) break;
        budgetUsed += w;
        initialLiveStart = i;
      }
    }
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const previous = slots.get(item.slotKey);
      if (previous) {
        previous.mount = item.mount;
        const nextVisTarget = item.visibilityTarget || null;
        if (previous.visibilityTarget !== nextVisTarget) {
          unobserveEntry(previous);
          previous.visibilityTarget = nextVisTarget;
          previous.observed = false;
        }
        if (!scrollRoot) previous.visible = i >= initialLiveStart;
        previous.frameCount = Number.isInteger(item.frameCount) && item.frameCount > 0 ? item.frameCount : 1;
        if (item.snapshot !== undefined) {
          previous.handle?.updateBinding?.(item.snapshot);
          await previous.handle?.publish?.(item.snapshot);
        }
        continue;
      }
      const entry = {
        slotKey: item.slotKey,
        container: item.container,
        visibilityTarget: item.visibilityTarget || null,
        observedNode: null,
        mount: item.mount,
        signature: item.signature,
        hasStageLease: false,
        frameCount: Number.isInteger(item.frameCount) && item.frameCount > 0 ? item.frameCount : 1,
        visible: i >= initialLiveStart,
        handle: null,
        lastUsed: i >= initialLiveStart ? ++tick : 0,
      };
      slots.set(item.slotKey, entry);
      if (i < initialLiveStart) {
        renderHibernatedPlaceholder(entry);
      }
    }

    const IO = globalThis.IntersectionObserver;
    if (typeof IO === 'function' && scrollRoot) {
      if (!observer) {
        const boundEpoch = listenerEpoch;
        const boundRoot = scrollRoot;
        observer = new IO(entries => {
          if (boundEpoch !== listenerEpoch || activeScrollRoot !== boundRoot) return;
          for (const ioEntry of entries) {
            const bucket = observedTargets.get(ioEntry.target);
            if (!bucket) continue;
            for (const slot of bucket) {
              if (slots.get(slot.slotKey) !== slot) continue;
              slot.observed = true;
              slot.visible = ioEntry.isIntersecting;
            }
          }
          void requestViewport(generation);
        }, { root: boundRoot, rootMargin });
      }
      for (const entry of slots.values()) {
        if (entry.container) {
          entry.container.dataset.virtualSlotKey = entry.slotKey;
          observeEntry(entry);
        }
      }
    }

    if (!scrollHandler && scrollRoot && typeof scrollRoot.addEventListener === 'function') {
      const boundEpoch = listenerEpoch;
      const boundRoot = scrollRoot;
      scrollHandler = () => {
        if (boundEpoch !== listenerEpoch || activeScrollRoot !== boundRoot) return;
        if (scrollRaf !== null) return;
        scrollRaf = setTimeout(() => {
          scrollRaf = null;
          if (boundEpoch !== listenerEpoch || activeScrollRoot !== boundRoot) return;
          void requestViewport(generation);
        }, 48);
      };
      scrollRoot.addEventListener('scroll', scrollHandler, { passive: true });
    }

    await requestViewport(currentGen);
    if (scrollRoot && typeof scrollRoot.getBoundingClientRect === 'function') {
      scheduleLayoutSettleRetry(scrollRoot, listenerEpoch);
    }
  }

  return Object.freeze({
    sync,
    reset,
    setMaxLivePanels(nextLimit) {
      activeMaxLivePanels = nextLimit === 0
        ? Number.POSITIVE_INFINITY
        : (Number.isInteger(nextLimit) && nextLimit > 0 ? nextLimit : DEFAULT_MAX_LIVE_PANELS);
    },
    getLiveCount: () => [...slots.values()].filter(e => Boolean(e.handle)).length,
    getLiveFrameCount: () => countLiveFrames(),
    getCachedHeight: slotKey => heightCache.get(slotKey),
  });
}

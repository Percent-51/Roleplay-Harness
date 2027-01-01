// ST MVU v2 streaming temporary narrative preview controller.
// A temporary preview is strictly plain text before variable commit:
// no HTML, markdown, panel mounts, or message actions.

export function extractStTemporaryNarrative(view, requestId) {
  if (!view || typeof view !== 'object') return null;
  if (view.requestOutcome?.state === 'terminal') return null;
  const draft = view.stShellState?.temporaryNarrative;
  if (!draft || typeof draft !== 'object') return null;
  if (requestId && draft.runId !== requestId) return null;
  const sequence = Number(draft.sequence);
  if (!Number.isFinite(sequence) || sequence <= 0) return null;
  if (typeof draft.text !== 'string') return null;
  return {
    runId: String(draft.runId || requestId || ''),
    sequence,
    text: draft.text
  };
}

export function watchStTemporaryNarrative({
  api,
  snapshot,
  requestId,
  current,
  activeSnapshot,
  mobile = false,
  unwrap = value => value,
  pollMs = 250,
  initialDelayMs = 220,
  document: doc = globalThis.document
} = {}) {
  const isSt = Boolean(snapshot && (snapshot.runtimeId === 'sillytavern' || snapshot.stShellState));
  if (!isSt || !snapshot?.workId || !snapshot?.sessionId || !requestId || !api?.play?.read || typeof doc?.createElement !== 'function') {
    return undefined;
  }
  const runtimeId = snapshot.runtimeId || 'sillytavern';
  const { workId, sessionId } = snapshot;
  const controller = new AbortController();
  const { signal } = controller;
  let lastSequence = 0;
  let lastText = '';
  let timer = null;
  let pendingScrollRaf = null;
  let stopped = false;
  let follow = true;

  const node = doc.createElement('section');
  node.className = mobile ? 'm-st-temp-narrative' : 'st-temp-narrative';
  node.dataset.stTemporaryNarrative = '';
  node.dataset.runId = String(requestId);
  const head = doc.createElement('div');
  head.className = 'st-temp-narrative-head';
  head.setAttribute('role', 'status');
  const dot = doc.createElement('span');
  dot.className = 'st-temp-narrative-dot';
  dot.setAttribute('aria-hidden', 'true');
  const label = doc.createElement('span');
  label.textContent = '正在生成正文 · 变量提交前暂稿';
  head.append(dot, label);
  const body = doc.createElement('div');
  body.className = mobile ? 'story-prose st-temp-narrative-body' : 'st-temp-narrative-body';
  body.dataset.stTemporaryBody = '';
  body.style.whiteSpace = 'pre-wrap';
  node.append(head, body);

  const getScroller = () => doc.querySelector(mobile ? '#m-story-scroll' : '#story-stream-scroll');
  const sameSave = () => {
    const active = typeof activeSnapshot === 'function' ? activeSnapshot() : null;
    if (!active) return false;
    return active.workId === workId && active.sessionId === sessionId &&
      (active.runtimeId || 'sillytavern') === runtimeId;
  };

  const attachNode = () => {
    if (stopped || !lastSequence || !lastText) return false;
    if (mobile) {
      const stream = doc.querySelector('#m-story-scroll .story-stream');
      if (!stream) return false;
      if (!node.isConnected || node.parentElement !== stream) stream.append(node);
      return true;
    }
    const anchor = doc.querySelector('#play-stream-elapsed');
    if (anchor?.parentElement) {
      if (!node.isConnected || node.previousElementSibling !== anchor) anchor.after(node);
      return true;
    }
    const inner = doc.querySelector('#story-stream-inner');
    if (!inner) return false;
    if (!node.isConnected || node.parentElement !== inner) inner.append(node);
    return true;
  };

  const releaseFollow = () => { follow = false; };
  const scroller = getScroller();
  for (const eventName of ['wheel', 'touchstart', 'pointerdown']) {
    scroller?.addEventListener(eventName, releaseFollow, { signal, passive: true });
  }
  if (typeof doc.addEventListener === 'function') {
    doc.addEventListener('keydown', event => {
      if (['PageUp', 'PageDown', 'Home', 'End'].includes(event.key) &&
          !event.target?.closest?.('input, textarea, [contenteditable]')) {
        releaseFollow();
      }
    }, { signal });
  }

  const stop = reply => {
    if (stopped) return;
    stopped = true;
    if (timer) { clearTimeout(timer); timer = null; }
    if (pendingScrollRaf !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(pendingScrollRaf);
      pendingScrollRaf = null;
    }
    controller.abort();
    node.remove();
    const replyId = reply?.messageId ?? reply?.id;
    const targetScroller = getScroller();
    if (!follow || !targetScroller || reply?.role !== 'assistant' || !replyId) return;
    const raf = globalThis.requestAnimationFrame || (fn => setTimeout(fn, 0));
    raf(() => {
      if (!targetScroller.isConnected || !targetScroller.clientHeight || !sameSave()) return;
      const rows = [...targetScroller.querySelectorAll(mobile ? '.story-msg' : '.msg-block')];
      const last = rows.at(-1);
      const domId = last ? (mobile ? last.dataset.msgId : last.dataset.messageId) : '';
      if (!last || String(domId) !== String(replyId)) return;
      const rect = last.getBoundingClientRect();
      const top = targetScroller.getBoundingClientRect().top + targetScroller.clientTop;
      targetScroller.scrollTop += Math.min(rect.top, rect.bottom - targetScroller.clientHeight) - top;
    });
  };
  stop.getState = () => ({ stopped, lastSequence, lastText, connected: node.isConnected });

  const poll = async () => {
    if (stopped || signal.aborted || !current?.() || !sameSave()) return stop();
    let rawView;
    try {
      rawView = await api.play.read({ runtimeId, workId, sessionId, requestId }, { signal });
    } catch {
      if (stopped || signal.aborted) return;
      timer = setTimeout(poll, Math.max(400, pollMs * 2));
      return;
    }
    if (stopped || signal.aborted || !current?.() || !sameSave()) return stop();
    let view;
    try { view = unwrap(rawView); } catch { view = rawView; }
    const outcomeState = view?.requestOutcome?.state;
    if (outcomeState === 'terminal' || (outcomeState === 'unknown' && lastSequence > 0)) {
      node.remove();
      return stop();
    }
    const next = extractStTemporaryNarrative(view, requestId);
    if (next) {
      if (next.sequence > lastSequence) {
        lastSequence = next.sequence;
        lastText = next.text;
        node.dataset.sequence = String(lastSequence);
        body.textContent = lastText;
        if (attachNode() && follow && typeof node.scrollIntoView === 'function') {
          if (typeof globalThis.requestAnimationFrame === 'function') {
            if (pendingScrollRaf === null) {
              pendingScrollRaf = globalThis.requestAnimationFrame(() => {
                pendingScrollRaf = null;
                if (!stopped && follow && node.isConnected) {
                  node.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                }
              });
            }
          } else {
            node.scrollIntoView({ block: 'nearest', behavior: 'instant' });
          }
        }
      } else if (lastText && !node.isConnected) {
        attachNode();
      }
    }
    timer = setTimeout(poll, lastSequence > 0 ? pollMs : Math.max(350, pollMs));
  };

  timer = setTimeout(poll, initialDelayMs);
  return stop;
}

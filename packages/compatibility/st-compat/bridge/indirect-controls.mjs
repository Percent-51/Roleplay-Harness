/**
 * Generic indirect controls for the isolated original-panel guest.
 *
 * Cards declare options several ways:
 *   - `data-slash` present, author onclick rewrites `dataset.slash` (AU06)
 *   - `data-slash` empty, author onclick fills it and calls triggerSlash (AU07)
 *   - a plain option button whose label is the player's action (AU01/AU05)
 *   - the user's onclick populates and clicks a second data-slash button
 *
 * Delegation happens once per click, after the author's own
 * handler ran, a control that did not dispatch itself sends its current
 * `data-slash`. Delegated plain text and unhandled choices are drafts only.
 * Nothing is remembered between clicks, so a button stays usable all game.
 *
 * Behaviour references: CicaTavern web/app.js `data-choice` draft fill
 * (AGPL-3.0-only) and TavernHelper 4.13.2 slash bridge (PolyForm-NC).
 * No third-party code copied.
 */
export function installOriginalIndirectControls(token, requestDraft, activateSibling, onInteraction, boundRowDraft, prefixedRowDraft) {
  if (window.__originalIndirectControls) return;
  const post = data => parent.postMessage({ token, ...data }, '*');
  const nativeSlash = window.triggerSlash;
  if (typeof nativeSlash !== 'function') return;
  let calls = 0, cancellations = 0;
  // Author code may pass plain option text; that is the player's action, not a
  // slash command, so it fills the draft instead of failing as a command.
  window.triggerSlash = command => {
    calls++;
    if (typeof command === 'string' && !command.trim().startsWith('/')) {
      const text = command.trim();
      if (requestDraft) return requestDraft(text);
      if (onInteraction) {
        if (text) onInteraction(text);
      } else post({ type: 'original-ui:draft', text });
      return Promise.resolve('');
    }
    return nativeSlash(command);
  };
  const draft = text => { const value = String(text ?? '').trim(); if (value) post({ type: 'original-ui:draft', text: value }); };
  const label = node => String(node?.innerText ?? node?.textContent ?? '').trim();
  const choiceMarker = node => [...(node?.attributes ?? [])].some(attr => /^data-choice(?:-|$)/.test(attr.name));
  const hasPressedState = node => /^(?:true|false|mixed)$/i.test(node.getAttribute('aria-pressed') ?? '');
  const blocked = node => node.disabled === true || node.getAttribute?.('aria-disabled') === 'true' ||
    node.classList?.contains?.('disabled');
  const pending = new WeakMap();
  const live = node => node.ownerDocument === document && node.isConnected && !blocked(node) &&
    !node.matches(':disabled') && !node.closest('[inert],[aria-disabled="true"]');
  let delegating;

  // Native dispatch can drain promises while eventPhase is still AT_TARGET.
  // Bound the handoff to this one synchronous author callback, not the whole
  // event or user-activation window. Restore the property before author code
  // runs, keeping its listener position, return value and any reassignment.
  function trackDelegation(event, click) {
    const { node } = click;
    if (!event.isTrusted || !node.matches('button,[role="button"]') || !live(node) ||
        typeof node.onclick !== 'function' || Object.hasOwn(node, 'onclick')) return;
    const original = node.onclick;
    function restore() { if (node.onclick === invoke) node.onclick = original; }
    function invoke(e) {
      restore();
      if (e !== event || e.currentTarget !== node) return original.call(this, e);
      const previous = delegating;
      delegating = click;
      try {
        const result = original.call(this, e);
        click.completed = true;
        return result;
      } finally { delegating = previous; }
    }
    node.onclick = invoke;
    // Also release a handler skipped by stopImmediatePropagation. The event
    // must reach both bubbles; later listeners still get to cancel it.
    setTimeout(async () => {
      restore();
      const relay = click.relay;
      if (!relay || !click.completed || !click.bubbled || calls !== click.before || click.claimed ||
          event.defaultPrevented || relay.event.defaultPrevented || !live(node) || !live(relay.node)) return;
      if (!requestDraft) return draft(relay.text);
      try { await requestDraft(relay.text); }
      catch (cause) {
        // The draft owner already displays the occupied-input notice.
        if (cause?.code !== 'ORIGINAL_UI_DRAFT_BUSY') window.dispatchEvent(new ErrorEvent('error', { error: cause, message: cause?.message }));
      }
    }, 0);
  }

  document.addEventListener('click', event => {
    let node = event.target;
    while (node && node !== document && !node.matches?.('button,[data-slash],[role="button"]') && !choiceMarker(node))
      node = node.parentElement;
    if (!node || node === document || blocked(node)) return;
    const click = { node, before: calls, cancellations, toggle: hasPressedState(node),
      handled: typeof node.onclick === 'function' || node.hasAttribute('onclick') };
    pending.set(event, click);
    trackDelegation(event, click);
  }, true);
  // A native click can drain microtasks between capture and target. Wait for
  // bubbling instead, so the target can change data-slash or submit it itself.
  window.addEventListener('click', event => {
    const click = pending.get(event);
    if (!click) return;
    pending.delete(event);
    const { node, before, handled } = click;
    if (calls !== before || blocked(node)) return;
    const slash = String(node.dataset?.slash ?? '').trim();
    if (slash.startsWith('/')) { void window.triggerSlash(slash); return; }
    click.bubbled = true;
    if (handled || event.defaultPrevented || !node.isConnected) return;
    const marked = choiceMarker(node);
    if (marked || /\bchoice\b/i.test(node.className ?? '')) {
      // A form toggle may change its state in an addEventListener handler.
      // Its style alone does not turn the label into the player's message.
      if (!marked && (click.cancellations !== cancellations || click.toggle || hasPressedState(node))) return;
      if (delegating) delegating.claimed = true;
      draft(label(node)); return;
    }
    if (delegating && !event.isTrusted && node !== delegating.node && slash &&
        node.matches('button[data-slash]') && live(node)) {
      // Capture before the author clears the temporary attribute. Multiple
      // candidates are ambiguous; never pick a winner or concatenate them.
      delegating.relay = delegating.relay === undefined ? { event, node, text: slash } : null;
      return;
    }
    // Only the signed footer can stage a directly bound row. Let later window
    // listeners finish the same click (including cancellation or an author call)
    // before the private picker consumes it. A timer cannot mint a new choice.
    const rowDraft = node.localName === 'button' ? boundRowDraft : node.localName === 'div' ? prefixedRowDraft : undefined;
    if (rowDraft && event.isTrusted && slash &&
        click.cancellations === cancellations && !click.toggle && !hasPressedState(node) && live(node)) {
      const finish = rowDraft(node, event);
      if (finish) setTimeout(() => {
        if (calls === before && cancellations === click.cancellations && !event.defaultPrevented &&
            !choiceMarker(node) && live(node)) finish();
      }, 0);
    }
    // A sibling's script lives in another document. Forward only a real,
    // otherwise unclaimed button click, after the normal dispatch decision.
    if (event.isTrusted && node.localName === 'button' && !node.matches(':disabled,[data-display-action],[data-prompt],[data-slash]'))
      activateSibling?.(node);
  });
  window.__originalIndirectControls = true;
  // 取消回调没有 triggerSlash 调用。只跳过这次点击的样式取名，保留明确的作者命令和下一次选择。
  return { markHandled() { cancellations++; } };
}

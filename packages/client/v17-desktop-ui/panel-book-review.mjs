// Standalone shared review UI for save-scoped disabled panel book patches (A1-BOOK384).
// Mounted into a caller-owned host container. Never steals focus, never opens a modal,
// never calls backend APIs, never claims changes were already written, and never carries
// approval across calls.

function normalizeChange(entry) {
  const uid = entry?.uid === undefined || entry?.uid === null ? '' : String(entry.uid);
  const name = entry?.name === undefined || entry?.name === null ? '' : String(entry.name);
  const before = typeof entry?.before === 'string' ? entry.before : String(entry?.before ?? '');
  const after = typeof entry?.after === 'string' ? entry.after : String(entry?.after ?? '');
  return { uid, name, before, after };
}

function makeEl(doc, tag, attrs = {}, text = '') {
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  }
  if (text) el.textContent = text;
  return el;
}

/**
 * Passive, non-focus-stealing review prompt for save-scoped disabled panel book notes.
 * Resolves `true` ONLY when the user explicitly clicks confirm while `isCurrent()` is
 * true and `signal` is not aborted. All other exits resolve `false` and remove UI.
 */
export function reviewPanelBookPatch({
  container,
  cardTitle = '',
  bookName = '',
  changes = [],
  signal,
  isCurrent,
} = {}) {
  const checkCurrent = () => (typeof isCurrent === 'function' ? Boolean(isCurrent()) : true);
  if (!container || typeof container.appendChild !== 'function') return Promise.resolve(false);
  if (!Array.isArray(changes) || changes.length === 0) return Promise.resolve(false);
  if (signal?.aborted || !checkCurrent()) return Promise.resolve(false);

  const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (!doc || typeof doc.createElement !== 'function') return Promise.resolve(false);

  const normalized = changes.map(normalizeChange);
  const displayBook = String(bookName || '').trim() || '本档笔记';
  const displayCard = String(cardTitle || '').trim();

  return new Promise((resolve) => {
    let settled = false;
    const root = makeEl(doc, 'section', {
      'data-panel-book-review': 'passive',
      role: 'region',
      'aria-label': '本档资料笔记变动待查看',
      style: 'margin:8px 0;padding:10px 12px;border:1px solid var(--border-subtle,rgba(128,128,128,0.35));border-radius:10px;background:var(--surface-1,var(--bg-elevated,transparent));color:inherit;font-size:13px;line-height:1.5;',
    });

    const onAbort = () => finish(false);
    const finish = (accepted) => {
      if (settled) return;
      settled = true;
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      if (typeof root.remove === 'function') root.remove();
      resolve(Boolean(accepted));
    };

    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const renderPassive = () => {
      root.setAttribute('data-panel-book-review', 'passive');
      root.replaceChildren();
      const row = makeEl(doc, 'div', {
        style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;',
      });
      const summary = makeEl(
        doc,
        'span',
        { 'data-panel-book-review-summary': 'true' },
        `本档有 ${normalized.length} 条资料笔记变动待查看（${displayBook}）`
      );
      const actions = makeEl(doc, 'div', { style: 'display:flex;align-items:center;gap:6px;' });
      const expandBtn = makeEl(doc, 'button', {
        type: 'button',
        'data-panel-book-review-action': 'expand',
        style: 'padding:4px 10px;border-radius:6px;border:1px solid currentColor;background:transparent;color:inherit;font-size:12px;cursor:pointer;',
      }, '查看详情');
      const dismissBtn = makeEl(doc, 'button', {
        type: 'button',
        'data-panel-book-review-action': 'dismiss',
        style: 'padding:4px 10px;border-radius:6px;border:1px solid rgba(128,128,128,0.4);background:transparent;color:inherit;font-size:12px;cursor:pointer;',
      }, '暂不处理');

      expandBtn.addEventListener('click', () => {
        if (settled) return;
        if (signal?.aborted || !checkCurrent() || !root.isConnected) {
          finish(false);
          return;
        }
        renderExpanded();
      });
      dismissBtn.addEventListener('click', () => finish(false));

      actions.appendChild(expandBtn);
      actions.appendChild(dismissBtn);
      row.appendChild(summary);
      row.appendChild(actions);
      root.appendChild(row);
    };

    const renderExpanded = () => {
      root.setAttribute('data-panel-book-review', 'expanded');
      root.replaceChildren();

      const headerText = displayCard
        ? `${displayCard} · ${displayBook}（${normalized.length} 条变动）`
        : `${displayBook}（${normalized.length} 条变动）`;
      root.appendChild(makeEl(doc, 'div', {
        'data-panel-book-review-header': 'true',
        style: 'font-weight:600;margin-bottom:4px;',
      }, headerText));

      root.appendChild(makeEl(doc, 'div', {
        'data-panel-book-review-scope': 'true',
        style: 'font-size:12px;opacity:0.85;margin-bottom:8px;',
      }, '仅修改本存档的停用资料笔记，不会修改原作角色卡，也不会自动启用这些条目。'));

      const list = makeEl(doc, 'div', {
        style: 'display:flex;flex-direction:column;gap:8px;max-height:320px;overflow:auto;margin-bottom:10px;',
      });
      for (const ch of normalized) {
        const card = makeEl(doc, 'div', {
          'data-panel-book-change-uid': ch.uid,
          style: 'padding:8px 10px;border:1px solid rgba(128,128,128,0.28);border-radius:8px;',
        });
        const label = ch.name && ch.uid && ch.name !== ch.uid
          ? `${ch.name}（${ch.uid}）`
          : (ch.name || ch.uid || '未命名条目');
        card.appendChild(makeEl(doc, 'div', {
          style: 'font-weight:600;font-size:12.5px;margin-bottom:4px;',
        }, label));

        const beforeWrap = makeEl(doc, 'div', { style: 'margin-bottom:4px;' });
        beforeWrap.appendChild(makeEl(doc, 'div', { style: 'font-size:11.5px;opacity:0.75;' }, '变更前：'));
        const beforePre = makeEl(doc, 'pre', {
          'data-panel-book-before': 'true',
          ...(ch.before === '' ? { 'data-empty': 'true' } : {}),
          style: 'margin:2px 0 0;white-space:pre-wrap;word-break:break-word;font-family:inherit;font-size:12px;opacity:0.85;',
        }, ch.before === '' ? '(空)' : ch.before);
        beforeWrap.appendChild(beforePre);

        const afterWrap = makeEl(doc, 'div', {});
        afterWrap.appendChild(makeEl(doc, 'div', { style: 'font-size:11.5px;opacity:0.75;' }, '变更后：'));
        const afterPre = makeEl(doc, 'pre', {
          'data-panel-book-after': 'true',
          ...(ch.after === '' ? { 'data-empty': 'true' } : {}),
          style: 'margin:2px 0 0;white-space:pre-wrap;word-break:break-word;font-family:inherit;font-size:12px;',
        }, ch.after === '' ? '(空)' : ch.after);
        afterWrap.appendChild(afterPre);

        card.appendChild(beforeWrap);
        card.appendChild(afterWrap);
        list.appendChild(card);
      }
      root.appendChild(list);

      const footer = makeEl(doc, 'div', {
        style: 'display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;',
      });
      const rejectBtn = makeEl(doc, 'button', {
        type: 'button',
        'data-panel-book-review-action': 'reject',
        style: 'padding:5px 12px;border-radius:6px;border:1px solid rgba(128,128,128,0.4);background:transparent;color:inherit;font-size:12.5px;cursor:pointer;',
      }, '拒绝');
      const confirmBtn = makeEl(doc, 'button', {
        type: 'button',
        'data-panel-book-review-action': 'confirm',
        style: 'padding:5px 12px;border-radius:6px;border:1px solid currentColor;background:transparent;color:inherit;font-weight:600;font-size:12.5px;cursor:pointer;',
      }, '确认应用到本档笔记');

      rejectBtn.addEventListener('click', () => finish(false));
      confirmBtn.addEventListener('click', () => {
        if (settled) return;
        const valid = !signal?.aborted && checkCurrent() && Boolean(root.isConnected);
        finish(valid);
      });

      footer.appendChild(rejectBtn);
      footer.appendChild(confirmBtn);
      root.appendChild(footer);
    };

    renderPassive();
    container.appendChild(root);
  });
}

// Standalone shared review UI for save-scoped footer state patches (A1-FOOTER393).
// Mounted into a caller-owned host container. Never steals focus, never opens a modal,
// never renders strings as HTML (textContent only), never calls backend APIs, never
// mutates host state or drafts, and never carries approval across calls.

function formatPath(pathArr) {
  if (Array.isArray(pathArr)) return pathArr.map((seg) => String(seg ?? '')).filter(Boolean).join(' / ');
  return pathArr === undefined || pathArr === null ? '' : String(pathArr);
}

function formatScalar(val) {
  if (val === undefined) return '(未定义)';
  if (val === null) return 'null';
  if (typeof val === 'string') return val === '' ? '(空字符串)' : val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function normalizeChange(entry) {
  return {
    pathText: formatPath(entry?.path),
    beforeText: formatScalar(entry?.before),
    afterText: formatScalar(entry?.after)
  };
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
 * Passive, non-focus-stealing in-place review prompt for save-scoped footer state patches.
 * Resolves `true` ONLY when the user explicitly clicks confirm while `isCurrent()` is
 * true, `signal` is not aborted, and the element is still connected. All other exits
 * resolve `false` and remove UI.
 */
export function reviewFooterStatePatch({
  container,
  cardTitle = '',
  templateTitle = '',
  changes = [],
  omitted = [],
  signal,
  isCurrent
} = {}) {
  const checkCurrent = () => (typeof isCurrent === 'function' ? Boolean(isCurrent()) : true);
  if (!container || typeof container.appendChild !== 'function') return Promise.resolve(false);
  if (!Array.isArray(changes) || changes.length === 0) return Promise.resolve(false);
  if (signal?.aborted || !checkCurrent()) return Promise.resolve(false);

  const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (!doc || typeof doc.createElement !== 'function') return Promise.resolve(false);

  const normalizedChanges = changes.map(normalizeChange);
  const normalizedOmitted = (Array.isArray(omitted) ? omitted : [])
    .map(formatPath)
    .filter(Boolean);
  const displayTemplate = String(templateTitle || '').trim() || '当前底栏';
  const displayCard = String(cardTitle || '').trim();

  return new Promise((resolve) => {
    let settled = false;
    const root = makeEl(doc, 'section', {
      'data-footer-state-review': 'passive',
      role: 'region',
      'aria-label': '本档底栏状态变动待核稿',
      style: 'margin:8px 0;padding:10px 12px;border:1px solid var(--border-subtle,rgba(128,128,128,0.35));border-radius:10px;background:var(--surface-1,var(--bg-elevated,transparent));color:inherit;font-size:13px;line-height:1.5;'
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
      root.setAttribute('data-footer-state-review', 'passive');
      root.replaceChildren();
      const row = makeEl(doc, 'div', {
        style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;'
      });
      const omittedPart = normalizedOmitted.length ? `，另有 ${normalizedOmitted.length} 项展示字段不写回` : '';
      const summary = makeEl(
        doc,
        'span',
        { 'data-footer-state-review-summary': 'true' },
        `本档有 ${normalizedChanges.length} 项底栏状态待核稿（${displayTemplate}${omittedPart}）`
      );
      const actions = makeEl(doc, 'div', { style: 'display:flex;align-items:center;gap:6px;' });
      const expandBtn = makeEl(doc, 'button', {
        type: 'button',
        'data-footer-state-review-action': 'expand',
        style: 'padding:4px 10px;border-radius:6px;border:1px solid currentColor;background:transparent;color:inherit;font-size:12px;cursor:pointer;'
      }, '查看并核稿');
      const dismissBtn = makeEl(doc, 'button', {
        type: 'button',
        'data-footer-state-review-action': 'dismiss',
        style: 'padding:4px 10px;border-radius:6px;border:1px solid rgba(128,128,128,0.4);background:transparent;color:inherit;font-size:12px;cursor:pointer;'
      }, '暂不处理');

      expandBtn.addEventListener('click', () => {
        if (settled) return;
        if (signal?.aborted || !checkCurrent() || root.isConnected === false) {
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
      root.setAttribute('data-footer-state-review', 'expanded');
      root.replaceChildren();

      const headerText = displayCard
        ? `${displayCard} · ${displayTemplate}（${normalizedChanges.length} 项待写入）`
        : `${displayTemplate}（${normalizedChanges.length} 项待写入）`;
      root.appendChild(makeEl(doc, 'div', {
        'data-footer-state-review-header': 'true',
        style: 'font-weight:600;margin-bottom:4px;'
      }, headerText));

      root.appendChild(makeEl(doc, 'div', {
        'data-footer-state-review-scope': 'true',
        style: 'font-size:12px;opacity:0.85;margin-bottom:8px;'
      }, '仅修改本档当前回复的底栏状态；聊天草稿须另行确认发送，本操作不会自动发送消息或修改原作。'));

      const list = makeEl(doc, 'div', {
        'data-footer-state-changes': 'true',
        style: 'display:flex;flex-direction:column;gap:8px;max-height:280px;overflow:auto;margin-bottom:10px;'
      });
      for (const ch of normalizedChanges) {
        const card = makeEl(doc, 'div', {
          'data-footer-state-change-path': ch.pathText,
          style: 'padding:8px 10px;border:1px solid rgba(128,128,128,0.28);border-radius:8px;'
        });
        card.appendChild(makeEl(doc, 'div', {
          style: 'font-weight:600;font-size:12.5px;margin-bottom:4px;word-break:break-word;'
        }, ch.pathText || '未命名字段'));

        const beforeRow = makeEl(doc, 'div', { style: 'font-size:12px;opacity:0.85;' });
        beforeRow.appendChild(makeEl(doc, 'span', {}, '变更前：'));
        beforeRow.appendChild(makeEl(doc, 'span', { 'data-footer-state-before': 'true' }, ch.beforeText));
        card.appendChild(beforeRow);

        const afterRow = makeEl(doc, 'div', { style: 'font-size:12px;' });
        afterRow.appendChild(makeEl(doc, 'span', {}, '变更后：'));
        afterRow.appendChild(makeEl(doc, 'span', { 'data-footer-state-after': 'true' }, ch.afterText));
        card.appendChild(afterRow);

        list.appendChild(card);
      }
      root.appendChild(list);

      if (normalizedOmitted.length > 0) {
        const omittedBox = makeEl(doc, 'div', {
          'data-footer-state-omitted': 'true',
          style: 'padding:8px 10px;border:1px dashed rgba(128,128,128,0.4);border-radius:8px;margin-bottom:10px;font-size:12px;'
        });
        omittedBox.appendChild(makeEl(doc, 'div', {
          style: 'font-weight:600;margin-bottom:4px;'
        }, `以下 ${normalizedOmitted.length} 项额外展示字段原样不写回（未计入已保存）：`));
        const omittedList = makeEl(doc, 'ul', {
          style: 'margin:0;padding-left:18px;display:flex;flex-direction:column;gap:2px;'
        });
        for (const p of normalizedOmitted) {
          omittedList.appendChild(makeEl(doc, 'li', { 'data-footer-state-omitted-path': p }, p));
        }
        omittedBox.appendChild(omittedList);
        root.appendChild(omittedBox);
      }

      const actions = makeEl(doc, 'div', {
        style: 'display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;'
      });
      const cancelBtn = makeEl(doc, 'button', {
        type: 'button',
        'data-footer-state-review-action': 'cancel',
        style: 'padding:5px 12px;border-radius:6px;border:1px solid rgba(128,128,128,0.4);background:transparent;color:inherit;font-size:12.5px;cursor:pointer;'
      }, '取消');
      const confirmBtn = makeEl(doc, 'button', {
        type: 'button',
        'data-footer-state-review-action': 'confirm',
        style: 'padding:5px 12px;border-radius:6px;border:1px solid currentColor;background:var(--accent,transparent);color:var(--accent-fg,inherit);font-size:12.5px;font-weight:600;cursor:pointer;'
      }, '确认写入本档底栏');

      cancelBtn.addEventListener('click', () => finish(false));
      confirmBtn.addEventListener('click', () => {
        if (settled) return;
        if (signal?.aborted || !checkCurrent() || root.isConnected === false) {
          finish(false);
          return;
        }
        finish(true);
      });

      actions.appendChild(cancelBtn);
      actions.appendChild(confirmBtn);
      root.appendChild(actions);
    };

    renderPassive();
    container.appendChild(root);
  });
}

const VALID_RESULT_STATUSES = new Set(['saved', 'declined', 'unchanged', 'unknown', 'rejected']);

function buildFooterStateResultCopy(status, revisionStr) {
  if (status === 'saved') {
    return `已按原请求号核对并写入本档当前回复底栏状态${revisionStr ? `（版本 ${revisionStr}）` : ''}；聊天草稿不会自动发送，须另行确认。`;
  }
  if (status === 'declined') {
    return '未批准本次底栏状态写入，本档当前回复未修改；聊天草稿不会自动发送。';
  }
  if (status === 'unchanged') {
    return '本次底栏状态无实际变更，未写入本档当前回复；聊天草稿不会自动发送。';
  }
  if (status === 'rejected') {
    return '本次底栏写入当前不适用（已拒绝），请先读回最新原档核对；未按已保存处理，聊天草稿不会自动发送。';
  }
  return '本次底栏写入回执不明（结果待核实），尚未确认是否已保存；请先重读原档核对，切勿重投；聊天草稿不会自动发送。';
}

/**
 * Passive, non-focus-stealing result banner for save-scoped footer state patches
 * (`onFooterStateResult`, A1-FOOTER393). Pure createElement/textContent only.
 */
export function mountFooterStateResultBanner({
  container,
  status,
  revision = '',
  omitted = [],
  isCurrent,
  signal,
  buttonClass = ''
} = {}) {
  const checkCurrent = () => (typeof isCurrent === 'function' ? Boolean(isCurrent()) : true);
  if (container && typeof container.querySelectorAll === 'function') {
    container.querySelectorAll('[data-footer-state-result-banner]').forEach((node) => node.remove());
  }
  if (!container || !container.isConnected || signal?.aborted || !checkCurrent()) {
    return { banner: null, cleanup() {} };
  }
  const doc = container.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (!doc || typeof doc.createElement !== 'function') {
    return { banner: null, cleanup() {} };
  }

  const normalizedStatus = VALID_RESULT_STATUSES.has(status) ? status : 'unknown';
  const revisionStr = typeof revision === 'string'
    ? revision.trim()
    : (revision == null ? '' : String(revision).trim());
  const normalizedOmitted = (Array.isArray(omitted) ? omitted : [])
    .map(formatPath)
    .filter(Boolean);

  const banner = makeEl(doc, 'div', {
    'data-footer-state-result-banner': 'true',
    'data-footer-state-result-status': normalizedStatus,
    'data-revision': revisionStr,
    role: 'status',
    style: 'margin:6px 0;padding:8px 10px;border-radius:10px;border:1px solid var(--border-subtle,rgba(128,128,128,0.35));background:var(--surface-1,var(--bg-surface,transparent));color:inherit;font-size:12px;line-height:1.45;display:flex;flex-direction:column;gap:6px;'
  });

  const topRow = makeEl(doc, 'div', {
    style: 'display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap;'
  });
  const text = makeEl(
    doc,
    'span',
    { 'data-footer-state-result-text': 'true', style: 'flex:1 1 200px;min-width:0;' },
    buildFooterStateResultCopy(normalizedStatus, revisionStr)
  );
  const dismissBtn = makeEl(doc, 'button', {
    type: 'button',
    'data-footer-state-result-dismiss': 'true',
    style: 'flex:none;min-height:26px;padding:0 10px;font-size:12px;cursor:pointer;'
  }, '关闭');
  if (buttonClass) dismissBtn.className = buttonClass;

  let cleaned = false;
  const onAbort = () => cleanup();
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onAbort);
    }
    if (typeof banner.remove === 'function') banner.remove();
  };

  if (signal && typeof signal.addEventListener === 'function') {
    signal.addEventListener('abort', onAbort, { once: true });
  }
  dismissBtn.addEventListener('click', () => cleanup());

  topRow.appendChild(text);
  topRow.appendChild(dismissBtn);
  banner.appendChild(topRow);

  if (normalizedStatus === 'saved' && normalizedOmitted.length > 0) {
    const omittedBox = makeEl(doc, 'div', {
      'data-footer-state-result-omitted': 'true',
      style: 'padding:6px 8px;border:1px dashed rgba(128,128,128,0.4);border-radius:8px;font-size:12px;'
    });
    omittedBox.appendChild(makeEl(doc, 'div', {
      style: 'font-weight:600;margin-bottom:3px;'
    }, `以下 ${normalizedOmitted.length} 项未写回（原样保留、未计入已保存）：`));
    const omittedList = makeEl(doc, 'ul', {
      style: 'margin:0;padding-left:18px;display:flex;flex-direction:column;gap:2px;'
    });
    for (const p of normalizedOmitted) {
      omittedList.appendChild(makeEl(doc, 'li', { 'data-footer-state-result-omitted-path': p }, p));
    }
    omittedBox.appendChild(omittedList);
    banner.appendChild(omittedBox);
  }

  if (typeof container.prepend === 'function') container.prepend(banner);
  else container.appendChild(banner);
  return { banner, cleanup };
}

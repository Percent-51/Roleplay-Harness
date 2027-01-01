// SPDX-License-Identifier: AGPL-3.0
// Shared plain-text confirmation dialog for ST author-panel two-phase turn review
// (`phase: 'stage'` temporary preview vs `phase: 'commit'` single-write save).
// Returns Promise<boolean>: ONLY an explicit user click on the confirm button returns true.
// Never invokes approvals, generation, or storage APIs.

const PRESENT_STYLE_ID = 'rph-panel-turn-review-style';

function formatReviewValue(obj, field) {
  if (!obj || typeof obj !== 'object' || !Object.hasOwn(obj, field)) {
    return { present: false, text: '（不存在）', raw: undefined };
  }
  const value = obj[field];
  if (value === undefined) {
    return { present: false, text: '（不存在）', raw: undefined };
  }
  if (value === null) return { present: true, text: 'null', raw: 'null' };
  if (typeof value === 'boolean') return { present: true, text: value ? 'true' : 'false', raw: String(value) };
  if (typeof value === 'number') return { present: true, text: String(value), raw: String(value) };
  if (typeof value === 'string') {
    return { present: true, text: value === '' ? '""（空字符串）' : value, raw: JSON.stringify(value) };
  }
  try {
    const serialized = JSON.stringify(value, null, 2);
    return { present: true, text: serialized, raw: serialized };
  } catch {
    const fallback = String(value);
    return { present: true, text: fallback, raw: fallback };
  }
}

function sameReviewValue(a, b) {
  if (a.present !== b.present) return false;
  if (!a.present && !b.present) return true;
  return a.raw === b.raw;
}

function ensureStyle(doc) {
  if (!doc?.head || doc.getElementById(PRESENT_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = PRESENT_STYLE_ID;
  style.textContent = [
    'dialog[data-panel-turn-review] {',
    '  box-sizing: border-box;',
    '  width: min(44rem, calc(100vw - 24px));',
    '  max-width: calc(100vw - 24px);',
    '  max-height: min(88dvh, 88vh);',
    '  margin: auto;',
    '  padding: 0;',
    '  border: 1px solid var(--border-subtle, #cbd5e1);',
    '  border-radius: 14px;',
    '  background: var(--bg-elevated, #ffffff);',
    '  color: var(--text-primary, #0f172a);',
    '  box-shadow: 0 20px 48px rgba(15, 23, 42, 0.24);',
    '  overflow: hidden;',
    '}',
    'dialog[data-panel-turn-review]::backdrop {',
    '  background: rgba(15, 23, 42, 0.48);',
    '}',
    'dialog[data-panel-turn-review] .ptr-shell {',
    '  display: flex;',
    '  flex-direction: column;',
    '  max-height: min(88dvh, 88vh);',
    '  min-width: 0;',
    '}',
    'dialog[data-panel-turn-review] .ptr-head {',
    '  padding: 14px 16px 10px;',
    '  border-bottom: 1px solid var(--border-subtle, #e2e8f0);',
    '  display: flex;',
    '  flex-direction: column;',
    '  gap: 6px;',
    '}',
    'dialog[data-panel-turn-review] .ptr-title {',
    '  margin: 0;',
    '  font-size: 16px;',
    '  line-height: 1.4;',
    '  overflow-wrap: anywhere;',
    '}',
    'dialog[data-panel-turn-review] .ptr-notice {',
    '  margin: 0;',
    '  font-size: 12.5px;',
    '  line-height: 1.55;',
    '  color: var(--text-secondary, #475569);',
    '  overflow-wrap: anywhere;',
    '}',
    'dialog[data-panel-turn-review] .ptr-notice[data-phase="stage"] {',
    '  padding: 8px 10px;',
    '  border-radius: 8px;',
    '  border: 1px solid #d97706;',
    '  background: color-mix(in srgb, #f59e0b 10%, transparent);',
    '  color: var(--text-primary, #0f172a);',
    '}',
    'dialog[data-panel-turn-review] .ptr-body {',
    '  padding: 12px 16px;',
    '  overflow-y: auto;',
    '  display: flex;',
    '  flex-direction: column;',
    '  gap: 12px;',
    '  min-height: 0;',
    '  min-width: 0;',
    '}',
    'dialog[data-panel-turn-review] .ptr-section-title {',
    '  margin: 0 0 6px;',
    '  font-size: 13px;',
    '  font-weight: 600;',
    '}',
    'dialog[data-panel-turn-review] .ptr-text-box {',
    '  margin: 0;',
    '  padding: 10px 12px;',
    '  border-radius: 10px;',
    '  border: 1px solid var(--border-subtle, #e2e8f0);',
    '  background: var(--bg-surface, #f8fafc);',
    '  font-family: inherit;',
    '  font-size: 13px;',
    '  line-height: 1.6;',
    '  white-space: pre-wrap;',
    '  overflow-wrap: anywhere;',
    '  word-break: break-word;',
    '  max-height: 36vh;',
    '  overflow-y: auto;',
    '}',
    'dialog[data-panel-turn-review] .ptr-changes {',
    '  display: flex;',
    '  flex-direction: column;',
    '  gap: 8px;',
    '}',
    'dialog[data-panel-turn-review] .ptr-change-row {',
    '  padding: 9px 10px;',
    '  border-radius: 10px;',
    '  border: 1px solid var(--border-subtle, #e2e8f0);',
    '  background: var(--bg-surface, #f8fafc);',
    '  display: flex;',
    '  flex-direction: column;',
    '  gap: 6px;',
    '  min-width: 0;',
    '}',
    'dialog[data-panel-turn-review] .ptr-change-row[data-differs="true"] {',
    '  border-color: #d97706;',
    '  background: color-mix(in srgb, #f59e0b 9%, var(--bg-surface, #f8fafc));',
    '}',
    'dialog[data-panel-turn-review] .ptr-change-head {',
    '  display: flex;',
    '  align-items: center;',
    '  justify-content: space-between;',
    '  gap: 8px;',
    '  flex-wrap: wrap;',
    '}',
    'dialog[data-panel-turn-review] .ptr-key {',
    '  font-size: 12.5px;',
    '  font-weight: 600;',
    '  overflow-wrap: anywhere;',
    '}',
    'dialog[data-panel-turn-review] .ptr-diff-badge {',
    '  font-size: 11px;',
    '  padding: 2px 7px;',
    '  border-radius: 999px;',
    '  border: 1px solid #d97706;',
    '  color: #b45309;',
    '  white-space: nowrap;',
    '}',
    'dialog[data-panel-turn-review] .ptr-cols {',
    '  display: grid;',
    '  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));',
    '  gap: 6px;',
    '  min-width: 0;',
    '}',
    'dialog[data-panel-turn-review] .ptr-col {',
    '  min-width: 0;',
    '  display: flex;',
    '  flex-direction: column;',
    '  gap: 2px;',
    '}',
    'dialog[data-panel-turn-review] .ptr-col-label {',
    '  font-size: 11px;',
    '  color: var(--text-muted, #64748b);',
    '}',
    'dialog[data-panel-turn-review] .ptr-col-val {',
    '  margin: 0;',
    '  font-size: 12px;',
    '  line-height: 1.45;',
    '  white-space: pre-wrap;',
    '  overflow-wrap: anywhere;',
    '  word-break: break-word;',
    '  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;',
    '}',
    'dialog[data-panel-turn-review] .ptr-col-val[data-present="false"] {',
    '  color: var(--text-muted, #64748b);',
    '  font-style: italic;',
    '}',
    'dialog[data-panel-turn-review] .ptr-foot {',
    '  padding: 12px 16px;',
    '  border-top: 1px solid var(--border-subtle, #e2e8f0);',
    '  display: flex;',
    '  justify-content: flex-end;',
    '  gap: 8px;',
    '  flex-wrap: wrap;',
    '}',
    'dialog[data-panel-turn-review] .ptr-btn {',
    '  min-height: 36px;',
    '  padding: 0 14px;',
    '  border-radius: 9px;',
    '  font-size: 13px;',
    '  cursor: pointer;',
    '  border: 1px solid var(--border-subtle, #cbd5e1);',
    '  background: var(--bg-surface, #ffffff);',
    '  color: var(--text-primary, #0f172a);',
    '}',
    'dialog[data-panel-turn-review] .ptr-btn--confirm {',
    '  background: var(--accent, #2563eb);',
    '  border-color: var(--accent, #2563eb);',
    '  color: #ffffff;',
    '}'
  ].join('\n');
  doc.head.appendChild(style);
}

/**
 * Display a plain-text confirmation dialog for ST author-panel turn review.
 * - `phase === 'stage'`: temporary preview confirmation (NOT persisted).
 * - `phase === 'commit'`: single-write commit review (preserves previous version, no re-call).
 * Returns Promise<boolean>: strictly `true` only on explicit confirm click.
 */
export function confirmPanelTurn({
  phase,
  cardTitle = '',
  text = '',
  changes = [],
  signal
} = {}) {
  const doc = globalThis.document;
  if (!doc || !doc.body) return Promise.resolve(false);
  if (phase !== 'stage' && phase !== 'commit') return Promise.resolve(false);
  if (signal?.aborted) return Promise.resolve(false);

  ensureStyle(doc);

  const isStage = phase === 'stage';
  const titleText = isStage
    ? `临时预览过渡稿 · ${String(cardTitle || '当前作品')}`
    : `核对并保存本楼新答与状态 · ${String(cardTitle || '当前作品')}`;
  const noticeText = isStage
    ? '这只是作者申请在本次临时预览中继续处理，尚未落档。若后续没有发起第二笔完整请求，本次内容不会保存；作者界面可能先行变化，重开后仍以实际存档为准。这不是保存确认。'
    : '请核对下方完整模型原答与状态变化。确认后将保留上一版本并单次写入本楼，不会再次调用模型；拒绝后不会落入本次状态变更，可返回原档核对。';
  const confirmLabel = isStage ? '允许临时预览继续' : '确认保存本楼';
  const cancelLabel = isStage ? '拒绝预览' : '拒绝保存';

  const dialog = doc.createElement('dialog');
  dialog.setAttribute('data-panel-turn-review', phase);
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', titleText);

  const shell = doc.createElement('div');
  shell.className = 'ptr-shell';

  const head = doc.createElement('div');
  head.className = 'ptr-head';

  const titleEl = doc.createElement('h3');
  titleEl.className = 'ptr-title';
  titleEl.textContent = titleText;

  const noticeEl = doc.createElement('p');
  noticeEl.className = 'ptr-notice';
  noticeEl.setAttribute('data-phase', phase);
  noticeEl.textContent = noticeText;

  head.append(titleEl, noticeEl);

  const body = doc.createElement('div');
  body.className = 'ptr-body';

  // Full raw model reply text (plain text only)
  const textSec = doc.createElement('section');
  const textTitle = doc.createElement('div');
  textTitle.className = 'ptr-section-title';
  textTitle.textContent = '完整模型原答';
  const textBox = doc.createElement('pre');
  textBox.className = 'ptr-text-box';
  textBox.setAttribute('data-ptr-text', '');
  textBox.textContent = String(text ?? '');
  textSec.append(textTitle, textBox);
  body.appendChild(textSec);

  // State change rows (strict Object.hasOwn semantics for absent vs null/false/0/"")
  const list = Array.isArray(changes) ? changes : [];
  const changesSec = doc.createElement('section');
  const changesTitle = doc.createElement('div');
  changesTitle.className = 'ptr-section-title';
  changesTitle.textContent = list.length ? `状态变更（${list.length} 项）` : '状态变更（无变化项）';
  changesSec.appendChild(changesTitle);

  if (list.length > 0) {
    const changesWrap = doc.createElement('div');
    changesWrap.className = 'ptr-changes';
    for (const row of list) {
      const before = formatReviewValue(row, 'before');
      const generated = formatReviewValue(row, 'generated');
      const after = formatReviewValue(row, 'after');
      const differs = !sameReviewValue(generated, after);

      const rowEl = doc.createElement('div');
      rowEl.className = 'ptr-change-row';
      rowEl.setAttribute('data-ptr-key', String(row?.key ?? ''));
      rowEl.setAttribute('data-differs', differs ? 'true' : 'false');

      const rowHead = doc.createElement('div');
      rowHead.className = 'ptr-change-head';
      const keyEl = doc.createElement('span');
      keyEl.className = 'ptr-key';
      keyEl.textContent = String(row?.key ?? '');
      rowHead.appendChild(keyEl);

      if (differs) {
        const badge = doc.createElement('span');
        badge.className = 'ptr-diff-badge';
        badge.textContent = '原答与申请不同';
        rowHead.appendChild(badge);
      }

      const cols = doc.createElement('div');
      cols.className = 'ptr-cols';
      for (const [label, info, attr] of [
        ['原账', before, 'before'],
        ['按原答得到', generated, 'generated'],
        ['作者最终申请', after, 'after']
      ]) {
        const col = doc.createElement('div');
        col.className = 'ptr-col';
        const colLabel = doc.createElement('span');
        colLabel.className = 'ptr-col-label';
        colLabel.textContent = label;
        const colVal = doc.createElement('pre');
        colVal.className = 'ptr-col-val';
        colVal.setAttribute(`data-ptr-${attr}`, '');
        colVal.setAttribute('data-present', info.present ? 'true' : 'false');
        colVal.textContent = info.text;
        col.append(colLabel, colVal);
        cols.appendChild(col);
      }

      rowEl.append(rowHead, cols);
      changesWrap.appendChild(rowEl);
    }
    changesSec.appendChild(changesWrap);
  }
  body.appendChild(changesSec);

  const foot = doc.createElement('div');
  foot.className = 'ptr-foot';

  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'ptr-btn';
  cancelBtn.setAttribute('data-ptr-action', 'cancel');
  cancelBtn.textContent = cancelLabel;

  const confirmBtn = doc.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'ptr-btn ptr-btn--confirm';
  confirmBtn.setAttribute('data-ptr-action', 'confirm');
  confirmBtn.textContent = confirmLabel;

  foot.append(cancelBtn, confirmBtn);
  shell.append(head, body, foot);
  dialog.appendChild(shell);

  return new Promise((resolve) => {
    let settled = false;
    const onAbort = () => settle(false);
    const onCancel = (ev) => {
      ev?.preventDefault?.();
      settle(false);
    };
    const onClose = () => settle(false);

    function settle(result) {
      if (settled) return;
      settled = true;
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', onClose);
      try {
        if (dialog.open && typeof dialog.close === 'function') dialog.close();
      } catch {
        // Ignore close errors during teardown.
      }
      dialog.remove();
      resolve(result === true);
    }

    cancelBtn.addEventListener('click', () => settle(false));
    confirmBtn.addEventListener('click', () => settle(true));
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', onClose);
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    doc.body.appendChild(dialog);
    if (typeof dialog.showModal === 'function') {
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute('open', '');
      }
    } else {
      dialog.setAttribute('open', '');
    }
    cancelBtn.focus?.();
  });
}

import { registerModalSurface } from './modal-surface.mjs';

const VALID_STATUSES = new Set([
  'changed',
  'unchanged',
  'not-settled',
  'before-unavailable',
  'unavailable',
]);

const VALID_VIEW_MODES = new Set(['diff', 'after', 'before']);

const STATUS_META = Object.freeze({
  changed: Object.freeze({
    status: 'changed',
    label: '本楼有公开变化',
    description: '以下仅展示本楼前后检查点间的公开标量净变化，不说明谁写入、哪次操作触发或玩家当时是否看过面板。',
    isEmpty: false,
  }),
  unchanged: Object.freeze({
    status: 'unchanged',
    label: '本楼无公开变化',
    description: '已核公开项目本楼无变化。',
    isEmpty: true,
  }),
  'not-settled': Object.freeze({
    status: 'not-settled',
    label: '本楼尚未完成结算',
    description: '本楼尚未完成结算，暂无可核对的变化记录。',
    isEmpty: true,
  }),
  'before-unavailable': Object.freeze({
    status: 'before-unavailable',
    label: '缺少前态检查点',
    description: '缺少可核对的前态检查点，无法确认本楼变化。',
    isEmpty: true,
  }),
  unavailable: Object.freeze({
    status: 'unavailable',
    label: '无公开可比范围',
    description: '当前没有可比较的公开变量范围。',
    isEmpty: true,
  }),
});

export const TURN_STATE_VIEW_MODES = Object.freeze([
  Object.freeze({ id: 'diff', label: '前后对照' }),
  Object.freeze({ id: 'after', label: '仅看变化后' }),
  Object.freeze({ id: 'before', label: '仅看变化前' }),
]);

/**
 * Capability gate: only enable when bootstrap explicitly lists the runtimeId.
 */
export function supportsTurnStateChanges(bootstrap, runtimeId) {
  if (typeof runtimeId !== 'string' || !runtimeId) return false;
  const list = bootstrap?.capabilities?.turnStateChanges;
  return Array.isArray(list) && list.includes(runtimeId);
}

function stableCloneScope(scope) {
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)) return null;
  const keys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
  const out = {};
  for (const key of keys) {
    if (typeof scope[key] === 'string' && scope[key]) {
      out[key] = scope[key];
    }
  }
  return Object.keys(out).length === keys.length ? out : null;
}

function sameScope(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
  return keys.every(key => typeof a[key] === 'string' && a[key] === b[key]);
}

export function sameTurnStateChangesIdentity(a, b) {
  if (!a || !b) return false;
  return a.bindingId === b.bindingId
    && a.expectedRevision === b.expectedRevision
    && a.cardRevision === b.cardRevision
    && a.messageId === b.messageId
    && sameScope(a.scope, b.scope);
}

/**
 * Extract the 4-part identity strictly from the same archiveBinding snapshot.
 * Never passes floor numbers, message text, or author field lists.
 */
export function extractTurnStateChangesIdentity({ snapshot, messageId } = {}) {
  const bindingId = typeof snapshot?.archiveBinding?.bindingId === 'string'
    ? snapshot.archiveBinding.bindingId
    : '';
  const scope = stableCloneScope(snapshot?.archiveBinding?.scope);
  const expectedRevision = snapshot?.revision === undefined || snapshot?.revision === null
    ? ''
    : String(snapshot.revision);
  const cardRevision = typeof snapshot?.cardUiIdentity?.cardRevision === 'string'
    ? snapshot.cardUiIdentity.cardRevision
    : '';
  const msgId = typeof messageId === 'string' || typeof messageId === 'number'
    ? String(messageId)
    : '';
  if (!bindingId || !scope || !expectedRevision || !cardRevision || !msgId) return null;
  return {
    bindingId,
    scope,
    expectedRevision,
    cardRevision,
    messageId: msgId,
  };
}

/**
 * Build the exact RPC payload for `api.rpc('play', 'turnStateChanges', req)`.
 */
export function buildTurnStateChangesRequest({ snapshot, messageId } = {}) {
  const identity = extractTurnStateChangesIdentity({ snapshot, messageId });
  if (!identity) return null;
  return {
    bindingId: identity.bindingId,
    scope: { ...identity.scope },
    expectedRevision: identity.expectedRevision,
    cardRevision: identity.cardRevision,
    messageId: identity.messageId,
  };
}

/**
 * Strictly validate response shape and all 4 identity fields.
 */
export function isMatchingTurnStateChangesResponse(response, expectedIdentity) {
  if (!response || typeof response !== 'object' || !expectedIdentity) return false;
  if (!VALID_STATUSES.has(response.status)) return false;
  if (!Array.isArray(response.changes)) return false;
  if (response.status !== 'changed' && response.changes.length !== 0) return false;
  if (!sameScope(response.scope, expectedIdentity.scope)) return false;
  if (String(response.revision) !== expectedIdentity.expectedRevision) return false;
  if (String(response.cardRevision) !== expectedIdentity.cardRevision) return false;
  if (String(response.messageId) !== expectedIdentity.messageId) return false;
  return true;
}

export function getTurnStateChangesStatusMeta(status) {
  return STATUS_META[status] || STATUS_META.unavailable;
}

/**
 * Format scalar values while preserving exact original primitive types (0, false, "").
 */
export function formatTurnStateScalar(value) {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value === '' ? '""（空文本）' : value;
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function createTurnStateChangesController({
  callRpc,
  getCurrentIdentity = () => null,
  isAllowed = () => true,
  onChange = () => {},
} = {}) {
  let status = 'idle';
  let viewMode = 'diff';
  let identity = null;
  let data = null;
  let error = null;
  let invalidReason = '';
  let seq = 0;

  const emit = () => {
    onChange(getState());
  };

  const getState = () => ({
    status,
    viewMode,
    identity: identity ? { ...identity, scope: { ...identity.scope } } : null,
    data: data ? { ...data, changes: data.changes.map(row => ({ ...row })) } : null,
    error,
    invalidReason,
  });

  const invalidate = (reason = 'invalidated') => {
    seq += 1;
    identity = null;
    data = null;
    error = null;
    invalidReason = String(reason || 'invalidated');
    status = 'idle';
    emit();
  };

  const syncIdentity = (nextIdentity, { allowed = true } = {}) => {
    if (!allowed || !isAllowed()) {
      invalidate('revoked');
      return false;
    }
    if (!nextIdentity || (identity && !sameTurnStateChangesIdentity(identity, nextIdentity))) {
      invalidate('identity-changed');
      return false;
    }
    return true;
  };

  const setViewMode = (nextMode) => {
    if (!VALID_VIEW_MODES.has(nextMode) || nextMode === viewMode) return;
    viewMode = nextMode;
    emit();
  };

  const load = async (nextIdentity) => {
    if (!isAllowed()) {
      invalidate('revoked');
      return { ok: false, reason: 'revoked' };
    }
    if (!nextIdentity || !sameTurnStateChangesIdentity(nextIdentity, nextIdentity)) {
      invalidate('missing-identity');
      return { ok: false, reason: 'missing-identity' };
    }
    const mySeq = ++seq;
    const reqIdentity = {
      bindingId: nextIdentity.bindingId,
      scope: { ...nextIdentity.scope },
      expectedRevision: nextIdentity.expectedRevision,
      cardRevision: nextIdentity.cardRevision,
      messageId: nextIdentity.messageId,
    };
    identity = reqIdentity;
    data = null;
    error = null;
    invalidReason = '';
    status = 'loading';
    emit();

    let response;
    try {
      response = await callRpc({
        bindingId: reqIdentity.bindingId,
        scope: { ...reqIdentity.scope },
        expectedRevision: reqIdentity.expectedRevision,
        cardRevision: reqIdentity.cardRevision,
        messageId: reqIdentity.messageId,
      });
    } catch (err) {
      if (mySeq !== seq || !isAllowed() || !sameTurnStateChangesIdentity(getCurrentIdentity(), reqIdentity)) {
        return { ok: false, reason: 'stale' };
      }
      data = null;
      error = {
        code: typeof err?.code === 'string' ? err.code : 'TURN_STATE_CHANGES_FAILED',
        message: typeof err?.message === 'string' && err.message.trim()
          ? err.message
          : '未能读取本楼变化记录。',
      };
      status = 'error';
      emit();
      return { ok: false, reason: 'error', error };
    }

    if (mySeq !== seq) return { ok: false, reason: 'stale' };
    if (!isAllowed()) {
      invalidate('revoked');
      return { ok: false, reason: 'revoked' };
    }
    const liveIdentity = getCurrentIdentity();
    if (!sameTurnStateChangesIdentity(liveIdentity, reqIdentity)) {
      invalidate('identity-changed');
      return { ok: false, reason: 'identity-changed' };
    }
    if (!isMatchingTurnStateChangesResponse(response, reqIdentity)) {
      invalidate('response-mismatch');
      return { ok: false, reason: 'response-mismatch' };
    }

    data = {
      scope: { ...response.scope },
      revision: String(response.revision),
      cardRevision: String(response.cardRevision),
      messageId: String(response.messageId),
      status: response.status,
      changes: response.changes.map(item => ({
        key: String(item.key ?? ''),
        label: String(item.label ?? item.key ?? ''),
        before: item.before,
        after: item.after,
      })),
    };
    error = null;
    status = 'loaded';
    emit();
    return { ok: true, data };
  };

  return Object.freeze({
    load,
    setViewMode,
    invalidate,
    syncIdentity,
    getState,
  });
}

function makeEl(doc, tag, attrs = {}, text = '') {
  const node = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'className') node.className = v;
    else node.setAttribute(k, String(v));
  }
  if (text !== undefined && text !== null && text !== '') node.textContent = String(text);
  return node;
}

/**
 * Pure read-only DOM renderer (uses textContent only; zero write/recompute/script/workshop buttons).
 */
export function renderTurnStateChangesDom(container, state, { onViewModeChange } = {}) {
  const doc = container.ownerDocument;
  container.replaceChildren();

  if (state.status === 'idle') {
    const empty = makeEl(doc, 'div', { className: 'rph-tsc-state', 'data-tsc-status': 'idle' });
    empty.textContent = state.invalidReason === 'revoked'
      ? '面板查看权限已失效，已清空本楼变化内容。'
      : state.invalidReason === 'identity-changed'
        ? '会话、分支、修订或作品版本已变化，已清空旧变化记录。'
        : state.invalidReason === 'response-mismatch'
          ? '返回结果与当前楼层或绑定身份不符，已丢弃。'
          : '请选择已保存的助手回复查看本楼变化。';
    container.appendChild(empty);
    return;
  }

  if (state.status === 'loading') {
    container.appendChild(makeEl(doc, 'div', { className: 'rph-tsc-state', 'data-tsc-status': 'loading' }, '正在读取本楼变化记录…'));
    return;
  }

  if (state.status === 'error') {
    const box = makeEl(doc, 'div', { className: 'rph-tsc-state is-error', 'data-tsc-status': 'error', 'data-tsc-error-code': state.error?.code || '' });
    box.appendChild(makeEl(doc, 'div', { className: 'rph-tsc-label' }, '读取失败'));
    box.appendChild(makeEl(doc, 'p', { className: 'rph-tsc-desc' }, state.error?.message || '未能读取本楼变化记录。'));
    container.appendChild(box);
    return;
  }

  const data = state.data;
  const meta = getTurnStateChangesStatusMeta(data.status);

  const header = makeEl(doc, 'div', { className: 'rph-tsc-head', 'data-tsc-status': data.status });
  header.appendChild(makeEl(doc, 'div', { className: 'rph-tsc-label' }, meta.label));
  header.appendChild(makeEl(doc, 'p', { className: 'rph-tsc-desc' }, meta.description));
  container.appendChild(header);

  if (data.status !== 'changed') return;

  const modeBar = makeEl(doc, 'div', { className: 'rph-tsc-modes', role: 'group', 'aria-label': '显示方式' });
  for (const mode of TURN_STATE_VIEW_MODES) {
    const btn = makeEl(doc, 'button', {
      type: 'button',
      className: `rph-tsc-mode-btn${state.viewMode === mode.id ? ' is-active' : ''}`,
      'data-tsc-view-mode': mode.id,
      'aria-pressed': state.viewMode === mode.id ? 'true' : 'false',
    }, mode.label);
    btn.addEventListener('click', () => onViewModeChange?.(mode.id));
    modeBar.appendChild(btn);
  }
  container.appendChild(modeBar);

  const list = makeEl(doc, 'ul', { className: 'rph-tsc-list', 'data-tsc-view': state.viewMode });
  for (const row of data.changes) {
    const li = makeEl(doc, 'li', { className: 'rph-tsc-row', 'data-tsc-key': row.key });
    li.appendChild(makeEl(doc, 'span', { className: 'rph-tsc-row-label' }, row.label));
    const valEl = makeEl(doc, 'span', { className: 'rph-tsc-row-value' });
    const beforeText = formatTurnStateScalar(row.before);
    const afterText = formatTurnStateScalar(row.after);
    if (state.viewMode === 'after') {
      valEl.textContent = afterText;
    } else if (state.viewMode === 'before') {
      valEl.textContent = beforeText;
    } else {
      valEl.textContent = `${beforeText} → ${afterText}`;
    }
    li.appendChild(valEl);
    list.appendChild(li);
  }
  container.appendChild(list);
}

/**
 * Open a standalone read-only modal displaying public turn state changes for a single message.
 */
export function openTurnStateChangesInspector({
  api,
  bootstrap,
  snapshot,
  messageId,
  document: doc = globalThis.document,
  getCurrentSnapshot = () => snapshot,
  getCurrentMessageId = () => messageId,
  isAllowed = () => true,
} = {}) {
  const runtimeId = snapshot?.archiveBinding?.scope?.runtimeId || snapshot?.runtimeId || '';
  if (bootstrap && !supportsTurnStateChanges(bootstrap, runtimeId)) {
    return null;
  }

  const dialog = makeEl(doc, 'dialog', {
    className: 'rph-turn-state-changes-dialog',
    'data-rph-turn-state-changes': 'true',
    'aria-label': '本楼变化（只读）',
  });
  const titleBar = makeEl(doc, 'div', { className: 'rph-tsc-titlebar' });
  titleBar.appendChild(makeEl(doc, 'h2', { className: 'rph-tsc-title' }, '本楼变化（只读）'));
  const closeBtn = makeEl(doc, 'button', { type: 'button', className: 'rph-tsc-close', 'data-tsc-close': 'true' }, '关闭');
  titleBar.appendChild(closeBtn);
  const body = makeEl(doc, 'div', { className: 'rph-tsc-body' });
  dialog.append(titleBar, body);

  const unregister = registerModalSurface(dialog, {
    doc,
    variant: 'info',
    restoreFocus: typeof globalThis.HTMLElement === 'function',
  });
  const getCurrentIdentity = () => extractTurnStateChangesIdentity({
    snapshot: getCurrentSnapshot(),
    messageId: getCurrentMessageId(),
  });

  const controller = createTurnStateChangesController({
    callRpc: req => api.rpc('play', 'turnStateChanges', req),
    getCurrentIdentity,
    isAllowed,
    onChange: nextState => {
      renderTurnStateChangesDom(body, nextState, {
        onViewModeChange: mode => controller.setViewMode(mode),
      });
    },
  });

  const close = () => {
    controller.invalidate('closed');
    if (typeof dialog.close === 'function') {
      if (dialog.open) dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
    dialog.remove();
    unregister();
  };

  closeBtn.addEventListener('click', close);
  dialog.addEventListener('close', () => {
    controller.invalidate('closed');
    dialog.remove();
    unregister();
  }, { once: true });

  doc.body.appendChild(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');

  const initialIdentity = extractTurnStateChangesIdentity({ snapshot, messageId });
  void controller.load(initialIdentity);

  return Object.freeze({
    dialog,
    controller,
    close,
    syncIdentity(nextSnapshot, nextMessageId, opts) {
      return controller.syncIdentity(
        extractTurnStateChangesIdentity({ snapshot: nextSnapshot, messageId: nextMessageId }),
        opts
      );
    },
  });
}

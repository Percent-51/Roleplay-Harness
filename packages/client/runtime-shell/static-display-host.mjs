import { panelResourceSummary } from './panel-resource-feedback.mjs';
import { canLoadCardResource } from './card-capabilities-v11.mjs';
import { sanitizeDisplayHtml, displayDocumentParts } from '../../compatibility/play-display-regex.mjs';

export function classifyPanelErrorCategory(code, error, { highCompat = false } = {}) {
  const c = String(code || error?.code || 'ORIGINAL_UI_RENDER');
  const dynamicCode = c === 'ST_PANEL_DYNAMIC_CODE' || /unsafe-eval|Refused to evaluate a string as JavaScript/i.test(String(error?.message || ''));
  if (
    c === 'ST_AUTHOR_PANEL_AUTHORIZATION_REQUIRED'
    || c === 'CUSTOM_UI_CAPABILITY_DENIED'
  ) {
    return 'user-denied';
  }
  if (c === 'CUSTOM_UI_CAPABILITY_STALE' || c === 'ST_AUTHOR_PANEL_SCOPE') {
    return 'scope';
  }
  if (
    (!highCompat && (dynamicCode || c === 'ST_PANEL_REMOTE_DOCUMENT'))
    || c === 'ST_AUTHOR_PANEL_NETWORK_DENIED'
    || c === 'ST_PANEL_RESOURCE_UNDECLARED'
    || c === 'ST_STAGE_APP_STALE'
  ) {
    return 'host-blocked';
  }
  if (
    /^(?:ORIGINAL_UI_RESOURCE_|CUSTOM_UI_ORIGINAL_RESOURCE_|ST_PANEL_RESOURCE_)/.test(c)
    || c === 'ST_TEMPLATE_LOCAL_ONLY'
    || c === 'ST_PANEL_REMOTE_DOCUMENT'
    || (Array.isArray(error?.resources) && error.resources.length > 0)
  ) {
    return 'dependency-unavailable';
  }
  return 'read-failed';
}

// Keep the inline fallback until the play host has received the failure.
export function publishPanelDiagnostic(node, diagnostic, receive, mode) {
  if (!receive) return;
  try {
    const category = node?.dataset?.panelErrorCategory;
    if (diagnostic && typeof diagnostic === 'object' && category && !diagnostic.category && !Object.isFrozen(diagnostic)) {
      diagnostic.category = category;
    }
    receive(diagnostic);
    if (
      mode === 'diagnostic'
      && (node.dataset.panelState === 'failed' || node.dataset.panelState === 'unauthorized' || node.dataset.panelState === 'dependency')
    ) {
      node.hidden = true;
    }
  } catch { /* A broken inspector must not interrupt the panel or hide its error. */ }
}

export function classifyPlayerNameStaleError(next, prior, { readFailed = false, target = '开场/卡内行动' } = {}) {
  const mk = (issue, message) => {
    const err = new Error(message);
    err.code = 'ST_OPENING_STALE';
    err.playerNameIssue = issue;
    return err;
  };
  if (readFailed || !next?.revision) {
    return mk('player-read-failed', `暂未能读取当前玩家人设，请核对后重新选择${target}。`);
  }
  if (prior && (next.revision !== prior.revision || next.name !== prior.name)) {
    return mk('player-changed', `玩家人设已变更，请重新选择${target}后再放入草稿。`);
  }
  if (typeof next.name !== 'string' || !next.name.trim()) {
    return mk('player-name-missing', `尚未设置玩家人设姓名，请先在「玩家人设」中设置姓名后，再重新选择${target}。`);
  }
  if (/[|/{}\\\p{Cc}\p{Zl}\p{Zp}]/u.test(next.name)) {
    return mk('player-name-invalid', `当前玩家人设姓名含不支持的特殊字符，请修改后再重新选择${target}。`);
  }
  return null;
}

// Host-owned feedback never replaces the story or the author document. A slow
// mount gets one status; only the host can offer a local-only retry.
export function panelFeedback(node, error, { title, source, scriptIndex, highCompat = false, onLocalOnly, onSwitchHighCompat, onTrustRemote, remoteFeedback } = {}) {
  const doc = node.ownerDocument, code = error.code || 'ORIGINAL_UI_RENDER';
  const actionBlocked = code === 'ST_OPENING_STALE';
  const denied = code === 'CUSTOM_UI_CAPABILITY_DENIED' || code === 'CUSTOM_UI_CAPABILITY_STALE';
  const passive = code === 'ST_AUTHOR_PANEL_AUTHORIZATION_REQUIRED';
  const dynamicCode = code === 'ST_PANEL_DYNAMIC_CODE' || /unsafe-eval|Refused to evaluate a string as JavaScript/i.test(String(error?.message || ''));
  const remoteBlocked = !dynamicCode && (code === 'ST_AUTHOR_PANEL_NETWORK_DENIED' || code === 'ST_PANEL_RESOURCE_UNDECLARED' || /^(?:ORIGINAL_UI_RESOURCE_|CUSTOM_UI_ORIGINAL_RESOURCE_|ST_PANEL_RESOURCE_)/.test(code));
  const dependency = dynamicCode || remoteBlocked || code === 'ST_PANEL_REMOTE_DOCUMENT' || Boolean(error.resources?.length) || code === 'ST_TEMPLATE_LOCAL_ONLY';
  const state = actionBlocked ? 'action-blocked' : denied || passive ? 'unauthorized' : dependency ? 'dependency' : 'failed';
  const category = classifyPanelErrorCategory(code, error, { highCompat });
  const resourceHint = panelResourceSummary(code, error.resource);
  const text = actionBlocked ? (String(error?.message || '').trim() || '请核对当前玩家人设或开场状态后，重新选择开场/卡内行动。')
    : passive ? '卡内脚本未授权，当前显示静态内容。'
    : code === 'ORIGINAL_UI_DRAFT_BUSY' ? '已保留你的输入。请先处理当前草稿，再点击卡内按钮。'
    : code === 'ST_STAGE_STORAGE_FAILED' ? '面板本地数据读写失败，请重新打开存档核对最新内容。'
    : code === 'QuotaExceededError' ? '此面板的存储空间已满，刚才的改动可能没有保存。'
    : resourceHint ? resourceHint
    : dynamicCode ? (highCompat
      ? '浏览器阻止了面板运行动态脚本，正文仍可阅读。'
      : '严格沙盒模式已阻止面板运行动态脚本。可以继续读正文；确认信任这张卡后，再考虑切回默认全兼容。')
    : code === 'ST_PANEL_REMOTE_DOCUMENT' ? (highCompat
      ? '面板需要加载外部网页。请先核对来源，正文仍可阅读。'
      : '严格沙盒模式已阻止面板打开外部网页。正文仍可阅读；确认信任来源后，可切回默认全兼容。')
    : code === 'ST_TEMPLATE_LOCAL_ONLY' ? '底栏需要外部资源，部分功能暂不可用。'
    : remoteBlocked ? '部分卡内素材未能加载，可继续阅读正文。'
    : dependency ? '外部资源未能加载，部分功能暂不可用。' : '面板未能正常显示，仍可继续阅读正文。';
  node.className = 'rph-panel-feedback';
  node.dataset.panelState = state;
  node.dataset.panelErrorCategory = category;
  node.hidden = remoteFeedback === 'diagnostic' && !actionBlocked && (remoteBlocked || code === 'ST_PANEL_REMOTE_DOCUMENT');
  node.dataset.panelErrorKind = actionBlocked ? 'action-blocked' : dynamicCode ? 'dynamic-code' : (remoteBlocked || code === 'ST_PANEL_REMOTE_DOCUMENT') ? 'remote-dependency' : state;
  node.dataset.diagnosticCode = code;
  node.setAttribute('role', state === 'failed' || actionBlocked ? 'alert' : 'status');
  node.style.cssText = 'padding:10px 12px;border-radius:10px;background:var(--bg-elevated,Canvas);color:var(--text-primary,CanvasText);font:14px/1.55 system-ui;overflow-wrap:anywhere';
  node.textContent = title ? `${title}：${text}` : text;
  if (error.resources?.length && onLocalOnly) {
    const retry = doc.createElement('button'); retry.type = 'button'; retry.dataset.localTemplateRetry = '';
    retry.style.cssText = 'display:block;margin-top:6px;min-height:44px;padding:6px 12px;font:inherit;border:1px solid currentColor;border-radius:9px;color:var(--accent,inherit);background:transparent';
    retry.textContent = '仅运行本地内容'; retry.addEventListener('click', onLocalOnly); node.append(retry);
  }
  if (!highCompat && (dynamicCode || code === 'ST_PANEL_REMOTE_DOCUMENT') && typeof onSwitchHighCompat === 'function') {
    const btn = doc.createElement('button'); btn.type = 'button'; btn.dataset.action = 'st-panel-switch-high-compat';
    btn.style.cssText = 'display:inline-block;margin-top:6px;margin-right:8px;min-height:32px;padding:4px 12px;font:inherit;border:1px solid var(--accent,#2864b7);border-radius:8px;background:var(--accent,#2864b7);color:#fff;cursor:pointer';
    btn.textContent = '切回默认全兼容'; btn.addEventListener('click', onSwitchHighCompat); node.append(btn);
  }
  if (!node.hidden && code === 'ST_PANEL_REMOTE_DOCUMENT' && typeof onTrustRemote === 'function') {
    const btn = doc.createElement('button'); btn.type = 'button'; btn.dataset.action = 'st-panel-trust-remote';
    btn.style.cssText = 'display:inline-block;margin-top:6px;min-height:32px;padding:4px 12px;font:inherit;border:1px solid var(--accent,#2864b7);border-radius:8px;background:transparent;color:var(--accent,#2864b7);cursor:pointer';
    btn.textContent = '一键信任本卡外链'; btn.addEventListener('click', onTrustRemote); node.append(btn);
  }
  const details = doc.createElement('details'), summary = doc.createElement('summary');
  summary.textContent = '查看详情'; summary.style.cursor = 'pointer';
  const detail = doc.createElement('div');
  // The author runtimes both number scripts starting at one. Zero is bootstrap.
  const position = Number.isInteger(scriptIndex) && scriptIndex > 0 ? `脚本 ${scriptIndex}` : '';
  const reason = state === 'failed' && !resourceHint ? [source, position, error.message].filter(Boolean).join(' · ')
    : code === 'CUSTOM_UI_CAPABILITY_DENIED' && error.resources?.length ? '仅原生：需网络授权，未批准' : '';
  detail.textContent = actionBlocked ? '请按上述提示核对后再重新点击选择。'
    : (reason ? reason + '。' : '') + (denied || passive ? '如需互动，请先检查这张卡的授权。'
    : dependency ? '个别功能可能不可用，无需重新发送本轮消息。' : '可以重新打开当前存档，或改用正文阅读。');
  details.append(summary, detail); node.append(details);
  return reason;
}

/** Explicit player confirmation bar for non-slash plain text sent via triggerSlash (never auto-sends). */
export function panelDraftOffer(node, { text, title, onAccept, onDismiss } = {}) {
  const doc = node.ownerDocument;
  const preview = String(text ?? '');
  if (!preview.trim()) return;
  node.hidden = false;
  node.className = 'rph-panel-feedback';
  node.dataset.panelState = 'draft-offer';
  node.dataset.diagnosticCode = 'ST_COMMAND_UNSUPPORTED';
  node.dataset.panelDraftOffer = 'true';
  node.setAttribute('role', 'status');
  node.style.cssText = 'box-sizing:border-box;max-width:100%;padding:8px 10px;border-radius:10px;background:var(--bg-elevated,var(--surface,rgba(30,41,59,.06)));color:var(--text-primary,CanvasText);font:13px/1.45 system-ui;overflow-wrap:anywhere;border:1px solid var(--border-strong,rgba(148,163,184,.45));display:flex;flex-direction:column;gap:6px;scroll-margin-bottom:16px';
  node.replaceChildren();
  const head = doc.createElement('div');
  head.style.cssText = 'flex-shrink:0';
  head.textContent = `${title ? `${title}：` : ''}卡内按钮发出了普通文本（非斜杠命令），系统不会自动发送；你可以先放入聊天草稿自行核对后再发送。`;
  const quote = doc.createElement('pre');
  quote.dataset.panelDraftPreview = '';
  quote.style.cssText = 'box-sizing:border-box;flex:0 1 auto;min-height:52px;max-height:clamp(64px,24vh,132px);margin:0;padding:6px 10px;border-radius:8px;background:var(--bg-surface,rgba(15,23,42,.18));border:1px solid var(--border-subtle,rgba(148,163,184,.25));font:12.5px/1.5 var(--font-mono,monospace);white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto';
  quote.textContent = preview;
  const actions = doc.createElement('div');
  actions.style.cssText = 'display:flex;flex-shrink:0;flex-wrap:wrap;gap:8px;align-items:center';
  const acceptBtn = doc.createElement('button');
  acceptBtn.type = 'button';
  acceptBtn.dataset.action = 'st-panel-accept-draft';
  acceptBtn.style.cssText = 'min-height:32px;padding:4px 12px;border-radius:8px;border:1px solid var(--accent,#2864b7);background:var(--accent,#2864b7);color:#fff;font:inherit;cursor:pointer';
  acceptBtn.textContent = '放入聊天草稿';
  acceptBtn.addEventListener('click', event => onAccept?.(preview, event));
  const dismissBtn = doc.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.dataset.action = 'st-panel-dismiss-draft';
  dismissBtn.style.cssText = 'min-height:32px;padding:4px 10px;border-radius:8px;border:1px solid var(--border-strong,rgba(148,163,184,.45));background:transparent;color:inherit;font:inherit;cursor:pointer';
  dismissBtn.textContent = '忽略';
  dismissBtn.addEventListener('click', () => {
    node.hidden = true;
    node.style.display = 'none';
    node.removeAttribute('data-panel-draft-offer');
    onDismiss?.();
  });
  actions.append(acceptBtn, dismissBtn);
  node.append(head, quote, actions);
}

const recentHeights = new WeakMap();
export function panelSizing(doc, identity, target) {
  if (!recentHeights.has(doc)) recentHeights.set(doc, new Map());
  const cache = recentHeights.get(doc);
  const key = JSON.stringify([identity, Math.round((target.clientWidth || doc.defaultView.innerWidth) / 40)]);
  return {
    initial: cache.get(key) ?? 224,
    measure(frame, height) {
      if (!Number.isFinite(height) || height <= 0) return;
      const px = Math.max(80, Math.min(24000, Math.ceil(height)));
      frame.style.height = `${px}px`;
      cache.delete(key); cache.set(key, Math.min(720, px));
      if (cache.size > 128) cache.delete(cache.keys().next().value);
    },
  };
}

export function panelLoading(target) {
  const doc = target.ownerDocument, notice = doc.createElement('div');
  let frame;
  notice.setAttribute('role', 'status'); notice.className = 'rph-panel-feedback';
  notice.dataset.panelState = 'loading';
  notice.style.cssText = 'padding:8px 12px;color:var(--text-secondary,inherit);font:14px/1.5 system-ui';
  const timer = doc.defaultView.setTimeout(() => {
    notice.textContent = '正在加载面板…'; target.append(notice);
  }, 180);
  const finish = () => {
    doc.defaultView.clearTimeout(timer); notice.remove();
    frame?.removeEventListener('load', finish);
    if (frame?.dataset.panelState === 'loading') frame.dataset.panelState = 'ready';
  };
  return { finish, watch(node) {
    frame = node;
    frame.dataset.panelState = 'loading';
    // Native guests signal readiness through the existing lease instead.
    if (frame.localName === 'iframe') frame.addEventListener('load', finish, { once: true });
  } };
}

function unwrapFencedHtmlDocument(html) {
  const raw = String(html ?? '');
  const match = /^\s*```(?:html)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/i.exec(raw);
  if (match && (/<(?:!doctype\s+html|html|head|body)\b/i.test(match[1]) || (/<style\b/i.test(match[1]) && /<div\b/i.test(match[1]))))
    return match[1];
  return raw;
}

export function staticDisplayLayer(html) {
  const safe = sanitizeDisplayHtml(unwrapFencedHtmlDocument(html));
  return { safe, parts: displayDocumentParts(safe.html) };
}

export function staticDisplayDraftOptions(doc, html) {
  let layer = staticDisplayLayer(html);
  while (layer.parts) layer = staticDisplayLayer(layer.parts.body);
  const template = doc.createElement('template');
  template.innerHTML = '<div data-surface-content>' + layer.safe.html + '</div>';
  const root = template.content.firstElementChild;
  const maySelect = layer.safe.html.includes('data-rph-choice="pick ');
  const options = [...root.querySelectorAll('[data-display-action="fill-draft"]')].map(node => {
    if (node.closest('[disabled],[aria-disabled="true"],[readonly]')) return null;
    const selector = node.getAttribute('data-display-fill-selector');
    return node.getAttribute('data-display-fill-text') ??
      (/^(?:\.[\w-]+|#[\w-]+)$/.test(selector ?? '') ? node.querySelector(selector)?.textContent?.trim() ?? '' : '');
  });
  // ST may supply original markup, AT an already cleaned projection. Register the
  // same static choices the opaque frame will see, never a string sent by the frame.
  if (maySelect) options.push(...staticDisplayInteractionRuntime(null, root));
  return options;
}

export const displayDraftBox = doc => doc.querySelector('#island-textarea, #m-play-input, #mrp-input, form[aria-label="发送玩家消息"] textarea');

/** Bind the player's draft before awaiting a permission read. */
export function watchPanelDraft(doc) {
  const box = displayDraftBox(doc);
  const initial = box?.value;
  let edited = false;
  const markEdited = () => { edited = true; };
  box?.addEventListener('input', markEdited);
  return {
    box,
    get initial() { return initial; },
    get unchanged() { return !edited && box?.isConnected && box === displayDraftBox(doc) && box.value === initial; },
    get busy() { return edited || Boolean(initial || box?.value) || box !== displayDraftBox(doc); },
    stop() { box?.removeEventListener('input', markEdited); },
    fill(text, { owner, focus = true } = {}) {
      const follows = owner && owner.box === box && owner.unchanged;
      if (edited || !follows && (initial || box?.value)) return { code: 'ORIGINAL_UI_DRAFT_BUSY', message: '已保留你的输入。请先处理当前草稿，再点击卡内按钮。' };
      if (!box?.isConnected || box !== displayDraftBox(doc) || !fillStaticDisplayDraft(doc, text, { focus }))
        return { code: 'ORIGINAL_UI_DRAFT_BUSY', message: '输入框暂时不可用，请稍后再点击卡内按钮。' };
    },
    fillUnchanged(text, { focus = true } = {}) {
      if (edited || !box?.isConnected || box !== displayDraftBox(doc) || box.value !== initial)
        return { code: 'ORIGINAL_UI_DRAFT_BUSY', message: '已保留你的输入。请先处理当前草稿，再点击卡内按钮。' };
      if (!fillStaticDisplayDraft(doc, text, { focus }))
        return { code: 'ORIGINAL_UI_DRAFT_BUSY', message: '输入框暂时不可用，请稍后再点击卡内按钮。' };
    },
  };
}

// One owner per mount. An input event permanently breaks ownership, even if
// the player subsequently restores the exact text supplied by the page.
export function panelSelection(doc) {
  let held;
  const release = () => {
    held?.watch.stop();
    held = undefined;
  };
  return {
    release,
    get active() { return Boolean(held); },
    current(revision) {
      if (held && (held.revision !== revision || !held.watch.unchanged)) release();
      return held?.watch;
    },
    remember(revision, box, text) {
      release();
      if (box && box === displayDraftBox(doc) && box.value === text)
        held = { revision, watch: watchPanelDraft(doc) };
    },
  };
}

// A preview permits a single explicit replacement; only a selection initially
// placed in an empty composer can follow later clicks.
export function panelDraftActions({ document: doc, notice, title, revision, verify, report }) {
  let pending;
  const selection = panelSelection(doc);
  function clearOffer() {
    if (!pending) return;
    pending.watch.stop();
    if (pending.offered && notice.dataset.panelState === 'draft-offer') {
      notice.hidden = true;
      notice.style.display = 'none';
      notice.removeAttribute('data-panel-draft-offer');
      notice.replaceChildren();
    }
    pending = undefined;
  }
  function sync() {
    if (!pending && !selection.active) return;
    const current = revision();
    selection.current(current);
    if (pending && (pending.revision !== current || !pending.watch.unchanged)) clearOffer();
  }
  async function request(text, mode) {
    const cancel = mode === 'cancel';
    if (!cancel && (typeof text !== 'string' || !text.trim())) return;
    clearOffer();
    const at = revision();
    const owner = selection.current(at);
    if (at == null || cancel && !owner) return;
    const watch = watchPanelDraft(doc);
    const action = { revision: at, watch };
    pending = action;
    const selectionClick = mode === 'interaction' || cancel;
    const follows = selectionClick && owner && owner.box === watch.box;
    const apply = manual => {
      if (pending !== action) return;
      clearOffer();
      if (at !== revision()) return;
      if (!watch.unchanged || mode === 'nested' && watch.busy ||
          !manual && watch.busy && !(follows && selection.current(at) === owner)) {
        report({ code: 'ORIGINAL_UI_DRAFT_BUSY', message: '已保留你的输入。请先处理当前草稿，再点击卡内按钮。' });
        return;
      }
      selection.release();
      if (!fillStaticDisplayDraft(doc, cancel ? '' : text, { focus: manual || !selectionClick })) {
        report({ code: 'ORIGINAL_UI_DRAFT_BUSY', message: '输入框暂时不可用，请稍后再点击卡内按钮。' });
        return;
      }
      if (!manual && mode === 'interaction') selection.remember(at, watch.box, text);
    };
    const failed = cause => {
      if (pending !== action) return;
      clearOffer();
      selection.release();
      report(cause);
    };
    try {
      await verify(Boolean(follows));
      if (pending !== action) return;
      if (at !== revision() || !watch.unchanged) { clearOffer(); return; }
      if (mode !== 'review' && mode !== 'nested' && (!watch.busy || follows)) return apply(false);
      action.offered = true;
      panelDraftOffer(notice, { text, title,
        onDismiss: () => { if (pending === action) clearOffer(); },
        onAccept: async (_, event) => {
          const button = event.currentTarget;
          if (!event.isTrusted || button.disabled || !button.isConnected || pending !== action) return;
          button.disabled = true;
          try {
            await verify();
            if (button.isConnected && notice.contains(button)) apply(true);
          } catch (cause) { failed(cause); }
        },
      });
    } catch (cause) { failed(cause); }
  }
  return { request, sync, close() { clearOffer(); selection.release(); } };
}

/** Use the current composer's existing input listener; no model, command, or clipboard effect. */
export function fillStaticDisplayDraft(doc, text, { focus = true } = {}) {
  const box = displayDraftBox(doc);
  if (!box || box.disabled || box.readOnly) return false;
  const setter = Object.getOwnPropertyDescriptor(doc.defaultView.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(box, text);
  box.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
  if (focus) box.focus();
  return true;
}

export function receiveStaticDisplayDraft(event, { iframe, token, options, onFill }) {
  const data = event.data;
  if (!event.source || event.source !== iframe.contentWindow || event.origin !== 'null' || !token || data?.token !== token ||
    data.type !== 'message-display.fill-draft' || !Number.isSafeInteger(data.index) || !Object.hasOwn(options, data.index)) return false;
  const entry = options[data.index];
  if (typeof entry === 'string') {
    if (iframe.isConnected === false || Object.keys(data).some(k => !['type', 'token', 'index'].includes(k))) return false;
    if (iframe.ownerDocument) {
      const box = displayDraftBox(iframe.ownerDocument);
      if (!box || box.value || box.disabled || box.readOnly) return false;
    }
    return onFill(entry) !== false;
  }
  const indices = data.choices;
  if (!iframe.isConnected || !Array.isArray(entry) || !Array.isArray(indices) || !indices.length || indices.length > entry.length ||
      new Set(indices).size !== indices.length || Object.keys(data).some(k => !['type', 'token', 'index', 'choices'].includes(k))) return false;
  const lines = [];
  for (const i of indices) {
    if (!Number.isSafeInteger(i) || !Object.hasOwn(entry, i)) return false;
    lines.push(entry[i]);
  }
  const box = displayDraftBox(iframe.ownerDocument);
  if (!box || box.value || box.disabled || box.readOnly) return false;
  return onFill(lines.join('\n')) !== false;
}

/** Embed resources through the existing per-card lease; the static iframe never accesses the network. */
export async function prepareStaticDisplayImages({ document: doc, html, play, networkAuthorization, fetch: fetcher = globalThis.fetch }) {
  const template = doc.createElement('template'); template.innerHTML = html;
  const images = [...template.content.querySelectorAll('img[data-display-image-url]')];
  if (!images.length) return { html, async close() {} };
  const card = play?.cardUiIdentity, binding = networkAuthorization;
  if (!card || ['workspaceId', 'runtimeId', 'workId', 'cardRevision'].some(key => binding?.card?.[key] !== card[key]) || !binding?.service?.read)
    return { html, async close() {} };
  const grant = await binding.service.read({ card });
  if (['workspaceId', 'runtimeId', 'workId', 'cardRevision'].some(key => grant?.card?.[key] !== card[key]))
    throw Object.assign(new Error('网络授权回执不属于当前作品卡版本'), { code: 'CUSTOM_UI_CAPABILITY_STALE' });
  if (!canLoadCardResource(grant, 'image')) return { html, async close() {} };
  const declaration = doc.createElement('div');
  for (const image of images) { const node = doc.createElement('img'); node.setAttribute('src', image.getAttribute('data-display-image-url')); declaration.append(node); }
  const resource = await binding.service.prepareOriginalUi({ card, scope: play.memoryScope,
    document: `<!doctype html><html><head></head><body>${declaration.innerHTML}</body></html>` });
  const close = () => binding.service.releaseOriginalUi({ card, resourceId: resource.resourceId });
  try {
    const loaded = new Map();
    for (const image of images) {
      const url = image.getAttribute('data-display-image-url');
      if (!loaded.has(url)) {
        const route = new URL(resource.url, doc.baseURI); route.searchParams.set('url', url); route.searchParams.set('kind', 'binary');
        const response = await fetcher(route.href, { credentials: 'omit' });
        if (!response.ok) {
          const error = await response.json();
          throw Object.assign(new Error(error.error?.message ?? `图片 HTTP ${response.status}`), { code: error.error?.code ?? 'ST_PANEL_RESOURCE_HTTP' });
        }
        const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (!/^image\/(?:png|jpeg|gif|webp|svg\+xml)$/.test(type ?? ''))
          throw Object.assign(new Error('图片资源不是支持的图像类型'), { code: 'ST_PANEL_RESOURCE_TYPE' });
        const bytes = new Uint8Array(await response.arrayBuffer()); let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        const data = `data:${type};base64,${doc.defaultView.btoa(binary)}`;
        if (!sanitizeDisplayHtml(`<img src="${data}">`).html.includes('src='))
          throw Object.assign(new Error('图片未通过静态净化'), { code: 'ST_PANEL_RESOURCE_TYPE' });
        loaded.set(url, data);
      }
      image.setAttribute('src', loaded.get(url)); image.removeAttribute('hidden'); image.removeAttribute('data-display-image-url');
      if (image.nextElementSibling?.hasAttribute('data-display-image-notice')) image.nextElementSibling.remove();
    }
    return { html: template.innerHTML, close };
  } catch (error) { await close(); throw error; }
}

/** Only generated code runs inside the opaque frame. */
export function staticDisplayInteractionRuntime(token, inspectRoot) {
  // Shared resolver: the host only reads the immutable option list. The frame
  // binds controls to exact elements in one widget, without author selectors.
  const root = inspectRoot ?? document.querySelector('[data-surface-content]') ?? document;
  const ownerSelector = '[data-rph-choice^="pick "]';
  const actionSelector = '[data-display-action="local-choice"]';
  const staticCount = root.querySelectorAll('[data-display-action="fill-draft"]').length;
  const groups = [], bound = new Set();
  const blocked = '[disabled],[aria-disabled="true"],[hidden],[data-prompt],[data-slash],a,label,form';
  for (const owner of root.querySelectorAll(ownerSelector)) {
    if (owner.closest(blocked + ',[data-display-action]') || owner.parentElement?.closest(ownerSelector) ||
        owner.querySelector('[data-rph-local-view],[data-display-action="fill-draft"]')) continue;
    const [, item, key, label, active, tray, count, empty, chip] = owner.dataset.rphChoice.split(' ');
    const [view, , list, , excluded, removed] = (owner.dataset.rphLocalView ?? '').split(' ');
    if (view !== 'pages' || excluded !== item || removed !== chip) continue;
    const unique = (node, cls) => {
      const found = node.getElementsByClassName(cls);
      return found.length === 1 ? found[0] : null;
    };
    const strip = unique(owner, list), chips = unique(owner, tray), number = unique(owner, count), hint = unique(owner, empty);
    if (!strip || strip.parentElement !== owner || !chips || chips.childNodes.length || !number || !hint ||
        new Set([chips, number, hint]).size !== 3 ||
        ![chips, number, hint].every(n => !strip.contains(n) && !n.closest(blocked + ',[data-display-action]') && !n.children.length)) continue;
    const buttons = [...strip.children], keys = new Set(), texts = [];
    if (!buttons.length || buttons.length > 100 || !buttons.every(b => {
      const id = b.getAttribute(key), node = unique(b, label), text = node?.textContent.trim();
      if (!id || keys.has(id) || b.localName !== 'button' || b.type !== 'button' || !b.classList.contains(item) ||
          b.classList.contains(active) || b.closest(blocked + ',[data-display-action]') || b.querySelector('[data-display-action]') ||
          !text || node.querySelector(':not(span),[hidden],[aria-hidden="true"],[style]') ||
          node.closest('[hidden],[aria-hidden="true"]') || /[\r\n]|^\//.test(text)) return false;
      keys.add(id); texts.push(text); return true;
    })) continue;
    const controls = [...owner.querySelectorAll(actionSelector)];
    const action = kind => {
      const matches = controls.filter(b => b.dataset.rphChoice?.startsWith(kind + ' '));
      if (matches.length !== 1) return;
      const b = matches[0], [, name, ...args] = b.dataset.rphChoice.split(' ');
      if (b.localName !== 'button' || b.type !== 'button' || b.children.length || b.closest(blocked) ||
          !owner.classList.contains(name) || strip.contains(b)) return;
      for (let n = b; n !== owner; n = n.parentElement) if (n.classList.contains(name)) return;
      return { b, args };
    };
    const fill = action('fill'), add = action('add'), clear = action('clear');
    const tip = fill && unique(owner, fill.args[2]);
    const canFill = tip && !tip.children.length && ![chips, number, hint].includes(tip) && !strip.contains(tip) &&
      !tip.closest(blocked + ',[data-display-action],input') && fill.args[0] === tray && fill.args[1] === chip;
    const index = staticCount + groups.length;
    if (canFill) groups.push(texts);
    if (inspectRoot) continue;
    const selected = new Map();
    const refresh = () => {
      number.textContent = String(selected.size);
      hint.style.display = selected.size ? 'none' : '';
      if (canFill) {
        const manual = [...selected.keys()].some(k => typeof k !== 'number');
        fill.b.disabled = !selected.size || manual;
        tip.textContent = manual ? '含自填文字，整组未填入。移除自填项后可填入原选项。' : selected.size ? '只填入空白草稿，不会发送。' : '';
      }
    };
    const remove = id => {
      selected.get(id).remove(); selected.delete(id);
      if (typeof id === 'number') buttons[id].classList.remove(active);
      refresh();
    };
    const append = (id, text, custom) => {
      const node = document.createElement('span'), x = document.createElement('i');
      node.classList.add(chip);
      if (custom) node.classList.add(custom);
      else { node.dataset.from = buttons[id].getAttribute(key); buttons[id].classList.add(active); }
      node.textContent = text; x.textContent = '×'; node.append(x);
      x.addEventListener('click', e => { if (e.isTrusted) remove(id); });
      chips.append(node); selected.set(id, node); refresh();
    };
    for (const [id, button] of buttons.entries()) button.addEventListener('click', e => {
      if (!e.isTrusted) return;
      if (unique(button, label)?.innerText.trim() !== texts[id]) return;
      if (selected.has(id)) remove(id); else append(id, texts[id]);
    });
    const bind = (button, fn) => {
      bound.add(button);
      button.addEventListener('click', e => { if (e.isTrusted && !button.disabled) fn(); });
    };
    if (canFill) bind(fill.b, () => parent.postMessage({ type: 'message-display.fill-draft', token, index, choices: [...selected.keys()] }, '*'));
    for (const control of [add, clear]) {
      if (!control) continue;
      const { b, args: [field, target, counter, blank, from, to] } = control;
      const input = unique(owner, field);
      if (add && clear && add.args[0] !== clear.args[0]) continue;
      if (target !== tray || counter !== count || blank !== empty || input?.localName !== 'input' || input.type !== 'text' ||
          input.readOnly || input.closest(blocked + ',[data-display-action]') || strip.contains(input)) continue;
      if (control === add && from === chip) bind(b, () => {
        const text = input.value.trim();
        if (!text) { input.focus(); return; }
        append(Symbol(), text, to); input.value = '';
      });
      if (control === clear && from === item && to === active) bind(b, () => {
        chips.replaceChildren(); selected.clear(); input.value = '';
        for (const button of buttons) button.classList.remove(active);
        refresh();
      });
    }
    refresh();
  }
  if (inspectRoot) return groups;
  for (const button of root.querySelectorAll(actionSelector)) if (!bound.has(button)) button.disabled = true;
  for (const image of document.querySelectorAll('img[data-display-image-url]')) {
    image.style.display = 'none';
    const hint = image.nextElementSibling;
    if (hint?.hasAttribute('data-display-image-notice')) {
      hint.dataset.panelState = 'unauthorized'; hint.textContent = '图片需网络授权，请在作品设置中开启。';
    }
  }
  const options = [...root.querySelectorAll('[data-display-action="fill-draft"]')];
  for (const [index, node] of options.entries()) {
    if (node.closest('[disabled],[aria-disabled="true"],[readonly]')) continue;
    node.setAttribute('title', '填入草稿，发送前可编辑');
    if (node.localName !== 'button') { node.setAttribute('role', 'button'); node.tabIndex = 0; }
    const fill = () => parent.postMessage({ type: 'message-display.fill-draft', token, index }, '*');
    node.addEventListener('click', fill);
    if (node.localName !== 'button') node.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fill(); }
    });
  }
  for (const image of document.querySelectorAll('img[src]')) {
    const failed = () => {
      if (image.hidden) return;
      image.hidden = true; const notice = document.createElement('span'); notice.setAttribute('role', 'status');
      notice.dataset.panelState = 'failed'; notice.textContent = '图片加载失败，请核对图片地址或重新授权'; image.after(notice);
    };
    if (image.complete && !image.naturalWidth) failed();
    else image.addEventListener('error', failed, { once: true });
  }
}

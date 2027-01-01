import { parse } from '../../compatibility/st-compat/vendor/acorn.mjs';
import { inlineAuthorScript, literalFrameScript } from './literal-frame-document.mjs';
import { panelSizeRuntime } from './st-card-panel-resources.mjs';
import { installAuthorNotices, publishAuthorNotice } from './author-notice.mjs';
import { canLoadCardResource } from './card-capabilities-v11.mjs';
import { buildStageBinding, checkedAtBookEntries, collectStageApps, compatibleChildFrame } from './st-stage-app-host.mjs';
import { installPanelBlobUrls, installPanelMemory, panelDatabase, openingAssetLease, clearPanelCaches, revokePanelResources } from './st-panel-memory.mjs';
import { installPanelAssets, panelResourceChannel, preparePanelAssets } from './st-panel-assets.mjs';
import { escapeUnconsumedBlocks } from '../../compatibility/play-display-regex.mjs';
import { renderCardMarkdown } from '../../compatibility/st-compat/card-formats.mjs';
import { compileDisplayTemplate, sanitizeDisplayHtml } from '../../compatibility/play-display-regex.mjs';
import { buildStaticDisplayDocument, iframeBaseThemeCss, iframeThemeHotUpdateRuntime, isViewportTakingSurface, resolveAuthorColorScheme, resolveLockedViewportHeightPx, stabilizeIframeViewportUnits, watchPanelTheme } from './custom-ui/sandboxed-surface.mjs';
import { createMobileIframeAuthorLease, createScopedMobileFrameStorageStore, mobileFrameStorageBootstrap, attachMobilePanelViewportShell, installPanelTextCopy, prepareAuthorGroupFrame } from './mobile-iframe-author-bridge.mjs';
import { fillStaticDisplayDraft, staticDisplayDraftOptions, receiveStaticDisplayDraft, watchPanelDraft, panelFeedback, publishPanelDiagnostic, classifyPlayerNameStaleError, panelDraftOffer, panelDraftActions, panelLoading, panelSizing } from './static-display-host.mjs';
import { reviewOpening } from './opening-preview.mjs';
import { applicationTextMount, createPanelOpeningWriter, panelMessageEvents } from './st-panel-generation.mjs';
import { activateOriginalScripts, deferOriginalScript, mountOriginalCardUi } from './original-card-ui.mjs';
import { htmlAuthorPanelFences } from '../../compatibility/html-author-panels.mjs';
import { prepareLiteralInitializer } from '../../compatibility/st-compat/bridge/literal-initializer.mjs';
import { installAuthorFacade } from '../../compatibility/st-compat/bridge/author-facade.mjs';
import { openingSwipeTarget } from '../../compatibility/st-compat/bridge/opening-swipe.mjs';
import { openingNarrativeDraft } from '../../compatibility/st-compat/bridge/opening-narrative-draft.mjs';
import { openingActionDraft } from '../../compatibility/st-compat/bridge/opening-action-draft.mjs';
import { prepareFixedPanelDraft } from './st-fixed-panel-draft.mjs';
import { localOpeningText } from '../../compatibility/st-compat/bridge/local-opening-text.mjs';
import { installOriginalIndirectControls } from '../../compatibility/st-compat/bridge/indirect-controls.mjs';
import { installAuthorDomProxy } from '../../compatibility/st-compat/bridge/author-dom-proxy.mjs';
import { authorGroupBootstrap } from '../../compatibility/st-compat/bridge/author-group-frames.mjs';
import { projectHelperWorldbook, installBoundWorldbookReadApi } from '../../compatibility/st-compat/bridge/helper-read-contract.mjs';
import { dispatchStCommand } from '../../compatibility/st-compat/slash-commands.mjs';
import { literalPanelSend } from '../../compatibility/st-compat/panel-slash-commands.mjs';
import { safeBoundBookEntries, safeJson } from './custom-ui/protocol.mjs';
import { renderAuthorStateTemplate } from '../../compatibility/st-compat/author-state-map.mjs';

const json = value => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
const failure = (code, message) => Object.assign(new Error(message), { code });
const mobileStores = new WeakMap();

function appendPlayerCommand(args) {
  const rows = args[0], row = rows?.[0];
  if (args.length !== 1 || !Array.isArray(rows) || rows.length !== 1 || row?.role !== 'user' ||
      typeof row.message !== 'string' || !row.message.trim() || Object.keys(row).some(key => !['role', 'message'].includes(key)))
    throw failure('ST_STAGE_MESSAGE_INPUT', '只支持追加一条玩家消息');
  return '/send "' + row.message.replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';
}

/** AT already owns its state/action/network bridge; share that mount instead of copying an iframe. */
export function mountMessageAuthorPanels({ document, target, authorPanels, messageId, play, stStage, dispatch, networkAuthorization, onDiagnostic, themeMode }) {
  const templates = authorPanels.map((panel, index) => ({ id: `message-panel-${index}:${panel.sourceEntryId}`,
    title: panel.cardTitle, html: panel.grouped ? panel.html : htmlAuthorPanelFences(panel.html)[0]?.document ?? panel.html,
    css: '', script: '', placement: 'message', order: index }));
  const messagePanels = new Map();
  if (play.runtimeId === 'agent-tavern' && typeof messageId === 'string' && messageId &&
      typeof play.revision === 'string' && play.revision &&
      play.messages?.some(row => row.messageId === messageId && row.role === 'assistant')) {
    authorPanels.forEach(({ sourceEntryId, grouped }, panelIndex) => {
      if (sourceEntryId || grouped && typeof sourceEntryId === 'string') messagePanels.set(templates[panelIndex].id,
        { messageId, panelIndex, sourceEntryId, revision: play.revision });
    });
  }
  return mountOriginalCardUi({ document, target, value: { scope: play.memoryScope, templates }, play, messagePanels, stStage,
    groupedIds: new Set(templates.filter((_, index) => authorPanels[index].grouped).map(row => row.id)),
    remoteFeedback: onDiagnostic ? 'diagnostic' : undefined, dispatch, networkAuthorization, onDiagnostic, themeMode });
}

/** Remove the old static copy of this exact author fragment, preserving adjacent story paragraphs. */
export function splitStAuthorPanelDisplay(view) {
  if (!view?.authorPanel) return view?.html ?? '';
  if (typeof view.cleanedHtml === 'string') return view.cleanedHtml;
  const rawPanel = view.authorPanel.html ?? '';
  const candidates = [
    renderCardMarkdown(escapeUnconsumedBlocks(rawPanel)),
    renderCardMarkdown(rawPanel),
    rawPanel,
  ].filter(Boolean);
  for (const fragment of candidates) {
    const at = view.html.indexOf(fragment);
    if (at >= 0) return view.html.slice(0, at) + view.html.slice(at + fragment.length);
  }
  const stripMarkup = text => String(text ?? '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>|<script\b[^>]*>[\s\S]*?<\/script\s*>|<[^>]*>/gi, '')
    .replace(/\s+/g, ' ').trim();
  const htmlText = stripMarkup(view.html);
  const panelText = stripMarkup(rawPanel);
  if (!htmlText || (panelText && htmlText === panelText)) return '';
  return view.html;
}

/** Literal paths in issued author code, not URLs supplied by a running third-party script. */
export function authorPanelResourcePaths(doc, html) {
  return inspectPanelDocument(doc, html).paths;
}

// A host-side hint only. Discover a helper check even when the lack of a
// grant means that neither the helper nor /send exists in this mount.
function readsAppendHelper(node) {
  const target = node.type === 'CallExpression' ? node.callee :
    node.type === 'UnaryExpression' && node.operator === 'typeof' ? node.argument : null;
  if (target?.type === 'Identifier') return target.name === 'createChatMessages';
  if (target?.type !== 'MemberExpression' || target.computed || target.property.name !== 'createChatMessages') return false;
  return target.object.type === 'Identifier' && ['window', 'globalThis', 'TavernHelper'].includes(target.object.name);
}

function inspectPanelDocument(doc, html, literalFrames = false) {
  const parsed = new doc.defaultView.DOMParser().parseFromString(html, 'text/html'), paths = new Set();
  const helper = ![...parsed.body.childNodes].some(node => node.nodeType === 3 ? node.textContent.trim() :
    node.nodeType === 1 && !node.matches('script,style,meta,link,title'));
  const pageCalls = new Set(), localScripts = [];
  let readsAppend = false;
  for (const node of parsed.querySelectorAll('script[src],link[href]')) paths.add(node.getAttribute(node.localName === 'link' ? 'href' : 'src'));
  for (const [index, script] of [...parsed.scripts].entries()) {
    if (script.hasAttribute('src') || script.hasAttribute('data-original-ui-library')) continue;
    let tree;
    try { tree = parse(script.textContent, { ecmaVersion: 'latest', sourceType: 'module' }); }
    catch { continue; } // Syntax errors are reported when the original script executes.
    if (literalFrames) {
      const plan = literalFrameScript(doc, script, tree, index);
      if (plan) localScripts.push(plan);
    }
    const nodes = [tree];
    const executable = inlineAuthorScript(script);
    while (nodes.length) {
      const node = nodes.pop();
      if (executable && !readsAppend && readsAppendHelper(node)) readsAppend = true;
      if (helper && parsed.scripts.length === 1 && node.type === 'CallExpression') {
        const callee = node.callee;
        if (callee.type === 'MemberExpression' && !callee.computed && callee.object.name === 'document')
          pageCalls.add(callee.property.name);
        if (callee.type === 'Identifier' && callee.name === 'fetch') {
          let url = node.arguments[0];
          while (url?.type === 'BinaryExpression' && url.operator === '+') url = url.left;
          if (/^https?:\/\//i.test(url?.value ?? url?.quasis?.[0]?.value?.cooked)) pageCalls.add('remote');
        }
      }
      if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && !node.callee.computed &&
        node.callee.property.name === 'load' && node.callee.object.type === 'CallExpression' &&
        node.callee.object.callee.type === 'Identifier' && ['$', 'jQuery'].includes(node.callee.object.callee.name) &&
        typeof node.arguments[0]?.value === 'string') paths.add(node.arguments[0].value.split(/\s+(?=[#.\[])/, 1)[0]);
      for (const child of Object.values(node)) for (const item of Array.isArray(child) ? child : [child])
        if (item && typeof item === 'object' && typeof item.type === 'string') nodes.push(item);
    }
  }
  return { paths: [...paths], helper, localScripts, readsAppend, remotePage: ['remote', 'open', 'write', 'close'].every(key => pageCalls.has(key)) };
}

// A self-extracting document would otherwise replace the entire isolated page,
// including its lease. Only recognize a closed, literal data flow. Never run
// the loader in the host or extend the original resource allowlist.
function packedDocumentBytes(doc, html) {
  if (!html.includes('DecompressionStream') || !html.includes('document.write')) return;
  const parsed = new doc.defaultView.DOMParser().parseFromString(html, 'text/html');
  const [script] = parsed.scripts;
  if (parsed.scripts.length !== 1 || script.attributes.length || parsed.querySelector('meta[http-equiv],iframe,base,object,embed')) return;
  let statements;
  try { statements = parse(script.textContent, { ecmaVersion: 'latest' }).body.filter(node => node.type !== 'EmptyStatement'); }
  catch { return; } // Let the normal guest report the author's syntax error.
  const id = (node, name) => node?.type === 'Identifier' && node.name === name;
  const call = (node, count) => node?.type === 'CallExpression' && node.arguments.length === count;
  const method = (node, name, count) => call(node, count) && node.callee.type === 'MemberExpression' &&
    !node.callee.computed && id(node.callee.property, name);
  const creates = (node, name) => node?.type === 'NewExpression' && id(node.callee, name) && node.arguments.length === 1;
  const entry = statements[0]?.expression;
  if (statements.length !== 1 || !call(entry, 0) || !entry.callee.async || entry.callee.params?.length !== 0) return;
  const body = entry.callee.body.body;
  if (!Array.isArray(body) || body.length !== 1 || body[0].type !== 'TryStatement' || body[0].finalizer) return;
  const [decl, open, write, close] = body[0].block.body;
  if (body[0].block.body.length !== 4 || decl.kind !== 'const' || decl.declarations.length !== 3) return;
  const [source, bytes, output] = decl.declarations;
  const data = source.init?.value, from = bytes.init, text = output.init?.argument;
  if (typeof data !== 'string' || !data.startsWith('H4sI') || !method(from, 'from', 2) || !id(from.callee.object, 'Uint8Array') ||
      output.init?.type !== 'AwaitExpression' || !method(text, 'text', 0)) return;
  const [decode, map] = from.arguments;
  if (!call(decode, 1) || !id(decode.callee, 'atob') || !id(decode.arguments[0], source.id.name) ||
      map.type !== 'ArrowFunctionExpression' || map.async || map.params.length !== 1 || !method(map.body, 'charCodeAt', 1) ||
      !id(map.body.callee.object, map.params[0].name) || map.body.arguments[0].value !== 0) return;
  const response = text.callee.object;
  if (!creates(response, 'Response') || !method(response.arguments[0], 'pipeThrough', 1)) return;
  const pipe = response.arguments[0], stream = pipe.callee.object, gzip = pipe.arguments[0];
  if (!creates(gzip, 'DecompressionStream') || gzip.arguments[0].value !== 'gzip' || !method(stream, 'stream', 0)) return;
  const blob = stream.callee.object;
  if (!creates(blob, 'Blob') || blob.arguments[0].elements?.length !== 1 || !id(blob.arguments[0].elements[0], bytes.id.name)) return;
  const documentCall = (s, name, count) => method(s.expression, name, count) && id(s.expression.callee.object, 'document');
  if (documentCall(open, 'open', 0) && documentCall(write, 'write', 1) && documentCall(close, 'close', 0) &&
      id(write.expression.arguments[0], output.id.name)) return data;
}

async function unpackDocument(data) {
  const limit = 16 * 1024 * 1024;
  try {
    if (data.length > Math.ceil(limit / 3) * 4) throw new RangeError();
    const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let total = 0, html = '';
    for await (const chunk of stream) {
      total += chunk.byteLength;
      if (total > limit) throw new RangeError();
      html += decoder.decode(chunk, { stream: true });
    }
    html += decoder.decode();
    if (!/^\s*(?:<!doctype\s+html\s*>\s*)?<html\b/i.test(html) || !/<\/html>\s*$/i.test(html)) throw new TypeError();
    return html;
  } catch (cause) {
    throw failure('ST_PANEL_RESOURCE_GZIP', cause instanceof RangeError ? '解压文档超过 16 MiB 上限' : '无法读取压缩面板的 UTF-8 文档');
  }
}

/** Executed inside an isolated local nested iframe (opaque null origin, zero host/same-origin access). */
function localNestedChildBridge(nestedToken, initialStateCopy) {
  let stateCopy = initialStateCopy || { revision: 0, state: {}, messages: [], cardTitle: '' };
  const clone = v => JSON.parse(JSON.stringify(v));
  const readCopy = () => clone(stateCopy);
  window.__rphNestedStateCopy = readCopy;
  window.__rphReadParentStateCopy = readCopy;
  window.getVariables = (option = { type: 'message' }) => {
    if ((option?.type ?? 'message') !== 'message') return {};
    return clone({ stat_data: stateCopy.state || {} });
  };
  window.getAllVariables = () => clone({ stat_data: stateCopy.state || {} });
  window.getChatMessages = () => clone(Array.isArray(stateCopy.messages) ? stateCopy.messages : []);
  window.__rphNestedSendDraft = text => {
    const val = String(text ?? '').trim();
    if (!val) return;
    parent.postMessage({ type: 'rph:nested-draft', nestedToken, text: val }, '*');
  };
  window.triggerSlash = command => {
    const val = String(command ?? '').trim();
    if (val) parent.postMessage({ type: 'rph:nested-draft', nestedToken, text: val }, '*');
    return Promise.resolve('');
  };
  window.TavernHelper = Object.freeze({
    getVariables: window.getVariables,
    getAllVariables: window.getAllVariables,
    getChatMessages: window.getChatMessages,
    triggerSlash: window.triggerSlash,
  });
  window.addEventListener('message', event => {
    const data = event.data;
    if (!data || data.nestedToken !== nestedToken) return;
    if (data.type === 'rph:nested-state' && data.state && typeof data.state === 'object') {
      stateCopy = data.state;
      window.dispatchEvent(new CustomEvent('rph:nested-state', { detail: readCopy() }));
    } else if (data.type === 'rph:panel-state-copy' && data.state && typeof data.state === 'object') {
      stateCopy = data.state;
      window.dispatchEvent(new CustomEvent('rph:panel-state-copy', { detail: readCopy() }));
    }
  });
  window.addEventListener('load', () => {
    parent.postMessage({ type: 'rph:nested-ready', nestedToken }, '*');
    parent.postMessage({ type: 'rph:panel-state-copy-request', nestedToken }, '*');
  }, { once: true });
}

function isPureLocalNestedIframe(node) {
  if (!node || node.localName !== 'iframe') return false;
  if (!node.hasAttribute('src')) return true;
  const src = String(node.getAttribute('src') || '').trim();
  return src === '' || /^about:blank$/i.test(src);
}

function wrapLocalNestedSrcdoc(rawHtml, nestedToken, initialStateCopy, highCompat = false) {
  const scriptSrc = highCompat ? "'unsafe-inline' 'unsafe-eval' blob:" : "'unsafe-inline'";
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${scriptSrc}; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">`;
  const bridgeTag = '<script>(' + localNestedChildBridge.toString() + ')(' + json(nestedToken) + ',' + json(initialStateCopy) + ');<' + '/script>';
  const body = String(rawHtml ?? '').trim();
  if (!body) {
    return `<!doctype html><html><head><meta charset="utf-8">${cspMeta}${bridgeTag}</head><body></body></html>`;
  }
  if (/<head\b[^>]*>/i.test(body)) {
    return body.replace(/<head\b[^>]*>/i, match => `${match}${cspMeta}${bridgeTag}`);
  }
  if (/<html\b[^>]*>/i.test(body)) {
    return body.replace(/<html\b[^>]*>/i, match => `${match}<head>${cspMeta}${bridgeTag}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${cspMeta}${bridgeTag}</head><body>${body}</body></html>`;
}

/** Executed in the opaque iframe before author scripts. Only copies and a resource channel cross it. */
function authorPanelRuntime(token, initial, currentMessageId, metadata, installFacade, installDom, installWorldbook, worldbook, installControls, installGroupFrames, installAssets, isInline, installFixed, installNotices, messageEvents) {
  const host = parent;
  // The desktop host sends active swipe data separately from the prose.
  // Join it once for all panel readers, without replacing historical values
  // (including empty objects) with the current session state.
  const panelSnapshot = value => {
    const data = value.variableDomains?.messages;
    if (!data) return value;
    return { ...value, messages: value.messages.map((row, index) => ({ ...row, data: data[index] ?? row.data })) };
  };
  let snapshot = panelSnapshot(initial), sequence = 0, activeScript = 0;
  const events = new Map(), pending = new Map();
  const copy = value => JSON.parse(JSON.stringify(value));
  const emit = data => host.postMessage({ type: 'st.author-panel', token, ...data }, '*');
  const onNotice = notice => emit({ kind: 'author-notice', notice });
  installNotices(onNotice);
  const defer = window.setTimeout.bind(window);
  // Bind before the author's code runs. A normal postMessage, even from this
  // same document, cannot assert a click on the private picker port.
  let postOpening;
  if ((metadata.openingDraft || metadata.openingSwipe) && metadata.mobileViewport) {
    const { port1, port2 } = new MessageChannel();
    const post = port1.postMessage.bind(port1);
    host.postMessage({ type: 'st.author-panel', token, kind: 'opening-picker' }, '*', [port2]);
    let clicked = false;
    window.addEventListener('click', event => {
      if (event.isTrusted && document.visibilityState === 'visible') clicked = true;
    }, true);
    window.addEventListener('pagehide', () => { clicked = false; port1.close(); }, { once: true });
    postOpening = packet => {
      if (!clicked || !navigator.userActivation?.isActive) return false;
      clicked = false;
      post({ type: 'st.author-panel', token, ...packet });
      return true;
    };
  }
  // Some opening forms show the finished player text and provide a separate
  // read-only copy. Report availability only; the host owns the actual button.
  let requestOpeningText;
  if (metadata.openingDraft && document.querySelector('textarea[readonly]')) {
    const read = () => {
      if (snapshot.messages.length !== 1 || snapshot.messages[0].id !== 'opening' ||
          document.querySelector('input:invalid,select:invalid,textarea:invalid,[aria-invalid="true"]')) return;
      const copies = new Set([...document.querySelectorAll('textarea[readonly]:enabled')].map(box => box.value).filter(text => text.trim()));
      const visible = [...document.querySelectorAll('pre')].filter(node => !node.childElementCount &&
        !node.closest('[hidden],[inert],[aria-hidden="true"]') && copies.has(node.textContent) && node.getClientRects().length &&
        node.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) &&
        node.innerText === node.textContent);
      if (visible.length === 1) return visible[0].textContent;
    };
    let last, version = 0;
    const refresh = () => {
      const text = read();
      if (text === last) return;
      last = text;
      emit({ kind: 'opening-review', available: text !== undefined, version: ++version, expectedRevision: snapshot.revision });
    };
    const observer = new MutationObserver(refresh);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'hidden', 'inert', 'aria-hidden', 'style', 'open', 'readonly', 'disabled', 'aria-invalid'] });
    for (const type of ['load', 'change', 'input', 'click']) window.addEventListener(type, refresh);
    window.addEventListener('pagehide', () => {
      observer.disconnect();
      for (const type of ['load', 'change', 'input', 'click']) window.removeEventListener(type, refresh);
    }, { once: true });
    requestOpeningText = request => {
      refresh();
      if (request.version === version && last !== undefined && request.expectedRevision === snapshot.revision)
        emit({ kind: 'opening-copy', requestId: request.requestId, text: last });
    };
  }
  // Some original buttons fire and forget. The parent already shows the conflict
  // beside the button. Keep the rejected promise for callers that do handle it.
  const displayedConflicts = new WeakSet();
  const report = (cause, scriptIndex) => {
    if (displayedConflicts.has(cause)) return;
    const rawMsg = String(cause?.message ?? cause ?? '');
    const isDynamicEval = cause?.code === 'ST_PANEL_DYNAMIC_CODE' || cause?.name === 'EvalError' || /Refused to evaluate a string as JavaScript|unsafe-eval/i.test(rawMsg);
    emit({ kind: 'error', ...metadata,
      scriptIndex: scriptIndex ?? Number(/st-author-panel-script-(\d+)/.exec(cause?.stack ?? '')?.[1] ?? activeScript),
      error: {
        code: isDynamicEval ? 'ST_PANEL_DYNAMIC_CODE' : (cause?.code ?? 'ST_AUTHOR_PANEL_SCRIPT'),
        message: isDynamicEval ? (rawMsg || '本地脚本尝试动态求值（unsafe-eval），受沙盒策略限制') : rawMsg,
      } });
  };
  const guarded = (callback, index) => (...args) => {
    try { Promise.resolve(callback(...args)).catch(cause => report(cause, index)); }
    catch (cause) { report(cause, index); }
  };
  const vars = () => copy({ stat_data: snapshot.state });
  const indexOf = id => {
    if (id === undefined) return currentMessageId;
    if (id === 'latest') return snapshot.messages.length - 1;
    const value = Number(id), resolved = value < 0 ? snapshot.messages.length + value : value;
    if (!Number.isSafeInteger(resolved) || !snapshot.messages[resolved])
      throw Object.assign(new Error(`楼层不存在：${id}`), { code: 'ST_AUTHOR_PANEL_MESSAGE' });
    return resolved;
  };
  window.getVariables = (option = { type: 'message' }) => {
    if (!['message', 'chat', 'character'].includes(option.type ?? 'message') ||
      Object.keys(option).some(key => !['type', 'message_id'].includes(key)) ||
      (option.type ?? 'message') !== 'message' && option.message_id !== undefined)
      throw Object.assign(new Error(`未接入的变量作用域：${option.type}`), { code: 'ST_AUTHOR_PANEL_SCOPE' });
    if ((option.type ?? 'message') === 'message' && !snapshot.messages[indexOf(option.message_id)])
      throw Object.assign(new Error(`楼层不存在：${option.message_id}`), { code: 'ST_AUTHOR_PANEL_MESSAGE' });
    const row = (option.type ?? 'message') === 'message' ? snapshot.messages[indexOf(option.message_id)] : undefined;
    // Desktop projection uses variableDomains; local sessions retain cardVariableDomains in storage.
    return ['chat', 'character'].includes(option.type) ? copy(snapshot.variableDomains?.[option.type] ?? snapshot.cardVariableDomains?.[option.type] ?? {})
      : copy(row?.variables?.[row.swipe_id ?? 0] ?? row?.data ?? vars());
  };
  window.getAllVariables = () => copy(Object.assign({}, window.getVariables({ type: 'character' }), window.getVariables({ type: 'chat' }),
    ...snapshot.messages.slice(0, indexOf(currentMessageId) + 1).map((_row, message_id) => window.getVariables({ type: 'message', message_id }))));
  window.getCurrentMessageId = () => indexOf(currentMessageId);
  window.getLastMessageId = () => snapshot.messages.length - 1;
  window.lastMessageId = window.getLastMessageId();
  window.getChatMessages = (range = '0-{{lastMessageId}}', option = {}) => {
    const source = String(range).replace(/\{\{lastMessageId\}\}/gi, String(snapshot.messages.length - 1))
      .replace(/\{\{messageId\}\}/gi, String(currentMessageId));
    const match = /^(-?\d+)(?:-(-?\d*))?$/.exec(source);
    if (!match) throw Object.assign(new Error(`楼层范围无效：${source}`), { code: 'ST_AUTHOR_PANEL_MESSAGE' });
    const last = snapshot.messages.length - 1;
    const clamp = value => {
      const number = Number(value), resolved = number < 0 ? snapshot.messages.length + number : number;
      return Math.max(0, Math.min(last, resolved));
    };
    const [start, end] = [clamp(match[1]), clamp(match[2] === '' ? last : match[2] ?? match[1])].sort((a, b) => a - b);
    return snapshot.messages.flatMap((row, index) => index < start || index > end ||
      option.role && option.role !== 'all' && option.role !== row.role ||
      option.hide_state === 'hidden' && !row.is_hidden || option.hide_state === 'unhidden' && row.is_hidden ? [] : [copy({ message_id: index,
        name: row.name ?? (row.role === 'user' ? '玩家' : metadata.cardTitle), role: row.role, is_hidden: row.is_hidden === true,
        ...(option.include_swipes ? { swipe_id: row.swipe_id ?? 0, swipes: row.swipes ?? [row.content],
          swipes_data: row.variables ?? [row.data ?? {}], swipes_info: row.swipe_info ?? [{ extra: row.extra ?? {} }] }
          : { message: row.content, data: row.variables?.[row.swipe_id ?? 0] ?? row.data ?? {}, extra: row.extra ?? {} }) })]);
  };
  window.Mvu = Object.freeze({ getMvuData: window.getVariables, events: Object.freeze({ VARIABLE_UPDATE_ENDED: 'mag_variable_update_ended' }) });
  window.waitGlobalInitialized = async name => {
    if (name === 'Mvu') return window.Mvu;
    throw Object.assign(new Error(`全局依赖未接入：${name}`), { code: 'ST_AUTHOR_PANEL_GLOBAL' });
  };
  window.eventOn = (name, callback) => {
    if (!events.has(name)) events.set(name, new Map());
    const handlers = events.get(name); handlers.set(callback, guarded(callback, activeScript));
    return { stop: () => handlers.delete(callback) };
  };
  window.eventOff = (name, callback) => events.get(name)?.delete(callback);
  const atPanel = snapshot.scope?.runtimeId === 'agent-tavern';
  const api = (method, args, expectedRevision = snapshot.revision, { forceExpectedRevision = false } = {}) => new Promise((resolve, reject) => {
    const requestId = String(++sequence); pending.set(requestId, { resolve, reject });
    const choice = metadata.openingSwipe && method === 'setChatMessages';
    const setup = metadata.openingDraft && method === 'replaceVariables' && args[1]?.type === 'chat';
    const openingWrite = metadata.openingDraft && (method === 'setChatMessages' || method === 'replaceVariables');
    const openingLine = metadata.openingDraft && method === 'triggerSlash' && typeof args[0] === 'string' && args[0].startsWith('/');
    const command = method === 'triggerSlash' || metadata.canAppend && method === 'createChatMessages';
    const packet = { kind: 'api', requestId, method, args, ...(forceExpectedRevision || openingWrite || choice || command || method === 'setLorebookEntries' || installGroupFrames || metadata.workshopOpening || atPanel && method === 'replaceVariables' ? { expectedRevision } : {}) };
    if (!(setup || choice || openingLine) || !postOpening?.(packet)) emit(packet);
  });
  // 本工程消息面板默认绑定当前楼层（不同于 Helper 原生默认 chat）；读写使用同一默认。
  // 显式 chat/character 另读其作品／会话隔离域。
  const readForWrite = options => {
    if (atPanel && !['chat', 'message'].includes(options?.type))
      throw Object.assign(new Error('AT 原卡面板只可写当前聊天或消息变量'), { code: 'ST_COMMAND_SCOPE' });
    return window.getVariables(options);
  };
  window.replaceVariables = (variables, options = { type: 'message' }) => {
    readForWrite(options);
    return api('replaceVariables', [variables, options]);
  };
  window.updateVariablesWith = async (updater, options = { type: 'message' }) => {
    const revision = snapshot.revision;
    const next = await updater(readForWrite(options));
    await api('replaceVariables', [next, options], revision, { forceExpectedRevision: true });
    return next;
  };
  window.setChatMessages = (messages, options = {}) => api('setChatMessages', [messages, options]);
  window.triggerSlash = command => api(metadata.workshopOpening ? 'draft' : 'triggerSlash', [command]);
  if (metadata.canAppend) window.createChatMessages = atPanel
    ? (...args) => api('createChatMessages', args) : rows => api('createChatMessages', [rows]);
  const panelGenerate = input => api('panelGenerate', [input]);
  window.TavernHelper = Object.freeze({
    ...(metadata.canAppend && { createChatMessages: window.createChatMessages }),
    ...(metadata.panelBook && { setLorebookEntries: (...args) => api('setLorebookEntries', args) }),
    ...Object.fromEntries(['getVariables', 'getAllVariables', 'getCurrentMessageId', 'getLastMessageId',
      'getChatMessages', 'replaceVariables', 'updateVariablesWith', 'setChatMessages', 'triggerSlash', 'eventOn', 'eventOff', 'waitGlobalInitialized']
      .map(name => [name, window[name]])),
    generate: panelGenerate,
  });
  const updateWorldbook = installWorldbook(worldbook ?? { name: '', entries: [] }, name => api('getWorldbook', [name]));
  const bookIndex = value => value?.name && Object.keys(value).length === 1 ? value.name : undefined;
  installFacade(() => ({ messages: snapshot.messages, cardTitle: metadata.cardTitle, sessionId: snapshot.scope?.sessionId }), {
    on: window.eventOn, off: window.eventOff,
    emit: async (name, ...args) => { for (const callback of [...(events.get(name)?.values() ?? [])]) await callback(...args); },
  }, report, metadata.ejsEnabled, metadata.openingSwipe);
  window.errorCatched = callback => guarded(callback, activeScript);
  // Keep the original URL, node, handlers and hit target. Only replace the
  // browser's broken bitmap glyph when there is no author fallback or alt.
  function imageState(event) {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    image.toggleAttribute('data-rph-missing-image', event.type === 'error' && !image.onerror &&
      !image.alt && /^https?:\/\//i.test(image.currentSrc || image.src));
  }
  document.addEventListener('error', imageState, true);
  document.addEventListener('load', imageState, true);
  window.__stAuthorScript = index => { activeScript = index; emit({ kind: 'script', scriptIndex: index }); };
  window.addEventListener('securitypolicyviolation', event => {
    if (/^(?:img|font|media)-src$/.test(event.effectiveDirective)) {
      emit({ kind: 'error', error: { code: 'ST_AUTHOR_PANEL_NETWORK_DENIED', directive: event.effectiveDirective } });
      return;
    }
    const isEvalBlocked = String(event.effectiveDirective || event.violatedDirective || '').startsWith('script-src')
      && (event.blockedURI === 'eval' || /unsafe-eval|\beval\b|new\s+Function/i.test(String(event.sample || event.blockedURI || '')));
    if (isEvalBlocked) {
      report(Object.assign(new Error('本地脚本尝试动态求值（unsafe-eval），受沙盒安全策略限制，不会放宽 CSP。'), { code: 'ST_PANEL_DYNAMIC_CODE' }));
      return;
    }
    report(Object.assign(new Error(`作者面板操作被拒绝：${event.violatedDirective}`), {
      code: /form-action/.test(event.violatedDirective) ? 'ST_AUTHOR_PANEL_NAVIGATION_DENIED' : 'ST_AUTHOR_PANEL_NETWORK_DENIED' }));
  });
  window.addEventListener('error', event => {
    const match = /st-author-panel-script-(\d+)/.exec(event.filename ?? '');
    report(event.error ?? new Error(event.message), match ? Number(match[1]) : activeScript);
  });
  window.addEventListener('unhandledrejection', event => {
    if (displayedConflicts.has(event.reason)) { event.preventDefault(); return; }
    report(event.reason);
  });
  const readStateCopy = () => copy({
    revision: snapshot.revision ?? 0,
    state: snapshot.state ?? {},
    messages: snapshot.messages ?? [],
    cardTitle: metadata.cardTitle ?? '',
  });
  window.__rphReadStateCopy = readStateCopy;
  const nestedToken = metadata.nestedToken || '';
  const pushStateToNestedChildren = () => {
    if (!nestedToken) return;
    const payload = { type: 'rph:nested-state', nestedToken, state: readStateCopy() };
    for (const childFrame of document.querySelectorAll('iframe[data-rph-local-nested]')) {
      try { childFrame.contentWindow?.postMessage(payload, '*'); } catch { /* ignore detached child */ }
    }
  };
  if (nestedToken) {
    const srcdocDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc');
    if (srcdocDesc && typeof srcdocDesc.set === 'function') {
      Object.defineProperty(HTMLIFrameElement.prototype, 'srcdoc', {
        configurable: true,
        enumerable: srcdocDesc.enumerable,
        get() { return srcdocDesc.get.call(this); },
        set(raw) {
          if (this.hasAttribute('data-rph-local-nested') && typeof raw === 'string' && !raw.includes('__rphNestedStateCopy')) {
            const nestedScriptSrc = metadata.highCompat ? "'unsafe-inline' 'unsafe-eval' blob:" : "'unsafe-inline'";
            const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${nestedScriptSrc}; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">`;
            const bridge = '<scr' + 'ipt>(' + metadata.nestedBridgeSource + ')(' + JSON.stringify(nestedToken) + ',' + JSON.stringify(readStateCopy()).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e') + ');<' + '/script>';
            const wrapped = /<head\b[^>]*>/i.test(raw)
              ? raw.replace(/<head\b[^>]*>/i, m => `${m}${cspMeta}${bridge}`)
              : `<!doctype html><html><head><meta charset="utf-8">${cspMeta}${bridge}</head><body>${raw}</body></html>`;
            srcdocDesc.set.call(this, wrapped);
            return;
          }
          srcdocDesc.set.call(this, raw);
        },
      });
    }
  }
  const fixed = installFixed?.(host, token);
  window.addEventListener('message', ({ source, data }) => {
    if (data && data.type === 'rph:panel-state-copy-request' && source && source !== window && source !== host) {
      const ownsChild = [...document.querySelectorAll('iframe')].some(f => f.contentWindow === source && !fixed?.ownsChild(f));
      if (ownsChild) {
        try { source.postMessage({ type: 'rph:panel-state-copy', nestedToken: data.nestedToken || nestedToken, state: readStateCopy() }, '*'); } catch {}
      }
      return;
    }
    if (nestedToken && data && data.nestedToken === nestedToken && source && source !== window && source !== host) {
      const ownsChild = [...document.querySelectorAll('iframe[data-rph-local-nested]')].some(f => f.contentWindow === source);
      if (!ownsChild) return;
      if (data.type === 'rph:nested-ready') {
        try { source.postMessage({ type: 'rph:nested-state', nestedToken, state: readStateCopy() }, '*'); } catch {}
      } else if (data.type === 'rph:nested-draft' && typeof data.text === 'string' && data.text.trim()) {
        emit({ kind: 'nested-draft', text: data.text.trim() });
      }
      return;
    }
    if (source !== host || data?.token !== token) return;
    if (data.type === 'rph:panel-pagehide') { window.dispatchEvent(new Event('pagehide')); return; }
    if (data.type === 'st.author-panel-state') {
      if (data.requestOpeningText) { requestOpeningText?.(data.requestOpeningText); return; }
      const previous = snapshot, changed = snapshot.revision !== data.snapshot.revision;
      snapshot = panelSnapshot(data.snapshot); window.lastMessageId = window.getLastMessageId();
      if (Object.hasOwn(data, 'worldbook')) {
        // Ready and subscription updates can replay the same name-only index
        // while the host is still fetching its entries. This is not a rebind.
        const name = bookIndex(data.worldbook);
        const sameIndex = name && name === bookIndex(worldbook) && !changed && snapshot.revision != null &&
          ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(key => previous.scope?.[key] === snapshot.scope?.[key]);
        if (!sameIndex) {
          worldbook = data.worldbook;
          updateWorldbook(worldbook);
        }
      }
      domProxy.refresh();
      pushStateToNestedChildren();
      const sameScope = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(
        key => previous.scope?.[key] === snapshot.scope?.[key]
      );
      const isPureChatVariableWrite = Boolean(
        changed
        && !data.received
        && data.notification?.kind === 'chat-variable-write'
        && data.notification?.domain === 'chat'
        && Number.isSafeInteger(previous.revision)
        && data.notification.fromRevision === previous.revision
        && data.notification.toRevision === snapshot.revision
        && snapshot.revision === previous.revision + 1
        && sameScope
      );
      const targetMessageIndex = data.notification?.messageIndex;
      const prevTargetRow = Number.isSafeInteger(targetMessageIndex) && Array.isArray(previous.messages) ? previous.messages[targetMessageIndex] : null;
      const nextTargetRow = Number.isSafeInteger(targetMessageIndex) && Array.isArray(snapshot.messages) ? snapshot.messages[targetMessageIndex] : null;
      const prevLastRow = Array.isArray(previous.messages) && previous.messages.length > 0 ? previous.messages[previous.messages.length - 1] : null;
      const nextLastRow = Array.isArray(snapshot.messages) && snapshot.messages.length > 0 ? snapshot.messages[snapshot.messages.length - 1] : null;
      const isHistoricalMessageVariableWrite = Boolean(
        changed
        && !data.received
        && data.notification?.kind === 'historical-message-variable-write'
        && data.notification?.domain === 'message'
        && snapshot.scope?.runtimeId === 'sillytavern'
        && sameScope
        && Number.isSafeInteger(previous.revision)
        && data.notification.fromRevision === previous.revision
        && data.notification.toRevision === snapshot.revision
        && snapshot.revision === previous.revision + 1
        && Array.isArray(previous.messages)
        && Array.isArray(snapshot.messages)
        && previous.messages.length === snapshot.messages.length
        && Number.isSafeInteger(targetMessageIndex)
        && targetMessageIndex >= 0
        && targetMessageIndex < snapshot.messages.length - 1
        && prevTargetRow
        && nextTargetRow
        && prevTargetRow.role === 'assistant'
        && nextTargetRow.role === 'assistant'
        && prevTargetRow.is_hidden !== true
        && nextTargetRow.is_hidden !== true
        && typeof prevTargetRow.id === 'string'
        && prevTargetRow.id.length > 0
        && prevTargetRow.id !== 'opening'
        && prevTargetRow.id === nextTargetRow.id
        && prevTargetRow.id === data.notification.messageId
        && prevTargetRow.content === nextTargetRow.content
        && (prevTargetRow.swipe_id ?? 0) === (nextTargetRow.swipe_id ?? 0)
        && (prevTargetRow.swipe_id ?? 0) === data.notification.swipeId
        && prevLastRow
        && nextLastRow
        && prevLastRow.id === nextLastRow.id
        && prevLastRow.content === nextLastRow.content
        && (prevLastRow.swipe_id ?? 0) === (nextLastRow.swipe_id ?? 0)
      );
      if (changed && isHistoricalMessageVariableWrite) {
        if (Number.isSafeInteger(currentMessageId) && currentMessageId === targetMessageIndex && snapshot.messages[currentMessageId]?.id === data.notification.messageId) {
          const targetVars = window.getVariables({ type: 'message', message_id: targetMessageIndex });
          for (const name of ['mag_variable_update_ended', 'MESSAGE_UPDATED', 'message_updated'])
            for (const callback of [...(events.get(name)?.values() ?? [])]) callback(['mag_variable_update_ended', 'MESSAGE_UPDATED'].includes(name) ? copy(targetVars) : targetMessageIndex);
        }
      } else if (changed && !isPureChatVariableWrite) {
        for (const name of ['mag_variable_update_ended', 'MESSAGE_UPDATED', 'message_updated', 'character_message_rendered'])
          for (const callback of [...(events.get(name)?.values() ?? [])]) callback(['mag_variable_update_ended', 'MESSAGE_UPDATED'].includes(name) ? vars() : snapshot.messages.length - 1);
        for (const event of messageEvents(previous.messages.length, snapshot.messages, data.received))
          void window.eventEmit(...event).catch(report);
      }
    } else if (data.type === 'st.author-panel-result') {
      const request = pending.get(data.requestId); if (!request) return;
      pending.delete(data.requestId);
      if (data.error) {
        const { hostDiagnosed, ...errorFields } = data.error;
        const error = Object.assign(new Error(errorFields.message), errorFields);
        if (error.code === 'ORIGINAL_UI_DRAFT_BUSY' || error.draftOffered === true || hostDiagnosed === true) displayedConflicts.add(error);
        request.reject(error);
      } else request.resolve(data.result);
      // Let the author's promise chain post its next operation first. This is
      // also the end of the handoff if the form has no message snapshot.
      if (data.openingStep) defer(() => emit({ kind: 'opening-return', requestId: data.requestId }), 0);
    } else if (data.type === 'st.author-panel-resource') {
      const request = pending.get(data.requestId); if (!request) return;
      pending.delete(data.requestId);
      if (data.error) request.reject(Object.assign(new Error(data.error.message), data.error)); else request.resolve(data.text);
    }
  });
  const load = (url, assetKind) => new Promise((resolve, reject) => {
    const requestId = String(++sequence); pending.set(requestId, { resolve, reject });
    emit({ kind: 'resource', requestId, url, assetKind });
  });
  installAssets?.(async (url, kind) => {
    try { return await load(url, kind); }
    catch (error) {
      if (kind === 'script' || kind === 'remote-document') report(error, activeScript);
      throw error;
    }
  }, metadata.declaredRemoteDocs, metadata.highCompat, metadata.declaredImages);
  const installLoad = () => {
    if (!window.jQuery) return;
    window.jQuery.fn.load = function (url, callback) {
      const targets = [...this], scriptIndex = activeScript;
      void (async () => {
        const text = await load(url, installAssets && /^https:\/\//i.test(url) ? 'remote-document' : undefined), parsed = new DOMParser().parseFromString(text, 'text/html');
        for (const target of targets) {
          const fragment = document.createDocumentFragment();
          for (const node of [...parsed.head.childNodes, ...parsed.body.childNodes]) fragment.append(document.importNode(node, true));
          // Each target needs its own script positions. Don't attach an external
          // src until it can go through the existing guest resource channel.
          const slots = [];
          for (const original of fragment.querySelectorAll('script')) {
            if (!(original instanceof HTMLScriptElement)) continue;
            original.removeAttribute('data-original-ui-library');
            if (!original.hasAttribute('src') && !isInline(original)) continue;
            const slot = document.createElement('script');
            slot.type = 'application/x-original-ui-inert';
            original.replaceWith(slot);
            slots.push({ original, slot });
          }
          target.replaceChildren(fragment);
          for (const { original, slot } of slots) {
            const script = document.createElement('script');
            for (const attr of original.attributes) if (attr.name !== 'src') script.setAttribute(attr.name, attr.value);
            if (original.src) script.src = new URL(original.getAttribute('src'), url).href;
            script.textContent = original.textContent; slot.replaceWith(script);
          }
          callback?.call(target, text, 'success', null);
        }
      })().catch(cause => { report(cause, scriptIndex); for (const target of targets) callback?.call(target, '', 'error', null); });
      return this;
    };
    // Ready handlers execute after all script tags; retain each registration's source index.
    const ready = window.jQuery.fn.ready;
    window.jQuery.fn.ready = function(callback) {
      const scriptIndex = activeScript;
      return ready.call(this, function(...args) {
        try { Promise.resolve(callback.apply(this, args)).catch(cause => report(cause, scriptIndex)); }
        catch (cause) { report(cause, scriptIndex); }
      });
    };
  };
  window.__stAuthorLibrariesReady = installLoad;
  const controls = installControls(token, installGroupFrames || metadata.workshopOpening ? text => api('draft', [text]) : undefined,
    button => domProxy.activateSibling(button), fixed?.choose && (text => {
      if (!fixed.choose(text)) host.postMessage({ type: 'original-ui:draft', token, text }, '*');
    }));
  if (metadata.localComposer) {
    // The embedded client's own model transport cannot run here. Only an explicit
    // submit of a message composer can hand off a draft; never submit settings.
    const initialSlash = window.triggerSlash;
    document.addEventListener('submit', event => {
      const form = event.target;
      if (!event.isTrusted || window.triggerSlash === initialSlash || !(form instanceof HTMLFormElement) ||
          form.hasAttribute('action') || form.querySelector('input,select') || form.querySelectorAll('textarea').length !== 1 ||
          !/^(发送|send)$/i.test(event.submitter?.textContent.trim() ?? '')) return;
      const input = form.querySelector('textarea');
      if (input.disabled || input.readOnly || !input.value.trim()) return;
      event.preventDefault(); event.stopImmediatePropagation();
      emit({ kind: 'composer', text: input.value.trim() });
    }, true);
  }
  const domProxy = installDom({ document, readMessages: () => snapshot.messages,
    cancelInteraction: fixed?.choose && (() => { controls?.markHandled(); fixed.choose(); }),
    localViewport: metadata.localViewport === true && snapshot.scope?.runtimeId === 'sillytavern',
    group: installGroupFrames ? document.querySelector('template[data-original-panel-group]') : null,
    groupMessageId: snapshot.messages[currentMessageId]?.id,
    installGroupFrames: installGroupFrames && (options => installGroupFrames({ ...options, installWorldbook, installNotices, onNotice,
      groupStorage: window.__rphTakeFrameStorage?.(),
      onBlocked: () => report(Object.assign(new Error('启动器需要动态编译脚本，当前仅支持预编译的卡内程序。'), { code: 'ST_PANEL_DYNAMIC_CODE' })) })),
    fillDraft: text => host.postMessage({ type: 'original-ui:draft', token, text }, '*'), postMessage: host.postMessage.bind(host) });
  // Restrained horizontal micro-overflow guard for fluid desktop/opening layouts:
  // preserves explicit fixed-width author canvases on narrow mobile viewports (so mobile viewport shell can scale + pan per st-panel-contract.md),
  // while gently clamping slight fluid micro-overflows without clipping buttons or scaling fonts.
  const clampRootOverflow = () => {
    const vw = document.documentElement.clientWidth || document.body?.clientWidth || 0;
    if (!vw) return;
    const isNarrowMobile = Boolean(metadata.mobileViewport && vw < 720);
    const candidates = document.querySelectorAll('body > *, main, section, article, header, footer, nav, div');
    let checked = 0;
    for (const el of candidates) {
      if (++checked > 240) break;
      if (el.matches('script, style, meta, link, template, button, a, input, select, textarea')) continue;
      const rect = el.getBoundingClientRect();
      const overflowPx = Math.max(rect.width - vw, rect.right - vw, el.scrollWidth - vw);
      if (overflowPx <= 1) continue;
      // On narrow mobile viewports, keep explicit wide fixed-width canvases (e.g. 640px on 360px screen)
      // intact so mobile-iframe-author-bridge can apply readable 80% scaling + horizontal panning.
      if (isNarrowMobile && overflowPx > 48) continue;
      if (el.style.maxWidth !== '100%') el.style.maxWidth = '100%';
      if (el.style.boxSizing !== 'border-box') el.style.boxSizing = 'border-box';
      if (el.scrollWidth > vw + 1 && !el.querySelector('button:focus')) {
        const cs = getComputedStyle(el);
        if (cs.overflowX === 'visible') el.style.overflowX = 'auto';
      }
    }
  };
  let overflowRaf = 0;
  const scheduleOverflowGuard = () => {
    if (overflowRaf) return;
    overflowRaf = requestAnimationFrame(() => { overflowRaf = 0; clampRootOverflow(); });
  };
  window.addEventListener('load', () => {
    scheduleOverflowGuard();
    pushStateToNestedChildren();
    emit({ kind: 'ready' });
  }, { once: true });
  window.addEventListener('resize', scheduleOverflowGuard);
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(scheduleOverflowGuard);
    ro.observe(document.documentElement);
  }
  window.addEventListener('pagehide', () => { events.clear(); pending.clear(); }, { once: true });
}

export function buildStAuthorPanelDocument({ document: doc, authorPanel, snapshot, token, ejsEnabled, canAppend = false, openingDraft = false, openingLiteral, openingSwipe, fixedDraft, fixedHistory, interaction = false, panelBook = false, messageId = 0, libraries = '', worldbook, themeMode = 'light', storageEntries = {}, databaseSeed = '', publishOpening = false, mobile = false, assets = false, localComposer = false, highCompat = false, localViewport = false, localScripts = [] }) {
  const fixed = prepareFixedPanelDraft(authorPanel.html, fixedDraft, token, fixedHistory, interaction);
  const fenced = /^\s*```(?:html)?\s*\n([\s\S]*)\n```\s*$/i.exec(fixed.html);
  const parsed = new doc.defaultView.DOMParser().parseFromString(fenced ? fenced[1] : fixed.html, 'text/html');
  const grouped = authorPanel.grouped === true;
  const workshopOpening = authorPanel.workshopOpening === true && typeof openingLiteral === 'string';
  if (workshopOpening) prepareLiteralInitializer(parsed, new doc.defaultView.DOMParser().parseFromString(openingLiteral, 'text/html'));
  const scripts = [...parsed.scripts], libraryDoc = new doc.defaultView.DOMParser().parseFromString(grouped ? '' : libraries, 'text/html');
  for (const { index, source, code } of localScripts) {
    const script = scripts[index];
    if (script?.textContent === source && !script.hasAttribute('src')) script.textContent = code;
  }
  // Only the original srcdocs own executable code in a group. For ordinary
  // panels, neither the activation marker nor library priority is author input.
  const missing = [];
  let index = 0;
  for (const script of scripts) {
    if (grouped) { script.remove(); continue; }
    if (script.hasAttribute('src')) {
      // Keep the slot, without executing inline fallback text or counting
      // our diagnostic as one of the author's scripts.
      script.replaceWith(parsed.createElement('script'));
      const denied = parsed.createElement('script');
      denied.textContent = `throw Object.assign(new Error('外置脚本未接入'),{code:'ST_AUTHOR_PANEL_NETWORK_DENIED'});`;
      missing.push(denied);
      continue;
    }
    script.removeAttribute('data-original-ui-inert');
    script.removeAttribute('data-original-ui-library');
    if (!inlineAuthorScript(script)) continue;
    script.textContent += `\n//# sourceURL=st-author-panel-script-${++index}.js`;
    deferOriginalScript(script);
  }
  const refreshes = [...parsed.querySelectorAll('meta[http-equiv]')].filter(node => node.httpEquiv.toLowerCase() === 'refresh').length;
  let hasLocalNestedFrames = false;
  const nestedToken = `nested-${String(token || '').slice(0, 16)}`;
  const initialNestedCopy = {
    revision: snapshot?.revision ?? 0,
    state: snapshot?.state ?? {},
    messages: snapshot?.messages ?? [],
    cardTitle: authorPanel.cardTitle ?? '',
  };
  for (const node of parsed.querySelectorAll('meta[http-equiv],base,iframe,object,embed,link')) {
    if (grouped && node.localName === 'iframe' && node.hasAttribute('srcdoc')) {
      node.removeAttribute('data-rph-selector-copy');
      prepareAuthorGroupFrame(node, highCompat);
      continue;
    }
    if (!grouped && isPureLocalNestedIframe(node)) {
      hasLocalNestedFrames = true;
      node.setAttribute('data-rph-local-nested', '');
      node.setAttribute('sandbox', 'allow-scripts');
      node.removeAttribute('src');
      node.setAttribute('referrerpolicy', 'no-referrer');
      for (const attr of [...node.attributes]) if (/^on/i.test(attr.name)) node.removeAttribute(attr.name);
      node.setAttribute('srcdoc', wrapLocalNestedSrcdoc(node.getAttribute('srcdoc') || '', nestedToken, initialNestedCopy, highCompat));
      continue;
    }
    node.remove();
  }
  const policy = parsed.createElement('meta'); policy.httpEquiv = 'Content-Security-Policy';
  const scriptSrc = highCompat ? "'unsafe-inline' 'unsafe-eval' blob:" : "'unsafe-inline'";
  const workerSrc = highCompat ? 'blob:' : "'none'";
  const frameSrc = highCompat ? 'about: blob:' : (grouped || hasLocalNestedFrames ? 'about:' : "'none'");
  policy.content = `default-src 'none'; script-src ${scriptSrc}; worker-src ${workerSrc}; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src ${frameSrc}; object-src 'none'; base-uri 'none'; form-action 'none'`;
  parsed.head.prepend(policy);
  const viewport = parsed.createElement('meta'); viewport.name = 'viewport'; viewport.content = 'width=device-width,initial-scale=1'; parsed.head.append(viewport);
  if (mobile) for (const node of parsed.querySelectorAll('style,[style]')) {
    if (node.localName === 'style') node.textContent = stabilizeIframeViewportUnits(node.textContent);
    else node.setAttribute('style', stabilizeIframeViewportUnits(node.getAttribute('style')));
  }
  const resolvedMode = resolveAuthorColorScheme(authorPanel.html, themeMode);
  if (resolveAuthorColorScheme(authorPanel.html, 'dark') === 'light') parsed.documentElement.dataset.colorSchemeLock = 'light';
  const schemeMeta = parsed.createElement('meta');
  schemeMeta.name = 'color-scheme';
  schemeMeta.content = resolvedMode;
  const baseTheme = parsed.createElement('style');
  baseTheme.dataset.hostTheme = resolvedMode;
  baseTheme.textContent = iframeBaseThemeCss(resolvedMode, doc);
  policy.after(schemeMeta, baseTheme);
  const sizing = parsed.createElement('style');
  const mobileNarrowCss = mobile
    ? '@media (max-width:520px){body.mobile-view [style*="grid-template-columns"]{grid-template-columns:minmax(0,1fr)!important}body.mobile-view table{display:block;overflow-x:auto;max-width:100%}}'
    : '';
  // Percentage-height pages need a definite containing block. Temporary
  // covers are measured separately so closing one can restore content sizing.
  const rootViewport = isViewportTakingSurface(authorPanel.html, '', { rootOnly: true });
  const rootSizing = rootViewport ? ':where(html){height:100%}' : 'html,body{height:auto!important;min-height:0!important}';
  sizing.textContent = `:root{--rph-vh:${(doc.defaultView.innerHeight / 100) || 7.2}px}${rootSizing}html,body{max-width:100%!important;box-sizing:border-box}script,style,meta,title{display:none!important}${mobileNarrowCss}`;
  sizing.textContent += `img[data-rph-missing-image]:is(:not([alt]),[alt=""]) {content:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16'%3E%3Cpath d='M2 3H14V13H2ZM2 11L6 7L10 11L12 9L14 11' fill='none' stroke='%23858d98' opacity='.65'/%3E%3C/svg%3E")}`;
  if (mobile) {
    parsed.body.classList.add('mobile-view');
    parsed.body.dataset.mobileView = 'true';
  }
  sizing.textContent += ':root[data-rph-panel-viewport]{--rph-vh:1vh}';
  parsed.head.append(sizing);
  if (grouped) {
    const group = parsed.createElement('template'); group.dataset.originalPanelGroup = '';
    group.content.append(...parsed.body.childNodes); parsed.body.append(group);
  }
  const declaredUrls = kind => Array.isArray(authorPanel.resources)
    ? authorPanel.resources.filter(r => r?.kind === kind && typeof r.url === 'string').map(r => r.url)
    : [];
  const declaredRemoteDocs = declaredUrls('remote-document');
  const declaredImages = highCompat && assets ? declaredUrls('image') : undefined;
  const groupSandboxMode = highCompat ? 'compatible' : 'strict';
  const bootstrap = parsed.createElement('script');
  bootstrap.textContent = `(${authorPanelRuntime.toString()})(${json(token)},${json(snapshot)},${messageId},${json({ cardTitle: authorPanel.cardTitle, sourceEntryId: authorPanel.sourceEntryId, ejsEnabled, canAppend, panelBook, workshopOpening, openingDraft, openingSwipe, localComposer, localViewport, mobileViewport: Boolean(mobile), highCompat: Boolean(highCompat), declaredRemoteDocs, declaredImages, ...(hasLocalNestedFrames ? { nestedToken, nestedBridgeSource: localNestedChildBridge.toString() } : {}) })},${installAuthorFacade.toString()},${installAuthorDomProxy.toString()},${installBoundWorldbookReadApi.toString()},${json(worldbook ?? null)},${installOriginalIndirectControls.toString()},${grouped ? authorGroupBootstrap(parsed, parse, { sandboxMode: groupSandboxMode }) : 'undefined'},${assets ? installPanelAssets.toString() : 'undefined'},${inlineAuthorScript.toString()},${fixed.install(parsed, json)},${installAuthorNotices},${panelMessageEvents.toString()});`;
  bootstrap.textContent = `(${panelSizeRuntime.toString()})(${json(token)},24000,true,${rootViewport});(${iframeThemeHotUpdateRuntime.toString()})(${json(iframeBaseThemeCss('dark'))},${json(iframeBaseThemeCss('light'))});` + bootstrap.textContent;
  bootstrap.textContent = `(${installPanelBlobUrls.toString()})(${json(Boolean(highCompat))});` + bootstrap.textContent;
  if (mobile) bootstrap.textContent = `(${installPanelTextCopy.toString()})();(${installPanelMemory.toString()})(${json(token)},${json(databaseSeed)},${publishOpening ? "'opening'" : 'null'});(${mobileFrameStorageBootstrap.toString()})(${json(token)},${json(storageEntries)});` + bootstrap.textContent;
  parsed.body.append(bootstrap, ...[...libraryDoc.scripts].map(node => parsed.importNode(node, true)), ...missing);
  if (refreshes) {
    const denied = parsed.createElement('script');
    denied.textContent = `throw Object.assign(new Error('作者面板 meta refresh 导航被拒绝'),{code:'ST_AUTHOR_PANEL_NAVIGATION_DENIED'});`;
    parsed.body.append(denied);
  }
  const ready = parsed.createElement('script');
  // As in a parsed document, a deferred module must not hold up later classic scripts.
  ready.textContent = `window.__stAuthorLibrariesReady();(${activateOriginalScripts.toString()})(undefined, { waitForModules: false });`;
  parsed.body.append(ready);
  return '<!doctype html>' + parsed.documentElement.outerHTML;
}

function panelNotice({ document, target, authorPanel, messageId, remoteFeedback, onDiagnostic }, error) {
  const notice = document.createElement('div');
  const title = authorPanel?.cardTitle;
  panelFeedback(notice, error, { remoteFeedback, title });
  const summary = notice.firstChild?.textContent;
  publishPanelDiagnostic(notice, { code: error.code, category: notice.dataset.panelErrorCategory, title, messageId, sourceEntryId: authorPanel?.sourceEntryId,
    summary }, onDiagnostic, remoteFeedback);
  target.append(notice);
  return Object.freeze({ element: notice, audit: [], hasStageLease: false,
    readResult: () => ({ error: { code: error.code, message: error.message ?? summary } }),
    unmount: () => notice.remove() });
}

export async function mountStAuthorPanel(options) {
  if (!options.authorPanel?.additionalPanels?.length) {
    try { return await mountStDocument(options, 0); }
    catch (error) {
      if (error.code !== 'ORIGINAL_UI_INITIALIZER') throw error;
      return panelNotice(options, error);
    }
  }
  const { additionalPanels, ...first } = options.authorPanel, handles = [];
  try {
    for (const [index, authorPanel] of [first, ...additionalPanels].entries())
      handles.push(await mountStDocument({ ...options, authorPanel }, index));
  } catch (error) {
    await Promise.all(handles.map(handle => handle.unmount())); throw error;
  }
  const append = handles.find(handle => handle.readAppendApproval);
  const panelHandles = Object.freeze(handles.slice());
  const childStageLeases = Object.freeze(handles.map(handle => handle?.hasStageLease === true));
  return Object.freeze({ ...handles[0],
    hasStageLease: handles.some(handle => handle?.hasStageLease === true),
    panelHandles,
    childStageLeases,
    audit: handles.flatMap(handle => handle.audit ?? []),
    ...(append && { readAppendApproval: append.readAppendApproval }),
    updateBinding(snapshot) { for (const handle of handles) handle.updateBinding?.(snapshot); },
    unmount: () => Promise.all(handles.map(handle => handle.unmount())) });
}

async function mountStDocument(options, panelIndex) {
  const loading = panelLoading(options.target);
  try { return await prepareStDocument(options, panelIndex, loading); }
  catch (error) { loading.finish(); throw error; }
}

async function prepareStDocument(options, panelIndex, loading) {
  const { document: doc, target, session, messageId, libraries = '', loadDocument, loadPanelResource, stStage,
    playSnapshot, mountStagePanel, onDiagnostic: receiveDiagnostic, onPanelGenerate, onSwitchHighCompat,
    onTrustRemote, remoteFeedback, highCompat: explicitHighCompat, themeMode = 'light', cardGrants, readGrants } = options;
  let { authorPanel } = options;
  const onDiagnostic = receiveDiagnostic ?? (() => {});
  const at = session.atDisplayOnly === true;
  if (!authorPanel || ['html', 'cardTitle'].some(key => typeof authorPanel[key] !== 'string') ||
      !(typeof authorPanel.sourceEntryId === 'string' || at && authorPanel.sourceEntryId == null))
    throw failure('ST_AUTHOR_PANEL_DECLARATION', '作者面板声明不完整');
  const win = doc.defaultView, token = win.crypto.randomUUID(), wrapper = doc.createElement('section');
  // Local sessions carry the grant in compiled; desktop wire supplies it on the issued display row.
  const issued = session.readSnapshot();
  const issuedMessage = messageId == null && !playSnapshot ? issued.messages[0] : issued.messages.find(row => row.id === messageId);
  const binding = buildStageBinding(playSnapshot);
  if (binding && (!issuedMessage || binding.cardRevision !== session.cardIdentity?.cardRevision ||
      Object.keys(binding.scope).some(key => binding.scope[key] !== session.scope[key])))
    throw failure('ST_AUTHOR_PANEL_SCOPE', '当前楼层未签发此面板');
  let scriptEnabled = session.compiled?.authorScripts?.enabled ??
    (typeof session.displayMessage === 'function' && issuedMessage ? (await session.displayMessage(issuedMessage))?.authorScripts?.enabled : false);
  const grouped = authorPanel.grouped === true;
  const workshopOpening = authorPanel.workshopOpening === true;
  const bound = grouped || workshopOpening;
  const openingLiteral = workshopOpening ? session.openingLiteral : undefined;
  const scope = { ...session.scope }, card = { ...session.cardIdentity };
  const panelSource = at && Object.freeze({ messageId, panelIndex, sourceEntryId: authorPanel.sourceEntryId ?? null, cardRevision: card.cardRevision });
  const cardKeys = ['workspaceId', 'runtimeId', 'workId', 'cardRevision'];
  const originalPanel = authorPanel;
  if (authorPanel.stateTemplate === true && !at && !bound) {
    const { state } = session.readPublicSnapshot();
    try { authorPanel = { ...authorPanel, html: renderAuthorStateTemplate(authorPanel.html, state) }; }
    catch (error) {
      if (error.code !== 'ST_AUTHOR_STATE_BINDING') throw error;
      loading.finish();
      // The renderer's error may contain a field that is not in the public projection.
      return panelNotice(options, { code: error.code });
    }
  }
  const ownsPanel = (purpose) => ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(key => scope[key] && scope[key] === session.scope[key]) &&
    ['workspaceId', 'runtimeId', 'workId'].every(key => scope[key] === card[key]) && card.cardRevision &&
    cardKeys.every(key => session.cardIdentity?.[key] === card[key]) && (!workshopOpening || session.openingLiteral === openingLiteral) &&
    session.ownsPanel?.(messageId, originalPanel, panelIndex, purpose);
  const readPanelAccess = async purpose => {
    if (!ownsPanel(purpose) || !readGrants) throw failure(purpose === 'variable-write' ? 'AT_PANEL_SOURCE' : 'ST_AUTHOR_PANEL_SCOPE', '当前楼层未签发此面板');
    const result = await readGrants({ card });
    if (!ownsPanel(purpose) || !cardKeys.every(key => result?.card?.[key] === card[key]))
      throw failure(purpose === 'variable-write' ? 'PLAY_ACTION_STALE' : 'ST_AUTHOR_PANEL_SCOPE', '卡片版本或面板所属会话已变化');
    if (result.grants?.card_iframe !== true) clearPanelCaches(session);
    else if (result.cardCapabilities
      ? result.cardCapabilities.states?.static_media !== 'allowed' && result.cardCapabilities.states?.remote_script !== 'allowed'
      : result.grants.network_fetch !== true) revokePanelResources(session);
    return result;
  };
  const panelGrant = async purpose => (await readPanelAccess(purpose)).grants;
  const initialGrant = bound && readGrants ? await panelGrant() : undefined;
  if (bound) scriptEnabled = session.compiled?.authorScripts?.enabled === true && initialGrant?.card_iframe === true;
  const grants = () => cardGrants ?? target.rphCardGrants ?? session.compiled?.cardGrants ?? session.readSnapshot().cardGrants;
  const highCompat = explicitHighCompat === true
    || (explicitHighCompat !== false && (session.compiled?.stCompat?.defaultSandbox === true || session.compiled?.cardCapabilities?.defaultSandbox === true));
  // Only assistant rows are issued by bindCardPanels. In particular, a skin
  // can also decorate the player's message without owning a stage lease.
  const stageSource = stStage && binding && issuedMessage.role === 'assistant';
  if (stageSource && authorPanel.stageAppId) {
    if (!ownsPanel('stage-frame')) throw failure('ST_AUTHOR_PANEL_SCOPE', '当前楼层未签发此面板');
    if (!scriptEnabled || grants()?.card_iframe === false)
      throw failure('CUSTOM_UI_CAPABILITY_DENIED', '卡内面板未授权');
    const app = collectStageApps(playSnapshot).panelDocuments.get(authorPanel.stageAppId);
    loading.finish();
    if (!app || !mountStagePanel) return panelNotice(options, { code: 'ST_STAGE_APP_UNKNOWN' });
    const stageHandle = await mountStagePanel(app);
    if (stageHandle && typeof stageHandle === 'object' && typeof stageHandle.hasStageLease !== 'boolean') {
      return Object.freeze({ ...stageHandle, hasStageLease: true });
    }
    return stageHandle;
  }
  // A native guest owns a disposable partition, not the issued pages of this save.
  const hasStage = stageSource && typeof stStage.prepareFrame === 'function' && typeof win.RPH02StageFrames?.mount === 'function';
  const stageGroup = grouped && hasStage && highCompat && initialGrant?.card_iframe === true;
  const native = scriptEnabled === true && !stageGroup && win.roleplayAuthorPanels;
  const mobile = !native && scriptEnabled === true && grants()?.card_iframe !== false;
  let viewportShell, database, openingAsset;
  if (!mobileStores.has(session)) mobileStores.set(session, new Map());
  const stores = mobileStores.get(session), scopeKey = JSON.stringify(session.scope ?? {});
  if (!stores.has(scopeKey)) stores.set(scopeKey, createScopedMobileFrameStorageStore());
  const storage = stores.get(scopeKey), storageScope = [session.scope, messageId, authorPanel.sourceEntryId, ...(grouped ? [panelIndex] : [])];
  const iframe = doc.createElement(native ? 'webview' : 'iframe');
  loading.watch(iframe);
  const sizing = panelSizing(doc, ['st', ...storageScope, panelIndex], target);
  const notice = doc.createElement('div'); notice.hidden = true;
  wrapper.dataset.stAuthorPanel = authorPanel.sourceEntryId;
  iframe.title = authorPanel.cardTitle;
  if (!native) { iframe.setAttribute('sandbox', 'allow-scripts'); iframe.setAttribute('referrerpolicy', 'no-referrer'); }
  const frameScheme = resolveAuthorColorScheme(authorPanel.html, themeMode);
  if (resolveAuthorColorScheme(authorPanel.html, 'dark') === 'light') iframe.dataset.colorSchemeLock = 'light';
  iframe.style.cssText = `display:${native ? 'flex' : 'block'};width:100%;height:${sizing.initial}px;border:0;background:transparent;color-scheme:${frameScheme}`;
  const literalFrames = (mobile || native) && readGrants && authorPanel === originalPanel &&
    authorPanel.html.includes('.srcdoc') && ownsPanel('literal-document');
  const { paths, helper, remotePage, readsAppend, localScripts: planned } = bound ? { paths: [] }
    : inspectPanelDocument(doc, authorPanel.html, literalFrames);
  const remoteDoc = remotePage && authorPanel.resources?.find(row => row?.kind === 'remote-document' && typeof row.url === 'string');
  const remoteAccess = remotePage && (mobile || native) && readGrants && ownsPanel('resource')
    ? await readPanelAccess('resource') : undefined;
  const remoteTrusted = remoteAccess?.cardCapabilities
    ? canLoadCardResource(remoteAccess, 'remote-document', remoteDoc?.url)
    : Boolean(highCompat || grants()?.remote_script === true || grants()?.network_fetch === true);
  if ((mobile || native) && remotePage && !remoteTrusted) {
    const error = { code: 'ST_PANEL_REMOTE_DOCUMENT', message: '严格沙盒模式已阻止外部网页。请先核对作品来源，确认信任后再决定是否允许外链。' };
    panelFeedback(notice, error, { title: authorPanel.cardTitle, source: authorPanel.sourceEntryId, highCompat, onSwitchHighCompat, onTrustRemote, remoteFeedback });
    loading.finish(); wrapper.append(notice); target.append(wrapper);
    const publish = items => {
      try { onDiagnostic({ code: error.code, category: notice.dataset.panelErrorCategory, severity: 'warning', title: authorPanel.cardTitle, sourceEntryId: authorPanel.sourceEntryId,
        messageId, summary: items.length ? '严格沙盒模式已拦截远程整页界面' : '', items }); } catch { /* Keep the story readable. */ }
    };
    publish([error.message]);
    return Object.freeze({ element: wrapper, audit: [], hasStageLease: false, readResult: () => ({ error: { ...error } }),
      unmount() { wrapper.remove(); publish([]); } });
  }
  const snapshot = () => ({ ...session.readSnapshot(), ...(session.scope ? { scope: session.scope } : {}) });
  const worldbook = () => safeJson({ name: session.compiled?.book?.name ?? session.compiled?.card?.data?.name ?? '' });
  const isTrustedWriteNotification = value => Boolean(
    (value?.kind === 'chat-variable-write'
      && value?.domain === 'chat'
      && Number.isSafeInteger(value.fromRevision)
      && Number.isSafeInteger(value.toRevision)
      && value.toRevision === value.fromRevision + 1)
    || (value?.kind === 'historical-message-variable-write'
      && value?.domain === 'message'
      && Number.isSafeInteger(value.messageIndex)
      && value.messageIndex >= 0
      && typeof value.messageId === 'string'
      && value.messageId.length > 0
      && value.messageId !== 'opening'
      && Number.isSafeInteger(value.swipeId)
      && value.swipeId >= 0
      && Number.isSafeInteger(value.fromRevision)
      && Number.isSafeInteger(value.toRevision)
      && value.toRevision === value.fromRevision + 1)
  );
  let pendingWriteNotification = null;
  const statePublication = (received, notification = null) => {
    const snap = snapshot();
    let verified = !received && isTrustedWriteNotification(notification) && notification.toRevision === snap.revision
      ? notification
      : null;
    if (!verified && pendingWriteNotification) {
      if (!received && pendingWriteNotification.toRevision === snap.revision) verified = pendingWriteNotification;
      pendingWriteNotification = null;
    } else if (pendingWriteNotification && (verified || pendingWriteNotification.toRevision <= snap.revision)) {
      pendingWriteNotification = null;
    }
    return { type: 'st.author-panel-state', token, snapshot: snap, worldbook: worldbook(), received, ...(verified ? { notification: verified } : {}) };
  };
  const current = snapshot(), index = Math.max(0, current.messages.findIndex(row => row.id === messageId));
  const ejsEnabled = at || scope.runtimeId === 'sillytavern' ? session.compiled?.ejsTemplates?.enabled : undefined;
  const appendSupported = at ? typeof session.sendPanelMessage === 'function' :
    typeof session.command === 'function' && session.compiled?.slashCommands?.allowed?.includes('send') === true;
  const appendGrant = !bound && scriptEnabled && readGrants && appendSupported && ownsPanel('message-create')
    ? await panelGrant('message-create') : undefined;
  const canAppend = appendGrant?.card_iframe === true && appendGrant.auto_send_message === true;
  // A live listener only needs the revision, not a copy of the entire opening history.
  const initialRevision = current.revision;
  let retired = false, lastResult = null, measured;
  const checkAppend = readsAppend && scriptEnabled && !canAppend && !at && !remotePage && (mobile || native) &&
    scope.runtimeId === 'sillytavern' && issuedMessage?.role === 'assistant' && authorPanel === originalPanel &&
    readGrants && ownsPanel('message-create');
  async function readAppendApproval() {
    const active = () => !retired && wrapper.isConnected && ownsPanel('message-create') &&
      session.readPublicSnapshot().revision === initialRevision;
    if (!active()) return null;
    const access = await readPanelAccess('message-create');
    if (!active() || access.grants?.card_iframe !== true || access.grants.auto_send_message !== false ||
        access.cardCapabilities?.states?.auto_send_message !== 'needsApproval') return null;
    return { card: { ...card }, capability: 'auto_send_message', state: 'needsApproval', messageId, panelIndex };
  }
  const applyPanelSize = () => {
    const locked = measured.viewportLocked === true;
    const height = locked ? resolveLockedViewportHeightPx(doc) : measured.height;
    sizing.measure(iframe, height);
    if (mobile) viewportShell?.update({ ...measured, height });
  };
  const collapseSurface = collapsed => {
    const surface = viewportShell?.element ?? iframe;
    // display:none would also zero the guest viewport, preventing recovery.
    if (collapsed === surface.hasAttribute('data-panel-empty')) return;
    surface.toggleAttribute('data-panel-empty', collapsed);
    surface.inert = collapsed;
    viewportShell?.collapse(collapsed);
    surface.style.maxHeight = collapsed ? '0px' : '';
    surface.style.overflow = collapsed ? 'clip' : '';
  };
  let revealFallback;
  const syncEmptySurface = () => {
    if (!measured?.ready || !measured.width) return;
    const blocked = /^(?:ST_AUTHOR_PANEL_NETWORK_DENIED|ST_PANEL_RESOURCE_[A-Z_]+)$/.test(lastResult?.error.code);
    if (blocked && measured.reloadOnly === true) {
      if (!revealFallback?.isConnected) {
        revealFallback = doc.createElement('button'); revealFallback.type = 'button';
        revealFallback.dataset.panelFallback = '';
        revealFallback.setAttribute('aria-expanded', 'false');
        revealFallback.textContent = '查看原卡提示';
        revealFallback.onclick = () => {
          const show = revealFallback.getAttribute('aria-expanded') !== 'true';
          revealFallback.setAttribute('aria-expanded', String(show));
          revealFallback.textContent = show ? '收起原卡提示' : '查看原卡提示';
          collapseSurface(!show);
        };
        notice.append(revealFallback);
      }
      collapseSurface(revealFallback.getAttribute('aria-expanded') !== 'true');
      return;
    }
    revealFallback?.remove(); revealFallback = undefined;
    collapseSurface(measured.empty === true && (measured.height === 0 || helper && measured.noContent || blocked));
  };
  const report = (cause, scriptIndex) => {
    lastResult = { cardTitle: authorPanel.cardTitle, sourceEntryId: authorPanel.sourceEntryId, scriptIndex,
      error: { code: cause.code ?? 'ST_AUTHOR_PANEL_SCRIPT', message: cause.message } };
    // A guest can report an error code, but cannot supply its own network evidence.
    const details = assets?.diagnostic(lastResult.error.code);
    const reason = panelFeedback(notice, { ...lastResult.error, resource: details?.resource }, { title: authorPanel.cardTitle, source: authorPanel.sourceEntryId, scriptIndex, highCompat, onSwitchHighCompat, onTrustRemote, remoteFeedback });
    iframe.dataset.panelState = notice.dataset.panelState;
    syncEmptySurface();
    loading.finish();
    publishPanelDiagnostic(notice, Object.assign(new Error(notice.textContent), {
      code: lastResult.error.code, category: notice.dataset.panelErrorCategory, summary: notice.firstChild?.textContent, messageId,
      ...(reason && { items: [reason] }),
      ...details,
      title: authorPanel.cardTitle, cardTitle: authorPanel.cardTitle, sourceEntryId: authorPanel.sourceEntryId, scriptIndex
    }), receiveDiagnostic, remoteFeedback);
  };
  let lease, releaseListener = () => {}, attached = false, assets, localComposer = false;
  let passiveAssets = false;
  const localDraftSource = () => authorPanel === originalPanel || (passiveAssets && ownsPanel('resource'));
  const deliver = data => native ? native.deliver(lease.leaseId, data).catch(cause => { if (!retired) report(cause); }) : lease.deliver(data);
  const permitsLocalPage = access => access.grants?.card_iframe === true &&
    access.cardCapabilities?.states?.panel_dynamic_code === 'allowed';
  const requirePanelGrant = async (mounting = false, purpose, followSelection = false) => {
    const access = await readPanelAccess(purpose);
    const live = access.grants;
    if (retired || !ownsPanel(purpose) || (!mounting && !wrapper.isConnected) || session.compiled?.authorScripts?.enabled !== true ||
        live?.card_iframe !== true || followSelection && (!localDraftSource() || !permitsLocalPage(access)))
      throw failure('CUSTOM_UI_CAPABILITY_DENIED', '卡内面板授权已撤销或会话已关闭');
    return live;
  };
  // A plain draft is also supported by read-only projections. Following a
  // selection, unlike offering text, requires a signed local ST action.
  const draftPurpose = bound ? undefined : 'stage-frame';
  const draftActions = panelDraftActions({ document: doc, notice, title: authorPanel.cardTitle, report,
    revision() {
      if (retired || !wrapper.isConnected || !iframe.isConnected || scopeKey !== JSON.stringify(session.scope ?? {}) ||
          !cardKeys.every(key => session.cardIdentity?.[key] === card[key]) || grants()?.card_iframe === false ||
          session.ownsPanel && !ownsPanel(draftPurpose)) return;
      return session.readPublicSnapshot().revision;
    },
    verify: follow => readGrants ? requirePanelGrant(false, follow ? 'panel-send' : draftPurpose, follow) : undefined,
  });
  const publishPanel = (revision, received, notification = null) => {
    if (retired || !attached) return;
    void requirePanelGrant().then(() => {
      if (!retired && ownsPanel() && (revision === undefined || session.readPublicSnapshot().revision === revision))
        void deliver(statePublication(received, notification));
    }, cause => { if (!retired && ownsPanel()) report(cause); });
  };
  const openingReview = workshopOpening ? new win.AbortController() : null;
  const openingDraft = !at && !bound && scope.runtimeId === 'sillytavern' && messageId === 'opening' &&
    current.messages.length === 1 && current.messages[0].id === 'opening' && !current.messages[0].is_hidden &&
    Boolean(readGrants && ownsPanel('panel-send'));
  const currentOpening = () => openingDraft && !retired && wrapper.isConnected && ownsPanel('panel-send') &&
    session.readPublicSnapshot().revision === initialRevision;
  const localForm = openingDraft && !remotePage && authorPanel === originalPanel &&
    typeof session.reviewGeneratedOpening === 'function' && ownsPanel('local-opening')
    ? new win.AbortController() : null;
  let formStep, generationAttempted = false;
  const finishForm = () => {
    const step = formStep;
    formStep = undefined;
    if (step?.finish) void step.finish().catch(error => { if (!retired) report(error); });
  };
  let reviewControl, lineDraft, copyRequest;
  const stopCopy = () => {
    if (!copyRequest) return;
    win.clearTimeout(copyRequest.timer);
    copyRequest.draft.stop();
    copyRequest = undefined;
  };
  const clearReview = () => {
    stopCopy();
    lineDraft?.stop(); lineDraft = undefined;
    reviewControl?.remove(); reviewControl = undefined;
  };
  // A leading slash can be part of the author's opening line. The host, not
  // the guest, owns both the preview and the second, explicit player action.
  const currentFixed = () => !retired && wrapper.isConnected && ownsPanel('fixed-draft') &&
    session.readPublicSnapshot().revision === initialRevision;
  const offerPanelLine = async (text, opening) => {
    const visible = () => attached && iframe.isConnected && iframe.getClientRects().length && doc.visibilityState === 'visible';
    const isCurrent = opening ? currentOpening : currentFixed;
    if (opening) {
      const hasClick = Boolean(opening.click);
      const isAttached = Boolean(attached);
      const isConnected = Boolean(iframe.isConnected);
      const hasRects = Boolean(iframe.getClientRects().length);
      const isDocVisible = doc.visibilityState === 'visible';
      const isVisible = Boolean(isAttached && isConnected && hasRects && isDocVisible);
      const isWrapperConnected = Boolean(wrapper.isConnected);
      const ownsPanelSend = Boolean(ownsPanel('panel-send'));
      const liveRevision = session.readPublicSnapshot().revision;
      const isCurrentNow = Boolean(openingDraft && !retired && isWrapperConnected && ownsPanelSend && liveRevision === initialRevision);
      const expectedRevMatches = opening.data.expectedRevision === initialRevision;
      if (!hasClick || !isVisible || !isCurrentNow || !expectedRevMatches) {
        const failedChecks = [];
        if (!hasClick) failedChecks.push('click');
        if (!isVisible) failedChecks.push('visible');
        if (!isCurrentNow) failedChecks.push('current');
        if (!expectedRevMatches) failedChecks.push('expectedRevision');
        const scopeEvidence = {
          click: hasClick,
          visible: isVisible,
          attached: isAttached,
          connected: isConnected,
          hasRects,
          docVisible: isDocVisible,
          current: isCurrentNow,
          openingDraft: Boolean(openingDraft),
          retired: Boolean(retired),
          wrapperConnected: isWrapperConnected,
          ownsPanelSend,
          snapshotRevisionMatches: liveRevision === initialRevision,
          expectedRevisionMatches: expectedRevMatches,
          expectedRevisionType: typeof opening.data.expectedRevision,
          initialRevisionType: typeof initialRevision,
          liveRevisionType: typeof liveRevision,
          failedChecks,
        };
        const err = failure('ST_AUTHOR_PANEL_SCOPE', '请在当前开场面板中点击选择');
        err.scopeEvidence = scopeEvidence;
        throw err;
      }
    }
    if (!visible() || !isCurrent()) return;
    clearReview();
    const control = doc.createElement('div'), draft = watchPanelDraft(doc);
    reviewControl = control;
    lineDraft = draft;
    let player;
    const clearStaleOpeningNotice = () => {
      if (notice?.dataset?.diagnosticCode === 'ST_OPENING_STALE') {
        notice.textContent = '';
        notice.hidden = true;
        delete notice.dataset.diagnosticCode;
        delete notice.dataset.panelState;
        delete notice.dataset.panelErrorKind;
      }
    };
    const showStaleOpeningNotice = cause => {
      if (!notice) return;
      panelFeedback(notice, cause, { title: authorPanel.cardTitle, source: authorPanel.sourceEntryId, highCompat, remoteFeedback });
      notice.hidden = false;
    };
    const verify = async () => {
      if (opening?.needsPlayer) {
        let next, readFailed = false;
        try { next = await options.readOpeningPlayer?.(); }
        catch { readFailed = true; }
        const nameError = classifyPlayerNameStaleError(next, player, { readFailed, target: '开场/卡内行动' });
        if (nameError) throw nameError;
        player = next;
      }
      const { cardCapabilities, grants } = await readPanelAccess('panel-send');
      if (reviewControl !== control || !isCurrent() || !visible() || !session.compiled?.authorScripts?.enabled ||
          grants?.card_iframe !== true || cardCapabilities?.states?.panel_dynamic_code !== 'allowed')
        throw failure('CUSTOM_UI_CAPABILITY_DENIED', '卡内面板授权已撤销或会话已关闭');
    };
    try { await verify(); }
    catch (error) { if (reviewControl === control) clearReview(); throw error; }
    clearStaleOpeningNotice();
    panelDraftOffer(control, { text: player ? player.name + '：' + text : text, title: authorPanel.cardTitle,
      onDismiss: () => { if (reviewControl === control) clearReview(); },
      onAccept: async (accepted, event) => {
        if (!event.isTrusted || reviewControl !== control || !control.isConnected || event.currentTarget.disabled) return;
        event.currentTarget.disabled = true;
        try {
          await verify();
          const error = draft.fill(accepted);
          if (error) report(error);
          else clearStaleOpeningNotice();
        } catch (cause) {
          if (reviewControl === control) {
            if (cause?.code === 'ST_OPENING_STALE') showStaleOpeningNotice(cause);
            else report(cause);
          }
        }
        finally { if (reviewControl === control) clearReview(); }
      },
    });
    wrapper.insertBefore(control, notice);
    control.scrollIntoView({ block: 'nearest' });
    if (opening) void deliver({ type: 'st.author-panel-result', token, requestId: opening.data.requestId,
      error: { code: 'ST_COMMAND_UNSUPPORTED', draftOffered: true, message: '已提供「放入聊天草稿」确认入口，未执行命令或发送消息。' } });
  };
  const offerOpeningDraft = data => {
    clearReview();
    if (!currentOpening() || data.expectedRevision !== initialRevision || data.available !== true || !Number.isSafeInteger(data.version)) return;
    const control = doc.createElement('div'), button = doc.createElement('button'), status = doc.createElement('span');
    // The original surface can be several screens tall. Keep this action within
    // its own floor, above the active composer rather than far below the form.
    control.style.cssText = 'position:sticky;bottom:calc(var(--composer-h,0px) + 18px + var(--rph-safe-bottom,0px));z-index:1;' +
      'display:flex;align-items:center;gap:10px;box-sizing:border-box;width:fit-content;max-width:100%;padding:6px 12px 6px 6px;' +
      'background:var(--bg-elevated,Canvas);color:var(--text-primary,CanvasText);border:1px solid var(--border-subtle,GrayText);' +
      'border-radius:12px;font:14px/1.45 system-ui;box-shadow:0 3px 16px rgba(0,0,0,.12)';
    button.type = 'button'; button.textContent = '放入聊天草稿'; button.dataset.action = 'st-opening-copy';
    button.style.cssText = 'flex:none;font:inherit;font-weight:600;min-height:42px;padding:6px 12px;border:0;border-radius:8px;cursor:pointer;color:var(--bg-elevated,Canvas);background:var(--text-primary,CanvasText)';
    status.setAttribute('role', 'status'); status.textContent = '核对后自行发送';
    control.append(button, status); wrapper.insertBefore(control, notice); reviewControl = control;
    const finish = message => {
      if (reviewControl !== control) return;
      stopCopy(); button.disabled = false; status.textContent = message;
    };
    button.addEventListener('click', async event => {
      if (!event.isTrusted || reviewControl !== control || copyRequest) return;
      if (!currentOpening()) return clearReview();
      const draft = watchPanelDraft(doc), requestId = win.crypto.randomUUID();
      const request = { requestId, draft, finish };
      copyRequest = request; button.disabled = true;
      request.timer = win.setTimeout(() => finish('未取到开场文本，请重新核对后再试。'), 8000);
      try {
        await requirePanelGrant(false, 'panel-send');
        if (copyRequest !== request || !currentOpening()) return;
        await deliver({ type: 'st.author-panel-state', token,
          requestOpeningText: { requestId, version: data.version, expectedRevision: initialRevision } });
      } catch (cause) { if (copyRequest === request) finish(cause.message); }
    });
  };
  const receiveOpeningCopy = async data => {
    const request = copyRequest;
    if (!request || request.requestId !== data.requestId || typeof data.text !== 'string' || !data.text.trim()) return;
    try {
      await requirePanelGrant(false, 'panel-send');
      if (copyRequest !== request || !currentOpening()) return;
      const error = request.draft.fill(data.text);
      request.finish(error?.message ?? '已填入草稿，请核对后发送。');
    } catch (cause) { if (copyRequest === request) request.finish(cause.message); }
  };
  const currentTurn = () => attached && currentOpening() && !localComposer && iframe.isConnected;
  const openingWriter = createPanelOpeningWriter({ session, messageId, panelIndex,
    sourceEntryId: originalPanel.sourceEntryId ?? null, cardTitle: originalPanel.cardTitle,
    ...(localForm && initialRevision > 0 && {
      async checkPanelTurn() {
        await requirePanelGrant(false, 'local-opening');
        if (!currentTurn()) throw failure('ST_OPENING_STALE', '原面板已变化，请在原档核对。');
      },
      onDeclined(phase) {
        if (currentTurn()) options.onPanelTurnDeclined?.({ container: wrapper, phase, isCurrent: currentTurn });
      }
    }) });
  const receiveBoundPanel = async data => {
    const draft = data.method === 'draft' ? watchPanelDraft(doc) : null;
    const reply = { type: 'st.author-panel-result', token, requestId: data.requestId };
    try {
      if (!Array.isArray(data.args) || data.args.length !== 1 || typeof data.args[0] !== 'string')
        throw failure('ST_AUTHOR_PANEL_API', '面板行动须为文字');
      if (data.expectedRevision !== session.readPublicSnapshot().revision) throw failure('ST_COMMAND_STALE', '命令的会话版本已变化');
      if (data.method === 'triggerSlash' && data.args[0].trim() && !/^\s*\//.test(data.args[0])) {
        await draftActions.request(data.args[0].trim(), 'review');
        throw failure('ST_COMMAND_UNSUPPORTED', '非斜杠纯文本不会自动发送，已提供「放入聊天草稿」确认入口');
      }
      const live = await requirePanelGrant();
      if (retired || !ownsPanel()) return;
      if (data.expectedRevision !== session.readPublicSnapshot().revision) throw failure('ST_COMMAND_STALE', '命令的会话版本已变化');
      let result = '';
      if (draft) {
        draft.stop();
        const error = draft.fill(data.args[0]);
        if (error) throw error;
        if (notice.dataset.diagnosticCode === 'ORIGINAL_UI_DRAFT_BUSY') notice.hidden = true;
        if (workshopOpening && session.reviewOpening && data.args[0].includes('transaction_id')) {
          await session.reviewOpening(authorPanel, data.args[0], async offer => {
            await requirePanelGrant();
            if (!await reviewOpening(doc, offer, openingReview.signal)) return false;
            await requirePanelGrant();
            return true;
          });
        }
      } else {
        if (workshopOpening || data.method !== 'triggerSlash' || live.auto_send_message !== true)
          throw failure('CUSTOM_UI_CAPABILITY_DENIED', '原面板命令未获 auto_send_message 授权');
        const receipt = await dispatchStCommand(session, data.args[0], { expectedRevision: data.expectedRevision });
        if ((await requirePanelGrant()).auto_send_message !== true)
          throw failure('CUSTOM_UI_CAPABILITY_DENIED', '命令执行期间授权已变化，请在原会话核对结果。');
        result = receipt.pipe;
      }
      if (!retired && ownsPanel()) void deliver({ ...reply, result });
    } catch (cause) {
      if (retired || !ownsPanel()) return;
      if (workshopOpening || cause.code === 'ORIGINAL_UI_DRAFT_BUSY') {
        notice.hidden = false; notice.dataset.diagnosticCode = cause.code; notice.textContent = cause.message;
      }
      void deliver({ ...reply, error: { code: cause.code ?? 'ST_AUTHOR_PANEL_API', message: cause.message } });
    } finally { draft?.stop(); }
  };
  const receiveBook = async data => {
    const reply = { type: 'st.author-panel-result', token, requestId: data.requestId };
    const active = () => !retired && wrapper.isConnected && (!bound || ownsPanel()) &&
      ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].every(key => scope[key] === session.scope?.[key]) &&
      cardKeys.every(key => card[key] === session.cardIdentity?.[key]);
    const check = async () => {
      if (!active()) throw failure('ST_AUTHOR_PANEL_SCOPE', '面板所属会话已变化');
      if (bound) return requirePanelGrant();
      if (session.compiled?.authorScripts?.enabled === false || (!readGrants && grants()?.card_iframe === false))
        throw failure('CUSTOM_UI_CAPABILITY_DENIED', '卡内面板未授权');
      if (readGrants && card.cardRevision) {
        const current = await readGrants({ card });
        if (!active() || !cardKeys.every(key => current?.card?.[key] === card[key]) || current.grants?.card_iframe !== true)
          throw failure('CUSTOM_UI_CAPABILITY_DENIED', '面板所属会话或授权已变化');
      }
    };
    try {
      const name = data.args?.[0];
      if (!Array.isArray(data.args) || data.args.length !== 1 || !name || name !== worldbook().name)
        throw failure('ST_API_SCOPE', '世界书未绑定到当前作品');
      await check();
      let result, expectedRevision;
      if (at) {
        if (!binding || typeof stStage?.readWorldbook !== 'function' || binding.cardRevision !== card.cardRevision ||
            !Object.keys(binding.scope).every(key => scope[key] === binding.scope[key]))
          throw failure('ST_API_SCOPE', '当前会话未绑定此世界书');
        expectedRevision = String(session.readPublicSnapshot().revision);
        result = await stStage.readWorldbook({ ...binding, expectedRevision, name });
      } else {
        const book = session.compiled?.book;
        result = book?.entries !== undefined ? safeBoundBookEntries(projectHelperWorldbook(book, name).entries) : await session.readWorldbook(name);
      }
      await check();
      if (!active() || worldbook().name !== name) throw failure('ST_API_SCOPE', '读取期间已切换世界书');
      if (at) result = checkedAtBookEntries(result, name, expectedRevision, session.readPublicSnapshot().revision);
      bookReader?.read(result);
      void deliver({ ...reply, result });
    } catch (cause) {
      if (!retired) void deliver({ ...reply, error: { code: cause.code ?? 'ST_AUTHOR_PANEL_API', message: cause.message } });
    }
  };
  const optionalResources = new Set();
  const publishOptionalResources = () => {
    try {
      onDiagnostic({ severity: 'info', code: 'ST_AUTHOR_PANEL_NETWORK_DENIED', title: authorPanel.cardTitle,
        messageId, sourceEntryId: authorPanel.sourceEntryId, summary: optionalResources.size ? '部分外部素材未加载' : '',
        items: [...optionalResources] });
    } catch { /* The local panel is still usable. */ }
  };
  const receivePanelSend = async (data, send) => {
    const reply = { type: 'st.author-panel-result', token, requestId: data.requestId };
    // Only a literal /send can fall back to a draft. The two-step API promises a saved player message.
    const purpose = send ? 'panel-send' : 'message-create';
    const draft = watchPanelDraft(doc);
    try {
      const command = data.method === 'createChatMessages' ? appendPlayerCommand(data.args) : data.args[0].trim();
      const live = await requirePanelGrant(false, purpose);
      if (data.expectedRevision !== session.readPublicSnapshot().revision)
        throw failure('PLAY_ACTION_STALE', '当前存档已变化，请重新打开面板');
      if (draft.busy) throw failure('ORIGINAL_UI_DRAFT_BUSY', '已保留你的输入，请先处理当前草稿。');
      let result = '';
      if (live.auto_send_message !== true) {
        if (!send) throw failure('CUSTOM_UI_CAPABILITY_DENIED', '当前卡片未获代发消息授权');
        const error = draft.fill(send.text);
        if (error) throw error;
      } else if (at) {
        result = await session.sendPanelMessage(command, data.expectedRevision, panelSource);
      } else {
        const receipt = await dispatchStCommand(session, data.args[0], { expectedRevision: data.expectedRevision });
        result = receipt.pipe;
      }
      if (retired || !ownsPanel(purpose)) return;
      if (live.auto_send_message === true && (await requirePanelGrant(false, purpose)).auto_send_message !== true)
        throw failure('CUSTOM_UI_CAPABILITY_DENIED', '代发授权已变化，请在原会话核对结果。');
      if (retired || !ownsPanel(purpose)) return;
      if (notice.dataset.panelSendError) { notice.hidden = true; delete notice.dataset.panelSendError; }
      void deliver({ ...reply, result });
    } catch (cause) {
      if (retired || !ownsPanel(purpose)) return;
      if (!send || cause.code === 'ORIGINAL_UI_DRAFT_BUSY') {
        notice.hidden = false; notice.dataset.panelSendError = 'true';
        notice.dataset.diagnosticCode = cause.code ?? 'ST_AUTHOR_PANEL_API';
        notice.textContent = cause.unknown ? '未收到本次面板行动的确认，请在原存档核对' : cause.message;
      }
      void deliver({ ...reply, error: { code: cause.code ?? 'ST_AUTHOR_PANEL_API', message: cause.message } });
    } finally { draft.stop(); }
  };
  const receive = (data, openingClick = false) => {
    if (retired || data?.token !== token) return;
    if (data.type === 'st.author-panel' && data.kind === 'author-notice') {
      if (scriptEnabled && scopeKey === JSON.stringify(session.scope ?? {}) &&
          cardKeys.every(key => session.cardIdentity?.[key] === card[key]) && (!bound || ownsPanel()))
        publishAuthorNotice(iframe, data.notice);
      return;
    }
    if (openingDraft && data.type === 'st.author-panel') {
      if (data.kind === 'opening-return' && formStep?.id === data.requestId) { finishForm(); return; }
      // Reads and slash actions can be consumed before the general API route.
      // They also end the form's handoff; a later edit isn't its continuation.
      if (formStep && data.kind === 'api' && data.method !== (formStep.finish ? 'replaceVariables' : 'setChatMessages')) finishForm();
      if (data.kind === 'opening-review') return offerOpeningDraft(data);
      if (data.kind === 'opening-copy') { void receiveOpeningCopy(data); return; }
    }
    if (data.type === 'st.author-panel' && data.kind === 'api' && data.method === 'getWorldbook') { void receiveBook(data); return; }
    if (data.type === 'st.author-panel' && data.kind === 'api') {
      if (data.method === 'setLorebookEntries') { void receiveBookPatch(data); return; }
      if (['panelGenerate', 'replaceVariables', 'setChatMessages'].includes(data.method)) bookReader?.close();
      const slash = data.method === 'triggerSlash' && typeof data.args?.[0] === 'string' && /^\s*\//.test(data.args[0]);
      if (slash && Array.isArray(data.args) && data.args.length === 1 && ownsPanel('panel-send')) {
        const send = literalPanelSend(data.args[0]);
        if (send) { void receivePanelSend(data, send); return; }
        if (openingDraft && !remotePage && !localComposer && !originalPanel.stageAppId && issuedMessage?.role === 'assistant') {
          const action = openingActionDraft(data.args[0]);
          const text = action ?? openingNarrativeDraft(data.args[0]);
          if (text !== undefined) {
            void offerPanelLine(text, { data, click: openingClick, needsPlayer: action !== undefined }).catch(cause => {
              let hostDiagnosed = false;
              if (cause?.code === 'ST_OPENING_STALE' && notice) {
                panelFeedback(notice, cause, { title: authorPanel.cardTitle, source: authorPanel.sourceEntryId, highCompat, remoteFeedback });
                notice.hidden = false;
              }
              if (cause?.code === 'ST_AUTHOR_PANEL_SCOPE' && cause.scopeEvidence) {
                lastResult = { cardTitle: authorPanel.cardTitle, sourceEntryId: authorPanel.sourceEntryId,
                  error: { code: cause.code, message: cause.message, scopeEvidence: structuredClone(cause.scopeEvidence) } };
                try {
                  onDiagnostic({ severity: 'warning', code: cause.code, category: 'scope', title: authorPanel.cardTitle,
                    messageId, sourceEntryId: authorPanel.sourceEntryId, summary: cause.message,
                    scopeEvidence: structuredClone(cause.scopeEvidence) });
                  hostDiagnosed = true;
                } catch { /* Keep the story readable. */ }
              }
              if (!retired) void deliver({ type: 'st.author-panel-result', token, requestId: data.requestId,
                error: { code: cause.code ?? 'ST_AUTHOR_PANEL_API', message: cause.message,
                  ...(hostDiagnosed ? { hostDiagnosed: true } : {}) } });
            });
            return;
          }
        }
      }
      if (at && canAppend && Array.isArray(data.args) && (data.method === 'createChatMessages' ||
          slash && data.args.length === 1 && data.args[0].trim() === '/trigger')) {
        void receivePanelSend(data); return;
      }
      if (at && (slash || data.method === 'st.command' || data.method === 'setChatMessages')) {
        const edit = data.method === 'setChatMessages';
        void deliver({ type: 'st.author-panel-result', token, requestId: data.requestId,
          error: { code: edit ? 'ST_AUTHOR_PANEL_API' : 'ST_COMMAND_UNSUPPORTED',
            message: edit ? 'AT 原卡面板不支持改写聊天消息' : 'AT 原卡面板不支持执行 ST 命令' } });
        return;
      }
      if (bound && !(at && data.method === 'replaceVariables')) { void receiveBoundPanel(data); return; }
    }
    if (bound && data.type === 'original-ui:draft') {
      if (typeof data.text === 'string') void receiveBoundPanel({ method: 'draft', args: [data.text], expectedRevision: session.readPublicSnapshot().revision });
      return;
    }
    if (mobile && data.type === 'original-ui:storage') {
      if (data.op === 'opening-asset') { openingAsset?.bind(data.port); return; }
      if (data.op === 'database') { database?.write(data.value); return; }
      try { storage.write(storageScope, data); } catch (cause) { report(cause); } return;
    }
    if (data.type === 'original-ui:draft' && typeof data.text === 'string') {
      void draftActions.request(data.text, 'draft');
      return;
    }
    if (data.type === 'st.panel-size' && Number.isSafeInteger(data.height) && data.height >= 0) {
      // Script-only helpers have no flow content. Keep the lease alive so a
      // later insertion can expand it; never remove or reload the document.
      if (data.viewportLocked === true && !measured?.viewportLocked) win.addEventListener('resize', applyPanelSize);
      if (data.viewportLocked !== true && measured?.viewportLocked) win.removeEventListener('resize', applyPanelSize);
      measured = data; syncEmptySurface();
      applyPanelSize();
    }
    if (data.type !== 'st.author-panel') return;
    if (data.kind === 'nested-draft' && typeof data.text === 'string' && data.text.trim()) {
      void draftActions.request(data.text.trim(), 'nested');
      return;
    }
    if (localComposer && data.kind === 'composer' && typeof data.text === 'string' && data.text.trim()) {
      const draft = watchPanelDraft(doc);
      void (async () => {
        const currentGrant = await readGrants?.({ card });
        if (retired || !wrapper.isConnected || JSON.stringify(session.scope ?? {}) !== scopeKey ||
            !cardKeys.every(key => session.cardIdentity?.[key] === card[key]) || session.compiled?.authorScripts?.enabled !== true) return;
        if (readGrants && (currentGrant?.grants?.card_iframe !== true || !cardKeys.every(key => currentGrant.card?.[key] === card[key])))
          throw failure('CUSTOM_UI_CAPABILITY_DENIED', '已撤销卡内交互');
        const error = draft.fill(data.text);
        if (error) report(error);
      })().catch(cause => { if (!retired) report(cause); }).finally(draft.stop);
      return;
    }
    if (data.kind === 'error' && data.error.code === 'ST_AUTHOR_PANEL_NETWORK_DENIED' && data.error.directive) {
      const label = ({ 'img-src': '图片', 'font-src': '字体', 'media-src': '音视频' })[data.error.directive];
      if (typeof label !== 'string' || optionalResources.has(label)) return;
      optionalResources.add(label); publishOptionalResources();
      return;
    }
    if (data.kind === 'ready') {
      loading.finish();
      attached = true;
      if (!bound) void deliver(statePublication());
      else if (session.readPublicSnapshot().revision !== initialRevision) publishPanel();
      return;
    }
    if (data.kind === 'error') {
      const { scopeEvidence: _se, scopeCode: _sc, scopeFlags: _sf, ...guestError } = data.error ?? {};
      report(Object.assign(new Error(guestError.message), guestError), data.scriptIndex);
      return;
    }
    if (data.kind === 'api') {
      const step = formStep;
      formStep = undefined;
      if (data.method === 'panelGenerate') generationAttempted = true;
      void Promise.resolve().then(async () => {
        if (!Array.isArray(data.args)) throw failure('ST_AUTHOR_PANEL_API', '原面板 API 参数无效');
        if (step?.finish) {
          const [value, opts] = data.args;
          if (data.method !== 'replaceVariables' || data.args.length !== 2 || opts?.type !== 'message' || ![0, 'latest', -1, undefined].includes(opts.message_id) ||
              Object.keys(opts).some(key => key !== 'type' && key !== 'message_id') || !value || !Object.hasOwn(value, 'stat_data')) {
            await step.finish();
            throw failure('ST_OPENING_STALE', '开场正文已更新，请在原档核对后继续。');
          }
          return step.finish(value);
        }
        const slash = data.method === 'triggerSlash' && typeof data.args[0] === 'string' && /^\s*\//.test(data.args[0]);
        if (data.method === 'createChatMessages' || canAppend && slash) {
          if (!canAppend || !ownsPanel('message-create')) throw failure('ST_AUTHOR_PANEL_SCOPE', '面板不属于当前存档');
          const command = data.method === 'createChatMessages' ? appendPlayerCommand(data.args) : data.args[0];
          const live = await requirePanelGrant(false, 'message-create');
          if (live.auto_send_message !== true) throw failure('CUSTOM_UI_CAPABILITY_DENIED', '当前卡片未获代发消息授权');
          if (data.expectedRevision !== session.readSnapshot().revision)
            throw failure('ST_COMMAND_STALE', '当前存档已变化，请重新打开面板');
          const receipt = await dispatchStCommand(session, command, { expectedRevision: data.expectedRevision });
          return receipt.pipe;
        }
        if (data.method === 'replaceVariables') {
          if (typeof session.writeCardVariables !== 'function') throw failure('ST_AUTHOR_PANEL_API', '当前会话未提供变量写入入口');
          const [variables, options = { type: 'message' }] = data.args;
          if (!options || !(at ? ['chat', 'message'] : ['chat', 'message', 'character']).includes(options.type) ||
            Object.keys(options).some(key => !['type', 'message_id'].includes(key)) ||
            options.type !== 'message' && options.message_id !== undefined)
            throw failure(at ? 'ST_COMMAND_SCOPE' : 'ST_AUTHOR_PANEL_SCOPE', '原面板只可写当前聊天或消息变量');
          let messageIndex = options.message_id === undefined ? index : options.message_id === 'latest' ? snapshot().messages.length - 1 : Number(options.message_id);
          if (messageIndex < 0) messageIndex += snapshot().messages.length;
          if (options.type === 'message' && (!Number.isSafeInteger(messageIndex) || !snapshot().messages[messageIndex]))
            throw failure('ST_AUTHOR_PANEL_MESSAGE', '写入楼层不存在');
          const targetOptions = { type: options.type, ...(options.type === 'message' ? { message_id: messageIndex } : {}) };
          if (localForm && !localComposer && !generationAttempted && openingClick && options.type === 'chat' &&
              attached && iframe.isConnected && iframe.getClientRects().length && doc.visibilityState === 'visible' &&
              currentOpening() && data.expectedRevision === initialRevision) {
            await requirePanelGrant(false, 'local-opening');
            if (!currentOpening()) throw failure('ST_OPENING_STALE', '当前开场已变化。');
            const source = { cardRevision: card.cardRevision, panelIndex, sourceEntryId: originalPanel.sourceEntryId };
            const saved = await session.writeCardVariables(variables, targetOptions, 'replace', undefined, source);
            formStep = { id: data.requestId, receipt: saved.receipt };
            return saved.value;
          }
          if (!at) {
            if (data.expectedRevision !== undefined) {
              if (retired || data.expectedRevision !== session.readPublicSnapshot().revision)
                throw failure('PLAY_ACTION_STALE', '面板读取变量后会话已变化，请刷新后重试');
              return session.writeCardVariables(variables, targetOptions, 'replace', undefined, undefined, data.expectedRevision);
            }
            return session.writeCardVariables(variables, targetOptions, 'replace');
          }
          await requirePanelGrant(false, 'variable-write');
          if (retired || !ownsPanel('variable-write') || data.expectedRevision !== session.readPublicSnapshot().revision)
            throw failure('PLAY_ACTION_STALE', '面板读取变量后会话已变化，请刷新后重试');
          return session.writeCardVariables(variables, targetOptions, 'replace', panelSource);
        }
        if (data.method === 'panelGenerate') {
          if (typeof onPanelGenerate !== 'function') {
            throw failure('ST_PANEL_GENERATE_DENIED', '当前界面未开放卡内受控内容生成桥接。');
          }
          return Promise.resolve(onPanelGenerate({
            messageId,
            panelIndex,
            sourceEntryId: authorPanel.sourceEntryId ?? null,
            rawInput: data.args?.[0],
          })).then(res => openingWriter.received(res));
        }
        if (data.method === 'setChatMessages') {
          if (at) throw failure('ST_AUTHOR_PANEL_API', 'AT 原卡面板不支持改写聊天消息');
          const swipeId = openingSwipeTarget(data.args);
          if (swipeId !== null && typeof session.selectOpening === 'function') {
            if (!openingSwipe || !openingClick || !attached || !iframe.isConnected || !iframe.getClientRects().length ||
                doc.visibilityState !== 'visible' || data.expectedRevision !== initialRevision || !ownsPanel('opening-swipe'))
              throw failure('ST_AUTHOR_PANEL_SCOPE', '请在当前开场面板中点击选择');
            await requirePanelGrant(false, 'opening-swipe');
            return session.selectOpening(originalPanel, panelIndex, swipeId, initialRevision);
          }
          if (step?.receipt && !generationAttempted) {
            const text = localOpeningText(data.args);
            if (!text || String(data.expectedRevision) !== step.receipt.expectedRevision)
              throw failure('ST_OPENING_INPUT', '请核对本次表单的第 0 楼正文。');
            await requirePanelGrant(false, 'local-opening');
            const finish = await session.reviewGeneratedOpening({ ...step.receipt, text }, authorPanel.cardTitle, localForm.signal, data.args);
            if (finish) formStep = { id: data.requestId, finish };
            return;
          }
          if (session.reviewGeneratedOpening && !ownsPanel('stage-frame')) throw failure('ST_AUTHOR_PANEL_SCOPE', '当前面板已变化');
          return openingWriter.write(data.args);
        }
        if (data.method === 'plain-slash-draft' || (data.method === 'triggerSlash' && typeof data.args[0] === 'string' && data.args[0].trim() && !/^\s*\//.test(data.args[0]))) {
          const plainText = String(data.args[0] ?? '').trim();
          if (plainText) await draftActions.request(plainText, 'review');
          throw failure('ST_COMMAND_UNSUPPORTED', '非斜杠纯文本不会自动发送，已提供「放入聊天草稿」确认入口');
        }
        if (data.method === 'triggerSlash') {
          if (mobile && (grants()?.auto_send_message ?? session.compiled?.slashCommands?.allowed) !== true)
            throw failure('CUSTOM_UI_CAPABILITY_DENIED', '原面板命令未获 auto_send_message 授权');
          if (typeof data.args[0] !== 'string' || typeof session.command !== 'function')
            throw failure('ST_AUTHOR_PANEL_API', '当前会话未提供 ST 命令执行入口');
          return dispatchStCommand(session, data.args[0]).then(receipt => receipt.pipe);
        }
        throw failure('ST_AUTHOR_PANEL_API', '原面板 API 未接入');
      }).then(result => {
        if (!retired) {
          if (data.method !== 'setChatMessages' || result?.status !== 'staged') void deliver(statePublication());
          void deliver({ type: 'st.author-panel-result', token, requestId: data.requestId, result,
            ...(formStep && formStep.id === data.requestId && { openingStep: true }) }); }
      }, cause => {
        if (!retired && (step || data.method === 'setChatMessages')) report(cause);
        if (!retired) void deliver({ type: 'st.author-panel-result', token, requestId: data.requestId,
        error: { code: cause.code ?? 'ST_AUTHOR_PANEL_API', message: cause.message } }); });
      return;
    }
    if (data.kind !== 'resource') return;
    void Promise.resolve().then(() => {
      if (data.assetKind && assets) return assets.request(data.url, data.assetKind);
      if (!paths.includes(data.url)) throw failure('ST_PANEL_RESOURCE_UNDECLARED', `资源不属于原卡声明：${data.url}`);
      if (typeof loadDocument !== 'function') throw failure('CUSTOM_UI_CAPABILITY_DENIED', '外置文档未获逐卡网络授权');
      return loadDocument(data.url, paths);
    }).then(text => { if (!retired) void deliver({ type: 'st.author-panel-resource', token, requestId: data.requestId, text }); },
      cause => { if (!retired) void deliver({ type: 'st.author-panel-resource', token, requestId: data.requestId, error: { code: cause.code ?? 'ST_PANEL_RESOURCE', message: cause.message } }); });
  };
  const stripGametxtShell = html => String(html || '')
    .replace(/<ui_template_updates\b[^>]*>[\s\S]*?<\/ui_template_updates>/gi, '')
    .replace(/&lt;ui_template_updates\b[^&]*?&gt;[\s\S]*?&lt;\/ui_template_updates&gt;/gi, '')
    .replace(/<\/?gametxt\b[^>]*>/gi, '')
    .replace(/&lt;\/?gametxt\b[^&]*?&gt;/gi, '');
  const hydrateHiddenRawStory = parsed => {
    const rawAreas = [...parsed.querySelectorAll('textarea.edrd-raw, textarea[hidden]')];
    if (!rawAreas.length) return;
    const bodyTarget = parsed.querySelector('[data-role="body"], .edrd-sheet');
    if (!bodyTarget || bodyTarget.textContent.trim()) return;
    const rawText = rawAreas.map(node => node.value || node.textContent || '').join('\n').trim();
    if (!rawText) return;
    const storyMatch = /<story\b[^>]*>([\s\S]*?)<\/story>/i.exec(rawText);
    const cleaned = (storyMatch ? storyMatch[1] : rawText)
      .replace(/<(?:UpdateVariable|Analysis|JSONPatch)\b[^>]*>[\s\S]*?<\/(?:UpdateVariable|Analysis|JSONPatch)>/gi, '')
      .replace(/<StatusPlaceHolderImpl\s*\/?>/gi, '')
      .replace(/<spk=[^>]+>/gi, '')
      .replace(/<\/?(?:story|gametxt|think|thinking)\b[^>]*>/gi, '')
      .trim();
    if (!cleaned) return;
    const paragraphs = cleaned.split(/\n{2,}/).map(chunk => chunk.trim()).filter(Boolean);
    for (const para of paragraphs) {
      const p = parsed.createElement('p');
      p.textContent = para;
      bodyTarget.append(p);
    }
    rawAreas.forEach(node => node.remove());
  };
  let staticDraftOptions = [];
  const staticDisplay = () => {
    const parsed = new win.DOMParser().parseFromString(stripGametxtShell(authorPanel.html.replace(/^\s*```(?:html)?[ \t]*\r?\n|\r?\n```[ \t]*$/gi, '')), 'text/html');
    parsed.querySelectorAll('script,meta[http-equiv],base,iframe,object,embed,link').forEach(node => node.remove());
    hydrateHiddenRawStory(parsed);
    const safe = sanitizeDisplayHtml(parsed.documentElement.outerHTML);
    let template;
    try {
      template = compileDisplayTemplate({ html: safe.html, css: safe.css, initialState: snapshot().state });
    } catch (error) {
      if (error?.code === 'DISPLAY_BINDING' || error?.code === 'DISPLAY_TEMPLATE_UNSAFE') {
        template = { html: safe.html, css: safe.css, bindings: [] };
      } else {
        throw error;
      }
    }
    const finalHtml = stripGametxtShell(template.html);
    staticDraftOptions = staticDisplayDraftOptions(doc, finalHtml);
    const visibleProbe = new win.DOMParser().parseFromString(finalHtml, 'text/html');
    const hasVisibleContent = Boolean(visibleProbe.body?.textContent?.trim() || visibleProbe.body?.querySelector('img,svg,canvas,video,audio,table,button,input,select,textarea,hr'));
    if (!hasVisibleContent) {
      iframe.style.height = '0px';
      iframe.style.display = 'none';
    } else {
      iframe.style.display = native ? 'flex' : 'block';
    }
    iframe.srcdoc = buildStaticDisplayDocument({ document: doc, html: finalHtml, css: template.css, nonce: token, token, isDocument: true, themeMode, authorSource: authorPanel.html });
  };
  if ((native || mobile) && !bound && messageId === 'opening' && session.displayMessage && authorPanel.html.includes('DecompressionStream')) {
    const first = (await session.displayMessage(issuedMessage))?.authorPanel;
    const issued = panelIndex ? first?.additionalPanels?.[panelIndex - 1] : first;
    if (issued?.sourceEntryId === authorPanel.sourceEntryId && issued.html === authorPanel.html) {
      const data = packedDocumentBytes(doc, issued.html);
      if (data) {
        let html;
        try { html = await unpackDocument(data); }
        catch (cause) {
          report(cause); wrapper.append(notice); target.append(wrapper);
          return { element: wrapper, audit: [], readResult: () => structuredClone(lastResult), unmount: () => wrapper.remove() };
        }
        if (session.compiled?.authorScripts?.enabled !== true || grants()?.card_iframe === false ||
            JSON.stringify(session.scope ?? {}) !== scopeKey || !cardKeys.every(key => session.cardIdentity?.[key] === card[key]))
          throw failure('ST_AUTHOR_PANEL_SCOPE', '压缩面板所属会话或授权已变化');
        authorPanel = { ...authorPanel, html };
        // No live child WindowProxy can be shared across opaque origins. Only
        // offer draft handoff for a packed client missing its own subdocument.
        const page = doc.createElement('template'); page.innerHTML = html;
        localComposer = Boolean(page.content.querySelector('iframe[id]:not([src]):not([srcdoc])') &&
          page.content.querySelector('form:not([action]) textarea'));
        if (localComposer) onDiagnostic({ severity: 'info', code: 'ST_PANEL_LOCAL_COMPOSER', title: authorPanel.cardTitle,
          messageId, sourceEntryId: authorPanel.sourceEntryId, summary: '卡内子页面需要同源访问',
          items: ['发送可将文字带到聊天草稿，卡内独立存档与模型调用未接入。'] });
      }
    }
  }
  if ((mobile || native) && authorPanel.resources?.length && loadPanelResource && readGrants && ownsPanel('resource')) {
    // A mixed panel may load its picture without loading code from the same site.
    const canUseResourceProxy = ({ grants, cardCapabilities }) => cardCapabilities
      ? grants?.card_iframe === true
      : grants?.card_iframe !== false && (grants?.network_fetch === true || grants?.remote_script === true ||
        grants?.static_media === true || highCompat);
    const check = async (kind, url) => {
      const access = await readPanelAccess('resource');
      if (retired || !canUseResourceProxy(access) || session.compiled?.authorScripts?.enabled !== true ||
          kind && access.cardCapabilities && !canLoadCardResource(access, kind, url))
        throw failure('CUSTOM_UI_CAPABILITY_DENIED', '卡内资源授权已失效');
      if (kind === 'script' || kind === 'remote-document') passiveAssets = false;
    };
    if (canUseResourceProxy(await readPanelAccess('resource'))) {
      // Asset preparation reserializes even a page whose pictures all failed.
      // Keep its signed origin for click gestures, never for source offsets.
      passiveAssets = authorPanel === originalPanel && authorPanel.resources.every(({ kind }) => kind === 'image' || kind === 'css');
      assets = panelResourceChannel({ session, win, panel: authorPanel, binding: { card, scope, messageId, panelIndex, sourceEntryId: authorPanel.sourceEntryId },
        loadPanelResource, check, onDiagnostic, compatible: highCompat });
      try {
        authorPanel = { ...authorPanel, html: await preparePanelAssets(doc, authorPanel.html, assets.request) };
        if (remoteDoc && remoteTrusted) {
          const fetchedDoc = await assets.preloadDocument(remoteDoc.url);
          if (fetchedDoc?.trim()) {
            authorPanel = { ...authorPanel, html: await preparePanelAssets(doc, fetchedDoc, assets.request, remoteDoc.url) };
          }
        }
        await check();
      } catch (error) { assets.close(); throw error; }
    }
  }
  let stageLease = null;
  let effectiveHighCompat = highCompat;
  if (mobile && hasStage) {
    if (!ownsPanel('stage-frame')) throw failure('ST_AUTHOR_PANEL_SCOPE', '当前楼层未签发此面板');
    try {
      stageLease = await stStage.prepareFrame({
        ...binding,
        messageId,
        panelIndex,
        sourceEntryId: authorPanel.sourceEntryId ?? null
      });
      if (grouped) {
        effectiveHighCompat = compatibleChildFrame(stageLease, 'group');
        if (effectiveHighCompat && !highCompat) throw failure('ST_STAGE_APP_STALE', '面板模式已变化，请重新打开当前存档');
        await requirePanelGrant(true);
      } else if (stageLease && typeof stageLease.mode === 'string') {
        effectiveHighCompat = stageLease.mode === 'compatible';
      }
    } catch (cause) {
      if (grouped) { assets?.close(); throw cause; }
      stageLease = null;
    }
  }
  // The ST wire projection already carries the issued card_iframe result in
  // cardUi. A live grant, including a denial, takes precedence over it.
  const localViewport = !at && scope.runtimeId === 'sillytavern' && scriptEnabled === true &&
    ((initialGrant ?? appendGrant ?? grants())?.card_iframe ?? session.compiled?.cardUi?.iframe) === true &&
    ownsPanel('stage-frame');
  const localForms = grouped ? effectiveHighCompat : /<form\b/i.test(authorPanel.html);
  const localScripts = planned?.length && !remotePage && !localComposer ? planned : [];
  const openingSwipe = openingDraft && !remotePage && !localComposer && ownsPanel('opening-swipe') &&
    (await requirePanelGrant(true, 'opening-swipe')).card_iframe === true ? session.openingSwipe : undefined;
  if (localScripts.length) await requirePanelGrant(true, 'literal-document');
  let fixedDraft, fixedHistory, historyBinding;
  const localPanel = (native || mobile) && !at && !bound && !remotePage && !localComposer && readGrants;
  const bookReader = localPanel && localForm && initialRevision > 0 && localDraftSource() && effectiveHighCompat &&
    session.bindPanelBook && permitsLocalPage(await readPanelAccess('local-opening'))
    ? session.bindPanelBook(originalPanel, panelIndex, { container: wrapper, attached: currentTurn,
      verify: () => requirePanelGrant(false, 'local-opening', true) }) : undefined;
  async function receiveBookPatch(data) {
    const reply = { type: 'st.author-panel-result', token, requestId: data.requestId };
    let revision;
    try {
      if (!bookReader) throw failure('ST_API_SCOPE', '当前面板不能修改本档笔记。');
      revision = await bookReader.request(data.args, data.expectedRevision);
    } catch (cause) {
      if (retired) return;
      if (cause.unknown || cause.code === 'ST_COMMIT_UNCONFIRMED') report(cause);
      void deliver({ ...reply, error: { code: cause.code ?? 'ST_AUTHOR_PANEL_API', message: cause.message } });
      return;
    }
    if (retired) return;
    void deliver(reply);
    const isCurrent = () => !retired && wrapper.isConnected && iframe.isConnected && ownsPanel('local-opening') &&
      String(session.readPublicSnapshot().revision) === revision;
    if (revision && isCurrent()) {
      try { options.onPanelBookSaved?.({ container: wrapper, revision, isCurrent }); }
      catch (cause) { onDiagnostic(cause); }
    }
  }
  const interaction = Boolean(localPanel && scope.runtimeId === 'sillytavern' && issuedMessage?.role === 'assistant' &&
    !issuedMessage.is_hidden && !authorPanel.stageAppId && !authorPanel.stateTemplate && localDraftSource() && ownsPanel('panel-send'));
  if (localPanel && originalPanel === authorPanel) {
    const draft = authorPanel.fixedDraft && ownsPanel('fixed-draft');
    const history = effectiveHighCompat && authorPanel.fixedHistory && ownsPanel('fixed-history');
    if ((draft || history) && permitsLocalPage(await readPanelAccess(draft ? 'fixed-draft' : 'fixed-history'))) {
      if (draft && ownsPanel('fixed-draft')) fixedDraft = structuredClone(authorPanel.fixedDraft);
      if (history && ownsPanel('fixed-history') && session.readPublicSnapshot().revision === initialRevision) {
        historyBinding = session.bindHistory(messageId, originalPanel, panelIndex);
        if (historyBinding) fixedHistory = structuredClone(authorPanel.fixedHistory);
      }
    }
  }
  const hasReader = () => !retired && attached && wrapper.isConnected && iframe.isConnected &&
    !historyBinding.signal.aborted && session.readPublicSnapshot().revision === initialRevision && ownsPanel('fixed-history');
  const endHistory = () => {
    if (!retired && lease) void deliver({ type: 'st.author-panel-result', token, historyRequest: 'end' });
  };
  async function publishHistory(id) {
    if (!hasReader() || !Number.isSafeInteger(id) || id < 1 || doc.visibilityState !== 'visible') return;
    const access = await readPanelAccess('fixed-history');
    if (!hasReader()) return;
    if (!permitsLocalPage(access)) {
      endHistory();
      throw failure('CUSTOM_UI_CAPABILITY_DENIED', '本页面板授权已变化');
    }
    const result = historyBinding.read();
    if (result) await deliver({ type: 'st.author-panel-result', token, historyRequest: id, result });
  }
  const onFixedDraft = (fixedDraft || fixedHistory || interaction) && (item => {
    if (interaction && (item?.kind === 'interaction' || item?.kind === 'cancel')) {
      if (attached && !retired && doc.visibilityState === 'visible' && iframe.getClientRects().length && ownsPanel('panel-send'))
        void draftActions.request(item.text, item.kind);
      return;
    }
    if (item?.kind === 'history' && fixedHistory) {
      void publishHistory(item.id).catch(cause => { if (hasReader()) report(cause); });
      return;
    }
    if (!fixedDraft) return;
    const text = item?.kind === 'choice' && Number.isSafeInteger(item.index) ? fixedDraft.actions?.items[item.index]?.text
      : item?.kind === 'result' && fixedDraft.child ? item.text : undefined;
    if (typeof text === 'string' && text.trim() && currentFixed())
      void offerPanelLine(text).catch(cause => { if (currentFixed()) report(cause); });
  });
  if (native) {
    lease = await native.create({ enabled: true, token, localForms,
      html: buildStAuthorPanelDocument({ document: doc, authorPanel, snapshot: current, token, messageId: index, libraries, ejsEnabled, canAppend,
        openingLiteral, openingDraft, openingSwipe, fixedDraft, fixedHistory, interaction, panelBook: Boolean(bookReader), localViewport, localScripts,
        worldbook: worldbook(), themeMode, localComposer, highCompat: effectiveHighCompat, assets: Boolean(assets) }) });
    if (bound || localScripts.length) {
      try { await requirePanelGrant(true, bound ? undefined : 'literal-document'); }
      catch (error) { await native.release(lease.leaseId); throw error; }
    }
    releaseListener = native.subscribe(packet => {
      if (packet.leaseId !== lease.leaseId) return;
      if (packet.data?.kind === 'fixed-draft' && packet.data.token === token) onFixedDraft?.(packet.data.item);
      else receive(packet.data, packet.data?.openingClick === true);
    });
    iframe.setAttribute('partition', lease.partition); iframe.setAttribute('src', lease.src);
  } else if (mobile) {
    if (scopeKey !== JSON.stringify(session.scope ?? {}) || !cardKeys.every(key => session.cardIdentity?.[key] === card[key]))
      throw failure('ST_AUTHOR_PANEL_SCOPE', '加载期间已切换卡片或存档');
    database = panelDatabase(session, win, messageId, panelIndex, authorPanel.sourceEntryId);
    if (ownsPanel('opening-program')) openingAsset = openingAssetLease(session, win, 'opening', async () => {
      if (retired || !wrapper.isConnected || !ownsPanel('opening-program')) return false;
      const live = readGrants ? await panelGrant('opening-program') : grants();
      return !retired && wrapper.isConnected && live?.card_iframe === true && ownsPanel('opening-program');
    }, undefined, report);
    const stageMount = stageLease
      ? (el, docHtml) => win.RPH02StageFrames.mount(el, stageLease, docHtml,
        !at && scope.runtimeId === 'sillytavern'
          ? applicationTextMount(el, stageLease, { messageId, panelIndex, sourceEntryId: authorPanel.sourceEntryId ?? null }, onPanelGenerate)
          : undefined)
      : null;
    lease = createMobileIframeAuthorLease({ iframe, token, localForms, stageMount, openingPicker: openingDraft, onFixedDraft,
      html: buildStAuthorPanelDocument({ document: doc, authorPanel, snapshot: current, token, messageId: index, libraries, ejsEnabled, canAppend,
        openingLiteral, openingDraft, openingSwipe, fixedDraft, fixedHistory, interaction, panelBook: Boolean(bookReader), localViewport, localScripts, publishOpening: Boolean(openingAsset),
        worldbook: worldbook(), themeMode, localComposer, mobile: true, highCompat: effectiveHighCompat, databaseSeed: database.seed, assets: Boolean(assets), storageEntries: storage.read(storageScope) }), onMessage: receive, onDiagnostic: report });
    viewportShell = attachMobilePanelViewportShell({ iframe, wrapper, groupLease: grouped && effectiveHighCompat && lease });
  } else {
    staticDisplay();
    const onStaticMessage = event => {
      if (receiveStaticDisplayDraft(event, { iframe, token, options: staticDraftOptions, onFill: text => fillStaticDisplayDraft(doc, text) })) return;
      if (event.source === iframe.contentWindow && event.data?.type === 'message-display.resize' && event.data.token === token)
        sizing.measure(iframe, event.data.height);
    };
    win.addEventListener('message', onStaticMessage); releaseListener = () => win.removeEventListener('message', onStaticMessage);
    if (grouped || /<script\b|\bon\w+\s*=/i.test(authorPanel.html)) report(failure('ST_AUTHOR_PANEL_AUTHORIZATION_REQUIRED', '卡内脚本未授权；当前仅显示静态面板'));
  }
  if (!mobile) wrapper.append(iframe);
  if (helper && (native || mobile)) collapseSurface(true);
  wrapper.append(notice); target.append(wrapper);
  if (mobile && typeof lease?.startStageMount === 'function') {
    if (stageLease?.frameStorage) iframe.addEventListener('st.stage/diagnostic', event => {
      if (!retired && event.detail?.resource === 'storage')
        report(failure(event.detail.code, '面板进度未确认，请重新打开存档核对。'));
    });
    try {
      await lease.startStageMount();
    } catch (err) {
      if (!retired) report(Object.assign(new Error(err?.message || '独立沙盒帧加载失败'), { code: err?.code || 'ST_STAGE_APP_STALE' }));
    }
  }
  const themes = watchPanelTheme(iframe, native || mobile ? packet => deliver({ ...packet, token }) : undefined);
  historyBinding?.signal.addEventListener('abort', endHistory, { once: true });
  const unsubscribe = session.subscribeState((state, received, notification = null) => {
    if (!received && isTrustedWriteNotification(notification)) {
      pendingWriteNotification = notification;
    } else {
      pendingWriteNotification = null;
    }
    draftActions.sync();
    if (reviewControl && !currentOpening() && !currentFixed()) clearReview();
    if (bound && (mobile || native)) return publishPanel(state?.revision, received, notification);
    if (!retired) { if (mobile || native && attached) void deliver(statePublication(received, notification)); else if (!native) staticDisplay(); }
  });
  return Object.freeze({ element: wrapper, iframe, hasStageLease: Boolean(mobile && stageLease), audit: [{ type: native ? 'source-script.native-runtime' : mobile ? 'source-script.mobile-sandbox' : 'source-script.static-display' }], readResult: () => structuredClone(lastResult),
    ...(checkAppend && { readAppendApproval }),
    async unmount() {
      if (retired) return;
      historyBinding?.signal.removeEventListener('abort', endHistory);
      retired = true; clearReview(); draftActions.close(); assets?.close(); themes.close(); loading.finish(); openingReview?.abort(); openingWriter.close(); unsubscribe(); releaseListener();
      bookReader?.close(); localForm?.abort(); finishForm();
      win.removeEventListener('resize', applyPanelSize);
      if (optionalResources.size) { optionalResources.clear(); publishOptionalResources(); }
      if (mobile) { openingAsset?.close(); lease.release(); viewportShell.release(); }
      wrapper.remove();
      if (native && lease) await native.release(lease.leaseId);
    } });
}

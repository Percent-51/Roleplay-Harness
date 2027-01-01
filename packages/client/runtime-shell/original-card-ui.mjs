import { previewInventoryTransaction } from '../../compatibility/inventory-transaction.mjs';
import { reviewInventory } from './opening-preview.mjs';
import { installAuthorNotices, publishAuthorNotice } from './author-notice.mjs';
import { createStateSubscription, createControlledActionBridge } from './custom-ui/index.mjs';
import { visualUiScopeKey } from './cooperative-visual-ui.mjs';
import { literalOpeningRule } from './at-display-window.mjs';
import { buildStageBinding, compatibleChildFrame } from './st-stage-app-host.mjs';
import { checkTemplateProtocol, panelHelper, panelSnapshot, panelText } from './at-template-projection.mjs';
import { fields, privateKey, safeBoundBookEntries, safeJson, uiError } from './custom-ui/protocol.mjs';
import { panelSizeRuntime } from './st-card-panel-resources.mjs';
import { canLoadCardResource } from './card-capabilities-v11.mjs';
import { panelResourceChannel } from './st-panel-assets.mjs';
import { installDynamicMedia, installFooterRequests } from './st-panel-dynamic-media.mjs';
import { readAuthorPath, renderAuthorStateTemplate } from '../../compatibility/st-compat/author-state-map.mjs';
import { footerActionDraft } from '../../compatibility/st-compat/bridge/footer-action-draft.mjs';
import { literalPanelSend } from '../../compatibility/st-compat/panel-slash-commands.mjs';
import { htmlAuthorPanelFences } from '../../compatibility/html-author-panels.mjs';
import { parse } from '../../compatibility/st-compat/vendor/acorn.mjs';
import { hiddenPanelRecords, readHiddenPanelRecords, sanitizeDisplayHtml } from '../../compatibility/play-display-regex.mjs';
import { buildStaticDisplayDocument, iframeBaseThemeCss, iframeThemeHotUpdateRuntime, resolveAuthorColorScheme, stabilizeIframeViewportUnits, watchPanelTheme } from './custom-ui/sandboxed-surface.mjs';
import { createMobileIframeAuthorLease, createScopedMobileFrameStorageStore, mobileFrameStorageBootstrap, attachMobilePanelViewportShell, installPanelTextCopy, prepareAuthorGroupFrame } from './mobile-iframe-author-bridge.mjs';
import { installPanelBlobUrls, installPanelMemory, panelDatabase, openingAssetLease } from './st-panel-memory.mjs';
import { watchPanelDraft, panelDraftOffer, panelSelection, fillStaticDisplayDraft, prepareStaticDisplayImages, receiveStaticDisplayDraft, staticDisplayDraftOptions, panelFeedback, publishPanelDiagnostic, classifyPlayerNameStaleError, panelLoading, panelSizing } from './static-display-host.mjs';
import { prepareFixedPanelDraft } from './st-fixed-panel-draft.mjs';
import { installHelperReadApi } from './helper-read-api.mjs';
import { installHelperHostContext } from './helper-host-context.mjs';
import { installAuthorFacade } from '../../compatibility/st-compat/bridge/author-facade.mjs';
import { installOriginalIndirectControls } from '../../compatibility/st-compat/bridge/indirect-controls.mjs';
import { resolveBoundRowDraft, createBoundRowDraftHandler, collectBoundRowAppends, resolveBoundRowAppend, createBoundRowAppendHandler } from '../../compatibility/st-compat/bridge/bound-row-draft.mjs';
import { collectPrefixedRowDrafts, resolvePrefixedRowDraft, createPrefixedRowDraftHandler } from '../../compatibility/st-compat/bridge/prefixed-row-draft.mjs';
import { collectScalarRowDrafts, resolveScalarRowDraft, createScalarRowDraftHandler } from '../../compatibility/st-compat/bridge/scalar-row-draft.mjs';
import { prepareLiteralInitializer } from '../../compatibility/st-compat/bridge/literal-initializer.mjs';
import { installAuthorDomProxy } from '../../compatibility/st-compat/bridge/author-dom-proxy.mjs';
import { projectAuthorTemplateState } from '../../compatibility/st-compat/bridge/author-template-state.mjs';
import { authorGroupBootstrap } from '../../compatibility/st-compat/bridge/author-group-frames.mjs';
import { projectHelperWorldbook, installBoundWorldbookReadApi } from '../../compatibility/st-compat/bridge/helper-read-contract.mjs';
import { staticDisplayControlAction, resolveStaticDisplayPlan } from '../../compatibility/static-display-actions.mjs';

const encoded = value => value === undefined ? 'undefined' : JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
const mobileStorage = new WeakMap();
// Mounted documents have an authorized read channel. Standalone documents still need the book inline.
export function authorHelperProjection(value, inlineBook = false) {
  const context = value?.context;
  if (!context?.worldbook) return value;
  const book = inlineBook ? projectHelperWorldbook(context.worldbook, context.characterName)
    : { name: context.worldbook.name ?? context.characterName };
  const worldbook = safeJson({ name: book.name });
  if (inlineBook) worldbook.entries = safeBoundBookEntries(book.entries);
  return { ...value, context: { ...context, worldbook } };
}
const localResourceUrl = (value, doc) => {
  const url = String(value ?? '').trim();
  if (!url || url.startsWith('#') || /^(?!https?:)[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  if (!URL.canParse(url, doc.baseURI)) return null;
  const resolved = new URL(url, doc.baseURI), base = new URL(doc.baseURI);
  return /^https?:$/.test(resolved.protocol) && resolved.origin === base.origin ? resolved.href : null;
};
const localResourceDirective = node => {
  const kind = node.localName === 'link' ? node.rel.toLowerCase() : node.localName;
  if (kind === 'stylesheet') return 'style-src';
  if (kind === 'script') return 'script-src';
  if (kind === 'img') return 'img-src';
  if (kind === 'audio' || kind === 'video' || kind === 'source' || kind === 'track') return 'media-src';
  if (kind === 'iframe') return 'frame-src';
  return 'connect-src';
};

function originalUiLocalResources(parsed, doc) {
  const resources = [];
  for (const node of parsed.querySelectorAll('script[src],link[href],img[src],audio[src],video[src],source[src],track[src],iframe[src]')) {
    const url = localResourceUrl(node.getAttribute(node.localName === 'link' ? 'href' : 'src'), doc);
    if (url) resources.push({ url, directive: localResourceDirective(node) });
  }
  return resources;
}

export const ORIGINAL_UI_ACTION = Object.freeze({ id: 'original-ui:command', label: '原面板行动', inputSchema: {
  type: 'object', properties: { templateId: { type: 'string' }, command: { type: 'string' } }, required: ['templateId', 'command'], additionalProperties: false,
} });

/** Inspect literal requests in issued author scripts, never strings from model messages. */
export function originalUiNetworkResources(value, doc) {
  return inspectOriginalUi(value, doc).resources;
}

// The same lookup runs in the host and in the isolated frame. A root is a
// template-local view, never a second variable store or part of the Helper API.
function templateValues(values, rootFields) {
  if (!rootFields || Object.hasOwn(values, 'root')) return values;
  const keys = rootFields.filter(key => Object.hasOwn(values, key));
  return keys.length ? { ...values, root: Object.fromEntries(keys.map(key => [key, values[key]])) } : values;
}

const reservedRoots = new Set(['root', 'this', 'user', 'char', 'persona', 'progress', 'workspaceId', 'runtimeId',
  'workId', 'sessionId', 'branchId', 'cardRevision']);
function validateRootFields(row, template) {
  const keys = row.rootFields;
  if (keys === undefined) return;
  if (!template || row.placement === 'message' || !Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length ||
      keys.some(key => typeof key !== 'string' || !key.trim() || reservedRoots.has(key) || privateKey(key)))
    throw uiError('ORIGINAL_UI_DECLARATION', '原面板的变量来源无效');
}

// Values in a repeated block can be captured by author event listeners at load time.
// Visible scalars stay live in place. A script may copy hidden data only at boot.
export function templateBindings(rootFields, { trackLeafValues = false } = {}) {
  const lists = new Map(), fields = new Map(), leafValues = new Map(), conditions = new Map();
  const bootValues = new Map();
  let characterKeys = [];
  const reader = snapshot => {
    const values = { user: '你', char: '角色', ...templateValues(snapshot.values, rootFields) };
    return path => Object.hasOwn(values, path) ? values[path] : readAuthorPath(values, path.split('.'));
  };
  const bootChanged = (read, paths) => {
    for (const path of paths) if (JSON.stringify(read(path)) !== bootValues.get(path)) return true;
    return false;
  };
  return {
    reset() { lists.clear(); fields.clear(); leafValues.clear(); conditions.clear(); bootValues.clear(); characterKeys = []; },
    collection(path, items) { lists.set(path, JSON.stringify(items)); },
    condition(path, value) {
      if (trackLeafValues) conditions.set(path, Boolean(value));
    },
    leaf(path, present, value) {
      fields.set(path, present);
      if (trackLeafValues && arguments.length >= 3) leafValues.set(path, JSON.stringify(value));
    },
    captureLeaves(snapshot) {
      if (!trackLeafValues) return;
      const read = reader(snapshot);
      for (const [path, present] of fields) {
        if (present) leafValues.set(path, JSON.stringify(read(path)));
      }
    },
    get missing() { return [...fields].filter(([, present]) => !present).map(([path]) => path); },
    captureCharacter(keys, snapshot) {
      characterKeys = keys;
      for (const key of keys) bootValues.set(key, JSON.stringify(snapshot.values[key]));
    },
    needsRefresh(snapshot, includeHidden) {
      return bootChanged(reader(snapshot), includeHidden ? bootValues.keys() : characterKeys);
    },
    captureHidden(paths, snapshot, hiddenText = []) {
      const values = templateValues(snapshot.values, rootFields);
      const serialized = new Set(hiddenText);
      for (const path of paths) {
        if (!fields.get(path)) continue;
        const value = Object.hasOwn(values, path) ? values[path] : readAuthorPath(values, path.split('.'));
        // Only a declared root can be an entire JSON document in a data-*
        // binding. Other object-valued attributes continue updating in place.
        if (value !== undefined && (value === null || typeof value !== 'object' || serialized.has(path) || rootFields && path === 'root'))
          bootValues.set(path, JSON.stringify(value));
      }
    },
    changed(snapshot, submitted) {
      if (submitted && bootValues.size) return false;
      const read = reader(snapshot);
      if (bootChanged(read, bootValues.keys())) return true;
      for (const [path, serialized] of lists) if (JSON.stringify(read(path)) !== serialized) return true;
      if (trackLeafValues) {
        for (const [path, flag] of conditions) if (Boolean(read(path)) !== flag) return true;
        for (const [path, serialized] of leafValues) if (JSON.stringify(read(path)) !== serialized) return true;
      }
      for (const [path, present] of fields) if ((read(path) !== undefined) !== present) return true;
      return false;
    },
  };
}

const remoteUrl = (url, doc) => /^(?:https?:)?\/\//i.test(url) && !localResourceUrl(url, doc);

function omitRemoteTags(parsed, doc) {
  for (const node of parsed.querySelectorAll('script[src],link[href],img[src],iframe[src],audio[src],video[src],video[poster],source[src],track[src],img[srcset],source[srcset]')) {
    for (const name of ['src', 'href', 'poster', 'srcset']) {
      const url = node.getAttribute(name)?.trim();
      if (!url) continue;
      if (name === 'srcset') {
        if (/(?:^|,\s*)(?:https?:)?\/\//i.test(url)) node.removeAttribute(name);
        continue;
      }
      if (!remoteUrl(url, doc)) continue;
      if (node.localName === 'script' || node.localName === 'link') node.remove();
      else node.removeAttribute(name);
    }
  }
  for (const node of parsed.querySelectorAll('style,[style]')) {
    if (node.localName === 'style') node.textContent = localCss(node.textContent, doc);
    if (node.hasAttribute('style')) node.setAttribute('style', localCss(node.getAttribute('style'), doc));
  }
}

/** CSS imports are stylesheets; url() references are binary assets, not JS modules. */
const cssReference = /\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*(["']?)(.*?)\1\s*\)|(["'])(.*?)\3)[^;{}]*;?|url\(\s*(?:(["'])(.*?)\5|([^)]*))\s*\)/gi;
// The parser may start a fetch before the frame bridge runs. Keep bindings
// on their original elements, but out of URL attributes and CSS url() tokens.
// The marker is local to this document and is removed before author scripts.
function deferResourceBindings(parsed, crypto) {
  let marker;
  const mark = () => marker ??= 'data-rph-bound-' + crypto.randomUUID() + '_';
  for (const node of parsed.querySelectorAll('img,source,audio,video,track,[style]')) {
    if (node.closest('[data-original-chat]')) continue;
    if (['img', 'source', 'audio', 'video', 'track'].includes(node.localName)) {
      for (const name of ['src', 'srcset', 'poster']) {
        const value = node.getAttribute(name);
        if (!value?.includes('{{')) continue;
        node.setAttribute(mark() + name, value);
        node.removeAttribute(name);
      }
    }
    const style = node.getAttribute('style');
    if (!style?.includes('{{')) continue;
    // Leave other properties and static URLs visible to the resource loader.
    const inert = style.replace(cssReference, token => /^url\(/i.test(token) && token.includes('{{')
      ? token.replace('(', mark() + '(') : token);
    if (inert !== style) node.setAttribute('style', inert);
  }
  return marker;
}

function localCss(css, doc) {
  return css.replace(cssReference, (whole, _q1, src, _q2, imported, _q3, quoted, plain) => {
    const url = (src ?? imported ?? quoted ?? plain)?.trim();
    if (!url || !remoteUrl(url, doc)) return whole;
    return /^@import/i.test(whole) ? '' : 'none';
  });
}

// Load fixed media separately from the document. A slow or missing icon must
// not hold up the first click. Never use a URL expanded from game state.
function deferFooterMedia(parsed, doc, media) {
  function mark(url) {
    if (!media.declared.has(url) || !URL.canParse(url)) return;
    const href = new URL(url).href;
    if (!media.slots.has(href)) media.slots.set(href, 'rph-' + doc.defaultView.crypto.randomUUID());
    return media.slots.get(href);
  }
  const deferCss = css => css.replace(cssReference, (whole, _q1, _src, _q2, _import, _q3, quoted, plain) => {
    const url = (quoted ?? plain)?.trim();
    if (!url || url.includes('{{') || !remoteUrl(url, doc)) return whole;
    const slot = mark(url);
    if (!slot) return 'none';
    media.styles.add(slot);
    return `var(--${slot},none)`;
  });
  for (const node of parsed.querySelectorAll('img[src],audio[src],video[src],video[poster],source[src],style,[style]')) {
    if (node.localName === 'style') node.textContent = deferCss(node.textContent);
    if (node.hasAttribute('style')) node.setAttribute('style', deferCss(node.getAttribute('style')));
    if (!['img', 'audio', 'video', 'source'].includes(node.localName)) continue;
    for (const name of node.localName === 'video' ? ['src', 'poster'] : ['src']) {
      const url = node.getAttribute(name)?.trim();
      if (!url || url.includes('{{') || !remoteUrl(url, doc)) continue;
      const slot = mark(url);
      if (slot) node.setAttribute('data-' + slot + '-' + name, '');
      node.removeAttribute(name);
    }
  }
}

// This receiver has no request port. The parent pushes the already checked
// bytes for this document only, without remounting or undoing author edits.
function receiveFooterMedia(token) {
  const host = parent;
  window.addEventListener('message', ({ source, data }) => {
    if (source !== host || data?.token !== token || data.type !== 'st.author-panel-resource' ||
        !/^rph-[\da-f-]{36}$/.test(data.footerSlot)) return;
    for (const attr of ['src', 'poster']) {
      const marker = 'data-' + data.footerSlot + '-' + attr;
      for (const node of document.querySelectorAll('[' + marker + ']')) {
        node.removeAttribute(marker);
        if (node.hasAttribute(attr) || node.hasAttribute('integrity')) continue;
        if (attr === 'poster' ? node.localName !== 'video' : !['img', 'audio', 'video', 'source'].includes(node.localName)) continue;
        node.setAttribute(attr, data.text);
        if (node.localName === 'source' && node.parentElement instanceof HTMLMediaElement && !node.parentElement.currentSrc)
          node.parentElement.load();
      }
    }
    if (data.css) document.documentElement.style.setProperty('--' + data.footerSlot, 'url("' + data.text + '")');
  });
}

export function originalUiCssResources(css) {
  const resources = [];
  for (const match of String(css ?? '').matchAll(cssReference)) {
    if (match[0].startsWith('/*')) continue;
    const imported = /^@import/i.test(match[0]);
    const url = (imported ? match[2] ?? match[4] : match[6] ?? match[7])?.trim();
    if (url) resources.push({ url, kind: imported ? 'css' : 'binary', directive: imported ? 'style-src' : 'img-src' });
  }
  return resources;
}

function inspectOriginalUi(value, doc, local = false) {
  const resources = [];
  let readsVariableState = false;
  for (const row of value?.templates ?? []) {
    const parsed = new doc.defaultView.DOMParser().parseFromString(row.html, 'text/html');
    for (const node of parsed.querySelectorAll('script[src],iframe[src]:not([srcdoc]),link[href],img[src],audio[src],video[src],video[poster],source[src],track[src]')) {
      const attributes = node.localName === 'link' ? ['href'] : node.localName === 'video' ? ['src', 'poster'] : ['src'];
      for (const attribute of attributes) {
        const url = node.getAttribute(attribute);
        if (/^(?:https?:\/\/|\/\/)/i.test(url) && !localResourceUrl(url, doc) && !local) {
          const kind = node.localName === 'iframe' ? 'html' : node.localName === 'link' ? 'css'
            : ['img', 'audio', 'video', 'source', 'track'].includes(node.localName) ? 'binary'
            : node.type === 'module' ? 'module' : 'script';
          resources.push({ templateId: row.id, url, kind, directive: attribute === 'poster' ? 'img-src' : localResourceDirective(node) });
        }
      }
    }
    const cssSources = [row.css, ...[...parsed.querySelectorAll('style,[style]')].map(node =>
      node.localName === 'style' ? node.textContent : node.getAttribute('style'))];
    for (const source of cssSources) for (const resource of originalUiCssResources(source)) {
      const { url } = resource;
      if (local && url.includes('{{')) continue;
      if (local ? localResourceUrl(url, doc) : /^(?:https?:\/\/|\/\/)/i.test(url) && !localResourceUrl(url, doc))
        resources.push({ templateId: row.id, ...resource });
    }
    const sources = [row.script, ...[...parsed.querySelectorAll('script:not([data-original-ui-library]),script[src][data-original-ui-library]')].filter(node =>
      (!node.type || /^(?:text|application)\/(?:java|ecma)script$|^module$/i.test(node.type))).map(node => node.textContent)];
    for (const source of sources.filter(Boolean)) {
      let tree;
      try { tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); }
      catch { continue; } // Invalid author syntax still reaches the existing script-error path; CSP stays closed.
      const nodes = [tree];
      while (nodes.length) {
        const node = nodes.pop(); let url, kind;
        if (node.type === 'MemberExpression' && node.object.type === 'Identifier' && node.object.name === 'window' &&
            (node.computed ? node.property.value : node.property.name) === 'variableState') readsVariableState = true;
        if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type)) {
          url = node.source?.value; kind = 'module';
        } else if (node.type === 'CallExpression') {
          const callee = node.callee;
          if ((callee.type === 'Identifier' && callee.name === 'fetch') || (callee.type === 'MemberExpression' &&
            !callee.computed && callee.property.name === 'fetch' && callee.object.type === 'Identifier' && callee.object.name === 'window')) {
            url = node.arguments[0]?.value; kind = 'fetch';
          } else if (callee.type === 'MemberExpression' && !callee.computed && callee.property.name === 'load' &&
            callee.object.type === 'CallExpression' && callee.object.callee.type === 'Identifier' && ['$', 'jQuery'].includes(callee.object.callee.name)) {
            url = node.arguments[0]?.value; kind = 'html';
          }
        }
        if (typeof url === 'string' && (local ? localResourceUrl(url, doc) : /^(?:https?:\/\/|\/\/)/i.test(url) && !localResourceUrl(url, doc)) && !resources.some(item => item.templateId === row.id && item.url === url && item.kind === kind))
          resources.push({ templateId: row.id, url, kind, directive: kind === 'module' ? 'script-src' : 'connect-src' });
        for (const child of Object.values(node)) for (const item of Array.isArray(child) ? child : [child])
          if (item && typeof item === 'object' && typeof item.type === 'string') nodes.push(item);
      }
    }
  }
  return { resources, readsVariableState };
}

const sameCard = (left, right) => left && right && ['workspaceId', 'runtimeId', 'workId', 'cardRevision']
  .every(key => typeof left[key] === 'string' && left[key] && left[key] === right[key]);

// The frame that initiated the write owns the receipt, not a newly mounted
// declaration with a similar name. Check before publishing anything to it.
export function panelWriteReceipt(source, next, templateId) {
  const declaration = source.originalUi?.templates.find(t => t.id === templateId);
  if (source.originalUi?.templateProtocol?.namespaced || next?.originalUi?.templateProtocol?.namespaced) {
    if (!source.originalUi?.templateProtocol?.namespaced || !next?.originalUi?.templateProtocol?.namespaced ||
        !sameCard(source.cardUiIdentity, next.cardUiIdentity) ||
        visualUiScopeKey(source.memoryScope) !== visualUiScopeKey(next.memoryScope) ||
        next.visualUi.snapshot.revision < source.visualUi.snapshot.revision ||
        declaration?.sourcePath && !sameTemplate(declaration, next.originalUi.templates.find(t => t.id === templateId)))
      throw uiError('ORIGINAL_UI_SCOPE', '面板写入回执已不属于当前作品或存档');
  }
  return { status: 'completed', result: {
    helperReadState: authorHelperProjection(panelHelper(next, declaration)), snapshot: panelSnapshot(next, declaration) } };
}

/** Only issued original declarations cross this boundary; model text never becomes a template. */
export function validateOriginalUi(value, play) {
  fields(value, ['scope', 'templates', 'templateProtocol', 'helperScripts', 'literalOpeningRuleId']);
  if (value.literalOpeningRuleId !== undefined && (typeof value.literalOpeningRuleId !== 'string' || !value.literalOpeningRuleId))
    throw uiError('ORIGINAL_UI_DECLARATION', '原开场来源标识无效');
  if (play.runtimeId !== 'agent-tavern' || visualUiScopeKey(value.scope) !== visualUiScopeKey(play.memoryScope) || !Array.isArray(value.templates))
    throw uiError('ORIGINAL_UI_SCOPE', '原面板不属于当前游玩会话');
  const ids = new Set();
  if (value.helperScripts !== undefined && !Array.isArray(value.helperScripts)) throw uiError('ORIGINAL_UI_DECLARATION', '独立 Helper 需要脚本执行清单');
  for (const [index, row] of [...value.templates, ...(value.helperScripts ?? [])].entries()) {
    fields(row, ['id', 'title', 'html', 'css', 'script', 'placement', 'order', 'rootFields',
      ...(index < value.templates.length ? ['sourcePath'] : [])]);
    validateRootFields(row, index < value.templates.length);
    if (['id', 'title', 'html', 'css', 'script', 'placement'].some(key => typeof row[key] !== 'string') || !row.id || ids.has(row.id) || !Number.isFinite(row.order))
      throw uiError('ORIGINAL_UI_DECLARATION', '原面板声明不完整');
    ids.add(row.id);
  }
  checkTemplateProtocol(value, play);
  // Source code may contain escaped slashes; public-data path checks apply to metadata, not code.
  safeJson({ scope: value.scope, templates: [...value.templates, ...(value.helperScripts ?? [])].map(({ html, css, script, ...metadata }) => metadata) }, true);
  return structuredClone(value);
}

// Adapted from dsh-tavern tavern-plugin/src/client/frame-storage.js:installFrameStorage.
// Copyright flizzywine and dsh-tavern contributors, AGPL-3.0; full license:
// packages/agent-tavern-runtime/vendor/LICENSE.upstream. Scope and commits use the existing original-UI bridge.
function originalFrameStorage(token) {
  if (!window.__originalUiStorage) throw Object.assign(new Error('宿主未提供原面板持久存储'), { code: 'ORIGINAL_UI_STORAGE_UNAVAILABLE' });
  const create = (seed, persistent) => {
    let values = Object.assign(Object.create(null), seed);
    const sync = (op, key, value) => { if (persistent) parent.postMessage({ type: 'original-ui:storage', token, op, key, value }, '*'); };
    const storage = {
      getItem(key) { key = String(key); return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null; },
      setItem(key, value) { key = String(key); value = String(value); values[key] = value; sync('set', key, value); },
      removeItem(key) { key = String(key); delete values[key]; sync('remove', key); },
      clear() { values = Object.create(null); sync('clear'); },
      key(index) { return Object.keys(values)[Number(index)] ?? null; },
    };
    Object.defineProperty(storage, 'length', { enumerable: true, get: () => Object.keys(values).length });
    return storage;
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, enumerable: true, value: create(window.__originalUiStorage, true) });
  Object.defineProperty(window, 'sessionStorage', { configurable: true, enumerable: true, value: create({}, false) });
}

/** Original confirmation callbacks save through the same Helper writer as independent scripts. */
function installOriginalPanelWriteApi(token, templateId, initial, identity) {
  const host = parent;
  let projection = initial, sequence = 0, tail = Promise.resolve();
  const pending = new Map(), copy = value => JSON.parse(JSON.stringify(value));
  const index = input => {
    let value = input === undefined || input === 'latest' ? projection.messages.findLastIndex(row => !row.is_hidden) : Number(input);
    if (value < 0) value += projection.messages.length;
    if (!Number.isSafeInteger(value) || !projection.messages[value])
      throw Object.assign(new Error('写入楼层不存在'), { code: 'ORIGINAL_UI_MESSAGE_SCOPE' });
    return value;
  };
  const write = create => {
    const operation = tail.then(async () => {
      const api = await create();
      return new Promise((resolve, reject) => {
        const requestId = `${templateId}:api:${++sequence}`;
        pending.set(requestId, { resolve, reject });
        host.postMessage({ type: 'original-ui:command', token, requestId,
          ...(identity?.scriptId ? { scriptId: identity.scriptId } : { templateId }), api,
          expectedRevision: window.__helperRevision }, '*');
      });
    });
    // Preserve the rejected caller promise; a failed operation does not poison later actions.
    tail = operation.then(() => {}, () => {});
    return operation;
  };
  const variableOperation = (variables, options) => ({ kind: 'variables', type: options.type,
    ...(options.type === 'message' ? { message_id: index(options.message_id) } : {}), variables: copy(variables) });
  const replaceVariables = (variables, options = { type: 'chat' }) => {
    const value = copy(variables);
    return write(() => variableOperation(value, options));
  };
  const updateVariablesWith = (updater, options = { type: 'chat' }) => {
    let value;
    return write(async () => {
      value = await updater(window.getVariables(options));
      return variableOperation(value, options);
    }).then(() => value);
  };
  const setChatMessages = (messages, options = {}) => {
    if (!['none', 'affected', 'all'].includes(options.refresh ?? 'affected')) throw new Error('消息刷新模式无效');
    const value = copy(messages);
    return write(() => ({ kind: 'messages', messages: value }));
  };
  Object.assign(window, { replaceVariables, updateVariablesWith, setChatMessages });
  window.TavernHelper = Object.freeze({ ...window.TavernHelper, replaceVariables, updateVariablesWith, setChatMessages });
  window.addEventListener('message', ({ source, data }) => {
    if (source !== host || data?.token !== token) return;
    if (data.type === 'original-ui:messages' && data.helperReadState) projection = data.helperReadState;
    if (data.type !== 'original-ui:result') return;
    const request = pending.get(data.requestId); if (!request) return;
    pending.delete(data.requestId);
    if (data.error) request.reject(Object.assign(new Error(data.error.message), data.error));
    else {
      const result = data.result?.result;
      if (result?.helperReadState) { projection = result.helperReadState; window.__helperReadProjection(projection); }
      if (result?.snapshot) window.__helperRevision = result.snapshot.revision;
      request.resolve(result);
    }
  });
}

// Serialized only for a host-issued ST footer. Track top-level fields actually
// read at startup, so a change to a different part of the card won't reset a tab.
function footerCharacterReader({ id, slot, fields }, project, current, propose) {
  const reads = new Set();
  let published, character, closed = false;
  window.addEventListener('pagehide', () => { closed = true; published = character = undefined; }, { once: true });
  function read() {
    if (closed) return;
    const snapshot = current();
    if (published === snapshot.revision) return character;
    const values = {};
    for (const key of fields) {
      if (Object.hasOwn(snapshot.values, key)) values[key] = snapshot.values[key];
      else reads.add(key); // An absent field becoming available also changes initialization.
    }
    const { uiTemplates } = project({ id, slot, scope: 'character', values }).currentCharacter;
    const source = uiTemplates[slot], variableState = {};
    for (const [key, value] of Object.entries(source.variableState)) {
      let seen = false;
      const descriptor = { enumerable: true, get() { reads.add(key); seen = true; return value; } };
      // Assigning never mutates this frozen read view. A proposal requires a
      // read of this very root, not a prior revision with the same field name.
      if (propose) descriptor.set = next => {
        if (closed || !seen || current().revision !== snapshot.revision ||
            !propose(key, value, next, snapshot.revision))
          throw Object.assign(new Error('请从当前底栏重新读取后操作。'), { code: 'PLAY_ACTION_STALE' });
      };
      Object.defineProperty(variableState, key, descriptor);
    }
    const templates = uiTemplates.slice();
    templates[slot] = Object.freeze({ ...source, variableState: Object.freeze(variableState) });
    character = Object.freeze({ uiTemplates: Object.freeze(templates) });
    published = snapshot.revision;
    return character;
  }
  return { read, reads };
}

/** Runs inside an opaque document before original scripts. Bindings retain original DOM nodes. */
function originalRuntime(token, templateId, initial, messages, readApis, external = false, helperReadState, identity, resourceMarker, templateValues, rootFields, installNotices) {
  const host = parent;
  let domProxy, installWorldbook, updateWorldbook;
  let snapshot = initial, sequence = 0;
  const updateHelper = helperReadState ? window.__installHelperReadApi(helperReadState, identity) : undefined;
  window.__helperReadProjection = updateHelper; window.__helperRevision = initial.revision;
  // Some original panels read this property at boot instead of calling the Helper.
  // Its getter follows the same live projection; an author's own assignment stays local.
  if (updateHelper && identity.localTemplate && identity.readsVariableState && !('variableState' in window)) {
    const read = window.getVariables;
    Object.defineProperty(window, 'variableState', { configurable: true,
      get() { return read({ type: 'message', message_id: 'latest' }).stat_data; },
      set(value) { Object.defineProperty(window, 'variableState', { configurable: true, writable: true, value }); } });
  }
  const pending = new Map(), bindings = [];
  // The host has already shown the conflict. Only its exact reply may be ignored
  // by a fire-and-forget button; callers awaiting it still receive the rejection.
  const displayedConflicts = new WeakSet();
  // Reference: CicaTavern web/compat.js chat DOM inside the isolated frame
  // (AGPL-3.0-only). Give the author raw messages and the existing committed variables.
  const chat = document.createElement('div');
  chat.id = 'chat'; chat.hidden = true; chat.dataset.originalChat = '';
  document.body.append(chat);
  const messageNodes = new Map();
  const renderMessages = rows => {
    if (domProxy) { domProxy.refresh(); return; }
    const active = new Set();
    for (const [index, row] of rows.entries()) {
      const key = row.messageId ?? String(index); active.add(key);
      let mounted = messageNodes.get(key);
      if (!mounted) {
        const message = document.createElement('div'), body = document.createElement('div'), text = document.createTextNode('');
        body.className = 'mes_text message-content msg-bubble-glass'; body.append(text); message.append(body);
        mounted = { message, text }; messageNodes.set(key, mounted);
      }
      const { message, text } = mounted;
      message.classList.add('mes', 'message'); message.classList.toggle('last_mes', index === rows.length - 1);
      message.dataset.chatIndex = String(index);
      message.dataset.messageId = row.messageId; message.dataset.role = row.role;
      message.setAttribute('mesid', String(index)); message.setAttribute('is_user', String(row.role === 'user'));
      text.data = row.text;
      chat.append(message);
    }
    for (const [key, mounted] of messageNodes) if (!active.has(key)) { mounted.message.remove(); messageNodes.delete(key); }
  };
  renderMessages(messages);
  // 原卡声明的 Helper/MVU 显示读取，不接管 MVU 更新和 schema owner。
  const events = new Map();
  const report = cause => {
    const code = cause?.code ?? 'ORIGINAL_UI_SCRIPT', message = cause?.message ?? String(cause);
    if (external) {
      let notice = document.querySelector('[data-original-resource-error]');
      if (!notice) { notice = document.createElement('p'); notice.dataset.originalResourceError = ''; notice.hidden = true; document.body.append(notice); }
      notice.textContent = `${code}：${message}`;
    }
    parent.postMessage({ type: 'original-ui:error', token, code, message }, '*');
  };
  window.addEventListener('securitypolicyviolation', event => report(Object.assign(new Error(`作者面板操作被拒绝：${event.violatedDirective}`),
    { code: /form-action/.test(event.violatedDirective) ? 'ST_AUTHOR_PANEL_NAVIGATION_DENIED' : 'ST_AUTHOR_PANEL_NETWORK_DENIED' })));
  window.__stAuthorScript = scriptIndex => parent.postMessage({ type: 'st.author-panel', token, kind: 'script', scriptIndex }, '*');
  const variables = () => JSON.parse(JSON.stringify({ stat_data: external && window.__originalUiStateKeys
    ? Object.fromEntries(window.__originalUiStateKeys.map(key => [key, snapshot.values[key]])) : snapshot.values }));
  if (!updateHelper) {
    window.getVariables = (options = { type: 'message' }) => {
      if (!['message', 'chat'].includes(options.type))
        throw Object.assign(new Error(`原面板变量作用域未接入：${options.type}`), { code: 'ORIGINAL_UI_API_UNSUPPORTED' });
      if (options.type === 'message' && ![undefined, -1, 0, 'latest'].includes(options.message_id))
        throw Object.assign(new Error('该原面板未绑定所请求楼层'), { code: 'ORIGINAL_UI_MESSAGE_SCOPE' });
      return options.type === 'chat' ? JSON.parse(JSON.stringify(snapshot.values)) : variables();
    };
    window.getChatMessages = (range = '0-{{lastMessageId}}', options = {}) => {
      const source = String(range).replaceAll('{{lastMessageId}}', String(messages.length - 1));
      const match = /^(-?\d+)(?:-(-?\d+))?$/.exec(source);
      if (!match) throw Object.assign(new Error(`楼层范围无效：${source}`), { code: 'ORIGINAL_UI_MESSAGE_SCOPE' });
      const index = value => Number(value) < 0 ? messages.length + Number(value) : Number(value);
      const start = index(match[1]), end = index(match[2] ?? match[1]);
      return messages.flatMap((row, message_id) => message_id < start || message_id > end ||
        options.role && options.role !== 'all' && options.role !== row.role ? [] : [{ message_id,
          name: row.role === 'user' ? '玩家' : snapshot.values.char, role: row.role, message: row.text,
          data: JSON.parse(JSON.stringify(row.data ?? {})), is_hidden: false }]);
    };
  }
  if (readApis) {
    if (!updateHelper) window.getAllVariables = variables;
    window.Mvu = Object.freeze({ getMvuData: variables, events: Object.freeze({ VARIABLE_UPDATE_ENDED: 'mag_variable_update_ended' }) });
    window.waitGlobalInitialized = name => name === 'Mvu' ? Promise.resolve(window.Mvu)
      : Promise.reject(new Error(`原面板全局依赖尚未接入：${name}`));
    window.eventOn = (event, callback) => {
      if (!events.has(event)) events.set(event, new Set());
      const listeners = events.get(event); listeners.add(callback);
      return { stop: () => listeners.delete(callback) };
    };
    window.errorCatched = callback => (...args) => {
      try {
        const result = callback(...args);
        return result?.then ? result.catch(report) : result;
      } catch (cause) { report(cause); }
    };
  }
  window.__installOriginalFacade = install => install(() => ({ messages: helperReadState?.messages ?? messages,
    cardTitle: helperReadState?.context?.characterName ?? snapshot.values.char,
    userName: helperReadState?.context?.userName, sessionId: helperReadState?.context?.sessionId ?? snapshot.scope?.sessionId }), {
    on: window.eventOn,
    off: (name, callback) => events.get(name)?.delete(callback),
    emit: async (name, ...args) => { for (const callback of [...(events.get(name) ?? [])]) await callback(...args); },
  }, report);
  let character, controls, picker, queryBoundRowAppend;
  let wholeDrafts = 0;
  let scalarRowActive = false;
  const scalarClickBaseline = new WeakMap();
  const onNotice = notice => host.postMessage({ type: 'st.author-panel', token, kind: 'author-notice', notice }, '*');
  installNotices(onNotice);
  window.__installAuthorDomProxy = (install, grouped, installGroupFrames, createReader) => {
    character = createReader?.(() => snapshot, picker?.propose);
    domProxy = install({ document, readMessages: () => messages,
      readCurrentCharacter: character?.read,
      localSlots: Boolean(character && !external && !grouped && identity.stFooter === true && identity.localSlots === true),
      queryBoundRowAppend,
      cancelInteraction: typeof picker?.choose === 'function' ? (() => {
        controls?.markHandled();
        picker.choose(undefined, { expectedRevision: snapshot.revision });
      }) : undefined,
      installGroupFrames: installGroupFrames && (options => installGroupFrames({ ...options, installWorldbook, installNotices, onNotice,
        groupStorage: window.__rphTakeFrameStorage?.() })),
      group: grouped ? document.querySelector('template[data-original-panel-group]') : null, groupMessageId: identity.messageId,
      fillDraft: text => { wholeDrafts += 1; host.postMessage({ type: 'original-ui:draft', token, text }, '*'); },
      postMessage: host.postMessage.bind(host) });
  };
  window.__installBoundWorldbook = install => {
    installWorldbook = install;
    const update = install(helperReadState?.context?.worldbook, name => request(`${templateId}:book:${++sequence}`,
      { type: 'original-ui:command', bookName: name }));
    updateWorldbook = () => update(helperReadState?.context?.worldbook);
  };
  if (external) {
    // 常驻外置面板只捕获一次 id，固定末楼号会冻结；-1 在 getVariables/getChatMessages 里解析为最新楼层。
    if (!updateHelper) window.getCurrentMessageId = () => -1;
    if (!updateHelper) window.getLastMessageId = () => messages.length - 1;
    if (!updateHelper) window.updateVariablesWith = () => { throw Object.assign(new Error('当前 AT 宿主未提供原面板楼层写入 API'), { code: 'ORIGINAL_UI_API_UNSUPPORTED' }); };
  }
  // Trial-only: DOM listeners remain on their original rows. Translate the
  // binding subscripts, not the new snapshot exposed to the author's APIs.
  const trialRows = identity?.previewRows && [...document.querySelectorAll('[data-rph-trial-row]')];
  if (trialRows) for (const row of trialRows) row.removeAttribute('data-rph-trial-row');
  let rowPositions;
  let bound = templateValues(snapshot.values, rootFields);
  const value = path => {
    if (path === 'this') return snapshot.values;
    if (Object.hasOwn(bound, path)) return bound[path];
    const parts = path.replace(/^stat_data\./, '').split('.');
    if (rowPositions && parts[0] === identity.previewRows) parts[1] = rowPositions.get(Number(parts[1]));
    return parts.reduce((row, key) => row != null && Object.hasOwn(row, key) ? row[key] : undefined, bound);
  };
  const replace = source => source.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, path) => {
    const item = value(path);
    if (item === undefined) throw new Error(`原面板变量未绑定：${path}`);
    return item !== null && typeof item === 'object' ? JSON.stringify(item) : String(item ?? '');
  });
  const text = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (text.nextNode()) {
    const node = text.currentNode;
    if (!node.parentElement.closest('script,style,[data-original-chat]') && /\{\{/.test(node.textContent)) bindings.push({ node, source: node.textContent });
  }
  for (const node of document.querySelectorAll('*')) {
    if (node.closest('[data-original-chat]')) continue;
    for (const attr of resourceMarker ? [...node.attributes] : node.attributes) {
      if (!attr.value.includes('{{')) continue;
      const deferred = resourceMarker && attr.name.startsWith(resourceMarker);
      const name = deferred ? attr.name.slice(resourceMarker.length) : attr.name;
      const source = resourceMarker && name === 'style' ? attr.value.replaceAll(resourceMarker, '') : attr.value;
      if (deferred) node.removeAttribute(attr.name);
      bindings.push({ node, name, source });
    }
  }
  let bindingDetached = false;
  const render = () => {
    if (bindingDetached) return;
    const pendingWrites = [];
    for (const binding of bindings) {
      if (rowPositions && !binding.node.isConnected) continue;
      const next = replace(binding.source);
      if (Object.hasOwn(binding, 'lastProjected') && binding.lastProjected === next) continue;
      if (!binding.node.isConnected || binding.node.ownerDocument !== document) {
        bindingDetached = true;
        host.postMessage({ type: 'original-ui:error', token, code: 'ORIGINAL_UI_BINDING_DETACHED',
          expectedRevision: snapshot.revision, message: '面板内容已变化，需要刷新' }, '*');
        return;
      }
      pendingWrites.push({ binding, next });
    }
    for (const { binding, next } of pendingWrites) {
      if (binding.name) binding.node.setAttribute(binding.name, next); else binding.node.textContent = next;
      binding.lastProjected = next;
    }
  };
  const request = (requestId, packet) => new Promise((resolve, reject) => {
    if (bindingDetached) return reject(Object.assign(new Error('面板内容已更新，请重新打开当前面板'), { code: 'ORIGINAL_UI_SCOPE' }));
    pending.set(requestId, { resolve, reject });
    if (packet.type === 'original-ui:command' && typeof packet.command === 'string' &&
        packet.command.startsWith('/command {{user}}：') &&
        typeof picker?.choose === 'function' &&
        picker.choose(packet.command, { requestId, expectedRevision: snapshot.revision })) return;
    if (packet.type === 'original-ui:draft' && packet.text &&
        typeof picker?.choose === 'function' &&
        picker.choose(packet.text, { requestId, expectedRevision: snapshot.revision })) return;
    parent.postMessage({ ...packet, token, requestId, expectedRevision: snapshot.revision }, '*');
  });
  if (identity?.scriptId === undefined) window.triggerSlash = command => request(`${templateId}:${++sequence}`, { type: 'original-ui:command', command });
  let draftSequence = 0;
  window.__installOriginalControls = (install, openPicker, createBoundRow, resolveBoundRow, boundFields, createPrefixedRow, resolvePrefixedRow, prefixedSources, createBoundRowAppend, resolveBoundRowAppend, boundRowAppendSources) => {
    delete window.__installOriginalControls;
    picker = openPicker?.(host, token);
    const boundRow = createBoundRow && resolveBoundRow && picker?.stage && Array.isArray(boundFields) && boundFields.length
      ? createBoundRow({
          bindings,
          fields: boundFields,
          readSnapshot: () => ({ revision: snapshot.revision, values: snapshot.values }),
          stage: (event, item) => picker.stage(event, item),
          resolve: resolveBoundRow
        })
      : undefined;
    const prefixedRow = createPrefixedRow && resolvePrefixedRow && picker?.stage && Array.isArray(prefixedSources) && prefixedSources.length
      ? createPrefixedRow({
          bindings,
          sources: prefixedSources,
          readSnapshot: () => (bindingDetached ? undefined : { revision: snapshot.revision, values: snapshot.values }),
          stage: (event, item) => picker.stage(event, item),
          resolve: resolvePrefixedRow
        })
      : undefined;
    queryBoundRowAppend = createBoundRowAppend && resolveBoundRowAppend && picker?.stage && Array.isArray(boundRowAppendSources) && boundRowAppendSources.length
      ? createBoundRowAppend({
          bindings,
          sources: boundRowAppendSources,
          readSnapshot: () => (bindingDetached ? undefined : { revision: snapshot.revision, values: snapshot.values }),
          stage: (event, item) => picker.stage(event, item),
          resolve: resolveBoundRowAppend,
          readActivity: () => `${sequence}:${draftSequence}:${wholeDrafts}`
        })
      : undefined;
    scalarRowActive = Boolean(identity?.stFooter === true && identity?.localSlots === true && !identity?.mainModelSnapshot && prefixedRow);
    if (scalarRowActive) {
      document.addEventListener('click', event => {
        if (event.isTrusted) scalarClickBaseline.set(event, wholeDrafts);
      }, true);
    }
    const scalarGuardedPrefixedRow = scalarRowActive
      ? (node, event) => {
          const startWholeDrafts = scalarClickBaseline.get(event);
          if (startWholeDrafts === undefined || wholeDrafts !== startWholeDrafts) return undefined;
          const finish = prefixedRow(node, event);
          if (!finish) return undefined;
          return () => {
            if (wholeDrafts !== startWholeDrafts) return;
            finish();
          };
        }
      : prefixedRow;
    controls = install(token,
      text => request(`${templateId}:draft:${++draftSequence}`, { type: 'original-ui:draft', text }),
      button => domProxy?.activateSibling(button),
      undefined,
      boundRow,
      scalarGuardedPrefixedRow);
  };
  window.addEventListener('message', ({ source, data }) => {
    if (source !== host || data?.token !== token) return;
    if (data.type === 'original-ui:messages') {
      const previous = messages;
      messages = data.messages;
      if (data.helperReadState) {
        helperReadState = data.helperReadState;
        updateWorldbook?.();
        updateHelper?.(helperReadState);
      }
      renderMessages(messages);
      if (data.helperReadState) void window.__helperContextPublish?.(helperReadState).catch(report);
      if (!window.__helperContextPublish) for (let index = previous.length; index < messages.length; index++)
        void window.eventEmit?.(messages[index].role === 'user' ? 'message_sent' : 'message_received', index).catch(report);
    }
    else if (data.type === 'original-ui:state') {
      const changed = snapshot.revision !== data.snapshot.revision;
      if (trialRows && data.previewRows) {
        rowPositions = new Map(data.previewRows.map((old, position) => [old, position]));
        trialRows.forEach((row, old) => { if (!rowPositions.has(old)) row.remove(); });
      }
      snapshot = { ...data.snapshot, values: identity?.boundFooter ? { ...data.snapshot.values } : { user: '你', char: '角色', ...data.snapshot.values } };
      bound = templateValues(snapshot.values, rootFields);
      render();
      window.__helperRevision = data.snapshot.revision;
      if (changed) for (const name of ['mag_variable_update_ended', 'message_updated', 'MESSAGE_UPDATED', 'character_message_rendered'])
        for (const callback of [...(events.get(name) ?? [])])
          void Promise.resolve().then(() => callback(name === 'mag_variable_update_ended' ? variables() : messages.length - 1)).catch(report);
      if (changed && window.__helperContextPublish) for (const name of ['mag_variable_update_ended', 'message_updated', 'character_message_rendered'])
        void window.eventEmit(name, name === 'mag_variable_update_ended' ? variables() : messages.length - 1).catch(report);
    }
    else if (data.type === 'original-ui:result') {
      const request = pending.get(data.requestId); if (!request) return;
      pending.delete(data.requestId);
      if (data.error) {
        const error = Object.assign(new Error(data.error.message), data.error);
        if (error.code === 'ORIGINAL_UI_DRAFT_BUSY' || error.draftOffered) displayedConflicts.add(error);
        request.reject(error);
      } else request.resolve(data.result?.result);
    }
    else if (data.type === 'original-ui:storage-error') report(data.error);
    else if (data.type === 'rph:panel-pagehide') window.dispatchEvent(new Event('pagehide'));
  });
  window.addEventListener('error', event => report(event.error ?? new Error(event.message)));
  window.addEventListener('unhandledrejection', event => {
    if (displayedConflicts.has(event.reason)) { event.preventDefault(); return; }
    report(event.reason);
  });
  window.addEventListener('pagehide', () => { events.clear(); pending.clear(); });
  // A script may copy data-* values or hidden text into its view just once.
  // Inspect the initial layout before the script switches tabs or folds the panel.
  const hiddenBindings = new Set(), hiddenText = new Set();
  if (identity?.stFooter || identity?.localTemplate || rootFields) for (const { node, name, source } of bindings) {
    const path = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/.exec(source)?.[1];
    if (!path || !identity?.stFooter && !identity?.localTemplate && path !== 'root' && !path.startsWith('root.')) continue;
    if (name) {
      if (name.startsWith('data-') && name.length > 5) hiddenBindings.add(path);
      continue;
    }
    if (node.parentElement.childNodes.length !== 1) continue;
    for (let element = node.parentElement; element && element !== document.body; element = element.parentElement) {
      if (getComputedStyle(element).display === 'none') { hiddenBindings.add(path); hiddenText.add(path); break; }
    }
  }
  if (rootFields || identity?.localTemplate || identity?.characterFooter || identity?.mainModelSnapshot) {
    const editing = event => {
      if (!event.isTrusted) return;
      for (const type of ['input', 'change']) document.removeEventListener(type, editing, true);
      parent.postMessage({ type: 'st.author-panel', token, kind: 'editing' }, '*');
    };
    for (const type of ['input', 'change']) document.addEventListener(type, editing, true);
  }
  // Only the in-memory footer store participates. A blind set, a second write
  // or work outside the synchronous initializer is not a boot cache fill.
  const bootKeys = new Set();
  if (identity?.trackBootStorage) {
    const store = window.localStorage, { getItem, setItem } = store;
    const reads = new Map();
    const read = key => {
      const value = getItem(key);
      if (document.currentScript && typeof key === 'string') reads.set(key, document.currentScript);
      return value;
    };
    const write = (key, value) => {
      setItem(key, value);
      if (document.currentScript && reads.get(key) === document.currentScript && !navigator.userActivation?.hasBeenActive)
        bootKeys.add(key);
    };
    store.getItem = read;
    store.setItem = write;
    window.addEventListener('load', () => {
      if (store.getItem === read) store.getItem = getItem;
      if (store.setItem === write) store.setItem = setItem;
      reads.clear();
    }, { once: true });
  }
  window.addEventListener('load', () => parent.postMessage({ type: 'st.author-panel', token, kind: 'ready',
    ...(character?.reads.size ? { characterReads: [...character.reads] } : {}),
    ...(bootKeys.size ? { bootKeys: [...bootKeys] } : {}),
    ...(hiddenText.size ? { hiddenText: [...hiddenText] } : {}),
    ...(hiddenBindings.size ? { hiddenBindings: [...hiddenBindings] } : {}) }, '*'), { once: true });
  render();
}

/** Network stays on the issued lease route; jQuery's module-bearing HTML is executed as a document fragment. */
function externalOriginalRuntime(token) {
  const nativeFetch = window.fetch.bind(window);
  const resource = (url, kind) => {
    const route = new URL(location.href); route.searchParams.set('url', url); route.searchParams.set('kind', kind); return route.href;
  };
  const report = error => {
    const code = error.code ?? 'ORIGINAL_UI_RESOURCE_EXECUTION';
    let notice = document.querySelector('[data-original-resource-error]');
    if (!notice) { notice = document.createElement('p'); notice.dataset.originalResourceError = ''; notice.hidden = true; document.body.append(notice); }
    notice.textContent = `${code}：${error.message}`;
    parent.postMessage({ type: 'original-ui:error', token, code, message: error.message }, '*');
  };
  window.fetch = async (url, options) => {
    const response = await nativeFetch(/^https?:\/\//i.test(String(url)) ? resource(String(url), 'fetch') : url, options);
    if (!response.ok) {
      const detail = await response.json(); throw Object.assign(new Error(detail.error.message), detail.error);
    }
    return response;
  };
  if (window.jQuery) window.jQuery.fn.load = function(url, callback) {
    const targets = [...this];
    void (async () => {
      const response = await nativeFetch(resource(url, 'html'));
      if (!response.ok) { const detail = await response.json(); throw Object.assign(new Error(detail.error.message), detail.error); }
      const html = await response.text(), parsed = new DOMParser().parseFromString(html, 'text/html');
      const scripts = [...parsed.scripts]; scripts.forEach(script => script.remove());
      await loadLibraries(scripts.map(script => script.textContent).join('\n'));
      for (const target of targets) {
        const fragment = document.createDocumentFragment();
        for (const node of [...parsed.head.childNodes, ...parsed.body.childNodes]) fragment.append(document.importNode(node, true));
        target.replaceChildren(fragment);
        for (const original of scripts) {
          const script = document.createElement('script'); for (const attr of original.attributes) script.setAttribute(attr.name, attr.value);
          script.textContent = original.textContent;
          script.addEventListener('error', () => report(new Error(`外置脚本加载失败：${script.src || url}`)));
          target.append(script);
        }
        callback?.call(target, html, 'success', response);
      }
    })().catch(report);
    return this;
  };
  const loadLibraries = async code => {
    const loads = [];
    if (/\bVue\b/.test(code)) loads.push(import(resource('https://testingcf.jsdelivr.net/npm/vue@3.5.22/+esm', 'module')).then(value => { window.Vue = value; }));
    if (/\b_\s*[.(]/.test(code) && !window._) loads.push(import(resource('https://testingcf.jsdelivr.net/npm/lodash@4.17.21/+esm', 'module')).then(value => { window._ = value.default; }));
    if (/\bz\s*\./.test(code)) loads.push(import(resource('https://testingcf.jsdelivr.net/npm/zod@4.1.12/+esm', 'module')).then(value => { window.z = value; }));
    await Promise.all(loads);
  };
  window.__originalUiLibraries = Promise.resolve();
}

function footerImages(st, footer, card, scope, loadPanelResource, programRead, authorize, onDiagnostic) {
  const { session, program, opening: panel } = st;
  const owns = () => st.active() && program === session.openingProgram && program.footer === footer &&
    program.source === panel.sourceEntryId && session.ownsPanel('opening', panel, 0, 'opening-program') &&
    session.ownsPanel('opening', panel, 0, 'resource');
  if (!owns()) return;
  const urls = new Set(panel.resources.filter(row => row.kind === 'image').map(row => row.url));
  const binding = { card, scope, messageId: 'opening', panelIndex: 0, sourceEntryId: panel.sourceEntryId };
  // Pending results are commit-local, but the download budget belongs to the frame.
  let channel, receipt, requests = 0, bytes = 0;
  async function load(input) {
    if (++requests > 96) throw uiError('ST_PANEL_RESOURCE_LIMIT', '单面板资源次数已达上限');
    const result = await loadPanelResource(input);
    const body = result?.bodyBase64;
    if (typeof body === 'string') {
      bytes += body.length / 4 * 3 - (body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0);
      if (bytes > 24 * 1024 * 1024) throw uiError('ST_PANEL_RESOURCE_LIMIT', '面板素材超出容量上限');
    }
    return result;
  }
  async function request(url) {
    if (!urls.has(url) || !owns()) throw uiError('ST_PANEL_RESOURCE_UNDECLARED', '图片不属于当前开场程序');
    const current = programRead();
    if (!current) throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '底栏尚未读取开场程序');
    if (current !== receipt) {
      channel?.close();
      const check = async () => {
        await authorize();
        if (!current() || !owns()) throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '开场图片许可已失效');
      };
      channel = panelResourceChannel({ panel, binding, loadPanelResource: load, onDiagnostic, check, compatible: true });
      receipt = current;
    }
    const data = await channel.request(url, 'image');
    if (!current() || !owns()) throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '开场图片许可已失效');
    return { type: data.slice(5, data.indexOf(';')), base64: data.slice(data.indexOf(',') + 1), status: 200 };
  }
  return { urls, request, close: () => channel?.close() };
}

// An AT lease belongs to one message panel, never to the ordinary document channel.
function messageImages({ doc, service, card, scope, messagePanel, current, authorize }) {
  const controller = new AbortController(), pending = new Map();
  let preparation, lease;
  const check = () => {
    if (controller.signal.aborted || !current()) throw uiError('CUSTOM_UI_CAPABILITY_STALE', '消息面板已变化');
  };
  async function prepare() {
    await authorize();
    check();
    lease = await service.prepareOriginalUi({ card, scope, messagePanel });
    return new Set(lease?.imageUrls);
  }
  async function load(url) {
    const route = new URL(lease.url, doc.baseURI);
    if (route.origin !== doc.location.origin || route.searchParams.get('originalUi') !== lease.resourceId)
      throw uiError('ORIGINAL_UI_SCOPE', '图片租约不属于当前宿主');
    route.searchParams.set('url', url);
    route.searchParams.set('kind', 'image');
    const response = await doc.defaultView.fetch(route.href, {
      credentials: 'same-origin', mode: 'same-origin', redirect: 'error', signal: controller.signal
    });
    if (!response.ok) {
      const detail = await response.json();
      throw uiError(detail.error?.code ?? 'ST_PANEL_RESOURCE_FETCH', '消息面板图片未能加载');
    }
    const type = response.headers.get('content-type')?.split(';')[0];
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(type))
      throw uiError('ST_PANEL_RESOURCE_TYPE', '消息面板图片类型不符');
    const bytes = new Uint8Array(await response.arrayBuffer());
    await authorize();
    check();
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return { type, base64: btoa(binary), status: response.status };
  }
  async function request(url) {
    check();
    if (typeof url !== 'string' || !url.startsWith('https://') || url.length > 2048)
      throw uiError('ORIGINAL_UI_RESOURCE_UNDECLARED', '无效的消息面板图片地址');
    const allowed = await (preparation ??= prepare());
    check();
    if (!allowed.has(url)) throw uiError('ORIGINAL_UI_RESOURCE_UNDECLARED', '图片不属于当前消息面板');
    if (!pending.has(url)) pending.set(url, load(url).finally(() => pending.delete(url)));
    return pending.get(url);
  }
  async function close() {
    controller.abort();
    // A late prepare may already have created a lease. The requester reports any failure.
    await preparation?.catch(() => {});
    if (lease?.resourceId) await service.releaseOriginalUi({ card, resourceId: lease.resourceId });
  }
  return { request, close };
}

// Only the img element is updated. No network or script APIs are installed.
function observePanelImages(token, urls) {
  const host = top;
  const allowed = urls && new Set(urls), pending = new Map(), selected = new WeakMap();
  // For AT the first visible candidate triggers preparation. Only the parent
  // sees the issued list and it must match the address before any image GET.
  const candidate = url => allowed ? allowed.has(url) : url?.startsWith('https://') && url.length <= 2048;
  let sequence = 0;
  const eligible = (image, url) => image.isConnected && image.ownerDocument === document &&
    image.getAttribute('src') === url && !image.hasAttribute('srcset') && !image.hasAttribute('integrity');
  function inspect(image) {
    if (!(image instanceof HTMLImageElement)) return;
    const url = image.getAttribute('src');
    if (selected.get(image)?.url === url) return;
    selected.delete(image);
    if (!candidate(url) || !eligible(image, url)) return;
    const requestId = 'image:' + ++sequence;
    const item = { image, url };
    selected.set(image, item);
    pending.set(requestId, item);
    host.postMessage({ type: 'original-ui:resource', token, requestId, url, kind: 'image' }, '*');
  }
  const visible = new IntersectionObserver(rows => {
    for (const row of rows) if (row.isIntersecting) {
      visible.unobserve(row.target);
      inspect(row.target);
    }
  });
  function watch(node) {
    if (node.localName === 'img' && candidate(node.getAttribute('src'))) visible.observe(node);
  }
  const observer = new MutationObserver(rows => {
    for (const row of rows) {
      if (row.type === 'attributes') { selected.delete(row.target); watch(row.target); }
      for (const node of row.removedNodes) if (node.nodeType === 1) {
        visible.unobserve(node);
        node.querySelectorAll('img').forEach(image => visible.unobserve(image));
      }
      for (const node of row.addedNodes) if (node.nodeType === 1) {
        if (node.localName === 'img') watch(node);
        else node.querySelectorAll('img[src]').forEach(watch);
      }
    }
  });
  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  window.addEventListener('message', ({ source, data }) => {
    if (source !== host || data?.token !== token) return;
    if (data.type === 'rph:panel-pagehide') { observer.disconnect(); visible.disconnect(); pending.clear(); return; }
    if (data.type !== 'original-ui:resource-result') return;
    const item = pending.get(data.requestId);
    if (!item) return;
    pending.delete(data.requestId);
    if (data.result && selected.get(item.image) === item && eligible(item.image, item.url))
      item.image.src = 'data:' + data.result.type + ';base64,' + data.result.base64;
  });
}

/** 不透明源的资源调用只发消息；父窗口核对原卡 AST 字面量白名单。 */
function mobileOriginalResourceRuntime(token) {
  const host = top;
  let sequence = 0;
  const pending = new Map();
  const load = (url, kind) => new Promise((resolve, reject) => {
    const requestId = `resource:${++sequence}`; pending.set(requestId, { resolve, reject });
    parent.postMessage({ type: 'original-ui:resource', token, requestId, url: String(url), kind }, '*');
  });
  window.addEventListener('message', ({ source, data }) => {
    if (source !== host || data?.token !== token) return;
    if (data.type === 'rph:panel-pagehide') { pending.clear(); return; }
    if (data.type !== 'original-ui:resource-result') return;
    const task = pending.get(data.requestId); if (!task) return; pending.delete(data.requestId);
    if (data.error) task.reject(Object.assign(new Error(data.error.message), data.error)); else task.resolve(data.result);
  });
  window.fetch = async (url, options = {}) => {
    if (options.method && options.method.toUpperCase() !== 'GET') throw new Error('原面板资源代理仅支持 GET');
    const result = await load(url, 'fetch');
    return new Response(Uint8Array.from(atob(result.base64), char => char.charCodeAt(0)), { status: result.status, headers: { 'content-type': result.type } });
  };
  if (window.jQuery) window.jQuery.fn.load = function(url, callback) {
    const targets = [...this];
    void load(url, 'html').then(result => {
      const html = new TextDecoder().decode(Uint8Array.from(atob(result.base64), char => char.charCodeAt(0)));
      const parsed = new DOMParser().parseFromString(html, 'text/html'), scripts = [...parsed.scripts]; scripts.forEach(node => node.remove());
      for (const target of targets) {
        target.replaceChildren(...[...parsed.head.childNodes, ...parsed.body.childNodes].map(node => document.importNode(node, true)));
        for (const original of scripts) { const node = document.createElement('script'); node.type = original.type; node.textContent = original.textContent; target.append(node); }
        callback?.call(target, html, 'success', null);
      }
    }).catch(error => { parent.postMessage({ type: 'original-ui:error', token, code: error.code, message: error.message }, '*'); callback?.call(targets[0], '', 'error', null); });
    return this;
  };
  window.__originalUiLibraries = Promise.resolve();
}

/** 构建前内联依赖，复用 Acorn 与本文件 CSS 资源语法，网络仍由既有宿主租约负责。 */
async function inlineMobileOriginalResources(doc, source, request, base = doc.baseURI, stack = new Set()) {
  const textOf = result => new TextDecoder().decode(Uint8Array.from(atob(result.base64), char => char.charCodeAt(0)));
  const encodeText = (type, text) => `data:${type};base64,${btoa(unescape(encodeURIComponent(text)))}`;
  const inlineScript = async (code, baseUrl) => {
    let tree;
    try { tree = parse(code, { ecmaVersion: 'latest', sourceType: 'module', allowReturnOutsideFunction: true }); }
    catch { return code; }
    const edits = [], nodes = [tree];
    while (nodes.length) {
      const node = nodes.pop();
      if (['ImportDeclaration', 'ImportExpression', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && typeof node.source?.value === 'string' && !/^(?:data:|blob:)/.test(node.source.value)) {
        const url = new URL(node.source.value, baseUrl).href;
        if (stack.has(url)) throw uiError('ORIGINAL_UI_MODULE_CYCLE', '移动面板模块存在循环依赖');
        stack.add(url); const result = await request(url, 'module');
        const imported = await inlineScript(textOf(result), url); stack.delete(url);
        edits.push({ start: node.source.start, end: node.source.end, value: JSON.stringify(encodeText('text/javascript', imported)) });
      }
      for (const child of Object.values(node)) for (const item of Array.isArray(child) ? child : [child])
        if (item && typeof item === 'object' && typeof item.type === 'string') nodes.push(item);
    }
    for (const edit of edits.sort((a, b) => b.start - a.start)) code = code.slice(0, edit.start) + edit.value + code.slice(edit.end);
    return code;
  };
  const inlineCss = async (css, baseUrl) => {
    for (const row of originalUiCssResources(css)) {
      if (/^(?:data:|blob:|#)/i.test(row.url)) continue;
      const url = new URL(row.url, baseUrl).href, result = await request(url, row.kind);
      const replacement = row.kind === 'css' ? encodeText('text/css', await inlineCss(textOf(result), url)) : `data:${result.type.split(';')[0]};base64,${result.base64}`;
      css = css.replaceAll(row.url, replacement);
    }
    return stabilizeIframeViewportUnits(css);
  };
  const parsed = new doc.defaultView.DOMParser().parseFromString(source, 'text/html');
  for (const node of parsed.querySelectorAll('script')) {
    const url = node.getAttribute('src'); let code = node.textContent;
    if (url) { code = textOf(await request(new URL(url, base).href, node.type === 'module' || node.getAttribute('data-original-ui-inert') === 'module' ? 'module' : 'script')); node.removeAttribute('src'); }
    node.textContent = await inlineScript(code, url ? new URL(url, base).href : base);
  }
  for (const node of parsed.querySelectorAll('link[href]')) {
    if (node.rel !== 'stylesheet') { node.remove(); continue; }
    const url = new URL(node.getAttribute('href'), base).href, style = parsed.createElement('style');
    style.textContent = await inlineCss(textOf(await request(url, 'css')), url); node.replaceWith(style);
  }
  for (const node of parsed.querySelectorAll('style,[style]')) {
    if (node.localName === 'style') node.textContent = await inlineCss(node.textContent, base);
    else node.setAttribute('style', await inlineCss(node.getAttribute('style'), base));
  }
  for (const node of parsed.querySelectorAll('img[src],audio[src],video[src],source[src],track[src],video[poster]')) for (const attr of ['src', 'poster']) {
    const url = node.getAttribute(attr); if (!url || /^(?:data:|blob:|#)/i.test(url)) continue;
    const result = await request(new URL(url, base).href, 'binary'); node.setAttribute(attr, `data:${result.type.split(';')[0]};base64,${result.base64}`);
  }
  return '<!doctype html>' + parsed.documentElement.outerHTML;
}

export function deferOriginalScript(script) {
  script.setAttribute('data-original-ui-inert', script.getAttribute('type') ?? '');
  script.type = 'application/x-original-ui-inert';
}

/** Serialized into the guest. Activate only after the bridge can see the complete document. */
export async function activateOriginalScripts(externalRuntime, { waitForModules = true } = {}) {
  const scripts = [...document.querySelectorAll('script[data-original-ui-inert]')];
  const activate = original => {
    const script = document.createElement('script');
    for (const attr of original.attributes) {
      if (attr.name !== 'type' && attr.name !== 'data-original-ui-inert') script.setAttribute(attr.name, attr.value);
    }
    const type = original.getAttribute('data-original-ui-inert');
    if (type) script.type = type;
    script.textContent = original.textContent;
    let loaded;
    if (script.hasAttribute('src') || (waitForModules && script.type === 'module')) {
      loaded = new Promise(resolve => {
        script.addEventListener('load', resolve, { once: true });
        script.addEventListener('error', resolve, { once: true });
      });
    }
    original.replaceWith(script);
    return loaded;
  };
  for (const script of scripts.filter(node => node.hasAttribute('data-original-ui-library'))) {
    const loaded = activate(script); if (loaded) await loaded;
  }
  externalRuntime?.();
  let scriptIndex = 0;
  for (const script of scripts.filter(node => !node.hasAttribute('data-original-ui-library'))) {
    window.__stAuthorScript(++scriptIndex);
    const loaded = activate(script); if (loaded) await loaded;
  }
}

function allowsChildScript(frame) {
  return frame.getAttribute('sandbox')?.toLowerCase().split(/\s+/).includes('allow-scripts');
}

function literalMessageFrame(play, declaration, identity, panel) {
  if (!panel || panel.messageId !== identity.messageId || panel.revision !== play.revision ||
      declaration.id !== `message-panel-${panel.panelIndex}:${panel.sourceEntryId}` ||
      !/^<iframe\b/i.test(declaration.html)) return false;
  const rules = play.displayRules?.filter(row => row.id === panel.sourceEntryId);
  if (rules?.length !== 1) return false;
  const [rule] = rules;
  return !rule.disabled && rule.enabled !== false && !rule.promptOnly &&
    htmlAuthorPanelFences(rule.replaceString ?? rule.replacement ?? '').some(row => row.html === declaration.html);
}

// Runs in the outer opaque document. Only the issued literal child may show
// notices or update its own storage. It never receives the parent's token.
function relayLiteralFrame(inner, token, relayStorage) {
  window.addEventListener('message', event => {
    const data = event.data;
    if (event.origin !== 'null' || data?.token !== inner ||
        !event.source || event.source !== document.querySelector('iframe[srcdoc]')?.contentWindow) return;
    if (data.type === 'author-notice') {
      parent.postMessage({ type: 'st.author-panel', token, kind: 'author-notice', notice: data.notice }, '*');
      return;
    }
    if (!relayStorage || data.type !== 'original-ui:storage') return;
    const { op, key, value } = data;
    if (op === 'clear' || typeof key === 'string' && (op === 'remove' || op === 'set' && typeof value === 'string'))
      parent.postMessage({ type: 'original-ui:storage', token, op, key, value }, '*');
  });
}

// Serialized into the issued outer frame. Restore the inner page before any
// author script runs, without putting the holder's storage port in the srcdoc.
function mountStoredDocument(token, html) {
  const frame = document.currentScript.previousElementSibling;
  const storage = window.__rphTakeFrameStorage?.();
  if (storage) {
    const seed = JSON.stringify(storage.read(0, 'frame')).replaceAll('<', '\\u003c');
    const init = '<script>(' + storage.install + ')(' + seed + ', edit => parent.postMessage({ token: ' +
      JSON.stringify(token) + ', edit }, "*"));</scr' + 'ipt>';
    html = html.replace(/^(?:\s*<!doctype\s+html\s*>)?/i, start => start + init);
    window.addEventListener('message', event => {
      if (event.origin !== 'null' || !frame.isConnected || event.source !== frame.contentWindow || event.data?.token !== token) return;
      const { op, key, value } = event.data.edit ?? {};
      if (op === 'clear' || typeof key === 'string' && (op === 'remove' || op === 'set' && typeof value === 'string'))
        storage.write(0, 'frame', { op, key, value });
    });
  }
  frame.srcdoc = html;
}

/** Reuse the author-state renderer, then bootstrap the established iframe execution path. */
export function buildOriginalCardUiDocument({ document: doc, declaration, snapshot, token, messages = [], networkAuthorized = false, inlineBook = true, localOnly = false, displayBindings, imageUrls, footerMedia, issuedCharacter, boundRowCharacter, onPrefixedRowDrafts, onBoundRowAppends, onScalarRowDrafts,
  commandNamespace = declaration.id, helperReadState, identity = { messageId: 'opening' }, themeMode = 'light', native = Boolean(doc.defaultView.roleplayAuthorPanels), storageEntries = {}, databaseSeed = '', readOpening = false, grouped = false, literalOpening, fixedFrame = false, highCompat = true, frameStorage }) {
  helperReadState = authorHelperProjection(helperReadState, inlineBook);
  const resources = originalUiNetworkResources({ templates: [declaration] }, doc);
  if (resources.length && !networkAuthorized && localOnly !== true && !(footerMedia && resources.every(row => row.kind === 'binary')))
    throw Object.assign(uiError('CUSTOM_UI_CAPABILITY_DENIED', '需网络授权，未批准'), { resources });
  const external = localOnly !== true && resources.length > 0 && networkAuthorized;
  const values = identity?.boundFooter ? { ...snapshot.values } : { user: '你', char: '角色', ...snapshot.values };
  // The display pass has already expanded grouped declarations. Literal
  // braces in a message capture are not author state bindings.
  const html = grouped ? declaration.html : renderAuthorStateTemplate(declaration.html, templateValues(values, declaration.rootFields),
    { preserveBindings: true, displayBindings });
  const parsed = new doc.defaultView.DOMParser().parseFromString(html, 'text/html');
  if (localOnly === true) omitRemoteTags(parsed, doc);
  displayBindings?.prepareRows?.(parsed);
  if (literalOpening !== undefined && declaration.id === 'original-opening' && html === literalOpening &&
      !external && !grouped && !declaration.script && !declaration.css) prepareLiteralInitializer(parsed);
  if (parsed.querySelector('object,embed'))
    throw uiError('ORIGINAL_UI_DEPENDENCY', '原面板的外部依赖尚未接入');
  const frames = parsed.querySelectorAll('iframe[srcdoc]');
  const childStorage = fixedFrame && highCompat && !native && !grouped && !localOnly && html === declaration.html &&
    frames.length === 1 && allowsChildScript(frames[0]);
  for (const frame of frames) {
    if (grouped) {
      prepareAuthorGroupFrame(frame, highCompat);
      continue;
    }
    const sandbox = frame.getAttribute('sandbox');
    frame.setAttribute('sandbox', sandbox === null ? 'allow-scripts' : sandbox.split(/\s+/).filter(value =>
      value && !/^(?:allow-top-navigation(?:-by-user-activation|-to-custom-protocols)?|allow-popups-to-escape-sandbox)$/i.test(value)).join(' '));
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.removeAttribute('src');
  }
  const scripts = [...parsed.querySelectorAll('script')].filter(node =>
    !node.type || /^(?:text|application)\/(?:java|ecma)script$|^module$/i.test(node.type));
  const resourceMarker = !grouped && html.includes('{{') ? deferResourceBindings(parsed, doc.defaultView.crypto) : undefined;
  const inspected = inspectOriginalUi({ templates: [declaration] }, doc, true);
  if (declaration.sourcePath && identity.localTemplate && inspected.readsVariableState)
    identity = { ...identity, readsVariableState: true };
  const localResources = [...originalUiLocalResources(parsed, doc), ...inspected.resources];
  // Keep each author script's predecessor and parent. The bridge runs against
  // the complete DOM, then replaces these inert nodes with executable scripts.
  for (const script of scripts) deferOriginalScript(script);
  const policy = parsed.createElement('meta'); policy.httpEquiv = 'Content-Security-Policy';
  const directives = { 'script-src': "'unsafe-inline'", 'style-src': "'unsafe-inline'", 'img-src': 'data: blob:', 'font-src': 'data:',
    'media-src': 'data: blob:', 'connect-src': "'none'", 'frame-src': 'about:' };
  for (const { url, directive } of native ? localResources : []) {
    const current = directives[directive];
    const absolute = new URL(url, doc.baseURI).href;
    directives[directive] = current === "'none'" ? absolute : `${current ?? ''} ${absolute}`.trim();
  }
  if (!native) { directives['script-src'] += ' data:'; directives['style-src'] += ' data:'; }
  if (!native && grouped && highCompat && frameStorage === 'group') directives['script-src'] += " 'unsafe-eval' blob:";
  policy.content = `default-src 'none'; ${Object.entries(directives).map(([key, value]) => `${key} ${value}`).join('; ')}; object-src 'none'; base-uri ${native && localResources.length ? doc.baseURI : "'none'"}; form-action 'none'`;
  parsed.head.prepend(policy);
  if (childStorage) {
    const child = frames[0], inner = doc.defaultView.crypto.randomUUID(), relay = parsed.createElement('script');
    const archived = frameStorage === 'literal';
    relay.textContent = `(${relayLiteralFrame})(${encoded(inner)},${encoded(token)},${!archived});`;
    parsed.head.append(relay);
    const storage = archived ? '' : `(${mobileFrameStorageBootstrap})(${encoded(inner)},${encoded(storageEntries)});`;
    const init = `<script>(${installAuthorNotices})(notice => parent.postMessage({ type: "author-notice", token: ${encoded(inner)}, notice }, "*"));${storage}</script>`;
    const html = child.srcdoc.replace(/^(?:\s*<!doctype\s+html\s*>)?/i, start => start + init);
    if (archived) {
      const loader = parsed.createElement('script');
      loader.textContent = `(${mountStoredDocument})(${encoded(inner)},${encoded(html)});`;
      child.removeAttribute('srcdoc');
      child.after(loader);
    } else child.srcdoc = html;
  }
  let themeAnchor = policy;
  if (native && localResources.length) {
    const base = parsed.createElement('base'); base.href = doc.baseURI; policy.after(base);
    themeAnchor = base;
  }
  const resolvedMode = resolveAuthorColorScheme(`${declaration.html ?? ''}\n${declaration.css ?? ''}`, themeMode);
  if (resolveAuthorColorScheme(`${declaration.html}\n${declaration.css}`, 'dark') === 'light') parsed.documentElement.dataset.colorSchemeLock = 'light';
  const viewport = parsed.createElement('meta'); viewport.name = 'viewport'; viewport.content = 'width=device-width,initial-scale=1'; parsed.head.append(viewport);
  const schemeMeta = parsed.createElement('meta');
  schemeMeta.name = 'color-scheme';
  schemeMeta.content = resolvedMode;
  const baseTheme = parsed.createElement('style');
  baseTheme.dataset.hostTheme = resolvedMode;
  baseTheme.textContent = iframeBaseThemeCss(resolvedMode, doc);
  themeAnchor.after(schemeMeta, baseTheme);
  const style = parsed.createElement('style');
  const css = localOnly === true ? localCss(declaration.css, doc) : declaration.css;
  style.textContent = native ? css : stabilizeIframeViewportUnits(css);
  parsed.head.append(style);
  if (footerMedia) deferFooterMedia(parsed, doc, footerMedia);
  if (!native) {
    for (const node of parsed.querySelectorAll('style,[style]')) {
      if (node.localName === 'style') node.textContent = stabilizeIframeViewportUnits(node.textContent);
      else node.setAttribute('style', stabilizeIframeViewportUnits(node.getAttribute('style')));
    }
    style.textContent = `:root{--rph-vh:${doc.defaultView.innerHeight / 100}px}` + style.textContent;
  }
  if (grouped) {
    // Keep srcdocs inert until the chat copy, siblings and action bridge exist.
    const group = parsed.createElement('template'); group.dataset.originalPanelGroup = '';
    group.content.append(...parsed.body.childNodes); parsed.body.append(group);
  }
  const bootstrap = parsed.createElement('script');
  const readApis = true;
  bootstrap.textContent = `${helperReadState ? `window.__installHelperReadApi=${installHelperReadApi.toString()};` : ''}${external && native ? `(${originalFrameStorage.toString()})(${encoded(token)});` : ''}(${originalRuntime.toString()})(${encoded(token)},${encoded(commandNamespace)},${encoded({ ...snapshot, values })},${encoded(messages)},${readApis},${external},${encoded(helperReadState) ?? 'undefined'},${encoded(identity)},${encoded(resourceMarker)},${templateValues.toString()},${encoded(declaration.rootFields)},${installAuthorNotices});${identity.scriptId && helperReadState?.context ? `(${installHelperHostContext.toString()})(${encoded(helperReadState)},${encoded(identity)},${encoded(token)});` : helperReadState ? `(${installOriginalPanelWriteApi.toString()})(${encoded(token)},${encoded(declaration.id)},${encoded(helperReadState)},${encoded(identity)});` : ''}(${panelSizeRuntime.toString()})(${encoded(token)},24000);(${iframeThemeHotUpdateRuntime.toString()})(${encoded(iframeBaseThemeCss('dark'))},${encoded(iframeBaseThemeCss('light'))});`;
  bootstrap.textContent = `(${installPanelBlobUrls.toString()})();` + bootstrap.textContent;
  if (footerMedia?.dynamic) bootstrap.textContent += '(' + installFooterRequests.toString() + ')(' + encoded(token) + ',' + installDynamicMedia.toString() + ');';
  if (footerMedia?.slots.size) bootstrap.textContent += '(' + receiveFooterMedia.toString() + ')(' + encoded(token) + ');';
  if (!native) bootstrap.textContent = `(${installPanelTextCopy.toString()})();(${installPanelMemory.toString()})(${encoded(databaseSeed == null ? undefined : token)},${encoded(databaseSeed)},${readOpening ? "'footer'" : 'null'});(${mobileFrameStorageBootstrap.toString()})(${encoded(token)},${encoded(storageEntries)},${Boolean(declaration.rootFields || declaration.sourcePath)});` + bootstrap.textContent;
  if (!footerMedia?.dynamic && !native && !localOnly && highCompat && (imageUrls === null || imageUrls?.length))
    bootstrap.textContent += '(' + observePanelImages.toString() + ')(' + encoded(token) + ',' + encoded(imageUrls) + ');';
  parsed.body.append(bootstrap);
  const facade = parsed.createElement('script');
  facade.textContent = identity.scriptId && helperReadState?.context ? ''
    : `window.__installOriginalFacade(${installAuthorFacade.toString()});`;
  const boundRowFields = identity.stFooter === true && !external && !grouped && Array.isArray(boundRowCharacter?.fields) && boundRowCharacter.fields.length
    ? boundRowCharacter.fields : undefined;
  const collectedPrefixedRows = identity.stFooter === true && identity.mainModelSnapshot === true && !external && !grouped && identity.scriptId === undefined
    ? collectPrefixedRowDrafts(parsed, declaration.displaySource) : [];
  onPrefixedRowDrafts?.(collectedPrefixedRows);
  const prefixedRowSources = collectedPrefixedRows.length ? collectedPrefixedRows : undefined;
  const collectedScalarRows = identity.stFooter === true && identity.localSlots === true && !identity.mainModelSnapshot && !external && !grouped && identity.scriptId === undefined && boundRowFields
    ? collectScalarRowDrafts(parsed, boundRowFields) : [];
  onScalarRowDrafts?.(collectedScalarRows);
  const scalarRowSources = collectedScalarRows.length ? collectedScalarRows : undefined;
  const collectedBoundRowAppends = identity.stFooter === true && identity.localSlots === true && !external && !grouped && identity.scriptId === undefined && boundRowFields
    ? collectBoundRowAppends(parsed, boundRowFields) : [];
  onBoundRowAppends?.(collectedBoundRowAppends);
  const boundRowAppendSources = collectedBoundRowAppends.length ? collectedBoundRowAppends : undefined;
  const useScalarSixth = Boolean(!prefixedRowSources && scalarRowSources);
  const sixthCreate = prefixedRowSources
    ? createPrefixedRowDraftHandler.toString()
    : (useScalarSixth ? createScalarRowDraftHandler.toString() : 'undefined');
  const sixthResolve = prefixedRowSources
    ? resolvePrefixedRowDraft.toString()
    : (useScalarSixth ? resolveScalarRowDraft.toString() : 'undefined');
  const sixthSources = prefixedRowSources
    ? encoded(prefixedRowSources)
    : (useScalarSixth ? encoded(scalarRowSources) : 'undefined');
  const pickerMode = issuedCharacter && identity.localSlots && !external && !grouped
    ? 'footer'
    : ((boundRowFields || prefixedRowSources) ? 'bound-row' : false);
  const picker = pickerMode
    ? prepareFixedPanelDraft('', undefined, token, undefined, pickerMode).install(parsed, encoded) : 'undefined';
  facade.textContent += `window.__installOriginalControls(${installOriginalIndirectControls.toString()},${picker},${boundRowFields ? createBoundRowDraftHandler.toString() : 'undefined'},${boundRowFields ? resolveBoundRowDraft.toString() : 'undefined'},${boundRowFields ? encoded(boundRowFields) : 'undefined'},${sixthCreate},${sixthResolve},${sixthSources},${boundRowAppendSources ? createBoundRowAppendHandler.toString() : 'undefined'},${boundRowAppendSources ? resolveBoundRowAppend.toString() : 'undefined'},${boundRowAppendSources ? encoded(boundRowAppendSources) : 'undefined'});`;
  const groupSandboxMode = highCompat === false ? 'strict' : 'compatible';
  const reader = issuedCharacter
    ? `(current, propose) => (${footerCharacterReader.toString()})(${encoded({ id: declaration.id, ...issuedCharacter })},${projectAuthorTemplateState.toString()},current,propose)`
    : 'undefined';
  facade.textContent += `window.__installBoundWorldbook(${installBoundWorldbookReadApi.toString()});window.__installAuthorDomProxy(${installAuthorDomProxy.toString()},${grouped},${grouped ? authorGroupBootstrap(parsed, parse, { sandboxMode: groupSandboxMode }) : 'undefined'},${reader});`;
  parsed.body.append(facade);
  if (external && native) policy.remove();
  let scriptIndex = 0;
  for (const script of scripts.filter(node => !node.hasAttribute('data-original-ui-library'))) {
    script.textContent += `\n//# sourceURL=st-author-panel-script-${++scriptIndex}.js`;
  }
  if (declaration.script) {
    const script = parsed.createElement('script'); script.textContent = declaration.script + `\n//# sourceURL=st-author-panel-script-${++scriptIndex}.js`;
    script.setAttribute('data-original-ui-inert', external || identity.scriptId !== undefined ? 'module' : '');
    script.type = 'application/x-original-ui-inert';
    if (external) script.textContent = 'await window.__originalUiLibraries;\n' + script.textContent;
    if (identity.scriptId !== undefined) {
      const record = status => `parent.postMessage({type:'st.author-panel',token:${encoded(token)},kind:'ready',scriptId:${encoded(identity.scriptId)},executionId:${encoded(token)},status:${encoded(status)}},'*');`;
      script.textContent = record('started') + '\n' + script.textContent + '\n' + record('executed');
    }
    parsed.body.append(script);
  }
  const activation = parsed.createElement('script');
  activation.textContent = `(${activateOriginalScripts.toString()})(${external ? `()=>(${(native ? externalOriginalRuntime : mobileOriginalResourceRuntime).toString()})(${encoded(token)})` : ''});`;
  parsed.body.append(activation);
  return `<!doctype html>${parsed.documentElement.outerHTML}`;
}

// Keep one window per owner document, including across a remount. Compare
// template strings directly, without serializing multi-MB srcdocs per update.
const panelHistories = new WeakMap();
function panelHistory(doc, play) {
  if (play.cardGrants?.card_iframe === false || play.authorScripts?.enabled === false) return { cache: new Map() };
  const previous = panelHistories.get(doc), scope = visualUiScopeKey(play.memoryScope);
  const rules = hiddenPanelRecords(play.displayRules), cache = new Map(), rows = play.messages ?? [];
  const key = JSON.stringify(rules.map(({ replaceString, ...metadata }) => metadata));
  const reuse = previous?.scope === scope && previous.revision === play.cardUiIdentity.cardRevision && previous.key === key &&
    rules.every((r, i) => r.replaceString === previous.rules[i].replaceString);
  if (rules.length) {
    for (const [index, row] of rows.entries()) {
      if (row.role !== 'assistant' || row.is_hidden || row.hidden) continue;
      const depth = rows.length - 1 - index, source = panelText(play, row.role, row.displayText ?? row.text);
      if (!source) continue;
      const mask = rules.map(r => Number(!(r.minDepth != null && r.minDepth >= 0 && depth < r.minDepth ||
        r.maxDepth != null && r.maxDepth >= 0 && depth > r.maxDepth))).join('');
      const old = reuse && previous.cache.get(row.messageId);
      cache.set(row.messageId, old?.source === source && old.mask === mask ? old :
        { source, mask, hidden: readHiddenPanelRecords(source, rules, depth) });
    }
  }
  const result = { key, rules, cache, scope, revision: play.cardUiIdentity.cardRevision };
  panelHistories.set(doc, result); return result;
}

export async function mountOriginalCardUi(options) {
  const value = validateOriginalUi(options.value, options.play);
  return mountIssuedTemplates({ ...options, value });
}

const sameTemplate = (a, b) => a && b && ['displaySource', 'id', 'title', 'html', 'css', 'script', 'placement', 'order', 'sourcePath'].every(key => a[key] === b[key]) &&
  JSON.stringify(a.rootFields) === JSON.stringify(b.rootFields) &&
  JSON.stringify(a.characterBinding) === JSON.stringify(b.characterBinding) &&
  Object.hasOwn(a, 'boundDocument') === Object.hasOwn(b, 'boundDocument') &&
  JSON.stringify(a.boundDocument ?? null) === JSON.stringify(b.boundDocument ?? null);

const forbiddenBoundKeys = new Set(['__proto__', 'constructor', 'prototype']);
function projectBoundFooterValues(state, paths) {
  if (!state || typeof state !== 'object' || !Array.isArray(paths) || !paths.length) {
    throw uiError('ST_FOOTER_DOCUMENT_UNAVAILABLE', '本档无法读取同版底栏页面或指定的展示值');
  }
  const projected = {};
  for (const path of paths) {
    if (typeof path !== 'string' || !path) {
      throw uiError('ST_FOOTER_DOCUMENT_UNAVAILABLE', '本档无法读取同版底栏页面或指定的展示值');
    }
    const parts = path.split('.');
    if (parts.some(key => !key || forbiddenBoundKeys.has(key) || privateKey(key))) {
      throw uiError('ST_FOOTER_DOCUMENT_UNAVAILABLE', '本档无法读取同版底栏页面或指定的展示值');
    }
    if (parts.length > 1 && Object.hasOwn(state, path)) {
      throw uiError('ST_FOOTER_DOCUMENT_UNAVAILABLE', '本档无法读取同版底栏页面或指定的展示值');
    }
    const value = readAuthorPath(state, parts);
    if (value === undefined) {
      throw uiError('ST_FOOTER_DOCUMENT_UNAVAILABLE', '本档无法读取同版底栏页面或指定的展示值');
    }
    let cursor = projected;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!Object.hasOwn(cursor, key)) cursor[key] = {};
      else if (cursor[key] === null || typeof cursor[key] !== 'object' || Array.isArray(cursor[key])) {
        throw uiError('ST_FOOTER_DOCUMENT_UNAVAILABLE', '本档无法读取同版底栏页面或指定的展示值');
      }
      cursor = cursor[key];
    }
    cursor[parts.at(-1)] = structuredClone(value);
  }
  return projected;
}

const waitAbortable = (ms, signal) => new Promise(resolve => {
  if (signal?.aborted) return resolve();
  const timer = setTimeout(() => { signal?.removeEventListener('abort', done); resolve(); }, ms);
  const done = () => { clearTimeout(timer); resolve(); };
  signal?.addEventListener('abort', done, { once: true });
});

/** One stable footer outside the disposable floor list. Ownership comes from
 * the current ST projection, never a message, an AT declaration or guest data. */
export function createStSessionTemplateMount(session, service, readPlayer) {
  let owner;
  const release = async () => {
    const previous = owner;
    if (!previous) return;
    owner = undefined;
    previous.retryAbort?.abort();
    previous.target.remove();
    await (await previous.ready)?.close();
  };
  return async function sync({ container, playSnapshot: play, localOnly, onLocalOnly, onTemplateRefreshAvailable, onFooterStateResult,
    remoteFeedback, themeMode, authRevision, onDiagnostic } = {}) {
    const issued = play?.stShellState?.compiled?.sessionTemplate;
    if (!issued || !container?.isConnected) return release();
    const isMainModelSnapshot = issued.displaySource === 'main-model-snapshot/v1';
    if (issued.displaySource !== undefined && !isMainModelSnapshot) return release();
    if (isMainModelSnapshot && (Object.hasOwn(issued, 'rootFields') || Object.hasOwn(issued, 'characterBinding') ||
        Object.hasOwn(issued, 'boundDocument'))) return release();
    const effectiveLocalOnly = isMainModelSnapshot ? false : localOnly;
    const effectiveOnLocalOnly = isMainModelSnapshot ? undefined : onLocalOnly;
    const card = play.cardUiIdentity, scope = play.memoryScope, key = visualUiScopeKey(scope);
    if (play.runtimeId !== 'sillytavern' || !['runtimeId', 'workId', 'sessionId'].every(k => play[k] === scope[k]) ||
        play.cardGrants?.card_iframe === false || play.authorScripts?.enabled === false) return release();
    const hasBoundDoc = Object.hasOwn(issued, 'boundDocument');
    if (hasBoundDoc && (typeof issued.boundDocument?.ticket !== 'string' || !issued.boundDocument.ticket)) {
      await release();
      onDiagnostic?.(uiError('CUSTOM_UI_CAPABILITY_DENIED', '当前底栏未获准装配'));
      return;
    }
    const grantGeneration = session.footerGrantGeneration;
    const owns = () => key === visualUiScopeKey(session.scope) && sameCard(card, session.cardIdentity) &&
      session.compiled?.cardUi?.iframe === true && session.compiled.authorScripts?.enabled === true &&
      issued.placement === 'bottom' &&
      sameTemplate(session.compiled.sessionTemplate, issued) &&
      (!isMainModelSnapshot || (play.cardCapabilities?.defaultSandbox === true &&
        play.cardCapabilities?.states?.card_iframe === 'allowed' &&
        play.cardCapabilities?.states?.panel_dynamic_code === 'allowed' &&
        session.footerGrantGeneration === grantGeneration)) &&
      (!hasBoundDoc || session.footerGrantGeneration === grantGeneration);
    if (!owns()) return release();
    validateRootFields(issued, true);
    // Do not retain the chat, message variables or AT Helper projections in the footer.
    const revision = play.stShellState.snapshot.revision;
    const program = session.openingProgram;
    const resourceEpoch = play.cardCapabilities?.resourceEpoch;
    const highCompat = play.cardCapabilities?.defaultSandbox !== false && play.stCompat?.defaultSandbox !== false &&
      (play.cardCapabilities?.defaultSandbox === true || play.stCompat?.defaultSandbox === true);
    const opening = program && highCompat && play.stShellState.display?.find(row => row.id === 'opening')?.authorPanel;
    if (owner && (owner.target.parentNode === container || (owner.fetchingBound && owner.container === container && owner.revision === revision)) && owner.key === key && sameCard(owner.card, card) &&
        sameTemplate(owner.issued, issued) && owner.localOnly === effectiveLocalOnly && owner.authRevision === authRevision &&
        owner.program === program && owner.highCompat === highCompat && owner.resourceEpoch === resourceEpoch &&
        (!hasBoundDoc && !isMainModelSnapshot && !owner.scalarRowDraft || owner.grantGeneration === grantGeneration)) {
      const current = owner;
      current.offerRefresh = onTemplateRefreshAvailable;
      current.onResult = onFooterStateResult;
      if (current.themeMode !== themeMode) {
        current.themeMode = themeMode;
        const handle = await current.ready;
        if (owner !== current || current.themeMode !== themeMode) return;
        handle?.updateTheme(themeMode);
      }
      if (current.fetchingBound && current.revision === revision) {
        await current.ready;
        return;
      }
      if (current.revision === revision) {
        const snapshot = session.readPublicSnapshot();
        if (snapshot.revision === revision) {
          const handle = await current.ready;
          if (current === owner && current.revision === revision) {
            handle?.checkPendingAppend?.({ memoryScope: scope, cardUiIdentity: card, snapshot });
          }
        }
        return;
      }
      const snapshot = session.readPublicSnapshot();
      if (snapshot.revision !== revision) return;
      current.revision = revision;
      const handle = await current.ready;
      if (current === owner && current.revision === revision) await handle?.publish({ memoryScope: scope, cardUiIdentity: card, snapshot });
      return;
    }
    const snapshot = session.readPublicSnapshot();
    if (snapshot.revision !== revision) return;
    const closing = release();
    const doc = container.ownerDocument, target = doc.createElement('section');
    target.dataset.stSessionTemplate = issued.id;
    const retryAbort = hasBoundDoc ? new (doc.defaultView?.AbortController ?? AbortController)() : undefined;
    const current = { container, target, key, card, issued, revision, localOnly: effectiveLocalOnly, authRevision, themeMode, program, highCompat, resourceEpoch,
      grantGeneration, scalarRowDraft: false, retryAbort, fetchingBound: hasBoundDoc, offerRefresh: onTemplateRefreshAvailable, onResult: onFooterStateResult };
    owner = current;
    const readyToMount = () => owner === current && container.isConnected && owns() && (!current.scalarRowDraft || session.footerGrantGeneration === grantGeneration);
    const active = () => owner === current && target.isConnected && owns() && (!current.scalarRowDraft || session.footerGrantGeneration === grantGeneration);
    current.ready = closing.then(async () => {
      if (!readyToMount()) { current.fetchingBound = false; return; }
      let boundDocument;
      if (hasBoundDoc) {
        const backoffs = [40, 80, 120, 150, 150, 150, 150, 150, 150, 150];
        let attempt = 0;
        while (true) {
          if (!readyToMount() || retryAbort.signal.aborted) { current.fetchingBound = false; return; }
          try {
            boundDocument = await session.readFooterDocument(issued);
            break;
          } catch (error) {
            if (error?.code === 'TURN_BUSY' && attempt < backoffs.length && readyToMount() && !retryAbort.signal.aborted) {
              await waitAbortable(backoffs[attempt++], retryAbort.signal);
              continue;
            }
            current.fetchingBound = false;
            if (owner === current) {
              owner = undefined;
              target.remove();
              onDiagnostic?.(error);
            }
            return;
          }
        }
        current.fetchingBound = false;
        if (!readyToMount() || session.readPublicSnapshot().revision !== revision) {
          if (owner === current) {
            owner = undefined;
            target.remove();
          }
          return;
        }
      }
      container.append(target);
      return mountIssuedTemplates({ document: doc, target, play: { memoryScope: scope, cardUiIdentity: card, snapshot }, value: { scope, templates: [issued] },
        networkAuthorization: { card, service }, localOnly: effectiveLocalOnly, remoteFeedback, onLocalOnly: effectiveOnLocalOnly && (() => { if (active()) effectiveOnLocalOnly(); }), themeMode, onDiagnostic },
      { active, session, opening, program, highCompat, readPlayer, boundDocument,
        onScalarRowDraft: () => { current.scalarRowDraft = true; },
        onBoundInvalid: error => {
          if (owner === current) {
            owner = undefined;
            target.remove();
          }
          onDiagnostic?.(error);
        },
        get offerRefresh() { return current.offerRefresh; },
        get onResult() { return current.onResult; } });
    });
    await current.ready;
  };
}

async function mountIssuedTemplates({ document: doc, target, value, play, dispatch, networkAuthorization, localOnly = false, onLocalOnly, remoteFeedback, onDiagnostic: receiveDiagnostic, scriptIdentity, onExecution = () => {}, themeMode = 'light', groupedIds = new Set(), messagePanels, stStage }, st) {
  const onDiagnostic = receiveDiagnostic ?? (() => {});
  const reportPanel = (notice, error, declaration, scriptIndex) => {
    const diagnostic = Object.assign(new Error(error.message, { cause: error }), {
      code: error.code ?? 'ORIGINAL_UI_RENDER', category: notice.dataset.panelErrorCategory, title: declaration.title, templateId: declaration.id,
      summary: notice.firstChild?.textContent, scriptIndex,
      ...(error.message && { items: [error.message] })
    });
    publishPanelDiagnostic(notice, (remoteFeedback === 'diagnostic' || notice.dataset.panelState === 'failed') ? diagnostic : error, receiveDiagnostic, remoteFeedback);
  };
  const boundFooter = st?.boundDocument;
  const effectiveDeclarationOf = raw => boundFooter
    ? { ...raw, html: boundFooter.html, script: '', rootFields: undefined, characterBinding: undefined, boundDocument: undefined }
    : raw;
  const snapshotOf = next => {
    const raw = st ? { revision: next.snapshot.revision, values: next.snapshot.state } : next.visualUi.snapshot;
    return boundFooter ? { revision: raw.revision, values: projectBoundFooterValues(raw.values, boundFooter.paths) } : raw;
  };
  let projection = snapshotOf(play), subscriber, retired = false;
  const card = play.cardUiIdentity && { ...play.cardUiIdentity }, service = networkAuthorization?.service;
  const rooted = st ? [] : value.templates.filter(row => row.rootFields || row.sourcePath);
  const scoped = !st && play.originalUi?.templateProtocol?.namespaced === true;
  let latestRevision = projection.revision;
  const checkRoots = next => {
    if (scoped) {
      if (!sameCard(card, next.cardUiIdentity) || !next.originalUi?.templateProtocol?.namespaced ||
          visualUiScopeKey(next.originalUi.scope) !== visualUiScopeKey(value.scope) ||
          visualUiScopeKey(next.visualUi?.snapshot?.scope) !== visualUiScopeKey(value.scope) ||
          String(next.visualUi.snapshot.revision) !== next.revision) throw uiError('ORIGINAL_UI_SCOPE', '原面板的保存头已变化');
      checkTemplateProtocol(next.originalUi, next);
    }
    if (!rooted.length) return;
    if (scriptIdentity || !sameCard(card, next.cardUiIdentity) || !next.originalUi ||
        visualUiScopeKey(next.originalUi.scope) !== visualUiScopeKey(value.scope) ||
        rooted.some(row => groupedIds.has(row.id) || !sameTemplate(row, next.originalUi.templates.find(t => t.id === row.id))))
      throw uiError('ORIGINAL_UI_SCOPE', '原面板的作品或变量来源已变化，请重新打开');
  };
  checkRoots(play);
  const readAccess = async next => {
    if (!sameCard(card, next.cardUiIdentity) || !sameCard(card, networkAuthorization?.card) ||
        !['workspaceId', 'runtimeId', 'workId'].every(key => card[key] === value.scope[key]) || typeof service?.read !== 'function' ||
        next.cardGrants?.card_iframe === false || next.authorScripts?.enabled === false) return {};
    const result = await service.read({ card });
    if (!sameCard(result?.card, card)) throw uiError('CUSTOM_UI_CAPABILITY_STALE', '授权回执不属于当前作品卡版本');
    if (st && (!st.active() || result.grants?.card_iframe !== true))
      throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '底栏已关闭或作品授权已失效');
    return result;
  };
  const allowed = (receipt, resources) => resources.every(row => canLoadCardResource(receipt, row.kind, row.url));
  const assertMainModelGrant = access => {
    if (!st?.active() || access.cardCapabilities?.defaultSandbox !== true ||
        access.cardCapabilities?.states?.card_iframe !== 'allowed' ||
        access.cardCapabilities?.states?.panel_dynamic_code !== 'allowed')
      throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '原面板授权已失效，请重新授权后打开');
  };
  const requireGrant = async (next, resources, localSlots = false, mainModelSnapshot = false) => {
    const access = await readAccess(next);
    if (access.grants?.card_iframe !== true || resources && !allowed(access, resources) ||
        localSlots && access.cardCapabilities?.states?.panel_dynamic_code !== 'allowed' ||
        boundFooter && access.cardCapabilities?.states && access.cardCapabilities.states.panel_dynamic_code !== 'allowed')
      throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '原面板授权已失效，请重新授权后打开');
    if (mainModelSnapshot) assertMainModelGrant(access);
  };
  const state = createStateSubscription({ scope: value.scope, publicFields: 'host-projected',
    readSnapshot: () => ({ revision: projection.revision, state: projection.values }),
    subscribeState: fn => { subscriber = fn; return () => { subscriber = null; }; } });
  await state.connect();
  const mounts = [];
  let recoveredOpening = false;
  // A hidden-binding refresh repeats the same initialization, not a new visit.
  // Keep its input local to this template and owner, never across a scope change.
  const bootSeeds = new Map();
  const bridge = !st && createControlledActionBridge({ scope: value.scope, actions: [ORIGINAL_UI_ACTION], readRevision: () => state.getSnapshot().revision,
    assertAccess: request => mounts.find(row => row.id === request.payload.templateId)?.check(play) ?? false,
    dispatch, preserveErrors: true, onDiagnostic });
  if (!mobileStorage.has(doc)) mobileStorage.set(doc, new Map());
  const stores = mobileStorage.get(doc), scopeKey = visualUiScopeKey(value.scope);
  if (!stores.has(scopeKey)) stores.set(scopeKey, createScopedMobileFrameStorageStore());
  const storage = stores.get(scopeKey);
  const messagesOf = (next, grouped) => {
    if (st) return []; // A character footer binds the current public state, not a floor or a copy of the chat.
    const history = grouped && panelHistory(doc, next);
    return [...(next.messages ?? []).map(({ messageId, role, text }) => {
      const records = grouped && history.cache.get(messageId)?.hidden;
      return { messageId, role, text: panelText(next, role, text), ...(records?.length ? { records } : {}) };
    }), ...(next.temporaryNarrative?.state === 'running' ? [{ messageId: `temporary-${next.temporaryNarrative.runId}`,
      role: 'assistant', text: panelText(next, 'assistant', next.temporaryNarrative.text, true) }] : [])];
  };
  const mountTemplate = async (declaration, anchor) => {
    const loading = scriptIdentity ? null : panelLoading(target);
    try {
      const mount = await prepareTemplate(declaration, anchor, loading);
      if (!mount.iframe) loading?.finish();
      return mount;
    } catch (error) { loading?.finish(); throw error; }
  };
  const prepareTemplate = async (rawDeclaration, anchor, loading) => {
    const declaration = effectiveDeclarationOf(rawDeclaration);
    const append = node => anchor.before(node);
    const grouped = groupedIds.has(declaration.id);
    let highCompat = play?.cardCapabilities?.defaultSandbox !== false && play?.stCompat?.defaultSandbox !== false;
    const isMainModelSnapshot = Boolean(st && declaration.displaySource === 'main-model-snapshot/v1');
    const trackBindings = !!(declaration.rootFields || declaration.sourcePath);
    const snapshotForPanel = () => panelSnapshot(play, declaration, state.getSnapshot());
    const bindings = !grouped && !scriptIdentity ? templateBindings(declaration.rootFields, { trackLeafValues: isMainModelSnapshot }) : undefined;
    // Informational inventory belongs to the host's diagnostics, never to the story.
    // An empty list retires just this template's previous inventory.
    const inventories = new Map();
    const inventory = (code, summary, items) => {
      const previous = inventories.get(code) ?? [];
      if (items.length === previous.length && items.every((item, i) => item === previous[i])) return;
      if (items.length) inventories.set(code, items); else inventories.delete(code);
      try {
        onDiagnostic({ code, severity: 'info', title: declaration.title, templateId: declaration.id,
          messageId: identity.messageId, summary: items.length ? summary : '', items: [...items] });
      } catch { /* A diagnostic consumer cannot interrupt the author document. */ }
    };
    const showMissing = () => {
      const missing = bindings?.missing ?? [];
      inventory('ORIGINAL_UI_MISSING_FIELDS', `${missing.length} 项内容暂无数据`, missing);
    };
    const token = doc.defaultView.crypto.randomUUID();
    const requestScope = doc.defaultView.crypto.randomUUID();
    let native, mobile = false, documentReady = false, hasUnfinishedEdit = false, staleRevision = false, viewportShell, mobileLease, frameLease;
    let footerFullscreen = false, shellWrapper = null;
    const footerOverlayTray = doc.createElement('div');
    footerOverlayTray.dataset.rphFooterOverlayTray = 'true';
    footerOverlayTray.dataset.rphFooterMount = requestScope;
    const ensureFooterOverlayTray = () => {
      if (!footerOverlayTray.isConnected) append(footerOverlayTray);
    };
    const isFooterFullscreenActive = () => Boolean(footerFullscreen && !disposed && !retired &&
      viewportShell?.element?.isConnected && viewportShell.element.dataset.fullscreen === 'true');
    const syncFooterOverlayTray = () => {
      const hasVisibleOverlayChild = Array.from(footerOverlayTray.children).some(c =>
        !c.hidden && (c.childElementCount > 0 || String(c.textContent || '').trim().length > 0));
      if (isFooterFullscreenActive() && hasVisibleOverlayChild) footerOverlayTray.dataset.rphFooterFullscreenActive = 'true';
      else delete footerOverlayTray.dataset.rphFooterFullscreenActive;
    };
    const bindFooterOverlay = (node, role) => {
      if (!node) return;
      if (role) node.dataset.rphFooterOverlay = role;
      node.dataset.rphFooterMount = requestScope;
      if (isFooterFullscreenActive()) node.dataset.rphFooterFullscreenActive = 'true';
      else delete node.dataset.rphFooterFullscreenActive;
      syncFooterOverlayTray();
    };
    const syncFooterOverlayMarkers = () => {
      if (shellWrapper) {
        shellWrapper.dataset.rphFooterMount = requestScope;
        if (isFooterFullscreenActive()) shellWrapper.dataset.rphFooterFullscreenActive = 'true';
        else delete shellWrapper.dataset.rphFooterFullscreenActive;
      }
      bindFooterOverlay(lineReview?.control, 'draft-offer');
      bindFooterOverlay(draftRecovery?.el, 'recovery');
      bindFooterOverlay(renderNotice, 'feedback');
      bindFooterOverlay(draftNotice, 'feedback');
      syncFooterOverlayTray();
    };
    const messageElement = target.closest('[data-message-id],[data-msg-id]');
    const identity = scriptIdentity ?? { messageId: messageElement?.dataset.messageId ?? messageElement?.dataset.msgId ?? 'opening',
      ...(declaration.sourcePath && { localTemplate: true }) };
    const storageScope = [value.scope, declaration.id, identity];
    const sizing = panelSizing(doc, ['template', scopeKey, declaration.id, identity.messageId], target);
    const authorDocument = new doc.defaultView.DOMParser().parseFromString(declaration.html, 'text/html');
    const elements = [...authorDocument.body.children];
    const hiddenFrameOnly = elements.length === 1 && elements[0].localName === 'iframe' &&
      (elements[0].hidden || elements[0].style.display === 'none' ||
        parseFloat(elements[0].style.width || elements[0].getAttribute('width')) === 0 &&
        parseFloat(elements[0].style.height || elements[0].getAttribute('height')) === 0) &&
      ![...authorDocument.body.childNodes].some(node => node.nodeType === 3 && node.textContent.trim());
    const hasBootScript = Boolean(declaration.script.trim()) || [...authorDocument.scripts].some(node =>
      !node.hasAttribute('data-original-ui-library') && (!node.type || /^(?:text|application)\/(?:java|ecma)script$|^module$/i.test(node.type)));
    const hasAuthorScript = hasBootScript || Boolean(authorDocument.querySelector('iframe[srcdoc],[onclick]'));
    const issuedCharacter = st?.highCompat && hasAuthorScript ? declaration.characterBinding : undefined;
    let staticResources, draftOptions = [];
    const staticDocument = snapshot => {
      bindings?.reset();
      const values = templateValues(snapshot.values, declaration.rootFields);
      const html = grouped ? declaration.html : renderAuthorStateTemplate(declaration.html, { user: '你', char: '角色', ...values }, { displayBindings: bindings });
      const parsed = new doc.defaultView.DOMParser().parseFromString(html, 'text/html');
      if (localOnly === true) omitRemoteTags(parsed, doc);
      const choiceControls = [...parsed.querySelectorAll('*')].filter(node =>
        [...node.attributes].some(attr => /^data-choice(?:-|$)/.test(attr.name)));
      for (const node of new Set([...parsed.querySelectorAll('button,[onclick],[data-slash]'), ...choiceControls])) {
        const attributes = Object.fromEntries([...node.attributes].map(attr => [attr.name, attr.value]));
        const plan = staticDisplayControlAction({ attributes, source: node.getAttribute('onclick') });
        if (plan?.kind !== 'draft') continue;
        const label = node.cloneNode(true); label.querySelectorAll('script,style,template,noscript').forEach(child => child.remove());
        const action = resolveStaticDisplayPlan(plan, { element: label });
        if (action?.kind !== 'draft') continue;
        node.dataset.displayAction = 'fill-draft'; node.dataset.displayFillText = action.text;
      }
      const safe = sanitizeDisplayHtml(parsed.documentElement.outerHTML);
      draftOptions = staticDisplayDraftOptions(doc, safe.html);
      const css = localOnly === true ? localCss(declaration.css, doc) : declaration.css;
      const render = html => buildStaticDisplayDocument({ document: doc, html, css: [safe.css, css].join('\n'), nonce: token, token, themeMode,
        authorSource: `${declaration.html}\n${declaration.css}` });
      if (localOnly === true || !safe.html.includes('data-display-image-url=')) return render(safe.html);
      return prepareStaticDisplayImages({ document: doc, html: safe.html, play, networkAuthorization }).then(async next => {
        await staticResources?.close(); staticResources = next; return render(next.html);
      });
    };
    let source, resource, requestResource, preparingResources, database, skipped = [];
    let bootSnapshot, openingAsset, images, footerMedia, mediaChannel, submitted = false;
    let bootWrites, bootClosed = false, storageTail, localSlots = false, boundRowDraftEnabled = false, boundRowFields = null, prefixedRowDraftEnabled = false, prefixedRowSources = null, boundRowAppendEnabled = false, boundRowAppendSources = null, scalarRowDraftEnabled = false, scalarRowSources = null, refreshOffer;
    try {
      const access = await readAccess(play);
      const grants = access.grants ?? {};
      if (st && grants.card_iframe !== true) throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '底栏未获当前作品授权');
      if (isMainModelSnapshot) {
        assertMainModelGrant(access);
        if (originalUiNetworkResources({ templates: [declaration] }, doc).length > 0)
          throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '主模型底栏未满足默认隔离与脚本授权，已拒绝退回静态显示');
      }
      native = grants.card_iframe === true && doc.defaultView.roleplayAuthorPanels;
      mobile = !native && grants.card_iframe === true;
      if (isMainModelSnapshot && !(native || mobile))
        throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '主模型底栏需要隔离执行环境');
      const resources = originalUiNetworkResources({ templates: [declaration] }, doc);
      const networkAuthorized = !st && localOnly !== true && resources.length > 0 && allowed(access, resources);
      const capabilities = access.cardCapabilities;
      const dynamic = !!issuedCharacter && !grouped && !scriptIdentity && !localOnly &&
        declaration.placement === 'bottom' && typeof service?.loadPanelResource === 'function' &&
        capabilities?.externalAccess?.effectiveMode === 'public' && typeof capabilities.resourceEpoch === 'string' &&
        capabilities.states?.panel_dynamic_code === 'allowed' && capabilities.states.static_media === 'allowed';
      if (localOnly === true) skipped = resources;
      else if (st?.highCompat && (resources.length || dynamic) && resources.every(row => row.kind === 'binary')) {
        const declared = new Set();
        for (const row of resources) {
          if (service.loadPanelResource && allowed(access, [row]) && row.url.startsWith('https://') &&
              URL.canParse(row.url) && !/[{}<>\\]|\$(?:\d|&|`|')/.test(row.url)) declared.add(row.url);
          else skipped.push(row);
        }
        footerMedia = { declared, slots: new Map(), styles: new Set(), dynamic };
      }
      else if (st && resources.length) throw Object.assign(uiError('ST_TEMPLATE_LOCAL_ONLY', '底栏需要外部资源，部分功能暂不可用。'), { resources });
      else if ((native || mobile) && resources.length && !networkAuthorized) throw Object.assign(uiError('CUSTOM_UI_CAPABILITY_DENIED', '需网络授权，未批准'), { resources });
      const rule = declaration.id === 'original-opening' ? literalOpeningRule(play) : undefined;
      const literalOpening = rule?.replaceString ?? rule?.replacement;
      if (st && mobile) database = panelDatabase(st.session, doc.defaultView, 'footer', -1, declaration.id);
      if (!dynamic && mobile && !localOnly && st?.opening && service.loadPanelResource)
        images = footerImages(st, declaration.id, card, value.scope, service.loadPanelResource,
          () => openingAsset?.programRead(), () => requireGrant(play, [{ kind: 'image' }]), onDiagnostic);
      const messagePanel = messagePanels?.get(declaration.id);
      const fixedFrame = grants.card_iframe === true && !st && !grouped && !localOnly && literalMessageFrame(play, declaration, identity, messagePanel);
      const carrier = doc.defaultView.RPH02StageFrames;
      const kind = grouped ? 'group' : fixedFrame && elements.length === 1 && allowsChildScript(elements[0]) ? 'literal' : null;
      if (kind && !st && grants.card_iframe === true && highCompat && !localOnly && messagePanel?.messageId === identity.messageId &&
          play.cardSourceFamily === 'legacy-workshop' && typeof stStage?.prepareFrame === 'function' && typeof carrier?.mount === 'function') {
        const binding = buildStageBinding(play);
        if (!binding || messagePanel.revision !== play.revision) throw uiError('ST_STAGE_APP_STALE', '请重新打开当前存档');
        const { messageId, panelIndex, sourceEntryId } = messagePanel;
        frameLease = await stStage.prepareFrame({ ...binding, messageId, panelIndex, sourceEntryId });
        highCompat = compatibleChildFrame(frameLease, kind);
        // The archive-bound stage, not an ephemeral desktop guest, owns this page.
        native = null;
        mobile = true;
      }
      if (!st && mobile && !localOnly && !grouped && declaration.placement === 'message' &&
          play.cardCapabilities?.defaultSandbox === true && messagePanel?.messageId && messagePanel.revision === play.revision &&
          service.prepareOriginalUi && service.releaseOriginalUi && declaration.html.includes('https://')) {
        images = messageImages({ doc, service, card, scope: value.scope, messagePanel,
          current: () => !retired && target.isConnected && messagePanel.revision === play.revision && sameCard(card, play.cardUiIdentity),
          authorize: () => requireGrant(play, [{ kind: 'image' }]) });
      }
      const initial = snapshotForPanel();
      if ((st || trackBindings) && hasBootScript && (native || mobile)) bootSnapshot = initial;
      if (isMainModelSnapshot && !bootSnapshot) bootSnapshot = initial;
      // characterBinding comes from the host's unique original declaration,
      // never from a lookalike message frame or a script's parent reference.
      localSlots = Boolean(!isMainModelSnapshot && st?.highCompat && issuedCharacter && bootSnapshot && !grouped && !scriptIdentity &&
        declaration.placement === 'bottom' && !networkAuthorized && access.cardCapabilities?.states?.panel_dynamic_code === 'allowed');
      const boundRowCharacter = !isMainModelSnapshot && st?.highCompat && !grouped && !scriptIdentity &&
        declaration.placement === 'bottom' && !networkAuthorized &&
        access.cardCapabilities?.states?.panel_dynamic_code === 'allowed' &&
        Array.isArray(declaration.characterBinding?.fields) && declaration.characterBinding.fields.length
        ? declaration.characterBinding : undefined;
      boundRowFields = boundRowCharacter ? [...boundRowCharacter.fields] : null;
      boundRowDraftEnabled = Boolean(boundRowFields && (native || mobile));
      if (bootSnapshot && mobile && !st?.session.openingProgram) {
        bootWrites = new Set();
        storageTail = Promise.resolve();
        if (!bootSeeds.has(declaration.id)) bootSeeds.set(declaration.id, storage.read(storageScope));
      }
      source = native || mobile ? buildOriginalCardUiDocument({ document: doc, declaration, snapshot: initial, token, grouped, messages: messagesOf(play, grouped), networkAuthorized, localOnly, displayBindings: bindings, highCompat,
        fixedFrame, frameStorage: frameLease?.frameStorage, footerMedia, issuedCharacter, boundRowCharacter,
        onPrefixedRowDrafts: isMainModelSnapshot && !grouped && !scriptIdentity && !networkAuthorized && declaration.placement === 'bottom'
          ? rows => { prefixedRowSources = rows?.length ? rows : null; } : undefined,
        onBoundRowAppends: localSlots && boundRowFields && !grouped && !scriptIdentity && !networkAuthorized && declaration.placement === 'bottom'
          ? rows => { boundRowAppendSources = rows?.length ? rows : null; } : undefined,
        onScalarRowDrafts: localSlots && boundRowFields && !isMainModelSnapshot && !grouped && !scriptIdentity && !networkAuthorized && declaration.placement === 'bottom'
          ? rows => { scalarRowSources = rows?.length ? rows : null; } : undefined,
        helperReadState: panelHelper(play, declaration), inlineBook: false, identity: st && (bootSnapshot || boundRowDraftEnabled) ? {
          ...identity, stFooter: true, ...(boundFooter && { boundFooter: true }), ...(isMainModelSnapshot && { mainModelSnapshot: true }), characterFooter: !!issuedCharacter, localSlots, trackBootStorage: !!bootWrites && !declaration.rootFields,
        } : (boundFooter ? { ...identity, boundFooter: true } : identity), themeMode, native: Boolean(native), databaseSeed: database?.seed ?? null,
        imageUrls: images && (images.urls ? [...images.urls] : null), readOpening: st && mobile && st.session.openingProgram?.footer === declaration.id, storageEntries: bootWrites ? bootSeeds.get(declaration.id) : storage.read(storageScope), literalOpening })
        : await staticDocument(initial);
      prefixedRowDraftEnabled = Boolean(isMainModelSnapshot && prefixedRowSources?.length && (native || mobile));
      boundRowAppendEnabled = Boolean(localSlots && boundRowDraftEnabled && boundRowAppendSources?.length && (native || mobile));
      scalarRowDraftEnabled = Boolean(localSlots && boundRowDraftEnabled && !isMainModelSnapshot && scalarRowSources?.length && (native || mobile));
      if (scalarRowDraftEnabled) {
        st?.onScalarRowDraft?.();
        if (st && !st.active()) throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '底栏已关闭或作品授权已失效');
      }
      if (isMainModelSnapshot) bindings?.captureLeaves(initial);
      if (footerMedia && (dynamic || footerMedia.slots.size)) {
        const assets = [...footerMedia.slots.keys()].map(url => ({ kind: 'binary', url }));
        mediaChannel = panelResourceChannel({ panel: { cardTitle: declaration.title, resources: assets },
          binding: { card, scope: value.scope, templateId: declaration.id }, publicMedia: dynamic,
          loadPanelResource: service.loadPanelResource,
          check: async (kind, url) => {
            const receipt = await readAccess(play);
            const latest = receipt.cardCapabilities;
            if (!allowed(receipt, [{ kind, url }]) || latest?.resourceEpoch !== capabilities?.resourceEpoch ||
                dynamic && (latest.externalAccess?.effectiveMode !== 'public' || latest.states.panel_dynamic_code !== 'allowed'))
              throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '本次底栏的素材授权已变化。');
          },
          onDiagnostic: notice => onDiagnostic({ ...notice, templateId: declaration.id }) });
      }
      if (networkAuthorized && (native || mobile)) {
        preparingResources = resources;
        if (typeof networkAuthorization.service.prepareOriginalUi !== 'function')
          throw uiError('ORIGINAL_UI_RESOURCE_HOST', '宿主未提供外置原面板资源加载接口');
        resource = await networkAuthorization.service.prepareOriginalUi({ card: play.cardUiIdentity, scope: value.scope, document: source });
        if (mobile) {
          requestResource = async (url, kind) => {
            await requireGrant(play, preparingResources);
            const route = new URL(resource.url, doc.baseURI);
            const requested = new URL(url, doc.baseURI);
            if (requested.origin === route.origin && requested.pathname === route.pathname && requested.searchParams.get('originalUi') === route.searchParams.get('originalUi')) {
              route.searchParams.set('url', requested.searchParams.get('url')); route.searchParams.set('kind', kind);
            } else { route.searchParams.set('url', requested.href); route.searchParams.set('kind', kind); }
            const response = await doc.defaultView.fetch(route.href, { credentials: 'same-origin' });
            if (!response.ok) { const detail = await response.json(); throw Object.assign(new Error(detail.error.message), detail.error); }
            let binary = ''; for (const byte of new Uint8Array(await response.arrayBuffer())) binary += String.fromCharCode(byte);
            return { status: response.status, type: response.headers.get('content-type') ?? '', base64: btoa(binary) };
          };
          source = await inlineMobileOriginalResources(doc, source, requestResource);
        }
      }
    }
    catch (cause) {
      if (resource) await service.releaseOriginalUi({ card, resourceId: resource.resourceId });
      let error = cause.code === 'ST_AUTHOR_STATE_BINDING' ? uiError('ORIGINAL_UI_BINDING', cause.message) : cause;
      const invalidBinding = /^(?:CUSTOM_UI_(?:CAPABILITY_|CARD_IDENTITY|SCOPE_|RETIRED)|PLAY_SCOPE_|ORIGINAL_UI_(?:SCOPE|BINDING|DECLARATION|RESOURCE_CLOSED))/.test(error.code);
      if (preparingResources && !invalidBinding && !error.aborted && error.name !== 'AbortError') {
        try {
          await requireGrant(play, preparingResources);
          error = Object.assign(new Error('外部依赖加载失败，部分功能可能不可用。', { cause }),
            { code: error.code ?? 'ORIGINAL_UI_RESOURCE_FETCH', resources: preparingResources });
        } catch (accessError) { error = accessError; }
      }

      // 产品游玩页在卡内诊断中管理远程依赖，设置仍可切换仅本地模板。
      if (error.resources?.length && typeof onLocalOnly === 'function' && remoteFeedback === 'diagnostic') {
        onDiagnostic(error);
        return { remove() {} };
      }
      const notice = doc.createElement('div');
      if (error.resources) notice.dataset.originalUiNetwork = error.code === 'CUSTOM_UI_CAPABILITY_DENIED' ? 'unapproved' : 'dependency-missing';
      panelFeedback(notice, error, { title: declaration.title, remoteFeedback,
        onLocalOnly: localOnly !== true && typeof onLocalOnly === 'function' ? () => { if (!retired) onLocalOnly(); } : undefined });
      reportPanel(notice, error, declaration);
      append(notice);
      return { remove: () => notice.remove() };
    }
    let iframe, lease, removeNativeListener = () => {};
    const makeFrame = () => {
      const frame = doc.createElement(native ? 'webview' : 'iframe'); frame.title = declaration.title; frame.dataset.originalTemplate = declaration.id;
      if (!native) { frame.setAttribute('sandbox', 'allow-scripts'); frame.setAttribute('referrerpolicy', 'no-referrer'); }
      const frameScheme = resolveAuthorColorScheme(`${declaration.html ?? ''}\n${declaration.css ?? ''}`, themeMode);
      if (resolveAuthorColorScheme(`${declaration.html}\n${declaration.css}`, 'dark') === 'light') frame.dataset.colorSchemeLock = 'light';
      frame.style.cssText = `display:${native ? 'flex' : 'block'};width:100%;border:0;height:${sizing.initial}px;background:transparent;color-scheme:${frameScheme}`;
      if (hiddenFrameOnly) { frame.hidden = true; frame.style.display = 'none'; }
      return frame;
    };
    const localForms = grouped ? highCompat : /<form\b/i.test(declaration.html);
    const requireMountGrant = (next = play, resources = preparingResources) =>
      requireGrant(next, resources, localSlots, isMainModelSnapshot);
    const mountDocument = async (document, prepared) => {
      if (native || mobile) await requireMountGrant(play, preparingResources);
      if (!native) { iframe ??= makeFrame();
        if (mobile) mobileLease = createMobileIframeAuthorLease({ iframe, token, html: document, localForms,
          stageMount: frameLease ? (el, html) => doc.defaultView.RPH02StageFrames.mount(el, frameLease, html) : null,
          onFixedDraft: (localSlots || boundRowDraftEnabled || prefixedRowDraftEnabled) ? receiveSelection : undefined,
          onMessage: data => receive(data), onDiagnostic });
        else iframe.srcdoc = document;
        return; }
      const next = await native.create({ enabled: true, token, localForms, html: document, resourceUrl: prepared?.url,
        ...(scriptIdentity ? { lifecycle: 'helper' } : {}) });
      try { await requireMountGrant(play, preparingResources); }
      catch (error) { await native.release(next.leaseId); throw error; }
      const frame = makeFrame(); frame.setAttribute('partition', next.partition); frame.setAttribute('src', next.src);
      const previous = lease; lease = next;
      if (iframe) iframe.replaceWith(frame); iframe = frame;
      if (previous) await native.release(previous.leaseId);
    };
    try { await mountDocument(source, resource); }
    catch (error) {
      const notice = doc.createElement('div');
      panelFeedback(notice, error, { title: declaration.title, remoteFeedback }); append(notice);
      reportPanel(notice, error, declaration);
      if(resource)await networkAuthorization.service.releaseOriginalUi({card:play.cardUiIdentity,resourceId:resource.resourceId});
      return { remove: () => notice.remove() }; }
    let renderedRevision = state.getSnapshot().revision, disposed = false, renderNotice;
    loading?.watch(iframe);
    const refresh = async snapshot => {
      if (native || mobile || snapshot.revision === renderedRevision) return;
      renderedRevision = snapshot.revision;
      try {
        const candidate = staticDocument(snapshot);
        const document = typeof candidate === 'string' ? candidate : await candidate;
        if (retired || disposed) { await staticResources?.close(); return; }
        if (renderedRevision !== snapshot.revision) return;
        iframe.srcdoc = document;
        showMissing();
        renderNotice?.remove(); renderNotice = undefined; syncFooterOverlayTray();
      } catch (error) {
        if (retired || disposed || renderedRevision !== snapshot.revision) return;
        if (!renderNotice) { ensureFooterOverlayTray(); renderNotice = doc.createElement('div'); footerOverlayTray.append(renderNotice); }
        panelFeedback(renderNotice, error, { title: declaration.title, remoteFeedback });
        bindFooterOverlay(renderNotice, 'feedback');
        reportPanel(renderNotice, error, declaration);
        iframe.dataset.panelState = renderNotice.dataset.panelState;
        loading?.finish();
      }
    };
    const deliver = data => {
      if (disposed || retired) return;
      // Never queue history below the authorization gate. The ordinary ready
      // event re-checks the grant and publishes the latest snapshot once.
      if (!documentReady && ['original-ui:state', 'original-ui:messages'].includes(data.type)) return;
      if (native) return native.deliver(lease.leaseId, data).catch(onDiagnostic);
      if (mobile) return mobileLease.deliver(data);
      iframe.contentWindow.postMessage(data, '*');
    };
    const diagnostic = (code, message, scriptIndex) => {
      if (!renderNotice) { ensureFooterOverlayTray(); renderNotice = doc.createElement('div'); footerOverlayTray.append(renderNotice); }
      panelFeedback(renderNotice, { code, message }, { title: declaration.title, source: declaration.id, scriptIndex, remoteFeedback });
      bindFooterOverlay(renderNotice, 'feedback');
      iframe.dataset.panelState = renderNotice.dataset.panelState;
      loading?.finish();
      reportPanel(renderNotice, uiError(code, message), declaration, scriptIndex);
    };
    const check = async next => {
      if (disposed || retired || !native && !mobile) return false;
      try { await requireMountGrant(next, preparingResources); }
      catch (error) {
        if (!disposed && !retired) { await mount.remove(); onDiagnostic(error); }
        return false;
      }
      return !disposed && !retired;
    };
    let draftNotice, draftInput, draftRecovery = null, draftRecoveryOrder = 0, lastDraftRecoveryOrder = 0;
    const clearDraftNotice = () => {
      draftInput?.removeEventListener('input', clearDraftNotice); draftInput = undefined;
      draftNotice?.remove(); draftNotice = undefined;
      syncFooterOverlayTray();
    };
    const clearDraftRecovery = (onlyRecord = null) => {
      if (onlyRecord) {
        onlyRecord.el?.remove();
        if (draftRecovery === onlyRecord) draftRecovery = null;
        syncFooterOverlayTray();
        return;
      }
      draftRecovery?.el?.remove();
      draftRecovery = null;
      syncFooterOverlayTray();
    };
    const showDraftRecovery = (text, revision) => {
      clearDraftRecovery();
      const el = doc.createElement('div');
      el.setAttribute('role', 'status');
      el.dataset.rphFooterDraftRecovery = 'true';
      const label = doc.createElement('span');
      label.textContent = '输入框已有内容，已暂存本句草稿（未发送）：';
      const preview = doc.createElement('span');
      preview.dataset.rphFooterRecoveryText = 'true';
      preview.textContent = text;
      const status = doc.createElement('span');
      status.dataset.rphFooterRecoveryStatus = 'true';
      const applyBtn = doc.createElement('button');
      applyBtn.type = 'button';
      applyBtn.dataset.rphFooterRecoveryAction = 'apply';
      applyBtn.textContent = '取回这句到草稿';
      const dismissBtn = doc.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.dataset.rphFooterRecoveryAction = 'dismiss';
      dismissBtn.textContent = '丢弃';
      const record = { text, revision, el, applying: false };
      draftRecovery = record;
      const isRecordCurrent = () => !disposed && !retired && !staleRevision && draftRecovery === record &&
        state.getSnapshot().revision === record.revision &&
        (!st || (st.active() && st.session.readPublicSnapshot().revision === record.revision));
      applyBtn.addEventListener('click', async event => {
        if (!event.isTrusted || record.applying) return;
        if (!isRecordCurrent()) { clearDraftRecovery(record); return; }
        record.applying = true;
        applyBtn.disabled = true;
        const freshDraft = watchPanelDraft(doc);
        try {
          if (freshDraft.busy || !freshDraft.unchanged) {
            status.textContent = '请先清空或发送当前输入框，再取回这句';
            return;
          }
          if (!await check(play)) return;
          if (!isRecordCurrent()) { clearDraftRecovery(record); return; }
          if (freshDraft.busy || !freshDraft.unchanged) {
            status.textContent = '请先清空或发送当前输入框，再取回这句';
            return;
          }
          const fillErr = freshDraft.fill(record.text);
          if (fillErr) {
            status.textContent = fillErr.message || '请先清空或发送当前输入框，再取回这句';
            return;
          }
          clearDraftRecovery(record);
          clearDraftNotice();
        } finally {
          freshDraft.stop();
          record.applying = false;
          applyBtn.disabled = false;
        }
      });
      dismissBtn.addEventListener('click', event => {
        if (!event.isTrusted) return;
        clearDraftRecovery(record);
        clearDraftNotice();
      });
      el.append(label, preview, applyBtn, dismissBtn, status);
      ensureFooterOverlayTray();
      footerOverlayTray.append(el);
      bindFooterOverlay(el, 'recovery');
    };
    let inventoryReview, latestChoice;
    const selection = panelSelection(doc);
    let lineReview;
    function clearLineReview() {
      if (!lineReview) return;
      lineReview.draft.stop();
      lineReview.control.remove();
      lineReview = undefined;
      syncFooterOverlayTray();
    }
    // The private port proves the click, not the speaker. Never expand {{user}}
    // in the guest or give it a way to execute the displayed line.
    async function offerFooterLine(item) {
      const reply = { type: 'original-ui:result', token, requestId: item.requestId };
      const draft = watchPanelDraft(doc), control = doc.createElement('div');
      const review = { draft, control, expectedRevision: item.expectedRevision };
      lineReview = review;
      bindFooterOverlay(control, 'draft-offer');
      const current = () => lineReview === review && !disposed && !retired && st.active() &&
        documentReady && doc.visibilityState === 'visible' && iframe.isConnected && iframe.getClientRects().length &&
        item.expectedRevision === state.getSnapshot().revision && item.expectedRevision === st.session.readPublicSnapshot().revision;
      const verify = async () => {
        let player, readFailed = false;
        try { player = await st.readPlayer?.(); }
        catch { readFailed = true; }
        const nameError = classifyPlayerNameStaleError(player, review.player, { readFailed, target: '开场/卡内行动' });
        if (nameError) throw nameError;
        if (!await check(play) || !current()) throw uiError('ORIGINAL_UI_SCOPE', '卡内动作所属保存头已变化');
        review.player = player;
      };
      try {
        const action = footerActionDraft(item.text);
        if (action === undefined) throw uiError('ST_ACTION_UNSUPPORTED', '这项操作不能填成一条玩家消息，请手动输入。');
        await verify();
        if (!current()) return;
        if (renderNotice?.dataset?.diagnosticCode === 'ST_OPENING_STALE') {
          renderNotice.remove(); renderNotice = undefined; syncFooterOverlayTray();
        }
        panelDraftOffer(control, { text: review.player.name + '：' + action, title: declaration.title,
          onDismiss() { if (lineReview === review) clearLineReview(); },
          async onAccept(text, event) {
            const button = event.currentTarget;
            if (!event.isTrusted || !current() || !button.isConnected || button.disabled) return;
            button.disabled = true;
            try {
              await verify();
              if (!current() || !control.contains(button)) return;
              const error = draft.fill(text);
              if (error) diagnostic(error.code, error.message);
              else if (renderNotice?.dataset?.diagnosticCode === 'ST_OPENING_STALE') {
                renderNotice.remove(); renderNotice = undefined; syncFooterOverlayTray();
              }
            } catch (error) {
              if (lineReview === review) diagnostic(error.code, error.message);
            } finally { if (lineReview === review) clearLineReview(); }
          },
        });
        ensureFooterOverlayTray();
        footerOverlayTray.prepend(control);
        bindFooterOverlay(control, 'draft-offer');
        control.scrollIntoView({ block: 'nearest' });
        return deliver({ ...reply, error: { code: 'ST_COMMAND_UNSUPPORTED', draftOffered: true,
          message: '已提供「放入聊天草稿」确认入口，未执行命令或发送消息。' } });
      } catch (error) {
        if (lineReview === review) {
          clearLineReview();
          diagnostic(error.code, error.message);
        }
        return deliver({ ...reply, error: { code: error.code, message: error.message } });
      }
    }
    let footerReview, footerNotice, noticeRevision;
    async function reviewFooterState(item) {
      const attached = () => !disposed && !retired && st.active() && documentReady && iframe.isConnected &&
        doc.visibilityState === 'visible' && iframe.getClientRects().length > 0;
      if (!attached() || !issuedCharacter?.fields.includes(item.field) ||
          item.expectedRevision !== state.getSnapshot().revision ||
          item.expectedRevision !== st.session.readPublicSnapshot().revision ||
          item.requestId !== undefined ||
          !Object.hasOwn(item, 'before') ||
          !Object.hasOwn(item, 'value') ||
          typeof st.session?.reviewFooterState !== 'function') return;
      if (footerReview) return diagnostic('ORIGINAL_UI_BUSY', '请先处理上一份底栏调整。');
      let input;
      try {
        input = safeJson(item, true);
      } catch (error) {
        if (lineReview?.isScalar) return;
        const res = { status: error?.unknown ? 'unknown' : 'rejected', revision: String(item.expectedRevision), omitted: [] };
        if (error?.unknown || !st.onResult) diagnostic(error.code, error.message);
        else onDiagnostic(error);
        if (attached() && st.onResult) {
          noticeRevision = res.revision;
          footerNotice = new AbortController();
          const { signal } = footerNotice;
          const isCurrent = () => !signal.aborted && attached() && String(st.session.readPublicSnapshot().revision) === res.revision;
          if (isCurrent()) st.onResult({ container: target, ...res, signal, isCurrent });
        }
        return;
      }
      footerNotice?.abort();
      submitted = true;
      const review = footerReview = new AbortController();
      let result;
      try {
        result = await st.session.reviewFooterState({ item: input, mountId: requestScope, templateId: declaration.id,
          slot: issuedCharacter.slot, container: target, attached, verify: () => check(play), frameSignal: review.signal,
          onPreviewAccepted: () => { if (lineReview?.isScalar) clearLineReview(); } });
        if (lineReview?.isScalar && ['unchanged', 'declined', 'saved'].includes(result?.status)) clearLineReview();
      } catch (error) {
        if (review.signal.aborted || !attached()) return;
        result = { status: error.unknown ? 'unknown' : 'rejected', revision: String(item.expectedRevision), omitted: [] };
        if (error.unknown || !st.onResult) diagnostic(error.code, error.message);
        else onDiagnostic(error);
      } finally { if (footerReview === review) footerReview = undefined; }
      if (!attached() || !st.onResult) return;
      noticeRevision = result.revision;
      footerNotice = new AbortController();
      const { signal } = footerNotice;
      const isCurrent = () => !signal.aborted && attached() && String(st.session.readPublicSnapshot().revision) === result.revision;
      if (isCurrent()) st.onResult({ container: target, ...result, signal, isCurrent });
    }
    const resolveMountedRowDraft = (item, snap) => {
      const isScalar = Boolean(item?.boundRow && typeof item.boundRow === 'object' && !Array.isArray(item.boundRow) && Object.hasOwn(item.boundRow, 'scalarSlot'));
      if (isScalar) {
        return scalarRowDraftEnabled && scalarRowSources?.length
          ? resolveScalarRowDraft(item, snap, scalarRowSources)
          : undefined;
      }
      const isAppend = Boolean(item?.boundRow && typeof item.boundRow === 'object' && !Array.isArray(item.boundRow) && Object.hasOwn(item.boundRow, 'appendSlot'));
      if (isAppend) {
        return boundRowAppendEnabled && boundRowAppendSources?.length
          ? resolveBoundRowAppend(item, snap, boundRowAppendSources)
          : undefined;
      }
      if (prefixedRowDraftEnabled && prefixedRowSources) return resolvePrefixedRowDraft(item, snap, prefixedRowSources);
      if (boundRowDraftEnabled && boundRowFields) return resolveBoundRowDraft(item, snap, boundRowFields);
      return undefined;
    };
    const readScalarRowBinding = (item, snap) => {
      if (!(scalarRowDraftEnabled && scalarRowSources?.length)) return undefined;
      const resolvedRow = resolveScalarRowDraft(item, snap, scalarRowSources);
      if (resolvedRow === undefined) return undefined;
      const source = scalarRowSources[item.boundRow.scalarSlot];
      const raw = snap?.values?.[source.field];
      if (typeof raw !== 'string') return undefined;
      return { resolvedRow, raw };
    };
    const readBoundRowAppendBinding = (item, snap) => {
      if (!(boundRowAppendEnabled && boundRowAppendSources?.length)) return undefined;
      const resolvedRow = resolveBoundRowAppend(item, snap, boundRowAppendSources);
      if (resolvedRow === undefined) return undefined;
      const source = boundRowAppendSources[item.boundRow.appendSlot];
      const row = snap?.values?.[source.field]?.[source.index];
      if (!row || typeof row !== 'object' || Array.isArray(row)) return undefined;
      return { resolvedRow, action: row[source.actionKey], label: row[source.labelKey] };
    };
    const liveAppendFrame = () => {
      const liveSnap = st?.session ? st.session.readPublicSnapshot() : state.getSnapshot();
      const proj = st?.session ? snapshotOf({ ...play, snapshot: liveSnap }) : liveSnap;
      return panelSnapshot(play, declaration, proj);
    };
    async function offerBoundRowLine(item) {
      const isScalar = Boolean(item?.boundRow && typeof item.boundRow === 'object' && !Array.isArray(item.boundRow) && Object.hasOwn(item.boundRow, 'scalarSlot'));
      const isAppend = !isScalar && Boolean(item?.boundRow && typeof item.boundRow === 'object' && !Array.isArray(item.boundRow) && Object.hasOwn(item.boundRow, 'appendSlot'));
      if (isScalar ? !(scalarRowDraftEnabled && scalarRowSources?.length) : (isAppend ? !(boundRowAppendEnabled && boundRowAppendSources?.length) : !(boundRowDraftEnabled || prefixedRowDraftEnabled))) return;
      if (staleRevision || item.requestId !== undefined) return;
      const attached = () => !disposed && !retired && st?.active() && documentReady && doc.visibilityState === 'visible' &&
        iframe.isConnected && iframe.getClientRects().length > 0;
      const snapshot = state.getSnapshot();
      if (!attached() || item.expectedRevision !== snapshot.revision ||
          item.expectedRevision !== st.session.readPublicSnapshot().revision) return;
      let initialAppend, initialScalar;
      if (isScalar) {
        const emittedFrame = panelSnapshot(play, declaration, { revision: snapshot.revision, values: snapshot.values });
        const emittedScalar = readScalarRowBinding(item, emittedFrame);
        const liveScalar = readScalarRowBinding(item, liveAppendFrame());
        if (!emittedScalar || !liveScalar ||
            emittedScalar.resolvedRow !== liveScalar.resolvedRow ||
            emittedScalar.raw !== liveScalar.raw) return;
        initialScalar = liveScalar;
      } else if (isAppend) {
        const emittedFrame = panelSnapshot(play, declaration, { revision: snapshot.revision, values: snapshot.values });
        const emittedAppend = readBoundRowAppendBinding(item, emittedFrame);
        const liveAppend = readBoundRowAppendBinding(item, liveAppendFrame());
        if (!emittedAppend || !liveAppend ||
            emittedAppend.resolvedRow !== liveAppend.resolvedRow ||
            emittedAppend.action !== liveAppend.action ||
            emittedAppend.label !== liveAppend.label) return;
        initialAppend = liveAppend;
      }
      const resolvedRow = isScalar
        ? initialScalar.resolvedRow
        : (isAppend ? initialAppend.resolvedRow : resolveMountedRowDraft(item, { revision: snapshot.revision, values: snapshot.values }));
      if (resolvedRow === undefined) return;
      const draft = watchPanelDraft(doc);
      if (isAppend) {
        if (!draft.box || draft.box.disabled || draft.box.readOnly || !draft.unchanged) { draft.stop(); return; }
      } else if (draft.busy || !draft.unchanged) {
        draft.stop(); return;
      }
      const initialDraft = isAppend && typeof draft.initial === 'string' ? draft.initial : '';
      const resolved = isAppend
        ? (initialDraft.length > 0 ? (initialDraft.endsWith('\n') ? `${initialDraft}${resolvedRow}` : `${initialDraft}\n${resolvedRow}`) : resolvedRow)
        : resolvedRow;
      clearLineReview();
      const initialGrantGeneration = isScalar ? st?.session?.footerGrantGeneration : undefined;
      const control = doc.createElement('div');
      const review = {
        draft, control, expectedRevision: item.expectedRevision, item, resolved, resolvedRow, isAppend, isScalar,
        ...(isScalar ? { sourceRaw: initialScalar.raw, grantGeneration: initialGrantGeneration } : {}),
        ...(isAppend ? { sourceAction: initialAppend.action, sourceLabel: initialAppend.label } : {})
      };
      lineReview = review;
      bindFooterOverlay(control, 'draft-offer');
      const current = () => lineReview === review && attached() &&
        item.expectedRevision === state.getSnapshot().revision &&
        item.expectedRevision === st.session.readPublicSnapshot().revision &&
        (!isScalar || st?.session?.footerGrantGeneration === initialGrantGeneration);
      const allowsBoundDefaultPersona = () => Boolean(
        boundRowDraftEnabled
        && !prefixedRowDraftEnabled
        && st?.session?.compiled?.boundRowPersonaSource === 'ui-prefs/v1'
      );
      const isDefaultPlayer = (p) => Boolean(
        p
        && p.kind === 'default'
        && typeof p.revision === 'string'
        && p.revision.trim().length > 0
        && p.name === undefined
      );
      const mkStale = (issue, message) => {
        const err = new Error(message);
        err.code = 'ST_OPENING_STALE';
        err.playerNameIssue = issue;
        return err;
      };
      const assertPlayerSnapshot = async (prior) => {
        let player, readFailed = false;
        try { player = await st.readPlayer?.(); }
        catch { readFailed = true; }
        const allowDefaultNow = allowsBoundDefaultPersona();
        const playerIsDefault = isDefaultPlayer(player);
        const priorIsDefault = isDefaultPlayer(prior);
        if (readFailed || typeof player?.revision !== 'string' || !player.revision.trim()) {
          throw mkStale('player-read-failed', '暂未能读取当前玩家人设，请核对后重新选择开场/卡内行动。');
        }
        if (prior && (player.revision !== prior.revision || player.name !== prior.name || player.kind !== prior.kind)) {
          throw mkStale('player-changed', '玩家人设已变更，请重新选择开场/卡内行动后再放入草稿。');
        }
        if (playerIsDefault || priorIsDefault) {
          if (!allowDefaultNow || !playerIsDefault) {
            const nameError = classifyPlayerNameStaleError(player, prior, { readFailed, target: '开场/卡内行动' });
            throw nameError || mkStale('player-changed', '玩家人设已变更，请重新选择开场/卡内行动后再放入草稿。');
          }
        } else {
          const nameError = classifyPlayerNameStaleError(player, prior, { readFailed, target: '开场/卡内行动' });
          if (nameError) throw nameError;
        }
        return player;
      };
      const verify = async () => {
        const player = await assertPlayerSnapshot(review.player);
        if (!await check(play) || !current()) throw uiError('ORIGINAL_UI_SCOPE', '卡内动作所属保存头已变化');
        if (isMainModelSnapshot) {
          await requireMountGrant(play, preparingResources);
        } else if (typeof readAccess === 'function') {
          const access = await readAccess(play);
          if (access?.grants?.card_iframe !== true || access?.cardCapabilities?.states?.panel_dynamic_code !== 'allowed')
            throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '原面板授权已失效，请重新授权后打开');
        }
        if (!current()) throw uiError('ORIGINAL_UI_SCOPE', '卡内动作所属保存头已变化');
        const latestPlayer = await assertPlayerSnapshot(review.player ?? player);
        if (!current()) throw uiError('ORIGINAL_UI_SCOPE', '卡内动作所属保存头已变化');
        if (isDefaultPlayer(latestPlayer) && !allowsBoundDefaultPersona()) {
          throw mkStale('player-changed', '玩家人设来源已变化，请重新选择开场/卡内行动后再放入草稿。');
        }
        const live = state.getSnapshot();
        if (isScalar) {
          const liveScalar = readScalarRowBinding(item, liveAppendFrame());
          const stateScalar = readScalarRowBinding(item, { revision: live.revision, values: live.values });
          if (!liveScalar || !stateScalar ||
              liveScalar.resolvedRow !== resolvedRow || liveScalar.raw !== initialScalar.raw ||
              stateScalar.resolvedRow !== resolvedRow || stateScalar.raw !== initialScalar.raw)
            throw uiError('ORIGINAL_UI_SCOPE', '卡内动作所属行已变化');
        } else if (isAppend) {
          const liveAppend = readBoundRowAppendBinding(item, liveAppendFrame());
          if (!liveAppend || liveAppend.resolvedRow !== resolvedRow ||
              liveAppend.action !== initialAppend.action || liveAppend.label !== initialAppend.label)
            throw uiError('ORIGINAL_UI_SCOPE', '卡内动作所属行已变化');
        } else if (resolveMountedRowDraft(item, { revision: live.revision, values: live.values }) !== resolvedRow) {
          throw uiError('ORIGINAL_UI_SCOPE', '卡内动作所属行已变化');
        }
        review.player = latestPlayer;
      };
      try {
        await verify();
        if (!current() || (!isAppend && draft.busy) || !draft.unchanged) { if (lineReview === review) clearLineReview(); return; }
        if (renderNotice?.dataset?.diagnosticCode === 'ST_OPENING_STALE') {
          renderNotice.remove(); renderNotice = undefined; syncFooterOverlayTray();
        }
        panelDraftOffer(control, { text: resolved, title: declaration.title,
          onDismiss() { if (lineReview === review) clearLineReview(); },
          async onAccept(text, event) {
            const button = event.currentTarget;
            if (!event.isTrusted || !current() || !button.isConnected || button.disabled) return;
            if (isScalar && footerReview) {
              diagnostic('ORIGINAL_UI_BUSY', '请先处理上一份底栏调整。');
              return;
            }
            button.disabled = true;
            let keepReviewBusy = false;
            try {
              await verify();
              if (!current() || !control.contains(button)) return;
              if (isScalar && footerReview) {
                keepReviewBusy = true;
                button.disabled = false;
                diagnostic('ORIGINAL_UI_BUSY', '请先处理上一份底栏调整。');
                return;
              }
              if (isAppend) {
                if (!draft.unchanged) { diagnostic('ORIGINAL_UI_DRAFT_BUSY', '已保留你的输入。请先处理当前草稿，再点击卡内按钮。'); return; }
              } else if (draft.busy || !draft.unchanged) {
                diagnostic('ORIGINAL_UI_DRAFT_BUSY', '已保留你的输入。请先处理当前草稿，再点击卡内按钮。'); return;
              }
              const error = isAppend ? draft.fillUnchanged(resolved) : draft.fill(resolved);
              if (error) diagnostic(error.code, error.message);
              else if (renderNotice?.dataset?.diagnosticCode === 'ST_OPENING_STALE') {
                renderNotice.remove(); renderNotice = undefined; syncFooterOverlayTray();
              }
            } catch (error) {
              if (lineReview === review) diagnostic(error.code, error.message);
            } finally { if (!keepReviewBusy && lineReview === review) clearLineReview(); }
          },
        });
        ensureFooterOverlayTray();
        footerOverlayTray.prepend(control);
        bindFooterOverlay(control, 'draft-offer');
        control.scrollIntoView({ block: 'nearest' });
      } catch (error) {
        if (lineReview === review) {
          clearLineReview();
          diagnostic(error.code, error.message);
        }
      }
    }
    // Only the private click port can reach this branch. Ordinary draft and
    // command packets never inherit a previous choice, even with the same text.
    function receiveSelection(item) {
      if (!(localSlots || boundRowDraftEnabled || prefixedRowDraftEnabled) || !documentReady || disposed || retired || staleRevision || !item || item.expectedRevision === undefined) return;
      if (Object.hasOwn(item, 'boundRow')) return offerBoundRowLine(item);
      if (!localSlots) return;
      if (item.kind === 'footer-state') return reviewFooterState(item).catch(onDiagnostic);
      const cancel = item.kind === 'cancel';
      if (!cancel && (item.kind !== 'interaction' || typeof item.text !== 'string' || !item.text.trim() || !item.requestId)) return;
      clearLineReview();
      latestChoice = item;
      submitted = true;
      if (!cancel && item.text.trimStart().startsWith('/')) return offerFooterLine(item);
      return receiveDraft(item, true);
    }
    const receiveDraft = async (data, fromPicker = false) => {
      if (lineReview?.isScalar) clearLineReview();
      const order = ++draftRecoveryOrder;
      const draft = watchPanelDraft(doc), { box } = draft;
      const reply = { type: 'original-ui:result', token, requestId: data.requestId };
      let error, validatedText = null, validatedRevision = null, isInventoryAction = false;
      try {
        if (!await check(play)) return;
        if (staleRevision) throw uiError('ORIGINAL_UI_SCOPE', '面板内容已更新，请先刷新当前面板');
        const snapshot = state.getSnapshot();
        if (fromPicker && (latestChoice !== data || doc.visibilityState !== 'visible' || !iframe.isConnected || !iframe.getClientRects().length)) {
          if (!data.requestId) return;
          return deliver({ ...reply, error: { code: 'ORIGINAL_UI_DRAFT_BUSY', message: '这条选择已失效。' } });
        }
        if (st && (!st.active() || st.session.readPublicSnapshot().revision !== snapshot.revision) ||
            data.expectedRevision !== undefined && data.expectedRevision !== snapshot.revision)
          throw uiError('ORIGINAL_UI_SCOPE', '卡内动作所属保存头已变化');
        if (fromPicker && data.kind === 'cancel') {
          const owner = selection.current(snapshot.revision);
          if (!owner || owner.box !== box || !draft.unchanged) return;
          const failure = draft.fill('', { owner, focus: false });
          if (failure) throw failure;
          selection.release();
          clearDraftNotice();
          return;
        }
        const inventory = declaration.placement === 'bottom' && data.expectedRevision === snapshot.revision &&
          !scriptIdentity && (st ? st.session.inventoryAction : dispatch) && previewInventoryTransaction(data.text, snapshot.values);
        isInventoryAction = Boolean(inventory);
        if (inventory) {
          if (inventoryReview) throw uiError('ORIGINAL_UI_BUSY', '请先处理当前换装');
          const send = (actionId, payload) => st ? st.session.inventoryAction(actionId, payload, snapshot.revision)
            : dispatch({ actionId, requestId: doc.defaultView.crypto.randomUUID(), payload, expectedRevision: snapshot.revision, scope: value.scope });
          inventoryReview = new AbortController();
          try {
            const offer = await send('original-ui:preview-inventory', { templateId: declaration.id, draft: data.text,
              cardRevision: card.cardRevision, ...(!st && { messageId: play.messages.at(-1)?.messageId }) });
            if (disposed || retired) return;
            if (offer) {
              const choice = await reviewInventory(doc, offer, inventoryReview.signal);
              if (disposed || retired || !await check(play)) return;
              if (snapshot.revision !== state.getSnapshot().revision) throw uiError('PLAY_ACTION_STALE', '底栏已变化，请重新打开物品');
              await send(choice === 'adopt' ? 'original-ui:apply-inventory' : 'original-ui:cancel-inventory', { proposalId: offer.id });
              if (choice !== 'draft') {
                clearDraftNotice();
                return deliver({ ...reply, result: { status: choice === 'adopt' ? 'completed' : 'cancelled', result: '' } });
              }
            }
          } finally { inventoryReview = undefined; }
        }
        let text = data.text;
        if (st && data.type === 'original-ui:command' && text.startsWith('/')) {
          // A footer may offer a player line, never execute the command or its trigger.
          const line = literalPanelSend(text);
          if (!line) throw uiError('ST_ACTION_UNSUPPORTED', '这项操作不能填成一条玩家消息，请手动输入。');
          text = line.text;
        }
        validatedText = typeof text === 'string' && text.length > 0 ? text : null;
        validatedRevision = snapshot.revision;
        if (fromPicker && !inventory) {
          const owner = selection.current(snapshot.revision);
          error = draft.fill(text, { owner, focus: false });
          if (!error) selection.remember(snapshot.revision, box, text);
        } else error = draft.fill(text);
      } catch (cause) {
        error = { code: cause.code ?? 'ORIGINAL_UI_ACTION', message: cause.message };
      } finally { draft.stop(); }
      if (error) {
        if (!draftNotice || draftInput !== box) {
          clearDraftNotice();
          draftNotice = doc.createElement('p'); draftNotice.setAttribute('role', 'status');
          draftNotice.dataset.diagnosticCode = error.code; ensureFooterOverlayTray(); footerOverlayTray.append(draftNotice);
          draftInput = box; box?.addEventListener('input', clearDraftNotice, { once: true });
        }
        draftNotice.dataset.diagnosticCode = error.code;
        draftNotice.textContent = error.message;
        bindFooterOverlay(draftNotice, 'feedback');
        if (!fromPicker && !isInventoryAction && error.code === 'ORIGINAL_UI_DRAFT_BUSY' &&
            typeof validatedText === 'string' && validatedText.length > 0 && validatedRevision !== null &&
            order >= lastDraftRecoveryOrder) {
          lastDraftRecoveryOrder = order;
          showDraftRecovery(validatedText, validatedRevision);
        }
        if (data.requestId) return deliver({ ...reply, error });
        return;
      }
      if (!fromPicker && !isInventoryAction && order >= lastDraftRecoveryOrder) {
        lastDraftRecoveryOrder = order;
        clearDraftRecovery();
      }
      clearDraftNotice();
      if (data.requestId) return deliver({ ...reply, result: { status: 'completed', result: '' } });
    };
    const receive = async data => {
      if (retired || disposed || data?.token !== token || !native && !mobile) return;
      if (data.type === 'st.author-panel' && data.kind === 'footer-media') {
        if (!footerMedia?.dynamic || !mediaChannel || !st.active() || !/^footer:[0-9]+$/.test(data.requestId)) return;
        const response = { type: 'st.author-panel-resource', token, requestId: data.requestId };
        return mediaChannel.request(data.url, 'binary').then(
          text => { if (st.active()) return deliver({ ...response, text }); },
          error => { if (st.active()) return deliver({ ...response, error: { code: error.code } }); });
      }
      if (data.type === 'st.author-panel' && data.kind === 'author-notice') {
        if (!st || st.active()) publishAuthorNotice(iframe, data.notice);
        return;
      }
      if (mobile && data.type === 'original-ui:storage' && data.op === 'opening-asset') {
        if (!st?.active() || openingAsset || st.session.openingProgram?.footer !== declaration.id) return;
        openingAsset = openingAssetLease(st.session, doc.defaultView, 'footer', () => check(play), () => {
          const index = mounts.indexOf(mount);
          if (submitted || disposed || retired || recoveredOpening || !st.active() || index < 0) return;
          recoveredOpening = true;
          return replaceMounts([{ index, removal: mount.remove() }]);
        }, onDiagnostic);
        openingAsset.bind(data.port);
        return;
      }
      // Fence each write before awaiting permission. A root template may finish
      // loading its catalog after ready; only the isolated store tracks that read.
      if (bootWrites && trackBindings && database && data.type === 'original-ui:storage' && data.op === 'database') {
        if (!database.isFirstSchema(data)) submitted = true;
        storageTail = storageTail.then(async () => {
          if (!await check(play)) return;
          if (database.seed) submitted = true;
          database.write(data.value);
        });
        return storageTail;
      }
      if (bootWrites && data.type === 'original-ui:storage' && data.op !== 'database') {
        const initial = trackBindings ? data.readFill === true : !bootClosed;
        if (initial && data.op === 'set' && typeof data.key === 'string' &&
            typeof data.value === 'string' && !bootWrites.has(data.key) && bootWrites.size < 64)
          bootWrites.add(data.key);
        else submitted = true;
        // Preserve message order even when the first grant check is delayed.
        storageTail = storageTail.then(async () => {
          if (!await check(play)) return;
          try {
            if (trackBindings && initial) {
              const previous = storage.read(storageScope);
              if (Object.hasOwn(previous, data.key) && previous[data.key] !== data.value) submitted = true;
            }
            storage.write(storageScope, data);
          } catch (error) { submitted = true; diagnostic(error.code, error.message); }
        });
        return storageTail;
      }
      if (bootWrites && data.type === 'st.author-panel' && data.kind === 'ready' && data.scriptId === undefined) {
        if (bootClosed) return;
        bootClosed = true;
        if (!trackBindings) {
          const keys = new Set(Array.isArray(data.bootKeys) ? data.bootKeys : []);
          if ([...bootWrites].some(key => !keys.has(key))) submitted = true;
          bootWrites.clear();
        }
        await storageTail;
        if (disposed || retired) return;
      }
      if ((trackBindings || issuedCharacter) && data.type === 'st.author-panel' && data.kind === 'editing') { submitted = true; return; }
      if ((st || trackBindings) && ['original-ui:draft', 'original-ui:command', 'original-ui:storage'].includes(data.type) &&
          !(openingAsset && data.type === 'original-ui:storage' && data.op === 'database' && data.initializing === true)) submitted = true;
      if (data.type === 'original-ui:draft' && typeof data.text === 'string') return receiveDraft(data);
      if (st && data.type === 'original-ui:command') {
        if (typeof data.command === 'string' && data.command.trim()) return receiveDraft({ ...data, text: data.command.trim() });
        return deliver({ type: 'original-ui:result', token, requestId: data.requestId,
          error: { code: 'ST_ACTION_UNSUPPORTED', message: '底栏仅支持填写草稿' } });
      }
      // The image channel checks both the program lease and the grant before and after loading.
      const imageRequest = mobile && images && data.type === 'original-ui:resource' && data.kind === 'image';
      if (!imageRequest && data.type !== 'st.panel-size' && !await check(play)) return;
      if (data.type === 'st.panel-size' && Number.isSafeInteger(data.height) && data.height > 0) {
        sizing.measure(iframe, data.height);
        if (mobile) viewportShell?.update(data);
      }
      if (mobile && data.type === 'original-ui:resource') {
        void Promise.resolve().then(async () => {
          if (imageRequest) return images.request(data.url);
          if (!originalUiNetworkResources({ templates: [declaration] }, doc).some(row => row.url === data.url && row.kind === data.kind))
            throw uiError('ORIGINAL_UI_RESOURCE_UNDECLARED', '资源不属于原卡 AST 字面量声明');
          if (!requestResource) throw uiError('CUSTOM_UI_CAPABILITY_DENIED', '资源未获 network_fetch 授权');
          const result = await requestResource(data.url, data.kind);
          if (data.kind === 'html') {
            const html = new TextDecoder().decode(Uint8Array.from(atob(result.base64), char => char.charCodeAt(0)));
            result.base64 = btoa(unescape(encodeURIComponent(await inlineMobileOriginalResources(doc, html, requestResource, data.url))));
          }
          return result;
        }).then(result => { if (!disposed) deliver({ type: 'original-ui:resource-result', token, requestId: data.requestId, result }); },
          error => { if (!disposed) deliver({ type: 'original-ui:resource-result', token, requestId: data.requestId, error: { code: error.code, message: error.message } }); });
        return;
      }
      if (data.type === 'original-ui:error' && data.code === 'ORIGINAL_UI_BINDING_DETACHED') {
        if (disposed || retired || data.expectedRevision !== state.getSnapshot().revision) return;
        clearLineReview();
        selection.release();
        latestChoice = undefined;
        const index = mounts.indexOf(mount);
        if (index >= 0 && !rebuilding) {
          bootSeeds.delete(declaration.id);
          void replaceMounts([{ index, removal: mount.remove() }]).catch(error => {
            if (!retired) diagnostic(error?.code ?? 'ORIGINAL_UI_SCOPE', '面板内容已变化，请重新打开当前存档');
          });
        } else {
          diagnostic('ORIGINAL_UI_SCOPE', '面板内容已变化，请重新打开当前存档');
        }
        return;
      }
      if (data.type === 'original-ui:error') diagnostic(data.code ?? 'ORIGINAL_UI_SCRIPT', data.message, data.scriptIndex);
      if (data.type === 'st.author-panel' && data.kind === 'ready' && scriptIdentity?.scriptId === data.scriptId)
        onExecution({ scriptId: data.scriptId, executionId: token, status: data.status ?? 'executed' });
      if (data.type === 'st.author-panel' && data.kind === 'editing') {
        hasUnfinishedEdit = true;
        return;
      }
      if (data.type === 'st.author-panel' && data.kind === 'ready' && data.scriptId === undefined) {
        if (documentReady) return;
        loading?.finish();
        documentReady = true;
        if (bootSnapshot) {
          if (issuedCharacter && Array.isArray(data.characterReads)) {
            const reads = new Set(data.characterReads);
            bindings.captureCharacter(issuedCharacter.fields.filter(key => reads.has(key)), bootSnapshot);
          }
          if (Array.isArray(data.hiddenBindings))
            bindings.captureHidden(data.hiddenBindings, bootSnapshot, Array.isArray(data.hiddenText) ? data.hiddenText : []);
          // A turn can commit while the original document is still loading.
          const latest = snapshotForPanel();
          if (latest.revision > bootSnapshot.revision && mount.rebuild(latest)) {
            if (isMainModelSnapshot && storageTail) await storageTail;
            if (isMainModelSnapshot) bootSeeds.delete(declaration.id);
            const index = mounts.indexOf(mount);
            if (index >= 0) return replaceMounts([{ index, removal: mount.remove() }]);
          }
        }
        bootSnapshot = undefined;
        if (footerMedia?.slots.size) {
          for (const [url, footerSlot] of footerMedia.slots) {
            void mediaChannel.request(url, 'binary').then(text => {
              if (!disposed && st.active()) return deliver({ type: 'st.author-panel-resource', token, footerSlot,
                css: footerMedia.styles.has(footerSlot), text });
            }, () => { /* The channel reports each failure without replacing the local controls. */ });
          }
        }
        void deliver({ type: 'original-ui:messages', token, messages: messagesOf(play, grouped),
          ...(play.helperReadState ? { helperReadState: authorHelperProjection(panelHelper(play, declaration)) } : {}) });
        void deliver({ type: 'original-ui:state', token, snapshot: snapshotForPanel() });
      }
      if (data.type === 'st.author-panel' && data.kind === 'error') diagnostic(data.error.code, data.error.message, data.scriptIndex);
      if (mobile && data.type === 'original-ui:storage') {
        if (data.op === 'database') { database?.write(data.value); return; }
        try { storage.write(storageScope, data); } catch (error) { diagnostic(error.code, error.message); } return;
      }
      if (data.type === 'original-ui:storage' && resource) {
        void networkAuthorization.service.writeOriginalUiStorage({ card: play.cardUiIdentity, resourceId: resource.resourceId,
          op: data.op, key: data.key, value: data.value }).catch(error => {
          onDiagnostic(error);
          if (!retired) void deliver({ type: 'original-ui:storage-error', token,
            error: { code: error.code ?? 'ORIGINAL_UI_STORAGE_WRITE', message: error.message } });
        });
      }
      if (data.type !== 'original-ui:command') return;
      if (typeof data.requestId !== 'string' || !data.requestId.trim()) {
        diagnostic('CUSTOM_UI_INPUT', '原面板动作缺少请求标识'); return;
      }
      if (Object.hasOwn(data, 'bookName')) {
        const reply = { type: 'original-ui:result', token, requestId: data.requestId };
        const context = play.helperReadState?.context;
        // The binding belongs to the granted card version, not a turn. A message event can precede its state packet.
        if (!context?.worldbook || !data.bookName || data.bookName !== (context.worldbook.name ?? context.characterName)) {
          return deliver({ ...reply, error: { code: 'ST_API_SCOPE', message: '当前作品或世界书绑定已变化' } });
        }
        try {
          const remote = context.worldbook.entries === undefined;
          const entries = remote
            ? await service.readBoundWorldbook({ scope: value.scope, cardRevision: card.cardRevision, name: data.bookName })
            : safeBoundBookEntries(projectHelperWorldbook(context.worldbook, context.characterName).entries);
          if (remote && !await check(play)) return;
          return deliver({ ...reply, result: { status: 'completed', result: entries } });
        } catch (error) {
          return deliver({ ...reply, error: { code: error.code ?? 'ST_API_SCOPE', message: error.message } });
        }
      }
      const requestId = `${requestScope}:${data.requestId}`;
      if (data.api && (scriptIdentity?.scriptId === data.scriptId && data.scriptId !== undefined ||
        !scriptIdentity && data.templateId === declaration.id)) {
        void Promise.resolve().then(() => dispatch({ payload: { api: data.api,
          ...(scriptIdentity ? { scriptId: data.scriptId } : { templateId: declaration.id }) },
          requestId, expectedRevision: data.expectedRevision }))
          .then(result => {
            if (scoped && result?.result?.snapshot?.revision < latestRevision)
              throw uiError('REVISION_STALE', '面板已更新，请核对当前楼层');
            return deliver({ type: 'original-ui:result', token, requestId: data.requestId, result });
          }).catch(error => {
            onDiagnostic(error); return deliver({ type: 'original-ui:result', token, requestId: data.requestId,
              error: { code: error.code ?? 'ORIGINAL_HELPER_WRITE', message: error.message } });
          });
        return;
      }
      void Promise.resolve().then(() => bridge.invoke({ actionId: ORIGINAL_UI_ACTION.id, payload: { templateId: declaration.id, command: data.command },
        requestId, expectedRevision: data.expectedRevision })).then(result => {
        if (!retired) void deliver({ type: 'original-ui:result', token, requestId: data.requestId, result });
      }, error => {
        onDiagnostic(error);
        if (!retired) void deliver({ type: 'original-ui:result', token, requestId: data.requestId, error: { code: error.code, message: error.message } });
      });
    };
    const windowMessage = event => {
      receiveStaticDisplayDraft(event, { iframe, token, options: draftOptions, onFill: text => fillStaticDisplayDraft(doc, text) });
      if (event.origin === 'null' && event.source === iframe.contentWindow) receive(event.data);
      if (event.source === iframe.contentWindow && event.data?.type === 'message-display.resize' && event.data.token === token)
        sizing.measure(iframe, event.data.height);
    };
    if (native) removeNativeListener = native.subscribe(packet => {
      if (packet.leaseId !== lease?.leaseId || packet.data?.token !== token) return;
      if (packet.data.type === 'st.author-panel' && packet.data.kind === 'fixed-draft') return receiveSelection(packet.data.item);
      receive(packet.data);
    });
    else if (!mobile) { doc.defaultView.addEventListener('message', windowMessage);
      if(hasAuthorScript) diagnostic('ST_AUTHOR_PANEL_AUTHORIZATION_REQUIRED','卡内脚本未授权；当前仅显示静态面板'); }
    if (skipped.length) {
      inventory('ORIGINAL_UI_RESOURCES_SKIPPED', `已跳过 ${skipped.length} 项外部资源，部分功能可能不可用`,
        skipped.map(({ kind, url }) => {
          const address = URL.canParse(url, doc.baseURI) && new URL(url, doc.baseURI);
          return `${kind} · ${address ? address.host + (st ? '' : address.pathname) : '受限地址'}`;
        }));
    }
    showMissing();
    if (mobile && !hiddenFrameOnly) {
      const wrapper = doc.createElement('div');
      shellWrapper = wrapper;
      viewportShell = attachMobilePanelViewportShell({ iframe, wrapper, groupLease: grouped && highCompat && mobileLease,
        onFullscreenChange: value => { footerFullscreen = Boolean(value); syncFooterOverlayMarkers(); } });
      if (footerOverlayTray.isConnected) footerOverlayTray.before(wrapper);
      else append(wrapper);
      ensureFooterOverlayTray();
      syncFooterOverlayMarkers();
    }
    else append(iframe);
    if (mobileLease?.startStageMount) {
      iframe.addEventListener('st.stage/diagnostic', event => {
        if (event.detail?.resource === 'storage') onDiagnostic(uiError(event.detail.code, '内页进度未保存，请重新打开存档核对。'));
      });
      try { await mobileLease.startStageMount(); }
      catch (error) { mobileLease.release(); throw error; }
    }
    const themes = watchPanelTheme(iframe, packet => deliver({ ...packet, token }));
    // A tab choice can already have saved preferences. Never replay its
    // initializer automatically; only a fresh visit should consume those values.
    const offerRefresh = snapshot => {
      refreshOffer?.abort();
      if (!st?.offerRefresh) return;
      if (isMainModelSnapshot) {
        if (!hasUnfinishedEdit || !staleRevision) return;
      } else if (!issuedCharacter || !bindings.needsRefresh(snapshot, localSlots)) return;
      refreshOffer = new doc.defaultView.AbortController();
      const { signal } = refreshOffer;
      const isCurrent = () => !signal.aborted && !disposed && !retired && st.active() &&
        state.getSnapshot().revision === snapshot.revision && st.session.readPublicSnapshot().revision === snapshot.revision;
      const reload = async () => {
        if (!isCurrent() || !await mount.check(play) || !isCurrent()) return false;
        const index = mounts.indexOf(mount);
        if (index < 0 || rebuilding) return false;
        if (isMainModelSnapshot && storageTail) await storageTail;
        bootSeeds.delete(declaration.id);
        await replaceMounts([{ index, removal: mount.remove() }]);
        return !retired && st.active() && Boolean(mounts[index]?.iframe?.isConnected);
      };
      try { st.offerRefresh({ container: target, revision: String(snapshot.revision), isCurrent, signal, reload }); }
      catch (error) { onDiagnostic(error); }
    };
    const mount = { id: declaration.id, get iframe(){return iframe;}, get ready(){return documentReady;}, get stale(){return staleRevision;}, token, grouped,
      check: (trackBindings || issuedCharacter || isMainModelSnapshot) && bootWrites ? async next => {
        if (!await check(next)) return false;
        await storageTail;
        return !disposed && !retired;
      } : check,
      dynamic: Boolean(native || mobile), refresh, deliver,
      updateTheme: themes.update,
      hasPendingAppend: () => Boolean(lineReview?.isAppend || lineReview?.isScalar),
      recheckPendingAppend(frame) {
        if (lineReview?.isScalar) {
          if (lineReview.expectedRevision !== frame.revision) { clearLineReview(); return; }
          const liveScalar = readScalarRowBinding(lineReview.item, frame);
          if (!liveScalar || liveScalar.resolvedRow !== lineReview.resolvedRow || liveScalar.raw !== lineReview.sourceRaw)
            clearLineReview();
          return;
        }
        if (!lineReview?.isAppend) return;
        if (lineReview.expectedRevision !== frame.revision) { clearLineReview(); return; }
        const liveAppend = readBoundRowAppendBinding(lineReview.item, frame);
        if (!liveAppend || liveAppend.resolvedRow !== lineReview.resolvedRow ||
            liveAppend.action !== lineReview.sourceAction || liveAppend.label !== lineReview.sourceLabel)
          clearLineReview();
      },
      rebuild: bindings && (snapshot => {
        selection.current(snapshot.revision);
        if (noticeRevision !== String(snapshot.revision)) footerNotice?.abort();
        if (lineReview) {
          if (lineReview.isAppend || lineReview.isScalar) {
            mount.recheckPendingAppend(snapshot);
          } else if (lineReview.expectedRevision !== snapshot.revision ||
              lineReview.item && resolveMountedRowDraft(lineReview.item, { revision: snapshot.revision, values: snapshot.values }) !== (lineReview.resolvedRow ?? lineReview.resolved)) {
            clearLineReview();
          }
        }
        if (draftRecovery && draftRecovery.revision !== snapshot.revision) clearDraftRecovery();
        if (isMainModelSnapshot) {
          if (!documentReady) return false;
          if (!bindings.changed(snapshot, false)) return false;
          clearLineReview();
          selection.release();
          latestChoice = undefined;
          if (hasUnfinishedEdit) {
            staleRevision = true;
            clearDraftRecovery();
            offerRefresh(snapshot);
            return false;
          }
          if (bootWrites) bootSeeds.delete(declaration.id);
          return true;
        }
        if ((bootWrites || trackBindings || issuedCharacter) && (!documentReady || submitted)) {
          if (documentReady && issuedCharacter) offerRefresh(snapshot);
          return false;
        }
        return bindings.changed(snapshot, submitted);
      }), async remove() {
      if (disposed) return;
      footerFullscreen = false;
      syncFooterOverlayMarkers();
      selection.release();
      footerReview?.abort(); footerNotice?.abort();
      clearLineReview();
      disposed = true; mount.dynamic = false; refreshOffer?.abort(); themes.close(); loading?.finish(); inventoryReview?.abort(); renderNotice?.remove(); clearDraftNotice(); clearDraftRecovery(); footerOverlayTray.remove();
      for (const code of inventories.keys()) inventory(code, '', []);
      removeNativeListener(); doc.defaultView.removeEventListener('message', windowMessage);
      const closingImages = images?.close();
      mediaChannel?.close();
      openingAsset?.close(); mobileLease?.release(); const shellParent = viewportShell?.element.parentElement; viewportShell?.release(); shellParent?.remove();
      if (lease && scriptIdentity) await native.release(lease.leaseId);
      iframe.remove();
      if (lease && !scriptIdentity) await native.release(lease.leaseId);
      await staticResources?.close();
      await Promise.all([closingImages, resource && service.releaseOriginalUi({ card, resourceId: resource.resourceId })]); } };
    return mount;
  };
  const anchors = [];
  for (const declaration of value.templates) {
    const anchor = doc.createComment('author-template'); target.append(anchor); anchors.push(anchor);
    mounts.push(await mountTemplate(declaration, anchor));
  }
  let publication = 0, rebuilding;
  function replaceMounts(entries) {
    rebuilding = Promise.all(entries.map(async ({ index, removal }) => {
      await removal;
      if (retired) return;
      mounts[index] = await mountTemplate(value.templates[index], anchors[index]);
    })).finally(() => { rebuilding = undefined; });
    return rebuilding;
  }
  const hasMountedTemplate = id => !retired && mounts.some(mount => mount.id === id && mount.iframe && target.contains(mount.iframe));
  const publish = next => {
    if (visualUiScopeKey(next.memoryScope) !== visualUiScopeKey(value.scope)) throw uiError('ORIGINAL_UI_SCOPE', '原面板不能跨会话更新');
    if (retired) return;
    checkRoots(next);
    if (scoped) {
      if (next.visualUi.snapshot.revision < latestRevision) {
        // A late poll may prompt another permission check, never a data publish.
        return Promise.all(mounts.filter(mount => mount.dynamic).map(mount => mount.check(next)));
      }
      latestRevision = next.visualUi.snapshot.revision;
    }
    if (rebuilding) return rebuilding.then(() => publish(next));
    const current = ++publication;
    const commit = () => {
      if (retired || current !== publication) return;
      // The exact same filtered projection decides whether to remount and
      // what to deliver. A private or discarded value cannot restart a script.
      const previous = state.getSnapshot(), replace = [];
      try {
        projection = snapshotOf(next);
      } catch (error) {
        if (boundFooter) {
          retired = true;
          void Promise.all(mounts.map(mount => mount.remove()));
          st.onBoundInvalid?.(error);
          return;
        }
        throw error;
      }
      subscriber?.({ revision: projection.revision, state: projection.values });
      const snapshot = state.getSnapshot();
      const frames = snapshot !== previous && value.templates.map(row => panelSnapshot(next, row, snapshot));
      if (snapshot !== previous) {
        for (const [index, mount] of mounts.entries()) {
          if (mount.dynamic && mount.rebuild?.(frames[index])) replace.push({ index, removal: mount.remove() });
        }
      }
      play = next;
      const replaced = new Set(replace.map(entry => entry.index));
      for (const [index, mount] of mounts.entries()) {
        if (replaced.has(index) || mount.stale) continue;
        if (mount.dynamic && mount.ready) void mount.deliver({ type: 'original-ui:messages', token: mount.token,
          messages: messagesOf(next, mount.grouped), ...(next.helperReadState ? {
            helperReadState: authorHelperProjection(panelHelper(next, value.templates[index])) } : {}) });
        if (frames) {
          if (mount.dynamic) void mount.deliver({ type: 'original-ui:state', token: mount.token, snapshot: frames[index] });
          else mount.refresh?.(frames[index]);
        }
      }
      if (replace.length) return replaceMounts(replace);
    };
    const dynamic = mounts.filter(mount => mount.dynamic);
    if (!dynamic.length) return commit();
    return Promise.all(dynamic.map(mount => mount.check(next))).then(commit);
  };
  return { state, bridge, hasMountedTemplate, publish,
    checkPendingAppend(next) {
      if (retired) return;
      if (!mounts.some(mount => mount.hasPendingAppend?.())) return;
      let nextProjection;
      try { nextProjection = snapshotOf(next); }
      catch { return; }
      for (const [index, mount] of mounts.entries()) {
        if (mount.hasPendingAppend?.()) mount.recheckPendingAppend(panelSnapshot(next, value.templates[index], nextProjection));
      }
    },
    updateTheme(mode) {
    themeMode = mode;
    for (const mount of mounts) mount.updateTheme?.(mode);
  }, async close() {
    retired = true; await rebuilding;
    await Promise.all(mounts.map(mount => mount.remove())); anchors.forEach(anchor => anchor.remove());
    if (bridge) await bridge.retire();
    state.dispose();
  } };
}

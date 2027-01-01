import { downloadPanelAsset } from './st-panel-resource-host.mjs';
import { indexPanelDeclarations } from './st-panel-declarations.mjs';
import { projectMessageDisplay } from '../client/runtime-shell/message-display.mjs';
import { htmlAuthorPanelFences } from '../compatibility/html-author-panels.mjs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parse } from '../compatibility/st-compat/vendor/acorn.mjs';
import { join } from 'node:path';
import { createAtomicJsonFile } from './batch1-02-host-support.mjs';
import { checkedPath, leaf } from './rph-0.2-real-host-files.mjs';

const endpoint = '/api/rph-0.2/ui-capabilities';
const fail = (code, message) => Object.assign(new Error(message), { code });

/** Resolve imports against the author's URL, not the loopback resource route. */
export function rewriteOriginalUiScript(source, base, resourceUrl) {
  const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowReturnOutsideFunction: true });
  const edits = [], nodes = [tree];
  while (nodes.length) {
    const node = nodes.pop();
    if (['ImportDeclaration', 'ImportExpression', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) && typeof node.source?.value === 'string') {
      const url = new URL(node.source.value, base).href;
      if (/^https?:/.test(url)) edits.push({ start: node.source.start, end: node.source.end, text: JSON.stringify(resourceUrl(url, 'module')) });
    }
    if (node.type === 'MemberExpression' && node.object?.type === 'MetaProperty' && node.object.meta.name === 'import' && node.property.name === 'url')
      edits.push({ start: node.start, end: node.end, text: JSON.stringify(base) });
    if (node.type === 'CallExpression') {
      const callee = node.callee;
      const fetchCall = callee.type === 'Identifier' && callee.name === 'fetch' || callee.type === 'MemberExpression' &&
        !callee.computed && callee.object?.name === 'window' && callee.property.name === 'fetch';
      const loadCall = callee.type === 'MemberExpression' && !callee.computed && callee.property.name === 'load' &&
        callee.object.type === 'CallExpression' && ['$', 'jQuery'].includes(callee.object.callee.name);
      if ((fetchCall || loadCall) && typeof node.arguments[0]?.value === 'string') {
        const url = new URL(node.arguments[0].value, base).href;
        if (/^https?:/.test(url)) resourceUrl(url, loadCall ? 'html' : 'fetch');
      }
    }
    for (const child of Object.values(node)) for (const item of Array.isArray(child) ? child : [child])
      if (item && typeof item === 'object' && typeof item.type === 'string') nodes.push(item);
  }
  for (const edit of edits.sort((a, b) => b.start - a.start)) source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  return source;
}

/** Same CSS grammar as originalUiCssResources; preserve media/layer qualifiers and data URLs. */
export function rewriteOriginalUiCss(source, base, resourceUrl) {
  return source.replace(/\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*(["']?)(.*?)\1\s*\)|(["'])(.*?)\3)|url\(\s*(?:(["'])(.*?)\5|([^)]*))\s*\)/gi,
    (whole, importQuote, importUrl, stringQuote, stringUrl, urlQuote, quotedUrl, plainUrl) => {
      if (whole.startsWith('/*')) return whole;
      const imported = /^@import/i.test(whole), value = (imported ? importUrl ?? stringUrl : quotedUrl ?? plainUrl).trim();
      if (!value || /^(?:data:|blob:|#)/i.test(value)) return whole;
      const resolved = new URL(value, base);
      if (!/^https?:$/.test(resolved.protocol)) return whole;
      const url = resourceUrl(resolved.href, imported ? 'css' : 'binary');
      return imported ? `@import url("${url}")` : `url("${url}")`;
    });
}

const decodeAttribute = value => value.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");

// These are the exact existing externalOriginalRuntime library dependencies,
// requested only when an issued author's code uses the corresponding global.
function declareOriginalLibraries(source, resourceUrl) {
  if (/\bVue\b/.test(source)) resourceUrl('https://testingcf.jsdelivr.net/npm/vue@3.5.22/+esm', 'module');
  if (/\b_\s*[.(]/.test(source)) resourceUrl('https://testingcf.jsdelivr.net/npm/lodash@4.17.21/+esm', 'module');
  if (/\bz\s*\./.test(source)) resourceUrl('https://testingcf.jsdelivr.net/npm/zod@4.1.12/+esm', 'module');
}

function rewriteOriginalUiHtml(source, base, resourceUrl) {
  return source.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<style\b([^>]*)>([\s\S]*?)<\/style\s*>|<[a-z][^>]*>/gi,
    (whole, scriptAttributes, script, styleAttributes, css) => {
      if (scriptAttributes !== undefined) {
        const module = /\btype\s*=\s*["']module["']/i.test(scriptAttributes);
        const attributes = scriptAttributes.replace(/(\bsrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
          (_, prefix, double, single, plain) => `${prefix}"${resourceUrl(new URL(decodeAttribute(double ?? single ?? plain), base).href, module ? 'module' : 'script')}"`);
        const executable = !/\btype\s*=\s*["'](?!module["']|(?:text|application)\/(?:java|ecma)script["'])/i.test(attributes);
        if (executable && !/\bdata-original-ui-library\b/i.test(attributes)) declareOriginalLibraries(script, resourceUrl);
        return `<script${attributes}>${executable && script.trim() ? rewriteOriginalUiScript(script, base, resourceUrl) : script}</script>`;
      }
      if (styleAttributes !== undefined) return `<style${styleAttributes}>${rewriteOriginalUiCss(css, base, resourceUrl)}</style>`;
      const tag = /^<([a-z]+)/i.exec(whole)[1].toLowerCase();
      let updated = whole.replace(/(\bstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/i, (_, prefix, double, single) => {
        const value = rewriteOriginalUiCss(decodeAttribute(double ?? single), base, resourceUrl).replaceAll('"', '&quot;');
        return `${prefix}"${value}"`;
      });
      const attribute = tag === 'link' ? 'href' : ['img', 'audio', 'video', 'source', 'track', 'iframe'].includes(tag) ? 'src' : null;
      if (attribute) updated = updated.replace(new RegExp(`(\\b${attribute}\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'),
        (_, prefix, double, single, plain) => {
          const value = decodeAttribute(double ?? single ?? plain);
          if (/^(?:data:|blob:|#)/i.test(value)) return _;
          const resolved = new URL(value, base);
          if (!/^https?:$/.test(resolved.protocol)) return _;
          // preconnect hints are not resource fetches; do not route them as stylesheets.
          const kind = tag === 'link' ? /\brel\s*=\s*["']stylesheet["']/i.test(whole) ? 'css' : 'hint' : tag === 'iframe' ? 'html' : 'binary';
          const url = resourceUrl(resolved.href, kind);
          return kind === 'hint' ? _ : `${prefix}"${url}"`;
        });
      if (tag === 'video') updated = updated.replace(/(\bposter\s*=\s*)(?:"([^"]*)"|'([^']*)')/i,
        (_, prefix, double, single) => `${prefix}"${resourceUrl(new URL(decodeAttribute(double ?? single), base).href, 'binary')}"`);
      return updated;
    });
}

function declaredResources(play) {
  const resources = new Map();
  const record = (url, kind) => {
    if (/^https?:\/\//i.test(url)) {
      const canonical = new URL(url).href;
      if (!resources.has(canonical)) resources.set(canonical, new Set());
      resources.get(canonical).add(kind);
    }
    return url;
  };
  const rows = [...play.originalUi?.templates ?? [], ...play.originalUi?.helperScripts ?? [],
    ...(play.displayRules ?? []).map(row => ({ html: row.replaceString ?? row.replacement ?? '' }))];
  // The opening is issued from the original card; later model messages cannot declare resources.
  const opening = play.messages?.find(row => row.messageId === 'opening');
  if (opening) {
    rows.push({ html: opening.text });
    // Original greetings also declare image URLs in status/template protocol fields.
    // Later model messages still cannot add resource declarations.
    for (const match of String(opening.text ?? '').matchAll(/https?:\/\/[^\s<>"'|]+/g)) record(match[0], 'binary');
  }
  for (const row of rows) {
    if (row.html) rewriteOriginalUiHtml(row.html, 'http://127.0.0.1/', record);
    if (row.css) rewriteOriginalUiCss(row.css, 'http://127.0.0.1/', record);
    if (row.script) { declareOriginalLibraries(row.script, record); rewriteOriginalUiScript(row.script, 'http://127.0.0.1/', record); }
  }
  return resources;
}

export function originalScriptDomains(play) {
  const domains = new Set();
  // Invalid legacy templates must not make opening an otherwise playable AT card fail.
  try {
    for (const [url,kinds] of declaredResources(play)) {
      if (![...kinds].some(kind=>['script','module','html','fetch'].includes(kind))) continue;
      const address = new URL(url);
      if (address.protocol==='https:' && !address.port && !address.username && !address.password) domains.add(address.hostname);
    }
  } catch (error) {
    if (!(error instanceof SyntaxError || error.code==='ERR_INVALID_URL')) throw error;
    return [];
  }
  return [...domains].sort();
}

const stalePanel = () => fail('CUSTOM_UI_CAPABILITY_STALE', '消息面板已变化，请重新打开');

// Reproduce the AT reader's depth and panel ordering, never a caller-supplied document.
function messageSource(play, pack, binding) {
  const { messageId, sourceEntryId, panelIndex, revision } = binding;
  if (play.runtimeId !== 'agent-tavern' || !pack || typeof revision !== 'string' || !revision || play.revision !== revision ||
      !Number.isSafeInteger(panelIndex) || panelIndex < 0 || typeof messageId !== 'string' || !messageId ||
      typeof sourceEntryId !== 'string' || !sourceEntryId) throw stalePanel();
  if (play.cardGrants?.card_iframe === false || play.stShellState?.displayOnly || play.cardSourceFamily === 'legacy-st') return;
  const messages = play.messages, index = messages.findIndex(row => row.messageId === messageId);
  if (index < 0 || messages[index].role !== 'assistant' || messages.findLastIndex(row => row.messageId === messageId) !== index)
    throw stalePanel();
  const selected = rows => {
    const matches = rows?.filter(row => row.id === sourceEntryId);
    if (matches?.length !== 1 || matches[0].disabled || matches[0].enabled === false || matches[0].promptOnly) return;
    const { replaceString, replacement, ...conditions } = matches[0];
    return { template: replaceString ?? replacement, conditions };
  };
  const source = selected(pack.displayRules), display = selected(play.displayRules);
  if (!source || !display || !isDeepStrictEqual(source.conditions, display.conditions)) return;
  const original = source.template, projected = display.template;
  if (typeof original !== 'string' || !original.includes('https://') || typeof projected !== 'string') return;
  const text = messages[index].displayText ?? messages[index].text, lastMessageId = messages.length - 1;
  const view = projectMessageDisplay(text, { runtimeId: play.runtimeId, rules: play.displayRules,
    depth: lastMessageId - index, lastMessageId, templateProtocol: play.originalUi?.templateProtocol,
    cardTitle: pack.title, data: play.visualUi?.snapshot?.values });
  const panel = view.authorPanels?.[panelIndex];
  if (panel?.sourceEntryId !== sourceEntryId) throw stalePanel();
  if (panel.grouped) return;
  // Library injection may change projected bytes. Match one exact surviving
  // projected fence, then restrict declarations to its original counterpart.
  const raw = htmlAuthorPanelFences(original), shown = htmlAuthorPanelFences(projected);
  const at = shown.findIndex(row => row.html === panel.html);
  if (raw.length !== shown.length || at < 0 || shown.findLastIndex(row => row.html === panel.html) !== at) return;
  return { text, original: raw[at].html, html: panel.html };
}

/** The capability lease owns every request; no credential or other work data enters it. */
export function createOriginalUiResourceHost({ gate: publishedGate, bindTrial, readPlay, readWork, persistenceRoot, fetchImpl = globalThis.fetch, onRequest = () => {} }) {
  const leases = new Map(); let retired = false;
  const check = lease => {
    if (retired || !lease || lease.trial?.signal.aborted) throw fail('ORIGINAL_UI_RESOURCE_CLOSED', '原面板资源会话已关闭');
    const gate = lease.trial?.gate ?? publishedGate;
    gate.assertGranted(lease.trial?.card ?? lease.card, gate.resourceVersion ? 'card_iframe' : 'network_fetch');
  };
  async function readSource({ card, scope, binding, trial }) {
    if (['workspaceId', 'runtimeId', 'workId'].some(key => scope[key] !== card[key])) throw stalePanel();
    const play = await (trial?.readPlay ?? readPlay)({ runtimeId: card.runtimeId, workId: card.workId, sessionId: scope.sessionId });
    if (['workspaceId', 'runtimeId', 'workId', 'cardRevision'].some(key => play.cardUiIdentity?.[key] !== card[key]) ||
        ['sessionId', 'branchId'].some(key => !scope[key] || play.memoryScope?.[key] !== scope[key])) throw stalePanel();
    // The internal playRead precedes the public cardCapabilities projection.
    if ((trial?.gate ?? publishedGate).enabled?.(trial?.card ?? card) !== true) return;
    // Resource GETs have an existing lease but no RPC principal. Keep the pack
    // captured by the authenticated trial, never a later library lookup by ID.
    const work = trial ? trial.work : readWork?.(card.workId);
    const pack = work && [work.pack, ...work.history].find(row => row.version === card.cardRevision);
    return messageSource(play, pack, binding);
  }
  async function prepareImages(card, scope, trial, binding) {
    const gate = trial?.gate ?? publishedGate;
    if (card.runtimeId !== 'agent-tavern' || !binding || !gate.resourceVersion) throw stalePanel();
    const lease = { card: { ...card }, trial, scope: { ...scope }, binding: { ...binding } };
    const source = await readSource(lease);
    if (!source) return {};
    const id = lease.binding.sourceEntryId;
    const declarations = indexPanelDeclarations({ rules: [{ id, replaceString: source.original }] }, true);
    const rows = declarations.resolve({ sourceEntryId: id, html: source.html });
    const images = new Map();
    check(lease);
    for (const { kind, url } of rows) if (kind === 'image')
      images.set(url, gate.resourceVersion(trial?.card ?? lease.card, kind, url));
    if (!images.size) return {};
    const resourceId = randomUUID();
    Object.assign(lease, { source, images, count: 0, bytes: 0 });
    leases.set(resourceId, lease);
    if (trial) {
      lease.expire = () => leases.delete(resourceId);
      trial.signal.addEventListener('abort', lease.expire, { once: true });
    }
    return { resourceId, url: endpoint + '?originalUi=' + resourceId, imageUrls: [...images.keys()] };
  }
  async function readImage(id, lease, url, kind) {
    const gate = lease.trial?.gate ?? publishedGate;
    if (kind !== 'image' || !lease.images.has(url)) throw fail('ORIGINAL_UI_RESOURCE_UNDECLARED', '图片不属于该消息面板');
    const verify = () => {
      check(lease);
      if (leases.get(id) !== lease || gate.resourceVersion(lease.trial?.card ?? lease.card, kind, url) !== lease.images.get(url))
        throw fail('CUSTOM_UI_CAPABILITY_DENIED', '素材许可已变化');
    };
    const recheck = async () => {
      verify();
      const current = await readSource(lease);
      if (!current || current.text !== lease.source.text || current.html !== lease.source.html ||
          current.original !== lease.source.original) throw stalePanel();
      verify();
    };
    if (++lease.count > 96) throw fail('ST_PANEL_RESOURCE_LIMIT', '单面板资源次数已达上限');
    verify();
    const signal = AbortSignal.any([AbortSignal.timeout(15000), ...(lease.trial ? [lease.trial.signal] : [])]);
    // The downloader awaits this after DNS before connecting, then after decoding.
    const { value } = await downloadPanelAsset({ url, kind }, signal, recheck).catch(error => {
      if (error.code === 'CUSTOM_UI_CAPABILITY_STALE' || error.code === 'CUSTOM_UI_CAPABILITY_DENIED' ||
          error.code === 'ORIGINAL_UI_RESOURCE_CLOSED') throw error;
      const code = /^ST_PANEL_RESOURCE_[A-Z_]+$/.test(error.code) ? error.code : 'ST_PANEL_RESOURCE_FETCH';
      throw fail(code, '消息面板图片未能加载');
    });
    verify();
    const body = Buffer.from(value.bodyBase64, 'base64');
    lease.bytes += body.length;
    if (lease.bytes > 24 * 1024 * 1024) throw fail('ST_PANEL_RESOURCE_LIMIT', '面板素材超出容量上限');
    return { body, type: value.contentType };
  }
  return Object.freeze({
    async prepare(input) {
      const { card, scope, document } = input;
      const trial = bindTrial?.(card);
      check({ card, trial });
      if (input.messagePanel !== undefined) return prepareImages(card, scope, trial, input.messagePanel);
      const play = await readPlay({ runtimeId: card.runtimeId, workId: card.workId, sessionId: scope.sessionId });
      if (['workspaceId', 'runtimeId', 'workId', 'cardRevision'].some(key => play.cardUiIdentity?.[key] !== card[key]) ||
        ['sessionId', 'branchId'].some(key => play.memoryScope?.[key] !== scope[key]))
        throw fail('CUSTOM_UI_CAPABILITY_STALE', '外置面板不属于当前作品卡版本与会话');
      if (typeof document !== 'string') throw fail('ORIGINAL_UI_DECLARATION', '外置面板缺少原文档');
      const id = randomUUID();
      const allowed = declaredResources(play);
      const local = (url, kind) => `${endpoint}?originalUi=${id}&url=${encodeURIComponent(url)}&kind=${kind}`;
      const work = trial ? trial.work : readWork?.(card.workId);
      const pack = work && [work.pack, ...work.history].find(pack => pack.version === card.cardRevision);
      if (work && !pack) throw fail('CUSTOM_UI_CAPABILITY_STALE', '外置面板的卡版本定义已丢失');
      const stateKeys = pack ? Object.keys(pack.stateSchema) : null;
      const root = trial?.persistenceRoot ?? persistenceRoot;
      const storage = root && createAtomicJsonFile({ file: await checkedPath(join(root, 'original-ui-storage',
        ...[card.workspaceId, card.runtimeId, card.workId, card.cardRevision, scope.sessionId, scope.branchId].map(leaf), 'local.json')) });
      const seed = storage ? await storage.read() ?? {} : null;
      const issued = document.replace('<head>', `<head><script>window.__originalUiStateKeys=${JSON.stringify(stateKeys).replaceAll('<', '\\u003c')};window.__originalUiStorage=${JSON.stringify(seed).replaceAll('<', '\\u003c')};</script>`);
      const projected = rewriteOriginalUiHtml(issued, 'http://127.0.0.1/', local);
      const lease = { card, trial, document: projected, storage, allowed };
      check(lease);
      if (trial) {
        lease.expire = () => leases.delete(id);
        trial.signal.addEventListener('abort', lease.expire, { once: true });
      }
      leases.set(id, lease);
      return { resourceId: id, url: `${endpoint}?originalUi=${id}` };
    },
    release(input) {
      const lease = leases.get(input.resourceId);
      if (lease && ['workspaceId', 'runtimeId', 'workId', 'cardRevision'].some(key => lease.card[key] !== input.card[key]))
        throw fail('ORIGINAL_UI_SCOPE', '资源会话不属于当前作品卡');
      lease?.trial?.signal.removeEventListener('abort', lease.expire);
      leases.delete(input.resourceId); return { released: true };
    },
    async writeStorage(input) {
      const lease = leases.get(input.resourceId); check(lease);
      if (['workspaceId', 'runtimeId', 'workId', 'cardRevision'].some(key => lease.card[key] !== input.card[key]))
        throw fail('ORIGINAL_UI_SCOPE', '存储不属于当前作品卡');
      if (!lease.storage) throw fail('ORIGINAL_UI_STORAGE_UNAVAILABLE', '宿主未提供原面板持久存储');
      if (!['set', 'remove', 'clear'].includes(input.op) || (input.op !== 'clear' && typeof input.key !== 'string') ||
        (input.op === 'set' && typeof input.value !== 'string')) throw fail('ORIGINAL_UI_STORAGE_INPUT', '原面板存储操作无效');
      return lease.storage.change(current => {
        check(lease); const value = Object.assign(Object.create(null), input.op === 'clear' ? {} : current);
        if (input.op === 'set') value[input.key] = input.value;
        if (input.op === 'remove') delete value[input.key];
        return { value, result: { saved: true } };
      });
    },
    async handle(request, response) {
      const requestUrl = new URL(request.url, `http://${request.headers.host}`);
      if (request.method !== 'GET' || requestUrl.pathname !== endpoint || !requestUrl.searchParams.has('originalUi')) return false;
      try {
        const id = requestUrl.searchParams.get('originalUi'), lease = leases.get(id); check(lease);
        const resourceUrl = (url, kind) => {
          const canonical = new URL(url).href;
          if (!lease.allowed.has(canonical)) lease.allowed.set(canonical, new Set());
          lease.allowed.get(canonical).add(kind);
          return `${requestUrl.origin}${endpoint}?originalUi=${id}&url=${encodeURIComponent(canonical)}&kind=${kind}`;
        };
        const url = requestUrl.searchParams.get('url'), kind = requestUrl.searchParams.get('kind');
        let body = lease.document, type = 'text/html; charset=utf-8';
        if (lease.images) {
          ({ body, type } = await readImage(id, lease, url, kind));
        } else if (url) {
          if (!/^https?:\/\//i.test(url)) throw fail('ORIGINAL_UI_RESOURCE_URL', '外置资源须使用 HTTP(S)');
          if (!lease.allowed.get(new URL(url).href)?.has(kind)) {
            onRequest({ url, kind, blocked: true, code: 'ORIGINAL_UI_RESOURCE_UNDECLARED' });
            throw fail('ORIGINAL_UI_RESOURCE_UNDECLARED', `${url}：不属于当前卡声明或已加载的静态依赖`);
          }
          const gate = lease.trial?.gate ?? publishedGate;
          let result;
          if (gate.resourceVersion) {
            const card = lease.trial?.card ?? lease.card;
            const version = gate.resourceVersion(card,kind,url);
            const recheck = () => {
              check(lease);
              if (leases.get(id) !== lease || version !== gate.resourceVersion(card,kind,url))
                throw fail('CUSTOM_UI_CAPABILITY_DENIED','素材许可已变化');
            };
            const signal = AbortSignal.any([AbortSignal.timeout(15000), ...(lease.trial ? [lease.trial.signal] : [])]);
            const asset = await downloadPanelAsset({url,kind},signal,recheck);
            recheck();
            result = { base64:asset.value.bodyBase64, type:asset.value.contentType, url };
          } else {
            const channel = gate.bindScript({ card: lease.trial?.card ?? lease.card, handlers: { network_fetch: async ({ signal }) => {
              let upstream;
              try { upstream = await fetchImpl(url, { credentials: 'omit', redirect: 'error', signal }); }
              catch (error) { onRequest({ url, kind, error: error.message, cause: error.cause?.message }); throw error; }
              onRequest({ url, kind, status: upstream.status });
              if (!upstream.ok) throw fail('CUSTOM_UI_ORIGINAL_RESOURCE_HTTP', `${url}：HTTP ${upstream.status}`);
              return { base64: Buffer.from(await upstream.arrayBuffer()).toString('base64'), type: upstream.headers.get('content-type') ?? '', url: upstream.url || url };
            } } });
            try { result = await channel.request({ capability: 'network_fetch', payload: {}, signal: lease.trial?.signal }); } finally { await channel.close(); }
          }
          body = Buffer.from(result.base64, 'base64'); type = result.type;
          if (kind === 'module') { body = rewriteOriginalUiScript(body.toString('utf8'), result.url, resourceUrl); type = 'text/javascript; charset=utf-8'; }
          else if (kind === 'html') body = rewriteOriginalUiHtml(body.toString('utf8'), result.url, resourceUrl);
          else if (kind === 'css') body = rewriteOriginalUiCss(body.toString('utf8'), result.url, resourceUrl);
        }
        check(lease);
        response.writeHead(200, { 'content-type': type, 'x-content-type-options':'nosniff', 'cache-control': 'no-store', 'access-control-allow-origin': '*',
          ...(url ? {} : { 'content-security-policy': `default-src 'none'; script-src 'unsafe-inline' ${requestUrl.origin}${endpoint}; style-src 'unsafe-inline' ${requestUrl.origin}${endpoint}; img-src data: blob: ${requestUrl.origin}${endpoint}; font-src data: ${requestUrl.origin}${endpoint}; media-src data: blob: ${requestUrl.origin}${endpoint}; connect-src ${requestUrl.origin}${endpoint}; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'` }) });
        response.end(body);
      } catch (error) {
        response.writeHead(400, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
        response.end(JSON.stringify({ error: { code: error.code ?? 'ORIGINAL_UI_RESOURCE_FETCH', message: error.message } }));
      }
      return true;
    },
    close() { retired = true; leases.clear(); },
  });
}

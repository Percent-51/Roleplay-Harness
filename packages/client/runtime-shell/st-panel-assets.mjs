import { panelResourceEvidence, panelResourceSummary } from './panel-resource-feedback.mjs';
import { panelResourceCache } from './st-panel-memory.mjs';
import { panelCssUrls } from './st-card-panel-resources.mjs';

const failure = (code, message) => Object.assign(new Error(message), { code });
function publicAddress(url) {
  if (typeof url !== 'string' || !URL.canParse(url)) return;
  const address = new URL(url);
  if (address.protocol === 'https:' && !address.username && !address.password && !address.port && !address.hash &&
      address.hostname.includes('.') && !/(?:^|\.)(?:localhost|local|internal|home|lan|\d+)\.?$/i.test(address.hostname)) return address;
}
const kinds = new Map([
  ['binary', /^(?:image\/(?:png|jpeg|gif|webp|avif)|audio\/(?:mpeg|wav|ogg|mp4|webm|aac)|video\/(?:mp4|webm|ogg)|font\/(?:woff2?|ttf|otf))$/],
  ['image', /^image\/(?:png|jpeg|gif|webp|avif)$/], ['css', /^text\/css$/],
  ['script', /^(?:application|text)\/(?:java|ecma)script$/],
  ['remote-document', /^(?:text\/(?:html|plain)|application\/xhtml\+xml)$/],
]);

/** No browser fetch fallback. A port is responsible for DNS/redirect policy and the original card binding. */
export function panelResourceChannel({ panel, binding, loadPanelResource, check, onDiagnostic, session, win, compatible = false, publicMedia = false, resourceEpoch }) {
  const cache = !compatible && session ? panelResourceCache(session, win) : undefined;
  function charge(size) {
    total += size;
    if (total > 24 * 1024 * 1024 || size > 8 * 1024 * 1024) throw failure('ST_PANEL_RESOURCE_LIMIT', '面板素材超出容量上限');
  }
  const controller = new AbortController(), pending = new Map(), failures = new Map();
  const cacheKey = ref => resourceEpoch === undefined ? ref : resourceEpoch + ':' + ref;
  const declared = new Set(panel.resources.map(row => `${row.kind}:${row.url}`));
  let count = 0, total = 0, failedStartup;
  // Keep the asset identity private: two files on the same site can fail and
  // recover independently, even when their display labels are identical.
  function diagnostic(code) {
    const rows = [...failures.values()].filter(row => row.code === code);
    if (!rows.length) return;
    const items = [...new Set(rows.map(row => row.item))].slice(0, 24);
    const resource = rows[0].resource;
    const same = resource && rows.every(row => row.resource?.kind === resource.kind &&
      row.resource.stage === resource.stage && row.resource.upstreamStatus === resource.upstreamStatus && row.resource.depth === resource.depth);
    return { items, ...(same && { resource: { ...resource } }) };
  }
  const publish = code => {
    const details = diagnostic(code) ?? { items: [] };
    try {
      onDiagnostic({ code, severity: 'info', messageId: binding.messageId, title: panel.cardTitle,
        sourceEntryId: panel.sourceEntryId, summary: details.items.length ? panelResourceSummary(code, details.resource) : '', ...details });
    } catch { /* Diagnostics cannot veto another dependency. */ }
  };
  function remember(key, next) {
    const old = failures.get(key);
    if (old?.item === next?.item) return;
    if (next) failures.set(key, next);
    else failures.delete(key);
    if (old && old.code !== next?.code) publish(old.code);
    if (next) publish(next.code);
  }
  async function read(url, kind) {
    if (!kinds.has(kind) || kind === 'binary' && !binding.templateId || typeof url !== 'string' || !(declared.has(`${kind}:${url}`) ||
      publicMedia && kind === 'binary' && binding.templateId ||
      compatible && URL.canParse(url) && panel.resources.some(row => URL.canParse(row.url) && new URL(row.url).origin === new URL(url).origin)))
      throw failure('ST_PANEL_RESOURCE_UNDECLARED', '未在原始模板中声明此资源');
    if (!publicAddress(url))
      throw failure('ST_PANEL_RESOURCE_ORIGIN', '须为允许的公开 HTTPS 来源');
    if (++count > 96) throw failure('ST_PANEL_RESOURCE_LIMIT', '单面板资源次数已达上限');
    const hit = cache?.assets.read(cacheKey(kind + ':' + url));
    if (hit) { charge(hit.size); return hit; }
    const signal = AbortSignal.any([controller.signal, ...(cache ? [cache.controller.signal] : []), AbortSignal.timeout(15000)]);
    const result = await new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(failure('ST_PANEL_RESOURCE_TIMEOUT', '资源已超时或面板关闭')), { once: true });
      Promise.resolve(loadPanelResource({ ...structuredClone(binding), url, kind, signal })).then(resolve, reject);
    });
    if (result?.url !== url) throw failure('ST_PANEL_RESOURCE_ORIGIN', '资源来源与申请地址不同');
    if (!Number.isInteger(result.status) || result.status < 200 || result.status >= 300)
      throw Object.assign(failure('ST_PANEL_RESOURCE_HTTP', '素材请求未成功'), { resource: { kind, upstreamStatus: result.status } });
    const type = String(result.contentType).split(';')[0].trim().toLowerCase();
    if (!kinds.get(kind).test(type) || typeof result.bodyBase64 !== 'string') throw failure('ST_PANEL_RESOURCE_TYPE', '资源类型与声明不符');
    if (!result.bodyBase64.length || result.bodyBase64.length > 11184812) throw failure('ST_PANEL_RESOURCE_LIMIT', '资源为空或超过 8 MiB');
    let bytes, value;
    try {
      bytes = atob(result.bodyBase64);
      charge(bytes.length);
      value = kind === 'image' || kind === 'binary' ? `data:${type};base64,${result.bodyBase64}` : new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes, ch => ch.charCodeAt(0)));
    } catch (error) {
      if (error.code === 'ST_PANEL_RESOURCE_LIMIT') throw error;
      throw failure('ST_PANEL_RESOURCE_DECODE', '素材无法解码');
    }
    return { value, size: bytes.length };
  }
  // A literal document loader can pass the original Unicode path while its
  // declaration already uses URL.href. No other URL rewrite is a declaration.
  function documentAddress(url) {
    if (typeof url !== 'string' || url.length > 2048 || /[\s\\{}$<>#\uD800-\uDFFF]/u.test(url)) return url;
    const [beforeQuery] = url.split('?', 1);
    if (!/[^\x00-\x7f]/.test(beforeQuery)) return url;
    const address = publicAddress(url);
    if (!address || !url.startsWith(address.origin + '/') || !declared.has('remote-document:' + address.href)) return url;
    const encoded = beforeQuery.replace(/[^\x00-\x7f]+/gu, encodeURIComponent) + url.slice(beforeQuery.length);
    if (encoded !== address.href || panel.resources.filter(row => row.kind === 'remote-document' && row.url === encoded).length !== 1) return url;
    return encoded;
  }
  async function request(url, kind) {
    if (kind === 'remote-document') url = documentAddress(url);
    const key = `${kind}:${url}`;
    try {
      await check(kind, url); controller.signal.throwIfAborted();
      cache?.controller.signal.throwIfAborted();
      // Preloading and the original loader's first fetch are one opening.
      // Report that failure to the loader once; a later retry is a new read.
      if (failedStartup?.key === key) throw failedStartup.error;
      if (!pending.has(key)) pending.set(key, read(url, kind).finally(() => pending.delete(key)));
      const item = await pending.get(key);
      await check(kind, url); controller.signal.throwIfAborted();
      cache?.controller.signal.throwIfAborted();
      cache?.assets.write(cacheKey(key), item, 2 * (item.value.length + key.length));
      remember(key, undefined);
      return item.value;
    } catch (cause) {
      if (failedStartup && cause === failedStartup.error) {
        failedStartup = undefined;
        throw cause; // Already reported and sanitized during preloading.
      }
      const code = /^(?:ST_PANEL_RESOURCE_[A-Z_]+|CUSTOM_UI_CAPABILITY_[A-Z_]+|ST_AUTHOR_PANEL_SCOPE)$/.test(cause.code) ? cause.code : 'ST_PANEL_RESOURCE_FETCH';
      if (!controller.signal.aborted) {
        const resource = kinds.has(kind) ? panelResourceEvidence(kind, code, cause.resource) : undefined;
        const host = declared.has(key) ? publicAddress(url)?.hostname ?? '受限地址'
          : code === 'ST_PANEL_RESOURCE_UNDECLARED' ? '未声明来源' : '关联素材';
        const item = [host, kinds.has(kind) ? kind : '资源', resource?.depth && '引用层级 ' + resource.depth,
          resource?.upstreamStatus && 'HTTP ' + resource.upstreamStatus, code, resource?.stage].filter(Boolean).join(' · ');
        // Invalid requests can arrive without entering the bounded loader.
        const id = declared.has(key) || failures.has(key) || (compatible && failures.size < 96 &&
          code !== 'ST_PANEL_RESOURCE_UNDECLARED' && publicAddress(url)) ? key : item;
        remember(id, { code, item, resource });
      }
      throw failure(code, '卡内资源未能加载');
    }
  }
  async function preloadDocument(url) {
    try { return await request(url, 'remote-document'); }
    catch (error) {
      failedStartup = { key: 'remote-document:' + documentAddress(url), error };
      return null;
    }
  }
  return { request, preloadDocument, diagnostic, close() {
    controller.abort();
    failedStartup = undefined;
    const codes = new Set([...failures.values()].map(row => row.code));
    failures.clear();
    for (const code of codes) publish(code);
  } };
}

/** Only the host document parser handles static dependencies. Keep script order and never parse downloaded text as markup. */
export async function preparePanelAssets(doc, html, request, base) {
  const parsed = new doc.defaultView.DOMParser().parseFromString(html, 'text/html');
  const work = [];
  for (const node of parsed.querySelectorAll('img[src],link[rel=stylesheet][href],script[src]')) {
    const kind = node.localName === 'img' ? 'image' : node.localName === 'link' ? 'css' : 'script';
    const attr = kind === 'css' ? 'href' : 'src';
    const raw = node.getAttribute(attr);
    const url = URL.canParse(raw, base) ? new URL(raw, base).href : raw;
    if (!/^https:\/\//i.test(url) || node.hasAttribute('integrity')) continue;
    work.push(request(url, kind).then(value => {
      if (kind === 'image') node.setAttribute('src', value);
      else if (kind === 'script') {
        node.removeAttribute('src'); node.textContent = value.replace(/<\/script/gi, '<\\/script');
      } else {
        const style = parsed.createElement('style'); style.textContent = value.replace(/<\/style/gi, '<\\/style'); node.replaceWith(style);
      }
    }, () => {})); // The channel already issued a failure receipt; preserve the local document.
  }
  for (const node of parsed.querySelectorAll('style,[style]')) {
    const style = node.localName === 'style', css = style ? node.textContent : node.getAttribute('style');
    if (!css.includes('https://')) continue;
    let rows;
    try { rows = panelCssUrls(css); } catch { continue; } // Unsupported syntax remains under CSP.
    for (const row of rows) if (row.url.startsWith('https://')) work.push(request(row.url, 'image').then(value => {
      if (style) node.textContent = node.textContent.replaceAll(row.url, value);
      else node.setAttribute('style', node.getAttribute('style').replaceAll(row.url, value));
    }, () => {}));
  }
  await Promise.all(work);
  return '<!doctype html>' + parsed.documentElement.outerHTML;
}

export { installPanelAssets } from '../../compatibility/st-compat/guest-assets.mjs';

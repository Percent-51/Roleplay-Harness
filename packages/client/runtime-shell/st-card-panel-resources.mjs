import { safeDisplayCss } from '../../compatibility/play-display-regex.mjs';
import { readLegacyTemplateExtension } from '../../compatibility/legacy-template-namespace.mjs';

const failure = (code, message, detail = {}) => Object.assign(new Error(message), { code, ...detail });
const localResource = value => /^data:(?:image\/(?:png|jpeg|gif|webp|svg\+xml)|font\/[\w.+-]+|application\/(?:font-woff|vnd.ms-fontobject))[,;]/i.test(value);

// Tokenize CSS URLs without splitting quoted data-SVG parentheses or semicolons.
export function panelCssUrls(css) {
  const rows = [], pattern = /url\s*\(/gi; let match;
  while ((match = pattern.exec(css))) {
    let i = pattern.lastIndex; while (/\s/.test(css[i] ?? '') && i < css.length) i++;
    const quote = /['"]/.test(css[i] ?? '') ? css[i++] : null, start = i;
    while (i < css.length && (quote ? css[i] !== quote : css[i] !== ')')) {
      if (css[i] === '\\') throw failure('ST_PANEL_CSS', 'CSS 资源转义尚未支持');
      i++;
    }
    const url = css.slice(start, i).trim(); if (quote) i++;
    while (/\s/.test(css[i] ?? '') && i < css.length) i++;
    if (css[i] !== ')' || !url) throw failure('ST_PANEL_CSS', 'CSS 资源引用不完整');
    rows.push({ start: match.index, end: i + 1, url }); pattern.lastIndex = i + 1;
  }
  return rows;
}

export function safePanelCss(css) {
  const rows = panelCssUrls(css); let probe = css;
  for (const row of rows.toReversed()) {
    if (!localResource(row.url)) throw failure('ST_PANEL_RESOURCE', '面板资源尚未通过受控加载', { url: row.url });
    probe = probe.slice(0, row.start) + 'none' + probe.slice(row.end);
  }
  safeDisplayCss(probe); return css;
}

function resourceNodes(doc, html) {
  const template = doc.createElement('template'); template.innerHTML = html;
  const references = [];
  for (const node of template.content.querySelectorAll('img[src]')) references.push({ url: node.getAttribute('src'), kind: 'image', apply: value => node.setAttribute('src', value) });
  for (const node of template.content.querySelectorAll('style,[style]')) {
    const css = node.localName === 'style' ? node.textContent : node.getAttribute('style');
    const urls = panelCssUrls(css); let updated = css;
    for (const row of urls.toReversed()) references.push({ url: row.url, kind: 'css', apply(value) {
      updated = updated.slice(0, row.start) + `url("${value}")` + updated.slice(row.end);
      if (node.localName === 'style') node.textContent = updated; else node.setAttribute('style', updated);
    } });
  }
  return { template, references };
}

/** Literal assets in the preserved author source are the allowlist, not model output. */
export function originalPanelTemplates(source) {
  if (source.uiTemplates !== undefined) return source.uiTemplates;
  return readLegacyTemplateExtension(source.extensions) ?? [];
}

export function declaredPanelUrls(doc, compiled) {
  const source = compiled.original?.data ?? compiled.original?.character ?? compiled.original ?? {};
  const strings = [source.first_mes, ...(source.alternate_greetings ?? []),
    ...(compiled.rules ?? []).map(row => row.replaceString),
    ...(compiled.authorTemplates ?? []).map(row => `<style>${row.css ?? ''}</style>${row.html ?? ''}`),
    ...originalPanelTemplates(source).map(row => typeof row === 'string' ? row : `<style>${row.css ?? ''}</style>${row.htmlTemplate ?? row.html ?? row.template ?? ''}`)];
  return new Set(strings.filter(value => typeof value === 'string').flatMap(html => {
    try { return resourceNodes(doc, html).references.map(row => row.url).filter(url => /^https?:\/\//i.test(url)); }
    catch { return []; } // Invalid source still fails when that specific surface is selected.
  }));
}

/** Binary resource adapter, used only as a handler behind the existing capability gate. */
export function createStPanelNetworkFetchHandler({ fetch: fetcher = globalThis.fetch } = {}) {
  return async ({ payload, signal }) => {
    try {
      const url = new URL(payload.url);
      if (!['https:', 'http:'].includes(url.protocol)) throw failure('CUSTOM_UI_PANEL_URL', '面板资源须为 HTTP 或 HTTPS');
      const response = await fetcher(url, { method: 'GET', credentials: 'omit', redirect: 'error',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000) });
      const bytes = new Uint8Array(await response.arrayBuffer()); let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { status: response.status, contentType: response.headers.get('content-type') ?? '', bodyBase64: btoa(binary) };
    } catch (cause) {
      if (/^CUSTOM_UI_/.test(cause.code ?? '')) throw cause;
      throw failure('CUSTOM_UI_PANEL_FETCH', cause.message, { cause });
    }
  };
}

export function createStPanelResourceLoader({ document: doc, scope, compiled, bridge = {} } = {}) {
  const allowed = declaredPanelUrls(doc, compiled), card = bridge.card;
  // The official read-only host projection omits source bytes. Its opening and
  // authorScripts-marked regex output are already identified as original content.
  const projectedOriginal = !compiled.original && !compiled.rules;
  const identityMatches = card && ['workspaceId', 'runtimeId', 'workId'].every(key => card[key] === scope[key]);
  const channel = identityMatches && bridge.capabilityGate?.bindScript && typeof bridge.panelNetworkFetch === 'function'
    ? bridge.capabilityGate.bindScript({ card, handlers: { network_fetch: bridge.panelNetworkFetch } }) : null;
  const cache = new Map(); let closed = false;
  return {
    async loadDocument(url, declaredPaths) {
      if (closed) throw failure('ST_PANEL_RETIRED', '原面板已关闭');
      if (!declaredPaths.includes(url)) throw failure('ST_PANEL_RESOURCE_UNDECLARED', '文档不属于原卡资源声明', { url });
      if (!channel) throw failure('CUSTOM_UI_CAPABILITY_DENIED', '外置文档未获逐卡网络授权', { url });
      const resolved = new URL(url, doc.baseURI);
      if (!['http:', 'https:'].includes(resolved.protocol)) throw failure('ST_PANEL_RESOURCE_UNDECLARED', '外置文档须为 HTTP 或 HTTPS', { url });
      bridge.capabilityGate.assertGranted(card, 'network_fetch');
      const result = await channel.request({ capability: 'network_fetch', payload: { url: resolved.href, method: 'GET', headers: [] } });
      if (closed) throw failure('ST_PANEL_RETIRED', '原面板已关闭');
      bridge.capabilityGate.assertGranted(card, 'network_fetch');
      if (result.status < 200 || result.status >= 300) throw failure('ST_PANEL_RESOURCE_HTTP', `外置文档 HTTP ${result.status}`, { url });
      if (!/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(result.contentType ?? '') || typeof result.bodyBase64 !== 'string')
        throw failure('ST_PANEL_RESOURCE_TYPE', '外置文档不是 HTML', { url });
      return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(result.bodyBase64), byte => byte.charCodeAt(0)));
    },
    async load(html, { trusted = false } = {}) {
      const audit = []; let template, references = [];
      try {
        ({ template, references } = resourceNodes(doc, html));
        // Preflight the whole dependency set before the first request.
        for (const row of references) if (!localResource(row.url)) {
          if (!trusted || !/^https?:\/\//i.test(row.url) || !projectedOriginal && !allowed.has(row.url)) throw failure('ST_PANEL_RESOURCE_UNDECLARED', '资源不属于保留原卡声明', { url: row.url });
          if (!channel) throw failure('CUSTOM_UI_CAPABILITY_DENIED', '面板外链未获逐卡网络授权', { url: row.url });
          bridge.capabilityGate.assertGranted(card, 'network_fetch');
        }
        for (const row of references) {
          if (closed) throw failure('ST_PANEL_RETIRED', '原面板已关闭');
          if (localResource(row.url)) continue;
          let value = cache.get(row.url);
          if (!value) {
            const result = await channel.request({ capability: 'network_fetch', payload: { url: row.url, method: 'GET', headers: [] } });
            if (result.status < 200 || result.status >= 300) throw failure('ST_PANEL_RESOURCE_HTTP', `资源 HTTP ${result.status}`, { url: row.url });
            const type = result.contentType?.split(';')[0].trim().toLowerCase();
            if (!/^(?:image\/(?:png|jpeg|gif|webp|svg\+xml)|font\/[\w.+-]+|application\/(?:font-woff|vnd.ms-fontobject))$/.test(type ?? '') || typeof result.bodyBase64 !== 'string')
              throw failure('ST_PANEL_RESOURCE_TYPE', '资源不是支持的图像或字体二进制', { url: row.url });
            value = `data:${type};base64,${result.bodyBase64}`; cache.set(row.url, value);
          }
          bridge.capabilityGate.assertGranted(card, 'network_fetch');
          row.apply(value); audit.push({ type: 'resource.embedded', url: row.url, kind: row.kind });
        }
        for (const url of new Set(resourceNodes(doc, template.innerHTML).references.map(row => row.url))) {
          if (/^data:image\//i.test(url)) {
            const image = new doc.defaultView.Image(); image.src = url;
            try { await image.decode(); }
            catch (cause) { throw failure('ST_PANEL_RESOURCE_DECODE', '面板图像无法解码', { url, cause }); }
          } else {
            try { await new doc.defaultView.FontFace('st-panel-resource-check', `url("${url}")`).load(); }
            catch (cause) { throw failure('ST_PANEL_RESOURCE_DECODE', '面板字体无法解码', { url, cause }); }
          }
        }
        if (closed) throw failure('ST_PANEL_RETIRED', '原面板已关闭');
        if (references.some(row => !localResource(row.url))) bridge.capabilityGate.assertGranted(card, 'network_fetch');
        return { html: template.innerHTML, audit };
      } catch (error) {
        for (const row of references) audit.push({ type: 'resource.not-rendered',
          url: localResource(row.url) ? row.url.slice(0, row.url.indexOf(',') + 1) : row.url, kind: row.kind, reason: error.code, message: error.message });
        return { html: null, audit, error };
      }
    },
    async close() { closed = true; cache.clear(); await channel?.close(); },
  };
}

export function mountNativeCardPanel({ document: doc, target, title, error, audit = [] }) {
  const notice = doc.createElement('p'); notice.dataset.stPanelNative = ''; notice.setAttribute('role', 'status');
  notice.textContent = `${title}：仅原生${audit.some(row => row.type === 'resource.not-rendered') ? '：部分资源未加载' : ''}（${error.code ?? 'ST_PANEL_UNSUPPORTED'}：${error.message}）`;
  target.append(notice);
  return { element: notice, callbacks: [], audit, readResult: () => null, async unmount() { notice.remove(); } };
}

// Runs only in the isolated card document. The viewport remains scrollable at the ceiling.
export function panelSizeRuntime(token, autoLimit = 0, watchViewport = false, rootViewport = false) {
  const host = parent;
  let timer, retired = false, groupRoom;
  const page = document.documentElement;
  const setOverflow = value => {
    if (page.style.overflowY !== value) page.style.setProperty('overflow-y', value, 'important');
  };
  if (autoLimit) {
    setOverflow('hidden');
    // The document scrolls only at the host ceiling. Don't let overflow-x
    // turn an intrinsically sized body into a second vertical scrollport.
    const body = document.body, typed = body.computedStyleMap?.();
    if (typed?.get('height')?.value === 'auto' && typed.get('max-height')?.value === 'none')
      body.style.setProperty('overflow-y', 'hidden', 'important');
  }
  const measure = () => {
    timer = null; if (retired) return;
    const root = document.querySelector('[data-surface-content]') ?? document.body;
    const rect = root.getBoundingClientRect();
    // A fixed interactive cover owns the viewport only while it is actually visible.
    // Do not use the height of the editor or story hidden behind it as its viewport.
    const viewportLocked = rootViewport || watchViewport && [...root.children].some(layer => {
      const style = getComputedStyle(layer);
      if (style.position !== 'fixed' || style.visibility !== 'visible' || style.opacity === '0' ||
          style.pointerEvents === 'none' || !layer.querySelector('button,input,select,textarea,[role=button],a[href]')) return false;
      const box = layer.getBoundingClientRect();
      return box.top <= 1 && box.left <= 1 && box.right >= page.clientWidth - 1 && box.bottom >= innerHeight - 1;
    });
    if (watchViewport) page.toggleAttribute('data-rph-panel-viewport', viewportLocked);
    let bottom = Math.max(root.scrollHeight, rect.height), width = Math.max(root.scrollWidth, rect.width);
    if (autoLimit) {
      // Root scrollHeight includes the viewport itself: using it as a floor
      // prevents a collapsed archive from ever shrinking again.
      const css = getComputedStyle(root);
      bottom += rect.top + scrollY + (parseFloat(css.marginBottom) || 0);
      bottom = Math.max(bottom, page.getBoundingClientRect().bottom + scrollY);
      // A parent-page overlay actually lives in our zero-height proxy. Its
      // fixed inset follows the guest viewport, so measuring itself would
      // lock it to the bootstrap height. Use the stable outer viewport.
      for (const layer of root.querySelectorAll('[data-st-author-dom] > *')) {
        if (!layer.offsetHeight || layer.offsetWidth < page.clientWidth || !layer.querySelector('button,[role=button],input')) continue;
        const style = getComputedStyle(layer);
        if (style.position === 'fixed' && style.top === '0px' && style.bottom === '0px' &&
            style.visibility !== 'hidden' && style.pointerEvents !== 'none') {
          const unit = parseFloat(getComputedStyle(page).getPropertyValue('--rph-vh'));
          if (unit > 0) bottom = Math.max(bottom, Math.min(autoLimit, unit * 100));
        }
      }
      // Absolute opening overlays can be positioned against the viewport,
      // not the body. Count their visible overflow, not private scrollports.
      for (const child of root.children) {
        if (!child.offsetHeight) continue;
        const style = getComputedStyle(child);
        // A centred flex/grid item overflows on BOTH sides. scrollWidth
        // only counts its right half, causing several clipped resize frames.
        if (/^(flex|grid)$/.test(css.display) && style.position === 'static' && style.transform === 'none') {
          const box = child.getBoundingClientRect();
          const inset = parseFloat(css.paddingLeft) + parseFloat(css.paddingRight);
          if (box.width > rect.width - inset && box.left < rect.left + parseFloat(css.paddingLeft))
            width = Math.max(width, box.width + inset);
        }
        if (style.position !== 'absolute' || style.visibility === 'hidden') continue;
        // A fading ornament can end at top:calc(100% - n) and keep its
        // animation fill. Its overhang would feed back into every resize.
        if (style.pointerEvents === 'none' && style.opacity === '0') continue;
        const box = child.getBoundingClientRect();
        const specified = child.computedStyleMap?.();
        const anchoredBelow = specified && specified.get('bottom')?.value !== 'auto';
        const stretched = anchoredBelow && specified.get('height')?.value === 'auto' && specified.get('top')?.value !== 'auto';
        // A bottom-anchored decoration moves with every resize. Its bottom
        // edge is not an intrinsic minimum (negative offsets would grow forever).
        if (anchoredBelow && !stretched) continue;
        if (!stretched) bottom = Math.max(bottom, box.bottom + scrollY);
        if (style.overflowY !== 'visible') continue;
        if (child.scrollHeight > child.clientHeight) bottom = Math.max(bottom, box.top + scrollY + child.scrollHeight);
        // Once an inset:0 grid fits, its scrollHeight equals the viewport.
        // Use its flow children to keep the intrinsic floor without pinning it.
        if (stretched) for (const item of child.children) {
          if (!item.offsetHeight || /^(absolute|fixed)$/.test(getComputedStyle(item).position)) continue;
          bottom = Math.max(bottom, box.top + scrollY + item.getBoundingClientRect().height +
            parseFloat(style.paddingTop) + parseFloat(style.paddingBottom));
        }
      }
      setOverflow(bottom > autoLimit ? 'auto' : 'hidden');
    }
    const height = Math.ceil(bottom);
    const text = root.innerText?.trim() ?? '', textLength = text.length;
    const empty = !textLength && ![...root.querySelectorAll('*')].some(child => {
      if (!child.getBoundingClientRect().height) return false;
      return child.matches('canvas,img,svg,video,audio,iframe,input,textarea,select,button,[role=button]') ||
        getComputedStyle(child).backgroundImage !== 'none';
    });
    // Body padding, margins and min-height are not content. An injected
    // widget (including CSS-only artwork) can still give the helper a box.
    const noContent = empty && ![...root.children].some(child => child.getBoundingClientRect().height > 0);
    const buttons = root.querySelectorAll('button[onclick]:not([hidden])');
    const reloadOnly = buttons.length === 1 && textLength > 0 && buttons[0].innerText.trim() === text &&
      /\blocation\s*\.\s*reload\s*\(/.test(buttons[0].getAttribute('onclick')) &&
      ![...root.querySelectorAll('canvas,img,svg,video,audio,iframe,input,textarea,select,button,a[href],[role=button]')]
        .some(node => node !== buttons[0] && node.getBoundingClientRect().height && !buttons[0].contains(node));
    // Only disclose occupied corners, never the control's label or contents.
    const occupied = x => [14, 36].some(y => document.elementFromPoint?.(x, y)?.closest(
      'button:not(:disabled),input,select,textarea,a[href],[role=button],[onclick],summary'));
    const preferLeft = autoLimit > 0 && (occupied(innerWidth - 12) || occupied(innerWidth - 38)) && !occupied(12) && !occupied(38);
    const toggle = [...root.querySelectorAll('button[data-author-local-toggle],button[data-author-nested-toggle]')]
      .find(button => button.offsetHeight && getComputedStyle(button).visibility === 'visible');
    const groupApp = Boolean(toggle);
    if (toggle && groupRoom) {
      // Reserve one launcher, not every previous panel, heading or message.
      const style = getComputedStyle(toggle);
      const control = Math.ceil(toggle.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom));
      const childHeight = Math.max(240, groupRoom - control);
      page.style.setProperty('--rph-group-height', `${childHeight}px`);
    }
    host.postMessage({ type: 'st.panel-size', token, height, viewportHeight: innerHeight, width: Math.ceil(width), noContent, reloadOnly, preferLeft, viewportLocked, groupApp,
      empty, textLength, ready: document.readyState === 'complete' }, '*');
  };
  const schedule = () => { if (!retired && !timer) timer = setTimeout(measure, 16); };
  const watchImages = () => {
    for (const img of document.querySelectorAll('img')) {
      if (img.dataset.rphSizeImg) continue;
      img.dataset.rphSizeImg = '1';
      if (!img.complete) img.addEventListener('load', schedule, { once: true });
    }
  };
  const observer = new ResizeObserver(schedule); observer.observe(document.body);
  const mutations = new MutationObserver(() => { watchImages(); schedule(); }); mutations.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  watchImages();
  window.addEventListener('animationend', schedule); window.addEventListener('animationcancel', schedule);
  if (watchViewport) window.addEventListener('transitionend', schedule);
  window.addEventListener('load', schedule); window.addEventListener('resize', schedule);
  window.addEventListener('message', event => {
    if (retired || event.source !== host || event.data?.type !== 'st.panel-measure' || event.data.token !== token) return;
    const { groupHeight } = event.data;
    if (Number.isSafeInteger(groupHeight) && groupHeight > 0) groupRoom = groupHeight;
    schedule();
  });
  window.addEventListener('pagehide', () => { retired = true; clearTimeout(timer); observer.disconnect(); mutations.disconnect(); }, { once: true });
  window.addEventListener('message', event => { if (event.source === host && event.data?.token === token && event.data.type === 'rph:panel-pagehide') window.dispatchEvent(new Event('pagehide')); });
  schedule();
}

/** Add sizing to an existing opaque author-state frame without changing its original source. */
export function sizeExistingCardPanel({ document: doc, iframe, height, maxHeight = 24000, onFailure = () => {} }) {
  let token, retired = false, inView = false;
  const inject = () => {
    const source = iframe.getAttribute('srcdoc');
    if (retired || !source || source.includes('data-st-panel-sizing')) return;
    token = doc.defaultView.crypto.randomUUID();
    iframe.style.cssText = `display:block;width:100%;border:0;height:${height ?? 80}px`;
    iframe.srcdoc = source + `<script data-st-panel-sizing>(${panelSizeRuntime.toString()})(${JSON.stringify(token)});<\/script>`;
  };
  const receive = event => {
    if (retired || event.origin !== 'null' || event.source !== iframe.contentWindow || event.data?.token !== token || event.data?.type !== 'st.panel-size') return;
    if (inView && event.data.ready && event.data.height === 0 && event.data.width === 0) {
      onFailure(failure('ST_PANEL_EMPTY', '原作者面板未形成可显示内容')); return;
    }
    if (height === undefined && Number.isSafeInteger(event.data.height) && event.data.height > 0) iframe.style.height = `${Math.max(80, Math.min(maxHeight, event.data.height))}px`;
  };
  const observer = new doc.defaultView.MutationObserver(inject); observer.observe(iframe, { attributes: true, attributeFilter: ['srcdoc'] });
  const visible = new doc.defaultView.IntersectionObserver(entries => {
    inView = entries.some(entry => entry.isIntersecting);
    if (inView) iframe.contentWindow?.postMessage({ type: 'st.panel-measure', token }, '*');
  }); visible.observe(iframe);
  doc.defaultView.addEventListener('message', receive); inject();
  return () => { retired = true; observer.disconnect(); visible.disconnect(); doc.defaultView.removeEventListener('message', receive); };
}

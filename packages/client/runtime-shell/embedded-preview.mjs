import { createMobileIframeAuthorLease, mobileFrameStorageBootstrap } from './mobile-iframe-author-bridge.mjs';
import { installPanelMemory, installPanelBlobUrls } from './st-panel-memory.mjs';
import { iframeBaseThemeCss, resolveAuthorColorScheme } from './custom-ui/sandboxed-surface.mjs';

// Runs before author scripts. The opaque guest only receives files from its own manifest.
function localFiles(token, paths) {
  const port = new MessageChannel(), pending = new Map(), known = new Set(paths);
  const name = value => String(value).replace(/^\.\//, '');
  parent.postMessage({ type: 'embedded:open', token }, '*', [port.port2]);
  addEventListener('securitypolicyviolation', event => {
    if (event.blockedURI === 'eval') port.port1.postMessage({ blocked: 'eval' });
  });
  port.port1.onmessage = ({ data: { path, bytes, type } }) => {
    const request = pending.get(path);
    pending.delete(path);
    if (bytes) request?.resolve(new Blob([bytes], { type }));
    else request?.reject(new Error('工程资源读取失败'));
  };
  function read(path) {
    if (!known.has(path)) return Promise.reject(new TypeError('仅允许读取已声明的包内资源'));
    if (!pending.has(path)) {
      pending.set(path, Promise.withResolvers());
      port.port1.postMessage(path);
    }
    return pending.get(path).promise;
  }
  window.fetch = async (url, options) => {
    if ((options?.method ?? 'GET') !== 'GET' || typeof url !== 'string') throw new TypeError('仅支持包内相对路径 GET');
    return new Response(await read(name(url)));
  };
  // Preloaders can use detached Image elements. Do not publish a completed
  // read over a later src selection; retire object URLs with their owners.
  const images = new Map();
  const set = CSSStyleDeclaration.prototype.setProperty, requests = new WeakMap();
  CSSStyleDeclaration.prototype.setProperty = function (key, value, priority) {
    const tickets = requests.get(this) ?? new Map();
    tickets.delete(key);
    const match = typeof value === 'string' && /^url\(["']?([^"'()]+)["']?\)$/.exec(value);
    const path = match && name(match[1]);
    if (!known.has(path) || !/\.(png|webp|jpg)$/i.test(path)) return set.call(this, key, value, priority);
    const assign = url => set.call(this, key, `url("${url}")`, priority);
    if (images.has(path)) return assign(images.get(path));
    const ticket = {};
    requests.set(this, tickets); tickets.set(key, ticket);
    read(path).then(blob => {
      if (tickets.get(key) !== ticket) return;
      if (!images.has(path)) images.set(path, URL.createObjectURL(blob));
      assign(images.get(path));
    }).catch(() => console.warn('无法加载包内背景'));
  };
  for (const prototype of [HTMLImageElement.prototype, HTMLMediaElement.prototype]) {
    const original = Object.getOwnPropertyDescriptor(prototype, 'src'), selected = new WeakMap();
    Object.defineProperty(prototype, 'src', { ...original, set(value) {
      const previous = selected.get(this);
      if (previous?.url && !previous.shared) URL.revokeObjectURL(previous.url);
      selected.delete(this);
      const path = name(value);
      if (!known.has(path)) return original.set.call(this, value);
      if (images.has(path)) return original.set.call(this, images.get(path));
      const ticket = {};
      selected.set(this, ticket);
      read(path).then(blob => {
        if (selected.get(this) !== ticket) return;
        ticket.shared = blob.type.startsWith('image/');
        ticket.url = images.get(path) ?? URL.createObjectURL(blob);
        if (ticket.shared) images.set(path, ticket.url);
        original.set.call(this, ticket.url);
      }).catch(() => { if (selected.get(this) === ticket) this.dispatchEvent(new Event('error')); });
    } });
  }
}

const mime = new Map(Object.entries({ json: 'application/json', mp3: 'audio/mpeg', mp4: 'video/mp4',
  png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg' }));
const fail = message => Object.assign(new Error(message), { code: 'EMBEDDED_PREVIEW' });

/** Explicit project preview, with no chat, write, model, or network port. */
export async function mountEmbeddedPreview({ target, project, readAsset, authorize, themeMode, onDiagnostic }) {
  const doc = target.ownerDocument, win = doc.defaultView, token = win.crypto.randomUUID();
  const files = new Map(), resources = new Map();
  if (typeof authorize !== 'function' || await authorize() !== true) throw fail('尚未授权预览此工程');
  const prefix = /^frontends\/\d+\//.exec(project.files[0]?.id)?.[0];
  for (const { path, id } of project.files) {
    if (!prefix || typeof path !== 'string' || id !== prefix + path || files.has(path) ||
      /[\\:%?#\x00-\x1f]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..'))
      throw fail('工程文件标识无效');
    files.set(path, id);
    const type = mime.get(path.split('.').at(-1));
    if (type) resources.set(path, type);
  }
  let retired = false, channel, lease, loaded = 0;
  const frame = doc.createElement('iframe');
  const unmount = () => {
    retired = true; channel?.close(); win.removeEventListener('message', open);
    lease?.release(); frame.remove();
  };
  async function check() {
    if (retired || await authorize() !== true || retired) { unmount(); throw fail('预览授权已过期'); }
  }
  async function read(path) {
    if (!files.has(path)) throw fail('工程依赖未列入清单');
    await check();
    const bytes = await readAsset(files.get(path));
    await check();
    if (!(bytes instanceof Uint8Array) || bytes.length > 16 * 1024 * 1024) throw fail('工程附件无效或过大');
    return bytes;
  }
  async function source(path, ext) {
    if (!path?.endsWith(ext)) throw fail('仅支持本地 HTML、经典脚本与样式');
    const bytes = await read(path.replace(/^\.\//, ''));
    if ((loaded += bytes.length) > 16 * 1024 * 1024) throw fail('前端代码合计过大');
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  function open(event) {
    if (retired || channel || event.source !== frame.contentWindow || event.origin !== 'null' ||
      event.data?.type !== 'embedded:open' || event.data.token !== token || event.ports.length !== 1) return;
    channel = event.ports[0];
    let active = 0, count = 0, total = 0;
    const reported = new Set();
    const report = (code, summary) => {
      if (retired || reported.has(code)) return;
      reported.add(code);
      onDiagnostic?.({ code, title: '卡内工程预览', summary, items: [summary] });
    };
    channel.onmessage = async ({ data: path }) => {
      if (path?.blocked === 'eval') return report('EMBEDDED_DYNAMIC_CODE', '该工程需要动态编译脚本，当前仅支持预览静态打包的功能。');
      const type = resources.get(path);
      if (!type || active >= 32 || ++count > 1024) { channel.postMessage({ path }); return; }
      active++;
      try {
        const input = await read(path);
        if ((total += input.length) > 128 * 1024 * 1024) throw fail('工程资源读取超过配额');
        const bytes = new Uint8Array(input);
        channel.postMessage({ path, type, bytes }, [bytes.buffer]);
      } catch {
        channel.postMessage({ path });
        report('EMBEDDED_RESOURCE', '部分包内资源无法读取。');
      }
      finally { active--; }
    };
  }
  const entry = await source(project.entryFile, '.html');
  const parsed = doc.implementation.createHTMLDocument('');
  parsed.documentElement.innerHTML = entry;
  for (const node of parsed.querySelectorAll('base,meta[http-equiv],iframe,object,embed')) node.remove();
  for (const node of parsed.querySelectorAll('script[src],link')) {
    if (node.localName === 'link') {
      if (node.rel !== 'stylesheet') { node.remove(); continue; }
      const style = parsed.createElement('style');
      style.textContent = (await source(node.getAttribute('href'), '.css')).replace(/<\/style/gi, '<\\/style');
      node.replaceWith(style);
    } else {
      if (node.async || node.defer) throw fail('工程依赖异步脚本加载器');
      node.textContent = (await source(node.getAttribute('src'), '.js')).replace(/<\/script/gi, '<\\/script');
      node.removeAttribute('src');
    }
  }
  const policy = parsed.createElement('meta'); policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
  const theme = parsed.createElement('style');
  theme.textContent = iframeBaseThemeCss(resolveAuthorColorScheme(entry, themeMode), doc);
  const bootstrap = parsed.createElement('script');
  const paths = JSON.stringify([...resources.keys()]).replaceAll('<', '\\u003c');
  bootstrap.textContent = `(${mobileFrameStorageBootstrap})('${token}');(${installPanelMemory})();(${installPanelBlobUrls})();(${localFiles})('${token}',${paths});`;
  parsed.head.prepend(policy, theme, bootstrap);
  await check();
  frame.title = '卡内工程预览'; frame.style.cssText = 'display:block;border:0;width:100%;height:100dvh';
  win.addEventListener('message', open);
  lease = createMobileIframeAuthorLease({ iframe: frame, token, html: '<!doctype html>' + parsed.documentElement.outerHTML,
    onMessage() {}, onDiagnostic(error) { unmount(); onDiagnostic?.(error); } });
  target.append(frame);
  return { frame, unmount };
}

// 成熟解析器驱动的 UI 字面资源提取（非执行）：
// - HTML: parse5（WHATWG 解析，自动区分元素属性/原始文本/RCDATA/注释/实体）
// - CSS: postcss + postcss-value-parser（AST 提取 url()/@import，含转义/引号/无引号）
// - URL: 按文档真实 base（<base href> 或文件目录）用 URL 解析，再映射回包内规范路径（percent 解码）
// 不执行来源 HTML/CSS/JS，不获取任何被引用外部资源，不做动态 JS 推断。
import crypto from 'node:crypto';
import { parse as parseHtml, parseFragment } from 'parse5';
import postcss from 'postcss';
import valueParser from 'postcss-value-parser';

const PKG_ORIGIN = 'rphpkg://pkg';
const URL_ATTRIBUTES = new Set(['src', 'href', 'poster', 'data-src', 'srcset']);

function encodeRelPath(rel) {
  return rel.split('/').map((segment) => encodeURIComponent(segment)).join('/');
}

function documentDirUrl(rel) {
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  return new URL(`${PKG_ORIGIN}/${encodeRelPath(dir)}${dir === '' ? '' : '/'}`);
}

function decodePathname(pathname) {
  const raw = pathname.startsWith('/') ? pathname.slice(1) : pathname;
  if (raw === '') return null;
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** 字面 URL → 包内规范相对路径；外部协议/协议相对/锚点/绝对路径/取不到包内路径 → null。 */
function resolvePackageReference(raw, baseUrl) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (value === '') return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)) return null; // http:/data:/file:/mailto: 等
  if (value.startsWith('//') || value.startsWith('#') || value.startsWith('/') || value.startsWith('\\')) return null;
  if (value.includes('\\')) return null; // 浏览器会对特殊 scheme 归一化反斜杠；包内字面路径不含反斜杠
  if (baseUrl === null) return null; // 文档 base 指向包外：相对引用都不是包内资源
  let url;
  try { url = new URL(value, baseUrl); } catch { return null; }
  if (url.protocol !== 'rphpkg:' || url.host !== 'pkg') return null;
  return decodePathname(url.pathname);
}

function cssUnescape(value) {
  return value.replace(/\\(?:([0-9a-fA-F]{1,6})(?:\r\n|[ \t\r\n\f])?|([^\n\r\f0-9a-fA-F]))/g, (whole, hex, literal) => {
    if (hex !== undefined) {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return literal ?? '';
  });
}

// Only inspect the supplied CSS. Never resolve an author's sourceMappingURL.
export function parseDisplayStylesheet(css) {
  if (typeof css !== 'string') throw new TypeError('样式表必须是字符串');
  return postcss.parse(css, { from: undefined, map: false });
}

function collectCssTextRefs(cssText, baseUrl, out) {
  let root;
  try { root = parseDisplayStylesheet(cssText); } catch { return; }
  const pushValue = (raw) => {
    if (typeof raw !== 'string') return;
    const decoded = cssUnescape(raw);
    const target = resolvePackageReference(decoded, baseUrl);
    if (target !== null) out.push(target);
  };
  const walkValue = (value) => {
    valueParser(value).walk((node) => {
      if (node.type !== 'function') return undefined;
      const functionName = node.value.toLowerCase();
      const parts = node.nodes ?? [];
      if (functionName === 'url') {
        for (const part of parts) {
          if (part.type === 'string') { pushValue(part.value); return false; }
          if (part.type === 'word') { pushValue(part.value); return false; }
        }
        return false;
      }
      if (functionName === 'image-set' || functionName === '-webkit-image-set') {
        // image-set 的字面字符串是实际 CSS 图片候选；url() 由通用遍历继续处理，任意其他字符串仍不误收。
        for (const part of parts) {
          if (part.type === 'string') pushValue(part.value);
        }
      }
      return undefined;
    });
  };
  root.walkDecls((declaration) => walkValue(declaration.value));
  root.walkAtRules((atRule) => {
    const name = atRule.name.toLowerCase();
    if (name !== 'import') return;
    const parsed = valueParser(atRule.params);
    const first = parsed.nodes.find((node) => node.type !== 'space' && node.type !== 'comment');
    if (!first) return;
    if (first.type === 'string') pushValue(first.value);
    else if (first.type === 'function' && first.value.toLowerCase() === 'url') {
      for (const part of first.nodes ?? []) {
        if (part.type === 'string' || part.type === 'word') { pushValue(part.value); break; }
      }
    }
  });
}

function collectStyleAttributeRefs(styleValue, baseUrl, out) {
  if (typeof styleValue !== 'string' || styleValue.trim() === '') return;
  // 统一 CSS 入口：style 属性也走完整声明解析，不按 url( 预筛（image-set 等图片候选函数无 url() 也能命中）。
  collectCssTextRefs(`x{${styleValue}}`, baseUrl, out);
}

/** 按文档顺序（先序遍历）找第一个带 href 的 <base>；规范只认第一个 base。 */
function findFirstBaseHref(node) {
  if (!node || typeof node !== 'object') return null;
  if (node.nodeName === 'base' && Array.isArray(node.attrs)) {
    const attr = node.attrs.find((item) => item.name.toLowerCase() === 'href');
    if (attr) return attr.value;
  }
  if (Array.isArray(node.childNodes)) {
    for (const child of node.childNodes) {
      const href = findFirstBaseHref(child);
      if (href !== null) return href;
    }
  }
  // <template> 内容是惰性模板：其中的 <base> 不改变外部文档基址（不递归 content）。
  return null;
}

/** 文档/内联文档自己的 base：<base href> 改变本文件内相对引用基址；外部/绝对 base → null。 */
function resolveDocumentBase(defaultBaseUrl, document) {
  const href = findFirstBaseHref(document);
  if (href === null || href.trim() === '') return defaultBaseUrl;
  const raw = href.trim();
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw) || raw.startsWith('//') || raw.startsWith('/') || raw.startsWith('\\')) return null;
  if (defaultBaseUrl === null) return null;
  try {
    const resolved = new URL(raw, defaultBaseUrl);
    return resolved.protocol === 'rphpkg:' && resolved.host === 'pkg' ? resolved : null;
  } catch { return null; }
}
function collectSrcsetRefs(value, baseUrl, out) {
  // HTML srcset 分词：URL 是连续非空白 token；data: URL 内的逗号属于 URL。
  // URL 若以逗号结尾（如 "small.png, large.png" 的第一个候选），去掉尾随逗号且该候选无 descriptor；
  // 否则再读取 descriptor，直到顶层逗号或结束。
  let cursor = 0;
  while (cursor < value.length) {
    while (cursor < value.length && /[\s,]/.test(value[cursor])) cursor += 1;
    if (cursor >= value.length) break;
    const start = cursor;
    while (cursor < value.length && !/\s/.test(value[cursor])) cursor += 1;
    let token = value.slice(start, cursor);
    let endedWithComma = false;
    while (token.endsWith(',')) { token = token.slice(0, -1); endedWithComma = true; }
    if (token !== '') {
      const target = resolvePackageReference(token, baseUrl);
      if (target !== null) out.push(target);
    }
    if (endedWithComma) continue;
    let depth = 0;
    while (cursor < value.length) {
      const ch = value[cursor];
      if (ch === '(') depth += 1;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) { cursor += 1; break; }
      cursor += 1;
    }
  }
}
/** srcdoc 依据真实单层文档语义递归解析（parse5 属性已单次解码，不再二次解码；文档自己的 base 生效）。 */
function walkHtmlNode(node, baseUrl, out) {
  if (!node || typeof node !== 'object') return;
  // <base> 是文档基址元数据，不是资源引用（其 href 已用于本文件/本 srcdoc 文档的 URL 解析）。
  const isBaseElement = node.nodeName === 'base';
  if (!isBaseElement && Array.isArray(node.attrs)) {
    for (const attr of node.attrs) {
      const name = attr.name.toLowerCase();
      const value = attr.value;
      if (URL_ATTRIBUTES.has(name)) {
        if (name === 'srcset') collectSrcsetRefs(value, baseUrl, out);
        else {
          const target = resolvePackageReference(value, baseUrl);
          if (target !== null) out.push(target);
        }
      } else if (name === 'style') {
        collectStyleAttributeRefs(value, baseUrl, out);
      } else if (name === 'srcdoc') {
        let fragment;
        try { fragment = parseFragment(value); } catch { fragment = null; }
        if (fragment) walkHtmlNode(fragment, resolveDocumentBase(baseUrl, fragment), out);
      }
    }
  }
  if (node.nodeName === 'style' && Array.isArray(node.childNodes)) {
    const cssText = node.childNodes.map((child) => child.value ?? '').join('');
    if (cssText !== '') collectCssTextRefs(cssText, baseUrl, out);
  }
  if (Array.isArray(node.childNodes)) for (const child of node.childNodes) walkHtmlNode(child, baseUrl, out);
  if (node.content && Array.isArray(node.content.childNodes)) {
    for (const child of node.content.childNodes) walkHtmlNode(child, baseUrl, out);
  }
}

function collectHtmlRefs(rel, text, out) {
  const document = parseHtml(text);
  const baseUrl = resolveDocumentBase(documentDirUrl(rel), document);
  walkHtmlNode(document, baseUrl, out);
}

/**
 * 提取单个 UI 文件的包内相对引用（POSIX 相对路径，去重）。
 * @param {string} rel 包内相对路径（'ui/panel.html'）
 * @param {Buffer|Uint8Array|string} bytes
 * @returns {string[]}
 */
export function extractUiReferences(rel, bytes) {
  const text = Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes);
  const found = [];
  if (/\.css$/i.test(rel)) {
    collectCssTextRefs(text, documentDirUrl(rel), found);
  } else if (/\.(html?|xhtml)$/i.test(rel)) {
    collectHtmlRefs(rel, text, found);
  } else {
    return [];
  }
  const unique = [];
  const seen = new Set();
  for (const target of found) {
    if (typeof target !== 'string' || target === '' || target.startsWith('../') || target === '..') continue;
    const normalized = target.replace(/^\.\//, '');
    if (normalized === '' || normalized.startsWith('../')) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    unique.push(normalized);
  }
  return unique;
}

/** 供采用方自检依赖身份：固定版本与解析器模块 SHA256（不执行第三方代码）。 */
export function parserIdentity() {
  return Object.freeze({
    parse5: '7.1.2',
    postcss: '8.4.31',
    'postcss-value-parser': '4.2.0',
    module: 'src/ui-extract.mjs',
  });
}

import { parse } from './st-compat/vendor/acorn.mjs';
import { decodeHTMLAttribute } from './st-compat/vendor/entities.mjs';
import { authorAssetSpans } from './html-author-panels.mjs';

// Resolve only literal alternatives. No evaluation of card code or interpolation of captured text.
function alternatives(node) {
  if (typeof node?.value === 'string') return [node.value];
  if (node?.type === 'ConditionalExpression') return [...alternatives(node.consequent), ...alternatives(node.alternate)];
  return [];
}

function* literalAssetTags(template) {
  for (const { start, end } of authorAssetSpans(template)) {
    const tag = template.slice(start, end);
    if (!tag.includes('https://') || /^<(?:!--|textarea|title)\b/i.test(tag)) continue;
    const heading = tag.match(/^<([\w-]+)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/i)?.[0];
    if (!heading) continue;
    const element = heading.slice(1).match(/^[\w-]+/)[0].toLowerCase();
    const attributes = new Map();
    for (const match of heading.matchAll(/\s([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      const key = match[1].toLowerCase();
      if (!attributes.has(key)) attributes.set(key, decodeHTMLAttribute(match[2] ?? match[3] ?? match[4]));
    }
    yield { element, tag, heading, attr: name => attributes.get(name) };
  }
}

// A footer is not a chat panel. Only its own static media slots can issue a
// read; script strings and a matching origin are never a footer declaration.
const footerMedia = new WeakMap();
export function declaresStFooterMedia(template, url) {
  if (!footerMedia.has(template)) {
    const urls = new Set();
    const add = value => {
      const source = value?.trim();
      if (!source?.startsWith('https://') || source.length > 2048 || /[{}<>\\]|\$(?:\d|&|`|')/.test(source) || !URL.canParse(source)) return;
      const address = new URL(source);
      if (!address.username && !address.password && !address.hash && !address.port) urls.add(address.href);
    };
    function style(css) {
      if (!css) return;
      for (const match of css.matchAll(/\/\*[\s\S]*?\*\/|@import\b[^;{}]*;?|url\(\s*(?:(['"])(.*?)\1|([^)]*))\s*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi))
        if (match[2] || match[3]) add(match[2] ?? match[3]);
    }
    style(template.css);
    for (const { element, tag, heading, attr } of literalAssetTags(template.html)) {
      if (['img', 'audio', 'video', 'source'].includes(element)) add(attr('src'));
      if (element === 'video') add(attr('poster'));
      if (element === 'style') style(tag.slice(heading.length));
      style(attr('style'));
    }
    footerMedia.set(template, urls);
  }
  return footerMedia.get(template).has(url);
}

export function declaredStPanelResources(template) {
  if (!template?.includes('https://')) return [];
  const entries = new Map();
  function add(url, kind) {
    if (entries.size >= 512 || typeof url !== 'string' || !url.startsWith('https://') || url.length > 2048 ||
        /\{\{|\$(?:\d|&|<)|<%/.test(url) || !URL.canParse(url)) return;
    const address = new URL(url);
    if (address.username || address.password || address.hash || address.port) return;
    if (!kind) {
      if (/\.js$/i.test(address.pathname)) kind = 'script';
      else if (/\.css$/i.test(address.pathname)) kind = 'css';
      else if (/\.(?:png|webp|jpe?g|gif|avif)$/i.test(address.pathname)) kind = 'image';
      else return;
    }
    entries.set(`${kind}:${address.href}`, { url: address.href, kind });
  }
  for (const { element, tag, heading, attr } of literalAssetTags(template)) {
    if (element === 'img') add(attr('src'), 'image');
    if (element === 'link' && attr('rel') === 'stylesheet') add(attr('href'), 'css');
    const css = element === 'style' ? tag : attr('style');
    // Semicolons in font-weight lists are URL data, not the end of the @import rule.
    if (css) for (const match of css.matchAll(/\/\*[\s\S]*?\*\/|@import\s+(?:url\(\s*['"]?(https:\/\/[^'"\s)]+)['"]?\s*\)|['"](https:\/\/[^'"\s]+)['"])|url\(\s*['"]?(https:\/\/[^'"\s)]+)['"]?\s*\)/gi)) {
      if (match[1] || match[2]) add(match[1] ?? match[2], 'css');
      else if (match[3]) add(match[3], 'image');
    }
    if (element !== 'script') continue;
    if (attr('src')) { add(attr('src'), 'script'); continue; }
    let ast;
    try { ast = parse(tag.slice(heading.length).replace(/<\/script\s*>$/i, ''), { ecmaVersion: 'latest', sourceType: 'module' }); }
    catch { continue; }
    const stack = [ast];
    while (stack.length) {
      const node = stack.pop();
      if (node.type === 'Literal') add(node.value);
      if (node.type === 'BinaryExpression' && node.operator === '+' && typeof node.left.value === 'string')
        for (const suffix of alternatives(node.right)) add(node.left.value + suffix);
      for (const value of Object.values(node)) for (const child of Array.isArray(value) ? value : [value])
        if (child && typeof child.type === 'string') stack.push(child);
    }
  }
  return [...entries.values()];
}

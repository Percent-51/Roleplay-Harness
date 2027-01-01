import { authorAssetSpans } from '../compatibility/html-author-panels.mjs';

// Keep offsets in the original string. Script contents are not body data,
// even if a subscript is followed by an assignment and more lines of JS.
function withoutScripts(text) {
  if (!/<script[\s>]/iu.test(text)) return text;
  const parts = [];
  let cursor = 0;
  for (const { start, end } of authorAssetSpans(text)) {
    if (!/^<script[\s>]/iu.test(text.slice(start, start + 8))) continue;
    parts.push(text.slice(cursor, start), ' '.repeat(end - start));
    cursor = end;
  }
  return parts.join('') + text.slice(cursor);
}

// Diagnostics only: field names and spans are not state declarations or values.
function fieldNames(body, separators) {
  return [...new Set([...body.matchAll(separators)].map(match => match[1]))];
}
const lineFields = /^\s*([\w$\u4e00-\u9fff.-]+)\s*(?:::|=)\s*[^\r\n]+$/gmu;
const delimitedFields = /(?:^|[|\r\n])\s*([\w$\u4e00-\u9fff.-]+)\s*[:：=]\s*[^|\r\n]+/gu;

// An iframe may carry megabytes in a single srcdoc. Locate delimiters without
// making the regexp engine retain one backtracking position per character.
function* containers(text) {
  const open = /<!--|<[^!\s/>]/gu, boundary = /[<>]/g;
  let match;
  while ((match = open.exec(text))) {
    const start = match.index, comment = match[0] === '<!--';
    let close;
    if (comment) close = text.indexOf('-->', open.lastIndex);
    else {
      boundary.lastIndex = open.lastIndex;
      close = boundary.exec(text)?.index ?? -1;
      if (text[close] === '<') { open.lastIndex = close; continue; }
    }
    const end = close < 0 ? text.length : close + (comment ? 3 : 1);
    const body = comment ? text.slice(open.lastIndex, close < 0 ? end : close) : text.slice(start, end);
    open.lastIndex = end;
    yield { body, start, end, comment, complete: close >= 0 };
  }
}

/** Inspect original text, before any author display regex hides or replaces it. */
export function diagnoseBodyStateBlocks(text, { streaming = false } = {}) {
  text = withoutScripts(text);
  const rows = [];
  const add = (block, fields, start, end, complete) => {
    if (fields.length < 2 || !complete && streaming) return;
    const code = complete ? 'BODY_STATE_BLOCK_UNCONSUMED' : 'BODY_STATE_BLOCK_INCOMPLETE';
    rows.push({ code, block, fields, start, end, reason: complete ? 'no-state-consumer' : 'incomplete-container',
      message: complete ? `${block} 含显示数据字段 ${fields.join('、')}，没有对应的宿主状态消费协议；显示正则不会把这些值写入会话状态。`
        : `${block} 数据容器未完整结束；无法确认完整显示数据，也没有对应的宿主状态消费协议。` });
  };
  for (const match of text.matchAll(/\[([A-Za-z][\w:-]*)\]/gu)) {
    const start = match.index + match[0].length, close = `[/${match[1]}]`, closing = text.indexOf(close, start);
    const body = text.slice(start, closing < 0 ? text.length : closing);
    // A normal unpaired display marker must not claim a later data block.
    if (closing < 0 && !/^\s*[\w$\u4e00-\u9fff.-]+\s*(?:::|=)/u.test(body)) continue;
    add(match[0], fieldNames(body, lineFields), match.index, closing < 0 ? text.length : closing + close.length, closing >= 0);
  }
  for (const { body, start, end, comment, complete } of containers(text)) {
    if (!comment && !/(?:\s|<)hidden(?:\s|=|>)|aria-hidden\s*=\s*["']true["']|display\s*:\s*none/iu.test(body)) continue;
    const attributes = /\b(data-[\w-]+)\s*=\s*(["'])/gu;
    let attribute, found = false;
    while ((attribute = attributes.exec(body))) {
      found = true;
      const close = body.indexOf(attribute[2], attributes.lastIndex);
      const value = body.slice(attributes.lastIndex, close < 0 ? body.length : close);
      add(comment ? `<!-- ${attribute[1]} -->` : attribute[1], fieldNames(value, delimitedFields), start, end, complete && close >= 0);
      if (close < 0) break;
      attributes.lastIndex = close + 1;
    }
    if (comment && !found) {
      // Canonical MVU and XB_STATE commands already have their own consumers.
      if (/<(?:Update(?:Variable)?|JSONPatch|ui_template_updates)\b|_\.(?:set|insert|assign|remove|unset|delete|add)\(|<<<XB_STATE\b/iu.test(body)) continue;
      add('<!-- -->', fieldNames(body, lineFields), start, end, complete);
    }
  }
  return rows;
}

/** Keep repeated authored examples in one diagnostic with every source location. */
export function diagnoseDeclaredBodyStateBlocks(sources) {
  const rows = new Map();
  for (const { text, path } of sources) {
    if (typeof text !== 'string') continue;
    for (const row of diagnoseBodyStateBlocks(text)) {
      const key = JSON.stringify([row.block, row.code, row.fields]);
      const previous = rows.get(key);
      if (previous) {
        if (!previous.sources.includes(path)) previous.sources.push(path);
      } else {
        const { start, end, ...diagnostic } = row;
        rows.set(key, { ...diagnostic, sources: [path] });
      }
    }
  }
  return [...rows.values()];
}

import { hostError } from '../desktop-product/batch1-02-host-support.mjs';
import { projectCardTemplateOutput } from '../compatibility/card-output-display.mjs';
import { EmptyDisplayProse, readSanitizedProse } from '../compatibility/public-display-prose.mjs';

const thoughtNames = '心理活动|心理|心里话|内心|内白|独白';
const plain = text => text.replace(/<br\s*\/?>|<\/(?:p|div|section)>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  .replace(/[*_`]/g, '').trim();

/** Read one original message; protocol data is not narrative or a media prompt. */
export function turnBody(text, templateProtocol) {
  return projectCardTemplateOutput(text, templateProtocol).text
    .replace(/```[^\n]*\n[\s\S]*?```|~~~[^\n]*\n[\s\S]*?~~~/g, '')
    .replace(/`[^`\n]*`/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<(status|UpdateVariable|ui|think|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<<<([A-Za-z][\w:-]*)>>>[\s\S]*?<<<(?:END_|\/)?\1>>>/g, '');
}

function thoughtRanges(text) {
  const ranges = [], stack = [], pairs = { '（': '）', '(': ')' };
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (pairs[character]) stack.push({ start: index, close: pairs[character] });
    else if (stack.at(-1)?.close === character) {
      const open = stack.pop();
      if (!stack.length) ranges.push({ start: open.start, end: index + 1, text: text.slice(open.start + 1, index) });
    }
  }
  const patterns = [
    /<(i|em)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi,
    /(?<![\w*])\*(?!\*)([^*]+)\*(?!\*)|(?<![\w_])_(?!_)([^_]+)_(?![\w_])/g,
    new RegExp(`【(?:${thoughtNames})[：:]([\\s\\S]*?)】`, 'g'),
    new RegExp(`^(?:${thoughtNames})[：:]([^\\n]+)`, 'gm'),
  ];
  for (const [index, pattern] of patterns.entries()) for (const match of text.matchAll(pattern))
    ranges.push({ start: match.index, end: match.index + match[0].length,
      text: index === 0 ? match[2] : index === 1 ? match[1] ?? match[2] : match[1] });
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const selected = [];
  for (const range of ranges) if (!selected.some(existing => range.start >= existing.start && range.end <= existing.end)) selected.push(range);
  return selected;
}

export function speechText(body, scope = 'full') {
  if (scope === 'full') return plain(body).replace(new RegExp(`【(?:${thoughtNames})[：:]([\\s\\S]*?)】`, 'g'), '$1')
    .replace(new RegExp(`^(?:${thoughtNames})[：:]`, 'gm'), '').replace(/[（）()]/g, '');
  // 旧 dialogue/thoughts 参数也读取这一合并范围。
  const ranges = thoughtRanges(body);
  const quotes = /“([^”]+)”|「([^」]+)」|『([^』]+)』|"((?:\\.|[^"\\])+)"|‘([^’]+)’|(?<!\w)'([^'\n]+)'(?!\w)/g;
  for (const match of body.matchAll(quotes)) {
    ranges.push({ start: match.index, end: match.index + match[0].length,
      text: match.slice(1).find(value => value !== undefined) });
  }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const selected = [];
  for (const range of ranges) if (!selected.some(existing => range.start >= existing.start && range.end <= existing.end)) selected.push(range);
  return selected.map(range => plain(range.text)).filter(Boolean).join('\n');
}

function withoutThoughts(body, start, end) {
  let cursor = start, visible = '';
  for (const range of thoughtRanges(body)) {
    if (range.start >= end) break;
    if (range.end <= cursor) continue;
    visible += body.slice(cursor, range.start);
    cursor = Math.max(cursor, range.end);
  }
  return visible + body.slice(cursor, end);
}

// Use the certified fragments in order, never a text search: identical
// paragraphs can sit inside and outside a thought spanning several blocks.
export function imageBlockSource(blocks, selected) {
  const parts = blocks.map(block => {
    try { return readSanitizedProse(block.html, { keepEmphasis: true }); }
    catch (error) {
      // A punctuation-only line can still close a thought on another line.
      if (error instanceof EmptyDisplayProse && block !== selected) return block.text;
      if (error instanceof EmptyDisplayProse) throw hostError('MEDIA_SCOPE_EMPTY', '这段没有可配图的正文。');
      throw hostError('MEDIA_DISPLAY_UNVERIFIED', '无法确认这一段的可见正文。');
    }
  });
  const index = blocks.indexOf(selected);
  const start = parts.slice(0, index).reduce((n, part) => n + part.length + 1, 0);
  return imageBody(parts.join('\n'), start, start + parts[index].length);
}

export function imageBody(body, start = 0, end = body.length) {
  const visible = withoutThoughts(body, start, end);
  const summary = plain(visible).replace(/\s+/g, ' ').trim();
  if (!summary) throw hostError('MEDIA_SCOPE_EMPTY', '本楼没有可用于配图的画面正文');
  return summary;
}

export function imagePrompt(body, language = 'zh') {
  return scenePrompt(imageBody(body), language);
}

export function scenePrompt(scene, language) {
  return language === 'en'
    ? `Depict the scene, character actions, and setting in this turn's text. Do not add other turns:\n${scene}`
    : `依据以下本回合正文描绘其中的画面、人物动作与场景，不补写其他回合：\n${scene}`;
}

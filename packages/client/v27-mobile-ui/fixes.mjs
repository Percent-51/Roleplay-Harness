export function normalizeWorldbookKeys(value) {
  if (Array.isArray(value)) return value.flatMap(normalizeWorldbookKeys);
  if (typeof value !== 'string') return [];
  return value.split(/[,，\r\n]+/).map(key => key.trim()).filter(Boolean);
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderMobileMarkdown(text) {
  return formatInlineCjkBoldHtml(sanitizeDisplayHtml(renderMobileDisplayMarkup(text)).html);
}

export function renderMobileDisplayMarkup(text) {
  // ST 已将正文转成 HTML 段落，但其输出仍可能把管道表格包在 <p> 内。
  const source = cleanMobileDisplay(text).replace(/<p>([\s\S]*?)<\/p>/gi, (paragraph, body) => {
    const rendered = markdown.makeHtml(body);
    return rendered.startsWith('<table>') ? rendered : paragraph;
  });
  return markdown.makeHtml(source);
}

export function engineBadge(id) {
  if (['st', 'sillytavern'].includes(id)) return 'ST';
  if (['coop', 'living-world', 'cooperative-rp-runtime'].includes(id)) return 'LW';
  if (id === 'agent-tavern') return 'AT';
  return id || '';
}

export function expandGreeting(text, user, character) {
  return String(text ?? '').replace(/\{\{user\}\}/gi, () => user || '你').replace(/\{\{char\}\}/gi, () => character || '角色');
}

const snapshotFields = ['title', 'author', 'creatorVersion', 'synopsis', 'greetings', 'wsExt', 'worldbook', 'regexes', 'thScripts', 'variables', 'workshopData'];
export function createCardSnapshot(card) {
  return structuredClone(Object.fromEntries(snapshotFields.filter(key => Object.hasOwn(card, key)).map(key => [key, card[key]])));
}
export function restoreCardSnapshot(card, snapshot) {
  if (!snapshot) throw new Error('该历史记录没有保存快照数据，无法恢复；请使用已保存内容的里程碑');
  for (const key of snapshotFields) {
    if (Object.hasOwn(snapshot, key)) card[key] = structuredClone(snapshot[key]);
    else delete card[key];
  }
  return card;
}
export function switchVisibleBranch(card, branch) {
  if (!Array.isArray(branch.messages)) throw new Error('该分支没有楼层快照');
  card.messages = structuredClone(branch.messages);
  card.activeBranchId = branch.id;
  card.activeBranch = branch.name;
  return card.messages;
}
import showdown from '../../compatibility/st-compat/vendor/showdown.mjs';
import { hideProtocolBlocksOnly, hideSystemControlLines, sanitizeDisplayHtml } from '../../compatibility/play-display-regex.mjs';
import { formatInlineCjkBoldHtml } from '../runtime-shell/message-display.mjs';

const markdown = new showdown.Converter({ tables: true, noHeaderId: true, literalMidWordUnderscores: true });

export function cleanMobileDisplay(text) {
  return String(text ?? '').split(/(```[\s\S]*?```|`[^`\n]*`)/g).map((part, index) => {
    if (index % 2) return part;
    const source = part.replace(/\[IGNORE\]|<OpeningPlaceHolder\s*\/?>/gi, '');
    return hideSystemControlLines(hideProtocolBlocksOnly(source));
  }).join('');
}

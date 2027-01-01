/**
 * Tier 1 story cleaner & chapter splitter (0-model, pure local Node 24).
 * Strips roleplay protocol blocks, thinking traces, and status-bar HTML/scripts
 * while preserving literary prose and dialogue.
 */

const PRIVATE_TAG = /<(\/?)(UpdateVariable|Analysis|JSONPatch|think|thinking|thought|script|style)\b[^<>]*>/gi;
const PANEL_TAG = /<(\/?)(status|statusbar|iframe|object|div|section|table|details|summary|header|footer|nav|aside|form|button|textarea)\b[^<>]*>/gi;
const SELF_CLOSING_PROTOCOL_RE = /<(?:StatusPlaceHolderImpl|status_placeholder)\b[^>]*\/?>/gi;
const FENCED_HTML_PANEL_RE = /```(?:html|css|json)\s*[\s\S]*?```/gi;

// A nested panel must not close its parent. An interrupted private block ends at the message boundary.
function withoutBlocks(text, tags) {
  let start = 0, depth = 0, outer, output = '';
  for (const match of text.matchAll(tags)) {
    const [tag, closing, name] = match, lower = name.toLowerCase();
    if (tag.endsWith('/>')) continue;
    if (!depth && !closing) {
      output += text.slice(start, match.index);
      outer = lower;
      start = match.index;
    }
    if (lower !== outer || closing && !depth) continue;
    depth += closing ? -1 : 1;
    if (!depth) start = match.index + tag.length;
  }
  if (depth && tags === PRIVATE_TAG) return output;
  return output + text.slice(start);
}

export function cleanStoryText(rawText) {
  let text = String(rawText ?? '');
  if (!text.trim()) return '';
  text = text.replace(/\r\n?/g, '\n').replace(FENCED_HTML_PANEL_RE, '');
  text = withoutBlocks(withoutBlocks(text, PRIVATE_TAG), PANEL_TAG)
    .replace(SELF_CLOSING_PROTOCOL_RE, '')
    .replace(/<\/?gametxt\b[^>]*>/gi, '')
    .replace(/<\/?story\b[^>]*>/gi, '')
    .replace(/<spk=([^>]+)>/gi, (_, name) => `${name.trim()}：`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p\s*>/gi, '\n\n')
    .replace(/<p\b[^>]*>/gi, '')
    .replace(/<\/?[a-z][\w:-]*(?:\s[^<>]*)?\/?>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&');

  return text.trim().replace(/(?<!\s)[^\S\n]+$/gm, '').replace(/^[^\S\n]+/gm, '').replace(/\n{3,}/g, '\n\n');
}

export function cleanStoryMessages(messages = [], { branchId, skipHidden = false } = {}) {
  if (typeof skipHidden !== 'boolean') throw Object.assign(new TypeError('skipHidden 须为布尔值'), { code: 'STORY_BOOK_INVALID_FILTER' });
  if (!Array.isArray(messages)) {
    throw Object.assign(new TypeError('messages 须为数组'), { code: 'STORY_BOOK_INVALID_MESSAGES' });
  }
  const first = messages.find(row => row?.branchId != null)?.branchId;
  if (first != null && (branchId == null ? messages.some(row => row?.branchId != null && row.branchId !== first)
    : !messages.some(row => row?.branchId === branchId))) {
    throw Object.assign(new Error('请指定存档中存在的分支'), { code: 'STORY_BOOK_BRANCH_REQUIRED' });
  }
  let bytes = 0;
  const cleaned = [];
  for (let i = 0; i < messages.length; i++) {
    const raw = typeof messages[i] === 'string' ? { text: messages[i] } : messages[i];
    if (!raw || typeof raw !== 'object') continue;
    if (branchId != null && raw.branchId != null && raw.branchId !== branchId) continue;
    if (skipHidden && raw.hiddenFromContext === true) continue;
    if (raw.is_system || raw.chat_metadata || ['system', 'tool', 'function', 'developer'].includes(raw.role)) continue;
    const role = raw.is_user || raw.role === 'user' || raw.role === 'player' ? 'user' : 'assistant';
    const parts = Array.isArray(raw.content) ? raw.content.filter(p => p?.type === 'text').map(p => p.text)
      : typeof raw.content === 'string' ? [raw.content] : typeof raw.text === 'string' ? [raw.text]
      : typeof raw.mes === 'string' ? [raw.mes] : Array.isArray(raw.paragraphs) ? raw.paragraphs : [];
    bytes += Math.max(0, parts.length - 1) * 2;
    for (const part of parts) {
      if (typeof part !== 'string') throw Object.assign(new TypeError('正文段须为字符串'), { code: 'STORY_BOOK_INVALID_MESSAGES' });
      bytes += Buffer.byteLength(part);
      if (bytes > 16 * 1024 * 1024) throw Object.assign(new Error('成书正文超过 16 MiB，请分卷导出'), { code: 'STORY_BOOK_LIMIT' });
    }
    const rawContent = parts.join('\n\n');
    const content = cleanStoryText(rawContent);
    if (!content) continue;
    cleaned.push({
      id: String(raw.id || raw.messageId || `msg-${i + 1}`),
      role,
      name: String(raw.name || raw.speaker || (role === 'user' ? '主角' : '旁白')).trim(),
      content,
      floor: Number.isFinite(Number(raw.floor)) ? Number(raw.floor) : i + 1,
    });
  }
  return cleaned;
}

const HEADING_RE = /^(?:#{1,3}\s+|第[一二三四五六七八九十百千万0-9]+[章回幕节卷][\s：:·—-]*)(.+)?$/;

export function splitChapters(cleanedMessages, { strategy = 'auto', floorsPerChapter = 8, includePlayerLabel = false } = {}) {
  const msgs = Array.isArray(cleanedMessages) ? cleanedMessages : [];
  if (msgs.length === 0) return [];

  const renderMsg = (m) => (includePlayerLabel && m.role === 'user' ? `【${m.name}】\n${m.content}` : m.content);

  if (strategy === 'single') {
    return [{
      id: 'chapter-001',
      title: '正文',
      content: msgs.map(renderMsg).join('\n\n'),
      sourceFloors: msgs.map((m) => m.floor),
      kind: 'story',
    }];
  }

  const chapters = [];
  const step = Number(floorsPerChapter);
  if (!['auto', 'by-floors'].includes(strategy) || !Number.isSafeInteger(step) || step < 1)
    throw Object.assign(new Error('请指定有效分章方式和正整数楼层数'), { code: 'STORY_BOOK_SPLIT_INVALID' });

  if (strategy === 'auto') {
    let bucket = [];
    let currentTitle = '';
    const flush = () => {
      if (!bucket.length) return;
      const idx = chapters.length + 1;
      chapters.push({
        id: `chapter-${String(idx).padStart(3, '0')}`,
        title: currentTitle || `第 ${idx} 章`,
        content: bucket.map(renderMsg).join('\n\n'),
        sourceFloors: bucket.map((m) => m.floor),
        kind: 'story',
      });
      bucket = [];
      currentTitle = '';
    };
    for (const msg of msgs) {
      const firstLine = msg.content.split('\n', 1)[0].trim();
      if (HEADING_RE.test(firstLine) && bucket.length > 0) {
        flush();
        currentTitle = firstLine.replace(/^#{1,3}\s+/, '').trim();
      } else if (!currentTitle && HEADING_RE.test(firstLine)) {
        currentTitle = firstLine.replace(/^#{1,3}\s+/, '').trim();
      }
      bucket.push(msg);
      if (bucket.length >= step && msg.role === 'assistant') {
        flush();
      }
    }
    flush();
    return chapters;
  }

  // by-floors
  for (let i = 0; i < msgs.length; i += step) {
    const slice = msgs.slice(i, i + step);
    const idx = chapters.length + 1;
    chapters.push({
      id: `chapter-${String(idx).padStart(3, '0')}`,
      title: `第 ${idx} 章`,
      content: slice.map(renderMsg).join('\n\n'),
      sourceFloors: slice.map((m) => m.floor),
      kind: 'story',
    });
  }
  return chapters;
}

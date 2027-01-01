/**
 * Zero-DOM session controller for Interactive Story Book Workshop (成书工坊).
 * Shared between Desktop v17 and Mobile v27.
 * Default tier is always Tier 1 (zero-LLM instant clean export to EPUB 3.0).
 */

import { isAndroidExportEnvironment, saveExportBlob } from './file-export.mjs';

export const STORY_BOOK_TIERS = Object.freeze([
  { id: 1, label: '极速直出（免费）', sub: '自动去掉状态栏代码与思考草稿，按章节排好直出电子书' },
  { id: 2, label: '文字润色 + 人物志', sub: '请主模型轻度顺句去生硬感，并在书末附上角色小传' },
  { id: 3, label: '全书校对 + 续作设定', sub: '含润色、人物志、时间线伏笔梳理，并生成续作设定集' },
]);

export const STORY_BOOK_FORMATS = Object.freeze([
  { id: 'epub', label: 'EPUB 3.0 电子书' },
  { id: 'md', label: 'Markdown (.md)' },
  { id: 'txt', label: '纯文本 (.txt)' },
]);

export function extractPlayMessagesForBook(card) {
  const rows = Array.isArray(card?.messages) ? card.messages : [];
  return rows.map((m, idx) => ({
    floor: Number(m.floor || idx + 1),
    role: m.role === 'user' ? 'user' : 'assistant',
    speaker: m.speaker || (m.role === 'user' ? '玩家' : (card?.title || '角色')),
    text: Array.isArray(m.paragraphs) ? m.paragraphs.join('\n\n') : String(m.text ?? m.content ?? ''),
  }));
}

export async function triggerBase64Download(base64, filename, mimeType) {
  if (!isAndroidExportEnvironment() && typeof globalThis.document === 'undefined') {
    return { status: 'cancelled', bytes: 0, fileName: filename || 'story-book.epub' };
  }
  let bytes;
  if (typeof globalThis.atob === 'function') {
    const raw = globalThis.atob(base64);
    bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  } else if (typeof globalThis.Buffer === 'function') {
    bytes = new Uint8Array(globalThis.Buffer.from(base64, 'base64'));
  } else {
    return { status: 'cancelled', bytes: 0, fileName: filename || 'story-book.epub' };
  }
  const type = mimeType || 'application/octet-stream';
  const blob = new Blob([bytes], { type });
  return saveExportBlob(blob, filename || 'story-book.epub', type);
}

export function createStoryBookSession(api) {
  const state = {
    open: false,
    busy: false,
    tier: 1,
    format: 'epub',
    title: '',
    author: '',
    description: '',
    cover: '',
    cardId: '',
    useBranchScope: false,
    supportsSkipHidden: false,
    skipHidden: false,
    lwScope: null,
    expectedRevision: '',
    preview: null,
    lastResult: null,
    error: '',
  };

  async function runPreview() {
    if (api?.storyBook?.preview) {
      if (state.useBranchScope && state.lwScope && state.expectedRevision) {
        state.preview = await api.storyBook.preview({
          scope: state.lwScope,
          expectedRevision: state.expectedRevision,
          skipHidden: Boolean(state.skipHidden),
          metadata: { title: state.title, author: state.author, description: state.description },
        });
      } else {
        state.preview = await api.storyBook.preview({
          messages: state._messages || [],
          metadata: { title: state.title, author: state.author, description: state.description },
        });
      }
    } else {
      const msgs = state._messages || [];
      state.preview = { chapterCount: Math.max(1, Math.ceil(msgs.length / 8)), totalChars: msgs.reduce((n, m) => n + m.text.length, 0), chapters: [], warnings: [] };
    }
    return state.preview;
  }

  async function prepare(card, { memories = [], worldbook = [], lwScope = null, expectedRevision = '', supportsSkipHidden = false, skipHidden = false } = {}) {
    const messages = extractPlayMessagesForBook(card);
    state.cardId = card?.id || '';
    state.title = String(card?.title || '未命名互动小说').trim();
    state.author = String(card?.author || '互动共创').trim();
    state.description = String(card?.synopsis || '').slice(0, 240);
    state.cover = typeof card?.cover === 'string' ? card.cover : '';
    state.tier = 1;
    state.format = 'epub';
    state.lwScope = lwScope && typeof lwScope === 'object' ? structuredClone(lwScope) : null;
    state.expectedRevision = expectedRevision ? String(expectedRevision).trim() : '';
    state.supportsSkipHidden = Boolean(supportsSkipHidden && state.lwScope && state.expectedRevision);
    state.useBranchScope = state.supportsSkipHidden;
    state.skipHidden = state.supportsSkipHidden ? Boolean(skipHidden) : false;
    state.lastResult = null;
    state.error = '';
    state.busy = true;
    state._messages = messages;
    state._memories = memories;
    state._worldbook = worldbook;
    try {
      return await runPreview();
    } catch (err) {
      state.error = err?.message || '成书预览失败';
      throw err;
    } finally {
      state.busy = false;
    }
  }

  async function setSkipHidden(nextSkipHidden) {
    const next = Boolean(nextSkipHidden);
    state.skipHidden = next;
    state.preview = null;
    state.lastResult = null;
    state.error = '';
    state.busy = true;
    try {
      return await runPreview();
    } catch (err) {
      state.error = err?.message || '切换筛选并重新预览失败';
      throw err;
    } finally {
      state.busy = false;
    }
  }

  async function runExport({ title, author, description, tier, format, modelSelection } = {}) {
    if (title !== undefined) state.title = String(title).trim() || state.title;
    if (author !== undefined) state.author = String(author).trim();
    if (description !== undefined) state.description = String(description).trim();
    if (tier !== undefined) state.tier = Number(tier) || 1;
    if (format !== undefined) state.format = format || 'epub';
    if (!api?.storyBook?.export) throw new Error('当前环境尚未接入宿主成书导出接口');
    state.busy = true;
    state.error = '';
    try {
      const metadata = {
        title: state.title,
        author: state.author,
        description: state.description,
        ...(state.cover ? { cover: state.cover } : {}),
      };
      // Contract rph-0.2-api.md L266: scope + expectedRevision + skipHidden MUST NOT be sent alongside messages!
      const payload = state.useBranchScope && state.lwScope && state.expectedRevision
        ? {
            scope: state.lwScope,
            expectedRevision: state.expectedRevision,
            skipHidden: Boolean(state.skipHidden),
            metadata,
            tier: state.tier,
            format: state.format,
            worldbookEntries: state._worldbook || [],
            memoryEntries: state._memories || [],
            ...(modelSelection ? { modelSelection } : {}),
          }
        : {
            messages: state._messages || [],
            metadata,
            tier: state.tier,
            format: state.format,
            worldbookEntries: state._worldbook || [],
            memoryEntries: state._memories || [],
            ...(modelSelection ? { modelSelection } : {}),
          };
      const res = await api.storyBook.export(payload);
      const exportReceipt = res?.base64
        ? await triggerBase64Download(res.base64, res.filename, res.mimeType)
        : { status: 'saved', bytes: 0, fileName: res?.filename || '' };
      const out = { ...res, exportStatus: exportReceipt?.status || 'saved', exportReceipt };
      state.lastResult = out;
      return out;
    } catch (err) {
      state.error = err?.message || '成书导出失败';
      throw err;
    } finally {
      state.busy = false;
    }
  }

  return Object.freeze({ state, prepare, setSkipHidden, runExport });
}

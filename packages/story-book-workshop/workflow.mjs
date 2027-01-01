import { cleanStoryMessages, splitChapters } from './cleaner.mjs';
import { buildEpubBuffer, checkBookSize } from './epub.mjs';

function tryParseJson(raw) {
  const text = String(raw || '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1].trim() : text;
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

export function exportStoryBook(storyBook, { format = 'md', skipHidden } = {}) {
  if (!['md', 'txt', 'epub'].includes(format)) throw Object.assign(new Error('不支持的成书格式'), { code: 'STORY_BOOK_FORMAT_INVALID' });
  if (skipHidden !== undefined && typeof skipHidden !== 'boolean')
    throw Object.assign(new TypeError('skipHidden 须为布尔值'), { code: 'STORY_BOOK_INVALID_FILTER' });
  if (storyBook?.chapters && skipHidden === true)
    throw Object.assign(new Error('请从消息列表筛选隐藏楼后重新分章'), { code: 'STORY_BOOK_SOURCE_REQUIRED' });
  if (!storyBook?.chapters && storyBook?.messages)
    storyBook = buildStoryBookFromMessages({ ...storyBook, skipHidden: skipHidden ?? storyBook.skipHidden });
  const meta = storyBook?.metadata || {};
  const title = String(meta.title || '未命名互动小说').trim();
  const author = String(meta.author || '').trim();
  const description = String(meta.description || '').trim();
  const chapters = Array.isArray(storyBook?.chapters) ? storyBook.chapters : [];

  if (format === 'epub') {
    return {
      format: 'epub',
      mimeType: 'application/epub+zip',
      buffer: buildEpubBuffer({ metadata: meta, chapters }),
    };
  }

  checkBookSize(meta, chapters);
  if (format === 'txt') {
    const lines = [title];
    if (author) lines.push(`作者：${author}`);
    if (description) lines.push('', description);
    lines.push('', '====================================', '');
    for (const ch of chapters) {
      lines.push(ch.title, '', ch.content, '', '------------------------------------', '');
    }
    const content = lines.join('\n').trim() + '\n';
    return { format: 'txt', mimeType: 'text/plain; charset=utf-8', content };
  }

  const literal = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]~|!#]/g, '\\$&').replace(/^([ \t]*)([+\-=]|\d+[.)])/gm, (_, space, marker) => space + marker.slice(0, -1) + '\\' + marker.at(-1));
  const heading = text => literal(text).replace(/[\r\n]+/g, ' ');
  const lines = [`# ${heading(title)}`, ''];
  if (author) lines.push(`> 作者：${heading(author)}`, '');
  if (description) lines.push(literal(description), '');
  if (chapters.length > 1) {
    lines.push('## 目录', '');
    chapters.forEach((ch, idx) => lines.push(`${idx + 1}. [${heading(ch.title)}](#chapter-${idx + 1})`));
    lines.push('');
  }
  chapters.forEach((ch, idx) => {
    lines.push(`<a id="chapter-${idx + 1}"></a>`, `## ${heading(ch.title)}`, '', literal(ch.content), '');
  });
  const content = lines.join('\n').trim() + '\n';
  return { format: 'md', mimeType: 'text/markdown; charset=utf-8', content };
}

/**
 * Tier 2: Optional AI chapter polishing + automatic Character & Lore Appendix.
 * Graceful per-chapter fallback ensures no chapter is ever lost on model errors.
 */
export async function polishStoryBook(storyBook, {
  runModel,
  worldbookEntries = [],
  memoryEntries = [],
  maxChapters,
  signal,
} = {}) {
  const chapters = Array.isArray(storyBook?.chapters) ? storyBook.chapters : [];
  const warnings = [...(storyBook?.warnings || [])];
  const outChapters = [];
  const limit = Number.isSafeInteger(maxChapters) && maxChapters > 0 ? maxChapters : chapters.length;

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    if (typeof runModel !== 'function' || i >= limit) {
      outChapters.push({ ...ch });
      continue;
    }
    try {
      const reply = await runModel({
        system: '你是专业中文小说编辑。轻度润色章节，去除 AI 腔、修正视角与人称断裂，严禁增删核心剧情事实与关键对话。直接输出润色后的章节正文。',
        prompt: `章节标题：${ch.title}\n\n原稿：\n${ch.content}`,
        signal,
      });
      const text = (typeof reply === 'string' ? reply : reply?.text || '').trim();
      if (text) {
        outChapters.push({ ...ch, content: text });
      } else {
        warnings.push({ code: 'STORY_POLISH_EMPTY', chapterId: ch.id, message: `章节「${ch.title}」润色返回为空，已保留一档清洗原稿` });
        outChapters.push({ ...ch });
      }
    } catch (error) {
      warnings.push({
        code: 'STORY_POLISH_FALLBACK',
        chapterId: ch.id,
        message: `章节「${ch.title}」润色失败（${error?.message || '模型错误'}），已自动保留一档清洗原稿`,
      });
      outChapters.push({ ...ch });
    }
  }

  // Character & Lore Appendix from existing worldbook + memory entries
  const appendixSections = [];
  if (Array.isArray(worldbookEntries) && worldbookEntries.length > 0) {
    appendixSections.push('【世界设定与人物档案】\n' + worldbookEntries
      .map((e) => `· ${e.comment || e.title || (Array.isArray(e.key) ? e.key[0] : '设定')}：${String(e.content || e.text || '').trim()}`)
      .filter((line) => line.length > 4)
      .join('\n'));
  }
  if (Array.isArray(memoryEntries) && memoryEntries.length > 0) {
    appendixSections.push('【剧情历程与关键记忆】\n' + memoryEntries
      .map((m) => `· ${m.title || '记忆'}：${String(m.content || m.text || '').trim()}`)
      .filter((line) => line.length > 4)
      .join('\n'));
  }

  if (appendixSections.length > 0) {
    let appendixText = appendixSections.join('\n\n');
    if (typeof runModel === 'function') {
      try {
        const reply = await runModel({
          system: '你是图书附录整理编辑。将给定世界书与剧情记忆整理成结构清晰的《人物志与设定附录》，严禁编造未出现的设定。',
          prompt: appendixText,
          signal,
        });
        const candidate = (typeof reply === 'string' ? reply : reply?.text || '').trim();
        if (candidate) appendixText = candidate;
      } catch (error) {
        warnings.push({ code: 'STORY_APPENDIX_FALLBACK', message: `人物志附录 AI 整理失败（${error?.message || '模型错误'}），已采用本地归档版` });
      }
    }
    outChapters.push({
      id: 'appendix-characters',
      title: '附录：人物志与世界设定',
      content: appendixText,
      sourceFloors: [],
      kind: 'appendix',
    });
  }

  return {
    metadata: { ...(storyBook?.metadata || {}) },
    chapters: outChapters,
    warnings,
  };
}

/**
 * Tier 3: Optional continuity & foreshadowing audit + sequel worldbook export (ST/AT compatible).
 */
export async function auditContinuityAndBuildSequelWorldbook(storyBook, { runModel, signal } = {}) {
  if (typeof runModel !== 'function') {
    throw Object.assign(new TypeError('三档伏笔校审需要注入 runModel 函数'), { code: 'STORY_AUDIT_MODEL_REQUIRED' });
  }
  const chapters = Array.isArray(storyBook?.chapters) ? storyBook.chapters : [];
  const digest = chapters
    .map((ch) => `【${ch.id}｜${ch.title}】\n${String(ch.content || '').slice(0, 1800)}`)
    .join('\n\n---\n\n');

  const reply = await runModel({
    system: '你是长篇小说连贯性审稿编辑。请核查时间线冲突、未回收伏笔与主要人物终局状态，并输出可直接导入续作角色卡的世界书条目。只返回合法 JSON。',
    prompt: [
      '请严格返回 JSON 格式：',
      '{"timelineIssues":[{"description":"...","chapterIds":["chapter-001"],"evidence":"..."}],"unresolvedThreads":[{"thread":"...","introducedIn":["chapter-001"],"evidence":"..."}],"characterArcs":[{"name":"...","finalState":"...","evidence":"..."}],"sequelWorldbook":[{"comment":"条目名","key":["关键词"],"content":"续作设定正文","constant":false}]}',
      digest,
    ].join('\n\n'),
    signal,
  });

  const parsed = tryParseJson(typeof reply === 'string' ? reply : reply?.text);
  if (!parsed || typeof parsed !== 'object') {
    throw Object.assign(new Error('校审模型未返回合法 JSON 报告'), { code: 'STORY_AUDIT_INVALID_JSON' });
  }

  const normalizeList = (arr) => (Array.isArray(arr) ? arr.filter((x) => x && typeof x === 'object') : []);
  const rawBook = normalizeList(parsed.sequelWorldbook);
  const sequelWorldbook = rawBook
    .map((entry, idx) => {
      const content = String(entry.content || '').trim();
      if (!content) return null;
      const keys = Array.isArray(entry.key)
        ? entry.key.map((k) => String(k || '').trim()).filter(Boolean)
        : Array.isArray(entry.keys)
          ? entry.keys.map((k) => String(k || '').trim()).filter(Boolean)
          : [];
      const comment = String(entry.comment || keys[0] || `续作设定 ${idx + 1}`).trim();
      return {
        uid: idx,
        key: keys.length ? keys : [comment],
        comment,
        content,
        constant: Boolean(entry.constant),
        selective: false,
        order: 100 + idx,
        position: 0,
        enabled: true,
      };
    })
    .filter(Boolean);

  return {
    timelineIssues: normalizeList(parsed.timelineIssues),
    unresolvedThreads: normalizeList(parsed.unresolvedThreads),
    characterArcs: normalizeList(parsed.characterArcs),
    sequelWorldbook,
  };
}

export function buildStoryBookFromMessages({ messages, metadata = {}, splitOptions = {}, skipHidden = splitOptions.skipHidden } = {}) {
  const cleaned = cleanStoryMessages(messages, { ...splitOptions, skipHidden });
  const chapters = splitChapters(cleaned, splitOptions);
  return {
    metadata: {
      title: String(metadata.title || '未命名互动小说').trim(),
      ...(metadata.author ? { author: String(metadata.author).trim() } : {}),
      ...(metadata.description ? { description: String(metadata.description).trim() } : {}),
      ...(metadata.language ? { language: String(metadata.language).trim() } : {}),
      ...(metadata.identifier ? { identifier: String(metadata.identifier).trim() } : {}),
      ...(metadata.modified ? { modified: String(metadata.modified).trim() } : {}),
      ...(metadata.cover ? { cover: metadata.cover } : {}),
    },
    chapters,
    warnings: [],
  };
}

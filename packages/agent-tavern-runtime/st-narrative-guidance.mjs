import { failure } from './protocol.mjs';
import { measureTargetLength } from './target-length.mjs';
import { narrativeParagraphs } from './paragraph-spec.mjs';

export const ST_PARAGRAPH_GUIDE = [
  '本回合完整中文正文写6–8个自然段，通常写8段，每段150–200字（不含空白，含标点），段间留空行；不输出标题、编号、清单、HTML或检查结果。',
  '这项篇幅要求用于完整正文；人物的短句、用词、称呼与原卡禁忌仍保留在对话中，不把短台词改成长篇说教。',
  '首段承接当前玩家动作，随后让人物的观察、具体行动、有信息量的对话与新线索自然交织。每段增加不同的新信息或可观察变化，不轮流堆景物、不重复解释、不重演前情；可顺着玩家原意续接言行，停在需要玩家新决定的地方。',
  '卡中示例只提供人物声音和互动写法，不是当前已经发生的事件。不要照抄示例句子，不搬入示例独有的道具、场景或行动；当前事实以选中开场、历史和本轮输入为准。',
].join('\n');

// Same complete guide as the prior bounded style experiment; no new example.
export const ST_STYLE_GUIDE = '以贴近人物的小说笔法续写，让读者置身眼前，而不是听取事件摘要。先让环境进入场景：光线落在哪里，声音从何处传来，空气里有什么气味；选择与此刻行动有关的细节，不罗列景物。随后写角色怎样伸手、转身、停顿，注意目光、嘴角和指尖的微小变化。把内心活动藏进她对事物的判断、短暂的犹豫及未说出口的话，穿插呼吸、手心、心跳等身体感受，不替玩家编造想法。对话贴合人物性格，允许含蓄、试探和停顿，用动作承接话语里的潜台词。节奏随互动变化：需要观察时放慢，决定落下时收紧。每段推动一个具体变化，让环境、动作、心理和对话彼此影响，而非轮流填空。感官细节优先于空泛形容词，少用比喻堆砌；不总结、不评论写法、不复述玩家刚说的话，不重复同一信息。停在角色仍可回应、玩家仍有选择的现场。';

export const ST_NARRATIVE_GUIDANCE = '\n段落与篇幅：\n' + ST_PARAGRAPH_GUIDE + '\n文风指南：\n' + ST_STYLE_GUIDE;

/** Explicit candidate wrapper. Existing AT callers and unwrapped ST stay unchanged. */
export function buildStNarrativeRequest(request, { pack } = {}) {
  if (!pack?.stCompatibility) return request;
  const index = request.messages?.findIndex(row => row.role === 'system' && typeof row.content === 'string' &&
    row.content.startsWith('你是本故事唯一主笔。')) ?? -1;
  if (index < 0) throw failure('ST_NARRATIVE_SYSTEM_REQUIRED', 'ST长正文需要唯一主笔system前缀');
  const messages = request.messages.map((row, at) => at === index ? { ...row, content: row.content + ST_NARRATIVE_GUIDANCE } : row);
  const totalBytes = messages.reduce((sum, row) => sum + Buffer.byteLength(row.content), 0);
  // ST worldbook positions can precede the writer prefix; do not claim it is cached.
  const staticPrefixBytes = (request.cache?.staticPrefixBytes ?? 0) +
    (index === 0 && request.cache?.staticPrefixBytes > 0 ? Buffer.byteLength(ST_NARRATIVE_GUIDANCE) : 0);
  return { ...request, messages, cache: { ...request.cache, staticPrefixBytes,
    dynamicBytes: totalBytes - staticPrefixBytes, staticShare: staticPrefixBytes / totalBytes } };
}

export function createStNarrativeWriter({ writer, pack } = {}) {
  if (typeof writer !== 'function') throw failure('ST_NARRATIVE_WRITER_BINDING', 'ST长正文需要writer函数');
  return request => writer(buildStNarrativeRequest(request, { pack }));
}

export function measureStNarrative(text) {
  const actualLength = measureTargetLength(text).actualLength;
  const paragraphs = narrativeParagraphs(text), lengths = paragraphs.map(row => measureTargetLength(row).actualLength);
  const mean = lengths.length ? lengths.reduce((sum, value) => sum + value, 0) / lengths.length : null;
  return { actualLength, atLeast1000: actualLength >= 1000, within1000to2000: actualLength >= 1000 && actualLength <= 2000,
    paragraphCount: paragraphs.length, paragraphLengths: lengths, paragraphMean: mean,
    countWithin6to8: paragraphs.length >= 6 && paragraphs.length <= 8,
    meanWithin120to200: mean !== null && mean >= 120 && mean <= 200,
    everyParagraph120to200: lengths.length > 0 && lengths.every(value => value >= 120 && value <= 200) };
}

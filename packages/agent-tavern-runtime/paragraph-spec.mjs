import { failure } from './protocol.mjs';
import { measureTargetLength } from './target-length.mjs';
import { narrativeSentences, adjacentSentenceRepetition } from './beat-checklist.mjs';

export const PARAGRAPH_SPEC_INSTRUCTION = [
  '本回合按段落职责写4–6个自然段，每段150–250字（不含空白，含标点），段间留空行；通常写5段。不输出标题、编号、清单或字数检查结果。',
  '第1段：当前场景与环境，用当前可观察的光线、声音、气味等细节承接玩家输入，不泛写无关景物。',
  '第2段：NPC的具体动作与神态，写清动作对象、过程和玩家按原意接续的反应。',
  '第3段：有信息量的对话，至少2句，提供本轮问题的事实、理由、方法或可执行选择，不以空应答充数。',
  '最后一段：玩家可感知的变化，并以最后一句把当前可回应的动作、问题或选择交回玩家。',
  '写5或6段时，将NPC动作或对话中不同的新信息拆开，放在最后一段前；新增段各有不同职责，不重复已有段。',
  '各段职责写完就停，不为撑长度复述前段、重复解释或收尾、重演已完成动作、堆景物；段落之间不许重复。原人物、交易、前情与玩家权限规则继续生效。',
].join('\n');

export function resolveParagraphSpec(pack, hostValue) {
  const value = hostValue === undefined ? pack?.paragraphSpec : hostValue;
  if (value === undefined || value === null) return null;
  if (value !== true) throw failure('PARAGRAPH_SPEC_INVALID', '段落规格声明需要true或null');
  return true;
}

export function buildParagraphSpecRequest(request, { pack, paragraphSpec } = {}) {
  if (!resolveParagraphSpec(pack, paragraphSpec)) return request;
  if (request.messages?.[0]?.role !== 'system')
    throw failure('PARAGRAPH_SPEC_SYSTEM_REQUIRED', '段落规格需要原请求的首条system前缀');
  const messages = request.messages.map((row, index) => index === 0
    ? { ...row, content: row.content + '\n' + PARAGRAPH_SPEC_INSTRUCTION } : row);
  const staticPrefixBytes = (request.cache?.staticPrefixBytes ?? 0) + Buffer.byteLength('\n' + PARAGRAPH_SPEC_INSTRUCTION);
  const totalBytes = messages.reduce((sum, row) => sum + Buffer.byteLength(row.content), 0);
  return { ...request, messages, paragraphSpec: true, cache: { ...request.cache,
    staticPrefixBytes, dynamicBytes: totalBytes - staticPrefixBytes, staticShare: staticPrefixBytes / totalBytes } };
}

/** Opt-in declaration; one original provider invocation, with no text processing. */
export function createParagraphSpecWriter({ writer, pack, paragraphSpec } = {}) {
  if (typeof writer !== 'function') throw failure('PARAGRAPH_SPEC_WRITER_BINDING', '段落主笔需要writer函数');
  const enabled = resolveParagraphSpec(pack, paragraphSpec);
  return request => writer(buildParagraphSpecRequest(request, { paragraphSpec: enabled }));
}

export function narrativeParagraphs(text) {
  return text.replace(/\r\n?/gu, '\n').split(/\n[\t ]*\n(?:[\t ]*\n)*/gu)
    .map(row => row.trim()).filter(Boolean);
}

const sentenceKey = text => text.replace(/[\p{P}\p{Z}\s]/gu, '');
export function measureParagraphSpec(text) {
  const paragraphs = narrativeParagraphs(text);
  const lengths = paragraphs.map(row => measureTargetLength(row).actualLength);
  const meanLength = lengths.length ? lengths.reduce((sum, value) => sum + value, 0) / lengths.length : null;
  const sentenceRows = paragraphs.map(narrativeSentences), repeatedSentences = [];
  for (let first = 0; first < sentenceRows.length; first++) {
    for (let second = first + 1; second < sentenceRows.length; second++) {
      for (const previous of sentenceRows[first]) {
        const key = sentenceKey(previous);
        for (const next of sentenceRows[second]) if (key && key === sentenceKey(next))
          repeatedSentences.push({ firstParagraph: first + 1, secondParagraph: second + 1,
            adjacent: second === first + 1, first: previous, second: next });
      }
    }
  }
  return { unit: 'unicode-non-whitespace', paragraphCount: paragraphs.length, lengths, meanLength,
    countWithinSpec: paragraphs.length >= 4 && paragraphs.length <= 6,
    meanWithinSpec: meanLength !== null && meanLength >= 150 && meanLength <= 250,
    lengthsWithinSpec: lengths.length > 0 && lengths.every(value => value >= 150 && value <= 250),
    compliantParagraphs: lengths.filter(value => value >= 150 && value <= 250).length,
    adjacentSentences: adjacentSentenceRepetition(text),
    adjacentParagraphRepeatedSentences: repeatedSentences.filter(row => row.adjacent),
    allParagraphRepeatedSentences: repeatedSentences };
}

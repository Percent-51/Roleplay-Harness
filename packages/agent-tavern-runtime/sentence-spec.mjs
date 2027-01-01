import { failure } from './protocol.mjs';
import { measureTargetLength } from './target-length.mjs';
import { measureParagraphSpec, narrativeParagraphs } from './paragraph-spec.mjs';

export const SENTENCE_SPEC_DECLARATION = Object.freeze({
  sentencesPerParagraph: Object.freeze({ min: 3, max: 5 }),
  sentenceLength: Object.freeze({ min: 25, max: 45 }),
  sentenceRoles: Object.freeze(['动作句', '描写句', '对话句']),
  instruction: [
    '本回合写4–6个自然段，每段150–250字，通常写5段，段间空行；不输出标题、编号、清单或检查结果。',
    '句级规格：每段3–5句，每句25–45字（Unicode码点，不含空白，含标点）；通常每段写5句。用句末标点断句，不能把逗号分隔的分句冒充独立句子。',
    '每段的句子职责从动作句开始，按动作句→描写句→对话句→动作句→描写句轮换；写3句或4句时取这个顺序的前3句或前4句。最后一段的末句改为对话句，把当前可回应的问题或选择交回玩家。',
    '动作句：写人物的具体动作、动作对象、过程或反应，玩家的行动顺着本轮原意展开。描写句：写当前可观察的环境、神态、声音或物体变化，不泛写无关景物。对话句：用人物原话提供本轮事实、理由、方法或可执行选择，不用空应答充数。',
    '第1段着重当前场景与环境，第2段着重NPC动作与神态，第3段着重有信息量的对话；新增段提供不同的新信息，最后一段写玩家可感知的变化并收尾抛球。段落主职责与句子轮换同时执行。',
    '每句提供不同的新信息，不为长度复述、重复解释、重演已完成动作或堆景物。原人物、交易权限、硬账和前情规则继续生效；未获玩家授权不改动玩家物品。',
  ].join('\n'),
});

/** Experimental opt-in declaration only; the original writer owns delivery. */
export function createSentenceSpecWriter({ writer, pack } = {}) {
  if (typeof writer !== 'function') throw failure('SENTENCE_SPEC_WRITER_BINDING', '句级主笔需要writer函数');
  return request => {
    const declaration = pack?.sentenceSpec;
    if (!declaration) return writer(request);
    if (request.messages?.[0]?.role !== 'system')
      throw failure('SENTENCE_SPEC_SYSTEM_REQUIRED', '句级规格需要原请求首条system');
    const addition = '\n' + declaration.instruction;
    const messages = request.messages.map((row, index) => index === 0
      ? { ...row, content: row.content + addition } : row);
    const staticPrefixBytes = (request.cache?.staticPrefixBytes ?? 0) + Buffer.byteLength(addition);
    const totalBytes = messages.reduce((sum, row) => sum + Buffer.byteLength(row.content), 0);
    return writer({ ...request, messages, sentenceSpec: declaration,
      cache: { ...request.cache, staticPrefixBytes, dynamicBytes: totalBytes - staticPrefixBytes,
        staticShare: staticPrefixBytes / totalBytes } });
  };
}

export function sentenceSpecSentences(text) {
  return (text.match(/[^。！？!?\n]+(?:[。！？!?]+[”」』"']*|(?=\n|$))/gu) ?? [])
    .map(value => value.trim()).filter(Boolean);
}

export function measureSentenceSpec(text) {
  const paragraphMetrics = measureParagraphSpec(text);
  const sentencesByParagraph = narrativeParagraphs(text).map(sentenceSpecSentences);
  const sentenceLengthsByParagraph = sentencesByParagraph.map(rows => rows.map(row => measureTargetLength(row).actualLength));
  const lengths = sentenceLengthsByParagraph.flat();
  const sentenceCounts = sentencesByParagraph.map(rows => rows.length);
  const meanLength = lengths.length ? lengths.reduce((sum, value) => sum + value, 0) / lengths.length : null;
  return { paragraphMetrics, sentencesByParagraph, sentenceLengthsByParagraph, sentenceCounts,
    sentenceCount: lengths.length, lengths, meanLength,
    countsWithinSpec: sentenceCounts.length > 0 && sentenceCounts.every(value => value >= 3 && value <= 5),
    meanWithinSpec: meanLength !== null && meanLength >= 25 && meanLength <= 45,
    lengthsWithinSpec: lengths.length > 0 && lengths.every(value => value >= 25 && value <= 45),
    compliantSentences: lengths.filter(value => value >= 25 && value <= 45).length,
    compliantCountParagraphs: sentenceCounts.filter(value => value >= 3 && value <= 5).length };
}

import { failure } from './protocol.mjs';

export const BEAT_CHECKLIST_INSTRUCTION = [
  '每回合节拍清单：在同一篇自然连贯的故事正文中完成以下内容，不输出清单、项目编号或检查结果。',
  '1. 环境/场景：至少1处光线、声音或气味。',
  '2. NPC动作：至少2个具体动作，例如把伞递过来、手停在半空；单独“她笑了笑”不算。',
  '3. 对话：至少2句，每句提供事实、理由、方法或可执行选择；“嗯”“好的”不算。',
  '4. 玩家可感知的变化：至少1处温度、声音或物体位置的变化；静态景物不能代替变化。',
  '5. 收尾：最后一句把球抛回玩家，留下当前可回应的动作、问题或选择，不总结、不抒情。',
].join('\n');

export function resolveBeatChecklist(pack, hostValue) {
  const value = hostValue === undefined ? pack?.beatChecklist : hostValue;
  if (value === undefined || value === null) return null;
  if (value !== true) throw failure('BEAT_CHECKLIST_INVALID', '节拍清单声明需要true或null');
  return true;
}

export function buildBeatChecklistRequest(request, { pack, beatChecklist } = {}) {
  if (!resolveBeatChecklist(pack, beatChecklist)) return request;
  if (request.messages?.[0]?.role !== 'system')
    throw failure('BEAT_CHECKLIST_SYSTEM_REQUIRED', '节拍清单需要原请求的首条system前缀');
  const messages = request.messages.map((row, index) => index === 0
    ? { ...row, content: row.content + '\n' + BEAT_CHECKLIST_INSTRUCTION } : row);
  const addedBytes = Buffer.byteLength('\n' + BEAT_CHECKLIST_INSTRUCTION);
  const staticPrefixBytes = (request.cache?.staticPrefixBytes ?? 0) + addedBytes;
  const totalBytes = messages.reduce((sum, row) => sum + Buffer.byteLength(row.content), 0);
  return { ...request, messages, beatChecklist: true, cache: { ...request.cache,
    staticPrefixBytes, dynamicBytes: totalBytes - staticPrefixBytes, staticShare: staticPrefixBytes / totalBytes } };
}

/** Opt-in request decoration only: one original provider call, no added text. */
export function createBeatChecklistWriter({ writer, pack, beatChecklist } = {}) {
  if (typeof writer !== 'function') throw failure('BEAT_CHECKLIST_WRITER_BINDING', '节拍主笔需要writer函数');
  const enabled = resolveBeatChecklist(pack, beatChecklist);
  return request => writer(buildBeatChecklistRequest(request, { beatChecklist: enabled }));
}

export function narrativeSentences(text) {
  return (text.match(/[^。！？!?\n]+(?:[。！？!?]+[”」』"']*|$)/gu) ?? [])
    .map(value => value.trim()).filter(Boolean);
}

const sentenceKey = text => text.replace(/[\p{P}\p{Z}\s]/gu, '');
export function adjacentSentenceRepetition(text) {
  const sentences = narrativeSentences(text), pairs = [];
  for (let index = 1; index < sentences.length; index++) {
    const key = sentenceKey(sentences[index]);
    if (key && key === sentenceKey(sentences[index - 1]))
      pairs.push({ firstIndex: index - 1, secondIndex: index, first: sentences[index - 1], second: sentences[index] });
  }
  const comparablePairs = Math.max(0, sentences.length - 1);
  return { sentenceCount: sentences.length, comparablePairs, repeatedPairs: pairs.length,
    rate: comparablePairs ? pairs.length / comparablePairs : 0, pairs };
}

/** Evidence is supplied by a full-text human review, not inferred by this helper. */
export function reviewBeatChecklist(text, evidence) {
  const minimums = { environment: 1, npcActions: 2, dialogue: 2, perceptibleChange: 1, returnToPlayer: 1 };
  const results = {};
  for (const [category, minimum] of Object.entries(minimums)) {
    const rows = evidence[category] ?? [];
    if (!Array.isArray(rows)) throw failure('BEAT_EVIDENCE_INVALID', '节拍证据需要引用数组');
    for (const row of rows) {
      if (!row || typeof row.quote !== 'string' || !row.quote || !text.includes(row.quote) ||
        typeof row.reason !== 'string' || !row.reason.trim())
        throw failure('BEAT_EVIDENCE_INVALID', '节拍引用须来自正文，并附全文判断理由');
    }
    const unique = new Set(rows.map(row => row.quote));
    const ending = category !== 'returnToPlayer' || rows.length === 1 &&
      text.trim().endsWith(rows[0].quote) && narrativeSentences(rows[0].quote).length === 1;
    results[category] = { passed: unique.size >= minimum && ending, minimum, evidence: rows };
  }
  const passed = Object.values(results).filter(row => row.passed).length;
  return { method: 'full-text-human-evidence', passed, total: 5, allPassed: passed === 5, results };
}

/** 保原字符范围的分句；浏览器与Node共用，不依赖协议、存档或Node模块。 */
export function narrativeSentences(body) {
  if (typeof body !== 'string') throw Object.assign(new Error('正文须为字符串'), { code: 'FACT_AUTHORITY_DRAFT' });
  const result = [], segmenter = new Intl.Segmenter('zh', { granularity: 'sentence' });
  for (const { segment, index } of segmenter.segment(body)) {
    let start = index;
    for (const part of segment.split(/(?<=\n)/u)) {
      if (part.trim()) result.push({ id: `s${result.length + 1}`, start, end: start + part.length, text: part });
      start += part.length;
    }
  }
  return result;
}

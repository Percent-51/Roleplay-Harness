import { failure, requireText } from './protocol.mjs';
import { measureTargetLength, validateTargetLength } from './target-length.mjs';

const normal = reason => ['stop', 'end_turn', 'complete'].includes(reason);
const addUsage = (total, usage = {}) => {
  for (const [key, value] of Object.entries(usage))
    if (typeof value === 'number' && Number.isFinite(value)) total[key] = (total[key] ?? 0) + value;
};

/** Explicit opt-in: three provider calls, one foreground writer stream and one turn. */
export function createLengthSegmentWriter({ writer, onSegment = () => {} } = {}) {
  if (typeof writer !== 'function' || typeof onSegment !== 'function')
    throw failure('SEGMENT_WRITER_BINDING', '分段主笔需要writer与onSegment函数');
  return async function* (request) {
    if (request.continuation) throw failure('SEGMENT_CONTINUATION_CONFLICT', '分段生成不能叠加截断续写');
    const target = validateTargetLength(request.targetLength);
    if (target.min === undefined || target.max === undefined)
      throw failure('SEGMENT_TARGET_INVALID', '三段实验需要明确双侧目标，不从单侧作者声明猜边界');
    const partTarget = { min: Math.ceil(target.min / 3), max: Math.floor(target.max / 3) };
    if (partTarget.min > partTarget.max)
      throw failure('SEGMENT_TARGET_INVALID', '目标区间无法分为三段');
    let previous = '', usage = {};
    for (let index = 1; index <= 3; index++) {
      request.signal?.throwIfAborted();
      const direction = index === 1
        ? '这是本轮开端：直接回应玩家眼前动作或问题，展开具体过程；此段结束时仍留在同一场景，不作整轮总结。'
        : index === 2
          ? '紧接assistant的已写正文，沿同一人物、物品和进行中的行动继续展开其反应或具体解释；不要重新开场或复述刚讲过的答案。'
          : '紧接assistant的已写正文，写出当前行动或问题尚未表达的结果，随后自然收束本轮；把玩家下一步选择留给玩家。';
      const instruction = `本玩家回合由三次相接的正文生成组成，现在是第${index}/3段。本次只输出新增的${partTarget.min}–${partTarget.max}字（去空白，含标点），三段总目标${target.min}–${target.max}字。${direction} 不标段号、标题或字数，不重写前文，不新增玩家决定，不擅自交易或完成尚未授权的修理。需要自然有意义的行动、对话或解释；没有新信息就停下，不为凑字重复动作、店规、景物或无关身世。`;
      const messages = [...request.messages, ...(previous ? [{ role: 'assistant', content: previous }] : []),
        { role: 'user', kind: 'writer-control', content: instruction }];
      const segmentRequest = { ...request, messages,
        lengthSegment: { index, total: 3, targetLength: partTarget, previousLength: measureTargetLength(previous).actualLength },
        cache: { ...request.cache, dynamicBytes: messages.reduce((n, row) => n + Buffer.byteLength(row.content), 0) - (request.cache?.staticPrefixBytes ?? 0) } };
      if (segmentRequest.cache.staticPrefixBytes !== undefined) {
        const { staticPrefixBytes, dynamicBytes } = segmentRequest.cache;
        segmentRequest.cache.staticShare = staticPrefixBytes / (staticPrefixBytes + dynamicBytes);
      }
      const stream = await writer(segmentRequest);
      if (!stream?.[Symbol.asyncIterator]) throw failure('MODEL_STREAM_INVALID', '分段主笔必须返回异步文本事件流');
      let text = '', ended = false, finishReason, segmentUsage = {};
      for await (const event of stream) {
        request.signal?.throwIfAborted();
        if (event?.type === 'delta' && typeof event.text === 'string') {
          if (event.text && !text && previous) yield { type: 'delta', text: '\n\n' };
          text += event.text;
          yield event;
        } else if (event?.type === 'finish' && typeof event.finishReason === 'string') {
          ended = true; finishReason = event.finishReason; segmentUsage = event.usage ?? {};
          break;
        } else throw failure('MODEL_STREAM_INVALID', '分段主笔流事件无效');
      }
      if (!ended) throw failure('MODEL_STREAM_INVALID', '分段主笔流缺少结束原因');
      if (!normal(finishReason)) throw failure('SEGMENT_FINISH_INVALID', `分段正文未正常结束：${finishReason}`);
      requireText(text, '分段正文');
      previous += (previous ? '\n\n' : '') + text;
      addUsage(usage, segmentUsage);
      await onSegment({ index, total: 3, text, finishReason, usage: segmentUsage,
        lengthMetrics: measureTargetLength(text, partTarget), accumulatedMetrics: measureTargetLength(previous, target) });
      request.signal?.throwIfAborted();
    }
    yield { type: 'finish', finishReason: 'stop', usage };
  };
}

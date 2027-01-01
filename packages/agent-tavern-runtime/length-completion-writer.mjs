import { failure, object, requireText } from './protocol.mjs';
import { measureTargetLength, validateTargetLength } from './target-length.mjs';

const normal = reason => ['stop', 'end_turn', 'complete'].includes(reason);
function decisionEnd(text) {
  let depth = 0, quoted = false, escaped = false;
  if (text.trimStart() && !text.trimStart().startsWith('{'))
    throw failure('COMPLETION_DECISION_INVALID', '续写须以JSON控制对象开始');
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return i + 1;
  }
  return -1;
}
function readDecision(line) {
  let value;
  try { value = JSON.parse(line); }
  catch (cause) { throw failure('COMPLETION_DECISION_INVALID', '续写首行需要JSON停止或补完决定', { cause }); }
  if (!object(value) || Object.keys(value).length !== 3 ||
    !['write', 'stop'].includes(value.decision) || typeof value.anchor !== 'string' || !value.anchor.trim() ||
    !Array.isArray(value.unexpressed) || value.unexpressed.some(row => typeof row !== 'string' || !row.trim()) ||
    (value.decision === 'write' ? !value.unexpressed.length : value.unexpressed.length !== 0))
    throw failure('COMPLETION_DECISION_INVALID', '补完须列尚未表达的信息及承接锚点；停止须为空信息清单');
  return value;
}

/** Opt-in completion experiment; at most three SDKs, one foreground turn. */
export function createLengthCompletionWriter({ writer, onSegment = () => {} } = {}) {
  if (typeof writer !== 'function' || typeof onSegment !== 'function')
    throw failure('COMPLETION_WRITER_BINDING', '补完主笔需要writer与onSegment函数');
  return async function* (request) {
    if (request.continuation) throw failure('SEGMENT_CONTINUATION_CONFLICT', '补完生成不能叠加截断续写');
    const target = validateTargetLength(request.targetLength);
    if (target.min === undefined || target.max === undefined)
      throw failure('SEGMENT_TARGET_INVALID', '补完实验需要明确双侧目标，不从单侧作者声明猜边界');
    let previous = '', usage = {};
    for (let index = 1; index <= 3; index++) {
      request.signal?.throwIfAborted();
      const previousLength = measureTargetLength(previous).actualLength;
      const control = index === 1 ? '本次输出故事回复，保留作者声明的输出协议，不输出补完控制行。' :
        '本次先输出一行JSON控制元数据（不是故事正文），精确字段decision、unexpressed、anchor；然后换行输出新增正文。decision只能write或stop。write须列本轮尚未表达的具体信息（字符串数组），anchor写上一段末尾的场景与动作；没有未表达信息则stop、unexpressed为空数组，首行后不输出任何正文。不要输出推理、代码围栏或其它字段。';
      const instruction = index === 1
        ? `直接回应当前玩家行动或问题，写有意义的具体过程，建议${Math.ceil(target.min / 2)}–${Math.ceil(target.max / 2)}字。能自然结束就结束，不故意留尾巴给下一段。`
        : `这是同一玩家回合的第${index}次调用，已写${previousLength}字。先判断谁做了什么、环境变化、情绪或解释还有什么没说；没东西就停止，未到${target.min}也不凑字。有遗漏才补完清单内容，不设最低字数。正文开头必须接上一段末尾，同一场景、同一物品、同一动作序列；不另起炉灶、不重复回答、教学或收尾。`;
      const messages = [...request.messages,
        { role: 'system', content: `本回合采取补完协议：${control} 全回合目标${target.min}–${target.max}字；达到${target.min}就停，不追求${target.max}。只写当前回合未表达的信息，可顺着玩家原意续接言行，把下一步选择留给玩家；不擅自取用、处置物品、验收或另行交易。设定和原始玩家输入的权限保持不变。` },
        ...(previous ? [{ role: 'assistant', content: previous }] : []),
        { role: 'user', kind: 'writer-control', content: instruction + (index === 1 ? '' : ` 首行必须是控制JSON，例如：{"decision":"stop","unexpressed":[],"anchor":"上一段末尾的当前场景和动作"}。${control}`) }];
      const dynamicBytes = messages.reduce((n, row) => n + Buffer.byteLength(row.content), 0) - (request.cache?.staticPrefixBytes ?? 0);
      const segmentRequest = { ...request, messages,
        lengthSegment: { mode: 'completion-r2', index, total: 3, previousLength },
        cache: { ...request.cache, dynamicBytes } };
      if (segmentRequest.cache.staticPrefixBytes !== undefined)
        segmentRequest.cache.staticShare = segmentRequest.cache.staticPrefixBytes / (segmentRequest.cache.staticPrefixBytes + dynamicBytes);
      const stream = await writer(segmentRequest);
      if (!stream?.[Symbol.asyncIterator]) throw failure('MODEL_STREAM_INVALID', '补完主笔必须返回异步文本事件流');
      let text = '', header = '', decision = index === 1 ? null : undefined;
      let ended = false, finishReason, segmentUsage = {};
      for await (const event of stream) {
        request.signal?.throwIfAborted();
        if (event?.type === 'delta' && typeof event.text === 'string') {
          let delta = event.text;
          if (decision === undefined) {
            header += delta;
            const boundary = decisionEnd(header);
            if (boundary < 0) continue;
            decision = readDecision(header.slice(0, boundary));
            delta = header.slice(boundary); header = '';
            // A separator is formatting, not part of the narrative.
            delta = delta.replace(/^\r?\n/, '');
          }
          if (decision?.decision === 'stop') {
            if (delta.trim()) throw failure('COMPLETION_STOP_HAS_TEXT', '无信息停止决定后不得附正文');
          } else {
            if (decision && !text) delta = delta.trimStart();
            if (!delta) continue;
            if (!text && previous) yield { type: 'delta', text: '\n\n' };
            text += delta; yield { type: 'delta', text: delta };
          }
        } else if (event?.type === 'finish' && typeof event.finishReason === 'string') {
          ended = true; finishReason = event.finishReason; segmentUsage = event.usage ?? {}; break;
        } else throw failure('MODEL_STREAM_INVALID', '补完主笔流事件无效');
      }
      if (!ended) throw failure('MODEL_STREAM_INVALID', '补完主笔流缺少结束原因');
      if (!normal(finishReason)) throw failure('SEGMENT_FINISH_INVALID', `补完正文未正常结束：${finishReason}`);
      if (decision === undefined) decision = readDecision(header);
      if (decision?.decision !== 'stop') {
        requireText(text, '补完正文'); previous += (previous ? '\n\n' : '') + text;
      }
      for (const [key, value] of Object.entries(segmentUsage))
        if (typeof value === 'number' && Number.isFinite(value)) usage[key] = (usage[key] ?? 0) + value;
      const accumulatedMetrics = measureTargetLength(previous, target);
      const stopReason = decision?.decision === 'stop' ? 'no-unexpressed-information' :
        accumulatedMetrics.actualLength >= target.min ? 'minimum-reached' : index === 3 ? 'segment-limit' : null;
      await onSegment({ index, total: 3, text, decision, finishReason, usage: segmentUsage,
        lengthMetrics: measureTargetLength(text), accumulatedMetrics, stopReason });
      request.signal?.throwIfAborted();
      if (stopReason) break;
    }
    yield { type: 'finish', finishReason: 'stop', usage };
  };
}

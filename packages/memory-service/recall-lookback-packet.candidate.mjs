import { appendMemoryPacket, memoryError } from './index.mjs';

/** Render the result of an anchor or written-purpose lookback. The caller must
 * keep its private assertCurrent callback and check it inside the native send
 * lease. The ordinary ranked search has no group witness and renders unchanged. */
export function appendLookbackMemoryPacket(messages, selection) {
  const output = appendMemoryPacket(messages, selection);
  if (!selection.items.length || typeof selection.assertCurrent !== 'function') return output;

  const positions = selection.items.map(item => item.order);
  if (positions.some((position, i) => !Number.isSafeInteger(position) || position < 0 || (i > 0 && position < positions[i - 1]))) {
    throw memoryError('MEMORY_LOOKBACK_ORDER', '回查原文的原档位置缺失或顺序不一致');
  }
  const packet = output.at(-1);
  const endOfHeader = packet.content.lastIndexOf('\n');
  const evidenceNote = `下列回查原文对应的原档记录位置（按 JSON 条目对应）为 ${JSON.stringify(positions)}。数值较大表示记录较晚，同位置不分先后。这是记载顺序，不是事件时间；引用、倒叙和未记载的后续不能据此当作现状。`;
  const selectionNote = selection.partialGroup === true ? '\n这是原文选录，不是完整时间线。遗漏的事件不能视为没有发生；证据不能确定时保留未知。' : '';
  output[output.length - 1] = { ...packet, content: `${packet.content.slice(0, endOfHeader)}\n${evidenceNote}${selectionNote}${packet.content.slice(endOfHeader)}` };
  return output;
}

/** Explicit native-augment renderer. Preserve original messages and the
 * source/group witness; distinguish live narrative from native derived hints. */
export function appendNativeAugmentLookbackPacket(messages, selection) {
  const output = appendLookbackMemoryPacket(messages, selection);
  if (!selection.items.length || typeof selection.assertCurrent !== 'function') return output;
  const previous = '若与原生当前对话不同，以原生当前对话为准，不用较早原话回滚已更新叙事。';
  const note = '当前对话中新发生且对象、事件时间明确的叙事，不得被旧记忆回滚。原生摘要、向量旧话与回查原文都是待核历史资料，不因属于原生messages或排列靠后而优先；按同一对象的原话及上下文核对实际变化。摘要与原话冲突时，以有出处的实际事件核对，不把记录顺序当事件时间；证据仍有冲突或不能确定时保留未知。';
  const packet = output.at(-1);
  const endOfHeader = packet.content.lastIndexOf('\n');
  const header = packet.content.slice(0, endOfHeader);
  if (header.split(previous).length !== 2) {
    throw memoryError('MEMORY_PACKET_HEADER', '原生并用提示接缝已改变，不能沿旧规则改写');
  }
  output[output.length - 1] = { ...packet, content: header.replace(previous, () => note) + packet.content.slice(endOfHeader) };
  return output;
}

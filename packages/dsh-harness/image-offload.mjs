// Copyright (c) 2026 DeepSeek. MIT; see ./LICENSE and ./NOTICE.md.
// Adapted from compaction/compaction-image-offload's oldest-occurrence projection.
export const IMAGE_OFFLOAD_PLACEHOLDER = '[已卸载早期图片以释放上下文]';
export const isImageBlock = block => ['image_url', 'input_image', 'image'].includes(block?.type);

/** Preserve recent images and every unrelated block without changing the source. */
export function offloadOldestImages(messages, { keepRecentImages = 2 } = {}) {
  if (!Number.isSafeInteger(keepRecentImages) || keepRecentImages < 0)
    throw new TypeError('keepRecentImages 须为非负整数');
  const total = messages.reduce((count, message) => count
    + (Array.isArray(message.content) ? message.content.filter(isImageBlock).length : 0), 0);
  let remaining = Math.max(0, total - keepRecentImages);
  if (!remaining) return messages;
  return messages.map(message => {
    if (!Array.isArray(message.content)) return message;
    let changed = false;
    const content = message.content.map(block => {
      if (!remaining || !isImageBlock(block)) return block;
      remaining--; changed = true;
      return { type: block.type === 'input_image' ? 'input_text' : 'text', text: IMAGE_OFFLOAD_PLACEHOLDER };
    });
    return changed ? { ...message, content } : message;
  });
}

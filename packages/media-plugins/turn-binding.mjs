import { createHash } from 'node:crypto';

// Keep AT's persisted stamp byte-for-byte compatible. ST adds a regeneration
// to the whole floor history; its original slot was implicit until then.
export function mediaMessageStamp(runtimeId, message) {
  let { revisions, swipeId, swipe_id } = message;
  if (runtimeId === 'sillytavern') {
    revisions = revisions?.filter(row => row.operation !== 'regenerate');
    if (!revisions?.length) revisions = undefined;
    swipeId ??= swipe_id ?? 0;
    swipe_id = undefined;
  }
  return createHash('sha256').update(JSON.stringify([message.text, message.role, revisions,
    message.revision, swipeId, swipe_id])).digest('hex');
}

// Separate from the four-part ST key and AT's three-part branch key.
export const placedMediaKey = binding => JSON.stringify([binding]);

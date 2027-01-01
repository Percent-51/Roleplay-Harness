// TavernHelper 4.13.2 chat_message.ts (PolyForm-NC), behaviour only.
// Recognize selecting one existing opening, never a text edit or a generated
// opening. The host checks the live panel, user action, revision and slot range.
export function openingSwipeTarget(args) {
  if (!Array.isArray(args) || args.length < 1 || args.length > 2) return null;
  const [rows, options = {}] = args;
  if (!Array.isArray(rows) || rows.length !== 1 || !record(options) || Object.keys(options).length) return null;
  const [row] = rows;
  if (!record(row) || Object.keys(row).length !== 2 || !Object.hasOwn(row, 'message_id') ||
      !Object.hasOwn(row, 'swipe_id') || row.message_id !== 0 || !Number.isSafeInteger(row.swipe_id) || row.swipe_id < 0)
    return null;
  return row.swipe_id;
}

function record(value) {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

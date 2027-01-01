// Shape only. The host owns the original panel, the setup action, the
// player's confirmation and the separate receipt for a generated opening.
export function localOpeningText(args) {
  if (!Array.isArray(args) || args.length !== 2) return;
  const [rows, options] = args;
  if (!Array.isArray(rows) || rows.length !== 1 || !record(options) ||
      Object.keys(options).length !== 1 || !Object.hasOwn(options, 'refresh') || options.refresh !== 'all') return;
  const [row] = rows;
  if (!record(row) || Object.keys(row).length !== 2 || !Object.hasOwn(row, 'message_id') ||
      !Object.hasOwn(row, 'message') || row.message_id !== 0 || typeof row.message !== 'string' ||
      !row.message.trim() || !row.message.isWellFormed()) return;
  return row.message;
}

function record(value) {
  return value !== null && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

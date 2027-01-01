// Runs in the isolated document as well as in the host. Its only input is the
// current, already authorized helper projection, never an unfiltered card.
export function projectAuthorAppBook(entries) {
  if (!Array.isArray(entries)) throw new TypeError('作者应用需要本卡绑定书条目');
  const rows = [];
  for (const entry of entries) {
    if (!entry || !Object.hasOwn(entry, 'enabled') || typeof entry.enabled !== 'boolean')
      throw new TypeError('绑定书条目缺少明确的启用状态');
    const row = { enabled: entry.enabled };
    // Missing fields can be intentional: do not restore withheld text.
    if (Object.hasOwn(entry, 'name')) {
      if (typeof entry.name !== 'string') throw new TypeError('绑定书标题必须是文本');
      row.comment = entry.name;
    }
    if (Object.hasOwn(entry, 'content')) {
      if (typeof entry.content !== 'string') throw new TypeError('绑定书正文必须是文本');
      row.content = entry.content;
    }
    rows.push(Object.freeze(row));
  }
  return Object.freeze(rows);
}

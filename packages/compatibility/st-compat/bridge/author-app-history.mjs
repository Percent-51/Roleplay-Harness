// The host authorizes the particular mount and replaces withheld floors with
// null before calling this standalone projection. Message IDs stay in the host.
export function projectAuthorAppHistory(messages, { messageId, panelIndex }) {
  if (!Array.isArray(messages) || typeof messageId !== 'string' || !messageId.trim() ||
      !Number.isSafeInteger(panelIndex) || panelIndex < 0)
    throw new TypeError('作者应用需要已绑定的消息与面板位置');

  const seen = new Set();
  let chatIndex = -1;
  for (const [index, row] of messages.entries()) {
    if (row === null) continue;
    if (!row || !Object.hasOwn(row, 'id') || typeof row.id !== 'string' || !row.id.trim() || seen.has(row.id))
      throw new TypeError('作者应用的消息标识缺失或重复');
    seen.add(row.id);
    if (row.id === messageId) chatIndex = index;
  }
  if (chatIndex < 0) throw new TypeError('本次可读历史中没有该面板所属的消息');

  const chatHistory = messages.slice(0, chatIndex + 1).map(row => {
    // Readers iterate by original floor and inspect row.role, even across gaps.
    if (row === null) return Object.freeze({});
    if (!Object.hasOwn(row, 'role') || !['system', 'user', 'assistant'].includes(row.role) ||
        !Object.hasOwn(row, 'content') || typeof row.content !== 'string')
      throw new TypeError('作者应用的消息缺少角色或正文');
    return Object.freeze({ role: row.role, content: row.content });
  });
  return Object.freeze({ chatIndex, panelIndex, chatHistory: Object.freeze(chatHistory) });
}

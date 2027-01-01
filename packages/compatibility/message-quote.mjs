// Browser and host share the same metadata contract; source lookup remains session-local.
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const supportsMessageQuote = runtimeId => ['agent-tavern', 'agent-tavern-runtime', 'cooperative-rp-runtime'].includes(runtimeId);
export function quoteFailure(code, message) {
  return Object.assign(new Error(message), { code, publicMessage: message, status: 400, statusCode: 400 });
}
export function validateMessageQuote(value, messages) {
  if (!object(value) || Object.keys(value).sort().join(',') !== 'end,messageId,start,text'
    || typeof value.messageId !== 'string' || !value.messageId.trim() || typeof value.text !== 'string')
    throw quoteFailure('QUOTE_INVALID', '引用须包含准确消息、原文与起止位置。');
  if (!Number.isSafeInteger(value.start) || !Number.isSafeInteger(value.end) || value.start < 0 || value.end <= value.start)
    throw quoteFailure('QUOTE_RANGE_INVALID', '引用范围无效：起止位置须为 UTF-16 整数且 start 小于 end。');
  if (messages !== undefined) {
    const message = messages.find(row => row.messageId === value.messageId);
    if (!message || typeof message.text !== 'string') throw quoteFailure('QUOTE_MESSAGE_NOT_FOUND', '引用消息不属于当前会话，或已被移除。');
    if (value.end > message.text.length) throw quoteFailure('QUOTE_RANGE_INVALID', '引用范围超出当前消息原文。');
    if (value.text !== message.text.slice(value.start, value.end)) throw quoteFailure('QUOTE_TEXT_MISMATCH', '引用内容与当前消息原文不一致，请重新选择。');
  }
  return { messageId: value.messageId, text: value.text, start: value.start, end: value.end };
}

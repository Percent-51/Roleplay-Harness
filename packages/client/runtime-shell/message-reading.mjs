import { projectMessageDisplay } from './message-display.mjs';
import { renderPlayDisplay } from '../../compatibility/play-display-regex.mjs';

export const LONG_MESSAGE_THRESHOLD = 600;
export function shouldCollapseMessage(text, { streaming = false, expanded = false } = {}) {
  return !streaming && !expanded && Array.from(text ?? '').length > LONG_MESSAGE_THRESHOLD;
}

/** Only move the reading scroller; commit through its existing scroll listener. */
export function jumpMessageReading(element, destination, scroller = element.closest('.mrp-messages')) {
  if (!scroller?.clientHeight) return;
  if (destination === 'latest') scroller.scrollTop = scroller.scrollHeight;
  else {
    const row = element.closest('.mrp-message, article[data-message-id]');
    if (!row) return;
    scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop;
  }
  scroller.dataset.readingNavigation = destination;
  try { scroller.dispatchEvent(new scroller.ownerDocument.defaultView.Event('scroll', { bubbles: false })); }
  finally { delete scroller.dataset.readingNavigation; }
}

/** Copy the original public narrative, not display-rule output or a toolbar's DOM. */
export function messageCopyText(input, { isUser = false } = {}) {
  const raw = typeof input === 'string' ? input : '';
  if (isUser) return raw;
  const withoutAnalysis = raw.replace(/<analysis\b[^>]*>[\s\S]*?(?:<\/analysis\s*>|$)/gi, '')
    .replace(/<\/analysis\s*>/gi, '');
  const view = projectMessageDisplay(withoutAnalysis);
  if (view.staticHtml) return view.text;
  return /<\/?(?:p|span|strong|b|em|i|a|br|pre|code|blockquote|h[1-6])\b[^>]*>/i.test(view.text)
    ? renderPlayDisplay({ text: view.text }).text : view.text;
}

/** Offsets belong to saved source text; transformed or cross-message selections are rejected. */
export function readMessageQuote(element, { messageId, source, displayedText, isUser = false }) {
  const selection = element.ownerDocument.defaultView?.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return null;
  const text = range.toString();
  if (!text.trim() || element.textContent !== displayedText) return null;
  const prefix = range.cloneRange(); prefix.selectNodeContents(element); prefix.setEnd(range.startContainer, range.startOffset);
  const displayStart = prefix.toString().length;
  if (displayedText.slice(displayStart, displayStart + text.length) !== text) return null;
  const publicText = messageCopyText(source, { isUser });
  if (publicText !== displayedText) return null;
  // The selection can follow hidden blocks. Match its public prefix to disambiguate repeated phrases.
  for (let start = source.indexOf(text); start >= 0; start = source.indexOf(text, start + 1)) {
    if (messageCopyText(source.slice(0, start), { isUser }) === displayedText.slice(0, displayStart)
      && messageCopyText(source.slice(0, start + text.length), { isUser }) === displayedText.slice(0, displayStart + text.length))
      return { messageId, text, start, end: start + text.length };
  }
  return null;
}

export function quoteBindingKey(play) {
  return play ? JSON.stringify([play.runtimeId, play.workId, play.sessionId, play.memoryScope?.branchId ?? null]) : null;
}

export function currentMessageQuote(saved, play) {
  if (!saved || saved.bindingKey !== quoteBindingKey(play)) return null;
  const message = play.messages.find(row => row.messageId === saved.quote.messageId);
  return message?.text === saved.source ? saved.quote : null;
}

export function quoteFailureMessage(error) {
  if (typeof error?.code !== 'string' || !error.code.startsWith('QUOTE_')) return null;
  const code = error.code;
  if (/UNSUPPORTED|NOT_SUPPORTED|DISABLED/.test(code)) return '这个运行系统尚不支持引用回复。请取消引用后发送，或切换到支持引用的作品。';
  if (/SCOPE|SESSION|BINDING|CROSS/.test(code)) return '引用不属于当前会话。请取消引用，在当前消息中重新选择。';
  if (/RANGE|OFFSET|BOUNDS/.test(code)) return '引用范围已经无效。请取消引用，重新选中消息中的文字。';
  if (/STALE|CHANGED|MISMATCH|TEXT|SOURCE|MESSAGE|NOT_FOUND/.test(code)) return '被引用的消息已经改变或无法找到。请读取当前会话后重新选择引用。';
  return '这段引用无法发送。请取消引用，重新选中当前消息中的文字。';
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { readTemporaryNarrative } from './temporary-narrative.mjs';
import { jumpMessageReading } from './message-reading.mjs';

/** OpenDesign本地阅读反馈；位置恢复/持久化及观察器仍由useUnifiedPlayView持有。 */
export function useOpenDesignReadingNavigation({ play, playVisible, readingKey, messagesElement, inputElement,
  presentationVisible, takeover, onMessagesScroll }: {
  play: any;
  playVisible: boolean;
  readingKey: string | null;
  messagesElement: RefObject<HTMLDivElement | null>;
  inputElement: RefObject<HTMLTextAreaElement | null>;
  presentationVisible: boolean;
  takeover: boolean;
  onMessagesScroll(event: any): void;
}) {
  const [activeFloorIdx, setActiveFloorIdx] = useState<number>(0);
  const floorFlash = useRef<{ target: HTMLElement; timeout: number }>();
  const readingEndVisible = playVisible && Boolean(readingKey) && !presentationVisible && !takeover;
  const [readingEnd, setReadingEnd] = useState<{ key: string | null; away: boolean; unread: boolean }>({ key: null, away: false, unread: false });
  const readingPublication = useRef<{ key: string | null; count: number; tailId: string | null; tailText: string }>({ key: null, count: 0, tailId: null, tailText: '' });
  const readingCount = play?.messages.length ?? 0;
  const readingTail = play?.messages.at(-1);
  const readingTailId = readingTail?.role === 'assistant' ? readingTail.messageId : null;
  const readingTailText = readingTailId ? readingTail?.text ?? '' : '';
  const temporary = readTemporaryNarrative(play);
  const streamPublication = useRef<{ key: string | null; runId?: string; sequence?: number }>({ key: null });
  const syncReadingEnd = useCallback((node: HTMLDivElement | null, added = false) => {
    if (!readingEndVisible || !node?.clientHeight) return;
    const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
    const away = distance > 120 || Boolean(distance > 0 && node.dataset.readingFollow === 'false');
    setReadingEnd(previous => {
      const unread = distance > 24 && previous.key === readingKey && (previous.unread || (added && previous.away));
      return previous.key === readingKey && previous.away === away && previous.unread === unread
        ? previous : { key: readingKey, away, unread };
    });
  }, [readingKey, readingEndVisible, temporary?.runId, temporary?.state]);
  useEffect(() => {
    const before = readingPublication.current;
    const continued = before.tailId !== null && before.tailId === readingTailId
      && readingTailText.length > before.tailText.length && readingTailText.startsWith(before.tailText);
    const added = before.key === readingKey && (readingCount > before.count || continued);
    readingPublication.current = { key: readingKey, count: readingCount, tailId: readingTailId, tailText: readingTailText };
    if (readingEndVisible) syncReadingEnd(messagesElement.current, added);
    else if (added) setReadingEnd(previous => previous.key === readingKey && previous.away && !previous.unread
      ? { ...previous, unread: true } : previous);
  }, [readingKey, readingCount, readingTailId, readingTailText, play?.revision, readingEndVisible, messagesElement, syncReadingEnd]);
  useEffect(() => {
    const before = streamPublication.current;
    const added = before.key === readingKey && temporary?.state === 'running' && Boolean(temporary.text)
      && (before.runId !== temporary.runId || (before.sequence ?? -1) < temporary.sequence);
    streamPublication.current = { key: readingKey, runId: temporary?.runId, sequence: temporary?.sequence };
    if (readingEndVisible) syncReadingEnd(messagesElement.current, added);
    else if (added) setReadingEnd(previous => previous.key === readingKey && previous.away && !previous.unread
      ? { ...previous, unread: true } : previous);
  }, [readingKey, temporary?.runId, temporary?.sequence, temporary?.state, readingEndVisible, messagesElement, syncReadingEnd]);
  const clearFloorFlash = useCallback(() => {
    const flash = floorFlash.current;
    if (!flash) return;
    floorFlash.current = undefined;
    window.clearTimeout(flash.timeout);
    flash.target.classList.remove('is-jump-flash');
  }, []);
  useLayoutEffect(() => clearFloorFlash, [clearFloorFlash, readingKey, playVisible, presentationVisible, takeover]);
  useEffect(() => {
    setActiveFloorIdx(Math.max(0, (play?.messages?.length ?? 1) - 1));
  }, [readingKey]);
  const syncActiveFloor = useCallback((node: HTMLDivElement | null) => {
    if (!readingEndVisible || !node?.clientHeight) return;
    const items = node.querySelectorAll<HTMLElement>('.mrp-message[data-message-id]');
    if (!items.length) return;
    if (node.scrollHeight - node.scrollTop - node.clientHeight < 8) {
      setActiveFloorIdx(items.length - 1);
      return;
    }
    const topEdge = node.getBoundingClientRect().top + 80;
    let current = 0;
    items.forEach((el, i) => {
      const rect = el.getBoundingClientRect();
      if (rect.height > 0 && rect.top <= topEdge) current = i;
    });
    setActiveFloorIdx(current);
  }, [readingEndVisible]);
  // 原view已先登记恢复effects，再读取它恢复后的实际viewport。
  useEffect(() => {
    syncActiveFloor(messagesElement.current);
  }, [readingKey, play?.revision, readingCount, messagesElement, syncActiveFloor]);
  const onPlayScroll = useCallback((event: any) => {
    onMessagesScroll(event);
    const node = event.currentTarget as HTMLDivElement;
    syncReadingEnd(node);
    syncActiveFloor(node);
  }, [onMessagesScroll, syncReadingEnd, syncActiveFloor]);
  const jumpToReadingEnd = () => {
    const scroller = messagesElement.current;
    if (!readingEndVisible || !scroller?.clientHeight) return;
    const focusInButton = scroller.ownerDocument.activeElement?.matches('.od-scroll-bottom-btn');
    clearFloorFlash();
    scroller.scrollTop = scroller.scrollHeight;
    onPlayScroll({ currentTarget: scroller });
    if (focusInButton) inputElement.current?.focus({ preventScroll: true });
  };
  const jumpToFloor = (messageId: string, idx: number, rememberPosition = false) => {
    const container = messagesElement.current;
    if (!container || !playVisible || presentationVisible || takeover) return;
    const target = Array.from(container.querySelectorAll<HTMLElement>('[data-message-id]'))
      .find(el => el.getAttribute('data-message-id') === messageId);
    if (target) {
      clearFloorFlash();
      if (rememberPosition) jumpMessageReading(target, 'start', container);
      else target.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
      target.classList.add('is-jump-flash');
      floorFlash.current = { target, timeout: window.setTimeout(clearFloorFlash, 900) };
      setActiveFloorIdx(idx);
    }
  };
  return { activeFloorIdx, onPlayScroll, jumpToFloor,
    bottomButtonProps: { visible: readingEndVisible && readingEnd.key === readingKey && readingEnd.away,
      hasUnread: readingEnd.unread, onClick: jumpToReadingEnd } };
}

import { useEffect, useLayoutEffect, useRef } from 'react';
import { bindUnifiedPlayReadback } from './play-readback.mjs';
import { readTemporaryNarrative } from './temporary-narrative.mjs';

type ReadingAnchor = { messageId: string; offset: number };
type ReadingPosition = { top: number; follow: boolean; anchor?: ReadingAnchor };
function readingRows(element: HTMLDivElement) {
  const viewport = element.getBoundingClientRect();
  if (!(viewport.height > 0 && element.clientHeight > 0)) return [];
  const edge = viewport.top + element.clientTop;
  return Array.from(element.querySelectorAll<HTMLElement>('.mrp-message')).flatMap(row => {
    const box = row.getBoundingClientRect(), messageId = row.getAttribute('data-message-id');
    if (!messageId || !(box.height > 0) || !Number.isFinite(box.top)) return [];
    return [{ messageId, offset: box.top - edge, height: box.height }];
  });
}
function captureReadingAnchor(element: HTMLDivElement): ReadingAnchor | undefined {
  const visible = readingRows(element).map(row => ({ ...row,
    visible: Math.max(0, Math.min(row.offset + row.height, element.clientHeight) - Math.max(0, row.offset)) })).filter(row => row.visible > 0);
  const row = visible.find(row => row.visible >= Math.min(24, row.height, element.clientHeight)) ?? visible[0];
  return row ? { messageId: row.messageId, offset: row.offset } : undefined;
}
function alignExecution(frame: HTMLIFrameElement | null, stage: HTMLDivElement | null) {
  if (!frame || !stage) return;
  const values = [stage.offsetTop, stage.offsetLeft, stage.offsetWidth, stage.offsetHeight];
  if (!values.every(Number.isFinite)) return;
  ['top', 'left', 'width', 'height'].forEach((name, index) =>
    frame.style.setProperty(`--mrp-execution-${name}`, `${values[index]}px`));
}
/** 原玩家浏览器协调层；不创建会话、消息、renderer或存档。 */
export function useUnifiedPlayView({ controller, state, visible = true }: any) {
  const play = state.play;
  const readingKey = play ? JSON.stringify([play.runtimeId, play.workId, play.sessionId]) : null;
  const readingContentKey = play ? JSON.stringify(play.messages.map(message => message.messageId)) : null;
  const temporary = readTemporaryNarrative(play);
  const messagesElement = useRef<HTMLDivElement>(null);
  const inputElement = useRef<HTMLTextAreaElement>(null);
  const appliedFocus = useRef<any>(null);
  const stageElement = useRef<HTMLDivElement>(null);
  const executionElement = useRef<HTMLIFrameElement>(null);
  const followMessages = useRef(true);
  const messageScrollTop = useRef(0);
  const readingAnchor = useRef<ReadingAnchor | undefined>();
  const appliedScroll = useRef<{ element: HTMLDivElement; top: number } | null>(null);
  const restoreReading = useRef<() => void>(() => {});
  const readingPositions = useRef(new Map<string, ReadingPosition>());
  useEffect(() => {
    const saved = readingKey ? controller.getReadingPosition?.(play) ?? readingPositions.current.get(readingKey) : undefined;
    messageScrollTop.current = saved?.top ?? 0;
    followMessages.current = saved?.follow ?? true;
    readingAnchor.current = saved?.anchor;
    appliedScroll.current = null;
  }, [readingKey]);
  useEffect(() => {
    const element = messagesElement.current;
    if (!element || play?.executionPresentation) return;
    let active = true;
    const restore = () => {
      if (!active || element.clientHeight <= 0) return;
      if (!followMessages.current && readingAnchor.current) {
        const anchor = readingAnchor.current;
        const row = readingRows(element).find(row => row.messageId === anchor.messageId);
        if (row) messageScrollTop.current = Math.max(0, element.scrollTop + row.offset - anchor.offset);
      }
      element.scrollTop = followMessages.current ? element.scrollHeight : messageScrollTop.current;
      element.dataset.readingFollow = String(followMessages.current);
      appliedScroll.current = { element, top: element.scrollTop };
      // 内容尚短时保留期望top，待消息iframe/图片撑高后再恢复。
      if (followMessages.current) messageScrollTop.current = element.scrollTop;
      else if (!readingAnchor.current && Math.abs(element.scrollTop - messageScrollTop.current) < 0.5) {
        readingAnchor.current = captureReadingAnchor(element);
      }
      if (readingKey) readingPositions.current.set(readingKey, { top: messageScrollTop.current, follow: followMessages.current,
        ...(readingAnchor.current ? { anchor: readingAnchor.current } : {}) });
    };
    restoreReading.current = restore;
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(restore);
    observer?.observe(element);
    const column = element.querySelector('.mrp-reading-column');
    if (column) observer?.observe(column);
    // 默认column为display:contents，没有自身布局盒；直接观察原消息行。
    element.querySelectorAll('.mrp-message').forEach(message => observer?.observe(message));
    element.querySelectorAll('[data-temporary-narrative]').forEach(message => observer?.observe(message));
    restore();
    return () => { active = false; observer?.disconnect(); restoreReading.current = () => {}; };
  }, [readingKey, readingContentKey, temporary?.runId, play?.executionPresentation?.kind, play?.executionPresentation?.messageId]);
  // sequence不改变硬状态revision；累计正文到达后仍须在绘制前恢复阅读位置。
  useLayoutEffect(() => {
    restoreReading.current();
  }, [temporary?.runId, temporary?.sequence, temporary?.text, temporary?.state]);
  useEffect(() => {
    restoreReading.current();
  }, [readingKey, play?.revision, play?.executionPresentation?.kind, play?.executionPresentation?.messageId]);
  // 面板重显时先恢复阅读位置；浏览器可能先发出重排产生的scroll，再通知ResizeObserver。
  useLayoutEffect(() => {
    if (visible) restoreReading.current();
  }, [visible]);
  // 一条串行快照读取；失败后由明确动作恢复，避免后台错误轮询。无open/submit自动重试。
  useEffect(() => bindUnifiedPlayReadback(controller), [controller]);
  const layerTakeover = play?.layers?.some(layer => layer.placement === 'takeover');
  const presentation = play?.executionPresentation;
  const executionTakeover = presentation?.kind === 'takeover';
  const takeover = layerTakeover || executionTakeover;
  const presentationVisible = Boolean(presentation) && (executionTakeover || !layerTakeover);
  // 不移动execution；用原父节点中的实际stage几何对齐，公共恢复控件始终在覆盖区外。
  useLayoutEffect(() => {
    const frame = executionElement.current, stage = stageElement.current;
    if (!executionTakeover || !frame || !stage) return;
    const properties = ['top', 'left', 'width', 'height'];
    const align = () => alignExecution(frame, stage);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(align);
    observer?.observe(stage); if (frame.parentElement) observer?.observe(frame.parentElement);
    window.addEventListener('resize', align);
    return () => {
      observer?.disconnect(); window.removeEventListener('resize', align);
      properties.forEach(name => frame.style.removeProperty(`--mrp-execution-${name}`));
    };
  }, [executionTakeover, play?.execution?.url]);
  // 上方内容可只移动stage而不改变观察尺寸；每次提交后补位置同步，不重建观察器或iframe。
  useLayoutEffect(() => {
    if (executionTakeover) alignExecution(executionElement.current, stageElement.current);
  });
  useEffect(() => {
    const request = state.draftFocus, element = inputElement.current;
    if (!request || appliedFocus.current === request || !element || !visible || takeover
      || controller.getSnapshot().draftFocus !== request) return;
    appliedFocus.current = request;
    element.scrollIntoView?.({ block: 'nearest' });
    element.focus();
  }, [controller, state.draftFocus, visible, takeover]);
  const onMessagesScroll = (event: any) => {
          if (!visible || presentation || event.currentTarget.clientHeight <= 0) return;
          const node = event.currentTarget, top = Math.max(0, node.scrollTop);
          const navigation = node.dataset.readingNavigation;
          if (!navigation && appliedScroll.current?.element === node && appliedScroll.current.top === top) return;
          appliedScroll.current = null;
          const movedUp = top < messageScrollTop.current - 1;
          const follow = navigation === 'latest' || (navigation !== 'start' && !movedUp && node.scrollHeight - node.scrollTop - node.clientHeight < 64);
          const anchor = follow ? undefined : captureReadingAnchor(node);
          const changed = top !== messageScrollTop.current || follow !== followMessages.current
            || anchor?.messageId !== readingAnchor.current?.messageId || anchor?.offset !== readingAnchor.current?.offset;
          messageScrollTop.current = top; followMessages.current = follow; readingAnchor.current = anchor;
          node.dataset.readingFollow = String(follow);
          if (readingKey) {
            const position = { top, follow, ...(anchor ? { anchor } : {}) };
            readingPositions.current.set(readingKey, position);
            if (changed) controller.setReadingPosition?.(position);
          }

  };
  return { readingKey, messagesElement, inputElement, stageElement, executionElement, onMessagesScroll,
    presentation, takeover, executionTakeover, presentationVisible };
}

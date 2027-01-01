export const READING_PROGRESS_STAGES = Object.freeze({
  waiting: '正在接续上轮',
  preparing: '准备上下文',
  retrieval: '检索世界书与记忆',
  host: '主持正在推演',
  actor: '人物正在回应',
  arbiter: '正在判定结果',
  model: '等待模型响应',
  reasoning: '模型思考中',
  tool: '调用工具中',
  writing: '正在写作',
  narrator: '正在写作',
  settlement: '回合结算中',
  done: '本轮已完成',
  failed: '本轮执行失败',
  cancelled: '已中止本轮',
});

export function formatReadingElapsed(elapsedMs) {
  const ms = Number(elapsedMs);
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms >= 60000) {
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}分${sec}秒`;
  }
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

export function formatReadingProgressLabel(row, { hasDraftText = false } = {}) {
  if (!row || typeof row !== 'object') return '';
  const stageKey = String(row.stage || '').trim();
  const hasText = Boolean((typeof row.text === 'string' && row.text.length > 0) || hasDraftText);
  const base = hasText && (stageKey === 'narrator' || stageKey === 'writing')
    ? '正在写作 · 暂稿'
    : (READING_PROGRESS_STAGES[stageKey] || stageKey || '正在生成');
  const dur = formatReadingElapsed(row.elapsedMs);
  return dur ? `${base}（${dur}）` : base;
}

// A preview is never a message: no markdown, commands, panels or message actions.
export function watchReadingProgress({ api, snapshot, requestId, current, activeSnapshot, mobile = false }) {
  const runtimeId = snapshot?.runtimeId;
  if (!['cooperative-rp-runtime', 'agent-tavern', 'sillytavern'].includes(runtimeId)) return;
  const isLw = runtimeId === 'cooperative-rp-runtime';
  const isLwn = isLw && snapshot.protocol === 'lwn/v1';
  const branchId = isLw
    ? snapshot.branchId
    : (snapshot.memoryScope?.branchId || snapshot.branchId || (runtimeId === 'sillytavern' ? snapshot.sessionId : '') || 'main');
  if (isLw && !isLwn && !snapshot.opening?.id) return;
  if (!snapshot.workId || !snapshot.sessionId || !branchId) return;
  const { workId, sessionId } = snapshot;
  const target = { runtimeId, workId, sessionId, branchId, requestId };
  if (isLwn) target.protocol = 'lwn/v1';
  else if (isLw) target.openingId = snapshot.opening.id;
  const controller = new AbortController();
  const { signal } = controller;
  let version = -1, timer, follow = true;
  const node = document.createElement('section');
  node.dataset.readingProgress = '';
  const label = document.createElement('small');
  label.setAttribute('role', 'status');
  label.style.color = 'var(--text-muted)';
  const body = document.createElement('div');
  body.dataset.readingPreview = '';
  body.style.whiteSpace = 'pre-wrap';
  if (mobile) body.className = 'story-prose';
  node.append(label, body);
  const scroller = document.querySelector(mobile ? '#m-story-scroll' : '#story-stream-scroll');
  const sameSave = () => {
    const active = activeSnapshot();
    if (!active || active.workId !== workId || active.sessionId !== sessionId || active.runtimeId !== runtimeId) return false;
    const activeBranch = isLw
      ? active.branchId
      : (active.memoryScope?.branchId || active.branchId || (runtimeId === 'sillytavern' ? active.sessionId : '') || 'main');
    if (activeBranch !== branchId) return false;
    if (isLwn && active.protocol !== target.protocol) return false;
    if (isLw && !isLwn && active.opening?.id !== target.openingId) return false;
    return true;
  };
  const stop = reply => {
    if (signal.aborted) return;
    clearTimeout(timer);
    controller.abort();
    node.remove();
    if (!follow || !scroller || reply?.role !== 'assistant' || !reply.messageId) return;
    requestAnimationFrame(() => {
      if (!scroller.isConnected || !scroller.clientHeight || !sameSave()) return;
      const last = [...scroller.querySelectorAll(mobile ? '.story-msg' : '.msg-block')].at(-1);
      if (!last || (mobile ? last.dataset.msgId : last.dataset.messageId) !== reply.messageId) return;
      const row = last.getBoundingClientRect();
      const top = scroller.getBoundingClientRect().top + scroller.clientTop;
      scroller.scrollTop += Math.min(row.top, row.bottom - scroller.clientHeight) - top;
    });
  };
  const release = () => { follow = false; };
  for (const event of ['wheel', 'touchstart', 'pointerdown']) scroller?.addEventListener(event, release, { signal, passive: true });
  document.addEventListener('keydown', event => {
    if (['PageUp', 'PageDown', 'Home', 'End'].includes(event.key) && !event.target.closest?.('input, textarea, [contenteditable]')) release();
  }, { signal });
  const read = async () => {
    if (signal.aborted || !current() || !sameSave()) return stop();
    let row;
    try { row = await api.play.progress({ ...target, version }, { signal }); }
    // The preview can end before the submit receipt. Keep listening for manual reading until then.
    catch { return node.remove(); }
    if (signal.aborted || !current() || !sameSave()) return stop();
    if (!row && version >= 0) return node.remove();
    if (row) {
      const root = document.querySelector(mobile ? '#m-story-scroll .story-stream' : '#play-stream-elapsed');
      if (!root) return stop();
      if (!node.isConnected) {
        if (mobile) root.append(node); else root.after(node);
      }
      const versionChanged = version !== row.version;
      if (versionChanged) {
        version = row.version;
      }
      if (typeof row.text === 'string') {
        body.textContent = row.text;
      }
      const stageKey = String(row.stage || '').trim();
      if (stageKey) node.dataset.readingStage = stageKey;
      label.textContent = formatReadingProgressLabel(row, { hasDraftText: body.textContent.length > 0 });
      if (versionChanged && follow) node.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      if (stageKey === 'done' || stageKey === 'failed' || stageKey === 'cancelled') return;
    }
    const fastStage = row?.stage === 'narrator' || row?.stage === 'writing';
    timer = setTimeout(read, fastStage ? 250 : 800);
  };
  timer = setTimeout(read, 280);
  return stop;
}

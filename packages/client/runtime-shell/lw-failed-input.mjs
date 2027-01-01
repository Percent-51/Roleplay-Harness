// 一份输入始终连同它的附件移动。记录只属于当前页面实例，不写入偏好或剧情。
const blank = () => ({ text: '', attachments: [] });
const hasInput = draft => Boolean(draft.text || draft.attachments.length);

function position(snapshot) {
  if (snapshot?.protocol !== 'lw-work/v1' || snapshot.runtimeId !== 'cooperative-rp-runtime') return null;
  const { workId, sessionId, branchId, turnCount } = snapshot;
  const openingId = snapshot.opening?.id, turnId = snapshot.lwChronicler?.turnId ?? null;
  if (!workId || !sessionId || !openingId || !branchId || !Number.isInteger(turnCount) || (turnCount && !turnId)) return null;
  return { workId, sessionId, openingId, branchId, turnCount, turnId };
}

export function createLwInput({ input, attachments, setAttachments }) {
  const saves = new Map();
  let active;
  function capture() {
    if (!active) return;
    active.draft.text = input()?.value ?? active.draft.text;
    active.draft.attachments = attachments();
  }
  function display() {
    const draft = active?.draft ?? blank(), box = input();
    if (box && box.value !== draft.text) box.value = draft.text;
    setAttachments(draft.attachments);
    return draft.text;
  }
  function bind(snapshot) {
    capture();
    const target = position(snapshot);
    if (!target) {
      if (!active) return;
      active = undefined;
      return display();
    }
    const key = JSON.stringify([target.workId, target.sessionId, target.openingId, target.branchId]);
    active = saves.get(key);
    if (!active) {
      active = { target, draft: blank(), parked: [] };
      saves.set(key, active);
    } else if (target.turnId !== active.target.turnId || target.turnCount !== active.target.turnCount) {
      active.target = target;
      active.parked = active.parked.filter(draft => !draft.bound);
      if (active.draft.bound || !hasInput(active.draft)) active.draft = active.parked.shift() ?? blank();
    }
    return display();
  }

  function take(snapshot, text, fromComposer) {
    if (!active) return;
    const slot = active, target = slot.target;
    const current = position(snapshot);
    if (!current || Object.keys(target).some(key => current[key] !== target[key])) return null;
    capture();
    const sent = { text: fromComposer ? slot.draft.text : text, attachments: [...slot.draft.attachments] };
    const retry = fromComposer && slot.draft.bound;
    slot.draft = fromComposer ? blank() : { ...slot.draft, attachments: [] };
    display();
    return {
      attachments: sent.attachments,
      fields: retry ? { lwRetryTarget: target } : {},
      restore(error) {
        if (target !== slot.target || error?.committed) return false;
        if (slot === active) capture();
        const failed = error?.lwInputUncommitted === true && !error.unknown;
        if (!failed && !fromComposer) {
          if (!slot.draft.attachments.length) slot.draft.attachments = sent.attachments;
          if (slot === active) display();
          return false;
        }
        // 失联或停止不能沿用上次的“未保存”结论，但再次发送仍要核对旧楼。
        const draft = { ...sent, failed, failedCode: failed ? String(error?.code || '') : '', bound: true };
        if (hasInput(slot.draft)) slot.parked.unshift(draft);
        else slot.draft = draft;
        if (slot === active) display();
        return failed;
      },
    };
  }

  function rotate() {
    if (!active) return;
    capture();
    const previous = active.draft;
    active.draft = active.parked.shift() ?? blank();
    if (hasInput(previous)) active.parked.push(previous);
    display();
  }
  function notice(busy) {
    const box = input();
    if (!box) return;
    if (box.previousElementSibling?.hasAttribute('data-lw-recovery')) box.previousElementSibling.remove();
    if (busy || !active || (!active.draft.failed && !active.parked.length)) return;
    const node = document.createElement('div');
    node.dataset.lwRecovery = '';
    node.setAttribute('role', 'status');
    node.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 10px;font-size:13px;line-height:1.5';
    const failed = active.draft.failed || active.parked.some(draft => draft.failed);
    const failedCode = active.draft.failed ? active.draft.failedCode : (active.parked.find(d => d.failed)?.failedCode || '');
    const failedText = failedCode && failedCode !== 'MODEL_EMPTY_RESPONSE'
      ? '主笔未落楼，原输入已保留，可点「从主笔继续」续跑。'
      : '模型没有返回正文，本轮未保存。';
    node.append(failed ? failedText : '另有一份草稿。');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'msg-act-pill';
    button.style.cssText = 'flex:none;margin-left:auto;color:var(--accent);min-height:32px';
    button.dataset.action = 'lw-switch-input';
    button.textContent = active.parked[0]?.failed ? '找回上次输入' : active.parked.length ? '切回草稿' : '另写草稿';
    node.append(button);
    box.before(node);
  }
  return { bind, take, rotate, notice, get target() { return active?.target; } };
}

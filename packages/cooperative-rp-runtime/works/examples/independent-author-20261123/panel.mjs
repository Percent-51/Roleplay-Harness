import { createCommittedWorkUiController } from '../../../../client/runtime-shell/cooperative-work-ui-consumer.mjs';
import { createWorkUiClient } from '../../../work-ui-client.mjs';

const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
function project(data) {
  if (!data || !Array.isArray(data.frames) || data.frames.length !== 4 || new Set(data.frames.map(row => row.id)).size !== 4 ||
    data.frames.some(row => typeof row.id !== 'string' || !Number.isSafeInteger(row.edgeNumber) || typeof row.detail !== 'string') ||
    !Array.isArray(data.missingEdgeNumbers) || data.checkedOrder !== null && !Array.isArray(data.checkedOrder) ||
    data.pinnedNote !== null && !Array.isArray(data.pinnedNote?.frameIds)) fail('WORK_UI_DATA_INVALID', '检视页缺少原扫描件、顺序或固定笔记。');
  return { frames: data.frames, checkedOrder: data.checkedOrder, missingEdgeNumbers: data.missingEdgeNumbers, pinnedNote: data.pinnedNote };
}
function validateRecovery(recovery, surface) {
  if (!recovery || !recovery.binding || Object.keys(recovery.binding).length !== 4 ||
    !['workId', 'workVersion', 'instanceId', 'surfaceId'].every(key => recovery.binding[key] === surface.binding[key]) || !Array.isArray(recovery.requests))
    fail('WORK_UI_RECOVERY_INVALID', '恢复信息不是当前获准检视页。');
  const seen = new Set();
  for (const row of recovery.requests) {
    if (Object.keys(row).length !== 4 || ['requestId', 'operationId', 'actionId'].some(key => typeof row[key] !== 'string' || !row[key]) ||
      !surface.actions.includes(row.actionId) || !['unknown', 'accepted'].includes(row.status) || seen.has(row.requestId))
      fail('WORK_UI_RECOVERY_INVALID', '恢复信息须保持原动作身份及未确认状态。');
    seen.add(row.requestId);
  }
}

/** 作者自己的typed面板；共享controller不新增冷队列或状态转移。 */
export async function mountRainroomPanel({ window, root, surface, recovery, makeId, onFrame = () => {} }) {
  validateRecovery(recovery, surface);
  const original = createCommittedWorkUiController({ surface, viewId: 'inspection', project, makeId });
  const queryClient = createWorkUiClient({ ...surface, ...(makeId ? { makeId } : {}) });
  const pending = new Map(recovery.requests.map(row => [row.requestId, structuredClone(row)]));
  const document = window.document, panel = document.createElement('section'); panel.className = 'rainroom-panel';
  panel.setAttribute('aria-label', '雨痕放映室个人检视页');
  const node = (tag, text, attr) => {
    const value = document.createElement(tag); if (text !== undefined) value.textContent = text;
    if (attr) for (const [key, item] of Object.entries(attr)) value.setAttribute(key, item);
    return value;
  };
  panel.append(node('h1', '个人检视页'), node('p', '按扫描件的冲印边缘号排列；缺19号不补成完整影片。', { class: 'rainroom-intro' }));
  const fields = node('fieldset'), legend = node('legend', '四张扫描件的先后'); fields.append(legend);
  const selects = Array.from({ length: 4 }, (_, index) => {
    const label = node('label', `第${index + 1}位`), select = node('select', undefined, { 'aria-label': `第${index + 1}张扫描件`, 'data-order-position': String(index) });
    label.append(select); fields.append(label); return select;
  });
  const check = node('button', '核对顺序', { type: 'button', 'data-action': 'check' });
  fields.append(check); panel.append(fields);
  const result = node('p', '正在读取原检视页…', { 'data-inspection-result': '' });
  panel.append(result);
  const noteSection = node('section', undefined, { class: 'rainroom-note-section' });
  noteSection.append(node('h2', '固定个人笔记'));
  const checkbox = node('input', undefined, { type: 'checkbox', 'data-gap-acknowledged': '' });
  const checkLabel = node('label', '固定笔记时保留“第19号未见”'); checkLabel.prepend(checkbox);
  checkLabel.hidden = surface.binding.workVersion !== '1.1.0'; noteSection.append(checkLabel);
  const pin = node('button', '固定个人笔记', { type: 'button', 'data-action': 'pin' });
  const refreshButton = node('button', '读取当前检视页', { type: 'button', 'data-action': 'refresh' });
  const note = node('p', '', { 'data-pinned-note': '' });
  noteSection.append(pin, note); panel.append(noteSection);
  const status = node('p', '', { role: 'status', 'data-panel-status': '' });
  const issue = node('p', '', { role: 'alert', 'data-panel-error': '' });
  const recoveries = node('div', undefined, { 'data-recovery-list': '' });
  const ownRecover = node('button', '核对本页原动作', { type: 'button', 'data-action': 'recover-own' });
  panel.append(status, issue, recoveries, ownRecover, refreshButton); root.append(panel);
  let localBusy = 0, localError = null, localOutcome = null, disposed = false, displayedVersion = null;
  function snapshot() {
    const value = original.getSnapshot();
    return { ...value, busy: value.busy || localBusy > 0, pendingRequestId: value.pendingRequestId ?? pending.keys().next().value ?? null,
      recovery: [...pending.values()], outcome: localOutcome ?? value.outcome, error: localError ?? value.error };
  }
  function render() {
    if (disposed) return;
    const value = snapshot(), data = value.frame?.variableState, locked = value.busy || Boolean(value.pendingRequestId || value.error) || !data;
    if (data && displayedVersion !== value.frame.version) {
      for (const [index, select] of selects.entries()) {
        const selection = select.value;
        select.replaceChildren(...data.frames.map(row => node('option', `${row.edgeNumber} · ${row.detail}`, { value: row.id })));
        select.value = data.frames.some(row => row.id === selection) ? selection : data.frames[index].id;
      }
      result.textContent = data.checkedOrder ? `已核顺序：${data.checkedOrder.map(id => data.frames.find(row => row.id === id)?.edgeNumber).join(' → ')}；缺号：${data.missingEdgeNumbers.join('、')}` : '尚未建立核对结果。';
      note.textContent = data.pinnedNote ? `个人笔记已固定。${data.pinnedNote.limitation ?? '缺第19号；只是冲印顺序。'}` : '个人笔记尚未固定。';
      displayedVersion = value.frame.version;
    }
    panel.setAttribute('aria-busy', String(value.busy));
    for (const control of [...selects, checkbox, check, pin]) control.disabled = locked;
    refreshButton.disabled = value.busy;
    ownRecover.hidden = !original.getSnapshot().pendingRequestId; ownRecover.disabled = value.busy;
    issue.hidden = !value.error; issue.textContent = value.error ? `${value.error.code ?? 'WORK_UI_READ_FAILED'}: ${value.error.message}` : '';
    status.textContent = value.busy ? '正在核对原请求与提交读面…' : value.pendingRequestId ? '原请求尚未确认；只查询，不重发。全部收束后才能关闭。' :
      value.outcome?.status === 'failed' ? '原动作失败；显示最后真实提交。' : value.outcome?.status === 'cancelled' ? '原动作已取消；显示最后真实提交。' : '检视页不代人物签字、知情或公开。';
    recoveries.replaceChildren();
    for (const row of pending.values()) {
      const line = node('p', `${row.actionId} · ${row.status} `), button = node('button', '查询原请求', { type: 'button', 'data-recover-request': row.requestId });
      button.disabled = value.busy; line.append(button); recoveries.append(line);
    }
    onFrame(value.frame);
  }
  async function query(requestId) {
    if (disposed || localBusy || original.getSnapshot().busy) fail('WORK_UI_ACTION_PENDING', '原查询尚未收束。');
    if (!pending.has(requestId)) fail('WORK_UI_REQUEST_NOT_PENDING', '没有该原恢复请求。');
    localBusy++; localError = null; render();
    try {
      const outcome = await queryClient.recover(requestId);
      localOutcome = outcome;
      if (['completed', 'failed', 'cancelled'].includes(outcome.status)) { pending.delete(requestId); await original.read(); }
      else pending.get(requestId).status = outcome.status;
      return outcome;
    } catch (error) { localError = { code: error.code, message: error.message }; throw error; }
    finally { localBusy--; render(); }
  }
  async function refresh() {
    if (disposed || localBusy || original.getSnapshot().busy) fail('WORK_UI_ACTION_PENDING', '先收束原动作与读取。');
    localBusy++; localError = null; render();
    try { return await original.read(); }
    catch (error) { localError = { code: error.code, message: error.message }; throw error; }
    finally { localBusy--; render(); }
  }
  async function act(actionId, args) {
    const value = snapshot();
    if (value.busy || value.pendingRequestId || value.error || !value.frame) fail('WORK_UI_ACTION_PENDING', '先读取并核对所有原动作。');
    localOutcome = null;
    return original.act(actionId, args);
  }
  const run = task => { void task().catch(() => { render(); }); };
  checkbox.addEventListener('change', render);
  function click(event) {
    const button = event.target.closest('button'); if (!button || button.disabled || !panel.contains(button)) return;
    if (button.dataset.recoverRequest) run(() => query(button.dataset.recoverRequest));
    else if (button.dataset.action === 'check') run(() => act('sequence.check', { frameIds: selects.map(select => select.value) }));
    else if (button.dataset.action === 'pin') run(() => act('sequence.pin', surface.binding.workVersion === '1.1.0' ? { gapAcknowledged: checkbox.checked } : {}));
    else if (button.dataset.action === 'refresh') run(refresh);
    else if (button.dataset.action === 'recover-own') run(() => original.recover());
  }
  panel.addEventListener('click', click); const unsubscribe = original.subscribe(render); render();
  const ui = { originalController: original, controller: { getSnapshot: snapshot }, refresh, queryRecovery: query,
    dispose() {
      if (snapshot().busy || snapshot().pendingRequestId) fail('WORK_UI_ACTION_PENDING', '所有原请求终态收束后才能撤检视页。');
      original.dispose(); unsubscribe(); panel.removeEventListener('click', click); panel.remove(); disposed = true;
    } };
  try { await refresh(); return ui; } catch (error) { error.workUi = ui; throw error; }
}

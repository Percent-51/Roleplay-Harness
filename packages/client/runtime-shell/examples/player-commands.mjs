/** 新皮接入示例：只绑定传入的既有控件，不创建DOM、回复或另一份会话状态。 */
export function bindPlayerCommands({ controller, input, send, recover, saveExit, renderSnapshot }) {
  let composing = false;
  const inputChanged = () => controller.setDraft(input.value);
  const compositionStarted = () => { composing = true; };
  const compositionEnded = () => { composing = false; };
  const inputKeyDown = event => {
    // 选词的Enter交给输入法；键盘发送不会调用取消按钮的复用动作。
    if (event.key !== 'Enter' || event.shiftKey || composing || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    const state = controller.getSnapshot();
    if (!send.disabled && !['running', 'cancelling'].includes(state.play?.generation.state)) void controller.submit();
  };
  const sendOrCancel = () => {
    const state = controller.getSnapshot();
    // cancel由原controller读取当前runId；不缓存旧消息或旧按钮的run。
    if (state.play?.generation.state === 'running') void controller.cancel();
    else void controller.submit();
  };
  const read = () => { void controller.read(); };
  const close = () => { void controller.close(); };
  const render = () => {
    const state = controller.getSnapshot(), play = state.play;
    if (input.value !== state.draft) input.value = state.draft;
    const operating = Boolean(state.playOperation);
    const generating = ['running', 'cancelling'].includes(play?.generation.state);
    const blocked = operating || state.stale || generating || play?.analysis?.state === 'running' || play?.readiness === 'mounting';
    send.textContent = generating ? play.generation.state === 'cancelling' ? '正在取消…' : '取消生成' : '发送';
    send.disabled = !play || (generating ? operating || play.generation.state !== 'running'
      : blocked || (!state.draft.trim() && !play.pendingAction?.text));
    recover.disabled = !play || operating;
    saveExit.disabled = !play || operating;
    saveExit.textContent = play?.runtimeId === 'cooperative-rp-runtime' ? '保存并退出' : '保存并关闭';
    renderSnapshot(state);
  };
  input.addEventListener('input', inputChanged);
  input.addEventListener('keydown', inputKeyDown);
  input.addEventListener('compositionstart', compositionStarted);
  input.addEventListener('compositionend', compositionEnded);
  send.addEventListener('click', sendOrCancel);
  recover.addEventListener('click', read);
  saveExit.addEventListener('click', close);
  const unsubscribe = controller.subscribe(render);
  render();
  // 只解绑控件。真实保存关闭由明确按钮／原controller负责，不在卸载时假成功。
  return () => {
    unsubscribe();
    input.removeEventListener('input', inputChanged);
    input.removeEventListener('keydown', inputKeyDown);
    input.removeEventListener('compositionstart', compositionStarted);
    input.removeEventListener('compositionend', compositionEnded);
    send.removeEventListener('click', sendOrCancel);
    recover.removeEventListener('click', read);
    saveExit.removeEventListener('click', close);
  };
}

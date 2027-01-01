import { mountNativeBodyEditor } from './body-editor-client.candidate.mjs';
import { createBodyEditorChannelRpc } from './body-editor-rpc.candidate.mjs';

/** Compose through the owner's real workbench slot. That slot already enables
 * scoped jobs and owns panel prepare/resume/retire; do not add a second channel. */
export function createStoryBodyEditorWork({ window: host, root, sessionId, modules, bridge, report, workbench }) {
  if (root?.ownerDocument !== host?.document || !sessionId || typeof bridge !== 'function' || typeof report !== 'function')
    throw new TypeError('DSHT_BODY_EDITOR_WORK_INPUT');
  let editor, editorRpc, runtime, panelRoot, draftFailure, draftTask;
  const React = modules.React;
  const create = modules.createRuntime;
  function reportDraft(error) { try { report(error); } catch {} }
  function displayDraftFailure() {
    if (!panelRoot) return;
    const alert = panelRoot.querySelector('[data-editor-draft-error]');
    alert.textContent = draftFailure ? `恢复输入失败：${draftFailure.error.message}` : '';
    alert.hidden = !draftFailure;
    const button = panelRoot.querySelector('[data-editor-draft-retry]');
    button.hidden = !draftFailure; button.disabled = !!draftTask;
  }
  function setDraft(text) {
    if (draftTask) return draftTask;
    const task = Promise.resolve().then(() => bridge('draft', { text }));
    draftTask = task;
    void task.then(() => { draftFailure = undefined; }, error => {
      draftFailure = { text, error }; reportDraft(error);
    }).finally(() => { draftTask = undefined; displayDraftFailure(); });
    displayDraftFailure();
    return task;
  }
  function StoryWithEdit(props) {
    const [busy, setBusy] = React.useState(false), [error, setError] = React.useState('');
    const row = props.row, revision = props.transcript?.revision;
    const usable = row?.role === 'assistant' && Number.isSafeInteger(row.absoluteIndex) && row.absoluteIndex >= 0 &&
      revision !== null && revision !== undefined && Number.isSafeInteger(Number(revision)) && Number(revision) >= 0 && !row.streaming;
    const target = usable ? { role: row.role, messageIndex: row.absoluteIndex, revision: Number(revision),
      ...(row.messageUid ? { messageUid: row.messageUid } : {}) } : null;
    async function edit() {
      if (busy) return;
      setBusy(true); setError('');
      try { await editor.open(target); }
      catch (failure) { setError(failure.message); }
      finally { setBusy(false); }
    }
    return React.createElement(React.Fragment, null, React.createElement(originalProjection, props),
      usable ? React.createElement('div', { className: 'dsh-tavern-story-row-actions' },
        React.createElement('button', { type: 'button', disabled: busy, onClick: edit, 'aria-label': '编辑正文' }, busy ? '正在读取…' : '编辑正文'),
        error ? React.createElement('p', { role: 'alert' }, error) : null) : null);
  }
  let originalProjection;
  const composedModules = { ...modules, createRuntime(input) {
    editorRpc = createBodyEditorChannelRpc({ rpc: input.bindings.rpc, sessionId });
    const send = (method, ...args) => ['getBodyEdit', 'saveBodyEdit', 'getStoryTranscript'].includes(method)
      ? editorRpc(method, ...args) : input.bindings.rpc(method, ...args);
    runtime = create({ ...input, bindings: { ...input.bindings, rpc: send } });
    originalProjection = runtime.UnifiedStoryProjection;
    runtime.UnifiedStoryProjection = StoryWithEdit;
    return runtime;
  } };
  const slot = { mount(args) {
    if (args.sessionId !== sessionId || args.native !== runtime || editor) throw new Error('DSHT_BODY_EDITOR_WORK_IDENTITY');
    panelRoot = host.document.createElement('section'); panelRoot.setAttribute('aria-label', '消息编辑'); root.append(panelRoot);
    const editorRoot = host.document.createElement('div'), alert = host.document.createElement('p'), retry = host.document.createElement('button');
    alert.setAttribute('role', 'alert'); alert.setAttribute('data-editor-draft-error', ''); alert.hidden = true;
    retry.type = 'button'; retry.textContent = '重试恢复输入'; retry.setAttribute('data-editor-draft-retry', ''); retry.hidden = true;
    retry.onclick = () => { if (draftFailure) void setDraft(draftFailure.text).catch(() => {}); };
    panelRoot.append(editorRoot, alert, retry);
    const store = args.inputs.native.binding.session;
    const useSession = select => select(React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot));
    editor = mountNativeBodyEditor({ window: host, root: editorRoot, sessionId, runtime,
      React, ReactDOM: modules.ReactDOM, useSession,
      inputActions: { setDraft: text => { void setDraft(text).catch(() => {}); } }, rpc: editorRpc });
    let oldPanel;
    try { oldPanel = workbench?.mount(args); }
    catch (error) { editor.prepare(); editor.retire(); panelRoot.remove(); throw error; }
    let state = 'open';
    return {
      async prepare(kind) {
        if (draftTask) await draftTask;
        if (draftFailure) throw draftFailure.error;
        editor.prepare();
        state = 'prepared';
        await oldPanel?.prepare(kind);
      },
      resume() {
        // The original owner also resumes after a guard rejected before any
        // panel was frozen. Keep that same editor/draft, not a replacement.
        if (editor.getSnapshot().state === 'prepared') editor.resume();
        if (oldPanel && oldPanel.getSnapshot().state !== 'open') oldPanel.resume();
        state = 'open';
      },
      retire() { oldPanel?.retire(); editor.retire(); panelRoot.remove(); state = 'retired'; },
      retryWrite: id => oldPanel?.retryWrite(id),
      getSnapshot: () => ({ state, editor: editor.getSnapshot(), draftFailure, draftPending: !!draftTask,
        ...(oldPanel ? { workbench: oldPanel.getSnapshot() } : {}) }),
    };
  } };
  return { modules: composedModules, workbench: slot,
    open: target => editor.open(target),
    getSnapshot: () => ({ mounted: !!editor, panel: editor?.getSnapshot().panel ?? null,
      draftFailure, draftPending: !!draftTask }),
    getError: () => draftFailure?.error ?? null,
  };
}

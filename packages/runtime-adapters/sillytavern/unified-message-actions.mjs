import { ST_PLAY_MESSAGE_ID } from './unified-play.mjs';

const labels = Object.freeze({ 'message:edit': '编辑原消息', 'message:save-edit': '保存原编辑',
  'message:cancel-edit': '取消原编辑', 'message:regenerate': '重新生成最新回复',
  'message:confirm': '确认重新生成', 'message:cancel': '取消重新生成' });
const fail = (code, message) => Object.assign(new Error(message), { code, retryable: false });

/** Same native renderer and observed callbacks; no transcript or model writer. */
export function wrapSt119UnifiedMessageActions({ renderer, st, getContext, document, dispatchNativeEvent,
  uuid = () => globalThis.crypto.randomUUID() }) {
  if (!renderer?.action || !renderer?.attach || !renderer?.detach || typeof getContext !== 'function' ||
      typeof dispatchNativeEvent !== 'function' || !document?.querySelector || !st?.worldRuntimeExecution)
    throw fail('ST_PLAY_BINDING_REQUIRED', 'Original ST renderer, document and Event settlement are required');
  let binding = null, matchesContext = null, editor = null, confirmation = null, running = false;
  function current() {
    const context = getContext();
    if (!binding || !(matchesContext ? matchesContext(context) :
      context.characters?.[context.characterId]?.avatar === binding.workId && context.chatId === binding.sessionId))
      throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original ST message action changed work/session');
    return context;
  }
  function target(messageId) {
    const context = current();
    if (typeof messageId !== 'string' || !messageId) throw fail('ST_PLAY_INVALID_INPUT', 'An issued opaque messageId is required');
    const indices = context.chat.flatMap((message, index) => message.extra?.[ST_PLAY_MESSAGE_ID] === messageId ? [index] : []);
    if (indices.length !== 1) throw fail('ST_PLAY_RENDER_ACTION_STALE', 'Original message identity is absent or ambiguous');
    const index = indices[0];
    return { context, index, message: context.chat[index] };
  }
  function latest(messageId) {
    const row = target(messageId);
    if (row.context.groupId || row.index !== row.context.chat.length - 1 || row.message.is_user || row.message.is_system)
      throw fail('ST_PLAY_ACTION_UNSUPPORTED', 'Original regenerate targets only the latest character reply');
    return row;
  }
  function nativeRow(messageId) {
    const row = target(messageId);
    const element = document.querySelector(`#chat .mes[mesid="${row.index}"]`);
    if (!element) throw fail('ST_PLAY_RENDER_NATIVE_DOM_PENDING', 'Load the original historical message before editing');
    return element;
  }
  async function click(messageId, selector) {
    let row = target(messageId);
    if (!document.querySelector(`#chat .mes[mesid="${row.index}"]`) && typeof st.showMoreMessages === 'function') {
      await st.showMoreMessages(row.context.chat.length); row = target(messageId);
    }
    const control = nativeRow(messageId).querySelector(selector);
    if (!control) throw fail('ST_UNIFIED_DOCUMENT_DEPENDENCY', 'Original ST message control is absent: ' + selector);
    await dispatchNativeEvent(control, new document.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
  }
  function actionIds() {
    const context = current();
    if (running) return [];
    if (editor) return ['message:save-edit', 'message:cancel-edit'];
    if (confirmation) return ['message:confirm', 'message:cancel'];
    const ids = context.chat.length ? ['message:edit'] : [];
    const last = context.chat.at(-1);
    if (!context.groupId && last && !last.is_user && !last.is_system && document.querySelector('#option_regenerate')) ids.push('message:regenerate');
    return ids;
  }
  return {
    ...renderer,
    async attach(identity, matcher) {
      await renderer.attach(identity, matcher);
      if (!binding || binding.workId !== identity.workId || binding.sessionId !== identity.sessionId) { editor = null; confirmation = null; }
      binding = { ...identity }; matchesContext = typeof matcher === 'function' ? matcher : null;
    },
    actions() { return [...renderer.actions(), ...actionIds().map(actionId => ({ actionId, label: labels[actionId] }))]; },
    messageMutation() {
      const context = current();
      if (editor && !running) {
        const textarea = nativeRow(editor.messageId).querySelector('.edit_textarea');
        if (!textarea) throw fail('ST_PLAY_RENDER_ACTION_STALE', 'Original editor was closed outside its issued action');
        editor.text = String(textarea.value);
      }
      const last = context.chat.at(-1), canRegenerate = actionIds().includes('message:regenerate');
      return { targets: context.chat.map(message => ({ messageId: message.extra?.[ST_PLAY_MESSAGE_ID],
        kinds: [...(!editor && !confirmation && !running ? ['edit'] : []), ...(canRegenerate && message === last ? ['regenerate'] : [])] })),
        editor: editor && { ...editor }, confirmation: confirmation && { ...confirmation }, running };
    },
    supportsAction(input) { return actionIds().includes(input.actionId) || renderer.supportsAction?.(input) === true; },
    async action(input) {
      if (!Object.hasOwn(labels, input.actionId)) return renderer.action(input);
      if (!actionIds().includes(input.actionId)) throw fail('ST_PLAY_ACTION_UNSUPPORTED', 'Read the current issued original message actions');
      const payload = input.payload;
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw fail('ST_PLAY_INVALID_INPUT', 'An issued message action payload is required');
      running = true;
      try {
        if (input.actionId === 'message:edit') {
          target(payload.messageId);
          if (st.worldRuntimeExecution.editing?.()) throw fail('ST_PLAY_NATIVE_EDIT_ACTIVE', 'Finish the existing original native edit');
          await click(payload.messageId, '.mes_edit');
          const textarea = nativeRow(payload.messageId).querySelector('.edit_textarea');
          if (!textarea) throw fail('ST_PLAY_RENDER_ACTION_STALE', 'Original ST did not open the requested editor');
          editor = { messageId: payload.messageId, editId: uuid(), text: String(textarea.value) };
        } else if (input.actionId === 'message:save-edit' || input.actionId === 'message:cancel-edit') {
          if (!editor || payload.editId !== editor.editId) throw fail('ST_PLAY_RENDER_ACTION_STALE', 'editId does not match the original open editor');
          if (input.actionId === 'message:save-edit') {
            if (typeof payload.text !== 'string') throw fail('ST_PLAY_INVALID_INPUT', 'Original edited text must be a string');
            // The original done callback reads this same textarea and runs its own
            // regex/macros/swipe/event/save pipeline. No separate input autosave.
            nativeRow(editor.messageId).querySelector('.edit_textarea').value = payload.text;
          }
          try { await click(editor.messageId, input.actionId === 'message:save-edit' ? '.mes_edit_done' : '.mes_edit_cancel'); }
          catch (error) {
            // Original done can close its textarea before its save rejects.
            // Reflect that observed native state while preserving the save error;
            // a stale issued editor must not hide the readable original failure.
            if (!nativeRow(editor.messageId).querySelector('.edit_textarea')) editor = null;
            throw error;
          }
          if (nativeRow(editor.messageId).querySelector('.edit_textarea')) throw fail('ST_PLAY_NATIVE_EDIT_ACTIVE', 'Original ST editor did not confirm completion');
          editor = null;
        } else if (input.actionId === 'message:regenerate') {
          latest(payload.messageId);
          confirmation = { messageId: payload.messageId, confirmationId: uuid(), kind: 'regenerate',
            label: '重新生成最新回复；原 ST 将处理最新回复及其 swipes' };
        } else {
          if (!confirmation || payload.confirmationId !== confirmation.confirmationId)
            throw fail('ST_PLAY_RENDER_ACTION_STALE', 'confirmationId does not match the issued native confirmation');
          if (input.actionId === 'message:cancel') confirmation = null;
          else {
            latest(confirmation.messageId);
            const control = document.querySelector('#option_regenerate');
            if (!control) throw fail('ST_UNIFIED_DOCUMENT_DEPENDENCY', 'Original latest regenerate control is absent');
            if (st.online_status === 'no_connection') throw fail('ST_NO_CONNECTION', 'Original ST online_status is no_connection');
            confirmation = null;
            await dispatchNativeEvent(control, new document.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
          }
        }
      } finally { running = false; }
    },
    async detach() {
      if (editor || confirmation || running) throw fail('ST_PLAY_NATIVE_EDIT_ACTIVE', 'Finish the issued original edit or confirmation before close');
      return renderer.detach();
    },
  };
}

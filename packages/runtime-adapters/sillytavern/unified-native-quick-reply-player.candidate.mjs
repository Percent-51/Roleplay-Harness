import { createSt119ManualQuickRepliesCandidate } from './unified-native-quick-reply.candidate.mjs';

const prefix = 'st-qr:';
const fail = (code, message) => Object.assign(new Error(message), { code });
const hasDraft = payload => payload && Object.keys(payload).length === 1 && typeof payload.draft === 'string';

/** Compose the existing player renderer with the extension instance ST actually initialized. */
export function wrapSt119QuickReplyPlayerRendererCandidate({ renderer, document, getContext, getQuickReplyApi, st }) {
  let binding;
  const readApi = () => getQuickReplyApi()?.worldRuntimeManualExecution;
  const current = () => {
    const context = getContext();
    return !!(binding && !context.groupId && context.chatId === binding.sessionId &&
      context.characters?.[context.characterId]?.avatar === binding.workId);
  };
  const checkEdit = () => {
    if (st.worldRuntimeExecution?.editing?.() || (st.swipeState !== undefined && st.swipeState !== 'none')) {
      throw fail('ST_PLAY_NATIVE_EDIT_ACTIVE', 'Confirm the native swipe/edit before using Quick Reply');
    }
  };
  const replies = createSt119ManualQuickRepliesCandidate({ document, getContext,
    readSettings: () => readApi()?.read(getContext()),
    executeOriginal(set, qr, send, onError) {
      const api = readApi();
      if (!api?.read(getContext())) throw fail('ST_PLAY_QUICK_REPLY_STALE', 'Original Quick Reply is no longer ready for this chat');
      return api.execute(set, qr, send, onError);
    },
    async send() {
      checkEdit();
      if (st.online_status === 'no_connection') throw fail('ST_NO_CONNECTION', 'ST native online_status is no_connection');
      await st.sendTextareaMessage();
    },
  });
  return { ...renderer,
    async attach(identity, matcher) { const result = await renderer.attach(identity, matcher); binding = { ...identity }; return result; },
    actions() { const native = renderer.actions(); return current() ? [...native, ...replies.buttons(binding)] : native; },
    supportsAction(input) {
      if (!input.actionId?.startsWith(prefix)) return renderer.supportsAction?.(input) === true;
      return !!(current() && hasDraft(input.payload) && replies.buttons(binding).some(button => button.actionId === input.actionId));
    },
    async action(input) {
      if (!input.actionId?.startsWith(prefix)) return renderer.action(input);
      if (!current()) throw fail('ST_PLAY_NATIVE_IDENTITY', 'Quick Reply has no current original play binding');
      if (!hasDraft(input.payload)) {
        throw fail('ST_PLAY_INVALID_INPUT', 'Quick Reply accepts only the player draft, not a replacement command');
      }
      checkEdit();
      const result = await replies.execute(binding, { actionId: input.actionId, draft: input.payload.draft });
      return { quickReplyDraft: result.draft }; // Never project author pipe text or a fake message ID.
    },
    async detach() {
      const result = await renderer.detach();
      if (result?.status === 'closed') binding = null;
      return result;
    },
  };
}

import { createPublishedRuntime as primitives, primitiveNames } from './conversation/primitives.mjs';
import { createPublishedRuntime as conversation } from './conversation/conversation.mjs';
import { createPublishedRuntime as chat } from './conversation/chat.mjs';
import { createPublishedRuntime as stream } from './conversation/stream.mjs';

/** The native published module maps and original Chat/Conversation/stream.
 * The declarations are fixed build assets; no client module loader or apply. */
export function createGalConversationModules() {
  const original = primitives(), store = original[primitiveNames.store], cordis = original[primitiveNames.cordis];
  return { store,
    conversation: conversation({ bindings: { _deepseek_ai_dsh_client_store: store, _deepseek_ai_cordis: cordis } }),
    chat: chat({ bindings: { _deepseek_ai_dsh_client_store: store } }), stream: stream() };
}

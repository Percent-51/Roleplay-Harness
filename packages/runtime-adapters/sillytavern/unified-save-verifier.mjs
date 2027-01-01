function fail(code, message) { return Object.assign(new Error(message), { code, retryable: true }); }
const copy = value => JSON.parse(JSON.stringify(value));

function createReadback({ getContext, fetchImpl, isBound, endpoint, request, verifyPointer }) {
  function bound() {
    const context = getContext();
    if (!isBound(context)) {
      throw fail('ST_PLAY_NATIVE_IDENTITY', 'Native identity changed while verifying ST persistence');
    }
    return context;
  }
  return async function saveAndVerify() {
    const context = bound();
    const expectedChat = copy(context.chat), expectedMetadata = copy(context.chatMetadata);
    await context.saveChat();
    bound();
    const response = await fetchImpl(endpoint, { method: 'POST', cache: 'no-store',
      headers: context.getRequestHeaders(), body: JSON.stringify(request) });
    if (!response.ok) throw fail('ST_PLAY_SAVE_READBACK_HTTP', `ST save verification HTTP ${response.status}`);
    const records = await response.json();
    const checkCurrent = () => {
      const current = bound();
      if (JSON.stringify(current.chat) !== JSON.stringify(expectedChat) ||
          JSON.stringify(current.chatMetadata) !== JSON.stringify(expectedMetadata)) {
        throw fail('ST_PLAY_SAVE_MISMATCH', 'ST current chat and metadata did not persist exactly; keep the session open');
      }
    };
    checkCurrent();
    if (!Array.isArray(records) || !records[0]?.chat_metadata?.integrity ||
        JSON.stringify(records[0].chat_metadata) !== JSON.stringify(expectedMetadata) ||
        JSON.stringify(records.slice(1)) !== JSON.stringify(expectedChat)) {
      throw fail('ST_PLAY_SAVE_MISMATCH', 'ST current chat and metadata did not persist exactly; keep the session open');
    }
    if (verifyPointer) await verifyPointer({ context, checkCurrent });
    return { messageCount: expectedChat.length, integrity: expectedMetadata.integrity };
  };
}

/** Verify the bound native character chat; ST's save can swallow errors. */
export function createSt119SaveVerifier({ workId, sessionId, getContext, fetchImpl = globalThis.fetch }) {
  return createReadback({ getContext, fetchImpl, endpoint: '/api/chats/get', request: { avatar_url: workId, file_name: sessionId },
    isBound: context => !context.groupId && context.characters[context.characterId]?.avatar === workId && context.chatId === sessionId });
}

/** Separate opt-in for a located native group chat. Caller owns the document
 * lease and waits for the whole group round before saving; no force overwrite. */
export function createSt119GroupSaveVerifier({ groupId, sessionId, getContext, persistPointer, fetchImpl = globalThis.fetch }) {
  if (typeof persistPointer !== 'function') {
    throw fail('ST_PLAY_BINDING_REQUIRED', 'ST group save requires the original group pointer writer');
  }
  return createReadback({ getContext, fetchImpl, endpoint: '/api/chats/group/get', request: { id: sessionId },
    isBound(context) {
      if (!groupId || !sessionId || context.groupId !== groupId || context.chatId !== sessionId) return false;
      const group = context.groups?.find(item => item.id === groupId);
      return group?.chat_id === sessionId && Array.isArray(group.chats) && group.chats.includes(sessionId);
    },
    async verifyPointer({ context, checkCurrent }) {
      await persistPointer({ groupId, sessionId });
      checkCurrent();
      const response = await fetchImpl('/api/groups/all', { method: 'POST', cache: 'no-store',
        headers: context.getRequestHeaders(), body: '{}' });
      if (!response.ok) throw fail('ST_PLAY_SAVE_GROUP_HTTP', `ST group pointer verification HTTP ${response.status}`);
      const groups = await response.json();
      checkCurrent();
      // File ids are case-insensitive on Windows. A new conflicting claim is
      // not a verified group pointer even when the expected group is present.
      const key = sessionId.toLowerCase();
      const owners = Array.isArray(groups) && groups.filter(group => Array.isArray(group?.chats) &&
        group.chats.some(id => typeof id === 'string' && id.toLowerCase() === key));
      if (owners?.length !== 1 || owners[0].id !== groupId || owners[0].chat_id !== sessionId ||
          !owners[0].chats.includes(sessionId)) {
        throw fail('ST_PLAY_SAVE_GROUP_MISMATCH', 'ST current group chat pointer did not persist; keep the session open');
      }
    },
  });
}

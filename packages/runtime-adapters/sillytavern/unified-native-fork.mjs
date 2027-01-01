// Readback guard around the original bookmarks writer in the same ST document.
// The caller supplies createBranch/syncSwipeToMes from the retained stock module.
const fail = (code, message) => Object.assign(new Error(message), { code, retryable: false });
const copy = value => structuredClone(value);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function createSt119NativeFork({ getContext, createBranch, syncSwipeToMes, fetchImpl = globalThis.fetch }) {
  if ([getContext, createBranch, syncSwipeToMes, fetchImpl].some(value => typeof value !== 'function'))
    throw fail('ST_PLAY_BINDING_REQUIRED', 'Original bookmarks writer, swipe selector and reader are required');
  return async ({ workId, sessionId, mesId, swipeId, messageId }) => {
    const context = getContext();
    const bound = () => {
      const current = getContext();
      if (current.groupId || current.chatId !== sessionId || current.characters[current.characterId]?.avatar !== workId)
        throw fail('ST_PLAY_NATIVE_IDENTITY', 'Original branch changed source character/chat selection');
      return current;
    };
    bound();
    const before = copy(context.chat), metadata = copy(context.chatMetadata);
    const row = before[mesId];
    if (!row || row.extra?.world_runtime_message_id !== messageId)
      throw fail('ST_PLAY_ANCHOR_INVALID', 'Branch anchor no longer identifies the confirmed native row');
    const expected = copy(before.slice(0, mesId + 1));
    if (swipeId !== null && !syncSwipeToMes(null, swipeId, expected[mesId]))
      throw fail('ST_PLAY_ANCHOR_INVALID', 'Original swipe selector refused this native anchor');
    const name = await createBranch(mesId, { swipeId });
    bound();
    if (typeof name !== 'string' || !name || name === sessionId)
      throw fail('ST_PLAY_FORK_UNCONFIRMED', 'Original bookmarks writer did not return a new chat name');
    const expectedSource = copy(before);
    expectedSource[mesId].extra ??= {};
    expectedSource[mesId].extra.branches ??= [];
    expectedSource[mesId].extra.branches.push(name);
    const checkSource = () => {
      const current = bound();
      if (!equal(current.chat, expectedSource) || !equal(current.chatMetadata, metadata))
        throw fail('ST_PLAY_SAVE_FORK_SOURCE', 'Original branch changed source beyond its native branches reference');
    };
    checkSource();
    const response = await fetchImpl('/api/chats/get', { method: 'POST', cache: 'no-store',
      headers: context.getRequestHeaders(), body: JSON.stringify({ avatar_url: workId, file_name: name }) });
    if (!response.ok) throw fail('ST_PLAY_SAVE_FORK_HTTP', `Original branch readback HTTP ${response.status}`);
    const records = await response.json();
    checkSource();
    const header = records?.[0], branchMetadata = header?.chat_metadata;
    if (!Array.isArray(records) || !equal(records.slice(1), expected) ||
        !branchMetadata?.integrity || branchMetadata.integrity === metadata.integrity ||
        branchMetadata.main_chat !== sessionId || !equal(branchMetadata, { ...metadata, main_chat: sessionId, integrity: branchMetadata.integrity }) ||
        typeof header.user_name !== 'string' || typeof header.character_name !== 'string')
      throw fail('ST_PLAY_SAVE_FORK_MISMATCH', 'Original branch JSONL/header/prefix/swipe did not read back exactly');
    return { runtimeId: 'sillytavern', workId, sourceSessionId: sessionId, sessionId: name, branchId: name,
      requiresRestart: true, checkpointIncluded: true };
  };
}

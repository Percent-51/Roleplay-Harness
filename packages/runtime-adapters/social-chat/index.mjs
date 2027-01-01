export const SOCIAL_CHAT_ADAPTER_ID = 'social-chat-runtime';
export const SOCIAL_CHAT_ADAPTER_LABEL = 'Live-Chat（活人群聊）';
export const SOCIAL_CHAT_PLAY_METHODS = Object.freeze(['playStatus', 'playOpen', 'playRead', 'playSubmit', 'playCancel', 'playClose']);
export const SOCIAL_CHAT_ADAPTER_DTO = Object.freeze({ runtimeId: SOCIAL_CHAT_ADAPTER_ID,
  label: SOCIAL_CHAT_ADAPTER_LABEL, playMethods: SOCIAL_CHAT_PLAY_METHODS,
  libraryMethods: Object.freeze(['getStatus', 'listWorks', 'listSessions']),
  memoryMethods: Object.freeze(['list', 'searchLocal', 'readOriginal']),
  submitFields: Object.freeze(['runtimeId', 'workId', 'sessionId', 'roomId', 'text', 'requestId', 'expectedRevision', 'respond']),
  hostMethods: Object.freeze({ playStatus: 'status', listWorks: 'examples', listSessions: 'sessions',
    playOpenNew: 'create', playOpenResume: 'read', playRead: 'read', playSubmit: 'send',
    returnToRoom: 'return',
    cardActivate: 'cardActivate', cardPause: 'cardPause', cardPulse: 'cardPulse', cardView: 'cardView',
    playCancel: 'cancel', playClose: 'close', memoryList: 'memoryRead', memorySearchLocal: 'memorySearch', memoryReadOriginal: 'readOriginal' }),
  defaultRespond: false, maxResponders: 1, maxAutonomousHops: 0 });
const fail = message => Object.assign(new Error(message), { code: 'SOCIAL_ADAPTER_INPUT' });
const fields = (input, allowed) => {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) throw fail('群聊参数包含未授权字段');
};
const identity = (input, session = true) => {
  if (input.runtimeId !== SOCIAL_CHAT_ADAPTER_ID || typeof input.workId !== 'string' || !input.workId.trim()
    || session && (typeof input.sessionId !== 'string' || !input.sessionId.trim())) throw fail('群聊作品或会话身份不完整');
  return { id: input.sessionId, packId: input.workId, ...(input.roomId === undefined ? {} : { roomId: input.roomId }) };
};
const snapshot = row => {
  const view = row?.view;
  if (row?.runtimeId !== SOCIAL_CHAT_ADAPTER_ID || view?.mode !== 'player' || view.godMode !== false)
    throw Object.assign(new Error('群聊玩家投影无效'), { code: 'INVALID_RUNTIME_REPLY' });
  return { runtimeId: row.runtimeId, workId: row.packId, sessionId: row.id, revision: row.revision,
    messages: view.targetRoomMessages.map(message => ({ messageId: message.id,
      role: message.senderId === view.actorId ? 'user' : 'assistant', text: message.text,
      actorId: message.senderId, roomId: message.roomId })), actions: [],
    generation: { state: 'idle', runId: null }, memoryScope: row.memoryScope, view };
};

/** Stateless port: every accepted write and archive read belongs to the existing authenticated host. */
export function createSocialChatAdapter({ invoke } = {}) {
  if (typeof invoke !== 'function') throw fail('须提供原认证群聊宿主 invoke');
  const request = (method, input) => invoke(method, input);
  const play = {
    async playStatus(input = {}) {
      fields(input, ['runtimeId']);
      if (input.runtimeId !== undefined && input.runtimeId !== SOCIAL_CHAT_ADAPTER_ID) throw fail('运行身份不匹配');
      return { ...await request('status', {}), ...SOCIAL_CHAT_ADAPTER_DTO, unifiedPlay: true, canCreate: true };
    },
    async playOpen(input) {
      fields(input, ['runtimeId', 'workId', 'sessionId', 'roomId', 'resumeIdle', 'requestId']); identity(input, false);
      if (input.resumeIdle !== undefined && typeof input.resumeIdle !== 'boolean') throw fail('resumeIdle 须为布尔值');
      if (input.resumeIdle === true && (!input.sessionId || typeof input.requestId !== 'string' || !input.requestId.trim())) throw fail('空档返回须有会话与本次requestId');
      return snapshot(await request(input.sessionId ? input.resumeIdle ? 'return' : 'read' : 'create', input.sessionId
        ? { ...identity(input), ...(input.resumeIdle ? { requestId: input.requestId } : {}) } : { packId: input.workId }));
    },
    async playRead(input) {
      fields(input, ['runtimeId', 'workId', 'sessionId', 'roomId', 'resumeIdle', 'requestId', 'expectedRevision']);
      if (input.resumeIdle !== undefined && typeof input.resumeIdle !== 'boolean') throw fail('resumeIdle 须为布尔值');
      if (input.resumeIdle && (typeof input.requestId !== 'string' || !input.requestId.trim())) throw fail('空档返回须有本次requestId');
      return snapshot(await request(input.resumeIdle ? 'return' : 'read', { ...identity(input),
        ...(input.resumeIdle ? { requestId: input.requestId, ...(input.expectedRevision === undefined ? {} : { expectedRevision: input.expectedRevision }) } : {}) }));
    },
    async playSubmit(input, { signal } = {}) {
      fields(input, ['runtimeId', 'workId', 'sessionId', 'roomId', 'text', 'requestId', 'expectedRevision', 'respond']);
      const target = identity(input);
      if (typeof input.requestId !== 'string' || !input.requestId.trim()) throw fail('发送须提供本次 requestId');
      if (input.respond !== undefined && typeof input.respond !== 'boolean') throw fail('respond 须为布尔值');
      signal?.throwIfAborted();
      let cancellation, failure;
      const abort = () => { cancellation = Promise.resolve().then(() => request('cancel', { ...target, requestId: input.requestId }));
        void cancellation.catch(() => {}); };
      signal?.addEventListener('abort', abort, { once: true });
      try { return snapshot(await request('send', { ...target, text: input.text, requestId: input.requestId,
        respond: input.respond === true, ...(input.expectedRevision === undefined ? {} : { expectedRevision: input.expectedRevision }) })); }
      catch (error) { failure = error; throw error; }
      finally { signal?.removeEventListener('abort', abort); if (cancellation) {
        try { await cancellation; } catch (error) { if (!failure) throw error; }
      } }
    },
    async playCancel(input) {
      fields(input, ['runtimeId', 'workId', 'sessionId', 'roomId', 'requestId']);
      return request('cancel', { ...identity(input), requestId: input.requestId });
    },
    async playClose(input) {
      fields(input, ['runtimeId', 'workId', 'sessionId']); return request('close', identity(input));
    },
  };
  const library = {
    getStatus: play.playStatus,
    async listWorks(input = {}) { fields(input, ['runtimeId']);
      if (input.runtimeId !== undefined && input.runtimeId !== SOCIAL_CHAT_ADAPTER_ID) throw fail('运行身份不匹配');
      return (await request('examples', {})).map(row => ({ runtimeId: row.runtimeId, workId: row.id, title: row.title })); },
    async listSessions(input) { fields(input, ['runtimeId', 'workId']); identity(input, false); return request('sessions', { packId: input.workId }); },
  };
  const memory = {
    list: input => { fields(input, ['runtimeId', 'workId', 'sessionId', 'roomId']); return request('memoryRead', identity(input)); },
    searchLocal: input => { fields(input, ['runtimeId', 'workId', 'sessionId', 'roomId', 'query', 'purpose']);
      return request('memorySearch', { ...identity(input), query: input.query, purpose: input.purpose }); },
    readOriginal: input => { fields(input, ['runtimeId', 'workId', 'sessionId', 'roomId', 'entryId']);
      return request('readOriginal', { ...identity(input), entryId: input.entryId }); },
  };
  return Object.freeze({ runtimeId: SOCIAL_CHAT_ADAPTER_ID, library: Object.freeze(library), play: Object.freeze(play), memory: Object.freeze(memory),
    ...play, ...library });
}

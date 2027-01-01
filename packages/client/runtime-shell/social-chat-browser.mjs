export const SOCIAL_RUNTIME_ID = 'social-chat-runtime';
export const SOCIAL_RUNTIME_LABEL = 'Live-Chat（活人群聊）';
const fault = (message, extra = {}) => Object.assign(new Error(message), extra);

/** Adapts the installed companion's envelope, never an owner or a private pack. */
export function resolveSocialChatService(ecosystem, companion) {
  if (ecosystem?.socialChat?.invoke) return ecosystem.socialChat;
  if (typeof companion?.socialChat !== 'function') return null;
  return { async invoke(method, input = {}) {
    const reply = await companion.socialChat(method, input);
    if (reply?.ok !== true) throw fault(reply?.error?.message ?? '群聊操作未完成', reply?.error);
    return reply.value;
  } };
}

/** UI-only shape assembled from actual player views; absent profiles remain public IDs. */
export function socialPlayerModel(projections, title) {
  const current = projections[0], view = current?.view;
  if (current?.runtimeId !== SOCIAL_RUNTIME_ID || view?.mode !== 'player' || view.godMode !== false || !view.actorId || !view.targetRoom?.id)
    throw fault('群聊玩家投影不完整');
  const rooms = projections.map(row => {
    if (row.id !== current.id || row.packId !== current.packId || row.view?.actorId !== view.actorId || row.view?.mode !== 'player' || row.view.godMode !== false)
      throw fault('群聊会话身份不匹配');
    return row.view.targetRoom;
  });
  const ids = [...new Set(rooms.flatMap(room => room.memberIds ?? []))];
  const messages = projections.flatMap(row => row.view.targetRoomMessages ?? []);
  const values = view.visibleVariables ?? {};
  const pack = { id: current.packId, title: title ?? SOCIAL_RUNTIME_LABEL, tagline: '玩家可见的房间与最近消息',
    player: { id: view.actorId, name: view.actor?.name ?? '你', avatar: view.actor?.avatar },
    characters: ids.filter(id => id !== view.actorId).map(id => ({ id, name: `成员 ${id}` })), rooms,
    variableDefs: Object.entries(values).map(([key, row]) => ({ key, label: row.label, kind: row.kind, visibleToPlayer: true })),
    initialLore: [] };
  return { pack, state: { activeRoomId: view.targetRoom.id, rooms, messages,
    ...(projections.some(row => row.view.idleSummary) ? { idleSummaries: Object.fromEntries(projections
      .filter(row => row.view.idleSummary).map(row => [row.view.targetRoom.id, row.view.idleSummary])) } : {}),
    ...(projections.some(row => row.view.unreadSummary) ? { unreadSummaries: Object.fromEntries(projections
      .filter(row => row.view.unreadSummary).map(row => [row.view.targetRoom.id, row.view.unreadSummary])) } : {}),
    ...(projections.some(row => row.view.idleProgressEnabled) ? { idleProgressRooms: projections
      .filter(row => row.view.idleProgressEnabled).map(row => row.view.targetRoom.id) } : {}),
    variables: Object.fromEntries(Object.entries(values).map(([key, row]) => [key, row.value])),
    characterStates: Object.fromEntries((view.presentMembers ?? []).map(row => [row.id, { online: row.online, onlineState: row.onlineState }])),
    knowledgeNotes: view.accessibleMemories ?? [] } };
}

export function createSocialChatBrowser(service, { requestId = () => globalThis.crypto.randomUUID() } = {}) {
  let snapshot = { phase: 'idle', examples: null, sessions: [], current: null, error: null, status: null, replyRequested: false, pendingRequest: null };
  let closing = false, closeTask = null, acceptedSend = null;
  let pageActive = false, lease = null, activation = null, pageEpoch = 0;
  const listeners = new Set();
  const publish = patch => { snapshot = { ...snapshot, ...patch }; for (const fn of listeners) fn(); };
  const supports = method => service?.supports?.(method) === true;
  const modelReplyAvailable = () => supports('status') && supports('send')
    && service.adapter?.submitFields?.includes('respond') && service.adapter.submitFields.includes('requestId');
  const readStatus = async () => {
    if (!supports('status')) return;
    const status = await service.invoke('status');
    if (status?.runtimeId !== SOCIAL_RUNTIME_ID || !['configured', 'not-configured'].includes(status.modelState))
      throw fault('群聊模型状态无法核对', { code: 'INVALID_RUNTIME_REPLY' });
    publish({ status }); return status;
  };
  const operation = async (kind, run) => {
    if (!service) throw fault('Live-Chat宿主尚未连接');
    if (closing) throw fault('群聊正在保存退出，请先结清本次关闭', { code: 'SOCIAL_CHAT_CLOSING' });
    if (snapshot.phase !== 'idle') throw fault('请等待当前群聊操作结束');
    if (snapshot.error?.unknown && kind !== 'read') throw snapshot.error;
    publish({ phase: kind });
    try { const value = await run(); publish({ error: null }); return value; }
    catch (error) { publish({ error }); throw error; }
    finally { if (!closing) publish({ phase: 'idle' }); }
  };
  const hydrate = async (row, title) => {
    const views = [row];
    for (const room of row.view?.otherVisibleRoomsSummary ?? []) {
      if (room.id !== row.view.targetRoom.id) views.push(await service.invoke('read', { id: row.id, roomId: room.id }));
    }
    return { id: row.id, title, packId: row.packId, revision: row.revision, memoryScope: row.memoryScope, ...socialPlayerModel(views, title) };
  };
  const adopt = model => {
    const existing = snapshot.current;
    if (existing?.id === model.id) { Object.assign(existing.pack, model.pack); model.pack = existing.pack; }
    publish({ current: model });
  };
  const trackReply = task => {
    acceptedSend = task;
    void task.finally(() => { if (acceptedSend === task) acceptedSend = null; }).catch(() => {});
    return task;
  };
  const pauseCard = async (options = {}) => {
    pageActive = false; ++pageEpoch;
    const current = snapshot.current, owned = lease; lease = null;
    if (owned && current && supports('cardPause')) return service.invoke('cardPause', { id: current.id, packId: current.packId, token: owned.token }, options);
  };
  const activateCard = async () => {
    if (!pageActive || !snapshot.replyRequested || snapshot.status?.modelState !== 'configured' || !snapshot.current || !supports('cardActivate')) return;
    if (lease) return lease;
    if (activation) return activation;
    const epoch = pageEpoch, current = snapshot.current;
    activation = service.invoke('cardActivate', { id: current.id, packId: current.packId }).then(async owned => {
      if (!pageActive || pageEpoch !== epoch || snapshot.current?.id !== current.id) {
        await service.invoke('cardPause', { id: current.id, packId: current.packId, token: owned.token }); return;
      }
      lease = owned; return owned;
    }).finally(() => { activation = null; });
    return activation;
  };
  const pulseCard = async (excludeRoomId, roomId = snapshot.current?.state.activeRoomId) => {
    const owned = await activateCard(), current = snapshot.current;
    if (!owned || !pageActive || !snapshot.replyRequested || !current || snapshot.error?.unknown || !supports('cardPulse')) return;
    const input = { id: current.id, packId: current.packId, token: owned.token, roomId,
      requestId: requestId(), ...(excludeRoomId ? { excludeRoomId } : {}) };
    publish({ pendingRequest: input });
    try { return await trackReply(service.invoke('cardPulse', input)); }
    catch (error) { error.unknown = true; throw error; }
    finally { publish({ pendingRequest: null }); }
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    ready: () => !!service,
    modelReplyAvailable,
    supports,
    setPageActive(value, options = {}) {
      if (!value) return pauseCard(options);
      pageActive = true; return activateCard();
    },
    pulse: () => operation('pulse', async () => {
      const row = await pulseCard(); if (row && pageActive) adopt(await hydrate(row, snapshot.current.title));
    }),
    setReplyRequested(value) {
      if (typeof value !== 'boolean' || closing || snapshot.phase !== 'idle' || value && (!modelReplyAvailable() || snapshot.status?.modelState !== 'configured')) return false;
      publish({ replyRequested: value });
      if (!value) void pauseCard().catch(error => publish({ error }));
      return true;
    },
    status: () => operation('status', readStatus),
    searchLocal: query => operation('source', async () => {
      const current = snapshot.current;
      if (!supports('memorySearch') || !current) throw fault('当前群聊原话检索尚未接入', { code: 'SOCIAL_METHOD' });
      const result = await service.invoke('memorySearch', { id: current.id, packId: current.packId, roomId: current.state.activeRoomId, query, purpose: '玩家核对原话' });
      if (!['workspaceId','runtimeId','workId','sessionId','branchId'].every(key => result.memoryScope?.[key] === current.memoryScope?.[key])) throw fault('群聊原话范围已改变', { code: 'INVALID_RUNTIME_REPLY' });
      return result;
    }),
    readOriginal: entryId => operation('source', async () => {
      const current = snapshot.current;
      if (!supports('readOriginal') || !current) throw fault('当前群聊原话读取尚未接入', { code: 'SOCIAL_METHOD' });
      const result = await service.invoke('readOriginal', { id: current.id, packId: current.packId, roomId: current.state.activeRoomId, entryId });
      if (!['workspaceId','runtimeId','workId','sessionId','branchId'].every(key => result.memoryScope?.[key] === current.memoryScope?.[key])) throw fault('群聊原话范围已改变', { code: 'INVALID_RUNTIME_REPLY' });
      return result;
    }),
    examples: () => operation('examples', async () => { await readStatus(); const rows = await service.invoke('examples');
      if (!Array.isArray(rows) || rows.some(row => row.runtimeId !== SOCIAL_RUNTIME_ID)) throw fault('群聊作品列表无法核对');
      publish({ examples: rows }); return rows; }),
    create: packId => operation('create', async () => {
      if (snapshot.current) await pauseCard();
      await readStatus();
      const title = snapshot.examples?.find(row => row.id === packId)?.title;
      const row = await service.invoke('create', { packId });
      // Retain the accepted session before subsequent room reads can fail; never create it again to recover.
      publish({ sessions: [...snapshot.sessions, { id: row.id, title: title ?? packId }] });
      const model = await hydrate(row, title); adopt(model); return model;
    }),
    read: (id, roomId) => operation('read', async () => {
      if (snapshot.current && snapshot.error?.unknown && id !== snapshot.current.id) throw snapshot.error;
      if (snapshot.current && snapshot.current.id !== id) await pauseCard();
      await readStatus();
      const title = snapshot.sessions.find(row => row.id === id)?.title;
      const row = await service.invoke('read', { id, ...(roomId ? { roomId } : {}) });
      let effective = row;
      if (!snapshot.error?.unknown && pageActive && snapshot.current?.id === id && roomId
        && roomId !== snapshot.current.state.activeRoomId) effective = await pulseCard(snapshot.current.state.activeRoomId, roomId) ?? row;
      if (!snapshot.error?.unknown && pageActive && lease && roomId && supports('cardView'))
        effective = await service.invoke('cardView', { id, packId: row.packId, roomId, token: lease.token });
      const model = await hydrate(effective, title); adopt(model); publish({ pendingRequest: null }); return model;
    }),
    send: ({ roomId, text }) => {
      if (snapshot.phase !== 'idle') return Promise.reject(fault('请等待当前群聊操作结束'));
      const task = operation('send', async () => {
      const current = snapshot.current;
      if (!current?.pack.rooms.some(room => room.id === roomId)) throw fault('当前会话没有该房间');
      const respond = snapshot.replyRequested;
      if (respond && (!modelReplyAvailable() || snapshot.status?.modelState !== 'configured')) throw fault('群聊模型尚未配置，请先读取模型状态', { code: 'SOCIAL_CHAT_MODEL_MISSING' });
      const owned = await activateCard();
      const input = { id: current.id, roomId, text, respond, ...(owned ? { cardToken: owned.token } : {}),
        ...(service.adapter ? { packId: current.packId, requestId: requestId(), ...(current.revision === undefined ? {} : { expectedRevision: current.revision }) } : {}) };
      publish({ pendingRequest: input });
      let row;
      try { row = await service.invoke('send', input); }
      catch (error) {
        // The real owner persists the player message even when the optional model fails.
        // Preserve that same Error/request; a later read is verification, never another submit.
        if (respond) error.unknown = true;
        throw error;
      }
      // A successful write followed by a failed read is also an unknown display result, not permission to send again.
      try { adopt(await hydrate(row, current.title)); } catch (error) { throw fault(error.message, { code: error.code, unknown: true }); }
      publish({ pendingRequest: null });
      const advanced = await pulseCard(roomId);
      if (advanced && pageActive) adopt(await hydrate(advanced, current.title));
      });
      return trackReply(task);
    },
    cancel: async () => {
      const pending = snapshot.pendingRequest, task = acceptedSend;
      if (!pending?.requestId || !task || !supports('cancel')) throw fault('当前没有可停止的群聊请求', { code: 'SOCIAL_METHOD' });
      const result = await service.invoke('cancel', { id: pending.id, packId: pending.packId, roomId: pending.roomId, requestId: pending.requestId });
      await Promise.allSettled([task]); return result;
    },
    close: () => {
      if (closeTask) return closeTask;
      if (!supports('close') || !snapshot.current) return Promise.reject(fault('群聊保存退出尚未接入', { code: 'SOCIAL_METHOD' }));
      closing = true; publish({ phase: 'close' });
      pageActive = false; ++pageEpoch; lease = null;
      const current = snapshot.current, pending = acceptedSend;
      const task = (async () => {
        const results = await Promise.allSettled([service.invoke('close', { id: current.id, packId: current.packId }), ...(pending ? [pending] : [])]);
        const failure = results.find(row => row.status === 'rejected');
        if (failure) { publish({ error: failure.reason }); throw failure.reason; }
        if (results[0].value?.runtimeId !== SOCIAL_RUNTIME_ID || results[0].value.status !== 'closed' || results[0].value.saved !== true)
          throw fault('群聊关闭回执未确认', { code: 'INVALID_RUNTIME_REPLY' });
        publish({ error: null }); return results[0].value;
      })();
      closeTask = task;
      void task.finally(() => { if (closeTask === task) closeTask = null; }).catch(() => {});
      void task.then(() => { closing = false; publish({ phase: 'idle' }); }, error => publish({ error }));
      return task;
    },
  };
}

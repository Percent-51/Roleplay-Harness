/** Mount only the original panel, over the execution's existing native runtime
 * and Session subscription. No second factory, data store, Agent or save. */
export function mountNativeBodyEditor({ window: host, root, sessionId, runtime, React, ReactDOM,
  useSession, inputActions, rpc }) {
  if (!host?.document || root?.ownerDocument !== host.document || !sessionId ||
      ['BodyEditPanel', 'openNativeBodyEdit', 'inspectNativeBodyEdit'].some(key => typeof runtime?.[key] !== 'function') ||
      typeof useSession !== 'function' || typeof rpc !== 'function')
    throw new TypeError('DSHT_BODY_EDITOR_MOUNT_INPUT');
  let state = 'open', opening = false;
  const renderer = ReactDOM.createRoot(root);
  ReactDOM.flushSync(() => renderer.render(React.createElement(runtime.BodyEditPanel,
    { sessionId, useSession, inputActions })));
  return {
    async open(target) {
      if (state !== 'open' || opening || runtime.inspectNativeBodyEdit())
        throw new Error('DSHT_BODY_EDITOR_BUSY');
      if (!['user', 'assistant'].includes(target?.role) || !Number.isSafeInteger(target.messageIndex) || target.messageIndex < 0 ||
          !Number.isSafeInteger(target.revision) || target.revision < 0)
        throw new TypeError('DSHT_BODY_EDITOR_TARGET');
      opening = true;
      try {
        let result;
        try { result = await rpc('getBodyEdit', target, sessionId); }
        catch (error) {
          // Same passive retry as the original StoryTranscriptActions. Only
          // refresh the revision; never substitute another row or replay save.
          if (!/正文或会话已变化|输入或会话已变化|剧情已变化/.test(String(error?.message || error))) throw error;
          const latest = await rpc('getStoryTranscript', { sessionId }, sessionId);
          const revision = Number(latest?.revision !== undefined ? latest.revision : latest?.storyTranscript?.revision);
          if (!Number.isSafeInteger(revision) || revision < 0) throw error;
          result = await rpc('getBodyEdit', { ...target, revision }, sessionId);
        }
        if (!result?.edit || target.messageUid && result.edit.messageUid !== target.messageUid)
          throw new Error('这条消息已变化，请重新打开编辑');
        ReactDOM.flushSync(() => runtime.openNativeBodyEdit({ sessionId, edit: result.edit,
          texts: result.edit.parts.filter(part => part.kind === 'text').map(part => part.text) }));
        return { opened: true };
      } finally { opening = false; }
    },
    prepare() {
      if (state !== 'open' || opening || runtime.inspectNativeBodyEdit()?.busy) throw new Error('DSHT_BODY_EDITOR_BUSY');
      if (runtime.inspectNativeBodyEdit()) throw Object.assign(new Error('请先保存或取消当前编辑；已排队的编辑可关闭面板后继续保存会话'),
        { code: 'DSHT_BODY_EDITOR_OPEN' });
      root.inert = true; state = 'prepared';
      return { prepared: true }; // Not a native persisted/closed receipt.
    },
    resume() {
      if (state !== 'prepared') throw new Error('DSHT_BODY_EDITOR_NOT_PREPARED');
      root.inert = false; state = 'open';
    },
    retire() {
      if (state !== 'prepared') throw new Error('DSHT_BODY_EDITOR_NOT_PREPARED');
      ReactDOM.flushSync(() => renderer.unmount()); state = 'retired';
    },
    getSnapshot: () => ({ state, opening, panel: runtime.inspectNativeBodyEdit() }),
  };
}

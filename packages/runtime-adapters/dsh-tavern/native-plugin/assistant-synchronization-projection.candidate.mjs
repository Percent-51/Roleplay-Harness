const bodyAnchor = '  async function synchronizeUserInput(sessionId, input) {';
const exportAnchor = 'readUser, saveUser, synchronizeUserInput, replaceText';
const playAnchor = '    async synchronizeUserInput(args) {';
const addition = `  async function synchronizeAssistantReply(sessionId, input) {
    if (input?.role !== 'assistant' || input.messageIndex !== undefined ||
        !Number.isSafeInteger(input.turn) || input.turn < 1 ||
        !Number.isSafeInteger(input.seq) || input.seq < 0 ||
        !Number.isSafeInteger(input.inputSeq) || input.inputSeq < 0 || typeof input.text !== 'string')
      throw new Error('同步目标或已提交正文已变化，请重新读取原正文')
    if (pending.has(sessionId)) throw new Error('正在保存正文，请稍候')
    pending.add(sessionId)
    let result
    try {
      const { chat, agent } = await openChat(sessionId)
      const message = latest(chat)
      if (input.token !== token(chat, message) || input.turn !== message.turn ||
          input.seq !== message.nativeAnchor?.reply || input.inputSeq !== message.nativeAnchor?.input ||
          input.text !== source(message) || input.text !== message.text)
        throw new Error('同步目标或已提交正文已变化，请重新读取原正文')
      const events = sessionEvents(agent.session)
      const target = locateRegenerationSurface({ events, nodes: agent.session.surface?.nodes, turn: input.turn })
      if (!target) throw new Error('原正文已不在当前上下文中，无法同步')
      const event = events.find(row => row.seq === target.assistantSeq)
      const marker = message.bodyEdit
      const marked = marker && typeof marker.id === 'string' && marker.id.length > 0 &&
        marker.seq === input.seq && marker.turn === input.turn && marker.formatVersion === 4
      if (target.assistantSeq !== input.seq && (!marked || event?.data?.message?.id !== marker.id))
        throw new Error('原正文floor已变化，请重新读取原正文')
      const content = event?.data?.message?.content
      const nativeText = Array.isArray(content) ? content.filter(part => part.type === 'text').map(part => part.text).join('') : null
      if (nativeText === input.text) {
        await sessions.flush(agent.session)
        result = present(chat)
      } else {
        const bodyEdit = marked ? marker : { formatVersion: 4, id: 'tavern-body-edit:' + randomUUID(), seq: input.seq, turn: input.turn }
        const intent = { messages: [{ ...message, bodyEdit }] }
        const preview = agent.session.constructor.fromRestore(agent.session.id, structuredClone(events), structuredClone(agent.session.header), agent.session.inheritedEventCount, 'detached')
        await synchronizeBodyEdits(preview, structuredClone(intent), async () => {})
        const saved = marked ? chat : await chats.update(chat.id, current => {
          idle(current, agent)
          const row = latest(current)
          if (token(current, row) !== input.token || row.text !== input.text ||
              !agent.session.surface?.nodes.includes(target.assistantSeq))
            throw new Error('正文或模型上下文已变化，请重新读取原正文')
          row.bodyEdit = bodyEdit
          return current
        }, { source: 'foreground.body-synchronize' })
        await synchronizeBodyEdits(agent.session, saved, sessions.flush)
        result = present(saved)
      }
    } finally { pending.delete(sessionId) }
    await afterMutation?.(sessionId)
    return result
  }
`;
const handler = `    async synchronizeAssistantReply(args) {
      const view = await bodyEditor.synchronizeAssistantReply(args?.sessionId, args)
      notifyPluginTimeline(args?.sessionId, 'edit', { settled: true })
      return { view, synchronized: true }
    },
`;
function once(text, before, after) {
  if (text.split(before).length !== 2) throw Object.assign(Error('Expected one exact assistant synchronization seam'), { code: 'DSHT_ASSISTANT_SYNC_SEAM' });
  return text.replace(before, after);
}
export function projectAssistantSynchronization({ body, play, parse }) {
  for (const text of [body, play]) parse(text, { sourceType: 'module', ecmaVersion: 'latest' });
  const nextBody = once(once(body, bodyAnchor, addition + bodyAnchor), exportAnchor,
    'readUser, saveUser, synchronizeUserInput, synchronizeAssistantReply, replaceText');
  const nextPlay = once(play, playAnchor, handler + playAnchor);
  for (const text of [nextBody, nextPlay]) parse(text, { sourceType: 'module', ecmaVersion: 'latest' });
  return { body: nextBody, play: nextPlay, bodySeams: 2, playSeams: 1 };
}

import assert from 'node:assert/strict';

// Pure, cold-only projection. The baseline is the reviewed mutation-enabled
// body editor, so successful repair retains the same afterMutation boundary.
export function projectInputSynchronization({ body, play, parse }) {
  assert.ok(body.includes('beforeReplyEdit, queuedEditApplied, afterMutation })'));
  const method = `  async function synchronizeUserInput(sessionId, input) {
    const saved = await saveUserNow(sessionId, { ...input, texts: [input?.text] }, true)
    await afterMutation?.(sessionId)
    return saved
  }
`;
  const guard = `      if (synchronizing) {
        if (input?.role !== 'user' || input.messageIndex !== undefined || context.failed ||
            !Number.isSafeInteger(input.turn) || input.turn < 1 || input.turn !== context.turn ||
            !Number.isSafeInteger(input.seq) || input.seq < 0 || input.seq !== context.located.seq ||
            input.text !== context.text) throw new Error('同步目标或已提交输入已变化，请重新读取原输入')
        // A retry after a failed flush keeps the same replacement and explicitly
        // flushes that Session; it must not append the edit a second time.
        if (userInputText(context.located.event) === text) {
          await sessions.flush(context.agent.session)
          return present(context.chat)
        }
      }
`;
  const bodySeams = [
    ['  async function saveUserNow(sessionId, input) {', method + '  async function saveUserNow(sessionId, input, synchronizing = false) {'],
    ["      if (text.trim() === '') throw new Error('输入不能为空')\n      // A failed turn is edited as a Chat overlay:",
      "      if (text.trim() === '') throw new Error('输入不能为空')\n" + guard + '      // A failed turn is edited as a Chat overlay:'],
    ['      if (text === context.text) return present(context.chat)\n      const { chat, agent, turn, located } = context',
      '      if (text === context.text && !synchronizing) return present(context.chat)\n      const { chat, agent, turn, located } = context'],
    ['readUser, saveUser, replaceText, flushQueued', 'readUser, saveUser, synchronizeUserInput, replaceText, flushQueued'],
  ];
  const handler = `    async synchronizeUserInput(args) {
      const view = await bodyEditor.synchronizeUserInput(args?.sessionId, args)
      notifyPluginTimeline(args?.sessionId, 'edit', { settled: true })
      return { view, synchronized: true }
    },
`;
  const playSeams = [['    async saveBodyEdit(args) {', handler + '    async saveBodyEdit(args) {']];
  function apply(source, seams) {
    let next = source;
    for (const [before, after] of seams) {
      assert.equal(next.split(before).length, 2, 'Exact input synchronization seam');
      next = next.replace(before, after);
    }
    let reversed = next;
    for (const [before, after] of [...seams].reverse()) reversed = reversed.replace(after, before);
    assert.equal(reversed, source, 'Projection must reverse to the full reviewed baseline');
    parse(next, { ecmaVersion: 'latest', sourceType: 'module' });
    return next;
  }
  return { body: apply(body, bodySeams), play: apply(play, playSeams), bodySeams, playSeams };
}

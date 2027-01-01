// Floor macros count hidden comments and pending input, but trigger-only turns
// have no user floor. No checkpoint, revision or message body is needed here.
export function savedMessageCount(session) {
  let count = 1 + Number(!!session.pendingInput) + session.turns.length * 2;
  for (const turn of session.turns) if (turn.triggerOnly) count--;
  for (const row of session.commandMessages ?? []) {
    if (Number.isInteger(row.afterTurns) && row.afterTurns >= 0 && row.afterTurns <= session.turns.length) count++;
  }
  return count;
}

export function lastSavedText(session) {
  if (session.pendingInput) return session.pendingInput.text;
  const command = session.commandMessages?.findLast(row => row.afterTurns === session.turns.length && row.command !== 'comment');
  return command ? command.text : session.turns.length ? session.turns.at(-1).text : session.opening;
}

/** Same saved checkpoints, including standalone author messages between generated turns. */
export function savedMessages(session, { textOnly = false, from = 0, to = Infinity, pending = true, replyIndices } = {}) {
  const rows = [];
  if (!from) rows.push({ messageId: 'opening', role: 'assistant', text: session.opening,
    ...(!textOnly && { state: session.turns[0]?.before?.state ?? session.state }) });
  const commands = session.commandMessages?.length ? Map.groupBy(session.commandMessages, row => row.afterTurns) : null;
  let floor = 1;
  for (let index = 0; index <= session.turns.length && floor <= to; index++) {
    const group = commands?.get(index);
    if (group) for (const row of group) {
      if (floor > to) return rows;
      if (floor++ >= from) rows.push(row);
    }
    const turn = session.turns[index];
    if (!turn) continue;
    if (!turn.triggerOnly) {
      if (floor >= from && floor <= to) {
        const row = { messageId: 'user-' + turn.id, role: 'user', text: turn.input };
        if (!textOnly) checkpoint(row, turn, 'input', turn.before);
        rows.push(row);
      }
      floor++;
    }
    if (floor >= from && floor <= to) {
      const row = { messageId: turn.id, role: 'assistant', text: turn.text };
      if (!textOnly) checkpoint(row, turn, 'text', turn.after);
      // Private to this returned range; commands and player rows have no reply index.
      if (replyIndices) replyIndices[rows.length] = index;
      rows.push(row);
    }
    floor++;
  }
  if (pending && session.pendingInput && floor >= from && floor <= to)
    rows.push({ messageId: 'user-' + session.pendingInput.turnId, role: 'user', text: session.pendingInput.text, ...(!textOnly && { state: session.state }) });
  return rows;
}

function checkpoint(row, turn, field, point) {
  row.state = point?.state;
  const revisions = turn.revisions?.filter(change => change.field === field);
  if (revisions?.length) row.revisions = revisions;
}

import { isDeepStrictEqual } from 'node:util';
import { clone, failure, object, jsonData } from './protocol.mjs';
import { validateState, packForSession } from './pack.mjs';
import { savedMessages } from './message-history.mjs';
import { prepareAuthorStateInitialization } from './author-state.mjs';

/** Helper variables.ts and ST saveChat semantics, adapted to the existing AT writer. */
export function applyHelperSave(pack, session, operation) {
  jsonData(operation);
  if (!object(operation)) throw failure('ORIGINAL_HELPER_WRITE', 'Helper 写入需要操作对象');
  session.helperData ??= { messages: {}, scripts: {}, character: clone(pack.originalHelper?.character ?? {}) };
  const data = session.helperData;
  const batch = operation.kind === 'messages' && operation.messages?.length > 1 ? savedMessages(session, { textOnly: true }) : null;
  const target = index => {
    const row = Number.isSafeInteger(index) && index >= 0 && (batch ? batch[index] : savedMessages(session, { from: index, to: index, textOnly: true })[0]);
    if (!row) throw failure('ORIGINAL_UI_MESSAGE_SCOPE', '写入楼层不存在');
    return row;
  };
  const syncPlayerCheckpoint = (previous, state) => {
    if (previous) previous.after.state = clone(state);
    else session.helperOpeningState = clone(state);
  };
  const replaceMessageData = (index, variables) => {
    if (!object(variables)) throw failure('ORIGINAL_HELPER_WRITE', '楼层变量需要 JSON 对象');
    const row = target(index), state = variables.stat_data;
    if (state !== undefined) {
      prepareAuthorStateInitialization(pack, session, state);
      validateState(packForSession(pack, session).stateSchema, state);
      if (row.messageId === 'opening') {
        session.helperOpeningState = clone(state);
        if (session.turns.length) session.turns[0].before.state = clone(state);
        else session.state = clone(state);
      } else {
        const turn = session.turns.find(turn => turn.id === row.messageId || 'user-' + turn.id === row.messageId);
        if (turn) {
          const user = row.role === 'user';
          (user ? turn.before : turn.after).state = clone(state);
          if (user) {
            syncPlayerCheckpoint(session.turns[session.turns.indexOf(turn) - 1], state);
          } else {
            const next = session.turns[session.turns.indexOf(turn) + 1];
            if (next) next.before.state = clone(state);
            else session.state = clone(state);
          }
          if (!turn.settled && !isDeepStrictEqual(turn.before.state, turn.after.state)) {
            turn.after.state = clone(state); session.state = clone(state);
          }
        } else {
          const command = session.commandMessages?.find(entry => entry.messageId === row.messageId);
          if (command) command.state = clone(state);
          else if (session.pendingInput && row.messageId === 'user-' + session.pendingInput.turnId) {
            syncPlayerCheckpoint(session.turns.at(-1), state);
            session.state = clone(state);
          } else throw failure('ORIGINAL_UI_MESSAGE_SCOPE', '写入楼层不存在');
        }
      }
    }
    data.messages[row.messageId] = clone(variables);
  };
  if (operation.kind === 'variables') {
    if (!object(operation.variables)) throw failure('ORIGINAL_HELPER_WRITE', '变量需要 JSON 对象');
    if (operation.type === 'message') replaceMessageData(operation.message_id, operation.variables);
    else if (operation.type === 'chat') session.chatVariables = clone(operation.variables);
    else if (operation.type === 'character') data.character = clone(operation.variables);
    else if (operation.type === 'script') data.scripts[operation.script_id] = clone(operation.variables);
    else throw failure('ORIGINAL_HELPER_WRITE', `写入域未实现：${operation.type}`);
  } else if (operation.kind === 'messages') {
    if (!Array.isArray(operation.messages)) throw failure('ORIGINAL_HELPER_WRITE', '消息更新需要数组');
    for (const patch of operation.messages) {
      const row = target(patch.message_id);
      if (patch.data !== undefined || patch.swipes_data !== undefined) replaceMessageData(patch.message_id, patch.data ?? patch.swipes_data[0]);
      if (patch.message !== undefined) {
        if (typeof patch.message !== 'string') throw failure('ORIGINAL_HELPER_WRITE', '消息正文需要字符串');
        if (row.messageId === 'opening') session.opening = patch.message;
        else {
          const turn = session.turns.find(turn => turn.id === row.messageId || 'user-' + turn.id === row.messageId);
          if (turn) turn[row.role === 'user' ? 'input' : 'text'] = patch.message;
          else {
            const command = session.commandMessages?.find(entry => entry.messageId === row.messageId);
            if (command) command.text = patch.message;
            else if (session.pendingInput) session.pendingInput.text = patch.message;
          }
        }
      }
      for (const key of Object.keys(patch)) if (!['message_id', 'message', 'data', 'swipes_data'].includes(key))
        throw failure('ORIGINAL_HELPER_WRITE', `消息写入成员未实现：${key}`);
    }
  } else throw failure('ORIGINAL_HELPER_WRITE', `写入操作未实现：${operation.kind}`);
}

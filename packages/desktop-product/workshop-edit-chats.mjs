import { dependency, fields, hostError, object, required } from './batch1-02-host-support.mjs';

const schema = 'workshop-edit-chats@1';
const invalid = () => hostError('AGENT_CHAT_STORAGE', '无法核对改卡对话记录，请保留原件。');
const stale = () => hostError('AGENT_CHAT_STALE', '改卡对话已变化，请重新读取。');
const phases = new Set(['unknown', 'completed', 'failed', 'cancelled']);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

// One turn is reserved before dispatch and settled at most once. No second counter
// can disagree with the last receipt, even when the process exits between writes.
const revisionOf = chat => chat.turns.length * 2 - Number(chat.turns.at(-1).phase === 'unknown');

function checkLedger(value, identity) {
  if (value === undefined) value = { schema, ...identity, chats: [] };
  if (!object(value) || value.schema !== schema || value.workspaceId !== identity.workspaceId ||
      value.runtimeId !== identity.runtimeId || value.workId !== identity.workId || !Array.isArray(value.chats)) throw invalid();
  const ids = new Set(), requests = new Set(), rounds = new Set();
  for (const chat of value.chats) {
    if (!object(chat) || !nonempty(chat.chatId) || ids.has(chat.chatId) || !Array.isArray(chat.turns) || !chat.turns.length ||
        typeof chat.updatedAt !== 'string' || !Number.isFinite(Date.parse(chat.updatedAt))) throw invalid();
    ids.add(chat.chatId);
    for (const [index, turn] of chat.turns.entries()) {
      if (!object(turn) || !nonempty(turn.requestId) || requests.has(turn.requestId) || !nonempty(turn.input) ||
          !phases.has(turn.phase) || (turn.phase === 'unknown' && index !== chat.turns.length - 1) ||
          (turn.phase === 'completed' ? typeof turn.text !== 'string' : turn.text !== undefined)) throw invalid();
      requests.add(turn.requestId);
      if (turn.editRound !== undefined) {
        if (!nonempty(turn.editRound) || rounds.has(turn.editRound)) throw invalid();
        rounds.add(turn.editRound);
      }
    }
  }
  return { value, requests, rounds };
}

// JSON.parse errors can include a fragment of the author's private text.
async function withStorage(action) {
  try { return await action(); }
  catch (error) {
    if (error instanceof SyntaxError) throw invalid();
    throw error;
  }
}

function messagesOf(chat) {
  const messages = [];
  for (const { requestId, phase, input, text } of chat.turns) {
    if (phase !== 'completed') continue;
    messages.push({ requestId, role: 'user', text: input }, { requestId, role: 'assistant', text });
  }
  return messages;
}

function project(chat) {
  const { requestId, phase, input } = chat.turns.at(-1);
  return { chatId: chat.chatId, revision: revisionOf(chat), messages: messagesOf(chat), last: { requestId, phase, input } };
}

export function createWorkshopEditChats({ workspaceId, storageFor }) {
  required(workspaceId, 'workspaceId');
  dependency(storageFor, 'storageFor');

  async function ledger(scope) {
    fields(scope, ['kind', 'runtimeId', 'workId']);
    if (scope.kind !== 'workshop') throw hostError('HOST_02_INPUT', '仅支持已有作品的工坊对话。');
    const identity = { workspaceId, runtimeId: required(scope.runtimeId, 'runtimeId'), workId: required(scope.workId, 'workId') };
    const file = await storageFor(scope);
    const check = value => checkLedger(value, identity);
    return {
      async read() { return check(await withStorage(() => file.read())).value; },
      change(edit) { return withStorage(() => file.change(value => edit(check(value)))); },
    };
  }

  return Object.freeze({
    // The interaction store owns the inbox format. Share the turn ledger's
    // serialized change so a late answer cannot replace a newer turn.
    interactionFile(scope, chatId) {
      required(chatId, 'chatId');
      const target = { ...scope };
      const selected = value => {
        const chat = value.chats.find(row => row.chatId === chatId);
        if (!chat) throw stale();
        return chat;
      };
      return Object.freeze({
        async read() {
          const file = await ledger(target);
          return selected(await file.read()).inbox;
        },
        async change(syncEdit) {
          const file = await ledger(target);
          return file.change(({ value }) => {
            const chat = selected(value);
            const update = syncEdit(chat.inbox);
            if (!object(update) || !Object.hasOwn(update, 'value')) throw invalid();
            chat.inbox = update.value;
            return { value, result: update.result };
          });
        },
      });
    },

    async read(scope, chatId) {
      if (chatId !== undefined) required(chatId, 'chatId');
      const file = await ledger(scope);
      const { chats } = await file.read();
      const selected = chatId === undefined ? chats[0] : chats.find(chat => chat.chatId === chatId);
      if (!selected && chatId !== undefined) throw stale();
      return { activeChatId: chats[0]?.chatId ?? null,
        chats: chats.map(chat => ({ chatId: chat.chatId, revision: revisionOf(chat), updatedAt: chat.updatedAt,
          title: chat.turns[0].input.trim().split('\n', 1)[0].trim() })),
        chat: selected ? project(selected) : null };
    },

    // Only the host binds a round. Never infer one from a request ID or expose
    // it in the dialogue, including when replaying turns written by older hosts.
    async hasEditRound(scope, chatId, pending) {
      required(chatId, 'chatId');
      const file = await ledger(scope);
      const chat = (await file.read()).chats.find(row => row.chatId === chatId);
      if (!chat) throw stale();
      return chat.turns.some(turn => turn.editRound !== undefined && pending.has(turn.editRound));
    },

    // A saved group is not proof that its author turn finished. Historical
    // queries also need the original receipts when a later turn is unresolved.
    async candidateOrigins(scope, chatId, batchIds) {
      required(chatId, 'chatId');
      const file = await ledger(scope);
      const chat = (await file.read()).chats.find(row => row.chatId === chatId);
      if (!chat || !batchIds.length) throw stale();
      const completed = new Map(chat.turns.filter(turn => turn.editRound && turn.phase === 'completed')
        .map(turn => [turn.editRound, turn.requestId]));
      const origins = [...new Set(batchIds)].map(batchId => {
        if (!completed.has(batchId)) throw stale();
        return { batchId, requestId: completed.get(batchId) };
      });
      return { revision: revisionOf(chat), unresolved: chat.turns.at(-1).phase === 'unknown', origins };
    },

    // A trial can outlive its caller. Only the currently reserved author turn
    // may start a trial or read a report from another turn of this same chat.
    async checkTrialTurn(scope, chatId, { workspaceId: owner, editRound, reportRound }) {
      if (owner !== workspaceId || !nonempty(editRound) || !nonempty(reportRound)) throw stale();
      const file = await ledger(scope);
      const chat = (await file.read()).chats.find(row => row.chatId === chatId);
      const current = chat?.turns.at(-1);
      if (current?.phase !== 'unknown' || current.editRound !== editRound ||
          !chat.turns.some(turn => turn.editRound === reportRound)) throw stale();
    },

    async begin(scope, options) {
      fields(options, ['chatId', 'expectedRevision', 'requestId', 'input', 'editRound']);
      const { chatId, expectedRevision, requestId, input, editRound } = options;
      required(chatId, 'chatId'); required(requestId, 'requestId'); required(input, 'input');
      const file = await ledger(scope);
      return file.change(({ value, requests, rounds }) => {
        const { chats } = value;
        if (requests.has(requestId))
          throw hostError('AGENT_REQUEST_DUPLICATE', '该请求已接纳，不自动重投');
        const prior = chats.find(chat => chat.chatId === chatId);
        if (prior?.turns.at(-1).phase === 'unknown')
          throw hostError('AGENT_CHAT_UNRESOLVED', '上轮结果未核实，请先按原请求号核对。');
        if (expectedRevision !== (prior ? revisionOf(prior) : 0)) throw stale();
        if (editRound !== undefined && (!nonempty(editRound) || rounds.has(editRound))) throw invalid();
        const turns = [...(prior?.turns ?? []), { requestId, input, phase: 'unknown', ...(editRound && { editRound }) }];
        const current = { chatId, turns, updatedAt: new Date().toISOString(),
          ...(prior?.inbox !== undefined && { inbox: prior.inbox }) };
        return { value: { ...value, chats: [current, ...chats.filter(chat => chat !== prior)] },
          result: prior ? messagesOf(prior) : [] };
      });
    },

    async finish(scope, options) {
      fields(options, ['chatId', 'requestId', 'phase', 'text']);
      const { chatId, requestId, phase, text } = options;
      required(chatId, 'chatId'); required(requestId, 'requestId');
      if (!phases.has(phase) || (phase === 'completed' && typeof text !== 'string'))
        throw hostError('AGENT_RESPONSE_INVALID', '无法核实本轮结果，请保留原请求号。');
      const file = await ledger(scope);
      return file.change(({ value }) => {
        const chat = value.chats.find(row => row.chatId === chatId);
        const last = chat?.turns.at(-1);
        if (last?.requestId !== requestId || last.phase !== 'unknown') throw stale();
        if (phase === 'unknown') return { value, result: project(chat) };
        const turn = { requestId, input: last.input, ...(last.editRound && { editRound: last.editRound }),
          phase, ...(phase === 'completed' && { text }) };
        const settled = { ...chat, updatedAt: new Date().toISOString(), turns: [...chat.turns.slice(0, -1), turn] };
        // A late receipt must not select an older conversation over a newer send.
        return { value: { ...value, chats: value.chats.map(row => row === chat ? settled : row) }, result: project(settled) };
      });
    },
  });
}

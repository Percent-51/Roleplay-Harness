// Conversations own no card storage. Draft operations belong to the mounted editor.
export const AGENT_RUNTIME_IDS = Object.freeze(['rph', 'sillytavern', 'dsh-tavern']);
export const AGENT_PERMISSION_MODES = Object.freeze(['ask_all', 'tiered', 'auto_draft']);
const fail = (code, message) => Object.assign(new Error(message), { code });
const copy = value => structuredClone(value);
const collectionRows = value => Array.isArray(value) ? value : Array.isArray(value?.entries) ? value.entries : null;
function replacesBulkCollection(old, next) {
  const before = collectionRows(old), after = collectionRows(next);
  if (!before || !before.length) return false;
  if (!after || !after.length) return true;
  const changed = before.filter((row, index) => JSON.stringify(row) !== JSON.stringify(after[index])).length;
  return changed >= 2 && changed >= Math.ceil(before.length / 2);
}
export function agentReferenceCard(work, runtimeIds = AGENT_RUNTIME_IDS) {
  if (!work || !runtimeIds.includes(work.runtimeId) || typeof work.workId !== 'string' || !work.workId) throw fail('AGENT_REFERENCE_INVALID', '请选择真实作品作为参考');
  return Object.freeze({ runtimeId: work.runtimeId, workId: work.workId, title: String(work.title ?? ''), summary: String(work.description ?? '').slice(0, 6000) });
}
export function agentDraftDecision(mode, proposal, before = {}) {
  if (!AGENT_PERMISSION_MODES.includes(mode)) throw fail('AGENT_PERMISSION_INVALID', '改卡许可无效');
  if (proposal?.target === 'original' || proposal?.overwriteOriginal === true) throw fail('AGENT_ORIGINAL_WRITE_FORBIDDEN', 'Agent 不可直接覆写原卡，请在工坊核对并明确保存');
  if (typeof proposal?.summary !== 'string' || !proposal.summary.trim() || !Array.isArray(proposal.changes) || !proposal.changes.length) throw fail('AGENT_PROPOSAL_INVALID', '提案须说明改动并提供字段差额');
  const seen = new Set();
  const impacts = proposal.changes.map(change => {
    if (!change || typeof change.id !== 'string' || seen.has(change.id) || !(change.delete === true || Object.hasOwn(change, 'value'))) throw fail('AGENT_PROPOSAL_INVALID', '字段差额无效或重复');
    seen.add(change.id);
    const old = before[change.id];
    return change.delete === true || ['worldbook', 'regex'].includes(change.id) && replacesBulkCollection(old, change.value)
      || typeof old === 'string' && old.length >= 200 && typeof change.value === 'string' && change.value.length < old.length / 2;
  });
  const highImpact = impacts.some(Boolean);
  return Object.freeze({ highImpact, confirm: mode === 'ask_all' || mode === 'tiered' && highImpact });
}

export function createConversationAgent({ kind = 'workshop', runtimeId = null, workId = null, transport, getDraftPort, getModelSelection, permission = 'ask_all', runtimeIds = AGENT_RUNTIME_IDS }) {
  if (kind !== 'general' && !runtimeIds.includes(runtimeId)) throw fail('AGENT_RUNTIME_UNSUPPORTED', '本阶段仅支持三套成熟工坊');
  let state = { phase: 'idle', messages: [], input: '', permission, references: [], proposals: [], error: null, sessionId: null };
  let activeTask = null, closeTask = null, activeAbort = null, closing = false, requestSequence = 0;
  const listeners = new Set();
  const emit = patch => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };
  const message = (role, text) => emit({ messages: [...state.messages, { role, text }] });
  const ready = () => ['open', 'run', 'close'].every(key => typeof transport?.[key] === 'function');
  const requirePort = port => {
    if (kind === 'general' || !port || getDraftPort?.() !== port || port.isCurrent?.() === false) throw fail('AGENT_DRAFT_UNAVAILABLE', '当前作品草稿尚未连接或已切换，请先打开同工坊草稿');
    return port;
  };
  const syncRemoteDraft = async (draft, summary = '服务端已确认的草稿') => {
    if (!draft) return;
    const port = requirePort(getDraftPort?.()), before = await port.readCard();
    const changes = [...new Set([...Object.keys(before.fields), ...Object.keys(draft.fields)])].filter(id => JSON.stringify(before.fields[id]) !== JSON.stringify(draft.fields[id]))
      .map(id => Object.hasOwn(draft.fields, id) ? { id, value: draft.fields[id] } : { id, delete: true });
    if (changes.length) await port.applyChanges({ summary, changes });
  };
  const apply = async row => {
    const port = requirePort(row.port);
    const current = await port.readCard();
    requirePort(port);
    if (row.proposal.changes.some(change => JSON.stringify(current.fields[change.id]) !== JSON.stringify(row.before[change.id])))
      throw fail('AGENT_DRAFT_CHANGED', '待确认期间字段已变化，请保留当前输入并重新提出提案');
    const result = await port[row.tool === 'create_card_draft' ? 'createDraft' : 'applyChanges'](copy(row.proposal));
    if (result?.ok === false) throw result.error;
    message('tool', `已写入工作草稿：${row.proposal.summary}（原卡未保存）`);
    return { status: 'draft_applied', result };
  };
  const propose = async (tool, proposal) => {
    if (closing) throw fail('AGENT_CLOSING', '会话正在关闭，不再接纳新草稿操作');
    const port = requirePort(getDraftPort?.());
    if (typeof port[tool === 'create_card_draft' ? 'createDraft' : 'applyChanges'] !== 'function') throw fail('AGENT_DRAFT_UNAVAILABLE', '当前工坊未连接此草稿工具');
    const before = await port.readCard();
    requirePort(port);
    port.validateChanges?.(proposal);
    const decision = agentDraftDecision(state.permission, proposal, before.fields);
    const row = { id: `proposal-${++requestSequence}`, tool, proposal: copy(proposal), before: copy(before.fields), port };
    if (!decision.confirm) return apply(row);
    emit({ proposals: [...state.proposals, row] });
    message('tool', `待确认${decision.highImpact ? ' · 高影响' : ''}：${proposal.summary}`);
    return { status: 'awaiting_confirmation', proposalId: row.id };
  };
  const agent = {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => state,
    ready,
    setInput(input) { if (!closing) emit({ input }); },
    async setPermission(value) {
      if (!AGENT_PERMISSION_MODES.includes(value)) throw fail('AGENT_PERMISSION_INVALID', '许可无效');
      if (closing || activeTask) return;
      if (transport?.serverManagedDrafts && state.sessionId) {
        emit({ phase: 'applying', error: null });
        try { await transport.setPermission({ sessionId: state.sessionId, permission: value }); emit({ permission: value }); }
        catch (error) { emit({ error }); } finally { emit({ phase: closing ? 'closing' : 'idle' }); }
      } else emit({ permission: value });
    },
    addReference(work) { if (closing) return; const ref = agentReferenceCard(work, runtimeIds); emit({ references: [...state.references.filter(row => row.runtimeId !== ref.runtimeId || row.workId !== ref.workId), ref] }); },
    removeReference(runtimeId, workId) { if (!closing) emit({ references: state.references.filter(row => row.runtimeId !== runtimeId || row.workId !== workId) }); },
    async reject(id) {
      if (activeTask || closing) return false;
      const row = state.proposals.find(value => value.id === id); if (!row) return false;
      if (!row.remote) { emit({ proposals: state.proposals.filter(value => value !== row) }); return true; }
      emit({ phase: 'applying', error: null });
      activeTask = transport.reject({ sessionId: state.sessionId, proposalId: id });
      try { await activeTask; emit({ proposals: state.proposals.filter(value => value !== row) }); return true; }
      catch (error) { emit({ error }); return false; }
      finally { activeTask = null; emit({ phase: closing ? 'closing' : 'idle' }); }
    },
    async accept(id) {
      if (activeTask || closing) return false;
      const row = state.proposals.find(value => value.id === id); if (!row) return false;
      emit({ phase: 'applying', error: null });
      activeTask = row.remote ? (async () => { const result = await transport.approve({ sessionId: state.sessionId, proposalId: row.id });
        await syncRemoteDraft(result.draft, row.proposal.summary); message('tool', `已写入工作草稿：${row.proposal.summary}（原卡未保存）`); })() : apply(row);
      try { await activeTask; emit({ proposals: state.proposals.filter(value => value !== row) }); return true; }
      catch (error) { emit({ error }); return false; }
      finally { activeTask = null; emit({ phase: closing ? 'closing' : 'idle' }); }
    },
    async send() {
      if (activeTask || closing || !state.input.trim()) return false;
      if (state.error?.unknown === true) return false;
      if (!ready()) { emit({ error: fail('AGENT_TRANSPORT_MISSING', '对话 Agent 后端待连接；不会向游戏发送消息') }); return false; }
      const text = state.input, abort = new AbortController(), requestId = globalThis.crypto.randomUUID();
      activeAbort = abort;
      emit({ phase: 'running', error: null });
      message('user', text);
      activeTask = (async () => {
        const modelSelection = await getModelSelection?.({ kind, runtimeId, workId, requestId, signal: abort.signal });
        if (closing) return;
        if (!state.sessionId) {
          const opened = await transport.open({ kind, runtimeId, workId });
          if (typeof opened?.sessionId !== 'string' || !opened.sessionId) throw fail('AGENT_SESSION_INVALID', '对话服务未返回有效会话');
          emit({ sessionId: opened.sessionId });
          if (transport?.serverManagedDrafts) await transport.setPermission({ sessionId: opened.sessionId, permission: state.permission });
        }
        if (closing) return;
        const toolTails = []; let acceptingTools = true;
        const track = task => {
          if (!acceptingTools) return Promise.reject(fail('AGENT_REQUEST_FINISHED', '本轮工具调用已结束'));
          const tail = Promise.resolve().then(task); toolTails.push(tail); tail.catch(() => {}); return tail;
        };
        const tools = Object.freeze({
          read_card: () => track(async () => { if (closing) throw fail('AGENT_CLOSING', '会话正在关闭'); const port = requirePort(getDraftPort?.()); return copy(await port.readCard()); }),
          propose_card: proposal => track(() => propose('propose_card', proposal)),
          create_card_draft: proposal => track(() => propose('create_card_draft', proposal)),
        });
        let reply, runError;
        try { reply = await transport.run({ sessionId: state.sessionId, requestId, messages: copy(state.messages), references: copy(state.references), signal: abort.signal, tools,
          ...(modelSelection === undefined ? {} : { modelSelection }) }); }
        catch (error) { runError = { error }; }
        acceptingTools = false;
        const settled = await Promise.allSettled(toolTails);
        if (runError) throw runError.error;
        const toolError = settled.find(row => row.status === 'rejected');
        if (toolError) throw toolError.reason;
        if (typeof reply?.text !== 'string') throw fail('AGENT_RESPONSE_INVALID', '对话服务未返回正文；原输入保留');
        if (transport?.serverManagedDrafts && kind === 'workshop') {
          const port = getDraftPort?.(), before = port ? await port.readCard() : { fields: {} };
          const pending = reply.proposals ?? (await transport.pendingProposals({ sessionId: state.sessionId })).proposals;
          emit({ proposals: pending.map(row => ({ id: row.proposalId, remote: true, proposal: { summary: row.summary, changes: row.changes }, before: before.fields })) });
          await syncRemoteDraft(await transport.readDraft({ sessionId: state.sessionId }));
        }
        message('assistant', reply.text);
        if (state.input === text) emit({ input: '' });
      })();
      try { await activeTask; return true; }
      catch (error) { emit({ error }); return false; }
      finally { activeTask = null; activeAbort = null; emit({ phase: closing ? 'closing' : 'idle' }); }
    },
    async close() {
      if (state.phase === 'closed') return true;
      if (closeTask) return closeTask;
      closing = true; emit({ phase: 'closing', error: null });
      activeAbort?.abort();
      closeTask = (async () => {
        try { if (activeTask) await activeTask; if (state.sessionId) await transport.close({ sessionId: state.sessionId }); emit({ phase: 'closed' }); return true; }
        catch (error) { emit({ error }); return false; }
      })();
      try { return await closeTask; } finally { closeTask = null; }
    },
  };
  return Object.freeze(agent);
}

/** Shell retains conversations across navigation; editors remain the only draft owners. */
export function createConversationAgentStore({ transport, readDefaultPermission = () => 'ask_all', getModelSelection, runtimeIds = AGENT_RUNTIME_IDS } = {}) {
  const sessions = new Map(), ports = new Map();
  const key = (runtimeId, workId) => JSON.stringify([runtimeId, workId ?? null]);
  return Object.freeze({
    bindDraft(runtimeId, workId, port) { const id = key(runtimeId, workId); if (port) ports.set(id, port); else ports.delete(id); },
    draftPort(runtimeId, workId) { return ports.get(key(runtimeId, workId)); },
    get(kind, runtimeId = null, workId = null) {
      const id = JSON.stringify([kind, runtimeId, workId]);
      if (!sessions.has(id) || sessions.get(id).getSnapshot().phase === 'closed') sessions.set(id, createConversationAgent({ kind, runtimeId, workId, transport,
        permission: readDefaultPermission(), runtimeIds, getModelSelection, getDraftPort: () => ports.get(key(runtimeId, workId)) }));
      return sessions.get(id);
    },
    async close() { const agents = [...sessions.values()], results = await Promise.allSettled(agents.map(agent => agent.close())); const index = results.findIndex(row => row.status === 'rejected' || row.value === false); if (index >= 0) throw results[index].reason ?? agents[index].getSnapshot().error; },
  });
}

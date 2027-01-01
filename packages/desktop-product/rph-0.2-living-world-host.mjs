import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isDeepStrictEqual } from 'node:util';
import { validateWork } from '../cooperative-rp-runtime/work.mjs';
import { checkLivingParent, readLivingInstance } from '../archive-transfer/living-restores.mjs';
import { projectCooperativeMemoryV2Entries } from '../cooperative-rp-runtime/memory-v2-bridge.mjs';
import { workRecallLexicon } from '../memory-service/v2/work-recall.mjs';
import { selectSavedAnchor } from '../cooperative-rp-runtime/saved-operations.mjs';
import { leaf } from './rph-0.2-real-host-files.mjs';
import { createFileModelDefault } from './rph-0.2-real-host-files.mjs';
import { hostError } from './batch1-02-host-support.mjs';
import { createPortableGameSession, exportPortableBackup } from '../compatibility/charx-and-portable-backup.mjs';
import { validateMessageQuote } from '../compatibility/message-quote.mjs';

// The host admission owns one route for every backend call in this turn.
const turnModelSelection = new AsyncLocalStorage();
const LW_INSIGHT_ROLES = { host: 'host', adjudicate: 'arbiter', narrate: 'narrator', chronicler: 'chronicler', arbiter: 'arbiter', narrator: 'narrator' };
const lwInsightRole = role => LW_INSIGHT_ROLES[role] ?? 'assist';
const validTemperature = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 5 ? value : undefined;

/** Same selected model/transport as Agent; the original runtime owns all turn semantics. */
export function createLivingWorldModelBackend02({ dataRoot, model }) {
  const main = createFileModelDefault({ file: join(dataRoot, 'rph-0.2', 'main-model.json'), assertAccess: () => true,
    assertModelSelection: model.assertModelSelection });
  return Object.freeze({ id: 'desktop02-living-model', async invoke(packet) {
    const turnCtx = turnModelSelection.getStore();
    const selection = (turnCtx?.modelSelection ?? (turnCtx?.provider ? turnCtx : null)) ?? await main.readMain();
    if (!selection || !await model.assertModelSelection(selection)) throw hostError('MODEL_NOT_CONFIGURED', '请保存活世界可用的主模型');
    if (typeof packet.definition !== 'string' || !Array.isArray(packet.messages) || !packet.messages.length)
      throw hostError('TEXT_MESSAGES_REQUIRED', '须有岗位定义和显式文本消息');
    for (const row of packet.messages) if (!row || !['system', 'user', 'assistant'].includes(row.role)
      || typeof row.content !== 'string' || Object.keys(row).some(key => !['role', 'content'].includes(key)))
      throw hostError('UNSUPPORTED_COOPERATIVE_MESSAGE', '活世界只接受完整纯文本消息');
    const effectiveTemp = validTemperature(packet.temperature ?? turnCtx?.temperature);
    const result = await model.transport.run({ modelSelection: selection, signal: packet.signal,
      contextInsight: { scene: 'lw', role: lwInsightRole(packet.agentId ?? packet.role) },
      ...(effectiveTemp === undefined ? {} : { temperature: effectiveTemp }),
      messages: [{ role: 'system', content: packet.definition }, ...packet.messages], tools: packet.tools ?? {} });
    return { text: result.text, ...(packet.observeTokenUsage && result.receipt?.usage ? { usage: result.receipt.usage } : {}) };
  } });
}

/** Original native prefix/save owners only: no extra session writer or request ledger. */
export function createLivingWorldHost02({ sources, dataRoot, restoredSessions = new Map() }) {
  const branches = new Map(), attaching = new Map(), controls = new Map(), saving = new Set(), active = new Map(), recoveries = new Map(), issued = new Map(), generating = new Map(), operations = new Map(), cancelled = new Set();
  const key = (workId, sessionId) => workId + ':' + sessionId;
  const directory = workId => join(dataRoot, 'native', 'cooperative', leaf(workId));
  const base = input => { const row = sources.get(input.workId); if (!row) throw hostError('PLAY_WORK_INVALID', '活世界作品未登记'); return row; };
  const scopeFor = (source, dto) => ({ ...source.scope, sessionId: dto.instanceId, branchId: dto.branchId });
  async function attach(source, dto) {
    const id = key(source.work.id, dto.instanceId); if (branches.has(id)) return branches.get(id);
    if (attaching.has(id)) return attaching.get(id);
    const task = (async () => {
      const scope = scopeFor(source, dto), knowledge = { service: source.memory.knowledge.service, scope,
        projectCommitted: state => projectCooperativeMemoryV2Entries({ work: source.work, state, scope, relationshipResponses: true }) };
      const runtime = await source.runtime.openFork(dto, { branchKnowledge: knowledge });
      const row = { ...source, runtime, scope }; branches.set(id, row); return row;
    })(); attaching.set(id, task);
    try { return await task; } finally { attaching.delete(id); }
  }
  const invalidBranch = () => hostError('PLAY_SESSION_INVALID', '会话缺少唯一且匹配的原分支来源');
  const rootOf = row => row.nativeRoot ?? directory(row.work.id);
  const instanceFile = (root, id) => join(root, 'instances', leaf(id), 'state', 'instance.sqlite');
  async function locateInstances(source) {
    const roots = new Map([[rootOf(source), source]]), locations = new Map();
    for (const row of restoredSessions.values()) if (row.work.id === source.work.id) {
      if (row.scope.workspaceId !== source.scope.workspaceId) throw invalidBranch();
      roots.set(rootOf(row), row);
    }
    for (const [root, owner] of roots) {
      for (const entry of await fs.readdir(join(root, 'instances'), { withFileTypes: true })) {
        if (!entry.isDirectory() || locations.has(entry.name)) throw invalidBranch();
        locations.set(entry.name, owner);
      }
    }
    return locations;
  }
  async function rowFor(input, locations, visiting = new Set()) {
    const source = base(input), sessionId = input.sessionId || source.runtime.instanceId;
    const id = key(input.workId, sessionId);
    const known = restoredSessions.get(id) ?? (sessionId === source.runtime.instanceId ? source : branches.get(id));
    if (known) {
      if (known.scope.workspaceId !== source.scope.workspaceId || locations && locations.get(sessionId)?.nativeRoot !== known.nativeRoot)
        throw invalidBranch();
      return known;
    }
    locations ??= await locateInstances(source);
    const owner = locations.get(sessionId);
    if (!owner || visiting.has(sessionId)) throw invalidBranch();
    visiting.add(sessionId);
    const root = rootOf(owner);
    const child = readLivingInstance({ instance: instanceFile(root, sessionId),
      journal: join(root, 'instances', sessionId, 'state', 'request-state.sqlite') }, validateWork(owner.work), sessionId);
    const origin = child.origin;
    if (origin?.branchId !== 'main' || locations.get(origin.sourceInstanceId) !== owner) throw invalidBranch();
    const parent = await rowFor({ ...input, sessionId: origin.sourceInstanceId }, locations, visiting);
    checkLivingParent(child, instanceFile(root, origin.sourceInstanceId), parent.scope);
    const dto = parent.runtime.readFork({ requestId: origin.requestId, targetInstanceId: sessionId });
    return attach(parent, dto);
  }
  function requestOutcome(row, requestId) {
    const saved = row.runtime.readRequests().requests.find(value => value.requestId === requestId);
    if (!saved) return { requestId, state: 'not-accepted' };
    if (['succeeded', 'failed', 'cancelled'].includes(saved.status)) return { requestId, state: 'terminal',
      outcome: saved.status === 'succeeded' ? 'completed' : saved.status,
      ...(saved.error ? { error: { code: saved.error.code, message: saved.error.message, retryable: saved.error.retryable } } : {}) };
    return { requestId, state: saved.status === 'running' ? 'accepted' : 'unknown', ...(saved.status === 'running' ? { runId: requestId } : {}) };
  }
  function snapshot(row, requestId) {
    const frame = row.runtime.readSavedMessages(), state = row.runtime.read(), id = key(row.work.id, row.runtime.instanceId), control = controls.get(id);
    return { runtimeId: 'cooperative-rp-runtime', workId: row.work.id, sessionId: row.runtime.instanceId, revision: String(frame.version), quoteReply: true,
      messages: frame.messages.map(message => ({ messageId: message.messageId, role: message.role === 'player' ? 'user' : 'assistant',
        text: message.role === 'opening' ? row.work.initial.playerOpening ?? row.work.initial.summary : message.role === 'player' ? message.input?.text ?? '' : message.text ?? '',
        ...(message.revisions?.length?{revisions:message.revisions.filter(revision=>message.role==='player'?revision.operation==='edit':revision.operation==='regenerate')}: {}) })),
      actions: Object.entries({ edit: '编辑玩家原话', 'save-edit': '保存消息', 'cancel-edit': '取消编辑', regenerate: '重新生成上一回复', retry: '重新生成上一回复', confirm: '确认重新生成', cancel: '取消操作' })
        .map(([kind, label]) => ({ actionId: 'message:' + kind, label })),
      messageMutation: { targets: frame.messages.filter(row => row.role !== 'opening' && !row.pending).map(row => ({ messageId: row.messageId,
        kinds: row.role === 'player' ? ['edit'] : row.messageId===frame.messages.at(-1)?.messageId?['regenerate', 'retry']:[] })), editor: control?.editor ?? null, confirmation: control?.confirmation ?? null, running: active.has(id) },
      generation: { state: active.has(id) || state.busy ? 'running' : 'idle', runId: active.get(id) ?? (state.busy ? 'active' : null) }, surface: null,
      memoryScope: row.scope, visualUi: row.runtime.readVisualUi({ scope: row.scope }),
      ...(frame.pendingInput ? { pendingAction: { text: frame.pendingInput.input.text } } : {}),
      ...(issued.has(id) ? { savedOperationBranch: issued.get(id) } : {}),
      ...(recoveries.has(id) ? { savedOperationRecovery: recoveries.get(id) } : {}),
      ...(requestId ? { requestOutcome: requestOutcome(row, requestId) } : {}) };
  }
  const scoped = (row, input) => { if (!isDeepStrictEqual(input.scope, row.scope)) throw hostError('PLAY_SCOPE_INVALID', '操作不属于原五维范围'); };
  const targetFor = (row, requestId) => { if (typeof requestId !== 'string' || !requestId.trim()) throw hostError('PLAY_REQUEST_INVALID', '分叉须指定原请求');
    // Durable target identity derivation, not an integrity check or a parallel request ledger.
    return 'living-' + createHash('sha256').update(JSON.stringify([row.runtime.instanceId, requestId])).digest('hex').slice(0, 32); };
  const checkedHead = (row, input) => { const version = row.runtime.readSavedMessages().version;
    if (String(version) !== String(input.revision)) throw hostError('SAVED_REVISION_CHANGED', '保存头已推进，请刷新后确认'); return version; };
  const api = {
    // Internal workshop read-refresh handoff, not an exposed play mutation.
    // Keep the preloaded source/old saves intact; exact new session IDs resolve
    // through the same host and retirement owner as restored sessions.
    registerFreshSession(row) {
      const source = base({ workId: row?.work?.id });
      if (row.scope?.workspaceId !== source.scope.workspaceId || row.scope.runtimeId !== 'cooperative-rp-runtime'
        || row.scope.workId !== row.work.id || row.scope.sessionId !== row.runtime?.instanceId || row.scope.branchId !== 'main'
        || row.runtime.inspect().state.work.id !== row.work.id || row.runtime.inspect().state.turns !== 0
        || !row.memory?.knowledge || typeof row.nativeRoot !== 'string' || typeof row.knowledgePath !== 'string')
        throw hostError('WORKSHOP_PLAY_BINDING', '工坊新局须绑定当前工作区作品、准确原生实例和统一记忆');
      const id = key(row.work.id, row.runtime.instanceId);
      if (row.runtime.instanceId === source.runtime.instanceId || restoredSessions.has(id) || branches.has(id))
        throw hostError('WORKSHOP_PLAY_BINDING', '工坊新局不能替换已有会话');
      restoredSessions.set(id, row);
    },
    async openArchive(input) { const row = await rowFor(input), state = row.runtime.inspect().state,
      recallLexicon = workRecallLexicon(row.work.id, row.work.memoryRecall);
      return { scope: row.scope, archive: row.memory.knowledge.service.openArchive({ scope: row.scope,
        ...(recallLexicon === undefined ? {} : { recallLexicon }),
        ...(row.work.crossLife === undefined ? {} : { crossLife: row.work.crossLife }),
        readContext: () => { const validSourceIds=row.runtime.readValidSourceIds?.();return { playerId: row.work.play.playerEntityId,
          cycle: row.runtime.inspect().state.lifecycle?.cycle ?? 1,...(validSourceIds===undefined?{}:{validSourceIds}) }; },
        assertAccess: () => { if (row.runtime.inspect().state.work.id !== row.work.id) throw hostError('PLAY_SCOPE_INVALID', '档案作品已改变'); } }),
        scene: { locationId: state.locationId, presentActorIds: Object.keys(state.actors), coreRuleIds: [] } }; },
    async listSessions(input) {
      const source = base(input), rows = [{ workId: input.workId, sessionId: source.runtime.instanceId, title: source.work.title }];
      for (const row of restoredSessions.values()) if (row.work.id === input.workId && row.runtime.instanceId !== source.runtime.instanceId)
        rows.push({workId: input.workId, sessionId: row.runtime.instanceId, title: row.work.title + '（恢复）'});
      const locations = await locateInstances(source);
      for (const [name, owner] of locations) if (name !== source.runtime.instanceId && !restoredSessions.has(key(input.workId, name))) {
        rows.push({ workId: input.workId, sessionId: name, title: owner.work.title + '（分支）' });
      }
      return Promise.all(rows.map(async item => {
        const row = await rowFor({ ...input, sessionId: item.sessionId }, locations), state = row.runtime.inspect().state;
        const requests = row.runtime.readRequests().requests;
        const lastCommit = requests.filter(request => request.status === 'succeeded' && Number.isFinite(request.updatedAt))
          .reduce((latest, request) => Math.max(latest, request.updatedAt), 0);
        const location = row.work.entities.find(entity => entity.id === state.locationId);
        return { ...item, turnCount: state.turns, messageCount: row.runtime.readSavedMessages().messages.length,
          ...(lastCommit ? { lastSavedAt: new Date(lastCommit).toISOString() } : {}),
          ...(state.locationId ? { progressLabel: `当前位置：${location?.title ?? location?.name ?? state.locationId}` } : {}) };
      }));
    },
    async snapshot(input) { return snapshot(await rowFor(input), input.requestId); },
    async send(input, options, signal) {
      const row = await rowFor(input), id = key(input.workId, row.runtime.instanceId); if (saving.has(id) || active.has(id)) throw hostError('TURN_BUSY', '本页正在保存或输出');
      const quote = input.quote === undefined ? undefined : validateMessageQuote(input.quote, snapshot(row).messages);
      signal?.throwIfAborted();
      const requestId = input.requestId ?? randomUUID(); active.set(id, requestId);
      const temperature = validTemperature(input.temperature);
      const turnCtx = input.modelSelection || temperature !== undefined
        ? { ...(input.modelSelection ? { modelSelection: { ...input.modelSelection } } : {}), ...(temperature !== undefined ? { temperature } : {}) }
        : undefined;
      try { await turnModelSelection.run(turnCtx,
        () => row.runtime.submit({ text: input.text }, { ...(options ?? input.options ?? {}), requestId, ...(quote === undefined ? {} : { quote }) })); }
      finally { active.delete(id); } return snapshot(row, requestId);
    },
    async cancel(input) { const row = await rowFor(input), id = key(input.workId, row.runtime.instanceId);
      if (input.runId && active.has(id) && input.runId !== active.get(id)) throw hostError('PLAY_REQUEST_INVALID', '取消不属于当前请求');
      if (active.has(id)) cancelled.add(id);
      (generating.get(id) ?? row).runtime.cancel(); return snapshot(row); },
    async closeSession(input) {
      const row = await rowFor(input), id = key(input.workId, row.runtime.instanceId); saving.add(id);
      try { if (operations.has(id)) await Promise.allSettled([operations.get(id)]);
        const result = await row.runtime.save({ knowledgePath: row.knowledgePath ?? join(directory(input.workId), 'memory-v2.sqlite') });
        return { runtimeId: 'cooperative-rp-runtime', workId: input.workId, sessionId: row.runtime.instanceId, status: 'closed', saved: true,
          revision: String(result.version), diagnostics: result.diagnostics, dependencies: result.dependencies };
      } finally { saving.delete(id); }
    },
    async exportSaved(input) {
      const source = await rowFor(input); scoped(source, input);
      const sessionIds = input.sessionIds ?? [source.runtime.instanceId];
      if (!Array.isArray(sessionIds) || !sessionIds.length || new Set(sessionIds).size !== sessionIds.length) throw hostError('PLAY_SESSION_INVALID', '请选择同作品原保存');
      const rows = await Promise.all(sessionIds.map(sessionId => rowFor({ ...input, sessionId })));
      const keys = rows.map(row => key(input.workId, row.runtime.instanceId));
      if (keys.some(id => saving.has(id))) throw hostError('TURN_BUSY', '选定页面正在保存');
      keys.forEach(id => saving.add(id));
      try {
        const sessions = [];
        for (const row of rows) {
          const id = key(input.workId, row.runtime.instanceId);
          if (operations.has(id)) await Promise.allSettled([operations.get(id)]);
          const save = await row.runtime.save({ knowledgePath: row.knowledgePath ?? join(directory(input.workId), 'memory-v2.sqlite') });
          const portableError = save.surface.knowledge?.portableError;
          if (portableError) throw hostError(portableError.code, portableError.message);
          if (save.dependencies.length) throw hostError('PLAY_EXPORT_DEPENDENCY', '完整保存缺少依赖：' + save.dependencies.join(', '));
          sessions.push({ scope: save.scope, save });
        }
        // Native prefix/parent and knowledge rows live in the original complete saves, not a guessed branch directory.
        const portable = exportPortableBackup({ scope: 'work', works: [{ id: input.workId, card: source.work,
          sessions: sessions.map(({ scope, save }) => createPortableGameSession({ scope, nativeSave: save })), branches: [], assets: [], preferences: {} }] });
        return { format: 'unified-play-archive@1', work: { runtimeId: 'cooperative-rp-runtime', workId: input.workId, work: source.work },
          sessions, assets: [], checkpointIncluded: true,
          download: { filename: input.workId + '-save.zip', mimeType: 'application/zip', encoding: 'base64', base64: portable.bytes.toString('base64'), manifest: portable.manifest } };
      } finally { keys.forEach(id => saving.delete(id)); }
    },
    async fork(input) {
      const row = await rowFor(input); scoped(row, input); const targetInstanceId = targetFor(row, input.requestId), id = key(input.workId, row.runtime.instanceId);
      let dto;
      try {
        dto = row.runtime.readFork({ requestId: input.requestId, targetInstanceId });
        const selected = selectSavedAnchor(row.runtime.readSavedMessages(), input.anchor);
        if (dto.sourceVersion !== (input.anchor ? selected.version : Number(input.revision))) throw hostError('REQUEST_ID_CONFLICT', '同一分叉请求不能改变原楼锚');
      } catch (error) {
        if (error.code !== 'SAVED_BRANCH_NOT_FOUND') throw error;
        checkedHead(row, input); saving.add(id);
        try { const saved = await row.runtime.save();
          if (String(saved.version) !== String(input.revision)) throw hostError('SAVED_REVISION_CHANGED', '本页保存尾已推进，请刷新确认');
          dto = await row.runtime.fork({ requestId: input.requestId, targetInstanceId, expectedVersion: saved.version, anchor: input.anchor, branchId: 'main' });
        } finally { saving.delete(id); }
      }
      await attach(row, dto);
      return { runtimeId: 'cooperative-rp-runtime', workId: input.workId, sourceSessionId: input.sessionId, sessionId: dto.instanceId,
        branchId: dto.branchId, requiresRestart: false, checkpointIncluded: true };
    },
    async action(input) {
      const row = await rowFor(input), id = key(input.workId, row.runtime.instanceId), frame = row.runtime.readSavedMessages(), control = controls.get(id), payload = input.payload ?? {};
      if (saving.has(id) || active.has(id)) throw hostError('TURN_BUSY', '本页正在保存或输出');
      const message = frame.messages.find(row => row.messageId === payload.messageId);
      if (input.actionId === 'message:edit') {
        if (message?.role !== 'player' || message.pending) throw hostError('PLAY_OPERATION_UNSUPPORTED', '请选择原玩家楼输入');
        controls.set(id, { version: frame.version, target: message, editor: { editId: randomUUID(), messageId: message.messageId, text: message.input.text }, confirmation: null });
      } else if (input.actionId === 'message:save-edit') {
        const prior=row.runtime.readMessageRevision(input.requestId);
        if(prior){if(prior.operation!=='edit'||prior.operationToken!==payload.editId||prior.input.text!==payload.text)
          throw hostError('REQUEST_ID_CONFLICT','同一编辑请求不能改变输入');return snapshot(row);}
        if (!control?.editor || control.editor.editId !== payload.editId || control.version !== frame.version) throw hostError('PLAY_ACTION_STALE', '编辑已不属于当前保存头');
        if (typeof payload.text !== 'string' || !payload.text.trim()) throw hostError('PLAY_INPUT_INVALID', '玩家原话不能为空');
        await row.runtime.editPlayerMessage({messageId:control.target.messageId,input:{...control.target.input,text:payload.text},
          requestId:input.requestId,expectedVersion:frame.version,operationToken:payload.editId});controls.delete(id);
      } else if (['message:regenerate', 'message:retry'].includes(input.actionId)) {
        if (message?.role !== 'assistant'||message.messageId!==frame.messages.at(-1)?.messageId) throw hostError('PLAY_OPERATION_UNSUPPORTED', '请选择上一条助手回复');
        controls.set(id, { version: frame.version, target: message, editor: null, confirmation: { confirmationId: randomUUID(), messageId: message.messageId,
          kind: input.actionId.slice(8), label: '从这一回合开始前重新结算并替换回复，旧回复留痕；不会重复扣除旧增量。' } });
      } else if (['message:cancel-edit', 'message:cancel'].includes(input.actionId)) {
        const token = control?.editor?.editId ?? control?.confirmation?.confirmationId;
        if (!token || (payload.editId ?? payload.confirmationId) !== token) throw hostError('PLAY_ACTION_STALE', '取消不属于当前操作');
        controls.delete(id);
      } else if (input.actionId === 'message:confirm') {
        const prior=row.runtime.readMessageRevision(input.requestId);
        if(prior){if(prior.operation!=='regenerate'||prior.operationToken!==payload.confirmationId)throw hostError('REQUEST_ID_CONFLICT','同一重生成请求不能改变确认');return snapshot(row);}
        if (!control?.confirmation || control.confirmation.confirmationId !== payload.confirmationId || control.version !== frame.version) throw hostError('PLAY_ACTION_STALE', '确认不属于当前保存头');
        active.set(id, input.requestId); cancelled.delete(id); let complete;
        const completion = new Promise(resolve => { complete = resolve; }); operations.set(id, completion);
        try {
          generating.set(id,row);
          if(cancelled.has(id))throw hostError('TURN_CANCELLED','本页重新生成已取消');
          await row.runtime.regenerateLatest({messageId:control.target.messageId,requestId:input.requestId,expectedVersion:frame.version,mode:input.options?.mode,operationToken:payload.confirmationId});
          controls.delete(id);active.delete(id);return snapshot(row);
        } finally { active.delete(id);generating.delete(id);cancelled.delete(id);operations.delete(id);complete(); }
      } else throw hostError('PLAY_OPERATION_UNSUPPORTED', '此动作尚未接入');
      return snapshot(row);
    },
    async closeBranches() { for (const id of active.keys()) cancelled.add(id); for (const row of branches.values()) row.runtime.cancel(); await Promise.allSettled([...operations.values()]);
      await Promise.allSettled([...attaching.values()]);
      await Promise.all([...branches.values()].map(row => row.runtime.close())); },
  };
  return Object.freeze(api);
}

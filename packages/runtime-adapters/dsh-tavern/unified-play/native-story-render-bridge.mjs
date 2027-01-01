import { randomUUID } from 'node:crypto';
import { runtimeError } from '../adapter.mjs';

/** Authenticated, per-document renderer acknowledgements; never invent browser saves. */
export function createRenderBridge({ timeoutMs = 45000 } = {}) {
  const entries = new Map();
  const closed = new Map();
  const retirementKey = input => JSON.stringify([input.surfaceId, input.documentId]);
  function current(ticket) {
    const entry = entries.get(ticket);
    if (!entry) throw runtimeError('DSHT_STALE_VIEW', '第三作品承载票据已失效');
    return entry;
  }
  function recoveryFor(entry, nativeState, isClosed) {
    if(isClosed)return {eligible:false,reason:'closed'};
    if(!nativeState || nativeState.running!==false || !Array.isArray(nativeState.queue) || !Array.isArray(nativeState.pendingInput))return {eligible:false,reason:'native-unknown'};
    if(nativeState.queue.length || nativeState.pendingInput.length)return {eligible:false,reason:'native-busy'};
    if(closingInitialization(entry) || entry.initializing || entry.command || entry.prepared || entry.reconciling || entry.storyHandoff)return {eligible:false,reason:'barrier'};
    const surfaces=[...(entry.surfaces??[])];
    if(surfaces.some(([,item])=>item.documentId || item.restoreCommand))return {eligible:false,reason:'document-live'};
    const aborted=surfaces.filter(([,item])=>item.abortedInitialization);
    if(!aborted.length)return {eligible:false,reason:'no-abort'};
    for(const [id,item]of surfaces){
      if(item.error && !item.abortedInitialization)return {eligible:false,reason:'other-error'};
      if(!item.abortedInitialization)continue;
      const failure=item.abortedInitialization;
      if(!item.bootstrap || item.runtimeStarted || item.error!==failure.error || entry.abortedDocuments?.get(retirementKey({surfaceId:id,documentId:failure.documentId}))!==failure)
        return {eligible:false,reason:'incomplete-abort'};
    }
    return {eligible:true,surfaceIds:aborted.map(([id])=>id)};
  }
  const needsHandoffVersion = (entry, surface, input) => surface.bootstrap &&
    (entry.storyHandoff?.added.has(input.surfaceId) || entry.storyHandoff?.retained.has(input.surfaceId));
  function document(input) {
    const entry = current(input.ticket);
    const surface = entry.surfaces.get(input.surfaceId);
    if (!surface || surface.documentId !== input.documentId ||
        ((input.surfaceVersion !== undefined || needsHandoffVersion(entry, surface, input)) && input.surfaceVersion !== surface.version))
      throw runtimeError('DSHT_STALE_DOCUMENT', '第三作品承载文档身份或版本已变化');
    return { entry, surface };
  }
  const sameOwner = (a, b) => a.kind === b.kind && a.ownerKey === b.ownerKey;
  const closingInitialization = entry => entry.initializationClose !== undefined;
  function knownIdle(state) {
    if (typeof state?.running !== 'boolean' || !Array.isArray(state.queue) || !Array.isArray(state.pendingInput))
      throw runtimeError('DSHT_NATIVE_REPLY', '原生初始化关闭状态未确认');
    if (state.running || state.queue.length || state.pendingInput.length)
      throw runtimeError('DSHT_BUSY', '原生行动仍在途，不能撤销初始化');
  }
  const allReady = entry => [...entry.surfaces.values()].every(surface => surface.ready === true && !surface.restoreCommand);
  const published = entry => ({ revision: String(entry.revision), ready: !entry.storyHandoff && allReady(entry),
    versions: Object.fromEntries([...entry.surfaces].map(([id, surface]) => [id, surface.version])) });
  function retiredDocument(entry, input) {
    const retired = entry.retired.get(retirementKey(input));
    if (retired && input.surfaceVersion !== undefined && input.surfaceVersion !== retired.version)
      throw runtimeError('DSHT_STALE_DOCUMENT', '作品退休文档版本不符');
    return retired;
  }

  function finishStoryHandoff(entry) {
    const handoff = entry.storyHandoff;
    if (handoff?.resumeId && !entry.command && allReady(entry) &&
        [...handoff.retained].every(id => entry.surfaces.get(id)?.ack === handoff.resumeId)) entry.storyHandoff = null;
  }
  function startStoryResume(ticket, entry, surface) {
    const handoff = entry.storyHandoff;
    if (!handoff || handoff.resuming || entry.reconciling || entry.command || surface.value.kind !== 'execution' ||
        [...entry.surfaces.values()].some(peer => peer.value.kind === 'story' &&
          (!peer.documentId || !peer.bootstrapPeer || peer.error))) return;
    handoff.resuming = true;
    // The browser installs its exact sibling peer before registerBootstrapPeer.
    // Resume uses the original command and only the original prepared targets.
    void command(ticket, 'resumeRetire', handoff.retained, {}, handoff).catch(error => { handoff.error = error; })
      .finally(() => finishStoryHandoff(entry));
  }
  async function command(ticket, kind, selectedIds = null, payload = {}, handoff = null) {
    const entry = current(ticket);
    const selected = () => [...entry.surfaces.entries()].filter(([id]) => !selectedIds || selectedIds.has(id)).map(([, surface]) => surface);
    if (closingInitialization(entry) || entry.initializing || entry.command || entry.reconciling && !['prepareRetire', 'resumeRetire'].includes(kind)) throw runtimeError('DSHT_BUSY', '作品承载正在保存或脱离');
    if (selected().some(surface => surface.restoreCommand)) throw runtimeError('DSHT_BUSY', '原作品文档仍在恢复保存屏障');
    if (entry.storyHandoff && entry.storyHandoff !== handoff) throw runtimeError('DSHT_BUSY', '新Story文档尚未确认恢复，保留原保存屏障');
    if (entry.prepared && !['detach', 'resume'].includes(kind)) throw runtimeError('DSHT_BUSY', '作品已进入关闭保存屏障');
    if (selected().some(surface => !surface.documentId || kind === 'beforeSubmit' && !surface.ready)) {
      throw runtimeError('DSHT_NOT_READY', '作品承载尚未全部确认挂载');
    }
    const command = { ...payload, id: randomUUID(), kind, latestTurn: Math.max(0,
      ...[...entry.surfaces.values()].map(surface => Number(surface.value.content?.turn) || 0)) };
    if (handoff) handoff.resumeId = command.id;
    entry.command = command;
    for (const surface of selected()) { surface.ack = null; surface.error = null; surface.commandError = null; surface.commandTarget = command.id; }
    const end = Date.now() + timeoutMs;
    let failure;
    try {
      while (true) {
        const surfaces = selected();
        failure ??= surfaces.find(surface => surface.commandError)?.commandError ?? surfaces.find(surface => surface.error)?.error;
        const error = failure;
        // A failed sibling must not expire another already-accepted save ACK.
        // Drain this command's targets within its existing timeout; retain the
        // first original failure and never turn partial saves into saved:true.
        const settled = surfaces.every(surface => surface.ack === command.id || surface.commandError || surface.error);
        if (error && (settled || Date.now() >= end)) throw runtimeError(error.code || 'DSHT_RENDER_SAVE', error.message || '作品承载保存失败');
        if (surfaces.every(surface => surface.ack === command.id)) {
          if (kind === 'prepareClose') entry.prepared = true;
          if (kind === 'resume') entry.prepared = false;
          if (kind === 'detach') { entries.delete(ticket); closed.set(ticket, { workId: entry.workId, sessionId: entry.sessionId }); }
          return kind === 'detach' ? { status: 'closed' } : { saved: true };
        }
        if (Date.now() >= end) throw runtimeError('DSHT_BRIDGE_TIMEOUT', '等待作品承载真实保存回执超时；保留原界面');
        await new Promise(resolve => setTimeout(resolve, Math.min(25, Math.max(1, end - Date.now()))));
      }
    } finally {
      if (entries.get(ticket) === entry) {
        if (kind === 'resumeRetire') for (const surface of selected()) if (surface.ack !== command.id) surface.restoreCommand = command;
        entry.command = null;
      }
    }
  }
  function validateUpdate(entry, { workId, sessionId, surfaces }) {
    if (entry.workId !== workId || entry.sessionId !== sessionId) throw runtimeError('DSHT_VIEW_IDENTITY', '作品承载更新目标不符');
    if (!Array.isArray(surfaces)) throw runtimeError('DSHT_NATIVE_REPLY', '作品承载集合缺失');
    const ids = new Set();
    for (const value of surfaces) {
      if (typeof value?.surfaceId !== 'string' || !value.surfaceId || ids.has(value.surfaceId)) throw runtimeError('DSHT_NATIVE_REPLY', '作品承载身份缺失或重复');
      ids.add(value.surfaceId);
    }
    return ids;
  }
  function update(input) {
    const entry = current(input.ticket), { surfaces } = input;
    const ids = validateUpdate(entry, input);
    // Direct update never discards a retained document. Reconcile owns the
    // explicit save/retire barrier before removing it.
    for (const id of entry.surfaces.keys()) if (!ids.has(id)) {
      throw runtimeError('DSHT_RENDER_TOPOLOGY_CHANGED', '作品承载结构变化需要原文档保存后重新绑定');
    }
    const changed = surfaces.some(value => JSON.stringify(entry.surfaces.get(value.surfaceId)?.value) !== JSON.stringify(value));
    if ((closingInitialization(entry) || entry.initializing || entry.command || entry.prepared || entry.storyHandoff || [...entry.surfaces.values()].some(surface => surface.restoreCommand)) && changed) throw runtimeError('DSHT_BUSY', '作品承载保存期间不能替换内容');
    if (changed) {
      for (const value of surfaces) {
        const previous = entry.surfaces.get(value.surfaceId);
        const same = JSON.stringify(previous?.value) === JSON.stringify(value);
        entry.surfaces.set(value.surfaceId, { ...previous, version: previous?.version ?? randomUUID(), value, ready: same && previous?.ready === true });
      }
      entry.revision++;
    }
    const failed = [...entry.surfaces.values()].find(surface => surface.error)?.error;
    if (failed) throw runtimeError(failed.code || 'DSHT_RENDER', failed.message);
    return { revision: String(entry.revision), ready: !entry.storyHandoff && allReady(entry) };
  }
  return {
    issue({ workId, sessionId }) {
      for (const [ticket, entry] of entries) if (entry.workId === workId && entry.sessionId === sessionId) return { ticket };
      const ticket = randomUUID();
      entries.set(ticket, { workId, sessionId, revision: 0, surfaces: new Map(), retired: new Map(), command: null, draft: '' });
      return { ticket };
    },
    rebind({ ticket, workId, sessionId }, { nativeState } = {}) {
      const entry = entries.get(ticket) ?? closed.get(ticket);
      if (!entry) throw runtimeError('DSHT_STALE_VIEW', '原作品票据已不在此原生服务内');
      if (entry.workId !== workId || entry.sessionId !== sessionId) throw runtimeError('DSHT_VIEW_IDENTITY', '原作品票据不能恢复到此会话');
      return { ticket, status: closed.has(ticket) ? 'closed' : 'attached', retryableInitialization: [...(entry.surfaces ?? [])].filter(([, surface]) => surface.abortedInitialization).map(([id]) => id),
        initializationRecovery: recoveryFor(entry, nativeState, closed.has(ticket)) };
    },
    recover({ ticket, workId, sessionId }) {
      // Called only after the authenticated native route passively verifies
      // the exact Session. Never replace a live owner or a closed receipt.
      if (entries.has(ticket) || closed.has(ticket)) return this.rebind({ ticket, workId, sessionId });
      if ([...entries.values()].some(entry => entry.sessionId === sessionId)) {
        throw runtimeError('DSHT_VIEW_ATTACHED', '此会话已有其他作品承载，不能用旧票据接管');
      }
      return this.issue({ workId, sessionId });
    },
    identity(input) { const { entry } = document(input); return { workId: entry.workId, sessionId: entry.sessionId }; },
    authorizeSubmission(input) {
      const { entry } = document(input);
      if (closingInitialization(entry) || entry.initializing || entry.command || entry.prepared || entry.reconciling || entry.storyHandoff || !allReady(entry)) {
        throw runtimeError('DSHT_BUSY', '作品未就绪或正在保存关闭，不能提交原生行动');
      }
      return { workId: entry.workId, sessionId: entry.sessionId };
    },
    status({ ticket }) { const entry = current(ticket); return { draft: entry.draft, openingCommand: entry.openingCommand ?? null,
      attached: [...entry.surfaces.values()].every(surface => Boolean(surface.documentId)),
      ready: !entry.storyHandoff && allReady(entry),
      cardStagePreference: entry.cardStagePreference ?? null,
      execution: entry.surfaces.get('@native-execution')?.execution ?? null }; },
    cardStagePreference(input) {
      const { entry, surface } = document(input);
      if (surface.value.kind !== 'execution' || input.key !== entry.workId || typeof input.disabled !== 'boolean') throw runtimeError('DSHT_VIEW_IDENTITY', '舞台偏好必须来自准确作品控制文档');
      entry.cardStagePreference = { key: input.key, disabled: input.disabled }; return { ok: true };
    },
    async setCardStagePreference({ ticket, disabled }) {
      const entry = current(ticket);
      if (typeof disabled !== 'boolean' || !entry.cardStagePreference) throw runtimeError('DSHT_NOT_READY', '原舞台偏好尚未读回');
      await command(ticket, 'cardStagePreference', new Set(['@native-execution']), { key: entry.workId, disabled });
      if (entry.cardStagePreference.disabled !== disabled) throw runtimeError('DSHT_CARD_STAGE_PREFERENCE', '原舞台偏好没有确认变更');
      return { accepted: true };
    },
    queueOpening(input) {
      const { entry, surface } = document(input), opening = surface.value.content?.opening;
      if (entry.openingAbandoned) throw runtimeError('DSHT_OPENING_ABANDONED', '本页开局已明确放弃，请保存关闭');
      if (surface.value.kind !== 'opening' || !opening || typeof input.requestId !== 'string' || !input.requestId ||
          typeof input.text !== 'string' || !input.text.trim()) throw runtimeError('DSHT_INPUT', '开局命令必须来自当前原开场文档');
      const proposal = { requestId: input.requestId, openingId: entry.openingSelection ?? opening.id,
        preparationId: opening.preparationId, text: input.text, userName: input.userName || opening.playerName,
        characterName: opening.characterName };
      if (entry.openingCommand) {
        if (JSON.stringify(entry.openingCommand) !== JSON.stringify(proposal)) throw runtimeError('DSHT_REQUEST_CONFLICT', '原开局命令已入队，不能替换');
        return { accepted: true, queued: true };
      }
      this.authorizeSubmission(input);
      entry.openingCommand = proposal;
      return { accepted: true, queued: true };
    },
    openingSelection(input) {
      const { entry, surface } = document(input);
      if (entry.openingAbandoned) throw runtimeError('DSHT_OPENING_ABANDONED', '本页开局已明确放弃，请保存关闭');
      if (surface.value.kind !== 'opening' || !surface.value.content.opening.ids.includes(input.openingId)) throw runtimeError('DSHT_INPUT', '不是当前原开场选项');
      if (entry.openingCommand) throw runtimeError('DSHT_BUSY', '开局命令已入队，不能更换开场');
      this.authorizeSubmission(input); entry.openingSelection = input.openingId;
      return { selected: true };
    },
    openingState({ ticket }) { const entry = current(ticket); return { selectedId: entry.openingSelection ?? null,
      ownerId: entry.surfaces.get('@native-opening')?.value.content?.opening?.id ?? null, command: entry.openingCommand ?? null }; },
    selectOpening({ ticket, openingId, allowedIds }) {
      const entry = current(ticket);
      if (!Array.isArray(allowedIds) || !allowedIds.includes(openingId)) throw runtimeError('DSHT_INPUT', '不是原开场选项');
      if (entry.openingCommand) throw runtimeError('DSHT_BUSY', '原开局命令已入队，不能更换开场');
      entry.openingSelection = openingId; return { selected: true };
    },
    clearOpening({ ticket, requestId }) {
      const entry = current(ticket);
      if (entry.openingCommand?.requestId === requestId) entry.openingCommand = null;
      return { ok: true };
    },
    abandonOpening({ ticket }) { const entry = current(ticket); entry.openingCommand = null; entry.openingAbandoned = true; return { ok: true }; },
    openingIdentity(input) {
      const { surface } = document(input), opening = surface.value.content?.opening;
      if (surface.value.kind !== 'opening' || !opening?.preparationId) throw runtimeError('DSHT_OPENING_PENDING', '原开场准备未绑定');
      return { preparationId: opening.preparationId, openingIds: opening.ids };
    },
    executionState(input) {
      const { surface } = document(input);
      if (input.surfaceId !== '@native-execution' || !['idle', 'running', 'error'].includes(input.state)) {
        throw runtimeError('DSHT_INPUT', '脚本状态必须来自原执行文档');
      }
      if (input.diagnostics !== undefined && (!Array.isArray(input.diagnostics) || input.diagnostics.some(item =>
        typeof item?.source !== 'string' || typeof item?.message !== 'string'))) throw runtimeError('DSHT_INPUT', '原脚本诊断格式不符');
      if(input.presentation!==undefined&&(typeof input.presentation?.active!=='boolean'||typeof input.presentation?.revision!=='string'||!input.presentation.revision))throw runtimeError('DSHT_INPUT','原执行显示状态不符');
      surface.execution = { ...(input.presentation!==undefined?{presentation:input.presentation}:{}), state: input.state, ...(input.error ? { error: input.error } : {}),
        ...(input.diagnostics !== undefined ? { diagnostics: input.diagnostics } : {}) };
      if (input.state !== 'idle') surface.ready = false;
      return { ok: true };
    },
    draft(input) {
      const { entry } = document(input);
      if (closingInitialization(entry) || entry.command || entry.prepared) throw runtimeError('DSHT_BUSY', '作品正在保存／提交，不能改变暂存行动');
      if (typeof input.text !== 'string') throw runtimeError('DSHT_INPUT', '暂存行动必须是文本');
      entry.draft = input.text; return { saved: true };
    },
    clearDraft({ ticket, expected }) { const entry = current(ticket); if (entry.draft === expected) entry.draft = ''; return { ok: true }; },
    update,
    async reconcile(input) {
      const entry = current(input.ticket), ids = validateUpdate(entry, input);
      if (closingInitialization(entry)) throw runtimeError('DSHT_BUSY', '原初始化正在关闭，不能发布新文档');
      if (entry.storyHandoff) {
        // The parent can publish the same descriptors while the actual browser
        // documents mount or resume. A changed graph cannot claim those URL versions.
        if (ids.size !== entry.surfaces.size || input.surfaces.some(value => {
          const existing = entry.surfaces.get(value.surfaceId);
          return !existing || !sameOwner(existing.value, value);
        })) throw runtimeError('DSHT_BUSY', '新Story文档恢复期间不能替换承载结构');
        const failure = entry.storyHandoff.error ?? [...entry.surfaces.values()].find(item => item.error)?.error;
        if (failure) throw runtimeError(failure.code || 'DSHT_RENDER', failure.message);
        return published(entry);
      }
      if (entry.initializing && input.surfaces.length === entry.surfaces.size && input.surfaces.every(value => JSON.stringify(entry.surfaces.get(value.surfaceId)?.value) === JSON.stringify(value))) {
        const failure = [...entry.surfaces.values()].find(surface => surface.error)?.error;
        if (failure) throw runtimeError(failure.code || 'DSHT_RENDER', failure.message);
        return { revision: String(entry.revision), ready: false, versions: Object.fromEntries([...entry.surfaces].map(([id, surface]) => [id, surface.version])) };
      }
      if (entry.initializing || entry.reconciling || entry.command || entry.prepared || [...entry.surfaces.values()].some(surface => surface.restoreCommand)) throw runtimeError('DSHT_BUSY', '作品承载正在保存、恢复或转换');
      const retired = new Set([...entry.surfaces].filter(([id, surface]) => !ids.has(id) ||
        input.surfaces.find(value => value.surfaceId === id)?.kind !== surface.value.kind ||
        input.surfaces.find(value => value.surfaceId === id)?.ownerKey !== surface.value.ownerKey).map(([id]) => id));
      const failed = [...entry.surfaces].find(([id, surface]) => !retired.has(id) && surface.error)?.[1].error;
      if (failed) throw runtimeError(failed.code || 'DSHT_RENDER', failed.message);
      entry.reconciling = true;
      try {
        const attached = new Set([...retired].filter(id => entry.surfaces.get(id).documentId));
        // A trusted script may be editing this actual message DOM. Drain its
        // original runtime as well before withdrawing any dependent layer.
        const retainedPrepared = new Set();
        const changingDom = [...entry.surfaces].filter(([id, surface]) => {
          if (!surface.value.content?.scriptLayer) return false;
          const next = input.surfaces.find(value => value.surfaceId === id)?.content;
          const kinds = content => content?.projection?.parts?.map(part => [part.kind, part.kind === 'markdown' ? part.text : null]);
          return retired.has(id) || JSON.stringify(surface.value.content.scriptLayer) !== JSON.stringify(next?.scriptLayer) ||
            JSON.stringify(kinds(surface.value.content)) !== JSON.stringify(kinds(next));
        }).map(([id]) => id);
        const changingStory=[...entry.surfaces].filter(([id,surface])=>{
          if(surface.value.kind!=='story')return false;
          const before=surface.value.content.storyProps.row.projection;
          const after=input.surfaces.find(value=>value.surfaceId===id)?.content?.storyProps?.row?.projection;
          const kinds=projection=>projection?.parts?.map(part=>part.kind);
          return retired.has(id)||JSON.stringify(kinds(before))!==JSON.stringify(kinds(after));
        }).map(([id])=>id);
        for(const id of changingStory)if(!retired.has(id)&&entry.surfaces.get(id).documentId){attached.add(id);retainedPrepared.add(id);}
        for (const id of changingDom) if (!retired.has(id) && entry.surfaces.get(id).documentId) {
          attached.add(id); retainedPrepared.add(id);
        }
        if (changingDom.length || changingStory.length) {
          for (const [id, surface] of entry.surfaces) if (!retired.has(id) && surface.value.kind === 'execution' && surface.documentId) {
            attached.add(id); retainedPrepared.add(id);
          }
        }
        if (attached.size) {
          try { await command(input.ticket, 'prepareRetire', attached); }
          catch (error) {
            try { await command(input.ticket, 'resumeRetire', attached); }
            catch (resumeError) { error.resumeError = { code: resumeError.code, message: resumeError.message }; }
            throw error;
          }
        }
        // All old documents are saved and frozen before any can be discarded.
        // Commit withdrawal now; disposal is an idempotent tombstone command.
        // A lost disposal ACK cannot make a retry save an already-closed frame.
        for (const id of retired) {
          const surface = entry.surfaces.get(id);
          if (surface.documentId) entry.retired.set(retirementKey({ surfaceId: id, documentId: surface.documentId }), {
            value: surface.value, version: surface.version, command: { id: randomUUID(), kind: 'retire' } });
          entry.surfaces.delete(id);
        }
        if (retired.size) entry.revision++;
        const result = update(input);
        const addedStories = new Set(input.surfaces.filter(value => value.kind === 'story' &&
          !entry.surfaces.get(value.surfaceId).documentId).map(value => value.surfaceId));
        if (addedStories.size && retainedPrepared.has('@native-execution') && entry.surfaces.get('@native-execution').runtimeStarted) {
          for (const id of retainedPrepared) entry.surfaces.get(id).ready = false;
          entry.storyHandoff = { added: addedStories, retained: retainedPrepared };
          return published(entry);
        }
        if (retainedPrepared.size) await command(input.ticket, 'resumeRetire', retainedPrepared);
        return { ...result, versions: Object.fromEntries([...entry.surfaces].map(([id, surface]) => [id, surface.version])) };
      } finally { entry.reconciling = false; }
    },
    attach(input) {
      const entry = current(input.ticket), surface = entry.surfaces.get(input.surfaceId);
      if (closingInitialization(entry) || entry.prepared) throw runtimeError('DSHT_BUSY', '原作品正在关闭，不能附着新文档');
      if (!surface || !input.documentId) throw runtimeError('DSHT_STALE_DOCUMENT', '未知作品承载文档');
      if ((input.surfaceVersion !== undefined || (input.bootstrap === true && entry.storyHandoff?.added.has(input.surfaceId))) &&
          input.surfaceVersion !== surface.version) throw runtimeError('DSHT_STALE_DOCUMENT', '作品承载版本已退休');
      if (surface.documentId && surface.documentId !== input.documentId) {
        throw runtimeError('DSHT_VIEW_ATTACHED', '原作品文档仍持有状态，不能静默替换');
      }
      if (surface.abortedInitialization) throw runtimeError(surface.error?.code || 'DSHT_STORY', surface.error?.message || '原初始化需明确恢复');
      if (input.bootstrap === true && !['story', 'execution'].includes(surface.value.kind)) throw runtimeError('DSHT_BOOTSTRAP_KIND', '初始化预留仅适用于原Story/Execution');
      if (!surface.documentId && input.bootstrap === true) surface.bootstrap = true;
      surface.documentId = input.documentId;
      surface.ready ??= false;
      return { workId: entry.workId, sessionId: entry.sessionId, surfaceVersion: surface.version, value: surface.value };
    },
    registerBootstrapPeer(input) {
      const { entry, surface } = document(input);
      if (!surface.bootstrap || surface.value.kind !== 'story') throw runtimeError('DSHT_BOOTSTRAP_KIND', '只有原Story初始化文档可登记');
      if (entry.storyHandoff?.added.has(input.surfaceId) && surface.bootstrapPeer) return { registered: true };
      if (closingInitialization(entry) || entry.command || entry.prepared || entry.reconciling || surface.restoreCommand) throw runtimeError('DSHT_BUSY', '原文档仍在保存屏障');
      surface.bootstrapPeer = true;
      if (entry.surfaces.get('@native-execution')?.runtimeStarted) surface.runtimeStarted = true;
      return { registered: true };
    },
    async startDocumentRuntime(input, { signal } = {}) {
      const { entry, surface } = document(input);
      if (!surface.bootstrap || surface.value.kind !== 'execution') throw runtimeError('DSHT_BOOTSTRAP_KIND', '原运行必须从Execution预留启动');
      if (surface.runtimeStarted) return { started: true };
      if (closingInitialization(entry) || entry.initializing || entry.command || entry.prepared || entry.reconciling || [...entry.surfaces.values()].some(item => item.restoreCommand)) throw runtimeError('DSHT_BUSY', '原初始化或保存仍在途');
      entry.initializing = true;
      const end = Date.now() + timeoutMs;
      try {
        while (true) {
          signal?.throwIfAborted();
          if (closingInitialization(entry)) throw runtimeError('DSHT_INITIALIZATION_CLOSING', '玩家已请求保存关闭，原运行未开始');
          document(input);
          const error = [...entry.surfaces.values()].find(item => item.error)?.error;
          if (error) throw runtimeError(error.code || 'DSHT_STORY', error.message);
          const stories = [...entry.surfaces.values()].filter(item => item.value.kind === 'story');
          if (stories.every(item => item.documentId && item.bootstrapPeer)) {
            surface.runtimeStarted = true;
            for (const item of stories) item.runtimeStarted = true;
            return { started: true };
          }
          if (Date.now() >= end) throw runtimeError('DSHT_BOOTSTRAP_WAIT', '原Story文档尚未登记，未启动原运行');
          await new Promise(resolve => setTimeout(resolve, Math.min(25, Math.max(1, end - Date.now()))));
        }
      } finally { entry.initializing = false; }
    },
    // Native-plugin-only target lookup also supports a lost prior abort reply.
    // It is not in the authenticated POST method vocabulary.
    initializationTarget(input) {
      const entry=current(input.ticket), prior=entry.abortedDocuments?.get(retirementKey(input));
      if(!prior||prior.surfaceVersion!==input.surfaceVersion)document(input);
      return {workId:entry.workId,sessionId:entry.sessionId};
    },
    abortInitialization(input, { nativeState } = {}) {
      const entry = current(input.ticket);
      if (closingInitialization(entry)) knownIdle(nativeState);
      if (nativeState?.running || nativeState?.queue?.length || nativeState?.pendingInput?.length) throw runtimeError('DSHT_BUSY', '原生行动仍在途，不能撤销初始化');
      const key = retirementKey(input), prior = entry.abortedDocuments?.get(key);
      if (prior && prior.surfaceVersion === input.surfaceVersion) return { aborted: true, saved: false };
      const { surface } = document(input);
      if (!surface.bootstrap || surface.runtimeStarted) throw runtimeError('DSHT_BOOTSTRAP_STARTED', '原运行已开始或没有初始化预留，不能替代原保存');
      if (input.surfaceVersion !== surface.version) throw runtimeError('DSHT_STALE_DOCUMENT', '原初始化版本已变化');
      if (entry.command || entry.prepared || entry.reconciling || [...entry.surfaces.values()].some(item => item.restoreCommand)) throw runtimeError('DSHT_BUSY', '原保存屏障禁止撤销初始化');
      if (typeof input.error?.code !== 'string' || typeof input.error?.message !== 'string') throw runtimeError('DSHT_INPUT', '必须保留原初始化错误');
      entry.abortedDocuments ??= new Map();
      const failure = { surfaceId: input.surfaceId, documentId: input.documentId, surfaceVersion: surface.version, error: input.error };
      entry.abortedDocuments.set(key, failure);
      surface.abortedInitialization = failure;
      surface.error = input.error; surface.ready = false; surface.documentId = null; surface.bootstrapPeer = false;
      surface.version = randomUUID(); entry.revision++;
      return { aborted: true, saved: false };
    },
    retryInitialization({ ticket, workId, sessionId, surfaceIds }, { nativeState } = {}) {
      const entry = current(ticket);
      if (closingInitialization(entry)) throw runtimeError('DSHT_BUSY', '原初始化正在关闭，不能重启');
      if (nativeState?.running || nativeState?.queue?.length || nativeState?.pendingInput?.length) throw runtimeError('DSHT_BUSY', '原生行动仍在途，不能恢复初始化');
      if (entry.workId !== workId || entry.sessionId !== sessionId) throw runtimeError('DSHT_VIEW_IDENTITY', '初始化恢复与原作品/Session不符');
      if (entry.initializing || entry.command || entry.prepared || entry.reconciling || [...entry.surfaces.values()].some(item => item.restoreCommand || item.documentId)) throw runtimeError('DSHT_VIEW_ATTACHED', '原文档仍在役或保存，不能恢复另一Document');
      const aborted = [...entry.surfaces].filter(([, item]) => item.abortedInitialization);
      if (!aborted.length || JSON.stringify([...surfaceIds ?? []].sort()) !== JSON.stringify(aborted.map(([id]) => id).sort())) throw runtimeError('DSHT_STALE_DOCUMENT', '恢复必须对应完整准确的原初始化失败');
      for (const [, item] of aborted) if (item.error !== item.abortedInitialization.error) throw runtimeError(item.error?.code || 'DSHT_RENDER', item.error?.message || '还有非初始化错误');
      for (const [, item] of aborted) { item.error = null; delete item.abortedInitialization; delete item.bootstrap; delete item.runtimeStarted; }
      entry.revision++;
      return { retrying: true, ticket, failures: [...entry.abortedDocuments.values()] };
    },
    initializationFailures({ ticket }) { return [...(current(ticket).abortedDocuments?.values() ?? [])]; },
    domPeers(input) {
      const { entry, surface } = document(input);
      if (surface.value.kind !== 'execution') throw runtimeError('DSHT_VIEW_IDENTITY', '只有本作品执行文档可读消息DOM清单');
      return [...entry.surfaces].filter(([, item]) => item.value.content?.scriptLayer).map(([surfaceId, item]) => ({
        surfaceId, surfaceVersion: item.version, documentId: item.documentId ?? null,
        ready: item.ready === true && !item.restoreCommand, messageId: item.value.content.scriptLayer.messageId,
      }));
    },
    // GET entry selection is internal; the POST vocabulary remains explicit.
    surfaceKind({ticket,surfaceId,surfaceVersion}) {
      const surface=current(ticket).surfaces.get(surfaceId);
      if(!surface || surfaceVersion!==undefined && surfaceVersion!==surface.version)
        throw runtimeError('DSHT_STALE_DOCUMENT','作品承载版本已退休');
      return surface.value.kind;
    },
    storyPeers(input) {
      const {entry,surface}=document(input);
      if(surface.value.kind!=='execution')throw runtimeError('DSHT_VIEW_IDENTITY','只有本作品执行文档可读故事发布清单');
      // Not ready yet is a valid attaching publication, not an empty batch.
      return [...entry.surfaces].filter(([,item])=>item.value.kind==='story').map(([surfaceId,item])=>({
        surfaceId,surfaceVersion:item.version,documentId:item.documentId??null,
        value:item.value,ready:item.ready===true&&!item.restoreCommand,
      }));
    },
    ready(input) {
      const { entry, surface } = document(input);
      if (surface.bootstrap && !surface.runtimeStarted) return { ready: false };
      if (JSON.stringify(input.value) !== JSON.stringify(surface.value)) return { ready: false };
      if (surface.value.kind === 'execution' && surface.execution?.state !== 'idle') return { ready: false };
      surface.ready = true;
      surface.error = null;
      finishStoryHandoff(entry);
      return { ready: true };
    },
    fail(input) {
      const { surface } = document(input);
      surface.ready = false;
      surface.error = input.error;
      return { ok: true };
    },
    poll(input) {
      const entry = current(input.ticket), retired = retiredDocument(entry, input);
      if (retired) return { workId: entry.workId, sessionId: entry.sessionId, value: retired.value, command: retired.command,
        ...(retired.acknowledged ? { acknowledged: true } : {}) };
      const { surface } = document(input);
      startStoryResume(input.ticket, entry, surface);
      return { workId: entry.workId, sessionId: entry.sessionId, value: surface.value,
        bootstrapStarted: surface.runtimeStarted === true,
        ...(closingInitialization(entry) ? { initializationClose: { id: entry.initializationClose.id } } : {}),
        command: surface.restoreCommand ?? (surface.ack === entry.command?.id || surface.commandTarget !== entry.command?.id ? null : entry.command) };
    },
    acknowledge(input) {
      const retired = retiredDocument(current(input.ticket), input);
      if (retired) {
        if (input.commandId !== retired.command.id || input.error) throw runtimeError('DSHT_STALE_DOCUMENT', '作品退出回执不符');
        retired.acknowledged = true; return { ok: true };
      }
      const { entry, surface } = document(input);
      if (surface.restoreCommand?.id === input.commandId && !input.error) {
        surface.restoreCommand = null; surface.ack = input.commandId;
        finishStoryHandoff(entry);
        return { ok: true };
      }
      if (entry.command?.id !== input.commandId || surface.commandTarget !== input.commandId)
        throw runtimeError('DSHT_STALE_DOCUMENT', '作品保存命令已过期或不属于此文档');
      if (input.error) surface.commandError = input.error;
      else surface.ack = input.commandId;
      return { ok: true };
    },
    async executionExit({ticket,workId,sessionId,presentationRevision}) {
      const entry=current(ticket),state=entry.surfaces.get('@native-execution')?.execution?.presentation;
      if(entry.workId!==workId||entry.sessionId!==sessionId)throw runtimeError('DSHT_VIEW_IDENTITY','退出作品与原绑定不符');
      if(!state?.active||state.revision!==presentationRevision)throw runtimeError('DSHT_PRESENTATION_STALE','原显示已变化');
      await command(ticket,'executionExit',new Set(['@native-execution']),{presentationRevision});
      if(entry.surfaces.get('@native-execution')?.execution?.presentation?.active)throw runtimeError('DSHT_PRESENTATION_EXIT_UNCONFIRMED','原执行文档未确认退出');
      return {accepted:true};
    },
    beforeSubmit: ({ ticket }) => command(ticket, 'beforeSubmit'),
    freezeOpening: ({ ticket }) => command(ticket, 'prepareRetire', new Set(['@native-opening'])),
    resumeOpening: ({ ticket }) => command(ticket, 'resumeRetire', new Set(['@native-opening'])),
    async prepareClose({ ticket, workId, sessionId }, { nativeState } = {}) {
      const entry = current(ticket), surfaces = [...entry.surfaces.values()];
      if (workId !== undefined && entry.workId !== workId || sessionId !== undefined && entry.sessionId !== sessionId)
        throw runtimeError('DSHT_VIEW_IDENTITY', '初始化关闭目标与原票据不同');
      // Existing documents with a started runtime keep their real save/ACK
      // path, even when not ready. Only pre-runtime Story reservations can be
      // cancelled without manufacturing a document save acknowledgement.
      const preRuntime = surfaces.length && surfaces.every(surface =>
        ['story', 'execution'].includes(surface.value.kind) && !surface.runtimeStarted &&
        (!surface.documentId || surface.bootstrap === true));
      if (!preRuntime) return command(ticket, 'prepareClose');
      knownIdle(nativeState);
      if (entry.prepared && entry.initializationClosed) return { prepared: true, saved: false };
      if (entry.command || entry.reconciling || entry.storyHandoff || entry.prepared || entry.draft || entry.openingCommand ||
          surfaces.some(surface => surface.restoreCommand)) throw runtimeError('DSHT_BUSY', '原初始化仍有在途状态，不能关闭');
      entry.initializationClose ??= { id: randomUUID() };
      const end = Date.now() + timeoutMs;
      while (entry.initializing || surfaces.some(surface => surface.documentId)) {
        if (Date.now() >= end) throw runtimeError('DSHT_BRIDGE_TIMEOUT', '等待原初始化资源撤销确认超时；保留同一票据');
        await new Promise(resolve => setTimeout(resolve, Math.min(25, Math.max(1, end - Date.now()))));
      }
      for (const surface of surfaces) if (surface.bootstrap && (!surface.abortedInitialization ||
          entry.abortedDocuments?.get(retirementKey(surface.abortedInitialization)) !== surface.abortedInitialization))
        throw runtimeError('DSHT_NATIVE_REPLY', '原初始化撤销回执未确认');
      entry.prepared = true;
      entry.initializationClosed = true;
      return { prepared: true, saved: false };
    },
    prepareUnpublishedClose({ ticket, workId, sessionId }) {
      const entry = current(ticket);
      if (entry.workId !== workId || entry.sessionId !== sessionId) throw runtimeError('DSHT_VIEW_IDENTITY', '未发布关闭目标与原票据不同');
      if (entry.revision !== 0 || entry.surfaces.size || entry.retired.size || entry.initializing ||
          closingInitialization(entry) || entry.command || entry.reconciling || entry.prepared || entry.storyHandoff || entry.abortedDocuments?.size || entry.draft || entry.openingCommand) {
        throw runtimeError('DSHT_RENDER_PUBLISHED', '原文档已有发布或在途状态，保留准确票据');
      }
      entry.prepared = true;
      return { prepared: true, published: false };
    },
    resume({ ticket }) {
      const entry = current(ticket);
      if (entry.initializationClosed) {
        entry.prepared = false; delete entry.initializationClose; delete entry.initializationClosed;
        // Aborted documents remain aborted; only explicit resume retries them.
        return { resumed: true };
      }
      return command(ticket, 'resume');
    },
    detach({ ticket }) {
      const entry = current(ticket);
      if (entry.initializationClosed) {
        if (!entry.prepared || entry.initializing || [...entry.surfaces.values()].some(surface => surface.documentId || surface.runtimeStarted))
          throw runtimeError('DSHT_BUSY', '原初始化关闭屏障未确认');
        entries.delete(ticket); closed.set(ticket, { workId: entry.workId, sessionId: entry.sessionId });
        return { status: 'closed' };
      }
      return command(ticket, 'detach');
    },
  };
}

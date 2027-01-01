import { randomUUID } from 'node:crypto';
import { runtimeError } from '../adapter.mjs';
import { createRenderMemoryViews } from './render-memory-view.candidate.mjs';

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
  function document(input) {
    const entry = current(input.ticket);
    const surface = entry.surfaces.get(input.surfaceId);
    if (!surface || surface.documentId !== input.documentId) throw runtimeError('DSHT_STALE_DOCUMENT', '第三作品承载文档身份已变化');
    return { entry, surface };
  }
  async function command(ticket, kind, selectedIds = null, payload = {}) {
    const entry = current(ticket);
    const selected = () => [...entry.surfaces.entries()].filter(([id]) => !selectedIds || selectedIds.has(id)).map(([, surface]) => surface);
    if (entry.command || entry.reconciling && !['prepareRetire', 'resumeRetire'].includes(kind)) throw runtimeError('DSHT_BUSY', '作品承载正在保存或脱离');
    if (selected().some(surface => surface.restoreCommand)) throw runtimeError('DSHT_BUSY', '原作品文档仍在恢复保存屏障');
    if (entry.prepared && !['detach', 'resume'].includes(kind)) throw runtimeError('DSHT_BUSY', '作品已进入关闭保存屏障');
    if (selected().some(surface => !surface.documentId || kind === 'beforeSubmit' && !surface.ready)) {
      throw runtimeError('DSHT_NOT_READY', '作品承载尚未全部确认挂载');
    }
    const command = { ...payload, id: randomUUID(), kind, latestTurn: Math.max(0,
      ...[...entry.surfaces.values()].map(surface => Number(surface.value.content?.turn) || 0)) };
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
    if ((entry.command || entry.prepared || [...entry.surfaces.values()].some(surface => surface.restoreCommand)) && changed) throw runtimeError('DSHT_BUSY', '作品承载保存期间不能替换内容');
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
    return { revision: String(entry.revision), ready: [...entry.surfaces.values()].every(surface => surface.ready === true && !surface.restoreCommand) };
  }
  const memoryViews = createRenderMemoryViews({ entries, current });
  return memoryViews.wrap({
    captureMemoryView(input) { return memoryViews.capture(input); },
    issue({ workId, sessionId }) {
      for (const [ticket, entry] of entries) if (entry.workId === workId && entry.sessionId === sessionId) return { ticket };
      const ticket = randomUUID();
      entries.set(ticket, { workId, sessionId, revision: 0, surfaces: new Map(), retired: new Map(), command: null, draft: '' });
      return { ticket };
    },
    rebind({ ticket, workId, sessionId }) {
      const entry = entries.get(ticket) ?? closed.get(ticket);
      if (!entry) throw runtimeError('DSHT_STALE_VIEW', '原作品票据已不在此原生服务内');
      if (entry.workId !== workId || entry.sessionId !== sessionId) throw runtimeError('DSHT_VIEW_IDENTITY', '原作品票据不能恢复到此会话');
      return { ticket, status: closed.has(ticket) ? 'closed' : 'attached' };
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
      if (entry.command || entry.prepared || entry.reconciling || [...entry.surfaces.values()].some(surface => !surface.ready || surface.restoreCommand)) {
        throw runtimeError('DSHT_BUSY', '作品未就绪或正在保存关闭，不能提交原生行动');
      }
      return { workId: entry.workId, sessionId: entry.sessionId };
    },
    status({ ticket }) { const entry = current(ticket); return { draft: entry.draft, openingCommand: entry.openingCommand ?? null,
      attached: [...entry.surfaces.values()].every(surface => Boolean(surface.documentId)),
      ready: [...entry.surfaces.values()].every(surface => surface.ready === true && !surface.restoreCommand),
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
      if (entry.command || entry.prepared) throw runtimeError('DSHT_BUSY', '作品正在保存／提交，不能改变暂存行动');
      if (typeof input.text !== 'string') throw runtimeError('DSHT_INPUT', '暂存行动必须是文本');
      entry.draft = input.text; return { saved: true };
    },
    clearDraft({ ticket, expected }) { const entry = current(ticket); if (entry.draft === expected) entry.draft = ''; return { ok: true }; },
    update,
    async reconcile(input) {
      const entry = current(input.ticket), ids = validateUpdate(entry, input);
      if (entry.reconciling || entry.command || entry.prepared || [...entry.surfaces.values()].some(surface => surface.restoreCommand)) throw runtimeError('DSHT_BUSY', '作品承载正在保存、恢复或转换');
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
            value: surface.value, command: { id: randomUUID(), kind: 'retire' } });
          entry.surfaces.delete(id);
        }
        if (retired.size) entry.revision++;
        const result = update(input);
        if (retainedPrepared.size) await command(input.ticket, 'resumeRetire', retainedPrepared);
        return { ...result, versions: Object.fromEntries([...entry.surfaces].map(([id, surface]) => [id, surface.version])) };
      } finally { entry.reconciling = false; }
    },
    attach(input) {
      const entry = current(input.ticket), surface = entry.surfaces.get(input.surfaceId);
      if (!surface || !input.documentId) throw runtimeError('DSHT_STALE_DOCUMENT', '未知作品承载文档');
      if (input.surfaceVersion !== undefined && input.surfaceVersion !== surface.version) throw runtimeError('DSHT_STALE_DOCUMENT', '作品承载版本已退休');
      if (surface.documentId && surface.documentId !== input.documentId) {
        throw runtimeError('DSHT_VIEW_ATTACHED', '原作品文档仍持有状态，不能静默替换');
      }
      surface.documentId = input.documentId;
      surface.ready ??= false;
      return { workId: entry.workId, sessionId: entry.sessionId, surfaceVersion: surface.version, value: surface.value };
    },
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
      const { surface } = document(input);
      if (JSON.stringify(input.value) !== JSON.stringify(surface.value)) return { ready: false };
      if (surface.value.kind === 'execution' && surface.execution?.state !== 'idle') return { ready: false };
      surface.ready = true;
      surface.error = null;
      return { ready: true };
    },
    fail(input) {
      const { surface } = document(input);
      surface.ready = false;
      surface.error = input.error;
      return { ok: true };
    },
    poll(input) {
      const entry = current(input.ticket), retired = entry.retired.get(retirementKey(input));
      if (retired) return { workId: entry.workId, sessionId: entry.sessionId, ...retired };
      const { surface } = document(input);
      return { workId: entry.workId, sessionId: entry.sessionId, value: surface.value,
        command: surface.restoreCommand ?? (surface.ack === entry.command?.id || surface.commandTarget !== entry.command?.id ? null : entry.command) };
    },
    acknowledge(input) {
      const currentEntry = current(input.ticket), key = retirementKey(input), retired = currentEntry.retired.get(key);
      if (retired) {
        if (input.commandId !== retired.command.id || input.error) throw runtimeError('DSHT_STALE_DOCUMENT', '作品退出回执不符');
        retired.acknowledged = true; return { ok: true };
      }
      const { entry, surface } = document(input);
      if (surface.restoreCommand?.id === input.commandId && !input.error) {
        surface.restoreCommand = null; surface.ack = input.commandId; return { ok: true };
      }
      if (entry.command?.id !== input.commandId) throw runtimeError('DSHT_STALE_DOCUMENT', '作品保存命令已过期');
      if (input.error) surface.commandError = input.error;
      else surface.ack = input.commandId;
      return { ok: true };
    },
    async openBodyEditor({ticket,workId,sessionId,target}) {
      const entry=current(ticket);
      if(entry.workId!==workId||entry.sessionId!==sessionId)throw runtimeError('DSHT_VIEW_IDENTITY','编辑请求与原绑定不符');
      const surface=entry.surfaces.get(target?.messageUid);
      if(!surface||!target?.messageUid||JSON.stringify(surface.value.content?.bodyEditTarget)!==JSON.stringify(target))
        throw runtimeError('DSHT_BODY_EDITOR_TARGET_STALE','原编辑行或修订已变化');
      await command(ticket,'bodyEditOpen',new Set(['@native-execution']),{target});
      if(!entry.surfaces.get('@native-execution')?.execution?.presentation?.active)
        throw runtimeError('DSHT_BODY_EDITOR_UNCONFIRMED','原执行文档未确认显示编辑面板');
      return {accepted:true};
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
    prepareClose: ({ ticket }) => command(ticket, 'prepareClose'),
    resume: ({ ticket }) => command(ticket, 'resume'),
    detach: ({ ticket }) => command(ticket, 'detach'),
  });
}

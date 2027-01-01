import { runtimeError } from '../adapter.mjs';

const htmlText = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
function diagnosticContent(item) {
  const raw = `${item.code ? `${item.code}: ` : ''}${item.message}${item.moduleFailure ? `\n${JSON.stringify(item.moduleFailure, null, 2)}` : ''}`;
  return `<section role="alert" aria-label="作品脚本错误"><strong>${htmlText(item.source)}</strong><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${htmlText(raw)}</pre></section>`;
}

function originalStoryScriptLayer(props) {
const row = props.row;
const projectionTurn = row.role === 'assistant'
			? (Number.isInteger(row.message && row.message.turn) ? Number(row.message.turn) : (row.greeting ? 1 : 0)) : 0;
const trustedCardMode = Boolean(props.helperView && props.helperView.tavernRuntimePolicy && props.helperView.tavernRuntimePolicy.trustedCardMode);
const helper = props.helperView && props.helperView.tavernHelper;
const helperMessageId = Number.isSafeInteger(row.absoluteIndex) && row.absoluteIndex >= 0
			? row.absoluteIndex
			: helper?.turnMessageIds?.[String(projectionTurn)];
const scriptLayer = !row.streaming && trustedCardMode && Number.isSafeInteger(helperMessageId)
			? { sessionId: String(props.sessionId || ''), messageId: helperMessageId } : null;
return scriptLayer;
}

/** Only card surfaces. Caller supplies the authenticated original native transport. */
export function createOfficialFrameRenderer({ transport, service, nativeStory = false }) {
  let active = null, preparation = null;
  let editTargets = new Map();
  const requireActive = identity => {
    if (!active || active.workId !== identity.workId || active.sessionId !== identity.sessionId) {
      throw runtimeError('DSHT_VIEW_IDENTITY', '作品renderer未绑定相同原生会话');
    }
    return active;
  };
  function url(surfaceId, version) {
    // Preserve official first-login query only in this controlled frame URL;
    // the native route strips its own mount prefix for authorizeIndex.
    const value = new URL(service.webUrl);
    value.pathname = `/api/roleplay-harness-play/render/${active.ticket}/${encodeURIComponent(surfaceId)}/${version ? `${encodeURIComponent(version)}/` : ''}`;
    value.hash = '';
    return value.href;
  }
  async function resolveOpeningCommand(identity, payload) {
    requireActive(identity);
    const queued = (await transport.render('openingState', active)).command;
    const command = identity.openingCommand ?? queued;
    if (!command || JSON.stringify(command) !== JSON.stringify(payload) || command.preparationId !== preparation?.preparationId ||
        !preparation?.openings?.some(row => row.id === command.openingId)) return null;
    return { kind: 'opening-command', command };
  }
  async function recoverInitialization(result, { resume = false } = {}) {
    if (resume && result.initializationRecovery?.eligible === true) await transport.render('retryInitialization', {...active,surfaceIds:result.initializationRecovery.surfaceIds});
    return result;
  }
  return {
    complete: true,
    async attach(identity, intent = {}) {
      if (active) {
        requireActive(identity);
        const result = await transport.render('rebind', active);
        active.closed = result.status === 'closed'; return recoverInitialization(result, intent);
      }
      const request = { ...identity, ticket: identity.rendererTicket };
      let result;
      try { result = await transport.render(identity.rendererTicket ? 'rebind' : 'issue', request); }
      catch (error) {
        if (!identity.rendererTicket || error.code !== 'DSHT_STALE_VIEW') throw error;
        result = await transport.render('recover', request);
      }
      active = { workId: identity.workId, sessionId: identity.sessionId, ticket: result.ticket, closed: result.status === 'closed' };
      return recoverInitialization(result, intent);
    },
    async recovery(identity) {
      requireActive(identity);
      const result=await transport.render('rebind',active);
      return result.status!=='closed' && result.initializationRecovery?.eligible===true
        ?{action:'resume',runtimeId:'dsh-tavern',workId:active.workId,sessionId:active.sessionId}:null;
    },
    async prepareOpening(input) { requireActive(input); preparation = input.preparation; },
    async read({ workId, sessionId, native, view, pendingOpening, openingAbandoned }) {
      requireActive({ workId, sessionId });
      active.pendingOpening = pendingOpening === true && openingAbandoned !== true;
      // These additional official runtimes must be mounted as such. Fail on
      // the concrete capability, rather than omitting scripts or stage logic.
      if (!nativeStory && (view?.stage?.stage || view?.stage?.dialogue)) {
        throw runtimeError('DSHT_RENDER_CAPABILITY', '本候选尚未挂载此作品的原生舞台runtime');
      }
      const surfaces = [], messages = {};
      const nextEditTargets = new Map();
      if (pendingOpening) {
        if (!preparation) throw runtimeError('DSHT_OPENING_PENDING', '原开场准备尚未读回，请保留同一会话');
        const state = await transport.render('openingState', active);
        // The current callback may select a swipe and immediately start it.
        // Once queued, retain its owning DOM for the save barrier instead of
        // remounting another preview and waiting for ready mid-commit.
        const selectedId = state.command ? state.ownerId : state.selectedId;
        const selected = preparation.openings?.find(row => row.id === selectedId) ?? preparation.openings?.[0];
        let surface = null, revision = 'opening';
        if (selected?.openingPreview) {
          const preview = selected.openingPreview;
          const result = await transport.render('reconcile', { ...active, surfaces: [{ surfaceId: '@native-opening', kind: 'opening', ownerKey: selected.id, content: {
            sessionId: '', turn: 1, openingPreview: preview, helperContext: selected.helperContext, openingAbandoned: openingAbandoned === true,
            frameSizing: selected.frameSizing, trustedCardMode: preparation.trustedCardMode === true,
            projection: { mode: 'html', parts: [{ kind: 'html', content: preview.messageHtml }] },
            opening: { id: selected.id, ids: preparation.openings.map(row => row.id), preparationId: preparation.preparationId,
              playerName: preview.playerName || preparation.defaultPlayerName, characterName: preview.characterName,
              setup: selected.setup, card: preparation.card ?? { path: workId } },
          } }] });
          surface = { kind: 'frame', url: url('@native-opening', result.versions['@native-opening']), title: '原生开场准备' };
          revision = result.revision;
        } else await transport.render('reconcile', { ...active, surfaces: [] });
        return { revision: JSON.stringify([revision, state]), surface, readiness: 'mounting', actions: (preparation.openings ?? []).map(opening => ({
          actionId: `opening:${opening.id}`, label: opening.name || opening.title || '选择原开场',
        })).concat(selected?.openingPreview ? [{ actionId: 'start-native-opening',
          label: selected.openingSetup ? '跳过设定，直接开始' : '开始新游戏' }] : []) };
      }
      const cardStage = view?.cardStage?.html ? view.cardStage : null;
      let execution = null;
      if (nativeStory || active.hasExecution || cardStage || view?.tavernHelperScripts?.length || view?.tavernMvuRuntime?.owner === 'official') {
        active.hasExecution = true;
        const { unifiedStoryRows, unifiedStoryTranscript, ...executionView } = view;
        surfaces.push({ surfaceId: '@native-execution', kind: 'execution', content: { sessionId, view: executionView } });
        execution = { kind: 'frame', url: url('@native-execution'), title: '作品原生脚本运行' };
      }
      if (!Array.isArray(view?.unifiedStoryRows)) throw runtimeError('DSHT_NATIVE_REPLY', '作品renderer需要官方故事投影');
      const latest = view.unifiedStoryRows.findLast(row => row.role === 'assistant');
      for (const row of view.unifiedStoryRows) {
        const projection = row.projection;
        if (!projection) continue;
        if (!['html', 'rich', 'markdown'].includes(projection.mode)) throw runtimeError('DSHT_RENDER_CAPABILITY', `未知原生故事显示模式:${projection.mode}`);
        const surfaceId = row.messageUid;
        if (!surfaceId) throw runtimeError('DSHT_NATIVE_REPLY', '作品故事投影没有原生消息身份');
        const revision=Number(view.unifiedStoryTranscript?.revision);
        const bodyEditTarget=nativeStory&&['user','assistant'].includes(row.role)&&!row.streaming&&
          !(row.role==='user'&&row.message?.placeholder===true)&&Number.isSafeInteger(row.absoluteIndex)&&row.absoluteIndex>=0&&
          view.unifiedStoryTranscript?.revision!=null&&Number.isSafeInteger(revision)&&revision>=0
          ?{role:row.role,messageIndex:row.absoluteIndex,revision,messageUid:row.messageUid}:null;
        if(bodyEditTarget)nextEditTargets.set('native-body-edit:'+encodeURIComponent(row.messageUid),bodyEditTarget);
        if (nativeStory && row.role === 'assistant') {
          const {unifiedStoryRows,unifiedStoryTranscript,...storyView}=view;
          if(!unifiedStoryTranscript)throw runtimeError('DSHT_NATIVE_REPLY','原Story transcript缺失');
          const storyProps={sessionId,row,transcript:{floorCount:unifiedStoryTranscript.floorCount,revision:unifiedStoryTranscript.revision},
            view:storyView,storyView,helperView:storyView,latest:row===latest};
          surfaces.push({surfaceId,kind:'story',content:{storyProps,bodyEditTarget,scriptLayer:originalStoryScriptLayer(storyProps)}});
          messages[surfaceId]={kind:'frame',url:url(surfaceId),title:'第三作品消息显示'};
          continue;
        }
        const parts = projection.parts ?? (projection.mode === 'html' ? [{ kind: 'html', content: projection.text }]
          : projection.mode === 'markdown' ? [{ kind: 'markdown', text: projection.text }] : null);
        if (!parts) throw runtimeError('DSHT_NATIVE_REPLY', '原生rich投影缺少parts');
        const helperMessageId = Number.isSafeInteger(row.absoluteIndex) && row.absoluteIndex >= 0 ? row.absoluteIndex
          : view.tavernHelper?.turnMessageIds?.[String(projection.turn)];
        const scriptLayer = !row.streaming && view.tavernRuntimePolicy?.trustedCardMode === true && Number.isSafeInteger(helperMessageId)
          ? { sessionId, messageId: helperMessageId } : null;
        surfaces.push({ surfaceId, content: { bodyEditTarget, projection: { ...projection, parts }, streaming: row.streaming === true, helperContext: view.tavernHelper, sessionId, turn: projection.turn,
          scriptLayer,
          frameSizing: view.tavernRuntimePolicy?.frameSizing, trustedCardMode: view.tavernRuntimePolicy?.trustedCardMode === true } });
        messages[surfaceId] = { kind: 'frame', url: url(surfaceId), title: '第三作品消息显示' };
      }
      const status = await transport.render('status', active);
      const layers = [];
      const stagePreference = cardStage && status.cardStagePreference?.key === workId ? status.cardStagePreference : null;
      if (cardStage && stagePreference && !stagePreference.disabled) {
        if (!Array.isArray(cardStage.regions) || !cardStage.regions.length || new Set(cardStage.regions).size !== cardStage.regions.length ||
            cardStage.regions.some(region => !['backdrop', 'hud', 'takeover'].includes(region))) throw runtimeError('DSHT_NATIVE_REPLY', '原舞台区域无效');
        const { unifiedStoryRows, unifiedStoryTranscript, ...stageView } = view;
        for (const region of cardStage.regions) {
          const surfaceId = `@native-card-stage:${region}`;
          surfaces.push({ surfaceId, kind: 'cardStage', ownerKey: JSON.stringify([region, cardStage.revision, cardStage.html, cardStage.theme]),
            content: { region, stage: cardStage, sessionId, view: stageView } });
          layers.push({ layerId: surfaceId, placement: region, surface: { kind: 'frame', url: url(surfaceId), title: '原作品场景' },
            ...(region === 'hud' && cardStage.hudWidth ? { hudWidth: cardStage.hudWidth } : {}),
            ...(region === 'takeover' ? { exitActionId: 'card-stage:disable' } : {}) });
        }
      }
      const diagnostics = status.execution?.diagnostics ?? [];
      const executionError = status.execution?.error;
      const reported = executionError && !diagnostics.some(item => item.message === executionError.message)
        ? [...diagnostics, { source: '原作品脚本运行', code: executionError.code, message: executionError.message }] : diagnostics;
      let surface = null;
      if (view.tavernStatusViews?.length || reported.length) {
        const surfaceId = '@native-status';
        const parts = (view.tavernStatusViews ?? []).map(panel => {
          if (!panel.viewId || typeof panel.content !== 'string') throw runtimeError('DSHT_NATIVE_REPLY', '原生状态面板身份／内容缺失');
          return { kind: 'html', content: panel.content, runtimeProps: { panelId: panel.viewId,
            turn: Math.max(1, Number(panel.targetTurn) || 1), partIndex: Math.max(0, Number(panel.sourcePartIndex) || 0),
            persistent: true, observeMvuView: false, runtimeReporting: true } };
        });
        for (const item of reported) parts.push({ kind: 'html', content: diagnosticContent(item), runtimeProps: {
          panelId: `native-script-diagnostic:${item.id ?? item.source}`, turn: 1,
          persistent: true, observeMvuView: false, runtimeReporting: false } });
        surfaces.push({ surfaceId, content: { projection: { mode: 'rich', parts }, sessionId,
          helperContext: view.tavernHelper, frameSizing: view.tavernRuntimePolicy?.frameSizing,
          trustedCardMode: view.tavernRuntimePolicy?.trustedCardMode === true } });
        surface = { kind: 'frame', url: url(surfaceId), title: '作品原生状态面板' };
      }
      const result = await transport.render('reconcile', { ...active, surfaces });
      for (const [surfaceId, descriptor] of Object.entries(messages)) descriptor.url = url(surfaceId, result.versions[surfaceId]);
      if (surface) surface.url = url('@native-status', result.versions['@native-status']);
      if (execution) execution.url = url('@native-execution', result.versions['@native-execution']);
      for (const layer of layers) layer.surface.url = url(layer.layerId, result.versions[layer.layerId]);
      const { draft } = status;
      editTargets = nextEditTargets;
      return { revision: JSON.stringify([result.revision, result.ready, draft, status.execution, stagePreference]), readiness: result.ready ? 'ready' : 'mounting', messages, surface, execution,
        ...(nativeStory && status.execution?.presentation?.active ? {executionPresentation:{kind:'takeover',exitActionId:'native-execution:exit'}} : {}),
        ...(cardStage ? { layers } : {}),
        ...(status.execution ? { analysis: status.execution } : {}),
        ...(draft ? { pendingAction: { text: draft } } : {}),
        actions: [...[...editTargets].map(([actionId,target])=>({actionId,label:target.role==='user'?'编辑第'+(target.messageIndex+1)+'条输入':'编辑第'+(target.messageIndex+1)+'条回复'})), ...(nativeStory && status.execution?.presentation?.active ? [{actionId:'native-execution:exit',label:'返回文字模式'}] : []), ...(draft ? [{ actionId: 'discard-pending-action', label: '清除作品暂存行动' }] : []),
          ...(stagePreference ? [{ actionId: stagePreference.disabled ? 'card-stage:enable' : 'card-stage:disable',
            label: stagePreference.disabled ? '开启作品舞台' : cardStage.regions.includes('takeover') ? '文字模式' : '关闭作品舞台' }] : []),
          ...(native.state.running || native.opening.projections?.values?.conversationContinuation == null ? [] : [{ actionId: 'continue-failed', label: '继续原失败回合' }])] };
    },
    beforeSubmit: identity => transport.render('beforeSubmit', requireActive(identity)),
    beforeOpeningCommit: identity => transport.render('freezeOpening', requireActive(identity)),
    resumeOpening: identity => transport.render('resumeOpening', requireActive(identity)),
    async nextOpeningCommand(identity) { return (await transport.render('openingState', requireActive(identity))).command; },
    resolveOpeningCommand,
    clearOpeningCommand: (identity, requestId) => transport.render('clearOpening', { ...requireActive(identity), requestId }),
    abandonOpening: identity => transport.render('abandonOpening', requireActive(identity)),
    async prepareClose(identity) {
      const current = requireActive(identity);
      if ((await transport.render('status', current)).draft) throw runtimeError('DSHT_PENDING_ACTION', '作品仍有暂存行动，请先发送或明确清除');
      return transport.render('prepareClose', current);
    },
    resume: identity => transport.render('resume', requireActive(identity)),
    clearPending: (identity, expected) => transport.render('clearDraft', { ...requireActive(identity), expected }),
    async detach(identity) {
      const result = await transport.render('detach', requireActive(identity));
      if (result?.status === 'closed') { active.closed = true; preparation = null; }
      return result;
    },
    releaseClosed() { if (active?.closed) active = null; },
    async resolveAction({ actionId, payload, ...identity }) {
      requireActive(identity);
      if(nativeStory && editTargets.has(actionId) && (payload==null||!Object.keys(payload).length))return {kind:'body-edit-open',target:editTargets.get(actionId)};
      if(nativeStory && actionId==='native-execution:exit' && (payload==null||!Object.keys(payload).length)){const state=(await transport.render('status',requireActive(identity))).execution?.presentation;return state?.active?{kind:'execution-exit',presentationRevision:state.revision}:null;}
      if (actionId === 'start-native-opening' && (payload == null || !Object.keys(payload).length)) {
        if (!active.pendingOpening) return null;
        const state = await transport.render('openingState', active);
        const selected = preparation?.openings?.find(row => row.id === (state.selectedId ?? state.ownerId));
        if (selected?.openingPreview && !state.command) return { kind: 'opening', openingId: selected.id, interactive: false };
        return null;
      }
      if (actionId === 'discard-pending-action' && (await transport.render('status', active)).draft) return { kind: 'discard-pending' };
      if (['card-stage:enable', 'card-stage:disable'].includes(actionId) && (payload == null || !Object.keys(payload).length)) {
        const preference = (await transport.render('status', active)).cardStagePreference;
        if (preference?.key === identity.workId) return { kind: 'card-stage-preference', disabled: actionId === 'card-stage:disable' };
      }
      const opening = preparation?.openings?.find(row => `opening:${row.id}` === actionId);
      if (!active.pendingOpening || !opening || payload != null && Object.keys(payload).length) return null;
      return { kind: 'opening', openingId: opening.id, interactive: Boolean(opening.openingPreview) };
    },
    async executeAction({ runtime, resolved, workId, sessionId, requestId }) {
      if(resolved.kind==='body-edit-open')return transport.render('openBodyEditor',{...requireActive({workId,sessionId}),target:resolved.target});
      if(resolved.kind==='execution-exit')return transport.render('executionExit',{...requireActive({workId,sessionId}),presentationRevision:resolved.presentationRevision});
      if (resolved.kind === 'discard-pending') {
        const { draft } = await transport.render('status', active);
        await transport.render('clearDraft', { ...active, expected: draft });
        return { accepted: true };
      }
      if (resolved.kind === 'card-stage-preference') return transport.render('setCardStagePreference', { ...requireActive({ workId, sessionId }), disabled: resolved.disabled });
      if (resolved.kind === 'opening-command') {
        const command = resolved.command;
        // The exact reserved Session can already be committed after a lost
        // start reply. Recover that binding without requiring a now-expired
        // private preview draft or re-running opening preparation.
        if (!await runtime.verify({ workId, sessionId })) await runtime.start({ workId, sessionId, openingId: command.openingId,
          preparationId: command.preparationId, userName: command.userName });
        const text = String(command.text).replace(/{{\s*user\s*}}/gi, () => String(command.userName || '你'))
          .replace(/{{\s*char\s*}}/gi, () => String(command.characterName || '角色'));
        return { accepted: true, initialInput: { requestId: `${requestId}:initial`, text } };
      }
      if (resolved.kind !== 'opening') throw runtimeError('DSHT_ACTION_UNSUPPORTED', '未知作品操作');
      if (resolved.interactive) {
        await transport.render('selectOpening', { ...active, openingId: resolved.openingId, allowedIds: preparation.openings.map(row => row.id) });
        return { accepted: true, openingCompleted: false };
      }
      await runtime.start({ workId, sessionId, openingId: resolved.openingId,
        preparationId: preparation?.preparationId || '', userName: preparation?.defaultPlayerName });
      return { accepted: true };
    },
  };
}

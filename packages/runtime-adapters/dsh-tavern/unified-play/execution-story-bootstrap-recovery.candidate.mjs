import { createWorkScriptHost } from './script-host.mjs';
import { createExecutionWorkDom } from './work-dom.mjs';
import {createBodyEditorExecutionPresentation} from './body-editor-presentation.candidate.mjs';

/** One retained work-only execution document per native session. The official
 * module owns scripts, leases, events, transactions and receipt recovery. */
export async function mountWorkExecution({ window: host, root, runtime, call, identity, pollMs = 200, createRuntime, peerWindows, galWork }) {
  if (galWork && typeof galWork.mount !== 'function') throw new TypeError('DSHT_GAL_EXECUTION_INPUT');
  let value, stopped = false, timer, handling = false, prepared = false, frozen = false;
  let execution, scripts, galOwner, signalConnected = false, signalRevision = null;
  const listeners = new Set(), inFlight = new Set(), failures = new Map();
  const status = host.document.createElement('p'); status.setAttribute('role', 'status'); root.append(status);
  const retry = host.document.createElement('button'); retry.type = 'button'; retry.textContent = '重新加载原 MVU'; retry.hidden = true; root.append(retry);
  const bridge = (method, input = {}) => call(`render:${method}`, { ...identity, ...input });
  const controls = new Set(['claimTavernScriptWork', 'startTavernScriptWork', 'getTavernScriptWorkState',
    'completeTavernHelperEvent', 'heartbeatTavernScriptRuntime', 'releaseTavernHelperRuntime']);
  async function track(task, key, recoverable = false) {
    inFlight.add(task);
    try { const result = await task; failures.delete(key); return result; }
    catch (error) { if (!recoverable) failures.set(key, error); throw error; }
    finally { inFlight.delete(task); }
  }
  async function rpc(method, args = {}, sessionId, options = {}) {
    sessionId ??= args.sessionId ?? (['getFrameStorage', 'updateFrameStorage'].includes(method) ? identity.sessionId : undefined);
    if (sessionId !== identity.sessionId) throw new Error('DSHT_VIEW_IDENTITY');
    if (frozen && method !== 'releaseTavernHelperRuntime') {
      const error = Object.assign(new Error('原脚本正在保存关闭'), { code: 'DSHT_CLOSING' });
      if (!controls.has(method)) failures.set(JSON.stringify([method, args]), error);
      throw error;
    }
    return track(call('workRpc', { ...identity, method, args, sessionId, ...options }),
      JSON.stringify([method, args]), controls.has(method));
  }
  if (!galWork) runtime.configureFrameRuntime({ rpc });
  const attached = await bridge('attach');
  identity = { ...identity, sessionId: attached.sessionId, surfaceVersion: attached.surfaceVersion };
  if (galWork) {
    let departed=false;
    const bootstrapController=new host.AbortController();
    const leaving=()=>{departed=true;bootstrapController.abort(Object.assign(new Error('原Execution初始化文档已离开'),{code:'DSHT_DOCUMENT_LEFT'}));};host.addEventListener('pagehide',leaving,{once:true});
    try {
    galOwner = await galWork.mount({ window: host, root, identity, call, bridge, track,
      beforeRuntime: async()=>{if(departed)throw Object.assign(new Error('原Execution初始化文档已离开'),{code:'DSHT_DOCUMENT_LEFT'});await bridge('startDocumentRuntime',{signal:bootstrapController.signal});},
      report: error => { status.hidden = false; status.textContent = (error.code || 'DSHT_GAL') + ': ' + error.message; } });
    if (!galOwner?.runtime || ['prepare', 'resume', 'retire', 'getSnapshot', 'getError'].some(key => typeof galOwner[key] !== 'function'))
      throw new TypeError('DSHT_GAL_EXECUTION_OWNER');
    runtime = galOwner.runtime;
    } catch(error) {
      while(inFlight.size)await Promise.allSettled([...inFlight]);
      if(!error.cleanupError && !(error instanceof AggregateError))try{await bridge('abortInitialization',{error:{code:error.code||'DSHT_STORY',message:error.message,...(Number.isInteger(error.status)?{status:error.status}:{}),...(typeof error.retryable==='boolean'?{retryable:error.retryable}:{})}});}catch(abortError){error.abortError=abortError;}
      throw error;
    } finally {host.removeEventListener('pagehide',leaving);}
  }
  const presentation = galOwner ? createBodyEditorExecutionPresentation({window:host,runtime,sessionId:identity.sessionId,documentId:identity.documentId,editor:galOwner.getBodyEditor()}) : null;
  const releaseStorage = galOwner ? null : runtime.installFrameStorageBridge(host);
  const workDom = createExecutionWorkDom({ window: host, identity, ...(peerWindows ? { windows: peerWindows } : {}) });
  let domReady = false;
  const signals = { subscribe(sessionId, kind, listener, onError, onConnect) {
    if (sessionId !== identity.sessionId || kind !== 'runtime-work') throw new Error('DSHT_VIEW_IDENTITY');
    const item = { listener, onError, onConnect }; listeners.add(item);
    if (signalConnected) queueMicrotask(() => { if (listeners.has(item)) onConnect?.(); });
    return () => listeners.delete(item);
  } };
  function errorNow() {
    const inspection = execution.inspect().runtime;
    const galError = galOwner?.getError(); if (galError) return galError;
    if (failures.size) return failures.values().next().value;
    if (inspection?.initializationError) return Object.assign(new Error(String(inspection.initializationError)), { code: 'DSHT_SCRIPT_INITIALIZATION' });
    if (['failed', 'error', 'companion-timeout'].includes(inspection?.mvuLoadState?.phase)) {
      return Object.assign(new Error(inspection.mvuLoadState.error || '原MVU初始化尚未完成'), { code: 'DSHT_MVU_LOAD' });
    }
    return null;
  }
  async function publish() {
    if (stopped || !value) return;
    const inspection = execution.inspect(), error = errorNow();
    const hasScripts = value.content.view.tavernHelperScripts?.length || value.content.view.tavernMvuRuntime?.owner === 'official';
    const busy = inspection.busy || inspection.runtime?.busy;
    const ready = !error && !busy && signalConnected && (!galOwner || galOwner.getSnapshot().state === 'open' && galOwner.getSnapshot().publicationsReady !== false) && domReady && (!hasScripts || runtime.tavernScriptRuntimeReady(inspection.runtime));
    const state = error ? 'error' : busy || !ready ? 'running' : 'idle';
    status.textContent = error ? `${error.code || 'DSHT_SCRIPT'}: ${error.message}` : ready ? '' : '正在等待原作品脚本就绪…';
    status.setAttribute('role', error ? 'alert' : 'status'); status.hidden = ready;
    retry.hidden = inspection.runtime?.mvuLoadState?.canRetry !== true;
    workDom.setRuntimeReady(ready && !prepared);
    await bridge('executionState', { state, ...(presentation?{presentation:presentation.inspect()}:{}), ...(error ? { error: { code: error.code || 'DSHT_SCRIPT', message: error.message } } : {}),
      ...(runtime.tavernErrorHub ? { diagnostics: runtime.tavernErrorHub.getSnapshot() } : {}) });
    if (value.content.view.cardStage?.html) {
      const key = runtime.cardStageKey(value.content.view);
      await bridge('cardStagePreference', { key, disabled: runtime.cardStagePrefs.disabled(key) });
    }
    if (ready && !prepared) await bridge('ready', { value });
  }
  const report = error => { status.hidden = false; status.textContent = `${error.code || 'DSHT_SCRIPT'}: ${error.message}`; };
  scripts = createWorkScriptHost({ window: host, runtime, rpc, bridge, sessionId: identity.sessionId, track, report });
  galOwner?.bindScriptHost?.(scripts);
  execution = runtime.createTavernScriptExecutionModule({ window: host, rpc, signals,
    ...(createRuntime ? { createRuntime } : {}), canRunWork: () => domReady && workDom.isReady() && (!galOwner || galOwner.getSnapshot().publicationsReady !== false), executeSlash: (line, id) => scripts.execute(line, id),
    invalidate: () => {}, onIdle: () => { publish().catch(report); },
    onMvuLoadState: () => { if (execution) publish().catch(report); } });
  const triggerButton = (sessionId, scriptId, name) => {
    if (sessionId !== identity.sessionId || prepared) return Promise.reject(new Error('DSHT_VIEW_IDENTITY'));
    return track(execution.triggerButton(scriptId, name), `script-button:${scriptId}:${name}`);
  };
  host.__dshTavernSelectedSessionId = identity.sessionId;
  host.__dshTavernTriggerScriptButton = triggerButton;
  retry.onclick = () => { execution.retryMvuLoad(); publish().catch(report); };
  function update(next, force = false) {
    if (!force && JSON.stringify(value) === JSON.stringify(next)) return;
    if (next.kind !== 'execution' || next.content.sessionId !== identity.sessionId) throw new Error('DSHT_VIEW_IDENTITY');
    value = next; if (domReady) execution.sync(identity.sessionId, next.content.view);
  }
  async function refreshSignals() {
    const next = await bridge('signalPoll');
    if (next.error) {
      signalConnected = false; signalRevision = null;
      for (const item of listeners) item.onError?.(Object.assign(new Error(next.error.message), { code: next.error.code }));
      throw Object.assign(new Error(next.error.message), { code: next.error.code });
    }
    const connected = !signalConnected && next.connected;
    signalConnected = next.connected;
    if (connected) for (const item of [...listeners]) item.onConnect?.();
    if (next.revision !== signalRevision) {
      signalRevision = next.revision;
      for (const signal of next.signals) for (const item of [...listeners]) item.listener(signal);
    }
  }
  async function drain() {
    while (inFlight.size) await Promise.allSettled([...inFlight]);
    if (failures.size) throw failures.values().next().value;
  }
  async function command(command) {
    if(command.kind==='bodyEditOpen'){await galOwner.openBodyEditor(command.target);await publish();return;}
    if(command.kind==='executionExit'){if(!presentation)throw new Error('DSHT_PRESENTATION_UNAVAILABLE');await presentation.exit(command.presentationRevision);await publish();return;}
    if (command.kind === 'cardStagePreference') {
      if (prepared || command.key !== runtime.cardStageKey(value.content.view)) throw new Error('DSHT_VIEW_IDENTITY');
      runtime.cardStagePrefs.set(command.key, command.disabled);
      await bridge('cardStagePreference', { key: command.key, disabled: runtime.cardStagePrefs.disabled(command.key) });
      return;
    }
    if (command.kind === 'resume' || command.kind === 'resumeRetire') {
      if (galOwner && galOwner.getSnapshot().state !== 'open') await galOwner.resume();
      prepared = frozen = false; domReady = false; root.inert = false; execution.resumeAfterSave(); return;
    }
    if (command.kind === 'retire' || galOwner && command.kind === 'detach') { if (!prepared) throw new Error('DSHT_RETIRE_NOT_SAVED'); return; }
    workDom.setRuntimeReady(false);
    execution.pauseForSave();
    root.inert = true;
    try {
      if (galOwner) {
        await execution.flushForSave();
        const closing = ['prepareClose', 'prepareRetire'].includes(command.kind);
        if (closing) { await presentation?.closeForSave(); await execution.releaseForSave(); }
        await galOwner.prepare(command.kind);
        await drain();
        if (closing) { frozen = prepared = true; }
        else { await galOwner.resume(); execution.resumeAfterSave(); root.inert = false; }
      } else {
      await execution.flushForSave();
      await runtime.flushFrameStorage(); await drain();
      if (command.kind === 'prepareClose' || command.kind === 'detach' || command.kind === 'prepareRetire') {
        frozen = true;
        // Unlike original fire-and-forget dispose, explicitly await release
        // before Session flush. Keep the sandbox intact until native detach ACK.
        await execution.releaseForSave(); await drain(); prepared = true;
      } else { execution.resumeAfterSave(); root.inert = false; }
      }
    } catch (error) {
      if (galOwner && ['prepared', 'save-failed'].includes(galOwner.getSnapshot().state)) {
        try { await galOwner.resume(); }
        catch (resumeError) { error.resumeError = { code: resumeError.code, message: resumeError.message }; }
      }
      if (!galOwner || galOwner.getSnapshot().state === 'open') {
        prepared = frozen = false; root.inert = false; execution.resumeAfterSave();
      } else { prepared = false; frozen = true; root.inert = true; }
      throw error;
    }
  }
  function dispose(saved = false) {
    if (galOwner && !saved) throw new Error('DSHT_RETIRE_NOT_SAVED');
    presentation?.dispose();
    stopped = true; host.clearTimeout(timer); scripts.stop(); listeners.clear(); workDom.setRuntimeReady(false);
    // Keep approved peer documents reachable until the original runtime has
    // removed callbacks belonging to its retiring Helper Function realm.
    try { if (saved) execution.disposeAfterSave(); else execution.dispose(); }
    finally { workDom.dispose(); }
    if (host.__dshTavernTriggerScriptButton === triggerButton) delete host.__dshTavernTriggerScriptButton;
    if (host.__dshTavernSelectedSessionId === identity.sessionId) delete host.__dshTavernSelectedSessionId;
    return galOwner ? galOwner.retire() : releaseStorage?.();
  }
  async function poll() {
    if (stopped || handling) return;
    try {
      const next = await bridge('poll');
      if (!prepared && !next.command) {
        const wasReady = domReady;
        if(galOwner?.refreshPublications)await galOwner.refreshPublications();
        domReady = workDom.refresh(await bridge('domPeers'));
        await refreshSignals(); await scripts.refresh(); update(next.value, domReady !== wasReady); await publish();
      }
      if (next.command) {
        handling = true;
        try {
          await command(next.command);
          const retiring = next.command.kind === 'detach' || next.command.kind === 'retire';
          if (galOwner && retiring) { await dispose(true); root.replaceChildren(); }
          await bridge('acknowledge', { commandId: next.command.id });
          if (!galOwner && retiring) { await dispose(true); root.replaceChildren(); }
        } catch (error) {
          if (!galOwner || !stopped && galOwner.getSnapshot().state === 'open') {
            prepared = frozen = false; root.inert = false; execution.resumeAfterSave();
          } else { frozen = true; root.inert = true; }
          report(error);
          await bridge('acknowledge', { commandId: next.command.id, error: { code: error.code || 'DSHT_SCRIPT_SAVE', message: error.message } });
        } finally { handling = false; }
      }
    } catch (error) {
      report(error);
      try { await bridge('executionState', { state: 'error', error: { code: error.code || 'DSHT_SCRIPT', message: error.message } }); } catch (_) {}
    } finally { if (!stopped) timer = host.setTimeout(poll, pollMs); }
  }
  value = attached.value;
  try { if(galOwner?.refreshPublications)await galOwner.refreshPublications(); domReady = workDom.refresh(await bridge('domPeers')); update(attached.value, true); await refreshSignals(); await publish(); }
  catch (error) { report(error); await bridge('executionState', { state: 'error', error: { code: error.code || 'DSHT_SCRIPT_SIGNAL', message: error.message } }); }
  timer = host.setTimeout(poll, pollMs);
  return { poll, snapshot: () => ({ value, prepared, inspection: execution.inspect(), ...(galOwner ? { gal: galOwner.getSnapshot() } : {}) }), dispose };
}

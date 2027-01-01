import { createWorkScriptHost } from './script-host.mjs';

const placements = new Set(['backdrop', 'hud', 'takeover']);
function validLayout(data) {
  return data?.type === 'runtime-surface-layout' && ['width', 'height'].every(key => Number.isFinite(data[key]) && data[key] >= 0) &&
    data.column && ['left', 'right', 'top', 'bottom'].every(key => Number.isFinite(data.column[key])) &&
    ['light', 'dark'].includes(data.scheme) && typeof data.visible === 'boolean' && typeof data.reducedMotion === 'boolean';
}

/** One actual original CardStage region. Shared shell owns only placement. */
export async function mountCardStageSurface({ window: host, root, runtime, call, identity, parentOrigin, pollMs = 200 }) {
  if (!parentOrigin || new URL(parentOrigin).origin !== parentOrigin) throw new Error('DSHT_PARENT_ORIGIN');
  const bridge = (method, input = {}) => call(`render:${method}`, { ...identity, ...input });
  let value, controller, compiledContent, sourceKey, layout, timer, stopped = false, prepared = false, handling = false;
  const inFlight = new Set(), failures = new Map(), readyTokens = new Set();
  const status = host.document.createElement('p'); status.setAttribute('role', 'alert'); status.hidden = true; root.before(status);
  const frameStyle = host.document.createElement('style');
  frameStyle.textContent = '.dsh-card-stage-frame{position:absolute;inset:0;width:100%;height:100%;border:0;background:transparent;color-scheme:normal}.dsh-card-stage-frame.pending{opacity:0}[data-native-stage-region="hud"] .dsh-card-stage-frame{position:static;display:block;height:100%}';
  root.append(frameStyle); root.style.position = 'relative'; root.style.width = '100%';
  const report = error => { status.hidden = false; status.textContent = `${error.code || 'DSHT_CARD_STAGE'}: ${error.message}`; };
  async function track(task, key) {
    inFlight.add(task);
    try { const result = await task; failures.delete(key); return result; }
    catch (error) { failures.set(key, error); report(error); throw error; }
    finally { inFlight.delete(task); }
  }
  async function rpc(method, args = {}, sessionId) {
    sessionId ??= args.sessionId ?? (['getFrameStorage', 'updateFrameStorage'].includes(method) ? identity.sessionId : undefined);
    if (sessionId !== identity.sessionId) throw new Error('DSHT_VIEW_IDENTITY');
    if (prepared) {
      const error = Object.assign(new Error('作品场景正在保存关闭'), { code: 'DSHT_CLOSING' });
      failures.set(JSON.stringify([method, args]), error); report(error); throw error;
    }
    return track(call('workRpc', { ...identity, method, args, sessionId }), JSON.stringify([method, args]));
  }
  runtime.configureFrameRuntime({ rpc });
  const attached = await bridge('attach'); identity = { ...identity, sessionId: attached.sessionId };
  const releaseStorage = runtime.installFrameStorageBridge(host);
  const scripts = createWorkScriptHost({ window: host, runtime, rpc, bridge, sessionId: identity.sessionId, track, report });
  function stageHost(view) {
    return { scheme: layout?.scheme ?? 'light', reducedMotion: layout?.reducedMotion ?? false, visible: layout?.visible ?? true,
      busy: Boolean(view?.activity?.busy), turn: Math.max(0, Number(view?.latestAssistantTurn) || 0),
      playerName: String(view?.playerName || ''), layout: layout ? { width: layout.width, height: layout.height, column: layout.column } : null };
  }
  function postHost() { if (value && controller) controller.post({ type: 'dsh-card-stage-host', host: stageHost(value.content.view) }); }
  function resize(height) {
    if (value?.content.region === 'hud') host.parent.postMessage({ type: 'runtime-surface-resize', height: Math.max(0, Number(height) || 0) }, parentOrigin);
  }
  async function ready() {
    if (!value || !layout || !controller || prepared) return;
    const snapshot = controller.snapshot();
    if (!snapshot.pendingDocument && snapshot.visibleDocument && readyTokens.has(snapshot.visibleDocument.token)) await bridge('ready', { value });
  }
  function receive(event) {
    if (event.source === host.parent && event.origin === parentOrigin && validLayout(event.data)) {
      layout = event.data; postHost(); ready().catch(report); return;
    }
    if (event.data?.type === 'dsh-tavern-frame-ready' && controller?.acceptsReady(event.source, event.data.token)) {
      readyTokens.add(event.data.token);
      queueMicrotask(() => { postHost(); ready().catch(report); });
    }
  }
  host.addEventListener('message', receive);
  async function drain() { while (inFlight.size) await Promise.allSettled([...inFlight]); if (failures.size) throw failures.values().next().value; }
  async function update(next) {
    const content = next?.content;
    if (next?.kind !== 'cardStage' || content?.sessionId !== identity.sessionId || !placements.has(content.region) || typeof content.stage?.html !== 'string') throw new Error('DSHT_CARD_STAGE_IDENTITY');
    const key = JSON.stringify([content.region, content.stage.revision, content.stage.html, content.stage.theme]);
    if (controller && key !== sourceKey) {
      root.inert = true;
      try { await controller.flushRuntime(); await runtime.flushFrameStorage(); await drain(); }
      catch (error) { root.inert = prepared; throw error; }
      controller.dispose(); controller = null; readyTokens.clear();
    }
    value = next;
    root.dataset.nativeStageRegion = content.region; root.style.height = content.region === 'hud' ? 'auto' : '100%';
    if (!controller) {
      compiledContent = runtime.buildCardStageContent(content.stage, content.region, stageHost(content.view));
      const props = runtime.cardStageFrameProps(content.region, compiledContent, identity.sessionId, content.view, scripts.execute);
      controller = runtime.mountCardStageRegion(root, props, { window: host, rpc, executeSlash: scripts.execute });
      sourceKey = key;
      controller.onHeight(resize);
    } else {
      // Original CardStage keeps the compiled region source across ordinary
      // view/layout updates; send latest helper context without remounting.
      const props = runtime.cardStageFrameProps(content.region, compiledContent, identity.sessionId, content.view, scripts.execute);
      controller.update(props);
    }
    root.inert = prepared; postHost(); await ready();
  }
  async function command(command) {
    if (['resume', 'resumeRetire'].includes(command.kind)) { prepared = false; root.inert = false; return; }
    if (command.kind === 'retire') { if (!prepared) throw new Error('DSHT_RETIRE_NOT_SAVED'); return; }
    root.inert = true;
    try {
      if (command.kind === 'beforeSubmit' && value.content.region === 'takeover') await runtime.flushTavernSessionFramesBeforeGenerate(identity.sessionId);
      await controller?.flushRuntime(); await runtime.flushFrameStorage(); await drain();
      prepared = ['prepareClose', 'prepareRetire', 'detach'].includes(command.kind);
    } finally { root.inert = prepared; }
  }
  async function dispose() {
    stopped = true; host.clearTimeout(timer); host.removeEventListener('message', receive);
    scripts.stop(); controller?.dispose(); frameStyle.remove(); return releaseStorage?.();
  }
  async function poll() {
    if (stopped || handling) return;
    try {
      const next = await bridge('poll');
      await scripts.refresh();
      if (!next.command) { await update(next.value); if (!prepared) await ready(); }
      else {
        handling = true;
        try {
          await command(next.command); await bridge('acknowledge', { commandId: next.command.id });
          if (['retire', 'detach'].includes(next.command.kind)) { await dispose(); root.replaceChildren(); }
        } catch (error) { prepared = false; root.inert = false; report(error); await bridge('acknowledge', {
          commandId: next.command.id, error: { code: error.code || 'DSHT_CARD_STAGE_SAVE', message: error.message } }); }
        finally { handling = false; }
      }
    } catch (error) { report(error); await bridge('fail', { error: { code: error.code || 'DSHT_CARD_STAGE', message: error.message } }); }
    finally { if (!stopped) timer = host.setTimeout(poll, pollMs); }
  }
  try { await update(attached.value); await scripts.refresh(); }
  catch (error) { await dispose(); throw error; }
  host.parent.postMessage({ type: 'runtime-surface-layout-request' }, parentOrigin);
  timer = host.setTimeout(poll, pollMs);
  return { poll, dispose, snapshot: () => ({ value, prepared, layout, frame: controller?.snapshot() }) };
}

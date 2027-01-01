import { createGalRpcChannel } from './gal-rpc-channel.mjs';
import { createGalRemoteConnection } from './gal-remote-client.mjs';
import { createGalSessionServices } from './gal-session-services.mjs';
import { mountNativeGalHost } from './gal-client.mjs';
import { createNativeConversationReadHooks } from './native-conversation-client.mjs';

/** Compose one native Gal work document. The caller owns an already-attached
 * Session, native RPC admission, real pack services and native save/detach.
 * This owner never creates/activates a Session or replaces the stage engine. */
export async function mountGalWorkDocument({ window: host, root, sessionId, rpc, readNative,
  modules, transport, bindings, report, packLifetime, workbench, publications, beforeRuntime }) {
  if (root?.ownerDocument !== host?.document || !sessionId || typeof report !== 'function' ||
      typeof rpc !== 'function' || typeof readNative !== 'function')
    throw new TypeError('DSHT_GAL_WORK_INPUT');
  if (packLifetime && ['quiesce', 'resume', 'retire', 'retryCleanup', 'getSnapshot'].some(name =>
    typeof packLifetime[name] !== 'function')) throw new TypeError('DSHT_GAL_PACK_LIFETIME_INPUT');
  // Native follow can outlive getSession's HTTP result and hold the original
  // native read lease. Keep it in the same save barrier, never a native endpoint.
  const nativeRead = Symbol('native-session-follow');
  if(workbench&&(!packLifetime||typeof workbench.mount!=='function'))throw new TypeError('DSHT_GAL_WORKBENCH_INPUT');
  const channel = createGalRpcChannel({ sessionId, report, serialFrameStorage: true, scopedWriteJobs: !!workbench,
    revocableReadMethods: ['getSession', 'syncSession', 'getStageSfxTestTrack', nativeRead], rpc: (method, args, target, request) =>
    method === nativeRead ? readNative(request) : rpc(method, args, target, request) });
  let remote, inputs, native, stage, panel, publication, releaseStorage, state = 'starting', preparation, retirement;
  let resumeStage = false, preparationKind, stageStopped = false, stageCleanupFailure;
  const originalInert = host.document.documentElement.inert;
  const notify = error => { try { report(error); } catch {} };
  const storageFailure = () => channel.getSnapshot().failures.find(entry =>
    ['getFrameStorage', 'updateFrameStorage'].includes(entry.method))?.error ?? new Error('DSHT_FRAME_STORAGE_NOT_SAVED');
  const storageChanged = () => new Error('DSHT_GAL_STORAGE_CHANGED');
  function freeze(on) { host.document.documentElement.inert = on ? true : originalInert; }
  function mountStage() {
    // stageSessionInputs only supplies the original closures; reading assets'
    // service does not create/activate another Session or resource owner.
    const stopFeed = packLifetime && typeof native.notifyPackChange === 'function'
      ? native.stageSessionInputs(inputs.context).assets.service().subscribe(native.notifyPackChange) : undefined;
    let mounted, disposed = false;
    try {
      mounted = mountNativeGalHost({ window: host, root, runtime: native, plugin: modules.plugin,
        React: modules.React, ReactDOM: modules.ReactDOM, context: inputs.context, sessionId, report: notify,
        choiceProps: createNativeConversationReadHooks({React:modules.React,source:inputs.native}) });
    } catch (error) {
      try { stopFeed?.(); } catch (cleanup) { throw new AggregateError([error, cleanup], 'DSHT_GAL_PACK_FEED_STARTUP'); }
      throw error;
    }
    if (!stopFeed) return mounted; // Existing hosts without this seam keep their original contract.
    return { ...mounted, dispose() {
      if (disposed) return;
      disposed = true;
      const errors = [];
      for (const action of [() => mounted.dispose(), stopFeed]) {
        try { action(); } catch (error) { errors.push(error); }
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length) throw new AggregateError(errors, 'DSHT_GAL_PACK_FEED_DISPOSE');
    } };
  }
  async function drainPack() {
    const result = await packLifetime.quiesce();
    if (result.failures.length) throw result.failures[0].error;
  }
  async function cleanup() {
    const errors = [];
    for (const action of [async()=>{if(publication){await publication.prepare('prepareClose');publication.retire();}}, async()=>{if(panel){await panel.prepare('prepareClose');panel.retire();}}, () => stage?.dispose(), () => inputs?.dispose(),
      async () => { if (releaseStorage && await releaseStorage() !== true)
        throw storageFailure(); }, () => remote?.dispose()]) {
      try { await action(); } catch (error) { errors.push(error); notify(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'DSHT_GAL_WORK_CLEANUP');
  }
  function resume() {
    if (!['prepared', 'save-failed'].includes(state)) throw new Error('DSHT_GAL_WORK_NOT_PREPARED');
    if (packLifetime) return resumePacked();
    channel.resume(); state = 'open'; preparation = undefined; preparationKind = undefined; freeze(false);
    if (resumeStage) stage.enter();
    resumeStage = false;
  }
  async function resumePacked() {
    state = 'resuming';
    try {
      channel.resume(); packLifetime.resume();
      // Only the frontend plugin was stopped. Keep the original factory,
      // Session/Conversation, Remote, storage queue/grants and pack port.
      if (stageStopped) { stage = mountStage(); stageStopped = false; }
      panel?.resume();
      publication?.resume();
      state = 'open'; preparation = undefined; preparationKind = undefined; freeze(false);
      if (resumeStage) stage.enter();
      resumeStage = false;
    } catch (error) {
      if(publication&&publication.getSnapshot().state==='open')try{await publication.prepare('prepareClose');}catch{}
      if(panel&&panel.getSnapshot().state==='open')try{await panel.prepare('prepareClose');}catch{}
      if(publication)try{await native.stageSessions.resourceOwner.settlePending();}catch{}
      try { await drainPack(); } catch {}
      try { await channel.quiesce(); } catch {}
      state = 'save-failed'; freeze(true); notify(error); throw error;
    }
  }
  function prepare(kind) {
    if (!['beforeSubmit', 'prepareClose', 'prepareRetire'].includes(kind))
      return Promise.reject(new Error('DSHT_GAL_WORK_COMMAND'));
    if (packLifetime && stageCleanupFailure) return Promise.reject(stageCleanupFailure);
    if (state === 'prepared' && native.forkFrameStorage.pendingWrites())
      return Promise.reject(storageChanged());
    if (preparation) return preparationKind === kind ? preparation :
      Promise.reject(new Error('DSHT_GAL_WORK_COMMAND_CONFLICT'));
    if (state !== 'open') return Promise.reject(new Error('DSHT_GAL_WORK_NOT_OPEN'));
    state = 'saving'; preparationKind = kind; freeze(true);
    preparation = (async () => {
      const originalResources = packLifetime ? native.stageSessions.resourceOwner : null;
      try {
        if (kind === 'beforeSubmit') await native.flushTavernSessionFramesBeforeGenerate(sessionId);
        else if (stage.getSnapshot().active === sessionId) {
          resumeStage = true;
          // Keep the original leave animation and its controller lease cleanup.
          // A subscription observes its actual completion, not an invented delay.
          let stop;
          const left = new Promise(resolve => {
            const check = () => { if (native.galActive.get() !== sessionId) resolve(); };
            stop = native.galActive.subscribe(check); check();
          });
          try { stage.leave(); await left; modules.ReactDOM.flushSync(() => {}); }
          finally { stop(); }
        }
        if (packLifetime) {
          await publication?.prepare(kind);
          await panel?.prepare(kind);
          if (kind !== 'beforeSubmit') {
            // Stop every original stage lease consumer BEFORE the caller's
            // final native flush. Do not dispose the retained work document.
            stageStopped = true;
            try { stage.dispose(); } catch (error) { stageCleanupFailure = error; throw error; }
          }
          // Original disposal can finish before an accepted lease returns.
          // Keep the original port open until that load/font finally has
          // actually enqueued its cleanup, then drain the complete port IO.
          await originalResources.settlePending();
          await drainPack();
        }
        while (true) {
          if (await native.forkFrameStorage.flush() !== true) throw storageFailure();
          await channel.quiesce();
          // iframe.receive may accept new original writes while native follow
          // is draining. Include them in this save, with real original ACKs.
          // This synchronous empty check is the prepared snapshot's cutoff.
          if (!native.forkFrameStorage.pendingWrites()) break;
          channel.resume();
        }
        state = 'prepared';
        return { prepared: true, sessionId, kind };
      } catch (error) {
        // A failed flush keeps the original queue. Freeze all accepted RPCs
        // before resuming the same owner; never clear/replay its native Error.
        if(publication&&publication.getSnapshot().state==='open')try{await publication.prepare(kind);}catch{}
        if (packLifetime) try { await originalResources.settlePending(); } catch {}
        if(panel&&panel.getSnapshot().state==='open')try{await panel.prepare(kind);}catch{}
        try { await channel.quiesce(); } catch {}
        if (packLifetime) try { await drainPack(); } catch {}
        state = 'save-failed'; notify(error); throw error;
      }
    })();
    return preparation;
  }
  function retire() {
    if (retirement) return retirement;
    if (state !== 'prepared' || preparationKind === 'beforeSubmit')
      return Promise.reject(new Error('DSHT_RETIRE_NOT_SAVED'));
    // New script writes after that cutoff retain the same queue/grant but
    // invalidate the old closing checkpoint; resume/prepare again explicitly.
    if (native.forkFrameStorage.pendingWrites()) return Promise.reject(storageChanged());
    if (packLifetime) return retirePacked();
    state = 'retiring';
    // Only original cleanup may enqueue calls now; the public owner is frozen.
    channel.resume();
    retirement = (async () => {
      try {
        await cleanup(); await channel.quiesce(); channel.retire();
        state = 'retired'; freeze(false);
        return { retired: true, sessionId };
      } catch (error) { state = 'retirement-failed'; notify(error); throw error; }
    })();
    return retirement;
  }
  function retirePacked() {
    if (!stageStopped) return Promise.reject(new Error('DSHT_GAL_STAGE_NOT_STOPPED'));
    const resources = packLifetime.getSnapshot();
    if (resources.state !== 'frozen' || resources.pending.length)
      return Promise.reject(new Error('DSHT_GAL_PACK_NOT_DRAINED'));
    if (resources.unresolved.length) return Promise.reject(resources.unresolved[0].error);
    state = 'retiring';
    // The empty cutoff and listener removal run in one synchronous stack.
    // No await can admit a new frame write between them. Original stop() has
    // no pending batch to send, and the same RPC channel remains frozen.
    let storageRelease;
    try { storageRelease = releaseStorage(); }
    catch (error) { state = 'retirement-failed'; notify(error); return Promise.reject(error); }
    retirement = (async () => {
      try {
        if (await storageRelease !== true) throw storageFailure();
        panel?.retire();
        publication?.retire();
        await inputs.dispose(); await remote.dispose();
        packLifetime.retire(); channel.retire();
        state = 'retired'; freeze(false);
        return { retired: true, sessionId };
      } catch (error) { state = 'retirement-failed'; notify(error); throw error; }
    })();
    return retirement;
  }
  try {
    remote = await createGalRemoteConnection({ window: host, sessionId, modules: modules.remote, transport, report: notify });
    inputs = await createGalSessionServices({ sessionId, rpc: channel.rpc,
      readNative: request => channel.rpc(nativeRead, {}, sessionId, request), signals: remote.signals,
      createServices: modules.createServices, conversationModules: modules.conversation });
    await beforeRuntime?.();
    native = modules.createRuntime({ modules: {}, bindings: { ...bindings, ...inputs.bindings,
      React: modules.React, ReactDOM: modules.ReactDOM, rpc: channel.rpc } });
    if (typeof native.forkFrameStorage?.pendingWrites !== 'function')
      throw new Error('DSHT_GAL_STORAGE_INSPECTION_REQUIRED');
    releaseStorage = native.installFrameStorageBridge(host);
    if (typeof releaseStorage !== 'function') throw new Error('DSHT_GAL_STORAGE_ALREADY_OWNED');
    stage = mountStage();
    if (packLifetime && typeof native.stageSessions.resourceOwner?.settlePending !== 'function')
      throw new Error('DSHT_GAL_RESOURCE_INSPECTION_REQUIRED');
    if(workbench)panel=workbench.mount({native,inputs,rpc:channel.rpc,sessionId,modules,packLifetime,report:notify});
    if(publications)publication=publications.mount({native,inputs,sessionId,modules,report:notify});
    state = 'open';
    return { prepare, resume, retire,
      ...(publications ? { refreshPublications() {
        if(state!=='open')throw new Error('DSHT_GAL_WORK_NOT_OPEN');
        return publication.refresh();
      } } : {}),
      ...(packLifetime ? { retryCleanup(id) {
        if (state !== 'open') return Promise.reject(new Error('DSHT_GAL_WORK_NOT_OPEN'));
        return packLifetime.retryCleanup(id);
      } } : {}),
      ...(workbench ? { retryWrite(id) {
        if(state!=='open')return Promise.reject(new Error('DSHT_GAL_WORK_NOT_OPEN'));
        return panel.retryWrite(id);
      } } : {}),
      enter(target) { if (state !== 'open') throw new Error('DSHT_GAL_WORK_NOT_OPEN'); stage.enter(target); },
      getSnapshot: () => ({ sessionId, state, stage: stage.getSnapshot(),
        rpc: channel.getSnapshot(), remote: remote.getSnapshot(), input: inputs.getSnapshot(),
        ...(packLifetime ? { pack: packLifetime.getSnapshot(), stageStopped } : {}),
        ...(workbench ? { workbench:panel.getSnapshot() } : {}),
        ...(publications ? { publication:publication.getSnapshot() } : {}) }) };
  } catch (error) {
    state = 'startup-failed';
    try { await cleanup(); } catch (failure) { throw new AggregateError([error, failure], 'DSHT_GAL_WORK_STARTUP'); }
    throw error;
  }
}

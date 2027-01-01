// SPDX-License-Identifier: AGPL-3.0
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { relativeId } from '../../compatibility/safe-zip-reader.mjs';
import { createMediaLease, mediaCatalog } from './media-lease-range.mjs';
import { createPortraitReader, createStageProtocol, stagePerspective, validateComposer } from './sdk-v2-protocol.mjs';
import { openBranchCollections } from './branch-collections.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
const invalid = () => fail('LW_STAGE_INVALID', '请检查舞台入口、音轨和媒体清单');
const stale = () => fail('LW_STAGE_STALE', '舞台所属存档或分支已改变，请重新打开');
const token = () => randomBytes(24).toString('hex');
const sdkUrl = new URL('./sdk-v2-protocol.mjs', import.meta.url);
const capabilities = { input: true, audio: true, narrative: true, presentation: true, ack: true };

export function supportsAnchorStage(pkg, work) {
  const anchor = work?.anchor, profile = pkg.stage?.anchorStage;
  if (!profile || anchor?.format !== 'lw-anchor/v1' || work.manifest?.id !== pkg.workId ||
      pkg.version !== anchor.sourceVersion || work.manifest.version !== pkg.version ||
      work.openings?.length !== 1 || work.library?.world?.playerEntityId !== anchor.player?.id) return false;
  if (profile.openings && !profile.openings.some(o => o.id === work.opening.id && o.time === work.opening.time &&
      o.anchorId === anchor.anchorId && o.historyId === anchor.historyId && o.minute === anchor.openingMinuteOfDay)) return false;
  for (const key of profile.requiredFields ?? []) {
    const field = work.ledger.fields[key];
    if (field?.mode !== 'ai' || field.visibility !== 'player') return false;
  }
  try { return !!stagePerspective(anchor) && (!profile.matchesBase || profile.matchesBase(work)); } catch { return false; }
}

export function describeStage(workJsonPath, ui, profile) {
  if (ui?.sdkVersion !== 2) return;
  const root = dirname(workJsonPath);
  const file = (path, dir) => {
    const base = realpathSync(join(root, dir));
    const full = realpathSync(join(root, relativeId(path)));
    if (!path.startsWith(dir + '/') || !base.startsWith(realpathSync(root) + sep) || !full.startsWith(base + sep) || !statSync(full).isFile()) throw invalid();
    return full;
  };
  const entry = ui.templates[0]?.entryFile;
  if (!entry?.endsWith('.html') || existsSync(join(root, 'ui', '.host'))) throw invalid();
  file(entry, 'ui');
  const read = path => JSON.parse(readFileSync(file(path, path.split('/')[0]), 'utf8'));
  const config = existsSync(join(root, 'ui/ui-config.json')) ? read('ui/ui-config.json') : {};
  if (Object.hasOwn(config, 'portraitHotspots')) createPortraitReader(config.portraitHotspots);
  const catalog = existsSync(join(root, 'media/catalog.json')) ? read('media/catalog.json') : { assets: [] };
  const { slots = [] } = catalog;
  if (!Array.isArray(catalog.assets) || !Array.isArray(slots)) throw invalid();
  mediaCatalog([...catalog.assets, ...slots]);
  const assets = [...catalog.assets, ...slots.filter(slot => {
    if (!slot.path.startsWith('media/')) throw invalid();
    return existsSync(join(root, slot.path));
  })];
  const files = mediaCatalog(assets);
  const seen = new Set();
  for (const { path } of files.values()) {
    const name = file(path, 'media').toLowerCase();
    if (seen.has(name)) throw invalid();
    seen.add(name);
  }
  for (const id of Object.values(config.tracks ?? {})) if (!files.has(id)) throw invalid();
  const { collections = [], actions = [], inherit = [], privateNotes, reportSource, nestedPage, offlineMap } = config;
  for (const list of [collections, actions, inherit]) {
    if (!Array.isArray(list) || list.length > 64 || !list.every(k => typeof k === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(k))) throw invalid();
  }
  if (inherit.some(k => !collections.includes(k)) || new Set(inherit).size !== inherit.length ||
      (privateNotes && (!collections.includes(privateNotes) || inherit.includes(privateNotes) ||
        typeof reportSource !== 'string' || !/^[a-z_]{1,64}$/.test(reportSource)))) throw invalid();
  if (nestedPage) {
    if (!/^[a-zA-Z0-9/_-]+\.html$/.test(nestedPage)) throw invalid();
    file('ui/' + nestedPage, 'ui');
  }
  let anchorStage;
  if (profile || config.supportsAnchors === true) {
    const files = profile?.files ?? config.anchorFiles;
    if (!Array.isArray(files) || !files.includes(entry.slice(3)) || files.length > 4096) throw invalid();
    for (const name of files) file('ui/' + relativeId(name), 'ui');
    const { id, title, placement, entryFile } = ui.templates[0];
    anchorStage = { ...profile, root:join(root,'ui'), files:[...files], template:{ id, title, placement, entryFile } };
  }
  if (config.readOnlyHud && (config.readOnlyHud !== true || anchorStage || collections.length || actions.length)) throw invalid();
  return { ...(config.readOnlyHud && { readOnlyHud: true }), ...(anchorStage && { anchorStage }), assets, collections, actions, inherit, privateNotes, reportSource, nestedPage, offlineMap: offlineMap === true,
    hostComposer: validateComposer(config.hostComposer ?? ui.hostComposer ?? 'docked') };
}

// Owned by one mounted world adapter. No references to a mutable global current session.
export function createStageSession({ adapter, pkg, sessionId, dbPath }) {
  const { workId, packageRevision, stage: { hostComposer } } = pkg;
  const { collections, inherit, privateNotes, reportSource, nestedPage, offlineMap } = pkg.stage;
  const anchored = adapter.readRuntimeHandles().store.anchorWork;
  const profile = anchored && pkg.stage.anchorStage;
  if (anchored) {
    if (!supportsAnchorStage(pkg, anchored) || adapter.snapshot().sessionId !== sessionId) throw invalid();
    adapter.bindAnchorStage(pkg);
  }
  const preferences = profile?.preferences ?? {};
  function isPreference(key, value) {
    if (!Object.hasOwn(preferences, key)) return false;
    const rule = preferences[key];
    return Array.isArray(rule) ? rule.includes(value) : typeof value === rule;
  }
  const assets = pkg.stage.assets;
  const actions = anchored ? pkg.stage.actions.filter(action => action === 'saveUiState') : pkg.stage.actions;
  const media = mediaCatalog(assets);
  // Only trusted version profiles can name images. A package cannot opt in
  // via its own anchorFiles or grant access to a protected asset.
  const anchorAssets = anchored ? assets.filter(({ assetId, visibility }) =>
    profile.imageIds?.includes(assetId) && visibility === 'public' && media.get(assetId).type.startsWith('image/') &&
    (assetId === 'cover' || anchored.library.index.locationsById.has(assetId))) : [];
  const owner = { workId, packageRevision, sessionId, legacyRevision: pkg.legacyCollectionRevision };
  const permitted = ok => { if (!ok) throw fail('STAGE_DENIED', '面板未获此操作授权'); };
  let db, current, mount, generation = 0;
  const selection = { collection: '@private', id: 'selected' };
  function updateSelection(branchId, changes) {
    const edits = changes.filter(c => c.collection === privateNotes);
    if (!edits.length) return;
    const ids = new Set(db.get({ branchId, ...selection })?.ids ?? []);
    let changed = false;
    for (const { id, value, op } of edits) {
      if (op === 'put' && value?.starred === true && value.carried === true) {
        permitted(typeof value.text === 'string' && value.text.length <= 32768 && typeof value.title === 'string' &&
          value.title.length <= 256 && Number.isSafeInteger(value.cycle));
        ids.add(id);
        changed = true;
      } else if (ids.delete(id)) changed = true;
    }
    if (!changed) return;
    permitted(ids.size <= 32);
    changes.push({ ...selection, op: 'put', value: { ids: [...ids], seq: db.head(branchId) + 1 } });
  }
  // Reconcile the small private projection after a fork or interrupted save.
  // A consumed report must not be sent again just because a panel remounted.
  function reconcileNotes(handles, branchId) {
    const { store, engine } = handles;
    const { state, uiRevision } = store.readBranch(branchId);
    const selected = db.get({ branchId, ...selection });
    const ids = selected?.ids;
    if (!ids && state.uiState?.[privateNotes]?.length) return uiRevision; // v1 import still pending
    const playerLoopNotes = (ids ?? []).map(id => {
      const { cycle, title, text } = db.get({ branchId, collection: privateNotes, id });
      return { id, cycle, title, text };
    });
    const previous = state.pendingUiReport;
    const source = reportSource;
    if (previous && previous.source !== source) return uiRevision;
    const marker = { cycle: current.cycle, seq: selected?.seq ?? 0 };
    if (!previous && (!ids?.length || state.uiState?.privateCut?.cycle === current.cycle &&
        state.uiState.privateCut.seq === marker.seq)) return uiRevision;
    if (previous && JSON.stringify(previous.playerLoopNotes) === JSON.stringify(playerLoopNotes)) return uiRevision;
    return engine.saveUiState({ branchId, patch: { privateCut: marker },
      pendingReport: playerLoopNotes.length ? { source, playerLoopNotes } : null }).uiRevision;
  }
  function seedCycle(branchId, previous) {
    if (!previous.has(branchId) || db.head(branchId)) return;
    const changes = [];
    for (const collection of inherit) {
      let cursor;
      do {
        const page = previous.query({ branchId, collection, limit: 200, cursor });
        for (const { id, value } of page.items) changes.push({ collection, id, op: 'put', value });
        cursor = page.next;
      } while (cursor);
    }
    changes.reverse();
    if (privateNotes) {
      for (const id of previous.get({ branchId, ...selection })?.ids ?? []) {
        const value = previous.get({ branchId, collection: privateNotes, id });
        if (value?.starred && value.carried) changes.push({ collection: privateNotes, id, op: 'put', value });
      }
    }
    updateSelection(branchId, changes);
    if (changes.length) db.commit({ branchId, expectedSeq: 0, turn: 0, changes });
  }
  function unmount() {
    generation++;
    mount?.close();
    mount = undefined;
  }
  function close() {
    unmount();
    db?.close();
    db = current = undefined;
  }
  function sync(handles) {
    const { work, store, activeBranchId: branchId } = handles;
    if (store.anchorWork !== anchored) throw stale();
    const openingId = work.opening.id;
    const { cycle = 1, turn } = store.readState(branchId);
    if (!db || current.openingId !== openingId || current.cycle !== cycle) {
      unmount();
      const prior = db;
      const same = current?.openingId === openingId && current.cycle === cycle - 1;
      db = current = undefined;
      try {
        db = openBranchCollections(dbPath(openingId, cycle), { ...owner, rootBranch: branchId });
        db.recoverFork(store);
        db.ensureRoot(branchId);
        if (cycle > 1 && (inherit.length || privateNotes) && !db.head(branchId)) {
          const path = dbPath(openingId, cycle - 1);
          if (same) seedCycle(branchId, prior);
          else if (existsSync(path)) {
            const previous = openBranchCollections(path, owner);
            try { seedCycle(branchId, previous); } finally { previous.close(); }
          }
        }
        current = { openingId, cycle, branchId };
        if (privateNotes) reconcileNotes(handles, branchId);
      } catch (error) { close(); throw error; }
      finally { prior?.close(); }
    } else if (branchId !== current.branchId) {
      unmount();
      db.recoverFork(store);
      db.ensureRoot(branchId);
      current.branchId = branchId;
      if (privateNotes) reconcileNotes(handles, branchId);
    }
    return { branchId, turn };
  }
  function describe() {
    const { branchId } = sync(adapter.readRuntimeHandles());
    return { version: 2, hostComposer, packageRevision, collectionsSeq: db.head(branchId), cycle: current.cycle };
  }
  function scope(input, write = false) {
    const handles = adapter.readRuntimeHandles();
    if (write && handles.busy) throw fail('TURN_BUSY', '请等待当前存档操作完成');
    const active = sync(handles);
    if (input.workId !== workId || input.sessionId !== sessionId || input.packageRevision !== packageRevision ||
        input.openingId !== current.openingId || input.branchId !== active.branchId || input.cycle !== current.cycle) throw stale();
    return active;
  }
  function prepareFork(info, input) {
    const handles = adapter.readRuntimeHandles();
    sync(handles);
    if (input.collectionsSeq !== undefined) scope(input);
    try { handles.store.readBranch(info.branchId); throw fail('BRANCH_EXISTS', '分支已存在'); }
    catch (error) { if (error.code !== 'BRANCH_NOT_FOUND') throw error; }
    db.prepareFork({ ...info, at: input.collectionsSeq });
    return () => db.recoverFork(handles.store);
  }
  async function connect(input, { device, grants, emit, anchorImages = false, mayReveal = () => false }) {
    const { branchId } = scope(input, true);
    unmount();
    const epoch = generation;
    const binding = { workId, packageRevision, sessionId, branchId, mountId: token() };
    const access = { ...grants };
    const hardware = { ...device };
    const active = () => generation === epoch && adapter.readRuntimeHandles().activeBranchId === branchId;
    const allowImages = anchorImages === true && collections.length > 0 && anchorAssets.length > 0 &&
      ['presentation', 'panel', 'collections', 'images'].every(key => access[key] === true && hardware[key] === true);
    const leasedAssets = anchored ? (allowImages ? anchorAssets : []) : assets;
    const lease = await createMediaLease({ root: dirname(pkg.workJsonPath), binding, assets: leasedAssets, mayReveal,
      isCurrent: (_, type, id) => {
        if (anchored) {
          if (!active()) return false;
          const { store, work } = adapter.readRuntimeHandles();
          if (store.anchorWork !== anchored || work.opening.id !== current.openingId) return false;
          const state = store.readState(branchId);
          return (state.cycle ?? 1) === current.cycle && (id === 'cover' || state.locationId === id);
        }
        const cap = type.startsWith('image/') ? 'images' : 'audio';
        return active() && access[cap] === true && hardware[cap] === true;
      } });
    if (!active()) { lease.revoke(); throw stale(); }
    const hud = !anchored && pkg.stage.readOnlyHud === true;
    const offered = hud ? { ...capabilities, panel: true } : collections.length ? { ...capabilities, panel: true, panelWrite: true, collections: true, images: !anchored || allowImages,
      turn: actions.includes('commitTurn'), opening: actions.includes('switchOpening'), ledger: !anchored,
      llmAssist: actions.includes('llmAssist'), immediateAction: actions.includes('runImmediateAction'), rebirth: actions.includes('rebirth') } : capabilities;
    const protocol = createStageProtocol({ binding, anchor: anchored?.anchor, hostComposer,
      hostCapabilities: anchored ? { ...offered, audio: false } : offered, device: hardware,
      grants: access, canPlay: id => media.get(id)?.type.startsWith('audio/') && !!lease.resolve(id) });
    const frame = protocol.frame();
    const base = `/api/lw-ui-lease/${token()}/stage/`;
    const initial = adapter.snapshot();
    function readPanel(caps) {
      const { lwFrame: f, messages, turnCount } = adapter.snapshot();
      const latest = caps.narrative && messages.findLast(m => m.role === 'assistant' && m.turnNumber > 0);
      const uiState = anchored ? { ...profile.defaults, ...Object.fromEntries(Object.entries(f.uiState)
        .filter(([key, value]) => isPreference(key, value))) } : f.uiState;
      return { ...stagePerspective(anchored?.anchor), time: f.time, cycle: f.cycle, location: f.location, actions: f.actions, turnCount,
        ...(caps.narrative && !latest && !turnCount && { openingNarrative: messages.find(m => m.messageId === 'opening')?.text ?? '' }),
        uiState, uiRevision: f.uiRevision, aiState: f.aiState, hardLedger: f.hardLedger,
        ...(!anchored && { reportSource: f.pendingUiReport?.source }), latestNarrative: latest?.text ?? '', collectionsSeq: db.head(branchId) };
    }
    async function panel(method, data, caps, signal, ports) {
      permitted(caps.presentation);
      const { turn } = scope(input, method === 'collections.commit' || method === 'panel.action');
      if (hud) {
        permitted(method === 'panel.read');
        const { lwFrame: f } = adapter.snapshot();
        // Only fields used by the read-only HUD, from the player projection.
        return { location: { name: f.location.name }, ledger: f.ledger,
          characters: Object.values(f.characters).map(({ name, condition, attitudeStage }) => ({ name, condition, attitudeStage })),
          clocks: f.clocks.map(({ title, value, segments }) => ({ title, value, segments })) };
      }
      if (method === 'panel.read') {
        permitted(caps.collections);
        return readPanel(caps);
      }
      if (method === 'collections.query') {
        permitted(caps.collections && collections.includes(data.collection));
        return db.query({ branchId, collection: data.collection, cursor: data.cursor, limit: data.limit });
      }
      if (method === 'collections.commit') {
        permitted(caps.collections && caps.panelWrite && Array.isArray(data.changes) && data.changes.length <= 512 &&
          data.changes.every(c => collections.includes(c.collection)) && Buffer.byteLength(JSON.stringify(data.changes)) <= 1024 * 1024);
        const result = commit({ branchId, turn }, data);
        return { ...result, uiRevision: adapter.readRuntimeHandles().store.readBranch(branchId).uiRevision };
      }
      if (method === 'image.read') {
        permitted(caps.images);
        const url = lease.resolve(data.assetId);
        if (!url) return { available: false };
        const { type } = media.get(data.assetId);
        permitted(type.startsWith('image/') && ports?.readImage);
        const bytes = await ports.readImage(url, { signal });
        permitted(lease.resolve(data.assetId) && bytes instanceof Uint8Array && bytes.length <= 8 * 1024 * 1024);
        return { available: true, type, bytes };
      }
      const { name, payload } = data ?? {};
      const gate = { saveUiState: 'ack', runImmediateAction: 'immediateAction', rebirth: 'rebirth',
        triggerAction: 'turn', commitTurn: 'turn', switchOpening: 'opening', llmAssist: 'llmAssist', llmCancel: 'llmAssist' };
      permitted(method === 'panel.action' && actions.includes(name) && Object.hasOwn(gate, name) && caps[gate[name]] && ports?.panelAction);
      if (name === 'commitTurn') {
        const { uiCommit } = payload;
        const { ui } = adapter.readRuntimeHandles().work;
        permitted(caps.panelWrite && uiCommit && Object.keys(payload).every(k => k === 'uiCommit') &&
          Object.keys(uiCommit).every(k => k === 'uiStatePatch' || k === 'report') &&
          Object.keys(uiCommit.uiStatePatch ?? {}).every(k => Object.hasOwn(ui.initialState, k) && !collections.includes(k)));
      }
      if (name === 'saveUiState') {
        const { ui, ledger } = adapter.readRuntimeHandles().work;
        if (anchored) permitted(payload?.patch && typeof payload.patch === 'object' && !Array.isArray(payload.patch) &&
          Object.keys(payload).every(k => ['expectedUiRevision', 'patch'].includes(k)));
        permitted(caps.panelWrite && !payload.replace && (!privateNotes || payload.pendingReport === undefined) &&
          (!payload.ledgerChanges || caps.ledger && !payload.ledgerChanges.set &&
            Object.keys(payload.ledgerChanges.delta ?? {}).every(key => ledger.fields[key]?.mode === 'hard' && ledger.fields[key].visibility !== 'world_only')) &&
          Number.isSafeInteger(payload.expectedUiRevision) &&
          Object.keys(payload.patch ?? {}).every(k => (anchored ? isPreference(k, payload.patch[k]) : Object.hasOwn(ui.initialState, k)) &&
            (!collections.includes(k) || Array.isArray(payload.patch[k]) && !payload.patch[k].length)));
      }
      if (name === 'runImmediateAction' || name === 'triggerAction') permitted(adapter.snapshot().lwFrame.actions.some(a => a.id === payload.actionId && a.canRun));
      const result = await ports.panelAction(name, payload, { signal, binding });
      // A successful identity change has already revoked this mount. Only
      // acknowledge the handoff; never return a new frame to its old owner.
      if (result?.ok && !active() && (name === 'rebirth' || name === 'switchOpening')) {
        return { remount: true, ...(name === 'rebirth' && { cycle: result.cycle }) };
      }
      permitted(active() && result?.ok === true);
      if (name === 'llmAssist') return { text: result.text };
      return { frame: readPanel(caps), ...(!anchored && { receipt: result.receipt }) };
    }
    function presentation({ lwFrame }) {
      const scene = lwFrame.location?.id;
      const actors = lwFrame.present.map(({ id }) => ({ id }));
      return protocol.event({ type: 'frame.updated', presentation: { scene, actors } }, {
        visibleActors: actors.map(a => a.id), canShow: (kind, id) => kind === 'scene' && id === scene,
      });
    }
    const initialEvent = frame.hostCapabilities.presentation ? presentation(initial) : null;
    if (initialEvent && frame.hostCapabilities.narrative) {
      const latest = initial.messages.findLast(row => row.role === 'assistant' && row.turnNumber > 0);
      if (latest) initialEvent.latestNarrative = latest.text;
    }
    function notify(event) {
      if (!active()) return;
      try { Promise.resolve(emit(event())).catch(disconnect); }
      catch { disconnect(); } // Display failure cannot roll back an engine turn.
    }
    function disconnect() { if (epoch === generation) unmount(); }
    let queue = Promise.resolve();
    mount = {
      base, lease,
      refresh() { if (emit && frame.hostCapabilities.presentation) notify(() => presentation(adapter.snapshot())); },
      close() { lease.revoke(); protocol.transition('closed'); },
      start(requestId) {
        if (!emit || !frame.hostCapabilities.narrative) return;
        const send = (type, fields) => notify(() => protocol.event({ type, requestId, ...fields }));
        send('turn.started');
        send('turn.phase', { phase: 'preparing' });
        let writing = false;
        return {
          delta(text) {
            if (!writing) send('turn.phase', { phase: 'writing' });
            writing = true;
            send('narrative.delta', { text });
          },
          replace: text => send('narrative.replaced', { text }),
          finish(result) {
            send('turn.committed', { text: result.text });
            if (frame.hostCapabilities.presentation) notify(() => presentation(result.snapshot));
          },
          fail: cancelled => send(cancelled ? 'turn.cancelled' : 'turn.failed'),
        };
      },
    };
    return Object.freeze({ frame, initialEvent, entryUrl: base + initial.lwUi.entryPath.split('/').map(encodeURIComponent).join('/'),
      resolveMedia: lease.resolve, close: disconnect, refresh: () => { if (active()) mount.refresh(); },
      handle(packet, ports) {
        const result = queue.then(() => {
          if (!active()) throw stale();
          return protocol.handle(packet, { ...ports, panel: (...args) => panel(...args, ports) });
        });
        queue = result.catch(disconnect);
        return result;
      } });
  }
  async function handleHttp(req, res, { origin, authorize }) {
    const live = mount;
    if (!live) return false;
    const path = req.url.split('?')[0];
    const end = status => { res.writeHead(status, { 'cache-control': 'no-store' }); res.end(); return true; };
    if (path.startsWith(live.lease.prefix)) {
      if (await authorize?.(req) !== true) return end(401);
      return live.lease.handle(req, res);
    }
    if (!path.startsWith(live.base)) return false;
    if (req.method !== 'GET') return end(405);
    let asset;
    try {
      const name = decodeURIComponent(path.slice(live.base.length));
      asset = name === '.host/sdk-v2.mjs' ? { contentType: 'text/javascript', bytes: readFileSync(sdkUrl) }
        : adapter.readUiAsset(relativeId(name), { stage: true });
    } catch { return end(404); }
    const allowed = new URL(origin).origin + live.base;
    const policy = ["default-src 'none'", 'sandbox allow-scripts', `script-src ${allowed}`, `style-src ${allowed}`,
      `img-src ${allowed}${collections.length ? ' blob: data:' : ''}`,
      `connect-src ${allowed}ui-config.json${offlineMap ? ' blob: ' + allowed + 'assets/geo/' : ''}`, "base-uri 'none'", "form-action 'none'"];
    if (nestedPage) policy.push(`frame-src ${allowed}${nestedPage}`, "style-src-attr 'unsafe-inline'");
    if (offlineMap) policy.push('worker-src blob:');
    res.writeHead(200, { 'content-type': asset.contentType, 'content-length': asset.bytes.length,
      'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
      'access-control-allow-origin': 'null', 'cross-origin-resource-policy': 'cross-origin',
      'content-security-policy': policy.join('; ') });
    res.end(asset.bytes);
    return true;
  }
  function commit(active, { expectedSeq, changes }) {
    const batch = changes.slice();
    if (privateNotes) updateSelection(active.branchId, batch);
    const result = db.commit({ ...active, expectedSeq, changes: batch });
    if (privateNotes && batch.some(c => c.collection === selection.collection)) reconcileNotes(adapter.readRuntimeHandles(), active.branchId);
    return result;
  }
  if (privateNotes) adapter.bindPanelSnapshot(sync);
  return Object.freeze({ describe, prepareFork, connect, close, unmount, handleHttp,
    start: requestId => mount?.start(requestId),
    commit(input) {
      const active = scope(input, true);
      return commit(active, input);
    },
    query(input) {
      const { branchId } = scope(input);
      return db.query({ branchId, collection: input.collection, limit: input.limit, cursor: input.cursor });
    },
  });
}

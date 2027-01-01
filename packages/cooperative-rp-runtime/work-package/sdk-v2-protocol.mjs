// SPDX-License-Identifier: AGPL-3.0
// Shared by the trusted host and the isolated browser client. Never send a
// raw engine frame, actor object or request trace through the v2 port.
export const AUDIO_CHANNELS = Object.freeze(['bgm', 'ambient', 'voice', 'sfx']);
export const STAGE_EVENTS = Object.freeze(['turn.started', 'turn.phase', 'narrative.delta', 'narrative.replaced',
  'turn.committed', 'turn.failed', 'turn.cancelled', 'frame.updated']);
const features = ['immediateAction', 'llmAssist', 'ack', 'input', 'audio', 'narrative', 'presentation'];
const bindingKeys = ['workId', 'packageRevision', 'sessionId', 'branchId', 'mountId'];
const validId = value => typeof value === 'string' && /^[\p{L}\p{N}_:.~-]{1,160}$/u.test(value);
function requireStage(valid, code = 'STAGE_INVALID') {
  if (!valid) throw Object.assign(new Error(code), { code });
}
export function negotiateCapabilities({ hostCapabilities, device, grants, lifecycle }) {
  const offered = features.concat(['panel', 'collections', 'images', 'rebirth', 'panelWrite', 'turn', 'opening', 'ledger']
    .filter(key => Object.hasOwn(hostCapabilities ?? {}, key)));
  return Object.freeze(Object.fromEntries(offered.map(key => [key, lifecycle === 'active' &&
    hostCapabilities?.[key] === true && device?.[key] === true && grants?.[key] === true])));
}
export function validateComposer(mode) {
  requireStage(['overlay', 'docked', 'none'].includes(mode), 'STAGE_COMPOSER');
  return mode;
}

// Public geometry only. Resource authorization and action confirmation remain
// separate; a label is never a command or a URL.
export function createPortraitReader(config) {
  const check = ok => requireStage(ok, 'STAGE_PORTRAIT');
  const record = value => value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
  const fields = (value, allowed) => check(record(value) && Object.keys(value).every(k => allowed.includes(k)));
  const id = key => validId(key) && !['__proto__', 'prototype', 'constructor'].includes(key);
  const label = text => typeof text === 'string' && text.trim() && text.length <= 96 && !/[\u0000-\u001f]/.test(text);
  function region(row, base) {
    fields(row, ['rect', 'hint', 'actions']);
    const { rect, hint, actions } = { ...base, ...row };
    check(Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite));
    const [x, y, w, h] = rect;
    check(x >= 0 && y >= 0 && x + w > x && y + h > y && x + w <= 1 && y + h <= 1);
    check(label(hint) && Array.isArray(actions) && actions.length > 0 && actions.length <= 8 && [...actions].every(label));
    return { rect: [...rect], hint, actions: [...actions] };
  }
  fields(config, ['regions', 'characters']);
  check(record(config.regions) && record(config.characters));
  const defaults = new Map(), people = new Map();
  const zones = Object.entries(config.regions), characters = Object.entries(config.characters);
  check(zones.length > 0 && zones.length <= 64 && characters.length > 0 && characters.length <= 256);
  for (const [key, row] of zones) {
    check(id(key)); defaults.set(key, region(row));
  }
  for (const [key, person] of characters) {
    fields(person, ['assetId', 'overrides']);
    const { assetId, overrides = {} } = person;
    check(id(key) && typeof assetId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(assetId) && record(overrides));
    const changes = new Map();
    for (const [name, patch] of Object.entries(overrides)) {
      check(defaults.has(name));
      changes.set(name, region(patch, defaults.get(name)));
    }
    people.set(key, { assetId, changes });
  }
  return characterId => {
    const person = people.get(characterId);
    if (!person) return null;
    const regions = Object.fromEntries([...defaults, ...person.changes]);
    return { characterId, assetId: person.assetId, regions: structuredClone(regions) };
  };
}

// The host supplies visibility for this exact viewer/branch, not the global
// asset catalogue. A visible actor does not imply all their poses are known.
export function projectPresentation(cue, { visibleActors, canShow }) {
  const actors = [];
  for (const actor of Array.isArray(cue?.actors) ? cue.actors : []) {
    if (!validId(actor?.id) || !visibleActors.includes(actor.id)) continue;
    const item = { id: actor.id };
    if (validId(actor.expression) && canShow('expression', actor.expression, actor.id) === true) item.expression = actor.expression;
    if (['left', 'center', 'right'].includes(actor.position)) item.position = actor.position;
    actors.push(item);
  }
  const result = { actors };
  for (const key of ['scene', 'cg']) {
    if (validId(cue?.[key]) && canShow(key, cue[key]) === true) result[key] = cue[key];
  }
  return result;
}
export function audioState() {
  return { muted: false, channels: Object.fromEntries(AUDIO_CHANNELS.map(key =>
    [key, { status: 'stopped', volume: 1, assetId: null }])) };
}
export function updateAudio(state, { op, channel, assetId, value }, allowed) {
  const next = structuredClone(state);
  if (op === 'mute') {
    requireStage(typeof value === 'boolean');
    next.muted = value;
    return next;
  }
  requireStage(AUDIO_CHANNELS.includes(channel), 'STAGE_CHANNEL');
  const track = next.channels[channel];
  switch (op) {
    case 'play':
      requireStage(validId(assetId) && allowed(assetId, channel) === true, 'STAGE_DENIED');
      track.assetId = assetId;
      track.status = 'playing';
      break;
    case 'pause':
      requireStage(track.status === 'playing');
      track.status = 'paused';
      break;
    case 'resume':
      requireStage(track.status === 'paused' && allowed(track.assetId, channel) === true, 'STAGE_DENIED');
      track.status = 'playing';
      break;
    case 'stop':
      track.status = 'stopped';
      track.assetId = null;
      break;
    case 'volume':
      requireStage(Number.isFinite(value) && value >= 0 && value <= 1);
      track.volume = value;
      break;
    default: requireStage(false);
  }
  return next;
}

// Rebuild a five-field view, never clone the seat (memories, recognition and aliases).
export function stagePerspective(anchor) {
  if (!anchor) return null;
  const { anchorId, historyId, openingMinuteOfDay, player } = anchor;
  requireStage(validId(anchorId) && validId(historyId) && Number.isInteger(openingMinuteOfDay) &&
    openingMinuteOfDay >= 0 && openingMinuteOfDay < 1440 && validId(player?.id) &&
    typeof player.name === 'string' && player.name.trim(), 'STAGE_ANCHOR');
  return Object.freeze({ anchor: Object.freeze({ anchorId, historyId, openingMinuteOfDay }),
    player: Object.freeze({ actorId: player.id === 'player' ? null : player.id, name: player.name }) });
}

export function createStageProtocol({ binding, hostComposer = 'docked', hostCapabilities, device, grants, canPlay, anchor }) {
  validateComposer(hostComposer);
  const scope = Object.freeze(Object.fromEntries(bindingKeys.map(k => [k, binding[k]])));
  requireStage(Object.values(scope).every(validId), 'STAGE_BINDING');
  let lifecycle = 'active', seq = 0, request = 0, turn = null, draft = '', sound = audioState();
  let lifetime = new AbortController();
  const capabilities = () => negotiateCapabilities({ hostCapabilities, device, grants, lifecycle });
  const perspective = stagePerspective(anchor);
  const frame = () => {
    const caps = capabilities();
    return { type: 'lw:frame', version: 2, binding: scope, hostComposer, hostCapabilities: caps, lifecycle,
      ...(caps.presentation && perspective) };
  };
  function transition(next) {
    requireStage(lifecycle !== 'closed' && ['active', 'suspended', 'closed'].includes(next), 'STAGE_LIFECYCLE');
    if (lifecycle === next) return frame();
    lifecycle = next;
    if (next !== 'active') {
      lifetime.abort();
      turn = null;
      draft = '';
      sound = audioState();
    } else lifetime = new AbortController();
    return frame();
  }
  function event(input, visibility) {
    const { type, requestId, text } = input;
    const caps = capabilities();
    requireStage(lifecycle === 'active' && STAGE_EVENTS.includes(type), 'STAGE_EVENT');
    const out = { type, binding: scope };
    if (type === 'frame.updated') {
      requireStage(caps.presentation && visibility, 'STAGE_DENIED');
      out.presentation = projectPresentation(input.presentation, visibility);
      Object.assign(out, perspective);
    } else {
      requireStage(caps.narrative && validId(requestId), 'STAGE_DENIED');
      requireStage(type === 'turn.started' ? turn === null : requestId === turn, 'STAGE_ORDER');
      out.requestId = requestId;
      switch (type) {
        case 'turn.started': turn = requestId; draft = ''; break;
        case 'turn.phase':
          requireStage(['preparing', 'writing', 'saving'].includes(input.phase));
          out.phase = input.phase;
          break;
        case 'narrative.delta':
        case 'narrative.replaced':
          requireStage(typeof text === 'string');
          draft = type === 'narrative.delta' ? draft + text : text;
          out.text = text;
          break;
        case 'turn.committed':
          requireStage(text === undefined || typeof text === 'string');
          out.text = text ?? draft;
          turn = null;
          draft = '';
          break;
        case 'turn.cancelled':
        case 'turn.failed':
          turn = null;
          draft = '';
          break;
      }
    }
    return { ...out, seq: ++seq };
  }
  // A response is yielded only after the host action actually succeeds.
  // The owner serializes commands on its per-mount MessagePort.
  async function handle(packet, ports) {
    requireStage(packet?.type === 'lw:request' && bindingKeys.every(k => packet.binding?.[k] === scope[k]), 'STAGE_BINDING');
    requireStage(Number.isSafeInteger(packet.id) && packet.id === request + 1, 'STAGE_ORDER');
    request = packet.id;
    const reply = { type: 'lw:result', id: packet.id, binding: scope };
    try {
      const caps = capabilities();
      const { signal } = lifetime;
      if (packet.method === 'input.open') {
        requireStage(caps.input && packet.payload === undefined, 'STAGE_DENIED');
        await ports.openInput({ signal });
        requireStage(!signal.aborted && capabilities().input, 'STAGE_DENIED');
      } else if (packet.method === 'audio') {
        requireStage(caps.audio && packet.payload && typeof canPlay === 'function', 'STAGE_DENIED');
        const next = updateAudio(sound, packet.payload, canPlay);
        await ports.setAudio(next, { signal });
        requireStage(!signal.aborted && capabilities().audio, 'STAGE_DENIED');
        sound = next;
        reply.audio = structuredClone(sound);
      } else if (caps.panel && ports.panel) {
        reply.value = await ports.panel(packet.method, packet.payload, caps, signal);
        requireStage(!signal.aborted || reply.value?.remount === true, 'STAGE_DENIED');
      } else requireStage(false, 'STAGE_DENIED');
      return { ...reply, ok: true };
    } catch (error) {
      return { type: reply.type, binding: scope, id: packet.id, ok: false,
        code: ['STAGE_DENIED', 'STAGE_CHANNEL', 'STAGE_INVALID', 'COLLECTION_CONFLICT', 'COLLECTION_INPUT',
          'UI_REVISION_CONFLICT', 'TURN_BUSY', 'LW_STAGE_STALE'].includes(error.code) ? error.code : 'STAGE_HOST_FAILED' };
    }
  }
  return Object.freeze({ frame, transition, event, handle });
}

// One MessagePort per mount. The parent validates the iframe identity before
// transferring the port; the child does not assume a same-origin parent.
export function createStageClient(port, initial) {
  requireStage(initial?.type === 'lw:frame' && initial.version === 2 && bindingKeys.every(k => validId(initial.binding?.[k])));
  validateComposer(initial.hostComposer);
  const pending = new Map(), listeners = new Set();
  let id = 0, seq = 0, frame = initial;
  function cancelPending() {
    for (const slot of pending.values()) slot.reject(new Error('STAGE_UNMOUNTED'));
    pending.clear();
  }
  port.onmessage = ({ data: message }) => {
    const data = message?.type === 'lw:event' ? message.event : message;
    if (!bindingKeys.every(k => data?.binding?.[k] === initial.binding[k])) return;
    if (data.type === 'lw:frame') {
      frame = data;
      if (data.lifecycle !== 'active') cancelPending();
    } else if (data.type === 'lw:result') {
      const slot = pending.get(data.id);
      if (!slot) return;
      pending.delete(data.id);
      if (data.ok) slot.resolve(data.value ?? data.audio);
      else slot.reject(new Error(data.code));
    } else {
      if (frame.lifecycle !== 'active' || !STAGE_EVENTS.includes(data.type) || data.seq !== seq + 1) return;
      seq = data.seq;
    }
    for (const fn of listeners) fn(data);
  };
  function call(method, payload) {
    return new Promise((resolve, reject) => {
      requireStage(frame.lifecycle === 'active', 'STAGE_LIFECYCLE');
      const packet = { type: 'lw:request', binding: initial.binding, id: ++id, method, payload };
      port.postMessage(packet);
      pending.set(id, { resolve, reject });
    });
  }
  return Object.freeze({ getCapabilities: () => ({ ...frame.hostCapabilities }), hostComposer: initial.hostComposer,
    getPerspective: () => frame.anchor && frame.hostCapabilities.presentation
      ? { anchor: { ...frame.anchor }, player: { ...frame.player } } : null,
    input: { open: () => call('input.open') }, audio: { update: payload => call('audio', payload) },
    panel: { read: () => call('panel.read'), action: (name, payload) => call('panel.action', { name, payload }) },
    collections: { query: payload => call('collections.query', payload), commit: payload => call('collections.commit', payload) },
    image: assetId => call('image.read', { assetId }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    close() { frame = { ...frame, lifecycle: 'closed' }; cancelPending(); listeners.clear(); port.close(); } });
}

// Entry point for isolated collection-backed panels. Layout and theme are
// out-of-band; neither can submit a request or replace a mounted port.
export function connectPanel({ receive, onError }) {
  let client, seq, chain = Promise.resolve();
  const root = document.documentElement;
  function serial(task) {
    const result = chain.then(task);
    chain = result.catch(() => {});
    return result;
  }
  async function refresh() {
    const view = await client.panel.read();
    if (seq === undefined) seq = view.collectionsSeq;
    if (seq !== view.collectionsSeq) throw new Error('集合已改变，请重新打开面板');
    await receive(view, client.getCapabilities());
    root.dataset.panelReady = 'true';
  }
  window.addEventListener('message', e => {
    if (e.source !== parent) return;
    const data = e.data?.type === 'lw:frame' && e.data.frame ? e.data.frame : e.data ?? {};
    if (data.type === 'rph:theme-mode' && ['light', 'dark'].includes(data.themeMode)) {
      root.dataset.hostTheme = data.themeMode;
      root.style.colorScheme = data.themeMode;
    }
    if (data.type === 'rph:viewport') {
      for (const k of ['top', 'right', 'bottom', 'left', 'ime']) {
        const key = k === 'ime' ? '--rph-ime-offset' : '--rph-safe-' + k;
        const value = data.vars?.[key] ?? (Number.isFinite(data[k]) ? data[k] + 'px' : '');
        if (/^\d+(?:\.\d+)?px$/.test(value)) root.style.setProperty(key, value);
      }
    }
    if (client || data.type !== 'lw:frame' || data.version !== 2 || !e.ports[0]) return;
    client = window.RPH_LW = createStageClient(e.ports[0], data);
    root.dataset.composer = client.hostComposer;
    const caps = client.getCapabilities();
    if (!caps.collections || !caps.panel || !caps.presentation || !caps.panelWrite || !caps.ack) return onError(new Error('请授权读写作品面板和当前分支集合'));
    client.subscribe(event => {
      if (event.type === 'frame.updated') refresh().catch(onError);
    });
    window.addEventListener('pagehide', () => client.close(), { once: true });
  });
  parent.postMessage({ type: 'lw:ready', version: 2 }, '*');
  return {
    page: (collection, cursor, limit) => client.collections.query({ collection, cursor, limit }),
    async rows(collection) {
      let cursor;
      const rows = [];
      do {
        const page = await client.collections.query({ collection, cursor, limit: 200 });
        if (page.at !== seq) throw new Error('集合已改变，请重新打开面板');
        rows.push(...page.items);
        cursor = page.next;
      } while (cursor);
      return rows.reverse();
    },
    commit(changes) {
      return serial(async () => {
        if (!changes.length) return;
        const result = await client.collections.commit({ expectedSeq: seq, changes });
        seq = result.seq;
        return result;
      });
    },
    action: (name, payload) => serial(() => client.panel.action(name, payload)),
    async image(assetId) {
      if (!client.getCapabilities().images) return null;
      const image = await client.image(assetId);
      return image?.available ? URL.createObjectURL(new Blob([image.bytes], { type: image.type })) : null;
    },
  };
}

// SPDX-License-Identifier: AGPL-3.0
// Isolated ST Stage App container (st.stage/v1) shared by v17 desktop and v27 mobile.
// Strictly follows packages/compatibility/st-compat/isolated-stage-app-contract.md
// and packages/desktop-product/docs/rph-0.2-api.md L292-307 & L328-333.

import { iframeBaseThemeCss, iframeThemeHotUpdateRuntime, resolveAuthorColorScheme } from './custom-ui/sandboxed-surface.mjs';
import { dispatchStCommand } from '../../compatibility/st-compat/slash-commands.mjs';
import { applicationTextMount, createPanelOpeningWriter, panelMessageEvents } from './st-panel-generation.mjs';
import { attachMobilePanelViewportShell } from './mobile-iframe-author-bridge.mjs';
import { installAuthorNotices, publishAuthorNotice } from './author-notice.mjs';

const MAX_RPC_BYTES = 2 * 1024 * 1024;
const MAX_CONCURRENT_RPC = 16;
const MAX_RPC_PER_SECOND = 60;
const WORLD_BOOK_COMMANDS = new Set([
  'createWorldbookEntries',
  'updateWorldbookWith',
  'patchWorldbookEnabled',
  'replaceWorldbook',
  'deleteWorldbookEntries'
]);
const MAX_WORLDBOOK_READ_PINS = 32;
const SCOPE_KEYS = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const sameScope = (left, right) => Boolean(left && right && SCOPE_KEYS.every(key => left[key] === right[key]));
const isPlainObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const isValidBookUid = value => (typeof value === 'string' && value.length > 0) || (typeof value === 'number' && Number.isFinite(value));
const uidIdentity = uid => `${typeof uid}:${String(uid)}`;
function sameJsonValue(left, right) {
  if (Object.is(left, right)) return true;
  if (typeof left !== typeof right || left === null || right === null || typeof left !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left)) {
    return left.length === right.length && left.every((item, i) => sameJsonValue(item, right[i]));
  }
  const lk = Object.keys(left), rk = Object.keys(right);
  return lk.length === rk.length && lk.every(key => Object.hasOwn(right, key) && sameJsonValue(left[key], right[key]));
}
function isValidEnabledPatchEntry(item) {
  if (!isPlainObject(item)) return false;
  const keys = Object.keys(item);
  return keys.length === 3 &&
    Object.hasOwn(item, 'index') && Number.isSafeInteger(item.index) && item.index >= 0 &&
    Object.hasOwn(item, 'uid') && isValidBookUid(item.uid) &&
    Object.hasOwn(item, 'enabled') && typeof item.enabled === 'boolean';
}
function applyConfirmedEnabledChanges(baseEntries, changes) {
  const rebuilt = baseEntries.map(entry => structuredClone(entry));
  for (const change of changes) {
    rebuilt[change.index].enabled = change.enabled;
  }
  return rebuilt;
}

const json = value => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
const stageError = (code, message) => Object.assign(new Error(message), { code });

export function buildStageBinding(snapshot) {
  const bindingId = snapshot?.archiveBinding?.bindingId;
  const scope = snapshot?.archiveBinding?.scope;
  const cardRevision = snapshot?.cardUiIdentity?.cardRevision;
  const expectedRevision = snapshot?.revision !== undefined && snapshot?.revision !== null
    ? String(snapshot.revision).trim()
    : '';
  if (!bindingId || !scope || typeof scope !== 'object' || !cardRevision || !expectedRevision) {
    return null;
  }
  return {
    bindingId: String(bindingId),
    scope: {
      workspaceId: String(scope.workspaceId || ''),
      runtimeId: String(scope.runtimeId || ''),
      workId: String(scope.workId || ''),
      sessionId: String(scope.sessionId || ''),
      branchId: String(scope.branchId || '')
    },
    cardRevision: String(cardRevision),
    expectedRevision
  };
}

// Only a compatible lease issued for this kind of child can restore its storage.
// A strict lease carries no channel; a malformed one must not silently start an empty page.
export function compatibleChildFrame(lease, kind) {
  if (lease?.mode === 'strict' && !lease.channel && !lease.frameStorage && !lease.applicationText) return false;
  if (lease?.mode === 'compatible' && lease.frameStorage === kind && typeof lease.channel === 'string' && lease.channel) return true;
  throw stageError('ST_STAGE_APP_STALE', '内页存储不可用，请重新打开当前存档');
}

export function checkedAtBookEntries(receipt, name, expectedRevision, currentRevision) {
  if (receipt?.name !== name || receipt.revision !== expectedRevision || expectedRevision !== String(currentRevision) ||
      !Array.isArray(receipt.entries)) throw stageError('ST_STAGE_APP_STALE', '世界书回执与当前存档不一致');
  return receipt.entries;
}

export function collectStageApps(snapshot) {
  const list = Array.isArray(snapshot?.stShellState?.compiled?.stageApps)
    ? snapshot.stShellState.compiled.stageApps
    : [];
  const cardScripts = [];
  const panelDocuments = new Map();
  for (const app of list) {
    if (!app || app.kind !== 'stage-app' || app.enabled === false || !app.appId || !app.digest) continue;
    if (app.entry?.kind === 'card-script') {
      cardScripts.push(app);
    } else if (app.entry?.kind === 'panel-document') {
      panelDocuments.set(String(app.appId), app);
    }
  }
  return { cardScripts, panelDocuments };
}

function mountedMessagePanel(snapshot, app, messageId) {
  if (app.entry?.kind !== 'panel-document') return;
  const first = snapshot.stShellState?.display?.find(row => row.id === messageId)?.authorPanel;
  if (!first) return;
  const matches = [first, ...(first.additionalPanels ?? [])].map((panel, panelIndex) => ({ panel, panelIndex }))
    .filter(({ panel }) => panel.stageAppId === app.appId);
  if (matches.length !== 1) return;
  const { panel, panelIndex } = matches[0];
  return { panel, source: Object.freeze({ messageId, panelIndex, sourceEntryId: panel.sourceEntryId ?? null,
    cardRevision: snapshot.cardUiIdentity.cardRevision }) };
}

/** Guest-side st.stage/v1 MessageChannel bootstrap. Runs ONLY inside the isolated opaque iframe. */
function stageAppGuestBootstrap(handshakeToken, appId, initialPayload, installNotices) {
  const host = parent;
  const channel = new MessageChannel();
  const port = channel.port1;
  installNotices(notice => port.postMessage({ type: 'st.stage/v1/author-notice', notice }));
  let state = initialPayload.snapshot || { revision: 0, state: {}, messages: [], variableDomains: null };
  const bookName = String(initialPayload.bookName || '');
  const cardTitle = String(initialPayload.cardTitle || '');
  let seq = 0;
  const pending = new Map();
  const events = new Map();
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  const rpc = (method, args = [], revision = state.revision ?? 0) => new Promise((resolve, reject) => {
    const id = `stage-${++seq}`;
    pending.set(id, { resolve, reject });
    port.postMessage({ id, method, args, revision });
  });

  const emitLocal = async (name, ...args) => {
    const set = events.get(name);
    if (!set) return;
    for (const fn of [...set]) {
      try { await fn(...args); } catch (err) {
        port.postMessage({ type: 'st.stage/v1/error', code: 'ST_STAGE_SCRIPT' });
      }
    }
  };

  // document.open() can replace the document element. Bind to the current root,
  // not the loader's element, and report only the state confirmed by the host.
  let expanded = false;
  if (initialPayload.panelFullscreen) {
    const request = Element.prototype.requestFullscreen;
    Element.prototype.requestFullscreen = function (...options) {
      if (this !== document.documentElement && request) return request.apply(this, options);
      const event = window.event;
      if (this !== document.documentElement || !event?.isTrusted || !['click', 'keydown', 'pointerup'].includes(event.type) || !navigator.userActivation?.isActive)
        return Promise.reject(new DOMException('请在当前面板中操作', 'NotAllowedError'));
      return rpc('panelFullscreen', [true]);
    };
    Object.defineProperties(document, {
      fullscreenEnabled: { value: true },
      fullscreenElement: { get: () => expanded ? document.documentElement : null },
      exitFullscreen: { value: () => rpc('panelFullscreen', [false]) }
    });
  }

  port.onmessage = ({ data }) => {
    if (!data || typeof data !== 'object') return;
    if (data.type === 'st.stage/v1/fullscreen' && initialPayload.panelFullscreen) {
      expanded = data.active === true;
      document.dispatchEvent(new Event('fullscreenchange', { bubbles: true }));
      return;
    }
    if (data.type === 'st.stage/v1/state' && data.snapshot) {
      state = data.snapshot;
      window.lastMessageId = Math.max(0, (state.messages || []).length - 1);
      return;
    }
    if (data.type === 'st.stage/v1/event' && typeof data.event === 'string') {
      void emitLocal(data.event, ...(Array.isArray(data.args) ? data.args : []));
      return;
    }
    if (data.id && pending.has(data.id)) {
      const req = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) req.reject(Object.assign(new Error(data.error.message || '舞台请求失败'), data.error));
      else req.resolve(data.result);
    }
  };
  port.start();

  const resolveMsgIdx = id => {
    const msgs = Array.isArray(state.messages) ? state.messages : [];
    if (id === undefined || id === 'latest') return Math.max(0, msgs.length - 1);
    const n = Number(id);
    const idx = n < 0 ? msgs.length + n : n;
    if (!Number.isSafeInteger(idx) || !msgs[idx]) {
      throw Object.assign(new Error(`楼层不存在：${id}`), { code: 'ST_AUTHOR_PANEL_MESSAGE' });
    }
    return idx;
  };

  const isMessageVarDomain = options => !options || options.type == null || options.type === 'message';
  const rawGetVariables = (option = { type: 'message' }) => {
    const type = option?.type ?? 'message';
    if (type === 'global' || type === 'globals') {
      throw Object.assign(new Error('不开放跨卡 global 变量作用域'), { code: 'ST_COMMAND_SCOPE' });
    }
    if (type === 'chat' || type === 'character') {
      return clone(state.variableDomains?.[type] ?? {});
    }
    if (type === 'script') {
      const sid = String(option?.script_id || appId);
      return clone(state.variableDomains?.script?.[sid] ?? {});
    }
    const idx = resolveMsgIdx(option?.message_id);
    const domainRow = state.variableDomains?.messages?.[idx];
    if (domainRow) return clone(domainRow);
    const msg = state.messages?.[idx];
    return clone(msg?.variables?.[msg.swipe_id ?? 0] ?? msg?.data ?? { stat_data: state.state || {} });
  };
  window.getVariables = rawGetVariables;
  window.getAllVariables = () => clone(Object.assign(
    {},
    window.getVariables({ type: 'character' }),
    window.getVariables({ type: 'chat' }),
    window.getVariables({ type: 'message' })
  ));
  window.getCurrentMessageId = () => Math.max(0, (state.messages || []).length - 1);
  window.getLastMessageId = () => Math.max(0, (state.messages || []).length - 1);
  window.lastMessageId = window.getLastMessageId();
  window.getChatMessages = (range = '0-{{lastMessageId}}', option = {}) => {
    const msgs = Array.isArray(state.messages) ? state.messages : [];
    const last = Math.max(0, msgs.length - 1);
    const src = String(range).replace(/\{\{lastMessageId\}\}/gi, String(last)).replace(/\{\{messageId\}\}/gi, String(last));
    const m = /^(-?\d+)(?:-(-?\d*))?$/.exec(src);
    if (!m) return [];
    const clamp = v => {
      const n = Number(v);
      const r = n < 0 ? msgs.length + n : n;
      return Math.max(0, Math.min(last, r));
    };
    const [start, end] = [clamp(m[1]), clamp(m[2] === '' ? last : m[2] ?? m[1])].sort((a, b) => a - b);
    return msgs.slice(start, end + 1).flatMap((row, offset) => {
      const idx = start + offset;
      if (option?.role && option.role !== 'all' && option.role !== row.role) return [];
      const out = {
        message_id: idx,
        name: row.name ?? (row.role === 'user' ? '玩家' : cardTitle),
        role: row.role,
        is_hidden: row.is_hidden === true,
        message: row.content ?? '',
        data: state.variableDomains?.messages?.[idx] ?? row.data ?? {}
      };
      if (Number.isInteger(row.swipe_id) && row.swipe_id >= 0) {
        out.swipe_id = row.swipe_id;
      }
      return [clone(out)];
    });
  };
  window.replaceVariables = (variables, options = { type: 'message' }) => rpc(
    'replaceVariables',
    [variables, options],
    !initialPayload.atDisplayOnly && isMessageVarDomain(options) ? state.revision : undefined
  );
  window.updateVariablesWith = async (updater, options = { type: 'message' }, internal) => {
    if (!initialPayload.atDisplayOnly && isMessageVarDomain(options)) {
      const callOptions = options && typeof options === 'object' ? clone(options) : { type: 'message' };
      const revision = state.revision;
      const current = rawGetVariables(callOptions);
      const next = await updater(current);
      if (state.revision !== revision) {
        throw Object.assign(new Error('面板读取变量后会话已变化，请刷新后重试'), { code: 'PLAY_ACTION_STALE' });
      }
      const committed = await rpc('replaceVariables', [next, callOptions], revision);
      return internal?.returnCommitted === true ? committed : next;
    }
    const revision = state.revision;
    const current = window.getVariables(options);
    const next = await updater(current);
    if (initialPayload.atDisplayOnly) await rpc('replaceVariables', [next, options], revision);
    else await window.replaceVariables(next, options);
    return next;
  };
  window.setChatMessages = (messages, options = {}) => rpc('setChatMessages', [messages, options]);
  window.triggerSlash = command => rpc('triggerSlash', [command]);
  window.getButtonEvent = name => appId + ':' + name;
  window.eventOn = (name, cb) => {
    if (typeof cb !== 'function') return { stop() {} };
    if (!events.has(name)) events.set(name, new Set());
    events.get(name).add(cb);
    return { stop: () => events.get(name)?.delete(cb) };
  };
  window.eventOff = (name, cb) => { events.get(name)?.delete(cb); };
  window.eventEmit = (name, ...args) => emitLocal(name, ...args);
  window.getCharWorldbookNames = () => ({ primary: bookName || null, additional: [] });
  window.getWorldbook = name => rpc('st.worldbook.read', [name || bookName]);
  window.createWorldbookEntries = (name, entries) => rpc('st.worldbook.write', [name || bookName, 'createWorldbookEntries', entries]);
  window.replaceWorldbook = (name, entries) => rpc('st.worldbook.write', [name || bookName, 'replaceWorldbook', entries]);
  window.deleteWorldbookEntries = async (name, predicateOrUids) => {
    const targetName = name || bookName;
    if (typeof predicateOrUids === 'function') {
      const current = await window.getWorldbook(targetName);
      const uids = (Array.isArray(current) ? current : []).filter(predicateOrUids).map(e => e.uid);
      return rpc('st.worldbook.write', [targetName, 'deleteWorldbookEntries', uids]);
    }
    return rpc('st.worldbook.write', [targetName, 'deleteWorldbookEntries', Array.isArray(predicateOrUids) ? predicateOrUids : []]);
  };
  const isPlain = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
  const isUid = value => (typeof value === 'string' && value.length > 0) || (typeof value === 'number' && Number.isFinite(value));
  const uidTag = uid => `${typeof uid}:${String(uid)}`;
  const sameVal = (a, b) => {
    if (Object.is(a, b)) return true;
    if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => sameVal(v, b[i]));
    const ak = Object.keys(a), bk = Object.keys(b);
    return ak.length === bk.length && ak.every(k => Object.hasOwn(b, k) && sameVal(a[k], b[k]));
  };
  const extractEnabledOnlyDelta = (current, next) => {
    if (!Array.isArray(current) || !Array.isArray(next) || current.length !== next.length) return { ok: false };
    const seen = new Set();
    const changes = [];
    for (let i = 0; i < current.length; i++) {
      const a = current[i], b = next[i];
      if (!isPlain(a) || !isPlain(b) || !isUid(a.uid) || !isUid(b.uid)) return { ok: false };
      if (typeof a.enabled !== 'boolean' || typeof b.enabled !== 'boolean') return { ok: false };
      const tag = uidTag(a.uid);
      if (seen.has(tag) || a.uid !== b.uid) return { ok: false };
      seen.add(tag);
      const ak = Object.keys(a), bk = Object.keys(b);
      if (ak.length !== bk.length) return { ok: false };
      for (let j = 0; j < ak.length; j++) {
        const k = ak[j];
        if (!Object.hasOwn(b, k)) return { ok: false };
        if (k === 'enabled') continue;
        if (!sameVal(a[k], b[k])) return { ok: false };
      }
      if (a.enabled !== b.enabled) changes.push({ index: i, uid: a.uid, enabled: b.enabled });
    }
    return { ok: true, changes };
  };
  window.updateWorldbookWith = async (name, updater) => {
    const targetName = name || bookName;
    const read = await rpc('st.worldbook.read', [targetName, { forUpdate: true }]);
    const current = Array.isArray(read?.entries) ? read.entries : [];
    const readToken = typeof read?.readToken === 'string' ? read.readToken : '';
    const draft = clone(current);
    const returned = typeof updater === 'function' ? await updater(draft) : draft;
    const next = returned === undefined ? draft : returned;
    if (readToken) {
      const delta = extractEnabledOnlyDelta(current, next);
      if (delta.ok) {
        return rpc('st.worldbook.write', [targetName, 'patchWorldbookEnabled', delta.changes, readToken]);
      }
    }
    return rpc('st.worldbook.write', [targetName, 'updateWorldbookWith', next]);
  };
  window.fillDraft = text => rpc('fillDraft', [String(text ?? '')]);
  window.generate = input => rpc('panelGenerate', [input]);
  window.generateRaw = input => input && typeof input === 'object' && Object.hasOwn(input, 'injects')
    ? Promise.reject(Object.assign(new Error('原始生成不能使用本档的临时聊天消息。'), { code: 'ST_PANEL_GENERATE_CONTEXT' }))
    : rpc('panelGenerate', [input]);
  window.Mvu = Object.freeze({ getMvuData: window.getVariables, events: Object.freeze({ VARIABLE_UPDATE_ENDED: 'mag_variable_update_ended' }) });
  window.waitGlobalInitialized = async name => {
    if (name === 'Mvu') return window.Mvu;
    if (name === 'TavernHelper') return window.TavernHelper;
    return window[name];
  };
  window.toastr = Object.freeze({
    info: msg => port.postMessage({ type: 'st.stage/v1/toast', level: 'info', message: String(msg ?? '') }),
    success: msg => port.postMessage({ type: 'st.stage/v1/toast', level: 'success', message: String(msg ?? '') }),
    warning: msg => port.postMessage({ type: 'st.stage/v1/toast', level: 'warning', message: String(msg ?? '') }),
    error: msg => port.postMessage({ type: 'st.stage/v1/toast', level: 'error', message: String(msg ?? '') })
  });
  window.TavernHelper = Object.freeze({
    getVariables: window.getVariables,
    getAllVariables: window.getAllVariables,
    getCurrentMessageId: window.getCurrentMessageId,
    getLastMessageId: window.getLastMessageId,
    getChatMessages: window.getChatMessages,
    replaceVariables: window.replaceVariables,
    updateVariablesWith: window.updateVariablesWith,
    setChatMessages: window.setChatMessages,
    triggerSlash: window.triggerSlash,
    getButtonEvent: window.getButtonEvent,
    eventOn: window.eventOn,
    eventOff: window.eventOff,
    eventEmit: window.eventEmit,
    getCharWorldbookNames: window.getCharWorldbookNames,
    getWorldbook: window.getWorldbook,
    createWorldbookEntries: window.createWorldbookEntries,
    updateWorldbookWith: window.updateWorldbookWith,
    replaceWorldbook: window.replaceWorldbook,
    deleteWorldbookEntries: window.deleteWorldbookEntries,
    generate: window.generate,
    generateRaw: window.generateRaw,
    fillDraft: window.fillDraft,
    waitGlobalInitialized: window.waitGlobalInitialized
  });

  const SKIP_TAGS = /^(?:script|style|meta|link|template|noscript)$/i;
  const UI_SELECTOR = 'canvas,img,svg,video,audio,iframe,input,textarea,select,button,[role=button]';
  const measureVisibleUi = () => {
    const body = document.body;
    const root = document.getElementById('rph-stage-app-root');
    const containers = [];
    if (root) containers.push(root);
    if (body && body !== root) containers.push(body);
    let maxHeight = 0;
    let hasVisibleUi = false;
    const seen = new Set();
    const scrollY = typeof window.scrollY === 'number' ? window.scrollY : 0;

    const inspectNode = el => {
      if (!el || seen.has(el)) return;
      seen.add(el);
      const tag = String(el.tagName || el.localName || '');
      if (SKIP_TAGS.test(tag) || el.hidden === true) return;
      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return;
      const rect = typeof el.getBoundingClientRect === 'function'
        ? el.getBoundingClientRect()
        : { top: 0, bottom: 0, height: 0 };
      const rectH = Number(rect.height) || 0;
      const scrollH = Number(el.scrollHeight) || 0;
      const pos = cs?.position || '';
      const isFloating = pos === 'fixed' || pos === 'absolute';
      const hasText = (typeof el.innerText === 'string' ? el.innerText : '').trim().length > 0;
      const isInteractive = typeof el.matches === 'function' && el.matches(UI_SELECTOR);
      const hasBgImage = Boolean(cs && cs.backgroundImage && cs.backgroundImage !== 'none');

      if (rectH > 0) {
        if (hasText || isInteractive || hasBgImage || el.parentElement === body || el.parentElement === root) {
          hasVisibleUi = true;
        }
        const bottom = isFloating ? (Number(rect.bottom) || rectH) : ((Number(rect.top) || 0) + scrollY + rectH);
        maxHeight = Math.max(maxHeight, bottom, isFloating ? rectH : scrollH);
      } else if (scrollH > 0 && hasText) {
        hasVisibleUi = true;
        maxHeight = Math.max(maxHeight, scrollH);
      } else if (hasText) {
        hasVisibleUi = true;
      }

      if (el.children) {
        for (const child of el.children) {
          if (child === root) continue;
          const childTag = String(child.tagName || child.localName || '');
          if (SKIP_TAGS.test(childTag)) continue;
          inspectNode(child);
        }
      }
    };

    for (const c of containers) {
      if (c?.children) {
        for (const child of c.children) {
          if (child === root) continue;
          inspectNode(child);
        }
      }
      if (c === root) {
        const rootText = (typeof c.innerText === 'string' ? c.innerText : '').trim();
        if (rootText.length > 0) {
          hasVisibleUi = true;
          const rect = typeof c.getBoundingClientRect === 'function' ? c.getBoundingClientRect() : { height: 0 };
          maxHeight = Math.max(maxHeight, Number(rect.height) || 0, Number(c.scrollHeight) || 0);
        }
      }
    }

    if (!hasVisibleUi) {
      for (const c of containers) {
        if (typeof c?.querySelectorAll !== 'function') continue;
        for (const el of c.querySelectorAll('*')) {
          if (el === root || seen.has(el)) continue;
          const tag = String(el.tagName || el.localName || '');
          if (SKIP_TAGS.test(tag) || el.hidden === true) continue;
          const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
          if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) continue;
          const rect = typeof el.getBoundingClientRect === 'function'
            ? el.getBoundingClientRect()
            : { top: 0, bottom: 0, height: 0 };
          const rectH = Number(rect.height) || 0;
          if (rectH <= 0) continue;
          const isInteractive = typeof el.matches === 'function' && el.matches(UI_SELECTOR);
          const hasBgImage = Boolean(cs && cs.backgroundImage && cs.backgroundImage !== 'none');
          const hasText = (typeof el.innerText === 'string' ? el.innerText : '').trim().length > 0;
          if (isInteractive || hasBgImage || hasText) {
            hasVisibleUi = true;
            const pos = cs?.position || '';
            const bottom = (pos === 'fixed' || pos === 'absolute')
              ? (Number(rect.bottom) || rectH)
              : ((Number(rect.top) || 0) + scrollY + rectH);
            maxHeight = Math.max(maxHeight, bottom, Number(el.scrollHeight) || 0);
          }
        }
      }
    }

    const height = hasVisibleUi ? Math.min(24000, Math.max(0, Math.ceil(maxHeight))) : 0;
    return { height, hasVisibleUi, empty: !hasVisibleUi };
  };

  const reportHeight = () => {
    const { height, hasVisibleUi, empty } = measureVisibleUi();
    port.postMessage({ type: 'st.stage/v1/resize', height, hasVisibleUi, empty });
  };
  let resizeTimer = null;
  const scheduleReportHeight = () => {
    if (resizeTimer !== null) return;
    resizeTimer = setTimeout(() => {
      resizeTimer = null;
      reportHeight();
    }, 16);
  };

  window.addEventListener('error', ev => {
    if (ev.error?.name === 'QuotaExceededError') {
      port.postMessage({ type: 'st.stage/v1/error', code: 'QuotaExceededError' });
      return;
    }
    const rawMsg = String(ev.error?.message || ev.message || '舞台脚本异常');
    const isCrossOrigin = ev.error?.name === 'SecurityError' || /Blocked a frame with origin "null"/i.test(rawMsg);
    if (isCrossOrigin) {
      ev.preventDefault();
      port.postMessage({
        type: 'st.stage/v1/error',
        severity: 'info',
        code: 'ST_STAGE_CROSS_ORIGIN_BLOCKED',
        message: '已拦截卡内脚本对宿主父窗口的跨源访问（独立隔离沙盒已生效）'
      });
      return;
    }
    port.postMessage({ type: 'st.stage/v1/error', code: 'ST_STAGE_SCRIPT' });
  });
  window.addEventListener('unhandledrejection', ev => {
    if (ev.reason?.name === 'QuotaExceededError') {
      port.postMessage({ type: 'st.stage/v1/error', code: 'QuotaExceededError' });
      return;
    }
    const rawMsg = String(ev.reason?.message || ev.reason || '舞台异步异常');
    const isCrossOrigin = ev.reason?.name === 'SecurityError' || /Blocked a frame with origin "null"/i.test(rawMsg);
    if (isCrossOrigin) {
      ev.preventDefault();
      port.postMessage({
        type: 'st.stage/v1/error',
        severity: 'info',
        code: 'ST_STAGE_CROSS_ORIGIN_BLOCKED',
        message: '已拦截卡内异步脚本对宿主父窗口的跨源访问（独立隔离沙盒已生效）'
      });
      return;
    }
    port.postMessage({ type: 'st.stage/v1/error', code: 'ST_STAGE_SCRIPT' });
  });
  window.addEventListener('securitypolicyviolation', ev => {
    const isEval = String(ev.effectiveDirective || ev.violatedDirective || '').startsWith('script-src')
      && (ev.blockedURI === 'eval' || /unsafe-eval|\beval\b|new\s+Function/i.test(String(ev.sample || ev.blockedURI || '')));
    port.postMessage({
      type: 'st.stage/v1/error',
      code: isEval ? 'ST_PANEL_DYNAMIC_CODE' : 'ST_AUTHOR_PANEL_NETWORK_DENIED',
      resource: isEval ? 'script' : String(ev.effectiveDirective || '').split('-')[0]
    });
  });

  // Handshake: transfer port2 to parent via exact one-shot token + appId
  host.postMessage({ type: 'st.stage/v1/hello', token: handshakeToken, appId }, '*', [channel.port2]);

  const attachObservers = () => {
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(scheduleReportHeight);
      if (document.documentElement) ro.observe(document.documentElement);
      if (document.body) ro.observe(document.body);
    }
    if (typeof MutationObserver === 'function' && document.body) {
      const mo = new MutationObserver(scheduleReportHeight);
      mo.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    }
  };
  if (document.body) attachObservers();
  else window.addEventListener('DOMContentLoaded', attachObservers, { once: true });

  window.addEventListener('load', () => {
    reportHeight();
    port.postMessage({ type: 'st.stage/v1/ready', appId });
  }, { once: true });
}

export function buildStStageAppDocument({
  entryKind,
  entryText,
  handshakeToken,
  appId,
  mode = 'compatible',
  snapshot, atDisplayOnly = false, panelFullscreen = false,
  bookName = '',
  cardTitle = '',
  themeMode = 'light',
  libraries = ''
}) {
  const compatible = mode === 'compatible';
  const scriptSrc = compatible ? "'unsafe-inline' 'unsafe-eval' blob:" : "'unsafe-inline'";
  const workerSrc = compatible ? 'blob:' : "'none'";
  const imgSrc = compatible ? 'data: blob:' : 'data:';
  const mediaSrc = compatible ? 'data: blob:' : 'data:';
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${scriptSrc}; worker-src ${workerSrc}; style-src 'unsafe-inline'; img-src ${imgSrc}; media-src ${mediaSrc}; font-src data:; connect-src 'none'; frame-src about:; object-src 'none'; base-uri 'none'; form-action 'none'">`;
  const resolvedTheme = resolveAuthorColorScheme(entryText, themeMode);
  const themeStyle = `<style data-host-theme="${resolvedTheme}">${iframeBaseThemeCss(resolvedTheme)}html,body{margin:0;max-width:100%;box-sizing:border-box;}</style>`;
  const themeHotScript = `<script>(${iframeThemeHotUpdateRuntime.toString()})(${json(iframeBaseThemeCss('dark'))},${json(iframeBaseThemeCss('light'))});</script>`;
  const initialPayload = {
    atDisplayOnly,
    panelFullscreen: compatible && entryKind === 'panel-document' && panelFullscreen,
    snapshot: {
      revision: snapshot?.revision ?? 0,
      state: snapshot?.state ?? {},
      messages: snapshot?.messages ?? [],
      variableDomains: snapshot?.variableDomains ?? null
    },
    bookName,
    cardTitle
  };
  const bootScript = `<script>(${stageAppGuestBootstrap.toString()})(${json(handshakeToken)},${json(appId)},${json(initialPayload)},${installAuthorNotices});</script>`;
  const safeLibraries = typeof libraries === 'string' && libraries.trim() ? libraries : '';

  if (entryKind === 'card-script') {
    const safeScript = String(entryText || '').replace(/<\/script/gi, '<\\/script');
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="${resolvedTheme}">${cspMeta}${themeStyle}${themeHotScript}${bootScript}${safeLibraries}</head><body><div id="rph-stage-app-root" data-stage-app="${appId.replace(/"/g, '&quot;')}"></div><script>\n${safeScript}\n//# sourceURL=st-stage-app-${appId}.js\n</script></body></html>`;
  }

  // panel-document: inject CSP + theme + st.stage/v1 bootstrap into the author's full HTML document
  const raw = String(entryText || '').trim();
  const headInject = `${cspMeta}<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="${resolvedTheme}">${themeStyle}${themeHotScript}${bootScript}${safeLibraries}`;
  if (/<head\b[^>]*>/i.test(raw)) {
    return raw.replace(/<head\b[^>]*>/i, m => `${m}${headInject}`);
  }
  if (/<html\b[^>]*>/i.test(raw)) {
    return raw.replace(/<html\b[^>]*>/i, m => `${m}<head>${headInject}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${headInject}</head><body>${raw}</body></html>`;
}

export async function mountStStageApp({
  document: doc,
  container,
  app,
  snapshot,
  stStage,
  session,
  libraries = '',
  themeMode = 'light',
  autoSendAllowed = false,
  onDraft = () => {},
  onAutoSend = null,
  onPanelGenerate = null,
  onWorldbookUpdated = null,
  onToast = null,
  messageId = 'opening', onDiagnostic = () => {}
}) {
  if (!doc || !container || !app?.appId || !app?.digest) {
    throw stageError('ST_STAGE_APP_UNKNOWN', '隔离舞台参数不完整');
  }
  const win = doc.defaultView;
  const handshakeToken = win?.crypto?.randomUUID
    ? win.crypto.randomUUID()
    : `stage-${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const report = (phase, error, resource) => {
    const event = stageDiagnostic(phase, messageId, error, resource);
    onDiagnostic(event);
    return event;
  };
  // Keep readable text separate from diagnostics. Never insert the author's document into the host.
  const appendReading = (parent, open) => {
    if (parent.querySelector('[data-stage-reading]')) return;
    const rows = snapshot?.messages || [];
    const row = messageId === 'opening' ? rows[0] : rows.find(item => String(item.messageId) === String(messageId));
    if (!row?.text) return;
    const reading = doc.createElement('details');
    reading.dataset.stageReading = '';
    reading.open = open;
    const title = doc.createElement('summary');
    title.textContent = '查看本楼原文';
    const prose = doc.createElement('div');
    prose.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere';
    prose.textContent = row.text;
    reading.append(title, prose);
    parent.append(reading);
  };
  const failure = (phase, error) => {
    const event = report(phase, error);
    const fallback = doc.createElement('div');
    const status = doc.createElement('div');
    status.setAttribute('role', 'status');
    status.className = 'rph-st-stage-app-notice';
    status.dataset.stageCode = event.code;
    status.textContent = event.summary;
    fallback.append(status);
    appendReading(fallback, true);
    container.append(fallback);
    return { element: fallback, unmount: () => fallback.remove() };
  };
  const binding = buildStageBinding(snapshot);
  if (!binding) return failure('entry', { code: 'ST_STAGE_APP_STALE' });
  const atDisplayOnly = snapshot.stShellState?.displayOnly === true && binding.scope.runtimeId === 'agent-tavern';
  const mounted = mountedMessagePanel(snapshot, app, messageId);
  if (typeof stStage?.readEntry !== 'function') return failure('entry', { code: 'ST_STAGE_APP_UNKNOWN' });
  const target = { ...binding, appId: String(app.appId), digest: String(app.digest) };
  let entryRes, lease;
  try {
    entryRes = await stStage.readEntry(target);
    report('entry');
  } catch (error) { return failure('entry', error); }
  try {
    if (typeof stStage?.prepareFrame !== 'function') return failure('frame', { code: 'ST_STAGE_FRAME_UNAVAILABLE' });
    const source = binding.scope.runtimeId === 'sillytavern' && mounted?.source;
    lease = await stStage.prepareFrame(source ? { ...target, messageId: source.messageId,
      panelIndex: source.panelIndex, sourceEntryId: source.sourceEntryId } : target);
    report('frame');
  } catch (error) { return failure('frame', error); }
  const effectiveMode = lease?.mode === 'strict' ? 'strict' : 'compatible';

  // 3. Build isolated DOM container + empty sandboxed iframe (never set srcdoc when RPH02StageFrames is present!)
  const entryKind = String(app.entry?.kind || entryRes.kind || 'card-script');
  const isCardScript = entryKind === 'card-script';
  const wrapper = doc.createElement('section');
  wrapper.className = 'rph-st-stage-app-wrap';
  wrapper.dataset.stStageAppId = String(app.appId);
  wrapper.dataset.stStageEntryKind = entryKind;
  wrapper.dataset.stStageMode = effectiveMode;

  const iframe = doc.createElement('iframe');
  iframe.className = 'rph-st-stage-app-frame';
  iframe.dataset.rphStageApp = String(app.appId);
  iframe.dataset.rphStageKind = entryKind;
  iframe.title = String(snapshot?.title || app.appId);
  // A document can create its first form after opening an in-app page. The
  // HTTP carrier and the document both keep form-action 'none'.
  const localForms = entryKind === 'panel-document' && entryRes.kind === 'panel-document';
  iframe.setAttribute('sandbox', localForms ? 'allow-scripts allow-forms' : 'allow-scripts');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.style.cssText = isCardScript
    ? 'display:block;width:100%;height:120px;min-height:0;border:0;background:transparent;'
    : 'display:block;width:100%;min-height:120px;height:320px;border:0;background:transparent;';

  const setStageCollapsed = collapsed => {
    if (!isCardScript) return;
    if (collapsed) {
      wrapper.dataset.stageEmpty = 'true';
      wrapper.inert = true;
      wrapper.style.maxHeight = '0px';
      wrapper.style.overflow = 'clip';
      wrapper.style.margin = '0';
      wrapper.style.padding = '0';
      wrapper.style.pointerEvents = 'none';
      iframe.style.height = '120px';
      iframe.style.minHeight = '0';
    } else {
      delete wrapper.dataset.stageEmpty;
      wrapper.inert = false;
      wrapper.style.maxHeight = '';
      wrapper.style.overflow = '';
      wrapper.style.margin = '';
      wrapper.style.padding = '';
      wrapper.style.pointerEvents = '';
    }
  };
  if (isCardScript) setStageCollapsed(true);

  const notice = doc.createElement('div');
  notice.className = 'rph-st-stage-app-notice';
  notice.hidden = true;

  let boundPort = null;
  const frameSize = localForms && app.viewport;
  const panelFullscreen = localForms && effectiveMode === 'compatible' && !!mounted;
  const viewportShell = frameSize || panelFullscreen ? attachMobilePanelViewportShell({
    iframe, wrapper, frameSize,
    onFullscreenChange(active) {
      if (panelFullscreen) boundPort?.postMessage({ type: 'st.stage/v1/fullscreen', active });
    }
  }) : null;
  if (!viewportShell) wrapper.append(iframe);
  wrapper.append(notice);
  container.append(wrapper);

  const bookName = String(snapshot?.stShellState?.compiled?.book?.name || '');
  const cardTitle = String(snapshot?.title || '');
  const openingWriter = createPanelOpeningWriter({ session, messageId, cardTitle,
    panelIndex: mounted?.source.panelIndex, sourceEntryId: mounted?.source.sourceEntryId });
  const currentStSnap = typeof session?.readSnapshot === 'function' ? session.readSnapshot() : (snapshot?.stShellState?.snapshot || {});
  const html = buildStStageAppDocument({
    entryKind: app.entry?.kind || entryRes.kind || 'card-script',
    entryText: entryRes.text || '',
    handshakeToken,
    appId: String(app.appId),
    mode: effectiveMode,
    snapshot: currentStSnap, atDisplayOnly, panelFullscreen,
    bookName,
    cardTitle,
    themeMode,
    libraries
  });

  let retired = false;
  let stageDispose = null;
  let activeRpcCount = 0;
  let windowSecond = Math.floor(Date.now() / 1000);
  let callsThisSecond = 0;
  const seenIds = new Set();
  let lastBinding = { ...binding };
  let worldbookReadSeq = 0;
  const worldbookReadPins = new Map();
  let lastPublishedRevision = currentStSnap.revision;
  let lastKnownMessagesLen = Array.isArray(currentStSnap?.messages) ? currentStSnap.messages.length : 0;

  const checkAlive = () => {
    if (retired || !wrapper.isConnected) {
      throw stageError('ST_STAGE_APP_STALE', '隔离舞台已关闭或已切换存档');
    }
    const curScope = session?.scope;
    if (curScope && ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'].some(k => curScope[k] && curScope[k] !== binding.scope[k])) {
      throw stageError('PLAY_SCOPE_INVALID', '存档或分支已切换，隔离舞台已失效');
    }
  };

  const showDiagnostic = (code, resource) => {
    const event = report('script', { code }, resource);
    if (event.severity === 'info') return;
    if (isCardScript && wrapper.dataset.stageEmpty === 'true') return;
    notice.hidden = false;
    notice.dataset.stageCode = event.code;
    notice.textContent = event.summary;
    appendReading(wrapper, false);
  };
  const onFrameDiagnostic = event => {
    if (event.target !== iframe || retired || !wrapper.isConnected || !stageCodes.has(event.detail?.code)) return;
    showDiagnostic(event.detail.code, event.detail.resource);
  };
  const handlePortRpc = async msg => {
    if (retired || !boundPort) return;
    if (msg.type === 'st.stage/v1/author-notice') {
      try { checkAlive(); } catch { return; }
      if (mounted && session?.ownsPanel && !session.ownsPanel(messageId, mounted.panel, mounted.source.panelIndex, 'stage-frame')) return;
      publishAuthorNotice(iframe, msg.notice);
      return;
    }
    if (msg.type === 'st.stage/v1/resize' && Number.isFinite(msg.height)) {
      const h = Math.max(0, Math.min(24000, Math.round(msg.height)));
      if (isCardScript) {
        if (msg.hasVisibleUi === false || msg.empty === true || h === 0) {
          setStageCollapsed(true);
        } else {
          setStageCollapsed(false);
          iframe.style.height = `${Math.max(80, h)}px`;
        }
      } else if (h > 0 && !frameSize) {
        if (viewportShell) viewportShell.update({ height: h });
        else iframe.style.height = `${Math.max(80, h)}px`;
      }
      return;
    }
    if (msg.type === 'st.stage/v1/ready') {
      wrapper.dataset.stStageReady = 'true';
      report('script');
      return;
    }
    if (msg.type === 'st.stage/v1/toast' && typeof onToast === 'function' && msg.message) {
      onToast(String(msg.message), msg.level || 'info');
      return;
    }
    if (msg.type === 'st.stage/v1/error') {
      showDiagnostic(msg.code, msg.resource);
      return;
    }
    if (!msg.id || typeof msg.method !== 'string') return;
    const replyId = String(msg.id);
    if (seenIds.has(replyId)) return;
    seenIds.add(replyId);
    if (seenIds.size > 512) {
      const first = seenIds.values().next().value;
      if (first !== undefined) seenIds.delete(first);
    }

    // Rate + size + concurrency guard
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec !== windowSecond) { windowSecond = nowSec; callsThisSecond = 0; }
    if (++callsThisSecond > MAX_RPC_PER_SECOND || activeRpcCount >= MAX_CONCURRENT_RPC) {
      report('interaction', { code: 'ST_STAGE_RATE_LIMIT' });
      boundPort.postMessage({ id: replyId, error: { code: 'ST_STAGE_RATE_LIMIT', message: '卡片面板刷新太密集，请稍候再试' } });
      return;
    }
    const rawBytes = new TextEncoder().encode(JSON.stringify(msg)).byteLength;
    if (rawBytes > MAX_RPC_BYTES) {
      report('interaction', { code: 'ST_STAGE_PAYLOAD_LIMIT' });
      boundPort.postMessage({ id: replyId, error: { code: 'ST_STAGE_PAYLOAD_LIMIT', message: '卡片面板单次提交的数据过大，未能保存' } });
      return;
    }

    activeRpcCount++;
    try {
      checkAlive();
      const args = Array.isArray(msg.args) ? msg.args : [];
      let result;

      if (msg.method === 'panelFullscreen') {
        const [active] = args;
        if (!panelFullscreen || typeof active !== 'boolean' || args.length !== 1 || !iframe.isConnected ||
            !session?.ownsPanel?.(messageId, mounted.panel, mounted.source.panelIndex, 'stage-frame'))
          throw stageError('ST_AUTHOR_PANEL_SCOPE', '当前面板已变化');
        if (active && (doc.visibilityState !== 'visible' || doc.activeElement !== iframe || !iframe.getClientRects().length ||
            !win.navigator.userActivation?.isActive || doc.querySelector('.rph-author-panel-shell[data-fullscreen="true"]')))
          throw stageError('ST_AUTHOR_PANEL_SCOPE', '请在当前面板中操作');
        viewportShell.setFullscreen(active);
      } else if (msg.method === 'replaceVariables') {
        if (typeof session?.writeCardVariables !== 'function') {
          throw stageError('ST_AUTHOR_PANEL_API', '当前会话未提供变量写入入口');
        }
        const [variables, options = { type: 'message' }] = args;
        if (options?.type === 'global' || options?.type === 'globals' || Object.hasOwn(options || {}, 'global')) {
          throw stageError('ST_COMMAND_SCOPE', '不开放跨卡 global 变量');
        }
        if (atDisplayOnly) {
          if (!mounted || !session.ownsPanel?.(messageId, mounted.panel, mounted.source.panelIndex, 'variable-write'))
            throw stageError('AT_PANEL_SOURCE', 'AT 变量写入需要当前助手楼唯一绑定的面板');
          if (msg.revision !== session.readPublicSnapshot().revision)
            throw stageError('PLAY_ACTION_STALE', '面板读取变量后会话已变化，请刷新后重试');
          if (!options || !['chat', 'message'].includes(options.type)) throw stageError('ST_COMMAND_SCOPE', 'AT 原卡面板只可写当前聊天或消息变量');
          result = await session.writeCardVariables(variables, options, 'replace', mounted.source);
          // A boot script can finish a write before the frame carrier finishes
          // mounting and subscribes. Publish that revision before resolving it.
          if (!retired && lastPublishedRevision === msg.revision) {
            const next = session.readSnapshot();
            lastPublishedRevision = next.revision;
            lastBinding = { ...lastBinding, expectedRevision: String(next.revision) };
            boundPort.postMessage({ type: 'st.stage/v1/state', snapshot: next });
          }
        } else {
          if (!options || options.type == null || options.type === 'message') {
            const currentRevision = session.readPublicSnapshot?.()?.revision;
            if (msg.revision == null || currentRevision == null || msg.revision !== currentRevision) {
              throw stageError('PLAY_ACTION_STALE', '面板读取变量后会话已变化，请刷新后重试');
            }
          }
          result = await session.writeCardVariables(variables, options, 'replace');
        }
      } else if (msg.method === 'setChatMessages') {
        if (atDisplayOnly) throw stageError('ST_AUTHOR_PANEL_API', 'AT 原卡面板不支持改写聊天消息');
        if (session?.reviewGeneratedOpening && (!mounted || !session.ownsPanel(messageId, mounted.panel, mounted.source.panelIndex, 'stage-frame')))
          throw stageError('ST_AUTHOR_PANEL_SCOPE', '当前面板已变化');
        result = await openingWriter.write(args);
      } else if (msg.method === 'fillDraft') {
        const text = String(args[0] ?? '').trim();
        if (text) onDraft(text);
        result = true;
      } else if (msg.method === 'autoSend') {
        if (autoSendAllowed !== true || typeof onAutoSend !== 'function') {
          throw stageError('CUSTOM_UI_CAPABILITY_DENIED', '自动发消息未获授权');
        }
        const text = String(args[0] ?? '').trim();
        if (!text) throw stageError('ST_AUTHOR_PANEL_API', '发送正文不能为空');
        result = await onAutoSend(text);
      } else if (atDisplayOnly && msg.method === 'st.command') {
        throw stageError('ST_COMMAND_UNSUPPORTED', 'AT 原卡面板不支持执行 ST 命令');
      } else if (msg.method === 'triggerSlash') {
        const cmd = String(args[0] ?? '').trim();
        if (!cmd) {
          result = '';
        } else if (!cmd.startsWith('/')) {
          onDraft(cmd);
          throw stageError('ST_COMMAND_UNSUPPORTED', '非斜杠纯文本不会自动发送，已放入草稿供确认');
        } else {
          if (atDisplayOnly) throw stageError('ST_COMMAND_UNSUPPORTED', 'AT 原卡面板不支持执行 ST 命令');
          if (autoSendAllowed !== true && /^\/(?:send|sendas|trigger)\b/i.test(cmd)) {
            throw stageError('CUSTOM_UI_CAPABILITY_DENIED', '卡片按钮尝试自动代发消息，需先在「设置 → 卡片互动与安全」中开启允许代发消息');
          }
          if (typeof session?.command !== 'function') {
            throw stageError('ST_COMMAND_UNSUPPORTED', '当前会话未开放斜杠命令执行');
          }
          const receipt = await dispatchStCommand(session, cmd);
          result = receipt?.pipe ?? '';
        }
      } else if (msg.method === 'st.worldbook.read') {
        if (typeof stStage.readWorldbook !== 'function') {
          throw stageError('ST_WORLDBOOK_SCOPE', '当前模式暂不支持读取本档世界书');
        }
        const name = String(args[0] || bookName);
        if (!name || (bookName && name !== bookName)) {
          throw stageError('ST_WORLDBOOK_SCOPE', '仅允许访问当前存档绑定的主世界书');
        }
        const forUpdate = args[1]?.forUpdate === true;
        const request = lastBinding;
        const readRes = await stStage.readWorldbook({ ...request, name });
        if (atDisplayOnly) {
          const entries = checkedAtBookEntries(readRes, name, request.expectedRevision, lastBinding.expectedRevision);
          result = forUpdate ? { entries, readToken: '' } : entries;
        } else {
          const readRevision = typeof readRes?.revision === 'string' && readRes.revision
            ? readRes.revision
            : request.expectedRevision;
          if (typeof readRes?.revision === 'string' && readRes.revision) {
            lastBinding = { ...lastBinding, expectedRevision: readRes.revision };
          }
          const entries = Array.isArray(readRes?.entries) ? readRes.entries : [];
          if (forUpdate) {
            const readToken = `wbpin-${++worldbookReadSeq}`;
            worldbookReadPins.set(readToken, {
              bindingId: request.bindingId,
              scope: structuredClone(request.scope),
              cardRevision: request.cardRevision,
              expectedRevision: readRevision,
              name,
              entries: structuredClone(entries)
            });
            if (worldbookReadPins.size > MAX_WORLDBOOK_READ_PINS) {
              const oldest = worldbookReadPins.keys().next().value;
              if (oldest !== undefined) worldbookReadPins.delete(oldest);
            }
            result = { entries, readToken };
          } else {
            result = entries;
          }
        }
      } else if (msg.method === 'st.worldbook.write') {
        if (snapshot.stShellState?.displayOnly || typeof stStage.writeWorldbook !== 'function') {
          throw stageError('ST_WORLDBOOK_SCOPE', '当前模式暂不支持修改本档世界书');
        }
        const [rawName, command, payload, readToken] = args;
        const name = String(rawName || bookName);
        if (!name || (bookName && name !== bookName)) {
          throw stageError('ST_WORLDBOOK_SCOPE', '仅允许修改当前存档绑定的主世界书副本');
        }
        if (!WORLD_BOOK_COMMANDS.has(command)) {
          throw stageError('ST_WORLDBOOK_INPUT', `不支持的世界书写入命令：${command}`);
        }
        if (command === 'patchWorldbookEnabled') {
          const pinned = typeof readToken === 'string' ? worldbookReadPins.get(readToken) : undefined;
          if (typeof readToken === 'string') worldbookReadPins.delete(readToken);
          if (!pinned || pinned.name !== name || pinned.bindingId !== lastBinding.bindingId ||
              pinned.cardRevision !== lastBinding.cardRevision || !sameScope(pinned.scope, lastBinding.scope)) {
            throw stageError('ST_WORLDBOOK_SCOPE', '世界书读取依据已失效或所属存档已变化，请重新读取');
          }
          if (!Array.isArray(payload)) {
            throw stageError('ST_WORLDBOOK_INPUT', '世界书开关差量格式无效');
          }
          const seenIndices = new Set();
          const seenUids = new Set();
          for (const item of payload) {
            if (!isValidEnabledPatchEntry(item) || item.index >= pinned.entries.length || seenIndices.has(item.index)) {
              throw stageError('ST_WORLDBOOK_INPUT', '世界书开关差量位置或字段无效');
            }
            const sourceEntry = pinned.entries[item.index];
            if (!isPlainObject(sourceEntry) || sourceEntry.uid !== item.uid) {
              throw stageError('ST_WORLDBOOK_INPUT', '世界书开关差量标识与当前读取不一致');
            }
            const tag = uidIdentity(item.uid);
            if (seenUids.has(tag)) throw stageError('ST_WORLDBOOK_INPUT', '世界书开关差量存在重复标识');
            seenIndices.add(item.index);
            seenUids.add(tag);
          }
          const writeRes = await stStage.writeWorldbook({
            bindingId: pinned.bindingId,
            scope: pinned.scope,
            cardRevision: pinned.cardRevision,
            expectedRevision: pinned.expectedRevision,
            name,
            command: 'patchWorldbookEnabled',
            entries: payload
          });
          if (!writeRes || (writeRes.status !== 'applied' && writeRes.status !== 'unchanged') ||
              typeof writeRes.revision !== 'string' || !writeRes.revision || !Array.isArray(writeRes.changes)) {
            throw stageError('ST_WORLDBOOK_INPUT', '未取得有效的世界书开关差量回执');
          }
          if (writeRes.status === 'unchanged') {
            if (writeRes.changes.length !== 0) {
              throw stageError('ST_WORLDBOOK_INPUT', '无改动回执不得包含变化项');
            }
            result = {
              status: 'unchanged',
              revision: writeRes.revision,
              changes: [],
              entries: structuredClone(pinned.entries)
            };
          } else {
            if (writeRes.changes.length !== payload.length) {
              throw stageError('ST_WORLDBOOK_INPUT', '世界书开关差量回执条数不符');
            }
            for (let i = 0; i < writeRes.changes.length; i++) {
              const actual = writeRes.changes[i], expected = payload[i];
              if (!isValidEnabledPatchEntry(actual) || actual.index !== expected.index ||
                  actual.uid !== expected.uid || actual.enabled !== expected.enabled) {
                throw stageError('ST_WORLDBOOK_INPUT', '世界书开关差量回执与提交内容不符');
              }
            }
            lastBinding = { ...lastBinding, expectedRevision: writeRes.revision };
            if (typeof onWorldbookUpdated === 'function') {
              await Promise.resolve(onWorldbookUpdated(writeRes)).catch(() => {});
            }
            result = {
              status: 'applied',
              revision: writeRes.revision,
              changes: structuredClone(writeRes.changes),
              entries: applyConfirmedEnabledChanges(pinned.entries, writeRes.changes)
            };
          }
        } else {
          const writeInput = {
            ...lastBinding,
            name,
            command,
            ...(command === 'deleteWorldbookEntries'
              ? { uids: Array.isArray(payload) ? payload : [] }
              : { entries: Array.isArray(payload) ? payload : [] })
          };
          const writeRes = await stStage.writeWorldbook(writeInput);
          if (typeof writeRes?.revision === 'string' && writeRes.revision) {
            lastBinding = { ...lastBinding, expectedRevision: writeRes.revision };
          }
          if (typeof onWorldbookUpdated === 'function') {
            await Promise.resolve(onWorldbookUpdated(writeRes)).catch(() => {});
          }
          result = writeRes;
        }
      } else if (msg.method === 'panelGenerate') {
        if (typeof onPanelGenerate !== 'function') {
          throw stageError('ST_PANEL_GENERATE_DENIED', '当前界面未开放卡内受控生成桥接');
        }
        const genRes = await onPanelGenerate({
          messageId: mounted?.source.messageId ?? 'opening',
          panelIndex: mounted?.source.panelIndex ?? 0,
          sourceEntryId: mounted ? mounted.source.sourceEntryId : app.source || null,
          rawInput: args[0]
        });
        result = openingWriter.received(genRes);
      } else {
        throw stageError('ST_STAGE_METHOD_UNSUPPORTED', `不支持的隔离舞台方法：${msg.method}`);
      }

      checkAlive();
      report('interaction');
      boundPort?.postMessage({
        id: replyId,
        result,
        revision: session?.readSnapshot?.()?.revision ?? lastBinding.expectedRevision
      });
    } catch (err) {
      if (!retired && boundPort) {
        report('interaction', err);
        boundPort.postMessage({
          id: replyId,
          error: { code: err?.code || 'ST_STAGE_RPC_ERROR', message: String(err?.message || '舞台调用失败') }
        });
      }
    } finally {
      activeRpcCount = Math.max(0, activeRpcCount - 1);
    }
  };

  const onWindowHello = event => {
    if (retired || boundPort) return;
    if (event.source !== iframe.contentWindow || event.origin !== 'null') return;
    const data = event.data;
    if (!data || data.type !== 'st.stage/v1/hello' || data.token !== handshakeToken || data.appId !== String(app.appId) || !event.ports?.[0]) return;
    win.removeEventListener('message', onWindowHello);
    boundPort = event.ports[0];
    boundPort.onmessage = ({ data: msg }) => { void handlePortRpc(msg); };
    boundPort.start();
  };
  win.addEventListener('message', onWindowHello);

  // 4. Mount via independent HTTP sandboxed frame carrier (RPH02StageFrames.mount)
  try {
    if (typeof win?.RPH02StageFrames?.mount !== 'function') throw stageError('ST_STAGE_FRAME_UNAVAILABLE', '隔离载体不可用');
    iframe.addEventListener('st.stage/diagnostic', onFrameDiagnostic);
    stageDispose = await win.RPH02StageFrames.mount(iframe, lease, html,
      applicationTextMount(iframe, lease, mounted?.source, onPanelGenerate));
    report('document');
  } catch (error) {
    retired = true;
    iframe.removeEventListener('st.stage/diagnostic', onFrameDiagnostic);
    boundPort?.close();
    win.removeEventListener('message', onWindowHello);
    viewportShell?.release();
    wrapper.remove();
    return failure('document', error);
  }

  // 5. Subscribe to session state updates & broadcast committed events
  const unsubscribe = typeof session?.subscribeState === 'function'
    ? session.subscribeState((_, received) => {
        if (retired || !boundPort) return;
        const nextSt = session.readSnapshot();
        lastPublishedRevision = nextSt.revision;
        if (nextSt?.revision !== undefined && nextSt.revision !== null) {
          lastBinding = { ...lastBinding, expectedRevision: String(nextSt.revision) };
        }
        boundPort.postMessage({ type: 'st.stage/v1/state', snapshot: nextSt });
        boundPort.postMessage({ type: 'st.stage/v1/event', event: 'mag_variable_update_ended', args: [{ stat_data: nextSt?.state || {} }], revision: nextSt?.revision });
        const nextLen = Array.isArray(nextSt?.messages) ? nextSt.messages.length : 0;
        for (const [event, ...args] of panelMessageEvents(lastKnownMessagesLen, nextSt.messages ?? [], received))
          boundPort.postMessage({ type: 'st.stage/v1/event', event, args, revision: nextSt.revision });
        lastKnownMessagesLen = nextLen;
      })
    : () => {};

  return Object.freeze({
    appId: String(app.appId),
    entryKind: String(app.entry?.kind || entryRes.kind || ''),
    mode: effectiveMode,
    element: wrapper,
    iframe,
    updateBinding(nextSnapshot) {
      const nextB = buildStageBinding(nextSnapshot);
      if (retired || !nextB || nextB.bindingId !== binding.bindingId || nextB.cardRevision !== binding.cardRevision ||
          Object.keys(binding.scope).some(key => binding.scope[key] !== nextB.scope[key])) return;
      snapshot = nextSnapshot;
      lastBinding = nextB;
    },
    unmount() {
      if (retired) return;
      retired = true;
      openingWriter.close();
      iframe.removeEventListener('st.stage/diagnostic', onFrameDiagnostic);
      win.removeEventListener('message', onWindowHello);
      unsubscribe();
      if (boundPort) {
        try { boundPort.onmessage = null; boundPort.close(); } catch { /* ignore */ }
        boundPort = null;
      }
      if (typeof stageDispose === 'function') {
        const d = stageDispose;
        stageDispose = null;
        try { d(); } catch { /* ignore */ }
      }
      viewportShell?.release();
      wrapper.remove();
    }
  });
}

const phaseLabels = { entry: '读取入口', frame: '申请隔离载体', document: '交付文档', script: '脚本运行', interaction: '交互反馈' };
const resourceLabels = new Map([['font', '字体'], ['img', '图片'], ['media', '音视频'], ['style', '样式'], ['script', '脚本']]);
const stageHints = new Map([
  ['ST_STAGE_MODULE_DENIED', '这个面板引用了未获准的脚本，部分操作暂时不可用。'],
  ['ST_STAGE_MODULE_UNAVAILABLE', '没能加载面板需要的脚本。可以先读正文，稍后再试。'],
  ['ST_STAGE_MODULE_LIMIT', '面板需要加载的脚本超出限制，部分操作暂时不可用。'],
  ['QuotaExceededError', '此面板的存储空间已满，刚才的改动可能没有保存。'],
  ['ST_STAGE_STORAGE_FAILED', '面板本地数据读写失败，请重新打开存档核对最新内容。'],
  ['ST_STAGE_FRAME_LIMIT', '同时打开的面板太多，请关闭其他面板后再试。'],
  ['ST_STAGE_CROSS_ORIGIN_BLOCKED', '已阻止面板读取其他窗口。'],
  ['ST_STAGE_APP_STALE', '存档已更新，请重新打开面板。'],
  ['ST_STAGE_RATE_LIMIT', '面板操作太频繁，请稍后再试。'],
  ['ST_PANEL_DYNAMIC_CODE', '当前处于「严格沙盒模式」，已暂停此卡的动态面板脚本。正文可正常阅读；若信任此卡，可在设置中切回「默认全兼容」。'],
  ['ST_AUTHOR_PANEL_NETWORK_DENIED', '此面板引用了外部网站资源，暂未加载。正文仍可继续阅读，也可去「设置 → 卡片互动与安全」确认是否放行。'],
  ['TURN_BUSY', '正在生成回复，请等本轮结束后再试。']
]);
const stageCodes = new Set([
  ...stageHints.keys(),
  'ST_STAGE_APP_UNKNOWN', 'ST_STAGE_APP_DISABLED', 'ST_STAGE_APP_STALE', 'ST_STAGE_FRAME_LIMIT',
  'ST_STAGE_RATE_LIMIT', 'ST_STAGE_PAYLOAD_LIMIT', 'ST_PANEL_GENERATE_STALE', 'ST_WORLDBOOK_SOURCE_CHANGED',
  'ST_SAVE_STALE', 'PLAY_ACTION_STALE', 'ST_STAGE_FRAME_UNAVAILABLE', 'ST_STAGE_CROSS_ORIGIN_BLOCKED', 'ST_STAGE_SCRIPT', 'ST_PANEL_DYNAMIC_CODE',
  'ST_AUTHOR_PANEL_NETWORK_DENIED', 'ST_AUTHOR_PANEL_SCOPE', 'PLAY_ARCHIVE_RETIRED', 'PLAY_SCOPE_INVALID',
  'CUSTOM_UI_CAPABILITY_DENIED', 'HOST_02_INPUT', 'TURN_BUSY', 'ST_PANEL_GENERATE_DENIED', 'ST_PANEL_GENERATE_TIMEOUT',
  'ST_WORLDBOOK_INPUT', 'ST_WORLDBOOK_LIMIT', 'ST_WORLDBOOK_SCOPE', 'ST_STAGE_METHOD_UNSUPPORTED'
]);

export function stageDiagnostic(phase, messageId, error, resource) {
  const code = !error ? 'ST_STAGE_OK' : stageCodes.has(error.code) ? error.code : 'ST_STAGE_FAILED';
  const kind = resourceLabels.get(resource);
  const label = phaseLabels[phase] || '面板';
  return { phase, messageId, code, severity: !error || code === 'ST_STAGE_CROSS_ORIGIN_BLOCKED' ? 'info' : 'error',
    summary: !error ? label + '完成' : kind ? kind + '未加载，可以继续阅读正文。'
      : stageHints.get(code) || label + '未能完成，可以先读正文，稍后再试。' };
}

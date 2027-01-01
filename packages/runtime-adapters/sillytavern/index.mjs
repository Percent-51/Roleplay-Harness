import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { NativeApi } from './native-api.mjs';
import { ManagedService } from './managed-service.mjs';
import { collectStSavedWork } from './saved-work-collection.mjs';
export { recoverSillyTavernDataLock } from './managed-service.mjs';

function fail(code, message, retryable = false) {
  return Object.assign(new Error(message), { code, retryable });
}

function filename(value, kind) {
  if (typeof value !== 'string' || !value || /[\\/\x00-\x1f<>:"|?*]/.test(value) || value === '.' || value === '..') {
    throw fail('ST_INVALID_ID', `Invalid ST ${kind}`);
  }
  return value;
}

async function jsonBody(request) {
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk); size += bytes.length;
    // A UTF-16 unit takes at most three UTF-8 bytes; retain the original character limit.
    if (size > 3 * 16384) throw fail('ST_BRIDGE_BODY_LIMIT', 'ST bridge body exceeds limit');
    chunks.push(bytes);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.length > 16384) throw fail('ST_BRIDGE_BODY_LIMIT', 'ST bridge body exceeds limit');
  return JSON.parse(text);
}

export function createSillyTavernAdapter(options) {
  const { dataRoot, controlRoot, distributionRoot, nativePort = 4392, port = 4391,
    bridgeTimeoutMs = 90000, fetchImpl, groupResume = null, preparationExitEnabled = false, desktopParentOrigin,
    serviceFactory = value => new ManagedService(value) } = options;
  if (!dataRoot || !controlRoot || !distributionRoot) throw new Error('ST distributionRoot, dataRoot and controlRoot are required');
  if (groupResume && (typeof groupResume.createCatalog !== 'function' || typeof groupResume.createProxyGuard !== 'function')) {
    throw fail('ST_PLAY_BINDING_REQUIRED', 'ST private group resume requires the native catalog and proxy guard');
  }
  const root = path.resolve(dataRoot);
  let active = null;
  let opening = false;
  let managerToken = randomUUID();
  let api;
  const commands = new Map();
  const groupDocuments = new Map();
  const isGroupWork = workId => Boolean(groupResume && typeof workId === 'string' && workId.startsWith('st-group:'));
  const inspectNativeProxy = groupResume?.createProxyGuard({ findGroupLease: id => groupDocuments.get(id),
    isCurrent: lease => active?.groupLease === lease && !active.revoking });

  function prepareDocument(view) {
    if (view.command && !view.command.settled) view.command.reject(fail('ST_DOCUMENT_REPLACED', 'ST native document was replaced', true));
    view.command = command(view.intent === 'manager' ? 'manager' : 'open', view.workId, view.sessionId);
    if (preparationExitEnabled && view.intent !== 'manager') {
      view.preparationState = 'unclaimed';
      view.command.public.preparationExit = true;
    }
    view.status = 'mounting';
    view.loadPending = true;
    view.revoking = true;
    if (view.group) view.groupMount = {};
  }

  function onViewRequest(request, response, url) {
    const token = url.searchParams.get('managed') || url.searchParams.get('manager');
    if (token === managerToken && !active) active = { workId: null, sessionId: null, intent: 'manager', token: managerToken };
    if (!active || token !== active.token || active.closing || active.attaching || active.reattaching) { response.writeHead(409).end('ST_VIEW_UNAVAILABLE'); return false; }
    if (active.group && url.searchParams.get('unifiedExecution') !== '1') { response.writeHead(409).end('ST_GROUP_EXECUTION_REQUIRED'); return false; }
    // Runs before any asynchronous HTML/native request handling: old ready can no longer confirm a new document.
    prepareDocument(active);
    return true;
  }

  async function onBridge(request, response, url) {
    const token = request.headers['x-managed-token'];
    if (request.headers.origin && request.headers.origin !== service.baseUrl) { response.writeHead(403).end(); return; }
    if (url.pathname === '/__managed/attach' && request.method === 'POST') {
      const body = await jsonBody(request);
      if (typeof body.documentId !== 'string' || !/^[\da-f-]{36}$/i.test(body.documentId)) { response.writeHead(400).end(); return; }
      if (token === managerToken) {
        if (active && active.intent !== 'manager') { response.writeHead(409).end(); return; }
        active ??= { workId: null, sessionId: null, intent: 'manager', token: managerToken, status: 'mounting' };
      }
      if (!active || token !== active.token || active.closing) { response.writeHead(403).end(); return; }
      if (active.reattaching) { response.writeHead(409).end(); return; }
      if (active.attaching) { response.writeHead(409).end(); return; }
      if (active.group && (!active.loadPending || !active.groupMount || groupDocuments.has(body.documentId))) { response.writeHead(409).end(); return; }
      active.attaching = true;
      active.revoking = true;
      try {
      if (!active.loadPending) prepareDocument(active);
      const previousDocumentId = active.documentId;
      if (previousDocumentId) await service.drainDocument?.(previousDocumentId);
      let snapshot, groupSnapshot;
      if (active.group) groupSnapshot = await readGroupLease(active.workId, active.sessionId);
      else if (active.sessionId !== null) snapshot = await readSession(active.workId, active.sessionId);
      active.documentId = body.documentId;
      active.documentRetired = false;
      active.allowSave = !snapshot && !groupSnapshot;
      active.requireValidatedRead = !!snapshot || !!groupSnapshot;
      active.status = 'mounting';
      if (snapshot) active.command.public.snapshot = snapshot;
      if (groupSnapshot) {
        groupDocuments.delete(previousDocumentId);
        active.groupLease = groupSnapshot;
        groupDocuments.set(body.documentId, groupSnapshot);
        const { groupId, sessionId, records } = groupSnapshot;
        active.command.public.group = { groupId, sessionId, records };
      }
      active.loadPending = false;
      active.revoking = false;
      } catch (error) {
        active.command?.reject(error);
        throw error;
      } finally { if (active) active.attaching = false; }
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end('{"ok":true}'); return;
    }
    if (!active || token !== active.token) { response.writeHead(403).end(); return; }
    const retiringPreparation = preparationExitEnabled && active.preparationState === 'unclaimed' &&
      url.pathname === '/__managed/retire-document' && request.method === 'POST';
    if (active.revoking && !retiringPreparation) { response.writeHead(409).end(); return; }
    if (active.documentId && request.headers['x-managed-document'] !== active.documentId) { response.writeHead(409).end(); return; }
    // Capability plus same-origin requests prevent works or unrelated sites from driving the bridge.
    if (request.headers.origin && request.headers.origin !== service.baseUrl) { response.writeHead(403).end(); return; }
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/__managed/claim-open' && request.method === 'POST') {
      const view = active, body = await jsonBody(request);
      if (active !== view || (view.closing && view.preparationState !== 'claimed') || view.revoking || view.documentRetired || !preparationExitEnabled ||
          view.command?.public.operation !== 'open' || view.command.public.id !== body.id ||
          !['unclaimed', 'claimed'].includes(view.preparationState)) {
        response.writeHead(409).end('{}'); return;
      }
      // Canonical bridge sends this only after original selection, Popup and
      // approved import continuations finish. No await after validation: close
      // either revokes that preparation first, or waits for its writable open.
      view.preparationState = 'claimed';
      response.end('{"ok":true}'); return;
    }
    if (url.pathname === '/__managed/retire-document' && request.method === 'POST') {
      const view = active, body = await jsonBody(request);
      if (active !== view || !preparationExitEnabled || !view.documentId || body.documentId !== view.documentId ||
          request.headers['x-managed-document'] !== view.documentId ||
          (view.closing && view.preparationState !== 'unclaimed') || view.attaching || view.reattaching) {
        response.writeHead(409).end('{}'); return;
      }
      if (view.preparationState === 'claimed' && typeof body.nativeBusy !== 'boolean') {
        response.writeHead(409).end('{}'); return;
      }
      view.documentRetired = true;
      view.retiredNativeBusy = body.nativeBusy;
      view.revoking = true;
      response.end('{"ok":true}'); return;
    }
    if (url.pathname === '/__managed/read-snapshot' && request.method === 'POST') {
      const body = await jsonBody(request);
      if (active.group || active.command?.public.id !== body.id || active.command.public.operation !== 'open' ||
          body.workId !== active.workId || body.sessionId !== active.sessionId) {
        response.writeHead(409).end('{}'); return;
      }
      active.allowSave = false;
      active.requireValidatedRead = true;
      response.end(JSON.stringify(await readSession(active.workId, active.sessionId))); return;
    }
    if (url.pathname === '/__managed/allow-save' && request.method === 'POST') {
      const body = await jsonBody(request);
      if (active.group || active.command?.public.id !== body.id || active.command.public.operation !== 'open' ||
          body.workId !== active.workId || body.sessionId !== active.sessionId) {
        response.writeHead(409).end('{}'); return;
      }
      active.allowSave = body.allow !== false;
      response.end('{"ok":true}'); return;
    }
    if (url.pathname === '/__managed/command' && request.method === 'GET') {
      response.end(JSON.stringify(active.command?.public ?? null)); return;
    }
    if (url.pathname === '/__managed/ack' && request.method === 'POST') {
      const view = active, documentId = view.documentId;
      const body = await jsonBody(request);
      if (view.group && (active !== view || view.revoking || view.documentId !== documentId)) {
        response.writeHead(409).end('{}'); return;
      }
      const command = active.command;
      if (!command || (body.id && body.id !== command.public.id)) { response.writeHead(409).end('{}'); return; }
      if (active.group && body.ok && (!body.id || !inspectNativeProxy.hasVerifiedRead(active.groupLease))) {
        response.writeHead(409).end('{"error":"managed-group-read-not-verified"}'); return;
      }
      if (!command.settled) {
        command.settled = true;
        if (!body.ok) {
          const error = fail('ST_NATIVE_LOCATE_FAILED', typeof body.error === 'string' && body.error || 'ST bridge failed', true);
          if (typeof body.errorCode === 'string') error.browserCode = body.errorCode;
          if (command.public.operation === 'close-manager') {
            error.saved = false;
            error.managementReleaseAllowed = body.saved === false && body.safeToRelease === true;
          }
          command.reject(error);
        }
        else if (body.value?.workId !== command.public.workId || body.value?.sessionId !== command.public.sessionId) {
          command.reject(fail('ST_BRIDGE_IDENTITY', 'ST bridge returned a different native identity'));
        } else command.resolve(body.value);
      }
      response.end('{"ok":true}'); return;
    }
    response.writeHead(404).end('{}');
  }

  async function beforeProxy(request, response, url) {
    if ((url.pathname.startsWith('/api/') || url.pathname === '/csrf-token') && (!active?.documentId || active.revoking || request.headers['x-managed-token'] !== active.token ||
        request.headers['x-managed-document'] !== active.documentId)) {
      response.writeHead(409, { 'Content-Type': 'application/json' });
      response.end('{"error":"managed-document-expired"}'); return false;
    }
    if (active?.requireValidatedRead && !active.allowSave && url.pathname === '/api/chats/save' && request.method === 'POST') {
      response.writeHead(409, { 'Content-Type': 'application/json' });
      response.end('{"error":"managed-resume-not-validated"}'); return false;
    }
    return true;
  }
  function getProxySessionToken(request, url) {
    if (!active) return undefined;
    if (request.headers['x-managed-token'] === active.token && request.headers['x-managed-document'] === active.documentId && !active.revoking) return active.token;
    if ((url.pathname === '/' || url.pathname === '/index.html') &&
      (url.searchParams.get('manager') || url.searchParams.get('managed')) === active.token && !active.closing) return active.token;
    return undefined;
  }
  const service = serviceFactory({ distributionRoot, dataRoot: root, controlRoot, nativePort, port, onBridge, beforeProxy, onViewRequest, getProxySessionToken,
    ...(desktopParentOrigin !== undefined && { desktopParentOrigin }),
    ...(groupResume && { inspectNativeProxy, getManagedGroupViewLease: () => active?.reattaching ? undefined : active?.groupMount }) });
  function requireReady() {
    if (service.state !== 'ready') throw fail('ST_NOT_RUNNING', 'SillyTavern managed service is not ready', true);
  }
  function command(operation, workId, sessionId) {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    // A mount may fail before confirmOpen is called; retain rejection for that caller without an unhandled rejection.
    promise.catch(() => {});
    const value = { public: { id: randomUUID(), operation, workId, sessionId }, promise, resolve, reject, settled: false };
    commands.set(value.public.id, value);
    return value;
  }
  async function awaitCommand(value) {
    let timer;
    try {
      return await Promise.race([value.promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(fail('ST_BRIDGE_TIMEOUT', 'ST native view did not confirm the operation', true)), bridgeTimeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }
  function checkActive({ workId, sessionId }) {
    if (!active || active.workId !== workId || active.sessionId !== sessionId) {
      throw fail('ST_ACTIVE_IDENTITY', 'ST operation does not match the mounted native view');
    }
  }
  async function works() {
    requireReady();
    const characters = await api.post('/api/characters/all', {});
    if (!Array.isArray(characters)) throw fail('ST_NATIVE_SHAPE', 'ST character list is not an array');
    return characters;
  }
  async function getWork(workId) {
    filename(workId, 'workId');
    const result = (await works()).find(item => item.avatar === workId);
    if (!result) throw fail('ST_WORK_NOT_FOUND', 'ST target work does not exist');
    return result;
  }
  function chatDirectory(workId) {
    return path.join(root, 'default-user', 'chats', filename(workId, 'workId').replace('.png', ''));
  }
  async function readSession(workId, sessionId) {
    return (await readSavedChat(workId, sessionId)).records;
  }
  async function readSavedChat(workId, sessionId) {
    const text = await readFile(path.join(chatDirectory(workId), `${filename(sessionId, 'sessionId')}.jsonl`), 'utf8');
    const records = text.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
    const header = records[0];
    // ST migrates older native headers by assigning integrity on first load.
    if (!header || typeof header !== 'object' || Array.isArray(header) ||
        !['chat_metadata', 'user_name', 'character_name'].some(key => Object.hasOwn(header, key))) {
      throw fail('ST_SESSION_INVALID', 'ST session is missing a valid native header');
    }
    return { runtimeId: 'sillytavern', workId, sessionId, jsonl: text, records };
  }
  async function readGroupSession(workId, sessionId) {
    requireReady();
    return groupResume.createCatalog({ api, dataRoot: root }).readGroupSession({ workId, sessionId });
  }
  async function readGroupLease(workId, sessionId) {
    const { group, snapshot } = await readGroupSession(workId, sessionId);
    if (!Array.isArray(group.members)) throw fail('ST_NATIVE_SHAPE', 'ST group membership is invalid');
    const characters = await works();
    // Mirror the fixed original getGroups/validateGroup shape. The browser may
    // consume it, but never decides which group configuration may hit disk.
    const allowedGroupEdit = { ...group, disabled_members: group.disabled_members ?? [],
      members: group.members.filter(member => characters.some(character => character.avatar === member || character.name === member)),
      chats: [...new Set(group.chats)] };
    return { ...snapshot, allowedGroupEdit };
  }
  async function checkMountedDisk(view) {
    if (view.group) await readGroupSession(view.workId, view.sessionId);
    else await readSession(view.workId, view.sessionId);
  }

  async function cancelUnclaimedPreparation(view) {
    const revoking = view.revoking;
    view.revoking = true;
    try {
      if (view.documentId) await service.drainDocument?.(view.documentId);
      if (view.sessionId !== null) await checkMountedDisk(view);
      if (active !== view) throw fail('ST_DOCUMENT_REPLACED', 'ST preparation changed during cancellation', true);
      if (!view.command.settled) {
        view.command.settled = true;
        view.command.reject(fail('ST_PREPARATION_CANCELLED', 'ST native preparation was explicitly closed before locating the work', true));
      }
      if (view.documentId) groupDocuments.delete(view.documentId);
      active = null;
      commands.clear();
      return { status: 'closed' };
    } catch (error) {
      if (active === view) view.revoking = view.documentRetired === true || revoking;
      throw error;
    }
  }

  const adapter = {
    runtimeId: 'sillytavern',
    async start() {
      await service.start();
      api = new NativeApi(service.nativeUrl, fetchImpl);
      try { await api.init(); }
      catch (error) { await service.stop(); throw error; }
      return adapter.getStatus();
    },
    async stop() {
      for (const item of commands.values()) if (!item.settled) item.reject(fail('ST_STOPPED', 'ST managed service stopped', true));
      active = null;
      commands.clear();
      await service.stop();
      groupDocuments.clear();
    },
    async getStatus() {
      if (service.state === 'ready') {
        try {
          const response = await (fetchImpl ?? fetch)(`${service.nativeUrl}/csrf-token`, { signal: AbortSignal.timeout(2000) });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
        } catch (error) {
          return { runtimeId: 'sillytavern', state: 'error', label: 'SillyTavern', ...(service.version && { version: service.version }),
            message: `ST native health failed: ${error.message}` };
        }
      }
      return { runtimeId: 'sillytavern', state: service.state, label: 'SillyTavern', ...(service.version && { version: service.version }),
        ...(service.state === 'ready' && { nativeHomeUrl: `${service.baseUrl}/?manager=${managerToken}#manager=${managerToken}`, licenseUrl: `${service.baseUrl}/__managed/license` }),
        ...(service.failure && { message: service.failure.message }) };
    },
    async listWorks() {
      return (await works()).map(item => ({ workId: item.avatar, title: item.name, canEdit: true,
        coverUrl: `${service.baseUrl}/thumbnail?type=avatar&file=${encodeURIComponent(item.avatar)}` }));
    },
    async listSessions({ workId }) {
      await getWork(workId);
      let entries;
      try { entries = await readdir(chatDirectory(workId), { withFileTypes: true }); }
      catch (error) { if (error.code === 'ENOENT') return []; throw error; }
      return Promise.all(entries.filter(item => item.isFile() && item.name.endsWith('.jsonl')).map(async item => {
        const sessionId = item.name.slice(0, -6);
        const info = await stat(path.join(chatDirectory(workId), item.name));
        return { workId, sessionId, title: sessionId, updatedAt: info.mtime.toISOString() };
      }));
    },
    async readSavedChat({ workId, sessionId }) {
      if (active || opening) throw fail('ST_PLAY_BUSY', 'Close the original ST document before collecting its saved JSONL');
      await getWork(workId);
      return readSavedChat(workId, sessionId);
    },
    async readSavedWork({ workId, sessionId }) {
      if (active || opening) throw fail('ST_PLAY_BUSY', 'Close the original ST document before collecting its complete saved work');
      await getWork(workId);
      return collectStSavedWork({ dataRoot: root, workId, sessionId, readSavedChat,
        fixedExecutionSource: options.fixedExecutionSource, helperMessageOwner: options.helperMessageOwner, memory: options.memory });
    },
    async open({ workId, intent, sessionId }) {
      if (!['new', 'resume', 'edit'].includes(intent)) throw fail('ST_INVALID_INTENT', 'Invalid ST open intent');
      if (intent === 'resume' && !sessionId) throw fail('ST_SESSION_REQUIRED', 'ST resume requires sessionId');
      if (intent !== 'resume' && sessionId != null) throw fail('ST_UNEXPECTED_SESSION', 'ST new/edit must not include sessionId');
      const group = isGroupWork(workId);
      if (group && intent !== 'resume') throw fail('ST_GROUP_RESUME_ONLY', 'Private ST group execution can only resume an existing chat');
      const reattach = active && intent === 'resume' && active.workId === workId && active.sessionId === sessionId;
      if (opening || (active && (!reattach || active.closing || active.attaching))) {
        throw fail('ST_VIEW_BUSY', 'Close the existing ST native view before opening another');
      }
      opening = true;
      const previous = reattach ? active : null;
      const previousRevoking = previous?.revoking;
      if (previous) {
        // New-ticket reattachment has the same storage handover boundary as same-URL navigation.
        // Revoke synchronously, before getWork/readSession can yield to an old native write.
        previous.reattaching = true;
        previous.revoking = true;
      }
      try {
        if (!group) await getWork(workId);
        if (previous?.documentId) await service.drainDocument?.(previous.documentId);
        let snapshot;
        if (group) await readGroupSession(workId, sessionId);
        else if (intent === 'resume') snapshot = await readSession(workId, sessionId);
        if (intent === 'new') {
          sessionId = `managed-${randomUUID()}`;
          await api.post('/api/chats/save', { avatar_url: workId, file_name: sessionId,
            chat: [{ user_name: 'unused', character_name: 'unused', chat_metadata: { integrity: randomUUID() } }] });
          await readSession(workId, sessionId);
        }
        if (intent === 'edit') sessionId = null;
        if (reattach && !active.command.settled) {
          active.command.reject(fail('ST_VIEW_REATTACHED', 'ST native view reattached to the same saved session', true));
        }
        active = { workId, sessionId, token: randomUUID(), intent, command: command('open', workId, sessionId),
          allowSave: intent !== 'resume', requireValidatedRead: intent === 'resume', status: 'mounting', ...(group && { group }) };
        if (preparationExitEnabled) {
          active.preparationState = 'unclaimed';
          active.command.public.preparationExit = true;
        }
        if (group && previous?.documentId) groupDocuments.delete(previous.documentId);
        if (snapshot) active.command.public.snapshot = snapshot;
        return { runtimeId: 'sillytavern', workId, sessionId,
          view: { url: `${service.baseUrl}/?managed=${active.token}#managed=${active.token}` }, status: 'mounting' };
      } finally {
        if (previous && active === previous) {
          previous.reattaching = false;
          previous.revoking = previousRevoking;
        }
        opening = false;
      }
    },
    async confirmOpen(input) {
      checkActive(input);
      const mounted = active;
      if (mounted.reattaching) throw fail('ST_VIEW_REATTACHED', 'ST native view is being reattached', true);
      while (true) {
        const current = mounted.command;
        try { await awaitCommand(current); }
        catch (error) {
          if (error.code === 'ST_DOCUMENT_REPLACED' && active === mounted && mounted.command !== current) continue;
          throw error;
        }
        if (active !== mounted || mounted.reattaching) throw fail('ST_DOCUMENT_REPLACED', 'ST native view changed before confirmation', true);
        if (mounted.command !== current) continue;
        if (mounted.sessionId !== null) await checkMountedDisk(mounted);
        if (active !== mounted || mounted.reattaching) throw fail('ST_DOCUMENT_REPLACED', 'ST native view changed before confirmation', true);
        if (mounted.command !== current) continue;
        break;
      }
      mounted.status = 'ready';
      return { runtimeId: 'sillytavern', workId: mounted.workId, sessionId: mounted.sessionId,
        view: { url: `${service.baseUrl}/?managed=${mounted.token}#managed=${mounted.token}` }, status: 'ready' };
    },
    async close(input) {
      checkActive(input);
      const mounted = active;
      if (mounted.closing || mounted.reattaching || mounted.attaching) throw fail('ST_VIEW_BUSY', 'ST native view is closing or changing documents');
      mounted.closing = true;
      try {
        if (preparationExitEnabled && mounted.preparationState === 'unclaimed') {
          return await cancelUnclaimedPreparation(mounted);
        }
        if (preparationExitEnabled && mounted.command?.public.operation === 'open' && !mounted.command.settled) {
          // Do not replace an open being executed by the original bridge. Its
          // late confirmation must settle that same command before close starts.
          await awaitCommand(mounted.command);
        }
        mounted.command = command('close', mounted.workId, mounted.sessionId);
        if (mounted.group) mounted.command.public.group = { groupId: mounted.groupLease?.groupId, sessionId: mounted.sessionId };
        const result = await awaitCommand(mounted.command);
        if (!result.closed) throw fail('ST_CLOSE_UNCONFIRMED', 'ST native view did not detach');
        if (mounted.group) {
          mounted.revoking = true;
          await service.drainDocument?.(mounted.documentId);
        }
        if (mounted.sessionId !== null) await checkMountedDisk(mounted);
        if (mounted.group) groupDocuments.delete(mounted.documentId);
        active = null;
        commands.clear();
        return { status: 'closed' };
      } finally { mounted.closing = false; }
    },
    canResumeUnifiedView(input) {
      return preparationExitEnabled && active?.documentRetired === true && active.retiredNativeBusy !== true && !opening && !active.closing &&
        !active.attaching && !active.reattaching && input.intent === 'resume' &&
        active.workId === input.workId && active.sessionId === input.sessionId;
    },
    async closeManager() {
      requireReady();
      if (!active || active.intent !== 'manager' || !active.documentId) {
        const error = fail('ST_MANAGER_NOT_MOUNTED', 'ST native manager is not mounted');
        if (!opening && (!active || (active.intent === 'manager' && !active.documentId && !active.attaching && !active.reattaching && !active.closing))) {
          if (active) {
            active.closing = true; active.revoking = true;
            if (active.command && !active.command.settled) { active.command.settled = true; active.command.reject(error); }
          }
          service.revokeSession?.(managerToken);
          active = null; commands.clear(); managerToken = randomUUID();
          error.managementReleased = true;
          error.saved = false;
          error.publicMessage = 'ST 原生管理尚未挂载；已退出管理，未执行保存。';
        }
        throw error;
      }
      if (active.closing) throw fail('ST_VIEW_BUSY', 'ST native manager is already closing');
      const mounted = active;
      mounted.closing = true;
      try {
        mounted.command = command('close-manager', null, null);
        const result = await awaitCommand(mounted.command);
        if (!result.closed) throw fail('ST_CLOSE_UNCONFIRMED', 'ST native manager did not confirm saved and detached');
        mounted.revoking = true;
        await service.drainDocument?.(mounted.documentId);
        service.revokeSession?.(mounted.token);
        active = null;
        commands.clear();
        managerToken = randomUUID();
        return { status: 'closed' };
      } catch (error) {
        if ((error.code === 'ST_BRIDGE_TIMEOUT' || error.code === 'ST_NATIVE_LOCATE_FAILED' && error.managementReleaseAllowed === true) && active === mounted) {
          mounted.revoking = true;
          error.saved = false;
          try { await service.drainDocument?.(mounted.documentId); }
          catch (drainError) { error.drainError = drainError; throw error; }
          if (!mounted.command.settled) { mounted.command.settled = true; mounted.command.reject(error); }
          service.revokeSession?.(mounted.token);
          active = null; commands.clear(); managerToken = randomUUID();
          error.managementReleased = true;
          error.publicMessage = error.code === 'ST_BRIDGE_TIMEOUT' ? 'ST 原生管理退出超时；已退出管理，未确认保存，请重新打开核对。'
            : error.browserCode === 'ST_ONBOARDING_INCOMPLETE' ? 'SillyTavern 首次欢迎设置尚未完成；已退出管理，未保存，请重新打开后完成首用设置。'
              : `${error.message.slice(0, 190)}；已退出管理，未确认保存。`;
        }
        throw error;
      } finally { mounted.closing = false; }
    },
    async importCard({ bytes, fileName = 'character.json' }) {
      requireReady();
      const fileType = path.extname(filename(fileName, 'import file')).slice(1).toLowerCase();
      if (!['json', 'png'].includes(fileType)) throw fail('ST_IMPORT_FORMAT', 'Managed import supports native JSON/PNG cards');
      const form = new FormData();
      form.set('avatar', new Blob([bytes]), fileName);
      form.set('file_type', fileType);
      return api.post('/api/characters/import', form);
    },
  };
  return adapter;
}

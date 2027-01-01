import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { compileStage, readableText } from '../stage-theater/director.mjs';
import { resolveStage } from '../stage-theater/asset-pack.mjs';
import { visibleAuthorText } from '../compatibility/html-author-panels.mjs';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { wrongHistory, staleHistory } from './play-history.mjs';
import { createStageImports, maxArchiveBytes } from './stage-import.mjs';

const mediaPath = '/api/rph-0.2/stage-theater/media/';
const bad = (code = 'STAGE_INPUT') => { throw hostError(code, '请重新核对剧场楼层或播放授权'); };
const missing = () => bad('TURN_NOT_FOUND');
const matches = (row, id) => ['user', 'assistant'].includes(row.role) &&
  (id === undefined ? row.role === 'assistant' : row.messageId === id);

async function sendMedia(request, response, handle, { length, mime }, signal) {
  let start = 0, end = length - 1;
  const headers = { 'content-type': mime, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
    'cross-origin-resource-policy': 'same-origin', 'content-security-policy': "default-src 'none'; sandbox",
    'accept-ranges': 'bytes' };
  const range = request.headers.range;
  if (range !== undefined) {
    const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
    start = parts?.[1] ? Number(parts[1]) : Math.max(0, length - Number(parts?.[2]));
    if (parts?.[1] && parts[2]) end = Math.min(Number(parts[2]), length - 1);
    if (!parts || start > end || start >= length) {
      response.writeHead(416, { ...headers, 'content-range': 'bytes */' + length });
      return response.end();
    }
    headers['content-range'] = 'bytes ' + start + '-' + end + '/' + length;
  }
  response.writeHead(range ? 206 : 200, { ...headers, 'content-length': end - start + 1 });
  await pipeline(handle.createReadStream({ start, end, autoClose: false }), response, { signal });
}

export function createStageTheater({ instanceId, archive, play, ...storage }) {
  const imports = createStageImports(storage);
  const runtimes = play.historyEngines;
  const importDshCard = runtimes.includes('sillytavern');
  let view, active, generation = 0;
  const revoke = () => { active?.streams.abort(); active = undefined; generation++; };
  function observe(snapshot) {
    if (!snapshot.archiveBinding) return;
    const { bindingId } = snapshot.archiveBinding;
    if (view?.bindingId !== bindingId || view.revision !== snapshot.revision) revoke();
    // Reuse the actual display pass. Never evaluate a template or call a plugin to replay a line.
    view = { bindingId, revision: snapshot.revision, openingId: snapshot.opening?.id, branchId: snapshot.branchId,
      at: snapshot.runtimeId === 'agent-tavern' ? snapshot.messages : undefined };
  }
  function check(input) {
    const scope = archive.scope(input.bindingId);
    if (!isDeepStrictEqual(scope, input.scope) || !runtimes.includes(scope.runtimeId)) throw wrongHistory();
    if (view?.bindingId !== input.bindingId || !input.expectedRevision || input.expectedRevision !== view.revision) throw staleHistory();
    if (input.openingId !== undefined && input.openingId !== view.openingId ||
        input.branchId !== undefined && input.branchId !== view.branchId) throw wrongHistory();
    return scope;
  }
  async function locate(input) {
    const { expectedRevision, messageId, turnNumber } = input;
    const scope = check(input), lw = scope.runtimeId === 'cooperative-rp-runtime';
    if (lw && !view.openingId) {
      // Classic LW has no package opening or indexed story window.
      const result = await play.playRead({ runtimeId: scope.runtimeId, workId: scope.workId, sessionId: scope.sessionId });
      if (!isDeepStrictEqual(result.memoryScope, scope) || result.revision !== expectedRevision) throw staleHistory();
      let number = 0;
      const rows = result.messages.map(row => {
        if (row.role === 'user') number++;
        return { ...row, turnNumber: number };
      });
      return rows.findLast(row => (turnNumber === undefined || row.turnNumber === turnNumber) && matches(row, messageId)) ?? missing();
    }
    const target = { scope, expectedRevision, ...(lw && { openingId: view.openingId, branchId: view.branchId }) };
    const turn = turnNumber ?? (messageId === 'opening' ? 0 : undefined);
    let cursor = turn === undefined ? { limit: 100 } : { afterTurn: turn - 1, limit: 1 };
    for (;;) {
      const page = await play.readHistory(scope.runtimeId === 'sillytavern' ? 'stagePage' : 'historyPage', { ...target, ...cursor });
      check(input);
      const row = page.messages.findLast(message => matches(message, messageId));
      if (row) return row;
      if (turn !== undefined || !page.hasMoreBefore) missing();
      cursor = { beforeTurn: page.firstTurn, limit: 100 };
    }
  }
  function visible(row, scope) {
    if (scope.runtimeId === 'sillytavern') {
      return visibleAuthorText(row.html.replace(/<br\s*\/?>|<\/p>/gi, '$& '));
    }
    if (scope.runtimeId === 'agent-tavern') {
      const message = view.at?.find(item => item.messageId === row.messageId && item.role === row.role);
      if (!message) missing();
      const body = message.displayText ?? message.text;
      return /<[^>]+>/.test(body) ? visibleAuthorText(readableText(body)) : body;
    }
    return row.text;
  }
  async function playback(input) {
    fields(input, ['bindingId', 'scope', 'expectedRevision', 'openingId', 'branchId', 'messageId', 'turnNumber']);
    const { messageId, turnNumber } = input;
    if (messageId === undefined && turnNumber === undefined) bad();
    if (messageId !== undefined && (typeof messageId !== 'string' || !messageId)) bad();
    if (turnNumber !== undefined && (!Number.isSafeInteger(turnNumber) || turnNumber < 0)) bad();
    const scope = check(input), ticket = ++generation;
    const assets = await imports.read(scope);
    const row = await locate(input);
    check(input);
    if (ticket !== generation) bad('STAGE_STALE');
    const { text, beats } = compileStage(visible(row, scope), { pack: assets.pack });
    const frames = resolveStage(beats, assets.pack, { available: new Set(assets.files?.keys()) });
    const allowed = new Set();
    for (const frame of frames) {
      for (const key of [frame.background, frame.bgm, frame.sfx, ...frame.portraits.map(item => item.asset)])
        if (key) allowed.add(key);
    }
    const playbackId = randomUUID();
    const target = { ...input, messageId: row.messageId, turnNumber: row.turnNumber };
    revoke();
    active = { playbackId, target, assets, allowed, leases: new Map(), streams: new AbortController() };
    return { playbackId, revision: input.expectedRevision, messageId: row.messageId, turnNumber: row.turnNumber,
      text, beats, frames, credits: assets.pack?.credits ?? [] };
  }
  async function live(owner) {
    if (!owner || active !== owner) bad('STAGE_STALE');
    await locate(owner.target);
    check(owner.target);
    if (active !== owner) bad('STAGE_STALE');
  }
  async function invoke(method, input) {
    if (method === 'playback') return playback(input);
    if (method === 'importPreview' || method === 'importCommit' || method === 'close' && input?.previewId !== undefined) {
      if (!importDshCard) bad('STAGE_DENIED');
      return imports.invoke(method, input);
    }
    if (!['lease', 'close'].includes(method)) bad();
    fields(input, method === 'close' ? ['playbackId'] : ['playbackId', 'keys']);
    const owner = active;
    if (!owner || owner.playbackId !== input.playbackId) bad('STAGE_STALE');
    if (method === 'close') { revoke(); return { closed: true }; }
    const { keys } = input;
    if (!Array.isArray(keys) || !keys.length || keys.length > 64 || new Set(keys).size !== keys.length ||
        keys.some(key => !owner.allowed.has(key))) bad('STAGE_LEASE');
    await live(owner);
    const expiresAt = Date.now() + 60000;
    return { items: keys.map(key => {
      let item = owner.leases.get(key);
      if (!item || item.expiresAt <= Date.now()) {
        item = { key, url: mediaPath + randomUUID(), mime: owner.assets.files.get(key).mime, expiresAt };
        owner.leases.set(key, item);
      }
      return item;
    }) };
  }
  async function http(request, response, json) {
    if (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin')
      return json(response, 403, { ok: false, error: { code: 'STAGE_DENIED' } });
    if (request.url === '/api/rph-0.2/stage-theater/import-preview') {
      if (!importDshCard || request.headers['x-rph-instance-id'] !== instanceId) bad('STAGE_DENIED');
      const value = await imports.invoke('importPreview', null, request);
      return json(response, 200, { ok: true, value });
    }
    const owner = active;
    try {
      const item = owner && [...owner.leases.values()].find(item => item.url === request.url);
      if (request.method !== 'GET' || !item || item.expiresAt <= Date.now()) bad('STAGE_LEASE');
      check(owner.target);
      await owner.assets.withMedia(item.key, async (handle, file) => {
        await live(owner);
        if (owner !== active || item.expiresAt <= Date.now()) bad('STAGE_LEASE');
        await sendMedia(request, response, handle, file, owner.streams.signal);
      });
    } catch {
      if (!response.headersSent) json(response, 410, { ok: false, error: { code: 'STAGE_LEASE' } });
    }
  }
  return { capabilities: { version: 1, runtimes, importDshCard, maxArchiveBytes }, invoke, observe, http,
    sessionChanged(method, target) {
      const scope = active?.target.scope;
      if (scope && target.runtimeId === scope.runtimeId && target.workId === scope.workId &&
          (target.sessionId === scope.sessionId || target.activate || method === 'switchBranch')) revoke();
    },
    retire() { revoke(); view = undefined; }, dispose() { revoke(); view = undefined; imports.dispose(); } };
}

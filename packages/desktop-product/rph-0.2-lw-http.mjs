// One owner per authenticated desktop instance; no shared mount or upload registry.
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { PACKAGE_LIMITS } from '../cooperative-rp-runtime/work-package/rph-package-container.mjs';
import { fields, hostError, required } from './batch1-02-host-support.mjs';

const scopeKeys = ['workId', 'sessionId', 'branchId', 'openingId', 'packageRevision', 'cycle'];
const grants = Object.freeze({ input: true, audio: true, narrative: true, presentation: true, ack: true,
  panel: true, panelWrite: true, collections: true, images: true, rebirth: true, opening: true,
  immediateAction: true, turn: true, ledger: true, llmAssist: true });
const actionCapability = new Map(Object.entries({ saveUiState: 'panelWrite', runImmediateAction: 'immediateAction',
  rebirth: 'rebirth', switchOpening: 'opening', triggerAction: 'turn', commitTurn: 'turn', llmAssist: 'llmAssist', llmCancel: 'llmAssist' }));
const stale = () => hostError('LW_STAGE_STALE', '请重新挂载当前舞台');
const check = (condition, code = 'LW_STAGE_INPUT') => {
  if (!condition) throw hostError(code, '请求与当前作品或挂载不符');
};

export function createLwHttpBridge({ host, instanceId, inputOf, json, fetchLease }) {
  const uploads = new Map(), mounts = new Map();
  let receiving = 0, closed = false;
  async function inspect(req) {
    check(/^application\/octet-stream(?:;|$)/i.test(req.headers['content-type'] ?? ''), 'LW_PACKAGE_FORMAT');
    check(uploads.size + receiving < 4, 'LW_PACKAGE_BUSY');
    const { maxBytes } = PACKAGE_LIMITS;
    check(Number(req.headers['content-length'] ?? 0) <= maxBytes, 'PACKAGE_LIMIT');
    receiving++;
    let dir;
    try {
      dir = await mkdtempDisposable(join(tmpdir(), 'rph-lw-inspect-'));
      const file = join(dir.path, 'upload');
      // Do not give pipeline ownership of the HTTP socket: rejected uploads need a JSON error.
      async function* bytes() {
        let total = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          total += chunk.length;
          check(total <= maxBytes, 'PACKAGE_LIMIT');
          yield chunk;
        }
      }
      await pipeline(bytes(), createWriteStream(file, { flags: 'wx', mode: 0o600 }));
      const info = await host.inspectPackage(createReadStream(file));
      check(!closed, 'LW_STAGE_STALE');
      const stageId = randomUUID();
      const timer = setTimeout(() => {
        uploads.delete(stageId);
        void dir.remove().catch(error => console.error('LW_TEMP_CLEANUP', error.code));
      }, 600000).unref();
      uploads.set(stageId, { file, dir, timer, revision: info.packageRevision });
      return { stageId, inspect: info };
    } catch (error) {
      req.resume(); await dir?.remove(); throw error;
    } finally { receiving--; }
  }
  async function install(body) {
    fields(body, ['stageId', 'expectedRevision']);
    const row = uploads.get(body.stageId);
    check(row, 'LW_PACKAGE_STAGE');
    check(row.revision === body.expectedRevision, 'PACKAGE_REVISION');
    uploads.delete(body.stageId); clearTimeout(row.timer);
    try { return await host.installPackage(createReadStream(row.file), { expectedRevision: row.revision }); }
    finally { await row.dir.remove(); }
  }
  function retire(row) {
    mounts.delete(row.frame.binding.mountId);
    row.close(); row.events.length = 0;
  }
  async function mount(body) {
    fields(body, [...scopeKeys, 'device']);
    const { device, ...scope } = body;
    fields(device, [...Object.keys(grants), 'formFactor']);
    for (const key of Object.keys(grants)) check(device[key] === undefined || typeof device[key] === 'boolean');
    for (const key of scopeKeys.slice(0, -1)) required(scope[key], key);
    check(Number.isSafeInteger(scope.cycle));
    const events = [];
    const mounted = await host.stageProtocol(scope, { device, grants, anchorImages:true, emit(event) {
      if (events.length === 512) events.shift();
      events.push(event);
    } });
    if (closed) { mounted.close(); throw stale(); }
    for (const old of mounts.values()) {
      const binding = old.frame.binding;
      if (binding.sessionId === scope.sessionId && binding.workId === scope.workId) retire(old);
    }
    const { frame, initialEvent, entryUrl } = mounted;
    mounts.set(frame.binding.mountId, { ...mounted, scope, events, pending: null, queued: 0, tail: Promise.resolve() });
    return { entryUrl, frame, initialEvent };
  }
  // A port's Promise is settled only by the matching outer player's acknowledgement.
  // Returning an instruction to the browser is not evidence that playback succeeded.
  async function execute(row, packet) {
    check(row.queued < 8, 'LW_STAGE_BUSY');
    row.queued++;
    const prior = row.tail, next = Promise.withResolvers();
    row.tail = next.promise;
    await prior;
    row.queued--;
    if (!mounts.has(row.frame.binding.mountId)) { next.resolve(); throw stale(); }
    const outbound = Promise.withResolvers();
    const forward = (hostAction, signal) => {
      signal.throwIfAborted();
      const ack = Promise.withResolvers(), commandId = randomUUID();
      const timer = setTimeout(() => retire(row), 30000).unref();
      const abort = () => ack.reject(stale());
      signal.addEventListener('abort', abort, { once: true });
      row.pending = { commandId, ack, confirm: !!hostAction.confirmPanelAction };
      outbound.resolve({ commandId, hostAction });
      return ack.promise.finally(() => {
        clearTimeout(timer); signal.removeEventListener('abort', abort); row.pending = null;
      });
    };
    row.result = row.handle(packet, {
      async panelAction(name, payload, { signal, binding }) {
        const capability = actionCapability.get(name);
        check(capability && row.frame.hostCapabilities[capability] && binding.mountId === row.frame.binding.mountId, 'STAGE_DENIED');
        if (['switchOpening', 'rebirth', 'triggerAction', 'commitTurn', 'llmAssist'].includes(name)) {
          const confirmPanelAction = { name };
          if (name === 'switchOpening') confirmPanelAction.openingId = required(payload.openingId, 'openingId');
          if (name === 'triggerAction') confirmPanelAction.actionId = required(payload.actionId, 'actionId');
          await forward({ confirmPanelAction }, signal);
        }
        signal.throwIfAborted();
        check(mounts.get(binding.mountId) === row && host.stageCurrent(row.scope), 'LW_STAGE_STALE');
        const { ok, cycle, receipt, text } = await host.action({ ...row.scope, actionId: 'lw:' + name, payload, signal });
        return { ok, cycle, receipt, text };
      },
      async readImage(url, { signal }) {
        check(row.resolveMedia(packet.payload.assetId) === url, 'STAGE_DENIED');
        const response = await fetchLease(url, signal);
        const length = Number(response.headers.get('content-length'));
        if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('image/') ||
            !Number.isSafeInteger(length) || length <= 0 || length > 8 * 1024 * 1024) {
          await response.body?.cancel(); throw hostError('STAGE_DENIED', '图片租约或大小无效');
        }
        return new Uint8Array(await response.arrayBuffer());
      },
      openInput: ({ signal }) => forward({ openInput: true }, signal),
      setAudio: (setAudio, { signal }) => forward({ setAudio }, signal),
    }).then(reply => {
      if (reply.value?.remount) retire(row);
      if (packet.method === 'image.read' && reply.value?.available) {
        const { bytes, ...value } = reply.value;
        return { reply: { ...reply, value: { ...value, bytesBase64: Buffer.from(bytes).toString('base64') } } };
      }
      return { reply };
    }, error => { retire(row); throw error; }).finally(next.resolve);
    return Promise.race([row.result, outbound.promise]);
  }
  async function stage(action, body) {
    if (action === 'mount') return mount(body);
    const row = mounts.get(body.mountId);
    if (!row) throw stale();
    if (action === 'unmount') {
      fields(body, ['mountId']); retire(row); return { hostAction: { stopAudio: true } };
    }
    if (action === 'resolve-media') {
      fields(body, ['mountId', 'assetId']);
      const url = row.resolveMedia(required(body.assetId, 'assetId'));
      check(url, 'STAGE_DENIED'); return { url };
    }
    check(action === 'request');
    if (Object.hasOwn(body, 'afterSeq')) {
      fields(body, ['mountId', 'afterSeq']);
      const seq = body.afterSeq;
      check(Number.isSafeInteger(seq) && seq >= 0);
      if (!host.stageCurrent(row.scope)) { retire(row); throw stale(); }
      check(seq <= (row.events.at(-1)?.seq ?? row.initialEvent?.seq ?? 0), 'STAGE_BINDING');
      const events = row.events.filter(e => e.seq > seq);
      if (events.length && events[0].seq !== seq + 1) throw stale();
      return { events };
    }
    if (Object.hasOwn(body, 'commandId')) {
      fields(body, ['mountId', 'commandId', 'success', 'confirmed']);
      const pending = row.pending;
      check(pending && body.commandId === pending.commandId && typeof body.success === 'boolean', 'STAGE_BINDING');
      row.pending = null;
      if (body.success && (!pending.confirm || body.confirmed === true)) pending.ack.resolve(); else pending.ack.reject(hostError('STAGE_HOST_FAILED', '外框未执行'));
      return row.result;
    }
    fields(body, ['mountId', 'packet']);
    check(body.packet?.binding?.mountId === body.mountId, 'STAGE_BINDING');
    return execute(row, body.packet);
  }
  return {
    async handle(req, res, path) {
      const match = /^\/api\/rph-0\.2\/lw-(package|stage)\/([a-z-]+)$/.exec(path);
      if (!match) return false;
      const [, group, action] = match;
      const issues = group === 'package' && action === 'issues';
      const anchors = group === 'package' && action === 'anchors';
      const method = issues || anchors ? 'GET' : 'POST';
      if (req.method !== method) {
        json(res, 405, { ok: false, error: { code: 'LW_METHOD' } }, { allow: method }); return true;
      }
      let data;
      if (issues) data = { issues: host.listPackageIssues() };
      else if (anchors) {
        const workId = new URL(req.url, 'http://localhost').searchParams.get('workId');
        data = { anchors: host.listAnchors({ workId: required(workId, 'workId') }) };
      }
      else if (group === 'package' && action === 'inspect') data = await inspect(req);
      else {
        const { instanceId: supplied, ...body } = await inputOf(req, group === 'stage' && action === 'request' ? 1024 * 1024 : 64 * 1024);
        check(supplied === undefined || supplied === instanceId, 'STAGE_BINDING');
        if (group === 'stage') data = await stage(action, body);
        else if (action === 'open') {
          fields(body, ['workId', 'anchorId', 'actorId']);
          required(body.anchorId, 'anchorId');
          data = { snapshot: await host.open({ ...body, intent: 'new' }) };
        }
        else { check(action === 'install'); data = await install(body); }
      }
      json(res, 200, { ok: true, ...data }); return true;
    },
    async close() {
      closed = true;
      for (const row of mounts.values()) retire(row);
      const pending = [...uploads.values()]; uploads.clear();
      await Promise.all(pending.map(row => { clearTimeout(row.timer); return row.dir.remove(); }));
    },
  };
}

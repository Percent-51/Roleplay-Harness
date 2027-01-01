import { randomUUID } from 'node:crypto';
import { prepareAuthorWork as compileAuthorWork } from '../../../../cooperative-rp-runtime/author-cards.mjs';
import { copy } from '../../../../cooperative-rp-runtime/protocol.mjs';
import { resolveCooperativeAuthorPrograms } from './cooperative-author-programs.mjs';

export const cooperativeAuthorEndpoint = '/api/cooperative-author-workshop';
const plainText = value => typeof value === 'string' && value.length > 0 && value.trim() === value;
const keys = (value, required, optional = []) => value && typeof value === 'object' && !Array.isArray(value)
  && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const fail = (code, publicMessage, statusCode = 400) => { throw Object.assign(new Error(publicMessage), { code, publicMessage, statusCode }); };
const invalid = () => fail('COOPERATIVE_AUTHOR_INPUT_INVALID', '工坊需要准确的稿件、作品和版本。');

/** Only the explicitly enabled local workspace is the author. No identity or
 * package supplied by the browser reaches the registry. */
export function createCooperativeAuthorWorkshop({ registry, publish, prepareAuthorWork = compileAuthorWork, resolveAuthorPrograms }) {
  const ownerId = 'local-workspace';
  const pending = new Map();
  return Object.freeze({
    preview(input) {
      if (!keys(input, ['mode','source','workId','version'], ['baseVersion']) || !['full','patch'].includes(input.mode)
          || typeof input.source !== 'string' || !plainText(input.workId) || !plainText(input.version)
          || (Object.hasOwn(input, 'baseVersion') && !plainText(input.baseVersion))) invalid();
      const { baseVersion, ...draft } = input;
      pending.delete(input.workId);
      registry.assertCanWrite(ownerId, input.workId);
      if (baseVersion === undefined && (input.mode === 'patch' || registry.hasWork(input.workId))) {
        fail('COOPERATIVE_AUTHOR_BASE_REQUIRED', '修改已有作品，请先选定准确旧版。', 409);
      }
      const base = baseVersion === undefined ? undefined : registry.readBase(ownerId, input.workId, baseVersion);
      const { preview, exportText } = prepareAuthorWork(draft, base);
      const workPrograms = resolveCooperativeAuthorPrograms(JSON.parse(exportText), resolveAuthorPrograms);
      const confirmationId = randomUUID();
      pending.set(input.workId, { confirmationId, ownerId, workId:input.workId, version:input.version, exportText,
        ...(workPrograms === undefined ? {} : { programBinding:copy(workPrograms.binding) }) });
      return { confirmationId, preview };
    },
    async publish(input) {
      if (!keys(input, ['confirmationId']) || !plainText(input.confirmationId)) invalid();
      const existing = registry.confirmed(ownerId, input.confirmationId);
      if (existing) return existing;
      const approved = [...pending.values()].find(row => row.confirmationId === input.confirmationId);
      if (!approved) fail('COOPERATIVE_AUTHOR_CONFIRMATION_STALE', '确认已经失效，请重新预览稿件。', 409);
      const result = await publish(approved);
      if (pending.get(approved.workId) === approved) pending.delete(approved.workId);
      return result;
    },
    publicationOutcome(input) {
      if (!keys(input, ['confirmationId']) || !plainText(input.confirmationId)) invalid();
      const target = registry.confirmed(ownerId, input.confirmationId);
      return target ? { confirmationId:input.confirmationId, state:'published', target }
        : { confirmationId:input.confirmationId, state:'unknown' };
    },
  });
}

const headers = { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store', 'x-content-type-options':'nosniff' };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers });
const draftCodes = new Set(['AUTHOR_CARD_INVALID','WORK_INVALID','AUTHOR_WORK_INPUT_INVALID','AUTHOR_WORK_BASE_MISMATCH','AUTHOR_WORK_VERSION_UNCHANGED']);
async function readDraftRequest(request) {
  const max = 1024 * 1024;
  const tooLarge = () => fail('REQUEST_TOO_LARGE', '工坊请求超过 1 MiB。', 413);
  if (Number(request.headers.get('content-length')) > max) tooLarge();
  if (!request.body) invalid();
  const reader = request.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) tooLarge();
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(Buffer.concat(chunks))); }
  catch { invalid(); }
}
export function createCooperativeAuthorRoutes({ workshop, onDiagnostic = () => {} }) {
  return ['preview','publish', ...(typeof workshop.publicationOutcome === 'function' ? ['publicationOutcome'] : [])]
    .map(method => ({ path:`${cooperativeAuthorEndpoint}/${method === 'publicationOutcome' ? 'publication-outcome' : method}`, methods:['POST'], requestBody:'streaming',
    async fetch(request) {
      try {
        if (!/^application\/json(?:\s*;|$)/iu.test(request.headers.get('content-type') ?? '')) {
          fail('UNSUPPORTED_MEDIA_TYPE', '工坊请求必须是 JSON。', 415);
        }
        const input = await readDraftRequest(request);
        return json({ ok:true, value:await workshop[method](input) });
      } catch (error) {
        try { onDiagnostic({ operation:method, error }); } catch { /* 日志不改变工坊结果。 */ }
        const authorError = draftCodes.has(error?.code);
        const declared = Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 600
          && typeof error.publicMessage === 'string';
        const safe = declared || authorError;
        const field = error?.details?.field ?? error?.details?.path;
        const line = error?.details?.line ?? error?.line;
        return json({ ok:false, error:{ code:safe ? error.code : 'COOPERATIVE_AUTHOR_REQUEST_FAILED',
          message:declared ? error.publicMessage : authorError ? error.message : '工坊没有完成操作，请先核对当前作品。',
          ...(authorError && Number.isSafeInteger(line) ? { line } : {}), ...(authorError && typeof field === 'string' ? { field } : {}),
          retryable:false } }, declared ? error.statusCode : authorError ? 422 : 500);
      }
    } }));
}

export function installCooperativeAuthorWorkshop(ctx, workshop, onDiagnostic) {
  const connection = ctx.get('connection');
  for (const route of createCooperativeAuthorRoutes({ workshop, onDiagnostic })) connection.fetch.register(route);
  ctx.on('webserver/index-inject', table => table.push({ kind:'global', name:'__RPH_COOPERATIVE_AUTHOR_WORKSHOP__',
    value:{ enabled:true, runtimeId:'cooperative-rp-runtime', endpoint:cooperativeAuthorEndpoint,
      ...(typeof workshop.publicationOutcome === 'function' ? { publicationOutcomeQuery:true } : {}) } }));
}

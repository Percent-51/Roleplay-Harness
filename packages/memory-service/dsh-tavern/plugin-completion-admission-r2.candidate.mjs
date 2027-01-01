import { openMemoryService } from '../index.mjs';
import { createDshMemoryBinding, projectCurrentMemoryRequest, queryText } from './index-completion-admission-r2.candidate.mjs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';

export const inject = ['sessions', 'agents', 'llm'];
export async function apply(ctx, config = {}, { open = openMemoryService, storageFactory, onBinding, admitFreshCompletion, preparePacket, requiresPersistence, prepareEnhancedPacket, historyMode = false } = {}) {
  if (config.enabled !== true) return;
  if (!config.sourceRoot || !config.dataRoot || !config.bindings?.every(row => row.chatId)) throw new Error('dsh memory requires official sourceRoot/dataRoot and exact chatId bindings');
  const manifest = JSON.parse(await readFile(join(config.sourceRoot, 'package.json'), 'utf8'));
  if (manifest.version !== '3.3.0') throw new Error('dsh memory supports verified Tavern 3.3.0');
  const { createNativeConversationStorage } = await import(pathToFileURL(join(config.sourceRoot, 'tavern-plugin/lib/domain/native-conversation-storage.js')).href);
  const { markRequestHandled, requestHandledBy } = await import(pathToFileURL(join(config.sourceRoot, 'tavern-plugin/lib/domain/request-lineage.js')).href);
  const storage = (storageFactory || createNativeConversationStorage)({ dataRoot: config.dataRoot });
  const service = open({ path: config.path });
  let binding;
  try {
    binding = createDshMemoryBinding({ ...config, historyMode, service, admitFreshCompletion, preparePacket, requiresPersistence, readChat: async binding => (await storage.read(binding.chatId))?.chat, flush: session => ctx.get('sessions').flush(session) });
    await binding.recover();
    if (onBinding) await onBinding(binding);
  }
  catch (error) { service.close(); throw error; }
  const errors = new Map(); const tasks = new Set();
  const packets = new Map(), queries = new Map();
  const track = (session, promise) => {
    tasks.add(promise);
    promise.then(() => errors.delete(session.id), error => { errors.set(session.id, error); console.error('[dsh-memory]', error.code, error.message); }).finally(() => tasks.delete(promise));
  };
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next();
    if (decision.kind !== 'enter' || !binding.scope(payload.agent.session)) return decision;
    const session = payload.agent.session;
    const query = queryText(payload.messages).trim();
    const prior = queries.get(session.id);
    const currentQuery = query || (prior?.turn === payload.turn ? prior.query : '');
    queries.set(session.id, { turn: payload.turn, query: currentQuery });
    packets.delete(session.id); // 同步失败时不能保旧块静默降级。
    const packet = await binding.packet(session, currentQuery);
    // binding.packet has returned from the original scope/consent queue.
    // External model waiting must not hold that queue or the native Chat lease.
    const enhanced = prepareEnhancedPacket === undefined ? packet : await prepareEnhancedPacket({
      session, turn: payload.turn, scope: binding.scope(session), query: currentQuery, packet });
    packets.set(session.id, enhanced);
    return decision;
  }, { prepend: true });
  ctx.on('llm/stream', (request, next) => {
    if (request.purpose !== undefined || !packets.has(request.sessionId) || requestHandledBy(request, 'roleplay-memory-current')) return next();
    const projected = projectCurrentMemoryRequest(request, packets.get(request.sessionId));
    if (projected === request) return next();
    return ctx.get('llm').stream(markRequestHandled(projected, 'roleplay-memory-current'));
  });
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle' && binding.scope(agent.session)) {
      packets.delete(agent.session.id); queries.delete(agent.session.id);
      track(agent.session, binding.sync(agent.session));
    }
  });
  ctx.effect(() => async () => { await Promise.allSettled([...tasks]); await binding.drain(); service.close(); });
}

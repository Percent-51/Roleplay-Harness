// SPDX-License-Identifier: AGPL-3.0
import { DatabaseSync } from 'node:sqlite';
import { buildWriterRequest } from './engine.mjs';
import { projectWriterMemory } from './writer-memory-projection.mjs';
import { createAgentTavernMemory, RUNTIME_ID } from './memory.mjs';
import { packForSession } from './pack.mjs';
import { writerLoreContext } from './setting-injection.mjs';
import { estimateWorldBookTokens } from './vendor/dsh-worldbook-budget.mjs';
import { resolveWorldbookNumericTargets } from './worldbook-numeric-targets.mjs';
import { promptJson } from '../prompt-cache/prompt-json.mjs';
import { restoreUnifiedMemory } from '../compatibility/charx-and-portable-backup.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { failure } from './protocol.mjs';

// Native cards without a setting plan embed their selected entries in two
// producer-owned JSON fields. Read the delivered rows, never re-run matching.
function inlineEntries(messages) {
  const rows = [];
  const fixed = promptJson(messages[0].content, value => Array.isArray(value.constantWorldbook));
  for (let index = messages.length - 1; index > 0; index--) {
    const message = messages[index];
    if (message.role !== 'user' || !message.content.includes('"recalledWorldbook":')) continue;
    const tail = promptJson(message.content, value => Array.isArray(value.recalledWorldbook) && value.authoritativeState);
    // splitPromptMaterial keeps the IDs in the fixed array. Dynamic fragments
    // share its offsets, including null holes where the entire row was fixed.
    const overrides = tail.value.authoredCard?.constantWorldbook;
    for (const [offset, row] of fixed.value.constantWorldbook.entries()) {
      const text = overrides?.[offset]?.text;
      rows.push({ entryId: row.id, messageIndex: text === undefined ? 0 : index, offset,
        source: 'constant', tokenCost: estimateWorldBookTokens(text ?? row.text) });
    }
    for (const [offset, row] of tail.value.recalledWorldbook.entries()) rows.push({ entryId: row.id, messageIndex: index,
      offset: (overrides?.length ?? 0) + offset, source: 'keyword', tokenCost: estimateWorldBookTokens(row.text) });
    break;
  }
  return rows;
}

function explain(request, corpus) {
  const placements = new Map(), traces = new Map();
  const reads = new Map();
  const recent = request.settingInjectionTrace?.some(row => row.source === 'recent-read');
  for (const [messageIndex, row] of request.messages.entries()) {
    const ids = row.worldbookEntryIds ?? (row.worldbookEntryId != null ? [row.worldbookEntryId] : []);
    for (const [offset, id] of ids.entries()) placements.set(id, { messageIndex, offset, kind: row.kind });
    if (recent && row.role === 'system' && !row.kind && row.content.startsWith('近期查阅的设定原文，仅供核对，不代表已触发：\n')) {
      const entries = JSON.parse(row.content.slice(row.content.indexOf('\n') + 1));
      for (const [offset, read] of entries.entries()) reads.set(read.id, { messageIndex, offset, kind: 'recent-read' });
    }
  }
  for (const row of request.worldbookTrace ?? []) {
    if (!traces.has(row.entryId) || row.messageIndex != null) traces.set(row.entryId, row);
  }
  const entries = request.settingInjectionTrace ?? inlineEntries(request.messages);
  const hits = [], deferred = [], notDelivered = [];
  const delivered = new Set(request.directBookIds);
  for (const row of entries) {
    const id = row.entryId, original = corpus.byId.get(id);
    if (!original) continue; // Only the writer's authorized corpus can supply titles.
    const trace = traces.get(id), placement = row.source === 'recent-read' ? reads.get(id) : placements.get(id);
    const omitted = row.disposition === 'deferred' || row.disposition === 'not-injected';
    const messageIndex = omitted ? null : row.historyMessageIndex ?? placement?.messageIndex ?? row.messageIndex ?? trace?.messageIndex ?? null;
    const message = request.messages[messageIndex];
    const item = { id, title: original.title, source: row.source, reason: row.reason ?? trace?.reason ?? (original.constant ? 'constant' : row.source),
      currentScore: row.currentScore ?? null, sceneScore: row.sceneScore ?? null,
      disposition: row.disposition ?? 'injected', messageIndex, offset: placement?.offset ?? row.offset ?? 0,
      placement: trace?.placement ?? placement?.kind ?? message?.kind ?? message?.role ?? null,
      estimatedTokens: row.deferredBodyTokens ?? row.historyBodyTokens ?? row.tokenCost ?? estimateWorldBookTokens(original.text) };
    if (omitted) deferred.push(item);
    else if (messageIndex === null || (message?.worldbookEntryIds && !delivered.has(id))) {
      notDelivered.push({ ...item, disposition: 'not-delivered', messageIndex: null, estimatedTokens: 0 });
    } else hits.push(item);
  }
  // Silent selections skip the planner. Ignore the normalizer's empty-content
  // notices: they have no selection index and can occur even on a miss.
  for (const trace of traces.values()) {
    if (trace.source !== 'author-rule' || trace.reason !== 'empty-content' ||
        trace.disposition !== 'not-injected' || !Number.isSafeInteger(trace.entryIndex)) continue;
    const original = corpus.byId.get(trace.entryId);
    if (!original) continue;
    notDelivered.push({ id: trace.entryId, title: original.title, source: trace.source, reason: trace.reason,
      currentScore: null, sceneScore: null, disposition: 'not-delivered', messageIndex: null, offset: 0,
      placement: trace.placement, estimatedTokens: 0 });
  }
  hits.sort((a, b) => (a.messageIndex ?? Infinity) - (b.messageIndex ?? Infinity) || a.offset - b.offset);
  return { hits: hits.map((row, order) => ({ ...row, order })), deferred, notDelivered,
    budget: request.settingContext ?? null, recall: request.settingRecallTrace?.items ?? [],
    trace: request.worldbookTrace ?? [], dynamic: request.dynamicLoreTrace ?? [], execution: request.worldbookExecution ?? null };
}

const writerOptions = new Set(['triggerOnly', 'quote', 'recentTurns', 'maxOutputTokens', 'memoryDirectoryLimit',
  'characterFilterContext', 'worldbookSelection', 'targetLength', 'promptCache', 'writingPreset', 'writingPresetExplicit', 'worldbookNumericTargets',
  'contextWindow', 'playSkills', 'enginePreset', 'hotPush', 'styleRecall', 'userPersonaDesc', 'toolResultPruning',
  'rewriteGuidance', 'stableWriterPrefix', 'sceneTimeCues', 'historyCompaction', 'preparedHistory', 'coldHistory']);

// A live memory.reader can populate rankers and install source listeners. Rebuild
// only the selected scope in RAM and let AT apply its own writer authorization.
async function withMemory({ pack, session, memorySnapshot, memoryContext }, build) {
  if (memorySnapshot === undefined && memoryContext === undefined) return build();
  if (!memorySnapshot?.tables || !memoryContext || typeof memoryContext !== 'object' || Array.isArray(memoryContext))
    throw failure('AT_DRY_RUN_BINDING', '须同时提供当前档的记忆快照与宿主已解析的视角权限');
  const scope = memoryV2ScopeKey({ workspaceId: session.workspaceId, runtimeId: RUNTIME_ID,
    workId: pack.id, sessionId: session.sessionId, branchId: session.branchId });
  if (Object.values(memorySnapshot.tables).some(rows => !Array.isArray(rows) || rows.some(row => row?.scope !== scope)))
    throw failure('MEMORY_ARCHIVE_ACCESS', '记忆快照包含其他作品、会话或分支');
  using db = new DatabaseSync(':memory:');
  db.exec('PRAGMA temp_store=MEMORY');
  restoreUnifiedMemory(memorySnapshot, db);
  const memory = createAgentTavernMemory({ db, store: { pack, read: () => session }, readContext: () => memoryContext });
  try { return await build(memory); }
  finally { memory.close(); }
}

/**
 * Preview the initial writer packet from { pack: store.pack, session: store.read(id), input, ...writerOptions }.
 * Arguments are resolved data, not live host bindings. No store/engine, model,
 * tool execution, external retrieval or plugin hook is invoked by this module.
 * Memory-enabled host: pass memorySnapshot = memory.snapshotSaved([id]) and
 * memoryContext = the same trusted readContext(session) result ({} for default).
 */
export async function inspectDryRun(options) {
  let local;
  try { local = structuredClone(options); }
  catch (cause) { throw failure('AT_DRY_RUN_BINDING', '只接受会话快照与已解析的组包参数，不调用外部服务', { cause }); }
  const { pack, session, input, writerMaxTokens, settingInjection, memorySnapshot, memoryContext, ...settings } = local ?? {};
  if (!pack || !session || session.packId !== pack.id || session.packVersion !== pack.version || !Array.isArray(session.turns))
    throw failure('SAVE_INVALID', '预览的作品版本和会话不匹配');
  if (session.turns.length && !session.turns.at(-1).settled) throw failure('SETTLEMENT_NOT_COMMITTED', '请等待上一楼完成结算');
  if (session.turns.at(-1)?.pendingArchive) throw failure('SETTLEMENT_ARCHIVE_PENDING', '请先补写上一楼记忆');
  for (const key of Object.keys(settings)) if (!writerOptions.has(key))
    throw failure('AT_DRY_RUN_BINDING', `请传入已解析的主笔首包数据，不支持绑定：${key}`);
  const requestPack = settingInjection === undefined ? pack : { ...pack, settingInjection };
  const request = await withMemory({ pack, session, memorySnapshot, memoryContext }, memory => buildWriterRequest({
    ...settings, pack: requestPack, session, input, memory,
    maxOutputTokens: settings.maxOutputTokens ?? writerMaxTokens,
    worldbookNumericTargets: resolveWorldbookNumericTargets(pack, settings.worldbookNumericTargets) }));
  projectWriterMemory(request);
  const { corpus } = writerLoreContext({ pack: packForSession(requestPack, session), session, characterFilterContext: settings.characterFilterContext, recentTurns: 0 });
  return { sessionId: session.sessionId, branchId: session.branchId, revision: session.revision,
    // Preserve author input transformations for the host's first tool round. Never return executable handlers.
    toolNames: Object.keys(request.tools ?? {}), inputIntent: request.inputIntent,
    messages: request.messages, staticPrefixBytes: request.cache.staticPrefixBytes, cache: request.cache,
    contextSelection: request.contextSelection, worldbook: explain(request, corpus) };
}

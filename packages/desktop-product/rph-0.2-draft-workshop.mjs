import * as io from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createCreatorProjectSession } from '../../scripts/creator-project-session.mjs';
import { dshBlankCreatorSource, DSH_NEW_DRAFT_FIELDS } from '../runtime-adapters/dsh-tavern/creator-new-work.candidate.mjs';
import { absoluteRoot, checkedPath, createDiskOriginalReader } from './rph-0.2-real-host-files.mjs';
import { createAtomicJsonFile, fields, hostError, required } from './batch1-02-host-support.mjs';
import { createAgentTavernCardLibrary } from '../agent-tavern-runtime/card-library.mjs';
import { normalizePack, PACK_FORMAT, packForSession, validateRuleAdoption } from '../agent-tavern-runtime/pack.mjs';
import { settlementTurnDelivery } from '../agent-tavern-runtime/settlement-request.mjs';
import { createWriterAdoptionObserver } from '../agent-tavern-runtime/writer-adoption.mjs';
import { CARD_FORMAT, CARD_PNG_KEYWORD, createAgentTavernCard, exportAgentTavernJson, exportAgentTavernPng } from '../agent-tavern-runtime/card-carrier.mjs';
import { createPngCardContainer } from '../compatibility/png-card-container.mjs';
import { parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { compileStShellWorldbook } from '../compatibility/st-shell-session.mjs';
import { atPlayerPersona, createAgentTavernHost02, createAgentTavernModelBackend02 } from './rph-0.2-agent-tavern-host.mjs';
import { createAtReplay } from '../workshop-auto-playtest/at-replay.mjs';
import { createStShellModel02 } from './rph-0.2-st-shell-host.mjs';
import { createStDefinitionStore } from './st-definition-store.mjs';
import { stPlaySourceVersion } from './rph-0.2-card-working-copy.mjs';
import { createStPlayBinding } from './st-play-binding.mjs';
import { bindTrialSession, candidateModelPlan, trialPreferences, trialWriterEvidence } from './workshop-trial-play.mjs';
import { workshopHudIndex } from './workshop-at-state.mjs';
import { atWorldbookReadRows } from './workshop-at-worldbook-batch.mjs';
import { atWorldbookIdCounts } from './workshop-edit-card-policy.mjs';
import { blankCover, createCardImporter02 } from './rph-0.2-card-import.mjs';
import { createLwPackageHost02 } from './rph-0.2-lw-package-host.mjs';
import { isEmptyModelResponse, isRetryableLlmError, lostUsageReceipt, unresolvedModelCall } from '../dsh-harness/llm-retry.mjs';
import { createInteractionStore } from '../dsh-harness/interaction-store.mjs';
import { workshopQuestions } from './rph-0.2-workshop-agent-tools.mjs';
import { crc32 } from 'node:zlib';
import { exportOriginalCardJson, exportOriginalCardPng, importOriginalCardJson } from './rph-0.2-card-codec.mjs';

const coverContainer = createPngCardContainer({ crc32, readBytes: bytes => Buffer.from(bytes),
  maxChunkLength: Infinity, maxDimension: 0x7fffffff,
  invalid(reason) { throw hostError(reason === 'crc' ? 'CARD_PNG_CRC_INVALID' : 'CARD_PNG_INVALID', '请核对作品的 PNG 封面'); },
});

const isTextChunk = row => ['tEXt', 'iTXt', 'zTXt'].includes(row.type);

function atExportCover(bytes) {
  if (bytes == null) return blankCover();
  const rows = coverContainer.chunks(bytes);
  const duplicate = () => hostError('CARD_PNG_METADATA_DUPLICATE', '封面含多份角色卡正文，请先核对来源');
  let carrier, embedded = false;
  for (const row of rows) {
    if (!isTextChunk(row)) continue;
    const end = row.payload.indexOf(0);
    if (end < 1) throw hostError('CARD_PNG_TEXT', 'PNG 文本块结构不完整');
    const key = row.payload.subarray(0, end).toString('latin1');
    const marker = key === 'eleckoi-card' || key === 'eleckoi-bundle';
    if (!marker && key !== CARD_PNG_KEYWORD && !/^(?:chara|ccv3|character|card)$/i.test(key)) continue;
    if (carrier) throw duplicate();
    carrier = row;
    embedded = marker;
  }
  const kept = rows.filter(row => row !== carrier && !(embedded && row.type === 'ekZa'));
  const cover = Buffer.concat([bytes.subarray(0, 8), ...kept.map(row => row.raw)]);
  // The legacy reader also accepts a character payload under a nonstandard text key.
  if (kept.some(isTextChunk)) {
    try { parseCleanRoomCard(cover); }
    catch (error) {
      if (error.code === 'CARD_NOT_FOUND') return cover;
      throw error;
    }
    throw duplicate();
  }
  return cover;
}

export function exportWorkshopDraft(card, format, pngBytes, runtimeId) {
  if (!['json', 'png'].includes(format)) throw hostError('WORKSHOP_EXPORT_FORMAT', '导出格式须为 JSON 或 PNG');
  if (runtimeId === 'agent-tavern' && card?.format === PACK_FORMAT) {
    const carrier = createAgentTavernCard(importOriginalCardJson(card));
    return format === 'json' ? Buffer.from(exportAgentTavernJson(carrier)) : exportAgentTavernPng(atExportCover(pngBytes), carrier);
  }
  return format === 'json' ? exportOriginalCardJson(card) : exportOriginalCardPng(pngBytes || blankCover(), card);
}

export const WORKSHOP_TRIAL_METHODS = ['workshopTrialOpen', 'workshopTrialRead', 'workshopTrialSubmit',
  'workshopTrialAction', 'workshopTrialCancel', 'workshopTrialClose'];

const trialMessages = snapshot => Array.isArray(snapshot?.messages) ? snapshot.messages : [];
const trialReplyText = message => String(message?.text ?? message?.content ?? '');
const trialTextOf = message => typeof message?.content === 'string' ? message.content
  : Array.isArray(message?.content) ? message.content.map(part => part?.text ?? '').join('\n') : '';
// A completed AT request may have saved the story but rejected all or part of the update.
// Keep the public verdict, not the settlement payload or the memory excerpts.
function trialSettlementIssue(receipt) {
  if (receipt?.status !== 'failed' && !receipt?.partial) return;
  const { status, stateCommitted, code, partial, failedFields, rejectedFields } = receipt;
  return { status, stateCommitted, ...(code && { code }), ...(partial && { partial }),
    ...(failedFields && { failedFields }), ...(rejectedFields && { rejectedFields }) };
}

const trialErrors = (snapshot, settlement) => {
  const issue = snapshot?.settlement?.error ?? (settlement && (settlement.code ??
    (settlement.partial ? 'STATE_DELTA_PARTIAL' : settlement.status)));
  const rows = [...(snapshot?.diagnostics ?? []), ...(snapshot?.stShellState?.diagnostics ?? []),
    ...(snapshot?.displayDiagnostics ?? []),
    ...(snapshot?.stShellState?.display ?? []).filter(row => row.displayError).map(row => row.displayError),
    ...(issue ? [issue] : [])];
  return rows.map(row => typeof row === 'string' ? row : row.message ?? row.code ?? JSON.stringify(row));
};
const trialLeaks = text => [...new Set(String(text ?? '').match(/<\/?(?:UpdateVariable|ui_template_updates|JSONPatch|StatusPlaceHolder)\b/gi) ?? [])];

// An AT submission may project several revisions, including a separate proof read.
// Match the returned frame, not whichever projection happened to finish last.
function trialStateReader() {
  const frames = new Map();
  const key = (scope, revision) => JSON.stringify([scope.workId, scope.sessionId, scope.branchId, String(revision)]);
  return {
    observe(scope, revision, state) { frames.set(key(scope, revision), state); },
    take(snapshot) {
      // ST and projection-only ports have no private AT observations.
      if (!frames.size) return snapshot.stShellState?.snapshot?.state ?? snapshot.visualUi?.snapshot?.values ?? {};
      const state = frames.get(key(snapshot.memoryScope, snapshot.revision));
      frames.clear();
      if (!state) throw hostError('WORKSHOP_TRIAL_REPORT_INVALID', '无法核对这次试玩的分支与账目修订。');
      return state;
    },
  };
}

function checkedHudKeys(card, runtimeId, engine, keys, openingIndex = 0) {
  const hud = workshopHudIndex(card);
  if (runtimeId !== 'agent-tavern' || engine !== 'agent-tavern' ||
      !Array.isArray(keys) || !keys.length || new Set(keys).size !== keys.length ||
      !keys.every(hud.canWatch))
    throw Object.assign(hostError('WORKSHOP_TRIAL_INPUT', '请用 read_at_state 核对 AT 固定面板，只点名已绑定且不重复的数值项。'),
      { recoverableTool: true });
  const active = packForSession(card, { openingIndex });
  if (active !== card && !keys.every(workshopHudIndex(active).canWatch))
    throw Object.assign(hostError('WORKSHOP_TRIAL_INPUT', '所选开场的固定面板没有绑定这些数值项，请核对开场与变量声明。'),
      { recoverableTool: true });
  return [...keys];
}

function hudNumber(values, key) {
  return Object.hasOwn(values, key) && Number.isFinite(values[key]) ? values[key] : null;
}

// Capture the renderer’s rows, not a second calculation from the ledger.
function differenceChanges(before, after) {
  if (!before && !after) return;
  const byIndex = new Map();
  for (const [side, rows] of [['before', before], ['after', after]]) {
    for (const { index, label, left, right, value } of rows ?? []) {
      if (!byIndex.has(index)) byIndex.set(index, { index, label, left, right, before: null, after: null });
      byIndex.get(index)[side] = value;
    }
  }
  return [...byIndex.values()].sort((a, b) => a.index - b.index);
}

// Settlement routing can move whole rules to the cache prefix or trim them after
// backend.settle. Inspect only the two producer-owned slots at the model port.
function settlementDelivery(messages, watched, turn) {
  if (!Array.isArray(messages)) return;
  const [system, user] = messages;
  if (system?.role !== 'system' || user?.role !== 'user' ||
      typeof system.content !== 'string' || typeof user.content !== 'string') return;
  let fixed, payload;
  try {
    const line = system.content.slice(system.content.lastIndexOf('\n') + 1);
    fixed = line.startsWith('{') ? JSON.parse(line) : {};
    payload = JSON.parse(user.content);
  } catch { return; }
  if (!payload?.deliveredTurn || !payload.authoritativeState || !(payload.stateSchema ?? fixed.stateSchema)) return;
  const rules = payload.originalVariableRules ?? fixed.originalVariableRules ?? [];
  const decisions = payload.originalVariableRulesBudget?.decisions ?? [];
  if (!Array.isArray(rules) || !Array.isArray(decisions)) return;
  const delivery = new Map();
  for (const rule of rules) {
    if (rule?.source !== 'worldbook' || !watched.has(rule.entryId)) continue;
    const id = rule.entryId;
    if (delivery.has(id) || typeof rule.text !== 'string') delivery.set(id, 'unknown');
    else if (rule.truncated) delivery.set(id, 'partial');
    else delivery.set(id, rule.text === watched.get(id) ? 'exact' : 'changed');
  }
  for (const row of decisions) {
    if (row?.source !== 'worldbook' || !watched.has(row.entryId)) continue;
    if (row.status === 'omitted' && !delivery.has(row.entryId)) delivery.set(row.entryId, 'omitted');
    if (row.status === 'partial' && delivery.has(row.entryId) && delivery.get(row.entryId) !== 'unknown')
      delivery.set(row.entryId, 'partial');
  }
  return { rules: delivery, deliveredTurn: settlementTurnDelivery(turn, payload.deliveredTurn) };
}

// The model can finish before we have a committed turn. Keep its selection
// private to this list until the runner verifies the branch and request.
const trialAdoptions = new WeakMap();
function watchTrialRules(card, runtimeId, engine, ids) {
  const invalid = () => Object.assign(hostError('WORKSHOP_TRIAL_INPUT',
    '请用 read_at_worldbook 核对当前 AT 稿的条目 ID，不要重复。'), { recoverableTool: true });
  if (runtimeId !== 'agent-tavern' || engine !== 'agent-tavern' || !Array.isArray(ids) || !ids.length ||
      ids.some(id => typeof id !== 'string' || !id.trim())) throw invalid();
  const wanted = new Set(ids);
  const watched = new Map();
  const originals = card.stCompatibility && atWorldbookIdCounts(card.stCompatibility.worldbook.entries);
  for (const entry of atWorldbookReadRows(card)) if (wanted.has(entry.id)) {
    if (watched.has(entry.id) || originals?.get(entry.id) > 1) throw invalid();
    watched.set(entry.id, entry.text);
  }
  if (watched.size !== ids.length) throw invalid();
  const calls = [], writerRequests = [], settlementRequests = [];
  const adoption = createWriterAdoptionObserver();
  let writer, settling;
  return {
    prepare(request) {
      writer = trialWriterEvidence(request, watched);
      adoption.prepare(request);
    },
    settle({ turn, settlementRequest }) {
      // Routing can replace a request ID. Only the engine's settlement family
      // can pair the selected packet with this committed, pre-display turn.
      settling = { turn, recoveryId: settlementRequest.callContext?.recoveryId };
    },
    observe(request) {
      const { scene, role, requestId, phase, toolRound, emptyResponseRetry, recoveryId } = request.callContext ?? {};
      if (scene !== 'at') return;
      const step = { requestId, phase, toolRound, emptyResponseRetry };
      if (role === 'writer') writerRequests.push({ ...step, entries: writer?.(request.messages) ?? null });
      if (role === 'settlement') {
        const original = recoveryId && recoveryId === settling?.recoveryId ? settling.turn : undefined;
        const packet = settlementDelivery(request.messages, watched, original);
        settlementRequests.push({ ...step, deliveredTurn: packet?.deliveredTurn ?? null });
        calls.push(packet?.rules);
      }
    },
    take() {
      writer = undefined;
      settling = undefined;
      const current = calls.splice(0);
      const settlementRules = [...wanted].map(entryId => ({ entryId,
        deliveries: current.map(call => call ? call.get(entryId) ?? 'notListed' : 'unknown') }));
      const selected = adoption.take(writerRequests);
      const frames = writerRequests.splice(0);
      trialAdoptions.set(frames, selected);
      return { settlementRules, writerRequests: frames, settlementRequests: settlementRequests.splice(0) };
    },
  };
}

function stWriterPositions({ worldbook, worldbookDelivery, messages }) {
  if (!Array.isArray(worldbook) || !Array.isArray(worldbookDelivery)) return;
  const selected = new Map(), delivered = new Set();
  for (const { index, id, sourceBook } of worldbook) {
    if (sourceBook !== undefined || !Number.isSafeInteger(index) || index < 0 || id === undefined || selected.has(index)) return;
    selected.set(index, id);
  }
  for (const { entryIndex, messageIndex } of worldbookDelivery) {
    if (!selected.has(entryIndex) || !Number.isSafeInteger(messageIndex) || !messages[messageIndex]) return;
    delivered.add(entryIndex);
  }
  return { selected, delivered };
}

// Keep a small snapshot of the last writer, not a copy of every prompt.
// AT already resolved dynamic publications, empty EJS and grouped slots
// before making this request. A recent read can have an index too.
function recordWriter(state, request, source) {
  const { messages } = request;
  const selection = source === 'st-generate' ? { positions: stWriterPositions(request) } : {
    worldbookIds: request.directBookIds && [...new Set(request.directBookIds)],
    selectedIds: (request.worldbook ?? []).map(row => row.id).filter(id => id !== undefined),
  };
  // Both forms come from the AT static-lore compositor. A player's quotation
  // or the verbatim body of a single entry is never a delivery envelope.
  const retained = new Set();
  if (source === 'at-writer') for (const row of messages) {
    if (row.role !== 'system' || row.staticLore !== true) continue;
    if (row.kind === 'worldbook-history') retained.add(row.worldbookEntryId);
    else for (const entry of JSON.parse(row.content).retainedStaticLore) retained.add(entry.id);
  }
  state.writerCalls++;
  state.writer = { source, ...selection, retainedIds: [...retained],
    requestMessages: messages.length, requestCharacters: messages.reduce((sum, row) => sum + Array.from(trialTextOf(row)).length, 0) };
}
const recordingStModel = (model, state) => ({ ...model, generate: async request => {
  recordWriter(state, request, 'st-generate');
  return model.generate(request);
} });
const recordingAtBackend = (backend, state, watch) => ({ ...backend,
  writer: request => {
    recordWriter(state, request, 'at-writer');
    watch?.prepare(request);
    return backend.writer(request);
  },
  settle: request => {
    if (request.settlementRequest.role === 'settlement') {
      state.settlementCalls++;
      watch?.settle(request);
    }
    return backend.settle(request);
  } });

/** Exact worldbook evidence captured at each engine's writer boundary; no text guessing. */
const writerInjection = (state, card, pack) => {
  const { writer, writerCalls, settlementCalls } = state;
  const st = writer?.source === 'st-generate', original = card?.data ?? card?.character ?? card;
  // AT assigns native-N before selection. A raw array index could alias an explicit numeric string ID.
  let source = pack ? pack.stCompatibility?.worldbook ?? pack.worldbook : original?.character_book;
  // This trial owns one fixed draft. Only a packed book needs its carrier
  // markers replaced with the runtime's original entry order before lookup.
  if (st && original?.extensions?.local_worldbook !== undefined)
    source = state.packedBook ??= compileStShellWorldbook(card);
  const rows = Array.isArray(source) ? source : source?.entries ?? [];
  const entriesOfBook = Array.isArray(rows) ? rows : Object.values(rows);
  const unavailable = reason => ({ method: 'unavailable', exact: false, reason,
    writerCalls, settlementCalls,
    scannedEntries: entriesOfBook.length, injectedIds: [], injectedCount: null,
    constantCount: null, keywordCount: null, entries: [] });
  if (!writer) return unavailable('本轮没有捕获到主笔请求，无法给出真实注入统计');
  const describe = (entry, entryId, entryIndex) => ({ entryId, ...(entryIndex !== undefined && { entryIndex }),
    title: String(entry?.comment ?? entry?.name ?? entry?.title ?? ''),
    constant: entry?.constant === true || entry?.constant === 'true',
    characters: Array.from(String(entry?.content ?? entry?.text ?? '')).length });
  let selectedIds, notInserted, entries, stPositions;
  if (st) {
    const { selected, delivered } = writer.positions ?? {};
    if (!selected) return unavailable('本次投递位置无法与试玩原书逐项核对');
    selectedIds = [];
    notInserted = [];
    stPositions = { injectedEntryIndexes: [...delivered], notInsertedEntryIndexes: [] };
    for (const [index, id] of selected) {
      const entry = entriesOfBook[index];
      if (!entry || (entry.id ?? index) !== id) return unavailable('本次投递位置与试玩原书不一致');
      selectedIds.push(id);
      if (!delivered.has(index)) {
        notInserted.push(id);
        stPositions.notInsertedEntryIndexes.push(index);
      }
    }
    entries = stPositions.injectedEntryIndexes.map(index => describe(entriesOfBook[index], selected.get(index), index));
  } else {
    if (!writer.worldbookIds && entriesOfBook.length) return unavailable('本次主笔请求没有直接注入清单');
    const ids = writer.worldbookIds ?? [];
    selectedIds = [...new Set(writer.selectedIds)];
    const inserted = new Set(ids.map(String));
    notInserted = selectedIds.filter(id => !inserted.has(String(id)));
    const byId = state.byId ??= new Map(entriesOfBook.map((entry, index) => [String(entry.id ?? entry.uid ?? index), entry]));
    entries = ids.map(id => describe(byId.get(String(id)), id));
  }
  return { method: writer.source === 'st-generate' ? 'st-writer-request' : 'at-writer-request', exact: true,
    writerCalls, settlementCalls,
    scannedEntries: entriesOfBook.length, injectedIds: entries.map(row => row.entryId), injectedCount: entries.length,
    selectedIds, notInsertedIds: notInserted, ...stPositions, retainedIds: [...writer.retainedIds],
    constantCount: entries.filter(row => row.constant).length, keywordCount: entries.filter(row => !row.constant).length,
    entries: entries.slice(0, 200), requestMessages: writer.requestMessages, requestCharacters: writer.requestCharacters };
};

export function createCandidatePlayback({ service, checkWork, policy, readMain, readSlots, settings, readRound,
  readPreferences, readConfig, writingPresets }) {
  const routes = candidateModelPlan({ policy, readMain, readSlots, settings, readConfig, writingPresets, async readPlayer() {
    const prefs = await readPreferences() ?? {};
    const personaId = prefs.userPersona?.id;
    return { userPersona:atPlayerPersona(prefs), ...(personaId && { personaId }),
      showActionChoices:!Object.hasOwn(prefs,'showActionChoices') || prefs.showActionChoices === true };
  } });
  const at = 'agent-tavern';
  return {
    checkWork, authorize:policy?.authorize,
    async describe(card, { prompts, openingIndex, watchHud, watchEntries }) {
      if (!Array.isArray(prompts) || !prompts.length || prompts.some(text => typeof text !== 'string' || !text.trim()) ||
          !Number.isSafeInteger(openingIndex) || openingIndex < 0 || openingIndex >= card.openings.length)
        throw hostError('WORKSHOP_TRIAL_INPUT','请选择已有开场并提供非空的逐轮玩家输入。');
      if (watchHud !== undefined) checkedHudKeys(card,at,at,watchHud,openingIndex);
      if (watchEntries !== undefined) watchTrialRules(card,at,at,watchEntries);
      if (!policy?.authorize) return { available:false, code:'WORKSHOP_TRIAL_APPROVAL_REQUIRED' };
      if (!await policy.supported()) return { available:false, code:'WORKSHOP_TRIAL_POLICY' };
      return { available:true, ...await routes.describe(card) };
    },
    run(source, plan, target, candidate) {
      const verifyDispatch = async (request, round, httpRetryCount) => {
        if (candidate.blocked) throw candidate.blocked;
        try {
          const input = await routes.dispatch(candidate,request);
          // No call during open, after a receipt, or from a late task of another input.
          if (!round || candidate.submitting !== round || readRound && readRound() !== round.requestId)
            throw hostError('WORKSHOP_TRIAL_STALE','本次调用不属于正在试玩的输入。');
          if (readRound) {
            const { requestId, role } = input.callContext;
            round.attempts.push({ requestId, role, httpRetryCount });
          }
          return input;
        }
        catch (error) { candidate.blocked = Object.assign(error,{ retryable:false }); throw candidate.blocked; }
      };
      candidate.dispatch = async request => {
        const round = candidate.submitting;
        const input = await verifyDispatch(request, round, 0);
        return { ...input, llmRetry: { ...input.llmRetry, beforeRetry: async attempt => { await verifyDispatch(request, round, attempt); } } };
      };
      return createWorkshopTrialRunner({ service,candidate })({ ...source, ...plan, modelSelection:candidate.models.main,
        expectedRevision:target.revision, expectedSourceRevision:target.sourceRevision, signal:candidate.signal });
    },
  };
}

// The engine can turn a failed settlement into a public report. Preserve
// missing model receipts independently; a stop must not make them retryable.
function trialCallFailure(trial,error) {
  if (!unresolvedModelCall(error)) throw error;
  const usageRecordError = lostUsageReceipt(error);
  const code = usageRecordError ? 'AGENT_USAGE_RECORD_FAILED' : 'REQUEST_OUTCOME_UNKNOWN';
  trial.blocked = Object.assign(hostError(code,'模型调用或用量未核实，请保留原号。'),
    { unknown:true, retryable:false, cause:error, ...(usageRecordError && { usageRecordError }) });
  throw trial.blocked;
}

function savedTrialGuard(verify, signal) {
  let recheckPreset;
  const trial = {
    bindStConfig(read, readCurrent = read) {
      if (!read) return;
      let initial;
      const checked = config => {
        // Use the entry stPresetFor actually selects, not the whole settings revision.
        const entry = config?.presets?.entries?.find(item => item.id === config.presets.activeId);
        const selected = entry ? { id:entry.id, preset:entry.preset ?? entry, generation:entry.generation ?? {} } : null;
        if (initial === undefined) initial = structuredClone(selected);
        else if (!isDeepStrictEqual(initial, selected)) {
          trial.blocked ??= Object.assign(hostError('WORKSHOP_TRIAL_STALE', '试玩期间活动预设已变化，请核对预设和已发生的用量'),
            { retryable:false });
          throw trial.blocked;
        }
        return config;
      };
      // The host can recheck the selection without reloading enabled global books.
      recheckPreset = async () => checked(await readCurrent());
      return async () => checked(await read());
    },
    async check(saved) {
      if (trial.blocked) throw trial.blocked;
      try {
        signal?.throwIfAborted();
        await verify(saved);
        await recheckPreset?.();
        signal?.throwIfAborted();
      } catch (error) {
        trial.blocked ??= Object.assign(error, { retryable:false });
        throw trial.blocked;
      }
    },
    async dispatch(input) {
      await trial.check();
      return { ...input, llmRetry: { ...input.llmRetry, beforeRetry: async attempt => {
        await input.llmRetry?.beforeRetry?.(attempt);
        await trial.check();
      } } };
    },
  };
  return trial;
}

// A completed request is not necessarily a story turn. The settled AT view
// can already contain the receipt; a candidate also needs its journal readback.
async function submitAtTrial(invoke, candidate, trialId, request) {
  const { requestId, runtimeId, workId, sessionId, branchId, text } = request;
  await candidate?.verify();
  await candidate?.journal.sending(requestId, text);
  const submitting = candidate && { requestId, attempts: [] };
  if (candidate) candidate.submitting = submitting;
  let snapshot, failure;
  try {
    candidate?.signal.throwIfAborted();
    snapshot = await invoke('workshopTrialSubmit', { trialId, request });
  } catch (error) {
    if (!candidate) throw error;
    failure = error;
  } finally {
    if (candidate) delete candidate.submitting;
  }
  const proof = !candidate && snapshot.requestOutcome && snapshot.requestEvidence ? snapshot
    : await invoke('workshopTrialRead', { trialId, request: { runtimeId, workId, sessionId, branchId, requestId } });
  const { requestOutcome: result, requestEvidence: evidence } = proof;
  if (result?.requestId !== requestId || proof.memoryScope?.branchId !== branchId)
    throw hostError('WORKSHOP_TRIAL_REPORT_INVALID', '无法核对本次输入的分支和原号。');
  if (candidate) candidate.receipt = { requestId, state: result.state, ...(result.outcome && { outcome: result.outcome }),
    ...(evidence?.turnId && { turnId: evidence.turnId }), ...(evidence?.committed !== undefined && { committed: evidence.committed }) };
  if (failure) throw candidate.blocked ?? failure;
  const completed = result.state === 'terminal' && result.outcome === 'completed';
  if (!candidate && completed && proof.inquiry && evidence && !evidence.turnId && !evidence.committed)
    return { inquiry: true };
  const message = evidence?.turnId && trialMessages(proof).find(row => row.role === 'assistant' && row.messageId === evidence.turnId);
  if (!completed || evidence?.committed !== true || !message)
    throw candidate?.blocked ?? hostError('WORKSHOP_TRIAL_REPORT_INVALID', '该号没有可核实的正文楼，未引用其他回复。');
  const attempts = !evidence.pendingStage && !evidence.requiresReview && !proof.settlementPendingTurnId
    ? submitting?.attempts : undefined;
  return { snapshot, message, turnId: evidence.turnId, attempts };
}

/** Wrap the existing isolated trial service as an Agent tool callback; formal owners are untouched. */
export function createWorkshopTrialRunner({ service, modelSelection, resolveModelSelection, candidate }) {
  if (!service || typeof service.invoke !== 'function') throw new TypeError('隔离试玩服务 required');
  const invoke = (method,input,options) => service.invoke(method,input,candidate ? { ...options,candidate } : options);
  return async function runTrial({ runtimeId, workId, engine, openingIndex, prompts, watchHud, watchEntries, modelSelection: callSelection,
    expectedRevision, expectedSourceRevision, signal, verifySavedTrial }) {
    const trialEngine = engine ?? runtimeId;
    if (!['sillytavern', 'agent-tavern'].includes(trialEngine))
      throw hostError('WORKSHOP_TRIAL_RUNTIME', '试玩引擎须为 sillytavern 或 agent-tavern');
    if (!Array.isArray(prompts) || !prompts.length || prompts.some(text => typeof text !== 'string' || !text.trim()))
      throw hostError('WORKSHOP_TRIAL_INPUT', '试玩需要非空玩家输入');
    const route = callSelection ?? (typeof resolveModelSelection === 'function' ? await resolveModelSelection({ runtimeId, workId, engine: trialEngine }) : modelSelection);
    if (!route) throw hostError('WORKSHOP_TRIAL_MODEL', '隔离试玩需要宿主已选模型；工具不能自行切换模型');
    const source = { runtimeId, workId };
    const savedTrial = !candidate && verifySavedTrial ? savedTrialGuard(verifySavedTrial, signal) : undefined;
    const states = trialStateReader();
    let opened, result, failure, stopped;
    const rounds = [];
    try {
      signal?.throwIfAborted();
      opened = await invoke('workshopTrialOpen', { source, ...(engine ? { engine } : {}),
        ...(openingIndex !== undefined && { openingIndex }),
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
        ...(expectedSourceRevision === undefined ? {} : { expectedSourceRevision }) }, { signal, watchHud, watchEntries, savedTrial,
          ...(trialEngine === 'agent-tavern' && { observeTrialState: states.observe }) });
      const trialId = opened.trial.id;
      if (candidate) await candidate.journal.opened({ trialId, sessionId:opened.sessionId,
        branchId:opened.memoryScope.branchId, cardRevision:opened.cardUiIdentity.cardRevision });
      let values = states.take(opened);
      let shown = opened.agentTavern?.hudDifferences;
      const branchId = trialEngine === 'agent-tavern' ? opened.memoryScope?.branchId : undefined;
      let writerCalls = opened.trial.injection?.writerCalls;
      for (const [index, text] of prompts.entries()) {
        signal?.throwIfAborted();
        const request = { runtimeId: trialEngine, workId: opened.workId, sessionId: opened.sessionId, text, modelSelection: route,
          ...(branchId !== undefined && { branchId }), requestId: candidate ? randomUUID() : 'agent-trial-' + (index + 1) };
        const verified = (candidate || branchId !== undefined) && await submitAtTrial(invoke, candidate, trialId, request);
        if (verified?.inquiry) {
          stopped = { reason: 'inquiry', requestId: request.requestId, round: index + 1, remainingPrompts: prompts.length - index - 1 };
          break;
        }
        const snapshot = verified ? verified.snapshot : await invoke('workshopTrialSubmit', { trialId, request });
        await savedTrial?.check();
        const reply = trialReplyText(verified ? verified.message : trialMessages(snapshot).findLast(message => message.role === 'assistant'));
        // The session snapshot describes the most recent writer, even when
        // this turn was delivered directly by the actor without a writer.
        const latest = snapshot.trial?.injection;
        const injection = verified && Number.isInteger(writerCalls) && writerCalls === latest?.writerCalls
          ? { method: 'no-writer', exact: false, injectedCount: null } : latest ?? null;
        writerCalls = latest?.writerCalls;
        const next = states.take(snapshot);
        const changed = [...new Set([...Object.keys(values), ...Object.keys(next)])].filter(key=>!isDeepStrictEqual(values[key],next[key]));
        const hud = opened.trial.hudKeys?.map(key => ({ key, before: hudNumber(values, key), after: hudNumber(next, key) }));
        const hudDifferences = hud && differenceChanges(shown, snapshot.agentTavern?.hudDifferences);
        shown = snapshot.agentTavern?.hudDifferences;
        values = next;
        const settlement = trialSettlementIssue(snapshot.settlement);
        rounds.push({ round: index + 1, prompt: text, reply, replyChars: Array.from(reply).length,
          ...(verified && { requestId: request.requestId, turnId: verified.turnId }),
          variables: { keys: Object.keys(next), changed, ...(hud && { hud }) },
          display: { projected: Boolean(snapshot.stShellState?.display || snapshot.visualUi), browserRendered: false,
            ...(hudDifferences && { hudDifferences }) },
          injection, ...(settlement && { settlement }),
          ...(snapshot.trial?.settlementRules && { settlementRules: snapshot.trial.settlementRules,
            writerRequests: snapshot.trial.writerRequests,
            ...(verified && watchEntries && injection?.method !== 'no-writer' && {
              writerAdoption: trialAdoptions.get(snapshot.trial.writerRequests) ?? { kind: 'unknown' },
            }),
            settlementRequests: snapshot.trial.settlementRequests?.map(step => step.deliveredTurn && step.deliveredTurn.turnId !== verified?.turnId
              ? { ...step, deliveredTurn: null } : step) }),
          errors: trialErrors(snapshot, settlement), leaks: trialLeaks(reply) });
        if (candidate) {
          await candidate.journal.received(rounds.at(-1), candidate.blocked ? undefined : verified.attempts);
          if (candidate.blocked) throw candidate.blocked;
          delete candidate.receipt;
          signal.throwIfAborted();
        }
        // AT blocks the next input in these states. Preserve this turn's evidence instead of
        // replacing it with a second, less specific SETTLEMENT_NOT_COMMITTED error.
        if (settlement?.stateCommitted === false || settlement?.code === 'SETTLEMENT_ARCHIVE_PENDING' || candidate && settlement?.partial) {
          stopped = { reason: 'settlement', round: rounds.length, remainingPrompts: prompts.length - rounds.length };
          break;
        }
      }
      const last = await invoke('workshopTrialRead', { trialId, request: { runtimeId: trialEngine,
        workId: opened.workId, sessionId: opened.sessionId } });
      result = { isolated: true, engine: trialEngine, source: { runtimeId, workId }, sourceRevision: opened.trial.sourceRevision,
        mode: 'engine', opening: { ...(openingIndex !== undefined && { index: openingIndex }),
          messages: trialMessages(opened).length, errors: trialErrors(opened) },
        modelSelection: route, rounds, ...(stopped && { stopped }), injection: last?.trial?.injection ?? null,
        totals: { rounds: rounds.length, injectedEntries: rounds.reduce((sum, row) => sum + (row.injection?.injectedCount ?? 0), 0),
          errors: rounds.reduce((sum, row) => sum + row.errors.length, 0), leaks: rounds.reduce((sum, row) => sum + row.leaks.length, 0) } };
    } catch (error) { failure = error; }
    // Closing must not hide the real trial failure; on success its own error is the one to report.
    if (opened) {
      try { await invoke('workshopTrialClose', { trialId: opened.trial.id, request: { runtimeId: trialEngine,
        workId: opened.workId, sessionId: opened.sessionId } }); }
      catch (error) { if (failure) failure.closeError = error; else failure = error; }
    }
    if (candidate?.blocked) throw candidate.blocked;
    if (savedTrial?.blocked) throw savedTrial.blocked;
    if (failure) throw failure;
    return result;
  };
}

const novelRuntime = 'cooperative-rp-runtime';
async function openNovelTrial({ root, workspaceId, model, novel, source, expectedRevision, atRevision, assertAccess }) {
  const { buildNovelTrialWork } = await import('./rph-0.2-novel-work.mjs');
  const approved = await novel.readApproved({ projectId: source.workId, expectedRevision, atRevision });
  const id = 'trial-' + randomUUID();
  const work = buildNovelTrialWork({ approved, trialId: id });
  const dataRoot = await checkedPath(join(root, id));
  const path = join(dataRoot, 'work.json');
  assertAccess(source);
  await mkdir(root, { recursive: true });
  await mkdir(dataRoot, { mode: 0o700 });
  await writeFile(path, JSON.stringify(work), { flag: 'wx', mode: 0o600 });
  let active, closing = false;
  const trialModel = { ...model, transport: { async run(input) {
    assertAccess(source);
    const signal = AbortSignal.any([input.signal, active?.controller.signal].filter(Boolean));
    signal.throwIfAborted();
    let result;
    try { result = await model.transport.run({ ...input, signal, llmRetry: { ...input.llmRetry, maxRetries: 0 } }); }
    catch (error) {
      signal.throwIfAborted();
      if (isEmptyModelResponse(error) && isRetryableLlmError(error))
        throw hostError('MODEL_EMPTY_RESPONSE', '试问模型未返回内容');
      throw hostError('NOVEL_TRIAL_MODEL', '试问模型调用未完成，请检查模型连接后再试');
    }
    signal.throwIfAborted();
    assertAccess(source);
    return result;
  } } };
  const host = createLwPackageHost02({ dataRoot, workspaceId, packages: [], model: trialModel, isolateNovelTrial: true,
    modelConfigRoot: novel.modelConfigRoot, engineConfigService: novel.engineConfigService });
  const scope = { runtimeId: novelRuntime, workId: id, sessionId: id };
  const visible = snapshot => {
    assertAccess(source);
    return { ...scope, turnCount: snapshot.turnCount,
      messages: snapshot.messages.filter(m => ['user', 'assistant'].includes(m.role))
        .map(({ role, text, turnNumber }) => ({ role, text, turnNumber })) };
  };
  let opening;
  try {
    const pkg = host.registerPackage(path);
    if (!pkg.lintOk || pkg.workId !== id || pkg.uiMode !== 'none')
      throw hostError('NOVEL_PACKAGE', '选段试玩包未通过纯文字作品校验');
    opening = visible(await host.open(scope));
  } catch (error) { await host.close(); throw error; }
  const row = { id, source, engine: novelRuntime, sessionId: id, revision: approved.revision, requests: new Map() };
  row.host = {
    async read() { return { ...visible(await host.snapshot(scope)), chronicler: row.chronicler }; },
    async send({ text, requestId }) {
      if (closing || active) throw hostError('TURN_BUSY', '前一轮仍在处理或试玩已关闭');
      const controller = new AbortController();
      const { signal } = controller;
      const done = Promise.withResolvers();
      active = { requestId, controller, done: done.promise };
      try {
        const modelSelection = await novel.main();
        signal.throwIfAborted();
        assertAccess(source);
        const result = await novel.runAgentRound(requestId, () => host.send({ ...scope, text, requestId, modelSelection, signal }));
        // A committed reply remains readable even if the post-turn notes failed.
        const notes = await result.chronicler;
        row.chronicler = { status: notes.status };
        return { ...visible(result), chronicler: row.chronicler };
      } finally { active = undefined; done.resolve(); }
    },
    async cancel({ runId }) {
      if (active && active.requestId === required(runId, 'runId')) active.controller.abort();
      return visible(await host.snapshot(scope));
    },
    async close() {
      closing = true;
      active?.controller.abort(); await active?.done;
      try { await host.closeSession(scope); } finally { await host.close(); }
    },
  };
  return { row, opening };
}

/** Separate host, library and persistence; formal session owners are never called. */
export function createWorkshopTrialService({ root, workspaceId, readSource, readApprovedAtPack, model, assertAccess, identityFor, novel,
  runtime, isGranted = () => false, readReplayCheckpoint, replayControls }) {
  const replay = readReplayCheckpoint && createAtReplay({ root, workspaceId, readSource, assertAccess,
    readReplayCheckpoint, controls: replayControls });
  const trials = new Map();
  const own = (id,candidate) => {
    const row = trials.get(id);
    if (!row || row.candidate !== candidate) throw hostError('WORKSHOP_TRIAL_MISSING', '试玩已关闭，请从当前草稿重新开启');
    assertAccess(row.source); return row;
  };
  const project = (row, snapshot) => ({ ...snapshot, ...(row.identity ? { cardUiIdentity: row.identity } : {}), trial: { id: row.id, isolated: true,
    source: row.source, engine: row.engine, sourceRevision: row.revision, ...(row.engine === novelRuntime ? {} : {
      worldbookCount: row.worldbookCount, injection: writerInjection(row.recording, row.card, row.pack) }) } });
  const ownCard = identity => {
    const row = own(identity.workId);
    if (!row.access || !isDeepStrictEqual(identity, row.identity))
      throw hostError('WORKSHOP_TRIAL_SCOPE', '逐卡身份与当前试玩不一致');
    return row;
  };
  const service = {
    ...(replay && { compareAtReplay: replay.compare }),
    has(workId) { return trials.has(workId); },
    isTrialCard(card) {
      return trials.has(card?.workId) || card?.cardRevision?.startsWith?.('workshop-trial-') ||
        (card?.runtimeId === 'agent-tavern' && /^trial-[a-f0-9-]{36}$/.test(card.workId) && io.existsSync(join(root, card.workId)));
    },
    ports(input) {
      if (!trials.has(input?.workId)) return;
      const row = own(input.workId), scope = row.binding?.scope;
      if (!row.ports || !scope || input.runtimeId !== row.engine ||
          ['workspaceId', 'sessionId', 'branchId'].some(k => input[k] !== undefined && input[k] !== scope[k]))
        throw hostError('WORKSHOP_TRIAL_SCOPE', '请从当前试玩打开这项操作');
      return row.ports;
    },
    async capabilities(method, input) {
      const row = ownCard(input.card);
      const receipt = await row.access.invoke(method, input);
      if (method === 'decide' || method === 'revoke') await row.ports.refresh?.();
      ownCard(input.card);
      return receipt;
    },
    async refreshSandbox(config) {
      await Promise.all([...trials.values()].map(row => {
        row.access?.gate.configure(config);
        return row.ports?.refresh?.();
      }));
    },
    resourceBinding(card) {
      const row = ownCard(card);
      return { card: row.identity, gate: row.access.gate, signal: row.resources.signal,
        persistenceRoot: row.persistenceRoot, readPlay: row.ports.readResourceView,
        ...(row.pack && { work: { pack: row.pack, history: [] } }) };
    },
    loadPanelResource(input) { return ownCard(input.card).ports.panelResources.load(input); },
    async readPlay(input) {
      service.ports(input);
      const row = own(input.workId);
      return project(row, await row.host.read(input));
    },
    async invoke(method, input, { signal, watchHud, watchEntries, candidate, savedTrial, observeTrialState } = {}) {
      if (method === 'workshopTrialOpen') {
        fields(input?.source, ['runtimeId', 'workId']);
        const engine = input.engine ?? input.source.runtimeId;
        if (novel && input.source.runtimeId === novelRuntime && engine === novelRuntime) {
          fields(input, ['source', 'expectedRevision', 'atRevision']);
          const { row, opening } = await openNovelTrial({ root, workspaceId, model, novel, assertAccess,
            source: { ...input.source }, expectedRevision: input.expectedRevision, atRevision: input.atRevision });
          trials.set(row.id, row);
          return project(row, opening);
        }
        fields(input, ['source', 'engine', 'expectedRevision', 'expectedSourceRevision', 'openingIndex']);
        if (!['sillytavern', 'agent-tavern'].includes(input.source.runtimeId) || !['sillytavern', 'agent-tavern'].includes(engine))
          throw hostError('WORKSHOP_TRIAL_RUNTIME', '隔离试玩支持传统角色卡和 Agent-Tavern');
        assertAccess(input.source);
        const saved = await readSource(input.source, savedTrial ? { includePng:false } : undefined), id = 'trial-' + randomUUID();
        if (candidate) await candidate.verify(saved);
        if (savedTrial) await savedTrial.check(saved);
        const current = candidate ? { ...saved, card:candidate.card, draftOnly:true } : saved;
        if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision)
          throw hostError('WORKSHOP_COPY_STALE', '草稿已变化，请重新核对后试玩');
        if (input.expectedSourceRevision !== undefined && (current.sourceChanged || input.expectedSourceRevision !== current.sourceRevision))
          throw hostError('NATIVE_EDIT_CONFLICT', '正式作品已变化，请重新核对后试玩');
        if (input.openingIndex !== undefined && (!Number.isSafeInteger(input.openingIndex) || input.openingIndex < 0))
          throw Object.assign(hostError('WORKSHOP_TRIAL_INPUT', '请选择草稿中的有效开场'), { recoverableTool: true });
        const hudKeys = watchHud === undefined ? undefined : checkedHudKeys(current.card, input.source.runtimeId, engine, watchHud, input.openingIndex);
        const ruleWatch = watchEntries === undefined ? undefined : watchTrialRules(current.card, input.source.runtimeId, engine, watchEntries);
        if (input.source.runtimeId === 'agent-tavern' && engine !== 'agent-tavern')
          throw hostError('WORKSHOP_TRIAL_RUNTIME', 'AT 原生草稿请使用 Agent-Tavern 试玩');
        const supplied = runtime?.playModel ?? model;
        const transport = candidate ? candidate.binding.transport : supplied?.transport;
        const guarded = candidate ?? savedTrial;
        const combine = request => !signal ? request : { ...request, signal: request.signal ? AbortSignal.any([signal, request.signal]) : signal };
        const trialModel = !signal && !ruleWatch && !guarded ? supplied : { ...supplied, transport: { ...transport,
          run(request) {
            if (guarded) return guarded.dispatch(combine(request)).then(input => {
              ruleWatch?.observe(input);
              return transport.run(input);
            }).catch(error => trialCallFailure(guarded,error));
            ruleWatch?.observe(request);
            return transport.run(combine(request));
          },
          ...(transport.stream && { stream: guarded ? async function* (request) {
            const input = await guarded.dispatch(combine(request));
            ruleWatch?.observe(input);
            try { yield* transport.stream(input); }
            catch (error) { trialCallFailure(guarded,error); }
          } : request => {
            ruleWatch?.observe(request);
            return transport.stream(combine(request));
          } }) } };
        const dataRoot = await checkedPath(join(root, id)); await mkdir(dataRoot, { recursive: true });
        const persistenceRoot = join(dataRoot, 'rph-0.2');
        const row = { id, persistenceRoot, resources: new AbortController(), source: { ...input.source }, engine, candidate,
          revision: current.revision, card: current.card, recording: { writerCalls: 0, settlementCalls: 0 }, ruleWatch,
          worldbookCount: current.card.data?.character_book?.entries?.length ?? current.card.stCompatibility?.worldbook?.entries?.length ?? current.card.worldbook?.length ?? 0 };
        const source = current.draftOnly ? { workspaceId, ...input.source, cardRevision: `workshop-${current.revision}` }
          : await identityFor?.(input.source, current);
        const live = () => trials.get(row.id) === row && !row.resources.signal.aborted;
        let owner, grants, writerVision;
        const bind = async cardRevision => {
          row.identity = { workspaceId, runtimeId: engine, workId: row.id, cardRevision };
          row.access = await runtime?.openTrial?.(row.identity, source);
          return row.access?.gate ?? { isGranted: (_card, capability) => isGranted(source, capability) };
        };
        try {
          if (engine === 'agent-tavern') {
            let naturalOwners;
            // The library accepts both a raw AT pack and its backup envelope.
            // A saved draft is not itself evidence of an intake grant.
            const fromAt = input.source.runtimeId === 'agent-tavern';
            const native = current.card.format === PACK_FORMAT ? current.card
              : current.card.packFormat === CARD_FORMAT ? current.card.pack : undefined;
            const mainModel = native?.authorState?.protocol === 'mainModel';
            if (mainModel || fromAt && (current.card.naturalOwners || native?.authorState?.enabled && readApprovedAtPack)) {
              assertAccess(input.source);
              const original = fromAt && readApprovedAtPack?.(input.source.workId);
              if (!original) throw hostError('AT_RULES_APPROVAL', mainModel
                ? '请先核对来源作品的主笔单表授权。' : '无法读取正式作品中的人物归属授权');
              const candidate = normalizePack(native ?? current.card);
              validateRuleAdoption(candidate, original);
              naturalOwners = candidate.naturalOwners;
            }
            const library = createAgentTavernCardLibrary({ directory: join(dataRoot, 'native', 'agent-tavern-cards') });
            const work = library.importCard({ input: current.card, runtimeId: 'agent-tavern', workId: id, naturalOwners });
            row.pack = work.pack;
            const gate = await bind(work.pack.version);
            const backend = recordingAtBackend(runtime?.atBackendFor ? runtime.atBackendFor(trialModel)
              : createAgentTavernModelBackend02({ dataRoot, model: trialModel, compactRuleBudget: true }), row.recording, ruleWatch);
            const options = runtime?.atOptions ?? { pluginsEnabled: false };
            row.refreshPreferences = trialPreferences(persistenceRoot,
              candidate ? () => candidate.models.playPreferences : runtime?.readPreferences);
            // Only a saved draft may borrow the market. A grant can change between
            // verification and opening the engine: never attach it to an unapproved draft.
            const market = options.pluginMarketFactory;
            owner = await createAgentTavernHost02({ ...options, dataRoot, workspaceId, packs: [], trialHudKeys: hudKeys, observeTrialState,
              engineConfigFor: candidate ? candidate.binding.engineConfigFor : options.engineConfigFor ?? runtime?.readConfig,
              ...(candidate ? { writingPresets:candidate.binding.writingPresets, pluginsEnabled:false,
                pluginMarketFactory:undefined, playResearch:undefined }
                : market && { pluginMarketFactory: async args => ({ ...await market(args), async close() {} }) }),
              restoredWorks: [{ workId: id, work: work.pack, directory: work.directory }], cardLibrary: library, backend });
            owner.bindCardCapabilityGate(gate);
            writerVision = !!backend.resolveWriterSelection;
          } else {
            const charactersRoot = join(dataRoot, 'native', 'sillytavern', 'characters');
            await mkdir(charactersRoot, { recursive: true });
            row.importer = createCardImporter02({ root: join(persistenceRoot, 'card-imports'), stCharactersRoot: charactersRoot, assertAccess: () => true });
            const imported = await row.importer.invoke('import', { format: 'json', runtimeId: 'sillytavern', payload: current.card });
            row.id = imported.workId;
            row.requests = new Map();
            const gate = await bind('workshop-trial-' + current.revision);
            const options = runtime?.stOptions ?? {};
            const originals = createDiskOriginalReader({ stCharactersRoot: charactersRoot });
            const managing = new Set();
            const engineConfigFor = options.engineConfigFor ?? runtime?.readStConfig;
            const st = await createStPlayBinding({ ...options, dataRoot, workspaceId, originals, managing,
              engineConfigFor: savedTrial ? savedTrial.bindStConfig(engineConfigFor, options.engineConfigFor ?? runtime?.readConfig) : engineConfigFor,
              personaFor: options.personaFor ?? runtime?.readPersona,
              cardIdentityFor: () => row.identity,
              definitions: createStDefinitionStore({ persistenceRoot, charactersRoot, readOriginal: originals }),
              sourceVersionFor: ({ workId }) => stPlaySourceVersion({ workId, charactersRoot, persistenceRoot }),
              deniedOnOpen: source ? await runtime?.sourceDenials?.(source) : undefined,
              stShellModel: recordingStModel(runtime?.stModelFor ? runtime.stModelFor(trialModel)
                : createStShellModel02({ model: trialModel }), row.recording),
              scriptGrants: runtime?.scriptGrantsFor?.(dataRoot),
              checkPlay(target) {
                if (!live() || target.workId !== row.id || managing.has(row.id))
                  throw hostError('WORKSHOP_TRIAL_SCOPE', '请重新读取本次试玩');
              } });
            st.bindGate(gate);
            owner = st.stShell;
            grants = st.grants;
          }
          assertAccess(row.source);
          row.host = bindTrialSession({ row, engine: owner, grants, runtime, isLive: live, writerVision });
          trials.set(row.id, row);
          const snapshot = await row.host.open({ runtimeId: engine, workId: row.id,
            ...(input.openingIndex !== undefined && { openingIndex: input.openingIndex }) });
          row.sessionId = snapshot.sessionId;
          const opened = project(row, snapshot);
          if (hudKeys) opened.trial.hudKeys = hudKeys;
          return opened;
        } catch (error) {
          trials.delete(row.id);
          try {
            if (row.host) await row.host.close();
            else { try { await owner?.close(); } finally { await row.access?.close(); } }
          } catch (closeError) { error.closeError = closeError; }
          // An invalid choice can be corrected in the same conversation. Other
          // INPUT_INVALID failures do not necessarily concern the opening.
          if (input.openingIndex !== undefined && !error.closeError && (error.code === 'CARD_OPENING_INDEX' ||
              (error.code === 'INPUT_INVALID' && input.openingIndex >= row.pack?.openings.length)))
            error.recoverableTool = true;
          throw error;
        }
      }
      fields(input, ['trialId', 'request']); const row = own(input.trialId,candidate), request = input.request ?? {};
      if (request.workId !== row.id || request.sessionId !== row.sessionId || request.runtimeId !== row.engine ||
          row.binding && request.branchId !== undefined && request.branchId !== row.binding.scope.branchId)
        throw hostError('WORKSHOP_TRIAL_SCOPE', '试玩操作与隔离会话不一致');
      if (row.engine === novelRuntime) {
        const keys = ['runtimeId', 'workId', 'sessionId'];
        if (method === 'workshopTrialSubmit') {
          fields(request, [...keys, 'requestId', 'text']);
          required(request.requestId, 'requestId'); required(request.text, 'text');
        } else fields(request, [...keys, 'requestId', 'runId']);
      }
      if (method === 'workshopTrialClose') {
        trials.delete(row.id);
        await row.host.close();
        return { closed: true, isolated: true };
      }
      const operation = { workshopTrialRead: 'read', workshopTrialSubmit: 'send', workshopTrialAction: 'action', workshopTrialCancel: 'cancel' }[method];
      if (!operation || typeof row.host[operation] !== 'function') throw hostError('WORKSHOP_TRIAL_OPERATION', '当前试玩宿主未支持此操作');
      // AT already owns request receipts. ST trial sessions are ephemeral; a closed trial
      // cannot be recovered by replaying the input against another draft or a formal save.
      const id = request.requestId;
      if (!row.requests || !id || !['read', 'send', 'action'].includes(operation)) {
        const result = project(row, await row.host[operation](request));
        if (row.ruleWatch && operation === 'send') Object.assign(result.trial, row.ruleWatch.take());
        return result;
      }
      if (operation === 'read') {
        const snapshot = await row.host.read(request);
        const durable = snapshot.requestOutcome;
        const requestOutcome = durable?.state === 'terminal' && durable.requestId === id ? durable
          : row.requests.get(id) ?? durable ?? { requestId: id, state: 'not-accepted' };
        return project(row, { ...snapshot, requestOutcome });
      }
      if (row.requests.has(id)) throw hostError('PLAY_REQUEST_INVALID', '该试玩请求已受理，请按原请求 ID 查询结果');
      row.requests.set(id, { requestId: id, state: 'accepted', runId: id });
      let snapshot;
      try { snapshot = await row.host[operation](request); }
      catch (error) {
        const cancelled = error.name === 'AbortError' || error.code === 'ST_GENERATION_CANCELLED'
          || row.engine === novelRuntime && error.code === 'ABORTED';
        row.requests.set(id, error.unknown || ['unknown', 'saved'].includes(error.saveState) ? { requestId: id, state: 'unknown' } : {
          requestId: id, state: 'terminal', outcome: cancelled ? 'cancelled' : 'failed', error: { code: error.code } });
        throw error;
      }
      const requestOutcome = { requestId: id, state: 'terminal', outcome: 'completed' };
      row.requests.set(id, requestOutcome);
      return project(row, { ...snapshot, requestOutcome });
    },
    async retire() {
      await Promise.all([replay?.retire(), ...[...trials.values()].map(row => { row.resources?.abort(); return row.host.close(); })]);
      trials.clear();
    },
  };
  return Object.freeze(service);
}

const fail = (code, message) => { throw hostError(code, message); };
const draftFields = session => Object.fromEntries(session.getState().registry.map(row => [row.fieldId, row.currentValue]));
const asChanges = rows => rows.map(({ id, value }) => ({ op: 'set-value', fieldId: id, value }));

/** A new author package, not a copy of a runtime or an imported library card. */
export function createDshDraftWorkshop({ root, principal, workspaceId = null, assertAccess, approve, readPermission, runAgentRound, getBridge, cardWorkshop, registerAgentSession, unregisterAgentSession }) {
  let closeGoals, readAuthorSeed;
  root = absoluteRoot(root); const projects = new Map(); let stopping = false;
  const own = id => {
    const row = projects.get(required(id, 'projectId'));
    assertAccess('workshop', { runtimeId: row?.runtimeId ?? 'dsh-tavern', workId: id });
    if (!row || row.owner !== principal()) fail('CREATOR_PROJECT_FORBIDDEN', '项目不属于当前认证连接');
    if (row.closed || stopping) fail('CREATOR_PROJECT_CLOSED', '项目已经关闭或正在排空');
    return row;
  };
  const validate = input => {
    fields(input, ['summary', 'changes']); required(input.summary, 'summary');
    if (!Array.isArray(input.changes) || !input.changes.length) fail('CREATOR_INPUT_INVALID', '请提供非空草稿修改');
    const ids = new Set();
    for (const change of input.changes) {
      fields(change, ['id', 'value', 'comment']);
      if (Object.hasOwn(change, 'comment') && typeof change.comment !== 'string')
        fail('CREATOR_INPUT_INVALID', '字段修改说明 comment 须为字符串');
      if (!DSH_NEW_DRAFT_FIELDS.includes(change.id) || typeof change.value !== 'string' || ids.has(change.id))
        fail('CREATOR_INPUT_INVALID', '只接受六项声明字段的文本改稿');
      ids.add(change.id);
    }
  };
  const stage = async (row, input) => {
    validate(input);
    const previous = row.session.getState().proposal;
    if (previous) await row.session.reject(previous.binding, '由同一草稿的新提案替代');
    const proposal = await row.session.propose({ mode: 'author', authorInput: input.summary,
      targetSelection: input.changes.map(change => change.id), changes: asChanges(input.changes) });
    row.lastProposal = proposal; return proposal;
  };
  const result = row => ({ projectId: row.id, title: draftFields(row.session).name || '新建作品草稿',
    isBlank: true, draftOnly: true, state: row.session.getState(), checkpoint: row.session.getState().checkpoint });
  const port = row => Object.freeze({
    isCurrent: () => !row.closed && !stopping,
    readCard: () => { own(row.id); return { fields: draftFields(row.session), revision: row.session.getState().version, draftOnly: true }; },
    validateChanges: input => {
      own(row.id); validate(input);
      if (row.allowedFields && input.changes.some(change => !row.allowedFields.includes(change.id)))
        fail('CREATOR_INPUT_INVALID', '模型修改超出作者本次选择的字段');
    },
    async applyChanges(input) {
      own(row.id); validate(input);
      if (row.mutating) fail('CREATOR_PROJECT_BUSY', '同一草稿已有字段写入');
      row.mutating = true;
      try {
        const proposal = row.session.getState().proposal;
        const same = proposal && isDeepStrictEqual(proposal.changes, asChanges(input.changes));
        const selected = same ? proposal : await stage(row, input);
        const receipt = await row.session.confirm(selected.binding);
        row.lastProposal = selected; row.lastCommit = receipt;
        return { draftOnly: true, draftVersion: row.session.getState().version };
      } finally { row.mutating = false; }
    },
    createDraft() { fail('CREATOR_PROJECT_BUSY', '此会话已经有独立草稿包，不能隐式再建或替换'); },
  });
  const guard = async (row, fn) => {
    if (row.task || row.mutating) fail('CREATOR_PROJECT_BUSY', '同一项目已有制作操作');
    const task = Promise.resolve().then(fn); row.task = task;
    try { return await task; } finally { row.autoRun = undefined; row.task = null; }
  };
  const guidedRoot = join(root, 'guided-cards');
  const guidedId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const opening = new Map();
  const trialTarget = (targetRuntime, code = 'CREATOR_DIALOGUE_STORAGE') => {
    if (targetRuntime === undefined) return {};
    if (!['agent-tavern', 'sillytavern'].includes(targetRuntime)) fail(code, '引导草稿的试玩目标无效');
    return { targetRuntime };
  };
  const openCard = async (id, { guided, restore = false, targetRuntime }) => {
    const owner = principal(), scope = { runtimeId: 'sillytavern', workId: id };
    assertAccess('workshop', scope);
    const file = guided && createAtomicJsonFile({ file: await checkedPath(join(guidedRoot, `${id}.json`)) });
    const record = restore ? await file.read() : undefined;
    if (restore && (!record || record.workspaceId !== workspaceId || record.closed)) return;
    if (record && (record.schema !== 'guided-card@1' || record.projectId !== id || record.runtimeId !== scope.runtimeId ||
      !Number.isSafeInteger(record.revision) || record.revision < 0 || !Number.isSafeInteger(record.sequence) || record.sequence < 0 ||
      !Array.isArray(record.messages) || record.messages.some(item => !['user', 'assistant'].includes(item?.role) || typeof item.text !== 'string') ||
      !record.brief?.decisions || typeof record.brief.confirmed !== 'boolean' || typeof record.brief.canEditManually !== 'boolean' ||
      record.brief.userMessages !== undefined && (!Array.isArray(record.brief.userMessages) || record.brief.userMessages.some(text => typeof text !== 'string'))))
      fail('CREATOR_DIALOGUE_STORAGE', '引导记录与当前项目不符，保留原稿并核对制作记录');
    const target = restore ? trialTarget(record.targetRuntime) : trialTarget(targetRuntime, 'HOST_02_INPUT');
    const row = { id, owner, runtimeId: scope.runtimeId, ...target, file, closed: false, task: null, history: record?.messages ?? [],
      sequence: record?.sequence ?? 0, savedApproval: record?.savedApproval };
    // Both the desktop agents.run/approve route and the guided workbench use this port.
    const progress = async ({ source, messages, text, proposalCount, savedApproval, playStyleHistory }) => {
      if (principal() !== owner || row.closed) fail('CREATOR_PROJECT_FORBIDDEN', '项目不属于当前认证连接');
      assertAccess('workshop', scope);
      const user = messages?.findLast(item => item.role === 'user');
      const history = user ? [...row.history, user, { role: 'assistant', text }] : row.history;
      const sequence = row.sequence + (user ? 1 : 0);
      const { decisions, confirmed, variableMode, userMessages, canEditManually } = source.authoring;
      const value = { schema: 'guided-card@1', projectId: id, runtimeId: scope.runtimeId, workspaceId, ...target,
        revision: source.revision, sequence, messages: history,
        savedApproval: source.guided ? source.guided.savedApproval : savedApproval ?? row.savedApproval,
        title: source.card.data.name || decisions.topic?.slice(0, 32) || '新建角色卡', updatedAt: Date.now(),
        brief: { decisions, confirmed, variableMode, userMessages, canEditManually, ...(playStyleHistory && { playStyleHistory }) } };
      try {
        await file.change(previous => {
          if (previous && (previous.closed || previous.workspaceId !== workspaceId || previous.projectId !== id || previous.sequence !== row.sequence ||
            previous.targetRuntime !== row.targetRuntime || previous.revision > source.revision))
            fail('CHECKPOINT_STALE', '制作记录已改变，请重新打开当前项目');
          return { value };
        });
      } catch (cause) {
        throw Object.assign(hostError('CREATOR_DIALOGUE_STORAGE', '制作进度未保存，请核对已提交的草稿版本，不要重复确认'), { unknown: true, cause });
      }
      // A historical reply can still ask for approval long after the proposal is gone.
      const lastText = user && proposalCount === 0 ? text : undefined;
      Object.assign(row, { history, sequence, lastText, savedApproval: value.savedApproval });
    };
    // Only this inbox follows the guided project across sessions; other harness state stays session-scoped.
    const interactions = guided ? createInteractionStore({ root: join(guidedRoot, id) }) : undefined;
    if (interactions) await checkedPath(interactions.file);
    const restored = record ? { ...record.brief, revision: record.revision,
      answeredQuestions: workshopQuestions(await interactions.list()).answeredQuestions } : undefined;
    row.port = cardWorkshop.createBlankDraftPort(scope, { isCurrent: () => {
      if (owner !== principal() || row.closed || stopping) return false;
      assertAccess('workshop', scope);
      return true;
    },
      guided, ...(guided ? { restored, interactions, onProgress: progress,
        readGuidedHistory: () => row.history.map(({ role, text }) => ({ role, text })) } : {}) });
    try {
      const source = await row.port.readSource();
      if (record && source.revision < record.revision) fail('CHECKPOINT_STALE', '已记录的草稿版本缺失，请核对项目文件');
      if (guided && !restore) await progress({ source });
      row.agent = (await getBridge().conversationAgents.open({ kind: 'workshop', ...scope })).sessionId;
      registerAgentSession?.(row.agent, owner);
      projects.set(id, row);
      return row;
    } catch (error) {
      row.closed = true;
      if (row.agent) { unregisterAgentSession?.(row.agent); await getBridge().conversationAgents.close({ sessionId: row.agent }); }
      throw error;
    }
  };
  const restoreCard = async id => {
    if (!cardWorkshop || typeof id !== 'string' || !guidedId.test(id) || projects.has(id)) return;
    if (opening.has(id)) return opening.get(id);
    const task = openCard(id, { guided: true, restore: true });
    opening.set(id, task);
    try { await task; } finally { opening.delete(id); }
  };
  const canListCard = projectId => {
    const row = projects.get(projectId);
    if (row && (row.closed || row.owner !== principal())) return false;
    const scope = { runtimeId: 'sillytavern', workId: projectId };
    try {
      return assertAccess('workshop', scope) !== false && assertAccess('original-read-export', scope) !== false &&
        assertAccess('agents', { kind: 'workshop', ...scope }) !== false;
    } catch (error) {
      if (error.code === 'HOST_02_ACCESS') return false;
      throw error;
    }
  };
  const restoreProjects = async summaries => {
    const rows = [];
    let files;
    try { files = await readdir(await checkedPath(guidedRoot)); }
    catch (error) { if (error.code === 'ENOENT') return rows; throw error; }
    for (const name of files) {
      const projectId = name.slice(0, -5);
      if (!name.endsWith('.json') || !guidedId.test(projectId) || !canListCard(projectId)) continue;
      if (!summaries) { await restoreCard(projectId); continue; }
      const runtimeId = 'sillytavern';
      const record = await createAtomicJsonFile({ file: await checkedPath(join(guidedRoot, name)) }).read();
      if (record?.workspaceId !== workspaceId || record.closed) continue;
      if (record.schema !== 'guided-card@1' || record.projectId !== projectId || record.runtimeId !== runtimeId)
        fail('CREATOR_DIALOGUE_STORAGE', '引导记录与当前项目不符，请核对制作记录');
      rows.push({ runtimeId, projectId, ...trialTarget(record.targetRuntime), title: record.title, updatedAt: record.updatedAt });
    }
    return rows.sort((a, b) => b.updatedAt - a.updatedAt);
  };
  // The conversation can run directly through agents.run, outside the project guard.
  const activity = (row, pending) => ({ busy: Boolean(row.task || row.mutating || pending.busy),
    blocked: row.unknown === true || pending.blocked === true });
  const cardState = async (row, { includeActivity = false } = {}) => {
    const source = await row.port.readSource();
    // The working-copy transaction may have committed before the dialogue record was written.
    const savedApproval = source.guided ? source.guided.savedApproval : row.savedApproval;
    const lastUndo = source.guided?.lastUndo;
    const pending = await getBridge().conversationAgents.pendingProposals({ sessionId: row.agent });
    const proposal = pending.proposals.at(-1);
    const binding = proposal ? { projectId: row.id, proposalId: proposal.proposalId, revision: proposal.revision } : undefined;
    return { projectId: row.id, sessionId: row.agent, runtimeId: 'sillytavern', ...trialTarget(row.targetRuntime),
      ...(includeActivity && activity(row, pending)),
      title: source.card.data.name || source.authoring.decisions.topic?.slice(0, 32) || '新建角色卡',
      isBlank: source.revision === 0 || (row.port.isGuidedCard && !source.authoring.canEditManually && source.generation.step === 1),
      draftOnly: true, card: source.card,
      complete: source.generation.complete && source.authoring.canEditManually, generation: source.generation, authoring: source.authoring,
      state: { version: source.revision, checkpoint: { projectId: row.id, revision: source.revision },
        ...(savedApproval ? { savedApproval: structuredClone(savedApproval) } : {}),
        ...(lastUndo?.revision === source.revision && { lastUndo: structuredClone(lastUndo) }),
        ...(proposal ? { proposal: { ...proposal, binding } } : {}) },
      ...(proposal ? { proposal: { ...proposal, binding } } : {}) };
  };
  const readGuide = async (row, input) => {
    fields(input, ['projectId']);
    const { conversationAgents, agentOwner } = getBridge();
    const source = await row.port.readSource();
    const questions = workshopQuestions((await conversationAgents.listInteractions({ sessionId: row.agent })).interactions);
    const pending = await conversationAgents.pendingProposals({ sessionId: row.agent });
    const status = activity(row, pending);
    const autoDraft = row.autoRun ? { proposalId: row.autoRun.proposalId, revision: source.revision, running: true, progress: { ...row.autoRun.progress } }
      : !status.busy && !status.blocked && row.port.isGuidedCard && pending.permission === 'auto_draft' ? agentOwner.autoDraftOffer(row.agent, source, questions) : undefined;
    return { guide: { phase: source.authoring.phase, authoring: source.authoring, sequence: row.sequence,
      answeredQuestions: questions.answeredQuestions, pendingInteractions: questions.pendingInteractions,
      ...status, ...(autoDraft && { autoDraft }), drafted: !!pending.proposals.length,
      messages: structuredClone(row.history), sessionId: row.agent, proposals: pending.proposals, permission: pending.permission,
      ...(row.lastText ? { question: { id: 'turn-' + row.sequence, text: row.lastText } } : {}) } };
  };
  const newCardInvoke = (row, method, input) => guard(row, async () => {
    const agents = getBridge().conversationAgents;
    if (method === 'enterAuthorWorkbench') {
      fields(input, ['projectId', 'checkpoint']);
      const current = await cardState(row);
      if (!isDeepStrictEqual(current.state.checkpoint, input.checkpoint))
        fail('CHECKPOINT_STALE', '请读取当前新卡版本');
      return current;
    }
    if (method === 'setPermission') {
      fields(input, ['projectId', 'permission']); return agents.setPermission({ sessionId: row.agent, permission: input.permission });
    }
    if (method === 'runAutoDraft') {
      fields(input, ['projectId', 'sessionId', 'proposalId', 'modelSelection', 'maxRounds']);
      const { maxRounds = 4 } = input;
      if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > 4) fail('AGENT_GOAL_LIMIT', '自动制作上限须为 1–4 个内容块');
      const { projectId, sessionId, proposalId } = input;
      if (!row.port.isGuidedCard || sessionId !== row.agent || !proposalId || await approve({ projectId, sessionId, proposalId }) !== true)
        fail('AGENT_APPROVAL_REQUIRED', '请在本项目中核对当前简报并确认自动制作');
      const controller = new AbortController();
      const progress = { maxRounds, rounds: 0, step: null, title: null };
      row.autoRun = { proposalId, controller, progress };
      const result = await getBridge().agentOwner.runAutoDraft({ ...input, signal: controller.signal, runAgentRound, progress,
        readFinalState: () => cardState(row) });
      return { ...result, progress };
    }
    if (method === 'submitOpeningGuide') {
      fields(input, ['projectId', 'text', 'replyTo', 'modelSelection', 'references']);
      if ((await agents.pendingProposals({ sessionId: row.agent })).proposals.length)
        fail('CREATOR_PROJECT_BUSY', '请先核对并确认或拒绝当前新卡提案');
      const text = required(input.text, 'text'), requestId = randomUUID();
      const run = await runAgentRound(requestId, () => agents.run({ sessionId: row.agent, requestId,
        messages: [...row.history, { role: 'user', text }],
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        ...(input.references ? { references: input.references } : {}) }));
      row.modelSelection = input.modelSelection;
      if (!row.port.isGuidedCard) {
        row.sequence++; row.lastText = run.text; row.history.push({ role: 'user', text }, { role: 'assistant', text: run.text });
      }
      const current = await cardState(row);
      return current.proposal ? { kind: 'proposal', ...current }
        : { kind: 'question', question: { id: 'turn-' + row.sequence, text: run.text }, ...current };
    }
    if (['confirmAuthorWorkbench', 'rejectAuthorWorkbench'].includes(method)) {
      fields(input, method === 'confirmAuthorWorkbench' ? ['projectId', 'binding', 'requestId'] : ['projectId', 'binding', 'reason']);
      const current = await cardState(row);
      if (!current.proposal || !isDeepStrictEqual(input.binding, current.proposal.binding))
        fail('CHECKPOINT_STALE', '此操作不属于当前新卡提案');
      const proposalId = current.proposal.proposalId;
      if (method === 'rejectAuthorWorkbench') {
        await agents.reject({ sessionId: row.agent, proposalId }); return cardState(row);
      }
      if (await approve({ projectId: row.id, binding: input.binding, sessionId: row.agent, proposalId }) !== true)
        fail('AGENT_APPROVAL_REQUIRED', '必须由原用户动作确认同一新卡提案');
      const owner = getBridge().agentOwner;
      const revising = row.port.isGuidedCard && owner.isSavedBlockRevision(row.agent, proposalId);
      const token = await owner.issueApproval({ sessionId: row.agent, proposalId });
      const receipt = await agents.approve({ sessionId: row.agent, proposalId, ...token });
      const saved = await cardState(row);
      if (revising || ['workshop_milestone_checkpoint', 'rollback_workshop_milestone', 'approve_workshop_blueprint'].includes(current.proposal.tool))
        return { ...receipt, status: 'committed', ...saved };
      if (!saved.complete) {
        const requestId = randomUUID();
        const optional = saved.generation.optionalFields?.includes('alternateGreetings')
          ? '只写主开场即可；作者要多个开场时才附 alternateGreetings。'
          : saved.generation.optionalFields?.includes('uiTemplates')
            ? '用户已明确要状态栏时，本步还可提交 uiTemplates；先读对应技术分册。' : '';
        const text = `用户已确认上一块。继续制作第${saved.generation.step}步：${saved.generation.title}；必需提交 ${saved.generation.fields.join('/')}，不提交其他步骤字段。${optional}先读当前卡，沿用用户最初题材与已确认人设，返回本步 diff 等确认。`;
        const run = await runAgentRound(requestId, () => agents.run({ sessionId: row.agent, requestId,
          messages: [...row.history, { role: 'user', text }],
          ...(row.modelSelection ? { modelSelection: row.modelSelection } : {}) }));
        if (!row.port.isGuidedCard) {
          row.sequence++; row.lastText = run.text; row.history.push({ role: 'user', text }, { role: 'assistant', text: run.text });
        }
        return { ...receipt, status: 'committed', ...await cardState(row) };
      }
      return { ...receipt, status: 'committed', ...saved };
    }
    if (method === 'closeAuthorWorkbench') {
      fields(input, ['projectId', 'checkpoint']);
      const current = await cardState(row);
      if (!isDeepStrictEqual(current.state.checkpoint, input.checkpoint)) fail('CHECKPOINT_STALE', '请读取当前新卡版本');
      await agents.close({ sessionId: row.agent }); unregisterAgentSession?.(row.agent); row.closed = true;
      if (row.file) await row.file.change(previous => {
        if (!previous || previous.workspaceId !== workspaceId || previous.projectId !== row.id || previous.sequence !== row.sequence ||
          previous.targetRuntime !== row.targetRuntime || previous.revision > current.state.version)
          fail('CHECKPOINT_STALE', '制作记录已改变，请重新打开当前项目');
        return { value: { ...previous, closed: true } };
      });
      return { closed: true, state: current.state };
    }
    fail('CREATOR_CAPABILITY_UNAVAILABLE', '新卡请使用对话提交工具提案，再确认或拒绝');
  });
  const methods = Object.freeze(['bootstrap', 'createBlankWork', 'createGuidedBlankWork', 'listProjects', 'enterAuthorWorkbench',
    'authorWorkbenchGetState', 'readOpeningGuide', 'submitOpeningGuide', 'proposeAuthorWorkbench', 'reviseAuthorWorkbench',
    'confirmAuthorWorkbench', 'rejectAuthorWorkbench', 'closeAuthorWorkbench', 'setPermission', 'runAutoDraft', 'cancelAutoDraft']);
  return Object.freeze({ methods,
    authorRuntime: { workspaceId, registerClose(fn) { closeGoals = fn; }, runAgentRound, approve,
      bindDraftSource(read) { readAuthorSeed = read; } },
    getDraftPort(scope) {
      // The normal working-copy owner overlays later edits on this immutable source.
      // Agent edits use the regular editor, not the guided four-block generator.
      if (readAuthorSeed && ['sillytavern','agent-tavern'].includes(scope.runtimeId) && /^author-[a-f0-9-]{36}$/.test(scope.workId)) {
        const target = { runtimeId: scope.runtimeId, workId: scope.workId };
        return { isNewCard: true, readSource: () => readAuthorSeed(target), editor: cardWorkshop.getDraftPort(scope) };
      }
      const row = projects.get(scope.workId);
      if (!row || row.closed || scope.runtimeId !== (row.runtimeId ?? 'dsh-tavern')) return;
      own(row.id);
      return row.port;
    },
    async invoke(method, input) {
      if (!methods.includes(method) || stopping) fail('CREATOR_CAPABILITY_UNAVAILABLE', '此草稿操作未开放');
      if (method === 'bootstrap') {
        fields(input, []); assertAccess('workshop');
        return { runtimeIds: ['dsh-tavern', ...(cardWorkshop ? ['sillytavern'] : [])], capabilities: { createBlankWork: true, openingGuide: true,
          locateWork: false, modelProposal: true, publication: false } };
      }
      if (method === 'listProjects') {
        fields(input, ['runtimeId', 'summaries']); assertAccess('workshop');
        if (!['dsh-tavern', ...(cardWorkshop ? ['sillytavern'] : [])].includes(input.runtimeId)) fail('AGENT_RUNTIME_UNSUPPORTED', '此新作运行系统未接入');
        if (input.summaries === true && input.runtimeId === 'sillytavern') return { projects: await restoreProjects(true) };
        if (input.runtimeId === 'sillytavern') await restoreProjects(false);
        return { projects: await Promise.all([...projects.values()].filter(row => row.owner === principal() && !row.closed
          && (row.runtimeId ?? 'dsh-tavern') === input.runtimeId && (row.runtimeId !== 'sillytavern' || canListCard(row.id)))
          .map(row => row.runtimeId === 'sillytavern' ? cardState(row, { includeActivity: true }) : result(row))) };
      }
      if (['createBlankWork', 'createGuidedBlankWork'].includes(method)) {
        const guided = method === 'createGuidedBlankWork';
        fields(input, guided && input?.runtimeId === 'sillytavern' ? ['runtimeId', 'targetRuntime'] : ['runtimeId']);
        assertAccess('workshop');
        if (input.runtimeId === 'sillytavern' && cardWorkshop) {
          return cardState(await openCard(randomUUID(), { guided, targetRuntime: input.targetRuntime }));
        }
        if (input.runtimeId !== 'dsh-tavern') fail('AGENT_RUNTIME_UNSUPPORTED', '此新作包接点仅用于兼容作者底座');
        const id = randomUUID(), owner = principal();
        await checkedPath(root); await mkdir(root, { recursive: true });
        const packageRoot = join(root, id); await mkdir(packageRoot);
        const session = createCreatorProjectSession({ dataRoot: join(packageRoot, 'author'), ...dshBlankCreatorSource(),
          projectId: id, io, includeCurrentValues: true });
        const row = { id, owner, session, task: null, closed: false, history: [], sequence: 0,
          guided: method === 'createGuidedBlankWork', dialogue: createAtomicJsonFile({ file: join(packageRoot, 'dialogue.json') }) };
        row.port = port(row); projects.set(id, row);
        try {
          await createAtomicJsonFile({ file: join(packageRoot, 'package.json') }).change(() => ({
            value: { schema: 'rph-draft-work-package@0.2', runtimeId: 'dsh-tavern', projectId: id, draftOnly: true }, result: true }));
          row.agent = (await getBridge().conversationAgents.open({ kind: 'workshop', runtimeId: 'dsh-tavern', workId: id })).sessionId;
          registerAgentSession?.(row.agent, row.owner);
          await getBridge().conversationAgents.setPermission({ sessionId: row.agent, permission: await readPermission({ kind: 'workshop', runtimeId: 'dsh-tavern', workId: id }) });
          return result(row);
        } catch (error) {
          try { if (row.agent) { unregisterAgentSession?.(row.agent); await getBridge().conversationAgents.close({ sessionId: row.agent }); } }
          finally { await session.close(); row.closed = true; }
          throw error;
        }
      }
      await restoreCard(input?.projectId);
      const row = own(input?.projectId);
      if (method === 'cancelAutoDraft') {
        fields(input, ['projectId', 'sessionId', 'proposalId']);
        if (!row.autoRun || input.sessionId !== row.agent || input.proposalId !== row.autoRun.proposalId)
          fail('CHECKPOINT_STALE', '没有对应的自动制作任务');
        row.autoRun.controller.abort();
        return { cancelled: true };
      }
      if (row.runtimeId === 'sillytavern') {
        if (method === 'readOpeningGuide') return readGuide(row, input);
        if (method === 'authorWorkbenchGetState') { fields(input, ['projectId']); return cardState(row, { includeActivity: true }); }
        return newCardInvoke(row, method, input);
      }
      if (['authorWorkbenchGetState', 'enterAuthorWorkbench'].includes(method)) {
        fields(input, method === 'enterAuthorWorkbench' ? ['projectId', 'checkpoint'] : ['projectId']);
        if (method === 'enterAuthorWorkbench' && !isDeepStrictEqual(input.checkpoint, row.session.getState().checkpoint)) fail('CHECKPOINT_STALE', '请读取当前草稿版本');
        return result(row);
      }
      if (method === 'readOpeningGuide') {
        fields(input, ['projectId']); const pending = await getBridge().conversationAgents.pendingProposals({ sessionId: row.agent });
        return { guide: { phase: 'draft', sequence: row.sequence, ...activity(row, pending),
          drafted: !!row.session.getState().proposal, messages: structuredClone(row.history),
          ...(row.lastText ? { question: { id: 'turn-' + row.sequence, text: row.lastText } } : {}),
          persistedAuthorInputs: row.history.filter(message => message.role === 'user'), permission: pending.permission } };
      }
      return guard(row, async () => {
        if (method === 'setPermission') {
          fields(input, ['projectId', 'permission']);
          return getBridge().conversationAgents.setPermission({ sessionId: row.agent, permission: input.permission });
        }
        if (method === 'submitOpeningGuide' || method === 'proposeAuthorWorkbench' && input.mode === 'model') {
          fields(input, method === 'submitOpeningGuide' ? ['projectId', 'text', 'replyTo', 'modelSelection', 'references']
            : ['projectId', 'mode', 'authorInput', 'targetSelection', 'modelSelection']);
          const text = required(input.text ?? input.authorInput, 'text');
          if (row.unknown || row.pending) fail('CREATOR_PROJECT_BUSY', '请核对并确认或拒绝当前提案，不重复请求模型');
          if (method === 'proposeAuthorWorkbench' && (!Array.isArray(input.targetSelection) || !input.targetSelection.length
            || input.targetSelection.some(id => !DSH_NEW_DRAFT_FIELDS.includes(id)))) fail('CREATOR_INPUT_INVALID', '请选择合法模型目标字段');
          row.allowedFields = method === 'proposeAuthorWorkbench' ? input.targetSelection : null;
          let run;
          try {
            const requestId = randomUUID();
            run = await runAgentRound(requestId, () => getBridge().conversationAgents.run({ sessionId: row.agent, requestId,
              messages: [...row.history, { role: 'user', text }], ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
              ...(input.references ? { references: input.references } : {}) }));
          } finally { row.allowedFields = null; }
          const pending = await getBridge().conversationAgents.pendingProposals({ sessionId: row.agent });
          row.sequence++; row.lastText = run.text; row.history.push({ role: 'user', text }, { role: 'assistant', text: run.text });
          try {
            await row.dialogue.change(() => ({ value: { schema: 'rph-draft-dialogue@0.2', messages: row.history, sequence: row.sequence }, result: true }));
          } catch (error) {
            row.unknown = true;
            throw Object.assign(hostError('CREATOR_DIALOGUE_STORAGE', '模型已返回但制作记录未保存，请保留草稿并核对'), { unknown: true, cause: error });
          }
          if (pending.proposals.length) {
            const item = pending.proposals.at(-1);
            if (item.tool === 'approve_workshop_blueprint') {
              // The blueprint is approved through the same author proposal queue; it is not a card field diff,
              // so it must not be staged as an editable draft proposal.
              const binding = { projectId: row.id, proposalId: item.proposalId, revision: item.revision };
              row.pending = { proposalId: item.proposalId, tool: item.tool, binding };
              return { kind: 'proposal', proposal: { proposalId: item.proposalId, summary: item.summary,
                changes: [], tool: item.tool, blueprint: item.blueprint, binding }, state: row.session.getState() };
            }
            const proposal = await stage(row, { summary: item.summary, changes: item.changes });
            row.pending = { proposalId: item.proposalId, digest: proposal.binding.digest };
            return { kind: 'proposal', proposal, state: row.session.getState() };
          }
          // Auto-draft already committed through the same port. Keep its real binding for idempotent confirmation/readback.
          if (row.lastProposal) return { kind: 'proposal', proposal: row.lastProposal, state: row.session.getState() };
          return { kind: 'question', question: { id: 'turn-' + row.sequence, text: run.text } };
        }
        if (method === 'proposeAuthorWorkbench') {
          fields(input, ['projectId', 'mode', 'authorInput', 'targetSelection', 'changes']);
          if (input.mode !== 'author') fail('CREATOR_INPUT_INVALID', '手工改稿只接受 author 模式');
          if (row.pending) { await getBridge().conversationAgents.reject({ sessionId: row.agent, proposalId: row.pending.proposalId }); row.pending = null; }
          const proposal = await stage(row, { summary: input.authorInput, changes: (input.changes ?? []).map(change => {
            fields(change, ['op', 'fieldId', 'value']); if (change.op !== 'set-value') fail('CREATOR_INPUT_INVALID', '只接受 set-value');
            return { id: change.fieldId, value: change.value };
          }) });
          return { proposal };
        }
        if (method === 'reviseAuthorWorkbench') {
          fields(input, ['projectId', 'binding', 'changes']);
          if (row.pending) {
            if (row.pending.digest !== input.binding?.digest) fail('CHECKPOINT_STALE', '修订不属于当前提案');
            await getBridge().conversationAgents.reject({ sessionId: row.agent, proposalId: row.pending.proposalId }); row.pending = null;
          }
          return { proposal: await row.session.revise(input.binding, input.changes) };
        }
        if (method === 'confirmAuthorWorkbench') {
          fields(input, ['projectId', 'binding', 'requestId']);
          if (await approve({ projectId: row.id, binding: input.binding, sessionId: row.agent, proposalId: row.pending?.proposalId }) !== true)
            fail('AGENT_APPROVAL_REQUIRED', '必须由原用户动作确认同一草稿提案');
          if (row.pending) {
            const blueprint = row.pending.tool === 'approve_workshop_blueprint';
            if (blueprint ? !isDeepStrictEqual(row.pending.binding, input.binding) : row.pending.digest !== input.binding?.digest)
              fail('CHECKPOINT_STALE', '确认不属于当前提案');
            const token = await getBridge().agentOwner.issueApproval({ sessionId: row.agent, proposalId: row.pending.proposalId });
            const receipt = await getBridge().conversationAgents.approve({ sessionId: row.agent, proposalId: row.pending.proposalId, ...token }); row.pending = null;
            if (blueprint) return { ...receipt, state: row.session.getState() };
          } else row.lastCommit = await row.session.confirm(input.binding);
          return { ...row.lastCommit, state: row.session.getState() };
        }
        if (method === 'rejectAuthorWorkbench') {
          fields(input, ['projectId', 'binding', 'reason']);
          if (row.pending) {
            const blueprint = row.pending.tool === 'approve_workshop_blueprint';
            if (blueprint ? !isDeepStrictEqual(row.pending.binding, input.binding) : row.pending.digest !== input.binding?.digest)
              fail('CHECKPOINT_STALE', '拒绝不属于当前提案');
            await getBridge().conversationAgents.reject({ sessionId: row.agent, proposalId: row.pending.proposalId,
              ...(blueprint && input.reason ? { feedback: input.reason } : {}) });
            row.pending = null;
            if (blueprint) return { state: row.session.getState() };
          }
          return { state: await row.session.reject(input.binding, input.reason) };
        }
        if (method === 'closeAuthorWorkbench') {
          fields(input, ['projectId', 'checkpoint']);
          await getBridge().conversationAgents.close({ sessionId: row.agent });
          unregisterAgentSession?.(row.agent);
          const state = await row.session.close(); row.closed = true; return { state, closed: true };
        }
        fail('CREATOR_CAPABILITY_UNAVAILABLE', '此草稿操作未开放');
      });
    },
    async retire() {
      stopping = true;
      await closeGoals?.();
      for (const row of projects.values()) row.autoRun?.controller.abort();
      await Promise.allSettled([...projects.values()].map(row => row.task).filter(Boolean));
      for (const row of projects.values()) if (!row.closed) { if (row.session) await row.session.close(); row.closed = true; }
    },
  });
}

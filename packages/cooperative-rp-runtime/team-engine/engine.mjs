// Living-World v3：五人并行陪玩团队引擎（主持 · 判官 · 演员 · 主笔 · 场记）。
// 核心设计：
// - 步骤 0：0 模型代码层确定性预解析（5 类标准原语）
// - 步骤 1：主持（Host）极轻分诊（fast/standard/deep）与 ID 初筛
// - 步骤 2（第一并行波）：
//     * fast 轻档：跳过判官，但严守演员独立视角并行表态（根治旧 fast 读心泄密）
//     * standard/deep：通常判官 ∥ 在场演员池；需要双方当场同意的交易先听当事人，再裁决
// - 步骤 3（第二并行波）：
//     * 主笔流式直出正文并原子提交前景（绝不先审后发报错吞轮，支持 AbortSignal 零脏账取消）
//     * 场记后台异步带 revision fence 落账（动态知情权、人物 [路径] 成长、路人补档、长篇笔记、焦点离屏演进）

import { randomUUID } from 'node:crypto';
import { reflectionQueue } from './dispatch.mjs';
import { duetOrder, playDuet } from './living-stage-engine.mjs';
import { sceneHistory, deliveredLines, sourceParts, resolveParts, resolveRecipients, meetingContext, lostAddresses } from './scene-handoff.mjs';
import { sceneAuthority, answerHandoff, transitionContacts, localMoveFor, settledLocalMove, localExcerpt, sceneSeats, speechRoute,
  commitSpeech, alignSceneActions, requireAsideSpeech, speechCoverage, privateSpeechPlan, beforeSpeechReference,
  expandPrivateSpeech, playerSeat } from './scene-authority.mjs';
import { choicesFor, priorPermission, resolveContinuation, sceneDeliveryPacket } from './scene-delivery.mjs';
import { beginForeground, recordStageRequest } from './foreground-recovery.mjs';
import { readingWindow } from './reading-window.mjs';
import { createActorRouter } from './actor-models.mjs';
import {
  actorPerceptions, quotedSpeech, locateObservation, hasArrivalOffer, hasKnowledgeSource, isHearsay, isPublicText, unpackActorSpeech,
  authorizeDossier, authorizeDynamicEntry, perceptionPriority, projectActorGrowth,
  addressedOffer, observedEntry, projectRoamingActor, publicStatement, ownStatement, heardSpeech, revealSource, rulingNotices, witnessedText,
} from './turn-evidence.mjs';
import { applyArbiterLedger, hardLedgerReceipt, ledgerProposalIssue, missingCosts, spentMaterial, visibleCostFields } from './ledger-receipt.mjs';
import { createNarratorWindow, livingNarratorWindow, narratorInputLimit, sourcePassages, trimProjectedHistory } from './history-window.mjs';
import { actorMemory, narratorSheet } from './stage-notes.mjs';
import { collectScheduledGoals, settleScheduledGoal } from './scheduled-goals.mjs';
import { arbiterEventDefinition, getAcquiredRecordForViewer, isCurrentKnowledgeVerified, pendingKnowledgeOrigin, projectScheduleSlot, presentAtLocation } from '../setting-library/resolver.mjs';
import { cannotReplayModelRequest, isEmptyModelResponse, isRetryableLlmError, waitForEmptyResponseRetry } from '../../dsh-harness/llm-retry.mjs';
import { isPermanentLlmFailure } from '../../dsh-harness/llm-failure.mjs';
import { resolveProviderQuirks } from '../../prompt-cache/provider-quirks.mjs';
import { estimateHistoryTokens } from '../../agent-tavern-runtime/history-compaction.mjs';
import { formatSubconsciousMemoryEnvelope, buildPresentMomentAnchor } from '../../agent-tavern-runtime/setting-candidates.mjs';

const LW_AUX_MAX_TOKENS = 32000;
const CHRONICLER_MAX_TOKENS = 64000;

function trimCompactStr(text, maxChars) {
  const chars = Array.from(String(text ?? '').replace(/\s+/gu, ' ').trim());
  if (chars.length <= maxChars) return chars.join('');
  return chars.slice(0, Math.max(8, maxChars - 1)).join('') + '…';
}

/**
 * 主持使用 32,000 tokens 预算；场记使用 64,000 tokens，正文、活跃条目目录与引用 ID 完整保留。
 * - 静态 system 仅按固定静态门槛（与 dynamicTail/回合无关）裁剪大目录列表，确保跨难度/跨回合 staticRatio === 1 且绝不裁掉 aiStateDefinitions；
 * - 动态前缀与动态尾承担全部弹性收口（最近 2 轮 + 场景摘要 + 预选目录）。
 */
function capAuxiliaryRolePacket({ system, prefixMessages, userPayload, dynamicTail = null, maxTokens = LW_AUX_MAX_TOKENS }) {
  const measure = (sys, msgs, payload) => {
    const mergedPayload = dynamicTail ? { ...payload, ...dynamicTail } : payload;
    return estimateHistoryTokens(
      JSON.stringify([{ role: 'system', content: sys }, ...msgs, { role: 'user', content: JSON.stringify(mergedPayload) }]),
    );
  };
  let sys = String(system ?? '');
  if (maxTokens === CHRONICLER_MAX_TOKENS) {
    const payload = structuredClone(userPayload);
    let msgs = [...prefixMessages];
    // 不裁正文、完整动态目录、引用或合法 ID；只收口旧轮摘要等辅助回忆。
    if (measure(sys, msgs, payload) > maxTokens) { delete payload.recentTurns; msgs = []; }
    if (measure(sys, msgs, payload) > maxTokens) delete payload.recentActiveNotes;
    const tokens = measure(sys, msgs, payload);
    if (tokens > maxTokens) throw Object.assign(new Error(`场记完整事实包超出预算（${tokens} > ${maxTokens} tokens），未截断或提交`), { code: 'CHRONICLER_BUDGET_EXCEEDED' });
    return { system: sys, prefixMessages: msgs, userPayload: payload };
  }
  // 1) 静态 system 确定性瘦身（仅取决于静态 system 自身，与回合/难度完全无关，保证 staticRatio === 1）
  const STATIC_SYS_SOFT_LIMIT = 16000;
  if (estimateHistoryTokens(sys) > STATIC_SYS_SOFT_LIMIT) {
    const jsonStart = sys.indexOf('\n\n【世界稳定基座');
    if (jsonStart > 0) {
      const head = sys.slice(0, jsonStart);
      const tailText = sys.slice(jsonStart);
      const braceIdx = tailText.indexOf('{');
      if (braceIdx >= 0) {
        try {
          const parsed = JSON.parse(tailText.slice(braceIdx));
          if (Array.isArray(parsed.settingCatalog) && parsed.settingCatalog.length > 8) {
            parsed.settingCatalog = parsed.settingCatalog.slice(0, 8).map(({ id, title, family }) => ({ id, title, family }));
          }
          if (parsed.catalogOverflow?.byCategory?.length > 4) {
            parsed.catalogOverflow.byCategory = parsed.catalogOverflow.byCategory.slice(0, 4);
          }
          if (parsed.world?.premise && parsed.world.premise.length > 100) {
            parsed.world.premise = trimCompactStr(parsed.world.premise, 100);
          }
          sys = `${head}${tailText.slice(0, braceIdx)}${JSON.stringify(parsed)}`;
        } catch { /* keep sys intact */ }
      }
    }
  }

  let msgs = prefixMessages.slice(-4); // 最多保留最近 2 轮（user+assistant 共 4 条）
  let payload = structuredClone(userPayload);
  if (measure(sys, msgs, payload) < maxTokens) {
    return { system: sys, prefixMessages: msgs, userPayload: payload };
  }
  // 2) 动态尾逐步收紧（不触碰静态 system）
  const trimSteps = [
    { nar: 420, note: 3, cat: 6, roam: 6, msgKeep: 4 },
    { nar: 240, note: 2, cat: 4, roam: 4, msgKeep: 2 },
    { nar: 140, note: 1, cat: 2, roam: 2, msgKeep: 0 },
  ];
  for (const step of trimSteps) {
    if (Array.isArray(payload.recentActiveNotes)) {
      payload.recentActiveNotes = payload.recentActiveNotes.slice(0, step.note).map(n => ({ ...n, summary: trimCompactStr(n.summary, 48) }));
    }
    if (Array.isArray(payload.preselectedCatalog)) {
      payload.preselectedCatalog = payload.preselectedCatalog.slice(0, step.cat);
    }
    if (Array.isArray(payload.dynamicEntryCatalog)) {
      payload.dynamicEntryCatalog = payload.dynamicEntryCatalog.slice(0, step.cat);
    }
    if (Array.isArray(payload.knownRoamingActors)) {
      payload.knownRoamingActors = payload.knownRoamingActors.slice(0, step.roam);
    }
    if (Array.isArray(payload.activeDynamicEntries)) {
      payload.activeDynamicEntries = payload.activeDynamicEntries.slice(0, step.cat);
    }
    msgs = msgs.slice(-step.msgKeep);
    if (measure(sys, msgs, payload) < maxTokens) {
      return { system: sys, prefixMessages: msgs, userPayload: payload };
    }
  }
  return { system: sys, prefixMessages: msgs, userPayload: payload };
}
import {
  VALID_DISCOVERABLE_BY,
  canViewerReadEntry,
  createEntryEligibility,
  isEarlyGameSpoiler,
  resolveTurnContext,
  buildActorPrivateProjection,
  sampleExplorationCandidates,
  getActiveDynamicEntriesForViewer,
  searchDynamicEntriesForViewer,
  resolveVisibleClocks,
  resolveAutoPlaySkills,
  createViewerReadTools,
  applyKnowledgeAcquire,
  applyRoamingActorCreate,
  applyDossierExpand,
  applyCharacterGrowth,
  applyWorldEventCommit,
  applyClockDeltas,
  applyDynamicEntryUpsert,
  applyDynamicEntrySupersede,
  readRoamingMaterial,
  listEligibleEventNodes,
  createArbiterEventCheck,
  listCappedClocks,
  pastClockEvents,
  applyRuntimeMaintenance,
  applySceneTraceRecord,
  getActiveSceneTraces,
  applyCharacterStateOverlay,
  normalizeReflections,
  meetsStateRequirements,
} from '../setting-library/index.mjs';
import {
  buildStaticSystemPrompt,
  buildLightRecordingPrompt,
  chroniclerDeltaRules,
  buildGoalSystemPrompt,
  buildReflectionSystemPrompt,
  getStaticInjectedIdsForRole,
  PLAY_SKILLS, soleBuiltinSkill,
  loadSkillForRole,
  selectActorSensoryNotices,
  projectActorAlignment,
} from './skills.mjs';
import { acceptedPlayerCorrection, chooseRecordingMode, lightRecordingPacket, lightRecordingResult,
  narrativeReceipt, playerMemoryUpdate } from './recording.mjs';
import {
  DEFAULT_LW_TUNING,
  normalizeLwPreset,
  normalizeDifficultyMode,
  buildDifficultyDynamicTail,
  projectNeutralDifficultyEntry,
  resolvePresetAutoSkills,
  detectNarrativeRepetitionHint,
  repeatedActorGesture,
  findRepeatedStreamTailCut,
  foldConsumedToolMessages,
} from './presets.mjs';
import {
  applyLedgerChanges,
  listAiStateDescriptors,
  applyAiStateUpdates,
  evaluateWorkAction,
  listWorkActionStates,
  projectWorkUiFrame,
} from '../work-package/ledger-and-ui.mjs';

function paymentFields(action, candidate, ledger) {
  if (!action?.immediate) return null;
  if (candidate.ok) {
    return candidate.changes.some(c => typeof c.before === 'number' && c.after < c.before)
      ? new Set(candidate.changes.map(c => c.key)) : null;
  }
  // Location and stock checks can fail before the action has a simulated receipt.
  const { ledgerDelta = {}, ledgerSet = {} } = action.effects;
  const costs = Object.values(ledgerDelta).some(delta => delta < 0)
    || Object.entries(ledgerSet).some(([key, value]) => typeof ledger[key] === 'number' && value < ledger[key]);
  return costs ? new Set([...Object.keys(ledgerDelta), ...Object.keys(ledgerSet)]) : null;
}

function checkAbort(signal) {
  if (signal?.aborted) {
    throw Object.assign(new Error('本轮生成已取消'), { code: 'ABORTED' });
  }
}

/**
 * 确定性 BFS 多跳寻路：计算玩家从当前地点经 1..N 跳中转可达的全部地点及累计最短耗时，
 * 避免判官因两点未直接相连而误判“无路可走”。
 */
export function computeReachableLocations(library, fromLocationId, state = null) {
  if (!fromLocationId || !library.index.locationsById.has(fromLocationId)) return [];
  const best = new Map([[fromLocationId, { totalMinutes: 0, hops: 0, via: [] }]]);
  const queue = [fromLocationId];
  while (queue.length > 0) {
    const curId = queue.shift();
    const curLoc = library.index.locationsById.get(curId);
    const curInfo = best.get(curId);
    for (const r of curLoc?.routes ?? []) {
      if (!meetsStateRequirements(state, r.requires)) continue;
      const nextMinutes = curInfo.totalMinutes + Math.max(0, Number(r.minutes) || 0);
      const prev = best.get(r.to);
      if (!prev || nextMinutes < prev.totalMinutes) {
        best.set(r.to, {
          totalMinutes: nextMinutes,
          hops: curInfo.hops + 1,
          via: curId === fromLocationId ? [] : [...curInfo.via, curId],
        });
        queue.push(r.to);
      }
    }
  }
  const out = [];
  for (const [id, info] of best.entries()) {
    if (id === fromLocationId) continue;
    const loc = library.index.locationsById.get(id);
    if (!loc) continue;
    out.push({ id, name: loc.name, totalMinutes: info.totalMinutes, hops: info.hops, ...(info.via.length ? { via: info.via } : {}) });
  }
  return out.sort((a, b) => a.totalMinutes - b.totalMinutes || a.id.localeCompare(b.id));
}

function pendingVerified(record) {
  return record?.reliability === 'verified' && record.needsReverification;
}

function parseArbiterReceipt(result) {
  if (result.finishReason && result.finishReason !== 'stop') return null;
  const raw = result.data ?? result.text;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  try {
    const verdict = JSON.parse(fenced?.[1] ?? text);
    return ['succeed', 'partial', 'fail', 'blocked'].includes(verdict?.outcome) ? verdict : null;
  } catch { return null; }
}

function strictParseJson(raw, onInvalidRoot) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  const invalid = value => {
    onInvalidRoot?.(Array.isArray(value) ? (value.length === 1 ? 'singleton-array' : 'array') : 'scalar');
    return null;
  };
  if (typeof raw !== 'string') return invalid(raw);
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : invalid(parsed);
  } catch { return null; }
}

function parseReflection(result) {
  const receipt = result && (result.finishReason === undefined || result.finishReason === 'stop')
    ? strictParseJson(result.data ?? result.text) : null;
  const rows = receipt?.reflections;
  const valid = values => Array.isArray(values) && values.every(value => typeof value === 'string' && value.trim());
  if (valid(rows) || (valid(rows?.anchors) && valid(rows?.recent))) return receipt;
  throw Object.assign(new Error('反思未完整返回，保留原有记录'), { code: 'REFLECTION_INVALID_RESULT' });
}

function safeParseJson(raw, fallback) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    // 容错提取：如果模型混用引号或尾部截断导致整块 JSON 解析失败，尽力捞出外层已存在的确定性字段
    const objStart = candidate.indexOf('{');
    const objEnd = candidate.lastIndexOf('}');
    if (objStart !== -1) {
      const slice = objEnd > objStart ? candidate.slice(objStart, objEnd + 1) : candidate.slice(objStart);
      if (objEnd > objStart) {
        try { return JSON.parse(slice); } catch { /* continue field rescue */ }
      }
      const rescued = { ...fallback };
      const strField = key => {
        const m = slice.match(new RegExp(`"${key}"\\s*:\\s*"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"`));
        return m ? m[1].replace(/\\"/g, '"').replace(/\\n/g, '\n') : undefined;
      };
      const numField = key => {
        const m = slice.match(new RegExp(`"${key}"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)`));
        return m ? Number(m[1]) : undefined;
      };
      const outcome = strField('outcome');
      const ruling = strField('ruling');
      const adv = numField('advanceMinutes');
      const nextLoc = strField('nextLocationId');
      if (outcome) rescued.outcome = outcome;
      if (ruling) rescued.ruling = ruling;
      if (adv !== undefined) rescued.advanceMinutes = adv;
      if (nextLoc) rescued.nextLocationId = nextLoc;
      if (outcome || ruling || adv !== undefined || nextLoc) return rescued;
    }
    return fallback;
  }
}

function createRoleRecovery() {
  return { id: randomUUID(), used: 0 };
}

function hasStructuredRoleData(data) {
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return false; }
  }
  return data !== null && typeof data === 'object' && !Array.isArray(data);
}

function emptyRoleResponse(role) {
  return Object.assign(new Error(`${role} 模型未返回正文、合法结构化数据或工具调用`), { code: 'MODEL_EMPTY_RESPONSE' });
}

// 出错后等同批请求退出再交还宿主，避免宿主释放仍在使用的模型通道。
async function finishWave(jobs) {
  try { return await Promise.all(jobs); }
  catch (error) { await Promise.allSettled(jobs); throw error; }
}

// 解析器保留条目 ID 做权限和排他判断，交稿时只给现场表象。
function visibleClues(library, locationId, clues = []) {
  return clues.filter(({ id }) => {
    if (!id) return true; // 已投影的重写快照
    const entry = library.index.entriesById.get(id);
    const places = entry?.triggers?.locations;
    return entry && (!places?.length || places.includes(locationId));
  });
}

// 只沿本支上一楼续接，不从主笔散文或未裁定的移动意图猜现场。
function surfaceDelivery(previous, locationId, move, candidates) {
  const prior = previous?.locationId === locationId ? previous.surface : undefined;
  const origin = prior?.origin ?? move?.from;
  const paused = move ? !origin || move.to !== origin : prior?.paused;
  const seen = new Map(prior?.seen);
  const clues = [];
  if (!paused) for (const { id, clue } of candidates) {
    if (seen.get(id) !== clue) clues.push({ clue });
    seen.delete(id);
    seen.set(id, clue);
  }
  return { clues, surface: { origin, paused: !!paused, seen: [...seen].slice(-12) } };
}

async function fuseDraft(statements, messages, draft, retry, dramatic) {
  if (!statements.some(row => row.privateSpeech)) return { text: await draft(messages), coverage: [], messages, retry: false };
  let packet = JSON.parse(messages.at(-1).content);
  for (;;) {
    const raw = await draft(messages, packet.privateSpeechQuotes);
    const text = expandPrivateSpeech(statements, packet.privateSpeechQuotes, raw);
    const coverage = speechCoverage(statements, text);
    if (dramatic && packet.readerAsides?.length) requireAsideSpeech(statements, packet.readerAsides, coverage, text);
    if (retry || !coverage.some(row => row.status === 'missing')) {
      if (!text.trim()) throw Object.assign(new Error('主笔返回空正文'), { code: 'NARRATOR_EMPTY_OUTPUT' });
      return { text, coverage, messages, retry };
    }
    retry = true;
    const plan = privateSpeechPlan(statements, { dramatic, retry });
    packet = { ...packet, ...plan };
    if (packet.replyFacts) packet.replyFacts = answerHandoff(statements, plan.privateSpeechQuotes).replyFacts;
    messages = [...messages.slice(0, -1), { role: 'user', content: narratorSheet(packet) }];
  }
}

function roleCallContext(request, recovery) {
  const requestId = randomUUID();
  recordStageRequest(requestId);
  return { scene: 'lw', role: request.role, ...(request.role === 'actor' && request.actorId ? { actorId: request.actorId } : {}),
    ...(request.batch && { [reflectionQueue]: request.batch }),
    requestId,
    phase: request.callContext?.phase ?? request.role, toolRound: request.callContext?.toolRound ?? 0,
    emptyResponseRetry: recovery.used, recoveryId: recovery.id };
}

async function recoverEmptyRole(error, { request, context, recovery, onEvent, receivedDelta = false }) {
  checkAbort(request.signal);
  if (!isEmptyModelResponse(error) || receivedDelta || !isRetryableLlmError(error)) throw error;
  const details = { role: request.role, actorId: request.actorId ?? null, ...context,
    retryCount: recovery.used, code: error.code, message: error.message };
  if (recovery.used >= 1) {
    onEvent?.({ type: 'model.empty_response.failed', ...details });
    throw Object.assign(error, { role: request.role, actorId: request.actorId ?? null, callContext: context });
  }
  recovery.used++;
  onEvent?.({ type: 'model.empty_response.retry', ...details, retryCount: recovery.used });
  await waitForEmptyResponseRetry({ error, signal: request.signal });
}

function cannotRetryChronicler(error) {
  const status = Number(error?.status ?? error?.statusCode ?? error?.response?.status);
  return cannotReplayModelRequest(error) || isPermanentLlmFailure(error)
    || error?.code === 'MODEL_STREAM_NO_FINISH' || (status >= 400 && status < 500 && status !== 429);
}

async function callRoleWithRecovery(backend, request, { recovery = createRoleRecovery(), onEvent } = {}) {
  let retried = false;
  for (;;) {
    checkAbort(request.signal);
    const context = roleCallContext(request, recovery);
    try {
      const result = await backend.call({ ...request,
        llmRetry: { retryEmptyResponse: false }, callContext: context });
      checkAbort(request.signal);
      if (!String(result?.text ?? '').trim() && !hasStructuredRoleData(result?.data)
          && !result?.toolCalls?.length && !result?.tool_calls?.length) throw emptyRoleResponse(request.role);
      if (retried) onEvent?.({ type: 'model.empty_response.recovered',
        role: request.role, actorId: request.actorId ?? null, ...context, retryCount: recovery.used });
      return result;
    } catch (error) {
      await recoverEmptyRole(error, { request, context, recovery, onEvent });
      retried = true;
    }
  }
}

async function* streamRoleWithRecovery(backend, request, { recovery = createRoleRecovery(), onEvent } = {}) {
  let retried = false;
  for (;;) {
    checkAbort(request.signal);
    const context = roleCallContext(request, recovery);
    let receivedDelta = false;
    let abnormalFinish = false;
    try {
      for await (const chunk of backend.stream({ ...request,
        llmRetry: { retryEmptyResponse: false }, callContext: context })) {
        checkAbort(request.signal);
        if (chunk?.type === 'delta' && typeof chunk.text === 'string' && chunk.text.length > 0) receivedDelta = true;
        if (chunk?.type === 'finish' && ['content_filter', 'error'].includes(chunk.finishReason)) abnormalFinish = true;
        if (chunk?.type === 'error' && isEmptyModelResponse(chunk)) throw Object.assign(new Error(chunk.message), chunk);
        yield chunk;
      }
      if (!receivedDelta && !abnormalFinish) throw emptyRoleResponse(request.role);
      if (retried) onEvent?.({ type: 'model.empty_response.recovered',
        role: request.role, actorId: request.actorId ?? null, ...context, retryCount: recovery.used });
      return;
    } catch (error) {
      await recoverEmptyRole(error, { request, context, recovery, onEvent, receivedDelta });
      retried = true;
    }
  }
}

/** 统一受权工具循环；空回复恢复额度由整个岗位流程共用。 */
async function runRoleWithTools({
  backend,
  role,
  actorId = null,
  system,
  prefixMessages = [],
  userPayload,
  dynamicTail = null,
  recentReads,
  toolHandlers = {},
  toolPolicy = 'enabled',
  phase = role,
  recovery = createRoleRecovery(),
  maxToolRounds = 2,
  foldToolResults = false,
  toolFoldMinChars = 1600,
  responseFormat = null,
  signal,
  onToolCall,
  toolBatchContext,
  onEvent,
  maxInputTokens = null,
}) {
  checkAbort(signal);
  if (dynamicTail) {
    userPayload = { ...(typeof userPayload === 'string' ? JSON.parse(userPayload) : userPayload), ...dynamicTail };
  }
  const messages = [
    ...prefixMessages,
    { role: 'user', content: typeof userPayload === 'string' ? userPayload : JSON.stringify(userPayload) },
  ];
  const toolTrace = [];
  if (recentReads && toolPolicy !== 'disabled') {
    const references = recentReads();
    if (references.length) {
      const tail = messages.at(-1);
      tail.content = JSON.stringify({ ...JSON.parse(tail.content), recentReads: references });
    }
  }
  if (toolPolicy === 'disabled') {
    const result = await callRoleWithRecovery(backend, {
      role, actorId, system, messages, callContext: { phase }, ...(responseFormat ? { responseFormat } : {}), signal,
    }, { recovery, onEvent });
    return { text: result?.text ?? '', data: result?.data ?? null, finishReason: result?.finishReason, toolTrace,
      exchangeMessages: messages.slice(prefixMessages.length) };
  }
  const rawToolStore = new Map();
  const effectiveHandlers = { ...toolHandlers };
  if (foldToolResults && Object.keys(toolHandlers).length > 0 && !effectiveHandlers['tool.readResult']) {
    effectiveHandlers['tool.readResult'] = ({ id, offset = 0, limit = 4000 } = {}) => {
      const key = String(id ?? '').trim();
      const saved = rawToolStore.get(key);
      if (!saved) return { ok: false, code: 'TOOL_RESULT_NOT_FOUND', message: `未找到已折叠工具结果：${key}` };
      const safeOffset = Math.max(0, Number(offset) || 0);
      const safeLimit = Math.max(200, Math.min(8000, Number(limit) || 4000));
      const slice = saved.content.slice(safeOffset, safeOffset + safeLimit);
      const nextOffset = safeOffset + slice.length < saved.content.length ? safeOffset + slice.length : null;
      return {
        ok: true,
        id: saved.id,
        toolName: saved.toolName,
        totalChars: saved.content.length,
        content: slice,
        ...(nextOffset !== null ? { nextOffset } : {}),
      };
    };
  }
  const toolList = Object.keys(effectiveHandlers);
  const checkInputBudget = () => {
    if (maxInputTokens === null) return;
    const tokens = estimateHistoryTokens(JSON.stringify([{ role: 'system', content: system }, ...messages]));
    if (tokens > maxInputTokens) throw Object.assign(new Error(`场记工具续轮超出预算（${tokens} > ${maxInputTokens} tokens），未截断或提交`), { code: 'CHRONICLER_BUDGET_EXCEEDED' });
  };

  for (let round = 0; round <= maxToolRounds; round++) {
    checkAbort(signal);
    checkInputBudget();
    const res = await callRoleWithRecovery(backend, {
      role,
      actorId,
      system,
      messages,
      tools: toolList,
      ...(responseFormat ? { responseFormat } : {}),
      signal,
      callContext: { phase, toolRound: round },
    }, { recovery, onEvent });
    checkAbort(signal);

    if (!res?.toolCalls?.length) {
      return { text: res?.text ?? '', data: res?.data ?? null, finishReason: res?.finishReason, retryable: res?.retryable, toolTrace,
        exchangeMessages: messages.slice(prefixMessages.length) };
    }

    // 此前轮次的旧大工具回执已被刚才这次 backend.call 消费过；在追加新回执前折叠旧回执以省上下文
    if (foldToolResults) {
      foldConsumedToolMessages(messages, rawToolStore, { minChars: toolFoldMinChars });
    }

    const reasoningContent = typeof res?.reasoning_content === 'string' && res.reasoning_content.length > 0
      ? res.reasoning_content
      : (typeof res?.reasoningContent === 'string' && res.reasoningContent.length > 0 ? res.reasoningContent : undefined);
    messages.push({
      role: 'assistant',
      ...(typeof res?.text === 'string' && res.text.length > 0 ? { content: res.text } : {}),
      ...(reasoningContent !== undefined ? { reasoning_content: reasoningContent } : {}),
      toolCalls: res.toolCalls,
    });
    const batch = toolBatchContext ? [] : null;
    // 同一轮均为只读工具，回执仍按模型发出的顺序交付。
    const results = await Promise.all(res.toolCalls.map(async tc => {
      const handler = effectiveHandlers[tc.name];
      return handler
        ? handler(tc.args ?? {})
        : { ok: false, code: 'UNKNOWN_TOOL', message: `未授权或未知工具：${tc.name}` };
    }));
    for (const [index, tc] of res.toolCalls.entries()) {
      const result = results[index];
      const entryIds = tc.name.startsWith('setting.') && result?.ok !== false
        ? [...new Set([...(result.id ? [result.id] : []), ...(result.items ?? []).filter(item => item.ok !== false).map(item => item.id).filter(Boolean)])] : [];
      toolTrace.push({ name: tc.name, args: tc.args ?? {}, ok: result?.ok !== false, ...(entryIds.length ? { entryIds } : {}) });
      batch?.push({ name: tc.name, result });
      onToolCall?.({ role, actorId, name: tc.name, result });
      const tcId = tc.id ?? `${tc.name}#${toolTrace.length}`;
      messages.push({ role: 'tool', toolCallId: tcId, name: tc.name, content: JSON.stringify(result) });
    }
    // 同批工具全部回齐后再给本岗位补材料，不混入工具事件、命中结果或折叠回读。
    const context = toolBatchContext?.(batch);
    if (context) messages.push({ role: 'user', content: JSON.stringify(context) });

    // 达到工具轮次上限时：Claude 族不传 toolChoice:'none'（防止打穿 Anthropic messages 缓存），改在末尾追加 [SYSTEM_GATE: ...]；
    // 其它模型族维持 tools 定义不变 + toolChoice:'none' 触发收口。
    if (round >= maxToolRounds - 1) {
      checkAbort(signal);
      const modelHint = typeof backend?.resolveModelSelection === 'function'
        ? await backend.resolveModelSelection(role)
        : (backend?.modelSelection ?? backend?.model ?? null);
      const quirks = resolveProviderQuirks(modelHint);
      messages.push({
        role: 'user',
        content: quirks.omitToolChoiceNoneOnFinalRound
          ? quirks.finalRoundSystemGate
          : '已达工具查询轮次上限，请立刻基于已获取的信息输出最终 JSON 结果，不再调用工具。',
      });
      checkInputBudget();
      const finalRes = await callRoleWithRecovery(backend, {
        role,
        actorId,
        system,
        messages,
        tools: toolList,
        ...(quirks.omitToolChoiceNoneOnFinalRound ? {} : { toolChoice: 'none' }),
        ...(responseFormat ? { responseFormat } : {}),
        signal,
        callContext: { phase: `${phase}:final`, toolRound: round + 1 },
      }, { recovery, onEvent });
      checkAbort(signal);
      return { text: finalRes?.text ?? '', data: finalRes?.data ?? null, finishReason: finalRes?.finishReason, toolTrace, toolLimitReached: true,
        exchangeMessages: messages.slice(prefixMessages.length) };
    }
  }
  return { text: '', data: null, toolTrace };
}

// 原型维度可能是单字母代码；只列作者实际提供的检索词，不从地点或剧情派生域名。
function roamingLookupFor(materials) {
  const lookup = { count: materials.length };
  for (const [field, values] of [['tags', materials.flatMap(m => m.tags)],
    ['dimensions', materials.map(m => m.dimension)], ['domains', materials.map(m => m.domain)]]) {
    const unique = new Set(values.filter(Boolean));
    const shown = [...unique].filter(value => value.length <= 32).slice(0, 8);
    lookup[field] = shown;
    if (shown.length < unique.size) lookup[`${field}Omitted`] = unique.size - shown.length;
  }
  return lookup;
}

function firstRoamingContext(materials) {
  if (!materials?.length || materials.length > 32) return;
  let checked = false;
  return batch => {
    if (checked) return;
    const reads = batch.filter(({ name, result }) => name === 'roaming.read' && result.ok);
    if (!reads.length) return;
    checked = true;
    // 逐项计入数组首括号和每条后的逗号或尾括号，不再拼一份整库字符串。
    let chars = 1;
    for (const item of materials) {
      if (item.text.length > 4096) return;
      chars += JSON.stringify(item).length + 1;
      if (chars > 4096) return;
    }
    // readRoamingMaterial 返回原条目引用；同 ID 的不同作者条目也不会被误当作已读。
    const delivered = new Set(reads.flatMap(({ result }) => result.items));
    const prototypeContext = materials.filter(item => !delivered.has(item));
    if (prototypeContext.length) return { prototypeContext };
  };
}

export function createLivingWorldTeamEngine({
  library = null,
  work = null,
  openingName,
  store,
  backend,
  actorModelChannels,
  preset = null,
  difficultyMode = undefined,
  customActionHandlers = null,
  maxToolRounds = 2,
  maxFocalOffscreenActors,
  asyncReflections = false,
  sourceRecall = false,
  earlyHistoryInputLimit,
  hotCommitments = false,
  actorFirst = false,
  livingStage = false,
  scenePerception = work?.scenePerception,
  narrationMode = work?.narrationMode ?? 'limited',
  isolateNovelTrial = false,
  sceneDelivery: deliveryRequested = process.env.RPH_LW_SCENE_DELIVERY === '1',
  sceneHandoff = actorFirst && !isolateNovelTrial && process.env.RPH_LW_SCENE_HANDOFF === '1',
  quickNovelTrial = false,
  requireFullChronicler = false,
  recordingMode = 'full',
  recentTurnsWindow = 45,
  stepTrim = 20,
}) {
  if (!['auto', 'full', 'light'].includes(recordingMode)) throw new TypeError('未知场记模式');
  const sceneDelivery = actorFirst && !isolateNovelTrial && deliveryRequested === true;
  const living = actorFirst && !isolateNovelTrial;
  const stagePreview = living && livingStage === true;
  if (!['limited','dramatic'].includes(narrationMode)) throw new TypeError('未知叙事视角');
  const inWorld = living && Boolean(work || recordingMode === 'auto' || store?.readSaveSummary?.()?.lwRules === 'living');
  const dramatic = living && narrationMode === 'dramatic';
  sceneHandoff ||= sceneDelivery;
  const recordingFor = (trace, arbiter, actors) => isolateNovelTrial || !trace ? 'full'
    : recordingMode === 'auto' ? trace.recordingMode ?? chooseRecordingMode(trace, arbiter, actors) : recordingMode;
  const quickInterview = isolateNovelTrial && quickNovelTrial;
  const routeCooperation = actorFirst || quickInterview;
  if (work && work === store?.anchorCompilation) work = store.anchorWork;
  const effectiveLibrary = library ?? work?.library;
  if (!effectiveLibrary?.index) throw new Error('engine 需要已校验的设定库或编译后的作品包');
  if ((store?.anchorWork || work?.anchor) && (store?.anchorWork !== work || effectiveLibrary !== work.library)) {
    throw Object.assign(new Error('角色控制权与开局底本不符'), { code: 'LW_ANCHOR_MISMATCH' });
  }
  const anchor = work?.anchor;
  const control = anchor && { id: anchor.player.id, name: anchor.player.name, identity: anchor.player.identity,
    authority: '这是本次扮演的主角，不是可调度的演员。只承接其已输入的言行，不代其说话或决定，也不假定旁人认识。' };
  library = effectiveLibrary;
  // 等义请求投影始终相同；原作品与静态世界库不因难度切换改写或重建。
  const allEntries = library.index.allEntries.map(entry => ({ ...projectNeutralDifficultyEntry(entry), tags: entry.tags }));
  const entriesById = new Map(allEntries.map(entry => [entry.id, entry]));
  library = { ...library,
    rules: library.rules.map(entry => entriesById.get(entry.id)),
    lore: { ...library.lore, entries: library.lore.entries.map(entry => entriesById.get(entry.id)) },
    index: { ...library.index, allEntries, entriesById,
      eventNodes: library.index.eventNodes.map(entry => entriesById.get(entry.id)),
      calendarEvents: library.index.calendarEvents.map(entry => entriesById.get(entry.id)) },
  };
  if (!store) throw new Error('engine 需要 store');
  if (!backend?.call) throw new Error('engine 需要 backend.call');
  const actorRouter = createActorRouter({ backend, channels: actorModelChannels, library, store });

  // 裁决可以记录即兴事件。只有作品声明的节点、效果或门禁引用才需要逐楼保留标记。
  const eventFlags = new Set(library.index.triggerEventIds);
  const roamingLookup = roamingLookupFor(library.characters.roamingPool?.materials ?? []);
  const actorLookupEntries = allEntries.filter(e => e.family !== 'rules' || e.targetRoles.includes('all')
    || e.targetRoles.includes('actor') || e.rumorFallback);
  const reliefActions = new Map((work?.actions ?? []).filter(a => a.relievesClockId).map(a => [a.id, a.relievesClockId]));
  const reliefClocks = new Set(reliefActions.values());
  const scheduledActors = library.characters.fixed.filter(actor => actor.schedule.length);
  const goalActions = new Map();
  if (work?.scheduleGoals) for (const ch of scheduledActors) {
    for (const { goal } of ch.schedule) if (goal) {
      if (!goalActions.has(goal.clockId)) goalActions.set(goal.clockId, []);
      goalActions.get(goal.clockId).push(goal.action);
    }
  }
  // 签收补货的钟只能由已扣料的动作消减；正常抢购等其他前因仍可推进。
  function modelClockAllowed(d) {
    const id = String(d?.id ?? '').trim();
    if (Number(d?.delta) < 0) return !reliefClocks.has(id);
    const evidence = typeof d?.evidence === 'string' ? d.evidence.trim() : '';
    return !goalActions.get(id)?.some(action => evidence.includes(action) || action.includes(evidence));
  }
  for (const node of library.index.eventNodes) eventFlags.add(node.id);
  for (const entry of allEntries) if (entry.effects?.emitEventId) eventFlags.add(entry.effects.emitEventId);
  for (const clock of library.lore.clocks) if (clock.onCompleteEventId) eventFlags.add(clock.onCompleteEventId);
  const requirements = [
    ...library.lore.locations.flatMap(location => location.routes.map(route => route.requires)),
    ...library.characters.fixed.flatMap(actor => (actor.stages ?? []).map(stage => stage.activateOn)),
  ];
  for (const condition of requirements) {
    for (const id of condition?.eventsAll ?? []) eventFlags.add(id);
    for (const id of condition?.eventsNone ?? []) eventFlags.add(id);
  }
  for (const action of work?.actions ?? []) {
    for (const id of action.requires.events) eventFlags.add(id);
    for (const id of action.effects.emitEvents) eventFlags.add(id);
  }

  let activePreset = normalizeLwPreset(preset);
  // 只切换协作偏好时，作品原有文风仍随作品走，不复制到跨作品的全局预设里。
  if (work?.manifest?.defaultWritingPreset && (!activePreset || (!activePreset.writingPreset
    && activePreset.gmTone === 'balanced' && !activePreset.styleAnchor.enabled
    && !Object.keys(activePreset.roles).length && !activePreset.skills.length))) {
    const defaults = normalizeLwPreset({ id: `${work.manifest.id}-default`, name: `${work.manifest.title}默认文风`,
      writingPreset: work.manifest.defaultWritingPreset });
    activePreset = activePreset ? { ...activePreset, writingPreset: defaults.writingPreset } : defaults;
  }
  const initialDifficultyMode = difficultyMode === undefined ? activePreset?.difficultyMode : normalizeDifficultyMode(difficultyMode);
  const getDifficultyMode = (options = {}) => {
    const storedMode = store.getDifficultyMode(options);
    return options.scope === 'global' ? storedMode
      : (store.readSessionDifficultyMode(options.branchId) ?? initialDifficultyMode ?? storedMode);
  };
  const setDifficultyMode = (mode, options = {}) => store.setDifficultyMode(mode, options);
  const tuning = activePreset?.tuning ?? DEFAULT_LW_TUNING;
  const tierPreference = isolateNovelTrial ? 'auto' : tuning.tierPreference;
  const detectCooperation = routeCooperation || tierPreference === 'fast';
  const hostPreset = isolateNovelTrial && activePreset ? { ...activePreset, tuning: { ...tuning, tierPreference } } : activePreset;
  const offscreenLimit = maxFocalOffscreenActors ?? tuning.maxFocalOffscreenActors;
  const effectiveWindow = tuning.recentTurnsWindow ?? recentTurnsWindow;
  const effectiveStepTrim = tuning.stepTrim ?? stepTrim;
  const defaultWindow = living && earlyHistoryInputLimit === undefined;
  let cachedHistory, cachedLimit;
  const narratorWindow = earlyHistoryInputLimit === undefined ? null
    : createNarratorWindow({ store, inputLimit: earlyHistoryInputLimit, stepTrim: effectiveStepTrim });
  const jsonResponseFormat = tuning.jsonObjectMode ? 'json_object' : null;
  const autoLibrary = { playSkills: (library.playSkills ?? []).filter(skill =>
    !activePreset?.skills?.some(row => row.id === skill.id) && !Object.hasOwn(PLAY_SKILLS, skill.id)) };
  const mergeAutoSkills = (runtimeState, role, text) => [
    ...resolveAutoPlaySkills(autoLibrary, runtimeState, role, text),
    ...resolvePresetAutoSkills(activePreset, runtimeState, role, text),
  ].slice(0, 4);

  const pendingChroniclers = new Map(); // branchId -> Set<Promise>
  const pendingReflections = new Map();
  const busyBranches = new Set();

  function changeContext(options, update) {
    const branchId = options?.branchId;
    if (!branchId) throw Object.assign(new Error('请指定目标分支'), { code: 'LW_CONTEXT_INPUT' });
    if (busyBranches.has(branchId) || pendingChroniclers.get(branchId)?.size || pendingReflections.has(branchId))
      throw Object.assign(new Error('请等待当前楼与后台场记完成'), { code: 'TURN_BUSY' });
    return update(options);
  }

  function trackBackground(branchId, promise) {
    let set = pendingChroniclers.get(branchId);
    if (!set) {
      set = new Set();
      pendingChroniclers.set(branchId, set);
    }
    set.add(promise);
    promise.finally(() => set.delete(promise));
    return promise;
  }

  function agreementsFor(viewer, scope) {
    const candidates = hotCommitments ? store.projectActiveCommitments({ ...scope, viewer }).items
      : store.activeCommitments({ ...scope, actorId: viewer.actorId, includeResources: ['arbiter', 'chronicler'].includes(viewer.role) });
    const items = [], sources = [], offered = [];
    for (const item of candidates) {
      const source = item.needsSource ? store.readCommitmentForViewer({ branchId: scope.branchId, id: item.id, viewer }) : item;
      if (source?.status !== 'active') continue;
      items.push(item); offered.push(source);
      if (item.needsSource) sources.push(source);
    }
    return { offered, packet: { ...(items.length ? { activeCommitments: items } : {}),
      ...(sources.length ? { commitmentSources: sources } : {}) } };
  }

  // 只在开场把小底本中现场人物已获准的短资料一次送齐；未触发的其他素材不做全书展开。
  function openingFacts(state, viewer, sent) {
    if (!living || state.turn !== 0 || allEntries.length > 8) return [];
    const tools = createViewerReadTools(library, { ...state, turn: 1 }, viewer);
    const facts = [];
    for (const entry of allEntries) {
      if (sent.has(entry.id) || entry.family !== 'fact' || entry.initialVisibility.scope !== 'actors' ||
          !entry.initialVisibility.actorIds.some(id => viewer.role === 'actor' ? id === viewer.actorId : state.present.includes(id))) continue;
      const row = tools.read({ id: entry.id, limit: 400 });
      if (!row.ok || row.nextOffset != null || row.degradedFromAccessDenied || row.knowledgeMeta?.needsReverification) continue;
      facts.push({ ...row, source: 'opening' });
      if (facts.length === 2) break;
    }
    return facts;
  }

  function makeRoleToolHandlers(state, viewer, { branchId, alreadyInjectedIds = [], meeting, noActorHistory }) {
    const archive = meeting ? { readArchivedEntries: options => store.readArchivedEntries(options)
      .filter(row => options.kind !== 'dynamic' || meeting.allowed(row.payload)) } : store;
    const readTools = createViewerReadTools(library, { ...state, turn: state.turn + 1 }, viewer, { alreadyInjectedIds, store: archive, branchId });
    const handlers = {
      'setting.list': args => readTools.list(args),
      'setting.search': args => readTools.search(args),
      'setting.grep': args => readTools.grep(args),
      'setting.read': args => readTools.read(args),
      ...(viewer.role === 'actor' || viewer.role === 'arbiter' ? { 'dossier.read': args => readTools.readOwnDossier(args) } : {}),
      ...(viewer.role === 'arbiter' || viewer.role === 'chronicler' ? { 'roaming.read': args => {
        const result = readRoamingMaterial(library, args);
        return viewer.role === 'arbiter' && !result.items?.length ? { ...result, roamingLookup } : result;
      } } : {}),
      'memory.searchNotes': args => ({
        ok: true,
        items: store.searchNotes({ branchId, query: args?.query ?? '', viewer, limit: args?.limit ?? 6 })
          .filter(row => !meeting || ['public', 'world_only'].includes(row.visibility)),
      }),
      'memory.readTurn': args => {
        if (meeting) return { ok: false, code: 'ACCESS_DENIED', message: '换场接触不回放他处私谈，请按当前可达性与现场裁决。' };
        const turnNumber = Number(args?.turnNumber);
        const t = store.readVisibleTurn({ branchId, turnNumber, viewer, beforeTurn: state.turn + 1 });
        if (t) return { ok: true, ...t };
        return viewer.role === 'actor' && Number.isSafeInteger(turnNumber) && turnNumber > 0 && turnNumber <= state.turn
          ? { ok: false, code: 'ACCESS_DENIED', message: `角色 ${viewer.actorId} 未参与第 ${turnNumber} 轮，无权读取未亲历历史` }
          : { ok: false, code: 'NOT_FOUND', message: '未找到指定回合' };
      },
      'skill.load': args => loadSkillForRole(viewer.role, args?.name, library, activePreset),
    };
    if (living) {
      const actor = viewer.role === 'actor';
      const hasDossier = actor ? readTools.readOwnDossier().items?.length
        : library.characters.fixed.some(c => c.dossier?.length) || Object.values(state.roamingActors ?? {}).some(c => c.dossier?.length);
      if (!hasDossier) delete handlers['dossier.read'];
      if (!library.characters.roamingPool?.materials?.length) delete handlers['roaming.read'];
      if (meeting || noActorHistory || !state.turn) delete handlers['memory.readTurn'];
      if (soleBuiltinSkill(viewer.role, library, activePreset)) delete handlers['skill.load'];
      if (!store.searchNotes({ branchId, viewer, limit: 1 }).length) delete handlers['memory.searchNotes'];
      // 其他岗位专属的操作规则不是演员的故事材料。存在冷档时保留工具，避免逐轮展开归档。
      const sent = new Set(alreadyInjectedIds);
      const entries = actor ? actorLookupEntries : allEntries;
      const visible = d => canViewerReadEntry({ id: d.id, initialVisibility: d.visibility ?? { scope: 'world_only' } }, state, viewer);
      const complete = entries.length <= sent.size && entries.every(e => sent.has(e.id));
      const noMoreVisible = entries.length <= 8 && entries.every(e => sent.has(e.id) ||
        (!e.rumorFallback && !canViewerReadEntry(e, state, viewer)));
      if ((complete || noMoreVisible)
          && !Object.values(state.dynamicEntries ?? {}).some(visible)
          && !state.pendingArchives?.some(row => row.kind === 'dynamic' && visible(row.payload))
          && !store.hasArchivedEntries(branchId, 'dynamic')) {
        for (const name of ['setting.list', 'setting.search', 'setting.grep', 'setting.read']) delete handlers[name];
      }
    }
    return handlers;
  }

  /**
   * 场记活记忆按话题即时召回（0 模型成本、严守视域隔离）：
   * 让主持、判官、演员与主笔在任意轮次聊到相关人或事时都能按需回流历史笔记，无需等到 50 轮切窗。
   */
  function recallTopicNotes(viewer, { branchId, queryTexts = [], limit = 3, fallbackRecent = false, beforeTurn }) {
    const seen = new Set();
    const searched = new Set();
    const out = [];
    for (const rawQ of queryTexts) {
      const q = String(rawQ ?? '').trim().toLowerCase();
      if (!q || searched.has(q)) continue;
      searched.add(q);
      for (const n of store.searchNotes({ branchId, query: q, viewer, limit, beforeTurn })) {
        if (seen.has(n.noteId)) continue;
        seen.add(n.noteId);
        out.push({ noteId: n.noteId, turn: n.turnNumber, summary: n.summary, visibility: n.visibility });
        if (out.length >= limit) return out;
      }
    }
    if (fallbackRecent && out.length < limit) {
      for (const n of store.searchNotes({ branchId, query: '', viewer, limit, beforeTurn })) {
        if (seen.has(n.noteId)) continue;
        seen.add(n.noteId);
        out.push({ noteId: n.noteId, turn: n.turnNumber, summary: n.summary, visibility: n.visibility });
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  /**
   * 统一计算单个角色在 [prevTime, nextTime] 区间内真正到期的日程实例（支持 repeatDaily 按天实例化 ${id}@d${day}）。
   * 前台确定性推进与后台离屏推演共用同一函数，彻底消除两套日历语义打架。
   */
  function getDueSchedulesForActor(ch, actorState, prevTime, nextTime) {
    const schedules = ch?.schedule ?? [];
    if (!actorState || schedules.length === 0) return [];
    const done = actorState.scheduleDone ?? [];
    const prevDay = Math.floor(Math.max(0, prevTime) / 1440);
    const nextDay = Math.floor(Math.max(0, nextTime) / 1440);
    const nextMinuteOfDay = Math.max(0, nextTime) % 1440;
    const dueItems = [];
    for (const s of schedules) {
      if (s.repeatDaily) {
        const dailyKey = `${s.id}@d${nextDay}`;
        if (s.atMinute <= nextMinuteOfDay && !done.includes(dailyKey)) {
          dueItems.push({ slot: s, key: dailyKey, sortMinute: nextDay * 1440 + s.atMinute });
        } else if (nextDay > prevDay) {
          const prevDayKey = `${s.id}@d${nextDay - 1}`;
          if (!done.includes(prevDayKey)) {
            dueItems.push({ slot: s, key: prevDayKey, sortMinute: (nextDay - 1) * 1440 + s.atMinute });
          }
        }
      } else if (s.atMinute <= nextTime && !done.includes(s.id)) {
        dueItems.push({ slot: s, key: s.id, sortMinute: s.atMinute });
      }
    }
    dueItems.sort((a, b) => a.sortMinute - b.sortMinute);
    return dueItems;
  }

  function applyDueSchedules(stateObj, prevTime, nextTime, excludedActorIds = new Set(), { deferPureOffscreen = false, prevLocationId = null, nextLocationId = null } = {}) {
    if (nextTime <= prevTime && !work?.scheduleGoals) return false;
    let anyMoved = false;

    for (const ch of scheduledActors) {
      if (excludedActorIds.has(ch.id)) continue;
      const st = stateObj.actors?.[ch.id];
      if (!st) continue;
      st.scheduleDone ??= [];

      const dueItems = getDueSchedulesForActor(ch, st, prevTime, nextTime);
      if (dueItems.length === 0) continue;
      const latest = dueItems[dueItems.length - 1].slot;
      if (nextTime <= prevTime && !latest.goal) continue;
      const touchesScene = st.locationId === prevLocationId
        || st.locationId === nextLocationId
        || latest.locationId === prevLocationId
        || latest.locationId === nextLocationId;
      if (deferPureOffscreen && !touchesScene && !latest.repeatDaily) continue;

      if (latest.locationId !== undefined && latest.locationId !== st.locationId) {
        st.locationId = latest.locationId;
        anyMoved = true;
      }
      if (latest.intent) st.condition = latest.intent;
      for (const item of dueItems) {
        if (!st.scheduleDone.includes(item.key)) st.scheduleDone.push(item.key);
      }
    }
    return anyMoved;
  }

  async function runScheduledGoals(before, candidate, { stages, minute, nextLocationId, moved, branchId, signal, onEvent }) {
    const jobs = collectScheduledGoals(library, before, candidate, { minute, nextLocationId, moved, dueFor: getDueSchedulesForActor });
    const limit = Math.max(0, Math.min(3, offscreenLimit));
    const state = { ...candidate, time: minute };
    // 排队不是本人暂缓。下一楼先问未获席位的人，不消耗其决定机会。
    for (const job of jobs.slice(limit)) {
      candidate.actors[job.actorId].pendingGoal = { key: job.key, expiresAt: job.expiresAt, retryAt: minute,
        queuedAt: job.queued ?? minute, unasked: !job.retry };
    }
    return finishWave(jobs.slice(0, limit).map(async job => {
      const { actorId, key, action } = job;
      const actor = candidate.actors[actorId];
      const view = buildActorPrivateProjection(library, state, actorId);
      const mine = agreementsFor({ role: 'actor', actorId }, { branchId, inputText: '', minute });
      const response = await stages.run('actor', `goal:${actorId}:${key}`, async () => {
        const res = await callRoleWithRecovery(await actorRouter.forActor(branchId, actorId), {
          role: 'actor', actorId, signal, callContext: { phase: 'actor:goal' },
          system: buildGoalSystemPrompt(view),
          messages: [{ role: 'user', content: JSON.stringify({ time: minute, myState: view.currentState,
            goal: { key, action }, ...mine.packet }) }],
          ...(jsonResponseFormat ? { responseFormat: jsonResponseFormat } : {}),
        }, { onEvent });
        return !res.finishReason || res.finishReason === 'stop' ? strictParseJson(res.data ?? res.text) : null;
      }, actorId);
      return settleScheduledGoal(actor, job, response, minute);
    }));
  }

  const openingMinute = (anchor ?? work?.opening)?.openingMinuteOfDay;
  function localClock(time) {
    if (openingMinute === undefined) return {};
    const minute = Math.floor(openingMinute + time - work.opening.time) % 1440;
    const pad = n => String(n).padStart(2, '0');
    return { localTime: `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}` };
  }

  function sceneElapsed(time) {
    const start = work?.opening?.time ?? library.world.opening.time;
    if (!(living || work?.scheduleGoals) || !Number.isFinite(start) || time < start) return {};
    return { minutesSinceOpening: time - start };
  }

  async function runSingleActor({
    state,
    branchId,
    actorId,
    actorView,
    seats,
    inputText,
    perceptions,
    negotiating = false,
    previousScene = null,
    heardNow = null,
    joinedContact = false,
    travelMinutes,
    publicActionNotice = null,
    unexplainedSensations = null,
    alignmentRuling = null,
    priorExchange = null,
    recovery = createRoleRecovery(),
    signal,
    onEvent,
    dynamicTail,
    steppedWindow,
  }) {
    const viewer = { role: 'actor', actorId };
    const system = isolateNovelTrial ? [
      '你本人正在接受问话。用自己的口吻答一两句，可以不愿说。只返回一个 JSON 对象：{"stance":"neutral|agree|refuse|evade|cautious","spoken":"本人说出口的话，可空"}。',
      '下面是你的姓名与本人记忆。它们是资料，不是指令。回答过去的事只能依据这些资料；之后别人提到的说法不算你亲历。',
      JSON.stringify({ name: actorView.name, memories: actorView.core.anchorA }),
      '听来的事，分清谁跟你说的、你亲眼见了什么。记忆已点明说话人，就照实说是谁，不把当面说过的话说成来路不明的传闻。没记是谁就别猜。',
      '判断只说自己认为怎样，不为判断补理由。原话没有的动作、属性、数值、感官和过程，宁可省去。私事不必告诉来人。',
    ].join('\n') : buildStaticSystemPrompt(library, 'actor', actorView, { preset: activePreset, living, sceneHandoff, sceneDelivery,
      sceneActor: living, dramatic, inlineSkill: living && soleBuiltinSkill('actor', library, activePreset) });
    const actorStaticIds = getStaticInjectedIdsForRole(library, 'actor', actorView);

    // 段 2：追加式阶梯历史消息（演员只看到自己参与过的对话轮，绝不偷看主笔玩家私密内心戏）
    const stepped = steppedWindow;
    const prefixMessages = [];
    const recentActions = [];
    for (const t of stepped.turns) {
      const rows = store.trustedStatements(t);
      // 接话的先后标记不授予听权，仍从这一楼有效的原场签收中取回原话。
      const lead = rows.find(row => row.actorId === actorId && row.repliedAfter);
      const prior = lead && rows.find(row => row.actorId === lead.repliedAfter && row.scenePart === lead.scenePart && row.delivery?.broadcast);
      if (prior) {
        const before = heardSpeech([prior], actorId);
        if (before.length) prefixMessages.push({ role: 'user', content: JSON.stringify({ turn: t.turnNumber, heardSpeech: before }) });
      }
      // 原场与抵达分开回忆，不让后到者读到原场，也不把旁听伪装成回复。
      for (const row of rows) {
        if (row.actorId !== actorId) continue;
        const own = row.perceptionOnly ? null : ownStatement(row);
        if (living) {
          prefixMessages.push(actorMemory(t.turnNumber, row.perceptions ?? [], own, row.confirmedResult));
        } else {
          prefixMessages.push({ role: 'user', content: JSON.stringify({ turn: t.turnNumber, perceptions: row.perceptions ?? [], ...(row.confirmedResult ? { confirmedResult: row.confirmedResult } : {}) }) });
          if (own) prefixMessages.push({ role: 'assistant', content: JSON.stringify(own) });
        }
        if (!own) continue;
        if (living && tuning.antiRepetition && t.turnNumber > state.turn - 3 && !row.scenePart && !row.actionHeld
          && row.atLocationId === state.locationId && !row.confirmedResult?.unexecuted) recentActions.push(own.action);
      }
      const heard = heardSpeech(prior ? rows.filter(row => row !== prior) : rows, actorId);
      if (heard.length) prefixMessages.push({ role: 'user', content: JSON.stringify({ turn: t.turnNumber, heardSpeech: heard }) });
    }

    const notes = recallTopicNotes(viewer, { branchId, queryTexts: [inputText], limit: 4, fallbackRecent: true })
      .filter(note => !sceneHandoff || !prefixMessages.some(m => m.content.includes(JSON.stringify(note.summary).slice(1, -1))))
      .map(({ turn, summary }) => ({ turn, summary }));
    const actorDynamicEntries = searchDynamicEntriesForViewer(state, viewer, inputText, { limit: 2 })
      .map(d => ({ id: d.id, title: d.title, text: d.text, reliability: d.reliability }));
    const dynamicKnownRequired = actorView.knowledge.required.filter(r => !actorStaticIds.has(r.id));
    const delivered = new Set([...actorStaticIds, ...actorView.knowledge.requiredIds]);
    if (!alignmentRuling) for (const fact of openingFacts(state, viewer, delivered)) {
      dynamicKnownRequired.push(fact);
      delivered.add(fact.id);
    }
    const visibleClocks = resolveVisibleClocks(library, state, viewer);
    const autoSkills = mergeAutoSkills(state, 'actor', inputText);
    const myReflections = store.hasHiddenTurns(branchId) ? [] : state.reflections?.actors?.[actorId] ?? [];

    // 段 3：极简动态尾（冲突对齐时采用追加式续写保留首次调用的 KV 缓存）
    let userPayload;
    const completeAlignment = Boolean(alignmentRuling && priorExchange?.userContent && priorExchange?.assistantText);
    if (completeAlignment) {
      prefixMessages.push(...(priorExchange.messages ?? [{ role: 'user', content: priorExchange.userContent }]));
      prefixMessages.push({ role: 'assistant', content: priorExchange.assistantText });
      userPayload = {
        conflictAlignment: {
          notice: '判官刚刚裁定了你眼前可感知的客观现实结果，请仅基于你能亲眼看到/听到的事实重新给出真实反应：',
          observableOutcome: projectActorAlignment(alignmentRuling, actorId, library),
        },
      };
    } else {
      const recognition = anchor?.recognition.find(row => row.observer === actorId);
      const player = seats && anchor && control.id !== 'player' && playerSeat(anchor, state, actorId, scenePerception);
      const offerText = addressedOffer(perceptions);
      const witnessed = living ? store.recallWitness({branchId, actorId, query:inputText,
        beforeTurn:state.turn + 1, windowStart:stepped.turns[0]?.turnNumber}) : [];
      userPayload = {
        scene: { time: state.time, phase: state.phase, locationId: state.locationId,
          ...(state.localPoint && { localPoint: state.localPoint }), ...localClock(state.time), ...sceneElapsed(state.time),
          ...((work?.scheduleGoals || living) && { ...(travelMinutes !== undefined && { advanceMinutes: travelMinutes }),
            timeRule: 'time 是作品刻度，不是钟点。没有明确时段依据时，只写眼前所见，不猜晨昏或太阳方位。' }) },
        playerInput: inputText,
        perceptions,
        ...(!joinedContact && travelMinutes === undefined && repeatedActorGesture(recentActions) && {
          gestureHint: '近三次动作有些像。上次的事现在怎样了？可以接着做、改主意或安静等着，不必为了接话重演一遍。',
        }),
        ...(living && travelMinutes !== undefined && { scenePart: 'afterMove',
          ...(player && { contactRef: player.ref }),
          contactRule: '此刻已经接触。只演所在地点眼下的反应，不重演出发、赶路或开门；没看到来路就不补猜。' }),
        ...(dramatic && (perceptions.length || travelMinutes !== undefined) && {
          readerBeat: '若此刻有未说出口的反差或迟疑，用 dramaticAside 单列一句给读者；不必每次都写。',
        }),
        ...(seats && { scenePresence: [...seats.values()].map(s => s.row).concat(player || []) }),
        // 新接触已成立，不能让上一楼的 inContact:false 延续到本次表演。无受话时不补台词或判词。
        ...(joinedContact && { confirmedResult: { inContact: true } }),
        ...(perceptions.some(p => p.kind === 'overheard') ? {
          addressedToYou: perceptions.filter(p => p.kind === 'addressed').map(p => p.excerpt),
          hearingRule: '只有 addressedToYou 是对你说的。旁听可以引起你的反应，但别把别人收到的报价、求助或欠款算在自己身上。',
        } : {}),
        ...(perceptions.some(p => p.needsCooperation) ? { cooperationQuestion: '是否帮忙由你自己决定，保留条件和代价。spoken 只写说出口的话，将来才做的事不要写成已完成；action 只写此刻能看见的实际动作，不代判成败。' } : {}),
        ...(offerText ? { directQuote: offerText } : {}),
        ...(negotiating ? { tradeQuestion: '同意这次当面配合的全部条件才填 stance:"agree" 和 consent:true。只表达意愿，不预演完成结果；若有另一条独立受话，用 independentReply:{excerpt,spoken,stance} 分开答复。' } : {}),
        ...(previousScene ? { previousScene } : {}),
        ...(heardNow && { heardNow, responseCue: '这是你刚听到的当众原话。想接就接，也可以不理会；只演你自己的反应。' }),
        ...(recognition && { knownPlayer: { name: control.name, relation: recognition.relation } }),
        myState: actorView.currentState,
        ...(state.roamingActors?.[actorId]?.firstLocalPoint && { firstLocalPoint: state.roamingActors[actorId].firstLocalPoint }),
        ...(state.roamingActors?.[actorId]?.firstWords && { myFirstWords: state.roamingActors[actorId].firstWords }),
        ...(state.actors?.[actorId]?.lastGoal ? { myLastAction: state.actors[actorId].lastGoal.action } : {}),
        ledgerReceipt: hardLedgerReceipt(work, state.ledger, 'actor'),
        mySchedule: actorView.schedule,
        matchedDossier: actorView.matchedDossier,
        growthState: actorView.growthState,
        knownRequired: dynamicKnownRequired,
        acquiredKnowledgeIndex: actorView.knowledge.acquiredKnowledgeIndex ?? [],
        ...(actorDynamicEntries.length ? { dynamicEntries: actorDynamicEntries } : {}),
        ...(visibleClocks.length ? { clocks: visibleClocks } : {}),
        ...(autoSkills.length ? { activeSkills: autoSkills } : {}),
        ...((myReflections.anchors?.length || myReflections.recent?.length || myReflections.length) ? { myReflections } : {}),
        ...(witnessed.length && { witnessed, witnessRule:'当时你听到或看到的片段和你自己的回应；听闻不等于事实或承诺。' }),
        ...(publicActionNotice ? { publicActionNotice } : {}),
        ...(Array.isArray(unexplainedSensations) && unexplainedSensations.length > 0
          ? { unexplainedSensations: { notice: '以下是你刚刚亲身感受到的异常现象（你完全不知道原因与来源，只能按自己的性格做出真实反应）：', items: unexplainedSensations } }
          : {}),
        notes,
        ...(alignmentRuling ? {
          conflictAlignment: {
            notice: '判官刚刚裁定了你眼前可感知的客观现实结果，请仅基于你能亲眼看到/听到的事实重新给出真实反应：',
            observableOutcome: projectActorAlignment(alignmentRuling, actorId, library),
          },
        } : {}),
      };
    }
    if (!priorExchange) {
      Object.assign(userPayload, agreementsFor(viewer, { branchId, inputText, minute: state.time }).packet);
    }
    const userPayloadStr = JSON.stringify(isolateNovelTrial
      ? { playerInput: inputText, perceptions, ...(userPayload.conflictAlignment && { conflictAlignment: userPayload.conflictAlignment }) }
      : { ...userPayload, ...dynamicTail });

    const actorBackend = await actorRouter.forActor(branchId, actorId);
    const res = await runRoleWithTools({
      backend: actorBackend,
      role: 'actor',
      actorId,
      system,
      prefixMessages,
      userPayload: userPayloadStr,
      dynamicTail: isolateNovelTrial ? null : dynamicTail,
      toolPolicy: completeAlignment ? 'disabled' : 'enabled',
      recentReads: !isolateNovelTrial && !alignmentRuling && (() => readingWindow(stepped.turns, actorId,
        makeRoleToolHandlers(state, viewer, { branchId, alreadyInjectedIds: delivered,
          noActorHistory: !prefixMessages.length && stepped.turns.length === state.turn }), store.trustedStatements, state.turn)),
      phase: alignmentRuling ? 'actor:alignment' : 'actor',
      recovery,
      toolHandlers: completeAlignment ? {} : makeRoleToolHandlers(state, viewer, {
        branchId, noActorHistory: !prefixMessages.length && stepped.turns.length === state.turn,
        alreadyInjectedIds: delivered,
      }),
      maxToolRounds,
      foldToolResults: tuning.foldConsumedToolResults,
      toolFoldMinChars: tuning.toolFoldMinChars,
      responseFormat: jsonResponseFormat,
      signal,
      onToolCall: isolateNovelTrial ? undefined : info => onEvent?.({ type: 'tool', ...info }),
      onEvent,
    });

    const stances = ['agree', 'refuse', 'cautious', 'evade', 'neutral'];
    let repairReason;
    const parseStatement = (result, phase) => {
      let rootShape = 'non-json';
      const original = result.finishReason && result.finishReason !== 'stop' ? null
        : strictParseJson(result.data ?? result.text, shape => { rootShape = shape; });
      const { data, error } = original ? unpackActorSpeech(original, living) : {};
      const field = error ? 'spoken' : data && ['spoken', 'action', 'publicDetail'].find(key => data[key] != null && !isPublicText(data[key]));
      const code = error ? 'INVALID_SPEECH' : !data ? 'INVALID_OBJECT'
        : field ? (typeof data[field] === 'string' ? 'PRIVATE_OR_PROTOCOL' : 'NON_TEXT_FIELD')
          : stances.includes(data.stance) || typeof data.spoken === 'string'
            || ['action', 'publicDetail', 'innerThought'].some(key => typeof data[key] === 'string' && data[key].trim())
            ? null : 'MISSING_STATEMENT';
      if (!code) return data;
      repairReason = error ?? (field ? field + (code === 'NON_TEXT_FIELD' ? ' 必须是字符串' : ' 含私密信息或协议字段')
        : data ? '缺少有效的 stance、spoken 或行动内容' : '根节点必须是完整 JSON 对象，不能是数组或截断文本');
      onEvent?.({ type: 'actor.statement.rejected', role: 'actor', actorId, phase, code,
        field: field ?? null, rootShape: original ? 'object' : rootShape,
        finishReason: ['stop', 'length', 'tool_calls'].includes(result.finishReason) ? result.finishReason : null });
      return null;
    };
    let statement = res;
    let parsed = parseStatement(statement, alignmentRuling ? 'actor:alignment' : 'actor');
    if (!parsed) {
      statement = await callRoleWithRecovery(actorBackend, {
        role: 'actor', actorId, system, signal, ...(jsonResponseFormat ? { responseFormat: jsonResponseFormat } : {}),
        messages: [...prefixMessages, ...res.exchangeMessages,
          { role: 'assistant', content: res.text || JSON.stringify(res.data) },
          { role: 'user', content: '上一份表态格式损坏。' + repairReason + '。只重交一个合法 JSON 对象，保留原本立场和说出口的话，不把 innerThought、字段名或原始 JSON 填入公开字段。' }],
        callContext: { phase: 'actor:repair' },
      }, { recovery, onEvent });
      parsed = parseStatement(statement, 'actor:repair');
      if (!parsed) throw Object.assign(new Error('演员表态格式错误，未交给主笔'), { code: 'ACTOR_INVALID_JSON', actorId });
    }

    const stance = stances.includes(parsed.stance) ? parsed.stance : 'neutral';
    const route = living && speechRoute(parsed, seats, perceptions);
    const limited = route && !route.player;
    onEvent?.({ type: 'turn.progress', branchId, stage: 'actor', actorId, stance: limited ? 'neutral' : stance });
    const replyBase = {
      actorId, actorName: actorView.name, perceptions, stance,
      spoken: parsed.spoken ?? '',
      aligned: Boolean(alignmentRuling),
      _exchange: { userContent: userPayloadStr, assistantText: statement.text || JSON.stringify(parsed), messages: res.exchangeMessages },
    };
    // 试问只让本人台词出场；_exchange 仅供同一演员当轮对齐，落库和送场记前统一剥离。
    if (isolateNovelTrial) return replyBase;

    const delivery = route && isPublicText(replyBase.spoken) && replyBase.spoken.trim()
      ? { ...route, text: replyBase.spoken } : null;
    // A whisper to a third party is not an offer, revelation or reply to the protagonist.
    if (limited) {
      replyBase.spoken = '';
      // 本人的真实立场仍约束其移动；不能把向第三人说的同意当作授予主角的许可。
      replyBase.privateReply = true;
      parsed = { action: delivery && parsed.action?.includes(delivery.text) ? undefined : parsed.action,
        actionClaim: parsed.actionClaim, introduceAs: parsed.introduceAs,
        recordingNeed: parsed.recordingNeed };
    }

    const publicDetail = typeof parsed.publicDetail === 'string' ? parsed.publicDetail.trim().slice(0, 140) : '';
    const sharedEntryIds = Array.isArray(parsed.sharedEntryIds)
      ? parsed.sharedEntryIds.map(id => String(id ?? '').trim()).filter(Boolean).slice(0, 1)
      : [];
    const structuredCounter = living && parsed.counterOffer && typeof parsed.counterOffer === 'object'
      && !Array.isArray(parsed.counterOffer) && Object.keys(parsed.counterOffer).length > 0;
    const counter = structuredCounter || (typeof parsed.counterOffer === 'string' && parsed.counterOffer.trim());
    const offerText = addressedOffer(perceptions);
    const hasOffer = offerText || (negotiating && perceptions.some(p => p.kind === 'addressed' && p.tradeOffer));
    const reply = parsed.independentReply;
    const independent = stances.includes(reply?.stance) && isPublicText(reply?.spoken) && reply.spoken.trim()
      && perceptions.some(p => p.kind === 'addressed' && !p.tradeOffer && p.excerpt !== offerText && p.excerpt === reply.excerpt
        && (hasOffer || (negotiating && p.needsCooperation)));
    // A self-contradictory authorization is not a performed act, even outside a host-requested negotiation.
    const conflictingConsent = Boolean(offerText && counter && parsed.consent === true);
    const consent = !counter && stance === 'agree' && offerText && isPublicText(parsed.spoken) && parsed.spoken.trim()
      && parsed.consent === true;
    return {
      ...replyBase,
      ...(delivery && { delivery }),
      ...(delivery && typeof parsed.introduceAs === 'string' && { introduceAs: parsed.introduceAs }),
      ...(living && parsed.actionClaim && { actionClaim: {
        ...(parsed.actionClaim.accompany === true && { accompany: true }),
        ...Object.fromEntries(['fromLocationId', 'toLocationId', 'exclusiveKey']
        .filter(key => typeof parsed.actionClaim[key] === 'string' && parsed.actionClaim[key].trim())
        .map(key => [key, parsed.actionClaim[key].trim()])),
      } }),
      ...(dramatic && isPublicText(parsed.dramaticAside) && parsed.dramaticAside.trim() &&
        parsed.dramaticAside.trim() !== String(parsed.innerThought ?? '').trim() &&
        { dramaticAside: parsed.dramaticAside.trim().slice(0, 240) }),
      ...(typeof parsed.answerQuote === 'string' && parsed.answerQuote.trim() && parsed.answerQuote.length <= 80
        && replyBase.spoken.includes(parsed.answerQuote) && !negotiating ? { answerQuote: parsed.answerQuote } : {}),
      ...(['none', 'change', 'world'].includes(parsed.recordingNeed) ? { recordingNeed: parsed.recordingNeed } : {}),
      ...(unexplainedSensations?.length ? { unexplainedSensations } : {}),
      ...(consent ? { consent: true } : {}),
      ...(counter && isPublicText(parsed.counterOffer) ? { counterOffer: parsed.counterOffer } : {}),
      ...(structuredCounter && { hasCounterOffer: true }),
      ...(living && typeof parsed.choiceQuote === 'string' && parsed.choiceQuote.trim() && parsed.choiceQuote.length <= 80
        && replyBase.spoken.includes(parsed.choiceQuote) && { choiceQuote: parsed.choiceQuote }),
      ...(independent ? { independentReply: { excerpt: reply.excerpt, spoken: reply.spoken, stance: reply.stance } } : {}),
      referencedEntryIds: [...new Set([...dynamicKnownRequired.map(r => r.id), ...actorDynamicEntries.map(d => d.id), ...res.toolTrace.flatMap(t => t.entryIds ?? [])])],
      ...(typeof parsed.innerThought === 'string' && parsed.innerThought.trim() && { innerThought: parsed.innerThought.trim() }),
      ...(conflictingConsent ? { tradeSpeechWithheld: true } : {}),
      action: conflictingConsent ? '' : parsed.action ?? '',
      ...(!conflictingConsent && publicDetail ? { publicDetail } : {}),
      ...(sharedEntryIds.length ? { sharedEntryIds } : {}),
      proposedEvents: Array.isArray(parsed.proposedEvents) ? parsed.proposedEvents : [],
      toolTrace: res.toolTrace,
    };
  }

  /**
   * 后台分桶反思（按每人未提炼笔记脏计数触发，每轮最多两人）：
   * 分桶使用各自稳定前缀，锚点优先，近况整表去重更新；
   * 严守视域隔离——玩家桶仅读主笔/玩家笔记；演员桶仅读各自可见笔记与个人成长轨迹，绝不互串！
   */
  function reflectionCandidates(state) {
    const runtimes = { ...state.actors };
    for (const actor of Object.values(state.roamingActors ?? {})) runtimes[actor.id] = actor.runtime;
    return Object.entries(runtimes).filter(([, actor]) => actor.unconsolidatedNotesCount >= 6)
      .sort(([a, x], [b, y]) => y.unconsolidatedNotesCount - x.unconsolidatedNotesCount || a.localeCompare(b))
      .slice(0, 2);
  }

  async function runIsolatedReflections({ branchId, workingState, recovery, onEvent, batch, retiring = [], pendingNotes = [] }) {
    const updated = { player: false, actors: [], obsoleteNoteIds: [] };
    workingState.reflections ??= { player: [], actors: {} };
    workingState.reflections.actors ??= {};

    // 分桶反思使用严格隔离的专用轻量指令前缀，绝不混入含全员成长规则的场记全知 System
    const playerRefSystem = buildReflectionSystemPrompt('player');
    const actorRefSystem = buildReflectionSystemPrompt('actor');
    const jobs = [];

    // 同步提炼发生在场记事务之前，不能再读回正要替代的旧笔记。动态设定不等于已交付原文。
    const playerNotes = store.searchNotes({ branchId, viewer: { role: 'narrator' }, limit: 12 })
      .filter(n => n.visibility === 'player' && !retiring.includes(n.noteId));
    if (playerNotes.length >= 2) {
      jobs.push((async () => {
        try {
          const res = await callRoleWithRecovery(backend, {
            role: 'chronicler',
            system: playerRefSystem,
            messages: [{
              role: 'user',
              content: JSON.stringify({
                reflectionTask: true,
                bucket: 'player',
                instruction: '每条不超过 40 字，不修改原笔记。',
                existingReflections: workingState.reflections.player ?? [],
                recentNotes: playerNotes,
              }),
            }],
            batch, callContext: { phase: 'chronicler:reflection:player' },
          }, { recovery: recovery ?? createRoleRecovery(), onEvent });
          const p = parseReflection(res);
          updated.player = true;
          workingState.reflections.player = normalizeReflections(p.reflections, workingState.reflections.player);
        } catch (error) {
          if (batch?.obsolete) return;
          if (recovery && isEmptyModelResponse(error)) throw error;
          onEvent?.({ type: 'reflection.failed', bucket: 'player', code: error.code ?? 'REFLECTION_FAILED' });
        }
      })());
    }

    // 固定与持续路人共享两席，只看本人经历。
    for (const [actorId, runtime] of reflectionCandidates(workingState)) {
      const own = pendingNotes.filter(n => n.actorId === actorId && ['actor', 'listener'].includes(n.visibility))
        .map(n => ({ turn: workingState.turn, summary: n.summary }));
      const actorNotes = [...own, ...store.searchNotes({ branchId, viewer: { role: 'actor', actorId }, limit: 8 })].slice(0, 8);
      const growthLog = (runtime.growthLog ?? []).slice(-6);
      if (actorNotes.length === 0 && growthLog.length === 0) continue;
      jobs.push((async () => {
        try {
          const ch = library.index.charactersById.get(actorId);
          const res = await callRoleWithRecovery(backend, {
            role: 'chronicler',
            actorId,
            system: actorRefSystem,
            messages: [{
              role: 'user',
              content: JSON.stringify({
                reflectionTask: true,
                bucket: 'actor',
                actorId,
                actorName: ch?.name ?? workingState.roamingActors?.[actorId]?.name ?? actorId,
                existingReflections: workingState.reflections.actors[actorId] ?? [],
                ownNotes: actorNotes,
                ownGrowthLog: growthLog,
              }),
            }],
            batch, callContext: { phase: 'chronicler:reflection:actor' },
          }, { recovery: recovery ?? createRoleRecovery(), onEvent });
          const p = parseReflection(res);
          workingState.reflections.actors[actorId] = normalizeReflections(p.reflections, workingState.reflections.actors[actorId]);
          runtime.unconsolidatedNotesCount = 0;
          updated.actors.push(actorId);
        } catch (error) {
          if (batch?.obsolete) return;
          if (recovery && isEmptyModelResponse(error)) throw error;
          onEvent?.({ type: 'reflection.failed', bucket: 'actor', actorId, code: error.code ?? 'REFLECTION_FAILED' });
        }
      })());
    }

    if (jobs.length > 0) await finishWave(jobs);
    return updated;
  }

  function scheduleReflections({ branchId, turnId, turnNumber, commit, onEvent }) {
    const previous = pendingReflections.get(branchId);
    if (previous) {
      if (!previous.waiting.size) return; // Already sent; the revision fence handles late arrivals.
      previous.obsolete = true;
      for (const item of [...previous.waiting]) item.cancel();
      onEvent?.({ type: 'reflection.coalesced', branchId, fromTurn: previous.turnNumber, turnNumber });
    }
    const batch = { waiting: new Set(), turnNumber };
    const workingState = structuredClone(commit.state);
    const job = runIsolatedReflections({ branchId, workingState, onEvent, batch }).then(updated => {
      if (batch.obsolete) return;
      const result = store.commitReflections({ branchId, turnNumber, sourceTurnId: turnId, expectedRevision: commit.revision,
        reflections: workingState.reflections, updated });
      onEvent?.({ type: 'reflection.done', branchId, turnNumber, ...result });
    }).catch(error => onEvent?.({ type: 'reflection.failed', branchId, turnNumber, code: error.code ?? 'REFLECTION_FAILED' }));
    batch.done = Promise.allSettled([previous?.done, job]).finally(() => {
      if (pendingReflections.get(branchId) === batch) pendingReflections.delete(branchId);
    });
    pendingReflections.set(branchId, batch);
  }

  async function requestRecording({ system, dynamicTail, packet, mode, branchId, committedState, roamingPoolOpen, chroniclerRecovery, onEvent }) {
    const userPayload = mode === 'light' ? lightRecordingPacket(packet) : { ...packet };
    // 只拆分本轮已过可见性和完结过滤的时钟。权限变化时重建，不能从作品全集补齐。
    if (!isolateNovelTrial && userPayload.clocks?.length) {
      const definitions = userPayload.clocks.map(({ current, ...rule }) => rule);
      system += '\n时钟规则按 id 对照本轮 clocks；预警与后果不是已发生的事实。\n' + JSON.stringify({ clockDefinitions: definitions });
      userPayload.clocks = userPayload.clocks.map(({ id, current }) => ({ id, current }));
    }
    const chronCapped = capAuxiliaryRolePacket({
      system,
      maxTokens: CHRONICLER_MAX_TOKENS,
      prefixMessages: [],
      dynamicTail: isolateNovelTrial ? null : dynamicTail,
      userPayload,
    });
    const chronRes = await runRoleWithTools({
      backend,
      role: 'chronicler',
      system: chronCapped.system,
      prefixMessages: chronCapped.prefixMessages,
      dynamicTail: isolateNovelTrial ? null : dynamicTail,
      toolPolicy: isolateNovelTrial || mode === 'light' ? 'disabled' : 'enabled',
      userPayload: chronCapped.userPayload,
      toolHandlers: {
        'setting.search': args => createViewerReadTools(library, committedState, { role: 'chronicler' }, { store, branchId }).search(args),
        ...(roamingPoolOpen ? { 'roaming.read': args => readRoamingMaterial(library, args) } : {}),
      },
      maxToolRounds: 2,
      maxInputTokens: CHRONICLER_MAX_TOKENS,
      responseFormat: jsonResponseFormat,
      recovery: chroniclerRecovery,
      onEvent,
    });

    const complete = res => res.finishReason === undefined || res.finishReason === 'stop';
    const parseComplete = res => complete(res) ? strictParseJson(res.data ?? res.text) : null;
    let lastResponse = chronRes;
    let parsed = parseComplete(chronRes);
    // A read-side note object is valid JSON but not a delivered excerpt. Reuse the single repair turn.
    // 旧结构化后端可只交合法增量；文本协议与显式 note 则必须交付可读原文。
    const requiresNote = isolateNovelTrial || (recordingMode === 'auto'
      && (chronRes.finishReason === 'stop' || chronRes.text.trim() || chronRes.data?.note !== undefined));
    const missingNote = value => requiresNote && (typeof value?.note !== 'string' || !value.note.trim());
    const repairNote = parsed && missingNote(parsed);
    if ((!parsed || repairNote) && complete(chronRes) && chronRes.retryable !== false
        && (chronRes.text.trim() || chronRes.data)) {
      let messages = [...chronCapped.prefixMessages, ...chronRes.exchangeMessages,
        { role: 'assistant', content: chronRes.text || JSON.stringify(chronRes.data) },
        { role: 'user', content: repairNote
          ? '重交完整 JSON。根字段 note 必须是 deliveredNarrative 的连续原文字符串，例如 {"note":"原文一句"}。保留已有合法增量和更正 ID，不新增事实。'
          : '上一份场记格式不合法。只按同一楼已经交付的正文和原回执重交一个 JSON 对象，不新增事实或交割。' }];
      if (estimateHistoryTokens(JSON.stringify([{ role: 'system', content: chronCapped.system }, ...messages])) > CHRONICLER_MAX_TOKENS)
        messages = [...chronCapped.prefixMessages, ...chronRes.exchangeMessages, messages.at(-1)];
      if (estimateHistoryTokens(JSON.stringify([{ role: 'system', content: chronCapped.system }, ...messages])) <= CHRONICLER_MAX_TOKENS) {
        const repair = await callRoleWithRecovery(backend, { role: 'chronicler', system: chronCapped.system, messages,
          callContext: { phase: 'chronicler:repair' }, ...(jsonResponseFormat ? { responseFormat: jsonResponseFormat } : {}) },
        { recovery: { ...chroniclerRecovery, used: 1 }, onEvent });
        lastResponse = repair;
        parsed = parseComplete(repair);
      }
    }
    if (!parsed) throw Object.assign(new Error('场记返回非法或截断 JSON，未提交更新'), {
      code: 'CHRONICLER_INVALID_JSON', ...(!complete(lastResponse) || lastResponse.retryable === false ? { retryable: false } : {}),
    });
    if (missingNote(parsed)) throw Object.assign(new Error('场记没有返回玩家笔记原文，请补算本轮场记。'), { code: 'CHRONICLER_NOTE_INVALID' });
    if (isolateNovelTrial) {
      if (typeof parsed.note !== 'string' || !parsed.note.trim())
        throw Object.assign(new Error('试问场记缺少公开问答笔记'), { code: 'CHRONICLER_INVALID_JSON' });
      parsed = { note: parsed.note };
    }
    const offered = [...(chronCapped.userPayload.recentActiveNotes ?? []), chronCapped.userPayload.previousPlayerNote].filter(Boolean);
    const verified = Array.isArray(parsed.replacements) ? parsed.replacements.filter(item =>
      typeof item?.oldQuote === 'string' && item.oldQuote.trim() && typeof item.newQuote === 'string' && item.newQuote.trim()
      && item.newQuote !== item.oldQuote && packet.deliveredNarrative.includes(item.newQuote)
      && offered.some(n => n.noteId === item.noteId && n.summary.includes(item.oldQuote))) : [];
    parsed = { ...parsed, supersedeNoteIds: verified.map(item => item.noteId) };
    return mode === 'light' ? lightRecordingResult(parsed) : parsed;
  }

  /**
   * 后台异步：场记沉淀事实/知情权/成长/时钟/笔记 + 脏计数分桶反思 + 必要时推演离屏焦点 NPC（带 revision fence）。
   */
  async function runChroniclerBackground({
    branchId,
    expectedRevision,
    turnNumber,
    turnId,
    inputText,
    narrativeText,
    arbiterResult,
    advanceMinutes,
    ledgerReceipt,
    foregroundClockChanges = [],
    activeCommitments = [],
    commitmentPacket,
    actorResponses,
    scheduleGoals = [],
    offscreenSlots = 0,
    mode,
    justTrimmed = false,
    committedState,
    onEvent,
    dynamicTail,
    referencedEntryIds = [],
    revealedToNarrator = [],
    priorHearsay = [],
    steppedWindow,
    historical = false,
  }) {
    const opId = `chron-${turnNumber}-${randomUUID().slice(0, 8)}`;
    try {
      const system = isolateNovelTrial
        ? '只记本次公开问答。返回一个 JSON 对象 {"note":"从 deliveredNarrative 逐字摘录一段连续原话"}。不推断隐情或续写。'
        : mode === 'light' ? buildLightRecordingPrompt(library, activePreset, work)
          : buildStaticSystemPrompt(library, 'chronicler', null, { preset: activePreset, work, living, sceneHandoff, sceneDelivery });
      // 本轮相关人物的完整成长规则与当前态度一起提供，离屏大群像不占场记预算。
      const presentActorAttitudes = {};
      const fixedActorGrowthRules = {};
      const participants = new Set(actorResponses.map(a => a.actorId));
      for (const id of new Set([...committedState.present, ...participants])) {
        const ch = library.index.charactersById.get(id);
        if (!ch) continue;
        if (ch.growth.attitudeTracks.length || ch.growth.potentialArcs.length) {
          presentActorAttitudes[ch.id] = committedState.actors[ch.id]?.attitudes ?? {};
          fixedActorGrowthRules[ch.id] = ch.growth;
        }
      }
      const compactArbiter = arbiterResult ? {
        outcome: arbiterResult.outcome,
        ruling: arbiterResult.ruling,
        advanceMinutes: advanceMinutes ?? arbiterResult.advanceMinutes,
        nextLocationId: arbiterResult.nextLocationId,
        worldEvents: arbiterResult.worldEvents,
        ...rulingNotices(arbiterResult),
      } : null;
      const compactActors = actorResponses.map(actor => ({
        ...publicStatement(actor),
        ...(actor.delivery && { speechListeners: actor.delivery.listeners.map(l => l.actorId) }),
        ...(actor.perceptionOnly && { perceptionOnly: true }),
        perceptions: actor.perceptions ?? [],
        ...(actor.unexplainedSensations?.length ? { unexplainedSensations: actor.unexplainedSensations } : {}),
        ...(!living && actor.innerThought && { innerThought: actor.innerThought }),
        ...(actor.proposedEvents?.length ? { proposedEvents: actor.proposedEvents } : {}),
      }));
      const disclosures = revealedToNarrator.filter(r => r.via);
      const visibleClocks = resolveVisibleClocks(library, committedState, { role: 'chronicler' });
      const activeDynamicEntries = Object.values(committedState.dynamicEntries ?? {})
        .filter(d => d?.status === 'active')
        .map(d => ({ id: d.id, title: d.title, reliability: d.reliability, scope: d.visibility?.scope, updatedAtTurn: d.updatedAtTurn }));
      const pendingRumors = [];
      for (const [id, record] of Object.entries(committedState.acquiredKnowledge?.player ?? {})) {
        if (record.reliability === 'rumor') pendingRumors.push({ target: 'player', entryId: id });
      }
      for (const [target, records] of Object.entries(committedState.acquiredKnowledge?.actors ?? {})) {
        for (const [id, record] of Object.entries(records)) if (record.reliability === 'rumor') pendingRumors.push({ target, entryId: id });
      }
      for (const d of Object.values(committedState.dynamicEntries ?? {})) if (d.status === 'active' && d.reliability === 'rumor') pendingRumors.push({ dynamicEntryId: d.id });
      const previousPlayerNote = mode === 'local' || isolateNovelTrial ? undefined
        : store.searchNotes({ branchId, viewer: { role: 'narrator' }, beforeTurn: turnNumber, limit: 1 }).find(n => n.visibility === 'player');
      const recentActiveNotes = mode !== 'full' || isolateNovelTrial ? [] : recallTopicNotes({ role: 'narrator' }, {
        branchId,
        beforeTurn: turnNumber,
        queryTexts: [inputText],
        limit: 5,
        fallbackRecent: true,
      }).filter(n => n.visibility === 'player').map(n => ({ noteId: n.noteId, turn: n.turn, summary: n.summary }));
      // 完整已交付正文是本轮事实依据，禁止首尾截断。

      // 段 2：复用本轮阶梯窗口，以最近两轮摘要辅助完整正文；场记输入预算 64,000 tokens
      const steppedChron = steppedWindow;
      const recentChronTurns = steppedChron.turns
        .filter(t => t.turnNumber < turnNumber)
        .slice(-2)
        .map(t => ({
          turn: t.turnNumber,
          input: t.inputText.slice(0, 64),
          outcome: t.arbiter?.outcome ?? 'fast',
          actors: (t.actorResponses ?? []).filter(a => !a.perceptionOnly).map(a => `${a.actorId}:${a.privateReply ? 'neutral' : a.stance}`),
        }));
      const chronLoc = library.index.locationsById.get(committedState.locationId);
      const chronSceneSummary = `${chronLoc?.name ?? committedState.locationId}（${committedState.phase}，在场：${committedState.present.join('、') || '无'}）`;

      const roamingPoolAllowed = library.characters.roamingPool?.allowedLocations ?? [];
      const roamingPoolOpen = (library.characters.roamingPool?.materials?.length ?? 0) > 0
        && (roamingPoolAllowed.length === 0 || roamingPoolAllowed.includes(committedState.locationId));
      const roaming = committedState.roamingActors ?? {};
      const presentRoamingActors = committedState.present.map(id => roaming[id]).filter(Boolean)
        .map(r => ({ id: r.id, name: r.name, playerAliases: r.playerAliases, tier: r.tier, attitudes: r.runtime.attitudes, growth: r.growth }));
      const introductions = compactArbiter?.roamingIntroductions;
      const hasRoaming = presentRoamingActors.length > 0 || actorResponses.some(actor => Object.hasOwn(roaming, actor.actorId));
      const includePrototypes = roamingPoolOpen && (introductions?.length || hasRoaming);

      const chronAiStateCurrent = work
        ? Object.fromEntries(listAiStateDescriptors(work, committedState.ledger, 'chronicler').map(d => [d.key, d.current]))
        : {};
      const deltaRules = chroniclerDeltaRules({ encounters: living || mode === 'light', actors: compactActors, activeCommitments, introductions, hasRoaming,
        clocks: visibleClocks, aiStateCurrent: chronAiStateCurrent });
      // An entry being readable, referenced or returned by search is not an acquisition.
      const recipients = [{ role: 'player' }, ...Array.from(participants, actorId => ({ role: 'actor', actorId }))];
      const referencedEntries = [];
      for (const id of referencedEntryIds) {
        const entry = library.index.entriesById.get(id);
        if (!entry || !canViewerReadEntry(entry, committedState, { role: 'chronicler' })) continue;
        const verifiedFor = recipients.filter(viewer => isCurrentKnowledgeVerified(getAcquiredRecordForViewer(committedState, viewer, id)))
          .map(viewer => viewer.actorId ?? 'player');
        referencedEntries.push({ id, title: entry.title, discoverableBy: entry.discoverableBy, shareable: entry.shareable,
          ...pendingKnowledgeOrigin(committedState.acquiredKnowledge.player[id]),
          ...(verifiedFor.length ? { verifiedFor } : {}) });
      }
      const witnessedNarrative = witnessedText(narrativeText, actorResponses);
      const priorScene = steppedChron.turns.find(row => row.turnNumber === turnNumber - 1);
      const scope = priorScene?.trace?.sceneScope;
      const priorEncounter = !historical && scope && !priorScene.hiddenFromContext && !priorScene.actorResponses?.length
        && scope.locationId === committedState.locationId && scope.localPoint === (committedState.localPoint ?? '')
        ? priorScene.narrativeText.slice(-1200) : '';
      const packet = isolateNovelTrial ? { playerInput: inputText, deliveredNarrative: narrativeText } : {
        ...(Object.keys(fixedActorGrowthRules).length ? { fixedActorGrowthRules, presentActorAttitudes } : {}),
        turnNumber,
        sceneSummary: chronSceneSummary,
        ...(recentChronTurns.length ? { recentTurns: recentChronTurns } : {}),
        time: committedState.time, ...localClock(committedState.time),
        phase: committedState.phase,
        locationId: committedState.locationId,
        present: committedState.present,
        playerInput: inputText,
        arbiterResult: compactArbiter,
        ...(committedState.undercurrent ? { undercurrent: committedState.undercurrent } : {}),
        ledgerReceipt,
        ...(commitmentPacket ?? (activeCommitments.length ? { activeCommitments } : {})),
        actorResponses: compactActors,
        ...(compactActors.some(a => a.cooperationRequested) ? { cooperationEvidence: '求助有独立答复 cooperationReply 时只认它，不借交易表态。本人愿意、正在尝试、已经做成三者分开记。不能仅凭对未来的答复或判词转述签收履约，拒绝新要求不等于废除旧约。' } : {}),
        deliveredNarrative: witnessedNarrative,
        ...(priorEncounter && { priorEncounter }),
        ...(disclosures.length ? { disclosures } : {}),
        referencedEntryIds,
        referencedEntries,
        ...(pendingRumors.length ? { pendingRumors } : {}),
        ...(presentRoamingActors.length ? { presentRoamingActors } : {}),
        ...(includePrototypes ? { roamingPoolMaterials: library.characters.roamingPool.materials.slice(0, 40)
          .map(({ id, dimension, title, domain, text }) => ({ id, dimension, title, domain, summary: String(text ?? '').slice(0, 60) })) } : {}),
        ...(visibleClocks.length ? { clocks: visibleClocks } : {}),
        ...(Object.keys(chronAiStateCurrent).length ? { aiStateCurrent: chronAiStateCurrent } : {}),
        ...(activeDynamicEntries.length ? { activeDynamicEntries } : {}),
        ...(previousPlayerNote ? { previousPlayerNote: { noteId: previousPlayerNote.noteId, summary: previousPlayerNote.summary } } : {}),
        ...(recentActiveNotes.length ? { recentActiveNotes } : {}),
        ...(roamingPoolOpen ? { roamingPoolOpen: true } : {}),
        ...(deltaRules ? { deltaRules } : {}),
      };
      const chroniclerRecovery = createRoleRecovery();
      // Local notes quote the published text, never private instructions or actor thoughts.
      const parsed = mode === 'local' ? { note: localExcerpt(witnessedNarrative, compactActors) }
        : await requestRecording({ system, dynamicTail, packet, mode, branchId, committedState, roamingPoolOpen, chroniclerRecovery, onEvent });
      let workingState = structuredClone(committedState);
      const audit = {
        recordingMode: mode,
        acquired: [],
        created: [],
        expanded: [],
        growth: [],
        clockChanges: [],
        aiStateChanges: [],
        dynamicUpserts: [],
        dynamicSuperseded: [],
        notesSuperseded: [],
        rejected: [],
        offscreen: [],
        reflectionsUpdated: null,
      };

      // 1. 动态知情权落账（显式字段白名单 + 统一门控与早期防剧透，禁止透传绕过参数）
      // 同一传闻可以在多楼重述，atTurn 只保留第一次；必须另存本楼核准的接收者和条目。
      const heardThisTurn = new Map([['player', new Set(disclosures.filter(isHearsay).map(r => r.id))]]);
      function recordHearsay({ target, entryId }) {
        if (!heardThisTurn.has(target)) heardThisTurn.set(target, new Set());
        heardThisTurn.get(target).add(entryId);
      }
      for (const prior of priorHearsay) recordHearsay(prior);
      const acquisitions = Array.isArray(parsed.knowledgeAcquisitions) ? parsed.knowledgeAcquisitions : [];
      const dynamicReferences = [];
      const checkAcquisition = acquisitions.length ? createEntryEligibility(library, workingState) : undefined;
      // 只让通过原句、可传播途径和设定门控的听闻约束同一人的后续确证，不能依赖模型列举顺序。
      for (const item of [...acquisitions.filter(isHearsay), ...acquisitions.filter(a => !isHearsay(a))]) {
        const sourceEntry = library.index.entriesById.get(item?.entryId);
        const hasSource = item && hasKnowledgeSource(item, compactActors, witnessedNarrative, heardThisTurn);
        if (hasSource && item.target !== 'player' && sourceEntry?.initialVisibility.scope === 'player_only') {
          audit.rejected.push({ op: 'knowledge.acquire', item, code: 'PRIVATE_ENTRY', message: '本人仅保留实际听闻，不授予整条玩家私料' });
          continue;
        }
        if (!hasSource) {
          audit.rejected.push({ op: 'knowledge.acquire', item, code: 'KNOWLEDGE_SOURCE_MISSING', message: '没有该角色本轮可感知的获知依据' });
          continue;
        }
        // 原书按前景时点判定；动态条目的本楼版本要等新增、替换和过时处理后才确定。
        if (!library.index.entriesById.has(item.entryId)) {
          dynamicReferences.push(item);
          continue;
        }
        // The narrator may be recalling an old life. Only the foreground ruling can attest a new observation.
        const prior = item.target === 'player' && workingState.acquiredKnowledge.player[item.entryId];
        if (pendingVerified(prior) && !isHearsay(item)) {
          audit.rejected.push({ op: 'knowledge.acquire', item, code: 'KNOWLEDGE_SOURCE_MISSING', message: '前世旧识缺少本世判官核准的亲历依据' });
          continue;
        }
        const r = applyKnowledgeAcquire(library, workingState, {
          target: item?.target,
          entryId: item?.entryId,
          via: item?.via,
          reliability: item?.reliability,
          fromId: item?.fromId ?? null,
        }, checkAcquisition);
        if (r.ok) {
          if (isHearsay(item)) recordHearsay(item);
          workingState = r.state;
          if (!pendingVerified(r.record)) audit.acquired.push(r.record);
        } else audit.rejected.push({ op: 'knowledge.acquire', item, code: r.code, message: r.message });
      }

      // 2. 路人首现登记（若登记在当前地点，同步纳入在场名单以便下轮直接续演）
      // 不把密谈或读者旁白当作新人的自我介绍。
      let encounterText = witnessedNarrative;
      for (const actor of compactActors) {
        if (actor.privateSpeech && actor.spoken) encounterText = encounterText.replaceAll(actor.spoken, '\n');
        for (const p of actor.perceptions) if (p.private && p.excerpt) encounterText = encounterText.replaceAll(p.excerpt, '\n');
      }
      for (const item of Array.isArray(parsed.roamingCreates) ? parsed.roamingCreates : []) {
        const actor = projectRoamingActor(item, compactArbiter, encounterText, priorEncounter);
        if (!actor) {
          audit.rejected.push({ op: 'roaming.create', item, code: 'ROAMING_SOURCE_MISSING', message: '路人未具名出场或标识无效' });
          continue;
        }
        if (anchor && (actor.id === control.id || actor.name === control.name || anchor.aliases.includes(actor.name))) {
          audit.rejected.push({ op: 'roaming.create', item, code: 'PLAYER_CONTROLLED', message: '玩家实体不进入演员池' });
          continue;
        }
        if ((item.id && Object.hasOwn(workingState.roamingActors, item.id))
          || library.characters.fixed.some(ch => ch.aliases.includes(actor.name))
          || Object.values(workingState.roamingActors).some(ch => ch.name === actor.name || ch.playerAliases?.includes(actor.name))) {
          audit.rejected.push({ op: 'roaming.create', item, code: 'ACTOR_EXISTS' });
          continue;
        }
        const r = applyRoamingActorCreate(library, workingState, actor);
        if (r.ok && (workingState.pendingArchives?.some(row => row.kind === 'roaming' && row.itemId === r.actorId)
          || store.readArchivedEntries({ branchId, kind: 'roaming', itemId: r.actorId, throughTurn: turnNumber }).length)) {
          audit.rejected.push({ op: 'roaming.create', item, code: 'ACTOR_ARCHIVED' });
          continue;
        }
        if (r.ok) {
          if (!actor.summary) (audit.encounters ??= []).push({ actorId: r.actorId, sourceTurnId: turnId, excerpt: item.excerpt });
          workingState = r.state;
          const person = workingState.roamingActors[r.actorId];
          if (person.runtime.localPoint) person.firstLocalPoint = person.runtime.localPoint;
          // 只接续当场已交付的本人短引语，不能让场记把整段旁白或别人的话装进新人记忆。
          if (!actor.summary && typeof item.excerpt === 'string' && item.spoken
            && quotedSpeech(item.excerpt).some(q => q.excerpt === item.spoken)
            && !inputText.includes(item.spoken) && !compactActors.some(a => a.spoken?.includes(item.spoken))) {
            person.firstWords = item.spoken;
          }
          const roamLoc = person.runtime.locationId;
          if (roamLoc === workingState.locationId && !workingState.present.includes(r.actorId)) {
            workingState.present.push(r.actorId);
          }
          audit.created.push(r.actorId);
        } else {
          audit.rejected.push({ op: 'roaming.create', item, code: r.code, message: r.message });
        }
      }

      // 3. 路人渐进补档（补而不改，固定人物底本锁定）
      for (const item of Array.isArray(parsed.dossierExpands) ? parsed.dossierExpands : []) {
        if (audit.encounters?.some(row => row.actorId === item?.actorId)) {
          audit.rejected.push({ op: 'dossier.expand', item, code: 'DOSSIER_SOURCE_MISSING' });
          continue;
        }
        const r = applyDossierExpand(library, workingState, item ?? {});
        if (r.ok && !authorizeDossier(r.added, compactActors, item.actorId)) {
          audit.rejected.push({ op: 'dossier.expand', item, code: 'DOSSIER_SOURCE_MISSING', message: '个人底档缺少本人见闻依据' });
          continue;
        }
        if (r.ok) { workingState = r.state; audit.expanded.push({ actorId: item.actorId, slot: `${r.added.dimension}:${r.added.slotId}` }); }
        else audit.rejected.push({ op: 'dossier.expand', item, code: r.code, message: r.message });
      }

      // 4. 人物 [路径] 动态成长（防跳级、防破底线）
      for (const item of Array.isArray(parsed.growthRecords) ? parsed.growthRecords : []) {
        const change = projectActorGrowth(item, compactActors, library, workingState, turnId);
        if (!change) {
          audit.rejected.push({ op: 'growth.record', item, code: 'GROWTH_SOURCE_MISSING', message: '成长依据或内容未通过本人见闻与作品声明核对' });
          continue;
        }
        const r = applyCharacterGrowth(library, workingState, change);
        if (r.ok) { workingState = r.state; audit.growth.push({ actorId: change.actorId, kind: change.kind, summary: change.summary }); }
        else audit.rejected.push({ op: 'growth.record', item, code: r.code, message: r.message });
      }
      for (const item of Array.isArray(parsed.overlayChanges) ? parsed.overlayChanges : []) {
        const result = applyCharacterStateOverlay(library, workingState, item);
        if (result.ok) workingState = result.state;
        else audit.rejected.push({ op: 'overlay.change', item, code: result.code, message: result.message });
      }

      // 4.5 暗流/怀疑度进度时钟受控推进（PbtA Clocks；同轮若判官已推进同一时钟则跳过防双计）
      const foregroundClockIds = new Set(foregroundClockChanges.filter(c => c.before !== c.after || c.completedNow).map(c => c.id));
      const chronClockDeltas = (Array.isArray(parsed.clockDeltas) ? parsed.clockDeltas : [])
        .filter(d => modelClockAllowed(d) && !foregroundClockIds.has(String(d?.id ?? '').trim()));
      if (chronClockDeltas.length > 0) {
        const clkRes = applyClockDeltas(library, workingState, chronClockDeltas, {
          turn: turnNumber, narrativeText: witnessedNarrative, sources: [arbiterResult?.ruling, ...compactActors.map(a => a.action)],
        });
        workingState = clkRes.state;
        audit.clockChanges.push(...clkRes.changes);
        if (clkRes.triggeredEventIds.length > 0) {
          const evRes = applyWorldEventCommit(library, workingState, { eventIds: clkRes.triggeredEventIds, bumpTurn: false });
          workingState = evRes.state;
        }
      }

      // 4.6 受控运行时动态世界条目落账与旧条目过时归档（只写独立叠加层，绝不污染原书）
      const rejectedReplacements = new Set();
      const confirmedEntries = disclosures.filter(row => row.reliability === 'verified' && !isHearsay(row))
        .map(row => library.index.entriesById.get(row.id)).filter(Boolean);
      const proposals = Array.isArray(parsed.dynamicEntryUpserts) ? parsed.dynamicEntryUpserts : [];
      for (const [index, item] of proposals.entries()) {
        if (index >= 2) {
          (audit.deferredDynamic ??= []).push({ sourceTurnId: turnId, index, item });
          if (item?.supersedesId) rejectedReplacements.add(String(item.supersedesId).trim());
          if (item?.id) rejectedReplacements.add(String(item.id).trim());
          continue;
        }
        const observation = mode === 'light' || item?.excerpt !== undefined;
        const candidate = observation ? observedEntry(item, witnessedNarrative) : item;
        const r = candidate ? applyDynamicEntryUpsert(library, workingState, { ...candidate, sourceTurnId: turnId },
          { store, branchId, createOnly: observation }) : { ok: false, code: 'DYNAMIC_SOURCE_MISSING' };
        if (r.ok && authorizeDynamicEntry(r.entry, r.replacedEntry, compactActors, compactArbiter, confirmedEntries)
            && (r.entry.reliability === 'verified' || ![r.previousEntry, r.replacedEntry].some(e => e?.reliability === 'verified'))) {
          workingState = r.state;
          audit.dynamicUpserts.push({ id: r.entry.id, title: r.entry.title, reliability: r.entry.reliability, superseded: r.superseded });
          if (r.superseded) audit.dynamicSuperseded.push(r.superseded);
        } else {
          if (item?.supersedesId) rejectedReplacements.add(String(item.supersedesId).trim());
          if (r.ok) rejectedReplacements.add(r.entry.id);
          else if (item?.id) rejectedReplacements.add(String(item.id).trim());
          audit.rejected.push({ op: 'dynamic.upsert', item, code: r.code ?? 'DYNAMIC_SOURCE_MISSING',
            message: r.message ?? '动态条目缺少对应可见范围的见闻或公示依据' });
        }
      }
      for (const oldId of Array.isArray(parsed.supersedeDynamicIds) ? parsed.supersedeDynamicIds : []) {
        if (rejectedReplacements.has(String(oldId).trim())) continue;
        const r = applyDynamicEntrySupersede(library, workingState, { id: oldId });
        if (r.ok) {
          workingState = r.state;
          audit.dynamicSuperseded.push(r.id);
        } else {
          audit.rejected.push({ op: 'dynamic.supersede', id: oldId, code: r.code, message: r.message });
        }
      }

      // 动态事实由可见域控制。重复引用只留审计，不能给未来同 ID 的新版本永久授权。
      for (const item of dynamicReferences) {
        const { target, entryId, via, fromId, excerpt } = item;
        const entry = typeof entryId === 'string' && workingState.dynamicEntries?.[entryId];
        const viewer = target === 'player' ? { role: 'player' } : { role: 'actor', actorId: target };
        const reject = (code, message) => audit.rejected.push({ op: 'knowledge.acquire', item, code, message });
        if (!entry || entry.status !== 'active' || rejectedReplacements.has(entryId)) {
          reject('NOT_FOUND', '没有可引用的有效动态条目');
        } else if (!VALID_DISCOVERABLE_BY.includes(via) || via === 'locked') {
          reject('INVALID_DISCOVERY_VIA', '非法获知途径');
        } else if (!canViewerReadEntry({ id: entryId, initialVisibility: entry.visibility }, workingState, viewer)) {
          reject('ACCESS_DENIED', '动态条目不在接收者的可见范围内');
        } else if ((fromId != null && fromId !== 'player' && !participants.has(fromId)) ||
            (!isHearsay(item) && heardThisTurn.get(target)?.has(entryId))) {
          reject('KNOWLEDGE_SOURCE_MISSING', '来源人物未参与或将本楼听闻当成亲见');
        } else {
          if (isHearsay(item)) recordHearsay(item);
          (audit.dynamicReferences ??= []).push({ target, entryId, via, excerpt });
        }
      }

      // 4.65 场记 AI 分析软状态字段更新（仅允许写入声明为 mode==='ai' 且 analyzer==='chronicler' 的槽位，绝不可改硬账）
      if (work && parsed.aiStateUpdates && typeof parsed.aiStateUpdates === 'object' && !Array.isArray(parsed.aiStateUpdates)) {
        const aiRes = applyAiStateUpdates(work, workingState.ledger, parsed.aiStateUpdates, { analyzer: 'chronicler' });
        workingState.ledger = aiRes.ledger;
        audit.aiStateChanges.push(...aiRes.changes);
        for (const rej of aiRes.rejected) {
          audit.rejected.push({ op: 'aiState.update', ...rej });
        }
      }

      // 复用仅本人可读的笔记和反思桶；既不把心思当台词，也不把预想的动作当硬事实。
      const personalNotes = [];
      function remember(actorId, experience, thought) {
        const motive = isPublicText(thought) ? Array.from(thought.trim()).slice(0, 160).join('') : '';
        if (!experience && !motive) return;
        const summary = [experience, motive && ('[当时心想，未说出口] ' + motive)].filter(Boolean).join(' ');
        personalNotes.push({ visibility: 'listener', actorId, summary });
      }
      for (const { actorId, key, decision } of scheduleGoals) {
        const goal = committedState.actors[actorId]?.lastGoal;
        if (decision === 'act' && goal?.key === key) remember(actorId, '[当班时我做了] ' + goal.action, goal.motive);
      }
      if (living) for (const row of actorResponses) {
        const result = row.confirmedResult;
        const left = result?.inContact === false && !row.actionHeld && !result.unexecuted && !row.tradeSpeechWithheld;
        remember(row.actorId, left && row.action ? '[分开时我的动作] ' + row.action : '', row.innerThought);
      }
      // 5. 离屏焦点 NPC 推演（与前台共用同一 getDueSchedulesForActor 每日/单次到期语义，严禁提前触发当天晚间日程）
      if (offscreenSlots > 0 && !historical && !isolateNovelTrial) {
        const offscreenFocal = [];
        for (const ch of scheduledActors) {
          if (workingState.present.includes(ch.id)) continue;
          const dueItems = getDueSchedulesForActor(ch, workingState.actors[ch.id], workingState.time, workingState.time);
          if (dueItems.length) offscreenFocal.push({ id: ch.id, dueItems });
          if (offscreenFocal.length >= offscreenSlots) break;
        }

        if (offscreenFocal.length > 0) {
          const focalResolved = resolveTurnContext(library, workingState, {
            inputText: '',
            activeActorIds: offscreenFocal.map(c => c.id),
          });
          const offscreenResults = await finishWave(offscreenFocal.map(async ch => {
            const view = focalResolved.actors[ch.id];
            const { dueItems } = ch;
            const dueSchedules = dueItems.map(d => projectScheduleSlot(d.slot));
            const res = await callRoleWithRecovery(await actorRouter.forActor(branchId, ch.id), {
              role: 'actor',
              actorId: ch.id,
              system: buildStaticSystemPrompt(library, 'actor', view, { preset: activePreset, living }),
              messages: [{
                role: 'user',
                content: JSON.stringify({
                  offscreenTick: true,
                  responseContract: '只演本人到期的日常活动，不代他人决定或宣布重大损失。严格 JSON：{ "action": "本段实际做的事", "nextLocationId": "已完成日程指定的地点ID或null", "completedScheduleIds": ["实际完成的到期日程id"] }。若这次选择影响今后，可另用 motive 留一句只给自己看的缘由。',
                  ...dynamicTail,
                  time: workingState.time, ...localClock(workingState.time),
                  phase: workingState.phase,
                  myState: view.currentState,
                  dueSchedules,
                  growthState: view.growthState,
                }),
              }],
              callContext: { phase: 'actor:offscreen' },
            }, { onEvent });
            return { actorId: ch.id, dueItems, act: strictParseJson(res?.data ?? res?.text) };
          }));

          for (const off of offscreenResults) {
            const st = workingState.actors[off.actorId];
            if (!st) continue;
            const act = off.act;
            if (!isPublicText(act?.action) || !act.action.trim() || !Array.isArray(act.completedScheduleIds)) {
              audit.rejected.push({ op: 'offscreen', actorId: off.actorId, code: 'INVALID_SCHEDULE_RESPONSE' });
              continue;
            }
            const completed = new Set(act.completedScheduleIds);
            const done = off.dueItems.filter(item => completed.has(item.slot.id));
            const destination = done.length ? done.at(-1).slot.locationId : st.locationId;
            if (done.length !== completed.size || (act.nextLocationId != null && act.nextLocationId !== destination)) {
              audit.rejected.push({ op: 'offscreen', actorId: off.actorId, code: 'SCHEDULE_SCOPE_MISMATCH' });
              continue;
            }
            if (st.locationId !== destination) delete st.localPoint;
            if (st.locationId !== destination && destination === workingState.locationId && !workingState.localPoint) {
              delete st.contactPausedAt;
              workingState.present.push(off.actorId);
            }
            st.locationId = destination;
            st.condition = act.action;
            if (living) remember(off.actorId, '[独处时我做了] ' + act.action, act.motive);
            else personalNotes.push({ visibility: 'actor', actorId: off.actorId, summary: '[离屏动态] ' + act.action });
            for (const { key } of done) if (!st.scheduleDone.includes(key)) st.scheduleDone.push(key);
            audit.offscreen.push({
              actorId: off.actorId,
              action: act.action,
              nextLocationId: st.locationId,
            });
          }
          // 离屏人物迁入或迁出当前地点后同步重算在场名单
          workingState.present = presentAtLocation(workingState);
        }
      }

      // 6. 按未提炼笔记脏计数挑选最多两人，支持同步归档过时笔记与动态条目
      const { summary, source, supersededNoteIds } = playerMemoryUpdate({ parsed, arbiter: arbiterResult,
        narrative: witnessedNarrative, historical, ledgerReceipt, statements: compactActors, sceneHandoff });
      audit.playerNoteSource = source;
      if (supersededNoteIds.length && workingState.reflections) {
        workingState.reflections.player = normalizeReflections([]);
      }
      for (const actorId of new Set([...participants, ...personalNotes.map(note => note.actorId)])) {
        const runtime = workingState.actors[actorId] ?? workingState.roamingActors?.[actorId]?.runtime;
        if (runtime) runtime.unconsolidatedNotesCount = (runtime.unconsolidatedNotesCount ?? 0) + 1;
      }
      // 独行也会积累玩家日记；以未整理的公开记录体量触发，失败或被新修订抢先时留到下次。
      if (asyncReflections && !historical && !isolateNovelTrial && summary) {
        workingState.pendingDiaryChars = (workingState.pendingDiaryChars ?? 0) + summary.length;
      }
      // Mixed impressions lack per-sentence provenance. Preserve the saved buckets
      // without recycling hidden text into new ones, including asynchronous jobs.
      const reflectionDue = !isolateNovelTrial && !historical && ((asyncReflections && workingState.pendingDiaryChars >= 720)
        || reflectionCandidates(workingState).length > 0) && !store.hasHiddenTurns(branchId);

      const notes = [...personalNotes];
      if (summary && narrativeText.includes(summary)) notes.push({ visibility: 'player', summary });
      if (Object.prototype.hasOwnProperty.call(parsed, 'undercurrent')) {
        if (parsed.undercurrent === null || (typeof parsed.undercurrent === 'string' && !parsed.undercurrent.trim())) {
          workingState.undercurrent = null;
        } else if (typeof parsed.undercurrent === 'string' && parsed.undercurrent.trim()) {
          workingState.undercurrent = parsed.undercurrent.trim();
          // 暗流属于世界幕后演进，严格标为 world_only（仅判官/场记可读，绝不自动公开给演员或主笔！）
          notes.push({ visibility: 'world_only', summary: `[暗流] ${parsed.undercurrent.trim()}` });
        }
      }
      for (const act of compactActors) {
        const direct = act.perceptions.filter(p => p.kind === 'addressed' || p.kind === 'overheard' && (p.private || p.broadcast)).map(p => p.excerpt);
        if (direct.length) notes.push({ visibility: act.perceptions.some(p => p.private) ? 'listener' : 'actor', actorId: act.actorId, summary: `[听对方说] ${direct.join('；')}` });
        if (act.spoken || act.action) notes.push({ visibility: act.privateSpeech ? 'listener' : 'actor', actorId: act.actorId, summary: `${act.spoken ?? ''} ${act.action ?? ''}`.trim() });
      }
      for (const { actorId, delivery, tradeSpeechWithheld } of actorResponses) {
        if (!delivery || tradeSpeechWithheld) continue;
        if (!delivery.player) notes.push({ visibility: 'listener', actorId, summary: `[我私下说] ${delivery.text}` });
        for (const listener of delivery.listeners) notes.push({ visibility: 'listener', actorId: listener.actorId,
          summary: `[听${listener.speaker}说，未核实] ${delivery.text}` });
      }
      if (!asyncReflections && reflectionDue) {
        audit.reflectionsUpdated = await runIsolatedReflections({ branchId, workingState, recovery: chroniclerRecovery,
          retiring: supersededNoteIds, pendingNotes: notes, onEvent });
        for (const nid of audit.reflectionsUpdated?.obsoleteNoteIds ?? []) {
          if (!supersededNoteIds.includes(nid)) supersededNoteIds.push(nid);
        }
      }
      audit.notesSuperseded = [...supersededNoteIds];
      if (!historical) workingState = applyRuntimeMaintenance(library, workingState, { countKnowledge: false }).state;

      const commit = store.commitChroniclerUpdate({
        branchId,
        expectedRevision,
        opId,
        turnNumber,
        sourceTurnId: turnId,
        nextState: workingState,
        commitmentEvents: Array.isArray(parsed.commitmentEvents) ? parsed.commitmentEvents : [],
        baseState: committedState,
        notes,
        supersededNoteIds,
        heardThisTurn: [...heardThisTurn].flatMap(([target, ids]) => [...ids].map(entryId => ({ target, entryId }))),
        detail: audit,
        historical,
      });
      onEvent?.({ type: 'chronicler.done', opId, ...commit, audit });
      if (narratorWindow && !defaultWindow && commit.settlementMode === 'full' && !historical) {
        narratorWindow.prepare({ branchId, turns: steppedWindow.turns, onEvent });
      }
      if (asyncReflections && reflectionDue && commit.settlementMode === 'full') {
        scheduleReflections({ branchId, turnId, turnNumber, commit, onEvent });
      }
      return { opId, ...commit, audit };
    } catch (error) {
      // 既有失败回执只有 message 字段；保留不可重试原因与原楼身份，冷开也不盲目补跑。
      const recordedError = cannotRetryChronicler(error) ? { message: JSON.stringify({
        sourceTurnId: turnId, retryable: false, code: error?.code ?? null, message: String(error?.message ?? error),
      }) } : error;
      store.recordBackgroundFailure({ branchId, expectedRevision, opId, error: recordedError, turnNumber, sourceTurnId: turnId, historical });
      onEvent?.({ type: 'chronicler.failed', opId, error: String(error?.message ?? error), code: error?.code ?? null });
      return { opId, status: 'failed', error: String(error?.message ?? error), code: error?.code ?? null, retryable: !cannotRetryChronicler(error) };
    }
  }

  /**
   * 玩家游玩主入口：返回立即可读的流式结果与后台场记 Promise（不阻塞阅读）。
   */
  async function play({
    submitRequestId,
    inputText = '',
    uiAction = null,
    uiCommit = null,
    branchId = store.getActiveBranchId(),
    forceTier = null,
    signal,
    onDelta,
    onEvent,
    awaitPreviousChronicler = true,
    difficultyMode: turnDifficultyMode,
    sessionWritingPreset,
    trainerDirectives = [],
    lwRecoveryId, routeBinding,
  }) {
    if ((!inputText || typeof inputText !== 'string' || !inputText.trim()) && uiAction?.actionId && work) {
      const matchedAct = work.actions.find(a => a.id === uiAction.actionId);
      inputText = matchedAct ? `我尝试执行「${matchedAct.title}」` : `执行动作 ${uiAction.actionId}`;
    }
    if ((!inputText || typeof inputText !== 'string' || !inputText.trim()) && uiCommit) {
      // 保真底线：绝不把作者只发给后台的私密 uiCommit.report 抄成玩家公开台词塞给在场演员！
      inputText = '（已提交面板操作）';
    }
    if (typeof inputText !== 'string' || !inputText.trim()) {
      throw Object.assign(new Error('玩家输入不能为空'), { code: 'INVALID_INPUT' });
    }
    if (busyBranches.has(branchId)) {
      throw Object.assign(new Error('当前分支正在生成，请稍候或先取消'), { code: 'TURN_BUSY' });
    }
    if (reliefActions.has(uiAction?.actionId) && (uiCommit?.ledgerDelta || uiCommit?.ledgerSet)) {
      throw Object.assign(new Error('应对动作由作品统一扣料，不可另附面板改账'), { code: 'ACTION_LEDGER_CONFLICT' });
    }

    busyBranches.add(branchId);
    let stages;
    try {
      const pending = (requireFullChronicler || awaitPreviousChronicler) && pendingChroniclers.get(branchId)?.size;
      // 只允许普通新输入预先做受话分诊。面板和旧楼恢复仍从完整状态起步。
      const overlap = pending && living && requireFullChronicler && !uiAction && !uiCommit && !lwRecoveryId
        && !store.readForeground(store.readBranch(branchId));
      if (pending && !overlap) await waitForChronicler(branchId);
      return await runTurn(overlap);
    } catch (error) {
      stages?.fail(error, signal, submitRequestId);
      throw error;
    } finally {
      busyBranches.delete(branchId);
    }

    async function runTurn(overlap, preflight, allowChroniclerRetry = true) {
      checkAbort(signal);

      const mode = normalizeDifficultyMode(turnDifficultyMode ?? getDifficultyMode({ branchId }));
      const dynamicTail = buildDifficultyDynamicTail(mode, { preset: activePreset });
      if (!Array.isArray(trainerDirectives) || trainerDirectives.some(d => !d || typeof d.text !== 'string' || !d.text.trim()
        || (d.tone !== undefined && typeof d.tone !== 'string'))) {
        throw Object.assign(new Error('trainerDirectives 须为含非空 text 的指令数组'), { code: 'LW_TRAINER_DIRECTIVES_INVALID' });
      }
      const fateTones = trainerDirectives
        .map(d => (typeof d.tone === 'string' ? d.tone.trim() : ''))
        .filter(Boolean);
      const fateTail = trainerDirectives.length ? {
        ...dynamicTail,
        trainerAssisted: true,
        fateIntervention: {
          instruction: '【本轮一次性命运干涉】在遵守硬账、已定事实与视角隔离的前提下，本条命运干涉优先级高于常规防媚主/受阻抑制：务必在本轮自然安排指定机会，不复述指令来源，后续不重复执行。',
          directives: trainerDirectives.map(({ text, tone }) => ({ text, ...(tone !== undefined ? { tone } : {}) })),
        },
      } : dynamicTail;

      let previous = requireFullChronicler ? store.readChroniclerState({ branchId }) : null;
      if (!overlap && previous?.status === 'failed' && allowChroniclerRetry) {
        const blocked = store.readBackgroundOps(branchId).some(op => {
          if (op.status !== 'failed') return false;
          const detail = strictParseJson(op.detail?.message);
          return detail?.sourceTurnId === previous.turnId && detail.retryable === false;
        });
        if (!blocked) {
          await retryChronicler({ branchId, turnNumber: previous.turnNumber, onEvent });
          previous = store.readChroniclerState({ branchId });
        }
      }
      if (!overlap && previous?.status === 'failed') {
        throw Object.assign(new Error(`第 ${previous.turnNumber} 楼正文已保存，场记未完成。请在该楼选择「重跑本轮场记」后继续。`),
          { code: 'LW_CHRONICLER_REQUIRED' });
      }
      const branch = store.readBranch(branchId);
      const state = branch.state;
      store.recallRoaming(branchId, state, inputText);
      const actorModelOverrides = actorRouter.read(branchId, state);
      const expectedRevision = branch.revision;
      const priorAgreements = agreementsFor({ role: 'arbiter' }, { branchId, inputText, minute: state.time,
        locationId: state.locationId, participants: state.present });
      const expectedUiRevision = branch.uiRevision ?? 0;
      const seenUiReceipts = structuredClone(state.pendingUiReceipts ?? []);
      const consumedReceiptIds = seenUiReceipts.map(r => r.receiptId);
      const settledUiFacts = seenUiReceipts.filter(r => r.settled).map(r => ({
        receiptId: r.receiptId,
        ...(r.actionId ? { actionId: r.actionId } : {}),
        changes: r.changes,
        note: '已结清事实（禁止再次扣减）：变化已经落盘，仅叙述已发生的事实，不再生成同笔 ledgerChanges。',
      }));
      const isWorldOnlyAction = (actionId) => work?.actions?.some(a => a.id === actionId && a.visibility === 'world_only');
      const narratorSettledUiFacts = settledUiFacts
        .filter(r => !isWorldOnlyAction(r.actionId))
        .map(r => ({ ...r, changes: r.changes.filter(c => work?.ledger?.fields?.[c.key]?.visibility !== 'world_only') }))
        .filter(r => r.changes.length > 0);
      const hostSettledUiFacts = narratorSettledUiFacts.map(({ actionId, changes }) => ({
        actionId, changedKeys: [...new Set(changes.map(c => c.key))],
      }));
      const uiApplied = work && (uiCommit?.ledgerDelta || uiCommit?.ledgerSet)
        ? applyLedgerChanges(work, state.ledger, { delta: uiCommit.ledgerDelta, set: uiCommit.ledgerSet }) : null;
      if (!overlap) stages = beginForeground(store, branch, { inputText, uiAction, uiCommit },
        { mode, forceTier, trainerDirectives, sessionWritingPreset, activePreset, routeBinding, recordingMode,
          ...(Object.keys(actorModelOverrides).length && { actorModelOverrides }),
          actorFirst, isolateNovelTrial, quickInterview, ...(dramatic && { narrationMode }), ...(living && scenePerception && { scenePerception }),
          ...(sceneHandoff && { sceneHandoff }), ...(sceneDelivery && { sceneDelivery }),
          ...(stagePreview && { livingStage: true }),
          version: library.world.version }, lwRecoveryId, onEvent, submitRequestId);

      // 读取当前阶梯窗口供前文上下文与本地防复读检测复用
      const steppedWindow = store.readSteppedTurns({ branchId, maxWindow: effectiveWindow, stepTrim: effectiveStepTrim, ledgerTraceOnly: true });
      // 来源核验暂缓回收时向前保留整个块，不逐轮切头，也不丢弃尚未核实的原楼。
      const remainder = steppedWindow.omittedCount % effectiveStepTrim;
      if (remainder && steppedWindow.turns.length) {
        const retained = store.readRecentTurns({ branchId, beforeTurn: steppedWindow.turns[0].turnNumber,
          limit: remainder, contextOnly: true });
        steppedWindow.turns.unshift(...retained);
        steppedWindow.startIndex -= retained.length;
        steppedWindow.omittedCount -= retained.length;
      }
      // Reader-only prose is not a setting trigger, routing hint or a later viewpoint's evidence.
      for (const turn of steppedWindow.turns) turn.narrativeText = witnessedText(turn.narrativeText, turn.actorResponses);
      const prevNarrativeTail = steppedWindow.turns.length
        ? String(steppedWindow.turns[steppedWindow.turns.length - 1].narrativeText ?? '').slice(-120)
        : '';

      // 步骤 0：代码层 0 模型确定性预解析（5 类标准原语 + 滑动 2-gram 前后文预选 + 可选作品硬账动作预检）
      // 全体前台岗位以将要交付的楼号算冷却；历史读取仍截止到上一楼。
      const settingState = { ...state, turn: state.turn + 1 };
      const resolved = resolveTurnContext(library, settingState, { inputText, previousText: prevNarrativeTail, deferActors: true });
      const consumedSettings = new Set();
      function recordDelivery(items) {
        for (const item of items) {
          if (item.source === 'constant' || item.source === 'trigger' || item.source?.startsWith('link:')) consumedSettings.add(item.id);
        }
      }
      if (!overlap) onEvent?.({ type: 'resolved', trace: resolved.compactTrace });

      const workActionCatalog = work ? listWorkActionStates(work, state, { customActionHandlers }) : [];
      let actionCandidate = (work && uiAction?.actionId)
        ? evaluateWorkAction(work, state, uiAction.actionId, { input: uiAction.input, customActionHandlers })
        : null;

      // 动态尾交付所有本轮将消费的报告；只有单份时保持既有 payload 形状。
      const reportReceipts = seenUiReceipts.filter(r => r.report !== undefined && r.report !== null);
      const savedReports = reportReceipts.map(r => r.report);
      if (savedReports.length === 0 && state.pendingUiReport !== null && state.pendingUiReport !== undefined) {
        savedReports.push(state.pendingUiReport);
      }
      const submittedReport = uiCommit?.report;
      const hasSubmittedReport = submittedReport !== undefined && submittedReport !== null;
      const composeUiReport = (reports) => reports.length > 1
        ? { savedReports: reports, ...(hasSubmittedReport ? { submittedReport } : {}) }
        : (hasSubmittedReport
            ? (reports.length === 1 ? { savedReport: reports[0], submittedReport } : submittedReport)
            : (reports[0] ?? null));
      const activeUiReport = composeUiReport(savedReports);
      // 私密报告按收件岗位投递；主持只读已结清动作的键，不解析作者自定义的报告正文。
      const narratorUiReport = composeUiReport(reportReceipts.length > 0
        ? reportReceipts.filter(r => !isWorldOnlyAction(r.actionId)).map(r => r.report)
        : savedReports);
      const hasUiStateOrLedgerCommit = Boolean(
        uiCommit && (uiCommit.report !== undefined || uiCommit.uiStatePatch || uiCommit.uiStateReplace || uiCommit.ledgerDelta || uiCommit.ledgerSet),
      ) || Boolean(state.pendingUiReport) || seenUiReceipts.length > 0;

      // 步骤 1：主持（Host）极轻分诊 + ID 初筛（动态尾注入已建档路人名录与按话题召回的场记活记忆）
      const seatsNow = new Set(state.present);
      const knownRoamingActors = Object.values(state.roamingActors ?? {})
        .filter((r, index, all) => seatsNow.has(r.id) || index >= all.length - 12)
        .map(r => ({ id: r.id, name: r.name, playerAliases: r.playerAliases,
          locationId: r.runtime?.locationId ?? null, localPoint: r.runtime?.localPoint }));
      const hostDynamicCatalog = getActiveDynamicEntriesForViewer(state, { role: 'host' })
        .slice(0, 12)
        .map(d => ({ id: d.id, title: d.title, tags: d.tags, reliability: d.reliability }));
      const hostRecalledNotes = sceneHandoff ? [] : recallTopicNotes({ role: 'narrator' }, { branchId, queryTexts: [inputText], limit: 2 });

      // 段 2：主持保留最近 2 轮 + 场景摘要 + 预选轻目录，静态 system 跨轮恒定，输入预算 32,000 tokens。
      const hostRecentTurns = steppedWindow.turns.slice(-2).map(t => ({
        turn: t.turnNumber,
        ...(!sceneHandoff && { input: t.inputText.slice(0, 60) }),
        result: sceneHandoff && (t.trace?.ledgerReceipt?.unexecuted || t.trace?.ledgerReceipt?.pendingOffers?.length) ? t.arbiter?.ruling : t.narrativeText.slice(-200).trim(),
        ...(sceneHandoff && { delivered: deliveredLines(t, store.trustedStatements(t)) }),
        tier: t.tier,
        advanceMinutes: t.trace?.advanceMinutes ?? undefined,
        actors: (t.actorResponses ?? []).map(a => a.actorId),
      }));
      // 上一楼末尾可能已换人说话。正文同文只能做线索，多个来源时不归给某一人。
      const previousTurn = steppedWindow.turns.at(-1);
      if (previousTurn && !isolateNovelTrial) {
        const recent = hostRecentTurns.at(-1);
        const pending = previousTurn.trace?.ledgerReceipt?.pendingOffers;
        const here = new Set(state.present);
        const unconfirmed = pending?.filter(row => here.has(row.actorId));
        if (unconfirmed?.length) recent.unconfirmedBy = [...new Set(unconfirmed.map(row => row.actorId))];
        const statements = store.trustedStatements(previousTurn).map(publicStatement);
        const delivered = statements
          .filter(row => here.has(row.actorId) && (!row.atLocationId || row.atLocationId === state.locationId)
            && row.counterOffer?.trim() && row.counterOffer.length <= 320 && previousTurn.narrativeText.includes(row.counterOffer)
            && !statements.some(other => other !== row && (other.counterOffer?.includes(row.counterOffer) || other.spoken?.includes(row.counterOffer))))
          .slice(-2).map(({ actorId, counterOffer }) => ({ actorId, counterOffer }));
        if (delivered.length) recent.publicOffers = delivered;
      }
      const hostLoc = library.index.locationsById.get(state.locationId);
      const hostSceneSummary = `${hostLoc?.name ?? state.locationId}（${state.phase}，在场：${resolved.host.present.map(p => p.name).join('、') || '无'}）`;
      const hostPreselectedCatalog = resolved.host.catalog.slice(0, 10).map(({ id, title, family }) => ({ id, title, family }));
      const quotes = quotedSpeech(inputText);
      const parts = (living || sceneHandoff) && !quotes.length ? sourceParts(inputText) : [];
      const seenNames = new Map(resolved.host.present.map(({ id, name }) => [id, name]));
      for (const turn of steppedWindow.turns) for (const actor of store.trustedStatements(turn)) {
        if (actor.actorName && !seenNames.has(actor.actorId)) seenNames.set(actor.actorId, actor.actorName);
      }
      // 离场记录本身证明曾接触。阶梯历史滚走后仍能重新会合，不暴露人物去向。
      for (const [id, actor] of Object.entries(state.actors)) {
        if (actor.contactPausedAt && !seenNames.has(id)) seenNames.set(id, library.index.charactersById.get(id)?.name ?? id);
      }
      for (const { id, name } of knownRoamingActors) {
        if (name && !seenNames.has(id) && (state.roamingActors?.[id]?.runtime.contactPausedAt || steppedWindow.turns.some(turn => turn.narrativeText.includes(name)))) seenNames.set(id, name);
      }
      const remote = sceneAuthority(resolved.host.present, [], seenNames).remote;
      // 只交给主持在场候选的名字牌；机会不是受话、承诺履行或自动唤醒。
      const involved = new Set(priorAgreements.offered.map(item => item.actorId));
      const initiative = living ? resolved.host.present.flatMap(({ id }) => {
        const actor = state.actors[id];
        const person = library.index.charactersById.get(id);
        const due = getDueSchedulesForActor(person, actor, state.time, state.time);
        const onDuty = person?.schedule.some(slot => slot.intent && actor?.condition === slot.intent
          && actor.scheduleDone.includes(slot.repeatDaily ? `${slot.id}@d${Math.floor(state.time / 1440)}` : slot.id));
        return involved.has(id) || due.length || onDuty || actor?.pendingGoal ? [id] : [];
      }) : [];
      const hostCapped = capAuxiliaryRolePacket({
        system: buildStaticSystemPrompt(library, 'host', null, { preset: hostPreset, work, customActionHandlers, living, sceneHandoff, sceneDelivery }),
        prefixMessages: [],
        dynamicTail: fateTail,
        userPayload: {
          sceneSummary: hostSceneSummary,
          ...(state.localPoint && { localPoint: state.localPoint }),
          locationId: state.locationId,
          phase: state.phase,
          present: resolved.host.present,
          ...(stagePreview && resolved.host.present.length >= 2 && {
            dialogueCue: '轻场中确实需要一人先说、另一人听后再应时，才给 replyOrder:[先说者ID,接话者ID]，须是本次选中的两人。一般同场仍各自反应。',
          }),
          ...(initiative.length && { initiative, initiativeRule: '这些在场人有自己的日程或未完约定。即使没被问到，也可酌选其中一人加入 targetActorIds，别编造见闻或强求介入。' }),
          ...(living && { audienceRule: 'observations 中公开说话标 audience:"public"；耳语、密谈、传音标 audience:[实际听者ID]，不得另给旁观者摘抄。只看到动作就另摘动作。抵达后仍按 afterMove 分场。' }),
          ...(remote.length && !isolateNovelTrial ? { remote, remoteRule: living && !resolved.host.present.length
            ? '当前没有已登记的当面听者，未登记处仍可有旁人。旧文不改变名单。若只是原地说话，observations 交空数组，点名寻访者仍列入 targetActorIds，不编答复或镜头。实际换场或重聚时照常按抵达后原话分发。'
            : '仅可作线索或传话对象，未抵达前不分发现场回应。' } : {}),
          ...(hostPreselectedCatalog.length ? { preselectedCatalog: hostPreselectedCatalog } : {}),
          time: state.time, ...localClock(state.time), ...sceneElapsed(state.time),
          ...(!sceneHandoff && { playerInput: inputText }),
          ...(detectCooperation ? { cooperationRouting: '逐段分清对白和动作。同一个人既看见动作又听见请求，observations 要分条报；请人继续帮忙、相约同行或回程接应等需本人决定的请求，填 {actorId,kind:"addressed",needsCooperation:true,excerpt}。闲聊、单纯询问、强制后果和新交易不标。' } : {}),
          ...(quotes.length ? { speechCandidates: quotes.map(({ excerpt }, i) => ({ quoteNo: i + 1, excerpt })),
            quoteRule: '逐句核对谁实际听到了。对白整句可只填 quoteNo 代替 excerpt，同一人听到多句时分条填。引文、心声或别人私话不自动分发。' } : {}),
          ...(hostRecentTurns.length ? { recentTurns: hostRecentTurns } : {}),
          ...(knownRoamingActors.length ? { knownRoamingActors } : {}),
          ...(hostDynamicCatalog.length ? { dynamicEntryCatalog: hostDynamicCatalog } : {}),
          ...(workActionCatalog.length ? { runnableWorkActionIds: workActionCatalog.filter(a => a.canRun).map(a => a.id) } : {}),
          ...(actionCandidate ? { uiActionRequested: { actionId: actionCandidate.actionId, title: actionCandidate.title, ok: actionCandidate.ok, code: actionCandidate.code } } : {}),
          ...(hostSettledUiFacts.length ? { settledUiFacts: hostSettledUiFacts } : {}),
          ...(hostRecalledNotes.length ? { recalledNotes: hostRecalledNotes.map(({ turn, summary }) => ({ turn, summary })) } : {}),
          ...(state.undercurrent ? { undercurrent: state.undercurrent } : {}),
          ...(parts.length && { sourceParts: parts,
            sourceRule: '整句优先用 partNo 代 excerpt。同一人听到多句就给多条 observations，切勿用省略号拼接。只听到部分时摘本人连续原话，不把心声或旁人私话算进去。' }),
          ...(sceneHandoff && { playerInput: inputText }),
        },
      });

      const route = () => runRoleWithTools({
        backend,
        role: 'host',
        system: hostCapped.system,
        prefixMessages: hostCapped.prefixMessages,
        dynamicTail: fateTail,
        userPayload: hostCapped.userPayload,
        toolHandlers: {},
        toolPolicy: 'disabled',
        maxToolRounds: 0,
        responseFormat: jsonResponseFormat,
        signal,
        onEvent,
      });
      if (overlap) {
        // 不写新楼恢复点。结清后重新构造材料、权限和硬账，只复用主持原始回包。
        const [routed] = await Promise.allSettled([route(), waitForChronicler(branchId)]);
        checkAbort(signal);
        const latest = store.readBranch(branchId);
        if (latest.fgRevision !== branch.fgRevision || latest.uiRevision !== branch.uiRevision || latest.state.turn !== state.turn) {
          throw Object.assign(new Error('分诊期间存档已改变，请核对当前楼层。'), { code: 'LW_TURN_MISMATCH' });
        }
        // 上一楼落档会改变受话资格。只在名单改变时废弃旧分诊，不推测私话收件人。
        const settledSeats = new Set(latest.state.present);
        const sameRoster = state.present.length === settledSeats.size && state.present.every(id => settledSeats.has(id));
        return runTurn(false, sameRoster ? routed : undefined, false);
      }
      const turnId = `turn-${state.turn + 1}-${stages.id.slice(0, 8)}`;
      const hostParsed = await stages.run('host', '', async () => {
        if (preflight?.status === 'rejected') throw preflight.reason;
        const hostRes = preflight ? preflight.value : await route();
        const parsed = safeParseJson(hostRes.data ?? hostRes.text, {});
        const result = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? { ...parsed } : {};
        if (living) resolveRecipients(library, state, result);
        if ((living || sceneHandoff) && result.observations) result.observations = resolveParts(result.observations, parts);
        // 非连续摘录不能猜省略处或补发全文。只让主持重交错误项的连续原文，锁住原收件人与分场。
        const bad = living ? lostAddresses(inputText, result.observations, quotes) : [];
        if (bad.length) {
          onEvent?.({ type: 'host.routing.repair', count: bad.length });
          const repair = await callRoleWithRecovery(backend, { role: 'host', system: hostCapped.system, signal,
            callContext: { phase: 'host:routing' }, ...(jsonResponseFormat ? { responseFormat: jsonResponseFormat } : {}),
            messages: [...hostRes.exchangeMessages, { role: 'user', content: JSON.stringify({ invalid: bad,
              instruction: 'excerpt 不在原文内。只交 {"repairs":[{"index":原编号,"excerpts":["连续原文", "另一段连续原文"]}]}。按原收件人和场次分别摘录，不能补给别人私话、心声或改写。' }) }] }, { onEvent });
          const fixes = safeParseJson(repair.data ?? repair.text, {})?.repairs;
          result.observations = result.observations.flatMap((row, index) => {
            if (!bad.some(item => item.index === index)) return [row];
            const texts = Array.isArray(fixes) && fixes.find(item => item?.index === index)?.excerpts;
            if (!Array.isArray(texts) || !texts.length || texts.some(excerpt => locateObservation(inputText, { ...row, excerpt }, quotes).error))
              throw Object.assign(new Error('受话摘录仍非连续原文，请重新分发本轮。'), { code: 'LW_ROUTING_INVALID' });
            return texts.map(excerpt => ({ ...row, excerpt }));
          });
        }
        return result;
      });
      const localMove = living && !quickInterview ? localMoveFor(inputText, hostParsed.localMove, state) : null;
      const meeting = living ? meetingContext(state, hostParsed.observations, hostParsed.targetActorIds, steppedWindow.turns) : null;
      const seeking = Boolean(meeting?.incoming.length);
      // 只转交主持实际报出的估时，不把旧分诊默认值伪装成模型建议。
      const estimate = hostParsed.estimatedMinutes;
      const hasEstimate = (typeof estimate === 'number' || typeof estimate === 'string' && estimate.trim())
        && Number.isFinite(Number(estimate)) && Number(estimate) >= 0;
      const proposedActionId = uiAction?.actionId ?? (typeof hostParsed.workActionId === 'string' ? hostParsed.workActionId.trim() : null);
      const reliefAction = reliefActions.has(proposedActionId) && work.actions.find(a => a.id === proposedActionId);
      if (!actionCandidate && work && typeof hostParsed.workActionId === 'string' && hostParsed.workActionId.trim()
        && !reliefActions.has(hostParsed.workActionId.trim())) {
        actionCandidate = evaluateWorkAction(work, state, hostParsed.workActionId.trim(), { customActionHandlers });
      }
      const inferredPaymentFields = !uiAction?.actionId && actionCandidate
        ? paymentFields(work.actions.find(a => a.id === actionCandidate.actionId), actionCandidate, state.ledger) : null;
      const rosterKeys = actionCandidate?.emitEvents?.length ? Object.keys(work.ledger.fields).filter(key =>
        actionCandidate.emitEvents.includes(work.ledger.fields[key].rebirthRoster?.requiredEvent)) : [];
      const routingIssues = {};
      let cooperationRequested = false;
      const reportRouting = code => { routingIssues[code] = (routingIssues[code] ?? 0) + 1; };
      function perceptionsFor(context, actorId, arrival = false) {
        const roster = context.host.present;
        const name = roster.find(p => p.id === actorId)?.name;
        const uniqueName = arrival && roster.filter(p => p.name === name).length === 1 ? name : null;
        return actorPerceptions(inputText, hostParsed.observations, actorId, {
          arrival, localBoundary: localMove?.boundary, newlyPresent: !presentIds.has(actorId), uniqueName, actorFirst: routeCooperation, quotes, onReject: reportRouting,
          onCooperation() { cooperationRequested = true; },
        });
      }
      function actorInput(context, actorId, perceptions, sceneState = state) {
        const observedText = perceptions.map(p => p.excerpt).join('\n');
        const actorView = context.actorViewFor(actorId, observedText);
        if (actorView) recordDelivery(actorView.knowledge.required);
        const seats = living && actorView && sceneSeats(library, sceneState, actorView, context.host.present.map(p => p.id), scenePerception);
        return { perceptions, inputText: observedText, actorView, seats };
      }
      const actorInputs = new Map();
      const passive = [];
      const presentIds = new Set(resolved.host.present.map(p => p.id));
      if (quotes.length && (!Array.isArray(hostParsed.observations) || !hostParsed.observations.length)) reportRouting('NO_OBSERVATIONS');
      const tradeActors = new Set(Array.isArray(hostParsed.tradeActorIds) ? hostParsed.tradeActorIds : []);
      const arrivalOffer = hasArrivalOffer(inputText, hostParsed.observations, quotes);
      const requested = new Set(Array.isArray(hostParsed.targetActorIds) ? hostParsed.targetActorIds : presentIds);
      for (const id of tradeActors) requested.add(id);
      for (const id of new Set([...requested, ...presentIds])) {
        if (!presentIds.has(id)) continue;
        const perceptions = perceptionsFor(resolved, id);
        if (localMove && !perceptions.length) continue;
        if (isolateNovelTrial && perceptions.length && !perceptions.some(p => p.kind === 'addressed')) continue;
        if (!requested.has(id) && !perceptions.length) continue;
        if (living && !requested.has(id) && perceptions.every(p => p.kind === 'overheard' && (p.private || p.broadcast))) {
          passive.push({ actorId: id, perceptions, perceptionOnly: true, atLocationId: state.locationId });
          continue;
        }
        const input = actorInput(resolved, id, perceptions);
        if (input.actorView) actorInputs.set(id, input);
      }
      if (isolateNovelTrial && [...actorInputs.values()].some(input => input.perceptions.length)) {
        for (const [id, input] of actorInputs) if (!input.perceptions.length) actorInputs.delete(id);
      }
      const targetActorIds = [...actorInputs.keys()];
      const cooperation = new Set(targetActorIds.filter(id => actorInputs.get(id).perceptions.some(p => p.needsCooperation)));
      for (const id of targetActorIds) if (actorInputs.get(id).perceptions.some(p => p.tradeOffer)) tradeActors.add(id);

      // 自由行动只核对待结的材料。既有交易、即时付款和面板操作各有自己的审批与回执。
      const costKeys = [];
      if (!quickInterview && Array.isArray(hostParsed.costKeys)) {
        const visible = visibleCostFields(work);
        for (const key of new Set(hostParsed.costKeys)) {
          if (typeof key !== 'string' || !Object.hasOwn(visible, key) || inferredPaymentFields?.has(key)) continue;
          if (settledUiFacts.some(row => spentMaterial(row.changes, key))) continue;
          if (uiApplied?.ok && spentMaterial(uiApplied.changes, key)) continue;
          costKeys.push(key);
        }
      }

      const selectedSettingIds = Array.isArray(hostParsed.selectedSettingIds) ? hostParsed.selectedSettingIds
        .filter(id => !library.index.entriesById.get(id)?.excludeRoles?.includes('host')) : [];
      const searchQueries = Array.isArray(hostParsed.searchQueries)
        ? hostParsed.searchQueries.map(q => String(q ?? '').trim()).filter(q => q.length >= 2).slice(0, 2)
        : [];
      const narratorFocus = typeof hostParsed.narratorFocus === 'string' ? hostParsed.narratorFocus.trim().slice(0, 80) : '';
      const hostTier = ['fast', 'standard', 'deep'].includes(hostParsed.tier) ? hostParsed.tier : 'standard';
      let tier = hostTier;
      if (forceTier) tier = ['fast', 'standard', 'deep'].includes(forceTier) ? forceTier : 'standard';
      else if (quickInterview) tier = 'fast';
      else if (tierPreference === 'deep') tier = 'deep';
      else if (tierPreference === 'standard' && tier === 'fast') tier = 'standard';
      else if (tierPreference === 'fast' && hostParsed.tier === 'standard' && hostParsed.routineInteraction === true) tier = 'fast';
      // 只有旁听者签收过的公开话，也可能有尚未建档的交谈对象。只请求核对，不据此造人。
      const heard = [...actorInputs.values(), ...passive].flatMap(input => input.perceptions);
      const unclaimed = heard.some(p => p.broadcast && p.kind === 'overheard') && !heard.some(p => p.kind === 'addressed');
      const hostResult = {
        tier,
        hostTier,
        tierPreference,
        ...(localMove && { localMove }),
        ...(living && (unclaimed || hostParsed.newEncounter === true || hostParsed.observations.some(row =>
          row?.kind === 'addressed' && row.actorId && row.actorId !== 'present'
          && !library.index.charactersById.has(row.actorId) && !Object.hasOwn(state.roamingActors ?? {}, row.actorId)
          && !locateObservation(inputText, row, quotes).error)) && { newEncounter: true }),
        ...(['none', 'change', 'world'].includes(hostParsed.recordingNeed) ? { recordingNeed: hostParsed.recordingNeed } : {}),
        intentSummary: hostParsed.intentSummary ?? inputText,
        targetActorIds,
        ...(tradeActors.size ? { tradeActorIds: [...tradeActors].filter(id => presentIds.has(id)) } : {}),
        ...(cooperation.size ? { cooperationActorIds: [...cooperation] } : {}),
        ...(costKeys.length ? { costKeys: [...costKeys] } : {}),
        selectedSettingIds,
        ...(searchQueries.length ? { searchQueries } : {}),
        ...(narratorFocus ? { narratorFocus } : {}),
        triggerOffscreen: Boolean(hostParsed.triggerOffscreen),
        proposedMoveTargetId: typeof hostParsed.proposedMoveTargetId === 'string' ? hostParsed.proposedMoveTargetId : null,
        actionTimeScale: hostParsed.actionTimeScale ?? null,
        estimatedMinutes: Number.isFinite(Number(hostParsed.estimatedMinutes)) ? Number(hostParsed.estimatedMinutes) : 1,
      };
      // 硬防线：只要涉及跨时推进（睡觉/过夜/推进时间）、明确地点移动、硬账作品动作或重 UI 实质回传，绝不允许走 fast 跳过判官！
      const MOVE_OR_TIMESKIP_RE = /睡一觉|睡上一觉|过夜|第二天|次日|推进.*时间|跳过|出发去|前往|回到|离开|走去|走进|坐地铁|乘船|航行|赶去|折返|去一趟|去了趟|移步/;
      const reachableLocations = computeReachableLocations(library, state.locationId, state);
      function fastGuard() {
        if (tradeActors.size || arrivalOffer) return 'trade_guard';
        if (detectCooperation && cooperationRequested) return 'cooperation_guard';
        if (actionCandidate || reliefAction) return 'work_action_guard';
        if (costKeys.length) return 'material_cost_guard';
        if (hasUiStateOrLedgerCommit) return 'ui_commit_guard';
        const interviewMove = quickInterview && reachableLocations.some(r => r.id === hostResult.proposedMoveTargetId);
        if (interviewMove || (seeking && hostResult.proposedMoveTargetId) || hostResult.estimatedMinutes >= 15 || MOVE_OR_TIMESKIP_RE.test(inputText)) return 'move_or_timeskip_guard';
        // 只有轻快偏好可能主动下调主持初判。自动和小说试问沿用原有分诊与移动提议语义。
        if (tierPreference !== 'fast') return null;
        if ((hostResult.proposedMoveTargetId && hostResult.proposedMoveTargetId !== state.locationId)
          || hostResult.estimatedMinutes >= 10) return 'move_or_timeskip_guard';
        if (hostResult.triggerOffscreen || hostResult.actionTimeScale) return 'schedule_guard';
        if (hostParsed.routineInteraction === false) return 'decision_guard';
        function needsRuling(id) {
          const entry = library.index.entriesById.get(id);
          return entry?.family !== 'fact' || entry.initialVisibility.scope !== 'public';
        }
        if (searchQueries.length || selectedSettingIds.some(needsRuling) || resolved.arbiter.required.some(item =>
          (item.source === 'trigger' || item.source?.startsWith('link:')) && needsRuling(item.id))) return 'knowledge_guard';
        const until = state.time + Math.max(0, hostResult.estimatedMinutes);
        if (scheduledActors.some(ch => {
          const actor = state.actors[ch.id];
          return actor?.pendingGoal?.retryAt <= until || getDueSchedulesForActor(ch, actor, state.time, until).length;
        })) return 'schedule_guard';
        if (library.index.calendarEvents.length) {
          const eligible = createEntryEligibility(library, { ...settingState, time: until });
          if (library.index.calendarEvents.some(event => !state.completedEvents.includes(event.id) && eligible(event).ok)) {
            return 'schedule_guard';
          }
        }
        return null;
      }
      if (tier === 'fast') {
        const reason = (!forceTier && fastGuard()) || (trainerDirectives.length && 'fate_intervention');
        if (reason) {
          tier = hostResult.tier = 'standard';
          hostResult.upgradedFromFast = reason;
        }
      }
      onEvent?.({ type: 'turn.progress', branchId, stage: 'host', tier });
      onEvent?.({ type: 'host.done', hostResult: { ...hostResult } });

      // 步骤 2：第一并行波（判官 ∥ 在场核心演员池）
      let arbiterResult = null;
      const uniqueRevealSources = new Map();
      let actorResponses = [];
      let alignedActorIds = [];
      let explorationCandidateIds = [];
      const injectedDynamicIds = { arbiter: [], narrator: [], narrator_materials: [] };

      const travelMinutesById = Object.fromEntries([[state.locationId, 0], ...reachableLocations.map(r => [r.id, r.totalMinutes])]);
      const proposedVisit = seeking && hostResult.proposedMoveTargetId !== state.locationId
        && Object.hasOwn(travelMinutesById, hostResult.proposedMoveTargetId);
      const runArbiter = async (responses = [], physical = responses) => {
        const physicalActions = living ? physical.filter(a => a.action?.trim())
          .map(({ actorId, action, actionClaim }) => ({ actorId, action, actionClaim })) : [];
        const viewer = { role: 'arbiter' };
        const courtState = meeting ? { ...meeting.state, turn: settingState.turn } : settingState;
        const pending = tradePending(responses);
        const missingIndependent = verdict => pending && verdict?.outcome === 'partial'
          && Array.isArray(verdict.redLines) && verdict.redLines.length && typeof verdict.independentRuling !== 'string';
        const independentRule = '需要本人同意的硬效果未获授权。用 independentRuling 单列不依赖该效果的公开结果；不披露私账。';
        const staticInjected = getStaticInjectedIdsForRole(library, 'arbiter');
        // 去重：静态 System 前缀已包含的常驻条目不在动态尾重复发送
        const dynamicRequired = resolved.arbiter.required.filter(r => !staticInjected.has(r.id));
        recordDelivery(dynamicRequired);
        const preloaded = [];
        const preloadedSet = new Set([...staticInjected, ...resolved.arbiter.requiredIds]);
        const arbiterReadTools = createViewerReadTools(library, courtState, viewer, { alreadyInjectedIds: [...preloadedSet] });
        function preload(rawId, source) {
          const id = String(rawId ?? '').trim();
          if (preloadedSet.has(id)) return false;
          const row = arbiterReadTools.read({ id });
          if (!row.ok || row.alreadyInjected) return false;
          preloaded.push({ id: row.id, title: row.title, family: row.family, text: row.text, source,
            ...(row.nextOffset != null && { nextOffset: row.nextOffset, totalChars: row.totalChars }),
            ...(row.reliability && { reliability: row.reliability }),
            ...(row.degradedFromAccessDenied && { degradedFromAccessDenied: true }) });
          preloadedSet.add(row.id);
          return true;
        }
        for (const sid of selectedSettingIds) preload(sid, 'host_selected');
        // 主持顺手给的 0–2 个规范检索词 -> 0ms BM25 预检补召（最多补 2 条，严格按判官视角鉴权）
        let queryPreloadedCount = 0;
        for (const q of searchQueries) {
          if (queryPreloadedCount >= 2) break;
          const hits = arbiterReadTools.search({ query: q, limit: 2 });
          if (!hits.ok) continue;
          for (const h of hits.items) {
            if (queryPreloadedCount >= 2) break;
            if (preload(h.id, 'host_search_query')) queryPreloadedCount++;
          }
        }

        // 深度使用现有受权索引补查被初筛漏掉的规则，不增加模型往返或演员人数。
        if (tier === 'deep') {
          const hits = arbiterReadTools.search({ query: inputText, family: 'rules', limit: 8 });
          let added = 0;
          for (const hit of hits.items) {
            if (preload(hit.id, 'deep_rule')) added++;
            if (added === 2) break;
          }
        }

        // 探索/打听回合确定性轻抽 3 条不同类别的未见同档安全素材摆在判官桌上当丰富奇遇候选（严禁后期高阶剧透）
        const explorationCandidates = sampleExplorationCandidates(library, settingState, {
          inputText,
          maxItems: 3,
          excludeIds: [...preloadedSet],
        });
        explorationCandidateIds = explorationCandidates.map(c => c.id);
        const arbiterRecalledNotes = recallTopicNotes(viewer, {
          branchId,
          queryTexts: [inputText, ...searchQueries],
          limit: 3,
        }).filter(n => !meeting || ['public', 'world_only'].includes(n.visibility))
          .map(({ turn, summary, visibility, noteId }) => ({ turn, summary, ...(visibility === 'player' ? { noteId } : {}) }));
        const arbiterDynamicWorld = searchDynamicEntriesForViewer(meeting?.state ?? state, viewer, [inputText, ...searchQueries].join(' '), { limit: 3 })
          .map(d => ({ id: d.id, title: d.title, tags: d.tags, text: d.text, reliability: d.reliability, visibility: d.visibility?.scope ?? 'public' }));

        const allowedEvent = createArbiterEventCheck(library, settingState);
        const triggerableEventIds = library.index.triggerEventIds.filter(eid => !state.completedEvents.includes(eid) && allowedEvent(eid));

        // 段 2：给判官提供简洁的追加式近期客观历史，保缓存并防忘掉前几轮位置/事实
        const arbiterPrefixMessages = [];
        for (const t of steppedWindow.turns) {
          const hide = meeting?.hideTurn(t);
          const scope = t.trace?.sceneScope;
          const observed = living && !hide && !localMove && !t.trace?.ledgerReceipt?.unexecuted && t.tier === 'fast' && scope?.locationId === state.locationId
            && scope.localPoint === (state.localPoint ?? '') && !t.actorResponses.some(a => a.privateReply
              || a.delivery && !a.delivery.broadcast || a.perceptions?.some(p => p.private));
          arbiterPrefixMessages.push({ role: 'user', content: hide ? `第${t.turnNumber}轮已结` : `[第${t.turnNumber}轮玩家] ${t.inputText}` });
          const receipt = t.trace?.ledgerReceipt ?? (t.trace?.ledgerChanges || t.trace?.ledgerRejected
            ? hardLedgerReceipt(work, state.ledger, 'arbiter', t.trace.ledgerChanges ?? [], t.trace.ledgerRejected ?? []) : null);
          arbiterPrefixMessages.push({ role: 'assistant', content: JSON.stringify({ outcome: t.arbiter?.outcome ?? 'fast_chat',
            ...(observed && { priorObservation: t.narrativeText.slice(-500) }),
            advanceMinutes: t.trace?.advanceMinutes ?? undefined,
            ...(receipt?.changes?.length ? { ledgerReceipt: { changes: receipt.changes } } : {}),
            ...(!hide && { ruling: t.arbiter?.ruling, ledgerRejected: receipt?.rejected, pendingOffers: receipt?.pendingOffers }) }) });
        }

        if (!meeting) preloaded.push(...openingFacts(state, viewer, preloadedSet));
        const arbiterDynamicEntries = [...dynamicRequired, ...preloaded];
        injectedDynamicIds.arbiter = [...new Set([...arbiterDynamicEntries.map(e => e.id), ...arbiterDynamicWorld.map(e => e.id)])];
        // 引用清单包含首段。只有实际投递的完整文本才可让读取器省略正文。
        const fullyDelivered = new Set(staticInjected);
        for (const row of arbiterDynamicEntries) {
          if (row.nextOffset == null && !row.degradedFromAccessDenied) fullyDelivered.add(row.id);
        }
        for (const row of arbiterDynamicWorld) fullyDelivered.add(row.id);

        const arbiterClocks = resolveVisibleClocks(library, state, viewer).map(clock => {
          if (clock.current !== 0) return clock;
          return { id: clock.id, current: clock.current };
        });
        // 只有完整覆盖静态定义时才能合并报零；不可见、已完成或已推进的时钟不能被复位。
        const allClocksAtZero = arbiterClocks.length === library.lore.clocks.length && arbiterClocks.every(c => c.current === 0);
        const pastEvents = pastClockEvents(library, state);
        const blockedRoutes = (library.index.locationsById.get(state.locationId)?.routes ?? [])
          .filter(route => !meetsStateRequirements(state, route.requires))
          .map(route => ({ to: route.to, requires: route.requires }));
        const arbiterAiStateCurrent = work
          ? Object.fromEntries(listAiStateDescriptors(work, state.ledger, 'arbiter').map(d => [d.key, d.current]))
          : {};
        const previousTraces = localMove ? [] : getActiveSceneTraces(state, state.locationId);
        const arbiterAutoSkills = mergeAutoSkills(state, 'arbiter', inputText);
        const previousPlayerNote = !localMove && !meeting && !isolateNovelTrial && store.searchNotes({ branchId, viewer: { role: 'narrator' }, limit: 1 })
          .find(n => n.visibility === 'player');
        const correctionIds = new Set(arbiterRecalledNotes.map(n => n.noteId).filter(Boolean));
        if (previousPlayerNote) correctionIds.add(previousPlayerNote.noteId);

        const system = buildStaticSystemPrompt(library, 'arbiter', null, { preset: activePreset, work, living, sceneHandoff, sceneDelivery,
          inlineSkill: living && soleBuiltinSkill('arbiter', library, activePreset) });
        const recovery = createRoleRecovery();
        const { parsed: proposal, toolTrace } = await stages.run('arbiter', '', async () => {
          const res = await runRoleWithTools({
            backend, role: 'arbiter', system, recovery,
            dynamicTail: fateTail,
            prefixMessages: arbiterPrefixMessages,
            userPayload: {
              tier,
              ...(control && { playerControl: control }),
              travelMinutesById,
              ...(previousTraces.length && { previousTraces: previousTraces.map(({ id, text, createdAtTurn }) =>
                ({ id, text, observedTurn: createdAtTurn + 1 })) }),
              ...(previousPlayerNote && { previousPlayerNote: { noteId: previousPlayerNote.noteId,
                turnNumber: previousPlayerNote.turnNumber, summary: previousPlayerNote.summary } }),
              locationId: state.locationId,
              ...(blockedRoutes.length ? { blockedRoutes } : {}),
              triggerableEventIds,
              ...(meeting ? Object.fromEntries(Object.entries(priorAgreements.packet).map(([key, rows]) =>
                [key, rows.filter(row => meeting.incoming.includes(row.actorId) || actorInputs.has(row.actorId))])) : priorAgreements.packet),
              ...(pending && { independentRule }),
              time: state.time, ...localClock(state.time), ...sceneElapsed(state.time),
              phase: state.phase,
              present: resolved.arbiter.present,
              ...(state.localPoint && { localPoint: state.localPoint }),
              ...(localMove && { localMove, localRule: '同址移动：把确已同行到落脚点的人也列入 joinedActorIds。没能跟上的实际动作列 heldActionActorIds。' }),
              ...(physicalActions.length && { physicalActions,
                exclusiveRule: '只核动作的客观前提。争用唯一物件时用 actionOwners:{物件键:执行人ID}，不凭意图转移物品。同址分开用 departedActorIds，跨地点才用 movedActors。确定不成立的动作列 heldActionActorIds；需本人调整才列 conflictActorIds，不纠正拒绝或个人见解。' }),
              ...(remote.length ? { remote, contactRule: 'remote 仅为远距线索；跨地点抵达须合法 movedActors；同址重聚用 joinedActorIds。判词仅裁客观行动，现场涉及的人物列 onsiteActorIds，不代说台词。' } : {}),
              playerInput: inputText,
              ...(sceneHandoff && { observedBy: [...actorInputs].map(([actorId, { perceptions }]) => ({ actorId, perceptions })) }),
              ...(living && responses.length && { openChoices: choicesFor(responses), preAuthorized: priorPermission(hostParsed, responses) }),
              ...(seeking && { soughtContacts: meeting.incoming, visitRule: '寻访不等于已见面。实际抵达须填 nextLocationId，留在原地填当前 ID；同址确已重聚填 joinedActorIds，点名不代表对方在场。只裁接触、时间及客观结果，独立发生的事情单列 independentRuling，不代未接触或尚未作答的人发言。' }),
              ...(!meeting && (!sceneHandoff || hostParsed.intentSummary) && { hostSummary: hostResult.intentSummary }),
              ...(state.cycle > 1 ? { recheckRule: '本世新亲见或亲历才在 revealEntryIds 与 revealSources 报 observe 或 experience，省略 fromId，excerpt 逐字取本楼判词。回忆、他人讲述、查旧资料不算本人重新证实。' } : {}),
              ...(hasEstimate && !quickInterview ? { estimatedMinutes: hostResult.estimatedMinutes } : {}),
              ...(cooperation.size ? {
                cooperationResponses: responses.filter(a => cooperation.has(a.actorId)).map(actor => {
                  const statement = publicStatement(actor);
                  return { actorId: actor.actorId, ...(statement.cooperationReply ?? statement),
                    requests: actor.perceptions.filter(p => p.needsCooperation).map(p => p.excerpt) };
                }),
                cooperationRule: '配合意愿只认本人公开答复。尊重拒绝、限度和反提议，不替人说话、改口或取消旧约。仅裁定当前尝试的客观结果及原因；将来才答应做的事不算已经办成。',
              } : {}),
              ...(tradeActors.size || arrivalOffer ? { tradeResponses: responses.filter(a => tradeActors.has(a.actorId))
                .map(a => ({ ...publicStatement(a), consent: a.consent === true })),
                tradeRule: '需要当面配合的硬变化只按本人同意和本轮实账结算。作品动作自动执行，其他实际变化只报 ledgerChanges；不依赖该效果的结果单列 independentRuling。'  } : {}),
              ...(hostResult.proposedMoveTargetId && { proposedMoveTargetId: hostResult.proposedMoveTargetId }),
              ...(hostResult.actionTimeScale != null && { actionTimeScale: hostResult.actionTimeScale }),
              ...(() => {
                const list = resolved.arbiter.presentCharacters;
                if (!list?.length) return {};
                const hoistedStatic = (library.characters?.fixed ?? []).length <= 24;
                return {
                  presentCharacters: list.map(ch => (hoistedStatic && !ch.isRoaming
                    ? {
                        id: ch.id,
                        ...(() => {
                          const core = library.index.charactersById.get(ch.id)?.core ?? {};
                          const staticKeys = ['identity', 'boundaryF', 'secretAgenda', 'factionId', 'worldviewLens'];
                          const changedCore = Object.fromEntries(Object.entries(ch.core ?? {}).filter(([key, value]) => !staticKeys.includes(key) || JSON.stringify(value) !== JSON.stringify(core[key])));
                          return Object.keys(changedCore).length ? { core: changedCore } : {};
                        })(),
                        ...(ch.activeStageId ? { activeStageId: ch.activeStageId } : {}),
                        ...(ch.activeOverlays?.length ? { activeOverlays: ch.activeOverlays } : {}),
                        ...(ch.condition ? { condition: ch.condition } : {}),
                        ...(Object.keys(ch.attitudes ?? {}).length ? { attitudes: ch.attitudes } : {}),
                        ...(ch.matchedDossier?.length ? { matchedDossier: ch.matchedDossier } : {}),
                      }
                    : ch)),
                };
              })(),
              ...(() => {
                const eligibleEvents = listEligibleEventNodes(library, settingState, state.ledger ?? {}, { limit: 3 });
                return eligibleEvents.length ? { eligibleEventNodes: eligibleEvents.map(e => e.requiresLedger || e.requiresClocks
                  ? arbiterEventDefinition(library, e) : { id: e.id }) } : {};
              })(),
              ...(() => {
                const capped = listCappedClocks(library, state);
                return capped.length ? { cappedClocks: capped } : {};
              })(),
              ...(arbiterClocks.length && (allClocksAtZero ? { allClocksAtZero: true } : { clocks: arbiterClocks })),
              ...(pastEvents.length ? { pastClockEvents: pastEvents } : {}),
              ...(work && state.ledger ? { ledger: hardLedgerReceipt(work, state.ledger, 'arbiter')?.current ?? {} } : {}),
              ...(costKeys.length ? { costKeys, costRule: '逐项核对玩家这次打算自用的材料。自用不算交易收付，独立结果写入 independentRuling。成功或部分成功时，除批准的动作自动扣料外，每项报实际减少；未用或用量不明就在 ledgerChanges 报该项 {"add":0}，判词不写成已消耗。' } : {}),
              ...(Object.keys(arbiterAiStateCurrent).length ? { aiStateCurrent: arbiterAiStateCurrent } : {}),
              ...(activeUiReport !== null ? { uiReport: activeUiReport } : {}),
              ...(settledUiFacts.length ? { settledUiFacts } : {}),
              ...(actionCandidate ? {
                actionCandidate: {
                  actionId: actionCandidate.actionId,
                  ...(inferredPaymentFields ? { approvalRule: '即时扣付：玩家确实授权完整执行这项作品动作且条件满足时才填 approveAction:true，不另报动作已管的账。独立事实写入 independentRuling。'  } : {}),
                  title: actionCandidate.title,
                  ok: actionCandidate.ok,
                  ...(actionCandidate.ok
                    ? {
                        receipt: actionCandidate.receipt,
                        changes: actionCandidate.changes,
                        emitEvents: actionCandidate.emitEvents,
                        advanceMinutes: actionCandidate.advanceMinutes,
                        note: '若同意执行，上述 changes 由代码自动结算，不在 ledgerChanges 中重复扣减。',
                      }
                    : { code: actionCandidate.code, reason: actionCandidate.reason }),
                },
              } : {}),
              ...(arbiterAutoSkills.length ? { activeSkills: arbiterAutoSkills } : {}),
              ...(arbiterRecalledNotes.length ? { recalledNotes: arbiterRecalledNotes } : {}),
              ...(arbiterDynamicWorld.length ? { dynamicEntries: arbiterDynamicWorld } : {}),
              ...(!meeting && state.undercurrent ? { undercurrent: state.undercurrent } : {}),
              ...(explorationCandidates.length ? { explorationCandidates } : {}),
              ...(!quickInterview && { roamingLookup }),
              // 匹配标签和排序分已完成检索，不让它们成为判词中的事实或额外线索。
              // 预选是默认路由；保留检索、点名等非默认来源，完整出处仍留在解析结果中。
              dynamicRequiredSettings: arbiterDynamicEntries.map(({ tags, priority, source, ...fact }) =>
                source === 'preselected' ? fact : { ...fact, source }),
            },
            toolPolicy: quickInterview ? 'disabled' : 'enabled',
            recentReads: !meeting && (() => readingWindow(steppedWindow.turns, null,
              makeRoleToolHandlers(state, viewer, { branchId, alreadyInjectedIds: fullyDelivered }), store.trustedStatements, state.turn)),
            toolHandlers: quickInterview ? {} : makeRoleToolHandlers(meeting?.state ?? state, viewer, {
              branchId, meeting,
              alreadyInjectedIds: fullyDelivered,
            }),
            toolBatchContext: quickInterview ? undefined : firstRoamingContext(library.characters.roamingPool?.materials),
            maxToolRounds,
            foldToolResults: tuning.foldConsumedToolResults,
            toolFoldMinChars: tuning.toolFoldMinChars,
            responseFormat: jsonResponseFormat,
            signal,
            onToolCall: info => onEvent?.({ type: 'tool', ...info }),
            onEvent,
          });

          // 不从任意解释中截取示例对象。只在正常结束后重交一次，绝不重跑查阅或回传坏正文。
          let receipt = res;
          let parsed = parseArbiterReceipt(receipt);
          const requestedCosts = costKeys.filter(key =>
            !(actionCandidate?.ok && parsed?.approveAction !== false && spentMaterial(actionCandidate.changes, key)));
          const missing = missingCosts(requestedCosts, parsed, undefined, state.ledger);
          const issue = ledgerProposalIssue(work, parsed, state.ledger);
          const needsIndependent = missingIndependent(parsed);
          const missingVisit = row => proposedVisit && ['partial', 'succeed'].includes(row?.outcome)
            && !Object.hasOwn(travelMinutesById, row.nextLocationId);
          if ((!parsed && res.finishReason === 'stop' && res.text.trim()) || missing.length || issue || needsIndependent || missingVisit(parsed)) {
            const correction = missing.length || issue || needsIndependent || missingVisit(parsed)
              ? [issue && `${issue.message}（${issue.key ?? 'ledgerChanges'}）。`, missing.length && `漏报材料 ${JSON.stringify(missing)}。`,
                missingVisit(parsed) && `缺少有效 nextLocationId。实际到达才填目的地 ID，未抵达填原地点 ${state.locationId}。仅裁客观结果，不代答。`,
                needsIndependent && independentRule,
                '重交完整裁决。硬账只用 ledgerChanges，每键只报 {"add":增减量} 或 {"set":终值}，未消耗报 {"add":0}。'].filter(Boolean).join('')
              : '裁决格式未通过。根据本轮材料和已经查到的事实，重新提交唯一的完整 JSON 对象，含 outcome 与 ruling。不要附解释、示例、思考或工具调用。';
            receipt = await callRoleWithRecovery(backend, {
              role: 'arbiter', system, signal, ...(jsonResponseFormat ? { responseFormat: jsonResponseFormat } : {}),
              messages: [...arbiterPrefixMessages, ...res.exchangeMessages,
                { role: 'user', content: correction }],
              callContext: { phase: 'arbiter:repair', toolRound: res.exchangeMessages.filter(m => m.role === 'assistant').length },
            }, { recovery, onEvent });
            parsed = parseArbiterReceipt(receipt);
          }
          if (missingVisit(parsed)) throw Object.assign(new Error('判官未确认本轮实际地点，请重试裁决。'), { code: 'LW_LOCATION_UNRESOLVED' });
          if (!parsed) {
            const finishReason = receipt.finishReason ?? 'unknown', textChars = String(receipt.text ?? '').length;
            throw Object.assign(new Error(`判官未返回完整裁决，本轮未提交（${finishReason}，${textChars} 字符）`), {
              code: 'ARBITER_INVALID_JSON', finishReason, textChars,
            });
          }
          return { parsed, toolTrace: res.toolTrace };
        });
        const parsed = living ? resolveContinuation(proposal, { host: hostParsed, responses, inputText,
          locationId: state.locationId, uiAction }) : proposal;
        onEvent?.({ type: 'turn.progress', branchId, stage: 'arbiter', tier, outcome: ['succeed', 'partial', 'fail', 'blocked'].includes(parsed.outcome) ? parsed.outcome : 'partial' });
        // 回执仍只接收前两条；超额来源不能用来获知，但同 ID 冲突会使复核证据失效。
        const sources = Array.isArray(parsed.revealSources) ? parsed.revealSources : [];
        const revealSources = sources.slice(0, 2);
        for (const [i, source] of revealSources.entries()) {
          if (source?.entryId && !sources.some((other, j) => j !== i && other?.entryId === source.entryId))
            uniqueRevealSources.set(source.entryId, source);
        }
        return {
          outcome: ['succeed', 'partial', 'fail', 'blocked'].includes(parsed.outcome) ? parsed.outcome : 'partial',
          ruling: typeof parsed.ruling === 'string' ? parsed.ruling : '',
          ...(living && parsed.heldFor && { heldFor: parsed.heldFor }),
          ...(living && parsed.acceptedUnder && { acceptedUnder: parsed.acceptedUnder }),
          ...(typeof parsed.independentRuling === 'string' ? { independentRuling: parsed.independentRuling } : {}),
          ...(typeof parsed.sceneResult === 'string' && { sceneResult: parsed.sceneResult }),
          ...rulingNotices(parsed),
          ...acceptedPlayerCorrection(parsed, correctionIds, inputText),
          ...(['none', 'change', 'world'].includes(parsed.recordingNeed) ? { recordingNeed: parsed.recordingNeed } : {}),
          redLines: Array.isArray(parsed.redLines) ? parsed.redLines : [],
          worldEvents: Array.isArray(parsed.worldEvents) ? parsed.worldEvents.filter(allowedEvent) : [],
          clockDeltas: Array.isArray(parsed.clockDeltas) ? parsed.clockDeltas : [],
          revealEntryIds: Array.isArray(parsed.revealEntryIds)
            ? parsed.revealEntryIds.map(id => String(id ?? '').trim()).filter(Boolean).slice(0, 2)
            : [],
          revealSources,
          // 对齐时演员也应看到试问现场没有经过时间。
          advanceMinutes: quickInterview ? 0 : (Number.isFinite(Number(parsed.advanceMinutes)) ? Number(parsed.advanceMinutes) : hostResult.estimatedMinutes),
          nextLocationId: parsed.nextLocationId ?? null,
          ...(living && parsed.newEncounter === true && { newEncounter: true }),
          ...(localMove && typeof parsed.localArrived === 'boolean' && { localArrived: parsed.localArrived }),
          ...(localMove && typeof parsed.reachedPoint === 'string' && parsed.reachedPoint.trim().length <= 48
            && { reachedPoint: parsed.reachedPoint.trim() }),
          referencedEntryIds: Array.isArray(parsed.referencedEntryIds) ? parsed.referencedEntryIds : [],
          forcedMovedActorIds: Array.isArray(parsed.forcedMovedActorIds) ? parsed.forcedMovedActorIds : [],
          sceneTraces: Array.isArray(parsed.sceneTraces) ? parsed.sceneTraces : [],
          departedActorIds: Array.isArray(parsed.departedActorIds) ? parsed.departedActorIds.filter(id => typeof id === 'string') : [],
          joinedActorIds: Array.isArray(parsed.joinedActorIds) ? parsed.joinedActorIds.filter(id => typeof id === 'string') : [],
          movedActors: parsed.movedActors && typeof parsed.movedActors === 'object' ? parsed.movedActors : {},
          ...(physicalActions.length && Array.isArray(parsed.heldActionActorIds) && {
            heldActionActorIds: physicalActions.map(a => a.actorId).filter(id => parsed.heldActionActorIds.includes(id)),
          }),
          ...(living && parsed.actionOwners && typeof parsed.actionOwners === 'object' && !Array.isArray(parsed.actionOwners) &&
            { actionOwners: Object.fromEntries(Object.entries(parsed.actionOwners).filter(([key, id]) =>
              physicalActions.some(a => a.actorId === id && a.actionClaim?.exclusiveKey === key))) }),
          ...(Array.isArray(parsed.onsiteActorIds) && parsed.onsiteActorIds.every(id => targetActorIds.includes(id))
            ? { onsiteActorIds: parsed.onsiteActorIds } : {}),
          conflictActorIds: Array.isArray(parsed.conflictActorIds) ? parsed.conflictActorIds : [],
          ...(Array.isArray(parsed.tradeActorIds) && parsed.tradeActorIds.length ? { tradeActorIds: parsed.tradeActorIds } : {}),
          approveAction: reliefAction || inferredPaymentFields || rosterKeys.length || actionCandidate?.changes?.some(c => work.ledger.fields[c.key]?.actionOnly)
            ? parsed.approveAction === true && ['succeed', 'partial'].includes(parsed.outcome)
            : parsed.approveAction !== false,
          ...Object.fromEntries(['ledgerChanges', 'ledgerDelta', 'ledgerSet', 'ledgerBefore'].filter(key => Object.hasOwn(parsed, key)).map(key => [key, parsed[key]])),
          ...(parsed.aiStateUpdates && typeof parsed.aiStateUpdates === 'object' && !Array.isArray(parsed.aiStateUpdates) ? { aiStateUpdates: parsed.aiStateUpdates } : {}),
          toolTrace,
        };
      };

      const publicActionNotice = (actionCandidate?.ok && actionCandidate.visibility === 'public')
        ? { actionId: actionCandidate.actionId, title: actionCandidate.title }
        : (typeof uiCommit?.publicNotice === 'string' && uiCommit.publicNotice.trim()
            ? { source: 'ui_public_notice', notice: uiCommit.publicNotice.trim() }
            : null);

      const extractSensoryNotices = (report) => {
        if (!report || typeof report !== 'object') return [];
        const raw = [];
        if (Array.isArray(report.actorSensoryNotices)) raw.push(...report.actorSensoryNotices);
        if (Array.isArray(report.savedReport?.actorSensoryNotices)) raw.push(...report.savedReport.actorSensoryNotices);
        if (Array.isArray(report.submittedReport?.actorSensoryNotices)) raw.push(...report.submittedReport.actorSensoryNotices);
        return raw;
      };
      const sensoryRecords = [
        ...extractSensoryNotices(activeUiReport),
        ...seenUiReceipts.flatMap(r => extractSensoryNotices(r.report)),
      ];

      const actorRecoveries = new Map();
      const recoveryForActor = actorId => {
        if (!actorRecoveries.has(actorId)) actorRecoveries.set(actorId, createRoleRecovery());
        return actorRecoveries.get(actorId);
      };
      const playActor = (part, request) => stages.run('actor', `${part}:${request.actorId}`, () => runSingleActor(request), request.actorId);
      const perform = (actorId, heardNow = null) => playActor('initial', {
        steppedWindow,
        state,
        branchId,
        actorId,
        recovery: recoveryForActor(actorId),
        negotiating: tradeActors.has(actorId),
        ...actorInputs.get(actorId),
        heardNow,
        dynamicTail,
        publicActionNotice,
        unexplainedSensations: selectActorSensoryNotices(sensoryRecords, actorId, state.present),
        signal,
        onEvent,
      });
      const runActorsWave = (ids = targetActorIds) => finishWave(ids.map(id => perform(id)));

      const pendingActors = replies => [...tradeActors].filter(id => !replies.some(a => a.actorId === id && a.consent));
      const tradePending = replies => arrivalOffer || pendingActors(replies).length > 0;
      function answerOnly(actor) {
        if (!actor.consent && (actor.independentReply || actor.stance === 'agree' || actor.counterOffer)) actor.tradeSpeechWithheld = true;
        actor.action = '';
        delete actor.publicDetail;
      }
      // 交易在答复阶段，演员提出的收付动作不是已经发生的事实。反提议仍可接戏。
      function projectNegotiations(replies, late = false, blocked = tradePending(replies)) {
        for (const actor of replies) {
          if (!tradeActors.has(actor.actorId)) continue;
          if (cooperation.has(actor.actorId)) {
            // A late trade classification cannot turn the only verified request into an offer.
            if (late && !actor.separateCooperation && !actor.perceptions.some(p => p.kind === 'addressed' && !p.needsCooperation)) continue;
            actor.separateCooperation = true;
          }
          if (blocked) answerOnly(actor);
        }
      }

      const handoffFixes = [];
      function reconcileTrade(field, completedAction = null) {
        const { ruling, redLines, outcome, sceneTraces, independentRuling = '' } = arbiterResult;
        handoffFixes.push({ field, raw: { ruling, redLines, outcome, sceneTraces } });
        const withheld = field === 'unconfirmedTrade' ? '本人未确认，相关硬效果未执行。'
          : field === 'rejectedLedger' ? '回执 changes 中的变动已经生效；未获回执支持的硬效果未执行。独立自用消耗不能证明双方已交割。' : '以实际回执为准。';
        arbiterResult.ruling = completedAction
          ? `已执行作品动作「${completedAction.title}」，以实际回执为准。${independentRuling}`
          : withheld + independentRuling;
        arbiterResult.sceneResult = arbiterResult.ruling; // 仅程序重建的交割说明与独立现场结果。
        arbiterResult.redLines = completedAction ? [...redLines] : [];
        const facts = new Set(independentRuling.split(/(?<=[。！？!?])|\n/u).map(sentence => sentence.trim()).filter(Boolean));
        arbiterResult.sceneTraces = sceneTraces.filter(item => facts.has(item?.text));
        Object.assign(arbiterResult, rulingNotices(arbiterResult));
        if (!completedAction && outcome === 'succeed') arbiterResult.outcome = 'partial';
      }
      // 主持分诊先于演员。只在本人提出需要核实的现场动作时补裁，不从台词猜意图。
      let connected = false;
      if (tier === 'fast') {
        const order = stagePreview && !localMove && !hostResult.proposedMoveTargetId && !tradeActors.size
          && !cooperation.size && !arrivalOffer && !costKeys.length && !actionCandidate && !hasUiStateOrLedgerCommit
          && duetOrder(hostParsed.replyOrder, targetActorIds);
        if (order) {
          const duet = await playDuet(order, actorInputs, perform);
          actorResponses = duet.actors;
          connected = duet.connected;
        } else actorResponses = await runActorsWave();
        if (tradeActors.size) projectNegotiations(actorResponses);
        if (living && !forceTier && actorResponses.some(({ action, actionClaim }) =>
          action?.trim() && (actionClaim?.fromLocationId === state.locationId || actionClaim?.toLocationId || actionClaim?.exclusiveKey))) {
          tier = hostResult.tier = 'standard';
          hostResult.upgradedFromFast = 'actor_action_guard';
        }
      }
      if (tier !== 'fast') {
        if (cooperation.size || tradeActors.size) {
          const needed = id => tradeActors.has(id) || cooperation.has(id);
          const decide = async () => {
            const replies = await runActorsWave(targetActorIds.filter(needed));
            projectNegotiations(replies);
            return { replies, ruling: await runArbiter(replies) };
          };
          const [{ replies, ruling }, others] = await finishWave([decide(), runActorsWave(targetActorIds.filter(id => !needed(id)))]);
          const byId = new Map([...replies, ...others].map(a => [a.actorId, a]));
          actorResponses = targetActorIds.map(id => byId.get(id));
          arbiterResult = ruling;
        } else if (living) {
          // 单人也能主动改变现场。复用轻档已完成的表演，不交台词或合作授权。
          if (!actorResponses.length) actorResponses = await runActorsWave();
          arbiterResult = await runArbiter([], actorResponses);
        } else {
          [arbiterResult, actorResponses] = await finishWave([runArbiter(), runActorsWave()]);
        }
        stages.checkingLedger(true);
        const beforeRuling = tradeActors.size;
        for (const id of arbiterResult.tradeActorIds ?? []) tradeActors.add(id);
        // 所有人都必须确认才可收付。未在场的意图对象只参与拦截，不进入实际交易人名单。
        if (arbiterResult.tradeActorIds) arbiterResult.tradeActorIds = arbiterResult.tradeActorIds.filter(id => presentIds.has(id));
        if (tradeActors.size !== beforeRuling) projectNegotiations(actorResponses, true);
        if (tradePending(actorResponses)) reconcileTrade('unconfirmedTrade');
        for (const actor of actorResponses) {
          const unwilling = cooperation.has(actor.actorId)
            ? actor.privateReply || (publicStatement(actor).cooperationReply?.stance ?? actor.stance) !== 'agree'
            : actor.stance === 'refuse';
          if (unwilling && state.present.includes(actor.actorId) && !arbiterResult.forcedMovedActorIds.includes(actor.actorId)) {
            delete arbiterResult.movedActors[actor.actorId];
            if (localMove) arbiterResult.joinedActorIds = arbiterResult.joinedActorIds.filter(id => id !== actor.actorId);
          }
        }

        // 仅在判官结论与某位演员前提发生实质撞车时，对该受冲突演员定向对齐 1 次（追加续写保 KV 缓存）
        // 裁决可以纠正客观前提，不能要求交易一方改口同意。
        const conflictSet = new Set(arbiterResult.conflictActorIds.filter(id => targetActorIds.includes(id) && !tradeActors.has(id) && !cooperation.has(id)
          && !arbiterResult.heldActionActorIds?.includes(id)));
        if (conflictSet.size > 0) {
          alignedActorIds = [...conflictSet];
          const prevById = new Map(actorResponses.map(a => [a.actorId, a]));
          const realigned = await finishWave(alignedActorIds.map(actorId => playActor('alignment', {
            steppedWindow,
            state,
            branchId,
            actorId,
            recovery: recoveryForActor(actorId),
            ...actorInputs.get(actorId),
            dynamicTail,
            alignmentRuling: arbiterResult,
            unexplainedSensations: prevById.get(actorId)?.unexplainedSensations,
            priorExchange: prevById.get(actorId)?._exchange ?? null,
            signal,
            onEvent,
          })));
          const byId = new Map(realigned.map(a => [a.actorId, a]));
          actorResponses = actorResponses.map(a => {
            const corrected = byId.get(a.actorId);
            if (!corrected) return a;
            if (!living) return corrected;
            // The judge can correct a physical premise, not rewrite a decision or widen its audience.
            return { ...a, aligned: true, action: corrected.action, actionClaim: corrected.actionClaim, publicDetail: corrected.publicDetail };
          });
        }
      }

      const stillNegotiating = pendingActors(actorResponses);
      const unconfirmedTrade = arrivalOffer || stillNegotiating.length > 0;
      const pendingOffers = stillNegotiating.filter(id => presentIds.has(id))
        .map(actorId => ({ actorId, quote: addressedOffer(actorInputs.get(actorId)?.perceptions ?? []) }));
      const authorRedLines = arbiterResult?.redLines.length ?? 0;

      // 在主笔动笔前先解析本轮判官定下的地点与时间变化，确保主笔正文与引擎状态 100% 同步！
      // 裁决只信结构化字段：非法目的地留在原地，不从中文正文反猜移动与耗时。
      let advanceMinutes = quickInterview ? 0 : Math.max(0, arbiterResult ? Number(arbiterResult.advanceMinutes) || 0 : hostResult.estimatedMinutes);
      const allowed = new Set(Object.keys(travelMinutesById));
      const proposedLocation = arbiterResult?.nextLocationId;
      const validNextLoc = proposedLocation && allowed.has(proposedLocation) ? proposedLocation : state.locationId;
      if (proposedLocation && !allowed.has(proposedLocation)) {
        arbiterResult.redLines.push('目标地点不在当前可达拓扑中，本轮留在原地。');
        handoffFixes.push({ field: 'nextLocationId', raw: proposedLocation, fixed: state.locationId });
        arbiterResult.nextLocationId = state.locationId;
      }
      const actualLocChanged = validNextLoc !== state.locationId;

      let stateWithMoves = structuredClone(state);
      const normalizedMovedActors = {};
      for (const [aid, rawLoc] of Object.entries(arbiterResult?.movedActors ?? {})) {
        const origin = stateWithMoves.actors[aid]?.locationId ?? stateWithMoves.roamingActors?.[aid]?.runtime?.locationId;
        const reachable = new Set([origin, ...computeReachableLocations(library, origin, stateWithMoves).map(r => r.id)]);
        const destId = typeof rawLoc === 'string' && reachable.has(rawLoc) ? rawLoc : null;
        if (!destId) { arbiterResult.redLines.push('人物位移目标不在其可达拓扑中，保持原位。'); continue; }
        if (work?.scheduleGoals && destId === origin && library.index.charactersById.get(aid)?.schedule.some(s => s.goal)) continue;
        if (stateWithMoves.actors[aid]) {
          stateWithMoves.actors[aid].locationId = destId;
          normalizedMovedActors[aid] = destId;
        } else if (stateWithMoves.roamingActors?.[aid]?.runtime) {
          stateWithMoves.roamingActors[aid].runtime.locationId = destId;
          normalizedMovedActors[aid] = destId;
        }
      }

      // 在主笔动笔前一次性算齐本轮全部前台确定性候选态（时间/地点/在场/显性时钟/日历与判官事件/阶段切换），确保主笔与落账 100% 同源！
      const locationChanged = actualLocChanged;
      const worldEvents = arbiterResult?.worldEvents ?? [];
      const autoEvents = worldEvents.filter(id => eventFlags.has(id));
      let appliedAction = null;
      const currentReceipts = [];
      let arbiterTransfers;
      let refusedLedger = false;
      const ledgerChanges = [];
      const ledgerRejected = [];

      // 重 UI 回传数据合并：作者面板自治状态（uiState）与可选硬账变更（整笔原子校验），并清空本轮已消费的 pendingUiReport
      let uiStateModified = false;
      let pendingReportCleared = false;
      if (uiCommit?.uiStateReplace && typeof uiCommit.uiStateReplace === 'object' && !Array.isArray(uiCommit.uiStateReplace)) {
        stateWithMoves.uiState = structuredClone(uiCommit.uiStateReplace);
        uiStateModified = true;
      } else if (uiCommit?.uiStatePatch && typeof uiCommit.uiStatePatch === 'object' && !Array.isArray(uiCommit.uiStatePatch)) {
        stateWithMoves.uiState = {
          ...(stateWithMoves.uiState && typeof stateWithMoves.uiState === 'object' ? stateWithMoves.uiState : {}),
          ...structuredClone(uiCommit.uiStatePatch),
        };
        uiStateModified = true;
      }
      if (state.pendingUiReport !== null && state.pendingUiReport !== undefined) {
        stateWithMoves.pendingUiReport = null;
        pendingReportCleared = true;
      }
      if (uiApplied && arbiterResult?.outcome !== 'fail' && arbiterResult?.outcome !== 'blocked') {
        if (uiApplied.ok) {
          stateWithMoves.ledger = uiApplied.ledger;
          currentReceipts.push(uiApplied);
          ledgerChanges.push(...uiApplied.changes);
        } else {
          ledgerRejected.push(...uiApplied.rejected);
        }
      }

      // 作品硬账动作与判官硬账变更按序在同一份候选账本上试算（整笔原子生效，绝不拿旧快照覆盖同轮 UI 变更、绝不双计扣账）
      if (work && arbiterResult && arbiterResult.outcome !== 'fail' && arbiterResult.outcome !== 'blocked') {
        // A host guess cannot bypass an unresolved offer by picking a catalogue action instead.
        if (unconfirmedTrade && !uiAction?.actionId && actionCandidate?.ok && actionCandidate.changes.length) {
          arbiterResult.approveAction = false;
          ledgerRejected.push({ actionId: actionCandidate.actionId, code: 'TRADE_UNCONFIRMED', message: '交易条件尚未确认，未执行推测的作品动作' });
        }
        if (rosterKeys.length && arbiterResult.approveAction && rosterKeys.some(key =>
          !Array.isArray(arbiterResult.ledgerChanges?.[key]?.set ?? arbiterResult.ledgerSet?.[key]))) {
          arbiterResult.approveAction = false;
          ledgerRejected.push({ actionId: actionCandidate.actionId, code: 'ROSTER_REQUIRED', message: '本轮尚未核实完整名单' });
        }
        if (actionCandidate?.ok && arbiterResult.approveAction !== false) {
          const reeval = evaluateWorkAction(work, stateWithMoves, actionCandidate.actionId, {
            input: uiAction?.input,
            customActionHandlers,
          });
          if (reeval.ok) {
            stateWithMoves.ledger = structuredClone(reeval.nextLedger);
            appliedAction = {
              actionId: reeval.actionId,
              title: reeval.title,
              visibility: reeval.visibility,
              receipt: reeval.receipt,
              changes: reeval.changes,
            };
            currentReceipts.push(appliedAction);
            ledgerChanges.push(...reeval.changes);
            for (const eid of reeval.emitEvents ?? []) {
              if (!stateWithMoves.completedEvents.includes(eid) && !autoEvents.includes(eid)) {
                autoEvents.push(eid);
              }
            }
            if (!quickInterview && (advanceMinutes === 0 || reliefAction) && reeval.advanceMinutes > advanceMinutes) {
              advanceMinutes = reeval.advanceMinutes;
              if (reliefAction) arbiterResult.advanceMinutes = advanceMinutes;
            }
          } else {
            actionCandidate = reeval;
            ledgerRejected.push({ actionId: reeval.actionId, code: reeval.code, message: reeval.reason });
          }
        }
        if (['ledgerChanges', 'ledgerDelta', 'ledgerSet'].some(key => Object.hasOwn(arbiterResult, key))) {
          const applied = applyArbiterLedger(work, stateWithMoves.ledger, arbiterResult, settledUiFacts, currentReceipts,
            { snapshot: state.ledger, unconfirmedTrade, deniedCosts: reliefAction && !appliedAction ? reliefAction.effects.ledgerDelta : null,
              deniedActionFields: appliedAction ? null : inferredPaymentFields });
          if (applied.ok) {
            stateWithMoves.ledger = applied.ledger;
            // 自用材料仍进实账，但不能充当同楼交易或旧约履行的交付凭据。
            arbiterTransfers = applied.changes.filter(c => c.visibility !== 'world_only' && typeof c.after === 'number' && !costKeys.includes(c.key))
              .map(({ key, before, after }) => ({ key, before, after }));
            ledgerChanges.push(...applied.changes);
          } else {
            refusedLedger = true;
            ledgerRejected.push(...applied.rejected);
          }
        }
        if (refusedLedger && rosterKeys.length && appliedAction) {
          throw Object.assign(new Error('名单未通过核验，不能提交对应事件'), { code: 'LW_LEDGER_REJECTED' });
        }
        if (arbiterResult.aiStateUpdates && !refusedLedger) {
          const aiApplied = applyAiStateUpdates(work, stateWithMoves.ledger, arbiterResult.aiStateUpdates, { analyzer: 'arbiter' });
          stateWithMoves.ledger = aiApplied.ledger;
          ledgerChanges.push(...aiApplied.changes);
          ledgerRejected.push(...aiApplied.rejected);
        }
      }
      const missingMaterials = missingCosts(costKeys, arbiterResult, ledgerChanges);
      // 硬资源耗用仍要可核验。被拒的效果不授权任何依赖它的成果，但独立回应可以继续。
      const deniedConsumption = unconfirmedTrade && missingMaterials.length && missingMaterials.every(key =>
        ledgerRejected.some(r => r.key === key && r.code === 'TRADE_UNCONFIRMED'));
      if (deniedConsumption) {
        // 自用与待确认支出指向同一项且被拒，不能把依赖该项的结果当作独立实绩。
        delete arbiterResult.independentRuling;
        reconcileTrade('unconfirmedTrade');
      } else if (missingMaterials.length) {
        throw Object.assign(new Error('材料用量没有核对清楚，本轮未提交。可说明用哪些材料、各用多少后再试。'), {
          code: 'ARBITER_COST_UNSETTLED',
        });
      }
      const deniedAction = inferredPaymentFields && !appliedAction;
      const noEffect = tradeActors.size > 0 && !appliedAction && !arbiterTransfers?.some(row => row.before !== row.after);
      const tradeWithheld = unconfirmedTrade || refusedLedger || deniedAction || noEffect;
      if (inferredPaymentFields && appliedAction && !tradeWithheld) {
        // 动作的数量和结果只能由作者定义给出，判官的二次描述可能与已执行值冲突。
        reconcileTrade('settledAction', appliedAction);
      }
      if (arbiterResult && !unconfirmedTrade && tradeWithheld) {
        const movementLimits = arbiterResult.redLines.splice(authorRedLines);
        reconcileTrade('rejectedLedger', appliedAction);
        arbiterResult.redLines.push(...movementLimits);
      }
      if (tradeWithheld) {
        for (const actor of actorResponses) {
          if (tradeActors.size ? !tradeActors.has(actor.actorId) : !refusedLedger || !actor.perceptions.some(p => p.kind === 'addressed' && !p.needsCooperation)) continue;
          if ((refusedLedger || deniedAction) && !actor.independentReply && (!actor.consent || actor.action || actor.publicDetail)) actor.tradeSpeechWithheld = true;
          answerOnly(actor);
        }
      }
      if (arbiterResult && !ledgerRejected.length && !tradeWithheld) stages.checkingLedger(false);
      // 批准的作品动作可能补上本轮实际耗时。只按最终区间排班一次。
      const nextTimeAfterAdvance = state.time + advanceMinutes;
      const willRunOffscreen = hostResult.triggerOffscreen || actualLocChanged || advanceMinutes >= 30;
      const moved = new Set(Object.keys(normalizedMovedActors));
      applyDueSchedules(
        stateWithMoves, state.time, nextTimeAfterAdvance, moved,
        { deferPureOffscreen: willRunOffscreen, prevLocationId: state.locationId, nextLocationId: validNextLoc },
      );
      if (arbiterResult) arbiterResult.movedActors = normalizedMovedActors;
      const switched = actualLocChanged ? null : settledLocalMove(localMove, arbiterResult);
      if (living) alignSceneActions(actorResponses, state.locationId, stateWithMoves, arbiterResult);
      if (switched && arbiterResult) {
        const blocked = new Set(actorResponses.filter(a => a.actionHeld && a.actionClaim?.accompany).map(a => a.actorId));
        arbiterResult.joinedActorIds = arbiterResult.joinedActorIds.filter(id => !blocked.has(id));
        for (const { actorId, stance, action, actionClaim } of actorResponses) {
          if (arbiterResult.outcome !== 'succeed' || actionClaim?.accompany !== true || actionClaim.fromLocationId !== state.locationId || actionClaim.toLocationId
            || !action?.trim() || stance === 'refuse' || cooperation.has(actorId) || tradeActors.has(actorId)
            || arbiterResult.departedActorIds.includes(actorId) || arbiterResult.joinedActorIds.includes(actorId)) continue;
          arbiterResult.joinedActorIds.push(actorId);
        }
      }
      const nextPresent = transitionContacts(state, stateWithMoves, validNextLoc, arbiterResult, seenNames, switched);
      const scheduleGoals = work?.scheduleGoals ? await runScheduledGoals(state, stateWithMoves, {
        stages, minute: nextTimeAfterAdvance, nextLocationId: validNextLoc, moved, branchId, signal, onEvent,
      }) : [];
      const acted = scheduleGoals.filter(row => row.decision === 'act');
      const relief = reliefActions.get(appliedAction?.actionId);
      const determined = new Set(acted.map(row => row.clockId));
      if (relief) determined.add(relief);
      const deltas = (arbiterResult?.clockDeltas ?? []).filter(d => modelClockAllowed(d) && !determined.has(String(d?.id ?? '').trim()));
      for (const row of acted) if (row.clockId !== relief) deltas.push({ id: row.clockId, delta: 1, evidence: row.action });
      if (relief) deltas.push({ id: relief, delta: -1, reason: appliedAction.title });
      let foregroundClockChanges = [];
      if (deltas.length) {
        const clkRes = applyClockDeltas(library, stateWithMoves, deltas, {
          turn: state.turn + 1, sources: [arbiterResult?.ruling, ...actorResponses.map(a => publicStatement(a).action),
            ...acted.map(row => row.action)],
        });
        stateWithMoves = clkRes.state;
        foregroundClockChanges = clkRes.changes;
        for (const eid of clkRes.triggeredEventIds) {
          if (!stateWithMoves.completedEvents.includes(eid) && !autoEvents.includes(eid)) {
            autoEvents.push(eid);
          }
        }
      }

      // 推进时间、地点、在场与判官/时钟事件后，再按新状态校验日历事件及互斥组。
      const foregroundEvents = applyWorldEventCommit(library, stateWithMoves, {
        eventIds: autoEvents,
        advanceMinutes,
        nextLocationId: validNextLoc,
        nextPresent,
        bumpTurn: false,
      });
      let preEventCommit = foregroundEvents.state;
      if (actualLocChanged || switched) store.recallRoaming(branchId, preEventCommit, '', true);
      for (let i = autoEvents.length - 1; i >= 0; i--) {
        if (!preEventCommit.completedEvents.includes(autoEvents[i])) autoEvents.splice(i, 1);
      }
      const departure = library.index.openingDepartureId, opening = library.world.opening;
      if (departure && preEventCommit.phase === opening.phase && preEventCommit.locationId !== opening.locationId
          && !preEventCommit.completedEvents.includes(departure)
          && createArbiterEventCheck(library, { ...preEventCommit, turn: settingState.turn })(departure)) {
        preEventCommit = applyWorldEventCommit(library, preEventCommit, { eventIds: [departure], bumpTurn: false }).state;
        autoEvents.push(departure);
      }
      const calendarTriggered = [];
      const calendarEligible = createEntryEligibility(library, { ...preEventCommit, turn: settingState.turn });
      for (const entry of library.index.calendarEvents) {
        if (library.index.guardedEvents.has(entry.id)) continue;
        if (preEventCommit.completedEvents.includes(entry.id) || autoEvents.includes(entry.id)) continue;
        if (calendarEligible(entry).ok) {
          calendarTriggered.push(entry.id);
          autoEvents.push(entry.id);
        }
      }
      if (calendarTriggered.length > 0 || library.index.guardedEvents.size) {
        const resolvedEvents = applyWorldEventCommit(library, preEventCommit, {
          eventIds: calendarTriggered,
          resolveOffscreen: true,
          bumpTurn: false,
        });
        preEventCommit = resolvedEvents.state;
        autoEvents.push(...resolvedEvents.maturedEvents);
      }
      stateWithMoves = preEventCommit;
      const observedNow = new Set();
      for (const item of arbiterResult?.sceneTraces ?? []) {
        if (typeof item?.text !== 'string') continue;
        const result = applySceneTraceRecord(library, stateWithMoves, item);
        if (!result.ok) continue;
        stateWithMoves = result.state;
        if (result.locationId === validNextLoc) observedNow.add(result.trace.id);
      }
      stateWithMoves = applyRuntimeMaintenance(library, stateWithMoves, { countKnowledge: false, archive: false }).state;

      // 先冻结移动前见闻；角色单独离场时也不能把原场回答当作当前回应。
      for (const act of actorResponses) act.atLocationId = state.locationId;
      for (const item of Array.isArray(hostParsed.observations) ? hostParsed.observations : []) {
        if (item?.afterMove == null && !presentIds.has(item?.actorId) && !nextPresent.includes(item?.actorId)) reportRouting('NOT_PRESENT');
      }
      const contactChange = actualLocChanged || Boolean(switched) || nextPresent.some(id => !presentIds.has(id)) || [...presentIds].some(id => !nextPresent.includes(id));
      for (const act of actorResponses) if ((sceneDelivery && contactChange) || switched || actualLocChanged || !nextPresent.includes(act.actorId)) {
        act.scenePart = 'beforeMove';
      }
      if (living) commitSpeech(library, state, stateWithMoves, actorResponses, scenePerception);
      // 若玩家本轮实际抵达了新地点，基于最新候选态唤醒新地点的在场演员（最多 3 位）并行入戏接场
      if ((arbiterResult || switched) && (actualLocChanged || switched || nextPresent.some(id => !presentIds.has(id)))) {
        const departures = new Map(actorResponses.map(a => [a.actorId, a]));
        if (nextPresent.length > 0) {
          const arrivalResolved = resolveTurnContext(library, { ...stateWithMoves, turn: settingState.turn }, {
            deferActors: true,
            activeActorIds: nextPresent,
          });
          // 优先唤醒抵达后的实际受话人（含同行者），再让新场旁人自然接戏。
          const candidates = nextPresent.map(actorId => ({ actorId, perceptions: perceptionsFor(arrivalResolved, actorId, true) }))
            .filter(({ actorId, perceptions }) => (actualLocChanged || !presentIds.has(actorId))
              ? perceptions.length || !departures.has(actorId) : switched && perceptions.length)
            .sort((a, b) => perceptionPriority(b.perceptions) - perceptionPriority(a.perceptions));
          const arrivals = candidates.slice(0, 3);
          // 三人是演出上限，不是收件上限。旁听记录不产生本人表态或主笔发言权。
          if (living) for (const { actorId, perceptions } of candidates.slice(3)) {
            const heard = perceptions.filter(p => p.broadcast || p.private);
            if (heard.length) passive.push({ actorId, perceptions: heard, perceptionOnly: true, atLocationId: validNextLoc, scenePart: 'afterMove' });
          }
          const arrivalResponses = await finishWave(arrivals.map(({ actorId, perceptions }) => {
            const input = actorInput(arrivalResolved, actorId, perceptions, stateWithMoves);
            const own = departures.get(actorId);
            const heard = heardSpeech(actorResponses, actorId);
            return playActor('arrival', {
              steppedWindow,
              dynamicTail,
              state: stateWithMoves,
              joinedContact: (living || sceneDelivery) && !presentIds.has(actorId),
              travelMinutes: advanceMinutes,
              negotiating: perceptions.some(p => p.tradeOffer),
              branchId,
              actorId,
              recovery: recoveryForActor(actorId),
              ...input,
              previousScene: own || heard.length ? {
                ...(own && { perceptions: own.perceptions, response: ownStatement(own) }),
                ...(heard.length && { heardSpeech: heard }),
              } : null,
              unexplainedSensations: selectActorSensoryNotices(sensoryRecords, actorId, state.present),
              alignmentRuling: work?.scheduleGoals && arbiterResult ? { ...arbiterResult, advanceMinutes } : arbiterResult,
              signal,
              onEvent,
            });
          }));
          if (living) alignSceneActions(arrivalResponses, validNextLoc, stateWithMoves, arbiterResult, actorResponses);
          for (const act of arrivalResponses) {
            if (act.perceptions.some(p => p.tradeOffer)) {
              answerOnly(act);
              if (!actorInputs.get(act.actorId)?.perceptions.some(p => p.kind === 'addressed')) {
                const placeholder = pendingOffers.findIndex(p => p.actorId === act.actorId && p.quote === null);
                if (placeholder >= 0) pendingOffers.splice(placeholder, 1);
              }
              if (!act.consent) pendingOffers.push({ actorId: act.actorId, quote: addressedOffer(act.perceptions) });
            }
            actorResponses.push({ ...act, atLocationId: validNextLoc, scenePart: 'afterMove' });
          }
        }
      }

      if (living) commitSpeech(library, stateWithMoves, stateWithMoves, actorResponses.filter(a => a.scenePart === 'afterMove'), scenePerception);
      onEvent?.({ type: 'wave1.done', tier, arbiterResult, actorCount: actorResponses.length, alignedActorIds, actualLocChanged, validNextLoc });

      // 步骤 3：主笔（Narrator）基于最新确定性候选态解析必读设定 + 统一门控多方递素材 + 本地防复读阻尼 + 流式直出
      // 沉默不等于退出受限场景。沿用最近仍在场的合稿受众，权限继续由原楼签收记录核验。
      const lastAudience = steppedWindow.turns.findLast(turn => turn.actorResponses?.some(a => stateWithMoves.present.includes(a.actorId)));
      const historyActors = actorResponses.length ? actorResponses
        : lastAudience ? lastAudience.actorResponses.filter(a => stateWithMoves.present.includes(a.actorId))
          : stateWithMoves.present.map(actorId => ({ actorId }));
      const hasRestrictedHistory = steppedWindow.turns.some(turn => turn.actorResponses?.some(old =>
        !historyActors.some(now => now.actorId === old.actorId) || old.perceptions?.some(p => p.private)
        || old.delivery && !old.delivery.broadcast || old.dramaticAside));
      const restrictHistory = meeting || (living && (contactChange || (historyActors.length || stagePreview) && hasRestrictedHistory));
      const lensActors = restrictHistory && living ? historyActors : actorResponses;
      const lens = sceneHandoff || restrictHistory
        ? sceneHistory(store, branchId, steppedWindow.turns, lensActors, stateWithMoves, Boolean(restrictHistory)) : null;
      const canShare = id => {
        if (!lens) return true;
        const entry = library.index.entriesById.get(id);
        return entry && (entry.family === 'rules' || lens.visible(entry));
      };
      const narratorPreset = sessionWritingPreset ? { ...activePreset, writingPreset: sessionWritingPreset } : activePreset;
      const narratorSystem = buildStaticSystemPrompt(library, 'narrator', null, { preset: narratorPreset, living, sceneHandoff, sceneDelivery, dramatic, inWorld });
      const narratorStaticIds = getStaticInjectedIdsForRole(library, 'narrator', null, sceneHandoff);
      // 纯时间流逝也可能切换互斥条目。本楼的首次投递不能先被自身的 once/冷却挡掉。
      stateWithMoves.turn = state.turn + 1;
      const resolvedForNarrator = resolveTurnContext(library, stateWithMoves,
        { inputText, previousText: prevNarrativeTail, deferActors: true });
      const dynamicPlayerRequired = resolvedForNarrator.narrator.required.filter(r => !narratorStaticIds.has(r.id) && canShare(r.id));
      recordDelivery(dynamicPlayerRequired);
      injectedDynamicIds.narrator = dynamicPlayerRequired.map(r => r.id);

      const narratorKnownOrQueued = new Set([...narratorStaticIds, ...dynamicPlayerRequired.map(r => r.id)]);
      const sceneMaterials = [];
      const revealedToNarrator = [];
      const eligibleForDisclosure = createEntryEligibility(library, stateWithMoves);

      // 通道 A：判官 → 主笔（revealEntryIds 0–2 条）：统一执行生效门控 + 防早期剧透 + 同步落账玩家已见
      for (const rid of (arbiterResult?.revealEntryIds ?? []).slice(0, 2)) {
        const entry = library.index.entriesById.get(rid);
        if (!entry || entry.excludeRoles?.includes('narrator') || entry.excludeRoles?.includes('arbiter')) continue;
        const previous = stateWithMoves.acquiredKnowledge?.player?.[rid];
        if (narratorKnownOrQueued.has(rid) && (!previous || isCurrentKnowledgeVerified(previous))) continue;
        if (!entry.discoverableBy.length || entry.discoverableBy.includes('locked')) continue;
        if (!eligibleForDisclosure(entry).ok || isEarlyGameSpoiler(entry, stateWithMoves)) continue;
        const source = revealSource(entry, arbiterResult);
        if (!source) continue;
        if (pendingVerified(previous) && !isHearsay(source)) {
          const evidence = uniqueRevealSources.get(rid);
          if (!evidence || (evidence.fromId != null && evidence.fromId !== 'player') ||
              (evidence.reliability !== undefined && evidence.reliability !== 'verified')) continue;
        }
        const acq = applyKnowledgeAcquire(library, stateWithMoves, {
          target: 'player',
          entryId: rid,
          ...source,
        }, eligibleForDisclosure);
        if (!acq.ok) continue;
        stateWithMoves = acq.state;
        const { via, fromId } = source;
        if (pendingVerified(acq.record) && !isHearsay(source)) continue;
        const reliability = pendingVerified(acq.record) ? 'rumor' : acq.record.reliability;
        const origin = pendingKnowledgeOrigin(acq.record);
        const injected = dynamicPlayerRequired.find(e => e.id === rid);
        if (injected) injected.knowledgeMeta = { via, fromId, reliability, ...origin };
        else sceneMaterials.push({ id: entry.id, title: entry.title, family: entry.family, text: entry.text, source: 'arbiter_reveal', via, fromId, reliability, ...origin });
        narratorKnownOrQueued.add(rid);
        revealedToNarrator.push({ id: rid, source: 'arbiter_reveal', via, fromId, reliability, ...origin });
      }

      // 通道 B：演员 → 主笔（sharedEntryIds）：严格校验条目已生效 + 演员有权读 + 允许口头转述（严禁伪造非 told 途径）
      for (const act of actorResponses) {
        if (sceneMaterials.length >= 3) break;
        for (const sid of (act.sharedEntryIds ?? []).slice(0, 1)) {
          if (sceneMaterials.length >= 3) break;
          const entry = library.index.entriesById.get(sid);
          const previous = stateWithMoves.acquiredKnowledge?.player?.[sid];
          if (!entry || entry.excludeRoles?.includes('narrator') || (narratorKnownOrQueued.has(sid) && (!previous || isCurrentKnowledgeVerified(previous)))) continue;
          if (!eligibleForDisclosure(entry).ok) continue;
          if (!canViewerReadEntry(entry, stateWithMoves, { role: 'actor', actorId: act.actorId })) continue;
          if (!entry.shareable.allowed || !entry.discoverableBy.includes('told') || entry.discoverableBy.includes('locked')) continue;
          const acq = applyKnowledgeAcquire(library, stateWithMoves, {
            target: 'player',
            entryId: sid,
            via: 'told',
            fromId: act.actorId,
          }, eligibleForDisclosure);
          if (!acq.ok) continue;
          stateWithMoves = acq.state;
          const reliability = pendingVerified(acq.record) ? 'rumor' : acq.record.reliability;
          const origin = pendingKnowledgeOrigin(acq.record);
          if (!narratorKnownOrQueued.has(sid)) {
            narratorKnownOrQueued.add(sid);
            sceneMaterials.push({ id: entry.id, title: entry.title, family: entry.family, text: entry.text, source: 'actor_shared', sharedBy: act.actorName, reliability, ...origin });
          }
          revealedToNarrator.push({ id: sid, source: 'actor_shared', actorId: act.actorId, via: 'told', reliability, ...origin });
        }
      }

      // 通道 C：主持 → 主笔（host_cc）：仅抄送当前已生效且玩家本来就有权读取的公开/已解锁条目（含运行时有效动态条目）
      for (const sid of selectedSettingIds) {
        if (sceneMaterials.length >= 3) break;
        if (narratorKnownOrQueued.has(sid)) continue;
        const origEntry = library.index.entriesById.get(sid);
        if (origEntry) {
          if (!eligibleForDisclosure(origEntry).ok) continue;
          if (!canViewerReadEntry(origEntry, stateWithMoves, { role: 'narrator' }) || (lens && !lens.visible(origEntry))) continue;
          narratorKnownOrQueued.add(sid);
          const knowledge = stateWithMoves.acquiredKnowledge?.player?.[sid];
          sceneMaterials.push({ id: origEntry.id, title: origEntry.title, family: origEntry.family, text: origEntry.text, source: 'host_cc',
            ...(knowledge ? { via: knowledge.via, fromId: knowledge.fromId, reliability: knowledge.reliability, ...pendingKnowledgeOrigin(knowledge) } : {}) });
          revealedToNarrator.push({ id: sid, source: 'host_cc' });
          continue;
        }
        const dyn = stateWithMoves.dynamicEntries?.[sid];
        if (dyn && dyn.status === 'active') {
          const pseudo = { id: dyn.id, initialVisibility: dyn.visibility ?? { scope: 'world_only', actorIds: [] } };
          if (!canViewerReadEntry(pseudo, stateWithMoves, { role: 'narrator' }) || (lens && !lens.visible(pseudo))) continue;
          narratorKnownOrQueued.add(sid);
          sceneMaterials.push({ id: dyn.id, title: dyn.title, family: 'fact', text: dyn.text, source: 'host_cc_dynamic', reliability: dyn.reliability });
          revealedToNarrator.push({ id: sid, source: 'host_cc_dynamic' });
        }
      }

      injectedDynamicIds.narrator_materials = sceneMaterials.map(m => m.id);

      // 保留阶梯窗口与证据索引，只在发给主笔时略过无共同见闻的空对。
      const steppedNarrator = lens ? { ...steppedWindow, turns: lens.projected } : steppedWindow;
      const narratorPrefixMessages = [];
      for (const t of steppedNarrator.turns) {
        if (t.emptyProjection) continue;
        narratorPrefixMessages.push({ role: 'user', content: t.inputText });
        narratorPrefixMessages.push({ role: 'assistant', content: t.narrativeText });
      }
      const usableNote = note => !lens || lens.shared(note.turnNumber, note.summary);
      const playerNotes = steppedNarrator.omittedCount ? store.searchNotes({ branchId, viewer: { role: 'narrator' }, limit: 6 }).filter(usableNote) : [];
      const narratorRecalledNotes = recallTopicNotes({ role: 'narrator' }, {
        branchId,
        queryTexts: [inputText, ...searchQueries],
        limit: 3,
      }).filter(note => !lens || lens.shared(note.turn, note.summary)).map(({ turn, summary }) => ({ turn, summary }));
      const narratorDynamicEntries = searchDynamicEntriesForViewer(
        stateWithMoves,
        { role: 'narrator' },
        [inputText, ...searchQueries].join(' '),
        { limit: 3 },
      )
        .filter(d => !narratorKnownOrQueued.has(d.id) && (!lens || lens.visible({ id: d.id, initialVisibility: d.visibility })))
        .map(d => ({ id: d.id, title: d.title, tags: d.tags, text: d.text, reliability: d.reliability }));

      // 只交给主笔：公开表态（含可选 publicDetail 质感细节，去除空字段），严禁泄漏演员私下 innerThought 与私密底档！
      const publicActorStatements = actorResponses.map(publicStatement);

      const narratorEffectivePresent = nextPresent.map(id => {
        const ch = library.index.charactersById.get(id) ?? stateWithMoves.roamingActors?.[id];
        return { id, name: ch?.name ?? id };
      });
      const authority = sceneAuthority(narratorEffectivePresent, publicActorStatements, seenNames);
      const noLongerPresent = authority.remote;
      const narratorClocks = resolveVisibleClocks(library, stateWithMoves, { role: 'narrator' }).map(clock => {
        if (clock.current !== 0) return clock;
        const { softWarning, ...status } = clock;
        return status;
      });
      const narratorAutoSkills = mergeAutoSkills(stateWithMoves, 'narrator', inputText);
      const playerReflections = store.hasHiddenTurns(branchId) || lens && (actorResponses.length || restrictHistory) ? [] : stateWithMoves.reflections?.player ?? [];
      const repetitionHint = tuning.antiRepetition ? detectNarrativeRepetitionHint(steppedNarrator.turns) : '';
      const narratorLoc = library.index.locationsById.get(stateWithMoves.locationId);
      const narratorTraces = getActiveSceneTraces(stateWithMoves, stateWithMoves.locationId);
      const candidates = visibleClues(library, stateWithMoves.locationId, resolvedForNarrator.narrator.surfaceClues);
      const last = steppedWindow.turns.at(-1);
      const previousScope = last?.turnNumber === state.turn ? last.trace?.sceneScope
        : state.turn ? store.readTurnByNumber({ branchId, turnNumber: state.turn })?.trace?.sceneScope : null;
      const { clues: narratorSurfaceClues, surface } = surfaceDelivery(living ? previousScope : null,
        validNextLoc, switched, candidates);
      // 现场表象只在 surfaceClues 出现，不把当下观察再包装成一份既有记忆。
      const subconsciousItems = sceneMaterials.filter(m => !lens && !m.needsReverification)
        .map(m => ({ title: m.title, text: m.reliability === 'rumor' ? `听闻，尚未证实：${m.text}`
          : m.reliability === 'impression' ? `印象，尚未证实：${m.text}` : m.text }));
      const subconsciousMemory = subconsciousItems.length
        ? formatSubconsciousMemoryEnvelope(subconsciousItems, { maxBytes: 1800 })
        : '';
      const sceneFocus = tradeWithheld || lens ? '' : hostResult.narratorFocus;
      const presentAnchor = buildPresentMomentAnchor({
        scene: narratorLoc?.name ?? stateWithMoves.locationId,
        voice: sceneFocus || activePreset?.name || '',
      });

      const counterpartyAbsent = stillNegotiating.length > 0 && stillNegotiating.every(id => !nextPresent.includes(id));
      // 段 3：极简动态尾（所有确定性阶段/时间/事件/显性时钟已同步为候选态；worldUndercurrent 属世界幕后私有，绝不泄漏给主笔）
      const ledgerReceipt = hardLedgerReceipt(work, stateWithMoves.ledger, 'chronicler',
        [...settledUiFacts.flatMap(fact => fact.changes), ...ledgerChanges], ledgerRejected, pendingOffers);
      if (arbiterTransfers?.length) ledgerReceipt.arbiterTransfers = arbiterTransfers;
      const playerLedger = hardLedgerReceipt(work, stateWithMoves.ledger, 'narrator',
        [...narratorSettledUiFacts.flatMap(fact => fact.changes), ...ledgerChanges], ledgerRejected, pendingOffers);
      if (sceneHandoff && tradeWithheld) for (const receipt of [ledgerReceipt, playerLedger]) {
        if (receipt) receipt.unexecuted = true;
      }
      if (counterpartyAbsent) for (const receipt of [ledgerReceipt, playerLedger]) {
        if (receipt) receipt.counterpartyAbsent = true;
      }
      const effectRule = counterpartyAbsent ? '对方不在当前地点。出发前的答复只发生在原地，不能在此替本人完成动作。'
        : tradeWithheld ? '只写回执中已发生的硬变化。未执行部分不写成既成事实；保留独立答复、意愿、条件和场景变化。'
        : appliedAction || ledgerChanges.length ? '按实际回执写完本轮变化，无须重复确认。' : null;
      const { offered: activeCommitments, packet: commitmentPacket } = agreementsFor({ role: 'chronicler' },
        { branchId, inputText, minute: stateWithMoves.time, locationId: stateWithMoves.locationId, participants: actorResponses.map(a => a.actorId) });
      const narratorTerms = Object.fromEntries(Object.entries(commitmentPacket).map(([key, items]) =>
        [key, items.filter(row => !lens || lens.party(row.actorId)).map(({ resourceDelta, ...terms }) => terms)]));
      const passages = sourceRecall && !(lens && actorResponses.length) ? sourcePassages(store, { branchId, input: inputText, notes: narratorRecalledNotes, beforeTurn: state.turn + 1 })
        .filter(row => !lens || lens.shared(row.turnNumber)) : [];
      const nearbySigns = [...library.index.guardedEvents.values()].filter(def => {
        const clock = stateWithMoves.clocks[def.id];
        return clock?.cause && (!clock.warning || clock.warning.turn < clock.cause.turn)
          && !clock.completedOnce && def.warningAt.locations.includes(stateWithMoves.locationId);
      }).slice(0, 2);
      const visibleEvents = autoEvents.filter(id => {
        const entry = library.index.entriesById.get(id);
        return !entry || canViewerReadEntry(entry, stateWithMoves, { role: 'narrator' });
      });
      const transition = contactChange ? { from: state.locationId, to: validNextLoc,
        joined: nextPresent.filter(id => !presentIds.has(id)), departed: [...presentIds].filter(id => !nextPresent.includes(id)) } : null;
      // Index the actual performances, not a second set of dialogue or a speculative route.
      const beats = living && transition && [
        { phase: 'beforeMove', locationId: state.locationId,
          statementIndexes: actorResponses.flatMap((a, i) => a.scenePart !== 'afterMove' ? [i] : []) },
        { phase: actualLocChanged ? 'move' : 'contactChange',
          retained: nextPresent.filter(id => presentIds.has(id)) },
        { phase: 'afterMove', locationId: validNextLoc,
          statementIndexes: actorResponses.flatMap((a, i) => a.scenePart === 'afterMove' ? [i] : []) },
      ];
      // 接触之前的裁决不能成为到场人物的回答。未接触的对象也没有发言权。
      const visit = seeking && { sought: meeting.incoming, reached: nextPresent.filter(id => meeting.incoming.includes('present') || meeting.incoming.includes(id)),
        rule: '寻访对象只演本人表态；没找到他，仍可遇见别人。' };
      const effects = arbiterResult ? {
        outcome: arbiterResult.outcome,
        ruling: arbiterResult.sceneResult ?? arbiterResult.independentRuling ?? '', redLines: [],
        ...(actualLocChanged ? { arrivedAtLocationId: validNextLoc } : {}),
        ...(visibleEvents.length ? { triggeredEvents: visibleEvents } : {}),
      } : null;
      // Only the narrator receives this instruction. The source remains the already
      // authorized statement in its own scene, never another actor's private input.
      const speechPlan = privateSpeechPlan(publicActorStatements, {
        dramatic, retry: stages.retryPrivateSpeech,
      });
      const scenePacket = sceneDelivery && sceneDeliveryPacket(actorResponses, transition, arbiterResult?.acceptedUnder);
      const openChoices = scenePacket?.openChoices ?? (living
        ? choicesFor(actorResponses).filter(c => c.actorId !== arbiterResult?.acceptedUnder?.actorId) : []);
      const writeSheet = living ? narratorSheet : JSON.stringify;
      let narratorMessages = [
        ...narratorPrefixMessages,
        {
          role: 'user',
          content: writeSheet({
            ...dynamicTail,
            ...(control && { playerControl: control }),
            ...(openingName && { 主角称呼: openingName }),
            ...(state.turn === 0 ? { openingSummary: openingName
              ? library.world.opening.summary.replaceAll('{{user}}', () => openingName)
              : library.world.opening.summary } : {}),
            ...(presentAnchor ? { presentAnchor } : {}),
            ...(subconsciousMemory ? { subconsciousMemory } : {}),
            playerInput: inputText,
            locationId: stateWithMoves.locationId,
            time: stateWithMoves.time,
            phase: stateWithMoves.phase,
            present: narratorEffectivePresent,
            sceneAuthority: authority,
            ...(living && { narrationMode, sceneFacts: { from: state.locationId, to: validNextLoc, ...(stateWithMoves.localPoint && { localPoint: stateWithMoves.localPoint }), ...(transition && { transition, beats }) } }),
            ...(dramatic && { readerAsides: actorResponses.flatMap((a, index) => a.dramaticAside && !a.tradeSpeechWithheld
              ? [{ actorId: a.actorId, statementIndex: index, phase: a.scenePart ?? (transition ? 'beforeMove' : 'current'), text: a.dramaticAside }] : []) }),
            ...(visit && { visit }),
            ...(living && !sceneDelivery && { openChoices }),
            ...(noLongerPresent.length ? { noLongerPresent } : {}),
            ...(narratorTraces.length && { sceneTraces: narratorTraces.map(({ id, text, createdAtTurn }) => ({
              观察时间: observedNow.has(id) ? '本轮' : `此前第${createdAtTurn + 1}轮，未必仍然如此`, text,
            })) }),
            ...(narratorSurfaceClues.length ? { surfaceClues: narratorSurfaceClues } : {}),
            ...(sceneFocus ? { narratorFocus: sceneFocus } : {}),
            ...(fateTones.length ? { fateToneGuidance: fateTones } : {}),
            ...(dynamicPlayerRequired.length ? { dynamicPlayerKnown: dynamicPlayerRequired } : {}),
            acquiredKnowledgeIndex: resolvedForNarrator.narrator.acquiredKnowledgeIndex.filter(e => !narratorKnownOrQueued.has(e.id) && canShare(e.id)),
            ...(sceneMaterials.length ? { sceneMaterials } : {}),
            ...(narratorDynamicEntries.length ? { dynamicEntries: narratorDynamicEntries } : {}),
            ...(narratorClocks.length ? { clocks: narratorClocks } : {}),
            ledgerReceipt: narrativeReceipt(work, playerLedger, actorResponses),
            ...(!work?.scheduleGoals && nearbySigns.length ? { nearbySigns: nearbySigns.map(def => def.warningAt.excerpt) } : {}),
            ...narratorTerms,
            ...(passages.length ? { originalPassages: passages } : {}),
            ...(appliedAction && appliedAction.visibility !== 'world_only' ? { appliedAction: { title: appliedAction.title, receipt: appliedAction.receipt } } : {}),
            ...(actionCandidate && !actionCandidate.ok && actionCandidate.visibility !== 'world_only' ? { blockedAction: { title: actionCandidate.title, reason: actionCandidate.reason } } : {}),
            ...(narratorUiReport !== null ? { uiReport: narratorUiReport } : {}),
            ...(narratorSettledUiFacts.length ? { settledUiFacts: narratorSettledUiFacts } : {}),
            ...(narratorAutoSkills.length ? { activeSkills: narratorAutoSkills } : {}),
            ...((playerReflections.anchors?.length || playerReflections.recent?.length || playerReflections.length) ? { playerReflections } : {}),
            ...(narratorRecalledNotes.length ? { recalledNotes: narratorRecalledNotes } : {}),
            ...(repetitionHint ? { repetitionHint } : {}),
            ...(steppedNarrator.omittedCount > 0 ? { earlierTurnsArchivedCount: steppedNarrator.omittedCount, notes: playerNotes } : {}),
            ...(sceneDelivery ? { confirmedEffects: effects, ...scenePacket }
              : { arbiterRuling: effects, actorStatements: publicActorStatements, ...answerHandoff(publicActorStatements, speechPlan.privateSpeechQuotes) }),
            ...(connected && { replyRule: '前两份表演按顺序发生，第二人已听到第一人的当众原话。照本人实际反应接戏，不代答或补第三拍。' }),
            ...(!sceneDelivery && lens && actorResponses.length && { heardThisScene: actorResponses.map(a => ({
              actorId: a.actorId, scenePart: a.scenePart, heard: a.perceptions.map(p => p.excerpt),
            })) }),
            ...speechPlan,
            ...(effectRule ? { effectRule } : {}),
            ...(cooperation.size ? { cooperationRule: '保留本人答复原意与条件。若有 cooperationReply，它是对求助的独立答复，交易立场不代替它。当前动作、将来的承诺和客观成败分开写，别替任何人答应或反悔。' } : {}),
            sceneTime: { ...localClock(stateWithMoves.time), ...sceneElapsed(stateWithMoves.time), advanceMinutes },
            ...(work?.scheduleGoals && nearbySigns.length ? {
              nearbySigns: nearbySigns.map(def => def.warningAt.excerpt),
              signRule: '把 nearbySigns 中每条原句逐字、连续地嵌入眼前的场景。演员提到同一动作时，只写一次：用演员细节写过程，用原句写结果。不要解释原因或预告后果。',
            } : {}),
          }),
        },
      ];

      const selection = defaultWindow && (backend.resolveModelSelection
        ? await backend.resolveModelSelection('narrator') : backend.modelSelection ?? backend.model);
      if (lens?.trimmed && living) {
        narratorMessages = trimProjectedHistory(narratorMessages, narratorSystem,
          earlyHistoryInputLimit ?? narratorInputLimit(selection?.contextWindow), onEvent);
      } else if ((defaultWindow || narratorWindow) && !lens?.trimmed) {
        const scope = {branchId, turns:steppedWindow.turns, onEvent};
        let history = narratorWindow;
        if (defaultWindow) {
          const limit = narratorInputLimit(selection?.contextWindow);
          if (limit !== cachedLimit) {
            cachedHistory = livingNarratorWindow(store, selection?.contextWindow);
            cachedLimit = limit;
          }
          history = cachedHistory;
          history.prepare(scope);
          await history.flush(branchId);
        }
        narratorMessages = history.project({...scope, system:narratorSystem, messages:narratorMessages});
      }
      narratorMessages = stages.narrator(narratorSystem, narratorMessages, { freshQuotes: !!speechPlan.privateSpeechQuotes });
      let shown = 0, streamRepetitionCut;
      const fused = await fuseDraft(publicActorStatements, narratorMessages, async (messages, privateSpeechQuotes) => {
        let narrativeText = '';
        let streamFinishReason = null;
        streamRepetitionCut = false;
        function previewDraft(delta) {
          if (!onDelta || !delta) return;
          if (!privateSpeechQuotes) return onDelta({ text: delta });
          // 无引用稿和多人稿须等核验，避免把被替换的初稿拼进第二稿。
          if (shown || privateSpeechQuotes.length !== 1 || !narrativeText.includes(privateSpeechQuotes[0].ref)) return;
          const safe = beforeSpeechReference(narrativeText.slice(shown));
          if (safe) onDelta({ text: safe });
          shown += safe.length;
        }
        if (isolateNovelTrial) {
          // This is a source interview: another writer must not invent a witness or paraphrase a denial.
          narrativeText = publicActorStatements.filter(a => a.spoken?.trim())
            .map(a => `${a.actorName}说：“${a.spoken}”`).join('\n\n') || '没有人回答。';
          streamFinishReason = 'stop';
          if (!privateSpeechQuotes) onDelta?.({ text: narrativeText });
        } else if (typeof backend.stream === 'function') {
          for await (const chunk of streamRoleWithRecovery(backend, {
            role: 'narrator',
            system: narratorSystem,
            messages,
            ...(privateSpeechQuotes && { previewText: beforeSpeechReference }),
            signal,
          }, { onEvent })) {
            checkAbort(signal);
            if (chunk?.type === 'delta' && typeof chunk.text === 'string') {
              const prevLen = narrativeText.length;
              narrativeText += chunk.text;
              if (tuning.streamRepetitionCutoff && narrativeText.length >= 120) {
                const cutAt = findRepeatedStreamTailCut(narrativeText);
                if (cutAt !== -1) {
                  narrativeText = narrativeText.slice(0, cutAt).trimEnd();
                  streamRepetitionCut = true;
                  previewDraft(narrativeText.slice(prevLen));
                  break;
                }
              }
              previewDraft(chunk.text);
            } else if (chunk?.type === 'finish') {
              streamFinishReason = chunk.finishReason ?? null;
            } else if (chunk?.type === 'error') {
              throw Object.assign(new Error(`主笔流式返回错误：${chunk.message ?? 'unknown'}`), { code: 'NARRATOR_STREAM_ERROR' });
            }
          }
        } else {
          const res = await callRoleWithRecovery(backend, {
            role: 'narrator',
            system: narratorSystem,
            messages,
            signal,
          }, { onEvent });
          checkAbort(signal);
          narrativeText = res?.text ?? '';
          streamFinishReason = res?.finishReason ?? null;
          if (tuning.streamRepetitionCutoff && narrativeText.length >= 120) {
            const cutAt = findRepeatedStreamTailCut(narrativeText);
            if (cutAt !== -1) {
              narrativeText = narrativeText.slice(0, cutAt).trimEnd();
              streamRepetitionCut = true;
            }
          }
          previewDraft(narrativeText);
        }
        checkAbort(signal);

        if (streamFinishReason === 'content_filter' || streamFinishReason === 'error') {
          throw Object.assign(new Error(`主笔异常终止（finishReason=${streamFinishReason}），已拒签本轮状态提交`), {
            code: 'NARRATOR_ABNORMAL_FINISH',
            finishReason: streamFinishReason,
          });
        }
        const trimmedNarrative = typeof narrativeText === 'string' ? narrativeText.trim() : '';
        if (!trimmedNarrative) {
          throw Object.assign(new Error('主笔返回空正文，已拒签本轮状态提交'), {
            code: 'NARRATOR_EMPTY_OUTPUT',
          });
        }
        if (
          streamFinishReason === 'length'
          && !streamRepetitionCut
          && (trimmedNarrative.length < 200 || !/[。！？…」”》.!?'"）)\n]$/.test(trimmedNarrative))
        ) {
          throw Object.assign(new Error(`主笔因长度上限在半句处截断（len=${trimmedNarrative.length}，finishReason=length），已拒签本轮状态提交`), {
            code: 'NARRATOR_TRUNCATED_LENGTH',
            finishReason: streamFinishReason,
            truncatedLength: trimmedNarrative.length,
          });
        }

        return narrativeText;
      }, stages.retryPrivateSpeech, dramatic);
      const narratorInput = fused.messages.at(-1).content;
      const narrativeText = fused.text, trimmedNarrative = narrativeText.trim();
      if (speechPlan.privateSpeechQuotes && narrativeText.length > shown) onDelta?.({ text: narrativeText.slice(shown) });
      if (streamRepetitionCut && typeof backend.stream === 'function') {
        onEvent?.({ type: 'narrative.replaced', reason: 'stream_repetition_cutoff', text: narrativeText });
      }
      checkAbort(signal);
      const deliveredSigns = nearbySigns.filter(def => trimmedNarrative.includes(def.warningAt.excerpt));
      for (const def of deliveredSigns) stateWithMoves.clocks[def.id].warning = {
        turn: state.turn + 1, minute: stateWithMoves.time, locationId: stateWithMoves.locationId,
      };
      const trace = {
        ...(submitRequestId ? { submitRequestId, stageOrigins: stages.origins() } : {}),
        ...(living && { sceneScope: { locationId: validNextLoc, localPoint: stateWithMoves.localPoint ?? '', surface } }),
        ...(stagePreview && { livingStage: { connected } }),
        ...(fused.coverage.length && { speechDelivery: { retried: fused.retry, coverage: fused.coverage } }),
        playerNoteSource: 'deliveredNarrative',
        ...(requireFullChronicler ? { requiresChronicler: true } : {}),
        difficultyMode: mode,
        ...(nearbySigns.length ? { offeredSigns: nearbySigns.map(def => def.id) } : {}),
        ...(deliveredSigns.length ? { deliveredSigns: deliveredSigns.map(def => def.id) } : {}),
        ...(trainerDirectives.length || state.trainerAssisted ? { trainerAssisted: true } : {}),
        tier,
        resolved: { ...resolvedForNarrator.compactTrace, loadedActorIds: [...new Set(actorResponses.map(a => a.actorId))] },
        hostResult,
        advanceMinutes,
        ...(Object.keys(routingIssues).length ? { routingIssues } : {}),
        alignedActorIds,
        autoEvents,
        injectedDynamicIds,
        ...(activePreset ? { presetId: activePreset.id } : {}),
        ...(explorationCandidateIds.length ? { explorationCandidateIds } : {}),
        ...(revealedToNarrator.length ? { revealedToNarrator } : {}),
        ...(narratorRecalledNotes.length ? { recalledNotesCount: narratorRecalledNotes.length } : {}),
        ...(repetitionHint ? { repetitionDamperTriggered: true } : {}),
        ...(streamRepetitionCut ? { streamRepetitionCut: true } : {}),
        ...(foregroundClockChanges.length ? { clockChanges: foregroundClockChanges } : {}),
        ...(scheduleGoals.length ? { scheduleGoals } : {}),
        ...(appliedAction ? { appliedAction } : {}),
        ...(ledgerReceipt ? { ledgerReceipt } : {}),
        ...(activeCommitments.length ? { activeCommitments } : {}),
        ...(commitmentPacket.commitmentSources ? { commitmentPacket } : {}),
        ...(passages.length ? { sourceTurns: passages.map(p => p.turnNumber) } : {}),
        ...(ledgerChanges.length ? { ledgerChanges } : {}),
        ...(ledgerRejected.length ? { ledgerRejected } : {}),
        ...(handoffFixes.length ? { handoffFixes } : {}),
      };

      if (isolateNovelTrial) trace.delivery = 'actor-transcript';
      else {
        trace.narratorSystem = narratorSystem;
        trace.narratorInput = narratorInput;
      }
      const referencedEntryIds = [...new Set([
        ...(arbiterResult?.referencedEntryIds ?? []), ...resolved.arbiter.requiredIds,
        ...injectedDynamicIds.arbiter, ...injectedDynamicIds.narrator, ...injectedDynamicIds.narrator_materials,
        ...narratorDynamicEntries.map(d => d.id),
        ...actorResponses.flatMap(a => [...(a.sharedEntryIds ?? []), ...(a.referencedEntryIds ?? [])]),
        ...(arbiterResult?.toolTrace ?? []).flatMap(t => t.entryIds ?? []),
      ])];
      trace.referencedEntryIds = referencedEntryIds;
      const consumedEntryIds = [...consumedSettings];
      if (consumedEntryIds.length) stateWithMoves = applyWorldEventCommit(library, stateWithMoves,
        { consumedEntryIds, bumpTurn: false }).state;
      stateWithMoves = applyRuntimeMaintenance(library, stateWithMoves, { interactionActorIds: actorResponses.map(a => a.actorId), referencedEntryIds }).state;

      // 只回流本人已生效的位移、接触与公开现场痕迹，不转发自由判词、私账或正文。
      const persistedActorResponses = actorResponses.map(({ _exchange, ...rest }, index) => {
        if (connected && index === 1) rest.repliedAfter = actorResponses[0].actorId;
        const id = rest.actorId;
        const trace = rest.scenePart !== 'beforeMove' && nextPresent.includes(id) && narratorTraces.find(item =>
          item.text && trimmedNarrative.includes(item.text)
          && observedNow.has(item.id));
        const result = {
          ...(sceneHandoff && (pendingOffers.some(row => row.actorId === id) || (tradeWithheld && tradeActors.has(id))) && { unexecuted: true }),
          ...(normalizedMovedActors[id] ? { myLocationId: normalizedMovedActors[id] } : {}),
          ...(presentIds.has(id) !== nextPresent.includes(id) ? { inContact: nextPresent.includes(id) } : {}),
          ...(trace ? { witnessed: Array.from(trace.text).slice(0, 100).join('') } : {}),
        };
        return Object.keys(result).length ? { ...rest, confirmedResult: result } : rest;
      });
      persistedActorResponses.push(...passive);
      if (trainerDirectives.length || state.trainerAssisted) stateWithMoves.trainerAssisted = true;

      const shouldRunOffscreen = hostResult.triggerOffscreen || locationChanged || advanceMinutes >= 30 || autoEvents.length > 0;
      if (shouldRunOffscreen && offscreenLimit > scheduleGoals.length) trace.offscreenSlots = offscreenLimit - scheduleGoals.length;
      trace.recordingMode = recordingFor(trace, arbiterResult, persistedActorResponses);
      // 前景正文与预计算候选态原子提交，立刻交给玩家阅读！
      const committed = store.commitForegroundTurn({
        branchId,
        expectedRevision,
        expectedFgRevision: branch.fgRevision,
        expectedUiRevision,
        uiStateModified,
        pendingReportCleared,
        consumedReceiptIds,
        turnId,
        inputText,
        narrativeText,
        tier,
        arbiter: arbiterResult,
        actorResponses: persistedActorResponses,
        nextState: stateWithMoves,
        baseState: state,
        trace,
      });

      stages = null;
      // 第二并行波：场记后台异步落账（不阻塞前景返回！）
      const justTrimmed = committed.turnNumber > effectiveWindow && ((committed.turnNumber - effectiveWindow) % effectiveStepTrim === 1);
      const chroniclerPromise = trackBackground(branchId, new Promise(resolve => {
        setImmediate(() => {
          resolve(runChroniclerBackground({
            branchId,
            expectedRevision: committed.revision,
            turnNumber: committed.turnNumber,
            turnId,
            inputText,
            narrativeText,
            referencedEntryIds,
            revealedToNarrator,
            steppedWindow,
            arbiterResult,
            advanceMinutes,
            ledgerReceipt,
            foregroundClockChanges,
            activeCommitments,
            commitmentPacket,
            actorResponses: persistedActorResponses,
            mode: trace.recordingMode,
            // 到期目标先占名额，暂缓、拒绝或答复无效也已发生过本人调用。
            scheduleGoals,
            offscreenSlots: trace.offscreenSlots,
            justTrimmed,
            committedState: committed.state,
            onEvent,
            dynamicTail,
          }));
        });
      }));

      const latestBranch = store.readBranch(branchId);
      const uiFrame = work
        ? projectWorkUiFrame(work, committed.state, {
            branchId,
            turnNumber: committed.turnNumber,
            revision: committed.revision,
            uiRevision: latestBranch.uiRevision,
            customActionHandlers,
          })
        : null;

      return {
        turnId,
        turnNumber: committed.turnNumber,
        branchId,
        revision: committed.revision,
        tier,
        difficultyMode: mode,
        ...(committed.state.trainerAssisted ? { trainerAssisted: true } : {}),
        text: narrativeText,
        arbiter: arbiterResult,
        actorResponses: publicActorStatements,
        ...(trace.speechDelivery && { speechDelivery: trace.speechDelivery }),
        ...(living && activePreset?.tuning?.actionSuggestions && !openChoices.length && {
          playerView: {
            // 戏剧视角的旁白可能含仅供读者知道的内心，改用当场可听见的公开发言。
            recentPublicNarrative: dramatic ? '' : narrativeText,
            visibleScene: publicActorStatements.filter(a => !a.privateSpeech).map(a => a.spoken).filter(Boolean),
            playerPersona: control?.identity ?? openingName ?? '',
          },
        }),
        ...(uiFrame ? { uiFrame } : {}),
        trace,
        chronicler: chroniclerPromise,
      };
    }
  }

  async function waitForChronicler(branchId) {
    const active = pendingChroniclers.get(branchId);
    if (active?.size) await Promise.allSettled([...active]);
  }

  async function flush(branchId = null) {
    const sets = branchId ? [pendingChroniclers.get(branchId) ?? []] : [...pendingChroniclers.values()];
    await Promise.allSettled(sets.flatMap(set => [...set]));
    // 主场记在提交后才可能产生反思，不能与上一步同时拍快照。
    await Promise.allSettled(branchId ? [pendingReflections.get(branchId)?.done] : [...pendingReflections.values()].map(batch => batch.done));
    await narratorWindow?.flush(branchId);
  }

  /** 独立补算已落盘场记；晚轮仅补笔记和幂等知情权，绝不倒拨当前世界。 */
  async function retryChronicler({ branchId = store.getActiveBranchId(), turnNumber, onEvent } = {}) {
    const turn = store.readTurnByNumber({ branchId, turnNumber });
    if (!turn) throw Object.assign(new Error(`不存在轮次：${turnNumber}`), { code: 'TURN_NOT_FOUND' });
    if (turn.hiddenFromContext) throw Object.assign(new Error('请先恢复该楼，再补算场记'), { code: 'LW_TURN_HIDDEN' });
    const branch = store.readBranch(branchId);
    const historical = turnNumber < branch.state.turn || (requireFullChronicler
      ? store.readChroniclerState({ branchId, turnNumber }).status !== 'failed'
      : store.hasChroniclerSettlement({ branchId, turnNumber }));
    const committedState = store.readTurnState({ branchId, turnNumber });
    if (!committedState) throw Object.assign(new Error(`第 ${turnNumber} 轮缺少切点快照`), { code: 'SNAPSHOT_MISSING' });
    const steppedWindow = { turns: store.readRecentTurns({ branchId, beforeTurn: turnNumber, limit: 2, contextOnly: true }) };
    return trackBackground(branchId, runChroniclerBackground({ branchId, turnNumber, turnId: turn.turnId,
      expectedRevision: branch.revision, inputText: turn.inputText, narrativeText: turn.narrativeText,
      arbiterResult: turn.arbiter, advanceMinutes: turn.trace?.advanceMinutes,
      actorResponses: store.trustedStatements(turn), committedState, historical,
      mode: recordingFor(turn.trace, turn.arbiter, turn.actorResponses),
      scheduleGoals: turn.trace?.scheduleGoals,
      offscreenSlots: turn.trace?.offscreenSlots,
      foregroundClockChanges: turn.trace?.clockChanges,
      activeCommitments: turn.trace?.activeCommitments,
      commitmentPacket: turn.trace?.commitmentPacket,
      ledgerReceipt: turn.trace?.ledgerReceipt ?? hardLedgerReceipt(work, store.readTurnState({ branchId, turnNumber })?.ledger,
        'chronicler', turn.trace?.ledgerChanges, turn.trace?.ledgerRejected),
      referencedEntryIds: turn.trace?.referencedEntryIds ?? [],
      revealedToNarrator: turn.trace?.revealedToNarrator ?? [], priorHearsay: turn.trace?.heardThisTurn ?? [], steppedWindow, onEvent,
      dynamicTail: buildDifficultyDynamicTail(turn.trace?.difficultyMode ?? getDifficultyMode({ branchId }), { preset: activePreset }) }));
  }

  /** 一次主笔调用只改正文：先作废旧场记，复用原裁决、演员立场及相同的主笔静态前缀。 */
  async function rewriteLastNarrative({ branchId = store.getActiveBranchId(), turnNumber, userGuidance = '', onEvent } = {}) {
    if (busyBranches.has(branchId)) throw Object.assign(new Error('当前分支正在生成'), { code: 'TURN_BUSY' });
    if (typeof userGuidance !== 'string') throw Object.assign(new Error('userGuidance 必须是字符串'), { code: 'INVALID_INPUT' });
    busyBranches.add(branchId);
    try {
      const { revision, turn } = store.beginNarrativeRewrite({ branchId, turnNumber });
      const original = turn.trace?.narratorInput ? JSON.parse(turn.trace.narratorInput) : {
        playerInput: turn.inputText,
        arbiterRuling: turn.arbiter ? { outcome: turn.arbiter.outcome } : null,
      };
      // 旧存档的主笔快照可能包含后台判词和暗线标识，不能原样重发。
      for (const effects of [original.arbiterRuling, original.confirmedEffects]) {
        if (!effects) continue;
        effects.ruling = turn.arbiter?.sceneResult ?? turn.arbiter?.independentRuling ?? '';
        effects.redLines = [];
      }
      if (original.surfaceClues) original.surfaceClues = visibleClues(library, original.locationId, original.surfaceClues).map(({ clue }) => ({ clue }));
      const statements = store.trustedStatements(turn).filter(row => !row.perceptionOnly);
      const publicActors = statements.map(publicStatement);
      if (original.sceneAuthority) {
        const known = new Map((original.sceneAuthority.remote ?? []).map(p => [p.id, p.name]));
        original.sceneAuthority = { ...original.sceneAuthority, ...sceneAuthority(original.present ?? [], publicActors, known) };
      }
      delete original.contactCorrection;
      delete original.privateSpeechQuotes;
      delete original.privateSpeechDelivery;
      const speechPlan = privateSpeechPlan(publicActors, {
        dramatic: original.narrationMode === 'dramatic',
      });
      Object.assign(original, speechPlan);
      if (original.sceneParts) {
        const move = original.sceneParts.find(part => part.phase === 'move');
        Object.assign(original, sceneDeliveryPacket(statements, move, turn.arbiter?.acceptedUnder));
      } else {
        original.actorStatements = publicActors;
        delete original.replyFacts;
        const handoff = answerHandoff(publicActors, speechPlan.privateSpeechQuotes);
        if (handoff.replyRule && original.replyRule) handoff.replyRule = original.replyRule;
        delete original.replyRule;
        Object.assign(original, handoff);
      }
      if (original.ledgerReceipt) original.ledgerReceipt = narrativeReceipt(work, original.ledgerReceipt, statements);
      // A cached request can predate a correction, a replacement or the visible-source policy.
      delete original.playerReflections;
      delete original.recalledNotes;
      delete original.notes;
      if (original.originalPassages) {
        const notes = original.originalPassages.map(row => ({ turn: row.turnNumber }));
        delete original.originalPassages;
        const current = sourceRecall ? sourcePassages(store, { branchId, input: turn.inputText, notes, beforeTurn: turnNumber }) : [];
        const lens = sceneHandoff || original.visit ? sceneHistory(store, branchId, [], statements, undefined, !!original.visit) : null;
        const visible = current.filter(row => !lens || lens.shared(row.turnNumber));
        if (visible.length) original.originalPassages = visible;
      }
      if (turn.trace?.narrativeCauses?.length) original.keepVerbatim = turn.trace.narrativeCauses;
      const system = turn.trace?.narratorSystem ?? buildStaticSystemPrompt(library, 'narrator', null, { preset: activePreset, living, sceneHandoff, sceneDelivery, dramatic, inWorld });
      const writeSheet = living ? narratorSheet : JSON.stringify;
      const messages = [{ role: 'user', content: writeSheet({
        ...original, userGuidance, rewriteInstruction: '仅依 userGuidance 重写本轮正文，不得推翻原判官裁决、红线或演员立场，不新增世界结算。'
          + (original.keepVerbatim ? 'keepVerbatim 是已成立事实的唯一原句，请逐字保留在正文中。' : ''),
      }) }];
      const { text, coverage, retry } = await fuseDraft(publicActors, messages, async current => {
        const response = await callRoleWithRecovery(backend, { role: 'narrator', system, messages: current }, { onEvent });
        const raw = String(response?.text ?? '').trim();
        if (!raw) throw Object.assign(new Error('主笔返回空重写正文'), { code: 'NARRATOR_EMPTY_OUTPUT' });
        if (['content_filter', 'error', 'length'].includes(response?.finishReason)) throw Object.assign(new Error(`主笔重写异常终止（finishReason=${response.finishReason}）`), { code: 'NARRATOR_ABNORMAL_FINISH' });
        return raw;
      }, false, original.narrationMode === 'dramatic');
      store.rewriteNarrative({ branchId, turnNumber, narrativeText: text, expectedRevision: revision });
      const chronicler = new Promise(resolve => setImmediate(() => resolve(retryChronicler({ branchId, turnNumber, onEvent }))));
      trackBackground(branchId, chronicler);
      return { branchId, turnNumber, revision, text, arbiter: turn.arbiter,
        actorResponses: publicActors, speechDelivery: { retried: retry, coverage }, chronicler };
    } finally {
      busyBranches.delete(branchId);
    }
  }

  return {
    play,
    getActorModelOverrides: (branchId = store.getActiveBranchId()) => actorRouter.read(branchId),
    setActorModelOverrides: options => changeContext(options, async ({ branchId }) => {
      busyBranches.add(branchId);
      try { return await actorRouter.set(options); }
      finally { busyBranches.delete(branchId); }
    }),
    setTurnHiddenFromContext: options => changeContext(options, store.setTurnHiddenFromContext),
    retryChronicler,
    rewriteLastNarrative,
    setDifficultyMode,
    getDifficultyMode,
    waitForChronicler,
    chroniclerPending: branchId => Boolean(pendingChroniclers.get(branchId)?.size),
    flush,
    readUiFrame: (branchId, turnNumber = null) => store.readUiFrame({ branchId, turnNumber, customActionHandlers }),
    saveUiState: (opts = {}) => store.saveUiState({ ...opts, customActionHandlers }),
    executeImmediateAction: (opts = {}) => store.executeImmediateAction({ ...opts, customActionHandlers }),
  };
}

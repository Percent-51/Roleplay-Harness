import * as nativeFs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { applyHelperSave } from './helper-save.mjs';
import { fileGeneration } from './file-generation.mjs';
import { sessionFile, isSqliteSession, readSqliteSession, writeSqliteSession } from './session-files.mjs';
import { applyStateDelta, bindOpeningIdentity, initialState, normalizePack, packForSession, validateState } from './pack.mjs';
import { clone, failure, fenceOf, freeze, identifier, jsonData, object, requireText, sameFence } from './protocol.mjs';
import { resolveCatalogOptions, stateConditionMatches, usesSceneSuggestions } from './action-catalog.mjs';
import { createPortableGameSession, PORTABLE_GAME_SESSION_FORMAT } from '../compatibility/portable-game-identity.mjs';
import { publicationNotices } from '../publication-guard/index.mjs';
import { validateWorldbookExecution } from '../compatibility/st-compat/worldbook/seeded-selection.mjs';
import { measureTargetLength } from './target-length.mjs';
import { settingEnabled, rebuildAgentProvisional } from '../publication-guard/setting.mjs';
import { nonNarrativeRanges } from './memory-source-labels.mjs';
import { authorSettlementProposal, authorNetDelta } from './author-settlement.mjs';
import { archiveObjectReceipts, savedObjectTemplate, takeObjectReceipt, validateObjectReceipt } from './author-object-rule.mjs';
import { authorJsonStateProposal } from './author-json-state.mjs';
import { stateKeyDrift } from './author-json-state-drift.mjs';
import { dshStorageEnabled, registerOriginalBackend, createOriginalJsonBackend } from '../dsh-storage/original-format.mjs';
import { directionLookup, retainedDirectionLookup, paragraphRevision, normalizeTurnDirection, validateSavedDirectionSources,
  normalizeLightDirection, validateSavedLightDirection } from './turn-direction.mjs';
import { loreVersionIndex, writerLore } from './writer-isolation.mjs';
import { normalizeEnginePreset } from './engine-preset.mjs';
import { displayHostMacros, expandHostMacros } from '../compatibility/st-compat/display-host-macros.mjs';
import { validateSettlementFailure, assertDeclaredSettlementFields } from './settlement-failure.mjs';
import { assertDeliveredNarrative } from './settlement-preparation.mjs';
import { validateStaticLoreInjection } from './setting-injection.mjs';
import { validateDynamicLoreInjection } from './dynamic-lore-injection.mjs';
import { inheritToolResultIndex, registerToolResultIndex, settingResultIds } from './tool-result-pruner.mjs';
import { validateHistoryCheckpoints, invalidateHistoryCheckpoints } from './history-compaction.mjs';
import { indexHistory, historyScope } from './history-proof.mjs';
import { savedMessages } from './message-history.mjs';

export const SAVE_FORMAT = 'agent-tavern-save/v1';
const checkpoint = session => ({ state: clone(session.state), progress: clone(session.progress) });
const openingCheckpoint = (pack, session) => ({
  state: session.helperOpeningState ?? initialState(pack, session),
  progress: { chapter: 0, beat: 0, completed: false },
});
function retainBranchMessageData(branch) {
  const data = branch.helperData?.messages;
  if (!data) return;
  const retained = savedMessages(branch, { textOnly: true }).filter(row => Object.hasOwn(data, row.messageId));
  branch.helperData = { ...branch.helperData,
    messages: Object.fromEntries(retained.map(row => [row.messageId, data[row.messageId]])) };
}

function rewindForRetry(session, index) {
  Object.assign(session, clone(session.turns[index].before));
  session.turns = session.turns.slice(0, index);
  if (session.commandMessages) session.commandMessages = session.commandMessages.filter(row => row.afterTurns <= index);
  delete session.pendingInput;
  retainBranchMessageData(session);
  invalidateHistoryCheckpoints(session, index);
}

// A fork copies the story, not this session's submission proofs. The message
// fork can share frozen turns with its parent, so detach only affected rows.
function branchTurns(turns, count) {
  const kept = turns.slice(0, count);
  for (const [index, turn] of kept.entries()) {
    if (!turn.retiredSubmissions && !turn.actionSubmission) continue;
    const { retiredSubmissions, actionSubmission, ...story } = turn;
    kept[index] = story;
  }
  return kept;
}

function branchReceipt(session, requestId) {
  if (!session.parent || !requestId) return;
  const receipt = session.hostRequests?.[requestId];
  const binding = receipt?.binding;
  if (binding?.workId === session.packId && binding.sessionId === session.sessionId &&
      (binding.branchId === undefined || binding.branchId === session.branchId)) return receipt;
}

// Both a confirmation and a panel command can complete without producing a
// reply. Only the append transaction knows that this branch wrote the turn.
function actionSubmission(session, turn) {
  const requestId = turn.submitRequestId;
  const record = branchReceipt(session, requestId);
  if (record?.binding.method !== 'action') return;
  const { actionId } = record.binding;
  if (actionId === 'message:confirm') {
    if (turn.revisions?.findLast(row => row.operation === 'regenerate')?.requestId !== requestId) return;
  } else if (actionId !== 'original-ui:command' || !turn.triggerOnly || record.binding.payload?.panelSource !== undefined) return;
  // A non-waiting panel trigger can finish the command before the reply lands.
  if (record.state !== 'accepted' && record.turnId !== turn.id &&
      !(actionId === 'original-ui:command' && record.outcome === 'completed' && record.turnId === undefined)) return;
  return { actionId, requestId, turnId: turn.id, branchId: session.branchId };
}

export function hasBranchActionSubmission(session, turn) {
  // Portable export also validates the scrubbed, null-prototype JSON copy.
  return object(turn.actionSubmission) && isDeepStrictEqual(clone(turn.actionSubmission), actionSubmission(session, turn));
}

// Only the actual suffix replacement can tell a retired local reply from a
// surviving ancestor with the same request ID. Never infer this at export.
function bindRetiredSubmissions(previous, next, index) {
  const replacement = next.turns[index];
  if (replacement.actionSubmission?.actionId !== 'message:confirm') return;

  const prefix = new Map();
  for (let i = 0; i < index; i++) {
    const turn = previous.turns[i];
    if (turn.submitRequestId) prefix.set(turn.submitRequestId, turn.id);
  }
  const remember = (requestId, turnId) => {
    const inheritedTurnId = prefix.get(requestId);
    if (!inheritedTurnId) return;
    if (branchReceipt(previous, requestId)?.turnId !== turnId) return;
    (replacement.retiredSubmissions ??= []).push({ requestId, turnId, inheritedTurnId, replacementTurnId: replacement.id });
  };
  // A second replacement may cut through the nearest same-ID ancestor.
  // Check the old proof against its own prefix before binding the surviving one.
  const removedPrefix = new Map();
  for (let i = index; i < previous.turns.length; i++) {
    const removed = previous.turns[i];
    remember(removed.submitRequestId, removed.id);
    if (removed.retiredSubmissions && removed.actionSubmission?.actionId === 'message:confirm' &&
        hasBranchActionSubmission(previous, removed)) {
      for (const proof of removed.retiredSubmissions) {
        const inherited = removedPrefix.get(proof.requestId) ?? prefix.get(proof.requestId);
        if (proof.replacementTurnId === removed.id && inherited === proof.inheritedTurnId)
          remember(proof.requestId, proof.turnId);
      }
    }
    if (removed.submitRequestId) removedPrefix.set(removed.submitRequestId, removed.id);
  }
}

function clearTurnDirection(turn) {
  delete turn.turnDirection; delete turn.turnDirectionSources;
  delete turn.directionObsolete;
  delete turn.turnDirectionMode; delete turn.predictedLoreIds; delete turn.directorTrace;
}
function validateRevisions(revisions) {
  if (!Array.isArray(revisions) || revisions.some(row => !object(row) ||
    Object.keys(row).some(key => !['requestId', 'operation', 'field', 'text'].includes(key)) ||
    typeof row.requestId !== 'string' || !row.requestId.trim() || !['edit', 'regenerate'].includes(row.operation) ||
    !['input', 'text'].includes(row.field) || typeof row.text !== 'string' || !row.text.trim() ||
    row.operation === 'regenerate' && row.field !== 'text')) throw failure('SAVE_INVALID', '消息旧版本结构无效');
}
function validateMemorySources(turn) {
  const rows = turn.memorySourceRevisions;
  if (rows === undefined) return;
  const validField = (field, value) => {
    if (!['input', 'text'].includes(field)) return false;
    if (typeof value === 'string') return true;
    const prior = Number.isSafeInteger(value) && value >= 0 && turn.revisions?.[value];
    return prior?.operation === 'edit' && prior.field === field;
  };
  if (!Array.isArray(rows) || rows.some((source, i) => !object(source) || !Number.isSafeInteger(source.revision) ||
    source.revision <= (rows[i - 1]?.revision ?? 0) || source.revision >= turn.revision ||
    !Object.hasOwn(source, 'input') && !Object.hasOwn(source, 'text') ||
    Object.keys(source).some(name => name !== 'revision' && !validField(name, source[name]))))
    throw failure('SAVE_INVALID', '记忆原消息修订链无效');
}
export function currentNode(pack, session) {
  const chapter = pack.chapters[session.progress.chapter], beat = chapter?.beats[session.progress.beat];
  if (!beat) throw failure('SAVE_INVALID', '当前剧本节点无效');
  return { chapter, beat };
}
function validateCheckpoint(pack, value) {
  if (!object(value)) throw failure('SAVE_INVALID', '缺少楼层状态快照');
  validateState(pack.stateSchema, value.state);
  if (!object(value.progress) || !Number.isSafeInteger(value.progress.chapter) || value.progress.chapter < 0 ||
    !Number.isSafeInteger(value.progress.beat) || value.progress.beat < 0 || typeof value.progress.completed !== 'boolean') throw failure('SAVE_INVALID', '剧本进度无效');
  currentNode(pack, value);
}

/** Capture only references made while this exact book was active, never infer an older book from today's slots. */
function retainLoreReferences(pack, turns, book) {
  const index = loreVersionIndex(pack), readable = new Set(writerLore(pack).map(row => row.id));
  const refs = new Map();
  const record = id => {
    if (!readable.has(id)) return;
    if (!refs.has(id)) refs.set(id, { id, ...index.identity(id) });
    return refs.get(id);
  };
  for (const turn of turns) {
    if (turn.cardVersion !== pack.version) continue;
    for (const ref of turn.turnDirectionSources ?? []) if (ref.entryId !== undefined) {
      const entry = record(ref.entryId), revision = paragraphRevision(ref);
      entry.paragraphs ??= [];
      if (!entry.paragraphs.includes(revision)) entry.paragraphs.push(revision);
    }
    for (const id of turn.predictedLoreIds ?? []) record(id);
    for (const result of turn.toolResults ?? []) for (const id of settingResultIds(result)) record(id);
    for (const name of ['cooldowns', 'stickies']) for (const effect of turn.worldbookExecution?.[name] ?? []) record(effect.entryId);
  }
  book.references = [...refs.values()];
}

const bookIds = new WeakMap();
function executionEntryIds(pack) {
  const entries = pack.stCompatibility?.worldbook.entries;
  if (!entries) return new Set();
  if (!bookIds.has(entries)) bookIds.set(entries, new Set(entries.map(row => row.id)));
  return bookIds.get(entries);
}

// Only the three private tail operations can supply a previously validated prefix.
// A replacement keeps the original source identity and immutable tool receipts.
function validateSave(pack, session, sources = { positions: new Map(), changes: new Map() }, tail) {
  const start = tail ? session.turns.length - 1 : 0;
  const replacing = tail && !tail.append;
  if (!tail) jsonData(session);
  else jsonData({ state: session.state, progress: session.progress, turn: session.turns[start] });
  if (session.openingMode !== undefined && !['single', 'group'].includes(session.openingMode))
    throw failure('SAVE_INVALID', '存档开场模式无效');
  const openings = session.openingMode === 'group' ? pack.groupOpenings : pack.openings;
  if (session.openingMode === 'group' && !openings?.length) throw failure('SAVE_INVALID', '作品没有群聊开场');
  if (session.openingIndex !== undefined && (!Number.isSafeInteger(session.openingIndex) || session.openingIndex < 0 || session.openingIndex >= openings.length))
    throw failure('SAVE_INVALID', '存档开场白索引无效');
  pack = packForSession(pack, session);
  if (session.format !== SAVE_FORMAT || session.packId !== pack.id || session.packVersion !== pack.version) throw failure('SAVE_INVALID', '存档格式或作品版本不匹配');
  identifier(session.workspaceId, '工作空间ID'); identifier(session.sessionId, '会话ID'); identifier(session.branchId, '分支ID');
  requireText(session.opening, '存档开场');
  if (session.userName !== undefined) requireText(session.userName, '玩家显示名');
  if (session.userPersonaDesc !== undefined && typeof session.userPersonaDesc !== 'string') throw failure('SAVE_INVALID', '玩家人设描述须为文本');
  if (session.enginePreset !== undefined) normalizeEnginePreset(session.enginePreset);
  if (!Number.isSafeInteger(session.revision) || session.revision < 0 || !Array.isArray(session.turns)) throw failure('SAVE_INVALID', '存档修订或楼层无效');
  if (!tail || session.historyCheckpoints !== tail.prior.historyCheckpoints) validateHistoryCheckpoints(session);
  const books = tail?.index.books ?? new Map(), directionLookups = new Map();
  if (!tail && session.cardSync !== undefined) {
    const metadata = session.cardSync;
    if (!object(metadata) || !Array.isArray(metadata.events) || !Array.isArray(metadata.worldbooks) ||
      metadata.worldbooks.some(row => !object(row) || typeof row.version !== 'string' || !Array.isArray(row.entryIds)) ||
      metadata.events.some(row => !object(row) || !['sync', 'undo'].includes(row.operation) || typeof row.syncId !== 'string' ||
        !Number.isSafeInteger(row.revision) || row.revision < 1 || row.revision > session.revision ||
        typeof row.fromVersion !== 'string' || typeof row.toVersion !== 'string' || !object(row.source)) ||
      metadata.active !== null && (!object(metadata.active) || typeof metadata.active.syncId !== 'string' || !object(metadata.active.source)))
      throw failure('SAVE_INVALID', '存档卡同步记录无效');
    for (const book of metadata.worldbooks) {
      const entryIds = new Set(book.entryIds), seen = new Set();
      if (books.has(book.version)) throw failure('SAVE_INVALID', '存档卡同步版本重复');
      if (book.references !== undefined) {
        if (!Array.isArray(book.references)) throw failure('SAVE_INVALID', '存档世界书引用须为数组');
        for (const ref of book.references) {
          if (!object(ref) || !entryIds.has(ref.id) || seen.has(ref.id) ||
            ref.revision !== undefined && (typeof ref.revision !== 'string' || typeof ref.sourceBook !== 'string' ||
              !Number.isSafeInteger(ref.sourceId) && typeof ref.sourceId !== 'string') ||
            ref.paragraphs !== undefined && (!Array.isArray(ref.paragraphs) || ref.paragraphs.some(value => typeof value !== 'string')))
            throw failure('SAVE_INVALID', '存档世界书引用无效');
          seen.add(ref.id);
        }
      }
      books.set(book.version, { book, entryIds });
    }
  }
  validateCheckpoint(pack, session);
  let previous = start ? session.turns[start - 1].after : openingCheckpoint(pack, session);
  const resultIds = sources.resultIds ?? new Map(), toolCalls = sources.toolCalls ?? new Map();
  // Same order as savedMessages, excluding comments; do not rebuild history per floor.
  const commandCounts = tail?.index.commandCounts ?? new Map();
  // The book cursor excludes comments. A diary points into the saved
  // transcript, where even a hidden comment occupies a message slot.
  const commentsAt = new Map();
  let comments = tail?.index.comments ?? 0;
  let precedingComments = comments; // An append follows all prior commands.
  if (!tail && Array.isArray(session.commandMessages)) for (const row of session.commandMessages) {
    if (row?.command === 'comment') {
      comments++;
      commentsAt.set(row.afterTurns, (commentsAt.get(row.afterTurns) ?? 0) + 1);
    } else commandCounts.set(row?.afterTurns, (commandCounts.get(row?.afterTurns) ?? 0) + 1);
  }
  let messageCount = replacing ? tail.index.beforeLast : tail?.index.messageCount ?? 1, currentEntryIds;
  for (let index = start; index < session.turns.length; index++) {
    const turn = session.turns[index];
    sources.beforeLast = messageCount;
    if (!replacing && turn.toolResults !== undefined) {
      if (!Array.isArray(turn.toolResults)) throw failure('SAVE_INVALID', '历史工具回执需要数组');
      for (const row of turn.toolResults) {
        if (!object(row) || typeof row.id !== 'string' || !row.id.trim() || resultIds.has(row.id) ||
          typeof row.toolCallId !== 'string' || !row.toolCallId.trim() || typeof row.name !== 'string' || !row.name.trim() ||
          typeof row.content !== 'string' || !Object.hasOwn(row, 'input')) throw failure('SAVE_INVALID', '历史工具回执来源无效');
        JSON.parse(row.content);
        const receipt = { row, cardVersion: turn.cardVersion };
        resultIds.set(row.id, receipt);
        if (!toolCalls.has(row.toolCallId)) toolCalls.set(row.toolCallId, receipt);
      }
    }
    if (turn.staticLoreInjection !== undefined) validateStaticLoreInjection(turn.staticLoreInjection);
    if (turn.dynamicLoreInjection !== undefined) validateDynamicLoreInjection(turn.dynamicLoreInjection);
    if (turn.hotPushLoreIds !== undefined && (!Array.isArray(turn.hotPushLoreIds) || turn.hotPushLoreIds.length > 2 ||
      new Set(turn.hotPushLoreIds).size !== turn.hotPushLoreIds.length || turn.hotPushLoreIds.some(id => typeof id !== 'string')))
      throw failure('SAVE_INVALID', '热推条目回执无效');
    const retainedBook = books.get(turn.cardVersion);
    if (turn.cardVersion !== undefined && !retainedBook) throw failure('SAVE_INVALID', '楼层卡版本缺少对应世界书身份');
    messageCount += (commandCounts.get(index) ?? 0) + (turn.triggerOnly ? 0 : 1);
    if (turn.worldbookExecution !== undefined) validateWorldbookExecution(turn.worldbookExecution,
      retainedBook?.entryIds ?? (currentEntryIds ??= executionEntryIds(pack)), messageCount);
    messageCount++;
    identifier(turn.id, '楼层ID');
    if (turn.triggerOnly === true) { if (turn.input !== '') throw failure('SAVE_INVALID', '纯触发楼层不能伪造玩家输入'); }
    else requireText(turn.input, '玩家输入');
    if (!(turn.text === '' && Array.isArray(turn.publicationAudit) && turn.publicationAudit.some(row => row.type === 'publication_guard.suppressed')))
      requireText(turn.text, '正文');
    validateCheckpoint(pack, turn.before); validateCheckpoint(pack, turn.after);
    if (turn.lengthMetrics !== undefined && (!object(turn.lengthMetrics) || !isDeepStrictEqual(turn.lengthMetrics,
      measureTargetLength(turn.text, turn.lengthMetrics.targetLength)))) throw failure('SAVE_INVALID', '正文度量与楼层正文不一致');
    if (turn.revisions !== undefined) validateRevisions(turn.revisions);
    validateMemorySources(turn);
    if (turn.settlement !== undefined) {
      validateSettlementFailure(turn.settlement);
      if (turn.settled) throw failure('SAVE_INVALID', '已结算楼层不能声明状态更新失败');
    }
    const pendingCycle = turn.pendingArchive?.cycle ?? turn.settlementInput?.cycle;
    if (pendingCycle !== undefined && (!Number.isSafeInteger(pendingCycle) || pendingCycle < 1))
      throw failure('SAVE_INVALID', '待补写记忆的世次无效');
    if (turn.memoryCycle !== undefined && (!Number.isSafeInteger(turn.memoryCycle) || turn.memoryCycle < 1 ||
      pendingCycle !== undefined && turn.memoryCycle !== pendingCycle)) throw failure('SAVE_INVALID', '楼层记忆世次无效');
    if (turn.settlementInput !== undefined && (turn.settled || !object(turn.settlementInput) ||
      turn.settlementInput.packVersion !== session.packVersion || !Array.isArray(turn.settlementInput.directionEntryIds) ||
      turn.settlementInput.sceneTimeCues !== undefined && typeof turn.settlementInput.sceneTimeCues !== 'boolean' ||
      turn.settlementInput.directionEntryIds.some(id => typeof id !== 'string')))
      throw failure('SAVE_INVALID', '待结算素材与本楼作品版本不符');
    validateObjectReceipt(pack, turn, session);
    if (turn.pendingArchive !== undefined && (!turn.settled || !object(turn.pendingArchive) ||
      !Array.isArray(turn.pendingArchive.excerpts) || turn.pendingArchive.excerpts.length > 24))
      throw failure('SAVE_INVALID', '记忆补写必须有已结算的来源楼层');
    if (turn.turnDirection !== undefined && (!turn.settled || typeof turn.turnDirection !== 'string' ||
      !turn.turnDirection.trim() || [...turn.turnDirection].length > (turn.turnDirectionMode ? 150 : 60))) throw failure('SAVE_INVALID', '楼层剧情方向无效');
    if (turn.turnDirectionMode !== undefined || turn.turnDirectionSources !== undefined) {
      if (!turn.turnDirection || !Array.isArray(turn.turnDirectionSources)) throw failure('SAVE_INVALID', '剧情方向来源缺少对应方向');
      const version = turn.cardVersion ?? pack.version;
      if (!directionLookups.has(version)) directionLookups.set(version, version === pack.version
        ? directionLookup(pack) : retainedDirectionLookup(retainedBook.book));
      const lookup = directionLookups.get(version);
      if (turn.turnDirectionMode !== undefined) validateSavedLightDirection(pack, turn, lookup);
      else validateSavedDirectionSources(pack, turn.turnDirectionSources, lookup);
    }
    const invalidSource = replacing ? sources.positions.get(turn.id)?.index !== index || turn.revision !== tail.prior.turns[index].revision
      : sources.positions.has(turn.id);
    if (invalidSource || !Number.isSafeInteger(turn.revision) || turn.revision < 1 || turn.revision > session.revision ||
      typeof turn.settled !== 'boolean' || !Array.isArray(turn.options) || !isDeepStrictEqual(turn.before, previous)) throw failure('SAVE_INVALID', '楼层来源或状态链无效');
    if (!turn.settled && (!isDeepStrictEqual(turn.before, turn.after) || turn.options.length)) throw failure('SAVE_INVALID', '未结算楼层不能声明硬状态变化');
    if (turn.optionsStatus !== undefined && !['ok', 'failed'].includes(turn.optionsStatus)) throw failure('SAVE_INVALID', '楼层候选状态无效');
    const skipped = ['disabled', 'author-panel'].includes(turn.optionsSource);
    if (turn.optionsSource !== undefined && (!turn.settled || (skipped
      ? turn.options.length || turn.optionsStatus || turn.optionsFailure || turn.optionIds
      : turn.optionsSource !== (turn.optionsStatus === 'failed' ? 'failed' : 'platform'))))
      throw failure('SAVE_INVALID', '行动建议来源和内容不一致');
    if (turn.settled && !skipped && turn.optionsStatus !== 'failed') validateOptions(turn.options);
    previous = turn.after;
    if (!replacing) {
      precedingComments += commentsAt.get(index) ?? 0;
      sources.positions.set(turn.id, { index, floor: messageCount - 1 + precedingComments });
      if (!sources.changes.has(turn.revision)) sources.changes.set(turn.revision, []);
      sources.changes.get(turn.revision).push(index);
    }
  }
  if (!isDeepStrictEqual(previous, checkpoint(session))) throw failure('SAVE_INVALID', '当前状态不等于已提交楼层状态');
  if (!tail && session.commandMessages !== undefined) {
    if (!Array.isArray(session.commandMessages)) throw failure('SAVE_INVALID', '独立消息需要数组');
    for (const row of session.commandMessages) {
      identifier(row.messageId, '消息ID'); requireText(row.text, '独立消息正文');
      if (!['user', 'assistant'].includes(row.role) || !['send', 'sys', 'comment'].includes(row.command) ||
        !Number.isSafeInteger(row.afterTurns) || row.afterTurns < 0 || row.afterTurns > session.turns.length)
        throw failure('SAVE_INVALID', '独立消息身份或位置无效');
      validateState(pack.stateSchema, row.state);
    }
  }
  if (session.guides !== undefined) {
    if (!Array.isArray(session.guides) || session.guides.some(g => !object(g) || typeof g.id !== 'string' || !g.id.trim() || typeof g.text !== 'string' || typeof g.enabled !== 'boolean' || (g.scope !== undefined && !['all', 'narrative', 'settlement', 'options'].includes(g.scope))))
      throw failure('SAVE_INVALID', '本局动态指导条目格式无效');
  }
  if (session.guideRevision !== undefined && (!Number.isSafeInteger(session.guideRevision) || session.guideRevision < 0))
    throw failure('SAVE_INVALID', '本局指导版本号无效');
  if (session.chatVariables !== undefined && !object(session.chatVariables)) throw failure('SAVE_INVALID', '聊天变量需要 JSON 对象');
  if (!tail && session.helperData !== undefined) jsonData(session.helperData);
  if (session.pendingInput !== undefined) {
    identifier(session.pendingInput.turnId, '待续楼层ID'); requireText(session.pendingInput.text, '待续玩家输入');
    if (sources.positions.has(session.pendingInput.turnId)) throw failure('SAVE_INVALID', '待续输入不能重复已保存楼层');
  }
  Object.assign(sources, { messageCount, commandCounts, comments, books, resultIds, toolCalls });
  registerToolResultIndex(session, resultIds, toolCalls);
  return session;
}
export function validateOptions(input) {
  if (!Array.isArray(input) || input.length < 2 || input.length > 4) throw failure('SETTLEMENT_INVALID', '需要2–4个建议行动');
  input.forEach(option => {
    if (!object(option) || Object.keys(option).some(key => !['label', 'input'].includes(key))) throw failure('SETTLEMENT_INVALID', '建议行动只包含标签与玩家输入');
    requireText(option.label, '选项标签'); requireText(option.input, '选项输入');
  });
  if (new Set(input.map(row => row.input)).size !== input.length) throw failure('SETTLEMENT_INVALID', '建议行动不能重复');
  return clone(input);
}
function nextProgress(pack, session, state, advance) {
  const { beat } = currentNode(pack, session), progress = clone(session.progress);
  if (progress.completed && pack.storyMode !== 'open') return progress;
  if (pack.storyMode === 'open') progress.completed = false;
  const matched = beat.when.length > 0 && beat.when.every(rule => stateConditionMatches(rule, state));
  if (!advance && !matched && (!beat.afterTurns || session.turns.filter(turn => turn.before.progress.chapter === progress.chapter &&
    turn.before.progress.beat === progress.beat).length < beat.afterTurns)) return progress;
  if (progress.beat + 1 < pack.chapters[progress.chapter].beats.length) progress.beat++;
  else if (progress.chapter + 1 < pack.chapters.length) { progress.chapter++; progress.beat = 0; }
  else if (pack.storyMode !== 'open') progress.completed = true;
  return progress;
}

function provisionalText(text) {
  const ranges = nonNarrativeRanges(text);
  if (!ranges.length) return text;
  const parts = [];
  let start = 0;
  for (const span of ranges) {
    // A newline breaks the place pattern; non-space edges keep a partial
    // self-introduction from becoming a complete name at the cut.
    parts.push(text.slice(start, span.start), '<\n>');
    start = span.end;
  }
  return parts.join('') + text.slice(start);
}

export function rebuildPublishedProvisional(pack, session) {
  return rebuildAgentProvisional(pack, session, provisionalText);
}

function refreshLegacyProvisional(pack, session) {
  const cached = session.provisionalEntities;
  if (!settingEnabled(pack) || !cached?.length) return;
  const originalCycle = session.cycle ?? 1;
  const merged = cached.every(row => row.cycle === originalCycle) && session.turns.some(turn =>
    (turn.memoryCycle ?? turn.pendingArchive?.cycle ?? turn.settlementInput?.cycle ?? originalCycle) !== originalCycle);
  if (!merged && !session.turns.some(turn => nonNarrativeRanges(turn.text).length)) return;
  // Only a complete prior cache can be projected as an older edition. Never
  // repair individual mismatches in an unverified snapshot or write on read.
  if (!isDeepStrictEqual(cached, rebuildAgentProvisional(pack, session))) {
    if (!merged) return;
    const turns = session.turns.map(turn => ({ ...turn, memoryCycle: originalCycle }));
    if (!isDeepStrictEqual(cached, rebuildAgentProvisional(pack, { ...session, turns }))) return;
  }
  session.provisionalEntities = rebuildPublishedProvisional(pack, session);
}

/** One synchronous writer per directory; the in-memory and portable format stays v1. */
export function createSessionStore({ directory, pack: inputPack, fs = nativeFs, dshStorage,
  sqlite = process.env.RPH_AT_SQLITE === '1' } = {}) {
  requireText(directory, '存档目录');
  const pack = normalizePack(inputPack), root = path.resolve(directory);
  fs.mkdirSync(root, { recursive: true });
  const registry = dshStorageEnabled(dshStorage)
    ? registerOriginalBackend('agent_tavern', createOriginalJsonBackend({ sync: true, fs })) : null;
  const filename = id => fs === nativeFs ? sessionFile(root, id, sqlite) : path.join(root, `${identifier(id, '会话ID')}.json`);
  // Only the last validated document is kept. Small identity tokens survive switching
  // sessions so unrelated reads cannot invalidate an in-flight writer.
  let hot, hotIndex, provisionalReady;
  const heads = new Map(), issued = new WeakMap(), sourceObservers = new Set();
  const retryOriginals = new WeakMap();
  const preparedRetries = new WeakMap();
  const fingerprint = file => fileGeneration(fs, file);
  function publish(session, stamp, sources, ownWrite, restored = false, prior) {
    indexHistory(session, prior);
    const previous = heads.get(session.sessionId);
    const epoch = previous && (ownWrite || previous.stamp === stamp) ? previous.epoch : Symbol();
    // A retry may drop and restore the same IDs before the next archive read.
    const continuous = !restored && previous?.epoch === epoch && previous.turnCount <= session.turns.length;
    const sourceEpoch = stamp === undefined ? undefined : continuous ? previous.sourceEpoch : Symbol();
    const head = Object.freeze({ ...fenceOf(session), workspaceId: session.workspaceId });
    const turnCount = session.turns.length, { chapter, beat, completed } = session.progress;
    // The worldbook cursor stops at the last reply. The reader also sees notes, trailing commands and pending input.
    const messageCount = sources.messageCount + sources.comments + (sources.commandCounts.get(turnCount) ?? 0) + (session.pendingInput ? 1 : 0);
    const summary = Object.freeze({ ...head, packId: session.packId, title: session.title, turnCount, messageCount,
      parentSessionId: session.parentSessionId ?? session.forkOrigin?.sourceSessionId ?? session.parent?.sessionId ?? null,
      progress: Object.freeze({ chapter, beat, completed }) });
    heads.set(session.sessionId, { stamp, epoch, sourceEpoch, turnCount, head, summary,
      parentBranchId: session.parent?.branchId, forkTurn: session.forkTurn });
    issued.set(session, epoch);
    hotIndex = sources;
    provisionalReady = ownWrite;
    hot = Object.freeze({ session, epoch, sourceEpoch,
      positionOf: id => sources.positions.get(id)?.index,
      originOf(id) {
        const position = sources.positions.get(id);
        if (position) return { ...position, turn: session.turns[position.index] };
      },
      changedSince(revision) {
        if (!Number.isSafeInteger(revision) || revision < 0 || revision > session.revision || session.revision - revision > session.turns.length + 4)
          return null;
        const indices = [];
        for (let next = revision + 1; next <= session.revision; next++) for (const index of sources.changes.get(next) ?? []) indices.push(index);
        return indices;
      } });
    registerToolResultIndex(session, sources.resultIds, sources.toolCalls, hot.originOf);
    return hot;
  }
  function readSnapshot(id) {
    const file = filename(id), stamp = fingerprint(file);
    if (stamp !== undefined && hot?.session.sessionId === id && heads.get(id).stamp === stamp) return hot;
    const document = isSqliteSession(file) ? readSqliteSession(file) : JSON.parse(
      registry ? registry.get('agent_tavern').document.read(file) : fs.readFileSync(file, 'utf8'));
    if (stamp !== fingerprint(file)) throw failure('REVISION_STALE', '读取期间存档已替换');
    // A portable restore can assign the same story new workspace/session/branch IDs.
    // Never re-sign a foreign summary. Its original turns still undergo full validation.
    if (Array.isArray(document?.historyCheckpoints) && document.historyCheckpoints.some(row =>
      row?.sourceScope && row.sourceScope !== historyScope(document))) delete document.historyCheckpoints;
    const sources = { positions: new Map(), changes: new Map() };
    const session = validateSave(pack, document, sources);
    if (session.sessionId !== id) throw failure('SAVE_INVALID', '文件名与存档会话身份不一致');
    refreshLegacyProvisional(pack, session);
    return publish(freeze(session), stamp, sources, false);
  }
  function detach({ session, epoch }) {
    const detached = clone(session);
    inheritToolResultIndex(session, detached);
    issued.set(detached, epoch);
    return detached;
  }
  function checkEpoch(saved, expectedEpoch) {
    if (expectedEpoch !== undefined && saved.epoch !== expectedEpoch) throw failure('REVISION_STALE', '请求所属存档已替换');
    return saved;
  }
  // The engine can borrow the immutable generation. External readers still own a mutable copy.
  function read(id, expectedEpoch, { asSnapshot = false } = {}) {
    const saved = checkEpoch(readSnapshot(id), expectedEpoch);
    return asSnapshot ? saved.session : detach(saved);
  }
  function hasCurrentHead(id) {
    const known = heads.get(id);
    return known?.stamp !== undefined && known.stamp === fingerprint(filename(id));
  }
  function readHead(id, expectedEpoch) {
    if (!hasCurrentHead(id)) readSnapshot(id);
    return checkEpoch(heads.get(id), expectedEpoch).head;
  }
  function generationFence(session) {
    const fence = fenceOf(session);
    if (issued.has(session)) issued.set(fence, issued.get(session));
    return fence;
  }
  function matches(session, fence) {
    return sameFence(session, fence) && (!issued.has(fence) || issued.get(fence) === heads.get(session.sessionId)?.epoch);
  }
  function persist(session, validationPack = pack, restored = false, prior) {
    if (settingEnabled(validationPack)) session.provisionalEntities = rebuildPublishedProvisional(validationPack, session);
    const sources = { positions: new Map(), changes: new Map() };
    const snapshot = freeze(validateSave(validationPack, clone(session), sources));
    if (prior && sourceObservers.size && (restored || prior.turns.length > session.turns.length)) {
      const removed = prior.turns.filter(turn => !sources.positions.has(turn.id));
      if (removed.length) for (const observer of sourceObservers) observer(prior, removed);
    }
    const target = writeDocument(session);
    inheritToolResultIndex(snapshot, session);
    if (validationPack === pack) issued.set(session, publish(snapshot, fingerprint(target), sources, true, restored).epoch);
    else { heads.delete(session.sessionId); hot = hotIndex = undefined; } // This store no longer owns that card version.
    return session;
  }
  function writeDocument(session, change) {
    const target = filename(session.sessionId);
    if (isSqliteSession(target)) {
      writeSqliteSession(target, session, change);
      return target;
    }
    const text = JSON.stringify(session, null, 2) + '\n';
    if (registry) registry.get('agent_tavern').document.write(target, text);
    else {
      const temp = path.join(root, `.pending-${randomUUID()}.json`);
      let fd;
      try {
        fd = fs.openSync(temp, 'wx'); fs.writeFileSync(fd, text, 'utf8');
        fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined; fs.renameSync(temp, target);
      } catch (error) {
        if (fd !== undefined) fs.closeSync(fd);
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
        throw error;
      }
    }
    return target;
  }
  function writeTail(id, expectedFence, kind, operation, asSnapshot) {
    const { session: prior } = readSnapshot(id), index = hotIndex;
    if ((expectedFence || kind === 'archive') && !matches(prior, expectedFence)) throw failure('REVISION_STALE', '当前分支修订已改变');
    const append = kind === 'append', turns = prior.turns.slice(), last = turns.at(-1);
    if (!append && last) turns[turns.length - 1] = { ...last };
    const next = { ...prior, turns };
    operation(next);
    if (kind !== 'archive') next.revision++;
    if (kind === 'settle' && !isDeepStrictEqual(last.stateDelta, turns.at(-1).stateDelta))
      invalidateHistoryCheckpoints(next, turns.length - 1);
    if (settingEnabled(pack)) {
      next.provisionalEntities = rebuildPublishedProvisional(pack, next);
      jsonData(next.provisionalEntities);
    }
    // The new revision is greater than every existing source revision. Only
    // append extends the indexes; settlement and archive never change the source.
    const sources = append ? { positions: new Map(index.positions), changes: new Map(index.changes),
      resultIds: new Map(index.resultIds), toolCalls: new Map(index.toolCalls) } : { ...index };
    const tail = clone(turns.at(-1));
    if (!append && last.toolResults !== undefined) tail.toolResults = last.toolResults;
    turns[turns.length - 1] = tail;
    validateSave(pack, next, sources, { prior, index, append });
    freeze(tail); Object.freeze(turns);
    for (const [key, value] of Object.entries(next)) if (key !== 'turns' && value !== prior[key]) freeze(value);
    Object.freeze(next);
    const target = writeDocument(next, { tail: true });
    const committed = publish(next, fingerprint(target), sources, true, false, prior);
    if (kind === 'archive') return;
    return asSnapshot ? committed.session : detach(committed);
  }
  // Only the receipt changes. A generation can advance the story between acceptance
  // and completion, but must never complete into a different file generation.
  function commitHostRequest(id, requestId, record, expectedEpoch) {
    requireText(requestId, '请求ID');
    const update = { [requestId]: record };
    jsonData(update);
    const entry = clone(update);
    jsonData(entry);
    freeze(entry);
    const { session } = checkEpoch(readSnapshot(id), expectedEpoch), index = hotIndex;
    if (session.hostRequests != null && !object(session.hostRequests)) throw failure('SAVE_INVALID', '请求回执需要 JSON 对象');
    const next = { ...session, hostRequests: Object.freeze({ ...session.hostRequests, ...entry }) };
    if (record.trackSubmission && record.state === 'accepted') next.pendingSubmission = requestId;
    if (next.pendingSubmission === requestId && (record.state === 'terminal' || record.reviewed)) delete next.pendingSubmission;
    // Cold saves can predate setting checks. Keep persist's repair on the first write.
    if (!provisionalReady && settingEnabled(pack)) {
      next.provisionalEntities = freeze(rebuildPublishedProvisional(pack, next));
      jsonData(next.provisionalEntities);
    }
    Object.freeze(next);
    const target = writeDocument(next, { requestId });
    return publish(next, fingerprint(target), index, true);
  }
  function mutate(id, expectedFence, operation, { restored = false, rollback = false } = {}) {
    const session = read(id), prior = hot.session;
    if (expectedFence && !matches(session, expectedFence)) throw failure('REVISION_STALE', '当前分支修订已改变');
    const sceneSuggestions = usesSceneSuggestions(pack), opening = session.opening;
    const before = session.turns.map(turn => ({ id: turn.id, revision: turn.revision, revisionCount: turn.revisions?.length ?? 0,
      input: turn.input, text: turn.text, stateDelta: clone(turn.stateDelta),
      ...(sceneSuggestions && turn.settled ? { priorState: turn.before.state, settledState: turn.after.state } : {}) }));
    operation(session);
    // Helper replaces whole state objects. Track the earliest change, excluding the initial settlement itself.
    let sceneChanged = opening !== session.opening ? 0 : -1, edited = -1;
    for (const [index, turn] of before.entries()) {
      const current = session.turns[index];
      if (current?.id !== turn.id) continue;
      if (sceneChanged < 0 && turn.settledState && current.settled &&
        (!isDeepStrictEqual(turn.priorState, current.before.state) || !isDeepStrictEqual(turn.settledState, current.after.state)))
        sceneChanged = index;
      if (current.input !== turn.input || current.text !== turn.text) { edited = index; break; }
    }
    if (sceneChanged < 0) sceneChanged = edited;
    if (sceneSuggestions && sceneChanged >= 0) for (let index = sceneChanged; index < session.turns.length; index++) {
      const turn = session.turns[index];
      if (!turn.settled || !turn.options.length) continue;
      turn.options = [];
      delete turn.optionIds;
      turn.optionsSource = 'failed';
      turn.optionsStatus = 'failed';
      turn.optionsFailure = { code: 'OPTIONS_STALE', message: '场景已修改，请按当前正文和状态重新生成建议行动。' };
    }
    if (edited >= 0) for (let index = edited; index < session.turns.length; index++) {
      const turn = session.turns[index], original = before[index];
      delete turn.staticLoreInjection;
      delete turn.dynamicLoreInjection;
      delete turn.hotPushLoreIds;
      delete turn.settingRecallTrace;
      delete turn.styleRecallTrace;
      // 旧工具页可能含整段被替换的台词，也可能间接引用更早的回执。
      delete turn.toolResults;
      if (turn === session.turns.at(-1) && !turn.settled) {
        if (turn.settlementInput) {
          turn.settlementInput.directionEntryIds = [];
          delete turn.settlementInput.objectRule;
        }
        delete turn.settlement;
      }
      // 只废弃被改写楼的逐字摘录，保留其他楼的历史诊断和归档来源。
      if (original?.id === turn.id && (turn.input !== original.input || turn.text !== original.text)) {
        delete turn.bookReferences;
        // Persist the exact previous source before any later SQLite sync. A
        // same-key replacement may have happened before this editor opened.
        // The pre-cycle editTurn rollback has a byte-preserving v1 contract.
        if (!rollback || turn.memoryCycle !== undefined || turn.memorySourceRevisions) {
          const source = { revision: original.revision };
          for (const field of ['input', 'text']) if (turn[field] !== original[field]) {
            const index = turn.revisions?.findIndex((row, i) => i >= original.revisionCount && row.operation === 'edit' &&
              row.field === field && row.text === original[field]);
            source[field] = index >= 0 ? index : original[field];
          }
          turn.memorySourceRevisions ??= [];
          turn.memorySourceRevisions.push(source);
        }
        turn.revision = session.revision + 1;
        if (turn.text !== original.text && turn.lengthMetrics) turn.lengthMetrics = measureTargetLength(turn.text, turn.lengthMetrics.targetLength);
        if (turn.pendingArchive) turn.pendingArchive.excerpts = [];
      }
      if (turn.turnDirectionMode || index > edited) clearTurnDirection(turn);
      else if (turn.turnDirection) turn.directionObsolete = true;
    }
    // All conversation writers, including Helper edits, share this invalidation boundary.
    const changed = before.findIndex((turn, index) => !session.turns[index] || turn.id !== session.turns[index].id ||
      turn.input !== session.turns[index].input || turn.text !== session.turns[index].text ||
      !isDeepStrictEqual(turn.stateDelta, session.turns[index].stateDelta));
    if (opening !== session.opening) delete session.historyCheckpoints;
    else if (changed >= 0) invalidateHistoryCheckpoints(session, changed);
    session.revision++; return persist(session, pack, restored, prior);
  }
  const api = {
    pack, directory: root, read, readSnapshot, readHead, hasCurrentHead, generationFence,
    // Unlike readSummary, never fall back to deserializing an uncached branch.
    peekHistoryHead(id, fence) {
      if (!hasCurrentHead(id)) return;
      const { summary, head, parentBranchId, forkTurn } = heads.get(id);
      if (fence && !matches(head, fence)) return;
      return { ...summary, parentBranchId, forkTurn };
    },
    readSummary(id) {
      if (!hasCurrentHead(id)) readSnapshot(id);
      return heads.get(id).summary;
    },
    beforeSourcesRemoved(observer) {
      sourceObservers.add(observer);
      return () => sourceObservers.delete(observer);
    },
    fence(id, expectedEpoch) { const fence = fenceOf(readHead(id, expectedEpoch)); issued.set(fence, heads.get(id).epoch); return fence; },
    // Context metadata uses the same atomic save, without invalidating a live generation.
    recordHistoryCheckpoint(id, checkpoint, expectedFence) {
      const session = read(id);
      if (!matches(session, expectedFence)) throw failure('REVISION_STALE', '历史压缩期间时间线已改变');
      session.historyCheckpoints = [clone(checkpoint)];
      return persist(session);
    },
    // 本局动态指导采用独立 guideRevision，不推进 session.revision，不使在途生成或静态前缀失效。
    saveGuides(id, guides = [], expectedGuideRevision) {
      jsonData(guides);
      if (!Array.isArray(guides)) throw failure('INPUT_INVALID', 'guides 须为数组');
      const normalized = guides.map((g, idx) => {
        if (!object(g) || typeof g.text !== 'string' || !g.text.trim()) throw failure('INPUT_INVALID', '每条动态指导须包含非空 text');
        const scope = g.scope ?? 'all';
        if (!['all', 'narrative', 'settlement', 'options'].includes(scope)) throw failure('INPUT_INVALID', '动态指导 scope 须为 all/narrative/settlement/options');
        return { id: typeof g.id === 'string' && g.id.trim() ? g.id.trim() : `guide-${idx + 1}`, text: g.text.trim().slice(0, 400), enabled: g.enabled !== false, scope };
      });
      const session = read(id);
      const curRev = Number.isSafeInteger(session.guideRevision) ? session.guideRevision : 0;
      if (expectedGuideRevision !== undefined && expectedGuideRevision !== curRev)
        throw failure('REVISION_STALE', '本局动态指导已被其他操作更新，请刷新后重试');
      session.guides = normalized;
      session.guideRevision = curRev + 1;
      return persist(session);
    },
    saveHelper(id, operation, expectedFence) {
      return mutate(id, expectedFence, session => applyHelperSave(pack, session, operation));
    },
    isCurrent(fence) { return matches(readHead(fence.sessionId), fence); },
    freezeEnginePreset(id, value, expectedFence) {
      const session = read(id);
      if (session.enginePreset !== undefined) return session;
      if (session.turns.length) throw failure('ENGINE_PRESET_FROZEN', '已有正文的旧局不能切换静态引擎偏好；请新开一局');
      return mutate(id, expectedFence, current => { current.enginePreset = normalizeEnginePreset(value); });
    },
    create({ workspaceId = 'local', sessionId = randomUUID(), branchId = randomUUID(), openingIndex = 0, openingMode = 'single', userName, userPersonaDesc, enginePreset } = {}) {
      identifier(workspaceId); identifier(sessionId); identifier(branchId);
      if (userName !== undefined) requireText(userName, '玩家显示名');
      if (userPersonaDesc !== undefined && typeof userPersonaDesc !== 'string') throw failure('INPUT_INVALID', '玩家人设描述须为文本');
      if (!['single', 'group'].includes(openingMode)) throw failure('INPUT_INVALID', '开场模式需要single或group');
      const openings = openingMode === 'group' ? pack.groupOpenings : pack.openings;
      if (!openings?.length) throw failure('GROUP_OPENING_UNAVAILABLE', '此作品没有群聊专用开场');
      if (!Number.isSafeInteger(openingIndex) || openingIndex < 0 || openingIndex >= openings.length) throw failure('INPUT_INVALID', '开场白索引无效');
      if (fs.existsSync(filename(sessionId))) throw failure('SESSION_EXISTS', '会话已存在');
      const { user, char, persona } = displayHostMacros({ user: userName, char: pack.characters[0].nickname ?? pack.characters[0].name, persona: userPersonaDesc ?? '', messageVariables: false });
      const initialization = bindOpeningIdentity(pack, openingMode, openingIndex, { user, char });
      const owner = initialization ? { userName: user, authorStateInitialization: initialization }
        : userName === undefined ? {} : { userName };
      return persist({ format: SAVE_FORMAT, packId: pack.id, packVersion: pack.version, workspaceId, sessionId, branchId,
        ...owner,
        ...(userPersonaDesc ? { userPersonaDesc } : {}),
        ...(enginePreset === undefined ? {} : { enginePreset: normalizeEnginePreset(enginePreset) }),
        ...(openingMode === 'group' ? { openingMode, openingIndex } : pack.openingStates || openingIndex !== 0 ? { openingIndex } : {}),
        revision: 0, state: initialState(pack, { ...owner, openingIndex, openingMode }), progress: { chapter: 0, beat: 0, completed: false },
        opening: expandHostMacros(openings[openingIndex], { user, char, persona }), turns: [],
        ...(publicationNotices(pack).length ? { publicationCapabilityAudit: publicationNotices(pack).map(message => ({
          type: 'publication_guard.failed_open', stage: 'load', message })) } : {}) });
    },
    restoreSavedSession(typedSession) {
      jsonData(typedSession);
      if (!object(typedSession) || typedSession.format !== PORTABLE_GAME_SESSION_FORMAT ||
        Object.keys(typedSession).sort().join(',') !== 'format,nativeSave,scope' || typedSession.scope?.runtimeId !== 'agent-tavern')
        throw failure('SAVED_SESSION_INVALID', '需要完整 Agent typed Session');
      // Validate on invocation: the existing typed validator also uses the original reader.
      // Neither side invokes the other during module initialization or creates another writer.
      const { nativeSave } = createPortableGameSession({ scope: typedSession.scope, nativeSave: typedSession.nativeSave, pack });
      if (fs.existsSync(filename(nativeSave.sessionId))) throw failure('SESSION_EXISTS', '会话已存在');
      archiveObjectReceipts(nativeSave);
      return persist(nativeSave, pack, true);
    },
    appendCommandMessage(id, command, text, args, expectedFence) {
      requireText(text, '独立消息正文');
      if (!['send', 'sys', 'comment'].includes(command)) throw failure('INPUT_INVALID', '消息命令无效');
      return mutate(id, expectedFence, session => {
        session.commandMessages ??= [];
        session.commandMessages.push({ messageId: randomUUID(), command, role: command === 'send' ? 'user' : 'assistant', text,
          name: args.name ?? (command === 'send' ? displayHostMacros({ user: session.userName, messageVariables: false }).user : command === 'sys' ? 'System' : 'Comment'),
          compact: ['on', 'true', '1'].includes(args.compact?.trim().toLowerCase()), afterTurns: session.turns.length, revision: session.revision + 1, state: clone(session.state) });
      });
    },
    setChatVariable(id, key, value, args = {}, expectedFence) {
      requireText(key, '聊天变量名');
      return mutate(id, expectedFence, session => {
        session.chatVariables ??= {};
        let stored = value;
        if (args.index !== undefined) {
          const numericIndex = Number(args.index);
          const index = Number.isNaN(numericIndex) ? args.index : numericIndex;
          const parsed = session.chatVariables[key] === undefined ? null : JSON.parse(session.chatVariables[key]);
          const holder = parsed ?? (Number.isNaN(numericIndex) ? {} : []);
          let converted = value;
          if (args.as === 'number') converted = Number(value);
          else if (args.as === 'boolean') converted = ['on', 'true', '1'].includes(value.trim().toLowerCase());
          else if (args.as === 'object') converted = JSON.parse(value);
          holder[index] = converted; stored = JSON.stringify(holder);
        }
        Object.defineProperty(session.chatVariables, key, { value: String(stored), enumerable: true, writable: true, configurable: true });
      });
    },
    appendTurn(id, { input, requestId, triggerOnly = false, text, finishReason = 'stop', truncated, usage = {}, revisions, publicationAudit, worldbookExecution, staticLoreInjection, dynamicLoreInjection, toolResults, lengthMetrics, hotPushLoreIds, settingRecallTrace, styleRecallTrace, directionEntryIds, memoryCycle, sceneTimeCues, bookReferences }, expectedFence, { asSnapshot = false, retry } = {}) {
      if (!triggerOnly) requireText(input, '玩家输入');
      else if (input !== '') throw failure('INPUT_INVALID', '纯生成不携带玩家输入');
      if (!(text === '' && Array.isArray(publicationAudit) && publicationAudit.some(row => row.type === 'publication_guard.suppressed'))) requireText(text, '正文');
      if (text !== '') assertDeliveredNarrative(text);
      jsonData(usage);
      if (publicationAudit !== undefined) jsonData(publicationAudit);
      if (revisions !== undefined) { jsonData(revisions); validateRevisions(revisions); }
      if (lengthMetrics !== undefined && !object(lengthMetrics)) throw failure('INPUT_INVALID', '正文度量需要对象');
      const metrics = measureTargetLength(text, lengthMetrics === undefined ? pack.targetLength ?? null : lengthMetrics.targetLength);
      if (lengthMetrics !== undefined && !isDeepStrictEqual(lengthMetrics, metrics)) throw failure('INPUT_INVALID', '正文度量与提交正文不一致');
      const append = session => {
        const before = checkpoint(session);
        // Older pending branches may still carry data from the discarded answer.
        // Its ID is reused, but only the player message belongs to this branch.
        const pendingId = session.pendingInput?.turnId;
        if (pendingId && Object.hasOwn(session.helperData?.messages ?? {}, pendingId)) {
          const messages = { ...session.helperData.messages };
          delete messages[pendingId];
          session.helperData = { ...session.helperData, messages };
        }
        session.turns.push({ id: session.pendingInput?.turnId ?? randomUUID(), ...(requestId ? { submitRequestId: requestId } : {}), input, ...(triggerOnly ? { triggerOnly: true } : {}), text, finishReason, usage: clone(usage), revision: session.revision + 1,
          ...(truncated === true ? { truncated: true } : {}),
          before, after: clone(before), settled: false, options: [], lengthMetrics: metrics, ...(revisions === undefined ? {} : { revisions: clone(revisions) }),
          ...(session.cardSync ? { cardVersion: pack.version } : {}),
          ...(memoryCycle == null ? {} : { memoryCycle }),
          ...(directionEntryIds === undefined ? {} : { settlementInput: { packVersion: pack.version, directionEntryIds: clone(directionEntryIds),
            ...(sceneTimeCues === undefined ? {} : { sceneTimeCues }),
            ...(memoryCycle == null ? {} : { cycle: memoryCycle }) } }),
          ...(publicationAudit === undefined ? {} : { publicationAudit: clone(publicationAudit) }) });
        const turn = session.turns.at(-1);
        const proof = actionSubmission(session, turn);
        if (proof) turn.actionSubmission = proof;
        const objectRule = takeObjectReceipt(expectedFence, session, turn);
        if (objectRule && turn.settlementInput) turn.settlementInput.objectRule = objectRule;
        if (worldbookExecution !== undefined) session.turns.at(-1).worldbookExecution = clone(worldbookExecution);
        if (bookReferences !== undefined) session.turns.at(-1).bookReferences = clone(bookReferences);
        if (staticLoreInjection !== undefined) session.turns.at(-1).staticLoreInjection = clone(staticLoreInjection);
        if (dynamicLoreInjection !== undefined) session.turns.at(-1).dynamicLoreInjection = clone(dynamicLoreInjection);
        if (toolResults !== undefined) session.turns.at(-1).toolResults = clone(toolResults);
        if (hotPushLoreIds?.length) session.turns.at(-1).hotPushLoreIds = clone(hotPushLoreIds);
        if (settingRecallTrace !== undefined) session.turns.at(-1).settingRecallTrace = clone(settingRecallTrace);
        if (styleRecallTrace !== undefined) session.turns.at(-1).styleRecallTrace = clone(styleRecallTrace);
        delete session.pendingInput;
      };
      if (!retry) return writeTail(id, expectedFence, 'append', append, asSnapshot);
      // Re-read the owner: independent guide and receipt writes must survive.
      // Replacing a suffix is a full document transaction, not a tail upsert.
      const head = readSnapshot(id), index = head.positionOf(retry.previous.id);
      if (!matches(head.session, expectedFence) || index !== retry.session.turns.length || head.session.turns[index]?.input !== input)
        throw failure('REVISION_STALE', '重生成期间原楼已变化');
      const next = detach(head);
      rewindForRetry(next, index);
      if (retry.historyCheckpoint) next.historyCheckpoints = [clone(retry.historyCheckpoint)];
      next.revision++;
      append(next);
      bindRetiredSubmissions(head.session, next, index);
      next.revision++;
      const saved = persist(next, pack, true, head.session);
      return asSnapshot ? hot.session : saved;
    },
    recordSettlementFailure(id, turnId, diagnostic, expectedFence) {
      jsonData(diagnostic); validateSettlementFailure(diagnostic);
      return mutate(id, expectedFence, session => {
        const turn = session.turns.at(-1);
        if (turn?.id !== turnId || turn.settled) throw failure('REVISION_STALE', '失败记录不是当前未结算楼层');
        turn.settlement = clone(diagnostic);
      });
    },
    applySettlement(id, turnId, result, expectedFence, { characterFilterContext, fieldFailures, directorMode, optionsSource = 'platform', allowOptionsFailure = false, pendingArchive, asSnapshot = false } = {}) {
      const skipped = ['author-panel', 'disabled'].includes(optionsSource);
      if (!['platform', 'author-panel', 'disabled'].includes(optionsSource))
        throw failure('SETTLEMENT_INVALID', '不能跳过作品声明的行动契约');
      jsonData(result);
      const selectedMode = directorMode ?? readSnapshot(id).session.enginePreset?.directorMode ?? 'off';
      if (!object(result) || Object.keys(result).some(key => !['stateDelta', 'options', 'optionIds', 'advance', 'advanceOutline', 'turnDirection',
        ...(selectedMode !== 'off' ? ['predictedLoreIds'] : [])].includes(key)) ||
        result.advance !== undefined && typeof result.advance !== 'boolean' ||
        result.advanceOutline != null && typeof result.advanceOutline !== 'boolean' && !object(result.advanceOutline) ||
        Object.hasOwn(result, 'advance') && Object.hasOwn(result, 'advanceOutline')) throw failure('SETTLEMENT_INVALID', '结算结果结构无效');
      return writeTail(id, expectedFence, 'settle', session => {
        const direction = selectedMode === 'off' ? normalizeTurnDirection(pack, result.turnDirection, session, characterFilterContext) : null;
        const turn = session.turns.at(-1);
        if (turn?.id !== turnId || turn.settled) throw failure('REVISION_STALE', '结算楼层不是当前未结算楼层');
        if (!skipped && !allowOptionsFailure && Object.hasOwn(result, 'options')) validateOptions(result.options);
        const selectedPack = packForSession(pack, session);
        if (!(turn.text === '' && turn.publicationAudit?.some(row => row.type === 'publication_guard.suppressed')))
          assertDeliveredNarrative(turn.text);
        assertDeclaredSettlementFields(selectedPack, result.stateDelta);
        // Attribution needs the model's own proposal: the protocol conversion below
        // always emits complete merged strings and cannot tell who dropped a key.
        const rawJsonProposal = selectedPack.authorState?.namespaced ? result.stateDelta : authorJsonStateProposal(result.stateDelta);
        const proposal = authorSettlementProposal(selectedPack, turn.text, result, session.state, undefined,
          savedObjectTemplate(selectedPack, turn, session));
        const proposedDelta = proposal.result.stateDelta ?? {};
        assertDeclaredSettlementFields(selectedPack, proposedDelta);
        let state = applyStateDelta(selectedPack.stateSchema, session.state, proposal.result.stateDelta ?? {});
        if (proposal.contract?.protocol) {
          const delta = authorNetDelta(proposal.contract.protocol, session.state, state);
          proposal.result.stateDelta.delta = { set: delta };
          state = applyStateDelta(selectedPack.stateSchema, state, { delta: { set: delta } });
        }
        let catalog = null, options = [], optionsFailure = null;
        if (!skipped) try {
          catalog = resolveCatalogOptions(pack, session.state, result, state);
          if (!catalog && Object.hasOwn(result, 'optionIds')) throw failure('OPTION_CATALOG_INVALID', '无目录作品只接收旧options契约');
          options = catalog ? catalog.options : validateOptions(result.options);
        } catch (optErr) {
          if (!allowOptionsFailure) throw optErr;
          options = [];
          optionsFailure = { code: optErr.code ?? 'SETTLEMENT_INVALID', message: optErr.message };
        }
        const outline = result.advanceOutline ?? result.advance;
        const advance = outline === true || object(outline);
        const progress = nextProgress(pack, session, state, advance);
        session.state = state; session.progress = progress;
        turn.after = checkpoint(session); turn.settled = true; turn.options = options;
        turn.optionsSource = optionsFailure ? 'failed' : optionsSource;
        if (optionsFailure) {
          turn.optionsStatus = 'failed';
          turn.optionsFailure = optionsFailure;
        } else {
          delete turn.optionsStatus;
          delete turn.optionsFailure;
        }
        delete turn.settlement;
        delete turn.settlementInput;
        if (pendingArchive) turn.pendingArchive = clone(pendingArchive);
        turn.stateDelta = clone(proposal.result.stateDelta ?? {}); turn.advance = advance;
        if (fieldFailures?.length) turn.settlementPartial = { status: 'partial', fields: fieldFailures.map(row => row.field), failures: clone(fieldFailures) };
        const drift = stateKeyDrift({ pack: selectedPack, before: session.turns.at(-1).before.state, after: state, proposal: rawJsonProposal });
        if (drift.length) turn.stateKeyDrift = { type: 'state_key.drift', turnId: turn.id, turnNumber: session.turns.length,
          message: `第 ${session.turns.length} 轮 JSON 字段顶层内键减少：${drift.map(row => `${row.field} ${row.beforeKeys}→${row.afterKeys}`).join('、')}`,
          domains: drift };
        if (proposal.result.stateDeltaSkipped !== undefined) turn.stateDeltaSkipped = clone(proposal.result.stateDeltaSkipped);
        if (object(result.advanceOutline)) turn.advanceOutline = clone(result.advanceOutline);
        if (direction) {
          turn.turnDirection = direction.text;
          if (direction.sources) turn.turnDirectionSources = direction.sources;
        }
        if (selectedMode !== 'off') {
          try {
            const light = normalizeLightDirection(pack, turn, result, selectedMode, { session, characterFilterContext });
            if (light) {
              turn.turnDirection = light.text; turn.turnDirectionSources = light.sources; turn.turnDirectionMode = selectedMode;
              if (light.predictedLoreIds.length) turn.predictedLoreIds = light.predictedLoreIds;
            }
            turn.directorTrace = { mode: selectedMode, status: light ? 'accepted' : 'omitted' };
          } catch (error) {
            if (error.code !== 'DIRECTOR_INVALID') throw error;
            turn.directorTrace = { mode: selectedMode, status: 'rejected', reason: error.message, code: error.code };
          }
        }
        if (catalog) turn.optionIds = catalog.optionIds;
      }, asSnapshot);
    },
    // 与 hostRequest 一样只更新持久化回执，不改变已结算的剧情修订。
    finishArchive(id, turnId, expectedFence) {
      writeTail(id, expectedFence, 'archive', session => {
        const turn = session.turns.at(-1);
        if (turn?.id !== turnId || !turn.pendingArchive) throw failure('REVISION_STALE', '记忆补写已不属于当前楼层');
        delete turn.pendingArchive;
      });
    },
    // 独立候选项提交：严禁修改状态或进度，仅补齐/刷新当前已结算楼层的建议行动。
    applyOptionsOnly(id, turnId, result, expectedFence, { perceptionOnly = false } = {}) {
      jsonData(result);
      return mutate(id, expectedFence, session => {
        const turn = session.turns.at(-1);
        if (turn?.id !== turnId || !turn.settled) throw failure('REVISION_STALE', '仅可为当前已结算最新楼层重试候选项');
        const catalog = perceptionOnly ? null : resolveCatalogOptions(pack, session.state, result, session.state);
        if (!catalog && Object.hasOwn(result, 'optionIds')) throw failure('OPTION_CATALOG_INVALID', '无目录作品只接收旧options契约');
        const options = catalog ? catalog.options : validateOptions(result.options ?? result);
        turn.options = options;
        if (perceptionOnly) turn.perceptionSuggestions = true;
        else delete turn.perceptionSuggestions;
        turn.optionsSource = 'platform';
        delete turn.optionsStatus;
        delete turn.optionsFailure;
        if (catalog) turn.optionIds = catalog.optionIds;
        else delete turn.optionIds;
      });
    },
    recordOptionsFailure(id, turnId, error, expectedFence) {
      const diagnostic = {
        code: error?.code ?? error?.name ?? 'OPTIONS_FAILED',
        message: typeof error?.message === 'string' ? error.message : '建议行动暂时无法生成。',
      };
      jsonData(diagnostic);
      return mutate(id, expectedFence, session => {
        const turn = session.turns.at(-1);
        if (turn?.id !== turnId || !turn.settled) throw failure('REVISION_STALE', '失败记录不是当前已结算最新楼层');
        turn.options = [];
        delete turn.optionIds;
        turn.optionsSource = 'failed';
        turn.optionsStatus = 'failed';
        turn.optionsFailure = diagnostic;
      });
    },
    // Conversation copy revision: keep every already-settled consequence and later turn.
    // editTurn below deliberately retains its original rollback contract for old callers.
    reviseTurn(id, turnId, patch, expectedFence, { requestId = randomUUID() } = {}) {
      jsonData(patch); requireText(requestId, '修订请求ID');
      if (!object(patch) || !Object.keys(patch).length || Object.keys(patch).some(key => !['input', 'text'].includes(key))) throw failure('INPUT_INVALID', '只能修订玩家输入与正文');
      Object.entries(patch).forEach(([key, value]) => requireText(value, key));
      return mutate(id, expectedFence, session => {
        const turn = session.turns.find(turn => turn.id === turnId);
        if (!turn) throw failure('TURN_NOT_FOUND', '没有此楼层');
        turn.revisions = [...(turn.revisions ?? []), ...Object.keys(patch).map(field => ({ requestId, operation: 'edit', field, text: turn[field] }))];
        Object.assign(turn, clone(patch));
        if (Object.hasOwn(patch, 'text') || turn.turnDirectionMode && Object.hasOwn(patch, 'input')) clearTurnDirection(turn);
      });
    },
    editTurn(id, turnId, patch, expectedFence) {
      jsonData(patch);
      if (!object(patch) || !Object.keys(patch).length || Object.keys(patch).some(key => !['input', 'text'].includes(key))) throw failure('INPUT_INVALID', '只能编辑玩家输入与正文');
      Object.entries(patch).forEach(([key, value]) => requireText(value, key));
      return mutate(id, expectedFence, session => {
        const index = session.turns.findIndex(turn => turn.id === turnId);
        if (index < 0) throw failure('TURN_NOT_FOUND', '没有此楼层');
        const turn = session.turns[index]; Object.assign(turn, clone(patch));
        session.turns = session.turns.slice(0, index + 1); Object.assign(session, clone(turn.before));
        if (session.commandMessages) session.commandMessages = session.commandMessages.filter(row => row.afterTurns <= index);
        delete session.pendingInput;
        turn.after = clone(turn.before); turn.settled = false; turn.options = []; turn.revision = session.revision + 1;
        delete turn.stateDelta; delete turn.advance; delete turn.advanceOutline; delete turn.optionIds;
        clearTurnDirection(turn); delete turn.hotPushLoreIds;
        delete turn.toolResults; delete turn.bookReferences;
        delete turn.staticLoreInjection; delete turn.dynamicLoreInjection;
        delete turn.settingRecallTrace; delete turn.styleRecallTrace;
        delete turn.stateDeltaSkipped; delete turn.stateDeltaAudit; delete turn.stateKeyDrift;
        const cycle = turn.memoryCycle ?? turn.pendingArchive?.cycle ?? turn.settlementInput?.cycle;
        if (cycle != null) turn.settlementInput = { packVersion: session.packVersion, directionEntryIds: [], cycle };
        else if (turn.settlementInput) delete turn.settlementInput.objectRule;
        delete turn.settlement; delete turn.pendingArchive;
        delete turn.settlementPartial; delete turn.optionsSource; delete turn.optionsStatus; delete turn.optionsFailure;
      }, { rollback: true });
    },
    dismissTurnDirection(id, turnId, expectedFence) {
      return mutate(id, expectedFence, session => {
        const turn = session.turns.find(row => row.id === turnId);
        if (!turn) throw failure('TURN_NOT_FOUND', '没有此楼层');
        clearTurnDirection(turn);
      });
    },
    prepareRetry(id, turnId, expectedEpoch) {
      const head = checkEpoch(readSnapshot(id), expectedEpoch), index = head.positionOf(turnId);
      const previous = head.session.turns[index];
      if (!previous) throw failure('TURN_NOT_FOUND', '没有此楼层');
      const session = detach(head);
      rewindForRetry(session, index);
      if (settingEnabled(pack)) session.provisionalEntities = rebuildPublishedProvisional(pack, session);
      const prefix = freeze(validateSave(pack, session));
      preparedRetries.set(prefix, head);
      return { previous, session: prefix };
    },
    // Claim at scope entry, not at first read: a concurrent scope must not
    // borrow the same prefix while the original writer is awaiting its turn.
    claimPreparedRetry(prefix, original) {
      return !!original && preparedRetries.get(prefix) === original && preparedRetries.delete(prefix);
    },
    retryTurn(id, turnId, expectedFence) {
      const snapshot = read(id), index = snapshot.turns.findIndex(turn => turn.id === turnId);
      if (index < 0) throw failure('TURN_NOT_FOUND', '没有此楼层');
      const input = snapshot.turns[index].input;
      // read() returns a mutable copy. Retain its already frozen generation
      // only while the caller holds a retry snapshot with a writer receipt.
      if (snapshot.turns.some(turn => turn.settlementInput?.objectRule)) retryOriginals.set(snapshot, hot.session);
      const session = mutate(id, expectedFence ?? generationFence(snapshot), current => rewindForRetry(current, index));
      return { input, snapshot, session, fence: generationFence(session) };
    },
    restoreRetry(snapshot, expectedFence) {
      validateSave(pack, snapshot);
      return mutate(snapshot.sessionId, expectedFence, current => {
        if (current.branchId !== snapshot.branchId) throw failure('REVISION_STALE', '重试恢复不能换分支');
        const retryIndex = current.turns.length;
        // Guidance and receipts can commit independently while a retry owns the story fence.
        const { revision, guides, guideRevision, hostRequests, pendingSubmission, closeReceipt, ...story } = snapshot;
        Object.assign(current, clone(story));
        const original = retryOriginals.get(snapshot);
        if (!original || issued.get(snapshot) !== hot.epoch || !isDeepStrictEqual(original, snapshot))
          archiveObjectReceipts(current);
        invalidateHistoryCheckpoints(current, retryIndex);
      }, { restored: true });
    },
    // 桌面存档管理按消息截断，既不改源档修订，也不接收外部拼装的 nativeSave。
    // 仅沿用本 store 的当前只读快照；persist 校验完整分支，并隔离新档与原档。
    branchFromMessage(snapshot, messageId, { sessionId, title }) {
      const { session: source, positionOf } = snapshot;
      if (readSnapshot(source.sessionId) !== snapshot) throw failure('REVISION_STALE', '分叉保存头已改变');
      const messages = savedMessages(source), at = messages.findIndex(row => row.messageId === messageId);
      if (at < 0) throw failure('TURN_NOT_FOUND', '当前会话没有该楼层');
      if (fs.existsSync(filename(sessionId))) throw failure('SESSION_EXISTS', '会话已存在');
      const turn = source.turns.find(row => row.id === messageId || 'user-' + row.id === messageId);
      const pending = source.pendingInput && messageId === 'user-' + source.pendingInput.turnId;
      const userInput = pending ? clone(source.pendingInput) : turn && messageId === 'user-' + turn.id
        ? { turnId: turn.id, text: turn.input } : null;
      const retained = source.commandMessages?.length && new Set(messages.slice(0, at + 1).map(row => row.messageId));
      const last = messages.findLast((row, index) => index <= at && positionOf(row.messageId) !== undefined);
      const count = last ? positionOf(last.messageId) + 1 : 0;
      const point = pending ? source : userInput ? turn.before : count ? source.turns[count - 1].after : source.turns[0]?.before;
      // 热读与重新解析 JSON 一致：分支当前状态不能与末楼检查点共享可变引用。
      const branch = { ...source, sessionId, branchId: sessionId, revision: source.revision + 1,
        state: clone(messages[at].state), progress: point ? clone(point.progress) : { chapter: 0, beat: 0, completed: false },
        turns: branchTurns(source.turns, count), parentSessionId: source.sessionId, forkTurn: userInput ? count + 1 : count,
        parent: { sessionId: source.sessionId, branchId: source.branchId, turnId: userInput?.turnId ?? turn?.id ?? null },
        branchAnchor: { messageId, role: messages[at].role,
          checkpoint: userInput ? 'before' : messageId === 'opening' ? 'opening' : 'after',
          ...(userInput ? { input: userInput.text } : {}) },
        commandMessages: (source.commandMessages ?? []).filter(row => retained.has(row.messageId)) };
      delete branch.historyCheckpoints;
      delete branch.hostRequests; delete branch.pendingSubmission; delete branch.closeReceipt; delete branch.pendingInput;
      if (userInput) branch.pendingInput = userInput;
      retainBranchMessageData(branch);
      if (title !== undefined) branch.title = title;
      persist(branch, pack, true);
      return heads.get(sessionId).summary;
    },
    branchFromTurn(id, turnId, { sessionId = randomUUID(), branchId = randomUUID(), before = false, includePending = false, parentMessageId, expectedFence } = {}) {
      identifier(sessionId); identifier(branchId);
      const source = read(id), index = turnId === null ? -1 : source.turns.findIndex(turn => turn.id === turnId);
      if (expectedFence && !matches(source, expectedFence)) throw failure('REVISION_STALE', '分叉保存头已改变');
      if (turnId !== null && index < 0) throw failure('TURN_NOT_FOUND', '没有此分叉楼层');
      if (sessionId === source.sessionId || branchId === source.branchId || fs.existsSync(filename(sessionId))) throw failure('SESSION_EXISTS', '分叉需要独立会话与分支');
      const branch = clone(source);
      const point = index < 0 ? openingCheckpoint(pack, source) : branch.turns[index][before ? 'before' : 'after'];
      const pendingAnchor = parentMessageId && includePending && source.pendingInput &&
        parentMessageId === 'user-' + source.pendingInput.turnId ? source.pendingInput : null;
      const playerAnchor = before || !!pendingAnchor;
      delete branch.hostRequests; delete branch.pendingSubmission; delete branch.closeReceipt; delete branch.pendingInput;
      Object.assign(branch, clone(point), { sessionId, branchId, turns: branchTurns(branch.turns, before ? index : index + 1),
        parent: { sessionId: source.sessionId, branchId: source.branchId, turnId: pendingAnchor?.turnId ?? turnId },
        forkTurn: index + (pendingAnchor ? 2 : 1), revision: source.revision + 1 });
      if (branch.parentSessionId !== undefined) branch.parentSessionId = source.sessionId;
      delete branch.historyCheckpoints;
      // Messages appended after N turns follow reply N but precede the next player input.
      if (branch.commandMessages) {
        const throughReply = parentMessageId && !playerAnchor;
        branch.commandMessages = branch.commandMessages.filter(row => throughReply
          ? row.afterTurns < branch.turns.length : row.afterTurns <= branch.turns.length);
      }
      if (parentMessageId) branch.branchAnchor = { messageId: parentMessageId, role: playerAnchor ? 'user' : 'assistant',
        checkpoint: playerAnchor ? 'before' : index < 0 ? 'opening' : 'after',
        ...(playerAnchor ? { input: pendingAnchor?.text ?? source.turns[index].input } : {}) };
      if (before && index >= 0) branch.pendingInput = { turnId, text: source.turns[index].input };
      else if (includePending && source.pendingInput) branch.pendingInput = clone(source.pendingInput);
      retainBranchMessageData(branch);
      // Branch creation invalidates pending source work without changing its story or hard state.
      mutate(id, generationFence(source), () => {});
      return persist(branch);
    },
    // Explicit card-version changes keep the story and state, but advance its fence.
    previewCardVersion(id, { pack: inputNext, receipt }, expectedFence) {
      const session = read(id), next = normalizePack(inputNext);
      if (!matches(session, expectedFence)) throw failure('REVISION_STALE', '当前存档头已改变，请重新核对同步差异');
      if (Object.values(session.hostRequests ?? {}).some(row => row.state === 'accepted' && !row.reviewed) || session.turns.at(-1)?.settled === false || session.turns.at(-1)?.pendingArchive)
        throw failure('TURN_BUSY', '请等当前正文和结算完成后同步卡片');
      jsonData(receipt);
      if (next.id !== pack.id) throw failure('SAVE_INVALID', '同步不能更改存档作品身份');
      // Matching JSON shapes alone cannot turn a flat root into a template's private state (or vice versa).
      if (Boolean(pack.authorState?.namespaced) !== Boolean(next.authorState?.namespaced))
        throw failure('STATE_INVALID', '这两个版本的面板变量归属不同，无法直接同步。请保留原档，使用新版另开一局。');
      const candidate = clone(session), metadata = candidate.cardSync ?? { active: null, events: [], worldbooks: [] };
      for (const retained of [pack, next]) if (!metadata.worldbooks.some(row => row.version === retained.version))
        metadata.worldbooks.push({ version: retained.version, entryIds: (retained.stCompatibility?.worldbook.entries ?? retained.worldbook).map(row => row.id) });
      if (!candidate.cardSync) for (const turn of candidate.turns) turn.cardVersion = pack.version;
      const leaving = metadata.worldbooks.find(row => row.version === pack.version);
      if (!pack.stCompatibility && !leaving.entryIds.length) leaving.entryIds = pack.worldbook.map(row => row.id);
      retainLoreReferences(pack, candidate.turns, leaving);
      delete candidate.historyCheckpoints;
      const event = { ...clone(receipt), revision: session.revision + 1, fromVersion: pack.version, toVersion: next.version };
      metadata.events.push(event);
      metadata.active = receipt.operation === 'undo' ? null : { syncId: receipt.syncId, source: clone(receipt.source) };
      candidate.cardSync = metadata; candidate.packVersion = next.version; candidate.revision++;
      validateSave(next, candidate);
      return candidate;
    },
    switchCardVersion(id, change, expectedFence) {
      const candidate = this.previewCardVersion(id, change, expectedFence), next = normalizePack(change.pack);
      return persist(candidate, next);
    },
    commitHostRequest,
    hostRequest(id, requestId, record) {
      return detach(commitHostRequest(id, requestId, record));
    },
    acknowledgeClose(id, requestedRevision, expectedEpoch) {
      const session = read(id, expectedEpoch); session.closeReceipt = { requestedRevision: String(requestedRevision), confirmedRevision: session.revision };
      return persist(session);
    },
    invalidate(id) { return mutate(id, null, () => {}); },
  };
  return api;
}

import { editSessionBook, materializeSessionBook, prepareBookContentPatch } from './st-compat/session-worldbook.mjs';
import { projectHelperWorldbook } from './st-compat/bridge/helper-read-contract.mjs';
import { hash, randomUUID } from 'node:crypto';
import { applyRepair, captureVariables, checkRepairPatch, needsRepairGrant, repairTarget,
  restoreVariables, staleUndo, verifyRepairGrant } from './st-compat/variable-repair.mjs';
import { mappedSurfaceTemplate, mapParsedCleanRoomCard, parseCleanRoomCard, readLocalWorldbook } from './clean-room-card-mapper.mjs';
import { hasAuthoredCardEntryFields } from './local-worldbook.mjs';
import { isWorkshopSource, resolveCardRuntimeFamily } from './clean-room-runtime-family.mjs';
import { beforeIncompleteEventTag, onlyDisplayDecoration, workshopRegexRules } from './st-compat/regex/index.mjs';
import { createStStreamDisplay } from './st-compat/regex/stream-display.mjs';
import { applySessionUpdates, compileSessionUpdates, declaresLeafPaths, sessionUpdatePrompt, templateHistoryContent, templateNotice } from './st-compat/session-template-updates.mjs';
import { readLegacyTemplateExtension } from './legacy-template-namespace.mjs';
import { localizedSessionMirror } from './st-compat/session-template-mirror.mjs';
import { objectUpdateSource, singleObjectUpdates, deliveredObjectRule, currentObjectRule, directObjectTail } from './st-compat/session-object-updates.mjs';
import { mainModelObjectUpdates } from './st-compat/main-model-object-rule.mjs';
import { characterFilterReason, hasCharacterFilters, readCharacterFilterContext } from './st-compat/worldbook/character-filter.mjs';
import { assertStJson, applyStRegex, parseStVariableUpdate, selectStWorldbook, stMacros, stError, mergeStVariables,
  declaresMvuSubmit, mvuSubmitTool, applyMvuSubmission, applyMvuOperations } from './st-shell-semantics.mjs';
import { MVU_DELIVERY_V2, MVU_DELIVERY_INSTRUCTION, parseMvuDelivery } from './st-compat/mvu-delivery.mjs';
import { findUpdateMarkupBlocks, scanUpdateMarkup } from './st-compat/mvu-update-markup.mjs';
import { authorUpdateView } from './st-compat/author-update-view.mjs';
import { rebaseCardDomains, rebaseSettlement, recordCardWrite, recordSettlement, sameCardDomains,
  unavailableReplay } from './st-compat/settlement-replay.mjs';
import { classicMvuSetSource, stripVariableAnalysis, stripVariableCodeFence } from './st-compat/mvu-commands.mjs';
import { insertStWorldbook, hasCategoricalWorldbookGroups, normalizeCategoricalWorldbook, stWorldbookGroup, estimateStTokens, worldbookRegexDepth } from './st-compat/worldbook/index.mjs';
import { buildSeededStWorldbookPrompt } from './st-compat/worldbook/seeded-selection.mjs';
import { conditionalPromptEntry, preprocessingPromptBody, privatePromptBody, scopePrivateTemplate } from './st-compat/worldbook/prompt-decorators.mjs';
import { recoverWorldbookText } from './st-compat/worldbook/ejs-recovery.mjs';
import { worldInfoFields } from './st-compat/worldbook/ejs-world-info.mjs';
import { declaredStPanelResources } from './st-panel-declarations.mjs';
import { diagnoseRemoteScripts } from './st-compat/remote-script-diagnostics.mjs';
import { tokenizer } from './st-compat/vendor/acorn.mjs';
import { parseLegacyWorkshopUpdate, renderLegacyWorkshopPanels } from './st-compat/legacy-workshop-card/index.mjs';
import { adaptDeclarativeWorldbookPositions } from './st-compat/declarative-worldbook-positions.mjs';
import { parseCardInitVariables, parseOpeningInitVariables, renderCardMarkdown } from './st-compat/card-formats.mjs';
import { bindOpeningInitials, embeddedOpeningSeeds, openingInitial } from './st-compat/embedded-opening-state.mjs';
import { escapeDisplayHtml, escapeUnconsumedBlocks, hideProtocolBlocksOnly, consumeStatusBlocks, hideSystemControlLines, panelSourceGuard, stPublicSource, stReasoningOnly } from './play-display-regex.mjs';
import { authorAssetSpans, openingNameFields, declaredRemoteDocuments, htmlAuthorPanelFences, removeDeclaredTopPanelCopies, splitSurvivingHtmlAuthorPanels, composeAuthorPanelDocuments, hasVisibleAuthorContent, visibleAuthorText } from './html-author-panels.mjs';
import { parseDisplayDocument, parseDisplayStylesheet } from './st-compat/vendor/display-parsers.mjs';
import { collectOriginalCardUi } from '../agent-tavern-runtime/original-card-ui.mjs';
import { messageVariableMacros } from './st-compat/message-variable-macros.mjs';
import { importedOverlayDefaults } from './external-chat-migration/swipe-overlay.mjs';
import { projectStPromptReads, stClockMacros } from './st-compat/macros.mjs';
import { externalPromptReads, externalRuleTemplates } from './st-compat/external-template-source.mjs';
import { rollLegacyWorkshopDice } from './st-compat/legacy-workshop-card/dice.mjs';
import { compileScriptCapabilities, prepareRollPool, promptDigest, rollPoolEntries } from './st-compat/script-capabilities.mjs';
import { compilePanelApps, panelStageAppId } from './st-compat/stage-app-compiler.mjs';
import { runScriptUpdate } from './st-compat/script-updater.mjs';
import { compileMvuHelpers, hasClassicStMvuCore, runMvuSubscribers } from './st-compat/mvu-helpers.mjs';
import { compileMvuProtocolGrant, createMvuProtocolRuntime, buildMvuData, stageMvuRegistration, validateMvuState, validateMvuSnapshot } from './st-compat/mvu-protocol.mjs';
import { editStState } from './st-compat/state-edit.mjs';
import { templateStatePatch } from './st-compat/template-state-patch.mjs';
import { compileAuthorStateMap, applyAuthorStateDiff } from './st-compat/author-state-map.mjs';
import { buildSettingSources, settingEnabled, SETTING_BOUNDARY_INSTRUCTION, provisionalForPrompt } from '../publication-guard/setting.mjs';
import { guardStSetting, guardStDisplayText } from './st-setting-publication.mjs';
import { compileSlashCommandGrant, parseStSlashCommand, assertSlashCommandGrant } from './st-compat/slash-commands.mjs';
import { compileCardUiDeclaration } from './st-compat/card-ui-declaration.mjs';
import { isDeepStrictEqual } from 'node:util';
import { applyChatMessageUpdates } from './st-compat/chat-message-updates.mjs';
import { stPresetOptions, stPresetPromptContent, stActiveWorldbookSettings, assembleStPreset } from './st-preset-options.mjs';
import { projectPresetVariables } from './st-compat/preset-variable-prompts.mjs';

const clone = value => structuredClone(value);
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const normalizeKeyList = value => Array.isArray(value)
  ? [...value]
  : typeof value === 'string' && value.trim()
    ? value.split(',').map(part => part.trim()).filter(Boolean)
    : [];
// Only the original document may own a scripted opening. In particular a
// message edit, regex capture or arbitrary identity expansion is not a grant.
function literalOpening(source, content, user) {
  if (typeof source !== 'string') return false;
  if (source === content) return true;
  if (!/^[\p{L}\p{N} ]{1,80}$/u.test(user) || source.replaceAll('{{user}}', user) !== content) return false;
  const offsets = new Set([...source.matchAll(/\{\{user\}\}/g)].map(m => m.index));
  for (const { start, end } of authorAssetSpans(source)) {
    const code = source.slice(start, end), head = /^<script\b[^>]*>/i.exec(code);
    if (!head || !code.includes('{{user}}')) continue;
    try {
      for (const token of tokenizer(code.slice(head[0].length).replace(/<\/script\s*>$/i, ''), { ecmaVersion: 'latest' })) {
        if (token.type.label !== 'string') continue;
        const base = start + head[0].length;
        for (const offset of offsets) if (offset > base + token.start && offset + 8 < base + token.end) offsets.delete(offset);
      }
    } catch { return false; }
  }
  if (offsets.size && /<input\b/i.test(source)) {
    for (const page of htmlAuthorPanelFences(source)) {
      const start = page.start + page.html.indexOf(page.document);
      const fields = openingNameFields(page.document, panelSourceGuard, parseDisplayDocument, parseDisplayStylesheet);
      for (const at of fields) offsets.delete(start + at);
    }
  }
  return !offsets.size;
}

// A protected script marker identifies a particular original page, not
// adjacent prose or another occurrence of the same display rule.
function openingDocuments(before, after, assets, pages) {
  if (!assets.some(a => /^<script\b/i.test(a.source))) return [];
  const excluded = panelSourceGuard(before), hidden = panelSourceGuard(after);
  const documents = htmlAuthorPanelFences(after), sources = [];
  const visible = (text, doc) => !text.includes('\uE002') &&
    visibleAuthorText(text.slice(0, doc.start) + '\uE002' + text.slice(doc.end)).includes('\uE002');
  for (const doc of pages) {
    if (!/^\s*(?:<!doctype\s+html\b[^>]*>\s*)?<html\b/i.test(doc.document) || excluded(doc.start, doc.end) || !visible(before, doc)) continue;
    const owned = assets.filter(a => doc.document.includes(a.assetMarker));
    if (!owned.some(a => /^<script\b/i.test(a.source)) ||
        owned.some(a => after.indexOf(a.assetMarker) !== after.lastIndexOf(a.assetMarker))) continue;
    const panel = documents.find(p => (p.document === doc.document || p.document === doc.displayed) &&
      owned.every(a => p.document.includes(a.assetMarker)));
    if (panel && visible(after, panel) && !hidden(panel.start, panel.end) && !/<script\b/i.test(panel.document))
      sources.push({ start: panel.start, end: panel.end, sourceEntryId: 'opening' });
  }
  return sources;
}

// A whole-document replacement can move the only prose into an iframe's
// data payload. Mirror only a public, literal narrative field that survived
// that replacement. Never interpret its contents as Markdown or author HTML.
function panelNarrative({ content: original, variableUpdate }, panels, html, trace) {
  const remainder = visibleAuthorText(html).replace(/^```\s*/, '');
  if (remainder && !trace.some(({ matches }) => matches.some(m =>
    m.updateReceipt && m.replacement && visibleAuthorText(m.replacement) === remainder))) return html;
  const fields = [...original.matchAll(/<(mainText|narrative)>([^<>]+)<\/\1>/gi)];
  if (fields.length !== 1) return html;
  const [field] = fields, body = field[2].trim();
  if (!body || panelSourceGuard(original)(field.index, field.index + field[0].length)) return html;
  const inScript = panels.some(part => {
    const index = part.html.indexOf(field[0]);
    return index >= 0 && authorAssetSpans(part.html).some(({ start, end }) =>
      start < index && end >= index + field[0].length && /^<script\b/i.test(part.html.slice(start, start + 9)));
  });
  if (!inScript) return html;
  const marker = '\uE000NARRATIVE\uE001';
  if (original.includes(marker) || !visibleAuthorText(original.replace(field[0], marker)).includes(marker)) return html;
  const plain = hideSystemControlLines(body).trim();
  if (!plain) return html;
  // A syntactic match does not prove that settlement succeeded. The shell
  // already presents the authoritative failure receipt separately.
  const receipt = variableUpdate && variableUpdate.status !== 'applied' ? '' : html.replace(/^<p>```/, '<p>');
  return `<p>${escapeDisplayHtml(plain).replace(/\r?\n/g, '<br>')}</p>` + receipt;
}
function expandIdentityMacrosOutsideCode(text, macros) {
  const source = String(text ?? '');
  if (!/\{\{\s*(?:user|char)\s*\}\}|<(?:user|char|bot)>/i.test(source)) return source;
  const resolve = key => {
    if (!Object.hasOwn(macros, key)) return null;
    const value = typeof macros[key] === 'function' ? macros[key]() : macros[key];
    return value == null ? null : String(value);
  };
  const replaceChunk = chunk => chunk
    .replace(/\{\{\s*(user|char)\s*\}\}/gi, (whole, name) => resolve(name.toLowerCase()) ?? whole)
    .replace(/<(user|char|bot)>/gi, (whole, tag) => resolve(tag.toLowerCase() === 'user' ? 'user' : 'char') ?? whole);
  const codePattern = /(^|\r?\n)(`{3,})[^\r\n]*\r?\n[\s\S]*?\r?\n\2[ \t]*(?=\r?\n|$)|`[^`\r\n]+`/g;
  let out = '', cursor = 0;
  for (const match of source.matchAll(codePattern)) {
    if (match.index > cursor) out += replaceChunk(source.slice(cursor, match.index));
    out += match[0];
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length) out += replaceChunk(source.slice(cursor));
  return out;
}

export function validateStSessionTitle(title) {
  if (typeof title !== 'string' || !title.trim() || /[\x00-\x1f\x7f]/.test(title))
    throw stError('SESSION_TITLE_INVALID', '存档标题须为不含控制字符的非空文本');
  return title.trim();
}

// Older settlement checkpoints mirror the branch that originally wrote the
// turn. Those mirrors are export evidence, never the current save's identity.
const turnFields = ({ messages, revision, bookEditions, title, forkOrigin, parentSessionId, ...value }) => value;
const historyCheckpoint = snapshot => clone(turnFields(snapshot));

/** 不带书版本表的楼层前缀；旧存档沿用重生成所用的轮前检查点。 */
function snapshotPrefix(snapshot, messageId) {
  const index = snapshot.messages.findIndex(row => row.id === messageId);
  if (index < 0) throw stError('TURN_NOT_FOUND', '当前会话没有该楼层');
  const message = snapshot.messages[index];
  const next = snapshot.messages.slice(index + 1).find(row => row.settlementCheckpoint);
  const point = message.historyCheckpoint ?? next?.settlementCheckpoint ?? (index === snapshot.messages.length - 1 ? historyCheckpoint(snapshot) : undefined);
  if (!point) throw stError('ST_HISTORY_CHECKPOINT_REQUIRED', '该旧存档缺少楼层回放检查点，无法安全回退');
  const result = { ...historyCheckpoint(point), revision: snapshot.revision, messages: clone(snapshot.messages.slice(0, index + 1)) };
  const data = result.messages.findLast(row => row.data?.stat_data)?.data;
  if (data) result.state = clone(data.stat_data);
  if (result.mvuProtocol && !result.messages.at(-1).data?.stat_data)
    result.messages.at(-1).data = buildMvuData(result.state, result.state, result.mvuProtocol.registration, data?.initialized_lorebooks ?? {});
  for (const key of ['title', 'forkOrigin', 'parentSessionId']) if (Object.hasOwn(snapshot, key)) result[key] = clone(snapshot[key]);
  return result;
}

function swipeTarget(snapshot, messageId) {
  const index = snapshot.messages.findIndex(row => row.id === messageId && row.role === 'assistant');
  if (index < 0) throw stError('TURN_NOT_FOUND', '没有该已提交助手楼');
  const row = snapshot.messages[index];
  return { row, index, activeId: row.swipe_id ?? 0, texts: row.swipes ?? [row.content] };
}
function swipePoint(row, id) {
  return id === (row.swipe_id ?? 0) ? row.historyCheckpoint : row.swipe_info?.[id]?.extra?.historyCheckpoint;
}
// A single reply has no variables array until it first becomes a swipe group.
function swipeData(row, id) {
  return id === (row.swipe_id ?? 0) ? row.data : row.variables?.[id];
}
function usablePoint(point, data, snapshot) {
  return !!point?.state && typeof point.state === 'object' && !Array.isArray(point.state) &&
    (!data?.stat_data || isDeepStrictEqual(data.stat_data, point.state)) &&
    (point.bookHead === undefined || !!snapshot.bookEditions?.[point.bookHead]);
}
// The target of a switch is the old slot, before a helper's edits to
// swipes_data or swipes_info. First visits to openings and new slots differ.
function pointBeforeSwitch(row, id, snapshot) {
  const point = swipePoint(row, id);
  if (row.id !== 'opening' && row.settlementCheckpoint && id !== (row.swipe_id ?? 0) && id < row.swipes?.length &&
      !usablePoint(point, row.variables?.[id], snapshot))
    throw stError('ST_HISTORY_CHECKPOINT_REQUIRED', '该候选缺少完整结算检查点');
  return point;
}
// A D9 import is a saved conversation, not a fresh card opening. A missing
// slot can inherit the account, never a new settlement or a fork point.
function importedSwipeError() {
  return stError('ST_HISTORY_CHECKPOINT_REQUIRED', '无法核对迁入时的候选及状态来源，请保留原稿');
}
function selectImportedSwipe(snapshot, scope, proof, candidate, targetId) {
  const row = snapshot.messages.at(-1);
  const record = value => value != null && typeof value === 'object' && !Array.isArray(value);
  if (proof?.version !== 1 || proof.invalid !== undefined || !record(proof.source) ||
      scope.runtimeId !== 'sillytavern' || proof.work !== scope.workId ||
      proof.target !== scope.sessionId || proof.target !== scope.branchId ||
      proof.messageId !== row.id || proof.floor !== snapshot.messages.length || proof.revision !== snapshot.revision ||
      row.role !== 'assistant' || !Array.isArray(row.swipes) || row.swipes.length < 2 || proof.count !== row.swipes.length ||
      !Number.isSafeInteger(proof.selected) || proof.selected !== row.swipe_id || row.swipes[proof.selected] !== row.content ||
      typeof row.swipes[targetId] !== 'string' || row.variables != null && !Array.isArray(row.variables) ||
      !Array.isArray(row.swipe_info) || row.swipe_info.length !== proof.count ||
      row.historyCheckpoint || row.settlementCheckpoint || row.swipe_info.some(slot => slot?.extra?.historyCheckpoint) ||
      !Array.isArray(proof.missing)) throw importedSwipeError();
  const { base, missing, count, selected } = proof;
  const shared = base?.kind === 'shared';
  let fallback;
  if (missing.length) {
    if (!record(base)) throw importedSwipeError();
    fallback = base.state;
    if (!shared) {
      const prior = snapshot.messages.findLast((item, i) => i < proof.floor - 1 && item.data?.stat_data != null);
      if (prior) {
        if (base.kind !== 'message' || snapshot.messages[base.floor - 1] !== prior || !Number.isSafeInteger(base.floor) ||
            !isDeepStrictEqual(prior.stat_data, prior.data.stat_data)) throw importedSwipeError();
        fallback = prior.data.stat_data;
      } else if (!['chat-metadata', 'target-initial'].includes(base.kind)) throw importedSwipeError();
    }
    if (!record(fallback)) throw importedSwipeError();
  } else if (Object.hasOwn(proof, 'base')) throw importedSwipeError();
  // Only these two per-swipe sources survive D9 projection. The inspector
  // refuses an overlay that would need a filtered field to undo it.
  const unselectedState = i => {
    const info = row.swipe_info[i];
    return Object.hasOwn(info?.variables ?? {}, 'stat_data') ? info.variables.stat_data : info?.extra?.stat_data;
  };
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const value = row.variables?.[i]?.stat_data;
    if (missing[cursor] === i) {
      if (shared ? !isDeepStrictEqual(value, i === selected ? fallback : unselectedState(i)) : value != null)
        throw importedSwipeError();
      cursor++;
    } else if (!record(value)) throw importedSwipeError();
  }
  if (cursor !== missing.length) throw importedSwipeError();

  const { overlay } = proof;
  const defaults = importedOverlayDefaults(row, overlay, importedSwipeError);
  const dataFor = i => {
    const slot = row.variables?.[i] ?? undefined;
    const covered = shared && missing.includes(i);
    if (!overlay && !covered) return slot;
    const lower = {};
    for (const [key, { value, slots }] of defaults) if (slots.includes(i)) lower[key] = value;
    return { ...lower, ...slot, ...overlay?.variables, ...(covered && { stat_data: fallback }) };
  };
  const current = dataFor(selected);
  if (!isDeepStrictEqual(current, row.data) || !isDeepStrictEqual(row.stat_data, current?.stat_data ?? undefined) ||
      overlay && !isDeepStrictEqual(current, row.variables?.[selected]) ||
      !isDeepStrictEqual(snapshot.state, current?.stat_data ?? fallback)) throw importedSwipeError();
  const data = dataFor(targetId), next = clone(row);
  const restoreState = shared && missing.includes(selected);
  if (selected !== targetId && (overlay || restoreState)) {
    const prior = next.variables[selected], local = row.swipe_info[selected]?.variables;
    for (const [key, { slots }] of defaults) if (slots.includes(selected)) delete prior[key];
    for (const key of Object.keys(overlay?.variables ?? {})) {
      if (Object.hasOwn(local ?? {}, key)) prior[key] = clone(local[key]);
      else delete prior[key];
    }
    if (restoreState) {
      const original = unselectedState(selected);
      if (original !== undefined) prior.stat_data = clone(original);
      else delete prior.stat_data;
    }
    if (!Object.keys(prior).length && !local) next.variables[selected] = null;
  }
  next.swipe_id = targetId;
  next.content = row.swipes[targetId];
  if (data) next.data = clone(data); else delete next.data;
  if (data?.stat_data != null) next.stat_data = clone(data.stat_data); else delete next.stat_data;
  if (overlay || shared && missing.includes(targetId)) {
    // Match stRecord's active row overlay. Keep the original swipe_info and
    // the private missing list: an overlay is not an independent snapshot.
    next.variables ??= [];
    while (next.variables.length < targetId) next.variables.push(null);
    next.variables[targetId] = clone(data);
    if (overlay?.variables && next.variables.length === selected + 1 && next.variables[selected] === null) {
      // An unindexed source starts with []. Only a materialized detail object
      // (including {}) or the newly active slot could extend that table.
      next.variables.length = next.variables.findLastIndex(slot => slot != null) + 1;
    }
  }
  candidate.messages[proof.floor - 1] = next;
  candidate.state = clone(data?.stat_data ?? fallback);
}

/** 从已打开会话或原档另存都只带出该分支能够恢复的书版本。 */
export function stSnapshotAtMessage(snapshot, messageId, { importedSwipe } = {}) {
  const branch = snapshotPrefix(snapshot, messageId);
  // A complete copy has a live account even when the imported reply has no
  // slot value. An earlier swipe may have changed since that account was read.
  const last = snapshot.messages.at(-1);
  if (importedSwipe?.version === 1 && importedSwipe.messageId === messageId &&
      last.id === messageId && !last.historyCheckpoint) branch.state = clone(snapshot.state);
  if (!snapshot.bookEditions) return branch;
  const used = new Set();
  const keep = point => { if (point?.bookHead !== undefined) used.add(String(point.bookHead)); };
  keep(branch);
  for (const row of branch.messages) {
    keep(row.historyCheckpoint); keep(row.settlementCheckpoint);
    for (const slot of row.swipe_info ?? []) keep(slot?.extra?.historyCheckpoint);
  }
  branch.bookEditions = clone(Object.fromEntries(Object.entries(snapshot.bookEditions).filter(([key]) => used.has(key))));
  return branch;
}

// 重放作者变量更新之外的显式编辑。数组整体替换，对象保留成员增删改。
function applyRecordedEdits(before, after, target) {
  if (isDeepStrictEqual(before, after)) return clone(target);
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!object(before) || !object(after) || !object(target)) return clone(after);
  const result = clone(target);
  for (const key of Object.keys(before)) if (!Object.hasOwn(after, key)) delete result[key];
  for (const key of Object.keys(after)) {
    if (!Object.hasOwn(before, key)) Object.defineProperty(result, key, { value: clone(after[key]), enumerable: true, writable: true, configurable: true });
    else if (!isDeepStrictEqual(before[key], after[key])) result[key] = applyRecordedEdits(before[key], after[key], result[key]);
  }
  return result;
}

const inlineSyntaxFailure = code => code === 'ST_VARIABLE_PARSE' || code === 'ST_MVU_SYNTAX';

// Preserve the original message for the editor, author display rules and repair.
// An unapplied (or superseded) inline payload is not a writer example.
function inlineUpdateHistory(row, text) {
  const receipt = row.variableUpdate;
  if (row.role !== 'assistant' || !row.settlementCheckpoint || !receipt) return text;
  const failed = receipt.status === 'failed' && Array.isArray(receipt.issues) && receipt.issues.some(inlineSyntaxFailure);
  if (!failed && !receipt.repair) return text;
  const blocks = [...findUpdateMarkupBlocks(text, 'update'), ...findUpdateMarkupBlocks(text, 'patch')]
    .sort((a, b) => a.start - b.start);
  let offset = 0, prose = '';
  for (const block of blocks) {
    if (!block.closed || block.start < offset) continue;
    prose += text.slice(offset, block.start);
    offset = block.end;
  }
  prose += text.slice(offset);
  return failed ? prose + '\n[本楼有变量更新未生效。以当前存档状态为准，不要重复结算。]' : prose;
}

function requiresUiUpdateThisTurn(request) {
  return request.messages.some(message => {
    if (message.role !== 'system' || !['worldbook', 'post_history_instructions', 'card', 'description', 'personality', 'scenario'].includes(message.kind)) return false;
    const rule = message.content;
    if (!rule.includes('ui_template_updates')) return false;
    const perReply = /每(?:一)?(?:轮|回合|条(?:实际)?回复)|每次(?:实际)?回复/u;
    if (/(?:不必|无需|不用|不要求|不强制)[^。\n]{0,16}每(?:一)?(?:轮|回合|条(?:实际)?回复)|每(?:一)?(?:轮|回合|条(?:实际)?回复)[^。\n]{0,16}(?:可选|无需|不必)/u.test(rule)) return false;
    const mandatory = /(?:必须|都要|都须|都必须|均须)[^。\n]{0,48}(?:输出|提交)|每(?:一)?(?:轮|回合|条(?:实际)?回复)[^。\n]{0,32}都(?:输出|提交)/u;
    return perReply.test(rule) && mandatory.test(rule);
  });
}

/** Optional shared DSH foundation; card semantics still run in createStShellSession. */
export function createStShellGenerationAdapter({ model, dshRuntime = 'off', onDshSession } = {}) {
  if (typeof model?.generate !== 'function' || !['on', 'off'].includes(dshRuntime))
    throw stError('ST_SESSION_BINDING', '须连接模型边界，dshRuntime 需要 on 或 off');
  if (dshRuntime === 'off') return model;
  return Object.freeze({ async generate(request) {
    const { generateStWithDsh } = await import('../agent-tavern-runtime/dsh-runtime/adapter.mjs');
    return generateStWithDsh({ generate: value => model.generate(value), onDshSession }, request);
  } });
}

export function compileStShellWorldbook(input, { categoricalGroups = true } = {}) {
  const parsed = parseCleanRoomCard(input), source = parsed.original.data ?? parsed.original.character ?? parsed.original;
  const book = readLocalWorldbook(source) ?? source.character_book ??
    mapParsedCleanRoomCard(parsed, { includeUnmappedOriginal: false }).card.data.character_book ?? { entries: [] };
  return compileBook(book, source, categoricalGroups);
}

// compileBook normalizes native key aliases in place. Remember the authored
// omission first: equal normalized rows need not have the same ST default.
const omittedCardEnabled = new WeakSet();
function compileBook(original, source, categoricalGroups, { copy = false } = {}) {
  const book = copy ? clone(original) : original;
  if (book.entries && !Array.isArray(book.entries) && typeof book.entries === 'object') book.entries = Object.values(book.entries);
  if (Array.isArray(book.entries)) {
    // Only this direct clone still has a one-to-one relationship with the
    // expanded rows. A later edition or overlay must carry its own evidence.
    const authored = copy && Array.isArray(original.entries) ? original.entries : book.entries;
    for (const [index, entry] of book.entries.entries()) {
      if (!entry || typeof entry !== 'object') continue;
      if (!Object.hasOwn(entry, 'enabled') && hasAuthoredCardEntryFields(authored[index])) omittedCardEnabled.add(entry);
      if (entry.keys == null && entry.key != null) entry.keys = normalizeKeyList(entry.key);
      if (entry.secondary_keys == null && entry.keysecondary != null) entry.secondary_keys = normalizeKeyList(entry.keysecondary);
    }
  }
  if (categoricalGroups) normalizeCategoricalWorldbook(book, source);
  return freeze(book);
}

function authorScriptsEnabled(declaration) {
  if (declaration !== undefined && (!declaration || declaration.kind !== 'html-click-callback' || typeof declaration.enabled !== 'boolean' ||
    Object.keys(declaration).some(key => !['kind', 'enabled'].includes(key))))
    throw stError('ST_AUTHOR_SCRIPT_DECLARATION', '作者脚本须声明 html-click-callback 类型与 enabled 布尔值');
  return declaration?.enabled === true;
}

// A later display pass may style labels inside a complete opening. Never infer
// an executable source from that final HTML, from an ID alone, or from a later turn.
function workshopOpening(compiled, rules, applied, panel) {
  const first = applied.trace?.[0], match = first?.matches?.[0];
  if (!match || first.matches.length !== 1 || match.start !== 0 || match.end !== applied.sourceText.length ||
      !first.ruleId || panel.sourceEntryId !== first.ruleId || panel.html !== applied.text ||
      !compiled.original || !isWorkshopSource(compiled.original)) return false;
  const rule = rules[first.ruleIndex], literal = rule?.replaceString;
  return compiled.rules.includes(rule) && rule.id === first.ruleId && rules.filter(r => r.id === rule.id).length === 1 &&
    match.replacement === literal && /\bonclick\s*=/i.test(literal) && /\beval\b/.test(literal) && /\bdecodeURIComponent\s*\(/.test(literal) &&
    !/\{\{|<%|<(?:user|char|bot)>|\$[\d&`'$<]/i.test(literal);
}

// In a skin set, a disabled sibling must not redefine the active state or take
// part in settlement. A display placeholder alone is never a write contract.
function sharedFooterSkin(rows) {
  const enabled = rows.filter(row => row?.enabled === true && !row.disabled);
  if (enabled.length !== 1) return;
  const [active] = enabled;
  const { initialVariableState: initial, variableSchema: schema } = active;
  if (!initial || typeof initial !== 'object' || Array.isArray(initial) ||
      !schema || typeof schema !== 'object' || Array.isArray(schema) ||
      Object.keys(initial).length !== Object.keys(schema).length ||
      !Object.entries(initial).every(([key, value]) => typeof value === 'string' && Object.hasOwn(schema, key) &&
        typeof schema[key] === 'string' && schema[key].trim())) return;
  const ids = new Set();
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id) ||
        (row !== active && row.enabled !== false) || row.scope !== 'character' || row.placement !== 'bottom' ||
        row.updateMode !== 'merge' || !isDeepStrictEqual(row.initialVariableState, initial) ||
        !isDeepStrictEqual(row.variableSchema, schema)) return;
    ids.add(row.id);
  }
  return active;
}

// Only an unambiguous character-level declaration owns the session footer.
// Never infer that ownership from a repeated regex hit or a matching template ID.
function sessionFooter(source, submitDeclared, surfaces, entries) {
  const primary = source.uiTemplates !== undefined || source.ui_templates !== undefined;
  const legacy = readLegacyTemplateExtension(source.extensions);
  const rows = primary ? source.uiTemplates ?? source.ui_templates : legacy;
  if (!Array.isArray(rows) || !rows.length) return;
  let containers = 0, localized = false;
  for (const container of [source, source.extensions]) for (const [key, value] of Object.entries(container ?? {})) {
    if (key !== 'uiTemplates' && !/(?:^|_)ui_templates$/.test(key)) continue;
    containers++;
    if (value !== rows && Array.isArray(value) && (!primary || !isDeepStrictEqual(value, rows))) {
      if (!primary || value !== legacy || !localizedSessionMirror(rows, legacy)) return;
      localized = true;
    }
  }
  if (localized && containers !== 2) return;
  const skins = rows.length > 1;
  const row = skins ? primary && sharedFooterSkin(rows) : rows[0];
  if (!row || row.enabled === false || row.disabled || row.scope !== 'character' || row.placement !== 'bottom' ||
      row.updateMode !== 'merge' || typeof row.id !== 'string' || !row.id.trim() || row.id === 'original-opening' ||
      !row.initialVariableState || typeof row.initialVariableState !== 'object' || Array.isArray(row.initialVariableState) ||
      !Object.keys(row.initialVariableState).length || typeof row.htmlTemplate !== 'string' || !row.htmlTemplate.trim()) return;
  const fallbackRules = new Set();
  if (surfaces.length) {
    // The checks above established which mirrors are equal. Only the same
    // active item in those containers can own the mapper's passive views.
    const at = rows.indexOf(row);
    const owners = new Set([row]);
    if (primary) for (const mirror of [source.uiTemplates, source.ui_templates, legacy]) {
      if (Array.isArray(mirror)) owners.add(mirror[at]);
    }
    for (const surface of surfaces) {
      const origin = mappedSurfaceTemplate(surface);
      if (!origin || !owners.has(origin.template)) return;
      fallbackRules.add(origin.rule);
    }
  }
  const [declaration] = collectOriginalCardUi({ uiTemplates: rows });
  if (typeof declaration.title === 'string' && Number.isFinite(declaration.order) &&
      [declaration.html, declaration.css, declaration.script].every(value => typeof value === 'string' && !value.includes('<%'))) {
    // The container check above already rejected divergent mirrors. A display
    // binding alone is not an author declaration of the update protocol.
    if (!submitDeclared && primary && !skins && Array.isArray(legacy) && row.enabled === true &&
        typeof row.variableSchema === 'string' && row.variableSchema.trim())
      return { declaration, fallbackRules, updateSource: row, updateInstructions: row.updateInstructions };
    if (!submitDeclared && primary && !skins && containers === 2 && Array.isArray(legacy) && row.enabled === true &&
        row.variableSchema && typeof row.variableSchema === 'object' && !Array.isArray(row.variableSchema)) {
      const objectRule = objectUpdateSource(row, entries);
      if (objectRule) return { declaration, fallbackRules, updateSource: row, updateInstructions: row.updateInstructions, objectRule };
    }
    if (skins || !primary || declaresLeafPaths(row)) return { declaration, fallbackRules, updateSource: row };
    if (!submitDeclared && row.enabled === true && containers === 1) {
      if (isDeepStrictEqual(row.extensions?.rph_session_updates, { version: 1, format: 'direct' }))
        return { declaration, fallbackRules, updateSource: row, explicitDirect: true };
      if (!Object.hasOwn(row.extensions ?? {}, 'rph_session_updates')) {
        const single = singleObjectUpdates(row, entries);
        if (single) return { declaration, fallbackRules, ...single };
      }
    }
    if (!surfaces.length) return { declaration };
  }
}

// Message panels use declaration order, not the footer skin order or a title lookup.
function messageTemplate(original) {
  const source = original?.data ?? original?.character ?? original;
  for (const [index, container] of [source, source?.extensions].entries()) {
    for (const [key, rows] of Object.entries(container ?? {})) {
      if ((key !== 'uiTemplates' && !/(?:^|_)ui_templates$/.test(key)) || !Array.isArray(rows)) continue;
      const at = rows.findIndex(row => row?.enabled !== false && !row?.disabled && (row?.htmlTemplate ?? row?.html));
      if (at !== -1) return { template: rows[at], index, key, at };
    }
  }
}

// The mapper flattens template roots in order. Keep its original state for
// historical definition reads; only the creation of a new snapshot uses these overrides.
function messageInitialRoots(original, mappedState) {
  const template = messageTemplate(original)?.template;
  if (!template) return;
  const field = ['initialVariableState', 'variableState', 'variables'].find(key => Object.hasOwn(template, key));
  const initial = field && template[field];
  if (!initial || typeof initial !== 'object' || Array.isArray(initial)) return;
  const conflicts = Object.entries(initial).filter(([key, value]) =>
    Object.hasOwn(mappedState, key) && !isDeepStrictEqual(mappedState[key], value));
  if (conflicts.length) return Object.fromEntries(conflicts);
}

// The generic mapper retains this ST-only field in the original, not in mapped extensions.
export function mapStShellDefinition(parsed, options = {}) {
  return shellDefinition(parsed, mapParsedCleanRoomCard(parsed), options);
}

function shellDefinition(parsed, mapped, { authorState, refreshOf } = {}) {
  const source = parsed.original.data ?? parsed.original.character ?? parsed.original;
  if (source.extensions?.depth_prompt) mapped.card.data.extensions.depth_prompt = clone(source.extensions.depth_prompt);
  const originalBook = mapped.originalWorldbook ?? source.character_book;
  const rawBookEntries = Array.isArray(originalBook?.entries) ? originalBook.entries : Object.values(originalBook?.entries ?? {});
  const submitDeclared = rawBookEntries.some(declaresMvuSubmit);
  const footer = !authorState && sessionFooter(source, submitDeclared, mapped.mappedCustomUiSurfaces, rawBookEntries);
  // A definition refresh replaces display rules, not the opened session's
  // template or write contract. Keep the portable mapping intact in both cases.
  const rules = mapped.card.data.extensions.regex_scripts;
  const inUse = footer?.fallbackRules?.size && (!refreshOf || isDeepStrictEqual(refreshOf.sessionTemplate, footer.declaration));
  return { ...mapped, originalBook, rawBookEntries, submitDeclared, footer,
    rules: inUse ? rules.filter(rule => !footer.fallbackRules.has(rule)) : rules };
}

function openingChoices(data) {
  const choices = [];
  if (data?.first_mes) choices.push({ text: data.first_mes, path: 'first_mes' });
  if (Array.isArray(data?.alternate_greetings)) data.alternate_greetings.forEach((text, i) => {
    if (typeof text === 'string') choices.push({ text, path: 'alternate_greetings.' + i });
  });
  return choices;
}

// Executable panels and their dependencies must match the original, not an edited swipe.
export function stOpeningSource(compiled, index = 0) {
  return openingChoices(compiled.original?.data ?? compiled.original?.character ?? compiled.original)[index];
}

export function compileStShellCard({ input, family, cardUi, authorScripts, authorState, slashCommands, publicationGuard, mvuProtocol, mvuSubmitUpdate, openingIndex = 0, tolerant = true } = {}) {
  const parsed = parseCleanRoomCard(input), source = parsed.original.data ?? parsed.original.character ?? parsed.original;
  if (resolveCardRuntimeFamily(parsed.original, { family }) !== 'st-card') throw stError('ST_CARD_FAMILY', '声明式卡必须使用独立干净室方言入口');
  const mapped = shellDefinition(parsed, mapParsedCleanRoomCard(parsed, { includeUnmappedOriginal: false }), { authorState });
  const { originalBook, rawBookEntries, submitDeclared, footer, rules } = mapped;
  const scriptEnabled = authorScriptsEnabled(authorScripts ?? source.extensions?.rph_author_scripts);
  // The mapper preserves opaque originals. Runtime semantics read the original ST book;
  // nonstandard positions must not be silently disabled by generic import adaptation.
  const dialect = source.extensions?.baseline_ai_update;
  const protocolGrant = compileMvuProtocolGrant(mvuProtocol);
  const declaredMvu = compileMvuHelpers(mapped.card.data.extensions.tavern_helper.scripts);
  const openingSource = Number.isSafeInteger(openingIndex) ? openingChoices(source)[openingIndex]?.text ?? '' : '';
  const { reports: scriptDiagnostics, stageApps } = compileScriptCapabilities(mapped.card.data.extensions.tavern_helper.scripts,
    declaredMvu, openingSource);
  const poolEntries = rollPoolEntries(rawBookEntries);
  const worldbookMvuCore = !declaredMvu.core && rawBookEntries.some(row =>
    row?.enabled !== false && !row?.disable && !row?.disabled &&
    /<UpdateVariable\b/i.test(String(row?.content ?? '')) &&
    (/(?:\b_\.(?:set|assign|add|remove)\s*\(|<JSONPatch\b)/i.test(String(row?.content ?? ''))));
  // MVU Beta JSONPatch 沿用已登记的 MagVarUpdate 逐操作提交语义；调用方可显式选择严格模式。
  const mvu = { ...(protocolGrant.enabled || worldbookMvuCore ? { ...declaredMvu, core: true, declaredCore: declaredMvu.core } : declaredMvu), tolerant };
  const sessionTemplate = footer?.declaration;
  const toolEnabled = submitDeclared && mvuSubmitUpdate?.enabled === true;
  if (toolEnabled && ![undefined, 1, 2].includes(mvuSubmitUpdate.version))
    throw stError('ST_MVU_DELIVERY_VERSION', '不支持的变量提交协议版本');
  if (toolEnabled && (mvu.core || dialect || footer?.updateSource))
    throw stError('ST_VARIABLE_DIALECT_CONFLICT', '不能同时启用多套状态提交协议');
  let initialState = clone(dialect?.initialState ?? mapped.card.data.extensions.clean_room_mapping.mvu.stat_data);
  let messageRoots = !sessionTemplate && !dialect && messageInitialRoots(parsed.original, initialState);
  const applyInitial = patch => {
    initialState = mergeStVariables(initialState, patch);
    if (messageRoots) {
      const overrides = Object.entries(patch).filter(([key]) => Object.hasOwn(messageRoots, key));
      if (overrides.length) messageRoots = mergeStVariables(messageRoots, Object.fromEntries(overrides));
    }
  };
  for (const container of [source, source.extensions]) {
    if (container?.initialVariableState !== undefined) applyInitial(container.initialVariableState);
    if (container?.initial_variable_state !== undefined) applyInitial(container.initial_variable_state);
  }
  const initVars = [];
  for (const row of rawBookEntries) {
    if (!/\[InitVar\]/i.test(row.comment ?? row.name ?? '')) continue;
    if (!mvu.core && !(toolEnabled && mvuSubmitUpdate.initializeDisabled === true) && (row.enabled === false || row.disable === true || row.disabled === true)) continue;
    try {
      const initial = parseCardInitVariables(row.content);
      applyInitial(initial);
      initVars.push(initial);
    } catch (cause) { throw Object.assign(stError('ST_INITVAR_PARSE', '初始化变量条目不是有效的 JSON 或 YAML 对象'), { cause }); }
  }
  assertStJson(initialState);
  if (messageRoots) assertStJson(messageRoots);
  const authorCallbackRuleIds = rules.filter(row => /\bonclick\s*=/i.test(row.replaceString ?? '')).map(row => row.id);
  const guardDeclaration = publicationGuard ?? source.extensions?.publicationGuard;
  let settingSources;
  if (settingEnabled({ publicationGuard: guardDeclaration })) {
    try { settingSources = buildSettingSources({ original: parsed.original, book: originalBook ?? mapped.card.data.character_book }); }
    catch (error) { settingSources = { status: 'failed', message: error.message }; }
  }
  // The parser and mapper already own the original and the mapped book. Only the
  // extensions need detaching from this mapping's in-memory template identities.
  const { data } = mapped.card;
  const card = { ...mapped.card, data: { ...data, extensions: clone(data.extensions) } };
  const embeddedSeeds = embeddedOpeningSeeds(parsed, openingChoices(data));
  // Only ordinary ST with an explicit classic import can interpret original
  // InitVar pairs. Neither the book-inferred core nor an SDK grant is proof.
  if (declaredMvu.core && initVars.length === 1 && !protocolGrant.enabled && !submitDeclared && !dialect &&
      !authorState && !footer && !messageRoots && !embeddedSeeds && !source.extensions?.embedded_character &&
      !data.extensions.clean_room_mapping.mvu.definitions.length && !messageTemplate(parsed.original) &&
      !mapped.agentAdaptationItems.some(item => item.kind === 'custom-script') &&
      ![source, source.extensions].some(item => item?.variableSchema !== undefined || item?.mvu?.schema !== undefined)) {
    const initial = classicMvuSetSource(declaredMvu, data.extensions.tavern_helper.scripts, scriptDiagnostics, initVars[0], initialState);
    if (initial) mvu.describedInit = initial;
  }
  // A main writer can own an update rule without owning the session footer.
  // Do not change the display source or grant a second state protocol.
  const updates = !mvu.core && !dialect && !protocolGrant.enabled && (footer ??
    (!authorState && !submitDeclared && !messageRoots && mainModelObjectUpdates(parsed.original, rawBookEntries)));
  return freeze({ contract: 'st-shell-card/v1', family: 'st-card', card, original: parsed.original,
    ...(embeddedSeeds && { embeddedSeeds }),
    authorState: compileAuthorStateMap(parsed.original, authorState),
    ...(submitDeclared && { mvuSubmitUpdate: { declared: true, enabled: toolEnabled,
      ...(toolEnabled && mvuSubmitUpdate.version === 2 && { version: 2 }) } }),
    ...(sessionTemplate ? { sessionTemplate } : {}),
    ...(messageRoots && { messageRoots: clone(messageRoots) }),
    ...(updates?.updateSource &&
      (!updates.objectRule?.single || isDeepStrictEqual(initialState, updates.updateSource.initialVariableState)) && {
      sessionUpdates: compileSessionUpdates(updates.updateSource, updates.updateInstructions, updates.explicitDirect, updates.objectRule),
    }),
    slashCommands: compileSlashCommandGrant(slashCommands ?? source.extensions?.rph_slash_commands),
    ...(guardDeclaration === undefined ? {} : { publicationGuard: clone(guardDeclaration) }), ...(settingSources ? { settingSources } : {}),
    book: compileBook(originalBook ?? mapped.card.data.character_book ?? { entries: [] }, source, true, { copy: true }),
    rules: clone(rules), authorCallbackRuleIds, initialState, dialect: dialect ? clone(dialect) : null,
    stageApps: [...stageApps, ...compilePanelApps(rules)],
    variableSchema: clone(dialect?.variableSchema ?? source.extensions?.variableSchema ?? {}), mvu, mvuProtocol: protocolGrant,
    surfaces: sessionTemplate ? [] : clone(mapped.mappedCustomUiSurfaces), adaptationItems: clone(mapped.agentAdaptationItems),
    cardUi: compileCardUiDeclaration(source, cardUi),
    authorScripts: { kind: 'html-click-callback', enabled: scriptEnabled,
      present: /<script\b|\bonclick\s*=/i.test(openingSource) || authorCallbackRuleIds.length > 0 },
    pendingRuntime: { helperScripts: mvu.pending.length, ...(scriptDiagnostics.length && { scriptDiagnostics }),
      ...diagnoseRemoteScripts(source, { ...mapped.card.data.extensions, regex_scripts: rules }),
      ...(poolEntries.length && { rollPool: { capability: 'script.rollPool', version: 1, entryIds: poolEntries } }),
      openingScript: /<script\b|\bon\w+\s*=/i.test(openingSource),
      uiScript: mapped.agentAdaptationItems.some(row => /ui|script/.test(row.kind)) } });
}

/** One host owner for history/variables; model and durable commit are injectable boundaries. */
export function createStShellSession({ compiled, scope, memorySlot, memoryWindow, userName = '你', scanDepth, caseSensitive, wholeWords, recursive, maxRecursionSteps, model, commit,
  contextBudget, worldInfoBudget, characterFilterContext, personaDescription = '', openingIndex, now = () => new Date(),
  stPreset, stPresetFor, writingInstructionFor, globalRegex = [], globalRegexFor, allowCardRegex = true, personaFor, displayRegexFor, relaxedDisplayTags = false,
  assertAccess, authorizeRollPool, scriptUpdater, projectState, validateState = () => {}, onDiagnostic = () => {}, playMode = false, initialSnapshot, ejsRenderer, bookSource = null, worldbookFor, definitionFor, authorGrantsFor, definitionRevision = 0, readCommittedSnapshot, readImportedSwipe, readExternalHistory,
  tolerant = compiled?.mvu?.tolerant ?? true } = {}) {
  if (!['st-shell-card/v1', 'declarative-shell-card/v1'].includes(compiled?.contract) || typeof model?.generate !== 'function' || typeof commit !== 'function' ||
    typeof assertAccess !== 'function' || typeof projectState !== 'function') throw stError('ST_SESSION_BINDING', '须连接卡片、模型、提交、权限与公开状态投影');
  const fields = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
  if (fields.some(key => typeof scope?.[key] !== 'string' || !scope[key])) throw stError('ST_SESSION_SCOPE', '会话须有完整五维身份');
  if (initialSnapshot?.mvuProtocol && !compiled.mvuProtocol?.enabled)
    throw stError('ST_MVU_DISABLED', '该存档含 MVU 完整协议；恢复须重新逐卡授权，不能退回旧结算器');
  compiled = freeze({ ...compiled, mvu: { ...compiled.mvu, tolerant } });
  const resourceDeclarations = new WeakMap();
  const identity = freeze(clone(scope)), macros = { user: userName, char: compiled.card.data.name, persona: personaDescription };
  const onRuleError = playMode ? onDiagnostic : undefined;
  let currentGlobalRegex = globalRegex, currentAllowCardRegex = typeof allowCardRegex === 'function' ? true : allowCardRegex;
  const rulesFor = (definition, globals = currentGlobalRegex, allowed = currentAllowCardRegex) =>
    [...globals.filter(row => row.disabled !== true), ...(allowed ? definition.rules : [])];
  const refreshConfiguration = async () => {
    if (globalRegexFor) currentGlobalRegex = await globalRegexFor() ?? [];
    if (typeof allowCardRegex === 'function') currentAllowCardRegex = await allowCardRegex();
    if (personaFor) {
      const persona = await personaFor();
      userName = persona?.name ?? persona?.userName ?? userName;
      personaDescription = persona?.description || persona?.desc || persona?.bio || persona?.personaDescription || '';
      macros.user = userName; macros.persona = personaDescription;
    }
  };
  let sessionBook, cachedHead;
  function readSessionBook() {
    if (snapshot.bookHead === undefined) return compiled.book;
    if (cachedHead !== snapshot.bookHead) {
      sessionBook = freeze(materializeSessionBook(compiled.book, snapshot, bookSource));
      cachedHead = snapshot.bookHead;
    }
    return sessionBook;
  }
  const localBook = name => {
    const book = readSessionBook();
    if (typeof name !== 'string' || name !== (book.name ?? compiled.card.data.name))
      throw stError('ST_WORLDBOOK_SCOPE', '只能操作本档绑定的主世界书副本');
    return book;
  };
  function checkedBookPatch({ binding, input }) {
    const change = prepareBookContentPatch({ original: compiled.book, snapshot, scope: identity, bookSource, binding, input });
    const message = snapshot.messages.at(-1);
    if (message.swipes && !hasCurrentSwipePoint(message))
      throw stError('ST_HISTORY_CHECKPOINT_REQUIRED', '当前回复缺少可核对的世界书检查点');
    return change;
  }
  function hasCurrentSwipePoint(message) {
    const slot = message.swipe_id ?? 0;
    const point = message.swipe_info?.[slot]?.extra?.historyCheckpoint;
    return point && message.swipes[slot] === message.content &&
      isDeepStrictEqual(point, message.historyCheckpoint) && isDeepStrictEqual(point, historyCheckpoint(snapshot));
  }
  function restoreReplyBook(candidate, old, selected, point) {
    // A sync after the last reply may have installed a new current book. It
    // is not a local edit of that reply and must not be rolled back here.
    if (point.definitionRevision !== definitionRevision || point.worldbookRevision !== snapshot.worldbookRevision ||
        (point.cycle ?? 1) !== (snapshot.cycle ?? 1) || !hasCurrentSwipePoint(old) ||
        !old.variables?.[selected]?.stat_data || !old.data?.stat_data ||
        !isDeepStrictEqual(old.variables[old.swipe_id ?? 0], old.data) || !isDeepStrictEqual(old.data.stat_data, snapshot.state)) return;
    for (const head of [snapshot.bookHead, point.bookHead]) {
      if (head !== undefined && (!bookSource || snapshot.bookEditions?.[head]?.cardRevision !== bookSource)) return;
    }
    // Restore only the saved choice and effects. The edition collection,
    // current definition and any global books remain owned by the host.
    for (const key of ['bookHead', 'worldbookSelection', 'worldbookExecution', 'definitionTurn']) {
      if (Object.hasOwn(point, key)) candidate[key] = clone(point[key]);
      else delete candidate[key];
    }
  }
  function hasClassicPairSubscriber() {
    return !compiled.mvuProtocol?.enabled && !compiled.mvuSubmitUpdate?.enabled && hasClassicStMvuCore(compiled) &&
      compiled.mvu.scripts.some(script => script.subscriptions?.some(sub => sub.previousParameter));
  }
  // Switching is not another settlement. Only the original slot can supply
  // the old/new pair (a continuation need not start at the turn checkpoint).
  function classicSwipePoint(message, slot) {
    if (message.role !== 'assistant' || message.id === 'opening' || !message.settlementCheckpoint ||
        !(message.swipes?.length > 1) || !hasClassicPairSubscriber()) return;
    const point = message.swipe_info?.[slot]?.extra?.historyCheckpoint, data = message.variables?.[slot];
    if (!data?.stat_data || !usablePoint(point, data, snapshot) || !Array.isArray(point.mvuPromptFeeds) ||
        point.definitionRevision !== definitionRevision || message.settlementReplay?.[slot]?.definitionRevision !== definitionRevision) return;
    if (slot === (message.swipe_id ?? 0) && (!hasCurrentSwipePoint(message) || !isDeepStrictEqual(data, message.data))) return;
    return point;
  }
  // Editing a name, text or extra does not settle the active reply again.
  // Check the pre-edit host record, never the extra supplied by the helper.
  function keepsClassicFeeds(candidate, updates) {
    const old = snapshot.messages.at(-1), row = candidate.messages.at(-1);
    if (!hasClassicPairSubscriber() || old.role !== 'assistant' || old.id === 'opening' || !old.settlementCheckpoint ||
        row.role !== old.role || row.swipe_id !== old.swipe_id || candidate.definitionRevision !== definitionRevision ||
        updates.some(update => ['swipe_id', 'swipes', 'swipes_data', 'swipes_info'].some(key => Object.hasOwn(update, key))) ||
        !isDeepStrictEqual(old.data, row.data) || !isDeepStrictEqual(candidate.state, snapshot.state)) return false;
    if (old.swipes?.length > 1) return !!classicSwipePoint(old, old.swipe_id ?? 0);
    // A first reply may still have only the message checkpoint, not a swipe table.
    const saved = old.swipe_info?.[0]?.extra?.historyCheckpoint;
    return (old.swipe_id ?? 0) === 0 && old.settlementReplay?.[0]?.definitionRevision === definitionRevision &&
      Array.isArray(snapshot.mvuPromptFeeds) && isDeepStrictEqual(old.data?.stat_data, snapshot.state) &&
      (!old.variables || isDeepStrictEqual(old.variables[0], old.data)) &&
      (saved === undefined || isDeepStrictEqual(saved, old.historyCheckpoint)) &&
      (old.swipes ? hasCurrentSwipePoint(old) : isDeepStrictEqual(old.historyCheckpoint, historyCheckpoint(snapshot)));
  }
  function bookCandidate({ bookHead, bookEditions }) {
    const candidate = { ...clone(snapshot), bookHead, bookEditions };
    delete candidate.worldbookExecution;
    // The selected version also carries a checkpoint for switching back.
    // Only update that point, never copy a neighbour's data or fill in missing evidence.
    const message = candidate.messages.at(-1);
    if (message.swipes && hasCurrentSwipePoint(message))
      message.swipe_info[message.swipe_id ?? 0].extra.historyCheckpoint = historyCheckpoint(candidate);
    return candidate;
  }
  // Only the accepted before/after points can distinguish a discovery from
  // a later mention. Current text (including edits) is not a publication log.
  function deletionSettings(index, prefix) {
    if (!settingEnabled(compiled) || compiled.family !== 'st-card' || isWorkshopSource(compiled.original) ||
        index + 1 === snapshot.messages.length) return;
    const removed = snapshot.messages[index], shift = removed.role === 'user' ? 1 : 0;
    const cycle = snapshot.cycle ?? 1;
    let previous = removed.historyCheckpoint ?? (shift ? prefix : undefined);
    const same = (a, b) => isDeepStrictEqual(a?.provisionalEntities, b?.provisionalEntities) &&
      isDeepStrictEqual(a?.settingRequestIds, b?.settingRequestIds);
    const stable = ({ firstSeenTurn, lastSeenTurn, retained, ...item }) => item;
    function restore(original, point, before, base, target, at) {
      if (!point || (point.cycle ?? 1) !== cycle || point.definitionRevision !== definitionRevision ||
          (before.cycle ?? 1) !== cycle || (base.cycle ?? 1) !== cycle ||
          before.definitionRevision !== undefined && before.definitionRevision !== definitionRevision) throw unavailableReplay();
      const issued = before.settingRequestIds ?? [], after = point.settingRequestIds ?? [], keptIds = base.settingRequestIds ?? [];
      if (![issued, after, keptIds].every(Array.isArray) || !isDeepStrictEqual(issued, after.slice(0, issued.length)) ||
          !after.every(id => typeof id === 'string') || new Set(after).size !== after.length) throw unavailableReplay();
      const ids = [...keptIds, ...after.slice(issued.length)];
      if (ids.length) target.settingRequestIds = ids;
      else delete target.settingRequestIds;

      const prior = before.provisionalEntities ?? [], saved = point.provisionalEntities ?? [], kept = base.provisionalEntities ?? [];
      if (![prior, saved, kept].every(Array.isArray) || saved.length < prior.length) throw unavailableReplay();
      const next = [];
      for (const [i, row] of saved.entries()) {
        if (row?.status !== 'provisional' || row.origin !== 'improvised' || row.cycle !== cycle ||
            !Number.isSafeInteger(row.firstSeenTurn) || !Number.isSafeInteger(row.lastSeenTurn) ||
            row.firstSeenTurn < 0 || row.lastSeenTurn < row.firstSeenTurn ||
            !isDeepStrictEqual(row.scope, identity)) throw unavailableReplay();
        if (i >= prior.length) {
          if (row.sourceMessageId !== original.id || row.firstSeenTurn < shift) throw unavailableReplay();
          next.push({ ...row, firstSeenTurn: row.firstSeenTurn - shift, lastSeenTurn: row.lastSeenTurn - shift });
          continue;
        }
        const old = prior[i];
        if (!old || old.firstSeenTurn !== row.firstSeenTurn || !isDeepStrictEqual(stable(old), stable(row))) throw unavailableReplay();
        if (row.sourceMessageId === removed.id) continue;
        const retained = kept[next.length];
        if (!retained || !isDeepStrictEqual(stable(retained), stable(row))) throw unavailableReplay();
        const turn = row.lastSeenTurn - shift;
        if (row.lastSeenTurn !== old.lastSeenTurn && turn > retained.firstSeenTurn && turn > retained.lastSeenTurn) {
          // Either the player or the reply could have supplied this mention.
          if (!row.retained || shift && at === index + 1) throw unavailableReplay();
          next.push({ ...retained, retained: true, lastSeenTurn: turn });
        } else next.push(retained);
      }
      if (next.length !== kept.length + saved.length - prior.length) throw unavailableReplay();
      if (point.provisionalEntities) target.provisionalEntities = clone(next);
      else delete target.provisionalEntities;
    }
    const recorded = p => p?.provisionalEntities || p?.settingRequestIds;
    function restoreReply(original, message, candidate, at) {
      const before = original.settlementCheckpoint, point = original.historyCheckpoint;
      if (![previous, before, point, candidate].some(recorded) &&
          !original.swipe_info?.some(slot => recorded(slot?.extra?.historyCheckpoint))) return;
      if (!before || !same(previous, before) || !usablePoint(point, original.data, snapshot)) throw unavailableReplay();
      const base = message.settlementCheckpoint;
      // A neutral deletion does not require a publication checkpoint for
      // an untouched extra draft created by the player or a panel.
      if (!shift && same(before, base)) {
        for (const key of ['provisionalEntities', 'settingRequestIds']) {
          if (Object.hasOwn(point, key)) candidate[key] = clone(point[key]);
          else delete candidate[key];
        }
        return;
      }
      restore(original, point, before, base, candidate, at);
      const unchanged = same(before, base) && same(point, candidate);
      for (const slot of message.swipes?.keys() ?? []) {
        const saved = original.swipe_info?.[slot]?.extra?.historyCheckpoint;
        const target = message.swipe_info?.[slot]?.extra?.historyCheckpoint;
        if (slot === (message.swipe_id ?? 0)) {
          if (saved && !same(saved, point)) throw unavailableReplay();
          // saveSwipeSlot below refreshes the selected point for a full group.
          if (target && (!message.variables || message.swipes.length === 1))
            restore(original, point, before, base, target, at);
        } else {
          // No publication point to move for an empty, uncommitted slot. It
          // remains unavailable; any recorded sibling still needs its own pass.
          if (unchanged && saved === undefined && !original.settlementReplay?.[slot] &&
              isDeepStrictEqual(original.variables?.[slot], {})) continue;
          if (!usablePoint(saved, original.variables?.[slot], snapshot)) throw unavailableReplay();
          restore(original, saved, before, base, target, at);
        }
      }
    }
    return (original, message, candidate, at) => {
      if (original.role === 'assistant') restoreReply(original, message, candidate, at);
      else if (original.historyCheckpoint && !same(previous, original.historyCheckpoint)) throw unavailableReplay();
      previous = original.historyCheckpoint ?? previous;
      if (at === snapshot.messages.length - 1 && !same(previous, snapshot)) throw unavailableReplay();
    };
  }
  // The table holds whole editions, not operations. When the deleted row
  // changed the book we can rebase inheritance, but not a later independent edit.
  function deletionBooks(index, prefix) {
    if (!snapshot.bookEditions || !Object.keys(snapshot.bookEditions).length || index + 1 === snapshot.messages.length) return;
    const removed = snapshot.messages[index];
    const readHead = point => {
      if (!usablePoint(point, undefined, snapshot)) throw unavailableReplay();
      const head = point.bookHead;
      if (head !== undefined && snapshot.bookEditions[head]?.cardRevision !== bookSource)
        throw stError('ST_WORLDBOOK_SOURCE_CHANGED', '世界书底本已变化，不能自动套用旧副本');
      return head;
    };
    // A paired, unedited player line has no checkpoint or independent write.
    const previous = readHead(prefix);
    const old = removed.role === 'user' && !removed.historyCheckpoint ? previous : readHead(removed.historyCheckpoint);
    function restore(target, point) {
      const head = readHead(point);
      if (old !== previous && head !== old) throw unavailableReplay();
      const next = old === previous ? head : previous;
      if (next === target.bookHead) return;
      if (next === undefined) delete target.bookHead;
      else target.bookHead = next;
      delete target.worldbookExecution;
    }
    // Reuse the assembly while the edition stays the same, not the last
    // edition of the session for every past request.
    let lastHead, current;
    async function forTurn(bookHead) {
      if (!current || lastHead !== bookHead) {
        const replayBook = materializeSessionBook(compiled.book, { bookHead, bookEditions: snapshot.bookEditions }, bookSource);
        current = worldbookFor ? await worldbookFor({ replayBook }) : { book: replayBook };
        lastHead = bookHead;
      }
      return current;
    }
    return { restore, forTurn };
  }
  const consumesProbability = (book, globalRecursive = recursive) => Boolean(book.recursive_scanning ?? book.recursiveScanning ?? globalRecursive) || book.entries.some(entry => {
    if (entry.enabled === false || entry.disabled || entry.disable) return false;
    const ext = entry.extensions ?? {};
    const enabled = Object.hasOwn(ext, 'useProbability') ? ext.useProbability ?? true
      : Object.hasOwn(entry, 'useProbability') ? entry.useProbability ?? true : entry.use_probability ?? true;
    const probability = Object.hasOwn(ext, 'probability') ? ext.probability ?? 100 : entry.probability ?? 100;
    return enabled && probability !== 100 || stWorldbookGroup(entry, book) ||
      (ext.sticky ?? entry.sticky ?? 0) > 0 || (ext.cooldown ?? entry.cooldown ?? 0) > 0 || (ext.delay ?? entry.delay ?? 0) > 0;
  });
  // The two submission protocols share greeting data, not command execution.
  const readsOpeningState = compiled.mvu?.core || compiled.mvuSubmitUpdate?.enabled;
  function openingState(content, sourcePath, fallback, report) {
    if (!readsOpeningState) return fallback;
    const initialized = parseOpeningInitVariables(content, sourcePath);
    for (const error of initialized.errors) report(error);
    return initialized.state ?? fallback;
  }
  function initialOpening(clock, report, index) {
    const choices = openingChoices(compiled.card.data);
    if (index !== undefined && (!Number.isSafeInteger(index) || index < 0 || index >= choices.length))
      throw stError('CARD_OPENING_INDEX', '指定的开场序号不存在');
    index ??= 0;
    const openingSelection = { seed: identity.sessionId, cursor: 0 };
    const openingMacroOptions = { variables: {}, history: [], now: clock, selection: openingSelection, chatId: identity.sessionId };
    const expandInitStateMacros = value => {
      if (typeof value === 'string') return /\{\{[^}]+\}\}|<(?:user|char|bot)>/i.test(value) ? stMacros(value, macros, openingMacroOptions) : value;
      if (Array.isArray(value)) return value.map(expandInitStateMacros);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expandInitStateMacros(v)]));
      return value;
    };
    const { state: resolvedInitialState, roots } = bindOpeningInitials(compiled, index, expandInitStateMacros, choices.length > 1);
    const swipes = choices.map(({ text }) => stMacros(text, macros, openingMacroOptions));
    const content = swipes[index] ?? '';
    const state = openingState(content, choices[index]?.path ?? 'first_mes', resolvedInitialState, report);
    const opening = { id: 'opening', role: 'assistant', content, data: { stat_data: clone(state) } };
    if (compiled.card.data.alternate_greetings?.length) {
      opening.swipe_id = index;
      opening.swipes = swipes;
      opening.swipe_info = swipes.map(() => ({ extra: {} }));
      // Only the opening row owns these bindings. Never expand the persona,
      // clock or random macros again when a different greeting is first read.
      if (roots) opening.initialRootBindings = roots;
    }
    const snapshot = { revision: 0, state, messages: [opening] };
    if (consumesProbability(compiled.book))
      snapshot.worldbookSelection = { seed: identity.sessionId, cursor: 0 };
    if (compiled.mvu?.core) {
      const update = parseStVariableUpdate(opening.content, snapshot.state, compiled.dialect, compiled.mvu);
      snapshot.state = update.state; opening.data.stat_data = clone(update.state);
      if (update.changes) { opening.variableChanges = update.changes; if (update.evidence) opening.variableEvidence = clone(update.evidence); }
      snapshot.mvuPromptFeeds = runMvuSubscribers(compiled.mvu, snapshot.state);
    }
    if (openingSelection.cursor) snapshot.macroSelection = clone(openingSelection);
    if (compiled.mvuProtocol?.enabled) {
      snapshot.messages[0].data = buildMvuData(snapshot.state, snapshot.state, undefined,
        { [compiled.book.name ?? compiled.card.data.name]: compiled.book.entries.filter(row => /\[InitVar\]/i.test(row.comment ?? row.name ?? '')).map(row => row.id ?? row.uid ?? row.comment ?? row.name) });
    }
    return snapshot;
  }
  const restored = Boolean(initialSnapshot);
  // Keep this out of script-visible snapshots and rewindable checkpoints.
  // Captured displays still refer to their own rows even after a later trim.
  const externalHistory = restored && readExternalHistory?.();
  const externalIds = externalHistory ? new Set(externalHistory.messageIds) : undefined;
  let snapshot = restored ? clone(initialSnapshot) : initialOpening(now, onDiagnostic, openingIndex);
  if (compiled.mvuProtocol?.enabled) validateMvuSnapshot(snapshot);
  assertStJson(snapshot); validateState(clone(snapshot.state));
  if (compiled.legacy) renderLegacyWorkshopPanels(compiled.legacy, snapshot.state);
  if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 || !Array.isArray(snapshot.messages)) throw stError('ST_SESSION_SNAPSHOT', '会话快照无效');
  if (new Set(snapshot.messages.map(row => row.id)).size !== snapshot.messages.length || snapshot.messages.some(row =>
    typeof row.id !== 'string' || !row.id || !['user', 'assistant', 'system'].includes(row.role) || typeof row.content !== 'string'))
    throw stError('ST_SESSION_SNAPSHOT', '消息身份、角色或正文无效');
  let retired = false, pending, cancellation, lastRequest = null;
  const updater = scriptUpdater && Object.freeze({ ...scriptUpdater });
  let scriptCancellation, scriptResult = Promise.resolve({ status: 'skipped', code: 'ST_SCRIPT_INELIGIBLE' });
  function assistantCommitted(event) {
    scriptCancellation?.abort();
    if (!updater || retired || !event) {
      scriptResult = Promise.resolve({ status: 'skipped', code: updater ? 'ST_SCRIPT_INELIGIBLE' : 'ST_SCRIPT_UPDATE_DENIED' });
      return;
    }
    scriptCancellation = new AbortController();
    const signal = updater.signal ? AbortSignal.any([updater.signal, scriptCancellation.signal]) : scriptCancellation.signal;
    scriptResult = runScriptUpdate({ ...event, updater, scope: identity, current: () => snapshot, signal,
      definitionFor, worldbookFor, readCommittedSnapshot, assertAccess, submit: (input, fence) => changeVariables(input, false, fence) })
      .catch(error => {
        // Never project an exception, stack, guest data or provider response.
        const code = signal.aborted ? 'ST_SCRIPT_ABORTED' :
          /^ST_(?:SCRIPT_[A-Z_]+|STATE_EDIT_[A-Z_]+|MVU_[A-Z_]+|CAPABILITY_DENIED|COMMIT_UNCONFIRMED|SESSION_BUSY)$/.test(error?.code)
            ? error.code : 'ST_SCRIPT_PATCH';
        const result = { status: 'rejected', code };
        try { onDiagnostic({ kind: 'script.update', ...result }); } catch { /* diagnostic sinks do not own the job */ }
        return result;
      });
  }
  let cardVariables = snapshot.cardVariableDomains ?? { chat: {}, character: {}, script: {} };
  const listeners = new Set();
  const scanPrompts = new Map();
  if (!initialSnapshot) snapshot.messages[0].historyCheckpoint = historyCheckpoint(snapshot);
  const mvuRuntime = createMvuProtocolRuntime({ enabled: compiled.mvuProtocol?.enabled === true });
  // Rebuild once on cold open, not on every turn. Inactive swipes are receipts too.
  const submittedIds = new Set(), deliveredRequests = new Set(), repairIds = new Set();
  const committedRolls = new Set();
  let undoRepair;
  const indexRepair = receipt => {
    repairIds.add(receipt.operationId);
    if (receipt.version === 1) submittedIds.add(receipt.callId);
    if (receipt.version === 2) deliveredRequests.add(receipt.operationId);
  };
  const indexSubmissions = row => {
    if (!Array.isArray(row?.variableEvidence)) return;
    for (const item of row.variableEvidence) {
      if (item?.protocolId === 'mvu_submit_update' && typeof item.callId === 'string') submittedIds.add(item.callId);
      if (item?.protocolId === MVU_DELIVERY_V2 && item.requestId) deliveredRequests.add(item.requestId);
    }
  };
  if (initialSnapshot) for (const row of snapshot.messages) {
    for (const log of Object.values(row.rollPoolReceipts ?? {})) {
      if (!Array.isArray(log)) throw stError('ST_SESSION_SNAPSHOT', '骰池回执无效');
      for (const receipt of log) if (receipt?.requestId) committedRolls.add(receipt.requestId);
    }
    if (row.variableRepairLog !== undefined) {
      if (!Array.isArray(row.variableRepairLog) || row.variableRepairLog.some(item =>
        typeof item?.operationId !== 'string' || !Number.isSafeInteger(item.swipeId) || item.swipeId < 0))
        throw stError('ST_SESSION_SNAPSHOT', '变量修复收据无效');
      for (const receipt of row.variableRepairLog) indexRepair(receipt);
    }
    if (!compiled.mvuSubmitUpdate?.enabled) continue;
    indexSubmissions(row);
    if (Array.isArray(row.swipe_info)) for (const slot of row.swipe_info) indexSubmissions(slot?.extra);
  }
  const requireSubmitAccess = async (expectedRevision, version) => {
    if (await assertAccess({ scope: identity, capability: 'mvu.submit_update', expectedRevision, ...(version && { version }) }) !== true)
      throw stError('ST_MVU_DENIED', '当前卡未获变量工具提交权限');
    active();
    if (snapshot.revision !== expectedRevision) throw stError('ST_MVU_STALE', '工具请求期间状态已改变');
  };
  const requireMvuAccess = async (expectedRevision = snapshot.revision) => {
    mvuRuntime.requireEnabled();
    if (await assertAccess({ scope: identity, capability: 'mvu.protocol', expectedRevision }) !== true)
      throw stError('ST_MVU_DENIED', '当前卡未获 MVU 完整协议权限');
    active();
    if (snapshot.revision !== expectedRevision) throw stError('ST_MVU_STALE', 'MVU 状态已变化，请重新读取');
  };
  const attachMvuCandidate = async (candidate, base = snapshot) => {
    if (!compiled.mvuProtocol?.enabled) return;
    await requireMvuAccess();
    const registration = candidate.mvuProtocol?.registration;
    const prepared = await mvuRuntime.prepare({ before: base.state, state: candidate.state, registration,
      initialized: base.messages.at(-1)?.data?.initialized_lorebooks ?? {} });
    candidate.state = prepared.state;
    candidate.messages.at(-1).data = { ...candidate.messages.at(-1).data, ...prepared.data };
    candidate.mvuPromptFeeds = runMvuSubscribers(compiled.mvu, candidate.state, { data: prepared.data, before: base.messages.at(-1)?.data });
    validateState(clone(candidate.state)); validateMvuSnapshot(candidate);
  };
  const publicSnapshot = () => {
    const state = projectState({ scope: identity, revision: snapshot.revision, state: clone(snapshot.state) });
    assertStJson(state); return freeze({ revision: snapshot.revision, state: clone(state) });
  };
  const active = () => { if (retired) throw stError('ST_SESSION_RETIRED', '当前卡片会话已关闭'); };
  const refreshAuthorGrants = async () => {
    if (!authorGrantsFor) return;
    const supplied = await authorGrantsFor(); active();
    const changes = {};
    if (Object.hasOwn(supplied, 'authorScripts')) changes.authorScripts = { ...compiled.authorScripts, enabled: authorScriptsEnabled(supplied.authorScripts) };
    if (Object.hasOwn(supplied, 'cardUi')) changes.cardUi = compileCardUiDeclaration({}, supplied.cardUi);
    if (Object.hasOwn(supplied, 'slashCommands')) changes.slashCommands = compileSlashCommandGrant(supplied.slashCommands);
    // Only replace the small, validated grant records. Keep the same session,
    // definition, variables and pending editor, without walking the whole card.
    if (Object.keys(changes).some(key => !isDeepStrictEqual(changes[key], compiled[key])))
      compiled = Object.freeze({ ...compiled, ...freeze(changes) });
  };
  const refreshDefinition = async () => {
    if (!definitionFor) return;
    const latest = await definitionFor(); active();
    if (latest.revision === definitionRevision) return;
    const data = clone(compiled.card.data);
    for (const key of ['description', 'personality', 'scenario', 'mes_example', 'system_prompt', 'post_history_instructions']) {
      if (Object.hasOwn(latest.data, key)) data[key] = clone(latest.data[key]); else delete data[key];
    }
    if (Object.hasOwn(latest.data.extensions ?? {}, 'depth_prompt')) data.extensions.depth_prompt = clone(latest.data.extensions.depth_prompt);
    else delete data.extensions.depth_prompt;
    const rules = clone(latest.rules);
    const original = compiled.original.data ?? compiled.original.character ?? compiled.original;
    const { remoteScripts, remoteScriptDomains, remoteDocuments, remoteDocumentDomains, ...pending } = compiled.pendingRuntime;
    compiled = freeze({ ...compiled, card: { ...compiled.card, data }, rules,
      stageApps: [...(compiled.stageApps ?? []).filter(app => app.entry.kind === 'card-script'), ...compilePanelApps(rules)],
      pendingRuntime: { ...pending, ...diagnoseRemoteScripts(original, { ...data.extensions, regex_scripts: rules }) },
      authorCallbackRuleIds: rules.filter(row => /\bonclick\s*=/i.test(row.replaceString ?? '')).map(row => row.id) });
    definitionRevision = latest.revision;
  };
  // Cache only the shell's deeply frozen original. Mutable overlays (even with
  // the same revision) and dynamic macro expansion stay request-local.
  const filterFor = book => hasCharacterFilters(book.entries) ? readCharacterFilterContext(characterFilterContext) : undefined;
  let staticBook, staticHistory;
  const frozenEntryDigests = new WeakMap();
  function templateProjection(base, history, definition, book, macroOptions, signal,
      { bookRevision, rollPool, panelSources, filterContext = filterFor(book), configuration = panelSources, continuing, mainPrompt, displayIndex } = {}) {
    function visibleBookRows(view) {
      const rows = [];
      book.entries.forEach((row, index) => {
        if (characterFilterReason(row, filterContext)) return;
        // Merged books can share both the name and the original numeric id.
        // Only local rows have a position in the current character's book.
        if (view) {
          const local = row.sourceBook === undefined;
          view.origins.push(local ? index : null);
          if (local && omittedCardEnabled.has(row)) (view.omitted ??= Object.create(null))[rows.length] = true;
        }
        rows.push({ ...row, content: entryText(index) });
      });
      return rows;
    }
    const allowed = configuration ? configuration.allowed : currentAllowCardRegex;
    const globals = configuration ? configuration.globals : currentGlobalRegex;
    const rules = rulesFor(definition, globals, allowed), names = { ...(configuration?.names ?? macros) };
    const workshopRules = allowed ? workshopRegexRules(definition) : undefined;
    const reusable = !panelSources && book === definition.book && book.entries.length >= 512 && ejsRenderer?.prepareBook;
    const cached = reusable && staticBook?.book === book && staticBook.revision === bookRevision &&
      staticBook.rules === definition.rules && staticBook.allowed === allowed && isDeepStrictEqual(staticBook.filterContext, filterContext) &&
      isDeepStrictEqual(staticBook.globals, globals) && isDeepStrictEqual(staticBook.names, names) && staticBook;
    const entries = cached ? cached.entries : [], messages = [];
    // Standalone EJS renders get a separate filtered history. Only the request
    // owning the macro history may replace the last prompt projection.
    const promptHistory = !panelSources && macroOptions?.history === history;
    const historyRules = promptHistory && allowed && !globals.length ? rules.filter(rule =>
      rule && !rule.disabled && rule.enabled !== false && (rule.promptOnly || !rule.markdownOnly) &&
      Array.isArray(rule.placement) && (rule.placement.includes(1) || rule.placement.includes(2))) : [];
    const reuseHistory = historyRules.length && Object.values(names).every(value => typeof value === 'string') &&
      !historyRules.some(rule => rule.minDepth > 0 || rule.maxDepth != null && rule.maxDepth >= 0);
    const previous = reuseHistory && staticHistory?.rules === definition.rules &&
      isDeepStrictEqual(staticHistory.names, names) ? staticHistory.rows : undefined;
    const projected = reuseHistory ? [] : undefined;
    if (promptHistory) staticHistory = projected && { rules: definition.rules, names, rows: projected };
    const ordinarySt = definition.family === 'st-card' && !isWorkshopSource(definition.original);
    const ruleTemplates = ordinarySt && ejsRenderer && rules.some(rule => !rule?.disabled && rule?.enabled !== false &&
      Array.isArray(rule?.placement) && rule.placement.includes(5) && typeof rule.replaceString === 'string' && rule.replaceString.includes('<%'));
    const projectEntry = (index, content, trackEjs = false, origins) => applyStRegex(content, rules,
      { onRuleError, channel: 'prompt', placement: 5, isUser: false, macros: names,
        trackEjs: trackEjs && !origins, ruleTemplates: origins, includeReplacements: trackEjs,
        depth: ordinarySt ? worldbookRegexDepth(book.entries[index]) : undefined });
    const entryText = index => entries[index] ??= projectEntry(index, book.entries[index].content ?? '').text;
    let variables;
    function requestVariables() {
      if (!variables) {
        variables = { ...base.cardVariableDomains?.character, ...base.cardVariableDomains?.chat };
        if (ordinarySt && displayIndex !== undefined) {
          // The implicit message cache belongs to the viewed row. Explicit
          // withMsg lookups still use the complete visible history below.
          for (let i = 0; i <= displayIndex; ++i) {
            const row = history[i], slot = row.swipe_id ?? 0;
            if (!Number.isSafeInteger(slot) || slot < 0) continue;
            if (row.variables != null) Object.assign(variables, row.variables[slot]);
            else if (!row.swipes || slot < row.swipes.length) Object.assign(variables, row.data);
          }
        } else {
          for (const row of base.messages) Object.assign(variables, row.data);
          variables.stat_data = base.state;
        }
      }
      return variables;
    }
    // Only selection and direct insertion share this map. A recursive rescan
    // must not retest a condition after an earlier entry writes a guest variable.
    const conditions = new Map();
    const entryCondition = ordinarySt && ejsRenderer && !panelSources && !continuing ? (entry, index) => {
      if (!entry.content?.startsWith('@@if ')) return;
      if (!conditions.has(index)) conditions.set(index, conditionalPromptEntry(entry, requestVariables()));
      return conditions.get(index)?.matches;
    } : undefined;
    // Direct insertion has its own projection. The shared getwi cache must
    // retain the author's original header and the usual regex projection.
    function promptEntry(index) {
      const entry = book.entries[index];
      const plain = conditions.get(index)?.body ??
        (ordinarySt && mainPrompt && ejsRenderer ? preprocessingPromptBody(entry) : undefined);
      if (plain !== undefined) return { source: plain.includes('<%') ? projectEntry(index, plain).text : plain };
      const body = ordinarySt && ejsRenderer ? privatePromptBody(entry) : undefined;
      if (body !== undefined) return body.includes('<%')
        ? { source: projectEntry(index, body).text, privateTemplate: true }
        : { source: body };
      return { source: ordinarySt && !entry.content?.includes('<%') ? entry.content ?? '' : entryText(index) };
    }
    function insertionFor(index, content, quoted) {
      if (!ruleTemplates && content === book.entries[index].content) return { text: entryText(index) };
      const origins = ruleTemplates && quoted ? externalRuleTemplates() : undefined;
      const applied = projectEntry(index, content, ruleTemplates, origins), { text } = applied;
      if (!ruleTemplates || !text.includes('<%')) return { text };
      if (origins) return { text, template: origins.template(text) };
      const authored = ruleTemplateOpeners(applied);
      if (!authored.size) return { text };
      return { text, template: text.replace(/<%/g, (token, at) => authored.has(at) ? token : '<%%') };
    }
    const historyTraces = [];
    function messageText(index, source = history[index].content) {
      const row = history[index];
      if (source === row.content && messages[index] !== undefined) return messages[index];
      // Continuing edits the last assistant line. Only that line can have
      // negative depth, so minDepth: 0 rules still cache every other line.
      const depth = history.length - index - (ordinarySt && continuing ? 2 : 1);
      const prior = depth >= 0 && previous?.[index];
      const trackHistoryInput = definition.sessionUpdates && row.templateIssue === 'invalid';
      let text, trace;
      if (prior && prior.id === row.id && prior.role === row.role && prior.source === source &&
          (!trackHistoryInput || prior.trace)) {
        projected[index] = prior;
        text = prior.text;
        trace = prior.trace;
      } else {
        let failed = false;
        const result = applyStRegex(source, rules, { channel: 'prompt', isUser: row.role === 'user', trackHistoryInput, workshopRules,
          onRuleError: onRuleError && (error => { failed = true; onRuleError(error); }),
          depth, macros: names });
        text = result.text;
        if (trackHistoryInput && !failed) trace = result.trace;
        if (projected && !failed && depth >= 0) projected[index] = { id: row.id, role: row.role, source, text, trace };
      }
      if (trackHistoryInput) historyTraces[index] = trace;
      if (source === row.content) messages[index] = text;
      return text;
    }
    function capture(compact, prepare = false) {
      if (!compact && history[0]?.initialRootBindings) {
        // The full EJS adapter receives both messages and macro history.
        const { initialRootBindings, ...opening } = history[0];
        history = history.slice();
        history[0] = opening;
      }
      let preparedBook, mainBook;
      const exposeBook = prepare && ordinarySt && mainPrompt;
      if (prepare && reusable) {
        if (!cached) {
          const view = { origins: [] }, rows = visibleBookRows(view);
          staticBook = { book, filterContext, revision: bookRevision, rules: definition.rules, allowed,
            globals: clone(globals), names, entries, prepared: ejsRenderer.prepareBook(rows), mainBook: { ...view, rows } };
        }
        preparedBook = (cached || staticBook).prepared;
        if (exposeBook) mainBook = (cached || staticBook).mainBook;
      } else if (exposeBook) mainBook = { origins: [] };
      const data = { variables: requestVariables(), variableScopes: { local: base.cardVariableDomains?.chat ?? {},
        character: base.cardVariableDomains?.character ?? {},
        initial: { stat_data: openingInitial(definition, base.messages[0]?.swipe_id ?? 0) } },
        worldbooks: [{ ...book, name: book.name ?? definition.card.data.name,
          entries: preparedBook ? [] : visibleBookRows(mainBook) }],
        // Checkpoints and publication diagnostics are not template inputs.
        messages: history.map((row, index) => compact ? { role: row.role, content: messageText(index),
          ...(row.variables ? { variables: row.variables } : row.data && { data: row.data }),
          ...(row.swipes && { swipeCount: row.swipes.length }),
          ...(row.swipe_id !== undefined && { swipe_id: row.swipe_id }) } : { ...row, content: messageText(index) }),
        userName: names.user, assistantName: names.char, charName: names.char };
      const clock = macroOptions?.now ?? (typeof now === 'function' ? now() : now);
      // Only lastMessage / lastUserMessage / lastCharMessage read raw history.
      // The chat API still sees every regex-projected message at its real depth.
      const recent = [], seen = new Set();
      if (compact) for (let i = history.length - 1; i >= 0 && seen.size < 3; --i) {
        const { role, content, swipes, swipe_id } = history[i];
        if (swipes && swipe_id >= swipes.length) continue;
        const kind = role === 'user' || role === 'system' ? role : 'assistant';
        if (!seen.has(kind)) { recent.unshift({ role, content }); seen.add(kind); }
        if (seen.has('user') && seen.has('assistant')) break;
      }
      const macroContext = { macros: names, history: compact ? recent : history,
        variables: base.cardVariableDomains?.chat ?? {},
        selection: macroOptions?.selection ?? base.macroSelection ?? { seed: identity.sessionId, cursor: 0 },
        chatId: identity.sessionId, clockFormats: { ...stClockMacros(clock) } };
      return { data, macroContext, preparedBook, mainBook };
    }
    let session, variableRevision = 0;
    async function render(content, extra = {}, destination = 'prompt', entryBody = content) {
      if (panelSources && rollPoolEntries([{ content }]).length) throw panelContextError();
      if (!ejsRenderer || !content.includes('<%')) return { ok: true, text: content, original: content };
      signal?.throwIfAborted();
      let result;
      if (destination === 'prompt' && ejsRenderer.createPromptSession) {
        if (!session) {
          const { data, macroContext, preparedBook, mainBook } = capture(true, true);
          session = ejsRenderer.createPromptSession(data, { macroContext, signal, preparedBook, rollPool, ...(mainBook && { mainBook }) });
        }
        result = await session.render(content, { extra, selection: macroOptions?.selection });
        if (result.ok && macroOptions?.variables && result.localChanges?.length) {
          for (const [key, value] of result.localChanges) {
            if (typeof key !== 'string' || value !== null && !['string', 'number', 'boolean'].includes(typeof value))
              throw stError('ST_EJS_RUNTIME', '无效的临时宏变量');
            if (value === null) delete macroOptions.variables[key];
            else macroOptions.variables[key] = value;
          }
          variableRevision++;
        }
      } else {
        const { data, macroContext } = capture(Boolean(ejsRenderer.createPromptSession));
        result = await ejsRenderer.render(content, clone({ ...data, ...extra }), { destination, macroContext: clone(macroContext) });
      }
      if (panelSources && !result.ok) {
        signal?.throwIfAborted();
        throw panelContextError();
      }
      if (playMode && !result.ok && result.error.code.startsWith('ST_EJS_')) {
        signal?.throwIfAborted();
        session?.close();
        session = undefined;
        onDiagnostic({ kind: 'ejs', destination, code: result.error.code, entryId: extra.world_info?.uid });
        if (destination === 'prompt' && rollPoolEntries([{ content }]).length)
          throw stError(result.error.code, '骰池模板执行失败');
        const text = ordinarySt && destination === 'prompt' && extra.world_info
          ? recoverWorldbookText(entryBody) : content.replace(/<%[\s\S]*?(?:%>|$)/gu, '');
        return { ok: true, degraded: true, text };
      }
      if (result.ok && result.macroSelection && macroOptions?.selection) {
        const { seed, cursor } = result.macroSelection;
        if (seed !== macroOptions.selection.seed || !Number.isSafeInteger(cursor) || cursor < macroOptions.selection.cursor)
          throw stError('ST_EJS_RUNTIME', '模板宏游标无效');
        macroOptions.selection.cursor = cursor;
      }
      return result;
    }
    async function requireTemplate(content, extra, onDegraded, entryBody) {
      const result = await render(content, extra, 'prompt', entryBody);
      if (result.degraded) onDegraded?.();
      if (!result.ok) {
        const entry = extra?.world_info;
        const ejsError = entry ? { ...result.error, worldbook: entry.world, entryId: entry.uid } : result.error;
        throw Object.assign(stError(result.error.code, result.text), { ejsOriginal: result.original, ejsError });
      }
      return result.text;
    }
    return { render, requireTemplate, entryCondition, promptEntry, insertionFor, messageText, historyTraces, names, ordinarySt, get variableRevision() { return variableRevision; }, close: () => session?.close() };
  }
  const renderEjs = async (content, base, history = base.messages, definition = compiled, book = definition.book,
      extra = {}, destination = 'prompt', macroOptions, configuration, displayRow) => {
    if (!ejsRenderer || !content.includes('<%')) return { ok: true, text: content, original: content };
    const visible = history.filter(row => row.is_hidden !== true);
    let displayIndex;
    if (displayRow) {
      // A display pass may hold a rendered copy. Resolve its slot from the
      // same visible snapshot as getMessageVar, never from the supplied copy.
      const index = visible.findIndex(row => row === displayRow || (displayRow.id != null && row.id === displayRow.id));
      if (index >= 0) {
        const { swipe_id } = visible[index];
        displayIndex = index;
        extra = { ...extra, message_id: index, ...(swipe_id !== undefined && { swipe_id }) };
      }
    }
    const projection = templateProjection(base, visible, definition, book, macroOptions,
      destination === 'prompt' ? cancellation?.signal : undefined, { configuration, displayIndex });
    try { return await projection.render(content, extra, destination); } finally { projection.close(); }
  };
  const panelContextError = () => stError('ST_PANEL_GENERATE_CONTEXT', '当前卡片或预设无法独立生成面板文本');
  const permittedScans = () => [...scanPrompts.values()].filter(row => row.permitted()).map(row => row.prompt.content);
  const makeRequest = async (text, base, book, worldbookRevision, definition, revision,
    { generationType, continuing, triggerOnly, writingInstruction, rollPool, panel, retainMemory } = {}) => {
    if (!panel) await refreshConfiguration();
    const source = panel ? panel.sources.preset : (stPresetFor ? await stPresetFor() : stPreset);
    const presetOptions = stPresetOptions(source, { generationType });
    const budget = panel ? panel.sources.budget : contextBudget;
    const effectiveContextBudget = budget === undefined ? presetOptions.contextBudget : budget;
    let effectiveWorldInfoBudget = panel ? panel.sources.worldBudget : worldInfoBudget;
    if (effectiveWorldInfoBudget === undefined && presetOptions.worldInfoBudget) {
      const maxContext = effectiveContextBudget?.maxContext ?? presetOptions.worldInfoBudget.maxContext;
      if (!Number.isFinite(maxContext) || maxContext <= 0)
        throw stError('ST_PRESET_BUDGET', '预设世界书预算需要有效的上下文长度；请配置预设或传入 contextBudget.maxContext');
      effectiveWorldInfoBudget = { ...presetOptions.worldInfoBudget, maxContext };
    }
    const activeBook = stActiveWorldbookSettings({ compiled: definition, book, presetOptions, scanDepth, recursive });
    const effectiveCaseSensitive = caseSensitive ?? presetOptions.caseSensitive ?? false;
    const effectiveWholeWords = wholeWords ?? presetOptions.wholeWords ?? false;
    const effectiveMaxRecursionSteps = maxRecursionSteps ?? presetOptions.maxRecursionSteps;
    // Prompt expansion only assigns top-level strings. Leave the frozen book and assets in place.
    const data = { ...definition.card.data };
    const history = (text === undefined ? [...base.messages] : [...base.messages, { id: `user-${snapshot.revision + 1}`, role: 'user', content: text }])
      .filter(row => row.is_hidden !== true);
    const macroSelection = clone(base.macroSelection ?? { seed: identity.sessionId, cursor: 0 });
    const macroStart = macroSelection.cursor;
    const latestMsg = base.messages.at(-1);
    const latestMessageData = latestMsg?.variables?.[latestMsg?.swipe_id ?? 0] ?? latestMsg?.data ?? { stat_data: base.state };
    const macroOptions = { history, variables: Object.assign(Object.create(null), base.cardVariableDomains?.chat), messageData: latestMessageData, now: typeof now === 'function' ? now() : now,
      selection: macroSelection, chatId: identity.sessionId };
    const positions = compiled.family === 'declarative-card' ? adaptDeclarativeWorldbookPositions(book, history.length) : { book, mappings: [] };
    const selectionBook = { ...positions.book, scan_depth: activeBook.scanDepth, recursive_scanning: activeBook.recursive };
    const filterContext = panel ? panel.sources.filterContext : filterFor(book);
    const mainPrompt = !panel && !continuing && (generationType === 'normal' || generationType === 'regenerate');
    const projection = templateProjection(base, history, definition, positions.book, macroOptions,
      panel ? panel.signal : cancellation?.signal, { bookRevision: worldbookRevision, rollPool, panelSources: panel?.sources, filterContext, continuing, mainPrompt });
    const renderTemplate = projection.requireTemplate;
    // Record reads during the original expansion. Replacing values with markers
    // before it would change both pick offsets and the hash of the source.
    function expand(content, options = macroOptions) {
      if (!externalIds || !ejsRenderer || typeof content !== 'string' || !content.includes('{{') && !content.includes('<')) {
        const text = stMacros(content, projection.names, options);
        return { text, template: text };
      }
      const readOrigins = externalPromptReads(externalIds);
      const text = stMacros(content, projection.names, { ...options, readOrigins });
      return { text, template: readOrigins.template(text), quoted: readOrigins.used };
    }
    const renderExpansion = ({ text, template }) => template === undefined ? text : renderTemplate(template);
    const writer = projection.ordinarySt && !panel && ['normal', 'regenerate', 'continue'].includes(generationType);
    const flatReads = writer && presetOptions.preset?.experimental_macro_engine !== false &&
      presetOptions.preset?.power_user?.experimental_macro_engine !== false;
    try {
      const worldbook = [];
      const scanSources = panel ? [...panel.sources.scans] : permittedScans();
      if (panel?.shouldScan) scanSources.push(panel.message.content);
      const renderedEntries = new Map(), degradedEntries = new Set();
      const entryContents = new Map();
      const inlineMvu = projection.ordinarySt && !panel && definition.mvu?.core && !definition.dialect &&
        !definition.mvuProtocol?.enabled && !definition.mvuSubmitUpdate?.enabled;
      // A different historical swipe may now precede the reply. Keep its
      // annotations, but quote the same pre-turn balance we will settle.
      if (inlineMvu && generationType === 'regenerate' && snapshot.messages.at(-1)?.settlementCheckpoint?.state)
        macroOptions.messageData = { ...latestMessageData, stat_data: base.state };
      const inlineState = inlineMvu && Object.keys(base.state).length > 0;
      let compactState, formattedState;
      // Selection may inspect a template before a preceding one writes a
      // local variable. Re-expand only dependent macros at their original
      // random cursor; don't consume the same roll twice on a recursive pass.
      function contentForEntry(entry, index) {
        if (renderedEntries.has(index)) return renderedEntries.get(index);
        const cached = entryContents.get(index);
        if (cached && (!cached.dynamic || cached.revision === projection.variableRevision)) return cached.text;
        // Template reads keep their own preprocessing. Ordinary lore is scanned before insertion regex.
        const { source, privateTemplate } = projection.promptEntry(index);
        const cursor = cached?.cursor ?? macroSelection.cursor;
        let wholeState;
        const options = {
          ...macroOptions, selection: cached ? { ...macroSelection, cursor } : macroSelection,
          onStateExpansion(value, formatted) {
            if (!inlineState || entry.sourceBook !== undefined || source.includes('<%') || !value) return;
            const current = formatted ? (formattedState ??= JSON.stringify(base.state, null, 2))
              : (compactState ??= JSON.stringify(base.state));
            if (value === current) wholeState = value;
          },
        };
        let flat, referenced = false;
        if (flatReads && entry.sourceBook === undefined && !entry.content?.includes('<%')) {
          const readOrigins = externalIds && ejsRenderer ? {
            history(id) { if (externalIds.has(id)) referenced = true; },
            variable() { referenced = true; },
          } : undefined;
          flat = projectStPromptReads(source, projection.names, readOrigins ? { ...options, readOrigins } : options);
        }
        const { text, template, quoted } = flat === undefined ? expand(source, options) : { text: flat, quoted: referenced };
        entryContents.set(index, { text, template, quoted, cursor, privateTemplate, dynamic: /{{getvar::/i.test(source), revision: projection.variableRevision,
          hasState: !!wholeState && text.includes(wholeState) && !text.includes('<%') });
        return text;
      }
      const recursionTrace = [];
      const completedOverrides = {};
      for (const key of ['system_prompt', 'description', 'personality', 'scenario', 'mes_example', 'post_history_instructions', 'creator_notes']) {
        if (typeof data[key] !== 'string') continue;
        const expanded = expand(data[key]);
        data[key] = await renderExpansion(expanded);
        if (expanded.quoted && (key === 'system_prompt' || key === 'post_history_instructions')) completedOverrides[key] = data[key];
      }
      const depthPrompt = data.extensions?.depth_prompt;
      const depthContent = typeof depthPrompt?.prompt === 'string' && depthPrompt.prompt.trim()
        ? await renderExpansion(expand(depthPrompt.prompt.trim())) : '';
      const persona = expand(projection.names.persona);
      const globalScanData = { characterDescription: data.description ?? '', characterPersonality: data.personality ?? '',
        characterDepthPrompt: depthContent, scenario: data.scenario ?? '', creatorNotes: data.creator_notes ?? '', personaDescription: persona.text };
      // ST release 591f1ebe, public/script.js: coreChat applies prompt regex
      // before chatForWI. Reuse that same projection, not the display layer,
      // opening EJS render or local rejected-update cleanup.
      const projectChat = () => history.map(({ publicationAudit, publicationDisplay, bookReferences, variableRepairLog, variableSubmissions, rollPoolReceipts, settlementReplay, panelTurnReplay, initialRootBindings, ...row }, index) => {
        const source = row.role === 'user' ? expandIdentityMacrosOutsideCode(row.content, projection.names) : row.content;
        return { ...row, content: projection.messageText(index, source) };
      });
      const { ordinarySt } = projection;
      const scanHistory = ordinarySt ? projectChat() : history;
      function entryContext(row) {
        const source = positions.book.entries[row.index], entry = clone(source);
        if (mainPrompt && ordinarySt && ejsRenderer?.createPromptSession && entry.sourceBook === undefined)
          Object.assign(entry, worldInfoFields(entry, omittedCardEnabled.has(source)));
        return { world_info: { ...entry, uid: entry.uid ?? row.id,
          world: positions.book.name ?? definition.card.data.name } };
      }
      function insertionContentForEntry(row) {
        const entry = positions.book.entries[row.index];
        if (!ordinarySt || renderedEntries.has(row.index) || entry.content?.includes('<%')) return row.content;
        const cached = entryContents.get(row.index);
        cached.insertion ??= projection.insertionFor(row.index, row.content, cached.quoted);
        return cached.insertion.text;
      }
      // A saved timed effect on a repeated id must not migrate to a different
      // row after a reorder, including for unversioned local books. Only
      // affected positions need an identity; no book text enters the receipt.
      const sources = new Map();
      const entrySourceFor = ordinarySt ? index => {
        if (!sources.has(index)) {
          const entry = positions.book.entries[index];
          let digest = frozenEntryDigests.get(entry);
          if (!digest) {
            digest = hash('sha256', JSON.stringify(entry));
            if (entry === definition.book.entries[index] && Object.isFrozen(entry)) frozenEntryDigests.set(entry, digest);
          }
          const head = generationType === 'regenerate' ? snapshot.bookHead : base.bookHead;
          sources.set(index, JSON.stringify([identity.workspaceId, identity.workId, bookSource, revision, worldbookRevision, head, digest]));
        }
        return sources.get(index);
      } : undefined;
      let selection, selected;
      // Each pass adds newly selected authored templates. Only rendered text can
      // become a recursive scan source; replay always starts at the same cursor.
      while (true) {
        recursionTrace.length = 0;
        const options = { characterFilterContext: filterContext, ...activeBook, caseSensitive: effectiveCaseSensitive, wholeWords: effectiveWholeWords,
          ...(effectiveMaxRecursionSteps === undefined ? {} : { maxRecursionSteps: effectiveMaxRecursionSteps }),
          macros: projection.names, scanSources, globalScanData, recursionTrace,
          worldInfoBudget: effectiveWorldInfoBudget && effectiveWorldInfoBudget.enabled !== false ? { maxContext: effectiveContextBudget?.maxContext, ...effectiveWorldInfoBudget } : undefined,
          contentForEntry, entryCondition: projection.entryCondition,
          recursionContentForEntry: row => {
            if (renderedEntries.has(row.index)) return !ordinarySt || (ejsRenderer && !degradedEntries.has(row.index)) ? row.content : '';
            return row.content.includes('<%') ? '' : row.content;
          } };
        selection = consumesProbability(selectionBook) ? buildSeededStWorldbookPrompt({ book: selectionBook, history: scanHistory, insertionContentForEntry, entrySourceFor,
          selection: base.worldbookSelection, cooldowns: base.worldbookExecution?.cooldowns,
          stickies: base.worldbookExecution?.stickies, ...options }) : null;
        selected = selection?.entries ?? selectStWorldbook(selectionBook, scanHistory, options);
        const pendingTemplates = selected.filter(row => !renderedEntries.has(row.index) &&
          (!ordinarySt || positions.book.entries[row.index].content?.includes('<%')) && entryContents.get(row.index).template?.includes('<%'));
        if (!pendingTemplates.length) break;
        for (const row of pendingTemplates) {
          const source = contentForEntry(positions.book.entries[row.index], row.index);
          const expanded = entryContents.get(row.index);
          // An earlier selected entry may have changed the local variables
          // since this batch was chosen. Never wrap a now literal-only row.
          if (externalIds && !expanded.template?.includes('<%')) continue;
          const template = expanded.privateTemplate ? scopePrivateTemplate(expanded.template) : expanded.template;
          // The private scope belongs to the renderer, not to the author's control flow.
          renderedEntries.set(row.index, await renderTemplate(template, entryContext(row), () => degradedEntries.add(row.index), source));
        }
      }
      if (selection && ordinarySt) recursionTrace.push(...selection.trace.filter(row => row.reason === 'empty-content'));
      // A WORLD_INFO replacement belongs to the final prompt, never to the
      // recursion input. Both seeded and ordinary selection end up here.
      for (const row of selected) {
        if (!selection) row.content = insertionContentForEntry(row);
        const template = entryContents.get(row.index).insertion?.template;
        if (template) row.content = await renderTemplate(template, entryContext(row));
        const sourceBook = positions.book.entries[row.index].sourceBook;
        worldbook.push(sourceBook === undefined ? row : { ...row, sourceBook });
      }
      const block = (content, kind = 'card') => content ? [{ role: 'system', content, kind }] : [];
      const chat = ordinarySt ? scanHistory : projectChat();
      chat.forEach((row, index) => {
        if (definition.sessionUpdates) row.content = templateHistoryContent(history[index], row.content,
          projection.historyTraces[index], definition.sessionUpdates);
        row.content = inlineUpdateHistory(history[index], row.content);
      });
      // Player input remains data. Committed EJS replies and literal tags are
      // already evaluated; only the authored opening needs a first prompt pass.
      for (const row of chat) if (row.id === 'opening' && !row.ejsOriginal && !externalIds?.has(row.id))
        row.content = await renderTemplate(row.content);
      const authorNote = base.authorNote ? { ...base.authorNote,
        content: externalHistory?.authorNote ? base.authorNote.content : await renderExpansion(expand(base.authorNote.content ?? '')) } : undefined;
      const presetRows = presetOptions.prompts && [];
      const projected = writer ? projectPresetVariables(presetOptions, projection.names, macroOptions) : undefined;
      for (const [index, row] of (presetOptions.prompts ?? []).entries()) {
        // A completed row includes literal data, not another macro or EJS source.
        let content = projected?.get(index);
        if (content === undefined && flatReads && !row.marker && !row.system_prompt &&
            !['main', 'jailbreak', 'nsfw', 'enhanceDefinitions', 'charDescription', 'charPersonality', 'worldInfoBefore',
              'worldInfoAfter', 'scenario', 'personaDescription', 'dialogueExamples', 'chatHistory'].includes(row.identifier))
          content = projectStPromptReads(row.content, projection.names, macroOptions);
        // Main and jailbreak can reuse a completed card field. Check the
        // original override decision, not equality with another row's text.
        if (content == null) {
          const completed = externalIds && stPresetPromptContent({ identifier: row.identifier, forbid_overrides: row.forbid_overrides }, completedOverrides);
          content = completed || await renderExpansion(expand(stPresetPromptContent(row, data)));
        }
        presetRows.push({ ...row, content });
      }
      const renderedPersona = globalScanData.personaDescription.trim()
        ? await renderExpansion(persona) : '';
      const preset = presetOptions.preset;
      let continueNudge = '';
      if (continuing && preset?.continue_prefill !== true && preset?.continue_nudge_prompt && preset.continue_nudge_enabled !== false) {
        const source = preset.continue_nudge_prompt;
        // ST passes the regex-projected cyclePrompt to its nudge. Quote the
        // delivered text as data, never as another authored template.
        if (ordinarySt) {
          const nudge = await renderExpansion(expand(source));
          continueNudge = nudge.replace(/{{lastChatMessage}}/gi, () => chat.at(-1).content.trim());
        } else {
          continueNudge = await renderExpansion(expand(source.replace(/{{lastChatMessage}}/gi, () => continuing.content.trim())));
        }
      }
      const updatePrompt = sessionUpdatePrompt(definition.sessionUpdates, base.state);
      const stateMessage = { role: 'system', kind: 'variables', content: JSON.stringify({ stat_data: base.state }) };
      // Match a delivered author entry, not an activation, a directory hit or similar text in chat.
      const stateEntries = new Map();
      if (compactState || formattedState) {
        const seen = new Set();
        for (const { id, index, content } of worldbook) {
          const expansion = entryContents.get(index);
          if (seen.has(id)) stateEntries.delete(id);
          else if (expansion?.hasState && expansion.text === content) stateEntries.set(id, content);
          seen.add(id);
        }
      }
      const nonblankEntries = new Set(worldbook.filter(row => row.content.trim()).map(row => row.index));
      const assemble = window => {
        const result = insertStWorldbook(worldbook, { authorNote, beforeCharacter: block(data.system_prompt),
          character: [...['description', 'personality', 'scenario'].flatMap(key => block(data[key], key)),
            ...(!presetRows && renderedPersona ? [{ role: 'system', content: `[User Persona]\n${renderedPersona}`, kind: 'personaDescription' }] : [])],
          examples: block(data.mes_example, 'mes_example'), chat: window,
          afterChat: [...(panel ? [panel.message] : []), stateMessage, ...block(data.post_history_instructions, 'post_history_instructions'),
            ...(settingEnabled(compiled) ? [...block(SETTING_BOUNDARY_INSTRUCTION, 'setting_boundary'),
              ...block(JSON.stringify({ provisionalEntities: provisionalForPrompt(base.provisionalEntities, identity, base.cycle ?? 1) }), 'provisional_entities')] : [])] });
        // At this point insertion positions are exact. Carry the sources with
        // the message objects, including multiple prefixes on one assistant.
        const bookSources = new Map();
        for (const { messageIndex, entryIndex } of result.trace) {
          if (!Number.isInteger(messageIndex) || !nonblankEntries.has(entryIndex)) continue;
          const message = result.messages[messageIndex];
          if (!bookSources.has(message)) bookSources.set(message, []);
          bookSources.get(message).push(entryIndex);
        }
        result.bookSources = bookSources;
        if (depthContent) {
          const depth = depthPrompt.depth ?? 4, role = depthPrompt.role ?? 'system';
          const anchor = Math.max(0, window.length - depth);
          const insertion = anchor < window.length ? result.messages.findIndex(row => row.id === window[anchor].id)
            : window.length ? result.messages.findLastIndex(row => row.id === window.at(-1).id) + 1
            : panel ? result.messages.indexOf(panel.message) : result.messages.findIndex(row => row.kind === 'variables');
          result.messages.splice(insertion, 0, { role, content: depthContent, kind: 'depth_prompt' });
          for (const row of result.trace) if (Number.isInteger(row.messageIndex) && row.messageIndex >= insertion) row.messageIndex++;
        }
        if (presetRows) {
          result.messages = assembleStPreset({ rows: presetRows, defaultMessages: result.messages, trace: result.trace,
            data, personaDescription: renderedPersona, window, panelMessage: panel?.message, bookSources });
        }
        if (panel && result.messages.filter(row => row === panel.message).length !== 1) throw panelContextError();
        if (stateEntries.size && result.messages.some(row => row.kind === 'worldbook' && row.role === 'system' &&
          stateEntries.get(row.worldbookEntryId) === row.content)) {
          // Keep the anchor until depth prompts and preset markers have been placed. A preset
          // can also name one of its own prompts “variables”; only remove our exact object.
          const at = result.messages.indexOf(stateMessage);
          if (at >= 0) result.messages.splice(at, 1);
        }
        const needsBook = definition.sessionUpdates?.objectRule?.source === 'book';
        if (needsBook) result.templateRuleIndex = deliveredObjectRule(definition, book, result);
        if (updatePrompt && (!needsBook || result.templateRuleIndex !== undefined))
          result.messages.push({ role: 'system', kind: 'template_update', content: updatePrompt });
        if (writingInstruction) result.messages.push({ role: 'system', kind: 'writing_preset', content: writingInstruction });
        if (continuing) {
          const index = result.messages.findIndex(row => row.id === continuing.id);
          const target = index >= 0 ? result.messages.splice(index, 1)[0] : chat.find(row => row.id === continuing.id);
          result.messages.push(target);
          result.messages.push({ role: 'system', kind: 'continueNudge', content: [continueNudge,
            '紧接上面最后一条助手回复的剧情正文继续写，推进人物行动、对话或当前事件，只输出新增的叙事内容，不复述已有正文。末尾的 <UpdateVariable> 等状态块不是故事结尾；不要续写、复读空状态块或只输出变量更新。如有新状态变化，在新增剧情正文之后按原协议输出。'].filter(Boolean).join('\n\n') });
        }
        result.submit = definition.mvuSubmitUpdate?.enabled && result.entries.find(row => !row.sourceBook &&
          declaresMvuSubmit(book.entries[row.index]) && book.entries[row.index].id === row.id &&
          result.messages.some(message => message.kind === 'worldbook' && message.worldbookEntryId === row.id && message.content.includes('mvu_submit_update')));
        if (result.submit && definition.mvuSubmitUpdate.version === 2) {
          result.messages.push({ role: 'system', kind: 'mvu_delivery', content: MVU_DELIVERY_INSTRUCTION });
          result.mvuDelivery = MVU_DELIVERY_V2;
        }
        return result;
      };
      const inputMessageId = text === undefined ? undefined : chat.at(-1).id;
      // A separate /trigger answers the saved player message. Protect it from eviction
      // without creating a second input or turning it into a new attachment target.
      const protectedInputId = triggerOnly && latestMsg?.role === 'user' && latestMsg.is_hidden !== true
        ? latestMsg.id : inputMessageId;
      let assembled = assemble(chat), budgetTrace;
      if (effectiveContextBudget && effectiveContextBudget.enabled !== false) {
        const { maxContext, maxOutputTokens = 0, countTokens = estimateStTokens } = effectiveContextBudget;
        const available = maxContext - maxOutputTokens;
        const count = row => countTokens(row.content, row) + (effectiveContextBudget.countTokens ? 0 : 4);
        const ids = new Set(chat.filter(row => row.id !== continuing?.id).map(row => row.id));
        const fixedTokens = assembled.messages.filter(row => !ids.has(row.id)).reduce((sum, row) => sum + count(row), 0);
        if (fixedTokens > available) throw Object.assign(stError('ST_CONTEXT_BUDGET_EXCEEDED', '固定提示超过可用上下文预算'), { fixedTokens, available });
        let used = fixedTokens, start = chat.length;
        // A preset may place history more than once. Charge the actual projections,
        // never the raw text or an unrelated user-role instruction.
        const messagesById = Map.groupBy(assembled.messages.filter(row => ids.has(row.id)), row => row.id);
        for (let index = chat.length - 1; index >= 0; index--) {
          if (chat[index].id === continuing?.id) continue;
          const rows = messagesById.get(chat[index].id);
          if (!rows) continue;
          const cost = rows.reduce((sum, row) => sum + count(row), 0);
          if (used + cost > available) {
            if (chat[index].id === protectedInputId)
              throw Object.assign(stError('ST_CONTEXT_BUDGET_EXCEEDED', '本轮输入和固定提示超过可用上下文预算'),
                { fixedTokens, available, requiredInputTokens: cost });
            break;
          }
          used += cost; start = index;
        }
        assembled = assemble(chat.slice(start));
        if (panel && assembled.messages.reduce((sum, row) => sum + count(row), 0) > available)
          throw stError('ST_CONTEXT_BUDGET_EXCEEDED', '面板与预设提示超过可用上下文预算');
        budgetTrace = { maxContext, maxOutputTokens, fixedTokens, usedTokens: used,
          retainedMessageIds: chat.filter((row, index) => index >= start || row.id === continuing?.id).map(row => row.id),
          droppedMessageIds: chat.slice(0, start).filter(row => row.id !== continuing?.id).map(row => row.id) };
      }
      assembled.trace.push(...recursionTrace);
      const messages = assembled.messages;
      const slot = panel ? undefined : memorySlot?.({ base, messages });
      let memoryTrace;
      if (slot) {
        const target = continuing?.id ?? inputMessageId;
        const inputIndex = target ? messages.findIndex(row => row.id === target) : -1;
        const tail = messages.findIndex(row => ['template_update', 'writing_preset', 'continueNudge', 'mvu_delivery'].includes(row.kind));
        const index = tail < 0 ? inputIndex : Math.min(inputIndex, tail);
        const unsafe = index < 0 || messages.slice(index).some(row => row.id !== target && base.messages.some(old => old.id === row.id));
        const count = effectiveContextBudget?.countTokens ?? estimateStTokens;
        const cost = row => count(row.content, row) + (effectiveContextBudget?.countTokens ? 0 : 4);
        const maxContext = budgetTrace?.maxContext ?? await memoryWindow?.();
        const reserved = budgetTrace?.maxOutputTokens ?? presetOptions.generation?.maxOutputTokens ?? 0;
        const remaining = Number.isSafeInteger(maxContext) ? maxContext - reserved - messages.reduce((n, row) => n + cost(row), 0) : 0;
        const limit = Math.min(1536, Math.floor(remaining * 0.05));
        const block = { role: 'system', kind: 'rph_memory', content: '' };
        // The context-window lookup above may yield. Read protected material
        // afterwards and bind its exact selected indices before yielding again.
        const { blocks, retain } = typeof slot === 'function' ? slot() : { blocks: slot };
        const selected = [];
        for (const [partIndex, part] of blocks.entries()) {
          const content = [block.content, part].filter(Boolean).join('\n');
          if (cost({ ...block, content }) <= limit) {
            block.content = content;
            selected.push(partIndex);
          }
        }
        if (unsafe || !block.content) memoryTrace = { injected: false, reason: unsafe ? 'unsafe_slot' : !blocks.length ? 'empty' : 'budget' };
        else {
          if (retainMemory && retain) retainMemory(retain(selected));
          messages.splice(index, 0, block);
          if (budgetTrace) budgetTrace.usedTokens += cost(block);
          memoryTrace = { injected: true, tokens: cost(block), limit };
        }
      }
      // Only final messages count. Repeated markers can deliver a single entry
      // several times; a receipt with one position points to the first copy.
      const worldbookDelivery = [], delivered = new Map();
      for (const [messageIndex, message] of messages.entries()) {
        const sources = assembled.bookSources.get(message);
        if (!sources || message.role === 'tool' || !message.content.trim()) continue;
        for (const entryIndex of sources) {
          worldbookDelivery.push({ entryIndex, messageIndex });
          if (!delivered.has(entryIndex)) delivered.set(entryIndex, messageIndex);
        }
      }
      for (const row of assembled.trace) if (Number.isInteger(row.messageIndex)) {
        row.messageIndex = delivered.get(row.entryIndex) ?? null;
        if (row.messageIndex === null) row.disposition = 'not-injected';
      }
      // The seeded receipt is a projection of this very selection.trace, in
      // the same order. Do not infer a position from an ID in an older save.
      if (selection?.execution?.injectionTrace) {
        const empty = new Set(assembled.trace.filter(row => row.reason === 'empty-content').map(row => row.entryIndex));
        for (const [i, row] of selection.execution.injectionTrace.entries()) {
          if (row.disposition !== 'injected') continue;
          const { entryIndex } = selection.trace[i];
          row.messageIndex = delivered.get(entryIndex) ?? null;
          if (row.messageIndex === null) {
            row.disposition = 'not-injected';
            row.reason = empty.has(entryIndex) ? 'empty-content' : 'not-in-prompt';
          }
        }
      }
      const historyStart = messages.findIndex(row => row.kind === 'rph_memory' || history.some(item => item.id === row.id));
      const dynamicTailStart = Math.min(historyStart < 0 ? messages.length : historyStart,
        ...assembled.trace.filter(row => row.placement === 'at_depth' && Number.isInteger(row.messageIndex)).map(row => row.messageIndex));
      const mappedPositions = new Map(positions.mappings.map(item => [item.entryIndex, item]));
      const positionTrace = assembled.trace.flatMap(row => {
        const mapping = mappedPositions.get(row.entryIndex);
        return mapping ? [{ ...row, ...mapping, region: 'dynamic-tail', absoluteIndex: row.messageIndex }] : [];
      });
      const request = freeze({ scope: identity, expectedRevision: snapshot.revision, ...(memoryTrace && { memoryTrace }), messages, worldbook: assembled.entries, worldbookDelivery, userText: text,
        ...(inputMessageId && { inputMessageId }),
        ...(assembled.mvuDelivery ? { mvuDelivery: assembled.mvuDelivery } : assembled.submit && { tools: [mvuSubmitTool()] }),
        ...(Object.keys(presetOptions.generation ?? {}).length ? { generation: presetOptions.generation } : {}),
        ...(continuing ? { operation: 'continue' } : {}),
        ...(budgetTrace ? { contextBudget: budgetTrace } : {}),
        ...(effectiveWorldInfoBudget && effectiveWorldInfoBudget.enabled !== false ||
          recursionTrace.some(row => row.disposition === 'character-filter-rejected' || row.disposition === 'prompt-condition-rejected')
          ? { worldbookTrace: assembled.trace } : {}),
        ...(macroSelection.cursor !== macroStart || base.macroSelection ? { macroSelection } : {}),
        definitionRevision: revision, definitionTurn: base.messages.filter(row => row.role === 'user').length + 1,
        ...(worldbookRevision === undefined ? {} : { worldbookRevision }),
        ...(selection?.execution ? { worldbookExecution: selection.execution } : {}),
        ...(positions.mappings.length ? { promptLayout: { staticPrefixLength: dynamicTailStart, dynamicTailStart }, positionTrace } : {}) });
      return { request, filterContext, templateRuleIndex: assembled.templateRuleIndex,
        issued: assembled.submit && { version: assembled.mvuDelivery ? 2 : 1, entryId: assembled.submit.id } };
    } finally { projection.close(); }
  };
  // Keep the quoted inputs separate from the live prompt caches and configuration.
  // Mutable overlays can change without advancing the card or save revision.
  async function panelInputs(signal) {
    signal?.throwIfAborted();
    const definition = definitionFor ? clone(await definitionFor()) : undefined;
    const world = worldbookFor ? await worldbookFor() : { book: readSessionBook() };
    const source = world.book === compiled.book ? { ...world } : clone(world);
    signal?.throwIfAborted();
    const preset = clone(stPresetFor ? await stPresetFor() : stPreset);
    const globals = clone(globalRegexFor ? await globalRegexFor() ?? [] : globalRegex);
    const allowed = typeof allowCardRegex === 'function' ? await allowCardRegex() : allowCardRegex;
    const persona = personaFor ? await personaFor() : undefined;
    const names = { ...macros, user: persona?.name ?? persona?.userName ?? userName,
      persona: personaFor ? persona?.description || persona?.desc || persona?.bio || persona?.personaDescription || '' : personaDescription };
    signal?.throwIfAborted();
    return { definition, world: source, preset, globals, allowed, names, filterContext: filterFor(source.book), scans: permittedScans(),
      budget: contextBudget && { ...contextBudget }, worldBudget: worldInfoBudget && { ...worldInfoBudget } };
  }
  async function planPanelGeneration({ expectedRevision, content, shouldScan, signal } = {}) {
    const stale = () => stError('ST_PANEL_GENERATE_STALE', '面板生成所需的会话或配置已变化');
    signal?.throwIfAborted();
    if (pending) throw stError('ST_SESSION_BUSY', '已有一轮生成在途');
    if (retired || expectedRevision !== String(snapshot.revision)) throw stale();
    if (typeof content !== 'string' || !content.trim() || typeof shouldScan !== 'boolean') throw panelContextError();
    const head = snapshot, definition = compiled, revision = definitionRevision;
    const sameHead = () => !retired && !pending && !signal?.aborted && snapshot === head &&
      compiled === definition && definitionRevision === revision;
    const sources = await panelInputs(signal);
    if (!sameHead() || (definitionFor && sources.definition.revision !== revision)) throw stale();
    let invalid = false;
    const current = async () => {
      if (!sameHead()) invalid = true;
      if (invalid) return false;
      try {
        const latest = await panelInputs(signal);
        if (!sameHead() || !isDeepStrictEqual(sources, latest)) invalid = true;
      } catch { invalid = true; }
      return !invalid;
    };
    const base = clone(head);
    base.messages = base.messages.filter(row => row.is_hidden !== true);
    base.worldbookSelection ??= { seed: identity.sessionId, cursor: 0 };
    const panel = { message: { role: 'user', content }, sources, shouldScan, signal };
    const { request } = await makeRequest(undefined, base, sources.world.book, sources.world.revision,
      definition, revision, { panel, generationType: 'normal' });
    signal?.throwIfAborted();
    if (request.tools || request.mvuDelivery) throw panelContextError();
    if (!await current()) throw stale();
    return freeze({ messages: request.messages.map(({ role, content }) => ({ role, content })),
      generation: request.generation ?? {}, current });
  }
  function checkOpeningRevision(expectedRevision, signal) {
    active(); signal?.throwIfAborted();
    if (pending) throw stError('ST_SESSION_BUSY', '已有会话操作在途');
    if (expectedRevision !== String(snapshot.revision)) throw stError('PLAY_ACTION_STALE', '开场版本已变化');
  }
  function openingUpdate(text, state, unsupported) {
    if (/<%|<\/?(?:initvar|ui_template_updates|script)\b|<[a-z][^>]*\son\w+\s*=/i.test(text) ||
        (compiled.dialect && text.includes(compiled.dialect.marker))) unsupported();
    const { tokens, visible } = scanUpdateMarkup(text);
    const shape = tokens.map(token => (token.closing ? '/' : '') + token.name).join(' ');
    if (shape && (!compiled.mvu?.core || !['update /update', 'patch /patch', 'update patch /patch /update'].includes(shape))) unsupported();
    if (tokens.length === 4) {
      const outside = visible.slice(tokens[0].end, tokens[1].start) + visible.slice(tokens[2].end, tokens[3].start);
      if (stripVariableCodeFence(stripVariableAnalysis(outside))) unsupported();
    }
    if (!shape) return;
    // Even on tolerant cards a partial sequence is not a complete proposal.
    const update = parseStVariableUpdate(text, state, compiled.dialect, compiled.mvu);
    if (update.errors?.length || !update.changes) unsupported();
    return update;
  }
  function applyOpeningUpdate(candidate, update, state = update.state) {
    const message = candidate.messages[0], before = snapshot.messages[0].data;
    candidate.state = clone(state);
    message.variableChanges = update.changes;
    if (update.evidence) message.variableEvidence = clone(update.evidence);
    else delete message.variableEvidence;
    message.data = compiled.mvuProtocol?.enabled ? buildMvuData(snapshot.state, candidate.state,
      snapshot.mvuProtocol?.registration, before.initialized_lorebooks) : { ...message.data, stat_data: clone(candidate.state) };
    candidate.mvuPromptFeeds = runMvuSubscribers(compiled.mvu, candidate.state, { data: message.data, before });
    validateMvuSnapshot(candidate);
  }
  function generatedOpeningCandidate(text, expectedRevision, signal) {
    checkOpeningRevision(expectedRevision, signal);
    const unsupported = () => { throw stError('ST_GENERATED_OPENING_UNSUPPORTED', '当前开场或变量来源无法安全确认'); };
    const first = snapshot.messages[0];
    if (snapshot.revision !== 0 || snapshot.messages.length !== 1 || first.id !== 'opening' || first.role !== 'assistant' ||
        first.variableChanges || snapshot.forkOrigin || snapshot.parentSessionId || compiled.legacy || compiled.sessionUpdates ||
        !compiled.card.data.first_mes || typeof text !== 'string' || !text.trim() || text === first.content) unsupported();
    // Only a restored head needs a provenance check. Never sample a new clock,
    // consume the live cursor, or use a reconstructed state in the candidate.
    if (restored) {
      const original = initialOpening(unsupported, unsupported, first.swipe_id);
      // A pre-binding save did not persist this optional field. Still compare
      // every piece of evidence the original save could have contained.
      if (!Object.hasOwn(first, 'initialRootBindings')) delete original.messages[0].initialRootBindings;
      original.messages[0].historyCheckpoint = historyCheckpoint(original);
      if (!isDeepStrictEqual(snapshot, original)) unsupported();
    }
    if (readsOpeningState && (parseOpeningInitVariables(first.content, 'first_mes').errors.length ||
        scanUpdateMarkup(first.content).tokens.length)) unsupported();
    const update = openingUpdate(text, snapshot.state, unsupported);
    const candidate = clone(snapshot), message = candidate.messages[0];
    delete candidate.revision;
    message.content = text;
    if (update) applyOpeningUpdate(candidate, update);
    message.historyCheckpoint = historyCheckpoint(candidate);
    if (message.swipes) saveSwipeSlot(message, candidate);
    assertStJson(candidate);
    return candidate;
  }
  function prepareGeneratedOpening({ text, expectedRevision, signal } = {}) {
    return { state: generatedOpeningCandidate(text, expectedRevision, signal).state };
  }
  async function commitGeneratedOpening({ text, expectedRevision, expectedState, signal: external } = {}) {
    const candidate = generatedOpeningCandidate(text, expectedRevision, external);
    if (!isDeepStrictEqual(candidate.state, expectedState)) throw stError('PLAY_ACTION_STALE', '开场变量与预览不一致');
    return commitOpeningCandidate(candidate, 'opening.generated', external);
  }

  // A panel can add derived fields, not turn a fragment into an implicit
  // deletion. Explicit MVU removals have already been applied to expected.
  function coversState(expected, value) {
    if (expected === null || typeof expected !== 'object') return true;
    return value !== null && typeof value === 'object' && Array.isArray(expected) === Array.isArray(value) &&
      Object.keys(expected).every(key => Object.hasOwn(value, key) && coversState(expected[key], value[key]));
  }
  function verifyPanelBase(message, unsupported) {
    const original = initialOpening(unsupported, unsupported, 0), opening = original.messages[0];
    const texts = message.swipes ?? [message.content], selected = message.swipe_id ?? 0;
    if (opening.variableChanges || opening.content === texts[0] || scanUpdateMarkup(opening.content).tokens.length ||
        parseOpeningInitVariables(opening.content, 'first_mes').errors.length ||
        (!message.swipes && (message.variables || message.swipe_info || message.extra)) ||
        !Number.isSafeInteger(selected) || selected < 0 || texts[selected] !== message.content ||
        !isDeepStrictEqual(message.historyCheckpoint, historyCheckpoint(snapshot)) ||
        !isDeepStrictEqual(message.data?.stat_data, snapshot.state)) unsupported();
    // Follow the chosen version, never its neighbour. Author-editable extras
    // can corroborate a checkpoint but cannot supply a panel turn receipt.
    for (let slot = selected; ; ) {
      const receipt = message.panelTurnReplay?.[slot];
      if (slot === 0) {
        if (receipt || message.swipeRevisions?.[0] !== undefined) unsupported();
      } else if (!receipt || receipt.definitionRevision !== definitionRevision ||
          typeof receipt.revision !== 'string' || receipt.revision !== message.swipeRevisions?.[slot] ||
          !Number.isSafeInteger(receipt.from) || receipt.from < 0 || receipt.from >= slot) unsupported();
      const prior = slot === 0 ? opening.data : message.variables?.[receipt.from];
      const data = swipeData(message, slot), point = swipePoint(message, slot);
      const record = slot === selected ? message : message.swipe_info?.[slot]?.extra;
      if (!prior?.stat_data || !data?.stat_data || !usablePoint(point, data, snapshot) || !record ||
          (message.swipes && (!isDeepStrictEqual(data, message.variables?.[slot]) ||
            !isDeepStrictEqual(point, message.swipe_info?.[slot]?.extra?.historyCheckpoint)))) unsupported();
      const update = openingUpdate(texts[slot], prior.stat_data, unsupported);
      if (!update || record.variableChanges !== update.changes || !isDeepStrictEqual(record.variableEvidence, clone(update.evidence))) unsupported();
      const state = { ...clone(update.state), ...receipt?.derived };
      const expected = compiled.mvuProtocol?.enabled ? buildMvuData(prior.stat_data, state,
        snapshot.mvuProtocol?.registration, prior.initialized_lorebooks) : { stat_data: state };
      if (!isDeepStrictEqual(data, expected)) unsupported();
      if (slot === 0) return;
      slot = receipt.from;
    }
  }
  function panelTurnCandidate({ text, data, expectedRevision, signal }) {
    checkOpeningRevision(expectedRevision, signal);
    const unsupported = () => { throw stError('ST_PANEL_TURN_UNSUPPORTED', '无法核对单楼面板的正文、原账或完整更新'); };
    const [message] = snapshot.messages;
    if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision <= 0 || snapshot.messages.length !== 1 ||
        message.id !== 'opening' || message.role !== 'assistant' ||
        message.is_hidden || message.variableRepairLog || message.revisions || compiled.card.data.alternate_greetings?.length ||
        !compiled.cardUi?.iframe || !compiled.authorScripts?.enabled || !compiled.mvu?.core || compiled.mvuSubmitUpdate ||
        compiled.legacy || compiled.dialect || compiled.sessionUpdates || compiled.sessionTemplate ||
        typeof text !== 'string' || text === message.content || !visibleAuthorText(hideProtocolBlocksOnly(stPublicSource(text)))) unsupported();
    assertStJson(data);
    if (!data || Array.isArray(data) || Object.keys(data).length !== 1 || !Object.hasOwn(data, 'stat_data')) unsupported();
    verifyPanelBase(message, unsupported);
    const update = openingUpdate(text, snapshot.state, unsupported);
    if (!update || !coversState(update.state, data.stat_data)) unsupported();
    const generatedState = clone(update.state), state = clone(data.stat_data);
    for (const value of [generatedState, state]) {
      validateState(clone(value));
      if (snapshot.mvuProtocol) validateMvuState(value, snapshot.mvuProtocol.registration);
    }
    return { state, generatedState, update };
  }
  function preparePanelTurn(input = {}) {
    const { state, generatedState } = panelTurnCandidate(input);
    return { state, generatedState };
  }
  async function commitPanelTurn({ text, data, expectedRevision, expectedState, expectedGeneratedState, signal } = {}) {
    const { state, generatedState, update } = panelTurnCandidate({ text, data, expectedRevision, signal });
    if (!isDeepStrictEqual(state, expectedState) || !isDeepStrictEqual(generatedState, expectedGeneratedState))
      throw stError('PLAY_ACTION_STALE', '面板回合与核稿不一致');
    const candidate = clone(snapshot), message = candidate.messages[0];
    delete candidate.revision;
    saveSwipeSlot(message, snapshot);
    const from = message.swipe_id, slot = message.swipes.length;
    const derived = Object.fromEntries(Object.entries(state).filter(([key, value]) => !isDeepStrictEqual(value, generatedState[key])));
    const revision = String(snapshot.revision + 1);
    (message.panelTurnReplay ??= {})[slot] = { from, definitionRevision, revision, derived };
    (message.swipeRevisions ??= {})[slot] = revision;
    message.content = text;
    message.swipe_id = slot;
    delete message.extra;
    delete message.publicationDisplay;
    applyOpeningUpdate(candidate, update, state);
    message.historyCheckpoint = historyCheckpoint(candidate);
    saveSwipeSlot(message, candidate);
    assertStJson(candidate);
    return commitOpeningCandidate(candidate, 'opening.panelTurn', signal);
  }
  async function commitOpeningCandidate(candidate, capability, external) {
    if (typeof readCommittedSnapshot !== 'function') throw stError('ST_API_MESSAGE_READBACK_BINDING', '采用开场须连接正式存档读回端口');
    const revision = snapshot.revision, definition = compiled;
    cancellation = new AbortController();
    const signal = external ? AbortSignal.any([external, cancellation.signal]) : cancellation.signal;
    const operation = Promise.resolve().then(async () => {
      active(); signal.throwIfAborted();
      validateState(clone(candidate.state));
      if (compiled.mvuProtocol?.enabled) await requireMvuAccess(revision);
      if (capability === 'opening.panelTurn') await refreshAuthorGrants();
      if (await assertAccess({ scope: identity, capability, expectedRevision: revision }) !== true)
        throw stError('ST_CAPABILITY_DENIED', '本次开场写入未获确认');
      active(); signal.throwIfAborted();
      if (compiled !== definition) throw stError('PLAY_ACTION_STALE', '开场来源已变化');
      const result = await commit({ scope: identity, expectedRevision: revision, candidate: clone(candidate), signal });
      if (result?.status !== 'applied' || !Number.isSafeInteger(result.revision) || result.revision <= revision)
        throw stError('ST_COMMIT_UNCONFIRMED', '宿主未确认开场写入');
      const saved = await readCommittedSnapshot({ scope: identity, signal });
      active(); signal.throwIfAborted();
      if (!isDeepStrictEqual(saved, { revision: result.revision, ...candidate }))
        throw stError('ST_API_MESSAGE_READBACK', '正式存档读回与开场候选不一致');
      snapshot = clone(saved);
      lastRequest = null;
      for (const listener of listeners) { try { listener(publicSnapshot()); } catch (error) { onDiagnostic(error); } }
      return freeze(clone(snapshot));
    });
    pending = operation;
    try { return await operation; } finally { pending = undefined; }
  }
  function displayCurrentMessage(message, options, displayTime, settledContinuation) {
    const dynamic = personaFor || globalRegexFor || typeof allowCardRegex === 'function';
    const render = () => {
      const display = displayRenderer({ base: settledContinuation ?? snapshot, definition: compiled, revision: definitionRevision,
        bookForDisplay: readSessionBook, displayTime,
        configuration: { names: { ...macros }, globals: currentGlobalRegex, allowed: currentAllowCardRegex },
        allowCache: !dynamic && !currentGlobalRegex.length && currentAllowCardRegex });
      return display(message, options);
    };
    return dynamic ? refreshConfiguration().then(render) : render();
  }
  const choiceSlots = new WeakMap();
  let displaySeed;
  function displayRenderer({ base, definition, revision, bookForDisplay, configuration, allowCache, displayTime = now }) {
    const rules = rulesFor(definition, configuration.globals, configuration.allowed);
    const renderTemplate = (source, row) => renderEjs(source, base, base.messages, definition, bookForDisplay(), {},
      'display', undefined, configuration, row);
    return function display(message, { index, knownDepth, renderedContent, renderedReplacement, skipTemplates, includeMessageTemplate, choiceVersion } = {}) {
      if (ejsRenderer && message.role !== 'user' && message.content.includes('<%') && !message.ejsOriginal &&
          !renderedContent && !externalIds?.has(message.id)) {
        const source = message.role === 'assistant' ? stPublicSource(message.content) : message.content;
        return renderTemplate(source, base.messages[index] ?? message).then(result => {
          if (!result.ok) throw Object.assign(stError(result.error.code, result.text), { ejsOriginal: result.original, ejsError: result.error });
          const rendered = { ...message, content: result.text };
          if (source !== message.content) delete rendered.publicationDisplay;
          if (rendered.content !== message.content) {
            delete rendered.settlementReplay;
            rendered.ejsOriginal = message.content;
          }
          const view = display(rendered, { index, knownDepth, renderedContent: true, renderedReplacement, includeMessageTemplate });
          return result.degraded ? Promise.resolve(view).then(display => ({ ...display, plainText: result.text })) : view;
        });
      }
      const displayChoices = {
        used: false,
        has(rule, template) {
          if (definition.family !== 'st-card' || definition.legacy || message.is_hidden || !definition.rules.includes(rule) ||
              !rule.markdownOnly || !/\{\{random::/i.test(rule.replaceString) || rule.replaceString.includes('<%')) return false;
          if (!choiceSlots.has(rule)) choiceSlots.set(rule, randomTextSlots(template ?? rule.replaceString.replace(/\{\{match\}\}/gi, '$0')));
          return choiceSlots.get(rule).slots.size > 0;
        },
        prepare(rule, template, input) {
          if (!displayChoices.has(rule, template)) return;
          const index = definition.rules.indexOf(rule), { slots, textRuns } = choiceSlots.get(rule);
          const ranges = input.includes('<') && proseRanges(input, true);
          return (offset, match) => {
            if (ranges && !ranges.some(loc => loc.startTag
              ? offset === loc.startOffset && offset + match.length >= loc.endOffset
              : offset >= loc.startOffset && offset < loc.endOffset)) return;
            return {
              accepts(start, end, value) {
                return textRuns.some(run => run.startOffset <= start && end <= run.endOffset) && independentProse(value);
              },
              select(at) {
                const items = slots.get(at);
                if (!items) return;
                displayChoices.used = true;
                const [swipe, edits] = choiceVersion ?? [message.swipe_id ?? 0, message.revisions?.length ?? 0];
                const seed = JSON.stringify([displaySeed ??= randomUUID(), revision, message.id, swipe, edits, index, offset, at]);
                const { total } = rollLegacyWorkshopDice({ notation: '1d' + items.length, seed });
                return items[total - 1];
              },
            };
          };
        },
      };
      return renderStMessage(message, { compiled: definition, snapshot: base, macros: configuration.names, onRuleError, now: displayTime, rules, displayChoices,
        resourceDeclarations, definitionRevision: revision, relaxedDisplayTags, renderEjs, readSessionBook: bookForDisplay, configuration, knownDepth,
        ejsRenderer, renderedReplacement, skipTemplates, includeMessageTemplate, allowCache,
        externalRow: externalIds?.has(message.id), externalVariables: Boolean(externalIds) });
    };
  }
  // A marked row stays protected after an edit or a new turn. Older saves
  // without this host-only header keep their original selection contract.
  function importedRow(row) {
    const marker = readImportedSwipe?.();
    if (marker === undefined) return false;
    if (marker?.messageId === row.id || !marker?.messageId) return true;
    if (marker.invalid !== true) return row === snapshot.messages.at(-1);
    return !snapshot.messages.some(message => message.id === marker.messageId);
  }
  function uncheckpointedImportedTail() {
    const last = snapshot.messages.at(-1);
    return !last.historyCheckpoint && importedRow(last);
  }
  const api = {
    prepareGeneratedOpening, commitGeneratedOpening, preparePanelTurn, commitPanelTurn,
    scope: identity, get compiled() { return compiled; }, refreshDefinition, refreshAuthorGrants, planPanelGeneration,
    readDefinitionApplication: () => freeze({ displayRevision: definitionRevision,
      ...(snapshot.definitionRevision === undefined ? {} : { requestRevision: snapshot.definitionRevision, requestTurn: snapshot.definitionTurn }),
      nextTurn: snapshot.messages.filter(row => row.role === 'user').length + 1 }),
    readSnapshot: () => freeze(clone(snapshot)),
    readSessionBook,
    get bookHead() { return snapshot.bookHead; },
    get revision() { return snapshot.revision; },
    get busy() { return !!pending; },
    readWorldbook(name) {
      active();
      return { ...projectHelperWorldbook(localBook(name), name), revision: String(snapshot.revision) };
    },
    prepareBookContentPatch(proposal) {
      active();
      if (pending) throw stError('ST_SESSION_BUSY', '已有会话操作在途');
      return { changes: checkedBookPatch(proposal).changes };
    },
    async commitBookContentPatch({ binding, input, expectedRevision, expectedChanges }, verify) {
      if (typeof verify !== 'function') throw stError('ST_CAPABILITY_DENIED', '缺少本次世界书核稿授权');
      const proposal = clone({ binding, input, expectedChanges });
      return manageSnapshot('worldbook.write', expectedRevision, () => {
        const change = checkedBookPatch(proposal);
        if (!change.changes.length || !isDeepStrictEqual(change.changes, proposal.expectedChanges))
          throw stError('PLAY_ACTION_STALE', '资料与本次核稿不一致');
        return bookCandidate(change);
      }, undefined, async () => {
        if (await verify() === false) throw stError('ST_CAPABILITY_DENIED', '本次世界书核稿授权已失效');
      });
    },
    async writeWorldbook(input, expectedRevision, verify) {
      active();
      const command = clone(input);
      let result;
      const receipt = await manageSnapshot('worldbook.write', expectedRevision, async () => {
        const change = editSessionBook(compiled.book, localBook(command.name), snapshot, bookSource, command);
        result = change.result;
        if (command.command === 'patchWorldbookEnabled' && !result.changes.length) return null;
        return bookCandidate(change);
      }, undefined, verify);
      return { ...receipt, revision: String(receipt.revision), ...result };
    },
    readBookReferences(version) {
      const reply = snapshot.messages.findLast(row => row.role === 'assistant');
      const receipt = reply?.bookReferences?.[reply.swipe_id ?? 0];
      if (receipt?.version === version && Array.isArray(receipt?.indexes)) return new Set(receipt.indexes);
    },
    readPublicSnapshot: publicSnapshot,
    /** 重命名沿用原数值版本与原子提交端口。 */
    rename(title, { expectedRevision = snapshot.revision } = {}) {
      return manageSnapshot('session.rename', expectedRevision, async () => ({ ...clone(snapshot), title: validateStSessionTitle(title) }));
    },
    /** 用消息 ID 指定楼层；single 删除单条，tail 截断尾部，禁止删除开场白。 */
    deleteMessage(messageId, { mode = 'single', expectedRevision = snapshot.revision } = {}) {
      const index = snapshot.messages.findIndex(row => row.id === messageId);
      if (index < 0) throw stError('TURN_NOT_FOUND', '当前会话没有该楼层');
      if (index === 0) throw stError('ST_OPENING_DELETE_FORBIDDEN', '不能删除开场白楼层');
      if (!['single', 'tail'].includes(mode)) throw stError('ST_MESSAGE_DELETE_MODE', '删除方式须为 single 或 tail');
      return manageSnapshot('message.delete', expectedRevision, async () => {
        const candidate = snapshotPrefix(snapshot, snapshot.messages[index - 1].id);
        // 原档内删除仍需保留后续重放与换版撤销的依据，不按另存分支裁剪。
        if (snapshot.bookEditions) candidate.bookEditions = clone(snapshot.bookEditions);
        if (mode === 'single') {
          const books = deletionBooks(index, candidate);
          const settings = deletionSettings(index, candidate);
          let sharedBook;
          if (!books || worldbookFor && !bookSource)
            sharedBook = worldbookFor ? await worldbookFor() : { book: readSessionBook() };
          let previousPoint = snapshot.messages[index].historyCheckpoint;
          for (let at = index + 1; at < snapshot.messages.length; at++) {
            const original = snapshot.messages[at], message = clone(original);
            let replayedBook;
            delete message.publicationDisplay;
            if (message.role === 'assistant' && message.settlementCheckpoint) {
              books?.restore(candidate, original.settlementCheckpoint);
              const currentWorldbook = sharedBook ?? await books.forTurn(candidate.bookHead);
              // A local edit may have introduced the first probability draw.
              // Only its recorded start can supply a missing selection seed.
              const initial = original.settlementCheckpoint.worldbookSelection;
              if (books && !candidate.worldbookSelection && initial?.cursor === 0 && consumesProbability(currentWorldbook.book))
                candidate.worldbookSelection = clone(initial);
              const checkpoint = historyCheckpoint(candidate);
              const registered = compiled.mvuProtocol?.enabled;
              if (message.swipes?.length > 1 && (registered || !message.variables) &&
                  !isDeepStrictEqual(original.settlementCheckpoint.state, candidate.state)) throw unavailableReplay();
              const { request } = await makeRequest(undefined, candidate, currentWorldbook.book, currentWorldbook.revision, compiled, definitionRevision);
              // A deletion is a replay, not another author callback. The saved commands
              // may differ from the original reply even when the text is unchanged.
              const state = replayReplyState(original, original.swipe_id ?? 0, candidate.state, candidate);
              if (registered) {
                if (!isDeepStrictEqual(original.settlementCheckpoint.mvuProtocol, candidate.mvuProtocol) ||
                    !isDeepStrictEqual(original.data?.schema, candidate.mvuProtocol?.registration)) throw unavailableReplay();
                validateMvuState(state, candidate.mvuProtocol.registration);
              }
              candidate.state = state;
              message.variableChanges ??= 0;
              const data = registered ? buildMvuData(checkpoint.state, state,
                candidate.mvuProtocol.registration, original.data.initialized_lorebooks) : { stat_data: clone(state) };
              message.data = { ...message.data, ...data };
              message.settlementCheckpoint = checkpoint;
              // Replaying a deletion is not another generation. Preserve the
              // request that actually produced this reply, even on a second delete.
              for (const key of ['definitionRevision', 'definitionTurn']) {
                if (original.historyCheckpoint?.[key] !== undefined) candidate[key] = original.historyCheckpoint[key];
              }
              if (request.worldbookExecution) {
                candidate.worldbookExecution = clone(request.worldbookExecution);
                candidate.worldbookSelection = { ...candidate.worldbookSelection, cursor: request.worldbookExecution.replay?.nextCursor ?? candidate.worldbookSelection?.cursor ?? 0 };
              }
              // Restoring a later local edit clears the active reply's effects.
              // Another draft can still belong to the book that was just scanned.
              if (books && bookSource && message.swipes?.length > 1 && candidate.bookHead !== original.historyCheckpoint?.bookHead &&
                  compiled.family === 'st-card' && !isWorkshopSource(compiled.original)) {
                replayedBook = { worldbookRevision: request.worldbookRevision, worldbookExecution: candidate.worldbookExecution,
                  worldbookSelection: candidate.worldbookSelection,
                  originalLength: snapshot.messages.slice(0, at).filter(row => !row.is_hidden).length };
              }
            } else if (original.data?.stat_data) {
              const before = snapshotPrefix(snapshot, snapshot.messages[at - 1].id).state;
              if (message.role === 'assistant' && !isDeepStrictEqual(before, candidate.state)) throw unavailableReplay();
              candidate.state = applyRecordedEdits(before, original.data.stat_data, candidate.state);
              message.data.stat_data = clone(candidate.state);
            }
            if (original.settlementCheckpoint || original.historyCheckpoint?.cardVariableDomains || message.role === 'assistant') {
              const before = original.settlementCheckpoint ?? previousPoint ?? snapshotPrefix(snapshot, snapshot.messages[at - 1].id);
              // A paired user line normally has no checkpoint of its own. A
              // missing domain after a known nonempty row is not an empty one.
              if (!before.cardVariableDomains && previousPoint && !sameCardDomains(previousPoint, before)) throw unavailableReplay();
              if (!sameCardDomains(before, candidate)) {
                if ((message.role === 'assistant' && !original.settlementCheckpoint) ||
                    (message.swipes?.length > 1 && (!message.variables || message.role !== 'assistant'))) throw unavailableReplay();
                candidate.cardVariableDomains = rebaseCardDomains(original, original.swipe_id ?? 0,
                  original.historyCheckpoint, candidate, definitionRevision, before);
              } else if (original.historyCheckpoint?.cardVariableDomains) {
                candidate.cardVariableDomains = clone(original.historyCheckpoint.cardVariableDomains);
              }
            }
            previousPoint = original.historyCheckpoint ?? previousPoint;
            if (books && (original.historyCheckpoint || message.role === 'assistant')) {
              books.restore(candidate, original.historyCheckpoint);
              for (const slot of message.swipes?.keys() ?? []) {
                if (slot === (message.swipe_id ?? 0)) continue;
                const point = message.swipe_info?.[slot]?.extra?.historyCheckpoint;
                books.restore(point, point);
              }
            }
            settings?.(original, message, candidate, at);
            message.historyCheckpoint = historyCheckpoint(candidate);
            if (message.variables) {
              message.variables[message.swipe_id ?? 0] = clone(message.data);
              if (message.role === 'assistant' && original.settlementCheckpoint && message.swipes?.length > 1) {
                saveSwipeSlot(message, candidate);
                rebaseOtherSwipes(original, message, replayedBook);
              }
            }
            candidate.messages.push(message);
          }
          // A definition switch can have installed a new head after the last
          // saved message. Keep that edition and the references needed by undo.
          if (books && snapshot.bookHead !== snapshot.messages.at(-1).historyCheckpoint?.bookHead)
            books.restore(candidate, snapshot);
        }
        if (compiled.mvu?.core && !hasClassicPairSubscriber())
          candidate.mvuPromptFeeds = runMvuSubscribers(compiled.mvu, candidate.state);
        return candidate;
      });
    },
    listSwipes(messageId) {
      active();
      if (pending) throw stError('TURN_BUSY', '会话操作在途');
      const { row, activeId, texts } = swipeTarget(snapshot, messageId);
      const candidates = texts.map((text, swipeId) => {
        const point = swipePoint(row, swipeId), selected = swipeId === activeId;
        const data = selected ? row.data : row.variables?.[swipeId];
        const available = usablePoint(point, data, snapshot);
        const domains = point?.cardVariableDomains;
        const count = value => Object.keys(value ?? {}).length;
        const preview = Array.from(text.slice(0, 1025)).slice(0, 512).join('');
        return { swipeId, active: selected, preview, truncated: preview.length < text.length,
          revision: row.swipeRevisions?.[swipeId] ?? null, available,
          ...(!available && { reason: 'ST_HISTORY_CHECKPOINT_REQUIRED' }),
          variables: { stat_data: count(data?.stat_data ?? point?.state), chat: count(domains?.chat),
            character: count(domains?.character), script: count(domains?.script) } };
      });
      return { messageId, revision: String(snapshot.revision), activeSwipeId: activeId, candidates };
    },
    /** Hold the same session exclusion as a normal edit until the child rename completes. */
    forkSwipe(messageId, swipeId, expectedRevision, publish) {
      active();
      if (pending) throw stError('TURN_BUSY', '会话操作在途');
      if (!Number.isSafeInteger(swipeId)) throw stError('ST_SWIPE_INPUT', '须指定候选下标');
      const branch = api.createBranchSnapshot(messageId, { expectedRevision, swipeId });
      const task = Promise.resolve().then(() => { active(); return publish(branch); });
      pending = task;
      const release = () => { pending = undefined; };
      task.then(release, release);
      return task;
    },
    /** 服务将包含锚点楼层的快照写入独立五维身份，不改变原会话。 */
    createBranchSnapshot(messageId, { expectedRevision = snapshot.revision, swipeId } = {}) {
      active();
      if (pending) throw stError('ST_SESSION_BUSY', '已有会话操作在途');
      if (expectedRevision !== snapshot.revision) throw stError('PLAY_ACTION_STALE', '存档版本已变化，请重新读取');
      if (swipeId === undefined) return freeze(stSnapshotAtMessage(snapshot, messageId, { importedSwipe: readImportedSwipe?.() }));
      const { row, index, activeId, texts } = swipeTarget(snapshot, messageId);
      if (!Number.isSafeInteger(swipeId) || swipeId < 0 || swipeId >= texts.length)
        throw stError('ST_SWIPE_INPUT', '候选下标无效');
      const point = swipePoint(row, swipeId);
      const data = swipeId === activeId ? row.data : row.variables?.[swipeId];
      if (!usablePoint(point, data, snapshot))
        throw stError('ST_HISTORY_CHECKPOINT_REQUIRED', '该候选缺少完整结算检查点');
      const target = clone(row);
      if (swipeId !== activeId) {
        saveSwipeSlot(target, snapshot);
        restoreSwipeSlot(target, swipeId);
      }
      const prefix = [...snapshot.messages.slice(0, index), target];
      const branch = stSnapshotAtMessage({ ...snapshot, messages: prefix }, messageId);
      branch.state = clone(point.state);
      validateState(clone(branch.state));
      if (compiled.mvuProtocol?.enabled) validateMvuSnapshot(branch);
      return freeze(branch);
    },
    // Adapted from Shikasar7/CicaTavern server/injections.mjs (AGPL-3.0-only):
    // replace matching ids, remove only the owning frame's registrations.
    // See st-compat/vendor/cica-injections/NOTICE.md and LICENSE.upstream.
    injectScanPrompts(owner, prompts, permitted) {
      active();
      const ids = new Set(prompts.map(prompt => prompt.id));
      for (const id of ids) scanPrompts.delete(id);
      for (const prompt of prompts) scanPrompts.set(prompt.id, { owner, prompt: clone(prompt), permitted });
    },
    removeScanPrompts(owner, ids) {
      for (const [id, row] of scanPrompts) if (row.owner === owner && (!ids || ids.includes(id))) scanPrompts.delete(id);
    },
    subscribeState(listener) { active(); listeners.add(listener); return () => listeners.delete(listener); },
    subscribeMvu(event, callback, options) { active(); return mvuRuntime.subscribe(event, callback, options); },
    getMvuData() { active(); mvuRuntime.requireEnabled(); return freeze(clone(snapshot.messages.at(-1).data)); },
    registerMvuSchema(input, { expectedRevision = snapshot.revision } = {}) {
      active(); mvuRuntime.requireEnabled();
      if (pending) throw stError('ST_SESSION_BUSY', '已有生成或变量提交在途');
      cancellation = new AbortController(); const signal = cancellation.signal;
      const operation = (async () => {
        await requireMvuAccess(expectedRevision); signal.throwIfAborted();
        const staged = stageMvuRegistration(snapshot.state, snapshot.mvuProtocol?.registration, input);
        if (staged.unchanged) return freeze({ status: 'unchanged', revision: snapshot.revision, schema: clone(staged.registration) });
        const candidate = clone(snapshot); delete candidate.revision;
        const prepared = await mvuRuntime.prepare({ before: snapshot.state, state: staged.state, registration: staged.registration,
          initializing: !snapshot.mvuProtocol, initialized: snapshot.messages.at(-1).data?.initialized_lorebooks ?? {} });
        candidate.state = prepared.state; candidate.mvuProtocol = { version: 1, registration: staged.registration };
        candidate.messages.at(-1).data = { ...candidate.messages.at(-1).data, ...prepared.data };
        candidate.mvuPromptFeeds = runMvuSubscribers(compiled.mvu, candidate.state, { data: prepared.data, before: snapshot.messages.at(-1)?.data });
        validateState(clone(candidate.state)); validateMvuSnapshot(candidate);
        checkpointVariables(candidate);
        active(); signal.throwIfAborted();
        const result = await commit({ scope: identity, expectedRevision, candidate: clone(candidate), signal });
        active(); signal.throwIfAborted();
        if (result?.status !== 'applied' || !Number.isSafeInteger(result.revision) || result.revision <= expectedRevision)
          throw stError('ST_COMMIT_UNCONFIRMED', 'MVU schema 注册或迁移未确认');
        snapshot = { revision: result.revision, ...candidate };
        for (const listener of listeners) { try { listener(publicSnapshot()); } catch (error) { onDiagnostic(error); } }
        return freeze({ status: 'applied', revision: snapshot.revision, schema: clone(staged.registration) });
      })();
      pending = operation; void operation.then(() => { pending = undefined; }, () => { pending = undefined; }); return operation;
    },
    parseMvuMessage(text, oldData = api.getMvuData()) {
      active(); mvuRuntime.requireEnabled();
      if (pending) throw stError('ST_SESSION_BUSY', '已有生成或变量提交在途');
      const operation = (async () => {
        await requireMvuAccess();
        if (typeof text !== 'string') throw stError('ST_MVU_MESSAGE_PAYLOAD', 'MVU 解析需要消息字符串');
        validateMvuState(oldData.stat_data, snapshot.mvuProtocol?.registration);
        const hasEnvelope = scanUpdateMarkup(text).tokens.some(token => !token.closing);
        const wrapped = hasEnvelope ? text : `<Update>${text}</Update>`;
        const prepared = await mvuRuntime.prepare({ before: oldData.stat_data, state: oldData.stat_data,
          registration: snapshot.mvuProtocol?.registration, initialized: oldData.initialized_lorebooks ?? {},
          text: wrapped, dialect: compiled.dialect, parse: true });
        await requireMvuAccess();
        return freeze(clone(prepared.data));
      })();
      pending = operation; void operation.then(() => { pending = undefined; }, () => { pending = undefined; }); return operation;
    },
    replaceMvuData(data, { expectedRevision = snapshot.revision } = {}) {
      active(); mvuRuntime.requireEnabled();
      if (expectedRevision !== snapshot.revision) throw stError('ST_MVU_STALE', 'MVU 状态已变化，请重新读取');
      validateMvuState(data?.stat_data, snapshot.mvuProtocol?.registration);
      return api.writeCardVariables(data, { type: 'message', message_id: snapshot.messages.length - 1 }, 'replace');
    },
    lastRequest: () => lastRequest,
    setChatMessages(updates, { refresh = 'affected' } = {}) {
      active();
      if (pending) throw stError('ST_SESSION_BUSY', '已有生成或消息提交在途');
      if (!['none', 'affected', 'all'].includes(refresh)) throw stError('ST_API_MESSAGE_REFRESH', 'refresh 需要 none、affected 或 all');
      if (typeof readCommittedSnapshot !== 'function') throw stError('ST_API_MESSAGE_READBACK_BINDING', '消息写入须连接正式存档读回端口');
      cancellation = new AbortController(); const signal = cancellation.signal, expectedRevision = snapshot.revision;
      const operation = (async () => {
        if (await assertAccess({ scope: identity, capability: 'message.edit', expectedRevision }) !== true)
          throw stError('ST_CAPABILITY_DENIED', '当前会话未获消息编辑权限');
        active(); signal.throwIfAborted();
        const candidate = clone(snapshot); delete candidate.revision;
        const affected = applyChatMessageUpdates(candidate.messages, updates);
        if (!affected.length) return;
        const latest = candidate.messages.at(-1);
        const selectOnly = Number.isSafeInteger(latest.swipe_id) && updates.every(update =>
          (update.message_id === -1 || update.message_id === candidate.messages.length - 1) &&
          update.swipe_id === latest.swipe_id && Object.keys(update).every(key => key === 'message_id' || key === 'swipe_id'));
        // applyChatMessageUpdates validates the ordinary command first, but its
        // synthesized empty slots cannot serve as evidence of an imported value.
        const importedSelection = affected.some(index => {
          const old = snapshot.messages[index];
          return importedRow(old) && (old.swipe_id !== candidate.messages[index].swipe_id || updates.some(update =>
            Object.hasOwn(update, 'swipe_id') && (update.message_id < 0 ? snapshot.messages.length + update.message_id : update.message_id) === index));
        });
        if (importedSelection) {
          if (!selectOnly) throw importedSwipeError();
          selectImportedSwipe(snapshot, identity, readImportedSwipe(), candidate, latest.swipe_id);
        }
        // Inspect the submitted value, not the slot after host evidence has
        // been restored. Even a verbatim copy of a checkpoint is a guest key.
        const extra = updates[0].extra;
        const extraOnly = updates.length === 1 && affected[0] === candidate.messages.length - 1 &&
          Object.keys(updates[0]).every(key => key === 'message_id' || key === 'extra') &&
          extra && typeof extra === 'object' && !Array.isArray(extra) && !Object.hasOwn(extra, 'historyCheckpoint');
        for (const index of importedSelection ? [] : affected) {
          const row = candidate.messages[index], old = snapshot.messages[index];
          const selected = row.swipe_id ?? 0;
          const trackTemplate = tracksReplyTemplate(old);
          if (trackTemplate) {
            if (row.role !== old.role) {
              delete row.ejsOriginal;
              delete row.inactiveEjsOriginals;
            } else selectReplyTemplate(row, old.swipe_id ?? 0, selected);
          }
          const currentReply = old.role === 'assistant' && old.id !== 'opening' && old.settlementCheckpoint &&
            candidate.definitionRevision === definitionRevision && compiled.family === 'st-card' && !isWorkshopSource(compiled.original);
          const replySelection = selectOnly && currentReply && selected < old.swipes?.length;
          const settingSelection = replySelection && settingEnabled(compiled);
          if (selected !== (old.swipe_id ?? 0)) {
            const point = pointBeforeSwitch(old, selected, snapshot);
            if (point && index === candidate.messages.length - 1) {
              if (point.cardVariableDomains) candidate.cardVariableDomains = clone(point.cardVariableDomains);
              else delete candidate.cardVariableDomains;
              if (replySelection) restoreReplyBook(candidate, old, selected, point);
              // Restore the original target's discoveries, not the previous
              // reply's or a helper-supplied copy. Switching is not a new turn.
              if (settingSelection && point.definitionRevision === definitionRevision) {
                for (const key of ['provisionalEntities', 'settingRequestIds']) {
                  if (Object.hasOwn(point, key)) candidate[key] = clone(point[key]);
                  else delete candidate[key];
                }
                delete row.publicationAudit;
              }
            }
          }
          const unchangedData = slot => row.role === old.role && isDeepStrictEqual(swipeData(old, slot), swipeData(row, slot));
          // Scripts may edit extra, but only the previous copy of this slot
          // can supply its update receipt or host checkpoint.
          for (const [slot, text] of (row.swipes ?? [row.content]).entries()) {
            if (typeof text !== 'string') throw stError('ST_API_MESSAGE_INPUT', '候选正文须为文本');
            const info = row.swipe_info?.[slot], original = swipePoint(old, slot);
            const changed = text !== (old.swipes ?? [old.content])[slot];
            if (changed) (row.swipeRevisions ??= {})[slot] = String(expectedRevision + 1);
            if (trackTemplate && changed && slot === selected) delete row.ejsOriginal;
            const evidence = changed || row.role !== old.role ? undefined
              : slot === (old.swipe_id ?? 0) ? old : old.swipe_info?.[slot]?.extra;
            if (slot === selected) copyUpdateEvidence(evidence, row);
            if (info && typeof info === 'object' && !info.extra && (original || evidence?.variableUpdate)) info.extra = {};
            if (info?.extra && typeof info.extra === 'object') {
              copyUpdateEvidence(evidence, info.extra);
              delete info.extra.historyCheckpoint;
              // Text edits invalidate the old reply's diagnostics, not the
              // independently saved chat, character and script variables.
              if (original && unchangedData(slot)) info.extra.historyCheckpoint = clone(original);
            }
          }
          // A new single reply may have only the message checkpoint until
          // its first metadata edit. Never repair a missing multi-swipe point.
          const metadataWrite = extraOnly && currentReply && settingEnabled(compiled) && old.data?.stat_data &&
            (!old.variables || isDeepStrictEqual(old.variables[selected], old.data)) &&
            (old.swipes ? old.variables && hasCurrentSwipePoint(old)
              : selected === 0 && isDeepStrictEqual(old.historyCheckpoint, historyCheckpoint(snapshot)) &&
                (!old.swipe_info || isDeepStrictEqual(old.swipe_info[0]?.extra?.historyCheckpoint, old.historyCheckpoint)));
          if ((settingSelection || metadataWrite) && row.extra === row.swipe_info?.[selected]?.extra &&
              !Object.hasOwn(old.extra ?? {}, 'historyCheckpoint')) {
            const point = metadataWrite ? old.historyCheckpoint : old.swipe_info?.[selected]?.extra?.historyCheckpoint;
            const cycle = snapshot.cycle ?? 1;
            if (point?.definitionRevision === definitionRevision && usablePoint(point, row.data, snapshot) &&
                (point.cycle ?? 1) === cycle && isDeepStrictEqual(point, row.extra?.historyCheckpoint) &&
                Array.isArray(point.provisionalEntities) && point.provisionalEntities.every(item =>
                  item?.status === 'provisional' && item.origin === 'improvised' && item.cycle === cycle && isDeepStrictEqual(item.scope, identity))) {
              const { historyCheckpoint, ...metadata } = row.extra;
              row.extra = metadata;
            }
          }
          if (selected !== (old.swipe_id ?? 0) || row.role !== old.role || !isDeepStrictEqual(row.data, old.data)) {
            const point = row.swipe_info?.[selected]?.extra?.historyCheckpoint;
            if (point) row.historyCheckpoint = clone(point);
            else delete row.historyCheckpoint;
          }
          for (const log of [row.variableSubmissions, row.rollPoolReceipts, row.bookReferences, row.inactiveEjsOriginals]) {
            for (const slot of Object.keys(log ?? {})) {
              if (row.role !== old.role || (row.swipes ?? [row.content])[slot] !== (old.swipes ?? [old.content])[slot])
                delete log[slot];
            }
          }
          if (row.settlementReplay) for (const slot of Object.keys(row.settlementReplay)) {
            if (Number(slot) >= (row.swipes?.length ?? 1) || !unchangedData(Number(slot))) delete row.settlementReplay[slot];
          }
        }
        if (!importedSelection && affected.includes(candidate.messages.length - 1) && latest.data?.stat_data)
          candidate.state = clone(latest.data.stat_data);
        validateState(clone(candidate.state));
        if (compiled.legacy) renderLegacyWorkshopPanels(compiled.legacy, candidate.state);
        if (!importedSelection && compiled.mvu?.core) {
          const point = selectOnly && classicSwipePoint(snapshot.messages.at(-1), latest.swipe_id);
          if (point && point.definitionRevision === candidate.definitionRevision) {
            candidate.mvuPromptFeeds = clone(point.mvuPromptFeeds);
            if (point.definitionTurn === undefined) delete candidate.definitionTurn;
            else candidate.definitionTurn = point.definitionTurn;
          } else if (!keepsClassicFeeds(candidate, updates)) {
            candidate.mvuPromptFeeds = runMvuSubscribers(compiled.mvu, candidate.state);
          }
        }
        if (compiled.mvuProtocol?.enabled) validateMvuSnapshot(candidate);
        // A metadata or earlier-row edit is not a settlement of the imported reply.
        if (!uncheckpointedImportedTail()) latest.historyCheckpoint = historyCheckpoint(candidate);
        const result = await commit({ scope: identity, expectedRevision, candidate: clone(candidate), signal,
          ...(importedSelection && { importedSelection }) });
        active(); signal.throwIfAborted();
        if (result?.status !== 'applied' || !Number.isSafeInteger(result.revision) || result.revision <= expectedRevision)
          throw stError('ST_COMMIT_UNCONFIRMED', '宿主未确认脚本消息写入');
        const saved = await readCommittedSnapshot({ scope: identity, signal });
        active(); signal.throwIfAborted();
        if (!isDeepStrictEqual(saved, { revision: result.revision, ...candidate }))
          throw stError('ST_API_MESSAGE_READBACK', '该脚本的写入失败了：正式存档读回与消息写入候选不一致');
        snapshot = clone(saved);
        cardVariables = snapshot.cardVariableDomains ?? { chat: {}, character: {}, script: {} };
        const projection = publicSnapshot();
        for (const listener of listeners) { try { listener(projection); } catch (error) { onDiagnostic(error); } }
      })();
      pending = operation; void operation.then(() => { pending = undefined; }, () => { pending = undefined; }); return operation;
    },
    editMessage(messageId, text, { requestId, expectedRevision = snapshot.revision } = {}) {
      active();
      if (pending) throw stError('ST_SESSION_BUSY', '已有生成或消息提交在途');
      const message = snapshot.messages.find(row => row.id === messageId);
      if (!message || !['user', 'assistant'].includes(message.role)) throw stError('TURN_NOT_FOUND', '只能编辑当前会话的玩家或助手消息');
      if (typeof text !== 'string' || !text.trim()) throw stError('ST_SESSION_INPUT', '消息正文不能为空');
      if (expectedRevision !== snapshot.revision) throw stError('PLAY_ACTION_STALE', '消息版本已变化，请重新编辑');
      cancellation = new AbortController(); const signal = cancellation.signal;
      const operation = (async () => {
        if (await assertAccess({ scope: identity, capability: 'message.edit', expectedRevision }) !== true)
          throw stError('ST_CAPABILITY_DENIED', '当前会话未获消息编辑权限');
        active(); signal.throwIfAborted();
        const candidate = clone(snapshot); delete candidate.revision;
        const target = candidate.messages.find(row => row.id === messageId);
        target.revisions = [...(target.revisions ?? []), { requestId: requestId ?? `edit-${expectedRevision + 1}`, operation: 'edit', text: target.content }];
        target.content = text;
        delete target.variableUpdate; // 手改不重新执行协议，不能借用原稿的提交诊断。
        if (target.bookReferences) delete target.bookReferences[target.swipe_id ?? 0];
        if (target.rollPoolReceipts) delete target.rollPoolReceipts[target.swipe_id ?? 0];
        if (target.variableSubmissions) delete target.variableSubmissions[target.swipe_id ?? 0];
        if (target.swipes) target.swipes[target.swipe_id ?? 0] = text;
        if (target.role === 'assistant') (target.swipeRevisions ??= {})[target.swipe_id ?? 0] = String(expectedRevision + 1);
        delete target.publicationDisplay;
        if (text !== message.content || !tracksReplyTemplate(message)) delete target.ejsOriginal;
        const result = await commit({ scope: identity, expectedRevision, candidate: clone(candidate), signal });
        active(); signal.throwIfAborted();
        if (result?.status !== 'applied' || !Number.isSafeInteger(result.revision) || result.revision <= expectedRevision)
          throw stError('ST_COMMIT_UNCONFIRMED', '宿主未确认消息编辑');
        snapshot = { revision: result.revision, ...candidate };
        for (const listener of listeners) { try { listener(publicSnapshot()); } catch (error) { onDiagnostic(error); } }
        return freeze({ status: 'applied', revision: snapshot.revision });
      })();
      pending = operation; void operation.then(() => { pending = undefined; }, () => { pending = undefined; }); return operation;
    },
    regenerate(messageId, options = {}) {
      if (options.expectedRevision !== undefined && options.expectedRevision !== snapshot.revision)
        throw stError('PLAY_ACTION_STALE', '消息版本已变化，请重新读取');
      const message = snapshot.messages.at(-1), input = snapshot.messages.at(-2);
      if (message?.id !== messageId || message.role !== 'assistant' || input?.role !== 'user' || !message.settlementCheckpoint)
        throw stError('PLAY_OPERATION_UNSUPPORTED', '只有带结算检查点的最后助手楼可以重生成');
      return generateTurn(input.content, options, message);
    },
    switchSwipe(messageId, { swipeId, direction, requestId, expectedRevision = snapshot.revision } = {}) {
      const message = snapshot.messages.find(row => row.id === messageId);
      if (!message || message.role !== 'assistant' || !(message.swipes?.length > 1))
        throw stError('PLAY_OPERATION_UNSUPPORTED', '该助手楼没有多个候选回复');
      if (swipeId === undefined && !['prev', 'next'].includes(direction))
        throw stError('ST_SWIPE_INPUT', '切换须指定 swipeId 或 prev/next');
      const targetId = swipeId ?? (message.swipe_id ?? 0) + (direction === 'prev' ? -1 : 1);
      if (!Number.isSafeInteger(targetId) || targetId < 0 || targetId >= message.swipes.length)
        throw stError('ST_SWIPE_INPUT', '候选回复下标超出范围');
      const importedSelection = importedRow(message);
      return manageSnapshot('message.swipe', expectedRevision, async () => {
        if (importedSelection) {
          const candidate = clone(snapshot);
          selectImportedSwipe(snapshot, identity, readImportedSwipe(), candidate, targetId);
          return candidate;
        }
        pointBeforeSwitch(message, targetId, snapshot);
        const candidate = clone(snapshot), target = candidate.messages.find(row => row.id === messageId);
        saveSwipeSlot(target, snapshot);
        const point = restoreSwipeSlot(target, targetId);
        if (!target.data && target.id === 'opening') {
          const path = openingChoices(compiled.card.data)[targetId]?.path ?? 'alternate_greetings';
          const base = openingInitial(compiled, targetId, target.initialRootBindings);
          const before = openingState(target.content, path, base, onDiagnostic);
          const update = compiled.mvuSubmitUpdate?.enabled ? { state: before }
            : parseStVariableUpdate(target.content, before, compiled.dialect, compiled.mvu);
          target.data = compiled.mvuProtocol?.enabled ? buildMvuData(before, update.state,
            candidate.mvuProtocol?.registration, snapshot.messages[0].data?.initialized_lorebooks ?? {}) : { stat_data: clone(update.state) };
        }
        if (target === candidate.messages.at(-1)) {
          if (point) {
            for (const key of Object.keys(turnFields(candidate))) delete candidate[key];
            Object.assign(candidate, historyCheckpoint(point));
          }
          if (target.data?.stat_data) candidate.state = clone(target.data.stat_data);
          if (compiled.mvu?.core && !classicSwipePoint(message, targetId)) {
            candidate.mvuPromptFeeds = runMvuSubscribers(compiled.mvu, candidate.state,
              { data: target.data, before: snapshot.messages.at(-1)?.data });
          }
        }
        return candidate;
      }, undefined, undefined, importedSelection);
    },
    continueMessage(messageId = snapshot.messages.at(-1)?.id, options = {}) {
      const message = snapshot.messages.at(-1);
      if (message?.id !== messageId || message?.role !== 'assistant')
        throw stError('PLAY_OPERATION_UNSUPPORTED', '只能续写最后一条助手回复');
      if (message.is_hidden === true) throw stError('PLAY_OPERATION_UNSUPPORTED', '请先取消隐藏最后一条助手回复再续写');
      if (options.expectedRevision !== undefined && options.expectedRevision !== snapshot.revision)
        throw stError('PLAY_ACTION_STALE', '消息版本已变化，请重新读取');
      return generateTurn(undefined, options, undefined, undefined, message);
    },
    async submitAuthorStateDiff(input) {
      active();
      if (pending) throw stError('ST_SESSION_BUSY', '已有生成或变量提交在途');
      if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision !== snapshot.revision)
        throw stError('ST_AUTHOR_STATE_STALE', '作者界面状态已过期，请重新读取');
      if (await assertAccess({scope:identity,capability:'author.state',expectedRevision:snapshot.revision}) !== true)
        throw stError('ST_CAPABILITY_DENIED','当前作品未获作者状态提交权限');
      active();
      if (pending || input.expectedRevision !== snapshot.revision)
        throw stError('ST_AUTHOR_STATE_STALE','作者提交授权返回时状态已变化');
      const diff = applyAuthorStateDiff(snapshot.state,compiled.authorState,input);
      if (!diff.applied.length) return freeze({status:'unchanged',revision:snapshot.revision,applied:[],unmapped:diff.unmapped});
      const data = { ...clone(snapshot.messages.at(-1).data ?? {}), stat_data:diff.state };
      await api.writeCardVariables(data,{type:'message',message_id:snapshot.messages.length-1},'replace');
      return freeze({status:'applied',revision:snapshot.revision,applied:diff.applied,unmapped:diff.unmapped});
    },
    readDisplayMacros: () => freeze(clone(macros)),
    prepareTemplateStatePatch(input) {
      const { changes, omitted } = checkedTemplatePatch(input);
      return { changes, omitted };
    },
    async commitTemplateStatePatch({ templateId, field, value, expectedRevision, expectedChanges, expectedOmitted }, verify) {
      if (typeof verify !== 'function') throw stError('ST_CAPABILITY_DENIED', '缺少本次底栏核稿授权');
      const { changes, omitted, next } = checkedTemplatePatch({ templateId, field, value, expectedRevision });
      if (!changes.length || !isDeepStrictEqual(changes, expectedChanges) || !isDeepStrictEqual(omitted, expectedOmitted))
        throw stError('PLAY_ACTION_STALE', '底栏调整与本次核稿不一致');
      const edits = changes.map(({ path, after }) => ({ path: path.slice(1), value: after }));
      return commitStateEdits({ ...snapshot.state, [field]: next }, edits, templateId, verify);
    },
    editState(input) {
      active();
      if (pending) throw stError('ST_SESSION_BUSY', '已有生成或变量提交在途');
      if (!input || Object.keys(input).some(key => !['expectedRevision', 'path', 'value'].includes(key)) ||
        !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision !== snapshot.revision)
        throw stError('ST_STATE_EDIT_STALE', '状态已更新，请重新读取后修改');
      const next = editStState(snapshot.state, input);
      const originalField = compiled.legacy?.templates.find(row => row.id === input.path[0])?.fields.find(row => row.field === input.path[1]);
      if (originalField?.readonly) throw stError('ST_STATE_EDIT_READONLY', '作者声明该变量固定不变');
      return commitStateEdits(next, [{ path: clone(input.path), value: input.value }]);
    },
    readCardVariables(options) {
      active();
      if (options.type === 'message') {
        const row = snapshot.messages[options.message_id]; if (!row) throw stError('ST_API_MESSAGE_ID', '当前会话没有该楼层');
        return clone(row.variables?.[row.swipe_id ?? 0] ?? row.data ?? {});
      }
      if (options.type === 'script') return clone(cardVariables.script[options.script_id] ?? {});
      return clone(cardVariables[options.type]);
    },
    writeCardVariables(value, options, mode = 'replace') {
      active(); assertStJson(value); if (pending) throw stError('ST_SESSION_BUSY', '生成在途时不能编辑变量');
      cancellation = new AbortController(); const signal = cancellation.signal;
      const operation = (async () => {
      const expectedRevision = snapshot.revision;
      const current = api.readCardVariables(options), next = mode === 'merge' ? mergeStVariables(current, value) : clone(value);
      const candidate = { ...clone(snapshot), state: clone(snapshot.state), messages: clone(snapshot.messages), cardVariableDomains: clone(cardVariables) };
      delete candidate.revision;
      if (options.type === 'message') {
        const row = candidate.messages[options.message_id];
        if (row !== candidate.messages.at(-1)) updateHistoricalState(row, next);
        if (row.settlementReplay && !isDeepStrictEqual(row.data?.stat_data, next.stat_data))
          delete row.settlementReplay[row.swipe_id ?? 0];
        row.data = next;
        delete candidate.messages[options.message_id].publicationDisplay;
        if (options.message_id === candidate.messages.length - 1 && next.stat_data) candidate.state = clone(next.stat_data);
      } else {
        if (options.type === 'script') candidate.cardVariableDomains.script[options.script_id] = next;
        else candidate.cardVariableDomains[options.type] = next;
        recordCardWrite(candidate.messages.at(-1), options, mode, value);
      }
      const independentMvuWrite = compiled.mvuProtocol?.enabled && ['chat', 'character', 'script'].includes(options.type);
      if (!independentMvuWrite) updateEditedFeeds(candidate);
      validateState(candidate.state);
      if (compiled.legacy) renderLegacyWorkshopPanels(compiled.legacy, candidate.state);
      if (independentMvuWrite) {
        // This write needs the usual grant and registration, but it has no
        // new message candidate. Preserve the last settlement and its delta.
        await requireMvuAccess(expectedRevision);
        signal.throwIfAborted();
        if (candidate.mvuProtocol === undefined) validateMvuState(candidate.state);
        else validateMvuSnapshot(candidate);
      } else await attachMvuCandidate(candidate);
      const edited = options.type === 'message' ? candidate.messages[options.message_id] : undefined;
      const tail = candidate.messages.at(-1);
      if (edited && edited !== tail) {
        if (edited.variables) edited.variables[edited.swipe_id ?? 0] = clone(edited.data);
        if (!uncheckpointedImportedTail()) tail.historyCheckpoint = historyCheckpoint(candidate);
      } else if (edited || !uncheckpointedImportedTail()) {
        // Saving an independent domain must not fill an absent imported slot.
        checkpointVariables(candidate);
      }
      const result = await commit({ scope: identity, expectedRevision, candidate: clone(candidate), signal });
      active(); signal.throwIfAborted();
      if (result?.status !== 'applied' || !Number.isSafeInteger(result.revision) || result.revision <= expectedRevision) throw stError('ST_COMMIT_UNCONFIRMED', '变量提交未确认');
      snapshot = { revision: result.revision, ...candidate };
      cardVariables = snapshot.cardVariableDomains;
      const projection = publicSnapshot(); for (const listener of listeners) { try { listener(projection); } catch (error) { onDiagnostic(error); } }
      return clone(compiled.mvuProtocol?.enabled && options.type === 'message' ? snapshot.messages[options.message_id].data : next);
      })();
      pending = operation; void operation.then(() => { pending = undefined; }, () => { pending = undefined; }); return operation;
    },
    // The model boundary captures the same configuration used for this turn.
    // Later polling or a configuration change must not alter its draft.
    createStreamDisplay() {
      return createStStreamDisplay(rulesFor(compiled), { depth: 0, macros, onDiagnostic,
        workshopRules: currentAllowCardRegex ? workshopRegexRules(compiled) : undefined });
    },
    // A refresh of the history must not replace the configuration of an in-flight turn.
    async prepareDisplay({ includeMessageTemplate = true } = {}) {
      active();
      const base = snapshot, definition = compiled, revision = definitionRevision;
      const book = ejsRenderer && readSessionBook();
      const names = { ...macros };
      const { globals, allowed } = displayRegexFor ? await displayRegexFor() : {
        globals: clone(globalRegexFor ? await globalRegexFor() ?? [] : globalRegex),
        allowed: typeof allowCardRegex === 'function' ? await allowCardRegex() : allowCardRegex,
      };
      if (personaFor) {
        const persona = await personaFor();
        names.user = persona?.name ?? persona?.userName ?? names.user;
        names.persona = persona?.description || persona?.desc || persona?.bio || persona?.personaDescription || '';
      }
      active();
      const display = displayRenderer({ base, definition, revision, bookForDisplay: () => book,
        configuration: { names, globals, allowed }, allowCache: false });
      const depths = new Array(base.messages.length);
      for (let index = depths.length - 1, depth = 0; index >= 0; index--) {
        const row = base.messages[index];
        depths[index] = depth;
        if (row.role !== 'system' && !row.is_hidden) depth++;
      }
      return index => display(base.messages[index], { index, knownDepth: depths[index], includeMessageTemplate });
    },
    // Existing synchronous consumers keep their contract. Hosts that enable
    // executable display templates must await displayMessageAsync instead.
    displayMessage(message) { return api.displayMessageAsync(message, true, true, true); },
    displayMessageAsync(message, renderedContent = false, renderedReplacement = false, skipTemplates = false) {
      return displayCurrentMessage(message, { renderedContent, renderedReplacement, skipTemplates });
    },
    repairVariables(input) { return changeVariables(input, false); },
    undoVariableRepair(input) { return changeVariables(input, true); },
    waitForScriptUpdate() { return scriptResult; },
    cancelScriptUpdate() { scriptCancellation?.abort(); },
    send(text, options) { return generateTurn(text, options); },
    command(command, { expectedRevision = snapshot.revision, requestId } = {}) {
      active();
      if (pending) throw stError('ST_SESSION_BUSY', '已有生成或命令提交在途');
      if (expectedRevision !== snapshot.revision) throw stError('ST_COMMAND_STALE', '命令的会话版本已变化，请重新读取');
      const plan = parseStSlashCommand(command);
      assertSlashCommandGrant(plan, compiled.slashCommands);
      if (plan.generates) return generateTurn(plan.commands[0].name === 'send' ? plan.commands[0].text : undefined, { requestId }, undefined, plan);
      cancellation = new AbortController(); const signal = cancellation.signal;
      const operation = (async () => {
        if (await assertAccess({ scope: identity, capability: 'st.command', expectedRevision }) !== true)
          throw stError('ST_CAPABILITY_DENIED', '当前会话未获命令执行权限');
        active(); signal.throwIfAborted();
        const item = plan.commands[0];
        if (item.name === 'echo') return freeze({ status: 'applied', revision: snapshot.revision, pipe: item.text, generated: false, appended: false,
          notification: { text: item.text, severity: item.severity } });
        const candidate = clone(snapshot); delete candidate.revision;
        const selection = clone(snapshot.macroSelection ?? { seed: identity.sessionId, cursor: 0 });
        const startCursor = selection.cursor;
        const message = { id: `user-${expectedRevision + 1}`, role: 'user', content: stMacros(item.text, macros,
          { history: snapshot.messages, variables: cardVariables.chat, now, selection, chatId: identity.sessionId }), data: { stat_data: clone(snapshot.state) } };
        if (selection.cursor !== startCursor || snapshot.macroSelection) candidate.macroSelection = selection;
        if (compiled.mvuProtocol?.enabled && snapshot.mvuProtocol) message.data = buildMvuData(snapshot.state, snapshot.state, snapshot.mvuProtocol.registration, snapshot.messages.at(-1).data.initialized_lorebooks);
        candidate.messages.push(message);
        message.historyCheckpoint = historyCheckpoint(candidate);
        recordSettlement(message, 0, [], false, definitionRevision);
        const result = await commit({ scope: identity, expectedRevision, candidate: clone(candidate), signal });
        active(); signal.throwIfAborted();
        if (result?.status !== 'applied' || !Number.isSafeInteger(result.revision) || result.revision <= expectedRevision)
          throw stError('ST_COMMIT_UNCONFIRMED', '宿主未确认命令追加');
        snapshot = { revision: result.revision, ...candidate };
        for (const listener of listeners) { try { listener(publicSnapshot()); } catch (error) { onDiagnostic(error); } }
        return freeze({ status: 'applied', revision: snapshot.revision, messageId: message.id, pipe: '', generated: false, appended: true });
      })();
      pending = operation; void operation.then(() => { pending = undefined; }, () => { pending = undefined; }); return operation;
    },
    async close() {
      retired = true; undoRepair = undefined; scanPrompts.clear(); scriptCancellation?.abort();
      mvuRuntime.close(); cancellation?.abort();
      if (pending) await pending.catch(() => {});
      await scriptResult;
      listeners.clear();
    },
  };
  function replayReplyState(row, slot, nextBase, target) {
    const data = swipeData(row, slot), saved = swipePoint(row, slot);
    const pair = hasClassicPairSubscriber() ? {} : undefined;
    const state = rebaseSettlement(row, slot, data?.stat_data, nextBase, compiled, definitionRevision, pair);
    if (!pair) return state;
    // No notification is created by deleting a row. Restore a preserved point
    // even when the preceding row had a different feed or no feed at all.
    if (saved?.mvuPromptFeeds === undefined) delete target.mvuPromptFeeds;
    else if (isDeepStrictEqual(row.settlementCheckpoint.state, nextBase)) {
      target.mvuPromptFeeds = clone(saved.mvuPromptFeeds);
    } else {
      const receipt = row.settlementReplay?.[slot];
      if (!pair.original || saved.definitionRevision !== definitionRevision || !usablePoint(saved, data, snapshot) ||
          !Array.isArray(saved.mvuPromptFeeds) || receipt?.templateWritesComplete ||
          (row.swipes?.length > 1 && !isDeepStrictEqual(saved, row.swipe_info?.[slot]?.extra?.historyCheckpoint)))
        throw unavailableReplay();
      if (!Object.hasOwn(receipt, 'pairSegment')) {
        // Older receipts have no operation offsets. Only the earliest possible
        // revision of this slot can rule out an intervening continuation.
        const birth = Number(/^assistant-([1-9]\d*)$/.exec(row.id)?.[1]);
        const firstEdit = receipt.operations.findIndex(op => op.kind === 'manual');
        if (!Number.isSafeInteger(birth + slot) || row.swipeRevisions?.[slot] !== String(birth + slot) ||
            (slot > 0 && row.revisions?.[slot - 1]?.operation !== 'regenerate') ||
            (firstEdit >= 0 && receipt.operations.findLastIndex(op => op.kind !== 'manual') > firstEdit)) throw unavailableReplay();
      }
      // Reproduce the saved subscription from the original operation first.
      // Today's message data cannot stand in for yesterday's auxiliary fields.
      const feeds = runMvuSubscribers(compiled.mvu, saved.state, { beforeState: pair.original });
      if (!isDeepStrictEqual(feeds, saved.mvuPromptFeeds)) throw unavailableReplay();
      target.mvuPromptFeeds = runMvuSubscribers(compiled.mvu, state, { beforeState: pair.replayed,
        ...(pair.requireStateOnly && { unavailablePrevious: unavailableReplay }) });
    }
    return state;
  }
  // 单删只重建一次本轮请求。其他候选从同一轮前状态独立计算，不串用选中回复的结果。
  function rebaseOtherSwipes(original, message, replayedBook) {
    if (compiled.mvuProtocol?.enabled) return;
    const before = original.settlementCheckpoint, after = message.settlementCheckpoint;
    const domainsChanged = !sameCardDomains(before, after);
    for (const slot of message.swipes.keys()) {
      if (slot === (message.swipe_id ?? 0)) continue;
      const extra = message.swipe_info?.[slot]?.extra, data = message.variables[slot];
      const point = extra?.historyCheckpoint;
      if (!data?.stat_data || !usablePoint(point, data, snapshot) || point.definitionRevision !== definitionRevision) {
        if (domainsChanged || !isDeepStrictEqual(before.state, after.state)) throw unavailableReplay();
        continue;
      }
      if (domainsChanged) point.cardVariableDomains = rebaseCardDomains(original, slot, point, after, definitionRevision);
      const state = replayReplyState(original, slot, after.state, point);
      validateState(clone(state));
      point.state = clone(state);
      data.stat_data = clone(state);
      let source = message.historyCheckpoint;
      if (point.bookHead !== source.bookHead) {
        // A continuation owns a different scan. Neither matching cursors nor a
        // matching entry id alone identifies this reply's original execution.
        if (!replayedBook || point.bookHead !== after.bookHead) continue;
        const saved = swipePoint(original, slot), execution = saved.worldbookExecution;
        const start = before.worldbookSelection, end = saved.worldbookSelection;
        if (saved.bookHead !== before.bookHead ||
            saved.worldbookRevision !== replayedBook.worldbookRevision || (saved.cycle ?? 1) !== (after.cycle ?? 1) ||
            original.settlementReplay?.[slot]?.definitionRevision !== definitionRevision ||
            execution?.format !== 'st-worldbook-execution/v1' || execution.messageCount !== replayedBook.originalLength ||
            !start || !end || start.seed !== end.seed || start.seed !== replayedBook.worldbookSelection?.seed) continue;
        const draw = execution.replay;
        if (draw ? draw.seed !== start.seed || draw.cursor !== start.cursor || draw.nextCursor !== end.cursor
          : end.cursor !== start.cursor) continue;
        source = replayedBook;
      }
      for (const key of ['worldbookExecution', 'worldbookSelection']) {
        if (source[key] === undefined) delete point[key];
        else point[key] = clone(source[key]);
      }
    }
  }
  function copyUpdateEvidence(from, to) {
    for (const key of ['templateIssue', 'variableUpdate', 'variableChanges', 'variableEvidence', 'stateUpdateReminder']) {
      if (from?.[key] === undefined) delete to[key];
      else to[key] = clone(from[key]);
    }
  }
  function tracksReplyTemplate(row) {
    return row.role === 'assistant' && row.id !== 'opening' && compiled.family === 'st-card' && !isWorkshopSource(compiled.original);
  }
  // Only host-owned message fields can identify an evaluated reply. A helper
  // may replace swipe_info, including arbitrary fields with these same names.
  function leaveReplyTemplate(row, slot) {
    const revision = row.swipeRevisions?.[slot];
    if (typeof row.ejsOriginal === 'string' && typeof revision === 'string')
      (row.inactiveEjsOriginals ??= {})[slot] = { revision, original: row.ejsOriginal };
    delete row.ejsOriginal;
  }
  function selectReplyTemplate(row, from, to) {
    if (from === to) return;
    leaveReplyTemplate(row, from);
    const saved = row.inactiveEjsOriginals?.[to];
    if (!saved) return;
    if (typeof saved.revision === 'string' && saved.revision === row.swipeRevisions?.[to] && typeof saved.original === 'string')
      row.ejsOriginal = saved.original;
    delete row.inactiveEjsOriginals[to];
  }
  function restoreSwipeSlot(target, id) {
    if (tracksReplyTemplate(target)) selectReplyTemplate(target, target.swipe_id ?? 0, id);
    else delete target.ejsOriginal;
    target.content = target.swipes[id]; target.swipe_id = id;
    delete target.publicationDisplay; delete target.publicationAudit;
    if (target.variables?.[id]) target.data = clone(target.variables[id]);
    else delete target.data;
    const extra = target.swipe_info?.[id]?.extra;
    delete target.extra;
    if (extra) {
      const { historyCheckpoint, ...metadata } = extra;
      if (Object.keys(metadata).length) target.extra = clone(metadata);
    }
    copyUpdateEvidence(extra, target);
    if (extra?.historyCheckpoint) target.historyCheckpoint = clone(extra.historyCheckpoint);
    else delete target.historyCheckpoint;
    return extra?.historyCheckpoint;
  }
  function saveSwipeSlot(message, current) {
    if (!message.swipes) message.swipes = [message.content];
    message.swipe_id ??= 0;
    message.swipe_info ??= message.swipes.map(() => ({ extra: {} }));
    message.variables ??= message.swipes.map(() => null);
    message.swipes[message.swipe_id] = message.content;
    message.variables[message.swipe_id] = clone(message.data ?? {});
    const extra = { ...message.swipe_info[message.swipe_id]?.extra };
    copyUpdateEvidence(message, extra);
    const point = message.id === current.messages.at(-1)?.id ? historyCheckpoint(current) : message.historyCheckpoint;
    if (point) extra.historyCheckpoint = clone(point);
    else delete extra.historyCheckpoint;
    message.swipe_info[message.swipe_id] = { ...message.swipe_info[message.swipe_id], extra };
  }
  // A past reply owns its own book and helper domains. Never take a fresh
  // checkpoint from the end of the chat or reconstruct one from guest data.
  function updateHistoricalState(row, next) {
    if (compiled.mvuProtocol?.enabled || row.role !== 'assistant' || row.id === 'opening' ||
        !next || !Object.hasOwn(next, 'stat_data')) return;
    const slot = row.swipe_id ?? 0, point = row.historyCheckpoint;
    const state = next.stat_data;
    if (isDeepStrictEqual(state, row.data?.stat_data) &&
        (!row.variables || isDeepStrictEqual(state, row.variables[slot]?.stat_data))) return;
    if (!Number.isSafeInteger(slot) || slot < 0 || (row.swipes ? row.swipes[slot] !== row.content : slot !== 0) ||
        (row.variables && !isDeepStrictEqual(row.variables[slot] ?? undefined, row.data)))
      throw stError('ST_HISTORY_CHECKPOINT_REQUIRED', '历史回复与选中候选的状态不一致，无法保存该楼的变量');
    // Imported chats may include a whole swipe group but no host checkpoints.
    if (!point && !row.settlementCheckpoint && !row.settlementReplay &&
        !row.swipe_info?.some(info => info?.extra?.historyCheckpoint)) return;
    // A helper can have assigned extra to a single reply without adding swipes.
    const saved = row.swipe_info?.[slot]?.extra?.historyCheckpoint;
    if (!row.data?.stat_data || !usablePoint(point, row.data, snapshot) ||
        (row.swipes && !row.variables) || ((row.swipes || saved !== undefined) && !isDeepStrictEqual(saved, point)))
      throw stError('ST_HISTORY_CHECKPOINT_REQUIRED', '历史回复缺少可核对的候选检查点');
    if (point.bookHead !== undefined && snapshot.bookEditions[point.bookHead].cardRevision !== bookSource)
      throw stError('ST_WORLDBOOK_SOURCE_CHANGED', '世界书底本已变化，不能自动套用旧副本');
    if (!state || typeof state !== 'object' || Array.isArray(state))
      throw stError('ST_VARIABLE_JSON', '历史回复的 stat_data 需要对象');
    validateState(clone(state));
    point.state = clone(state);
    if (saved) saved.state = clone(state);
  }
  function updateEditedFeeds(candidate) {
    if (!compiled.mvu?.core) return;
    const classicPair = hasClassicPairSubscriber();
    // Historical data, separate variable domains and metadata edits do not
    // change this turn's balance or replace its saved before/after pair.
    if (classicPair && isDeepStrictEqual(candidate.state, snapshot.state)) return;
    candidate.mvuPromptFeeds = runMvuSubscribers(compiled.mvu, candidate.state,
      { beforeState: classicPair ? snapshot.state : undefined });
  }
  // The helper and worldbook read the active slot before message.data. A manual
  // edit must reach both in the same commit without changing another reply.
  function checkpointVariables(candidate) {
    const message = candidate.messages.at(-1);
    message.historyCheckpoint = historyCheckpoint(candidate);
    if (message.swipes) saveSwipeSlot(message, candidate);
    else if (message.variables) message.variables[message.swipe_id ?? 0] = clone(message.data);
  }
  function checkedTemplatePatch(input) {
    active();
    if (pending) throw stError('ST_SESSION_BUSY', '已有会话操作在途');
    if (input?.expectedRevision !== snapshot.revision) throw stError('PLAY_ACTION_STALE', '请重新读取当前底栏');
    const row = snapshot.messages.at(-1), slot = row?.swipe_id ?? 0;
    const receipt = row?.settlementReplay?.[slot];
    // A fresh opening has an explicit state, but no reply receipt or saved
    // per-swipe point until the first change. Never infer a lost point later.
    const freshOpening = row?.id === 'opening' && snapshot.revision === 0 && !row.variables &&
      !row.swipe_info?.[slot]?.extra?.historyCheckpoint && row.swipes?.[slot] === row.content;
    if (row?.role !== 'assistant' || row.is_hidden || !isDeepStrictEqual(row.data?.stat_data, snapshot.state) ||
        !isDeepStrictEqual(row.historyCheckpoint?.state, snapshot.state) ||
        (row.swipes && !freshOpening && !hasCurrentSwipePoint(row)) ||
        ((row.variables || row.swipes && !freshOpening) && !isDeepStrictEqual(row.variables?.[slot]?.stat_data, snapshot.state)) ||
        (row.id !== 'opening' && (!Array.isArray(receipt?.operations) || receipt.definitionRevision !== definitionRevision)))
      throw stError('ST_HISTORY_CHECKPOINT_REQUIRED', '当前回复缺少可核对的底栏状态或结算依据');
    return templateStatePatch(compiled, snapshot.state, input);
  }
  function commitStateEdits(next, edits, templateId, verify) {
    validateState(clone(next));
    if (compiled.legacy) renderLegacyWorkshopPanels(compiled.legacy, next);
    cancellation = new AbortController(); const signal = cancellation.signal;
    const operation = (async () => {
      const expectedRevision = snapshot.revision;
      for (const edit of edits) {
        if (await assertAccess({ scope: identity, capability: 'state.edit', expectedRevision, path: clone(edit.path),
          ...(templateId && { templateId }) }) !== true)
          throw stError('ST_CAPABILITY_DENIED', '当前卡片未获变量编辑权限');
        active(); signal.throwIfAborted();
      }
      const candidate = { ...clone(snapshot), state: next, cardVariableDomains: clone(cardVariables) };
      delete candidate.revision;
      const message = candidate.messages.at(-1);
      if (message) {
        message.data = { ...(message.data ?? {}), stat_data: clone(next) }; delete message.publicationDisplay;
        const receipt = message.settlementReplay?.[message.swipe_id ?? 0];
        if (receipt) for (const edit of edits) receipt.operations.push({ kind: 'manual', value: edit });
      }
      updateEditedFeeds(candidate);
      await attachMvuCandidate(candidate);
      checkpointVariables(candidate);
      const result = await commit({ scope: identity, expectedRevision, candidate: clone(candidate), signal,
        ...(verify && { bookFence: async () => {
          if (await verify() === false) throw stError('ST_CAPABILITY_DENIED', '本次底栏核稿授权已失效');
          active(); signal.throwIfAborted();
        } }) });
      active(); signal.throwIfAborted();
      if (result?.status !== 'applied' || !Number.isSafeInteger(result.revision) || result.revision <= expectedRevision)
        throw stError('ST_COMMIT_UNCONFIRMED', '变量提交未确认');
      snapshot = { revision: result.revision, ...candidate };
      const projection = publicSnapshot();
      for (const listener of listeners) { try { listener(projection); } catch (error) { onDiagnostic(error); } }
      return freeze({ status: 'applied', revision: snapshot.revision, ...(!templateId && edits[0]) });
    })();
    pending = operation; void operation.then(() => { pending = undefined; }, () => { pending = undefined; }); return operation;
  }
  function appendContinuation(original, addition) {
    if (!original || !addition || /\s$/.test(original) || /^\s/.test(addition)) return original + addition;
    const boundary = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Punctuation}]/u;
    return original + (boundary.test(original.at(-1)) || boundary.test(addition[0]) ? '' : ' ') + addition;
  }
  async function changeVariables(raw, undo, scriptFence) {
    active();
    if (pending) throw stError('ST_SESSION_BUSY', '已有生成或变量提交在途');
    const input = clone(raw), row = repairTarget(snapshot, input, undo);
    assertStJson(input);
    const { messageId, swipeId, expectedRevision, patch } = input;
    if (undo) {
      if (!undoRepair || undoRepair.token !== input.undoToken || undoRepair.revision !== expectedRevision ||
          undoRepair.messageId !== messageId || undoRepair.swipeId !== swipeId) throw staleUndo();
    } else {
      if (repairIds.has(input.operationId)) throw stError('ST_VARIABLE_REPAIR_REPLAY', '该修复操作已提交');
      checkRepairPatch(patch, row, compiled, Boolean(scriptFence));
    }
    const operationId = undo ? undoRepair.operationId : input.operationId;
    const paths = undo ? undoRepair.paths : patch.edits?.map(edit => edit.path) ?? [];
    const authorize = async () => {
      if (scriptFence) return scriptFence.verify();
      const issued = row.variableSubmissions?.[swipeId];
      if (!undo && patch.kind === 'block' && /^\s*<ui_template_updates\b/i.test(patch.text) &&
          compiled.sessionUpdates?.objectRule?.source === 'book') {
        const source = row.bookReferences?.[swipeId];
        const current = worldbookFor ? await worldbookFor() : { book: readSessionBook() };
        if (source?.templateRevision !== definitionRevision || source.version !== current.bookVersion ||
            !currentObjectRule(compiled, current.book, source.templateRuleIndex))
          throw stError('ST_VARIABLE_REPAIR_BASELINE', '本候选没有可核对的原面板更新规则');
      }
      if (needsRepairGrant(compiled, row, swipeId)) {
        const { book } = worldbookFor ? await worldbookFor() : { book: readSessionBook() };
        verifyRepairGrant(compiled, issued, book);
        await requireSubmitAccess(expectedRevision, issued.version);
      }
      for (const path of paths) {
        if (await assertAccess({ scope: identity, capability: 'state.edit', path: clone(path), expectedRevision }) !== true)
          throw stError('ST_CAPABILITY_DENIED', '当前卡片未获该路径的变量编辑权限');
      }
    };
    let point, receipt;
    return manageSnapshot(scriptFence ? 'script.update' : undo ? 'variable.undo' : 'variable.repair', expectedRevision, async () => {
      await authorize();
      if (compiled.mvuProtocol?.enabled) await requireMvuAccess(expectedRevision);
      active();
      const candidate = clone(snapshot);
      if (undo) {
        restoreVariables(candidate, undoRepair.before);
      } else {
        point = { token: randomUUID(), operationId, messageId, swipeId, paths, before: captureVariables(snapshot) };
        receipt = await applyRepair(candidate, input, { compiled, mvuRuntime, submittedIds, deliveredRequests });
        checkpointVariables(candidate);
      }
      return candidate;
    }, {
      verify: authorize, scriptFence,
      applied(revision) {
        if (receipt) indexRepair(receipt);
        undoRepair = point && { ...point, revision };
        return { messageId, swipeId, operationId, variableUpdate: clone(snapshot.messages.at(-1).variableUpdate ?? null),
          ...(point && { undoToken: point.token }) };
      },
    });
  }
  function manageSnapshot(capability, expectedRevision, build, repair, bookFence, importedSelection = false) {
    active();
    if (pending) throw stError('ST_SESSION_BUSY', '已有会话操作在途');
    if (expectedRevision !== snapshot.revision) throw stError('PLAY_ACTION_STALE', '存档版本已变化，请重新读取');
    const fence = repair?.scriptFence;
    cancellation = new AbortController();
    const signal = fence ? AbortSignal.any([cancellation.signal, fence.signal]) : cancellation.signal;
    const operation = (async () => {
      if (!fence && await assertAccess({ scope: identity, capability, expectedRevision }) !== true)
        throw stError('ST_CAPABILITY_DENIED', '当前会话未获存档管理权限');
      active(); signal.throwIfAborted();
      const candidate = await build();
      if (capability === 'worldbook.write' && candidate === null) {
        // No commit will run the storage fence. Still check the original grant
        // and binding while this operation owns pending, before acknowledging it.
        if (await bookFence?.() === false) throw stError('ST_CAPABILITY_DENIED', '本次世界书写入授权已失效');
        active(); signal.throwIfAborted();
        return freeze({ status: 'unchanged', revision: expectedRevision });
      }
      delete candidate.revision;
      const last = candidate.messages.at(-1);
      // A version switch made after the last reply belongs to the current
      // session, not to a branch at that historical reply.
      const replayedBeforeSwitch = capability === 'message.delete' && last.historyCheckpoint &&
        last.historyCheckpoint.bookHead !== candidate.bookHead;
      const keepMissing = importedSelection ||
        (capability === 'session.rename' || capability === 'worldbook.write' || capability === 'message.swipe') &&
        uncheckpointedImportedTail();
      if (!repair && !replayedBeforeSwitch && !keepMissing) last.historyCheckpoint = historyCheckpoint(candidate);
      validateState(clone(candidate.state));
      if (compiled.legacy) renderLegacyWorkshopPanels(compiled.legacy, candidate.state);
      if (compiled.mvuProtocol?.enabled) { await requireMvuAccess(expectedRevision); validateMvuSnapshot(candidate); }
      if (repair) {
        if (!fence && await assertAccess({ scope: identity, capability, expectedRevision }) !== true)
          throw stError('ST_CAPABILITY_DENIED', '当前会话已撤回变量操作权限');
        await repair.verify();
      }
      active(); signal.throwIfAborted();
      const result = await commit({ scope: identity, expectedRevision, candidate: clone(candidate), signal,
        ...(importedSelection && { importedSelection }),
        ...(fence && { scriptFence: fence }), ...(bookFence && { bookFence }) });
      active();
      // Once the host has linearized the CAS, later revocation cannot undo it.
      if (!fence || result?.status !== 'applied') signal.throwIfAborted();
      if (result?.status !== 'applied' || !Number.isSafeInteger(result.revision) || result.revision <= expectedRevision)
        throw stError('ST_COMMIT_UNCONFIRMED', '宿主未确认存档管理提交');
      snapshot = { revision: result.revision, ...candidate };
      cardVariables = snapshot.cardVariableDomains ?? { chat: {}, character: {}, script: {} };
      lastRequest = null;
      const details = repair?.applied(result.revision);
      for (const listener of listeners) { try { listener(publicSnapshot()); } catch (error) { onDiagnostic(error); } }
      return freeze({ status: 'applied', revision: snapshot.revision, ...details });
    })();
    pending = operation; void operation.then(() => { pending = undefined; }, () => { pending = undefined; }); return operation;
  }
  // A local edit or a definition switch can clear current effects while the
  // reply still carries the pre-edit book. Regeneration reads today's book,
  // but draws from the original cursor. Do not reset that cursor with effects.
  function clearedReplyEffects(message) {
    const point = message.settlementCheckpoint, after = message.historyCheckpoint;
    const { bookHead, bookEditions, worldbookExecution, worldbookSelection } = snapshot;
    const bound = head => head !== undefined && bookEditions?.[head]?.cardRevision === bookSource &&
      Array.isArray(bookEditions[head].rows);
    if (!bookSource || !point.worldbookSelection || point.worldbookSelection.seed !== worldbookSelection?.seed ||
        !usablePoint(point, undefined, snapshot) || (bookHead !== undefined && !bound(bookHead))) return false;
    if (point.bookHead === undefined) {
      // An implicit base edition has no head to compare. Require the previous
      // host receipt from this revision, not just two missing fields.
      const prior = snapshot.messages.at(-3)?.historyCheckpoint;
      if (!after || after.bookHead !== bookHead || !usablePoint(prior, undefined, snapshot) || prior.bookHead !== undefined ||
          prior.definitionRevision === undefined || prior.definitionRevision !== point.definitionRevision ||
          prior.definitionTurn !== point.definitionTurn || prior.worldbookRevision !== point.worldbookRevision ||
          !isDeepStrictEqual(prior.worldbookSelection, point.worldbookSelection) ||
          !isDeepStrictEqual(prior.worldbookExecution, point.worldbookExecution)) return false;
    }
    if (point.bookHead === bookHead) {
      // No effects before this answer: do not backdate its own cooldowns.
      return point.worldbookExecution === undefined && worldbookExecution !== undefined &&
        after?.bookHead === bookHead && isDeepStrictEqual(after.worldbookExecution, worldbookExecution) &&
        isDeepStrictEqual(after.worldbookSelection, worldbookSelection);
    }
    return bookHead !== undefined && !!point.worldbookExecution && worldbookExecution === undefined &&
      (point.bookHead === undefined ? after.worldbookExecution === undefined : bound(point.bookHead));
  }
  function generateTurn(text, { requestId, guidance } = {}, regenerated, commandPlan, continuing) {
      let committedEvent;
      active();
      if (pending) throw stError('ST_SESSION_BUSY', '已有一轮生成在途');
      const triggerOnly = commandPlan?.generates && text === undefined;
      const generationType = regenerated ? 'regenerate' : continuing ? 'continue' : 'normal';
      if (!continuing && !triggerOnly && (typeof text !== 'string' || !text.trim())) throw stError('ST_SESSION_INPUT', '玩家输入不能为空');
      cancellation = new AbortController(); const signal = cancellation.signal;
      let memoryAccess;
      const generate = async payload => {
        // Both calls use private clones. Only the local execution receipt and
        // its saved checkpoints know the binding for repeated book ids.
        function projectEffects(execution) {
          if (!execution) return;
          for (const effects of [execution.stickies, execution.cooldowns]) {
            for (const effect of effects ?? []) if (effect.entrySource !== undefined) {
              delete effect.entrySource;
              delete effect.entryIndex;
            }
          }
        }
        projectEffects(payload.worldbookExecution);
        for (const message of payload.messages) {
          projectEffects(message.settlementCheckpoint?.worldbookExecution);
          projectEffects(message.historyCheckpoint?.worldbookExecution);
          for (const slot of message.swipe_info ?? []) projectEffects(slot?.extra?.historyCheckpoint?.worldbookExecution);
        }
        if (!memoryAccess) return model.generate({ ...payload, signal });
        const { assertMemoryAccess } = memoryAccess;
        assertMemoryAccess();
        const response = await model.generate({ ...payload, assertMemoryAccess,
          signal: AbortSignal.any([signal, memoryAccess.signal]) });
        assertMemoryAccess();
        return response;
      };
      const operation = (async () => {
        if (commandPlan && await assertAccess({ scope: identity, capability: 'st.command', expectedRevision: snapshot.revision }) !== true)
          throw stError('ST_CAPABILITY_DENIED', '当前会话未获命令执行权限');
        active(); signal.throwIfAborted();
        const currentWorldbook = worldbookFor ? { ...await worldbookFor() } : { book: readSessionBook() };
        active(); signal.throwIfAborted();
        await refreshDefinition(); active(); signal.throwIfAborted();
        const definition = compiled, revision = definitionRevision;
        // Replacing a settled reply reuses its pre-turn state, not the already debited HP.
        const generationBase = regenerated ? clone({ ...snapshot, ...turnFields(regenerated.settlementCheckpoint), messages: snapshot.messages.slice(0, -2) }) : snapshot;
        if (regenerated && definition.family === 'st-card' && !isWorkshopSource(definition.original) && clearedReplyEffects(regenerated))
          delete generationBase.worldbookExecution;
        if (regenerated && !Object.hasOwn(regenerated.settlementCheckpoint, 'macroSelection')) delete generationBase.macroSelection;
        if (regenerated && !Object.hasOwn(regenerated.settlementCheckpoint, 'cardVariableDomains')) delete generationBase.cardVariableDomains;
        if (regenerated && settingEnabled(definition)) {
          // The first answer may have introduced both fields. Neither belongs
          // to the replacement unless it was already in the pre-turn snapshot.
          for (const key of ['provisionalEntities', 'settingRequestIds']) {
            if (!Object.hasOwn(regenerated.settlementCheckpoint, key)) delete generationBase[key];
          }
        }
        const base = consumesProbability(currentWorldbook.book) && generationBase.worldbookSelection === undefined
          ? { ...generationBase, worldbookSelection: { seed: identity.sessionId, cursor: 0 } } : generationBase;
        if (compiled.mvuProtocol?.enabled && regenerated && JSON.stringify(base.mvuProtocol) !== JSON.stringify(snapshot.mvuProtocol))
          throw stError('ST_MVU_SCHEMA_VERSION', '该回复的 schema 已迁移，不能以重生成回退版本');
        const { messages: ignoredMessages, revision: ignoredRevision, ...turnState } = base;
        // Regeneration uses the current local edits, not a stale pre-turn edition.
        if (snapshot.bookHead !== undefined) turnState.bookHead = snapshot.bookHead;
        else delete turnState.bookHead;
        const { bookEditions, ...checkpointState } = turnState;
        const checkpoint = clone(checkpointState);
        const presetInstruction = writingInstructionFor && await writingInstructionFor();
        const writingInstruction = regenerated && guidance ? [presetInstruction, `仅本楼重写的玩家附言：${guidance}`].filter(Boolean).join('\n') : presetInstruction;
        if (requestId && committedRolls.has(requestId)) throw stError('ST_ROLL_POOL_REPLAY', '该请求已提交骰池回执，请读取原楼');
        const poolRequested = authorizeRollPool && ejsRenderer?.createPromptSession;
        // Pin external overlays before the async permission check. A mutable
        // provider must not exchange templates after the digest is approved.
        const promptBook = poolRequested && currentWorldbook.book !== definition.book ? clone(currentWorldbook.book) : currentWorldbook.book;
        if (promptBook !== currentWorldbook.book) currentWorldbook.book.entries.forEach((entry, i) => {
          if (omittedCardEnabled.has(entry)) omittedCardEnabled.add(promptBook.entries[i]);
        });
        const rollPool = poolRequested ? await prepareRollPool(authorizeRollPool, assertAccess, {
          scope: identity, expectedRevision: snapshot.revision, definitionRevision: revision,
          worldbookRevision: currentWorldbook.revision ?? null, digest: promptDigest(definition, promptBook),
        }, { messageId: regenerated?.id ?? continuing?.id ?? `assistant-${snapshot.revision + 1}`,
          swipeId: regenerated ? regenerated.swipes?.length ?? 1 : continuing?.swipe_id ?? 0,
          operation: regenerated ? 'regenerate' : continuing ? 'continue' : 'send', text, guidance }, requestId) : undefined;
        const checkRollPool = async () => {
          if (rollPool?.receipts.length && !await rollPool.allowed())
            throw stError('ST_ROLL_POOL_DENIED', '骰池授权已撤回或版本已变化');
          active(); signal.throwIfAborted();
        };
        const { request, issued, filterContext, templateRuleIndex } = await makeRequest(text, base, promptBook, currentWorldbook.revision, definition, revision,
          { generationType, continuing, triggerOnly, writingInstruction, rollPool, retainMemory(access) { memoryAccess = access; } });
        const checkFilterContext = () => {
          if (filterContext && !isDeepStrictEqual(filterContext, readCharacterFilterContext(characterFilterContext)))
            throw stError('ST_CHARACTER_FILTER_STALE', '角色筛选身份已改变，请重新生成');
        };
        lastRequest = request;
        const joint = request.mvuDelivery === MVU_DELIVERY_V2;
        if (request.tools || joint) await requireSubmitAccess(request.expectedRevision);
        if (joint && requestId && deliveredRequests.has(requestId)) throw stError('ST_MVU_TOOL_REPLAY', '该轮变量操作已提交');
        if (compiled.mvuProtocol?.enabled) {
          await requireMvuAccess(); validateMvuState(base.state, base.mvuProtocol?.registration);
        }
        if (await assertAccess({ scope: identity, capability: 'model.generate', expectedRevision: request.expectedRevision }) !== true)
          throw stError('ST_CAPABILITY_DENIED', '当前卡片未获生成能力');
        // A continuation must add visible prose. Do not spend a generation if
        // the original reply cannot even be projected for that comparison.
        let beforeDisplay, displayConfig, beforeClock;
        if (continuing) {
          const observeClock = settingEnabled(definition) && !ejsRenderer && typeof now === 'function'
            ? () => { const instant = now(); beforeClock = instant.getTime(); return instant; }
            : undefined;
          beforeDisplay = await displayCurrentMessage({ ...continuing, templateIssue: undefined }, undefined, observeClock);
          displayConfig = clone({ macros, currentGlobalRegex, currentAllowCardRegex, definitionRevision });
          active(); signal.throwIfAborted();
        }
        await checkRollPool();
        checkFilterContext();
        // A concurrent display refresh may change the live settings while the writer runs.
        // Keep the card rule objects: their identity determines the workshop dialect.
        const settingDisplay = settingEnabled(definition) ? {
          rules: rulesFor(definition, clone(currentGlobalRegex)), macros: { ...macros },
          cacheable: currentAllowCardRegex && !currentGlobalRegex.length && !personaFor,
        } : undefined;
        const response = await generate(clone(request));
        active(); signal.throwIfAborted();
        let delivery;
        if (joint) {
          try { delivery = parseMvuDelivery(response); }
          catch (error) { onDiagnostic({ kind: 'variableUpdate', status: 'failed', code: error.code }); throw error; }
        }
        const narrative = joint ? delivery.narrative : response?.text;
        if (typeof narrative !== 'string') throw stError('ST_MODEL_RESPONSE', '模型回复缺少正文');
        const turnMacroOptions = { selection: clone(request.macroSelection ?? base.macroSelection ?? { seed: identity.sessionId, cursor: 0 }),
          now: typeof now === 'function' ? now() : now };
        const turnMacroStart = turnMacroOptions.selection.cursor;
        const ejs = await renderEjs(narrative, base, [...base.messages,
          ...(text === undefined ? [] : [{ role: 'user', content: text }])], definition, promptBook, {}, 'prompt', turnMacroOptions);
        active(); signal.throwIfAborted();
        if (!ejs.ok) throw Object.assign(stError(ejs.error.code, ejs.text), { ejsOriginal: ejs.original, ejsError: ejs.error });
        let responseText = ejs.text;
        if (continuing && !hideProtocolBlocksOnly(responseText).replace(/<[^>]*>/g, '').trim())
          throw stError('ST_CONTINUE_EMPTY_NARRATIVE', '续写未返回新增剧情正文，原回复已保留');
        const hasToolSubmission = response.tool_calls != null && !(Array.isArray(response.tool_calls) && !response.tool_calls.length);
        // Inspect only a possible non-reply. An author's display rule can turn
        // a thought into a real monologue or panel; a permanent HUD cannot.
        const requireReply = async (content, state) => {
          if (content.trim() && rulesFor(definition).length) {
            const message = { role: 'assistant', id: regenerated?.id ?? `assistant-${snapshot.revision + 1}`,
              content, data: { stat_data: state } };
            const messages = [...base.messages, ...(text === undefined ? [] : [{ role: 'user', content: text }]), message];
            const display = displayRenderer({ base: { ...base, messages, state }, definition, revision, bookForDisplay: () => promptBook,
              configuration: { names: { ...macros }, globals: currentGlobalRegex, allowed: currentAllowCardRegex }, allowCache: false });
            // The new reply is appended after all swipes, even when rerolling
            // an older one. Use its future display identity without editing it.
            const choiceVersion = regenerated && [regenerated.swipes?.length ?? 1, (regenerated.revisions?.length ?? 0) + 1];
            const view = await display(message, { knownDepth: 0, renderedContent: true, includeMessageTemplate: false, choiceVersion });
            active(); signal.throwIfAborted();
            if (view.appliedRuleIds.length && (view.authorPanel || hasVisibleAuthorContent(view.html))) return;
          }
          throw stError('ST_MODEL_RESPONSE', '模型回复缺少正文');
        };
        if (!continuing && !joint && !hasToolSubmission && stReasoningOnly(responseText))
          await requireReply(responseText, base.state);
        const parseLegacy = () => parseLegacyWorkshopUpdate(definition.legacy, responseText, base.state, { captureOperations: true });
        let parsed = definition.legacy ? parseLegacy() : null;
        let stateUpdateReminder;
        const submitted = result => result.blocks.some(block => block.protocolId?.includes('ui_template_updates'));
        if (compiled.legacy?.templates.length && !submitted(parsed) && requiresUiUpdateThisTurn(request)) {
          const reminder = '这一轮你没有提交状态更新。如果本轮确实没有变化，请明确说明。请只补一组ui_template_updates（使用本轮stat_data和已声明模板），或一句本轮无变化的说明；不要重写或重复刚才的角色正文，不替玩家决定下一步。';
          const { memoryTrace: ignoredTrace, ...originalRequest } = request;
          // The supplement reuses the original book selections but omits two
          // unrelated layers. Only rebase its own positions, not the first call.
          const supplementRequest = clone(originalRequest);
          const offsets = [];
          let kept = 0;
          supplementRequest.messages = supplementRequest.messages.filter(row => {
            offsets.push(kept);
            if (row.kind === 'writing_preset' || row.kind === 'rph_memory') return false;
            kept++;
            return true;
          });
          offsets.push(kept);
          for (const rows of [supplementRequest.worldbookDelivery, supplementRequest.worldbookTrace,
            supplementRequest.worldbookExecution?.injectionTrace, supplementRequest.positionTrace]) {
            for (const row of rows ?? []) {
              if (Number.isInteger(row.messageIndex)) row.messageIndex = offsets[row.messageIndex];
              if (Number.isInteger(row.absoluteIndex)) row.absoluteIndex = offsets[row.absoluteIndex];
            }
          }
          const layout = supplementRequest.promptLayout;
          if (layout) layout.staticPrefixLength = layout.dynamicTailStart = offsets[layout.dynamicTailStart];
          supplementRequest.messages.push({ role: 'assistant', content: responseText },
            { role: 'system', content: reminder, kind: 'state_update_reminder' });
          lastRequest = freeze(clone(supplementRequest));
          if (await assertAccess({ scope: identity, capability: 'model.generate', expectedRevision: request.expectedRevision }) !== true)
            throw stError('ST_CAPABILITY_DENIED', '当前卡片未获生成能力');
          signal.throwIfAborted();
          checkFilterContext();
          const supplement = await generate(supplementRequest);
          active(); signal.throwIfAborted();
          if (typeof supplement?.text !== 'string') throw stError('ST_MODEL_RESPONSE', '模型回复缺少正文');
          const supplementEjs = await renderEjs(supplement.text, base, [...base.messages,
            ...(text === undefined ? [] : [{ role: 'user', content: text }]),
            { role: 'assistant', content: responseText }], definition, promptBook, {}, 'prompt', turnMacroOptions);
          active(); signal.throwIfAborted();
          if (!supplementEjs.ok) throw Object.assign(stError(supplementEjs.error.code, supplementEjs.text), { ejsOriginal: supplementEjs.original, ejsError: supplementEjs.error });
          responseText += '\n\n' + supplementEjs.text;
          parsed = parseLegacy();
          stateUpdateReminder = { attempts: 1, outcome: submitted(parsed) ? 'submitted' : 'not-submitted' };
        }
        let update, rejectedInline = false;
        let subscriberBeforeState;
        const operations = [];
        try {
          if (joint) {
            const markup = scanUpdateMarkup(responseText);
            if (markup.tokens.length || /<\/?ui_template_updates\b/i.test(responseText))
              throw stError('ST_VARIABLE_DIALECT_CONFLICT', '联合回复的正文不能夹带变量更新块');
            if (!visibleAuthorText(hideProtocolBlocksOnly(markup.visible))) throw stError('ST_MVU_DELIVERY_INVALID', '联合回复缺少可见正文');
            const { operations } = delivery;
            update = { state: applyMvuOperations(operations, base.state), submitted: true,
              changes: operations.filter(row => row.op !== 'test').length,
              evidence: [{ protocolId: MVU_DELIVERY_V2, operations, ...(requestId && { requestId }) }] };
          } else if (compiled.mvuProtocol?.enabled) update = await mvuRuntime.prepare({ before: base.state, state: base.state,
            registration: base.mvuProtocol?.registration, initialized: base.messages.at(-1).data?.initialized_lorebooks ?? {},
            text: responseText, dialect: compiled.dialect, parse: true });
          else if (parsed) {
            update = { state: parsed.candidate, changes: parsed.updates.length, evidence: parsed.blocks };
            if (parsed.steps.length) operations.push({ kind: 'legacy', value: parsed.steps });
          } else {
            try {
              const classic = hasClassicStMvuCore(definition);
              const mvu = classic ? { ...definition.mvu, atomicCommands: true } : definition.mvu;
              update = parseStVariableUpdate(responseText, base.state, definition.dialect, mvu, operations);
              // A historical swipe can change the preceding message without
              // changing the pre-turn balance used by this settlement.
              if (classic && !hasToolSubmission) {
                // The end event precedes the net-change check. Even when all
                // operations fail, a complete patch ran against this base.
                const completePatches = !request.tools && operations.length > 0 && operations.every(op => op.kind === 'patch') &&
                  !update.errors?.some(e => e.code === 'ST_VARIABLE_INCOMPLETE');
                if (!update.errors?.length || completePatches) subscriberBeforeState = base.state;
              }
            } catch (error) {
              // Only a syntax error in the optional inline channel can be separated
              // from prose. Validation, tool grants and the durable commit stay strict.
              if (!definition.mvu?.tolerant || definition.family !== 'st-card' || definition.dialect || request.tools || hasToolSubmission ||
                  !inlineSyntaxFailure(error.code) || !(error.cause instanceof SyntaxError) ||
                  !visibleAuthorText(hideProtocolBlocksOnly(stPublicSource(responseText)))) throw error;
              onDiagnostic({ kind: 'variableUpdate', status: 'failed', code: error.code });
              operations.length = 0;
              rejectedInline = true;
              update = { state: clone(base.state), changes: 0, errors: [{ code: error.code }] };
            }
            if (!rejectedInline && (definition.sessionUpdates?.objectRule?.source !== 'book' || templateRuleIndex !== undefined))
              update = applySessionUpdates(definition.sessionUpdates, responseText, update, operations);
          }
          if (hasToolSubmission) {
            if (!request.tools) throw stError('ST_MVU_DENIED', '本次请求没有签发变量工具');
            if (update.changes || update.submitted || update.errors?.length)
              throw stError('ST_VARIABLE_DIALECT_CONFLICT', '不得同时提交正文更新块和变量工具');
            update = applyMvuSubmission(response.tool_calls, submittedIds, base.state, responseText);
            responseText = update.text;
            if (!continuing && stReasoningOnly(responseText)) await requireReply(responseText, update.state);
          }
          validateState(clone(update.state));
        } catch (error) {
          onDiagnostic({ kind: 'variableUpdate', status: 'failed', code: error.code ?? error.name });
          throw error;
        }
        const issues = [...(update.errors ?? []).map(e => e.code), ...(update.templateIssue ? [update.templateIssue] : [])];
        const replayable = !joint && !hasToolSubmission && (!issues.length || rejectedInline);
        for (const code of continuing?.variableUpdate?.issues ?? []) {
          if (inlineSyntaxFailure(code) && !issues.includes(code)) issues.push(code);
        }
        const submittedUpdate = update.changes > 0 || update.submitted || update.evidence?.length ||
          operations.some(op => op.kind === 'template');
        const variableUpdate = { status: issues.length ? 'failed' : submittedUpdate ? 'applied' : 'missing',
          changes: update.changes, ...(issues.length ? { issues } : {}) };
        // A continuation retains earlier call IDs without claiming another submission.
        if (Array.isArray(continuing?.variableEvidence)) {
          const prior = continuing.variableEvidence.filter(row => row?.protocolId === 'mvu_submit_update' || row?.protocolId === MVU_DELIVERY_V2);
          if (prior.length) update.evidence = [...prior, ...(update.evidence ?? [])];
        }
        const expectedRevision = snapshot.revision;
        const priorMessage = regenerated || continuing ? clone(regenerated ?? continuing) : {};
        if (regenerated && tracksReplyTemplate(regenerated)) leaveReplyTemplate(priorMessage, regenerated.swipe_id ?? 0);
        // Plain continuation text does not make the evaluated prefix a new
        // template. A template in the new segment supplies its own result.
        if (!continuing || !tracksReplyTemplate(continuing) || narrative.includes('<%')) delete priorMessage.ejsOriginal;
        const settledData = update.data ?? { stat_data: clone(update.state) };
        // Only a continuation owns the same message slot. Replace protocol fields
        // wholesale, including an empty delta, without erasing saved helper data.
        const savedData = continuing && (priorMessage.variables?.[priorMessage.swipe_id ?? 0] ?? priorMessage.data);
        const data = savedData && typeof savedData === 'object' && !Array.isArray(savedData)
          ? { ...savedData, ...settledData } : settledData;
        const joinContinuation = continuing && (addition => appendContinuation(continuing.content, addition));
        const publication = guardStSetting({ onRuleError, compiled: definition, snapshot: base, scope: identity,
          input: text ?? '', text: responseText, data, now: turnMacroOptions.now, ...settingDisplay,
          requestId, joinContinuation, regeneratedMessageId: regenerated?.id });
        const candidate = { ...clone(turnState), state: update.state, cardVariableDomains: clone(cardVariables),
          ...(request.macroSelection || turnMacroOptions.selection.cursor !== turnMacroStart ? { macroSelection: clone(turnMacroOptions.selection) } : {}),
          definitionRevision: request.definitionRevision, definitionTurn: request.definitionTurn,
          ...(request.worldbookRevision === undefined ? {} : { worldbookRevision: request.worldbookRevision }),
          ...(request.worldbookExecution ? { worldbookExecution: clone(request.worldbookExecution),
            worldbookSelection: { ...clone(base.worldbookSelection),
              cursor: request.worldbookExecution.replay?.nextCursor ?? base.worldbookSelection.cursor } } : {}),
          ...(publication.provisionalEntities ? { provisionalEntities: publication.provisionalEntities } : {}),
          ...(publication.settingRequestIds ? { settingRequestIds: publication.settingRequestIds } : {}),
          ...(compiled.mvu?.core ? { mvuPromptFeeds: runMvuSubscribers(compiled.mvu, update.state,
            { data: update.data, before: base.messages.at(-1)?.data, beforeState: subscriberBeforeState }) } : {}),
          messages: [...(continuing ? base.messages.slice(0, -1) : base.messages),
          ...(text === undefined ? [] : [regenerated ? clone(snapshot.messages.at(-2)) : { id: `user-${expectedRevision + 1}`, role: 'user', content: text,
            ...(requestId && !commandPlan ? { submitRequestId: requestId } : {}) }]),
          { ...priorMessage, data,
            id: regenerated?.id ?? continuing?.id ?? `assistant-${expectedRevision + 1}`, role: 'assistant',
            content: continuing ? joinContinuation(publication.text) : publication.text, variableChanges: update.changes, variableUpdate,
            ...(stateUpdateReminder ? { stateUpdateReminder } : {}),
            ...(narrative.includes('<%') && ejsRenderer && !ejs.degraded ? { ejsOriginal: narrative } : {}),
            // A continuation cannot reconstruct a missing pre-turn baseline in a legacy save.
            ...(!continuing && { settlementCheckpoint: checkpoint }),
            ...(regenerated ? { revisions: [...(regenerated.revisions ?? []), { requestId: requestId ?? `regenerate-${expectedRevision + 1}`, operation: 'regenerate', text: regenerated.content }] } : {}),
            ...(continuing ? { revisions: [...(continuing.revisions ?? []), { requestId: requestId ?? `continue-${expectedRevision + 1}`, operation: 'continue', text: continuing.content }] } : {}),
            ...(publication.audit ? { publicationAudit: publication.audit } : {}),
            ...(publication.publicationDisplay ? { publicationDisplay: { ...publication.publicationDisplay, definitionRevision: revision } } : {}),
            ...(update.evidence ? { variableEvidence: clone(update.evidence) } : {}) }] };
        delete candidate.revision;
        const candidateMessage = candidate.messages.at(-1);
        // A fork at the player's line or a /send without /trigger can itself
        // become the target of a later helper edit.
        if (text !== undefined && !regenerated) recordSettlement(candidate.messages.at(-2), 0, [], false, revision);
        if (update.templateIssue) candidateMessage.templateIssue = update.templateIssue;
        else if (regenerated) delete candidateMessage.templateIssue;
        if (continuing || regenerated) {
          if (continuing || !publication.publicationDisplay) delete candidateMessage.publicationDisplay;
          if (!publication.audit) delete candidateMessage.publicationAudit;
          if (!update.evidence) delete candidateMessage.variableEvidence;
          if (!stateUpdateReminder) delete candidateMessage.stateUpdateReminder;
        }
        // A display template may read both the live state and the active swipe.
        // Project the same settled slot before comparing prose, then include
        // any newly discovered entities in the final checkpoint below.
        const settledContinuation = continuing && ejsRenderer && definition.family === 'st-card' && !isWorkshopSource(definition.original)
          ? candidate : undefined;
        if (!continuing) candidateMessage.historyCheckpoint = historyCheckpoint(candidate);
        else if (settledContinuation || !publication.finishContinuation) checkpointVariables(candidate);
        if (regenerated) {
          const previous = clone(regenerated); saveSwipeSlot(previous, snapshot);
          candidateMessage.swipes = [...previous.swipes, candidateMessage.content];
          candidateMessage.swipe_id = candidateMessage.swipes.length - 1;
          candidateMessage.swipe_info = [...previous.swipe_info, { extra: {} }];
          candidateMessage.variables = [...previous.variables, null];
          saveSwipeSlot(candidateMessage, candidate);
        }
        const slot = candidateMessage.swipe_id ?? 0;
        const applied = definition.mvuProtocol?.enabled ? update.operations : operations;
        const slotRevision = String(expectedRevision + 1);
        const pairSource = subscriberBeforeState !== undefined && hasClassicPairSubscriber() && !definition.sessionUpdates?.fields
          ? { revision: slotRevision, extraInput: Object.keys(base.messages.at(-1)?.data ?? {}).some(key => key !== 'stat_data') }
          : undefined;
        recordSettlement(candidateMessage, slot, replayable ? applied : null, continuing, revision, regenerated, definition.sessionUpdates, pairSource);
        (candidateMessage.swipeRevisions ??= {})[slot] = slotRevision;
        if (rollPool?.receipts.length) {
          const log = candidateMessage.rollPoolReceipts ??= {};
          log[slot] = [...(continuing ? log[slot] ?? [] : []), ...rollPool.receipts];
        }
        // Script-editable swipe_info is not an authority for tool issuance.
        if (issued) (candidateMessage.variableSubmissions ??= {})[slot] = issued;
        else if (candidateMessage.variableSubmissions) delete candidateMessage.variableSubmissions[slot];
        if (currentWorldbook.bookVersion) {
          const delivered = new Set(request.worldbookDelivery.map(row => row.entryIndex));
          const indexes = request.worldbook.filter(row => row.sourceBook === undefined && delivered.has(row.index)).map(row => row.index);
          (candidateMessage.bookReferences ??= {})[slot] = { version: currentWorldbook.bookVersion, indexes };
        } else if (candidateMessage.bookReferences) delete candidateMessage.bookReferences[slot];
        if (templateRuleIndex !== undefined) {
          const receipt = (candidateMessage.bookReferences ??= {})[slot] ??= {};
          receipt.templateRuleIndex = templateRuleIndex;
          receipt.templateRevision = revision;
        }
        if (continuing) {
          const afterDisplay = await displayCurrentMessage({ ...candidateMessage, templateIssue: undefined }, undefined,
            settingDisplay ? turnMacroOptions.now : undefined, settledContinuation);
          if (!isDeepStrictEqual(displayConfig, { macros, currentGlobalRegex, currentAllowCardRegex, definitionRevision }))
            throw stError('PLAY_ACTION_STALE', '续写期间显示配置已变化，请重新核对原回复');
          // Keep the preflight above. A clock change alone is not new prose.
          // Only pure displays can be compared again without running a template.
          if (beforeClock !== undefined && beforeClock !== turnMacroOptions.now.getTime()) {
            const original = displayRenderer({ base: snapshot, definition, revision, bookForDisplay: readSessionBook,
              configuration: { names: displayConfig.macros, globals: displayConfig.currentGlobalRegex, allowed: displayConfig.currentAllowCardRegex },
              allowCache: false, displayTime: turnMacroOptions.now });
            beforeDisplay = original({ ...continuing, templateIssue: undefined });
          }
          const prose = (display, preserveLines = false) => {
            const parts = [display.cleanedHtml ?? display.html];
            if (display.authorPanel) {
              parts.push(display.authorPanel.html);
              for (const panel of display.authorPanel.additionalPanels ?? []) parts.push(panel.html);
            }
            return parts.map(html => visibleAuthorText(html, { preserveLines })).join(preserveLines ? '\n' : '');
          };
          const beforeProse = prose(beforeDisplay), afterProse = prose(afterDisplay);
          if (!afterProse || afterProse.length <= beforeProse.length)
            throw stError('ST_CONTINUE_EMPTY_NARRATIVE', '续写未增加可见剧情正文，原回复已保留');
          signal.throwIfAborted();
          if (publication.finishContinuation) {
            Object.assign(candidate, publication.finishContinuation(prose(beforeDisplay, true), prose(afterDisplay, true), candidateMessage.id));
            checkpointVariables(candidate);
          }
        }
        if (compiled.mvuProtocol?.enabled) { await requireMvuAccess(expectedRevision); validateMvuSnapshot(candidate); }
        // durable commit owns revision; no UI mutation or acceptance before its receipt.
        await checkRollPool();
        if (request.tools || joint) { await requireSubmitAccess(request.expectedRevision); signal.throwIfAborted(); }
        const result = await commit({ scope: identity, expectedRevision, candidate: clone(candidate), signal, generationRequestId: requestId,
          ...(memoryAccess && { assertMemoryAccess: memoryAccess.assertMemoryAccess }) });
        active(); signal.throwIfAborted();
        if (result?.status !== 'applied' || !Number.isSafeInteger(result.revision) || result.revision <= expectedRevision)
          throw stError('ST_COMMIT_UNCONFIRMED', '宿主未确认消息与变量提交');
        snapshot = { revision: result.revision, ...candidate };
        const received = Object.freeze({ messageId: candidateMessage.id, type: generationType });
        if (updater && !continuing) committedEvent = { snapshot, compiled: definition, generationType: received.type,
          definitionRevision: revision, worldbookRevision: request.worldbookRevision ?? null };
        if (requestId && rollPool?.receipts.length) committedRolls.add(requestId);
        if (request.tools || joint) indexSubmissions(candidateMessage);
        const projection = publicSnapshot();
        for (const listener of listeners) {
          try { listener(projection, received); } catch (error) { onDiagnostic(error); }
        }
        // A command or a card submission can return this copy to an author.
        // Keep the existing operations, never the host's private segment map.
        const message = clone(snapshot.messages.at(-1));
        for (const receipt of Object.values(message.settlementReplay ?? {})) {
          if (receipt) delete receipt.pairSegment;
        }
        return freeze({ revision: snapshot.revision, message, worldbook: clone(request.worldbook), variableChanges: update.changes,
          ...(commandPlan ? { status: 'applied', pipe: '', generated: true, appended: text !== undefined, messageId: snapshot.messages.at(-1).id } : {}) });
      })().finally(() => memoryAccess?.close());
      pending = operation;
      void operation.then(() => {
        pending = undefined;
        assistantCommitted(committedEvent);
      }, () => { pending = undefined; });
      return operation;
    }
  return Object.freeze(api);
}

// Follow rule-authored template openers through later edits. A wrapping rule may
// preserve a previous replacement verbatim; a newly captured message cannot own it.
function ruleTemplateOpeners(applied) {
  let input = applied.sourceText, starts = [];
  for (const { matches } of applied.trace) {
    const next = [], parts = [];
    let cursor = 0, shift = 0;
    for (const hit of matches) {
      const { start, end, replacement } = hit;
      for (const at of starts) if (at >= cursor && at + 2 <= start) next.push(at + shift);
      for (const at of hit.templateStarts ?? []) next.push(start + shift + at);
      const contained = starts.filter(at => start <= at && at + 2 <= end);
      if (contained.length) {
        const copied = input.slice(start, end);
        for (let pos = replacement.indexOf(copied); pos !== -1; pos = replacement.indexOf(copied, pos + copied.length))
          for (const at of contained) next.push(at + shift + pos);
      }
      parts.push(input.slice(cursor, start), replacement);
      shift += hit.replacementLength - hit.inputLength;
      cursor = end;
    }
    for (const at of starts) if (at >= cursor) next.push(at + shift);
    input = parts.join('') + input.slice(cursor);
    starts = next;
  }
  return new Set(starts);
}

// A note may mention the opening label before the actual, settled object.
// Resolve that ambiguity only on the original text of this revision and swipe.
function settledDisplayTail(message, text, revision, rules) {
  const receipt = message.settlementReplay?.[message.swipe_id ?? 0];
  if (text !== message.content || message.id === 'opening' || message.is_hidden || !message.settlementCheckpoint ||
      message.variableUpdate?.status !== 'applied' || message.variableUpdate.repair || message.templateIssue ||
      receipt?.templateWritesComplete !== true || revision === undefined || receipt.definitionRevision !== revision || !Array.isArray(receipt.operations) ||
      message.revisions?.some(edit => edit.operation === 'edit' || edit.operation === 'continue')) return;
  const labels = /<\/?ui_template_updates\b/gi;
  if (!labels.test(text) || !labels.test(text) || !labels.test(text)) return;
  const writes = receipt.operations.filter(op => op.kind === 'template');
  if (writes.length !== 1) return;
  try {
    const block = directObjectTail(text);
    if (block && isDeepStrictEqual(block.values, writes[0].value)) return { source: text, start: block.start, end: block.end, rules };
  } catch (error) {
    if (!error.code?.startsWith('LEGACY_WORKSHOP_')) throw error;
  }
}

function hasUpdateSource(message, text, opening, macros) {
  if (message.role !== 'assistant' || message.is_hidden || message.ejsOriginal || text !== message.content ||
      message.revisions?.at(-1)?.operation === 'edit' || !/<json_?patch>/i.test(text)) return false;
  if (message.id !== 'opening') return message.variableUpdate?.status === 'applied' && !message.variableUpdate.repair;
  if (!opening?.text) return false;
  if (opening.text === text) return true;
  // Only compare resolved names. Inspecting a greeting must not evaluate a
  // function or let the name itself introduce tags or JSON structure.
  const names = {};
  for (const key of ['user', 'char']) {
    const value = macros[key];
    if (typeof value === 'string' && !/[<>"\\\r\n]/.test(value)) names[key] = value;
  }
  return expandIdentityMacrosOutsideCode(opening.text, names) === text;
}

const nonNarrativeElements = new Set(('head script style template title noscript code pre a button label input textarea ' +
  'select option optgroup form output datalist fieldset meter progress summary iframe object svg math').split(' '));

// Work in offsets of the declaration or the current rule input. Never look
// for instructions in a capture, a previous choice or the rendered page.
function proseRanges(source, includeWholeElements = false) {
  const ranges = [], pending = [parseDisplayDocument(source)];
  while (pending.length) {
    const node = pending.pop(), loc = node.sourceCodeLocation;
    if (node.tagName && (nonNarrativeElements.has(node.tagName) || node.attrs.some(({ name, value }) =>
        /^(?:on|data-|contenteditable$|tabindex$|role$|hidden$)/.test(name) || /\{\{|\$[\d&<]/.test(name + '=' + value)))) continue;
    // A whole status tag can be replaced by a caption even if its opening
    // token directly follows another tag and belongs to no text node.
    if (includeWholeElements && loc?.startTag) ranges.push(loc);
    if (loc && node.nodeName === '#text' && /^(?:body|main|article|section|div|p|span|strong|em|b|i|small|li|td|dd)$/.test(node.parentNode.tagName))
      ranges.push(loc);
    for (const child of node.childNodes ?? []) pending.push(child);
  }
  return ranges;
}

function randomTextSlots(template) {
  const slots = new Map();
  // Mark only top-level openers. Nested macros can span several HTML nodes.
  const openers = new Set();
  let depth = 0, block = 0;
  for (const { 0: token, index } of template.matchAll(/\{\{|\}\}/g)) {
    if (token === '}}') { if (depth) depth--; continue; }
    if (depth++) continue;
    if (template[index + 2] === '#') block++;
    else if (template[index + 2] === '/') { if (block) block--; }
    else if (!block && template[index - 1] !== '\\') openers.add(index);
  }
  // Preserve offsets while treating a bare line break as part of a choice.
  const layout = template.replace(/<br\s*\/?>/gi, br => ' '.repeat(br.length));
  // An insertion in markup can change its container even with a plain value
  // (e.g. <bu$1> + tton). The parser treats a dangling '<' as character data.
  const textRuns = proseRanges(layout).filter(loc => !layout.slice(loc.startOffset, loc.endOffset).includes('<'));
  for (const loc of textRuns) {
    const text = template.slice(loc.startOffset, loc.endOffset);
    for (const hit of text.matchAll(/\{\{random::([^{}]*)\}\}/gi)) {
      const at = loc.startOffset + hit.index;
      if (!openers.has(at) || !hit[1].includes('::') || /[<>$]/.test(hit[1].replace(/<br\s*\/?>/gi, ''))) continue;
      slots.set(at, hit[1].split('::').map(item => item.trim()));
    }
  }
  return { slots, textRuns };
}

// An earlier substitution can open a control around a later literal. Only
// accept text, plain line breaks or self-contained paragraphs (e.g. a date
// already formatted by a preceding display rule) across that boundary.
function independentProse(value) {
  if (!value.includes('<')) return true;
  value = value.trim();
  const tree = parseDisplayDocument(value);
  const body = tree.childNodes.find(node => node.tagName === 'html').childNodes.find(node => node.tagName === 'body');
  if (!body) return false;
  let end = 0;
  for (const node of body.childNodes) {
    const loc = node.sourceCodeLocation;
    if (!loc || loc.startOffset !== end) return false;
    if (node.nodeName === '#text') {
      if (value.slice(end, loc.endOffset).includes('<')) return false;
    } else if (node.tagName === 'p' && loc.endTag) {
      if (node.attrs.some(attr => !['class', 'style'].includes(attr.name)) || node.childNodes.some(child => child.nodeName !== '#text')) return false;
    } else if (node.tagName !== 'br' || node.attrs.length) return false;
    end = loc.endOffset;
  }
  return end === value.length;
}

// Display only: no session owner, generation port, settlement or commit authority.
export function renderStMessage(message, { compiled, snapshot, macros, onRuleError, now = () => new Date(), rules = compiled.rules,
  createClockMacros = stClockMacros, displayChoices, resourceDeclarations, definitionRevision, relaxedDisplayTags, renderEjs, readSessionBook, knownDepth, configuration,
  ejsRenderer, renderRuleEjs, onDisplayText, renderedReplacement, skipTemplates, includeMessageTemplate = true, allowCache = false,
  externalRow = false, externalVariables = false }) {
  const userName = macros.user;
  const publicSource = message.role === 'assistant' ? stPublicSource(message.content) : message.content;
  let text = message.role === 'user' ? expandIdentityMacrosOutsideCode(publicSource, macros) : publicSource;
  // The shell already mounts these declared surfaces independently.
  // Do not prepend the mapper's synthetic copy or repeat a top form in
  // the opening message; author-owned regex rules keep their semantics.
  const mountedSurfaceIds = new Set(compiled.surfaces.map(surface => surface.id));
  if (message.id === 'opening' && message.role !== 'user' && !compiled.cardUi.iframe) {
    const original = compiled.original?.data ?? compiled.original?.character ?? compiled.original;
    const templates = collectOriginalCardUi(original)
      .filter(template => compiled.surfaces.some(surface => surface.html === template.html))
      .map(template => ({ ...template, html: stMacros(template.html, macros) }));
    text = removeDeclaredTopPanelCopies(text, templates);
  }
  let depth = knownDepth;
  if (depth === undefined && message.id != null) {
    // Hidden rows have a depth but do not contribute to earlier rows' depths.
    let after = 0;
    for (let i = snapshot.messages.length - 1; i >= 0; i--) {
      const row = snapshot.messages[i];
      if (row.id === message.id) { depth = after; break; }
      if (row.role !== 'system' && !row.is_hidden) after++;
    }
  }
  const assets = [];
  // Scriptless pages stay static. The display sanitizer can reduce a
  // verified local page selector to a native label without a script grant.
  const openingSource = message.id === 'opening' && stOpeningSource(compiled, snapshot.messages[0]?.swipe_id);
  const authoredOpening = compiled.cardUi.iframe && compiled.authorScripts?.enabled && message.id === 'opening' &&
    message.role === 'assistant' && !message.is_hidden && !snapshot.messages[0]?.is_hidden && !message.ejsOriginal &&
    snapshot.messages[0]?.id === 'opening' && message.content === snapshot.messages[0].content && /<script\b/i.test(text) && !text.includes('<%') &&
    !text.includes('\uE000CARD_ASSET_') && literalOpening(openingSource?.text, text, userName);
  if (message.id !== 'opening' && message.role === 'assistant') text = beforeIncompleteEventTag(text);
  if (message.id !== 'opening' && compiled.authorScripts?.enabled && compiled.authorCallbackRuleIds?.length)
    text = text.replace(/\bon\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  if (compiled.authorScripts?.present && message.id === 'opening' && !compiled.cardUi.iframe)
    text = text.replace(/\bonclick\s*=\s*(["'])[\s\S]*?\1/gi, source => {
      const assetMarker = `\uE000CARD_ASSET_${assets.length}\uE001`; assets.push({ assetMarker, source }); return assetMarker;
    });
  if (compiled.cardUi.iframe && message.id === 'opening') text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, source => {
    const assetMarker = `\uE000CARD_ASSET_${assets.length}\uE001`; assets.push({ assetMarker, source }); return assetMarker;
  });
  const openingProof = authoredOpening && { rules: compiled.rules, parseDisplayDocument,
    pages: htmlAuthorPanelFences(text).map(page => ({ ...page, displayed: page.document,
      scripted: assets.some(asset => /^<script\b/i.test(asset.source) && page.document.includes(asset.assetMarker)) })) };
  const effectiveRules = rules;
  const displayRules = effectiveRules.filter(rule => rule.cleanRoomUi?.renderMode !== 'passive-static-fallback' &&
    !(mountedSurfaceIds.has(rule.id) && /^import-ui-\d+$/.test(rule.id)));
  const documentRules = displayRules.some(rule => htmlAuthorPanelFences(rule.replaceString ?? '').length);
  const collectPanelRecords = message.role === 'assistant' && !message.is_hidden && documentRules &&
    compiled.authorScripts?.enabled === true && compiled.cardUi.iframe === true;
  // Publication projections lack protocol boundaries; replay these rows from the original.
  const protectTemplateUpdates = message.role === 'assistant' && /<ui_template_updates\b/i.test(text);
  const settledTail = protectTemplateUpdates && compiled.sessionUpdates?.objectRule &&
    settledDisplayTail(message, text, definitionRevision, compiled.rules);
  const trackTemplate = Boolean(protectTemplateUpdates && compiled.sessionUpdates?.prompt && /^\s*<ui_template_updates\b/i.test(text));
  const showUpdate = hasUpdateSource(message, text, openingSource, macros);
  const cachedDisplay = allowCache && !protectTemplateUpdates && text === message.content && message.publicationDisplay &&
    message.publicationDisplay.cacheable !== false && message.publicationDisplay.depth === depth &&
    (message.publicationDisplay.definitionRevision ?? 0) === definitionRevision && !compiled.authorScripts?.enabled && !documentRules &&
    !message.publicationDisplay.appliedRuleIds?.some(id => compiled.rules.some(rule => rule.id === id &&
      (rule.cleanRoomUi?.renderMode === 'passive-static-fallback' || mountedSurfaceIds.has(id) && /^import-ui-\d+$/.test(id) ||
        showUpdate && /<details\b/i.test(rule.replaceString))))
    ? message.publicationDisplay : null;
  // A lookup can start matching after midnight. The old list of matched ids
  // cannot tell us which live inputs this projection will actually read.
  const checkChoices = cachedDisplay && displayChoices && displayRules.some((rule, index) =>
    cachedDisplay.appliedRuleIds?.includes(rule.id ?? 'regex-' + index) && displayChoices.has(rule));
  const liveToken = /\{\{(?:\s*(?:(?:iso)?(?:date|time)|weekday)\s*\}\}|(?:get|format)_message_variable::)/i;
  const checkLive = cachedDisplay && displayRules.some(rule => !rule.disabled && rule.enabled !== false &&
    (liveToken.test(rule.replaceString) || rule.substituteRegex && liveToken.test(rule.findRegex) ||
      rule.trimStrings?.some(value => liveToken.test(value))));
  let liveRead = false;
  function projectionMacros() {
    const clock = createClockMacros(now), variables = messageVariableMacros(effectiveRules, message.data);
    if (!checkLive) return Object.assign(clock, macros, variables);
    // Let the regex engine decide placement, depth and matches. Enumerating a
    // declaration is not a read, and must not sample the clock or evict a cache.
    const supplied = { ...macros }, live = Object.assign(clock, variables);
    for (const key of Object.keys(live)) Object.defineProperty(supplied, key, {
      enumerable: true, get() { liveRead = true; return live[key]; },
    });
    return supplied;
  }
  // A new reply can still read the imported balance. A declaration alone
  // does not count: only accepted replacements report an actual variable read.
  const tracked = ejsRenderer && !renderedReplacement && (externalRow || externalVariables && displayRules.some(rule =>
    /\{\{(?:get|format)_message_variable::/i.test(rule.replaceString))) ? externalRuleTemplates() : undefined;
  const applied = cachedDisplay && !checkChoices && !checkLive ? cachedDisplay : applyStRegex(text, displayRules, {
    onRuleError, channel: 'display', isUser: message.role === 'user', depth,
    protectAuthorAssets: true, protectTemplateUpdates, settledTail, trackAuthorPanels: true, collectPanelRecords,
    trackHistoryInput: trackTemplate, displayChoices: displayChoices?.prepare,
    authoredOpening, openingProof, workshopRules: workshopRegexRules(compiled),
    inlineCardRules: message.role === 'assistant' && !message.is_hidden && documentRules ? compiled.rules : undefined,
    authorPanelSources: message.id === 'opening' && compiled.authorScripts?.present && !compiled.cardUi.iframe
      ? [{ start: 0, end: text.length, sourceEntryId: 'opening' }] : [],
    trackEjs: Boolean(renderRuleEjs), ruleTemplates: tracked,
    includeReplacements: compiled.authorScripts?.enabled === true || documentRules ||
      !skipTemplates && displayRules.some(rule => rule.replaceString?.includes('<%')),
    macros: projectionMacros() });
  const origins = externalRow || tracked?.readVariable ? tracked : undefined;
  if ((checkLive || checkChoices) && !liveRead && !(checkChoices && displayChoices.used)) return finishDisplay(cachedDisplay);
  if ((ejsRenderer || renderRuleEjs) && applied.text.includes('<%') && !renderedReplacement &&
      (origins ? origins.hasRanges : applied.text !== text)) {
    return (async () => {
      const rendered = clone(applied);
      const authored = renderRuleEjs && ruleTemplateOpeners(applied);
      let slots = [];
      // Trace offsets belong to each rule's input. Carry each surviving
      // replacement instance through later rules into final output offsets.
      for (const trace of rendered.trace ?? []) {
        const matches = [...(trace.matches ?? [])].sort((a, b) => a.start - b.start);
        slots = slots.filter(slot => {
          for (const match of matches) {
            if (match.start >= slot.end || match.end <= slot.start) continue;
            if (match.start <= slot.start && match.end >= slot.end) return false;
            if (match.start >= slot.start && match.end <= slot.end) continue;
            if (!origins) return false;
            // A later edit crossed just one edge. Retain the untouched side;
            // the source ranges below still have to prove a complete tag.
            if (match.start < slot.start) slot.start = match.end;
            else slot.end = match.start;
          }
          return true;
        });
        for (const slot of slots) {
          const shift = matches.filter(match => match.end <= slot.start)
            .reduce((sum, match) => sum + match.replacementLength - match.inputLength, 0);
          const inside = matches.filter(match => match.start >= slot.start && match.start < slot.end &&
            match.end <= slot.end && match.end > slot.start)
            .reduce((sum, match) => sum + match.replacementLength - match.inputLength, 0);
          slot.start += shift; slot.end += shift + inside;
        }
        let shift = 0;
        for (const match of matches) {
          const start = match.start + shift, end = start + match.replacementLength;
          if (match.replacement?.includes('<%') && !slots.some(slot => slot.start <= start && slot.end >= end))
            slots.push({ start, end, match, ruleId: trace.ruleId });
          shift += match.replacementLength - match.inputLength;
        }
      }
      for (const slot of slots.sort((a, b) => b.start - a.start)) {
        let source = rendered.text.slice(slot.start, slot.end);
        if (origins) {
          source = origins.template(source, slot.start);
          if (source === undefined) continue;
        } else if (authored) {
          if (![...source.matchAll(/<%/g)].some(hit => authored.has(slot.start + hit.index))) continue;
          source = source.replace(/<%/g, (token, offset) => authored.has(slot.start + offset) ? token : '<%%');
        }
        const result = renderRuleEjs ? { ok: true, text: await renderRuleEjs(source, slot.ruleId) }
          : await renderEjs(source, snapshot, snapshot.messages, compiled, readSessionBook(), {}, 'display', undefined, configuration, message);
        if (!result.ok) throw Object.assign(stError(result.error.code, result.text), { ejsOriginal: result.original, ejsError: result.error });
        rendered.text = rendered.text.slice(0, slot.start) + result.text + rendered.text.slice(slot.end);
        if (rendered.authorPanelSources) {
          const shift = result.text.length - (slot.end - slot.start);
          rendered.authorPanelSources = rendered.authorPanelSources.map(panel => ({ ...panel,
            start: panel.start >= slot.end ? panel.start + shift : panel.start,
            end: panel.end >= slot.end ? panel.end + shift : panel.end }));
        }
        slot.match.replacement = result.text;
      }
      return finishDisplay(rendered, true);
    })();
  }
  return finishDisplay(applied);
  function finishDisplay(applied, replacementsRendered = false) {
    const displayed = applied === cachedDisplay ? { text: applied.text, audit: [] } : guardStDisplayText(compiled, applied.text);
    let authorPanel = null, extractedPanels, templateSource;
    const panelRecords = [];
    let panels = { text: displayed.text };
    const openingSources = authoredOpening && displayed.text === applied.text
      ? openingDocuments(applied.sourceText, displayed.text, assets, openingProof.pages) : [];
    if ((applied.authorPanelSources?.length || openingSources.length) && displayed.text === applied.text) {
      let excluded;
      const permitted = ({ start, end }) => {
        excluded ??= panelSourceGuard(displayed.text);
        return !excluded(start, end);
      };
      // Use the exact ST replacements and their final offsets. A hidden
      // record is data, not another executable author document.
      const sources = [...(applied.authorPanelSources ?? []), ...openingSources];
      if (collectPanelRecords) for (const source of sources.toSorted((a, b) => a.start - b.start)) {
        const html = source.groupHtml ?? source.slotHtml;
        if (!source.slots || displayed.text.slice(source.start, source.end) !== html || !permitted(source)) continue;
        for (const slot of source.slots) {
          let text = slot.text;
          for (const asset of assets) text = text.replaceAll(asset.assetMarker, () => asset.source);
          panelRecords.push({ className: slot.className, text });
        }
      }
      const split = splitSurvivingHtmlAuthorPanels(displayed.text, sources.filter(source => !source.slotHtml), compiled.card.data.name, {
        executableFragments: compiled.authorScripts?.enabled === true, acceptGroup: permitted,
      });
      if (split.authorPanels.length) {
        panels = { text: split.text };
        extractedPanels = split.authorPanels;
        authorPanel = composeAuthorPanelDocuments(split.authorPanels);
        if (message.id === 'opening' && message.role === 'assistant' && !message.is_hidden && !authorPanel.grouped &&
            compiled.authorScripts?.enabled && compiled.cardUi.iframe && split.authorPanels.length === 1 &&
            workshopOpening(compiled, displayRules, applied, authorPanel)) authorPanel.workshopOpening = true;
      }
    }
    if (includeMessageTemplate && compiled.authorScripts?.enabled && !authorPanel && !(compiled.cardUi.iframe && compiled.sessionTemplate)) {
      const selected = messageTemplate(compiled.original);
      if (selected) {
        const { template, index, key, at } = selected;
        let html = template.htmlTemplate ?? template.html;
        // Multi-template cards fall back to a message panel. Resolve the
        // current swipe's copy at read time, never embed live data in HTML.
        if ((template.initialVariableState || template.variableState) && /\bwindow\s*\.\s*variableState\b/.test(html)) {
          html = `<script>if (!('variableState' in window)) Object.defineProperty(window,'variableState',{
                configurable:true, get(){return window.getVariables().stat_data},
                set(value){Object.defineProperty(window,'variableState',{configurable:true,writable:true,value})}
              });</script>` + html;
        }
        templateSource = (index ? 'extensions.' : '') + 'ui_templates.' + at;
        authorPanel = { html, cardTitle: compiled.card.data.name,
          ...(template.scope === 'character' && template.placement === 'bottom' && ['merge', 'replace'].includes(template.updateMode) &&
            template.initialVariableState && typeof template.htmlTemplate === 'string' && html.includes('{{') &&
            { stateTemplate: true }),
          sourceEntryId: String(template.id ?? `${index ? 'extensions.' : ''}${key}[${at}]`) };
      }
    }
    if (authorPanel) for (const part of [authorPanel, ...(authorPanel.additionalPanels ?? [])]) {
      if (!part.grouped) for (const { assetMarker, source } of assets) part.html = part.html.replaceAll(assetMarker, () => source);
      if (part.grouped) continue;
      const owners = templateSource ? [] : compiled.rules.filter(rule => rule.id === part.sourceEntryId && !rule.disabled && rule.enabled !== false);
      const owner = owners.length === 1 && owners[0];
      const appId = owner && panelStageAppId(compiled, owner, part.html);
      if (appId) part.stageAppId = appId;
      if (!part.html.includes('https://')) continue;
      const opening = authoredOpening && part.sourceEntryId === 'opening' && !owners.length;
      if (!owner && !opening && !templateSource) continue;
      const source = templateSource ?? (opening ? openingSource.path : 'regex_scripts.' + compiled.rules.indexOf(owner));
      const resources = [];
      if (owner) {
        if (!resourceDeclarations.has(owner)) resourceDeclarations.set(owner, declaredStPanelResources(owner.replaceString));
        resources.push(...resourceDeclarations.get(owner));
      }
      const declared = compiled.pendingRuntime.remoteDocuments?.filter(item => item.source === source);
      if (declared?.length) for (const item of declaredRemoteDocuments(part.html)) {
        if (declared.some(entry => entry.url === item.url)) resources.push(item);
      }
      if (resources.length) part.resources = resources;
    }
    const consumedFromTrace = () => {
      if (panels.text !== applied.text) return [];
      let spans = [];
      for (const entry of applied.trace ?? []) {
        const matches = [...(entry.matches ?? [])].sort((a, b) => a.start - b.start);
        spans = spans.flatMap(span => {
          if (matches.some(m => m.start < span.end && m.end > span.start && !(m.start >= span.start && m.end <= span.end))) return [];
          const shift = matches.filter(m => m.end <= span.start).reduce((s, m) => s + m.replacementLength - m.inputLength, 0);
          const inside = matches.filter(m => m.start >= span.start && m.end <= span.end).reduce((s, m) => s + m.replacementLength - m.inputLength, 0);
          return [{ start: span.start + shift, end: span.end + shift + inside, contains: true }];
        });
        let shift = 0;
        for (const m of matches) {
          const start = m.start + shift, end = start + m.replacementLength;
          if (m.replacementLength > 0) spans.push({ start, end, contains: true });
          shift += m.replacementLength - m.inputLength;
        }
      }
      return spans;
    };
    let templateDecoration = false, updateView;
    const formatVisibleText = (sourceText, useTrace) => {
      // A closing label in a quoted JSON value is not the end of the record.
      // If no rule consumed it, omit exactly the surviving, verified tail.
      if (settledTail?.source === sourceText) sourceText = sourceText.slice(0, settledTail.start) + sourceText.slice(settledTail.end);
      const rawVisible = message.role === 'user' ? sourceText : consumeStatusBlocks(sourceText);
      const relaxedMode = typeof relaxedDisplayTags === 'function' ? relaxedDisplayTags() : relaxedDisplayTags === true;
      let cleaned;
      if (relaxedMode) {
        cleaned = hideProtocolBlocksOnly(rawVisible, { original: message.content });
      } else {
        const consumed = useTrace && rawVisible === sourceText ? consumedFromTrace() : [];
        // SillyTavern renders visible narrative wrappers like <content>...</content> transparently in the DOM.
        const narrativeVisible = rawVisible.replace(/<\/?content(?:\s[^>]*)?>/gi, '');
        const finalConsumed = narrativeVisible === rawVisible ? consumed : [];
        cleaned = escapeUnconsumedBlocks(narrativeVisible, finalConsumed.length ? finalConsumed
          : (rawVisible !== narrativeVisible ? (() => {
              // Re-project regex replacement spans after removing <content> wrapper tags.
              const removals = [...rawVisible.matchAll(/<\/?content(?:\s[^>]*)?>/gi)].map(m => ({ start: m.index, end: m.index + m[0].length }));
              return consumed.map(span => {
                const before = removals.filter(r => r.end <= span.start).reduce((s, r) => s + (r.end - r.start), 0);
                const inside = removals.filter(r => r.start >= span.start && r.end <= span.end).reduce((s, r) => s + (r.end - r.start), 0);
                return { start: span.start - before, end: span.end - before - inside, contains: true };
              });
            })() : []), { original: message.content });
      }
      if (message.role !== 'user') cleaned = hideSystemControlLines(cleaned);
      for (const { assetMarker, source } of assets) cleaned = cleaned.replaceAll(assetMarker, () => source);
      if (showUpdate && !replacementsRendered && displayed.text === applied.text)
        updateView = authorUpdateView(applied, displayRules, compiled.rules, sourceText, cleaned);
      const html = cleaned.trim() ? renderCardMarkdown(updateView?.source ?? cleaned) : '';
      if (trackTemplate && !authorPanel && !renderedReplacement)
        templateDecoration = onlyDisplayDecoration(applied, cleaned, html);
      return html;
    };
    onDisplayText?.(panels.text);
    text = formatVisibleText(panels.text, true);
    if (authorPanel && !hasVisibleAuthorContent(text)) text = '';
    if (extractedPanels && message.role === 'assistant' && !message.is_hidden && message.id !== 'opening') {
      text = panelNarrative({ content: publicSource, variableUpdate: message.variableUpdate }, extractedPanels, text, applied.trace);
    }
    if (updateView) text = updateView.finish(text);
    if (message.templateIssue) text += templateNotice(message.templateIssue);
    const cleanedHtml = authorPanel ? text : undefined;
    const projection = { html: text, authorPanel, ...(cleanedHtml === undefined ? {} : { cleanedHtml }), appliedRuleIds: applied.appliedRuleIds, requiresIsolation: true,
      ...(templateDecoration && { templateDecoration }),
      ...(panelRecords.length ? { panelRecords } : {}),
      ...(displayed.audit.some(row => row.type !== 'publication_guard.completed') ? { publicationAudit: displayed.audit } : {}),
      ...(compiled.authorScripts && !compiled.cardUi.iframe && (compiled.authorScripts.present && message.id === 'opening' ||
        applied.appliedRuleIds.some(id => compiled.authorCallbackRuleIds?.includes(id))) ? { authorScripts: clone(compiled.authorScripts) } : {}) };
    if (!skipTemplates && ejsRenderer && authorPanel) {
      // An extracted panel is already the projection of this external row.
      // Only a separately declared message template has its own first read.
      const templates = [authorPanel, ...(authorPanel.additionalPanels ?? [])].filter(part => !part.grouped && part.html.includes('<%') &&
        (externalRow || origins ? templateSource !== undefined : !(replacementsRendered && applied.trace?.some(row => row.ruleId === part.sourceEntryId))));
      if (templates.length) return (async () => {
        for (const part of templates) {
          const result = await renderEjs(part.html, snapshot, snapshot.messages, compiled, readSessionBook(), {}, 'display', undefined, configuration, message);
          if (!result.ok) throw Object.assign(stError(result.error.code, result.text), { ejsOriginal: result.original, ejsError: result.error });
          part.html = result.text;
        }
        return freeze(projection);
      })();
    }
    return freeze(projection);
  }
}

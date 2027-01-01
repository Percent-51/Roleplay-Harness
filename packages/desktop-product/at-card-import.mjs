import { isDeepStrictEqual } from 'node:util';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { CARD_FORMAT, CARD_PNG_KEYWORD, importAgentTavernCard } from '../agent-tavern-runtime/card-carrier.mjs';
import { normalizeAgentTavernIntake } from '../agent-tavern-runtime/card-intake.mjs';
import { normalizePack, packForSession, validateRuleAdoption, PACK_FORMAT } from '../agent-tavern-runtime/pack.mjs';
import { plainCardText } from '../card-upgrade-workflow/analyze-st-card.mjs';
import { assertCardCredentialFree, retainOriginalCard } from '../compatibility/clean-room-card-mapper.mjs';
import { visibleAuthorText } from '../compatibility/html-author-panels.mjs';
import { workshopSemanticsPolicy } from '../compatibility/workshop-semantics.mjs';
import { inspectAtLegacyDomains } from './at-card-display.mjs';
import { originalScriptDomains } from './original-ui-resources.mjs';
import { hostError } from './batch1-02-host-support.mjs';

// A grant can compile to an empty declaration, or only apply to one opening.
// Do not report a grant from the request, an initial value or a recommendation.
export function importedAuthorState(pack) {
  const openingIndices = [], groupOpeningIndices = [];
  let protocol;
  for (const [mode, openings, indices] of [['single', pack.openings, openingIndices], ['group', pack.groupOpenings, groupOpeningIndices]]) {
    for (const openingIndex of (openings ?? []).keys()) {
      const selected = packForSession(pack, { openingMode: mode, openingIndex });
      if (!selected.authorState?.enabled || !Object.keys(selected.stateSchema).length) continue;
      protocol = selected.authorState.protocol;
      indices.push(openingIndex);
    }
  }
  return protocol ? { enabled: true, protocol, openingIndices, groupOpeningIndices } : { enabled: false };
}

// Like workshop adoption, bind the decision to one exact carrier. No preview
// keeps the file in memory, creates a library row or grants script access.
export function createAtStateReview() {
  const signingKey = randomBytes(32);
  const proof = (importId, format, source) => createHmac('sha384', signingKey)
    .update(JSON.stringify(['agent-tavern', importId, format]))
    .update(format === 'json' ? JSON.stringify(source) : source).digest('base64url');
  return {
    preview(format, source, input) {
      const importId = randomUUID();
      try {
        const { pack } = normalizeAgentTavernIntake({ input, id: importId, authorState: { enabled: true } });
        validateRuleAdoption(pack);
        const { enabled, ...scope } = importedAuthorState(pack);
        if (enabled) return { available: true, ...scope, review: { importId, proof: proof(importId, format, source) } };
      } catch (error) {
        // A failed optional AT compilation must not suppress the ST preview.
        return { available: false, code: error.code === 'AUTHOR_STATE_INVALID' ? error.code : 'AT_STATE_PREVIEW_UNAVAILABLE' };
      }
    },
    verify(input, source) {
      const review = input.atAuthorStateReview;
      if (input.runtimeId !== 'agent-tavern' || input.files !== undefined || input.sourceMetadata !== undefined ||
          input.workshopSemantics !== undefined || !isDeepStrictEqual(input.authorState, { enabled: true }) ||
          typeof review?.importId !== 'string' || !isDeepStrictEqual(review, {
            importId: review.importId, proof: proof(review.importId, input.format, source),
          })) throw hostError('CARD_AUTHOR_STATE_REVIEW', '文件或导入条件已改变，请重新核对原作变量更新。');
      return review.importId;
    },
  };
}

// The source family describes how an AT pack was made, never its current file format.
export const atCarrier = {
  keyword: CARD_PNG_KEYWORD,
  accepts: value => value?.format === PACK_FORMAT || value?.packFormat === CARD_FORMAT ||
    value?.schemaVersion === PACK_FORMAT || value?.rphRuntime === 'agent-tavern' && Object.hasOwn(value, 'pack'),
};

export function readAtBackup({ alternate, cover }, format) {
  let source;
  if (alternate.format === PACK_FORMAT) {
    if (['rphRuntime', 'packFormat', 'schemaVersion', 'pack'].some(k => Object.hasOwn(alternate, k)))
      throw hostError('CARD_PAYLOAD_CONFLICT', '作品包同时含有另一套载体声明');
    source = alternate;
  } else {
    if (cover) throw hostError('CARD_PAYLOAD_CONFLICT', 'PNG 中的作品载体与正文格式不一致');
    const result = importAgentTavernCard(alternate);
    if (!result.ok) throw hostError(result.error.code, result.error.message);
    source = result.card;
    if (result.coverPng) cover = { mimeType: 'image/png', bytes: result.coverPng };
  }
  if ((format === 'png') !== Boolean(cover)) throw hostError('CARD_IMPORT_INPUT', '作品备份的格式与文件不符');
  assertCardCredentialFree(source);
  const pack = normalizePack(source.pack ?? source);
  const requiredConfirmations = [];
  if (pack.declaredOwners === 'on' || pack.declaredFormulas === 'on') requiredConfirmations.push('sourceRules');
  if (pack.authorState?.enabled || [pack.openingStates, pack.groupOpeningStates].some(rows => rows?.some(row => row?.authorState?.enabled)))
    requiredConfirmations.push('authorState');
  if (pack.workshopSemantics?.enabled) requiredConfirmations.push('workshopSemantics');
  return { pack, cover, source, requiredConfirmations };
}

export function atBackupDraft({ pack, source, cover }) {
  return { card: pack, cover, unmappedOriginal: retainOriginalCard(source, []), agentAdaptationItems: [] };
}

export function checkAtBackup({ pack, requiredConfirmations }, input) {
  if (input.runtimeId !== 'agent-tavern')
    throw hostError('CARD_RUNTIME_SELECTION', '这是 Agent-Tavern 作品备份，请选择 AT 导入');
  if (input.sourceMetadata !== undefined || input.files !== undefined)
    throw hostError('CARD_WORLDBOOK_CONFLICT', '作品备份已包含设定，请勿另配来源或世界书');
  if (requiredConfirmations.includes('sourceRules'))
    throw hostError('AT_RULES_APPROVAL', '备份不能转移公式或人物归属许可，请从原卡重新预览并确认规则');
  const state = requiredConfirmations.includes('authorState');
  if (state ? !isDeepStrictEqual(input.authorState, { enabled: true }) :
    input.authorState !== undefined && !isDeepStrictEqual(input.authorState, { enabled: false }))
    throw hostError('AUTHOR_STATE_INVALID', '请按备份的原状态协议重新确认此作品的状态写入');
  const semantics = workshopSemanticsPolicy(input.workshopSemantics);
  if (pack.workshopSemantics?.enabled ? !isDeepStrictEqual(semantics, workshopSemanticsPolicy(pack.workshopSemantics)) : semantics?.enabled)
    throw hostError('WORKSHOP_SEMANTICS_INVALID', '请重新确认此作品的原触发规则');
}

export function previewAtBackup({ pack, requiredConfirmations }) {
  const { title, cardMetadata, originalUi, displayRules = [], worldbook, openings } = pack;
  const text = visibleAuthorText(plainCardText(pack.premise)).replace(/data:[\w.+/-]*;base64,[a-z\d+/]+=*/gi, ' ').trim();
  const book = pack.stCompatibility?.worldbook.entries ?? worldbook;
  const preview = { title, author: typeof cardMetadata?.creator === 'string' ? cardMetadata.creator.trim() : '',
    description: Array.from(text.slice(0, 6000)).slice(0, 3000).join(''),
    tags: Array.isArray(cardMetadata?.tags) ? cardMetadata.tags.filter(tag => typeof tag === 'string') : [],
    worldbookEntries: book.length, regexCount: displayRules.length, openingCount: openings.length };
  const features = { interactive: Boolean(originalUi?.length || pack.ui.author_templates?.length), dynamicState: requiredConfirmations.includes('authorState'),
    scripts: Boolean(pack.originalHelper?.scripts.some(script => script.enabled !== false)),
    worldbookEntries: book.filter(r => r.enabled !== false && !r.disable && !r.disabled).length };
  const result = { runtimeId: 'agent-tavern', nativeCard: true, requiredConfirmations, preview, features,
    reason: '这是 Agent-Tavern 作品备份。', compatibility: requiredConfirmations.includes('sourceRules')
      ? '公式或人物归属许可不能随备份转移，请从原卡重新预览并确认。' : '导入会另建作品，不会覆盖原作或恢复存档。',
    ...(pack.workshopSemantics?.enabled && { workshopSemantics: pack.workshopSemantics }) };
  try {
    const remoteScriptDomains = pack.cardOrigin?.family === 'legacy-st'
      ? inspectAtLegacyDomains(pack, true, true) : originalScriptDomains({ originalUi, displayRules });
    if (remoteScriptDomains.length) result.remoteScriptDomains = remoteScriptDomains;
  } catch { result.remoteInspectionUnavailable = true; }
  return result;
}

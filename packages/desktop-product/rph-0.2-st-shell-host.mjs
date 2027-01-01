import { bindingOf, createStSaveDefinition, versionIdentity } from './st-save-definition.mjs';
import { stPlayerProfile } from './player-personas.mjs';
import { projectOpeningProgram } from '../compatibility/st-compat/opening-program.mjs';
import { fixedChildDocument } from '../compatibility/st-compat/bridge/fixed-child-document.mjs';
import { fixedActionDraft } from '../compatibility/st-compat/bridge/fixed-action-draft.mjs';
import { fixedHistoryPage } from './st-panel-history.mjs';
import { sessionUpdateFeedback } from '../compatibility/st-compat/session-template-updates.mjs';
import { passiveCharacterPanel, topCharacterPanelReader } from '../compatibility/st-compat/passive-character-panel.mjs';
import { mainModelSessionView } from '../compatibility/st-compat/main-model-session-view.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { resolveStageAppEntry } from '../compatibility/st-compat/stage-app-compiler.mjs';
import { derivedAsset, indexPanelDeclarations, projectPanelAssets } from './st-panel-declarations.mjs';
import { declaresStFooterMedia } from '../compatibility/st-panel-declarations.mjs';
import { createPanelGeneration } from './st-panel-generation.mjs';
import { applicationImageSource } from './st-application-image.mjs';
import { isSelectorApplication } from './st-stage-app-text.mjs';
import { generatedOpeningActions } from './st-generated-opening.mjs';
import { createLocalOpening, localOpeningActions } from './st-local-opening.mjs';
import { createPanelBookPatches, panelBookActions } from './st-panel-book-patch.mjs';
import { createFooterStatePatches, footerStateActions } from './st-footer-state-patch.mjs';
import { publishFooterDocument, readFooterDocument } from './st-footer-book-document.mjs';
import { openInterruptedReplies } from './st-interrupted-reply.mjs';
import { compareSt } from './workshop-precheck-st.mjs';
import { declaredMvuVersion } from './card-sandbox-policy.mjs';
import { readStHistory, stBranchHeader, stWindow } from './st-history.mjs';
import { forkStSetting } from '../compatibility/st-setting-publication.mjs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { stMemorySlot } from './story-memory.mjs';
import { checkPlayDispatch } from './play-model-invocation.mjs';
import { compileStShellCard, compileStShellWorldbook, createStShellSession, stOpeningSource, stSnapshotAtMessage, createStShellGenerationAdapter, mapStShellDefinition } from '../compatibility/st-shell-session.mjs';
import { parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { createPortableGameSession } from '../compatibility/portable-game-identity.mjs';
import { validateStChat } from '../compatibility/portable-st-native.mjs';
import { inventoryAction, inventoryActions } from './inventory-action.mjs';
import { canReviewStOpening, handleStOpening } from './st-opening-action.mjs';
import { promptDigest } from '../compatibility/st-compat/script-capabilities.mjs';
import { repairTarget } from '../compatibility/st-compat/variable-repair.mjs';
import { assertStJson } from '../compatibility/st-shell-semantics.mjs';
import { MVU_DELIVERY_V2, createMvuNarrativeStream } from '../compatibility/st-compat/mvu-delivery.mjs';
import { exportPortableBackup } from '../compatibility/charx-and-portable-backup.mjs';
import { inheritedStRequests, retainedExternalHistory, retiredImportedSwipe } from '../compatibility/portable-st-native.mjs';
import { safeJson } from '../client/runtime-shell/custom-ui/protocol.mjs';
import { publishStTemplate } from './author-template-roots.mjs';
import { createAtomicJsonFile, hostError } from './batch1-02-host-support.mjs';
import { checkedPath, leaf, readBoundFile } from './rph-0.2-real-host-files.mjs';
import { createStCardBridge02 } from './rph-0.2-st-card-bridge.mjs';
import { queryPlayWorldbook } from './play-worldbook.mjs';
import { compileDeclarativeShellCard } from '../compatibility/st-compat/declarative-shell-card.mjs';
import { resolveCardRuntimeFamily } from '../compatibility/clean-room-runtime-family.mjs';
import { createSandboxedEjsRenderer, compileEjsTemplateGrant } from '../compatibility/st-compat/ejs-template-renderer.mjs';
import { createPublishedStCards02 } from './rph-0.2-card-working-copy.mjs';
import { escapeDisplayHtml, hideProtocolBlocksOnly, stPublicSource } from '../compatibility/play-display-regex.mjs';
import { dispatchStCommand } from '../compatibility/st-compat/slash-commands.mjs';
import { withOriginalUiLibraries } from '../agent-tavern-runtime/original-ui-libraries.mjs';
import { createPlayVisionInput } from './rph-0.2-play-vision-input.mjs';
import { createEngineConfigService } from './rph-0.2-engine-config-service.mjs';
import { openMemoryService, syncPeopleMetRoster } from '../memory-service/index.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { writingInstruction } from '../writing-presets/specification.mjs';

const validTemperature = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 5 ? value : undefined;

const rejectedVariableOperations = new Set(['ST_VARIABLE_PATH', 'ST_VARIABLE_TEST', 'ST_VARIABLE_PATCH', 'ST_VARIABLE_JSON']);

function returnedVariableTool(request, response) {
  const calls = response?.tool_calls;
  return !request.mvuDelivery && request.tools?.length === 1 && request.tools[0].function?.name === 'mvu_submit_update' &&
    Array.isArray(calls) && calls.length === 1 && calls[0]?.type === 'function' && calls[0].function?.name === 'mvu_submit_update';
}

/** Reuse the selected model and transport; ST semantics remain in createStShellSession. */
export function createStShellModel02({ model, dshRuntime = 'off', onDshSession }) {
  const vision = createPlayVisionInput();
  const boundary = Object.freeze({ async generate({ messages, signal, modelSelection, generation, temperature, tools, mvuDelivery, onVisibleDelta, assertMemoryAccess }) {
    if (!modelSelection || await model.assertModelSelection(modelSelection) !== true)
      throw hostError('MODEL_NOT_CONFIGURED', '请保存 ST 卡可用的主模型');
    const effectiveTemp = validTemperature(temperature ?? generation?.temperature);
    const effectiveMaxTokens = Number.isSafeInteger(generation?.maxOutputTokens) && generation.maxOutputTokens > 0 ? generation.maxOutputTokens : undefined;
    const joint = mvuDelivery === MVU_DELIVERY_V2;
    const preview = joint && createMvuNarrativeStream();
    let offset = 0;
    signal?.throwIfAborted();
    checkPlayDispatch({ assertMemoryAccess });
    return model.transport.run({ modelSelection, signal, contextInsight: { scene: 'st' },
      ...(assertMemoryAccess && { assertMemoryAccess }),
      messages: messages.map(({ role, content }) => ({ role, content })),
      ...(!joint && { tools: tools ?? {} }),
      ...((joint || onVisibleDelta) && { onTextProgress(accumulated) {
        // Provider emits cumulative content, whereas the envelope decoder consumes deltas.
        const chunk = accumulated.slice(offset);
        const delta = joint ? preview.push(chunk) : chunk;
        offset = accumulated.length;
        if (delta && !signal?.aborted) onVisibleDelta?.(delta);
      } }),
      ...(generation === undefined ? {} : { generation }),
      ...(effectiveTemp === undefined ? {} : { temperature: effectiveTemp }),
      ...(effectiveMaxTokens === undefined ? {} : { maxTokens: effectiveMaxTokens }) });
  } });
  return Object.freeze({ ...createStShellGenerationAdapter({ model: boundary, dshRuntime, onDshSession }),
    async memoryWindow(selection) {
      if (!selection) return;
      if (model.resolveContextWindow) return model.resolveContextWindow(selection, {});
      const catalog = await model.settings.readCatalog();
      if (!catalog?.ok) throw hostError('MODEL_CATALOG_READ', '模型目录读取失败');
      return catalog.value.groups.find(group => group.id === selection.provider)?.models.find(item => item.id === selection.model)?.contextWindow;
    },
    async prepareUserMessage({ text, attachments, modelSelection }) {
      if (!modelSelection || await model.assertModelSelection(modelSelection) !== true)
        throw hostError('MODEL_NOT_CONFIGURED', '请保存 ST 卡可用的主模型');
      const catalog = await model.settings.readCatalog();
      if (catalog?.ok !== true) throw hostError(catalog?.code ?? 'MODEL_CATALOG_READ', '模型目录读取失败');
      const info = catalog.value.groups.find(row => row.id === modelSelection.provider)
        ?.models.find(row => row.id === modelSelection.model);
      return vision.buildUserMessage({ text, attachments, modelInfo: info });
    } });
}

const metadataOf = saved => saved?.nativeSave?.records?.[0]?.chat_metadata?.rph_st_shell;
/** Import keeps the opaque source separately; semantics must consume that source, not the display mapping. */
async function originalFor(dataRoot, originals, input) {
  // No caller here exports a PNG. Keep the normal source checks but skip rebuilding its carrier.
  const readOriginal = async scope => {
    const { pngBytes, ...source } = await originals(scope);
    if (pngBytes) source.pngRevision = 'png-' + createHash('sha256').update(pngBytes).digest('hex');
    return source;
  };
  return createPublishedStCards02({ persistenceRoot: join(dataRoot, 'rph-0.2'), readOriginal })
    .read({ runtimeId: 'sillytavern', workId: input.workId });
}
// Source revisions belong to the native records, not the author-editable message
// payload. Old saves without this field start at their last committed revision.
function sourceRevision(record, fallback) {
  const value = record?.world_runtime_source_revision;
  return Number.isSafeInteger(value) && value >= 0 && value <= fallback ? value : fallback;
}
// Outside the script-visible snapshot and its checkpoints. A copied header
// reserves numbers, but cannot sign a completion for its new owner.
function requestLedger(saved, scope) {
  const ledger = saved && !isDeepStrictEqual(saved.scope, scope)
    ? inheritedStRequests(saved, scope)
    : saved?.nativeSave.records[0].chat_metadata.rph_st_requests;
  if (!ledger) return { scope, completed: [], inherited: [] };
  if (![ledger.completed, ledger.inherited].every(ids => Array.isArray(ids) && ids.every(id => typeof id === 'string' && id)))
    throw hostError('ST_RECOVERY_SCOPE', '请求记录格式无效');
  return isDeepStrictEqual(scope, ledger.scope) ? ledger
    : { scope, completed: [], inherited: [...ledger.inherited, ...ledger.completed] };
}
function assertUnused(row, requestId) {
  if (row.inherited.has(requestId)) throw hostError('ST_REQUEST_INTERRUPTED', '该编号来自原分支，请回原档核对');
  if (row.submissions.has(requestId))
    throw hostError('REQUEST_ALREADY_COMMITTED', '该请求已提交，请按原请求读取结果。');
  if (row.revisionIds.has(requestId)) throw hostError('ST_REQUEST_INTERRUPTED', '旧修订已使用该编号，无法确认原请求归属');
  if (row.recoveryError) throw hostError('ST_RECOVERY_UNAVAILABLE', '无法核对上次请求，已暂停发送');
}
const importedSwipeOf = saved => saved?.nativeSave.records[0].chat_metadata.rph_st_swipe;
const externalHistoryOf = saved => saved?.nativeSave.records[0].chat_metadata.rph_st_external_history;
function saveOf(scope, snapshot, name, previous, changes, binding = bindingOf(previous), completedId, selectedSwipe) {
  if (previous && previous.scope.sessionId !== scope.sessionId) {
    snapshot = forkStSetting(snapshot, previous, scope);
    if (binding) {
      const { active, events, undo, ...inherited } = binding;
      binding = inherited;
    }
  }
  const { messages, ...metadata } = snapshot;
  const ledger = requestLedger(previous, scope);
  const imported = previous && isDeepStrictEqual(scope, previous.scope)
    ? previous.nativeSave.records[0].chat_metadata.rph_st_import : undefined;
  const swipe = selectedSwipe ?? retiredImportedSwipe(previous, messages);
  const externalHistory = retainedExternalHistory(previous, messages, snapshot.authorNote);
  const requests = completedId ? { ...ledger, completed: [...ledger.completed, completedId] } : ledger;
  const records = [stBranchHeader(snapshot, { rph_branch: previous?.nativeSave.records[0].rph_branch,
    user_name: '玩家', character_name: name, chat_metadata: { rph_st_shell: metadata, ...(binding && { rph_st_card_sync: binding }),
      ...(imported !== undefined && { rph_st_import: imported }),
      ...(swipe && { rph_st_swipe: swipe }),
      ...(externalHistory && { rph_st_external_history: externalHistory }),
      ...(requests.completed.length || requests.inherited.length ? { rph_st_requests: requests } : {}) } }),
    ...messages.map((message, index) => {
      // Preserve the complete session-owned envelope (including variableSubmissions and
      // variableRepairLog). The script-writable message.extra is nested inside it.
      const { id, role, content, ...extra } = message;
      const old = previous?.nativeSave.records[index + 1];
      const same = old && old.extra.world_runtime_message_id === id &&
        (old.extra.role ?? (old.is_user ? 'user' : old.is_system ? 'system' : 'assistant')) === role &&
        old.extra.name === extra.name && old.extra.speaker === extra.speaker;
      const unchanged = same && old.mes === content && (old.extra.swipe_id ?? 0) === (extra.swipe_id ?? 0) &&
        JSON.stringify(old.extra.data) === JSON.stringify(extra.data) &&
        JSON.stringify(old.extra.variables?.[old.extra.swipe_id ?? 0]) === JSON.stringify(extra.variables?.[extra.swipe_id ?? 0]);
      // Collect script writes and host edits in the existing JSONL pass.
      if (old && changes) {
        if (!same) changes.rebuild = true;
        else if (!unchanged) changes.indices.push(index);
      }
      return { name: extra.name ?? (role === 'user' ? '玩家' : name),
        world_runtime_source_revision: unchanged
          ? sourceRevision(old, metadataOf(previous).revision) : snapshot.revision,
        is_user: role === 'user', is_system: extra.is_hidden ?? role === 'system', mes: content,
        extra: { ...extra, ...(extra.is_hidden === undefined ? {} : { role }), world_runtime_message_id: id } };
    })];
  return createPortableGameSession({ scope, nativeSave: { runtimeId: scope.runtimeId, workId: scope.workId,
    sessionId: scope.sessionId, records, jsonl: records.map(row => JSON.stringify(row)).join('\n') + '\n' } });
}
function snapshotOf(saved) {
  return { ...structuredClone(metadataOf(saved)), messages: saved.nativeSave.records.slice(1).map(row => {
    const { world_runtime_message_id: id, ...extra } = row.extra;
    return { id, role: row.is_user ? 'user' : row.is_system ? 'system' : 'assistant', content: row.mes, ...structuredClone(extra) };
  }) };
}

export const cardRegexAllowed = config => config?.regex?.allowCardRegex ?? true;

/** One host owner, existing ST JSONL save envelope and existing atomic writer. */
export async function createStShellHost02({ definitions, readStPreferences, playMode = false, onDiagnostic, dataRoot, workspaceId, originals, model, storageFactory = createAtomicJsonFile, publicationGuardFor, authorStateFor, authorScriptsFor, slashCommandsFor, cardUiFor, cardBridgeHandlers,
  cardIdentityFor, sourceVersionFor, backupStWork, mvuSubmitUpdateFor, rollPoolGranted, stageFrames, panelGeneration: panelPorts, scriptGrants, sandboxProjection, openingGrantVersion, panelBookGrantVersion, ejsFor, ejsRenderer = createSandboxedEjsRenderer(), engineConfigFor, personaFor, defaultPlayerName, writingPresets }) {
  const root = await checkedPath(join(dataRoot, 'native', 'st-shell-sessions'));
  await fs.mkdir(root, { recursive: true });
  const sessions = new Map(), attaching = new Map(), attachingWorks = new Map(), running = new Map(), readings = new Map(), closed = new Set(), saving = new Set(); let retiring = false;
  let stMemory = null;
  const stArchives = new Map();
  const memoryReaders = new Set();
  const perspective = () => ({ playerId: 'player', cycle: 1 });
  function ensureStArchive(row) {
    check();
    if (!stMemory) stMemory = openMemoryService({ path: join(root, 'memory-v2.sqlite') });
    const key = memoryV2ScopeKey(row.scope);
    let binding = stArchives.get(key);
    if (!binding) {
      const { workId } = row.scope;
      binding = {};
      binding.archive = stMemory.openArchive({
        scope: row.scope, filterInactiveSourcesInList: true, readPerspective: perspective,
        onStoryWrite() {
          // Settings apply across saves of this work. A note is still read by
          // its own archive, never by the session that triggered this check.
          for (const reader of memoryReaders) if (reader.workId === workId) reader.recheck();
        },
        readContext() {
          const cursor = binding.cursor;
          if (!cursor) throw hostError('ST_ARCHIVE_LAGGING', '档案尚未追上当前存档，请重新打开档案');
          return { ...perspective(), validSourceIds: [...cursor.sources], matchesSource: entry =>
            entry.origin === 'player' || cursor.entries.has(entry.id) };
        },
        assertAccess: () => { if (retiring) throw hostError('HOST_02_RETIRED', 'ST 会话宿主正在关闭'); },
      });
      stArchives.set(key, binding);
    }
    return binding;
  }

  // One cursor per mounted save. Normal sends visit only the new suffix; known
  // edits revisit the one paired diary. Bulk script writes can change roles,
  // and deletion can renumber every following floor: rebuild on those boundaries.
  function syncStArchive(row, snap, records, changes) {
    const revision = snap.revision;
    let binding;
    try {
      binding = ensureStArchive(row);
      const { archive } = binding, messages = snap.messages;
      const previous = binding.owner === row.scope && binding.cursor;
      const incremental = previous && changes && !changes.rebuild && previous.revision + 1 === revision && messages.length >= previous.length;
      const at = index => sourceRevision(records[index + 1], revision);
      const cursor = incremental ? previous : { length: 0, count: 0, pending: null,
        proofs: new Map(), pairs: new Map(), entries: new Set(), sources: new Set(), speakers: new Map() };
      const diaries = [], people = [];
      const speaker = index => {
        const msg = messages[index], sourceId = msg.id;
        const name = String(msg.speaker ?? msg.name ?? '').trim();
        if (msg.role === 'user' || !name || (cursor.speakers.has(name) && cursor.speakers.get(name) !== sourceId)) return;
        cursor.speakers.set(name, sourceId);
        const entityId = 'st-speaker:' + name;
        cursor.entries.add('people-met:1:' + entityId);
        people.push({ entityId, name, sourceId, revision: at(index), summary: '本局对话中出场人物' });
      };
      const diary = ({ assistant, user, floor }) => {
        const msg = messages[assistant], input = messages[user]?.content;
        const raw = String(msg.content ?? ''), cleanUser = String(input ?? '').trim();
        const clean = hideProtocolBlocksOnly(stPublicSource(raw)).replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        const id = `turn:${msg.id}`;
        cursor.proofs.set(msg.id, [msg.swipe_id ?? 0, at(assistant), user === null ? null : [messages[user].id, at(user)]]);
        cursor.entries.add(id);
        diaries.push({ id, kind: 'story_diary', title: `第${floor}楼`,
          revision: user === null ? at(assistant) : Math.max(at(user), at(assistant)),
          text: cleanUser ? `玩家：${cleanUser}\n正文：${clean}` : `正文：${clean}`,
          originalText: user !== null ? `玩家：${input}\n正文：${raw}` : `正文：${raw}`,
          sourceId: msg.id, sourceMessageId: msg.id, knownBy: ['player'], cycle: 1 });
      };
      if (incremental) {
        const edits = new Set();
        for (const index of changes.indices) {
          speaker(index);
          const pair = cursor.pairs.get(messages[index].id);
          if (pair) edits.add(pair);
        }
        for (const pair of edits) diary(pair);
      }
      const start = cursor.length;
      for (let i = start; i < messages.length; i++) {
        const msg = messages[i];
        cursor.sources.add(msg.id);
        speaker(i);
        if (msg.id === 'opening') continue;
        if (msg.role === 'user') cursor.pending = i;
        if (msg.role !== 'assistant') continue;
        const pair = { assistant: i, user: cursor.pending, floor: ++cursor.count };
        cursor.pairs.set(msg.id, pair);
        if (cursor.pending !== null) cursor.pairs.set(messages[cursor.pending].id, pair);
        diary(pair);
        cursor.pending = null;
      }
      if (diaries.length) archive.sync(diaries, { changedOnly: true });
      if (people.length) syncPeopleMetRoster(archive, people, { cycle: 1 });
      cursor.length = messages.length;
      cursor.revision = revision;
      binding.owner = row.scope;
      binding.cursor = cursor;
      row.archiveSync = { state: 'current', revision, syncedRevision: revision,
        scanned: messages.length - start + (incremental ? changes.indices.length : 0), diaries: diaries.length };
    } catch (error) {
      // The chat commit already succeeded. Never advertise a partial archive or
      // advance its watermark: next open/commit reconciles from the saved head.
      if (binding) binding.cursor = null;
      row.archiveSync = { state: 'lagging', revision, syncedRevision: row.archiveSync?.syncedRevision ?? null,
        code: error.code ?? 'ST_ARCHIVE_SYNC_FAILED', message: error.message };
    }
  }
  const abortableGenerate = (signal, fn) => {
    if (!signal) return fn();
    if (signal.aborted) return Promise.reject(signal.reason ?? Object.assign(new Error('ST 生成已取消'), { name: 'AbortError', code: 'ST_GENERATION_CANCELLED' }));
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(signal.reason ?? Object.assign(new Error('ST 生成已取消'), { name: 'AbortError', code: 'ST_GENERATION_CANCELLED' }));
      signal.addEventListener('abort', onAbort, { once: true });
      Promise.resolve().then(fn).then(
        value => { signal.removeEventListener('abort', onAbort); if (signal.aborted) onAbort(); else resolve(value); },
        error => { signal.removeEventListener('abort', onAbort); reject(error); },
      );
    });
  };
  const vision = createPlayVisionInput();
  const configRoot = join(dataRoot, 'rph-0.2');
  const engineConfig = createEngineConfigService({ dataRoot });
  const readOptionalConfig = async name => {
    try { return JSON.parse((await readBoundFile(configRoot, name)).toString('utf8')); }
    catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
  };
  const readEngineConfig = engineConfigFor ?? (() => readOptionalConfig('engine-config.json'));
  const readPersona = async () => {
    const value = personaFor ? await personaFor() : (await readOptionalConfig('ui-prefs.json'))?.userPersona;
    const persona = value?.userPersona ?? value;
    return personaFor ? persona : stPlayerProfile(persona, defaultPlayerName);
  };
  const file = id => join(root, leaf(id) + '.json');
  const validate = (saved, input) => {
    if (saved?.format !== 'portable-game-session/v1' || !saved.scope || saved.scope.workspaceId !== workspaceId ||
      saved.scope.runtimeId !== 'sillytavern' || saved.scope.workId !== input.workId || saved.scope.sessionId !== input.sessionId ||
      !metadataOf(saved)) throw hostError('PLAY_SESSION_INVALID', 'ST 保存与原会话身份不一致');
    validateStChat(saved.nativeSave, saved.scope); return saved;
  };
  const load = async input => validate(JSON.parse((await readBoundFile(root, leaf(input.sessionId) + '.json')).toString('utf8')), input);
  const checkBranch = (input, scope) => {
    if (input.workId !== scope.workId || input.branchId !== undefined && input.branchId !== scope.branchId)
      throw hostError('PLAY_SCOPE_INVALID', '分支已变化，请核对原档');
  };
  const check = () => { if (retiring) throw hostError('HOST_02_RETIRED', 'ST 会话宿主正在关闭'); };
  const attach = async (input, saved) => {
    check(); const id = input.sessionId;
    if (sessions.has(id)) {
      const row = sessions.get(id); if (row.scope.workId !== input.workId) throw hostError('PLAY_SESSION_INVALID', 'ST 会话不属于当前作品');
      await row.session.refreshAuthorGrants();
      return row;
    }
    if (attaching.has(id)) return attaching.get(id);
    const task = (async () => {
      const binding = bindingOf(saved);
      const pinned = binding?.version ?? (!saved && definitions ? await definitions.versionFor(input.workId) : undefined);
      if (pinned && !definitions) throw hostError('PLAY_WORK_VERSION_MISSING', '此宿主无法读取存档绑定的作品版本');
      const before = pinned ? { version: pinned } : await sourceVersionFor?.(input);
      const original = pinned ? await definitions.read(input.workId, saved ? pinned : undefined) : await originalFor(dataRoot, originals, input);
      if (pinned && original.version !== pinned) throw hostError('NATIVE_EDIT_CONFLICT', '正式版本已变化，请重新打开');
      const card = original.card;
      const stable = pinned || before && isDeepStrictEqual(before, await sourceVersionFor(input));
      if (stable && binding?.origin && binding.origin === JSON.stringify(before))
        await definitions?.rememberOriginal?.(input.workId, binding.origin);
      const revision = original.revision;
      const useOpenedSource = async () => !!pinned || stable && isDeepStrictEqual(before, await sourceVersionFor(input));
      const source = card.data ?? card.character ?? card;
      const identityFor = pinned ? () => ({ workspaceId, runtimeId: 'sillytavern', workId: input.workId,
        cardRevision: versionIdentity(pinned) }) : cardIdentityFor;
      const cardIdentity = await identityFor?.({ workId: input.workId });
      const grantInput = { workId: input.workId, ...(cardIdentity ? { cardIdentity } : {}) };
      const ejsTemplates = compileEjsTemplateGrant(ejsFor ? await ejsFor(grantInput) : source.extensions?.rph_ejs_templates);
      if (ejsTemplates.enabled && typeof ejsRenderer?.render !== 'function')
        throw hostError('ST_EJS_BINDING', '已授权的 EJS 卡须连接模板 renderer');
      const compile = resolveCardRuntimeFamily(card) === 'declarative-card' ? compileDeclarativeShellCard : compileStShellCard;
      // Only the trusted owner can grant this exact revision. Neither UI trust nor card data is a grant.
      let detectedVersion;
      const readDeclaredVersion = () => {
        if (detectedVersion === undefined) detectedVersion = declaredMvuVersion(card);
        return detectedVersion;
      };
      const submitGrant = async expectedRevision => {
        if (!mvuSubmitUpdateFor || !cardIdentity?.cardRevision || cardIdentity.workspaceId !== workspaceId ||
          cardIdentity.runtimeId !== 'sillytavern' || cardIdentity.workId !== input.workId) return;
        const grant = await mvuSubmitUpdateFor({ readDeclaredVersion, capability: 'mvu.submit_update', cardIdentity: structuredClone(cardIdentity), expectedRevision });
        if (grant?.enabled !== true || !isDeepStrictEqual(grant.cardIdentity, cardIdentity) || retiring ||
          !isDeepStrictEqual(await identityFor({ workId: input.workId }), cardIdentity) ||
          (sourceVersionFor && !await useOpenedSource())) return;
        return { enabled: true, version: grant.version === undefined ? 1 : grant.version,
          initializeDisabled: !saved && grant.initializeDisabled === true };
      };
      const mvuSubmitUpdate = compile === compileStShellCard ? await submitGrant() : undefined;
      const openingIndex = saved ? saved.nativeSave.records[1]?.extra?.swipe_id : input.openingIndex;
      const compiled = compile({ input: card, mvuSubmitUpdate, openingIndex, cardUi: await cardUiFor?.(grantInput),
        authorState: await authorStateFor?.({workId:input.workId}),
        authorScripts: await authorScriptsFor?.(grantInput),
        slashCommands: await slashCommandsFor?.(grantInput),
        ...(publicationGuardFor ? { publicationGuard: await publicationGuardFor({ workId: input.workId }) } : {}) });
      const scope = saved?.scope ?? { workspaceId, runtimeId: 'sillytavern', workId: input.workId, sessionId: id, branchId: id };
      const persona = await readPersona();
      const storage = storageFactory({ file: file(id) });
      const row = { scope, identityFor, writingWork: { writingPresetId: card.writingPresetId ?? source.writingPresetId }, storage, ejsTemplates, cardIdentity, useOpenedSource, displayGeneration: Symbol(), selection: undefined, editor: null, confirmation: null };
      if (compiled.cardUi.iframe && !cardIdentity) {
        let cardRevision = original.cardRevision;
        if (!cardRevision) {
          const source = await fs.stat(await checkedPath(join(dataRoot, 'native', 'sillytavern', 'characters', leaf(input.workId))));
          cardRevision = `source-${source.mtimeMs}-${source.size}`;
        }
        row.cardIdentity = { workspaceId, runtimeId: 'sillytavern', workId: input.workId, cardRevision };
      }
      if (sandboxProjection) {
        const index = indexPanelDeclarations(compiled, sandboxProjection.enabled?.(cardIdentity));
        row.scriptDomains = index.domains;
        row.stagePlans = index.plans;
        row.panelDeclarations = index.resolve;
      }
      row.bookVersion = JSON.stringify([row.cardIdentity?.cardRevision, revision]);
      const initialConfig = await readEngineConfig();
      const relaxedDisplayTags = initialConfig?.stCompat?.relaxedDisplayTags ?? true;
      const versionForBook = () => row.session?.bookHead === undefined ? row.bookVersion : row.bookVersion + ':' + row.session.bookHead;
      row.versionForBook = versionForBook;
      const worldbookFor = async ({ replayBook } = {}) => {
        const sameSource = await useOpenedSource();
        const edited = row.session?.bookHead !== undefined;
        if ((edited || replayBook !== undefined) && !sameSource) throw hostError('ST_WORLDBOOK_SOURCE_CHANGED', '世界书底本已更换');
        // A deletion replays the book from that turn, not today's local edits or their receipt.
        if (replayBook !== undefined) return { book: await withGlobalBooks(replayBook), revision };
        const reuse = compiled.family === 'st-card' && sameSource;
        const current = reuse ? { book: row.session?.readSessionBook() ?? compiled.book, revision } : await originalFor(dataRoot, originals, input);
        const bookVersion = current.revision === revision && (!sourceVersionFor || sameSource) ? versionForBook() : undefined;
        const local = edited ? row.session.readSessionBook() : reuse ? current.book : compileStShellWorldbook(current.card, { categoricalGroups: compiled.family === 'st-card' });
        return { book: await withGlobalBooks(local), revision: current.revision, bookVersion };
      };
      const withGlobalBooks = async local => {
        const config = await readEngineConfig();
        const bindings = (config?.worldbooks?.entries ?? []).filter(binding => binding.enabled !== false);
        if (!bindings.length) return local;
        const book = { ...local, entries: [...local.entries] };
        for (const binding of bindings) {
          const content = binding.book ?? await engineConfig.readWorldbookContent({ id: binding.id });
          if (!content) continue;
          const rawEntries = Array.isArray(content.entries) ? content.entries : Object.values(content.entries ?? {});
          const entries = rawEntries.map(raw => {
            if (!raw || typeof raw !== 'object') return raw;
            const entry = structuredClone(raw);
            if (entry.keys === undefined && Array.isArray(entry.key)) entry.keys = entry.key;
            if (entry.secondary_keys === undefined && Array.isArray(entry.keysecondary)) entry.secondary_keys = entry.keysecondary;
            if (entry.scan_depth === null || entry.scan_depth === '') delete entry.scan_depth;
            if (entry.scanDepth === null || entry.scanDepth === '') delete entry.scanDepth;
            if (entry.extensions && typeof entry.extensions === 'object') {
              if (entry.extensions.scan_depth === null || entry.extensions.scan_depth === '') delete entry.extensions.scan_depth;
              if (entry.extensions.scanDepth === null || entry.extensions.scanDepth === '') delete entry.extensions.scanDepth;
            }
            return entry;
          });
          const normalizedBook = { ...content, entries };
          if (normalizedBook.scan_depth === null || normalizedBook.scan_depth === '') delete normalizedBook.scan_depth;
          if (normalizedBook.scanDepth === null || normalizedBook.scanDepth === '') delete normalizedBook.scanDepth;
          const globalBook = compileStShellWorldbook({ data: { name: binding.name, character_book: normalizedBook } },
            { categoricalGroups: compiled.family === 'st-card' });
          book.entries.push(...globalBook.entries.map((entry, index) => {
            const extensions = { ...entry.extensions };
            for (const [key, aliases] of Object.entries({ scan_depth: ['scan_depth', 'scanDepth'],
              case_sensitive: ['case_sensitive', 'caseSensitive'], match_whole_words: ['match_whole_words', 'matchWholeWords'],
              use_group_scoring: ['use_group_scoring', 'useGroupScoring'] })) {
              if (aliases.some(alias => entry[alias] != null || extensions[alias] != null)) continue;
              const inherited = aliases.find(alias => globalBook[alias] !== undefined);
              if (inherited) extensions[key] = globalBook[inherited];
            }
            // 每本原生书的数字 ID 从零开始；同池选择和 sticky/cooldown 使用唯一身份。
            const sourceEntryId = entry.id ?? entry.uid ?? index;
            let id = `global:${binding.id}:${sourceEntryId}`;
            while (book.entries.some(existing => existing.id === id)) id += `:${index}`;
            return { ...structuredClone(entry), id, sourceEntryId, sourceBook: binding.id, extensions };
          }));
          if (globalBook.recursive_scanning || globalBook.recursiveScanning) book.recursive_scanning = true;
        }
        return book;
      };
      row.rollPoolCard = async () => {
        const { book, revision: bookRevision } = await worldbookFor();
        if (!cardIdentity?.cardRevision || !await useOpenedSource() || !isDeepStrictEqual(cardIdentity, await identityFor(input)))
          throw hostError('ST_ROLL_POOL_STALE', '卡片已更换，请重新读取');
        return { ...cardIdentity, ...scope, sourceVersion: before, definitionRevision: revision,
          worldbookRevision: bookRevision ?? null, scriptId: 'ejs.prompt', digest: promptDigest(compiled, book) };
      };
      if (scriptGrants && compiled.family === 'st-card') {
        row.scripts = scriptGrants.bind({scope,compiled,identity:row.rollPoolCard,session:()=>row.session});
        row.updater = await row.scripts.updater();
      }
      // File timestamps still fence local grants, but cannot identify a book on a second device.
      const localRevision = row.cardIdentity?.cardRevision;
      const legacy = saved && Object.values(metadataOf(saved).bookEditions ?? {}).some(e => e.cardRevision === localRevision);
      const bookSource = pinned && binding ? binding.bookSource : !legacy && localRevision?.startsWith('source-')
        ? original.pngRevision ?? localRevision : localRevision;
      row.bookSource = bookSource;
      let externalHistory = externalHistoryOf(saved);
      const promptBindings = {
        readExternalHistory: () => externalHistory,
        ...(persona?.name ? { userName: persona.name } : {}),
        personaDescription: persona?.description || persona?.desc || persona?.bio || '',
        personaFor: readPersona,
        relaxedDisplayTags,
        writingInstructionFor: writingPresets && (async () => {
          const { resolved } = await writingPresets.read({ scope, work: row.writingWork });
          return resolved && writingInstruction(resolved);
        }),
        stPresetFor: async () => {
          const config = await readEngineConfig();
          return config?.presets?.entries?.find(entry => entry.id === config.presets.activeId);
        },
        globalRegexFor: async () => (await readEngineConfig())?.regex?.entries ?? [],
        allowCardRegex: async () => cardRegexAllowed(await readEngineConfig()),
        worldbookFor, bookSource,
        definitionRevision: original.revision,
        assertAccess: async binding => {
          const {scope:requested,capability,expectedRevision,path,version} = binding;
          if (retiring || !isDeepStrictEqual(scope, requested)) return false;
          const operation = running.get(id);
          if (capability === 'opening.generated') return operation?.openingAccess?.(expectedRevision) ?? false;
          if (capability === 'opening.panelTurn') return operation?.panelTurnAccess?.(expectedRevision) ?? false;
          if (capability === 'worldbook.write' && operation?.checkPanelBook) return operation.checkPanelBook(expectedRevision);
          if (capability === 'state.edit' && binding.templateId !== undefined)
            return operation?.checkFooterEdit?.(binding) ?? false;
          if (binding.scriptId && capability !== 'script.rollPool') {
            if (!row.updater || row.session.readSnapshot().revision!==expectedRevision) return false;
            return row.updater.access(binding);
          }
          if (capability === 'script.rollPool') {
            const current = await load(input);
            return version === 1 && !operation?.controller.signal.aborted && isDeepStrictEqual(current.scope, scope) &&
              metadataOf(current).revision === expectedRevision;
          }
          if (capability === 'variable.repair' || capability === 'variable.undo' ||
              (operation?.variableAction && ['state.edit', 'mvu.protocol'].includes(capability))) {
            if (!operation?.variableAction || operation.revision !== expectedRevision || operation.controller.signal.aborted ||
                (sourceVersionFor && !await useOpenedSource())) return false;
            if (capability === 'state.edit') return Array.isArray(path) && path.length > 0 &&
              (operation.variableAction === 'variable.undo' || operation.paths.some(authorized => isDeepStrictEqual(path, authorized)));
            if (capability === 'mvu.protocol') return compiled.mvuProtocol?.enabled === true;
            return operation.variableAction === capability;
          }
          if (capability !== 'mvu.submit_update') return true;
          if (version !== undefined && version !== (compiled.mvuSubmitUpdate?.version ?? 1)) return false;
          return compiled.mvuSubmitUpdate?.enabled === true &&
            (await submitGrant(expectedRevision))?.version === (compiled.mvuSubmitUpdate.version ?? 1);
        },
      };
      row.precheck = async (request, initialSnapshot) => {
        const projection = await sandboxProjection(row, compiled, { readOnly: true });
        return compareSt(request, { compiled: row.session.compiled, bindings: promptBindings, initialSnapshot,
          states: projection.states, templatesEnabled: row.ejsTemplates.enabled });
      };
      let importedSwipe = importedSwipeOf(saved);
      async function sameSwipeSource(current) {
        // A pinned version is not necessarily today's head. Reopen that exact
        // definition under the save's binding, never a name-matched new card.
        const source = importedSwipe.source;
        if (pinned) {
          if (!isDeepStrictEqual(source, { version: pinned }) || bindingOf(current)?.version !== pinned ||
              bindingOf(current).bookSource !== versionIdentity(pinned)) return false;
          const loaded = await definitions.read(scope.workId, pinned);
          return loaded.version === pinned && loaded.revision === revision && isDeepStrictEqual(loaded.card, card);
        }
        return !bindingOf(current) && !!stable && isDeepStrictEqual(source, { origin: JSON.stringify(before) }) && await useOpenedSource();
      }
      row.session = createStShellSession({ compiled, scope, playMode, openingIndex: saved ? undefined : openingIndex,
        ...(importedSwipe !== undefined && { readImportedSwipe: () => importedSwipe }),
        memoryWindow: () => model.memoryWindow?.(row.selection),
        memorySlot({ base, messages }) {
          const binding = stArchives.get(memoryV2ScopeKey(scope));
          if (!binding?.cursor || binding.owner !== row.scope || row.archiveSync?.state !== 'current') return;
          return stMemorySlot(binding, scope, base, messages, readStPreferences, memoryReaders);
        },
        onDiagnostic(event) {
          if (event.kind === 'variableUpdate' && event.status === 'failed') {
            const turn = running.get(id);
            if (turn?.journal && turn.controller === row.abortController) turn.updateFailure = event.code;
          }
          if (playMode && ['regex', 'ejs'].includes(event.kind)) {
            row.diagnostics ??= [];
            if (row.diagnostics.length === 64) row.diagnostics.shift();
            row.diagnostics.push(event);
          }
          onDiagnostic?.(event);
        }, scriptUpdater:row.updater, initialSnapshot: saved ? snapshotOf(saved) : undefined,
        authorGrantsFor: cardIdentity && (authorScriptsFor || cardUiFor || slashCommandsFor) ? async () => {
          const [authorScripts, cardUi, slashCommands] = await Promise.all([
            authorScriptsFor?.(grantInput), cardUiFor?.(grantInput), slashCommandsFor?.(grantInput),
          ]);
          return { ...(authorScriptsFor && { authorScripts }), ...(cardUiFor && { cardUi }), ...(slashCommandsFor && { slashCommands }) };
        } : undefined,
        ...promptBindings,
        async displayRegexFor() {
          const config = await readEngineConfig();
          return { globals: structuredClone(config?.regex?.entries ?? []), allowed: cardRegexAllowed(config) };
        },
        readCommittedSnapshot: async ({ signal }) => { signal.throwIfAborted(); return snapshotOf(await load(input)); },
        ...(rollPoolGranted && ejsTemplates.enabled && { authorizeRollPool: async grant => {
          if (retiring || grant.capability !== 'script.rollPool' || grant.version !== 1 || grant.scriptId !== 'ejs.prompt' ||
              !isDeepStrictEqual(scope, grant.scope) || !await useOpenedSource()) return false;
          const card = await row.rollPoolCard();
          return grant.definitionRevision === card.definitionRevision && grant.worldbookRevision === card.worldbookRevision &&
            grant.digest === card.digest && compileEjsTemplateGrant(await ejsFor(grantInput)).enabled && await rollPoolGranted(card);
        } }),
        definitionFor: async () => {
          if (await useOpenedSource()) return { revision, data: compiled.card.data, rules: compiled.rules };
          const current = await originalFor(dataRoot, originals, input);
          if (current.revision === row.session.readDefinitionApplication().displayRevision)
            return { revision: current.revision };
          const mapped = mapStShellDefinition(parseCleanRoomCard(current.card), { refreshOf: compiled });
          return { revision: current.revision, data: mapped.card.data, rules: mapped.rules };
        },
        ...(ejsTemplates.enabled ? { ejsRenderer } : {}),
        projectState: ({ state }) => safeJson(state),
        model: { generate: async request => {
          const hostSignal = row.abortController?.signal;
          const combinedSignal = request.signal && hostSignal
            ? AbortSignal.any([request.signal, hostSignal])
            : (hostSignal ?? request.signal);
          const tempOverride = row.temperature;
          const generation = tempOverride !== undefined
            ? { ...(request.generation ?? {}), temperature: tempOverride }
            : request.generation;
          let messages = request.messages;
          if (row.userContent) {
            const targets = messages.filter(message => message.role === 'user' && message.id === request.inputMessageId);
            if (targets.length !== 1) throw hostError('ST_PRESET_INPUT_SLOT', '附图需要预设保留唯一的聊天记录位置');
            const [target] = targets;
            const content = [{ type: 'text', text: target.content }, ...row.userContent.slice(1)];
            messages = messages.map(message => message === target ? { ...message, content } : message);
          }
          const turn = running.get(id);
          // Keep accumulating decoded text for the terminal receipt, independent of live preview.
          if (hostSignal && turn?.controller?.signal === hostSignal) {
            turn.stream ??= row.session.createStreamDisplay();
            if (generation?.stream === false) turn.hidePreview = true;
          }
          if (turn?.stage && turn.controller.signal === hostSignal) {
            turn.journal ??= await row.replies.begin(turn, turn.input, row.session.revision, onDiagnostic);
            turn.stage = 'model'; turn.version++;
          } else if (turn?.modelAction && turn.controller.signal === hostSignal && !turn.finishAction) {
            assertUnused(row, turn.requestId);
            turn.finishAction = await row.replies.beginAction(turn.requestId);
          }
          const extra = {
            modelSelection: row.selection,
            signal: combinedSignal,
            onVisibleDelta(delta) {
              const active = running.get(id);
              if (active?.controller.signal !== hostSignal || !hostSignal || hostSignal.aborted) return;
              active.stream.append(delta);
              active.sequence = (active.sequence ?? 0) + 1;
              active.journal?.progress();
              if (active.stage) { active.stage = 'writing'; active.version++; }
            },
            ...(generation === undefined ? {} : { generation }),
            ...(tempOverride === undefined ? {} : { temperature: tempOverride }),
          };
          const generationTask = abortableGenerate(request.assertMemoryAccess ? combinedSignal : hostSignal,
            () => model.generate({ ...request, ...extra, messages }));
          try {
            const response = await generationTask;
            if (turn?.journal && turn.controller.signal === hostSignal) {
              turn.ordinaryReplyReturned = !request.mvuDelivery && request.messages.at(-1)?.kind !== 'state_update_reminder';
              const plain = !request.tools && !request.mvuDelivery && (response?.tool_calls == null ||
                (Array.isArray(response.tool_calls) && !response.tool_calls.length));
              turn.inlineText = plain ? response?.text : undefined;
              // Only the original reply supplies tool calls, never a later state reminder.
              turn.returnedVariableTool ??= returnedVariableTool(request, response);
            }
            return response;
          } catch (error) {
            if (turn?.journal && (turn.sequence || error.code !== 'MODEL_NOT_CONFIGURED')) turn.interrupted = true;
            throw error;
          }
        } },
        commit: async ({ scope: requested, expectedRevision, candidate, signal, scriptFence, bookFence, generationRequestId, assertMemoryAccess, importedSelection }) => {
          const changes = { indices: [], rebuild: false };
          let records;
          const turn = !scriptFence && running.get(id);
          const completedId = (turn?.journal || turn?.finishAction) && turn.requestId === generationRequestId ? generationRequestId : undefined;
          if (turn?.stage) { turn.stage = 'settlement'; turn.version++; }
          const write = () => storage.change(async current => {
            signal.throwIfAborted(); check(); validate(current,input);
            if (bookFence) await bookFence();
            if (scriptFence) {
              if (!isDeepStrictEqual(current.scope,scope)) throw hostError('ST_SCRIPT_STALE','存档已切换');
              await scriptFence.verify(snapshotOf(current));
              signal.throwIfAborted(); check();
            } else row.abortController?.signal.throwIfAborted();
            if (!isDeepStrictEqual(scope, requested) || metadataOf(current).revision !== expectedRevision)
              throw hostError('ST_SAVE_STALE', '原 ST 保存已改变，请核对会话');
            let selectedSwipe;
            if (!isDeepStrictEqual(importedSwipeOf(current), importedSwipe) ||
                !isDeepStrictEqual(externalHistoryOf(current), externalHistory))
              throw hostError('ST_HISTORY_CHECKPOINT_REQUIRED', '迁入记录已改变，请重新读取');
            if (importedSelection) {
              if (!isDeepStrictEqual(current.scope, scope) || !isDeepStrictEqual(snapshotOf(current), row.session.readSnapshot()) ||
                  !await sameSwipeSource(current))
                throw hostError('ST_HISTORY_CHECKPOINT_REQUIRED', '迁入存档或作品来源已改变，请保留原稿');
              signal.throwIfAborted(); check();
              selectedSwipe = { ...importedSwipe, selected: candidate.messages.at(-1).swipe_id, revision: expectedRevision + 1 };
            }
            checkPlayDispatch({ assertMemoryAccess });
            turn?.checkLocalOpening?.();
            row.displayGeneration = Symbol();
            row.panelSources = undefined;
            const next = { revision: expectedRevision + 1, ...candidate };
            const value = saveOf(scope, next, compiled.card.data.name, current, changes, undefined, completedId, selectedSwipe);
            records = value.nativeSave.records;
            if (turn?.stage) turn.saveState = 'unknown';
            else if (turn?.requestId) turn.actionRevision = next.revision;
            return { value, result: { status: 'applied', revision: next.revision } };
          });
          const receipt = await (scriptFence ? row.scripts.serial(write) : write());
          if (receipt.status === 'applied') {
            importedSwipe = records[0].chat_metadata.rph_st_swipe;
            externalHistory = records[0].chat_metadata.rph_st_external_history;
          }
          if (completedId && receipt.status === 'applied') row.submissions.add(completedId);
          if (turn?.stage && receipt.status === 'applied') turn.saveState = 'saved';
          if (receipt.status === 'applied' && (stMemory || row.archiveSync)) {
            syncStArchive(row, { ...candidate, revision: receipt.revision }, records, changes);
          }
          return receipt;
        } });
      // An action may change state without generating. Bind the committed
      // event to its live operation, not to a later read of this revision.
      row.session.subscribeState((_, received) => {
        const turn = running.get(id);
        if (received && (turn?.stage || turn?.modelAction) && turn.controller === row.abortController)
          turn.received = received;
      });
      if (!saved) await storage.change(async current => {
        if (current) throw hostError('ST_SAVE_EXISTS', '原 ST 保存已存在，不能新开覆盖');
        const initialBinding = definitions && stable && bookSource ? { bookSource,
          ...(pinned ? { version: pinned } : { origin: JSON.stringify(before) }) } : undefined;
        if (initialBinding?.origin) await definitions.rememberOriginal?.(input.workId, initialBinding.origin);
        return { value: saveOf(scope, row.session.readSnapshot(), compiled.card.data.name, undefined, undefined, initialBinding), result: true };
      });
      if (retiring) { await row.session.close(); check(); }
      // 一次挂载只建一次索引，凭据与正文在同一个原子 JSONL 中提交。
      const ledger = requestLedger(saved, scope);
      row.inherited = new Set(ledger.inherited);
      row.submissions = new Set(ledger.completed);
      row.revisionIds = new Set();
      for (const message of row.session.readSnapshot().messages) {
        // A copied player line still carries its original number. It cannot
        // certify a submission in the new archive, even for old message formats.
        if (message.role === 'user' && message.submitRequestId && !row.inherited.has(message.submitRequestId))
          row.submissions.add(message.submitRequestId);
        if (message.role !== 'assistant' || !Array.isArray(message.revisions)) continue;
        for (const revision of message.revisions) {
          if (['continue', 'regenerate'].includes(revision?.operation) && !row.submissions.has(revision.requestId))
            row.revisionIds.add(revision.requestId);
        }
      }
      try { row.replies = await openInterruptedReplies(root, scope, row.submissions); }
      catch (error) { row.recoveryError = error; }
      sessions.set(id, row); closed.delete(id); return row;
    })(); attaching.set(id, task); attachingWorks.set(id, input.workId);
    try { return await task; } finally { attaching.delete(id); attachingWorks.delete(id); }
  };
  const rowFor = async (input, saved) => {
    const row = await attach(input, saved ?? await load(input));
    await row.session.refreshDefinition(); await cardBridge.prepare(row); return row;
  };
  // /setvar and /getvar are a session capability; every other command keeps
  // the original request identity and generation path.
  const commandFor = (session, command, expectedRevision, requestId) =>
    /^\s*\/(?:setvar|getvar)(?:\s|$)/i.test(command)
      ? dispatchStCommand(session, command, { expectedRevision })
      : session.command(command, { expectedRevision, requestId });
  const project = async (row, { settling = false, received } = {}) => {
    // A reader admitted before the write can outlive its failed receipt. Never
    // publish the pre-write session as the result of checking that action.
    const writing = running.get(row.scope.sessionId)?.actionRevision;
    if (writing !== undefined && row.session.revision !== writing)
      throw hostError('ST_SESSION_BUSY', '正在核对已写入的存档，请稍后再读');
    const snapshot = row.session.readSnapshot(), compiled = row.session.compiled, publicState = row.session.readPublicSnapshot().state;
    const busy = !settling && running.has(row.scope.sessionId);
    const latest = snapshot.messages.at(-1), latestInput = snapshot.messages.at(-2);
    let variableRepair;
    if (!busy && !row.editor && !row.confirmation && latest?.role === 'assistant' && latest.id !== 'opening') {
      const target = row.repairTarget?.expectedRevision === snapshot.revision ? row.repairTarget : {
        messageId: latest.id, swipeId: latest.swipe_id ?? 0, expectedRevision: snapshot.revision, operationId: randomUUID() };
      try {
        repairTarget(snapshot, { ...target, patch: null }, false);
        variableRepair = row.repairTarget = target;
      } catch (error) {
        if (error.code !== 'ST_VARIABLE_REPAIR_TARGET') throw error;
      }
    }
    const canRegenerate = latest?.role === 'assistant' && latestInput?.role === 'user' && Boolean(latest.settlementCheckpoint);
    const canContinue = latest?.role === 'assistant' && latest.is_hidden !== true;
    const actions = Object.entries({ edit: '编辑消息', 'save-edit': '保存消息', 'cancel-edit': '取消编辑',
      ...(snapshot.messages.some(message => message.swipes?.length > 1) ? { swipe: '切换候选回复' } : {}),
      ...(canContinue ? { continue: '续写最后回复' } : {}),
      ...(canRegenerate ? { regenerate: '重新生成最后回复' } : {}), confirm: '确认操作', cancel: '保留原消息' })
      .map(([kind, label]) => ({ actionId: 'message:' + kind, label }));
    const generation = row.displayGeneration, projection = Symbol();
    row.latestDisplay = projection;
    // Decide ownership once for this exact snapshot. Only the verified, unique
    // character template can replace its message fallback, never a regex page.
    let offers;
    const panelOptions = { ejsEnabled: row.ejsTemplates.enabled };
    const panel = passiveCharacterPanel(compiled, publicState, value => { offers = value; }, panelOptions);
    const readTop = topCharacterPanelReader(compiled, panelOptions);
    const mainView = mainModelSessionView(compiled);
    const mainCandidate = mainView && row.cardIdentity && row.identityFor && footerGrant(row.cardIdentity) !== undefined;
    const rendering = snapshot.messages.length && row.session.prepareDisplay({
      includeMessageTemplate: panel?.source !== 'verified-controls/v1' && !mainCandidate && !readTop,
    });
    const display = await Promise.all(snapshot.messages.map(async (message, index) => {
      try {
        const render = await rendering;
        return { id: message.id, ...await render(index) };
      } catch (error) {
        // Retire signals are not display failures: surfacing them as an EJS
        // error would hide that the session/owner is gone.
        if (['ST_SESSION_RETIRED', 'ST_API_CLOSED', 'HOST_02_RETIRED'].includes(error.code)) throw error;
        const displayError = { code: error.code ?? error.name, message: error.message,
          ...(error.ejsOriginal === undefined ? {} : { ejsOriginal: error.ejsOriginal }),
          ...(error.ejsError === undefined ? {} : { ejsError: error.ejsError }),
          ...(error.ruleId === undefined ? {} : { ruleId: error.ruleId }),
          ...(error.macro === undefined ? {} : { macro: error.macro }),
          ...(error.cause ? { cause: { code: error.cause.code ?? error.cause.name, message: error.cause.message } } : {}) };
        const fallback = message.role === 'assistant' ? hideProtocolBlocksOnly(stPublicSource(message.content)) : message.content;
        return { id: message.id, displayError, authorPanel: null, appliedRuleIds: [], requiresIsolation: true,
          html: `<p role="alert">消息显示失败：${escapeDisplayHtml(displayError.code)} — ${escapeDisplayHtml(displayError.message)}</p><pre>${escapeDisplayHtml(fallback)}</pre>` };
      }
    }));
    const domains = snapshot.cardVariableDomains ?? { chat: {}, character: {}, script: {} };
    // Reuse the exact server projection, not client declarations or a second full-history EJS render per asset.
    const isCurrent = () => generation === row.displayGeneration && projection === row.latestDisplay &&
      row.session.revision === snapshot.revision && row.session.compiled === compiled;
    const current = isCurrent();
    bindCardPanels(row, compiled, snapshot, display, stageFrames, current);
    if (current) row.history = stWindow(snapshot, display);
    const bridgeProjection = cardBridge.project(row);
    const cardCapabilities = sandboxProjection && row.cardIdentity && await sandboxProjection(row,compiled);
    const footer = row.cardIdentity && compiled.cardUi.iframe && compiled.authorScripts?.enabled && compiled.sessionTemplate;
    const surfaces = !footer && compiled.sessionTemplate ? compiled.card.data.extensions.custom_ui : compiled.surfaces;
    const sameCard = row.cardIdentity?.cardRevision &&
      ['workspaceId', 'runtimeId', 'workId'].every(key => row.cardIdentity[key] === row.scope[key]);
    // First registration of the card's domains advances its grant version,
    // including on cold open. Bind the source read to the registered grant.
    const topCandidate = readTop && row.cardIdentity && row.identityFor && cardCapabilities?.defaultSandbox === true;
    const viewGrant = mainCandidate || topCandidate ? footerGrant(row.cardIdentity) : undefined;
    const showView = viewGrant !== undefined && current && isCurrent() && sameCard &&
      cardCapabilities?.defaultSandbox && cardCapabilities.sessionId === row.scope.sessionId &&
      cardCapabilities.branchId === row.scope.branchId && cardCapabilities.states.card_iframe === 'allowed' &&
      cardCapabilities.states.panel_dynamic_code === 'allowed' &&
      isDeepStrictEqual(row.cardIdentity, await row.identityFor({ workId: row.scope.workId })) &&
      await row.useOpenedSource() && panelActive(row) && isCurrent() && viewGrant === footerGrant(row.cardIdentity);
    // Capability projection can yield. Never attach an older page's choices
    // to a new view, or treat the page itself as a trusted composer action.
    const passive = current && isCurrent() && (panel ?? (showView && readTop?.(publicState)));
    const mayOffer = panelActive(row) && !busy && (settling || !running.has(row.scope.sessionId)) &&
      !row.editor && !row.confirmation && sameCard;
    const passiveDraftOffers = passive && mayOffer && offers;
    const footerVersion = footer ? footerGrant(row.cardIdentity) : undefined;
    const publishedFooter = footer && publishFooterDocument(row, compiled, footerVersion);
    // Identify the reader, never the player. Both confirmation steps still
    // need a fresh persona revision and the current bound row.
    const boundRowUsesPrefs = personaFor === undefined && defaultPlayerName === '玩家' &&
      footerVersion !== undefined && publishedFooter.characterBinding?.fields.length && !publishedFooter.boundDocument &&
      sameCard && isCurrent() && panelActive(row) && cardCapabilities?.defaultSandbox === true &&
      cardCapabilities.sessionId === row.scope.sessionId && cardCapabilities.branchId === row.scope.branchId &&
      cardCapabilities.states.card_iframe === 'allowed' && cardCapabilities.states.panel_dynamic_code === 'allowed';
    return { ...row.scope, ...(cardCapabilities && {cardCapabilities}), revision: String(snapshot.revision), memoryScope: row.scope, readiness: 'ready',
      ...(row.replies?.requestId && { interruptedRequestId: row.replies.requestId }),
      ...(row.recoveryError && { interruptedReplyError: 'ST_RECOVERY_UNAVAILABLE' }),
      messages: snapshot.messages.map(({ id, role, content, revisions, swipes, swipe_id, variableUpdate, rollPoolReceipts }, index) => ({ messageId: id, role, text: display[index].plainText ?? content,
        ...(rollPoolReceipts && { rollPoolReceipts }),
        ...(variableUpdate && { variableUpdate: { ...variableUpdate, saveState: 'saved' } }),
        ...(revisions?.length ? { revisions } : {}), ...(swipes ? { swipeId: swipe_id ?? 0, swipeCount: swipes.length } : {}) })), actions,
      messageMutation: { editor: row.editor, confirmation: row.confirmation, running: busy,
        targets: snapshot.messages.map(message => ({ messageId: message.id, kinds: [
          ...(['user', 'assistant'].includes(message.role) ? ['edit'] : []),
          ...(message.swipes?.length > 1 ? ['swipe'] : []),
          ...(canContinue && message === latest ? ['continue'] : []),
          ...(canRegenerate && message === latest ? ['regenerate'] : [])] })) },
      archiveKind: 'st-shell',
      ...(row.archiveSync && { archiveSync: { ...row.archiveSync } }),
      // Ordinary shelf files have no import record. Use the same published
      // rules that produced the form; the adapter reuses this field on import.
      ...(display[0]?.authorPanel?.workshopOpening && { displayRules: compiled.rules }),
      generation: { state: busy ? 'running' : 'idle', runId: busy ? running.get(row.scope.sessionId)?.requestId ?? null : null }, surface: null,
      stShellState: { scope: row.scope, ...(row.cardIdentity ? { cardIdentity: row.cardIdentity } : {}), compiled: { card: { data: { name: compiled.card.data.name } }, surfaces,
        ...(publishedFooter && { sessionTemplate: publishedFooter }),
        ...(boundRowUsesPrefs && { boundRowPersonaSource: 'ui-prefs/v1' }),
        ...(showView && mainView && { sessionTemplate: mainView }),
        book: { name: compiled.book.name ?? compiled.card.data.name },
        ...(compiled.authorScripts?.enabled ? { authorPanelLibraries: withOriginalUiLibraries({ html: '',
          script: [stOpeningSource(compiled, snapshot.messages[0]?.swipe_id)?.text, ...compiled.rules.map(rule => rule.replaceString)].filter(Boolean).join('\n') }).html } : {}),
        stageApps: compiled.stageApps ?? [],
        worldbookApplication: 'published-only',
        definitionApplication: 'published-only', definition: row.session.readDefinitionApplication(),
        cardUi: compiled.cardUi, ...(compiled.authorScripts ? { authorScripts: compiled.authorScripts } : {}), pendingRuntime: compiled.pendingRuntime, slashCommands: compiled.slashCommands, ejsTemplates: row.ejsTemplates,
        ...(compiled.legacy ? { legacy: compiled.legacy, authorTemplates: compiled.authorTemplates } : {}) },
        ...(passive && { declarativePanels: [passive] }),
        ...(passiveDraftOffers && { passiveDraftOffers }),
        ...(bridgeProjection ? { cardBridge: bridgeProjection } : {}),
        command: true,
        received: received && latest?.role === 'assistant' && latest.id === received.messageId ? received : null,
        authorState: compiled.authorState,
        ...(display[0]?.authorPanel?.workshopOpening && canReviewStOpening(snapshot, compiled) && row.cardIdentity &&
          openingGrantVersion?.(row.cardIdentity) !== undefined && { openingReview: true }),
        stateEdit: true, ...(variableRepair && { variableRepair }),
        snapshot: { revision: snapshot.revision, state: publicState,
          variableDomains: safeJson({ chat: domains.chat ?? {}, character: domains.character ?? {}, script: domains.script ?? {},
            messages: snapshot.messages.map(message => message.variables?.[message.swipe_id ?? 0] ?? message.data ?? {}) }),
          messages: snapshot.messages.map(({ id, role, content, swipe_id, variableUpdate, is_hidden }, index) => {
            const records = display[index].panelRecords;
            return { id, role, content, swipe_id: swipe_id ?? 0, ...(is_hidden === true && { is_hidden }),
              ...(variableUpdate ? { variableUpdate } : {}), ...(records ? { records } : {}) };
          }) },
        display: display.map(({ panelRecords, templateDecoration, ...view }, index) => sessionUpdateFeedback(compiled.sessionUpdates,
          snapshot.messages[index], view, canRegenerate && snapshot.messages[index] === latest, templateDecoration)) } };
  };
  const bridge = createStCardBridge02({ project, handlers: cardBridgeHandlers,
    worldbook: (method, input, checkBinding, gate) => service.stage(method, input, checkBinding, gate),
    rowFor: async input => {
      check(); if (closed.has(input.sessionId) || saving.has(input.sessionId)) throw hostError('ST_API_CLOSED', '卡片会话已关闭或正在保存');
      return rowFor(input);
    } });
  // The bridge hands its browser snapshots back through this seam; the async
  // display pass must be resolved before a snapshot crosses it.
  const cardBridge = Object.freeze({ ...bridge, async invoke(method, input) {
    const result = await bridge.invoke(method, input);
    if (result?.snapshot && typeof result.snapshot.then === 'function') result.snapshot = await result.snapshot;
    return result;
  } });
  function trackScript(row, requestId, promise) {
    const task = row.scriptTask = { requestId, promise, pending: true };
    const settled = () => { task.pending = false; };
    promise.then(settled, settled);
  }
  const localOpening = createLocalOpening({ grantVersion: openingGrantVersion, approve: panelPorts?.approve });
  const panelActive = row => !retiring && !saving.has(row.scope.sessionId) && !closed.has(row.scope.sessionId) &&
    sessions.get(row.scope.sessionId) === row;
  const panelBooks = createPanelBookPatches({ grantVersion: panelBookGrantVersion, approve: panelPorts?.approve, isActive: panelActive });
  // The same local script and iframe grants, not permission to write the book.
  const footerGrant = card => sandboxProjection?.enabled?.(card) ? panelBookGrantVersion?.(card) : undefined;
  const footerPatches = createFooterStatePatches({ isActive: panelActive, approve: panelPorts?.approve, grantVersion: footerGrant });
  const panelGeneration = panelPorts && createPanelGeneration({ ...panelPorts,
    async plan({ scope, expectedRevision, prompt, context, controller }) {
      const row = sessions.get(scope.sessionId);
      if (!row || !isDeepStrictEqual(row.scope, scope))
        throw hostError('ST_PANEL_GENERATE_STALE', '面板所在的存档已变化');
      const plan = await row.session.planPanelGeneration({ expectedRevision, content: prompt,
        shouldScan: context.shouldScan, signal: controller.signal });
      return { ...plan, temperature: validTemperature(plan.generation.temperature) };
    },
    async inspect({ bindingId, scope, cardRevision, expectedRevision, messageId, panelIndex, sourceEntryId, application }, openingController) {
      const id = scope.sessionId, row = sessions.get(id);
      const stale = () => hostError('ST_PANEL_GENERATE_STALE', '面板、原卡或保存头已变化');
      if (!row || !isDeepStrictEqual(row.scope, scope) || row.cardIdentity?.cardRevision !== cardRevision) throw stale();
      if (!openingController) { localOpening.retire(row); panelBooks.retire(row); footerPatches.retire(row); }
      const available = () => {
        const occupied = openingController ? running.get(id)?.controller !== openingController : running.has(id);
        if (occupied || saving.has(id) || row.scriptTask?.pending || row.editor || row.confirmation)
          throw hostError('TURN_BUSY', '请等待发送、编辑或结算完成');
        if (retiring || sessions.get(id) !== row || closed.has(id)) throw stale();
      };
      available();
      const generation = row.displayGeneration;
      let card;
      try { card = await row.rollPoolCard(); } catch { throw stale(); }
      const saved = await load(scope);
      available();
      if (row.displayGeneration !== generation || String(metadataOf(saved).revision) !== expectedRevision ||
          !isDeepStrictEqual(saved.scope, scope)) throw stale();
      const grant = openingGrantVersion(row.cardIdentity);
      if (grant === undefined) throw hostError('ST_PANEL_GENERATE_DENIED', '当前卡片面板已停用');
      const panel = row.panelSources?.get(messageId)?.[panelIndex];
      if (!Number.isSafeInteger(panelIndex) || panelIndex < 0 || !panel || (panel.sourceEntryId ?? null) !== sourceEntryId)
        throw hostError('ST_AUTHOR_PANEL_SCOPE', '请从当前助手楼的实际面板发起生成');
      const authorization = panelPorts.authorizationFor(row.cardIdentity);
      if (authorization === 'denied') throw hostError('ST_PANEL_GENERATE_DENIED', '本卡已关闭面板生成');
      if (application) {
        const access = stageFrames?.applicationAccess(application.frameId, bindingId,
          { messageId, panelIndex, sourceEntryId, appId: panel.stageAppId });
        if (!access || access.applicationSignal.aborted) throw stale();
        return { card, grant, generation, authorization, ...access, appId: panel.stageAppId };
      }
      return { card, grant, generation, authorization, localOpening: panel.localOpening };
    } });
  const retireSession = async input => {
    stageFrames?.retire(input.sessionId);
    panelGeneration?.retire(input.sessionId);
    const id = input.sessionId; saving.add(id);
    try {
      await attaching.get(id);
      await running.get(id)?.operation.catch(() => {});
      await Promise.allSettled([...(readings.get(id) ?? [])]);
      const row = sessions.get(id);
      if (row) { await row.session.close(); await cardBridge.releaseSession(row); sessions.delete(id); }
      closed.delete(id); return true;
    } finally { saving.delete(id); }
  };
  async function findFork(workId, origin) {
    for (const name of await fs.readdir(root)) {
      if (!name.endsWith('.json')) continue;
      const saved = JSON.parse((await readBoundFile(root, name)).toString('utf8'));
      if (saved.scope?.workId === workId && isDeepStrictEqual(metadataOf(saved)?.forkOrigin, origin)) return saved.scope;
    }
  }
  const available = ({ sessionId: id }) => {
    check();
    const row = sessions.get(id);
    if (attaching.has(id) || readings.get(id)?.size || running.has(id) || saving.has(id) || panelGeneration?.busy(id) ||
        row?.session.busy || row?.scriptTask?.pending || row?.editor || row?.confirmation)
      throw hostError('TURN_BUSY', '等待当前回合或编辑完成后再同步');
  };
  const saveDefinition = definitions && createStSaveDefinition({ workspaceId, definitions, load, snapshotOf, available,
    async write(scope, saved, snapshot, binding, verify) {
      available(scope);
      await retireSession(scope);
      await storageFactory({ file: file(scope.sessionId) }).change(async current => {
        validate(current, scope);
        if (!isDeepStrictEqual(current, saved)) throw hostError('REVISION_STALE', '存档已变化，请重新预览');
        await verify(); available(scope);
        if (sessions.has(scope.sessionId)) throw hostError('TURN_BUSY', '会话已重新打开');
        const value = saveOf(scope, snapshot, current.nativeSave.records[0].character_name, current, undefined, binding);
        validate(value, scope);
        return { value, result: true };
      });
    } });
  const service = Object.freeze({ cardBridge, retireSession, panelGeneration, saveDefinition,
    async declaredVersion(input) { return declaredMvuVersion((await originalFor(dataRoot, originals, input)).card); },
    async refreshSandbox() {
      const ids = new Set([...sessions.keys(), ...attaching.keys()]);
      await Promise.all([...ids].map(sessionId => retireSession({sessionId})));
    },
    async scriptOperation(method,input) {
      const id = input.sessionId;
      const saved = await load(input);
      if (saved.scope.branchId!==input.branchId) throw hostError('PLAY_SCOPE_INVALID','脚本不属于当前分支');
      let row = sessions.get(id);
      if (method==='readStScriptResult') {
        const task = row?.scriptTask;
        if (!task || task.requestId!==input.requestId) return {status:'skipped',code:'ST_SCRIPT_NO_TASK'};
        const result = await task.promise;
        if (row.scriptTask!==task || sessions.get(id)!==row || !await row.useOpenedSource())
          throw hostError('ST_SCRIPT_STALE','脚本目标已变化');
        return result;
      }
      if (row && !await row.useOpenedSource()) {
        if (running.has(id)) throw hostError('ST_SCRIPT_STALE','等待当前操作完成后再确认');
        await retireSession(input); row=undefined;
      }
      row ??= await attach(input,saved);
      if (!row.scripts) throw hostError('ST_SCRIPT_UNSUPPORTED','当前卡不支持本地事件');
      if (method==='readStScriptGrants') return row.scripts.read();
      const result = await row.scripts.decide(input);
      if (input.allow && input.capability==='script.update' && !row.updater?.matches(input.card))
        await retireSession(input);
      return result;
    },
    async rollPoolCard(input) {
      const saved = await load(input);
      if (saved.scope.branchId !== input.branchId) throw hostError('PLAY_SCOPE_INVALID', '骰池授权与存档分支不一致');
      const row = sessions.get(input.sessionId);
      if (row && !await row.useOpenedSource()) {
        if (running.has(input.sessionId)) throw hostError('ST_ROLL_POOL_STALE', '请等待换版完成');
        await retireSession(input);
      }
      return (await attach(input, saved)).rollPoolCard();
    },
    writingPresetContext({ sessionId }, { allowBusy = false } = {}) {
      check();
      const row = sessions.get(sessionId);
      if (!writingPresets || !row || saving.has(sessionId))
        throw hostError('WRITING_PRESET_UNSUPPORTED', '请先打开可游玩的 ST 存档，预览不支持写作预设');
      if (!allowBusy && running.has(sessionId)) throw hostError('TURN_BUSY', '请等当前输出完成后切换写作预设');
      return { scope: row.scope, work: row.writingWork };
    },
    async restoreSaved(work, { restoreCard, inspectCard } = {}) {
      check();
      for (const saved of work.sessions)
        validate(saved, { workId: work.id, sessionId: saved.scope?.sessionId });
      if (inspectCard) await inspectCard();
      for (const saved of work.sessions) {
        if (sessions.has(saved.scope.sessionId) || attaching.has(saved.scope.sessionId) || saving.has(saved.scope.sessionId))
          throw hostError('BACKUP_CONFLICT', '当前已有同一 ST 会话正在使用，恢复不覆写');
        try { await fs.lstat(file(saved.scope.sessionId)); }
        catch (error) { if (error.code === 'ENOENT') continue; throw error; }
        throw hostError('BACKUP_CONFLICT', '当前作品已有同一 ST 会话，恢复不覆写');
      }
      if (inspectCard) return;
      const restoredCard = await restoreCard();
      for (const saved of work.sessions) await storageFactory({ file: file(saved.scope.sessionId) }).change(current => {
        if (current) throw hostError('BACKUP_CONFLICT', '当前作品已有同一 ST 会话，恢复不覆写');
        return { value: saved, result: true };
      });
      return { ...restoredCard, sessions: work.sessions.map(saved => ({ ...saved.scope, scope: saved.scope, canResume: true })) };
    },
    async stSessionFor(input) { return (await rowFor(input)).session; },
    async stage(method, input, checkBinding, gate) {
      check();
      const { scope, cardRevision, expectedRevision } = input;
      const id = scope.sessionId, row = sessions.get(id);
      const stale = () => hostError('ST_STAGE_APP_STALE', '舞台来源或存档已变化');
      const footerRequest = method === 'readFooterDocument';
      const bookRequest = method === 'readWorldbook' || method === 'writeWorldbook' || footerRequest;
      if (!row || !row.cardIdentity || row.cardIdentity.cardRevision !== cardRevision || !isDeepStrictEqual(row.scope, scope)) throw stale();
      if (String(row.session.revision) !== expectedRevision) {
        if (bookRequest) throw hostError('PLAY_ACTION_STALE', '存档版本已变化，请重新读取');
        throw stale();
      }
      const { compiled } = row.session, generation = row.displayGeneration;
      const grant = openingGrantVersion(row.cardIdentity);
      if (grant === undefined || !compiled.cardUi.iframe || !compiled.authorScripts?.enabled)
        throw hostError('CUSTOM_UI_CAPABILITY_DENIED', '请先允许本卡隔离面板');
      const current = () => !retiring && !saving.has(id) && !closed.has(id) && sessions.get(id) === row &&
        row.session.compiled === compiled && row.displayGeneration === generation && String(row.session.revision) === expectedRevision &&
        openingGrantVersion(row.cardIdentity) === grant;
      const valid = async () => {
        try { return await row.useOpenedSource() && current(); }
        catch { return false; }
      };
      const requireIdle = () => {
        if (running.has(id) || saving.has(id) || panelGeneration?.busy(id) || row.session.busy || row.scriptTask?.pending || row.editor || row.confirmation)
          throw hostError('TURN_BUSY', '请等待发送、编辑或结算完成');
      };
      if (footerRequest) {
        requireIdle();
        if (footerGrant(row.cardIdentity) === undefined)
          throw hostError('CUSTOM_UI_CAPABILITY_DENIED', '当前底栏未获准装配');
        if (!row.identityFor || !isDeepStrictEqual(row.cardIdentity, await row.identityFor({ workId: scope.workId }))) throw stale();
      }
      if (!await valid()) throw stale();
      checkBinding();
      if (bookRequest) {
        if (method === 'readWorldbook') return row.session.readWorldbook(input.name);
        // The ordinary card bridge also reaches stage(), but has no bound stage lease.
        if (input.command === 'patchWorldbookEnabled' && (scope.runtimeId !== 'sillytavern' ||
            typeof input.bindingId !== 'string' || !input.bindingId.trim()))
          throw hostError('ST_WORLDBOOK_SCOPE', '仅允许当前存档绑定的 ST 舞台切换世界书条目');
        requireIdle();
        if (footerRequest) {
          if (!current()) throw stale();
          return readFooterDocument(row, input, footerGrant(row.cardIdentity));
        }
        const command = { name: input.name, command: input.command };
        for (const key of ['entries', 'uids']) if (Object.hasOwn(input, key)) command[key] = input[key];
        const operation = row.session.writeWorldbook(command, row.session.revision, async () => {
          if (!await valid()) throw stale();
          checkBinding();
        });
        running.set(id, { workId: scope.workId, operation });
        try { return await operation; } finally { running.delete(id); }
      }
      return issueCardStage({ method, input, row, compiled, gate, stageFrames, dataRoot, current, valid, checkBinding,
        images: source => panelPorts?.authorizationFor(row.cardIdentity) !== 'denied' &&
          panelPorts?.applicationImages?.()?.mode(row.scope, applicationImageSource(row.cardIdentity.cardRevision, source)),
        swipes: () => row.session.readSnapshot().messages.map(row => row.swipe_id ?? 0) });
    },
    async panelResourceOwner({ card, scope, messageId, panelIndex, sourceEntryId, templateId, url, kind }, compatible, publicResources = false) {
      check();
      const id = scope.sessionId, row = sessions.get(id);
      if (!row || !isDeepStrictEqual(row.scope, scope) || !isDeepStrictEqual(row.cardIdentity, card) ||
          !await row.useOpenedSource() || sessions.get(id) !== row || saving.has(id) || closed.has(id)) return;
      if (templateId !== undefined) {
        const { compiled } = row.session, footer = compiled.sessionTemplate;
        if (!compatible || kind !== 'binary' || !compiled.cardUi.iframe || !compiled.authorScripts?.enabled ||
            footer?.placement !== 'bottom' || footer.id !== templateId) return;
        const dynamic = publicResources && publishStTemplate(compiled).characterBinding;
        if (!dynamic && !declaresStFooterMedia(footer, url)) throw hostError('ST_PANEL_RESOURCE_UNDECLARED', '原卡底栏未声明此素材');
        return footer;
      }
      return panelResourceGeneration(row, { messageId, panelIndex, sourceEntryId, url, kind }, compatible);
    },
    async comparePrecheck(input) {
      const { scope, expectedRevision, cardRevision } = input, id = scope.sessionId;
      const row = sessions.get(id);
      if (!row || !isDeepStrictEqual(row.scope, scope)) throw hostError('PLAY_SCOPE_INVALID', '请打开当前 ST 存档');
      const snapshot = async () => {
        if (row.cardIdentity?.cardRevision !== cardRevision || !await row.useOpenedSource())
          throw hostError('REVISION_STALE', '卡片已变化，请重新打开');
        const saved = await load(scope);
        check();
        if (running.has(id) || saving.has(id) || row.editor || row.confirmation) throw hostError('TURN_BUSY', '请等待当前操作完成');
        const current = row.session.readSnapshot();
        if (sessions.get(id) !== row || String(current.revision) !== expectedRevision || metadataOf(saved).revision !== current.revision)
          throw hostError('REVISION_STALE', '存档已变化，请重新读取');
        return current;
      };
      const result = await row.precheck(input, await snapshot());
      await snapshot();
      return result;
    },
    readPlayWorldbook(input) {
      check();
      const row = sessions.get(input.scope.sessionId);
      if (!row || saving.has(input.scope.sessionId) || closed.has(input.scope.sessionId) ||
          !isDeepStrictEqual(row.scope, input.scope) || row.cardIdentity?.cardRevision !== input.cardRevision)
        throw hostError('PLAY_SCOPE_INVALID', '当前存档或作品版本已变化，请重新打开');
      const indexes = input.recent && row.session.readBookReferences(row.versionForBook());
      return queryPlayWorldbook(row.session.readSessionBook().entries ?? [], input, indexes && ((_, index) => indexes.has(index)));
    },
    async retireWork(workId) {
      const ids = new Set([...sessions].filter(([, row]) => row.scope.workId === workId).map(([id]) => id));
      for (const [id, work] of attachingWorks) if (work === workId) ids.add(id);
      for (const [id, row] of running) if (row.workId === workId) ids.add(id);
      await Promise.all([...ids].map(sessionId => retireSession({ workId, sessionId })));
    },
    async listSessions(input) {
      const rows = [];
      for (const name of await fs.readdir(root)) {
        if (!name.endsWith('.json')) continue;
        const sessionId = name.slice(0, -5), saved = JSON.parse((await readBoundFile(root, name)).toString('utf8'));
        if (saved.scope?.workId !== input.workId) continue;
        validate(saved, { ...input, sessionId });
        const records = saved.nativeSave.records.slice(1);
        rows.push({ runtimeId: 'sillytavern', workId: input.workId, sessionId, title: metadataOf(saved)?.title || 'ST 卡会话', revision: String(metadataOf(saved).revision), canResume: true,
          turnCount: records.filter(row => row.is_user === true).length, messageCount: records.length,
          lastSavedAt: (await fs.stat(file(sessionId))).mtime.toISOString() });
      }
      return rows;
    },
    status: () => ({ runtimeId: 'sillytavern', state: 'ready', unifiedPlay: true, canCreate: true, stShellSession: true, requestOutcomeQuery: true,
      playMethods: ['playStatus', 'playOpen', 'playRead', 'playSubmit', 'playCancel', 'playAction', 'playClose', 'playFork', 'playExport'],
      chatFork: true, archiveExport: true, previewOnly: false }),
    async openArchive(input) {
      check();
      const saved = await load(input), row = await rowFor(input, saved);
      if (row.archiveSync?.state !== 'current') {
        const snap = row.session.readSnapshot();
        if (metadataOf(saved).revision !== snap.revision) throw hostError('ST_SAVE_STALE', '档案来源已改变，请重新打开');
        syncStArchive(row, snap, saved.nativeSave.records);
      }
      if (row.archiveSync.state !== 'current') throw hostError('ST_ARCHIVE_LAGGING', row.archiveSync.message);
      return { scope: row.scope, archive: ensureStArchive(row).archive,
        storyState: () => {
          if (row.archiveSync.state !== 'current') throw hostError('ST_ARCHIVE_LAGGING', row.archiveSync.message);
          return ensureStArchive(row).cursor;
        }, archiveSync: { ...row.archiveSync } };
    },
    async open(input) { check(); const sessionId = input.sessionId ?? randomUUID();
      const row = await attach({ ...input, sessionId }, input.sessionId ? await load(input) : undefined);
      await cardBridge.prepare(row); return await project(row); },
    progress({ workId, sessionId, branchId, requestId, version }) {
      check();
      const turn = running.get(sessionId);
      if (!turn?.stage || turn.controller.signal.aborted || turn.workId !== workId ||
          turn.branchId !== branchId || turn.requestId !== requestId) return null;
      const result = { stage: turn.stage, version: turn.version, elapsedMs: Date.now() - turn.startedAt };
      if (version !== turn.version) {
        if (turn.previewVersion !== turn.version) {
          turn.preview = turn.hidePreview ? '' : turn.narrative.slice(0, 16384);
          turn.previewVersion = turn.version;
        }
        result.text = turn.preview;
      }
      return result;
    },
    async read(input) {
      check();
      const id = input.sessionId;
      // A save/close in progress owns the file; only the cold read that runs
      // after that close has returned is admitted.
      if (saving.has(id)) throw hostError('ST_SESSION_RETIRED', '会话正在保存关闭，请稍后读取');
      const admitted = (async () => {
        // An admitted turn must finish landing (rename) and its display pass
        // before this read opens the file. A failed send leaves the last
        // committed snapshot readable; its error is absorbed only to release
        // this wait and is never republished as a read result.
        const pending = running.get(id)?.operation;
        if (pending && !input.requestId) await pending.catch(() => {});
        const readView = async row => {
          const { requestId } = input;
          checkBranch(input, row.scope);
          const view = await project(row);
          if (!requestId) return view;
          const requestOutcome = row.submissions.has(requestId) ? { requestId, state: 'terminal', outcome: 'completed' }
            : view.generation.runId === requestId ? { requestId, state: 'accepted', runId: requestId }
            : { requestId, state: 'unknown' };
          const active = running.get(id);
          if (requestOutcome.state === 'unknown' && input.branchId === row.scope.branchId) {
            const interrupted = row.replies?.query(requestId);
            if (interrupted) return { ...view, ...interrupted };
          }
          if (requestOutcome.state === 'accepted' && active?.requestId === requestId && active.sequence &&
              !active.hidePreview && !active.controller.signal.aborted) {
            view.stShellState.temporaryNarrative = { runId: requestId, sequence: active.sequence,
              text: active.narrative };
          }
          return { ...view, requestOutcome };
        };
        if (closed.has(id)) { const saved = await load(input); const row = await attach(input, saved); const value = await readView(row);
          await row.session.close(); await cardBridge.releaseSession(row); sessions.delete(id); closed.add(id); return value; }
        return await readView(await rowFor(input));
      })();
      const set = readings.get(id) ?? new Set();
      readings.set(id, set); set.add(admitted);
      try { return await admitted; }
      finally { set.delete(admitted); if (!set.size) readings.delete(id); }
    },
    async send(input) {
      check(); if (closed.has(input.sessionId) || saving.has(input.sessionId)) throw hostError('ST_SESSION_RETIRED', '请先继续原 ST 会话');
      const id = input.sessionId, requestId = input.requestId ?? randomUUID();
      if (running.has(id) || panelGeneration?.busy(id)) throw hostError('ST_SESSION_BUSY', '已有一轮 ST 生成在途');
      const controller = new AbortController();
      const turn = { workId: input.workId, requestId, controller, input, startedAt: Date.now(),
        get narrative() { return this.stream?.text ?? ''; },
        stage: 'preparing', version: 0, saveState: 'not-committed' };
      // The tracked operation spans generation and its display projection: a
      // close waits for both, so it never retires the session under an
      // in-flight send and never reads the file while its rename is landing.
      const operation = (async () => {
        const row = await rowFor(input);
        turn.branchId = row.scope.branchId;
        checkBranch(input, row.scope);
        assertUnused(row, requestId);
        if (row.editor || row.confirmation) throw hostError('ST_SESSION_BUSY', '请先完成或取消当前消息操作');
        row.selection = input.modelSelection;
        row.temperature = validTemperature(input.temperature);
        row.abortController = controller;
        try {
          if (input.attachments !== undefined && (!Array.isArray(input.attachments) || input.attachments.length > 0)) {
            const message = await (model.prepareUserMessage
              ? model.prepareUserMessage(input)
              : vision.buildUserMessage({ text: input.text, attachments: input.attachments, modelInfo: model.modelInfo }));
            if (Array.isArray(message.content)) row.userContent = message.content;
          }
          controller.signal.throwIfAborted();
          await row.session.send(input.text, { requestId });
          if (row.updater) trackScript(row, requestId, row.session.waitForScriptUpdate());
        } catch (error) {
          if (error.code === 'MEMORY_CONTEXT_STALE' && turn.journal) turn.interrupted = true;
          // A tool-only reply can fail before variable validation emits a diagnostic.
          const missingStory = turn.ordinaryReplyReturned && error.code === 'ST_MODEL_RESPONSE';
          const toolRejected = turn.returnedVariableTool && rejectedVariableOperations.has(error.code);
          const rejectedUpdate = turn.updateFailure && turn.updateFailure === error.code &&
            (toolRejected || typeof turn.inlineText === 'string');
          if ((missingStory || rejectedUpdate) &&
              turn.saveState === 'not-committed' && !error.committed && !error.unknown && !controller.signal.aborted) {
            // Only a rejected inline update has a recoverable narrative. Never keep echoed arguments.
            turn.stream.replace(missingStory || toolRejected ? '' : turn.inlineText);
            turn.interrupted = true;
          }
          throw error;
        } finally {
          row.selection = undefined; row.userContent = undefined; row.temperature = undefined; row.abortController = undefined;
          if (turn.journal) {
            const status = turn.saveState !== 'not-committed' ? turn.saveState : controller.signal.aborted ? 'cancelled'
              : turn.interrupted ? 'failed' : 'rejected';
            try { await turn.journal.finish(status); }
            catch (error) {
              row.recoveryError = error;
              onDiagnostic?.({ kind: 'interruptedReply', status: 'failed', code: 'ST_RECOVERY_UNAVAILABLE' });
            }
          }
        }
        return await project(row, { settling: true, received: turn.received });
      })();
      turn.operation = operation;
      running.set(id, turn);
      try { return await operation; }
      catch (error) {
        if (error.code === 'REQUEST_ALREADY_COMMITTED') error.saveState = 'saved';
        else error.saveState = error.committed ? 'saved' : error.unknown ? 'unknown' : turn.saveState;
        // A rename can succeed before its receipt is lost. Never serve the pre-commit cache as evidence.
        if (turn.saveState === 'unknown') await retireSession(input);
        throw error;
      } finally { running.delete(id); }
    },
    async cancel(input) {
      check();
      const id = input.sessionId;
      if (input.branchId !== undefined) checkBranch(input, (sessions.get(id) ?? await load(input)).scope);
      const active = running.get(id);
      if (active) {
        if (input.workId !== active.workId || (input.runId && active.requestId && input.runId !== active.requestId))
          throw hostError('PLAY_REQUEST_INVALID', '取消不属于当前请求');
        active.controller?.abort(Object.assign(new Error('ST 生成已取消'), { name: 'AbortError', code: 'ST_GENERATION_CANCELLED' }));
        await active.operation.catch(() => {});
      }
      const row = await rowFor(input);
      if (input.runId && row.scriptTask?.requestId===input.runId) row.session.cancelScriptUpdate();
      return await project(row);
    },
    async action(input) {
      check();
      if (![...inventoryActions,...generatedOpeningActions,...localOpeningActions,...panelBookActions,...footerStateActions,'st.variables.repair','st.variables.undo','st-preview-opening','st-adopt-opening','st.command','st-card-variable-write','st-state-edit','st-author-state-diff','message:edit','message:save-edit','message:cancel-edit',
        'message:regenerate','message:swipe','message:continue','message:confirm','message:cancel'].includes(input.actionId)) throw hostError('ST_ACTION_UNSUPPORTED', '该ST动作尚未接入');
      if (!input.requestId || typeof input.requestId !== 'string') throw hostError('ST_ACTION_REQUEST', '状态编辑需要当前请求身份');
      if (closed.has(input.sessionId) || saving.has(input.sessionId)) throw hostError('ST_SESSION_RETIRED', '请先继续原ST会话');
      const id = input.sessionId;
      if (running.has(id) || panelGeneration?.busy(id)) throw hostError('ST_SESSION_BUSY', '已有ST操作在途');
      const controller = new AbortController();
      // Same contract as send: the tracked operation includes the display
      // projection, so closeSession cannot read a snapshot mid-commit.
      const action = { workId: input.workId, requestId: input.requestId, controller,
        modelAction: ['message:continue', 'message:confirm', 'st.command'].includes(input.actionId) };
      action.operation = (async () => {
        const row = await rowFor(input);
        const snapshot = row.session.readSnapshot(), payload = input.payload ?? {};
        checkBranch(input, row.scope);
        if (['message:continue', 'message:confirm'].includes(input.actionId)) assertUnused(row, input.requestId);
        if (input.actionId === 'st.variables.repair' || input.actionId === 'st.variables.undo') {
          if (input.runtimeId !== row.scope.runtimeId || input.branchId !== row.scope.branchId)
            throw hostError('PLAY_SCOPE_INVALID', '变量目标与当前会话分支不一致');
          if (row.editor || row.confirmation) throw hostError('ST_SESSION_BUSY', '请先完成或取消当前消息操作');
          const undo = input.actionId === 'st.variables.undo';
          repairTarget(snapshot, payload, undo);
          if (!undo && (input.requestId !== payload.operationId || row.repairTarget?.operationId !== payload.operationId ||
              row.repairTarget.expectedRevision !== payload.expectedRevision))
            throw hostError('ST_VARIABLE_REPAIR_INPUT', '请使用本档当前修订的修复编号');
          const active = running.get(id);
          active.variableAction = undo ? 'variable.undo' : 'variable.repair';
          active.revision = payload.expectedRevision;
          active.paths = !undo && Array.isArray(payload.patch?.edits) ? payload.patch.edits.map(edit => edit?.path) : [];
          row.abortController = controller;
          let variableReceipt;
          try {
            variableReceipt = await (undo ? row.session.undoVariableRepair(payload) : row.session.repairVariables(payload));
          } finally { row.abortController = undefined; }
          return { ...await project(row, { settling: true }), variableReceipt };
        }
        if (inventoryActions.includes(input.actionId)) {
          const { session, cardIdentity } = row, { compiled } = session;
          const last = snapshot.messages.at(-1);
          if (!cardIdentity || !compiled.cardUi.iframe || !compiled.authorScripts?.enabled ||
              !isDeepStrictEqual(cardIdentity, await row.identityFor({ workId: row.scope.workId })) ||
              openingGrantVersion?.(cardIdentity) === undefined)
            throw hostError('CUSTOM_UI_CAPABILITY_DENIED', '原面板或授权已变化');
          const receipt = inventoryAction({ owner: row, input, template: compiled.sessionTemplate, card: cardIdentity,
            grantVersion: openingGrantVersion(cardIdentity), branchId: row.scope.branchId, session: snapshot,
            latest: { messageId: last.id, role: last.role }, writable: root => Object.hasOwn(snapshot.state, root) });
          if (!receipt.stat_data) return { ...await project(row, { settling: true }), ...receipt };
          const { stat_data } = receipt;
          await session.writeCardVariables({ ...last.data, stat_data }, { type: 'message', message_id: snapshot.messages.length - 1 }, 'replace');
          return { ...await project(row, { settling: true }), inventoryApplied: input.requestId };
        }
        if (footerStateActions.includes(input.actionId)) {
          const receipt = await footerPatches.action(row, input, action);
          return { ...await project(row, { settling: true }), ...receipt };
        }
        if (panelBookActions.includes(input.actionId)) {
          const receipt = await panelBooks.action(row, input, action);
          return { ...await project(row, { settling: true }), ...receipt };
        }
        if (localOpeningActions.includes(input.actionId)) {
          const receipt = await localOpening.action(row, input, action);
          return { ...await project(row, { settling: true }), ...receipt };
        }
        if (generatedOpeningActions.includes(input.actionId)) {
          if (!panelGeneration) throw hostError('ST_OPENING_DENIED', '当前环境不可采用面板生成的开场');
          const receipt = await panelGeneration.openingAction(row, input, running.get(id));
          return { ...await project(row, { settling: true }), ...receipt };
        }
        if (input.actionId === 'st-preview-opening' || input.actionId === 'st-adopt-opening') {
          const receipt = await handleStOpening({ row, snapshot, input, cardIdentityFor: row.identityFor, openingGrantVersion });
          return { ...await project(row, { settling: true }), ...receipt };
        }
        if (input.actionId === 'st.command' && (!Number.isSafeInteger(payload.expectedRevision) ||
          Object.keys(payload).some(key => !['command','expectedRevision'].includes(key))))
          throw hostError('ST_COMMAND_INPUT', '命令载荷须包含 command 和当前 expectedRevision');
        let finishSetup;
        if (input.actionId === 'st-card-variable-write') {
          const domain = payload.domain, allowed = ['chat', 'character', 'message', 'script'];
          if (!allowed.includes(domain) || payload.expectedRevision !== snapshot.revision ||
            Object.keys(payload).some(key => !['domain','messageId','scriptId','value','mode','expectedRevision','openingSource','openingContinuation'].includes(key)) ||
            domain === 'message' && !Number.isSafeInteger(payload.messageId) ||
            domain === 'script' && (typeof payload.scriptId !== 'string' || !payload.scriptId) ||
            !['replace', 'merge'].includes(payload.mode))
            throw hostError('ST_COMMAND_INPUT', '变量写入载荷无效');
          // The owning boundary checks the wire payload once with the ST JSON
          // rules, so a dangerous scriptId (__proto__) cannot slip past as an
          // applied write whose key is then dropped by JSON persistence.
          assertStJson(payload.value);
          if (domain === 'script') assertStJson({ [payload.scriptId]: payload.value });
          finishSetup = await localOpening.prepareWrite(row, input, action);
        }
        if (input.actionId.startsWith('message:')) {
          if (input.revision !== undefined && input.revision !== String(snapshot.revision)) throw hostError('PLAY_ACTION_STALE', '消息版本已变化，请读取当前会话');
          const assertControl = (control, key) => {
            if (!control || control[key] !== payload[key] || control.revision !== snapshot.revision)
              throw hostError('PLAY_ACTION_STALE', '原消息操作已变化，请重新选择');
          };
          if (input.actionId === 'message:edit') {
            if (row.editor || row.confirmation) throw hostError('ST_SESSION_BUSY', '请先完成当前消息操作');
            const message = snapshot.messages.find(message => message.id === payload.messageId);
            if (!['user', 'assistant'].includes(message?.role)) throw hostError('TURN_NOT_FOUND', '只能编辑当前玩家或助手楼');
            row.editor = { editId: randomUUID(), messageId: message.id, text: message.content, revision: snapshot.revision };
            return await project(row, { settling: true });
          }
          if (input.actionId === 'message:cancel-edit') { assertControl(row.editor, 'editId'); row.editor = null; return await project(row, { settling: true }); }
          if (input.actionId === 'message:regenerate') {
            if (row.editor || row.confirmation) throw hostError('ST_SESSION_BUSY', '请先完成当前消息操作');
            const target = (await project(row, { settling: true })).messageMutation.targets.find(message => message.messageId === payload.messageId && message.kinds.includes('regenerate'));
            if (!target) throw hostError('PLAY_OPERATION_UNSUPPORTED', '只能重生成最后一条带检查点的助手回复');
            row.guidance = typeof payload.guidance === 'string' ? payload.guidance.trim().slice(0, 2400) : '';
            row.confirmation = { confirmationId: randomUUID(), messageId: target.messageId, revision: snapshot.revision,
              kind: 'regenerate', label: '重新生成最后回复？旧正文会保留，变量从该回合结算前重新计算。' };
            return await project(row, { settling: true });
          }
          if (input.actionId === 'message:cancel') { assertControl(row.confirmation, 'confirmationId'); row.confirmation = null; row.guidance = ''; return await project(row, { settling: true }); }
          if (input.actionId === 'message:save-edit') assertControl(row.editor, 'editId');
          if (input.actionId === 'message:confirm') { assertControl(row.confirmation, 'confirmationId'); row.selection = input.modelSelection; }
          if (['message:swipe', 'message:continue'].includes(input.actionId)) {
            if (row.editor || row.confirmation) throw hostError('ST_SESSION_BUSY', '请先完成当前消息操作');
            if (input.actionId === 'message:continue') row.selection = input.modelSelection;
          }
        } else if (row.editor || row.confirmation) throw hostError('ST_SESSION_BUSY', '请先完成或取消当前消息操作');
        if (input.actionId === 'st.command') row.selection = input.modelSelection;
        row.temperature = validTemperature(input.temperature ?? payload.temperature);
        row.abortController = controller;
        let receipt;
        try {
          receipt = await (input.actionId === 'st.command' ? commandFor(row.session, payload.command, payload.expectedRevision, input.requestId)
            : input.actionId === 'st-card-variable-write' ? row.session.writeCardVariables(payload.value,
              payload.domain === 'message' ? { type: 'message', message_id: payload.messageId }
                : payload.domain === 'script' ? { type: 'script', script_id: payload.scriptId } : { type: payload.domain }, payload.mode)
            : input.actionId === 'st-state-edit' ? row.session.editState(payload)
            : input.actionId === 'st-author-state-diff' ? row.session.submitAuthorStateDiff(payload)
            : input.actionId === 'message:save-edit' ? row.session.editMessage(row.editor.messageId, payload.text, { requestId: input.requestId, expectedRevision: snapshot.revision })
            : input.actionId === 'message:swipe' ? row.session.switchSwipe(payload.messageId,
              { swipeId: payload.swipeId, direction: payload.direction, requestId: input.requestId, expectedRevision: payload.expectedRevision ?? snapshot.revision })
            : input.actionId === 'message:continue' ? row.session.continueMessage(payload.messageId,
              { requestId: input.requestId, expectedRevision: payload.expectedRevision ?? snapshot.revision })
            : row.session.regenerate(row.confirmation.messageId, { requestId: input.requestId, guidance: row.guidance }));
          if (['message:swipe', 'message:confirm'].includes(input.actionId)) stageFrames?.retire(id);
          if (row.updater && ['message:confirm','st.command'].includes(input.actionId)) {
            const promise = row.session.waitForScriptUpdate();
            if (promise !== row.scriptTask?.promise) trackScript(row, input.requestId, promise);
          }
          if (input.actionId === 'message:save-edit') row.editor = null;
        } finally {
          // 已校验的确认只消费一次；取消、生成失败也必须结束这次重试。
          if (input.actionId === 'message:confirm') { row.confirmation = null; row.guidance = ''; }
          row.selection = undefined; row.temperature = undefined; row.abortController = undefined;
          if (action.finishAction) {
            const status = row.submissions.has(action.requestId) ? 'saved' : action.actionRevision !== undefined ? 'unknown'
              : controller.signal.aborted ? 'cancelled' : 'failed';
            try {
              await action.finishAction(status);
              // 命令可能先写入玩家楼再触发生成，不能用生成失败推断整条命令未写入。
              action.uncommitted = (input.actionId === 'message:continue' || input.actionId === 'message:confirm') &&
                (status === 'failed' || status === 'cancelled');
            } catch (error) {
              row.recoveryError = error;
              onDiagnostic?.({ kind: 'interruptedReply', status: 'failed', code: 'ST_RECOVERY_UNAVAILABLE' });
            }
          }
        }
        return {...await project(row, { settling: true, received: action.received }), ...(input.actionId === 'st-author-state-diff' ? {authorStateReceipt:receipt} : {}),
          ...(input.actionId === 'st.command' ? {commandReceipt:receipt} : {}),
          ...(input.actionId === 'st-card-variable-write' ? {variableReceipt: { status: 'applied', revision: row.session.readSnapshot().revision,
            domain: payload.domain, ...(finishSetup && { setupId: finishSetup() }) }} : {})};
      })();
      running.set(id, action);
      try { return await action.operation; }
      catch (error) {
        if (action.actionRevision !== undefined) {
          // A successful rename alone does not confirm a generated opening.
          // Only the session can acknowledge its full readback and publish it.
          const confirmed = sessions.get(id)?.session.revision === action.actionRevision;
          error.saveState = confirmed ? 'saved' : 'unknown';
          if (!confirmed) await retireSession(input);
        } else if (error.code === 'REQUEST_ALREADY_COMMITTED' && sessions.get(id)?.submissions.has(action.requestId))
          error.saveState = 'saved';
        else if (action.uncommitted && !error.unknown && !error.committed && error.status !== 'committed')
          error.saveState ??= 'not-committed';
        throw error;
      } finally { running.delete(id); }
    },
    readDiagnostics({ sessionId }) {
      check();
      return structuredClone(sessions.get(sessionId)?.diagnostics ?? []);
    },
    readHistory(method, input) { check(); return readStHistory(root, sessions, method, input); },
    async swipeHistory(method, input, checkBinding) {
      check();
      const { scope, cardRevision, expectedRevision, messageId, swipeId, requestId } = input;
      const id = scope.sessionId, row = sessions.get(id);
      const stale = () => hostError('PLAY_ACTION_STALE', '候选所属存档版本已变化');
      const available = () => {
        if (running.has(id) || saving.has(id) || panelGeneration?.busy(id) || row?.session.busy || row?.scriptTask?.pending || row?.editor || row?.confirmation)
          throw hostError('TURN_BUSY', '等待当前回合或编辑完成后再操作');
        if (!row || sessions.get(id) !== row || !isDeepStrictEqual(row.scope, scope) || !row.cardIdentity ||
            row.cardIdentity.cardRevision !== cardRevision || String(row.session.revision) !== expectedRevision) throw stale();
      };
      available();
      if (!await row.useOpenedSource()) throw stale();
      checkBinding(); available();
      if (method === 'listStSwipes') return row.session.listSwipes(messageId);
      if (requestId !== undefined && (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 128))
        throw hostError('HOST_02_INPUT', '分叉请求标识无效');
      const operation = row.session.forkSwipe(messageId, swipeId, row.session.revision, async branch => {
        const source = await load(scope);
        if (!isDeepStrictEqual(scope, source.scope) || !isDeepStrictEqual(snapshotOf(source), row.session.readSnapshot())) throw stale();
        const origin = { sourceSessionId: id, revision: expectedRevision, messageId, swipeId, requestId: requestId ?? randomUUID() };
        const sessionId = randomUUID(), child = { ...scope, sessionId, branchId: sessionId };
        const receipt = target => ({ ...target, sourceSessionId: id, messageId, swipeId, checkpointIncluded: true, generated: false });
        if (requestId) {
          const prior = await findFork(scope.workId, origin);
          checkBinding();
          if (prior) return receipt(prior);
        }
        const next = { ...branch, parentSessionId: id, forkOrigin: origin };
        const value = saveOf(child, next, row.session.compiled.card.data.name, source);
        await storageFactory({ file: file(sessionId) }).change(async current => {
          if (current) throw hostError('ST_SAVE_EXISTS', '新分支已存在，不能覆盖');
          if (!await row.useOpenedSource() || retiring || sessions.get(id) !== row || saving.has(id)) throw stale();
          checkBinding();
          return { value, result: true };
        });
        return receipt(child);
      });
      running.set(id, { workId: scope.workId, operation });
      try { return await operation; } finally { running.delete(id); }
    },
    async fork(input) {
      check();
      const source = await load(input), snapshot = snapshotOf(source);
      if (!isDeepStrictEqual(input.scope, source.scope) || input.revision !== String(snapshot.revision))
        throw hostError('PLAY_ACTION_STALE', '分叉的会话或版本已变化');
      if (running.has(input.sessionId) || panelGeneration?.busy(input.sessionId) || saving.has(input.sessionId)) throw hostError('ST_SESSION_BUSY', '原会话仍在操作');
      const active = sessions.get(input.sessionId);
      if (active?.editor || active?.confirmation) throw hostError('ST_SESSION_BUSY', '请先完成消息操作');
      const messageId = input.anchor?.messageId ?? snapshot.messages.at(-1)?.id;
      const index = snapshot.messages.findIndex(message => message.id === messageId);
      if (index < 0) throw hostError('TURN_NOT_FOUND', '当前会话没有该楼');
      const origin = { sourceSessionId: input.sessionId, requestId: input.requestId, revision: input.revision, messageId };
      const prior = await findFork(input.workId, origin);
      if (prior) return { runtimeId: 'sillytavern', workId: input.workId, sourceSessionId: input.sessionId,
        sessionId: prior.sessionId, branchId: prior.branchId, checkpointIncluded: true, generated: false };
      const sessionId = randomUUID(), scope = { ...source.scope, sessionId, branchId: sessionId };
      const version = bindingOf(source)?.version;
      const { card } = version ? await definitions.read(input.workId, version) : await originalFor(dataRoot, originals, input);
      const parsed = parseCleanRoomCard(card);
      const cut = active ? active.session.createBranchSnapshot(messageId, { expectedRevision: snapshot.revision })
        : stSnapshotAtMessage(snapshot, messageId, { importedSwipe: importedSwipeOf(source) });
      const next = { ...cut, forkOrigin: origin };
      // A regular fork of a swipe branch must not inherit its grandparent as the direct parent.
      if (Object.hasOwn(next, 'parentSessionId')) next.parentSessionId = input.sessionId;
      await storageFactory({ file: file(sessionId) }).change(current => {
        if (current) throw hostError('ST_SAVE_EXISTS', '新分支已存在，不能覆盖');
        return { value: saveOf(scope, next, parsed.original.data?.name ?? parsed.original.name ?? 'ST 卡', source), result: true };
      });
      return { runtimeId: 'sillytavern', workId: input.workId, sourceSessionId: input.sessionId,
        sessionId, branchId: sessionId, checkpointIncluded: true, generated: false };
    },
    async listSavedSessionsForBackup({ workId, strict = false } = {}) {
      check();
      const byWork = new Map();
      let names = [];
      try { names = await fs.readdir(root); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      for (const name of names) {
        if (!name.endsWith('.json')) continue;
        try {
          const saved = JSON.parse((await readBoundFile(root, name)).toString('utf8'));
          const wId = saved?.scope?.workId;
          if (!wId || workId && wId !== workId) continue;
          validate(saved, { workId: wId, sessionId: saved.scope.sessionId });
          if (strict && (name !== saved.scope.sessionId + '.json' || running.has(saved.scope.sessionId) || saving.has(saved.scope.sessionId)))
            throw hostError('ST_SESSION_BUSY', '作品存档正在写入或身份不一致，请核对后导出');
          if (!byWork.has(wId)) byWork.set(wId, []);
          byWork.get(wId).push(saved);
        } catch (error) { if (strict) throw error; /* legacy preview listings omit unreadable rows */ }
      }
      return byWork;
    },
    async exportSaved(input) {
      check(); const source = await load(input);
      if (!isDeepStrictEqual(input.scope, source.scope)) throw hostError('PLAY_SCOPE_INVALID', '导出不属于原会话');
      const byWork = await this.listSavedSessionsForBackup({ workId: input.workId, strict: true });
      const sessionsToExport = byWork.get(input.workId);
      if (!sessionsToExport?.some(save => isDeepStrictEqual(save.scope, source.scope)))
        throw hostError('PLAY_SESSION_INVALID', '所选存档已变化，请重新打开');
      const work = backupStWork ? await backupStWork(input.workId, sessionsToExport)
        : { id: input.workId, card: (await originalFor(dataRoot, originals, input)).card, sessions: sessionsToExport };
      const backup = exportPortableBackup({ works: [work] });
      return { format: 'unified-play-archive@1', archiveKind: 'st-shell', work: { runtimeId: 'sillytavern', workId: input.workId },
        sessions: sessionsToExport, download: { filename: `${input.workId}-complete.zip`, mimeType: 'application/zip', encoding: 'base64',
          base64: backup.bytes.toString('base64'), manifest: backup.manifest } };
    },
    async closeSession(input) {
      checkBranch(input, (sessions.get(input.sessionId) ?? await load(input)).scope);
      panelGeneration?.retire(input.sessionId);
      saving.add(input.sessionId);
      try {
        // Admitted work must settle before any read: an open handle on the
        // target file turns the atomic rename into EPERM on Windows.
        const pending = running.get(input.sessionId)?.operation;
        if (pending) await pending.catch(() => {});
        // Reads admitted before saving was set finish their own projection
        // first; retiring the session under them would fail that read.
        const reading = [...(readings.get(input.sessionId) ?? [])];
        if (reading.length) await Promise.allSettled(reading);
        const row = await rowFor(input);
        await row.session.close(); const saved = await load(input);
        if (!isDeepStrictEqual(snapshotOf(saved), row.session.readSnapshot())) throw hostError('ST_SAVE_READBACK', 'ST 保存读回未确认');
        await cardBridge.releaseSession(row); sessions.delete(input.sessionId); closed.add(input.sessionId);
        return { status: 'closed', saved: true, runtimeId: 'sillytavern', workId: input.workId, sessionId: input.sessionId,
          revision: String(metadataOf(saved).revision), requestedRevision: String(metadataOf(saved).revision), confirmedRevision: String(metadataOf(saved).revision) };
      } finally { saving.delete(input.sessionId); }
    },
    async close() { retiring = true; panelGeneration?.retire(); await Promise.allSettled([...attaching.values()]);
      // Same ordering as closeSession: admitted work settles before the
      // sessions retire, so no read overlaps an atomic rename.
      await Promise.allSettled([...running.values()].map(row => row.operation));
      await Promise.allSettled([...readings.values()].flatMap(set => [...set]));
      await Promise.all([...sessions.values()].map(row => row.session.close()));
      await cardBridge.close(); sessions.clear(); closed.clear();
      stArchives.clear(); if (stMemory) { stMemory.close(); stMemory = null; } },
  });
  return service;
}

export function issueCardStage({ method, input, row, compiled, gate, stageFrames, dataRoot, current, valid, checkBinding, swipes, images }) {
  const { scope, appId, digest } = input, id = scope.sessionId;
  const stale = () => hostError('ST_STAGE_APP_STALE', '舞台来源或存档已变化');
  let app, frame, applicationSource;
  const { messageId, panelIndex, sourceEntryId } = input;
  if (method === 'readEntry' || appId !== undefined) {
    app = compiled.stageApps?.find(item => item.appId === appId);
    if (!app) throw hostError('ST_STAGE_APP_UNKNOWN', '未登记的舞台入口');
    if (app.digest !== digest) throw stale();
    const text = resolveStageAppEntry(compiled, appId);
    if (app.entry.kind === 'panel-document' && ![...(row.panelSources?.values() ?? [])].some(parts =>
      parts.some(panel => panel.stageAppId === appId))) throw stale();
    if (method === 'readEntry') return { appId, digest, bytes: app.bytes, kind: app.entry.kind, text };
    if (messageId !== undefined || panelIndex !== undefined || sourceEntryId !== undefined) {
      const panel = row.panelSources?.get(messageId)?.[panelIndex];
      if (app.entry.kind !== 'panel-document' || !Number.isSafeInteger(panelIndex) || panelIndex < 0 ||
          !panel || panel.stageAppId !== appId || panel.sourceEntryId !== sourceEntryId) throw stale();
      applicationSource = { messageId, panelIndex, sourceEntryId, appId };
    }
  } else {
    const panel = row.panelSources?.get(messageId)?.[panelIndex];
    if (!Number.isSafeInteger(panelIndex) || panelIndex < 0 || !panel || panel.stageAppId ||
        panel.sourceEntryId !== sourceEntryId) throw stale();
    if (panel.frameStorage) frame = { kind: panel.frameStorage,
      source: [row.cardIdentity.cardRevision, messageId, panelIndex, sourceEntryId, panel.frameStorage] };
    if (scope.runtimeId === 'sillytavern' && frame?.kind === 'group' && isSelectorApplication(compiled, sourceEntryId))
      applicationSource = { messageId, panelIndex, sourceEntryId };
  }
  const allowed = () => frame && row.issued && scope.runtimeId === 'agent-tavern'
    ? gate.compatibleFrame(row.cardIdentity)
    : gate.enabled(row.cardIdentity) && gate.isGranted(row.cardIdentity, 'panel_dynamic_code');
  const compatible = allowed();
  const script = app?.entry.kind === 'card-script';
  const identity = script ? { chatId: createHash('sha256').update(JSON.stringify([scope.workId, id, scope.branchId])).digest('hex'),
    ...(scope.runtimeId === 'sillytavern' && { liveMessageSwipes: true }),
    ...(compatible && scope.runtimeId === 'sillytavern' && {
      storageAppId: app.appId,
      // Preserve literal '<' in names through the inline identity script without introducing markup.
      characterJson: JSON.stringify({ name: compiled.card.data.name,
        world: typeof compiled.book.name === 'string' ? compiled.book.name :
          compiled.book.name == null && compiled.card.data.character_book ? compiled.card.data.name : undefined,
      }).replaceAll('<', '\\u003c'),
    }),
    swipes: swipes() } : undefined;
  // The archive issuer checks the authenticated principal in request-local context.
  // Bind only this exact scope check, never the relay or the author's operation.
  const verifyArchive = compatible && (app || frame) && AsyncLocalStorage.bind(checkBinding);
  const access = verifyArchive ? {
    dataRoot, scope: row.scope, plan: row.stagePlans?.get(appId), frame,
    ...(scope.runtimeId === 'sillytavern' && applicationSource && { applicationBinding: input.bindingId, applicationSource, images }),
    webStorage: !script || Boolean(identity.storageAppId), storageAppId: identity?.storageAppId,
    current() {
      verifyArchive();
      return current() && allowed();
    },
    resource({ kind, url }) { gate.resourceVersion(row.cardIdentity, kind, url); },
  } : undefined;
  return stageFrames.issue(id, compatible ? 'compatible' : 'strict', valid, appId !== undefined, identity, access, row.stagePlans?.get(appId)?.module);
}

// A later rule may wrap both a launcher and an action bar. Match each against
// the rules that actually contributed to this projection, not the wrapper ID.
function bindFixedPages(rules, applied, panel, latest) {
  const { html } = panel;
  if (!panel.sourceEntryId || !html || panel.grouped || panel.workshopOpening || panel.stateTemplate || panel.stageAppId ||
      panel.resources?.some(item => item.kind === 'remote-document') || !Array.isArray(applied)) return;
  const history = html.includes('data-boot');
  const draft = latest && (html.includes('pendingCardInteraction') || html.includes('srcdoc') && html.includes('atob'));
  if (!history && !draft) return;
  const active = new Set(), unique = new Map();
  for (const id of applied) {
    if (active.has(id)) unique.set(id, null);
    active.add(id);
  }
  for (const rule of rules) {
    if (rule.id && active.has(rule.id)) unique.set(rule.id, unique.has(rule.id) ? null : rule);
  }
  const children = [], actions = [], pages = [];
  for (const [id, rule] of unique) {
    if (!rule || rule.disabled || rule.enabled === false) continue;
    if (history) {
      const page = fixedHistoryPage(rule, html);
      if (page) pages.push(page);
    }
    if (!draft) continue;
    const child = fixedChildDocument(rule.replaceString, html);
    if (child) {
      // Avoid sending a second copy of a potentially very large program.
      const { encoded, ...plan } = child;
      const start = html.indexOf(encoded);
      if (start >= 0 && html.lastIndexOf(encoded) === start)
        children.push({ id, ...plan, range: [start, start + encoded.length] });
    }
    const items = fixedActionDraft(rule.replaceString, html);
    if (items) actions.push({ id, items });
  }
  if (pages.length === 1) panel.fixedHistory = pages[0];
  if (children.length === 1 || actions.length === 1) panel.fixedDraft = {
    ...(children.length === 1 && { child: children[0] }),
    ...(actions.length === 1 && { actions: actions[0] }),
  };
}

export function bindCardPanels(row, compiled, snapshot, display, stageFrames, publish = true) {
  const sources = new Map();
  if (compiled.cardUi.iframe && compiled.authorScripts?.enabled) display.forEach(({ id, authorPanel }, index) => {
    if (!authorPanel || snapshot.messages[index].role !== 'assistant') return;
    const panels = [authorPanel, ...(authorPanel.additionalPanels ?? [])];
    const projected = panels.map(panel => {
      const resources = row.panelDeclarations ? row.panelDeclarations(panel, id) : panel.resources;
      const copy = { ...panel };
      delete copy.openingProgramRange;
      delete copy.fixedDraft;
      delete copy.fixedHistory;
      // A matched stage document is fetched by digest, never duplicated into every play snapshot.
      if (stageFrames && panel.stageAppId) copy.html = '';
      if (resources?.length) {
        copy.resources = resources;
        if (copy.html) copy.html = projectPanelAssets(copy.html, resources);
      }
      else delete copy.resources;
      const message = snapshot.messages[index];
      if (publish && row.scope?.runtimeId === 'sillytavern' && row.cardIdentity?.cardRevision &&
          message.id === id && !message.is_hidden)
        bindFixedPages(compiled.rules, display[index].appliedRuleIds, copy, index === snapshot.messages.length - 1);
      return copy;
    });
    const [main, ...additionalPanels] = projected;
    if (index === 0 && id === 'opening' && snapshot.messages[index].id === 'opening' && !additionalPanels.length) {
      const program = projectOpeningProgram(compiled, main, display[index].appliedRuleIds);
      if (program) main.openingProgramRange = program.openingProgramRange;
    }
    if (additionalPanels.length) main.additionalPanels = additionalPanels;
    display[index].authorPanel = main;
    const opening = id === 'opening' && snapshot.messages.length === 1 && !snapshot.messages[0].is_hidden;
    sources.set(id, projected.map(({ sourceEntryId, resources, stageAppId, grouped, html, workshopOpening, stateTemplate }) =>
      ({ sourceEntryId: sourceEntryId ?? null, resources, stageAppId,
        ...(opening && sourceEntryId && !stageAppId && !grouped && !workshopOpening && !stateTemplate &&
          !resources?.some(entry => entry.kind === 'remote-document') && { localOpening: html }),
        ...(grouped && typeof sourceEntryId === 'string' && !stageAppId && { frameStorage: 'group' }) })));
  });
  if (publish) row.panelSources = sources;
}

export function panelResourceGeneration(row, { messageId, panelIndex, sourceEntryId, url, kind }, compatible) {
  const panel = row.panelSources?.get(messageId)?.[panelIndex];
  if (!panel || panel.sourceEntryId !== sourceEntryId) return;
  if (!panel.resources?.some(entry => entry.url === url && entry.kind === kind) && !(compatible && derivedAsset(panel.resources, url, kind)))
    throw hostError('ST_PANEL_RESOURCE_UNDECLARED', '原卡面板未声明此资源与类型');
  return row.displayGeneration;
}

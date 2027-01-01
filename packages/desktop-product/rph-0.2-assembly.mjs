import { playDispatchFeedback } from '../client/runtime-shell/play-dispatch-feedback.mjs';
import { historyRequest } from './play-history.mjs';
import { modelCapacityReceipt } from './model-request-capacity.mjs';
import { isDeepStrictEqual } from 'node:util';
import { withModelInvocation } from './play-model-invocation.mjs';
import { CARD_UPGRADE_RPC_METHODS } from './rph-0.2-creative-tools-rpc.mjs';
import { managementView } from './memory-management.mjs';
import { PERSONAL_MEMORY_RPC_METHODS } from './rph-0.2-third-wave-services.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createBatch1_02HostBridge } from './batch1-02-host-bridge.mjs';
import { fields, hostError, dependency, diagnose } from './batch1-02-host-support.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { createStateSubscription, createControlledActionBridge } from '../client/runtime-shell/custom-ui/index.mjs';
import { THREE_RUNTIME_PROFILE } from '../client/runtime-shell/three-runtime-policy.mjs';
import { projectModelDefaultState } from './normal-model-application-wire.mjs';
import { stVariableFailure } from '../client/runtime-shell/st-variable-feedback.mjs';
import { PLAY_METHODS, validatePlayMemoryScope, OPEN_RUNTIME_SLOT_02,
  resolveHostRuntimeIds02 as resolveRuntimeIds, assertHostRuntime02 as assertDistributionRuntime } from './rph-0.2-runtime-policy.mjs';
import { createCardUiChannels, SENSITIVE_UI_CAPABILITIES } from '../client/runtime-shell/custom-ui/capability-gate.mjs';
import { parseStSlashCommand, assertSlashCommandGrant } from '../compatibility/st-compat/slash-commands.mjs';
import { createPlayVisionInput } from './rph-0.2-play-vision-input.mjs';
import { validateWorldbookQuery } from './play-worldbook.mjs';
import { RP_CHAT_VISION_PROMPT } from './rph-0.2-second-wave-plugins.mjs';
import { createTurnMediaReader } from '../media-plugins/turn-display.mjs';

export const RPH_02_ENDPOINT = '/api/rph-0.2';
const libraryGroupMethods = ['listGroups', 'saveGroup', 'deleteGroup', 'reorderGroups', 'setWorkGroups', 'setGroupWorks'];
const libraryMethods = ['getStatus', 'listWorks', 'readCover', 'listSessions', 'open', 'confirmOpen', 'close', 'closeManager', 'openManager', 'removeWork', 'listRemovedWorks', 'restoreWork', 'readProgress', 'generateCover', 'listAssets', 'addAsset', 'removeAsset', ...libraryGroupMethods];
const modelObjectMethods = ['saveProvider', 'removeProvider', 'addModels', 'removeModels'];
const modelMethods = ['read', 'saveEndpoint', 'replaceKey', 'discover', 'diagnoseSaved', 'probeCapability', 'readCatalog', 'readSetup', 'setupProfile', 'completeSetupCredential', ...modelObjectMethods, 'renameProvider'];
const engineMethods = ['readRenderDepth', 'saveRenderDepth', 'read', 'listPresets', 'importPreset', 'savePreset', 'deletePreset', 'activatePreset', 'readWorldbooks', 'readWorldbookContent', 'saveWorldbookBinding', 'setWorldbookEnabled', 'deleteWorldbookBinding', 'reorderWorldbooks', 'readRegex', 'saveRegex', 'setRegexEnabled', 'deleteRegex', 'reorderRegex', 'saveRegexPolicy', 'readAtTuning', 'saveAtTuning', 'readModelHabits', 'saveModelHabits', 'readStCompat', 'saveStCompat', 'listLwPresets', 'saveLwPreset', 'deleteLwPreset', 'activateLwPreset', 'listWritingPresets', 'activateWritingPreset'];
const sessionMethods = ['listSessions', 'readActive', 'renameSession', 'deleteMessage', 'switchBranch', 'forkSession', 'deleteSession'];
const archiveMethods = ['list', 'create', 'update', 'suppress', 'restore', 'search', 'currentContext', 'directory', 'readByIds', 'archiveDiaries', 'undoDiaryArchive', 'deduplicateArchive', 'listDeduplications', 'undoDeduplication', 'exportMemories', 'importMemories'];
const bad = (message = '0.2 请求格式或能力无效') => hostError('RPH_02_INPUT', message);
const PUBLIC_ERROR_CODES = new Set([
  'PLAY_EXPORT_MIXED_VERSIONS', 'WORKSHOP_SCOPE_RESTRICTED', 'LIBRARY_WORK_NOT_FOUND',
  'UI_REVISION_CONFLICT', 'REVISION_CONFLICT', 'UI_RECEIPT_CONFLICT', 'CONCURRENT_LEDGER_CONFLICT',
  'ACTION_FORBIDDEN', 'ACTION_PRECONDITION_FAILED', 'CONTENT_BLOCKED', 'TURN_BUSY',
  'ARBITER_INVALID_JSON', 'RPH_02_INPUT', 'MODEL_PROVIDER_INVALID', 'MODEL_CONFIG_INVALID',
  'SESSION_REVISION_STALE', 'MODEL_STREAM_INVALID',
  'PLAY_SUBMIT_CANCELLED', 'ST_SESSION_BUSY', 'PLAY_OPERATION_UNSUPPORTED', 'PLAY_SCOPE_INVALID', 'SESSION_RETIRE_BINDING',
  'SESSION_MESSAGE_DELETE_UNSUPPORTED', 'ACTOR_TARGET_AMBIGUOUS', 'HOST_02_INPUT', 'WORKSHOP_TRIAL_RUNTIME', 'WORKSHOP_CARD_CREDENTIAL',
  'INPUT_INVALID', 'REVISION_STALE', 'TURN_NOT_FOUND',
  'SETTLEMENT_NOT_COMMITTED', 'SETTLEMENT_ARCHIVE_PENDING', 'MEMORY_CONTEXT_STALE',
  'PLAY_DRAFT_STALE', 'PLAY_DRAFT_STORAGE',
]);
const PUBLIC_ERROR_PREFIXES = [
  'NOVEL_', 'CHECKPOINT_', 'CREATOR_PROJECT_', 'LIBRARY_ASSET_', 'FEEDBACK_', 'PERSONAL_MEMORY_', 'ST_MVU_', 'ST_COMMAND_', 'NATIVE_EDIT_', 'CARD_', 'WORKSHOP_COPY_', 'WORKSHOP_MILESTONE_', 'WORKSHOP_CHECKPOINT_',
  'INTERACTION_', 'AUDIO_', 'TRANSLATION_', 'ENGINE_', 'WRITING_PRESET_', 'LW_', 'PLAY_VISION_',
  'ASSIST_LLM_', 'BACKUP_', 'MEMORY_ARCHIVE_', 'MEDIA_', 'ST_WORLDBOOK_', 'ST_CONTINUE_', 'AGENT_', 'VISION_BRIDGE_', 'WEB_', 'CONTEXT_INSIGHT_', 'STORY_',
];
const unconfirmedMessage = '操作未完成，请保留输入并核对当前进度';
const publicError = error => {
  const code = typeof error?.code === 'string' ? error.code : '';
  const publicCode = /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : 'RPH_02_OWNER_FAILED';
  const passThrough = PUBLIC_ERROR_CODES.has(code) || PUBLIC_ERROR_PREFIXES.some(prefix => code.startsWith(prefix));
  const stInput = code === 'ST_CONTEXT_BUDGET_EXCEEDED' || code === 'ST_PRESET_INPUT_SLOT';
  const preflight = modelCapacityReceipt(error);
  const dispatch = playDispatchFeedback({ code: publicCode, modelInvoked: error?.modelInvoked, saveState: error?.saveState,
    committed: error?.committed, unknown: error?.unknown, status: error?.status });
  const conflicting = (stInput || preflight || dispatch) && error.saveState === 'not-committed'
    && (error.unknown === true || error.committed === true || error.status === 'committed');
  const saveState = conflicting ? 'unknown' : error?.saveState;
  const message = code === 'AGENT_USAGE_ROUND_REQUIRED' ? '缺 roundId：请提供本轮有效的输入 ID'
    : code === 'PERSONAS_INPUT' ? '请检查人设名称、编号、头像和默认选择。'
    : code === 'PERSONAS_STALE' ? '人设版本已变化，请保留输入，重新读取后核对。'
    : code === 'PERSONAS_STORAGE' ? '无法核实本机人设，请保留原件并检查存储。'
    : code === 'SESSION_ACTIVE_UNREADABLE' ? '上次选择的存档无法读取。请手动选择其他存档或从备份恢复。'
    : code === 'PLUGIN_EXECUTION_CHANGED' ? '本地插件运行状态已改变，请刷新后核对。'
    : code === 'PLUGIN_EXECUTION_STORAGE' ? '无法核实本地插件运行状态。插件已暂停，请检查存储空间和备份。'
    : code === 'PLUGIN_EXECUTION_PAUSED' ? '本地插件已暂停，请先开启总开关。'
    : code === 'MODEL_CREDENTIAL_BOUND' ? '不能把原密钥带到另一个地址。请新建供应商，或先清除原密钥再修改。'
    : error?.usageRecordError || code === 'MODEL_USAGE_STORAGE' && error?.modelInvoked === true
      ? '已调用模型，但用量未能保存。请先按原操作核对存档和服务方记录，不要重复发送。'
    : code === 'MODEL_USAGE_STORAGE' && error?.modelInvoked === false
      ? '用量记录不可用，本次未发送给模型。请检查存储空间；记录损坏时可用安全启动修复。'
    : code === 'MODEL_USAGE_STORAGE' ? '用量记录不可用，请先核对服务方记录。文件损坏时可用安全启动修复。'
    : code === 'PTC_TOOL_DENIED' ? '助手在只读脚本中尝试了未开放的操作，已停止。请先核对当前稿和待审修改。要继续制作，请让助手在脚本外使用工坊工具提交提案。'
    : code === 'MODEL_CONTROL_INVALID' ? '当前 ST 预设的 Top-P 无效。请选择其他预设，或将 Top-P 改为 0 到 1 之间的数字。'
    : code === 'ANDROID_CREDENTIAL_STORAGE' ? '本机凭据文件损坏。请在“备份与修复”中选择安全启动，保留原件后重新设置密钥。'
    : dispatch ? dispatch
    : code === 'MODEL_UPSTREAM_FAILED' ? '模型服务未能完成这次回复。请先核对保存状态，不要重复发送。'
    : code === 'ST_API_MESSAGE_READBACK' ? '无法确认保存结果，请重新打开原存档核对，不要重复提交。'
    : preflight ? error.modelInvoked === false && saveState === 'not-committed'
      ? '本次未发给模型，未提交。' + preflight.message
      : preflight.message + '请先按原请求核对进度，不要重复发送。'
    : stInput && (error.modelInvoked !== false || saveState !== 'not-committed')
      ? '发送结果待确认。请先按原请求核对存档，不要重复发送。'
    : code === 'ST_CONTEXT_BUDGET_EXCEEDED' ? '本轮内容超出上下文，未发给模型。请换用更大窗口或精简预设。'
    : code === 'ST_PRESET_INPUT_SLOT' ? '本轮附图未发给模型。请使用只含一个聊天位置的预设，或移除附图。'
    : code === 'PLAY_ARCHIVE_RETIRED' ? '存档已切换或关闭，请重新打开当前存档。'
    : stVariableFailure(error) ?? (passThrough && typeof error?.message === 'string' && error.message ? error.message
    : unconfirmedMessage);
  return { code: publicCode, message,
    ...(preflight && { capacity: preflight.capacity }),
    ...(typeof error?.modelInvoked === 'boolean' && { modelInvoked:error.modelInvoked }),
    ...(code === 'AGENT_TOOL_BLOCKED' && error.blocker && { blocker:error.blocker }),
    ...(['saved', 'not-committed', 'unknown'].includes(saveState) && { saveState }),
    ...(code === 'PUBLICATION_BLOCKED' && { issues: error.issues }),
    ...(code === 'LW_PRIVATE_SPEECH_MISSING' && error.speechDifference && { speechDifference: error.speechDifference }),
    ...(error.lwRecovery ? { lwRecovery: error.lwRecovery } : {}),
    ...((code === 'MODEL_EMPTY_RESPONSE' || error.lwRecovery) && error.lwInputUncommitted === true && !error.committed && !error.unknown
      ? { lwInputUncommitted: true } : {}),
    ...(error?.committed === true ? { committed: true } : {}), ...(error?.unknown === true ? { unknown: true } : {}) };
};

/** Explicit 0.2 composition only. The caller owns authentication, actual native services and lifecycle.
 * Wave 4：engineConfig 和 library 分组接收直接对象；新增 modelSettings 方法同时接收对象及 { args: [对象] }。
 * play.validateAttachments({ attachments, modelInfo }) 仅预校验，不发送模型请求；JSON 请求上限为 64 MiB。
 * sessionManagement 七个方法接受直接对象或 { args: [对象] }；play.submit 与 play.playSubmit 使用相同附件契约。
 */
export function createRph02Assembly({ instanceId, runtimeIds, runtimeProfile, assertRequest, assertAgentApproval, bridgeConfig = {},
  libraryService, playService, sessionManagementService = playService?.sessionManagement, modelSettingsService, engineConfigService, uiPrefsService, modelDefaultApplication, nativeCardEditing, usageContext = {}, readUsageContext, onModelUsageContext, requestContext, customUi, onDiagnostic, ecosystemBootstrap = {}, capabilityGate, beginPlayProjection, projectPlaySnapshot = result => result, stageTheater, archiveScopeFor, archiveServiceFor, memoryRpc, retirePlayArchive, readRestoreStatus, runPlayerInput, runAgentRound, workshopHome, stShellSession, stCardBridge, writingPresetsService, mediaPluginsService, sceneAudioService, translationService,
  workshopSkills, workshopTrials, feedbackPackage, contextInsightService, inspectRequests, localPluginsRpc, webResearchRpc, visionBridgeRpc, visionBridgeSettings, visionBridgeService, hasTrialBrowserDriver = false,
  lwTrainerRpc, personalMemoryRpc, storyBookRpc, cardUpgradeRpc, lwnHistoryScopeFor, displaySignal, playComposer } = {}) {
  dependency(assertRequest, '原认证请求');
  if (typeof instanceId !== 'string' || !instanceId || !Array.isArray(runtimeIds)) throw bad();
  runtimeIds = resolveRuntimeIds(runtimeIds, runtimeProfile);
  const atDryRun = runtimeIds.includes('agent-tavern') && archiveScopeFor && playService?.inspectAtDryRun;
  const stStage = runtimeIds.includes('sillytavern') && archiveScopeFor && playService?.stStage;
  const panelGeneration = runtimeIds.includes('sillytavern') && archiveScopeFor && playService?.panelGeneration;
  const historyIds = runtimeIds.filter(id => id === 'cooperative-rp-runtime' && playService?.readLwnHistory
    ? Boolean(lwnHistoryScopeFor) : archiveScopeFor && playService?.historyEngines?.includes(id));
  const turnStateIds = historyIds.filter(id => id === 'agent-tavern' && typeof playService.readHistory === 'function' &&
    playService.turnStateChangeEngines?.includes(id));
  const precheckIds = runtimeIds.filter(id => archiveScopeFor && typeof playService?.workshopPrecheck?.[id] === 'function');
  const legacyWriting = writingPresetsService && writingPresetsService.runtimeIds === undefined;
  const writingRuntimeIds = runtimeIds.filter(id => legacyWriting ? id === 'agent-tavern' : writingPresetsService?.runtimeIds.includes(id));
  runtimeProfile = THREE_RUNTIME_PROFILE;
  if (bridgeConfig.archive) assertDistributionRuntime(bridgeConfig.archive.scope?.runtimeId);
  if (customUi) assertDistributionRuntime(customUi.scope?.runtimeId);
  const context = requestContext ?? new AsyncLocalStorage(), accepted = new Set(), streams = new Set(), sessions = new Map();
  const submissions = new Map();
  const submitKey = ({ runtimeId, workId, sessionId }, id) => JSON.stringify([runtimeId, workId, sessionId, id]);
  // 普通读会等前一轮落盘。因此须在预读之前占档，否则第二次点击会变成自动续发。
  function reserveSubmission(input) {
    const key = input.requestId && submitKey(input, input.requestId);
    const exclusive = ['agent-tavern', 'cooperative-rp-runtime'].includes(input.runtimeId) ||
      (stShellSession && input.runtimeId === 'sillytavern');
    const slot = exclusive && submitKey(input, null);
    if ((slot && submissions.has(slot)) || (key && submissions.has(key))) throw hostError('TURN_BUSY', '原请求尚在处理中，请核对该请求。');
    const controller = key ? new AbortController() : null;
    const binding = Promise.withResolvers();
    if (slot) submissions.set(slot, null);
    if (key) submissions.set(key, { controller, bound: binding.promise });
    return {
      signal: controller?.signal,
      bind(snapshot) {
        const scope = validatePlayMemoryScope(snapshot.memoryScope, input);
        // Multi-opening LW archives namespace memory by opening; play addresses the story branch.
        const playBranch = input.runtimeId === 'cooperative-rp-runtime' ? snapshot.branchId ?? scope.branchId : scope.branchId;
        if (snapshot.protocol === 'lwn/v1' && input.branchId !== playBranch)
          throw hostError('PLAY_SCOPE_INVALID', '请从当前存档分支发送。');
        if (input.branchId !== undefined && input.branchId !== playBranch)
          throw hostError(input.runtimeId === 'cooperative-rp-runtime' ? 'LW_TURN_MISMATCH' : 'PLAY_SCOPE_INVALID', '分支已变化，请核对原档');
        const opening = snapshot.opening?.id ?? snapshot.openingId;
        if (input.openingId !== undefined && input.openingId !== opening)
          throw hostError('PLAY_SCOPE_INVALID', '开局已变化，请核对原档');
        // 旧三键请求保留成对取消；显式寻址不能省略分支或开局。
        const legacy = input.branchId === undefined && input.openingId === undefined;
        binding.resolve(cancel => {
          if (cancel.memoryScope !== undefined && !Object.keys(scope).every(k => cancel.memoryScope?.[k] === scope[k])) return false;
          return (legacy && cancel.branchId === undefined && cancel.openingId === undefined)
            || (cancel.branchId === playBranch && cancel.openingId === opening);
        });
        return scope;
      },
      release() {
        binding.resolve(null);
        if (slot) submissions.delete(slot);
        if (key) submissions.delete(key);
      },
    };
  }
  const playVision = createPlayVisionInput();
  const preparePlayInput = async (input, snapshot, visionModel = input.modelSelection, signal) => {
    signal?.throwIfAborted();
    const lwVisionTarget = snapshot.protocol === 'lw-work/v1' ? {
      workId: snapshot.workId, sessionId: snapshot.sessionId, openingId: snapshot.opening?.id ?? null,
      branchId: snapshot.branchId, turnCount: snapshot.turnCount, turnId: snapshot.lwChronicler?.turnId ?? null,
    } : null;
    if (input.lwRetryTarget !== undefined && (!lwVisionTarget || Object.entries(lwVisionTarget)
      .some(([field, value]) => input.lwRetryTarget?.[field] !== value))) {
      throw hostError('LW_TURN_MISMATCH', '存档或楼层已改变，上次输入未重发。请核对当前楼层。');
    }
    // 同一份宿主切点在适配器占有会话后再次核对，包括不带图的手动重发。
    const boundInput = lwVisionTarget ? { ...input, lwVisionTarget } : input;
    if (!input.attachments?.length || !visionBridgeSettings || !visionBridgeService) return boundInput;
    const settings = await visionBridgeSettings.load();
    if (!settings.enabled || settings.strategy === 'off') return boundInput;
    const catalog = await modelSettingsService?.readCatalog?.();
    const info = catalog?.value?.groups?.find(row => row.id === visionModel?.provider)
      ?.models?.find(row => row.id === visionModel?.model);
    const textOnly = info?.vision === false || info?.vision !== true && Array.isArray(info?.inputModalities) && !info.inputModalities.includes('image');
    if (!textOnly && settings.strategy !== 'always') return boundInput;
    const images = await playVision.normalizeAttachments({ attachments: input.attachments });
    const descriptions = [];
    for (const image of images) {
      // 设置、目录、附件处理以及前一张识图都可能挂起。每次计费前都读当前楼，首楼也必须核对开局和分支。
      if (lwVisionTarget) {
        const { runtimeId, workId, sessionId } = input;
        const current = await playService.playRead({ runtimeId, workId, sessionId, lwVisionTarget,
          ...(snapshot.lwChronicler?.status === 'pending' ? { waitForLwChroniclerTurnId: lwVisionTarget.turnId } : {}) });
        const receipt = current.lwChronicler;
        if (current.sessionId !== lwVisionTarget.sessionId || current.workId !== lwVisionTarget.workId
          || current.branchId !== lwVisionTarget.branchId || (current.opening?.id ?? null) !== lwVisionTarget.openingId
          || current.turnCount !== lwVisionTarget.turnCount || (receipt?.turnId ?? null) !== lwVisionTarget.turnId)
          throw hostError('LW_TURN_MISMATCH', '存档或楼层已改变，请核对当前楼层后再发送图片。');
        if (current.turnCount > 0 && !(receipt?.status === 'unknown' && snapshot.lwChronicler?.status === 'unknown')
          && !(receipt?.status === 'settled' && receipt.settlementMode === 'full'))
          throw hostError('LW_CHRONICLER_REQUIRED', '正文已保存，场记未完成。请在原楼重跑场记后再发送图片。');
      }
      signal?.throwIfAborted();
      const result = await visionBridgeService.analyzeImage({ bytes: Buffer.from(image.base64, 'base64'),
        mimeType: image.mimeType, purpose: 'rp-chat', prompt: RP_CHAT_VISION_PROMPT });
      if (!result.ok) throw Object.assign(new Error(result.error.message), result.error);
      if (result.skipped) throw hostError('VISION_BRIDGE_SKIPPED', `图片转述未完成：${result.skipped}`);
      descriptions.push([result.summary, ...(result.details ?? []), result.ocrText].filter(Boolean).join('\n'));
    }
    return { ...boundInput, attachments: [],
      text: `${input.text}\n\n[玩家图片 · 客观画面描述]\n${descriptions.join('\n\n')}` };
  };
  // Keep reservation, model selection, usage, cancellation and action checks on
  // one path. The two owners differ only in storage and what a view can bind.
  function createPlayOperations(playService, projectPlaySnapshot, signalFor, mediaReader) {
    const projectSnapshot = async (result, input) => {
      const original = await projectPlaySnapshot(result, input);
      const bound = signalFor && original?.memoryScope;
      const signal = bound && signalFor(original);
      mediaReader?.publish(original, signal);
      const readDisplay = signal && mediaReader?.bind();
      const snapshot = translationService && (!bound || signal) ? await translationService.project(original, signal) : original;
      return mediaPluginsService ? mediaPluginsService.project(snapshot, readDisplay) : snapshot;
    };
    const isStStopQuery = input => stShellSession && input.runtimeId === 'sillytavern' && input.branchId && input.runId;
    const projectReceipt = (snapshot, input, requestId) => {
      if (snapshot.requestOutcome?.state === 'not-accepted' && submissions.has(submitKey(input, requestId))) {
        const { requestEvidence, ...pending } = snapshot;
        return projectSnapshot({ ...pending, requestOutcome: { requestId, state: 'unknown' } }, input);
      }
      return projectSnapshot(snapshot, input);
    };
    const readStopped = async input => {
      const { runId, ...archive } = input;
      const snapshot = await playService.playRead({ ...archive, requestId: runId });
      if (!isStStopQuery(input)) return projectSnapshot(snapshot, input);
      if (snapshot?.requestOutcome?.requestId !== runId)
        throw hostError('PLAY_REQUEST_INVALID', '停止回执未能对应原请求，请核对原档。');
      return projectReceipt(snapshot, input, runId);
    };
    const run = async (method, input) => {
      if (method === 'playAction' && ['st.variables.repair', 'st.variables.undo'].includes(input.actionId)) {
        fields(input, ['runtimeId', 'workId', 'sessionId', 'branchId', 'actionId', 'requestId', 'payload']);
        if (!stShellSession || input.runtimeId !== 'sillytavern' ||
            ['workId', 'sessionId', 'branchId', 'requestId'].some(key => typeof input[key] !== 'string' || !input[key].trim())) throw bad();
        const { variableReceipt, ...view } = await playService.playAction(input);
        // Only the authenticated caller receives the undo token, never a projection subscriber.
        return { ...await projectSnapshot(view, input), variableReceipt };
      }
      if (method === 'playDiagnostics') {
        if (input?.runtimeId !== 'agent-tavern') throw bad('仅 Agent-Tavern 支持诊断读取');
        return playService.playDiagnostics(input);
      }
      if (method === 'playAction' && input.runtimeId === 'sillytavern' && (input.actionId === 'st.command' ||
          (bridge.nextTurnModelOverride && ['message:confirm', 'message:continue'].includes(input.actionId)))) {
        const submission = stShellSession ? reserveSubmission(input) : null;
        try {
          const snapshot = await playService.playRead({ runtimeId: input.runtimeId, workId: input.workId, sessionId: input.sessionId });
          if (snapshot.stShellState) {
            const command = input.actionId === 'st.command';
            const plan = command ? parseStSlashCommand(input.payload?.command) : undefined;
            if (command) assertSlashCommandGrant(plan, snapshot.stShellState.compiled?.slashCommands);
            const generates = command ? plan.generates : input.actionId === 'message:continue' ||
              snapshot.messageMutation?.confirmation?.kind === 'regenerate';
            const bound = submission?.bind(snapshot);
            if (generates && bridge.nextTurnModelOverride) {
              const scope = bound ?? validatePlayMemoryScope(snapshot.memoryScope, input);
              const modelSelection = await bridge.nextTurnModelOverride.resolve({ scope,
                ...(!command && input.modelSelection !== undefined && { modelSelection: input.modelSelection }) });
              const operation = () => {
                submission?.signal?.throwIfAborted();
                return playService.playAction({ ...input, modelSelection });
              };
              const result = await runPlayerInputWithUsage(input.requestId, operation, scope);
              return command && translationService?.read().translation !== 'on'
                ? projectPlaySnapshot(result, input) : projectSnapshot(result, input);
            }
          }
          return projectSnapshot(await playService.playAction(input), input);
        } finally { submission?.release(); }
      }
      if (method === 'playAction' && (input.runtimeId === 'cooperative-rp-runtime' && ['lw:llmAssist', 'message:rewrite', 'message:retry-stage', 'message:confirm'].includes(input.actionId)
        || input.runtimeId === 'agent-tavern' && ['message:retry-stage', 'message:confirm', 'original-ui:command'].includes(input.actionId))) {
        const target = { runtimeId: input.runtimeId, workId: input.workId, sessionId: input.sessionId };
        const atRetry = input.runtimeId === 'agent-tavern' && input.actionId === 'message:retry-stage';
        const snapshot = await (!atRetry && playService.readSubmitContext ? playService.readSubmitContext(target) : playService.playRead(target));
        if (input.runtimeId === 'agent-tavern' && input.payload?.stage === 'settlement'
          && snapshot.settlement?.code === 'SETTLEMENT_ARCHIVE_PENDING' && snapshot.settlement.turnId === input.payload.messageId)
          return projectSnapshot(await playService.playAction(input), input);
        const scope = validatePlayMemoryScope(snapshot.memoryScope, input);
        let modelSelection = input.modelSelection;
        // Rewrites, edit confirmations and original-card actions retain their own routing.
        if ((atRetry || input.actionId === 'lw:llmAssist') && bridge.nextTurnModelOverride) {
          try { modelSelection = await bridge.nextTurnModelOverride.resolve({ scope, ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }) }); }
          catch (error) {
            if (error.code !== 'AGENT_MODEL_SELECTION_MISSING' || input.modelSelection !== undefined) throw error;
          }
        }
        const roundId = input.requestId ?? input.payload?.requestId;
        const modelUsageContext = playUsage(scope, roundId);
        const operation = () => playService.playAction(modelSelection === undefined ? input : { ...input, modelSelection });
        return projectSnapshot(await context.run({ ...context.getStore(), modelUsageContext }, operation), input);
      }
      if (method === 'playAction' && input.runtimeId === 'cooperative-rp-runtime' && ['lw:triggerAction', 'lw:commitTurn'].includes(input.actionId)) {
        const snapshot = await playService.playRead({ runtimeId: input.runtimeId, workId: input.workId, sessionId: input.sessionId });
        const scope = validatePlayMemoryScope(snapshot.memoryScope, input);
        let modelSelection = input.modelSelection;
        if (bridge.nextTurnModelOverride) {
          try { modelSelection = await bridge.nextTurnModelOverride.resolve({ scope, ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }) }); }
          catch (error) {
            if (error.code !== 'AGENT_MODEL_SELECTION_MISSING' || input.modelSelection !== undefined) throw error;
          }
        }
        const operation = () => playService.playAction(modelSelection === undefined ? input : { ...input, modelSelection });
        return projectSnapshot(await runPlayerInputWithUsage(input.requestId, operation, scope), input);
      }
      if (method === 'playCancel' && input.runId) {
        const key = submitKey(input, input.runId);
        const pending = submissions.get(key);
        if (pending) {
          const matches = await pending.bound;
          const current = submissions.get(key);
          if ((matches && !matches(input)) || (current && current !== pending))
            throw hostError('PLAY_SCOPE_INVALID', '停止请求与当前发送范围不一致');
          // 等候绑定时发送可能已退出。只查原号，不再向宿主投递一个迟到的停止。
          if (!current) return readStopped(input);
          pending.controller.abort(hostError('PLAY_SUBMIT_CANCELLED', '已停止本次发送。'));
        }
      }
      if (method === 'playSubmit') {
        const submission = reserveSubmission(input);
        const { signal } = submission;
        const target = { runtimeId: input.runtimeId, workId: input.workId, sessionId: input.sessionId };
        try {
          const snapshot = await (playService.readSubmitContext ? playService.readSubmitContext(target) : playService.playRead(target));
          const scope = submission.bind(snapshot);
          let request = input;
          if (bridge.nextTurnModelOverride) {
            try {
              const modelSelection = await bridge.nextTurnModelOverride.resolve({ scope, ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }) });
              request = { ...input, modelSelection };
            } catch (error) {
              if (input.runtimeId === 'agent-tavern' && error.code === 'AGENT_MODEL_SELECTION_MISSING') throw hostError('MODEL_NOT_CONFIGURED', '请保存Agent-Tavern主模型后发送');
              throw error;
            }
          }
          const operation = async () => {
            signal?.throwIfAborted();
            const prepare = async writer => {
              const ready = await preparePlayInput(request, snapshot, writer, signal);
              signal?.throwIfAborted();
              return ready;
            };
            if (request.runtimeId === 'agent-tavern' && request.attachments?.length && playService.submitWithWriterVision) {
              return playService.submitWithWriterVision(request, prepare, signal);
            }
            const prepared = await prepare();
            signal?.throwIfAborted();
            return playService.playSubmit(prepared, undefined, signal);
          };
          return projectSnapshot(await runPlayerInputWithUsage(input.requestId, operation, scope), input);
        } catch (error) {
          // AT uses its own AbortController. A transport abort alone is not a player cancellation.
          if (input.runtimeId === 'agent-tavern' && signal?.reason?.code === 'PLAY_SUBMIT_CANCELLED' &&
              error.name === 'AbortError' && error.saveState === 'not-committed' && !error.committed && !error.unknown) {
            let receipt;
            try {
              receipt = await playService.playRead({ ...target, requestId: input.requestId,
                ...(input.branchId !== undefined && { branchId: input.branchId }) });
            } catch { throw error; }
            const outcome = receipt.requestOutcome;
            if (outcome?.requestId === input.requestId && outcome.state === 'terminal' && outcome.outcome === 'cancelled' &&
                !receipt.requestEvidence?.committed)
              throw Object.assign(signal.reason, { saveState: 'not-committed', modelInvoked: error.modelInvoked });
          }
          throw error;
        } finally { submission.release(); }
      }
      if (method === 'playClose' && visualState) {
        const scope = customUi.scope;
        if (['runtimeId', 'workId', 'sessionId'].every(k => input[k] === scope[k])) { await visualChannels?.close(); await visualActions.retire(); visualState.dispose(); }
      }
      const operation = () => playService[method](input);
      const result = await operation();
      // ST 停止返回的是当前页。只能查原号，不能用后来新增的楼层认领本次结果。
      if (method === 'playCancel' && isStStopQuery(input)) return readStopped(input);
      if (method === 'playRead') return projectReceipt(result, input, input.requestId);
      if (method === 'playClose' && result?.status === 'closed') retirePlayArchive?.(input);
      return method === 'playStatus' && bridge.nextTurnModelOverride ? { ...result, nextTurnModelSelection: true } : projectSnapshot(result, input);
    };
    return { run, projectSnapshot };
  }
  const mediaReader = mediaPluginsService && displaySignal ? createTurnMediaReader() : undefined;
  const installedPlay = createPlayOperations(playService, projectPlaySnapshot, displaySignal, mediaReader);
  let closing = false, retired = false, retiring;
  const playUsage = (scope, roundId) => ({ scope: memoryV2ScopeKey(scope), ...(roundId === undefined ? {} : { roundId }),
    card: Object.fromEntries(['runtimeId', 'workId', 'sessionId', 'branchId'].map(key => [key, scope[key]])) });
  const runPlayerInputWithUsage = (roundId, operation, scope) => {
    const modelUsageContext = playUsage(scope, roundId);
    const store = context.getStore();
    if (store) store.modelUsageContext = modelUsageContext;
    onModelUsageContext?.(modelUsageContext);
    const bound = () => context.run({ ...context.getStore(), modelUsageContext }, operation);
    return runPlayerInput ? runPlayerInput(roundId, bound) : bound();
  };
  const bridge = createBatch1_02HostBridge({ ...bridgeConfig,
    ...(bridgeConfig.conversationAgents ? { conversationAgents: { ...bridgeConfig.conversationAgents,
      isProjectSession: id => sessions.get(id)?.projectOwned === true,
      runtimeIds: runtimeIds.includes('agent-tavern') ? [...runtimeIds, 'dsh-tavern'] : runtimeIds } } : {}),
    ...(bridgeConfig.originalCardWorkshop ? { originalCardWorkshop: { ...bridgeConfig.originalCardWorkshop,
      deliverDownload: async ({ filename, contentType, bytes }) => {
        const { response } = context.getStore() ?? {};
        if (!response || response.destroyed) throw hostError('ORIGINAL_HOST_DOWNLOAD', '下载连接已关闭');
        await new Promise((resolve, reject) => {
          const failed = error => { response.off('close', close); reject(error); };
          const close = () => failed(hostError('ORIGINAL_HOST_DOWNLOAD', '下载尚未交付'));
          response.once('error', failed); response.once('close', close);
          response.writeHead(200, { 'content-type': contentType, 'content-disposition': `attachment; filename="${filename}"`, 'content-length': bytes.length, 'cache-control': 'no-store' });
          response.end(bytes, () => { response.off('error', failed); response.off('close', close); resolve(); });
        });
        return { delivered: true };
      } } } : {}),
  });
  let visualState, visualActions, visualChannels, visualCard;
  if (customUi) {
    visualState = createStateSubscription(customUi);
    visualActions = createControlledActionBridge({ ...customUi, readRevision: () => visualState.getSnapshot().revision });
    if (typeof customUi.cardRevision === 'string' && customUi.cardRevision) {
      visualCard = Object.fromEntries(['workspaceId', 'runtimeId', 'workId'].map(key => [key, customUi.scope[key]]));
      visualCard.cardRevision = customUi.cardRevision;
    }
    const actionCapabilities = { ...customUi.actionCapabilities };
    for (const name of SENSITIVE_UI_CAPABILITIES) if (visualActions.hasAction(name)) actionCapabilities[name] = name;
    if (Object.keys(actionCapabilities).length) {
      if (!capabilityGate || typeof customUi.cardRevision !== 'string' || !customUi.cardRevision)
        throw hostError('CUSTOM_UI_CAPABILITY_BINDING', '敏感动作须绑定同一持久能力门与卡内容revision');
      visualChannels = createCardUiChannels({ card: visualCard, gate: capabilityGate, state: visualState,
        actionBridge: visualActions, actionCapabilities });
    }
  }
  const ownSession = (input, principal) => {
    const session = sessions.get(input?.sessionId);
    if (!session || session.principal !== principal) throw hostError('AGENT_SESSION_INVALID', '会话不属于当前认证连接');
    return session;
  };
  // RPC-bound manual runs only. The request body finishes long before the
  // author sees a reply; only a prematurely closed *response* retires this run.
  const runManualAgent = async input => {
    if (Object.hasOwn(input, 'signal')) throw bad();
    const { response } = context.getStore();
    const controller = new AbortController();
    const disconnected = () => { if (!response.writableEnded) controller.abort(); };
    response.once?.('close', disconnected);
    try {
      if (response.destroyed) disconnected();
      const run = () => bridge.conversationAgents.run({ ...input, signal: controller.signal });
      return await (runAgentRound ? runAgentRound(input.requestId, run) : run());
    } finally { response.off?.('close', disconnected); }
  };
  const lwScope = ['runtimeId', 'workId', 'sessionId', 'branchId', 'openingId'];
  const checkLwScope = input => {
    if (input.runtimeId !== 'cooperative-rp-runtime' || lwScope.some(k => typeof input[k] !== 'string' || !input[k].trim())) throw bad();
  };
  const invoke = async (service, method, input, request, principal) => {
    if (service === 'play' && method === 'submit') method = 'playSubmit';
    if (['originalCardWorkshop', 'nativeCardEditing', 'library', 'play'].includes(service)
      && !(service === 'library' && libraryGroupMethods.includes(method))
      && !(service === 'play' && method === 'validateAttachments')) {
      if (!(service === 'originalCardWorkshop' && ['inspectCard', 'readBlock', 'previewCard'].includes(method) && !input?.scope && !input?.runtimeId))
        assertDistributionRuntime(input?.scope?.runtimeId ?? input?.runtimeId);
    }
    if (service === 'bootstrap' && method === 'read') {
      fields(input, []);
      const values = await bridge.readBrowserServices(usageContext);
      if (visualState) await visualState.connect();
      return { instanceId, runtimeIds, extensionSlots: [OPEN_RUNTIME_SLOT_02], ...ecosystemBootstrap,
        ...(workshopHome ? { workshopHome } : {}),
        ...(readRestoreStatus?{restoreStatus:await readRestoreStatus()}:{}), ...(runtimeProfile ? { runtimeProfile } : {}), capabilities: { stShellSession: stShellSession === true, stVariableRepair: stShellSession === true, ...(playService?.scriptOperation && {stScriptUpdater:true}), originalCardWorkshop: !!values.originalCardWorkshop, conversationAgents: !!values.conversationAgents,
        originalCardWorkshopSave: typeof values.originalCardWorkshop?.save === 'function',
        cardContentBrowser: typeof values.originalCardWorkshop?.readContents === 'function',
        cardInspection: typeof values.originalCardWorkshop?.inspectCard === 'function'
          ? { schema: 'card-inspection@1', methods: ['inspectCard', 'readBlock', 'previewCard', 'writeBlocks', 'undoBlocks'] } : null,
        stCardBridge: !!stCardBridge, modelSlots: !!values.modelSlotConfiguration, modelUsage: !!values.modelUsage, archive: !!values.archive,
        ...(libraryService?.management ? { libraryManagement: libraryService.management } : {}),
        sessionManagement: sessionMethods.every(method => typeof sessionManagementService?.[method] === 'function'),
        modelSettings: !!modelSettingsService, modelDefault: !!modelDefaultApplication, nextTurnModelOverride: !!bridge.nextTurnModelOverride && typeof playService?.playSubmit === 'function',
        multiProvider: modelObjectMethods.every(method => typeof modelSettingsService?.[method] === 'function'), engineConfig: !!engineConfigService,
        lwPresets: typeof engineConfigService?.listLwPresets === 'function',
        atDiagnostics: typeof playService?.playDiagnostics === 'function',
        ...(playService?.playProgress ? { playProgress: true } : {}),
        agentHarness: values.conversationAgents ? { interactions: true, state: true, milestones: true, runRecovery: true,
          ...(bridgeConfig.conversationAgents?.editChats && { editChats: true }),
          ...(bridgeConfig.conversationAgents?.editReviewCopies && { editReview:true }) } : false,
        contextInsight: Boolean(contextInsightService), webResearch: Boolean(webResearchRpc), localPlugins: Boolean(localPluginsRpc),
        ...(localPluginsRpc?.listBundled && localPluginsRpc.installBundled && { bundledPlugins: true }),
        ...(localPluginsRpc?.readExecution && localPluginsRpc.setExecution && { localPluginExecution: true }),
        // Existing clients strictly validate archiveBinding.methods. Advertise optional RPCs separately.
        archiveAudit: !!values.archive && !!archiveServiceFor, playResearch: !!webResearchRpc?.playSearch,
        ...(playComposer && { playComposer: true }),
        directPlayRecommendation: !!cardUpgradeRpc?.recommendDirectPlay,
        ...(workshopSkills && { workshopSkills: Object.keys(workshopSkills) }),
        ...(feedbackPackage ? { feedbackPackage: true } : {}),
        ...(stStage && { stStage: true, stWorldbookWrite: true }),
        ...(stageTheater && { stageTheater: stageTheater.capabilities }),
        ...(historyIds.length > 0 && { branchTree: historyIds, historyPage: historyIds }),
        ...(turnStateIds.length > 0 && { turnStateChanges: turnStateIds }),
        ...(archiveScopeFor && playService?.stSwipeHistory && { stSwipeHistory: true }),
        ...(panelGeneration && { stPanelGeneration: true }),
        ...(atDryRun && { atDryRun: true }),
        ...(precheckIds.length && { workshopPrecheck: precheckIds }),
        ...(playService?.lwSessionControl && { lwSessionControls: true, lwBranches: true }),
        ...(storyBookRpc && { storyBookSkipHidden: true }),
        ...(inspectRequests ? { requestInspector: true, requestInspectorDiff: true } : {}),
        visionBridge: Boolean(visionBridgeRpc), workshopAutoPlaytest: Boolean(hasTrialBrowserDriver),
        lwTrainer: Boolean(lwTrainerRpc), personalMemory: Boolean(personalMemoryRpc),
        ...(writingPresetsService ? { writingPresets: { runtimeIds: writingRuntimeIds } } : {}),
        ...(mediaPluginsService ? { mediaPlugins: { ...mediaPluginsService.read(), settings: true } } : {}),
        ...(sceneAudioService ? { sceneAudio: sceneAudioService.read() } : {}),
        ...(translationService ? { translation: translationService.read() } : {}) },
        ...(modelSettingsService ? { modelSettingsMethods: modelMethods.filter(method => typeof modelSettingsService[method] === 'function') } : {}),
        ...(engineConfigService ? { engineConfigMethods: engineMethods } : {}),
        ...(values.modelSlotConfiguration ? { slots: { overrides: values.modelSlotConfiguration.overrides, mainCapabilities: values.modelSlotConfiguration.mainCapabilities } } : {}),
        ...(values.modelUsage ? { usage: values.modelUsage } : {}),
        ...(values.archive ? { archive: { scope: values.archive.scope, bindingKey: values.archive.bindingKey,
          methods: archiveMethods.filter(method => typeof values.archive.service[method] === 'function'),
          capabilities: { presentation: false } } } : {}),
        ...(nativeCardEditing ? { nativeCardEditing: { instanceId: nativeCardEditing.instanceId,
          runtimeIds: ['sillytavern', 'agent-tavern'].filter(id => nativeCardEditing.service.supportsRuntime(id, 'card') === true) } } : {}),
        ...(visualState ? { customUi: { scope: visualState.getSnapshot().scope, surfaces: customUi.surfaces ?? [], actions: visualActions.declarations(),
          ...(visualCard ? { card: visualCard } : {}) } } : {}) };
    }
    if (service === 'playComposer' && playComposer) return playComposer.invoke(method, input);
    if (service === 'stageTheater' && stageTheater) return stageTheater.invoke(method, input);
    if (service === 'stCardBridge' && stCardBridge && ['read', 'provision', 'release', 'dispatch', 'events'].includes(method)) {
      const trial = workshopTrials?.ports(input);
      if (trial && !trial.cardBridge) throw hostError('ST_API_SCOPE', '卡片供应只属于当前 ST 会话');
      return (trial ? trial.cardBridge : stCardBridge).invoke(method, input);
    }
    if (service === 'stStage' && stStage && ['readEntry', 'prepareFrame', 'readWorldbook', 'writeWorldbook'].includes(method)) {
      const trial = workshopTrials?.ports(input.scope);
      const app = method === 'readEntry' || input?.appId !== undefined;
      fields(input, ['bindingId', 'scope', 'cardRevision', 'expectedRevision',
        ...(method === 'readWorldbook' ? ['name'] : method === 'writeWorldbook' ? ['name', 'command', 'entries', 'uids'] :
          app && (method !== 'prepareFrame' || input.scope?.runtimeId !== 'sillytavern') ? ['appId', 'digest'] :
          [...(app ? ['appId', 'digest'] : []), 'messageId', 'panelIndex', 'sourceEntryId'])]);
      const checkBinding = () => {
        let scope;
        try { scope = (trial?.scopeFor ?? archiveScopeFor)(input.bindingId); }
        catch (error) {
          if (error.code !== 'PLAY_ARCHIVE_RETIRED') throw error;
          throw hostError('ST_STAGE_APP_STALE', '请重新打开当前舞台');
        }
        const atDisplay = scope.runtimeId === 'agent-tavern' && ['readEntry', 'prepareFrame', 'readWorldbook'].includes(method);
        if ((!atDisplay && scope.runtimeId !== 'sillytavern') || !isDeepStrictEqual(scope, input.scope))
          throw hostError('PLAY_SCOPE_INVALID', '舞台只服务当前存档的已授权能力');
      };
      checkBinding();
      return (trial ? trial.stage : stStage)(method, input, checkBinding);
    }
    if (service === 'stPanelGeneration' && panelGeneration && ['prepare', 'generate', 'cancel', 'revoke'].includes(method)) {
      const trial = workshopTrials?.ports(input.scope);
      const checkBinding = () => {
        const scope = (trial?.scopeFor ?? archiveScopeFor)(input.bindingId);
        if (scope.runtimeId !== 'sillytavern' || !isDeepStrictEqual(scope, input.scope))
          throw hostError('PLAY_SCOPE_INVALID', '请从当前 ST 面板发起生成');
        return scope;
      };
      const scope = checkBinding();
      const invoke = () => (trial ? trial.panelGeneration : panelGeneration)(method, input, checkBinding);
      if (method !== 'generate') return invoke();
      // The panel consumes its own quote before transport reads this context, never a chat ticket.
      const modelUsageContext = playUsage(scope, input.requestId);
      return context.run({ ...context.getStore(), modelUsageContext }, invoke);
    }
    const compare = service === 'workshopPrecheck' && method === 'compare' && precheckIds.length > 0;
    if (compare || (service === 'atDryRun' && method === 'inspect' && atDryRun)) {
      fields(input, ['bindingId', 'scope', 'expectedRevision', 'text', ...(compare ? ['cardRevision'] : [])]);
      const trial = workshopTrials?.ports(input.scope);
      const currentScope = () => {
        const scope = (trial?.scopeFor ?? archiveScopeFor)(input.bindingId);
        if ((compare ? !precheckIds.includes(scope.runtimeId) : scope.runtimeId !== 'agent-tavern') || !isDeepStrictEqual(scope, input.scope))
          throw hostError('PLAY_SCOPE_INVALID', '请从当前支持的存档发起预览');
        return scope;
      };
      const scope = currentScope();
      if (typeof input.text !== 'string' || !input.text.trim() || typeof input.expectedRevision !== 'string')
        throw hostError('HOST_02_INPUT', '需要拟发送的正文与当前修订号');
      if (compare && (typeof input.cardRevision !== 'string' || !input.cardRevision.trim()))
        throw hostError('HOST_02_INPUT', '需要当前候选版本');
      const request = { scope, expectedRevision: input.expectedRevision, text: input.text };
      const owner = trial ?? playService;
      const result = compare ? await owner.workshopPrecheck[scope.runtimeId]({ ...request, cardRevision: input.cardRevision })
        : await owner.inspectAtDryRun(request);
      currentScope();
      return result;
    }
    if (service === 'requestInspector' && inspectRequests) return inspectRequests(method, input);
    if (service === 'contextInsight' && contextInsightService) {
      if (method === 'readSettings') { fields(input, []); return contextInsightService.readSettings(); }
      if (method === 'saveSettings') return contextInsightService.saveSettings(input);
      if (method === 'readSession') {
        fields(input, ['runtimeId', 'workId', 'sessionId', 'branchId', 'scene']);
        let branchId = input.branchId ?? 'main';
        if (input.runtimeId === 'agent-tavern' && input.scene === 'at' && branchId === 'main' && playService?.readSubmitContext) {
          const { runtimeId, workId, sessionId } = input;
          const target = { runtimeId, workId, sessionId };
          const owner = workshopTrials?.ports(target) ?? playService;
          const view = await owner.readSubmitContext(target);
          branchId = validatePlayMemoryScope(view.memoryScope, input).branchId;
        }
        return contextInsightService.readSessionInsight({ ...input, branchId });
      }
      if (method === 'readSevenDay') {
        fields(input, ['runtimeId']);
        const { days, totals, byScene, byRole, start, end, timezone } = contextInsightService.readSevenDaySummary(input);
        return { days, totals, byScene, byRole, timezone, windowStart: start, windowEnd: end };
      }
    }
    if (service === 'localPlugins' && localPluginsRpc && typeof method === 'string' && Object.hasOwn(localPluginsRpc,method)) return localPluginsRpc[method](input);
    if (service === 'webResearch' && webResearchRpc && Object.hasOwn(webResearchRpc, method) && ['playSearch','playFetch','verifyPlayReceipt','readSettings', 'saveSettings', 'grantWork', 'clearCache', 'testSearch'].includes(method)) return webResearchRpc[method](input);
    if (service === 'visionBridge' && visionBridgeRpc && ['readSettings', 'saveSettings', 'clearKey', 'testAnalyze'].includes(method)) return visionBridgeRpc[method](input);
    if (service === 'lwTrainer' && lwTrainerRpc && ['readSettings', 'saveSettings', 'readDifficulty', 'setDifficulty', 'readState', 'applyPatch', 'undoAudit', 'queueFateDirective'].includes(method)) return lwTrainerRpc[method](input);
    if (service === 'workshopSkills' && workshopSkills && typeof method === 'string' && Object.hasOwn(workshopSkills,method)) {
      if (method === 'proposeExtract') ownSession(input,principal);
      return workshopSkills[method](input);
    }
    if (service === 'feedback' && method === 'createPackage' && feedbackPackage) return feedbackPackage(input);
    if (service === 'personalMemory' && personalMemoryRpc && PERSONAL_MEMORY_RPC_METHODS.includes(method)) return personalMemoryRpc[method](input);
    if (service === 'storyBook' && storyBookRpc && ['preview', 'export'].includes(method)) {
      if (input.scope === undefined) return storyBookRpc[method](input);
      const { scope, expectedRevision, ...options } = input;
      fields(scope, lwScope); checkLwScope(scope);
      if (!playService?.lwSessionControl || typeof expectedRevision !== 'string' || Object.hasOwn(options, 'messages')) throw bad();
      const messages = await playService.lwSessionControl('readStoryMessages', { ...scope, expectedRevision });
      return storyBookRpc[method]({ ...options, messages });
    }
    if (service === 'cardUpgrade' && cardUpgradeRpc && CARD_UPGRADE_RPC_METHODS.includes(method)) return cardUpgradeRpc[method](input);
    if (service === 'engineConfig' && engineConfigService && engineMethods.includes(method))
      return engineConfigService[method](input);
    if (service === 'sessionManagement' && sessionMethods.includes(method) && typeof sessionManagementService?.[method] === 'function') {
      if (Object.hasOwn(input ?? {}, 'args')) {
        fields(input, ['args']);
        if (!Array.isArray(input.args) || input.args.length !== 1) throw bad();
        input = input.args[0];
      }
      const value = await sessionManagementService[method](input);
      if (['deleteMessage', 'deleteSession', 'switchBranch'].includes(method) || method === 'forkSession' && input.activate)
        stageTheater?.sessionChanged(method, input);
      return value;
    }
    if (service === 'play' && method === 'turnStateChanges') {
      if (!turnStateIds.includes(input?.scope?.runtimeId))
        throw hostError('PLAY_OPERATION_UNSUPPORTED', '当前底座不支持查看本楼变化');
      return historyRequest(method, input, archiveScopeFor, playService, turnStateIds);
    }
    if (service === 'play' && ['branchTree', 'historyPage'].includes(method)) {
      if (input?.scope?.runtimeId === 'cooperative-rp-runtime' && lwnHistoryScopeFor && playService?.readLwnHistory)
        return historyRequest(method, input, lwnHistoryScopeFor, playService, historyIds);
      if (archiveScopeFor && playService?.readHistory)
        return historyRequest(method, input, archiveScopeFor, playService, historyIds);
    }
    if (service === 'play' && archiveScopeFor && playService?.stSwipeHistory && ['listStSwipes', 'forkStSwipe'].includes(method)) {
      fields(input, ['bindingId', 'scope', 'cardRevision', 'expectedRevision', 'messageId',
        ...(method === 'forkStSwipe' ? ['swipeId', 'requestId'] : [])]);
      const checkBinding = () => {
        const current = archiveScopeFor(input.bindingId);
        if (current.runtimeId !== 'sillytavern' || !isDeepStrictEqual(current, input.scope))
          throw hostError('PLAY_SCOPE_INVALID', '只可读取当前 ST 存档的已提交候选');
      };
      checkBinding();
      return playService.stSwipeHistory(method, input, checkBinding);
    }
    if (service === 'play' && method === 'playWorldbook' && playService?.playWorldbook) {
      validateWorldbookQuery(input);
      return (workshopTrials?.ports(input.scope) ?? playService).playWorldbook(input);
    }
    if (service === 'play' && method === 'playBoundWorldbook' && playService?.playBoundWorldbook) {
      fields(input, ['scope', 'cardRevision', 'name']);
      const scopeKeys = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
      fields(input.scope, scopeKeys);
      if (![...scopeKeys.map(key => input.scope[key]), input.cardRevision, input.name].every(row => typeof row === 'string' && row.length)) throw bad();
      return (workshopTrials?.ports(input.scope) ?? playService).playBoundWorldbook(input);
    }
    if (service === 'play' && playService?.lwSessionControl && ['listBranches', 'switchBranch'].includes(method)) {
      checkLwScope(input);
      fields(input, method === 'listBranches' ? lwScope : [...lwScope, 'expectedRevision', 'targetBranchId']);
      if (method === 'listBranches') return playService.lwSessionControl(method, input);
      if (typeof input.expectedRevision !== 'string' || typeof input.targetBranchId !== 'string' || !input.targetBranchId.trim()) throw bad();
      // Cover model selection and vision preparation, before the adapter owns the turn.
      const slot = submitKey(input, null);
      if (submissions.has(slot)) throw hostError('TURN_BUSY', '该存档已有请求在处理');
      submissions.set(slot, null);
      try {
        const view = await playService.lwSessionControl(method, input);
        return await installedPlay.projectSnapshot(view, input);
      } finally { submissions.delete(slot); }
    }
    if (service === 'play' && playService?.lwSessionControl &&
        ['getActorModelOverrides', 'setActorModelOverrides', 'setTurnHiddenFromContext'].includes(method)) {
      const extra = method === 'getActorModelOverrides' ? [] : method === 'setActorModelOverrides'
        ? ['expectedRevision', 'actorModelOverrides'] : ['expectedRevision', 'turnNumber', 'turnId', 'hiddenFromContext'];
      fields(input, [...lwScope, ...extra]); checkLwScope(input);
      if (extra.length && typeof input.expectedRevision !== 'string') throw bad();
      return playService.lwSessionControl(method, input);
    }
    if (service === 'play' && ['getNarrationMode', 'setNarrationMode'].includes(method) && playService?.narrationMode) {
      const scope = ['runtimeId', 'workId', 'sessionId', 'branchId', 'openingId'];
      const write = method === 'setNarrationMode';
      fields(input, write ? [...scope, 'narrationMode'] : scope);
      if (scope.some(k => typeof input[k] !== 'string' || !input[k].trim()) || (write && !Object.hasOwn(input, 'narrationMode'))) throw bad();
      return playService.narrationMode(input);
    }
    if (service==='play' && ['readStScriptGrants','decideStScriptGrant','readStScriptResult'].includes(method) && playService?.scriptOperation) {
      const scope = ['runtimeId','workId','sessionId','branchId'];
      const decide = method==='decideStScriptGrant';
      fields(input,[...scope,...(decide ? ['card','capability','allow','grantVersion','terms','confirmation'] :
        method==='readStScriptResult' ? ['requestId'] : [])]);
      if (input.runtimeId!=='sillytavern' || scope.some(k=>typeof input[k]!=='string' || !input[k].trim()) ||
          method==='readStScriptResult' && (typeof input.requestId!=='string' || !input.requestId.trim())) throw bad();
      return (workshopTrials?.ports(input) ?? playService).scriptOperation(method,input);
    }
    if (service === 'play' && ['readStRollPoolGrant', 'decideStRollPoolGrant'].includes(method) && playService?.[method]) {
      const decide = method === 'decideStRollPoolGrant';
      const scope = ['runtimeId', 'workId', 'sessionId', 'branchId'];
      fields(input, [...scope, ...(decide ? ['card', 'capability', 'allow', 'version', 'confirmation'] : [])]);
      if (input.runtimeId !== 'sillytavern' || scope.some(k => typeof input[k] !== 'string' || !input[k]) ||
          decide && (typeof input.allow !== 'boolean' || input.version !== (input.allow ? 1 : null))) throw bad();
      return (workshopTrials?.ports(input) ?? playService)[method](input);
    }
    if (service === 'play' && ['readStMvuGrant', 'decideStMvuGrant'].includes(method) && playService?.[method]) {
      const decide = method === 'decideStMvuGrant';
      fields(input, ['runtimeId', 'workId', ...(decide ? ['card', 'capability', 'allow', 'version', 'confirmation'] : [])]);
      if (input.runtimeId !== 'sillytavern' || typeof input.workId !== 'string' || !input.workId ||
          decide && (typeof input.allow !== 'boolean' || (input.allow ? ![1, 2].includes(input.version) : input.version !== null))) throw bad();
      return (workshopTrials?.ports(input) ?? playService)[method](input);
    }
    if (service === 'play' && method === 'playProgress' && playService?.playProgress) {
      const scope = ['runtimeId', 'workId', 'sessionId', 'branchId', 'requestId'];
      if (input.runtimeId === 'cooperative-rp-runtime') scope.push(input.protocol === 'lwn/v1' ? 'protocol' : 'openingId');
      fields(input, [...scope, 'version']);
      if (scope.some(k => typeof input[k] !== 'string' || !input[k]) || !Number.isSafeInteger(input.version) || input.version < -1) throw bad();
      return (workshopTrials?.ports(input) ?? playService).playProgress(input);
    }
    if (service === 'play' && method === 'validateAttachments') {
      fields(input, ['attachments', 'modelInfo'], 'PLAY_VISION_INPUT');
      return playVision.normalizeAttachments(input);
    }
    if (service === 'originalCardWorkshop' && ['read', 'export', 'save', 'readContents', 'saveContents', 'undoContents', 'inspectCard', 'readBlock', 'previewCard', 'writeBlocks', 'undoBlocks'].includes(method) && typeof bridge.originalCardWorkshop?.[method] === 'function') {
      const result = await bridge.originalCardWorkshop[method](input);
      return method === 'previewCard' && translationService ? translationService.projectPreview(result) : result;
    }
    if (service === 'sceneAudio' && sceneAudioService && ['read', 'setFlag', 'library', 'select', 'asset', 'importTrack', 'readSettings', 'saveSettings'].includes(method)) {
      if (['read', 'library', 'readSettings'].includes(method)) fields(input, []);
      if (method === 'select') {
        assertDistributionRuntime(input?.runtimeId);
        const trial = workshopTrials?.ports(input);
        if (trial) {
          // Bind once. Do not re-enter the projected playRead (which could
          // translate again) or fall through to a normal save after close.
          const assertTrial = () => {
            if (workshopTrials.ports(input) !== trial)
              throw hostError('WORKSHOP_TRIAL_SCOPE', '试玩已关闭，请从当前试玩重新选曲。');
          };
          return sceneAudioService.select(input, {
            playlistSource: trial.playlistSource,
            async readScene(binding) {
              assertTrial();
              const view = await trial.readResourceView(binding);
              assertTrial();
              return view;
            },
          });
        }
      }
      return sceneAudioService[method](input);
    }
    if (service === 'translation' && translationService && ['read', 'setFlag', 'readSettings', 'saveProvider', 'clearKey', 'saveOptions', 'translateText', 'clearCache'].includes(method)) {
      if (['read', 'clearCache'].includes(method)) fields(input, []);
      return translationService[method](input);
    }
    if (service === 'mediaPlugins' && mediaPluginsService && ['read', 'setFlag', 'generate', 'layout', 'place', 'readSettings', 'saveProvider', 'saveNovelAiPreset', 'saveImagePromptOptions', 'clearKey', 'preview'].includes(method)) {
      if (method === 'read') fields(input, []);
      if (['generate', 'layout', 'place'].includes(method)) {
        assertDistributionRuntime(input?.runtimeId);
        return mediaPluginsService[method](input, mediaReader?.bind());
      }
      return mediaPluginsService[method](input);
    }
    if (service === 'writingPresets' && writingPresetsService) {
      const allowed = { list: [], save: ['entry'], setPlayer: ['presetId'], read: ['scope', 'workId', 'sessionId'], selectSession: ['scope', 'workId', 'sessionId', 'presetId', 'inherit'] };
      if (!Object.hasOwn(allowed, method)) throw bad();
      fields(input, allowed[method]);
      if (['read', 'selectSession'].includes(method)) {
        if (!writingRuntimeIds.includes(input.scope?.runtimeId)) throw hostError('WRITING_PRESET_UNSUPPORTED', '当前运行端口未接入本档写作预设');
        // Older AT-only stores do not verify scope themselves. Never probe an LW save through playRead.
        if (legacyWriting) {
          const runtimeId = input.scope.runtimeId;
          const snapshot = await playService.playRead({ runtimeId, workId: input.workId, sessionId: input.sessionId });
          const scope = validatePlayMemoryScope(snapshot.memoryScope, { ...input, runtimeId });
          if (Object.keys(scope).some(key => scope[key] !== input.scope[key])) throw bad('预设选择不属于当前会话');
        }
      }
      return writingPresetsService[method](input);
    }
    if (service === 'slots' && bridge.modelSlotConfiguration) {
      if (method === 'read') { fields(input, []); return bridge.modelSlotConfiguration.read(); }
      if (method === 'save') { fields(input, ['overrides']); return bridge.modelSlotConfiguration.saveOverrides(input.overrides); }
    }
    if (service === 'usage' && method === 'read' && bridge.modelUsage) { fields(input, []); const current = readUsageContext?.() ?? usageContext; return bridge.modelUsage.query({ scope: current.usageScope, ...(current.roundId === undefined ? {} : { roundId: current.roundId }) }); }
    if (service === 'memory' && memoryRpc) {
      if (input.domain === 'personal' && personalMemoryRpc) {
        const scope = archiveScopeFor(input.bindingId);
        memoryRpc('describe', { bindingId: input.bindingId });
        return managementView(method, input, scope, personalMemoryRpc);
      }
      if (input.domain && input.domain !== 'story') throw bad('请从工坊管理创作备忘');
      const { domain, ...story } = input;
      return memoryRpc(method, story);
    }
    if (service === 'archive' && (method === 'auditArchive' || archiveMethods.includes(method)) && bridge.archive) {
      fields(input, ['args', 'bindingId']); if (!Array.isArray(input.args) || input.args.length > 3) throw bad();
      if (method === 'auditArchive' && (!input.bindingId || input.args.length !== 1)) throw bad('校勘需要当前档案绑定和一次明确选择');
      if (['archiveDiaries','undoDiaryArchive'].includes(method) && input.bindingId === undefined) throw bad('日记整理需要当前玩家档案绑定');
      if (['deduplicateArchive','listDeduplications','undoDeduplication'].includes(method) && input.bindingId === undefined) throw bad('记忆去重整理需要当前玩家档案绑定');
      if (['exportMemories','importMemories'].includes(method) && input.bindingId === undefined) throw bad('记忆导出／导入需要当前玩家档案绑定');
      if (input.bindingId !== undefined && !archiveServiceFor) throw bad('本实例没有可用的当前档案');
      const service = input.bindingId === undefined ? bridge.archive.browserBinding.service : await archiveServiceFor(input.bindingId);
      return service[method](...input.args);
    }
    if (service === 'agents' && bridge.conversationAgents) {
      if (method === 'readEditChats' && bridgeConfig.conversationAgents?.editChats)
        return bridge.conversationAgents.readEditChats(input);
      if (input.editChat !== undefined && input.sessionId === undefined && bridgeConfig.conversationAgents?.editChats?.interactionFile &&
          ['listInteractions', 'submitInteractionAnswer', 'cancelInteraction'].includes(method))
        return bridge.conversationAgents[method](input);
      if (method === 'open') {
        const result = await bridge.conversationAgents.open(input);
        sessions.set(result.sessionId, { principal, projectOwned: false });
        return result;
      }
      const session = ownSession(input, principal);
      if (method === 'readReviewCopy') {
        return bridge.conversationAgents.readReviewCopy(input);
      }
      if (method === 'recoverEditReview' && bridgeConfig.conversationAgents?.editReviewCopies)
        return bridge.conversationAgents.recoverEditReview(input);
      if (method === 'close' && session.projectOwned)
        throw hostError('CREATOR_PROJECT_SESSION_ACTIVE', '工坊项目仍在使用这个会话。离开页面即可保留项目；如需中断本轮，请停止生成。');
      if (method === 'approve') {
        fields(input, ['sessionId', 'proposalId', 'includeDraft', 'worldbookReduction']);
        const { includeDraft = true, ...target } = input;
        if (typeof includeDraft !== 'boolean') throw bad();
        dependency(assertAgentApproval, '原显式提案按钮认证');
        if (await assertAgentApproval({ request, principal, ...target }) !== true) throw hostError('AGENT_APPROVAL_REQUIRED', '原用户尚未确认本提案');
        const approval = await bridge.agentOwner.issueApproval(target);
        const result = await bridge.conversationAgents.approve({ sessionId:target.sessionId, proposalId:target.proposalId, ...approval });
        if (result.extraction || !includeDraft) return result;
        return { ...result, draft: await bridge.conversationAgents.readDraft({ sessionId: target.sessionId }) };
      }
      if (['run', 'readRun', 'stopRun', 'close', 'pendingProposals', 'setPermission', 'readDraft', 'readEditState', 'undoEdit', 'reject',
        'selectWorldbookEntries',
        'listInteractions', 'submitInteractionAnswer', 'cancelInteraction', 'readHarnessState',
        'listMilestones', 'saveMilestone', 'requestMilestoneRollback'].includes(method)) {
        const result = await (method === 'run' ? runManualAgent(input) : bridge.conversationAgents[method](input));
        if (method === 'close') sessions.delete(input.sessionId);
        if (method === 'run') {
          const pending = await bridge.conversationAgents.pendingProposals({ sessionId: input.sessionId,
            ...(input.proposalView !== undefined && { proposalView: input.proposalView }) });
          return { ...result, ...pending };
        }
        return result;
      }
    }
    if (service === 'nativeCardEditing' && ['read', 'save'].includes(method) && nativeCardEditing) {
      const scope = method === 'read' ? input : input?.scope;
      if (scope?.instanceId !== nativeCardEditing.instanceId || nativeCardEditing.service.supportsRuntime(scope?.runtimeId, scope?.kind) !== true)
        throw hostError('NATIVE_EDIT_SCOPE', '编辑范围不属于当前实例或已接入的卡片底座');
      return nativeCardEditing.service[method](input);
    }
    // 发送在选模或识图时，专属宿主还没有 active，不能让同档先切支或关闭。
    if (input?.runtimeId === 'cooperative-rp-runtime' && input.sessionId
      && ((service === 'play' && (method === 'playFork' || method === 'playClose'
        || (method === 'playOpen' && input.branchId !== undefined)))
        || (service === 'library' && method === 'close'))
      && submissions.has(submitKey(input, null))) throw hostError('TURN_BUSY', '该存档已有请求在处理');
    if (service === 'library' && libraryMethods.includes(method) && typeof libraryService?.[method] === 'function') {
      const result = await libraryService[method](input);
      if (method === 'close' && result?.status === 'closed') retirePlayArchive?.(input);
      return result;
    }
    if (service === 'play' && PLAY_METHODS.includes(method) && typeof playService?.[method] === 'function')
      return installedPlay.run(method, input);
    if (service === 'modelDefault' && ['readDefault', 'saveDefault', 'applyDefault'].includes(method) && typeof modelDefaultApplication?.[method] === 'function') {
      fields(input, method === 'readDefault' ? [] : method === 'saveDefault' ? ['selection', 'expectedRevision'] : ['expectedRevision']);
      const result = await modelDefaultApplication[method](input);
      return result?.ok === true ? { ok: true, value: projectModelDefaultState(result.value) } : { ok: false, error: publicError(result?.error), ...(result?.unknown ? { unknown: true } : {}) };
    }
    if (service === 'modelSettings' && modelMethods.includes(method) && typeof modelSettingsService?.[method] === 'function') {
      if (Object.hasOwn(input ?? {}, 'args')) {
        fields(input, ['args']); if (!Array.isArray(input.args)) throw bad();
        return modelSettingsService[method](...input.args);
      }
      if (method === 'probeCapability' || method === 'renameProvider' || modelObjectMethods.includes(method)) return modelSettingsService[method](input);
      if (method === 'diagnoseSaved') return modelSettingsService.diagnoseSaved(typeof input === 'string' ? input : input?.providerId);
      if (['read', 'readCatalog'].includes(method)) { fields(input, []); return modelSettingsService[method](); }
      throw bad();
    }
    if (service === 'uiPrefs' && uiPrefsService && ['read', 'save', 'readPersonas', 'savePersonas'].includes(method)) {
      if (method === 'read') { fields(input, []); return uiPrefsService.read(); }
      if (method === 'readPersonas') { fields(input, [], 'PERSONAS_INPUT'); return uiPrefsService.readPersonas(); }
      if (method === 'savePersonas') return uiPrefsService.savePersonas(input);
      return uiPrefsService.save(input);
    }
    if (service === 'customUi' && visualState) {
      if (method === 'read') { fields(input, []); await visualState.connect(); const snapshot = visualState.getSnapshot(); return { revision: snapshot.revision, state: snapshot.values }; }
      if (method === 'action') return visualChannels ? visualChannels.variables.invoke(input) : visualActions.invoke(input);
      if (method === 'close') { fields(input, []); await visualChannels?.close(); await visualActions.retire(); visualState.dispose(); return { closed: true }; }
    }
    throw bad('当前宿主未部署此能力');
  };
  const handler = (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (![RPH_02_ENDPOINT, RPH_02_ENDPOINT + '/events'].includes(path)) return false;
    // Enter the accepted ledger before reading body or authenticating asynchronous owners.
    const task = Promise.resolve().then(async () => {
      try {
        if (closing) throw hostError('HOST_02_RETIRED', '0.2 宿主正在关闭');
        const principal = await assertRequest(request);
        if (!principal || typeof principal !== 'object') throw hostError('HOST_02_ACCESS', '原认证连接未供应');
        const origin = request.headers.origin;
        if (origin && new URL(origin).host !== request.headers.host) throw hostError('HOST_02_ACCESS', '拒绝跨源请求');
        if (closing) throw hostError('HOST_02_RETIRED', '0.2 宿主正在关闭');
        if (path.endsWith('/events')) {
          if (request.method !== 'GET' || !visualState) throw bad();
          response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); response.flushHeaders();
          const send = snapshot => response.write(`data: ${JSON.stringify({ revision: snapshot.revision, state: snapshot.values })}\n\n`);
          const unsubscribe = visualState.subscribe(send); streams.add(response);
          response.once('close', () => { unsubscribe(); streams.delete(response); });
          await visualState.connect(); send(visualState.getSnapshot()); return;
        }
        if (request.method !== 'POST' || !/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) throw bad();
        const chunks = []; let size = 0;
        for await (const chunk of request) { size += chunk.length; if (size > 64 * 1024 * 1024) throw bad('请求过大'); chunks.push(chunk); }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')); fields(body, ['instanceId', 'service', 'method', 'input']);
        if (body.instanceId !== instanceId) throw hostError('HOST_02_ACCESS', '实例已经切换');
        if (closing) throw hostError('HOST_02_RETIRED', '0.2 宿主正在关闭');
        const perform = () => invoke(body.service, body.method, body.input, request, principal);
        const track = body.service === 'play' && ['submit','playSubmit','playAction'].includes(body.method);
        const archiveRequest = body.service === 'play' || (body.service === 'library' && body.method === 'close')
          ? beginPlayProjection?.(body.method) : undefined;
        const value = await context.run({ response, principal, request, archiveRequest }, () =>
          track ? withModelInvocation(body.input?.runtimeId, perform) : perform());
        if (!response.writableEnded) { response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          // These adapters return public DTOs. Do not strip literal story/card text or complete archives a second time.
          response.end(JSON.stringify({ ok: true, value })); }
      } catch (error) {
        try {
          diagnose(onDiagnostic, error);
          if (!response.writableEnded && !response.destroyed) { response.writeHead(400, { 'content-type': 'application/json' }); response.end(JSON.stringify({ ok: false, error: publicError(error) })); }
        } catch {
          if (!response.writableEnded && !response.destroyed) {
            try { response.writeHead(500, { 'content-type': 'application/json' }); response.end(JSON.stringify({ ok: false, error: { code: 'RPH_02_OWNER_FAILED', message: unconfirmedMessage } })); } catch {}
          }
        }
      }
    }).catch(() => {});
    accepted.add(task); void task.finally(() => accepted.delete(task)).catch(() => {}); return task;
  };
  return Object.freeze({ bridge, handler,
    candidateTrial(method, input, principal) {
      const session = ownSession(input, principal);
      if (closing || session.projectOwned) throw hostError('AGENT_SESSION_INVALID', '请使用当前连接的已有作品改卡会话。');
      return bridge.agentOwner.candidateTrial(method, input);
    },
    bindTrialPlay(owner, project, signal) {
      const { run } = createPlayOperations(owner, project, () => signal);
      return (method, input) => {
        if (closing) throw hostError('HOST_02_RETIRED', '试玩已关闭');
        assertDistributionRuntime(input.runtimeId);
        if (!['playOpen', 'playRead', 'playSubmit', 'playAction', 'playCancel'].includes(method)) throw bad();
        // Player submissions bind their meter on the request store. A nested
        // trial must not replace the author's scope for the next model step.
        return context.run({ ...context.getStore() }, () => withModelInvocation(input.runtimeId, () => run(method, input)));
      };
    },
    registerAgentSession(sessionId, principal) {
      // Workbench sessions are closed and unregistered together by the project.
      if (typeof sessionId === 'string' && sessionId && principal) sessions.set(sessionId, { principal, projectOwned: true });
    },
    unregisterAgentSession(sessionId) {
      if (typeof sessionId === 'string' && sessionId) sessions.delete(sessionId);
    },
    bootstrap: Object.freeze({ endpoint: RPH_02_ENDPOINT, instanceId }),
    status: () => ({ closing, retired, pending: accepted.size, subscriptions: streams.size }),
    retire() {
      closing = true;
      mediaPluginsService?.close();
      for (const stream of streams) stream.end();
      if (retiring) return retiring;
      translationService?.close();
      retiring = (async () => {
        const results = await Promise.allSettled([Promise.resolve().then(() => bridge.retire()),
          ...(sceneAudioService ? [sceneAudioService.close()] : []),
          ...(visualActions ? [visualActions.retire()] : []), ...(visualChannels ? [visualChannels.close()] : []), ...accepted]);
        const failure = results.find(row => row.status === 'rejected'); if (failure) throw failure.reason;
        visualState?.dispose(); sessions.clear(); retired = true;
      })();
      void retiring.finally(() => { retiring = undefined; }).catch(() => {}); return retiring;
    },
  });
}

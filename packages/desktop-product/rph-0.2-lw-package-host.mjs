import { historyHead, historyPage, historyTree, wrongHistory, staleHistory } from './play-history.mjs';
import { inspectPublication, requirePublication } from './publication-check.mjs';
import * as fs from 'node:fs/promises';
import { existsSync, readdirSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  listBuiltinLwStandardPackages,
  createDesktopTeamBackendAdapter,
  createLwPackageHostAdapter,
  lwPackageDbFilename,
  resolvePresetFromConfig,
} from '../cooperative-rp-runtime/work-package/desktop-host-adapter.mjs';
import { narratorPreview } from '../cooperative-rp-runtime/work-package/narrator-output.mjs';
import { readTeamSaveSummary } from '../cooperative-rp-runtime/team-engine/store.mjs';
import { createRoleDispatch } from '../cooperative-rp-runtime/team-engine/dispatch.mjs';
import { DEFAULT_LW_TUNING } from '../cooperative-rp-runtime/team-engine/presets.mjs';
import { mountAnchor, restoreAnchor } from '../cooperative-rp-runtime/team-engine/multi-anchor.mjs';
import { apocalypseAnchors } from '../cooperative-rp-runtime/team-engine/apocalypse-anchors.mjs';
import { compileLwWork, loadLwWorkPackage } from '../cooperative-rp-runtime/work-package/schema.mjs';
import { lintLwWork } from '../cooperative-rp-runtime/work-package/linter.mjs';
import { validateAnchorPackage, bindInstalledAnchors, materializeWorkAnchor } from '../cooperative-rp-runtime/work-package/installed-anchors.mjs';
import { inspectRphPackage, installRphPackage, packRphPackage } from '../cooperative-rp-runtime/work-package/rph-package-container.mjs';
import { createStageSession, describeStage, supportsAnchorStage } from '../cooperative-rp-runtime/work-package/stage-session.mjs';
import { createEngineConfigService } from './rph-0.2-engine-config-service.mjs';
import { checkedPath, createFileModelDefault } from './rph-0.2-real-host-files.mjs';
import { createAtomicJsonFile, hostError } from './batch1-02-host-support.mjs';
import { openMemoryService, syncPeopleMetRoster } from '../memory-service/index.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { createModelSlotConfigurationHost } from './batch1-02-model-host.mjs';
import { resolveLivingWorldModelRoute } from '../client/runtime-shell/model-slot-inheritance.mjs';
import { modelStructuredOutputSupport, livingWorldReasoning } from './model-output-capabilities.mjs';

import { randomUUID } from 'node:crypto';
import { playerOptionsRequest } from '../agent-tavern-runtime/settlement-request.mjs';
import { validateOptions } from '../agent-tavern-runtime/store.mjs';

const turnModelSelection = new AsyncLocalStorage();
const validTemperature = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 5 ? value : undefined;
const tokenEqual = (a, b) => typeof a === 'string' && typeof b === 'string'
  && Buffer.byteLength(a) === Buffer.byteLength(b)
  && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const LW_PACKAGE_ACTIONS = Object.freeze([
  Object.freeze({ actionId: 'message:retry-stage', label: '重试场记' }),
  Object.freeze({ actionId: 'message:rewrite', label: '重写正文' }),
  Object.freeze({ actionId: 'lw:saveUiState', label: '保存面板状态' }),
  Object.freeze({ actionId: 'lw:runImmediateAction', label: '执行即时面板动作' }),
  Object.freeze({ actionId: 'lw:triggerAction', label: '触发面板动作' }),
  Object.freeze({ actionId: 'lw:commitTurn', label: '提交面板回合' }),
  Object.freeze({ actionId: 'lw:llmAssist', label: '面板辅助模型调用' }),
  Object.freeze({ actionId: 'lw:llmCancel', label: '取消面板辅助调用' }),
  Object.freeze({ actionId: 'lw:switchOpening', label: '切换开局' }),
  Object.freeze({ actionId: 'lw:rebirth', label: '轮回重置' }),
]);

function safeSegment(raw, fallback = 'main') {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

/**
 * 桌面端 Living-World 标准作品包（lw-work/v1）宿主适配器。
 * - 只包装 packages/cooperative-rp-runtime/work-package/desktop-host-adapter.mjs，不修改运行时核心。
 * - 统一管理内置标准作品目录、按 (workId, sessionId) 隔离的适配器实例、主模型桥接与 lwPresets 热读取。
 */
function buildCatalogEntryFromWorkJson(workJsonPath) {
  const compiled = compileLwWork(workJsonPath);
  const lint = lintLwWork(compiled);
  const primaryTpl = compiled.ui?.templates?.[0] ?? null;
  const workDir = dirname(workJsonPath);
  const stage = describeStage(workJsonPath, compiled.ui);
  return {
    ...(stage && { stage, packageRevision: `local:${compiled.manifest.version}` }),
    key: compiled.manifest.id,
    workId: compiled.manifest.id,
    title: compiled.manifest.title,
    version: compiled.manifest.version,
    summary: compiled.manifest.summary,
    tags: [...(compiled.manifest.tags ?? [])],
    runtimeId: 'cooperative-rp-runtime',
    protocol: compiled.format,
    workJsonPath,
    uiRootDir: join(workDir, 'ui'),
    defaultPresetId: 'lw-balanced',
    openings: compiled.openings.map(o => ({ id: o.id, label: o.label })),
    openingCount: compiled.openings.length,
    uiPlacement: primaryTpl?.placement ?? 'none',
    uiMode: primaryTpl?.entryFile ? 'entryFile' : (primaryTpl ? 'srcdoc' : 'none'),
    uiTitle: primaryTpl?.title ?? null,
    lintOk: lint.ok,
    lintErrors: lint.errors.length,
    lintWarnings: lint.warnings.length,
  };
}

export function createLwPackageHost02({
  dataRoot,
  modelConfigRoot = dataRoot,
  isolateNovelTrial = false,
  workspaceId = 'desktop02',
  model = null,
  teamBackend = null,
  packages = null,
  lwAnchorApproval,
  engineConfigService = null,
  writingPresets = null,
} = {}) {
  const catalog = Array.isArray(packages)
    ? packages.map(pkg => pkg.openings && pkg.uiPlacement !== 'stage' && pkg.sdkVersion !== 2 ? pkg : { ...buildCatalogEntryFromWorkJson(pkg.workJsonPath), ...pkg })
    : listBuiltinLwStandardPackages();
  // 仅把随内置作品交付的选择表授予该目录条目，编辑副本不能靠同名接管。
  const anchorPlans = new WeakMap(), installedPlans = new WeakMap();
  const approval = lwAnchorApproval && structuredClone(lwAnchorApproval);
  const pendingAnchors = [];
  let switching;
  if (!isolateNovelTrial && !packages) {
    const original = catalog.find(row => row.workId === apocalypseAnchors.workId && row.version === apocalypseAnchors.version);
    if (original) anchorPlans.set(original, apocalypseAnchors);
  }
  function listAnchors({ workId }) {
    assertOpen();
    const pkg = requirePackage(workId), plan = anchorPlans.get(pkg);
    if (installedPlans.has(pkg)) return installedPlans.get(pkg).listAnchors();
    if (!plan) return [];
    const { raw } = loadLwWorkPackage(pkg.workJsonPath);
    const names = new Map(raw.characters.fixed.map(row => [row.id, row.name]));
    return plan.anchors.map(({ id, historyId, label, openingId, openingMinuteOfDay, external, seats }) => ({
      anchorId: id, historyId, label, openingId, openingMinuteOfDay,
      roles: [{ actorId: null, name: external.name }, ...seats.map(({ id }) => ({ actorId: id, name: names.get(id) }))],
    }));
  }
  const libraryIssues = [];
  const byWorkId = new Map(catalog.map(pkg => [pkg.workId, pkg]));
  if (dataRoot && !Array.isArray(packages)) {
    const editableRoot = join(dataRoot, 'workshop', 'editable');
    if (existsSync(editableRoot)) {
      for (const entry of readdirSync(editableRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const workJsonPath = join(editableRoot, entry.name, 'work.json');
        if (!existsSync(workJsonPath)) continue;
        try {
          const item = buildCatalogEntryFromWorkJson(workJsonPath);
          if (item.workId !== entry.name || catalog.some(row => row.workId.toLowerCase() === item.workId.toLowerCase())) {
            throw hostError('LW_WORK_CONFLICT', '编辑稿与已有作品身份冲突');
          }
          catalog.push(item);
          byWorkId.set(item.workId, item);
        } catch (error) {
          if (error.code === 'LW_WORK_CONFLICT') libraryIssues.push({ workId: entry.name, code: error.code });
        }
      }
    }
  }
  const adapters = new Map();
  const previews = new WeakMap();
  const persistent = !isolateNovelTrial && dataRoot && dataRoot !== ':memory:';
  const library = persistent && resolve(dataRoot, 'native', 'lw-library');
  const stages = new Map();
  const mounts = new WeakMap();
  function refreshAfterRecording(adapter, result) {
    const mounted = mounts.get(adapter);
    if (!mounted || !result.chronicler?.then) return;
    // refresh 自查当前挂载代次。场记在前景提交之后完成，不阻塞下一回合。
    result.chronicler.then(mounted.refresh, mounted.refresh).catch(() => mounted.close());
  }
  let installing = false, editing = false;
  function isEditable(workId, workFile) {
    const item = byWorkId.get(workId);
    return Boolean(item && !item.installed && item.workJsonPath === workFile &&
      workFile === join(dataRoot, 'workshop', 'editable', workId, 'work.json'));
  }
  async function withEditableWrite({ workId, workFile, update, pkg }, commit) {
    assertOpen();
    if (installing || editing) throw Object.assign(hostError('LW_INSTALL_BUSY', '作品库正在写入'), { beforeWrite: true });
    try {
      if (update) {
        if (!isEditable(workId, workFile)) throw hostError('LW_WORK_CONFLICT', '只能修改已有编辑稿');
        describeStage(workFile, compileLwWork(pkg).ui);
      } else validateNewWork({ workId, lintOk: true });
    } catch (error) { throw Object.assign(error, { beforeWrite: true }); }
    editing = true;
    try { return await commit(); } finally { editing = false; }
  }
  function validateNewWork(item) {
    const name = safeSegment(item.workId).toLowerCase();
    if (!item.lintOk || !/^[\p{L}\p{N}_~-][\p{L}\p{N}_.~-]*$/u.test(item.workId) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) {
      throw hostError('LW_WORK_INVALID', '作品标识或作品内容未通过检查');
    }
    if (catalog.some(row => safeSegment(row.workId).toLowerCase() === name)) {
      throw hostError('LW_WORK_CONFLICT', '此作品或同名存档目录已存在，不能覆盖');
    }
  }
  function validateInstall(item, revision) {
    const current = byWorkId.get(item.workId);
    if (approval?.profile === 'dossier-4' && approval.packageRevision === revision && anchorPlans.has(current)) {
      if (!item.lintOk) throw hostError('LW_WORK_INVALID', '发行包未通过作品检查');
      if ([...adapters.keys()].some(key => key.startsWith(`${item.workId}:`)))
        throw hostError('LW_INSTALL_BUSY', '请先关闭该作品的所有存档再切换发行版');
      return current;
    }
    validateNewWork(item);
  }
  function bind(directory, packageRevision) {
    return bindInstalledAnchors({ directory, packageRevision,
      approval: approval?.packageRevision === packageRevision ? approval : undefined });
  }
  function publish(item, directory, packageRevision, port, replaced) {
    const pkg = { ...item, installed: true, packageRevision, workJsonPath: join(directory, 'work.json'), uiRootDir: join(directory, 'ui') };
    if (port) {
      // Validation ran in the staging tree. Only the root paths change on atomic rename.
      pkg.stage = port.pkg.stage;
      if (pkg.stage?.anchorStage) pkg.stage.anchorStage.root = pkg.uiRootDir;
      pkg.legacyCollectionRevision = port.pkg.legacyCollectionRevision;
      installedPlans.set(pkg, port);
    }
    if (replaced) catalog[catalog.indexOf(replaced)] = pkg;
    else catalog.push(pkg);
    byWorkId.set(pkg.workId, pkg);
    return { workId: pkg.workId, title: pkg.title, packageRevision };
  }
  if (library && existsSync(library)) {
    if (lstatSync(library).isSymbolicLink() || lstatSync(dirname(library)).isSymbolicLink()) throw hostError('LW_WORK_INVALID', '作品库目录无效');
    for (const entry of readdirSync(library, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
      const directory = join(library, entry.name);
      try {
        const file = join(directory, 'work.json');
        if (!lstatSync(file).isFile()) throw hostError('LW_WORK_INVALID', '缺少作品入口');
        const item = buildCatalogEntryFromWorkJson(file);
        if (loadLwWorkPackage(file).raw.anchorPlan || approval?.packageRevision === entry.name) {
          pendingAnchors.push({ revision:entry.name, async load() {
            const replaced = validateInstall(item, entry.name);
            const port = await bind(directory, entry.name);
            publish(item, directory, entry.name, port, replaced);
          } });
        } else {
          validateNewWork(item);
          publish(item, directory, entry.name);
        }
      } catch (error) {
        // A damaged local edition must not prevent the built-in shelf opening.
        libraryIssues.push({ packageRevision: entry.name, code: error.code ?? 'LW_WORK_INVALID' });
      }
    }
  }
  const ready = (async () => {
    for (const {revision, load} of pendingAnchors) {
      try { await load(); }
      catch (error) { libraryIssues.push({ packageRevision:revision, code:error.code ?? 'LW_WORK_INVALID' }); }
    }
    pendingAnchors.length = 0;
  })();
  function inspectPackage(source) {
    assertOpen();
    return inspectRphPackage(source);
  }
  async function installPackage(source, { expectedRevision } = {}) {
    assertOpen();
    if (!library) throw hostError('LW_LIBRARY_UNAVAILABLE', '安装作品需要持久化作品库');
    if (installing || editing) throw hostError('LW_INSTALL_BUSY', '请等当前作品安装完成');
    installing = true;
    try {
      await fs.mkdir(await checkedPath(library), { recursive: true });
      await ready;
      let item, port, replaced;
      const installed = await installRphPackage(source, { root: library, expectedRevision, async validate(directory) {
        assertOpen();
        item = buildCatalogEntryFromWorkJson(join(directory, 'work.json'));
        replaced = validateInstall(item, expectedRevision);
        if (replaced) switching = item.workId;
        validateAnchorPackage(directory);
        port = await bind(directory, expectedRevision);
        for (const { id } of item.openings.slice(1)) {
          const compiled = compileLwWork(item.workJsonPath, { openingId: id });
          if (!lintLwWork(compiled).ok) throw hostError('LW_WORK_INVALID', '作品开局未通过检查');
        }
      } });
      return publish(item, installed.directory, installed.packageRevision, port, replaced);
    } finally { installing = false; switching = undefined; }
  }
  async function exportPackage({ workId, output, cover, purpose }) {
    assertOpen();
    const pkg = requirePackage(workId);
    if (!pkg.workJsonPath.replaceAll('\\', '/').endsWith('/work.json')) {
      throw hostError('LW_WORK_INVALID', '请先将作品保存到独立工程目录');
    }
    const sourceDir = await checkedPath(resolve(dirname(pkg.workJsonPath)));
    await requirePublication(purpose, () => inspectPublication(sourceDir));
    return packRphPackage({ sourceDir,
      output: await checkedPath(resolve(output)), cover: cover && await checkedPath(resolve(cover)) });
  }
  function stageFor(input) {
    assertOpen();
    const session = stages.get(keyOf(input.workId, input.sessionId));
    if (!session) throw hostError('LW_STAGE_STALE', '请先打开支持第二版协议的作品');
    return session;
  }
  async function handleStageHttp(request, response, options) {
    if (!request.url?.startsWith('/api/lw-ui-lease/')) return false;
    for (const session of stages.values()) if (await session.handleHttp(request, response, options)) return true;
    return false;
  }
  const uiLeases = new Map();
  const lwArchives = new Map();
  const legacyArchiveOwners = new Map();
  let lwMemory = null;
  let closing = false;
  let activePreset = null;
  let thirdWaveHooks = null;

  const engineConfig = engineConfigService ?? createEngineConfigService({ dataRoot });
  const acquire = createRoleDispatch();
  async function dispatch(request) {
    const permit = await acquire(request.signal, request.callContext);
    if (permit.queueMs) request.callContext.dispatchQueueMs = permit.queueMs;
    try {
      const submit = turnModelSelection.getStore()?.submit;
      if (submit && model.observeLwDispatch) {
        const { requestId, role, actorId, phase, toolRound } = request.callContext;
        // Diagnostics are optional. An unavailable recorder must never cancel or repeat a paid turn.
        try { model.observeLwDispatch({ ...submit, requestId, role, actorId, phase, toolRound }); }
        catch { process.emitWarning('LW 调度记录失败，该轮实收证据不完整', { code: 'LW_TELEMETRY_INCOMPLETE' }); }
      }
      return await model.transport.run(request);
    } finally { permit.release(); }
  }
  const mainModel = model
    ? createFileModelDefault({
        file: join(modelConfigRoot, 'rph-0.2', 'main-model.json'),
        assertAccess: () => true,
        assertModelSelection: model.assertModelSelection,
      })
    : null;

  async function readModelConfiguration(selection) {
    const main = selection ?? await mainModel.readMain();
    const { overrides } = await createModelSlotConfigurationHost({
      file: join(modelConfigRoot, 'rph-0.2', 'model-slots.json'), assertAccess: () => true, readMain: () => main,
    }).read();
    return { main, overrides: isolateNovelTrial ? { auxiliary: overrides.auxiliary } : overrides };
  }

  async function resolveModelSelection(role) {
    if (!mainModel) return null;
    // 首次选模就共享读取中的 Promise；并行演员、工具续调和异步场记不会跨轮换路。
    const turn = turnModelSelection.getStore() ?? {};
    turn.configuration ??= readModelConfiguration(turn.modelSelection);
    return resolveLivingWorldModelRoute(await turn.configuration, role);
  }

  // Each actor channel captures one local provider/model pair. It never resolves the team slot again.
  const bindBackend = fixed => createDesktopTeamBackendAdapter({
    resolveModelSelection: fixed ? async () => {
      if (await model.assertModelSelection(fixed) !== true)
        throw hostError('LW_MODEL_UNKNOWN', '演员通道已不可用，请重新选择');
      return fixed;
    } : async role => {
      const route = await resolveModelSelection(role);
      if (!route || role !== 'narrator' || !model.resolveContextWindow) return route;
      const contextWindow = await model.resolveContextWindow({ provider: route.provider, model: route.model });
      return { ...route, contextWindow };
    },
    async runModel({ role, actorId, messages, tools, toolChoice, responseFormat, maxTokens, temperature, llmRetry, callContext, signal, previewText }) {
      if (!model?.transport?.run || !mainModel) {
        throw hostError('MODEL_NOT_CONFIGURED', '请保存活世界可用的主模型');
      }
      const turnCtx = turnModelSelection.getStore();
      const preview = turnCtx?.preview;
      if (preview && ['host', 'actor', 'arbiter', 'narrator'].includes(role) && preview.stage !== role) {
        preview.stage = role;
        preview.version++;
      }
      const route = fixed ?? await resolveModelSelection(role);
      const selection = route && { provider: route.provider, model: route.model };
      if (!selection || await model.assertModelSelection(selection) !== true) {
        throw hostError('MODEL_NOT_CONFIGURED', '请保存活世界可用的主模型');
      }
      const mode = process.env.RPH_LW_ECONOMY;
      let catalog;
      const low = role === 'actor' && mode === 'structured' || role === 'chronicler' && ['structured', 'chronicler'].includes(mode);
      if ((route.reasoningEffort !== undefined || low) && model.settings?.readCatalog) {
        const result = await model.settings.readCatalog();
        if (result?.ok !== true) throw hostError(result?.code ?? 'MODEL_CATALOG_READ', result?.message ?? '岗位模型目录读取失败');
        catalog = result.value;
      }
      const reasoningEffort = livingWorldReasoning(route, role, mode, catalog);
      const hasTools = Array.isArray(tools) && tools.length > 0;
      const jsonObject = !hasTools && responseFormat === 'json_object';
      if (jsonObject) {
        const settings = await model.settings?.read?.();
        if (settings?.ok === false) throw hostError(settings.code, settings.message);
        const protocol = settings?.value?.providers.find(row => row.id === selection.provider)?.protocol;
        if (!['openai-completions', 'chat-completions'].includes(protocol)
          || modelStructuredOutputSupport(selection).jsonObject?.chat !== 'enforced')
          throw hostError('MODEL_JSON_OBJECT_UNSUPPORTED', '所选通道尚未验证 JSON 对象模式，请关闭该模式或更换已验证的通道');
      }
      const effectiveTemp = validTemperature(temperature ?? turnCtx?.temperature);
      const result = await dispatch({
        modelSelection: selection,
        ...(preview && role === 'narrator' && !hasTools ? { onTextProgress(text) {
          const prose = narratorPreview(text);
          preview.update(previewText ? previewText(prose) : prose);
        } } : {}),
        ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
        contextInsight: { scene: 'lw', role: ({ host: 'host', arbiter: 'arbiter', adjudicate: 'arbiter', actor: 'actor', narrator: 'narrator', narrate: 'narrator', chronicler: 'chronicler' })[role] ?? 'assist' },
        callContext: { ...callContext, scene: 'lw', role, ...(role === 'actor' && actorId ? { actorId } : {}) },
        messages,
        ...(hasTools ? { tools } : {}),
        ...(hasTools && toolChoice !== undefined ? { tool_choice: toolChoice } : {}),
        ...(jsonObject ? { response_format: { type: 'json_object' } } : {}),
        ...(maxTokens !== undefined ? { maxTokens } : {}),
        ...(effectiveTemp !== undefined ? { temperature: effectiveTemp } : {}),
        ...(llmRetry !== undefined ? { llmRetry } : {}),
        signal,
      });
      const tc = Array.isArray(result?.tool_calls) && result.tool_calls.length
        ? result.tool_calls
        : Array.isArray(result?.toolCalls) && result.toolCalls.length
          ? result.toolCalls
          : null;
      const reasoningContent = typeof result?.reasoning_content === 'string' && result.reasoning_content.length > 0
        ? result.reasoning_content
        : (typeof result?.reasoning === 'string' && result.reasoning.length > 0 ? result.reasoning : undefined);
      return {
        text: String(result?.text ?? ''),
        ...(tc ? { tool_calls: tc, toolCalls: tc } : {}),
        ...(reasoningContent !== undefined ? { reasoning_content: reasoningContent, reasoningContent } : {}),
        ...(result?.receipt?.usage ? { usage: result.receipt.usage } : result?.usage ? { usage: result.usage } : {}),
        ...(result?.finishReason ? { finishReason: result.finishReason } : {}),
      };
    },
  });

  const backend = teamBackend ?? bindBackend();
  const actorCatalogs = new WeakMap();
  async function configuredChannels() {
    if (isolateNovelTrial || !model?.settings?.read || !model.transport?.run) return [];
    const result = await model.settings.read();
    if (result?.ok === false) throw hostError('MODEL_SETTINGS_READ', '无法读取本机演员通道');
    const channels = [];
    for (const { id: providerId, active, models } of result?.value?.providers ?? []) {
      if (!active) continue;
      for (const name of models) {
        const id = JSON.stringify([providerId, name]);
        channels.push({ id, providerId, model: name });
      }
    }
    return channels;
  }

  const keyOf = (workId, sessionId) => `${workId}:${sessionId}`;

  function leaseTokenFor(workId, sessionId) {
    const id = keyOf(workId, sessionId);
    let token = uiLeases.get(id);
    if (!token) {
      token = randomBytes(24).toString('hex');
      uiLeases.set(id, token);
    }
    return token;
  }

  function assertOpen() {
    if (closing) throw hostError('HOST_02_RETIRED', '活世界标准作品宿主正在关闭');
  }

  function requirePackage(workId) {
    const pkg = byWorkId.get(workId);
    if (!pkg) throw hostError('LW_WORK_INVALID', `未登记的 Living-World 标准作品：${String(workId ?? '')}`);
    return pkg;
  }

  async function refreshActivePreset() {
    const presets = engineConfig.listLwPresets
      ? await engineConfig.listLwPresets()
      : (await engineConfig.read())?.lwPresets;
    activePreset = resolvePresetFromConfig(presets);
  }

  function decorateFrame(frame) {
    if (!frame || typeof frame !== 'object') return frame;
    return {
      ...frame,
      uiRevision: frame.uiRevision ?? 0,
      hostCapabilities: { immediateAction: true, llmAssist: true, ack: true, ...(frame.hostCapabilities ?? {}) },
    };
  }

  // 档案协议固定为五维。剧情和训练器仍使用真实分支；记忆键必须同时区分所属开局。
  function archiveScope(workId, sessionId, openingId, branchId) {
    const legacy = legacyArchiveOwners.get(keyOf(workId, sessionId)) === openingId;
    return { workspaceId, runtimeId: 'cooperative-rp-runtime', workId, sessionId,
      branchId: isolateNovelTrial || legacy ? branchId : JSON.stringify([openingId, branchId]) };
  }

  // 每个活跃适配器仅保留最新一楼；不向存档、剧情历史或任何剧团岗位回写。
  const suggestions = new WeakMap();
  async function suggestionsEnabled() {
    try {
      const path = await checkedPath(join(dataRoot, 'rph-0.2', 'ui-prefs.json'));
      const prefs = JSON.parse(readFileSync(path, 'utf8'));
      return prefs !== null && typeof prefs === 'object' && !Array.isArray(prefs) &&
        (!Object.hasOwn(prefs, 'showActionChoices') || prefs.showActionChoices === true);
    } catch (error) {
      if (error.code === 'ENOENT') return true;
      process.emitWarning('无法读取推荐行动偏好，本轮不生成建议', { code: error.code ?? 'LW_PREFS_INVALID' });
      return false;
    }
  }
  function currentSuggestions(adapter, raw) {
    const row = suggestions.get(adapter);
    return row && activePreset?.tuning?.actionSuggestions && row.branchId === raw.branchId &&
      row.turnId === raw.messages.at(-1)?.turnId && row.text === raw.messages.at(-1)?.text ? row : null;
  }
  function startSuggestions(adapter, row) {
    suggestions.set(adapter, row);
    row.status = 'pending';
    row.done = (async () => {
      const route = resolveLivingWorldModelRoute(await row.configuration, 'options');
      if (!route || !await model.assertModelSelection(route)) throw hostError('MODEL_NOT_CONFIGURED', '请配置辅助模型');
      if (!await suggestionsEnabled()) {
        if (suggestions.get(adapter) === row) suggestions.delete(adapter);
        return;
      }
      const { messages, maxOutputTokens } = playerOptionsRequest(row.view);
      const result = await dispatch({ modelSelection: { provider: route.provider, model: route.model }, messages,
        maxTokens: maxOutputTokens, contextInsight: { scene: 'lw', role: 'assist' },
        callContext: { scene: 'lw', role: 'options', phase: 'options', requestId: randomUUID(), toolRound: 0 },
        signal: AbortSignal.timeout(60000) });
      const options = validateOptions(JSON.parse(result.text).options);
      if (options.length !== 4) throw hostError('OPTIONS_INVALID', '需要四项行动');
      row.choices = options.map(option => option.input);
      row.status = 'ready';
    })().catch(error => { row.status = 'failed'; row.code = error.code ?? 'OPTIONS_INVALID'; });
  }

  async function decorateSnapshot(raw) {
    const workId = raw.workId;
    const sessionId = raw.sessionId;
    const activeAdapter = adapters.get(keyOf(workId, sessionId));
    const stage = stages.get(keyOf(workId, sessionId))?.describe();
    const handles = activeAdapter?.readRuntimeHandles?.();
    const anchor = handles?.store.anchorWork?.anchor;
    const branchId = raw.branchId || handles?.activeBranchId || 'main';
    const last = !isolateNovelTrial && raw.turnCount && handles.store.findSubmission(branchId);
    const baseUrl = `/api/lw-ui/${encodeURIComponent(workId)}/${encodeURIComponent(sessionId)}`;
    const leaseToken = leaseTokenFor(workId, sessionId);
    const leaseBase = `/api/lw-ui-lease/${encodeURIComponent(leaseToken)}/${encodeURIComponent(workId)}/${encodeURIComponent(sessionId)}`;
    const lwUi = raw.lwUi ? {
      ...raw.lwUi,
      ...(!stage && raw.lwUi.mounted && raw.lwUi.mode === 'entryFile' && raw.lwUi.entryPath
        ? {
            baseUrl: `${baseUrl}/`,
            entryUrl: `${baseUrl}/${raw.lwUi.entryPath}`,
            leaseBaseUrl: `${leaseBase}/`,
            leaseEntryUrl: `${leaseBase}/${raw.lwUi.entryPath}`,
          }
        : {}),
      ...(raw.lwUi.mounted && raw.lwUi.mode === 'srcdoc'
        ? {
            srcdocUrl: `${baseUrl}/__srcdoc__`,
            leaseSrcdocUrl: `${leaseBase}/__srcdoc__`,
          }
        : {}),
    } : null;
    const lwDifficultyMode = thirdWaveHooks?.readDifficultyForStore
      ? thirdWaveHooks.readDifficultyForStore(handles.store, branchId, activePreset?.difficultyMode).mode
      : handles.store.readSessionDifficultyMode(branchId) ?? activePreset?.difficultyMode ?? handles.store.getDifficultyMode({ scope: 'global' });
    const current = currentSuggestions(activeAdapter, raw);
    const options = current && await suggestionsEnabled() ? current : null;
    const tuning = activePreset?.tuning ?? DEFAULT_LW_TUNING;
    return {
      ...raw,
      ...(options && { lwSuggestions: { turnId: options.turnId, status: options.status, choices: options.choices ?? [] } }),
      ...(last?.requestId && last.turnNumber === raw.turnCount && { lwLastSubmission: last }),
      ...(stage && { stage }),
      ...(anchor && { anchor: { anchorId: anchor.anchorId, historyId: anchor.historyId, sourceVersion: anchor.sourceVersion,
        openingMinuteOfDay: anchor.openingMinuteOfDay, player: anchor.player } }),
      ...(!isolateNovelTrial && {
        lwRules: raw.lwRules ?? 'classic',
        ...(raw.lwRules === 'living' && { narrationMode: activeAdapter.getNarrationMode() }),
        lwTierPreference: tuning.tierPreference,
        lwMaxFocalOffscreenActors: tuning.maxFocalOffscreenActors,
      }),
      lwDifficultyMode,
      actions: anchor ? LW_PACKAGE_ACTIONS.filter(a => a.actionId !== 'lw:switchOpening') : LW_PACKAGE_ACTIONS,
      surface: null,
      memoryScope: archiveScope(workId, sessionId, raw.opening.id, branchId),
      lwUi,
      lwFrame: raw.lwFrame ? {
        ...decorateFrame(raw.lwFrame),
        latestNarrative: raw.messages?.findLast(message => message.role === 'assistant' && message.turnNumber > 0)?.text ?? '',
      } : raw.lwFrame,
    };
  }

  function openingSelection(workId, sessionId) {
    if (!persistent) return null;
    return createAtomicJsonFile({ file: join(dataRoot, 'native', 'lw-packages', safeSegment(workId, 'work'), `${sessionId}.opening.json`) });
  }

  async function lastSession(workId, select) {
    if (!persistent) return;
    const file = join(dataRoot, 'native', 'lw-packages', safeSegment(workId, 'work'), 'last-session.json');
    const marker = createAtomicJsonFile({ file });
    const save = () => marker.change(() => ({ value: { sessionId: select } }));
    try { return await (select ? save() : marker.read()); }
    catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      if (!select) return;
      await fs.rename(file, `${file}.${randomBytes(8).toString('hex')}.invalid`);
      await save();
    }
  }

  function sessionFromFilename(name, suffixes) {
    if (!name.endsWith('.sqlite')) return;
    const base = name.slice(0, -'.sqlite'.length);
    const suffix = base.match(/--~\d+$/)?.[0] ?? suffixes.find(value => base.endsWith(value));
    if (!suffix && base.includes('--')) return /^(lw-[a-f0-9]{24})--/.exec(base)?.[1];
    const sessionId = suffix ? base.slice(0, -suffix.length) : base;
    if (sessionId && safeSegment(sessionId, '') === sessionId) return sessionId;
  }

  const openingSuffixes = pkg => pkg.openings.map(o => `--${safeSegment(o.id, 'open')}`).sort((a, b) => b.length - a.length);

  async function rememberOpening(snapshot) {
    const openingId = snapshot.opening?.id;
    if (openingId) await openingSelection(snapshot.workId, snapshot.sessionId)?.change(() => ({ value: { openingId } }));
  }

  async function readSaved(pkg, sessionId, explicitOpeningId) {
    if (!persistent) return null;
    const filename = opening => lwPackageDbFilename(dataRoot, pkg.workId, sessionId, opening.id, pkg.openings);
    // 兼容旧入口明确指定已有开局修复选择记录。新建另一个开局前，先继承本档已有的规则。
    let opening;
    if (explicitOpeningId != null) {
      opening = pkg.openings.find(row => row.id === explicitOpeningId);
      if (!opening) throw hostError('LW_WORK_OPENING_NOT_FOUND', '作品中找不到指定的开局。');
    }
    if (!opening || !existsSync(filename(opening))) {
      const saved = await openingSelection(pkg.workId, sessionId).read();
      opening = saved === undefined ? pkg.openings.find(row => existsSync(filename(row)))
        : pkg.openings.find(row => row.id === saved?.openingId);
      if (!opening && saved !== undefined) {
        // 原作升级可以撤下旧开局。仅凭原库固定的锚点恢复，不能凭选择记录创建普通替代档。
        const id = saved?.openingId;
        if (typeof id === 'string' && id) {
          const file = lwPackageDbFilename(dataRoot, pkg.workId, sessionId, id, [{ id }], false);
          const summary = existsSync(file) && readTeamSaveSummary(file);
          if (summary?.anchorLabel && summary.workId === pkg.workId && summary.openingId === id) {
            return { ...summary, file, opening: { id, label: summary.anchorLabel } };
          }
        }
        throw hostError('LW_OPENING_INVALID', '作品中找不到存档记录的开局。');
      }
      if (!opening) return null;
    }
    const file = filename(opening);
    if (!existsSync(file)) throw hostError('LW_SESSION_INVALID', '未找到该存档上次游玩的开局，请检查存档文件。');
    const summary = readTeamSaveSummary(file);
    if (summary.workId !== pkg.workId) throw hostError('WORK_MISMATCH', '存档绑定的作品不一致。');
    if (summary.openingId && summary.openingId !== opening.id) throw hostError('LW_OPENING_INVALID', '存档与作品开局不一致。');
    if (summary.anchorLabel) return { ...summary, file, opening: { id: opening.id, label: summary.anchorLabel } };
    return { ...summary, opening };
  }

  // 旧版所有开局共用一个记忆键。只在有且仅有一份可归属的旧库时保留它，
  // 包括冷启动恰好先打开另一个新版开局的情况。新建会话不需要这次检查。
  function bindLegacyArchive(pkg, sessionId, saved) {
    if (!saved || /^lw-[a-f0-9]{24}$/.test(sessionId)) return;
    const id = keyOf(pkg.workId, sessionId);
    legacyArchiveOwners.delete(id);
    let owner;
    const base = join(dataRoot, 'native', 'lw-packages', safeSegment(pkg.workId, 'work'));
    const suffixes = openingSuffixes(pkg);
    const files = readdirSync(base).filter(name => sessionFromFilename(name, suffixes) === sessionId);
    for (const name of files) {
      const file = join(base, name);
      const row = readTeamSaveSummary(file);
      if (row.openingId) continue;
      if (owner || row.workId !== pkg.workId) return;
      const match = pkg.openings.filter(op => lwPackageDbFilename(dataRoot, pkg.workId, sessionId, op.id, pkg.openings) === file);
      if (match.length !== 1) return;
      owner = match[0].id;
    }
    if (owner) legacyArchiveOwners.set(id, owner);
  }

  async function ensureAdapter(input, { newRules, anchorWork, resume = false, refreshPreset = true } = {}) {
    assertOpen();
    const pkg = requirePackage(input?.workId);
    const sessionId = safeSegment(input?.sessionId, 'main');
    if (resume && sessionId !== input.sessionId) throw hostError('LW_SESSION_INVALID', '请指定要继续的活世界存档。');
    const id = keyOf(pkg.workId, sessionId);
    if (refreshPreset || !adapters.has(id)) await refreshActivePreset();
    assertOpen();
    if (switching === pkg.workId || byWorkId.get(pkg.workId) !== pkg) throw hostError('LW_INSTALL_BUSY','作品发行版正在切换');
    const existing = adapters.get(id);
    if (existing) return { pkg, sessionId, adapter: existing };
    const saved = newRules ? null : await readSaved(pkg, sessionId, input.openingId);
    const channels = await configuredChannels();
    const prefsPath = persistent && !anchorWork && !saved?.anchorLabel
      ? await checkedPath(join(dataRoot, 'rph-0.2', 'ui-prefs.json')) : null;
    const actorModelChannels = channels.map(channel => ({ ...channel,
      backend: bindBackend({ provider: channel.providerId, model: channel.model }) }));
    assertOpen();
    if (switching === pkg.workId || byWorkId.get(pkg.workId) !== pkg) throw hostError('LW_INSTALL_BUSY','作品发行版正在切换');
    // 并发只读请求可能已在读取选择记录期间装载了同一会话。
    if (adapters.has(id)) return { pkg, sessionId, adapter: adapters.get(id) };
    if (!saved && !newRules && (resume || (!isolateNovelTrial && /^lw-[a-f0-9]{24}$/.test(sessionId)))) {
      throw hostError('LW_SESSION_INVALID', '未找到该活世界存档，请重新选择。');
    }
    const openingId = input.openingId ?? saved?.opening.id ?? null;
    bindLegacyArchive(pkg, sessionId, saved);
    const lwRules = newRules ?? saved?.lwRules ?? (resume ? 'classic' : undefined);
    if (saved?.anchorLabel) {
      const port = installedPlans.get(pkg);
      anchorWork = port ? port.restore(saved.file) : restoreAnchor(saved.file);
      if (!port && JSON.parse(anchorWork.anchorBase).packageRevision !== undefined)
        throw hostError('LW_ANCHOR_MISMATCH','请恢复该存档对应的发行包与授权');
    }
    if (anchorWork && openingId !== anchorWork.opening.id) throw hostError('LW_ANCHOR_MISMATCH', '该存档已固定开局');
    const enableStage = !isolateNovelTrial && !!pkg.stage && (!anchorWork || supportsAnchorStage(pkg, anchorWork));
    const create = workSource => createLwPackageHostAdapter({
      workSource,
      readPersonaName() {
        if (!prefsPath || !existsSync(prefsPath)) return;
        const name = JSON.parse(readFileSync(prefsPath, 'utf8'))?.userPersona?.name;
        if (typeof name === 'string') return name.trim();
      },
      startStageTurn: enableStage ? requestId => stages.get(id)?.start(requestId) : null,
      lwRules,
      isolateNovelTrial,
      requireFullChronicler: !isolateNovelTrial,
      dataRoot,
      sessionId,
      openingId,
      backend, actorModelChannels,
      readActivePreset: () => activePreset,
      readSessionWritingPreset: writingPresets && !isolateNovelTrial ? async (openingId, branchId, work) => {
        const scope = archiveScope(pkg.workId, sessionId, openingId, branchId);
        return (await writingPresets.read({ scope, work })).preset;
      } : null,
      readDifficultyOverride(store, branchId) {
        const settings = thirdWaveHooks?.readDifficultyForStore?.(store, branchId);
        return settings?.sessionMode ?? settings?.globalMode ?? undefined;
      },
    });
    const adapter = anchorWork ? mountAnchor(anchorWork, create) : create(pkg.workJsonPath);
    actorCatalogs.set(adapter, new Set(channels.map(channel => channel.id)));
    adapters.set(id, adapter);
    if (enableStage) {
      stages.set(id, createStageSession({ adapter, pkg, sessionId, dbPath: (openingId, cycle) => persistent
        ? `${lwPackageDbFilename(dataRoot, pkg.workId, sessionId, openingId, pkg.openings)}.t2-${cycle}` : ':memory:' }));
    }
    if (input?.openingId) await rememberOpening(adapter.snapshot());
    return { pkg, sessionId, adapter };
  }

  function registerPackage(pkgOrPath, options = {}) {
    assertOpen();
    const workJsonPath = typeof pkgOrPath === 'string' ? pkgOrPath : options.workJsonPath;
    if (typeof workJsonPath !== 'string' || !workJsonPath) {
      throw hostError('LW_WORK_INVALID', '登记 Living-World 作品须提供落盘的 work.json 路径');
    }
    const item = buildCatalogEntryFromWorkJson(workJsonPath);
    if (installing || catalog.some(row => (row.installed || row.workJsonPath !== workJsonPath) && safeSegment(row.workId).toLowerCase() === safeSegment(item.workId).toLowerCase())) {
      throw hostError('LW_WORK_CONFLICT', '已安装的修订不可覆盖，请另存为独立作品');
    }
    const existingIdx = catalog.findIndex(row => row.workId === item.workId);
    if (existingIdx >= 0) {
      const prev = catalog[existingIdx];
      if (!existsSync(item.uiRootDir) && prev.uiRootDir) item.uiRootDir = prev.uiRootDir;
      catalog[existingIdx] = item;
    } else {
      catalog.push(item);
    }
    byWorkId.set(item.workId, item);
    return item;
  }

  async function readWorkPackage(workId) {
    assertOpen();
    const pkg = requirePackage(workId);
    const rawText = await fs.readFile(pkg.workJsonPath, 'utf8');
    const workPackage = JSON.parse(rawText);
    const compiled = compileLwWork(pkg.workJsonPath);
    const lint = lintLwWork(compiled);
    return {
      workId: pkg.workId,
      workJsonPath: pkg.workJsonPath,
      workPackage,
      lint,
    };
  }

  function hasWork(workId) {
    return typeof workId === 'string' && byWorkId.has(workId);
  }

  function listWorks() {
    return catalog.map(pkg => ({
      ...(pkg.packageRevision && { packageRevision: pkg.packageRevision }),
      ...(pkg.stage && { sdkVersion: 2, hostComposer: pkg.stage.hostComposer }),
      runtimeId: 'cooperative-rp-runtime',
      workId: pkg.workId,
      key: pkg.key,
      title: pkg.title,
      version: pkg.version,
      description: pkg.summary,
      tags: [...pkg.tags],
      protocol: pkg.protocol,
      openingCount: pkg.openingCount,
      openings: pkg.openings.map(o => ({ id: o.id, label: o.label })),
      uiPlacement: pkg.uiPlacement,
      uiMode: pkg.uiMode,
      uiTitle: pkg.uiTitle,
      defaultPresetId: pkg.defaultPresetId,
      canEdit: false,
      canOpen: true,
      missing: [],
    }));
  }

  function statusWorks() {
    return catalog.map(pkg => ({
      workId: pkg.workId,
      title: pkg.title,
      protocol: pkg.protocol,
      openingCount: pkg.openingCount,
      openings: pkg.openings.map(o => ({ id: o.id, label: o.label })),
      uiPlacement: pkg.uiPlacement,
      uiMode: pkg.uiMode,
      uiTitle: pkg.uiTitle,
    }));
  }

  async function listSessions(input) {
    assertOpen();
    const pkg = requirePackage(input?.workId);
    const selected = await lastSession(pkg.workId);
    const found = new Set();
    if (persistent) {
      const dir = join(dataRoot, 'native', 'lw-packages', safeSegment(pkg.workId, 'work'));
      const suffixes = openingSuffixes(pkg);
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); }
      catch (error) { if (error.code !== 'ENOENT') throw error; entries = []; }
      for (const entry of entries) {
        const sessionId = entry.isFile() && sessionFromFilename(entry.name, suffixes);
        if (sessionId) found.add(sessionId);
      }
    }
    for (const key of adapters.keys()) {
      if (key.startsWith(`${pkg.workId}:`)) found.add(key.slice(pkg.workId.length + 1));
    }
    const rows = [];
    for (const sessionId of found) {
      const active = adapters.get(keyOf(pkg.workId, sessionId))?.readRuntimeHandles();
      let saved;
      try {
        saved = active ? { ...active.store.readSaveSummary(), opening: active.work.opening } : await readSaved(pkg, sessionId);
      } catch (error) {
        // 单档损坏不应遮住同作品其他可续玩的存档；按 ID 续玩时仍向调用者报原错。
        if (error instanceof SyntaxError || ['LW_SESSION_INVALID', 'LW_OPENING_INVALID', 'LW_OPENING_AMBIGUOUS', 'LW_RULES_INVALID',
          'WORK_MISMATCH', 'ERR_SQLITE_ERROR'].includes(error.code)) continue;
        throw error;
      }
      if (!saved) continue;
      rows.push({
        workId: pkg.workId,
        sessionId,
        isActive: selected?.sessionId === sessionId,
        title: pkg.title,
        protocol: pkg.protocol,
        openingId: saved.opening.id,
        openingLabel: saved.opening.label,
        branchId: saved.branchId,
        revision: saved.revision,
        turnCount: saved.turnCount,
        updatedAt: saved.updatedAt,
        lwRules: saved.lwRules ?? 'classic',
      });
    }
    return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async function open(input) {
    const resume = !isolateNovelTrial && input?.intent === 'resume';
    let newRules, anchorWork;
    if (input?.anchorId !== undefined || input?.actorId !== undefined) {
      const pkg = requirePackage(input.workId), plan = anchorPlans.get(pkg);
      const port = installedPlans.get(pkg);
      if ((!plan && !port) || input.intent !== 'new' || input.openingId !== undefined || input.openingIndex !== undefined ||
          input.sessionId !== undefined || (input.lwRules !== undefined && input.lwRules !== 'living')) {
        throw hostError('LW_ANCHOR_INVALID', '请选择该作品可用的时间与角色，新开独立存档');
      }
      anchorWork = port ? port.materialize(input) : materializeWorkAnchor(pkg.workJsonPath, plan, input);
      input = { ...input, openingId: anchorWork.opening.id };
    }
    if (!isolateNovelTrial && input?.intent === 'new') {
      const { openings } = requirePackage(input.workId);
      const { openingIndex, openingId, lwRules = 'living' } = input;
      if (!['living', 'classic'].includes(lwRules)) throw hostError('LW_RULES_INVALID', '请选择有效的活世界规则。');
      const opening = openingIndex === undefined
        ? (openingId === undefined ? openings[0] : openings.find(row => row.id === openingId))
        : Number.isSafeInteger(openingIndex) && openings[openingIndex];
      if (!opening || (openingId !== undefined && opening.id !== openingId)) {
        throw hostError('LW_OPENING_INVALID', '请选择作品中有效且一致的开局。');
      }
      input = { workId: input.workId, sessionId: `lw-${randomBytes(12).toString('hex')}`, openingId: opening.id };
      newRules = lwRules;
    } else if (resume) {
      input = { workId: input.workId, sessionId: input.sessionId };
    }
    const { adapter } = await ensureAdapter(input, { newRules, resume, anchorWork });
    if (resume) await adapter.resumeSavedRules();
    let current = adapter.snapshot();
    if (input?.openingId && current.opening?.id !== input.openingId) {
      if (adapter.readRuntimeHandles().store.anchorWork) throw hostError('LW_ANCHOR_MISMATCH', '该存档已固定开局');
      const switched = await adapter.action({ actionId: 'lw:switchOpening', payload: { openingId: input.openingId } });
      current = switched.snapshot;
      await rememberOpening(current);
    }
    const snapshot = await decorateSnapshot(current);
    if (newRules || resume) await lastSession(snapshot.workId, snapshot.sessionId);
    return snapshot;
  }

  async function snapshot(input) {
    const { adapter } = await ensureAdapter(input);
    if (input.waitForLwOptionsTurnId) {
      const row = currentSuggestions(adapter, adapter.snapshot());
      if (row?.turnId === input.waitForLwOptionsTurnId && await suggestionsEnabled()) await row.done;
    }
    if (input.waitForLwChroniclerTurnId && adapter.snapshot().lwChronicler?.turnId === input.waitForLwChroniclerTurnId) {
      await adapter.waitForChronicler();
    }
    const view = await decorateSnapshot(adapter.snapshot({ beforeVision: Boolean(input.lwVisionTarget) }));
    const { requestId } = input;
    if (!requestId) return view;
    const { store, activeBranchId } = adapter.readRuntimeHandles();
    checkLocation(input, adapter.readRuntimeHandles());
    const failed = view.lwRecovery && store.readForeground(store.readBranch(activeBranchId))?.failedRequestId === requestId;
    const submitted = store.findSubmission(activeBranchId, requestId);
    const requestOutcome = submitted
      ? { requestId, state: 'terminal', outcome: 'completed' }
      : view.generation?.runId === requestId ? { requestId, state: 'accepted', runId: requestId }
      : failed ? { requestId, state: 'terminal', outcome: 'failed' }
      : { requestId, state: 'unknown' };
    if (input.branchId === undefined) return { ...view, requestOutcome };
    const requestEvidence = {};
    if (requestOutcome.outcome === 'failed') {
      requestEvidence.committed = false;
      requestEvidence.pendingStage = view.lwRecovery.stage;
    } else if (requestOutcome.outcome === 'completed') {
      requestEvidence.committed = true;
      requestEvidence.turnId = submitted.turnId;
      const origins = store.stageOrigins(activeBranchId, submitted.turnId);
      if (origins) requestEvidence.stageOrigins = origins;
      if (view.lwChronicler?.turnId === submitted.turnId && ['pending','failed'].includes(view.lwChronicler.status))
        requestEvidence.pendingStage = 'chronicler';
    }
    return { ...view, requestOutcome, requestEvidence };
  }

  async function sessionControl(method, input) {
    const { workId, sessionId, branchId, expectedRevision } = input;
    const { adapter } = await ensureAdapter({ workId, sessionId }, { resume: true });
    if (isolateNovelTrial) throw hostError('PLAY_OPERATION_UNSUPPORTED', '隔离试玩不提供正式分支控制');
    const channels = method === 'getActorModelOverrides' ? await configuredChannels() : undefined;
    const handles = adapter.readRuntimeHandles();
    checkLocation(input, handles);
    if (method === 'listBranches') return adapter.listBranches();
    if (method === 'switchBranch') return decorateSnapshot(await adapter.switchBranch(input));
    const revision = String(handles.store.readBranch(branchId).revision);
    if (method === 'getActorModelOverrides') return { branchId, revision,
      actorModelOverrides: adapter.getActorModelOverrides(), channels: channels.filter(channel => actorCatalogs.get(adapter).has(channel.id)) };
    if (method === 'readStoryMessages') {
      if (expectedRevision !== revision) throw hostError('REVISION_CONFLICT', '存档已变化，请重新预览');
      return adapter.readStoryMessages();
    }
    if (method === 'setActorModelOverrides') return adapter.setActorModelOverrides({ branchId, expectedRevision,
      actorModelOverrides: input.actorModelOverrides });
    if (method === 'setTurnHiddenFromContext') return adapter.setTurnHiddenFromContext({ branchId, expectedRevision,
      turnNumber: input.turnNumber, turnId: input.turnId, hiddenFromContext: input.hiddenFromContext });
    throw hostError('PLAY_OPERATION_UNSUPPORTED', '未知的分支操作');
  }

  async function narrationMode(input) {
    const { runtimeId, workId, sessionId, branchId, openingId } = input;
    // Resolve the saved opening first. A stale settings page cannot select a different DB.
    const { adapter } = await ensureAdapter({ workId, sessionId }, { resume: true });
    const handles = adapter.readRuntimeHandles();
    checkLocation(input, handles);
    if (isolateNovelTrial || handles.lwRules !== 'living')
      throw hostError('PLAY_OPERATION_UNSUPPORTED', '仅正式活世界规则支持会话视角');
    const value = Object.hasOwn(input, 'narrationMode')
      ? await adapter.setNarrationMode(input.narrationMode) : adapter.getNarrationMode();
    return { runtimeId, workId, sessionId, branchId, openingId, narrationMode: value };
  }

  function checkLocation(input, handles) {
    if ((input.branchId !== undefined && handles.activeBranchId !== input.branchId) ||
        (input.openingId !== undefined && handles.work.opening?.id !== input.openingId))
      throw hostError('LW_TURN_MISMATCH', '分支或开场已变更，请重新核对存档');
  }

  function resolveTurn(adapter, target, { fork = false } = {}) {
    const { store, activeBranchId } = adapter.readRuntimeHandles();
    const invalid = () => { throw hostError('LW_TURN_MISMATCH', '指定楼层不属于当前分支，请重新打开存档并选择目标楼层。'); };
    if (target.branchId !== undefined && target.branchId !== activeBranchId) invalid();
    const messageId = target.messageId !== undefined ? target.messageId : target.atTurnId;
    let number = target.turnNumber;
    if (fork && target.fromTurnNumber !== undefined) {
      if (number !== undefined && number !== target.fromTurnNumber) invalid();
      number = target.fromTurnNumber;
    }
    if (messageId !== undefined) {
      if (target.atTurnId !== undefined && target.atTurnId !== messageId) invalid();
      const message = adapter.snapshot().messages.find(row => row.messageId === messageId);
      if (!message || (!fork && message.role !== 'assistant') || (number !== undefined && number !== message.turnNumber)) invalid();
      number = message.turnNumber;
    }
    if (!Number.isSafeInteger(number) || number < (fork ? 0 : 1)) invalid();
    const turn = number > 0 ? store.readTurnByNumber({ branchId: activeBranchId, turnNumber: number }) : null;
    if ((number > 0 && !turn) || (target.turnId !== undefined && target.turnId !== turn?.turnId)) invalid();
    return number;
  }

  function progress({ workId, sessionId, branchId, openingId, requestId, version }) {
    const adapter = adapters.get(keyOf(workId, sessionId));
    const preview = previews.get(adapter);
    if (!preview || preview.requestId !== requestId) return null;
    const handles = adapter.readRuntimeHandles();
    if (handles.activeBranchId !== branchId || handles.work.opening.id !== openingId) return null;
    return { stage: preview.stage, version: preview.version, ...(version !== preview.version ? { text: preview.text } : {}) };
  }

  async function send(input, signal) {
    const { pkg, sessionId, adapter } = await ensureAdapter(input);
    signal?.throwIfAborted();
    const handles = adapter.readRuntimeHandles?.();
    checkLocation(input, handles);
    if (previews.has(adapter)) throw hostError('TURN_BUSY', '该存档已有发送进行中');
    const branchId = handles?.activeBranchId || 'main';
    const scope = { runtimeId: 'lw', workId: pkg.workId, sessionId, branchId };
    const peekedDirectives = thirdWaveHooks?.peekFateDirectives
      ? thirdWaveHooks.peekFateDirectives(scope)
      : (thirdWaveHooks?.consumeFateDirectives ? thirdWaveHooks.consumeFateDirectives(scope) : undefined);
    const selection = input?.modelSelection ? { ...input.modelSelection } : undefined;
    const temperature = validTemperature(input?.temperature);
    const turnCtx = { modelSelection: selection, temperature };
    if (input?.requestId && !isolateNovelTrial && !previews.has(adapter)) {
      if (model?.observeLwDispatch) turnCtx.submit = { workId: pkg.workId, sessionId, branchId,
        openingId: handles.work.opening.id, submitRequestId: input.requestId };
      const preview = { requestId: input.requestId, stage: 'waiting', version: 0, text: '', update(text) {
        preview.text = text.slice(0, 16384);
        preview.version++;
      } };
      previews.set(adapter, preview);
      turnCtx.preview = preview;
    }
    let result;
    try {
      const prepareRoute = async () => {
        const routeBinding = { temperature };
        if (!teamBackend && mainModel) {
          turnCtx.configuration = readModelConfiguration(selection);
          const config = await turnCtx.configuration;
          for (const role of ['host', 'actor', 'arbiter', 'narrator', 'chronicler']) {
            const route = resolveLivingWorldModelRoute(config, role);
            if (route) routeBinding[role] = { provider: route.provider, model: route.model, reasoningEffort: route.reasoningEffort };
          }
        } else if (selection) routeBinding.main = { provider: selection.provider, model: selection.model };
        return routeBinding;
      };
      result = await turnModelSelection.run(turnCtx, () => adapter.send({
        lwRecoveryId: input?.lwRecoveryId, prepareRoute,
        text: input?.text ?? '',
        lwVisionTarget: input?.lwVisionTarget ?? input?.lwRetryTarget,
        signal: isolateNovelTrial ? input?.signal : signal,
        uiAction: input?.uiAction ?? null,
        uiCommit: input?.uiCommit ?? null,
        trainerDirectives: peekedDirectives,
        runId: input?.requestId ?? input?.runId ?? null,
        onEvent(event) {
          if (event.type === 'narrative.replaced') turnCtx.preview?.update(event.text);
        },
      }));
    } catch (error) {
      // 只标记前台岗位明确拒签的发送。场记在正文提交后异步执行，不能据此重发。
      const empty = error?.code === 'MODEL_EMPTY_RESPONSE' && ['host', 'actor', 'arbiter', 'narrator'].includes(error.role);
      if (!isolateNovelTrial && (empty || error?.lwRecovery) && !error.committed && !error.unknown) error.lwInputUncommitted = true;
      throw error;
    } finally {
      if (turnCtx.preview) {
        previews.delete(adapter);
        delete turnCtx.preview;
      }
    }
    if (Array.isArray(peekedDirectives) && peekedDirectives.length && thirdWaveHooks?.ackFateDirectives) {
      thirdWaveHooks.ackFateDirectives(scope, peekedDirectives.map(row => row.id));
    }
    refreshAfterRecording(adapter, result);
    await syncCommittedTurn(handles, result);
    if (result.playerView && !isolateNovelTrial && model && activePreset?.tuning?.actionSuggestions && await suggestionsEnabled()) {
      startSuggestions(adapter, { branchId, turnId: result.turnId, text: result.text, view: result.playerView,
        configuration: turnCtx.configuration ?? readModelConfiguration(selection) });
    }
    return {
      ...await decorateSnapshot(result.snapshot),
      runId: result.runId,
      turnId: result.turnId,
      turnNumber: result.turnNumber,
      chronicler: result.chronicler,
    };
  }

  async function cancel(input) {
    const { adapter } = await ensureAdapter(input, { refreshPreset: false });
    return decorateSnapshot(adapter.cancel({ runId: input?.runId ?? null }));
  }

  async function action(input) {
    const { adapter } = await ensureAdapter(input);
    const selection = input?.modelSelection ? { ...input.modelSelection } : undefined;
    const temperature = validTemperature(input?.temperature ?? input?.payload?.temperature);
    const turnCtx = { modelSelection: selection, temperature };
    const result = await turnModelSelection.run(turnCtx, async () => {
      const actionId = input?.actionId;
      const payload = input?.payload ?? {};
      if (actionId === 'message:retry-stage' && payload.stage === 'options') {
        checkLocation(input, adapter.readRuntimeHandles());
        const row = currentSuggestions(adapter, adapter.snapshot());
        if (!row || row.turnId !== payload.turnId || row.status !== 'failed' || !await suggestionsEnabled())
          throw hostError('LW_TURN_MISMATCH', '仅能补当前楼失败的建议');
        const retry = { ...row, configuration: readModelConfiguration(selection) };
        startSuggestions(adapter, retry);
        await retry.done;
        if (retry.status === 'failed') throw hostError(retry.code, '建议生成失败，正文和状态未变');
        return { actionId, snapshot: adapter.snapshot() };
      }
      if (actionId === 'lw:switchOpening' && adapter.readRuntimeHandles().store.anchorWork) {
        throw hostError('LW_ANCHOR_MISMATCH', '该存档已固定开局');
      }
      const retryChronicler = actionId === 'message:retry-stage';
      if (retryChronicler || actionId === 'message:rewrite') {
        if (retryChronicler && payload.stage && payload.stage !== 'chronicler') {
          throw hostError('LW_STAGE_INVALID', '活世界消息阶段重试仅支持 chronicler');
        }
        if (input.branchId !== undefined && payload.branchId !== undefined && input.branchId !== payload.branchId)
          throw hostError('LW_TURN_MISMATCH', '分支已改变，请重新选择目标楼层。');
        const turnNumber = resolveTurn(adapter, { branchId: input.branchId, ...payload });
        const operation = retryChronicler
          ? await adapter.retryChronicler({ turnNumber })
          : await adapter.rewriteLastNarrative({ turnNumber, userGuidance: payload.userGuidance ?? payload.guidance ?? '' });
        const chronicler = retryChronicler ? operation : await operation.chronicler;
        // 消息动作等待场记结束再回传当前快照；不把场记的世界私密态与审计包送进前端。
        return {
          ok: !retryChronicler || chronicler.status === 'settled',
          actionId,
          turnNumber,
          ...(retryChronicler ? {} : { text: operation.text }),
          chronicler: {
            status: chronicler.status,
            ...(chronicler.settlementMode ? { settlementMode: chronicler.settlementMode } : {}),
          },
          snapshot: adapter.snapshot(),
        };
      }
      input.signal?.throwIfAborted();
      return adapter.action({ actionId, payload, signal: input.signal });
    });
    if (result.actionId === 'lw:switchOpening' && result.ok) await rememberOpening(result.snapshot);
    if (!(result.actionId === 'message:retry-stage' && input.payload?.stage === 'options') && ['lw:triggerAction', 'lw:commitTurn', 'message:rewrite', 'message:retry-stage'].includes(result.actionId)) {
      refreshAfterRecording(adapter, result);
      await syncCommittedTurn(adapter.readRuntimeHandles(), result);
    }
    return {
      ...await decorateSnapshot(result.snapshot),
      ok: result.ok ?? true,
      ...(result.ok === false && result.chronicler ? { error: { code: 'LW_CHRONICLER_FAILED',
        message: '场记未完成，正文和前台账目已保留。请在原楼重跑场记。' } } : {}),
      actionId: result.actionId,
      ...(result.uiRevision !== undefined ? { uiRevision: result.uiRevision } : {}),
      ...(result.ledgerChanges !== undefined ? { ledgerChanges: result.ledgerChanges } : {}),
      ...(result.receiptId !== undefined ? { receiptId: result.receiptId } : {}),
      ...(result.receipt !== undefined ? { receipt: result.receipt } : {}),
      ...(result.pendingUiReport !== undefined ? { pendingUiReport: result.pendingUiReport } : {}),
      ...(result.uiFrame !== undefined ? { uiFrame: decorateFrame(result.uiFrame) } : {}),
      ...(result.requestId !== undefined ? { requestId: result.requestId } : {}),
      ...(result.text !== undefined ? { text: result.text } : {}),
      ...(result.usage !== undefined ? { usage: result.usage } : {}),
      ...(result.finishReason !== undefined ? { finishReason: result.finishReason } : {}),
      ...(result.cancelled !== undefined ? { cancelled: result.cancelled } : {}),
      ...(result.openingId !== undefined ? { openingId: result.openingId } : {}),
      ...(result.cycle !== undefined ? { cycle: result.cycle } : {}),
      ...(result.retainedFacts !== undefined ? { retainedFacts: result.retainedFacts } : {}),
      ...(result.runId !== undefined ? { runId: result.runId } : {}),
      ...(result.turnId !== undefined ? { turnId: result.turnId } : {}),
      ...(result.turnNumber !== undefined ? { turnNumber: result.turnNumber } : {}),
      ...(result.chronicler !== undefined ? { chronicler: result.chronicler } : {}),
    };
  }

  async function fork(input) {
    const { adapter, pkg, sessionId } = await ensureAdapter(input);
    checkLocation(input, adapter.readRuntimeHandles());
    const stage = stages.get(keyOf(pkg.workId, sessionId));
    const result = await adapter.fork({
      prepareCollections: stage && (info => stage.prepareFork(info, input)),
      fromTurnNumber: resolveTurn(adapter, input, { fork: true }),
      targetBranchId: input?.targetBranchId ?? null,
    });
    const snap = await decorateSnapshot(result.snapshot);
    return {
      ...snap,
      sourceSessionId: input?.sessionId ?? snap.sessionId,
      inheritedTurns: result.inheritedTurns,
      requiresRestart: false,
      checkpointIncluded: true,
    };
  }

  async function closeSession(input) {
    assertOpen();
    const pkg = requirePackage(input?.workId);
    const sessionId = safeSegment(input?.sessionId, 'main');
    const id = keyOf(pkg.workId, sessionId);
    const existing = adapters.get(id);
    if (existing) {
      const stage = stages.get(id);
      stage?.unmount();
      stages.delete(id);
      adapters.delete(id);
      try { await existing.close(); } finally { stage?.close(); }
    }
    uiLeases.delete(id);
    return {
      runtimeId: 'cooperative-rp-runtime',
      workId: pkg.workId,
      sessionId,
      status: 'closed',
      saved: true,
    };
  }

  function readUiResource({ workId, sessionId, relPath }) {
    assertOpen();
    const pkg = requirePackage(workId);
    if (stages.has(keyOf(workId, sessionId))) throw hostError('LW_UI_LEASE_INVALID', '请使用当前舞台的独立租约');
    const cleanSession = safeSegment(sessionId, '');
    if (!cleanSession || cleanSession !== sessionId) {
      throw hostError('LW_SESSION_INVALID', '会话标识无效');
    }
    const adapter = adapters.get(keyOf(pkg.workId, cleanSession));
    if (!adapter) {
      throw hostError('LW_SESSION_INVALID', '仅当前已打开的授权会话可读取作品 UI 资源');
    }
    const normalized = String(relPath ?? '').trim();
    if (!normalized) {
      throw hostError('LW_UI_ASSET_FORBIDDEN', '缺少作品 UI 资源路径');
    }
    if (normalized === '__srcdoc__' || normalized === '__srcdoc__.html') {
      const html = adapter.readUiSrcdoc();
      if (typeof html !== 'string') {
        throw hostError('LW_UI_ASSET_NOT_FOUND', '当前作品不包含单文件 srcdoc 面板');
      }
      return {
        contentType: 'text/html; charset=utf-8',
        bytes: Buffer.from(html, 'utf8'),
        path: '__srcdoc__',
      };
    }
    return adapter.readUiAsset(normalized);
  }

  function readUiResourceByLease({ leaseToken, workId, sessionId, relPath }) {
    assertOpen();
    const pkg = requirePackage(workId);
    const cleanSession = safeSegment(sessionId, '');
    if (!cleanSession || cleanSession !== sessionId) {
      throw hostError('LW_SESSION_INVALID', '会话标识无效');
    }
    const expected = uiLeases.get(keyOf(pkg.workId, cleanSession));
    if (!expected || !tokenEqual(leaseToken, expected)) {
      throw hostError('LW_UI_LEASE_INVALID', '作品 UI 只读租约无效或已过期');
    }
    return readUiResource({ workId: pkg.workId, sessionId: cleanSession, relPath });
  }

  async function close() {
    closing = true;
    for (const stage of stages.values()) stage.unmount();
    const list = [...adapters.values()];
    adapters.clear();
    uiLeases.clear();
    lwArchives.clear();
    if (lwMemory) { try { lwMemory.close(); } catch {} lwMemory = null; }
    await Promise.allSettled(list.map(adapter => adapter.close()));
    for (const stage of stages.values()) stage.close();
    stages.clear();
  }

  async function syncCommittedTurn(handles, { snapshot, turnId }) {
    const { workId, sessionId, branchId, opening } = snapshot;
    if (handles.work.opening.id !== opening.id || handles.activeBranchId !== branchId) return;
    try {
      const { archive } = await openArchive({ workId, sessionId, branchId, openingId: opening.id });
      syncLwPeopleRosterFromHandles(handles, branchId, archive, turnId || `turn:${snapshot.turnCount}`);
    } catch { /* 派生日记不阻断已落账的剧情；冷开时可从本开局重建。 */ }
  }

  function syncLwPeopleRosterFromHandles(handles, branchId, archive, latestSourceId = 'lw:opening') {
    if (!handles?.store || !archive) return;
    let branch = null;
    try { branch = handles.store.readBranch?.(branchId) ?? null; } catch { branch = null; }
    const rtState = branch?.state ?? (() => { try { return handles.store.readState?.(branchId) ?? null; } catch { return null; } })();
    const cycle = Number(rtState?.cycle ?? 1) || 1;
    const revision = Number(branch?.revision ?? rtState?.revision ?? rtState?.turn ?? 0) || 0;

    // 1. 同步玩家可见的回合剧情与场记公开笔记到统一记忆档案（严格绑定当前 workId / sessionId / branchId）
    let recentTurns = [];
    try { recentTurns = handles.store.readRecentTurns?.({ branchId, limit: 200 }) ?? []; } catch { recentTurns = []; }
    const diaryEntries = [];
    const spokenActorIds = new Set();
    for (const turn of recentTurns) {
      for (const ar of Array.isArray(turn.actorResponses) ? turn.actorResponses : []) {
        if (ar?.actorId) spokenActorIds.add(ar.actorId);
      }
      const body = String(turn.narrativeText ?? '').trim();
      if (!body) continue;
      const userText = String(turn.inputText ?? '').trim();
      const combined = userText ? `玩家：${userText}\n正文：${body}` : `正文：${body}`;
      diaryEntries.push({
        id: `lw-turn:${turn.turnNumber}`,
        kind: 'story_diary',
        title: `第${turn.turnNumber}轮`,
        text: combined,
        originalText: combined,
        sourceId: turn.turnId || `turn:${turn.turnNumber}`,
        sourceMessageId: turn.turnId || `turn:${turn.turnNumber}`,
        revision,
        knownBy: ['player'],
        cycle,
      });
    }
    let publicNotes = [];
    try { publicNotes = handles.store.searchNotes?.({ branchId, query: '', viewer: { role: 'narrator' }, limit: 100 }) ?? []; } catch { publicNotes = []; }
    for (const note of publicNotes) {
      const summary = String(note?.summary ?? '').trim();
      if (!summary) continue;
      diaryEntries.push({
        id: `lw-note:${note.noteId}`,
        kind: 'story_diary',
        title: `场记 · 第${note.turnNumber ?? 0}轮`,
        text: summary,
        originalText: summary,
        sourceId: `note:${note.noteId}`,
        sourceMessageId: `turn:${note.turnNumber ?? 0}`,
        revision,
        knownBy: ['player'],
        cycle,
      });
    }
    if (diaryEntries.length && typeof archive.sync === 'function') {
      archive.sync(diaryEntries);
    }

    // 2. 同步当前在场或已互动过的固定人物 & 动态路人（只写公开身份与关系阶段，绝不泄漏私密底档或未见面离屏角色）
    const fixedChars = handles?.work?.library?.characters?.fixed;
    const presentIds = new Set([
      ...(Array.isArray(rtState?.present) ? rtState.present : []),
      ...(Array.isArray(rtState?.presentActors) ? rtState.presentActors : []),
    ]);
    const metActors = rtState?.actors && typeof rtState.actors === 'object' ? rtState.actors : {};
    const people = [];
    if (Array.isArray(fixedChars)) {
      for (const ch of fixedChars) {
        if (!ch?.id || !ch?.name) continue;
        const actorRt = metActors[ch.id] ?? null;
        const attPlayer = actorRt?.attitudes?.player;
        const hasAttHistory = Array.isArray(attPlayer?.history) && attPlayer.history.length > 0;
        const met = presentIds.has(ch.id)
          || spokenActorIds.has(ch.id)
          || hasAttHistory
          || Boolean(actorRt?.activeStageId)
          || (Array.isArray(actorRt?.stageHistory) && actorRt.stageHistory.length > 0)
          || Boolean(actorRt?.met);
        if (!met) continue;
        const stageFromMilestone = actorRt?.activeStageId
          ? (Array.isArray(ch.stages) ? ch.stages.find(s => s.id === actorRt.activeStageId)?.label ?? actorRt.activeStageId : actorRt.activeStageId)
          : '';
        const stageFromAtt = typeof attPlayer === 'string' ? attPlayer : (attPlayer?.stage ?? '');
        const stageLabel = stageFromMilestone || stageFromAtt || '';
        const publicRole = String(ch.core?.publicRole ?? ch.core?.role ?? ch.core?.identity ?? '').trim().slice(0, 120);
        const summary = String(ch.core?.appearance ?? ch.core?.essence ?? ch.core?.identity ?? '').trim().slice(0, 180);
        people.push({
          entityId: ch.id,
          name: ch.name,
          aliases: Array.isArray(ch.aliases) ? ch.aliases : [],
          publicRole,
          summary,
          stageLabel,
          sourceId: actorRt?.firstMetSourceId ?? latestSourceId,
          revision,
        });
      }
    }
    for (const roam of Object.values(rtState?.roamingActors ?? {})) {
      if (!roam?.id || !roam?.name) continue;
      if (!presentIds.has(roam.id) && !spokenActorIds.has(roam.id)) continue;
      people.push({
        entityId: roam.id,
        name: roam.name,
        aliases: [],
        publicRole: String(roam.core?.identity ?? '路人角色').slice(0, 120),
        summary: String(roam.core?.identity ?? '').slice(0, 180),
        stageLabel: '',
        sourceId: latestSourceId,
        revision,
      });
    }
    if (people.length) syncPeopleMetRoster(archive, people, { cycle });
  }

  async function openArchive(input) {
    assertOpen();
    if (!input?.workId || !hasWork(input.workId)) return undefined;
    const sessionId = input.sessionId ?? input.memoryScope?.sessionId ?? 'main';
    const active = adapters.get(keyOf(input.workId, sessionId))?.readRuntimeHandles();
    const saved = active ? null : await readSaved(requirePackage(input.workId), sessionId);
    if (saved) bindLegacyArchive(requirePackage(input.workId), sessionId, saved);
    const openingId = active?.work.opening.id ?? saved?.opening.id;
    const branchId = active?.activeBranchId ?? saved?.branchId;
    if (!openingId || (input.opening?.id ?? input.openingId ?? openingId) !== openingId) {
      throw hostError('LW_SESSION_INVALID', '当前开局与记忆档案不一致，请重新打开存档。');
    }
    const scope = archiveScope(input.workId, sessionId, openingId, branchId);
    const key = memoryV2ScopeKey(scope);
    if ((input.memoryScope && memoryV2ScopeKey(input.memoryScope) !== key)
      || (input.branchId !== undefined && input.branchId !== branchId && input.branchId !== scope.branchId)) {
      throw hostError('LW_SESSION_INVALID', '记忆档案与当前作品、存档或分支不一致。');
    }
    const archiveDir = join(dataRoot, 'rph-0.2');
    await fs.mkdir(archiveDir, { recursive: true });
    if (!lwMemory) lwMemory = openMemoryService({ path: join(archiveDir, 'lw-packages-archive.sqlite') });
    if (!lwArchives.has(key)) {
      lwArchives.set(key, lwMemory.openArchive({
        scope,
        readContext: () => ({ playerId: 'player', cycle: 1 }),
        assertAccess: () => { if (closing) throw hostError('HOST_02_RETIRED', '活世界标准作品宿主正在关闭'); },
      }));
      // 新绑定（包括分叉）从对应的已挂载分支初始化；普通发送已有单独的落账同步。
      if (input.memoryScope && active?.activeBranchId === branchId) {
        syncLwPeopleRosterFromHandles(active, branchId, lwArchives.get(key));
      }
    }
    return { scope, archive: lwArchives.get(key) };
  }

  function bindThirdWave(hooks) {
    thirdWaveHooks = hooks || null;
  }

  async function resolveTrainerSession(input) {
    const { pkg, sessionId, adapter } = await ensureAdapter(input);
    const handles = adapter.readRuntimeHandles();
    const branchId = input?.branchId || handles.activeBranchId || 'main';
    return {
      work: handles.work,
      store: handles.store,
      engine: handles.engine,
      presetDifficultyMode: activePreset?.difficultyMode,
      scope: { runtimeId: 'lw', workId: pkg.workId, sessionId, branchId },
    };
  }

  async function exportSaved(input) {
    const snap = await snapshot(input);
    return {
      format: 'lw-work-session-export@1',
      runtimeId: 'cooperative-rp-runtime',
      protocol: snap.protocol || 'lw-work/v1',
      workId: snap.workId,
      sessionId: snap.sessionId,
      exportedAt: new Date().toISOString(),
      snapshot: snap,
    };
  }

  return Object.freeze({
    hasWork,
    readHistory(method, input) {
      assertOpen();
      const { scope, openingId, branchId } = input;
      const adapter = adapters.get(keyOf(scope.workId, scope.sessionId));
      if (!adapter || isolateNovelTrial) throw wrongHistory();
      const handles = adapter.readRuntimeHandles();
      if (handles.activeBranchId !== branchId || handles.work.opening.id !== openingId ||
          archiveScope(scope.workId, scope.sessionId, openingId, branchId).branchId !== scope.branchId) throw wrongHistory();
      const { store } = handles;
      if (store.getActiveBranchId() !== branchId) throw staleHistory();
      if (method === 'branchTree') {
        const tree = adapter.listBranches();
        return historyTree(historyHead(input, tree.revision), tree.branches);
      }
      const head = store.readStoryHead(branchId);
      const page = historyPage(historyHead(input, head.revision), input, head.turnCount, adapter.readStoryWindow);
      if (store.getActiveBranchId() !== branchId || store.readStoryHead(branchId).revision !== head.revision) throw staleHistory();
      return page;
    },
    ready: () => ready, inspectPackage, installPackage, exportPackage, handleStageHttp,
    listPackageIssues: () => structuredClone(libraryIssues),
    async stageProtocol(input, options) {
      const adapter = adapters.get(keyOf(input.workId, input.sessionId));
      const mounted = await stageFor(input).connect(input, options);
      mounts.set(adapter, mounted);
      return mounted;
    },
    // HTTP 轮询不经过协议 handle，取事件前也要复核当前档、开局和分支。
    stageCurrent(input) {
      const key = keyOf(input.workId, input.sessionId);
      const handles = adapters.get(key)?.readRuntimeHandles();
      const stage = stages.get(key)?.describe();
      return !!stage && stage.packageRevision === input.packageRevision && stage.cycle === input.cycle
        && handles?.activeBranchId === input.branchId && handles.work.opening.id === input.openingId;
    },
    commitCollection: input => stageFor(input).commit(input),
    queryCollection: input => stageFor(input).query(input),
    writingPresetContext({ workId, sessionId }, { allowBusy = false } = {}) {
      assertOpen();
      const adapter = adapters.get(keyOf(workId, sessionId));
      if (!writingPresets || isolateNovelTrial || !hasWork(workId) || !adapter)
        throw hostError('WRITING_PRESET_UNSUPPORTED', '本档写作预设仅支持已打开的活世界标准作品');
      const { work, activeBranchId, busy } = adapter.readRuntimeHandles();
      if (!allowBusy && busy) throw hostError('TURN_BUSY', '请等当前输出完成后切换写作预设');
      return { scope: archiveScope(workId, sessionId, work.opening.id, activeBranchId), work };
    },
    registerPackage, isEditable, withEditableWrite,
    readWorkPackage,
    listWorks,
    statusWorks,
    listSessions, listAnchors,
    open,
    snapshot,
    narrationMode, sessionControl,
    send,
    progress,
    cancel,
    action,
    fork,
    exportSaved,
    closeSession,
    readUiResource,
    readUiResourceByLease,
    bindThirdWave,
    resolveTrainerSession,
    openArchive,
    close,
  });
}

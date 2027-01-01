import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hostError, createAtomicJsonFile } from './batch1-02-host-support.mjs';
import { atTurnStartupOptions, normalizeAtTuning } from './rph-0.2-engine-config-service.mjs';
import { createStPanelResourceHost } from './st-panel-resource-host.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { READ_SETTING_TOOL, GREP_SETTINGS_TOOL } from '../agent-tavern-runtime/setting-tools.mjs';
import { deliveredBookFrame, watchTrialSettingPages, workshopFrameVerifier } from '../agent-tavern-runtime/writer-read-delivery.mjs';
import { READ_TOOL_RESULT_TOOL } from '../agent-tavern-runtime/tool-result-pruner.mjs';
import { resolveAgentTavernSettlementRoutes, resolveModelSlot, roleModelSlots } from '../client/runtime-shell/model-slot-inheritance.mjs';

// The initial packet establishes identity, not delivery. Both the ordinary
// loop and DSH can retire a comparison and replace a tool body with a pointer.
export function trialWriterEvidence(request, watched) {
  const { contextSelection, directBookIds, dynamicLoreInjection } = request;
  const verifyFrame = workshopFrameVerifier(request, watched);
  const settingPage = watchTrialSettingPages(request);
  const direct = new Set(directBookIds);
  const fresh = new Map(dynamicLoreInjection?.filter(row => !row.withdrawn && watched.has(row.id))
    .map(({ id, role, text }) => [id, { role, text }]));
  // Updated dynamic text follows old material. Bind the last slot at assembly,
  // never promote a replay just because the new slot disappeared in transit.
  const history = new Map();
  for (const [index, row] of (request.messages ?? []).entries()) {
    const id = row.worldbookEntryId;
    if (row.kind !== 'worldbook-history' || row.staticLore || !watched.has(id)) continue;
    history.set(index, { id, role: row.role, text: row.content });
    if (fresh.has(id)) fresh.get(id).index = index;
  }
  return messages => {
    const entries = [];
    function note(entryId, via, text, page) {
      if (!watched.has(entryId) || typeof text !== 'string' || !text.length) return;
      const partial = page?.partial || page?.truncated || page?.offset > 0;
      const delivery = partial ? 'partial' : text === watched.get(entryId) ? 'exact' : 'changed';
      const offset = page?.offset;
      entries.push({ entryId, via, delivery, ...(Number.isSafeInteger(offset) && { offset, end: offset + Array.from(text).length }) });
    }
    function fromTool(name, content, historical) {
      if (name !== READ_SETTING_TOOL && name !== GREP_SETTINGS_TOOL) return;
      let result;
      try { result = JSON.parse(content); } catch { return; }
      if (!result || result.isError) return;
      const via = historical ? 'historyRead' : name === READ_SETTING_TOOL ? 'read' : 'match';
      for (const item of result.items ?? result.byRequest ?? [result]) {
        if (item?.source === 'author-setting' || name === GREP_SETTINGS_TOOL && result.source === 'author-setting-snippets')
          note(item.id, via, item.text, item);
      }
    }
    const batch = new Map();
    let toolSlot = 0;
    for (const [index, row] of messages.entries()) {
      if (row.role === 'assistant' && row.tool_calls?.length) {
        batch.clear();
        for (const call of row.tool_calls) batch.set(call.id, call.function.name);
      }
      if (row.role === 'tool') {
        const name = batch.get(row.tool_call_id);
        if (name === READ_TOOL_RESULT_TOOL) {
          const content = settingPage?.(toolSlot, row);
          if (content) fromTool(READ_SETTING_TOOL, content, false);
        } else fromTool(name, row.content, false);
        toolSlot++;
        batch.delete(row.tool_call_id);
        continue;
      }
      const id = row.worldbookEntryId;
      if (row.staticLore && row.role === 'system') {
        if (row.kind === 'worldbook-history') note(id, 'retained', row.content);
        else for (const item of JSON.parse(row.content).retainedStaticLore) note(item.id, 'retained', item.text);
      } else if (row.kind === 'worldbook-history') {
        const original = history.get(index);
        if (!original || original.id !== id || original.role !== row.role || original.text !== row.content) continue;
        const current = fresh.get(id);
        if (current?.index !== index) note(id, 'dynamicHistory', row.content);
        else if (direct.has(id) && current.role === row.role && current.text === row.content) {
          const body = verifyFrame ? verifyFrame(index, row)?.get(id) : row.content;
          if (body === undefined) entries.push({ entryId: id, via: 'direct', delivery: 'unknown' });
          else note(id, 'direct', body);
        }
      } else if (row.worldbookEntryIds?.length) {
        const bodies = verifyFrame?.(index, row);
        for (const entryId of row.worldbookEntryIds) if (direct.has(entryId) && watched.has(entryId))
          entries.push({ entryId, via: 'direct', delivery: bodies?.get(entryId) === watched.get(entryId) ? 'exact' : 'unknown' });
      } else if (direct.has(id) && !fresh.has(id)) note(id, 'direct', row.content);
      else if (row.role === 'system' && typeof row.content === 'string') {
        const frame = deliveredBookFrame(contextSelection, index, row.content);
        for (const item of frame?.references ?? []) note(item.id, 'reference', item.text, item);
        for (const receipt of frame?.history ?? []) {
          if (!receipt.isError && !receipt.folded) fromTool(receipt.name, receipt.content, true);
        }
      }
    }
    return entries;
  };
}

const routesChanged = () => Object.assign(hostError('WORKSHOP_TRIAL_STALE', '试玩模型或游玩设置已变化，请重新核对。'), { retryable:false });

function trialTuning(config) {
  if (config === undefined) return;
  const tuning = normalizeAtTuning(config.atTuning, atTurnStartupOptions());
  tuning.stylePresetItems = tuning.stylePresetItems.filter(row => row.enabled);
  return tuning;
}

const memorySelection = block => block && { ids: block.items.map(item => item.id), text: block.text };

// The offer only describes the selection. Its private binding also checks
// the actual readers: a setting could change and change back during assembly.
async function writingSelection(work, tuning, presets) {
  const frozen = tuning === undefined && work.enginePreset?.writingPreset;
  if (frozen && !Array.isArray(frozen)) return { source: 'embedded', presetId: frozen.id, resolved: frozen };
  return presets.readNew({ work });
}

// A main selection alone is not the set of models this engine can call.
// Use its persisted slots and ordered settlement policy, never a model name
// from the card. Provider endpoints and credential references stay private.
export function candidateModelPlan({ readMain, readSlots, settings, policy, readPlayer, readConfig, writingPresets }) {
  const inspect = async card => {
    const main = await readMain();
    if (!main?.model || !main.provider) throw hostError('WORKSHOP_TRIAL_MODEL','请先选择试玩主模型。');
    const config = { ...await readSlots(), main };
    const directory = await settings?.read?.();
    if (directory?.ok !== true && !(policy.supplied && !settings?.read)) throw routesChanged();
    const roles = {};
    for (const slot of roleModelSlots.filter(slot => slot.scene === 'at')) {
      const resolved = resolveModelSlot(config,slot.id);
      const choices = slot.role === 'settlement' ? resolveAgentTavernSettlementRoutes(config)
        : [{ route: resolved.route, automatic:false }];
      roles[slot.role] = { source:resolved.source ?? slot.id, choices:choices.map(({route,automatic}) => {
        const provider = directory?.value.providers.find(row => row.id === route.provider);
        if (directory && (!provider || !Number.isSafeInteger(provider.revision))) throw routesChanged();
        return { route, automatic, ...(provider && { providerRevision:provider.revision }) };
      }) };
    }
    const tuning = trialTuning(await readConfig());
    const selection = await writingSelection(card, tuning, writingPresets);
    const styles = tuning?.stylePresetItems ?? card.enginePreset?.writingPreset;
    const playPreferences = await readPlayer();
    const memory = memorySelection(policy.readMemory());
    const writing = { source: selection.source, presetId: selection.presetId,
      name: selection.presetId === null ? null : selection.resolved.name,
      styleCount: Array.isArray(styles) ? styles.filter(row => row.enabled !== false).length : 0,
      memoryCount: memory?.ids.length ?? 0 };
    const models = { main:{ provider:main.provider, model:main.model, ...(main.reasoningEffort && { reasoningEffort:main.reasoningEffort }) },
      roles, playPreferences, playerPreferences:memory !== undefined, writing, calls:'engine-policy' };
    return { models, selection, tuning, memory };
  };
  function same(expected, current) {
    if (!isDeepStrictEqual(expected, current)) throw routesChanged();
  }
  async function describe(card) {
    const expected = await inspect(card);
    const binding = {
      async check(selected) {
        same(expected, await inspect(selected));
        if (!await policy.supported()) throw Object.assign(hostError('WORKSHOP_TRIAL_POLICY',
          '当前插件或检索授权不支持未批准选稿试玩，请核对后重新预览。'), { retryable:false });
      },
      async engineConfigFor() {
        const config = await readConfig();
        same(expected.tuning, trialTuning(config));
        return config;
      },
      writingPresets: { async read(input) {
        const chosen = await writingPresets.read(input);
        const { source, presetId, resolved } = chosen;
        same(expected.selection, { source, presetId, resolved });
        return chosen;
      } },
      transport: policy.bindMemory(block => same(expected.memory, memorySelection(block))),
    };
    return { models: expected.models, binding };
  }
  return { describe, async dispatch(trial,request) {
    const { scene,role } = request.callContext ?? {};
    const choices = Object.hasOwn(trial.models.roles,role) && trial.models.roles[role].choices;
    const choice = choices && choices.find(item => isDeepStrictEqual(item.route,request.modelSelection));
    if (scene !== 'at' || !choice) throw routesChanged();
    await trial.verify();
    trial.signal.throwIfAborted();
    return choice.providerRevision === undefined ? request : { ...request,expectedProviderRevision:choice.providerRevision };
  } };
}

const stale = () => hostError('WORKSHOP_TRIAL_SCOPE', '试玩已关闭或作品、版本、分支已变化，请重新打开本次试玩');
const playMethods = { open: 'playOpen', read: 'playRead', action: 'playAction', send: 'playSubmit', cancel: 'playCancel' };

// AT reads the current persona synchronously while assembling a turn. Only mirror
// these player choices into its own root, never the user's visits or other saves.
export function trialPreferences(persistenceRoot, read) {
  if (!read) return;
  const local = createAtomicJsonFile({ file: join(persistenceRoot, 'ui-prefs.json') });
  let last;
  return async () => {
    const { userPersona, showActionChoices } = await read() ?? {};
    const next = { ...(userPersona && { userPersona }), ...(showActionChoices !== undefined && { showActionChoices }) };
    if (!isDeepStrictEqual(last, next)) {
      await local.change(() => ({ value: next }));
      last = next;
    }
  };
}

// The workshop owns the lookup by trial ID. These ports close over one real
// engine instance; no route may resolve a formal owner with a trial binding.
export function bindTrialSession({ row, engine, grants, runtime, isLive, writerVision }) {
  const st = row.engine === 'sillytavern';
  const { identity, access } = row;
  const check = () => { if (!isLive()) throw stale(); };
  const matches = scope => {
    check();
    if (!row.binding || !isDeepStrictEqual(scope, row.binding.scope)) throw stale();
  };
  const scopeFor = id => {
    check();
    if (!row.binding || id !== row.binding.bindingId) throw hostError('PLAY_ARCHIVE_RETIRED', '请从当前试玩重新打开');
    return row.binding.scope;
  };
  if (st && access) {
    engine.cardBridge.bindGate(access.gate);
    engine.cardBridge.bindWorldbookScope(scope => { matches(scope); return () => matches(scope); });
  }
  const project = async result => {
    check();
    if (!result.memoryScope || !['workspaceId', 'runtimeId', 'workId'].every(key => result.memoryScope[key] === identity[key]) ||
        result.memoryScope.sessionId !== result.sessionId || result.workId !== row.id || result.runtimeId !== row.engine ||
        (result.stShellState && !isDeepStrictEqual(result.stShellState.cardIdentity, identity))) throw stale();
    if (!row.binding) {
      const scope = Object.freeze({ ...result.memoryScope });
      row.binding = { bindingId: randomUUID(), scope, bindingKey: memoryV2ScopeKey(scope), methods: [] };
    }
    matches(result.memoryScope);
    const imported = await row.importer?.readCustomUiBinding(result);
    const view = runtime?.projectCard
      ? await runtime.projectCard(result, identity, imported, access.gate, engine.projectCardDisplay)
      : { ...result, cardUiIdentity: identity };
    check();
    return { ...view, ...(access && { archiveBinding: row.binding }) };
  };
  // Wait for the actual engine receipt, not a synthetic session close. Closing
  // each turn discards panel actions and can cancel work still owned by AT.
  const send = async (input, prepare, signal) => {
    check();
    signal?.throwIfAborted();
    if (st) return engine.send(input);
    const view = await engine.send(input, prepare, signal);
    if (!view.settlementPendingTurnId) return view;
    return engine.snapshot({ runtimeId: row.engine, workId: row.id, sessionId: input.sessionId,
      branchId: view.memoryScope.branchId, requestId: input.requestId, waitForSettlementTurnId: view.settlementPendingTurnId });
  };
  const play = {
    playOpen: input => engine.open(input),
    playRead: input => st ? engine.read(input) : engine.snapshot(input),
    playSubmit: (input, _, signal) => send(input, undefined, signal),
    playAction: input => engine.action(input),
    playCancel: input => engine.cancel(input),
    ...(!st && { readSubmitContext: input => ({ memoryScope: engine.submitScope(input) }),
      ...(writerVision && { submitWithWriterVision: send }) }),
  };
  const run = runtime?.bindPlay ? runtime.bindPlay(play, project, row.resources.signal) : async (method, input) => project(await play[method](input));
  const host = Object.fromEntries(Object.entries(playMethods).map(([key, method]) => [key, async input => {
    check();
    if (key === 'send' || key === 'action' || key === 'open') await row.refreshPreferences?.();
    check();
    return run(method, input);
  }]));
  if (access) {
    const panelResources = createStPanelResourceHost({ gate: access.gate,
      owner: (input, compatible, publicResources) => { matches(input.scope); return engine.panelResourceOwner(input, compatible, publicResources); } });
    row.ports = {
      scopeFor, panelResources,
      playlistSource: Object.freeze({ runtimeId: row.source.runtimeId, workId: row.source.workId }),
      readResourceView: input => { check(); return st ? engine.read(input) : engine.snapshot(input); },
      stage: (method, input, checkBinding) => engine.stage(method, input, checkBinding, access.gate),
      workshopPrecheck: { [row.engine]: input => st ? engine.comparePrecheck(input) : engine.inspectDryRun(input, { compare: true }) },
      playProgress: input => engine.progress(input),
      playWorldbook: input => { matches(input.scope); return engine.readPlayWorldbook(input); },
      playBoundWorldbook: input => {
        if (st) throw stale();
        matches(input.scope); return engine.readBoundWorldbook(input);
      },
      ...(!st && { inspectAtDryRun: input => engine.inspectDryRun(input), readSubmitContext: play.readSubmitContext }),
      ...(st && { ...grants, cardBridge: engine.cardBridge,
        panelGeneration: (method, input, checkBinding) => engine.panelGeneration.invoke(method, input, checkBinding),
        refresh: () => engine.retireWork(row.id) }),
    };
  }
  return { ...host, async close() {
    row.resources.abort();
    row.ports?.panelResources.close();
    if (row.binding) runtime?.stageFrames?.retire(row.binding.scope.sessionId);
    try { await engine.close(); } finally { await access?.close(); }
  } };
}

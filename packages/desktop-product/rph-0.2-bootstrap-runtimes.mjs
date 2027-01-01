import * as fs from 'node:fs/promises';
import { mkdirSync, readFileSync } from 'node:fs';
import { hasAgentRegistrationShape } from './rph-0.2-native-save-layout.mjs';
import { identifier as agentId } from '../agent-tavern-runtime/protocol.mjs';
import { join, resolve, relative, isAbsolute, sep, dirname } from 'node:path';
import { sqliteFilename } from '../storage-port/sqlite-file.mjs';
import { randomUUID } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { createPersistentLivingWorldRuntime } from '../cooperative-rp-runtime/runtime.mjs';
import { loadDesktop02BuiltinLivingEntries } from './rph-0.2-builtin-works.mjs';
import { createCooperativeMemoryV2Bridge } from '../cooperative-rp-runtime/memory-v2-bridge.mjs';
import { createDiskOriginalReader, checkedPath, leaf, readBoundFile } from './rph-0.2-real-host-files.mjs';
import { createAtomicJsonFile, hostError } from './batch1-02-host-support.mjs';
import { inlineWorkCovers } from './work-covers.mjs';
import { noteWritingSelection } from './play-learning.mjs';
import { createAgentTavernHost02 } from './rph-0.2-agent-tavern-host.mjs';
import { createMigrationSessionBatch02 } from './rph-0.2-external-migration-service.mjs';
import { createLivingWorldHost02 } from './rph-0.2-living-world-host.mjs';
import { createLwPackageHost02 } from './rph-0.2-lw-package-host.mjs';
import { examplePacks } from '../agent-tavern-runtime/examples/registry.mjs';
import { createAgentTavernCardLibrary } from '../agent-tavern-runtime/card-library.mjs';
import { createNativeRestoreRegistry02, validateAgentRestoreScope02, validateStNativeRegistration02 } from './rph-0.2-native-restore-registry.mjs';
import { PLAY_PORT_METHODS, readPlayMethods, PLAY_READING_METHODS } from '../client/runtime-shell/play-capabilities.mjs';
import { openCooperativeAuthorRegistry } from '../client/creator-panel/src/host/cooperative-author-registry.mjs';
import { assertCooperativeAuthorProgramBinding } from '../client/creator-panel/src/host/cooperative-author-programs.mjs';
import { describeLivingWorkContents, describeStWorkContents, missingWorkContents, openingDetails } from './rph-0.2-work-contents.mjs';
import { createStPlayBinding } from './st-play-binding.mjs';
import { createTestWorkVisibility02 } from './rph-0.2-test-works.mjs';
import { bindWritingPresetSessions, createWritingPresetStore } from '../writing-presets/store.mjs';
import { parseCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';
import { createPortableGameSession } from '../compatibility/portable-game-identity.mjs';
import { createStDefinitionStore } from './st-definition-store.mjs';
import { createPublishedStCards02, stFileIdentity, stPlaySourceVersion } from './rph-0.2-card-working-copy.mjs';
import { createSessionManagementService02, listStSessionDirectory } from './rph-0.2-session-management-service.mjs';
import { restoreStCardWork02 } from './rph-0.2-card-import.mjs';
import { createStWorkZip } from './st-work-zip.mjs';
import { addAtSessions, atHistoryConflict, canAddAtSessions, canResumeAtRestore, finishAtRestore, snapshotAtWork } from './at-work-zip.mjs';
import { isDeepStrictEqual } from 'node:util';

/** Grants follow the published import, legacy ST version or native source, never an unadopted draft. */
export async function readStCardUiIdentity02({ workspaceId, workId, persistenceRoot, charactersRoot, cardRevision }) {
  const imported = /^import-([a-f0-9-]{36})\.png$/.exec(workId);
  if (!cardRevision && imported) {
    const draft = JSON.parse((await readBoundFile(join(persistenceRoot, 'card-imports', imported[1]), 'draft.json')).toString('utf8'));
    cardRevision = `draft-${draft.draftVersion ?? 0}`;
  }
  if (!cardRevision) {
    const stored = await createPublishedStCards02({ persistenceRoot }).readStored({ runtimeId: 'sillytavern', workId });
    if (stored) cardRevision = `workshop-${stored.revision}`;
  }
  if (!cardRevision) {
    const source = await fs.stat(await checkedPath(join(charactersRoot, leaf(workId))));
    cardRevision = `source-${source.mtimeMs}-${source.size}`;
  }
  return { workspaceId, runtimeId: 'sillytavern', workId, cardRevision };
}

const labels = { sillytavern: 'SillyTavern', 'agent-tavern': 'Agent-Tavern（Agent 酒馆）',
  'dsh-tavern': 'Agent-Tavern（Agent 酒馆）', 'cooperative-rp-runtime': 'Living-World（活世界）', 'social-chat-runtime': 'Live-Chat（活人群聊）' };
const fail = () => { throw hostError('NATIVE_RUNTIME_REQUIRED', '请供应本实例的原生运行端口；已导入原卡与草稿保留'); };
const transparentCarrier = bytes => {
  if (!bytes || bytes.readUInt32BE(16) !== 1 || bytes.readUInt32BE(20) !== 1 || bytes[24] !== 8 || bytes[25] !== 6) return false;
  const chunks = [];
  for (let offset = 8; offset < bytes.length; ) {
    const size = bytes.readUInt32BE(offset);
    if (bytes.toString('ascii', offset + 4, offset + 8) === 'IDAT') chunks.push(bytes.subarray(offset + 8, offset + 8 + size));
    offset += 12 + size;
  }
  const pixel = inflateSync(Buffer.concat(chunks)); return pixel.length === 5 && pixel[4] === 0;
};

// 首次开档可能早于任一客户端写入当前人设，开场宏此时就要用双端的默认称呼。
const defaultPlayerName = '玩家';

const registrationErrors = new Set([
  'CARD_IMPORT_INCOMPLETE', 'CARD_LIBRARY_INVALID', 'CARD_HEADER_MISSING', 'CARD_HEADER_INVALID', 'RESTORE_REGISTRY_INVALID',
  'CARD_RUNTIME_MISMATCH', 'CARD_VERSION_UNSUPPORTED', 'CARD_SCHEMA_VERSION_UNSUPPORTED',
  'CARD_SCHEMA_INVALID', 'CARD_DATA_INVALID', 'CARD_JSON_INVALID',
]);

// Called only on an individual registration read, never on the shared restore
// index, store opening or file publication. A programming error is not evidence
// of damage: recheck the envelope only if the decoder raised a TypeError.
function brokenRegistration(error, directory, workId) {
  if (error instanceof SyntaxError || registrationErrors.has(error.code) || error.code === 'PORTABLE_SAVE_PATH') return true;
  if (error.code === 'INPUT_INVALID') {
    try { agentId(workId); }
    catch { return true; }
  }
  if (!(error instanceof TypeError)) return false;
  const record = JSON.parse(readFileSync(join(directory, leaf(workId), 'work.json'), 'utf8'));
  return !hasAgentRegistrationShape(record, workId);
}

// Only the startup inventory is narrower. The real library owns every later read and write,
// including the occupied IDs of broken works. Neither a built-in nor a restored copy may fill one.
async function agentStartup(library, directory, savedWorks, safeMode, unavailable) {
  const restoredWorks = savedWorks.filter(row => row.runtimeId === 'agent-tavern');
  const registered = new Set(library.registeredIds());
  for (const row of restoredWorks) {
    if (row.pendingVersions === undefined) continue;
    let local;
    try {
      if (registered.has(row.workId)) local = library.readWork(row.workId);
    } catch (error) {
      if (!brokenRegistration(error, directory, row.workId)) throw error;
      unavailable.add(row.workId);
      continue;
    }
    if (!await canResumeAtRestore(row, local)) unavailable.add(row.workId);
  }
  // Ordinary registrations still go through the native safe-start dialog.
  const readWork = workId => {
    try { return library.readWork(workId); }
    catch (error) {
      if (!['CARD_IMPORT_INCOMPLETE', 'RESTORE_REGISTRY_INVALID'].includes(error.code) && brokenRegistration(error, directory, workId))
        throw hostError('CARD_LIBRARY_INVALID', '作品登记格式损坏，请用安全启动核对原件');
      throw error;
    }
  };
  if (safeMode) for (const workId of registered) {
    if (unavailable.has(workId)) continue;
    try { library.readListMetadata(workId, false); }
    catch (error) {
      if (!brokenRegistration(error, directory, workId)) throw error;
      unavailable.add(workId);
    }
  }
  return {
    cardLibrary: { ...library, readWork, registeredIds: () => [...registered].filter(id => !unavailable.has(id)) },
    packs: examplePacks.filter(pack => !unavailable.has(pack.id)),
    restoredWorks: restoredWorks.filter(row => !unavailable.has(row.workId)),
  };
}

function restoreRuntimeId(work) {
  if (work.nativeWork || work.stDefinitions !== undefined) return 'sillytavern';
  const declared = work.sessions[0]?.scope?.runtimeId ?? work.preferences?.runtimeId;
  if (declared != null) return declared;
  const card = work.card;
  if (card.format === 'agent-tavern-pack/v1' || card.packFormat === 'agent-tavern-card/v1') return 'agent-tavern';
  if (card.format === 'social-chat-pack@1') return 'social-chat-runtime';
  if (card.format === 'lw-work/v1' || card.formatVersion === 1 && card.play && card.characters) return 'cooperative-rp-runtime';
  if (card.spec?.startsWith('chara_card_') || typeof (card.data ?? card.character ?? card).name === 'string') return 'sillytavern';
}

function unreadableAgentWork(workId, title = workId) {
  return { workId, runtimeId: 'agent-tavern', title, canEdit: false, canOpen: false,
    contents: missingWorkContents('该作品登记无法读取，请核对原件') };
}

/** Real source runtime plus safe card-file preview. Native services are explicit owner ports, never fake-ready. */
export async function createDesktop02RuntimeOwner({ dataRoot, workspaceId, safeMode = false, runtimePorts = {}, cooperativeWorks, legacyLwUnavailable,
  cooperativeBackend, lwPackageModel, lwPackageBackend, lwStandardPackages, lwAnchorApproval, playResearch, agentTavernBackend, origin, stRestoreRuntime, readStPreferences, stShellModel, stAuthorStateFor, stMvuSubmitUpdateFor, approveStMvu, approveStRollPool, stageFrames, panelGeneration, scriptGrants, stAuthorScriptsFor, stSlashCommandsFor, stCardUiFor, stEjsFor, stEjsRenderer, stCardBridgeHandlers, engineConfigFor, personaFor,
  pluginsEnabled = process.env.RPH_PLUGINS === 'on', pluginMarketFactory, embeddingProvider, semanticRetriever }) {
  const writingPresets = createWritingPresetStore({ onRead: noteWritingSelection, file: join(dataRoot, 'rph-0.2', 'writing-presets.json') });
  const characters = await checkedPath(runtimePorts.sillytavern?.charactersRoot ?? join(dataRoot, 'native', 'sillytavern', 'characters'));
  const relativeRoot = relative(resolve(dataRoot), characters);
  if (!relativeRoot || isAbsolute(relativeRoot) || relativeRoot === '..' || relativeRoot.startsWith('..' + sep))
    throw hostError('NATIVE_02_CARD_ROOT', '原生卡库必须留在本实例数据根');
  await fs.mkdir(characters, { recursive: true });
  const originals = createDiskOriginalReader({ stCharactersRoot: characters });
  const definitions = createStDefinitionStore({ persistenceRoot: join(dataRoot, 'rph-0.2'), charactersRoot: characters,
    readOriginal: originals, trackOriginalSources: true });
  const publishedCards = createPublishedStCards02({ persistenceRoot: join(dataRoot, 'rph-0.2'), readOriginal: originals });
  const stZip = createStWorkZip({ dataRoot, workspaceId, characters, originals, publishedCards, definitions,
    listSaves: async workId => (await stShell.listSavedSessionsForBackup({ workId, strict: true })).get(workId) ?? [] });
  const sessionsRoot = join(dataRoot, 'preview-sessions');
  const registry = await createNativeRestoreRegistry02({ dataRoot, workspaceId });
  let savedWorks;
  try { savedWorks = await registry.read(); }
  catch (error) {
    if (!safeMode || error.code !== 'RESTORE_REGISTRY_INVALID') throw error;
    savedWorks = [];
  }
  const restoredStPending = [];
  const statusCode = value => typeof value==='string'&&/^[A-Z][A-Z0-9_]{0,95}$/.test(value)?value:undefined;
  const statusRows = (id,workId,sessions,state,details={}) => (sessions.length?sessions:[{}]).map((session,index)=>({
    id:id+':'+index,runtimeId:'sillytavern',workId,state,draftOnly:state!=='ready',
    ...(session.scope&&Object.keys(session.scope).length===5&&session.scope.workspaceId===workspaceId&&session.scope.runtimeId==='sillytavern'
      &&session.scope.workId===workId&&typeof session.scope.sessionId==='string'&&session.scope.branchId===session.scope.sessionId
      ?{sessionId:session.scope.sessionId,scope:{...session.scope}}:{}),
    ...(typeof details.nativeRestored==='boolean'?{nativeRestored:details.nativeRestored}:{}),
    ...(statusCode(details.reason)?{reason:details.reason}:{}),
    ...(statusCode(details.registrationError?.code)?{registrationError:{code:details.registrationError.code}}:{}),
    ...(['missing','incompatible','satisfied'].includes(details.requiredRuntime?.status)?{requiredRuntime:{status:details.requiredRuntime.status,
      ...(statusCode(details.requiredRuntime.error?.code)?{error:{code:details.requiredRuntime.error.code}}:{})}}:{}),
  }));
  const bindSt = async row => {
    const registration=await validateStNativeRegistration02(row,{dataRoot,workspaceId}), port=runtimePorts.sillytavern;
    if(typeof port?.bindRestoredWork!=='function')throw hostError('NATIVE_RUNTIME_REQUIRED','恢复文件已保留，须供应原生会话登记端口');
    const accepted=await port.bindRestoredWork(registration);
    if(accepted?.runtimeId!=='sillytavern'||accepted.workId!==registration.workId||
      !Array.isArray(accepted.sessions)||accepted.sessions.length!==registration.sessions.length||
      registration.sessions.some(saved=>!accepted.sessions.some(session=>session.scope&&
        Object.keys(session.scope).length===5&&Object.keys(saved.scope).every(key=>session.scope[key]===saved.scope[key]))))
      throw hostError('ST_RESTORE_REGISTRATION','原生会话登记未确认原五维身份');
    return registration;
  };
  for(const row of savedWorks.filter(row=>row.runtimeId==='sillytavern')){
    const statusId=row.restoreStatusId??'registered-'+row.dataRoot.split(/[\\/]/).at(-1);
    try{await bindSt(row);await registry.writeRestoreStatuses(statusRows(statusId,row.workId,row.sessions,'ready',{nativeRestored:true,requiredRuntime:row.requiredRuntime}));}catch(error){
      const item={workId:row.workId,runtimeId:'sillytavern',reason:error.code??'ST_RESTORE_REGISTRATION',draftOnly:true};
      try{await runtimePorts.sillytavern?.unbindRestoredWork?.(row.dataRoot);}
      catch(cleanupError){item.cleanupError={code:cleanupError.code??'ST_RESTORE_CLEANUP'};}
      restoredStPending.push(item);
      await registry.writeRestoreStatuses(statusRows(statusId,row.workId,row.sessions,'failed',{nativeRestored:true,requiredRuntime:row.requiredRuntime,
        reason:item.reason,registrationError:{code:error.code}}));}
  }
  const builtinEntries=cooperativeWorks===undefined?await loadDesktop02BuiltinLivingEntries():[];
  const programsFor=new Map(builtinEntries.filter(row=>row.workPrograms).map(row=>[row.work.id,row.workPrograms]));
  const works = [...(cooperativeWorks ?? builtinEntries.map(row=>row.work))];
  if (!legacyLwUnavailable) for (const row of savedWorks) {
    if (row.runtimeId === 'cooperative-rp-runtime' && !works.some(work => work.id === row.workId)) works.push(row.work);
  }
  const authorRoot = await checkedPath(join(dataRoot, 'workshop', 'publications'));
  await fs.mkdir(authorRoot, { recursive: true });
  // The registry opens its fixed filename internally; keep the original root for session identities.
  const registryDir = dirname(sqliteFilename(join(authorRoot, 'author-publications.sqlite')));
  const authorRegistry = openCooperativeAuthorRegistry({ dataRoot: registryDir, reservedWorkIds: works.map(row => row.id) });
  // Historical author receipts remain readable, but must not start an old runtime behind LWN.
  const publications = legacyLwUnavailable ? [] : authorRegistry.listPublished();
  const unpublished = new Set();
  const preparePublication = ({ work, instanceId }) => {
    const directory = join(authorRoot, 'sessions', leaf(instanceId)); mkdirSync(directory, { recursive: true });
    const scope = { workspaceId, runtimeId: 'cooperative-rp-runtime', workId: work.id, sessionId: instanceId, branchId: 'main' };
    let runtime;
    const memory = createCooperativeMemoryV2Bridge({ path: join(directory, 'memory-v2.sqlite'), work, scope, readState: () => runtime.inspect().state });
    try {
      runtime = createPersistentLivingWorldRuntime({ dataRoot: directory, requestState: true, work, instanceId,
        knowledge: memory.knowledge, backend: cooperativeBackend ?? { id: 'unconfigured', invoke: async () => { throw hostError('MODEL_NOT_CONFIGURED', '请供应真实协作模型端口'); } } });
      const row = { work, runtime, memory, scope, nativeRoot: directory, knowledgePath: join(directory, 'memory-v2.sqlite') };
      unpublished.add(row); return row;
    } catch (error) { memory.close(); throw error; }
  };
  const restoredSessions = new Map();
  const createRestoredLiving = async row => {
    for (const saved of row.sessions) {
      let runtime;
      const memory = createCooperativeMemoryV2Bridge({path:saved.knowledgePath,scope:saved.scope,work:row.work,readState:()=>runtime.inspect().state});
      try { runtime = createPersistentLivingWorldRuntime({dataRoot:saved.nativeRoot,requestState:true,work:row.work,instanceId:saved.scope.sessionId,
        workPrograms:programsFor.get(row.workId),
        knowledge:memory.knowledge,backend:cooperativeBackend ?? {id:'unconfigured',invoke:async()=>{throw hostError('MODEL_NOT_CONFIGURED','请供应真实协作模型端口');}}}); }
      catch(error){memory.close();throw error;}
      restoredSessions.set(row.workId+':'+saved.scope.sessionId,{work:row.work,runtime,memory,...saved});
    }
  };
  const cooperative = new Map(); let closing = false, agentTavern;
  const unavailableAgentWorks = new Set();
  const stOptions = { engineConfigFor, personaFor, defaultPlayerName, writingPresets, stageFrames, panelGeneration,
    approveStMvu, approveStRollPool, stAuthorStateFor, stMvuSubmitUpdateFor, stAuthorScriptsFor, stSlashCommandsFor,
    stCardUiFor, stEjsFor, stEjsRenderer, stCardBridgeHandlers, readStPreferences };
  const atOptions = { defaultPlayerName, stageFrames, writingPresets, pluginsEnabled, pluginMarketFactory, playResearch,
    engineConfigFor, embeddingProvider, semanticRetriever, deferHelperWorldbook: true,
    worldbookSelection: session => {
      const replay = session.turns.findLast(turn => turn.worldbookExecution?.replay)?.worldbookExecution.replay;
      return { seed: replay?.seed ?? session.sessionId, cursor: replay?.nextCursor ?? 0 };
    } };
  const agentDirectory = await checkedPath(join(dataRoot, 'native', 'agent-tavern-cards'));
  const agentCardLibrary = createAgentTavernCardLibrary({ directory: agentDirectory, savePaths: registry.agentSavePaths });
  try {
    agentTavern = await createAgentTavernHost02({ ...atOptions, dataRoot, workspaceId, backend: agentTavernBackend,
      ...await agentStartup(agentCardLibrary, agentDirectory, savedWorks, safeMode, unavailableAgentWorks), loadRegistered: true });
    for (const row of savedWorks) {
      if (row.runtimeId === 'agent-tavern' && row.pendingVersions !== undefined && !unavailableAgentWorks.has(row.workId))
        await finishAtRestore(row, { registry, library: agentCardLibrary, host: agentTavern });
    }
    for (const publication of publications) {
      const work = JSON.parse(publication.exportText); assertCooperativeAuthorProgramBinding(publication.programBinding, undefined);
      const row = preparePublication({ work, instanceId: publication.sessionId });
      unpublished.delete(row);
      restoredSessions.set(work.id + ':' + publication.sessionId, row);
      if (!cooperative.has(work.id)) cooperative.set(work.id, row);
      if (!works.some(value => value.id === work.id)) works.push(work);
    }
    for (const work of works) {
      if (cooperative.has(work.id)) continue;
      const saved = savedWorks.find(row => row.runtimeId === 'cooperative-rp-runtime' && row.workId === work.id);
      if (saved) { await createRestoredLiving(saved); cooperative.set(work.id,restoredSessions.get(work.id+':'+saved.sessions[0].scope.sessionId)); continue; }
      const directory = join(dataRoot, 'native', 'cooperative', leaf(work.id)); await fs.mkdir(directory, { recursive: true });
      const instanceId = 'desktop02-' + work.id;
      const scope = { workspaceId, runtimeId: 'cooperative-rp-runtime', workId: work.id, sessionId: instanceId, branchId: 'main' };
      let runtime;
      const memory = createCooperativeMemoryV2Bridge({ path: join(directory, 'memory-v2.sqlite'), work, scope,
        readState: () => runtime.inspect().state });
      try {
        runtime = createPersistentLivingWorldRuntime({ dataRoot: directory, requestState: true, work, instanceId,
          workPrograms:programsFor.get(work.id),
          knowledge: memory.knowledge,
          backend: cooperativeBackend ?? { id: 'unconfigured', invoke: async () => { throw hostError('MODEL_NOT_CONFIGURED', '请供应真实协作模型端口'); } } });
        memory.openArchive().sync(memory.knowledge.projectCommitted(runtime.inspect().state));
        cooperative.set(work.id, { work, runtime, memory, scope });
      } catch (error) { await runtime?.close(); memory.close(); throw error; }
    }
  } catch (error) { await Promise.allSettled([...new Set([...cooperative.values(), ...unpublished])].map(async row => { await row.runtime.close(); row.memory.close(); }).concat(agentTavern ? [agentTavern.close()] : [])); authorRegistry.close(); throw error; }
  const livingWorld = createLivingWorldHost02({ sources: cooperative, dataRoot, restoredSessions });
  const lwPackages = createLwPackageHost02({ dataRoot, workspaceId, model: lwPackageModel, teamBackend: lwPackageBackend, packages: lwStandardPackages, lwAnchorApproval, writingPresets });
  await lwPackages.ready();
  let cardCapabilityGate;
  const cardIdentityFor = ({ workId }) => readStCardUiIdentity02({ workspaceId, workId,
    persistenceRoot: join(dataRoot, 'rph-0.2'), charactersRoot: characters });
  const sourceVersionFor = ({ workId }) => stPlaySourceVersion({ workId, charactersRoot: characters, persistenceRoot: join(dataRoot, 'rph-0.2') });
  const check = () => { if (closing) throw hostError('HOST_02_RETIRED', '运行系统正在关闭'); };
  const managing = new Set();
  const playing = new Map(), settling = new Map();
  const checkPlay = input => {
    check();
    if (managing.has(input.workId)) throw hostError('SESSION_MANAGEMENT_BUSY', '存档正在管理，请在操作完成后继续游玩');
  };
  const st = await createStPlayBinding({ ...stOptions, dataRoot, workspaceId, originals, definitions,
    cardIdentityFor, sourceVersionFor, stShellModel, scriptGrants, backupStWork: stZip.snapshot,
    checkPlay, managing, external: !!runtimePorts.sillytavern });
  const { stShell } = st;
  const readPreview = async name => {
    const row = JSON.parse((await readBoundFile(sessionsRoot, name)).toString('utf8'));
    if (!row?.sessionId || name !== row.sessionId + '.json' || !row.memoryScope?.workspaceId ||
        !row.workId || !row.runtimeId || ['sessionId', 'runtimeId', 'workId'].some(k => row.memoryScope[k] !== row[k]))
      throw hostError('PLAY_SESSION_INVALID', '开场会话登记身份不匹配');
    return row;
  };
  const loadPreview = async input => {
    const row = await readPreview(leaf(input.sessionId) + '.json');
    if (row.runtimeId !== input.runtimeId || row.workId !== input.workId || row.memoryScope.workspaceId !== workspaceId)
      throw hostError('PLAY_SESSION_INVALID', '开场会话身份不匹配');
    return row;
  };
  const native = (service, method, input) => {
    const supplied = runtimePorts[input.runtimeId]; if (!supplied) return undefined;
    const fn = supplied[service]?.[method];
    if (typeof fn !== 'function') throw hostError('NATIVE_RUNTIME_METHOD_REQUIRED', '已接入原生底座未供应此方法');
    return fn.bind(supplied[service]);
  };
  const retireSession = async input => {
    const host = input.runtimeId === 'sillytavern' ? stShell : input.runtimeId === 'agent-tavern' ? agentTavern : undefined;
    if (!host?.retireSession) throw hostError('SESSION_RETIRE_BINDING', '此底座未供应会话淘汰端口');
    const retired = await host.retireSession(input);
    if (retired && host === agentTavern) settling.get(input.workId)?.delete(input.sessionId);
    return retired;
  };
  const managementOwner = createSessionManagementService02({ dataRoot, workspaceId, assertAccess: () => !closing,
    stSessionFor: input => {
      if (!stShell) throw hostError('SESSION_MANAGEMENT_BINDING', '此 ST 底座未供应存档管理 owner');
      return stShell.stSessionFor(input);
    }, agentStoreFor: (input, options) => agentTavern.agentStoreFor(input, options), retireSession,
    retireAgentReference: registry.retireAgentReference });
  const batch = createMigrationSessionBatch02({ managing, check, managementOwner, retireSession });
  // 批锁挡住新请求；反向还要排除先开始的写入（包括同作其他分支）。
  const withSessionBatch = (target, write) => batch(target, async owner => {
    const { workId } = target;
    if (playing.has(workId)) throw hostError('MIGRATION_BUSY', '作品仍在游玩，请稍后重试');
    // AT 正文可先于结算返回。只在迁入时核对曾返回 pending 的档，不延迟交稿。
    for (const sessionId of settling.get(workId) ?? []) {
      const state = await agentTavern.snapshot({ workId, sessionId });
      if (state.settlementPendingTurnId) throw hostError('MIGRATION_BUSY', '作品仍在结算，请稍后重试');
      settling.get(workId).delete(sessionId);
    }
    return write(owner);
  });
  // Older manager-created forks could copy the parent's entire sync history.
  // The fork is at the source revision. Only a later sync can belong to this save.
  async function syncBoundary(status) {
    if (!status.activeSync && !status.events?.length) return -1;
    const file = leaf(status.scope.sessionId) + '.json';
    const save = JSON.parse(await readBoundFile(join(dataRoot, 'native', 'st-shell-sessions'), file));
    const meta = save.nativeSave.records[0].chat_metadata.rph_st_shell;
    const origin = meta.forkOrigin;
    if (!origin) return -1;
    const cut = Number(origin.revision);
    if (!Number.isSafeInteger(cut) || cut < 0 || cut > meta.revision || meta.revision !== status.revision)
      throw hostError('REVISION_STALE', '无法核对分支来源，请重新读取存档');
    return cut;
  }
  const stPublication = stShell && Object.freeze({
    rememberOriginal: definitions.rememberOriginal,
    read: workId => definitions.read(workId),
    versionFor: workId => definitions.versionFor(workId),
  });
  const stDefinitions = stShell && Object.freeze({
    async readHead({ workId }) {
      check();
      const { revision, version, draftRevision } = await definitions.read(workId);
      return { workId, revision, version, draftRevision: draftRevision ?? null };
    },
    adopt: input => withSessionBatch(input, () => definitions.adopt(input)),
    invoke: (method, input) => withSessionBatch(input.scope, async () => {
      // Do not introduce a fallible disk read after a successful write.
      const writing = method === 'sync' || method === 'undo';
      const status = writing ? await stShell.saveDefinition('read', { scope: input.scope }) : await stShell.saveDefinition(method, input);
      const cut = await syncBoundary(status);
      if (method === 'undo' && status.activeSync?.revision <= cut)
        throw hostError('WORKSHOP_COPY_STALE', '只能撤销本档最近一次同步');
      const result = writing ? await stShell.saveDefinition(method, input) : status;
      return cut < 0 ? result : { ...result, events: result.events.filter(event => event.revision > cut),
        activeSync: result.activeSync?.revision > cut ? result.activeSync : null };
    }),
  });
  const duringPlay = async (input, operation) => {
    checkPlay(input);
    const { workId } = input;
    playing.set(workId, (playing.get(workId) ?? 0) + 1);
    try {
      const result = await operation();
      if (result?.runtimeId === 'agent-tavern' && result.settlementPendingTurnId) {
        if (!settling.has(workId)) settling.set(workId, new Set());
        settling.get(workId).add(result.sessionId);
      }
      return result;
    } finally {
      const left = playing.get(workId) - 1;
      if (left) playing.set(workId, left); else playing.delete(workId);
    }
  };
  // 管理操作与该作品的游玩写入互斥；先结清旧 owner，再冷读操作，最后淘汰管理期间加载的 ST owner。
  const sessionManagement = Object.freeze(Object.fromEntries(Object.keys(managementOwner).map(method => [method, async input => {
    check();
    if (['listSessions', 'readActive'].includes(method)) return duringPlay(input, () => managementOwner[method](input));
    if (managing.has(input.workId)) throw hostError('SESSION_MANAGEMENT_BUSY', '此作品已有存档管理操作');
    managing.add(input.workId);
    try {
      if (method === 'switchBranch' || input.activate === true) {
        let active;
        try { active = await managementOwner.readActive({ workId: input.workId }); }
        catch (error) {
          // Never close an owner by an unverified session ID. Only an explicit
          // switch may replace this pointer, after validating the chosen save.
          if (error.code !== 'SESSION_ACTIVE_UNREADABLE' || method !== 'switchBranch' ||
              input.runtimeId !== 'sillytavern' || !stShell) throw error;
          await stShell.retireWork(input.workId);
        }
        if (active) await retireSession(active);
      }
      await retireSession(input);
      return await managementOwner[method](input);
    } finally {
      try { if (input.runtimeId === 'sillytavern' && stShell) await stShell.retireSession(input); }
      finally { managing.delete(input.workId); }
    }
  }])));
  const stCoverUrl = pngBytes => {
    const cover = pngBytes && parseCleanRoomCard(pngBytes).cover;
    // JSON imports carry a transparent 1×1 carrier, not artwork.
    return cover?.bytes?.length && !transparentCarrier(cover.bytes) ? `data:image/png;base64,${cover.bytes.toString('base64')}` : null;
  };
  const stWorksListCache = new Map();
  const stCoverListCache = new Map();
  // These stamps invalidate cached summaries only. A formal update requires the full bound origin below.
  const listIdentity = async name => {
    const stamp = async file => stFileIdentity(await fs.lstat(file, { bigint: true }));
    const native = await stamp(join(characters, name));
    const imported = /^import-([a-f0-9-]{36})\.png$/.exec(name);
    const retained = imported ? await stamp(join(dataRoot, 'rph-0.2', 'card-imports', imported[1], 'draft.json')) : null;
    const published = await stamp(join(dataRoot, 'rph-0.2', 'workshop', 'cards', name, 'working-copy.json'))
      .catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    return { native, retained, published };
  };
  const stWorksIndexFile = join(dataRoot, 'rph-0.2', 'st-works-index-cache.json');
  let stWorksIndexLoaded = false;
  const loadStWorksDiskCache = async () => {
    if (stWorksIndexLoaded) return;
    stWorksIndexLoaded = true;
    try {
      const parsed = JSON.parse(await fs.readFile(stWorksIndexFile, 'utf8'));
      if (parsed && parsed.v === 3 && parsed.entries && typeof parsed.entries === 'object') {
        for (const [k, v] of Object.entries(parsed.entries)) {
          const row = v?.row;
          if (row?.workId === k && typeof v.stamp === 'string' && !row.coverUrl &&
              Array.isArray(row.openings) && row.openingCount === row.openings.length &&
              row.openings.every((entry, index) => entry?.label === '开场白 ' + (index + 1) && Object.keys(entry).length === 1))
            stWorksListCache.set(k, v);
        }
      }
    } catch {}
  };
  const saveStWorksDiskCache = async () => {
    try {
      await fs.mkdir(join(dataRoot, 'rph-0.2'), { recursive: true });
      const tmp = `${stWorksIndexFile}.${randomUUID()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify({ v: 3, entries: Object.fromEntries(stWorksListCache) }), { flag: 'wx' });
      await fs.rename(tmp, stWorksIndexFile).catch(async error => {
        await fs.unlink(tmp).catch(() => {});
        throw error;
      });
    } catch {}
  };
  const library = {
    async getStatus(input) {
      check(); const port = native('library', 'getStatus', input); if (port) return { ...await port(input), label: labels[input.runtimeId] };
      if (input.runtimeId === 'agent-tavern') return agentTavern.status();
      if (input.runtimeId === 'sillytavern' && stShell) return { ...stShell.status(), label: labels.sillytavern };
      return { runtimeId: input.runtimeId, state: input.runtimeId === 'cooperative-rp-runtime' ? 'ready' : 'stopped', label: labels[input.runtimeId],
        ...(input.runtimeId !== 'cooperative-rp-runtime' ? { code: 'external-port-required', message: '未接入原生底座；卡片导入与作者草稿可用' } : {}) };
    },
    async readCover({ runtimeId, workId }) {
      check();
      if (runtimePorts[runtimeId]) throw hostError('PLAY_OPERATION_UNSUPPORTED', '外接底座未提供封面端口');
      if (!(await visibility.filter([{ workId }], runtimeId)).length)
        throw hostError('LIBRARY_WORK_NOT_FOUND', '当前作品库没有此作品');
      if (runtimeId === 'agent-tavern' && agentTavern.hasWork(workId)) return agentCardLibrary.readCover(workId);
      if (runtimeId === 'sillytavern' && /\.(png|json)$/i.test(workId) && (await fs.readdir(characters)).includes(workId)) {
        return stCoverUrl((await publishedCards.read({ runtimeId, workId })).pngBytes);
      }
      throw hostError('LIBRARY_WORK_NOT_FOUND', '当前作品库没有此作品');
    },
    async listWorks(input) {
      check(); const port = native('library', 'listWorks', input);
      if (port) {
        const { includeCover, ...request } = input;
        const rows = await port(request);
        return includeCover === false ? rows.map(({ coverUrl, ...summary }) => summary) : rows;
      }
      if (input.runtimeId === 'agent-tavern') {
        const works = agentTavern.listWorks();
        const includeCover = inlineWorkCovers(input.runtimeId, works.length, input.includeCover);
        const rows = works.map(row => {
          try { return { ...row, ...openingDetails(row.contents), ...agentCardLibrary.readListMetadata(row.workId, includeCover) }; }
          catch { return unreadableAgentWork(row.workId, row.title); }
        });
        for (const workId of unavailableAgentWorks) rows.push(unreadableAgentWork(workId));
        return rows;
      }
      if (input.runtimeId === 'cooperative-rp-runtime') return [
        ...works.map(row => ({runtimeId:input.runtimeId,workId: row.id, title: row.title, canEdit: false,
          description:row.play.premise,canOpen:true,missing:[], contents: describeLivingWorkContents(row, programsFor.get(row.id)) })),
        ...lwPackages.listWorks(),
      ];
      if (input.runtimeId === 'dsh-tavern') return [];
      if (input.runtimeId !== 'sillytavern') fail();
      await loadStWorksDiskCache();
      const names = (await fs.readdir(characters)).filter(name => /\.(png|json)$/i.test(name));
      const inlineCovers = inlineWorkCovers(input.runtimeId, names.length, input.includeCover);
      const present = new Set(names);
      if (!inlineWorkCovers(input.runtimeId, names.length)) stCoverListCache.clear();
      for (const name of stCoverListCache.keys()) if (!present.has(name)) stCoverListCache.delete(name);
      const cards = new Array(names.length);
      const heads = await definitions.listHeads();
      let cacheDirty = false;
      for (const name of stWorksListCache.keys()) if (!present.has(name)) {
        stWorksListCache.delete(name); cacheDirty = true;
      }
      let cursor = 0;
      const workerCount = Math.min(8, Math.max(1, names.length));
      await Promise.all(Array.from({ length: workerCount }, async () => {
        while (cursor < names.length) {
          const idx = cursor++;
          const name = names[idx];
          try {
            const head = heads.get(name);
            const origin = head ? await sourceVersionFor({ workId: name }) : await listIdentity(name);
            if (head && head.origin !== JSON.stringify(origin))
              throw hostError('NATIVE_EDIT_CONFLICT', '底本与正式版本不一致');
            const stamp = JSON.stringify([origin, head?.version]);
            const cached = (inlineCovers ? stCoverListCache : stWorksListCache).get(name);
            const updatedAt = head?.updatedAt;
            if (cached?.stamp === stamp) {
              cards[idx] = updatedAt ? { ...cached.row, updatedAt } : cached.row;
              continue;
            }
            const { card: original, pngBytes, importedAt, createdAt } = await publishedCards.read(
              { runtimeId: input.runtimeId, workId: name }, { listNative: origin.native });
            const card = head ? (await definitions.read(name, head.version)).card : original;
            const coverUrl = inlineCovers ? stCoverUrl(pngBytes) : null;
            const data = card.data ?? card;
            const row = { workId: name, title: data.name, description: (data.description ?? '').slice(0, 600), canEdit: true,
              ...(importedAt && { importedAt }), ...(createdAt && { createdAt }),
              ...openingDetails(describeStWorkContents(card)) };
            if (stWorksListCache.get(name)?.stamp !== stamp) {
              stWorksListCache.set(name, { stamp, row }); cacheDirty = true;
            }
            const display = coverUrl ? { ...row, coverUrl } : row;
            if (inlineCovers) stCoverListCache.set(name, { stamp, row: display });
            cards[idx] = updatedAt ? { ...display, updatedAt } : display;
          } catch (error) {
            stCoverListCache.delete(name);
            if (stWorksListCache.delete(name)) cacheDirty = true;
            cards[idx] = { workId: name, title: name, canEdit: false, canOpen: false,
              contents: missingWorkContents(error.code === 'NATIVE_EDIT_CONFLICT' ? '底本与正式版本不一致，请核对原件'
                : error.code === 'ENOENT' ? '该作品卡文件不存在' : '该作品卡文件无法读取或格式无效') };
          }
        }
      }));
      if (cacheDirty) await saveStWorksDiskCache();
      return cards;
    },
    async listSessions(input) {
      check(); const port = native('library', 'listSessions', input); if (port) return port(input);
      if (input.runtimeId === 'agent-tavern') return unavailableAgentWorks.has(input.workId) ? [] : agentTavern.listSessions(input);
      if (input.runtimeId === 'cooperative-rp-runtime') return lwPackages.hasWork(input.workId) ? lwPackages.listSessions(input) : livingWorld.listSessions(input);
      const shell = input.runtimeId === 'sillytavern' && stShell;
      const rows = shell ? await listStSessionDirectory({ dataRoot, workspaceId, workId: input.workId }) : [];
      let names;
      try { names = await fs.readdir(sessionsRoot); } catch (error) { if (error.code === 'ENOENT') return rows; throw error; }
      let unreadable = 0;
      for (const name of names) {
        if (!name.endsWith('.json')) continue;
        try {
          const row = await readPreview(name);
          if (row.memoryScope.workspaceId === workspaceId && row.runtimeId === input.runtimeId && row.workId === input.workId)
            rows.push({ workId: row.workId, sessionId: row.sessionId, title: '开场预览', ...(shell && { draftOnly: true }) });
        } catch { unreadable++; }
      }
      // Unknown ownership is a library warning, never a session associated with this work.
      if (unreadable) rows.push({ draftOnly: true, canResume: false, code: 'PREVIEW_SESSION_UNREADABLE',
        title: '有 ' + unreadable + ' 份旧预览无法读取或确认归属，原件已保留' });
      return rows;
    },
    async open(input) {
      const port = native('library', 'open', input); if (port) return port(input);
      if (input.intent === 'edit') fail();
      const row = await play.playOpen(input);
      return { runtimeId: row.runtimeId, workId: row.workId, sessionId: row.sessionId, status: 'ready',
        view: { url: origin() + '/rph-0.2' } };
    },
    async confirmOpen(input) { const port = native('library', 'confirmOpen', input); if (port) return port(input);
      await play.playRead(input); return { runtimeId: input.runtimeId, workId: input.workId, sessionId: input.sessionId, status: 'ready' }; },
    async close(input) { checkPlay(input); const port = native('library', 'close', input); return port ? port(input) : input.runtimeId === 'agent-tavern' ? agentTavern.closeSession(input)
      : input.runtimeId === 'cooperative-rp-runtime' ? (lwPackages.hasWork(input.workId) ? lwPackages.closeSession(input) : livingWorld.closeSession(input)) : input.runtimeId === 'sillytavern' ? play.playClose(input) : { status: 'closed' }; },
    async openManager(input) { const port = native('library', 'openManager', input); return port ? port(input) : fail(); },
    async closeManager(input) { const port = native('library', 'closeManager', input); return port ? port(input) : { status: 'closed', saved: false, managementReleased: true }; },
  };
  const lwnHistory = runtimePorts['cooperative-rp-runtime']?.play?.readLwnHistory;
  const play = {
    playWorldbook(input) {
      const { scope } = input;
      checkPlay(scope);
      if (!runtimePorts[scope.runtimeId]) {
        if (scope.runtimeId === 'agent-tavern') return agentTavern.readPlayWorldbook(input);
        if (scope.runtimeId === 'sillytavern') return stShell.readPlayWorldbook(input);
      }
      throw hostError('PLAY_OPERATION_UNSUPPORTED', '当前运行系统未提供作品世界书');
    },
    playBoundWorldbook(input) {
      checkPlay(input.scope);
      if (runtimePorts[input.scope.runtimeId] || input.scope.runtimeId !== 'agent-tavern')
        throw hostError('ST_API_SCOPE', '当前运行系统未提供 AT 绑定书');
      return agentTavern.readBoundWorldbook(input);
    },
    ...(!runtimePorts['cooperative-rp-runtime'] && { lwSessionControl(method, input) {
      checkPlay(input);
      if (input.runtimeId !== 'cooperative-rp-runtime' || !lwPackages.hasWork(input.workId))
        throw hostError('PLAY_OPERATION_UNSUPPORTED', '仅活世界作品包支持分支控制');
      return lwPackages.sessionControl(method, input);
    } }),
    narrationMode(input) {
      checkPlay(input);
      if (runtimePorts[input.runtimeId] || input.runtimeId !== 'cooperative-rp-runtime' || !lwPackages.hasWork(input.workId))
        throw hostError('PLAY_OPERATION_UNSUPPORTED', '仅活世界作品包支持会话视角');
      return lwPackages.narrationMode(input);
    },
    workshopPrecheck: {
      ...(stShell && { sillytavern(input) {
        checkPlay(input.scope);
        return stShell.comparePrecheck(input);
      } }),
      ...(!runtimePorts['agent-tavern'] && { 'agent-tavern'(input) {
        checkPlay(input.scope);
        return agentTavern.inspectDryRun(input, { compare: true });
      } }),
    },
    ...(!runtimePorts['agent-tavern'] && { inspectAtDryRun(input) {
      checkPlay(input.scope);
      return agentTavern.inspectDryRun(input);
    } }),
    // historyEngines also grants the stage access to an archive. LWN only exposes the reader.
    historyEngines: ['sillytavern', 'agent-tavern', 'cooperative-rp-runtime'].filter(id => !runtimePorts[id]),
    turnStateChangeEngines: runtimePorts['agent-tavern'] ? [] : ['agent-tavern'],
    ...(lwnHistory && { readLwnHistory(method, input) {
      return duringPlay(input.scope, () => lwnHistory(method, input));
    } }),
    readHistory(method, input) {
      const { runtimeId, workId } = input.scope;
      const owner = runtimeId === 'sillytavern' ? stShell : runtimeId === 'agent-tavern' ? agentTavern
        : lwPackages.hasWork(workId) ? lwPackages : null;
      if (!owner?.readHistory) throw hostError('PLAY_OPERATION_UNSUPPORTED', '当前底座未接入历史窗口');
      return duringPlay(input.scope, () => owner.readHistory(method, input));
    },
    ...(stShell && { stSwipeHistory(method, input, checkBinding) {
      return duringPlay(input.scope, () => stShell.swipeHistory(method, input, checkBinding));
    } }),
    ...(stageFrames && stShell && { stStage(method, input, checkBinding) {
      checkPlay(input.scope);
      const owner = input.scope.runtimeId === 'agent-tavern' ? agentTavern : stShell;
      return duringPlay(input.scope, () => owner.stage(method, input, checkBinding, cardCapabilityGate));
    } }),
    ...(stShell?.panelGeneration && {
      panelGeneration(method, input, checkBinding) {
        if (method === 'prepare' || method === 'generate') checkPlay(input.scope);
        return stShell.panelGeneration.invoke(method, input, checkBinding);
      },
      retirePanelGeneration(sessionId) {
        stageFrames?.retire(sessionId);
        stShell.panelGeneration.retire(sessionId);
      },
    }),
    ...st.grants,
    playProgress(input) {
      checkPlay(input);
      if (input.protocol === 'lwn/v1') {
        const port = runtimePorts['cooperative-rp-runtime']?.play;
        return port?.playProgress ? port.playProgress(input) : null;
      }
      if (runtimePorts[input.runtimeId]) return null;
      if (input.runtimeId === 'sillytavern') return stShell.progress(input);
      if (input.runtimeId === 'agent-tavern') return agentTavern.progress(input);
      if (input.runtimeId !== 'cooperative-rp-runtime') return null;
      return lwPackages.progress(input);
    },
    refreshSandbox() { return stShell?.refreshSandbox(); },
    bindCardCapabilityGate(gate) { cardCapabilityGate = gate; st.bindGate(gate); agentTavern.bindCardCapabilityGate(gate); },
    async retireCardCapabilityWork(card) {
      if (card.runtimeId !== 'sillytavern' || !stShell) return;
      check();
      if (managing.has(card.workId)) throw hostError('SESSION_MANAGEMENT_BUSY', '此作品已有存档管理操作');
      managing.add(card.workId);
      try { await stShell.retireWork(card.workId); }
      finally { managing.delete(card.workId); }
    },
    async playStatus(input) {
      check(); const port = native('play', 'playStatus', input);
      if (port) {
        const status = await port(input), declared = readPlayMethods(status), actual = runtimePorts[input.runtimeId].play;
        const playMethods = PLAY_PORT_METHODS.filter(method => typeof actual[method] === 'function' && (declared === undefined || declared.includes(method)));
        const unifiedPlay = status.unifiedPlay === true && PLAY_READING_METHODS.every(method => playMethods.includes(method));
        return { ...status, playMethods, unifiedPlay,
          chatFork: unifiedPlay && status.chatFork !== false && playMethods.includes('playFork'),
          archiveExport: unifiedPlay && status.archiveExport !== false && playMethods.includes('playExport') };
      }
      if (input.runtimeId === 'sillytavern' && stShell) return stShell.status();
      const playMethods = input.runtimeId === 'agent-tavern' || input.runtimeId === 'cooperative-rp-runtime'
        ? ['playStatus','playOpen','playRead','playSubmit','playCancel','playClose']
        : input.runtimeId === 'sillytavern' ? ['playStatus','playOpen','playRead','playClose'] : ['playStatus'];
      if (input.runtimeId === 'agent-tavern') return { ...await agentTavern.status(), playMethods: [...playMethods, 'playAction', 'playFork', 'playExport'], playDiagnostics: true,
        chatFork: true, archiveExport: true, requestOutcomeQuery: true, canCreate: true, works: agentTavern.listWorks() };
      if (input.runtimeId === 'cooperative-rp-runtime') return { runtimeId: input.runtimeId, unifiedPlay: true,
        playMethods: [...playMethods, 'playAction', 'playFork', 'playExport'], chatFork: true, archiveExport: true, turnModeSelection: true, requestOutcomeQuery: true,
        works: [...[...cooperative.values()].map(row => ({ workId: row.work.id, sessionId: row.runtime.instanceId, title: row.work.title })), ...lwPackages.statusWorks()] };
      return { runtimeId: input.runtimeId, unifiedPlay: input.runtimeId !== 'dsh-tavern', canCreate: input.runtimeId === 'sillytavern',
        playMethods, ...(input.runtimeId === 'cooperative-rp-runtime' ? { turnModeSelection: true } : {}),
        previewOnly: input.runtimeId === 'sillytavern', works: input.runtimeId === 'cooperative-rp-runtime'
          ? [...cooperative.values()].map(row => ({ workId: row.work.id, sessionId: row.runtime.instanceId, title: row.work.title })) : [] };
    },
    async playOpen(input) {
      checkPlay(input); const port = native('play', 'playOpen', input); if (port) return port(input);
      if (input.runtimeId === 'agent-tavern') {
        if (unavailableAgentWorks.has(input.workId)) throw hostError('LIBRARY_WORK_UNREADABLE', '作品登记无法读取，请先恢复原件');
        // A cached engine can outlive a broken registration. Do not create an orphan save from it.
        if (!input.sessionId && agentTavern.hasWork(input.workId)) {
          try { agentCardLibrary.readListMetadata(input.workId, false); }
          catch { throw hostError('LIBRARY_WORK_UNREADABLE', '作品登记无法读取，请核对原件后再开新档'); }
        }
        return agentTavern.open(input);
      }
      if (input.runtimeId === 'cooperative-rp-runtime') return lwPackages.hasWork(input.workId) ? lwPackages.open(input) : livingWorld.snapshot(input);
      if (input.runtimeId !== 'sillytavern') fail();
      if (input.sessionId) {
        try { return await loadPreview(input); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      if (stShell) return stShell.open(input);
      if (input.sessionId) return loadPreview(input);
      const { card } = await originals(input), data = card.data ?? card, sessionId = randomUUID();
      const row = { runtimeId: input.runtimeId, workId: input.workId, sessionId, revision: '0', previewOnly: true,
        messages: [{ messageId: 'opening', role: 'assistant', text: data.first_mes ?? '' }], actions: [],
        generation: { state: 'idle', runId: null }, surface: null,
        memoryScope: { workspaceId, runtimeId: input.runtimeId, workId: input.workId, sessionId, branchId: 'main' } };
      await fs.mkdir(sessionsRoot, { recursive: true });
      await createAtomicJsonFile({ file: join(sessionsRoot, sessionId + '.json') }).change(() => ({ value: row, result: true }));
      return row;
    },
    async playRead(input) { checkPlay(input); const port = native('play', 'playRead', input); if (port) return port(input);
      if (input.runtimeId === 'agent-tavern') return agentTavern.snapshot(input);
      if (input.runtimeId === 'cooperative-rp-runtime') return lwPackages.hasWork(input.workId) ? lwPackages.snapshot(input) : livingWorld.snapshot(input);
      try { return await loadPreview(input); } catch (error) { if (error.code !== 'ENOENT' || !stShell) throw error; }
      return stShell.read(input); },
    readSubmitContext(input) {
      const external = runtimePorts[input.runtimeId]?.play;
      if (external?.readSubmitContext) {
        checkPlay(input);
        return external.readSubmitContext(input);
      }
      if (input.runtimeId !== 'agent-tavern' || runtimePorts[input.runtimeId]) return play.playRead(input);
      checkPlay(input);
      return { memoryScope: agentTavern.submitScope(input) };
    },
    async submitWithWriterVision(input, prepare, signal) {
      if (runtimePorts[input.runtimeId] || !agentTavernBackend?.resolveWriterSelection)
        return play.playSubmit(await prepare(input.modelSelection), undefined, signal);
      checkPlay(input);
      return agentTavern.send(input, async writer => {
        const prepared = await prepare(writer);
        checkPlay(input);
        return prepared;
      }, signal);
    },
    async playSubmit(input, options, signal) {
      signal?.throwIfAborted();
      checkPlay(input); const port = native('play', 'playSubmit', input);
      if (port && runtimePorts[input.runtimeId].play.acceptsSubmitSignal) return port(input, options, signal);
      if (port) return options === undefined ? port(input) : port(input, options);
      if (input.runtimeId === 'agent-tavern') return agentTavern.send(input, undefined, signal);
      if (input.runtimeId === 'sillytavern' && stShell) return stShell.send(input);
      if (input.runtimeId !== 'cooperative-rp-runtime') fail();
      return lwPackages.hasWork(input.workId) ? lwPackages.send(input, signal) : livingWorld.send(input, options, signal);
    },
    async playCancel(input) { const port = native('play', 'playCancel', input); if (port) return port(input);
      if (input.runtimeId === 'agent-tavern') return agentTavern.cancel(input);
      if (input.runtimeId === 'sillytavern' && stShell) return stShell.cancel(input);
      return input.runtimeId === 'cooperative-rp-runtime' ? (lwPackages.hasWork(input.workId) ? lwPackages.cancel(input) : livingWorld.cancel(input)) : this.playRead(input); },
    async playClose(input) { checkPlay(input); const port = native('play', 'playClose', input); return port ? port(input) : input.runtimeId === 'agent-tavern' ? agentTavern.closeSession(input)
      : input.runtimeId === 'cooperative-rp-runtime' ? (lwPackages.hasWork(input.workId) ? lwPackages.closeSession(input) : livingWorld.closeSession(input)) : input.runtimeId !== 'sillytavern' || (await this.playRead(input)).previewOnly ? { status: 'closed' } : stShell.closeSession(input); },
  };
  for (const method of ['playAction', 'playCloseOutcome', 'playFork', 'playExport', 'playDiagnostics']) play[method] = async input => {
    checkPlay(input);
    if (method === 'playAction' && ['st.variables.repair', 'st.variables.undo'].includes(input.actionId)) {
      if (!stShell || input.runtimeId !== 'sillytavern') throw hostError('PLAY_OPERATION_UNSUPPORTED', '仅同进程 ST 会话支持变量修复');
      return stShell.action(input);
    }
    const port = native('play', method, input); if (port) return port(input);
    if (input.runtimeId === 'sillytavern' && stShell) {
      if (method === 'playAction') return stShell.action(input);
      if (method === 'playFork') return stShell.fork(input);
      if (method === 'playExport') return withSessionBatch(input, () => stShell.exportSaved(input));
    }
    if (input.runtimeId === 'agent-tavern') {
      if (method === 'playAction') return agentTavern.action(input);
      if (method === 'playFork') return agentTavern.fork(input);
      if (method === 'playExport') return agentTavern.exportSaved(input);
      if (method === 'playDiagnostics') return agentTavern.readDiagnostics(input);
    }
    if (input.runtimeId === 'cooperative-rp-runtime') {
      if (lwPackages.hasWork(input.workId)) {
        if (method === 'playAction') return lwPackages.action(input);
        if (method === 'playFork') return lwPackages.fork(input);
        if (method === 'playExport') return lwPackages.exportSaved(input);
      }
      if (method === 'playAction') return livingWorld.action(input);
      if (method === 'playFork') return livingWorld.fork(input);
      if (method === 'playExport') return livingWorld.exportSaved(input);
    }
    return fail();
  };
  // 不串行化正常游玩；停止始终可以到达原 run。
  for (const [service, methods] of [[play, ['playOpen', 'playRead', 'playSubmit', 'submitWithWriterVision', 'playAction', 'playFork', 'playClose']],
    [library, ['listSessions', 'close']]]) {
    for (const method of methods) {
      const invoke = service[method];
      service[method] = function (input, ...args) {
        const run = () => invoke.call(this, input, ...args);
        return ['sillytavern', 'agent-tavern'].includes(input.runtimeId) ? duringPlay(input, run) : run();
      };
    }
  }
  const writingContexts = new Map();
  for (const [id, host] of [['agent-tavern', agentTavern], ['sillytavern', stShell], ['cooperative-rp-runtime', lwPackages]]) {
    if (runtimePorts[id] || !host?.writingPresetContext) continue;
    writingContexts.set(id, (input, options) => {
      checkPlay(input);
      return host.writingPresetContext(input, options);
    });
  }
  const visibility = createTestWorkVisibility02({ root: join(dataRoot, 'rph-0.2') });
  const listLibraryWorks = library.listWorks;
  library.listWorks = async input => visibility.filter(await listLibraryWorks(input), input.runtimeId);
  const planAgentRestore = async (work, scope) => {
    const conflict = (message, copyable = false) => ({ conflict: { message, copyable } });
    if (unavailableAgentWorks.has(work.id)) return conflict('同名作品登记损坏，不能覆盖，请先恢复原件');
    if (!agentTavern.hasWork(work.id)) return {};
    if (!work.sessions.length) return conflict('作品库已有同名 Agent-Tavern 作品，恢复不覆写', true);
    validateAgentRestoreScope02(work, workspaceId);
    const current = agentCardLibrary.readWork(work.id);
    if (!isDeepStrictEqual(current.pack, work.card.pack ?? work.card))
      return conflict('恢复作品与当前 Agent-Tavern 原作内容不同，不能覆盖');
    const mismatch = atHistoryConflict(work.atDefinitions?.versions ?? [], current);
    if (mismatch) return conflict(mismatch);
    const local = await agentTavern.listSessions({ workId: work.id });
    if (!local.length) return {};
    if (scope === 'machine' && canAddAtSessions({ dataRoot, work, current, host: agentTavern, local })) return { appendTo: current };
    return conflict('当前作品已有游戏保存，恢复不覆写');
  };
  const restoreStWork = (work, { onConflict, inspectOnly }) => withSessionBatch({ workId: work.id }, async () => {
    if (work.stDefinitions !== undefined) return stZip.restore(work, { onConflict, inspectOnly });
    if (work.sessions.some(s => s.nativeSave?.records?.[0]?.chat_metadata?.rph_st_card_sync !== undefined))
      throw hostError('BACKUP_STRUCTURE', '存档已有作品绑定但缺少版本清单，请从原库重新导出');
    const restoreCard = () => restoreStCardWork02({ work, stCharactersRoot: characters,
      root: join(dataRoot, 'rph-0.2', 'card-imports'), onConflict, allowExisting: work.sessions.length > 0, inspectOnly });
    // An unbound chat would silently follow the destination's published edition.
    // The legacy ZIP contains no evidence that this was its original version.
    const checkEdition = async () => {
      if (await definitions.versionFor(work.id) || await publishedCards.readStored({ runtimeId: 'sillytavern', workId: work.id }))
        throw hostError('BACKUP_CONFLICT', '目标作品已有正式版本，旧存档缺少版本证明，请从原库重新导出或在空库恢复');
    };
    if (inspectOnly) {
      if (!work.sessions.length) return restoreCard();
      await stShell.restoreSaved(work, { inspectCard: restoreCard });
      return checkEdition();
    }
    if (work.sessions.length) await checkEdition();
    const restored = work.sessions.length ? await stShell.restoreSaved(work, { restoreCard }) : await restoreCard();
    return { sourceId: work.id, workId: restored.workId, runtimeId: 'sillytavern', copied: restored.copied,
      sessions: restored.sessions ?? [] };
  });
  return { library, play, sessionManagement, withSessionBatch, stDefinitions, stPublication, characters, publishedCards, cooperative, agentTavern, agentCardLibrary, livingWorld, lwPackages, stShell,
    assertBackupReadable(workId) {
      if (workId === undefined) registry.assertAvailable();
      if (workId === undefined ? unavailableAgentWorks.size : unavailableAgentWorks.has(workId))
        throw hostError('BACKUP_WORK_UNREADABLE', '有作品登记无法读取，不能导出不完整的备份');
    },
    readReplayCheckpoint(scope) {
      checkPlay(scope);
      const store = agentTavern.agentStoreFor(scope);
      const nativeSave = store.read(scope.sessionId);
      if (nativeSave.pendingSubmission) throw hostError('TURN_BUSY', '此档仍有未决输入');
      return createPortableGameSession({ scope, nativeSave, pack: store.pack });
    },
    trialOptions: { stOptions, atOptions, sourceDenials: st.sourceDenials },
    stCardBridge: stShell && { ...stShell.cardBridge, invoke(method, input) { return duringPlay(input, () => stShell.cardBridge.invoke(method, input)); } }, restoredStPending, authorRegistry,
    writingPresets: bindWritingPresetSessions(writingPresets, writingContexts),
    workProgramsFor: work => programsFor.get(work.id), legacyLwUnavailable,
    async publishAuthor(approved) {
      check();
      if (legacyLwUnavailable) throw hostError(legacyLwUnavailable.code, legacyLwUnavailable.message);
      assertCooperativeAuthorProgramBinding(approved.programBinding, undefined);
      let prepared;
      try {
        const target = authorRegistry.publish(approved, input => { prepared = preparePublication(input); });
        if (prepared) {
          unpublished.delete(prepared);
          restoredSessions.set(target.workId + ':' + target.sessionId, prepared);
          if (!cooperative.has(target.workId)) { cooperative.set(target.workId, prepared); works.push(prepared.work); }
        }
        return target;
      } catch (error) {
        if (prepared) { try { await prepared.runtime.close(); prepared.memory.close(); unpublished.delete(prepared); }
          catch (cleanupError) { error.cleanupError = cleanupError; } }
        throw error;
      }
    },
    async snapshotAtWorks(only) {
      const ids = only === undefined ? agentCardLibrary.registeredIds() : [only];
      const targets = await visibility.filter(ids.map(workId => ({ workId })), 'agent-tavern');
      const works = [];
      for (const { workId } of targets) {
        if (!agentTavern.hasWork(workId)) {
          if (only !== undefined) continue;
          throw hostError('BACKUP_WORK_UNREADABLE', '作品尚未完成登记，不能导出不完整的备份。');
        }
        const item = await withSessionBatch({ workId }, () => snapshotAtWork({ workId, workspaceId,
          library: agentCardLibrary, host: agentTavern,
          skipUnplayedDemo: only === undefined && examplePacks.some(pack => pack.id === workId) }));
        if (item) works.push(item);
      }
      return works;
    },
    async snapshotStWorks(workId) {
      if (!stShell) return [];
      if (workId) return withSessionBatch({ workId }, async () => {
        const saved = await stShell.listSavedSessionsForBackup({ workId, strict: true });
        if (!saved.has(workId) && !stZip.heads().includes(workId)) return [];
        return [await stZip.snapshot(workId, saved.get(workId) ?? [])];
      });
      const saves = await stShell.listSavedSessionsForBackup({ workId, strict: true });
      const ids = new Set([...saves.keys(), ...stZip.heads()]);
      const results = [];
      for (const id of ids) results.push(await withSessionBatch({ workId: id }, () => stZip.snapshot(id, saves.get(id) ?? [])));
      return results;
    },
    async readRestoreStatus() {
      if (registry.unavailable) return { pending: [], registryUnavailable: true,
        reasons: ['RESTORE_REGISTRY_INVALID'], quarantinedCount: 1 };
      return { pending: (await registry.readRestoreStatuses()).map(({ id, ...row }) => row) };
    },
    async restoreNativeWorks(restoredWorks, { onConflict = 'report', inspectOnly = false, scope } = {}) {
      check(); registry.assertAvailable();
      const sessions = [], pending = [], restoredWorkMappings = [], conflicts = [];
      if (inspectOnly) {
        for (const work of restoredWorks) {
          const runtimeId = restoreRuntimeId(work);
          if (work.stDefinitions !== undefined || runtimeId === 'sillytavern' && !work.nativeWork && stShell) {
            try { await restoreStWork(work, { onConflict, inspectOnly }); }
            catch (error) {
              if (error.code !== 'BACKUP_CONFLICT') throw error;
              conflicts.push({ id: work.id, runtimeId, reason: error.code, message: error.message,
                ...(work.stDefinitions === undefined && work.sessions.length ? { copyable: false } : {}) });
            }
            continue;
          }
          if (runtimeId !== 'agent-tavern') continue;
          const { conflict } = await withSessionBatch({ workId: work.id }, () => planAgentRestore(work, scope));
          if (conflict) conflicts.push({ id: work.id, runtimeId, reason: 'BACKUP_CONFLICT', ...conflict });
        }
        return { conflicts };
      }
      for (const work of restoredWorks) {
        const runtimeId = restoreRuntimeId(work);
        try {
        if (work.nativeWork) {
          let native;const statusId=randomUUID(),workId=work.nativeWork.workId;
          await registry.writeRestoreStatuses(statusRows(statusId,workId,work.sessions,'pending'));
          try{
            native=await registry.restoreSt(work,stRestoreRuntime??runtimePorts.sillytavern?.restoreRuntime);
            if(!native.restored||!native.registration)throw hostError(native.registrationError?.code??'ST_RESTORE_REGISTRATION','原恢复文件未登记');
            const registration={...await bindSt(native.registration),restoreStatusId:statusId};
            await registry.record(registration);
            await registry.writeRestoreStatuses(statusRows(statusId,workId,registration.sessions,'ready',{nativeRestored:true,requiredRuntime:native.requiredRuntime}));
            sessions.push(...registration.sessions.map(row=>({...row.scope,scope:row.scope,canResume:true})));
            restoredWorkMappings.push({ sourceId: work.id, workId, runtimeId: 'sillytavern', copied: false });
          }catch(error){
            let cleanupError;
            if(native?.registration)try{await runtimePorts.sillytavern?.unbindRestoredWork?.(native.registration.dataRoot);}
              catch(failure){cleanupError={code:failure.code??'ST_RESTORE_CLEANUP'};}
            pending.push({workId:work.id,runtimeId:'sillytavern',reason:typeof runtimePorts.sillytavern?.bindRestoredWork!=='function'
                ?'native-session-registration-required':error.code??'ST_RESTORE_REGISTRATION',draftOnly:true,
              registrationError:{code:error.code??'ST_RESTORE_REGISTRATION'},
              ...(cleanupError&&{cleanupError}),
              nativeRestored:native?.restored??false,requiredRuntime:native?.requiredRuntime,dataRoot:native?.dataRoot});
            await registry.writeRestoreStatuses(statusRows(statusId,workId,work.sessions,'failed',{nativeRestored:native?.restored??false,
              requiredRuntime:native?.requiredRuntime,reason:error.code??'ST_RESTORE_REGISTRATION',registrationError:{code:error.code}}));
          }
          continue;
        }
        if (legacyLwUnavailable && runtimeId === 'cooperative-rp-runtime') {
          pending.push({ workId: work.id, runtimeId, reason: legacyLwUnavailable.code, draftOnly: true });
          continue;
        }
        if (!work.sessions.length && runtimeId === 'cooperative-rp-runtime') {
          pending.push({ workId: work.id, runtimeId, reason: 'native-restore-required', draftOnly: true });
          continue;
        }
        if (runtimeId === 'sillytavern' && stShell) {
          const { sessions: loaded, ...mapping } = await restoreStWork(work, { onConflict, inspectOnly });
          restoredWorkMappings.push(mapping);
          sessions.push(...loaded);
          continue;
        }
        if (runtimeId === 'agent-tavern') {
          const adopted = await withSessionBatch({ workId: work.id }, async () => {
            const { conflict, appendTo } = await planAgentRestore(work, scope);
            if (appendTo) return addAtSessions({ dataRoot, work, current: appendTo });
            let selected = work;
            if (conflict) {
              if (!conflict.copyable || onConflict !== 'copy') throw hostError('BACKUP_CONFLICT', conflict.message);
              const id = randomUUID(), pack = work.card.pack ?? work.card;
              selected = { ...work, id, card: { ...pack, id } };
            }
            const row = await registry.restoreAgent(selected);
            await registry.record(row);
            await finishAtRestore(row, { registry, library: agentCardLibrary, host: agentTavern });
            return row;
          });
          sessions.push(...adopted.sessions.map(row=>({...row.scope,scope:row.scope,canResume:true})));
          restoredWorkMappings.push({ sourceId: work.id, workId: adopted.workId, runtimeId, copied: work.id !== adopted.workId });
          continue;
        }
        if (runtimeId !== 'cooperative-rp-runtime') { pending.push({workId:work.id,runtimeId,reason:'native-restore-required',draftOnly:true}); continue; }
        if ((await registry.read()).some(row=>row.runtimeId===runtimeId&&row.workId===work.id)) throw hostError('BACKUP_CONFLICT','该恢复作品已登记');
        const original = cooperative.get(work.id);
        if (original && original.runtime.readSavedMessages().messages.length > 1) throw hostError('BACKUP_CONFLICT','当前作品已有游戏保存，恢复不覆写');
        const adopted = await registry.restoreLiving(work);
        await createRestoredLiving(adopted);
        if (original) { await original.runtime.close(); original.memory.close(); }
        cooperative.set(work.id,restoredSessions.get(work.id+':'+adopted.sessions[0].scope.sessionId));
        if (!works.some(row=>row.id===work.id)) works.push(work.card);
        await registry.record(adopted);
        sessions.push(...adopted.sessions.map(row=>({...row.scope,scope:row.scope,canResume:true})));
        restoredWorkMappings.push({ sourceId: work.id, workId: work.id, runtimeId, copied: false });
        } catch (error) {
          if (error.code !== 'BACKUP_CONFLICT') throw error;
          conflicts.push({ id: work.id, reason: error.code, message: error.message });
          pending.push({ workId: work.id, runtimeId,
            reason: error.code, message: error.message, draftOnly: true });
        }
      }
      return { sessions, pending, restoredWorkMappings, conflicts, draftOnly: restoredWorkMappings.length === 0 || pending.length > 0 };
    },
    async openArchive(input) {
      check();
      if (input.runtimeId === 'cooperative-rp-runtime' && runtimePorts[input.runtimeId])
        return runtimePorts[input.runtimeId].openArchive?.(input);
      if (input.runtimeId === 'agent-tavern' || input.runtimeId === 'sillytavern' && stShell) {
        const owner = input.runtimeId === 'agent-tavern' ? agentTavern.openArchive(input) : await stShell.openArchive(input);
        const ready = agentTavernBackend?.summarize && (!agentTavernBackend.isConfigured || await agentTavernBackend.isConfigured());
        return { ...owner, summarize: ready ? request => agentTavernBackend.summarize({ request }) : undefined };
      }
      if (input.runtimeId === 'cooperative-rp-runtime') return lwPackages.hasWork(input.workId) ? lwPackages.openArchive(input) : livingWorld.openArchive(input);
      return undefined;
    },
    async close() { closing = true; for (const row of cooperative.values()) row.runtime.cancel();
      await livingWorld.closeBranches();
      const results = await Promise.allSettled([...new Set([...cooperative.values(),...restoredSessions.values(),...unpublished])].map(async row => { await row.runtime.close(); row.memory.close(); })
        .concat(agentTavern.close(), lwPackages.close(), stShell ? stShell.close() : [])
        .concat(Object.values(runtimePorts).map(port => Promise.resolve().then(() => port.close()))));
      const failure = results.find(row => row.status === 'rejected'); if (failure) throw failure.reason; authorRegistry.close(); } };
}

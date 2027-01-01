import { createSandboxPolicy, identityKey, panelCapabilities } from './card-sandbox-policy.mjs';
import { createLocalDecisions } from './local-card-consent.mjs';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openSqlite } from '../storage-port/sqlite-file.mjs';
import { createMemoryArchive } from '../memory-service/v2/archive.mjs';
import { memoryV2ScopeKey } from '../memory-service/v2/scope.mjs';
import { filterSuppressedMemoryCopies } from '../social-chat-runtime/memory-policy.mjs';
import { canReadSocialOriginal } from '../social-chat-runtime/moments.mjs';
import { SOCIAL_CHAT_ADAPTER_DTO } from '../runtime-adapters/social-chat/index.mjs';
import { exportPortableBackup, restorePortableBackup, readPortableBackup } from '../compatibility/charx-and-portable-backup.mjs';
import { createCardCapabilityGate, SENSITIVE_UI_CAPABILITIES } from '../client/runtime-shell/custom-ui/capability-gate.mjs';
import { createBuiltinHelpSearch, AGENT_SKILL_IDS } from '../agent-skills/index.mjs';
import { createSocialChatRuntime, examples as socialExamples, WORK_CATALOG as socialCatalog, SOCIAL_CHAT_RUNTIME_ID,
  projectActorView, createSocialChatMemoryV2Bridge, importSocialPackJson,
  exportSocialPackJson, createWorkshopDraft } from '../social-chat-runtime/index.mjs';
import { createAtomicJsonFile, fields, hostError } from './batch1-02-host-support.mjs';
import { checkedPath, leaf, readBoundFile } from './rph-0.2-real-host-files.mjs';
import { validateAgentRestoreScope02 } from './rph-0.2-native-restore-registry.mjs';
import {WECHAT_THREE_REALMS_PACK} from '../social-chat-runtime/examples/wechat-three-realms-pack.mjs';
import { cardActiveElapsed } from '../social-chat-runtime/active-card.mjs';
import { idleTimestampAt } from '../social-chat-runtime/idle-progress.mjs';

export const ECOSYSTEM_ENDPOINTS_02 = Object.freeze({ backupExport: '/api/rph-0.2/backup/export',
  backupRestore: '/api/rph-0.2/backup/restore', uiCapabilities: '/api/rph-0.2/ui-capabilities',
  socialChat: '/api/rph-0.2/social-chat' });
const fail = message => hostError('ECOSYSTEM_02_INPUT', message);
const disclosureWarning = '备份未完成。部分内容可能包含连接资料或本机路径，无法安全保留原样。原件未改动。请先保留原目录，分别导出其他作品。Windows 可用「离线维护 → 整库备份」在本机留存。';
export const backupMessages = Object.freeze({
  ZIP_LIMIT: '便携备份超出 ZIP 限制。请保留原始卡包和原机资料，换机前先查看整库备份指引。',
  PORTABLE_SECRET: disclosureWarning,
  NATIVE_EDIT_CONFLICT: '原卡或存档的来源已经变化，备份未完成。请保留原文件，核对作品版本后再导出。',
  BACKUP_WORK_UNREADABLE: '无法核对作品、版本或存档，备份未完成。请先保留原件，核对后再导出。',
  BACKUP_PREFERENCES_UNREADABLE: '无法读取界面设置，备份未完成。请先保留原文件并核对设置。',
  MIGRATION_BUSY: '作品仍在写入，请等本次游玩或结算完成再备份。',
});
export function backupFailureMessage(error) {
  if (error.code === 'PORTABLE_SECRET' && Number.isSafeInteger(error.localDisplayRule) && error.localDisplayRule > 0)
    return `备份未完成。作品第${error.localDisplayRule}条显示规则含本机路径，无法原样放入无密钥包。原件未改动。请保留原目录和引用的外部文件。Windows 可用「离线维护 → 整库备份」在本机留存。`;
  return backupMessages[error.code];
}
const socialLocalTime = () => {
  const date = new Date(), minutes = -date.getTimezoneOffset(), sign = minutes < 0 ? '-' : '+';
  const offset = Math.abs(minutes), pad = value => String(value).padStart(2, '0');
  return new Date(date.valueOf() + minutes * 60000).toISOString().slice(0, -1)
    + `${sign}${pad(Math.floor(offset / 60))}:${pad(offset % 60)}`;
};
const zipBytes = input => {
  if (typeof input !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(input)) throw fail('请提供便携 ZIP Base64');
  return Buffer.from(input, 'base64');
};
const packs = [...Object.values(socialExamples),WECHAT_THREE_REALMS_PACK];
const safePack = pack => {
  const inspect = value => {
    if (typeof value === 'string' && /\bBearer\s+\S{16,}|\bsk-[\w-]{16,}|-----BEGIN .*PRIVATE KEY-----/i.test(value)) throw fail('群聊包包含认证文本');
    if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) {
      if (/(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|cookie|password|credentials|client[_-]?secret)$/i.test(key)) throw fail('群聊包包含凭据字段');
      inspect(item);
    }
  };
  inspect(pack); return pack;
};

// Published cards use durable local decisions; a workshop trial owns one short-lived
// gate. The compiler, browser, scripts and resource leases all consult this same owner.
async function cardAuthority({ workspaceId, sandboxConfig, assertAccess, assertUserConfirmation,
  uiHandlers, capStorage, denials = [], source }) {
  let temporary = [];
  const read = async () => capStorage ? (await capStorage.read())?.decisions ?? [] : temporary;
  let hydrating = true, approvedRevoke = false, retired = false, tail = Promise.resolve();
  async function authorizeDecision(decision) {
    if (hydrating) return true;
    const approval = await capStorage?.approvalFor(decision);
    if (!approvedRevoke && await assertUserConfirmation({ kind:'ui-capability', ...decision }) !== true) return false;
    if (retired) throw hostError('HOST_02_RETIRED', '逐卡能力门已关闭');
    const record = { card:decision.card, capability:decision.capability, allow:decision.allow,
      ...(decision.capability === 'remote_script' && { domains:decision.allow ? [...decision.domains] : [] }) };
    const replace = rows => [...rows.filter(row => identityKey(row.card) !== identityKey(record.card) || row.capability !== record.capability), record];
    if (capStorage) await capStorage.change(old => ({
      value: { schema: 'ui-capabilities@0.2', decisions: replace(old?.decisions ?? []) }, result: true,
    }), approval);
    else temporary = replace(temporary);
    gate.remember(record);
    return true;
  }
  const gate = createSandboxPolicy(createCardCapabilityGate({ authorizeDecision }), sandboxConfig, source);
  const existing = await capStorage?.read();
  if (existing && (existing.schema !== 'ui-capabilities@0.2' || !Array.isArray(existing.decisions))) throw fail('逐卡授权记录无效');
  for (const row of existing?.decisions ?? []) {
    if (row.card?.workspaceId !== workspaceId) throw fail('逐卡授权工作区不匹配');
    if (row.capability === 'external_access') {
      if (!['sillytavern','agent-tavern'].includes(row.card.runtimeId) || typeof row.allow !== 'boolean')
        throw fail('原作外部访问记录无效');
      gate.chooseExternal(row.card, row.allow ? 'public' : 'restricted');
      continue;
    }
    if (panelCapabilities.includes(row.capability)) {
      if (!supportsPanel(row.card, row.capability) || typeof row.allow !== 'boolean') throw fail('ST 面板授权记录无效');
    } else if (row.capability !== 'remote_script') await gate.decide(row);
    else if (typeof row.allow !== 'boolean' || !Array.isArray(row.domains)) throw fail('远程脚本记录无效');
    gate.remember(row);
  }
  hydrating = false;
  for (const row of denials) gate.remember(row);
  const serial = fn => {
    const task = tail.then(fn); tail = task.catch(() => {}); return task;
  };
  const cardOf = input => {
    fields(input, ['workspaceId', 'runtimeId', 'workId', 'cardRevision']);
    if (input.workspaceId !== workspaceId || !['sillytavern', 'dsh-tavern', 'agent-tavern', 'cooperative-rp-runtime', SOCIAL_CHAT_RUNTIME_ID].includes(input.runtimeId)) throw fail('逐卡身份不匹配');
    assertAccess('ui-capabilities', input); return input;
  };
  return Object.freeze({ gate,
    async close() { retired = true; await tail; temporary = []; await gate.close(); },
    async invoke(method, input) {
      if (retired) throw hostError('HOST_02_RETIRED', '逐卡能力门已关闭');
      if (method === 'read') {
        fields(input, ['card']); const card = cardOf(input.card);
        await tail;
        const stored = await read();
        const decisions = Object.fromEntries(stored.filter(row => row.capability !== 'external_access' && identityKey(row.card) === identityKey(card))
          .map(row => [row.capability, row.allow]));
        const inheritedDenials = SENSITIVE_UI_CAPABILITIES.filter(name =>
          !Object.hasOwn(decisions, name) && gate.deniedByUser(card, name));
        return { card, decisions, ...(inheritedDenials.length && { inheritedDenials }), cardCapabilities: gate.project(card),
          grants: Object.fromEntries(SENSITIVE_UI_CAPABILITIES.map(name => [name, gate.isGranted(card, name)])) };
      }
      if (method === 'decide' || method === 'revoke') {
        if (method === 'decide' && input.capability === 'external_access') {
          fields(input, ['card', 'capability', 'mode', 'confirmation']);
          const card = structuredClone(cardOf(input.card));
          const { mode, confirmation } = input;
          if (!['sillytavern', 'agent-tavern'].includes(card.runtimeId) || !['public','restricted','follow'].includes(mode))
            throw fail('请核对作品和外部访问选项');
          return serial(async () => {
            const record = { card, capability: 'external_access', allow: mode === 'public' };
            const approval = await capStorage?.approvalFor(record);
            if (await assertUserConfirmation({ kind: 'card-external-access', card, mode, confirmation }) !== true)
              throw hostError('CUSTOM_UI_CAPABILITY_DECISION', '请确认本版作品的外部访问范围。');
            if (retired) throw hostError('HOST_02_RETIRED', '逐卡能力门已关闭');
            // A refusal survives a new card revision. Following the global setting
            // removes this preference only, never the earlier capability decisions.
            if (capStorage) await capStorage.change(old => {
              const decisions = (old?.decisions ?? []).filter(row => row.capability !== record.capability ||
                row.card.runtimeId !== card.runtimeId || row.card.workId !== card.workId);
              if (mode !== 'follow') decisions.push(record);
              return { value: { schema: 'ui-capabilities@0.2', decisions }, result: true };
            }, approval);
            gate.chooseExternal(card, mode);
            return { card, cardCapabilities: gate.project(card) };
          });
        }
        if (method === 'decide' && panelCapabilities.includes(input.capability)) {
          fields(input,['card','capability','allow','confirmation']);
          const card = cardOf(input.card);
          return serial(async () => {
            if (!supportsPanel(card, input.capability) || typeof input.allow !== 'boolean' || !await authorizeDecision({ ...input, card }))
              throw hostError('CUSTOM_UI_CAPABILITY_DECISION','请确认本卡的面板能力。');
            return { card, capability:input.capability, allowed:gate.isGranted(card,input.capability) };
          });
        }
        if (method === 'decide' && input.capability === 'remote_script') {
          fields(input,['card','capability','allow','domains','confirmation']);
          const card = cardOf(input.card);
          return serial(async () => {
            gate.assertDomains(card,input.domains,input.allow);
            if (typeof input.allow !== 'boolean' || !await authorizeDecision({ ...input,card }))
              throw hostError('CUSTOM_UI_CAPABILITY_DECISION','远程脚本须按本卡域名明确确认。');
            return {card,capability:input.capability,allowed:gate.isGranted(card,input.capability)};
          });
        }
        fields(input, method === 'decide' ? ['card', 'capability', 'allow', 'confirmation'] : ['card', 'confirmation']);
        const card = structuredClone(cardOf(input.card));
        return serial(async () => {
          if (retired) throw hostError('HOST_02_RETIRED', '逐卡能力门已关闭');
          if (method === 'decide') return gate.decide({ ...input, card });
          if (await assertUserConfirmation({ kind: 'ui-capability-revoke', card, confirmation: input.confirmation }) !== true)
            throw hostError('CUSTOM_UI_CAPABILITY_DECISION', '逐卡撤销须原用户明确确认');
          approvedRevoke = true;
          try {
            await authorizeDecision({card,capability:'remote_script',allow:false});
            for (const capability of panelCapabilities) if (supportsPanel(card, capability))
              await authorizeDecision({ card, capability, allow:false });
            for (const name of SENSITIVE_UI_CAPABILITIES) await gate.decide({ card, capability: name, allow: false });
          }
          finally { approvedRevoke = false; }
          return { revoked: true, card };
        });
      }
      if (method === 'request') {
        fields(input, ['card', 'capability', 'payload']); const card = cardOf(input.card);
        const script = gate.bindScript({ card, handlers: uiHandlers });
        try { return await script.request({ capability: input.capability, payload: input.payload }); } finally { await script.close(); }
      }
      throw fail('逐卡能力操作无效');
    },
  });
}

/** Same authenticated host, separate persistence and public projections for optional ecosystem services. */
export async function createEcosystem02({ root, workspaceId, stCharactersRoot, sandboxConfig = {}, assertAccess, assertUserConfirmation, importer,
  backupSource, assertBackupReadable, restorePreferences, helpDirectories, uiHandlers = {}, socialModelClient, portableBackupEndpoint, restoreNativeWorks,
  socialNow = () => Date.now() } = {}) {
  const capFile = await checkedPath(join(root, 'ui-capabilities.json'));
  const capStorage = createLocalDecisions(capFile, { envelope: true, stCharactersRoot });
  const inspections = new Map();
  function readRestoreInput(bytes) {
    const parsed = readPortableBackup(bytes);
    // Both restore routes must reject foreign saves before staging or applying preferences.
    for (const work of parsed.works) {
      if (work.preferences?.runtimeId === 'agent-tavern' || work.sessions.some(row => row.scope?.runtimeId === 'agent-tavern'))
        validateAgentRestoreScope02(work, workspaceId);
    }
    return parsed;
  }
  async function restoreBackup(bytes, onConflict) {
    const parsed = readRestoreInput(bytes);
    // Both the direct ZIP and a previously inspected ticket can reach here.
    // Bad structure stops the entire restore. A target conflict can still be staged.
    await restoreNativeWorks?.inspect?.(parsed.works, parsed.manifest.scope, onConflict);
    const restored = await restorePortableBackup(bytes, { directory: restores, onConflict });
    const selected = parsed.works.filter(work => restored.restored.some(row => row.id === work.id));
    const hasPreferences = parsed.preferences && Object.keys(parsed.preferences).length > 0;
    let preferenceRestore = { status: 'skipped', reason: hasPreferences ? 'no-handler' : 'no-preferences' };
    if (restorePreferences && hasPreferences) {
      try { preferenceRestore = await restorePreferences(parsed.preferences) ?? { status: 'completed' }; }
      catch (error) { preferenceRestore = { status: 'failed', code: error.code ?? 'BACKUP_PREFERENCES', message: error.message }; }
    }
    const native = restoreNativeWorks ? await restoreNativeWorks(selected, { onConflict, scope: parsed.manifest.scope }) : {draftOnly:true};
    return {...restored,...native, conflicts: [...restored.conflicts, ...(native.conflicts ?? [])],
      preferenceRestore,
      partial: restored.conflicts.length > 0 || (native.pending?.length ?? 0) > 0 ||
        (native.restoredWorkMappings?.length ?? 0) < selected.length ||
        (hasPreferences && preferenceRestore.status !== 'completed'),
      draftOnly: native.draftOnly || selected.length === 0 || restored.conflicts.length > 0 };
  }
  let retired = false, tail = Promise.resolve();
  const authorization = { workspaceId, assertAccess, assertUserConfirmation, uiHandlers };
  const cards = await cardAuthority({ ...authorization, capStorage, sandboxConfig });
  const { gate } = cards;
  const help = helpDirectories?.length ? await createBuiltinHelpSearch({ directories: helpDirectories }) : undefined;
  const socialRoot = join(root, 'social-chat'), restores = join(root, 'portable-restores');
  const socialAbort = new AbortController();
  const socialRequests = new Map();
  const cardLeases = new Map();
  const revisionOf = row => String(row.revision ?? row.state.turnSeq ?? 0);
  const bindPack = (row, input) => {
    if (input.packId !== undefined && input.packId !== row.packId) throw hostError('SOCIAL_CHAT_ACCESS_DENIED', '群聊会话不属于该作品');
  };
  const serial = fn => {
    const task = tail.then(fn); tail = task.catch(() => {}); return task;
  };
  const socialFile = async id => checkedPath(join(socialRoot, leaf(id) + '.json'));
  const loadSocial = async id => {
    const row = JSON.parse((await readBoundFile(socialRoot, leaf(id) + '.json')).toString('utf8'));
    const pack = row.pack ? importSocialPackJson(JSON.stringify(row.pack)) : packs.find(pack => pack.id === row.packId);
    if (!pack || row.id !== id || row.state.workspaceId !== workspaceId) throw fail('群聊存档身份不匹配');
    return { row, pack };
  };
  const withMemory = async (row, pack, fn) => {
    await fs.mkdir(socialRoot, { recursive: true });
    const db = openSqlite(await checkedPath(join(socialRoot, leaf(row.id) + '.sqlite')));
    let bridge;
    try {
      bridge = createSocialChatMemoryV2Bridge({ db, pack, state: row.state }); bridge.syncState(row.state);
      const archiveForPlayer = roomId => createMemoryArchive({ db, scope: bridge.scope,
        check: () => { if (row.state.workspaceId !== workspaceId) throw hostError('SOCIAL_CHAT_ACCESS_DENIED', '记忆工作区不匹配'); },
        transaction: () => { throw hostError('SOCIAL_CHAT_ACCESS_DENIED', '宿主记忆消费端仅允许读取'); },
        assertAccess: () => assertAccess('social-memory', { ...bridge.scope, roomId, actorId: pack.player.id, cycleId: row.state.cycleId ?? 1 }),
        readContext: () => ({ playerId: pack.player.id, actorId: pack.player.id, cycle: row.state.cycleId ?? 1,
          rooms: row.state.rooms, roomId, workId: row.state.workId, sessionId: row.state.sessionId }) });
      return await fn(bridge, archiveForPlayer, db);
    } finally { bridge?.close(); db.close(); }
  };
  const publicSocial = (row, pack, roomId) => {
    const view = projectActorView(row.state, pack, pack.player.id, roomId ?? row.state.activeRoomId, { mode: 'player' });
    // Never expose excluded room identities, hidden message counts or the creator's full pack.
    const { isolationDigest, ...projection } = view;
    return { id: row.id, runtimeId: SOCIAL_CHAT_RUNTIME_ID, packId: pack.id, revision: revisionOf(row),
      memoryScope: { workspaceId, runtimeId: SOCIAL_CHAT_RUNTIME_ID, workId: row.state.workId,
        sessionId: row.state.sessionId, branchId: row.state.branchId }, view: projection };
  };
  const socialWorks = async only => {
    let entries; try { entries = await fs.readdir(await checkedPath(socialRoot)); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const works = [];
    for (const name of entries) {
      if (!name.endsWith('.json') || (only !== undefined && name !== only + '.json')) continue;
      const { row, pack } = await loadSocial(name.slice(0, -5));
      works.push({ id: row.id, card: { format: 'social-chat-pack@1', pack }, sessions: [row.state] });
    }
    return works;
  };
  return Object.freeze({ gate, help,
    configure(next) { sandboxConfig = next; return gate.configure(next); },
    async openTrial(card, source) {
      if (retired) throw hostError('HOST_02_RETIRED', '逐卡能力门已关闭');
      const denials = [...SENSITIVE_UI_CAPABILITIES, 'remote_script', ...panelCapabilities]
        .filter(name => source && gate.deniedByUser(source, name))
        .map(capability => ({ card: { ...card, cardRevision: 'source-denial' }, capability, allow: false }));
      return cardAuthority({ ...authorization, sandboxConfig, denials, source: source && { card: source, gate } });
    },
    bootstrap: Object.freeze({ ecosystemEndpoints: ECOSYSTEM_ENDPOINTS_02,
      ecosystem: { cardImport: { endpoint: '/api/rph-0.2/card-import', formats: ['json', 'png', 'charx'],
        ...(importer.runtimeChoices?{runtimeChoices:importer.runtimeChoices}:{}) },
        portableBackup: { endpoint: portableBackupEndpoint ?? ECOSYSTEM_ENDPOINTS_02.backupExport },
        cardUiCapabilities: { endpoint: ECOSYSTEM_ENDPOINTS_02.uiCapabilities },
        socialChat: { endpoint: ECOSYSTEM_ENDPOINTS_02.socialChat, adapter: SOCIAL_CHAT_ADAPTER_DTO } },
      agentSkills: AGENT_SKILL_IDS, extensionSlots: [{ id: 'social-group-chat', runtimeId: SOCIAL_CHAT_RUNTIME_ID, enabled: true }] }),
    async invoke(endpoint, method, input = {}) {
      if (retired) throw hostError('HOST_02_RETIRED', '生态桥已关闭');
      if (endpoint === ECOSYSTEM_ENDPOINTS_02.backupExport) {
        if (method === 'inspectRestore') {
          fields(input, ['base64']); assertAccess('backup-restore', input);
          const bytes = zipBytes(input.base64), parsed = readRestoreInput(bytes), inspectionId = randomUUID();
          const conflicts = [];
          for (const work of parsed.works) {
            try { await fs.lstat(await checkedPath(join(restores, leaf(work.id)))); conflicts.push({ id: work.id, reason: 'existing-work' }); }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
          }
          if (restoreNativeWorks?.inspect) {
            const native = await restoreNativeWorks.inspect(parsed.works, parsed.manifest.scope);
            conflicts.push(...(native.conflicts ?? []));
          }
          inspections.set(inspectionId, bytes);
          return { inspectionId, works: parsed.works.map(row => ({ id: row.id, title: row.card?.data?.name ?? row.id })), conflicts };
        }
        if (method === 'restore') {
          fields(input, ['inspectionId', 'onConflict']); assertAccess('backup-restore', input);
          const bytes = inspections.get(input.inspectionId); if (!bytes) throw fail('请先检查当前备份');
          inspections.delete(input.inspectionId);
          return restoreBackup(bytes, input.onConflict);
        }
        if (method !== 'export') throw fail('备份操作无效'); fields(input, ['scope', 'workId', 'work']); assertAccess('backup-export', input);
        const workId = input.workId ?? input.work?.workId;
        if (input.work !== undefined) { fields(input.work, ['runtimeId', 'workId']); if (input.workId !== undefined && input.workId !== input.work.workId) throw fail('备份作品身份不一致'); }
        const only = input.scope === 'work' ? workId : undefined;
        if (input.scope === 'work' && (typeof only !== 'string' || !only.trim())) throw fail('请选择要备份的作品');
        const runtimeId = only === undefined ? undefined : input.work?.runtimeId;
        assertBackupReadable?.(only);
        const defaultWorks = [...await importer.snapshotWorks(only, runtimeId)];
        if (!runtimeId || runtimeId === SOCIAL_CHAT_RUNTIME_ID) defaultWorks.push(...await socialWorks(only));
        const sources = backupSource ? await backupSource({ scope: input.scope, workId, runtimeId, defaultWorks })
          : { works: defaultWorks, preferences: {} };
        if (!sources || !Array.isArray(sources.works)) throw fail('备份源未提供作品快照');
        const works = input.scope === 'work' ? sources.works.filter(work => work.id === workId) : sources.works;
        for (const work of works) assertAccess('backup-work', { workId: work.id });
        const result = exportPortableBackup({ scope: input.scope, works, preferences: sources.preferences });
        return { mimeType: 'application/zip', base64: result.bytes.toString('base64'), manifest: result.manifest,
          redactions: result.redactions, coverage: backupSource ? 'supplied-product-snapshots' : 'host-imports-and-social' };
      }
      if (endpoint === ECOSYSTEM_ENDPOINTS_02.backupRestore) {
        assertAccess('backup-restore', input);
        if (method === 'restore') {
          fields(input, ['base64', 'onConflict']);
          return restoreBackup(zipBytes(input.base64), input.onConflict);
        }
        if (method === 'read') {
          fields(input, ['directoryId']); const dir = await checkedPath(join(restores, leaf(input.directoryId)));
          const ready = JSON.parse((await readBoundFile(dir, 'READY.json')).toString('utf8'));
          if (ready.directoryId !== input.directoryId) throw fail('恢复完成标记不匹配');
          return { draftOnly: true, snapshot: JSON.parse((await readBoundFile(dir, 'snapshot.json')).toString('utf8')) };
        }
        throw fail('恢复操作无效');
      }
      if (endpoint === ECOSYSTEM_ENDPOINTS_02.uiCapabilities) return cards.invoke(method, input);
      if (endpoint === ECOSYSTEM_ENDPOINTS_02.socialChat) {
        assertAccess('social-chat', { runtimeId: SOCIAL_CHAT_RUNTIME_ID, workId: input.id });
        if (method === 'cardActivate') {
          fields(input, ['id', 'packId']);
          return serial(async () => {
            const { row, pack } = await loadSocial(input.id); bindPack(row, input);
            const existing = cardLeases.get(input.id);
            existing?.controller.abort(hostError('SOCIAL_CARD_PAUSED', '旧卡页已由新页面接管'));
            const lease = { token: randomUUID(), startedAt: socialNow(), baseElapsed: cardActiveElapsed(row.state),
              virtualAt: row.state.clock.virtualTime, controller: new AbortController() };
            cardLeases.set(input.id, lease); return { id: row.id, token: lease.token };
          });
        }
        if (method === 'cardPause') {
          fields(input, ['id', 'packId', 'token']);
          const { row } = await loadSocial(input.id); bindPack(row, input);
          const lease = cardLeases.get(input.id);
          if (lease && lease.token === input.token) {
            cardLeases.delete(input.id); lease.controller.abort(hostError('SOCIAL_CARD_PAUSED', '已离开整卡，活动暂停'));
          }
          await tail; return { id: input.id, paused: !cardLeases.has(input.id) };
        }
        if (method === 'cardView') {
          fields(input, ['id', 'packId', 'roomId', 'token']);
          return serial(async () => {
            const lease = cardLeases.get(input.id);
            if (!lease || lease.token !== input.token) throw hostError('SOCIAL_CARD_PAUSED', '该卡页未运行');
            const storage = createAtomicJsonFile({ file: await socialFile(input.id) });
            return storage.change(async row => {
              const pack = row.pack ? importSocialPackJson(JSON.stringify(row.pack)) : packs.find(p => p.id === row.packId);
              bindPack(row, input); const before = publicSocial(row, pack, input.roomId);
              const runtime = createSocialChatRuntime({ pack, state: row.state });
              runtime.switchRoom(input.roomId);
              const next = { ...row, revision: Number(revisionOf(row)) + 1, state: runtime.getState() };
              const projection = publicSocial(next, pack, input.roomId);
              if (before.view.unreadSummary) projection.view.unreadSummary = before.view.unreadSummary;
              return { value: next, result: projection };
            });
          });
        }
        if (method === 'cancel' || method === 'close') {
          fields(input, method === 'cancel' ? ['id', 'packId', 'roomId', 'requestId'] : ['id', 'packId']);
          const { row: saved, pack } = await loadSocial(input.id); bindPack(saved, input); publicSocial(saved, pack, input.roomId);
          if (method === 'cancel' && (typeof input.requestId !== 'string' || !input.requestId.trim())) throw fail('取消须提供本次 requestId');
          const matching = [...socialRequests.values()].filter(row => row.id === input.id && row.packId === input.packId
            && (method === 'close' || row.roomId === input.roomId && row.requestId === input.requestId));
          for (const row of matching) {
            row.controller.abort(hostError('SOCIAL_CHAT_CANCELLED', '当前群聊请求已取消'));
          }
          if (method === 'close') {
            const lease = cardLeases.get(input.id); cardLeases.delete(input.id);
            lease?.controller.abort(hostError('SOCIAL_CARD_PAUSED', '整卡已关闭'));
            await tail;
          }
          return method === 'close' ? { runtimeId: SOCIAL_CHAT_RUNTIME_ID, status: 'closed', saved: true }
            : { runtimeId: SOCIAL_CHAT_RUNTIME_ID, cancelled: matching.some(row => row.controller.signal.aborted && row.requestId === input.requestId) };
        }
        let pending;
        if (method === 'return' && input.roomId === undefined) input = { ...input, roomId: (await loadSocial(input.id)).row.state.activeRoomId };
        if ((method === 'send' || method === 'return' || method === 'cardPulse') && input.requestId !== undefined) {
          if (typeof input.requestId !== 'string' || !input.requestId.trim() || typeof input.roomId !== 'string') throw fail('群聊请求身份不完整');
          const key = JSON.stringify([input.id, input.requestId]);
          if (socialRequests.has(key)) throw hostError('SOCIAL_CHAT_BUSY', '同一请求仍在提交，不能重复发送');
          pending = { id: input.id, packId: input.packId, roomId: input.roomId, requestId: input.requestId, controller: new AbortController() };
          socialRequests.set(key, pending);
        }
        return serial(async () => {
        if (retired) throw hostError('HOST_02_RETIRED', '群聊桥已关闭');
        if (method === 'status') { fields(input, []); return { runtimeId: SOCIAL_CHAT_RUNTIME_ID, state: 'ready',
          modelState: typeof socialModelClient?.complete === 'function'
            && (typeof socialModelClient.isConfigured !== 'function' || await socialModelClient.isConfigured()) ? 'configured' : 'not-configured' }; }
        if (method === 'sessions') {
          fields(input, ['packId']); const result = [];
          let files; try { files = await fs.readdir(socialRoot); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
          for (const file of files.filter(name => name.endsWith('.json'))) {
            const id = file.slice(0, -5); assertAccess('social-chat', { runtimeId: SOCIAL_CHAT_RUNTIME_ID, workId: id });
            const { row, pack } = await loadSocial(id);
            if (row.packId === input.packId) result.push({ runtimeId: SOCIAL_CHAT_RUNTIME_ID, workId: row.packId, sessionId: id, title: pack.title,
              turnCount: row.state.turnSeq, messageCount: row.state.messages.length, updatedAt: row.state.updatedAt,
              progressLabel: `当前会话：${pack.rooms.find(room => room.id === row.state.activeRoomId)?.title ?? row.state.activeRoomId}` });
          }
          return result;
        }
        if (method === 'examples') { fields(input, []); return socialCatalog.map(({id,title,oneLineHook})=>{
          const pack = packs.find(pack=>pack.id===id&&pack.title===title);
          if(!pack)throw hostError('BUILTIN_WORK_IDENTITY','群聊原目录与pack身份不一致');
          return {id,title,runtimeId:SOCIAL_CHAT_RUNTIME_ID,description:oneLineHook,canOpen:true,missing:[], contents: {
            characters: pack.characters.length, worldbook: null, regex: null, variables: pack.variableDefs?.length ?? 0,
            scriptDetected: false, missingOpening: !pack.openingHook?.trim() && !pack.initialMessages?.length, missing: [] } };
        }); }
        if (method === 'workshopDraft') {
          fields(input, ['idea', 'characterCount', 'title']); assertAccess('social-author-draft', input);
          const draftId = randomUUID(), draft = createWorkshopDraft({ ...input, id: 'draft-' + draftId }); safePack(draft.pack);
          const directory = await checkedPath(join(root, 'social-drafts')); await fs.mkdir(directory, { recursive: true });
          await fs.writeFile(join(directory, draftId + '.json'), JSON.stringify(draft), { flag: 'wx', mode: 0o600 });
          return { ...draft, draftId, draftOnly: true };
        }
        if (method === 'exportPack') {
          fields(input, ['id', 'packId']); assertAccess('social-author-export', input);
          if (Boolean(input.id) === Boolean(input.packId)) throw fail('请选择一个存档或示例包');
          const pack = input.id ? (await loadSocial(input.id)).pack : packs.find(row => row.id === input.packId);
          if (!pack) throw fail('群聊包不存在');
          return { format: 'social-chat-pack/v1', json: exportSocialPackJson(safePack(pack)) };
        }
        if (method === 'create' || method === 'importPack') {
          fields(input, method === 'create' ? ['packId'] : ['json']);
          if (method === 'importPack') assertAccess('social-author-import', input);
          const pack = method === 'create' ? packs.find(pack => pack.id === input.packId) : safePack(importSocialPackJson(input.json));
          if (!pack) throw fail('请选择内置示例');
          const id = randomUUID(), runtime = createSocialChatRuntime({ pack, sessionOptions: { workspaceId, sessionId: id } });
          const row = { id, packId: pack.id, ...(method === 'importPack' ? { pack } : {}), state: runtime.getState() }, file = await socialFile(id);
          await fs.mkdir(socialRoot, { recursive: true }); await fs.writeFile(file, JSON.stringify(row), { flag: 'wx', mode: 0o600 });
          await withMemory(row, pack, () => {});
          return publicSocial(row, pack);
        }
        if (['read', 'memoryRead', 'memorySearch', 'readOriginal'].includes(method)) {
          fields(input, ['id', 'packId', 'roomId', ...(method === 'memorySearch' ? ['query', 'purpose'] : method === 'readOriginal' ? ['entryId'] : [])]);
          const { row, pack } = await loadSocial(input.id); bindPack(row, input);
          // Validate room membership before opening either projection or archive.
          const projection = publicSocial(row, pack, input.roomId);
          return withMemory(row, pack, (bridge, archiveForPlayer, db) => {
            const roomId = input.roomId ?? row.state.activeRoomId, view = bridge.openView({ actorId: pack.player.id, roomId });
            if (method === 'read') return projection;
            if (method === 'memoryRead') return { memoryScope: bridge.scope, ...view.list({ limit: 100 }) };
            const archive = archiveForPlayer(roomId), all = [];
            let page; do { page = view.list({ limit: 100, offset: all.length, includeSuppressed: true }); all.push(...page.items); } while (page.hasMore);
            const allowed = filterSuppressedMemoryCopies(all).filter(entry => entry.status === 'normal');
            if (method === 'memorySearch') {
              const result = archive.searchLocal({ query: input.query, purpose: input.purpose, candidateIds: allowed.map(entry => entry.id) });
              const recalled = new Set(row.state.messages.filter(message => message.recalled).map(message => message.id));
              return { memoryScope: bridge.scope, ...result, items: result.items.map(entry => {
                const visible = allowed.find(row => row.id === entry.id);
                return { ...entry, sourceMessageId: visible?.sourceMessageId ?? entry.sourceId,
                  ...(recalled.has(visible?.sourceMessageId) && entry.knownBy && { knownBy: visible.knownBy }) };
              }) };
            }
            const entry = allowed.find(entry => entry.id === input.entryId);
            if (!entry) throw hostError('MEMORY_ARCHIVE_ACCESS', '原话不在当前受权记忆中');
            archive.readByIds({ ids: [entry.id] });
            // Author/model summaries do not substitute for an original persisted message.
            const meta = JSON.parse(db.prepare('SELECT payload FROM social_chat_archive_meta WHERE scope=? AND id=?')
              .get(memoryV2ScopeKey(bridge.scope), entry.id)?.payload ?? '{}');
            const source = row.state.messages.find(message => message.id === meta.sourceMessageId);
            if (!source || source.roomId !== roomId || (source.cycleId ?? 1) !== (row.state.cycleId ?? 1)
              || !canReadSocialOriginal(row.state, pack.player.id, source))
              throw hostError('SOCIAL_CHAT_SOURCE_UNAVAILABLE', '该条目没有当前获准的原消息来源');
            return { memoryScope: bridge.scope, id: entry.id, sourceId: source.id, sourceMessageId: source.id,
              roomId, actorId: source.senderId, cycleId: source.cycleId ?? 1,
              originalText: source.recalled ? source.recalledOriginalText : source.text };
          });
        }
        if (method === 'send' || method === 'return' || method === 'cardPulse') {
          fields(input, method === 'send' ? ['id', 'packId', 'roomId', 'text', 'respond', 'requestId', 'expectedRevision', 'cardToken']
            : method === 'cardPulse' ? ['id', 'packId', 'roomId', 'requestId', 'token', 'excludeRoomId', 'roomIds']
            : ['id', 'packId', 'roomId', 'requestId', 'expectedRevision']);
          if (method === 'return' && !pending) throw fail('空档返回须提供本次 requestId');
          const cardLease = cardLeases.get(input.id);
          if (method === 'cardPulse' && (!pending || !cardLease || cardLease.token !== input.token))
            throw hostError('SOCIAL_CARD_PAUSED', '该卡页未运行，不能推进');
          if (input.cardToken !== undefined && (!cardLease || cardLease.token !== input.cardToken))
            throw hostError('SOCIAL_CARD_PAUSED', '该卡页已离开');
          if (input.respond !== undefined && typeof input.respond !== 'boolean') throw fail('回复许可须为布尔值');
          if (input.respond === true || method === 'return' || method === 'cardPulse') { assertAccess('social-model', { runtimeId: SOCIAL_CHAT_RUNTIME_ID, workId: input.id }); if (typeof socialModelClient?.complete !== 'function') throw fail('群聊模型端口未供应'); }
          const file = await socialFile(input.id), storage = createAtomicJsonFile({ file });
          return storage.change(async row => {
            const pack = row?.pack ? importSocialPackJson(JSON.stringify(row.pack)) : packs.find(pack => pack.id === row?.packId); if (!pack || row.id !== input.id || row.state.workspaceId !== workspaceId) throw fail('群聊存档身份不匹配');
            bindPack(row, input);
            if (input.expectedRevision !== undefined && input.expectedRevision !== revisionOf(row)) throw hostError('SOCIAL_CHAT_REVISION_CONFLICT', '群聊存档已更新，请先读取当前快照');
            pending?.controller.signal.throwIfAborted();
            return withMemory(row, pack, async memoryBridge => {
            const signal = AbortSignal.any([socialAbort.signal, ...(pending ? [pending.controller.signal] : []),
              ...(method === 'cardPulse' || input.cardToken ? [cardLease.controller.signal] : [])]);
            const runtime = createSocialChatRuntime({ pack, state: row.state, memoryBridge, modelClient: socialModelClient, options: { maxAutonomousHops: 0, signal } });
            let failure;
            try {
              if (method === 'cardPulse') {
                const elapsed = Math.max(0, socialNow() - cardLease.startedAt);
                const timestamp = new Date(Math.max(Date.parse(row.state.clock.virtualTime), Date.parse(cardLease.virtualAt) + elapsed));
                await runtime.runCardActivity({ active: true, timestamp: idleTimestampAt(timestamp.valueOf(), cardLease.virtualAt), elapsedMs: cardLease.baseElapsed + elapsed,
                  excludeRoomId: input.excludeRoomId, requestId: input.requestId, roomIds: input.roomIds });
              } else if (method === 'return') await runtime.returnToRoom({ roomId: input.roomId, timestamp: socialLocalTime() });
              else await runtime.sendPlayerMessage({ roomId: input.roomId, text: input.text, maxResponders: input.respond ? 1 : 0,
                allowAutonomousFollowup: false, ...(pack.idleProgress ? { timestamp: socialLocalTime() } : {}) });
            }
            catch (error) { failure = error; }
            const next = ['return', 'cardPulse'].includes(method) && runtime.getState() === row.state ? row
              : { ...row, revision: Number(revisionOf(row)) + 1, state: runtime.getState() };
            memoryBridge.syncState(next.state);
            // Preserve accepted player messages even when the optional model fails.
            return { value: next, result: { projection: publicSocial(next, pack, input.roomId), failure } };
            });
          }).then(({ projection, failure }) => { if (failure) throw failure; return projection; });
        }
        throw fail('群聊操作无效');
        }).finally(() => { if (pending) socialRequests.delete(JSON.stringify([input.id, input.requestId])); });
      }
      throw fail('生态路由未开放');
    },
    async retire() { retired = true; inspections.clear(); cardLeases.clear(); socialAbort.abort(); help?.close(); await tail; await cards.close(); },
  });
}

const supportsPanel = (card, name) => card.runtimeId === 'sillytavern' || card.runtimeId === 'agent-tavern' && name === 'panel_dynamic_code';

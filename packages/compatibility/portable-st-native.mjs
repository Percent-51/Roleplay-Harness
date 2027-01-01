import { isDeepStrictEqual } from 'node:util';
import { importOriginalCardPng } from '../runtime-adapters/native-editing/original-card-codec.mjs';
import { validateStFixedExecutionProfile } from '../runtime-adapters/sillytavern/fixed-execution-config.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const text = value => typeof value === 'string' && value.trim().length > 0;
const same = (a, b) => isDeepStrictEqual(structuredClone(a), structuredClone(b));
const fail = message => Object.assign(new Error(message), { code: 'BACKUP_STRUCTURE' });
const dimensions = ['workspaceId', 'runtimeId', 'workId', 'sessionId', 'branchId'];
const field = (fields, at) => fields.add(JSON.stringify(at));
export function stFilename(value) {
  if (!text(value) || /[\\/\x00-\x1f<>:"|?*]/.test(value) || ['.', '..'].includes(value) || /[. ]$/.test(value) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) throw fail('ST 原文件名无效');
  return value;
}
export function stRelative(value) {
  if (!text(value) || value.startsWith('/') || value.includes('\\')) throw fail('ST 原资源路径无效');
  value.split('/').forEach(stFilename); return value;
}
export function stTransferRequests(save) {
  const ledger = save.nativeSave.records[0].chat_metadata?.rph_st_requests;
  if (ledger === undefined) return;
  if (!exact(ledger, ['scope', 'completed', 'inherited']) || !same(ledger.scope, save.scope) ||
      ![ledger.completed, ledger.inherited].every(ids => Array.isArray(ids) && ids.every(text)))
    throw fail('ST 请求记录与聊天归属不一致');
  return ledger;
}

// Older shells signed ordinary sends on the player row. A newer header can
// coexist with these rows without listing their numbers. Reserve both sets
// from the source before a branch cuts or rewrites any of its messages.
export function inheritedStRequests(save, scope) {
  const ledger = stTransferRequests(save);
  if (same(scope, save.scope)) return;
  const ids = new Set(ledger?.inherited);
  for (const id of ledger?.completed ?? []) ids.add(id);
  const { records } = save.nativeSave;
  for (let i = 1; i < records.length; i++) {
    const { is_user, extra } = records[i];
    if ((extra?.role === undefined ? is_user : extra.role === 'user') && text(extra?.submitRequestId))
      ids.add(extra.submitRequestId);
  }
  if (ledger || ids.size) return { scope: { ...scope }, completed: [], inherited: [...ids] };
}

// A copied row must not reacquire native opening semantics. Omit the guard
// only when the identified row is actually absent from the new prefix.
export function retiredImportedSwipe(previous, messages) {
  const records = previous?.nativeSave.records, receipt = records?.[0].chat_metadata.rph_st_swipe;
  if (receipt === undefined) return;
  const messageId = receipt?.messageId;
  const matches = (record, i) => i > 0 && record.extra?.world_runtime_message_id === messageId;
  const index = records.findIndex(matches);
  if (!text(messageId) || index < 1 || records.findLastIndex(matches) !== index ||
      (receipt.invalid !== true && (index !== records.length - 1 || receipt.floor !== index)))
    throw Object.assign(new Error('无法定位迁入的原稿，请保留原档'), { code: 'ST_HISTORY_CHECKPOINT_REQUIRED' });
  if (!messages || messages.some(message => message.id === messageId)) return { version: 1, invalid: true, messageId };
}

// A migrated row stays data even when a local edit changes its text or role.
// The restriction belongs to the original row id, not to an array position.
function externalHistory(records) {
  const chat = records[0].chat_metadata, history = chat?.rph_st_external_history;
  if (history === undefined) return;
  const invalid = () => fail('无法核对酒馆迁入历史的原楼或注释');
  const note = history?.authorNote === true;
  if (!exact(history, note ? ['version', 'messageIds', 'authorNote'] : ['version', 'messageIds']) ||
      history.version !== 1 || !Array.isArray(history.messageIds) || (!note && !history.messageIds.length) ||
      !object(chat.rph_st_shell) || (note && !text(chat.rph_st_shell.authorNote?.content))) throw invalid();
  const ids = new Set(history.messageIds);
  if (ids.size !== history.messageIds.length || !history.messageIds.every(text)) throw invalid();
  const matched = new Set();
  for (let i = 1; i < records.length; i++) {
    const extra = records[i].extra, id = extra?.world_runtime_message_id;
    // Both shell readers spread the saved envelope after the canonical id.
    if (extra?.id !== undefined && extra.id !== id) throw invalid();
    if (!ids.has(id)) continue;
    if (matched.has(id)) throw invalid();
    matched.add(id);
  }
  if (matched.size !== ids.size) throw invalid();
  return history;
}

export function retainedExternalHistory(previous, messages, authorNote) {
  if (!previous) return;
  const history = externalHistory(previous.nativeSave.records);
  if (!history) return;
  const retained = new Set(messages.map(message => message.id));
  const messageIds = history.messageIds.filter(id => retained.has(id));
  const keepNote = history.authorNote && authorNote != null;
  if (messageIds.length || keepNote) return { version: 1, messageIds, ...(keepNote && { authorNote: true }) };
}

// Callers finish all other changes on the destination before encoding JSONL.
export function rebindStHeader(save, scope, chat, messages) {
  if (same(scope, save.scope)) return false;
  const ledger = inheritedStRequests(save, scope);
  if (ledger) chat.rph_st_requests = ledger;
  if (chat.rph_st_swipe === undefined) return !!ledger;
  const guard = retiredImportedSwipe(save, messages);
  if (guard) chat.rph_st_swipe = guard;
  else delete chat.rph_st_swipe;
  return true;
}

export function validateStChat(save, scope) {
  if (!exact(save, ['runtimeId', 'workId', 'sessionId', 'jsonl', 'records']) || save.runtimeId !== 'sillytavern' ||
    typeof save.workId !== 'string' || !save.workId.endsWith('.png') || typeof save.jsonl !== 'string' || !Array.isArray(save.records)) throw fail('ST 原聊天保存结构无效');
  stFilename(save.workId); stFilename(save.sessionId);
  let records;
  try { records = save.jsonl.split(/\r?\n/).filter(Boolean).map(JSON.parse); } catch { throw fail('ST 原 JSONL 损坏'); }
  const header = records[0];
  if (!object(header) || !['chat_metadata', 'user_name', 'character_name'].some(key => Object.hasOwn(header, key)) ||
    records.some(row => !object(row)) || !same(records, save.records)) throw fail('ST 原 JSONL/header/records 不一致');
  externalHistory(records);
  if (scope && (!exact(scope, dimensions) || dimensions.some(key => !text(scope[key])) ||
    scope.runtimeId !== save.runtimeId || scope.workId !== save.workId || scope.sessionId !== save.sessionId || scope.branchId !== save.sessionId))
    throw fail('ST typed 五维作用域与原聊天不一致');
  return save;
}
const nativeUserPath = value => /^(?:user\/(?:images|files)|backgrounds|characters|User(?:%20| )Avatars|assets)\//.test(value);
// Only original native URL domains, not arbitrary absolute filesystem paths.
export const ST_RESOURCE_PATH = /^\/(?:user\/(?:images|files)\/|backgrounds\/|characters\/|User(?:%20| )Avatars\/|assets\/|scripts\/|__managed\/|script\.js(?:$|[?#]))/;
function nativeTextFields(value, base, fields) {
  if (typeof value === 'string') {
    if (/\/(?:user\/(?:images|files)\/|backgrounds\/|characters\/|User(?:%20| )Avatars\/|assets\/|scripts\/|__managed\/|script\.js)/.test(value))
      field(fields, [...base, '@stText']);
  } else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) nativeTextFields(child, [...base, key], fields);
}
function inheritedOwner(chat, ownerId, selected) {
  const seen = new Set();
  while (chat && !seen.has(chat.sessionId)) {
    if (chat.sessionId === ownerId) return true;
    seen.add(chat.sessionId); chat = selected.get(chat.records[0]?.chat_metadata?.main_chat);
  }
  return false;
}
function scriptFields(tree, base, fields) {
  if (!Array.isArray(tree)) return;
  for (const [n, script] of tree.entries()) {
    const at = [...base, String(n)];
    if (!object(script) || !text(script.id) || typeof script.enabled !== 'boolean') continue;
    if (script.type === 'folder') { field(fields, [...at, 'id']); scriptFields(script.scripts, [...at, 'scripts'], fields); continue; }
    if (script.type === 'script' && typeof script.content === 'string' && object(script.data)) {
      field(fields, [...at, 'id']);
      if (text(script.data.sessionId)) field(fields, [...at, 'data', 'sessionId']);
    }
  }
}
function journalFields(chat, selected, base, fields, workspaceId) {
  const journal = chat.records[0].chat_metadata?.world_runtime_unified_v1;
  if (journal === undefined) return;
  if (!object(journal) || journal.version !== 1 || !object(journal.requests) ||
    Object.keys(journal).some(key => !['version', 'requests', 'currentRequestId', 'identity'].includes(key)) ||
    journal.currentRequestId !== undefined && (!text(journal.currentRequestId) || !Object.hasOwn(journal.requests, journal.currentRequestId)))
    throw fail('ST 原请求账结构无效');
  const journalAt = [...base, '0', 'chat_metadata', 'world_runtime_unified_v1'];
  if (journal.identity !== undefined) {
    if (!exact(journal.identity, ['workId', 'sessionId']) || journal.identity.workId !== chat.workId ||
      !inheritedOwner(chat, journal.identity.sessionId, selected)) throw fail('ST 原 journal identity 与父线不一致');
    for (const key of ['workId', 'sessionId']) field(fields, [...journalAt, 'identity', key]);
  }
  for (const [requestId, record] of Object.entries(journal.requests)) {
    if (!text(requestId) || !object(record) || !text(record.runId) || !['accepted', 'idle', 'cancelled', 'error'].includes(record.state) ||
      Object.keys(record).some(key => !['fingerprint', 'identity', 'state', 'runId', 'nativeOutcome', 'error', 'forkResult'].includes(key)))
      throw fail('ST 原请求回执结构无效');
    let binding;
    try { binding = JSON.parse(record.fingerprint); } catch { throw fail('ST 原请求 fingerprint 无效'); }
    const at = [...base, '0', 'chat_metadata', 'world_runtime_unified_v1', 'requests', requestId];
    field(fields, at); field(fields, [...at, 'runId']);
    let owner = journal.identity?.sessionId ?? chat.sessionId;
    if (record.identity !== undefined) {
      if (!exact(record.identity, ['workId', 'sessionId']) || record.identity.workId !== chat.workId ||
        !inheritedOwner(chat, record.identity.sessionId, selected)) throw fail('ST 原请求 identity 与父线归属不一致');
      owner = record.identity.sessionId;
      field(fields, [...at, 'identity', 'sessionId']); field(fields, [...at, 'identity', 'workId']);
    }
    if (binding.kind === 'send') {
      if (!exact(binding, ['kind', 'text']) || typeof binding.text !== 'string') throw fail('ST send 原绑定无效');
    } else if (binding.kind === 'action') {
      if (!exact(binding, ['kind', 'actionId', 'payload']) || !text(binding.actionId)) throw fail('ST action 原绑定无效');
    } else if (binding.kind === 'fork') {
      const scope = binding.scope;
      if (!exact(binding, ['kind', 'scope', 'anchor']) || !exact(scope, dimensions) || dimensions.some(key => !text(scope[key])) ||
        scope.workspaceId !== workspaceId || scope.runtimeId !== 'sillytavern' || scope.workId !== chat.workId || scope.branchId !== scope.sessionId ||
        !inheritedOwner(chat, scope.sessionId, selected) || (record.identity || journal.identity) && scope.sessionId !== owner ||
        binding.anchor !== null && (!exact(binding.anchor, ['messageId']) || !text(binding.anchor.messageId))) throw fail('ST fork 原来源绑定无效');
      owner = scope.sessionId;
      for (const key of dimensions) field(fields, [...at, 'fingerprint', 'scope', key]);
    } else throw fail('ST 未接纳的原请求类型');
    if (record.forkResult !== undefined) {
      const result = record.forkResult, target = selected.get(result?.sessionId);
      if (binding.kind !== 'fork' || !exact(result, ['runtimeId', 'workId', 'sourceSessionId', 'sessionId', 'branchId', 'requiresRestart', 'checkpointIncluded']) ||
        result.runtimeId !== 'sillytavern' || result.workId !== chat.workId || result.sourceSessionId !== owner ||
        result.sessionId === owner || result.branchId !== result.sessionId || result.requiresRestart !== true || result.checkpointIncluded !== true ||
        !target || target.records[0].chat_metadata?.main_chat !== owner) throw fail('ST 原 fork result 与已采父线不一致');
      for (const key of ['runtimeId', 'workId', 'sourceSessionId', 'sessionId', 'branchId']) field(fields, [...at, 'forkResult', key]);
    }
    if (record.nativeOutcome !== undefined && (!exact(record.nativeOutcome, ['outcome']) ||
      !['completed', 'failed', 'cancelled'].includes(record.nativeOutcome.outcome))) throw fail('ST 原终态回执无效');
  }
}
function recordFields(chat, selected, base, fields, workspaceId) {
  const metadata = chat.records[0].chat_metadata;
  if (metadata?.main_chat !== undefined && (!selected.has(metadata.main_chat) || metadata.main_chat === chat.sessionId)) throw fail('ST main_chat 未指向已采父线');
  for (const [n, row] of chat.records.entries()) {
    const extras = [[row.extra, [...base, String(n), 'extra']], ...(row.swipe_info ?? []).map((swipe, i) => [swipe?.extra, [...base, String(n), 'swipe_info', String(i), 'extra']])];
    for (const [extra, at] of extras) if (extra) {
      if (extra.branches !== undefined && (!Array.isArray(extra.branches) || extra.branches.some(id => !selected.has(id)))) throw fail('ST branches 未指向已采聊天');
      if (extra.bookmark_link !== undefined && !selected.has(extra.bookmark_link)) throw fail('ST bookmark 未指向已采聊天');
      if (extra.world_runtime_message_id !== undefined && !text(extra.world_runtime_message_id)) throw fail('ST 原 stable message ID 无效');
      for (const key of ['branches', 'bookmark_link', 'world_runtime_message_id']) if (extra[key] !== undefined) field(fields, [...at, key]);
    }
  }
  journalFields(chat, selected, base, fields, workspaceId);
  nativeTextFields(chat.records, base, fields);
}
function externalFields(native, card, chats, base, fields) {
  const settingsPaths = [['world_info_settings'], ['main_api'], ['oai_settings', 'preset_settings_openai'], ['extension_settings', 'tavern_helper'], ['extension_settings', 'TavernHelper'], ['extension_settings', 'variables']];
  const seen = new Set();
  for (const [n, row] of native.externalStorage.entries()) {
    stRelative(row.path);
    if (seen.has(row.path.toLowerCase())) throw fail('ST 外存重复'); seen.add(row.path.toLowerCase());
    if (row.path === 'settings.json') {
      if (!exact(row, ['path', 'fields']) || !Array.isArray(row.fields)) throw fail('ST settings 仅接选定 fields');
      const paths = new Set();
      for (const item of row.fields) {
        const key = JSON.stringify(item.path);
        if (!exact(item, ['path', 'value']) || !settingsPaths.some(at => same(at, item.path)) || paths.has(key)) throw fail('ST 未接纳的 settings 路径');
        if ((same(item.path, ['main_api']) || same(item.path, ['oai_settings', 'preset_settings_openai'])) && typeof item.value !== 'string') throw fail('ST 原 preset 选择必须是字符串');
        paths.add(key);
      }
      for (const [i, item] of row.fields.entries()) if (same(item.path, ['extension_settings', 'tavern_helper']))
        scriptFields(item.value?.script?.scripts, [...base, 'externalStorage', String(n), 'fields', String(i), 'value', 'script', 'scripts'], fields);
    } else if (!exact(row, ['path', 'json']) || !object(row.json) || !/^(?:worlds|OpenAI Settings)\/[^/]+\.json$/.test(row.path)) throw fail('ST 未接纳的外存文件');
    if (row.path.startsWith('OpenAI Settings/')) scriptFields(row.json?.extensions?.tavern_helper?.scripts,
      [...base, 'externalStorage', String(n), 'json', 'extensions', 'tavern_helper', 'scripts'], fields);
    nativeTextFields(row, [...base, 'externalStorage', String(n)], fields);
  }
  const settings = native.externalStorage.find(row => row.path === 'settings.json');
  const preset = settings?.fields.find(row => same(row.path, ['oai_settings', 'preset_settings_openai']))?.value;
  const api = settings?.fields.find(row => same(row.path, ['main_api']))?.value;
  if (preset && (api !== 'openai' || !native.externalStorage.some(row => row.path === 'OpenAI Settings/' + stFilename(preset) + '.json')))
    throw fail('ST 原 preset 选择与已采文件不一致');
  const wi = settings?.fields.find(row => same(row.path, ['world_info_settings']))?.value?.world_info;
  const name = native.workId.replace('.png', '');
  const selectedWorlds = new Set([card.data?.extensions?.world, ...wi?.globalSelect ?? [],
    ...wi?.charLore?.find(row => row.name === name)?.extraBooks ?? [], ...chats.map(chat => chat.records[0].chat_metadata?.world_info)].filter(text));
  if (native.externalStorage.some(row => row.path.startsWith('worlds/') && !selectedWorlds.has(row.path.slice(7, -5)))) throw fail('ST world 未绑定原作品选择');
}
export function stWorkIdentityFields(work) {
  const fields = new Set(), native = work.nativeWork;
  if (!exact(native, ['format', 'runtimeId', 'workId', 'selectedSessionId', 'card', 'assets', 'externalStorage', 'runtimeResources', 'memory', 'dependencies', ...(native?.runtimeDependency === undefined ? [] : ['runtimeDependency'])]) ||
    native.format !== 'st-native-work-save@1' || native.runtimeId !== 'sillytavern' || !exact(native.card, ['png']) ||
    !exact(native.card.png, ['path', 'assetId']) || native.card.png.path !== 'characters/' + native.workId || native.card.png.assetId !== 'st-card.png' ||
    !Array.isArray(native.assets) || !Array.isArray(native.externalStorage) || !Array.isArray(native.dependencies) ||
    !exact(native.memory, ['enabled', 'configuration']) || native.memory.enabled !== false || !object(native.memory.configuration) || native.memory.configuration.enabled === true)
    throw fail('ST 完整原保存集合无效');
  stFilename(native.workId);
  const selected = new Map();
  for (const session of work.sessions) {
    if (!exact(session, ['format', 'scope', 'nativeSave']) || session.format !== 'portable-game-session/v1') throw fail('ST 集合只接原 typed chats');
    const chat = validateStChat(session.nativeSave, session.scope);
    if (chat.workId !== native.workId || selected.has(chat.sessionId)) throw fail('ST chats/card 绑定不一致');
    selected.set(chat.sessionId, chat);
  }
  if (work.sessions.some(row => row.scope.workspaceId !== work.sessions[0].scope.workspaceId)) throw fail('ST 集合 workspace 不一致');
  if (!selected.has(native.selectedSessionId)) throw fail('ST 选定 Session 未采集');
  for (const chat of selected.values()) {
    const seen = new Set(); let current = chat;
    while (current) {
      if (seen.has(current.sessionId)) throw fail('ST main_chat 父线形成循环');
      seen.add(current.sessionId); current = selected.get(current.records[0].chat_metadata?.main_chat);
    }
  }
  for (const [n, session] of work.sessions.entries()) {
    const base = ['sessions', String(n)];
    for (const key of dimensions) field(fields, [...base, 'scope', key]);
    for (const key of ['runtimeId', 'workId', 'sessionId', 'jsonl']) field(fields, [...base, 'nativeSave', key]);
    field(fields, [...base, 'nativeSave', 'jsonl', '@jsonl']);
    recordFields(session.nativeSave, selected, [...base, 'nativeSave', 'records'], fields, session.scope.workspaceId);
    recordFields(session.nativeSave, selected, [...base, 'nativeSave', 'jsonl'], fields, session.scope.workspaceId);
  }
  for (const key of ['runtimeId', 'workId', 'selectedSessionId']) field(fields, ['nativeWork', key]);
  externalFields(native, work.card, [...selected.values()], ['nativeWork'], fields);
  nativeTextFields(work.card, ['card'], fields);
  scriptFields(work.card.data?.extensions?.tavern_helper?.scripts, ['card', 'data', 'extensions', 'tavern_helper', 'scripts'], fields);
  for (const [n, asset] of native.assets.entries()) {
    if (!object(asset) || Object.keys(asset).some(key => !['url', 'path', 'referencedBy', 'resolvedUrl', 'runtimeResource', 'assetId'].includes(key)) ||
      !text(asset.url) || !Array.isArray(asset.referencedBy) || !asset.referencedBy.every(text)) throw fail('ST 原资源引用无效');
    stRelative(asset.path);
    if (asset.runtimeResource === true ? asset.assetId !== (native.runtimeDependency ? null : 'st-fixed/' + asset.path) || !native.runtimeResources?.inventory.some(row => row.file === asset.path && row.url === (asset.resolvedUrl ?? asset.url)) :
      asset.runtimeResource !== undefined && asset.runtimeResource !== false || !nativeUserPath(asset.path) || asset.assetId !== 'st-user/' + asset.path)
      throw fail('ST 资源域与原保存不一致');
    nativeTextFields(asset, ['nativeWork', 'assets', String(n)], fields);
  }
  if (native.runtimeResources !== null) {
    const fixed = native.runtimeResources;
    if (!exact(fixed, ['contract', 'profile', 'inventory', 'licenses']) || fixed.contract !== 'st-fixed-execution-source@1' ||
      !object(fixed.profile) || Object.values(fixed.profile).some(value => typeof value !== 'boolean') || !Array.isArray(fixed.inventory) || !Array.isArray(fixed.licenses))
      throw fail('ST 原 fixed 清单无效');
    for (const row of [...fixed.inventory, ...fixed.licenses]) { stRelative(row.file); if (!Number.isSafeInteger(row.bytes) || row.bytes < 0) throw fail('ST fixed 字节清单无效'); }
    nativeTextFields(fixed, ['nativeWork', 'runtimeResources'], fields);
  }
  if (native.runtimeDependency !== undefined) {
    const dependency = validateStRuntimeDependency(native.runtimeDependency), fixed = native.runtimeResources;
    if (!fixed || !same(fixed.profile, dependency.profile) || fixed.contract !== dependency.contract || !same(fixed.inventory, dependency.inventory) ||
      !same(fixed.licenses.map(({ name, license, file, bytes }) => ({ name, license, file, bytes })), dependency.licenses)) throw fail('ST 运行依赖与原保存 fixed 清单不一致');
    nativeTextFields(dependency, ['nativeWork', 'runtimeDependency'], fields);
    field(fields, ['nativeWork', 'runtimeDependency']);
  }
  return fields;
}
export function validateStRuntimeDependency(dependency) {
  if (!exact(dependency, ['format', 'contract', 'profile', 'nativeForkRevision', 'runtime', 'plugins', 'inventory', 'importClosure', 'licenses']) ||
    dependency.format !== 'st-fixed-runtime-dependency@1' || dependency.contract !== 'st-fixed-execution-source@1' ||
    dependency.nativeForkRevision !== null && dependency.nativeForkRevision !== 'st-native-fork-merge@1' ||
    !exact(dependency.runtime, ['id', 'version', 'license']) || dependency.runtime.id !== 'sillytavern' || dependency.runtime.version !== '1.19.0' || dependency.runtime.license !== 'AGPL-3.0' ||
    !Array.isArray(dependency.plugins) || !Array.isArray(dependency.inventory) || !Array.isArray(dependency.importClosure) || !Array.isArray(dependency.licenses)) throw fail('ST 原 runtimeDependency 结构无效');
  validateStFixedExecutionProfile(dependency.profile);
  const pluginIds = new Set();
  for (const plugin of dependency.plugins) {
    if (pluginIds.has(plugin.id)) throw fail('ST 运行插件清单重复'); pluginIds.add(plugin.id);
    if (plugin.id === 'TavernHelper') {
      if (!exact(plugin, ['id', 'version', 'license']) || plugin.version !== '4.12.1' || plugin.license !== 'PolyForm-Noncommercial-1.0.0') throw fail('ST Helper 依赖无效');
    } else if (plugin.id === 'MagVarUpdate') {
      if (!exact(plugin, ['id', 'revision', 'license', 'sourceUrl', 'resolvedUrl']) || plugin.revision !== 'd03b7dc8a6ebf9bd611c7e2dc91f3b35462deebc' ||
        plugin.license !== 'MIT' || plugin.sourceUrl !== 'https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@beta/artifact/bundle.js' ||
        plugin.resolvedUrl !== '/__managed/unified-execution/vendor/mvu/bundle.js') throw fail('ST MVU 依赖无效');
    } else throw fail('ST 未接纳的运行插件');
  }
  if (pluginIds.has('TavernHelper') !== dependency.profile.helperEventStop || pluginIds.has('MagVarUpdate') !== dependency.profile.helperMessageOwner) throw fail('ST 插件与原 profile 不一致');
  const urls = new Set(), files = new Set();
  for (const row of dependency.inventory) {
    if (!exact(row, ['url', 'scope', 'noQuery', 'status', 'headers', 'file', 'bytes']) || !text(row.url) || !row.url.startsWith('/') ||
      !['view', 'managed', 'unified', 'character', 'group', 'asset'].includes(row.scope) || typeof row.noQuery !== 'boolean' ||
      !Number.isSafeInteger(row.status) || row.status < 100 || row.status > 599 || !object(row.headers) || Object.values(row.headers).some(value => typeof value !== 'string') ||
      !Number.isSafeInteger(row.bytes) || row.bytes < 0 || !text(row.file) || urls.has(row.url) || files.has(row.file.toLowerCase())) throw fail('ST 原运行库存结构无效');
    stRelative(row.file); urls.add(row.url); files.add(row.file.toLowerCase());
  }
  for (const row of dependency.importClosure) if (!exact(row, ['from', 'specifier', 'resolved']) || !text(row.from) || !text(row.specifier) || !text(row.resolved)) throw fail('ST 原 importClosure 无效');
  for (const row of dependency.licenses) {
    if (!exact(row, ['name', 'license', 'file', 'bytes']) || !text(row.name) || !text(row.license) || !text(row.file) || !Number.isSafeInteger(row.bytes) || row.bytes < 0 || files.has(row.file.toLowerCase())) throw fail('ST 原运行许可结构无效');
    stRelative(row.file); files.add(row.file.toLowerCase());
  }
  return dependency;
}
export function buildPortableStWork({ nativeWork, workspaceId, id = nativeWork?.workId, fixedFiles = [], runtimeDependency } = {}) {
  const native = structuredClone(nativeWork);
  if (runtimeDependency !== undefined) {
    if (fixedFiles.length) throw fail('ST 运行依赖模式不能同时迁移 fixedFiles');
    native.runtimeDependency = structuredClone(validateStRuntimeDependency(runtimeDependency));
  }
  if (!native?.card?.png || !Array.isArray(native.chats) || !Array.isArray(native.assets) || !text(workspaceId)) throw fail('ST 原集合输入无效');
  const png = Buffer.from(native.card.png.bytesBase64 ?? '', 'base64');
  if (!same(importOriginalCardPng(png), native.card.json)) throw fail('ST PNG/card.json 不一致');
  const assets = [{ id: 'st-card.png', bytes: png }];
  native.assets = native.assets.map(asset => {
    const { bytesBase64, ...metadata } = asset, required = runtimeDependency !== undefined && asset.runtimeResource === true;
    const assetId = required ? null : (asset.runtimeResource === true ? 'st-fixed/' : 'st-user/') + asset.path;
    if (typeof bytesBase64 !== 'string' || Buffer.from(bytesBase64, 'base64').toString('base64') !== bytesBase64) throw fail('ST 资源 Base64 无效');
    const bytes = Buffer.from(bytesBase64, 'base64'), previous = assets.find(row => row.id === assetId);
    if (required && !runtimeDependency.inventory.some(row => row.file === asset.path && row.url === (asset.resolvedUrl ?? asset.url) && row.bytes === bytes.length))
      throw fail('ST 宿主引用字节与原运行依赖映射不一致');
    if (previous && !previous.bytes.equals(bytes)) throw fail('ST 同路径资产字节冲突');
    if (!previous && !required) assets.push({ id: assetId, bytes }); return { ...metadata, assetId };
  });
  for (const file of fixedFiles) {
    if (!exact(file, ['path', 'bytes']) || !(file.bytes instanceof Uint8Array) ||
      ![...native.runtimeResources?.inventory ?? [], ...native.runtimeResources?.licenses ?? []].some(row => row.file === file.path && row.bytes === file.bytes.length))
      throw fail('ST fixedFiles 不属于原清单');
    const assetId = 'st-fixed/' + file.path, previous = assets.find(row => row.id === assetId);
    if (previous && !previous.bytes.equals(Buffer.from(file.bytes))) throw fail('ST fixed 资源字节冲突');
    if (!previous) assets.push({ id: assetId, bytes: Buffer.from(file.bytes) });
  }
  const card = native.card.json, chats = native.chats;
  delete native.chats;
  native.card = { png: { path: native.card.png.path, assetId: 'st-card.png' } };
  const work = { id, card, sessions: chats.map(chat => ({ format: 'portable-game-session/v1',
    scope: { workspaceId, runtimeId: 'sillytavern', workId: chat.workId, sessionId: chat.sessionId, branchId: chat.sessionId }, nativeSave: chat })),
    branches: [], nativeWork: native, assets };
  stWorkIdentityFields(work); return work;
}
export function validateStAssetBinding(work) {
  const assets = new Map(work.assets.map(asset => [asset.id, asset]));
  if (work.nativeWork.runtimeDependency && [...assets.keys()].some(id => id.startsWith('st-fixed/'))) throw fail('ST 依赖模式不得混入运行程序字节');
  const png = assets.get('st-card.png');
  if (!png || !same(importOriginalCardPng(png.bytes), work.card)) throw fail('ST PNG 与原 card.json 不一致');
  const expected = new Set(['st-card.png', ...work.nativeWork.assets.map(row => row.assetId).filter(id => id !== null)]);
  for (const row of [...work.nativeWork.runtimeResources?.inventory ?? [], ...work.nativeWork.runtimeResources?.licenses ?? []]) {
    const id = 'st-fixed/' + row.file, asset = assets.get(id);
    if (asset) { expected.add(id); if (asset.bytes.length !== row.bytes) throw fail('ST fixed 文件与原清单字节数不一致'); }
  }
  if ([...expected].some(id => !assets.has(id)) || [...assets.keys()].some(id => !expected.has(id))) throw fail('ST 原资产集合与清单不一致');
}

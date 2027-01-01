import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { resolveCardRuntimeFamily } from '../compatibility/clean-room-runtime-family.mjs';
import { compileStShellCard } from '../compatibility/st-shell-session.mjs';
import { prepareSessionBookSwitch } from '../compatibility/st-compat/session-book-switch.mjs';
import { fields, hostError, required } from './batch1-02-host-support.mjs';
import { workshopEditDiff } from './workshop-edit-card-policy.mjs';

export const bindingOf = saved => saved?.nativeSave.records[0].chat_metadata.rph_st_card_sync;
export const versionIdentity = version => 'definition-' + version;
const stale = () => hostError('NATIVE_EDIT_CONFLICT', '作品版本已变化，请重新核对差异');
const incompatible = () => hostError('ST_DEFINITION_INCOMPATIBLE', '本次变更涉及无法安全切换的结构，请保留原档');
const allowed = new Set(['description', 'personality', 'scenario', 'mes_example', 'system_prompt', 'post_history_instructions']);

function compare(before, after) {
  const a = before.card, b = after.card;
  if (resolveCardRuntimeFamily(a) !== 'st-card' || resolveCardRuntimeFamily(b) !== 'st-card' ||
      !equal(before.preset, after.preset)) throw incompatible();
  const root = a.data ? 'data' : a.character ? 'character' : null;
  const diff = workshopEditDiff(a, [...new Set([...Object.keys(a), ...Object.keys(b)])].map(id =>
    Object.hasOwn(b, id) ? { id, value: b[id] } : { id, delete: true }));
  const blocks = new Set();
  for (const change of diff) {
    if (root && change.path[0] !== root) throw incompatible();
    const [field, key] = change.path.slice(root ? 1 : 0);
    if (field === 'character_book' && key === 'entries') {
      if ((root ? a[root] : a).extensions?.local_worldbook) throw incompatible();
    } else if (!allowed.has(field) || key !== undefined ||
        [change.before, change.after].some(value => value !== undefined && typeof value !== 'string')) throw incompatible();
    blocks.add(field);
  }
  const original = compileStShellCard({ input: a }), next = compileStShellCard({ input: b });
  for (const key of ['initialState', 'variableSchema', 'mvuProtocol', 'sessionTemplate', 'sessionUpdates'])
    if (!equal(original[key], next[key])) throw incompatible();
  for (const [card, compiled] of [[a, original], [b, next]]) {
    const raw = (root ? card[root] : card).character_book?.entries;
    if (compiled.book.entries?.length && !Array.isArray(raw)) throw incompatible();
  }
  return { diff, blocks: [...blocks], base: original.book, incoming: next.book };
}

export function createStSaveDefinition({ workspaceId, definitions, load, snapshotOf, write, available }) {
  return async (method, input) => {
    const undo = method === 'undo', read = method === 'read', preview = method === 'preview';
    if (!read && !preview && !undo && method !== 'sync') throw hostError('HOST_02_INPUT', '未知存档操作');
    fields(input, read ? ['scope'] : preview ? ['scope','sourceWorkId'] : undo
      ? ['scope','expectedRevision','syncId','choices'] : ['scope','sourceWorkId','expectedRevision','expectedSourceRevision','choices']);
    const { scope } = input;
    fields(scope, ['workspaceId','runtimeId','workId','sessionId','branchId']);
    if (scope.workspaceId !== workspaceId || scope.runtimeId !== 'sillytavern' ||
        !read && !undo && scope.workId !== input.sourceWorkId) throw hostError('PLAY_SCOPE_INVALID', '只能同步本工作区同一作品');
    const saved = await load(scope);
    if (!equal(saved.scope, scope)) throw hostError('PLAY_SCOPE_INVALID', '存档分支不匹配');
    const snapshot = snapshotOf(saved), binding = bindingOf(saved), { workId } = scope;
    const currentVersion = binding?.version ?? (binding?.origin ? await definitions.versionFor(workId, binding.origin) : null);
    const status = { scope, revision: snapshot.revision, currentVersion, activeSync: binding?.active ?? null, events: binding?.events ?? [] };
    if (read) return status;
    available(scope);
    if (!currentVersion || !binding.bookSource) throw hostError('ST_DEFINITION_BASELINE', '没有可确认的旧版底本');
    if (!preview && input.expectedRevision !== snapshot.revision) throw hostError('REVISION_STALE', '存档已变化，请重新预览');
    if (undo && (!binding.active || binding.active.syncId !== input.syncId))
      throw hostError('WORKSHOP_COPY_STALE', '只能撤销最近一次同步');
    const before = await definitions.read(workId, currentVersion);
    const after = await definitions.read(workId, undo ? required(binding.active.previousVersion, 'previousVersion') : undefined);
    if (!after.version || after.version === currentVersion || !preview && !undo && input.expectedSourceRevision !== after.version) throw stale();
    const source = { workId, revision: after.version, version: after.version };
    const { diff, blocks, base, incoming } = compare(before, after);
    const to = undo ? binding.undo.from : versionIdentity(after.version);
    const change = prepareSessionBookSwitch({ snapshot, base, incoming, from: binding.bookSource, to,
      choices: input.choices, undo: undo ? binding.undo : undefined });
    if (preview || change.conflicts.length) return { ...status, source, diff, blocks, conflicts: change.conflicts, applied: false };
    const event = { operation: method, syncId: undo ? input.syncId : randomUUID(), previousVersion: currentVersion,
      source, revision: change.snapshot.revision };
    const active = undo ? null : event, events = [...status.events, event];
    const next = { version: after.version, bookSource: to, active, events, ...(change.undo && { undo: change.undo }) };
    await write(scope, saved, change.snapshot, next, async () => {
      if (!undo && await definitions.versionFor(workId) !== after.version) throw stale();
    });
    return { scope, revision: change.snapshot.revision, currentVersion: after.version, activeSync: active, events, applied: true };
  };
}

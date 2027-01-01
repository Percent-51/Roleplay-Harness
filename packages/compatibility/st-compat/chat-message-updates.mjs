import { assertStJson, stError } from '../st-shell-semantics.mjs';

// Field behavior reference: SillyTavern 1.19.0 syncMesToSwipe (AGPL-3.0)
// and TavernHelper 4.12.1 setChatMessages/getChatMessages (PolyForm-NC).
// Independent implementation for the shell snapshot, not upstream source.
export function applyChatMessageUpdates(messages, updates) {
  assertStJson(updates);
  if (!Array.isArray(updates)) throw stError('ST_API_MESSAGE_INPUT', '消息更新必须是数组');
  const merged = new Map();
  for (const update of updates) {
    if (!update || !Number.isSafeInteger(update.message_id)) throw stError('ST_API_MESSAGE_ID', '消息更新需要整数 message_id');
    const id = update.message_id < 0 ? messages.length + update.message_id : update.message_id;
    merged.set(id, { ...merged.get(id), ...structuredClone(update) });
  }
  const affected = [];
  for (const [id, update] of [...merged].sort(([a], [b]) => a - b)) {
    const row = messages[id];
    if (!row) continue;
    if (update.name !== undefined) row.name = update.name;
    if (update.role !== undefined) {
      row.role = update.role;
      row.is_hidden ??= false;
      row.extra ??= {};
      if (update.role === 'system') row.extra.type = 'narrator';
      else delete row.extra.type;
    }
    if (update.is_hidden !== undefined) row.is_hidden = update.is_hidden;
    const active = row.swipe_id ?? 0;
    if (['message', 'data', 'extra'].some(key => Object.hasOwn(update, key))) {
      if (update.message !== undefined) {
        row.content = update.message;
        if (row.swipes) row.swipes[active] = update.message;
        delete row.publicationDisplay;
      }
      if (update.data !== undefined) {
        row.variables ??= Array.from({ length: row.swipes?.length ?? 1 }, () => ({}));
        row.variables[active] = update.data;
        row.data = update.data;
      }
      if (update.extra !== undefined) {
        row.swipe_info ??= Array.from({ length: row.swipes?.length ?? 1 }, () => ({}));
        row.extra = update.extra;
        row.swipe_info[active] = { ...row.swipe_info[active], extra: update.extra };
      }
    } else if (['swipe_id', 'swipes', 'swipes_data', 'swipes_info'].some(key => update[key] !== undefined)) {
      const lengths = ['swipes', 'swipes_data', 'swipes_info'].flatMap(key => update[key] === undefined ? [] : [update[key].length]);
      const length = lengths.length ? Math.max(...lengths) : row.swipes?.length ?? 1;
      row.swipe_id = Math.min(Math.max(update.swipe_id ?? active, 0), length - 1);
      const swipes = update.swipes ?? row.swipes ?? [row.content];
      // A newly opened alternate may carry only the active draft's fields.
      const data = update.swipes_data ?? row.variables ?? { [active]: row.data ?? {} };
      const info = update.swipes_info ?? row.swipe_info ?? { [active]: { extra: row.extra ?? {} } };
      row.swipes = Array.from({ length }, (_, i) => swipes[i] ?? '');
      row.variables = Array.from({ length }, (_, i) => data[i] ?? {});
      row.swipe_info = Array.from({ length }, (_, i) => info[i] ?? {});
      row.content = row.swipes[row.swipe_id];
      row.data = row.variables[row.swipe_id];
      row.extra = row.swipe_info[row.swipe_id]?.extra ?? {};
      delete row.publicationDisplay;
    }
    if (typeof row.content !== 'string' || !['assistant', 'user', 'system'].includes(row.role) ||
      row.name !== undefined && typeof row.name !== 'string' || row.is_hidden !== undefined && typeof row.is_hidden !== 'boolean')
      throw stError('ST_API_MESSAGE_INPUT', '消息正文、名称、角色或隐藏状态无效');
    affected.push(id);
  }
  return affected;
}

export function projectChatMessage(row, id, name, data, includeSwipes) {
  const swipe_id = row.swipe_id ?? 0, swipes = row.swipes ?? [row.content];
  const swipes_data = swipes.map((_, i) => row.variables?.[i] ?? (i === swipe_id ? data : {}));
  const swipes_info = swipes.map((_, i) => row.swipe_info?.[i] ?? (i === swipe_id ? { extra: row.extra ?? {} } : {}));
  const common = { message_id: id, name: row.name ?? name, role: row.role, is_hidden: !!row.is_hidden };
  return includeSwipes ? { ...common, swipe_id, swipes, swipes_data, swipes_info }
    : { ...common, message: row.content, data, extra: row.swipe_info?.[swipe_id]?.extra ?? row.extra ?? {} };
}

import { validateStChat } from '../compatibility/portable-st-native.mjs';

// Only the desktop/mobile ST shell owns these message envelopes. Native Tavern
// chat exports need not carry shell state or world_runtime_message_id.
export function readStSessionEnvelope(saved) {
  if (saved?.format !== 'portable-game-session/v1' || !saved.scope) invalid();
  const { records } = validateStChat(saved.nativeSave, saved.scope);
  const meta = records[0].chat_metadata?.rph_st_shell;
  if (!Number.isSafeInteger(meta?.revision) || meta.revision < 0 || !Object.hasOwn(meta, 'state') ||
      (meta.title != null && typeof meta.title !== 'string') || records.length < 2) invalid();
  const ids = new Set();
  let turnCount = 0;
  for (let i = 1; i < records.length; i++) {
    const row = records[i], extra = row.extra, id = extra?.world_runtime_message_id;
    if (typeof row.mes !== 'string' || typeof id !== 'string' || !id || ids.has(id)) invalid();
    if (extra.swipes !== undefined && (!Array.isArray(extra.swipes) || !Number.isInteger(extra.swipe_id) ||
        extra.swipes[extra.swipe_id] !== row.mes)) invalid();
    ids.add(id);
    if (row.is_user === true) turnCount++;
  }
  return { meta, messageCount: records.length - 1, turnCount };
}

function invalid() {
  throw Object.assign(new Error('无法核对酒馆存档的会话状态或消息'), { code: 'BACKUP_STRUCTURE' });
}

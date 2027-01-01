import { ST_PLAY_MESSAGE_ID } from './unified-play.mjs';

export const ST_NATIVE_ROW_IDENTITY_REVISION = 'native-row-identity-r4';
const marker = 'worldRuntimeNativeRowIdentity';
const fail = message => Object.assign(new Error(message), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
function replaceOne(source, before, after) {
  if (source.split(before).length !== 2) throw fail('Fixed ST row identity anchor missing or repeated');
  return source.replace(before, after);
}

/** 原row对象是本次操作见证；只同步已有/本次新建ID，历史不同ID不猜迁移。 */
export function projectSt119NativeRowIdentitySourceCandidate(source) {
  if (typeof source !== 'string' || source.includes(marker) || source.includes('worldRuntimeNativeMessageCopyIdentity')) throw fail('Fixed ST row identity source missing or already projected');
  const key = JSON.stringify(ST_PLAY_MESSAGE_ID);
  const helpers = `
// ${marker}: identity witnesses only; no second transcript or completion receipt.
const worldRuntimeNativeRowWitness = new WeakMap();
function worldRuntimeNativeRowIdError() {
    return Object.assign(new Error('ST native row identity has conflicting or unbound historical variants'), { code: 'ST_PLAY_ROW_IDENTITY_UNBOUND' });
}
function worldRuntimeNativeRowParts(message) {
    return [message, ...(Array.isArray(message.swipe_info) ? message.swipe_info.filter(info => info && typeof info === 'object') : [])];
}
function worldRuntimeEnsureNativeRowIdentity(message, uuid) {
    if (!message || typeof message !== 'object') return;
    const witnessed = worldRuntimeNativeRowWitness.get(message);
    // null denotes an unconverted historical row. Keep its original per-swipe IDs and native behavior.
    if (witnessed === null) return;
    const hasSelected = message.extra && Object.hasOwn(message.extra, ${key});
    const selected = hasSelected ? message.extra[${key}] : undefined;
    if (!witnessed && !hasSelected && typeof uuid !== 'function') return;
    const parts = worldRuntimeNativeRowParts(message);
    if (!witnessed && !hasSelected && parts.slice(1).some(part => part.extra && Object.hasOwn(part.extra, ${key}))) {
        worldRuntimeNativeRowWitness.set(message, null);
        return; // The original play controller may assign the selected ID; hidden history is not a row witness.
    }
    const rowId = witnessed ?? (hasSelected ? selected : uuid());
    if (typeof rowId !== 'string' || !rowId.trim()) {
        if (witnessed) throw worldRuntimeNativeRowIdError();
        return; // Leave an invalid selected ID to the original controller's unchanged validation; never repair it.
    }
    // Different saved IDs do not block an old read/resume or authorize an inferred migration.
    // A conflict after this exact row has been witnessed is an actual identity violation, not old history.
    for (const part of parts) {
        if (part.extra && Object.hasOwn(part.extra, ${key}) && part.extra[${key}] !== rowId) {
            if (witnessed) throw worldRuntimeNativeRowIdError();
            worldRuntimeNativeRowWitness.set(message, null);
            return;
        }
    }
    worldRuntimeNativeRowWitness.set(message, rowId);
    for (const part of parts) {
        part.extra ??= {};
        part.extra[${key}] = rowId;
    }
    return rowId;
}
function worldRuntimeAssignNativeCopyIdentity(message) {
    if (!message.extra || !Object.hasOwn(message.extra, ${key})) return;
    const rowId = globalThis.crypto.randomUUID();
    worldRuntimeNativeRowWitness.set(message, rowId);
    for (const part of worldRuntimeNativeRowParts(message)) {
        part.extra ??= {};
        part.extra[${key}] = rowId;
    }
}
export const ${marker} = { ensure: worldRuntimeEnsureNativeRowIdentity };
// worldRuntimeNativeRowIdentityHelpersEnd
`;
  source = replaceOne(source,
    '        const clone = structuredClone(chat[this_edit_mes_id]);\n        clone.send_date = Date.now();',
    '        const clone = structuredClone(chat[this_edit_mes_id]);\n        clone.send_date = Date.now();\n        worldRuntimeAssignNativeCopyIdentity(clone);');
  source = replaceOne(source,
    '    if (!targetMessage) {\n        return false;\n    }\n\n    if (swipeId !== null) {',
    '    if (!targetMessage) {\n        return false;\n    }\n\n    worldRuntimeEnsureNativeRowIdentity(targetMessage);\n\n    if (swipeId !== null) {');
  source = replaceOne(source,
    '    targetMessage.extra = structuredClone(targetSwipeInfo?.extra) ?? {};\n\n    return true;',
    '    targetMessage.extra = structuredClone(targetSwipeInfo?.extra) ?? {};\n    worldRuntimeEnsureNativeRowIdentity(targetMessage);\n\n    return true;');
  source = replaceOne(source,
    '    // Only sync swipes if the chat is not pristine, so that macros in the greeting can resolve again on swipe',
    '    worldRuntimeEnsureNativeRowIdentity(targetMessage);\n\n    // Only sync swipes if the chat is not pristine, so that macros in the greeting can resolve again on swipe');
  source = replaceOne(source,
    '    return updated;\n}\n\n/**\n * Syncs the current message and all its data into the swipe data',
    '    worldRuntimeEnsureNativeRowIdentity(message);\n    return updated;\n}\n\n/**\n * Syncs the current message and all its data into the swipe data');
  source = replaceOne(source,
    '        chat.push(newMessage);\n        newMessage.extra = {};\n        newMessage.name = name2;',
    '        chat.push(newMessage);\n        newMessage.extra = {};\n        worldRuntimeEnsureNativeRowIdentity(newMessage, () => globalThis.crypto.randomUUID());\n        newMessage.name = name2;');
  // 原execution投影要求ready闭包仍为末尾；新helper只放在原swipe函数前，不改变原导入边顺序。
  return replaceOne(source, 'export function ensureSwipes(message) {', helpers + '\nexport function ensureSwipes(message) {');
}

/** 完整四工厂可选接线。低层既有native/play调用没有额外必需方法。 */
export function projectStNativeRowIdentityModuleSourcesCandidate(moduleSources) {
  if (!moduleSources || typeof moduleSources['unified-play.mjs'] !== 'string' || typeof moduleSources['unified-native-binding.mjs'] !== 'string') {
    throw fail('ST row identity requires the complete existing play and native binding sources');
  }
  const play = moduleSources['unified-play.mjs'], binding = moduleSources['unified-native-binding.mjs'];
  if (play.includes('native.ensureMessageIdentity') || binding.includes('st.worldRuntimeNativeRowIdentity')) throw fail('ST row identity module already projected');
  return { ...moduleSources,
    'unified-play.mjs': replaceOne(play, '    for (const message of state.chat) {\n      message.extra ??= {};',
      '    for (const message of state.chat) {\n      native.ensureMessageIdentity?.(message, uuid);\n      message.extra ??= {};'),
    'unified-native-binding.mjs': replaceOne(binding, '    open: locate,\n    read() {',
      '    open: locate,\n    ...(st.worldRuntimeNativeRowIdentity && { ensureMessageIdentity: (message, uuid) => st.worldRuntimeNativeRowIdentity.ensure(message, uuid) }),\n    read() {'),
  };
}

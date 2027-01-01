function replaceOnce(source, before, after) {
  const i = source.indexOf(before);
  if (i < 0 || source.indexOf(before, i + before.length) >= 0) {
    throw Object.assign(new Error('Fixed ST group bridge anchor changed: ' + before.split('\n')[0]), { code: 'ST_UNIFIED_SOURCE_DRIFT' });
  }
  return source.replace(before, () => after);
}

/** Extend the already projected close bridge, preserving the character/world paths. */
export function extendSt119GroupBridge(closeBridge) {
  let source = replaceOnce(closeBridge, "  if (command.operation === 'open') {\n    const context = getContext();", `  if (command.operation === 'open') {
    if (command.group) {
      const { worldRuntimeOpenManagedGroup, worldRuntimePersistManagedGroupPointer } = await import('/scripts/group-chats.js');
      return openStUnifiedGroupFromNative(command, {
        openGroup: worldRuntimeOpenManagedGroup, persistPointer: worldRuntimePersistManagedGroupPointer,
      });
    }
    const context = getContext();`);
  source = replaceOnce(source, "  if (command.operation === 'close') {\n    identity(command);", `  if (command.operation === 'close') {
    if (!command.group) identity(command);`);
  source = replaceOnce(source, '    let evidence = {};', `    if (command.group) throw new Error('Original ST group close was not confirmed');
    let evidence = {};`);
  return replaceOnce(source, 'import { assertStUnifiedNativeClose, closeStUnifiedFromNative }',
    'import { assertStUnifiedNativeClose, closeStUnifiedFromNative, openStUnifiedGroupFromNative }');
}

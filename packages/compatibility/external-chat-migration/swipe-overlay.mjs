import { isDeepStrictEqual } from 'node:util';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => record(value) && Object.keys(value).length > 0;
const defaultKeys = new Set(['delta_data', 'display_data', 'initialized_lorebooks', 'schema']);

// The shell and portable reader see the same retained message (record.extra).
// Check the exact inputs needed to undo an active overlay without using text
// or another candidate's values as evidence. The caller owns its error code.
export function importedOverlayDefaults(row, overlay, invalid) {
  if (overlay === undefined) return [];
  if (!nonempty(overlay) || Object.keys(overlay).some(key => !['defaults', 'variables'].includes(key) || !nonempty(overlay[key])))
    throw invalid();
  const defaults = Object.entries(overlay.defaults ?? {}), common = overlay.variables;
  const count = row?.swipes?.length, active = row?.swipe_id;
  if (!Array.isArray(row?.swipes) || count < 2 || !Number.isSafeInteger(active) || active < 0 || active >= count ||
      !Array.isArray(row.swipe_info) || row.swipe_info.length !== count || !Array.isArray(row.variables) ||
      !record(row.variables[active]) || !common && row.variables.length < count) throw invalid();
  for (let i = 0; i < count; i++) {
    const slot = row.variables[i], info = row.swipe_info[i];
    if (!record(info) || info.variables !== undefined && !record(info.variables) || slot != null && !record(slot))
      throw invalid();
    if (!slot && (info.variables || info.extra?.stat_data != null) ||
        slot && !Object.keys(slot).length && !info.variables) throw invalid();
  }

  for (const [key, entry] of defaults) {
    if (!defaultKeys.has(key) || Object.hasOwn(common ?? {}, key) || !record(entry) ||
        Object.keys(entry).length !== 2 || !Object.hasOwn(entry, 'value') || !Array.isArray(entry.slots) || !entry.slots.length)
      throw invalid();
    let cursor = 0;
    for (let i = 0; i < count; i++) {
      const slot = row.variables[i], own = Object.hasOwn(slot ?? {}, key);
      if (entry.slots[cursor] === i) {
        if (Object.hasOwn(row.swipe_info[i].variables ?? {}, key) || own !== (i === active) ||
            own && !isDeepStrictEqual(slot[key], entry.value)) throw invalid();
        cursor++;
      } else if (!own) throw invalid();
    }
    if (cursor !== entry.slots.length) throw invalid();
  }
  if (!common) return defaults;

  const current = row.variables[active];
  for (const [key, value] of Object.entries(common)) {
    if (['stat_data', '__proto__', 'prototype', 'constructor'].includes(key) ||
        !Object.hasOwn(current, key) || !isDeepStrictEqual(current[key], value)) throw invalid();
  }
  // An unindexed source cannot also supply a positional array. Only a real
  // swipe_info.variables property may appear under a covered key off-slot.
  for (let i = 0; i < count; i++) {
    if (i === active) continue;
    const slot = row.variables[i], original = row.swipe_info[i].variables;
    for (const key of Object.keys(slot ?? {})) {
      if (Object.hasOwn(common, key) && (!Object.hasOwn(original ?? {}, key) || !isDeepStrictEqual(slot[key], original[key])))
        throw invalid();
    }
    for (const key of Object.keys(original ?? {})) {
      if (Object.hasOwn(common, key) && !Object.hasOwn(slot, key)) throw invalid();
    }
  }
  return defaults;
}

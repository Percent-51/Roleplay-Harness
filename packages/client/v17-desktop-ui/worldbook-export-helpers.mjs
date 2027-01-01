// Shared pure serializer for exporting single-card worldbook JSON across v17 desktop & v27 mobile.
// Preserves all ST & AT isolation, visibility, group, link, and trigger metadata (including knownBy: []
// for forbid-model entries), while stripping internal UI-only `_ws*` and `sourceId` markers.

function safeClone(value) {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}

function stripInternalKeysRecursive(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    for (const item of obj) stripInternalKeysRecursive(item);
    return obj;
  }
  for (const key of Object.keys(obj)) {
    if (key.startsWith('_ws')) {
      delete obj[key];
      continue;
    }
    stripInternalKeysRecursive(obj[key]);
  }
  return obj;
}

function toStringArray(value) {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value === 'string') {
    return value.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

export function sanitizeWorldbookEntryForExport(rawEntry, idx = 0) {
  if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
    return {
      uid: idx,
      id: String(idx),
      key: [],
      keys: [],
      keysecondary: [],
      secondary_keys: [],
      comment: '',
      content: '',
      constant: false,
      disable: false,
      enabled: true,
    };
  }
  const cloned = stripInternalKeysRecursive(safeClone(rawEntry));
  delete cloned.sourceId;

  const rawId = rawEntry.id !== undefined && rawEntry.id !== null && String(rawEntry.id).trim() !== ''
    ? String(rawEntry.id).trim()
    : (rawEntry.uid !== undefined && rawEntry.uid !== null && String(rawEntry.uid).trim() !== ''
      ? String(rawEntry.uid).trim()
      : String(idx));

  const keys = toStringArray(cloned.keys ?? cloned.key ?? cloned.keywords);
  const secondaryKeys = toStringArray(cloned.secondaryKeys ?? cloned.secondary_keys ?? cloned.keysecondary);
  const isConstant = cloned.strategy === 'constant' || cloned.constant === true;
  const isDisabled = cloned.enabled === false || cloned.disabled === true || cloned.disable === true;

  delete cloned.strategy;
  delete cloned.secondaryKeys;
  delete cloned.disabled;
  const hasUseRegex = Object.hasOwn(cloned, 'useRegex');
  const useRegexVal = hasUseRegex ? Boolean(cloned.useRegex) : undefined;
  delete cloned.useRegex;

  const out = {
    ...cloned,
    uid: rawId,
    id: rawId,
    key: [...keys],
    keys: [...keys],
    keysecondary: [...secondaryKeys],
    secondary_keys: [...secondaryKeys],
    comment: typeof cloned.comment === 'string' ? cloned.comment : (typeof cloned.name === 'string' ? cloned.name : ''),
    content: typeof cloned.content === 'string' ? cloned.content : '',
    constant: isConstant,
    disable: isDisabled,
    enabled: !isDisabled,
  };

  if (out.order === undefined) out.order = 100;
  if (out.depth === undefined) out.depth = 4;
  if (out.probability === undefined) out.probability = 100;
  if (out.useProbability === undefined) out.useProbability = true;
  if (hasUseRegex && out.use_regex === undefined) out.use_regex = useRegexVal;

  // Explicitly preserve isolation/visibility arrays (including empty [] for forbid-model!).
  if (Array.isArray(rawEntry.knownBy)) out.knownBy = rawEntry.knownBy.map((x) => String(x));
  if (Array.isArray(rawEntry.excludeActors)) out.excludeActors = rawEntry.excludeActors.map((x) => String(x));
  if (Array.isArray(rawEntry.relatedEntryIds)) out.relatedEntryIds = rawEntry.relatedEntryIds.map((x) => String(x));

  if (out.extensions && typeof out.extensions === 'object' && !Array.isArray(out.extensions)) {
    stripInternalKeysRecursive(out.extensions);
    const rawAt = rawEntry.extensions?.rph_at;
    if (rawAt && typeof rawAt === 'object' && !Array.isArray(rawAt)) {
      const nextAt = { ...(out.extensions.rph_at || {}) };
      if (Array.isArray(rawAt.knownBy)) nextAt.knownBy = rawAt.knownBy.map((x) => String(x));
      if (Array.isArray(rawAt.excludeActors)) nextAt.excludeActors = rawAt.excludeActors.map((x) => String(x));
      if (Array.isArray(rawAt.relatedEntryIds)) nextAt.relatedEntryIds = rawAt.relatedEntryIds.map((x) => String(x));
      out.extensions.rph_at = nextAt;
    }
  }

  return out;
}

export function buildExportedWorldbookPayload(rawEntries, { book = null } = {}) {
  const list = Array.isArray(rawEntries) ? rawEntries : [];
  const entries = {};
  list.forEach((item, idx) => {
    entries[String(idx)] = sanitizeWorldbookEntryForExport(item, idx);
  });
  return {
    ...(book && typeof book === 'object' && book.groupIsCategory ? { groupIsCategory: true } : {}),
    entries,
  };
}

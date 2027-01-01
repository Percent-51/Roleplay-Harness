// Pure shared helpers for preserving unset ST preset sampling & context fields (DIY175/176).
// Never invents fake defaults (32768 / 2048 / 0.85 / 0.92) when fields are absent or explicitly cleared.

/**
 * Parse an optional numeric form input.
 * Returns `null` when empty/blank (explicitly unset/clear), finite number when valid,
 * or `undefined` when non-empty invalid text is given.
 */
export function parseOptionalNumber(raw, { integer = false, min = -Infinity, max = Infinity } = {}) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const num = integer ? parseInt(text, 10) : parseFloat(text);
  if (!Number.isFinite(num) || num < min || num > max) return undefined;
  return num;
}

/**
 * Parse an optional 3-state boolean form value.
 * Returns `null` when unset/empty/`'unset'`, `true` / `false` when explicit,
 * or `undefined` when unrecognized.
 */
export function parseOptionalBoolean(raw) {
  if (raw === null || raw === undefined || raw === '' || raw === 'unset') return null;
  if (raw === true || raw === 'true') return true;
  if (raw === false || raw === 'false') return false;
  return undefined;
}

/**
 * Format an optional context window size (in tokens) for compact list display.
 */
export function formatPresetContextLabel(contextLength) {
  if (typeof contextLength === 'number' && Number.isFinite(contextLength) && contextLength > 0) {
    return `${Math.round(contextLength / 1024)}K`;
  }
  return '未指定';
}

/**
 * Read sampling & context fields from an ST preset using the exact alias precedence of
 * `packages/compatibility/st-preset-options.mjs:15-22`.
 * Preserves explicit `0` and `false` while mapping absent fields to `null` (or `''` for `stream`).
 */
export function readStPresetSamplingFields(rawPreset = {}, generation = {}) {
  const preset = rawPreset && typeof rawPreset === 'object' ? rawPreset : {};
  const presetGen = preset.generation && typeof preset.generation === 'object' && !Array.isArray(preset.generation)
    ? preset.generation
    : {};
  const entryGen = generation && typeof generation === 'object' && !Array.isArray(generation)
    ? generation
    : {};
  const explicit = { ...presetGen, ...entryGen };
  const rawStream = explicit.stream ?? preset.stream ?? preset.stream_openai;
  return {
    temperature: explicit.temperature ?? preset.temperature ?? preset.temp_openai ?? null,
    topP: preset.top_p ?? null,
    contextLength: explicit.contextLength ?? preset.contextLength ?? preset.openai_max_context ?? null,
    maxOutputTokens: explicit.maxOutputTokens ?? preset.maxOutputTokens ?? preset.openai_max_tokens ?? null,
    frequencyPenalty: preset.frequency_penalty ?? null,
    presencePenalty: preset.presence_penalty ?? null,
    stream: typeof rawStream === 'boolean' ? rawStream : ''
  };
}

/**
 * Build `preset` and `generation` objects for `engineConfig.savePreset` using diff semantics:
 * untouched fields are NEVER rewritten or copied out of `preset.generation` / aliases.
 * Changed or explicitly cleared fields remove all shadowing aliases before writing/deleting canonical keys.
 */
export function buildPreservedStPresetSave({
  basePreset = {},
  baseGeneration = {},
  blocksPatch = {},
  fields = {}
} = {}) {
  const nextPreset = structuredClone(basePreset && typeof basePreset === 'object' ? basePreset : {});
  const nextGeneration = structuredClone(baseGeneration && typeof baseGeneration === 'object' ? baseGeneration : {});
  const initialSampling = readStPresetSamplingFields(basePreset, baseGeneration);
  const initialWi = readStPresetWorldInfoFields(basePreset, baseGeneration);

  const norm = (value) => (value === '' || value === undefined || value === null ? null : value);
  const isFieldChanged = (key, prevValue) => {
    if (!Object.hasOwn(fields, key) || fields[key] === undefined) return false;
    return fields[key] !== norm(prevValue);
  };

  const applyOptional = (obj, key, value) => {
    if (value === undefined) return; // invalid input ignored
    if (value === null) {
      delete obj[key];
    } else {
      obj[key] = value;
    }
  };

  const cleanPresetGen = (...keys) => {
    if (!nextPreset.generation || typeof nextPreset.generation !== 'object' || Array.isArray(nextPreset.generation)) return;
    for (const k of keys) delete nextPreset.generation[k];
  };

  if (isFieldChanged('temperature', initialSampling.temperature)) {
    delete nextPreset.temp_openai;
    cleanPresetGen('temperature');
    applyOptional(nextPreset, 'temperature', fields.temperature);
    applyOptional(nextGeneration, 'temperature', fields.temperature);
  }

  // Always drop legacy invalid `entry.generation.topP` so backend PRESET_GENERATION_FIELDS never rejects it.
  if (Object.hasOwn(fields, 'topP')) {
    delete nextGeneration.topP;
  }
  if (isFieldChanged('topP', initialSampling.topP)) {
    cleanPresetGen('topP');
    applyOptional(nextPreset, 'top_p', fields.topP);
  }

  if (isFieldChanged('contextLength', initialSampling.contextLength)) {
    delete nextPreset.contextLength;
    cleanPresetGen('contextLength');
    applyOptional(nextPreset, 'openai_max_context', fields.contextLength);
    applyOptional(nextGeneration, 'contextLength', fields.contextLength);
  }

  if (isFieldChanged('maxOutputTokens', initialSampling.maxOutputTokens)) {
    delete nextPreset.maxOutputTokens;
    cleanPresetGen('maxOutputTokens');
    applyOptional(nextPreset, 'openai_max_tokens', fields.maxOutputTokens);
    applyOptional(nextGeneration, 'maxOutputTokens', fields.maxOutputTokens);
  }

  if (isFieldChanged('frequencyPenalty', initialSampling.frequencyPenalty)) {
    applyOptional(nextPreset, 'frequency_penalty', fields.frequencyPenalty);
  }

  if (isFieldChanged('presencePenalty', initialSampling.presencePenalty)) {
    applyOptional(nextPreset, 'presence_penalty', fields.presencePenalty);
  }

  if (isFieldChanged('stream', initialSampling.stream)) {
    delete nextPreset.stream;
    cleanPresetGen('stream');
    applyOptional(nextPreset, 'stream_openai', fields.stream);
    applyOptional(nextGeneration, 'stream', fields.stream);
  }

  // World info settings: only mutate keys the user actually changed or explicitly cleared.
  const scanDepthChanged = isFieldChanged('scanDepth', initialWi.wiScanDepth);
  const wiBudgetPctChanged = isFieldChanged('wiBudgetPct', initialWi.wiBudgetPct);
  const wiBudgetCapChanged = isFieldChanged('wiBudgetCap', initialWi.wiBudgetCap);
  if (scanDepthChanged || wiBudgetPctChanged || wiBudgetCapChanged) {
    const nextWi = (nextPreset.world_info_settings && typeof nextPreset.world_info_settings === 'object')
      ? { ...nextPreset.world_info_settings }
      : {};
    if (scanDepthChanged) {
      delete nextPreset.scanDepth;
      cleanPresetGen('scanDepth');
      applyOptional(nextWi, 'world_info_depth', fields.scanDepth);
      applyOptional(nextGeneration, 'scanDepth', fields.scanDepth);
      applyOptional(nextPreset, 'scan_depth', fields.scanDepth);
    }
    if (wiBudgetPctChanged) {
      delete nextPreset.world_info_budget;
      applyOptional(nextWi, 'world_info_budget', fields.wiBudgetPct);
    }
    if (wiBudgetCapChanged) {
      delete nextPreset.world_info_budget_cap;
      applyOptional(nextWi, 'world_info_budget_cap', fields.wiBudgetCap);
    }
    if (Object.keys(nextWi).length > 0) nextPreset.world_info_settings = nextWi;
    else delete nextPreset.world_info_settings;
  }

  if (blocksPatch && typeof blocksPatch === 'object') {
    Object.assign(nextPreset, blocksPatch);
  }
  if (nextPreset.generation && typeof nextPreset.generation === 'object' && !Array.isArray(nextPreset.generation) && Object.keys(nextPreset.generation).length === 0) {
    delete nextPreset.generation;
  }

  return { preset: nextPreset, generation: nextGeneration };
}

/**
 * Read global world-info fields from an ST preset using the exact alias precedence of
 * `packages/compatibility/st-preset-options.mjs:25-36`.
 */
export function readStPresetWorldInfoFields(rawPreset = {}, generation = {}) {
  const preset = rawPreset && typeof rawPreset === 'object' ? rawPreset : {};
  const presetGen = preset.generation && typeof preset.generation === 'object' && !Array.isArray(preset.generation)
    ? preset.generation
    : {};
  const entryGen = generation && typeof generation === 'object' && !Array.isArray(generation)
    ? generation
    : {};
  // Exact precedence of stPresetOptions: { ...preset.generation, ...entry.generation }
  const gen = { ...presetGen, ...entryGen };
  const wi = preset.world_info_settings && typeof preset.world_info_settings === 'object'
    ? preset.world_info_settings
    : {};
  return {
    wiScanDepth: gen.scanDepth ?? preset.scanDepth ?? preset.scan_depth ?? wi.world_info_depth ?? '',
    wiBudgetPct: wi.world_info_budget ?? preset.world_info_budget ?? '',
    wiBudgetCap: wi.world_info_budget_cap ?? preset.world_info_budget_cap ?? '',
    wiCaseSensitive: parseOptionalBoolean(gen.caseSensitive ?? preset.caseSensitive ?? preset.world_info_case_sensitive ?? wi.world_info_case_sensitive ?? wi.caseSensitive) ?? '',
    wiMatchWholeWords: parseOptionalBoolean(gen.wholeWords ?? gen.matchWholeWords ?? preset.wholeWords ?? preset.matchWholeWords ?? preset.world_info_match_whole_words ?? wi.world_info_match_whole_words ?? wi.matchWholeWords) ?? '',
    wiRecursive: parseOptionalBoolean(gen.recursive ?? preset.recursive ?? preset.world_info_recursive ?? wi.world_info_recursive ?? wi.recursive) ?? '',
    wiMaxRecursionSteps: gen.maxRecursionSteps ?? preset.maxRecursionSteps ?? preset.world_info_max_recursion_steps ?? wi.world_info_max_recursion_steps ?? wi.maxRecursionSteps ?? ''
  };
}

/**
 * Apply canonical global world-info fields onto an ST preset and delete all shadowing
 * top-level / `entry.generation` / `preset.generation` / nested aliases so
 * `stPresetOptions(savedEntry)` strictly matches what the user saved or cleared
 * without erasing unrelated fields in `preset.generation`.
 */
export function applyStPresetWorldInfoSave({
  basePreset = {},
  baseGeneration = {},
  fields = {}
} = {}) {
  const nextPreset = structuredClone(basePreset && typeof basePreset === 'object' ? basePreset : {});
  const nextGeneration = structuredClone(baseGeneration && typeof baseGeneration === 'object' ? baseGeneration : {});
  const initialWi = readStPresetWorldInfoFields(basePreset, baseGeneration);
  const norm = (value) => (value === '' || value === undefined || value === null ? null : value);
  const isFieldChanged = (fieldKey, prevValue) => {
    if (!Object.hasOwn(fields, fieldKey) || fields[fieldKey] === undefined) return false;
    return fields[fieldKey] !== norm(prevValue);
  };
  const cleanPresetGen = (...keys) => {
    if (!nextPreset.generation || typeof nextPreset.generation !== 'object' || Array.isArray(nextPreset.generation)) return;
    for (const k of keys) delete nextPreset.generation[k];
  };
  const nextWi = (nextPreset.world_info_settings && typeof nextPreset.world_info_settings === 'object')
    ? { ...nextPreset.world_info_settings }
    : {};

  const applyOptional = (obj, key, value) => {
    if (value === undefined) return;
    if (value === null) delete obj[key];
    else obj[key] = value;
  };

  if (isFieldChanged('scanDepth', initialWi.wiScanDepth)) {
    delete nextPreset.scanDepth;
    cleanPresetGen('scanDepth');
    applyOptional(nextPreset, 'scan_depth', fields.scanDepth);
    applyOptional(nextGeneration, 'scanDepth', fields.scanDepth);
    applyOptional(nextWi, 'world_info_depth', fields.scanDepth);
  }
  if (isFieldChanged('wiBudgetPct', initialWi.wiBudgetPct)) {
    delete nextPreset.world_info_budget;
    applyOptional(nextWi, 'world_info_budget', fields.wiBudgetPct);
  }
  if (isFieldChanged('wiBudgetCap', initialWi.wiBudgetCap)) {
    delete nextPreset.world_info_budget_cap;
    applyOptional(nextWi, 'world_info_budget_cap', fields.wiBudgetCap);
  }
  if (isFieldChanged('wiCaseSensitive', initialWi.wiCaseSensitive)) {
    delete nextGeneration.caseSensitive;
    cleanPresetGen('caseSensitive');
    delete nextPreset.caseSensitive;
    delete nextPreset.world_info_case_sensitive;
    delete nextWi.caseSensitive;
    applyOptional(nextWi, 'world_info_case_sensitive', fields.wiCaseSensitive);
  }
  if (isFieldChanged('wiMatchWholeWords', initialWi.wiMatchWholeWords)) {
    delete nextGeneration.wholeWords;
    delete nextGeneration.matchWholeWords;
    cleanPresetGen('wholeWords', 'matchWholeWords');
    delete nextPreset.wholeWords;
    delete nextPreset.matchWholeWords;
    delete nextPreset.world_info_match_whole_words;
    delete nextWi.matchWholeWords;
    applyOptional(nextWi, 'world_info_match_whole_words', fields.wiMatchWholeWords);
  }
  if (isFieldChanged('wiRecursive', initialWi.wiRecursive)) {
    delete nextGeneration.recursive;
    cleanPresetGen('recursive');
    delete nextPreset.recursive;
    delete nextPreset.world_info_recursive;
    delete nextWi.recursive;
    applyOptional(nextWi, 'world_info_recursive', fields.wiRecursive);
  }
  if (isFieldChanged('wiMaxRecursionSteps', initialWi.wiMaxRecursionSteps)) {
    delete nextGeneration.maxRecursionSteps;
    cleanPresetGen('maxRecursionSteps');
    delete nextPreset.maxRecursionSteps;
    delete nextPreset.world_info_max_recursion_steps;
    delete nextWi.maxRecursionSteps;
    applyOptional(nextWi, 'world_info_max_recursion_steps', fields.wiMaxRecursionSteps);
  }

  if (Object.keys(nextWi).length > 0) nextPreset.world_info_settings = nextWi;
  else delete nextPreset.world_info_settings;
  if (nextPreset.generation && typeof nextPreset.generation === 'object' && !Array.isArray(nextPreset.generation) && Object.keys(nextPreset.generation).length === 0) {
    delete nextPreset.generation;
  }

  return { preset: nextPreset, generation: nextGeneration };
}

/**
 * Compute new ID order after moving `targetId` by `direction` (-1 up, +1 down).
 * Returns null if the move is out of bounds or targetId is missing.
 */
export function computeReorderedIds(list, targetId, direction) {
  if (!Array.isArray(list) || !targetId) return null;
  const dir = Number(direction);
  if (dir !== -1 && dir !== 1) return null;
  const ids = list.map(item => String(item?.id || ''));
  if (ids.some(id => !id)) return null;
  const idx = ids.indexOf(String(targetId));
  if (idx < 0) return null;
  const swapIdx = idx + dir;
  if (swapIdx < 0 || swapIdx >= ids.length) return null;
  const next = [...ids];
  [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
  return next;
}

/**
 * Verify a `reorderWorldbooks` / `reorderRegex` receipt matches the requested order and revision.
 */
export function isVerifiedReorderReceipt(receipt, expectedIds) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) return false;
  if (typeof receipt.revision !== 'number' || !Number.isFinite(receipt.revision)) return false;
  if (!Array.isArray(receipt.ids) || !Array.isArray(expectedIds)) return false;
  if (receipt.ids.length !== expectedIds.length) return false;
  return receipt.ids.every((id, i) => id === expectedIds[i]);
}

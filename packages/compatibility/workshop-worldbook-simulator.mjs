// Shared by the workbench and Node preflight. Keep browser preview code out of this dependency graph.
export function estimateRpTokens(text) {
  const s = String(text || "");
  if (!s) return 0;
  let cjk = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk += 1;
    }
  }
  const nonCjk = s.length - cjk;
  return Math.max(1, Math.ceil(cjk * 1.15 + nonCjk / 3.8));
}

function testWorldbookKey(rawKey, sample, sampleLower, caseSensitive, wholeWords) {
  const trimmed = String(rawKey || "").trim();
  if (!trimmed) return { ok: false };
  const reMatch = /^\/(.+)\/([gimsuy]*)$/i.exec(trimmed);
  if (reMatch) {
    try {
      const flags = reMatch[2].replace(/g/g, "");
      const re = new RegExp(reMatch[1], flags);
      return { ok: re.test(sample), kind: "正则", key: trimmed };
    } catch (err) {
      return { ok: false, error: err?.message || String(err), key: trimmed };
    }
  }
  const hay = caseSensitive ? sample : sampleLower;
  const ndl = caseSensitive ? trimmed : trimmed.toLowerCase();
  if (wholeWords && !/\s/.test(ndl)) {
    const escRe = ndl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return { ok: new RegExp(`(?:^|\\W)${escRe}(?:$|\\W)`).test(hay), kind: "全词", key: trimmed };
  }
  return { ok: hay.includes(ndl), kind: "文本", key: trimmed };
}

function entryTitleOf(entry) {
  return String(entry?.comment || entry?.title || entry?.name || entry?.id || "未命名条目");
}

function entryContentOf(entry) {
  return String(entry?.content ?? entry?.text ?? "");
}

function entryKeysOf(entry) {
  if (Array.isArray(entry?.keys)) return entry.keys;
  if (Array.isArray(entry?.keywords)) return entry.keywords;
  return [];
}

function isConstantEntry(entry) {
  return entry?.strategy === "constant" || entry?.constant === true;
}

function recordRegexError(regexErrors, entry, key, error, entryIndex) {
  if (regexErrors.length >= 10) return;
  if (regexErrors.some((e) => e.entryId === entry.id && e.entryIndex === entryIndex && e.key === key)) return;
  regexErrors.push({ entryId: entry.id, ...(entryIndex !== undefined && { entryIndex }), comment: entryTitleOf(entry), key, error });
}

function evaluateSelectiveEntry(entry, sample, sampleLower, regexErrors, entryIndex) {
  const keys = entryKeysOf(entry);
  if (!keys.length) return null;
  const caseSensitive = Boolean(entry.caseSensitive);
  const wholeWords = Boolean(entry.matchWholeWords);
  const pHits = [];
  for (const k of keys) {
    const r = testWorldbookKey(k, sample, sampleLower, caseSensitive, wholeWords);
    if (r.error) {
      recordRegexError(regexErrors, entry, r.key, r.error, entryIndex);
      continue;
    }
    if (r.ok) pHits.push(r.key);
  }
  if (!pHits.length) return null;

  const skeys = Array.isArray(entry.secondaryKeys)
    ? entry.secondaryKeys.filter((k) => String(k || "").trim())
    : Array.isArray(entry.secondary_keys)
      ? entry.secondary_keys.filter((k) => String(k || "").trim())
      : Array.isArray(entry.keysecondary)
        ? entry.keysecondary.filter((k) => String(k || "").trim())
        : [];
  const sHits = [];
  if (skeys.length) {
    for (const sk of skeys) {
      const r = testWorldbookKey(sk, sample, sampleLower, caseSensitive, wholeWords);
      if (r.error) {
        recordRegexError(regexErrors, entry, r.key, r.error, entryIndex);
        continue;
      }
      if (r.ok) sHits.push(r.key);
    }
    const rawLogic = entry.selectiveLogic ?? entry.selective_logic ?? "AND_ANY";
    const numLogic = { 0: "AND_ANY", 1: "NOT_ALL", 2: "NOT_ANY", 3: "AND_ALL" };
    const logic = typeof rawLogic === "number" ? (numLogic[rawLogic] || "AND_ANY") : String(rawLogic || "AND_ANY");
    const passSec = logic === "AND_ALL" ? sHits.length === skeys.length
      : logic === "NOT_ANY" ? sHits.length === 0
      : logic === "NOT_ALL" ? sHits.length < skeys.length
      : sHits.length > 0;
    if (!passSec) return null;
  }
  return { matchedKeys: pHits.slice(0, 6), matchedSecondary: sHits.slice(0, 4) };
}

export function simulateWorldbookTriggers({
  entries = [],
  sampleText = "",
  budgetTokens = 4096,
  includeRecursion = true,
  includeEntryIndex = false,
  maxDisplay = 80
} = {}) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const list = Array.isArray(entries) ? entries : [];
  const sample = String(sampleText || "");
  const sampleLower = sample.toLowerCase();
  const safeBudget = Math.max(128, Number(budgetTokens) || 4096);
  const regexErrors = [];

  let enabledCount = 0;
  let disabledCount = 0;
  const triggered = [];
  const triggeredEntries = new Set();

  // Pass 0 + Pass 1: constant entries and direct keyword hits
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e) continue;
    if (e.enabled === false) {
      disabledCount += 1;
      continue;
    }
    enabledCount += 1;
    if (isConstantEntry(e)) {
      triggered.push({ entry: e, entryIndex: i, reason: "constant", matchedKeys: [], matchedSecondary: [] });
      triggeredEntries.add(e);
      continue;
    }
    if (!sample.trim() || e.delayUntilRecursion) continue;
    const hit = evaluateSelectiveEntry(e, sample, sampleLower, regexErrors, includeEntryIndex ? i : undefined);
    if (hit) {
      triggered.push({ entry: e, entryIndex: i, reason: "keyword", matchedKeys: hit.matchedKeys, matchedSecondary: hit.matchedSecondary });
      triggeredEntries.add(e);
    }
  }

  // Pass 2: optional 1-hop recursion scan over non-preventRecursion triggered contents
  let recursionHitCount = 0;
  if (includeRecursion && triggered.length > 0) {
    const recCorpus = triggered
      .filter((item) => !item.entry.preventRecursion)
      .map((item) => entryContentOf(item.entry))
      .filter(Boolean)
      .join("\n");
    if (recCorpus.trim()) {
      const recLower = recCorpus.toLowerCase();
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!e || e.enabled === false || triggeredEntries.has(e)) continue;
        if (e.excludeRecursion) continue;
        const hit = evaluateSelectiveEntry(e, recCorpus, recLower, regexErrors, includeEntryIndex ? i : undefined);
        if (hit) {
          recursionHitCount += 1;
          triggered.push({ entry: e, entryIndex: i, reason: "recursion", matchedKeys: hit.matchedKeys, matchedSecondary: hit.matchedSecondary });
          triggeredEntries.add(e);
        }
      }
    }
  }

  // Sort by constant first, then insertion order ascending (tie-break by comment)
  triggered.sort((a, b) => {
    const aConst = a.reason === "constant" ? 0 : 1;
    const bConst = b.reason === "constant" ? 0 : 1;
    if (aConst !== bConst) return aConst - bConst;
    const oa = Number(a.entry.order ?? a.entry.insertionOrder ?? 100);
    const ob = Number(b.entry.order ?? b.entry.insertionOrder ?? 100);
    if (oa !== ob) return oa - ob;
    return entryTitleOf(a.entry).localeCompare(entryTitleOf(b.entry), "zh-CN");
  });

  let accTokens = 0;
  let totalChars = 0;
  let constantCount = 0;
  let directHitCount = 0;
  let overBudgetCount = 0;

  const projected = triggered.map((item) => {
    const content = entryContentOf(item.entry);
    const chars = content.length;
    const tokens = estimateRpTokens(content);
    totalChars += chars;
    if (item.reason === "constant") constantCount += 1;
    else if (item.reason === "keyword") directHitCount += 1;
    const withinBudget = item.reason === "constant" || accTokens + tokens <= safeBudget;
    accTokens += tokens;
    if (!withinBudget) overBudgetCount += 1;
    return {
      id: item.entry.id,
      ...(includeEntryIndex && { entryIndex: item.entryIndex }),
      comment: entryTitleOf(item.entry),
      group: item.entry.group || "",
      position: item.entry.position || "after_char",
      depth: Number(item.entry.depth ?? 4),
      order: Number(item.entry.order ?? item.entry.insertionOrder ?? 100),
      reason: item.reason,
      matchedKeys: item.matchedKeys,
      matchedSecondary: item.matchedSecondary,
      chars,
      tokens,
      withinBudget
    };
  });

  const elapsedMs = Math.max(0, +(((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0)).toFixed(2));
  const limit = Math.max(10, Number(maxDisplay) || 80);
  return {
    totalEntries: list.length,
    enabledCount,
    disabledCount,
    constantCount,
    directHitCount,
    recursionHitCount,
    totalTriggeredCount: projected.length,
    overBudgetCount,
    totalChars,
    totalTokens: accTokens,
    budgetTokens: safeBudget,
    budgetPercent: Math.round((accTokens / safeBudget) * 100),
    items: projected.slice(0, limit),
    truncatedCount: Math.max(0, projected.length - limit),
    regexErrors,
    elapsedMs
  };
}

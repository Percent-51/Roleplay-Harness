// Pure read-only formatter and authoritative preflight preview helper for PNG card import selection.
// Never mutates the preflight payload, never leaks raw keys or unselected drafts, and never invents counts.

const CARRIER_LABELS = Object.freeze({
  chara: '标准槽（chara）',
  ccv3: '标准槽（ccv3）',
  other: '非标准文本槽'
});

export function formatPngImportSelection(preflight) {
  if (preflight?.state !== 'ready' || preflight?.nativeCard === true) return null;
  const sel = preflight?.preview?.pngSelection;
  if (!sel || typeof sel !== 'object') return null;
  if (!Number.isSafeInteger(sel.count) || sel.count < 1) return null;
  if (!Number.isSafeInteger(sel.selectedIndex) || sel.selectedIndex < 0 || sel.selectedIndex >= sel.count) return null;
  if (!Object.hasOwn(CARRIER_LABELS, sel.carrier)) return null;
  if (typeof sel.different !== 'boolean') return null;
  if (!(sel.count > 1 || sel.carrier === 'other')) return null;

  const carrierLabel = CARRIER_LABELS[sel.carrier];
  const nth = sel.selectedIndex + 1;
  const different = sel.count > 1 ? sel.different : false;
  let headline;
  let saveNote;
  if (sel.count > 1) {
    headline = different
      ? `此 PNG 含 ${sel.count} 份可读角色卡，本次预检与导入读取第 ${nth} 份（${carrierLabel}），与其他稿件内容存在差异。`
      : `此 PNG 含 ${sel.count} 份可读角色卡，本次预检与导入读取第 ${nth} 份（${carrierLabel}），其余稿件内容一致。`;
    saveNote = '另存标准 PNG 或 JSON 卡时仅保留本次选中的一份；如需保留其余稿件，请保留原图。';
  } else {
    headline = `此 PNG 的角色卡位于非标准文本槽，本次预检与导入读取第 ${nth} 份（${carrierLabel}）。`;
    saveNote = '另存标准 PNG 或 JSON 卡时仅含一份标准格式角色卡；如需保留原图结构，请保留原图。';
  }
  return Object.freeze({
    count: sel.count,
    selectedIndex: sel.selectedIndex,
    nth,
    carrier: sel.carrier,
    carrierLabel,
    different,
    headline,
    saveNote,
    text: `${headline}${saveNote}`
  });
}

const initialLocalCounts = new WeakMap();

function toNonNegInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function readItemFileIdentity(item) {
  const hasRawFile = Object.hasOwn(item, 'rawFile');
  const hasFile = Object.hasOwn(item, 'file');
  const hasFileObj = hasRawFile || hasFile;
  const fileObj = hasRawFile ? item.rawFile : (hasFile ? item.file : undefined);
  const fileName = typeof item.fileName === 'string' ? item.fileName : undefined;
  return { hasFileObj, fileObj, fileName };
}

function trackInitialLocalCounts(item) {
  const nextId = readItemFileIdentity(item);
  const existing = initialLocalCounts.get(item);
  if (!existing) {
    const entry = {
      ...nextId,
      ejsCount: toNonNegInt(item.ejsCount),
      varCount: toNonNegInt(item.varCount),
      invalidated: false
    };
    initialLocalCounts.set(item, entry);
    return entry;
  }
  const sameItemFile = existing.hasFileObj === nextId.hasFileObj
    && Object.is(existing.fileObj, nextId.fileObj)
    && existing.fileName === nextId.fileName;
  if (!sameItemFile) {
    const invalidated = {
      ...nextId,
      ejsCount: 0,
      varCount: 0,
      invalidated: true
    };
    initialLocalCounts.set(item, invalidated);
    return invalidated;
  }
  return existing;
}

export function applyAuthoritativePreflightPreview(item, result) {
  if (!item || typeof item !== 'object') return;
  const cached = trackInitialLocalCounts(item);
  const hasReadyPreview = Boolean(result?.state === 'ready' && result?.preview && typeof result.preview === 'object');
  item.preflightAuthoritative = hasReadyPreview;
  if (!hasReadyPreview) {
    item.pngSelectionSummary = null;
    item.hideLocalSlotCounts = false;
    if (result?.state === 'unavailable') {
      if (cached.invalidated) {
        item.ejsCount = 0;
        item.varCount = 0;
        item.hideLocalSlotCounts = true;
      }
      return;
    }
    item.author = '';
    item.synopsis = '';
    item.tags = [];
    item.wbEntriesCount = 0;
    item.regexCount = 0;
    item.openingCount = 0;
    item.ejsCount = 0;
    item.varCount = 0;
    return;
  }

  const pngSel = formatPngImportSelection(result);
  item.pngSelectionSummary = pngSel;

  const pv = result.preview;
  if (typeof pv.title === 'string' && pv.title.trim()) {
    item.title = pv.title.trim();
  }
  if (Object.hasOwn(pv, 'author')) {
    item.author = typeof pv.author === 'string' ? pv.author.trim() : '';
  }
  if (Object.hasOwn(pv, 'description')) {
    item.synopsis = typeof pv.description === 'string' ? pv.description.trim().slice(0, 3000) : '';
  }
  if (Object.hasOwn(pv, 'tags')) {
    item.tags = Array.isArray(pv.tags)
      ? [...new Set(pv.tags.map(t => String(t || '').trim()).filter(Boolean))]
      : [];
  }
  if (Object.hasOwn(pv, 'worldbookEntries')) {
    item.wbEntriesCount = Number.isFinite(Number(pv.worldbookEntries)) ? Math.max(0, Number(pv.worldbookEntries)) : 0;
  }
  if (Object.hasOwn(pv, 'regexCount')) {
    item.regexCount = Number.isFinite(Number(pv.regexCount)) ? Math.max(0, Number(pv.regexCount)) : 0;
  }
  if (Object.hasOwn(pv, 'openingCount')) {
    item.openingCount = Number.isFinite(Number(pv.openingCount)) ? Math.max(0, Number(pv.openingCount)) : 0;
  }
  if (pngSel || cached.invalidated) {
    item.hideLocalSlotCounts = true;
    item.ejsCount = 0;
    item.varCount = 0;
  } else {
    item.hideLocalSlotCounts = false;
    item.ejsCount = cached.ejsCount;
    item.varCount = cached.varCount;
  }
}

export function mergeMobilePreflightRetry(payload, result) {
  if (!payload || typeof payload !== 'object') return payload;
  const ready = result?.state === 'ready';
  payload.state = result?.state ?? '';
  payload.recommendation = ready ? (result.recommendation ?? null) : null;
  payload.preview = ready ? (result.preview ?? null) : null;
  payload.message = typeof result?.message === 'string' ? result.message : '';
  payload.remoteScriptDomains = ready ? (result?.remoteScriptDomains ?? null) : null;
  payload.remoteInspectionUnavailable = Boolean(result?.remoteInspectionUnavailable);
  payload.nativeCard = result?.nativeCard === true;
  payload.atAuthorState = ready ? (result?.atAuthorState ?? null) : null;
  payload.preflight = result;
  payload.remoteChecked = false;
  payload.retrying = false;
  return payload;
}

// Shared dual-end (Desktop v17 & Mobile v27) author initial-value editor for CORE 269.
// Strictly aligns with docs/workshop-trial-parity.md ("改一项初值，先看它落在哪块面板"):
// - Uses authenticated api.workshop("workshopCardState", input) (read / preview / save)
// - Identifies every field strictly by its full `paths` group (never by `field.key` alone)
// - Preserves per-path uncommitted/mid-save edits across reads, saves, switches, and refreshes
// - Keeps per-card save locks & pendingVerify records independent of current selection/view
// - Preserves scalar types & falsy values (0, false, "")
// - Renders preview documentHtml strictly inside empty-permission sandbox="" offline srcdoc iframes
// - Separates "initial value saved" from "whole-card sync skipped/failed" without clobbering dirty/conflict drafts.

const RUNTIME_UI_TO_BACKEND = Object.freeze({
  st: 'sillytavern',
  sillytavern: 'sillytavern',
  'agent-tavern': 'agent-tavern',
  at: 'agent-tavern',
  'living-world': 'cooperative-rp-runtime',
  coop: 'cooperative-rp-runtime',
  'cooperative-rp-runtime': 'cooperative-rp-runtime'
});

const PASSIVE_OFFLINE_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "media-src 'none'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ');

const CONFLICT_CODES = new Set([
  'WORKSHOP_COPY_STALE',
  'ORIGINAL_UI_CONFLICT',
  'WORKSHOP_FIELD_CONFLICT',
  'NATIVE_EDIT_CONFLICT'
]);

const PERMISSION_CODES = new Set([
  'WORKSHOP_CARD_READONLY',
  'WORKSHOP_PERMISSION_DENIED',
  'WORKSHOP_WRITE_FORBIDDEN',
  'FORBIDDEN',
  'UNAUTHORIZED'
]);

const UNSUPPORTED_CODES = new Set([
  'WORKSHOP_STATE_UNSUPPORTED',
  'WORKSHOP_CARD_STATE_UNSUPPORTED',
  'WORKSHOP_RUNTIME_UNSUPPORTED',
  'PLAY_OPERATION_UNSUPPORTED',
  'DESKTOP_02_NOT_FOUND'
]);

function defaultEsc(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveWorkshopCardStateScope(card) {
  if (!card || typeof card !== 'object') return null;
  if (card.projectId) return null;
  const rawRuntime = card.runtimeId || card.systemId || '';
  const runtimeId = RUNTIME_UI_TO_BACKEND[rawRuntime] || rawRuntime;
  if (runtimeId !== 'sillytavern' && runtimeId !== 'agent-tavern') return null;
  const workId = typeof card.workId === 'string' && card.workId.trim()
    ? card.workId.trim()
    : (typeof card.id === 'string' && card.id.trim() ? card.id.trim() : '');
  if (!workId) return null;
  return { runtimeId, workId };
}

export function workshopCardStateScopeKey(scope) {
  if (!scope?.runtimeId || !scope?.workId) return '';
  return `${scope.runtimeId}::${scope.workId}`;
}

export function fieldPathsKey(paths) {
  return JSON.stringify(Array.isArray(paths) ? paths : []);
}

export function formatSingleCardStatePath(path) {
  if (!Array.isArray(path) || path.length === 0) return '(空路径)';
  let out = '';
  for (let i = 0; i < path.length; i += 1) {
    const seg = path[i];
    if (typeof seg === 'number' && Number.isInteger(seg)) {
      out += `[${seg}]`;
    } else {
      const s = String(seg);
      const isSimpleIdent = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(s);
      if (isSimpleIdent) {
        out += i === 0 ? s : `.${s}`;
      } else {
        out += `[${JSON.stringify(s)}]`;
      }
    }
  }
  return out;
}

export function resolveFieldGroupLabel(field) {
  if (typeof field?.templateId === 'string' && field.templateId.trim()) {
    return `模板：${field.templateId.trim()}`;
  }
  if (Array.isArray(field?.panels) && field.panels.length > 0) {
    return `面板：${String(field.panels[0])}`;
  }
  return '作品基础初值';
}

export function sameScalarValue(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return a === b;
  }
  return Object.is(a, b);
}

export function formatScalarForDisplay(value, type = '') {
  if (value === undefined || value === null) return '（空）';
  if (type === 'boolean' || typeof value === 'boolean') return value ? 'true（是）' : 'false（否）';
  if (typeof value === 'string') return value === '' ? '""（空字符串）' : value;
  return String(value);
}

export function formatFieldValueForInput(field, value = field?.initial) {
  const type = field?.type || '';
  if (type === 'enum' && Array.isArray(field?.options)) {
    const idx = field.options.findIndex((opt) => sameScalarValue(opt, value));
    return idx >= 0 ? String(idx) : '';
  }
  if (type === 'boolean') {
    return value === true ? 'true' : value === false ? 'false' : '';
  }
  if (type === 'string') {
    return value === undefined || value === null ? '' : String(value);
  }
  if (type === 'integer' || type === 'number') {
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
  }
  return value === undefined || value === null ? '' : String(value);
}

export function parseFieldScalarInput(rawInput, field) {
  const type = field?.type || 'string';
  if (type === 'enum') {
    const options = Array.isArray(field?.options) ? field.options : [];
    if (options.length === 0) {
      return { ok: false, error: '当前枚举字段未声明可选值列表，无法提交。' };
    }
    const idx = Number.parseInt(String(rawInput ?? ''), 10);
    if (!Number.isInteger(idx) || idx < 0 || idx >= options.length || String(idx) !== String(rawInput ?? '').trim()) {
      const direct = options.find((opt) => sameScalarValue(opt, rawInput));
      if (direct !== undefined) return { ok: true, value: direct };
      return { ok: false, error: '请从允许的可选值列表中选择一项。' };
    }
    return { ok: true, value: options[idx] };
  }

  if (type === 'boolean') {
    if (rawInput === true || rawInput === 'true') return { ok: true, value: true };
    if (rawInput === false || rawInput === 'false') return { ok: true, value: false };
    return { ok: false, error: '布尔类型只能选择 true（是）或 false（否）。' };
  }

  if (type === 'string') {
    return { ok: true, value: rawInput === undefined || rawInput === null ? '' : String(rawInput) };
  }

  if (type === 'integer') {
    const raw = String(rawInput ?? '').trim();
    if (!raw || !/^[+-]?\d+$/.test(raw)) {
      return { ok: false, error: '请输入有效整数（允许 0 或负数，不含小数）。' };
    }
    const num = Number(raw);
    if (!Number.isSafeInteger(num)) {
      return { ok: false, error: '整数超出安全数值范围。' };
    }
    if (typeof field?.min === 'number' && Number.isFinite(field.min) && num < field.min) {
      return { ok: false, error: `数值不能小于下限 ${field.min}。` };
    }
    if (typeof field?.max === 'number' && Number.isFinite(field.max) && num > field.max) {
      return { ok: false, error: `数值不能大于上限 ${field.max}。` };
    }
    return { ok: true, value: num === 0 ? 0 : num };
  }

  if (type === 'number') {
    const raw = String(rawInput ?? '').trim();
    if (!raw) {
      return { ok: false, error: '请输入有效数字（允许 0 或小数）。' };
    }
    const num = Number(raw);
    if (!Number.isFinite(num)) {
      return { ok: false, error: '请输入有效数字（不能为 NaN 或无穷大）。' };
    }
    if (typeof field?.min === 'number' && Number.isFinite(field.min) && num < field.min) {
      return { ok: false, error: `数值不能小于下限 ${field.min}。` };
    }
    if (typeof field?.max === 'number' && Number.isFinite(field.max) && num > field.max) {
      return { ok: false, error: `数值不能大于上限 ${field.max}。` };
    }
    return { ok: true, value: num === 0 ? 0 : num };
  }

  return { ok: false, error: `暂不支持在此编辑「${type}」类型字段。` };
}

export function parseFieldLabelInput(rawInput) {
  if (typeof rawInput === 'string' && rawInput.trim().length > 0) {
    return { ok: true, value: rawInput };
  }
  return { ok: false, error: '面板显示名不能为空，请输入非空名称。' };
}

export function sanitizePassivePreviewHtml(rawHtml) {
  let clean = String(rawHtml ?? '');
  clean = clean
    .replace(/<(script|iframe|object|embed|applet|noscript)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(?:script|iframe|object|embed|applet|base|meta|link)\b[^>]*>?/gi, '')
    .replace(/(?:[\s/]+)on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ' ')
    .replace(/(?:[\s/]+)srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ' ')
    .replace(
      /((?:[\s/]+)(?:href|xlink:href|src|poster|action|formaction)\s*=\s*)(?:"\s*(?:javascript|vbscript|https?|ftp|file|ws|wss|\/\/|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|https?|ftp|file|ws|wss|\/\/|data\s*:\s*text\/html)[^']*'|(?:javascript|vbscript|https?|ftp|file|ws|wss|\/\/|data\s*:\s*text\/html)[^\s>]*)/gi,
      '$1""'
    )
    .replace(/@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')\s*;?/gi, '')
    .replace(/url\(\s*(?:"\s*(?:https?:|\/\/|javascript:)[^"]*"|'\s*(?:https?:|\/\/|javascript:)[^']*'|(?:https?:|\/\/|javascript:)[^)]*)\s*\)/gi, 'none');
  return clean;
}

export function buildPassivePreviewSrcdoc(documentHtml, { themeMode = 'light' } = {}) {
  const clean = sanitizePassivePreviewHtml(documentHtml);
  const isDark = themeMode === 'dark';
  const bg = isDark ? '#141922' : '#fbfaf7';
  const fg = isDark ? '#e6ebf3' : '#1f2937';
  const border = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.1)';
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${PASSIVE_OFFLINE_CSP}">`;
  const baseStyle = `<style>
    :root{color-scheme:${isDark ? 'dark' : 'light'};}
    html,body{margin:0;padding:10px 12px;background:${bg};color:${fg};font:13px/1.6 system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere;}
    img{max-width:100%;height:auto;}
    table{max-width:100%;border-collapse:collapse;}
    pre,code{font-family:ui-monospace,Consolas,monospace;font-size:12px;}
    hr{border:none;border-top:1px solid ${border};margin:8px 0;}
  </style>`;
  if (/<head\b[^>]*>/i.test(clean)) {
    return clean.replace(/<head\b[^>]*>/i, (match) => `${match}${cspMeta}${baseStyle}`);
  }
  if (/<html\b[^>]*>/i.test(clean)) {
    return clean.replace(/<html\b[^>]*>/i, (match) => `${match}<head><meta charset="utf-8">${cspMeta}${baseStyle}</head>`);
  }
  return `<!doctype html><html data-rph-theme-mode="${isDark ? 'dark' : 'light'}"><head><meta charset="utf-8">${cspMeta}${baseStyle}</head><body>${clean}</body></html>`;
}

export function isUnknownCardStateReceiptError(error) {
  if (!error) return false;
  const code = String(error.code || '');
  if (
    code === 'RPH_02_NO_RECEIPT'
    || code === 'WORKSHOP_RECEIPT_UNKNOWN'
    || code === 'ECONNRESET'
    || code === 'ETIMEDOUT'
    || code === 'ABORT_ERR'
  ) {
    return true;
  }
  if (error.uncertainReceipt === true || error.receiptUnknown === true) return true;
  const status = Number(error.status);
  if (status === 408 || status === 502 || status === 503 || status === 504) return true;
  if (error.name === 'AbortError' || error.name === 'TypeError') return true;
  const msg = String(error.message || '');
  if (/failed to fetch|networkerror|timeout|timed out|未收到.*回执|回执不明|结果待核实/i.test(msg)) {
    return true;
  }
  return false;
}

export function classifyCardStateError(error) {
  const code = String(error?.code || '');
  const status = Number(error?.status);
  if (CONFLICT_CODES.has(code) || status === 409) {
    return {
      kind: 'conflict',
      code: code || 'WORKSHOP_COPY_STALE',
      message: error?.message || '工作稿已被更新，请重新读取最新工作稿核对（已保留当前输入）。'
    };
  }
  if (PERMISSION_CODES.has(code) || status === 401 || status === 403) {
    return {
      kind: 'permission',
      code: code || 'WORKSHOP_CARD_READONLY',
      message: error?.message || '当前没有该作品工作稿的修改权限（只读，未修改原卡或存档）。'
    };
  }
  if (UNSUPPORTED_CODES.has(code) || status === 404) {
    return {
      kind: 'unsupported',
      code: code || 'WORKSHOP_STATE_UNSUPPORTED',
      message: error?.message || '当前作品来源暂不支持通过此入口编辑初始变量。'
    };
  }
  if (isUnknownCardStateReceiptError(error)) {
    return {
      kind: 'unknown-receipt',
      code: code || 'RPH_02_NO_RECEIPT',
      message: error?.message || '未收到保存确认回执（结果待核实），已保留当前输入且不会自动重投。'
    };
  }
  return {
    kind: 'error',
    code: code || 'WORKSHOP_STATE_ERROR',
    message: error?.message || '操作未能完成，请核对后重试。'
  };
}

function normalizeFields(rawFields) {
  if (!Array.isArray(rawFields)) return [];
  return rawFields.map((raw) => {
    const paths = Array.isArray(raw?.paths) ? raw.paths : [];
    const _pathsKey = fieldPathsKey(paths);
    const labelPaths = Array.isArray(raw?.labelPaths)
      && raw.labelPaths.length > 0
      && raw.labelPaths.every((p) => Array.isArray(p) && p.length > 0)
      ? raw.labelPaths
      : null;
    const canEditLabel = raw?.editable === true && Boolean(labelPaths);
    const _labelPathsKey = labelPaths ? fieldPathsKey(labelPaths) : '';
    const panels = Array.isArray(raw?.panels) ? raw.panels.map((p) => String(p)) : [];
    const options = Array.isArray(raw?.options) ? [...raw.options] : undefined;
    return {
      key: String(raw?.key ?? ''),
      label: String(raw?.label || raw?.key || ''),
      type: String(raw?.type || 'string'),
      initial: raw?.initial,
      paths,
      labelPaths,
      canEditLabel,
      _labelPathsKey,
      editable: raw?.editable === true,
      reason: typeof raw?.reason === 'string' ? raw.reason : '',
      updater: typeof raw?.updater === 'string' ? raw.updater : '',
      panels,
      templateId: typeof raw?.templateId === 'string' ? raw.templateId : '',
      min: typeof raw?.min === 'number' && Number.isFinite(raw.min) ? raw.min : undefined,
      max: typeof raw?.max === 'number' && Number.isFinite(raw.max) ? raw.max : undefined,
      options,
      _pathsKey,
      _group: resolveFieldGroupLabel({ templateId: raw?.templateId, panels })
    };
  });
}

function normalizeDiagnostics(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      code: String(item.code || ''),
      message: String(item.message || '')
    }))
    .filter((item) => item.code || item.message);
}

function normalizeWholeCardSyncResult(raw) {
  if (raw === undefined || raw === null) return { synced: true, reason: '' };
  if (typeof raw === 'boolean') return { synced: raw, reason: raw ? '' : '下方整稿未同步，请手动核对整稿状态。' };
  if (typeof raw === 'object') {
    const synced = raw.synced === true;
    return {
      synced,
      reason: typeof raw.reason === 'string' ? raw.reason : (synced ? '' : '下方整稿存在本地改动、忙碌或冲突，未覆盖整稿。')
    };
  }
  return { synced: true, reason: '' };
}

function createEmptyEntry(cardId, scope) {
  return {
    cardId,
    scope: scope ? { runtimeId: scope.runtimeId, workId: scope.workId } : null,
    scopeKey: workshopCardStateScopeKey(scope),
    loading: false,
    loaded: false,
    needsFreshRead: true,
    loadError: '',
    loadErrorCode: '',
    loadErrorKind: '',
    revision: null,
    cardRevision: '',
    fields: [],
    diagnostics: [],
    search: '',
    groupFilter: 'all',
    selectedPathsKey: null,
    editMode: 'initial',
    baselineInputByPathsKey: Object.create(null),
    inputByPathsKey: Object.create(null),
    inputEpochByPathsKey: Object.create(null),
    validationErrorByPathsKey: Object.create(null),
    baselineLabelByPathsKey: Object.create(null),
    labelInputByPathsKey: Object.create(null),
    labelInputEpochByPathsKey: Object.create(null),
    labelValidationErrorByPathsKey: Object.create(null),
    inputEpoch: 0,
    readSeq: 0,
    previewSeq: 0,
    saveSeq: 0,
    verifySeq: 0,
    autoReadScheduled: false,
    preview: null,
    // Card-scoped save lock and unknown-receipt record: independent of current selection/filter/view
    inFlightSave: null,
    pendingVerify: null,
    wholeCardSync: null,
    saveState: {
      status: 'idle',
      code: '',
      message: '',
      pathsKey: null,
      pendingVerify: null
    }
  };
}

export function createWorkshopCardStateStore({
  callWorkshop,
  getActiveCardId = () => '',
  hasUnsavedWholeCard = () => false,
  syncWholeCard = async () => ({ synced: true, reason: '' }),
  onChange = () => {}
} = {}) {
  const entries = new Map();

  function notify(cardId = '') {
    // Only trigger UI re-render when the notified card is active (or unspecified),
    // preventing late background responses from painting onto a different card.
    const activeId = getActiveCardId();
    if (cardId && activeId && activeId !== cardId) return;
    onChange(cardId);
  }

  function isEntryCurrent(cardId, expectedScopeKey) {
    const current = entries.get(cardId);
    if (!current) return false;
    if (expectedScopeKey && current.scopeKey !== expectedScopeKey) return false;
    return true;
  }

  function isCardActiveInView(cardId, expectedScopeKey) {
    if (!isEntryCurrent(cardId, expectedScopeKey)) return false;
    const activeId = getActiveCardId();
    return !activeId || activeId === cardId;
  }

  function ensureEntry(cardId, scope) {
    const sKey = workshopCardStateScopeKey(scope);
    const existing = entries.get(cardId);
    if (existing && existing.scopeKey === sKey) return existing;
    const next = createEmptyEntry(cardId, scope);
    entries.set(cardId, next);
    return next;
  }

  function getEntry(cardId) {
    return entries.get(cardId) || null;
  }

  function isPathDirty(entry, pk) {
    if (!entry || !pk) return false;
    if (!Object.hasOwn(entry.inputByPathsKey, pk)) return false;
    return entry.inputByPathsKey[pk] !== entry.baselineInputByPathsKey[pk];
  }

  function isLabelDirty(entry, pk) {
    if (!entry || !pk) return false;
    if (!Object.hasOwn(entry.labelInputByPathsKey, pk)) return false;
    return entry.labelInputByPathsKey[pk] !== entry.baselineLabelByPathsKey[pk];
  }

  function ensureValidEditMode(entry) {
    if (!entry) return;
    if (entry.editMode === 'label' && !getSelectedField(entry)?.canEditLabel) {
      entry.editMode = 'initial';
    }
  }

  function onLeaveView(cardId) {
    const entry = entries.get(cardId);
    if (!entry) return;
    // Discard preview cache and invalidate in-flight previews so re-entering never relies on stale preview.
    // Preserve inFlightSave, pendingVerify, and per-path dirty inputs so leaving/re-entering cannot drop receipts or unlock resend.
    entry.preview = null;
    entry.previewSeq += 1;
    entry.needsFreshRead = true;
    entry.autoReadScheduled = false;
  }

  function resetCard(cardId) {
    const existing = entries.get(cardId);
    if (existing) {
      existing.readSeq += 1;
      existing.previewSeq += 1;
      existing.saveSeq += 1;
      existing.verifySeq += 1;
      existing.inputEpoch += 1;
      entries.delete(cardId);
    }
  }

  function resetAll() {
    for (const entry of entries.values()) {
      entry.readSeq += 1;
      entry.previewSeq += 1;
      entry.saveSeq += 1;
      entry.verifySeq += 1;
      entry.inputEpoch += 1;
    }
    entries.clear();
  }

  function getSelectedField(entry) {
    if (!entry || !Array.isArray(entry.fields) || entry.fields.length === 0) return null;
    return entry.fields.find((f) => f._pathsKey === entry.selectedPathsKey) || entry.fields[0] || null;
  }

  function filterFields(entry) {
    if (!entry || !Array.isArray(entry.fields)) return [];
    const group = entry.groupFilter || 'all';
    const q = String(entry.search || '').trim().toLowerCase();
    return entry.fields.filter((f) => {
      if (group !== 'all' && f._group !== group) return false;
      if (!q) return true;
      const pathsText = f.paths.map(formatSingleCardStatePath).join(' ');
      const hay = `${f.key} ${f.label} ${f._group} ${f.templateId} ${f.updater} ${f.panels.join(' ')} ${pathsText}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function snapshotPathEpochs(entry) {
    return { ...entry.inputEpochByPathsKey };
  }

  function collectEditedPathsSince(entry, startEpochs) {
    const edited = [];
    if (!entry || !startEpochs) return edited;
    for (const pk of Object.keys(entry.inputEpochByPathsKey)) {
      if ((entry.inputEpochByPathsKey[pk] || 0) !== (startEpochs[pk] || 0)) {
        edited.push(pk);
      }
    }
    return edited;
  }

  function snapshotLabelEpochs(entry) {
    return { ...entry.labelInputEpochByPathsKey };
  }

  function collectEditedLabelPathsSince(entry, startEpochs) {
    const edited = [];
    if (!entry || !startEpochs) return edited;
    for (const pk of Object.keys(entry.labelInputEpochByPathsKey)) {
      if ((entry.labelInputEpochByPathsKey[pk] || 0) !== (startEpochs[pk] || 0)) {
        edited.push(pk);
      }
    }
    return edited;
  }

  function applyReadPayload(entry, payload, { clearPathsKeys = [], preservePathsKeys = [], clearLabelPathsKeys = [], preserveLabelPathsKeys = [], dropAllDirty = false } = {}) {
    const clearSet = new Set(Array.isArray(clearPathsKeys) ? clearPathsKeys : []);
    const preserveSet = new Set(Array.isArray(preservePathsKeys) ? preservePathsKeys : []);
    const clearLabelSet = new Set(Array.isArray(clearLabelPathsKeys) ? clearLabelPathsKeys : []);
    const preserveLabelSet = new Set(Array.isArray(preserveLabelPathsKeys) ? preserveLabelPathsKeys : []);
    const nextFields = normalizeFields(payload?.fields);
    const prevBaseline = entry.baselineInputByPathsKey;
    const prevInputs = entry.inputByPathsKey;
    const prevLabelBaseline = entry.baselineLabelByPathsKey;
    const prevLabelInputs = entry.labelInputByPathsKey;

    entry.revision = Number.isInteger(payload?.revision) ? payload.revision : null;
    entry.cardRevision = typeof payload?.cardRevision === 'string' ? payload.cardRevision : '';
    entry.fields = nextFields;
    entry.diagnostics = normalizeDiagnostics(payload?.diagnostics);
    entry.loaded = true;
    entry.loading = false;
    entry.needsFreshRead = false;
    entry.loadError = '';
    entry.loadErrorCode = '';
    entry.loadErrorKind = '';
    entry.preview = null;

    const nextBaseline = Object.create(null);
    const nextInputs = Object.create(null);
    const nextLabelBaseline = Object.create(null);
    const nextLabelInputs = Object.create(null);
    for (const field of nextFields) {
      const pk = field._pathsKey;
      const freshFormatted = formatFieldValueForInput(field, field.initial);
      nextBaseline[pk] = freshFormatted;
      const hasPrevInput = Object.hasOwn(prevInputs, pk);
      const keepPrevInput = !dropAllDirty
        && !clearSet.has(pk)
        && hasPrevInput
        && (preserveSet.has(pk) || prevInputs[pk] !== prevBaseline[pk]);
      nextInputs[pk] = keepPrevInput ? prevInputs[pk] : freshFormatted;

      const freshLabel = String(field.label ?? '');
      nextLabelBaseline[pk] = freshLabel;
      const hasPrevLabel = Object.hasOwn(prevLabelInputs, pk);
      const keepPrevLabel = !dropAllDirty
        && !clearLabelSet.has(pk)
        && hasPrevLabel
        && (preserveLabelSet.has(pk) || prevLabelInputs[pk] !== prevLabelBaseline[pk]);
      nextLabelInputs[pk] = keepPrevLabel ? prevLabelInputs[pk] : freshLabel;
    }
    entry.baselineInputByPathsKey = nextBaseline;
    entry.inputByPathsKey = nextInputs;
    entry.validationErrorByPathsKey = Object.create(null);
    entry.baselineLabelByPathsKey = nextLabelBaseline;
    entry.labelInputByPathsKey = nextLabelInputs;
    entry.labelValidationErrorByPathsKey = Object.create(null);

    if (!nextFields.some((f) => f._pathsKey === entry.selectedPathsKey)) {
      entry.selectedPathsKey = nextFields[0]?._pathsKey ?? null;
    }
    ensureValidEditMode(entry);
  }

  async function read(cardId, scope, { force = false, dropAllDirty = false } = {}) {
    if (!cardId || !scope?.runtimeId || !scope?.workId || typeof callWorkshop !== 'function') return null;
    const entry = ensureEntry(cardId, scope);
    // Never let an ordinary refresh read race or preempt an in-flight save + its authoritative post-save readback
    if (entry.inFlightSave || entry.saveState.status === 'verifying') return entry;
    if (!force && (entry.loading || (entry.loaded && !entry.needsFreshRead) || entry.loadError)) return entry;
    const reqReadSeq = (entry.readSeq += 1);
    entry.previewSeq += 1;
    entry.autoReadScheduled = true;
    const scopeKey = entry.scopeKey;
    const startEpochs = snapshotPathEpochs(entry);
    const startLabelEpochs = snapshotLabelEpochs(entry);
    entry.loading = true;
    entry.loadError = '';
    entry.loadErrorCode = '';
    entry.loadErrorKind = '';
    entry.preview = null;
    // Ordinary read ("刷新读取") NEVER clears entry.pendingVerify or entry.inFlightSave!
    if (!entry.inFlightSave && !entry.pendingVerify && entry.saveState.status !== 'verified-after-unknown') {
      entry.saveState = { status: 'idle', code: '', message: '', pathsKey: null, pendingVerify: null };
      entry.wholeCardSync = null;
    }
    notify(cardId);

    try {
      const res = await callWorkshop('workshopCardState', {
        scope: { runtimeId: scope.runtimeId, workId: scope.workId },
        action: 'read'
      });
      if (!isEntryCurrent(cardId, scopeKey) || entry.readSeq !== reqReadSeq) return null;
      const preservePathsKeys = collectEditedPathsSince(entry, startEpochs);
      const preserveLabelPathsKeys = collectEditedLabelPathsSince(entry, startLabelEpochs);
      if (entry.pendingVerify?.pathsKey) {
        if (entry.pendingVerify.mode === 'label') preserveLabelPathsKeys.push(entry.pendingVerify.pathsKey);
        else preservePathsKeys.push(entry.pendingVerify.pathsKey);
      }
      applyReadPayload(entry, res, { preservePathsKeys, preserveLabelPathsKeys, dropAllDirty });
      notify(cardId);
      return entry;
    } catch (error) {
      if (!isEntryCurrent(cardId, scopeKey) || entry.readSeq !== reqReadSeq) return null;
      const info = classifyCardStateError(error);
      entry.loading = false;
      entry.needsFreshRead = false;
      entry.loadError = info.message;
      entry.loadErrorCode = info.code;
      entry.loadErrorKind = info.kind;
      notify(cardId);
      return null;
    }
  }

  function scheduleInitialRead(cardId, scope) {
    if (!cardId || !scope?.runtimeId || !scope?.workId || typeof callWorkshop !== 'function') return null;
    const entry = ensureEntry(cardId, scope);
    if (entry.autoReadScheduled || entry.loading || (entry.loaded && !entry.needsFreshRead) || entry.loadError) return entry;
    entry.autoReadScheduled = true;
    const scheduledScopeKey = entry.scopeKey;
    queueMicrotask(() => {
      const live = entries.get(cardId);
      if (!live || live.scopeKey !== scheduledScopeKey || live.loading || (live.loaded && !live.needsFreshRead) || live.loadError) return;
      if (!isCardActiveInView(cardId, scheduledScopeKey)) return;
      void read(cardId, scope, { force: true });
    });
    return entry;
  }

  function setSearch(cardId, value) {
    const entry = entries.get(cardId);
    if (!entry) return;
    const nextSearch = String(value ?? '');
    const changed = nextSearch !== entry.search;
    entry.search = nextSearch;
    const visible = filterFields(entry);
    if (visible.length > 0 && !visible.some((f) => f._pathsKey === entry.selectedPathsKey)) {
      entry.selectedPathsKey = visible[0]._pathsKey;
      ensureValidEditMode(entry);
    }
    if (changed) {
      entry.preview = null;
      entry.previewSeq += 1;
      entry.inputEpoch += 1;
    }
    notify(cardId);
  }

  function setGroupFilter(cardId, group) {
    const entry = entries.get(cardId);
    if (!entry) return;
    const nextGroup = String(group || 'all');
    const changed = nextGroup !== entry.groupFilter;
    entry.groupFilter = nextGroup;
    const visible = filterFields(entry);
    if (visible.length > 0 && !visible.some((f) => f._pathsKey === entry.selectedPathsKey)) {
      entry.selectedPathsKey = visible[0]._pathsKey;
      ensureValidEditMode(entry);
    }
    if (changed) {
      entry.preview = null;
      entry.previewSeq += 1;
      entry.inputEpoch += 1;
    }
    notify(cardId);
  }

  function selectField(cardId, pathsKey) {
    const entry = entries.get(cardId);
    if (!entry || !pathsKey) return;
    if (!entry.fields.some((f) => f._pathsKey === pathsKey)) return;
    if (entry.selectedPathsKey === pathsKey) return;
    entry.selectedPathsKey = pathsKey;
    ensureValidEditMode(entry);
    entry.preview = null;
    entry.previewSeq += 1;
    entry.inputEpoch += 1;
    // NEVER unlock inFlightSave or clear pendingVerify when switching fields!
    if (!entry.inFlightSave && !entry.pendingVerify && entry.saveState.status !== 'verifying') {
      entry.saveState = { status: 'idle', code: '', message: '', pathsKey: null, pendingVerify: null };
      entry.wholeCardSync = null;
    }
    notify(cardId);
  }

  function setEditMode(cardId, mode) {
    const entry = entries.get(cardId);
    if (!entry) return;
    const nextMode = mode === 'label' ? 'label' : 'initial';
    if (nextMode === 'label' && !getSelectedField(entry)?.canEditLabel) return;
    if (entry.editMode === nextMode) return;
    entry.editMode = nextMode;
    entry.preview = null;
    entry.previewSeq += 1;
    entry.inputEpoch += 1;
    notify(cardId);
  }

  function setInput(cardId, pathsKey, rawValue) {
    const entry = entries.get(cardId);
    if (!entry || !pathsKey) return;
    entry.inputByPathsKey[pathsKey] = String(rawValue ?? '');
    entry.inputEpochByPathsKey[pathsKey] = (entry.inputEpochByPathsKey[pathsKey] || 0) + 1;
    delete entry.validationErrorByPathsKey[pathsKey];
    entry.inputEpoch += 1;
    // Discard preview & invalidate in-flight preview ONLY (never touch inFlightSave or pendingVerify!)
    entry.preview = null;
    entry.previewSeq += 1;
    if (
      !entry.inFlightSave
      && !entry.pendingVerify
      && ['saved', 'unchanged', 'blocked-dirty', 'error'].includes(entry.saveState.status)
    ) {
      entry.saveState = { status: 'idle', code: '', message: '', pathsKey: null, pendingVerify: null };
      entry.wholeCardSync = null;
    }
    notify(cardId);
  }

  function setLabelInput(cardId, pathsKey, rawValue) {
    const entry = entries.get(cardId);
    if (!entry || !pathsKey) return;
    entry.labelInputByPathsKey[pathsKey] = String(rawValue ?? '');
    entry.labelInputEpochByPathsKey[pathsKey] = (entry.labelInputEpochByPathsKey[pathsKey] || 0) + 1;
    delete entry.labelValidationErrorByPathsKey[pathsKey];
    entry.inputEpoch += 1;
    entry.preview = null;
    entry.previewSeq += 1;
    if (
      !entry.inFlightSave
      && !entry.pendingVerify
      && ['saved', 'unchanged', 'blocked-dirty', 'error'].includes(entry.saveState.status)
    ) {
      entry.saveState = { status: 'idle', code: '', message: '', pathsKey: null, pendingVerify: null };
      entry.wholeCardSync = null;
    }
    notify(cardId);
  }

  async function previewSelected(cardId, scope) {
    const entry = entries.get(cardId);
    if (!entry || !entry.loaded || typeof callWorkshop !== 'function') return null;
    const field = getSelectedField(entry);
    if (!field) return null;
    const activeMode = (entry.editMode === 'label' && field.canEditLabel) ? 'label' : 'initial';
    if (!field.editable) {
      const targetErrMap = activeMode === 'label' ? entry.labelValidationErrorByPathsKey : entry.validationErrorByPathsKey;
      targetErrMap[field._pathsKey] = field.reason || '当前字段为只读，无法试填。';
      notify(cardId);
      return null;
    }
    const raw = activeMode === 'label'
      ? (Object.hasOwn(entry.labelInputByPathsKey, field._pathsKey)
          ? entry.labelInputByPathsKey[field._pathsKey]
          : String(field.label ?? ''))
      : (Object.hasOwn(entry.inputByPathsKey, field._pathsKey)
          ? entry.inputByPathsKey[field._pathsKey]
          : formatFieldValueForInput(field, field.initial));
    const parsed = activeMode === 'label' ? parseFieldLabelInput(raw) : parseFieldScalarInput(raw, field);
    if (!parsed.ok) {
      const targetErrMap = activeMode === 'label' ? entry.labelValidationErrorByPathsKey : entry.validationErrorByPathsKey;
      targetErrMap[field._pathsKey] = parsed.error;
      notify(cardId);
      return null;
    }
    if (activeMode === 'label') delete entry.labelValidationErrorByPathsKey[field._pathsKey];
    else delete entry.validationErrorByPathsKey[field._pathsKey];

    const targetScope = scope || entry.scope;
    const scopeKey = workshopCardStateScopeKey(targetScope);
    const pSeq = (entry.previewSeq += 1);
    const epoch = entry.inputEpoch;
    const targetPathsKey = field._pathsKey;
    const targetChangePaths = activeMode === 'label' ? field.labelPaths : field.paths;

    entry.preview = {
      loading: true,
      panels: [],
      diagnostics: [],
      forMode: activeMode,
      forPathsKey: targetPathsKey,
      forValue: parsed.value,
      forInputEpoch: epoch,
      error: '',
      errorCode: ''
    };
    notify(cardId);

    try {
      const res = await callWorkshop('workshopCardState', {
        scope: { runtimeId: targetScope.runtimeId, workId: targetScope.workId },
        action: 'preview',
        expectedRevision: entry.revision,
        cardRevision: entry.cardRevision,
        change: {
          paths: targetChangePaths,
          value: parsed.value
        }
      });
      if (
        !isCardActiveInView(cardId, scopeKey)
        || entry.previewSeq !== pSeq
        || entry.inputEpoch !== epoch
        || entry.selectedPathsKey !== targetPathsKey
        || entry.editMode !== activeMode
      ) {
        return null;
      }
      const panels = Array.isArray(res?.preview?.panels)
        ? res.preview.panels.map((p, idx) => ({
            id: String(p?.id || `panel-${idx + 1}`),
            title: String(p?.title || p?.id || `面板 ${idx + 1}`),
            documentHtml: typeof p?.documentHtml === 'string' ? p.documentHtml : ''
          }))
        : [];
      const diags = [
        ...normalizeDiagnostics(res?.diagnostics),
        ...normalizeDiagnostics(res?.preview?.diagnostics)
      ];
      entry.preview = {
        loading: false,
        panels,
        diagnostics: diags,
        forMode: activeMode,
        forPathsKey: targetPathsKey,
        forValue: parsed.value,
        forInputEpoch: epoch,
        error: '',
        errorCode: ''
      };
      notify(cardId);
      return entry.preview;
    } catch (error) {
      if (
        !isCardActiveInView(cardId, scopeKey)
        || entry.previewSeq !== pSeq
        || entry.inputEpoch !== epoch
        || entry.selectedPathsKey !== targetPathsKey
        || entry.editMode !== activeMode
      ) {
        return null;
      }
      const info = classifyCardStateError(error);
      entry.preview = {
        loading: false,
        panels: [],
        diagnostics: [],
        forMode: activeMode,
        forPathsKey: targetPathsKey,
        forValue: parsed.value,
        forInputEpoch: epoch,
        error: info.message,
        errorCode: info.code
      };
      if (info.kind === 'conflict' && !entry.inFlightSave && !entry.pendingVerify) {
        entry.saveState = {
          status: 'conflict',
          code: info.code,
          message: '工作稿版本已过期（WORKSHOP_COPY_STALE），已保留你的输入；请重新读取最新工作稿后再试填或保存。',
          pathsKey: targetPathsKey,
          pendingVerify: null
        };
      }
      notify(cardId);
      return null;
    }
  }

  async function saveSelected(cardId, scope) {
    const entry = entries.get(cardId);
    if (!entry || !entry.loaded || typeof callWorkshop !== 'function') return null;

    // Card-scoped save lock: NEVER allow a second concurrent save on the same card
    // (even if user switched fields, filtered, previewed, refreshed, or left and returned)
    if (entry.inFlightSave || entry.saveState.status === 'verifying') {
      return null;
    }
    if (entry.pendingVerify) {
      entry.saveState = {
        status: 'unknown-receipt',
        code: entry.saveState.code || 'RPH_02_NO_RECEIPT',
        message: `原组「${entry.pendingVerify.submittedLabel}」上次保存结果待核实，请先点击「只读核对原组当前值」，核实前禁止再次提交保存。`,
        pathsKey: entry.pendingVerify.pathsKey,
        pendingVerify: entry.pendingVerify
      };
      notify(cardId);
      return null;
    }

    const field = getSelectedField(entry);
    if (!field) return null;
    const activeMode = (entry.editMode === 'label' && field.canEditLabel) ? 'label' : 'initial';
    if (!field.editable) {
      const targetErrMap = activeMode === 'label' ? entry.labelValidationErrorByPathsKey : entry.validationErrorByPathsKey;
      targetErrMap[field._pathsKey] = field.reason || '当前字段为只读，无法保存。';
      notify(cardId);
      return null;
    }
    if (hasUnsavedWholeCard(cardId)) {
      entry.saveState = {
        status: 'blocked-dirty',
        code: 'WORKSHOP_UNSAVED_WHOLE_CARD',
        message: activeMode === 'label'
          ? '当前工作稿有尚未保存的整稿改动，请先保存或放弃整稿改动，再保存面板显示名，避免旧整稿覆盖。'
          : '当前工作稿有尚未保存的整稿改动，请先保存或放弃整稿改动，再保存变量初值，避免旧整稿覆盖。',
        pathsKey: field._pathsKey,
        pendingVerify: null
      };
      notify(cardId);
      return null;
    }

    const targetPathsKey = field._pathsKey;
    const targetPaths = activeMode === 'label' ? field.labelPaths : field.paths;
    const raw = activeMode === 'label'
      ? (Object.hasOwn(entry.labelInputByPathsKey, targetPathsKey)
          ? entry.labelInputByPathsKey[targetPathsKey]
          : String(field.label ?? ''))
      : (Object.hasOwn(entry.inputByPathsKey, targetPathsKey)
          ? entry.inputByPathsKey[targetPathsKey]
          : formatFieldValueForInput(field, field.initial));
    const parsed = activeMode === 'label' ? parseFieldLabelInput(raw) : parseFieldScalarInput(raw, field);
    if (!parsed.ok) {
      const targetErrMap = activeMode === 'label' ? entry.labelValidationErrorByPathsKey : entry.validationErrorByPathsKey;
      targetErrMap[targetPathsKey] = parsed.error;
      notify(cardId);
      return null;
    }
    if (activeMode === 'label') delete entry.labelValidationErrorByPathsKey[targetPathsKey];
    else delete entry.validationErrorByPathsKey[targetPathsKey];

    const targetScope = scope || entry.scope;
    const scopeKey = workshopCardStateScopeKey(targetScope);
    const mySaveSeq = (entry.saveSeq += 1);
    entry.previewSeq += 1;
    const prevRevision = entry.revision;
    const startEpochs = snapshotPathEpochs(entry);
    const startLabelEpochs = snapshotLabelEpochs(entry);
    const startedPathEpoch = activeMode === 'label'
      ? (entry.labelInputEpochByPathsKey[targetPathsKey] || 0)
      : (entry.inputEpochByPathsKey[targetPathsKey] || 0);
    const saveRecord = {
      saveSeq: mySaveSeq,
      mode: activeMode,
      pathsKey: targetPathsKey,
      labelPathsKey: activeMode === 'label' ? field._labelPathsKey : '',
      fieldKey: field.key,
      paths: targetPaths,
      submittedValue: parsed.value,
      submittedType: activeMode === 'label' ? 'string' : field.type,
      submittedLabel: field.label || field.key,
      previousRevision: prevRevision,
      startEpochs,
      startLabelEpochs,
      startedPathEpoch
    };

    entry.inFlightSave = saveRecord;
    entry.wholeCardSync = null;
    entry.saveState = {
      status: 'saving',
      code: '',
      message: activeMode === 'label'
        ? `正在保存「${saveRecord.submittedLabel}」面板显示名到作品工作稿…`
        : `正在保存「${saveRecord.submittedLabel}」到作品工作稿…`,
      pathsKey: targetPathsKey,
      pendingVerify: null
    };
    notify(cardId);

    let receipt;
    try {
      receipt = await callWorkshop('workshopCardState', {
        scope: { runtimeId: targetScope.runtimeId, workId: targetScope.workId },
        action: 'save',
        expectedRevision: entry.revision,
        cardRevision: entry.cardRevision,
        change: {
          paths: targetPaths,
          value: parsed.value
        }
      });
    } catch (error) {
      if (!isEntryCurrent(cardId, scopeKey) || entry.saveSeq !== mySaveSeq) return null;
      entry.inFlightSave = null;
      const info = classifyCardStateError(error);
      if (info.kind === 'conflict') {
        entry.preview = null;
        entry.saveState = {
          status: 'conflict',
          code: info.code,
          message: `保存「${saveRecord.submittedLabel}」时工作稿版本已过期（WORKSHOP_COPY_STALE），已保留你的输入。请点击「重新读取最新工作稿」核对后再决定是否保存。`,
          pathsKey: targetPathsKey,
          pendingVerify: null
        };
      } else if (info.kind === 'unknown-receipt') {
        entry.preview = null;
        const pending = {
          mode: saveRecord.mode,
          pathsKey: targetPathsKey,
          labelPathsKey: saveRecord.labelPathsKey,
          fieldKey: saveRecord.fieldKey,
          paths: saveRecord.paths,
          submittedValue: saveRecord.submittedValue,
          submittedType: saveRecord.submittedType,
          previousRevision: prevRevision,
          submittedLabel: saveRecord.submittedLabel
        };
        entry.pendingVerify = pending;
        entry.saveState = {
          status: 'unknown-receipt',
          code: info.code,
          message: `保存「${saveRecord.submittedLabel}」未收到确认回执（结果待核实），已保留当前输入且不会自动重投。请先点击「只读核对原组当前值」查看最新修订与该组当前值。`,
          pathsKey: targetPathsKey,
          pendingVerify: pending
        };
      } else {
        entry.saveState = {
          status: 'error',
          code: info.code,
          message: info.message,
          pathsKey: targetPathsKey,
          pendingVerify: null
        };
      }
      notify(cardId);
      return null;
    }

    if (!isEntryCurrent(cardId, scopeKey) || entry.saveSeq !== mySaveSeq) return null;
    if (!receipt || typeof receipt.saved !== 'boolean') {
      entry.inFlightSave = null;
      entry.preview = null;
      const pending = {
        mode: saveRecord.mode,
        pathsKey: targetPathsKey,
        labelPathsKey: saveRecord.labelPathsKey,
        fieldKey: saveRecord.fieldKey,
        paths: saveRecord.paths,
        submittedValue: saveRecord.submittedValue,
        submittedType: saveRecord.submittedType,
        previousRevision: prevRevision,
        submittedLabel: saveRecord.submittedLabel
      };
      entry.pendingVerify = pending;
      entry.saveState = {
        status: 'unknown-receipt',
        code: 'RPH_02_NO_RECEIPT',
        message: `保存「${saveRecord.submittedLabel}」返回回执缺少明确的保存确认标记（结果待核实），已保留输入且不会自动重投，请先只读核对原组当前值。`,
        pathsKey: targetPathsKey,
        pendingVerify: pending
      };
      notify(cardId);
      return null;
    }

    const savedFlag = receipt.saved === true;
    const savedRevision = Number.isInteger(receipt.revision) ? receipt.revision : prevRevision;
    entry.preview = null;
    entry.previewSeq += 1;

    // Re-read authoritative state (preserving all OTHER dirty paths, the OTHER mode's draft, AND mid-save edits!)
    let rereadOk = false;
    let rereadErrorMsg = '';
    try {
      const myReadSeq = (entry.readSeq += 1);
      const fresh = await callWorkshop('workshopCardState', {
        scope: { runtimeId: targetScope.runtimeId, workId: targetScope.workId },
        action: 'read'
      });
      if (!isEntryCurrent(cardId, scopeKey) || entry.saveSeq !== mySaveSeq) return null;
      if (entry.readSeq === myReadSeq) {
        const preservePathsKeys = collectEditedPathsSince(entry, startEpochs);
        const preserveLabelPathsKeys = collectEditedLabelPathsSince(entry, startLabelEpochs);
        if (saveRecord.mode === 'label') {
          const editedSameLabelDuringSave = (entry.labelInputEpochByPathsKey[targetPathsKey] || 0) !== startedPathEpoch;
          applyReadPayload(entry, fresh, {
            clearLabelPathsKeys: editedSameLabelDuringSave ? [] : [targetPathsKey],
            preservePathsKeys,
            preserveLabelPathsKeys
          });
        } else {
          const editedSamePathDuringSave = (entry.inputEpochByPathsKey[targetPathsKey] || 0) !== startedPathEpoch;
          applyReadPayload(entry, fresh, {
            clearPathsKeys: editedSamePathDuringSave ? [] : [targetPathsKey],
            preservePathsKeys,
            preserveLabelPathsKeys
          });
        }
      }
      rereadOk = true;
    } catch (rereadErr) {
      if (!isEntryCurrent(cardId, scopeKey) || entry.saveSeq !== mySaveSeq) return null;
      rereadErrorMsg = rereadErr?.message || '请手动刷新';
    }

    // Safely sync whole-card copy WITHOUT force-overwriting dirty/busy/conflict whole-card edits
    let syncRes = { synced: true, reason: '' };
    if (savedFlag) {
      try {
        syncRes = normalizeWholeCardSyncResult(await syncWholeCard(cardId, { revision: entry.revision ?? savedRevision }));
      } catch (syncErr) {
        syncRes = { synced: false, reason: syncErr?.message || '整稿同步未能完成，已保留本地整稿' };
      }
      if (!isEntryCurrent(cardId, scopeKey) || entry.saveSeq !== mySaveSeq) return null;
    }

    entry.inFlightSave = null;
    const finalRev = entry.revision ?? savedRevision;

    if (!savedFlag) {
      entry.wholeCardSync = null;
      entry.saveState = {
        status: 'unchanged',
        code: '',
        message: rereadOk
          ? `「${saveRecord.submittedLabel}」初值与当前工作稿一致，未改动且未新增版本（仍为第 ${finalRev} 版）。`
          : `「${saveRecord.submittedLabel}」初值未变化（第 ${finalRev} 版），重读凭据失败（${rereadErrorMsg}），请点击「刷新读取」。`,
        pathsKey: targetPathsKey,
        pendingVerify: null
      };
      notify(cardId);
      return { saved: false, revision: finalRev, wholeCardSynced: true };
    }

    entry.wholeCardSync = syncRes.synced
      ? { status: 'synced', message: '下方整稿与修订号已同步至最新工作稿。' }
      : { status: 'skipped', message: `下方整稿未自动覆盖同步：${syncRes.reason}。请先处理整稿改动，避免拿旧整稿覆盖刚保存的初值。` };

    entry.saveState = {
      status: 'saved',
      code: '',
      message: rereadOk
        ? `「${saveRecord.submittedLabel}」初值已保存到作品工作稿（第 ${finalRev} 版，仅改作品初值，既有存档现值不动）。`
        : `「${saveRecord.submittedLabel}」初值已保存到作品工作稿（第 ${finalRev} 版），但重读最新初值列表失败（${rereadErrorMsg}），请先点击「刷新读取」。`,
      pathsKey: targetPathsKey,
      pendingVerify: null
    };
    notify(cardId);
    return { saved: true, revision: finalRev, wholeCardSynced: syncRes.synced };
  }

  async function verifyUnknownReceipt(cardId, scope) {
    const entry = entries.get(cardId);
    const pending = entry?.pendingVerify;
    if (!entry || !pending || entry.inFlightSave || entry.saveState.status === 'verifying' || typeof callWorkshop !== 'function') {
      return null;
    }

    const targetScope = scope || entry.scope;
    const scopeKey = workshopCardStateScopeKey(targetScope);
    const myVerifySeq = (entry.verifySeq += 1);
    const myReadSeq = (entry.readSeq += 1);
    const startEpochs = snapshotPathEpochs(entry);
    const startLabelEpochs = snapshotLabelEpochs(entry);
    const isLabelVerify = pending.mode === 'label';
    entry.previewSeq += 1;

    entry.saveState = {
      status: 'verifying',
      code: entry.saveState.code || 'RPH_02_NO_RECEIPT',
      message: `正在只读核对原组「${pending.submittedLabel}」的最新修订与当前值（不会重投保存）…`,
      pathsKey: pending.pathsKey,
      pendingVerify: pending
    };
    notify(cardId);

    try {
      const fresh = await callWorkshop('workshopCardState', {
        scope: { runtimeId: targetScope.runtimeId, workId: targetScope.workId },
        action: 'read'
      });
      if (!isEntryCurrent(cardId, scopeKey) || entry.verifySeq !== myVerifySeq) return null;
      const freshFields = normalizeFields(fresh?.fields);
      const matched = freshFields.find((f) => f._pathsKey === pending.pathsKey) || null;
      const freshRev = Number.isInteger(fresh?.revision) ? fresh.revision : null;
      const prevRev = pending.previousRevision;
      const sameValue = matched
        ? (isLabelVerify
            ? matched.label === pending.submittedValue
            : sameScalarValue(matched.initial, pending.submittedValue))
        : false;

      // Preserve ALL dirty/uncommitted inputs AND any path edited back to old baseline (including pending.pathsKey)
      if (entry.readSeq === myReadSeq) {
        const preservePathsKeys = collectEditedPathsSince(entry, startEpochs);
        const preserveLabelPathsKeys = collectEditedLabelPathsSince(entry, startLabelEpochs);
        if (isLabelVerify) preserveLabelPathsKeys.push(pending.pathsKey);
        else preservePathsKeys.push(pending.pathsKey);
        applyReadPayload(entry, fresh, { clearPathsKeys: [], preservePathsKeys, preserveLabelPathsKeys });
      }

      // Safe whole-card sync (never force-overwrites dirty/conflict whole-card draft!)
      let syncNotice = null;
      if (freshRev !== null && prevRev !== null && freshRev !== prevRev) {
        let syncRes;
        try {
          syncRes = normalizeWholeCardSyncResult(await syncWholeCard(cardId, { revision: freshRev }));
        } catch (syncErr) {
          syncRes = { synced: false, reason: syncErr?.message || '整稿同步未能完成，已保留本地整稿' };
        }
        if (!isEntryCurrent(cardId, scopeKey) || entry.verifySeq !== myVerifySeq) return null;
        syncNotice = syncRes.synced
          ? { status: 'synced', message: '下方整稿与修订号已同步。' }
          : { status: 'skipped', message: `下方整稿未自动覆盖同步：${syncRes.reason}。` };
      }

      const revText = freshRev !== null
        ? `当前工作稿第 ${freshRev} 版${prevRev !== null ? `（提交前为第 ${prevRev} 版）` : ''}`
        : '最新工作稿';

      if (isLabelVerify) {
        const labelPathVerifiable = Boolean(
          matched
          && pending.labelPathsKey
          && matched._labelPathsKey
          && matched._labelPathsKey === pending.labelPathsKey
          && matched.editable
        );
        if (!labelPathVerifiable) {
          entry.wholeCardSync = syncNotice;
          entry.saveState = {
            status: 'unknown-receipt',
            code: 'WORKSHOP_LABEL_UNVERIFIABLE',
            message: `已读取${revText}，但原组「${pending.submittedLabel}」的面板显示名路径已消失、变更或不可编辑核对，无法确认当前显示名；已保留你的未决输入与防重锁定，请先核对原稿后再决定。`,
            pathsKey: pending.pathsKey,
            pendingVerify: pending
          };
          notify(cardId);
          return {
            verified: false,
            unverifiable: true,
            revision: freshRev,
            sameValue: null,
            wholeCardSynced: syncNotice ? syncNotice.status === 'synced' : true
          };
        }
      }

      const valKindText = isLabelVerify ? '面板显示名' : '初值';
      const currentValText = matched
        ? formatScalarForDisplay(isLabelVerify ? matched.label : matched.initial, isLabelVerify ? 'string' : matched.type)
        : '（未在最新工作稿中找到该组路径）';
      const submittedValText = formatScalarForDisplay(pending.submittedValue, pending.submittedType);

      // CRITICAL: Even when readback equals submitted value, NEVER claim the unknown save succeeded!
      const msg = matched && sameValue
        ? `已只读核对${revText}：原组「${pending.submittedLabel}」当前读回${valKindText}为 ${currentValText}（与你刚才输入的值一致）。由于此前未收到保存回执，这仅说明当前工作稿中的值，不能据此判定上次未知提交已成功，请核对版本与面板后再决定是否继续。`
        : `已只读核对${revText}：原组「${pending.submittedLabel}」当前读回${valKindText}为 ${currentValText}，与你输入的值（${submittedValText}）不一致；已保留你的输入，确认无误后可重新保存。`;

      entry.pendingVerify = null;
      entry.wholeCardSync = syncNotice;
      entry.saveState = {
        status: 'verified-after-unknown',
        code: '',
        message: msg,
        pathsKey: pending.pathsKey,
        pendingVerify: null
      };
      notify(cardId);
      return { verified: true, revision: freshRev, sameValue, wholeCardSynced: syncNotice ? syncNotice.status === 'synced' : true };
    } catch (error) {
      if (!isEntryCurrent(cardId, scopeKey) || entry.verifySeq !== myVerifySeq) return null;
      entry.saveState = {
        status: 'unknown-receipt',
        code: String(error?.code || 'RPH_02_NO_RECEIPT'),
        message: `只读核对原组「${pending.submittedLabel}」暂未完成（${error?.message || '请稍后再试'}），结果仍待核实，不会自动重投保存。`,
        pathsKey: pending.pathsKey,
        pendingVerify: pending
      };
      notify(cardId);
      return null;
    }
  }

  return {
    ensureEntry,
    getEntry,
    isPathDirty,
    isLabelDirty,
    onLeaveView,
    resetCard,
    resetAll,
    getSelectedField,
    filterFields,
    read,
    scheduleInitialRead,
    setSearch,
    setGroupFilter,
    selectField,
    setEditMode,
    setInput,
    setLabelInput,
    previewSelected,
    saveSelected,
    verifyUnknownReceipt
  };
}

function renderInputControlHtml(field, currentRaw, { esc, mobile }) {
  const pk = esc(field._pathsKey);
  const disabledAttr = field.editable ? '' : 'disabled';
  const baseClass = mobile ? 'm-text-input' : 'form-input';
  const selectClass = mobile ? 'm-text-input' : 'form-select';

  if (field.type === 'boolean') {
    return `
      <select class="${selectClass}" data-ws-card-state-input="${pk}" aria-label="${esc(field.label)} 初始值" ${disabledAttr}>
        <option value="true" ${currentRaw === 'true' ? 'selected' : ''}>true（是）</option>
        <option value="false" ${currentRaw === 'false' ? 'selected' : ''}>false（否）</option>
      </select>
    `;
  }

  if (field.type === 'enum' && Array.isArray(field.options)) {
    return `
      <select class="${selectClass}" data-ws-card-state-input="${pk}" aria-label="${esc(field.label)} 初始值" ${disabledAttr}>
        ${field.options.map((opt, idx) => `
          <option value="${idx}" ${currentRaw === String(idx) ? 'selected' : ''}>${esc(formatScalarForDisplay(opt, typeof opt))}</option>
        `).join('')}
      </select>
    `;
  }

  if (field.type === 'integer' || field.type === 'number') {
    const step = field.type === 'integer' ? '1' : 'any';
    const minAttr = field.min !== undefined ? `min="${esc(field.min)}"` : '';
    const maxAttr = field.max !== undefined ? `max="${esc(field.max)}"` : '';
    return `
      <input class="${baseClass}" type="number" step="${step}" ${minAttr} ${maxAttr} data-ws-card-state-input="${pk}" value="${esc(currentRaw)}" placeholder="输入${field.type === 'integer' ? '整数' : '数字'}（允许 0）" aria-label="${esc(field.label)} 初始值" ${disabledAttr}>
    `;
  }

  return `
    <input class="${baseClass}" type="text" data-ws-card-state-input="${pk}" value="${esc(currentRaw)}" placeholder="输入文本初值（可留空字符串）" aria-label="${esc(field.label)} 初始值" ${disabledAttr}>
  `;
}

function renderPreviewSectionHtml(entry, selectedField, { esc, mobile, themeMode }) {
  const preview = entry.preview;
  const effectiveMode = (entry.editMode === 'label' && selectedField?.canEditLabel) ? 'label' : 'initial';
  if (!preview || preview.forPathsKey !== selectedField?._pathsKey || (preview.forMode || 'initial') !== effectiveMode) return '';

  const boxStyle = mobile
    ? 'margin-top:10px;padding:10px;border-radius:10px;border:1px solid var(--hairline);background:var(--bg-subtle, rgba(0,0,0,0.03));display:flex;flex-direction:column;gap:8px;'
    : 'margin-top:12px;padding:12px;border-radius:10px;border:1px solid var(--border-subtle);background:var(--bg-surface);display:flex;flex-direction:column;gap:10px;';

  if (preview.loading) {
    return `<div data-ws-card-state-preview="loading" style="${boxStyle}"><span style="font-size:12px;color:var(--text-muted);">正在按试填值生成静态面板预览（不写入工作稿）…</span></div>`;
  }

  if (preview.error) {
    return `
      <div data-ws-card-state-preview="error" data-ws-card-state-preview-code="${esc(preview.errorCode)}" style="${boxStyle}">
        <strong style="font-size:12.5px;color:var(--danger);">静态试填预览未能生成</strong>
        <div style="font-size:12px;color:var(--text-secondary);line-height:1.5;">${esc(preview.error)}</div>
      </div>
    `;
  }

  const formatDiagText = (d) => {
    const code = String(d?.code || '').trim();
    const msg = String(d?.message || '').trim();
    if (msg) {
      return msg.replace(/\[?WORKSHOP_STATE_FIELD\]?:?\s*/g, '').trim() || '当前作品暂无可在此试填的初始状态字段。';
    }
    if (code === 'WORKSHOP_STATE_FIELD') return '当前作品暂无可在此试填的初始状态字段。';
    return code ? '状态说明暂不可用。' : '';
  };

  const diagsHtml = preview.diagnostics.length
    ? `<div data-ws-card-state-preview-diagnostics style="display:flex;flex-direction:column;gap:4px;">
        ${preview.diagnostics.map((d) => `<div style="font-size:12px;color:var(--text-secondary);">${esc(formatDiagText(d))}</div>`).join('')}
      </div>`
    : '';

  const panelsHtml = preview.panels.length
    ? preview.panels.map((panel) => {
        const srcdoc = buildPassivePreviewSrcdoc(panel.documentHtml, { themeMode });
        return `
          <div data-ws-card-state-preview-panel="${esc(panel.id)}" style="display:flex;flex-direction:column;gap:6px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:12.5px;">${esc(panel.title)}</strong>
              <code style="font-size:11px;color:var(--text-muted);">${esc(panel.id)}</code>
            </div>
            <iframe
              class="ws-card-state-preview-frame"
              data-ws-card-state-preview-iframe="${esc(panel.id)}"
              title="${esc(`候选初值静态预览：${panel.title}`)}"
              sandbox=""
              referrerpolicy="no-referrer"
              srcdoc="${esc(srcdoc)}"
              style="width:100%;min-height:${mobile ? '150px' : '180px'};border:1px solid var(--border-subtle, var(--hairline));border-radius:8px;background:transparent;"
            ></iframe>
          </div>
        `;
      }).join('')
    : `<div data-ws-card-state-preview-empty style="font-size:12px;color:var(--text-muted);line-height:1.5;">当前作品未返回可静态展示的面板（不代表脚本或结算已运行；如有诊断请看上方说明）。</div>`;

  return `
    <div data-ws-card-state-preview="ready" style="${boxStyle}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:12.5px;">${effectiveMode === 'label' ? '候选面板显示名静态预览（仅试填，尚未保存）' : '候选初值静态面板预览（仅试填，尚未保存）'}</strong>
        <span style="font-size:11.5px;color:var(--text-muted);">试填值：${esc(formatScalarForDisplay(preview.forValue, effectiveMode === 'label' ? 'string' : selectedField?.type))} · 空权限离线预览，不运行脚本</span>
      </div>
      ${diagsHtml}
      ${panelsHtml}
    </div>
  `;
}

function renderSaveStatusHtml(entry, { esc, mobile }) {
  const st = entry.saveState;
  const sync = entry.wholeCardSync;
  const hasPendingVerify = Boolean(entry.pendingVerify);
  const hasStatus = Boolean(st && st.status !== 'idle' && st.message);
  if (!hasStatus && !hasPendingVerify && !sync) return '';

  const effectiveStatus = hasPendingVerify && st?.status !== 'verifying' ? 'unknown-receipt' : (st?.status || 'idle');
  const isWarn = ['conflict', 'unknown-receipt', 'blocked-dirty', 'error'].includes(effectiveStatus);
  const color = isWarn ? 'var(--danger)' : 'var(--text-secondary)';
  const btnClass = mobile ? 'm-btn-secondary' : 'btn-secondary';

  return `
    <div data-ws-card-state-status="${esc(effectiveStatus)}" data-ws-card-state-status-code="${esc(st?.code || '')}" role="status" style="margin-top:8px;padding:9px 11px;border-radius:8px;border:1px solid ${isWarn ? 'var(--danger)' : 'var(--border-subtle, var(--hairline))'};font-size:12px;line-height:1.5;display:flex;flex-direction:column;gap:6px;">
      ${hasStatus ? `<div style="color:${color};">${esc(st.message)}</div>` : ''}
      ${sync ? `<div data-ws-card-state-whole-sync="${esc(sync.status)}" style="color:${sync.status === 'skipped' ? 'var(--danger)' : 'var(--text-muted)'};">${esc(sync.message)}</div>` : ''}
      ${effectiveStatus === 'conflict' && !hasPendingVerify ? `
        <div><button type="button" class="${btnClass}" data-action="ws-card-state-reload" style="min-height:28px;padding:0 10px;font-size:12px;">重新读取最新工作稿</button></div>
      ` : ''}
      ${hasPendingVerify && st?.status !== 'verifying' ? `
        <div><button type="button" class="${btnClass}" data-action="ws-card-state-verify" style="min-height:28px;padding:0 10px;font-size:12px;">只读核对原组当前值（${esc(entry.pendingVerify.submittedLabel)}）</button></div>
      ` : ''}
    </div>
  `;
}

export function renderWorkshopCardStatePanelHtml({
  variant = 'desktop',
  entry = null,
  scope = null,
  hasUnsavedWholeCard = false,
  themeMode = 'light',
  esc = defaultEsc
} = {}) {
  const mobile = variant === 'mobile';
  if (!scope) return '';

  const wrapClass = mobile ? 'm-card-group' : 'ws-detail-col';
  const wrapStyle = mobile
    ? 'padding:12px;display:flex;flex-direction:column;gap:10px;margin-bottom:12px;'
    : 'display:flex;flex-direction:column;gap:12px;';
  const btnSec = mobile ? 'm-btn-secondary' : 'btn-secondary';
  const btnPri = mobile ? 'm-btn-primary' : 'btn-primary';
  const inputCls = mobile ? 'm-text-input' : 'form-input';

  if (!entry || (entry.loading && !entry.loaded)) {
    return `
      <div class="${wrapClass}" data-ws-card-state-editor="loading" style="${wrapStyle}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:${mobile ? '13.5px' : '14px'};">作品初值编辑与面板预览</strong>
          <span style="font-size:12px;color:var(--text-muted);">正在读取当前工作稿初值声明…</span>
        </div>
      </div>
    `;
  }

  if (entry.loadError && !entry.loaded) {
    const kindLabel = entry.loadErrorKind === 'permission'
      ? '无修改权限'
      : entry.loadErrorKind === 'unsupported'
        ? '来源不支持'
        : '读取未完成';
    return `
      <div class="${wrapClass}" data-ws-card-state-editor="error" data-ws-card-state-error-kind="${esc(entry.loadErrorKind)}" data-ws-card-state-error-code="${esc(entry.loadErrorCode)}" style="${wrapStyle}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:${mobile ? '13.5px' : '14px'};">作品初值编辑与面板预览 · ${esc(kindLabel)}</strong>
          <button type="button" class="${btnSec}" data-action="ws-card-state-reload" style="min-height:28px;padding:0 10px;font-size:12px;">重新读取</button>
        </div>
        <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;">${esc(entry.loadError)}</div>
      </div>
    `;
  }

  const groups = [...new Set(entry.fields.map((f) => f._group))];
  const visibleFields = entry.fields.filter((f) => {
    if (entry.groupFilter && entry.groupFilter !== 'all' && f._group !== entry.groupFilter) return false;
    const q = String(entry.search || '').trim().toLowerCase();
    if (!q) return true;
    const pathsText = f.paths.map(formatSingleCardStatePath).join(' ');
    const hay = `${f.key} ${f.label} ${f._group} ${f.templateId} ${f.updater} ${f.panels.join(' ')} ${pathsText}`.toLowerCase();
    return hay.includes(q);
  });
  const selectedField = visibleFields.find((f) => f._pathsKey === entry.selectedPathsKey)
    || entry.fields.find((f) => f._pathsKey === entry.selectedPathsKey)
    || visibleFields[0]
    || null;

  const effectiveMode = (entry.editMode === 'label' && selectedField?.canEditLabel) ? 'label' : 'initial';
  const selectedRaw = selectedField
    ? (Object.hasOwn(entry.inputByPathsKey, selectedField._pathsKey)
        ? entry.inputByPathsKey[selectedField._pathsKey]
        : formatFieldValueForInput(selectedField, selectedField.initial))
    : '';
  const selectedLabelRaw = selectedField
    ? (Object.hasOwn(entry.labelInputByPathsKey, selectedField._pathsKey)
        ? entry.labelInputByPathsKey[selectedField._pathsKey]
        : String(selectedField.label ?? ''))
    : '';
  const validationError = selectedField
    ? (effectiveMode === 'label'
        ? (entry.labelValidationErrorByPathsKey[selectedField._pathsKey] || '')
        : (entry.validationErrorByPathsKey[selectedField._pathsKey] || ''))
    : '';
  const isSaveLocked = Boolean(entry.inFlightSave) || entry.saveState.status === 'verifying';
  const isPreviewBusy = entry.preview?.loading === true;
  const saveBlockedByUnknown = Boolean(entry.pendingVerify);

  const editableCount = entry.fields.filter((f) => f && f.editable === true).length;
  const readonlyCount = entry.fields.length - editableCount;
  const fieldCountSummary = entry.fields.length === 0
    ? '暂无可试填项'
    : (readonlyCount > 0 ? `可改 ${editableCount} / 只读 ${readonlyCount}` : `可改 ${editableCount} 项`);
  const formatHeaderDiag = (d) => {
    const code = String(d?.code || '').trim();
    const msg = String(d?.message || '').trim();
    if (msg) {
      return msg.replace(/\[?WORKSHOP_STATE_FIELD\]?:?\s*/g, '').trim() || '当前作品暂无可在此试填的初始状态字段。';
    }
    if (code === 'WORKSHOP_STATE_FIELD') return '当前作品暂无可在此试填的初始状态字段。';
    return code ? '状态说明暂不可用。' : '';
  };

  const headerHtml = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
      <div style="display:flex;flex-direction:column;gap:2px;">
        <strong style="font-size:${mobile ? '13.5px' : '14.5px'};">作品工作稿初值编辑与静态预览（${esc(fieldCountSummary)}）</strong>
        <span style="font-size:12px;color:var(--text-muted);" data-ws-card-state-scope-note>仅修改当前作品工作稿的新开局初值，既有存档的当前现值与原卡不随改。</span>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <span class="${mobile ? 'm-tag' : 'pill-badge'}" data-ws-card-state-revision="${esc(entry.revision ?? '')}" style="font-size:11px;">工作稿 r${esc(entry.revision ?? 0)}</span>
        <button type="button" class="${btnSec}" data-action="ws-card-state-reload" ${isSaveLocked ? 'disabled' : ''} style="min-height:28px;padding:0 10px;font-size:12px;">刷新读取</button>
      </div>
    </div>
    ${hasUnsavedWholeCard ? `
      <div data-ws-card-state-dirty-banner role="status" style="padding:8px 10px;border-radius:8px;border:1px solid var(--danger);font-size:12px;color:var(--danger);line-height:1.45;">
        检测到当前工作稿存在未保存的整稿改动：可先查看或试填，但保存初值前请先保存或放弃整稿改动，防止旧整稿覆盖。
      </div>
    ` : ''}
    ${entry.diagnostics.length ? `
      <div data-ws-card-state-diagnostics style="padding:8px 10px;border-radius:8px;border:1px solid var(--border-subtle, var(--hairline));font-size:12px;color:var(--text-secondary);display:flex;flex-direction:column;gap:4px;">
        ${entry.diagnostics.map((d) => `<div>${esc(formatHeaderDiag(d))}</div>`).join('')}
      </div>
    ` : ''}
  `;

  if (entry.fields.length === 0) {
    return `
      <div class="${wrapClass}" data-ws-card-state-editor="empty" style="${wrapStyle}">
        ${headerHtml}
        <div style="font-size:12.5px;color:var(--text-muted);line-height:1.5;">当前作品暂无可在此试填的初始状态字段（此入口不自动新建变量或账本；已有声明或脚本初值请在下方对应分区查看）。</div>
      </div>
    `;
  }

  const filterBarHtml = `
    <div style="display:flex;flex-direction:column;gap:6px;">
      <input class="${inputCls}" type="search" data-ws-card-state-search value="${esc(entry.search || '')}" placeholder="按变量名、组别、面板或路径查找…" style="min-height:30px;font-size:12px;">
      ${groups.length > 1 ? `
        <div style="display:flex;gap:4px;flex-wrap:wrap;" role="tablist" aria-label="按组筛选变量">
          <button type="button" class="${mobile ? 'm-tag' : 'subtab-btn'}" data-action="ws-card-state-group" data-group="all" aria-selected="${String(entry.groupFilter === 'all')}" style="padding:3px 8px;font-size:11.5px;">全部 (${entry.fields.length})</button>
          ${groups.map((g) => {
            const count = entry.fields.filter((f) => f._group === g).length;
            return `<button type="button" class="${mobile ? 'm-tag' : 'subtab-btn'}" data-action="ws-card-state-group" data-group="${esc(g)}" aria-selected="${String(entry.groupFilter === g)}" style="padding:3px 8px;font-size:11.5px;">${esc(g)} (${count})</button>`;
          }).join('')}
        </div>
      ` : ''}
    </div>
  `;

  const listItemsHtml = visibleFields.length
    ? visibleFields.map((f) => {
        const selected = selectedField && f._pathsKey === selectedField._pathsKey;
        const dirty = Object.hasOwn(entry.inputByPathsKey, f._pathsKey) && entry.inputByPathsKey[f._pathsKey] !== entry.baselineInputByPathsKey[f._pathsKey];
        const initText = formatScalarForDisplay(f.initial, f.type);
        if (mobile) {
          return `
            <button type="button" class="m-cell ${selected ? 'is-selected' : ''}" data-action="ws-card-state-select" data-paths-key="${esc(f._pathsKey)}" aria-pressed="${String(Boolean(selected))}" style="width:100%;text-align:left;padding:8px 10px;border-radius:8px;border:1px solid ${selected ? 'var(--accent)' : 'var(--hairline)'};margin-bottom:6px;display:flex;flex-direction:column;gap:3px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;width:100%;">
                <strong style="font-size:13px;">${esc(f.label)}</strong>
                <span class="m-tag">${esc(f._group)}</span>
              </div>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:11.5px;color:var(--text-secondary);">
                <code>${esc(f.key)}</code>
                <span>· ${esc(f.type)}</span>
                <span>· 初值 ${esc(initText)}</span>
                ${dirty ? `<span class="m-tag m-tag--accent">未存</span>` : ''}
                ${f.paths.length > 1 ? `<span>· 镜像 ${f.paths.length} 处</span>` : ''}
                ${!f.editable ? `<span class="m-tag">只读</span>` : ''}
              </div>
            </button>
          `;
        }
        return `
          <button type="button" class="ws-entry-item ws-entry-item--wb ${selected ? 'is-selected' : ''}" data-action="ws-card-state-select" data-paths-key="${esc(f._pathsKey)}" aria-pressed="${String(Boolean(selected))}">
            <div class="ws-wb-card-top">
              <strong class="od-truncate ws-wb-card-title">${esc(f.label)}</strong>
              <div class="ws-wb-card-tags">
                ${dirty ? `<span class="ws-st-badge is-vector">未存</span>` : ''}
                <span class="ws-st-badge is-meta">${esc(f._group)}</span>
                ${!f.editable ? `<span class="ws-st-badge">只读</span>` : `<span class="ws-st-badge is-constant">${esc(f.type)}</span>`}
              </div>
            </div>
            <div class="ws-wb-card-keys od-truncate">${esc(f.key)} · 初值 ${esc(initText.slice(0, 28))}${f.paths.length > 1 ? ` · 镜像 ${f.paths.length} 处` : ''}</div>
          </button>
        `;
      }).join('')
    : `<div style="padding:14px 8px;text-align:center;font-size:12px;color:var(--text-muted);">当前筛选下无匹配变量</div>`;

  const detailHtml = selectedField
    ? `
      <div data-ws-card-state-detail="${esc(selectedField._pathsKey)}" style="display:flex;flex-direction:column;gap:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:14px;">${esc(selectedField.label)}</strong>
            <code style="font-size:11.5px;padding:2px 6px;border-radius:6px;background:var(--accent-soft, rgba(43,125,233,0.1));color:var(--accent);">${esc(selectedField.key)}</code>
            <span class="${mobile ? 'm-tag' : 'pill-badge'}" style="font-size:11px;">${esc(selectedField._group)}</span>
            <span class="${mobile ? 'm-tag' : 'pill-badge'}" style="font-size:11px;">${esc(selectedField.type)}</span>
          </div>
          <span style="font-size:12px;color:var(--text-muted);">当前已存初值：<strong>${esc(formatScalarForDisplay(selectedField.initial, selectedField.type))}</strong></span>
        </div>

        <div style="display:flex;flex-direction:column;gap:5px;padding:8px 10px;border-radius:8px;background:var(--bg-elevated, var(--bg-subtle, rgba(0,0,0,0.02)));border:1px solid var(--border-subtle, var(--hairline));font-size:12px;line-height:1.5;">
          <div data-ws-card-state-updater><strong>运行时由谁更新：</strong><span>${esc(selectedField.updater || '未声明明确更新责任（按作品原机制运行）')}</span></div>
          <div data-ws-card-state-panels><strong>所绑面板：</strong>${selectedField.panels.length
            ? selectedField.panels.map((p) => `<code style="margin-right:6px;">${esc(p)}</code>`).join('')
            : '<span style="color:var(--text-muted);">未绑定静态面板（面板未列出不等于保密，也不赋予写入权限）</span>'
          }</div>
          <div data-ws-card-state-paths>
            <strong>原稿同步位置（${selectedField.paths.length} 处）：</strong>
            <div style="display:flex;flex-direction:column;gap:2px;margin-top:2px;">
              ${selectedField.paths.map((p) => `<code style="font-size:11.5px;word-break:break-all;">${esc(formatSingleCardStatePath(p))}</code>`).join('')}
            </div>
            ${selectedField.paths.length > 1 ? '<span style="font-size:11.5px;color:var(--text-muted);">保存时将按同一修订原子同步改写以上镜像路径，不影响其他同名模板项。</span>' : ''}
          </div>
        </div>

        ${!selectedField.editable ? `
          <div data-ws-card-state-readonly-reason role="note" style="padding:8px 10px;border-radius:8px;border:1px solid var(--border-subtle, var(--hairline));font-size:12px;color:var(--text-secondary);">
            <strong>只读原因：</strong>${esc(selectedField.reason || '当前字段不支持在此直接修改初值。')}
          </div>
        ` : `
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${selectedField.canEditLabel ? `
              <div role="tablist" aria-label="切换编辑内容" style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="${mobile ? 'm-tag' : 'subtab-btn'}" data-action="ws-card-state-mode" data-mode="initial" aria-selected="${String(effectiveMode === 'initial')}" style="padding:3px 10px;font-size:12px;">改初值</button>
                <button type="button" class="${mobile ? 'm-tag' : 'subtab-btn'}" data-action="ws-card-state-mode" data-mode="label" aria-selected="${String(effectiveMode === 'label')}" style="padding:3px 10px;font-size:12px;">改面板显示名</button>
              </div>
            ` : ''}
            ${effectiveMode === 'label' ? `
              <label style="font-size:12px;font-weight:600;">
                候选面板显示名（仅修改当前作品工作稿的面板显示名称，变量键与初值、既有存档与原卡均不动）
              </label>
              <input class="${inputCls}" type="text" data-ws-card-state-label-input="${esc(selectedField._pathsKey)}" value="${esc(selectedLabelRaw)}" placeholder="输入面板显示名（非空文本）" aria-label="${esc(selectedField.label)} 面板显示名">
              <div data-ws-card-state-label-paths style="font-size:11.5px;color:var(--text-muted);display:flex;flex-direction:column;gap:2px;">
                <span>显示名原稿位置（${selectedField.labelPaths.length} 处）：</span>
                ${selectedField.labelPaths.map((p) => `<code style="font-size:11.5px;word-break:break-all;">${esc(formatSingleCardStatePath(p))}</code>`).join('')}
              </div>
            ` : `
              <label style="font-size:12px;font-weight:600;">
                候选初值（仅改工作稿初值，既有存档现值不动）
                ${selectedField.min !== undefined || selectedField.max !== undefined ? `<span style="font-weight:400;color:var(--text-muted);"> · 范围 ${selectedField.min ?? '−∞'} ~ ${selectedField.max ?? '+∞'}</span>` : ''}
              </label>
              ${renderInputControlHtml(selectedField, selectedRaw, { esc, mobile })}
            `}
            ${validationError ? `<div data-ws-card-state-validation-error style="font-size:12px;color:var(--danger);">${esc(validationError)}</div>` : ''}
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="${btnSec}" data-action="ws-card-state-preview" ${isPreviewBusy ? 'disabled' : ''} style="min-height:30px;padding:0 12px;font-size:12px;">试填预览面板</button>
              <button type="button" class="${btnPri}" data-action="ws-card-state-save" ${isSaveLocked || hasUnsavedWholeCard || saveBlockedByUnknown ? 'disabled' : ''} style="min-height:30px;padding:0 12px;font-size:12px;">${effectiveMode === 'label' ? '保存面板显示名到工作稿' : '保存初值到工作稿'}</button>
            </div>
          </div>
        `}

        ${renderSaveStatusHtml(entry, { esc, mobile })}
        ${renderPreviewSectionHtml(entry, selectedField, { esc, mobile, themeMode })}
      </div>
    `
    : `<div style="padding:14px;font-size:12px;color:var(--text-muted);">请选择左侧一项变量查看详情。</div>`;

  if (mobile) {
    return `
      <div class="${wrapClass}" data-ws-card-state-editor="ready" style="${wrapStyle}">
        ${headerHtml}
        ${filterBarHtml}
        <div data-ws-card-state-list style="max-height:220px;overflow-y:auto;">${listItemsHtml}</div>
        <div style="border-top:1px solid var(--hairline);padding-top:10px;">${detailHtml}</div>
      </div>
    `;
  }

  return `
    <div class="${wrapClass}" data-ws-card-state-editor="ready" style="${wrapStyle}">
      ${headerHtml}
      <div class="ws-split-pane ws-split-pane--sub" style="min-height:320px;">
        <div class="ws-list-col" style="display:flex;flex-direction:column;gap:8px;">
          ${filterBarHtml}
          <div class="ws-list-scroll" data-ws-card-state-list>${listItemsHtml}</div>
        </div>
        <div class="ws-detail-col">${detailHtml}</div>
      </div>
    </div>
  `;
}

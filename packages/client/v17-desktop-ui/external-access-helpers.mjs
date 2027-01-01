const GLOBAL_MODE_VALUES = new Set(['restricted', 'public']);
const CARD_OVERRIDE_VALUES = new Set(['follow', 'restricted', 'public']);
const EFFECTIVE_MODE_VALUES = new Set(['standard', 'restricted', 'public']);
const BLOCKED_BY_VALUES = new Set(['card_iframe', 'network_fetch', 'remote_script', 'external_access']);

const BLOCKED_BY_LABELS = {
  card_iframe: '卡内面板被拒或未启用',
  network_fetch: '网络读取被拒',
  remote_script: '远程脚本被拒',
  external_access: '试玩原作外部访问限制'
};

export function normalizeGlobalExternalAccess(stCompat) {
  const mode = stCompat && typeof stCompat === 'object' ? stCompat.externalAccess : undefined;
  return GLOBAL_MODE_VALUES.has(mode) ? mode : 'standard';
}

export function normalizeCardExternalAccess(cardCapabilities) {
  const raw = cardCapabilities && typeof cardCapabilities === 'object'
    ? cardCapabilities.externalAccess
    : null;
  if (!raw || typeof raw !== 'object') {
    return {
      supported: false,
      defaultMode: 'standard',
      override: 'follow',
      effectiveMode: 'standard',
      blockedBy: null
    };
  }
  const defaultMode = EFFECTIVE_MODE_VALUES.has(raw.defaultMode) ? raw.defaultMode : 'standard';
  const override = CARD_OVERRIDE_VALUES.has(raw.override) ? raw.override : 'follow';
  const effectiveMode = EFFECTIVE_MODE_VALUES.has(raw.effectiveMode) ? raw.effectiveMode : 'standard';
  const blockedBy = BLOCKED_BY_VALUES.has(raw.blockedBy) ? raw.blockedBy : null;
  return {
    supported: true,
    defaultMode,
    override,
    effectiveMode,
    blockedBy
  };
}

export function formatGlobalExternalAccessLabel(mode) {
  if (mode === 'public') return '全部解除原作资源限制';
  if (mode === 'restricted') return '限制外部访问';
  return '默认策略（standard）';
}

export function formatCardExternalAccessSummary(ea) {
  if (!ea || !ea.supported) {
    return '当前宿主未提供原作外部访问控制能力，暂不能显示已解除。';
  }
  const effectiveText = ea.effectiveMode === 'public'
    ? '全部解除'
    : (ea.effectiveMode === 'restricted' ? '已限制外部访问' : '默认策略');
  const overrideText = ea.override === 'follow'
    ? `跟随全局（${formatGlobalExternalAccessLabel(ea.defaultMode)}）`
    : (ea.override === 'public' ? '单作覆盖：全部解除' : '单作覆盖：限制外部访问');
  const blockedText = ea.blockedBy
    ? ` · 受阻于「${BLOCKED_BY_LABELS[ea.blockedBy] || ea.blockedBy}」（优先保持限制）`
    : '';
  return `当前生效：${effectiveText} · ${overrideText}${blockedText}`;
}

export function verifySaveGlobalExternalAccessReceipt(saved, expectedMode) {
  if (!GLOBAL_MODE_VALUES.has(expectedMode)) return false;
  return Boolean(
    saved
    && typeof saved === 'object'
    && saved.stCompat
    && typeof saved.stCompat === 'object'
    && saved.stCompat.externalAccess === expectedMode
  );
}

export function verifySetCardExternalAccessReceipt(result, expectedMode) {
  if (!CARD_OVERRIDE_VALUES.has(expectedMode)) return false;
  const raw = result && typeof result === 'object'
    ? result.cardCapabilities?.externalAccess
    : null;
  return Boolean(raw && typeof raw === 'object' && raw.override === expectedMode);
}

export function formatModelOutputCapError(error, { hasPendingOrConflict = false } = {}) {
  const safeBase = String(error?.message || '').trim();
  const cap = error && typeof error === 'object' && error.capacity && typeof error.capacity === 'object'
    ? error.capacity
    : null;
  const reason = cap?.reason;
  const reasonHint = reason === 'input_exhausted'
    ? '当前输入已占满模型上下文上限（仅提高输出上限无效，请精简设定或开启新档）。'
    : (reason === 'output_limit'
      ? '请求的输出上限超过当前模型声明上限，请调低最大输出后重试。'
      : (reason === 'remaining_limit'
        ? '上下文剩余空间不足以容纳本次请求的输出上限，请适当精简输入或调低输出上限。'
        : ''));
  const definitelyUnsent = error?.modelInvoked === false
    && error?.saveState === 'not-committed'
    && !hasPendingOrConflict;
  const statusHint = definitelyUnsent
    ? '本轮未发送、未提交，已保留原稿。'
    : '结果待核实，已保留原稿；请先按原请求号核对存档，勿自动重发。';
  return [safeBase || reasonHint || '模型输出上限或上下文空间校验未通过。', safeBase && reasonHint ? reasonHint : '', statusHint]
    .filter(Boolean)
    .join(' ');
}

export function prepareGuardedWorldbookExport({
  rawEntries = [],
  uiCard = null,
  savedNativeCard = null,
  prepareAtFn = null
} = {}) {
  const isAtCard = Boolean(
    uiCard?.systemId === 'agent-tavern'
    || uiCard?.runtimeId === 'agent-tavern'
    || savedNativeCard?.runtimeId === 'agent-tavern'
  );
  if (!isAtCard) {
    return {
      ok: true,
      error: '',
      entries: Array.isArray(rawEntries) ? rawEntries : [],
      book: uiCard?.stCompatibility?.worldbook
    };
  }
  if (!savedNativeCard || typeof savedNativeCard !== 'object') {
    return {
      ok: false,
      error: '尚未读取到该 AT 作品的原生已存原稿，无法核对读者限制与启停状态，已阻止单书导出。',
      entries: [],
      book: null
    };
  }
  if (typeof prepareAtFn !== 'function') {
    return {
      ok: false,
      error: '当前版本缺少 AT 原生读者限制导出校验（prepareAtWorldbookEntriesForExport），已阻止单书导出。',
      entries: [],
      book: null
    };
  }
  const prep = prepareAtFn(Array.isArray(rawEntries) ? rawEntries : [], savedNativeCard);
  if (!prep || prep.ok !== true) {
    return {
      ok: false,
      error: prep?.error || 'AT 世界书权限或启停核对未通过，已阻止单书导出。',
      entries: [],
      book: null
    };
  }
  return {
    ok: true,
    error: '',
    entries: Array.isArray(prep.entries) ? prep.entries : [],
    book: savedNativeCard?.stCompatibility?.worldbook || uiCard?.stCompatibility?.worldbook
  };
}

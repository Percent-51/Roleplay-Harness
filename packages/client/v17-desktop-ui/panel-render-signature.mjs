/**
 * Shared external-card native UI lifecycle & render-signature helpers (v17 + v27).
 * Uses exact JSON.stringify over real render slices (never `.length` alone, never
 * 32-bit hashes, and never `String(object)` which collapses `{cardRevision:'1'}` and
 * `{cardRevision:'2'}` into `"[object Object]"`).
 */

/**
 * Exact structural signature for v27/host.mjs (no wasted traversal of `stShellState.display`).
 * Tracks card/session/branch scope, exact `cardUiIdentity` object, auth revision,
 * allowFrames, openingOwner, stageSendAllowed, and the real template/script/stage slices.
 */
export function buildPlayPanelStructureSignature(snapshot, {
  cardId = '',
  sessionId = '',
  authRevision = 0,
  allowFrames = false,
  openingOwner = undefined,
  stageSendAllowed = false
} = {}) {
  return JSON.stringify([
    cardId,
    sessionId,
    snapshot?.memoryScope?.branchId ?? null,
    snapshot?.cardUiIdentity ?? null,
    authRevision,
    Boolean(allowFrames),
    openingOwner ?? null,
    Boolean(stageSendAllowed),
    [
      snapshot?.originalUi?.templates ?? null,
      snapshot?.originalUi?.helperScripts ?? null,
      snapshot?.originalUi?.templateProtocol?.templates ?? null
    ],
    snapshot?.stShellState?.compiled?.authorScripts ?? null,
    snapshot?.stShellState?.compiled?.stageApps ?? null
  ]);
}

/**
 * Exact reuse signature for interactive stage apps (phone/inventory/map/etc.).
 * Deliberately EXCLUDES `themeMode` so theme switches hot-update live iframes via
 * `postMessage({ type: 'rph:theme-mode', ... })` instead of destroying & remounting them.
 * Tracks exact `cardUiIdentity` object, auth revision, auto-send grant, and full app payloads.
 */
export function buildStageAppReuseSignature(stageApps, {
  scopeKey = '',
  cardUiIdentity = null,
  cardUiAuthRevision = 0,
  stageAutoSendAllowed = false
} = {}) {
  return JSON.stringify([
    scopeKey,
    cardUiIdentity ?? null,
    cardUiAuthRevision,
    Boolean(stageAutoSendAllowed),
    Array.isArray(stageApps) ? stageApps : []
  ]);
}

/**
 * Strict unified desktop + mobile iframe admission check.
 * - Hidden card UI (`showCardUI === false`) always denies.
 * - If `grants` is provided as an object (including `{}`), strictly require
 *   `grants.card_iframe === true` (never default missing/empty/revoked grant to true).
 * - Only when no `grants` record exists (`null`/`undefined`) fall back to `legacyCardScripts === true`.
 */
export function resolveCardIframeAllowed({
  grants = null,
  legacyCardScripts = undefined,
  showCardUI = true
} = {}) {
  if (!showCardUI) return false;
  if (grants && typeof grants === 'object') {
    return grants.card_iframe === true;
  }
  return legacyCardScripts === true;
}

/**
 * Declarative static panels reuse unchanged iframes across turns inside the same 5D scope.
 * Only destroy them when hiding card UI, revoking iframe permission, or switching scope.
 */
export function shouldDestroyDeclarativePanelsOnRemount({
  previousScopeKey = '',
  nextScopeKey = '',
  showCardUI = true,
  cardIframeAllowed = false
} = {}) {
  if (!showCardUI || !cardIframeAllowed) return true;
  if (previousScopeKey && nextScopeKey && previousScopeKey !== nextScopeKey) return true;
  return false;
}

/**
 * Non-destructive detector for abnormal runaway blank tall frames (e.g. 900x24000px empty).
 * Valid tall panels containing text, controls, canvas, or media return `false`.
 */
export function detectBlankTallFrameDiagnostic({
  width = 0,
  height = 0,
  textLength = 0,
  interactiveCount = 0,
  canvasOrMediaCount = 0,
  thresholdPx = 12000
} = {}) {
  const h = Number(height) || 0;
  const w = Number(width) || 0;
  const blank = (Number(textLength) || 0) === 0
    && (Number(interactiveCount) || 0) === 0
    && (Number(canvasOrMediaCount) || 0) === 0;
  if (h >= thresholdPx && blank) {
    return {
      isBlankTallFrame: true,
      code: 'PANEL_BLANK_TALL_FRAME',
      width: w,
      height: h,
      summary: `检测到异常高空白面板（${Math.round(w)}×${Math.round(h)}px），可能由卡内布局撑高或未授权资源失败导致。`
    };
  }
  return { isBlankTallFrame: false };
}

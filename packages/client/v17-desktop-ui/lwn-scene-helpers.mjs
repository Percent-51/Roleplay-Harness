// Pure shared helpers for read-only LWN scene display (`lwnScene`) on Desktop v17 and Mobile v27.
// Strictly mirrors `packages/desktop-product/lwn/contract.md`:
// - Displays ONLY the currently committed snapshot's author clock (`day` >= 0, 24h `HH:mm`) and optional `place`.
// - Never falls back to device clock, never zero-fills missing `day`, never predicts transit destination.

const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/**
 * Check whether `snapshot` belongs to `card` on the LWN runtime / scope.
 */
export function isLwnSceneSnapshotForCard(snapshot, card) {
  if (!isPlainObject(snapshot) || !isPlainObject(card)) return false;
  const isLwn = snapshot.runtimeId === 'cooperative-rp-runtime'
    || snapshot.protocol === 'lwn/v1'
    || card.runtimeId === 'cooperative-rp-runtime'
    || card.protocol === 'lwn/v1';
  if (!isLwn) return false;

  const cardWorkId = card.workId || card.id;
  if (cardWorkId && snapshot.workId && snapshot.workId !== cardWorkId) return false;
  if (card.sessionId && snapshot.sessionId && snapshot.sessionId !== card.sessionId) return false;
  if (card.branchId && snapshot.branchId && snapshot.branchId !== card.branchId) return false;
  return true;
}

/**
 * Parse and validate optional `snapshot.lwnScene: { place?: string, clock: { day: number, time: string } }`.
 * Returns `null` when absent, malformed, or belonging to a different work/session/branch.
 */
export function parseLwnScene(snapshot, card = null) {
  if (card !== null && card !== undefined && !isLwnSceneSnapshotForCard(snapshot, card)) {
    return null;
  }
  const raw = snapshot?.lwnScene;
  if (!isPlainObject(raw)) return null;

  const clock = raw.clock;
  if (!isPlainObject(clock)) return null;
  if (!Number.isInteger(clock.day) || clock.day < 0) return null;
  if (typeof clock.time !== 'string') return null;
  const time = clock.time.trim();
  if (!HH_MM_RE.test(time)) return null;

  const day = clock.day;
  const place = typeof raw.place === 'string' && raw.place.trim() ? raw.place.trim() : null;
  const clockLabel = `第 ${day} 天 ${time}`;
  const label = place ? `${clockLabel} · ${place}` : clockLabel;
  const tooltip = '最近确认的当前支线现场（作者日历与已知地点，非本机时钟）';

  return { day, time, place, clockLabel, label, tooltip };
}

/**
 * Resolve the canonical turn count from a committed snapshot or card metadata.
 * Strictly accepts non-negative integers (including 0) and NEVER substitutes a
 * sliding message-window length (e.g. 99 messages) for the true turn count (e.g. 62).
 */
export function resolveSnapshotTurnCount(snapshot = null, card = null) {
  if (isPlainObject(snapshot) && Number.isInteger(snapshot.turnCount) && snapshot.turnCount >= 0) {
    return snapshot.turnCount;
  }
  if (isPlainObject(card)) {
    if (Number.isInteger(card.turnCount) && card.turnCount >= 0) return card.turnCount;
    const saves = Array.isArray(card.saves) ? card.saves : [];
    const activeSave = saves.find((s) => s && s.id === card.activeSaveId) || saves[0];
    if (activeSave && Number.isInteger(activeSave.turnCount) && activeSave.turnCount >= 0) {
      return activeSave.turnCount;
    }
  }
  return null;
}

/**
 * Produce an honest, non-destructive revision badge ('现行版' / '旧稿' / '')
 * only when both revisions are explicitly known.
 */
export function summarizeLwBranchRevisionBadge(branch, activeWorkRevision = null) {
  const bRev = typeof branch?.sourceRevision === 'string' && branch.sourceRevision.trim()
    ? branch.sourceRevision.trim()
    : (typeof branch?.workRevision === 'string' && branch.workRevision.trim() ? branch.workRevision.trim() : '');
  const aRev = typeof activeWorkRevision === 'string' && activeWorkRevision.trim()
    ? activeWorkRevision.trim()
    : '';
  if (!bRev || !aRev) return '';
  return bRev === aRev ? '现行版' : '旧稿';
}

/**
 * Format a human-distinguishable branch display label WITHOUT fetching other
 * branches' prose and WITHOUT losing the canonical branchId.
 */
export function formatLwBranchDisplayTitle(branch, index = 0) {
  if (!isPlainObject(branch)) return `支线 #${index + 1}`;
  const rawId = typeof branch.branchId === 'string' ? branch.branchId.trim() : '';
  const explicit = [branch.title, branch.label, branch.shortName, branch.name]
    .find((v) => typeof v === 'string' && v.trim() && v.trim() !== rawId);
  if (explicit) return explicit.trim();
  if (!branch.parentBranchId && rawId === 'main') return '主时间线';
  const shortId = rawId.length > 12 ? rawId.slice(0, 8) : rawId;
  return shortId ? `支线 #${index + 1}（${shortId}）` : `支线 #${index + 1}`;
}

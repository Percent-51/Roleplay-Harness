// Pure helper for exporting a complete, revision-consistent player-visible
// dialogue transcript via `api.play.historyPage`.
// Strictly mirrors header verification in `runtime-shell/play-history-session.mjs`
// and never leaks private receipts, backstage state, or partial/stale exports.

function verifyPageHeader(input, value) {
  const { runtimeId, workId, sessionId, branchId } = input.scope;
  if (
    value?.runtimeId !== runtimeId ||
    value?.workId !== workId ||
    value?.sessionId !== sessionId ||
    value?.branchId !== (input.branchId ?? branchId) ||
    value?.openingId !== (input.openingId ?? null)
  ) {
    throw Object.assign(new Error('当前档案已变化'), { code: 'PLAY_SCOPE_INVALID' });
  }
  if (value?.revision !== input.expectedRevision) {
    throw Object.assign(new Error('存档版本已变化，请刷新后重试'), { code: 'REVISION_STALE' });
  }
}

function validatePageRange(page, expectedTotalTurns = null) {
  if (!Number.isSafeInteger(page?.totalTurns) || page.totalTurns < 0) {
    throw Object.assign(new Error('历史分页缺少有效总轮次'), { code: 'HISTORY_EXPORT_MALFORMED' });
  }
  if (expectedTotalTurns !== null && page.totalTurns !== expectedTotalTurns) {
    throw Object.assign(new Error('存档总轮次已变化，请刷新后重试'), { code: 'REVISION_STALE' });
  }
  if (typeof page.hasMoreBefore !== 'boolean' || typeof page.hasMoreAfter !== 'boolean') {
    throw Object.assign(new Error('历史分页缺少有效翻页方向标记'), { code: 'HISTORY_EXPORT_MALFORMED' });
  }
  if (!Array.isArray(page.messages)) {
    throw Object.assign(new Error('历史分页返回格式无效'), { code: 'HISTORY_EXPORT_MALFORMED' });
  }
  if (
    !Number.isSafeInteger(page.firstTurn) ||
    !Number.isSafeInteger(page.lastTurn) ||
    page.firstTurn < 0 ||
    page.lastTurn < page.firstTurn ||
    page.lastTurn > page.totalTurns
  ) {
    throw Object.assign(new Error('历史分页轮次范围无效'), { code: 'HISTORY_EXPORT_PAGE_GAP' });
  }
  if (page.firstTurn === 0 && page.hasMoreBefore === true) {
    throw Object.assign(new Error('已到第 0 轮仍报告有更早页面，已停止导出'), { code: 'HISTORY_EXPORT_CURSOR_STALLED' });
  }
  if (page.firstTurn > 0 && page.hasMoreBefore === false) {
    throw Object.assign(new Error('历史分页未覆盖至第 0 轮，已停止导出'), { code: 'HISTORY_EXPORT_PAGE_GAP' });
  }
  if (page.hasMoreAfter !== (page.lastTurn < page.totalTurns)) {
    throw Object.assign(new Error('历史分页末端方向标记与总轮次不一致，已停止导出'), { code: 'HISTORY_EXPORT_PAGE_GAP' });
  }
  for (const row of page.messages) {
    if (!row || typeof row !== 'object') {
      throw Object.assign(new Error('历史分页包含无效消息条目'), { code: 'HISTORY_EXPORT_MALFORMED' });
    }
    if (!Number.isSafeInteger(row.turnNumber) || row.turnNumber < page.firstTurn || row.turnNumber > page.lastTurn) {
      throw Object.assign(new Error('历史分页消息轮次越界'), { code: 'HISTORY_EXPORT_PAGE_GAP' });
    }
  }
}

/**
 * Page backwards from the newest turn to turn 0 (including opening) using
 * a single frozen `(bindingId, scope, expectedRevision)` identity.
 * Terminates strictly when `firstTurn` reaches `0` (no arbitrary page cap).
 * Aborts on any scope drift, revision mismatch, gap, overlap, stalled cursor, or error.
 */
export async function exportFullHistoryMessages({
  historyPage,
  input,
  limit = 60
}) {
  if (typeof historyPage !== 'function') {
    throw Object.assign(new Error('当前宿主不支持分页历史读取'), { code: 'HISTORY_EXPORT_UNSUPPORTED' });
  }
  if (!input?.bindingId || !input?.scope || input.expectedRevision == null) {
    throw Object.assign(new Error('缺少有效的存档身份信息'), { code: 'PLAY_SCOPE_INVALID' });
  }

  const unwrapPage = (res) => {
    if (res && typeof res === 'object' && 'ok' in res) {
      if (res.ok === false) {
        throw Object.assign(
          new Error(res.error?.message || res.message || '读取历史失败'),
          res.error || { code: res.code }
        );
      }
      if (Object.hasOwn(res, 'value')) return res.value;
      if (Object.hasOwn(res, 'data')) return res.data;
    }
    return res;
  };

  const pages = [];
  const seenBeforeCursors = new Set();

  const firstRaw = await historyPage({ ...input, limit });
  const newestPage = unwrapPage(firstRaw);
  verifyPageHeader(input, newestPage);
  validatePageRange(newestPage);
  if (newestPage.lastTurn !== newestPage.totalTurns || newestPage.hasMoreAfter !== false) {
    throw Object.assign(new Error('历史分页未覆盖至最新轮次，已停止导出'), { code: 'HISTORY_EXPORT_PAGE_GAP' });
  }
  pages.push(newestPage);

  while (pages[0].hasMoreBefore === true) {
    const cursor = pages[0].firstTurn;
    if (!Number.isSafeInteger(cursor) || cursor <= 0 || seenBeforeCursors.has(cursor)) {
      throw Object.assign(new Error('历史分页游标异常，已停止导出'), { code: 'HISTORY_EXPORT_CURSOR_STALLED' });
    }
    seenBeforeCursors.add(cursor);

    const prevRaw = await historyPage({ ...input, beforeTurn: cursor, limit });
    const prevPage = unwrapPage(prevRaw);
    verifyPageHeader(input, prevPage);
    validatePageRange(prevPage, newestPage.totalTurns);
    if (prevPage.firstTurn < 0 || prevPage.firstTurn >= cursor) {
      throw Object.assign(new Error('历史分页游标未严格递减，已停止导出'), { code: 'HISTORY_EXPORT_CURSOR_STALLED' });
    }
    if (prevPage.lastTurn !== cursor - 1) {
      throw Object.assign(new Error('历史分页不连续（存在缺页或重叠），已停止导出'), { code: 'HISTORY_EXPORT_PAGE_GAP' });
    }
    pages.unshift(prevPage);
  }

  const deduped = new Map();
  for (const part of pages) {
    for (const row of part.messages) {
      if (!row || typeof row !== 'object') continue;
      const key = JSON.stringify([row.turnNumber, row.messageId]);
      if (!deduped.has(key)) {
        deduped.set(key, {
          turnNumber: row.turnNumber,
          messageId: row.messageId,
          role: row.role,
          text: typeof row.text === 'string' ? row.text : '',
          ...(row.hiddenFromContext ? { hiddenFromContext: true } : {})
        });
      }
    }
  }

  const messages = [...deduped.values()].sort((a, b) => {
    const ta = Number.isInteger(a.turnNumber) ? a.turnNumber : 0;
    const tb = Number.isInteger(b.turnNumber) ? b.turnNumber : 0;
    return ta - tb;
  });

  const lastPage = pages[pages.length - 1];
  return {
    messages,
    totalTurns: Number.isInteger(lastPage.totalTurns) ? lastPage.totalTurns : null,
    firstTurn: Number.isInteger(pages[0].firstTurn) ? pages[0].firstTurn : null,
    lastTurn: Number.isInteger(lastPage.lastTurn) ? lastPage.lastTurn : null,
    revision: input.expectedRevision,
    pageCount: pages.length
  };
}
